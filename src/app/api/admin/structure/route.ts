import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { getEffectiveRoles, resolveCanonicalPrimaryRole } from '@/lib/utils/roles';
import { UserRole } from '@/types/database';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
  VerifiedServerSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function getCallerAllowedDeptIds(
  admin: ReturnType<typeof createAdminClient>,
  session: VerifiedServerSession
): Promise<Set<string>> {
  const set = new Set<string>();
  for (const id of session.user.managed_department_ids) {
    if (id) set.add(id);
  }
  if (session.user.department_id) {
    set.add(session.user.department_id);
  }
  const { data: callerRow } = await admin
    .from('users')
    .select('department_id, department_ids, managed_department_ids')
    .eq('id', session.user.id)
    .maybeSingle();
  if (callerRow) {
    if (callerRow.department_id) set.add(String(callerRow.department_id));
    if (Array.isArray(callerRow.department_ids)) {
      for (const id of callerRow.department_ids) {
        if (id) set.add(String(id));
      }
    }
    if (Array.isArray(callerRow.managed_department_ids)) {
      for (const id of callerRow.managed_department_ids) {
        if (id) set.add(String(id));
      }
    }
  }
  return set;
}

/**
 * Helper to add/remove 'DEAN' role for a user when faculty deanship changes,
 * strictly preserving any existing 'HOD' role and department leadership links.
 */
async function syncUserDeanAssignment(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  newFacultyId: string | null
) {
  const [{ data: uRow }, { data: dhRows }] = await Promise.all([
    admin.from('users').select('id, role, roles, managed_department_ids, department_id, managed_faculty_id').eq('id', userId).maybeSingle(),
    admin.from('department_heads').select('department_id').eq('user_id', userId),
  ]);
  if (!uRow) return;

  const managedDepts = Array.from(
    new Set([
      ...((uRow.managed_department_ids as string[]) || []),
      ...((dhRows || []).map((dh: { department_id: string }) => dh.department_id)),
    ].filter(Boolean))
  );

  // Derive held roles excluding stale DEAN unless assigning newFacultyId
  const currentRoles = getEffectiveRoles({
    role: uRow.role,
    roles: uRow.roles,
    managed_department_ids: managedDepts,
    managed_faculty_id: uRow.managed_faculty_id,
  });

  let nextRolesSet = new Set<UserRole>(currentRoles);
  if (newFacultyId) {
    nextRolesSet.add('DEAN');
    // Drop standalone TEACHER when elevated to executive/leadership role
    if (nextRolesSet.size > 1) nextRolesSet.delete('TEACHER');
  } else {
    nextRolesSet.delete('DEAN');
    if (managedDepts.length > 0) nextRolesSet.add('HOD');
    if (nextRolesSet.size === 0) nextRolesSet.add('TEACHER');
  }

  const nextRoles = Array.from(nextRolesSet);
  const nextPrimaryRole = resolveCanonicalPrimaryRole(nextRoles);

  await admin
    .from('users')
    .update({
      role: nextPrimaryRole,
      roles: nextRoles,
      managed_faculty_id: newFacultyId,
      managed_department_ids: managedDepts,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    if (!hasEffectivePermission(session, 'can_manage_structure')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Insufficient permissions to manage academic structure.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const isGlobalStructureAdmin = session.user.roles.some((r) =>
      ['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR'].includes(r)
    );
    const requiresDeptScopeCheck =
      !isGlobalStructureAdmin && !hasEffectivePermission(session, 'can_view_all_departments');

    const admin = createAdminClient();
    const caller = session.user;
    const body = await req.json();
    const { action } = body;

    const FACULTY_ADMIN_ACTIONS = [
      'ASSIGN_FACULTY_DEAN',
      'UPDATE_FACULTY',
      'UPDATE_DEPARTMENT_FACULTY',
      'CREATE_FACULTY',
      'DELETE_FACULTY',
      'CREATE_DEPARTMENT',
      'UPDATE_DEPARTMENT',
      'DELETE_DEPARTMENT',
    ];
    if (FACULTY_ADMIN_ACTIONS.includes(String(action)) && !isGlobalStructureAdmin) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Super Admin, IT Admin, or Academic Coordinator can create, update, or delete faculties or departments.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    if (action === 'ASSIGN_FACULTY_DEAN') {
      const { facultyId, deanUserId } = body as { facultyId?: string; deanUserId?: string | null };
      if (!facultyId) {
        return NextResponse.json({ success: false, error: 'Missing facultyId' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const { data: old } = await admin.from('faculties').select('*').eq('id', facultyId).maybeSingle();
      if (!old) {
        return NextResponse.json({ success: false, error: 'Faculty not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }

      const nextDeanId = deanUserId || null;

      // 1. If the newly chosen Dean was already Dean of another faculty, detach that old faculty first
      if (nextDeanId) {
        await admin
          .from('faculties')
          .update({ dean_user_id: null })
          .eq('dean_user_id', nextDeanId)
          .neq('id', facultyId);
      }

      // 2. Update target faculty dean_user_id
      const { data, error } = await admin
        .from('faculties')
        .update({ dean_user_id: nextDeanId })
        .eq('id', facultyId)
        .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, roles, academic_title, managed_faculty_id, managed_department_ids)')
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      // 3. Remove DEAN role from previous Dean while preserving HOD role if they held it
      if (old.dean_user_id && old.dean_user_id !== nextDeanId) {
        await syncUserDeanAssignment(admin, old.dean_user_id, null);
      }

      // 4. Grant DEAN role + managed_faculty_id to new Dean while preserving any existing HOD role & managed_department_ids
      if (nextDeanId) {
        await syncUserDeanAssignment(admin, nextDeanId, facultyId);
      }

      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'faculty',
        entity_id: facultyId,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: nextDeanId
          ? `Assigned Faculty Dean for ${data.name}: ${data.dean?.name || nextDeanId}`
          : `Unassigned Faculty Dean for ${data.name}`,
        old_values: { dean_user_id: old.dean_user_id || null },
        new_values: { dean_user_id: nextDeanId },
      });

      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'UPDATE_FACULTY') {
      const { id, updates } = body;
      if (!id || !updates) {
        return NextResponse.json({ success: false, error: 'Missing faculty id or updates' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const { data: old } = await admin.from('faculties').select('*').eq('id', id).maybeSingle();
      if (updates.dean_user_id) {
        await admin
          .from('faculties')
          .update({ dean_user_id: null })
          .eq('dean_user_id', updates.dean_user_id)
          .neq('id', id);
      }

      const { data, error } = await admin
        .from('faculties')
        .update(updates)
        .eq('id', id)
        .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, roles, academic_title, managed_faculty_id, managed_department_ids)')
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      // Non-destructively sync users.managed_faculty_id and roles if dean_user_id changed
      if (updates.dean_user_id !== undefined && updates.dean_user_id !== old?.dean_user_id) {
        if (old?.dean_user_id) {
          await syncUserDeanAssignment(admin, old.dean_user_id, null);
        }
        if (updates.dean_user_id) {
          await syncUserDeanAssignment(admin, updates.dean_user_id, id);
        }
      }

      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'faculty',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: updates.dean_user_id !== undefined 
          ? `Assigned Dean for ${data.name}: ${data.dean?.name || 'None'}`
          : `Updated Faculty: ${old?.name || ''} → ${data.name}`,
        old_values: old || {},
        new_values: data,
      });

      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'UPDATE_DEPARTMENT_FACULTY') {
      const { deptId, facultyId, officialFacultyLabel } = body;
      if (!deptId || !facultyId) {
        return NextResponse.json({ success: false, error: 'Missing deptId or facultyId' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const { data: old } = await admin.from('departments').select('*').eq('id', deptId).maybeSingle();
      const updateObj: Record<string, any> = { faculty_id: facultyId };
      if (officialFacultyLabel !== undefined) {
        updateObj.official_faculty_label = officialFacultyLabel;
      }

      const { data, error } = await admin
        .from('departments')
        .update(updateObj)
        .eq('id', deptId)
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'department',
        entity_id: deptId,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Updated Department Jurisdiction: ${data.name} reassigned to Faculty ID ${facultyId}`,
        old_values: old || {},
        new_values: data,
      });

      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'CREATE_FACULTY') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const code = typeof body.code === 'string' ? body.code.trim() || null : null;
      if (!name) {
        return NextResponse.json({ success: false, error: 'Faculty name is required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data, error } = await admin.from('faculties').insert([{ name, code }]).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to create faculty' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'faculty',
        entity_id: data.id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Created Faculty: ${data.name}${code ? ` (${code})` : ''}`,
        old_values: {},
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { status: 201, headers: NO_CACHE_HEADERS });
    }

    if (action === 'DELETE_FACULTY') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return NextResponse.json({ success: false, error: 'Missing faculty id' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const [{ data: old }, { count: deptCount }] = await Promise.all([
        admin.from('faculties').select('*').eq('id', id).maybeSingle(),
        admin.from('departments').select('id', { count: 'exact', head: true }).eq('faculty_id', id),
      ]);
      if (!old) {
        return NextResponse.json({ success: false, error: 'Faculty not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if ((deptCount || 0) > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot delete "${old.name || 'this faculty'}" while ${deptCount} linked department(s) remain affiliated with it. Reassign or remove its departments first.`,
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      const { error } = await admin.from('faculties').delete().eq('id', id);
      if (error) {
        const isFk = error.code === '23503';
        return NextResponse.json(
          {
            success: false,
            error: isFk
              ? `Cannot delete "${old.name || 'this faculty'}" because it is still referenced by linked academic or personnel records.`
              : error.message,
          },
          { status: isFk ? 409 : 500, headers: NO_CACHE_HEADERS }
        );
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'faculty',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: old.name || 'Faculty',
        summary: `Deleted Faculty: ${old.name || id}`,
        old_values: old,
        new_values: {},
      });
      return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'CREATE_DEPARTMENT') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const faculty_id = typeof body.faculty_id === 'string' ? body.faculty_id.trim() : '';
      const code = typeof body.code === 'string' ? body.code.trim() || null : null;
      if (!name || !faculty_id) {
        return NextResponse.json({ success: false, error: 'Department name and faculty_id are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data, error } = await admin.from('departments').insert([{ name, faculty_id, code }]).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to create department' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'department',
        entity_id: data.id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Created Department: ${data.name}${code ? ` (${code})` : ''}`,
        old_values: {},
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { status: 201, headers: NO_CACHE_HEADERS });
    }

    if (action === 'UPDATE_DEPARTMENT') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const code = body.code !== undefined ? (typeof body.code === 'string' ? body.code.trim() || null : null) : undefined;
      if (!id || !name) {
        return NextResponse.json({ success: false, error: 'Department id and name are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: old } = await admin.from('departments').select('*').eq('id', id).maybeSingle();
      if (!old) {
        return NextResponse.json({ success: false, error: 'Department not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      const updateObj: Record<string, unknown> = { name };
      if (code !== undefined) updateObj.code = code;
      const { data, error } = await admin.from('departments').update(updateObj).eq('id', id).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to update department' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'department',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Updated Department: ${old.name || ''} → ${data.name}`,
        old_values: old,
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'DELETE_DEPARTMENT') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return NextResponse.json({ success: false, error: 'Missing department id' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const [{ data: old }, { count: stageCount }, { count: userCount }, { count: tsCount }] = await Promise.all([
        admin.from('departments').select('*').eq('id', id).maybeSingle(),
        admin.from('stages').select('id', { count: 'exact', head: true }).eq('department_id', id),
        admin.from('users').select('id', { count: 'exact', head: true }).eq('department_id', id),
        admin.from('timesheets').select('id', { count: 'exact', head: true }).eq('department_id', id),
      ]);
      if (!old) {
        return NextResponse.json({ success: false, error: 'Department not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if ((stageCount || 0) > 0 || (userCount || 0) > 0 || (tsCount || 0) > 0) {
        const reasons: string[] = [];
        if ((stageCount || 0) > 0) reasons.push(`${stageCount} stage(s)`);
        if ((userCount || 0) > 0) reasons.push(`${userCount} faculty profile(s)`);
        if ((tsCount || 0) > 0) reasons.push(`${tsCount} extra-hours record(s)`);
        return NextResponse.json(
          {
            success: false,
            error: `Cannot delete "${old.name || 'this department'}" because it is still linked to ${reasons.join(', ')}.`,
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      const { error } = await admin.from('departments').delete().eq('id', id);
      if (error) {
        const isFk = error.code === '23503';
        return NextResponse.json(
          {
            success: false,
            error: isFk
              ? `Cannot delete "${old.name || 'this department'}" because it is still referenced by linked staff, stages, or timesheet records.`
              : error.message,
          },
          { status: isFk ? 409 : 500, headers: NO_CACHE_HEADERS }
        );
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'department',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: old.name || 'Department',
        summary: `Deleted Department: ${old.name || id}`,
        old_values: old,
        new_values: {},
      });
      return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'CREATE_STAGE') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const level = Number(body.level);
      const department_id = typeof body.department_id === 'string' ? body.department_id.trim() : '';
      if (!name || !department_id || !Number.isFinite(level)) {
        return NextResponse.json({ success: false, error: 'Stage name, level, and department_id are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!allowed.has(department_id)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target department is outside your managed department scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      const { data, error } = await admin.from('stages').insert([{ name, level, department_id }]).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to create stage' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'stage',
        entity_id: data.id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Created Stage: ${data.name} (Level ${level})`,
        old_values: {},
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { status: 201, headers: NO_CACHE_HEADERS });
    }

    if (action === 'UPDATE_STAGE') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const level = Number(body.level);
      if (!id || !name || !Number.isFinite(level)) {
        return NextResponse.json({ success: false, error: 'Stage id, name, and level are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: old } = await admin.from('stages').select('*').eq('id', id).maybeSingle();
      if (!old) {
        return NextResponse.json({ success: false, error: 'Stage not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!old.department_id || !allowed.has(String(old.department_id))) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target stage belongs to a department outside your scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      const { data, error } = await admin.from('stages').update({ name, level }).eq('id', id).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to update stage' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'stage',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: data.name,
        summary: `Updated Stage: ${old.name || ''} → ${data.name} (Level ${level})`,
        old_values: old,
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'DELETE_STAGE') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return NextResponse.json({ success: false, error: 'Missing stage id' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const [{ data: old }, { count: courseCount }] = await Promise.all([
        admin.from('stages').select('*').eq('id', id).maybeSingle(),
        admin.from('courses').select('id', { count: 'exact', head: true }).eq('stage_id', id),
      ]);
      if (!old) {
        return NextResponse.json({ success: false, error: 'Stage not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!old.department_id || !allowed.has(String(old.department_id))) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target stage belongs to a department outside your scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      if ((courseCount || 0) > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot delete "${old.name || 'this stage'}" while ${courseCount} course(s) remain assigned to it. Remove its courses first.`,
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
      const { error } = await admin.from('stages').delete().eq('id', id);
      if (error) {
        const isFk = error.code === '23503';
        return NextResponse.json(
          {
            success: false,
            error: isFk
              ? `Cannot delete "${old.name || 'this stage'}" because it is still referenced by linked courses or records.`
              : error.message,
          },
          { status: isFk ? 409 : 500, headers: NO_CACHE_HEADERS }
        );
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'stage',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: old.name || 'Stage',
        summary: `Deleted Stage: ${old.name || id}`,
        old_values: old,
        new_values: {},
      });
      return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'CREATE_COURSE') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const stage_id = typeof body.stage_id === 'string' ? body.stage_id.trim() : '';
      const credits = body.credits !== undefined ? Number(body.credits) : 3;
      if (!name || !code || !stage_id || !Number.isFinite(credits)) {
        return NextResponse.json({ success: false, error: 'Course name, code, stage_id, and credits are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: parentStage } = await admin.from('stages').select('id, department_id').eq('id', stage_id).maybeSingle();
      if (!parentStage) {
        return NextResponse.json({ success: false, error: 'Parent stage not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!parentStage.department_id || !allowed.has(String(parentStage.department_id))) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target stage belongs to a department outside your scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      const { data, error } = await admin.from('courses').insert([{ name, code, stage_id, credits }]).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to create course' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'course',
        entity_id: data.id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: `${code} - ${name}`,
        summary: `Created Course: ${code} - ${name} (${credits} credits)`,
        old_values: {},
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { status: 201, headers: NO_CACHE_HEADERS });
    }

    if (action === 'UPDATE_COURSE') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const credits = body.credits !== undefined ? Number(body.credits) : 3;
      if (!id || !name || !code || !Number.isFinite(credits)) {
        return NextResponse.json({ success: false, error: 'Course id, name, code, and credits are required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: old } = await admin.from('courses').select('*').eq('id', id).maybeSingle();
      if (!old) {
        return NextResponse.json({ success: false, error: 'Course not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const { data: parentStage } = await admin.from('stages').select('id, department_id').eq('id', old.stage_id).maybeSingle();
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!parentStage?.department_id || !allowed.has(String(parentStage.department_id))) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target course belongs to a department outside your scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      const { data, error } = await admin.from('courses').update({ name, code, credits }).eq('id', id).select().single();
      if (error || !data) {
        return NextResponse.json({ success: false, error: error?.message || 'Failed to update course' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'course',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: `${code} - ${name}`,
        summary: `Updated Course: ${old.code || code} (${old.name || ''}) → ${code} (${name})`,
        old_values: old,
        new_values: data,
      });
      return NextResponse.json({ success: true, data }, { headers: NO_CACHE_HEADERS });
    }

    if (action === 'DELETE_COURSE') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return NextResponse.json({ success: false, error: 'Missing course id' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const { data: old } = await admin.from('courses').select('*').eq('id', id).maybeSingle();
      if (!old) {
        return NextResponse.json({ success: false, error: 'Course not found' }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      if (requiresDeptScopeCheck) {
        const { data: parentStage } = await admin.from('stages').select('id, department_id').eq('id', old.stage_id).maybeSingle();
        const allowed = await getCallerAllowedDeptIds(admin, session);
        if (!parentStage?.department_id || !allowed.has(String(parentStage.department_id))) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Target course belongs to a department outside your scope.' },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
      if (old.code) {
        const { count: tsCount } = await admin
          .from('timesheets')
          .select('id', { count: 'exact', head: true })
          .ilike('course_code', String(old.code).trim());
        if ((tsCount || 0) > 0) {
          return NextResponse.json(
            {
              success: false,
              error: `Cannot delete course "${old.code} — ${old.name}" because it is referenced by ${tsCount} extra-hours record(s).`,
            },
            { status: 409, headers: NO_CACHE_HEADERS }
          );
        }
      }
      const { error } = await admin.from('courses').delete().eq('id', id);
      if (error) {
        const isFk = error.code === '23503';
        return NextResponse.json(
          {
            success: false,
            error: isFk
              ? `Cannot delete course "${old.code || old.name || 'this course'}" because it is referenced by existing extra-hours records.`
              : error.message,
          },
          { status: isFk ? 409 : 500, headers: NO_CACHE_HEADERS }
        );
      }
      await logAuditEvent({
        action_type: 'STRUCTURE_UPDATED',
        category: 'STRUCTURE',
        entity_type: 'course',
        entity_id: id,
        actor_id: caller.id,
        actor_name: caller.name,
        actor_email: caller.email,
        actor_role: caller.role,
        target_label: old.name || 'Course',
        summary: `Deleted Course: ${old.code ? `${old.code} - ` : ''}${old.name || id}`,
        old_values: old,
        new_values: {},
      });
      return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

