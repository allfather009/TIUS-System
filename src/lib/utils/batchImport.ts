import type { EmploymentType, UserRole } from '@/types/database';

export type ImportType = 'faculty' | 'courses';
export type DuplicateMode = 'skip' | 'update';
export type ImportRowStatus = 'NEW' | 'UPDATE' | 'SKIP' | 'ERROR';

export interface ImportDepartmentRef {
  id: string;
  name: string;
  code?: string | null;
}

export interface ImportStageRef {
  id: string;
  department_id: string;
  name: string;
  level: number;
}

export interface ImportRateRef {
  id: string;
  title: string;
  hourly_rate: number;
  hourly_rate_iqd?: number | null;
  is_active: boolean;
}

export interface ImportExistingUserRef {
  id: string;
  email: string;
  name: string;
  role: string;
  roles?: string[];
  isSuperAdmin: boolean;
}

export interface ImportExistingCourseRef {
  id: string;
  code: string;
  name: string;
  stage_id: string | null;
  department_id: string | null;
  department: string | null;
}

export interface ImportReferenceData {
  departments: ImportDepartmentRef[];
  stages: ImportStageRef[];
  academicRates: ImportRateRef[];
  existingUsers: ImportExistingUserRef[];
  existingCourses: ImportExistingCourseRef[];
}

export interface RecentBatchImportItem {
  id: string;
  created_at: string;
  actor_name: string;
  actor_role: string;
  actor_email?: string | null;
  import_type: ImportType;
  file_name?: string | null;
  duplicate_mode?: DuplicateMode | null;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  failed_count: number;
  imported_count: number;
  summary: string;
}

export interface ParsedFacultyData {
  name: string;
  email: string;
  department: string;
  department_id: string | null;
  academic_title: string;
  role: UserRole;
  role_label: string;
  max_weekly_hours: number;
  employment_type: EmploymentType;
  employment_label: string;
  staff_id: string;
  hourly_rate: number;
  existing_user_id?: string | null;
}

export interface ParsedCourseData {
  course_code: string;
  course_name: string;
  department: string;
  department_id: string | null;
  stage: string;
  stage_level: number | null;
  stage_id: string | null;
  credits: number;
  existing_course_id?: string | null;
}

export interface ValidatedImportRow {
  id: string;
  rowIndex: number;
  status: ImportRowStatus;
  message: string;
  errors: string[];
  isProtected?: boolean;
  raw: Record<string, string>;
  data: ParsedFacultyData | ParsedCourseData;
}

export interface HeaderMappingInfo {
  from: string;
  to: string;
}

export interface ValidationBatchResult {
  rows: ValidatedImportRow[];
  mappedAliases: HeaderMappingInfo[];
  rawHeaders: string[];
}

export const ACCEPTED_ROLE_LABELS = [
  'Faculty',
  'HoD',
  'Dean',
  'Vice Dean',
  'Coordinator',
  'Finance',
  'IT Support Admin',
] as const;

export const ACCEPTED_EMPLOYMENT_LABELS = ['Full-Time', 'Part-Time'] as const;

export const ACCEPTED_STAGE_LABELS = [
  'Stage 1',
  'Stage 2',
  'Stage 3',
  'Stage 4',
  'Stage 5',
] as const;

const ROLE_DISPLAY_MAP: Record<Exclude<UserRole, 'SUPER_ADMIN'>, string> = {
  TEACHER: 'Faculty',
  HOD: 'HoD',
  DEAN: 'Dean',
  VICE_DEAN: 'Vice Dean',
  COORDINATOR: 'Coordinator',
  ACCOUNTANT: 'Finance',
  IT_ADMIN: 'IT Support Admin',
};

export function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./()]+/g, ' ')
    .trim();
}

const FACULTY_FIELD_ALIASES: Record<string, { canonicalLabel: string; aliases: string[] }> = {
  name: {
    canonicalLabel: 'Name',
    aliases: [
      'name',
      'full name',
      'faculty name',
      'staff name',
      'display name',
      'employee name',
      'teacher name',
    ],
  },
  email: {
    canonicalLabel: 'Email',
    aliases: [
      'email',
      'email address',
      'university email',
      'institutional email',
      'user principal name',
      'upn',
      'tiu email',
    ],
  },
  department: {
    canonicalLabel: 'Department',
    aliases: ['department', 'dept', 'department name', 'dept name', 'academic department'],
  },
  academic_title: {
    canonicalLabel: 'Academic Title',
    aliases: ['academic title', 'rank', 'title', 'academic rank', 'job title'],
  },
  max_weekly_hours: {
    canonicalLabel: 'Cap',
    aliases: [
      'cap',
      'weekly cap',
      'hours cap',
      'max hours',
      'max weekly hours',
      'weekly hours cap',
      'weekly limit',
    ],
  },
  employment_type: {
    canonicalLabel: 'Employment Type',
    aliases: [
      'employment type',
      'contract type',
      'employment',
      'type',
      'contract',
      'employee type',
    ],
  },
  role: {
    canonicalLabel: 'Role',
    aliases: ['role', 'user role', 'portal role', 'system role'],
  },
  staff_id: {
    canonicalLabel: 'Staff ID',
    aliases: ['staff id', 'employee id', 'staff code', 'employee code', 'staffid'],
  },
};

const COURSE_FIELD_ALIASES: Record<string, { canonicalLabel: string; aliases: string[] }> = {
  course_code: {
    canonicalLabel: 'Course Code',
    aliases: ['course code', 'code', 'course id', 'subject code'],
  },
  course_name: {
    canonicalLabel: 'Course Name',
    aliases: ['course name', 'title', 'course title', 'name', 'subject name', 'subject title'],
  },
  department: {
    canonicalLabel: 'Department',
    aliases: ['department', 'dept', 'department name', 'dept name', 'academic department'],
  },
  stage: {
    canonicalLabel: 'Stage',
    aliases: ['stage', 'level', 'year', 'academic stage', 'academic level', 'study year'],
  },
  credits: {
    canonicalLabel: 'Credits',
    aliases: ['credits', 'credit', 'credit hours', 'credit hrs', 'ects'],
  },
};

export function detectHeaderMappings(
  rawHeaders: string[],
  type: ImportType
): { fieldToHeader: Record<string, string>; mappedAliases: HeaderMappingInfo[] } {
  const schema = type === 'faculty' ? FACULTY_FIELD_ALIASES : COURSE_FIELD_ALIASES;
  const fieldToHeader: Record<string, string> = {};
  const mappedAliases: HeaderMappingInfo[] = [];

  const normalizedHeaders = rawHeaders.map((h) => ({
    raw: h,
    norm: normalizeHeaderKey(h),
  }));

  for (const [field, config] of Object.entries(schema)) {
    let matched: { raw: string; norm: string } | undefined;
    for (const alias of config.aliases) {
      matched = normalizedHeaders.find((h) => h.norm === alias);
      if (matched) break;
    }
    if (matched) {
      fieldToHeader[field] = matched.raw;
      const canonicalNorm = normalizeHeaderKey(config.canonicalLabel);
      if (matched.norm !== canonicalNorm && matched.norm !== normalizeHeaderKey(field)) {
        mappedAliases.push({ from: matched.raw.trim(), to: config.canonicalLabel });
      }
    }
  }

  return { fieldToHeader, mappedAliases };
}

function readMappedField(
  rawRow: Record<string, unknown>,
  field: string,
  fieldToHeader: Record<string, string>,
  type: ImportType
): string {
  const mappedHeader = fieldToHeader[field];
  if (mappedHeader !== undefined && rawRow[mappedHeader] !== undefined && rawRow[mappedHeader] !== null) {
    return String(rawRow[mappedHeader]).trim();
  }

  // Fallback direct lookup (e.g., programmatic JSON API calls with snake_case keys)
  const schema = type === 'faculty' ? FACULTY_FIELD_ALIASES : COURSE_FIELD_ALIASES;
  const config = schema[field];
  if (!config) return '';

  const keys = Object.keys(rawRow);
  for (const alias of [field, ...config.aliases]) {
    const aliasNorm = normalizeHeaderKey(alias);
    const matchKey = keys.find((k) => normalizeHeaderKey(k) === aliasNorm);
    if (matchKey && rawRow[matchKey] !== undefined && rawRow[matchKey] !== null) {
      const val = String(rawRow[matchKey]).trim();
      if (val) return val;
    }
  }
  return '';
}

export function parseRoleValue(
  rawRole: string
): { ok: true; role: Exclude<UserRole, 'SUPER_ADMIN'>; label: string } | { ok: false; error: string } {
  const trimmed = String(rawRole || '').trim();
  if (!trimmed) {
    return { ok: true, role: 'TEACHER', label: ROLE_DISPLAY_MAP.TEACHER };
  }

  const norm = normalizeHeaderKey(trimmed);
  if (
    norm === 'super admin' ||
    norm === 'super administrator' ||
    norm === 'superadmin'
  ) {
    return { ok: false, error: 'Super Admin role cannot be assigned via batch import.' };
  }

  if (norm === 'faculty' || norm === 'teacher' || norm === 'instructor' || norm === 'academic staff') {
    return { ok: true, role: 'TEACHER', label: ROLE_DISPLAY_MAP.TEACHER };
  }
  if (norm === 'hod' || norm === 'head of department' || norm === 'department head') {
    return { ok: true, role: 'HOD', label: ROLE_DISPLAY_MAP.HOD };
  }
  if (norm === 'dean' || norm === 'faculty dean') {
    return { ok: true, role: 'DEAN', label: ROLE_DISPLAY_MAP.DEAN };
  }
  if (norm === 'vice dean' || norm === 'v dean' || norm === 'vicedean') {
    return { ok: true, role: 'VICE_DEAN', label: ROLE_DISPLAY_MAP.VICE_DEAN };
  }
  if (norm === 'coordinator' || norm === 'academic coordinator' || norm === 'coord') {
    return { ok: true, role: 'COORDINATOR', label: ROLE_DISPLAY_MAP.COORDINATOR };
  }
  if (norm === 'finance' || norm === 'accountant' || norm === 'finance officer' || norm === 'payroll') {
    return { ok: true, role: 'ACCOUNTANT', label: ROLE_DISPLAY_MAP.ACCOUNTANT };
  }
  if (norm === 'it support admin' || norm === 'it admin' || norm === 'it support' || norm === 'it') {
    return { ok: true, role: 'IT_ADMIN', label: ROLE_DISPLAY_MAP.IT_ADMIN };
  }

  return {
    ok: false,
    error: `Unknown role "${trimmed}". Use one of: ${ACCEPTED_ROLE_LABELS.join(', ')}.`,
  };
}

export function parseEmploymentTypeValue(
  rawValue: string
): { ok: true; value: EmploymentType; label: string } | { ok: false; error: string } {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) {
    return { ok: true, value: 'FULL_TIME', label: 'Full-Time' };
  }

  const norm = normalizeHeaderKey(trimmed);
  if (norm === 'full time' || norm === 'fulltime' || norm === 'ft') {
    return { ok: true, value: 'FULL_TIME', label: 'Full-Time' };
  }
  if (norm === 'part time' || norm === 'parttime' || norm === 'pt') {
    return { ok: true, value: 'PART_TIME', label: 'Part-Time' };
  }

  return {
    ok: false,
    error: `Invalid employment type "${trimmed}". Must be Full-Time or Part-Time.`,
  };
}

export function parseStageValue(
  rawStage: string
): { ok: true; level: number; label: string } | { ok: false; error: string } {
  const trimmed = String(rawStage || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Missing stage (use Stage 1–Stage 5 or 1–5).' };
  }

  const exactNum = /^(?:stage|level|year)?\s*[-_:]?\s*(\d+)$/i.exec(trimmed);
  if (!exactNum) {
    return {
      ok: false,
      error: `Invalid stage "${trimmed}". Use Stage 1–Stage 5 or 1–5.`,
    };
  }

  const level = parseInt(exactNum[1], 10);
  if (!Number.isInteger(level) || level < 1 || level > 5) {
    return {
      ok: false,
      error: `Invalid stage "${trimmed}". Stage must be between 1 and 5.`,
    };
  }

  return { ok: true, level, label: `Stage ${level}` };
}

function matchDepartment(
  rawDepartment: string,
  departments: ImportDepartmentRef[]
): ImportDepartmentRef | null {
  const trimmed = String(rawDepartment || '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // Exact name or exact code match first
  const exact = departments.find(
    (d) =>
      d.name.trim().toLowerCase() === lower ||
      (d.code && d.code.trim().toLowerCase() === lower)
  );
  if (exact) return exact;

  // Normalized spacing/punctuation exact match
  const norm = normalizeHeaderKey(trimmed);
  const normalizedExact = departments.find(
    (d) =>
      normalizeHeaderKey(d.name) === norm ||
      (d.code && normalizeHeaderKey(d.code) === norm)
  );
  return normalizedExact || null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateBatchRows(
  rawRows: Record<string, unknown>[],
  type: ImportType,
  refs: ImportReferenceData,
  duplicateMode: DuplicateMode,
  explicitHeaders?: string[]
): ValidationBatchResult {
  const rawHeaders =
    explicitHeaders && explicitHeaders.length > 0
      ? explicitHeaders
      : Array.from(
          new Set(
            rawRows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : []))
          )
        );

  const { fieldToHeader, mappedAliases } = detectHeaderMappings(rawHeaders, type);

  // Build fast lookup maps
  const activeRatesByLowerTitle = new Map<string, ImportRateRef>();
  const allRatesByLowerTitle = new Map<string, ImportRateRef>();
  for (const r of refs.academicRates) {
    const key = r.title.trim().toLowerCase();
    allRatesByLowerTitle.set(key, r);
    if (r.is_active !== false) {
      activeRatesByLowerTitle.set(key, r);
    }
  }

  const existingUserByEmail = new Map<string, ImportExistingUserRef>();
  for (const u of refs.existingUsers) {
    if (u.email) {
      existingUserByEmail.set(u.email.trim().toLowerCase(), u);
    }
  }

  const stagesByDeptAndLevel = new Map<string, ImportStageRef>();
  const stageCountByDept = new Map<string, number>();
  for (const s of refs.stages) {
    stagesByDeptAndLevel.set(`${s.department_id}::${s.level}`, s);
    stageCountByDept.set(s.department_id, (stageCountByDept.get(s.department_id) || 0) + 1);
  }

  const existingCourseByCodeAndDept = new Map<string, ImportExistingCourseRef>();
  const existingCourseByCode = new Map<string, ImportExistingCourseRef>();
  for (const c of refs.existingCourses) {
    const normCode = c.code.trim().toUpperCase();
    if (!normCode) continue;
    existingCourseByCode.set(normCode, c);
    if (c.department_id) {
      existingCourseByCodeAndDept.set(`${normCode}::${c.department_id}`, c);
    }
  }

  const seenKeysInFile = new Map<string, number>();
  const validated: ValidatedImportRow[] = [];

  rawRows.forEach((rawRow, idx) => {
    const rowIndex = idx + 1;
    const rawStrings: Record<string, string> = {};
    for (const h of rawHeaders) {
      const val = rawRow?.[h];
      rawStrings[h] = val !== undefined && val !== null ? String(val).trim() : '';
    }

    // Skip completely empty rows
    const hasAnyValue = Object.values(rawStrings).some((v) => v.length > 0);
    if (!hasAnyValue) return;

    if (type === 'faculty') {
      const name = readMappedField(rawRow, 'name', fieldToHeader, 'faculty');
      const emailRaw = readMappedField(rawRow, 'email', fieldToHeader, 'faculty');
      const email = emailRaw.toLowerCase().trim();
      const deptRaw = readMappedField(rawRow, 'department', fieldToHeader, 'faculty');
      const titleRaw = readMappedField(rawRow, 'academic_title', fieldToHeader, 'faculty');
      const roleRaw = readMappedField(rawRow, 'role', fieldToHeader, 'faculty');
      const capRaw = readMappedField(rawRow, 'max_weekly_hours', fieldToHeader, 'faculty');
      const empRaw = readMappedField(rawRow, 'employment_type', fieldToHeader, 'faculty');
      const staffId = readMappedField(rawRow, 'staff_id', fieldToHeader, 'faculty');

      const errors: string[] = [];
      let isProtected = false;

      if (!name) {
        errors.push('Missing faculty name');
      }

      if (!email || !EMAIL_REGEX.test(email)) {
        errors.push('Missing or invalid email address');
      } else {
        const prevRow = seenKeysInFile.get(email);
        if (prevRow !== undefined) {
          errors.push(`Duplicate email in uploaded file (first seen at row #${prevRow})`);
        } else {
          seenKeysInFile.set(email, rowIndex);
        }
      }

      const existingUser = email ? existingUserByEmail.get(email) : undefined;
      if (existingUser?.isSuperAdmin) {
        isProtected = true;
        errors.push('Protected Super Admin account cannot be modified via batch import');
      }

      const matchedDept = matchDepartment(deptRaw, refs.departments);
      if (!deptRaw) {
        errors.push('Missing department');
      } else if (!matchedDept) {
        errors.push(`Unknown department "${deptRaw}"`);
      }

      const titleKey = titleRaw.trim().toLowerCase();
      const activeRate = titleKey ? activeRatesByLowerTitle.get(titleKey) : undefined;
      const inactiveRate = !activeRate && titleKey ? allRatesByLowerTitle.get(titleKey) : undefined;
      if (!titleRaw) {
        errors.push('Missing academic title');
      } else if (inactiveRate) {
        errors.push(`Academic title "${titleRaw}" is inactive`);
      } else if (!activeRate) {
        errors.push(`Unknown academic title "${titleRaw}"`);
      }

      const roleParsed = parseRoleValue(roleRaw);
      if (!roleParsed.ok) {
        errors.push(roleParsed.error);
      }

      let maxWeeklyHours = 8.0;
      if (capRaw !== '') {
        const parsedCap = Number(capRaw);
        if (!Number.isFinite(parsedCap) || parsedCap < 0 || parsedCap > 40) {
          errors.push(`Invalid weekly cap "${capRaw}" (must be a number between 0 and 40)`);
        } else {
          maxWeeklyHours = parsedCap;
        }
      }

      const empParsed = parseEmploymentTypeValue(empRaw);
      if (!empParsed.ok) {
        errors.push(empParsed.error);
      }

      let status: ImportRowStatus;
      let message: string;
      if (errors.length > 0) {
        status = 'ERROR';
        message = errors.join('; ');
      } else if (existingUser) {
        if (duplicateMode === 'skip') {
          status = 'SKIP';
          message = 'Existing account (will be skipped)';
        } else {
          status = 'UPDATE';
          message = 'Existing account (will be updated)';
        }
      } else {
        status = 'NEW';
        message = 'New faculty record';
      }

      const data: ParsedFacultyData = {
        name,
        email,
        department: matchedDept ? matchedDept.name : deptRaw,
        department_id: matchedDept ? matchedDept.id : null,
        academic_title: activeRate ? activeRate.title : titleRaw,
        role: roleParsed.ok ? roleParsed.role : 'TEACHER',
        role_label: roleParsed.ok ? roleParsed.label : roleRaw || 'Faculty',
        max_weekly_hours: maxWeeklyHours,
        employment_type: empParsed.ok ? empParsed.value : 'FULL_TIME',
        employment_label: empParsed.ok ? empParsed.label : empRaw || 'Full-Time',
        staff_id: staffId,
        hourly_rate: activeRate ? Number(activeRate.hourly_rate) : 0,
        existing_user_id: existingUser?.id || null,
      };

      validated.push({
        id: `row-faculty-${rowIndex}`,
        rowIndex,
        status,
        message,
        errors,
        isProtected,
        raw: rawStrings,
        data,
      });
    } else {
      const codeRaw = readMappedField(rawRow, 'course_code', fieldToHeader, 'courses');
      const code = codeRaw.toUpperCase().trim();
      const courseName = readMappedField(rawRow, 'course_name', fieldToHeader, 'courses');
      const deptRaw = readMappedField(rawRow, 'department', fieldToHeader, 'courses');
      const stageRaw = readMappedField(rawRow, 'stage', fieldToHeader, 'courses');
      const creditsRaw = readMappedField(rawRow, 'credits', fieldToHeader, 'courses');

      const errors: string[] = [];

      if (!code) {
        errors.push('Missing course code');
      }
      if (!courseName) {
        errors.push('Missing course name');
      }

      const matchedDept = matchDepartment(deptRaw, refs.departments);
      if (!deptRaw) {
        errors.push('Missing department');
      } else if (!matchedDept) {
        errors.push(`Unknown department "${deptRaw}"`);
      }

      const stageParsed = parseStageValue(stageRaw);
      let matchedStage: ImportStageRef | undefined;
      if (!stageParsed.ok) {
        errors.push(stageParsed.error);
      } else if (matchedDept) {
        matchedStage = stagesByDeptAndLevel.get(`${matchedDept.id}::${stageParsed.level}`);
        if (!matchedStage) {
          const deptStageCount = stageCountByDept.get(matchedDept.id) || 0;
          if (deptStageCount === 0) {
            errors.push(`Department "${matchedDept.name}" has no academic stages configured`);
          } else {
            errors.push(
              `${stageParsed.label} is not configured for "${matchedDept.name}" in Academic Structure`
            );
          }
        }
      }

      let credits = 3;
      if (creditsRaw !== '') {
        const parsedCredits = Number(creditsRaw);
        if (!Number.isFinite(parsedCredits) || parsedCredits <= 0 || parsedCredits > 20) {
          errors.push(`Invalid credits "${creditsRaw}" (must be a positive number up to 20)`);
        } else {
          credits = parsedCredits;
        }
      }

      if (code) {
        const dedupeKey = `${code}::${matchedDept ? matchedDept.id : deptRaw.toLowerCase()}`;
        const prevRow = seenKeysInFile.get(dedupeKey);
        if (prevRow !== undefined) {
          errors.push(`Duplicate course in uploaded file (first seen at row #${prevRow})`);
        } else {
          seenKeysInFile.set(dedupeKey, rowIndex);
        }
      }

      const existingSameDept =
        code && matchedDept
          ? existingCourseByCodeAndDept.get(`${code}::${matchedDept.id}`)
          : undefined;
      const existingAnyDept = code ? existingCourseByCode.get(code) : undefined;

      if (
        !existingSameDept &&
        existingAnyDept &&
        matchedDept &&
        existingAnyDept.department_id &&
        existingAnyDept.department_id !== matchedDept.id
      ) {
        errors.push(
          `Course code "${code}" already exists in ${existingAnyDept.department || 'another department'}`
        );
      }

      const matchedExisting = existingSameDept || (!matchedDept ? undefined : existingAnyDept?.department_id === null ? existingAnyDept : undefined);

      let status: ImportRowStatus;
      let message: string;
      if (errors.length > 0) {
        status = 'ERROR';
        message = errors.join('; ');
      } else if (matchedExisting) {
        if (duplicateMode === 'skip') {
          status = 'SKIP';
          message = 'Existing course (will be skipped)';
        } else {
          status = 'UPDATE';
          message = 'Existing course (will be updated)';
        }
      } else {
        status = 'NEW';
        message = 'New course record';
      }

      const data: ParsedCourseData = {
        course_code: code,
        course_name: courseName,
        department: matchedDept ? matchedDept.name : deptRaw,
        department_id: matchedDept ? matchedDept.id : null,
        stage: stageParsed.ok ? stageParsed.label : stageRaw,
        stage_level: stageParsed.ok ? stageParsed.level : null,
        stage_id: matchedStage ? matchedStage.id : null,
        credits,
        existing_course_id: matchedExisting?.id || null,
      };

      validated.push({
        id: `row-course-${rowIndex}`,
        rowIndex,
        status,
        message,
        errors,
        raw: rawStrings,
        data,
      });
    }
  });

  return { rows: validated, mappedAliases, rawHeaders };
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildErrorRowsCsv(
  errorRows: ValidatedImportRow[],
  rawHeaders: string[]
): string {
  const headers = rawHeaders.filter((h) => normalizeHeaderKey(h) !== 'validation error');
  const finalHeaders = [...headers, 'Validation_Error'];
  const lines = [finalHeaders.map(escapeCsvCell).join(',')];

  for (const row of errorRows) {
    const cells = headers.map((h) => escapeCsvCell(row.raw[h] ?? ''));
    cells.push(escapeCsvCell(row.message));
    lines.push(cells.join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function buildTemplateCsv(
  type: ImportType,
  sampleDepartment: string,
  sampleAcademicTitle: string
): string {
  if (type === 'faculty') {
    const headers = [
      'Name',
      'Email',
      'Department',
      'Academic Title',
      'Role',
      'Cap',
      'Employment Type',
      'Staff ID',
    ];
    const example = [
      'Dr. Aram Mohammed',
      'aram.mohammed@tiu.edu.iq',
      sampleDepartment || 'Computer Engineering',
      sampleAcademicTitle || 'Lecturer',
      'Faculty',
      '8.0',
      'Full-Time',
      'TIU-4501',
    ];
    return '\uFEFF' + [headers.map(escapeCsvCell).join(','), example.map(escapeCsvCell).join(',')].join('\r\n');
  }

  const headers = ['Course Code', 'Course Name', 'Department', 'Stage', 'Credits'];
  const example = [
    'CE301',
    'Algorithms & Data Structures',
    sampleDepartment || 'Computer Engineering',
    'Stage 3',
    '4',
  ];
  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), example.map(escapeCsvCell).join(',')].join('\r\n');
}

export function formatBaghdadTimestamp(isoString: string): { date: string; time: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { date: '—', time: '—' };

    const date = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Baghdad',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);

    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Baghdad',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);

    return { date, time };
  } catch {
    return { date: '—', time: '—' };
  }
}
