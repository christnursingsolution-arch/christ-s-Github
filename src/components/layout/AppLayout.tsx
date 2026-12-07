import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronsLeft, ChevronsRight, LogOut, Menu, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { NAV_ITEMS } from "@/lib/navigation";
import { useQualifications } from "@/hooks/useReferenceData";
import { useNavBadges } from "@/hooks/useNavBadges";
import { cn, ROLE_LABELS } from "@/lib/utils";
import { Logo } from "./Logo";
import { NotificationBell } from "./NotificationBell";

export function AppLayout() {
  const { profile, primaryRole, hasRole, signOut, session } = useAuth();
  useQualifications(); // so CPD units are labelled Theory / Practical everywhere
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const atHome = location.pathname === "/";
  /** Back: the previous page in the system, or one level up (e.g. a learner file → Student Management). */
  function goBack() {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) return navigate(-1);
    const parts = location.pathname.split("/").filter(Boolean);
    navigate(parts.length > 1 ? `/${parts.slice(0, -1).join("/")}` : "/");
  }
  const items = NAV_ITEMS.filter((item) => hasRole(...item.roles));
  const badges = useNavBadges().data ?? {};
  const name = profile?.full_name || session?.user.email || "User";
  const initials = name.split(/[\s@]/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");

  const sidebar = (isMobile: boolean) => (
    <aside
      className={cn(
        "flex h-full flex-col bg-gradient-to-b from-brand-900 via-brand-800 to-brand-900 text-brand-100",
        isMobile ? "w-72" : collapsed ? "w-[76px]" : "w-72",
        "transition-[width] duration-200",
      )}
    >
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <Logo collapsed={!isMobile && collapsed} />
        {isMobile && (
          <button onClick={() => setMobileOpen(false)} className="rounded p-1 text-brand-200 hover:bg-white/10" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        )}
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
        {items.map((item) => (
          <NavLink
            key={item.key}
            to={item.path}
            end={item.path === "/"}
            onClick={() => setMobileOpen(false)}
            title={!isMobile && collapsed ? item.label : undefined}
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                isActive ? "bg-gold-400 font-semibold text-brand-950 shadow" : "text-brand-100 hover:bg-white/10 hover:text-white",
              )
            }
          >
            <item.icon className="h-[18px] w-[18px] shrink-0" />
            {(isMobile || !collapsed) && (
              <>
                <span className="flex-1 truncate">{item.label}</span>
                {(badges[item.key] ?? 0) > 0 && (
                  <span className="rounded-full bg-gold-400 px-2 text-xs font-bold text-brand-950 group-[.bg-gold-400]:bg-brand-900 group-[.bg-gold-400]:text-white">{badges[item.key]}</span>
                )}
                {item.phase !== "live" && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-brand-200 group-[.bg-gold-400]:bg-brand-900/15 group-[.bg-gold-400]:text-brand-900">
                    Soon
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      {!isMobile && (
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-2 border-t border-white/10 px-6 py-3 text-xs text-brand-200 hover:text-white"
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse menu</>}
        </button>
      )}
    </aside>
  );

  const current = NAV_ITEMS.find((i) => (i.path === "/" ? location.pathname === "/" : location.pathname.startsWith(i.path)));

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 print:block print:h-auto print:overflow-visible print:bg-white">
      <div className="hidden lg:flex print:!hidden">{sidebar(false)}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <div className="relative z-50">{sidebar(true)}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 print:hidden items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-brand-800 hover:bg-brand-50 lg:hidden" aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            {!atHome && (
              <button onClick={goBack} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50" title="Go back" aria-label="Go back">
                <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Back</span>
              </button>
            )}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-gold-600">CNS-IMS</div>
              <div className="text-sm font-semibold text-brand-900">{current?.label ?? "Institutional Management System"}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <NotificationBell />
            <div className="hidden text-right sm:block">
              <div className="text-sm font-medium text-slate-800">{name}</div>
              <div className="text-xs text-slate-500">{primaryRole ? ROLE_LABELS[primaryRole] : ""}</div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-800 text-sm font-semibold text-gold-400">{initials}</div>
            <button onClick={signOut} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600" title="Sign out" aria-label="Sign out">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 print:overflow-visible print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
