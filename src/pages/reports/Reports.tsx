import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Alert, Button, PageHeader, Spinner } from "@/components/ui";
import { BarList, ColumnChart, ReportCard, StatTile, type Datum } from "@/components/charts";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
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
      let pays: Pay[] = [];
      let accounts: Acc[] = [];
      if (mgmt) {
        pays = await fetchAll<Pay>(() => supabase.from("payments").select("amount, category, payment_date").gte("payment_date", from).order("id"));
        const a = await supabase.rpc("fee_accounts");
        accounts = (a.data ?? []) as Acc[];
      }
      return { students, apps, att, res, modules, pays, accounts };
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
  const from = periodStart(period);
  const q = useReportData(from, mgmt);
  const quals = useQualifications();
  const groups = useGroups();
  const qName = (id: string | null) => quals.data?.find((x) => x.id === id)?.title ?? "No course";
  const gName = (id: string | null) => groups.data?.find((x) => x.id === id)?.name ?? "No group";
  const periodLabel = PERIODS.find((p) => p.key === period)!.label.toLowerCase();

  const r = useMemo(() => {
    if (!q.data) return null;
    const { students, apps, att, res, modules, pays, accounts } = q.data;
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

    return {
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

  function print() {
    logActivity("print", "report", period, `Reports – ${periodLabel}`);
    window.print();
  }

  return (
    <div>
      <PageHeader title="Reports & Analytics" description={`Learners, admissions, attendance and results${mgmt ? ", money" : ""} – ${periodLabel}.`}
        actions={<Button variant="outline" onClick={print} className="print:hidden"><Printer className="h-4 w-4" /> Print / save as PDF</Button>} />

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
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Current learners" value={r.current.length.toLocaleString("en-ZA")} note="active and pending, right now" />
            <StatTile label="New learners" value={r.newStudents.length.toLocaleString("en-ZA")} note={`registered ${periodLabel}`} />
            <StatTile label="Applications" value={r.apps.length.toLocaleString("en-ZA")} note={r.apps.length ? `${r.enrolled} enrolled (${pct((r.enrolled / r.apps.length) * 100)})` : periodLabel} />
            <StatTile label="Attendance" value={r.attMarks ? pct(r.attRate) : "—"} note={r.attMarks ? `present or late, ${r.attMarks.toLocaleString("en-ZA")} marks` : "no classes marked"} tone={r.attMarks && r.attRate < 80 ? "warn" : undefined} />
            <StatTile label="Pass rate" value={r.outcomes ? pct(r.passRate) : "—"} note={r.outcomes ? `competent, of ${r.outcomes} published results` : "no published results"} />
            {mgmt && <StatTile label="Money received" value={formatRand(r.received)} note={periodLabel} />}
            {mgmt && <StatTile label="Tuition outstanding" value={formatRand(r.outstanding)} note="still to be paid, right now" />}
            {mgmt && <StatTile label="In arrears" value={String(r.arrears.length)} note="learners behind on tuition" tone={r.arrears.length ? "warn" : undefined} />}
          </section>

          {/* Learners */}
          <Section title="Learners">
            <ReportCard title="New learners per month" chart={<ColumnChart data={r.studentsPerMonth} ariaLabel="New learners per month" />}
              rows={r.studentsPerMonth} columns={datumCols("New learners")} filename={file("new learners per month")} className="lg:col-span-2" />
            <ReportCard title="Current learners per course" chart={<BarList data={r.byCourse} />} rows={r.byCourse} columns={datumCols("Learners")} filename={file("learners per course")} />
            <ReportCard title="All learners by status" chart={<BarList data={r.byStatus} />} rows={r.byStatus} columns={datumCols("Learners")} filename={file("learners by status")} />
          </Section>

          {/* Admissions */}
          <Section title="Admissions">
            <ReportCard title="Applications per month" chart={<ColumnChart data={r.appsPerMonth} ariaLabel="Applications per month" />}
              rows={r.appsPerMonth} columns={datumCols("Applications")} filename={file("applications per month")} className="lg:col-span-2" />
            <ReportCard title="Applications by status" chart={<BarList data={r.appsByStatus} />} rows={r.appsByStatus} columns={datumCols("Applications")} filename={file("applications by status")} />
            <ReportCard title="Applications per course" chart={<BarList data={r.appsByCourse} />} rows={r.appsByCourse} columns={datumCols("Applications")} filename={file("applications per course")} />
            <ReportCard title="How applicants heard about us" description="Helps you see which advertising works." chart={<BarList data={r.howHeard} />}
              rows={r.howHeard} columns={datumCols("Applications")} filename={file("how applicants heard about us")} className="lg:col-span-2" />
          </Section>

          {/* Attendance */}
          <Section title="Attendance">
            <ReportCard title="Attendance rate per month" description="Present or late, out of all marked classes (excused absences are not counted)."
              chart={<ColumnChart data={r.attByMonth} format={pct} ariaLabel="Attendance rate per month" />}
              rows={r.attByMonth} columns={datumCols("Attendance %", num)} filename={file("attendance per month")} className="lg:col-span-2" />
            <ReportCard title="Attendance per group" description="Lowest first." chart={<BarList data={r.attGroups} format={pct} />}
              rows={r.attGroups} columns={datumCols("Attendance %", num)} filename={file("attendance per group")} />
            <ReportCard title="Learners below 80% attendance" description="With at least 3 marked classes. Lowest first." chart={<BarList data={r.lowAtt.slice(0, 15)} format={pct} empty="No learner is below 80%." />}
              rows={r.lowAtt} columns={datumCols("Attendance %", num)} filename={file("learners below 80 percent attendance")} />
          </Section>

          {/* Results */}
          <Section title="Assessment results">
            <ReportCard title="Pass rate per module" description="Competent, out of published results. Lowest first." chart={<BarList data={r.passModules} format={pct} empty="No published results in this period." />}
              rows={r.passModules} columns={datumCols("Pass %", num)} filename={file("pass rate per module")} />
            <ReportCard title="Learners with “not yet competent” results" description="Number of results to redo." chart={<BarList data={r.nyc} empty="No “not yet competent” results." />}
              rows={r.nyc} columns={datumCols("Not yet competent")} filename={file("not yet competent")} />
          </Section>

          {/* Money */}
          {mgmt && (
            <Section title="Money (Management only)">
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
