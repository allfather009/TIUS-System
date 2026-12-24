import { type NextRequest, NextResponse } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { resolveEffectivePermissionForRoles } from '@/lib/services/systemSettingsService';
import {
  getEffectiveRoles,
  getDefaultPortalForRoles,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';
import {
  AUTH_COOKIE_MAX_AGE,
  AUTH_COOKIE_OPTIONS,
  decodeSessionCookieJson,
  signAuthToken,
  TIUS_AUTH_COOKIE,
  TIUS_SESSION_COOKIE,
  TIUS_SIM_ROLE_COOKIE,
  TIUS_SIM_USER_COOKIE,
  TIUS_SIM_USER_ID_COOKIE,
  verifyAuthToken,
} from '@/lib/auth/token';
import { VALID_ROLES } from '@/types/database';

function safeDecodeScalar(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('%')) return trimmed;
  try {
    return decodeURIComponent(trimmed).trim() || null;
  } catch {
    return trimmed;
  }
}

async function serviceRestGet<T = unknown>(pathAndQuery: string): Promise<T | null> {
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseUrl || !serviceKey) return null;

  try {
    const res = await fetch(`${baseUrl}/rest/v1/${pathAndQuery}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface MiddlewareDbUser {
  id: string;
  name: string;
  email: string;
  role: string;
  roles?: string[] | null;
  is_active?: boolean | null;
  academic_title?: string | null;
  staff_id?: string | null;
  avatar_url?: string | null;
  custom_permissions?: Record<string, boolean> | null;
  department_id?: string | null;
  managed_department_ids?: string[] | null;
  managed_faculty_id?: string | null;
  department_ids?: string[] | null;
  departments?: string[] | null;
}

async function fetchUserBundleInEdge(userId: string): Promise<{
  dbUser: MiddlewareDbUser;
  managedDeptIds: string[];
  managedFacultyId: string | null;
  effectiveRoles: ReturnType<typeof getEffectiveRoles>;
  primaryRole: ReturnType<typeof resolveCanonicalPrimaryRole>;
  customPermissions: Record<string, boolean>;
} | null> {
  const encodedId = encodeURIComponent(userId);
  const [users, dhRows, facRows, hodDeptRows] = await Promise.all([
    serviceRestGet<MiddlewareDbUser[]>(
      `users?select=id,name,role,roles,email,is_active,academic_title,staff_id,avatar_url,custom_permissions,department_id,managed_department_ids,managed_faculty_id,department_ids,departments&id=eq.${encodedId}&limit=1`
    ),
    serviceRestGet<Array<{ department_id: string }>>(
      `department_heads?select=department_id&user_id=eq.${encodedId}`
    ),
    serviceRestGet<Array<{ id: string }>>(
      `faculties?select=id&dean_user_id=eq.${encodedId}&limit=1`
    ),
    serviceRestGet<Array<{ id: string }>>(
      `departments?select=id&hod_id=eq.${encodedId}`
    ),
  ]);

  const dbUser = users?.[0];
  if (!dbUser || dbUser.is_active === false) {
    return null;
  }

  const managedDeptIds = Array.from(
    new Set(
      [
        ...(Array.isArray(dbUser.managed_department_ids) ? dbUser.managed_department_ids : []),
        ...(dhRows || []).map((dh) => dh.department_id),
        ...(hodDeptRows || []).map((d) => d.id),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    )
  );

  const managedFacultyId = dbUser.managed_faculty_id || facRows?.[0]?.id || null;

  const effectiveRoles = getEffectiveRoles({
    role: dbUser.role,
    roles: dbUser.roles,
    managed_faculty_id: managedFacultyId,
    managed_department_ids: managedDeptIds,
  });

  const primaryRole = resolveCanonicalPrimaryRole(
    effectiveRoles.length > 0 ? effectiveRoles : [dbUser.role || 'TEACHER']
  );

  const customPermissions =
    dbUser.custom_permissions &&
    typeof dbUser.custom_permissions === 'object' &&
    !Array.isArray(dbUser.custom_permissions)
      ? dbUser.custom_permissions
      : {};

  return {
    dbUser,
    managedDeptIds,
    managedFacultyId,
    effectiveRoles: effectiveRoles.length > 0 ? effectiveRoles : [primaryRole],
    primaryRole,
    customPermissions,
  };
}

function matchesDeniedPortal(candidate: string, deniedPath: string): boolean {
  if (!deniedPath) return false;
  if (candidate === '/finance') {
    return (
      deniedPath === '/finance' ||
      (deniedPath.startsWith('/finance/') && !deniedPath.startsWith('/finance/archive')) ||
      deniedPath === '/payroll' ||
      (deniedPath.startsWith('/payroll/') && !deniedPath.startsWith('/payroll/archive'))
    );
  }
  if (candidate === '/finance/archive') {
    return (
      deniedPath === '/finance/archive' ||
      deniedPath.startsWith('/finance/archive/') ||
      deniedPath === '/payroll/archive' ||
      deniedPath.startsWith('/payroll/archive/')
    );
  }
  if (candidate === '/dean/requests') {
    return deniedPath === '/dean' || deniedPath.startsWith('/dean/');
  }
  return deniedPath === candidate || deniedPath.startsWith(`${candidate}/`);
}

function isPortalPermitted(
  candidate: string,
  effectiveRoles: ReturnType<typeof getEffectiveRoles>,
  perms: Record<string, boolean>,
  rolePermissions: Record<string, Record<string, boolean>> | null
): boolean {
  const isSuperAdmin = effectiveRoles.includes('SUPER_ADMIN');
  if (isSuperAdmin) return true;

  switch (candidate) {
    case '/teacher':
      return (
        effectiveRoles.includes('TEACHER') ||
        effectiveRoles.includes('DEAN') ||
        effectiveRoles.includes('VICE_DEAN') ||
        effectiveRoles.includes('HOD') ||
        effectiveRoles.includes('COORDINATOR')
      );
    case '/hod':
      return effectiveRoles.includes('HOD');
    case '/coordinator':
      return effectiveRoles.includes('COORDINATOR');
    case '/dean/requests':
      return resolveEffectivePermissionForRoles(
        'can_review_dean_requests',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/finance':
      return resolveEffectivePermissionForRoles(
        'can_view_finance',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/finance/archive':
      return resolveEffectivePermissionForRoles(
        'can_view_payment_archive',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/roles':
      return resolveEffectivePermissionForRoles(
        'can_manage_roles',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/structure':
      return resolveEffectivePermissionForRoles(
        'can_manage_structure',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/rates':
      return resolveEffectivePermissionForRoles(
        'can_manage_rates',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/audit':
      return resolveEffectivePermissionForRoles(
        'can_audit_logs',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/settings':
      return resolveEffectivePermissionForRoles(
        'can_manage_settings',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/import':
      return resolveEffectivePermissionForRoles(
        'can_batch_import',
        effectiveRoles,
        perms,
        rolePermissions
      );
    case '/admin/reports':
      return resolveEffectivePermissionForRoles(
        'can_export_payroll',
        effectiveRoles,
        perms,
        rolePermissions
      );
    default:
      return false;
  }
}

/**
 * Resolves a safe fallback portal that is actually permitted for the user's effective
 * roles/permissions and does NOT match `deniedPath`. Returns `null` when no alternative
 * permitted portal exists so the caller can pass through to render the page's Access Denied card
 * instead of triggering an infinite redirect loop.
 */
function resolveSafeFallbackPortal(
  effectiveRoles: ReturnType<typeof getEffectiveRoles>,
  perms: Record<string, boolean>,
  rolePermissions: Record<string, Record<string, boolean>> | null,
  deniedPath: string
): string | null {
  const primaryPortal =
    effectiveRoles.length > 0 ? getDefaultPortalForRoles(effectiveRoles) : '/login';

  if (
    primaryPortal !== '/login' &&
    !matchesDeniedPortal(primaryPortal, deniedPath) &&
    isPortalPermitted(primaryPortal, effectiveRoles, perms, rolePermissions)
  ) {
    return primaryPortal;
  }

  const candidatePortals = [
    '/teacher',
    '/hod',
    '/coordinator',
    '/dean/requests',
    '/finance',
    '/finance/archive',
    '/admin/roles',
    '/admin/structure',
    '/admin/rates',
    '/admin/audit',
    '/admin/settings',
    '/admin/import',
    '/admin/reports',
  ];

  for (const candidate of candidatePortals) {
    if (
      !matchesDeniedPortal(candidate, deniedPath) &&
      isPortalPermitted(candidate, effectiveRoles, perms, rolePermissions)
    ) {
      return candidate;
    }
  }

  return null;
}

export async function middleware(request: NextRequest) {
  const { supabaseResponse, user } = await updateSession(request);

  const pathname = request.nextUrl.pathname;

  // Skip public assets, internal API routes, and auth callback
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/auth') ||
    pathname === '/favicon.ico'
  ) {
    return supabaseResponse;
  }

  // 1. Cryptographic identity verification: verify `tius_auth` OR Supabase Auth `user`.
  //    NEVER trust an unsigned `tius_session` cookie alone.
  const authCookie = request.cookies.get(TIUS_AUTH_COOKIE)?.value;
  const verifiedAuth = authCookie ? await verifyAuthToken(authCookie) : null;
  let verifiedRealUserId: string | null = verifiedAuth?.uid ?? null;
  let shouldMintAuthCookie = false;

  if (!verifiedRealUserId && user) {
    const byId = await serviceRestGet<Array<{ id: string; is_active?: boolean | null }>>(
      `users?select=id,is_active&id=eq.${encodeURIComponent(user.id)}&limit=1`
    );
    if (byId?.[0] && byId[0].is_active !== false) {
      verifiedRealUserId = byId[0].id;
      shouldMintAuthCookie = true;
    } else if (user.email) {
      const cleanEmail = user.email.trim().toLowerCase();
      const byEmail = await serviceRestGet<Array<{ id: string; is_active?: boolean | null }>>(
        `users?select=id,is_active&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`
      );
      if (byEmail?.[0] && byEmail[0].is_active !== false) {
        verifiedRealUserId = byEmail[0].id;
        shouldMintAuthCookie = true;
      }
    }
  }

  const realBundle = verifiedRealUserId
    ? await fetchUserBundleInEdge(verifiedRealUserId)
    : null;

  const isAuthenticated = Boolean(realBundle);

  // Unauthenticated route protection: guest visitors (including forged tius_session) -> /login
  if (!isAuthenticated || !realBundle) {
    if (authCookie && !verifiedAuth) {
      supabaseResponse.cookies.delete(TIUS_AUTH_COOKIE);
    }
    if (pathname === '/login') {
      return supabaseResponse;
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    if (pathname !== '/') {
      url.searchParams.set('returnTo', pathname);
    }
    const redirectResponse = NextResponse.redirect(url);
    if (authCookie) {
      redirectResponse.cookies.delete(TIUS_AUTH_COOKIE);
    }
    return redirectResponse;
  }

  // Mint HttpOnly tius_auth when authenticated via Supabase Auth without valid tius_auth
  if (shouldMintAuthCookie) {
    try {
      const mintedToken = await signAuthToken(realBundle.dbUser.id);
      supabaseResponse.cookies.set(TIUS_AUTH_COOKIE, mintedToken, AUTH_COOKIE_OPTIONS);
    } catch {
      // Ignore if secret missing; fails closed on API routes
    }
  }

  // 2. Parse display session cookie cleanly (without corrupting %20) and sync if missing/mismatched
  const sessionCookieRaw = request.cookies.get(TIUS_SESSION_COOKIE)?.value;
  const parsedSession = decodeSessionCookieJson(sessionCookieRaw);

  let userRole: string = realBundle.primaryRole;
  let userRoles = realBundle.effectiveRoles;
  let managedFacultyId = realBundle.managedFacultyId;
  let managedDeptIds = realBundle.managedDeptIds;
  let customPermissions = realBundle.customPermissions;

  const isRealSuperAdmin = realBundle.effectiveRoles.includes('SUPER_ADMIN');

  // 3. Check for simulation cookies (strictly gated to DB-verified SUPER_ADMIN)
  const simulatedRoleRaw = request.cookies.get(TIUS_SIM_ROLE_COOKIE)?.value;
  const simulatedUserRaw = request.cookies.get(TIUS_SIM_USER_COOKIE)?.value;
  const simulatedUserIdRaw = request.cookies.get(TIUS_SIM_USER_ID_COOKIE)?.value;

  const simulatedRole = safeDecodeScalar(simulatedRoleRaw);
  const simulatedUserId = safeDecodeScalar(simulatedUserIdRaw);
  const simUserObj = decodeSessionCookieJson(simulatedUserRaw);

  let isSimulating = false;

  if (simulatedRole || simUserObj || simulatedUserId) {
    if (!isRealSuperAdmin) {
      // Unauthorized simulation attempt: Clear simulation cookies
      supabaseResponse.cookies.set(TIUS_SIM_ROLE_COOKIE, '', { path: '/', maxAge: 0 });
      supabaseResponse.cookies.set(TIUS_SIM_USER_COOKIE, '', { path: '/', maxAge: 0 });
      supabaseResponse.cookies.set(TIUS_SIM_USER_ID_COOKIE, '', { path: '/', maxAge: 0 });
    } else {
      isSimulating = true;
      const targetSimId =
        simulatedUserId ||
        (typeof simUserObj?.id === 'string' && simUserObj.id.trim()
          ? simUserObj.id.trim()
          : null);

      const simBundle =
        targetSimId && targetSimId !== realBundle.dbUser.id
          ? await fetchUserBundleInEdge(targetSimId)
          : null;

      if (simBundle) {
        userRole = simBundle.primaryRole;
        userRoles = simBundle.effectiveRoles;
        managedFacultyId = simBundle.managedFacultyId;
        managedDeptIds = simBundle.managedDeptIds;
        customPermissions = simBundle.customPermissions;

        const updatedSim = {
          ...(simUserObj || {}),
          id: simBundle.dbUser.id,
          name: simBundle.dbUser.name,
          email: simBundle.dbUser.email,
          role: simBundle.primaryRole,
          roles: simBundle.effectiveRoles,
          managed_faculty_id: simBundle.managedFacultyId,
          managed_department_ids: simBundle.managedDeptIds,
          custom_permissions: simBundle.customPermissions,
          isSimulation: true,
        };
        supabaseResponse.cookies.set(TIUS_SIM_USER_COOKIE, JSON.stringify(updatedSim), {
          path: '/',
          maxAge: 86400,
          sameSite: 'lax',
        });
        supabaseResponse.cookies.set(TIUS_SIM_ROLE_COOKIE, simBundle.primaryRole, {
          path: '/',
          maxAge: 86400,
          sameSite: 'lax',
        });
      } else if (simulatedRole && VALID_ROLES.has(simulatedRole)) {
        userRole = simulatedRole;
        userRoles = [simulatedRole as (typeof userRoles)[number]];
        managedFacultyId = null;
        managedDeptIds = [];
        customPermissions = {};
      }
    }
  }

  // Allow query param override ONLY for DB-verified Super Admin
  const queryRole = request.nextUrl.searchParams.get('role');
  if (queryRole && VALID_ROLES.has(queryRole) && isRealSuperAdmin) {
    userRole = queryRole;
    userRoles = [queryRole as (typeof userRoles)[number]];
  }

  // Ensure tius_session is present & matches verified real user (never double-encoded)
  const claimedSessionId =
    typeof parsedSession?.id === 'string'
      ? parsedSession.id
      : typeof parsedSession?.userId === 'string'
      ? parsedSession.userId
      : null;

  if (!parsedSession || claimedSessionId !== realBundle.dbUser.id || shouldMintAuthCookie) {
    const updatedSession = {
      id: realBundle.dbUser.id,
      userId: realBundle.dbUser.id,
      name: realBundle.dbUser.name,
      email: realBundle.dbUser.email,
      role: realBundle.primaryRole,
      roles: realBundle.effectiveRoles,
      roleTitle: realBundle.dbUser.academic_title || realBundle.primaryRole,
      avatarUrl:
        realBundle.dbUser.avatar_url ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(realBundle.dbUser.name || 'User')}&background=e5eeff&color=0b1c30&bold=true`,
      staffId: realBundle.dbUser.staff_id || '',
      department_id: realBundle.dbUser.department_id || null,
      managed_faculty_id: realBundle.managedFacultyId,
      managed_department_ids: realBundle.managedDeptIds,
      department_ids: realBundle.dbUser.department_ids || [],
      departments: realBundle.dbUser.departments || [],
      custom_permissions: realBundle.customPermissions,
      isSimulation: false,
    };
    supabaseResponse.cookies.set(TIUS_SESSION_COOKIE, JSON.stringify(updatedSession), {
      path: '/',
      httpOnly: false,
      maxAge: AUTH_COOKIE_MAX_AGE,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });
  }

  const effectiveRoles = getEffectiveRoles({
    role: userRole,
    roles: userRoles,
    managed_faculty_id: managedFacultyId,
    managed_department_ids: managedDeptIds,
  });

  const isPayrollRoute = pathname === '/payroll' || pathname.startsWith('/payroll/');
  const isFinanceRoute = pathname === '/finance' || pathname.startsWith('/finance/');
  const isTeacherRoute = pathname === '/teacher' || pathname.startsWith('/teacher/');
  const isHodRoute = pathname === '/hod' || pathname.startsWith('/hod/');
  const isCoordinatorRoute = pathname === '/coordinator' || pathname.startsWith('/coordinator/');
  const isDeanRoute = pathname === '/dean' || pathname.startsWith('/dean/');
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  const isSuperAdmin = effectiveRoles.includes('SUPER_ADMIN');
  const perms = customPermissions || {};

  // Load dynamic role permissions from system_settings BEFORE evaluating /payroll, /admin, /finance, /dean, or default portal redirects
  let rolePermissions: Record<string, Record<string, boolean>> | null = null;
  if (
    pathname === '/' ||
    pathname === '/login' ||
    isPayrollRoute ||
    isAdminRoute ||
    isFinanceRoute ||
    isDeanRoute
  ) {
    const settingsRows = await serviceRestGet<Array<{ role_permissions?: Record<string, Record<string, boolean>> }>>(
      'system_settings?select=role_permissions&limit=1'
    );
    if (settingsRows?.[0]?.role_permissions && typeof settingsRows[0].role_permissions === 'object') {
      rolePermissions = settingsRows[0].role_permissions;
    }
  }

  // Default portal destinations per held roles (permission-aware with legacy fallback)
  const getDefaultPortal = (): string => {
    const safe = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, '');
    if (safe) return safe;
    if (effectiveRoles.length > 0) {
      return getDefaultPortalForRoles(effectiveRoles);
    }
    return '/login';
  };

  // 2. Root route handling: Redirect authenticated users to their respective default portal
  if (pathname === '/') {
    const url = request.nextUrl.clone();
    url.pathname = getDefaultPortal();
    return NextResponse.redirect(url);
  }

  // 3. Login page handling: If already logged in, redirect to default portal
  if (pathname === '/login') {
    const errorParam = request.nextUrl.searchParams.get('error') || request.nextUrl.searchParams.get('denied');
    if (!errorParam) {
      const url = request.nextUrl.clone();
      url.pathname = getDefaultPortal();
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  // 4. Canonical redirect for legacy /payroll & /payroll/archive routes -> /finance & /finance/archive
  if (isPayrollRoute) {
    const isPayrollArchive =
      pathname === '/payroll/archive' || pathname.startsWith('/payroll/archive/');
    const isPermitted = isPayrollArchive
      ? isSuperAdmin ||
        resolveEffectivePermissionForRoles(
          'can_view_payment_archive',
          effectiveRoles,
          perms,
          rolePermissions
        )
      : isSuperAdmin ||
        resolveEffectivePermissionForRoles(
          'can_view_finance',
          effectiveRoles,
          perms,
          rolePermissions
        );

    if (isPermitted) {
      const url = request.nextUrl.clone();
      url.pathname = isPayrollArchive ? '/finance/archive' : '/finance';
      return NextResponse.redirect(url);
    }

    const fallback = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
    if (!fallback) {
      return supabaseResponse;
    }
    const url = request.nextUrl.clone();
    url.pathname = fallback;
    url.searchParams.set('denied', 'role_isolation');
    return NextResponse.redirect(url);
  }

  // ==============================================================================
  // 5. STRICT ROLE-BASED ACCESS CONTROL & CUSTOM PERMISSION EVALUATION
  // ==============================================================================

  let allowed = false;
  let redirectUrl: string | null = null;
  let deniedReason = 'role_isolation';

  // 1. Finance Route (/finance, /finance/*)
  if (isFinanceRoute) {
    const isArchiveRoute =
      pathname === '/finance/archive' ||
      pathname.startsWith('/finance/archive/');
    if (isArchiveRoute) {
      const canViewPaymentArchive =
        isSuperAdmin ||
        resolveEffectivePermissionForRoles(
          'can_view_payment_archive',
          effectiveRoles,
          perms,
          rolePermissions
        );
      if (canViewPaymentArchive) {
        allowed = true;
      } else {
        allowed = false;
        redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
        deniedReason = 'role_isolation';
      }
    } else {
      const canViewFinance =
        isSuperAdmin ||
        resolveEffectivePermissionForRoles(
          'can_view_finance',
          effectiveRoles,
          perms,
          rolePermissions
        );

      if (canViewFinance) {
        allowed = true;
      } else {
        allowed = false;
        redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
        deniedReason = 'role_isolation';
      }
    }
  }

  // 2. Teacher Route (/teacher, /teacher/*)
  else if (isTeacherRoute) {
    if (
      effectiveRoles.includes('TEACHER') ||
      effectiveRoles.includes('DEAN') ||
      effectiveRoles.includes('VICE_DEAN') ||
      effectiveRoles.includes('HOD') ||
      effectiveRoles.includes('COORDINATOR') ||
      isSuperAdmin
    ) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
      deniedReason = 'role_isolation';
    }
  }

  // 3. HOD Route (/hod, /hod/*)
  else if (isHodRoute) {
    if (effectiveRoles.includes('HOD') || isSuperAdmin) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
      deniedReason = 'role_isolation';
    }
  }

  // 4. Coordinator Route (/coordinator, /coordinator/*)
  else if (isCoordinatorRoute) {
    if (effectiveRoles.includes('COORDINATOR') || isSuperAdmin) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
      deniedReason = 'role_isolation';
    }
  }

  // 5. Dean Route (/dean, /dean/*) - STRICTLY gated by can_review_dean_requests (or SUPER_ADMIN)
  else if (isDeanRoute) {
    const canReviewDeanRequests =
      isSuperAdmin ||
      resolveEffectivePermissionForRoles(
        'can_review_dean_requests',
        effectiveRoles,
        perms,
        rolePermissions
      );
    if (canReviewDeanRequests) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
      deniedReason = 'role_isolation';
    }
  }

  // 6. Admin Routes (/admin, /admin/*) - STRICTLY FOR SUPER_ADMIN & EFFECTIVE PERMISSIONS
  else if (isAdminRoute) {
    const isStructurePath = pathname === '/admin/structure' || pathname.startsWith('/admin/structure/');
    const isRatesPath = pathname === '/admin/rates' || pathname.startsWith('/admin/rates/');
    const isAuditPath = pathname === '/admin/audit' || pathname.startsWith('/admin/audit/');
    const isImportPath = pathname === '/admin/import' || pathname.startsWith('/admin/import/');
    const isReportsPath = pathname === '/admin/reports' || pathname.startsWith('/admin/reports/');
    const isDepartmentsPath = pathname === '/admin/departments' || pathname.startsWith('/admin/departments/');
    const isRolesPath = pathname === '/admin/roles' || pathname.startsWith('/admin/roles/');
    const isSettingsPath = pathname === '/admin/settings' || pathname.startsWith('/admin/settings/');
    const isAdminDashboardPath = pathname === '/admin';

    if (isSuperAdmin) {
      if (isAdminDashboardPath) {
        const url = request.nextUrl.clone();
        url.pathname = '/admin/roles';
        return NextResponse.redirect(url);
      }
      allowed = true;
    } else {
      const canManageRoles = resolveEffectivePermissionForRoles(
        'can_manage_roles',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canManageSettings = resolveEffectivePermissionForRoles(
        'can_manage_settings',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canManageRates = resolveEffectivePermissionForRoles(
        'can_manage_rates',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canManageStructure = resolveEffectivePermissionForRoles(
        'can_manage_structure',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canAuditLogs = resolveEffectivePermissionForRoles(
        'can_audit_logs',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canBatchImport = resolveEffectivePermissionForRoles(
        'can_batch_import',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canExportPayroll = resolveEffectivePermissionForRoles(
        'can_export_payroll',
        effectiveRoles,
        perms,
        rolePermissions
      );
      const canViewDepartments = resolveEffectivePermissionForRoles(
        'can_view_all_departments',
        effectiveRoles,
        perms,
        rolePermissions
      );

      if (isAdminDashboardPath) {
        const url = request.nextUrl.clone();
        if (canManageRoles) url.pathname = '/admin/roles';
        else if (canManageStructure) url.pathname = '/admin/structure';
        else if (canManageRates) url.pathname = '/admin/rates';
        else if (canAuditLogs) url.pathname = '/admin/audit';
        else if (canManageSettings) url.pathname = '/admin/settings';
        else if (canBatchImport) url.pathname = '/admin/import';
        else if (canExportPayroll) url.pathname = '/admin/reports';
        else {
          const safe = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          url.pathname = safe || '/admin/roles';
        }
        return NextResponse.redirect(url);
      }

      if (isRolesPath) {
        allowed = canManageRoles;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isSettingsPath) {
        allowed = canManageSettings;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isRatesPath) {
        allowed = canManageRates;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isStructurePath) {
        allowed = canManageStructure;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isAuditPath) {
        allowed = canAuditLogs;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isImportPath) {
        allowed = canBatchImport;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isReportsPath) {
        allowed = canExportPayroll;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else if (isDepartmentsPath) {
        allowed = canViewDepartments;
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      } else {
        allowed = Object.values(perms).some(Boolean);
        if (!allowed) {
          redirectUrl = resolveSafeFallbackPortal(effectiveRoles, perms, rolePermissions, pathname);
          deniedReason = 'permission_required';
        }
      }
    }
  } else {
    allowed = true;
  }

  if (!allowed) {
    if (!redirectUrl) {
      return supabaseResponse;
    }
    const url = request.nextUrl.clone();
    url.pathname = redirectUrl;
    url.searchParams.set('denied', deniedReason);
    return NextResponse.redirect(url);
  }

  // Keep lint happy if isSimulating isn't read later
  void isSimulating;

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
