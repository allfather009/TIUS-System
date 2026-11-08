import fs from 'fs';
import { Client } from 'pg';

async function run() {
  const envContent = fs.readFileSync('.env.local', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.substring('DATABASE_URL='.length).trim();
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('--- Applying Database Migrations for Dean Approval Workflow ---');

  // 1. faculties table updates
  await client.query(`
    ALTER TABLE public.faculties 
    ADD COLUMN IF NOT EXISTS dean_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS require_dean_approval BOOLEAN DEFAULT true,
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;
  `);
  console.log('✓ faculties table updated');

  // 2. departments table updates
  await client.query(`
    ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS official_faculty_label TEXT;
  `);
  console.log('✓ departments table updated');

  // 3. users table updates
  await client.query(`
    ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS managed_faculty_id UUID REFERENCES public.faculties(id) ON DELETE SET NULL;
  `);
  console.log('✓ users table updated');

  // 4. timesheets table updates
  await client.query(`
    ALTER TABLE public.timesheets
    ADD COLUMN IF NOT EXISTS dean_approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS dean_approved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rejected_by_role TEXT,
    ADD COLUMN IF NOT EXISTS previous_coordinator_rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS previous_coordinator_rejected_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS was_rejected_by_coordinator BOOLEAN DEFAULT false;

    ALTER TABLE public.timesheets DROP CONSTRAINT IF EXISTS timesheets_status_check;
    ALTER TABLE public.timesheets ADD CONSTRAINT timesheets_status_check CHECK (
      status = ANY (ARRAY[
        'PENDING'::text,
        'PENDING_DEAN'::text,
        'PENDING_COORDINATOR'::text,
        'PENDING_HOD_APPROVAL'::text,
        'APPROVED'::text,
        'APPROVED_BY_HOD'::text,
        'APPROVED_BY_COORDINATOR'::text,
        'REJECTED'::text,
        'REJECTED_BY_HOD'::text,
        'REJECTED_BY_DEAN'::text,
        'REJECTED_BY_COORDINATOR'::text,
        'PAID'::text,
        'ARCHIVED'::text
      ])
    );
  `);
  console.log('✓ timesheets table updated with Dean approval columns and status constraint');

  // 5. system_settings table updates
  await client.query(`
    ALTER TABLE public.system_settings
    ADD COLUMN IF NOT EXISTS acting_dean_coverage_enabled BOOLEAN DEFAULT false,
    ADD COLUMN IF NOT EXISTS acting_dean_covered_faculty_ids UUID[] DEFAULT '{}';
  `);
  console.log('✓ system_settings table updated');

  // 6. Seed / ensure the 5 core faculties
  // Check Engineering
  let engRes = await client.query(`SELECT id FROM public.faculties WHERE name ILIKE '%Engineering%' LIMIT 1;`);
  let engId = engRes.rows[0]?.id;
  if (!engId) {
    const ins = await client.query(`INSERT INTO public.faculties (name, code, require_dean_approval, is_active) VALUES ('Faculty of Engineering', 'ENG', true, true) RETURNING id;`);
    engId = ins.rows[0].id;
  } else {
    await client.query(`UPDATE public.faculties SET code = COALESCE(code, 'ENG'), require_dean_approval = true, is_active = true WHERE id = $1;`, [engId]);
  }

  // Check Medical Sciences
  let medRes = await client.query(`SELECT id FROM public.faculties WHERE name ILIKE '%Medical Sciences%' LIMIT 1;`);
  let medId = medRes.rows[0]?.id;
  if (!medId) {
    const ins = await client.query(`INSERT INTO public.faculties (name, code, require_dean_approval, is_active) VALUES ('Faculty of Medical Sciences', 'MED', true, true) RETURNING id;`);
    medId = ins.rows[0].id;
  } else {
    await client.query(`UPDATE public.faculties SET code = COALESCE(code, 'MED'), require_dean_approval = true, is_active = true WHERE id = $1;`, [medId]);
  }

  // Check Dentistry
  let dentRes = await client.query(`SELECT id FROM public.faculties WHERE name ILIKE '%Dentistry%' LIMIT 1;`);
  let dentId = dentRes.rows[0]?.id;
  if (!dentId) {
    const ins = await client.query(`INSERT INTO public.faculties (name, code, require_dean_approval, is_active) VALUES ('Faculty of Dentistry', 'DENT', true, true) RETURNING id;`);
    dentId = ins.rows[0].id;
  } else {
    await client.query(`UPDATE public.faculties SET code = COALESCE(code, 'DENT'), require_dean_approval = true, is_active = true WHERE id = $1;`, [dentId]);
  }

  // Check Education
  let eduRes = await client.query(`SELECT id FROM public.faculties WHERE name ILIKE '%Education%' LIMIT 1;`);
  let eduId = eduRes.rows[0]?.id;
  if (!eduId) {
    const ins = await client.query(`INSERT INTO public.faculties (name, code, require_dean_approval, is_active) VALUES ('Faculty of Education', 'EDU', true, true) RETURNING id;`);
    eduId = ins.rows[0].id;
  } else {
    await client.query(`UPDATE public.faculties SET code = COALESCE(code, 'EDU'), require_dean_approval = true, is_active = true WHERE id = $1;`, [eduId]);
  }

  // Check Business
  let busRes = await client.query(`SELECT id FROM public.faculties WHERE name ILIKE '%Business%' OR name ILIKE '%Administrative Sciences%' LIMIT 1;`);
  let busId = busRes.rows[0]?.id;
  if (!busId) {
    const ins = await client.query(`INSERT INTO public.faculties (name, code, require_dean_approval, is_active) VALUES ('Faculty of Business and Management', 'BUS', true, true) RETURNING id;`);
    busId = ins.rows[0].id;
  } else {
    await client.query(`UPDATE public.faculties SET name = 'Faculty of Business and Management', code = COALESCE(code, 'BUS'), require_dean_approval = true, is_active = true WHERE id = $1;`, [busId]);
  }

  console.log('✓ Core Faculties ensured:', { engId, medId, dentId, eduId, busId });

  // 7. Assign Mustafa Muhlis as Dean of Engineering
  const deanUserRes = await client.query(`SELECT id FROM public.users WHERE role::text ILIKE '%DEAN%' OR email ILIKE '%mustafa.muhlis%' LIMIT 1;`);
  if (deanUserRes.rows[0]) {
    const deanUserId = deanUserRes.rows[0].id;
    await client.query(`
      UPDATE public.faculties SET dean_user_id = $1 WHERE id = $2;
    `, [deanUserId, engId]);
    await client.query(`
      UPDATE public.users SET managed_faculty_id = $1 WHERE id = $2;
    `, [engId, deanUserId]);
    console.log('✓ Assigned Mustafa Muhlis as Dean of Engineering');
  }

  // 8. Seed Department affiliations as requested:
  // 1. Architecture (Architectural Engineering) -> Engineering
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Engineering'
    WHERE name ILIKE '%Architectural Engineering%' OR code = 'AE';
  `, [engId]);

  // 2. Information Technology (IT) -> Engineering (from Applied Science)
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Applied Science (Affiliated: Engineering)'
    WHERE name ILIKE '%Information Technology%' AND name NOT ILIKE '%Services%';
  `, [engId]);

  // 3. Physiotherapy -> Medical Sciences (from Applied Science)
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Applied Science (Affiliated: Medical Sciences)'
    WHERE name ILIKE '%Physiotherapy%' OR code = 'P';
  `, [medId]);

  // Medical Analysis -> Medical Sciences
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Medical Sciences'
    WHERE name ILIKE '%Medical Analysis%' OR code = 'MA';
  `, [medId]);

  // 4. Dentistry -> Dentistry
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Dentistry'
    WHERE name ILIKE '%Dentistry%' OR code = 'DENT';
  `, [dentId]);

  // 5. English Language Teaching (ELT) -> Education
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Education'
    WHERE name ILIKE '%English Language%' OR code = 'ELT';
  `, [eduId]);

  // Business and Management -> Business
  await client.query(`
    UPDATE public.departments 
    SET faculty_id = $1, official_faculty_label = 'Faculty of Business and Management'
    WHERE name ILIKE '%Business and Management%' OR code = 'BAM';
  `, [busId]);

  console.log('✓ Department affiliations updated');

  // Print summary of faculties and their departments
  const summary = await client.query(`
    SELECT f.id, f.name as faculty_name, f.code, u.name as dean_name, count(d.id) as dept_count
    FROM public.faculties f
    LEFT JOIN public.users u ON f.dean_user_id = u.id
    LEFT JOIN public.departments d ON d.faculty_id = f.id
    GROUP BY f.id, f.name, f.code, u.name
    ORDER BY f.name;
  `);
  console.table(summary.rows);

  await client.end();
}
run().catch(console.error);

