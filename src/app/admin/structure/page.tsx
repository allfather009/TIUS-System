'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import { createClient } from '@/lib/supabase/client';
import {
  getHierarchyData,
  createFaculty,
  createDepartment,
  createStage,
  createCourse,
  deleteFaculty,
  deleteDepartment,
  deleteStage,
  deleteCourse,
  updateFaculty,
  updateDepartment,
  updateDepartmentFaculty,
  updateStage,
  updateCourse,
  assignFacultyDean,
} from '@/lib/services/hierarchyService';
import { getUsers, updateUserRole } from '@/lib/services/userService';
import { Faculty, Department, Stage, Course, UniversityUser, UserRole } from '@/types/database';
import {
  isDeanUser,
  isHodUser,
  resolveCanonicalPrimaryRole,
  formatRolesSummaryLabel,
} from '@/lib/utils/roles';
import {
  Folder,
  FolderOpen,
  Layers,
  Plus,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  ChevronsDownUp,
  Building2,
  GraduationCap,
  ShieldAlert,
  Trash2,
  Edit2,
  AlertCircle,
  UserCheck,
  UserMinus,
  ShieldCheck,
  X,
  AlertTriangle,
  Search,
} from 'lucide-react';

interface FilteredStageNode {
  stage: Stage;
  courses: Course[];
  hasDirectCourseMatch: boolean;
}

interface FilteredDepartmentNode {
  dept: Department;
  hods: UniversityUser[];
  stages: FilteredStageNode[];
  hasMatchingDescendant: boolean;
}

interface FilteredFacultyNode {
  faculty: Faculty;
  dean: UniversityUser | null;
  departments: FilteredDepartmentNode[];
  hasMatchingDescendant: boolean;
}

export default function AcademicStructurePage() {
  const { user, role, isSuperAdmin, hasPermission, hasRole, activeViewLabel } = useSession();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const activeRole = role || 'TEACHER';
  const sessionChecked = Boolean(user || role) || mounted;

  const isSuper = isSuperAdmin || activeRole === 'SUPER_ADMIN' || user?.role === 'SUPER_ADMIN' || (hasRole?.('SUPER_ADMIN') ?? false);
  const isItAdmin = activeRole === 'IT_ADMIN' || user?.role === 'IT_ADMIN' || (hasRole?.('IT_ADMIN') ?? false);
  const isCoordinator = activeRole === 'COORDINATOR' || user?.role === 'COORDINATOR' || (hasRole?.('COORDINATOR') ?? false);

  const isGlobalAdminOrCoordinator = isSuper || isItAdmin || isCoordinator;
  const canViewAllDepartments = isSuper || (hasPermission?.('can_view_all_departments') ?? false);
  const canViewGlobalTree = isGlobalAdminOrCoordinator || canViewAllDepartments;
  const isHod = !canViewGlobalTree && (isHodUser(user) || activeRole === 'HOD');
  const isAuthorized = isSuper || (hasPermission?.('can_manage_structure') ?? false);

  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [users, setUsers] = useState<UniversityUser[]>([]);
  const [userAssignedDeptIds, setUserAssignedDeptIds] = useState<string[]>([]);

  const [loading, setLoading] = useState(true);

  // All top-level faculties start collapsed by default so every faculty is visible above the fold
  const [expandedFaculties, setExpandedFaculties] = useState<Record<string, boolean>>({});
  const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>({});
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({});

  // Live Hierarchy Search
  const [searchQuery, setSearchQuery] = useState('');

  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  // Modals
  const [addingTo, setAddingTo] = useState<{
    type: 'faculty' | 'department' | 'stage' | 'course';
    parentId?: string;
    parentName?: string;
  } | null>(null);
  const [editingItem, setEditingItem] = useState<{
    type: 'faculty' | 'department' | 'stage' | 'course';
    id: string;
    item: any;
  } | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean;
    type: 'faculty' | 'department' | 'stage' | 'course' | null;
    id: string;
    name: string;
    error: string | null;
    deleting: boolean;
  }>({ isOpen: false, type: null, id: '', name: '', error: null, deleting: false });

  // Assign HoD Modal
  const [assigningHodDept, setAssigningHodDept] = useState<Department | null>(null);
  const [selectedHodUserId, setSelectedHodUserId] = useState<string>('');
  const [isSavingHod, setIsSavingHod] = useState(false);

  // Assign Faculty Dean Modal
  const [assigningDeanFaculty, setAssigningDeanFaculty] = useState<Faculty | null>(null);
  const [selectedDeanUserId, setSelectedDeanUserId] = useState<string>('');
  const [isSavingDean, setIsSavingDean] = useState(false);

  // Department Jurisdiction Modal
  const [jurisdictionDept, setJurisdictionDept] = useState<Department | null>(null);
  const [selectedJurisdictionFacultyId, setSelectedJurisdictionFacultyId] = useState<string>('');
  const [officialFacultyLabelInput, setOfficialFacultyLabelInput] = useState<string>('');
  const [isSavingJurisdiction, setIsSavingJurisdiction] = useState(false);

  const [formData, setFormData] = useState({ name: '', code: '', level: 1, credits: 3 });

  const showToast = useCallback((title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  // Extract all department identifiers assigned to the HoD
  const userDeptJurisdictions = useMemo(() => {
    const list: string[] = [];
    if (!user) return list;

    const pushItem = (val: any) => {
      if (!val) return;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed) list.push(trimmed);
      } else if (typeof val === 'object') {
        if (val.id) list.push(String(val.id).trim());
        if (val.name) list.push(String(val.name).trim());
      }
    };

    if (Array.isArray((user as any).department)) {
      (user as any).department.forEach(pushItem);
    } else if (typeof (user as any).department === 'string') {
      pushItem((user as any).department);
    } else if ((user as any).department && typeof (user as any).department === 'object') {
      pushItem((user as any).department);
    }

    if (Array.isArray(user.departments)) user.departments.forEach(pushItem);
    if (Array.isArray(user.department_ids)) user.department_ids.forEach(pushItem);
    if (Array.isArray(user.managed_department_ids)) user.managed_department_ids.forEach(pushItem);
    if (user.department_id) pushItem(user.department_id);
    if (user.departmentName) pushItem(user.departmentName);

    return Array.from(new Set(list.filter(Boolean).map((s) => s.toLowerCase())));
  }, [user]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [data, usersData] = await Promise.all([getHierarchyData(), getUsers()]);

      setFaculties(data.faculties);
      setDepartments(data.departments);
      setStages(data.stages);
      setCourses(data.courses);
      setUsers(usersData || []);

      const assignedDeptIdsSet = new Set<string>();

      if (user) {
        if (user.department_id) assignedDeptIdsSet.add(user.department_id);
        if (Array.isArray(user.managed_department_ids)) {
          user.managed_department_ids.forEach((id) => {
            if (id) assignedDeptIdsSet.add(id);
          });
        }
        if (Array.isArray(user.department_ids)) {
          user.department_ids.forEach((id) => {
            if (id) assignedDeptIdsSet.add(id);
          });
        }
        if (typeof (user as any).department === 'string') {
          assignedDeptIdsSet.add((user as any).department);
        } else if (
          (user as any).department &&
          typeof (user as any).department === 'object' &&
          (user as any).department.id
        ) {
          assignedDeptIdsSet.add((user as any).department.id);
        }
      }

      if (user?.id) {
        data.departments.forEach((dept) => {
          if (dept.hod_id === user.id) assignedDeptIdsSet.add(dept.id);
        });

        try {
          const supabase = createClient();
          const { data: deptHeads, error: dhError } = await supabase
            .from('department_heads')
            .select('department_id')
            .eq('user_id', user.id);

          if (!dhError && deptHeads && Array.isArray(deptHeads)) {
            deptHeads.forEach((dh: { department_id: string }) => {
              if (dh.department_id) assignedDeptIdsSet.add(dh.department_id);
            });
          }
        } catch (e) {
          console.warn('[Academic Structure] Failed to query department_heads table:', e);
        }
      }

      if (user?.id && usersData && usersData.length > 0) {
        const dbUser = usersData.find(
          (u) =>
            u.id === user.id ||
            (u.email && user.email && u.email.toLowerCase() === user.email.toLowerCase())
        );
        if (dbUser) {
          if (dbUser.department_id) assignedDeptIdsSet.add(dbUser.department_id);
          if (Array.isArray(dbUser.managed_department_ids)) {
            dbUser.managed_department_ids.forEach((id) => {
              if (id) assignedDeptIdsSet.add(id);
            });
          }
          if (Array.isArray(dbUser.department_ids)) {
            dbUser.department_ids.forEach((id) => {
              if (id) assignedDeptIdsSet.add(id);
            });
          }
          if (Array.isArray(dbUser.departments)) {
            dbUser.departments.forEach((deptName) => {
              const matchedDept = data.departments.find(
                (d) => d.name.toLowerCase() === deptName.toLowerCase()
              );
              if (matchedDept) assignedDeptIdsSet.add(matchedDept.id);
            });
          }
        }
      }

      if (user) {
        const namesToMatch = [
          ...(Array.isArray(user.departments) ? user.departments : []),
          user.departmentName,
          typeof (user as any).department === 'string' ? (user as any).department : null,
          (user as any).department?.name || null,
        ].filter(Boolean);

        namesToMatch.forEach((name) => {
          const matchedDept = data.departments.find(
            (d) =>
              d.name.toLowerCase() === String(name).toLowerCase() ||
              (d.code && d.code.toLowerCase() === String(name).toLowerCase())
          );
          if (matchedDept) assignedDeptIdsSet.add(matchedDept.id);
        });
      }

      setUserAssignedDeptIds(Array.from(assignedDeptIdsSet));
    } catch (e) {
      console.error('[Academic Structure] Error loading data:', e);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!isAuthorized) return;
    loadData();
  }, [isAuthorized, loadData, activeRole, isSuperAdmin, userDeptJurisdictions]);

  // Pre-indexed O(N) lookup maps (zero N+1 queries, multi-faculty Dean safe)
  const usersById = useMemo(() => {
    const map = new Map<string, UniversityUser>();
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [users]);

  const deanByFacultyId = useMemo(() => {
    const map = new Map<string, UniversityUser>();
    faculties.forEach((fac) => {
      // 1. Prefer direct dean_user_id on faculties table (supports multi-faculty Deans accurately)
      if (fac.dean_user_id) {
        const fromUsers = usersById.get(fac.dean_user_id);
        if (fromUsers) {
          map.set(fac.id, fromUsers);
          return;
        }
        if (fac.dean) {
          map.set(fac.id, fac.dean);
          return;
        }
      }
      // 2. Fallback to joined fac.dean
      if (fac.dean) {
        map.set(fac.id, fac.dean);
        return;
      }
      // 3. Fallback to user with managed_faculty_id === fac.id
      const fromManaged = users.find((u) => isDeanUser(u) && u.managed_faculty_id === fac.id);
      if (fromManaged) {
        map.set(fac.id, fromManaged);
      }
    });
    return map;
  }, [faculties, users, usersById]);

  const hodsByDeptId = useMemo(() => {
    const map = new Map<string, UniversityUser[]>();
    departments.forEach((d) => map.set(d.id, []));

    users.forEach((u) => {
      if (!isHodUser(u)) return;
      const managedIds =
        Array.isArray(u.managed_department_ids) && u.managed_department_ids.length > 0
          ? u.managed_department_ids
          : u.department_id
          ? [u.department_id]
          : [];
      managedIds.forEach((dId) => {
        const list = map.get(dId);
        if (list && !list.some((existing) => existing.id === u.id)) {
          list.push(u);
        }
      });
    });

    // Also reflect direct departments.hod_id if not already in managed_department_ids
    departments.forEach((d) => {
      if (d.hod_id) {
        const hodUser = usersById.get(d.hod_id);
        const list = map.get(d.id);
        if (hodUser && list && !list.some((existing) => existing.id === hodUser.id)) {
          list.push(hodUser);
        }
      }
    });

    return map;
  }, [departments, users, usersById]);

  const stagesByDeptId = useMemo(() => {
    const map = new Map<string, Stage[]>();
    stages.forEach((s) => {
      const list = map.get(s.department_id) || [];
      list.push(s);
      map.set(s.department_id, list);
    });
    map.forEach((list) => list.sort((a, b) => (a.level || 0) - (b.level || 0)));
    return map;
  }, [stages]);

  const coursesByStageId = useMemo(() => {
    const map = new Map<string, Course[]>();
    courses.forEach((c) => {
      const list = map.get(c.stage_id) || [];
      list.push(c);
      map.set(c.stage_id, list);
    });
    map.forEach((list) =>
      list.sort((a, b) =>
        (a.code || a.name || '').localeCompare(b.code || b.name || '', undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      )
    );
    return map;
  }, [courses]);

  // Group faculties with child departments
  const allFaculties: Faculty[] = useMemo(() => {
    return faculties.map((faculty) => ({
      ...faculty,
      departments: departments.filter((d) => d.faculty_id === faculty.id),
    }));
  }, [faculties, departments]);

  // Filter faculties by RBAC scope
  const visibleFaculties = useMemo(() => {
    if (canViewGlobalTree) {
      return allFaculties;
    }

    return allFaculties
      .map((faculty) => {
        const isDeanOfFaculty =
          Boolean(user?.id) &&
          (faculty.dean_user_id === user?.id || user?.managed_faculty_id === faculty.id) &&
          isDeanUser(user);
        if (isDeanOfFaculty) return faculty;

        const hodDepartments = faculty.departments?.filter(
          (dept) =>
            userAssignedDeptIds.includes(dept.id) ||
            dept.hod_id === user?.id ||
            (Array.isArray(user?.departments) && user.departments.includes(dept.name)) ||
            userDeptJurisdictions.includes((dept.id || '').toLowerCase()) ||
            userDeptJurisdictions.includes((dept.name || '').toLowerCase())
        );
        return { ...faculty, departments: hodDepartments };
      })
      .filter((faculty) => faculty.departments && faculty.departments.length > 0);
  }, [canViewGlobalTree, allFaculties, userAssignedDeptIds, user, userDeptJurisdictions]);

  const visibleDepartments = useMemo(
    () => visibleFaculties.flatMap((f) => f.departments || []),
    [visibleFaculties]
  );

  const unassignedDepartments = useMemo(
    () => departments.filter((d) => !d.faculty_id),
    [departments]
  );

  // Live Hierarchy Search tree filter (matches faculties, codes, Deans, departments, HoDs, stages, & courses)
  const trimmedSearch = searchQuery.trim().toLowerCase();
  const isSearchActive = trimmedSearch.length > 0;

  const filteredTree: FilteredFacultyNode[] = useMemo(() => {
    const q = trimmedSearch;

    return visibleFaculties
      .map((faculty): FilteredFacultyNode | null => {
        const dean = deanByFacultyId.get(faculty.id) || null;
        const facDepts = faculty.departments || [];

        const facultyMatchesDirect =
          !q ||
          faculty.name.toLowerCase().includes(q) ||
          (faculty.code || '').toLowerCase().includes(q) ||
          (dean?.name || '').toLowerCase().includes(q) ||
          (dean?.email || '').toLowerCase().includes(q);

        const matchedDeptNodes: FilteredDepartmentNode[] = [];
        let facHasDescendantMatch = false;

        for (const dept of facDepts) {
          const hods = hodsByDeptId.get(dept.id) || [];
          const deptStages = stagesByDeptId.get(dept.id) || [];

          const deptMatchesDirect =
            !q ||
            dept.name.toLowerCase().includes(q) ||
            (dept.code || '').toLowerCase().includes(q) ||
            hods.some(
              (h) =>
                h.name.toLowerCase().includes(q) || (h.email || '').toLowerCase().includes(q)
            );

          const matchedStageNodes: FilteredStageNode[] = [];
          let deptHasDescendantMatch = false;

          for (const stage of deptStages) {
            const stageCourses = coursesByStageId.get(stage.id) || [];
            const stageMatchesDirect = !q || stage.name.toLowerCase().includes(q);
            const matchingCourses = q
              ? stageCourses.filter(
                  (c) =>
                    (c.code || '').toLowerCase().includes(q) ||
                    (c.name || '').toLowerCase().includes(q)
                )
              : stageCourses;

            const hasDirectCourseMatch = Boolean(q && matchingCourses.length > 0);

            if (!q || facultyMatchesDirect || deptMatchesDirect || stageMatchesDirect || hasDirectCourseMatch) {
              if (hasDirectCourseMatch || (q && stageMatchesDirect)) {
                deptHasDescendantMatch = true;
              }
              matchedStageNodes.push({
                stage,
                courses:
                  !q || facultyMatchesDirect || deptMatchesDirect || stageMatchesDirect
                    ? stageCourses
                    : matchingCourses,
                hasDirectCourseMatch,
              });
            }
          }

          if (!q || facultyMatchesDirect || deptMatchesDirect || deptHasDescendantMatch) {
            if (q && (deptMatchesDirect || deptHasDescendantMatch)) {
              facHasDescendantMatch = true;
            }
            matchedDeptNodes.push({
              dept,
              hods,
              stages: matchedStageNodes,
              hasMatchingDescendant: deptHasDescendantMatch,
            });
          }
        }

        if (!q || facultyMatchesDirect || facHasDescendantMatch) {
          return {
            faculty,
            dean,
            departments: matchedDeptNodes,
            hasMatchingDescendant: facHasDescendantMatch,
          };
        }

        return null;
      })
      .filter((node): node is FilteredFacultyNode => node !== null);
  }, [visibleFaculties, trimmedSearch, deanByFacultyId, hodsByDeptId, stagesByDeptId, coursesByStageId]);

  // Expand All / Collapse All state & handler
  const areAllExpanded = useMemo(() => {
    if (filteredTree.length === 0) return false;
    return filteredTree.every((facNode) => {
      if (!expandedFaculties[facNode.faculty.id]) return false;
      return facNode.departments.every((deptNode) => {
        if (deptNode.stages.length > 0 && !expandedDepts[deptNode.dept.id]) return false;
        return deptNode.stages.every(
          (stageNode) =>
            stageNode.courses.length === 0 || Boolean(expandedStages[stageNode.stage.id])
        );
      });
    });
  }, [filteredTree, expandedFaculties, expandedDepts, expandedStages]);

  const handleToggleExpandAll = () => {
    if (areAllExpanded) {
      setExpandedFaculties({});
      setExpandedDepts({});
      setExpandedStages({});
    } else {
      const nextFacs: Record<string, boolean> = {};
      const nextDepts: Record<string, boolean> = {};
      const nextStages: Record<string, boolean> = {};
      filteredTree.forEach((facNode) => {
        nextFacs[facNode.faculty.id] = true;
        facNode.departments.forEach((deptNode) => {
          nextDepts[deptNode.dept.id] = true;
          deptNode.stages.forEach((stageNode) => {
            nextStages[stageNode.stage.id] = true;
          });
        });
      });
      setExpandedFaculties(nextFacs);
      setExpandedDepts(nextDepts);
      setExpandedStages(nextStages);
    }
  };

  const getDepartmentHods = (deptId: string): UniversityUser[] => hodsByDeptId.get(deptId) || [];

  const handleOpenJurisdictionModal = (dept: Department) => {
    setJurisdictionDept(dept);
    setSelectedJurisdictionFacultyId(dept.faculty_id || faculties[0]?.id || '');
    setOfficialFacultyLabelInput(dept.official_faculty_label || '');
  };

  const handleSaveJurisdiction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jurisdictionDept || !selectedJurisdictionFacultyId) return;
    setIsSavingJurisdiction(true);
    try {
      await updateDepartmentFaculty(
        jurisdictionDept.id,
        selectedJurisdictionFacultyId,
        officialFacultyLabelInput.trim() || undefined
      );
      showToast(
        'Jurisdiction Updated',
        `${jurisdictionDept.name} is now governed by the selected faculty.`
      );
      setJurisdictionDept(null);
      await loadData();
    } catch (err: any) {
      console.error('[Academic Structure] Error updating jurisdiction:', err);
      alert('Error updating jurisdiction: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSavingJurisdiction(false);
    }
  };

  const handleOpenAssignDean = (faculty: Faculty) => {
    setAssigningDeanFaculty(faculty);
    const dean = deanByFacultyId.get(faculty.id);
    setSelectedDeanUserId(dean?.id || faculty.dean_user_id || '');
  };

  const handleSaveDeanAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningDeanFaculty) return;
    setIsSavingDean(true);
    try {
      await assignFacultyDean(assigningDeanFaculty.id, selectedDeanUserId || null);
      const chosenUser = users.find((u) => u.id === selectedDeanUserId);
      showToast(
        'Faculty Dean Updated',
        selectedDeanUserId
          ? `${chosenUser?.name || 'Selected faculty'} is now assigned as Dean of ${assigningDeanFaculty.name}${
              chosenUser && isHodUser(chosenUser) ? ' (Dual Dean + HoD role preserved)' : ''
            }.`
          : `Dean unassigned from ${assigningDeanFaculty.name}.`
      );
      setAssigningDeanFaculty(null);
      await loadData();
    } catch (err: any) {
      console.error('[Academic Structure] Error assigning Dean:', err);
      alert('Error assigning Faculty Dean: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSavingDean(false);
    }
  };

  const handleOpenAssignHod = (dept: Department) => {
    setAssigningHodDept(dept);
    const existingHods = getDepartmentHods(dept.id);
    setSelectedHodUserId(existingHods.length > 0 ? existingHods[0].id : '');
  };

  const toggleFaculty = (id: string) =>
    setExpandedFaculties((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleDept = (id: string) =>
    setExpandedDepts((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleStage = (id: string) =>
    setExpandedStages((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingTo) return;

    if (!isGlobalAdminOrCoordinator && (addingTo.type === 'faculty' || addingTo.type === 'department')) {
      alert('Only Administrators and Coordinators can create faculties or departments.');
      return;
    }

    try {
      if (addingTo.type === 'faculty') {
        const newFac = await createFaculty(formData.name, formData.code);
        setFaculties((prev) => [...prev, newFac]);
        showToast('Success', 'Faculty created successfully');
      } else if (addingTo.type === 'department' && addingTo.parentId) {
        const newDept = await createDepartment(formData.name, addingTo.parentId, formData.code);
        setDepartments((prev) => [...prev, newDept]);
        setExpandedFaculties((prev) => ({ ...prev, [addingTo.parentId!]: true }));
        showToast('Success', 'Department created successfully');
      } else if (addingTo.type === 'stage' && addingTo.parentId) {
        const newStage = await createStage(formData.name, formData.level, addingTo.parentId);
        setStages((prev) => [...prev, newStage]);
        setExpandedDepts((prev) => ({ ...prev, [addingTo.parentId!]: true }));
        showToast('Success', 'Stage created successfully');
      } else if (addingTo.type === 'course' && addingTo.parentId) {
        const newCourse = await createCourse(
          formData.name,
          formData.code,
          addingTo.parentId,
          formData.credits
        );
        setCourses((prev) => [...prev, newCourse]);
        setExpandedStages((prev) => ({ ...prev, [addingTo.parentId!]: true }));
        showToast('Success', 'Course created successfully');
      }
      setAddingTo(null);
      setFormData({ name: '', code: '', level: 1, credits: 3 });
    } catch (err: any) {
      console.error(err);
      alert('Error saving data: ' + err.message);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;

    if (!isGlobalAdminOrCoordinator && (editingItem.type === 'faculty' || editingItem.type === 'department')) {
      alert('Only Administrators and Coordinators can edit faculties or departments.');
      return;
    }

    try {
      if (editingItem.type === 'faculty') {
        const updated = await updateFaculty(editingItem.id, formData.name, formData.code);
        setFaculties((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      } else if (editingItem.type === 'department') {
        const updated = await updateDepartment(editingItem.id, formData.name, formData.code);
        setDepartments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      } else if (editingItem.type === 'stage') {
        const updated = await updateStage(editingItem.id, formData.name, formData.level);
        setStages((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      } else if (editingItem.type === 'course') {
        const updated = await updateCourse(
          editingItem.id,
          formData.name,
          formData.code,
          formData.credits
        );
        setCourses((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      showToast('Success', `${editingItem.type} updated successfully`);
      setEditingItem(null);
    } catch (err: any) {
      console.error(err);
      alert('Error updating data: ' + err.message);
    }
  };

  const confirmDelete = (
    type: 'faculty' | 'department' | 'stage' | 'course',
    id: string,
    name: string
  ) => {
    if (!isGlobalAdminOrCoordinator && (type === 'faculty' || type === 'department')) {
      return;
    }
    setDeleteConfirmation({ isOpen: true, type, id, name, error: null, deleting: false });
  };

  const executeDelete = async () => {
    const { type, id } = deleteConfirmation;
    if (!type || !id) return;

    if (!isGlobalAdminOrCoordinator && (type === 'faculty' || type === 'department')) {
      return;
    }

    setDeleteConfirmation((prev) => ({ ...prev, deleting: true, error: null }));
    try {
      if (type === 'faculty') {
        await deleteFaculty(id);
        setFaculties((prev) => prev.filter((f) => f.id !== id));
      } else if (type === 'department') {
        await deleteDepartment(id);
        setDepartments((prev) => prev.filter((d) => d.id !== id));
      } else if (type === 'stage') {
        await deleteStage(id);
        setStages((prev) => prev.filter((s) => s.id !== id));
      } else if (type === 'course') {
        await deleteCourse(id);
        setCourses((prev) => prev.filter((c) => c.id !== id));
      }
      showToast('Deleted', `Removed ${type} successfully.`);
      setDeleteConfirmation({
        isOpen: false,
        type: null,
        id: '',
        name: '',
        error: null,
        deleting: false,
      });
    } catch (err: any) {
      console.warn('[Academic Structure] Delete blocked/error:', err);
      setDeleteConfirmation((prev) => ({
        ...prev,
        deleting: false,
        error: err?.message || `Unable to delete this ${type}. It may still have linked records.`,
      }));
    }
  };

  const handleSaveHodAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningHodDept || !selectedHodUserId) return;

    const selectedUser = users.find((u) => u.id === selectedHodUserId);
    if (!selectedUser) return;

    const currentManaged = isHodUser(selectedUser)
      ? Array.isArray(selectedUser.managed_department_ids) &&
        selectedUser.managed_department_ids.length > 0
        ? selectedUser.managed_department_ids
        : selectedUser.department_id
        ? [selectedUser.department_id]
        : []
      : [];

    const isAlreadyAssigned = currentManaged.includes(assigningHodDept.id);
    if (!isAlreadyAssigned && currentManaged.length >= 2) {
      alert(
        `Policy violation: ${selectedUser.name} already manages 2 departments. A Head of Department cannot manage more than 2 departments.`
      );
      return;
    }

    setIsSavingHod(true);
    try {
      const newManagedIds = Array.from(new Set([...currentManaged, assigningHodDept.id])).slice(0, 2);
      const primaryDeptId = selectedUser.department_id || assigningHodDept.id;
      const newDeptNames = newManagedIds
        .map((id) => departments.find((d) => d.id === id)?.name)
        .filter((n): n is string => Boolean(n));

      const preserveDean = isDeanUser(selectedUser);
      const preservedFacultyId = preserveDean
        ? selectedUser.managed_faculty_id ||
          faculties.find((f) => f.dean_user_id === selectedUser.id)?.id ||
          undefined
        : undefined;
      const nextRoles: UserRole[] = preserveDean ? ['DEAN', 'HOD'] : ['HOD'];
      const nextPrimaryRole: UserRole = resolveCanonicalPrimaryRole(nextRoles);

      const res = await updateUserRole(
        selectedUser.id,
        nextPrimaryRole,
        primaryDeptId,
        selectedUser.academic_title,
        selectedUser.hourly_rate,
        newManagedIds,
        newDeptNames,
        newManagedIds,
        selectedUser.max_weekly_hours,
        undefined,
        preservedFacultyId,
        nextRoles
      );

      if (!res.success) {
        throw new Error(res.error || 'Failed to update user role');
      }

      const prevHods = getDepartmentHods(assigningHodDept.id);
      for (const prevHod of prevHods) {
        if (prevHod.id !== selectedUser.id) {
          const prevManaged = (prevHod.managed_department_ids || []).filter(
            (id) => id !== assigningHodDept.id
          );
          const prevNames = prevManaged
            .map((id) => departments.find((d) => d.id === id)?.name)
            .filter((n): n is string => Boolean(n));
          const prevHasDean = isDeanUser(prevHod);
          const prevFacultyId = prevHasDean
            ? prevHod.managed_faculty_id ||
              faculties.find((f) => f.dean_user_id === prevHod.id)?.id ||
              undefined
            : undefined;
          const prevNextRoles: UserRole[] =
            prevManaged.length > 0
              ? prevHasDean
                ? ['DEAN', 'HOD']
                : ['HOD']
              : prevHasDean
              ? ['DEAN']
              : ['TEACHER'];
          const prevPrimaryRole = resolveCanonicalPrimaryRole(prevNextRoles);

          await updateUserRole(
            prevHod.id,
            prevPrimaryRole,
            prevManaged[0] || prevHod.department_id || null,
            prevHod.academic_title,
            prevHod.hourly_rate,
            prevManaged.length > 0
              ? prevManaged
              : prevHod.department_id
              ? [prevHod.department_id]
              : [],
            prevNames,
            prevManaged,
            prevHod.max_weekly_hours,
            undefined,
            prevFacultyId,
            prevNextRoles
          );
        }
      }

      showToast(
        'HoD Assigned',
        `${selectedUser.name} is now Head of Department for ${assigningHodDept.name}${
          preserveDean ? ' (Dual Dean + HoD)' : ''
        }. Total managed: ${newManagedIds.length}/2.`
      );
      setAssigningHodDept(null);
      await loadData();
    } catch (err: any) {
      console.error('[Academic Structure] Error assigning HoD:', err);
      alert('Error assigning HoD: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSavingHod(false);
    }
  };

  const handleUnassignHod = async (hodToUnassign: UniversityUser) => {
    if (!assigningHodDept) return;
    if (
      !confirm(
        `Are you sure you want to remove ${hodToUnassign.name} as Head of Department for ${assigningHodDept.name}?`
      )
    ) {
      return;
    }

    setIsSavingHod(true);
    try {
      const updatedManaged = (hodToUnassign.managed_department_ids || []).filter(
        (id) => id !== assigningHodDept.id
      );
      const updatedNames = updatedManaged
        .map((id) => departments.find((d) => d.id === id)?.name)
        .filter((n): n is string => Boolean(n));
      const preserveDean = isDeanUser(hodToUnassign);
      const preservedFacultyId = preserveDean
        ? hodToUnassign.managed_faculty_id ||
          faculties.find((f) => f.dean_user_id === hodToUnassign.id)?.id ||
          undefined
        : undefined;
      const nextRoles: UserRole[] =
        updatedManaged.length > 0
          ? preserveDean
            ? ['DEAN', 'HOD']
            : ['HOD']
          : preserveDean
          ? ['DEAN']
          : ['TEACHER'];
      const nextPrimaryRole = resolveCanonicalPrimaryRole(nextRoles);

      await updateUserRole(
        hodToUnassign.id,
        nextPrimaryRole,
        updatedManaged[0] || hodToUnassign.department_id || null,
        hodToUnassign.academic_title,
        hodToUnassign.hourly_rate,
        updatedManaged.length > 0
          ? updatedManaged
          : hodToUnassign.department_id
          ? [hodToUnassign.department_id]
          : [],
        updatedNames,
        updatedManaged,
        hodToUnassign.max_weekly_hours,
        undefined,
        preservedFacultyId,
        nextRoles
      );

      showToast(
        'HoD Unassigned',
        `${hodToUnassign.name} has been unassigned from ${assigningHodDept.name}.`
      );
      setAssigningHodDept(null);
      await loadData();
    } catch (err: any) {
      console.error('[Academic Structure] Error unassigning HoD:', err);
      alert('Error unassigning HoD: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSavingHod(false);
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
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Access Denied
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You do not have permission to access the Academic Structure governance tools.
              </p>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="structure" activeRole={activeRole} />

      <div className="portal-content-offset">
        <Header
          breadcrumbCategory={
            isHod
              ? 'Department Administration'
              : isCoordinator
              ? 'Academic Coordination'
              : 'TIU Central Administration'
          }
          breadcrumbPage="Academic Structure"
          activeViewLabel={
            isHod
              ? 'Head of Department'
              : isSuper
              ? 'Super Admin'
              : isItAdmin
              ? 'IT Support Admin'
              : isCoordinator
              ? 'Academic Coordinator'
              : user?.name || activeRole
          }
        />

        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight">
                  Academic Structure
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 max-w-3xl">
                  {isHod
                    ? 'Manage stages and courses within your assigned departmental jurisdiction.'
                    : 'Manage the nested university hierarchy: Faculties, Departments, Stages, and Courses.'}
                </p>
              </div>

              {isGlobalAdminOrCoordinator && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setFormData({ name: '', code: '', level: 1, credits: 3 });
                      setAddingTo({ type: 'faculty' });
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Faculty</span>
                  </button>
                </div>
              )}
            </div>

            {/* Unassigned Faculty Warning Banner */}
            {!loading && unassignedDepartments.length > 0 && isGlobalAdminOrCoordinator && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs">
                <div className="flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 border border-amber-200">
                    <AlertTriangle className="w-4.5 h-4.5 text-amber-700" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-amber-950 text-sm">
                        {unassignedDepartments.length} Department
                        {unassignedDepartments.length > 1 ? 's' : ''} with Unassigned Faculty Jurisdiction
                      </h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200/80 text-amber-900 border border-amber-300 uppercase tracking-wider">
                        Auto-Fallback Active
                      </span>
                    </div>
                    <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                      The following departments are not affiliated with any Faculty:{' '}
                      <strong>{unassignedDepartments.map((d) => d.name).join(', ')}</strong>.
                      Assign a governing faculty below to enable Stage 1 Dean review.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Main Hierarchy Card */}
            {loading ? (
              <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl text-xs font-medium text-slate-400">
                Loading academic structure...
              </div>
            ) : visibleFaculties.length === 0 ? (
              <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl shadow-2xs text-slate-500">
                <Building2 className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                <h3 className="text-base font-bold text-slate-800 mb-1">
                  {isHod ? 'No Departments Assigned' : 'No Faculties Found'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHod
                    ? 'You currently have no departmental jurisdiction assigned. Please contact System Administration.'
                    : 'Click "Add Faculty" to start building your academic structure.'}
                </p>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
                {/* University Hierarchy Header: Title + Live Search + Expand/Collapse All */}
                <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="font-headline font-bold text-slate-800 text-sm flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#800020]" />
                      <span>{isHod ? 'Departmental Academic Hierarchy' : 'University Hierarchy'}</span>
                    </h3>
                    <span className="text-[11px] font-mono font-semibold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                      {visibleFaculties.length}{' '}
                      {visibleFaculties.length === 1 ? 'Faculty' : 'Faculties'} •{' '}
                      {visibleDepartments.length}{' '}
                      {visibleDepartments.length === 1 ? 'Dept' : 'Depts'}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    {/* Live Search Input */}
                    <div className="relative sm:w-80">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search faculty, department, HoD, Dean, or course..."
                        className="w-full h-9 pl-8 pr-8 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#540225]/20 focus:border-[#540225] transition-all"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Expand All / Collapse All Secondary Button */}
                    <button
                      type="button"
                      onClick={handleToggleExpandAll}
                      disabled={isSearchActive || filteredTree.length === 0}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 hover:border-slate-300 shadow-2xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {areAllExpanded ? (
                        <>
                          <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500" />
                          <span>Collapse All</span>
                        </>
                      ) : (
                        <>
                          <ChevronsUpDown className="w-3.5 h-3.5 text-slate-500" />
                          <span>Expand All</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Hierarchy Tree Body */}
                <div className="p-3 space-y-2">
                  {filteredTree.length === 0 && isSearchActive ? (
                    <div className="py-12 px-4 text-center">
                      <Search className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
                      <p className="text-sm font-semibold text-slate-700">
                        No matching faculties, departments, or courses found.
                      </p>
                      <p className="text-xs text-slate-400 mt-1">
                        Try searching by course code, faculty name, department, Dean, or HoD.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-[#540225] border border-slate-200 hover:border-[#540225]/30 text-xs font-bold transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Clear search</span>
                      </button>
                    </div>
                  ) : (
                    filteredTree.map(({ faculty, dean, departments: deptNodes }) => {
                      const isFacExpanded = isSearchActive || !!expandedFaculties[faculty.id];

                      return (
                        <div
                          key={faculty.id}
                          className="border border-slate-200/80 rounded-xl overflow-hidden bg-white"
                        >
                          {/* Faculty Row */}
                          <div
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-3 bg-white hover:bg-slate-50/80 transition-colors cursor-pointer select-none"
                            onClick={() => toggleFaculty(faculty.id)}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-slate-400 shrink-0">
                                {isFacExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </span>
                              <div className="w-8 h-8 rounded-lg bg-[#800020]/10 text-[#800020] flex items-center justify-center shrink-0">
                                <Building2 className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-slate-900 truncate">
                                    {faculty.name}
                                  </span>
                                  {faculty.code && (
                                    <span className="font-mono text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded">
                                      {faculty.code}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div
                              className="flex items-center gap-2 flex-wrap justify-end pl-7 sm:pl-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Assigned Dean Pill on Every Faculty Row */}
                              {dean ? (
                                <button
                                  type="button"
                                  disabled={!isGlobalAdminOrCoordinator}
                                  onClick={() => isGlobalAdminOrCoordinator && handleOpenAssignDean(faculty)}
                                  title={
                                    isGlobalAdminOrCoordinator
                                      ? `Faculty Dean: ${dean.name} (${formatRolesSummaryLabel(dean)}) — click to change`
                                      : `Faculty Dean: ${dean.name}`
                                  }
                                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                                    isGlobalAdminOrCoordinator
                                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100/80 cursor-pointer'
                                      : 'text-emerald-800 bg-emerald-50 border-emerald-200 cursor-default'
                                  }`}
                                >
                                  <GraduationCap className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  <span>Dean: {dean.name}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!isGlobalAdminOrCoordinator}
                                  onClick={() => isGlobalAdminOrCoordinator && handleOpenAssignDean(faculty)}
                                  title={
                                    isGlobalAdminOrCoordinator
                                      ? 'Click to assign Faculty Dean'
                                      : 'No Dean assigned'
                                  }
                                  className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                    isGlobalAdminOrCoordinator
                                      ? 'text-slate-500 bg-slate-50 border-slate-200 hover:border-slate-300 hover:text-slate-700 italic cursor-pointer'
                                      : 'text-slate-400 bg-slate-50 border-slate-200 italic cursor-default'
                                  }`}
                                >
                                  <span>No Dean Assigned</span>
                                </button>
                              )}

                              <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full tabular-nums">
                                {deptNodes.length} {deptNodes.length === 1 ? 'Dept' : 'Depts'}
                              </span>

                              {/* Direct Faculty Actions (Admins/Coordinators only) */}
                              {isGlobalAdminOrCoordinator && (
                                <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFormData({ name: '', code: '', level: 1, credits: 3 });
                                      setAddingTo({
                                        type: 'department',
                                        parentId: faculty.id,
                                        parentName: faculty.name,
                                      });
                                    }}
                                    title={`Add Department under ${faculty.name}`}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 text-[11px] font-semibold transition-colors cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3 text-[#800020]" />
                                    <span>Dept</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFormData({
                                        name: faculty.name,
                                        code: faculty.code || '',
                                        level: 1,
                                        credits: 3,
                                      });
                                      setEditingItem({
                                        type: 'faculty',
                                        id: faculty.id,
                                        item: faculty,
                                      });
                                    }}
                                    title="Edit Faculty"
                                    aria-label={`Edit ${faculty.name}`}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => confirmDelete('faculty', faculty.id, faculty.name)}
                                    title="Delete Faculty"
                                    aria-label={`Delete ${faculty.name}`}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Child Departments */}
                          {isFacExpanded && (
                            <div className="bg-slate-50/70 border-t border-slate-100 p-2.5 pl-6 sm:pl-9 space-y-1.5">
                              {deptNodes.length === 0 ? (
                                <div className="p-3 text-xs text-slate-400 text-center italic">
                                  No departments under this faculty.
                                </div>
                              ) : (
                                deptNodes.map(({ dept, hods, stages: stageNodes, hasMatchingDescendant }) => {
                                  const isDeptExpanded =
                                    (isSearchActive && hasMatchingDescendant) || !!expandedDepts[dept.id];

                                  return (
                                    <div
                                      key={dept.id}
                                      className="border border-slate-200/80 rounded-lg bg-white overflow-hidden"
                                    >
                                      {/* Department Row */}
                                      <div
                                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50/80 transition-colors cursor-pointer select-none"
                                        onClick={() => toggleDept(dept.id)}
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span className="text-slate-400 shrink-0">
                                            {isDeptExpanded ? (
                                              <ChevronDown className="w-4 h-4" />
                                            ) : (
                                              <ChevronRight className="w-4 h-4" />
                                            )}
                                          </span>
                                          {isDeptExpanded ? (
                                            <FolderOpen className="w-4 h-4 text-slate-600 shrink-0" />
                                          ) : (
                                            <Folder className="w-4 h-4 text-slate-500 shrink-0" />
                                          )}
                                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                            <span className="font-semibold text-sm text-slate-800 truncate">
                                              {dept.name}
                                            </span>
                                            {dept.code && (
                                              <span className="font-mono text-[10px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded">
                                                {dept.code}
                                              </span>
                                            )}
                                          </div>
                                        </div>

                                        <div
                                          className="flex items-center gap-2 flex-wrap justify-end pl-6 sm:pl-0"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          {/* Assigned HoD Pill(s) */}
                                          {hods.length > 0 ? (
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              {hods.map((hod) => (
                                                <button
                                                  key={hod.id}
                                                  type="button"
                                                  disabled={!isGlobalAdminOrCoordinator}
                                                  onClick={() =>
                                                    isGlobalAdminOrCoordinator && handleOpenAssignHod(dept)
                                                  }
                                                  title={
                                                    isGlobalAdminOrCoordinator
                                                      ? `Head of Department: ${hod.name} (${(hod.managed_department_ids || [dept.id]).length}/2 depts) — click to reassign`
                                                      : `Head of Department: ${hod.name}`
                                                  }
                                                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border transition-colors ${
                                                    isGlobalAdminOrCoordinator
                                                      ? 'text-slate-700 bg-slate-100 border-slate-200 hover:bg-slate-200/70 cursor-pointer'
                                                      : 'text-slate-700 bg-slate-100 border-slate-200 cursor-default'
                                                  }`}
                                                >
                                                  <UserCheck className="w-3 h-3 text-slate-600 shrink-0" />
                                                  <span>HoD: {hod.name}</span>
                                                  {(hod.managed_department_ids?.length || 1) > 1 && (
                                                    <span className="text-[9px] px-1 py-0.2 bg-slate-200 rounded text-slate-700 font-bold">
                                                      2 Depts
                                                    </span>
                                                  )}
                                                </button>
                                              ))}
                                            </div>
                                          ) : isGlobalAdminOrCoordinator ? (
                                            <button
                                              type="button"
                                              onClick={() => handleOpenAssignHod(dept)}
                                              title="Click to assign Head of Department"
                                              className="text-[11px] text-slate-400 hover:text-slate-700 italic bg-slate-50 border border-slate-200 hover:border-slate-300 px-2 py-0.5 rounded-full transition-colors cursor-pointer"
                                            >
                                              No HoD Assigned
                                            </button>
                                          ) : null}

                                          <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md tabular-nums">
                                            {stageNodes.length}{' '}
                                            {stageNodes.length === 1 ? 'Stage' : 'Stages'}
                                          </span>

                                          {/* Direct Department Actions */}
                                          <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const nextLevel = stageNodes.length + 1;
                                                setFormData({
                                                  name: `Stage ${nextLevel}`,
                                                  code: '',
                                                  level: nextLevel,
                                                  credits: 3,
                                                });
                                                setAddingTo({
                                                  type: 'stage',
                                                  parentId: dept.id,
                                                  parentName: dept.name,
                                                });
                                              }}
                                              title={`Add Stage under ${dept.name}`}
                                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 text-[11px] font-semibold transition-colors cursor-pointer"
                                            >
                                              <Plus className="w-3 h-3 text-[#800020]" />
                                              <span>Stage</span>
                                            </button>

                                            {isGlobalAdminOrCoordinator && (
                                              <>
                                                <button
                                                  type="button"
                                                  onClick={() => handleOpenJurisdictionModal(dept)}
                                                  title="Change Governing Faculty"
                                                  aria-label={`Change governing faculty for ${dept.name}`}
                                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                                >
                                                  <Building2 className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setFormData({
                                                      name: dept.name,
                                                      code: dept.code || '',
                                                      level: 1,
                                                      credits: 3,
                                                    });
                                                    setEditingItem({
                                                      type: 'department',
                                                      id: dept.id,
                                                      item: dept,
                                                    });
                                                  }}
                                                  title="Edit Department"
                                                  aria-label={`Edit ${dept.name}`}
                                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                                >
                                                  <Edit2 className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    confirmDelete('department', dept.id, dept.name)
                                                  }
                                                  title="Delete Department"
                                                  aria-label={`Delete ${dept.name}`}
                                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Child Stages */}
                                      {isDeptExpanded && (
                                        <div className="bg-slate-50/50 border-t border-slate-100 p-2 pl-6 sm:pl-9 space-y-1.5">
                                          {stageNodes.length === 0 ? (
                                            <div className="p-2 text-xs text-slate-400 italic">
                                              No stages in this department.
                                            </div>
                                          ) : (
                                            stageNodes.map(({ stage, courses: stageCourses, hasDirectCourseMatch }) => {
                                              const isStageExpanded =
                                                (isSearchActive && hasDirectCourseMatch) ||
                                                !!expandedStages[stage.id];

                                              return (
                                                <div
                                                  key={stage.id}
                                                  className="border border-slate-200/70 rounded-lg bg-white overflow-hidden"
                                                >
                                                  {/* Stage Row (Redundant LEVEL X badge removed) */}
                                                  <div
                                                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50/80 transition-colors cursor-pointer select-none"
                                                    onClick={() => toggleStage(stage.id)}
                                                  >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                      <span className="text-slate-400 shrink-0">
                                                        {isStageExpanded ? (
                                                          <ChevronDown className="w-3.5 h-3.5" />
                                                        ) : (
                                                          <ChevronRight className="w-3.5 h-3.5" />
                                                        )}
                                                      </span>
                                                      <Layers className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                                      <span className="font-semibold text-xs text-slate-800 truncate">
                                                        {stage.name}
                                                      </span>
                                                    </div>

                                                    <div
                                                      className="flex items-center gap-2 shrink-0"
                                                      onClick={(e) => e.stopPropagation()}
                                                    >
                                                      <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded tabular-nums">
                                                        {stageCourses.length}{' '}
                                                        {stageCourses.length === 1 ? 'Course' : 'Courses'}
                                                      </span>

                                                      <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setFormData({
                                                              name: '',
                                                              code: '',
                                                              level: 1,
                                                              credits: 3,
                                                            });
                                                            setAddingTo({
                                                              type: 'course',
                                                              parentId: stage.id,
                                                              parentName: `${dept.name} • ${stage.name}`,
                                                            });
                                                          }}
                                                          title={`Add Course under ${stage.name}`}
                                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 text-[11px] font-semibold transition-colors cursor-pointer"
                                                        >
                                                          <Plus className="w-3 h-3 text-[#800020]" />
                                                          <span>Course</span>
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setFormData({
                                                              name: stage.name,
                                                              code: '',
                                                              level: stage.level,
                                                              credits: 3,
                                                            });
                                                            setEditingItem({
                                                              type: 'stage',
                                                              id: stage.id,
                                                              item: stage,
                                                            });
                                                          }}
                                                          title="Edit Stage"
                                                          aria-label={`Edit ${stage.name}`}
                                                          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                                        >
                                                          <Edit2 className="w-3.5 h-3.5" />
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            confirmDelete('stage', stage.id, stage.name)
                                                          }
                                                          title="Delete Stage"
                                                          aria-label={`Delete ${stage.name}`}
                                                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                                        >
                                                          <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                      </div>
                                                    </div>
                                                  </div>

                                                  {/* 2-Column Course Grid with Crisp Monospace Code Pills */}
                                                  {isStageExpanded && (
                                                    <div className="bg-slate-50/70 border-t border-slate-100 p-2.5 pl-6">
                                                      {stageCourses.length === 0 ? (
                                                        <div className="p-1.5 text-xs text-slate-400 italic">
                                                          No courses in this stage.
                                                        </div>
                                                      ) : (
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                                          {stageCourses.map((course) => (
                                                            <div
                                                              key={course.id}
                                                              className="bg-white border border-slate-200/90 hover:border-slate-300 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors"
                                                            >
                                                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                                <span className="font-mono text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded shrink-0">
                                                                  {course.code}
                                                                </span>
                                                                <div className="min-w-0 flex-1">
                                                                  <div
                                                                    className="font-semibold text-xs text-slate-800 leading-snug truncate"
                                                                    title={course.name}
                                                                  >
                                                                    {course.name}
                                                                  </div>
                                                                  {course.credits != null && (
                                                                    <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                                                                      {course.credits} Credits
                                                                    </div>
                                                                  )}
                                                                </div>
                                                              </div>

                                                              {/* Direct Edit / Delete Icons */}
                                                              <div className="flex items-center gap-0.5 shrink-0">
                                                                <button
                                                                  type="button"
                                                                  onClick={() => {
                                                                    setFormData({
                                                                      name: course.name,
                                                                      code: course.code,
                                                                      level: 1,
                                                                      credits: course.credits || 3,
                                                                    });
                                                                    setEditingItem({
                                                                      type: 'course',
                                                                      id: course.id,
                                                                      item: course,
                                                                    });
                                                                  }}
                                                                  title={`Edit ${course.code}`}
                                                                  aria-label={`Edit ${course.code} ${course.name}`}
                                                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                                                >
                                                                  <Edit2 className="w-3.5 h-3.5" />
                                                                </button>
                                                                <button
                                                                  type="button"
                                                                  onClick={() =>
                                                                    confirmDelete(
                                                                      'course',
                                                                      course.id,
                                                                      `${course.code} — ${course.name}`
                                                                    )
                                                                  }
                                                                  title={`Delete ${course.code}`}
                                                                  aria-label={`Delete ${course.code} ${course.name}`}
                                                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                                                >
                                                                  <Trash2 className="w-3.5 h-3.5" />
                                                                </button>
                                                              </div>
                                                            </div>
                                                          ))}
                                                        </div>
                                                      )}
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {/* Unassigned / Unaffiliated Departments Group */}
                  {unassignedDepartments.length > 0 && isGlobalAdminOrCoordinator && !isSearchActive && (
                    <div className="border border-dashed border-amber-300 rounded-xl bg-amber-50/50 p-3 mt-3 space-y-2">
                      <div className="flex items-center justify-between px-2 py-1">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600" />
                          <span className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                            Unaffiliated Departments ({unassignedDepartments.length})
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-amber-800">
                          Submissions route directly to Academic Coordinator
                        </span>
                      </div>
                      <div className="divide-y divide-amber-200/70 bg-white rounded-lg border border-amber-200 overflow-hidden">
                        {unassignedDepartments.map((dept) => (
                          <div
                            key={dept.id}
                            className="p-3.5 flex items-center justify-between hover:bg-amber-50/40 transition-colors gap-3 flex-wrap sm:flex-nowrap"
                          >
                            <div className="flex items-center gap-3">
                              <Building2 className="w-4 h-4 text-amber-600" />
                              <div>
                                <span className="font-bold text-xs text-slate-900">{dept.name}</span>
                                {dept.code && (
                                  <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                                    {dept.code}
                                  </span>
                                )}
                                <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-1">
                                  Unassigned Faculty
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenJurisdictionModal(dept)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white font-bold text-xs transition-all shadow-2xs cursor-pointer ml-auto"
                            >
                              <span>Assign Faculty Jurisdiction</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Add Modal */}
      {addingTo && (
        <div
          onClick={() => setAddingTo(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[88vh] flex flex-col border border-slate-200 overflow-hidden text-left my-auto"
          >
            <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <div>
                <h3 className="font-headline font-bold text-base text-[#0b1c30] capitalize">
                  Add {addingTo.type}
                </h3>
                {addingTo.parentName && (
                  <p className="text-xs text-slate-500 mt-0.5">Under {addingTo.parentName}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setAddingTo(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Name
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                    placeholder={`E.g. ${
                      addingTo.type === 'stage'
                        ? 'Stage 1'
                        : addingTo.type === 'course'
                        ? 'Digital Logic Design'
                        : 'Computer Engineering'
                    }`}
                  />
                </div>

                {addingTo.type !== 'stage' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Code {addingTo.type === 'course' ? '' : '(Optional)'}
                    </label>
                    <input
                      type="text"
                      value={formData.code}
                      onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none font-mono"
                      placeholder="E.g. CE101"
                      required={addingTo.type === 'course'}
                    />
                  </div>
                )}

                {addingTo.type === 'stage' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Order / Level
                    </label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={formData.level}
                      onChange={(e) => setFormData({ ...formData, level: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                    />
                  </div>
                )}

                {addingTo.type === 'course' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Credits
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      required
                      value={formData.credits}
                      onChange={(e) =>
                        setFormData({ ...formData, credits: parseFloat(e.target.value) || 3 })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setAddingTo(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] rounded-xl shadow-2xs transition-all cursor-pointer capitalize"
                >
                  Create {addingTo.type}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingItem && (
        <div
          onClick={() => setEditingItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[88vh] flex flex-col border border-slate-200 overflow-hidden text-left my-auto"
          >
            <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <h3 className="font-headline font-bold text-base text-[#0b1c30] capitalize">
                Edit {editingItem.type}
              </h3>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Name
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                  />
                </div>

                {editingItem.type !== 'stage' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Code {editingItem.type === 'course' ? '' : '(Optional)'}
                    </label>
                    <input
                      type="text"
                      value={formData.code}
                      onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none font-mono"
                      required={editingItem.type === 'course'}
                    />
                  </div>
                )}

                {editingItem.type === 'stage' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Order / Level
                    </label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={formData.level}
                      onChange={(e) => setFormData({ ...formData, level: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                    />
                  </div>
                )}

                {editingItem.type === 'course' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Credits
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      required
                      value={formData.credits}
                      onChange={(e) =>
                        setFormData({ ...formData, credits: parseFloat(e.target.value) || 3 })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] rounded-xl shadow-2xs transition-all cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Head of Department Modal */}
      {assigningHodDept && (
        <div
          onClick={() => setAssigningHodDept(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[88vh] flex flex-col border border-slate-200 overflow-hidden text-left my-auto"
          >
            <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#800020]/10 border border-[#800020]/15 flex items-center justify-center text-[#800020]">
                  <UserCheck className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                    Assign Head of Department
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    {assigningHodDept.name} {assigningHodDept.code ? `(${assigningHodDept.code})` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssigningHodDept(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveHodAssignment} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {(() => {
                  const currentHods = getDepartmentHods(assigningHodDept.id);
                  if (currentHods.length > 0) {
                    return (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                          Currently Assigned HoD
                        </div>
                        <div className="space-y-2">
                          {currentHods.map((hod) => (
                            <div
                              key={hod.id}
                              className="flex items-center justify-between bg-white p-2.5 px-3 rounded-xl border border-slate-200/70"
                            >
                              <div>
                                <div className="text-xs font-bold text-slate-800">{hod.name}</div>
                                <div className="text-[11px] text-slate-400 font-mono">{hod.email}</div>
                                <div className="text-[10px] text-slate-600 font-semibold mt-0.5">
                                  Manages {(hod.managed_department_ids || [assigningHodDept.id]).length} of 2 allowed depts
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleUnassignHod(hod)}
                                disabled={isSavingHod}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-red-600 hover:bg-red-50 text-[11px] font-bold transition-colors cursor-pointer border border-red-200"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                                <span>Unassign</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>No Head of Department is currently assigned to this department.</span>
                    </div>
                  );
                })()}

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Select Faculty Member to Assign as HoD
                  </label>
                  <select
                    value={selectedHodUserId}
                    onChange={(e) => setSelectedHodUserId(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none bg-white font-medium text-slate-800"
                  >
                    <option value="">-- Choose a faculty member --</option>
                    {users.map((u) => {
                      const managed = isHodUser(u)
                        ? u.managed_department_ids && u.managed_department_ids.length > 0
                          ? u.managed_department_ids
                          : u.department_id
                          ? [u.department_id]
                          : []
                        : [];
                      const managedCount = managed.length;
                      const isCurrentForDept = managed.includes(assigningHodDept.id);
                      const roleSummary = formatRolesSummaryLabel(u);
                      return (
                        <option key={u.id} value={u.id}>
                          {u.name} ({roleSummary}
                          {managedCount > 0 ? ` • ${managedCount}/2 depts` : ''}){' '}
                          {isCurrentForDept ? '— Current' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {(() => {
                  const selectedUser = users.find((u) => u.id === selectedHodUserId);
                  if (!selectedUser) return null;

                  const currentManaged = isHodUser(selectedUser)
                    ? Array.isArray(selectedUser.managed_department_ids) &&
                      selectedUser.managed_department_ids.length > 0
                      ? selectedUser.managed_department_ids
                      : selectedUser.department_id
                      ? [selectedUser.department_id]
                      : []
                    : [];

                  const isAlreadyManaging = currentManaged.includes(assigningHodDept.id);
                  const exceeds = !isAlreadyManaging && currentManaged.length >= 2;

                  if (exceeds) {
                    const managedNames = currentManaged
                      .map((id) => departments.find((d) => d.id === id)?.name || id)
                      .join(' and ');
                    return (
                      <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
                        <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-red-800 text-xs">
                            2-Department Assignment Limit Exceeded
                          </div>
                          <div className="text-xs text-red-700 mt-1 leading-relaxed">
                            <strong>{selectedUser.name}</strong> already manages 2 departments (
                            {managedNames}). Unassign them from another department first.
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (isAlreadyManaging) {
                    return (
                      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs text-emerald-800 font-semibold">
                        <UserCheck className="w-4 h-4 text-emerald-600" />
                        <span>{selectedUser.name} is already assigned to this department.</span>
                      </div>
                    );
                  }

                  const postAssignmentCount = currentManaged.length + 1;
                  return (
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs text-slate-800">
                      <ShieldCheck className="w-4 h-4 text-[#540225] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Permitted Assignment (Max 2 Departments)</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          After saving, {selectedUser.name} will manage{' '}
                          <strong>{postAssignmentCount} of 2</strong> allowable departments.
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setAssigningHodDept(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                {(() => {
                  const selectedUser = users.find((u) => u.id === selectedHodUserId);
                  const currentManaged =
                    selectedUser && isHodUser(selectedUser)
                      ? Array.isArray(selectedUser.managed_department_ids) &&
                        selectedUser.managed_department_ids.length > 0
                        ? selectedUser.managed_department_ids
                        : selectedUser.department_id
                        ? [selectedUser.department_id]
                        : []
                      : [];
                  const isAlreadyManaging = currentManaged.includes(assigningHodDept.id);
                  const exceeds = !isAlreadyManaging && currentManaged.length >= 2;
                  const canSubmit =
                    selectedHodUserId && !exceeds && !isAlreadyManaging && !isSavingHod;

                  return (
                    <button
                      type="submit"
                      disabled={!canSubmit}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-2xs transition-all cursor-pointer flex items-center gap-1.5"
                    >
                      {isSavingHod ? (
                        <span>Saving...</span>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Confirm Assignment</span>
                        </>
                      )}
                    </button>
                  );
                })()}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal with Clear Referential Integrity Error Display */}
      {deleteConfirmation.isOpen && (
        <div
          onClick={() =>
            !deleteConfirmation.deleting &&
            setDeleteConfirmation({
              isOpen: false,
              type: null,
              id: '',
              name: '',
              error: null,
              deleting: false,
            })
          }
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[88vh] overflow-y-auto my-auto border border-slate-200 text-center p-6"
          >
            <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center mx-auto mb-4">
              <AlertCircle className="w-7 h-7 text-red-600" />
            </div>
            <h3 className="font-headline font-bold text-lg text-[#0b1c30] mb-2 capitalize">
              Delete {deleteConfirmation.type}?
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 mb-4 leading-relaxed">
              Are you sure you want to delete{' '}
              <span className="font-bold text-slate-900">&ldquo;{deleteConfirmation.name}&rdquo;</span>?
              This action cannot be undone.
            </p>

            {deleteConfirmation.error && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-left text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{deleteConfirmation.error}</span>
              </div>
            )}

            <div className="flex justify-center gap-2.5">
              <button
                type="button"
                disabled={deleteConfirmation.deleting}
                onClick={() =>
                  setDeleteConfirmation({
                    isOpen: false,
                    type: null,
                    id: '',
                    name: '',
                    error: null,
                    deleting: false,
                  })
                }
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors w-full cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteConfirmation.deleting}
                onClick={executeDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-2xs transition-all w-full cursor-pointer disabled:opacity-50"
              >
                {deleteConfirmation.deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reassign Governing Faculty Jurisdiction Modal */}
      {jurisdictionDept && (
        <div
          onClick={() => setJurisdictionDept(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[88vh] flex flex-col border border-slate-200 overflow-hidden text-left my-auto"
          >
            <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
                  <Building2 className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                    Assign Governing Faculty Jurisdiction
                  </h3>
                  <p className="text-xs text-slate-500">
                    Department: <strong className="text-slate-800">{jurisdictionDept.name}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setJurisdictionDept(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveJurisdiction}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Governing Faculty (Stage 1 Dean Approval Authority){' '}
                    <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={selectedJurisdictionFacultyId}
                    onChange={(e) => setSelectedJurisdictionFacultyId(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none bg-white font-medium text-slate-800"
                  >
                    <option value="" disabled>
                      -- Select Governing Faculty --
                    </option>
                    {faculties.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} {f.code ? `(${f.code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Official Faculty Label (Optional Affiliation Display)
                  </label>
                  <input
                    type="text"
                    value={officialFacultyLabelInput}
                    onChange={(e) => setOfficialFacultyLabelInput(e.target.value)}
                    placeholder="e.g. Faculty of Applied Science (Affiliated: Engineering)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none bg-white text-slate-800 placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setJurisdictionDept(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingJurisdiction || !selectedJurisdictionFacultyId}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] rounded-xl shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSavingJurisdiction ? 'Saving...' : 'Save Jurisdiction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Faculty Dean Modal */}
      {assigningDeanFaculty && (
        <div
          onClick={() => setAssigningDeanFaculty(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden my-auto border border-slate-200"
          >
            <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#800020]/10 text-[#800020] flex items-center justify-center border border-[#800020]/15">
                  <GraduationCap className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="font-headline text-base font-bold text-[#0b1c30]">
                    Assign Faculty Dean
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    {assigningDeanFaculty.name}{' '}
                    {assigningDeanFaculty.code ? `(${assigningDeanFaculty.code})` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssigningDeanFaculty(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveDeanAssignment}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Select Faculty Member to Lead {assigningDeanFaculty.name}
                  </label>
                  <select
                    value={selectedDeanUserId}
                    onChange={(e) => setSelectedDeanUserId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#540225] focus:ring-1 focus:ring-[#540225] outline-none bg-white font-medium text-slate-800"
                  >
                    <option value="">-- Unassigned (No Dean) --</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({formatRolesSummaryLabel(u)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">Dual-Role Compatible:</strong> Assigning an
                  active Head of Department (HoD) as Faculty Dean preserves their existing HoD
                  departments and enables smart Stage 1 approval routing.
                </div>
              </div>

              <div className="shrink-0 p-4 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setAssigningDeanFaculty(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingDean}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] disabled:opacity-50 rounded-xl shadow-2xs transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>{isSavingDean ? 'Saving...' : 'Save Faculty Dean'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-800 animate-in slide-in-from-bottom-5 duration-300">
          <div className="mt-1">
            <div className="w-2 h-2 rounded-full bg-emerald-400" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white mb-0.5">{toastMessage.title}</h4>
            <p className="text-xs text-slate-300 leading-relaxed">{toastMessage.desc}</p>
          </div>
        </div>
      )}
    </div>
  );
}
