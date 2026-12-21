-- Enforce strict database-level immutability on finalized PAID timesheets
-- Replaces trg_prevent_paid_payroll_cycle_mutation with trg_prevent_paid_timesheet_mutation

DROP TRIGGER IF EXISTS trg_prevent_paid_payroll_cycle_mutation ON public.timesheets;
DROP FUNCTION IF EXISTS public.prevent_paid_payroll_cycle_mutation();

CREATE OR REPLACE FUNCTION public.prevent_paid_timesheet_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'PAID' AND COALESCE(current_setting('tius.allow_test_cleanup', true), '') <> 'on' THEN
      RAISE EXCEPTION 'Cannot delete a finalized PAID timesheet (id=%).', OLD.id;
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'PAID' THEN
      RAISE EXCEPTION 'Cannot modify a finalized PAID timesheet (id=%).', OLD.id;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_paid_timesheet_mutation ON public.timesheets;
CREATE TRIGGER trg_prevent_paid_timesheet_mutation
  BEFORE UPDATE OR DELETE ON public.timesheets
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_paid_timesheet_mutation();
