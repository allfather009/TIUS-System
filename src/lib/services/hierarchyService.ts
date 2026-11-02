import { createClient } from '@/lib/supabase/client';
import { Faculty, Department, Stage, Course } from '@/types/database';
import { recordAuditLog, resolveClientActor } from './auditService';

export async function getHierarchyData() {
  const supabase = createClient();
  
  const [facultiesRes, departmentsRes, stagesRes, coursesRes] = await Promise.all([
    supabase.from('faculties').select('*').order('name'),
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

export async function updateFaculty(id: string, name: string, code?: string) {
  const supabase = createClient();
  const { data: old } = await supabase.from('faculties').select('*').eq('id', id).maybeSingle();
  const { data, error } = await supabase.from('faculties').update({ name, code }).eq('id', id).select().single();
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
      target_label: data.name,
      summary: `Updated Faculty: ${old?.name || ''} → ${data.name}`,
      old_values: old || {},
      new_values: data,
    });
  } catch {}

  return data as Faculty;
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
