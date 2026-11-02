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
    SELECT id, course_code, course_activity, notes
    FROM public.timesheets;
  `);

  for (const ts of timesheets.rows) {
    const code = (ts.course_code || '').trim().toUpperCase();
    const resolved = courseMap.get(code);
    if (resolved) {
      const cleanTitle = resolved.fullTitle;
      const placeholderValues = ['67', 'gg', 'hklk', 'test'];
      let newActivity = ts.course_activity;
      let newNotes = ts.notes;

      if (!ts.course_activity || placeholderValues.includes(ts.course_activity.trim()) || ts.course_activity.includes('[Rejected by')) {
        newActivity = cleanTitle;
      }
      if (placeholderValues.includes((ts.notes || '').trim()) || (ts.notes || '').includes('[Rejected by')) {
        newNotes = cleanTitle;
      }

      await client.query(`
        UPDATE public.timesheets
        SET course_activity = $1, notes = $2
        WHERE id = $3
      `, [newActivity, newNotes, ts.id]);
    }
  }

  console.log('Cleaned course_activity and notes across all timesheets.');
  await client.end();
}

run().catch(console.error);

