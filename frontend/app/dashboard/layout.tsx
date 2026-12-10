'use client';

// Shared layout for all /dashboard/* routes. Guards the dashboard behind
// authentication (redirects to /login when there is no session), shows a
// loading spinner while the session is being resolved, and renders the
// persistent sidebar alongside the routed page content.

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Menu } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { Sidebar } from '@/components/layout/Sidebar';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);
  const closeNav = useCallback(() => setNavOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
          <span className="text-sm text-gray-500 font-medium">Loading session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="flex h-screen bg-white overflow-hidden">
      <Sidebar mobileOpen={navOpen} onMobileClose={closeNav} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone and tablet bar: the sidebar becomes a drawer below lg */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-gray-200 px-3 lg:hidden">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label="Open menu"
            aria-expanded={navOpen}
            className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Link href="/dashboard" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#00A36C] text-sm font-bold text-white">
              R
            </span>
            <span className="font-semibold tracking-tight text-gray-900">Reach-Inbox</span>
          </Link>
        </div>

        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-white">{children}</main>
      </div>
    </div>
  );
}
