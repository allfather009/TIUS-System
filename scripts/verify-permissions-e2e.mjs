#!/usr/bin/env node
/**
 * Standalone, non-destructive black-box acceptance & regression verification suite
 * for all 16 dynamic Role & User permissions, 4-layer precedence, fresh session state,
 * non-looping middleware redirects, SUPER_ADMIN immutability, Acting Dean Coverage,
 * PAID immutability trigger, and audit_logs write events.
 *
 * All DB changes made during testing are snapshotted upfront and unconditionally
 * restored inside `try ... finally`.
 */
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// 1. Environment loading (.env.local without overriding explicit env vars)
// ---------------------------------------------------------------------------
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env.local'));

if (!process.env.DATABASE_URL) {
  console.error('FATAL: DATABASE_URL is required in environment or .env.local');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 2. Date / Cycle Helpers
// ---------------------------------------------------------------------------
const BAGHDAD_TZ = 'Asia/Baghdad';

function formatDateInBaghdad(dt) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BAGHDAD_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function getBaghdadDateStr(dateInput) {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (trimmed.length > 0) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) return formatDateInBaghdad(parsed);
    }
  }
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return formatDateInBaghdad(dateInput);
  }
  return formatDateInBaghdad(new Date());
}

function parseDateMidday(dateStr) {
  const clean = getBaghdadDateStr(dateStr);
  const [y, m, d] = clean.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function toIsoDate(dt) {
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function getLastThursdayOfMonth(year, monthIndex) {
  const d = new Date(year, monthIndex + 1, 0, 12, 0, 0);
  while (d.getDay() !== 4) d.setDate(d.getDate() - 1);
  return d;
}

function getTIUPayrollCycleForMonth(year, monthIndex) {
  const prevLastThu = getLastThursdayOfMonth(year, monthIndex - 1);
  const startDt = new Date(
    prevLastThu.getFullYear(),
    prevLastThu.getMonth(),
    prevLastThu.getDate() + 3,
    12,
    0,
    0
  );
  const endDt = getLastThursdayOfMonth(year, monthIndex);
  const startDate = toIsoDate(startDt);
  const endDate = toIsoDate(endDt);
  return { startDate, endDate, key: `${startDate}_${endDate}` };
}

function getActiveTIUPayrollCycle(referenceDate) {
  const dStr = getBaghdadDateStr(referenceDate);
  const d = parseDateMidday(dStr);
  const year = d.getFullYear();
  const monthIndex = d.getMonth();
  const lastThuStr = toIsoDate(getLastThursdayOfMonth(year, monthIndex));
  if (dStr > lastThuStr) {
    const nextMonth = new Date(year, monthIndex + 1, 1, 12, 0, 0);
    return getTIUPayrollCycleForMonth(nextMonth.getFullYear(), nextMonth.getMonth());
  }
  return getTIUPayrollCycleForMonth(year, monthIndex);
}

function getPreviousTIUPayrollCycle(currentCycleStart) {
  const parsed = parseDateMidday(currentCycleStart);
  const prevEnd = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() - 3, 12, 0, 0);
  return getTIUPayrollCycleForMonth(prevEnd.getFullYear(), prevEnd.getMonth());
}

function getUniversityWeekBounds(dateStr) {
  const d = parseDateMidday(dateStr);
  const day = d.getDay();
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day, 12, 0, 0);
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (6 - day), 12, 0, 0);
  return { startDate: toIsoDate(start), endDate: toIsoDate(end) };
}

function isUniversityWeekend(dateStr) {
  const day = parseDateMidday(dateStr).getDay();
  return day === 5 || day === 6;
}

// ---------------------------------------------------------------------------
// 3. Server & HTTP Helpers
// ---------------------------------------------------------------------------
async function findFreePort(preferredPort = 3098) {
  const tryPort = (port) =>
    new Promise((resolve) => {
      const server = net.createServer();
      server.unref();
      server.on('error', () => resolve(null));
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const chosen = typeof addr === 'object' && addr ? addr.port : port;
        server.close(() => resolve(chosen));
      });
    });
  return (await tryPort(preferredPort)) || (await tryPort(0));
}

async function isServerResponding(baseUrl) {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/login`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

async function waitForServerReady(baseUrl, childProc, logsBuffer, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childProc.exitCode !== null) {
      throw new Error(
        `Spawned Next.js server exited prematurely (${childProc.exitCode}).\n${logsBuffer.slice(-30).join('')}`
      );
    }
    if (await isServerResponding(baseUrl)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for Next.js server at ${baseUrl}`);
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {}
  }
}

function extractSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function parseSetCookieMap(setCookieHeaders) {
  const map = new Map();
  for (const header of setCookieHeaders) {
    const [nameVal] = header.split(';').map((p) => p.trim());
    const eqIdx = nameVal.indexOf('=');
    if (eqIdx <= 0) continue;
    map.set(nameVal.slice(0, eqIdx).trim(), nameVal.slice(eqIdx + 1).trim());
  }
  return map;
}

function buildCookieHeader(cookieMap) {
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function signAuthTokenSync(uid, ttlSeconds = 3600) {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!secret) throw new Error('Missing SESSION_SECRET / SUPABASE_SERVICE_ROLE_KEY');
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ uid, exp }), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

async function loginFixture(baseUrl, userObj, canUseDevLogin, devPassword) {
  if (canUseDevLogin && devPassword) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: userObj.email, password: devPassword }),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    if (res.status === 200 && json?.success) {
      return buildCookieHeader(parseSetCookieMap(extractSetCookies(res)));
    }
  }
  const token = signAuthTokenSync(userObj.id);
  const sessionPayload = {
    id: userObj.id,
    userId: userObj.id,
    email: userObj.email,
    role: userObj.role || 'TEACHER',
    roles: userObj.effectiveRoles || [userObj.role || 'TEACHER'],
    isSimulation: false,
  };
  return `tius_auth=${token}; tius_session=${encodeURIComponent(JSON.stringify(sessionPayload))}`;
}

async function httpFetch(baseUrl, pathname, { method = 'GET', cookie = '', body = undefined } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  return {
    status: res.status,
    headers: res.headers,
    location: res.headers.get('location') || null,
    json,
    text,
  };
}

// ---------------------------------------------------------------------------
// 4. Fixture Discovery
// ---------------------------------------------------------------------------
async function discoverFixtures(pool) {
  const { rows: users } = await pool.query(`
    SELECT u.id, u.name, u.email, u.role, u.roles, u.department_id, u.department_ids,
           u.managed_department_ids, u.managed_faculty_id, u.academic_title, u.hourly_rate,
           u.max_weekly_hours, u.custom_permissions
    FROM public.users u
    WHERE u.is_active IS NOT FALSE
  `);
  const { rows: dhRows } = await pool.query(`SELECT department_id, user_id FROM public.department_heads`);
  const { rows: facRows } = await pool.query(`SELECT id, name, dean_user_id FROM public.faculties`);
  const { rows: deptRows } = await pool.query(`SELECT id, name, faculty_id FROM public.departments`);
  const { rows: stageRows } = await pool.query(`SELECT id, department_id, level, name FROM public.stages`);

  const dhByUser = new Map();
  for (const r of dhRows) {
    if (!dhByUser.has(r.user_id)) dhByUser.set(r.user_id, []);
    dhByUser.get(r.user_id).push(r.department_id);
  }
  const facByDean = new Map();
  for (const f of facRows) {
    if (f.dean_user_id) facByDean.set(f.dean_user_id, f.id);
  }

  const enriched = users.map((u) => {
    const roles = new Set([u.role, ...(Array.isArray(u.roles) ? u.roles : [])].filter(Boolean));
    const managedDepts = Array.from(
      new Set([
        ...(Array.isArray(u.managed_department_ids) ? u.managed_department_ids : []),
        ...(dhByUser.get(u.id) || []),
      ])
    );
    const managedFacultyId = u.managed_faculty_id || facByDean.get(u.id) || null;
    if (managedDepts.length > 0) roles.add('HOD');
    if (managedFacultyId) roles.add('DEAN');
    return {
      ...u,
      effectiveRoles: Array.from(roles),
      managedDepts,
      managedFacultyId,
      customPerms: u.custom_permissions && typeof u.custom_permissions === 'object' ? u.custom_permissions : {},
    };
  });

  const superAdmin = enriched.find((u) => u.effectiveRoles.includes('SUPER_ADMIN'));
  const itAdmin = enriched.find(
    (u) =>
      u.effectiveRoles.includes('IT_ADMIN') &&
      !u.effectiveRoles.includes('SUPER_ADMIN') &&
      !u.effectiveRoles.includes('ACCOUNTANT') &&
      !u.effectiveRoles.includes('COORDINATOR')
  );
  const accountant = enriched.find(
    (u) =>
      u.effectiveRoles.includes('ACCOUNTANT') &&
      !u.effectiveRoles.includes('SUPER_ADMIN') &&
      !u.effectiveRoles.includes('IT_ADMIN')
  );
  const coordinator = enriched.find(
    (u) =>
      u.effectiveRoles.includes('COORDINATOR') &&
      !u.effectiveRoles.includes('SUPER_ADMIN') &&
      !u.effectiveRoles.includes('ACCOUNTANT') &&
      !u.effectiveRoles.includes('DEAN')
  );

  // Clean single-role TEACHER (no leadership/admin roles)
  let pureTeacher = enriched.find(
    (u) =>
      u.effectiveRoles.length === 1 &&
      u.effectiveRoles[0] === 'TEACHER' &&
      Boolean(u.department_id)
  );
  if (!pureTeacher) {
    pureTeacher = enriched.find(
      (u) =>
        u.effectiveRoles.includes('TEACHER') &&
        !u.effectiveRoles.some((r) =>
          ['SUPER_ADMIN', 'IT_ADMIN', 'ACCOUNTANT', 'COORDINATOR', 'DEAN', 'HOD'].includes(r)
        )
    );
  }

  let hod = null;
  let dean = null;
  let dept = null;
  let deptTeacher = null;
  let otherDept = null;

  for (const candHod of enriched) {
    if (
      !candHod.effectiveRoles.includes('HOD') ||
      candHod.effectiveRoles.includes('DEAN') ||
      candHod.effectiveRoles.includes('SUPER_ADMIN') ||
      candHod.effectiveRoles.includes('COORDINATOR') ||
      candHod.effectiveRoles.includes('ACCOUNTANT')
    ) {
      continue;
    }
    for (const dId of candHod.managedDepts) {
      const dObj = deptRows.find((d) => d.id === dId);
      if (!dObj || !dObj.faculty_id) continue;
      const candDean = enriched.find(
        (u) =>
          u.id !== candHod.id &&
          u.effectiveRoles.includes('DEAN') &&
          !u.effectiveRoles.includes('SUPER_ADMIN') &&
          !u.effectiveRoles.includes('COORDINATOR') &&
          u.managedFacultyId === dObj.faculty_id
      );
      if (!candDean) continue;
      const candTeacher = enriched.find(
        (u) =>
          u.id !== candHod.id &&
          u.id !== candDean.id &&
          !u.effectiveRoles.includes('SUPER_ADMIN') &&
          (u.department_id === dId ||
            (Array.isArray(u.department_ids) && u.department_ids.includes(dId)))
      );
      if (!candTeacher) continue;
      const candOtherDept =
        deptRows.find((d) => !candHod.managedDepts.includes(d.id) && d.faculty_id !== dObj.faculty_id) ||
        deptRows.find((d) => !candHod.managedDepts.includes(d.id));
      if (!candOtherDept) continue;

      hod = candHod;
      dean = candDean;
      dept = dObj;
      deptTeacher = candTeacher;
      otherDept = candOtherDept;
      break;
    }
    if (hod) break;
  }

  // Ensure pureTeacher belongs to a known dept (fall back to deptTeacher if needed)
  if (!pureTeacher) pureTeacher = deptTeacher;
  const teacherDept =
    deptRows.find((d) => d.id === pureTeacher.department_id) || dept;
  const deptStage = stageRows.find((s) => s.department_id === dept.id) || stageRows[0] || null;
  const teacherStage = stageRows.find((s) => s.department_id === teacherDept.id) || null;
  const otherStage = stageRows.find((s) => s.department_id === otherDept.id) || null;

  assert.ok(superAdmin, 'Fixture missing: active SUPER_ADMIN');
  assert.ok(itAdmin, 'Fixture missing: active IT_ADMIN (non-SuperAdmin)');
  assert.ok(accountant, 'Fixture missing: active ACCOUNTANT (non-SuperAdmin)');
  assert.ok(coordinator, 'Fixture missing: active COORDINATOR (non-SuperAdmin/Dean/Accountant)');
  assert.ok(hod && dean && dept && deptTeacher && otherDept, 'Fixture missing: HOD/DEAN/DEPT tuple');
  assert.ok(pureTeacher, 'Fixture missing: TEACHER');

  return {
    superAdmin,
    itAdmin,
    accountant,
    coordinator,
    hod,
    dean,
    dept,
    deptTeacher,
    pureTeacher,
    teacherDept,
    otherDept,
    deptStage,
    teacherStage,
    otherStage,
    facRows,
    deptRows,
  };
}

async function pickZeroHourPreviousCycleWeekday(pool, teacherId, prevCycle) {
  const { rows: existing } = await pool.query(
    `SELECT date, hours FROM public.timesheets
     WHERE teacher_id = $1
       AND date >= $2::date - INTERVAL '7 days'
       AND date <= $3::date + INTERVAL '7 days'
       AND UPPER(COALESCE(status, '')) NOT IN ('REJECTED','REJECTED_BY_DEAN','REJECTED_BY_HOD','REJECTED_BY_COORDINATOR','EXPIRED','ARCHIVED')`,
    [teacherId, prevCycle.startDate, prevCycle.endDate]
  );
  const endDt = parseDateMidday(prevCycle.endDate);
  const startDt = parseDateMidday(prevCycle.startDate);
  for (let dt = new Date(endDt); dt >= startDt; dt.setDate(dt.getDate() - 1)) {
    const dateStr = toIsoDate(dt);
    if (isUniversityWeekend(dateStr)) continue;
    const week = getUniversityWeekBounds(dateStr);
    const weekHours = existing
      .filter((r) => {
        const d = getBaghdadDateStr(r.date);
        return d >= week.startDate && d <= week.endDate;
      })
      .reduce((sum, r) => sum + Number(r.hours || 0), 0);
    if (weekHours === 0) return dateStr;
  }
  throw new Error(`No zero-hour weekday found for teacher ${teacherId} in ${prevCycle.key}`);
}

// ---------------------------------------------------------------------------
// 5. Main E2E Permission & Guardrail Verification
// ---------------------------------------------------------------------------
async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (err) => {
    console.warn('[Pool] Idle client error (ignored; pool will reconnect):', err.message);
  });

  const testStartIso = new Date().toISOString();
  const createdTimesheetIds = [];
  const createdRateIds = [];
  const createdCourseCodes = [];
  const createdUserIds = [];
  let spawnedServer = null;
  let baseUrl = (process.env.INTEGRITY_BASE_URL || process.env.BASE_URL || '').replace(/\/$/, '');
  let devAuthPassword = process.env.DEV_AUTH_PASSWORD || '';

  // Snapshots for unconditional restore in `finally`
  let origSystemSettings = null;
  let origPayrollLock = null;
  const origUserCustomPerms = new Map();
  const touchedUserIds = new Set();
  const verificationTable = [];

  function recordResult(permKey, details) {
    verificationTable.push({ permKey, ...details });
  }

  try {
    console.log('=== TIU 16-Permission E2E Acceptance & Guardrail Suite ===');

    let canUseDevLogin = false;
    if (baseUrl && (await isServerResponding(baseUrl))) {
      console.log(`[Server] Reusing configured server at ${baseUrl}`);
      canUseDevLogin = Boolean(devAuthPassword);
    } else if (await isServerResponding('http://127.0.0.1:3000')) {
      baseUrl = 'http://127.0.0.1:3000';
      console.log(`[Server] Reusing local dev server at ${baseUrl}`);
      canUseDevLogin = Boolean(devAuthPassword);
    } else {
      const port = await findFreePort(3098);
      baseUrl = `http://127.0.0.1:${port}`;
      if (!devAuthPassword) devAuthPassword = `e2e_${crypto.randomBytes(12).toString('hex')}`;
      console.log(`[Server] Spawning dedicated Next.js dev server at ${baseUrl}...`);
      const logs = [];
      const nextBin = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');
      spawnedServer = spawn(process.execPath, [nextBin, 'dev', '-p', String(port), '-H', '127.0.0.1'], {
        cwd: ROOT_DIR,
        env: { ...process.env, DEV_AUTH_PASSWORD: devAuthPassword, PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      spawnedServer.stdout.on('data', (c) => logs.push(c.toString()));
      spawnedServer.stderr.on('data', (c) => logs.push(c.toString()));
      await waitForServerReady(baseUrl, spawnedServer, logs, 90000);
      canUseDevLogin = true;
    }

    const fixtures = await discoverFixtures(pool);
    const {
      superAdmin,
      itAdmin,
      accountant,
      coordinator,
      hod,
      dean,
      dept,
      deptTeacher,
      pureTeacher,
      teacherDept,
      otherDept,
      deptStage,
      teacherStage,
      otherStage,
    } = fixtures;

    console.log(
      `[Fixtures] SA=${superAdmin.email} | IT=${itAdmin.email} | ACCT=${accountant.email} | COORD=${coordinator.email} | DEAN=${dean.email} | HOD=${hod.email} | TEACHER=${pureTeacher.email}`
    );

    // Snapshot DB baseline
    const { rows: sysRows } = await pool.query(`SELECT * FROM public.system_settings WHERE id = 1 LIMIT 1`);
    assert.ok(sysRows[0], 'system_settings id=1 must exist');
    origSystemSettings = structuredClone(sysRows[0]);

    const { rows: lockRows } = await pool.query(`SELECT id, is_locked FROM public.payroll_settings LIMIT 1`);
    origPayrollLock = lockRows.length > 0 ? Boolean(lockRows[0].is_locked) : false;

    for (const u of [superAdmin, itAdmin, accountant, coordinator, hod, dean, deptTeacher, pureTeacher]) {
      origUserCustomPerms.set(u.id, structuredClone(u.customPerms || {}));
    }

    // Authenticate all fixtures ONCE (no logout/login throughout entire suite!)
    const [
      saCookie,
      itCookie,
      acctCookie,
      coordCookie,
      hodCookie,
      deanCookie,
      teacherCookie,
    ] = await Promise.all([
      loginFixture(baseUrl, superAdmin, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, itAdmin, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, accountant, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, coordinator, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, hod, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, dean, canUseDevLogin, devAuthPassword),
      loginFixture(baseUrl, pureTeacher, canUseDevLogin, devAuthPassword),
    ]);

    // Helpers for live permission mutations via API
    async function setRolePerm(role, key, value) {
      const getRes = await httpFetch(baseUrl, '/api/system-settings', { cookie: saCookie });
      assert.equal(getRes.status, 200, `GET /api/system-settings failed: ${getRes.status}`);
      const currentRolePerms = structuredClone(getRes.json.data.role_permissions || {});
      currentRolePerms[role] = { ...(currentRolePerms[role] || {}), [key]: value };
      const postRes = await httpFetch(baseUrl, '/api/system-settings', {
        method: 'POST',
        cookie: saCookie,
        body: { role, role_permissions: currentRolePerms },
      });
      assert.equal(postRes.status, 200, `setRolePerm(${role}, ${key}=${value}) failed: ${postRes.status} ${postRes.text}`);
    }

    async function setUserOverride(userObj, customPermissions) {
      touchedUserIds.add(userObj.id);
      const res = await httpFetch(baseUrl, '/api/user-permissions', {
        method: 'POST',
        cookie: saCookie,
        body: { userId: userObj.id, custom_permissions: customPermissions },
      });
      assert.equal(res.status, 200, `setUserOverride(${userObj.email}) failed: ${res.status} ${res.text}`);
    }

    async function clearUserOverrides(userObj) {
      await setUserOverride(userObj, {});
    }

    async function assertSessionFresh(cookie, checkFn, msg) {
      const res = await httpFetch(baseUrl, '/api/auth/session', { cookie });
      assert.equal(res.status, 200, `GET /api/auth/session failed (${msg}): ${res.status} ${res.text}`);
      assert.ok(res.json?.success && res.json?.user, `Invalid /api/auth/session payload (${msg})`);
      checkFn(res.json);
    }

    async function assertPageAllowed(routePath, cookie, label) {
      const res = await httpFetch(baseUrl, routePath, { cookie });
      assert.equal(
        res.status,
        200,
        `Page ${routePath} (${label}) expected 200, got ${res.status} (location=${res.location})`
      );
    }

    async function assertPageDeniedNoLoop(routePath, cookie, label) {
      const res = await httpFetch(baseUrl, routePath, { cookie });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.location || '';
        const targetPath = loc.startsWith('http') ? new URL(loc).pathname : loc.split('?')[0];
        assert.notEqual(
          targetPath,
          routePath,
          `Infinite redirect loop detected on ${routePath} (${label}): redirected to ${loc}`
        );
      } else {
        // Rendered page guard (200 or 403) is acceptable when no alternative portal exists,
        // so long as it didn't redirect back onto itself.
        assert.ok(
          res.status === 200 || res.status === 403,
          `Unexpected status ${res.status} on denied page ${routePath} (${label})`
        );
      }
    }

    // Ensure clean starting custom_permissions on test actors so role tests aren't masked by pre-existing overrides
    for (const u of [itAdmin, accountant, coordinator, hod, dean, pureTeacher]) {
      if (Object.keys(u.customPerms || {}).length > 0) {
        await clearUserOverrides(u);
      }
    }
    if (origPayrollLock) {
      await httpFetch(baseUrl, '/api/payroll-settings', {
        method: 'POST',
        cookie: saCookie,
        body: { is_locked: false },
      });
    }

    // -----------------------------------------------------------------------
    // A. SUPER_ADMIN Immutability & Non-Lockout
    // -----------------------------------------------------------------------
    console.log('\n[A] Verifying SUPER_ADMIN immutability & non-lockout...');
    const saSettingsRes = await httpFetch(baseUrl, '/api/system-settings', { cookie: saCookie });
    const saRoleMap = structuredClone(saSettingsRes.json.data.role_permissions || {});
    const tamperRolePerms = structuredClone(saRoleMap);
    tamperRolePerms.SUPER_ADMIN = {
      ...(tamperRolePerms.SUPER_ADMIN || {}),
      can_manage_settings: false,
      can_manage_roles: false,
    };
    const tamperRoleRes = await httpFetch(baseUrl, '/api/system-settings', {
      method: 'POST',
      cookie: saCookie,
      body: { role: 'SUPER_ADMIN', role_permissions: tamperRolePerms },
    });
    assert.equal(
      tamperRoleRes.status,
      403,
      `Attempt to revoke SUPER_ADMIN role_permissions must return 403, got ${tamperRoleRes.status}`
    );

    const tamperUserRes = await httpFetch(baseUrl, '/api/user-permissions', {
      method: 'POST',
      cookie: saCookie,
      body: {
        userId: superAdmin.id,
        custom_permissions: { can_manage_settings: false, can_manage_roles: false },
      },
    });
    assert.equal(
      tamperUserRes.status,
      403,
      `Attempt to revoke SUPER_ADMIN user permissions must return 403, got ${tamperUserRes.status}`
    );

    await assertPageAllowed('/admin/settings', saCookie, 'SUPER_ADMIN settings');
    console.log('  PASS: SUPER_ADMIN immutability & non-lockout verified.');

    // -----------------------------------------------------------------------
    // B. Fresh Server State, Override Precedence & Active Overrides Endpoint
    // -----------------------------------------------------------------------
    console.log('\n[B] Verifying 4-layer precedence & fresh GET /api/auth/session without re-login...');
    // 1. Role baseline ON -> immediate 200 without re-login
    await setRolePerm('TEACHER', 'can_audit_logs', true);
    await assertSessionFresh(
      teacherCookie,
      (s) => assert.equal(s.rolePermissions?.TEACHER?.can_audit_logs, true),
      'TEACHER.can_audit_logs=true'
    );
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: teacherCookie })).status, 200);
    await assertPageAllowed('/admin/audit', teacherCookie, 'TEACHER role baseline ON');

    // 2. Explicit User Override FALSE strictly beats Role Baseline TRUE
    await setUserOverride(pureTeacher, { can_audit_logs: false });
    await assertSessionFresh(
      teacherCookie,
      (s) => assert.equal(s.user?.custom_permissions?.can_audit_logs, false),
      'User override false'
    );
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: teacherCookie })).status, 403);
    await assertPageDeniedNoLoop('/admin/audit', teacherCookie, 'User override false beats role true');

    // Verify ?overridesOnly=true includes pureTeacher
    const ovListRes = await httpFetch(baseUrl, '/api/user-permissions?overridesOnly=true', { cookie: saCookie });
    assert.equal(ovListRes.status, 200);
    assert.ok(
      Array.isArray(ovListRes.json?.data) && ovListRes.json.data.some((u) => u.id === pureTeacher.id),
      'GET /api/user-permissions?overridesOnly=true must include user with active override'
    );

    // 3. Role baseline OFF + User Override TRUE strictly beats Role Baseline FALSE
    await setRolePerm('TEACHER', 'can_audit_logs', false);
    await setUserOverride(pureTeacher, { can_audit_logs: true });
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: teacherCookie })).status, 200);
    await assertPageAllowed('/admin/audit', teacherCookie, 'User override true beats role false');

    // 4. Revert User Override to {} -> immediately returns to Role Baseline FALSE (no stale state!)
    await clearUserOverrides(pureTeacher);
    await assertSessionFresh(
      teacherCookie,
      (s) => assert.equal(s.user?.custom_permissions?.can_audit_logs, undefined),
      'Cleared override must not linger'
    );
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: teacherCookie })).status, 403);
    console.log('  PASS: 4-layer precedence & fresh session sync verified without logout/login.');

    // -----------------------------------------------------------------------
    // C & D. End-to-End Audit of All 16 Permissions
    // -----------------------------------------------------------------------
    console.log('\n[C/D] Testing all 16 permissions end-to-end (Role ON/OFF + User Override + Page Guards)...');

    // Seed a synthetic prior-cycle claim for Dean / Coordinator / Finance / PAID trigger checks
    const activeCycle = getActiveTIUPayrollCycle(new Date());
    const prevCycle = getPreviousTIUPayrollCycle(activeCycle.startDate);
    const priorWorkday = await pickZeroHourPreviousCycleWeekday(pool, deptTeacher.id, prevCycle);
    const createClaimRes = await httpFetch(baseUrl, '/api/requests', {
      method: 'POST',
      cookie: hodCookie,
      body: {
        teacher_id: deptTeacher.id,
        department_id: dept.id,
        date: priorWorkday,
        hours: 1,
        course_code: 'PERM-E2E-101',
        session_type: 'Theoretical Session (1h)',
        notes: 'Permission E2E synthetic claim',
      },
    });
    assert.equal(createClaimRes.status, 201, `Seed claim failed: ${createClaimRes.text}`);
    const seedClaim = createClaimRes.json.data;
    createdTimesheetIds.push(seedClaim.id);

    // 1. can_manage_roles
    await setRolePerm('IT_ADMIN', 'can_manage_roles', false);
    assert.equal((await httpFetch(baseUrl, '/api/admin/users', { cookie: itCookie })).status, 403, '#1 IT_ADMIN revoked');
    await assertPageDeniedNoLoop('/admin/roles', itCookie, '#1 IT_ADMIN revoked no loop');
    await setRolePerm('IT_ADMIN', 'can_manage_roles', true);
    assert.equal((await httpFetch(baseUrl, '/api/admin/users', { cookie: itCookie })).status, 200, '#1 IT_ADMIN role ON');
    await assertPageAllowed('/admin/roles', itCookie, '#1 IT_ADMIN role ON');
    await setUserOverride(pureTeacher, { can_manage_roles: true });
    assert.equal((await httpFetch(baseUrl, '/api/admin/users', { cookie: teacherCookie })).status, 200, '#1 teacher override ON');
    const createdUserRes = await httpFetch(baseUrl, '/api/admin/users', {
      method: 'POST',
      cookie: teacherCookie,
      body: {
        name: 'Perm E2E Temp User',
        email: `perm.e2e.${Date.now()}@tiu.edu.iq`,
        role: 'TEACHER',
        department_id: teacherDept.id,
      },
    });
    assert.equal(createdUserRes.status, 201, `#1 POST /api/admin/users expected 201, got ${createdUserRes.status}: ${createdUserRes.text}`);
    if (createdUserRes.json?.data?.id) {
      createdUserIds.push(createdUserRes.json.data.id);
      const delUserRes = await httpFetch(baseUrl, `/api/admin/users?id=${encodeURIComponent(createdUserRes.json.data.id)}`, {
        method: 'DELETE',
        cookie: teacherCookie,
      });
      assert.equal(delUserRes.status, 200, `#1 DELETE /api/admin/users expected 200, got ${delUserRes.status}`);
    }
    await clearUserOverrides(pureTeacher);
    assert.equal((await httpFetch(baseUrl, '/api/admin/users', { cookie: teacherCookie })).status, 403, '#1 teacher reverted');
    recordResult('can_manage_roles', { api: '200/201/403', middleware: 'PASS', override: 'PASS' });

    // 2. can_manage_rates
    await setRolePerm('ACCOUNTANT', 'can_manage_rates', false);
    assert.equal(
      (await httpFetch(baseUrl, '/api/admin/rates', {
        method: 'POST',
        cookie: acctCookie,
        body: { title: 'PERM-E2E-RATE-DENY', hourly_rate_iqd: 20000 },
      })).status,
      403,
      '#2 ACCOUNTANT revoked'
    );
    await setUserOverride(pureTeacher, { can_manage_rates: true });
    await assertPageAllowed('/admin/rates', teacherCookie, '#2 teacher override ON');
    const rateCreateRes = await httpFetch(baseUrl, '/api/admin/rates', {
      method: 'POST',
      cookie: teacherCookie,
      body: { title: `PERM-E2E-RATE-${Date.now()}`, hourly_rate_iqd: 21000 },
    });
    assert.ok([200, 201].includes(rateCreateRes.status), `#2 teacher override POST rate expected 200/201, got ${rateCreateRes.status}`);
    if (rateCreateRes.json?.rate?.id) createdRateIds.push(rateCreateRes.json.rate.id);
    await clearUserOverrides(pureTeacher);
    assert.equal(
      (await httpFetch(baseUrl, '/api/admin/rates', {
        method: 'POST',
        cookie: teacherCookie,
        body: { title: 'PERM-E2E-RATE-REVOKED', hourly_rate_iqd: 21000 },
      })).status,
      403,
      '#2 teacher reverted'
    );
    recordResult('can_manage_rates', { api: '201/403', middleware: 'PASS', override: 'PASS' });

    // 3. can_manage_structure
    await setRolePerm('IT_ADMIN', 'can_manage_structure', false);
    assert.equal(
      (await httpFetch(baseUrl, '/api/admin/structure', {
        method: 'POST',
        cookie: itCookie,
        body: { action: 'UPDATE_DEPARTMENT_FACULTY', deptId: dept.id, facultyId: dept.faculty_id },
      })).status,
      403,
      '#3 IT_ADMIN revoked'
    );
    await assertPageDeniedNoLoop('/admin/structure', itCookie, '#3 IT_ADMIN revoked');
    await setRolePerm('IT_ADMIN', 'can_manage_structure', true);
    assert.equal(
      (await httpFetch(baseUrl, '/api/admin/structure', {
        method: 'POST',
        cookie: itCookie,
        body: { action: 'UPDATE_DEPARTMENT_FACULTY', deptId: dept.id, facultyId: dept.faculty_id },
      })).status,
      200,
      '#3 IT_ADMIN role ON'
    );
    await assertPageAllowed('/admin/structure', itCookie, '#3 IT_ADMIN role ON');
    if (teacherStage) {
      await setUserOverride(pureTeacher, { can_manage_structure: true });
      const courseCode = `PE2E-${Date.now().toString().slice(-5)}`;
      const courseCreateRes = await httpFetch(baseUrl, '/api/admin/structure', {
        method: 'POST',
        cookie: teacherCookie,
        body: {
          action: 'CREATE_COURSE',
          code: courseCode,
          name: 'Permission E2E Course',
          stage_id: teacherStage.id,
          credits: 3,
        },
      });
      if ([200, 201].includes(courseCreateRes.status)) {
        createdCourseCodes.push(courseCode);
      } else {
        assert.fail(`#3 teacher override CREATE_COURSE expected 200/201, got ${courseCreateRes.status}: ${courseCreateRes.text}`);
      }
      if (otherStage && otherStage.department_id !== teacherDept.id) {
        const crossCourseRes = await httpFetch(baseUrl, '/api/admin/structure', {
          method: 'POST',
          cookie: teacherCookie,
          body: {
            action: 'CREATE_COURSE',
            code: `PE2E-X-${Date.now().toString().slice(-4)}`,
            name: 'Cross Dept Denied Course',
            stage_id: otherStage.id,
            credits: 3,
          },
        });
        assert.equal(crossCourseRes.status, 403, `#3 cross-dept CREATE_COURSE without can_view_all_departments expected 403, got ${crossCourseRes.status}`);
      }
      await clearUserOverrides(pureTeacher);
    }
    recordResult('can_manage_structure', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 4. can_manage_settings
    await setRolePerm('TEACHER', 'can_manage_settings', false);
    assert.equal((await httpFetch(baseUrl, '/api/user-permissions', { cookie: teacherCookie })).status, 403, '#4 teacher role OFF');
    await setRolePerm('TEACHER', 'can_manage_settings', true);
    assert.equal((await httpFetch(baseUrl, '/api/user-permissions', { cookie: teacherCookie })).status, 200, '#4 teacher role ON');
    await assertPageAllowed('/admin/settings', teacherCookie, '#4 teacher role ON');
    assert.equal(
      (await httpFetch(baseUrl, '/api/system-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { coordinator_can_view_currency: Boolean(origSystemSettings.coordinator_can_view_currency) },
      })).status,
      200,
      '#4 teacher role ON POST system-settings'
    );
    await setUserOverride(pureTeacher, { can_manage_settings: false });
    assert.equal((await httpFetch(baseUrl, '/api/user-permissions', { cookie: teacherCookie })).status, 403, '#4 teacher override OFF');
    await assertPageDeniedNoLoop('/admin/settings', teacherCookie, '#4 teacher override OFF');
    await clearUserOverrides(pureTeacher);
    await setRolePerm('TEACHER', 'can_manage_settings', false);
    recordResult('can_manage_settings', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 5. can_audit_logs (plus IT_ADMIN non-hardcode verification)
    await setRolePerm('IT_ADMIN', 'can_audit_logs', false);
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: itCookie })).status, 403, '#5 IT_ADMIN role OFF must be 403');
    await setUserOverride(itAdmin, { can_audit_logs: true });
    assert.equal((await httpFetch(baseUrl, '/api/admin/audit', { cookie: itCookie })).status, 200, '#5 IT_ADMIN override ON');
    await assertPageAllowed('/admin/audit', itCookie, '#5 IT_ADMIN override ON');
    await clearUserOverrides(itAdmin);
    recordResult('can_audit_logs', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 6. can_batch_import
    const impCode = `IMP-${Date.now().toString().slice(-5)}`;
    await setRolePerm('TEACHER', 'can_batch_import', false);
    assert.equal(
      (await httpFetch(baseUrl, '/api/admin/import', {
        method: 'POST',
        cookie: teacherCookie,
        body: { type: 'courses', rows: [{ course_code: impCode, course_name: 'Temp Import Course', department: dept.name, stage: '1', credits: 2 }] },
      })).status,
      403,
      '#6 teacher role OFF'
    );
    await setUserOverride(pureTeacher, { can_batch_import: true });
    await assertPageAllowed('/admin/import', teacherCookie, '#6 teacher override ON');
    const impOkRes = await httpFetch(baseUrl, '/api/admin/import', {
      method: 'POST',
      cookie: teacherCookie,
      body: { type: 'courses', rows: [{ course_code: impCode, course_name: 'Temp Import Course', department: dept.name, stage: '1', credits: 2 }] },
    });
    assert.equal(impOkRes.status, 200, `#6 teacher override ON import failed: ${impOkRes.text}`);
    createdCourseCodes.push(impCode);
    await clearUserOverrides(pureTeacher);
    await assertPageDeniedNoLoop('/admin/import', teacherCookie, '#6 teacher reverted');
    recordResult('can_batch_import', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 7. can_export_payroll (Reports & Analytics)
    await setRolePerm('IT_ADMIN', 'can_export_payroll', false);
    await setRolePerm('COORDINATOR', 'can_export_payroll', false);
    await setRolePerm('HOD', 'can_export_payroll', false);
    await setRolePerm('TEACHER', 'can_export_payroll', false);
    assert.equal((await httpFetch(baseUrl, '/api/admin/reports', { cookie: itCookie })).status, 403, '#7 IT_ADMIN without perm must get 403');
    assert.equal((await httpFetch(baseUrl, '/api/admin/reports', { cookie: coordCookie })).status, 403, '#7 COORD without perm must get 403');
    assert.equal((await httpFetch(baseUrl, '/api/admin/reports', { cookie: hodCookie })).status, 403, '#7 HOD without perm must get 403');
    await setUserOverride(pureTeacher, { can_export_payroll: true });
    assert.equal((await httpFetch(baseUrl, '/api/admin/reports', { cookie: teacherCookie })).status, 200, '#7 teacher override ON reports');
    assert.equal((await httpFetch(baseUrl, '/api/admin/metrics', { cookie: teacherCookie })).status, 200, '#7 teacher override ON metrics');
    await assertPageAllowed('/admin/reports', teacherCookie, '#7 teacher override ON');
    await clearUserOverrides(pureTeacher);
    assert.equal((await httpFetch(baseUrl, '/api/admin/reports', { cookie: teacherCookie })).status, 403, '#7 teacher reverted');
    recordResult('can_export_payroll', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 8. can_view_finance
    await setRolePerm('ACCOUNTANT', 'can_view_finance', false);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED', { cookie: acctCookie })).status, 403, '#8 ACCOUNTANT revoked');
    await assertPageDeniedNoLoop('/finance', acctCookie, '#8 ACCOUNTANT revoked no loop');
    await assertPageDeniedNoLoop('/payroll', acctCookie, '#8 ACCOUNTANT /payroll revoked no loop');
    await setRolePerm('ACCOUNTANT', 'can_view_finance', true);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED', { cookie: acctCookie })).status, 200, '#8 ACCOUNTANT role ON');
    await assertPageAllowed('/finance', acctCookie, '#8 ACCOUNTANT role ON');
    await setUserOverride(pureTeacher, { can_view_finance: true, can_view_all_departments: true });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED', { cookie: teacherCookie })).status, 200, '#8 teacher override ON');
    await clearUserOverrides(pureTeacher);
    recordResult('can_view_finance', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 9. can_view_payment_archive
    await setRolePerm('ACCOUNTANT', 'can_view_payment_archive', false);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=PAID', { cookie: acctCookie })).status, 403, '#9 ACCOUNTANT revoked');
    await assertPageDeniedNoLoop('/finance/archive', acctCookie, '#9 ACCOUNTANT revoked');
    await setRolePerm('ACCOUNTANT', 'can_view_payment_archive', true);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=PAID', { cookie: acctCookie })).status, 200, '#9 ACCOUNTANT role ON');
    await assertPageAllowed('/finance/archive', acctCookie, '#9 ACCOUNTANT role ON');
    await setUserOverride(pureTeacher, { can_view_payment_archive: true });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=PAID', { cookie: teacherCookie })).status, 200, '#9 teacher override ON');

    // Combined status regression: status=ALL & status=APPROVED,PAID require BOTH permissions; status=APPROVED,APPROVED requires can_view_finance
    await setRolePerm('TEACHER', 'can_view_finance', false);
    await setRolePerm('TEACHER', 'can_view_payment_archive', false);
    await setUserOverride(pureTeacher, { can_view_finance: true, can_view_payment_archive: false });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=ALL', { cookie: teacherCookie })).status, 403, '#9 regression: finance-only on status=ALL must return 403');
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED,PAID', { cookie: teacherCookie })).status, 403, '#9 regression: finance-only on status=APPROVED,PAID must return 403');
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED,APPROVED', { cookie: teacherCookie })).status, 200, '#9 regression: finance-only on status=APPROVED,APPROVED must return 200');
    await setUserOverride(pureTeacher, { can_view_finance: false, can_view_payment_archive: true });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=ALL', { cookie: teacherCookie })).status, 403, '#9 regression: archive-only on status=ALL must return 403');
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED,PAID', { cookie: teacherCookie })).status, 403, '#9 regression: archive-only on status=APPROVED,PAID must return 403');
    await setUserOverride(pureTeacher, { can_view_finance: true, can_view_payment_archive: true });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=ALL', { cookie: teacherCookie })).status, 200, '#9 regression: both perms on status=ALL must return 200');
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED,PAID', { cookie: teacherCookie })).status, 200, '#9 regression: both perms on status=APPROVED,PAID must return 200');

    await clearUserOverrides(pureTeacher);
    recordResult('can_view_payment_archive', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // 10. can_export_csv
    await setRolePerm('TEACHER', 'can_export_csv', false);
    assert.equal((await httpFetch(baseUrl, '/api/finance/export', { cookie: teacherCookie })).status, 403, '#10 teacher role OFF');
    // Grant ONLY can_export_csv (without can_view_finance!)
    await setUserOverride(pureTeacher, { can_export_csv: true });
    const csvRes = await httpFetch(baseUrl, '/api/finance/export', { cookie: teacherCookie });
    assert.equal(csvRes.status, 200, `#10 teacher with ONLY can_export_csv expected 200, got ${csvRes.status}`);
    assert.ok(
      (csvRes.headers.get('content-type') || '').includes('text/csv'),
      `#10 expected text/csv content-type, got ${csvRes.headers.get('content-type')}`
    );
    await clearUserOverrides(pureTeacher);
    assert.equal((await httpFetch(baseUrl, '/api/finance/export', { cookie: teacherCookie })).status, 403, '#10 teacher reverted');
    recordResult('can_export_csv', { api: '200/403', middleware: 'N/A (action)', override: 'PASS' });

    // 11. can_generate_payroll_report
    await setRolePerm('TEACHER', 'can_generate_payroll_report', false);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?for_report=true', { cookie: teacherCookie })).status, 403, '#11 teacher role OFF');
    await setUserOverride(pureTeacher, { can_generate_payroll_report: true });
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?for_report=true', { cookie: teacherCookie })).status, 200, '#11 teacher override ON');
    await clearUserOverrides(pureTeacher);
    assert.equal((await httpFetch(baseUrl, '/api/finance/summary?for_report=true', { cookie: teacherCookie })).status, 403, '#11 teacher reverted');
    recordResult('can_generate_payroll_report', { api: '200/403', middleware: 'N/A (modal)', override: 'PASS' });

    // 12. can_lock_cycles
    await setRolePerm('ACCOUNTANT', 'can_lock_cycles', false);
    assert.equal(
      (await httpFetch(baseUrl, '/api/payroll-settings', {
        method: 'POST',
        cookie: acctCookie,
        body: { is_locked: true },
      })).status,
      403,
      '#12 ACCOUNTANT revoked'
    );
    await setRolePerm('ACCOUNTANT', 'can_lock_cycles', true);
    await setUserOverride(pureTeacher, { can_lock_cycles: true });
    assert.equal(
      (await httpFetch(baseUrl, '/api/payroll-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { is_locked: true },
      })).status,
      200,
      '#12 teacher override ON'
    );
    assert.equal(
      (await httpFetch(baseUrl, '/api/payroll-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { is_locked: false },
      })).status,
      200,
      '#12 teacher unlock'
    );
    await clearUserOverrides(pureTeacher);
    recordResult('can_lock_cycles', { api: '200/403', middleware: 'N/A (modal)', override: 'PASS' });

    // 13 & 14. can_view_currency_settings & can_manage_currency (read-only separation!)
    await setRolePerm('TEACHER', 'can_view_currency_settings', false);
    await setRolePerm('TEACHER', 'can_manage_currency', false);
    assert.equal((await httpFetch(baseUrl, '/api/currency-settings', { cookie: teacherCookie })).status, 403, '#13 teacher role OFF');
    await setUserOverride(pureTeacher, { can_view_currency_settings: true, can_manage_currency: false });
    assert.equal((await httpFetch(baseUrl, '/api/currency-settings', { cookie: teacherCookie })).status, 200, '#13 read-only ON');
    assert.equal(
      (await httpFetch(baseUrl, '/api/currency-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { exchange_rate: Number(origSystemSettings.exchange_rate) },
      })).status,
      403,
      '#14 read-only user cannot POST /api/currency-settings'
    );
    assert.equal(
      (await httpFetch(baseUrl, '/api/system-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { exchange_rate: Number(origSystemSettings.exchange_rate) },
      })).status,
      403,
      '#14 read-only user cannot POST /api/system-settings currency'
    );
    // Also verify can_manage_settings WITHOUT can_manage_currency cannot mutate currency
    await setUserOverride(pureTeacher, { can_manage_settings: true, can_manage_currency: false });
    assert.equal(
      (await httpFetch(baseUrl, '/api/system-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { exchange_rate: Number(origSystemSettings.exchange_rate) },
      })).status,
      403,
      '#14 can_manage_settings alone must NOT grant can_manage_currency'
    );
    // Now grant can_manage_currency: true
    await setUserOverride(pureTeacher, { can_manage_currency: true });
    assert.equal(
      (await httpFetch(baseUrl, '/api/currency-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { exchange_rate: Number(origSystemSettings.exchange_rate) + 100 },
      })).status,
      200,
      '#14 POST /api/currency-settings ON'
    );
    assert.equal(
      (await httpFetch(baseUrl, '/api/system-settings', {
        method: 'POST',
        cookie: teacherCookie,
        body: { exchange_rate: Number(origSystemSettings.exchange_rate) },
      })).status,
      200,
      '#14 POST /api/system-settings currency ON'
    );
    await clearUserOverrides(pureTeacher);
    recordResult('can_view_currency_settings', { api: '200/403', middleware: 'N/A (modal)', override: 'PASS' });
    recordResult('can_manage_currency', { api: '200/403', middleware: 'N/A (read-only/edit)', override: 'PASS' });

    // 15. can_view_all_departments (Reports + Finance + Requests scoping)
    await setUserOverride(hod, { can_export_payroll: true, can_view_all_departments: false });
    assert.equal(
      (await httpFetch(baseUrl, `/api/admin/reports?period=active_cycle&department=${encodeURIComponent(otherDept.id)}`, {
        cookie: hodCookie,
      })).status,
      403,
      '#15 HOD without can_view_all_departments must get 403 on otherDept'
    );
    const hodScopedRep = await httpFetch(baseUrl, '/api/admin/reports?period=active_cycle', { cookie: hodCookie });
    assert.equal(hodScopedRep.status, 200);
    const hodRepDepts = hodScopedRep.json?.data?.breakdowns?.byDepartment || [];
    assert.ok(
      !hodRepDepts.some((d) => d.id === otherDept.id),
      '#15 scoped reports must NOT leak otherDept'
    );
    await setUserOverride(hod, { can_export_payroll: true, can_view_all_departments: true });
    assert.equal(
      (await httpFetch(baseUrl, `/api/admin/reports?period=active_cycle&department=${encodeURIComponent(otherDept.id)}`, {
        cookie: hodCookie,
      })).status,
      200,
      '#15 HOD with can_view_all_departments=true gets 200 on otherDept'
    );
    await clearUserOverrides(hod);

    // Finance fail-closed when can_view_all_departments=false & user has no matching dept
    await setUserOverride(itAdmin, { can_view_finance: true, can_view_all_departments: false });
    const scopedFin = await httpFetch(baseUrl, '/api/finance/summary?status=APPROVED', { cookie: itCookie });
    assert.equal(scopedFin.status, 200);
    assert.equal(
      (scopedFin.json?.summary?.departments || []).length,
      0,
      '#15 fail-closed finance summary must return 0 departments when user has no department and can_view_all_departments=false'
    );
    await clearUserOverrides(itAdmin);
    recordResult('can_view_all_departments', { api: '200/403 + scoped', middleware: 'PASS', override: 'PASS' });

    // 16. can_review_dean_requests + E. Acting Dean Coverage
    // First test Dean revoked -> 403
    await setRolePerm('DEAN', 'can_review_dean_requests', false);
    assert.equal(
      (await httpFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: deanCookie,
        body: { id: seedClaim.id, action: 'DEAN_APPROVE' },
      })).status,
      403,
      '#16 DEAN with can_review_dean_requests=false must get 403'
    );
    await assertPageDeniedNoLoop('/dean/requests', deanCookie, '#16 DEAN revoked');
    await setRolePerm('DEAN', 'can_review_dean_requests', true);
    await assertPageAllowed('/dean/requests', deanCookie, '#16 DEAN role ON');

    // Test Acting Dean Coverage guardrail while claim is PENDING_DEAN
    await httpFetch(baseUrl, '/api/system-settings', {
      method: 'POST',
      cookie: saCookie,
      body: { acting_dean_coverage_enabled: false, acting_dean_covered_faculty_ids: [] },
    });
    assert.equal(
      (await httpFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: coordCookie,
        body: { id: seedClaim.id, action: 'DEAN_APPROVE' },
      })).status,
      403,
      'Acting Dean Coverage OFF -> Coordinator DEAN_APPROVE must return 403'
    );
    await httpFetch(baseUrl, '/api/system-settings', {
      method: 'POST',
      cookie: saCookie,
      body: { acting_dean_coverage_enabled: true, acting_dean_covered_faculty_ids: [dept.faculty_id] },
    });
    const actingApproveRes = await httpFetch(baseUrl, '/api/requests', {
      method: 'PATCH',
      cookie: coordCookie,
      body: { id: seedClaim.id, action: 'DEAN_APPROVE' },
    });
    assert.equal(
      actingApproveRes.status,
      200,
      `Acting Dean Coverage ON -> Coordinator DEAN_APPROVE expected 200, got ${actingApproveRes.status}: ${actingApproveRes.text}`
    );
    recordResult('can_review_dean_requests', { api: '200/403', middleware: 'PASS', override: 'PASS' });

    // -----------------------------------------------------------------------
    // E. Remaining Preservation Guardrails (PAID trigger + audit_logs)
    // -----------------------------------------------------------------------
    console.log('\n[E] Verifying PAID immutability trigger & audit_logs write events...');
    assert.equal(
      (await httpFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: coordCookie,
        body: { id: seedClaim.id, status: 'APPROVED' },
      })).status,
      200
    );
    assert.equal(
      (await httpFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: acctCookie,
        body: { id: seedClaim.id, status: 'PAID' },
      })).status,
      200
    );
    await assert.rejects(
      () => pool.query(`UPDATE public.timesheets SET hours = 9 WHERE id = $1`, [seedClaim.id]),
      /Cannot modify a finalized PAID timesheet/i,
      'trg_prevent_paid_timesheet_mutation must block UPDATE on PAID row'
    );
    await assert.rejects(
      () => pool.query(`DELETE FROM public.timesheets WHERE id = $1`, [seedClaim.id]),
      /Cannot delete a finalized PAID timesheet/i,
      'trg_prevent_paid_timesheet_mutation must block DELETE on PAID row'
    );

    const { rows: auditRows } = await pool.query(
      `SELECT DISTINCT action_type FROM public.audit_logs WHERE created_at >= $1`,
      [testStartIso]
    );
    const actionsSeen = new Set(auditRows.map((r) => r.action_type));
    for (const expectedAction of [
      'PERMISSIONS_UPDATED',
      'USER_OVERRIDE_UPDATED',
      'RATE_MODIFIED',
      'SETTINGS_UPDATED',
    ]) {
      assert.ok(
        actionsSeen.has(expectedAction),
        `Expected audit_logs to record ${expectedAction}, saw: ${Array.from(actionsSeen).join(', ')}`
      );
    }
    console.log('  PASS: Acting Dean Coverage, PAID trigger, and audit_logs write events verified.');

    // Print Summary Table
    console.log('\n=== 16-Permission E2E Verification Table ===');
    console.table(verificationTable);
    console.log(`ALL ${verificationTable.length} PERMISSIONS & GUARDRAILS PASSED.`);
  } finally {
    console.log('\n[Cleanup] Unconditionally restoring DB baseline & removing synthetic test artifacts...');
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        if (origSystemSettings) {
          await client.query(
            `UPDATE public.system_settings
             SET base_currency = $1,
                 exchange_rate = $2,
                 iqd_cash_rounding_step = $3,
                 acting_dean_coverage_enabled = $4,
                 acting_dean_covered_faculty_ids = $5,
                 finance_can_edit_exchange = $6,
                 coordinator_can_view_currency = $7,
                 role_permissions = $8
             WHERE id = 1`,
            [
              origSystemSettings.base_currency,
              origSystemSettings.exchange_rate,
              origSystemSettings.iqd_cash_rounding_step,
              origSystemSettings.acting_dean_coverage_enabled,
              origSystemSettings.acting_dean_covered_faculty_ids,
              origSystemSettings.finance_can_edit_exchange,
              origSystemSettings.coordinator_can_view_currency,
              origSystemSettings.role_permissions,
            ]
          );
        }

        if (origPayrollLock !== null) {
          await client.query(`UPDATE public.payroll_settings SET is_locked = $1`, [origPayrollLock]);
        }

        for (const uid of touchedUserIds) {
          const origPerms = origUserCustomPerms.get(uid) || {};
          await client.query(`UPDATE public.users SET custom_permissions = $1 WHERE id = $2`, [
            origPerms,
            uid,
          ]);
        }

        if (createdTimesheetIds.length > 0) {
          await client.query(`SET LOCAL tius.allow_test_cleanup = 'on'`);
          await client.query(`DELETE FROM public.timesheets WHERE id = ANY($1::uuid[])`, [
            createdTimesheetIds,
          ]);
        }
        if (createdRateIds.length > 0) {
          await client.query(`DELETE FROM public.academic_rates WHERE id = ANY($1::uuid[])`, [
            createdRateIds,
          ]);
        }
        if (createdCourseCodes.length > 0) {
          await client.query(`DELETE FROM public.courses WHERE code = ANY($1::text[])`, [
            createdCourseCodes,
          ]);
        }
        if (createdUserIds.length > 0) {
          await client.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [
            createdUserIds,
          ]);
        }

        // Remove synthetic audit logs produced during this test window
        await client.query(
          `DELETE FROM public.audit_logs
           WHERE created_at >= $1
             AND (
               entity_id = ANY($2::text[])
               OR action_type IN ('PERMISSIONS_UPDATED','USER_OVERRIDE_UPDATED','SETTINGS_UPDATED','RATE_MODIFIED','CYCLE_LOCK_CHANGED','BATCH_IMPORT_EXECUTED','STRUCTURE_UPDATED','USER_CREATED','USER_DELETED')
             )`,
          [testStartIso, [...createdTimesheetIds, ...createdRateIds, ...createdUserIds]]
        );

        await client.query('COMMIT');
        console.log('[Cleanup] Database restored cleanly.');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[Cleanup] Error restoring DB:', err);
        process.exitCode = 1;
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
      killProcessTree(spawnedServer);
    }
  }
}

main().catch((err) => {
  console.error('\n16-PERMISSION E2E SUITE FAILED:', err);
  process.exit(1);
});
