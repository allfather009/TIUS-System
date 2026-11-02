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

  console.log('--- Starting academic_rates migration ---');

  // 1. Alter hourly_rate to NUMERIC(14, 6)
  await client.query(`
    ALTER TABLE public.academic_rates 
    ALTER COLUMN hourly_rate TYPE NUMERIC(14, 6);
  `);
  console.log('Altered hourly_rate to NUMERIC(14, 6)');

  // 2. Add hourly_rate_iqd NUMERIC(14, 2)
  await client.query(`
    ALTER TABLE public.academic_rates 
    ADD COLUMN IF NOT EXISTS hourly_rate_iqd NUMERIC(14, 2);
  `);
  console.log('Added hourly_rate_iqd column');

  // 3. Clean up existing rounded values based on institutional pay scale (exchange_rate = 1500 IQD / $1 USD)
  // Assistant Professor: was 13.33 (19,995 IQD) -> 20,000 IQD (13.333333 USD)
  // Lecturer: was 11.33 (16,995 IQD) -> 17,000 IQD (11.333333 USD)
  // Assistant Lecturer: was 10.00 (15,000 IQD) -> 15,000 IQD (10.000000 USD)
  // Associate Professor: was 8.33 (12,495 IQD) -> 12,500 IQD (8.333333 USD)
  // Teaching Assistant / Lab Lead: was 7.00 (10,500 IQD) -> 10,500 IQD (7.000000 USD)
  // Senior Clinical Lecturer: was 6.67 (10,005 IQD) -> 10,000 IQD (6.666667 USD)

  const cleanRates = [
    { title: 'Assistant Professor', iqd: 20000, usd: 20000 / 1500 },
    { title: 'Lecturer', iqd: 17000, usd: 17000 / 1500 },
    { title: 'Assistant Lecturer', iqd: 15000, usd: 15000 / 1500 },
    { title: 'Associate Professor', iqd: 12500, usd: 12500 / 1500 },
    { title: 'Teaching Assistant / Lab Lead', iqd: 10500, usd: 10500 / 1500 },
    { title: 'Senior Clinical Lecturer', iqd: 10000, usd: 10000 / 1500 },
  ];

  for (const item of cleanRates) {
    await client.query(`
      UPDATE public.academic_rates
      SET hourly_rate = $1, hourly_rate_iqd = $2, updated_at = NOW()
      WHERE title = $3;
    `, [item.usd, item.iqd, item.title]);
    console.log(`Updated ${item.title}: ${item.iqd} IQD (${item.usd.toFixed(6)} USD)`);
  }

  // Also ensure Professor exists in the table if not already present
  const profCheck = await client.query(`SELECT id FROM public.academic_rates WHERE title = 'Professor'`);
  if (profCheck.rows.length === 0) {
    await client.query(`
      INSERT INTO public.academic_rates (id, title, hourly_rate, hourly_rate_iqd, is_active, created_at, updated_at)
      VALUES ('a1111111-1111-1111-1111-111111111111', 'Professor', 20.000000, 30000.00, true, NOW(), NOW())
      ON CONFLICT (id) DO NOTHING;
    `);
    console.log('Inserted default Professor tier: 30,000 IQD');
  }

  // Backfill any remaining rows where hourly_rate_iqd is null
  await client.query(`
    UPDATE public.academic_rates
    SET hourly_rate_iqd = ROUND(hourly_rate * 1500, 2)
    WHERE hourly_rate_iqd IS NULL;
  `);

  const results = await client.query(`
    SELECT id, title, hourly_rate, hourly_rate_iqd, is_active
    FROM public.academic_rates
    ORDER BY hourly_rate DESC;
  `);
  console.log('\nFinal academic_rates table contents:');
  console.table(results.rows);

  await client.end();
  console.log('Migration completed successfully.');
}

main().catch(console.error);

