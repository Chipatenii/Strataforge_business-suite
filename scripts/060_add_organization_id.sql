-- 060_add_organization_id.sql
--
-- FIX (C1-TENANT-SCHEMA): business tables had no tenant column.
--
-- Compliance.md 0 describes the product as "a multi-tenant SaaS business
-- management app for Zambian SMEs". Compliance.md 1 calls tenant isolation the
-- highest-risk item in the whole document. Before this migration,
-- `organization_id` existed on exactly two tables, `invitations` and
-- `memberships`. Every business table was global: invoices, payments, clients,
-- projects, tasks, expenses, time_logs, payroll, chat.
--
-- One organisation exists today, so nothing is currently leaking. The gap is
-- foundational rather than active: onboarding a second tenant would expose the
-- first, including payroll, which is sensitive personal data under the Data
-- Protection Act No. 3 of 2021.
--
-- It also blocks the Java migration. The chosen isolation model is RLS with a
-- per-transaction JWT claim; an RLS policy cannot filter by tenant when there
-- is no tenant column to filter on.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS MIGRATION DOES, AND DELIBERATELY DOES NOT DO
-- ---------------------------------------------------------------------------
-- DOES:  adds organization_id to 43 tables, backfills it, adds the foreign key,
--        an index, a fail-closed DEFAULT, and NOT NULL.
--
-- DOES NOT: add tenant-filtering RLS policies. Those come next, in 061, once
--        the application is known to set the column correctly. Adding the
--        column and the policy in one step means a bug in either shows up as
--        the same symptom (rows vanish), with nothing to bisect.
--
-- ---------------------------------------------------------------------------
-- WHY NOT NULL IS SAFE HERE
-- ---------------------------------------------------------------------------
-- The existing TypeScript code never sets organization_id. NOT NULL without a
-- default would break every INSERT in the app the moment this ran. The DEFAULT
-- below resolves the org from the caller, so current code keeps working
-- unchanged and new code can be explicit.
--
-- The default is FAIL-CLOSED. It resolves the caller's own organisation from
-- `memberships` when there is an authenticated user. When there is not (the
-- service-role client, which is how most of this app writes today) it falls
-- back to the sole organisation, and RAISES if more than one exists. That
-- fallback is correct only while the deployment is single-tenant, so it
-- refuses to guess the moment that stops being true. Silently assigning rows
-- to an arbitrary tenant is the exact failure this whole migration exists to
-- prevent.
--
-- Column order is deliberate: add nullable, backfill explicitly, then set the
-- default, then NOT NULL. Adding the column with the default in one step would
-- evaluate the function during the ADD COLUMN rewrite, which is both slower
-- and harder to reason about.
--
-- Idempotent: safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Refuse to run if the backfill would be ambiguous
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_orgs integer;
BEGIN
    SELECT count(*) INTO v_orgs FROM public.organizations;

    IF v_orgs = 0 THEN
        RAISE EXCEPTION 'No organization exists; nothing to backfill to.';
    END IF;

    IF v_orgs > 1 THEN
        RAISE EXCEPTION
            'Found % organizations. This migration backfills every existing row to a single '
            'organisation and cannot decide which. Backfill per table by hand first.', v_orgs;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Fail-closed tenant resolver, used as the column DEFAULT
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.default_organization_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
    v_org  uuid;
    v_orgs integer;
BEGIN
    -- Preferred: the acting user's own organisation.
    SELECT organization_id INTO v_org
      FROM public.memberships
     WHERE user_id = auth.uid()
     ORDER BY created_at
     LIMIT 1;

    IF v_org IS NOT NULL THEN
        RETURN v_org;
    END IF;

    -- No authenticated user: the service-role client, a trigger, or a cron
    -- job. Safe only while exactly one organisation exists.
    SELECT count(*) INTO v_orgs FROM public.organizations;

    IF v_orgs = 1 THEN
        SELECT id INTO v_org FROM public.organizations LIMIT 1;
        RETURN v_org;
    END IF;

    RAISE EXCEPTION
        'Cannot resolve organization_id: no authenticated user and % organizations exist. '
        'The caller must set organization_id explicitly.', v_orgs
        USING ERRCODE = 'raise_exception';
END;
$function$;

COMMENT ON FUNCTION public.default_organization_id() IS
    'Fail-closed tenant resolver used as the DEFAULT for organization_id. Resolves the caller''s org from memberships, falls back to the sole org, and raises rather than guessing when ambiguous.';

REVOKE ALL ON FUNCTION public.default_organization_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.default_organization_id() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Add, backfill and constrain
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_table  text;
    v_org    uuid;
    v_tables text[] := ARRAY[
        -- Core business records
        'clients', 'projects', 'project_members', 'deals', 'deliverables',
        'tasks', 'task_assignees', 'task_templates', 'task_template_items',
        'time_logs', 'meetings', 'meeting_attendees', 'comments', 'attachments',
        'sops', 'company_files', 'daily_checkins', 'approval_requests',
        -- Finance
        'invoices', 'invoice_items', 'quotes', 'quote_items', 'payments',
        'expenses', 'accounts', 'journal_entries', 'journal_lines',
        'team_payments',
        -- HR
        'performance_reviews', 'onboarding_tasks', 'user_onboarding_progress',
        'time_off_requests',
        -- Chat
        'chat_channels', 'chat_channel_members', 'chat_messages',
        'chat_message_reactions', 'chat_attachments',
        -- Platform
        'notifications', 'push_subscriptions', 'activity_log', 'activity_logs',
        'organization_settings', 'integration_credentials'
    ];
BEGIN
    SELECT id INTO v_org FROM public.organizations LIMIT 1;

    FOREACH v_table IN ARRAY v_tables LOOP
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = v_table
        ) THEN
            RAISE NOTICE 'Skipping %: table not present', v_table;
            CONTINUE;
        END IF;

        -- 2a. Nullable column.
        EXECUTE format(
            'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organization_id uuid',
            v_table
        );

        -- 2b. Backfill, with user triggers suppressed for the duration.
        --
        -- Tagging a row with its tenant is metadata, not a business event, but
        -- the triggers cannot tell. Three would misbehave:
        --
        --   journal_lines.trg_lock_posted_lines_iud
        --       Refuses ANY update to a line belonging to a posted or reversed
        --       entry, whichever column changed. This is correct ledger
        --       immutability (Compliance.md 2) and it hard-failed the first
        --       attempt at this migration.
        --   invoice_items.items_sync_invoice_amount
        --       Would recompute invoices.amount once per line item.
        --   payments.payment_sync_invoice_status
        --       Would recompute invoice status once per payment.
        --
        -- The last two are idempotent and would land on the same values, but
        -- firing them is pointless work and needless risk during a bulk write.
        -- The task triggers are guarded on a status transition and would not
        -- fire, but they are suppressed too rather than relying on that.
        --
        -- DISABLE TRIGGER USER leaves internal foreign-key triggers active, so
        -- referential integrity is still enforced throughout. Both statements
        -- are inside this transaction, so a failure anywhere restores every
        -- trigger automatically; the guards cannot be left off.
        EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', v_table);

        EXECUTE format(
            'UPDATE public.%I SET organization_id = %L WHERE organization_id IS NULL',
            v_table, v_org
        );

        EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', v_table);

        -- 2c. Foreign key. Deleting a tenant removes its data.
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
             WHERE conname = format('%s_organization_id_fkey', v_table)
        ) THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD CONSTRAINT %I '
                'FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE',
                v_table, format('%s_organization_id_fkey', v_table)
            );
        END IF;

        -- 2d. Default, so existing application code keeps working.
        EXECUTE format(
            'ALTER TABLE public.%I ALTER COLUMN organization_id SET DEFAULT public.default_organization_id()',
            v_table
        );

        -- 2e. NOT NULL, now that every row is populated and new rows default.
        EXECUTE format(
            'ALTER TABLE public.%I ALTER COLUMN organization_id SET NOT NULL',
            v_table
        );

        -- 2f. Index: every RLS policy added in 061 filters on this column.
        EXECUTE format(
            'CREATE INDEX IF NOT EXISTS %I ON public.%I (organization_id)',
            format('idx_%s_organization_id', v_table), v_table
        );

        RAISE NOTICE 'organization_id ready on %', v_table;
    END LOOP;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- NOT INCLUDED, and why
-- ---------------------------------------------------------------------------
-- profiles            a user is scoped to an org through `memberships`, which
--                     already carries organization_id. Duplicating it on
--                     profiles creates a second source of truth for the same
--                     fact, which is the bug that scripts/054 exists to fix.
-- organizations       it IS the tenant.
-- invitations         already has organization_id.
-- memberships         already has organization_id.
-- invitable_roles     a global lookup of role names, identical for every tenant.
-- exchange_rates      global FX reference data.
-- statutory_rates     scoped by `jurisdiction`, not by tenant. Zambian PAYE
--                     bands are the same for every Zambian tenant.
--
-- FOLLOW-UP REQUIRED (not done here):
--   * integration_credentials has a UNIQUE constraint on `provider` alone, and
--     app/api/integrations/google/callback upserts with onConflict:"provider".
--     With more than one tenant that is wrong: it must become
--     UNIQUE (provider, organization_id) and the upsert updated to match.
--     Left alone because changing it requires the application change in the
--     same breath.
--   * Tenant-filtering RLS policies: scripts/061.
--
-- ---------------------------------------------------------------------------
-- Verification: must return zero rows.
-- ---------------------------------------------------------------------------
-- SELECT table_name FROM information_schema.tables t
--  WHERE table_schema='public' AND table_type='BASE TABLE'
--    AND table_name NOT IN ('organizations','invitable_roles','exchange_rates',
--                           'statutory_rates','profiles')
--    AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
--                     WHERE c.table_schema='public' AND c.table_name=t.table_name
--                       AND c.column_name='organization_id');
