import fs from 'fs';
import { Client } from 'pg';

async function run() {
  const envContent = fs.readFileSync('.env.local', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.substring('DATABASE_URL='.length).trim();
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('1. Adding rejection_reason column to public.timesheets if not exists...');
  await client.query(`ALTER TABLE public.timesheets ADD COLUMN IF NOT EXISTS rejection_reason TEXT;`);
  console.log('Column added or already exists.');

  console.log('2. Inspecting and migrating existing timesheets...');
  const res = await client.query(`
    SELECT id, status, course_code, course_activity, session_type, notes, rejection_reason
    FROM public.timesheets
  `);

  for (const row of res.rows) {
    const rawNotes = row.notes || '';
    const rawActivity = row.course_activity || '';

    const matchNotes = rawNotes.match(/\[Rejected by (?:Coordinator|HoD):\s*([^\]]+)\]/i);
    const matchActivity = rawActivity.match(/\[Rejected by (?:Coordinator|HoD):\s*([^\]]+)\]/i);
    const match = matchNotes || matchActivity;

    let newRejectionReason = row.rejection_reason || null;
    let cleanNotes = rawNotes;
    let cleanActivity = rawActivity;

    if (match) {
      newRejectionReason = match[1].trim();
      cleanNotes = cleanNotes.replace(/\[Rejected by (?:Coordinator|HoD):[^\]]*\]/gi, '').trim();
      cleanActivity = cleanActivity.replace(/\[Rejected by (?:Coordinator|HoD):[^\]]*\]/gi, '').trim();
    }

    if (newRejectionReason !== row.rejection_reason || cleanNotes !== rawNotes || cleanActivity !== rawActivity) {
      console.log(`Updating row ${row.id}: reason='${newRejectionReason}', cleanNotes='${cleanNotes}'`);
      await client.query(`
        UPDATE public.timesheets
        SET rejection_reason = $1, notes = $2, course_activity = $3
        WHERE id = $4
      `, [newRejectionReason, cleanNotes, cleanActivity, row.id]);
    }
  }

  const updated = await client.query(`
    SELECT id, status, course_code, course_activity, session_type, notes, rejection_reason
    FROM public.timesheets
    WHERE status = 'REJECTED' OR rejection_reason IS NOT NULL;
  `);
  console.log('Updated rejected / with-reason rows:');
  console.table(updated.rows);

  await client.end();
}

run().catch(console.error);

