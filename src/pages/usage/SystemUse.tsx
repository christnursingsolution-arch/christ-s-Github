import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, Printer, Search } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { BarList, StatTile, downloadCsv, type Column } from "@/components/charts";
import { isAway, usePresenceList, USAGE_PORTALS, type PresenceRow, type UsagePortal } from "@/hooks/usePresence";
import { logActivity, usePrintLog } from "@/lib/activity";
import { navItemFor } from "@/lib/navigation";
import { supabase } from "@/lib/supabase";
import type { AppRole } from "@/lib/types";
import { cn, friendlyError, ROLE_LABELS } from "@/lib/utils";

/* Management: who is in the system right now, and how everyone has used it. */

type Tab = "online" | "usage";

const ROLE_ORDER: AppRole[] = ["super_admin", "admin", "facilitator", "staff", "student"];
const PORTAL_ORDER: UsagePortal[] = ["management", "finance", "admin", "facilitator", "staff", "students"];

const nameOf = (r: { full_name: string | null; email: string | null }) => r.full_name || r.email || "No name";
const roleOf = (roles: AppRole[]) => ROLE_LABELS[ROLE_ORDER.find((r) => roles.includes(r)) ?? roles[0]] ?? "–";

export function pageLabel(path: string | null) {
  if (!path) return "–";
  const section = path.split("/").filter(Boolean)[0] ?? "";
  if (!section || section === "home") return "Home";
  const item = navItemFor(`/${section}`);
  return item?.label ?? section.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function duration(sec: number) {
  if (!sec) return "–";
  if (sec < 60) return "under 1 min";
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

function ago(iso: string | null) {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? "yesterday" : d < 31 ? `${d} days ago` : new Date(iso).toLocaleDateString("en-ZA");
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" }) : "");

export function Dot({ state }: { state: "online" | "away" | "off" }) {
  return (
    <span className="relative inline-flex h-2.5 w-2.5 shrink-0" title={state === "online" ? "Online now" : state === "away" ? "Away" : "Offline"}>
      {state === "online" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" />}
      <span className={cn("relative inline-flex h-2.5 w-2.5 rounded-full", state === "online" ? "bg-green-500" : state === "away" ? "bg-amber-400" : "bg-slate-300")} />
    </span>
  );
}

const stateOf = (r: PresenceRow) => (r.online ? "online" : isAway(r) ? "away" : "off") as "online" | "away" | "off";

export default function SystemUse() {
  const [tab, setTab] = useState<Tab>("online");
  return (
    <div className="space-y-6">
      <PageHeader title="Who's online & system usage" description="See who is signed in right now, in which portal, and draw a report of how everyone has used the system." />
      <div className="flex flex-wrap gap-1 print:hidden">
        {([["online", "Online now"], ["usage", "Usage report"]] as [Tab, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cn("rounded-lg px-4 py-2 text-sm font-medium", tab === k ? "bg-brand-800 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50")}>{label}</button>
        ))}
      </div>
      {tab === "online" ? <OnlineNow /> : <UsageReport />}
    </div>
  );
}

// ---------------------------------------------------------------------
// Online now
// ---------------------------------------------------------------------
function OnlineNow() {
  const list = usePresenceList();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const rows = list.data ?? [];
  const online = rows.filter((r) => r.online);
  const away = rows.filter(isAway);
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const today = rows.filter((r) => r.last_seen && new Date(r.last_seen) >= todayStart);

  const everyone = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rank = (r: PresenceRow) => (r.online ? 0 : isAway(r) ? 1 : 2);
    return rows
      .filter((r) => (!role || r.roles.includes(role as AppRole)) && (!q || nameOf(r).toLowerCase().includes(q) || (r.email ?? "").toLowerCase().includes(q)))
      .sort((a, b) => rank(a) - rank(b) || (b.last_seen ?? "").localeCompare(a.last_seen ?? "") || nameOf(a).localeCompare(nameOf(b)));
  }, [rows, search, role]);

  if (list.isLoading) return <Spinner />;
  if (list.error) return <Alert>{/presence_list|schema cache|does not exist/i.test(String((list.error as Error).message)) ? "Run update 114 in Supabase first (see the README)." : friendlyError(list.error)}</Alert>;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Online now" value={String(online.length)} note="Seen in the last 2½ minutes" />
        <StatTile label="Away" value={String(away.length)} note="Page closed or phone locked, in the last 15 min" />
        <StatTile label="Used the system today" value={String(today.length)} note={`of ${rows.length} people with access`} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PORTAL_ORDER.map((p) => {
          const here = online.filter((r) => r.portal === p);
          return (
            <Card key={p} className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-semibold text-brand-900">{USAGE_PORTALS[p]}</h3>
                <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold", here.length ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500")}>
                  <Dot state={here.length ? "online" : "off"} /> {here.length} online
                </span>
              </div>
              {here.length === 0 ? <p className="text-sm text-slate-500">Nobody right now.</p> : (
                <ul className="divide-y divide-slate-100">
                  {here.map((r) => (
                    <li key={r.user_id} className="flex items-start gap-2.5 py-2">
                      <span className="mt-1.5"><Dot state="online" /></span>
                      <div className="min-w-0 text-sm">
                        <div className="truncate font-medium text-slate-900">{nameOf(r)} <span className="font-normal text-slate-500">· {roleOf(r.roles)}</span></div>
                        <div className="truncate text-xs text-slate-500">On {pageLabel(r.page)} · since {time(r.visit_start)}{r.device ? ` · ${r.device}` : ""}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader title="Everyone" description="Green = online now, orange = away, grey = offline. Refreshes by itself every 20 seconds." />
        <div className="grid gap-2 px-6 pb-3 sm:grid-cols-[1fr_220px]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search a name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Everyone</option>
            {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-6 py-2">Person</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Where</th><th className="px-3 py-2">Device</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {everyone.slice(0, 300).map((r) => {
                const st = stateOf(r);
                return (
                  <tr key={r.user_id}>
                    <td className="px-6 py-2.5"><div className="flex items-center gap-2.5"><Dot state={st} /><span className="font-medium text-slate-900">{nameOf(r)}</span></div></td>
                    <td className="px-3 py-2.5 text-slate-600">{roleOf(r.roles)}</td>
                    <td className="px-3 py-2.5">
                      {st === "online" ? <span className="font-medium text-green-700">Online now</span>
                        : st === "away" ? <span className="text-amber-700">Away · {ago(r.last_seen)}</span>
                        : r.last_seen ? <span className="text-slate-500">{r.signed_out ? "Signed out" : "Last seen"} {ago(r.last_seen)}</span>
                        : <span className="text-slate-400">Not seen yet</span>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{r.portal ? `${USAGE_PORTALS[r.portal]} · ${pageLabel(r.page)}` : "–"}</td>
                    <td className="px-3 py-2.5 text-slate-500">{r.device ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {everyone.length > 300 && <p className="px-6 py-3 text-xs text-slate-500">Showing the first 300 – search to find someone.</p>}
        </div>
      </Card>
      <p className="text-xs text-slate-500">"Not seen yet" means the person has not opened the system since this was switched on.</p>
    </div>
  );
}

// ---------------------------------------------------------------------
// Usage report
// ---------------------------------------------------------------------
interface UsageRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  roles: AppRole[];
  portals: UsagePortal[];
  days_active: number;
  visits: number;
  seconds: number;
  page_views: number;
  actions: number;
  pages: Record<string, number>;
  last_seen: string | null;
}

interface DayRow {
  day: string;
  portal: UsagePortal;
  visits: number;
  seconds: number;
  page_views: number;
  pages: Record<string, number>;
  first_seen: string | null;
  last_seen: string | null;
  actions: number;
}

type Period = "today" | "7" | "30" | "month" | "last-month" | "custom";
const iso = (d: Date) => d.toLocaleDateString("en-CA");

function rangeOf(p: Period, from: string, to: string): [string, string] {
  const now = new Date();
  const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
  if (p === "today") return [iso(now), iso(now)];
  if (p === "7") return [back(6), iso(now)];
  if (p === "30") return [back(29), iso(now)];
  if (p === "month") return [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(now)];
  if (p === "last-month") return [iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), iso(new Date(now.getFullYear(), now.getMonth(), 0))];
  return [from || iso(now), to || iso(now)];
}

const topPages = (pages: Record<string, number>, n = 3) =>
  Object.entries(pages).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${pageLabel(`/${k}`)} (${v})`).join(", ");

function UsageReport() {
  const [period, setPeriod] = useState<Period>("7");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [showIdle, setShowIdle] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [start, end] = rangeOf(period, from, to);
  const label = `System usage ${start} to ${end}`;
  usePrintLog({ type: "usage_report", id: null, label });

  const report = useQuery({
    queryKey: ["usage-report", start, end],
    queryFn: async () => {
      const r = await supabase.rpc("usage_report", { p_from: start, p_to: end });
      if (r.error) throw r.error;
      const portals: { user_id: string; portal: UsagePortal; seconds: number }[] = [];
      for (let at = 0; ; at += 1000) {
        const d = await supabase.from("usage_daily").select("user_id, portal, seconds").gte("day", start).lte("day", end).order("day").order("user_id").order("portal").range(at, at + 999);
        if (d.error) throw d.error;
        portals.push(...((d.data ?? []) as typeof portals));
        if ((d.data ?? []).length < 1000) break;
      }
      return { people: (r.data ?? []) as UsageRow[], portals };
    },
  });

  const people = report.data?.people ?? [];
  const inRole = people.filter((p) => !role || p.roles.includes(role as AppRole));
  const used = inRole.filter((p) => p.seconds > 0 || p.page_views > 0 || p.actions > 0);
  const q = search.trim().toLowerCase();
  const shown = (showIdle ? inRole : used)
    .filter((p) => !q || nameOf(p).toLowerCase().includes(q) || (p.email ?? "").toLowerCase().includes(q))
    .sort((a, b) => b.seconds - a.seconds || b.page_views - a.page_views || nameOf(a).localeCompare(nameOf(b)));

  const total = (k: "seconds" | "visits" | "page_views" | "actions") => used.reduce((n, p) => n + p[k], 0);
  const inRoleIds = new Set(inRole.map((p) => p.user_id));
  const byPortal = PORTAL_ORDER.map((p) => ({ label: USAGE_PORTALS[p], value: (report.data?.portals ?? []).filter((x) => x.portal === p && inRoleIds.has(x.user_id)).reduce((n, x) => n + x.seconds, 0) }))
    .filter((x) => x.value > 0);
  const byRole = ROLE_ORDER.map((r) => ({ label: ROLE_LABELS[r], value: used.filter((p) => roleOf(p.roles) === ROLE_LABELS[r]).reduce((n, p) => n + p.seconds, 0) })).filter((x) => x.value > 0);
  const pageTotals = new Map<string, number>();
  for (const p of used) for (const [k, v] of Object.entries(p.pages)) { const l = pageLabel(`/${k}`); pageTotals.set(l, (pageTotals.get(l) ?? 0) + v); }
  const byPage = [...pageTotals].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 10);

  const columns: Column<UsageRow>[] = [
    { label: "Name", value: nameOf },
    { label: "Email", value: (p) => p.email },
    { label: "Role", value: (p) => roleOf(p.roles) },
    { label: "Portals", value: (p) => p.portals.map((x) => USAGE_PORTALS[x]).join(", ") },
    { label: "Days used", value: (p) => p.days_active },
    { label: "Visits", value: (p) => p.visits },
    { label: "Minutes in the system", value: (p) => Math.round(p.seconds / 60) },
    { label: "Pages opened", value: (p) => p.page_views },
    { label: "Actions (History)", value: (p) => p.actions },
    { label: "Most used", value: (p) => topPages(p.pages, 5) },
    { label: "Last seen", value: (p) => (p.last_seen ? new Date(p.last_seen).toLocaleString("en-ZA") : "Never") },
  ];

  function download() {
    downloadCsv(`system-usage-${start}-to-${end}.csv`, shown, columns);
    logActivity("export", "usage_report", null, label, `${shown.length} people`);
  }

  return (
    <div className="space-y-6">
      <Card className="p-4 print:hidden">
        <div className="grid gap-3 md:grid-cols-[200px_1fr_200px] md:items-end">
          <label className="text-sm font-medium text-slate-700">Period
            <Select className="mt-1" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
              <option value="today">Today</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="month">This month</option>
              <option value="last-month">Last month</option>
              <option value="custom">Choose dates…</option>
            </Select>
          </label>
          {period === "custom" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm font-medium text-slate-700">From<Input className="mt-1" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="text-sm font-medium text-slate-700">To<Input className="mt-1" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
          ) : <p className="pb-2 text-sm text-slate-500">{new Date(start).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" })} – {new Date(end).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" })}</p>}
          <label className="text-sm font-medium text-slate-700">Who
            <Select className="mt-1" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Everyone</option>
              {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
          </label>
        </div>
      </Card>

      <div className="hidden print:block">
        <h2 className="text-lg font-bold">{label}</h2>
      </div>

      {report.isLoading ? <Spinner /> : report.error ? (
        <Alert>{/usage_report|schema cache|does not exist/i.test(String((report.error as Error).message)) ? "Run update 114 in Supabase first (see the README)." : friendlyError(report.error)}</Alert>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatTile label="People who used it" value={String(used.length)} note={`${inRole.length - used.length} did not sign in`} />
            <StatTile label="Time in the system" value={duration(total("seconds"))} />
            <StatTile label="Visits" value={String(total("visits"))} />
            <StatTile label="Pages opened" value={String(total("page_views"))} />
            <StatTile label="Actions" value={String(total("actions"))} note="Saved, sent, printed… (History)" />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-4"><h3 className="mb-3 font-semibold text-brand-900">Time per portal</h3><BarList data={byPortal} format={duration} /></Card>
            <Card className="p-4"><h3 className="mb-3 font-semibold text-brand-900">Time per role</h3><BarList data={byRole} format={duration} /></Card>
            <Card className="p-4"><h3 className="mb-3 font-semibold text-brand-900">Most used parts</h3><BarList data={byPage} format={(n) => `${n} opened`} /></Card>
          </div>

          <Card>
            <CardHeader title="Per person" description="Click a name to see that person day by day."
              action={<div className="flex gap-2 print:hidden">
                <Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
                <Button size="sm" variant="outline" onClick={download} disabled={!shown.length}><Download className="h-4 w-4" /> Excel</Button>
              </div>} />
            <div className="flex flex-wrap items-center gap-3 px-6 pb-3 print:hidden">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input className="pl-9" placeholder="Search a name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={showIdle} onChange={(e) => setShowIdle(e.target.checked)} className="h-4 w-4 accent-brand-700" /> Also show people who did not use it
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-6 py-2">Person</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Portals</th>
                    <th className="px-3 py-2 text-right">Days</th><th className="px-3 py-2 text-right">Visits</th><th className="px-3 py-2 text-right">Time</th>
                    <th className="px-3 py-2 text-right">Pages</th><th className="px-3 py-2 text-right">Actions</th><th className="px-3 py-2">Most used</th><th className="px-3 py-2">Last seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map((p) => (
                    <Fragment key={p.user_id}>
                      <tr className="cursor-pointer hover:bg-brand-50/40" onClick={() => setOpen(open === p.user_id ? null : p.user_id)}>
                        <td className="px-6 py-2.5">
                          <div className="flex items-center gap-1.5 whitespace-nowrap font-medium text-slate-900">
                            {open === p.user_id ? <ChevronDown className="h-4 w-4 text-slate-400 print:hidden" /> : <ChevronRight className="h-4 w-4 text-slate-400 print:hidden" />}
                            {nameOf(p)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{roleOf(p.roles)}</td>
                        <td className="px-3 py-2.5 text-slate-600">{p.portals.map((x) => USAGE_PORTALS[x].replace(" Portal", "").replace(" portal", "")).join(", ") || "–"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{p.days_active || "–"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{p.visits || "–"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{duration(p.seconds)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{p.page_views || "–"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{p.actions || "–"}</td>
                        <td className="max-w-[220px] truncate px-3 py-2.5 text-slate-600" title={topPages(p.pages, 8)}>{topPages(p.pages) || "–"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{ago(p.last_seen)}</td>
                      </tr>
                      {open === p.user_id && <tr><td colSpan={10} className="bg-slate-50 px-6 py-4"><PersonDays userId={p.user_id} from={start} to={end} /></td></tr>}
                    </Fragment>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={10} className="px-6 py-8 text-center text-slate-500">Nobody used the system in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="text-xs text-slate-500">
            Time counts only while the system is open on the screen. "Actions" are the things recorded in History (payments captured, messages sent, documents printed and so on).
            Let staff and learners know that system use is recorded (POPIA).
          </p>
        </>
      )}
    </div>
  );
}

function PersonDays({ userId, from, to }: { userId: string; from: string; to: string }) {
  const days = useQuery({
    queryKey: ["usage-days", userId, from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("usage_report_days", { p_user: userId, p_from: from, p_to: to });
      if (error) throw error;
      return (data ?? []) as DayRow[];
    },
  });
  if (days.isLoading) return <Spinner />;
  if (days.error) return <Alert>{friendlyError(days.error)}</Alert>;
  const rows = days.data ?? [];
  if (!rows.length) return <p className="text-sm text-slate-500">No days with use in this period.</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
        <tr><th className="py-1.5 pr-3">Day</th><th className="py-1.5 pr-3">Portal</th><th className="py-1.5 pr-3">From – to</th><th className="py-1.5 pr-3 text-right">Visits</th><th className="py-1.5 pr-3 text-right">Time</th><th className="py-1.5 pr-3 text-right">Pages</th><th className="py-1.5 pr-3 text-right">Actions</th><th className="py-1.5">Parts used</th></tr>
      </thead>
      <tbody className="divide-y divide-slate-200">
        {rows.map((d) => (
          <tr key={d.day + d.portal}>
            <td className="py-1.5 pr-3">{new Date(d.day).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}</td>
            <td className="py-1.5 pr-3"><Badge tone="slate">{USAGE_PORTALS[d.portal] ?? d.portal}</Badge></td>
            <td className="py-1.5 pr-3 text-slate-600">{time(d.first_seen)} – {time(d.last_seen)}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{d.visits}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{duration(d.seconds)}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{d.page_views}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{d.actions}</td>
            <td className="py-1.5 text-slate-600">{topPages(d.pages, 6) || "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
