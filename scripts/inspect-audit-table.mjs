import fs from 'fs';
import { Client } from 'pg';

async function main() {
  const envContent = fs.readFileSync('.env.local', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.substring('DATABASE_URL='.length).trim();
  }
  
  if (!dbUrl) {
    throw new Error('DATABASE_URL not found in .env.local');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log('Connected to PostgreSQL.');

  const colRes = await client.query(`
    SELECT column_name, data_type, is_nullable, column_default 
    FROM information_schema.columns 
    WHERE table_name = 'audit_logs' AND table_schema = 'public'
    ORDER BY ordinal_position;
  `);
  console.log('Columns in public.audit_logs:');
  console.table(colRes.rows);

  const rowCountRes = await client.query(`SELECT COUNT(*) FROM public.audit_logs;`);
  console.log('Total rows in public.audit_logs:', rowCountRes.rows[0].count);

  const sampleRows = await client.query(`SELECT * FROM public.audit_logs ORDER BY created_at DESC LIMIT 10;`);
  console.log('Sample rows in public.audit_logs:');
  console.log(JSON.stringify(sampleRows.rows, null, 2));

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

