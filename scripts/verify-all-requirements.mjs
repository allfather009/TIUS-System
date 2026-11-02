import fs from 'fs';
import { Client } from 'pg';

async function verifyAll() {
  const envContent = fs.readFileSync('.env.local', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.substring('DATABASE_URL='.length).trim();
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('====================================================');
  console.log('1. VERIFYING AUDIT LOGS FOR CYCLE_UPDATED');
  console.log('====================================================');
  const auditRes = await client.query(`
    SELECT id, action_type, category, entity_type, target_label, summary, old_values, new_values, actor_name, actor_role, created_at
    FROM public.audit_logs
    WHERE action_type = 'CYCLE_UPDATED'
    ORDER BY created_at DESC
    LIMIT 5
  `);
  console.log('Found', auditRes.rows.length, 'CYCLE_UPDATED audit logs in public.audit_logs:');
  auditRes.rows.forEach(r => {
    console.log(`- [${r.created_at}] [${r.category}] ${r.action_type}: ${r.summary} by ${r.actor_name} (${r.actor_role})`);
    console.log(`  old_values:`, r.old_values);
    console.log(`  new_values:`, r.new_values);
  });

  console.log('\n====================================================');
  console.log('2. VERIFYING API /api/admin/audit RETURNS CYCLE_UPDATED');
  console.log('====================================================');
  const auditApiRes = await fetch('http://localhost:3000/api/admin/audit?category=FINANCE');
  const auditApiJson = await auditApiRes.json();
  const hasCycleUpdated = auditApiJson.data?.some(d => d.action_type === 'CYCLE_UPDATED');
  console.log('API /api/admin/audit includes CYCLE_UPDATED:', hasCycleUpdated);
  const firstCycleLog = auditApiJson.data?.find(d => d.action_type === 'CYCLE_UPDATED');
  console.log('Sample audit log returned to UI:', firstCycleLog);

  console.log('\n====================================================');
  console.log('3. VERIFYING /finance ENDPOINTS & DATA VISIBILITY');
  console.log('====================================================');
  const financePageRes = await fetch('http://localhost:3000/finance', {
    headers: {
      'Cookie': 'tius_session=%7B%22id%22%3A%223173be76-e43d-499e-869c-fefc30cac0e5%22%2C%22name%22%3A%22Barez+Hassan%22%2C%22email%22%3A%22barez.hassan%40tiu.edu.iq%22%2C%22role%22%3A%22ACCOUNTANT%22%7D'
    }
  });
  console.log('/finance HTTP status for ACCOUNTANT:', financePageRes.status);

  console.log('\nAll checks completed.');
  await client.end();
}

verifyAll().catch(console.error);

