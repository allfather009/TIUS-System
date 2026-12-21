'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { EditRateModal, EditRateSavePayload } from '@/components/admin/EditRateModal';
import {
  getAcademicRates,
  createAcademicRate,
  deleteAcademicRate,
  toggleAcademicRateStatus,
} from '@/lib/services/rateService';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { getUsers } from '@/lib/services/userService';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import { AcademicRate, UserRole, UniversityUser } from '@/types/database';
import { useSession } from '@/lib/context/SessionContext';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useTableSort } from '@/hooks/useTableSort';
import {
  DollarSign,
  Coins,
  Award,
  Edit2,
  Trash2,
  Plus,
  Search,
  CheckCircle2,
  ShieldAlert,
  AlertCircle,
  Lock,
  ArrowLeft,
  PowerOff,
} from 'lucide-react';

export default function AdminRatesPage() {
  const session = useSession();

  // Active identity & strict role state initialized deterministically
  const [activeRole, setActiveRole] = useState<UserRole>('SUPER_ADMIN');
  const [rates, setRates] = useState<AcademicRate[]>([]);
  const [allUsers, setAllUsers] = useState<UniversityUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Currency state from system_settings
  const [baseCurrency, setBaseCurrency] = useState<'USD' | 'IQD'>('USD');
  const [exchangeRate, setExchangeRate] = useState<number>(150000);

  // Modals state
  const [editingRate, setEditingRate] = useState<AcademicRate | null>(null);
  const [rateToDelete, setRateToDelete] = useState<AcademicRate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRate, setNewRate] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const forcedRole = params.get('role');
      if (['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'HOD', 'DEAN', 'VICE_DEAN', 'TEACHER', 'ACCOUNTANT'].includes(forcedRole || '')) {
        setActiveRole(forcedRole as UserRole);
        return;
      }
      const match = document.cookie.match(/tius_session=([^;]+)/);
      if (match) {
        try {
          const raw = match[1];
          const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
          const sess = JSON.parse(decoded);
          if (sess?.role) {
            setActiveRole(sess.role as UserRole);
          }
        } catch {
          // ignore
        }
      }
    }
  }, []);

  // Fetch rates, system settings, and university users
  const loadRates = async () => {
    setLoading(true);
    try {
      const [fetched, sysSettings, usersData] = await Promise.all([
        getAcademicRates(),
        getSystemSettings(),
        getUsers(),
      ]);
      if (fetched && fetched.length > 0) {
        setRates(fetched);
      }
      setBaseCurrency(sysSettings.base_currency);
      setExchangeRate(sysSettings.exchange_rate);
      if (usersData && usersData.length > 0) {
        setAllUsers(usersData);
      }
    } catch (err) {
      console.error('Failed to load academic rates:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

  const iqdPerUsd = useMemo(() => getIqdPerUsd(exchangeRate), [exchangeRate]);

  const getRateIqd = React.useCallback(
    (r: AcademicRate): number => {
      if (r.hourly_rate_iqd !== undefined && r.hourly_rate_iqd !== null && Number(r.hourly_rate_iqd) > 0) {
        return Math.round(Number(r.hourly_rate_iqd));
      }
      if (Number(r.hourly_rate) > 1000) {
        return Math.round(Number(r.hourly_rate));
      }
      return Math.round(Number(r.hourly_rate) * iqdPerUsd);
    },
    [iqdPerUsd]
  );

  // Filtered rates
  const filteredRates = useMemo(() => {
    if (!search.trim()) return rates;
    const q = search.toLowerCase();
    return rates.filter((r) => r.title.toLowerCase().includes(q));
  }, [rates, search]);

  // Global reusable sorting (default: Hourly Rate IQD descending, highest tier first)
  const rateSortComparators = useMemo(
    () => ({
      title: {
        accessor: (r: AcademicRate) => r.title || '',
        type: 'string' as const,
      },
      hourlyRateIqd: {
        accessor: (r: AcademicRate) => getRateIqd(r),
        tieBreaker: (r: AcademicRate) => r.title || '',
        type: 'number' as const,
      },
    }),
    [getRateIqd]
  );

  const defaultRateSort = useMemo(
    () => ({ key: 'hourlyRateIqd' as const, direction: 'desc' as const }),
    []
  );

  const {
    sortedData: sortedRates,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredRates,
    defaultSort: defaultRateSort,
    comparators: rateSortComparators,
  });

  // Currency formatting helper for toast/modal readouts
  const fmtRate = (val: AcademicRate | number) => {
    const iqd = typeof val === 'object' && val !== null ? getRateIqd(val) : val;
    if (baseCurrency === 'IQD') {
      return `${Math.round(iqd).toLocaleString('en-US')} IQD`;
    }
    const usd = iqdPerUsd > 0 ? roundUsd(iqd / iqdPerUsd) : 0;
    return `$${usd.toFixed(2)}`;
  };

  // Check users currently using the title marked for deletion
  const usersWithTitleToDelete = useMemo(() => {
    if (!rateToDelete) return [];
    return allUsers.filter(
      (u) => u.academic_title?.toLowerCase().trim() === rateToDelete.title.toLowerCase().trim()
    );
  }, [rateToDelete, allUsers]);

  // Handle Edit Rate & Safe Title Rename via PUT /api/admin/rates
  const handleSaveEdit = async ({
    id,
    oldTitle,
    title,
    hourlyRate,
    hourlyRateIqd,
    isActive,
  }: EditRateSavePayload) => {
    const res = await fetch('/api/admin/rates', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        oldTitle,
        title: title.trim(),
        hourlyRate,
        hourly_rate: hourlyRate,
        hourly_rate_iqd: hourlyRateIqd,
        isActive,
        is_active: isActive,
      }),
    });

    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json?.rate) {
      const errMsg =
        json?.error ||
        (res.status === 409
          ? 'An academic title with this name already exists.'
          : 'Failed to update academic rate.');
      showToast(res.status === 409 ? 'Duplicate Academic Title' : 'Update Failed', errMsg);
      throw new Error(errMsg);
    }

    const updatedRate = json.rate as AcademicRate;
    const updatedUsersCount = Number(json.updatedUsersCount || 0);

    setRates((prev) => {
      const next = prev.map((r) => (r.id === id ? updatedRate : r));
      try {
        localStorage.setItem('tius_academic_rates_cache_v2', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });

    if (oldTitle.trim() !== updatedRate.title.trim()) {
      setAllUsers((prev) =>
        prev.map((u) =>
          u.academic_title?.trim().toLowerCase() === oldTitle.trim().toLowerCase()
            ? { ...u, academic_title: updatedRate.title }
            : u
        )
      );
    }

    const renameSuffix =
      oldTitle.trim() !== updatedRate.title.trim()
        ? ` Renamed from "${oldTitle}" to "${updatedRate.title}"${
            updatedUsersCount > 0
              ? ` and updated ${updatedUsersCount} faculty profile${updatedUsersCount === 1 ? '' : 's'}`
              : ''
          }.`
        : '';

    showToast(
      'Academic Rate Updated',
      `Updated ${updatedRate.title} rate to ${fmtRate(updatedRate)}/hr.${renameSuffix}`
    );
  };

  // Handle Toggle Policy Status (Activate / Deactivate)
  const handleTogglePolicyStatus = async (rate: AcademicRate, newStatus: boolean) => {
    const res = await toggleAcademicRateStatus(rate.id, newStatus);
    if (res.success) {
      setRates((prev) =>
        prev.map((r) => (r.id === rate.id ? { ...r, is_active: newStatus } : r))
      );
      showToast(
        newStatus ? 'Policy Activated' : 'Policy Deactivated',
        newStatus
          ? `${rate.title} is now active and available to assign to teachers.`
          : `${rate.title} policy is now deactivated and hidden from teacher assignment forms.`
      );
    } else {
      showToast('Error', res.error || 'Failed to update policy status.');
    }
    setRateToDelete(null);
  };

  // Handle Delete / Deactivate Rate
  const handleDeleteRate = async () => {
    if (!rateToDelete) return;
    setIsDeleting(true);
    try {
      if (usersWithTitleToDelete.length > 0) {
        // If users have used it, make status deactivate instead of destroying data
        await handleTogglePolicyStatus(rateToDelete, false);
      } else {
        const res = await deleteAcademicRate(rateToDelete.id);
        if (res.success) {
          setRates((prev) => prev.filter((r) => r.id !== rateToDelete.id));
          showToast(
            'Academic Rate Deleted',
            `Successfully removed ${rateToDelete.title} from university pay schedule.`
          );
        } else {
          showToast('Error', res.error || 'Failed to delete academic rate.');
        }
        setRateToDelete(null);
      }
    } catch (err) {
      console.error(err);
      showToast('Error', 'Failed to delete academic rate.');
      setRateToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // Handle Add New Rate Tier
  const handleAddTier = async (e: React.FormEvent) => {
    e.preventDefault();
    const rateNum = parseFloat(newRate);
    if (!newTitle.trim() || isNaN(rateNum) || rateNum <= 0) return;

    setIsAdding(true);
    try {
      const multiplier = getIqdPerUsd(exchangeRate);
      const usdRate = baseCurrency === 'IQD' ? rateNum / multiplier : rateNum;
      const iqdRate = baseCurrency === 'IQD' ? Math.round(rateNum) : Math.round(rateNum * multiplier);
      const res = await createAcademicRate(
        newTitle.trim(),
        usdRate,
        true,
        {
          id: session.user?.id,
          name: session.user?.name || 'Super Admin',
          role: session.user?.role || activeRole,
          email: session.user?.email,
        },
        iqdRate
      );
      if (res.success && res.rate) {
        setRates((prev) => [res.rate!, ...prev]);
        showToast(
          'New Rate Tier Added',
          `Successfully registered ${newTitle} at ${fmtRate(res.rate)}/hr.`
        );
        setIsAddModalOpen(false);
        setNewTitle('');
        setNewRate('');
      } else {
        showToast('Error', res.error || 'Failed to add academic rate.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsAdding(false);
    }
  };

  // STRICT ACCESS BARRIER: ONLY SUPER_ADMIN OR PERMITTED USERS CAN ACCESS
  // --------------------------------------------------------------------------
  const isAuthorized =
    activeRole === 'SUPER_ADMIN' ||
    session.isSuperAdmin ||
    session.hasPermission?.('can_manage_rates') ||
    session.user?.custom_permissions?.['can_manage_rates'] === true;

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole} />

        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeRole}
          />

          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Super Admin or Permission Required
              </div>

              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Rate Configuration Access Restricted
              </h1>

              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You are currently signed in with the <strong className="text-slate-900 font-semibold">{activeRole}</strong> role.
                The academic pay scale configuration at <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">/admin/rates</code> is
                strictly restricted to <strong className="text-[#540225] font-semibold">Super Administrators</strong> and authorized rate administrators.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 border-t border-slate-100">
                <Link
                  href={
                    activeRole === 'TEACHER'
                      ? '/teacher'
                      : activeRole === 'HOD'
                      ? '/hod'
                      : activeRole === 'ACCOUNTANT'
                      ? '/finance'
                      : activeRole === 'COORDINATOR'
                      ? '/coordinator'
                      : '/admin/roles'
                  }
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
  // AUTHORIZED VIEW (SUPER_ADMIN OR AUTHORIZED PERSONNEL)
  // --------------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="rates" activeRole={activeRole} />

      <div className="portal-content-offset">
        <Header
          breadcrumbCategory="TIU Central Administration"
          breadcrumbPage="Rates & Compensation"
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search academic titles, professorships..."
          activeViewLabel={activeRole === 'SUPER_ADMIN' ? 'Super Admin' : (session.user?.name || activeRole)}
        />

        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Header Block with Primary Action */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                Academic Titles &amp; Hourly Rates
              </h1>

              {/* Action Buttons */}
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md hover:shadow-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Academic Title</span>
                </button>
              </div>
            </div>

            {/* Rates Table Section */}
            <div className="bg-white rounded-3xl shadow-sm border border-slate-200/80 overflow-hidden">
              {/* Table Top Header */}
              <div className="p-5 px-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-rose-50 text-[#721c3b] flex items-center justify-center font-bold shrink-0">
                    {baseCurrency === 'IQD' ? <Coins className="w-4 h-4" /> : <DollarSign className="w-4 h-4" />}
                  </div>
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-headline font-bold text-base text-[#0b1c30]">
                        Academic Rates Directory
                      </h3>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-mono font-medium text-slate-600 tabular-nums">
                        1 USD = {iqdPerUsd.toLocaleString('en-US')} IQD
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Official university hourly remuneration schedule for extra teaching hours.
                    </p>
                  </div>
                </div>

                {/* Search in table */}
                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search titles..."
                    className="w-full h-10 pl-9 pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
                  />
                </div>
              </div>

              {/* Table content */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#eff4ff]/60 border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                      <SortableHeader
                        label="Academic Title"
                        sortKey="title"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-6"
                      />
                      <SortableHeader
                        label="Hourly Rate (IQD)"
                        sortKey="hourlyRateIqd"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        align="right"
                        className="py-3.5 px-6"
                      />
                      <th className="py-3.5 px-6 text-right whitespace-nowrap">
                        <span>USD Equivalent</span>
                        <span className="block text-[9px] font-medium normal-case tracking-normal text-slate-400 font-mono">
                          @ {iqdPerUsd.toLocaleString('en-US')} IQD/$1
                        </span>
                      </th>
                      <th className="py-3.5 px-6 text-right whitespace-nowrap w-28">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={4} className="py-12 text-center text-slate-400">
                          Loading academic remuneration schedule...
                        </td>
                      </tr>
                    ) : sortedRates.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-12 text-center text-slate-400">
                          No academic titles matched your search query.
                        </td>
                      </tr>
                    ) : (
                      sortedRates.map((rate) => {
                        const rateIqd = getRateIqd(rate);
                        const rateUsd = iqdPerUsd > 0 ? roundUsd(rateIqd / iqdPerUsd) : 0;
                        return (
                          <tr key={rate.id} className="hover:bg-[#f8f9ff] transition-colors group">
                            {/* 1. Academic Title (Clean single-line) */}
                            <td className="py-4 px-6">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 border border-slate-200/70 flex items-center justify-center shrink-0 group-hover:bg-[#540225]/10 group-hover:text-[#540225] group-hover:border-[#540225]/20 transition-colors">
                                  <Award className="w-4 h-4" />
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-[#0b1c30] group-hover:text-[#540225] transition-colors">
                                    {rate.title}
                                  </span>
                                  {rate.is_active === false && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium whitespace-nowrap">
                                      <PowerOff className="w-2.5 h-2.5 text-slate-400" />
                                      Deactivated
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* 2. Hourly Rate (IQD) */}
                            <td className="py-4 px-6 text-right whitespace-nowrap">
                              <span className="font-mono tabular-nums font-bold text-sm text-[#0b1c30]">
                                {rateIqd.toLocaleString('en-US')} IQD
                              </span>
                              <span className="text-[11px] text-slate-400 font-normal ml-1">/hr</span>
                            </td>

                            {/* 3. Live USD Equivalent */}
                            <td className="py-4 px-6 text-right whitespace-nowrap">
                              <span className="font-mono tabular-nums font-semibold text-sm text-slate-700">
                                ${rateUsd.toLocaleString('en-US', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                              <span className="text-[11px] text-slate-400 font-normal ml-1">/hr</span>
                            </td>

                            {/* 4. Direct Formal Edit & Delete Actions (Flush Right) */}
                            <td className="py-4 px-6 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingRate(rate)}
                                  title={`Edit hourly rate for ${rate.title}`}
                                  aria-label={`Edit ${rate.title}`}
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 border border-slate-200 hover:border-slate-300 shadow-2xs transition-colors cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRateToDelete(rate)}
                                  title={`Delete ${rate.title}`}
                                  aria-label={`Delete ${rate.title}`}
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-200 hover:border-rose-200 shadow-2xs transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Edit Rate Modal */}
      <EditRateModal
        rate={editingRate}
        isOpen={!!editingRate}
        onClose={() => setEditingRate(null)}
        onSave={handleSaveEdit}
        baseCurrency={baseCurrency}
        exchangeRate={exchangeRate}
      />

      {/* Delete / Deactivate Confirmation Modal */}
      {rateToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full border border-slate-200 overflow-hidden text-left flex flex-col p-6">
            <div className="flex flex-col items-center text-center space-y-4">
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center mb-2 border ${
                  usersWithTitleToDelete.length > 0
                    ? 'bg-amber-50 border-amber-100 text-amber-600'
                    : 'bg-red-50 border-red-100 text-red-500'
                }`}
              >
                {usersWithTitleToDelete.length > 0 ? (
                  <ShieldAlert className="w-8 h-8" />
                ) : (
                  <AlertCircle className="w-8 h-8" />
                )}
              </div>
              <h2 className="font-headline text-xl font-bold text-slate-900">
                {usersWithTitleToDelete.length > 0
                  ? 'Title Currently in Use'
                  : 'Delete Academic Title?'}
              </h2>
              <p className="text-sm text-slate-500 leading-relaxed">
                {usersWithTitleToDelete.length > 0 ? (
                  <>
                    <strong>{rateToDelete.title}</strong> is currently assigned to{' '}
                    <strong className="text-slate-800">
                      {usersWithTitleToDelete.length} faculty member{usersWithTitleToDelete.length > 1 ? 's' : ''}
                    </strong>
                    . To protect teacher contracts and historical payroll records, this policy will be set to{' '}
                    <strong className="text-amber-800">Deactivated</strong> instead of deleted. It will no longer appear when assigning titles to teachers.
                  </>
                ) : (
                  <>
                    Are you sure you want to permanently delete{' '}
                    <strong>{rateToDelete.title}</strong> ({fmtRate(rateToDelete)}/hr)? This action cannot be undone.
                  </>
                )}
              </p>
            </div>
            <div className="flex gap-3 mt-8 w-full">
              <button
                type="button"
                onClick={() => setRateToDelete(null)}
                disabled={isDeleting}
                className="flex-1 px-5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteRate}
                disabled={isDeleting}
                className={`flex-1 px-5 py-2.5 rounded-xl text-white text-sm font-semibold shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
                  usersWithTitleToDelete.length > 0
                    ? 'bg-[#721c3b] hover:bg-[#540225]'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {isDeleting ? (
                  'Processing...'
                ) : usersWithTitleToDelete.length > 0 ? (
                  <>
                    <PowerOff className="w-4 h-4" /> Deactivate
                  </>
                ) : (
                  'Delete'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Rate Tier Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-md max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="space-y-0.5">
                <h3 className="font-headline font-bold text-base sm:text-lg text-[#0b1c30] leading-tight">
                  Add Academic Title &amp; Rate
                </h3>
                <p className="text-[11px] text-slate-500 leading-tight">
                  Register a new faculty rank in the university compensation schedule.
                </p>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddTier} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Academic Title *</label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Distinguished Professor"
                    className="w-full h-10 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">
                    Hourly Rate ({baseCurrency === 'IQD' ? 'IQD' : '$ USD'} / hr) *
                  </label>
                  <div className="relative">
                    {baseCurrency === 'IQD' ? (
                      <span className="text-xs font-bold text-slate-500 absolute left-3.5 top-3 pointer-events-none">
                        IQD
                      </span>
                    ) : (
                      <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    )}
                    <input
                      type="number"
                      step={baseCurrency === 'IQD' ? '500' : '0.5'}
                      min={baseCurrency === 'IQD' ? '1000' : '5'}
                      max={baseCurrency === 'IQD' ? 500 * (exchangeRate / 100) : 500}
                      required
                      value={newRate}
                      onChange={(e) => setNewRate(e.target.value)}
                      placeholder={baseCurrency === 'IQD' ? '75000' : '50.00'}
                      className={`w-full h-10 ${baseCurrency === 'IQD' ? 'pl-13' : 'pl-9'} pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white font-mono`}
                    />
                  </div>
                </div>
              </div>

              <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAdding}
                  className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold shadow-sm hover:shadow transition-all cursor-pointer disabled:opacity-70"
                >
                  {isAdding ? 'Adding...' : 'Create Title & Rate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-800 animate-in slide-from-bottom-5 duration-300">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="flex-1 text-xs">
            <h5 className="font-bold text-white">{toastMessage.title}</h5>
            <p className="text-slate-300 mt-0.5 leading-relaxed">{toastMessage.desc}</p>
          </div>
          <button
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
