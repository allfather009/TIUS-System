'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Calendar,
  BookOpen,
  User,
  Users,
  Check,
  Building2,
  GraduationCap,
  Layers,
  AlertTriangle,
  RotateCcw,
  Info,
} from 'lucide-react';
import { UniversityUser, Timesheet } from '@/types/database';
import { formatRolesSummaryLabel, getEffectiveRoles, isHodUser } from '@/lib/utils/roles';
import { createClient } from '@/lib/supabase/client';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import {
  getUniversityWeekBounds,
  isUniversityWeekend,
  getDefaultWorkingDate,
  getActiveTIUPayrollCycle,
  getPreviousAndActiveSubmissionBounds,
} from '@/lib/utils';
import { getPayrollSettings } from '@/lib/services/payrollSettingsService';
import { DatePicker } from '@/components/ui/DatePicker';

interface ScopedCourse {
  id: string;
  course_code: string;
  course_name: string;
  stage?: string | number;
}

interface LogExtraHoursModalProps {
  isOpen: boolean;
  onClose: () => void;
  teachers?: UniversityUser[];
  hodUser?: UniversityUser;
  hodId: string;
  departmentName: string;
  departments?: string[];
  departmentObjects?: Array<{ id: string; name: string }>;
  activeDepartmentId?: string;
  initialData?: Timesheet | null;
  preselectedTeacherId?: string | null;
  onSubmit: (data: {
    teacher_id: string;
    submitted_by_id?: string;
    date: string;
    hours: number;
    course_code?: string;
    course_activity?: string;
    session_type?: string;
    notes?: string;
    hod_id: string;
    department?: string;
    department_id?: string;
    is_special_condition?: boolean;
    special_condition_reason?: string;
    resubmitTimesheetId?: string;
  }) => Promise<void>;
}

export function LogExtraHoursModal({
  isOpen,
  onClose,
  teachers = [],
  hodUser,
  hodId,
  departmentName,
  departments,
  departmentObjects,
  activeDepartmentId,
  initialData,
  preselectedTeacherId,
  onSubmit,
}: LogExtraHoursModalProps) {
  const currentHod = hodUser || teachers.find((t) => t.id === hodId || isHodUser(t));
  const targetHodId = currentHod?.id || hodId;

  // Beneficiary selection state
  // Can be 'self' (HoD ID) or any teacher ID
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(targetHodId);
  const [targetMode, setTargetMode] = useState<'self' | 'teacher'>('self');

  // Filter department teachers (excluding HoD duplicate for teacher mode)
  const deptTeachers = useMemo(() => {
    return teachers.filter((t) => t.id !== targetHodId);
  }, [teachers, targetHodId]);

  // Department scoping
  const userDepartments: string[] = useMemo(() => {
    if (departments && departments.length > 0) return departments.filter(Boolean);
    if (hodUser?.departments && hodUser.departments.length > 0) return hodUser.departments.filter(Boolean);
    if (departmentName && departmentName.includes(' • ')) {
      return departmentName.split(' • ').map((s) => s.trim()).filter(Boolean);
    }
    return departmentName ? [departmentName] : ['Pharmacy'];
  }, [departments, hodUser?.departments, departmentName]);

  const [targetDepartment, setTargetDepartment] = useState<string>(userDepartments[0] || departmentName || '');

  // Form Fields - defaults to today if Sun–Thu, or most recent Thursday if opened on Fri/Sat
  const [date, setDate] = useState<string>(() => getDefaultWorkingDate());
  const [courseCode, setCourseCode] = useState<string>('');
  const [courseName, setCourseName] = useState<string>('');
  const [stage, setStage] = useState<string>('Stage 3');

  // Active cycle metadata & two-cycle submission bounds (Previous Cycle Start -> Today)
  const [activeCycleInfo, setActiveCycleInfo] = useState<{
    startDate: string;
    endDate: string;
    label: string;
  }>(() => {
    const cycle = getActiveTIUPayrollCycle();
    return {
      startDate: cycle.startDate,
      endDate: cycle.endDate,
      label: cycle.label,
    };
  });

  const submissionBounds = useMemo(() => {
    return getPreviousAndActiveSubmissionBounds(undefined, activeCycleInfo);
  }, [activeCycleInfo]);

  const isPriorCycleDate = useMemo(() => {
    return Boolean(
      date &&
        date >= submissionBounds.minDate &&
        date < submissionBounds.activeCycle.startDate
    );
  }, [date, submissionBounds]);

  const isDateOutOfBounds = useMemo(() => {
    if (!date) return true;
    return date < submissionBounds.minDate || date > submissionBounds.maxDate;
  }, [date, submissionBounds]);

  // Fetch active cycle settings & active-cycle lock flag
  useEffect(() => {
    let isCancelled = false;
    getPayrollSettings()
      .then((settings) => {
        if (!isCancelled && settings) {
          if (settings.start_date && settings.end_date) {
            setActiveCycleInfo({
              startDate: settings.start_date,
              endDate: settings.end_date,
              label: settings.cycle_name || `${settings.start_date} – ${settings.end_date}`,
            });
          }
          setCycleLock({
            isLocked: Boolean(settings.is_locked),
            cycleLabel: settings.cycle_name || '',
          });
        }
      })
      .catch(() => {
        // Fallback already initialized via getActiveTIUPayrollCycle
      });
    return () => {
      isCancelled = true;
    };
  }, [isOpen]);

  // Formatted Active Cycle string: [Start Date] – [End Date]
  const formattedCycleRange = useMemo(() => {
    const monthNames = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    try {
      const [sY, sM, sD] = activeCycleInfo.startDate.split('-').map(Number);
      const [eY, eM, eD] = activeCycleInfo.endDate.split('-').map(Number);
      const sMonth = monthNames[sM - 1] || 'Nov';
      const eMonth = monthNames[eM - 1] || 'Nov';
      const sDay = String(sD).padStart(2, '0');
      const eDay = String(eD).padStart(2, '0');
      if (sY === eY) {
        return `${sMonth} ${sDay}, ${sY} – ${eMonth} ${eDay}, ${sY}`;
      }
      return `${sMonth} ${sDay}, ${sY} – ${eMonth} ${eDay}, ${eY}`;
    } catch {
      return `${activeCycleInfo.startDate} – ${activeCycleInfo.endDate}`;
    }
  }, [activeCycleInfo]);

  // Hour Types: Theoretical & Practical
  const [theoreticalHours, setTheoreticalHours] = useState<string>('2.0');
  const [practicalHours, setPracticalHours] = useState<string>('1.0');

  // Cycle lockout state
  const [cycleLock, setCycleLock] = useState<{ isLocked: boolean; cycleLabel: string }>({
    isLocked: false,
    cycleLabel: '',
  });

  // Extract coordinator rejection feedback if resubmitting
  const rejectionFeedback = useMemo(() => {
    if (initialData?.rejection_reason && initialData.rejection_reason.trim().length > 0) {
      return initialData.rejection_reason.trim();
    }
    if (!initialData?.notes) return null;
    const match = initialData.notes.match(/\[Rejected by (?:Dean|Coordinator|HoD):\s*([^\]]+)\]/i);
    return match ? match[1].trim() : null;
  }, [initialData]);

  // Computed Total Extra Hours
  const totalExtraHours = useMemo(() => {
    const theo = parseFloat(theoreticalHours) || 0;
    const prac = parseFloat(practicalHours) || 0;
    return Number((theo + prac).toFixed(1));
  }, [theoreticalHours, practicalHours]);

  const [activityDescription, setActivityDescription] = useState<string>('');
  const [availableCourses, setAvailableCourses] = useState<ScopedCourse[]>([]);
  const [isLoadingCourses, setIsLoadingCourses] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Dynamic Weekly Hours Tally & Cumulative Cap State
  const chosenTeacherId = targetMode === 'self' ? targetHodId : selectedTeacherId;
  const selectedTeacherObj = targetMode === 'self' ? currentHod : teachers.find((t) => t.id === chosenTeacherId);
  const teacherWeeklyCap = selectedTeacherObj?.max_weekly_hours != null ? Number(selectedTeacherObj.max_weekly_hours) : 8.0;

  const [currentWeekLogged, setCurrentWeekLogged] = useState<number>(0);
  const [isLoadingWeekHours, setIsLoadingWeekHours] = useState<boolean>(false);
  const [requestSpecialException, setRequestSpecialException] = useState<boolean>(false);
  const [specialConditionReason, setSpecialConditionReason] = useState<string>('');

  // Sunday-to-Saturday Academic Week bounds and weekend check
  const weekBounds = useMemo(() => getUniversityWeekBounds(date), [date]);
  const isWeekend = useMemo(() => isUniversityWeekend(date), [date]);

  const newHours = totalExtraHours;
  const projectedTotal = Number((currentWeekLogged + Number(newHours || 0)).toFixed(1));
  const exceedsCap = projectedTotal > teacherWeeklyCap;

  const maxScale = Math.max(teacherWeeklyCap * 1.25, projectedTotal, 1);
  const currentPercent = Math.min(100, (currentWeekLogged / maxScale) * 100);
  const newPercent = Math.min(100 - currentPercent, (newHours / maxScale) * 100);
  const capPercent = Math.min(100, (teacherWeeklyCap / maxScale) * 100);

  // Live Weekly Calculation: Fetch existing logged hours for selected teacher & Sunday-Saturday week
  useEffect(() => {
    if (!chosenTeacherId || !date) return;
    let isCancelled = false;
    setIsLoadingWeekHours(true);

    async function fetchWeeklyHours() {
      try {
        const { startDate, endDate } = getUniversityWeekBounds(date);
        const supabase = createClient();
        const { data: existingWeekRecords, error } = await supabase
          .from('timesheets')
          .select('hours, status')
          .eq('teacher_id', chosenTeacherId)
          .gte('date', startDate)
          .lte('date', endDate)
          .not('status', 'in', '("REJECTED","REJECTED_BY_DEAN","EXPIRED")');

        if (!isCancelled && !error && existingWeekRecords) {
          const logged = existingWeekRecords.reduce(
            (sum, item) => sum + Number(item.hours || 0),
            0
          );
          setCurrentWeekLogged(logged);
        }
      } catch (err) {
        console.error('[SubmitModal] Error loading weekly tally:', err);
      } finally {
        if (!isCancelled) setIsLoadingWeekHours(false);
      }
    }

    fetchWeeklyHours();
    return () => {
      isCancelled = true;
    };
  }, [chosenTeacherId, date]);

  // Active-cycle lock is resolved via getPayrollSettings() above so prior-cycle dates
  // are allowed when the current active payroll cycle is open.

  // Sync initialData (Revise & Resubmit) or defaults on modal open
  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        // Pre-populate with rejected claim's data
        setDate(initialData.date || getDefaultWorkingDate());
        if (initialData.teacher_id === targetHodId) {
          setSelectedTeacherId(targetHodId);
          setTargetMode('self');
        } else {
          setSelectedTeacherId(initialData.teacher_id);
          setTargetMode('teacher');
        }

        if (initialData.department && userDepartments.includes(initialData.department)) {
          setTargetDepartment(initialData.department);
        } else if (userDepartments.length > 0) {
          setTargetDepartment(userDepartments[0]);
        }

        setCourseCode(initialData.course_code || '');
        setCourseName((initialData as any).course_name || (initialData as any).subject || '');

        // Parse hours
        const rawHours = Number(initialData.hours) || 0;
        const sessionStr = initialData.session_type || '';
        const theoMatch = sessionStr.match(/Theoretical\s*\((\d+(?:\.\d+)?)\s*h\)/i);
        const pracMatch = sessionStr.match(/Practical\s*\((\d+(?:\.\d+)?)\s*h\)/i);

        if (theoMatch || pracMatch) {
          setTheoreticalHours(theoMatch ? theoMatch[1] : '0');
          setPracticalHours(pracMatch ? pracMatch[1] : '0');
        } else if (sessionStr.toLowerCase().includes('practical') || sessionStr.toLowerCase().includes('lab')) {
          setTheoreticalHours('0');
          setPracticalHours(String(rawHours));
        } else {
          setTheoreticalHours(String(rawHours));
          setPracticalHours('0');
        }

        // Clean notes of rejection tags
        const cleanedNotes = (initialData.notes || '')
          .replace(/\[Rejected by (?:Dean|Coordinator|HoD):[^\]]*\]/gi, '')
          .trim();
        setActivityDescription(cleanedNotes);

        setRequestSpecialException(Boolean(initialData.is_special_condition));
        setSpecialConditionReason(initialData.special_condition_reason || '');
      } else {
        // Fresh submission defaults
        setDate(getDefaultWorkingDate());
        if (departmentName && userDepartments.includes(departmentName)) {
          setTargetDepartment(departmentName);
        } else if (userDepartments.length > 0) {
          setTargetDepartment(userDepartments[0]);
        }
        if (preselectedTeacherId && preselectedTeacherId !== targetHodId) {
          setSelectedTeacherId(preselectedTeacherId);
          setTargetMode('teacher');
        } else {
          setSelectedTeacherId(targetHodId);
          setTargetMode('self');
        }
        setCourseCode('');
        setCourseName('');
        setActivityDescription('');
        setTheoreticalHours('2.0');
        setPracticalHours('1.0');
        setRequestSpecialException(false);
        setSpecialConditionReason('');
      }
    }
  }, [isOpen, initialData, preselectedTeacherId, departmentName, userDepartments, targetHodId]);

  // Reset exception fields whenever teacher changes
  useEffect(() => {
    setRequestSpecialException(false);
    setSpecialConditionReason('');
  }, [chosenTeacherId]);

  const activeDept = targetDepartment || userDepartments[0] || departmentName;

  // Cascade Courses: Fetch courses for active department
  useEffect(() => {
    if (!activeDept) {
      setAvailableCourses([]);
      return;
    }

    let isCancelled = false;
    setIsLoadingCourses(true);

    async function fetchScopedCourses() {
      try {
        const supabase = createClient();
        const normalizedDepts = Array.from(
          new Set([
            activeDept,
            activeDept.replace(/\s*\(ELT\)/i, '').trim(),
            activeDept.replace(/Faculty of /i, '').trim(),
          ].filter(Boolean))
        );

        const { data, error } = await supabase
          .from('courses')
          .select('id, course_code, course_name, department, code, name')
          .in('department', normalizedDepts)
          .order('code', { ascending: true });

        if (error || !data || data.length === 0) {
          // Fallback via departments table -> stages -> courses
          const { data: deptRow } = await supabase
            .from('departments')
            .select('id')
            .or(normalizedDepts.map((d) => `name.ilike.%${d}%`).join(','))
            .maybeSingle();

          if (deptRow?.id) {
            const { data: stages } = await supabase
              .from('stages')
              .select('id')
              .eq('department_id', deptRow.id);

            const stageIds = (stages || []).map((s: any) => s.id);
            if (stageIds.length > 0) {
              const { data: stageCourses } = await supabase
                .from('courses')
                .select('id, course_code, course_name, code, name')
                .in('stage_id', stageIds)
                .order('code', { ascending: true });

              if (!isCancelled && stageCourses && stageCourses.length > 0) {
                const formatted: ScopedCourse[] = stageCourses.map((c: any) => ({
                  id: c.id,
                  course_code: c.course_code || c.code || '',
                  course_name: c.course_name || c.name || '',
                }));
                setAvailableCourses(formatted);
                return;
              }
            }
          }
          if (!isCancelled) setAvailableCourses([]);
        } else if (!isCancelled && data) {
          const formatted: ScopedCourse[] = data.map((c: any) => ({
            id: c.id,
            course_code: c.course_code || c.code || '',
            course_name: c.course_name || c.name || '',
          }));
          setAvailableCourses(formatted);
        }
      } catch (err) {
        console.error('[SubmitModal] Error loading courses:', err);
        if (!isCancelled) setAvailableCourses([]);
      } finally {
        if (!isCancelled) setIsLoadingCourses(false);
      }
    }

    fetchScopedCourses();
    return () => {
      isCancelled = true;
    };
  }, [activeDept]);

  // Options for Dropdowns
  const departmentOptions: CustomSelectOption[] = useMemo(() => {
    return userDepartments.map((dept) => ({
      value: dept,
      label: dept,
      badge: 'Assigned HoD Scope',
    }));
  }, [userDepartments]);

  // Prominent first option: Myself (Head of Department), followed by department faculty
  const facultyOptions: CustomSelectOption[] = useMemo(() => {
    const list: CustomSelectOption[] = [
      {
        value: targetHodId,
        label: `★ Myself (${currentHod?.name || 'Head of Department'}) — HoD Self Request`,
        badge: 'HoD (Self)',
        description: currentHod?.email || 'Drafting for own teaching hours',
      },
    ];

    deptTeachers.forEach((t) => {
      const roles = getEffectiveRoles(t);
      let badge = t.employment_type === 'FULL_TIME' ? 'Full-Time' : 'Part-Time';
      if (roles.includes('DEAN') && roles.includes('HOD')) badge = 'Dean & HoD';
      else if (roles.includes('COORDINATOR')) badge = 'Coordinator';
      else if (roles.includes('DEAN')) badge = 'Dean';
      else if (roles.includes('VICE_DEAN')) badge = 'Vice Dean';
      else if (roles.includes('HOD')) badge = 'HoD';

      list.push({
        value: t.id,
        label: `${t.name} — ${t.academic_title || formatRolesSummaryLabel(t) || 'Lecturer'}`,
        badge,
        description: t.email || undefined,
      });
    });

    return list;
  }, [targetHodId, currentHod, deptTeachers]);

  const courseOptions: CustomSelectOption[] = useMemo(() => {
    return availableCourses.map((c) => ({
      value: c.course_code,
      label: `${c.course_code} - ${c.course_name}`,
      badge: c.course_code,
    }));
  }, [availableCourses]);

  const stageOptions: CustomSelectOption[] = [
    { value: 'Stage 1', label: 'Stage 1 (First Year)' },
    { value: 'Stage 2', label: 'Stage 2 (Second Year)' },
    { value: 'Stage 3', label: 'Stage 3 (Third Year)' },
    { value: 'Stage 4', label: 'Stage 4 (Fourth Year)' },
    { value: 'Stage 5', label: 'Stage 5 (Fifth Year / Graduation)' },
    { value: 'Postgraduate', label: 'Postgraduate / Master’s' },
  ];

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const chosenTeacherId = targetMode === 'self' ? targetHodId : selectedTeacherId;
    if (!chosenTeacherId) {
      alert('Please select a faculty member or choose Myself.');
      return;
    }

    if (totalExtraHours <= 0) {
      alert('Total extra hours must be greater than 0.');
      return;
    }

    if (cycleLock.isLocked) {
      alert('Payroll Cycle Locked: Finance has frozen submissions for this billing window while disbursals are finalized.');
      return;
    }

    if (isDateOutOfBounds) {
      alert(
        `Date Completed must be between ${submissionBounds.minDate} (start of previous cycle) and ${submissionBounds.maxDate} (today).`
      );
      return;
    }

    if (isWeekend) {
      alert('Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).');
      return;
    }

    if (!courseCode.trim()) {
      alert('Please select or specify a Course Code.');
      return;
    }

    const matchedCourse = availableCourses.find((c) => c.course_code === courseCode);
    const finalCourseName = courseName.trim() || matchedCourse?.course_name || 'Instructional Course';
    const theoVal = parseFloat(theoreticalHours) || 0;
    const pracVal = parseFloat(practicalHours) || 0;

    const sessionTypeString =
      theoVal > 0 && pracVal > 0
        ? `Theoretical (${theoVal}h) + Practical (${pracVal}h)`
        : theoVal > 0
        ? `Theoretical Session (${theoVal}h)`
        : `Practical / Lab Session (${pracVal}h)`;

    // Clean official Course Activity without redundant Cycle string suffix
    const cleanCourseActivity = `${courseCode.trim().toUpperCase()}: ${finalCourseName} (${stage})`;
    // Notes strictly contains the HoD's optional activity description
    const optionalNotes = activityDescription.trim();

    setIsSubmitting(true);
    try {
      const matchedDeptId =
        departmentObjects?.find((d) => d.name === activeDept)?.id ||
        teachers.find((t) => t.department?.name === activeDept)?.department?.id ||
        (activeDepartmentId && activeDepartmentId !== 'ALL' ? activeDepartmentId : undefined);

      await onSubmit({
        teacher_id: chosenTeacherId,
        submitted_by_id: targetHodId,
        hod_id: targetHodId,
        date,
        hours: totalExtraHours,
        course_code: courseCode.trim().toUpperCase(),
        course_activity: cleanCourseActivity,
        session_type: sessionTypeString,
        notes: optionalNotes,
        department: activeDept,
        department_id: matchedDeptId,
        is_special_condition: exceedsCap && requestSpecialException,
        special_condition_reason:
          exceedsCap && requestSpecialException ? specialConditionReason.trim() : undefined,
        resubmitTimesheetId: initialData?.id,
      });

      // Reset fields
      setActivityDescription('');
      setCourseCode('');
      setCourseName('');
      setTheoreticalHours('2.0');
      setPracticalHours('1.0');
      setRequestSpecialException(false);
      setSpecialConditionReason('');
      onClose();
    } catch (err) {
      console.error('Error submitting extra hours request:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="font-headline text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2 leading-tight">
              {initialData ? (
                <>
                  <RotateCcw className="w-4 h-4 text-amber-600" />
                  <span>Revise &amp; Resubmit Extra Hours Request</span>
                </>
              ) : (
                <span>Submit Extra Hours Request</span>
              )}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
              {initialData
                ? 'Update rejected claim details and return for institutional review'
                : 'Draft faculty teaching hours for Dean & Coordinator approval'}
            </p>
          </div>

          <button
            type="button"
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
            {/* Read-Only Active Cycle Status Banner */}
            <div className="p-3 bg-[#700c2f]/5 border border-[#700c2f]/20 rounded-xl flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-[#700c2f]/10 flex items-center justify-center shrink-0">
                  <Calendar className="w-3.5 h-3.5 text-[#700c2f]" />
                </div>
                <div className="truncate">
                  <span className="text-slate-600 font-medium">Submitting for Active Payroll Cycle: </span>
                  <span className="font-bold text-[#700c2f]">{formattedCycleRange}</span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#700c2f]/10 text-[#700c2f] shrink-0 uppercase tracking-wider">
                <span className="w-1.5 h-1.5 rounded-full bg-[#700c2f] animate-pulse" />
                Active Cycle
              </span>
            </div>

            {/* Previous Rejection Feedback Banner */}
            {initialData && rejectionFeedback && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-900 text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-amber-950">
                    {initialData.rejected_by_role === 'DEAN' ? 'Dean' : 'Coordinator'} Rejection Feedback:
                  </p>
                  <p className="mt-0.5 text-amber-800 leading-relaxed font-medium">{rejectionFeedback}</p>
                </div>
              </div>
            )}

            {/* Locked Cycle Alert Banner */}
            {cycleLock.isLocked && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-800 text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-rose-900">Payroll Cycle Locked</p>
                  <p className="mt-0.5 text-rose-700 leading-relaxed">
                    Payroll Cycle Locked: Finance has frozen submissions for this billing window while disbursals are finalized.
                  </p>
                </div>
              </div>
            )}
          {/* Multi-Department Switcher if HoD oversees multiple departments */}
          {userDepartments.length > 1 && (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 text-xs">
              <label className="font-semibold text-amber-950 flex items-center gap-1.5 shrink-0">
                <Building2 className="w-3.5 h-3.5 text-amber-700" />
                <span>Department Scope:</span>
              </label>
              <div className="flex-1 max-w-xs">
                <CustomSelect
                  value={targetDepartment}
                  onChange={(val) => {
                    setTargetDepartment(val);
                    setCourseCode('');
                  }}
                  options={departmentOptions}
                  placeholder="Select Department..."
                  triggerClassName="!border-amber-300 !rounded-lg !min-h-[36px] !h-9 bg-white text-xs"
                />
              </div>
            </div>
          )}

          {/* 1. Faculty Beneficiary Section */}
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-slate-500" />
                  <span>Faculty Beneficiary</span>
                  <span className="text-red-500">*</span>
                </label>
                {targetMode === 'self' && (
                  <span className="text-xs text-slate-500">
                    Submitting as <strong className="text-slate-800 font-medium">{currentHod?.name || 'Head of Department'}</strong> (Head of Department)
                  </span>
                )}
              </div>

              {/* Clean Segmented Toggle */}
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('self');
                    setSelectedTeacherId(targetHodId);
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                    targetMode === 'self'
                      ? 'bg-white text-[#700c2f] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <User className="w-3 h-3" />
                  <span>Myself (HoD)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('teacher');
                    if (deptTeachers.length > 0 && selectedTeacherId === targetHodId) {
                      setSelectedTeacherId(deptTeachers[0].id);
                    }
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                    targetMode === 'teacher'
                      ? 'bg-white text-[#700c2f] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  <span>Department Member</span>
                </button>
              </div>
            </div>

            {/* Department Member Dropdown (Only when Department Member is selected) */}
            {targetMode === 'teacher' && (
              <div className="pt-0.5">
                <CustomSelect
                  value={selectedTeacherId}
                  onChange={setSelectedTeacherId}
                  options={facultyOptions}
                  placeholder="Select Department Member..."
                  searchPlaceholder="Search faculty by name..."
                  searchable={facultyOptions.length > 4}
                  triggerClassName="!border-slate-300 !rounded-lg !min-h-[40px] !h-10 bg-white hover:border-slate-400 text-xs"
                />
              </div>
            )}
          </div>

          {/* 2. Flatten Course, Stage & Date Fields */}
          <div className="space-y-3.5">
            {/* Course Code & Title */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                  <span>Course Code &amp; Title</span>
                  <span className="text-red-500">*</span>
                </div>
                {isLoadingCourses && (
                  <span className="text-[10px] text-slate-400 font-medium animate-pulse">
                    Loading...
                  </span>
                )}
              </label>
              <CustomSelect
                value={courseCode}
                onChange={(selected) => {
                  setCourseCode(selected);
                  const match = availableCourses.find((c) => c.course_code === selected);
                  if (match) {
                    setCourseName(match.course_name);
                  }
                }}
                options={courseOptions}
                disabled={isLoadingCourses}
                placeholder={isLoadingCourses ? 'Loading Courses...' : availableCourses.length === 0 ? 'Enter Course Code' : 'Select Registered Course'}
                searchPlaceholder="Search course code or title..."
                searchable={availableCourses.length > 4}
                triggerClassName="!border-slate-300 !rounded-lg !min-h-[40px] !h-10 bg-white hover:border-slate-400 text-xs"
              />
            </div>

            {/* 2-Column Row for Stage / Year & Date Completed */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Stage / Year */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-slate-500" />
                  <span>Stage / Year</span>
                  <span className="text-red-500">*</span>
                </label>
                <CustomSelect
                  value={stage}
                  onChange={setStage}
                  options={stageOptions}
                  placeholder="Select Stage..."
                  triggerClassName="!border-slate-300 !rounded-lg !min-h-[40px] !h-10 bg-white hover:border-slate-400 text-xs"
                />
              </div>

              {/* Date Completed with Modern DatePicker Popover */}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    <span>Date Completed</span>
                    <span className="text-red-500">*</span>
                  </div>
                  {isWeekend && (
                    <span className="text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded uppercase tracking-wide">
                      Weekend Selected
                    </span>
                  )}
                </label>
                <DatePicker
                  value={date}
                  onChange={setDate}
                  minDate={submissionBounds.minDate}
                  maxDate={submissionBounds.maxDate}
                  isWeekend={isWeekend}
                  align="right"
                />
              </div>
            </div>

            {/* Prior-Cycle Teaching Date Inline Info Banner */}
            {isPriorCycleDate && (
              <div className="p-3 rounded-xl bg-blue-50/90 border border-blue-200 flex items-start gap-2.5 text-xs text-blue-900">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  Prior-cycle class date: weekly cap is checked against that class&apos;s week, and payout will be included in the current active cycle ({submissionBounds.activeCycle.rangeLabel}) upon approval.
                </p>
              </div>
            )}

            {isDateOutOfBounds && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  Extra hours can only be logged between {submissionBounds.minDate} (start of previous cycle) and {submissionBounds.maxDate} (today).
                </p>
              </div>
            )}
          </div>

          {/* Weekend Restriction Error Banner */}
          {isWeekend && (
            <div className="bg-red-50 border border-red-300 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-red-800 animate-in fade-in duration-150 shadow-xs">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-bold block text-red-900 text-xs mb-0.5">Official University Weekend Restriction</span>
                Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).
              </div>
            </div>
          )}

          {/* 3. Consolidated Single Unified Hours & Weekly Tally Section */}
          <div className="space-y-2.5">
            {/* Row 1: Theoretical Hours input (left) and Practical / Lab Hours input (right) */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                  <span>Theoretical Hours</span>
                  <span className="text-[10px] text-slate-400 font-normal">Lecture</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="16"
                    value={theoreticalHours}
                    onChange={(e) => setTheoreticalHours(e.target.value)}
                    placeholder="0.0"
                    className="w-full h-10 px-3 pr-10 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#700c2f] focus:border-[#700c2f] font-mono transition-all"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                    hrs
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                  <span>Practical / Lab Hours</span>
                  <span className="text-[10px] text-slate-400 font-normal">Lab / Clinical</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="16"
                    value={practicalHours}
                    onChange={(e) => setPracticalHours(e.target.value)}
                    placeholder="0.0"
                    className="w-full h-10 px-3 pr-10 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#700c2f] focus:border-[#700c2f] font-mono transition-all"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                    hrs
                  </span>
                </div>
              </div>
            </div>

            {/* Row 2: Compact Summary Strip & Sleek 6px Progress Bar */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/90 space-y-2">
              <div className="flex items-center justify-between text-xs flex-wrap gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600 font-medium">Total this request:</span>
                  <span className="font-bold text-slate-900 font-mono text-sm">
                    {newHours.toFixed(1)} hrs
                  </span>
                </div>

                <div className="text-right text-xs">
                  <div className="text-[10px] text-slate-500 font-mono font-medium mb-0.5">
                    {weekBounds.label} (Sun – Sat)
                  </div>
                  <span className="text-slate-600">Weekly Total: </span>
                  <span className="font-mono text-slate-700">
                    (Current: {currentWeekLogged.toFixed(1)}h + New: {newHours.toFixed(1)}h) ={' '}
                  </span>
                  <span className={`font-mono font-bold ${exceedsCap ? 'text-amber-800' : 'text-slate-900'}`}>
                    {projectedTotal.toFixed(1)}h
                  </span>
                  <span className="font-mono text-slate-500"> / {teacherWeeklyCap.toFixed(1)}h cap</span>
                </div>
              </div>

              {/* 6px two-tone progress bar with vertical cap line */}
              <div className="relative w-full h-1.5 bg-slate-200 rounded-full">
                <div className="w-full h-full rounded-full overflow-hidden flex">
                  {/* Blue/slate segment = existing logged hours */}
                  <div
                    className="h-full bg-slate-600 transition-all duration-300"
                    style={{ width: `${currentPercent}%` }}
                    title={`Currently logged: ${currentWeekLogged.toFixed(1)}h`}
                  />
                  {/* Amber segment = new request hours */}
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${newPercent}%` }}
                    title={`This request: ${newHours.toFixed(1)}h`}
                  />
                </div>
                {/* Subdued vertical indicator marker showing the cap line */}
                {capPercent <= 100 && (
                  <div
                    className="absolute -top-1 -bottom-1 w-[2px] bg-slate-700/80 rounded-full z-10 pointer-events-none"
                    style={{ left: `${capPercent}%` }}
                    title={`Authorized Cap: ${teacherWeeklyCap.toFixed(1)}h`}
                  />
                )}
              </div>
            </div>
          </div>

          {/* 4. Contextual Over-Cap Warning & Justification */}
          {exceedsCap ? (
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3.5 space-y-3 animate-in fade-in duration-150">
              <div className="text-amber-800 font-semibold text-xs flex items-center gap-1.5">
                <span>⚠️</span>
                <span>Exceeds Authorized Weekly Cap</span>
              </div>
              <p className="text-xs text-amber-900 leading-relaxed">
                This request brings the week's total to <strong className="font-mono">{projectedTotal.toFixed(1)} hrs</strong>, exceeding the <strong className="font-mono">{teacherWeeklyCap.toFixed(1)} hrs</strong> institutional limit by <strong className="font-mono">{(projectedTotal - teacherWeeklyCap).toFixed(1)} hrs</strong>.
              </p>
              <label className="flex items-start gap-2.5 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={requestSpecialException}
                  onChange={(e) => setRequestSpecialException(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded border-amber-300 text-[#700c2f] focus:ring-[#700c2f]/30 cursor-pointer"
                />
                <span className="text-xs font-medium text-amber-950">
                  Request Special Condition Exception (Coordinator Review Required)
                </span>
              </label>

              {requestSpecialException && (
                <div className="space-y-1.5 pt-1 animate-in fade-in duration-150">
                  <label className="text-xs font-semibold text-amber-950 flex items-center justify-between">
                    <span>Justification Reason <span className="text-red-600">*</span></span>
                    <span className="text-[10px] text-amber-700">Required</span>
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={specialConditionReason}
                    onChange={(e) => setSpecialConditionReason(e.target.value)}
                    placeholder="Provide justification for Dean/Coordinator authorization..."
                    className="w-full p-2.5 rounded-lg bg-white border border-amber-300 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#700c2f] focus:border-[#700c2f] transition-all resize-none font-medium"
                  />
                  {specialConditionReason.trim().length === 0 && (
                    <p className="text-[10px] text-red-600 font-semibold">
                      * Please provide a justification reason to enable submission.
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* If not over-cap: Simple, optional single-line "Session Activity Notes (Optional)" input */
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                <span>Session Activity Notes</span>
                <span className="text-[10px] text-slate-400 font-normal">Optional</span>
              </label>
              <input
                type="text"
                value={activityDescription}
                onChange={(e) => setActivityDescription(e.target.value)}
                placeholder="e.g., Extended practical laboratory supervision for Stage 3 midterm preparation"
                className="w-full h-10 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#700c2f] focus:border-[#700c2f] transition-all"
              />
            </div>
          )}

          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                isSubmitting ||
                isWeekend ||
                isDateOutOfBounds ||
                cycleLock.isLocked ||
                newHours <= 0 ||
                !courseCode ||
                (exceedsCap && (!requestSpecialException || specialConditionReason.trim().length === 0))
              }
              className="bg-[#700c2f] hover:bg-[#580924] text-white font-bold px-5 py-2 rounded-xl shadow-sm text-xs transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : initialData ? (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>Resubmit Revised Claim</span>
                </>
              ) : exceedsCap && requestSpecialException ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Submit Special Exception Request</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Submit Extra Hours Request</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
