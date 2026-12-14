'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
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

const SESSION_CACHE_KEY = 'tius_session_cache_v1';

interface CachedSessionPayload {
  realUser: SessionUser | null;
  simulatedUser: SessionUser | null;
  isSimulating: boolean;
  role: UserRole | null;
  customPermissions: Record<string, boolean>;
  rolePermissions: Record<string, Record<string, boolean>>;
}

function getInitialCachedSession(): CachedSessionPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveCachedSession(payload: Partial<CachedSessionPayload>) {
  if (typeof window === 'undefined') return;
  try {
    const existing = getInitialCachedSession() || {
      realUser: null,
      simulatedUser: null,
      isSimulating: false,
      role: null,
      customPermissions: {},
      rolePermissions: DEFAULT_ROLE_PERMISSIONS,
    };
    const updated = { ...existing, ...payload };
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(updated));
  } catch {}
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

  const mergeWithDefaultRolePermissions = (incoming?: Record<string, Record<string, boolean>> | null) => {
    const merged: Record<string, Record<string, boolean>> = {};
    for (const [r, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      merged[r] = { ...perms };
    }
    if (incoming && typeof incoming === 'object') {
      for (const [r, perms] of Object.entries(incoming)) {
        merged[r] = {
          ...(merged[r] || (DEFAULT_ROLE_PERMISSIONS as any)[r] || {}),
          ...(perms as Record<string, boolean>),
        };
      }
    }
    return merged;
  };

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

  // Re-verify system role permissions in background without blocking
  const refreshPermissions = async () => {
    try {
      const targetUserId = isSimulating ? simulatedUser?.id : realUser?.id;
      const supabase = createClient();

      // Parallel fetch: system settings + user custom_permissions + department_heads + faculties
      const isLiveUuid =
        targetUserId &&
        !targetUserId.startsWith('demo-') &&
        !targetUserId.startsWith('u1111') &&
        !targetUserId.startsWith('u8888');

      const [settingsRes, userRes, deptHeadsRes, facRes] = await Promise.all([
        fetch('/api/system-settings', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        isLiveUuid
          ? supabase
              .from('users')
              .select('role, roles, custom_permissions, managed_department_ids, managed_faculty_id')
              .eq('id', targetUserId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        isLiveUuid
          ? supabase.from('department_heads').select('department_id').eq('user_id', targetUserId)
          : Promise.resolve({ data: null }),
        isLiveUuid
          ? supabase.from('faculties').select('id').eq('dean_user_id', targetUserId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      if (settingsRes?.success && settingsRes.data?.role_permissions) {
        const merged = mergeWithDefaultRolePermissions(settingsRes.data.role_permissions);
        setRolePermissions(merged);
        saveCachedSession({ rolePermissions: merged });
      }

      if (userRes?.data) {
        const freshPerms: Record<string, boolean> =
          userRes.data.custom_permissions && typeof userRes.data.custom_permissions === 'object'
            ? userRes.data.custom_permissions
            : {};

        const managedDeptIds = Array.from(
          new Set([
            ...(userRes.data.managed_department_ids || []),
            ...(deptHeadsRes.data || []).map((dh: { department_id: string }) => dh.department_id).filter(Boolean),
          ])
        );
        const managedFacultyId = userRes.data.managed_faculty_id || (facRes.data as any)?.id || null;
        const effectiveRoles = getEffectiveRoles({
          role: userRes.data.role,
          roles: userRes.data.roles,
          managed_faculty_id: managedFacultyId,
          managed_department_ids: managedDeptIds,
        });

        setCustomPermissions(freshPerms);

        if (isSimulating && simulatedUser) {
          const updated = {
            ...simulatedUser,
            role: (userRes.data.role as UserRole) || simulatedUser.role,
            roles: effectiveRoles,
            custom_permissions: freshPerms,
            managed_department_ids: managedDeptIds,
            managed_faculty_id: managedFacultyId,
          };
          setSimulatedUser(updated);
          saveCachedSession({ simulatedUser: updated, customPermissions: freshPerms });
        } else if (realUser) {
          const updated = {
            ...realUser,
            role: (userRes.data.role as UserRole) || realUser.role,
            roles: effectiveRoles,
            custom_permissions: freshPerms,
            managed_department_ids: managedDeptIds,
            managed_faculty_id: managedFacultyId,
          };
          setRealUser(updated);
          saveCachedSession({ realUser: updated, customPermissions: freshPerms });
        }
      }
    } catch (err) {
      console.error('Failed to refresh permissions:', err);
    }
  };

  const [prevPathname, setPrevPathname] = useState(pathname);

  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    // If navigating back to /admin/roles, make sure role is SUPER_ADMIN if real user is Super Admin
    if (pathname.startsWith('/admin/roles') && !isSimulating && realUser?.role === 'SUPER_ADMIN') {
      setRoleState('SUPER_ADMIN');
    }
  }

  // Synchronize client session, cookies, and database state on mount & route changes
  // Runs in the background without blocking navigation
  useEffect(() => {
    // 0. Post-mount hydration safety: restore fresh role permissions
    if (initialRolePermissions) {
      const merged = mergeWithDefaultRolePermissions(initialRolePermissions);
      setRolePermissions(merged);
      saveCachedSession({ rolePermissions: merged });
    } else {
      const cached = getInitialCachedSession();
      if (cached?.rolePermissions) {
        setRolePermissions(mergeWithDefaultRolePermissions(cached.rolePermissions));
      }
    }

    // 1. URL search params override (dev/preview testing)
    const params = new URLSearchParams(window.location.search);
    const queryRole = params.get('role');

    // 2. Parse primary session cookie (real user)
    const cookieMatch = document.cookie.match(/tius_session=([^;]+)/);
    let parsedRealUser: any = null;
    if (cookieMatch) {
      try {
        const raw = cookieMatch[1];
        const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
        const session = JSON.parse(decoded);
        if (session && typeof session === 'object' && !session.isSimulation && session.id && session.role) {
          parsedRealUser = session;
          setRealUser((prev) => ({
            ...(prev || {}),
            ...session,
            isSimulation: false,
          }));
        }
      } catch {
        // ignore parse error
      }
    }

    // Unauthenticated guest check: if no real user in cookie, state, or initial props, remain strictly null
    if (!parsedRealUser && !initialRealUser && !realUser) {
      setRealUser(null);
      setRoleState(null);
      setIsSimulating(false);
      setSimulatedUser(null);
      return;
    }

    const effectiveRealRole = parsedRealUser?.role || realUser?.role;
    const isSuperAdminReal = effectiveRealRole === 'SUPER_ADMIN';

    if (queryRole && VALID_ROLES.has(queryRole) && isSuperAdminReal) {
      setRoleState(queryRole as UserRole);
      return;
    }

    // 3. Parse simulation cookies (ONLY valid if real user is Super Admin)
    const simCookieMatch = document.cookie.match(/tius_simulated_user=([^;]+)/);
    const simRoleMatch = document.cookie.match(/simulated_role=([^;]+)/);
    let parsedSimUser: SessionUser | null = null;
    if (simCookieMatch) {
      try {
        const raw = simCookieMatch[1];
        const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
        const sim = JSON.parse(decoded);
        if (sim && typeof sim === 'object' && sim.id && sim.role) {
          parsedSimUser = sim;
        }
      } catch {
        // ignore parse error
      }
    }

    if (isSuperAdminReal && (parsedSimUser || simRoleMatch)) {
      setIsSimulating(true);
      if (parsedSimUser) {
        setSimulatedUser(parsedSimUser);
        if (parsedSimUser.role && VALID_ROLES.has(parsedSimUser.role)) {
          setRoleState(parsedSimUser.role as UserRole);
        }
        if (parsedSimUser.custom_permissions) {
          setCustomPermissions(parsedSimUser.custom_permissions);
        }
      } else if (simRoleMatch) {
        const r = simRoleMatch[1] as UserRole;
        if (VALID_ROLES.has(r)) {
          setRoleState(r);
        }
      }
    } else {
      setIsSimulating(false);
      setSimulatedUser(null);
      if (parsedRealUser?.role && VALID_ROLES.has(parsedRealUser.role)) {
        setRoleState(parsedRealUser.role as UserRole);
      }
      if (parsedRealUser?.custom_permissions) {
        setCustomPermissions(parsedRealUser.custom_permissions);
      }
    }

    // 4. Background re-verification: fetch user profile, managed departments, and system settings concurrently
    async function syncPermissionsFromSupabase() {
      try {
        const supabase = createClient();

        // Concurrently initiate auth & settings check
        const [authDataRes, settingsRes] = await Promise.all([
          supabase.auth.getUser(),
          fetch('/api/system-settings', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);

        if (settingsRes?.success && settingsRes.data?.role_permissions) {
          const merged = mergeWithDefaultRolePermissions(settingsRes.data.role_permissions);
          setRolePermissions(merged);
          saveCachedSession({ rolePermissions: merged });
        }

        // A. If currently simulating, fetch fresh permissions & managed departments for simulated target user
        if (isSuperAdminReal && (parsedSimUser || simCookieMatch)) {
          const targetSimId = parsedSimUser?.id || simulatedUser?.id;
          const targetSimEmail = parsedSimUser?.email || simulatedUser?.email;

          if (targetSimId || targetSimEmail) {
            let userQuery = supabase
              .from('users')
              .select('id, name, role, roles, email, academic_title, staff_id, hourly_rate, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, department:departments(name)');

            const isLiveSimUuid =
              targetSimId && !targetSimId.startsWith('demo-') && !targetSimId.startsWith('u1111') && !targetSimId.startsWith('u8888');
            if (isLiveSimUuid) {
              userQuery = userQuery.eq('id', targetSimId);
            } else if (targetSimEmail) {
              userQuery = userQuery.ilike('email', targetSimEmail);
            }

            // Fetch user profile, department_heads, and faculties in parallel
            const [userRes, deptHeadsRes, facRes] = await Promise.all([
              userQuery.maybeSingle(),
              isLiveSimUuid
                ? supabase.from('department_heads').select('department_id').eq('user_id', targetSimId)
                : Promise.resolve({ data: null }),
              isLiveSimUuid
                ? supabase.from('faculties').select('id').eq('dean_user_id', targetSimId).maybeSingle()
                : Promise.resolve({ data: null }),
            ]);

            const dbUser = userRes.data;
            if (dbUser) {
              const fetchedPerms: Record<string, boolean> =
                dbUser.custom_permissions && typeof dbUser.custom_permissions === 'object'
                  ? dbUser.custom_permissions
                  : {};

              const managedDeptIds = Array.from(
                new Set([
                  ...(dbUser.managed_department_ids || []),
                  ...(deptHeadsRes.data || []).map((dh: { department_id: string }) => dh.department_id).filter(Boolean),
                ])
              );
              const managedFacultyId = dbUser.managed_faculty_id || (facRes.data as any)?.id || null;
              const effectiveRoles = getEffectiveRoles({
                role: dbUser.role,
                roles: dbUser.roles,
                managed_faculty_id: managedFacultyId,
                managed_department_ids: managedDeptIds,
              });

              setCustomPermissions(fetchedPerms);

              const updatedSim: SessionUser = {
                id: dbUser.id,
                name: dbUser.name,
                email: dbUser.email,
                role: dbUser.role as UserRole,
                roles: effectiveRoles,
                roleTitle: dbUser.academic_title || dbUser.role,
                academic_title: dbUser.academic_title || undefined,
                avatarUrl: dbUser.avatar_url || '',
                avatar_url: dbUser.avatar_url || null,
                staffId: dbUser.staff_id || '',
                departmentName: (dbUser.department as any)?.name || '',
                department_id: dbUser.department_id || null,
                managed_department_ids: managedDeptIds,
                managed_faculty_id: managedFacultyId,
                department_ids: dbUser.department_ids || [],
                departments: dbUser.departments || [],
                custom_permissions: fetchedPerms,
                isSimulation: true,
              };

              setSimulatedUser(updatedSim);
              setRoleState(dbUser.role as UserRole);

              saveCachedSession({
                simulatedUser: updatedSim,
                isSimulating: true,
                role: dbUser.role as UserRole,
                customPermissions: fetchedPerms,
              });

              // Update temporary simulation cookies ONLY (leave tius_session untouched!)
              document.cookie = `tius_simulated_user=${encodeURIComponent(JSON.stringify(updatedSim))}; path=/; max-age=86400; SameSite=Lax`;
              document.cookie = `simulated_role=${encodeURIComponent(dbUser.role)}; path=/; max-age=86400; SameSite=Lax`;
            }
          }
          return;
        }

        // B. If not simulating: Sync real user's permissions and session ONLY if verified user exists
        let targetId: string | null = parsedRealUser?.id || realUser?.id || null;
        let targetEmail: string | null = parsedRealUser?.email || realUser?.email || null;

        if (authDataRes.data?.user?.email) targetEmail = authDataRes.data.user.email;
        if (authDataRes.data?.user?.id && !targetId) targetId = authDataRes.data.user.id;

        // If not authenticated, DO NOT query or persist any session
        if (!targetId && !targetEmail) {
          return;
        }

        let query = supabase
          .from('users')
          .select('id, name, role, roles, email, academic_title, staff_id, hourly_rate, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, department:departments(name)');

        const isLiveRealUuid =
          targetId && !targetId.startsWith('demo-') && !targetId.startsWith('u1111') && !targetId.startsWith('u8888');
        if (isLiveRealUuid) {
          query = query.eq('id', targetId);
        } else if (targetEmail) {
          query = query.ilike('email', targetEmail);
        }

        // Fetch user profile, relational department_heads, and faculty leadership in parallel
        const [userRes, deptHeadsRes, facRes] = await Promise.all([
          query.maybeSingle(),
          isLiveRealUuid
            ? supabase.from('department_heads').select('department_id').eq('user_id', targetId)
            : Promise.resolve({ data: null }),
          isLiveRealUuid
            ? supabase.from('faculties').select('id').eq('dean_user_id', targetId).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        const dbUser = userRes.data;
        if (dbUser) {
          const fetchedPerms: Record<string, boolean> =
            dbUser.custom_permissions && typeof dbUser.custom_permissions === 'object'
              ? dbUser.custom_permissions
              : {};

          const managedDeptIds = Array.from(
            new Set([
              ...(dbUser.managed_department_ids || []),
              ...(deptHeadsRes.data || []).map((dh: { department_id: string }) => dh.department_id).filter(Boolean),
            ])
          );
          const managedFacultyId = dbUser.managed_faculty_id || (facRes.data as any)?.id || null;
          const effectiveRoles = getEffectiveRoles({
            role: dbUser.role,
            roles: dbUser.roles,
            managed_faculty_id: managedFacultyId,
            managed_department_ids: managedDeptIds,
          });

          setCustomPermissions(fetchedPerms);

          const updatedReal: SessionUser = {
            id: dbUser.id,
            name: dbUser.name,
            email: dbUser.email,
            role: dbUser.role as UserRole,
            roles: effectiveRoles,
            roleTitle: dbUser.academic_title || dbUser.role,
            academic_title: dbUser.academic_title || undefined,
            avatarUrl: dbUser.avatar_url || '',
            avatar_url: dbUser.avatar_url || null,
            staffId: dbUser.staff_id || '',
            departmentName: (dbUser.department as any)?.name || '',
            department_id: dbUser.department_id || null,
            managed_department_ids: managedDeptIds,
            managed_faculty_id: managedFacultyId,
            department_ids: dbUser.department_ids || [],
            departments: dbUser.departments || [],
            custom_permissions: fetchedPerms,
            isSimulation: false,
          };

          setRealUser(updatedReal);
          if (!isSimulating && VALID_ROLES.has(dbUser.role)) {
            setRoleState(dbUser.role as UserRole);
          }

          saveCachedSession({
            realUser: updatedReal,
            role: !isSimulating ? (dbUser.role as UserRole) : undefined,
            customPermissions: fetchedPerms,
          });

          // Sync updated real session to tius_session cookie
          document.cookie = `tius_session=${encodeURIComponent(JSON.stringify(updatedReal))}; path=/; max-age=604800; SameSite=Lax`;
          try {
            localStorage.setItem('tius_session_role', dbUser.role);
            localStorage.setItem('tius_session_email', dbUser.email);
            localStorage.setItem('tius_custom_permissions', JSON.stringify(fetchedPerms));
          } catch {}
        }
      } catch (err) {
        // ignore background network error
      }
    }

    syncPermissionsFromSupabase();
  }, [pathname]);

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

      saveCachedSession({
        simulatedUser: simData,
        isSimulating: true,
        role: simData.role,
        customPermissions: userPerms,
      });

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

    saveCachedSession({
      simulatedUser: null,
      isSimulating: false,
      role: realUser ? realUser.role : null,
      customPermissions: realUser?.custom_permissions || {},
    });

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
        sessionStorage.removeItem(SESSION_CACHE_KEY);
      } catch {}
      try {
        const supabase = createClient();
        supabase.auth.signOut();
      } catch {}
      window.location.replace('/login');
    }
  };

  // Active user being displayed in the UI:
  // If simulating: target user; otherwise: real authenticated user (or null for guests)
  const activeUser: SessionUser | null = isSimulating && simulatedUser
    ? {
        ...simulatedUser,
        role: simulatedUser.role,
        custom_permissions: {
          ...(customPermissions || {}),
          ...(simulatedUser.custom_permissions || {}),
        },
        isSimulation: true,
      }
    : realUser
    ? {
        ...realUser,
        role: realUser.role,
        custom_permissions: {
          ...(customPermissions || {}),
          ...(realUser.custom_permissions || {}),
        },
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
    if (!isSimulating && (realUser?.role === 'SUPER_ADMIN' || user?.role === 'SUPER_ADMIN')) {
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
      user?.custom_permissions || customPermissions,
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
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            You are currently simulating <strong className="font-extrabold underline decoration-white/60">{activeUser.name}</strong>'s portal ({activeRoles.join(' + ')}).
          </span>
          <button
            onClick={exitSimulation}
            className="ml-4 px-3.5 py-1 bg-white text-amber-700 rounded-full text-xs font-bold hover:bg-amber-50 shadow-sm transition-all cursor-pointer flex items-center gap-1 active:scale-95"
          >
            Exit Simulation
          </button>
        </div>
      )}
      {children}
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
