import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import {
  getEffectiveRoles,
  normalizeRolesArray,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';
import { UserRole } from '@/types/database';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const isGlobalViewer =
      session.user.roles.some((r) =>
        ['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'ACCOUNTANT'].includes(r)
      ) ||
      hasEffectivePermission(session, 'can_manage_roles') ||
      hasEffectivePermission(session, 'can_manage_structure') ||
      hasEffectivePermission(session, 'can_view_all_departments');

    const isHod = !isGlobalViewer && session.user.roles.includes('HOD');

    if (!isGlobalViewer && !isHod) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Insufficient permissions to view the staff directory.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const [{ data, error }, { data: faculties }, { data: deptHeads }] = await Promise.all([
      admin.from('users').select('*, department:departments(*)').order('name'),
      admin.from('faculties').select('id, dean_user_id').not('dean_user_id', 'is', null),
      admin.from('department_heads').select('user_id, department_id'),
    ]);

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    const facByDeanId = new Map<string, string>();
    (faculties || []).forEach((f: { id: string; dean_user_id: string | null }) => {
      if (f.dean_user_id) facByDeanId.set(f.dean_user_id, f.id);
    });

    const dhByUserId = new Map<string, string[]>();
    (deptHeads || []).forEach((dh: { user_id: string; department_id: string }) => {
      const list = dhByUserId.get(dh.user_id) || [];
      if (dh.department_id && !list.includes(dh.department_id)) list.push(dh.department_id);
      dhByUserId.set(dh.user_id, list);
    });

    const enriched = (data || []).map((u: any) => {
      const managedFacultyId = u.managed_faculty_id || facByDeanId.get(u.id) || null;
      const dhIds = dhByUserId.get(u.id) || [];
      const managedDeptIds = Array.from(
        new Set([...(Array.isArray(u.managed_department_ids) ? u.managed_department_ids : []), ...dhIds].filter(Boolean))
      );
      const effectiveRoles = getEffectiveRoles({
        role: u.role,
        roles: u.roles,
        managed_faculty_id: managedFacultyId,
        managed_department_ids: managedDeptIds,
      });

      return {
        ...u,
        managed_faculty_id: managedFacultyId,
        managed_department_ids: managedDeptIds,
        roles: effectiveRoles,
      };
    });

    const allowedDeptIds = new Set<string>(session.user.managed_department_ids);
    const resultUsers = isHod
      ? enriched.filter((u: any) => {
          if (allowedDeptIds.size === 0) return false;
          if (u.department_id && allowedDeptIds.has(u.department_id)) return true;
          if (
            Array.isArray(u.department_ids) &&
            u.department_ids.some((dId: string) => allowedDeptIds.has(dId))
          ) {
            return true;
          }
          if (
            Array.isArray(u.managed_department_ids) &&
            u.managed_department_ids.some((dId: string) => allowedDeptIds.has(dId))
          ) {
            return true;
          }
          return false;
        })
      : enriched;

    return NextResponse.json({ success: true, data: resultUsers }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const canManageUsers =
      session.user.roles.includes('SUPER_ADMIN') ||
      session.user.roles.includes('IT_ADMIN') ||
      hasEffectivePermission(session, 'can_manage_roles');

    if (!canManageUsers) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin, IT Admin, or authorized role managers can update users.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const body = await req.json();
    const {
      userId,
      id,
      role,
      roles,
      department_id,
      department_ids,
      departments,
      managed_department_ids,
      managed_faculty_id,
      academic_title,
      hourly_rate,
      max_weekly_hours,
    } = body;
    const targetUserId = userId || id;

    if (!targetUserId) {
      return NextResponse.json(
        { success: false, error: 'Target userId is required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const caller = session.user;
    const callerIsSuperAdmin = caller.roles.includes('SUPER_ADMIN');

    // 1. Fetch current row before updating (old_values)
    const { data: oldUser, error: fetchErr } = await admin
      .from('users')
      .select('*, department:departments(*)')
      .eq('id', targetUserId)
      .maybeSingle();

    if (fetchErr || !oldUser) {
      return NextResponse.json(
        { success: false, error: fetchErr?.message || 'User not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    // Protect SUPER_ADMIN accounts from non-SUPER_ADMIN modifications
    const targetEffectiveRoles = getEffectiveRoles(oldUser);
    if (targetEffectiveRoles.includes('SUPER_ADMIN') && !callerIsSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin can modify a Super Admin account.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Resolve normalized roles array + canonical primary role
    const normalizedRoles: UserRole[] =
      roles !== undefined || role !== undefined
        ? normalizeRolesArray(role || oldUser.role, roles)
        : getEffectiveRoles(oldUser);

    if (normalizedRoles.includes('SUPER_ADMIN') && !callerIsSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin can assign the SUPER_ADMIN role.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const canonicalRole = resolveCanonicalPrimaryRole(normalizedRoles);
    const hasHod = normalizedRoles.includes('HOD');
    const hasDean = normalizedRoles.includes('DEAN');

    // Resolve primary department and managed departments
    let resolvedDeptId =
      department_id !== undefined
        ? department_id
        : Array.isArray(department_ids) && department_ids.length > 0
        ? department_ids[0]
        : oldUser.department_id;

    let resolvedManagedIds: string[] = [];
    if (hasHod) {
      const rawManaged: unknown[] =
        Array.isArray(managed_department_ids)
          ? managed_department_ids
          : Array.isArray(department_ids) && department_ids.length > 0
          ? department_ids
          : Array.isArray(oldUser.managed_department_ids) && oldUser.managed_department_ids.length > 0
          ? oldUser.managed_department_ids
          : resolvedDeptId
          ? [resolvedDeptId]
          : [];
      const filteredManaged = rawManaged.filter(
        (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
      );
      resolvedManagedIds = Array.from(new Set<string>(filteredManaged)).slice(0, 2);
      if (!resolvedDeptId && resolvedManagedIds.length > 0) {
        resolvedDeptId = resolvedManagedIds[0];
      }
    }

    const resolvedFacultyId = hasDean
      ? managed_faculty_id !== undefined
        ? managed_faculty_id
        : oldUser.managed_faculty_id || null
      : null;

    // 2. Perform update on users
    const updatePayload: Record<string, unknown> = {
      role: canonicalRole,
      roles: normalizedRoles,
      department_id: resolvedDeptId,
      managed_department_ids: resolvedManagedIds,
      managed_faculty_id: resolvedFacultyId,
      updated_at: new Date().toISOString(),
    };

    if (hasHod) {
      updatePayload.department_ids = resolvedManagedIds;
    } else if (department_ids !== undefined) {
      updatePayload.department_ids = resolvedDeptId ? [resolvedDeptId] : [];
    } else if (department_id !== undefined) {
      updatePayload.department_ids = resolvedDeptId ? [resolvedDeptId] : [];
    }

    if (departments !== undefined) {
      updatePayload.departments = departments || [];
    }
    if (academic_title !== undefined) updatePayload.academic_title = academic_title;
    if (hourly_rate !== undefined && hourly_rate !== null) updatePayload.hourly_rate = Number(hourly_rate);
    if (max_weekly_hours !== undefined) updatePayload.max_weekly_hours = Number(max_weekly_hours);

    const { data: updatedUser, error: updateErr } = await admin
      .from('users')
      .update(updatePayload)
      .eq('id', targetUserId)
      .select('*, department:departments(*)')
      .maybeSingle();

    if (updateErr || !updatedUser) {
      return NextResponse.json(
        { success: false, error: updateErr?.message || 'Failed to update user.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Synchronize department_heads junction table cleanly
    try {
      if (!hasHod || resolvedManagedIds.length === 0) {
        await admin.from('department_heads').delete().eq('user_id', targetUserId);
      } else {
        await admin
          .from('department_heads')
          .delete()
          .eq('user_id', targetUserId)
          .not('department_id', 'in', `(${resolvedManagedIds.join(',')})`);

        for (const deptId of resolvedManagedIds) {
          await admin
            .from('department_heads')
            .upsert({ department_id: deptId, user_id: targetUserId }, { onConflict: 'department_id,user_id' });
        }
      }
    } catch (dhErr) {
      console.warn('[API /api/admin/users] department_heads sync notice:', dhErr);
    }

    // 4. Synchronize faculties.dean_user_id non-destructively
    try {
      if (!hasDean || !resolvedFacultyId) {
        await admin.from('faculties').update({ dean_user_id: null }).eq('dean_user_id', targetUserId);
      } else {
        // Clear any other faculty this user previously led
        await admin
          .from('faculties')
          .update({ dean_user_id: null })
          .eq('dean_user_id', targetUserId)
          .neq('id', resolvedFacultyId);

        // If target faculty currently had a different Dean, gracefully remove their DEAN role while keeping HOD if held
        const { data: targetFac } = await admin
          .from('faculties')
          .select('id, dean_user_id')
          .eq('id', resolvedFacultyId)
          .maybeSingle();

        if (targetFac?.dean_user_id && targetFac.dean_user_id !== targetUserId) {
          const { data: prevDean } = await admin
            .from('users')
            .select('id, role, roles, managed_department_ids')
            .eq('id', targetFac.dean_user_id)
            .maybeSingle();

          if (prevDean) {
            const prevRoles = getEffectiveRoles(prevDean).filter((r) => r !== 'DEAN');
            const nextPrevRoles: UserRole[] = prevRoles.length > 0 ? prevRoles : ['TEACHER'];
            await admin
              .from('users')
              .update({
                role: resolveCanonicalPrimaryRole(nextPrevRoles),
                roles: nextPrevRoles,
                managed_faculty_id: null,
                updated_at: new Date().toISOString(),
              })
              .eq('id', prevDean.id);
          }
        }

        await admin.from('faculties').update({ dean_user_id: targetUserId }).eq('id', resolvedFacultyId);
      }
    } catch (facErr) {
      console.warn('[API /api/admin/users] faculties dean sync notice:', facErr);
    }

    // 5. Compute exact diff summary
    const oldRolesStr = getEffectiveRoles(oldUser).join(' + ');
    const newRolesStr = normalizedRoles.join(' + ');
    const diffParts: string[] = [];
    if (oldRolesStr !== newRolesStr) {
      diffParts.push(`Role: ${oldRolesStr} → ${newRolesStr}`);
    }
    if (
      max_weekly_hours !== undefined &&
      Number(oldUser.max_weekly_hours ?? 8) !== Number(max_weekly_hours)
    ) {
      diffParts.push(`Cap: ${oldUser.max_weekly_hours ?? 8}h → ${max_weekly_hours}h/wk`);
    }
    if (
      academic_title !== undefined &&
      (oldUser.academic_title || 'None') !== (academic_title || 'None')
    ) {
      diffParts.push(`Title: ${oldUser.academic_title || 'None'} → ${academic_title || 'None'}`);
    }
    if (
      hourly_rate !== undefined &&
      hourly_rate !== null &&
      Number(oldUser.hourly_rate ?? 0) !== Number(hourly_rate)
    ) {
      diffParts.push(`Rate: $${oldUser.hourly_rate ?? 0} → $${hourly_rate}/hr`);
    }
    if (department_id !== undefined && oldUser.department_id !== resolvedDeptId) {
      diffParts.push(`Dept: ${oldUser.department_id || 'None'} → ${resolvedDeptId || 'None'}`);
    }
    if (oldUser.managed_faculty_id !== resolvedFacultyId) {
      diffParts.push(`Faculty: ${oldUser.managed_faculty_id || 'None'} → ${resolvedFacultyId || 'None'}`);
    }

    const diffSummary =
      diffParts.length > 0
        ? diffParts.join(' | ')
        : `Updated user profile for ${updatedUser.name}`;

    // 6. Insert real row into public.audit_logs
    await logAuditEvent({
      action_type: 'USER_GOVERNANCE_UPDATED',
      category: 'GOVERNANCE',
      entity_type: 'user',
      entity_id: targetUserId,
      actor_id: caller.id,
      actor_name: caller.name,
      actor_email: caller.email,
      actor_role: caller.role,
      target_label: updatedUser.name,
      summary: diffSummary,
      old_values: {
        role: oldUser.role,
        roles: oldUser.roles || [oldUser.role],
        max_weekly_hours: oldUser.max_weekly_hours,
        academic_title: oldUser.academic_title,
        department_id: oldUser.department_id,
        managed_department_ids: oldUser.managed_department_ids,
        managed_faculty_id: oldUser.managed_faculty_id,
        hourly_rate: oldUser.hourly_rate,
      },
      new_values: {
        role: updatedUser.role,
        roles: updatedUser.roles || normalizedRoles,
        max_weekly_hours: updatedUser.max_weekly_hours,
        academic_title: updatedUser.academic_title,
        department_id: updatedUser.department_id,
        managed_department_ids: updatedUser.managed_department_ids,
        managed_faculty_id: updatedUser.managed_faculty_id,
        hourly_rate: updatedUser.hourly_rate,
      },
    });

    return NextResponse.json(
      { success: true, data: updatedUser },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

