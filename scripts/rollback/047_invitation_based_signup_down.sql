-- =============================================================================
-- Migration 047 DOWN: revert invitation-based signup
-- =============================================================================
-- Restores the pre-047 trigger and drops the new tables. Existing data in
-- organizations/memberships/invitations is lost on rollback — coordinate with
-- backfill (048) before running.
-- =============================================================================

-- Restore original trigger from 001_create_tables.sql
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''),
    NEW.email,
    'team_member'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Drop helper functions
DROP FUNCTION IF EXISTS public.my_default_org();
DROP FUNCTION IF EXISTS public.has_role_in(uuid, text[]);
DROP FUNCTION IF EXISTS public.is_member_of(uuid);

-- Drop new tables (cascade for FK refs from memberships/invitations)
DROP TABLE IF EXISTS public.invitations CASCADE;
DROP TABLE IF EXISTS public.memberships CASCADE;
DROP TABLE IF EXISTS public.invitable_roles CASCADE;
DROP TABLE IF EXISTS public.organizations CASCADE;

-- Restore pre-047 role check (without 'owner')
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN (
    'admin', 'team_member', 'virtual_assistant', 'developer',
    'social_media_manager', 'book_keeper', 'marketing', 'sales',
    'graphic_designer', 'client'
  ));
