import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  AUTH_COOKIE_MAX_AGE,
  AUTH_COOKIE_OPTIONS,
  constantTimeEqual,
  signAuthToken,
  TIUS_AUTH_COOKIE,
  TIUS_SESSION_COOKIE,
  TIUS_SIM_ROLE_COOKIE,
  TIUS_SIM_USER_COOKIE,
  TIUS_SIM_USER_ID_COOKIE,
} from '@/lib/auth/token';
import { NO_CACHE_HEADERS } from '@/lib/auth/session';
import {
  getDefaultPortalForRoles,
  getEffectiveRoles,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: Request) {
  const isProduction = (process.env.NODE_ENV as string) === 'production';
  if (isProduction) {
    return NextResponse.json(
      { error: 'Direct login is disabled. Use Microsoft 365 SSO.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  try {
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

    const { email, password } = rawBody as { email?: unknown; password?: unknown };

    if (
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string' ||
      password.length === 0
    ) {
      return NextResponse.json(
        { success: false, error: 'Institutional email and password are required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const admin = createAdminClient();

    const { data: userRecord, error: userErr } = await admin
      .from('users')
      .select(
        'id, email, name, role, roles, is_active, academic_title, staff_id, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments, department:departments(name)'
      )
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (userErr) {
      console.error('[POST /api/auth/login] Directory query error:', userErr);
      return NextResponse.json(
        { success: false, error: 'Authentication service unavailable.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!userRecord) {
      return NextResponse.json(
        { success: false, error: 'Invalid institutional email or password.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    if (userRecord.is_active === false) {
      return NextResponse.json(
        { success: false, error: 'Account Deactivated: Contact the Directorate of HR.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Credential verification (never passwordless)
    let authenticated = false;

    // 1. Primary check: Supabase Auth password verification
    try {
      const supabase = await createClient();
      const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (!signInErr && signInData?.user) {
        const authEmail = signInData.user.email?.trim().toLowerCase();
        if (!authEmail || authEmail === cleanEmail) {
          authenticated = true;
        }
      }
    } catch {
      // Fall through to dev-only check
    }

    // 2. Development-only directory fallback when DEV_AUTH_PASSWORD is explicitly configured
    if (!authenticated) {
      const devPassword = process.env.DEV_AUTH_PASSWORD;
      if (
        !isProduction &&
        typeof devPassword === 'string' &&
        devPassword.length > 0 &&
        constantTimeEqual(password, devPassword)
      ) {
        authenticated = true;
      }
    }

    if (!authenticated) {
      return NextResponse.json(
        { success: false, error: 'Invalid institutional email or password.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    // Resolve full DB leadership scopes
    const [{ data: dhRows }, { data: facRow }, { data: hodDeptRows }] = await Promise.all([
      admin.from('department_heads').select('department_id').eq('user_id', userRecord.id),
      admin.from('faculties').select('id').eq('dean_user_id', userRecord.id).maybeSingle(),
      admin.from('departments').select('id').eq('hod_id', userRecord.id),
    ]);

    const managedDeptIds = Array.from(
      new Set(
        [
          ...(Array.isArray(userRecord.managed_department_ids)
            ? userRecord.managed_department_ids
            : []),
          ...(dhRows || []).map((dh: { department_id: string }) => dh.department_id),
          ...(hodDeptRows || []).map((d: { id: string }) => d.id),
        ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    );

    const managedFacultyId =
      userRecord.managed_faculty_id ||
      ((facRow as { id?: string | null } | null)?.id ?? null) ||
      null;

    const effectiveRoles = getEffectiveRoles({
      role: userRecord.role,
      roles: userRecord.roles,
      managed_faculty_id: managedFacultyId,
      managed_department_ids: managedDeptIds,
    });

    const primaryRole = resolveCanonicalPrimaryRole(
      effectiveRoles.length > 0 ? effectiveRoles : [userRecord.role || 'TEACHER']
    );

    const sessionPayload = {
      id: userRecord.id,
      userId: userRecord.id,
      name: userRecord.name,
      email: userRecord.email,
      role: primaryRole,
      roles: effectiveRoles.length > 0 ? effectiveRoles : [primaryRole],
      roleTitle: userRecord.academic_title || primaryRole,
      avatarUrl:
        userRecord.avatar_url ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(userRecord.name || 'User')}&background=e5eeff&color=0b1c30&bold=true`,
      staffId: userRecord.staff_id || '',
      departmentName: (userRecord.department as { name?: string } | null)?.name || '',
      department_id: userRecord.department_id || null,
      managed_department_ids: managedDeptIds,
      managed_faculty_id: managedFacultyId,
      department_ids: userRecord.department_ids || [],
      departments: userRecord.departments || [],
      custom_permissions: userRecord.custom_permissions || {},
      isSimulation: false,
    };

    const redirectTo = getDefaultPortalForRoles(sessionPayload.roles);
    const authToken = await signAuthToken(userRecord.id);

    const response = NextResponse.json(
      {
        success: true,
        redirectTo,
        user: sessionPayload,
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );

    response.cookies.set(TIUS_AUTH_COOKIE, authToken, AUTH_COOKIE_OPTIONS);
    response.cookies.set(TIUS_SESSION_COOKIE, JSON.stringify(sessionPayload), {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      maxAge: AUTH_COOKIE_MAX_AGE,
      secure: isProduction,
    });

    // Clear any stale simulation cookies
    response.cookies.delete(TIUS_SIM_USER_COOKIE);
    response.cookies.delete(TIUS_SIM_ROLE_COOKIE);
    response.cookies.delete(TIUS_SIM_USER_ID_COOKIE);

    return response;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Authentication failed.';
    console.error('[POST /api/auth/login] Exception:', err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
