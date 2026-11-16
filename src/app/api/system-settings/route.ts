import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  DEFAULT_ROLE_PERMISSIONS,
  ROLE_TITLES,
  getPermissionModuleTitle,
  SYSTEM_PERMISSIONS,
} from '@/lib/services/systemSettingsService';
import { logAuditEvent } from '@/lib/services/serverAuditService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
};

function resolveCaller(req: Request) {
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
      .from('system_settings')
      .select('*')
      .eq('id', 1)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        // Record not found, insert default with role permissions
        const { data: inserted, error: insertError } = await admin
          .from('system_settings')
          .insert({
            id: 1,
            base_currency: 'IQD',
            exchange_rate: 150000,
            finance_can_edit_exchange: true,
            role_permissions: DEFAULT_ROLE_PERMISSIONS,
          })
          .select()
          .single();

        if (insertError) {
          console.error('System settings default insert error:', insertError);
          return NextResponse.json(
            { success: false, error: `Failed to initialize system_settings in Supabase: ${insertError.message}` },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }

        return NextResponse.json(
          {
            success: true,
            data: {
              ...inserted,
              role_permissions: inserted?.role_permissions || DEFAULT_ROLE_PERMISSIONS,
            },
          },
          { headers: NO_CACHE_HEADERS }
        );
      }

      console.error('System settings query error:', error);
      return NextResponse.json(
        { success: false, error: `Database error querying system_settings: ${error.message}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const mergedRolePerms: Record<string, Record<string, boolean>> = {};
    for (const [r, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      mergedRolePerms[r] = { ...perms };
    }
    if (data?.role_permissions && typeof data.role_permissions === 'object') {
      for (const [r, perms] of Object.entries(data.role_permissions)) {
        mergedRolePerms[r] = {
          ...(mergedRolePerms[r] || {}),
          ...(perms as Record<string, boolean>),
        };
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...data,
          role_permissions: mergedRolePerms,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('System settings GET exception:', err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const admin = createAdminClient();
    const caller = resolveCaller(req);

    // Fetch previous settings for diff audit
    const { data: oldSettings } = await admin
      .from('system_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    const updatePayload: Record<string, unknown> = {};
    if (body.base_currency !== undefined) updatePayload.base_currency = body.base_currency;
    if (body.exchange_rate !== undefined) updatePayload.exchange_rate = body.exchange_rate;
    if (body.finance_can_edit_exchange !== undefined) updatePayload.finance_can_edit_exchange = body.finance_can_edit_exchange;
    if (body.coordinator_can_view_currency !== undefined) updatePayload.coordinator_can_view_currency = body.coordinator_can_view_currency;
    if (body.acting_dean_coverage_enabled !== undefined) updatePayload.acting_dean_coverage_enabled = body.acting_dean_coverage_enabled;
    if (body.acting_dean_covered_faculty_ids !== undefined) updatePayload.acting_dean_covered_faculty_ids = body.acting_dean_covered_faculty_ids;
    if (body.iqd_cash_rounding_step !== undefined) updatePayload.iqd_cash_rounding_step = body.iqd_cash_rounding_step;
    if (body.role_permissions !== undefined) updatePayload.role_permissions = body.role_permissions;

    const { data, error } = await admin
      .from('system_settings')
      .update(updatePayload)
      .eq('id', 1)
      .select()
      .single();

    if (error) {
      console.error('System settings update error:', error);
      return NextResponse.json(
        {
          success: false,
          error: `Failed to update system_settings in Supabase: ${error.message} (Code: ${error.code})`,
        },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 1. Audit Currency / Exchange Rate Settings ONLY when they actually change
    try {
      const isRateChange =
        body.exchange_rate !== undefined && oldSettings?.exchange_rate !== body.exchange_rate;
      const isCurrencyChange =
        body.base_currency !== undefined && oldSettings?.base_currency !== body.base_currency;

      if (isRateChange || isCurrencyChange) {
        let summary = '';
        if (isRateChange && isCurrencyChange) {
          summary = `Exchange Rate: ${Number(oldSettings?.exchange_rate || 0).toLocaleString()} → ${Number(body.exchange_rate).toLocaleString()} IQD/$1.00 USD | Currency: ${oldSettings?.base_currency} → ${body.base_currency}`;
        } else if (isRateChange) {
          summary = `Exchange Rate: ${Number(oldSettings?.exchange_rate || 0).toLocaleString()} → ${Number(body.exchange_rate).toLocaleString()} IQD/$1.00 USD`;
        } else {
          summary = `Base Currency: ${oldSettings?.base_currency} → ${body.base_currency}`;
        }

        await logAuditEvent({
          action_type: 'RATE_MODIFIED',
          category: 'FINANCE',
          entity_type: 'system_setting',
          entity_id: '1',
          actor_id: caller.id,
          actor_name: caller.name,
          actor_email: caller.email,
          actor_role: caller.role,
          target_label: 'University Base Currency Exchange',
          summary,
          old_values: {
            exchange_rate: oldSettings?.exchange_rate,
            base_currency: oldSettings?.base_currency,
          },
          new_values: {
            exchange_rate: data.exchange_rate,
            base_currency: data.base_currency,
          },
        });
      }
    } catch (auditErr) {
      console.warn('[API /api/system-settings] Currency audit notice:', auditErr);
    }

    // 2. Audit Role-Level Permissions separately with exact changed keys
    try {
      if (body.role_permissions && typeof body.role_permissions === 'object') {
        const oldRolePerms = (oldSettings?.role_permissions || DEFAULT_ROLE_PERMISSIONS) as Record<string, Record<string, boolean>>;
        const newRolePerms = body.role_permissions as Record<string, Record<string, boolean>>;

        // If body.role was specified, focus on that role; otherwise inspect all roles
        const rolesToCheck = body.role
          ? [body.role]
          : Array.from(new Set([...Object.keys(oldRolePerms), ...Object.keys(newRolePerms)]));

        for (const roleKey of rolesToCheck) {
          const oldMap = (oldRolePerms[roleKey] || (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[roleKey] || {}) as Record<string, boolean>;
          const newMap = (newRolePerms[roleKey] || {}) as Record<string, boolean>;

          const roleTitle = ROLE_TITLES[roleKey] || roleKey;
          const oldValues: Record<string, boolean> = {};
          const newValues: Record<string, boolean> = {};
          const changePhrases: string[] = [];

          const allPermKeys = Array.from(
            new Set([
              ...SYSTEM_PERMISSIONS.map((p) => p.key),
              ...Object.keys(oldMap),
              ...Object.keys(newMap),
            ])
          );

          for (const pKey of allPermKeys) {
            const oldVal = !!oldMap[pKey];
            const newVal = !!newMap[pKey];
            if (oldVal !== newVal) {
              const moduleTitle = getPermissionModuleTitle(pKey);
              oldValues[moduleTitle] = oldVal;
              newValues[moduleTitle] = newVal;
              changePhrases.push(`${newVal ? 'Enabled' : 'Disabled'} ${moduleTitle}`);
            }
          }

          if (changePhrases.length > 0) {
            const summary = `${roleTitle}: ${changePhrases.join('; ')}`;
            await logAuditEvent({
              action_type: 'PERMISSIONS_UPDATED',
              category: 'GOVERNANCE',
              entity_type: 'role_permissions',
              entity_id: roleKey,
              actor_id: caller.id,
              actor_name: caller.name,
              actor_email: caller.email,
              actor_role: caller.role,
              target_label: `Role Permissions: ${roleTitle}`,
              summary,
              old_values: oldValues,
              new_values: newValues,
            });
          }
        }
      }
    } catch (auditErr) {
      console.warn('[API /api/system-settings] Role permissions audit notice:', auditErr);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...data,
          role_permissions: data?.role_permissions || body.role_permissions || DEFAULT_ROLE_PERMISSIONS,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('System settings POST exception:', err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
