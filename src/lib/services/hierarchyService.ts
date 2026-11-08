import { createClient } from '@/lib/supabase/client';
import { Faculty, Department, Stage, Course } from '@/types/database';
import { recordAuditLog, resolveClientActor } from './auditService';

export async function getHierarchyData() {
  const supabase = createClient();
  
  const [facultiesRes, departmentsRes, stagesRes, coursesRes] = await Promise.all([
    supabase
      .from('faculties')
      .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, academic_title)')
      .order('name'),
    supabase.from('departments').select('*').order('name'),
    supabase.from('stages').select('*').order('level'),
    supabase.from('courses').select('*').order('name')
  ]);

  return {
    faculties: (facultiesRes.data as Faculty[]) || [],
    departments: (departmentsRes.data as Department[]) || [],
    stages: (stagesRes.data as Stage[]) || [],
    courses: (coursesRes.data as Course[]) || []
  };
}

export async function createFaculty(name: string, code?: string) {
  const supabase = createClient();
  const { data, error } = await supabase.from('faculties').insert([{ name, code }]).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'faculty',
      entity_id: data.id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Created Faculty: ${data.name}${code ? ` (${code})` : ''}`,
      old_values: {},
      new_values: data,
    });
  } catch {}

  return data as Faculty;
}

export async function createDepartment(name: string, faculty_id: string, code?: string) {
  const supabase = createClient();
  const { data, error } = await supabase.from('departments').insert([{ name, faculty_id, code }]).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'department',
      entity_id: data.id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Created Department: ${data.name}${code ? ` (${code})` : ''}`,
      old_values: {},
      new_values: data,
    });
  } catch {}

  return data as Department;
}

export async function createStage(name: string, level: number, department_id: string) {
  const supabase = createClient();
  const { data, error } = await supabase.from('stages').insert([{ name, level, department_id }]).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'stage',
      entity_id: data.id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Created Stage: ${data.name} (Level ${level})`,
      old_values: {},
      new_values: data,
    });
  } catch {}

  return data as Stage;
}

export async function createCourse(name: string, code: string, stage_id: string, credits: number) {
  const supabase = createClient();
  const { data, error } = await supabase.from('courses').insert([{ name, code, stage_id, credits }]).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'course',
      entity_id: data.id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: `${code} - ${name}`,
      summary: `Created Course: ${code} - ${name} (${credits} credits)`,
      old_values: {},
      new_values: data,
    });
  } catch {}

  return data as Course;
}

export async function deleteFaculty(id: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('faculties').select('*').eq('id', id).maybeSingle();
  const { error } = await supabase.from('faculties').delete().eq('id', id);
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'faculty',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: old?.name || 'Faculty',
      summary: `Deleted Faculty: ${old?.name || id}`,
      old_values: old || {},
      new_values: {},
    });
  } catch {}
}

export async function deleteDepartment(id: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('departments').select('*').eq('id', id).maybeSingle();
  const { error } = await supabase.from('departments').delete().eq('id', id);
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'department',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: old?.name || 'Department',
      summary: `Deleted Department: ${old?.name || id}`,
      old_values: old || {},
      new_values: {},
    });
  } catch {}
}

export async function deleteStage(id: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('stages').select('*').eq('id', id).maybeSingle();
  const { error } = await supabase.from('stages').delete().eq('id', id);
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'stage',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: old?.name || 'Stage',
      summary: `Deleted Stage: ${old?.name || id}`,
      old_values: old || {},
      new_values: {},
    });
  } catch {}
}

export async function deleteCourse(id: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('courses').select('*').eq('id', id).maybeSingle();
  const { error } = await supabase.from('courses').delete().eq('id', id);
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'course',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: old?.name || 'Course',
      summary: `Deleted Course: ${old?.code ? `${old.code} - ` : ''}${old?.name || id}`,
      old_values: old || {},
      new_values: {},
    });
  } catch {}
}

export async function updateFaculty(
  id: string,
  updatesOrName: string | { name?: string; code?: string; dean_user_id?: string | null; require_dean_approval?: boolean; is_active?: boolean },
  codeArg?: string
) {
  const updates: Record<string, any> =
    typeof updatesOrName === 'string'
      ? { name: updatesOrName, code: codeArg }
      : { ...updatesOrName };

  // 1. Try server API route first for 100% reliable admin execution
  try {
    const res = await fetch('/api/admin/structure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'UPDATE_FACULTY', id, updates }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        return json.data as Faculty;
      }
    }
  } catch (apiErr) {
    console.warn('[hierarchyService] /api/admin/structure failed, falling back to direct client:', apiErr);
  }

  // 2. Direct Supabase fallback
  const supabase = createClient();
  const { data: old } = await supabase.from('faculties').select('*').eq('id', id).maybeSingle();
  const { data, error } = await supabase
    .from('faculties')
    .update(updates)
    .eq('id', id)
    .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, academic_title)')
    .single();
  if (error) throw error;

  // Sync users.managed_faculty_id if dean_user_id changed
  if (updates.dean_user_id !== undefined && updates.dean_user_id !== old?.dean_user_id) {
    if (old?.dean_user_id) {
      await supabase.from('users').update({ managed_faculty_id: null }).eq('id', old.dean_user_id).eq('managed_faculty_id', id);
    }
    if (updates.dean_user_id) {
      await supabase.from('users').update({ managed_faculty_id: id }).eq('id', updates.dean_user_id);
    }
  }

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'faculty',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Updated Faculty: ${old?.name || ''} → ${data.name}`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Faculty;
}

export async function updateDepartmentFaculty(
  deptId: string,
  facultyId: string,
  officialFacultyLabel?: string
) {
  // 1. Try server API route first
  try {
    const res = await fetch('/api/admin/structure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_DEPARTMENT_FACULTY',
        deptId,
        facultyId,
        officialFacultyLabel,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        return json.data as Department;
      }
    }
  } catch (apiErr) {
    console.warn('[hierarchyService] /api/admin/structure fallback:', apiErr);
  }

  // 2. Direct Supabase fallback
  const supabase = createClient();
  const { data: old } = await supabase.from('departments').select('*').eq('id', deptId).maybeSingle();
  const updateObj: Record<string, any> = { faculty_id: facultyId };
  if (officialFacultyLabel !== undefined) {
    updateObj.official_faculty_label = officialFacultyLabel;
  }
  const { data, error } = await supabase
    .from('departments')
    .update(updateObj)
    .eq('id', deptId)
    .select()
    .single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'department',
      entity_id: deptId,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Updated Department Jurisdiction: ${data.name} reassigned to Faculty ID ${facultyId}`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Department;
}

export async function updateDepartment(id: string, name: string, code?: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('departments').select('*').eq('id', id).maybeSingle();
  const { data, error } = await supabase.from('departments').update({ name, code }).eq('id', id).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'department',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Updated Department: ${old?.name || ''} → ${data.name}`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Department;
}

export async function updateStage(id: string, name: string, level: number) {
  const supabase = createClient();
  const { data: old } = await supabase.from('stages').select('*').eq('id', id).maybeSingle();
  const { data, error } = await supabase.from('stages').update({ name, level }).eq('id', id).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'stage',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: data.name,
      summary: `Updated Stage: ${old?.name || ''} → ${data.name} (Level ${level})`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Stage;
}

export async function updateCourse(id: string, name: string, code: string, credits: number) {
  const supabase = createClient();
  const { data: old } = await supabase.from('courses').select('*').eq('id', id).maybeSingle();
  const { data, error } = await supabase.from('courses').update({ name, code, credits }).eq('id', id).select().single();
  if (error) throw error;

  try {
    const actor = resolveClientActor();
    recordAuditLog({
      action_type: 'STRUCTURE_UPDATED',
      action: 'STRUCTURE_UPDATED',
      category: 'STRUCTURE',
      entity_type: 'course',
      entity_id: id,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: actor.role,
      target_label: `${code} - ${name}`,
      summary: `Updated Course: ${old?.code || code} (${old?.name || ''}) → ${code} (${name})`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Course;
}

/**
 * Resolves whether a timesheet request for a given department should be routed
 * to 'PENDING_DEAN' (Stage 1: Faculty Dean endorsement) or 'PENDING_COORDINATOR'
 * (direct Stage 2 Coordinator review).
 *
 * Routing Rules:
 * 1. Find department's governing faculty (faculties.id).
 * 2. If faculty.require_dean_approval is true AND:
 *    - Faculty has an assigned active Dean (dean_user_id), OR
 *    - Acting Dean Coverage is enabled in system settings for this faculty ID:
 *    => Route to 'PENDING_DEAN'.
 * 3. Otherwise (dean approval disabled, no dean assigned & no coverage) => 'PENDING_COORDINATOR'.
 */
export async function resolveApprovalRouting(
  departmentId?: string | null,
  client?: any
): Promise<'PENDING_DEAN' | 'PENDING_COORDINATOR'> {
  try {
    const supabase = client || createClient();
    if (!departmentId) return 'PENDING_COORDINATOR';

    // 1. Fetch department to get faculty_id
    const { data: dept } = await supabase
      .from('departments')
      .select('faculty_id')
      .eq('id', departmentId)
      .maybeSingle();

    if (!dept?.faculty_id) return 'PENDING_COORDINATOR';

    // 2. Fetch faculty and system settings
    const [facRes, sysRes] = await Promise.all([
      supabase
        .from('faculties')
        .select('id, require_dean_approval, dean_user_id, is_active')
        .eq('id', dept.faculty_id)
        .maybeSingle(),
      supabase
        .from('system_settings')
        .select('acting_dean_coverage_enabled, acting_dean_covered_faculty_ids')
        .limit(1)
        .maybeSingle(),
    ]);

    const faculty = facRes.data;
    if (!faculty || faculty.is_active === false || faculty.require_dean_approval === false) {
      return 'PENDING_COORDINATOR';
    }

    const settings = sysRes.data;
    const isCoveredByActingDean =
      settings?.acting_dean_coverage_enabled === true &&
      Array.isArray(settings?.acting_dean_covered_faculty_ids) &&
      settings.acting_dean_covered_faculty_ids.includes(faculty.id);

    if (faculty.dean_user_id || isCoveredByActingDean) {
      return 'PENDING_DEAN';
    }

    return 'PENDING_COORDINATOR';
  } catch (err) {
    console.error('[hierarchyService] Error in resolveApprovalRouting:', err);
    return 'PENDING_COORDINATOR';
  }
}

