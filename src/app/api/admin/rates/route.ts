import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { AcademicRate } from '@/types/database';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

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

async function syncMatchingUsersRate(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  matchTitles: string[],
  nextTitle: string,
  nextHourlyRateUsd: number,
  nowIso: string,
  shouldRenameTitle: boolean
): Promise<{ updatedUsersCount: number; error?: string }> {
  const normalizedMatches = new Set(
    matchTitles.map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  if (normalizedMatches.size === 0) return { updatedUsersCount: 0 };

  const { data: allTitledUsers, error: usersFetchErr } = await supabaseAdmin
    .from('users')
    .select('id, academic_title')
    .not('academic_title', 'is', null);

  if (usersFetchErr) {
    console.error('[/api/admin/rates] Failed to query users for rate/title sync:', usersFetchErr);
    return { updatedUsersCount: 0, error: usersFetchErr.message };
  }

  const matchingUserIds = (allTitledUsers || [])
    .filter((u) => normalizedMatches.has(String(u.academic_title || '').trim().toLowerCase()))
    .map((u) => String(u.id));

  if (matchingUserIds.length === 0) {
    return { updatedUsersCount: 0 };
  }

  const userUpdatePayload: Record<string, unknown> = {
    hourly_rate: Number(nextHourlyRateUsd.toFixed(6)),
    updated_at: nowIso,
  };
  if (shouldRenameTitle) {
    userUpdatePayload.academic_title = nextTitle;
  }

  const { error: cascadeErr } = await supabaseAdmin
    .from('users')
    .update(userUpdatePayload)
    .in('id', matchingUserIds);

  if (cascadeErr) {
    console.error('[/api/admin/rates] Failed to sync users.hourly_rate / title:', cascadeErr);
    return { updatedUsersCount: 0, error: cascadeErr.message };
  }

  return { updatedUsersCount: matchingUserIds.length };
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
    const canManageRates = hasEffectivePermission(session, 'can_manage_rates');

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only authorized administrators or users with Academic Rates permission can modify academic rates.',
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

    // Sync cached users.hourly_rate for any existing users holding this title (never touches timesheets)
    if (createdRate.is_active !== false) {
      await syncMatchingUsersRate(
        supabaseAdmin,
        [createdRate.title],
        createdRate.title,
        hourlyRateUsd,
        now,
        false
      );
    }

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

async function handleUpdateRate(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageRates = hasEffectivePermission(session, 'can_manage_rates');

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only authorized administrators or users with Academic Rates permission can modify academic rates.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();
    const body = await req.json();

    const rawId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;
    const rawOldTitle =
      typeof body.oldTitle === 'string' && body.oldTitle.trim()
        ? body.oldTitle.trim()
        : typeof body.old_title === 'string' && body.old_title.trim()
        ? body.old_title.trim()
        : null;

    if (!rawId && !rawOldTitle) {
      return NextResponse.json(
        { success: false, error: 'Rate ID or oldTitle is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 1. Fetch existing target record (by id when provided, otherwise by oldTitle)
    let oldRate: Record<string, unknown> | null = null;
    if (rawId) {
      const { data, error } = await supabaseAdmin
        .from('academic_rates')
        .select('*')
        .eq('id', rawId)
        .maybeSingle();
      if (!error && data) oldRate = data as Record<string, unknown>;
    } else if (rawOldTitle) {
      const { data, error } = await supabaseAdmin
        .from('academic_rates')
        .select('*')
        .ilike('title', rawOldTitle);
      if (!error && Array.isArray(data)) {
        oldRate =
          (data.find(
            (r) => String(r.title || '').trim().toLowerCase() === rawOldTitle.toLowerCase()
          ) as Record<string, unknown> | undefined) ?? null;
      }
    }

    if (!oldRate) {
      return NextResponse.json(
        { success: false, error: 'Rate tier not found' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const targetId = String(oldRate.id);
    const previousTitle = String(oldRate.title || '').trim();

    // 2. Validate title if provided & enforce case-insensitive duplicate name guard (409 Conflict)
    let nextTitle = previousTitle;
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return NextResponse.json(
          { success: false, error: 'Academic title is required and cannot be empty.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      nextTitle = body.title.trim();

      const { data: existingRates, error: dupErr } = await supabaseAdmin
        .from('academic_rates')
        .select('id, title');

      if (dupErr) {
        return NextResponse.json(
          { success: false, error: dupErr.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const hasDuplicate = (existingRates || []).some(
        (r) =>
          String(r.id) !== targetId &&
          String(r.title || '').trim().toLowerCase() === nextTitle.toLowerCase()
      );

      if (hasDuplicate) {
        return NextResponse.json(
          { success: false, error: 'An academic title with this name already exists.' },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const titleChanged = previousTitle !== nextTitle;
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

    if (titleChanged) {
      updatePayload.title = nextTitle;
    }

    let nextIqd = prevIqd;
    let nextUsd = prevUsd;
    let rateChanged = false;

    const rawIqdInput =
      body.hourly_rate_iqd !== undefined
        ? body.hourly_rate_iqd
        : body.hourlyRateIqd !== undefined
        ? body.hourlyRateIqd
        : undefined;
    const rawUsdInput =
      body.hourly_rate !== undefined
        ? body.hourly_rate
        : body.hourlyRate !== undefined
        ? body.hourlyRate
        : undefined;

    if (rawIqdInput !== undefined && rawIqdInput !== null) {
      const parsedIqd = Number(rawIqdInput);
      if (!Number.isFinite(parsedIqd) || parsedIqd <= 0) {
        return NextResponse.json(
          { success: false, error: 'Hourly rate must be a positive number.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      nextIqd = Math.round(parsedIqd);
      nextUsd = nextIqd / multiplier;
      updatePayload.hourly_rate_iqd = nextIqd;
      updatePayload.hourly_rate = nextUsd;
      rateChanged = nextIqd !== prevIqd;
    } else if (rawUsdInput !== undefined && rawUsdInput !== null) {
      const parsedRate = Number(rawUsdInput);
      if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
        return NextResponse.json(
          { success: false, error: 'Hourly rate must be a positive number.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      // Accept canonical IQD if caller passed IQD (> 1000) or USD (<= 1000)
      if (parsedRate > 1000) {
        nextIqd = Math.round(parsedRate);
        nextUsd = nextIqd / multiplier;
      } else {
        nextUsd = parsedRate;
        nextIqd = Math.round(nextUsd * multiplier);
      }
      updatePayload.hourly_rate = nextUsd;
      updatePayload.hourly_rate_iqd = nextIqd;
      rateChanged = nextIqd !== prevIqd || Math.abs(nextUsd - prevUsd) > 0.0001;
    }

    const rawIsActive =
      typeof body.is_active === 'boolean'
        ? body.is_active
        : typeof body.isActive === 'boolean'
        ? body.isActive
        : undefined;

    if (typeof rawIsActive === 'boolean') {
      updatePayload.is_active = rawIsActive;
    }

    // 3. Perform DB update on academic_rates
    const { data: updatedData, error: updateErr } = await supabaseAdmin
      .from('academic_rates')
      .update(updatePayload)
      .eq('id', targetId)
      .select('*')
      .maybeSingle();

    if (updateErr || !updatedData) {
      return NextResponse.json(
        { success: false, error: updateErr?.message || 'Failed to update rate' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 4. Safe cascade across users.academic_title & cached users.hourly_rate (never touching timesheets / PAID records)
    let updatedUsersCount = 0;
    if (titleChanged || rateChanged) {
      const matchTitles = titleChanged ? [previousTitle, nextTitle] : [nextTitle];
      const syncRes = await syncMatchingUsersRate(
        supabaseAdmin,
        matchTitles,
        nextTitle,
        nextUsd,
        now,
        titleChanged
      );
      if (syncRes.error && titleChanged) {
        return NextResponse.json(
          {
            success: false,
            error: `Rate title updated, but failed to cascade to faculty profiles: ${syncRes.error}`,
          },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
      updatedUsersCount = syncRes.updatedUsersCount;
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

    // 5. Build structured diff & summary for audit_logs
    const cleanPrevUsd = roundUsd(prevUsd);
    const cleanNextUsd = roundUsd(nextUsd);
    const prevIsActive = oldRate.is_active !== false;
    const nextIsActive = updatedRate.is_active !== false;

    const summaryParts: string[] = [];
    const oldValues: Record<string, unknown> = {
      oldTitle: previousTitle,
      title: previousTitle,
      hourly_rate_iqd: prevIqd,
      hourly_rate_usd: cleanPrevUsd,
      is_active: prevIsActive,
    };
    const newValues: Record<string, unknown> = {
      newTitle: nextTitle,
      title: nextTitle,
      hourly_rate_iqd: nextIqd,
      hourly_rate_usd: cleanNextUsd,
      is_active: nextIsActive,
      updated_users_count: updatedUsersCount,
    };

    if (titleChanged) {
      summaryParts.push(
        `Renamed title "${previousTitle}" → "${nextTitle}" (updated ${updatedUsersCount} faculty profile${updatedUsersCount === 1 ? '' : 's'})`
      );
    }
    if (rateChanged) {
      summaryParts.push(
        `Rate: ${prevIqd.toLocaleString()} IQD/hr → ${nextIqd.toLocaleString()} IQD/hr (${nextTitle})`
      );
    }
    if (typeof rawIsActive === 'boolean' && rawIsActive !== prevIsActive) {
      summaryParts.push(`Status: ${rawIsActive ? 'Activated' : 'Deactivated'}`);
    }

    const summary =
      summaryParts.length > 0 ? summaryParts.join(' | ') : `Updated Academic Rate for ${nextTitle}`;

    await logAuditEvent({
      action_type: 'RATE_MODIFIED',
      category: 'FINANCE',
      entity_type: 'academic_rate',
      entity_id: targetId,
      actor_id: session.user.id,
      actor_name: session.user.name,
      actor_email: session.user.email || null,
      actor_role: session.user.role,
      target_label: nextTitle,
      summary,
      old_values: oldValues,
      new_values: newValues,
    });

    return NextResponse.json(
      { success: true, rate: updatedRate, updatedUsersCount },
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

export async function PUT(req: NextRequest) {
  return handleUpdateRate(req);
}

export async function PATCH(req: NextRequest) {
  return handleUpdateRate(req);
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageRates = hasEffectivePermission(session, 'can_manage_rates');

    if (!canManageRates) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only authorized administrators or users with Academic Rates permission can modify academic rates.',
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

