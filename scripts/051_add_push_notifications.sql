-- ============================================================================
-- 051_add_push_notifications.sql
-- Web Push notifications: device subscriptions, global toggle, channel mute.
-- ============================================================================

-- ── Push subscriptions (one row per browser/device per user) ────────────────

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    endpoint      text NOT NULL UNIQUE,
    p256dh        text NOT NULL,
    auth          text NOT NULL,
    user_agent    text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
    ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subs_select_own" ON public.push_subscriptions;
DROP POLICY IF EXISTS "push_subs_insert_own" ON public.push_subscriptions;
DROP POLICY IF EXISTS "push_subs_delete_own" ON public.push_subscriptions;

CREATE POLICY "push_subs_select_own" ON public.push_subscriptions
    FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "push_subs_insert_own" ON public.push_subscriptions
    FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY "push_subs_delete_own" ON public.push_subscriptions
    FOR DELETE USING (user_id = auth.uid());

-- ── Global per-user toggle ──────────────────────────────────────────────────

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS push_notifications_enabled boolean NOT NULL DEFAULT true;

-- ── Per-channel mute (used by chat push fan-out) ────────────────────────────

ALTER TABLE public.chat_channel_members
    ADD COLUMN IF NOT EXISTS is_muted boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS muted_until timestamptz;

-- ── Per-task reminder dedupe (used by the daily cron) ───────────────────────

ALTER TABLE public.tasks
    ADD COLUMN IF NOT EXISTS last_due_reminder_sent_at timestamptz;
