'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import {
  UploadCloud,
  FileSpreadsheet,
  Download,
  AlertCircle,
  CheckCircle2,
  FileText,
  ShieldAlert,
  Users,
  GraduationCap,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  History,
  ArrowRight,
  Sparkles,
  X,
  RefreshCw,
} from 'lucide-react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  ACCEPTED_EMPLOYMENT_LABELS,
  ACCEPTED_ROLE_LABELS,
  ACCEPTED_STAGE_LABELS,
  buildErrorRowsCsv,
  buildTemplateCsv,
  DuplicateMode,
  formatBaghdadTimestamp,
  ImportReferenceData,
  ImportRowStatus,
  ImportType,
  ParsedCourseData,
  ParsedFacultyData,
  RecentBatchImportItem,
  validateBatchRows,
} from '@/lib/utils/batchImport';
import { formatActorRoleLabel } from '@/lib/services/auditService';

interface CommitSummary {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  duplicateMode: DuplicateMode;
  importType: ImportType;
}

const EMPTY_REFS: ImportReferenceData = {
  departments: [],
  stages: [],
  academicRates: [],
  existingUsers: [],
  existingCourses: [],
};

export default function BatchImportPage() {
  const { user, role, isSuperAdmin, hasPermission, activeViewLabel } = useSession();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const activeRole = role || 'TEACHER';
  const sessionChecked = Boolean(user || role) || mounted;
  const isAuthorized = isSuperAdmin || (hasPermission?.('can_batch_import') ?? false);

  // Import mode & duplicate handling
  const [importType, setImportType] = useState<ImportType>('faculty');
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>('skip');
  const [previewFilter, setPreviewFilter] = useState<'ALL' | ImportRowStatus>('ALL');

  // Reference data & recent import history from live DB
  const [refs, setRefs] = useState<ImportReferenceData>(EMPTY_REFS);
  const [recentImports, setRecentImports] = useState<RecentBatchImportItem[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [showReferencePanel, setShowReferencePanel] = useState(true);
  const [copiedChip, setCopiedChip] = useState<string | null>(null);

  // Uploaded file & parsed raw spreadsheet data
  const [dragActive, setDragActive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [importing, setImporting] = useState(false);
  const [commitSummary, setCommitSummary] = useState<CommitSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Toast notification
  const [toastMessage, setToastMessage] = useState<{
    title: string;
    desc: string;
    type?: 'success' | 'error';
  } | null>(null);

  const showToast = useCallback(
    (title: string, desc: string, type: 'success' | 'error' = 'success') => {
      setToastMessage({ title, desc, type });
      setTimeout(() => {
        setToastMessage((prev) => (prev?.title === title && prev?.desc === desc ? null : prev));
      }, 4500);
    },
    []
  );

  // Fetch live Accepted Values Reference + existing keys + Recent Batch Imports
  const loadImportMetadata = useCallback(async (signal?: AbortSignal) => {
    setLoadingMeta(true);
    try {
      const res = await fetch('/api/admin/import', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success) {
        setRefs({
          departments: Array.isArray(json.departments) ? json.departments : [],
          stages: Array.isArray(json.stages) ? json.stages : [],
          academicRates: Array.isArray(json.academicRates) ? json.academicRates : [],
          existingUsers: Array.isArray(json.existingUsers) ? json.existingUsers : [],
          existingCourses: Array.isArray(json.existingCourses) ? json.existingCourses : [],
        });
        setRecentImports(Array.isArray(json.recentImports) ? json.recentImports : []);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      console.warn('[Batch Import] Failed to load reference metadata:', err);
    } finally {
      if (!signal?.aborted) setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    if (!sessionChecked || !isAuthorized) return;
    const controller = new AbortController();
    loadImportMetadata(controller.signal);
    return () => controller.abort();
  }, [sessionChecked, isAuthorized, loadImportMetadata]);

  // Active academic titles (is_active === true) & departments with stages
  const activeAcademicTitles = useMemo(
    () => refs.academicRates.filter((r) => r.is_active !== false),
    [refs.academicRates]
  );

  const stageDeptIds = useMemo(
    () => new Set(refs.stages.map((s) => s.department_id)),
    [refs.stages]
  );

  const sampleDepartmentName = useMemo(() => {
    const academicDept = refs.departments.find((d) => stageDeptIds.has(d.id));
    return academicDept?.name || refs.departments[0]?.name || 'Computer Engineering';
  }, [refs.departments, stageDeptIds]);

  const sampleAcademicTitle = useMemo(() => {
    const preferred = activeAcademicTitles.find(
      (r) => r.title.toLowerCase() === 'lecturer'
    );
    return preferred?.title || activeAcademicTitles[0]?.title || 'Lecturer';
  }, [activeAcademicTitles]);

  // Live reactive validation against current DB references & selected duplicateMode
  const validationResult = useMemo(() => {
    if (rawRows.length === 0) {
      return { rows: [], mappedAliases: [], rawHeaders: [] };
    }
    return validateBatchRows(rawRows, importType, refs, duplicateMode, rawHeaders);
  }, [rawRows, importType, refs, duplicateMode, rawHeaders]);

  const validatedRows = validationResult.rows;
  const mappedAliases = validationResult.mappedAliases;

  const newRows = useMemo(
    () => validatedRows.filter((r) => r.status === 'NEW'),
    [validatedRows]
  );
  const updateRows = useMemo(
    () => validatedRows.filter((r) => r.status === 'UPDATE'),
    [validatedRows]
  );
  const skipRows = useMemo(
    () => validatedRows.filter((r) => r.status === 'SKIP'),
    [validatedRows]
  );
  const errorRows = useMemo(
    () => validatedRows.filter((r) => r.status === 'ERROR'),
    [validatedRows]
  );

  const actionableRows = useMemo(
    () => validatedRows.filter((r) => r.status === 'NEW' || r.status === 'UPDATE'),
    [validatedRows]
  );

  const visiblePreviewRows = useMemo(() => {
    if (previewFilter === 'ALL') return validatedRows;
    return validatedRows.filter((r) => r.status === previewFilter);
  }, [validatedRows, previewFilter]);

  const handleCopyChip = (value: string) => {
    try {
      navigator.clipboard?.writeText(value);
      setCopiedChip(value);
      setTimeout(() => {
        setCopiedChip((curr) => (curr === value ? null : curr));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  // Download single context-aware CSV template with 1 realistic TIU example row
  const handleDownloadTemplate = () => {
    const csvContent = buildTemplateCsv(
      importType,
      sampleDepartmentName,
      sampleAcademicTitle
    );
    const filename =
      importType === 'faculty'
        ? 'tiu_faculty_roster_template.csv'
        : 'tiu_academic_courses_template.csv';

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Download ONLY failing rows with appended Validation_Error column
  const handleDownloadErrorRows = () => {
    if (errorRows.length === 0) return;
    const csvContent = buildErrorRowsCsv(
      errorRows,
      validationResult.rawHeaders.length > 0 ? validationResult.rawHeaders : rawHeaders
    );
    const baseName = file?.name
      ? file.name.replace(/\.(csv|xlsx|xls)$/i, '')
      : `tiu_${importType}`;
    const filename = `${baseName}_error_rows.csv`;

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Parse uploaded CSV / Excel file
  const processFile = (uploadedFile: File) => {
    setFile(uploadedFile);
    setCommitSummary(null);
    setPreviewFilter('ALL');
    setRawRows([]);
    setRawHeaders([]);

    const fileName = uploadedFile.name.toLowerCase();

    if (fileName.endsWith('.csv')) {
      Papa.parse(uploadedFile, {
        header: true,
        skipEmptyLines: 'greedy',
        complete: (results) => {
          const headers = (results.meta.fields || []).map((h) => String(h || '').trim());
          const rows = (results.data as Record<string, unknown>[]) || [];
          if (rows.length === 0) {
            showToast('Empty File', 'The uploaded CSV file contains no data rows.', 'error');
            return;
          }
          setRawHeaders(headers);
          setRawRows(rows);
        },
        error: (error) => {
          showToast('CSV Parsing Error', error.message, 'error');
        },
      });
    } else if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: 'array' });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const json = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
          if (json.length < 2) {
            showToast('File Error', 'Excel sheet is empty or has no data rows.', 'error');
            return;
          }
          const headers = (json[0] as unknown[])
            .map((h) => String(h || '').trim())
            .filter((h) => h.length > 0);
          const rows = (json.slice(1) as unknown[][]).map((row) => {
            const obj: Record<string, string> = {};
            headers.forEach((h, idx) => {
              obj[h] = row[idx] !== undefined && row[idx] !== null ? String(row[idx]).trim() : '';
            });
            return obj;
          });
          setRawHeaders(headers);
          setRawRows(rows);
        } catch (err: unknown) {
          showToast(
            'Excel Parsing Error',
            err instanceof Error ? err.message : String(err),
            'error'
          );
        }
      };
      reader.readAsArrayBuffer(uploadedFile);
    } else {
      setFile(null);
      showToast(
        'Unsupported Format',
        'Please upload a .csv, .xlsx, or .xls spreadsheet file.',
        'error'
      );
    }
  };

  // Drag & drop handlers
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
    else if (e.type === 'dragleave') setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleReset = () => {
    setFile(null);
    setRawRows([]);
    setRawHeaders([]);
    setCommitSummary(null);
    setPreviewFilter('ALL');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Commit valid non-error rows (including skipped rows so counts reflect the file accurately)
  const handleCommitImport = async () => {
    const nonErrorRows = validatedRows.filter((r) => r.status !== 'ERROR');
    if (actionableRows.length === 0) {
      showToast(
        'Nothing to Import',
        skipRows.length > 0
          ? 'All valid rows already exist and are set to Skip Existing. Switch to Update Existing to overwrite them.'
          : 'There are no valid rows ready to import.',
        'error'
      );
      return;
    }

    setImporting(true);
    try {
      const payloadRows = nonErrorRows.map((r) => {
        if (importType === 'faculty') {
          const d = r.data as ParsedFacultyData;
          return {
            name: d.name,
            email: d.email,
            department: d.department,
            academic_title: d.academic_title,
            role: d.role,
            max_weekly_hours: d.max_weekly_hours,
            employment_type: d.employment_type,
            staff_id: d.staff_id,
          };
        }
        const c = r.data as ParsedCourseData;
        return {
          course_code: c.course_code,
          course_name: c.course_name,
          department: c.department,
          stage: c.stage,
          credits: c.credits,
        };
      });

      const res = await fetch('/api/admin/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          type: importType,
          duplicateMode,
          fileName: file?.name || null,
          skippedInvalidCount: errorRows.length,
          rows: payloadRows,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to complete batch import.');
      }

      const summary: CommitSummary = {
        created: Number(json.created || 0),
        updated: Number(json.updated || 0),
        skipped: Number(json.skipped || 0),
        failed: Number(json.failed || 0),
        duplicateMode,
        importType,
      };
      setCommitSummary(summary);

      const parts = [
        `${summary.created} Created`,
        `${summary.updated} Updated`,
        `${summary.skipped} Skipped`,
      ];
      if (summary.failed > 0) parts.push(`${summary.failed} Failed`);

      showToast(
        'Batch Import Completed',
        `${importType === 'courses' ? 'Academic Courses' : 'Faculty Roster'}: ${parts.join(' • ')}`
      );

      // Immediately refresh live DB references and Recent Batch Imports history
      await loadImportMetadata();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Batch Import] Commit error:', msg);
      showToast('Import Failed', msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  if (sessionChecked && !isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeViewLabel || activeRole}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Access Denied
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed max-w-lg mx-auto">
                You do not have authorization to access Batch Data Import. Please contact a Super Administrator if you require access.
              </p>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="import" />

      <div className="portal-content-offset">
        <Header
          breadcrumbCategory="TIU Central Administration"
          breadcrumbPage="Batch Data Import"
          activeViewLabel={activeViewLabel || 'Administrator'}
        />

        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-6xl mx-auto space-y-5">
            {/* Page Header & TIU Burgundy Mode Tabs */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight">
                  Batch Data Import
                </h1>
                <p className="text-xs sm:text-sm text-slate-500">
                  Upload CSV or Excel files to validate, preview, and import university faculty and course records.
                </p>
              </div>

              {/* Segmented Tabs — TIU Burgundy (#800020) Active Style */}
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-slate-200 shadow-2xs self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    if (importType !== 'faculty') {
                      setImportType('faculty');
                      handleReset();
                    }
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    importType === 'faculty'
                      ? 'bg-[#800020] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Faculty Roster</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (importType !== 'courses') {
                      setImportType('courses');
                      handleReset();
                    }
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    importType === 'courses'
                      ? 'bg-[#800020] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>Academic Courses</span>
                </button>
              </div>
            </div>

            {/* Context-Aware Template Download Bar */}
            <div className="bg-white rounded-2xl shadow-2xs border border-slate-200 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0 border border-[#800020]/15">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-900 text-sm">
                    {importType === 'faculty'
                      ? 'Faculty Roster Import Template'
                      : 'Academic Courses Import Template'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {importType === 'faculty'
                      ? 'Columns: Name, Email, Department, Academic Title, Role, Cap, Employment Type, Staff ID (includes one sample TIU row).'
                      : 'Columns: Course Code, Course Name, Department, Stage, Credits (includes one sample TIU row).'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 text-slate-700 text-xs font-bold transition-all shadow-2xs cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>
                  {importType === 'faculty'
                    ? 'Download Faculty Template'
                    : 'Download Courses Template'}
                </span>
              </button>
            </div>

            {/* Live Accepted Values Reference Panel */}
            <div className="bg-white rounded-2xl shadow-2xs border border-slate-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowReferencePanel((prev) => !prev)}
                className="w-full px-5 py-3.5 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-bold text-xs sm:text-sm text-slate-800">
                    Accepted Values Reference
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                    {importType === 'faculty'
                      ? `${refs.departments.length} Departments • ${activeAcademicTitles.length} Active Titles`
                      : `${refs.departments.length} Departments • Stages 1–5`}
                  </span>
                  <span className="text-[11px] text-slate-400 hidden sm:inline">
                    Click any value to copy exact spelling
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 shrink-0">
                  <span>{showReferencePanel ? 'Hide' : 'Show'}</span>
                  {showReferencePanel ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              </button>

              {showReferencePanel && (
                <div className="px-5 py-4 border-t border-slate-200 space-y-4">
                  {loadingMeta ? (
                    <div className="text-xs text-slate-400 py-2">
                      Loading canonical database values...
                    </div>
                  ) : importType === 'faculty' ? (
                    <>
                      {/* Valid Departments */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Valid Departments ({refs.departments.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {refs.departments.map((dept) => {
                            const isCopied = copiedChip === dept.name;
                            return (
                              <button
                                key={dept.id}
                                type="button"
                                onClick={() => handleCopyChip(dept.name)}
                                title={`Click to copy "${dept.name}"`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                              >
                                <span>{dept.name}</span>
                                {isCopied ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 text-slate-400" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Active Academic Titles */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Active Academic Titles ({activeAcademicTitles.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {activeAcademicTitles.map((rate) => {
                            const isCopied = copiedChip === rate.title;
                            return (
                              <button
                                key={rate.id}
                                type="button"
                                onClick={() => handleCopyChip(rate.title)}
                                title={`Click to copy "${rate.title}"`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                              >
                                <span>{rate.title}</span>
                                {isCopied ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 text-slate-400" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Roles & Employment Types */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Valid Roles
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {ACCEPTED_ROLE_LABELS.map((rLabel) => {
                              const isCopied = copiedChip === rLabel;
                              return (
                                <button
                                  key={rLabel}
                                  type="button"
                                  onClick={() => handleCopyChip(rLabel)}
                                  title={`Click to copy "${rLabel}"`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                                >
                                  <span>{rLabel}</span>
                                  {isCopied ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5 text-slate-400" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Employment Types
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {ACCEPTED_EMPLOYMENT_LABELS.map((empLabel) => {
                              const isCopied = copiedChip === empLabel;
                              return (
                                <button
                                  key={empLabel}
                                  type="button"
                                  onClick={() => handleCopyChip(empLabel)}
                                  title={`Click to copy "${empLabel}"`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                                >
                                  <span>{empLabel}</span>
                                  {isCopied ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5 text-slate-400" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Academic Courses: Valid Departments */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Valid Departments ({refs.departments.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {refs.departments.map((dept) => {
                            const isCopied = copiedChip === dept.name;
                            return (
                              <button
                                key={dept.id}
                                type="button"
                                onClick={() => handleCopyChip(dept.name)}
                                title={`Click to copy "${dept.name}"`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                              >
                                <span>{dept.name}</span>
                                {isCopied ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 text-slate-400" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Academic Courses: Valid Stages */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Valid Stages (or numeric 1–5)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ACCEPTED_STAGE_LABELS.map((stageLabel, idx) => {
                            const isCopied = copiedChip === stageLabel;
                            return (
                              <button
                                key={stageLabel}
                                type="button"
                                onClick={() => handleCopyChip(stageLabel)}
                                title={`Click to copy "${stageLabel}" (also accepts "${idx + 1}")`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer"
                              >
                                <span>{stageLabel}</span>
                                <span className="text-slate-400 font-mono text-[10px]">
                                  ({idx + 1})
                                </span>
                                {isCopied ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 text-slate-400" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Upload Dropzone & Pre-Import Preview Area */}
            <div className="bg-white rounded-2xl shadow-2xs border border-slate-200 overflow-hidden p-5 sm:p-6 space-y-5">
              {/* Dropzone */}
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                onClick={() => !file && fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-7 text-center transition-all ${
                  dragActive
                    ? 'border-[#800020] bg-[#800020]/5'
                    : commitSummary
                    ? 'border-emerald-300 bg-emerald-50/30'
                    : file
                    ? 'border-slate-300 bg-slate-50/60'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      processFile(e.target.files[0]);
                    }
                  }}
                />

                {commitSummary ? (
                  <div className="flex flex-col items-center justify-center py-3">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mb-3">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-bold text-slate-900">
                      Batch Import Completed
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {commitSummary.importType === 'courses'
                        ? 'Academic Courses'
                        : 'Faculty Roster'}{' '}
                      • Mode:{' '}
                      <span className="font-semibold text-slate-700">
                        {commitSummary.duplicateMode === 'update'
                          ? 'Update Existing'
                          : 'Skip Existing'}
                      </span>
                    </p>
                    <div className="flex items-center justify-center gap-2 flex-wrap mt-3 mb-5">
                      <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
                        {commitSummary.created} Created
                      </span>
                      <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                        {commitSummary.updated} Updated
                      </span>
                      <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
                        {commitSummary.skipped} Skipped
                      </span>
                      {commitSummary.failed > 0 && (
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-800 border border-rose-200 tabular-nums">
                          {commitSummary.failed} Failed / Invalid
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReset();
                      }}
                      className="px-4 py-2 rounded-xl bg-[#800020] hover:bg-[#540225] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
                    >
                      Upload Another File
                    </button>
                  </div>
                ) : file ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-left">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0 border border-[#800020]/15">
                        <FileSpreadsheet className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {file.name}
                        </h3>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">
                          {(file.size / 1024).toFixed(1)} KB • {validatedRows.length} rows parsed
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReset();
                        }}
                        disabled={importing}
                        className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Clear File
                      </button>

                      {errorRows.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadErrorRows();
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download Error Rows (.csv)</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCommitImport();
                        }}
                        disabled={importing || actionableRows.length === 0}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#800020] hover:bg-[#540225] text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {importing ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span>Importing...</span>
                          </>
                        ) : (
                          <>
                            <UploadCloud className="w-3.5 h-3.5" />
                            <span>
                              Import {actionableRows.length}{' '}
                              {actionableRows.length === 1 ? 'Valid Row' : 'Valid Rows'}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-5">
                    <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3 border border-slate-200">
                      <UploadCloud className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-slate-800 mb-1">
                      Upload {importType === 'faculty' ? 'Faculty Roster' : 'Academic Courses'} File
                    </h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Drag &amp; drop your file here, or click to browse • Supports .csv, .xlsx, .xls (UTF-8)
                    </p>
                  </div>
                )}
              </div>

              {/* Duplicate Handling Control + Validation Summary + Preview Table */}
              {validatedRows.length > 0 && !commitSummary && (
                <div className="space-y-4">
                  {/* Duplicate Mode & Smart Header Mapping Toolbar */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Duplicate Handling:
                      </div>
                      <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white border border-slate-200 w-fit">
                        <button
                          type="button"
                          onClick={() => setDuplicateMode('skip')}
                          className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                            duplicateMode === 'skip'
                              ? 'bg-[#800020] text-white'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                          }`}
                        >
                          Skip Existing
                        </button>
                        <button
                          type="button"
                          onClick={() => setDuplicateMode('update')}
                          className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                            duplicateMode === 'update'
                              ? 'bg-[#800020] text-white'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                          }`}
                        >
                          Update Existing
                        </button>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {importType === 'faculty'
                          ? 'Matched by normalized email (Super Admin accounts are always protected).'
                          : 'Matched by Course Code + Department.'}
                      </span>
                    </div>

                    {/* Status Filter Pills */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('ALL')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                          previewFilter === 'ALL'
                            ? 'bg-slate-800 text-white border-slate-800'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        All ({validatedRows.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('NEW')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                          previewFilter === 'NEW'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        New ({newRows.length})
                      </button>
                      {updateRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewFilter('UPDATE')}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                            previewFilter === 'UPDATE'
                              ? 'bg-amber-700 text-white border-amber-700'
                              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                          }`}
                        >
                          Update ({updateRows.length})
                        </button>
                      )}
                      {skipRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewFilter('SKIP')}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                            previewFilter === 'SKIP'
                              ? 'bg-slate-700 text-white border-slate-700'
                              : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          Skip ({skipRows.length})
                        </button>
                      )}
                      {errorRows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewFilter('ERROR')}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer tabular-nums ${
                            previewFilter === 'ERROR'
                              ? 'bg-rose-700 text-white border-rose-700'
                              : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                          }`}
                        >
                          Error ({errorRows.length})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Smart Header Mapping Info Note */}
                  {mappedAliases.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                      <Sparkles className="w-3.5 h-3.5 text-[#800020] shrink-0" />
                      <span className="font-semibold text-slate-700">Auto-mapped headers:</span>
                      {mappedAliases.map((m, idx) => (
                        <span
                          key={`${m.from}-${idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-700"
                        >
                          {m.from} → {m.to}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Partial Import Notice when Errors exist alongside Valid Rows */}
                  {errorRows.length > 0 && actionableRows.length > 0 && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                      <span>
                        <strong>{actionableRows.length}</strong> valid{' '}
                        {actionableRows.length === 1 ? 'row is' : 'rows are'} ready to import
                        {skipRows.length > 0 ? ` (${skipRows.length} existing skipped)` : ''}.{' '}
                        <strong>{errorRows.length}</strong> invalid{' '}
                        {errorRows.length === 1 ? 'row' : 'rows'} will be excluded—download them to fix and re-upload separately.
                      </span>
                    </div>
                  )}

                  {/* Preview Table */}
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-[460px]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                          <tr>
                            <th className="py-3 px-3.5 w-14 text-center">Row</th>
                            <th className="py-3 px-3.5 w-44">Action / Status</th>
                            {importType === 'faculty' ? (
                              <>
                                <th className="py-3 px-3.5">Name</th>
                                <th className="py-3 px-3.5">Email</th>
                                <th className="py-3 px-3.5">Department</th>
                                <th className="py-3 px-3.5">Academic Title</th>
                                <th className="py-3 px-3.5">Role</th>
                                <th className="py-3 px-3.5">Cap</th>
                                <th className="py-3 px-3.5">Employment</th>
                              </>
                            ) : (
                              <>
                                <th className="py-3 px-3.5">Course Code</th>
                                <th className="py-3 px-3.5">Course Name</th>
                                <th className="py-3 px-3.5">Department</th>
                                <th className="py-3 px-3.5">Stage</th>
                                <th className="py-3 px-3.5">Credits</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {visiblePreviewRows.map((row) => {
                            const badgeStyles: Record<ImportRowStatus, string> = {
                              NEW: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                              UPDATE: 'bg-amber-50 text-amber-800 border-amber-200',
                              SKIP: 'bg-slate-100 text-slate-700 border-slate-200',
                              ERROR: 'bg-rose-50 text-rose-800 border-rose-200',
                            };
                            const badgeLabel: Record<ImportRowStatus, string> = {
                              NEW: 'New',
                              UPDATE: 'Update',
                              SKIP: 'Skip',
                              ERROR: row.isProtected ? 'Protected' : 'Error',
                            };

                            const fData = row.data as ParsedFacultyData;
                            const cData = row.data as ParsedCourseData;

                            return (
                              <tr
                                key={row.id}
                                className={`transition-colors ${
                                  row.status === 'ERROR'
                                    ? 'bg-rose-50/30 hover:bg-rose-50/50'
                                    : row.status === 'SKIP'
                                    ? 'bg-slate-50/40 hover:bg-slate-50 text-slate-500'
                                    : 'bg-white hover:bg-slate-50/70'
                                }`}
                              >
                                <td className="py-2.5 px-3.5 text-center font-mono text-[11px] text-slate-400">
                                  #{row.rowIndex}
                                </td>
                                <td className="py-2.5 px-3.5">
                                  <div className="flex flex-col items-start gap-1">
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyles[row.status]}`}
                                    >
                                      {badgeLabel[row.status]}
                                    </span>
                                    {row.status === 'ERROR' && (
                                      <span className="text-[11px] text-rose-700 leading-snug">
                                        {row.message}
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {importType === 'faculty' ? (
                                  <>
                                    <td className="py-2.5 px-3.5 font-semibold text-slate-900 whitespace-nowrap">
                                      {fData.name || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                      {fData.email || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                                      {fData.department || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                                      {fData.academic_title || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                        {fData.role_label}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                      {fData.max_weekly_hours.toFixed(1)}h
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                                      {fData.employment_label}
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                                      {cData.course_code ? (
                                        <span className="font-mono text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded">
                                          {cData.course_code}
                                        </span>
                                      ) : (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">
                                      {cData.course_name || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                                      {cData.department || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                                      {cData.stage || (
                                        <span className="text-rose-500 italic">Missing</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                      {cData.credits} cr
                                    </td>
                                  </>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Recent Batch Imports History Card */}
            <div className="bg-white rounded-2xl shadow-2xs border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <History className="w-4 h-4 text-[#800020]" />
                  <h2 className="font-headline font-bold text-sm text-slate-900">
                    Recent Batch Imports
                  </h2>
                  <span className="text-[11px] font-medium text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full tabular-nums">
                    Latest {Math.min(recentImports.length, 10)}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => loadImportMetadata()}
                    disabled={loadingMeta}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer disabled:opacity-50"
                    title="Refresh import history"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingMeta ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <Link
                    href="/admin/audit"
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#800020] hover:text-[#540225] transition-colors"
                  >
                    <span>View in Audit Logs</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>

              {loadingMeta && recentImports.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  Loading batch import history...
                </div>
              ) : recentImports.length === 0 ? (
                <div className="p-10 text-center">
                  <History className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-700">
                    No batch imports recorded yet
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Completed Faculty Roster and Academic Courses imports will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                      <tr>
                        <th className="py-3 px-5">Timestamp (UTC+3)</th>
                        <th className="py-3 px-5">Performed By</th>
                        <th className="py-3 px-5">Import Type</th>
                        <th className="py-3 px-5">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {recentImports.map((item) => {
                        const ts = formatBaghdadTimestamp(item.created_at);
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 px-5 whitespace-nowrap">
                              <div className="font-semibold text-slate-800">{ts.date}</div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {ts.time}
                              </div>
                            </td>
                            <td className="py-3 px-5 whitespace-nowrap">
                              <div className="font-semibold text-slate-800">
                                {item.actor_name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {formatActorRoleLabel(item.actor_role)}
                              </div>
                            </td>
                            <td className="py-3 px-5 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                {item.import_type === 'courses' ? (
                                  <>
                                    <GraduationCap className="w-3 h-3 text-slate-500" />
                                    <span>Academic Courses</span>
                                  </>
                                ) : (
                                  <>
                                    <Users className="w-3 h-3 text-slate-500" />
                                    <span>Faculty Roster</span>
                                  </>
                                )}
                              </span>
                            </td>
                            <td className="py-3 px-5">
                              <div className="font-semibold text-slate-800 tabular-nums">
                                {item.created_count} Created • {item.updated_count} Updated •{' '}
                                {item.skipped_count} Skipped
                                {item.failed_count > 0 ? ` • ${item.failed_count} Failed` : ''}
                              </div>
                              {item.file_name && (
                                <div className="text-[11px] text-slate-400 font-mono truncate max-w-md mt-0.5">
                                  {item.file_name}
                                  {item.duplicate_mode
                                    ? ` (${item.duplicate_mode === 'update' ? 'Update Existing' : 'Skip Existing'})`
                                    : ''}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-[#0b1c30] text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-700">
          {toastMessage.type === 'error' ? (
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 text-xs">
            <h5 className="font-bold text-white">{toastMessage.title}</h5>
            <p className="text-slate-300 mt-0.5 leading-relaxed">{toastMessage.desc}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
