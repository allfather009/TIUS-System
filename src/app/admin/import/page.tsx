'use client';

import React, { useState, useRef } from 'react';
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
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';

export type ImportType = 'faculty' | 'courses';

export interface DryRunRow {
  id: string;
  rowIndex: number;
  status: 'VALID' | 'WARNING' | 'ERROR';
  message: string;
  data: Record<string, any>;
}

export default function BatchImportPage() {
  const { user, role, isSuperAdmin, hasPermission } = useSession();
  const activeRole = role || 'TEACHER';

  // Import Mode: Faculty vs Courses
  const [importType, setImportType] = useState<ImportType>('faculty');

  // File & Upload State
  const [dragActive, setDragActive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dryRunRows, setDryRunRows] = useState<DryRunRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [successCount, setSuccessCount] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Toast notification
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string; type?: 'success' | 'error' } | null>(null);

  const showToast = (title: string, desc: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ title, desc, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Download Sample CSV Template
  const handleDownloadTemplate = (type: ImportType) => {
    let csvContent = '';
    let filename = '';

    if (type === 'faculty') {
      csvContent =
        'name,email,role,department,academic_title,max_weekly_hours,employment_type,staff_id\n' +
        'Dr. Aram Mohammed,aram.mohammed@tiu.edu.iq,TEACHER,Computer Engineering & IT,Assistant Professor,8.0,FULL_TIME,TIU-4501\n' +
        'Dr. Rozhgar Qadir,rozhgar.qadir@tiu.edu.iq,TEACHER,Faculty of Dentistry,Senior Clinical Lecturer,6.0,PART_TIME,TIU-3320\n' +
        'Dr. Bnar Rostam,bnar.rostam@tiu.edu.iq,HOD,Civil Engineering,Associate Professor,10.0,FULL_TIME,TIU-1205\n' +
        'Sazan Anwar,sazan.anwar@tiu.edu.iq,ACCOUNTANT,University Finance & Treasury,Senior Accountant,8.0,FULL_TIME,TIU-0955\n' +
        'Dr. Rebar Farhad,rebar.farhad@tiu.edu.iq,TEACHER,Pharmacy,Lecturer,8.0,FULL_TIME,TIU-5521';
      filename = 'tius_faculty_roster_template.csv';
    } else {
      csvContent =
        'course_code,course_name,department,stage,credits\n' +
        'CS301,Algorithms & Data Structures,Computer Engineering & IT,Stage 3,4.0\n' +
        'DENT206,Dental Anatomy & Morphology,Faculty of Dentistry,Stage 2,3.0\n' +
        'CIV402,Structural Reinforced Concrete Design,Civil Engineering,Stage 4,4.0\n' +
        'PHAR102,General Human Physiology,Pharmacy,Stage 1,3.0\n' +
        'MATH101,Calculus & Linear Algebra,Computer Engineering & IT,Stage 1,3.0';
      filename = 'tius_academic_courses_template.csv';
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Process File Upload
  const processFile = (uploadedFile: File) => {
    setFile(uploadedFile);
    setSuccessCount(null);
    setDryRunRows([]);

    const fileName = uploadedFile.name.toLowerCase();

    if (fileName.endsWith('.csv')) {
      Papa.parse(uploadedFile, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          runDryRunValidation(results.data as Record<string, unknown>[], importType);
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
          const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
          if (json.length < 2) {
            showToast('File Error', 'Excel sheet is empty or has no data rows.', 'error');
            return;
          }
          const headers = (json[0] as unknown[]).map((h) => String(h || '').trim());
          const rows = (json.slice(1) as unknown[][]).map((row) => {
            const obj: Record<string, string> = {};
            headers.forEach((h, idx) => {
              obj[h] = row[idx] !== undefined ? String(row[idx]).trim() : '';
            });
            return obj;
          });
          runDryRunValidation(rows, importType);
        } catch (err: unknown) {
          showToast('Excel Parsing Error', err instanceof Error ? err.message : String(err), 'error');
        }
      };
      reader.readAsArrayBuffer(uploadedFile);
    } else {
      showToast('Unsupported Format', 'Please upload a .csv or .xlsx spreadsheet file.', 'error');
    }
  };

  // Helper value extractor with aliases
  const getRowVal = (row: Record<string, unknown>, aliases: string[]): string => {
    for (const alias of aliases) {
      if (row[alias] !== undefined && row[alias] !== null) {
        const str = String(row[alias]).trim();
        if (str) return str;
      }
    }
    const keys = Object.keys(row);
    for (const alias of aliases) {
      const matchedKey = keys.find((k) => k.trim().toLowerCase() === alias.toLowerCase());
      if (matchedKey && row[matchedKey] !== undefined && row[matchedKey] !== null) {
        const str = String(row[matchedKey]).trim();
        if (str) return str;
      }
    }
    return '';
  };

  // Client-Side Dry-Run Validation Engine
  const runDryRunValidation = (data: Record<string, unknown>[], type: ImportType) => {
    const validated: DryRunRow[] = [];

    data.forEach((row, idx) => {
      const rowIndex = idx + 1;

      if (type === 'faculty') {
        const name = getRowVal(row, ['name', 'Display name', 'Display Name', 'Full Name', 'Name']);
        const email = getRowVal(row, ['email', 'User principal name', 'User Principal Name', 'Email', 'Institutional Email']);
        const department = getRowVal(row, ['department', 'department_name', 'Department', 'Department Name']);
        const academicTitle = getRowVal(row, ['academic_title', 'Job title', 'Job Title', 'Academic Title', 'Title']) || 'Lecturer';
        const role = getRowVal(row, ['role', 'Role']) || 'TEACHER';
        const maxWeeklyHoursRaw = getRowVal(row, ['max_weekly_hours', 'Max Weekly Hours', 'Cap', 'weekly_cap']);
        const employmentType = getRowVal(row, ['employment_type', 'Employee Type', 'Employment Type']) || 'FULL_TIME';
        const staffId = getRowVal(row, ['staff_id', 'Employee ID', 'StaffID', 'Staff ID']);

        // Check if row is completely blank
        if (!name && !email && !department) return;

        let status: 'VALID' | 'WARNING' | 'ERROR' = 'VALID';
        let message = 'Valid row ready for database sync';

        if (!name) {
          status = 'ERROR';
          message = 'Missing faculty name';
        } else if (!email || !email.includes('@')) {
          status = 'ERROR';
          message = 'Missing or invalid institutional email';
        } else if (!department) {
          status = 'WARNING';
          message = 'Missing department affiliation (will default to General Academic)';
        } else if (maxWeeklyHoursRaw && isNaN(parseFloat(maxWeeklyHoursRaw))) {
          status = 'WARNING';
          message = 'Invalid weekly hours cap (will default to 8.0 hrs)';
        }

        const maxWeeklyHours = parseFloat(maxWeeklyHoursRaw) || 8.0;

        validated.push({
          id: `row-faculty-${rowIndex}`,
          rowIndex,
          status,
          message,
          data: {
            name,
            email,
            department,
            academic_title: academicTitle,
            role: role.toUpperCase(),
            max_weekly_hours: maxWeeklyHours,
            employment_type: employmentType.toUpperCase().includes('PART') ? 'PART_TIME' : 'FULL_TIME',
            staff_id: staffId,
          },
        });
      } else {
        // Academic Courses Validation
        const courseCode = getRowVal(row, ['course_code', 'code', 'Course Code', 'Code']);
        const courseName = getRowVal(row, ['course_name', 'name', 'Course Name', 'Name', 'Title']);
        const department = getRowVal(row, ['department', 'Department', 'department_name', 'Dept']);
        const stage = getRowVal(row, ['stage', 'Stage', 'Year', 'level']) || 'Stage 1';
        const creditsRaw = getRowVal(row, ['credits', 'Credits', 'Credit Hours']);

        if (!courseCode && !courseName && !department) return;

        let status: 'VALID' | 'WARNING' | 'ERROR' = 'VALID';
        let message = 'Valid course ready for catalog registration';

        if (!courseCode) {
          status = 'ERROR';
          message = 'Missing course code (e.g., CS301)';
        } else if (!courseName) {
          status = 'ERROR';
          message = 'Missing course title';
        } else if (!department) {
          status = 'WARNING';
          message = 'Missing department (will assign to General Academic)';
        } else if (!stage.toLowerCase().includes('stage') && isNaN(parseInt(stage, 10))) {
          status = 'WARNING';
          message = 'Unrecognized stage level (will default to Stage 1)';
        }

        const credits = parseFloat(creditsRaw) || 3.0;

        validated.push({
          id: `row-course-${rowIndex}`,
          rowIndex,
          status,
          message,
          data: {
            course_code: courseCode.toUpperCase(),
            code: courseCode.toUpperCase(),
            course_name: courseName,
            name: courseName,
            department,
            stage,
            credits,
          },
        });
      }
    });

    setDryRunRows(validated);
  };

  // Drag and Drop handlers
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

  // Commit Valid Rows to Database
  const validRows = dryRunRows.filter((r) => r.status === 'VALID' || r.status === 'WARNING');
  const errorRows = dryRunRows.filter((r) => r.status === 'ERROR');

  const handleCommitImport = async () => {
    if (validRows.length === 0) {
      showToast('No Valid Rows', 'There are no valid rows to commit to the database.', 'error');
      return;
    }

    setImporting(true);
    try {
      const res = await fetch('/api/admin/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: importType,
          rows: validRows.map((r) => r.data),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to commit batch import.');
      }

      setSuccessCount(json.importedCount || validRows.length);
      showToast(
        'Batch Import Executed',
        `Successfully committed ${json.importedCount || validRows.length} ${
          importType === 'courses' ? 'academic courses' : 'faculty members'
        } to the institutional database.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Batch Import] Commit error:', msg);
      showToast('Import Failed', msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleReset = () => {
    setFile(null);
    setDryRunRows([]);
    setSuccessCount(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const isAuthorized =
    isSuperAdmin ||
    activeRole === 'SUPER_ADMIN' ||
    hasPermission?.('can_batch_import') ||
    user?.custom_permissions?.['can_batch_import'] === true ||
    user?.custom_permissions?.['can_import_data'] === true;

  if (role && !isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeRole === 'COORDINATOR' ? 'Academic Coordinator' : activeRole}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Access Denied
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed max-w-lg mx-auto">
                You do not have administrative authorization to execute batch database imports.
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
          breadcrumbPage="Smart Batch Import"
          activeViewLabel="Super Admin"
        />

        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Title Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                  Smart Batch Database Import
                </h1>
                <p className="text-xs sm:text-sm text-slate-500">
                  Bulk import faculty records and academic courses with client-side dry-run validation and audit logging.
                </p>
              </div>

              {/* Mode Selector Tabs */}
              <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-200/80 border border-slate-300/60 shadow-2xs self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    setImportType('faculty');
                    handleReset();
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    importType === 'faculty'
                      ? 'bg-white text-[#540225] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Faculty Roster</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportType('courses');
                    handleReset();
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    importType === 'courses'
                      ? 'bg-white text-[#540225] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>Academic Courses</span>
                </button>
              </div>
            </div>

            {/* Template Download Card */}
            <div className="bg-white rounded-3xl shadow-sm border border-slate-200/80 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 border border-blue-200">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-xs sm:text-sm">
                    {importType === 'faculty' ? 'Faculty Roster CSV Template' : 'Academic Courses CSV Template'}
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {importType === 'faculty'
                      ? 'Includes columns for Name, Email, Department, Academic Title, Cap, Role, Employment Type'
                      : 'Includes columns for Course Code, Course Name, Department, Stage, Credits'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadTemplate('faculty')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-2xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>Faculty Template</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadTemplate('courses')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-2xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>Courses Template</span>
                </button>
              </div>
            </div>

            {/* Upload & Dropzone Area */}
            <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden p-6 space-y-6">
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                onClick={() => !file && fileInputRef.current?.click()}
                className={`
                  border-2 border-dashed rounded-3xl p-8 text-center transition-all relative overflow-hidden
                  ${
                    dragActive
                      ? 'border-[#540225] bg-pink-50/40 scale-[0.99]'
                      : file
                      ? 'border-emerald-300 bg-emerald-50/20'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer'
                  }
                `}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      processFile(e.target.files[0]);
                    }
                  }}
                />

                {successCount !== null ? (
                  <div className="flex flex-col items-center justify-center py-4 animate-in zoom-in duration-200">
                    <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-3 shadow-inner">
                      <CheckCircle2 className="w-8 h-8" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-800">Batch Import Successfully Executed</h3>
                    <p className="text-xs text-slate-500 mt-1 mb-5">
                      Successfully inserted/updated {successCount} {importType === 'courses' ? 'courses' : 'faculty members'} in the database.
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReset();
                      }}
                      className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
                    >
                      Upload Another File
                    </button>
                  </div>
                ) : file ? (
                  <div className="flex flex-col items-center justify-center py-2">
                    <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center mb-3 shadow-2xs border border-indigo-100">
                      <FileSpreadsheet className="w-7 h-7" />
                    </div>
                    <h3 className="text-base font-bold text-slate-800 mb-1">{file.name}</h3>
                    <p className="text-xs text-slate-500 font-mono mb-5">
                      {(file.size / 1024).toFixed(1)} KB • {dryRunRows.length} total rows parsed
                    </p>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReset();
                        }}
                        disabled={importing}
                        className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Cancel / Reset
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCommitImport();
                        }}
                        disabled={importing || validRows.length === 0}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {importing ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span>Committing to Database...</span>
                          </>
                        ) : (
                          <>
                            <UploadCloud className="w-4 h-4" />
                            <span>Commit {validRows.length} Valid Rows to Database</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-6">
                    <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3 transition-transform group-hover:scale-105">
                      <UploadCloud className="w-7 h-7" />
                    </div>
                    <h3 className="text-base font-bold text-slate-700 mb-1">
                      Drag &amp; drop {importType === 'faculty' ? 'Faculty Roster' : 'Academic Courses'} CSV/Excel
                    </h3>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto">
                      or click to browse from your device. The system will perform an instant client-side dry-run validation.
                    </p>
                  </div>
                )}
              </div>

              {/* Dry-Run Validation Summary & Table */}
              {dryRunRows.length > 0 && successCount === null && (
                <div className="space-y-4">
                  {/* Summary Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800 text-xs sm:text-sm">Dry-Run Validation Results</span>
                      <span className="text-xs text-slate-500 font-mono">({dryRunRows.length} total rows)</span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        {dryRunRows.filter((r) => r.status === 'VALID').length} Valid
                      </span>

                      {dryRunRows.filter((r) => r.status === 'WARNING').length > 0 && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-800 font-bold text-xs border border-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                          {dryRunRows.filter((r) => r.status === 'WARNING').length} Warnings
                        </span>
                      )}

                      {errorRows.length > 0 && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-rose-800 font-bold text-xs border border-rose-200">
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                          {errorRows.length} Invalid / Errors
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Dry Run Preview Table */}
                  <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                    <div className="overflow-x-auto max-h-[480px]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-[#eff4ff]/60 border-b border-slate-200 sticky top-0 z-10 text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                          <tr>
                            <th className="py-3 px-4 w-12 text-center">Row</th>
                            <th className="py-3 px-4">Validation Status</th>
                            {importType === 'faculty' ? (
                              <>
                                <th className="py-3 px-4">Faculty Name</th>
                                <th className="py-3 px-4">Email</th>
                                <th className="py-3 px-4">Department</th>
                                <th className="py-3 px-4">Academic Title</th>
                                <th className="py-3 px-4">Weekly Cap</th>
                                <th className="py-3 px-4">Role</th>
                              </>
                            ) : (
                              <>
                                <th className="py-3 px-4">Course Code</th>
                                <th className="py-3 px-4">Course Name</th>
                                <th className="py-3 px-4">Department</th>
                                <th className="py-3 px-4">Stage</th>
                                <th className="py-3 px-4">Credits</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {dryRunRows.map((row) => {
                            const isValid = row.status === 'VALID';
                            const isWarning = row.status === 'WARNING';
                            const isError = row.status === 'ERROR';

                            return (
                              <tr
                                key={row.id}
                                className={`transition-colors ${
                                  isValid
                                    ? 'bg-emerald-50/20 hover:bg-emerald-50/40 text-slate-800'
                                    : isWarning
                                    ? 'bg-amber-50/30 hover:bg-amber-50/50 text-slate-900'
                                    : 'bg-rose-50/30 hover:bg-rose-50/50 text-rose-950'
                                }`}
                              >
                                <td className="py-3 px-4 text-center font-mono text-[11px] text-slate-400">
                                  #{row.rowIndex}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                      isValid
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : isWarning
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-rose-50 text-rose-800 border-rose-200'
                                    }`}
                                  >
                                    {isValid ? (
                                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                    ) : isWarning ? (
                                      <AlertTriangle className="w-3 h-3 text-amber-600" />
                                    ) : (
                                      <AlertCircle className="w-3 h-3 text-rose-600" />
                                    )}
                                    <span>{row.message}</span>
                                  </span>
                                </td>

                                {importType === 'faculty' ? (
                                  <>
                                    <td className="py-3 px-4 font-bold text-[#0b1c30]">
                                      {row.data.name || <span className="text-rose-500 italic">Missing</span>}
                                    </td>
                                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                                      {row.data.email || <span className="text-rose-500 italic">Missing</span>}
                                    </td>
                                    <td className="py-3 px-4 text-slate-700">
                                      {row.data.department || <span className="text-amber-600 italic">General Academic</span>}
                                    </td>
                                    <td className="py-3 px-4 text-slate-600">
                                      {row.data.academic_title}
                                    </td>
                                    <td className="py-3 px-4 font-mono text-slate-600">
                                      {row.data.max_weekly_hours} hrs
                                    </td>
                                    <td className="py-3 px-4">
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                        {row.data.role}
                                      </span>
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td className="py-3 px-4 font-mono font-bold text-blue-700">
                                      {row.data.course_code || <span className="text-rose-500 italic">Missing</span>}
                                    </td>
                                    <td className="py-3 px-4 font-bold text-[#0b1c30]">
                                      {row.data.course_name || <span className="text-rose-500 italic">Missing</span>}
                                    </td>
                                    <td className="py-3 px-4 text-slate-700">
                                      {row.data.department || <span className="text-amber-600 italic">General Academic</span>}
                                    </td>
                                    <td className="py-3 px-4 text-slate-600">
                                      {row.data.stage}
                                    </td>
                                    <td className="py-3 px-4 font-mono text-slate-600">
                                      {row.data.credits} cr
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
          </div>
        </main>
      </div>

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-[#0b1c30] text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-700 animate-in slide-in-from-bottom duration-200">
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
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
