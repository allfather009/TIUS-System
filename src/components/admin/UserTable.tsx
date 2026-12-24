'use client';

import React, { useState, useMemo, useCallback, useRef } from 'react';
import { UniversityUser, Department, UserRole } from '@/types/database';
import {
  Search,
  Edit2,
  X,
  Eye,
  Trash2,
  AlertCircle,
  AlertTriangle,
  MoreVertical,
  Building2,
  UserX,
  UserCheck,
  Shield,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { useSession } from '@/lib/context/SessionContext';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useTableSort } from '@/hooks/useTableSort';
import { getEffectiveRoles, hasAnyRole, hasRole } from '@/lib/utils/roles';

interface UserTableProps {
  users: UniversityUser[];
  departments: Department[];
  activeAcademicTitles?: string[];
  loading?: boolean;
  onEditUser?: (user: UniversityUser) => void;
  onToggleActiveUser?: (user: UniversityUser) => void;
  onDeleteUser?: (user: UniversityUser) => void;
  onRefresh?: () => void;
  isReadOnly?: boolean;
  title?: string;
  mode?: 'admin' | 'hod';
}

const STANDARD_ACADEMIC_TITLES = [
  'Professor',
  'Associate Professor',
  'Assistant Professor',
  'Lecturer',
  'Assistant Lecturer',
  'Teaching Assistant / Lab Lead',
  'Senior Clinical Lecturer',
];

export function UserTable({
  users,
  departments,
  activeAcademicTitles,
  loading = false,
  onEditUser,
  onToggleActiveUser,
  onDeleteUser,
  isReadOnly = false,
  title,
  mode: explicitMode,
}: UserTableProps) {
  const mode = explicitMode || (isReadOnly ? 'hod' : 'admin');

  const [search, setSearch] = useState('');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [selectedTitle, setSelectedTitle] = useState<string>('ALL');
  const [selectedContract, setSelectedContract] = useState<string>('ALL');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ACTIVE');
  const [userToDelete, setUserToDelete] = useState<UniversityUser | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;
  const tableCardRef = useRef<HTMLDivElement>(null);
  const session = useSession();

  // Normalized set of active academic rate titles for title-hygiene checks
  const activeTitlesSet = useMemo(() => {
    if (!activeAcademicTitles || activeAcademicTitles.length === 0) return null;
    return new Set(activeAcademicTitles.map((t) => t.trim().toLowerCase()));
  }, [activeAcademicTitles]);

  const isCurrentLoggedOrSimulatedUser = useCallback(
    (u: UniversityUser): boolean => {
      if (session.user?.id && u.id === session.user.id) return true;
      if (session.user?.email && u.email?.toLowerCase() === session.user.email.toLowerCase()) {
        return true;
      }
      return false;
    },
    [session.user]
  );

  // Exclude root SUPER_ADMIN accounts from the staff directory & filter pills while keeping
  // all manageable university staff visible (including the currently logged-in or simulated non-Super-Admin user).
  const directoryUsers = useMemo(() => {
    return users.filter(
      (u) => !hasRole(u, 'SUPER_ADMIN') && u.email?.toLowerCase() !== 'barez.hassan@tiu.edu.iq'
    );
  }, [users]);

  // Base scope BEFORE role quick-filter & search so role pill counts reconcile directly
  // against the active Status (Active / Inactive / All) + Faculty/Unit filter.
  const baseScopedUsers = useMemo(() => {
    return directoryUsers.filter((u) => {
      if (mode === 'hod') {
        const uTitle = (u.academic_title || (u as any).academicTitle || '').trim().toLowerCase();
        const matchesTitle =
          selectedTitle === 'ALL' || uTitle === selectedTitle.trim().toLowerCase();

        const emp = (
          u.employment_type ||
          (u as any).contract_type ||
          (u as any).contractType ||
          ''
        ).toUpperCase();
        const isPartTime = emp.includes('PART') || emp === 'PT';
        const matchesContract =
          selectedContract === 'ALL' ||
          (selectedContract === 'FULL_TIME' && !isPartTime) ||
          (selectedContract === 'PART_TIME' && isPartTime);

        return matchesTitle && matchesContract;
      }

      // Admin mode: Department + Status scope
      const matchesDept =
        selectedDept === 'ALL' ||
        u.department_id === selectedDept ||
        (Array.isArray(u.department_ids) && u.department_ids.includes(selectedDept)) ||
        (Array.isArray(u.managed_department_ids) &&
          u.managed_department_ids.includes(selectedDept));

      const matchesStatus =
        selectedStatus === 'ALL' ||
        (selectedStatus === 'ACTIVE' && u.is_active !== false) ||
        (selectedStatus === 'INACTIVE' && u.is_active === false);

      return matchesDept && matchesStatus;
    });
  }, [directoryUsers, mode, selectedTitle, selectedContract, selectedDept, selectedStatus]);

  // Reconciled role quick-filter counts derived directly from baseScopedUsers
  const counts = useMemo(() => {
    return {
      all: baseScopedUsers.length,
      coordinators: baseScopedUsers.filter((u) => hasRole(u, 'COORDINATOR')).length,
      deans: baseScopedUsers.filter((u) => hasRole(u, 'DEAN')).length,
      viceDeans: baseScopedUsers.filter((u) => hasRole(u, 'VICE_DEAN')).length,
      hods: baseScopedUsers.filter((u) => hasRole(u, 'HOD')).length,
      teachers: baseScopedUsers.filter((u) => hasRole(u, 'TEACHER')).length,
      itAdmins: baseScopedUsers.filter((u) => hasRole(u, 'IT_ADMIN')).length,
      accountants: baseScopedUsers.filter((u) => hasRole(u, 'ACCOUNTANT')).length,
    };
  }, [baseScopedUsers]);

  // Filtered users (Role pill + Search applied on top of baseScopedUsers)
  const filteredUsers = useMemo(() => {
    const searchLower = search.toLowerCase().trim();
    return baseScopedUsers.filter((u) => {
      const matchesRole =
        selectedRoleFilter === 'ALL' || hasRole(u, selectedRoleFilter as UserRole);
      if (!matchesRole) return false;

      if (!searchLower) return true;
      return (
        u.name.toLowerCase().includes(searchLower) ||
        u.email.toLowerCase().includes(searchLower) ||
        (u.staff_id && u.staff_id.toLowerCase().includes(searchLower)) ||
        (u.academic_title && u.academic_title.toLowerCase().includes(searchLower)) ||
        (u.department?.name && u.department.name.toLowerCase().includes(searchLower))
      );
    });
  }, [baseScopedUsers, selectedRoleFilter, search]);

  // Department lookup for consistent display & sorting
  const deptNameById = useMemo(
    () => new Map(departments.map((d) => [d.id, d.name])),
    [departments]
  );

  const resolvePrimaryDepartmentName = useCallback(
    (user: UniversityUser): string => {
      const managedIds =
        user.managed_department_ids && user.managed_department_ids.length > 0
          ? user.managed_department_ids
          : user.department_ids && user.department_ids.length > 0
          ? user.department_ids
          : user.department_id
          ? [user.department_id]
          : [];
      const resolvedNames = managedIds
        .map((id) => deptNameById.get(id) || id)
        .filter(Boolean);

      if (resolvedNames.length > 0) return resolvedNames[0];
      if (user.departments && user.departments.length > 0) return user.departments[0];
      if (user.department?.name) return user.department.name;
      if (typeof (user as any).department === 'string' && (user as any).department.trim()) {
        return (user as any).department.trim();
      }
      if (user.role === 'IT_ADMIN') return 'Information Technology Services';
      if (user.role === 'ACCOUNTANT') return 'University Finance & Treasury';
      return 'Central Administration';
    },
    [deptNameById]
  );

  const userSortComparators = useMemo(
    () => ({
      name: {
        accessor: (u: UniversityUser) => u.name || '',
        type: 'string' as const,
      },
      title: {
        accessor: (u: UniversityUser) => {
          const cleanTitle =
            u.academic_title && u.academic_title.toLowerCase().trim() !== 'head of department'
              ? u.academic_title.trim()
              : '';
          if (mode === 'hod') {
            const contract =
              u.employment_type === 'PART_TIME' || (u as any).contractType === 'Part-Time'
                ? 'Part-Time'
                : 'Full-Time';
            return cleanTitle ? `${cleanTitle} (${contract})` : '';
          }
          return cleanTitle;
        },
        type: 'string' as const,
      },
      department: {
        accessor: (u: UniversityUser) => resolvePrimaryDepartmentName(u),
        type: 'string' as const,
      },
      role: {
        accessor: (u: UniversityUser) => getEffectiveRoles(u).join(' '),
        type: 'string' as const,
      },
      weeklyCap: {
        accessor: (u: UniversityUser) =>
          u.max_weekly_hours != null ? Number(u.max_weekly_hours) : 8.0,
        type: 'number' as const,
      },
    }),
    [mode, resolvePrimaryDepartmentName]
  );

  const userDefaultSort = useMemo(
    () => ({ key: 'name' as const, direction: 'asc' as const }),
    []
  );

  const handleSortPageReset = useCallback(() => {
    setCurrentPage(1);
  }, []);

  const {
    sortedData: sortedUsers,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredUsers,
    defaultSort: userDefaultSort,
    comparators: userSortComparators,
    onSortChange: handleSortPageReset,
  });

  // Pagination (runs AFTER filtering and sorting)
  const totalPages = Math.ceil(sortedUsers.length / pageSize) || 1;

  React.useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedDept, selectedRoleFilter, selectedStatus, selectedTitle, selectedContract]);

  const paginatedUsers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedUsers.slice(start, start + pageSize);
  }, [sortedUsers, currentPage, pageSize]);

  const handlePageChange = useCallback((nextPage: number) => {
    setCurrentPage(nextPage);
    if (tableCardRef.current) {
      tableCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // Windowed pagination items with smart ellipsis
  const paginationItems = useMemo(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const items: (number | string)[] = [];

    if (currentPage <= 3) {
      for (let i = 1; i <= 4; i++) items.push(i);
      items.push('...');
      items.push(totalPages);
    } else if (currentPage >= totalPages - 2) {
      items.push(1);
      items.push('...');
      for (let i = totalPages - 3; i <= totalPages; i++) items.push(i);
    } else {
      items.push(1);
      items.push('...');
      items.push(currentPage - 1);
      items.push(currentPage);
      items.push(currentPage + 1);
      items.push('...');
      items.push(totalPages);
    }

    return items;
  }, [currentPage, totalPages]);

  const getInitials = (name: string) => {
    if (!name) return 'U';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // Formal institutional role badges (zero neon purple, indigo, or fuchsia)
  const getRoleBadge = (role: UserRole) => {
    switch (role) {
      case 'SUPER_ADMIN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#800020]/10 text-[#800020] border border-[#800020]/20">
            <span className="w-1.5 h-1.5 rounded-full bg-[#800020]" />
            Super Admin
          </span>
        );
      case 'DEAN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#800020]/10 text-[#800020] border border-[#800020]/20">
            <span className="w-1.5 h-1.5 rounded-full bg-[#800020]" />
            Dean
          </span>
        );
      case 'VICE_DEAN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200/80">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-600" />
            Vice Dean
          </span>
        );
      case 'COORDINATOR':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-stone-100 text-stone-800 border border-stone-200">
            <span className="w-1.5 h-1.5 rounded-full bg-stone-600" />
            Coordinator
          </span>
        );
      case 'HOD':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80">
            <Building2 className="w-3 h-3 text-amber-700 shrink-0" />
            Head of Department
          </span>
        );
      case 'ACCOUNTANT':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
            Finance
          </span>
        );
      case 'IT_ADMIN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
            IT Support
          </span>
        );
      case 'TEACHER':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-50 text-slate-600 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            Teacher
          </span>
        );
    }
  };

  const deptFilterOptions: CustomSelectOption[] = useMemo(() => {
    return [
      { value: 'ALL', label: 'All Faculties & Units' },
      ...departments.map((d) => ({
        value: d.id,
        label: d.name,
        badge: d.code || undefined,
      })),
    ];
  }, [departments]);

  const titleFilterOptions: CustomSelectOption[] = useMemo(() => {
    const presentTitles = new Set<string>();
    directoryUsers.forEach((u) => {
      const t = (u.academic_title || (u as any).academicTitle || '').trim();
      if (t && t.toLowerCase() !== 'head of department') {
        presentTitles.add(t);
      }
    });

    const allTitles = [
      ...STANDARD_ACADEMIC_TITLES,
      ...Array.from(presentTitles).filter(
        (pt) => !STANDARD_ACADEMIC_TITLES.some((st) => st.toLowerCase() === pt.toLowerCase())
      ),
    ];

    return [
      { value: 'ALL', label: 'All Academic Titles' },
      ...allTitles.map((t) => {
        const count = directoryUsers.filter((u) => {
          const ut = (u.academic_title || (u as any).academicTitle || '').trim().toLowerCase();
          return ut === t.toLowerCase();
        }).length;
        return {
          value: t,
          label: t,
          badge: count > 0 ? `${count}` : undefined,
        };
      }),
    ];
  }, [directoryUsers]);

  const contractFilterOptions: CustomSelectOption[] = useMemo(() => {
    const ftCount = directoryUsers.filter((u) => {
      const emp = (
        u.employment_type ||
        (u as any).contract_type ||
        (u as any).contractType ||
        ''
      ).toUpperCase();
      return !emp.includes('PART') && emp !== 'PT';
    }).length;
    const ptCount = directoryUsers.filter((u) => {
      const emp = (
        u.employment_type ||
        (u as any).contract_type ||
        (u as any).contractType ||
        ''
      ).toUpperCase();
      return emp.includes('PART') || emp === 'PT';
    }).length;

    return [
      { value: 'ALL', label: 'All Contracts' },
      { value: 'FULL_TIME', label: 'Full-Time', badge: `${ftCount}` },
      { value: 'PART_TIME', label: 'Part-Time', badge: `${ptCount}` },
    ];
  }, [directoryUsers]);

  const statusFilterOptions: CustomSelectOption[] = [
    { value: 'ACTIVE', label: 'Active Staff' },
    { value: 'INACTIVE', label: 'Inactive Staff' },
    { value: 'ALL', label: 'All Records' },
  ];

  // Unified TIU Burgundy active pill helper
  const getQuickPillClass = (isActive: boolean) =>
    `px-3 py-1 rounded-full font-semibold transition-all shrink-0 cursor-pointer tabular-nums ${
      isActive
        ? 'bg-[#800020] text-white shadow-2xs'
        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
    }`;

  // Effective caller is Super Admin only when not simulating a non-Super-Admin role
  const callerIsActiveSuperAdmin =
    Boolean(session.isSuperAdmin) && !session.isSimulating;
  const canRealSuperAdminSimulate = session.realUser?.role === 'SUPER_ADMIN';

  return (
    <div className="space-y-4">
      {/* Search & Filtration Bar */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/80 space-y-3">
        <div className="flex flex-col md:flex-row items-center gap-3">
          {/* Search Input */}
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search faculty name, staff ID, or academic email..."
              className="w-full h-10 pl-9 pr-9 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#800020]/20 focus:border-[#800020] focus:bg-white transition-all"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Department Filter (Admin) or Academic Title Filter (HoD) */}
          <div className="w-full md:w-64">
            {mode === 'hod' ? (
              <CustomSelect
                value={selectedTitle}
                onChange={(val) => {
                  setSelectedTitle(val);
                  setCurrentPage(1);
                }}
                options={titleFilterOptions}
                placeholder="All Academic Titles"
                searchPlaceholder="Filter academic titles..."
                triggerClassName="h-10"
              />
            ) : (
              <CustomSelect
                value={selectedDept}
                onChange={(val) => {
                  setSelectedDept(val);
                  setCurrentPage(1);
                }}
                options={deptFilterOptions}
                placeholder="All Faculties & Units"
                searchPlaceholder="Filter departments..."
                triggerClassName="h-10"
              />
            )}
          </div>

          {/* Status Filter (Admin) or Contract Type Filter (HoD) */}
          <div className="w-full md:w-44">
            {mode === 'hod' ? (
              <CustomSelect
                value={selectedContract}
                onChange={(val) => {
                  setSelectedContract(val);
                  setCurrentPage(1);
                }}
                options={contractFilterOptions}
                placeholder="All Contracts"
                searchable={false}
                triggerClassName="h-10"
              />
            ) : (
              <CustomSelect
                value={selectedStatus}
                onChange={(val) => {
                  setSelectedStatus(val);
                  setCurrentPage(1);
                }}
                options={statusFilterOptions}
                placeholder="Filter status..."
                searchable={false}
                triggerClassName="h-10"
              />
            )}
          </div>
        </div>

        {/* Quick Role Filter Pills — Unified TIU Burgundy Active Style */}
        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 overflow-x-auto text-xs pb-1">
          <span className="text-slate-400 font-bold uppercase text-[10px] tracking-wider shrink-0 mr-1">
            Quick Filters:
          </span>

          <button
            type="button"
            onClick={() => {
              setSelectedRoleFilter('ALL');
              setCurrentPage(1);
            }}
            className={getQuickPillClass(selectedRoleFilter === 'ALL')}
          >
            All Roles ({counts.all})
          </button>

          {(counts.coordinators > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('COORDINATOR');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'COORDINATOR')}
            >
              Coordinators ({counts.coordinators})
            </button>
          )}

          {(counts.deans > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('DEAN');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'DEAN')}
            >
              Deans ({counts.deans})
            </button>
          )}

          {(counts.viceDeans > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('VICE_DEAN');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'VICE_DEAN')}
            >
              Vice Deans ({counts.viceDeans})
            </button>
          )}

          {(counts.hods > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('HOD');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'HOD')}
            >
              HoDs ({counts.hods})
            </button>
          )}

          {(counts.teachers > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('TEACHER');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'TEACHER')}
            >
              Teachers ({counts.teachers})
            </button>
          )}

          {(counts.itAdmins > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('IT_ADMIN');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'IT_ADMIN')}
            >
              IT Support ({counts.itAdmins})
            </button>
          )}

          {(counts.accountants > 0 || !isReadOnly) && (
            <button
              type="button"
              onClick={() => {
                setSelectedRoleFilter('ACCOUNTANT');
                setCurrentPage(1);
              }}
              className={getQuickPillClass(selectedRoleFilter === 'ACCOUNTANT')}
            >
              Accountants ({counts.accountants})
            </button>
          )}
        </div>
      </div>

      {/* Directory Table Container */}
      <div
        ref={tableCardRef}
        className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden scroll-mt-32"
      >
        {/* Table Top Bar */}
        <div className="p-4 px-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="font-headline font-bold text-base text-[#0b1c30]">
              {title || 'Faculty & Staff Directory'}
            </h3>
            <span className="text-[11px] font-mono font-semibold text-slate-500 bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded-full tabular-nums">
              {sortedUsers.length} {sortedUsers.length === 1 ? 'member' : 'staff'}
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/75 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <SortableHeader
                  label="Staff Member"
                  sortKey="name"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 align-middle"
                />
                <SortableHeader
                  label={mode === 'hod' ? 'Academic Title & Contract' : 'Academic Title'}
                  sortKey="title"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 align-middle"
                />
                <SortableHeader
                  label="Department"
                  sortKey="department"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 align-middle"
                />
                <SortableHeader
                  label="Assigned Role"
                  sortKey="role"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 align-middle"
                />
                <SortableHeader
                  label="Weekly Extra Hours Cap"
                  sortKey="weeklyCap"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 align-middle"
                />
                {!isReadOnly && <th className="py-3.5 px-4 text-right align-middle">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={isReadOnly ? 5 : 6} className="py-16 text-center text-slate-400 align-middle">
                    Loading faculty &amp; staff directory...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={isReadOnly ? 5 : 6} className="py-16 text-center align-middle">
                    <div className="flex flex-col items-center justify-center max-w-sm mx-auto space-y-2">
                      <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-1">
                        <Search className="w-5 h-5 text-slate-400" />
                      </div>
                      <p className="font-semibold text-sm text-slate-800">0 Users Found</p>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        No faculty or staff accounts have been loaded or registered yet.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan={isReadOnly ? 5 : 6} className="py-12 text-center text-slate-400 align-middle">
                    No faculty or staff members match your filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((user) => {
                  const managedIds =
                    user.managed_department_ids && user.managed_department_ids.length > 0
                      ? user.managed_department_ids
                      : user.department_ids && user.department_ids.length > 0
                      ? user.department_ids
                      : user.department_id
                      ? [user.department_id]
                      : [];

                  const resolvedNames = managedIds
                    .map((id) => deptNameById.get(id) || id)
                    .filter(Boolean);

                  const displayNames =
                    resolvedNames.length > 0
                      ? resolvedNames
                      : user.departments && user.departments.length > 0
                      ? user.departments
                      : user.department?.name
                      ? [user.department.name]
                      : typeof (user as any).department === 'string' &&
                        (user as any).department.trim()
                      ? [(user as any).department.trim()]
                      : user.role === 'IT_ADMIN'
                      ? ['Information Technology Services']
                      : user.role === 'ACCOUNTANT'
                      ? ['University Finance & Treasury']
                      : ['Central Administration'];

                  const isSelf = isCurrentLoggedOrSimulatedUser(user);
                  const isTargetSuperAdmin = hasRole(user, 'SUPER_ADMIN');
                  const isInactive = user.is_active === false;

                  // Strict client-side guards matching server RBAC
                  const canEditTarget =
                    Boolean(onEditUser) &&
                    !isSelf &&
                    (!isTargetSuperAdmin || callerIsActiveSuperAdmin);
                  const canToggleActiveTarget =
                    Boolean(onToggleActiveUser) &&
                    !isSelf &&
                    !isTargetSuperAdmin;
                  const canDeleteTarget =
                    Boolean(onDeleteUser) &&
                    !isSelf &&
                    !isTargetSuperAdmin;
                  const canSimulateTarget =
                    canRealSuperAdminSimulate && !isSelf && !isTargetSuperAdmin;

                  const rawTitle = (user.academic_title || '').trim();
                  const hasAssignedTitle =
                    Boolean(rawTitle) && rawTitle.toLowerCase() !== 'head of department';
                  const isAcademicRole = hasAnyRole(user, [
                    'TEACHER',
                    'HOD',
                    'DEAN',
                    'VICE_DEAN',
                    'COORDINATOR',
                  ]);
                  const isLegacyTitle =
                    mode === 'admin' &&
                    hasAssignedTitle &&
                    isAcademicRole &&
                    activeTitlesSet !== null &&
                    !activeTitlesSet.has(rawTitle.toLowerCase());

                  const hasOverflowItems =
                    canSimulateTarget || canToggleActiveTarget || canDeleteTarget;

                  return (
                    <tr
                      key={user.id}
                      className={`hover:bg-slate-50/70 transition-colors group ${
                        isInactive ? 'opacity-70 bg-slate-50/40' : ''
                      }`}
                    >
                      {/* Staff Member (Combined Name + Email + You/Inactive tags) */}
                      <td className="py-3 px-4 align-middle">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-semibold text-[11px] border border-slate-200/80 flex items-center justify-center shrink-0">
                            {getInitials(user.name)}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-slate-900 font-semibold text-sm truncate">
                                {user.name}
                              </span>
                              {isSelf && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 leading-none shrink-0">
                                  You
                                </span>
                              )}
                              {isInactive && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 leading-none shrink-0">
                                  Inactive
                                </span>
                              )}
                            </div>
                            <span className="text-slate-500 text-xs font-mono truncate">
                              {user.email}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Academic Title (+ Legacy Title Indicator in Admin mode / Contract in HoD mode) */}
                      <td className="py-3 px-4 align-middle whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          {hasAssignedTitle ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-slate-800 text-xs font-semibold">
                                {rawTitle}
                              </span>
                              {isLegacyTitle && (
                                <span
                                  title={`"${rawTitle}" is not listed in active Academic Rates. Edit this profile to map to an official rate tier.`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/90 leading-none"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                  <span>Legacy</span>
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 font-mono text-xs">— Not Assigned —</span>
                          )}

                          {mode === 'hod' && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border tracking-tight ${
                                user.employment_type === 'PART_TIME' ||
                                (user as any).contractType === 'Part-Time'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                              }`}
                            >
                              {user.employment_type === 'PART_TIME' ||
                              (user as any).contractType === 'Part-Time'
                                ? 'Part-Time'
                                : 'Full-Time'}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Department */}
                      <td className="py-3 px-4 align-middle">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-slate-700 text-xs font-medium">
                            {displayNames[0] || 'Central Administration'}
                          </span>
                          {displayNames.length > 1 && (
                            <span className="text-[11px] text-slate-500 flex items-center gap-1">
                              <span className="text-[10px] text-slate-400 font-semibold tracking-wider uppercase">
                                2nd:
                              </span>{' '}
                              {displayNames[1]}
                            </span>
                          )}
                          {displayNames.length > 2 &&
                            displayNames.slice(2).map((deptName, idx) => (
                              <span
                                key={idx}
                                className="text-[11px] text-slate-500 flex items-center gap-1"
                              >
                                <span className="text-[10px] text-slate-400 font-semibold tracking-wider uppercase">
                                  {idx + 3}rd:
                                </span>{' '}
                                {deptName}
                              </span>
                            ))}
                        </div>
                      </td>

                      {/* Assigned Role */}
                      <td className="py-3 px-4 align-middle whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {getEffectiveRoles(user).map((roleItem) => (
                            <React.Fragment key={roleItem}>
                              {getRoleBadge(roleItem)}
                            </React.Fragment>
                          ))}
                        </div>
                      </td>

                      {/* Weekly Extra Hours Cap */}
                      <td className="py-3 px-4 align-middle whitespace-nowrap">
                        {isAcademicRole ? (
                          <span className="font-mono text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200/80 px-2 py-0.5 rounded inline-block tabular-nums">
                            {user.max_weekly_hours != null
                              ? Number(user.max_weekly_hours).toFixed(1)
                              : '8.0'}{' '}
                            hrs/wk
                          </span>
                        ) : (
                          <span className="text-slate-400 text-xs font-medium">—</span>
                        )}
                      </td>

                      {/* Action: Direct Edit Button + Compact Overflow Menu */}
                      {!isReadOnly && (
                        <td className="py-3 px-4 text-right align-middle whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            {canEditTarget ? (
                              <button
                                type="button"
                                onClick={() => onEditUser?.(user)}
                                title={`Edit ${user.name}`}
                                aria-label={`Edit ${user.name}`}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-transparent hover:border-slate-200 transition-colors cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span
                                title={
                                  isSelf
                                    ? 'Your own role cannot be modified here'
                                    : 'Super Admin account is protected'
                                }
                                className="p-1.5 rounded-lg text-slate-300 inline-flex items-center cursor-not-allowed"
                              >
                                {isTargetSuperAdmin ? (
                                  <Shield className="w-3.5 h-3.5" />
                                ) : (
                                  <Edit2 className="w-3.5 h-3.5" />
                                )}
                              </span>
                            )}

                            {hasOverflowItems && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label={`More actions for ${user.name}`}
                                    className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-1.5 rounded-lg transition-colors cursor-pointer outline-none"
                                  >
                                    <MoreVertical className="w-4 h-4" />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-44">
                                  {canSimulateTarget && (
                                    <DropdownMenuItem
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        session.simulateUser(user);
                                      }}
                                      className="gap-2 cursor-pointer"
                                    >
                                      <Eye className="w-4 h-4" /> Simulate Portal
                                    </DropdownMenuItem>
                                  )}
                                  {canToggleActiveTarget && (
                                    <DropdownMenuItem
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onToggleActiveUser?.(user);
                                      }}
                                      className="gap-2 cursor-pointer"
                                    >
                                      {isInactive ? (
                                        <>
                                          <UserCheck className="w-4 h-4 text-emerald-600" /> Reactivate
                                        </>
                                      ) : (
                                        <>
                                          <UserX className="w-4 h-4 text-amber-600" /> Deactivate
                                        </>
                                      )}
                                    </DropdownMenuItem>
                                  )}
                                  {canDeleteTarget && (
                                    <DropdownMenuItem
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setUserToDelete(user);
                                      }}
                                      className="gap-2 text-rose-600 focus:text-rose-600 focus:bg-rose-50 cursor-pointer"
                                    >
                                      <Trash2 className="w-4 h-4" /> Delete User
                                    </DropdownMenuItem>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar (Hidden when 0 records match; navigation buttons hidden when totalPages <= 1) */}
        {sortedUsers.length > 0 && (
          <div className="px-6 py-3.5 border-t border-slate-200/80 bg-slate-50/40 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <div className="tabular-nums">
              Showing{' '}
              <span className="font-semibold text-slate-800">
                {(currentPage - 1) * pageSize + 1}–
                {Math.min(currentPage * pageSize, sortedUsers.length)}
              </span>{' '}
              of <span className="font-semibold text-slate-800">{sortedUsers.length}</span> staff
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap justify-center">
                <button
                  type="button"
                  onClick={() => handlePageChange(Math.max(1, currentPage - 1))}
                  disabled={currentPage <= 1}
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>

                {paginationItems.map((item, idx) =>
                  item === '...' ? (
                    <span
                      key={`ellipsis-${idx}`}
                      className="h-8 min-w-[2rem] px-1 inline-flex items-center justify-center text-slate-400 font-semibold select-none"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => handlePageChange(item as number)}
                      aria-current={currentPage === item ? 'page' : undefined}
                      className={`h-8 min-w-[2rem] px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer tabular-nums ${
                        currentPage === item
                          ? 'bg-[#800020] border-[#800020] text-white shadow-2xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={() => handlePageChange(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage >= totalPages}
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full max-h-[88vh] overflow-y-auto my-auto border border-slate-200 text-left flex flex-col p-6">
            <div className="flex flex-col items-center text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mb-2 border border-red-100">
                <AlertCircle className="w-8 h-8 text-red-500" />
              </div>
              <h2 className="font-headline text-xl font-bold text-slate-900">Delete User?</h2>
              <p className="text-sm text-slate-500 leading-relaxed">
                Are you sure you want to permanently delete <strong>{userToDelete.name}</strong>?
                This action cannot be undone.
              </p>
            </div>
            <div className="flex gap-3 mt-8 w-full">
              <button
                type="button"
                onClick={() => setUserToDelete(null)}
                className="flex-1 px-5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteUser?.(userToDelete);
                  setUserToDelete(null);
                }}
                className="flex-1 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
