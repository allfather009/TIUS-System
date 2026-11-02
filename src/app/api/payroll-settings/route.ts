import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { PayrollSettings } from '@/types/database';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { formatCycleDates, computeAutoCycleDates } from '@/lib/services/payrollSettingsService';

export const dynamic = 'force-dynamic';

function resolveCaller(req: Request) {
  const cookieHeader = req.headers.get('cookie') || '';
  const simMatch = cookieHeader.match(/tius_simulated_user=([^;]+)/);
  if (simMatch) {
    try {
      const raw = simMatch[1];
      const decoded = raw.includes('%') ? decodeURIComponent(raw.replace(/\+/g, ' ')) : raw.replace(/\+/g, ' ');
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name ? parsed.name.replace(/\+/g, ' ') : 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  const realMatch = cookieHeader.match(/tius_session=([^;]+)/);
  if (realMatch) {
    try {
      const raw = realMatch[1];
      const decoded = raw.includes('%') ? decodeURIComponent(raw.replace(/\+/g, ' ')) : raw.replace(/\+/g, ' ');
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name ? parsed.name.replace(/\+/g, ' ') : 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  return { id: null, role: 'SUPER_ADMIN', name: 'System Administrator', email: null };
}

export async function GET() {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('payroll_settings')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1);

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const record = data?.[0] || null;
    if (record && record.auto_lock) {
      const autoDates = computeAutoCycleDates(record.auto_cycle_day, new Date());
      if (record.start_date !== autoDates.startDate || record.end_date !== autoDates.endDate) {
        await admin
          .from('payroll_settings')
          .update({
            start_date: autoDates.startDate,
            end_date: autoDates.endDate,
            cycle_name: autoDates.label,
            updated_at: new Date().toISOString(),
          })
          .eq('id', record.id);

        record.start_date = autoDates.startDate;
        record.end_date = autoDates.endDate;
        record.cycle_name = autoDates.label;
      }
    }

    return NextResponse.json({ success: true, data: record });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body: Partial<PayrollSettings> = await req.json();
    const caller = resolveCaller(req);
    const admin = createAdminClient();

    // 1. Fetch previous cycle record before applying updates
    const { data: existingRows } = await admin
      .from('payroll_settings')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1);

    const oldRecord = existingRows && existingRows.length > 0 ? existingRows[0] : null;
    const now = new Date().toISOString();
    let resultData: PayrollSettings | null = null;

    const isAuto = body.auto_lock !== undefined ? body.auto_lock : (oldRecord ? oldRecord.auto_lock : false);
    let nextStartDate = body.start_date !== undefined ? body.start_date : oldRecord?.start_date;
    let nextEndDate = body.end_date !== undefined ? body.end_date : oldRecord?.end_date;
    let nextCycleName = body.cycle_name !== undefined ? body.cycle_name : oldRecord?.cycle_name;

    if (isAuto) {
      const autoDates = computeAutoCycleDates(undefined, new Date());
      nextStartDate = autoDates.startDate;
      nextEndDate = autoDates.endDate;
      nextCycleName = autoDates.label;
    }

    if (oldRecord) {
      const targetId = oldRecord.id;
      const { data, error } = await admin
        .from('payroll_settings')
        .update({
          auto_lock: isAuto,
          auto_cycle_day: body.auto_cycle_day !== undefined ? body.auto_cycle_day : oldRecord.auto_cycle_day ?? 26,
          start_date: nextStartDate,
          end_date: nextEndDate,
          is_locked: body.is_locked !== undefined ? body.is_locked : oldRecord.is_locked,
          cycle_name: nextCycleName,
          updated_at: now,
        })
        .eq('id', targetId)
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      resultData = data;
    } else {
      const { data, error } = await admin
        .from('payroll_settings')
        .insert({
          auto_lock: isAuto,
          auto_cycle_day: body.auto_cycle_day ?? 26,
          start_date: nextStartDate,
          end_date: nextEndDate,
          is_locked: body.is_locked ?? false,
          cycle_name: nextCycleName,
          updated_at: now,
        })
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      resultData = data;
    }

    // 2. Audit Logging: strictly capture only changed properties
    if (resultData) {
      const oldValues: Record<string, unknown> = {};
      const newValues: Record<string, unknown> = {};

      if (body.start_date !== undefined && String(body.start_date).trim() !== String(oldRecord?.start_date).trim()) {
        oldValues.start_date = oldRecord?.start_date || null;
        newValues.start_date = resultData.start_date;
      }
      if (body.end_date !== undefined && String(body.end_date).trim() !== String(oldRecord?.end_date).trim()) {
        oldValues.end_date = oldRecord?.end_date || null;
        newValues.end_date = resultData.end_date;
      }
      if (body.is_locked !== undefined && Boolean(body.is_locked) !== Boolean(oldRecord?.is_locked)) {
        oldValues.is_locked = Boolean(oldRecord?.is_locked);
        newValues.is_locked = Boolean(resultData.is_locked);
      }
      if (body.auto_lock !== undefined && Boolean(body.auto_lock) !== Boolean(oldRecord?.auto_lock)) {
        oldValues.auto_lock = Boolean(oldRecord?.auto_lock);
        newValues.auto_lock = Boolean(resultData.auto_lock);
      }
      if (body.auto_cycle_day !== undefined && Number(body.auto_cycle_day) !== Number(oldRecord?.auto_cycle_day)) {
        oldValues.auto_cycle_day = Number(oldRecord?.auto_cycle_day || 25);
        newValues.auto_cycle_day = Number(resultData.auto_cycle_day);
      }

      if (Object.keys(oldValues).length > 0) {
        const datesChanged = oldValues.start_date !== undefined || oldValues.end_date !== undefined;
        const lockChanged = oldValues.is_locked !== undefined;

        let summary = '';
        if (datesChanged && lockChanged) {
          const oldRange = formatCycleDates(String(oldRecord?.start_date || ''), String(oldRecord?.end_date || ''));
          const newRange = formatCycleDates(String(resultData.start_date || ''), String(resultData.end_date || ''));
          const lockStatus = resultData.is_locked ? 'Locked' : 'Unlocked';
          summary = `Payroll Cycle Updated: ${oldRange} → ${newRange} (${lockStatus})`;
        } else if (datesChanged) {
          const oldRange = formatCycleDates(String(oldRecord?.start_date || ''), String(oldRecord?.end_date || ''));
          const newRange = formatCycleDates(String(resultData.start_date || ''), String(resultData.end_date || ''));
          summary = `Payroll Cycle Updated: ${oldRange} → ${newRange}`;
        } else if (lockChanged) {
          summary = `Payroll Cycle ${resultData.is_locked ? 'Locked (Global Submission Freeze)' : 'Unlocked for Operations'}`;
        } else if (oldValues.auto_cycle_day !== undefined) {
          summary = `Payroll Rollover Day Changed: ${oldValues.auto_cycle_day}th → ${newValues.auto_cycle_day}th`;
        } else {
          summary = `Payroll Cycle Settings Modified: ${resultData.cycle_name || 'Active Cycle'}`;
        }

        try {
          await logAuditEvent({
            action_type: lockChanged ? 'CYCLE_LOCK_CHANGED' : 'CYCLE_UPDATED',
            category: 'FINANCE',
            entity_type: 'payroll_cycle',
            entity_id: String(resultData.id || 'active_cycle'),
            actor_id: caller.id,
            actor_name: caller.name,
            actor_email: caller.email,
            actor_role: caller.role,
            target_label: 'University Payroll Cycle',
            summary,
            old_values: oldValues,
            new_values: newValues,
          });
        } catch (auditErr) {
          console.warn('[API /api/payroll-settings] Audit log notice:', auditErr);
        }
      }
    }

    return NextResponse.json({ success: true, data: resultData });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
