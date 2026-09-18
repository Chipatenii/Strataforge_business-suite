-- 059_add_meeting_link.sql
--
-- FIX (finding 21): the Meeting Link field was never saved, and editing any
-- meeting with one returned 500.
--
-- `meeting_link` existed in lib/types.ts:289 and in the create-meeting modal,
-- but no migration ever created the column. Two consequences:
--
--   * Create path: createMeetingSchema (lib/schemas.ts) omits meeting_link, so
--     zod stripped it and app/api/meetings/route.ts spread the validated data
--     into the insert. The user pasted a Zoom link, saved, and the link was
--     silently gone behind a success toast.
--
--   * Edit path: PATCH destructures `...updates` from the raw body and passes
--     it straight to .update(), so the unknown column reached PostgREST and
--     every edit of a meeting carrying a link failed with 500 "Failed to save
--     meeting".
--
-- Adding the column is the smaller half. The schema also has to accept the
-- field (lib/schemas.ts) or create still drops it.
--
-- Idempotent.

BEGIN;

ALTER TABLE public.meetings
    ADD COLUMN IF NOT EXISTS meeting_link text;

COMMENT ON COLUMN public.meetings.meeting_link IS
    'Video call URL (Zoom, Google Meet). The UI and lib/types.ts referenced this field but no migration ever created it, so create silently dropped it and every edit returned 500 from PostgREST on the unknown column.';

COMMIT;

-- Verification:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema='public' AND table_name='meetings' AND column_name='meeting_link';
