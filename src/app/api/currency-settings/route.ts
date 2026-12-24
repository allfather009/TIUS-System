import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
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
    const canView =
      hasEffectivePermission(session, 'can_view_currency_settings') ||
      hasEffectivePermission(session, 'can_manage_currency');

    if (!canView) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Currency Settings access permission (can_view_currency_settings) is required.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from('system_settings')
      .select('base_currency, exchange_rate, iqd_cash_rounding_step')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          base_currency: (data?.base_currency === 'USD' ? 'USD' : 'IQD') as 'USD' | 'IQD',
          exchange_rate: Number(data?.exchange_rate || 150000),
          iqd_cash_rounding_step: Number(data?.iqd_cash_rounding_step || 250),
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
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
    if (!hasEffectivePermission(session, 'can_manage_currency')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Manage Currency & Rates permission (can_manage_currency) is required.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: expected a JSON object.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Record<string, unknown>;
    const updatePayload: Record<string, unknown> = {};

    if (body.base_currency !== undefined) {
      if (body.base_currency !== 'USD' && body.base_currency !== 'IQD') {
        return NextResponse.json(
          { success: false, error: "Invalid base_currency: must be 'USD' or 'IQD'." },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.base_currency = body.base_currency;
    }

    if (body.exchange_rate !== undefined) {
      const rateNum =
        typeof body.exchange_rate === 'boolean' || body.exchange_rate === null || body.exchange_rate === ''
          ? NaN
          : Number(body.exchange_rate);
      if (!Number.isFinite(rateNum) || rateNum <= 0) {
        return NextResponse.json(
          { success: false, error: 'Invalid exchange_rate: must be a positive finite number.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.exchange_rate = rateNum;
    }

    if (body.iqd_cash_rounding_step !== undefined) {
      const stepNum =
        typeof body.iqd_cash_rounding_step === 'boolean' ||
        body.iqd_cash_rounding_step === null ||
        body.iqd_cash_rounding_step === ''
          ? NaN
          : Number(body.iqd_cash_rounding_step);
      if (!Number.isFinite(stepNum) || stepNum <= 0) {
        return NextResponse.json(
          { success: false, error: 'Invalid iqd_cash_rounding_step: must be a positive finite number.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.iqd_cash_rounding_step = Math.round(stepNum);
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { success: false, error: 'No currency setting fields provided.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data: oldSettings } = await admin
      .from('system_settings')
      .select('base_currency, exchange_rate, iqd_cash_rounding_step')
      .eq('id', 1)
      .maybeSingle();

    const { data, error } = await admin
      .from('system_settings')
      .update(updatePayload)
      .eq('id', 1)
      .select('base_currency, exchange_rate, iqd_cash_rounding_step')
      .single();

    if (error || !data) {
      return NextResponse.json(
        { success: false, error: error?.message || 'Failed to update currency settings.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const isRateChange =
      updatePayload.exchange_rate !== undefined &&
      Number(oldSettings?.exchange_rate) !== Number(updatePayload.exchange_rate);
    const isCurrencyChange =
      updatePayload.base_currency !== undefined &&
      oldSettings?.base_currency !== updatePayload.base_currency;
    const isStepChange =
      updatePayload.iqd_cash_rounding_step !== undefined &&
      Number(oldSettings?.iqd_cash_rounding_step ?? 250) !==
        Number(updatePayload.iqd_cash_rounding_step);

    if (isRateChange || isCurrencyChange || isStepChange) {
      const parts: string[] = [];
      if (isRateChange) {
        parts.push(
          `Exchange Rate: ${Number(oldSettings?.exchange_rate || 0).toLocaleString()} → ${Number(data.exchange_rate).toLocaleString()} IQD/$100 USD`
        );
      }
      if (isCurrencyChange) {
        parts.push(`Currency: ${oldSettings?.base_currency} → ${data.base_currency}`);
      }
      if (isStepChange) {
        parts.push(
          `IQD Cash Rounding Step: ${Number(oldSettings?.iqd_cash_rounding_step ?? 250)} → ${Number(data.iqd_cash_rounding_step)} IQD`
        );
      }

      await logAuditEvent({
        action_type: 'RATE_MODIFIED',
        category: 'FINANCE',
        entity_type: 'system_setting',
        entity_id: '1',
        actor_id: session.user.id,
        actor_name: session.user.name || 'System Administrator',
        actor_email: session.user.email || null,
        actor_role: session.user.roles.join(' + ') || session.user.role,
        target_label: 'University Base Currency Exchange',
        summary: parts.join(' | '),
        old_values: {
          exchange_rate: oldSettings?.exchange_rate,
          base_currency: oldSettings?.base_currency,
          iqd_cash_rounding_step: oldSettings?.iqd_cash_rounding_step,
        },
        new_values: {
          exchange_rate: data.exchange_rate,
          base_currency: data.base_currency,
          iqd_cash_rounding_step: data.iqd_cash_rounding_step,
        },
      });
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          base_currency: (data.base_currency === 'USD' ? 'USD' : 'IQD') as 'USD' | 'IQD',
          exchange_rate: Number(data.exchange_rate || 150000),
          iqd_cash_rounding_step: Number(data.iqd_cash_rounding_step || 250),
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
