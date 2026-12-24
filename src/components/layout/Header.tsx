'use client';

import React from 'react';
import { Menu } from 'lucide-react';
import { useSession } from '@/lib/context/SessionContext';
import { useSidebar } from '@/lib/context/SidebarContext';

interface HeaderProps {
  breadcrumbCategory?: string;
  breadcrumbPage?: string;
  searchPlaceholder?: string;
  activeViewLabel?: string;
  customPermissions?: Record<string, boolean>;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
}

function getUserInitials(nameStr?: string | null, emailStr?: string | null): string {
  const cleanedName = (nameStr || '').trim();
  if (cleanedName && cleanedName.toLowerCase() !== 'unknown user') {
    const parts = cleanedName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }
  }

  const emailLocal = (emailStr || '').split('@')[0].replace(/[^a-zA-Z0-9]/g, '');
  if (emailLocal.length >= 2) {
    return emailLocal.slice(0, 2).toUpperCase();
  }
  if (emailLocal.length === 1) {
    return emailLocal.toUpperCase();
  }

  return 'U';
}

export function Header({
  breadcrumbCategory = 'TIU Academic Portal',
  breadcrumbPage = 'Extra Hours & Payroll',
}: HeaderProps) {
  const session = useSession();
  const { toggleMobileOpen } = useSidebar();

  // Extract active user dynamically from session state (powers both Header and Sidebar)
  const user = session?.user || session?.activeUser;

  const name = user?.name || 'Unknown User';

  const formatRole = (role?: string) => {
    if (!role) return 'Faculty';
    return role.replace(/_/g, ' ');
  };

  const subtitle =
    user?.academic_title ||
    user?.roleTitle ||
    formatRole(user?.role);

  const initials = getUserInitials(user?.name, user?.email);

  const isSimulating = session?.isSimulating || session?.user?.isSimulation;

  return (
    <header className={`fixed ${isSimulating ? 'top-10' : 'top-0'} portal-header-offset left-0 right-0 h-16 bg-white/95 backdrop-blur-xl border-b border-slate-100 shadow-[0_1px_8px_rgba(0,0,0,0.03)] z-40 flex items-center justify-between px-3 sm:px-6 lg:px-8 transition-all`}>
      {/* Left: Hamburger (mobile only) & Breadcrumbs */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={toggleMobileOpen}
          className="sm:hidden p-2 -ml-1 rounded-xl text-slate-700 hover:text-[#540225] hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-slate-500 font-medium min-w-0">
          <span className="hover:text-slate-800 cursor-pointer transition-colors truncate max-w-[120px] sm:max-w-none">
            {breadcrumbCategory}
          </span>
          <span className="text-slate-300 shrink-0">/</span>
          <span className="font-semibold text-[#540225] truncate max-w-[160px] sm:max-w-none">
            {breadcrumbPage}
          </span>
        </div>
      </div>

      {/* Right: Standardized Institutional User Initials Badge */}
      <div className="flex items-center gap-3 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-100 text-slate-700 border border-slate-200/90 flex items-center justify-center font-bold text-xs shadow-2xs tracking-tight shrink-0 select-none"
            title={name}
            aria-label={name}
          >
            {initials}
          </div>
          <div className="hidden sm:flex flex-col text-left">
            <span className="text-xs font-bold text-slate-900 leading-tight">
              {name}
            </span>
            <span className="text-[11px] text-slate-500 leading-tight font-medium capitalize">
              {subtitle}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
