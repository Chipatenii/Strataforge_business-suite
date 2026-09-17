-- 052_lock_down_financial_views.sql
--
-- FIX (Critical #1): the general ledger was readable by anonymous callers.
--
-- Eight reporting views were created with the default SECURITY DEFINER
-- semantics (they run as the view owner, so RLS on the underlying tables is
-- bypassed) AND carried SELECT for `anon` and `authenticated`. PostgREST
-- publishes every relation in `public`, so anyone holding the anon key --
-- which ships inside the browser bundle -- could read the whole chart of
-- accounts, revenue by client, cash flow and AR aging with a single request
-- and no login:
--
--   curl -H "apikey: <NEXT_PUBLIC_SUPABASE_ANON_KEY>" \
--        "https://<ref>.supabase.co/rest/v1/trial_balance"
--
-- Every live consumer of these views goes through the service-role client
-- (app/api/accounting/trial-balance/route.ts:25, :31 and
-- app/api/admin/reports/finance/route.ts:24, :32), and service_role holds
-- BYPASSRLS, so revoking anon/authenticated does not change application
-- behaviour. lib/data/reports.ts also references three of them but is not
-- imported anywhere.
--
-- Two independent controls are applied so neither alone is load-bearing:
--   1. REVOKE   -- PostgREST cannot read the view as anon/authenticated.
--   2. security_invoker -- if a grant is ever restored by accident, the
--      view now runs with the caller's privileges and RLS applies.
--
-- Idempotent: safe to re-run.

BEGIN;

DO $$
DECLARE
    v_view text;
    v_views text[] := ARRAY[
        'trial_balance',
        'account_balances',
        'client_profit_summary',
        'monthly_revenue_summary',
        'cashflow_summary',
        'ar_aging_buckets',
        'project_profit_summary',
        'invoice_totals_and_balances'
    ];
BEGIN
    FOREACH v_view IN ARRAY v_views LOOP
        -- Skip cleanly if a view is absent in this environment.
        IF NOT EXISTS (
            SELECT 1 FROM pg_views
            WHERE schemaname = 'public' AND viewname = v_view
        ) THEN
            RAISE NOTICE 'Skipping %: view not present', v_view;
            CONTINUE;
        END IF;

        -- 1. Remove every privilege from the two PostgREST-facing roles.
        --    The original grants included INSERT/UPDATE/DELETE/TRUNCATE as
        --    well as SELECT, so REVOKE ALL is deliberate.
        EXECUTE format('REVOKE ALL ON public.%I FROM anon', v_view);
        EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', v_view);

        -- 2. Run as the caller, not the owner, so RLS is enforced.
        --    Requires PG15+; this project runs PG17.
        EXECUTE format('ALTER VIEW public.%I SET (security_invoker = on)', v_view);

        -- 3. service_role drives every legitimate read (and bypasses RLS).
        EXECUTE format('GRANT SELECT ON public.%I TO service_role', v_view);

        RAISE NOTICE 'Locked down %', v_view;
    END LOOP;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: must return zero rows.
-- ---------------------------------------------------------------------------
-- SELECT table_name, grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public'
--   AND grantee IN ('anon', 'authenticated')
--   AND table_name IN (
--     'trial_balance','account_balances','client_profit_summary',
--     'monthly_revenue_summary','cashflow_summary','ar_aging_buckets',
--     'project_profit_summary','invoice_totals_and_balances'
--   );
--
-- And every view must now report security_invoker=true:
-- SELECT c.relname, c.reloptions
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relkind = 'v'
--   AND c.relname IN ('trial_balance','account_balances','cashflow_summary');
