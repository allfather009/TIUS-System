import { NextRequest, NextResponse } from 'next/server';
import { NO_CACHE_HEADERS, resolveServerSession, VerifiedServerSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function formatSessionUser(
  source: VerifiedServerSession['user'] | VerifiedServerSession['realUser'],
  isSimulation: boolean
) {
  const name = source.name || source.email || 'User';
  return {
    id: source.id,
    name,
    email: source.email || '',
    role: source.role,
    roles: source.roles,
    roleTitle: source.academic_title || source.role,
    academic_title: source.academic_title || undefined,
    avatarUrl: source.avatar_url || '',
    avatar_url: source.avatar_url || null,
    staffId: source.staff_id || '',
    staff_id: source.staff_id || null,
    departmentName: source.departmentName || '',
    department_id: source.department_id ?? null,
    managed_department_ids: source.managed_department_ids || [],
    managed_faculty_id: source.managed_faculty_id ?? null,
    department_ids: source.department_ids || [],
    departments: source.departments || [],
    custom_permissions: source.custom_permissions || {},
    isSimulation,
  };
}

export async function GET(req: NextRequest) {
  const resolved = await resolveServerSession(req);
  if (!resolved.ok) {
    return NextResponse.json(
      { success: false, error: resolved.error },
      { status: resolved.status, headers: NO_CACHE_HEADERS }
    );
  }

  const { session } = resolved;

  return NextResponse.json(
    {
      success: true,
      user: formatSessionUser(session.user, session.isSimulated),
      realUser: formatSessionUser(session.realUser, false),
      isSimulated: session.isSimulated,
      rolePermissions: session.rolePermissions,
    },
    { status: 200, headers: NO_CACHE_HEADERS }
  );
}
