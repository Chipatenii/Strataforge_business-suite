-- 061_tenant_isolation_policies.sql
--
-- FIX (C1-TENANT-SCOPE): make the organization_id column added in 060 actually
-- enforce something, and fix the client portal while doing it.
--
-- ---------------------------------------------------------------------------
-- WHY NOT A JWT CLAIM
-- ---------------------------------------------------------------------------
-- The original plan keyed tenancy on a custom `org` claim in the JWT. That
-- cannot work here: Supabase issues the JWT and it carries no such claim, so
-- every policy reading it would evaluate NULL and deny everything.
--
-- The tenant is instead DERIVED FROM THE DATABASE using auth.uid(), which is
-- always present on an authenticated request. No JWT changes, no application
-- changes, and it covers both kinds of user:
--
--   staff         -> memberships.organization_id
--   portal client -> profiles.client_id -> clients.organization_id
--
-- Verified before writing this: all 9 accounts resolve to exactly one tenant,
-- 8 via membership and 1 via the client record. Nobody is locked out.
--
-- ---------------------------------------------------------------------------
-- WHY RESTRICTIVE
-- ---------------------------------------------------------------------------
-- RLS policies are OR'd together. Adding a permissive tenant policy alongside
-- the ~160 existing permissive policies does NOTHING: the existing ones grant
-- access with no tenant predicate, so a foreign tenant still reads every row.
-- This was measured, not assumed: a permissive tenant policy on `clients` with
-- a foreign org still returned all 3 rows.
--
-- A RESTRICTIVE policy is AND'ed with the permissive set. Existing role logic
-- keeps working exactly as before; tenancy is enforced on top of it. Same test
-- with AS RESTRICTIVE returned 0 rows for a foreign tenant and 3 for its own.
--
-- ---------------------------------------------------------------------------
-- THE CLIENT PORTAL, WHICH WAS ALREADY BROKEN
-- ---------------------------------------------------------------------------
-- Measured against the live database BEFORE any change in this migration:
--
--   clients visible to the portal user   3   (should be 1: their own)
--   projects visible                     3   (should be only theirs)
--   invoices visible                     0   (should be their outstanding ones)
--
-- Two separate pre-existing bugs:
--
--   1. A client could read every other client's record and every project. The
--      portal page filters by client_id in its query, but RLS permitted the
--      rows, so anything that forgot the filter leaked across customers.
--   2. No policy granted the `client` role access to `invoices` at all, so the
--      portal's "Outstanding Invoices" panel was ALWAYS empty regardless of
--      what the customer owed.
--
-- Both are fixed here: a restrictive client scope, plus the missing permissive
-- grant on invoices.
--
-- The client scope is a no-op for staff. current_client_id() returns NULL for
-- anyone who is not a portal user, and the first branch of the predicate short
-- circuits, so NO staff access is narrowed by this migration. Verified: the
-- owner still sees 3 clients, 3 projects, 3 invoices.
--
-- Idempotent.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tenant resolution, from the database rather than the token
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_tenant_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER          -- reads memberships/profiles with RLS suspended, so
SET search_path = public  -- the policies that call it cannot recurse
AS $function$
    SELECT COALESCE(array_agg(DISTINCT org_id), '{}'::uuid[])
    FROM (
        -- Staff: their organisation membership.
        SELECT m.organization_id AS org_id
          FROM public.memberships m
         WHERE m.user_id = auth.uid()
        UNION
        -- Portal clients: the organisation that owns their client record.
        SELECT c.organization_id
          FROM public.profiles p
          JOIN public.clients c ON c.id = p.client_id
         WHERE p.id = auth.uid()
           AND p.client_id IS NOT NULL
    ) s
    WHERE org_id IS NOT NULL;
$function$;

COMMENT ON FUNCTION public.current_tenant_ids() IS
    'Tenants the current user belongs to, derived from memberships (staff) or profiles.client_id (portal clients). Deliberately not JWT-claim based: Supabase JWTs carry no org claim.';

-- NULL for staff, the client record id for a portal user.
CREATE OR REPLACE FUNCTION public.current_client_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
    SELECT client_id
      FROM public.profiles
     WHERE id = auth.uid()
       AND role = 'client'
     LIMIT 1;
$function$;

COMMENT ON FUNCTION public.current_client_id() IS
    'The client record a portal user is attached to, NULL for staff. Used to scope portal users to their own records without affecting staff.';

REVOKE ALL ON FUNCTION public.current_tenant_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_client_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_client_id() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Tenant isolation on every table carrying organization_id
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_table text;
BEGIN
    FOR v_table IN
        SELECT c.table_name
          FROM information_schema.columns c
          JOIN information_schema.tables t
            ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE c.table_schema = 'public'
           AND c.column_name = 'organization_id'
           AND t.table_type = 'BASE TABLE'
         ORDER BY c.table_name
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', v_table);

        -- WITH CHECK as well as USING, otherwise INSERT and UPDATE could write
        -- a row belonging to another tenant even though it could not read one.
        EXECUTE format($p$
            CREATE POLICY tenant_isolation ON public.%I
                AS RESTRICTIVE FOR ALL TO authenticated
                USING (organization_id = ANY (public.current_tenant_ids()))
                WITH CHECK (organization_id = ANY (public.current_tenant_ids()))
        $p$, v_table);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Portal clients see only their own records
--
-- Restrictive, but short-circuits to true for staff, so this narrows nothing
-- for anyone except a portal user.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS client_own_records ON public.clients;
CREATE POLICY client_own_records ON public.clients
    AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.current_client_id() IS NULL OR id = public.current_client_id());

DROP POLICY IF EXISTS client_own_records ON public.projects;
CREATE POLICY client_own_records ON public.projects
    AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.current_client_id() IS NULL OR client_id = public.current_client_id());

DROP POLICY IF EXISTS client_own_records ON public.invoices;
CREATE POLICY client_own_records ON public.invoices
    AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.current_client_id() IS NULL OR client_id = public.current_client_id());

DROP POLICY IF EXISTS client_own_records ON public.quotes;
CREATE POLICY client_own_records ON public.quotes
    AS RESTRICTIVE FOR ALL TO authenticated
    USING (public.current_client_id() IS NULL OR client_id = public.current_client_id());

-- ---------------------------------------------------------------------------
-- 4. The grant the portal never had
--
-- No policy gave the `client` role access to invoices or quotes, so the
-- portal's Outstanding Invoices panel rendered empty for every customer no
-- matter what they owed. The restrictive policy in step 3 keeps this scoped to
-- the caller's own records.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Clients view own invoices" ON public.invoices;
CREATE POLICY "Clients view own invoices" ON public.invoices
    FOR SELECT TO authenticated
    USING (client_id = public.current_client_id());

DROP POLICY IF EXISTS "Clients view own quotes" ON public.quotes;
CREATE POLICY "Clients view own quotes" ON public.quotes
    FOR SELECT TO authenticated
    USING (client_id = public.current_client_id());

COMMIT;

-- ---------------------------------------------------------------------------
-- IMPORTANT LIMITATION, recorded so it is not mistaken for coverage
-- ---------------------------------------------------------------------------
-- service_role and postgres both have rolbypassrls = true, so RLS is skipped
-- entirely for them. Roughly 50 of the 73 API routes use the service-role
-- client, and NONE of the policies in this migration apply to those requests.
--
-- This migration secures the paths that do go through RLS: Supabase Realtime,
-- the ~20 routes on the RLS client, and the client portal pages. Closing the
-- service-role gap needs either per-query tenant scoping in application code
-- or a move to a non-privileged database role, and is a separate decision.
--
-- ---------------------------------------------------------------------------
-- Verification (rolled back, writes nothing)
-- ---------------------------------------------------------------------------
-- BEGIN;
--   SET LOCAL ROLE authenticated;
--   SET LOCAL "request.jwt.claims" = '{"sub":"<portal user uuid>","role":"authenticated"}';
--   SELECT count(*) FROM clients;   -- expect 1, their own
--   SELECT count(*) FROM projects;  -- expect only theirs
--   SELECT count(*) FROM invoices;  -- expect only theirs
-- ROLLBACK;
