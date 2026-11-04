'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

interface SidebarContextType {
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
  toggleCollapsed: () => void;
  isMobileOpen: boolean;
  setIsMobileOpen: (open: boolean) => void;
  toggleMobileOpen: () => void;
  closeMobile: () => void;
  openMobile: () => void;
}

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  // Collapse state for tablet / split screen (default true on 640-1023px, false on >=1024px)
  const [isCollapsed, setIsCollapsedState] = useState<boolean>(false);
  const [hasManualOverride, setHasManualOverride] = useState<boolean>(false);

  // Mobile drawer state (<640px)
  const [isMobileOpen, setIsMobileOpen] = useState<boolean>(false);

  // Auto-detect screen size and update collapse mode
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      if (width < 640) {
        // Mobile view - permanent sidebar is hidden, drawer closed by default
        if (width >= 640 && isMobileOpen) {
          setIsMobileOpen(false);
        }
      } else if (width < 1024) {
        // Small/medium screens (640px to 1023px, sm: and md: breakpoints): default to collapsed (w-[72px])
        if (!hasManualOverride) {
          setIsCollapsedState(true);
        }
      } else {
        // Large desktops (>= 1024px): default to expanded (w-64)
        if (!hasManualOverride) {
          setIsCollapsedState(false);
        }
      }
    };

    // Run on initial mount
    handleResize();

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [hasManualOverride, isMobileOpen]);

  const setIsCollapsed = useCallback((collapsed: boolean) => {
    setIsCollapsedState(collapsed);
    setHasManualOverride(true);
  }, []);

  const toggleCollapsed = useCallback(() => {
    setIsCollapsedState((prev) => !prev);
    setHasManualOverride(true);
  }, []);

  const closeMobile = useCallback(() => {
    setIsMobileOpen(false);
  }, []);

  const openMobile = useCallback(() => {
    setIsMobileOpen(true);
  }, []);

  const toggleMobileOpen = useCallback(() => {
    setIsMobileOpen((prev) => !prev);
  }, []);

  // Sync root CSS class for global layout offsets
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (isCollapsed) {
      root.classList.add('sidebar-collapsed');
      root.classList.remove('sidebar-expanded');
    } else {
      root.classList.add('sidebar-expanded');
      root.classList.remove('sidebar-collapsed');
    }
  }, [isCollapsed]);

  // Prevent background scrolling when mobile drawer is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  return (
    <SidebarContext.Provider
      value={{
        isCollapsed,
        setIsCollapsed,
        toggleCollapsed,
        isMobileOpen,
        setIsMobileOpen,
        toggleMobileOpen,
        closeMobile,
        openMobile,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
}

export function useSidebar(): SidebarContextType {
  const context = useContext(SidebarContext);
  if (!context) {
    return {
      isCollapsed: false,
      setIsCollapsed: () => {},
      toggleCollapsed: () => {},
      isMobileOpen: false,
      setIsMobileOpen: () => {},
      toggleMobileOpen: () => {},
      closeMobile: () => {},
      openMobile: () => {},
    };
  }
  return context;
}

