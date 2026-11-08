import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';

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

export async function POST(req: NextRequest) {
  try {
    const admin = createAdminClient();
    const caller = resolveCaller(req);
    const body = await req.json();
    const { action } = body;

    if (action === 'UPDATE_FACULTY') {
      const { id, updates } = body;
      if (!id || !updates) {
        return NextResponse.json({ success: false, error: 'Missing faculty id or updates' }, { status: 400, headers: NO_CACHE_HEADERS });
      }

      const { data: old } = await admin.from('faculties').select('*').eq('id', id).maybeSingle();
      const { data, error } = await admin
        .from('faculties')
        .update(updates)
        .eq('id', id)
        .select('*, dean:users!faculties_dean_user_id_fkey(id, name, email, role, academic_title)')
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      // Sync users.managed_faculty_id if dean_user_id changed
      if (updates.dean_user_id !== undefined && updates.dean_user_id !== old?.dean_user_id) {
        if (old?.dean_user_id) {
          await admin.from('users').update({ managed_faculty_id: null }).eq('id', old.dean_user_id).eq('managed_faculty_id', id);
        }
        if (updates.dean_user_id) {
          await admin.from('users').update({ managed_faculty_id: id }).eq('id', updates.dean_user_id);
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

