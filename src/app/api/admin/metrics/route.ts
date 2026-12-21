import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const isAuthorized =
      session.user.roles.some((r) =>
        ['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'ACCOUNTANT'].includes(r)
      ) ||
      hasEffectivePermission(session, 'can_export_payroll') ||
      hasEffectivePermission(session, 'can_manage_roles') ||
      hasEffectivePermission(session, 'can_view_all_departments');

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Insufficient permissions to view institutional metrics.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();

    // 1. Fetch timesheets, users, rates, and settings concurrently in a single Promise.all
    const [
      { data: timesheets, error: tsError },
      { data: users, error: usersError },
      { data: rates, error: ratesError },
      { data: settings, error: settingsError },
    ] = await Promise.all([
      supabaseAdmin.from('timesheets').select('id, teacher_id, hours, status, locked_rate_iqd'),
      supabaseAdmin.from('users').select('id, academic_title, role, hourly_rate'),
      supabaseAdmin.from('academic_rates').select('*'),
      supabaseAdmin.from('system_settings').select('*'),
    ]);

    if (tsError) console.error('[API /api/admin/metrics] Error fetching timesheets:', tsError);
    if (usersError) console.error('[API /api/admin/metrics] Error fetching users:', usersError);
    if (ratesError) console.error('[API /api/admin/metrics] Error fetching rates:', ratesError);
    if (settingsError) console.error('[API /api/admin/metrics] Error fetching settings:', settingsError);

    // 2. Filter in TypeScript to avoid SQL enum/casing mismatch:
    const approvedTimesheets = (timesheets || []).filter((t) => {
      const s = String(t.status || '').toUpperCase();
      return s === 'APPROVED' || s === 'PAID' || s.includes('APPROVED');
    });

    // 3. Map teacher profiles for canonical hourly rate resolution
    const userMap = new Map<
      string,
      { id: string; academic_title?: string | null; role?: string | null; hourly_rate?: number | null }
    >();
    (users || []).forEach((u) => {
      if (u.id) {
        userMap.set(String(u.id), {
          id: String(u.id),
          academic_title: u.academic_title,
          role: u.role,
          hourly_rate: u.hourly_rate,
        });
      }
    });

    // 4. System settings for exchange rate (canonical IQD per $1 USD)
    const settingObj = Array.isArray(settings) ? settings[0] : settings;
    const rawExchangeRate = Number(settingObj?.exchange_rate);
    const baseCurrency = (settingObj?.base_currency || 'IQD') as 'USD' | 'IQD';
    const iqdPerUsd = getIqdPerUsd(isNaN(rawExchangeRate) ? null : rawExchangeRate);

    // 5. Calculate canonical per-claim IQD gross and USD total
    let totalHours = 0;
    let estimatedCostIQD = 0;

    for (const t of approvedTimesheets) {
      const hours = Number(t.hours || 0);
      totalHours += hours;

      const teacher = t.teacher_id ? userMap.get(String(t.teacher_id)) : undefined;
      const claimRateIqd = resolveCanonicalHourlyRateIqd(
        teacher,
        rates || [],
        isNaN(rawExchangeRate) ? null : rawExchangeRate,
        t.locked_rate_iqd
      );
      estimatedCostIQD += Math.round(hours * claimRateIqd);
    }

    const totalCostUSD = iqdPerUsd > 0 ? roundUsd(estimatedCostIQD / iqdPerUsd) : 0;

    console.log('[KPI Metrics Debug]', {
      totalRecords: timesheets?.length,
      approvedRecords: approvedTimesheets.length,
      totalHours,
      estimatedCostIQD,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          totalHours,
          estimatedCostUSD: totalCostUSD,
          estimatedCostIQD,
          exchangeRate: !isNaN(rawExchangeRate) && rawExchangeRate > 0 ? rawExchangeRate : 152000,
          baseCurrency,
          approvedCount: approvedTimesheets.length,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/admin/metrics] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
