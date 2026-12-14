import type { Metadata } from 'next';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'TIUS Extra Hours & Payroll Portal | Tishk International University',
  description:
    'Institutional role-based extra teaching hours verification, Department Head review, and central payroll reconciliation portal for Tishk International University - Sulaimani Campus.',
  icons: {
    icon: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w',
  },
};

import { cookies } from 'next/headers';
import { SessionProvider } from '@/lib/context/SessionContext';
import { SidebarProvider } from '@/lib/context/SidebarContext';
import { UserRole, VALID_ROLES } from '@/types/database';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getEffectiveRoles } from '@/lib/utils/roles';

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get('tius_session')?.value;
  const simRoleCookie = cookieStore.get('simulated_role')?.value;
  const simUserCookie = cookieStore.get('tius_simulated_user')?.value;

  let initialRole: UserRole | undefined;
  let initialRealUser: any = null;
  let initialSimulatedUser: any = null;
  let initialIsSimulating = false;
  let initialRolePermissions: Record<string, Record<string, boolean>> | undefined;

  // Concurrently fetch system_settings for SSR permission hydration
  try {
    const admin = createAdminClient();
    const { data: settingsData } = await admin
      .from('system_settings')
      .select('role_permissions')
      .eq('id', 1)
      .maybeSingle();

    if (settingsData?.role_permissions && typeof settingsData.role_permissions === 'object') {
      initialRolePermissions = settingsData.role_permissions;
    }
  } catch {
    // ignore
  }

  if (sessionCookie) {
    try {
      const raw = sessionCookie;
      const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object' && parsed.id && parsed.role) {
        initialRealUser = parsed;
        if (parsed?.role && VALID_ROLES.has(parsed.role)) {
          initialRole = parsed.role as UserRole;
        }
      }
    } catch {
      // ignore parse error
    }
  }

  // If no cookie session, check if a real authenticated Supabase user exists
  if (!initialRealUser) {
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const [{ data: dbUser }, { data: dhRows }, { data: facRow }] = await Promise.all([
          supabase
            .from('users')
            .select('id, name, role, roles, email, academic_title, staff_id, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, department:departments(name)')
            .eq('id', user.id)
            .maybeSingle(),
          supabase.from('department_heads').select('department_id').eq('user_id', user.id),
          supabase.from('faculties').select('id').eq('dean_user_id', user.id).maybeSingle(),
        ]);

        if (dbUser) {
          const managedDeptIds = Array.from(
            new Set([
              ...(dbUser.managed_department_ids || []),
              ...(dhRows || []).map((dh: { department_id: string }) => dh.department_id).filter(Boolean),
            ])
          );
          const managedFacultyId = dbUser.managed_faculty_id || (facRow as any)?.id || null;
          const effectiveRoles = getEffectiveRoles({
            role: dbUser.role,
            roles: dbUser.roles,
            managed_faculty_id: managedFacultyId,
            managed_department_ids: managedDeptIds,
          });

          initialRealUser = {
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
            custom_permissions: dbUser.custom_permissions || {},
            isSimulation: false,
          };
          initialRole = dbUser.role as UserRole;
        }
      }
    } catch {
      // ignore
    }
  }

  // Simulation is strictly gated exclusively to real SUPER_ADMIN
  if (simRoleCookie && initialRealUser?.role === 'SUPER_ADMIN') {
    if (simUserCookie) {
      try {
        const raw = simUserCookie;
        const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
        const parsed = JSON.parse(decoded);
        if (parsed && typeof parsed === 'object') {
          initialSimulatedUser = parsed;
          initialIsSimulating = true;
          if (parsed.role && VALID_ROLES.has(parsed.role)) {
            initialRole = parsed.role as UserRole;
          }
        }
      } catch {
        // ignore parse error
      }
    } else if (VALID_ROLES.has(simRoleCookie)) {
      initialRole = simRoleCookie as UserRole;
      initialIsSimulating = true;
    }
  }

  return (
    <html lang="en" className={`${inter.variable} ${plusJakartaSans.variable}`}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-surface font-body-md text-on-surface antialiased selection:bg-primary selection:text-on-primary">
        <SessionProvider
          initialRole={initialRole}
          initialRealUser={initialRealUser}
          initialSimulatedUser={initialSimulatedUser}
          initialIsSimulating={initialIsSimulating}
          initialRolePermissions={initialRolePermissions}
        >
          <SidebarProvider>
            {children}
          </SidebarProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
