import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { AcademicRate } from '@/types/database';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import {
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
  VerifiedServerSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

function canManageAcademicRates(session: VerifiedServerSession): boolean {
  const roles = session.user.roles as string[];
  return (
    roles.includes('ACCOUNTANT') ||
    roles.includes('FINANCE') ||
    roles.includes('SUPER_ADMIN') ||
    session.user.custom_permissions?.can_manage_rates === true
  );
}

async function fetchIqdPerUsd(supabaseAdmin: ReturnType<typeof createAdminClient>): Promise<number> {
  try {
    const { data: setting } = await supabaseAdmin
      .from('system_settings')
      .select('exchange_rate')
      .eq('id', 1)
      .maybeSingle();

    return getIqdPerUsd(setting?.exchange_rate);
  } catch {
    return getIqdPerUsd(null);
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from('academic_rates')
      .select('*')
      .order('hourly_rate', { ascending: false });

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const rates: AcademicRate[] = (data || []).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      hourly_rate: Number(r.hourly_rate),
      hourly_rate_iqd:
        r.hourly_rate_iqd !== null && r.hourly_rate_iqd !== undefined
          ? Number(r.hourly_rate_iqd)
          : null,
      is_active:
        r.is_active !== undefined && r.is_active !== null ? Boolean(r.is_active) : true,
      created_at: r.created_at ? String(r.created_at) : undefined,
      updated_at: r.updated_at ? String(r.updated_at) : undefined,
    }));

    return NextResponse.json({ success: true, data: rates }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageRates = canManageAcademicRates(session);

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Finance / Accountant or Super Admin can modify academic rates.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();
    const body = await req.json();

    const { title, is_active = true } = body;
    if (!title || typeof title !== 'string' || !title.trim()) {
      return NextResponse.json(
        { success: false, error: 'Title is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const multiplier = await fetchIqdPerUsd(supabaseAdmin);

    let hourlyRateUsd = 0;
    let hourlyRateIqd = 0;

    if (body.hourly_rate_iqd !== undefined && body.hourly_rate_iqd !== null) {
      hourlyRateIqd = Math.round(Number(body.hourly_rate_iqd));
      hourlyRateUsd = hourlyRateIqd / multiplier;
    } else if (body.hourly_rate !== undefined && body.hourly_rate !== null) {
      hourlyRateUsd = Number(body.hourly_rate);
      hourlyRateIqd = Math.round(hourlyRateUsd * multiplier);
    } else {
      return NextResponse.json(
        { success: false, error: 'Hourly rate is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from('academic_rates')
      .insert({
        title: title.trim(),
        hourly_rate: hourlyRateUsd,
        hourly_rate_iqd: hourlyRateIqd,
        is_active: Boolean(is_active),
        created_at: now,
        updated_at: now,
      })
      .select('*')
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json(
        { success: false, error: error?.message || 'Failed to create rate' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const createdRate: AcademicRate = {
      id: String(data.id),
      title: String(data.title),
      hourly_rate: Number(data.hourly_rate),
      hourly_rate_iqd: Number(data.hourly_rate_iqd),
      is_active: Boolean(data.is_active),
      created_at: String(data.created_at),
      updated_at: String(data.updated_at),
    };

    const cleanUsd = roundUsd(hourlyRateUsd);
    await logAuditEvent({
      action_type: 'RATE_CREATED',
      category: 'FINANCE',
      entity_type: 'academic_rate',
      entity_id: createdRate.id,
      actor_id: session.user.id,
      actor_name: session.user.name,
      actor_email: session.user.email || null,
      actor_role: session.user.role,
      target_label: createdRate.title,
      summary: `Created Academic Rate for ${createdRate.title}: ${hourlyRateIqd.toLocaleString()} IQD/hr ($${cleanUsd.toFixed(2)}/hr)`,
      old_values: {},
      new_values: {
        title: createdRate.title,
        hourly_rate_iqd: hourlyRateIqd,
        hourly_rate_usd: cleanUsd,
        is_active: createdRate.is_active,
      },
    });

    return NextResponse.json(
      { success: true, rate: createdRate },
      { status: 201, headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageRates = canManageAcademicRates(session);

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Finance / Accountant or Super Admin can modify academic rates.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();
    const body = await req.json();

    const { id } = body;
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Rate ID is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 1. Fetch current row before updating
    const { data: oldRate, error: fetchErr } = await supabaseAdmin
      .from('academic_rates')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !oldRate) {
      return NextResponse.json(
        { success: false, error: 'Rate tier not found' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const multiplier = await fetchIqdPerUsd(supabaseAdmin);

    const prevUsd = Number(oldRate.hourly_rate);
    const prevIqd =
      oldRate.hourly_rate_iqd !== null && oldRate.hourly_rate_iqd !== undefined
        ? Math.round(Number(oldRate.hourly_rate_iqd))
        : Math.round(prevUsd * multiplier);

    const now = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      updated_at: now,
    };

    let nextIqd = prevIqd;
    let nextUsd = prevUsd;
    let rateChanged = false;

    if (body.hourly_rate_iqd !== undefined && body.hourly_rate_iqd !== null) {
      nextIqd = Math.round(Number(body.hourly_rate_iqd));
      nextUsd = nextIqd / multiplier;
      updatePayload.hourly_rate_iqd = nextIqd;
      updatePayload.hourly_rate = nextUsd;
      rateChanged = nextIqd !== prevIqd;
    } else if (body.hourly_rate !== undefined && body.hourly_rate !== null) {
      nextUsd = Number(body.hourly_rate);
      nextIqd = Math.round(nextUsd * multiplier);
      updatePayload.hourly_rate = nextUsd;
      updatePayload.hourly_rate_iqd = nextIqd;
      rateChanged = Math.abs(nextUsd - prevUsd) > 0.0001;
    }

    if (typeof body.is_active === 'boolean') {
      updatePayload.is_active = body.is_active;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updatePayload.title = body.title.trim();
    }

    // 2. Perform DB update with high-precision values
    const { data: updatedData, error: updateErr } = await supabaseAdmin
      .from('academic_rates')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (updateErr || !updatedData) {
      return NextResponse.json(
        { success: false, error: updateErr?.message || 'Failed to update rate' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const updatedRate: AcademicRate = {
      id: String(updatedData.id),
      title: String(updatedData.title),
      hourly_rate: Number(updatedData.hourly_rate),
      hourly_rate_iqd: Number(updatedData.hourly_rate_iqd),
      is_active: Boolean(updatedData.is_active),
      created_at: String(updatedData.created_at),
      updated_at: String(updatedData.updated_at),
    };

    // 3. Build clean diff and summary for audit logging
    const title = updatedRate.title || oldRate.title;
    const cleanPrevUsd = roundUsd(prevUsd);
    const cleanNextUsd = roundUsd(nextUsd);

    let summary = '';
    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};

    if (rateChanged) {
      summary = `Rate: ${prevIqd.toLocaleString()} IQD/hr → ${nextIqd.toLocaleString()} IQD/hr (${title})`;
      oldValues.hourly_rate_iqd = prevIqd;
      oldValues.hourly_rate_usd = cleanPrevUsd;
      newValues.hourly_rate_iqd = nextIqd;
      newValues.hourly_rate_usd = cleanNextUsd;
    }

    if (typeof body.is_active === 'boolean' && body.is_active !== oldRate.is_active) {
      const statusText = body.is_active ? 'Activated' : 'Deactivated';
      summary = summary ? `${summary} | Status: ${statusText}` : `${title} Rate ${statusText}`;
      oldValues.is_active = oldRate.is_active;
      newValues.is_active = body.is_active;
    }

    if (!summary) {
      summary = `Updated Academic Rate for ${title}`;
    }

    await logAuditEvent({
      action_type: 'RATE_MODIFIED',
      category: 'FINANCE',
      entity_type: 'academic_rate',
      entity_id: id,
      actor_id: session.user.id,
      actor_name: session.user.name,
      actor_email: session.user.email || null,
      actor_role: session.user.role,
      target_label: title,
      summary,
      old_values: oldValues,
      new_values: newValues,
    });

    return NextResponse.json(
      { success: true, rate: updatedRate },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageRates = canManageAcademicRates(session);

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Finance / Accountant or Super Admin can modify academic rates.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'ID is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: oldRate } = await supabaseAdmin
      .from('academic_rates')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!oldRate) {
      return NextResponse.json(
        { success: false, error: 'Rate tier not found' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const { error } = await supabaseAdmin
      .from('academic_rates')
      .delete()
      .eq('id', id);

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const multiplier = await fetchIqdPerUsd(supabaseAdmin);
    const iqdVal = oldRate.hourly_rate_iqd
      ? Math.round(Number(oldRate.hourly_rate_iqd))
      : Math.round(Number(oldRate.hourly_rate) * multiplier);
    const usdVal = roundUsd(Number(oldRate.hourly_rate));

    await logAuditEvent({
      action_type: 'RATE_DELETED',
      category: 'FINANCE',
      entity_type: 'academic_rate',
      entity_id: id,
      actor_id: session.user.id,
      actor_name: session.user.name,
      actor_email: session.user.email || null,
      actor_role: session.user.role,
      target_label: oldRate.title,
      summary: `Deleted Academic Rate for ${oldRate.title} (${iqdVal.toLocaleString()} IQD/hr)`,
      old_values: {
        title: oldRate.title,
        hourly_rate_iqd: iqdVal,
        hourly_rate_usd: usdVal,
      },
      new_values: {},
    });

    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

