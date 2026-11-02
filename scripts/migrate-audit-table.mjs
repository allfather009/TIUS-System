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
  console.log('Connected to PostgreSQL database.');

  // 1. Add missing columns
  console.log('Adding columns to public.audit_logs...');
  await client.query(`
    ALTER TABLE public.audit_logs 
      ALTER COLUMN entity_id TYPE text USING entity_id::text;
  `);

  await client.query(`
    ALTER TABLE public.audit_logs
      ADD COLUMN IF NOT EXISTS actor_email text,
      ADD COLUMN IF NOT EXISTS action_type text,
      ADD COLUMN IF NOT EXISTS category text,
      ADD COLUMN IF NOT EXISTS target_label text,
      ADD COLUMN IF NOT EXISTS summary text,
      ADD COLUMN IF NOT EXISTS old_values jsonb DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS new_values jsonb DEFAULT '{}'::jsonb;
  `);
  console.log('Columns added/verified.');

  // 2. Delete any fake/mock rows inside public.audit_logs if any exist
  console.log('Checking for fake/mock rows in public.audit_logs...');
  const deleteFakeRes = await client.query(`
    DELETE FROM public.audit_logs
    WHERE id::text LIKE 'synth-%'
       OR actor_name = 'Dr. Sarah Al-Bayati'
       OR (actor_name = 'Barez Hassan' AND summary LIKE '%fake%')
       OR (details->>'change_summary' LIKE '%fake%');
  `);
  console.log(`Deleted ${deleteFakeRes.rowCount} fake/mock rows.`);

  // 3. Backfill existing rows so action_type, category, summary, etc. are populated
  await client.query(`
    UPDATE public.audit_logs
    SET 
      action_type = COALESCE(action_type, action),
      category = COALESCE(category, 'WORKFLOW'),
      target_label = COALESCE(target_label, details->>'course_code', details->>'target_name', 'Timesheet Request'),
      summary = COALESCE(summary, details->>'change_summary', 
        CASE 
          WHEN action = 'APPROVE_REQUEST' OR action = 'STATUS_APPROVED' THEN 'Approved timesheet'
          WHEN action = 'REJECT_REQUEST' OR action = 'STATUS_REJECTED' THEN 'Rejected timesheet: ' || COALESCE(details->>'rejection_reason', 'No reason specified')
          ELSE action
        END
      ),
      old_values = COALESCE(old_values, 
        CASE WHEN details ? 'previous_status' THEN jsonb_build_object('status', details->'previous_status') ELSE '{}'::jsonb END
      ),
      new_values = COALESCE(new_values, 
        CASE WHEN details ? 'new_status' THEN jsonb_build_object('status', details->'new_status', 'rejection_reason', details->'rejection_reason') ELSE '{}'::jsonb END
      )
    WHERE action_type IS NULL OR category IS NULL OR summary IS NULL;
  `);
  console.log('Existing rows backfilled.');

  // 4. Verify columns
  const colRes = await client.query(`
    SELECT column_name, data_type, is_nullable, column_default 
    FROM information_schema.columns 
    WHERE table_name = 'audit_logs' AND table_schema = 'public'
    ORDER BY ordinal_position;
  `);
  console.log('Updated columns in public.audit_logs:');
  console.table(colRes.rows);

  // 5. Verify sample row
  const sampleRes = await client.query(`SELECT * FROM public.audit_logs ORDER BY created_at DESC LIMIT 2;`);
  console.log('Sample rows in public.audit_logs:', sampleRes.rows);

  await client.end();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

