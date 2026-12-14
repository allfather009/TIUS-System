import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getActiveTIUPayrollCycle,
  getBaghdadDateStr,
  PENDING_APPROVAL_STATUSES,
  type TIUPayrollCycle,
} from '@/lib/utils';

export const SETTINGS_SINGLETON_ID = '00000000-0000-0000-0000-000000000001';
export const PENDING_EXPIRABLE_STATUSES = PENDING_APPROVAL_STATUSES;
export const AUTO_EXPIRATION_REASON =
  'Expired automatically because its billing cycle has ended.';

export interface SyncedBillingCycleRow {
  id: string;
  cycle_name: string;
  start_date: string;
  end_date: string;
  status: 'ACTIVE';
  closed_at?: string | null;
  closed_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SyncedPayrollSettingsRow {
  id: string;
  is_locked: boolean;
  auto_lock: true;
  auto_cycle_day: number;
  start_date: string;
  end_date: string;
  cycle_name: string;
  active_cycle_id: string;
  updated_at: string;
}

export interface SyncedBillingCycleState {
  activeCycle: TIUPayrollCycle;
  activeCycleRow: SyncedBillingCycleRow;
  settings: SyncedPayrollSettingsRow;
  expiredCount: number;
}

function toDateOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : getBaghdadDateStr(value);
  }
  const s = String(value).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return getBaghdadDateStr(parsed);
  }
  return '';
}

async function resolveWinningActiveCycleAfterConflict(
  admin: SupabaseClient,
  activeCycle: TIUPayrollCycle
): Promise<Record<string, unknown>> {
  const { data: winner, error: winnerErr } = await admin
    .from('billing_cycles')
    .select('*')
    .eq('status', 'ACTIVE')
    .limit(1)
    .maybeSingle();

  if (winnerErr) {
    throw new Error(`Failed to resolve active billing cycle conflict: ${winnerErr.message}`);
  }

  const row = winner as Record<string, unknown> | null;
  if (!row || !row.id) {
    throw new Error('Active billing cycle conflict occurred, but no ACTIVE billing cycle row was found.');
  }

  const winStart = toDateOnly(row.start_date);
  const winEnd = toDateOnly(row.end_date);
  if (winStart !== activeCycle.startDate || winEnd !== activeCycle.endDate) {
    throw new Error(
      `Active billing cycle conflict: winning ACTIVE row (${winStart}..${winEnd}) does not match expected cycle (${activeCycle.startDate}..${activeCycle.endDate}).`
    );
  }

  return row;
}

/**
 * Idempotent server-side synchronization for TIU's automatic date-driven billing cycle:
 * 1. Computes active cycle in Asia/Baghdad (`Sunday – Last Thursday`).
 * 2. Closes (or deletes unreferenced future-pushed) mismatched `ACTIVE` `billing_cycles` rows
 *    to respect `idx_billing_cycles_single_active`.
 * 3. Finds, reactivates, or inserts the `ACTIVE` `billing_cycles` row for the real cycle.
 * 4. Syncs `payroll_settings` singleton, auto-resetting `is_locked = false` when the cycle rolls over.
 * 5. Re-links unclosed current-cycle timesheets and transitions past-cycle pending timesheets to `EXPIRED`.
 */
export async function ensureActiveCycleAndExpirePending(
  admin: SupabaseClient,
  referenceDate?: Date | string
): Promise<SyncedBillingCycleState> {
  const todayStr = getBaghdadDateStr(referenceDate);
  const activeCycle = getActiveTIUPayrollCycle(todayStr);
  const canonicalCycleName = activeCycle.label;
  const nowIso = new Date().toISOString();

  // 1. Fetch all currently ACTIVE billing_cycles rows
  const { data: activeRowsRaw, error: activeFetchErr } = await admin
    .from('billing_cycles')
    .select('*')
    .eq('status', 'ACTIVE')
    .order('created_at', { ascending: false });

  if (activeFetchErr) {
    throw new Error(`Failed to fetch active billing cycles: ${activeFetchErr.message}`);
  }

  const activeRows = (activeRowsRaw || []) as Array<Record<string, unknown>>;
  const matchingActiveRows: Array<Record<string, unknown>> = [];
  const mismatchedActiveRows: Array<Record<string, unknown>> = [];

  for (const row of activeRows) {
    const rowStart = toDateOnly(row.start_date);
    const rowEnd = toDateOnly(row.end_date);
    if (rowStart === activeCycle.startDate && rowEnd === activeCycle.endDate) {
      matchingActiveRows.push(row);
    } else {
      mismatchedActiveRows.push(row);
    }
  }

  // 2. Deactivate/remove mismatched ACTIVE rows (past or future-pushed) before activating real cycle
  const rowsToDeactivate = [...mismatchedActiveRows, ...matchingActiveRows.slice(1)];
  for (const row of rowsToDeactivate) {
    const rowId = String(row.id);
    const rowStart = toDateOnly(row.start_date);
    const isFuturePushed = rowStart > activeCycle.endDate;

    if (isFuturePushed) {
      const { data: refRows, error: refErr } = await admin
        .from('timesheets')
        .select('id')
        .eq('billing_cycle_id', rowId)
        .limit(1);

      if (!refErr && (!refRows || refRows.length === 0)) {
        const { error: delErr } = await admin.from('billing_cycles').delete().eq('id', rowId);
        if (!delErr) {
          continue;
        }
      }
    }

    const { error: closeErr } = await admin
      .from('billing_cycles')
      .update({
        status: 'CLOSED',
        closed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', rowId);

    if (closeErr) {
      throw new Error(`Failed to close mismatched active billing cycle ${rowId}: ${closeErr.message}`);
    }
  }

  // 3. Resolve, reactivate, or insert the canonical ACTIVE cycle row (race-safe on 23505)
  let activeCycleRowRaw: Record<string, unknown> | null = matchingActiveRows[0] || null;

  if (activeCycleRowRaw) {
    if (String(activeCycleRowRaw.cycle_name || '') !== canonicalCycleName) {
      const { data: updatedCycle } = await admin
        .from('billing_cycles')
        .update({
          cycle_name: canonicalCycleName,
          updated_at: nowIso,
        })
        .eq('id', String(activeCycleRowRaw.id))
        .select('*')
        .maybeSingle();

      if (updatedCycle) {
        activeCycleRowRaw = updatedCycle as Record<string, unknown>;
      }
    }
  } else {
    const { data: existingMatching } = await admin
      .from('billing_cycles')
      .select('*')
      .eq('start_date', activeCycle.startDate)
      .eq('end_date', activeCycle.endDate)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingMatching) {
      const { data: reactivated, error: reactErr } = await admin
        .from('billing_cycles')
        .update({
          status: 'ACTIVE',
          cycle_name: canonicalCycleName,
          closed_at: null,
          closed_by: null,
          updated_at: nowIso,
        })
        .eq('id', String((existingMatching as Record<string, unknown>).id))
        .select('*')
        .maybeSingle();

      if (reactErr) {
        if (reactErr.code === '23505') {
          activeCycleRowRaw = await resolveWinningActiveCycleAfterConflict(admin, activeCycle);
        } else {
          throw new Error(`Failed to reactivate billing cycle: ${reactErr.message}`);
        }
      } else {
        activeCycleRowRaw = (reactivated as Record<string, unknown> | null) || null;
      }
    } else {
      const { data: inserted, error: insertErr } = await admin
        .from('billing_cycles')
        .insert({
          cycle_name: canonicalCycleName,
          start_date: activeCycle.startDate,
          end_date: activeCycle.endDate,
          status: 'ACTIVE',
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select('*')
        .maybeSingle();

      if (insertErr) {
        if (insertErr.code === '23505') {
          activeCycleRowRaw = await resolveWinningActiveCycleAfterConflict(admin, activeCycle);
        } else {
          throw new Error(`Failed to insert active billing cycle: ${insertErr.message}`);
        }
      } else {
        activeCycleRowRaw = (inserted as Record<string, unknown> | null) || null;
      }
    }
  }

  if (!activeCycleRowRaw || !activeCycleRowRaw.id) {
    throw new Error('Unable to resolve or create active billing cycle row.');
  }

  const activeCycleRow: SyncedBillingCycleRow = {
    id: String(activeCycleRowRaw.id),
    cycle_name: canonicalCycleName,
    start_date: activeCycle.startDate,
    end_date: activeCycle.endDate,
    status: 'ACTIVE',
    closed_at: (activeCycleRowRaw.closed_at as string | null | undefined) ?? null,
    closed_by: (activeCycleRowRaw.closed_by as string | null | undefined) ?? null,
    created_at: activeCycleRowRaw.created_at ? String(activeCycleRowRaw.created_at) : undefined,
    updated_at: activeCycleRowRaw.updated_at ? String(activeCycleRowRaw.updated_at) : nowIso,
  };

  // 4. Sync payroll_settings singleton; reset is_locked on cycle rollover
  const { data: settingsRowsRaw, error: settingsFetchErr } = await admin
    .from('payroll_settings')
    .select('*')
    .order('updated_at', { ascending: false });

  if (settingsFetchErr) {
    throw new Error(`Failed to fetch payroll_settings: ${settingsFetchErr.message}`);
  }

  const settingsRows = (settingsRowsRaw || []) as Array<Record<string, unknown>>;
  const existingSettings =
    settingsRows.find((r) => String(r.id) === SETTINGS_SINGLETON_ID) ||
    settingsRows[0] ||
    null;

  const existingStart = existingSettings ? toDateOnly(existingSettings.start_date) : '';
  const rolledOver = Boolean(existingSettings && existingStart !== activeCycle.startDate);
  const nextIsLocked = rolledOver ? false : Boolean(existingSettings?.is_locked ?? false);
  const targetSettingsId = existingSettings ? String(existingSettings.id) : SETTINGS_SINGLETON_ID;
  const autoCycleDay = Number(existingSettings?.auto_cycle_day ?? 26) || 26;

  let syncedSettingsRaw: Record<string, unknown> | null = existingSettings;

  const needsSettingsSync =
    !existingSettings ||
    String(existingSettings.active_cycle_id || '') !== activeCycleRow.id ||
    toDateOnly(existingSettings.start_date) !== activeCycle.startDate ||
    toDateOnly(existingSettings.end_date) !== activeCycle.endDate ||
    String(existingSettings.cycle_name || '') !== canonicalCycleName ||
    existingSettings.auto_lock !== true ||
    Boolean(existingSettings.is_locked) !== nextIsLocked;

  if (needsSettingsSync) {
    if (existingSettings) {
      const { data: updatedSettings, error: updateSettingsErr } = await admin
        .from('payroll_settings')
        .update({
          active_cycle_id: activeCycleRow.id,
          start_date: activeCycle.startDate,
          end_date: activeCycle.endDate,
          cycle_name: canonicalCycleName,
          auto_lock: true,
          is_locked: nextIsLocked,
          updated_at: nowIso,
        })
        .eq('id', targetSettingsId)
        .select('*')
        .maybeSingle();

      if (updateSettingsErr) {
        throw new Error(`Failed to sync payroll_settings: ${updateSettingsErr.message}`);
      }
      syncedSettingsRaw = (updatedSettings as Record<string, unknown> | null) || existingSettings;
    } else {
      const { data: upsertedSettings, error: upsertSettingsErr } = await admin
        .from('payroll_settings')
        .upsert(
          {
            id: SETTINGS_SINGLETON_ID,
            active_cycle_id: activeCycleRow.id,
            start_date: activeCycle.startDate,
            end_date: activeCycle.endDate,
            cycle_name: canonicalCycleName,
            auto_lock: true,
            auto_cycle_day: autoCycleDay,
            is_locked: false,
            updated_at: nowIso,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .maybeSingle();

      if (upsertSettingsErr) {
        throw new Error(`Failed to initialize payroll_settings: ${upsertSettingsErr.message}`);
      }
      syncedSettingsRaw = (upsertedSettings as Record<string, unknown> | null) || null;
    }
  }

  // 5. Re-link unclosed current-cycle claims and expire past-cycle pending claims
  const { data: allCyclesRaw } = await admin
    .from('billing_cycles')
    .select('id, start_date, end_date, status');

  const allCycles = (allCyclesRaw || []) as Array<Record<string, unknown>>;
  const pastCycleIdSet = new Set(
    allCycles
      .filter((c) => toDateOnly(c.end_date) < activeCycle.startDate)
      .map((c) => String(c.id))
  );

  // Re-link all non-EXPIRED current-cycle claims with null or mismatched billing_cycle_id
  const { error: relinkNullErr } = await admin
    .from('timesheets')
    .update({ billing_cycle_id: activeCycleRow.id, updated_at: nowIso })
    .is('billing_cycle_id', null)
    .neq('status', 'EXPIRED')
    .gte('date', activeCycle.startDate)
    .lte('date', activeCycle.endDate);

  if (relinkNullErr) {
    throw new Error(`Failed to link unassociated current-cycle timesheets: ${relinkNullErr.message}`);
  }

  const { error: relinkMismatchErr } = await admin
    .from('timesheets')
    .update({ billing_cycle_id: activeCycleRow.id, updated_at: nowIso })
    .neq('billing_cycle_id', activeCycleRow.id)
    .neq('status', 'EXPIRED')
    .gte('date', activeCycle.startDate)
    .lte('date', activeCycle.endDate);

  if (relinkMismatchErr) {
    throw new Error(`Failed to re-link mismatched current-cycle timesheets: ${relinkMismatchErr.message}`);
  }

  // Expire past-cycle unapproved claims (never expire current-cycle claims date >= activeCycle.startDate)
  const { data: pendingCandidates, error: pendingErr } = await admin
    .from('timesheets')
    .select('id, date, billing_cycle_id, status')
    .in('status', [...PENDING_EXPIRABLE_STATUSES]);

  if (pendingErr) {
    throw new Error(`Failed to inspect pending timesheets for expiration: ${pendingErr.message}`);
  }

  const idsToExpire: string[] = [];
  for (const row of (pendingCandidates || []) as Array<Record<string, unknown>>) {
    const rowDate = toDateOnly(row.date);
    const cycleId = row.billing_cycle_id ? String(row.billing_cycle_id) : null;

    if (rowDate && rowDate >= activeCycle.startDate) {
      continue;
    }

    if (
      (rowDate && rowDate < activeCycle.startDate) ||
      (!rowDate && cycleId && pastCycleIdSet.has(cycleId))
    ) {
      idsToExpire.push(String(row.id));
    }
  }

  let expiredCount = 0;
  if (idsToExpire.length > 0) {
    const { data: expiredRows, error: expireErr } = await admin
      .from('timesheets')
      .update({
        status: 'EXPIRED',
        expired_at: nowIso,
        expiration_reason: AUTO_EXPIRATION_REASON,
        updated_at: nowIso,
      })
      .in('id', idsToExpire)
      .in('status', [...PENDING_EXPIRABLE_STATUSES])
      .select('id');

    if (expireErr) {
      throw new Error(`Failed to auto-expire past-cycle pending timesheets: ${expireErr.message}`);
    }
    expiredCount = Array.isArray(expiredRows) ? expiredRows.length : idsToExpire.length;
  }

  return {
    activeCycle,
    activeCycleRow,
    settings: {
      id: targetSettingsId,
      is_locked: nextIsLocked,
      auto_lock: true,
      auto_cycle_day: autoCycleDay,
      start_date: activeCycle.startDate,
      end_date: activeCycle.endDate,
      cycle_name: canonicalCycleName,
      active_cycle_id: activeCycleRow.id,
      updated_at: syncedSettingsRaw?.updated_at ? String(syncedSettingsRaw.updated_at) : nowIso,
    },
    expiredCount,
  };
}
