import { useMemo, useState } from "react";
import { Download, Printer } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { downloadCsv } from "@/components/charts";
import { supabase } from "@/lib/supabase";
import type { FeeAccount, Student } from "@/lib/types";
import { formatDate, formatRand, friendlyError, fullName, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";
import { EXPENSE_METHODS, expenseCategoryLabel, iso, monthName, sum, useExpenses, useIncome, usePayslips } from "./financeData";

/** A simple income statement for any period, and Excel downloads for the accountant. */
export default function FinanceReports() {
  const today = new Date();
  const [from, setFrom] = useState(`${today.getFullYear()}-01-01`);
  const [to, setTo] = useState(iso(today));
  const income = useIncome(from, to);
  const expenses = useExpenses(from, to);
  const payslips = usePayslips(from, to);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const inBy = useMemo(() => group(income.data ?? [], (p) => PAYMENT_CATEGORY_LABELS[p.category] ?? p.category, (p) => p.amount), [income.data]);
  const outBy = useMemo(() => group(expenses.data ?? [], (e) => expenseCategoryLabel(e.category), (e) => e.amount), [expenses.data]);
  const totalIn = sum(income.data, (p) => p.amount);
  const payroll = sum(payslips.data, (s) => s.gross_pay);
  const totalOut = sum(expenses.data, (e) => e.amount) + payroll;
  const loading = income.isLoading || expenses.isLoading || payslips.isLoading;
  const loadErr = income.error || expenses.error || payslips.error;
  const tag = `${from}_to_${to}`;

  /** Names for learners / applicants on the income list. */
  async function names(ids: string[]) {
    const out = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number").in("id", ids.slice(i, i + 200));
      if (error) throw error;
      for (const s of (data ?? []) as Student[]) out.set(s.id, `${fullName(s)}${s.student_number ? ` (${s.student_number})` : ""}`);
    }
    return out;
  }

  async function run(job: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await job(); } catch (e) { setError(friendlyError(e)); } finally { setBusy(false); }
  }

  const incomeCsv = () => run(async () => {
    const rows = income.data ?? [];
    const who = await names([...new Set(rows.map((r) => r.student_id).filter(Boolean) as string[])]);
    downloadCsv(`income-${tag}.csv`, rows, [
      { label: "Date", value: (r) => r.payment_date },
      { label: "Learner", value: (r) => (r.student_id ? who.get(r.student_id) ?? "" : r.application_id ? "Applicant" : "") },
      { label: "For", value: (r) => PAYMENT_CATEGORY_LABELS[r.category] ?? r.category },
      { label: "Paid by", value: (r) => PAYMENT_METHOD_LABELS[r.method as keyof typeof PAYMENT_METHOD_LABELS] ?? r.method },
      { label: "Reference", value: (r) => r.reference },
      { label: "Amount", value: (r) => Number(r.amount).toFixed(2) },
    ]);
  });

  const expensesCsv = () => downloadCsv(`expenses-${tag}.csv`, expenses.data ?? [], [
    { label: "Date", value: (e) => e.expense_date },
    { label: "Description", value: (e) => e.description },
    { label: "Category", value: (e) => expenseCategoryLabel(e.category) },
    { label: "Supplier", value: (e) => e.supplier },
    { label: "Paid by", value: (e) => EXPENSE_METHODS[e.method] ?? e.method },
    { label: "Reference", value: (e) => e.reference },
    { label: "Amount", value: (e) => Number(e.amount).toFixed(2) },
    { label: "VAT included", value: (e) => Number(e.vat_amount).toFixed(2) },
  ]);

  const payrollCsv = () => downloadCsv(`payroll-${tag}.csv`, payslips.data ?? [], [
    { label: "Payslip", value: (s) => s.payslip_number },
    { label: "Staff member", value: (s) => s.staff_snapshot?.name ?? "" },
    { label: "Period from", value: (s) => s.period_start },
    { label: "Period to", value: (s) => s.period_end },
    { label: "Gross pay", value: (s) => Number(s.gross_pay).toFixed(2) },
    { label: "Deductions", value: (s) => Number(s.total_deductions).toFixed(2) },
    { label: "Net pay", value: (s) => Number(s.net_pay).toFixed(2) },
    { label: "Paid on", value: (s) => (s.paid ? s.payment_date ?? "yes" : "not paid") },
  ]);

  const monthlyCsv = () => {
    const months = new Map<string, { i: number; o: number }>();
    const add = (d: string, k: "i" | "o", v: number) => { const m = d.slice(0, 7); const e = months.get(m) ?? { i: 0, o: 0 }; e[k] += Number(v); months.set(m, e); };
    (income.data ?? []).forEach((p) => add(p.payment_date, "i", p.amount));
    (expenses.data ?? []).forEach((e) => add(e.expense_date, "o", e.amount));
    (payslips.data ?? []).forEach((s) => add(s.period_end, "o", s.gross_pay));
    const rows = [...months].sort(([a], [b]) => a.localeCompare(b));
    downloadCsv(`monthly-summary-${tag}.csv`, rows, [
      { label: "Month", value: ([m]) => monthName(m) },
      { label: "Money in", value: ([, e]) => e.i.toFixed(2) },
      { label: "Money out", value: ([, e]) => e.o.toFixed(2) },
      { label: "Profit / loss", value: ([, e]) => (e.i - e.o).toFixed(2) },
    ]);
  };

  const balancesCsv = () => run(async () => {
    const { data, error } = await supabase.rpc("fee_accounts");
    if (error) throw error;
    const rows = (data ?? []) as FeeAccount[];
    const who = await names(rows.map((r) => r.student_id));
    downloadCsv(`learner-balances-${iso(new Date())}.csv`, rows.sort((a, b) => Number(b.overdue_balance) - Number(a.overdue_balance)), [
      { label: "Learner", value: (r) => who.get(r.student_id) ?? "" },
      { label: "Total charged", value: (r) => Number(r.total_charged).toFixed(2) },
      { label: "Total paid", value: (r) => Number(r.total_paid).toFixed(2) },
      { label: "Overdue now", value: (r) => Number(r.overdue_balance).toFixed(2) },
      { label: "Late penalties", value: (r) => Number(r.penalties).toFixed(2) },
      { label: "Still owing (all)", value: (r) => Number(r.outstanding).toFixed(2) },
      { label: "Months behind", value: (r) => r.months_overdue },
      { label: "Next due", value: (r) => r.next_due_date ?? "" },
    ]);
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="An income statement for any period, and Excel lists to give your accountant."
        actions={<Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>} />
      <Card className="p-5 print:hidden">
        <div className="grid gap-4 sm:grid-cols-2 lg:max-w-lg">
          <Field label="From"><Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        </div>
      </Card>
      {(error || loadErr) && <Alert>{error ?? friendlyError(loadErr)}</Alert>}

      <Card className="p-5">
        <CardHeader title="Income statement" description={`${formatDate(from)} – ${formatDate(to)}`} />
        {loading ? <Spinner /> : (
          <table className="w-full max-w-2xl text-sm tabular-nums">
            <tbody>
              <tr><td colSpan={2} className="pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-brand-700">Money in</td></tr>
              {inBy.map(([k, v]) => <tr key={k} className="border-b border-slate-100"><td className="py-1.5 pl-3">{k}</td><td className="text-right">{formatRand(v)}</td></tr>)}
              {inBy.length === 0 && <tr><td className="py-1.5 pl-3 text-slate-500" colSpan={2}>Nothing received</td></tr>}
              <tr className="font-semibold"><td className="py-2">Total money in</td><td className="text-right">{formatRand(totalIn)}</td></tr>
              <tr><td colSpan={2} className="pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-violet-700">Money out</td></tr>
              {payroll > 0 && <tr className="border-b border-slate-100"><td className="py-1.5 pl-3">Staff pay (gross, {payslips.data?.length} payslips)</td><td className="text-right">{formatRand(payroll)}</td></tr>}
              {outBy.map(([k, v]) => <tr key={k} className="border-b border-slate-100"><td className="py-1.5 pl-3">{k}</td><td className="text-right">{formatRand(v)}</td></tr>)}
              {outBy.length === 0 && payroll === 0 && <tr><td className="py-1.5 pl-3 text-slate-500" colSpan={2}>Nothing spent</td></tr>}
              <tr className="font-semibold"><td className="py-2">Total money out</td><td className="text-right">{formatRand(totalOut)}</td></tr>
              <tr className="border-t-2 border-slate-800 text-base font-bold">
                <td className="py-2">{totalIn - totalOut >= 0 ? "Profit" : "Loss"}</td>
                <td className={`text-right ${totalIn - totalOut < 0 ? "text-red-700" : "text-brand-800"}`}>{formatRand(Math.abs(totalIn - totalOut))}</td>
              </tr>
            </tbody>
          </table>
        )}
      </Card>

      <Card className="p-5 print:hidden">
        <CardHeader title="Download for Excel" description="Each file opens in Excel. Give them to your accountant or bookkeeper." />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={loading || busy} onClick={incomeCsv}><Download className="h-4 w-4" /> All payments received</Button>
          <Button variant="outline" disabled={loading} onClick={expensesCsv}><Download className="h-4 w-4" /> All expenses</Button>
          <Button variant="outline" disabled={loading} onClick={payrollCsv}><Download className="h-4 w-4" /> Payroll</Button>
          <Button variant="outline" disabled={loading} onClick={monthlyCsv}><Download className="h-4 w-4" /> Month-by-month summary</Button>
          <Button variant="outline" disabled={busy} onClick={balancesCsv}><Download className="h-4 w-4" /> What each learner owes (today)</Button>
        </div>
      </Card>
    </div>
  );
}

function group<T>(rows: T[], key: (r: T) => string, value: (r: T) => number | string): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + Number(value(r)));
  return [...m].sort((a, b) => b[1] - a[1]);
}
