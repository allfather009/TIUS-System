import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  DEFAULT_ROLE_PERMISSIONS,
  resolveEffectivePermissionForRoles,
} from '@/lib/services/systemSettingsService';
import {
  getEffectiveRoles,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';
import { UserRole, VALID_ROLES } from '@/types/database';
import {
  decodeSessionCookieJson,
  TIUS_AUTH_COOKIE,
  TIUS_SESSION_COOKIE,
  TIUS_SIM_ROLE_COOKIE,
  TIUS_SIM_USER_COOKIE,
  TIUS_SIM_USER_ID_COOKIE,
  verifyAuthToken,
} from './token';

export const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
} as const;

export interface VerifiedServerSession {
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole; // DB-derived canonical primary role
    roles: UserRole[]; // DB-derived getEffectiveRoles(...)
    academic_title?: string | null;
    staff_id?: string | null;
    avatar_url?: string | null;
    departmentName?: string;
    department_id: string | null;
    managed_department_ids: string[]; // users.managed_department_ids ∪ department_heads ∪ departments.hod_id
    managed_faculty_id: string | null; // users.managed_faculty_id ?? faculties.dean_user_id
    department_ids?: string[];
    departments?: string[];
    custom_permissions: Record<string, boolean>;
    is_active: boolean;
  };
  realUser: {
    id: string;
    name?: string;
    email?: string;
    role: UserRole;
    roles: UserRole[];
    academic_title?: string | null;
    staff_id?: string | null;
    avatar_url?: string | null;
    departmentName?: string;
    department_id?: string | null;
    managed_department_ids?: string[];
    managed_faculty_id?: string | null;
    department_ids?: string[];
    departments?: string[];
    custom_permissions?: Record<string, boolean>;
    is_active: boolean;
  };
  isSimulated: boolean;
  rolePermissions: Record<string, Record<string, boolean>>;
}

export type ResolveSessionResult =
  | { ok: true; session: VerifiedServerSession }
  | { ok: false; status: 401 | 403; error: string };

export type RequireAuthenticatedResult =
  | { ok: true; session: VerifiedServerSession }
  | { ok: false; status: 401 | 403; error: string; response: NextResponse };

export interface AuthorizedScope {
  isGlobal: boolean;
  isSuperAdmin: boolean;
  roles: UserRole[];
  userId: string;
  departmentId: string | null;
  managedDepartmentIds: string[];
  managedFacultyId: string | null;
}

interface ExtractedCookies {
  tiusAuth: string | null;
  tiusSession: string | null;
  tiusSimUser: string | null;
  simRole: string | null;
  simUserId: string | null;
}

function parseCookieHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    out[key] = val;
  }
  return out;
}

function safeDecodeScalar(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('%')) return trimmed;
  try {
    const once = decodeURIComponent(trimmed).trim();
    return once || null;
  } catch {
    return trimmed;
  }
}

async function extractCookies(req?: Request | NextRequest): Promise<ExtractedCookies> {
  if (req && 'cookies' in req && typeof req.cookies?.get === 'function') {
    return {
      tiusAuth: req.cookies.get(TIUS_AUTH_COOKIE)?.value ?? null,
      tiusSession: req.cookies.get(TIUS_SESSION_COOKIE)?.value ?? null,
      tiusSimUser: req.cookies.get(TIUS_SIM_USER_COOKIE)?.value ?? null,
      simRole: req.cookies.get(TIUS_SIM_ROLE_COOKIE)?.value ?? null,
      simUserId: req.cookies.get(TIUS_SIM_USER_ID_COOKIE)?.value ?? null,
    };
  }

  if (req) {
    const cookieHeader = req.headers.get('cookie') || '';
    const map = parseCookieHeader(cookieHeader);
    return {
      tiusAuth: safeDecodeScalar(map[TIUS_AUTH_COOKIE] ?? null),
      tiusSession: map[TIUS_SESSION_COOKIE] ?? null,
      tiusSimUser: map[TIUS_SIM_USER_COOKIE] ?? null,
      simRole: safeDecodeScalar(map[TIUS_SIM_ROLE_COOKIE] ?? null),
      simUserId: safeDecodeScalar(map[TIUS_SIM_USER_ID_COOKIE] ?? null),
    };
  }

  const cookieStore = await cookies();
  return {
    tiusAuth: cookieStore.get(TIUS_AUTH_COOKIE)?.value ?? null,
    tiusSession: cookieStore.get(TIUS_SESSION_COOKIE)?.value ?? null,
    tiusSimUser: cookieStore.get(TIUS_SIM_USER_COOKIE)?.value ?? null,
    simRole: cookieStore.get(TIUS_SIM_ROLE_COOKIE)?.value ?? null,
    simUserId: cookieStore.get(TIUS_SIM_USER_ID_COOKIE)?.value ?? null,
  };
}

function mergeRolePermissions(
  dbPerms?: unknown
): Record<string, Record<string, boolean>> {
  const merged: Record<string, Record<string, boolean>> = {};
  for (const [roleKey, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    merged[roleKey] = { ...perms };
  }
  if (dbPerms && typeof dbPerms === 'object' && !Array.isArray(dbPerms)) {
    for (const [roleKey, perms] of Object.entries(
      dbPerms as Record<string, Record<string, boolean>>
    )) {
      if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
        merged[roleKey] = {
          ...(merged[roleKey] || {}),
          ...perms,
        };
      }
    }
  }
  return merged;
}

interface DbUserBundle {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roles: UserRole[];
  academic_title: string | null;
  staff_id: string | null;
  avatar_url: string | null;
  departmentName: string;
  department_id: string | null;
  managed_department_ids: string[];
  managed_faculty_id: string | null;
  department_ids: string[];
  departments: string[];
  custom_permissions: Record<string, boolean>;
  is_active: boolean;
}

async function loadUserBundleFromDb(
  admin: ReturnType<typeof createAdminClient>,
  userId: string
): Promise<DbUserBundle | null> {
  const [userRes, dhRes, facRes, hodDeptRes] = await Promise.all([
    admin
      .from('users')
      .select(
        'id, name, email, role, roles, academic_title, staff_id, avatar_url, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, custom_permissions, is_active, department:departments(name)'
      )
      .eq('id', userId)
      .maybeSingle(),
    admin.from('department_heads').select('department_id').eq('user_id', userId),
    admin.from('faculties').select('id').eq('dean_user_id', userId).maybeSingle(),
    admin.from('departments').select('id').eq('hod_id', userId),
  ]);

  if (userRes.error || !userRes.data) {
    return null;
  }

  const row = userRes.data as {
    id: string;
    name?: string | null;
    email?: string | null;
    role?: string | null;
    roles?: string[] | null;
    academic_title?: string | null;
    staff_id?: string | null;
    avatar_url?: string | null;
    department_id?: string | null;
    managed_department_ids?: string[] | null;
    managed_faculty_id?: string | null;
    department_ids?: string[] | null;
    departments?: string[] | null;
    custom_permissions?: unknown;
    is_active?: boolean | null;
    department?: { name?: string | null } | Array<{ name?: string | null }> | null;
  };

  const managedDeptIds = Array.from(
    new Set(
      [
        ...(Array.isArray(row.managed_department_ids) ? row.managed_department_ids : []),
        ...((dhRes.data || []) as Array<{ department_id?: string | null }>).map(
          (dh) => dh.department_id
        ),
        ...((hodDeptRes.data || []) as Array<{ id?: string | null }>).map((d) => d.id),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    )
  );

  const managedFacultyId =
    (typeof row.managed_faculty_id === 'string' && row.managed_faculty_id.trim()) ||
    ((facRes.data as { id?: string | null } | null)?.id ?? null) ||
    null;

  const effectiveRoles = getEffectiveRoles({
    role: row.role,
    roles: Array.isArray(row.roles) ? row.roles : null,
    managed_faculty_id: managedFacultyId,
    managed_department_ids: managedDeptIds,
  });

  const canonicalRole = resolveCanonicalPrimaryRole(
    effectiveRoles.length > 0 ? effectiveRoles : [row.role || 'TEACHER']
  );

  const customPerms =
    row.custom_permissions &&
    typeof row.custom_permissions === 'object' &&
    !Array.isArray(row.custom_permissions)
      ? (row.custom_permissions as Record<string, boolean>)
      : {};

  const deptRel = Array.isArray(row.department) ? row.department[0] : row.department;

  return {
    id: String(row.id),
    name: String(row.name || row.email || 'User'),
    email: String(row.email || ''),
    role: canonicalRole,
    roles: effectiveRoles.length > 0 ? effectiveRoles : [canonicalRole],
    academic_title: row.academic_title || null,
    staff_id: row.staff_id || null,
    avatar_url: row.avatar_url || null,
    departmentName: String(deptRel?.name || ''),
    department_id: row.department_id || null,
    managed_department_ids: managedDeptIds,
    managed_faculty_id: managedFacultyId,
    department_ids: Array.isArray(row.department_ids) ? row.department_ids : [],
    departments: Array.isArray(row.departments) ? row.departments : [],
    custom_permissions: customPerms,
    is_active: row.is_active !== false,
  };
}

export async function resolveServerSession(
  req?: Request | NextRequest
): Promise<ResolveSessionResult> {
  const extracted = await extractCookies(req);
  const admin = createAdminClient();

  // 1. Cryptographic identity verification (tius_auth OR supabase.auth.getUser())
  let verifiedRealUserId: string | null = null;

  if (extracted.tiusAuth) {
    const verified = await verifyAuthToken(extracted.tiusAuth);
    if (!verified) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication required: invalid or expired session token',
      };
    }
    verifiedRealUserId = verified.uid;
  } else {
    try {
      const supabase = await createClient();
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();

      if (authUser) {
        const { data: byId } = await admin
          .from('users')
          .select('id')
          .eq('id', authUser.id)
          .maybeSingle();

        if (byId?.id) {
          verifiedRealUserId = String(byId.id);
        } else if (authUser.email) {
          const { data: byEmail } = await admin
            .from('users')
            .select('id')
            .ilike('email', authUser.email.trim().toLowerCase())
            .maybeSingle();
          if (byEmail?.id) {
            verifiedRealUserId = String(byEmail.id);
          }
        }
      }
    } catch {
      // Ignore outside request context or Supabase auth errors; fail closed below
    }
  }

  if (!verifiedRealUserId) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required',
    };
  }

  // 2. Cross-check tius_session (if present)
  let parsedSession: Record<string, unknown> | null = null;
  if (extracted.tiusSession !== null && extracted.tiusSession.trim() !== '') {
    parsedSession = decodeSessionCookieJson(extracted.tiusSession);
    if (!parsedSession) {
      return {
        ok: false,
        status: 401,
        error: 'Session identity mismatch',
      };
    }

    const claimedId =
      typeof parsedSession.id === 'string' && parsedSession.id.trim()
        ? parsedSession.id.trim()
        : typeof parsedSession.userId === 'string' && parsedSession.userId.trim()
        ? parsedSession.userId.trim()
        : null;

    if (
      claimedId &&
      claimedId !== verifiedRealUserId &&
      parsedSession.isSimulation !== true
    ) {
      return {
        ok: false,
        status: 401,
        error: 'Session identity mismatch',
      };
    }
  }

  // 3. Load real DB user, leadership scopes, and system_settings.role_permissions
  const [realBundle, settingsRes] = await Promise.all([
    loadUserBundleFromDb(admin, verifiedRealUserId),
    admin.from('system_settings').select('role_permissions').eq('id', 1).maybeSingle(),
  ]);

  if (!realBundle || !realBundle.is_active) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required: inactive or unknown account',
    };
  }

  const rolePermissions = mergeRolePermissions(settingsRes.data?.role_permissions);

  // 4. Simulation check (strictly gated to DB-verified SUPER_ADMIN)
  const hasSimulationMarker = Boolean(
    extracted.tiusSimUser ||
      extracted.simRole ||
      extracted.simUserId ||
      parsedSession?.isSimulation === true
  );

  if (hasSimulationMarker) {
    if (!realBundle.roles.includes('SUPER_ADMIN')) {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: Only active Super Administrators can simulate roles.',
      };
    }

    let parsedSimUser: Record<string, unknown> | null = null;
    if (extracted.tiusSimUser !== null && extracted.tiusSimUser.trim() !== '') {
      parsedSimUser = decodeSessionCookieJson(extracted.tiusSimUser);
      if (!parsedSimUser) {
        return {
          ok: false,
          status: 401,
          error: 'Invalid simulation session payload',
        };
      }
    }

    const simUserId =
      extracted.simUserId ||
      (typeof parsedSimUser?.id === 'string' && parsedSimUser.id.trim()
        ? parsedSimUser.id.trim()
        : typeof parsedSimUser?.userId === 'string' && parsedSimUser.userId.trim()
        ? parsedSimUser.userId.trim()
        : null) ||
      (parsedSession?.isSimulation === true &&
      typeof parsedSession.id === 'string' &&
      parsedSession.id.trim()
        ? parsedSession.id.trim()
        : parsedSession?.isSimulation === true &&
          typeof parsedSession.userId === 'string' &&
          parsedSession.userId.trim()
        ? parsedSession.userId.trim()
        : null);

    const simRole =
      extracted.simRole ||
      (typeof parsedSimUser?.role === 'string' && parsedSimUser.role.trim()
        ? parsedSimUser.role.trim()
        : null) ||
      (parsedSession?.isSimulation === true &&
      typeof parsedSession.role === 'string' &&
      parsedSession.role.trim()
        ? parsedSession.role.trim()
        : null);

    let effectiveUser: DbUserBundle | null = null;

    if (simUserId && simUserId !== realBundle.id) {
      const simBundle = await loadUserBundleFromDb(admin, simUserId);
      if (!simBundle || !simBundle.is_active) {
        return {
          ok: false,
          status: 401,
          error: 'Simulated user account is unknown or inactive',
        };
      }
      effectiveUser = simBundle;
    } else if (simRole && VALID_ROLES.has(simRole)) {
      const roleEnum = simRole as UserRole;
      effectiveUser = {
        id: realBundle.id,
        name: realBundle.name,
        email: realBundle.email,
        role: roleEnum,
        roles: [roleEnum],
        academic_title: null,
        staff_id: realBundle.staff_id,
        avatar_url: realBundle.avatar_url,
        departmentName: '',
        department_id: null,
        managed_department_ids: [],
        managed_faculty_id: null,
        department_ids: [],
        departments: [],
        custom_permissions: {},
        is_active: true,
      };
    } else {
      return {
        ok: false,
        status: 401,
        error: 'Invalid simulation target',
      };
    }

    return {
      ok: true,
      session: {
        user: effectiveUser,
        realUser: { ...realBundle },
        isSimulated: true,
        rolePermissions,
      },
    };
  }

  return {
    ok: true,
    session: {
      user: realBundle,
      realUser: { ...realBundle },
      isSimulated: false,
      rolePermissions,
    },
  };
}

export async function requireAuthenticatedSession(
  req?: Request | NextRequest
): Promise<RequireAuthenticatedResult> {
  const result = await resolveServerSession(req);
  if (result.ok) {
    return result;
  }

  return {
    ok: false,
    status: result.status,
    error: result.error,
    response: NextResponse.json(
      { success: false, error: result.error },
      { status: result.status, headers: NO_CACHE_HEADERS }
    ),
  };
}

export function hasEffectivePermission(
  session: VerifiedServerSession,
  permKey: string
): boolean {
  return resolveEffectivePermissionForRoles(
    permKey,
    session.user.roles,
    session.user.custom_permissions,
    session.rolePermissions
  );
}

export function getAuthorizedScope(session: VerifiedServerSession): AuthorizedScope {
  const roles = session.user.roles;
  const isSuperAdmin = roles.includes('SUPER_ADMIN');
  const isGlobal =
    isSuperAdmin ||
    hasEffectivePermission(session, 'can_view_all_departments');

  return {
    isGlobal,
    isSuperAdmin,
    roles,
    userId: session.user.id,
    departmentId: session.user.department_id,
    managedDepartmentIds: session.user.managed_department_ids,
    managedFacultyId: session.user.managed_faculty_id,
  };
}
