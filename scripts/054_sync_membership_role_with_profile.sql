-- 054_sync_membership_role_with_profile.sql
--
-- FIX (High #8): demoting an admin did not remove their power.
--
-- The application has two role columns and reads them from different places:
--
--   profiles.role     -- what hasPermission() reads (lib/permissions.ts), so
--                        it governs every API route in the app.
--   memberships.role  -- what the invitation endpoints read
--                        (app/api/invitations/route.ts:15,
--                         app/api/invitations/roles/route.ts:18,
--                         app/api/invitations/[id]/route.ts:37).
--
-- Only `profiles.role` was ever written by the members admin screen
-- (app/api/admin/members/[memberId]/route.ts). `memberships.role` was written
-- once, by the invitation-accept trigger, and never again. So demoting an
-- admin left memberships.role = 'admin' intact and they kept the ability to
-- invite new members at any role and to revoke pending invitations --
-- indefinitely, with the UI showing them as a plain team member.
--
-- The drift was already live before this migration: one account read
-- 'graphic_designer' in profiles and 'social_media_manager' in memberships.
--
-- `profiles.role` is the source of truth because it is what the permission
-- layer consults. This migration makes `memberships.role` a derived value:
-- a trigger keeps it in step no matter which code path performs the update,
-- so the two can never diverge again.
--
-- Deliberately does NOT create missing membership rows. A `client` profile
-- legitimately has no membership (clients are external, not organization
-- members), and inventing one would grant portal users an org footprint they
-- should not have.
--
-- memberships.role has no CHECK constraint, and profiles.role is constrained
-- to the known enum, so every value this copies across is already valid.
--
-- Idempotent: safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Backfill existing divergence
-- ---------------------------------------------------------------------------
UPDATE memberships m
   SET role = p.role
  FROM profiles p
 WHERE p.id = m.user_id
   AND m.role IS DISTINCT FROM p.role;

-- ---------------------------------------------------------------------------
-- 2. Keep them in step from here on
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_membership_role_from_profile()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
    -- Mirror the authoritative role onto every membership this user holds.
    -- No-op for users with no membership row (e.g. client portal accounts).
    UPDATE memberships
       SET role = NEW.role
     WHERE user_id = NEW.id
       AND role IS DISTINCT FROM NEW.role;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS profiles_sync_membership_role ON public.profiles;

CREATE TRIGGER profiles_sync_membership_role
    AFTER UPDATE OF role ON public.profiles
    FOR EACH ROW
    WHEN (OLD.role IS DISTINCT FROM NEW.role)
    EXECUTE FUNCTION public.sync_membership_role_from_profile();

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: must return zero rows.
-- ---------------------------------------------------------------------------
-- SELECT p.id, p.role AS profile_role, m.role AS membership_role
--   FROM profiles p
--   JOIN memberships m ON m.user_id = p.id
--  WHERE p.role IS DISTINCT FROM m.role;
--
-- Functional check (rolls back, writes nothing):
--   BEGIN;
--     UPDATE profiles SET role = 'team_member'
--      WHERE id = (SELECT user_id FROM memberships WHERE role = 'admin' LIMIT 1);
--     SELECT p.role, m.role FROM profiles p JOIN memberships m ON m.user_id = p.id
--      WHERE p.id = (SELECT user_id FROM memberships LIMIT 1);
--   ROLLBACK;
