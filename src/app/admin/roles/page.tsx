'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { UserTable } from '@/components/admin/UserTable';
import { EditRoleModal } from '@/components/admin/EditRoleModal';
import { AddUserModal } from '@/components/admin/AddUserModal';
import {
  getUsers,
  getDepartments,
  updateUserRole,
  createSingleUser,
  deleteUser,
} from '@/lib/services/userService';
import { getAcademicRates } from '@/lib/services/rateService';
import { UniversityUser, Department, UserRole } from '@/types/database';
import {
  UserPlus,
  CheckCircle2,
  ShieldAlert,
  AlertCircle,
  Lock,
  ArrowLeft,
} from 'lucide-react';
import { useSession } from '@/lib/context/SessionContext';

export default function SuperAdminRolesPage() {
  const session = useSession();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const currentEffectiveRole = (session.role || session.user?.role || 'TEACHER') as UserRole;
  const sessionChecked =
    Boolean(session.user || session.realUser || session.role) || mounted;
  const isAuthorizedToManageRoles =
    session.isSuperAdmin || (session.hasPermission?.('can_manage_roles') ?? false);

  // Live Directory States (strictly roster & rates metadata — zero payroll spend fetched)
  const [users, setUsers] = useState<UniversityUser[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [activeAcademicTitles, setActiveAcademicTitles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals state
  const [selectedUserForEdit, setSelectedUserForEdit] = useState<UniversityUser | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);

  // Global search input state
  const [globalSearch, setGlobalSearch] = useState('');

  // Toast feedback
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

  // Load faculty directory, departments, and active academic rate titles
  const loadDirectoryUsers = useCallback(async () => {
    try {
      setLoading(true);
      const [fetchedUsers, fetchedDepts, fetchedRates] = await Promise.all([
        getUsers(),
        getDepartments(),
        getAcademicRates().catch(() => []),
      ]);
      setUsers(fetchedUsers);
      setDepartments(fetchedDepts);
      setActiveAcademicTitles(
        (fetchedRates || [])
          .filter((r) => r.is_active !== false && r.title)
          .map((r) => r.title.trim())
      );
    } catch (err) {
      console.error('[Admin Roles] loadDirectoryUsers Error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthorizedToManageRoles) return;
    loadDirectoryUsers();
  }, [isAuthorizedToManageRoles, loadDirectoryUsers]);

  // Handle Edit Role
  const handleOpenEditUser = (user: UniversityUser) => {
    setSelectedUserForEdit(user);
    setIsEditModalOpen(true);
  };

  const handleSaveRole = async (
    userId: string,
    newRole: UserRole,
    departmentId?: string | null,
    academicTitle?: string | null,
    hourlyRate?: number | null,
    departmentIds?: string[] | null,
    departmentNames?: string[] | null,
    managedDepartmentIds?: string[] | null,
    maxWeeklyHours?: number | null,
    managedFacultyId?: string | null,
    roles?: UserRole[] | null
  ) => {
    const res = await updateUserRole(
      userId,
      newRole,
      departmentId,
      academicTitle,
      hourlyRate,
      departmentIds,
      departmentNames,
      managedDepartmentIds,
      maxWeeklyHours,
      {
        id: session.user?.id || null,
        name: session.user?.name || 'Administrator',
        role: session.role || session.user?.role || 'SUPER_ADMIN',
        email: session.user?.email || null,
      },
      managedFacultyId,
      roles
    );
    if (res.success && res.user) {
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, ...res.user } : u))
      );
      loadDirectoryUsers();
      const assignedLabel =
        roles && roles.length > 1 ? roles.join(' + ') : newRole;
      showToast(
        'Staff Role Updated',
        `${res.user.name} is now assigned as ${assignedLabel}${
          academicTitle ? ` (${academicTitle})` : ''
        }${
          departmentNames && departmentNames.length > 0
            ? ` in ${departmentNames.join(', ')}`
            : departmentId
            ? ' in assigned faculty unit'
            : ''
        }.`
      );
    } else {
      const errMsg = res.error || 'Failed to update staff role.';
      showToast('Role Update Failed', errMsg, 'error');
      throw new Error(errMsg);
    }
  };

  // Handle Toggle Active / Deactivate User
  const handleToggleActiveUser = async (target: UniversityUser) => {
    const nextActive = target.is_active === false;
    try {
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          userId: target.id,
          is_active: nextActive,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update account status.');
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, is_active: nextActive } : u))
      );
      showToast(
        nextActive ? 'Account Reactivated' : 'Account Deactivated',
        `${target.name} is now marked as ${nextActive ? 'Active' : 'Inactive'}.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast('Status Update Failed', msg, 'error');
    }
  };

  // Handle Add Single User
  const handleAddUser = async (data: Omit<UniversityUser, 'id' | 'department'>) => {
    const res = await createSingleUser(data);
    if (res.success && res.user) {
      setUsers((prev) => [res.user!, ...prev]);
      loadDirectoryUsers();
      showToast(
        'Faculty Member Added',
        `${res.user.name} has been provisioned and added to the directory.`
      );
    } else {
      const errMsg = res.error || 'Failed to create university user.';
      showToast('Add User Failed', errMsg, 'error');
      throw new Error(errMsg);
    }
  };

  const handleDeleteUser = async (user: UniversityUser) => {
    const res = await deleteUser(user.id);
    if (res.success) {
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      loadDirectoryUsers();
      showToast(
        'User Deleted',
        `${user.name} has been permanently removed from the directory.`
      );
    } else {
      showToast('Delete User Failed', res.error || 'Failed to delete user.', 'error');
    }
  };

  // --------------------------------------------------------------------------
  // STRICT ACCESS BARRIER: IF NOT PERMITTED TO MANAGE ROLES, BLOCK ACCESS!
  // --------------------------------------------------------------------------
  if (sessionChecked && !isAuthorizedToManageRoles) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={currentEffectiveRole} />

        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={session.activeViewLabel || currentEffectiveRole}
          />

          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-red-100/60 rounded-full blur-2xl pointer-events-none" />

              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Role Governance Permission Required
              </div>

              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Role &amp; Permission Access Blocked
              </h1>

              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You are currently signed in with the{' '}
                <strong className="text-slate-900 font-semibold">
                  {session.activeViewLabel || currentEffectiveRole}
                </strong>{' '}
                role. The{' '}
                <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">
                  /admin/roles
                </code>{' '}
                governance route requires the{' '}
                <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">
                  can_manage_roles
                </code>{' '}
                permission.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 border-t border-slate-100">
                <Link
                  href="/"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors shadow-2xs"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-400" />
                  <span>Return to Authorized Portal</span>
                </Link>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // AUTHORIZED VIEW (SUPER_ADMIN OR PERMITTED ROLE)
  // --------------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="superadmin" activeRole={currentEffectiveRole} />

      <div className="portal-content-offset">
        <Header
          breadcrumbCategory="TIU Central Administration"
          breadcrumbPage="User Directory & Roles"
          searchQuery={globalSearch}
          onSearchChange={setGlobalSearch}
          activeViewLabel={
            session.activeViewLabel ||
            (currentEffectiveRole === 'SUPER_ADMIN' ? 'Super Admin' : currentEffectiveRole)
          }
        />

        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Page Header & Action */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                  User Directory &amp; Role Assignment
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 max-w-3xl">
                  Manage staff accounts, provision university roles, and oversee cross-departmental access.
                </p>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsAddUserOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#800020] hover:bg-[#540225] text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Add University User</span>
                </button>
              </div>
            </div>

            {/* Searchable Faculty & Staff Directory Table */}
            <UserTable
              users={users}
              departments={departments}
              activeAcademicTitles={activeAcademicTitles}
              loading={loading}
              onEditUser={handleOpenEditUser}
              onToggleActiveUser={handleToggleActiveUser}
              onDeleteUser={handleDeleteUser}
              onRefresh={loadDirectoryUsers}
            />
          </div>
        </main>
      </div>

      {/* Interactive Modals */}
      <EditRoleModal
        user={selectedUserForEdit}
        departments={departments}
        allUsers={users}
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedUserForEdit(null);
        }}
        onSave={handleSaveRole}
      />

      <AddUserModal
        departments={departments}
        isOpen={isAddUserOpen}
        onClose={() => setIsAddUserOpen(false)}
        onAddUser={handleAddUser}
      />

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-800 animate-in slide-in-from-bottom-5 duration-300">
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
