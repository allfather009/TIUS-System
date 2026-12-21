import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse, type NextRequest } from 'next/server';
import {
  getDefaultPortalForRoles,
  getEffectiveRoles,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';
import {
  AUTH_COOKIE_MAX_AGE,
  AUTH_COOKIE_OPTIONS,
  signAuthToken,
  TIUS_AUTH_COOKIE,
  TIUS_SESSION_COOKIE,
} from '@/lib/auth/token';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');

  // Handle provider error passed in query params
  if (error) {
    console.error('SSO provider callback error:', error, errorDescription);
    const redirectUrl = new URL('/login', origin);
    redirectUrl.searchParams.set('error', 'access_denied');
    redirectUrl.searchParams.set('message', errorDescription || error);
    const response = NextResponse.redirect(redirectUrl);
    response.cookies.delete(TIUS_AUTH_COOKIE);
    response.cookies.delete(TIUS_SESSION_COOKIE);
    return response;
  }

  if (code) {
    const supabase = await createClient();
    const { data: authData, error: authError } = await supabase.auth.exchangeCodeForSession(code);

    if (authError || !authData.session?.user) {
      console.error('OAuth exchange error:', authError);
      const redirectUrl = new URL('/login', origin);
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('message', authError?.message || 'Authentication token exchange failed.');
      const response = NextResponse.redirect(redirectUrl);
      response.cookies.delete(TIUS_AUTH_COOKIE);
      response.cookies.delete(TIUS_SESSION_COOKIE);
      return response;
    }

    const email = authData.session.user.email?.toLowerCase().trim();

    if (!email) {
      await supabase.auth.signOut();
      const redirectUrl = new URL('/login', origin);
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('message', 'Access Denied: No institutional email provided.');
      const response = NextResponse.redirect(redirectUrl);
      response.cookies.delete(TIUS_AUTH_COOKIE);
      response.cookies.delete(TIUS_SESSION_COOKIE);
      return response;
    }

    const admin = createAdminClient();

    // Query the users table via admin client to check the newly authenticated user's role
    const { data: existingUser, error: queryError } = await admin
      .from('users')
      .select(
        'id, email, name, role, roles, is_active, academic_title, staff_id, avatar_url, custom_permissions, department_id, managed_department_ids, managed_faculty_id, department_ids, departments'
      )
      .ilike('email', email)
      .maybeSingle();

    if (queryError) {
      console.error('Error querying users table in callback:', queryError);
    }

    // If user's email doesn't exist in the database, redirect them back to the login page with an access denied error
    if (!existingUser) {
      await supabase.auth.signOut();

      const accessDeniedMessage =
        'Access Denied: Your account is not authorized. Contact the Academic Coordinator.';

      const redirectUrl = new URL('/login', origin);
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('message', accessDeniedMessage);
      redirectUrl.searchParams.set('email', email);

      const response = NextResponse.redirect(redirectUrl);
      response.cookies.delete(TIUS_AUTH_COOKIE);
      response.cookies.delete(TIUS_SESSION_COOKIE);
      return response;
    }

    if (existingUser.is_active === false) {
      await supabase.auth.signOut();

      const redirectUrl = new URL('/login', origin);
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set(
        'message',
        'Access Denied: Your account has been deactivated. Please contact the Directorate of HR.'
      );
      redirectUrl.searchParams.set('email', email);

      const response = NextResponse.redirect(redirectUrl);
      response.cookies.delete(TIUS_AUTH_COOKIE);
      response.cookies.delete(TIUS_SESSION_COOKIE);
      return response;
    }

    const [{ data: dhRows }, { data: facRow }, { data: hodDeptRows }] = await Promise.all([
      admin.from('department_heads').select('department_id').eq('user_id', existingUser.id),
      admin.from('faculties').select('id').eq('dean_user_id', existingUser.id).maybeSingle(),
      admin.from('departments').select('id').eq('hod_id', existingUser.id),
    ]);

    const managedDeptIds = Array.from(
      new Set(
        [
          ...(Array.isArray(existingUser.managed_department_ids)
            ? existingUser.managed_department_ids
            : []),
          ...(dhRows || []).map((dh: { department_id: string }) => dh.department_id),
          ...(hodDeptRows || []).map((d: { id: string }) => d.id),
        ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    );
    const managedFacultyId =
      existingUser.managed_faculty_id ||
      ((facRow as { id?: string | null } | null)?.id ?? null) ||
      null;
    const effectiveRoles = getEffectiveRoles({
      role: existingUser.role,
      roles: existingUser.roles,
      managed_faculty_id: managedFacultyId,
      managed_department_ids: managedDeptIds,
    });
    const primaryRole = resolveCanonicalPrimaryRole(
      effectiveRoles.length > 0 ? effectiveRoles : [existingUser.role || 'TEACHER']
    );

    // Redirect the user to their respective dashboard based on their effective roles
    let destination = getDefaultPortalForRoles(effectiveRoles);

    // If explicit next parameter was provided and doesn't conflict with role barriers
    const explicitNext = searchParams.get('next');
    if (
      explicitNext &&
      explicitNext.startsWith('/') &&
      !explicitNext.startsWith('//') &&
      explicitNext !== '/' &&
      explicitNext !== '/admin' &&
      !(primaryRole !== 'SUPER_ADMIN' && explicitNext.startsWith('/admin/roles'))
    ) {
      destination = explicitNext;
    }

    // Prepare session cookie payload for frontend hydration & SSR middleware
    const sessionPayload = {
      id: existingUser.id,
      userId: existingUser.id,
      name: existingUser.name,
      email: existingUser.email,
      role: primaryRole,
      roles: effectiveRoles.length > 0 ? effectiveRoles : [primaryRole],
      roleTitle: existingUser.academic_title || primaryRole,
      avatarUrl:
        existingUser.avatar_url ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(existingUser.name || 'User')}&background=721c3b&color=fff`,
      staffId: existingUser.staff_id || '',
      departmentName: existingUser.departments?.[0] || '',
      department_id: existingUser.department_id || null,
      managed_department_ids: managedDeptIds,
      managed_faculty_id: managedFacultyId,
      departments: existingUser.departments || [],
      department_ids: existingUser.department_ids || [],
      custom_permissions: existingUser.custom_permissions || {},
      isSimulation: false,
    };

    const authToken = await signAuthToken(existingUser.id);

    const response = NextResponse.redirect(`${origin}${destination}`);
    response.cookies.set(TIUS_AUTH_COOKIE, authToken, AUTH_COOKIE_OPTIONS);
    response.cookies.set(TIUS_SESSION_COOKIE, JSON.stringify(sessionPayload), {
      path: '/',
      httpOnly: false,
      maxAge: AUTH_COOKIE_MAX_AGE,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });

    return response;
  }

  // If no code provided in callback parameters, redirect back to login
  return NextResponse.redirect(`${origin}/login`);
}
