import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Mail, Printer } from "lucide-react";
import { Alert, Button, PageHeader, Spinner } from "@/components/ui";
import { BarList, ColumnChart, ReportCard, StatTile, type Datum } from "@/components/charts";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { EMAIL_FUNCTION, supabase } from "@/lib/supabase";
import { APP_STATUS_LABELS, PAYMENT_CATEGORY_LABELS, STATUS_LABELS, cn, formatRand, friendlyError } from "@/lib/utils";
import { logActivity } from "@/lib/activity";

// ---------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------
type Period = "month" | "3m" | "year" | "12m" | "all";
const PERIODS: { key: Period; label: string }[] = [
  { key: "month", label: "This month" }, { key: "3m", label: "Last 3 months" }, { key: "year", label: "This year" },
  { key: "12m", label: "Last 12 months" }, { key: "all", label: "All time" },
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function periodStart(p: Period): string {
  const now = new Date();
  if (p === "month") return iso(new Date(now.getFullYear(), now.getMonth(), 1));
  if (p === "3m") return iso(new Date(now.getFullYear(), now.getMonth() - 2, 1));
  if (p === "year") return iso(new Date(now.getFullYear(), 0, 1));
  if (p === "12m") return iso(new Date(now.getFullYear(), now.getMonth() - 11, 1));
  return "2000-01-01";
}
/** Month keys "2026-12" from the start of the period to this month (at most 36). */
function monthKeys(from: string, earliest?: string): string[] {
  const start = from === "2000-01-01" && earliest ? earliest : from;
  const now = new Date();
  let d = new Date(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth(), 1);
  const out: string[] = [];
  while (d <= end) { out.push(iso(d).slice(0, 7)); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
  return out.slice(-36);
}
const monthLabel = (k: string, many: boolean) => {
  const d = new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1);
  return d.toLocaleDateString("en-ZA", many ? { month: "short", year: "2-digit" } : { month: "short" });
};
const pct = (n: number) => `${Math.round(n)}%`;
const num1 = (n: number) => String(Math.round(n * 10) / 10);
const rand = (n: number) => (n >= 100_000 ? `R${Math.round(n / 1000)}K` : formatRand(n).replace(",00", ""));

// ---------------------------------------------------------------------
// Data (read in pages of 1000 rows)
// ---------------------------------------------------------------------
async function fetchAll<T>(make: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) throw error;
    out.push(...(data as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

interface Stu { id: string; first_names: string; surname: string; student_number: string; status: keyof typeof STATUS_LABELS; registration_date: string; qualification_id: string | null; group_id: string | null }
interface App { id: string; status: keyof typeof APP_STATUS_LABELS; created_at: string; qualification_id: string | null; how_heard: string | null }
interface Att { status: "present" | "late" | "absent" | "excused"; student_id: string; class_sessions: { session_date: string; group_id: string } }
interface Res { outcome: "competent" | "not_yet_competent" | null; percent: number | null; student_id: string; assessments: { assessment_date: string; module_id: string | null; published: boolean } }
interface Pay { amount: number; category: keyof typeof PAYMENT_CATEGORY_LABELS; payment_date: string }
interface Plc { id: string; student_id: string; required_hours: number | null; status: "planned" | "active" | "completed" | "cancelled"; placement_type: string }
interface Log { placement_id: string; student_id: string; entry_date: string; hours: number; status: "pending" | "approved" | "rejected" }
interface Uni { item_name: string; size: string | null; quantity: number; total: number; status: "ordered" | "ready" | "collected" | "cancelled"; created_at: string }
interface Acc { student_id: string; outstanding: number; overdue_balance: number; months_overdue: number }

function useReportData(from: string, mgmt: boolean) {
  return useQuery({
    queryKey: ["reports", from, mgmt],
    staleTime: 60_000,
    queryFn: async () => {
      const [students, apps, att, res, modules] = await Promise.all([
        fetchAll<Stu>(() => supabase.from("students").select("id, first_names, surname, student_number, status, registration_date, qualification_id, group_id").order("id")),
        fetchAll<App>(() => supabase.from("applications").select("id, status, created_at, qualification_id, how_heard").gte("created_at", from).order("id")),
        fetchAll<Att>(() => supabase.from("attendance").select("status, student_id, class_sessions!inner(session_date, group_id)").gte("class_sessions.session_date", from).order("id")),
        fetchAll<Res>(() => supabase.from("assessment_results").select("outcome, percent, student_id, assessments!inner(assessment_date, module_id, published)").gte("assessments.assessment_date", from).order("id")),
        supabase.from("modules").select("id, title, code").then((r) => (r.data ?? []) as { id: string; title: string; code: string | null }[]),
      ]);
      // Practical training and uniforms: an empty list if that part of the system is not switched on yet.
      const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
      const [placements, logs, uniforms] = await Promise.all([
        safe(fetchAll<Plc>(() => supabase.from("placements").select("id, student_id, required_hours, status, placement_type").order("id"))),
        safe(fetchAll<Log>(() => supabase.from("logbook_entries").select("placement_id, student_id, entry_date, hours, status").order("id"))),
        safe(fetchAll<Uni>(() => supabase.from("uniform_orders").select("item_name, size, quantity, total, status, created_at").gte("created_at", from).order("id"))),
      ]);
      let pays: Pay[] = [];
      let accounts: Acc[] = [];
      if (mgmt) {
        pays = await fetchAll<Pay>(() => supabase.from("payments").select("amount, category, payment_date, method").gte("payment_date", from).order("id"));
        pays = pays.filter((x) => (x as { method?: string }).method !== "academy"); // paid by the academy = not money received
        const a = await supabase.rpc("fee_accounts");
        accounts = (a.data ?? []) as Acc[];
      }
      return { students, apps, att, res, modules, pays, accounts, placements, logs, uniforms };
    },
  });
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
export default function Reports() {
  const { hasRole } = useAuth();
  const mgmt = hasRole("super_admin");
  const [period, setPeriod] = useState<Period>("12m");
  // Which report to show: everything, or one report on its own (kept in the address so it can be bookmarked).
  const [params, setParams] = useSearchParams();
  const VIEWS = [
    { key: "all", label: "All reports" }, { key: "learners", label: "Learners" }, { key: "admissions", label: "Admissions" },
    { key: "attendance", label: "Attendance" }, { key: "results", label: "Results" }, { key: "practical", label: "Practical training" },
    { key: "uniforms", label: "Uniform sales" }, ...(mgmt ? [{ key: "finance", label: "Finance" }] : []),
  ];
  const view = VIEWS.some((v) => v.key === params.get("show")) ? params.get("show")! : "all";
  const setView = (k: string) => setParams(k === "all" ? {} : { show: k }, { replace: true });
  const shows = (k: string) => view === "all" || view === k;
  const viewLabel = VIEWS.find((v) => v.key === view)!.label;
  const from = periodStart(period);
  const q = useReportData(from, mgmt);
  const quals = useQualifications();
  const groups = useGroups();
  const qName = (id: string | null) => quals.data?.find((x) => x.id === id)?.title ?? "No course";
  const gName = (id: string | null) => groups.data?.find((x) => x.id === id)?.name ?? "No group";
  const periodLabel = PERIODS.find((p) => p.key === period)!.label.toLowerCase();

  const r = useMemo(() => {
    if (!q.data) return null;
    const { students, apps, att, res, modules, pays, accounts, placements, logs, uniforms } = q.data;
    const earliest = [students.map((s) => s.registration_date).sort()[0], apps.map((a) => a.created_at).sort()[0]].filter(Boolean).sort()[0];
    const months = monthKeys(from, earliest);
    const many = months.length > 12;
    const perMonth = (dates: string[], weights?: number[]): Datum[] => {
      const m = new Map(months.map((k) => [k, 0]));
      dates.forEach((d, i) => { const k = d.slice(0, 7); if (m.has(k)) m.set(k, m.get(k)! + (weights ? weights[i] : 1)); });
      return months.map((k) => ({ label: monthLabel(k, many), value: m.get(k)! }));
    };
    const countBy = <T,>(rows: T[], key: (r: T) => string): Datum[] => {
      const m = new Map<string, number>();
      rows.forEach((x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1));
      return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    };

    // Learners
    const newStudents = students.filter((s) => s.registration_date >= from);
    const current = students.filter((s) => s.status === "active" || s.status === "pending");
    // Admissions
    const enrolled = apps.filter((a) => a.status === "enrolled").length;
    // Attendance (excused not counted)
    const counted = att.filter((a) => a.status !== "excused");
    const isIn = (a: Att) => a.status === "present" || a.status === "late";
    const rate = (rows: Att[]) => (rows.length ? (rows.filter(isIn).length / rows.length) * 100 : 0);
    const attByMonth: Datum[] = months.map((k) => {
      const rows = counted.filter((a) => a.class_sessions.session_date.slice(0, 7) === k);
      return { label: monthLabel(k, many), value: rate(rows), hint: rows.length ? `${rows.length} marks` : "no classes" };
    });
    const byGroup = new Map<string, Att[]>();
    counted.forEach((a) => byGroup.set(a.class_sessions.group_id, [...(byGroup.get(a.class_sessions.group_id) ?? []), a]));
    const attGroups: Datum[] = [...byGroup.entries()].map(([g, rows]) => ({ label: gName(g), value: rate(rows), hint: `${rows.length} marks` })).sort((a, b) => a.value - b.value);
    const byStudent = new Map<string, Att[]>();
    counted.forEach((a) => byStudent.set(a.student_id, [...(byStudent.get(a.student_id) ?? []), a]));
    const sName = (id: string) => { const s = students.find((x) => x.id === id); return s ? `${s.first_names} ${s.surname} (${s.student_number})` : "Learner"; };
    const lowAtt = [...byStudent.entries()].filter(([, rows]) => rows.length >= 3)
      .map(([id, rows]) => ({ label: sName(id), value: rate(rows), hint: `${rows.filter(isIn).length} of ${rows.length}` }))
      .filter((x) => x.value < 80).sort((a, b) => a.value - b.value);
    // Results
    const outcomes = res.filter((x) => x.outcome && x.assessments.published);
    const passRate = outcomes.length ? (outcomes.filter((x) => x.outcome === "competent").length / outcomes.length) * 100 : 0;
    const byModule = new Map<string, Res[]>();
    outcomes.forEach((x) => { const k = x.assessments.module_id ?? "none"; byModule.set(k, [...(byModule.get(k) ?? []), x]); });
    const modName = (id: string) => { const m = modules.find((x) => x.id === id); return m ? `${m.code ? `${m.code} ` : ""}${m.title}` : "Other assessments"; };
    const passModules: Datum[] = [...byModule.entries()].map(([id, rows]) => ({
      label: modName(id), value: (rows.filter((x) => x.outcome === "competent").length / rows.length) * 100, hint: `${rows.length} results`,
    })).sort((a, b) => a.value - b.value);
    const nyc = countBy(outcomes.filter((x) => x.outcome === "not_yet_competent"), (x) => sName(x.student_id)).slice(0, 15);
    // Money (Management)
    const received = pays.reduce((t, p) => t + Number(p.amount), 0);
    const outstanding = accounts.reduce((t, a) => t + Math.max(0, Number(a.outstanding)), 0);
    const arrears = accounts.filter((a) => Number(a.overdue_balance) > 0);
    const owing: Datum[] = arrears.map((a) => ({ label: sName(a.student_id), value: Number(a.overdue_balance), hint: `${a.months_overdue} month${a.months_overdue === 1 ? "" : "s"} late` }))
      .sort((a, b) => b.value - a.value);
    const payCats: Datum[] = Object.entries(pays.reduce<Record<string, number>>((m, p) => ({ ...m, [p.category]: (m[p.category] ?? 0) + Number(p.amount) }), {}))
      .map(([k, v]) => ({ label: PAYMENT_CATEGORY_LABELS[k as keyof typeof PAYMENT_CATEGORY_LABELS] ?? k, value: v })).sort((a, b) => b.value - a.value);
    // Practical training
    const approved = logs.filter((l) => l.status === "approved");
    const hoursInPeriod = approved.filter((l) => l.entry_date >= from);
    const hoursTotal = hoursInPeriod.reduce((t, l) => t + Number(l.hours), 0);
    const pendingLogs = logs.filter((l) => l.status === "pending");
    const doneByPlacement = new Map<string, number>();
    approved.forEach((l) => doneByPlacement.set(l.placement_id, (doneByPlacement.get(l.placement_id) ?? 0) + Number(l.hours)));
    const openPlacements = placements.filter((p) => p.status === "active" || p.status === "planned");
    const progress: Datum[] = openPlacements.filter((p) => Number(p.required_hours) > 0).map((p) => {
      const done = doneByPlacement.get(p.id) ?? 0;
      return { label: sName(p.student_id), value: Math.min(100, (done / Number(p.required_hours)) * 100), hint: `${num1(done)} of ${num1(Number(p.required_hours))} hours` };
    }).sort((a, b) => a.value - b.value);
    const pendingBy: Datum[] = countBy(pendingLogs, (l) => sName(l.student_id)).map((d) => ({
      ...d, hint: `${num1(pendingLogs.filter((l) => sName(l.student_id) === d.label).reduce((t, l) => t + Number(l.hours), 0))} hours waiting`,
    }));
    // Uniform sales (cancelled orders left out)
    const sold = uniforms.filter((u) => u.status !== "cancelled");
    const uniValue = sold.reduce((t, u) => t + Number(u.total), 0);
    const uniItems = sold.reduce((t, u) => t + Number(u.quantity), 0);
    const itemMap = new Map<string, { qty: number; value: number }>();
    sold.forEach((u) => { const k = u.item_name || "Item"; const v = itemMap.get(k) ?? { qty: 0, value: 0 }; itemMap.set(k, { qty: v.qty + Number(u.quantity), value: v.value + Number(u.total) }); });
    const uniByItem: Datum[] = [...itemMap.entries()].map(([label, v]) => ({ label, value: v.value, hint: `${v.qty} sold` })).sort((a, b) => b.value - a.value);
    const sizeMap = new Map<string, number>();
    sold.forEach((u) => { const k = `${u.item_name || "Item"}${u.size ? ` – ${u.size}` : ""}`; sizeMap.set(k, (sizeMap.get(k) ?? 0) + Number(u.quantity)); });
    const uniBySize: Datum[] = [...sizeMap.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    const UNI_STATUS: Record<string, string> = { ordered: "Ordered", ready: "Ready to collect", collected: "Collected", cancelled: "Cancelled" };
    const uniByStatus = countBy(uniforms, (u) => UNI_STATUS[u.status] ?? u.status);

    return {
      hoursTotal, hoursPerMonth: perMonth(hoursInPeriod.map((l) => l.entry_date), hoursInPeriod.map((l) => Number(l.hours))),
      progress, pendingBy, pendingLogs: pendingLogs.length, openPlacements: openPlacements.length,
      uniValue, uniItems, uniOrders: sold.length, uniByItem, uniBySize, uniByStatus,
      uniPerMonth: perMonth(sold.map((u) => u.created_at), sold.map((u) => Number(u.total))),
      months, newStudents, current,
      studentsPerMonth: perMonth(newStudents.map((s) => s.registration_date)),
      byCourse: countBy(current, (s) => qName(s.qualification_id)),
      byStatus: countBy(students, (s) => STATUS_LABELS[s.status] ?? s.status),
      apps, enrolled,
      appsPerMonth: perMonth(apps.map((a) => a.created_at)),
      appsByStatus: countBy(apps, (a) => APP_STATUS_LABELS[a.status] ?? a.status),
      appsByCourse: countBy(apps, (a) => qName(a.qualification_id)),
      howHeard: countBy(apps, (a) => a.how_heard?.trim() || "Not given"),
      attRate: rate(counted), attMarks: counted.length, attByMonth, attGroups, lowAtt,
      passRate, outcomes: outcomes.length, passModules, nyc,
      received, outstanding, arrears, owing, payCats,
      moneyPerMonth: perMonth(pays.map((p) => p.payment_date), pays.map((p) => Number(p.amount))),
    };
  }, [q.data, from, quals.data, groups.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const datumCols = (valueLabel: string, fmt: (n: number) => string = (n) => String(Math.round(n * 10) / 10)) => [
    { label: "Name", value: (d: Datum) => d.label },
    { label: valueLabel, value: (d: Datum) => fmt(d.value) },
    { label: "Notes", value: (d: Datum) => d.hint ?? "" },
  ];
  const num = (n: number) => String(Math.round(n * 100) / 100);
  const file = (name: string) => `CNS ${name} – ${periodLabel}`;

  const [mailing, setMailing] = useState<string | null>(null);
  async function emailNow() {
    if (!confirm("Email last month's report to everyone in Management now?")) return;
    setMailing("Sending…");
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "monthly-report" } });
    const d = (data ?? {}) as { sent?: number; month?: string; skipped?: string; error?: string };
    setMailing(error ? `Could not send: ${error.message}. Is the latest Application-email function deployed?`
      : d.skipped ?? d.error ?? (d.sent ? `Report for ${d.month} sent to ${d.sent} Management email${d.sent === 1 ? "" : "s"}.` : "No Management email address found."));
  }

  function print() {
    logActivity("print", "report", `${view}:${period}`, `Reports – ${viewLabel} – ${periodLabel}`);
    window.print();
  }

  return (
    <div>
      <PageHeader title={view === "all" ? "Reports & Analytics" : `${viewLabel} report`} description={view === "all" ? `Learners, admissions, attendance, results, practical training and uniforms${mgmt ? ", finance" : ""} – ${periodLabel}.` : `${periodLabel[0].toUpperCase()}${periodLabel.slice(1)}. Choose “All reports” to see everything.`}
        actions={<div className="flex flex-wrap gap-2 print:hidden">
          {mgmt && <Button variant="outline" onClick={emailNow} disabled={mailing === "Sending…"}><Mail className="h-4 w-4" /> Email last month's report</Button>}
          <Button variant="outline" onClick={print}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
        </div>} />
      {mailing && <p className="-mt-2 mb-3 text-sm text-slate-600 print:hidden">{mailing}</p>}

      <div className="mb-3 print:hidden">
        <label className="mr-2 text-sm font-medium text-slate-600" htmlFor="report-view">Report</label>
        <select id="report-view" value={view} onChange={(e) => setView(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-brand-900">
          {VIEWS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
        </select>
      </div>
      <div className="mb-5 flex flex-wrap gap-1.5 print:hidden">
        {PERIODS.map((p) => (
          <button key={p.key} onClick={() => setPeriod(p.key)}
            className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium", period === p.key ? "bg-brand-800 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50")}>{p.label}</button>
        ))}
      </div>

      {q.error && <Alert>{friendlyError(q.error)}</Alert>}
      {q.isLoading || !r ? <Spinner label="Working out the numbers…" /> : (
        <div className={cn("space-y-8 transition-opacity", q.isFetching && "opacity-60")}>
          {/* Summary */}
          {view === "all" && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Current learners" value={r.current.length.toLocaleString("en-ZA")} note="active and pending, right now" />
            <StatTile label="New learners" value={r.newStudents.length.toLocaleString("en-ZA")} note={`registered ${periodLabel}`} />
            <StatTile label="Applications" value={r.apps.length.toLocaleString("en-ZA")} note={r.apps.length ? `${r.enrolled} enrolled (${pct((r.enrolled / r.apps.length) * 100)})` : periodLabel} />
            <StatTile label="Attendance" value={r.attMarks ? pct(r.attRate) : "—"} note={r.attMarks ? `present or late, ${r.attMarks.toLocaleString("en-ZA")} marks` : "no classes marked"} tone={r.attMarks && r.attRate < 80 ? "warn" : undefined} />
            <StatTile label="Pass rate" value={r.outcomes ? pct(r.passRate) : "—"} note={r.outcomes ? `competent, of ${r.outcomes} published results` : "no published results"} />
            {mgmt && <StatTile label="Money received" value={formatRand(r.received)} note={periodLabel} />}
            {mgmt && <StatTile label="Tuition outstanding" value={formatRand(r.outstanding)} note="still to be paid, right now" />}
            {mgmt && <StatTile label="In arrears" value={String(r.arrears.length)} note="learners behind on tuition" tone={r.arrears.length ? "warn" : undefined} />}
          </section>}

          {/* Learners */}
          {shows("learners") && <Section title="Learners">
            <ReportCard title="New learners per month" chart={<ColumnChart data={r.studentsPerMonth} ariaLabel="New learners per month" />}
              rows={r.studentsPerMonth} columns={datumCols("New learners")} filename={file("new learners per month")} className="lg:col-span-2" />
            <ReportCard title="Current learners per course" chart={<BarList data={r.byCourse} />} rows={r.byCourse} columns={datumCols("Learners")} filename={file("learners per course")} />
            <ReportCard title="All learners by status" chart={<BarList data={r.byStatus} />} rows={r.byStatus} columns={datumCols("Learners")} filename={file("learners by status")} />
          </Section>}

          {/* Admissions */}
          {shows("admissions") && <Section title="Admissions">
            <ReportCard title="Applications per month" chart={<ColumnChart data={r.appsPerMonth} ariaLabel="Applications per month" />}
              rows={r.appsPerMonth} columns={datumCols("Applications")} filename={file("applications per month")} className="lg:col-span-2" />
            <ReportCard title="Applications by status" chart={<BarList data={r.appsByStatus} />} rows={r.appsByStatus} columns={datumCols("Applications")} filename={file("applications by status")} />
            <ReportCard title="Applications per course" chart={<BarList data={r.appsByCourse} />} rows={r.appsByCourse} columns={datumCols("Applications")} filename={file("applications per course")} />
            <ReportCard title="How applicants heard about us" description="Helps you see which advertising works." chart={<BarList data={r.howHeard} />}
              rows={r.howHeard} columns={datumCols("Applications")} filename={file("how applicants heard about us")} className="lg:col-span-2" />
          </Section>}

          {/* Attendance */}
          {shows("attendance") && <Section title="Attendance">
            <ReportCard title="Attendance rate per month" description="Present or late, out of all marked classes (excused absences are not counted)."
              chart={<ColumnChart data={r.attByMonth} format={pct} ariaLabel="Attendance rate per month" />}
              rows={r.attByMonth} columns={datumCols("Attendance %", num)} filename={file("attendance per month")} className="lg:col-span-2" />
            <ReportCard title="Attendance per group" description="Lowest first." chart={<BarList data={r.attGroups} format={pct} />}
              rows={r.attGroups} columns={datumCols("Attendance %", num)} filename={file("attendance per group")} />
            <ReportCard title="Learners below 80% attendance" description="With at least 3 marked classes. Lowest first." chart={<BarList data={r.lowAtt.slice(0, 15)} format={pct} empty="No learner is below 80%." />}
              rows={r.lowAtt} columns={datumCols("Attendance %", num)} filename={file("learners below 80 percent attendance")} />
          </Section>}

          {/* Results */}
          {shows("results") && <Section title="Assessment results">
            <ReportCard title="Pass rate per module" description="Competent, out of published results. Lowest first." chart={<BarList data={r.passModules} format={pct} empty="No published results in this period." />}
              rows={r.passModules} columns={datumCols("Pass %", num)} filename={file("pass rate per module")} />
            <ReportCard title="Learners with “not yet competent” results" description="Number of results to redo." chart={<BarList data={r.nyc} empty="No “not yet competent” results." />}
              rows={r.nyc} columns={datumCols("Not yet competent")} filename={file("not yet competent")} />
          </Section>}

          {/* Practical training */}
          {shows("practical") && <Section title="Practical training">
            <ReportCard title="Approved practical hours per month" description={`${num1(r.hoursTotal)} approved logbook hours ${periodLabel}.`}
              chart={<ColumnChart data={r.hoursPerMonth} format={(n) => `${num1(n)} h`} ariaLabel="Approved practical hours per month" />}
              rows={r.hoursPerMonth} columns={datumCols("Hours", num)} filename={file("practical hours per month")} className="lg:col-span-2" />
            <ReportCard title="Progress towards required hours" description={`${r.openPlacements} planned or active placement${r.openPlacements === 1 ? "" : "s"}. Least done first.`}
              chart={<BarList data={r.progress.slice(0, 15)} format={pct} empty="No open placements with required hours." />}
              rows={r.progress} columns={datumCols("Done %", num)} filename="CNS practical hours progress" />
            <ReportCard title="Logbook entries waiting for approval" description={`${r.pendingLogs} entr${r.pendingLogs === 1 ? "y" : "ies"} still to check.`}
              chart={<BarList data={r.pendingBy.slice(0, 15)} empty="Nothing waiting – all checked." />}
              rows={r.pendingBy} columns={datumCols("Entries")} filename="CNS logbook entries waiting" />
          </Section>}

          {/* Uniforms */}
          {shows("uniforms") && <Section title="Uniform sales">
            <ReportCard title="Uniform sales per month" description={`${formatRand(r.uniValue)} from ${r.uniOrders} order${r.uniOrders === 1 ? "" : "s"} (${r.uniItems} item${r.uniItems === 1 ? "" : "s"}) ${periodLabel}. Cancelled orders not counted.`}
              chart={<ColumnChart data={r.uniPerMonth} format={rand} ariaLabel="Uniform sales per month" />}
              rows={r.uniPerMonth} columns={datumCols("Sales (R)", num)} filename={file("uniform sales per month")} className="lg:col-span-2" />
            <ReportCard title="Sales per item" chart={<BarList data={r.uniByItem} format={(n) => formatRand(n)} empty="No uniform orders in this period." />}
              rows={r.uniByItem} columns={datumCols("Sales (R)", num)} filename={file("uniform sales per item")} />
            <ReportCard title="Items sold per size" description="Helps you know what to order." chart={<BarList data={r.uniBySize.slice(0, 15)} empty="No uniform orders in this period." />}
              rows={r.uniBySize} columns={datumCols("Items")} filename={file("uniforms per size")} />
            <ReportCard title="Orders by status" chart={<BarList data={r.uniByStatus} empty="No uniform orders in this period." />}
              rows={r.uniByStatus} columns={datumCols("Orders")} filename={file("uniform orders by status")} className="lg:col-span-2" />
          </Section>}

          {/* Finance */}
          {mgmt && shows("finance") && (
            <Section title="Finance (Management only)">
              <ReportCard title="Money received per month" description="All accepted payments." chart={<ColumnChart data={r.moneyPerMonth} format={rand} ariaLabel="Money received per month" />}
                rows={r.moneyPerMonth} columns={datumCols("Received (R)", num)} filename={file("money received per month")} className="lg:col-span-2" />
              <ReportCard title="Received by type" chart={<BarList data={r.payCats} format={(n) => formatRand(n)} />}
                rows={r.payCats} columns={datumCols("Received (R)", num)} filename={file("money by type")} />
              <ReportCard title="Learners in arrears" description="Overdue tuition, highest first." chart={<BarList data={r.owing.slice(0, 15)} format={(n) => formatRand(n)} empty="Nobody is in arrears." />}
                rows={r.owing} columns={datumCols("Overdue (R)", num)} filename="CNS learners in arrears" />
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-brand-900">{title}</h2>
      <div className="grid gap-4 lg:grid-cols-2">{children}</div>
    </section>
  );
}
