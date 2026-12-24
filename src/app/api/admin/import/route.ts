import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';
import {
  DuplicateMode,
  ImportExistingCourseRef,
  ImportExistingUserRef,
  ImportReferenceData,
  ImportType,
  ParsedCourseData,
  ParsedFacultyData,
  RecentBatchImportItem,
  validateBatchRows,
} from '@/lib/utils/batchImport';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function fetchImportReferenceData(
  admin: ReturnType<typeof createAdminClient>
): Promise<ImportReferenceData> {
  const [
    { data: depts },
    { data: stages },
    { data: rates },
    { data: users },
    { data: courses },
  ] = await Promise.all([
    admin.from('departments').select('id, name, code').order('name', { ascending: true }),
    admin.from('stages').select('id, department_id, name, level').order('level', { ascending: true }),
    admin
      .from('academic_rates')
      .select('id, title, hourly_rate, hourly_rate_iqd, is_active')
      .order('hourly_rate_iqd', { ascending: false }),
    admin.from('users').select('id, email, name, role, roles'),
    admin.from('courses').select('id, code, course_code, name, course_name, stage_id, department'),
  ]);

  const deptList = (depts || []).map((d: any) => ({
    id: String(d.id),
    name: String(d.name),
    code: d.code ? String(d.code) : null,
  }));

  const stageList = (stages || []).map((s: any) => ({
    id: String(s.id),
    department_id: String(s.department_id),
    name: String(s.name),
    level: Number(s.level),
  }));

  const stageDeptById = new Map<string, string>();
  for (const s of stageList) {
    stageDeptById.set(s.id, s.department_id);
  }

  const deptIdByLowerName = new Map<string, string>();
  const deptNameById = new Map<string, string>();
  for (const d of deptList) {
    deptIdByLowerName.set(d.name.trim().toLowerCase(), d.id);
    deptNameById.set(d.id, d.name);
  }

  const academicRates = (rates || []).map((r: any) => ({
    id: String(r.id),
    title: String(r.title),
    hourly_rate: Number(r.hourly_rate || 0),
    hourly_rate_iqd: r.hourly_rate_iqd !== null && r.hourly_rate_iqd !== undefined ? Number(r.hourly_rate_iqd) : null,
    is_active: r.is_active !== false,
  }));

  const existingUsers: ImportExistingUserRef[] = (users || []).map((u: any) => {
    const rolesArr: string[] = Array.isArray(u.roles) ? u.roles.map((x: any) => String(x).toUpperCase()) : [];
    const primaryRole = String(u.role || 'TEACHER').toUpperCase();
    const isSuperAdmin = primaryRole === 'SUPER_ADMIN' || rolesArr.includes('SUPER_ADMIN');
    return {
      id: String(u.id),
      email: String(u.email || '').trim().toLowerCase(),
      name: String(u.name || ''),
      role: primaryRole,
      roles: rolesArr,
      isSuperAdmin,
    };
  });

  const existingCourses: ImportExistingCourseRef[] = (courses || []).map((c: any) => {
    const stageId = c.stage_id ? String(c.stage_id) : null;
    const deptFromStage = stageId ? stageDeptById.get(stageId) || null : null;
    const rawDeptStr = c.department ? String(c.department).trim() : '';
    const deptId = deptFromStage || (rawDeptStr ? deptIdByLowerName.get(rawDeptStr.toLowerCase()) || null : null);
    const deptName = (deptId ? deptNameById.get(deptId) : null) || rawDeptStr || null;
    return {
      id: String(c.id),
      code: String(c.code || c.course_code || '').trim().toUpperCase(),
      name: String(c.name || c.course_name || '').trim(),
      stage_id: stageId,
      department_id: deptId,
      department: deptName,
    };
  });

  return {
    departments: deptList,
    stages: stageList,
    academicRates,
    existingUsers,
    existingCourses,
  };
}

async function fetchRecentImports(
  admin: ReturnType<typeof createAdminClient>
): Promise<RecentBatchImportItem[]> {
  const { data, error } = await admin
    .from('audit_logs')
    .select('id, created_at, actor_name, actor_role, actor_email, entity_type, target_label, summary, new_values, details')
    .eq('action_type', 'BATCH_IMPORT_EXECUTED')
    .order('created_at', { ascending: false })
    .limit(10);

  if (error || !data) return [];

  return data.map((row: any) => {
    const nv = (row.new_values && typeof row.new_values === 'object' ? row.new_values : {}) as Record<string, any>;
    const rawType = String(nv.import_type || (row.entity_type === 'course' ? 'courses' : 'faculty')).toLowerCase();
    const importType: ImportType = rawType === 'courses' ? 'courses' : 'faculty';
    const importedCount = Number(nv.imported_count ?? 0) || 0;
    const hasDetailedCounts =
      nv.created_count !== undefined || nv.updated_count !== undefined || nv.skipped_count !== undefined;

    const createdCount = hasDetailedCounts ? Number(nv.created_count || 0) : importedCount;
    const updatedCount = hasDetailedCounts ? Number(nv.updated_count || 0) : 0;
    const skippedCount = hasDetailedCounts ? Number(nv.skipped_count || 0) : 0;
    const failedCount = Number(nv.failed_count || 0);

    return {
      id: String(row.id),
      created_at: String(row.created_at),
      actor_name: String(row.actor_name || 'Administrator'),
      actor_role: String(row.actor_role || 'SUPER_ADMIN'),
      actor_email: row.actor_email ? String(row.actor_email) : null,
      import_type: importType,
      file_name: nv.file_name ? String(nv.file_name) : null,
      duplicate_mode: nv.duplicate_mode === 'update' ? 'update' : nv.duplicate_mode === 'skip' ? 'skip' : null,
      created_count: createdCount,
      updated_count: updatedCount,
      skipped_count: skippedCount,
      failed_count: failedCount,
      imported_count: importedCount || createdCount + updatedCount,
      summary: String(row.summary || ''),
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const isAuthorized =
      session.user.roles.includes('SUPER_ADMIN') ||
      hasEffectivePermission(session, 'can_batch_import');

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Batch Data Import permission is required.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const [refs, recentImports] = await Promise.all([
      fetchImportReferenceData(admin),
      fetchRecentImports(admin),
    ]);

    return NextResponse.json(
      {
        success: true,
        departments: refs.departments,
        stages: refs.stages,
        academicRates: refs.academicRates,
        existingUsers: refs.existingUsers,
        existingCourses: refs.existingCourses,
        recentImports,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API Batch Import GET] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const isAuthorized =
      session.user.roles.includes('SUPER_ADMIN') ||
      hasEffectivePermission(session, 'can_batch_import');

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Batch import requires Super Admin or batch import permission.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const caller = session.user;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const importType: ImportType = body.type === 'courses' ? 'courses' : 'faculty';
    const duplicateMode: DuplicateMode = body.duplicateMode === 'update' ? 'update' : 'skip';
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 200)
        : null;
    const clientSkippedInvalidCount =
      typeof body.skippedInvalidCount === 'number' && Number.isFinite(body.skippedInvalidCount)
        ? Math.max(0, Math.floor(body.skippedInvalidCount))
        : 0;
    const rows: Record<string, unknown>[] = Array.isArray(body.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No rows provided for import.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const refs = await fetchImportReferenceData(admin);

    // Re-validate every row server-side against fresh live database state
    const validation = validateBatchRows(rows, importType, refs, duplicateMode);

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = clientSkippedInvalidCount;
    const failures: Array<{ rowIndex: number; reason: string }> = [];
    const nowIso = new Date().toISOString();

    if (importType === 'courses') {
      const sampleCodes: string[] = [];

      for (const vRow of validation.rows) {
        if (vRow.status === 'ERROR') {
          failed += 1;
          failures.push({ rowIndex: vRow.rowIndex, reason: vRow.message });
          continue;
        }
        if (vRow.status === 'SKIP') {
          skipped += 1;
          continue;
        }

        const cData = vRow.data as ParsedCourseData;
        if (!cData.stage_id || !cData.course_code || !cData.course_name) {
          failed += 1;
          failures.push({ rowIndex: vRow.rowIndex, reason: 'Missing required course fields or stage mapping.' });
          continue;
        }

        if (vRow.status === 'UPDATE' && cData.existing_course_id) {
          const { error: updErr } = await admin
            .from('courses')
            .update({
              code: cData.course_code,
              name: cData.course_name,
              department: cData.department,
              stage_id: cData.stage_id,
              credits: cData.credits,
            })
            .eq('id', cData.existing_course_id);

          if (updErr) {
            failed += 1;
            failures.push({ rowIndex: vRow.rowIndex, reason: updErr.message });
          } else {
            updated += 1;
            if (sampleCodes.length < 3) sampleCodes.push(cData.course_code);
          }
        } else {
          const { error: insErr } = await admin.from('courses').insert([
            {
              code: cData.course_code,
              name: cData.course_name,
              department: cData.department,
              stage_id: cData.stage_id,
              credits: cData.credits,
              created_at: nowIso,
            },
          ]);

          if (insErr) {
            failed += 1;
            failures.push({ rowIndex: vRow.rowIndex, reason: insErr.message });
          } else {
            created += 1;
            if (sampleCodes.length < 3) sampleCodes.push(cData.course_code);
          }
        }
      }

      const importedCount = created + updated;

      if (importedCount === 0 && skipped === 0 && failed > 0) {
        return NextResponse.json(
          {
            success: false,
            error: failures[0]?.reason || 'All rows failed server-side validation.',
            created,
            updated,
            skipped,
            failed,
            failures,
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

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
          target_label: `Batch Course Import (${created} created, ${updated} updated, ${skipped} skipped)`,
          summary: `Batch course import completed (${duplicateMode === 'update' ? 'Update Existing' : 'Skip Existing'}): ${created} created, ${updated} updated, ${skipped} skipped${failed > 0 ? `, ${failed} failed` : ''}.`,
          old_values: {},
          new_values: {
            import_type: 'courses',
            file_name: fileName,
            duplicate_mode: duplicateMode,
            created_count: created,
            updated_count: updated,
            skipped_count: skipped,
            failed_count: failed,
            imported_count: importedCount,
            sample_code: sampleCodes[0] || null,
          },
        });
      } catch (auditErr) {
        console.warn('[API Batch Import] Audit log notice:', auditErr);
      }

      return NextResponse.json(
        {
          success: true,
          importType: 'courses',
          duplicateMode,
          importedCount,
          created,
          updated,
          skipped,
          failed,
          failures,
        },
        { headers: NO_CACHE_HEADERS }
      );
    } else {
      // Faculty Roster Import
      const existingByEmail = new Map(refs.existingUsers.map((u) => [u.email, u]));
      const sampleEmails: string[] = [];

      for (const vRow of validation.rows) {
        if (vRow.status === 'ERROR') {
          failed += 1;
          failures.push({ rowIndex: vRow.rowIndex, reason: vRow.message });
          continue;
        }
        if (vRow.status === 'SKIP') {
          skipped += 1;
          continue;
        }

        const fData = vRow.data as ParsedFacultyData;

        // Hard server-side safety guardrail #1: Never allow assigning SUPER_ADMIN via CSV
        if (String(fData.role).toUpperCase() === 'SUPER_ADMIN') {
          failed += 1;
          failures.push({
            rowIndex: vRow.rowIndex,
            reason: 'Super Admin role cannot be assigned via batch import.',
          });
          continue;
        }

        // Hard server-side safety guardrail #2: Never allow modifying/downgrading an existing SUPER_ADMIN
        const existingRecord = existingByEmail.get(fData.email.toLowerCase());
        if (existingRecord?.isSuperAdmin) {
          failed += 1;
          failures.push({
            rowIndex: vRow.rowIndex,
            reason: 'Protected Super Admin account cannot be modified via batch import.',
          });
          continue;
        }

        if (vRow.status === 'UPDATE' && existingRecord) {
          // Preserve custom_permissions, managed_faculty_id, managed_department_ids, and never touch timesheets
          const updatePayload: Record<string, unknown> = {
            name: fData.name,
            role: fData.role,
            roles: [fData.role],
            academic_title: fData.academic_title,
            hourly_rate: fData.hourly_rate,
            max_weekly_hours: fData.max_weekly_hours,
            employment_type: fData.employment_type,
            department_id: fData.department_id,
            department_ids: fData.department_id ? [fData.department_id] : [],
            updated_at: nowIso,
          };
          if (fData.staff_id) {
            updatePayload.staff_id = fData.staff_id;
          }

          const { error: updErr } = await admin
            .from('users')
            .update(updatePayload)
            .eq('id', existingRecord.id);

          if (updErr) {
            failed += 1;
            failures.push({ rowIndex: vRow.rowIndex, reason: updErr.message });
          } else {
            updated += 1;
            if (sampleEmails.length < 3) sampleEmails.push(fData.email);
          }
        } else {
          const staffId =
            fData.staff_id || `TIU-${Math.floor(1000 + Math.random() * 9000)}`;
          const { error: insErr } = await admin.from('users').insert([
            {
              id: crypto.randomUUID(),
              name: fData.name,
              email: fData.email,
              role: fData.role,
              roles: [fData.role],
              academic_title: fData.academic_title,
              hourly_rate: fData.hourly_rate,
              max_weekly_hours: fData.max_weekly_hours,
              employment_type: fData.employment_type,
              department_id: fData.department_id,
              department_ids: fData.department_id ? [fData.department_id] : [],
              staff_id: staffId,
              is_active: true,
              created_at: nowIso,
              updated_at: nowIso,
            },
          ]);

          if (insErr) {
            failed += 1;
            failures.push({ rowIndex: vRow.rowIndex, reason: insErr.message });
          } else {
            created += 1;
            if (sampleEmails.length < 3) sampleEmails.push(fData.email);
          }
        }
      }

      const importedCount = created + updated;

      if (importedCount === 0 && skipped === 0 && failed > 0) {
        return NextResponse.json(
          {
            success: false,
            error: failures[0]?.reason || 'All rows failed server-side validation.',
            created,
            updated,
            skipped,
            failed,
            failures,
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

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
          target_label: `Batch Faculty Import (${created} created, ${updated} updated, ${skipped} skipped)`,
          summary: `Batch faculty import completed (${duplicateMode === 'update' ? 'Update Existing' : 'Skip Existing'}): ${created} created, ${updated} updated, ${skipped} skipped${failed > 0 ? `, ${failed} failed` : ''}.`,
          old_values: {},
          new_values: {
            import_type: 'faculty',
            file_name: fileName,
            duplicate_mode: duplicateMode,
            created_count: created,
            updated_count: updated,
            skipped_count: skipped,
            failed_count: failed,
            imported_count: importedCount,
            sample_email: sampleEmails[0] || null,
          },
        });
      } catch (auditErr) {
        console.warn('[API Batch Import] Audit log notice:', auditErr);
      }

      return NextResponse.json(
        {
          success: true,
          importType: 'faculty',
          duplicateMode,
          importedCount,
          created,
          updated,
          skipped,
          failed,
          failures,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API Batch Import POST] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
