-- Migration: 048_normalize_task_statuses
-- Description: Normalize legacy task status values to the canonical set.

UPDATE public.tasks
SET status = 'todo'
WHERE status IN ('pending');

UPDATE public.tasks
SET status = 'completed'
WHERE status IN ('done', 'complete', 'finished');

UPDATE public.tasks
SET approval_status = COALESCE(approval_status, 'approved'),
    status = 'todo'
WHERE status = 'approved';
