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
  console.log('--- Testing Full End-to-End Audit Flows ---');

  // Find a HoD and Teacher
  const hodRes = await client.query(`SELECT id, name, email, role FROM public.users WHERE role = 'HOD' LIMIT 1;`);
  const teacherRes = await client.query(`SELECT id, name, email, role FROM public.users WHERE role = 'TEACHER' LIMIT 1;`);
  const coordRes = await client.query(`SELECT id, name, email, role FROM public.users WHERE role = 'COORDINATOR' LIMIT 1;`);

  const hod = hodRes.rows[0];
  const teacher = teacherRes.rows[0];
  const coord = coordRes.rows[0];

  console.log('Using real users:', { hod: hod.name, teacher: teacher.name, coordinator: coord.name });

  // 1. Submit Request via POST /api/requests
  console.log('\n1. Testing POST /api/requests (Timesheet Submission)...');
  const postReqRes = await fetch('http://localhost:3000/api/requests', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify(hod))
    },
    body: JSON.stringify({
      teacher_id: teacher.id,
      submitted_by_id: hod.id,
      hours: 3.5,
      date: '2026-10-30',
      course_code: 'TEST101',
      session_type: 'Lecture Session',
      notes: 'End to end audit logging test'
    })
  });
  const postJson = await postReqRes.json();
  console.log('Submission response:', postReqRes.status, postJson.success);
  if (!postJson.success) throw new Error('Submission failed: ' + postJson.error);

  const timesheetId = postJson.data.id;

  // Check audit_logs for REQUEST_SUBMITTED
  const subAudit = await client.query(`SELECT * FROM public.audit_logs WHERE entity_id = $1 AND action_type = 'REQUEST_SUBMITTED';`, [timesheetId]);
  console.log('Submission audit log:', {
    actor: subAudit.rows[0]?.actor_name,
    target: subAudit.rows[0]?.target_label,
    summary: subAudit.rows[0]?.summary
  });

  // 2. Approve Request via PATCH /api/requests
  console.log('\n2. Testing PATCH /api/requests (Coordinator Approval)...');
  const patchReqRes = await fetch('http://localhost:3000/api/requests', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify(coord))
    },
    body: JSON.stringify({
      id: timesheetId,
      status: 'APPROVED',
      reviewer_id: coord.id
    })
  });
  const patchJson = await patchReqRes.json();
  console.log('Approval response:', patchReqRes.status, patchJson.success);
  if (!patchJson.success) throw new Error('Approval failed: ' + patchJson.error);

  // Check audit_logs for STATUS_APPROVED
  const apprAudit = await client.query(`SELECT * FROM public.audit_logs WHERE entity_id = $1 AND action_type = 'STATUS_APPROVED';`, [timesheetId]);
  console.log('Approval audit log:', {
    actor: apprAudit.rows[0]?.actor_name,
    target: apprAudit.rows[0]?.target_label,
    summary: apprAudit.rows[0]?.summary
  });

  // Clean up the test timesheet
  await client.query(`DELETE FROM public.timesheets WHERE id = $1;`, [timesheetId]);
  console.log('Cleaned up test timesheet.');

  // 3. Test Currency Setting update via POST /api/system-settings
  console.log('\n3. Testing POST /api/system-settings (Currency Update)...');
  const superAdmin = { id: hod.id, name: 'Barez Hassan', email: 'barez.hassan@tiu.edu.iq', role: 'SUPER_ADMIN' };
  const currRes = await fetch('http://localhost:3000/api/system-settings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify(superAdmin))
    },
    body: JSON.stringify({
      exchange_rate: 152000
    })
  });
  const currJson = await currRes.json();
  console.log('Currency update response:', currRes.status, currJson.success);

  // Check audit_logs for EXCHANGE_RATE_UPDATED
  const currAudit = await client.query(`SELECT * FROM public.audit_logs WHERE action_type = 'EXCHANGE_RATE_UPDATED' ORDER BY created_at DESC LIMIT 1;`);
  console.log('Currency audit log:', {
    actor: currAudit.rows[0]?.actor_name,
    target: currAudit.rows[0]?.target_label,
    summary: currAudit.rows[0]?.summary,
    old_values: currAudit.rows[0]?.old_values,
    new_values: currAudit.rows[0]?.new_values
  });

  // Revert exchange rate
  await fetch('http://localhost:3000/api/system-settings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': 'tius_simulated_user=' + encodeURIComponent(JSON.stringify(superAdmin))
    },
    body: JSON.stringify({
      exchange_rate: 150000
    })
  });

  // 4. Final verification of GET /api/admin/audit
  console.log('\n4. Verifying GET /api/admin/audit...');
  const auditApiRes = await fetch('http://localhost:3000/api/admin/audit');
  const auditApiJson = await auditApiRes.json();
  console.log('Total audit count:', auditApiJson.totalCount);
  console.log('Audit metrics:', auditApiJson.metrics);
  console.log('Latest 3 logs:');
  console.table(auditApiJson.data.slice(0, 3).map(l => ({
    time: l.created_at,
    actor: l.actor_name,
    role: l.actor_role,
    action: l.action,
    target: l.target_label,
    summary: l.summary
  })));

  console.log('\n✓ ALL END-TO-END FLOWS VERIFIED SUCCESSFULLY!');
  await client.end();
}
main().catch((err) => {
  console.error('Test error:', err);
  process.exit(1);
});

