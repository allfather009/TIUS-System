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

  const pubRes = await client.query(`
    SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
  `);
  console.log('Tables in supabase_realtime publication:');
  console.table(pubRes.rows);

  const isAuditInPub = pubRes.rows.some((r) => r.tablename === 'audit_logs');
  if (!isAuditInPub) {
    console.log('Adding audit_logs to supabase_realtime publication...');
    await client.query(`ALTER PUBLICATION supabase_realtime ADD TABLE public.audit_logs;`);
    console.log('Added public.audit_logs to supabase_realtime.');
  } else {
    console.log('audit_logs is already in supabase_realtime publication.');
  }

  await client.end();
}

main().catch(console.error);

