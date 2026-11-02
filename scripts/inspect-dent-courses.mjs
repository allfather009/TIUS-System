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

  const dentCourses = await client.query(`
    SELECT c.id, c.code, c.name, c.course_code, c.course_name, s.name as stage_name, s.level as stage_level
    FROM public.courses c
    LEFT JOIN public.stages s ON c.stage_id = s.id
    WHERE c.code ILIKE 'DENT%' OR c.course_code ILIKE 'DENT%'
    ORDER BY c.code;
  `);
  console.log('Dentistry courses:');
  console.table(dentCourses.rows);

  await client.end();
}
run().catch(console.error);

