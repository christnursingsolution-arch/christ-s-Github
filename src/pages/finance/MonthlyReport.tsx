import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Printer } from "lucide-react";
import { Alert, Badge, Button, Card, Select, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import type { FeeAccount, LearnerGroup, Payment, PaymentCategory, Student } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError, fullName, PAYMENT_CATEGORY_LABELS } from "@/lib/utils";
import { usePrintLog } from "@/lib/activity";

type Learner = Pick<Student, "id" | "first_names" | "surname" | "student_number" | "group_id" | "status">;
type Pay = Pick<Payment, "id" | "student_id" | "application_id" | "category" | "amount" | "payment_date">;
interface GroupRow {
  key: string; name: string; learners: Learner[];
  /** Paid this month's school fees in full (also when paid early); amount = money received in this month. */
  paid: { learner: Learner; amount: number; count: number }[];
  /** Still owe for this month's school fees (not paid, or only part paid), or earlier months. */
  unpaid: { learner: Learner; owes: number; part: number; earlier: number }[];
  /** No school fees for this month and nothing owing. */
  upToDate: Learner[];
  amount: number;
}

const monthStart = (ym: string) => `${ym}-01`;
const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const shiftMonth = (ym: string, by: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-ZA", { month: "long", year: "numeric" });

/** Management: money received in a month – overall and per class – and who paid / did not pay. */
export function MonthlyReport({ accounts }: { accounts: (FeeAccount & { student?: Student })[] }) {
  const [ym, setYm] = useState(() => new Date().toISOString().slice(0, 7));
  const [only, setOnly] = useState<"all" | PaymentCategory>("all");
  const [open, setOpen] = useState<string | null>(null);
  usePrintLog({ type: "money_report", id: ym, label: `Money received – ${monthLabel(ym)}${only !== "all" ? ` (${PAYMENT_CATEGORY_LABELS[only]} only)` : ""}` });

  const data = useQuery({
    queryKey: ["monthly-report", ym],
    queryFn: async () => {
      const [g, s, p, b] = await Promise.all([
        supabase.from("learner_groups").select("id, name, learning_mode, is_active").order("name"),
        supabase.from("students").select("id, first_names, surname, student_number, group_id, status").eq("status", "active").order("surname").limit(5000),
        supabase.from("payments").select("id, student_id, application_id, category, amount, payment_date")
          .gte("payment_date", monthStart(ym)).lte("payment_date", monthEnd(ym)).limit(5000),
        supabase.from("bursaries").select("student_id, status"),
      ]);
      if (g.error) throw g.error;
      if (s.error) throw s.error;
      if (p.error) throw p.error;
      return {
        groups: g.data as Pick<LearnerGroup, "id" | "name" | "learning_mode" | "is_active">[],
        learners: s.data as Learner[],
        payments: p.data as Pay[],
        bursaryIds: new Set(((b.error ? [] : b.data) as { student_id: string | null; status: string }[]).filter((x) => x.student_id && x.status !== "declined").map((x) => x.student_id!)),
      };
    },
  });

  // School fees expected for the month (update 131): the months whose payment window opens in it.
  const expected = useQuery({
    queryKey: ["expected-fees-month", ym],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("expected_fees_month", { _month: monthStart(ym) });
      if (error) throw error;
      return (data ?? []) as { student_id: string; expected: number; late_fees: number; paid: number; balance: number; earlier_outstanding: number }[];
    },
  });
  const exp = useMemo(() => {
    if (!expected.data || !data.data) return null;
    const active = new Set(data.data.learners.map((l) => l.id));
    const rows = expected.data.filter((x) => active.has(x.student_id));
    const sum = (k: "expected" | "late_fees" | "paid" | "balance" | "earlier_outstanding") => rows.reduce((n, x) => n + Number(x[k]), 0);
    return { learners: rows.filter((x) => Number(x.expected) > 0).length, expected: sum("expected"), late: sum("late_fees"), paid: sum("paid"), balance: sum("balance"), earlier: sum("earlier_outstanding"), paidUp: rows.filter((x) => Number(x.expected) > 0 && Number(x.balance) <= 0).length };
  }, [expected.data, data.data]);

  const [list, setList] = useState<null | "paid" | "unpaid" | "expected">(null);
  const toggle = (k: "paid" | "unpaid" | "expected") => setList((v) => (v === k ? null : k));
  const late = useMemo(() => new Map(accounts.map((a) => [a.student_id, Number(a.overdue_balance)])), [accounts]);
  const settings = useInstitutionSettings();
  // This month's school fees: the payment window that opens in this month (e.g. 27 Dec – 7 Jan for December).
  const dueDay = `${shiftMonth(ym, 1)}-${String((settings.data as { payment_due_day?: number } | null | undefined)?.payment_due_day ?? 7).padStart(2, "0")}`;
  const expMap = useMemo(() => new Map((expected.data ?? []).map((x) => [x.student_id, x])), [expected.data]);

  const report = useMemo(() => {
    if (!data.data) return null;
    const { groups, learners, payments } = data.data;
    const pays = payments.filter((p) => only === "all" || p.category === only);
    const byLearner = new Map<string, { amount: number; count: number }>();
    let applicants = 0;
    let other = 0;
    const byCat = new Map<PaymentCategory, number>();
    for (const p of pays) {
      byCat.set(p.category, (byCat.get(p.category) ?? 0) + Number(p.amount));
      if (p.student_id) {
        const e = byLearner.get(p.student_id) ?? { amount: 0, count: 0 };
        e.amount += Number(p.amount);
        e.count += 1;
        byLearner.set(p.student_id, e);
      } else if (p.application_id) applicants += Number(p.amount);
      else other += Number(p.amount);
    }
    const activeIds = new Set(learners.map((l) => l.id));
    // Payments of learners who are no longer active (completed, withdrawn) still count as money received.
    let inactive = 0;
    byLearner.forEach((v, id) => { if (!activeIds.has(id)) inactive += v.amount; });

    const rows: GroupRow[] = [];
    const make = (key: string, name: string, ls: Learner[]) => {
      // Paid / did not pay goes by THIS MONTH'S SCHOOL FEES (the window opening this month), not by the payment date:
      // a learner who paid it early counts as paid; one who paid only part still owes the rest.
      const paid: GroupRow["paid"] = [];
      const unpaid: GroupRow["unpaid"] = [];
      const upToDate: Learner[] = [];
      for (const l of ls) {
        const e = expMap.get(l.id);
        const got = byLearner.get(l.id) ?? { amount: 0, count: 0 };
        const due = !!e && Number(e.expected) > 0;
        const earlier = e ? Number(e.earlier_outstanding) : Number(late.get(l.id) ?? 0);
        const owes = (due ? Number(e!.balance) : 0) + earlier;
        if (owes > 0) unpaid.push({ learner: l, owes, part: due ? Number(e!.paid) : 0, earlier });
        else if (due || got.count) paid.push({ learner: l, ...got });
        else upToDate.push(l);
      }
      const amount = ls.reduce((sum, l) => sum + (byLearner.get(l.id)?.amount ?? 0), 0);
      rows.push({ key, name, learners: ls, paid, unpaid, upToDate, amount });
    };
    for (const g of groups) {
      const ls = learners.filter((l) => l.group_id === g.id);
      if (ls.length || g.is_active) make(g.id, g.name, ls);
    }
    const loose = learners.filter((l) => !l.group_id || !groups.some((g) => g.id === l.group_id));
    if (loose.length) make("none", "Not in a class", loose);
    const total = pays.reduce((s, p) => s + Number(p.amount), 0);
    return {
      rows, total, applicants, other, inactive, byCat,
      learners: learners.length,
      paidCount: rows.reduce((s, r) => s + r.paid.length, 0),
      // Did not pay = still owes for this month's school fees (or earlier months).
      unpaidCount: rows.reduce((s, r) => s + r.unpaid.length, 0),
      upToDateCount: rows.reduce((s, r) => s + r.upToDate.length, 0),
      fromLearners: rows.reduce((s, r) => s + r.amount, 0),
    };
  }, [data.data, only, expMap, late]);

  const thisMonth = new Date().toISOString().slice(0, 7);
  return (
    <div className="p-4">
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Button size="sm" variant="outline" onClick={() => setYm(shiftMonth(ym, -1))} title="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <input type="month" value={ym} max={thisMonth} onChange={(e) => e.target.value && setYm(e.target.value)}
          className="h-8 rounded-lg border border-slate-300 px-2 text-sm" aria-label="Month" />
        <Button size="sm" variant="outline" onClick={() => setYm(shiftMonth(ym, 1))} disabled={ym >= thisMonth} title="Next month"><ChevronRight className="h-4 w-4" /></Button>
        <Select className="h-8 w-auto py-0 text-sm" value={only} onChange={(e) => setOnly(e.target.value as typeof only)} aria-label="Which payments">
          <option value="all">All payments</option>
          {(Object.keys(PAYMENT_CATEGORY_LABELS) as PaymentCategory[]).map((c) => <option key={c} value={c}>{PAYMENT_CATEGORY_LABELS[c]} only</option>)}
        </Select>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
      </div>
      <h2 className="mb-3 text-lg font-bold text-brand-900">Money received – {monthLabel(ym)}{only !== "all" && ` (${PAYMENT_CATEGORY_LABELS[only]} only)`}</h2>

      {data.isLoading ? <Spinner /> : data.error ? <Alert>{friendlyError(data.error)}</Alert> : report && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Tile label="Total received this month" value={formatRand(report.total)} strong />
            <Tile label="Learners who paid" value={`${report.paidCount} of ${report.learners}`} onClick={() => toggle("paid")} active={list === "paid"} />
            <Tile label="Learners who did not pay" value={String(report.unpaidCount)} warn={report.unpaidCount > 0} onClick={() => toggle("unpaid")} active={list === "unpaid"} />
            <Tile label="Paid by learners" value={`${report.learners ? Math.round((report.paidCount / report.learners) * 100) : 0}%`} />
          </div>
          <Card className="mt-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500">School fees expected for {monthLabel(ym)}</div>
                <div className="text-xs text-slate-400">Payment window 25 {monthLabel(ym).split(" ")[0]} – 7 {monthLabel(shiftMonth(ym, 1)).split(" ")[0]}</div>
              </div>
              {exp && <div className="text-2xl font-bold text-brand-900">{formatRand(exp.expected + exp.late)}</div>}
            </div>
            {expected.isLoading ? <Spinner /> : expected.error ? (
              <p className="mt-2 text-sm text-amber-700">{/expected_fees_month|function/i.test((expected.error as Error).message) ? "Run database update 131 in Supabase to see the expected amount." : friendlyError(expected.error)}</p>
            ) : exp && (
              <>
                <div className="mt-3 h-4 overflow-hidden rounded-full bg-slate-200" title={`${exp.expected + exp.late > 0 ? Math.round((exp.paid / (exp.expected + exp.late)) * 100) : 0}% paid`}>
                  <div className="h-4 rounded-full bg-green-600" style={{ width: `${exp.expected + exp.late > 0 ? Math.min(100, (exp.paid / (exp.expected + exp.late)) * 100) : 0}%` }} />
                </div>
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  <span className="text-green-700">Paid <strong>{formatRand(exp.paid)}</strong> ({exp.expected + exp.late > 0 ? Math.round((exp.paid / (exp.expected + exp.late)) * 100) : 0}%)</span>
                  <span className="text-red-700">Still to come <strong>{formatRand(exp.balance)}</strong></span>
                  <span className="text-slate-600">{exp.paidUp} of {exp.learners} learners paid this month</span>
                </div>
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">Monthly tuition</div><strong>{formatRand(exp.expected)}</strong></div>
                  <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">Late fees</div><strong>{formatRand(exp.late)}</strong></div>
                  <div className="rounded-lg bg-red-50 px-3 py-2"><div className="text-xs text-slate-500">Still owing from earlier months</div><strong className="text-red-700">{formatRand(exp.earlier)}</strong></div>
                </div>
                <Button size="sm" variant="outline" className="mt-3 print:hidden" onClick={() => toggle("expected")}>
                  {list === "expected" ? "Hide list" : `See who – each learner (${exp.learners})`}
                </Button>
              </>
            )}
          </Card>
          {list && (
            <WhoList kind={list} ym={ym} dueDay={dueDay} report={report} learners={data.data?.learners ?? []} groups={data.data?.groups ?? []}
              expected={expected.data ?? []} onClose={() => setList(null)} />
          )}
          {report.byCat.size > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {[...report.byCat.entries()].map(([c, v]) => (
                <span key={c} className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">{PAYMENT_CATEGORY_LABELS[c]}: <strong>{formatRand(v)}</strong></span>
              ))}
            </div>
          )}
          {(report.applicants > 0 || report.inactive > 0 || report.other > 0) && (
            <p className="mt-2 text-xs text-slate-500">
              The total includes {[
                report.applicants > 0 && `${formatRand(report.applicants)} from applicants (not yet learners)`,
                report.inactive > 0 && `${formatRand(report.inactive)} from learners who are no longer active`,
                report.other > 0 && `${formatRand(report.other)} not linked to anyone`,
              ].filter(Boolean).join(", ")}.
            </p>
          )}

          <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2 text-right">Learners</th>
                  <th className="px-3 py-2 text-right">Paid</th>
                  <th className="px-3 py-2 text-right">Did not pay</th>
                  <th className="hidden px-3 py-2 sm:table-cell" />
                  <th className="px-3 py-2 text-right">Amount received</th>
                  <th className="px-3 py-2 print:hidden" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((r) => {
                  const pct = r.learners.length ? (r.paid.length) / r.learners.length : 0;
                  const isOpen = open === r.key;
                  return (
                    <Fragment key={r.key}>
                      <tr className={cn("cursor-pointer hover:bg-brand-50/50", isOpen && "bg-brand-50/50")} onClick={() => setOpen(isOpen ? null : r.key)}>
                        <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                        <td className="px-3 py-2 text-right">{r.learners.length}</td>
                        <td className="px-3 py-2 text-right font-semibold text-green-700">{r.paid.length}</td>
                        <td className={cn("px-3 py-2 text-right font-semibold", r.unpaid.length ? "text-red-700" : "text-slate-400")}>{r.unpaid.length}</td>
                        <td className="hidden w-32 px-3 py-2 sm:table-cell">
                          <div className="h-2 rounded-full bg-slate-200" title={`${Math.round(pct * 100)}% paid`}>
                            <div className="h-2 rounded-full bg-green-600" style={{ width: `${pct * 100}%` }} />
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatRand(r.amount)}</td>
                        <td className="px-3 py-2 text-right text-brand-700 print:hidden">{isOpen ? <ChevronUp className="inline h-4 w-4" /> : <ChevronDown className="inline h-4 w-4" />}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-white">
                          <td colSpan={7} className="px-3 py-3">
                            <div className="grid gap-4 md:grid-cols-2">
                              <div>
                                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-green-700">Paid ({r.paid.length})</div>
                                {!r.paid.length ? <p className="text-sm text-slate-500">Nobody in this class paid in {monthLabel(ym)}.</p> : (
                                  <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                                    {r.paid.map((x) => (
                                      <li key={x.learner.id}>
                                        <Link to={`/students/${x.learner.id}`} className="hover:text-brand-700 hover:underline">{fullName(x.learner)}</Link>
                                        <span className="text-xs text-slate-500"> {x.learner.student_number}</span> – {x.amount > 0 ? <strong>{formatRand(x.amount)}</strong> : <span className="text-xs text-green-700">paid before {monthLabel(ym)}</span>}
                                        {x.count > 1 && <span className="text-xs text-slate-500"> ({x.count} payments)</span>}
                                      </li>
                                    ))}
                                  </ol>
                                )}
                              </div>
                              <div>
                                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-red-700">Did not pay – still due ({r.unpaid.length})</div>
                                {!r.unpaid.length ? <p className="text-sm text-slate-500">Everyone paid.</p> : (
                                  <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                                    {r.unpaid.map((x) => (
                                      <li key={x.learner.id}>
                                        <Link to={`/students/${x.learner.id}`} className="hover:text-brand-700 hover:underline">{fullName(x.learner)}</Link>
                                        <span className="text-xs text-slate-500"> {x.learner.student_number}</span>{" "}
                                        {data.data?.bursaryIds.has(x.learner.id) && <Badge tone="green">Bursary</Badge>}{" "}
                                        <span className="text-xs text-red-700">
                                          owes {formatRand(x.owes)}
                                          {x.part > 0 && ` (paid ${formatRand(x.part)} – rest still to pay)`}
                                          {x.earlier > 0 && ` – incl. ${formatRand(x.earlier)} from earlier months`}
                                          {" "}– pay by {formatDate(dueDay)}
                                        </span>
                                      </li>
                                    ))}
                                  </ol>
                                )}
                                {r.upToDate.length > 0 && (
                                  <p className="mt-3 text-xs text-slate-500"><strong className="text-green-700">Nothing to pay this month ({r.upToDate.length}):</strong> {r.upToDate.map((l) => fullName(l)).join(", ")}</p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-brand-200 bg-brand-50/60 font-semibold">
                <tr>
                  <td className="px-3 py-2">All classes</td>
                  <td className="px-3 py-2 text-right">{report.learners}</td>
                  <td className="px-3 py-2 text-right text-green-700">{report.paidCount}</td>
                  <td className="px-3 py-2 text-right text-red-700">{report.unpaidCount}</td>
                  <td className="hidden sm:table-cell" />
                  <td className="whitespace-nowrap px-3 py-2 text-right">{formatRand(report.fromLearners)}</td>
                  <td className="print:hidden" />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Counts active learners. “Paid” means at least one payment was captured with a date in {monthLabel(ym)} ({formatDate(monthStart(ym))} – {formatDate(monthEnd(ym))}).
            Click a class to see the names. Learners on a bursary or who paid everything earlier are marked, so you can see who really still has to pay.
          </p>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, strong, warn, onClick, active }: { label: string; value: string; strong?: boolean; warn?: boolean; onClick?: () => void; active?: boolean }) {
  const body = (
    <Card className={cn("h-full p-4", onClick && "transition hover:border-brand-400 hover:shadow", active && "border-brand-500 ring-2 ring-brand-200")}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn("mt-1 font-bold", strong ? "text-2xl text-brand-900" : "text-xl", warn ? "text-red-700" : !strong && "text-brand-900")}>{value}</div>
      {onClick && <div className="mt-1 text-xs font-medium text-brand-700 print:hidden">{active ? "Hide list" : "See who →"}</div>}
    </Card>
  );
  return onClick ? <button type="button" className="text-left" onClick={onClick}>{body}</button> : body;
}

type ExpRow = { student_id: string; expected: number; late_fees: number; paid: number; balance: number; earlier_outstanding: number };
function WhoList({ kind, ym, dueDay, report, learners, groups, expected, onClose }: {
  kind: "paid" | "unpaid" | "expected"; ym: string; dueDay: string;
  report: { rows: GroupRow[] }; learners: Learner[]; groups: Pick<LearnerGroup, "id" | "name">[];
  expected: ExpRow[]; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const byId = new Map(learners.map((l) => [l.id, l]));
  const cls = (l: Learner) => groups.find((g) => g.id === l.group_id)?.name ?? "Not in a class";
  const match = (l: Learner) => !q.trim() || `${fullName(l)} ${l.student_number} ${cls(l)}`.toLowerCase().includes(q.trim().toLowerCase());
  const title = kind === "paid" ? `Learners who paid – ${monthLabel(ym)}` : kind === "unpaid" ? `Learners who still need to pay – ${monthLabel(ym)}` : `School fees expected – ${monthLabel(ym)}, per learner`;
  const unpaid = report.rows.flatMap((r) => r.unpaid).filter((x) => match(x.learner)).sort((a, b) => b.owes - a.owes);
  const paid = report.rows.flatMap((r) => r.paid).filter((x) => match(x.learner)).sort((a, b) => fullName(a.learner).localeCompare(fullName(b.learner)));
  const exp = expected.filter((e) => byId.has(e.student_id) && (Number(e.expected) > 0 || Number(e.earlier_outstanding) > 0))
    .map((e) => ({ ...e, l: byId.get(e.student_id)! })).filter((e) => match(e.l)).sort((a, b) => fullName(a.l).localeCompare(fullName(b.l)));
  const th = "px-3 py-2"; const td = "px-3 py-2";
  const name = (l: Learner) => (<><Link to={`/students/${l.id}`} className="font-medium text-slate-800 hover:text-brand-700 hover:underline">{fullName(l)}</Link> <span className="text-xs text-slate-500">{l.student_number}</span></>);
  return (
    <Card className="mt-3 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-brand-900">{title}</h3>
        <div className="flex gap-2 print:hidden">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or class…" className="h-8 w-56 rounded-lg border border-slate-300 px-2 text-sm" />
          <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
            {kind === "unpaid" ? (
              <tr><th className={th}>#</th><th className={th}>Learner</th><th className={th}>Class</th><th className={cn(th, "text-right")}>This month</th><th className={cn(th, "text-right")}>Earlier months (overdue)</th><th className={cn(th, "text-right")}>Total to pay</th></tr>
            ) : kind === "paid" ? (
              <tr><th className={th}>#</th><th className={th}>Learner</th><th className={th}>Class</th><th className={cn(th, "text-right")}>Received in {monthLabel(ym)}</th></tr>
            ) : (
              <tr><th className={th}>#</th><th className={th}>Learner</th><th className={th}>Class</th><th className={cn(th, "text-right")}>Monthly tuition</th><th className={cn(th, "text-right")}>Late fee</th><th className={cn(th, "text-right")}>Paid</th><th className={cn(th, "text-right")}>Still to pay</th><th className={cn(th, "text-right")}>Earlier months</th></tr>
            )}
          </thead>
          <tbody className="divide-y divide-slate-100">
            {kind === "unpaid" && unpaid.map((x, i) => (
              <tr key={x.learner.id}>
                <td className={td}>{i + 1}</td><td className={td}>{name(x.learner)}</td><td className={cn(td, "text-xs text-slate-600")}>{cls(x.learner)}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{x.owes - x.earlier > 0 ? <>{formatRand(x.owes - x.earlier)}{x.part > 0 && <div className="text-xs text-slate-500">paid {formatRand(x.part)} already</div>}</> : <span className="text-slate-400">—</span>}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{x.earlier > 0 ? <span className="text-red-700">{formatRand(x.earlier)}</span> : <span className="text-slate-400">—</span>}</td>
                <td className={cn(td, "whitespace-nowrap text-right font-semibold text-red-700")}>{formatRand(x.owes)}<div className="text-xs font-normal text-slate-500">by {formatDate(dueDay)}</div></td>
              </tr>
            ))}
            {kind === "paid" && paid.map((x, i) => (
              <tr key={x.learner.id}>
                <td className={td}>{i + 1}</td><td className={td}>{name(x.learner)}</td><td className={cn(td, "text-xs text-slate-600")}>{cls(x.learner)}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{x.amount > 0 ? <strong>{formatRand(x.amount)}</strong> : <span className="text-xs text-green-700">paid before {monthLabel(ym)}</span>}</td>
              </tr>
            ))}
            {kind === "expected" && exp.map((e, i) => (
              <tr key={e.student_id}>
                <td className={td}>{i + 1}</td><td className={td}>{name(e.l)}</td><td className={cn(td, "text-xs text-slate-600")}>{cls(e.l)}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{formatRand(e.expected)}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{Number(e.late_fees) > 0 ? formatRand(e.late_fees) : <span className="text-slate-400">—</span>}</td>
                <td className={cn(td, "whitespace-nowrap text-right text-green-700")}>{Number(e.paid) > 0 ? formatRand(e.paid) : <span className="text-slate-400">—</span>}</td>
                <td className={cn(td, "whitespace-nowrap text-right font-semibold", Number(e.balance) > 0 ? "text-red-700" : "text-green-700")}>{Number(e.balance) > 0 ? formatRand(e.balance) : "Paid"}</td>
                <td className={cn(td, "whitespace-nowrap text-right")}>{Number(e.earlier_outstanding) > 0 ? <span className="text-red-700">{formatRand(e.earlier_outstanding)}</span> : <span className="text-slate-400">—</span>}</td>
              </tr>
            ))}
          </tbody>
          {kind === "unpaid" && unpaid.length > 0 && (
            <tfoot className="bg-slate-50 font-semibold"><tr><td className={td} colSpan={3}>Total ({unpaid.length} learners)</td>
              <td className={cn(td, "text-right")}>{formatRand(unpaid.reduce((n, x) => n + x.owes - x.earlier, 0))}</td>
              <td className={cn(td, "text-right")}>{formatRand(unpaid.reduce((n, x) => n + x.earlier, 0))}</td>
              <td className={cn(td, "text-right text-red-700")}>{formatRand(unpaid.reduce((n, x) => n + x.owes, 0))}</td></tr></tfoot>
          )}
          {kind === "expected" && exp.length > 0 && (
            <tfoot className="bg-slate-50 font-semibold"><tr><td className={td} colSpan={3}>Total ({exp.length} learners)</td>
              {(["expected", "late_fees", "paid", "balance", "earlier_outstanding"] as const).map((k) => <td key={k} className={cn(td, "text-right")}>{formatRand(exp.reduce((n, x) => n + Number(x[k]), 0))}</td>)}</tr></tfoot>
          )}
        </table>
        {((kind === "unpaid" && !unpaid.length) || (kind === "paid" && !paid.length) || (kind === "expected" && !exp.length)) && <p className="p-3 text-sm text-slate-500">Nobody to show.</p>}
      </div>
    </Card>
  );
}
