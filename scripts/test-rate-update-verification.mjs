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

  console.log('--- Step 1: Check initial Assistant Professor rate in DB ---');
  const initRes = await client.query(`
    SELECT id, title, hourly_rate, hourly_rate_iqd
    FROM public.academic_rates
    WHERE title = 'Assistant Professor';
  `);
  console.log('Initial Assistant Professor row:');
  console.table(initRes.rows);
  const targetId = initRes.rows[0].id;

  console.log('\n--- Step 2: Trigger rate update via PATCH http://localhost:3000/api/admin/rates ---');
  const patchRes = await fetch('http://localhost:3000/api/admin/rates', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: targetId,
      hourly_rate_iqd: 25000,
      actor: {
        id: '83882ad2-3d18-4e23-b37e-52146b9865ff',
        name: 'Barez Hassan (Super Admin)',
        email: 'barez.hassan@tiu.edu.iq',
        role: 'SUPER_ADMIN',
      },
    }),
  });

  const patchJson = await patchRes.json();
  console.log('PATCH response status:', patchRes.status);
  console.log('PATCH response data:', JSON.stringify(patchJson, null, 2));

  if (!patchJson.success) {
    throw new Error('PATCH failed: ' + patchJson.error);
  }

  console.log('\n--- Step 3: Verify public.academic_rates in PostgreSQL ---');
  const dbVerify = await client.query(`
    SELECT id, title, hourly_rate, hourly_rate_iqd, updated_at
    FROM public.academic_rates
    WHERE id = $1;
  `, [targetId]);
  console.table(dbVerify.rows);

  const updatedRow = dbVerify.rows[0];
  const exactIqd = Number(updatedRow.hourly_rate_iqd);
  const exactUsd = Number(updatedRow.hourly_rate);

  console.log(`Verified IQD: ${exactIqd} (expected 25000)`);
  console.log(`Verified USD: ${exactUsd} (expected 16.666667)`);

  if (exactIqd !== 25000) {
    throw new Error(`Expected 25000 IQD but found ${exactIqd}`);
  }
  if (Math.abs(exactUsd - 16.666667) > 0.00001) {
    throw new Error(`Expected ~16.666667 USD but found ${exactUsd}`);
  }

  console.log('\n--- Step 4: Verify public.audit_logs in PostgreSQL ---');
  const auditRes = await client.query(`
    SELECT id, created_at, action_type, category, actor_name, actor_role, target_label, summary, old_values, new_values
    FROM public.audit_logs
    WHERE entity_id = $1
    ORDER BY created_at DESC
    LIMIT 1;
  `, [targetId]);

  console.table(auditRes.rows);
  const auditRow = auditRes.rows[0];

  console.log('Summary:', auditRow.summary);
  console.log('Old values:', JSON.stringify(auditRow.old_values));
  console.log('New values:', JSON.stringify(auditRow.new_values));

  if (!auditRow.summary.includes('20,000 IQD/hr → 25,000 IQD/hr')) {
    throw new Error(`Summary does not match expected IQD transition: "${auditRow.summary}"`);
  }

  // Verify zero floating point artifacts in audit log JSON
  const rawAuditJson = JSON.stringify({ old: auditRow.old_values, new: auditRow.new_values });
  if (rawAuditJson.includes('13.333333333333334') || rawAuditJson.includes('16.666666666666668')) {
    throw new Error(`Found floating-point artifacts in audit log: ${rawAuditJson}`);
  }
  console.log('Zero floating-point artifacts verified in audit log values!');

  console.log('\n--- Step 5: Verify GET /api/admin/audit returns the event ---');
  const getAuditRes = await fetch('http://localhost:3000/api/admin/audit');
  const auditData = await getAuditRes.json();
  const foundLog = auditData.data?.find((l) => l.id === auditRow.id);

  if (!foundLog) {
    throw new Error('Audit log event was not found in GET /api/admin/audit response!');
  }
  console.log('Audit log successfully returned by GET /api/admin/audit:');
  console.log({
    id: foundLog.id,
    action: foundLog.action_type,
    actor: `${foundLog.actor_name} (${foundLog.actor_role})`,
    summary: foundLog.summary,
    target: foundLog.target_label,
  });

  console.log('\n--- Step 6: Verify GET /api/admin/rates returns high precision rates ---');
  const getRatesRes = await fetch('http://localhost:3000/api/admin/rates');
  const ratesData = await getRatesRes.json();
  const asstProf = ratesData.data?.find((r) => r.id === targetId);
  console.log('Assistant Professor from /api/admin/rates:');
  console.log(asstProf);

  if (asstProf.hourly_rate_iqd !== 25000) {
    throw new Error(`Expected 25000 IQD from API but got ${asstProf.hourly_rate_iqd}`);
  }

  await client.end();
  console.log('\n=== ALL VERIFICATION CHECKS PASSED PERFECTLY! ===');
}

main().catch((err) => {
  console.error('VERIFICATION ERROR:', err);
  process.exit(1);
});

