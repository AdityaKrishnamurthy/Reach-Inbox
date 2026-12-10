'use client';

// Persistent dashboard sidebar: brand logo, account profile menu with
// logout, compose shortcut, and the main navigation (Scheduled/Sent/Starred/
// Archived/Trash) with live item counts. Counts poll the backend on an
// interval and also refresh on custom "reachinbox:refresh-counts" and
// "reachinbox:star-changed" events fired elsewhere in the app.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { fetchApi } from '@/lib/api';
import { Clock, Send, Star, Archive, Trash2, ChevronDown, LogOut, Plus, User as UserIcon, X } from 'lucide-react';
import { useDismiss } from '@/lib/use-dismiss';
import Image from 'next/image';
import { getStarredEmailIds } from '@/lib/starred';

interface EmailCounts {
  scheduled: number;
  sent: number;
  archived: number;
  trash: number;
}

interface SidebarProps {
  /** Phone/tablet drawer state; the sidebar is always visible from lg up. */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen = false, onMobileClose }) => {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [counts, setCounts] = useState<EmailCounts>({ scheduled: 0, sent: 0, archived: 0, trash: 0 });
  const [starredCount, setStarredCount] = useState(0);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchCounts = async () => {
      try {
        const data = await fetchApi<EmailCounts>('/api/emails/counts');
        if (isMounted && data) {
          setCounts(data);
        }
      } catch {
        // Silently ignore if not logged in yet
      }
    };

    fetchCounts();

    // Auto-refresh counts every 6 seconds and on custom refresh event
    const interval = setInterval(fetchCounts, 6000);
    const handleCustomRefresh = () => fetchCounts();
    window.addEventListener('reachinbox:refresh-counts', handleCustomRefresh);

    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('reachinbox:refresh-counts', handleCustomRefresh);
    };
  }, [pathname]);

  useEffect(() => {
    // Starred is a localStorage-only concept, so its count is computed
    // locally rather than fetched - it updates instantly on every star toggle.
    const updateStarredCount = () => setStarredCount(getStarredEmailIds().length);
    updateStarredCount();
    window.addEventListener('reachinbox:star-changed', updateStarredCount);
    return () => window.removeEventListener('reachinbox:star-changed', updateStarredCount);
  }, []);

  const profileRef = useRef<HTMLDivElement>(null);
  const closeProfile = useCallback(() => setIsProfileMenuOpen(false), []);
  useDismiss(profileRef, isProfileMenuOpen, closeProfile);

  // Close the phone drawer after navigating.
  useEffect(() => {
    onMobileClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onMobileClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen, onMobileClose]);

  const navItems = [
    {
      href: '/dashboard/scheduled',
      label: 'Scheduled',
      icon: Clock,
      count: counts.scheduled,
      active: pathname === '/dashboard' || pathname === '/dashboard/scheduled',
    },
    { href: '/dashboard/sent', label: 'Sent', icon: Send, count: counts.sent, active: pathname === '/dashboard/sent' },
    { href: '/dashboard/starred', label: 'Starred', icon: Star, count: starredCount, active: pathname === '/dashboard/starred' },
    { href: '/dashboard/archived', label: 'Archived', icon: Archive, count: counts.archived, active: pathname === '/dashboard/archived' },
    { href: '/dashboard/trash', label: 'Trash', icon: Trash2, count: counts.trash, active: pathname === '/dashboard/trash' },
  ];

  const content = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center justify-between">
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5 rounded-lg px-2 py-1 transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#00A36C] text-base font-bold tracking-tight text-white shadow-sm">
            R
          </div>
          <span className="text-lg font-semibold tracking-tight text-gray-900">Reach-Inbox</span>
        </Link>
        {onMobileClose && (
          <button
            type="button"
            onClick={onMobileClose}
            aria-label="Close menu"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Profile card and menu */}
      <div className="relative" ref={profileRef}>
        <button
          type="button"
          onClick={() => setIsProfileMenuOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={isProfileMenuOpen}
          className={`flex w-full items-center justify-between rounded-xl border p-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
            isProfileMenuOpen ? 'border-gray-200 bg-gray-50' : 'border-gray-100 hover:bg-gray-50'
          }`}
        >
          <div className="flex items-center gap-3 overflow-hidden">
            {user?.avatarUrl ? (
              <Image
                src={user.avatarUrl}
                alt=""
                width={32}
                height={32}
                className="flex-shrink-0 rounded-full"
              />
            ) : (
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-800">
                {user?.name ? user.name.charAt(0).toUpperCase() : <UserIcon className="h-4 w-4" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-gray-900">{user?.name || 'My account'}</div>
              <div className="truncate text-xs text-gray-500">{user?.email}</div>
            </div>
          </div>
          <ChevronDown
            className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform duration-150 ${
              isProfileMenuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isProfileMenuOpen && (
          <div
            role="menu"
            className="pop-in absolute left-0 right-0 top-full z-30 mt-1.5 rounded-xl border border-gray-200 bg-white p-1 shadow-[0_12px_32px_-12px_rgba(16,24,40,0.22),0_2px_6px_-2px_rgba(16,24,40,0.08)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsProfileMenuOpen(false);
                logout();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50 focus:bg-red-50 focus:outline-none"
            >
              <LogOut className="h-4 w-4" />
              <span>Log out</span>
            </button>
          </div>
        )}
      </div>

      <Link
        href="/dashboard/compose"
        className="flex w-full items-center justify-center gap-2 rounded-full border border-[#00A36C] bg-white px-4 py-2 text-sm font-medium text-[#00A36C] shadow-sm transition-colors hover:bg-[#F0FDF4] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 active:bg-[#DCFCE7]"
      >
        <Plus className="h-4 w-4" />
        <span>Compose</span>
      </Link>

      <nav aria-label="Mailboxes" className="space-y-0.5">
        {navItems.map(({ href, label, icon: Icon, count, active }) => (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
              active ? 'bg-[#E8F5E9] text-[#166534]' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
          >
            <span className="flex items-center gap-3">
              <Icon className={`h-4 w-4 ${active ? 'text-[#166534]' : 'text-gray-400'}`} />
              <span>{label}</span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                active ? 'bg-[#DCFCE7] font-semibold text-[#166534]' : 'text-gray-400'
              }`}
            >
              {count}
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      <aside className="hidden h-screen w-64 min-w-[256px] select-none border-r border-gray-200 bg-white lg:block">
        {content}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-gray-900/30" onClick={onMobileClose} />
          <aside className="slide-in-left absolute inset-y-0 left-0 w-[min(18rem,85vw)] select-none overflow-y-auto bg-white shadow-xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
};
