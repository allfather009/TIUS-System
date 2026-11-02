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

  console.log('Dropping redundant audit triggers...');
  await client.query(`DROP TRIGGER IF EXISTS trg_audit_users ON public.users;`);
  await client.query(`DROP TRIGGER IF EXISTS trg_audit_timesheets ON public.timesheets;`);
  await client.query(`DROP FUNCTION IF EXISTS public.fn_audit_users();`);
  await client.query(`DROP FUNCTION IF EXISTS public.fn_audit_timesheets();`);
  console.log('Triggers dropped.');

  // Clean up test rows
  console.log('Cleaning up test rows in audit_logs...');
  await client.query(`DELETE FROM public.audit_logs WHERE actor_name = 'System Administrator';`);
  console.log('Cleaned up test rows.');

  await client.end();
}
main().catch(console.error);

