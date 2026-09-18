-- 055_rls_owner_role_parity.sql
--
-- FIX (High #7): no RLS policy recognised the `owner` role.
--
-- lib/permissions.ts assigns `owner` and `admin` the identical
-- ADMIN_PERMISSIONS array, so the application treats them as equivalent. The
-- database did not: every policy written before the `owner` role existed tests
-- the literal 'admin' and nothing else. The live workspace has exactly one
-- `owner` and zero `admin` accounts, so the owner was the least privileged
-- staff member in the database.
--
-- Most routes hide this because they use the service-role client, which
-- bypasses RLS. The 20 routes that use the RLS client do not. The clearest
-- symptom: app/api/reports/financial/route.ts passes its `reports:finance`
-- permission check, then reads `invoices` and `expenses` through RLS and gets
-- nothing, so the owner's profit-and-loss report renders all zeros with a
-- 200 OK. Same shape for /api/checkins, /api/comments, /api/activity,
-- /api/files/[id], /api/hr/* and the client portal.
--
-- This migration rewrites every policy whose expression tests the 'admin'
-- literal so that it accepts 'owner' as well. Two textual substitutions cover
-- every pattern present in this database:
--
--     ARRAY['admin'::text, ...   ->  ARRAY['owner'::text, 'admin'::text, ...
--     = 'admin'::text            ->  = ANY (ARRAY['owner'::text, 'admin'::text])
--
-- The rewrite is deliberately conservative:
--   * It matches on the quoted literal 'admin'::text, so the `notifications`
--     policies (which reference an `admin_id` COLUMN) are untouched.
--   * chat_is_admin() already resolves ('owner','admin') correctly -- the chat
--     module was written after the role existed -- so the chat policies match
--     nothing and are left alone.
--   * has_role_in(org, ARRAY['owner','admin']) on `invitations` already lists
--     owner, so it matches nothing.
--   * A policy is only dropped and recreated when the substitution actually
--     changed its text, so no policy is needlessly churned.
--
-- Role grants, command, permissiveness and WITH CHECK clauses are carried
-- across verbatim; only the role list inside the expression widens. Nothing
-- that could previously read a row loses access.
--
-- NOTE: this widens access, it does not narrow it. The pre-existing duplicate
-- and contradictory policies left behind by stacked migrations (invoices has
-- five overlapping ALL policies, tasks has five, and two `tasks` policies
-- still reference a 'project_manager' role that does not exist in
-- profiles_role_check) are NOT consolidated here. That is a separate piece of
-- work with its own blast radius.
--
-- Idempotent: re-running matches nothing, because every rewritten policy then
-- contains 'owner'.

BEGIN;

DO $$
DECLARE
    r           record;
    v_new_qual  text;
    v_new_check text;
    v_sql       text;
    v_count     integer := 0;
BEGIN
    FOR r IN
        SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
          FROM pg_policies
         WHERE schemaname = 'public'
           AND (qual LIKE '%''admin''::text%' OR with_check LIKE '%''admin''::text%')
         ORDER BY tablename, policyname
    LOOP
        v_new_qual  := r.qual;
        v_new_check := r.with_check;

        -- Widen an existing role list.
        v_new_qual  := replace(v_new_qual,  'ARRAY[''admin''::text', 'ARRAY[''owner''::text, ''admin''::text');
        v_new_check := replace(v_new_check, 'ARRAY[''admin''::text', 'ARRAY[''owner''::text, ''admin''::text');

        -- Promote a bare equality to a role list.
        v_new_qual  := replace(v_new_qual,  '= ''admin''::text', '= ANY (ARRAY[''owner''::text, ''admin''::text])');
        v_new_check := replace(v_new_check, '= ''admin''::text', '= ANY (ARRAY[''owner''::text, ''admin''::text])');

        -- Only touch the policy if something actually changed.
        IF v_new_qual IS NOT DISTINCT FROM r.qual
           AND v_new_check IS NOT DISTINCT FROM r.with_check THEN
            CONTINUE;
        END IF;

        EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);

        v_sql := format(
            'CREATE POLICY %I ON public.%I AS %s FOR %s TO %s',
            r.policyname,
            r.tablename,
            r.permissive,
            r.cmd,
            array_to_string(r.roles, ', ')
        );

        IF v_new_qual IS NOT NULL THEN
            v_sql := v_sql || format(' USING (%s)', v_new_qual);
        END IF;

        IF v_new_check IS NOT NULL THEN
            v_sql := v_sql || format(' WITH CHECK (%s)', v_new_check);
        END IF;

        EXECUTE v_sql;

        v_count := v_count + 1;
        RAISE NOTICE 'owner parity: %.%', r.tablename, r.policyname;
    END LOOP;

    RAISE NOTICE 'Rewrote % policies for owner parity', v_count;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: must return zero rows. Any policy still testing the 'admin'
-- literal without 'owner' beside it was missed.
-- ---------------------------------------------------------------------------
-- SELECT tablename, policyname, cmd, qual, with_check
--   FROM pg_policies
--  WHERE schemaname = 'public'
--    AND (qual LIKE '%''admin''::text%' OR with_check LIKE '%''admin''::text%')
--    AND COALESCE(qual, '')        NOT LIKE '%''owner''::text%'
--    AND COALESCE(with_check, '')  NOT LIKE '%''owner''::text%';
--
-- Functional check as the real owner (rolls back, writes nothing):
--   BEGIN;
--     SET LOCAL role authenticated;
--     SET LOCAL request.jwt.claims =
--       '{"sub":"<owner uuid>","role":"authenticated"}';
--     SELECT count(*) FROM invoices;   -- 0 before this migration
--     SELECT count(*) FROM projects;   -- 0 before this migration
--   ROLLBACK;
