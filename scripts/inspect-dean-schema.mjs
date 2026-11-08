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

  const statusType = await client.query(`
    SELECT data_type, udt_name 
    FROM information_schema.columns 
    WHERE table_name = 'timesheets' AND column_name = 'status';
  `);
  console.log('timesheet.status type:', statusType.rows);

  if (statusType.rows[0]?.udt_name) {
    const enumVals = await client.query(`
      SELECT enumlabel 
      FROM pg_enum 
      WHERE enumtypid = (SELECT oid FROM pg_type WHERE typname = $1);
    `, [statusType.rows[0].udt_name]);
    console.log('enum values for', statusType.rows[0].udt_name, ':', enumVals.rows.map(r => r.enumlabel));
  }

  const existingStatuses = await client.query(`
    SELECT status, count(*) 
    FROM public.timesheets 
    GROUP BY status;
  `);
  console.log('existing timesheet statuses in db:', existingStatuses.rows);

  const deans = await client.query(`
    SELECT id, name, email, role, department_id 
    FROM public.users 
    WHERE role::text ILIKE '%DEAN%' OR role::text ILIKE '%COORD%' OR role::text ILIKE '%ADMIN%';
  `);
  console.log('leadership users:', deans.rows);

  await client.end();
}
run().catch(console.error);
