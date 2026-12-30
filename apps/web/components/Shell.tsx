"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth-context.tsx";
import { apiFetch } from "../lib/api.ts";
import {
  HomeIcon,
  BuildingIcon,
  PostIcon,
  UsersIcon,
  CalendarIcon,
  ChartIcon,
  PlugIcon,
  WalletIcon,
  SettingsIcon,
  MenuIcon,
  CloseIcon,
  MoreIcon,
  ChevronDownIcon,
  LogoutIcon,
  SparkleIcon
} from "./icons.tsx";

const NAV_ITEMS = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/listings", label: "Listings", icon: BuildingIcon },
  { href: "/posts", label: "Posts", icon: PostIcon },
  { href: "/leads", label: "Leads", icon: UsersIcon },
  { href: "/visits", label: "Site visits", icon: CalendarIcon },
  { href: "/analytics", label: "Analytics", icon: ChartIcon },
  { href: "/integrations", label: "Integrations", icon: PlugIcon },
  { href: "/wallet", label: "Plan & minutes", icon: WalletIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon }
];

const BOTTOM_NAV_ITEMS = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/listings", label: "Listings", icon: BuildingIcon },
  { href: "/posts", label: "Posts", icon: PostIcon },
  { href: "/leads", label: "Leads", icon: UsersIcon }
];

function initials(email: string | null): string {
  if (!email) return "?";
  const name = email.split("@")[0] ?? "";
  const parts = name.split(/[._-]/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function NavLinks({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              className={`group flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                active ? "bg-white/10 text-white" : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
              }`}
            >
              <Icon
                className={`shrink-0 transition-colors ${active ? "text-brand-400" : "text-slate-500 group-hover:text-slate-300"}`}
                width={18}
                height={18}
              />
              <span>{item.label}</span>
              {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand-400" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Signed out, or signed in for the first time with no agency yet.
  const redirectTo = auth.loading ? null : !auth.signedIn ? "/login" : auth.orgs.length === 0 ? "/welcome" : null;
  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (auth.loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex items-center gap-2.5 text-sm text-slate-400">
          <span className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-brand-600 animate-spin" />
          Loading ListToVisit…
        </div>
      </div>
    );
  }

  if (redirectTo) return null;

  async function signOut() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const currentLabel = NAV_ITEMS.find((i) => (i.href === "/" ? pathname === "/" : pathname.startsWith(i.href)))?.label ?? "ListToVisit";
  const isBottomActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const moreActive = !BOTTOM_NAV_ITEMS.some((i) => isBottomActive(i.href));

  return (
    <div className="min-h-screen md:flex bg-slate-50">
      {/* Mobile top bar */}
      <header className="md:hidden sticky top-0 z-20 flex items-center justify-between bg-white/90 backdrop-blur-md border-b border-slate-200 px-4 py-3">
        <button
          aria-label="Open navigation"
          onClick={() => setDrawerOpen(true)}
          className="p-1.5 -ml-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
        >
          <MenuIcon width={20} height={20} />
        </button>
        <div className="font-semibold text-sm text-slate-900">{currentLabel}</div>
        <Link
          href="/settings"
          className="w-8 h-8 rounded-full bg-brand-600 text-white text-[11px] font-semibold flex items-center justify-center"
        >
          {initials(auth.email)}
        </Link>
      </header>

      {/* Desktop sidebar */}
      <nav className="hidden md:flex md:flex-col md:w-64 bg-slate-900 px-3 py-5 md:sticky md:top-0 md:h-screen shrink-0">
        <div className="flex items-center gap-2 px-2 mb-6">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center shadow-sm shadow-brand-600/40">
            <SparkleIcon width={16} height={16} className="text-white" />
          </div>
          <div className="font-semibold text-[15px] text-white tracking-tight">ListToVisit</div>
        </div>

        <OrgPicker auth={auth} />

        <div className="flex-1 overflow-y-auto -mx-1 px-1">
          <NavLinks pathname={pathname} />
        </div>

        <div className="pt-3 mt-3 border-t border-white/10">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg">
            <div className="w-8 h-8 rounded-full bg-white/10 text-slate-200 text-[11px] font-semibold flex items-center justify-center shrink-0">
              {initials(auth.email)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-200 truncate">{auth.email}</div>
              <div className="text-[11px] text-slate-500">{auth.roleForSelectedOrg?.toLowerCase().replace(/_/g, " ") ?? "member"}</div>
            </div>
            <button
              onClick={signOut}
              aria-label="Sign out"
              title="Sign out"
              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-md shrink-0"
            >
              <LogoutIcon width={16} height={16} />
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="md:hidden fixed inset-0 z-30">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px] animate-fade-in" onClick={() => setDrawerOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[80%] bg-slate-900 shadow-2xl flex flex-col px-3 py-5 overflow-y-auto animate-slide-up">
            <div className="flex items-center justify-between mb-6 px-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center">
                  <SparkleIcon width={16} height={16} className="text-white" />
                </div>
                <div className="font-semibold text-[15px] text-white tracking-tight">ListToVisit</div>
              </div>
              <button
                aria-label="Close navigation"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 text-slate-400 hover:bg-white/10 hover:text-white rounded-lg"
              >
                <CloseIcon width={18} height={18} />
              </button>
            </div>
            <OrgPicker auth={auth} />
            <NavLinks pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
            <div className="pt-3 mt-3 border-t border-white/10">
              <button
                onClick={signOut}
                className="flex items-center gap-2.5 w-full px-2 py-2 rounded-lg text-sm text-slate-400 hover:text-white hover:bg-white/5"
              >
                <LogoutIcon width={16} height={16} />
                Sign out
                <span className="ml-auto text-xs text-slate-500 truncate max-w-[120px]">{auth.email}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 min-w-0 p-4 pb-24 md:p-8 md:pb-10 max-w-6xl mx-auto w-full">{children}</main>

      {/* Mobile bottom navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-20 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)]">
        <ul className="flex items-stretch justify-between">
          {BOTTOM_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isBottomActive(item.href);
            return (
              <li key={item.href} className="flex-1">
                <Link
                  href={item.href}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition-colors ${
                    active ? "text-brand-600" : "text-slate-400"
                  }`}
                >
                  <Icon width={20} height={20} />
                  {item.label}
                </Link>
              </li>
            );
          })}
          <li className="flex-1">
            <button
              onClick={() => setDrawerOpen(true)}
              className={`w-full flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition-colors ${
                moreActive ? "text-brand-600" : "text-slate-400"
              }`}
            >
              <MoreIcon width={20} height={20} />
              More
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}

function OrgPicker({ auth }: { auth: ReturnType<typeof useAuth> }) {
  if (auth.orgs.length > 1) {
    return (
      <div className="relative mb-4">
        <select
          className="w-full appearance-none bg-white/5 border border-white/10 text-slate-100 rounded-lg pl-3 pr-8 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brand-500/40 hover:bg-white/10 transition-colors"
          value={auth.selectedOrgId ?? ""}
          onChange={(e) => auth.setSelectedOrgId(e.target.value)}
        >
          {auth.orgs.map((org) => (
            <option key={org.id} value={org.id} className="text-slate-900">
              {org.name}
            </option>
          ))}
        </select>
        <ChevronDownIcon width={14} height={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
      </div>
    );
  }
  if (auth.orgs.length === 1) {
    return (
      <div className="text-sm font-medium text-slate-300 mb-4 px-2 py-2 rounded-lg bg-white/5 border border-white/10 truncate">
        {auth.orgs[0]?.name}
      </div>
    );
  }
  return null;
}
