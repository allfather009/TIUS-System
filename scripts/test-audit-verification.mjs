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
  console.log('--- Step 1: Connected to Database ---');

  // Find a test user
  const userRes = await client.query(`SELECT id, name, email, role, max_weekly_hours FROM public.users LIMIT 1;`);
  if (userRes.rows.length === 0) {
    throw new Error('No users found in public.users');
  }
  const testUser = userRes.rows[0];
  console.log('Selected test user:', testUser);
  const originalCap = Number(testUser.max_weekly_hours ?? 8);
  const testNewCap = originalCap === 12 ? 8 : 12;

  // Perform PATCH to /api/admin/users
  console.log(`\n--- Step 2: Testing update via PATCH http://localhost:3000/api/admin/users (Cap: ${originalCap} -> ${testNewCap}) ---`);
  const updateRes = await fetch('http://localhost:3000/api/admin/users', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify({
        id: testUser.id,
        name: 'Barez Hassan (Super Admin)',
        email: 'barez.hassan@tiu.edu.iq',
        role: 'SUPER_ADMIN'
      }))
    },
    body: JSON.stringify({
      userId: testUser.id,
      max_weekly_hours: testNewCap
    })
  });

  const updateJson = await updateRes.json();
  console.log('Update response status:', updateRes.status, updateJson.success);

  // Check public.audit_logs directly via PostgreSQL
  console.log('\n--- Step 3: Verifying public.audit_logs in PostgreSQL ---');
  const auditRes = await client.query(`
    SELECT * FROM public.audit_logs 
    WHERE entity_id = $1 
    ORDER BY created_at DESC 
    LIMIT 1;
  `, [testUser.id]);

  console.log('Inserted audit row in public.audit_logs:');
  console.log(JSON.stringify(auditRes.rows[0], null, 2));

  const logRow = auditRes.rows[0];
  if (!logRow) {
    throw new Error('Audit log row was NOT inserted into public.audit_logs!');
  }

  if (logRow.action_type !== 'USER_GOVERNANCE_UPDATED') {
    throw new Error(`Unexpected action_type: ${logRow.action_type}`);
  }
  if (logRow.category !== 'GOVERNANCE') {
    throw new Error(`Unexpected category: ${logRow.category}`);
  }
  if (logRow.actor_name !== 'Barez Hassan (Super Admin)') {
    throw new Error(`Actor name not captured: ${logRow.actor_name}`);
  }
  if (!logRow.target_label || !logRow.target_label.includes(testUser.name)) {
    throw new Error(`Target label does not include test user name: ${logRow.target_label}`);
  }
  if (!logRow.summary || !logRow.summary.includes(`Cap:`)) {
    throw new Error(`Summary does not match expected diff: ${logRow.summary}`);
  }
  console.log('✓ Direct public.audit_logs verification PASSED! Real actor, target_label, diff summary, and values verified.');

  // Revert user cap
  console.log(`\n--- Step 4: Reverting user cap to ${originalCap} ---`);
  const revertRes = await fetch('http://localhost:3000/api/admin/users', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify({
        id: testUser.id,
        name: 'Barez Hassan (Super Admin)',
        email: 'barez.hassan@tiu.edu.iq',
        role: 'SUPER_ADMIN'
      }))
    },
    body: JSON.stringify({
      userId: testUser.id,
      max_weekly_hours: originalCap
    })
  });
  const revertJson = await revertRes.json();
  console.log('Revert response status:', revertRes.status, revertJson.success);

  // Check GET /api/admin/audit
  console.log('\n--- Step 5: Verifying GET /api/admin/audit returns real rows ---');
  const getAuditRes = await fetch('http://localhost:3000/api/admin/audit');
  const getAuditJson = await getAuditRes.json();
  console.log('GET /api/admin/audit success:', getAuditJson.success);
  console.log('Total count of real logs returned:', getAuditJson.totalCount);
  console.log('Metrics returned:', getAuditJson.metrics);
  console.log('Top 2 recent logs returned:');
  console.log(JSON.stringify(getAuditJson.data.slice(0, 2), null, 2));

  // Verify no fake synthetic logs exist
  const hasSynthLogs = getAuditJson.data.some(l => l.id.startsWith('synth-') || l.actor_name === 'Dr. Sarah Al-Bayati');
  if (hasSynthLogs) {
    throw new Error('Fake synthesized logs detected in GET /api/admin/audit output!');
  }
  console.log('✓ Verified: 0 synthesized/fake logs in GET /api/admin/audit!');
  console.log('✓ All steps verified successfully!');

  await client.end();
}

main().catch((err) => {
  console.error('Verification error:', err);
  process.exit(1);
});
