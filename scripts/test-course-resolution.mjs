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

  const coursesRes = await client.query(`
    SELECT c.id, c.code, c.name, c.course_code, c.course_name, s.name as stage_name, s.level as stage_level
    FROM public.courses c
    LEFT JOIN public.stages s ON c.stage_id = s.id;
  `);

  const courseMap = new Map();
  for (const c of coursesRes.rows) {
    const code = (c.code || c.course_code || '').trim().toUpperCase();
    const name = (c.name || c.course_name || '').trim();
    const stage = c.stage_name || (c.stage_level ? `Stage ${c.stage_level}` : 'Stage 1');
    if (code) {
      courseMap.set(code, { code, name, stage, fullTitle: `${code}: ${name} (${stage})` });
    }
  }

  const timesheets = await client.query(`
    SELECT id, status, course_code, course_activity, session_type, notes, rejection_reason
    FROM public.timesheets
    ORDER BY created_at DESC;
  `);

  console.log('Course resolution for existing rows:');
  for (const ts of timesheets.rows) {
    const code = (ts.course_code || '').trim().toUpperCase();
    const resolved = courseMap.get(code);
    console.log(`ID: ${ts.id} | Code: ${code} | Status: ${ts.status}`);
    console.log(`  Current Activity: ${ts.course_activity}`);
    console.log(`  Resolved Course: ${resolved ? resolved.fullTitle : 'NONE'}`);
    console.log(`  Current Notes: ${ts.notes}`);
    console.log(`  Rejection Reason: ${ts.rejection_reason}`);
  }

  await client.end();
}

run().catch(console.error);

