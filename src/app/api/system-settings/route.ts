import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  DEFAULT_ROLE_PERMISSIONS,
  ROLE_TITLES,
  getPermissionModuleTitle,
  SYSTEM_PERMISSIONS,
} from '@/lib/services/systemSettingsService';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function mergeRolePermissionsWithDefaults(
  rawRolePerms: unknown
): Record<string, Record<string, boolean>> {
  const merged: Record<string, Record<string, boolean>> = {};
  for (const [r, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    merged[r] = { ...perms };
  }
  if (rawRolePerms && typeof rawRolePerms === 'object' && !Array.isArray(rawRolePerms)) {
    for (const [r, perms] of Object.entries(rawRolePerms as Record<string, unknown>)) {
      if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
        merged[r] = {
          ...(merged[r] || {}),
          ...(perms as Record<string, boolean>),
        };
      }
    }
  }
  return merged;
}

const CURRENCY_KEYS = new Set([
  'exchange_rate',
  'base_currency',
  'iqd_cash_rounding_step',
]);

function isGovernanceKey(key: string): boolean {
  if (key === 'role_permissions') return true;
  if (key.startsWith('acting_dean_')) return true;
  if (key.includes('_can_')) return true;
  return false;
}

function normalizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string').map((s) => s.trim()).filter(Boolean);
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((v, idx) => v === sortedB[idx]);
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from('system_settings')
      .select('*')
      .eq('id', 1)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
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
              role_permissions: mergeRolePermissionsWithDefaults(inserted?.role_permissions),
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

    return NextResponse.json(
      {
        success: true,
        data: {
          ...data,
          role_permissions: mergeRolePermissionsWithDefaults(data?.role_permissions),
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
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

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
    const bodyKeys = Object.keys(body).filter((k) => body[k] !== undefined);

    const hasGovernanceKeys = bodyKeys.some((k) => isGovernanceKey(k));
    const hasCurrencyKeys = bodyKeys.some((k) => CURRENCY_KEYS.has(k));

    const canManageSettings = hasEffectivePermission(session, 'can_manage_settings');
    const canManageCurrency = hasEffectivePermission(session, 'can_manage_currency');

    // Enforce governance RBAC first so mixed governance + currency payloads without can_manage_settings are strictly rejected with 403
    if (hasGovernanceKeys && !canManageSettings) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Super Administrators or users explicitly granted System Settings permission can modify governance settings or role permissions.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    if (hasCurrencyKeys && !canManageCurrency) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Super Administrators or users granted Currency Management permission (can_manage_currency) can modify currency settings.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    if (!hasGovernanceKeys && !hasCurrencyKeys) {
      if (!canManageCurrency && !canManageSettings) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Insufficient permissions to modify system settings.' },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
      return NextResponse.json(
        { success: false, error: 'No valid system setting fields provided.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Validate field values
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

    if (body.finance_can_edit_exchange !== undefined) {
      if (typeof body.finance_can_edit_exchange !== 'boolean') {
        return NextResponse.json(
          { success: false, error: 'Invalid finance_can_edit_exchange: must be a boolean.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.finance_can_edit_exchange = body.finance_can_edit_exchange;
    }

    if (body.coordinator_can_view_currency !== undefined) {
      if (typeof body.coordinator_can_view_currency !== 'boolean') {
        return NextResponse.json(
          { success: false, error: 'Invalid coordinator_can_view_currency: must be a boolean.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.coordinator_can_view_currency = body.coordinator_can_view_currency;
    }

    if (body.acting_dean_coverage_enabled !== undefined) {
      if (typeof body.acting_dean_coverage_enabled !== 'boolean') {
        return NextResponse.json(
          { success: false, error: 'Invalid acting_dean_coverage_enabled: must be a boolean.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.acting_dean_coverage_enabled = body.acting_dean_coverage_enabled;
    }

    if (body.acting_dean_covered_faculty_ids !== undefined) {
      if (
        !Array.isArray(body.acting_dean_covered_faculty_ids) ||
        !body.acting_dean_covered_faculty_ids.every((id) => typeof id === 'string')
      ) {
        return NextResponse.json(
          { success: false, error: 'Invalid acting_dean_covered_faculty_ids: must be an array of faculty IDs.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatePayload.acting_dean_covered_faculty_ids = normalizeStringArray(
        body.acting_dean_covered_faculty_ids
      );
    }

    if (body.role_permissions !== undefined) {
      if (
        !body.role_permissions ||
        typeof body.role_permissions !== 'object' ||
        Array.isArray(body.role_permissions)
      ) {
        return NextResponse.json(
          { success: false, error: 'Invalid role_permissions: must be an object.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      if (typeof body.role === 'string' && body.role.trim() === 'SUPER_ADMIN') {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Super Administrator permissions cannot be modified or stripped.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      const incomingRolePerms = body.role_permissions as Record<string, unknown>;
      if ('SUPER_ADMIN' in incomingRolePerms) {
        const saVal = incomingRolePerms.SUPER_ADMIN;
        if (!saVal || typeof saVal !== 'object' || Array.isArray(saVal)) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: Super Administrator permissions cannot be stripped.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
        const saRecord = saVal as Record<string, unknown>;
        const hasStrippedKey = Object.keys(DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN).some(
          (k) => saRecord[k] === false || !(k in saRecord)
        );
        if (hasStrippedKey) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: Super Administrator permissions cannot be revoked or stripped.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }

      updatePayload.role_permissions = {
        ...incomingRolePerms,
        SUPER_ADMIN: { ...DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN },
      };
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { success: false, error: 'No recognized system setting fields provided.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const actorId = session.user.id;
    const actorName = session.user.name || 'System Administrator';
    const actorEmail = session.user.email || null;
    const actorRole = session.user.roles.join(' + ') || session.user.role;

    // Fetch previous settings for diff audit
    const { data: oldSettings } = await admin
      .from('system_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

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

    // 1. Audit Currency / Exchange Rate Settings when they change
    try {
      const isRateChange =
        updatePayload.exchange_rate !== undefined &&
        Number(oldSettings?.exchange_rate) !== Number(updatePayload.exchange_rate);
      const isCurrencyChange =
        updatePayload.base_currency !== undefined &&
        oldSettings?.base_currency !== updatePayload.base_currency;

      if (isRateChange || isCurrencyChange) {
        let summary = '';
        if (isRateChange && isCurrencyChange) {
          summary = `Exchange Rate: ${Number(oldSettings?.exchange_rate || 0).toLocaleString()} → ${Number(updatePayload.exchange_rate).toLocaleString()} IQD/$100 USD | Currency: ${oldSettings?.base_currency} → ${updatePayload.base_currency}`;
        } else if (isRateChange) {
          summary = `Exchange Rate: ${Number(oldSettings?.exchange_rate || 0).toLocaleString()} → ${Number(updatePayload.exchange_rate).toLocaleString()} IQD/$100 USD`;
        } else {
          summary = `Base Currency: ${oldSettings?.base_currency} → ${updatePayload.base_currency}`;
        }

        await logAuditEvent({
          action_type: 'RATE_MODIFIED',
          category: 'FINANCE',
          entity_type: 'system_setting',
          entity_id: '1',
          actor_id: actorId,
          actor_name: actorName,
          actor_email: actorEmail,
          actor_role: actorRole,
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
      if (updatePayload.role_permissions && typeof updatePayload.role_permissions === 'object') {
        const oldRolePerms = (oldSettings?.role_permissions || DEFAULT_ROLE_PERMISSIONS) as Record<
          string,
          Record<string, boolean>
        >;
        const newRolePerms = updatePayload.role_permissions as Record<string, Record<string, boolean>>;

        const requestedRole = typeof body.role === 'string' && body.role.trim() ? body.role.trim() : null;
        const rolesToCheck = requestedRole
          ? [requestedRole]
          : Array.from(new Set([...Object.keys(oldRolePerms), ...Object.keys(newRolePerms)]));

        for (const roleKey of rolesToCheck) {
          const oldMap = (oldRolePerms[roleKey] ||
            (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[roleKey] ||
            {}) as Record<string, boolean>;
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
              actor_id: actorId,
              actor_name: actorName,
              actor_email: actorEmail,
              actor_role: actorRole,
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

    // 3. Audit Governance & Operational Settings changes (acting_dean_coverage_*, iqd_cash_rounding_step, finance_can_edit_exchange, coordinator_can_view_currency)
    try {
      const changedOld: Record<string, unknown> = {};
      const changedNew: Record<string, unknown> = {};
      const phrases: string[] = [];

      if (
        updatePayload.acting_dean_coverage_enabled !== undefined &&
        Boolean(oldSettings?.acting_dean_coverage_enabled) !== Boolean(updatePayload.acting_dean_coverage_enabled)
      ) {
        changedOld.acting_dean_coverage_enabled = Boolean(oldSettings?.acting_dean_coverage_enabled);
        changedNew.acting_dean_coverage_enabled = Boolean(updatePayload.acting_dean_coverage_enabled);
        phrases.push(
          `Acting Dean Coverage: ${changedOld.acting_dean_coverage_enabled ? 'Enabled' : 'Disabled'} → ${changedNew.acting_dean_coverage_enabled ? 'Enabled' : 'Disabled'}`
        );
      }

      if (updatePayload.acting_dean_covered_faculty_ids !== undefined) {
        const oldFacIds = normalizeStringArray(oldSettings?.acting_dean_covered_faculty_ids);
        const newFacIds = normalizeStringArray(updatePayload.acting_dean_covered_faculty_ids);
        if (!arraysEqual(oldFacIds, newFacIds)) {
          changedOld.acting_dean_covered_faculty_ids = oldFacIds;
          changedNew.acting_dean_covered_faculty_ids = newFacIds;
          phrases.push(`Acting Dean Covered Faculties updated (${oldFacIds.length} → ${newFacIds.length})`);
        }
      }

      if (
        updatePayload.iqd_cash_rounding_step !== undefined &&
        Number(oldSettings?.iqd_cash_rounding_step ?? 250) !== Number(updatePayload.iqd_cash_rounding_step)
      ) {
        changedOld.iqd_cash_rounding_step = Number(oldSettings?.iqd_cash_rounding_step ?? 250);
        changedNew.iqd_cash_rounding_step = Number(updatePayload.iqd_cash_rounding_step);
        phrases.push(
          `IQD Cash Rounding Step: ${changedOld.iqd_cash_rounding_step} → ${changedNew.iqd_cash_rounding_step} IQD`
        );
      }

      if (
        updatePayload.finance_can_edit_exchange !== undefined &&
        Boolean(oldSettings?.finance_can_edit_exchange) !== Boolean(updatePayload.finance_can_edit_exchange)
      ) {
        changedOld.finance_can_edit_exchange = Boolean(oldSettings?.finance_can_edit_exchange);
        changedNew.finance_can_edit_exchange = Boolean(updatePayload.finance_can_edit_exchange);
        phrases.push(
          `Finance Edit Exchange: ${changedOld.finance_can_edit_exchange ? 'Enabled' : 'Disabled'} → ${changedNew.finance_can_edit_exchange ? 'Enabled' : 'Disabled'}`
        );
      }

      if (
        updatePayload.coordinator_can_view_currency !== undefined &&
        Boolean(oldSettings?.coordinator_can_view_currency) !== Boolean(updatePayload.coordinator_can_view_currency)
      ) {
        changedOld.coordinator_can_view_currency = Boolean(oldSettings?.coordinator_can_view_currency);
        changedNew.coordinator_can_view_currency = Boolean(updatePayload.coordinator_can_view_currency);
        phrases.push(
          `Coordinator View Currency: ${changedOld.coordinator_can_view_currency ? 'Enabled' : 'Disabled'} → ${changedNew.coordinator_can_view_currency ? 'Enabled' : 'Disabled'}`
        );
      }

      if (phrases.length > 0) {
        const hasGovChange =
          'acting_dean_coverage_enabled' in changedNew ||
          'acting_dean_covered_faculty_ids' in changedNew ||
          'finance_can_edit_exchange' in changedNew ||
          'coordinator_can_view_currency' in changedNew;

        await logAuditEvent({
          action_type: 'SETTINGS_UPDATED',
          category: hasGovChange ? 'GOVERNANCE' : 'FINANCE',
          entity_type: 'system_setting',
          entity_id: '1',
          actor_id: actorId,
          actor_name: actorName,
          actor_email: actorEmail,
          actor_role: actorRole,
          target_label: 'System Governance & Preferences',
          summary: phrases.join(' | '),
          old_values: changedOld,
          new_values: changedNew,
        });
      }
    } catch (auditErr) {
      console.warn('[API /api/system-settings] Settings audit notice:', auditErr);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...data,
          role_permissions: mergeRolePermissionsWithDefaults(data?.role_permissions),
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
