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
import { VALID_ROLES } from '@/types/database';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isPlainBooleanRecord(val: unknown): val is Record<string, boolean> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  return Object.values(val).every((v) => typeof v === 'boolean');
}

export async function GET(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const isAllowed =
      session.user.roles.includes('SUPER_ADMIN') ||
      hasEffectivePermission(session, 'can_manage_settings');

    if (!isAllowed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Super Administrators or users explicitly granted System Settings permission can view or manage role and user permission overrides.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q') || '';
    const type = searchParams.get('type') || '';
    const overridesOnly = searchParams.get('overridesOnly') === 'true';
    const admin = createAdminClient();

    // 1. If requesting role permissions specifically
    if (type === 'roles') {
      const { data: settingsData, error: settingsError } = await admin
        .from('system_settings')
        .select('role_permissions')
        .eq('id', 1)
        .maybeSingle();

      if (settingsError) {
        console.error('Failed to query role_permissions:', settingsError);
        return NextResponse.json(
          { success: false, error: `Failed to fetch role permissions from database: ${settingsError.message}` },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const rolePerms =
        settingsData?.role_permissions && Object.keys(settingsData.role_permissions).length > 0
          ? settingsData.role_permissions
          : DEFAULT_ROLE_PERMISSIONS;

      return NextResponse.json(
        { success: true, role_permissions: rolePerms },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 1b. If requesting all users who currently have active custom_permissions overrides (no 20-row limit)
    if (overridesOnly) {
      const [usersRes, settingsRes] = await Promise.all([
        admin
          .from('users')
          .select('id, name, email, role, academic_title, custom_permissions')
          .not('custom_permissions', 'is', null)
          .order('name'),
        admin
          .from('system_settings')
          .select('role_permissions')
          .eq('id', 1)
          .maybeSingle(),
      ]);

      if (usersRes.error) {
        console.error('Failed to query overridden users:', usersRes.error);
        return NextResponse.json(
          { success: false, error: `Failed to query overridden users from database: ${usersRes.error.message}` },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const overriddenUsers = (usersRes.data || []).filter((u) => {
        const cp = u.custom_permissions;
        return Boolean(cp && typeof cp === 'object' && !Array.isArray(cp) && Object.keys(cp).length > 0);
      });

      const rolePerms =
        settingsRes.data?.role_permissions && Object.keys(settingsRes.data.role_permissions).length > 0
          ? settingsRes.data.role_permissions
          : DEFAULT_ROLE_PERMISSIONS;

      return NextResponse.json(
        {
          success: true,
          data: overriddenUsers,
          role_permissions: rolePerms,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 2. Fetch user directory with custom permissions
    let builder = admin
      .from('users')
      .select('id, name, email, role, academic_title, custom_permissions')
      .order('name');

    if (query.trim()) {
      builder = builder.or(`name.ilike.%${query}%,email.ilike.%${query}%`);
    }

    const { data, error } = await builder.limit(20);

    if (error) {
      console.error('Failed to query users directory:', error);
      return NextResponse.json(
        { success: false, error: `Failed to query users from database: ${error.message}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: settingsData } = await admin
      .from('system_settings')
      .select('role_permissions')
      .eq('id', 1)
      .maybeSingle();

    const rolePerms =
      settingsData?.role_permissions && Object.keys(settingsData.role_permissions).length > 0
        ? settingsData.role_permissions
        : DEFAULT_ROLE_PERMISSIONS;

    return NextResponse.json(
      {
        success: true,
        data: data || [],
        role_permissions: rolePerms,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('User permissions GET exception:', err);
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

    const isAllowed =
      session.user.roles.includes('SUPER_ADMIN') ||
      hasEffectivePermission(session, 'can_manage_settings');

    if (!isAllowed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Super Administrators or users explicitly granted System Settings permission can modify role permissions or user overrides.',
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
    const admin = createAdminClient();
    const actorId = session.user.id;
    const actorName = session.user.name || 'System Administrator';
    const actorEmail = session.user.email || null;
    const actorRole = session.user.roles.join(' + ') || session.user.role;

    // Case 1: Update Role Permissions (Entire Role)
    if (body.role !== undefined && body.role_permissions !== undefined) {
      const roleKey = typeof body.role === 'string' ? body.role.trim() : '';
      if (!roleKey || !VALID_ROLES.has(roleKey)) {
        return NextResponse.json(
          { success: false, error: 'Invalid role specified.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      if (roleKey === 'SUPER_ADMIN') {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Super Administrator baseline permissions cannot be modified or restricted.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (!isPlainBooleanRecord(body.role_permissions)) {
        return NextResponse.json(
          { success: false, error: 'Invalid role_permissions: must be a boolean map.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const { data: currentSettings, error: fetchError } = await admin
        .from('system_settings')
        .select('role_permissions')
        .eq('id', 1)
        .maybeSingle();

      if (fetchError) {
        console.error('Failed to fetch existing role_permissions:', fetchError);
        return NextResponse.json(
          { success: false, error: `Failed to fetch existing role permissions: ${fetchError.message}` },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const existingRolePerms = (currentSettings?.role_permissions ||
        DEFAULT_ROLE_PERMISSIONS) as Record<string, Record<string, boolean>>;
      const oldRoleMap = (existingRolePerms[roleKey] ||
        (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[roleKey] ||
        {}) as Record<string, boolean>;
      const newRoleMap = body.role_permissions;

      const updatedRolePerms: Record<string, Record<string, boolean>> = {
        ...existingRolePerms,
        [roleKey]: {
          ...oldRoleMap,
          ...newRoleMap,
        },
      };

      const { data, error } = await admin
        .from('system_settings')
        .update({ role_permissions: updatedRolePerms })
        .eq('id', 1)
        .select()
        .single();

      if (error) {
        console.error('Failed to update role_permissions in database:', error);
        return NextResponse.json(
          {
            success: false,
            error: `Failed to save role_permissions to Supabase: ${error.message} (Code: ${error.code})`,
          },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      // Record Audit Event for role permissions change
      try {
        const roleTitle = ROLE_TITLES[roleKey] || roleKey;
        const oldValues: Record<string, boolean> = {};
        const newValues: Record<string, boolean> = {};
        const changePhrases: string[] = [];

        const allPermKeys = Array.from(
          new Set([
            ...SYSTEM_PERMISSIONS.map((p) => p.key),
            ...Object.keys(oldRoleMap),
            ...Object.keys(newRoleMap),
          ])
        );

        for (const pKey of allPermKeys) {
          const oldVal = !!oldRoleMap[pKey];
          const newVal = !!updatedRolePerms[roleKey][pKey];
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
      } catch (auditErr) {
        console.warn('[API /api/user-permissions] Role permissions audit notice:', auditErr);
      }

      return NextResponse.json(
        { success: true, role_permissions: data?.role_permissions || updatedRolePerms },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Case 2: Update User-Level Permission Overrides (Individual User)
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'userId or role is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const customPermissions =
      body.custom_permissions === undefined ? {} : body.custom_permissions;

    if (!isPlainBooleanRecord(customPermissions)) {
      return NextResponse.json(
        { success: false, error: 'Invalid custom_permissions: must be a boolean map.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Fetch previous user permissions for audit diff & verify existence
    const { data: oldUser, error: oldUserErr } = await admin
      .from('users')
      .select('id, name, email, role, roles, custom_permissions')
      .eq('id', userId)
      .maybeSingle();

    if (oldUserErr || !oldUser) {
      return NextResponse.json(
        { success: false, error: 'Target user not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const targetIsSuperAdmin =
      oldUser.role === 'SUPER_ADMIN' ||
      (Array.isArray(oldUser.roles) && oldUser.roles.includes('SUPER_ADMIN'));

    if (targetIsSuperAdmin) {
      if (!session.user.roles.includes('SUPER_ADMIN')) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Only a Super Administrator can modify permissions for a Super Administrator account.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (
        customPermissions.can_manage_settings === false ||
        customPermissions.can_manage_roles === false
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Critical administrative permissions (can_manage_settings, can_manage_roles) cannot be revoked from a Super Administrator.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const { data, error } = await admin
      .from('users')
      .update({ custom_permissions: customPermissions })
      .eq('id', userId)
      .select('id, name, email, role, custom_permissions')
      .single();

    if (error) {
      console.error('Failed to update user custom_permissions:', error);
      return NextResponse.json(
        { success: false, error: `Failed to update user permissions in database: ${error.message}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // Record Audit Event for user-level override
    try {
      const oldCustom = (oldUser.custom_permissions || {}) as Record<string, boolean>;
      const newCustom = customPermissions;
      const allKeys = Array.from(new Set([...Object.keys(oldCustom), ...Object.keys(newCustom)]));

      const oldValues: Record<string, boolean> = {};
      const newValues: Record<string, boolean> = {};
      const changePhrases: string[] = [];

      for (const k of allKeys) {
        const oldVal = oldCustom[k];
        const newVal = newCustom[k];
        if (oldVal !== newVal) {
          const moduleTitle = getPermissionModuleTitle(k);
          if (oldVal !== undefined) oldValues[moduleTitle] = oldVal;
          if (newVal !== undefined) newValues[moduleTitle] = newVal;
          changePhrases.push(
            newVal === undefined
              ? `Inherited ${moduleTitle}`
              : `${newVal ? 'Enabled' : 'Disabled'} ${moduleTitle}`
          );
        }
      }

      if (changePhrases.length > 0) {
        const userName = data?.name || oldUser.name || 'User';
        const summary = `Permission Override: ${userName} — ${changePhrases.join('; ')}`;
        await logAuditEvent({
          action_type: 'USER_OVERRIDE_UPDATED',
          category: 'GOVERNANCE',
          entity_type: 'user',
          entity_id: userId,
          actor_id: actorId,
          actor_name: actorName,
          actor_email: actorEmail,
          actor_role: actorRole,
          target_label: `Permission Override: ${userName}`,
          summary,
          old_values: oldValues,
          new_values: newValues,
        });
      }
    } catch (auditErr) {
      console.warn('[API /api/user-permissions] User override audit notice:', auditErr);
    }

    return NextResponse.json(
      { success: true, data },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('User permissions POST exception:', err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
