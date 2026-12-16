-- Separate teaching date (date) from financial settlement cycle (payroll_cycle)
-- Format: canonical TIU cycle key 'YYYY-MM-DD_YYYY-MM-DD' (e.g. '2026-11-29_2026-12-31')

ALTER TABLE public.timesheets
  ADD COLUMN IF NOT EXISTS payroll_cycle TEXT;

CREATE INDEX IF NOT EXISTS idx_timesheets_payroll_cycle
  ON public.timesheets (payroll_cycle);

COMMENT ON COLUMN public.timesheets.payroll_cycle IS
  'Canonical TIU payroll settlement cycle key (YYYY-MM-DD_YYYY-MM-DD) stamped on final Coordinator approval and locked permanently once PAID. Separate from date (teaching dateCompleted).';

-- Protect PAID records from ever having their payroll_cycle altered
CREATE OR REPLACE FUNCTION public.prevent_paid_payroll_cycle_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'PAID' AND OLD.payroll_cycle IS NOT NULL AND NEW.payroll_cycle IS DISTINCT FROM OLD.payroll_cycle THEN
    RAISE EXCEPTION 'Cannot modify payroll_cycle on a finalized PAID timesheet (id=%).', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_paid_payroll_cycle_mutation ON public.timesheets;
CREATE TRIGGER trg_prevent_paid_payroll_cycle_mutation
  BEFORE UPDATE ON public.timesheets
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_paid_payroll_cycle_mutation();
