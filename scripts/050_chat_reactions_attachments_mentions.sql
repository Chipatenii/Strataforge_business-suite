-- ============================================================================
-- 050_chat_reactions_attachments_mentions.sql
-- WhatsApp-style extras: emoji reactions, file/image attachments, @mentions.
-- Depends on 049_extend_chat_features.sql (uses public.is_channel_member()).
-- ============================================================================

-- ── Reactions ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.chat_message_reactions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id  uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES public.profiles(id)      ON DELETE CASCADE,
    emoji       text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_chat_reactions_message ON public.chat_message_reactions(message_id);

ALTER TABLE public.chat_message_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat_reactions_select" ON public.chat_message_reactions;
DROP POLICY IF EXISTS "chat_reactions_insert" ON public.chat_message_reactions;
DROP POLICY IF EXISTS "chat_reactions_delete" ON public.chat_message_reactions;

CREATE POLICY "chat_reactions_select" ON public.chat_message_reactions
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.chat_messages m
            WHERE m.id = chat_message_reactions.message_id
              AND public.is_channel_member(m.channel_id)
        )
    );

CREATE POLICY "chat_reactions_insert" ON public.chat_message_reactions
    FOR INSERT
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.chat_messages m
            WHERE m.id = chat_message_reactions.message_id
              AND public.is_channel_member(m.channel_id)
        )
    );

CREATE POLICY "chat_reactions_delete" ON public.chat_message_reactions
    FOR DELETE
    USING ( user_id = auth.uid() OR public.chat_is_admin() );

-- ── Attachments ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.chat_attachments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id  uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
    file_url    text NOT NULL,
    file_name   text NOT NULL,
    mime_type   text,
    size_bytes  bigint,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_attachments_message ON public.chat_attachments(message_id);

ALTER TABLE public.chat_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat_attachments_select" ON public.chat_attachments;
DROP POLICY IF EXISTS "chat_attachments_insert" ON public.chat_attachments;
DROP POLICY IF EXISTS "chat_attachments_delete" ON public.chat_attachments;

CREATE POLICY "chat_attachments_select" ON public.chat_attachments
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.chat_messages m
            WHERE m.id = chat_attachments.message_id
              AND public.is_channel_member(m.channel_id)
        )
    );

CREATE POLICY "chat_attachments_insert" ON public.chat_attachments
    FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.chat_messages m
            WHERE m.id = chat_attachments.message_id
              AND m.sender_id = auth.uid()
              AND public.is_channel_member(m.channel_id)
        )
    );

CREATE POLICY "chat_attachments_delete" ON public.chat_attachments
    FOR DELETE
    USING (
        EXISTS (
            SELECT 1 FROM public.chat_messages m
            WHERE m.id = chat_attachments.message_id
              AND (m.sender_id = auth.uid() OR public.chat_is_admin())
        )
    );

-- ── Storage bucket for chat attachments ─────────────────────────────────────
-- Path convention: <channel_id>/<message_id>/<filename>
-- The first path segment is the channel UUID; we use it to gate access.

INSERT INTO storage.buckets (id, name, public)
VALUES ('chat-attachments', 'chat-attachments', false)
ON CONFLICT (id) DO NOTHING;

-- Helper: parse the channel id from an object name like "<uuid>/<uuid>/<file>".
CREATE OR REPLACE FUNCTION public.chat_storage_channel_from_name(p_name text)
RETURNS uuid
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
    v_first text;
BEGIN
    v_first := split_part(p_name, '/', 1);
    -- Reject malformed paths (must look like a uuid).
    IF v_first !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        RETURN NULL;
    END IF;
    RETURN v_first::uuid;
END $$;

-- Storage policies (Supabase storage uses storage.objects with RLS).
DROP POLICY IF EXISTS "chat_attachments_storage_select" ON storage.objects;
DROP POLICY IF EXISTS "chat_attachments_storage_insert" ON storage.objects;
DROP POLICY IF EXISTS "chat_attachments_storage_delete" ON storage.objects;

CREATE POLICY "chat_attachments_storage_select" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'chat-attachments'
        AND public.chat_storage_channel_from_name(name) IS NOT NULL
        AND public.is_channel_member(public.chat_storage_channel_from_name(name))
    );

CREATE POLICY "chat_attachments_storage_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'chat-attachments'
        AND public.chat_storage_channel_from_name(name) IS NOT NULL
        AND public.is_channel_member(public.chat_storage_channel_from_name(name))
    );

CREATE POLICY "chat_attachments_storage_delete" ON storage.objects
    FOR DELETE
    USING (
        bucket_id = 'chat-attachments'
        AND (
            owner = auth.uid()
            OR public.chat_is_admin()
        )
    );

-- ── Notifications: support chat_mention type ────────────────────────────────
-- The notifications.type column is text in the existing schema, so no enum
-- alter is required. We just document the new value here.
--   Type: 'chat_mention'  Message: "<sender> mentioned you in #<channel>"
--   Reference: notifications.task_id is reused as the linked message id when
--              type='chat_mention' (to avoid a schema migration); the bell
--              should treat notifications.task_id as a message id when type
--              is 'chat_mention'.

-- ── Realtime: publish reactions for live updates ────────────────────────────

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'chat_message_reactions'
    ) THEN
        EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_message_reactions';
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'chat_attachments'
    ) THEN
        EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_attachments';
    END IF;
END $$;
