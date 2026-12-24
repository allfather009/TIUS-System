'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { UserRole, ALL_ROLES, VALID_ROLES } from '@/types/database';
import { createClient } from '@/lib/supabase/client';
import { DEFAULT_ROLE_PERMISSIONS, resolveEffectivePermissionForRoles } from '@/lib/services/systemSettingsService';
import { getDefaultPortalForRoles, getEffectiveRoles, isDualDeanHod } from '@/lib/utils/roles';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roles?: UserRole[];
  roleTitle: string;
  avatarUrl: string;
  staffId: string;
  departmentName?: string;
  department_id?: string | null;
  managed_department_ids?: string[];
  managed_faculty_id?: string | null;
  department_ids?: string[];
  departments?: string[];
  custom_permissions?: Record<string, boolean>;
  isSimulation?: boolean;
  academic_title?: string;
  avatar_url?: string | null;
}

export { ALL_ROLES, VALID_ROLES } from '@/types/database';

interface SessionContextType {
  role: UserRole | null;
  roles: UserRole[];
  hasRole: (role: UserRole) => boolean;
  user: SessionUser | null;
  activeUser: SessionUser | null;
  realUser: SessionUser | null;
  simulatedUser: SessionUser | null;
  isSimulating: boolean;
  isSimulation: boolean;
  activeViewLabel: string;
  isSuperAdmin: boolean;
  rolePermissions: Record<string, Record<string, boolean>>;
  hasPermission: (key: string) => boolean;
  refreshPermissions: () => Promise<void>;
  simulateUser: (user: any) => Promise<void> | void;
  exitSimulation: () => void;
  logout: () => void;
}

const VIEW_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  IT_ADMIN: 'IT Support Admin',
  COORDINATOR: 'Academic Coordinator',
  HOD: 'Head of Department',
  DEAN: 'Dean',
  VICE_DEAN: 'Vice Dean',
  ACCOUNTANT: 'Finance & Payroll',
  TEACHER: 'Teacher',
};

const LEGACY_SESSION_CACHE_KEY = 'tius_session_cache_v1';

function mergeWithDefaultRolePermissions(incoming?: Record<string, Record<string, boolean>> | null) {
  const merged: Record<string, Record<string, boolean>> = {};
  for (const [r, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    merged[r] = { ...perms };
  }
  if (incoming && typeof incoming === 'object') {
    for (const [r, perms] of Object.entries(incoming)) {
      if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
        merged[r] = {
          ...(merged[r] || (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[r] || {}),
          ...perms,
        };
      }
    }
  }
  return merged;
}

const SessionContext = createContext<SessionContextType | undefined>(undefined);

interface SessionProviderProps {
  children: ReactNode;
  initialRole?: UserRole;
  initialSession?: any;
  initialRealUser?: any;
  initialSimulatedUser?: any;
  initialIsSimulating?: boolean;
  initialRolePermissions?: Record<string, Record<string, boolean>>;
}

export function SessionProvider({
  children,
  initialRole,
  initialSession,
  initialRealUser,
  initialSimulatedUser,
  initialIsSimulating,
  initialRolePermissions,
}: SessionProviderProps) {
  const pathname = usePathname();

  // Note: Initial state is strictly initialized from server-provided props to guarantee
  // 100% deterministic initial HTML between SSR and client hydration.
  // Client-only cached storage is synced post-mount inside useEffect to prevent hydration mismatches.

  // 1. Real Authenticated User State (Must never be overwritten by simulation; strictly null for unauthenticated guests)
  const [realUser, setRealUser] = useState<SessionUser | null>(() => {
    if (initialRealUser) return initialRealUser;
    if (initialSession && !initialSession.isSimulation) return initialSession;
    return null;
  });

  // 2. Simulation States
  const [isSimulating, setIsSimulating] = useState<boolean>(() => {
    if (typeof initialIsSimulating === 'boolean') return initialIsSimulating;
    if (initialSimulatedUser) return true;
    if (initialSession?.isSimulation) return true;
    return false;
  });

  const [simulatedUser, setSimulatedUser] = useState<SessionUser | null>(() => {
    if (initialSimulatedUser) return initialSimulatedUser;
    if (initialSession?.isSimulation) return initialSession;
    return null;
  });

  const [customPermissions, setCustomPermissions] = useState<Record<string, boolean>>(() => {
    if (initialSimulatedUser?.custom_permissions) return initialSimulatedUser.custom_permissions;
    if (initialSession?.isSimulation && initialSession?.custom_permissions) return initialSession.custom_permissions;
    if (initialRealUser?.custom_permissions) return initialRealUser.custom_permissions;
    if (initialSession?.custom_permissions) return initialSession.custom_permissions;
    return {};
  });

  const [rolePermissions, setRolePermissions] = useState<Record<string, Record<string, boolean>>>(() => {
    if (initialRolePermissions) {
      return mergeWithDefaultRolePermissions(initialRolePermissions);
    }
    return DEFAULT_ROLE_PERMISSIONS;
  });

  const [role, setRoleState] = useState<UserRole | null>(() => {
    if (initialRole && VALID_ROLES.has(initialRole)) return initialRole;
    if (initialSimulatedUser?.role && VALID_ROLES.has(initialSimulatedUser.role)) return initialSimulatedUser.role;
    if (initialRealUser?.role && VALID_ROLES.has(initialRealUser.role)) return initialRealUser.role;
    return null;
  });

  const applyServerSession = useCallback((payload: any) => {
    if (!payload?.success || !payload?.user) return;

    const freshRolePerms = mergeWithDefaultRolePermissions(payload.rolePermissions);
    const freshRealUser: SessionUser | null = payload.realUser
      ? { ...payload.realUser, isSimulation: false }
      : null;
    const simulating = Boolean(payload.isSimulated);
    const freshActiveUser: SessionUser = {
      ...payload.user,
      custom_permissions:
        payload.user.custom_permissions && typeof payload.user.custom_permissions === 'object'
          ? { ...payload.user.custom_permissions }
          : {},
      isSimulation: simulating,
    };

    const nextPerms: Record<string, boolean> =
      freshActiveUser.custom_permissions && typeof freshActiveUser.custom_permissions === 'object'
        ? { ...freshActiveUser.custom_permissions }
        : {};

    setRolePermissions(freshRolePerms);
    setRealUser(freshRealUser);
    setIsSimulating(simulating);
    setSimulatedUser(simulating ? freshActiveUser : null);
    setCustomPermissions(nextPerms);

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const queryRole = params?.get('role');
    const isRealSuperAdmin =
      freshRealUser?.role === 'SUPER_ADMIN' ||
      (Array.isArray(freshRealUser?.roles) && freshRealUser.roles.includes('SUPER_ADMIN'));

    if (!simulating && isRealSuperAdmin && queryRole && VALID_ROLES.has(queryRole)) {
      setRoleState(queryRole as UserRole);
    } else if (freshActiveUser.role && VALID_ROLES.has(freshActiveUser.role)) {
      setRoleState(freshActiveUser.role);
    } else {
      setRoleState(null);
    }
  }, []);

  const syncSessionFromServer = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch('/api/auth/session', {
          cache: 'no-store',
          signal,
        });

        if (signal?.aborted) return;

        if (res.status === 401) {
          setRealUser(null);
          setSimulatedUser(null);
          setIsSimulating(false);
          setRoleState(null);
          setCustomPermissions({});
          return;
        }

        if (!res.ok) return;
        const json = await res.json();
        if (signal?.aborted) return;
        applyServerSession(json);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        console.error('Failed to sync session from server:', err);
      }
    },
    [applyServerSession]
  );

  // Re-verify fresh server session and permissions on demand
  const refreshPermissions = useCallback(async () => {
    await syncSessionFromServer();
  }, [syncSessionFromServer]);

  const [prevPathname, setPrevPathname] = useState(pathname);

  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    // If navigating back to /admin/roles, make sure role is SUPER_ADMIN if real user is Super Admin
    if (pathname.startsWith('/admin/roles') && !isSimulating && realUser?.role === 'SUPER_ADMIN') {
      setRoleState('SUPER_ADMIN');
    }
  }

  // Synchronize authoritative server session & permissions on mount and on every route change
  useEffect(() => {
    const controller = new AbortController();
    syncSessionFromServer(controller.signal);
    return () => {
      controller.abort();
    };
  }, [pathname, syncSessionFromServer]);

  /**
   * Safe Simulate User handler:
   * 1. Fetches target user record (with custom_permissions) and managed departments from database concurrently
   * 2. Sets target user as activeUser while leaving realUser (Super Admin) intact
   * 3. Sets temporary simulation cookies (tius_simulated_user, simulated_role, simulated_user_id)
   * 4. NEVER overwrites or touches tius_session or real JWT
   * 5. Sets isSimulating = true to render orange banner
   */
  const simulateUser = async (targetUser: any) => {
    // Strictly gate this feature so it ONLY functions when the logged-in user's real base role is SUPER_ADMIN
    if (realUser?.role !== 'SUPER_ADMIN') {
      console.warn('Simulation feature is exclusively restricted to Super Admin only.');
      return;
    }

    try {
      const supabase = createClient();
      let targetRecord = targetUser;

      if (targetUser?.id && !targetUser.id.startsWith('demo-')) {
        const [userRes, deptHeadsRes, facRes] = await Promise.all([
          supabase
            .from('users')
            .select('id, name, role, roles, email, academic_title, staff_id, hourly_rate, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, department:departments(name)')
            .eq('id', targetUser.id)
            .maybeSingle(),
          supabase
            .from('department_heads')
            .select('department_id')
            .eq('user_id', targetUser.id),
          supabase
            .from('faculties')
            .select('id')
            .eq('dean_user_id', targetUser.id)
            .maybeSingle(),
        ]);

        if (userRes.data) {
          const managedDeptIds = Array.from(
            new Set([
              ...(userRes.data.managed_department_ids || []),
              ...(deptHeadsRes.data || []).map((dh: { department_id: string }) => dh.department_id).filter(Boolean),
            ])
          );
          const managedFacultyId = userRes.data.managed_faculty_id || (facRes.data as any)?.id || null;
          targetRecord = {
            ...targetUser,
            ...userRes.data,
            managed_department_ids: managedDeptIds,
            managed_faculty_id: managedFacultyId,
          };
        }
      }

      const userPerms =
        targetRecord.custom_permissions && typeof targetRecord.custom_permissions === 'object'
          ? targetRecord.custom_permissions
          : {};

      const effectiveRoles = getEffectiveRoles(targetRecord);

      const simData: SessionUser = {
        id: targetRecord.id,
        name: targetRecord.name,
        email: targetRecord.email,
        role: targetRecord.role as UserRole,
        roles: effectiveRoles,
        roleTitle: targetRecord.academic_title || targetRecord.role,
        avatarUrl: targetRecord.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(targetRecord.name)}&background=e5eeff&color=0b1c30&bold=true`,
        staffId: targetRecord.staff_id || '',
        departmentName: (targetRecord.department as any)?.name || targetRecord.departmentName || '',
        department_id: targetRecord.department_id || null,
        managed_department_ids: targetRecord.managed_department_ids || [],
        managed_faculty_id: targetRecord.managed_faculty_id || null,
        department_ids: targetRecord.department_ids || [],
        departments: targetRecord.departments || [],
        custom_permissions: userPerms,
        isSimulation: true,
      };

      // Set simulation state in context
      setSimulatedUser(simData);
      setIsSimulating(true);
      setRoleState(simData.role);
      setCustomPermissions(userPerms);

      // Set dedicated simulation cookies WITHOUT touching primary tius_session!
      if (typeof document !== 'undefined') {
        document.cookie = `tius_simulated_user=${encodeURIComponent(JSON.stringify(simData))}; path=/; max-age=86400; SameSite=Lax`;
        document.cookie = `simulated_role=${encodeURIComponent(simData.role)}; path=/; max-age=86400; SameSite=Lax`;
        document.cookie = `simulated_user_id=${encodeURIComponent(simData.id)}; path=/; max-age=86400; SameSite=Lax`;

        try {
          localStorage.setItem('tius_simulated_user', JSON.stringify(simData));
          localStorage.setItem('simulated_role', simData.role);
          localStorage.setItem('simulated_user_id', simData.id);
        } catch {}

        // Navigate to simulated user's corresponding portal
        const dest = getDefaultPortalForRoles(effectiveRoles);
        window.location.href = dest;
      }
    } catch (err) {
      console.error('Failed to simulate user:', err);
    }
  };

  /**
   * Safe Exit Simulation handler:
   * 1. Clears temporary simulatedUser cookies and storage
   * 2. Reverts activeUser back to realUser (Super Admin)
   * 3. Sets isSimulating = false
   * 4. Forcefully pushes back to /admin/roles
   */
  const exitSimulation = () => {
    // 1. Clear simulation cookies
    if (typeof document !== 'undefined') {
      document.cookie = 'tius_simulated_user=; path=/; max-age=0; SameSite=Lax';
      document.cookie = 'simulated_role=; path=/; max-age=0; SameSite=Lax';
      document.cookie = 'simulated_user_id=; path=/; max-age=0; SameSite=Lax';
      try {
        localStorage.removeItem('tius_simulated_user');
        localStorage.removeItem('simulated_role');
        localStorage.removeItem('simulated_user_id');
      } catch {}
    }

    // 2. Revert state back to real authenticated Super Admin
    setIsSimulating(false);
    setSimulatedUser(null);
    if (realUser) {
      setRoleState(realUser.role);
      setCustomPermissions(realUser.custom_permissions || {});
    }

    // 3. Forcefully push back to /admin/roles
    if (typeof window !== 'undefined') {
      window.location.href = '/admin/roles';
    }
  };

  const logout = () => {
    if (typeof document !== 'undefined') {
      document.cookie = 'tius_session=; path=/; max-age=0; SameSite=Lax';
      document.cookie = 'tius_simulated_user=; path=/; max-age=0; SameSite=Lax';
      document.cookie = 'simulated_role=; path=/; max-age=0; SameSite=Lax';
      document.cookie = 'simulated_user_id=; path=/; max-age=0; SameSite=Lax';
      try {
        localStorage.removeItem('tius_session_role');
        localStorage.removeItem('tius_session_email');
        localStorage.removeItem('tius_custom_permissions');
        localStorage.removeItem('tius_simulated_user');
        localStorage.removeItem('simulated_role');
        localStorage.removeItem('simulated_user_id');
      } catch {}
      try {
        sessionStorage.removeItem(LEGACY_SESSION_CACHE_KEY);
      } catch {}
      window.location.replace('/auth/signout');
    }
  };

  // Active user being displayed in the UI:
  // If simulating: target user; otherwise: real authenticated user (or null for guests)
  const activeUser: SessionUser | null = isSimulating && simulatedUser
    ? {
        ...simulatedUser,
        role: simulatedUser.role,
        custom_permissions: { ...customPermissions },
        isSimulation: true,
      }
    : realUser
    ? {
        ...realUser,
        role: realUser.role,
        custom_permissions: { ...customPermissions },
        isSimulation: false,
      }
    : null;

  // Alias user to activeUser for backward compatibility across all existing components
  const user = activeUser;
  const activeRoles = getEffectiveRoles(user || (role ? { role } : null));
  const hasRole = (targetRole: UserRole): boolean => activeRoles.includes(targetRole);
  const activeViewLabel =
    isDualDeanHod(user)
      ? 'Dean & HoD'
      : role
      ? VIEW_LABELS[role] || role
      : '';
  const isSuperAdmin = !isSimulating && realUser?.role === 'SUPER_ADMIN';

  const hasPermission = (permissionKey: string): boolean => {
    if (!user && !realUser) return false;
    // 1. SUPER_ADMIN is always true for everything (including simulator)
    if (
      !isSimulating &&
      (realUser?.role === 'SUPER_ADMIN' ||
        realUser?.roles?.includes('SUPER_ADMIN') ||
        user?.role === 'SUPER_ADMIN' ||
        activeRoles.includes('SUPER_ADMIN'))
    ) {
      return true;
    }
    // HARD RULE: The Portal/Role Simulator must NEVER be toggleable or accessible to IT_ADMIN or any other role
    if (
      permissionKey === 'can_simulate_roles' ||
      permissionKey === 'simulator' ||
      permissionKey === 'role_simulator'
    ) {
      return false;
    }
    const rolesToEvaluate = activeRoles.length > 0 ? activeRoles : role ? [role] : [];
    if (rolesToEvaluate.length === 0) return false;
    return resolveEffectivePermissionForRoles(
      permissionKey,
      rolesToEvaluate,
      customPermissions,
      rolePermissions
    );
  };

  return (
    <SessionContext.Provider
      value={{
        role,
        roles: activeRoles,
        hasRole,
        user,
        activeUser,
        realUser,
        simulatedUser,
        isSimulating,
        isSimulation: isSimulating,
        activeViewLabel,
        isSuperAdmin,
        rolePermissions,
        hasPermission,
        refreshPermissions,
        simulateUser,
        exitSimulation,
        logout,
      }}
    >
      {isSimulating && realUser?.role === 'SUPER_ADMIN' && activeUser && (
        <div className="fixed top-0 left-0 right-0 h-10 bg-amber-500 text-white flex items-center justify-center font-semibold text-sm shadow-md z-[99999] px-4">
          <span className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
            <span>
              You are currently simulating{' '}
              <strong className="font-extrabold underline decoration-white/60">{activeUser.name}</strong>&apos;s portal ({activeRoles.join(' + ')}).
            </span>
          </span>
          <button
            onClick={exitSimulation}
            className="ml-4 px-3.5 py-1 bg-white text-amber-700 rounded-full text-xs font-bold hover:bg-amber-50 shadow-sm transition-all cursor-pointer flex items-center gap-1 active:scale-95"
          >
            Exit Simulation
          </button>
        </div>
      )}
      <div
        data-simulating={
          isSimulating && realUser?.role === 'SUPER_ADMIN' && activeUser ? 'true' : undefined
        }
      >
        {children}
      </div>
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextType {
  const context = useContext(SessionContext);
  if (!context) {
    // Graceful fallback for components used outside provider or for unauthenticated guests
    return {
      role: null,
      roles: [],
      hasRole: () => false,
      user: null,
      activeUser: null,
      realUser: null,
      simulatedUser: null,
      isSimulating: false,
      isSimulation: false,
      activeViewLabel: '',
      isSuperAdmin: false,
      rolePermissions: DEFAULT_ROLE_PERMISSIONS,
      hasPermission: () => false,
      refreshPermissions: async () => {},
      simulateUser: () => {},
      exitSimulation: () => {},
      logout: () => {},
    };
  }
  return context;
}
