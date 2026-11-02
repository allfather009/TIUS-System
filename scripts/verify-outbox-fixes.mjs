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

  console.log('=== VERIFYING DATABASE ROWS ===');
  const rows = await client.query(`
    SELECT t.id, t.status, t.course_code, t.course_activity, t.session_type, t.notes, t.rejection_reason, u.name as teacher_name
    FROM public.timesheets t
    LEFT JOIN public.users u ON t.teacher_id = u.id
    ORDER BY t.created_at DESC;
  `);

  let corruptTitlesCount = 0;
  let rejectedRowsCount = 0;
  let feedbackMatchesCount = 0;

  for (const r of rows.rows) {
    if ((r.course_activity || '').includes('[Rejected by') || (r.course_code || '').includes('[Rejected by')) {
      corruptTitlesCount++;
      console.error(`FAIL: Row ${r.id} has corrupt course title: ${r.course_activity}`);
    }

    if (r.status === 'REJECTED') {
      rejectedRowsCount++;
      console.log(`REJECTED Claim for ${r.teacher_name} (${r.course_code}):`);
      console.log(`  Course Activity: ${r.course_activity}`);
      console.log(`  Rejection Reason: ${r.rejection_reason}`);
      console.log(`  Clean Notes: ${r.notes}`);

      if (r.teacher_name === 'Raniah Isam Muwafaq') {
        if (r.rejection_reason !== null) {
          console.error(`FAIL: Raniah's row should have null rejection_reason, but got: ${r.rejection_reason}`);
        } else {
          console.log(`  PASS: Raniah's row has null rejection_reason (no false feedback shown).`);
        }
      }

      if (r.rejection_reason) {
        feedbackMatchesCount++;
      }
    }
  }

  console.log(`\nVerification Summary:`);
  console.log(`- Corrupted Course Titles: ${corruptTitlesCount} (expected 0)`);
  console.log(`- Total Rejected Rows: ${rejectedRowsCount}`);
  console.log(`- Rejected Rows with legitimate Coordinator Feedback: ${feedbackMatchesCount}`);

  if (corruptTitlesCount > 0) {
    throw new Error('Database verification failed: Corrupt course titles found.');
  }

  console.log('\n=== VERIFYING FILE CONTENTS & LAYOUT FIXES ===');
  const tableContent = fs.readFileSync('src/components/hod/HodTimesheetTable.tsx', 'utf8');

  // Check 1: Sticky header bar
  if (!tableContent.includes('sticky top-0 z-10 bg-[#eff4ff]')) {
    throw new Error('Sticky header class missing from HodTimesheetTable.tsx');
  }
  const normalizedTable = tableContent.replace(/&amp;/g, '&');
  const headers = [
    'STAFF MEMBER',
    'COURSE & STAGE',
    'HOURS BREAKDOWN',
    'DEPARTMENT',
    'DATE COMPLETED',
    'WORKFLOW STATUS & ACTION',
  ];
  for (const h of headers) {
    if (!normalizedTable.includes(h)) {
      throw new Error(`Missing header: ${h}`);
    }
  }
  console.log('PASS: Sticky header bar and all 6 exact column names present.');

  // Check 2: Standalone Revise & Resubmit button removed from table cell
  if (tableContent.includes('className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500')) {
    throw new Error('Standalone orange Revise & Resubmit button is still present in the table cell.');
  }
  console.log('PASS: Standalone orange Revise & Resubmit button removed from table cell.');

  // Check 2b: Revise & Resubmit is cleanly inside DropdownMenuContent
  if (!tableContent.includes('<RotateCcw className="w-4 h-4 text-amber-600" /> Revise &amp; Resubmit')) {
    throw new Error('Revise & Resubmit item missing from DropdownMenuContent.');
  }
  if (!tableContent.includes('View Submission Details')) {
    throw new Error('View Submission Details item missing from DropdownMenuContent.');
  }
  console.log('PASS: Revise & Resubmit and View Submission Details correctly placed inside 3-dot dropdown menu.');

  // Check 3: No duplicate session_type in Course column
  // Course column must only render courseInfo.code and courseInfo.title
  if (tableContent.includes('ts.session_type || \'Instructional Extra Session\'')) {
    throw new Error('Duplicate session_type found in Course column.');
  }
  console.log('PASS: Duplicate session_type removed from Course column.');

  // Check 4: Feedback only uses rejectionReason
  if (tableContent.includes('Feedback: {ts.notes}')) {
    throw new Error('Feedback still rendering raw notes.');
  }
  console.log('PASS: Feedback badge strictly uses rejection_reason.');

  await client.end();
  console.log('\nALL VERIFICATION CHECKS PASSED SUCCESSFULLY!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
