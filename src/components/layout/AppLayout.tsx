import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ArrowLeft, ChevronsLeft, ChevronsRight, LogOut, Menu, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { HUBS, NAV_ITEMS, SECTIONS, hubTabs, navItemFor, type HubKey, type NavItem } from "@/lib/navigation";
import { useQualifications } from "@/hooks/useReferenceData";
import { useNavBadges } from "@/hooks/useNavBadges";
import { cn, ROLE_LABELS } from "@/lib/utils";
import { Logo } from "./Logo";
import { NotificationBell } from "./NotificationBell";
import { GlobalSearch } from "./GlobalSearch";
import { PortalPreviewBanner, PortalPreviewMenu } from "./PortalPreview";
import { useIsOnlineLearner } from "@/lib/portal";
import { usePresenceList } from "@/hooks/usePresence";

export function AppLayout() {
  const { profile, primaryRole, hasRole, signOut, session, preview } = useAuth();
  useQualifications(); // so CPD units are labelled Theory / Practical everywhere
  const online = useIsOnlineLearner();
  // "My Online Portal" only for online learners.
  const tabsOf = (h: HubKey) => hubTabs(h, hasRole).filter((t) => (!t.onlineOnly || (hasRole("student") && online === true))
    && !(t.notOnline && online === true && !hasRole("super_admin", "admin", "facilitator", "staff")));
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const atHome = location.pathname === "/";
  // Back returns to the same place on the page: remember how far each page was scrolled,
  // and scroll there again when coming back (the page may still be loading, so try for a few seconds).
  const mainRef = useRef<HTMLElement>(null);
  const navType = useNavigationType();
  const scrollKey = `scroll:${location.key}`;
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const save = () => sessionStorage.setItem(scrollKey, String(el.scrollTop));
    el.addEventListener("scroll", save, { passive: true });
    return () => el.removeEventListener("scroll", save);
  }, [scrollKey]);
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const saved = Number(sessionStorage.getItem(scrollKey) ?? 0);
    if (navType !== "POP" || !saved) { if (navType === "PUSH") el.scrollTop = 0; return; }
    let tries = 0;
    const t = window.setInterval(() => {
      el.scrollTop = saved;
      if (Math.abs(el.scrollTop - saved) < 2 || ++tries > 40) window.clearInterval(t);
    }, 75);
    return () => window.clearInterval(t);
  }, [scrollKey, navType]);
  /** Back: the previous page in the system, or one level up (e.g. a learner file → Student Management). */
  function goBack() {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) return navigate(-1);
    const parts = location.pathname.split("/").filter(Boolean);
    navigate(parts.length > 1 ? `/${parts.slice(0, -1).join("/")}` : "/");
  }
  const current = navItemFor(location.pathname);
  const rawBadges = useNavBadges().data ?? {};
  // A joined page's menu item opens its first tab this person may see, and adds up its tabs' counters.
  const hubOf = (item: NavItem) => (Object.keys(HUBS) as HubKey[]).find((h) => HUBS[h].menuKey === item.key);
  const items = NAV_ITEMS.filter((item) => !item.inHub && hasRole(...item.roles))
    .map((item) => {
      const hub = hubOf(item);
      if (!hub) return { item, path: item.path, hub: undefined as HubKey | undefined };
      const tabs = tabsOf(hub);
      return tabs.length ? { item, path: tabs[0].path, hub } : null;
    })
    .filter(Boolean) as { item: NavItem; path: string; hub?: HubKey }[];
  const badges: Record<string, number> = { ...rawBadges };
  for (const h of Object.keys(HUBS) as HubKey[]) {
    badges[HUBS[h].menuKey] = tabsOf(h).reduce((n, t) => n + (rawBadges[t.key] ?? 0), 0);
  }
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
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {SECTIONS.map((section) => {
          const inSection = items.filter((x) => x.item.section === section);
          if (!inSection.length) return null;
          const open = isMobile || !collapsed;
          return (
            <div key={section} className="mb-2">
              {open ? (
                <div className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.14em] text-brand-300">{section}</div>
              ) : (
                <div className="mx-3 my-2 border-t border-white/10" />
              )}
              <div className="space-y-0.5">
                {inSection.map(({ item, path, hub }) => {
                  const active = hub ? current?.inHub === hub || current?.key === item.key : current?.key === item.key;
                  return (
                    <NavLink
                      key={item.key}
                      to={path}
                      end={path === "/"}
                      onClick={() => setMobileOpen(false)}
                      title={!isMobile && collapsed ? item.label : undefined}
                      className={cn(
                        "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                        active ? "bg-gold-400 font-semibold text-brand-950 shadow" : "text-brand-100 hover:bg-white/10 hover:text-white",
                      )}
                    >
                      <item.icon className="h-[18px] w-[18px] shrink-0" />
                      {open && (
                        <>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{item.label}</span>
                            {/* The tag (e.g. JOINED) under the name, not on the side. */}
                            {item.tag && <span className={cn("block text-[9px] font-semibold uppercase leading-tight tracking-wide", active ? "text-brand-900/70" : "text-gold-300/80")}>{item.tag.toLowerCase()}</span>}
                          </span>
                          {(badges[item.key] ?? 0) > 0 && (
                            <span className={cn("rounded-full px-2 text-xs font-bold", active ? "bg-brand-900 text-white" : "bg-gold-400 text-brand-950")}>{badges[item.key]}</span>
                          )}
                          {item.phase !== "live" && (
                            <span className={cn("rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide", active ? "bg-brand-900/15 text-brand-900" : "bg-gold-400/90 text-brand-950")}>Soon</span>
                          )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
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

  const hub = current?.inHub;
  const tabs = hub ? tabsOf(hub) : [];
  const menuItem = hub ? NAV_ITEMS.find((i) => i.key === HUBS[hub].menuKey) : current;
  const section = menuItem?.section;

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
        <header className="flex h-16 shrink-0 print:hidden items-center justify-between gap-2 border-b border-slate-200 bg-white px-2 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
            <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-brand-800 hover:bg-brand-50 lg:hidden" aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            {!atHome && (
              <button onClick={goBack} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50" title="Go back" aria-label="Go back">
                <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Back</span>
              </button>
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold uppercase tracking-wider text-gold-600">CNS-IMS{section ? ` · ${section}` : ""}</div>
              <div className="truncate text-sm font-semibold text-brand-900">{hub ? HUBS[hub].title : current?.label ?? "Institutional Management System"}</div>
            </div>
          </div>
          {hasRole("super_admin", "admin", "facilitator") && <GlobalSearch />}
          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
            <div className="hidden sm:block"><OnlinePill /></div>
            <PortalPreviewMenu />
            {/* Previewing another portal: not Management's own notifications. */}
            {!preview || preview.portal === "admin" ? <NotificationBell /> : null}
            <div className="hidden text-right sm:block">
              <div className="text-sm font-medium text-slate-800">{name}</div>
              <div className="text-xs text-slate-500">{primaryRole ? ROLE_LABELS[primaryRole] : ""}</div>
            </div>
            <div className="hidden h-9 w-9 items-center justify-center rounded-full bg-brand-800 sm:flex text-sm font-semibold text-gold-400">{initials}</div>
            <button onClick={signOut} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600" title="Sign out" aria-label="Sign out">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>
        <PortalPreviewBanner />
        <main ref={mainRef} className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 print:overflow-visible print:p-0">
          {hub && tabs.length > 0 && (
            <div className="mb-6 print:hidden">
              <div className="hidden text-xs font-bold uppercase tracking-wider text-gold-600 sm:block">CNS-IMS · {section} · {HUBS[hub].title}</div>
              <h1 className="mt-0.5 hidden text-2xl font-bold text-brand-900 sm:block">{HUBS[hub].title}</h1>
              <p className="mt-0.5 hidden text-sm text-slate-500 sm:block">{HUBS[hub].description}</p>
              {/* Phones: the tabs wrap onto a second line so every tab can be seen; bigger screens: one scrolling row. */}
              {tabs.length > 1 && <div className="mt-0 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:mt-3 sm:flex-nowrap sm:overflow-x-auto">
                {tabs.map((t) => (
                  <NavLink key={t.key} to={t.path} end
                    className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition sm:px-4",
                      current?.key === t.key ? "bg-brand-800 text-white shadow" : "text-slate-600 hover:bg-brand-50")}>
                    {t.label}
                    {(rawBadges[t.key] ?? 0) > 0 && <span className="rounded-full bg-gold-400 px-1.5 text-xs font-bold text-brand-950">{rawBadges[t.key]}</span>}
                  </NavLink>
                ))}
              </div>}
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Management: how many people are signed in right now (green dot), opens "Who's online". */
function OnlinePill() {
  const { realRoles } = useAuth();
  const navigate = useNavigate();
  const isMgmt = realRoles.includes("super_admin");
  const list = usePresenceList(isMgmt);
  if (!isMgmt || list.error || !list.data) return null;
  const n = list.data.filter((r) => r.online).length;
  return (
    <button onClick={() => navigate("/system-use")} title="Who's online" aria-label={`${n} people online now`}
      className="flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700 hover:bg-green-100">
      <span className="relative inline-flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500" />
      </span>
      {n} <span className="hidden sm:inline">online</span>
    </button>
  );
}
