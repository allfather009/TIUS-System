import { createClient } from '@/lib/supabase/client';
import { Faculty, Department, Stage, Course } from '@/types/database';
import { recordAuditLog, resolveClientActor } from './auditService';
import { isDeanUser } from '@/lib/utils/roles';

export async function getHierarchyData() {
  const supabase = createClient();
  
  const [facultiesRes, departmentsRes, stagesRes, coursesRes] = await Promise.all([
    supabase
      .from('faculties')
      .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, roles, academic_title, managed_faculty_id, managed_department_ids)')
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
  const [{ data: old }, { count: deptCount }] = await Promise.all([
    supabase.from('faculties').select('*').eq('id', id).maybeSingle(),
    supabase.from('departments').select('id', { count: 'exact', head: true }).eq('faculty_id', id),
  ]);
  if ((deptCount || 0) > 0) {
    throw new Error(
      `Cannot delete "${old?.name || 'this faculty'}" while ${deptCount} linked department(s) remain affiliated with it. Reassign or remove its departments first.`
    );
  }
  const { error } = await supabase.from('faculties').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error(
        `Cannot delete "${old?.name || 'this faculty'}" because it is still referenced by linked academic or personnel records.`
      );
    }
    throw error;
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
      target_label: old?.name || 'Faculty',
      summary: `Deleted Faculty: ${old?.name || id}`,
      old_values: old || {},
      new_values: {},
    });
  } catch {}
}

export async function deleteDepartment(id: string) {
  const supabase = createClient();
  const [{ data: old }, { count: stageCount }, { count: userCount }, { count: tsCount }] = await Promise.all([
    supabase.from('departments').select('*').eq('id', id).maybeSingle(),
    supabase.from('stages').select('id', { count: 'exact', head: true }).eq('department_id', id),
    supabase.from('users').select('id', { count: 'exact', head: true }).eq('department_id', id),
    supabase.from('timesheets').select('id', { count: 'exact', head: true }).eq('department_id', id),
  ]);
  if ((stageCount || 0) > 0 || (userCount || 0) > 0 || (tsCount || 0) > 0) {
    const reasons: string[] = [];
    if ((stageCount || 0) > 0) reasons.push(`${stageCount} stage(s)`);
    if ((userCount || 0) > 0) reasons.push(`${userCount} faculty profile(s)`);
    if ((tsCount || 0) > 0) reasons.push(`${tsCount} extra-hours record(s)`);
    throw new Error(
      `Cannot delete "${old?.name || 'this department'}" because it is still linked to ${reasons.join(', ')}.`
    );
  }
  const { error } = await supabase.from('departments').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error(
        `Cannot delete "${old?.name || 'this department'}" because it is still referenced by linked staff, stages, or timesheet records.`
      );
    }
    throw error;
  }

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
  const [{ data: old }, { count: courseCount }] = await Promise.all([
    supabase.from('stages').select('*').eq('id', id).maybeSingle(),
    supabase.from('courses').select('id', { count: 'exact', head: true }).eq('stage_id', id),
  ]);
  if ((courseCount || 0) > 0) {
    throw new Error(
      `Cannot delete "${old?.name || 'this stage'}" while ${courseCount} course(s) remain assigned to it. Remove its courses first.`
    );
  }
  const { error } = await supabase.from('stages').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error(
        `Cannot delete "${old?.name || 'this stage'}" because it is still referenced by linked courses or records.`
      );
    }
    throw error;
  }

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
  if (old?.code) {
    const { count: tsCount } = await supabase
      .from('timesheets')
      .select('id', { count: 'exact', head: true })
      .ilike('course_code', String(old.code).trim());
    if ((tsCount || 0) > 0) {
      throw new Error(
        `Cannot delete course "${old.code} — ${old.name}" because it is referenced by ${tsCount} extra-hours record(s).`
      );
    }
  }
  const { error } = await supabase.from('courses').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error(
        `Cannot delete course "${old?.code || old?.name || 'this course'}" because it is referenced by existing extra-hours records.`
      );
    }
    throw error;
  }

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

  // Strictly route through server API route (no direct client-side Supabase fallback)
  const res = await fetch('/api/admin/structure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'UPDATE_FACULTY', id, updates }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || !json?.data) {
    throw new Error(json?.error || `Failed to update faculty (HTTP ${res.status})`);
  }
  return json.data as Faculty;
}

export async function updateDepartmentFaculty(
  deptId: string,
  facultyId: string,
  officialFacultyLabel?: string
) {
  // Strictly route through server API route (no direct client-side Supabase fallback)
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
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || !json?.data) {
    throw new Error(json?.error || `Failed to update department faculty (HTTP ${res.status})`);
  }
  return json.data as Department;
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

export async function assignFacultyDean(
  facultyId: string,
  deanUserId: string | null
): Promise<{ success: boolean; data?: Faculty; error?: string }> {
  try {
    const res = await fetch('/api/admin/structure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ASSIGN_FACULTY_DEAN',
        facultyId,
        deanUserId,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      return { success: false, error: json.error || 'Failed to assign Faculty Dean.' };
    }
    return { success: true, data: json.data as Faculty };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to assign Faculty Dean.' };
  }
}

export interface SmartRoutingResult {
  status: 'PENDING_DEAN' | 'PENDING_COORDINATOR';
  routingMode:
    | 'AUTO_ENDORSED_DEAN'
    | 'DEAN_HOD_SELF_SUBMISSION'
    | 'STANDARD_DEAN'
    | 'DIRECT_COORDINATOR';
  deanApprovedBy: string | null;
  deanApprovedAt: string | null;
  deanEndorsementNote: string | null;
  facultyId: string | null;
  facultyName: string | null;
  isSubmitterFacultyDean: boolean;
}

/**
 * Smart Approval Routing Resolver for Extra Hours Requests:
 * Checks whether the submitter is also the Dean of the department's parent Faculty:
 * - Case A (Department Member): Auto-complete Stage 1 (dean_approved_by = submitter) and route straight to PENDING_COORDINATOR
 *   with note "Auto-endorsed (Submitter is Faculty Dean)".
 * - Case B (Myself / Self-Submission): Route straight to PENDING_COORDINATOR without dean_approved_by so they never
 *   endorse their own payout, tagged as "Dean/HoD Self-Submission: Stage 1 Skipped".
 * - Case C (Other HoDs / Non-Dean submitter): Use normal two-stage routing (PENDING_DEAN when faculty requires Dean endorsement).
 */
export async function resolveSmartApprovalRouting(params: {
  departmentId?: string | null;
  submittedById?: string | null;
  teacherId?: string | null;
  submitterUser?: {
    id?: string | null;
    role?: string | null;
    roles?: string[] | null;
    managed_faculty_id?: string | null;
  } | null;
  client?: any;
}): Promise<SmartRoutingResult> {
  const { departmentId, submittedById, teacherId, submitterUser, client } = params;
  const fallbackDirect: SmartRoutingResult = {
    status: 'PENDING_COORDINATOR',
    routingMode: 'DIRECT_COORDINATOR',
    deanApprovedBy: null,
    deanApprovedAt: null,
    deanEndorsementNote: null,
    facultyId: null,
    facultyName: null,
    isSubmitterFacultyDean: false,
  };

  try {
    const supabase = client || createClient();
    if (!departmentId) return fallbackDirect;

    // 1. Fetch department to get faculty_id
    const { data: dept } = await supabase
      .from('departments')
      .select('id, faculty_id')
      .eq('id', departmentId)
      .maybeSingle();

    if (!dept?.faculty_id) return fallbackDirect;

    // 2. Fetch faculty and system settings
    const [facRes, sysRes] = await Promise.all([
      supabase
        .from('faculties')
        .select('id, name, require_dean_approval, dean_user_id, is_active')
        .eq('id', dept.faculty_id)
        .maybeSingle(),
      supabase
        .from('system_settings')
        .select('acting_dean_coverage_enabled, acting_dean_covered_faculty_ids')
        .limit(1)
        .maybeSingle(),
    ]);

    const faculty = facRes.data;
    if (!faculty || faculty.is_active === false) {
      return fallbackDirect;
    }

    // 3. Determine submitter user record if needed
    let resolvedSubmitter = submitterUser;
    if (!resolvedSubmitter && submittedById) {
      const { data: uRow } = await supabase
        .from('users')
        .select('id, role, roles, managed_faculty_id')
        .eq('id', submittedById)
        .maybeSingle();
      resolvedSubmitter = uRow || null;
    }

    // Check: Is the submitter also the Dean of this department's parent Faculty?
    const isSubmitterParentFacultyDean = Boolean(
      submittedById &&
        (faculty.dean_user_id === submittedById ||
          (resolvedSubmitter?.managed_faculty_id === faculty.id && isDeanUser(resolvedSubmitter)))
    );

    const isSelfSubmission = Boolean(
      submittedById && teacherId && submittedById === teacherId
    );

    if (isSubmitterParentFacultyDean) {
      if (isSelfSubmission) {
        // Case B — Submitting for themselves (Myself):
        // Bypass Stage 1 entirely so they never endorse their own payout -> Stage 2 Coordinator (sole academic reviewer).
        return {
          status: 'PENDING_COORDINATOR',
          routingMode: 'DEAN_HOD_SELF_SUBMISSION',
          deanApprovedBy: null,
          deanApprovedAt: null,
          deanEndorsementNote: 'Dean/HoD Self-Submission: Stage 1 Skipped',
          facultyId: faculty.id,
          facultyName: faculty.name || null,
          isSubmitterFacultyDean: true,
        };
      }

      // Case A — Submitting for a department member:
      // Auto-complete Stage 1 Dean Endorsement and route straight to Stage 2 Coordinator.
      return {
        status: 'PENDING_COORDINATOR',
        routingMode: 'AUTO_ENDORSED_DEAN',
        deanApprovedBy: submittedById || null,
        deanApprovedAt: new Date().toISOString(),
        deanEndorsementNote: 'Auto-endorsed (Submitter is Faculty Dean)',
        facultyId: faculty.id,
        facultyName: faculty.name || null,
        isSubmitterFacultyDean: true,
      };
    }

    // Case C — Normal 2-stage flow (or direct if Dean approval not required)
    if (faculty.require_dean_approval === false) {
      return {
        ...fallbackDirect,
        facultyId: faculty.id,
        facultyName: faculty.name || null,
      };
    }

    const settings = sysRes.data;
    const isCoveredByActingDean =
      settings?.acting_dean_coverage_enabled === true &&
      Array.isArray(settings?.acting_dean_covered_faculty_ids) &&
      settings.acting_dean_covered_faculty_ids.includes(faculty.id);

    if (faculty.dean_user_id || isCoveredByActingDean) {
      return {
        status: 'PENDING_DEAN',
        routingMode: 'STANDARD_DEAN',
        deanApprovedBy: null,
        deanApprovedAt: null,
        deanEndorsementNote: null,
        facultyId: faculty.id,
        facultyName: faculty.name || null,
        isSubmitterFacultyDean: false,
      };
    }

    return {
      ...fallbackDirect,
      facultyId: faculty.id,
      facultyName: faculty.name || null,
    };
  } catch (err) {
    console.error('[hierarchyService] Error in resolveSmartApprovalRouting:', err);
    return fallbackDirect;
  }
}

/**
 * Resolves whether a timesheet request for a given department should be routed
 * to 'PENDING_DEAN' (Stage 1: Faculty Dean endorsement) or 'PENDING_COORDINATOR'
 * (direct Stage 2 Coordinator review).
 */
export async function resolveApprovalRouting(
  departmentId?: string | null,
  client?: any
): Promise<'PENDING_DEAN' | 'PENDING_COORDINATOR'> {
  const result = await resolveSmartApprovalRouting({ departmentId, client });
  return result.status;
}

