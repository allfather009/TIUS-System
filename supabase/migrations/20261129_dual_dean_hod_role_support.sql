-- ==============================================================================
-- Migration: Support Dual "DEAN + HOD" Role Assignment & Smart Approval Routing
-- System: TIUS Extra Hours & Payroll Portal
-- Institution: Tishk International University (TIU) — Sulaimani Campus
-- Date: 2026-11-29
-- ==============================================================================

-- 1. Add multi-role array column `roles` to public.users (preserving `role` for backward compatibility)
ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS roles TEXT[] DEFAULT '{}'::text[];

-- Backfill `roles` for all existing users from their primary `role`
UPDATE public.users
SET roles = ARRAY[role::text]
WHERE roles IS NULL OR array_length(roles, 1) IS NULL;

-- Ensure any existing user holding both a managed_faculty_id and managed_department_ids gets both roles
UPDATE public.users
SET roles = ARRAY['DEAN', 'HOD']::text[]
WHERE managed_faculty_id IS NOT NULL
  AND managed_department_ids IS NOT NULL
  AND array_length(managed_department_ids, 1) > 0;

CREATE INDEX IF NOT EXISTS idx_users_roles_gin ON public.users USING gin (roles);

-- 2. Add `dean_endorsement_note` column to public.timesheets for clear Stage 1 auto-endorsement / bypass tracking
ALTER TABLE public.timesheets
ADD COLUMN IF NOT EXISTS dean_endorsement_note TEXT DEFAULT NULL;

-- 3. Update helper function `check_user_department_access` so dual DEAN + HOD users pass RLS on stages & courses
CREATE OR REPLACE FUNCTION public.check_user_department_access(target_dept_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN auth.role() = 'service_role' THEN true
      WHEN is_super_admin() THEN true
      WHEN auth.uid() IS NOT NULL THEN EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.departments d ON d.id = target_dept_id
        WHERE (u.id = auth.uid() OR LOWER(u.email) = LOWER(auth.jwt() ->> 'email'))
          AND (
            u.role = 'SUPER_ADMIN'
            OR (
              (u.role = 'HOD' OR 'HOD' = ANY(u.roles)) AND (
                target_dept_id::text = ANY(u.managed_department_ids)
                OR target_dept_id::text = ANY(u.department_ids)
                OR (d.name IS NOT NULL AND d.name = ANY(u.departments))
                OR (u.department_id IS NOT NULL AND target_dept_id = u.department_id)
                OR EXISTS (
                  SELECT 1 FROM public.department_heads dh
                  WHERE dh.user_id = u.id AND dh.department_id = target_dept_id
                )
              )
            )
          )
      )
      ELSE true
    END;
$$;

-- 4. Update timesheets RLS policies so dual DEAN + HOD users can read/update department timesheets when signed in
DROP POLICY IF EXISTS hod_select_department_timesheets ON public.timesheets;
CREATE POLICY hod_select_department_timesheets ON public.timesheets
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.users current_hod
      LEFT JOIN public.users teacher_user ON teacher_user.id = timesheets.teacher_id
      WHERE (current_hod.id = auth.uid() OR LOWER(current_hod.email) = LOWER(auth.jwt() ->> 'email'))
        AND (
          current_hod.role = 'HOD'::user_role
          OR 'HOD' = ANY(current_hod.roles)
          OR current_hod.role = 'DEAN'::user_role
          OR 'DEAN' = ANY(current_hod.roles)
        )
        AND (
          current_hod.department_id = teacher_user.department_id
          OR (timesheets.department_id)::text = ANY(current_hod.managed_department_ids)
          OR EXISTS (
            SELECT 1 FROM public.department_heads dh
            WHERE dh.user_id = current_hod.id AND dh.department_id = timesheets.department_id
          )
          OR (
            current_hod.managed_faculty_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.departments d
              WHERE d.id = COALESCE(timesheets.department_id, teacher_user.department_id)
                AND d.faculty_id = current_hod.managed_faculty_id
            )
          )
        )
    )
    OR (teacher_id = auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.users admin_user
      WHERE (admin_user.id = auth.uid() OR LOWER(admin_user.email) = LOWER(auth.jwt() ->> 'email'))
        AND admin_user.role = ANY (ARRAY['COORDINATOR'::user_role, 'SUPER_ADMIN'::user_role, 'ACCOUNTANT'::user_role, 'IT_ADMIN'::user_role])
    )
    OR (auth.role() = 'anon'::text)
  );

DROP POLICY IF EXISTS hod_update_department_timesheets ON public.timesheets;
CREATE POLICY hod_update_department_timesheets ON public.timesheets
  FOR UPDATE
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.users current_hod
      LEFT JOIN public.users teacher_user ON teacher_user.id = timesheets.teacher_id
      WHERE (current_hod.id = auth.uid() OR LOWER(current_hod.email) = LOWER(auth.jwt() ->> 'email'))
        AND (
          current_hod.role = 'HOD'::user_role
          OR 'HOD' = ANY(current_hod.roles)
          OR current_hod.role = 'DEAN'::user_role
          OR 'DEAN' = ANY(current_hod.roles)
        )
        AND (
          current_hod.department_id = teacher_user.department_id
          OR (timesheets.department_id)::text = ANY(current_hod.managed_department_ids)
          OR EXISTS (
            SELECT 1 FROM public.department_heads dh
            WHERE dh.user_id = current_hod.id AND dh.department_id = timesheets.department_id
          )
          OR (
            current_hod.managed_faculty_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.departments d
              WHERE d.id = COALESCE(timesheets.department_id, teacher_user.department_id)
                AND d.faculty_id = current_hod.managed_faculty_id
            )
          )
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.users admin_user
      WHERE (admin_user.id = auth.uid() OR LOWER(admin_user.email) = LOWER(auth.jwt() ->> 'email'))
        AND (admin_user.role)::text = ANY (ARRAY['COORDINATOR'::text, 'SUPER_ADMIN'::text, 'ACCOUNTANT'::text, 'IT_ADMIN'::text])
    )
    OR (auth.role() = 'anon'::text)
  );
