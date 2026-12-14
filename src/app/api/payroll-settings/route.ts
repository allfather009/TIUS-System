import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { PayrollSettings, UserRole } from '@/types/database';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { ensureActiveCycleAndExpirePending } from '@/lib/services/serverBillingCycleService';
import { getEffectiveRoles, hasAnyRole } from '@/lib/utils/roles';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

const LOCK_MANAGER_ROLES: readonly UserRole[] = [
  'ACCOUNTANT',
  'COORDINATOR',
  'SUPER_ADMIN',
  'IT_ADMIN',
];

interface ResolvedCaller {
  hasExplicitSession: boolean;
  id: string | null;
  role: string | null;
  roles: string[];
  name: string | null;
  email: string | null;
  custom_permissions: Record<string, boolean> | null;
  isSimulated: boolean;
  hasMalformedCookie: boolean;
  realSessionId: string | null;
}

function readCookieValue(cookieHeader: string, key: string): string | null {
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${key}=([^;]+)`));
  return match ? match[1] : null;
}

function safeDecodeCookieValue(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseJsonCookie(raw: string): Record<string, unknown> | null {
  const candidates: string[] = [raw];
  const decoded = safeDecodeCookieValue(raw);
  if (decoded !== null && decoded !== raw) {
    candidates.push(decoded);
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function extractRolesFromCookie(parsed: Record<string, unknown>): string[] {
  if (Array.isArray(parsed.roles)) {
    return parsed.roles.filter((r): r is string => typeof r === 'string' && r.trim().length > 0);
  }
  if (typeof parsed.role === 'string' && parsed.role.trim().length > 0) {
    return [parsed.role];
  }
  return [];
}

function resolveCaller(req: Request): ResolvedCaller {
  const cookieHeader = req.headers.get('cookie') || '';

  const sessionRaw = readCookieValue(cookieHeader, 'tius_session');
  const parsedSession = sessionRaw !== null ? parseJsonCookie(sessionRaw) : null;
  const rawSessionId = parsedSession?.id;
  const realSessionId =
    typeof rawSessionId === 'string' && rawSessionId.trim().length > 0
      ? rawSessionId.trim()
      : null;
  const hasMalformedSessionCookie = sessionRaw !== null && (!parsedSession || !realSessionId);

  const simUserRaw = readCookieValue(cookieHeader, 'tius_simulated_user');
  if (simUserRaw !== null) {
    const parsedSim = parseJsonCookie(simUserRaw);
    if (!parsedSim) {
      return {
        hasExplicitSession: false,
        id: null,
        role: null,
        roles: [],
        name: null,
        email: null,
        custom_permissions: null,
        isSimulated: true,
        hasMalformedCookie: true,
        realSessionId,
      };
    }

    const rawSimId = parsedSim.id;
    const simUserId =
      typeof rawSimId === 'string' && rawSimId.trim().length > 0 ? rawSimId.trim() : null;

    return {
      hasExplicitSession: true,
      id: simUserId || realSessionId,
      role: typeof parsedSim.role === 'string' ? parsedSim.role : null,
      roles: extractRolesFromCookie(parsedSim),
      name: typeof parsedSim.name === 'string' ? parsedSim.name : null,
      email: typeof parsedSim.email === 'string' ? parsedSim.email : null,
      custom_permissions:
        parsedSim.custom_permissions &&
        typeof parsedSim.custom_permissions === 'object' &&
        !Array.isArray(parsedSim.custom_permissions)
          ? (parsedSim.custom_permissions as Record<string, boolean>)
          : null,
      isSimulated: true,
      hasMalformedCookie: hasMalformedSessionCookie,
      realSessionId,
    };
  }

  const simRoleRaw = readCookieValue(cookieHeader, 'simulated_role');
  const simUserIdRaw = readCookieValue(cookieHeader, 'simulated_user_id');
  if (simRoleRaw !== null || simUserIdRaw !== null) {
    const decodedRole = simRoleRaw !== null ? safeDecodeCookieValue(simRoleRaw) : null;
    const decodedId = simUserIdRaw !== null ? safeDecodeCookieValue(simUserIdRaw) : null;
    const malformed =
      (simRoleRaw !== null && decodedRole === null) ||
      (simUserIdRaw !== null && decodedId === null);

    if (malformed) {
      return {
        hasExplicitSession: false,
        id: null,
        role: null,
        roles: [],
        name: null,
        email: null,
        custom_permissions: null,
        isSimulated: true,
        hasMalformedCookie: true,
        realSessionId,
      };
    }

    const trimmedId = decodedId && decodedId.trim().length > 0 ? decodedId.trim() : null;

    return {
      hasExplicitSession: true,
      id: trimmedId || realSessionId || null,
      role: decodedRole,
      roles: decodedRole ? [decodedRole] : [],
      name: null,
      email: null,
      custom_permissions: null,
      isSimulated: true,
      hasMalformedCookie: hasMalformedSessionCookie,
      realSessionId,
    };
  }

  if (sessionRaw !== null) {
    if (!parsedSession || !realSessionId) {
      return {
        hasExplicitSession: false,
        id: null,
        role: null,
        roles: [],
        name: null,
        email: null,
        custom_permissions: null,
        isSimulated: false,
        hasMalformedCookie: true,
        realSessionId: null,
      };
    }

    return {
      hasExplicitSession: true,
      id: realSessionId,
      role: typeof parsedSession.role === 'string' ? parsedSession.role : null,
      roles: extractRolesFromCookie(parsedSession),
      name: typeof parsedSession.name === 'string' ? parsedSession.name : null,
      email: typeof parsedSession.email === 'string' ? parsedSession.email : null,
      custom_permissions:
        parsedSession.custom_permissions &&
        typeof parsedSession.custom_permissions === 'object' &&
        !Array.isArray(parsedSession.custom_permissions)
          ? (parsedSession.custom_permissions as Record<string, boolean>)
          : null,
      isSimulated: Boolean(parsedSession.isSimulation),
      hasMalformedCookie: false,
      realSessionId,
    };
  }

  return {
    hasExplicitSession: false,
    id: null,
    role: null,
    roles: [],
    name: null,
    email: null,
    custom_permissions: null,
    isSimulated: false,
    hasMalformedCookie: false,
    realSessionId: null,
  };
}

export async function GET() {
  try {
    const admin = createAdminClient();
    const synced = await ensureActiveCycleAndExpirePending(admin);

    return NextResponse.json(
      {
        success: true,
        data: {
          ...synced.settings,
          auto_lock: true,
          active_cycle: synced.activeCycleRow,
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

export async function POST(req: Request) {
  try {
    const caller = resolveCaller(req);
    if (!caller.hasExplicitSession || caller.hasMalformedCookie) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    if (caller.isSimulated && !caller.realSessionId) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Partial<PayrollSettings>;
    if (body.is_locked !== undefined && typeof body.is_locked !== 'boolean') {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: is_locked must be a boolean' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();

    if (!caller.id) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only authorized Finance Officers or System Administrators can lock or unlock the active billing cycle.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Strictly verify the real tius_session belongs to an active SUPER_ADMIN for all simulated requests
    if (caller.isSimulated) {
      if (!caller.realSessionId) {
        return NextResponse.json(
          { success: false, error: 'Authentication required' },
          { status: 401, headers: NO_CACHE_HEADERS }
        );
      }

      const { data: realUserRow, error: realUserErr } = await admin
        .from('users')
        .select('id, role, roles, is_active')
        .eq('id', caller.realSessionId)
        .maybeSingle();

      const realRoles = realUserRow
        ? getEffectiveRoles({
            role: realUserRow.role as UserRole,
            roles: Array.isArray(realUserRow.roles) ? (realUserRow.roles as UserRole[]) : [],
          })
        : [];
      if (realUserErr || !realUserRow || realUserRow.is_active === false || !realRoles.includes('SUPER_ADMIN')) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Only active Super Administrators can perform simulated role requests.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const { data: userRow, error: userErr } = await admin
      .from('users')
      .select('id, name, email, role, roles, custom_permissions, is_active')
      .eq('id', caller.id)
      .maybeSingle();

    if (userErr || !userRow || userRow.is_active === false) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only authorized Finance Officers or System Administrators can lock or unlock the active billing cycle.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const actorId = String(userRow.id);
    const actorName = String(userRow.name || caller.name || 'System Administrator');
    const actorEmail = (userRow.email as string | null) || caller.email || null;

    let effectiveRoles: UserRole[];
    let customPerms: Record<string, boolean> | null = null;

    if (caller.isSimulated) {
      const simPrimaryRole = (caller.role || caller.roles[0] || null) as UserRole | null;
      effectiveRoles = getEffectiveRoles({
        role: simPrimaryRole,
        roles: caller.roles as UserRole[],
      });

      const dbUserRoles = Array.isArray(userRow.roles) ? (userRow.roles as string[]) : [];
      const simMatchesDbUser =
        Boolean(simPrimaryRole) &&
        (simPrimaryRole === userRow.role || dbUserRoles.includes(simPrimaryRole!));

      customPerms = simMatchesDbUser
        ? ((userRow.custom_permissions as Record<string, boolean> | null) ||
            caller.custom_permissions)
        : caller.custom_permissions;
    } else {
      effectiveRoles = getEffectiveRoles({
        role: userRow.role as UserRole,
        roles: Array.isArray(userRow.roles) ? (userRow.roles as UserRole[]) : [],
      });
      customPerms =
        userRow.custom_permissions && typeof userRow.custom_permissions === 'object'
          ? (userRow.custom_permissions as Record<string, boolean>)
          : null;
    }

    const actorRole = effectiveRoles[0] || (userRow.role as string) || 'TEACHER';

    const hasAllowedRole = hasAnyRole(
      { roles: effectiveRoles, role: effectiveRoles[0] },
      LOCK_MANAGER_ROLES
    );
    let hasLockPermission = Boolean(customPerms?.can_lock_cycles);

    if (!hasAllowedRole && !hasLockPermission && effectiveRoles.length > 0) {
      const { data: sysSettings } = await admin
        .from('system_settings')
        .select('role_permissions')
        .limit(1)
        .maybeSingle();

      const rolePerms = sysSettings?.role_permissions as
        | Record<string, Record<string, boolean>>
        | undefined;
      if (rolePerms) {
        hasLockPermission = effectiveRoles.some((r) => Boolean(rolePerms[r]?.can_lock_cycles));
      }
    }

    if (!hasAllowedRole && !hasLockPermission) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only authorized Finance Officers or System Administrators can lock or unlock the active billing cycle.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // 1. Ensure automatic cycle & expiration sync runs before persisting emergency freeze flag
    const synced = await ensureActiveCycleAndExpirePending(admin);
    const prevLocked = synced.settings.is_locked;
    const nextLocked = typeof body.is_locked === 'boolean' ? body.is_locked : prevLocked;
    const nowIso = new Date().toISOString();

    // 2. Persist ONLY is_locked on payroll_settings; ignore client-supplied dates, auto_lock, auto_cycle_day, active_cycle_id
    const { data: updatedRow, error: updateErr } = await admin
      .from('payroll_settings')
      .update({
        is_locked: nextLocked,
        auto_lock: true,
        start_date: synced.activeCycle.startDate,
        end_date: synced.activeCycle.endDate,
        cycle_name: synced.activeCycle.label,
        active_cycle_id: synced.activeCycleRow.id,
        updated_at: nowIso,
      })
      .eq('id', synced.settings.id)
      .select('*')
      .single();

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: updateErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Audit log when lock state actually changes
    if (prevLocked !== nextLocked) {
      const summary = nextLocked
        ? `Payroll Cycle Locked (Global Submission Freeze): ${synced.activeCycle.rangeLabel}`
        : `Payroll Cycle Unlocked for Operations: ${synced.activeCycle.rangeLabel}`;

      try {
        await logAuditEvent({
          action_type: 'CYCLE_LOCK_CHANGED',
          category: 'FINANCE',
          entity_type: 'payroll_cycle',
          entity_id: String(updatedRow.id || synced.settings.id),
          actor_id: actorId,
          actor_name: actorName,
          actor_email: actorEmail,
          actor_role: actorRole,
          target_label: 'University Payroll Cycle',
          summary,
          old_values: { is_locked: prevLocked },
          new_values: { is_locked: nextLocked },
        });
      } catch (auditErr) {
        console.warn('[API /api/payroll-settings] Audit log notice:', auditErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...updatedRow,
          auto_lock: true,
          active_cycle: synced.activeCycleRow,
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
