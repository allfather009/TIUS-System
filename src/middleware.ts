import { type NextRequest, NextResponse } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { resolveEffectivePermissionForRoles } from '@/lib/services/systemSettingsService';
import { getEffectiveRoles, getDefaultPortalForRoles } from '@/lib/utils/roles';

export async function middleware(request: NextRequest) {
  const { supabaseResponse, user, supabase } = await updateSession(request);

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

  // Parse real authenticated session from primary cookie or Supabase auth token
  const sessionCookie = request.cookies.get('tius_session')?.value;
  let realUserRole: string | null = null;
  let realUserRoles: string[] = [];
  let realManagedFacultyId: string | null = null;
  let realManagedDeptIds: string[] = [];
  let realCustomPermissions: Record<string, boolean> = {};
  let realUserId: string | null = null;
  let realEmail: string | null = null;
  let realName: string | null = null;

  if (sessionCookie) {
    try {
      const raw = sessionCookie;
      const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
      const session = JSON.parse(decoded);
      if (session && typeof session === 'object' && !session.isSimulation) {
        realUserRole = session?.role || null;
        if (Array.isArray(session?.roles)) realUserRoles = session.roles;
        realManagedFacultyId = session?.managed_faculty_id || null;
        if (Array.isArray(session?.managed_department_ids)) realManagedDeptIds = session.managed_department_ids;
        if (session?.custom_permissions) {
          realCustomPermissions = typeof session.custom_permissions === 'string'
            ? JSON.parse(session.custom_permissions)
            : session.custom_permissions;
        }
        realUserId = session?.id || session?.userId || null;
        realEmail = session?.email || null;
        realName = session?.name || null;
      }
    } catch {
      try {
        const session = JSON.parse(decodeURIComponent(sessionCookie));
        if (session && typeof session === 'object' && !session.isSimulation) {
          realUserRole = session?.role || null;
          if (Array.isArray(session?.roles)) realUserRoles = session.roles;
          realManagedFacultyId = session?.managed_faculty_id || null;
          if (Array.isArray(session?.managed_department_ids)) realManagedDeptIds = session.managed_department_ids;
          if (session?.custom_permissions) {
            realCustomPermissions = typeof session.custom_permissions === 'string'
              ? JSON.parse(session.custom_permissions)
              : session.custom_permissions;
          }
          realUserId = session?.id || session?.userId || null;
          realEmail = session?.email || null;
          realName = session?.name || null;
        }
      } catch {
        // ignore parse error
      }
    }
  }

  const authUserRole = (user?.user_metadata?.role || user?.app_metadata?.role || null) as string | null;
  if (!realUserRole && authUserRole) {
    realUserRole = authUserRole;
    const metaPerms = user?.user_metadata?.custom_permissions || user?.app_metadata?.custom_permissions;
    if (metaPerms) {
      realCustomPermissions = typeof metaPerms === 'string' ? JSON.parse(metaPerms) : metaPerms;
    }
    realUserId = user?.id || null;
    realEmail = user?.email || null;
    realName = user?.user_metadata?.name || null;
  }

  // Verify whether the real primary session belongs to a SUPER_ADMIN
  let isRealSuperAdmin = realUserRole === 'SUPER_ADMIN' || authUserRole === 'SUPER_ADMIN';
  if (!isRealSuperAdmin && (realUserId || user?.id || user?.email || realEmail)) {
    try {
      let q = supabase.from('users').select('role');
      if (realUserId && !realUserId.startsWith('demo-') && !realUserId.startsWith('u1111') && !realUserId.startsWith('u8888')) {
        q = q.eq('id', realUserId);
      } else if (user?.email || realEmail) {
        q = q.ilike('email', (user?.email || realEmail)!);
      }
      const { data: dbReal } = await q.maybeSingle();
      if (dbReal?.role === 'SUPER_ADMIN') {
        isRealSuperAdmin = true;
        if (!realUserRole) realUserRole = 'SUPER_ADMIN';
      }
    } catch {
      // ignore
    }
  }

  // Check for safe simulation cookies
  const simulatedRole = request.cookies.get('simulated_role')?.value;
  const simulatedUserCookie = request.cookies.get('tius_simulated_user')?.value;
  let isSimulating = false;
  let simUserObj: any = null;

  let userRole: string | null = realUserRole;
  let userRoles: string[] = realUserRoles;
  let managedFacultyId: string | null = realManagedFacultyId;
  let managedDeptIds: string[] = realManagedDeptIds;
  let customPermissions: Record<string, boolean> = realCustomPermissions;
  let sessionUserId: string | null = realUserId;
  let sessionEmail: string | null = realEmail;
  let sessionName: string | null = realName;

  if (simulatedRole) {
    if (!isRealSuperAdmin) {
      // Unauthorized simulation attempt: Clear simulation cookies
      supabaseResponse.cookies.set('simulated_role', '', { path: '/', maxAge: 0 });
      supabaseResponse.cookies.set('tius_simulated_user', '', { path: '/', maxAge: 0 });
      supabaseResponse.cookies.set('simulated_user_id', '', { path: '/', maxAge: 0 });
    } else {
      // Valid Super Admin simulation active!
      isSimulating = true;
      userRole = simulatedRole;
      userRoles = [simulatedRole];
      managedFacultyId = null;
      managedDeptIds = [];

      if (simulatedUserCookie) {
        try {
          const raw = simulatedUserCookie;
          const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
          simUserObj = JSON.parse(decoded);
          if (simUserObj && typeof simUserObj === 'object') {
            if (simUserObj.role) userRole = simUserObj.role;
            if (Array.isArray(simUserObj.roles)) userRoles = simUserObj.roles;
            else if (simUserObj.role) userRoles = [simUserObj.role];
            managedFacultyId = simUserObj.managed_faculty_id || null;
            if (Array.isArray(simUserObj.managed_department_ids)) managedDeptIds = simUserObj.managed_department_ids;
            if (simUserObj.custom_permissions) {
              customPermissions = typeof simUserObj.custom_permissions === 'string'
                ? JSON.parse(simUserObj.custom_permissions)
                : simUserObj.custom_permissions;
            }
            sessionUserId = simUserObj.id || null;
            sessionEmail = simUserObj.email || null;
            sessionName = simUserObj.name || null;
          }
        } catch {
          // ignore parse error
        }
      }
    }
  }

  // Allow query param override in development or for preview switching ONLY for verified Super Admin
  const queryRole = request.nextUrl.searchParams.get('role');
  if (queryRole && isRealSuperAdmin) {
    userRole = queryRole;
    userRoles = [queryRole];
  }

  // Refresh roles, leadership assignments, and customPermissions from DB when accessing role/protected routes
  const isProtectedPath = pathname.startsWith('/admin') || pathname.startsWith('/finance') || pathname.startsWith('/payroll');
  const isHodPath = pathname === '/hod' || pathname.startsWith('/hod/');
  const isDeanPath = pathname === '/dean' || pathname.startsWith('/dean/');

  const currentDerivedRoles = getEffectiveRoles({
    role: userRole,
    roles: userRoles,
    managed_faculty_id: managedFacultyId,
    managed_department_ids: managedDeptIds,
  });

  const shouldSyncFromDb =
    (sessionUserId || sessionEmail || user?.email) &&
    ((isProtectedPath && (Object.keys(customPermissions).length === 0 || userRoles.length === 0)) ||
      (isHodPath && !currentDerivedRoles.includes('HOD') && !currentDerivedRoles.includes('SUPER_ADMIN')) ||
      (isDeanPath && !currentDerivedRoles.includes('DEAN') && !currentDerivedRoles.includes('SUPER_ADMIN')));

  if (shouldSyncFromDb) {
    try {
      let query = supabase.from('users').select('id, name, role, roles, email, custom_permissions, managed_faculty_id, managed_department_ids');
      if (
        sessionUserId &&
        !sessionUserId.startsWith('demo-') &&
        !sessionUserId.startsWith('u1111') &&
        !sessionUserId.startsWith('u2222') &&
        !sessionUserId.startsWith('u4444') &&
        !sessionUserId.startsWith('u8888')
      ) {
        query = query.eq('id', sessionUserId);
      } else if (sessionEmail) {
        query = query.ilike('email', sessionEmail);
      } else if (user?.email) {
        query = query.ilike('email', user.email);
      }

      const { data: dbUser, error: dbErr } = await query.maybeSingle();
      if (dbErr) console.warn('Middleware DB query error:', dbErr);
      if (dbUser) {
        if (!userRole) userRole = dbUser.role;
        managedFacultyId = dbUser.managed_faculty_id || managedFacultyId || null;
        if (Array.isArray(dbUser.managed_department_ids)) {
          managedDeptIds = dbUser.managed_department_ids;
        }
        const [{ data: dhRows }, { data: facRow }] = await Promise.all([
          supabase.from('department_heads').select('department_id').eq('user_id', dbUser.id),
          supabase.from('faculties').select('id').eq('dean_user_id', dbUser.id).maybeSingle(),
        ]);
        managedDeptIds = Array.from(
          new Set([
            ...managedDeptIds,
            ...((dhRows || []).map((dh: { department_id: string }) => dh.department_id)),
          ].filter(Boolean))
        );
        if (!managedFacultyId && (facRow as any)?.id) {
          managedFacultyId = (facRow as any).id;
        }
        userRoles = getEffectiveRoles({
          role: dbUser.role,
          roles: dbUser.roles,
          managed_faculty_id: managedFacultyId,
          managed_department_ids: managedDeptIds,
        });

        if (dbUser.custom_permissions && typeof dbUser.custom_permissions === 'object') {
          customPermissions = dbUser.custom_permissions;
        }

        if (isSimulating) {
          const updatedSim = {
            ...(simUserObj || {}),
            id: dbUser.id,
            name: dbUser.name || sessionName,
            email: dbUser.email || sessionEmail,
            role: userRole || dbUser.role,
            roles: userRoles,
            managed_faculty_id: managedFacultyId,
            managed_department_ids: managedDeptIds,
            custom_permissions: customPermissions,
            isSimulation: true,
          };
          supabaseResponse.cookies.set('tius_simulated_user', encodeURIComponent(JSON.stringify(updatedSim)), {
            path: '/',
            maxAge: 86400,
          });
          supabaseResponse.cookies.set('simulated_role', userRole || dbUser.role, {
            path: '/',
            maxAge: 86400,
          });
        } else {
          const updatedSession = {
            id: dbUser.id,
            name: dbUser.name || sessionName,
            email: dbUser.email || sessionEmail || user?.email,
            role: userRole || dbUser.role,
            roles: userRoles,
            managed_faculty_id: managedFacultyId,
            managed_department_ids: managedDeptIds,
            custom_permissions: customPermissions,
            isSimulation: false,
          };
          supabaseResponse.cookies.set('tius_session', encodeURIComponent(JSON.stringify(updatedSession)), {
            path: '/',
            maxAge: 604800,
          });
        }
      }
    } catch (err) {
      console.error('Middleware DB exception:', err);
    }
  }

  const effectiveRoles = getEffectiveRoles({
    role: userRole,
    roles: userRoles,
    managed_faculty_id: managedFacultyId,
    managed_department_ids: managedDeptIds,
  });

  // Default portal destinations per held roles
  const getDefaultPortal = (_role?: string | null): string => {
    if (effectiveRoles.length > 0) {
      return getDefaultPortalForRoles(effectiveRoles);
    }
    return '/login';
  };

  const isAuthenticated = !!(user || (realUserId && realUserRole));

  // 1. Unauthenticated route protection: guest visitors must strictly be redirected to /login
  if (!isAuthenticated) {
    if (pathname === '/login') {
      return supabaseResponse;
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    if (pathname !== '/') {
      url.searchParams.set('returnTo', pathname);
    }
    return NextResponse.redirect(url);
  }

  // 2. Root route handling: Redirect authenticated users to their respective default portal
  if (pathname === '/') {
    const url = request.nextUrl.clone();
    url.pathname = getDefaultPortal(userRole);
    return NextResponse.redirect(url);
  }

  // 3. Login page handling: If already logged in, redirect to default portal
  if (pathname === '/login') {
    const errorParam = request.nextUrl.searchParams.get('error') || request.nextUrl.searchParams.get('denied');
    if (!errorParam) {
      const url = request.nextUrl.clone();
      url.pathname = getDefaultPortal(userRole);
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  // 4. Canonical redirect for legacy /payroll route -> /finance
  if (pathname === '/payroll' || pathname.startsWith('/payroll/')) {
    if (
      effectiveRoles.includes('ACCOUNTANT') ||
      effectiveRoles.includes('SUPER_ADMIN') ||
      customPermissions.can_view_finance
    ) {
      const url = request.nextUrl.clone();
      url.pathname = '/finance';
      return NextResponse.redirect(url);
    } else {
      const url = request.nextUrl.clone();
      url.pathname = getDefaultPortal(userRole);
      return NextResponse.redirect(url);
    }
  }

  // ==============================================================================
  // 5. STRICT ROLE-BASED ACCESS CONTROL & CUSTOM PERMISSION EVALUATION
  // ==============================================================================

  const isFinanceRoute = pathname === '/finance' || pathname.startsWith('/finance/');
  const isTeacherRoute = pathname === '/teacher' || pathname.startsWith('/teacher/');
  const isHodRoute = pathname === '/hod' || pathname.startsWith('/hod/');
  const isCoordinatorRoute = pathname === '/coordinator' || pathname.startsWith('/coordinator/');
  const isDeanRoute = pathname === '/dean' || pathname.startsWith('/dean/');
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  let allowed = false;
  let redirectUrl = getDefaultPortal(userRole);
  let deniedReason = 'role_isolation';

  const isSuperAdmin = effectiveRoles.includes('SUPER_ADMIN');
  const perms = customPermissions || {};

  // Load dynamic role permissions from system_settings for role governance
  let rolePermissions: Record<string, Record<string, boolean>> | null = null;
  if (isAdminRoute || isFinanceRoute || isDeanRoute) {
    try {
      const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/system_settings?select=role_permissions&limit=1`;
      const res = await fetch(url, {
        headers: {
          apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY!}`,
        },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.[0]?.role_permissions && typeof data[0].role_permissions === 'object') {
          rolePermissions = data[0].role_permissions;
        }
      }
    } catch {
      // fallback to defaults if database query fails
    }
  }

  // 1. Finance Route (/finance, /finance/*)
  if (isFinanceRoute) {
    const isArchiveRoute = pathname === '/finance/archive' || pathname.startsWith('/finance/archive/') || pathname.startsWith('/payroll/archive');
    if (isArchiveRoute) {
      const canViewPaymentArchive = resolveEffectivePermissionForRoles('can_view_payment_archive', effectiveRoles, perms, rolePermissions);
      if (canViewPaymentArchive || isSuperAdmin || effectiveRoles.includes('ACCOUNTANT')) {
        allowed = true;
      } else {
        allowed = false;
        redirectUrl = getDefaultPortal(userRole);
        deniedReason = 'role_isolation';
      }
    } else {
      const canViewFinance = resolveEffectivePermissionForRoles('can_view_finance', effectiveRoles, perms, rolePermissions);

      if (
        effectiveRoles.includes('ACCOUNTANT') ||
        isSuperAdmin ||
        canViewFinance
      ) {
        allowed = true;
      } else {
        allowed = false;
        redirectUrl = getDefaultPortal(userRole);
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
      redirectUrl = getDefaultPortal(userRole);
      deniedReason = 'role_isolation';
    }
  }

  // 3. HOD Route (/hod, /hod/*)
  else if (isHodRoute) {
    if (effectiveRoles.includes('HOD') || isSuperAdmin) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = getDefaultPortal(userRole);
      deniedReason = 'role_isolation';
    }
  }

  // 4. Coordinator Route (/coordinator, /coordinator/*)
  else if (isCoordinatorRoute) {
    if (effectiveRoles.includes('COORDINATOR') || isSuperAdmin) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = getDefaultPortal(userRole);
      deniedReason = 'role_isolation';
    }
  }

  // 5. Dean Route (/dean, /dean/*)
  else if (isDeanRoute) {
    if (
      effectiveRoles.includes('DEAN') ||
      effectiveRoles.includes('COORDINATOR') ||
      isSuperAdmin ||
      effectiveRoles.includes('IT_ADMIN') ||
      resolveEffectivePermissionForRoles('can_review_dean_requests', effectiveRoles, perms, rolePermissions)
    ) {
      allowed = true;
    } else {
      allowed = false;
      redirectUrl = getDefaultPortal(userRole);
      deniedReason = 'role_isolation';
    }
  }

  // 6. Admin Routes (/admin, /admin/*) - STRICTLY FOR SUPER_ADMIN & EXPLICIT CUSTOM PERMISSIONS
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
      // Real Super Admin hitting /admin redirects to /admin/roles
      if (isAdminDashboardPath) {
        const url = request.nextUrl.clone();
        url.pathname = '/admin/roles';
        return NextResponse.redirect(url);
      }
      // Super Admin has unrestricted access to all admin routes
      allowed = true;
    } else {
      // For IT_ADMIN and all other roles, evaluate granular effective permissions
      const canManageRoles = effectiveRoles.includes('IT_ADMIN') || resolveEffectivePermissionForRoles('can_manage_roles', effectiveRoles, perms, rolePermissions);
      const canManageSettings = resolveEffectivePermissionForRoles('can_manage_settings', effectiveRoles, perms, rolePermissions);
      const canManageRates = resolveEffectivePermissionForRoles('can_manage_rates', effectiveRoles, perms, rolePermissions);
      const canManageStructure = resolveEffectivePermissionForRoles('can_manage_structure', effectiveRoles, perms, rolePermissions);
      const canAuditLogs = resolveEffectivePermissionForRoles('can_audit_logs', effectiveRoles, perms, rolePermissions);
      const canBatchImport = resolveEffectivePermissionForRoles('can_batch_import', effectiveRoles, perms, rolePermissions);
      const canExportPayroll = resolveEffectivePermissionForRoles('can_export_payroll', effectiveRoles, perms, rolePermissions);
      const canViewDepartments = resolveEffectivePermissionForRoles('can_view_all_departments', effectiveRoles, perms, rolePermissions);

      if (isAdminDashboardPath) {
        const url = request.nextUrl.clone();
        if (canManageRoles || effectiveRoles.includes('IT_ADMIN')) url.pathname = '/admin/roles';
        else if (canManageStructure) url.pathname = '/admin/structure';
        else if (canManageRates) url.pathname = '/admin/rates';
        else if (canAuditLogs) url.pathname = '/admin/audit';
        else if (canManageSettings) url.pathname = '/admin/settings';
        else if (canBatchImport) url.pathname = '/admin/import';
        else if (canExportPayroll) url.pathname = '/admin/reports';
        else url.pathname = getDefaultPortal(userRole);
        return NextResponse.redirect(url);
      }

      if (isRolesPath) {
        allowed = canManageRoles;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isSettingsPath) {
        allowed = canManageSettings;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isRatesPath) {
        allowed = canManageRates;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isStructurePath) {
        allowed = canManageStructure;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isAuditPath) {
        allowed = canAuditLogs;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isImportPath) {
        allowed = canBatchImport;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isReportsPath) {
        allowed = canExportPayroll;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else if (isDepartmentsPath) {
        allowed = canViewDepartments;
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      } else {
        allowed = Object.values(perms).some(Boolean);
        if (!allowed) {
          redirectUrl = getDefaultPortal(userRole);
          deniedReason = 'permission_required';
        }
      }
    }
  } else {
    // Other miscellaneous authenticated routes are allowed
    allowed = true;
  }

  if (!allowed) {
    const url = request.nextUrl.clone();
    url.pathname = redirectUrl;
    url.searchParams.set('denied', deniedReason);
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - images, svg, icons
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
