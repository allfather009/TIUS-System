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

  const courses = await client.query(`SELECT * FROM public.courses LIMIT 10;`);
  console.log('Courses:');
  console.table(courses.rows);

  const stages = await client.query(`SELECT * FROM public.stages LIMIT 10;`).catch(e => ({ rows: e.message }));
  console.log('Stages:');
  console.table(stages.rows);

  await client.end();
}
run().catch(console.error);

