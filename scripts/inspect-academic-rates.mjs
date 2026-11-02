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

  const cols = await client.query(`
    SELECT column_name, data_type, numeric_precision, numeric_scale
    FROM information_schema.columns
    WHERE table_name = 'academic_rates'
    ORDER BY ordinal_position;
  `);
  console.log('Columns in academic_rates:');
  console.table(cols.rows);

  const rows = await client.query('SELECT * FROM public.academic_rates ORDER BY hourly_rate DESC');
  console.log('Current rows in academic_rates:');
  console.table(rows.rows);

  const settings = await client.query('SELECT * FROM public.system_settings');
  console.log('System settings:');
  console.table(settings.rows);

  await client.end();
}

main().catch(console.error);

