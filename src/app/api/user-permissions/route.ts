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
  Pragma: 'no-cache',
  Expires: '0',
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

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q') || '';
    const type = searchParams.get('type') || '';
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

      const rolePerms = settingsData?.role_permissions && Object.keys(settingsData.role_permissions).length > 0
        ? settingsData.role_permissions
        : DEFAULT_ROLE_PERMISSIONS;

      return NextResponse.json(
        { success: true, role_permissions: rolePerms },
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

    // Also include role_permissions for client convenience
    const { data: settingsData } = await admin
      .from('system_settings')
      .select('role_permissions')
      .eq('id', 1)
      .maybeSingle();

    const rolePerms = settingsData?.role_permissions && Object.keys(settingsData.role_permissions).length > 0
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
    const body = await req.json();
    const admin = createAdminClient();
    const caller = resolveCaller(req);

    // Case 1: Update Role Permissions (Entire Role)
    if (body.role && body.role_permissions) {
      const { role, role_permissions } = body;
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

      const existingRolePerms = (currentSettings?.role_permissions || DEFAULT_ROLE_PERMISSIONS) as Record<string, Record<string, boolean>>;
      const roleKey = String(role);
      const oldRoleMap = (existingRolePerms[roleKey] || (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[roleKey] || {}) as Record<string, boolean>;
      const newRoleMap = (role_permissions || {}) as Record<string, boolean>;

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
          const newVal = !!newRoleMap[pKey];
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
      } catch (auditErr) {
        console.warn('[API /api/user-permissions] Role permissions audit notice:', auditErr);
      }

      return NextResponse.json(
        { success: true, role_permissions: data?.role_permissions || updatedRolePerms },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Case 2: Update User-Level Permission Overrides (Individual User)
    const { userId, custom_permissions } = body;

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'userId or role is required' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Fetch previous user permissions for audit diff
    const { data: oldUser } = await admin
      .from('users')
      .select('id, name, email, role, custom_permissions')
      .eq('id', userId)
      .maybeSingle();

    const { data, error } = await admin
      .from('users')
      .update({ custom_permissions })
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
      const oldCustom = (oldUser?.custom_permissions || {}) as Record<string, boolean>;
      const newCustom = (custom_permissions || {}) as Record<string, boolean>;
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
        const userName = data?.name || oldUser?.name || 'User';
        const summary = `Permission Override: ${userName} — ${changePhrases.join('; ')}`;
        await logAuditEvent({
          action_type: 'USER_OVERRIDE_UPDATED',
          category: 'GOVERNANCE',
          entity_type: 'user',
          entity_id: userId,
          actor_id: caller.id,
          actor_name: caller.name,
          actor_email: caller.email,
          actor_role: caller.role,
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
