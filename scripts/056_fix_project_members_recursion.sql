-- 056_fix_project_members_recursion.sql
--
-- FIX: infinite recursion in the project_members RLS policy.
--
--     ERROR: 42P17: infinite recursion detected in policy for relation "project_members"
--
-- The policy "Members can view team mates" on project_members reads
-- project_members:
--
--     project_id IN (
--         SELECT project_members_1.project_id
--           FROM project_members project_members_1
--          WHERE project_members_1.user_id = auth.uid()
--     )
--
-- Evaluating that subquery re-applies the same policy to the same table, which
-- re-evaluates the subquery, and Postgres aborts. The policy on `projects`
-- named "Members can view their projects" reads project_members too, so
-- SELECTing `projects` as any authenticated user also fails. Both tables are
-- unreadable through RLS for everyone, not just the owner.
--
-- Migrations 015a, 023, 025 and 046a are all named after fixing recursion, so
-- this shape has regressed repeatedly. The durable fix is the one the chat
-- module already uses (scripts/037, `is_channel_member`): a SECURITY DEFINER
-- helper that reads the membership table with RLS suspended, so the policy
-- never re-enters itself. Using the established in-repo pattern rather than
-- inventing a new one.
--
-- Idempotent: safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Membership lookup that cannot recurse
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_project_member(p_project uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER              -- runs as owner, so RLS on project_members is not re-applied
SET search_path = public
AS $function$
    SELECT EXISTS (
        SELECT 1
          FROM public.project_members
         WHERE project_id = p_project
           AND user_id = auth.uid()
    );
$function$;

-- Only signed-in users need this; anon has no auth.uid() and would always get
-- false, so there is no reason to expose it.
REVOKE ALL ON FUNCTION public.is_project_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_project_member(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Replace the self-referential policy
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can view team mates" ON public.project_members;

CREATE POLICY "Members can view team mates"
    ON public.project_members
    FOR SELECT
    TO authenticated
    USING (public.is_project_member(project_id));

-- ---------------------------------------------------------------------------
-- 3. The projects policy reads project_members; route it through the helper
--    too so it never depends on that table's policy set.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can view their projects" ON public.projects;

CREATE POLICY "Members can view their projects"
    ON public.projects
    FOR SELECT
    TO authenticated
    USING (public.is_project_member(id));

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification (rolls back, writes nothing). Both counts must return a number
-- rather than raising 42P17.
-- ---------------------------------------------------------------------------
-- BEGIN;
--   SET LOCAL role authenticated;
--   SET LOCAL "request.jwt.claims" = '{"sub":"<any user uuid>","role":"authenticated"}';
--   SELECT count(*) FROM project_members;
--   SELECT count(*) FROM projects;
-- ROLLBACK;
--
-- ---------------------------------------------------------------------------
-- NOT ADDRESSED HERE, deliberately: `projects` also carries two policies that
-- grant far more than their names suggest.
--
--   "Auth view projects"                      USING (auth.role() = 'authenticated')
--   "Authenticated users view active projects" USING (status = 'active')
--
-- RLS policies are OR'd, so either one alone makes every project readable by
-- every signed-in user, including the `client` role, which defeats
-- "Clients can view their own projects" beside them. Removing them narrows
-- access, which can break working screens, so it needs its own migration and
-- its own testing rather than riding along with a recursion fix.
-- ---------------------------------------------------------------------------
