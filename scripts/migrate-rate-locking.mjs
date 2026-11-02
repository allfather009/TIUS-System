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

  console.log('--- 1. Altering public.timesheets to add locked_rate_iqd and locked_exchange_rate ---');
  await client.query(`
    ALTER TABLE public.timesheets 
    ADD COLUMN IF NOT EXISTS locked_rate_iqd NUMERIC(14, 2),
    ADD COLUMN IF NOT EXISTS locked_exchange_rate NUMERIC(14, 2);
  `);
  console.log('Columns added successfully.');

  console.log('--- 2. Fetching live exchange rate from system_settings ---');
  const settingsRes = await client.query(`
    SELECT exchange_rate FROM public.system_settings LIMIT 1;
  `);
  const rawRate = Number(settingsRes.rows?.[0]?.exchange_rate || 152000);
  const iqdPerUsd = rawRate >= 10000 ? rawRate / 100 : (rawRate > 0 ? rawRate : 1520);
  console.log(`Live exchange rate: ${rawRate} (iqdPerUsd = ${iqdPerUsd})`);

  console.log('--- 3. Backfilling existing APPROVED and PAID timesheets ---');
  const updateRes = await client.query(`
    UPDATE public.timesheets t
    SET 
      locked_rate_iqd = COALESCE(
        ar.hourly_rate_iqd,
        ROUND(ar.hourly_rate * $1, 2),
        ROUND(u.hourly_rate * $1, 2),
        17000.00
      ),
      locked_exchange_rate = $1
    FROM public.users u
    LEFT JOIN public.academic_rates ar 
      ON LOWER(TRIM(u.academic_title)) = LOWER(TRIM(ar.title))
    WHERE t.teacher_id = u.id
      AND t.status IN ('APPROVED', 'PAID')
      AND (t.locked_rate_iqd IS NULL OR t.locked_exchange_rate IS NULL);
  `, [iqdPerUsd]);

  console.log(`Backfilled ${updateRes.rowCount} timesheets.`);

  console.log('--- 4. Verifying backfilled timesheets ---');
  const verifyRes = await client.query(`
    SELECT t.id, t.status, t.hours, t.date, u.name, u.academic_title, t.locked_rate_iqd, t.locked_exchange_rate
    FROM public.timesheets t
    LEFT JOIN public.users u ON t.teacher_id = u.id
    WHERE t.status IN ('APPROVED', 'PAID')
    ORDER BY t.created_at DESC;
  `);
  console.table(verifyRes.rows);

  await client.end();
}

main().catch(console.error);

