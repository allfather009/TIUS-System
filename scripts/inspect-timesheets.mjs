import fs from 'fs';
import { Client } from 'pg';

async function main() {
  const envContent = fs.readFileSync('.env.local', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.substring('DATABASE_URL='.length).trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const rates = await client.query('SELECT title, hourly_rate_iqd, hourly_rate FROM public.academic_rates');
  console.log('Academic rates:');
  console.table(rates.rows);

  const settings = await client.query('SELECT exchange_rate, base_currency FROM public.system_settings LIMIT 1');
  console.log('System settings:');
  console.table(settings.rows);

  const timesheetTeachers = await client.query(`
    SELECT t.id, t.status, t.hours, t.date, u.name, u.academic_title, ar.hourly_rate_iqd as rate_iqd
    FROM public.timesheets t
    LEFT JOIN public.users u ON t.teacher_id = u.id
    LEFT JOIN public.academic_rates ar ON LOWER(TRIM(u.academic_title)) = LOWER(TRIM(ar.title))
    ORDER BY t.created_at DESC;
  `);
  console.log('Timesheets with teacher and rate info:');
  console.table(timesheetTeachers.rows);

  await client.end();
}

main().catch(console.error);
