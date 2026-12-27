import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useInvoices } from "@/components/InvoicesPanel";
import { useQuery } from "@tanstack/react-query";
import { FilePlus2, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { MonthlyReport } from "./MonthlyReport";
import { BursaryList } from "./BursaryList";
import { AcademyFundedList } from "@/components/AcademyBursary";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { FeeAccount, PayfastPayment, Payment, Student } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError, fullName, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

export default function Finance() {
  const settings = useInstitutionSettings();
  // Administrators see each learner's payments and what they owe, but not the
  // academy's money totals, all payments received or PayFast takings.
  const { hasRole } = useAuth();
  const isManagement = hasRole("super_admin");
  type Tab = "month" | "all" | "arrears" | "payments" | "invoices" | "bursaries";
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tabs: Tab[] = isManagement ? ["month", "all", "arrears", "payments", "invoices", "bursaries"] : ["all", "arrears", "invoices", "bursaries"];
  const tab: Tab = tabs.includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : tabs[0];
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const invoices = useInvoices();
  const [search, setSearch] = useState("");

  const accounts = useQuery({
    queryKey: ["fee_accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_accounts");
      if (error) throw error;
      const rows = (data ?? []) as FeeAccount[];
      const ids = rows.map((r) => r.student_id);
      const { data: students, error: e2 } = ids.length ? await supabase.from("students").select("*").in("id", ids) : { data: [], error: null };
      if (e2) throw e2;
      const map = new Map((students as Student[]).map((s) => [s.id, s]));
      return rows.map((r) => ({ ...r, student: map.get(r.student_id) }));
    },
  });

  const payments = useQuery({
    queryKey: ["payments", "recent"],
    enabled: isManagement,
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("*, students(id, first_names, surname, student_number), applications(id, first_names, surname, reference_number)")
        .order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return data as (Payment & {
        students: Pick<Student, "id" | "first_names" | "surname" | "student_number"> | null;
        applications: { id: string; first_names: string; surname: string; reference_number: string } | null;
      })[];
    },
  });

  // Academy bursary (update 144): the academy pays these learners' studies – not money we expect.
  const allAccounts = accounts.data ?? [];
  const all = allAccounts.filter((a) => !(a.student as (Student & { academy_funded?: boolean }) | undefined)?.academy_funded);
  const fundedCount = allAccounts.length - all.length;
  const totals = useMemo(() => ({
    outstanding: all.reduce((s, a) => s + Number(a.outstanding), 0),
    overdue: all.reduce((s, a) => s + Number(a.overdue_balance), 0),
    penalties: all.reduce((s, a) => s + Number(a.penalties), 0),
    inArrears: all.filter((a) => Number(a.overdue_balance) > 0).length,
  }), [all]);

  const rows = all
    .filter((a) => tab === "all" || Number(a.overdue_balance) > 0)
    .filter((a) => {
      const t = search.trim().toLowerCase();
      return !t || [a.student?.first_names, a.student?.surname, a.student?.student_number].some((v) => v?.toLowerCase().includes(t));
    })
    .sort((a, b) => Number(b.overdue_balance) - Number(a.overdue_balance));

  const st = settings.data;
  return (
    <div>
      <PageHeader title="Financial Management"
        actions={<Button variant="gold" onClick={() => navigate("/finance/new")}><FilePlus2 className="h-4 w-4" /> New invoice / quotation</Button>}
        description={st ? `Tuition accounts. Monthly payments open on the ${st.payment_window_start_day}th and are due by the ${st.payment_due_day}th of the next month; a ${Number(st.late_penalty_percent)}% late fee applies only if less than ${Number(st.late_fee_free_percent ?? 50)}% of the month is paid by then.` : "Tuition accounts."} />
      {isManagement ? (
      <>
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        {[
          ["Total outstanding", formatRand(totals.outstanding), "text-brand-900", "all"],
          ["Overdue now", formatRand(totals.overdue), totals.overdue > 0 ? "text-red-700" : "text-brand-900", "arrears"],
          ["Penalties charged", formatRand(totals.penalties), "text-brand-900", "all"],
          ["Learners in arrears", String(totals.inArrears), totals.inArrears > 0 ? "text-red-700" : "text-brand-900", "arrears"],
        ].map(([label, value, cls, to]) => (
          <button key={label} type="button" title="Press to see who"
            onClick={() => { setSearch(""); setTab(to as Tab); setTimeout(() => document.getElementById("fin-list")?.scrollIntoView({ behavior: "smooth" }), 50); }}
            className="text-left">
            <Card className="p-4 transition hover:border-brand-400 hover:shadow">
              <div className="text-xs text-slate-500">{label}</div><div className={cn("mt-1 text-xl font-bold", cls)}>{value}</div>
              <div className="mt-1 text-xs font-medium text-brand-700">See who →</div>
            </Card>
          </button>
        ))}
      </div>
      {fundedCount > 0 && <p className="-mt-4 mb-6 text-xs text-slate-500">{fundedCount} learner{fundedCount > 1 ? "s" : ""} on an academy bursary {fundedCount > 1 ? "are" : "is"} not counted (Bursaries tab).</p>}
      </>
      ) : (
        <div className="mb-6"><Alert tone="gold">You can see each learner's payments and what they owe. Totals for the academy are visible to Management only.</Alert></div>
      )}
      <div id="fin-list" className="scroll-mt-4" />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
          <div className="flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button key={t} onClick={() => setTab(t)} className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                {t === "month" ? "Monthly report" : t === "arrears" ? `In arrears (${totals.inArrears})` : t === "all" ? `Tuition accounts (${all.length})` : t === "payments" ? "Recent payments" : t === "bursaries" ? "Bursaries" : "Invoices & quotations"}
              </button>
            ))}
          </div>
          {tab !== "month" && <Input className="w-full sm:w-72" placeholder="Search name or student number…" value={search} onChange={(e) => setSearch(e.target.value)} />}
        </div>
        {tab === "month" ? (
          <MonthlyReport accounts={all} />
        ) : tab === "bursaries" ? (
          <><AcademyFundedList /><BursaryList search={search} showTotals={isManagement} /></>
        ) : tab === "invoices" ? (
          invoices.isLoading ? <Spinner /> : invoices.error ? <div className="p-4"><Alert>{friendlyError(invoices.error)}</Alert></div> : !invoices.data?.length ? (
            <EmptyState icon={<Wallet className="h-6 w-6" />} title="No invoices or quotations yet" description="Press “New invoice / quotation” at the top, or create a learner's fee invoice from their file (Student Management → open the learner → Invoices → Create invoice)." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                  <tr><th className="px-4 py-3">Number</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">For</th>
                    <th className="px-4 py-3 text-right">Amount</th><th className="hidden px-4 py-3 md:table-cell">Printed</th><th className="px-4 py-3" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.data.filter((inv) => {
                    const t = search.trim().toLowerCase();
                    const sn = inv.student_snapshot;
                    return !t || [inv.invoice_number, sn.first_names, sn.surname, sn.student_number, sn.bill_name, sn.company].some((v) => v?.toLowerCase().includes(t));
                  }).map((inv) => (
                    <tr key={inv.id} className="hover:bg-brand-50/50">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-brand-800">
                        <Link to={`/invoices/${inv.id}`} className="hover:underline">{inv.invoice_number}</Link>
                        {inv.doc_type === "quotation" && <span className="ml-2 font-sans"><Badge tone="gold">Quotation</Badge></span>}
                        {inv.cancelled && <span className="ml-2 font-sans"><Badge tone="red">Cancelled</Badge></span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{formatDate(inv.issue_date)}</td>
                      <td className="px-4 py-3">
                        {inv.student_snapshot.kind && inv.student_snapshot.kind !== "student" ? inv.student_snapshot.bill_name : `${inv.student_snapshot.first_names} ${inv.student_snapshot.surname}`}
                        <div className="text-xs text-slate-500">
                          {inv.student_snapshot.kind === "sponsor" ? `Sponsor · for ${inv.student_snapshot.first_names} ${inv.student_snapshot.surname}`
                            : inv.student_snapshot.kind === "customer" ? (inv.student_snapshot.company ?? "Not a learner") : inv.student_snapshot.student_number}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-medium">{formatRand(inv.doc_type === "quotation" ? inv.total_charges : inv.amount_due)}</td>
                      <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{inv.print_count}×{inv.last_printed_at ? ` · ${formatDate(inv.last_printed_at)}` : ""}</td>
                      <td className="px-4 py-3 text-right"><Link to={`/invoices/${inv.id}`} className="text-sm font-medium text-brand-700 hover:underline">View / print</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "payments" ? (
          payments.isLoading ? <Spinner /> : payments.error ? <div className="p-4"><Alert>{friendlyError(payments.error)}</Alert></div> : !payments.data?.length ? (
            <EmptyState icon={<Wallet className="h-6 w-6" />} title="No payments recorded yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                  <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Learner / applicant</th><th className="px-4 py-3">For</th>
                    <th className="hidden px-4 py-3 md:table-cell">Method</th><th className="hidden px-4 py-3 md:table-cell">Reference</th><th className="px-4 py-3 text-right">Amount</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.data.map((p) => (
                    <tr key={p.id} className="hover:bg-brand-50/50">
                      <td className="whitespace-nowrap px-4 py-3">{formatDate(p.payment_date)}</td>
                      <td className="px-4 py-3">
                        {p.students ? <Link to={`/students/${p.students.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(p.students)}</Link>
                          : p.applications ? <Link to={`/admissions/${p.applications.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(p.applications)}</Link>
                          : (p as { deleted_person?: string | null }).deleted_person ? <span className="italic text-slate-500">{(p as { deleted_person?: string | null }).deleted_person}</span> : "—"}
                        <div className="text-xs text-slate-500">{p.students?.student_number ?? p.applications?.reference_number}</div>
                      </td>
                      <td className="px-4 py-3"><Badge tone={p.category === "tuition" ? "green" : p.category === "registration_fee" ? "gold" : "slate"}>{PAYMENT_CATEGORY_LABELS[p.category]}</Badge></td>
                      <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{PAYMENT_METHOD_LABELS[p.method]}</td>
                      <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{p.reference ?? "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-medium">{formatRand(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">Only payments marked <strong>Tuition</strong> count towards a learner's monthly fees.</p>
            </div>
          )
        ) : accounts.isLoading ? <Spinner /> : accounts.error ? <div className="p-4"><Alert>{friendlyError(accounts.error)}</Alert></div> : !rows.length ? (
          <EmptyState icon={<Wallet className="h-6 w-6" />} title={tab === "arrears" ? "No learners in arrears" : "No payment plans yet"}
            description={tab === "arrears" ? "Everyone with a payment plan is up to date. See “Tuition accounts” for all learners." : "A learner appears here once they have a payment plan: Student Management → open the learner → Tuition fees → Set up payment plan."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Learner</th><th className="px-4 py-3">Plan</th><th className="px-4 py-3 text-right">Overdue</th>
                  <th className="hidden px-4 py-3 text-right md:table-cell">Penalties</th><th className="px-4 py-3 text-right">Outstanding</th><th className="hidden px-4 py-3 sm:table-cell">Next payment</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.student_id} className="hover:bg-brand-50/50">
                    <td className="px-4 py-3">
                      <Link to={`/students/${a.student_id}`} className="font-medium text-slate-800 hover:text-brand-700">{a.student ? fullName(a.student) : "—"}</Link>
                      <div className="text-xs text-slate-500">{a.student?.student_number}</div>
                    </td>
                    <td className="px-4 py-3"><Badge tone={a.plan === "monthly" ? "gold" : "green"}>{a.plan === "monthly" ? "Monthly" : "Full"}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{Number(a.overdue_balance) > 0 ? <span className="font-semibold text-red-700">{formatRand(a.overdue_balance)}</span> : <span className="text-slate-400">—</span>}
                      {a.months_overdue > 0 && <div className="text-xs text-red-600">{a.months_overdue} month{a.months_overdue > 1 ? "s" : ""} late</div>}</td>
                    <td className="hidden px-4 py-3 text-right md:table-cell">{Number(a.penalties) > 0 ? formatRand(a.penalties) : <span className="text-slate-400">—</span>}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatRand(a.outstanding)}</td>
                    <td className="hidden px-4 py-3 sm:table-cell">{a.next_due_date ? <>{formatRand(a.next_due_amount)} <span className="text-xs text-slate-500">by {formatDate(a.next_due_date)}</span></> : <span className="text-slate-400">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {isManagement && <OnlinePayments enabled={Boolean(settings.data?.payfast_enabled)} />}
    </div>
  );
}

const PF_STATUS: Record<PayfastPayment["status"], { label: string; tone: "green" | "gold" | "red" | "slate" }> = {
  complete: { label: "Paid", tone: "green" },
  pending: { label: "Started – not paid", tone: "gold" },
  cancelled: { label: "Cancelled", tone: "slate" },
  failed: { label: "Failed", tone: "red" },
};

/** Every PayFast payment attempt, with the result PayFast reported. */
function OnlinePayments({ enabled }: { enabled: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const q = useQuery({
    queryKey: ["payfast_payments", showAll],
    queryFn: async () => {
      let r = supabase.from("payfast_payments").select("*").order("created_at", { ascending: false }).limit(100);
      if (!showAll) r = r.eq("status", "complete");
      const { data, error } = await r;
      if (error) throw error;
      return data as PayfastPayment[];
    },
  });
  if (q.error || (!enabled && !q.data?.length)) return null;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="font-semibold text-brand-900">Online payments (PayFast)</h2>
          <p className="text-sm text-slate-500">Recorded automatically under the learner’s payments once PayFast confirms them.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Also show unpaid / cancelled attempts</label>
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <EmptyState icon={<Wallet className="h-6 w-6" />} title="No online payments yet" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">For</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2 text-right">PayFast fee</th><th className="px-4 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap px-4 py-2">{formatDate(p.completed_at ?? p.created_at)}</td>
                  <td className="px-4 py-2">
                    {p.student_id ? <Link to={`/students/${p.student_id}`} className="font-medium text-brand-800 hover:underline">{p.item_name}</Link> : p.item_name}
                    {p.pf_payment_id && <div className="text-xs text-slate-500">PayFast ref. {p.pf_payment_id}</div>}
                    {p.error && <div className="text-xs text-red-600">{p.error}</div>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-medium">{formatRand(p.amount_paid ?? p.amount)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right text-slate-500">{p.fee != null ? formatRand(p.fee) : "—"}</td>
                  <td className="px-4 py-2"><Badge tone={PF_STATUS[p.status].tone}>{PF_STATUS[p.status].label}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
