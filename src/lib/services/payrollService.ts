import {
  PayrollDisbursalSummary,
  DepartmentPayrollGroup,
} from '@/types/payroll';
import { formatSplitCashPayout, getIqdPerUsd, roundUsd } from '@/lib/utils/currency';

export interface GetPayrollOptions {
  status?: 'APPROVED' | 'PAID' | ('APPROVED' | 'PAID')[];
  month?: string; // e.g. '2026-10' or '2024-10'
  startDate?: string;
  endDate?: string;
  overrideCycleName?: string;
  forReport?: boolean;
}

export interface HistoricalCycleOption {
  label: string;
  value: string;
  startDate: string;
  endDate: string;
  count: number;
}

export async function getPayrollDisbursalSummary(
  optionsOrCycleName?: string | GetPayrollOptions
): Promise<PayrollDisbursalSummary> {
  const options: GetPayrollOptions =
    typeof optionsOrCycleName === 'string'
      ? { overrideCycleName: optionsOrCycleName }
      : optionsOrCycleName || {};

  const ALLOWED_FINANCE_STATUSES = ['APPROVED', 'PAID'];
  let safeStatus: string[] = [];
  if (Array.isArray(options.status)) {
    safeStatus = options.status.filter((s) => ALLOWED_FINANCE_STATUSES.includes(s));
  } else if (options.status && ALLOWED_FINANCE_STATUSES.includes(options.status)) {
    safeStatus = [options.status];
  } else {
    safeStatus = ['APPROVED'];
  }
  if (safeStatus.length === 0) {
    safeStatus = ['APPROVED'];
  }

  const params = new URLSearchParams();
  params.set('status', safeStatus.join(','));
  if (options.month) params.set('month', options.month);
  if (options.startDate) params.set('startDate', options.startDate);
  if (options.endDate) params.set('endDate', options.endDate);
  if (options.overrideCycleName) params.set('overrideCycleName', options.overrideCycleName);
  if (options.forReport) params.set('for_report', 'true');

  const res = await fetch(`/api/finance/summary?${params.toString()}`, {
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || !json?.summary) {
    throw new Error(
      json?.error || `Failed to load payroll summary (HTTP ${res.status})`
    );
  }
  return json.summary as PayrollDisbursalSummary;
}

export async function getHistoricalPayrollCycles(
  status: 'PAID' | 'APPROVED' | 'ALL' = 'PAID'
): Promise<HistoricalCycleOption[]> {
  const params = new URLSearchParams();
  params.set('status', status);
  params.set('month', 'all');

  const res = await fetch(`/api/finance/summary?${params.toString()}`, {
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || !Array.isArray(json?.cycles)) {
    throw new Error(
      json?.error || `Failed to load historical payroll cycles (HTTP ${res.status})`
    );
  }
  return json.cycles as HistoricalCycleOption[];
}

export function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    const month = d.toLocaleDateString('en-US', { month: 'short' });
    const day = d.getDate();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${month} ${day}, ${hours}:${minutes}`;
  } catch {
    return '—';
  }
}

export async function markTimesheetsPaid(
  timesheetIds: string[]
): Promise<{ success: boolean; error?: string }> {
  if (!timesheetIds || timesheetIds.length === 0) {
    return { success: true };
  }

  // Strictly route through /api/requests PATCH (enforces server RBAC, audit logging & immutability)
  try {
    const res = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: timesheetIds,
        status: 'PAID',
      }),
    });

    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      return { success: true };
    }

    const errorMsg =
      data?.error ||
      (res.status === 401
        ? 'Authentication required to mark timesheets as PAID.'
        : res.status === 403
        ? 'Forbidden: Only Finance or Super Admin can mark timesheets as PAID.'
        : `Failed to mark timesheets as PAID (HTTP ${res.status}).`);
    return { success: false, error: errorMsg };
  } catch (apiErr: unknown) {
    const errorMsg =
      apiErr instanceof Error ? apiErr.message : 'Network error calling /api/requests';
    console.error('Error marking timesheets as PAID via /api/requests:', errorMsg);
    return { success: false, error: errorMsg };
  }
}

export function exportPayrollToCSV(
  departments: DepartmentPayrollGroup[],
  currency: 'USD' | 'IQD' = 'USD',
  exchangeRate: number = 152000,
  roundingStepOrFilename: number | string = 250,
  maybeFilename = 'TIU_Payroll_Cash_Disbursal.csv'
) {
  let roundingStep = 250;
  let filename = maybeFilename;
  if (typeof roundingStepOrFilename === 'string') {
    filename = roundingStepOrFilename;
  } else if (typeof roundingStepOrFilename === 'number') {
    roundingStep = roundingStepOrFilename;
  }

  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const isUsd = currency === 'USD';

  const headers = [
    'FACULTY BENEFICIARY',
    'EMAIL',
    'DEPARTMENT',
    'SUBMITTED BY (HOD)',
    'APPROVED BY (COORDINATOR)',
    'CONTRACT TYPE',
    isUsd ? 'APPROVED RATE (USD/HR)' : 'APPROVED RATE (IQD/HR)',
    'BILLED HOURS (HRS)',
    isUsd ? 'CALCULATED GROSS (USD)' : 'CALCULATED GROSS (IQD)',
    ...(isUsd ? ['SPLIT CASH DISBURSAL ($100 BILLS + IQD)'] : []),
    'TOTAL SESSIONS',
    'PRIOR CYCLE AUDIT',
    'STATUS',
  ];

  const rows: string[] = [];

  for (const dept of departments) {
    for (const row of dept.rows) {
      const displayRate = isUsd
        ? (iqdPerUsd > 0 ? roundUsd(row.approvedRate / iqdPerUsd).toFixed(2) : '0.00')
        : Math.round(row.approvedRate).toString();
      const displayGross = isUsd
        ? (iqdPerUsd > 0 ? roundUsd(row.calculatedGross / iqdPerUsd).toFixed(2) : '0.00')
        : Math.round(row.calculatedGross).toString();

      const split = isUsd
        ? formatSplitCashPayout(row.calculatedGross, 'USD', exchangeRate, roundingStep)
        : null;

      const rowValues = [
        `"${row.name}"`,
        `"${row.email}"`,
        `"${dept.name}"`,
        `"${row.submittedByName || 'Head of Department'}"`,
        `"${row.approvedByName || 'Academic Coordinator'}"`,
        `"${row.contractType}"`,
        `"${displayRate}"`,
        `"${row.billedHours.toFixed(1)}"`,
        `"${displayGross}"`,
        ...(isUsd ? [`"${split?.formattedDisplay || ''}"`] : []),
        `"${row.timesheetEntries?.length || row.timesheetIds.length}"`,
        `"${row.priorCycleLabels && row.priorCycleLabels.length > 0 ? row.priorCycleLabels.join('; ') : ''}"`,
        `"${row.status}"`,
      ];

      rows.push(rowValues.join(','));
    }
  }

  const csvContent = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
