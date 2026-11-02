import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

function resolveCaller(req: NextRequest) {
  const cookieHeader = req.headers.get('cookie') || '';
  const simMatch = cookieHeader.match(/tius_simulated_user=([^;]+)/);
  if (simMatch) {
    try {
      const decoded = simMatch[1].includes('%') ? decodeURIComponent(simMatch[1]) : simMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name || 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  const realMatch = cookieHeader.match(/tius_session=([^;]+)/);
  if (realMatch) {
    try {
      const decoded = realMatch[1].includes('%') ? decodeURIComponent(realMatch[1]) : realMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name || 'System Admin',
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
      .from('users')
      .select('*, department:departments(*)')
      .order('name');

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, id, role, department_id, academic_title, hourly_rate, max_weekly_hours } = body;
    const targetUserId = userId || id;

    if (!targetUserId) {
      return NextResponse.json(
        { success: false, error: 'Target userId is required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const caller = resolveCaller(req);

    // 1. Fetch current row before updating (old_values)
    const { data: oldUser, error: fetchErr } = await admin
      .from('users')
      .select('*')
      .eq('id', targetUserId)
      .maybeSingle();

    if (fetchErr || !oldUser) {
      return NextResponse.json(
        { success: false, error: fetchErr?.message || 'User not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    // 2. Perform update
    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (role !== undefined) updatePayload.role = role;
    if (department_id !== undefined) updatePayload.department_id = department_id;
    if (academic_title !== undefined) updatePayload.academic_title = academic_title;
    if (hourly_rate !== undefined) updatePayload.hourly_rate = Number(hourly_rate);
    if (max_weekly_hours !== undefined) updatePayload.max_weekly_hours = Number(max_weekly_hours);

    const { data: updatedUser, error: updateErr } = await admin
      .from('users')
      .update(updatePayload)
      .eq('id', targetUserId)
      .select('*, department:departments(*)')
      .maybeSingle();

    if (updateErr || !updatedUser) {
      return NextResponse.json(
        { success: false, error: updateErr?.message || 'Failed to update user.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Compute exact diff summary
    const diffParts: string[] = [];
    if (role !== undefined && oldUser.role !== role) {
      diffParts.push(`Role: ${oldUser.role} → ${role}`);
    }
    if (
      max_weekly_hours !== undefined &&
      Number(oldUser.max_weekly_hours ?? 8) !== Number(max_weekly_hours)
    ) {
      diffParts.push(`Cap: ${oldUser.max_weekly_hours ?? 8}h → ${max_weekly_hours}h/wk`);
    }
    if (
      academic_title !== undefined &&
      (oldUser.academic_title || 'None') !== (academic_title || 'None')
    ) {
      diffParts.push(`Title: ${oldUser.academic_title || 'None'} → ${academic_title || 'None'}`);
    }
    if (
      hourly_rate !== undefined &&
      Number(oldUser.hourly_rate ?? 0) !== Number(hourly_rate)
    ) {
      diffParts.push(`Rate: $${oldUser.hourly_rate ?? 0} → $${hourly_rate}/hr`);
    }
    if (department_id !== undefined && oldUser.department_id !== department_id) {
      diffParts.push(`Dept: ${oldUser.department_id || 'None'} → ${department_id || 'None'}`);
    }

    const diffSummary =
      diffParts.length > 0
        ? diffParts.join(' | ')
        : `Updated user profile for ${updatedUser.name}`;

    // 4. Insert real row into public.audit_logs
    await logAuditEvent({
      action_type: 'USER_GOVERNANCE_UPDATED',
      category: 'GOVERNANCE',
      entity_type: 'user',
      entity_id: targetUserId,
      actor_id: caller.id,
      actor_name: caller.name,
      actor_email: caller.email,
      actor_role: caller.role,
      target_label: updatedUser.name,
      summary: diffSummary,
      old_values: {
        role: oldUser.role,
        max_weekly_hours: oldUser.max_weekly_hours,
        academic_title: oldUser.academic_title,
        department_id: oldUser.department_id,
        hourly_rate: oldUser.hourly_rate,
      },
      new_values: {
        role: updatedUser.role,
        max_weekly_hours: updatedUser.max_weekly_hours,
        academic_title: updatedUser.academic_title,
        department_id: updatedUser.department_id,
        hourly_rate: updatedUser.hourly_rate,
      },
    });

    return NextResponse.json(
      { success: true, data: updatedUser },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

