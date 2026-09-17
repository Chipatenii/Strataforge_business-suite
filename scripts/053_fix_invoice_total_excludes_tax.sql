-- 053_fix_invoice_total_excludes_tax.sql
--
-- FIX (Critical #3): invoices with tax were stored and collected at the
-- pre-tax amount.
--
-- `invoice_items.total` is a generated column:
--     total numeric GENERATED ALWAYS AS (quantity * unit_price) STORED
-- so it carries NO tax, NO invoice-level discount and NO adjustment.
--
-- Two triggers depended on it:
--
--   items_sync_invoice_amount (AFTER INS/UPD/DEL ON invoice_items)
--       UPDATE invoices SET amount = SUM(invoice_items.total)
--     The API computes the correct figure at app/api/invoices/route.ts:137
--     (subtotal - discount + tax + adjustment) and inserts it, then this
--     trigger fires on the line-item insert milliseconds later and
--     overwrites it with the bare pre-tax subtotal. The API's arithmetic
--     never survived.
--
--   payment_sync_invoice_status (AFTER INS/UPD/DEL ON payments)
--       compared SUM(payments.amount) against that same pre-tax figure, so
--       an invoice flipped to 'paid' as soon as the pre-tax amount arrived.
--
-- Net effect at Zambia's 16% VAT: the full tax was silently written off on
-- every invoice, and the invoice was marked paid without it.
--
-- Both functions are rewritten below to use the canonical total:
--
--     amount = SUM(quantity * unit_price)      -- items.total
--            + SUM(tax_amount)
--            - discount_amount
--            + adjustment
--
-- This matches the API (app/api/invoices/route.ts:129-137), the quote route
-- (app/api/quotes/route.ts:185-189) and the invoice modal
-- (components/modals/create-invoice-modal.tsx:102-105), which all already
-- agreed with each other and only disagreed with the database.
--
-- NOTE: `invoices.is_tax_inclusive` exists in the schema and in
-- lib/types.ts:115 but is not read by any calculation in the codebase. The
-- trigger deliberately mirrors the app's tax-exclusive behaviour rather
-- than inventing new semantics here. Wiring that flag up is separate work.
--
-- Idempotent: CREATE OR REPLACE only. No data is modified by the DDL; the
-- backfill at the end is explicit and bounded.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. invoices.amount must include tax, discount and adjustment
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_invoice_amount()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
    v_invoice_id     uuid;
    v_items_subtotal numeric;
    v_items_tax      numeric;
    v_item_count     integer;
BEGIN
    v_invoice_id := COALESCE(NEW.invoice_id, OLD.invoice_id);

    SELECT COALESCE(SUM(total), 0),
           COALESCE(SUM(tax_amount), 0),
           COUNT(*)
      INTO v_items_subtotal, v_items_tax, v_item_count
      FROM invoice_items
     WHERE invoice_id = v_invoice_id;

    -- With no line items the header `amount` is the only source of truth
    -- (legacy flat-amount invoices), so leave it alone.
    IF v_item_count > 0 THEN
        UPDATE invoices
           SET amount = ROUND(
                   v_items_subtotal
                 + v_items_tax
                 - COALESCE(discount_amount, 0)
                 + COALESCE(adjustment, 0)
               , 2)
         WHERE id = v_invoice_id;
    END IF;

    RETURN COALESCE(NEW, OLD);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Payment status must be judged against the tax-inclusive total
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_invoice_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
    v_invoice_id    uuid;
    v_invoice_total numeric;
    v_paid_total    numeric;
    v_due_date      date;
    v_new_status    text;
BEGIN
    v_invoice_id := COALESCE(NEW.invoice_id, OLD.invoice_id);

    -- invoices.amount is now authoritative (kept correct by
    -- sync_invoice_amount above), so read it directly instead of
    -- re-deriving a pre-tax figure from the line items.
    SELECT i.amount, i.due_date::date
      INTO v_invoice_total, v_due_date
      FROM invoices i
     WHERE i.id = v_invoice_id;

    SELECT COALESCE(SUM(amount), 0)
      INTO v_paid_total
      FROM payments
     WHERE invoice_id = v_invoice_id;

    v_invoice_total := ROUND(COALESCE(v_invoice_total, 0), 2);

    IF v_invoice_total > 0 AND v_paid_total >= v_invoice_total THEN
        -- Guarded on > 0 so a zero-value invoice with zero payments is not
        -- reported as 'paid' (the previous version did exactly that).
        v_new_status := 'paid';
    ELSIF v_due_date IS NOT NULL AND v_due_date < CURRENT_DATE THEN
        v_new_status := 'overdue';
    ELSE
        v_new_status := 'sent';
    END IF;

    UPDATE invoices
       SET status = v_new_status
     WHERE id = v_invoice_id
       AND status <> 'draft';   -- never auto-promote a draft

    RETURN COALESCE(NEW, OLD);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Backfill existing invoices that carry line items
--
-- Every invoice written before this migration has amount = pre-tax subtotal.
-- Recompute from the canonical formula. Invoices with no line items are
-- untouched.
-- ---------------------------------------------------------------------------
UPDATE invoices i
   SET amount = agg.correct_amount
  FROM (
      SELECT ii.invoice_id,
             ROUND(
                 COALESCE(SUM(ii.total), 0)
               + COALESCE(SUM(ii.tax_amount), 0)
               - COALESCE(MAX(inv.discount_amount), 0)
               + COALESCE(MAX(inv.adjustment), 0)
             , 2) AS correct_amount
        FROM invoice_items ii
        JOIN invoices inv ON inv.id = ii.invoice_id
       GROUP BY ii.invoice_id
  ) agg
 WHERE i.id = agg.invoice_id
   AND i.amount IS DISTINCT FROM agg.correct_amount;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: must return zero rows (every itemised invoice header now
-- equals the canonical total).
-- ---------------------------------------------------------------------------
-- SELECT i.id, i.invoice_number, i.amount AS stored,
--        ROUND(SUM(ii.total) + SUM(ii.tax_amount)
--              - COALESCE(MAX(i.discount_amount),0)
--              + COALESCE(MAX(i.adjustment),0), 2) AS expected
--   FROM invoices i
--   JOIN invoice_items ii ON ii.invoice_id = i.id
--  GROUP BY i.id, i.invoice_number, i.amount
-- HAVING i.amount IS DISTINCT FROM ROUND(SUM(ii.total) + SUM(ii.tax_amount)
--              - COALESCE(MAX(i.discount_amount),0)
--              + COALESCE(MAX(i.adjustment),0), 2);
