-- ==============================================================================
-- Migration: Billing Cycles Table, EXPIRED Status & Atomic Close-Cycle Cutoff
-- Purpose:
--   1. Introduce public.billing_cycles (ACTIVE / CLOSED) with RLS policies.
--   2. Link public.payroll_settings.active_cycle_id to active billing cycle.
--   3. Add EXPIRED status, billing_cycle_id, expiration_reason, expired_at to public.timesheets.
--   4. Provide atomic RPC close_billing_cycle_and_expire_pending(...) so closing
--      a cycle atomically marks pending requests EXPIRED and opens the next cycle.
-- ==============================================================================

-- Safely extend legacy pg_enum if present (outside transaction block for enum safety in older PG)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'timesheet_status') THEN
    ALTER TYPE public.timesheet_status ADD VALUE IF NOT EXISTS 'EXPIRED';
  END IF;
END $$;

BEGIN;

-- 1. Create public.billing_cycles table
CREATE TABLE IF NOT EXISTS public.billing_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
  closed_at TIMESTAMPTZ NULL,
  closed_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_billing_cycles_status ON public.billing_cycles (status);
CREATE INDEX IF NOT EXISTS idx_billing_cycles_dates ON public.billing_cycles (start_date, end_date);

-- Ensure at most one ACTIVE billing cycle exists at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_cycles_single_active
  ON public.billing_cycles (status)
  WHERE status = 'ACTIVE';

-- Configure RLS matching payroll_settings
ALTER TABLE public.billing_cycles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow select billing_cycles" ON public.billing_cycles;
CREATE POLICY "Allow select billing_cycles"
  ON public.billing_cycles FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow insert billing_cycles" ON public.billing_cycles;
CREATE POLICY "Allow insert billing_cycles"
  ON public.billing_cycles FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow update billing_cycles" ON public.billing_cycles;
CREATE POLICY "Allow update billing_cycles"
  ON public.billing_cycles FOR UPDATE USING (true);

-- 2. Link payroll_settings to billing_cycles
ALTER TABLE public.payroll_settings
  ADD COLUMN IF NOT EXISTS active_cycle_id UUID NULL REFERENCES public.billing_cycles(id) ON DELETE SET NULL;

-- 3. Extend timesheets status constraint & add cycle + expiration columns
ALTER TABLE public.timesheets DROP CONSTRAINT IF EXISTS timesheets_status_check;
ALTER TABLE public.timesheets
  ADD CONSTRAINT timesheets_status_check CHECK (
    status = ANY (
      ARRAY[
        'PENDING'::text,
        'PENDING_DEAN'::text,
        'PENDING_COORDINATOR'::text,
        'PENDING_HOD_APPROVAL'::text,
        'APPROVED'::text,
        'APPROVED_BY_HOD'::text,
        'APPROVED_BY_COORDINATOR'::text,
        'REJECTED'::text,
        'REJECTED_BY_HOD'::text,
        'REJECTED_BY_DEAN'::text,
        'REJECTED_BY_COORDINATOR'::text,
        'PAID'::text,
        'ARCHIVED'::text,
        'EXPIRED'::text
      ]
    )
  );

ALTER TABLE public.timesheets
  ADD COLUMN IF NOT EXISTS billing_cycle_id UUID NULL REFERENCES public.billing_cycles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS expiration_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_timesheets_billing_cycle_id ON public.timesheets (billing_cycle_id);
CREATE INDEX IF NOT EXISTS idx_timesheets_status ON public.timesheets (status);

-- 4. Seed initial historical closed Nov cycle & current active billing cycle idempotently
DO $$
DECLARE
  v_active_cycle_id UUID;
  v_nov_cycle_id UUID;
  v_today DATE := (timezone('Asia/Baghdad', now()))::date;
  v_ps_record RECORD;
BEGIN
  -- Historical Nov 2026 cycle if open cycle is past Nov 26
  IF NOT EXISTS (
    SELECT 1 FROM public.billing_cycles
    WHERE start_date = DATE '2026-11-01' AND end_date = DATE '2026-11-26'
  ) THEN
    INSERT INTO public.billing_cycles (cycle_name, start_date, end_date, status, closed_at)
    VALUES ('Active Cycle: Nov 1 - Nov 26', DATE '2026-11-01', DATE '2026-11-26', 'CLOSED', timezone('utc'::text, now()))
    RETURNING id INTO v_nov_cycle_id;
  ELSE
    SELECT id INTO v_nov_cycle_id
    FROM public.billing_cycles
    WHERE start_date = DATE '2026-11-01' AND end_date = DATE '2026-11-26'
    LIMIT 1;
  END IF;

  -- Check if an ACTIVE billing cycle already exists
  SELECT id INTO v_active_cycle_id
  FROM public.billing_cycles
  WHERE status = 'ACTIVE'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_active_cycle_id IS NULL THEN
    SELECT * INTO v_ps_record
    FROM public.payroll_settings
    ORDER BY updated_at DESC
    LIMIT 1;

    -- Align active cycle with current TIU period when auto_lock is active or settings predate Nov 29
    IF v_today >= DATE '2026-11-29' AND v_today <= DATE '2026-12-31' THEN
      INSERT INTO public.billing_cycles (cycle_name, start_date, end_date, status)
      VALUES ('Active Cycle: Nov 29 - Dec 31', DATE '2026-11-29', DATE '2026-12-31', 'ACTIVE')
      RETURNING id INTO v_active_cycle_id;
    ELSIF v_ps_record.id IS NOT NULL THEN
      INSERT INTO public.billing_cycles (cycle_name, start_date, end_date, status)
      VALUES (
        COALESCE(v_ps_record.cycle_name, 'Active Cycle'),
        v_ps_record.start_date,
        v_ps_record.end_date,
        'ACTIVE'
      )
      RETURNING id INTO v_active_cycle_id;
    ELSE
      INSERT INTO public.billing_cycles (cycle_name, start_date, end_date, status)
      VALUES ('Active Cycle: Nov 29 - Dec 31', DATE '2026-11-29', DATE '2026-12-31', 'ACTIVE')
      RETURNING id INTO v_active_cycle_id;
    END IF;
  END IF;

  -- Attach active_cycle_id to payroll_settings row
  UPDATE public.payroll_settings ps
  SET
    active_cycle_id = bc.id,
    start_date = bc.start_date,
    end_date = bc.end_date,
    cycle_name = bc.cycle_name,
    updated_at = timezone('utc'::text, now())
  FROM public.billing_cycles bc
  WHERE bc.id = v_active_cycle_id
    AND ps.active_cycle_id IS NULL;

  -- Backfill existing timesheets conservatively by date bounds
  IF v_active_cycle_id IS NOT NULL THEN
    UPDATE public.timesheets t
    SET billing_cycle_id = v_active_cycle_id
    FROM public.billing_cycles bc
    WHERE bc.id = v_active_cycle_id
      AND t.billing_cycle_id IS NULL
      AND t.date >= bc.start_date
      AND t.date <= bc.end_date;
  END IF;

  IF v_nov_cycle_id IS NOT NULL THEN
    UPDATE public.timesheets t
    SET billing_cycle_id = v_nov_cycle_id
    WHERE t.billing_cycle_id IS NULL
      AND t.date >= DATE '2026-11-01'
      AND t.date <= DATE '2026-11-28';
  END IF;
END $$;

-- 5. Atomic PostgreSQL function to close active billing cycle & expire unapproved claims
CREATE OR REPLACE FUNCTION public.close_billing_cycle_and_expire_pending(
  p_closing_cycle_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_next_cycle_name TEXT DEFAULT NULL,
  p_next_start_date DATE DEFAULT NULL,
  p_next_end_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_cycle RECORD;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_expiration_reason TEXT;
  v_expired_dean_count INT := 0;
  v_expired_coord_count INT := 0;
  v_expired_other_count INT := 0;
  v_expired_ids UUID[] := ARRAY[]::UUID[];
  v_next_id UUID;
  v_next_name TEXT;
  v_next_start DATE;
  v_next_end DATE;
BEGIN
  -- Lock the active closing cycle row
  SELECT * INTO v_cycle
  FROM public.billing_cycles
  WHERE id = p_closing_cycle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Billing cycle % not found.', p_closing_cycle_id;
  END IF;

  IF v_cycle.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Billing cycle "%" is already closed.', v_cycle.cycle_name;
  END IF;

  v_expiration_reason := format(
    'Expired automatically when billing cycle [%s] closed before final approval.',
    v_cycle.cycle_name
  );

  -- Attach any unlinked claims falling within this cycle's date range to the closing cycle first
  UPDATE public.timesheets
  SET billing_cycle_id = v_cycle.id
  WHERE billing_cycle_id IS NULL
    AND date >= v_cycle.start_date
    AND date <= v_cycle.end_date;

  -- Capture breakdown counts of still-pending claims before expiring
  SELECT
    COALESCE(COUNT(*) FILTER (WHERE status = 'PENDING_DEAN'), 0),
    COALESCE(COUNT(*) FILTER (WHERE status = 'PENDING_COORDINATOR'), 0),
    COALESCE(COUNT(*) FILTER (WHERE status IN ('PENDING', 'PENDING_HOD_APPROVAL')), 0)
  INTO
    v_expired_dean_count,
    v_expired_coord_count,
    v_expired_other_count
  FROM public.timesheets
  WHERE billing_cycle_id = v_cycle.id
    AND status IN ('PENDING', 'PENDING_DEAN', 'PENDING_HOD_APPROVAL', 'PENDING_COORDINATOR');

  -- Atomically mark only unapproved pending requests in this closing cycle as EXPIRED
  -- Note: APPROVED, PAID, and REJECTED claims remain completely untouched.
  WITH expired_rows AS (
    UPDATE public.timesheets
    SET
      status = 'EXPIRED',
      expired_at = v_now,
      expiration_reason = v_expiration_reason,
      updated_at = v_now
    WHERE billing_cycle_id = v_cycle.id
      AND status IN ('PENDING', 'PENDING_DEAN', 'PENDING_HOD_APPROVAL', 'PENDING_COORDINATOR')
    RETURNING id
  )
  SELECT COALESCE(ARRAY_AGG(id), ARRAY[]::UUID[]) INTO v_expired_ids FROM expired_rows;

  -- Close the billing cycle
  UPDATE public.billing_cycles
  SET
    status = 'CLOSED',
    closed_at = v_now,
    closed_by = p_actor_id,
    updated_at = v_now
  WHERE id = v_cycle.id;

  -- Compute next cycle dates if omitted
  v_next_start := COALESCE(p_next_start_date, v_cycle.end_date + 1);
  v_next_end := COALESCE(p_next_end_date, (v_next_start + INTERVAL '27 days')::date);
  v_next_name := COALESCE(
    NULLIF(TRIM(p_next_cycle_name), ''),
    'Active Cycle: ' || to_char(v_next_start, 'Mon DD') || ' - ' || to_char(v_next_end, 'Mon DD')
  );

  -- Create and activate the next billing cycle
  INSERT INTO public.billing_cycles (cycle_name, start_date, end_date, status, created_at, updated_at)
  VALUES (v_next_name, v_next_start, v_next_end, 'ACTIVE', v_now, v_now)
  RETURNING id INTO v_next_id;

  -- Sync payroll_settings singleton to the newly opened active cycle (include WHERE clause for Supabase safeupdate)
  UPDATE public.payroll_settings
  SET
    active_cycle_id = v_next_id,
    cycle_name = v_next_name,
    start_date = v_next_start,
    end_date = v_next_end,
    is_locked = false,
    updated_at = v_now
  WHERE id IS NOT NULL;

  RETURN jsonb_build_object(
    'closing_cycle_id', v_cycle.id,
    'closing_cycle_name', v_cycle.cycle_name,
    'closing_start_date', v_cycle.start_date,
    'closing_end_date', v_cycle.end_date,
    'expired_count', COALESCE(array_length(v_expired_ids, 1), 0),
    'expired_dean_count', v_expired_dean_count,
    'expired_coordinator_count', v_expired_coord_count,
    'expired_other_pending_count', v_expired_other_count,
    'expired_ids', to_jsonb(v_expired_ids),
    'expiration_reason', v_expiration_reason,
    'next_cycle_id', v_next_id,
    'next_cycle_name', v_next_name,
    'next_start_date', v_next_start,
    'next_end_date', v_next_end,
    'closed_at', v_now
  );
END;
$$;

COMMIT;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
