import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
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
import { resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { getIqdPerUsd } from '@/lib/utils/currency';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Resolves the canonical cached USD hourly_rate from public.academic_rates and
 * active system_settings.exchange_rate for a given academic_title.
 * Returns null if the title is empty or does not match an active academic_rates row.
 */
async function resolveCanonicalRateUsdForTitle(
  admin: ReturnType<typeof createAdminClient>,
  rawTitle?: string | null
): Promise<number | null> {
  const cleanTitle = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (!cleanTitle) return null;

  const [{ data: rates }, { data: setting }] = await Promise.all([
    admin.from('academic_rates').select('title, hourly_rate, hourly_rate_iqd, is_active'),
    admin.from('system_settings').select('exchange_rate').eq('id', 1).maybeSingle(),
  ]);

  const normalized = cleanTitle.toLowerCase();
  const matchedTier = (rates || []).find(
    (r) => r.is_active !== false && String(r.title || '').trim().toLowerCase() === normalized
  );
  if (!matchedTier) return null;

  const iqdPerUsd = getIqdPerUsd(setting?.exchange_rate);
  if (iqdPerUsd <= 0) return null;

  const iqdRate = resolveCanonicalHourlyRateIqd(
    { academic_title: matchedTier.title },
    [matchedTier],
    setting?.exchange_rate
  );
  return Number((iqdRate / iqdPerUsd).toFixed(6));
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    if (!hasEffectivePermission(session, 'can_manage_roles')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Manage User Roles permission is required to view the user governance directory.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const [{ data, error }, { data: faculties }, { data: deptHeads }, { data: allDepts }] = await Promise.all([
      admin.from('users').select('*, department:departments(*)').order('name'),
      admin.from('faculties').select('id, dean_user_id'),
      admin.from('department_heads').select('user_id, department_id'),
      admin.from('departments').select('id, faculty_id'),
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

    const isSuperAdmin = session.user.roles.includes('SUPER_ADMIN');
    const canViewAllDepartments =
      isSuperAdmin || hasEffectivePermission(session, 'can_view_all_departments');

    let resultUsers = enriched;
    if (!canViewAllDepartments) {
      const allowedDeptIds = new Set<string>();
      const callerRecord = enriched.find((u: any) => u.id === session.user.id);
      if (session.user.roles.includes('HOD')) {
        for (const dId of session.user.managed_department_ids) {
          if (dId) allowedDeptIds.add(dId);
        }
      }
      if (session.user.roles.includes('DEAN')) {
        const deanFacIds = new Set<string>(
          [
            session.user.managed_faculty_id,
            ...(faculties || [])
              .filter((f: { id: string; dean_user_id: string | null }) => f.dean_user_id === session.user.id)
              .map((f: { id: string }) => f.id),
          ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        );
        for (const d of allDepts || []) {
          if (d.faculty_id && deanFacIds.has(d.faculty_id)) {
            allowedDeptIds.add(d.id);
          }
        }
      }
      if (!session.user.roles.includes('HOD') && !session.user.roles.includes('DEAN')) {
        const callerDeptIds = Array.isArray(callerRecord?.department_ids) ? callerRecord.department_ids : [];
        for (const dId of [
          session.user.department_id,
          ...callerDeptIds,
          ...session.user.managed_department_ids,
        ]) {
          if (typeof dId === 'string' && dId.trim().length > 0) {
            allowedDeptIds.add(dId.trim());
          }
        }
      }

      resultUsers = enriched.filter((u: any) => {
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
      });
    }

    return NextResponse.json({ success: true, data: resultUsers }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    if (!hasEffectivePermission(session, 'can_manage_roles')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only authorized role managers or Super Admin can create user accounts.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!name || !email) {
      return NextResponse.json(
        { success: false, error: 'Name and institutional email are required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const caller = session.user;
    const callerIsSuperAdmin = caller.roles.includes('SUPER_ADMIN');

    const normalizedRoles: UserRole[] = normalizeRolesArray(
      typeof body.role === 'string' ? body.role : 'TEACHER',
      Array.isArray(body.roles) ? (body.roles as string[]) : undefined
    );
    const effectiveRoles: UserRole[] = normalizedRoles.length > 0 ? normalizedRoles : ['TEACHER'];

    if (effectiveRoles.includes('SUPER_ADMIN') && !callerIsSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin can create a Super Admin account.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data: existingByEmail } = await admin
      .from('users')
      .select('id')
      .ilike('email', email)
      .maybeSingle();

    if (existingByEmail?.id) {
      return NextResponse.json(
        { success: false, error: `A user with email "${email}" already exists.` },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    const canonicalRole = resolveCanonicalPrimaryRole(effectiveRoles);
    const hasHod = effectiveRoles.includes('HOD');
    const hasDean = effectiveRoles.includes('DEAN');

    let resolvedDeptId: string | null =
      typeof body.department_id === 'string' && body.department_id.trim()
        ? body.department_id.trim()
        : Array.isArray(body.department_ids) &&
          typeof body.department_ids[0] === 'string' &&
          body.department_ids[0].trim()
        ? body.department_ids[0].trim()
        : null;

    let resolvedManagedIds: string[] = [];
    if (hasHod) {
      const rawManaged: unknown[] = Array.isArray(body.managed_department_ids)
        ? body.managed_department_ids
        : Array.isArray(body.department_ids)
        ? body.department_ids
        : resolvedDeptId
        ? [resolvedDeptId]
        : [];
      resolvedManagedIds = Array.from(
        new Set(
          rawManaged.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        )
      ).slice(0, 2);
      if (!resolvedDeptId && resolvedManagedIds.length > 0) {
        resolvedDeptId = resolvedManagedIds[0];
      }
    }

    const resolvedFacultyId =
      hasDean && typeof body.managed_faculty_id === 'string' && body.managed_faculty_id.trim()
        ? body.managed_faculty_id.trim()
        : null;

    const resolvedAcademicTitle =
      typeof body.academic_title === 'string' && body.academic_title.trim()
        ? body.academic_title.trim()
        : 'Lecturer';
    const canonicalPostRateUsd = await resolveCanonicalRateUsdForTitle(
      admin,
      resolvedAcademicTitle
    );
    const resolvedPostHourlyRate =
      canonicalPostRateUsd !== null
        ? canonicalPostRateUsd
        : body.hourly_rate !== undefined &&
          body.hourly_rate !== null &&
          Number.isFinite(Number(body.hourly_rate))
        ? Number(body.hourly_rate)
        : 0;

    const newId = crypto.randomUUID();
    const now = new Date().toISOString();
    const insertPayload: Record<string, unknown> = {
      id: newId,
      name,
      email,
      role: canonicalRole,
      roles: effectiveRoles,
      department_id: resolvedDeptId,
      department_ids: hasHod ? resolvedManagedIds : resolvedDeptId ? [resolvedDeptId] : [],
      managed_department_ids: resolvedManagedIds,
      managed_faculty_id: resolvedFacultyId,
      academic_title: resolvedAcademicTitle,
      employment_type:
        body.employment_type === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME',
      hourly_rate: resolvedPostHourlyRate,
      max_weekly_hours:
        body.max_weekly_hours !== undefined && body.max_weekly_hours !== null && Number.isFinite(Number(body.max_weekly_hours))
          ? Number(body.max_weekly_hours)
          : 8.0,
      staff_id:
        typeof body.staff_id === 'string' && body.staff_id.trim()
          ? body.staff_id.trim()
          : `TIU-${Math.floor(1000 + Math.random() * 9000)}`,
      is_active: body.is_active !== undefined ? Boolean(body.is_active) : true,
      custom_permissions:
        body.custom_permissions &&
        typeof body.custom_permissions === 'object' &&
        !Array.isArray(body.custom_permissions)
          ? body.custom_permissions
          : {},
      created_at: now,
      updated_at: now,
    };

    const { data: createdUser, error: insertErr } = await admin
      .from('users')
      .insert([insertPayload])
      .select('*, department:departments(*)')
      .maybeSingle();

    if (insertErr || !createdUser) {
      return NextResponse.json(
        { success: false, error: insertErr?.message || 'Failed to create user.' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (hasHod && resolvedManagedIds.length > 0) {
      for (const deptId of resolvedManagedIds) {
        await admin
          .from('department_heads')
          .upsert({ department_id: deptId, user_id: newId }, { onConflict: 'department_id,user_id' });
      }
    }

    if (hasDean && resolvedFacultyId) {
      await admin
        .from('faculties')
        .update({ dean_user_id: newId })
        .eq('id', resolvedFacultyId);
    }

    await logAuditEvent({
      action_type: 'USER_CREATED',
      category: 'GOVERNANCE',
      entity_type: 'user',
      entity_id: String(createdUser.id),
      actor_id: caller.id,
      actor_name: caller.name,
      actor_email: caller.email,
      actor_role: caller.role,
      target_label: createdUser.name,
      summary: `Created staff user account for ${createdUser.name} (${effectiveRoles.join(' + ')})`,
      old_values: {},
      new_values: {
        role: createdUser.role,
        roles: effectiveRoles,
        name: createdUser.name,
        email: createdUser.email,
        academic_title: createdUser.academic_title,
        hourly_rate: createdUser.hourly_rate,
      },
    });

    return NextResponse.json(
      { success: true, data: createdUser, user: createdUser },
      { status: 201, headers: NO_CACHE_HEADERS }
    );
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
    const canManageUsers = hasEffectivePermission(session, 'can_manage_roles');

    if (!canManageUsers) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin or authorized role managers can update users.',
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
      is_active,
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

    if (targetEffectiveRoles.includes('SUPER_ADMIN') && is_active === false) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Super Admin accounts cannot be deactivated.',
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

    // Prevent self-deactivation or self-demotion
    if (String(targetUserId) === String(caller.id)) {
      if (is_active === false) {
        return NextResponse.json(
          {
            success: false,
            error: 'Cannot deactivate your own currently active account.',
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const prevRoleSet = new Set(targetEffectiveRoles);
      const nextRoleSet = new Set(normalizedRoles);
      const removedAnyOwnRole = Array.from(prevRoleSet).some((r) => !nextRoleSet.has(r));
      if (removedAnyOwnRole) {
        return NextResponse.json(
          {
            success: false,
            error: 'Cannot demote or remove your own currently active role.',
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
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
    if (academic_title !== undefined) {
      updatePayload.academic_title = academic_title;
      const canonicalPatchRateUsd = await resolveCanonicalRateUsdForTitle(admin, academic_title);
      if (canonicalPatchRateUsd !== null) {
        updatePayload.hourly_rate = canonicalPatchRateUsd;
      } else if (hourly_rate !== undefined && hourly_rate !== null && Number.isFinite(Number(hourly_rate))) {
        updatePayload.hourly_rate = Number(hourly_rate);
      }
    } else if (hourly_rate !== undefined && hourly_rate !== null && Number.isFinite(Number(hourly_rate))) {
      updatePayload.hourly_rate = Number(hourly_rate);
    }
    if (max_weekly_hours !== undefined) updatePayload.max_weekly_hours = Number(max_weekly_hours);
    if (typeof is_active === 'boolean') updatePayload.is_active = is_active;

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
    if (typeof is_active === 'boolean' && Boolean(oldUser.is_active !== false) !== is_active) {
      diffParts.push(`Account: ${oldUser.is_active !== false ? 'Active' : 'Inactive'} → ${is_active ? 'Active' : 'Inactive'}`);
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

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    if (!hasEffectivePermission(session, 'can_manage_roles')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin or authorized role managers can delete user accounts.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { searchParams } = new URL(req.url);
    let targetUserId = (searchParams.get('id') || searchParams.get('userId') || '').trim();
    if (!targetUserId) {
      try {
        const body = (await req.json()) as Record<string, unknown>;
        if (body && typeof body === 'object') {
          const rawId = body.userId || body.id;
          if (typeof rawId === 'string') targetUserId = rawId.trim();
        }
      } catch {
        // Optional body
      }
    }

    if (!targetUserId) {
      return NextResponse.json(
        { success: false, error: 'Target userId is required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const caller = session.user;
    if (targetUserId === caller.id) {
      return NextResponse.json(
        { success: false, error: 'Cannot delete your own currently active account.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data: targetUser, error: fetchErr } = await admin
      .from('users')
      .select('*')
      .eq('id', targetUserId)
      .maybeSingle();

    if (fetchErr || !targetUser) {
      return NextResponse.json(
        { success: false, error: fetchErr?.message || 'User not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const callerIsSuperAdmin = caller.roles.includes('SUPER_ADMIN');
    const targetEffectiveRoles = getEffectiveRoles(targetUser);
    if (targetEffectiveRoles.includes('SUPER_ADMIN') && !callerIsSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Only Super Admin can delete a Super Admin account.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Clear leadership links before deleting the user row
    await Promise.all([
      admin.from('department_heads').delete().eq('user_id', targetUserId),
      admin.from('faculties').update({ dean_user_id: null }).eq('dean_user_id', targetUserId),
    ]);

    const { error: deleteErr } = await admin.from('users').delete().eq('id', targetUserId);
    if (deleteErr) {
      if (deleteErr.code === '23503') {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot delete "${targetUser.name || 'this user'}" because they are referenced by existing timesheet or academic records.`,
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      return NextResponse.json(
        { success: false, error: deleteErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    await logAuditEvent({
      action_type: 'USER_DELETED',
      category: 'GOVERNANCE',
      entity_type: 'user',
      entity_id: targetUserId,
      actor_id: caller.id,
      actor_name: caller.name,
      actor_email: caller.email,
      actor_role: caller.role,
      target_label: targetUser.name || 'Staff User',
      summary: `Deleted user account for ${targetUser.name || 'user'} (${targetEffectiveRoles.join(' + ') || targetUser.role || 'User'})`,
      old_values: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: targetUser.role,
        roles: targetEffectiveRoles,
      },
      new_values: {},
    });

    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

