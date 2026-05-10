-- =============================================================================
-- Migration 048: Backfill — single org for all existing users
-- =============================================================================
-- Strategy: every existing public.profiles row (except clients) becomes a
-- member of one organization, named from organization_settings(id=1).
-- Owner = oldest 'admin' profile, falling back to the oldest profile.
--
-- Safe to re-run: gated on "no organizations exist yet".
-- Run AFTER 047_invitation_based_signup.sql, BEFORE flipping the signup UI.
-- =============================================================================

DO $$
DECLARE
  v_org_id   uuid;
  v_owner_id uuid;
  v_org_name text;
BEGIN
  -- Idempotency guard: bail if any organization already exists.
  IF EXISTS (SELECT 1 FROM public.organizations LIMIT 1) THEN
    RAISE NOTICE 'Backfill skipped: organizations table is non-empty.';
    RETURN;
  END IF;

  -- Pick org name from organization_settings (single-row config); fall back.
  SELECT name INTO v_org_name FROM public.organization_settings WHERE id = 1;
  v_org_name := COALESCE(NULLIF(v_org_name, ''), 'StrataForge Workspace');

  -- Pick owner: oldest admin → oldest profile → none (abort).
  SELECT id INTO v_owner_id
  FROM public.profiles
  WHERE role = 'admin'
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_owner_id IS NULL THEN
    SELECT id INTO v_owner_id
    FROM public.profiles
    WHERE role <> 'client' OR role IS NULL
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_owner_id IS NULL THEN
    RAISE NOTICE 'Backfill skipped: no eligible profiles to assign as owner.';
    RETURN;
  END IF;

  -- Create the org.
  INSERT INTO public.organizations (name, owner_user_id)
  VALUES (v_org_name, v_owner_id)
  RETURNING id INTO v_org_id;

  -- Stamp owner role on the chosen user (replaces 'admin' for that user).
  UPDATE public.profiles SET role = 'owner' WHERE id = v_owner_id;

  -- Membership for owner.
  INSERT INTO public.memberships (user_id, organization_id, role)
  VALUES (v_owner_id, v_org_id, 'owner')
  ON CONFLICT (user_id, organization_id) DO NOTHING;

  -- Membership for everyone else (non-clients), keeping their existing role.
  INSERT INTO public.memberships (user_id, organization_id, role)
  SELECT p.id, v_org_id, p.role
  FROM public.profiles p
  WHERE p.id <> v_owner_id
    AND p.role IS NOT NULL
    AND p.role <> 'client'
    AND p.role IN (
      'admin','book_keeper','virtual_assistant','developer',
      'social_media_manager','graphic_designer','marketing','sales',
      'team_member'
    )
  ON CONFLICT (user_id, organization_id) DO NOTHING;

  RAISE NOTICE 'Backfill complete: org=% owner=%', v_org_id, v_owner_id;
END $$;
