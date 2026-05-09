-- Migration: 047_harden_profiles_and_task_assignees
-- Description: Restrict profile role updates to admins and lock task assignee writes.

CREATE OR REPLACE FUNCTION public.can_update_profile_role(target_id uuid, new_role text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT CASE
    WHEN get_my_role() = 'admin' THEN true
    ELSE EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = target_id AND p.role = new_role
    )
  END;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Admins update profiles" ON profiles;

CREATE POLICY "Users can update own profile" ON profiles
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (can_update_profile_role(id, role));

CREATE POLICY "Admins update profiles" ON profiles
  FOR UPDATE
  USING (get_my_role() = 'admin')
  WITH CHECK (true);

ALTER TABLE public.task_assignees ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Internal users can write task assignees" ON public.task_assignees;
DROP POLICY IF EXISTS "Internal users can delete task assignees" ON public.task_assignees;

CREATE POLICY "Staff or creator can write task assignees"
ON public.task_assignees FOR INSERT
WITH CHECK (
  get_my_role() IN ('admin', 'virtual_assistant')
  OR (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_id AND t.created_by = auth.uid()
    )
    -- Regular users cannot self-assign; only admins/VAs may assign themselves.
    AND user_id <> auth.uid()
  )
);

CREATE POLICY "Staff or creator can delete task assignees"
ON public.task_assignees FOR DELETE
USING (
  get_my_role() IN ('admin', 'virtual_assistant')
  OR EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.id = task_id AND t.created_by = auth.uid()
  )
);
