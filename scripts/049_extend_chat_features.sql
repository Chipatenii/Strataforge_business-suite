-- ============================================================================
-- 049_extend_chat_features.sql
-- Promote internal chat to a central comms hub.
--   * Add SECURITY DEFINER helpers (avoid RLS recursion on chat_channel_members)
--   * Tighten + simplify RLS on chat_channels / chat_channel_members / chat_messages
--   * Add governance columns (is_announcement, is_open) and edit/delete columns
--   * Auto-join all non-client profiles to #general (backfill + trigger)
--   * Restrict non-DM channel creation to owner/admin (DMs stay open to staff)
-- ============================================================================

-- ── Helper functions ────────────────────────────────────────────────────────

-- chat_is_admin(): is the current user owner/admin?
CREATE OR REPLACE FUNCTION public.chat_is_admin()
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role IN ('owner', 'admin')
    );
$$;

-- chat_is_staff(): any non-client authenticated user
CREATE OR REPLACE FUNCTION public.chat_is_staff()
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role IS DISTINCT FROM 'client'
    );
$$;

-- is_channel_member(channel_uuid): does the current user belong to this channel?
-- Bypasses RLS (SECURITY DEFINER) so we never self-reference inside policies.
CREATE OR REPLACE FUNCTION public.is_channel_member(p_channel uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.chat_channel_members
        WHERE channel_id = p_channel AND user_id = auth.uid()
    );
$$;

GRANT EXECUTE ON FUNCTION public.chat_is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.chat_is_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_channel_member(uuid) TO authenticated;

-- ── New columns ─────────────────────────────────────────────────────────────

ALTER TABLE public.chat_channels
    ADD COLUMN IF NOT EXISTS is_announcement boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_open         boolean NOT NULL DEFAULT false;

ALTER TABLE public.chat_messages
    ADD COLUMN IF NOT EXISTS edited_at  timestamptz,
    ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_chat_channels_is_dm ON public.chat_channels(is_dm);

-- ── Replace RLS policies (drop existing first) ──────────────────────────────

-- chat_channels
DROP POLICY IF EXISTS "Users can view channels they belong to" ON public.chat_channels;
DROP POLICY IF EXISTS "Authenticated users can create channels" ON public.chat_channels;
DROP POLICY IF EXISTS "chat_channels_select"  ON public.chat_channels;
DROP POLICY IF EXISTS "chat_channels_insert"  ON public.chat_channels;
DROP POLICY IF EXISTS "chat_channels_update"  ON public.chat_channels;
DROP POLICY IF EXISTS "chat_channels_delete"  ON public.chat_channels;

CREATE POLICY "chat_channels_select" ON public.chat_channels
    FOR SELECT
    USING ( public.is_channel_member(id) OR public.chat_is_admin() );

-- INSERT: DMs require any staff; group channels require owner/admin.
CREATE POLICY "chat_channels_insert" ON public.chat_channels
    FOR INSERT
    WITH CHECK (
        (is_dm = true  AND public.chat_is_staff())
        OR
        (is_dm = false AND public.chat_is_admin())
    );

-- UPDATE: only the creator or an admin can edit a channel.
CREATE POLICY "chat_channels_update" ON public.chat_channels
    FOR UPDATE
    USING ( created_by = auth.uid() OR public.chat_is_admin() );

CREATE POLICY "chat_channels_delete" ON public.chat_channels
    FOR DELETE
    USING ( created_by = auth.uid() OR public.chat_is_admin() );

-- chat_channel_members
DROP POLICY IF EXISTS "Users can view channel members"        ON public.chat_channel_members;
DROP POLICY IF EXISTS "Users can join channels"               ON public.chat_channel_members;
DROP POLICY IF EXISTS "Users can update their own membership" ON public.chat_channel_members;
DROP POLICY IF EXISTS "chat_channel_members_select" ON public.chat_channel_members;
DROP POLICY IF EXISTS "chat_channel_members_insert" ON public.chat_channel_members;
DROP POLICY IF EXISTS "chat_channel_members_update" ON public.chat_channel_members;
DROP POLICY IF EXISTS "chat_channel_members_delete" ON public.chat_channel_members;

-- SELECT: members can see the membership rows for any channel they belong to.
CREATE POLICY "chat_channel_members_select" ON public.chat_channel_members
    FOR SELECT
    USING ( public.is_channel_member(channel_id) OR public.chat_is_admin() );

-- INSERT: own membership only, OR admin can add anyone, OR the channel creator
--         (so admins/owners can populate group channels they just created).
CREATE POLICY "chat_channel_members_insert" ON public.chat_channel_members
    FOR INSERT
    WITH CHECK (
        user_id = auth.uid()
        OR public.chat_is_admin()
        OR EXISTS (
            SELECT 1 FROM public.chat_channels c
            WHERE c.id = channel_id AND c.created_by = auth.uid()
        )
    );

-- UPDATE: only your own membership row (last_read_at).
CREATE POLICY "chat_channel_members_update" ON public.chat_channel_members
    FOR UPDATE
    USING ( user_id = auth.uid() );

-- DELETE: yourself (leave) OR an admin removes anyone OR creator manages members.
CREATE POLICY "chat_channel_members_delete" ON public.chat_channel_members
    FOR DELETE
    USING (
        user_id = auth.uid()
        OR public.chat_is_admin()
        OR EXISTS (
            SELECT 1 FROM public.chat_channels c
            WHERE c.id = channel_id AND c.created_by = auth.uid()
        )
    );

-- chat_messages
DROP POLICY IF EXISTS "Users can view messages in their channels" ON public.chat_messages;
DROP POLICY IF EXISTS "Users can send messages to their channels" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_select" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_insert" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_update" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_delete" ON public.chat_messages;

CREATE POLICY "chat_messages_select" ON public.chat_messages
    FOR SELECT
    USING ( public.is_channel_member(channel_id) );

-- INSERT: must be a channel member AND the sender is auth.uid().
-- For announcement channels, only owner/admin can post.
CREATE POLICY "chat_messages_insert" ON public.chat_messages
    FOR INSERT
    WITH CHECK (
        sender_id = auth.uid()
        AND public.is_channel_member(channel_id)
        AND (
            NOT EXISTS (
                SELECT 1 FROM public.chat_channels c
                WHERE c.id = channel_id AND c.is_announcement = true
            )
            OR public.chat_is_admin()
        )
    );

-- UPDATE: only the original sender (for edit), enforced further in API (15-min window).
CREATE POLICY "chat_messages_update" ON public.chat_messages
    FOR UPDATE
    USING ( sender_id = auth.uid() OR public.chat_is_admin() );

-- DELETE policy is unused (we soft-delete via UPDATE deleted_at), but keep
-- a sane fallback for admins.
CREATE POLICY "chat_messages_delete" ON public.chat_messages
    FOR DELETE
    USING ( public.chat_is_admin() );

-- ── #general bootstrap: backfill every non-client profile ───────────────────

DO $$
DECLARE
    v_general uuid;
BEGIN
    SELECT id INTO v_general
    FROM public.chat_channels
    WHERE name = 'general' AND is_dm = false
    LIMIT 1;

    IF v_general IS NULL THEN
        INSERT INTO public.chat_channels (name, description, is_dm, is_open)
        VALUES ('general', 'Company-wide announcements and discussion', false, true)
        RETURNING id INTO v_general;
    ELSE
        UPDATE public.chat_channels SET is_open = true WHERE id = v_general;
    END IF;

    INSERT INTO public.chat_channel_members (channel_id, user_id)
    SELECT v_general, p.id
    FROM public.profiles p
    WHERE p.role IS DISTINCT FROM 'client'
    ON CONFLICT (channel_id, user_id) DO NOTHING;
END $$;

-- ── Auto-join trigger: every new non-client profile joins #general ──────────

CREATE OR REPLACE FUNCTION public.chat_auto_join_general()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_general uuid;
BEGIN
    IF NEW.role = 'client' THEN
        RETURN NEW;
    END IF;

    SELECT id INTO v_general
    FROM public.chat_channels
    WHERE name = 'general' AND is_dm = false
    LIMIT 1;

    IF v_general IS NOT NULL THEN
        INSERT INTO public.chat_channel_members (channel_id, user_id)
        VALUES (v_general, NEW.id)
        ON CONFLICT (channel_id, user_id) DO NOTHING;
    END IF;

    RETURN NEW;
EXCEPTION
    WHEN OTHERS THEN
        -- Never block profile creation on chat plumbing issues.
        RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_chat_auto_join_general ON public.profiles;
CREATE TRIGGER profiles_chat_auto_join_general
    AFTER INSERT ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.chat_auto_join_general();
