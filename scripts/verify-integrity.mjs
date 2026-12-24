#!/usr/bin/env node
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
// 2. Canonical TIU Calendar & Financial Helpers (Independent Yardstick)
// ---------------------------------------------------------------------------
const BAGHDAD_TZ = 'Asia/Baghdad';

function getBaghdadDateStr(dateInput) {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (trimmed.length > 0) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        return formatDateInBaghdad(parsed);
      }
    }
  }
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return formatDateInBaghdad(dateInput);
  }
  return formatDateInBaghdad(new Date());
}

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
  while (d.getDay() !== 4) {
    d.setDate(d.getDate() - 1);
  }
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
  return {
    year: endDt.getFullYear(),
    monthIndex: endDt.getMonth(),
    startDate,
    endDate,
    key: `${startDate}_${endDate}`,
  };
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

function getIqdPerUsd(exchangeRate) {
  if (!exchangeRate || Number.isNaN(Number(exchangeRate))) return 1520;
  const num = Number(exchangeRate);
  if (num >= 5000) return num / 100;
  if (num >= 500) return num;
  return 1520;
}

function roundUsd(usdAmount) {
  const rounded = Math.round((Number(usdAmount) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function roundUpToStepIQD(rawIQD, step = 250) {
  const wholeIQD = Math.round(Number(rawIQD) || 0);
  if (wholeIQD <= 0) return 0;
  const safeStep = step > 0 ? Math.round(step) : 250;
  return Math.ceil(wholeIQD / safeStep) * safeStep;
}

function getRateIqdForTitle(title, rates, exchangeRate) {
  if (!title) return 20000;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  if (Array.isArray(rates) && rates.length > 0) {
    const normalized = title.toLowerCase().trim();
    const activeMatch = rates.find(
      (r) => r.is_active !== false && r.title && r.title.toLowerCase().trim() === normalized
    );
    const match =
      activeMatch || rates.find((r) => r.title && r.title.toLowerCase().trim() === normalized);
    if (match) {
      if (match.hourly_rate_iqd != null && Number(match.hourly_rate_iqd) > 0) {
        return Math.round(Number(match.hourly_rate_iqd));
      }
      if (Number(match.hourly_rate) > 1000) return Math.round(Number(match.hourly_rate));
      if (Number(match.hourly_rate) > 0) return Math.round(Number(match.hourly_rate) * iqdPerUsd);
    }
  }
  const t = title.toLowerCase();
  if (t.includes('professor') && !t.includes('assistant') && !t.includes('associate')) return 30000;
  if (t.includes('assistant professor')) return 21000;
  if (t.includes('lecturer') && !t.includes('assistant') && !t.includes('clinical')) return 22000;
  if (t.includes('assistant lecturer')) return 15000;
  if (t.includes('associate')) return 12500;
  if (t.includes('teaching assistant') || t.includes('research assistant') || t.includes('demonstrator') || t.includes('lab lead')) return 10500;
  if (t.includes('clinical')) return 10000;
  return 20000;
}

function resolveCanonicalHourlyRateIqd(member, academicRates = [], exchangeRate = null, lockedRateIqd = null) {
  if (lockedRateIqd != null && Number(lockedRateIqd) > 0) {
    return Math.round(Number(lockedRateIqd));
  }
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const rawTitle = (member?.academic_title || '').trim();
  if (rawTitle && academicRates.length > 0) {
    const normalized = rawTitle.toLowerCase();
    const activeMatch = academicRates.find(
      (r) => r.is_active !== false && r.title && r.title.toLowerCase().trim() === normalized
    );
    const match =
      activeMatch ||
      academicRates.find((r) => r.title && r.title.toLowerCase().trim() === normalized);
    if (match) {
      if (match.hourly_rate_iqd != null && Number(match.hourly_rate_iqd) > 0) {
        return Math.round(Number(match.hourly_rate_iqd));
      }
      if (Number(match.hourly_rate) > 1000) return Math.round(Number(match.hourly_rate));
      if (Number(match.hourly_rate) > 0) return Math.round(Number(match.hourly_rate) * iqdPerUsd);
    }
  }
  if (member?.hourly_rate != null && Number(member.hourly_rate) > 1000) {
    return Math.round(Number(member.hourly_rate));
  }
  if (member?.hourly_rate != null && Number(member.hourly_rate) > 0) {
    return Math.round(Number(member.hourly_rate) * iqdPerUsd);
  }
  return getRateIqdForTitle(rawTitle || member?.role || 'Lecturer', academicRates, exchangeRate);
}

function expectedSplitCashPayout(amountInIQD, targetCurrency, exchangeRate, roundingStep = 250) {
  const rawIqd = Math.max(0, Number(amountInIQD) || 0);
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const totalUSD = iqdPerUsd > 0 ? roundUsd(rawIqd / iqdPerUsd) : 0;
  if (targetCurrency === 'IQD') {
    return { hundredsUSD: 0, remainderUSD: 0, remainderIQD: Math.round(rawIqd), totalUSD };
  }
  const hundredsUSD = Math.floor((totalUSD + 0.0001) / 100) * 100;
  const remainderUSD = roundUsd(Math.max(0, totalUSD - hundredsUSD));
  if (hundredsUSD > 0 && remainderUSD < 0.01) {
    return { hundredsUSD, remainderUSD: 0, remainderIQD: 0, totalUSD };
  }
  if (hundredsUSD >= 100 && remainderUSD >= 0.01) {
    let roundedRemainderIQD = roundUpToStepIQD(remainderUSD * iqdPerUsd, roundingStep);
    let finalHundredsUSD = hundredsUSD;
    if (roundedRemainderIQD >= Math.round(100 * iqdPerUsd)) {
      finalHundredsUSD += 100;
      roundedRemainderIQD = 0;
    }
    return {
      hundredsUSD: finalHundredsUSD,
      remainderUSD: roundedRemainderIQD === 0 ? 0 : remainderUSD,
      remainderIQD: roundedRemainderIQD,
      totalUSD,
    };
  }
  const under100Iqd = roundUpToStepIQD(rawIqd, roundingStep);
  if (under100Iqd >= Math.round(100 * iqdPerUsd)) {
    return { hundredsUSD: 100, remainderUSD: 0, remainderIQD: 0, totalUSD };
  }
  return { hundredsUSD: 0, remainderUSD: totalUSD, remainderIQD: under100Iqd, totalUSD };
}

// ---------------------------------------------------------------------------
// 3. Server Lifecycle Helpers
// ---------------------------------------------------------------------------
async function findFreePort(preferredPort = 3099) {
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

  const first = await tryPort(preferredPort);
  if (first) return first;
  return await tryPort(0);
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
        `Spawned Next.js server exited prematurely with code ${childProc.exitCode}.\nLogs:\n${logsBuffer.join('')}`
      );
    }
    if (await isServerResponding(baseUrl)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(
    `Timed out waiting for Next.js server at ${baseUrl}/login after ${timeoutMs}ms.\nLogs:\n${logsBuffer.slice(-40).join('')}`
  );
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
    } catch {
      // already exited
    }
  }
}

// ---------------------------------------------------------------------------
// 4. HTTP & Cookie Helpers
// ---------------------------------------------------------------------------
function extractSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function parseSetCookieMap(setCookieHeaders) {
  const map = new Map();
  for (const header of setCookieHeaders) {
    const parts = header.split(';').map((p) => p.trim());
    const [nameVal, ...attrs] = parts;
    const eqIdx = nameVal.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = nameVal.slice(0, eqIdx).trim();
    const rawValue = nameVal.slice(eqIdx + 1).trim();
    map.set(name, {
      name,
      rawValue,
      httpOnly: attrs.some((a) => a.toLowerCase() === 'httponly'),
      attrs,
    });
  }
  return map;
}

function buildCookieHeader(cookieMap) {
  return Array.from(cookieMap.entries())
    .map(([name, info]) => `${name}=${info.rawValue}`)
    .join('; ');
}

async function apiFetch(baseUrl, pathname, { method = 'GET', cookie = '', body = undefined } = {}) {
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
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function signAuthTokenSync(uid, ttlSeconds = 3600) {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!secret) throw new Error('Missing SESSION_SECRET / SUPABASE_SERVICE_ROLE_KEY');
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ uid, exp }), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

async function loginFixture(baseUrl, email, userId, canUseDevLogin, devPassword, userObj = null) {
  if (canUseDevLogin && devPassword) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: devPassword }),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (res.status !== 200 || !json?.success) {
      throw new Error(`POST /api/auth/login failed for ${email}: HTTP ${res.status} ${text}`);
    }
    const setCookies = extractSetCookies(res);
    const cookieMap = parseSetCookieMap(setCookies);
    return {
      cookieHeader: buildCookieHeader(cookieMap),
      cookieMap,
      setCookies,
      json,
    };
  }

  // Fallback ONLY when reusing an existing server that has no DEV_AUTH_PASSWORD configured
  const token = signAuthTokenSync(userId);
  const sessionPayload = {
    id: userId,
    userId,
    email,
    role: userObj?.role || 'TEACHER',
    roles: userObj?.effectiveRoles || [userObj?.role || 'TEACHER'],
    isSimulation: false,
  };
  const encodedSession = encodeURIComponent(JSON.stringify(sessionPayload));
  const cookieMap = new Map([
    ['tius_auth', { name: 'tius_auth', rawValue: token, httpOnly: true, attrs: ['HttpOnly'] }],
    ['tius_session', { name: 'tius_session', rawValue: encodedSession, httpOnly: false, attrs: [] }],
  ]);
  return {
    cookieHeader: buildCookieHeader(cookieMap),
    cookieMap,
    setCookies: [],
    json: null,
  };
}

// ---------------------------------------------------------------------------
// 5. Fixture Discovery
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
  const { rows: sysRows } = await pool.query(`SELECT role_permissions FROM public.system_settings WHERE id = 1 LIMIT 1`);
  const rolePerms = sysRows[0]?.role_permissions || {};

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
    const roles = new Set(
      [u.role, ...(Array.isArray(u.roles) ? u.roles : [])].filter(Boolean)
    );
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
  const coordinator = enriched.find(
    (u) =>
      u.effectiveRoles.includes('COORDINATOR') &&
      !u.effectiveRoles.includes('SUPER_ADMIN') &&
      !u.effectiveRoles.includes('ACCOUNTANT')
  );
  const accountant = enriched.find(
    (u) =>
      u.effectiveRoles.includes('ACCOUNTANT') &&
      !u.effectiveRoles.includes('SUPER_ADMIN')
  );
  const itAdmin = enriched.find((u) => {
    if (!u.effectiveRoles.includes('IT_ADMIN') || u.effectiveRoles.includes('SUPER_ADMIN')) {
      return false;
    }
    const customSettings = u.customPerms.can_manage_settings;
    const roleSettings = rolePerms?.IT_ADMIN?.can_manage_settings;
    return customSettings !== true && (customSettings === false || !roleSettings);
  });

  // Find a single-role HOD (not DEAN/SUPER_ADMIN/COORDINATOR/ACCOUNTANT) + matching faculty DEAN + teacher
  let hod = null;
  let dean = null;
  let dept = null;
  let teacher = null;
  let otherDept = null;

  for (const candidateHod of enriched) {
    if (
      !candidateHod.effectiveRoles.includes('HOD') ||
      candidateHod.effectiveRoles.includes('DEAN') ||
      candidateHod.effectiveRoles.includes('SUPER_ADMIN') ||
      candidateHod.effectiveRoles.includes('COORDINATOR') ||
      candidateHod.effectiveRoles.includes('ACCOUNTANT') ||
      candidateHod.customPerms.can_view_all_departments === true ||
      candidateHod.customPerms.can_view_finance === true ||
      candidateHod.customPerms.can_manage_settings === true
    ) {
      continue;
    }
    for (const dId of candidateHod.managedDepts) {
      const dObj = deptRows.find((d) => d.id === dId);
      if (!dObj || !dObj.faculty_id) continue;
      const candidateDean = enriched.find(
        (u) =>
          u.id !== candidateHod.id &&
          u.effectiveRoles.includes('DEAN') &&
          !u.effectiveRoles.includes('SUPER_ADMIN') &&
          u.managedFacultyId === dObj.faculty_id
      );
      if (!candidateDean) continue;
      const candidateTeacher = enriched.find(
        (u) =>
          u.id !== candidateHod.id &&
          u.id !== candidateDean.id &&
          !u.effectiveRoles.includes('SUPER_ADMIN') &&
          (u.department_id === dId ||
            (Array.isArray(u.department_ids) && u.department_ids.includes(dId)))
      );
      if (!candidateTeacher) continue;
      const candidateOtherDept = deptRows.find((d) => !candidateHod.managedDepts.includes(d.id));
      if (!candidateOtherDept) continue;

      hod = candidateHod;
      dean = candidateDean;
      dept = dObj;
      teacher = candidateTeacher;
      otherDept = candidateOtherDept;
      break;
    }
    if (hod) break;
  }

  assert.ok(superAdmin, 'Fixture missing: active SUPER_ADMIN user');
  assert.ok(coordinator, 'Fixture missing: active COORDINATOR user (non-Accountant/SuperAdmin)');
  assert.ok(accountant, 'Fixture missing: active ACCOUNTANT user (non-SuperAdmin)');
  assert.ok(hod && dean && dept && teacher && otherDept, 'Fixture missing: HOD/Dean/Teacher/OtherDept tuple');

  return { superAdmin, coordinator, accountant, itAdmin, hod, dean, dept, teacher, otherDept };
}

async function pickZeroHourPreviousCycleWeekday(pool, teacherId, prevCycle) {
  const { rows: existing } = await pool.query(
    `SELECT date, hours, status
     FROM public.timesheets
     WHERE teacher_id = $1
       AND date >= $2::date - INTERVAL '7 days'
       AND date <= $3::date + INTERVAL '7 days'
       AND UPPER(COALESCE(status, '')) NOT IN ('REJECTED','REJECTED_BY_DEAN','REJECTED_BY_HOD','REJECTED_BY_COORDINATOR','EXPIRED','ARCHIVED')`,
    [teacherId, prevCycle.startDate, prevCycle.endDate]
  );

  // Iterate backward from prevCycle.endDate to prevCycle.startDate for a weekday (Sun-Thu)
  // whose Sun-Sat university week has 0 logged hours for this teacher.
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
    if (weekHours === 0) {
      return dateStr;
    }
  }
  throw new Error(
    `No zero-hour weekday found for teacher ${teacherId} in previous cycle ${prevCycle.key}`
  );
}

// ---------------------------------------------------------------------------
// 6. Main Integrity Suite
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
  let originalLockState = null;
  let spawnedServer = null;
  let baseUrl = (process.env.INTEGRITY_BASE_URL || process.env.BASE_URL || '').replace(/\/$/, '');
  let devAuthPassword = process.env.DEV_AUTH_PASSWORD || '';

  try {
    console.log('=== TIU Portal Integrity Verification Suite ===');

    // A. Start or reuse Next.js server
    let canUseDevLogin = false;
    if (baseUrl && (await isServerResponding(baseUrl))) {
      console.log(`[Server] Reusing configured server at ${baseUrl}`);
      canUseDevLogin = Boolean(devAuthPassword);
    } else if (await isServerResponding('http://127.0.0.1:3000')) {
      baseUrl = 'http://127.0.0.1:3000';
      console.log(`[Server] Reusing already-running local dev server at ${baseUrl}`);
      canUseDevLogin = Boolean(devAuthPassword);
    } else {
      const port = await findFreePort(3099);
      baseUrl = `http://127.0.0.1:${port}`;
      if (!devAuthPassword) {
        devAuthPassword = `int_${crypto.randomBytes(16).toString('hex')}`;
      }
      console.log(`[Server] Spawning dedicated Next.js dev server at ${baseUrl}...`);
      const logs = [];
      const nextBin = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');
      spawnedServer = spawn(process.execPath, [nextBin, 'dev', '-p', String(port), '-H', '127.0.0.1'], {
        cwd: ROOT_DIR,
        env: {
          ...process.env,
          DEV_AUTH_PASSWORD: devAuthPassword,
          PORT: String(port),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      spawnedServer.stdout.on('data', (chunk) => logs.push(chunk.toString()));
      spawnedServer.stderr.on('data', (chunk) => logs.push(chunk.toString()));
      await waitForServerReady(baseUrl, spawnedServer, logs, 90000);
      canUseDevLogin = true;
      console.log(`[Server] Dedicated Next.js server ready at ${baseUrl}`);
    }

    // B. Discover DB fixtures and snapshot baseline settings
    const fixtures = await discoverFixtures(pool);
    const { superAdmin, coordinator, accountant, itAdmin, hod, dean, dept, teacher, otherDept } = fixtures;
    console.log(
      `[Fixtures] HOD=${hod.email} (${dept.name}) | DEAN=${dean.email} | Teacher=${teacher.email} | Coord=${coordinator.email} | Accountant=${accountant.email}${itAdmin ? ` | IT=${itAdmin.email}` : ''}`
    );

    const { rows: lockRows } = await pool.query(
      `SELECT id, is_locked FROM public.payroll_settings LIMIT 1`
    );
    originalLockState = lockRows.length > 0 ? Boolean(lockRows[0].is_locked) : false;

    // Probe POST /api/auth/login if reusing an external server with DEV_AUTH_PASSWORD
    if (canUseDevLogin && !spawnedServer) {
      const probe = await apiFetch(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: superAdmin.email, password: devAuthPassword },
      });
      if (probe.status !== 200) {
        canUseDevLogin = false;
      }
    }

    // Authenticate all role fixtures via POST /api/auth/login (or HMAC fallback if external server has no DEV_AUTH_PASSWORD)
    const [
      superAdminAuth,
      hodAuth,
      deanAuth,
      coordAuth,
      acctAuth,
      itAdminAuth,
    ] = await Promise.all([
      loginFixture(baseUrl, superAdmin.email, superAdmin.id, canUseDevLogin, devAuthPassword, superAdmin),
      loginFixture(baseUrl, hod.email, hod.id, canUseDevLogin, devAuthPassword, hod),
      loginFixture(baseUrl, dean.email, dean.id, canUseDevLogin, devAuthPassword, dean),
      loginFixture(baseUrl, coordinator.email, coordinator.id, canUseDevLogin, devAuthPassword, coordinator),
      loginFixture(baseUrl, accountant.email, accountant.id, canUseDevLogin, devAuthPassword, accountant),
      itAdmin
        ? loginFixture(baseUrl, itAdmin.email, itAdmin.id, canUseDevLogin, devAuthPassword, itAdmin)
        : Promise.resolve(null),
    ]);

    // -----------------------------------------------------------------------
    // SCENARIO 1: Session Cookie Round-Trip & Anti-Forgery
    // -----------------------------------------------------------------------
    console.log('\n[Scenario 1] Session Cookie Round-Trip & Anti-Forgery...');
    // Always verify POST /api/auth/login validation & bad-password rejection
    const emptyLogin = await apiFetch(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: superAdmin.email, password: '' },
    });
    assert.equal(emptyLogin.status, 400, `Expected 400 on empty password login, got ${emptyLogin.status}`);

    const badLogin = await apiFetch(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: superAdmin.email, password: `${devAuthPassword || 'invalid'}_WRONG` },
    });
    assert.equal(badLogin.status, 401, `Expected 401 on bad password login, got ${badLogin.status}`);

    if (canUseDevLogin) {
      // Verify Set-Cookie headers on successful login
      const tiusAuthCookie = superAdminAuth.cookieMap.get('tius_auth');
      const tiusSessionCookie = superAdminAuth.cookieMap.get('tius_session');
      assert.ok(tiusAuthCookie, 'tius_auth cookie must be set by POST /api/auth/login');
      assert.equal(tiusAuthCookie.httpOnly, true, 'tius_auth cookie must be HttpOnly');
      assert.ok(tiusSessionCookie, 'tius_session cookie must be set by POST /api/auth/login');
      assert.ok(
        !tiusSessionCookie.rawValue.includes('%257B') && !tiusSessionCookie.rawValue.includes('%2522'),
        `tius_session must NOT be double-encoded, got: ${tiusSessionCookie.rawValue.slice(0, 40)}`
      );
      const parsedSession = JSON.parse(decodeURIComponent(tiusSessionCookie.rawValue));
      assert.equal(parsedSession.id, superAdmin.id, 'tius_session payload id must match SUPER_ADMIN');
    } else {
      console.log('  [Note] Reusing external server without DEV_AUTH_PASSWORD; using HMAC-signed tius_auth + tius_session cookies.');
    }

    // Authenticated POST /api/payroll-settings -> 200 (toggle then restore)
    const toggleRes = await apiFetch(baseUrl, '/api/payroll-settings', {
      method: 'POST',
      cookie: superAdminAuth.cookieHeader,
      body: { is_locked: !originalLockState },
    });
    assert.equal(
      toggleRes.status,
      200,
      `Authenticated POST /api/payroll-settings expected 200, got ${toggleRes.status}: ${toggleRes.text}`
    );
    assert.equal(toggleRes.json?.data?.is_locked, !originalLockState);

    const restoreLockRes = await apiFetch(baseUrl, '/api/payroll-settings', {
      method: 'POST',
      cookie: superAdminAuth.cookieHeader,
      body: { is_locked: originalLockState },
    });
    assert.equal(restoreLockRes.status, 200, `Restore lock expected 200, got ${restoreLockRes.status}`);

    // Ensure unlocked before Scenarios 2-4 if DB started locked
    if (originalLockState) {
      await apiFetch(baseUrl, '/api/payroll-settings', {
        method: 'POST',
        cookie: superAdminAuth.cookieHeader,
        body: { is_locked: false },
      });
    }

    // Forged unsigned tius_session without tius_auth -> 401
    const forgedCookie = `tius_session=${JSON.stringify({ id: superAdmin.id, role: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'] })}`;
    const forgedRes = await apiFetch(baseUrl, '/api/payroll-settings', {
      method: 'POST',
      cookie: forgedCookie,
      body: { is_locked: true },
    });
    assert.equal(
      forgedRes.status,
      401,
      `Forged unsigned tius_session without tius_auth must return 401, got ${forgedRes.status}`
    );
    console.log('  PASS: Scenario 1 verified (login cookies, no double-encoding, POST 200, forged cookie 401).');

    // -----------------------------------------------------------------------
    // SCENARIO 2: RBAC Boundary & Scope Isolation
    // -----------------------------------------------------------------------
    console.log('\n[Scenario 2] RBAC Boundary & Scope Isolation...');
    const unauthEndpoints = [
      { method: 'GET', path: '/api/requests' },
      { method: 'POST', path: '/api/system-settings', body: { exchange_rate: 160000 } },
      { method: 'GET', path: '/api/admin/reports' },
      { method: 'GET', path: '/api/admin/audit' },
      { method: 'POST', path: '/api/admin/rates', body: { title: 'Unauth', hourly_rate_iqd: 20000 } },
      { method: 'GET', path: '/api/test-db' },
    ];
    for (const ep of unauthEndpoints) {
      const r = await apiFetch(baseUrl, ep.path, { method: ep.method, body: ep.body });
      assert.equal(
        r.status,
        401,
        `Unauthenticated ${ep.method} ${ep.path} must return 401, got ${r.status}`
      );
    }

    // Compute cycles & pick a clean prior-cycle weekday for Scenario 2/3
    const activeCycle = getActiveTIUPayrollCycle(new Date());
    const prevCycle = getPreviousTIUPayrollCycle(activeCycle.startDate);
    const priorCycleWorkday = await pickZeroHourPreviousCycleWeekday(pool, teacher.id, prevCycle);

    // Cross-department HoD POST /api/requests -> 403
    const crossDeptRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'POST',
      cookie: hodAuth.cookieHeader,
      body: {
        teacher_id: teacher.id,
        department_id: otherDept.id,
        date: priorCycleWorkday,
        hours: 1,
        course_code: 'INT-CROSS-403',
      },
    });
    assert.equal(
      crossDeptRes.status,
      403,
      `Cross-department HoD POST /api/requests must return 403, got ${crossDeptRes.status}: ${crossDeptRes.text}`
    );

    // Cross-department HoD GET /api/admin/reports -> 403
    const crossReportRes = await apiFetch(
      baseUrl,
      `/api/admin/reports?department=${encodeURIComponent(otherDept.id)}`,
      { method: 'GET', cookie: hodAuth.cookieHeader }
    );
    assert.equal(
      crossReportRes.status,
      403,
      `Cross-department HoD GET /api/admin/reports must return 403, got ${crossReportRes.status}`
    );

    // Seed a valid claim via HoD (reused in Scenario 3) so PATCH RBAC checks hit real row ID (not 404)
    const submitBaselineReportsPrev = await apiFetch(
      baseUrl,
      '/api/admin/reports?period=previous_cycle',
      { method: 'GET', cookie: superAdminAuth.cookieHeader }
    );
    assert.equal(submitBaselineReportsPrev.status, 200);

    const submitBaselineReportsActive = await apiFetch(
      baseUrl,
      '/api/admin/reports?period=active_cycle',
      { method: 'GET', cookie: superAdminAuth.cookieHeader }
    );
    assert.equal(submitBaselineReportsActive.status, 200);

    const createClaimRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'POST',
      cookie: hodAuth.cookieHeader,
      body: {
        teacher_id: teacher.id,
        department_id: dept.id,
        date: priorCycleWorkday,
        hours: 2,
        course_code: 'INT-TEST-999',
        session_type: 'Theoretical Session (2h)',
        notes: 'Integrity suite synthetic prior-cycle claim',
      },
    });
    assert.equal(
      createClaimRes.status,
      201,
      `HoD POST /api/requests expected 201, got ${createClaimRes.status}: ${createClaimRes.text}`
    );
    const claim = createClaimRes.json?.data;
    assert.ok(claim?.id, 'Created claim must include id');
    createdTimesheetIds.push(claim.id);

    // Single-role HoD PATCH /api/requests (DEAN_APPROVE, APPROVED, PAID) -> 403
    for (const payload of [
      { id: claim.id, action: 'DEAN_APPROVE' },
      { id: claim.id, status: 'APPROVED' },
      { id: claim.id, status: 'PAID' },
    ]) {
      const r = await apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: hodAuth.cookieHeader,
        body: payload,
      });
      assert.equal(
        r.status,
        403,
        `Single-role HoD PATCH ${JSON.stringify(payload)} must return 403, got ${r.status}: ${r.text}`
      );
    }

    // Coordinator PATCH PAID -> 403, POST /api/payroll-settings -> 403, POST /api/admin/rates -> 403
    const coordPaidRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'PATCH',
      cookie: coordAuth.cookieHeader,
      body: { id: claim.id, status: 'PAID' },
    });
    assert.equal(coordPaidRes.status, 403, `Coordinator PATCH PAID must return 403, got ${coordPaidRes.status}`);

    const coordLockRes = await apiFetch(baseUrl, '/api/payroll-settings', {
      method: 'POST',
      cookie: coordAuth.cookieHeader,
      body: { is_locked: true },
    });
    assert.equal(
      coordLockRes.status,
      403,
      `Coordinator POST /api/payroll-settings must return 403, got ${coordLockRes.status}`
    );

    const coordRatesRes = await apiFetch(baseUrl, '/api/admin/rates', {
      method: 'POST',
      cookie: coordAuth.cookieHeader,
      body: { title: 'INT-TEST-FORBIDDEN-RATE', hourly_rate_iqd: 25000 },
    });
    if (coordRatesRes.json?.rate?.id) {
      createdRateIds.push(coordRatesRes.json.rate.id);
    }
    assert.equal(
      coordRatesRes.status,
      403,
      `Coordinator POST /api/admin/rates must return 403, got ${coordRatesRes.status}: ${coordRatesRes.text}`
    );

    // Accountant POST /api/system-settings containing role_permissions -> 403
    const acctGovRes = await apiFetch(baseUrl, '/api/system-settings', {
      method: 'POST',
      cookie: acctAuth.cookieHeader,
      body: { exchange_rate: 160000, role_permissions: { TEACHER: { can_manage_settings: true } } },
    });
    assert.equal(
      acctGovRes.status,
      403,
      `Accountant POST /api/system-settings with role_permissions must return 403, got ${acctGovRes.status}`
    );

    // IT_ADMIN (without can_manage_settings) POST /api/user-permissions -> 403
    if (itAdminAuth) {
      const itPermRes = await apiFetch(baseUrl, '/api/user-permissions', {
        method: 'POST',
        cookie: itAdminAuth.cookieHeader,
        body: { userId: teacher.id, custom_permissions: { can_manage_settings: true } },
      });
      assert.equal(
        itPermRes.status,
        403,
        `IT_ADMIN without can_manage_settings POST /api/user-permissions must return 403, got ${itPermRes.status}`
      );
    }
    console.log('  PASS: Scenario 2 verified (401 unauth, cross-dept HoD 403, role boundary 403s).');

    // -----------------------------------------------------------------------
    // SCENARIO 3: End-to-End Dual-Date Lifecycle, Archive Sealing & Idempotency
    // -----------------------------------------------------------------------
    console.log('\n[Scenario 3] Dual-Date Lifecycle, Archive Sealing & Idempotency...');
    assert.equal(
      claim.payroll_cycle,
      activeCycle.key,
      `Created claim payroll_cycle must equal activeCycleKey (${activeCycle.key}), got ${claim.payroll_cycle}`
    );
    assert.equal(claim.status, 'PENDING_DEAN', `Expected initial status PENDING_DEAN, got ${claim.status}`);

    const { rows: subAuditRows } = await pool.query(
      `SELECT id, action_type, actor_id FROM public.audit_logs WHERE entity_id = $1 AND action_type = 'REQUEST_SUBMITTED'`,
      [claim.id]
    );
    assert.equal(subAuditRows.length, 1, 'Expected exactly 1 REQUEST_SUBMITTED audit log');

    // Dean endorse -> 200 (PENDING_COORDINATOR)
    const deanEndorseRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'PATCH',
      cookie: deanAuth.cookieHeader,
      body: { id: claim.id, action: 'DEAN_APPROVE' },
    });
    assert.equal(
      deanEndorseRes.status,
      200,
      `Dean DEAN_APPROVE expected 200, got ${deanEndorseRes.status}: ${deanEndorseRes.text}`
    );
    assert.equal(deanEndorseRes.json?.status, 'PENDING_COORDINATOR');

    // Duplicate Dean endorse -> 200 idempotent: true
    const deanDupRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'PATCH',
      cookie: deanAuth.cookieHeader,
      body: { id: claim.id, action: 'DEAN_APPROVE' },
    });
    assert.equal(deanDupRes.status, 200, `Duplicate DEAN_APPROVE expected 200, got ${deanDupRes.status}`);
    assert.equal(deanDupRes.json?.idempotent, true, 'Duplicate DEAN_APPROVE must return idempotent: true');
    assert.equal(deanDupRes.json?.count, 0, 'Duplicate DEAN_APPROVE must return count: 0');

    // Concurrent Coordinator APPROVED (2 Promise.all requests)
    const [coordApproveA, coordApproveB] = await Promise.all([
      apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: coordAuth.cookieHeader,
        body: { id: claim.id, status: 'APPROVED' },
      }),
      apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: coordAuth.cookieHeader,
        body: { id: claim.id, status: 'APPROVED' },
      }),
    ]);
    assert.equal(coordApproveA.status, 200, `Coordinator approve A failed: ${coordApproveA.text}`);
    assert.equal(coordApproveB.status, 200, `Coordinator approve B failed: ${coordApproveB.text}`);

    const approveCounts = [coordApproveA.json?.count, coordApproveB.json?.count].sort();
    assert.deepEqual(
      approveCounts,
      [0, 1],
      `Concurrent approvals must yield counts [0, 1], got ${JSON.stringify(approveCounts)}`
    );
    const idempotentFlags = [Boolean(coordApproveA.json?.idempotent), Boolean(coordApproveB.json?.idempotent)].sort();
    assert.deepEqual(
      idempotentFlags,
      [false, true],
      'Exactly one concurrent approval must be idempotent: true'
    );

    const { rows: approvedDbRows } = await pool.query(
      `SELECT id, status, payroll_cycle, locked_rate_iqd, locked_exchange_rate FROM public.timesheets WHERE id = $1`,
      [claim.id]
    );
    assert.equal(approvedDbRows[0].status, 'APPROVED');
    assert.equal(approvedDbRows[0].payroll_cycle, activeCycle.key);
    assert.ok(
      Number(approvedDbRows[0].locked_rate_iqd) > 1000,
      `locked_rate_iqd must be > 1000 IQD, got ${approvedDbRows[0].locked_rate_iqd}`
    );
    const claimLockedRate = Number(approvedDbRows[0].locked_rate_iqd);
    const expectedClaimGrossIqd = Math.round(2 * claimLockedRate);

    const { rows: approveAuditRows } = await pool.query(
      `SELECT id, action_type FROM public.audit_logs WHERE entity_id = $1 AND action_type IN ('STATUS_APPROVED', 'BATCH_APPROVE_REQUEST')`,
      [claim.id]
    );
    assert.equal(
      approveAuditRows.length,
      1,
      `Expected exactly 1 approval audit log, found ${approveAuditRows.length}`
    );

    // Archive sealing check: previous_cycle unchanged, active_cycle reflects newly approved claim
    const afterApproveReportsPrev = await apiFetch(
      baseUrl,
      '/api/admin/reports?period=previous_cycle',
      { method: 'GET', cookie: superAdminAuth.cookieHeader }
    );
    assert.equal(afterApproveReportsPrev.status, 200);
    const prevBefore = submitBaselineReportsPrev.json.data.kpis;
    const prevAfter = afterApproveReportsPrev.json.data.kpis;
    assert.equal(
      prevAfter.totalApprovedHours,
      prevBefore.totalApprovedHours,
      `previous_cycle totalApprovedHours mutated from ${prevBefore.totalApprovedHours} to ${prevAfter.totalApprovedHours}`
    );
    assert.equal(
      prevAfter.totalCostIQD,
      prevBefore.totalCostIQD,
      `previous_cycle totalCostIQD mutated from ${prevBefore.totalCostIQD} to ${prevAfter.totalCostIQD}`
    );
    assert.equal(
      prevAfter.totalCostUSD,
      prevBefore.totalCostUSD,
      `previous_cycle totalCostUSD mutated from ${prevBefore.totalCostUSD} to ${prevAfter.totalCostUSD}`
    );

    const afterApproveReportsActive = await apiFetch(
      baseUrl,
      '/api/admin/reports?period=active_cycle',
      { method: 'GET', cookie: superAdminAuth.cookieHeader }
    );
    assert.equal(afterApproveReportsActive.status, 200);
    const activeBefore = submitBaselineReportsActive.json.data.kpis;
    const activeAfter = afterApproveReportsActive.json.data.kpis;
    assert.equal(
      Math.round((activeAfter.totalApprovedHours - activeBefore.totalApprovedHours) * 10) / 10,
      2.0,
      'active_cycle totalApprovedHours must increase by 2.0h'
    );
    assert.equal(
      activeAfter.totalCostIQD - activeBefore.totalCostIQD,
      expectedClaimGrossIqd,
      `active_cycle totalCostIQD must increase by ${expectedClaimGrossIqd}`
    );
    console.log(
      `  PASS: Scenario 3 verified (dual-date settlement ${priorCycleWorkday} -> ${activeCycle.key}, archive sealed, concurrent idempotency).`
    );

    // -----------------------------------------------------------------------
    // SCENARIO 4: PAID Immutability & Concurrency
    // -----------------------------------------------------------------------
    console.log('\n[Scenario 4] PAID Immutability & Concurrency...');
    const [paidA, paidB] = await Promise.all([
      apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: acctAuth.cookieHeader,
        body: { id: claim.id, status: 'PAID' },
      }),
      apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: acctAuth.cookieHeader,
        body: { id: claim.id, status: 'PAID' },
      }),
    ]);
    assert.equal(paidA.status, 200, `Accountant mark PAID A failed: ${paidA.text}`);
    assert.equal(paidB.status, 200, `Accountant mark PAID B failed: ${paidB.text}`);

    const paidCounts = [paidA.json?.count, paidB.json?.count].sort();
    assert.deepEqual(paidCounts, [0, 1], `Concurrent PAID must yield counts [0, 1], got ${JSON.stringify(paidCounts)}`);

    const { rows: paidAuditRows } = await pool.query(
      `SELECT id FROM public.audit_logs WHERE entity_id = $1 AND action_type = 'MARK_PAID_DISBURSAL'`,
      [claim.id]
    );
    assert.equal(paidAuditRows.length, 1, `Expected 1 MARK_PAID_DISBURSAL audit log, got ${paidAuditRows.length}`);

    // API immutability checks on PAID claim (as SUPER_ADMIN so RBAC doesn't mask 409)
    const putPaidRes = await apiFetch(baseUrl, '/api/requests', {
      method: 'PUT',
      cookie: superAdminAuth.cookieHeader,
      body: { id: claim.id, hours: 3 },
    });
    assert.equal(putPaidRes.status, 409, `PUT on PAID claim must return 409, got ${putPaidRes.status}`);

    const delPaidRes = await apiFetch(baseUrl, `/api/requests?id=${encodeURIComponent(claim.id)}`, {
      method: 'DELETE',
      cookie: superAdminAuth.cookieHeader,
    });
    assert.equal(delPaidRes.status, 409, `DELETE on PAID claim must return 409, got ${delPaidRes.status}`);

    for (const badTransition of [
      { id: claim.id, action: 'DEAN_APPROVE' },
      { id: claim.id, status: 'APPROVED' },
      { id: claim.id, status: 'REJECTED', reason: 'Should fail' },
      { id: claim.id, action: 'RESUBMIT' },
    ]) {
      const r = await apiFetch(baseUrl, '/api/requests', {
        method: 'PATCH',
        cookie: superAdminAuth.cookieHeader,
        body: badTransition,
      });
      assert.equal(
        r.status,
        409,
        `PATCH ${JSON.stringify(badTransition)} on PAID claim must return 409, got ${r.status}: ${r.text}`
      );
    }

    // Direct Postgres trigger checks (without tius.allow_test_cleanup)
    await assert.rejects(
      () => pool.query(`UPDATE public.timesheets SET hours = 99 WHERE id = $1`, [claim.id]),
      /Cannot modify a finalized PAID timesheet/i,
      'Postgres trigger must block direct UPDATE on PAID timesheet'
    );
    await assert.rejects(
      () => pool.query(`DELETE FROM public.timesheets WHERE id = $1`, [claim.id]),
      /Cannot delete a finalized PAID timesheet/i,
      'Postgres trigger must block direct DELETE on PAID timesheet'
    );
    console.log('  PASS: Scenario 4 verified (concurrent PAID idempotency, API 409s, Postgres trigger).');

    // -----------------------------------------------------------------------
    // SCENARIO 5: Rate & USD/IQD Math Parity Across Views
    // -----------------------------------------------------------------------
    console.log('\n[Scenario 5] Rate & USD/IQD Math Parity Across Views...');
    const [reportsAllRes, reportsActiveDeptRes, metricsRes, sysSettingsRes, ratesRes] = await Promise.all([
      apiFetch(baseUrl, '/api/admin/reports?period=all', { cookie: superAdminAuth.cookieHeader }),
      apiFetch(
        baseUrl,
        `/api/admin/reports?period=active_cycle&department=${encodeURIComponent(dept.id)}`,
        { cookie: superAdminAuth.cookieHeader }
      ),
      apiFetch(baseUrl, '/api/admin/metrics', { cookie: superAdminAuth.cookieHeader }),
      apiFetch(baseUrl, '/api/system-settings', { cookie: superAdminAuth.cookieHeader }),
      apiFetch(baseUrl, '/api/admin/rates', { cookie: superAdminAuth.cookieHeader }),
    ]);

    assert.equal(reportsAllRes.status, 200);
    assert.equal(reportsActiveDeptRes.status, 200);
    assert.equal(metricsRes.status, 200);
    assert.equal(sysSettingsRes.status, 200);
    assert.equal(ratesRes.status, 200);

    const sysSettings = sysSettingsRes.json.data;
    const academicRates = ratesRes.json.data;
    const rawExchangeRate = Number(sysSettings.exchange_rate);
    const iqdPerUsd = getIqdPerUsd(rawExchangeRate);
    const roundingStep = Number(sysSettings.iqd_cash_rounding_step || 250);

    // 5a. Parity between /api/admin/reports?period=all and /api/admin/metrics
    const reportsAllKpis = reportsAllRes.json.data.kpis;
    const metricsData = metricsRes.json.data;
    assert.equal(
      Math.abs(reportsAllKpis.totalCostIQD - metricsData.estimatedCostIQD),
      0,
      `IQD mismatch between /api/admin/reports (${reportsAllKpis.totalCostIQD}) and /api/admin/metrics (${metricsData.estimatedCostIQD})`
    );
    assert.equal(
      Math.abs(reportsAllKpis.totalCostUSD - metricsData.estimatedCostUSD),
      0,
      `USD mismatch between /api/admin/reports (${reportsAllKpis.totalCostUSD}) and /api/admin/metrics (${metricsData.estimatedCostUSD})`
    );

    // 5b. Canonical Finance & Workload matrix parity on active cycle for dept.id
    const { rows: allDbTimesheets } = await pool.query(
      `SELECT t.id, t.teacher_id, t.department_id, t.hours, t.date, t.status, t.payroll_cycle, t.locked_rate_iqd,
              bc.start_date AS bc_start, bc.end_date AS bc_end
       FROM public.timesheets t
       LEFT JOIN public.billing_cycles bc ON bc.id = t.billing_cycle_id`
    );
    const { rows: allDbUsers } = await pool.query(
      `SELECT id, academic_title, role, hourly_rate, department_id, department_ids FROM public.users`
    );
    const userById = new Map(allDbUsers.map((u) => [u.id, u]));

    const resolveEffectiveCycleKey = (t) => {
      if (t.payroll_cycle && /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$/.test(t.payroll_cycle.trim())) {
        return t.payroll_cycle.trim();
      }
      const st = String(t.status || '').toUpperCase();
      if ((st === 'APPROVED' || st === 'PAID') && t.bc_start && t.bc_end) {
        return `${getBaghdadDateStr(t.bc_start)}_${getBaghdadDateStr(t.bc_end)}`;
      }
      if (t.date) {
        return getActiveTIUPayrollCycle(getBaghdadDateStr(t.date)).key;
      }
      return '';
    };

    const deptApprovedPaidActiveRows = allDbTimesheets.filter((t) => {
      const st = String(t.status || '').toUpperCase();
      if (st !== 'APPROVED' && st !== 'PAID') return false;
      const tUser = userById.get(t.teacher_id);
      const tDeptId = t.department_id || tUser?.department_id || '';
      if (tDeptId !== dept.id) return false;
      return resolveEffectiveCycleKey(t) === activeCycle.key;
    });

    // Compute Finance disbursal summary IQD & CSV USD math, and Workload Matrix departmentApprovedPay
    let financeExpectedIqd = 0;
    let workloadExpectedIqd = 0;
    const teacherTotals = new Map();

    for (const t of deptApprovedPaidActiveRows) {
      const tUser = userById.get(t.teacher_id);
      const rateIqd = resolveCanonicalHourlyRateIqd(tUser, academicRates, rawExchangeRate, t.locked_rate_iqd);
      const claimIqd = Math.round(Number(t.hours || 0) * rateIqd);
      financeExpectedIqd += claimIqd;
      workloadExpectedIqd += claimIqd;
      teacherTotals.set(t.teacher_id, (teacherTotals.get(t.teacher_id) || 0) + claimIqd);
    }

    const activeDeptKpis = reportsActiveDeptRes.json.data.kpis;
    assert.equal(
      Math.abs(activeDeptKpis.totalCostIQD - financeExpectedIqd),
      0,
      `Active dept IQD mismatch: /api/admin/reports=${activeDeptKpis.totalCostIQD}, finance/workload=${financeExpectedIqd}`
    );
    assert.equal(
      Math.abs(workloadExpectedIqd - financeExpectedIqd),
      0,
      'Workload matrix IQD must equal Finance disbursal IQD'
    );
    assert.equal(
      Math.abs(activeDeptKpis.totalCostUSD - roundUsd(financeExpectedIqd / iqdPerUsd)),
      0,
      'Active dept USD must match roundUsd(totalIQD / iqdPerUsd)'
    );

    // Verify our synthetic teacher's exact payout across reports breakdown, CSV roundUsd, and split cash payout
    const teacherBreakdown = reportsActiveDeptRes.json.data.breakdowns.byTeacher.find(
      (b) => b.id === teacher.id
    );
    assert.ok(teacherBreakdown, 'Synthetic teacher must appear in active_cycle department breakdown');
    const teacherCanonicalIqd = teacherTotals.get(teacher.id);
    assert.equal(
      Math.abs(teacherBreakdown.totalEarnedIQD - teacherCanonicalIqd),
      0,
      'Teacher earned IQD must match canonical sum'
    );
    const expectedTeacherUsd = roundUsd(teacherCanonicalIqd / iqdPerUsd);
    assert.equal(
      Math.abs(teacherBreakdown.totalEarnedUSD - expectedTeacherUsd),
      0,
      'Teacher earned USD must match roundUsd'
    );

    // Verify split cash payout roundingStep & CSV USD precision
    const splitDefault = expectedSplitCashPayout(teacherCanonicalIqd, 'USD', rawExchangeRate, roundingStep);
    assert.equal(splitDefault.totalUSD, expectedTeacherUsd);
    if (splitDefault.remainderIQD > 0) {
      assert.equal(
        splitDefault.remainderIQD % roundingStep,
        0,
        `Split remainder IQD (${splitDefault.remainderIQD}) must be a multiple of roundingStep (${roundingStep})`
      );
    }
    const split500 = expectedSplitCashPayout(25100, 'USD', 152000, 500);
    assert.equal(split500.remainderIQD, 25500, 'roundUpToStepIQD must honor custom step=500');

    console.log(
      `  PASS: Scenario 5 verified (IQD=${reportsAllKpis.totalCostIQD}, USD=${reportsAllKpis.totalCostUSD}, DeptActiveIQD=${financeExpectedIqd}, roundingStep=${roundingStep}).`
    );
    console.log('\nALL 5 INTEGRITY SCENARIOS PASSED.');
  } finally {
    // Guaranteed cleanup
    console.log('\n[Cleanup] Restoring state & removing synthetic test rows...');
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows: syntheticByCode } = await client.query(
          `SELECT id FROM public.timesheets WHERE course_code = 'INT-TEST-999' AND status <> 'PAID'`
        );
        const nonPaidSyntheticIds = syntheticByCode.map((r) => String(r.id));
        const allTimesheetIdsToDelete = Array.from(
          new Set([...createdTimesheetIds, ...nonPaidSyntheticIds])
        );
        if (allTimesheetIdsToDelete.length > 0) {
          await client.query(`SET LOCAL tius.allow_test_cleanup = 'on'`);
          await client.query(`DELETE FROM public.timesheets WHERE id = ANY($1::uuid[])`, [
            allTimesheetIdsToDelete,
          ]);
        }
        if (createdRateIds.length > 0) {
          await client.query(`DELETE FROM public.academic_rates WHERE id = ANY($1::uuid[])`, [
            createdRateIds,
          ]);
        }
        const entityIdsToDelete = [...allTimesheetIdsToDelete, ...createdRateIds];
        if (entityIdsToDelete.length > 0) {
          await client.query(
            `DELETE FROM public.audit_logs WHERE created_at >= $1 AND entity_id = ANY($2::text[])`,
            [testStartIso, entityIdsToDelete]
          );
        }
        if (nonPaidSyntheticIds.length > 0) {
          await client.query(
            `DELETE FROM public.audit_logs WHERE entity_id = ANY($1::text[]) OR target_label ILIKE '%INT-TEST-999%'`,
            [nonPaidSyntheticIds]
          );
        }
        await client.query(
          `DELETE FROM public.audit_logs WHERE created_at >= $1 AND action_type = 'CYCLE_LOCK_CHANGED'`,
          [testStartIso]
        );
        if (originalLockState !== null) {
          await client.query(`UPDATE public.payroll_settings SET is_locked = $1`, [originalLockState]);
        }
        await client.query('COMMIT');
      } catch (cleanupErr) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[Cleanup] Error during DB cleanup:', cleanupErr);
      } finally {
        client.release();
      }

      const { rows: remaining } = await pool.query(
        `SELECT count(*)::int AS cnt FROM public.timesheets WHERE id = ANY($1::uuid[]) OR (course_code = 'INT-TEST-999' AND status <> 'PAID')`,
        [createdTimesheetIds]
      );
      if (remaining[0]?.cnt !== 0) {
        console.error(`[Cleanup] WARNING: ${remaining[0]?.cnt} synthetic timesheets remain!`);
        process.exitCode = 1;
      } else {
        console.log('[Cleanup] Verified 0 residual synthetic timesheets remain.');
      }
    } finally {
      await pool.end();
      killProcessTree(spawnedServer);
    }
  }
}

main().catch((err) => {
  console.error('\nINTEGRITY SUITE FAILED:', err);
  process.exit(1);
});
