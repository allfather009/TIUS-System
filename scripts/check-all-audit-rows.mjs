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

  const allRows = await client.query('SELECT * FROM public.audit_logs ORDER BY created_at DESC');
  console.log('All 11 rows in audit_logs:');
  allRows.rows.forEach((r, i) => {
    console.log(`[${i}] ID: ${r.id}, action: ${r.action}, actor: ${r.actor_name} (${r.actor_role}), target: ${r.entity_type}:${r.entity_id}, details: ${JSON.stringify(r.details)}`);
  });

  await client.end();
}

main().catch(console.error);

