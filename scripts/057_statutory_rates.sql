-- 057_statutory_rates.sql
--
-- FIX (C5-RATES-CONFIG, C5A-STATUTORY): rates were constants, and payroll
-- computed nothing.
--
-- Compliance.md 5: "Rates and thresholds are configuration, effective-dated,
-- server-side ... No hardcoded rate constants. A rate change must be a data
-- change, not a redeploy, and historical transactions and payroll runs keep
-- the rate that applied at their date."
--
-- Before this migration:
--   * lib/config.ts:20 read a single VAT rate from an environment variable,
--     defaulting to 0. Changing it needed a redeploy and silently re-priced
--     every historical document, because nothing recorded which rate applied
--     when.
--   * scripts/042_add_gl_accounting.sql seeded ledger accounts named
--     "NAPSA Payable (5%)" and "NHIMA Payable (1%)". Those percentages are
--     prose in a column description. Nothing reads them, nothing updates them.
--   * app/api/admin/payroll/route.ts accepted a free-form `amount`. No PAYE
--     band, no NAPSA ceiling, no NHIMA rate, no employee/employer split.
--
-- THIS TABLE SHIPS EMPTY, ON PURPOSE.
--
-- Compliance.md 9.3 lists the VAT rate, turnover tax rate and threshold, PAYE
-- bands and tax-free threshold, the NAPSA rate and insurable-earnings ceiling,
-- the NHIMA rate, WHT, and the statutory retention period as open items to be
-- verified against the latest budget before anything relies on them. Seeding
-- plausible-looking numbers would produce payslips and invoices that are
-- confidently wrong, which is worse than refusing to compute. The resolver in
-- lib/statutory/rates.ts throws when no row covers the requested date, so the
-- system fails closed until a human enters verified figures with their source.
--
-- Populate with, for example (FIGURES MUST BE VERIFIED, these are shaped, not
-- asserted):
--
--   INSERT INTO statutory_rates
--     (rate_type, effective_from, rate, employee_share, employer_share, source, verified_by)
--   VALUES
--     ('vat', '2023-01-01', 0.16, NULL, NULL,
--      'VAT Act, rate confirmed against ZRA schedule', 'i.manda');

BEGIN;

CREATE TABLE IF NOT EXISTS public.statutory_rates (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    jurisdiction    text NOT NULL DEFAULT 'ZM',
    rate_type       text NOT NULL CHECK (rate_type IN (
                        'vat', 'turnover_tax', 'paye', 'napsa', 'nhima', 'wht'
                    )),

    -- Effective dating. effective_to NULL means "still current".
    effective_from  date NOT NULL,
    effective_to    date,

    -- Progressive bands (PAYE). band_upper NULL means the top band.
    -- Non-banded rates leave both NULL and use a single row.
    band_lower      numeric(14,2),
    band_upper      numeric(14,2),

    -- The marginal rate as a fraction: 0.16, not 16.
    rate            numeric(9,6) NOT NULL CHECK (rate >= 0 AND rate <= 1),

    -- Cumulative tax at band_lower, so PAYE does not have to re-walk every
    -- band below the one the salary falls into.
    fixed_amount    numeric(14,2) NOT NULL DEFAULT 0,

    -- NAPSA insurable-earnings ceiling. NULL means uncapped.
    ceiling         numeric(14,2),

    -- Contribution split. Both NULL for taxes with no employer side.
    employee_share  numeric(9,6) CHECK (employee_share IS NULL OR (employee_share >= 0 AND employee_share <= 1)),
    employer_share  numeric(9,6) CHECK (employer_share IS NULL OR (employer_share >= 0 AND employer_share <= 1)),

    -- Provenance. Compliance.md 5A: "Verify every rate, ceiling, and band with
    -- the current statutory source before relying on it." A rate with no
    -- citation is not verifiable, so `source` is NOT NULL.
    source          text NOT NULL,
    verified_at     date NOT NULL DEFAULT CURRENT_DATE,
    verified_by     text,
    notes           text,

    created_at      timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT statutory_rates_period_valid
        CHECK (effective_to IS NULL OR effective_to > effective_from),
    CONSTRAINT statutory_rates_band_valid
        CHECK (band_upper IS NULL OR band_lower IS NULL OR band_upper > band_lower)
);

CREATE INDEX IF NOT EXISTS idx_statutory_rates_lookup
    ON public.statutory_rates (jurisdiction, rate_type, effective_from DESC);

-- Two rows of the same type must not claim the same band over the same period.
CREATE UNIQUE INDEX IF NOT EXISTS uq_statutory_rates_band_period
    ON public.statutory_rates (
        jurisdiction, rate_type, effective_from,
        COALESCE(band_lower, -1)
    );

COMMENT ON TABLE public.statutory_rates IS
    'Effective-dated statutory rates (Compliance.md 5, 5A). Ships empty: '
    'figures must be verified against the current budget/statutory source '
    'before entry. lib/statutory/rates.ts fails closed when no row covers a date.';

-- Historical documents must keep the rate that applied at their date, so the
-- table is append-mostly: close a rate by setting effective_to, then insert
-- the successor. Never UPDATE a rate in place.
ALTER TABLE public.statutory_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS statutory_rates_read ON public.statutory_rates;
CREATE POLICY statutory_rates_read
    ON public.statutory_rates FOR SELECT
    TO authenticated
    USING (get_my_role() = ANY (ARRAY['owner','admin','book_keeper','virtual_assistant']));

DROP POLICY IF EXISTS statutory_rates_write ON public.statutory_rates;
CREATE POLICY statutory_rates_write
    ON public.statutory_rates FOR ALL
    TO authenticated
    USING (get_my_role() = ANY (ARRAY['owner','admin','book_keeper']))
    WITH CHECK (get_my_role() = ANY (ARRAY['owner','admin','book_keeper']));

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: the table exists and is deliberately empty.
-- ---------------------------------------------------------------------------
-- SELECT count(*) AS rate_rows FROM statutory_rates;  -- expect 0 until verified
-- ---------------------------------------------------------------------------
