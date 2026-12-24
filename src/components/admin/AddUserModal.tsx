'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Department, UniversityUser, UserRole, EmploymentType, AcademicRate, SystemSettings } from '@/types/database';
import { X, Check } from 'lucide-react';
import { getAcademicRates, resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { CustomSelect, CustomSelectGroup, CustomSelectOption } from '@/components/ui/CustomSelect';

interface AddUserModalProps {
  departments: Department[];
  isOpen: boolean;
  onClose: () => void;
  onAddUser: (data: Omit<UniversityUser, 'id' | 'department'>) => Promise<void>;
}

export function AddUserModal({
  departments,
  isOpen,
  onClose,
  onAddUser,
}: AddUserModalProps) {
  const [name, setName] = useState('');
  const [staffId, setStaffId] = useState('');
  const [email, setEmail] = useState('');
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const [role, setRole] = useState<UserRole>('TEACHER');
  const [academicTitle, setAcademicTitle] = useState('Lecturer');
  const [employmentType, setEmploymentType] = useState<EmploymentType>('FULL_TIME');
  const [rates, setRates] = useState<AcademicRate[]>([]);
  const [saving, setSaving] = useState(false);
  const [sysSettings, setSysSettings] = useState<SystemSettings | null>(null);

  useEffect(() => {
    if (departments.length > 0 && !departmentId) {
      setDepartmentId(departments[0].id);
    }
  }, [departments, departmentId]);

  useEffect(() => {
    async function loadData() {
      try {
        const [fetchedRates, settings] = await Promise.all([
          getAcademicRates(),
          getSystemSettings(),
        ]);
        if (fetchedRates && fetchedRates.length > 0) {
          setRates(fetchedRates);
          const activeRates = fetchedRates.filter((r) => r.is_active !== false);
          if (!academicTitle && activeRates.length > 0) {
            setAcademicTitle(activeRates[0].title);
          }
        }
        setSysSettings(settings);
      } catch (err) {
        console.error('Error fetching data in AddUserModal:', err);
      }
    }
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  const formatCanonicalIqdAsDisplay = (iqd: number) => {
    const baseCurrency = sysSettings?.base_currency || 'IQD';
    const iqdPerUsd = getIqdPerUsd(sysSettings?.exchange_rate);
    if (baseCurrency === 'USD') {
      const usd = iqdPerUsd > 0 ? roundUsd(iqd / iqdPerUsd) : 0;
      return `$${usd.toFixed(2)}`;
    }
    return `${Math.round(iqd).toLocaleString('en-US')} IQD`;
  };

  const fmtRate = (val: AcademicRate) => {
    const iqd = resolveCanonicalHourlyRateIqd(
      { academic_title: val.title },
      [val],
      sysSettings?.exchange_rate
    );
    return formatCanonicalIqdAsDisplay(iqd);
  };

  const matchedActiveRate = useMemo(() => {
    const clean = (academicTitle || '').trim().toLowerCase();
    if (!clean) return null;
    return (
      rates.find(
        (r) => r.is_active !== false && r.title.trim().toLowerCase() === clean
      ) || null
    );
  }, [academicTitle, rates]);

  const selectedTitleRateIqd = useMemo(() => {
    if (!matchedActiveRate) return null;
    return resolveCanonicalHourlyRateIqd(
      { academic_title: matchedActiveRate.title },
      rates,
      sysSettings?.exchange_rate
    );
  }, [matchedActiveRate, rates, sysSettings?.exchange_rate]);

  const departmentGroups: CustomSelectGroup[] = useMemo(() => {
    const groupsMap: Record<string, CustomSelectOption[]> = {};
    departments.forEach((d) => {
      const faculty = d.faculty || 'Other Departments';
      if (!groupsMap[faculty]) groupsMap[faculty] = [];
      groupsMap[faculty].push({
        value: d.id,
        label: d.name,
        badge: d.code || undefined,
      });
    });
    return Object.entries(groupsMap).map(([faculty, options]) => ({
      group: faculty,
      options,
    }));
  }, [departments]);

  const roleOptions: CustomSelectOption[] = [
    { value: 'TEACHER', label: 'Teacher (Lecturer / Lab)', description: 'Self-Service Overtime Logging' },
    { value: 'DEAN', label: 'Dean', description: 'Faculty Level Leadership (Teacher Flow)' },
    { value: 'VICE_DEAN', label: 'Vice Dean', description: 'Faculty Level Vice Leadership (Teacher Flow)' },
    { value: 'HOD', label: 'Head of Dept (HoD)', description: 'Departmental Approval Lead' },
    { value: 'COORDINATOR', label: 'Academic Coordinator', description: 'Cross-Faculty Audits & Quotas' },
    { value: 'IT_ADMIN', label: 'IT Support Admin', description: 'Sub-Admin & Technical Support' },
    { value: 'ACCOUNTANT', label: 'Finance / Accountant', description: 'Payroll & Cash Disbursal' },
  ];

  const academicTitleOptions: CustomSelectOption[] = useMemo(() => {
    return rates
      .filter((r) => r.is_active !== false)
      .map((r) => ({
        value: r.title,
        label: `${r.title} — ${fmtRate(r)}/hr`,
        badge: fmtRate(r),
      }));
  }, [rates, sysSettings]);

  const employmentTypeOptions: CustomSelectOption[] = [
    { value: 'FULL_TIME', label: 'Full Time' },
    { value: 'PART_TIME', label: 'Part Time' },
  ];

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email) return;

    setSaving(true);
    try {
      const iqdPerUsd = getIqdPerUsd(sysSettings?.exchange_rate);
      const calculatedRate =
        selectedTitleRateIqd !== null && iqdPerUsd > 0
          ? Number((selectedTitleRateIqd / iqdPerUsd).toFixed(6))
          : 0;

      await onAddUser({
        name,
        email: email.trim().toLowerCase(),
        staff_id: staffId || `TIU-${Math.floor(1000 + Math.random() * 9000)}`,
        department_id: departmentId,
        role,
        academic_title: academicTitle,
        employment_type: employmentType,
        hourly_rate: calculatedRate,
        is_active: true,
      });
      onClose();
      // Reset form
      setName('');
      setStaffId('');
      setEmail('');
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-lg max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="space-y-0.5">
            <h2 className="font-headline text-base sm:text-lg font-bold text-[#0b1c30] leading-tight">
              Add New University Faculty / Staff
            </h2>
            <p className="text-[11px] text-slate-500 leading-tight">
              Create an account and assign institutional roles and permissions.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container with Scrollable Body & Pinned Footer */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* 2. Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Full Name &amp; Title *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Dr. Zana Ahmed"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Staff ID *</label>
              <input
                type="text"
                required
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                placeholder="TIU-5101"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700">
              Institutional Email (@tiu.edu.iq) *
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="username@tiu.edu.iq"
              className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Department *</label>
              <CustomSelect
                value={departmentId}
                onChange={setDepartmentId}
                options={departmentGroups}
                placeholder="Select Department..."
                searchPlaceholder="Search departments..."
                triggerClassName="h-10"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Assigned Role *</label>
              <CustomSelect
                value={role}
                onChange={(val) => setRole(val as UserRole)}
                options={roleOptions}
                placeholder="Select Role..."
                searchable={false}
                triggerClassName="h-10"
                placement="top"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {['TEACHER', 'DEAN', 'VICE_DEAN'].includes(role) ? (
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>Academic Title *</span>
                  {selectedTitleRateIqd !== null ? (
                    <span className="text-[10px] text-amber-700 font-semibold font-mono tabular-nums">
                      {formatCanonicalIqdAsDisplay(selectedTitleRateIqd)} / hr
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400 font-semibold">
                      Rate Not Set
                    </span>
                  )}
                </label>
                <CustomSelect
                  value={academicTitle}
                  onChange={setAcademicTitle}
                  options={academicTitleOptions}
                  placeholder="Select Title..."
                  variant="amber"
                  triggerClassName="h-10"
                  placement="top"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Academic / Staff Title</label>
                <input
                  type="text"
                  value={academicTitle}
                  onChange={(e) => setAcademicTitle(e.target.value)}
                  placeholder="e.g. Associate Professor"
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Employment Type</label>
              <CustomSelect
                value={employmentType}
                onChange={(val) => setEmploymentType(val as EmploymentType)}
                options={employmentTypeOptions}
                placeholder="Select Employment Type..."
                searchable={false}
                triggerClassName="h-10"
                placement="top"
              />
            </div>
          </div>

          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-semibold shadow-sm hover:shadow transition-all cursor-pointer disabled:opacity-70 flex items-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Save &amp; Dispatch Credentials</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
