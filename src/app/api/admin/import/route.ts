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
    const caller = resolveCaller(req);
    const body = await req.json();
    const importType = body.type || 'faculty'; // 'faculty' | 'courses'
    const rows: any[] = Array.isArray(body.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid rows provided for import.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();

    if (importType === 'courses') {
      // 1. Fetch departments and stages for course reference
      const [{ data: depts }, { data: stages }] = await Promise.all([
        admin.from('departments').select('id, name, code'),
        admin.from('stages').select('id, department_id, level, name'),
      ]);

      const deptList = depts || [];
      const stageList = stages || [];
      const defaultStageId = stageList[0]?.id;

      const coursesToUpsert = [];
      const errors: string[] = [];

      for (const row of rows) {
        const rawCode = String(row.course_code || row.code || '').trim().toUpperCase();
        const rawName = String(row.course_name || row.name || '').trim();
        if (!rawCode || !rawName) continue;

        // Match department
        const rawDept = String(row.department || row.department_name || '').trim().toLowerCase();
        const matchedDept = deptList.find(
          (d) =>
            d.name.toLowerCase() === rawDept ||
            (d.code && d.code.toLowerCase() === rawDept) ||
            rawDept.includes(d.name.toLowerCase()) ||
            d.name.toLowerCase().includes(rawDept)
        );

        // Match stage
        let targetStageId = defaultStageId;
        const rawStageStr = String(row.stage || row.level || '');
        const levelNumMatch = rawStageStr.match(/\d+/);
        const targetLevel = levelNumMatch ? parseInt(levelNumMatch[0], 10) : 1;

        if (matchedDept) {
          const deptStage = stageList.find(
            (s) => s.department_id === matchedDept.id && s.level === targetLevel
          ) || stageList.find((s) => s.department_id === matchedDept.id);
          if (deptStage) targetStageId = deptStage.id;
        }

        if (!targetStageId) {
          targetStageId = defaultStageId;
        }

        const credits = parseFloat(row.credits) || 3.0;

        coursesToUpsert.push({
          code: rawCode,
          name: rawName,
          department: matchedDept?.name || row.department || 'General Academic',
          stage_id: targetStageId,
          credits,
          created_at: new Date().toISOString(),
        });
      }

      if (coursesToUpsert.length === 0) {
        return NextResponse.json(
          { success: false, error: 'No courses could be prepared for import.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const { data: insertedCourses, error: courseErr } = await admin
        .from('courses')
        .upsert(coursesToUpsert, { onConflict: 'code' })
        .select();

      if (courseErr) {
        console.error('[API Batch Import Courses] Error:', courseErr);
        return NextResponse.json(
          { success: false, error: courseErr.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const importedCount = insertedCourses?.length || coursesToUpsert.length;

      // Log institutional audit event
      try {
        await logAuditEvent({
          action_type: 'BATCH_IMPORT_EXECUTED',
          category: 'STRUCTURE',
          entity_type: 'course',
          entity_id: 'batch_courses',
          actor_id: caller.id,
          actor_name: caller.name,
          actor_email: caller.email,
          actor_role: caller.role,
          target_label: `Batch Course Import (${importedCount} records)`,
          summary: `Successfully imported and mapped ${importedCount} academic courses.`,
          old_values: {},
          new_values: {
            import_type: 'courses',
            imported_count: importedCount,
            sample_code: coursesToUpsert[0]?.code,
          },
        });
      } catch (auditErr) {
        console.warn('[API Batch Import] Audit log notice:', auditErr);
      }

      return NextResponse.json(
        {
          success: true,
          importedCount,
          importType: 'courses',
        },
        { headers: NO_CACHE_HEADERS }
      );
    } else {
      // 2. Faculty / Staff Roster import
      const [{ data: depts }, { data: rates }] = await Promise.all([
        admin.from('departments').select('id, name, code'),
        admin.from('academic_rates').select('title, hourly_rate_iqd, hourly_rate'),
      ]);

      const deptList = depts || [];
      const ratesList = rates || [];

      const usersToUpsert = [];

      for (const row of rows) {
        const email = String(row.email || '').trim().toLowerCase();
        const name = String(row.name || '').trim();
        if (!email || !name) continue;

        // Match department
        const rawDept = String(row.department || row.department_name || '').trim().toLowerCase();
        const matchedDept = deptList.find(
          (d) =>
            d.name.toLowerCase() === rawDept ||
            (d.code && d.code.toLowerCase() === rawDept) ||
            rawDept.includes(d.name.toLowerCase()) ||
            d.name.toLowerCase().includes(rawDept)
        );

        // Match rate
        const academicTitle = String(row.academic_title || row.title || 'Lecturer').trim();
        const matchedRate = ratesList.find(
          (r) => r.title && r.title.toLowerCase().trim() === academicTitle.toLowerCase().trim()
        );
        const hourlyRate = matchedRate?.hourly_rate
          ? Number(matchedRate.hourly_rate)
          : (parseFloat(row.hourly_rate) || 11.33);

        // Role & Employment Type
        let role = String(row.role || 'TEACHER').toUpperCase().trim();
        if (!['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'HOD', 'DEAN', 'VICE_DEAN', 'ACCOUNTANT', 'TEACHER'].includes(role)) {
          role = 'TEACHER';
        }

        let empType = String(row.employment_type || 'PART_TIME').toUpperCase().trim();
        if (!['FULL_TIME', 'PART_TIME'].includes(empType)) {
          empType = empType.includes('FULL') ? 'FULL_TIME' : 'PART_TIME';
        }

        const maxWeeklyHours = parseFloat(row.max_weekly_hours) || 8.0;
        const staffId = String(row.staff_id || '').trim() || `TIU-${Math.floor(1000 + Math.random() * 9000)}`;
        const isActive = row.is_active !== undefined ? Boolean(row.is_active) : true;

        usersToUpsert.push({
          name,
          email,
          role,
          academic_title: academicTitle,
          hourly_rate: hourlyRate,
          max_weekly_hours: maxWeeklyHours,
          employment_type: empType,
          department_id: matchedDept?.id || null,
          staff_id: staffId,
          is_active: isActive,
          updated_at: new Date().toISOString(),
        });
      }

      if (usersToUpsert.length === 0) {
        return NextResponse.json(
          { success: false, error: 'No valid faculty records could be prepared for import.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const { data: insertedUsers, error: usersErr } = await admin
        .from('users')
        .upsert(usersToUpsert, { onConflict: 'email' })
        .select();

      if (usersErr) {
        console.error('[API Batch Import Faculty] Error:', usersErr);
        return NextResponse.json(
          { success: false, error: usersErr.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      const importedCount = insertedUsers?.length || usersToUpsert.length;

      // Log institutional audit event
      try {
        await logAuditEvent({
          action_type: 'BATCH_IMPORT_EXECUTED',
          category: 'GOVERNANCE',
          entity_type: 'user',
          entity_id: 'batch_faculty',
          actor_id: caller.id,
          actor_name: caller.name,
          actor_email: caller.email,
          actor_role: caller.role,
          target_label: `Batch Faculty Import (${importedCount} records)`,
          summary: `Successfully imported and synchronized ${importedCount} faculty/staff records into directory.`,
          old_values: {},
          new_values: {
            import_type: 'faculty',
            imported_count: importedCount,
            sample_email: usersToUpsert[0]?.email,
          },
        });
      } catch (auditErr) {
        console.warn('[API Batch Import] Audit log notice:', auditErr);
      }

      return NextResponse.json(
        {
          success: true,
          importedCount,
          importType: 'faculty',
        },
        { headers: NO_CACHE_HEADERS }
      );
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API Batch Import] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
