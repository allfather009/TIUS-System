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

  const res = await client.query(`
    SELECT t.id, t.status, t.course_code, t.course_activity, t.session_type, t.notes, t.hours, t.date, u.name as teacher_name
    FROM public.timesheets t
    LEFT JOIN public.users u ON t.teacher_id = u.id
    ORDER BY t.created_at DESC;
  `);
  console.log(`Found ${res.rows.length} timesheets:`);
  console.table(res.rows);

  await client.end();
}
run().catch(console.error);

