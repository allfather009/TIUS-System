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
  
  const colRes = await client.query(`
    SELECT table_name, column_name, data_type 
    FROM information_schema.columns 
    WHERE table_name IN ('timesheets', 'courses') 
    ORDER BY table_name, ordinal_position;
  `);
  console.log('Columns:');
  console.table(colRes.rows);

  const rejected = await client.query(`
    SELECT id, status, course_code, course_activity, session_type, notes
    FROM public.timesheets
    WHERE status = 'REJECTED' OR notes ILIKE '%reject%' OR course_activity ILIKE '%reject%';
  `);
  console.log('Rejected / note timesheets:');
  console.table(rejected.rows);

  const courses = await client.query(`SELECT id, code, name, department_id, stage FROM public.courses LIMIT 20;`);
  console.log('Courses:');
  console.table(courses.rows);

  await client.end();
}
run().catch(console.error);

