import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { getEffectiveRoles, resolveCanonicalPrimaryRole } from '@/lib/utils/roles';
import { UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

function resolveCaller(req: NextRequest) {
  const cookieHeader = req.headers.get('cookie') || '';
  const simMatch = cookieHeader.match(/tius_simulated_user=([^;]+)/);
  if (simMatch) {
    try {
      const decoded = simMatch[1].includes('%') ? decodeURIComponent(simMatch[1]) : simMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name || 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  const realMatch = cookieHeader.match(/tius_session=([^;]+)/);
  if (realMatch) {
    try {
      const decoded = realMatch[1].includes('%') ? decodeURIComponent(realMatch[1]) : realMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name || 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  return { id: null, role: 'SUPER_ADMIN', name: 'System Administrator', email: null };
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
    const admin = createAdminClient();
    const caller = resolveCaller(req);
    const body = await req.json();
    const { action } = body;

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

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400, headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Server error' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

