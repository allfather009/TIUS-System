import { createClient } from '@/lib/supabase/client';
import { BillingCycle, PayrollSettings } from '@/types/database';
import {
  formatTIUCycleDateRange,
  getActiveTIUPayrollCycle,
  getBaghdadDateStr,
} from '@/lib/utils';

/** @deprecated Manual cycle closure is replaced by automatic date-driven cycles; removed in M2. */
export interface BillingCycleClosePreview {
  activeCycle: BillingCycle;
  pendingCount: number;
  pendingDeanCount: number;
  pendingCoordinatorCount: number;
  pendingOtherCount: number;
  pendingHours: number;
  nextCycle: {
    cycle_name: string;
    start_date: string;
    end_date: string;
  };
}

/** @deprecated Manual cycle closure is replaced by automatic date-driven cycles; removed in M2. */
export interface BillingCycleCloseResult {
  closing_cycle_id: string;
  closing_cycle_name: string;
  closing_start_date: string;
  closing_end_date: string;
  expired_count: number;
  expired_dean_count: number;
  expired_coordinator_count: number;
  expired_other_pending_count: number;
  expired_ids: string[];
  expiration_reason: string;
  next_cycle_id: string;
  next_cycle_name: string;
  next_start_date: string;
  next_end_date: string;
  closed_at: string;
  settings?: PayrollSettings;
}

const STORAGE_SETTINGS_KEY = 'tius_payroll_settings_v1';
export const SETTINGS_SINGLETON_ID = '00000000-0000-0000-0000-000000000001';

/**
 * @deprecated Legacy ordinal formatter retained until M2 cleans up CycleSettingsModal.
 */
export function getDayOrdinal(day: number): string {
  const d = Math.abs(Math.round(day));
  const rem100 = d % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${d}th`;
  switch (d % 10) {
    case 1:
      return `${d}st`;
    case 2:
      return `${d}nd`;
    case 3:
      return `${d}rd`;
    default:
      return `${d}th`;
  }
}

/**
 * @deprecated Use `getActiveTIUPayrollCycle` from `@/lib/utils` directly.
 * Computes automatic university cycle dates following the official TIU calendar rule (Asia/Baghdad).
 */
export function computeAutoCycleDates(
  _rolloverDay?: number,
  referenceDate?: Date | string
): {
  startDate: string;
  endDate: string;
  label: string;
  weeksCount?: number;
} {
  const cycle = getActiveTIUPayrollCycle(getBaghdadDateStr(referenceDate));
  return {
    startDate: cycle.startDate,
    endDate: cycle.endDate,
    label: cycle.label,
    weeksCount: cycle.weeksCount,
  };
}

/**
 * @deprecated Use `getActiveTIUPayrollCycle` from `@/lib/utils` directly.
 */
export function compute25thCycleDates(referenceDate?: Date | string): {
  startDate: string;
  endDate: string;
  label: string;
} {
  return computeAutoCycleDates(undefined, referenceDate);
}

/**
 * @deprecated Use `formatTIUCycleLabel` / `formatTIUCycleDateRange` from `@/lib/utils`.
 * Format cycle dates into human-friendly string (e.g., "Active Cycle: Nov 29 - Dec 31")
 */
export function formatCycleDates(startDateStr: string, endDateStr: string): string {
  if (!startDateStr || !endDateStr) return 'Active Cycle';
  const range = formatTIUCycleDateRange(startDateStr, endDateStr);
  return range ? `Active Cycle: ${range}` : `Active Cycle: ${startDateStr} - ${endDateStr}`;
}

function toNormalizedDateOnly(value?: string | null): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return getBaghdadDateStr(parsed);
  }
  return '';
}

type RawPayrollSettingsInput = Omit<Partial<PayrollSettings>, 'active_cycle'> & {
  active_cycle?: BillingCycle | BillingCycle[] | null;
};

function normalizeToAutomaticCycle(raw?: RawPayrollSettingsInput | null): PayrollSettings {
  const cycle = getActiveTIUPayrollCycle(getBaghdadDateStr());
  const rawStart = toNormalizedDateOnly(raw?.start_date);
  const rolledOver = Boolean(rawStart && rawStart !== cycle.startDate);
  const effectiveIsLocked = rolledOver ? false : Boolean(raw?.is_locked ?? false);

  const rawActiveCycle = Array.isArray(raw?.active_cycle)
    ? (raw?.active_cycle[0] ?? null)
    : (raw?.active_cycle || null);
  const activeCycleMatches = Boolean(
    rawActiveCycle &&
      toNormalizedDateOnly(rawActiveCycle.start_date) === cycle.startDate &&
      toNormalizedDateOnly(rawActiveCycle.end_date) === cycle.endDate
  );

  return {
    id: String(raw?.id || SETTINGS_SINGLETON_ID),
    auto_lock: true,
    auto_cycle_day: Number(raw?.auto_cycle_day) || 26,
    start_date: cycle.startDate,
    end_date: cycle.endDate,
    is_locked: effectiveIsLocked,
    cycle_name: cycle.label,
    active_cycle_id:
      !rolledOver && activeCycleMatches && rawActiveCycle?.id ? String(rawActiveCycle.id) : null,
    active_cycle: !rolledOver && activeCycleMatches ? rawActiveCycle : null,
    updated_at: raw?.updated_at ? String(raw.updated_at) : undefined,
  };
}

/**
 * Returns default fallback settings aligned with official TIU payroll cycle rule in Asia/Baghdad.
 */
export function getDefaultPayrollSettings(): PayrollSettings {
  const cycle = getActiveTIUPayrollCycle(getBaghdadDateStr());
  return {
    id: SETTINGS_SINGLETON_ID,
    auto_lock: true,
    auto_cycle_day: 26,
    start_date: cycle.startDate,
    end_date: cycle.endDate,
    is_locked: false,
    cycle_name: cycle.label,
  };
}

/**
 * Fetch payroll settings synced with the automatic date-driven active cycle.
 * In browser environments, fetches GET /api/payroll-settings (no-store) so server-side
 * cycle rollover & automatic pending-claim expiration run consistently.
 * localStorage never overrides cycle dates or auto_lock, and stale is_locked from a prior cycle is reset.
 */
export async function getPayrollSettings(): Promise<PayrollSettings> {
  const defaults = getDefaultPayrollSettings();

  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/payroll-settings', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json?.data) {
          const normalized = normalizeToAutomaticCycle(json.data as Partial<PayrollSettings>);
          try {
            localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(normalized));
          } catch {
            // Ignore localStorage quota/privacy errors
          }
          return normalized;
        }
      }
    } catch (err) {
      console.warn('[Payroll Settings] API fetch notice, falling back:', err);
    }
  }

  try {
    const supabase = createClient();
    const selectCols =
      'id, auto_lock, auto_cycle_day, start_date, end_date, is_locked, cycle_name, active_cycle_id, updated_at, active_cycle:billing_cycles(*)';
    const { data: singletonData, error: singletonError } = await supabase
      .from('payroll_settings')
      .select(selectCols)
      .eq('id', SETTINGS_SINGLETON_ID)
      .maybeSingle();

    let data = !singletonError ? singletonData : null;
    let error = singletonError;

    if (!data && !error) {
      const fallbackRes = await supabase
        .from('payroll_settings')
        .select(selectCols)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      data = fallbackRes.data;
      error = fallbackRes.error;
    }

    if (!error && data) {
      const normalized = normalizeToAutomaticCycle(data as unknown as RawPayrollSettingsInput);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(normalized));
        } catch {
          // Ignore localStorage errors
        }
      }
      return normalized;
    }
  } catch (err) {
    console.warn('[Payroll Settings] Supabase query notice:', err);
  }

  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<PayrollSettings>;
        const normalized = normalizeToAutomaticCycle(parsed);
        localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(normalized));
        return normalized;
      }
    } catch {
      // Ignore malformed cache
    }
  }

  return defaults;
}

/**
 * Updates ONLY the emergency freeze toggle (`is_locked`) via POST /api/payroll-settings.
 * Never sends manual dates, auto_lock, or auto_cycle_day overrides, and never falls back to direct DB writes.
 */
export async function updatePayrollSettings(
  updates: Partial<PayrollSettings>
): Promise<{ success: boolean; data?: PayrollSettings; error?: string }> {
  if (typeof window === 'undefined') {
    return {
      success: false,
      error: 'Payroll settings updates must be submitted through POST /api/payroll-settings.',
    };
  }

  try {
    let nextLocked: boolean;
    if (typeof updates.is_locked === 'boolean') {
      nextLocked = updates.is_locked;
    } else {
      const current = await getPayrollSettings();
      nextLocked = current.is_locked;
    }

    const res = await fetch('/api/payroll-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_locked: nextLocked }),
    });

    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json?.data) {
      return {
        success: false,
        error: json?.error || `Failed to update payroll settings (HTTP ${res.status}).`,
      };
    }

    const normalized = normalizeToAutomaticCycle(json.data as Partial<PayrollSettings>);
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore localStorage errors
    }

    return { success: true, data: normalized };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unable to reach payroll settings endpoint.',
    };
  }
}

/**
 * Checks if a timesheet date falls within the locked current active payroll cycle.
 */
export async function isDateInLockedPayrollCycle(
  dateStr: string
): Promise<{ isLocked: boolean; cycleLabel: string }> {
  try {
    const trimmed = typeof dateStr === 'string' ? dateStr.trim() : '';
    if (!trimmed) {
      return { isLocked: false, cycleLabel: '' };
    }

    const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
    if (!isIsoDateOnly && isNaN(new Date(trimmed).getTime())) {
      return { isLocked: false, cycleLabel: '' };
    }

    const settings = await getPayrollSettings();
    if (!settings.is_locked) {
      return { isLocked: false, cycleLabel: '' };
    }

    const activeCycle = getActiveTIUPayrollCycle(getBaghdadDateStr());
    const cleanDate = getBaghdadDateStr(trimmed);

    if (cleanDate >= activeCycle.startDate && cleanDate <= activeCycle.endDate) {
      return {
        isLocked: true,
        cycleLabel: activeCycle.label,
      };
    }
  } catch (err) {
    console.error('[Payroll Settings] Error checking date lock:', err);
  }

  return { isLocked: false, cycleLabel: '' };
}

/**
 * @deprecated Manual cycle closure has been replaced by automatic date-driven billing cycles; removed in M2.
 */
export async function getBillingCycleClosePreview(
  _cycleId?: string
): Promise<{ success: boolean; data?: BillingCycleClosePreview; error?: string }> {
  return {
    success: false,
    error: 'Manual cycle closure has been replaced by automatic date-driven billing cycles.',
  };
}

/**
 * @deprecated Manual cycle closure has been replaced by automatic date-driven billing cycles; removed in M2.
 */
export async function closeActiveBillingCycle(_payload?: {
  cycleId?: string;
  nextStartDate?: string;
  nextEndDate?: string;
  nextCycleName?: string;
}): Promise<{ success: boolean; data?: BillingCycleCloseResult; error?: string }> {
  return {
    success: false,
    error: 'Manual cycle closure has been replaced by automatic date-driven billing cycles.',
  };
}
