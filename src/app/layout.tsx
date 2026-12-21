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
import { createAdminClient } from '@/lib/supabase/admin';
import { decodeSessionCookieJson, TIUS_SESSION_COOKIE, TIUS_SIM_USER_COOKIE } from '@/lib/auth/token';
import { resolveServerSession } from '@/lib/auth/session';

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(TIUS_SESSION_COOKIE)?.value;
  const simUserCookie = cookieStore.get(TIUS_SIM_USER_COOKIE)?.value;

  let initialRole: UserRole | undefined;
  let initialRealUser: any = null;
  let initialSimulatedUser: any = null;
  let initialIsSimulating = false;
  let initialRolePermissions: Record<string, Record<string, boolean>> | undefined;

  const parsedSession = decodeSessionCookieJson(sessionCookie);
  const parsedSimCookie = decodeSessionCookieJson(simUserCookie);

  try {
    const resolved = await resolveServerSession();
    if (resolved.ok) {
      const { session } = resolved;
      initialRolePermissions = session.rolePermissions;
      initialIsSimulating = session.isSimulated;
      if (VALID_ROLES.has(session.user.role)) {
        initialRole = session.user.role;
      }

      const matchingDisplaySession =
        parsedSession &&
        !parsedSession.isSimulation &&
        (parsedSession.id === session.realUser.id || parsedSession.userId === session.realUser.id)
          ? parsedSession
          : null;

      if (session.isSimulated) {
        initialRealUser = {
          ...(matchingDisplaySession || {}),
          id: session.realUser.id,
          role: session.realUser.role,
          roles: session.realUser.roles,
          isSimulation: false,
        };

        const matchingSimDisplay =
          parsedSimCookie &&
          (parsedSimCookie.id === session.user.id || parsedSimCookie.userId === session.user.id)
            ? parsedSimCookie
            : null;

        initialSimulatedUser = {
          ...(matchingSimDisplay || {}),
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          role: session.user.role,
          roles: session.user.roles,
          roleTitle: (matchingSimDisplay?.roleTitle as string) || session.user.role,
          avatarUrl: (matchingSimDisplay?.avatarUrl as string) || '',
          staffId: (matchingSimDisplay?.staffId as string) || '',
          department_id: session.user.department_id,
          managed_department_ids: session.user.managed_department_ids,
          managed_faculty_id: session.user.managed_faculty_id,
          custom_permissions: session.user.custom_permissions,
          isSimulation: true,
        };
      } else {
        initialRealUser = {
          ...(matchingDisplaySession || {}),
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          role: session.user.role,
          roles: session.user.roles,
          roleTitle: (matchingDisplaySession?.roleTitle as string) || session.user.role,
          avatarUrl: (matchingDisplaySession?.avatarUrl as string) || '',
          staffId: (matchingDisplaySession?.staffId as string) || '',
          department_id: session.user.department_id,
          managed_department_ids: session.user.managed_department_ids,
          managed_faculty_id: session.user.managed_faculty_id,
          custom_permissions: session.user.custom_permissions,
          isSimulation: false,
        };
      }
    }
  } catch {
    // ignore
  }

  // Ensure role permissions are available even on unauthenticated /login render
  if (!initialRolePermissions) {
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
