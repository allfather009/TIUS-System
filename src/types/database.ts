export type UserRole = 'SUPER_ADMIN' | 'IT_ADMIN' | 'COORDINATOR' | 'HOD' | 'DEAN' | 'VICE_DEAN' | 'TEACHER' | 'ACCOUNTANT';

export const ALL_ROLES: readonly UserRole[] = [
  'SUPER_ADMIN',
  'IT_ADMIN',
  'COORDINATOR',
  'HOD',
  'DEAN',
  'VICE_DEAN',
  'TEACHER',
  'ACCOUNTANT',
] as const;

export const VALID_ROLES = new Set<string>(ALL_ROLES);
export type EmploymentType = 'FULL_TIME' | 'PART_TIME';
export type TimesheetStatus =
  | 'PENDING'
  | 'PENDING_DEAN'
  | 'PENDING_COORDINATOR'
  | 'PENDING_HOD_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'PAID'
  | 'EXPIRED';

export type RequestStatus =
  | 'PENDING'
  | 'PENDING_DEAN'
  | 'PENDING_COORDINATOR'
  | 'APPROVED'
  | 'REJECTED'
  | 'PAID'
  | 'EXPIRED';

export interface BillingCycle {
  id: string;
  cycle_name: string;
  start_date: string;
  end_date: string;
  status: 'ACTIVE' | 'CLOSED';
  closed_at?: string | null;
  closed_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AcademicRate {
  id: string;
  title: string;
  hourly_rate: number;
  hourly_rate_iqd?: number | null;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Faculty {
  id: string;
  name: string;
  code?: string | null;
  dean_user_id?: string | null;
  dean?: UniversityUser | null;
  require_dean_approval?: boolean;
  is_active?: boolean;
  created_at?: string;
  departments?: Department[];
}

export interface Department {
  id: string;
  name: string;
  code?: string | null;
  faculty_id?: string | null;
  faculty?: string | null; // Keep for backward compatibility
  official_faculty_label?: string | null;
  created_at?: string;
  hod_id?: string | null;
}

export interface Stage {
  id: string;
  department_id: string;
  name: string;
  level: number;
  created_at?: string;
}

export interface Course {
  id: string;
  stage_id: string;
  name: string;
  code: string;
  credits?: number;
  created_at?: string;
}

export interface UniversityUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  roles?: UserRole[]; // Supports multi-role assignment (e.g., ['DEAN', 'HOD'])
  department_id: string | null; // Standard teachers have a single department_id
  managed_department_ids?: string[]; // HoDs assigned to 1 or 2 departments
  managed_faculty_id?: string | null; // Deans assigned to govern a Faculty
  managed_faculty?: Faculty | null;
  department_ids?: string[];
  departments?: string[];
  employment_type: EmploymentType;
  academic_title: string | null;
  hourly_rate: number;
  max_weekly_hours?: number | null;
  staff_id?: string | null;
  avatar_url?: string | null;
  is_active?: boolean;
  custom_permissions?: Record<string, boolean>;
  department?: Department | null;
  created_at?: string;
  updated_at?: string;
}

export type User = UniversityUser;

export interface SubmitterSummary {
  id: string;
  name: string;
  email: string;
  role?: UserRole | string;
  roles?: UserRole[] | string[];
  academic_title?: string | null;
  managed_faculty_id?: string | null;
}

export interface Request {
  id: string;
  teacher_id: string;
  user_id?: string;
  submitted_by_id: string;
  submitted_by?: SubmitterSummary | null;
  hod_id?: string | null;
  date: string;
  hours: number;
  status: TimesheetStatus;
  course_activity?: string | null;
  course_code?: string | null;
  session_type?: string | null;
  notes?: string | null;
  department?: string | null;
  department_id?: string | null;
  teacher?: UniversityUser | null;
  is_special_condition?: boolean | null;
  special_condition_reason?: string | null;
  rejection_reason?: string | null;
  rejected_by_role?: 'DEAN' | 'COORDINATOR' | string | null;
  dean_approved_by?: string | null;
  dean_approved_at?: string | null;
  dean_endorsement_note?: string | null;
  dean_approver?: UniversityUser | null;
  previous_coordinator_rejection_reason?: string | null;
  previous_coordinator_rejected_at?: string | null;
  was_rejected_by_coordinator?: boolean | null;
  billing_cycle_id?: string | null;
  billing_cycle?: BillingCycle | null;
  payroll_cycle?: string | null;
  expiration_reason?: string | null;
  expired_at?: string | null;
  locked_rate_iqd?: number | null;
  locked_exchange_rate?: number | null;
  created_at?: string;
  approved_at?: string | null;
  updated_at?: string;
}

export interface Timesheet {
  id: string;
  teacher_id: string;
  user_id?: string;
  submitted_by_id?: string | null;
  submitted_by?: SubmitterSummary | null;
  hod_id?: string | null;
  date: string;
  hours: number;
  status: TimesheetStatus;
  course_activity?: string | null;
  course_code?: string | null;
  session_type?: string | null;
  notes?: string | null;
  department?: string | null;
  department_id?: string | null;
  teacher?: UniversityUser | null;
  hod?: UniversityUser | null;
  is_special_condition?: boolean | null;
  special_condition_reason?: string | null;
  rejection_reason?: string | null;
  rejected_by_role?: 'DEAN' | 'COORDINATOR' | string | null;
  dean_approved_by?: string | null;
  dean_approved_at?: string | null;
  dean_endorsement_note?: string | null;
  dean_approver?: UniversityUser | null;
  previous_coordinator_rejection_reason?: string | null;
  previous_coordinator_rejected_at?: string | null;
  was_rejected_by_coordinator?: boolean | null;
  billing_cycle_id?: string | null;
  billing_cycle?: BillingCycle | null;
  payroll_cycle?: string | null;
  expiration_reason?: string | null;
  expired_at?: string | null;
  locked_rate_iqd?: number | null;
  locked_exchange_rate?: number | null;
  created_at?: string;
  approved_at?: string | null;
  updated_at?: string;
}

export interface DashboardMetrics {
  totalHours: number;
  hoursCap: number;
  hoursPercentage: number;
  estimatedCostUSD: number;
  estimatedCostIQD: number;
  baseCurrency: 'USD' | 'IQD';
  exchangeRate: number;
  disbursedPercentage: number;
  pendingApprovalsCount: number;
  pendingDepartmentsCount: number;
  totalUsersCount: number;
  hodCount: number;
  coordinatorCount: number;
  accountantCount: number;
  teacherCount: number;
}

export interface TeacherLog {
  id: string;
  date: string;
  dayAndTime: string;
  courseCode: string;
  courseColor: 'red' | 'amber' | 'blue' | 'purple' | 'slate';
  deliverable: string;
  duration: number;
  durationFormatted: string;
  loggedByName: string;
  loggedByAvatar?: string;
  submissionRef: string;
  status: 'APPROVED' | 'PENDING' | 'PENDING_HOD_APPROVAL' | 'REJECTED' | 'EXPIRED';
  rawStatus?: string;
  teacherId?: string;
  departmentName?: string;
  departmentId?: string | null;
  courseTitle?: string;
  courseStage?: string;
  courseActivity?: string | null;
  notes?: string | null;
  submittedById?: string;
  submittedByName?: string;
  submittedBy?: SubmitterSummary | null;
  endorsedByDeanName?: string;
  deanApprovedBy?: string | null;
  deanApprovedAt?: string | null;
  deanEndorsementNote?: string | null;
  deanApprover?: SubmitterSummary | null;
  approvedByName?: string;
  approvedAt?: string | null;
  sessionType?: string;
  rejectionReason?: string;
  rejectedByRole?: 'DEAN' | 'COORDINATOR' | null;
  expirationReason?: string | null;
  expiredAt?: string | null;
  billingCycleId?: string | null;
  payrollCycle?: string | null;
  lockedRateIqd?: number | null;
  isPriorCycleClass?: boolean;
  priorCycleLabel?: string;
  isSpecialCondition?: boolean;
  specialConditionReason?: string;
  created_at?: string;
  rawDate?: string;
}

export interface TeacherPortalData {
  teacher: UniversityUser;
  totalExtraHours: number;
  monthlyCapHours: number;
  capacityFulfilledPercentage: number;
  positiveTrendHours: number;
  hourlyRate: number;
  contractTier: string;
  rateActiveDate: string;
  estimatedPayout: number;
  payrollDate: string;
  grossAmount: number;
  taxExemptAmount: number;
  depositAccountText: string;
  departmentHod: {
    name: string;
    title: string;
    avatarInitials: string;
    avatarUrl?: string;
    email: string;
  };
  courseBreakdown: Array<{
    code: string;
    name: string;
    hours: number;
    percentage: number;
    color: string;
    dotColor: string;
  }>;
  logs: TeacherLog[];
  activeCycleName?: string;
  activeCycleKey?: string;
  weeklyCapHours?: number;
  systemSettings: SystemSettings;
}

export const EMPTY_TEACHER_PORTAL_DATA: TeacherPortalData = {
  teacher: {
    id: '',
    name: 'Faculty Member',
    email: '',
    academic_title: 'Lecturer',
    role: 'TEACHER',
    department_id: null,
    employment_type: 'FULL_TIME',
    hourly_rate: 0,
    max_weekly_hours: 8.0,
    staff_id: '',
    avatar_url: null,
    is_active: true,
  },
  totalExtraHours: 0,
  monthlyCapHours: 40,
  weeklyCapHours: 8.0,
  capacityFulfilledPercentage: 0,
  positiveTrendHours: 0,
  hourlyRate: 0,
  contractTier: 'Academic Staff',
  rateActiveDate: 'Current Cycle',
  estimatedPayout: 0,
  payrollDate: 'End of Month',
  grossAmount: 0,
  taxExemptAmount: 0,
  depositAccountText: 'TIU Direct Deposit',
  departmentHod: {
    name: 'Unassigned HoD',
    title: 'Head of Department',
    avatarInitials: 'HD',
    email: '',
  },
  courseBreakdown: [],
  logs: [],
  activeCycleName: 'Active Cycle',
  systemSettings: { id: 1, base_currency: 'IQD', exchange_rate: 150000, finance_can_edit_exchange: true },
};
export interface PayrollSettings {
  id: string;
  /** @deprecated Automatic rolling cycles are permanently enforced; always true. */
  auto_lock: boolean;
  /** @deprecated Legacy rollover day hint retained for backward compatibility until M2 cleanup. */
  auto_cycle_day?: number;
  start_date: string;
  end_date: string;
  is_locked: boolean;
  cycle_name?: string | null;
  active_cycle_id?: string | null;
  active_cycle?: BillingCycle | null;
  created_at?: string;
  updated_at?: string;
}

export interface SystemSettings {
  id: number;
  base_currency: 'USD' | 'IQD';
  exchange_rate: number;
  iqd_cash_rounding_step?: number;
  finance_can_edit_exchange?: boolean;
  coordinator_can_view_currency?: boolean;
  acting_dean_coverage_enabled?: boolean;
  acting_dean_covered_faculty_ids?: string[];
  role_permissions?: Record<string, Record<string, boolean>>;
}

export type AuditCategory = 'ALL' | 'WORKFLOW' | 'GOVERNANCE' | 'FINANCE' | 'STRUCTURE';

export type AuditEventType =
  | 'REQUEST_SUBMITTED'
  | 'REQUEST_RESUBMITTED'
  | 'DEAN_APPROVED'
  | 'DEAN_REJECTED'
  | 'STATUS_APPROVED'
  | 'STATUS_REJECTED'
  | 'APPROVE_REQUEST'
  | 'BATCH_APPROVE_REQUEST'
  | 'REJECT_REQUEST'
  | 'MARK_PAID_DISBURSAL'
  | 'USER_GOVERNANCE_UPDATED'
  | 'ROLE_UPDATED'
  | 'RATE_UPDATED'
  | 'EXCHANGE_RATE_UPDATED'
  | 'STRUCTURE_UPDATED'
  | 'SETTINGS_UPDATED'
  | 'CYCLE_LOCK_CHANGED'
  | 'CYCLE_UPDATED'
  | 'REQUEST_EXPIRED_AUTO'
  /** @deprecated Manual cycle closure is replaced by automatic date-driven rollover. */
  | 'BILLING_CYCLE_CLOSED';

export interface AuditLogDetails {
  previous_status?: string | null;
  new_status?: string | null;
  target_name?: string | null;
  target_email?: string | null;
  target_id?: string | null;
  course_code?: string | null;
  course_name?: string | null;
  hours?: number | null;
  rejection_reason?: string | null;
  batch_count?: number;
  processed_at?: string;
  change_summary?: string;
  old_values?: Record<string, unknown> | null;
  new_values?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface AuditLog {
  id: string;
  created_at: string;
  actor_id?: string | null;
  actor_name: string;
  actor_email?: string | null;
  actor_role: UserRole | string;
  action_type?: string;
  action: string;
  category: AuditCategory;
  entity_type: string;
  entity_id: string;
  target_label?: string | null;
  summary?: string;
  old_values?: Record<string, unknown> | null;
  new_values?: Record<string, unknown> | null;
  details?: AuditLogDetails;
}

export interface AuditKpiMetrics {
  totalEvents: number;
  workflowDecisions: number;
  roleModifications: number;
  financialChanges: number;
  structureChanges?: number;
}

export interface AuditFilterParams {
  category?: AuditCategory;
  search?: string;
  dateRange?: 'all' | 'active_cycle' | 'today' | '7d' | '30d';
}
