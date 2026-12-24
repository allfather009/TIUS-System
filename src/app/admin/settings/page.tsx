'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  updateSystemSettings,
  SYSTEM_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  ROLE_TITLES,
} from '@/lib/services/systemSettingsService';
import { getUsers } from '@/lib/services/userService';
import { SystemSettings, UserRole, Faculty } from '@/types/database';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import {
  Globe,
  Save,
  Check,
  Search,
  Users,
  ToggleLeft,
  ToggleRight,
  Loader2,
  Coins,
  UserCog,
  ChevronRight,
  X,
  Shield,
  ShieldAlert,
  LayoutGrid,
  SlidersHorizontal,
  Lock,
  RotateCcw,
  GraduationCap,
  CheckSquare,
  Square,
  AlertTriangle,
} from 'lucide-react';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';

const currencyOptions: CustomSelectOption[] = [
  { value: 'IQD', label: '🇮🇶 IQD — Iraqi Dinar' },
  { value: 'USD', label: '🇺🇸 USD — US Dollar' },
];

const GOVERNED_ROLES: Array<{
  role: UserRole;
  label: string;
  desc: string;
}> = [
  {
    role: 'IT_ADMIN',
    label: 'IT Support Admin',
    desc: 'Technical operations, rates management, imports, and academic structure.',
  },
  {
    role: 'DEAN',
    label: 'Dean',
    desc: 'Faculty executive leadership and college governance.',
  },
  {
    role: 'VICE_DEAN',
    label: 'Vice Dean',
    desc: 'Deputy faculty administrator supporting academic programs.',
  },
  {
    role: 'HOD',
    label: 'Head of Department',
    desc: 'Department curriculum supervision and Tier 1 timesheet approvals.',
  },
  {
    role: 'COORDINATOR',
    label: 'Academic Coordinator',
    desc: 'Academic coordination, scheduling, and student workload planning.',
  },
  {
    role: 'ACCOUNTANT',
    label: 'Finance & Payroll',
    desc: 'University treasury, payroll computations, and currency exchange clearing.',
  },
  {
    role: 'TEACHER',
    label: 'Teacher / Faculty',
    desc: 'Academic instructional staff logging extra teaching and lecture hours.',
  },
];

interface SearchUser {
  id: string;
  name: string;
  email: string;
  role: string;
  academic_title: string | null;
  custom_permissions: Record<string, boolean> | null;
}

interface UnsavedConfirmState {
  title: string;
  message: string;
  onDiscard: () => void;
}

function sameIdSet(a: string[], b: string[]): boolean {
  const normA = Array.from(new Set(a.filter(Boolean))).sort();
  const normB = Array.from(new Set(b.filter(Boolean))).sort();
  if (normA.length !== normB.length) return false;
  return normA.every((val, idx) => val === normB[idx]);
}

function sameBoolMap(
  a: Record<string, boolean> | null | undefined,
  b: Record<string, boolean> | null | undefined
): boolean {
  const mapA = a || {};
  const mapB = b || {};
  const keysA = Object.keys(mapA).filter((k) => typeof mapA[k] === 'boolean');
  const keysB = Object.keys(mapB).filter((k) => typeof mapB[k] === 'boolean');
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => mapA[k] === mapB[k]);
}

function cloneRolePerms(
  source: Record<string, Record<string, boolean>>
): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  for (const [roleKey, perms] of Object.entries(source)) {
    out[roleKey] = { ...(perms || {}) };
  }
  return out;
}

function formatCleanDescription(desc: string): string {
  return desc.replace(/\s*\(\/[^)]+\)\s*$/, '').trim();
}

function formatOverrideSummary(customPerms: Record<string, boolean> | null): {
  count: number;
  summary: string;
} {
  const entries = Object.entries(customPerms || {}).filter(
    ([, val]) => typeof val === 'boolean'
  );
  if (entries.length === 0) {
    return { count: 0, summary: 'No overrides' };
  }
  const labels = entries.map(([key, val]) => {
    const def = SYSTEM_PERMISSIONS.find((p) => p.key === key);
    const title = def?.label || key;
    return `${val ? '+' : '−'}${title}`;
  });
  const preview = labels.slice(0, 3).join(', ');
  const suffix = labels.length > 3 ? ` (+${labels.length - 3} more)` : '';
  return {
    count: entries.length,
    summary: `${entries.length} override${entries.length === 1 ? '' : 's'}: ${preview}${suffix}`,
  };
}

export default function AdminSettingsPage() {
  const session = useSession();

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<{
    title: string;
    desc: string;
    isError?: boolean;
  } | null>(null);

  const showToast = useCallback((title: string, desc: string, isError = false) => {
    setToastMessage({ title, desc, isError });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  }, []);

  // Top-level page tab: 'general' vs 'permissions'
  const [activeTopTab, setActiveTopTab] = useState<'general' | 'permissions'>('general');

  // Unsaved-changes confirmation modal
  const [unsavedConfirm, setUnsavedConfirm] = useState<UnsavedConfirmState | null>(null);

  // Settings state
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [loading, setLoading] = useState(true);

  // Currency card state
  const [currency, setCurrency] = useState<'USD' | 'IQD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState<number>(150000);
  const [isSavingCurrency, setIsSavingCurrency] = useState(false);
  const [currencySaved, setCurrencySaved] = useState(false);

  // Acting Dean Coverage state
  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [actingDeanCoverageEnabled, setActingDeanCoverageEnabled] = useState(false);
  const [actingDeanCoveredFacultyIds, setActingDeanCoveredFacultyIds] = useState<string[]>([]);
  const [savedActingDean, setSavedActingDean] = useState<{
    enabled: boolean;
    facultyIds: string[];
  }>({ enabled: false, facultyIds: [] });
  const [isSavingActingDean, setIsSavingActingDean] = useState(false);
  const [actingDeanSaved, setActingDeanSaved] = useState(false);

  // Permission Governance sub-tabs: 'roles' vs 'users'
  const [activeGovernanceTab, setActiveGovernanceTab] = useState<'roles' | 'users'>('roles');

  // Role-Level Permissions state
  const [selectedRole, setSelectedRole] = useState<UserRole>('IT_ADMIN');
  const [rolePermissions, setRolePermissions] = useState<Record<string, Record<string, boolean>>>(
    () => cloneRolePerms(DEFAULT_ROLE_PERMISSIONS)
  );
  const [savedRolePermissions, setSavedRolePermissions] = useState<
    Record<string, Record<string, boolean>>
  >(() => cloneRolePerms(DEFAULT_ROLE_PERMISSIONS));
  const [isSavingRolePerms, setIsSavingRolePerms] = useState(false);
  const [rolePermsSaved, setRolePermsSaved] = useState(false);

  // User-Level Overrides state
  const [userSearch, setUserSearch] = useState('');
  const [searchResults, setSearchResults] = useState<SearchUser[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedUser, setSelectedUser] = useState<SearchUser | null>(null);
  const [userPermissions, setUserPermissions] = useState<Record<string, boolean>>({});
  const [isSavingUserPerms, setIsSavingUserPerms] = useState(false);
  const [userPermsSaved, setUserPermsSaved] = useState(false);

  // Active Individual Overrides list state
  const [overriddenUsers, setOverriddenUsers] = useState<SearchUser[]>([]);
  const [loadingOverriddenUsers, setLoadingOverriddenUsers] = useState(false);
  const [revertingUserId, setRevertingUserId] = useState<string | null>(null);

  // Authorization checks
  const activeRole = session.user?.role || session.role;
  const isAuthorizedToManageSettings =
    session.isSuperAdmin ||
    activeRole === 'SUPER_ADMIN' ||
    session.hasPermission?.('can_manage_settings') ||
    session.user?.custom_permissions?.['can_manage_settings'] === true;

  const canManageCurrency =
    session.isSuperAdmin ||
    activeRole === 'SUPER_ADMIN' ||
    (session.hasPermission?.('can_manage_currency') ?? false);

  // Load settings with strict no-store cache, abort cleanup, and transient-error retry (R5)
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function fetchSettingsWithRetry(): Promise<Response> {
      try {
        return await fetch('/api/system-settings', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
      } catch (firstErr) {
        if (controller.signal.aborted || !active) throw firstErr;
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (controller.signal.aborted || !active) throw firstErr;
        return await fetch('/api/system-settings', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
      }
    }

    async function load() {
      setLoading(true);
      try {
        const [settingsRes, hierarchyRes] = await Promise.allSettled([
          fetchSettingsWithRetry(),
          getHierarchyData(),
        ]);

        if (!active || controller.signal.aborted) return;

        if (hierarchyRes.status === 'fulfilled' && hierarchyRes.value?.faculties) {
          setFaculties(hierarchyRes.value.faculties);
        } else if (hierarchyRes.status === 'rejected') {
          console.warn('Failed to load academic hierarchy on mount:', hierarchyRes.reason);
        }

        if (settingsRes.status === 'fulfilled') {
          const res = settingsRes.value;
          if (res.ok) {
            const json = await res.json();
            if (!active || controller.signal.aborted) return;
            if (json.success && json.data) {
              const data = json.data;
              setSettings(data);
              if (data.base_currency) setCurrency(data.base_currency);
              if (data.exchange_rate) setExchangeRate(data.exchange_rate);

              const enabledVal = Boolean(data.acting_dean_coverage_enabled);
              const facIdsVal = Array.isArray(data.acting_dean_covered_faculty_ids)
                ? data.acting_dean_covered_faculty_ids
                : [];
              setActingDeanCoverageEnabled(enabledVal);
              setActingDeanCoveredFacultyIds(facIdsVal);
              setSavedActingDean({ enabled: enabledVal, facultyIds: [...facIdsVal] });

              const merged: Record<string, Record<string, boolean>> = {};
              for (const [r, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
                merged[r] = { ...perms };
              }
              if (data.role_permissions && typeof data.role_permissions === 'object') {
                for (const [r, perms] of Object.entries(data.role_permissions)) {
                  merged[r] = {
                    ...(merged[r] || (DEFAULT_ROLE_PERMISSIONS as Record<string, Record<string, boolean>>)[r] || {}),
                    ...(perms as Record<string, boolean>),
                  };
                }
              }
              setRolePermissions(cloneRolePerms(merged));
              setSavedRolePermissions(cloneRolePerms(merged));
            }
          } else {
            console.warn('Failed to load system settings:', res.status, res.statusText);
            showToast(
              'Unable to load settings',
              `Server returned ${res.status}. Please refresh the page.`,
              true
            );
          }
        } else {
          const reason = settingsRes.reason as { name?: string } | undefined;
          if (reason?.name !== 'AbortError' && active && !controller.signal.aborted) {
            console.warn('Failed to load system settings on mount:', reason);
            showToast(
              'Connection issue',
              'Could not reach system settings service. Please refresh to retry.',
              true
            );
          }
        }
      } catch (err: unknown) {
        const name = (err as { name?: string } | null)?.name;
        if (name !== 'AbortError' && active && !controller.signal.aborted) {
          console.warn('Failed to load system settings on mount:', err);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [showToast]);

  // Fetch Active Individual Overrides list when User-Level Overrides tab is visible and search is empty
  const fetchOverriddenUsers = useCallback(async (signal?: AbortSignal) => {
    setLoadingOverriddenUsers(true);
    try {
      const res = await fetch('/api/user-permissions?overridesOnly=true', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      if (!res.ok) return;
      const json = await res.json();
      if (signal?.aborted) return;
      if (json.success && Array.isArray(json.data)) {
        setOverriddenUsers(json.data as SearchUser[]);
      }
    } catch (err: unknown) {
      const name = (err as { name?: string } | null)?.name;
      if (name !== 'AbortError') {
        console.warn('Failed to load active individual overrides:', err);
      }
    } finally {
      if (!signal?.aborted) {
        setLoadingOverriddenUsers(false);
      }
    }
  }, []);

  useEffect(() => {
    if (
      loading ||
      !isAuthorizedToManageSettings ||
      activeTopTab !== 'permissions' ||
      activeGovernanceTab !== 'users' ||
      userSearch.trim() !== ''
    ) {
      return;
    }

    const controller = new AbortController();
    fetchOverriddenUsers(controller.signal);
    return () => controller.abort();
  }, [
    loading,
    isAuthorizedToManageSettings,
    activeTopTab,
    activeGovernanceTab,
    userSearch,
    fetchOverriddenUsers,
  ]);

  // Dirty flags per section
  const currencyDirty = useMemo(() => {
    if (!settings) return false;
    return settings.base_currency !== currency || settings.exchange_rate !== exchangeRate;
  }, [settings, currency, exchangeRate]);

  const actingDeanDirty = useMemo(() => {
    return (
      actingDeanCoverageEnabled !== savedActingDean.enabled ||
      !sameIdSet(actingDeanCoveredFacultyIds, savedActingDean.facultyIds)
    );
  }, [actingDeanCoverageEnabled, actingDeanCoveredFacultyIds, savedActingDean]);

  const rolePermsDirty = useMemo(() => {
    const staged = rolePermissions[selectedRole] || DEFAULT_ROLE_PERMISSIONS[selectedRole] || {};
    const saved =
      savedRolePermissions[selectedRole] || DEFAULT_ROLE_PERMISSIONS[selectedRole] || {};
    return SYSTEM_PERMISSIONS.some((p) => Boolean(staged[p.key]) !== Boolean(saved[p.key]));
  }, [rolePermissions, savedRolePermissions, selectedRole]);

  const userPermsDirty = useMemo(() => {
    if (!selectedUser) return false;
    return !sameBoolMap(userPermissions, selectedUser.custom_permissions || {});
  }, [selectedUser, userPermissions]);

  const generalDirty = currencyDirty || actingDeanDirty;
  const permissionsDirty = rolePermsDirty || userPermsDirty;

  // Discard helpers for confirmation modal
  const discardGeneralChanges = useCallback(() => {
    if (settings) {
      if (settings.base_currency) setCurrency(settings.base_currency);
      if (settings.exchange_rate) setExchangeRate(settings.exchange_rate);
    }
    setActingDeanCoverageEnabled(savedActingDean.enabled);
    setActingDeanCoveredFacultyIds([...savedActingDean.facultyIds]);
    setCurrencySaved(false);
    setActingDeanSaved(false);
  }, [settings, savedActingDean]);

  const discardRoleChanges = useCallback(() => {
    setRolePermissions((prev) => ({
      ...prev,
      [selectedRole]: {
        ...(savedRolePermissions[selectedRole] || DEFAULT_ROLE_PERMISSIONS[selectedRole] || {}),
      },
    }));
    setRolePermsSaved(false);
  }, [selectedRole, savedRolePermissions]);

  const discardUserChanges = useCallback(() => {
    if (selectedUser) {
      setUserPermissions({ ...(selectedUser.custom_permissions || {}) });
    } else {
      setUserPermissions({});
    }
    setUserPermsSaved(false);
  }, [selectedUser]);

  // Guarded navigation handlers
  const handleSwitchTopTab = (nextTab: 'general' | 'permissions') => {
    if (nextTab === activeTopTab) return;
    if (activeTopTab === 'general' && generalDirty) {
      const dirtyNames = [
        currencyDirty ? 'Localization & Currency Preferences' : null,
        actingDeanDirty ? 'Acting Dean Coverage' : null,
      ]
        .filter(Boolean)
        .join(' and ');
      setUnsavedConfirm({
        title: 'Unsaved Changes',
        message: `You have unsaved changes in ${dirtyNames}. Discard those edits and switch to Roles & Permissions?`,
        onDiscard: () => {
          discardGeneralChanges();
          setActiveTopTab(nextTab);
        },
      });
      return;
    }
    if (activeTopTab === 'permissions' && permissionsDirty) {
      const dirtyNames = [
        rolePermsDirty ? 'Role-Level Permissions' : null,
        userPermsDirty ? 'User-Level Overrides' : null,
      ]
        .filter(Boolean)
        .join(' and ');
      setUnsavedConfirm({
        title: 'Unsaved Changes',
        message: `You have unsaved changes in ${dirtyNames}. Discard those edits and switch to General & Coverage?`,
        onDiscard: () => {
          discardRoleChanges();
          discardUserChanges();
          setActiveTopTab(nextTab);
        },
      });
      return;
    }
    setActiveTopTab(nextTab);
  };

  const handleSwitchGovernanceTab = (nextSubTab: 'roles' | 'users') => {
    if (nextSubTab === activeGovernanceTab) return;
    if (activeGovernanceTab === 'roles' && rolePermsDirty) {
      const roleLabel = GOVERNED_ROLES.find((r) => r.role === selectedRole)?.label || selectedRole;
      setUnsavedConfirm({
        title: 'Unsaved Role Permission Changes',
        message: `You have unsaved permission changes for ${roleLabel}. Discard them and switch to User-Level Overrides?`,
        onDiscard: () => {
          discardRoleChanges();
          setActiveGovernanceTab(nextSubTab);
        },
      });
      return;
    }
    if (activeGovernanceTab === 'users' && userPermsDirty && selectedUser) {
      setUnsavedConfirm({
        title: 'Unsaved User Override Changes',
        message: `You have unsaved permission overrides for ${selectedUser.name}. Discard them and switch to Role-Level Permissions?`,
        onDiscard: () => {
          discardUserChanges();
          setActiveGovernanceTab(nextSubTab);
        },
      });
      return;
    }
    setActiveGovernanceTab(nextSubTab);
  };

  const handleSelectRole = (nextRole: UserRole) => {
    if (nextRole === selectedRole) return;
    if (rolePermsDirty) {
      const currentLabel =
        GOVERNED_ROLES.find((r) => r.role === selectedRole)?.label || selectedRole;
      const nextLabel = GOVERNED_ROLES.find((r) => r.role === nextRole)?.label || nextRole;
      setUnsavedConfirm({
        title: 'Unsaved Role Permission Changes',
        message: `You have unsaved changes for ${currentLabel}. Discard them and switch to ${nextLabel}?`,
        onDiscard: () => {
          discardRoleChanges();
          setSelectedRole(nextRole);
          setRolePermsSaved(false);
        },
      });
      return;
    }
    setSelectedRole(nextRole);
    setRolePermsSaved(false);
  };

  const applySelectUser = (user: SearchUser) => {
    setSelectedUser(user);
    setUserPermissions({ ...(user.custom_permissions || {}) });
    setSearchResults([]);
    setUserSearch('');
    setUserPermsSaved(false);
  };

  const handleSelectUser = (user: SearchUser) => {
    if (selectedUser && selectedUser.id === user.id) {
      setSearchResults([]);
      setUserSearch('');
      return;
    }
    if (selectedUser && userPermsDirty) {
      setUnsavedConfirm({
        title: 'Unsaved User Override Changes',
        message: `You have unsaved permission overrides for ${selectedUser.name}. Discard them and load ${user.name}?`,
        onDiscard: () => {
          applySelectUser(user);
        },
      });
      return;
    }
    applySelectUser(user);
  };

  const handleCloseSelectedUser = () => {
    if (userPermsDirty && selectedUser) {
      setUnsavedConfirm({
        title: 'Unsaved User Override Changes',
        message: `You have unsaved permission overrides for ${selectedUser.name}. Discard them and close this panel?`,
        onDiscard: () => {
          setSelectedUser(null);
          setUserPermissions({});
          setUserPermsSaved(false);
        },
      });
      return;
    }
    setSelectedUser(null);
    setUserPermissions({});
    setUserPermsSaved(false);
  };

  // Save Currency Settings
  const handleSaveCurrency = async () => {
    if (!settings || !canManageCurrency) return;
    setIsSavingCurrency(true);
    const success = await updateSystemSettings({
      base_currency: currency,
      exchange_rate: exchangeRate,
      iqd_cash_rounding_step: 250,
    });
    if (success) {
      setSettings({
        ...settings,
        base_currency: currency,
        exchange_rate: exchangeRate,
        iqd_cash_rounding_step: 250,
      });
      setCurrencySaved(true);
      setTimeout(() => setCurrencySaved(false), 3000);
      showToast('Success', 'Currency settings saved successfully.');
    } else {
      showToast('Error', 'Failed to save currency preferences.', true);
    }
    setIsSavingCurrency(false);
  };

  // Save Acting Dean Coverage
  const handleSaveActingDeanCoverage = async () => {
    setIsSavingActingDean(true);
    try {
      const ok = await updateSystemSettings({
        acting_dean_coverage_enabled: actingDeanCoverageEnabled,
        acting_dean_covered_faculty_ids: actingDeanCoveredFacultyIds,
      });
      if (ok) {
        const snapshot = {
          enabled: actingDeanCoverageEnabled,
          facultyIds: [...actingDeanCoveredFacultyIds],
        };
        setSavedActingDean(snapshot);
        setSettings((prev) =>
          prev
            ? {
                ...prev,
                acting_dean_coverage_enabled: snapshot.enabled,
                acting_dean_covered_faculty_ids: snapshot.facultyIds,
              }
            : prev
        );
        setActingDeanSaved(true);
        setTimeout(() => setActingDeanSaved(false), 3000);
        showToast(
          'Acting Dean Coverage Saved',
          actingDeanCoverageEnabled
            ? `Interim coverage active for ${actingDeanCoveredFacultyIds.length} faculty unit(s). Coordinator can now endorse on behalf of absent Deans.`
            : 'Acting Dean coverage is now deactivated university-wide.'
        );
      } else {
        showToast('Error', 'Failed to save Acting Dean coverage settings.', true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred.';
      showToast('Error', msg, true);
    } finally {
      setIsSavingActingDean(false);
    }
  };

  const toggleCoveredFaculty = (facultyId: string) => {
    setActingDeanCoveredFacultyIds((prev) =>
      prev.includes(facultyId) ? prev.filter((id) => id !== facultyId) : [...prev, facultyId]
    );
    setActingDeanSaved(false);
  };

  const handleSelectAllFaculties = () => {
    if (actingDeanCoveredFacultyIds.length === faculties.length) {
      setActingDeanCoveredFacultyIds([]);
    } else {
      setActingDeanCoveredFacultyIds(faculties.map((f) => f.id));
    }
    setActingDeanSaved(false);
  };

  // Stage Role Permission toggle locally (no auto-save)
  const handleToggleRolePerm = (key: string) => {
    const currentRoleObj =
      rolePermissions[selectedRole] || DEFAULT_ROLE_PERMISSIONS[selectedRole] || {};
    const currentVal = Boolean(currentRoleObj[key]);
    const updatedRoleObj = {
      ...currentRoleObj,
      [key]: !currentVal,
    };
    setRolePermissions((prev) => ({
      ...prev,
      [selectedRole]: updatedRoleObj,
    }));
    setRolePermsSaved(false);
  };

  // Save staged Role Permissions
  const handleSaveRolePerms = async () => {
    setIsSavingRolePerms(true);
    try {
      const res = await fetch('/api/system-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: selectedRole, role_permissions: rolePermissions }),
      });
      const json = await res.json();

      if (res.ok && json.success) {
        setSavedRolePermissions(cloneRolePerms(rolePermissions));
        setRolePermsSaved(true);
        setTimeout(() => setRolePermsSaved(false), 3000);
        await session.refreshPermissions();
        const roleLabel =
          GOVERNED_ROLES.find((r) => r.role === selectedRole)?.label || selectedRole;
        showToast(
          'Permissions Saved',
          `Role-level permissions for ${roleLabel} saved to database successfully.`
        );
      } else {
        const err = json.error || 'Failed to update role permissions in database.';
        showToast('Database Error', err, true);
      }
    } catch (err: unknown) {
      console.error('Save role permissions error:', err);
      const msg =
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while saving role permissions.';
      showToast('Error', msg, true);
    } finally {
      setIsSavingRolePerms(false);
    }
  };

  // Reset selected role to system defaults and persist to database
  const handleResetRoleDefaults = async () => {
    const defaults = DEFAULT_ROLE_PERMISSIONS[selectedRole] || {};
    const updatedRolePermissions = {
      ...rolePermissions,
      [selectedRole]: { ...defaults },
    };
    setRolePermissions(updatedRolePermissions);
    setIsSavingRolePerms(true);

    try {
      const res = await fetch('/api/system-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: selectedRole, role_permissions: updatedRolePermissions }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setSavedRolePermissions(cloneRolePerms(updatedRolePermissions));
        setRolePermsSaved(true);
        setTimeout(() => setRolePermsSaved(false), 2500);
        await session.refreshPermissions();
        const roleLabel =
          GOVERNED_ROLES.find((r) => r.role === selectedRole)?.label || selectedRole;
        showToast('Defaults Restored', `Restored default baseline permissions for ${roleLabel}.`);
      } else {
        showToast('Database Error', json.error || 'Failed to reset defaults in database.', true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to reset defaults.';
      showToast('Error', msg, true);
    } finally {
      setIsSavingRolePerms(false);
    }
  };

  // Search users with debounce for User-Level Overrides
  const searchUsers = useCallback(async (q: string) => {
    if (!q.trim()) {
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const res = await fetch(`/api/user-permissions?q=${encodeURIComponent(q.trim())}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data) && json.data.length > 0) {
          setSearchResults(json.data as SearchUser[]);
          setIsSearching(false);
          return;
        }
      }

      const allUsers = await getUsers();
      const filtered = allUsers
        .filter(
          (u) =>
            u.name.toLowerCase().includes(q.toLowerCase()) ||
            u.email.toLowerCase().includes(q.toLowerCase())
        )
        .slice(0, 5);
      setSearchResults(filtered as unknown as SearchUser[]);
    } catch (err) {
      console.error('User search error:', err);
    }
    setIsSearching(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => searchUsers(userSearch), 300);
    return () => clearTimeout(timer);
  }, [userSearch, searchUsers]);

  // Stage User Override toggle locally (no auto-save)
  const handleToggleUserPerm = (key: string) => {
    if (!selectedUser) return;
    const isExplicit = typeof userPermissions[key] === 'boolean';
    const userRole = (selectedUser.role as UserRole) || 'TEACHER';
    const roleBaseline =
      savedRolePermissions[userRole]?.[key] ??
      rolePermissions[userRole]?.[key] ??
      DEFAULT_ROLE_PERMISSIONS[userRole]?.[key] ??
      false;
    const currentEffective = isExplicit ? Boolean(userPermissions[key]) : roleBaseline;
    const nextVal = !currentEffective;

    const updatedUserPermissions = { ...userPermissions };
    if (nextVal === roleBaseline) {
      delete updatedUserPermissions[key];
    } else {
      updatedUserPermissions[key] = nextVal;
    }

    setUserPermissions(updatedUserPermissions);
    setUserPermsSaved(false);
  };

  // Save staged User Overrides
  const handleSaveUserPerms = async () => {
    if (!selectedUser) return;
    setIsSavingUserPerms(true);
    try {
      const res = await fetch('/api/user-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: selectedUser.id,
          custom_permissions: userPermissions,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        const cleanCopy = { ...userPermissions };
        setSelectedUser({ ...selectedUser, custom_permissions: cleanCopy });
        setUserPermsSaved(true);
        setTimeout(() => setUserPermsSaved(false), 3000);
        await session.refreshPermissions();
        if (userSearch.trim() === '') {
          await fetchOverriddenUsers();
        }
        showToast(
          'Success',
          `Permissions successfully persisted to database for ${selectedUser.name || 'User'}.`
        );
      } else {
        const errorMsg = json.error || 'Failed to update user permissions in database.';
        showToast('Database Error', errorMsg, true);
      }
    } catch (err: unknown) {
      console.error('Save user perms error:', err);
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred.';
      showToast('Error', msg, true);
    } finally {
      setIsSavingUserPerms(false);
    }
  };

  // Shared helper to clear overrides for any user (from selected panel or Active Individual Overrides list)
  const executeClearUserOverrides = async (targetUser: SearchUser) => {
    setRevertingUserId(targetUser.id);
    try {
      const res = await fetch('/api/user-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: targetUser.id,
          custom_permissions: {},
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setOverriddenUsers((prev) => prev.filter((u) => u.id !== targetUser.id));
        if (selectedUser?.id === targetUser.id) {
          setSelectedUser({ ...selectedUser, custom_permissions: {} });
          setUserPermissions({});
          setUserPermsSaved(true);
          setTimeout(() => setUserPermsSaved(false), 2500);
        }
        await session.refreshPermissions();
        const roleLabel = ROLE_TITLES[targetUser.role] || targetUser.role;
        showToast(
          'Overrides Cleared',
          `Removed all individual overrides for ${targetUser.name}. Now inheriting 100% from ${roleLabel}.`
        );
      } else {
        showToast('Database Error', json.error || 'Failed to reset user overrides.', true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred.';
      showToast('Error', msg, true);
    } finally {
      setRevertingUserId(null);
    }
  };

  const handleResetUserPerms = async () => {
    if (!selectedUser) return;
    setIsSavingUserPerms(true);
    try {
      await executeClearUserOverrides(selectedUser);
    } finally {
      setIsSavingUserPerms(false);
    }
  };

  const handleRevertOverriddenUser = (targetUser: SearchUser) => {
    if (selectedUser && userPermsDirty) {
      setUnsavedConfirm({
        title: 'Unsaved User Override Changes',
        message: `You have unsaved changes for ${selectedUser.name}. Discard those edits and revert ${targetUser.name} to role defaults?`,
        onDiscard: () => {
          discardUserChanges();
          void executeClearUserOverrides(targetUser);
        },
      });
      return;
    }
    void executeClearUserOverrides(targetUser);
  };

  // Categorized permissions
  const adminModules = SYSTEM_PERMISSIONS.filter((p) => p.category === 'admin_modules');
  const operationalPrivileges = SYSTEM_PERMISSIONS.filter((p) => p.category === 'operational');

  const currentRolePerms =
    rolePermissions[selectedRole] || DEFAULT_ROLE_PERMISSIONS[selectedRole] || {};
  const currentRoleInfo = GOVERNED_ROLES.find((r) => r.role === selectedRole);

  const effectivePerUsd =
    Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate / 100 : 0;

  // In-page access barrier if not authorized
  if (!loading && !isAuthorizedToManageSettings) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole || undefined} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={session.activeViewLabel}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Clearance Required
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                System Settings Access Blocked
              </h1>
              <p className="text-sm text-slate-500 max-w-md mx-auto mb-6">
                You do not possess the required clearance (
                <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">
                  can_manage_settings
                </code>
                ) to configure global application settings.
              </p>
              <Link
                href="/admin/structure"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all"
              >
                Return to Academic Structure
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="settings" activeRole={activeRole || 'SUPER_ADMIN'} />

      <div className="portal-content-offset flex flex-col min-h-screen">
        <Header
          breadcrumbCategory="TIU Central Administration"
          breadcrumbPage="System Settings"
          activeViewLabel={session.activeViewLabel}
        />

        <main
          className={`w-full flex-1 ${
            session.isSimulating ? 'pt-32' : 'pt-20'
          } pb-16 px-3 sm:px-6 lg:px-8`}
        >
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Page Header */}
            <div className="space-y-4">
              <div>
                <h2 className="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-[#0b1c30]">
                  System Settings
                </h2>
                <p className="text-sm text-slate-500 mt-1 max-w-3xl">
                  Manage global application preferences, currency clearing rates, and university
                  role &amp; user permission governance.
                </p>
              </div>

              {/* Formal Two-Tab TIU Burgundy Pill Navigation */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-2 shadow-2xs inline-flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSwitchTopTab('general')}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeTopTab === 'general'
                      ? 'bg-[#540225] text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/80'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>General &amp; Coverage</span>
                  {generalDirty && (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        activeTopTab === 'general' ? 'bg-amber-300' : 'bg-amber-500'
                      }`}
                      title="Unsaved changes"
                    />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchTopTab('permissions')}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeTopTab === 'permissions'
                      ? 'bg-[#540225] text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/80'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>Roles &amp; Permissions</span>
                  {permissionsDirty && (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        activeTopTab === 'permissions' ? 'bg-amber-300' : 'bg-amber-500'
                      }`}
                      title="Unsaved changes"
                    />
                  )}
                </button>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center gap-3 text-slate-400 py-16 justify-center">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-sm font-medium">Loading system settings...</span>
              </div>
            ) : activeTopTab === 'general' ? (
              <div className="space-y-6">
                {/* ─────── CARD 1: LOCALIZATION & CURRENCY ─────── */}
                <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                  <div className="p-6 border-b border-slate-100 flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 border border-emerald-100">
                      <Globe className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                        Localization &amp; Currency Preferences
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Configure the primary base currency and system-wide exchange rate. All
                        portals will reflect these values.
                      </p>
                    </div>
                  </div>

                  <div className="p-6 space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-2xl">
                      {/* Currency Selector */}
                      <div className="grid gap-2">
                        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                          Global Base Currency
                        </label>
                        <div className="w-full">
                          <CustomSelect
                            value={currency}
                            onChange={(val) => {
                              setCurrency(val as 'USD' | 'IQD');
                              setCurrencySaved(false);
                            }}
                            options={currencyOptions}
                            placeholder="Select Base Currency..."
                            searchable={false}
                            disabled={!canManageCurrency}
                            triggerClassName="h-10 text-sm font-semibold"
                          />
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Determines whether monetary values default to IQD or USD system-wide
                          across all portals.
                        </p>
                      </div>

                      {/* Exchange Rate */}
                      <div className="grid gap-2">
                        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                          System Exchange Rate
                        </label>
                        <div className="relative w-full">
                          <Coins className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                          <input
                            type="number"
                            value={exchangeRate}
                            disabled={!canManageCurrency}
                            readOnly={!canManageCurrency}
                            onChange={(e) => {
                              setExchangeRate(Number(e.target.value));
                              setCurrencySaved(false);
                            }}
                            className={`w-full h-10 pl-10 pr-24 rounded-xl border border-slate-200 text-sm font-bold font-mono focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 transition-all ${
                              !canManageCurrency
                                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                : 'bg-white text-slate-800'
                            }`}
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
                            IQD / $100
                          </span>
                        </div>

                        {/* Live Exchange Rate Preview (R2) */}
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-slate-700">
                            Effective rate:{' '}
                            <span className="font-mono font-bold text-[#540225]">
                              1 USD ={' '}
                              {effectivePerUsd.toLocaleString('en-US', {
                                maximumFractionDigits: 2,
                              })}{' '}
                              IQD
                            </span>
                          </p>
                          {exchangeRate > 0 && exchangeRate < 50000 && (
                            <p className="text-[11px] font-medium text-amber-700 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>
                                Check value: rates are entered per $100 USD (e.g., 150,000 for 1,500
                                IQD/USD).
                              </span>
                            </p>
                          )}
                        </div>

                        <p className="text-[11px] text-slate-400">
                          Central Bank clearing rate used to convert USD base values to Iraqi Dinar
                          equivalents.
                        </p>
                      </div>
                    </div>

                    {/* Right-aligned Save Currency Footer */}
                    <div className="pt-4 flex items-center justify-between gap-4 border-t border-slate-100">
                      <div className="text-[11px] text-slate-500">
                        {!canManageCurrency && (
                          <span>
                            Read-only: editing requires the{' '}
                            <strong className="text-slate-700">Manage Currency &amp; Rates</strong>{' '}
                            permission.
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveCurrency}
                        disabled={!currencyDirty || isSavingCurrency || !canManageCurrency}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed bg-[#540225] hover:bg-[#721c3b] text-white cursor-pointer"
                      >
                        {isSavingCurrency ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : currencySaved ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isSavingCurrency
                            ? 'Saving...'
                            : currencySaved
                            ? 'Saved ✓'
                            : 'Save Currency Settings'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* ─────── CARD 2: ACTING DEAN COVERAGE (ABSENT DEAN OVERRIDE) ─────── */}
                <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                  <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 rounded-xl bg-[#540225]/10 text-[#540225] flex items-center justify-center shrink-0 border border-[#540225]/20">
                        <GraduationCap className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                            Acting Dean Coverage (Absent Dean Override)
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide border ${
                              actingDeanCoverageEnabled
                                ? 'bg-[#540225]/10 text-[#540225] border-[#540225]/20'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {actingDeanCoverageEnabled ? 'Interim Coverage Active' : 'Deactivated'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
                          When a Faculty Dean is on leave or absent, grant the Central Academic
                          Coordinator interim authority to review and endorse Stage 1 timesheet
                          submissions for designated faculties.
                        </p>
                      </div>
                    </div>

                    {/* Master Toggle */}
                    <div className="flex items-center gap-3 self-start md:self-auto bg-slate-50 px-4 py-2 rounded-xl border border-slate-200">
                      <span className="text-xs font-bold text-slate-700">
                        {actingDeanCoverageEnabled
                          ? 'Interim Coverage ON'
                          : 'Interim Coverage OFF'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActingDeanCoverageEnabled(!actingDeanCoverageEnabled);
                          setActingDeanSaved(false);
                        }}
                        className="cursor-pointer"
                        aria-label="Toggle Acting Dean Coverage"
                      >
                        {actingDeanCoverageEnabled ? (
                          <ToggleRight className="w-8 h-8 text-[#540225]" />
                        ) : (
                          <ToggleLeft className="w-8 h-8 text-slate-300 hover:text-slate-400" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="p-6 space-y-6">
                    {/* Faculty Jurisdiction Checkboxes */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <label className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                            Designated Covered Faculties
                          </label>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Select which faculties are covered by the Academic Coordinator during
                            Dean absence.
                          </p>
                        </div>
                        {faculties.length > 0 && (
                          <button
                            type="button"
                            onClick={handleSelectAllFaculties}
                            className="text-xs font-semibold text-[#540225] hover:text-[#721c3b] transition-colors cursor-pointer px-2.5 py-1 rounded-lg hover:bg-[#540225]/5"
                          >
                            {actingDeanCoveredFacultyIds.length === faculties.length
                              ? 'Deselect All'
                              : 'Select All'}
                          </button>
                        )}
                      </div>

                      {faculties.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                          No faculties configured in the academic structure yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {faculties.map((fac) => {
                            const isCovered = actingDeanCoveredFacultyIds.includes(fac.id);
                            const hasDean = Boolean(fac.dean?.name || fac.dean_user_id);
                            return (
                              <div
                                key={fac.id}
                                onClick={() => toggleCoveredFaculty(fac.id)}
                                className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 select-none ${
                                  isCovered
                                    ? 'bg-[#540225]/5 border-[#540225]/40 shadow-2xs'
                                    : 'bg-slate-50/50 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                <div className="mt-0.5 text-[#540225] shrink-0">
                                  {isCovered ? (
                                    <CheckSquare className="w-4 h-4 text-[#540225]" />
                                  ) : (
                                    <Square className="w-4 h-4 text-slate-300" />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-slate-900 truncate">
                                      {fac.name}
                                    </span>
                                    {fac.code && (
                                      <span className="text-[10px] font-mono px-1.5 py-0.2 bg-slate-200 text-slate-700 rounded font-semibold shrink-0">
                                        {fac.code}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                                    <span>Dean:</span>
                                    <span
                                      className={`font-medium ${
                                        hasDean
                                          ? 'text-slate-700'
                                          : 'text-amber-700 font-semibold'
                                      }`}
                                    >
                                      {fac.dean?.name || (hasDean ? 'Assigned' : 'Unassigned')}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Save Button */}
                    <div className="pt-4 flex items-center justify-between gap-4 border-t border-slate-100">
                      <div className="text-[11px] text-slate-500">
                        {actingDeanCoverageEnabled ? (
                          <span className="text-[#540225] font-semibold">
                            ✓ Coordinator can endorse for {actingDeanCoveredFacultyIds.length}{' '}
                            designated faculty unit(s)
                          </span>
                        ) : (
                          <span>
                            Coverage disabled: All Stage 1 endorsements remain with assigned
                            Faculty Deans
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveActingDeanCoverage}
                        disabled={!actingDeanDirty || isSavingActingDean}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed bg-[#540225] hover:bg-[#721c3b] text-white cursor-pointer"
                      >
                        {isSavingActingDean ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : actingDeanSaved ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isSavingActingDean
                            ? 'Saving...'
                            : actingDeanSaved
                            ? 'Saved ✓'
                            : 'Save Acting Dean Coverage'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* ─────── TAB 2: ROLES & PERMISSIONS ─────── */
              <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                {/* Card Header & Sub-Tabs */}
                <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-[#540225]/10 text-[#540225] flex items-center justify-center shrink-0 border border-[#540225]/20">
                      <Shield className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                        Role &amp; User Permission Governance
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Centrally govern administrative access privileges. Modify permissions for an
                        entire role or configure individual user overrides.
                      </p>
                    </div>
                  </div>

                  {/* Governance Sub-Tab Navigation */}
                  <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200/80 self-start md:self-auto gap-1">
                    <button
                      type="button"
                      onClick={() => handleSwitchGovernanceTab('roles')}
                      className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        activeGovernanceTab === 'roles'
                          ? 'bg-[#540225] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Role-Level Permissions</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSwitchGovernanceTab('users')}
                      className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        activeGovernanceTab === 'users'
                          ? 'bg-[#540225] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      <UserCog className="w-3.5 h-3.5" />
                      <span>User-Level Overrides</span>
                    </button>
                  </div>
                </div>

                {/* Card Body */}
                <div className="p-6">
                  {/* ════════════════════════════════════════════════════════════════ */}
                  {/* SUB-TAB 1: ROLE-LEVEL PERMISSIONS                                */}
                  {/* ════════════════════════════════════════════════════════════════ */}
                  {activeGovernanceTab === 'roles' && (
                    <div className="space-y-6">
                      {/* Role Selector Pills (clean labels only, no micro-code badges) */}
                      <div>
                        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2.5 block">
                          Select System Role to Govern
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {GOVERNED_ROLES.map((r) => {
                            const isSelected = selectedRole === r.role;
                            return (
                              <button
                                key={r.role}
                                type="button"
                                onClick={() => handleSelectRole(r.role)}
                                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                                  isSelected
                                    ? 'bg-[#540225] text-white border-[#540225] shadow-xs'
                                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                                }`}
                              >
                                <span>{r.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Active Role Context Info Banner (Neutral Slate + Burgundy, Reset Defaults only) */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <div className="w-8 h-8 rounded-lg bg-[#540225]/10 text-[#540225] border border-[#540225]/20 flex items-center justify-center shrink-0">
                            <Users className="w-4 h-4" />
                          </div>
                          <div>
                            <h4 className="text-xs font-bold text-slate-900">
                              Governing Baseline Permissions for:{' '}
                              <span className="text-[#540225] font-extrabold">
                                {currentRoleInfo?.label}
                              </span>
                            </h4>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {currentRoleInfo?.desc} Changes apply university-wide to all accounts
                              with this role, unless overridden individually under User-Level
                              Overrides.
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                          {isSavingRolePerms && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-200/80 text-slate-700 text-xs font-semibold">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Saving...</span>
                            </div>
                          )}
                          {rolePermsSaved && !rolePermsDirty && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 text-xs font-semibold">
                              <Check className="w-3.5 h-3.5" />
                              <span>Saved ✓</span>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={handleResetRoleDefaults}
                            disabled={isSavingRolePerms}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 bg-white hover:bg-slate-50 border border-slate-200 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                            title="Reset this role to factory defaults"
                          >
                            <RotateCcw className="w-3 h-3 text-slate-400" />
                            <span>Reset Defaults</span>
                          </button>
                        </div>
                      </div>

                      {/* SECTION A: Admin Portal Modules */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                            <LayoutGrid className="w-3.5 h-3.5 text-slate-400" />
                            <span>Admin Portal Modules &amp; Sub-Routes</span>
                          </h4>
                          <span className="text-[11px] text-slate-400 font-medium">
                            Controls visibility in sidebar &amp; route access guards
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {adminModules.map((perm) => {
                            const isEnabled = !!currentRolePerms[perm.key];
                            return (
                              <div
                                key={perm.key}
                                className={`flex items-start justify-between gap-4 p-4 rounded-xl border transition-all ${
                                  isEnabled
                                    ? 'bg-white border-[#540225]/25 shadow-2xs ring-1 ring-[#540225]/10'
                                    : 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap mb-1">
                                    <p className="text-xs font-bold text-slate-900">{perm.label}</p>
                                    {perm.route && (
                                      <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/60 font-semibold">
                                        {perm.route}
                                      </code>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 leading-relaxed">
                                    {formatCleanDescription(perm.description)}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleToggleRolePerm(perm.key)}
                                  className="shrink-0 cursor-pointer pt-0.5"
                                  aria-label={`Toggle ${perm.label}`}
                                >
                                  {isEnabled ? (
                                    <ToggleRight className="w-8 h-8 text-emerald-500" />
                                  ) : (
                                    <ToggleLeft className="w-8 h-8 text-slate-300 hover:text-slate-400" />
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* SECTION B: Operational & General Privileges */}
                      <div className="space-y-3 pt-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                            <span>Operational &amp; General Privileges</span>
                          </h4>
                          <span className="text-[11px] text-slate-400 font-medium">
                            Cross-portal functional operations &amp; currency permissions
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {operationalPrivileges.map((perm) => {
                            const isEnabled = !!currentRolePerms[perm.key];
                            return (
                              <div
                                key={perm.key}
                                className={`flex items-start justify-between gap-4 p-4 rounded-xl border transition-all ${
                                  isEnabled
                                    ? 'bg-white border-[#540225]/25 shadow-2xs ring-1 ring-[#540225]/10'
                                    : 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap mb-1">
                                    <p className="text-xs font-bold text-slate-900">{perm.label}</p>
                                    {perm.route && (
                                      <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/60 font-semibold">
                                        {perm.route}
                                      </code>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 leading-relaxed">
                                    {formatCleanDescription(perm.description)}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleToggleRolePerm(perm.key)}
                                  className="shrink-0 cursor-pointer pt-0.5"
                                  aria-label={`Toggle ${perm.label}`}
                                >
                                  {isEnabled ? (
                                    <ToggleRight className="w-8 h-8 text-emerald-500" />
                                  ) : (
                                    <ToggleLeft className="w-8 h-8 text-slate-300 hover:text-slate-400" />
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Save Role Permissions Action Bar */}
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            Role switching is restricted exclusively to Super Administrators.
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={handleSaveRolePerms}
                          disabled={!rolePermsDirty || isSavingRolePerms}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed bg-[#540225] hover:bg-[#721c3b] text-white cursor-pointer self-end sm:self-auto"
                        >
                          {isSavingRolePerms ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : rolePermsSaved ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isSavingRolePerms
                              ? 'Saving Permissions...'
                              : rolePermsSaved
                              ? 'Permissions Saved ✓'
                              : 'Save Role Permissions'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ════════════════════════════════════════════════════════════════ */}
                  {/* SUB-TAB 2: USER-LEVEL OVERRIDES                                  */}
                  {/* ════════════════════════════════════════════════════════════════ */}
                  {activeGovernanceTab === 'users' && (
                    <div className="space-y-6">
                      {/* Search Input */}
                      <div className="relative w-full max-w-md">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                        <input
                          type="text"
                          value={userSearch}
                          onChange={(e) => setUserSearch(e.target.value)}
                          placeholder="Search user by name or email..."
                          className="w-full h-10 pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:border-[#721c3b] transition-all"
                        />
                        {isSearching && (
                          <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3 top-3" />
                        )}
                      </div>

                      {/* Search Results Dropdown */}
                      {searchResults.length > 0 && (
                        <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md max-h-60 overflow-y-auto">
                          {searchResults.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => handleSelectUser(u)}
                              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left border-b border-slate-50 last:border-0 cursor-pointer"
                            >
                              <div className="w-8 h-8 rounded-full bg-[#540225]/10 text-[#540225] flex items-center justify-center text-[11px] font-bold shrink-0 border border-[#540225]/20">
                                {u.name.charAt(0).toUpperCase()}
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-semibold text-slate-800 truncate">
                                  {u.name}
                                </p>
                                <p className="text-[11px] text-slate-400 truncate">{u.email}</p>
                              </div>
                              <span className="shrink-0 px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-600 uppercase">
                                {ROLE_TITLES[u.role] || u.role}
                              </span>
                              <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Active Individual Overrides List (R2: shown whenever search is empty) */}
                      {userSearch.trim() === '' && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50/50 overflow-hidden">
                          <div className="px-4 py-3 border-b border-slate-200/80 bg-white flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <UserCog className="w-4 h-4 text-[#540225]" />
                              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                                Active Individual Overrides
                              </h4>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#540225]/10 text-[#540225] border border-[#540225]/20 tabular-nums">
                                {overriddenUsers.length}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 hidden sm:inline">
                              Users with explicit permissions differing from their role baseline
                            </span>
                          </div>

                          {loadingOverriddenUsers ? (
                            <div className="px-4 py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Loading active individual overrides...</span>
                            </div>
                          ) : overriddenUsers.length === 0 ? (
                            <div className="px-4 py-6 text-center text-xs text-slate-400">
                              No users currently have individual permission overrides. Search above
                              to configure an override for any user.
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-200/70 bg-white">
                              {overriddenUsers.map((u) => {
                                const info = formatOverrideSummary(u.custom_permissions);
                                const isCurrent = selectedUser?.id === u.id;
                                const isReverting = revertingUserId === u.id;
                                return (
                                  <div
                                    key={u.id}
                                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                                      isCurrent ? 'bg-[#540225]/5' : 'hover:bg-slate-50/70'
                                    }`}
                                  >
                                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                                      <div className="w-8 h-8 rounded-lg bg-[#540225]/10 text-[#540225] border border-[#540225]/20 flex items-center justify-center text-xs font-bold shrink-0">
                                        {u.name.charAt(0).toUpperCase()}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <p className="text-xs font-bold text-slate-900 truncate">
                                            {u.name}
                                          </p>
                                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-600 border border-slate-200">
                                            {ROLE_TITLES[u.role] || u.role}
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-slate-500 truncate">
                                          {u.email}
                                        </p>
                                        <p className="text-[11px] font-medium text-[#540225] mt-0.5">
                                          {info.summary}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                      <button
                                        type="button"
                                        onClick={() => handleSelectUser(u)}
                                        className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
                                      >
                                        Manage
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRevertOverriddenUser(u)}
                                        disabled={isReverting || isSavingUserPerms}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-200 bg-rose-50/70 hover:bg-rose-100/80 text-rose-700 transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        {isReverting ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <RotateCcw className="w-3 h-3" />
                                        )}
                                        <span>Revert to Role Default</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Selected User Override Panel */}
                      {selectedUser ? (
                        <div className="rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden space-y-4">
                          {/* User Header */}
                          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-xl bg-[#540225]/10 text-[#540225] flex items-center justify-center text-sm font-bold border border-[#540225]/20">
                                {selectedUser.name.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="text-sm font-bold text-slate-800">
                                  {selectedUser.name}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {selectedUser.email} •{' '}
                                  <span className="font-bold text-[#540225]">
                                    {ROLE_TITLES[selectedUser.role] || selectedUser.role}
                                  </span>
                                  {Object.keys(userPermissions).length > 0 && (
                                    <span className="ml-2 text-amber-700 font-semibold">
                                      ({Object.keys(userPermissions).length} active override
                                      {Object.keys(userPermissions).length > 1 ? 's' : ''})
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={handleResetUserPerms}
                                disabled={
                                  isSavingUserPerms ||
                                  (Object.keys(userPermissions).length === 0 &&
                                    Object.keys(selectedUser.custom_permissions || {}).length === 0)
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-40 cursor-pointer shadow-2xs transition-all"
                                title="Clear all custom overrides so this user inherits their role default permissions"
                              >
                                <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                                <span>Reset to Role Baseline</span>
                              </button>
                              <button
                                type="button"
                                onClick={handleCloseSelectedUser}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                                aria-label="Close user override panel"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {/* Section 1: Admin Modules for user */}
                          <div className="px-4 space-y-2">
                            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                              Admin Portal Modules Override
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {adminModules.map((perm) => {
                                const isExplicit = typeof userPermissions[perm.key] === 'boolean';
                                const userRole = (selectedUser.role as UserRole) || 'TEACHER';
                                const roleBaseline =
                                  savedRolePermissions[userRole]?.[perm.key] ??
                                  rolePermissions[userRole]?.[perm.key] ??
                                  DEFAULT_ROLE_PERMISSIONS[userRole]?.[perm.key] ??
                                  false;
                                const effectiveVal = isExplicit
                                  ? Boolean(userPermissions[perm.key])
                                  : roleBaseline;

                                return (
                                  <div
                                    key={perm.key}
                                    className={`flex items-start justify-between gap-4 p-3.5 rounded-xl border transition-all ${
                                      effectiveVal
                                        ? 'bg-white border-[#540225]/25 shadow-2xs'
                                        : 'bg-slate-50/70 border-slate-200'
                                    }`}
                                  >
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                                        <p className="text-xs font-bold text-slate-800">
                                          {perm.label}
                                        </p>
                                        {perm.route && (
                                          <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/60 font-semibold">
                                            {perm.route}
                                          </code>
                                        )}
                                        {isExplicit ? (
                                          effectiveVal ? (
                                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                              Override: Granted
                                            </span>
                                          ) : (
                                            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                              Override: Revoked
                                            </span>
                                          )
                                        ) : (
                                          <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                            Inherited ({roleBaseline ? 'Active' : 'Inactive'})
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 leading-relaxed">
                                        {formatCleanDescription(perm.description)}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleUserPerm(perm.key)}
                                      className="shrink-0 cursor-pointer pt-0.5"
                                      aria-label={`Toggle override for ${perm.label}`}
                                    >
                                      {effectiveVal ? (
                                        <ToggleRight className="w-8 h-8 text-emerald-500" />
                                      ) : (
                                        <ToggleLeft className="w-8 h-8 text-slate-300 hover:text-slate-400" />
                                      )}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Section 2: Operational Privileges for user */}
                          <div className="px-4 space-y-2 pt-2">
                            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                              Operational &amp; Currency Privileges Override
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {operationalPrivileges.map((perm) => {
                                const isExplicit = typeof userPermissions[perm.key] === 'boolean';
                                const userRole = (selectedUser.role as UserRole) || 'TEACHER';
                                const roleBaseline =
                                  savedRolePermissions[userRole]?.[perm.key] ??
                                  rolePermissions[userRole]?.[perm.key] ??
                                  DEFAULT_ROLE_PERMISSIONS[userRole]?.[perm.key] ??
                                  false;
                                const effectiveVal = isExplicit
                                  ? Boolean(userPermissions[perm.key])
                                  : roleBaseline;

                                return (
                                  <div
                                    key={perm.key}
                                    className={`flex items-start justify-between gap-4 p-3.5 rounded-xl border transition-all ${
                                      effectiveVal
                                        ? 'bg-white border-[#540225]/25 shadow-2xs'
                                        : 'bg-slate-50/70 border-slate-200'
                                    }`}
                                  >
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                                        <p className="text-xs font-bold text-slate-800">
                                          {perm.label}
                                        </p>
                                        {perm.route && (
                                          <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/60 font-semibold">
                                            {perm.route}
                                          </code>
                                        )}
                                        {isExplicit ? (
                                          effectiveVal ? (
                                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                              Override: Granted
                                            </span>
                                          ) : (
                                            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                              Override: Revoked
                                            </span>
                                          )
                                        ) : (
                                          <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                            Inherited ({roleBaseline ? 'Active' : 'Inactive'})
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 leading-relaxed">
                                        {formatCleanDescription(perm.description)}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleUserPerm(perm.key)}
                                      className="shrink-0 cursor-pointer pt-0.5"
                                      aria-label={`Toggle override for ${perm.label}`}
                                    >
                                      {effectiveVal ? (
                                        <ToggleRight className="w-8 h-8 text-emerald-500" />
                                      ) : (
                                        <ToggleLeft className="w-8 h-8 text-slate-300 hover:text-slate-400" />
                                      )}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Save User Overrides */}
                          <div className="p-4 pt-3 border-t border-slate-200 bg-white flex items-center justify-end gap-3">
                            <button
                              type="button"
                              onClick={handleSaveUserPerms}
                              disabled={!userPermsDirty || isSavingUserPerms}
                              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed bg-[#540225] hover:bg-[#721c3b] text-white cursor-pointer"
                            >
                              {isSavingUserPerms ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : userPermsSaved ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isSavingUserPerms
                                  ? 'Saving Override...'
                                  : userPermsSaved
                                  ? 'Override Saved ✓'
                                  : 'Save User Overrides'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-5 py-6 rounded-xl bg-slate-50 border border-dashed border-slate-200">
                          <Users className="w-5 h-5 text-slate-300 shrink-0" />
                          <p className="text-xs text-slate-400">
                            Select a user from Active Individual Overrides or search above to
                            configure specific individual overrides that take precedence over their
                            role baseline.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Unsaved Changes Confirmation Modal */}
          {unsavedConfirm && (
            <div
              className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="unsaved-modal-title"
            >
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h3
                      id="unsaved-modal-title"
                      className="font-headline text-base font-bold text-[#0b1c30]"
                    >
                      {unsavedConfirm.title}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {unsavedConfirm.message}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setUnsavedConfirm(null)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    Stay &amp; Keep Editing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const action = unsavedConfirm.onDiscard;
                      setUnsavedConfirm(null);
                      action();
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] transition-colors cursor-pointer shadow-xs"
                  >
                    Discard Changes &amp; Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating Toast Notification */}
          {toastMessage && (
            <div className="fixed bottom-6 right-6 z-50 animate-in slide-in-from-bottom-5 fade-in duration-300">
              <div
                className={`rounded-xl shadow-xl border p-4 pr-12 relative max-w-sm ${
                  toastMessage.isError
                    ? 'bg-red-600 border-red-700'
                    : 'bg-slate-900 border-slate-800'
                }`}
              >
                <h5 className="font-bold text-white">{toastMessage.title}</h5>
                <p className="text-slate-300 mt-0.5 leading-relaxed text-sm">{toastMessage.desc}</p>
                <button
                  type="button"
                  onClick={() => setToastMessage(null)}
                  className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
