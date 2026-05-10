-- =============================================================================
-- Migration 047: Invitation-Based Signup (Scope A)
-- =============================================================================
-- Converts public role-picking signup into:
--   * Public /auth/sign-up creates a NEW organization + owner membership.
--   * All other team members must be invited via /auth/accept-invite?token=...
--
-- Scope A: keeps profiles.role + lib/permissions.ts unchanged for back-compat.
-- Adds organizations / memberships / invitations tables. RLS on those is
-- membership-based; existing per-feature RLS continues to use get_my_role().
--
-- Reversible: see 047_invitation_based_signup_down.sql for the inverse script.
-- =============================================================================

-- 0. Extensions ---------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for digest() in trigger

-- 1. Allow 'owner' on profiles.role (back-compat with lib/permissions.ts) ----
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_role_check' AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
  END IF;
END $$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN (
    'owner',
    'admin',
    'team_member',
    'virtual_assistant',
    'developer',
    'social_media_manager',
    'book_keeper',
    'marketing',
    'sales',
    'graphic_designer',
    'client'
  ));

-- 2. organizations ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 3. memberships --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.memberships (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  role            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, organization_id)
);

CREATE INDEX IF NOT EXISTS idx_memberships_org ON public.memberships(organization_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON public.memberships(user_id);

-- 4. invitable_roles allowlist (server-trusted) ------------------------------
CREATE TABLE IF NOT EXISTS public.invitable_roles (
  role text PRIMARY KEY
);

INSERT INTO public.invitable_roles(role) VALUES
  ('admin'),
  ('book_keeper'),
  ('virtual_assistant'),
  ('developer'),
  ('social_media_manager'),
  ('graphic_designer'),
  ('marketing'),
  ('sales')
ON CONFLICT DO NOTHING;
-- 'owner' deliberately excluded: set only at org creation or via transfer flow.
-- 'client' deliberately excluded: uses the existing portal invite flow.
-- 'team_member' deliberately excluded: legacy default, not a concrete role.

-- 5. invitations --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invitations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           citext NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  role            text NOT NULL REFERENCES public.invitable_roles(role),
  token_hash      bytea NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  accepted_at     timestamptz,
  revoked_at      timestamptz,
  created_by      uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invitations_org_pending
  ON public.invitations(organization_id)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_invitations_email ON public.invitations(email);

-- 6. RLS helper functions -----------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_member_of(p_org uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE user_id = auth.uid() AND organization_id = p_org
  );
$$;

CREATE OR REPLACE FUNCTION public.has_role_in(p_org uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE user_id = auth.uid()
      AND organization_id = p_org
      AND role = ANY(p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.my_default_org()
RETURNS uuid
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT organization_id
  FROM public.memberships
  WHERE user_id = auth.uid()
  ORDER BY created_at ASC
  LIMIT 1;
$$;

-- 7. RLS policies for the new tables -----------------------------------------

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitable_roles ENABLE ROW LEVEL SECURITY;

-- organizations
DROP POLICY IF EXISTS "Members view their organizations" ON public.organizations;
CREATE POLICY "Members view their organizations"
  ON public.organizations FOR SELECT
  USING (public.is_member_of(id));

-- writes go through server (service role); no client-side INSERT/UPDATE policies.

-- memberships
DROP POLICY IF EXISTS "Members view memberships in their org" ON public.memberships;
CREATE POLICY "Members view memberships in their org"
  ON public.memberships FOR SELECT
  USING (public.is_member_of(organization_id));

-- writes via server only.

-- invitations
DROP POLICY IF EXISTS "Owners and admins view invitations" ON public.invitations;
CREATE POLICY "Owners and admins view invitations"
  ON public.invitations FOR SELECT
  USING (public.has_role_in(organization_id, ARRAY['owner','admin']));

-- writes via server only.

-- invitable_roles: read-only public reference table
DROP POLICY IF EXISTS "Authenticated read invitable roles" ON public.invitable_roles;
CREATE POLICY "Authenticated read invitable roles"
  ON public.invitable_roles FOR SELECT
  USING (auth.role() = 'authenticated');

-- 8. Trigger: handle new auth user (replaces 001_create_tables.sql trigger) ---
--
-- Three paths:
--   (1) app_metadata.invitation_id present  → validate invitation + accept it
--                                            + create membership + profile.
--   (2) user_metadata.signup_business_name  → create org + owner membership
--                                            + profile.role='owner'.
--   (3) Neither                             → stub profile only (for the
--                                            existing admin-invited client
--                                            flow that calls inviteUserByEmail
--                                            and then upserts the profile).
--
-- A public anon signup that hits neither (1) nor (2) creates a profile but
-- no membership — useless on its own. The /auth/sign-up server action
-- guarantees (2); /auth/accept-invite/accept guarantees (1).

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_invitation_id uuid;
  v_business_name text;
  v_full_name     text;
  v_org_id        uuid;
  v_invite        public.invitations%ROWTYPE;
  v_role          text;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data ->> 'full_name', '');

  -- Path (1): invitation acceptance
  v_invitation_id := NULLIF(NEW.raw_app_meta_data ->> 'invitation_id', '')::uuid;
  IF v_invitation_id IS NOT NULL THEN
    SELECT * INTO v_invite
    FROM public.invitations
    WHERE id = v_invitation_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invitation not found' USING ERRCODE = 'check_violation';
    END IF;
    IF v_invite.accepted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Invitation already accepted' USING ERRCODE = 'check_violation';
    END IF;
    IF v_invite.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Invitation revoked' USING ERRCODE = 'check_violation';
    END IF;
    IF v_invite.expires_at <= now() THEN
      RAISE EXCEPTION 'Invitation expired' USING ERRCODE = 'check_violation';
    END IF;
    IF lower(v_invite.email::text) <> lower(NEW.email) THEN
      RAISE EXCEPTION 'Invitation email mismatch' USING ERRCODE = 'check_violation';
    END IF;

    -- Membership for this user in the inviting org, with the invited role.
    INSERT INTO public.memberships (user_id, organization_id, role)
    VALUES (NEW.id, v_invite.organization_id, v_invite.role)
    ON CONFLICT (user_id, organization_id) DO UPDATE SET role = EXCLUDED.role;

    -- Mark invitation consumed.
    UPDATE public.invitations
       SET accepted_at = now()
     WHERE id = v_invite.id;

    -- Profile (back-compat).
    INSERT INTO public.profiles (id, full_name, email, role)
    VALUES (NEW.id, v_full_name, NEW.email, v_invite.role)
    ON CONFLICT (id) DO UPDATE
      SET full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
          email     = EXCLUDED.email,
          role      = EXCLUDED.role;

    RETURN NEW;
  END IF;

  -- Path (2): owner signup
  v_business_name := NULLIF(NEW.raw_user_meta_data ->> 'signup_business_name', '');
  IF v_business_name IS NOT NULL THEN
    INSERT INTO public.organizations (name, owner_user_id)
    VALUES (v_business_name, NEW.id)
    RETURNING id INTO v_org_id;

    INSERT INTO public.memberships (user_id, organization_id, role)
    VALUES (NEW.id, v_org_id, 'owner');

    INSERT INTO public.profiles (id, full_name, email, role)
    VALUES (NEW.id, v_full_name, NEW.email, 'owner')
    ON CONFLICT (id) DO UPDATE
      SET full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
          email     = EXCLUDED.email,
          role      = 'owner';

    RETURN NEW;
  END IF;

  -- Path (3): legacy / admin-invited client. Stub profile, no org.
  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (NEW.id, v_full_name, NEW.email, 'team_member')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =============================================================================
-- End of migration 047. Run 048_backfill_invitation_setup.sql next.
-- =============================================================================
