import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, CheckCircle2, Table2 } from "lucide-react";
import { Alert, Badge, Card, CardHeader, Input, PageHeader, Spinner } from "@/components/ui";
import { BarList, StatTile } from "@/components/charts";
import { supabase } from "@/lib/supabase";
import type { FeeAccount } from "@/lib/types";
import { cn, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS } from "@/lib/utils";
import {
  billDueIn, expenseCategoryLabel, lastMonths, monthName, monthRange, sum, thisMonth,
  useExpenses, useIncome, usePayslips, useRecurring,
} from "./financeData";

const IN = "#1F7A1C";   // money in  (validated pair: CVD ΔE 30, contrast ≥ 3:1)
const OUT = "#7C3AED";  // money out

export default function FinanceOverview() {
  const [ym, setYm] = useState(thisMonth());
  const { from, to } = monthRange(ym);
  const months = lastMonths(ym, 12);
  const yearFrom = monthRange(months[0]).from;
  const yStart = `${ym.slice(0, 4)}-01-01`;
  const wideFrom = yStart < yearFrom ? yStart : yearFrom;

  // One fetch for the last 12 months (and this year so far); the month is picked out of it.
  const income = useIncome(wideFrom, to);
  const expenses = useExpenses(wideFrom, to);
  const payslips = usePayslips(wideFrom, to);
  const recurring = useRecurring();
  const accounts = useQuery({
    queryKey: ["fee_accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_accounts");
      if (error) throw error;
      return (data ?? []) as FeeAccount[];
    },
  });

  const inMonth = <T,>(rows: T[] | undefined, date: (r: T) => string, a = from, b = to) => (rows ?? []).filter((r) => date(r) >= a && date(r) <= b);
  const mIncome = inMonth(income.data, (r) => r.payment_date);
  const mExpenses = inMonth(expenses.data, (r) => r.expense_date);
  const mPayslips = inMonth(payslips.data, (r) => r.period_end);
  const moneyIn = sum(mIncome, (r) => r.amount);
  const payroll = sum(mPayslips, (r) => r.gross_pay);
  const moneyOut = sum(mExpenses, (r) => r.amount) + payroll;
  const result = moneyIn - moneyOut;

  const ytdIn = sum(inMonth(income.data, (r) => r.payment_date, yStart, to), (r) => r.amount);
  const ytdOut = sum(inMonth(expenses.data, (r) => r.expense_date, yStart, to), (r) => r.amount)
    + sum(inMonth(payslips.data, (r) => r.period_end, yStart, to), (r) => r.gross_pay);

  const incomeBy = useMemo(() => {
    const m = new Map<string, { v: number; n: number }>();
    for (const p of mIncome) {
      const k = PAYMENT_CATEGORY_LABELS[p.category] ?? p.category;
      const e = m.get(k) ?? { v: 0, n: 0 };
      m.set(k, { v: e.v + Number(p.amount), n: e.n + 1 });
    }
    return [...m].map(([label, e]) => ({ label, value: e.v, hint: `${e.n} payment${e.n === 1 ? "" : "s"}` })).sort((a, b) => b.value - a.value);
  }, [mIncome]);

  const spendBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of mExpenses) m.set(expenseCategoryLabel(e.category), (m.get(expenseCategoryLabel(e.category)) ?? 0) + Number(e.amount));
    const rows: { label: string; value: number; hint?: string }[] = [...m].map(([label, value]) => ({ label, value }));
    if (payroll > 0) rows.push({ label: "Staff pay (payroll)", value: payroll, hint: `${mPayslips.length} payslip${mPayslips.length === 1 ? "" : "s"}` });
    return rows.sort((a, b) => b.value - a.value);
  }, [mExpenses, payroll, mPayslips.length]);

  const paidBills = new Set(mExpenses.filter((e) => e.recurring_id).map((e) => e.recurring_id));
  const billsDue = (recurring.data ?? []).filter((r) => billDueIn(r, ym));
  const billsOpen = billsDue.filter((r) => !paidBills.has(r.id));

  const accts = accounts.data ?? [];
  const outstanding = sum(accts, (a) => a.outstanding);
  const overdue = sum(accts, (a) => a.overdue_balance);
  const inArrears = accts.filter((a) => Number(a.overdue_balance) > 0).length;

  const trend = months.map((m) => {
    const r = monthRange(m);
    const i = sum(inMonth(income.data, (x) => x.payment_date, r.from, r.to), (x) => x.amount);
    const o = sum(inMonth(expenses.data, (x) => x.expense_date, r.from, r.to), (x) => x.amount)
      + sum(inMonth(payslips.data, (x) => x.period_end, r.from, r.to), (x) => x.gross_pay);
    return { label: monthName(m, true), axis: new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("en-ZA", { month: "short" }), income: i, spending: o };
  });

  const loading = income.isLoading || expenses.isLoading || payslips.isLoading;
  const error = income.error || expenses.error || payslips.error || accounts.error;

  return (
    <div className="space-y-6">
      <PageHeader title="Finance overview" description="All the academy's money in one place: what came in, what went out, what learners still owe and which bills are still open."
        actions={<label className="flex items-center gap-2 text-sm text-slate-600">Month
          <Input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="w-44" /></label>} />
      {error && <Alert>{friendlyError(error)}</Alert>}
      {loading ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label={`Money in · ${monthName(ym)}`} value={formatRand(moneyIn)} note={`${mIncome.length} payment${mIncome.length === 1 ? "" : "s"} received`} />
            <StatTile label="Money out" value={formatRand(moneyOut)} note={`Expenses ${formatRand(moneyOut - payroll)} + staff pay ${formatRand(payroll)}`} />
            <StatTile label={result >= 0 ? "Profit this month" : "Loss this month"} value={formatRand(Math.abs(result))} tone={result < 0 ? "warn" : undefined}
              note={result >= 0 ? "Money in minus money out" : "More went out than came in"} />
            <StatTile label={`${ytdIn - ytdOut >= 0 ? "Profit" : "Loss"} this year (${ym.slice(0, 4)})`} value={formatRand(Math.abs(ytdIn - ytdOut))} tone={ytdIn - ytdOut < 0 ? "warn" : undefined}
              note={`In ${formatRand(ytdIn)} · out ${formatRand(ytdOut)}`} />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile label="Learners still owe (all)" value={accounts.isLoading ? "…" : formatRand(outstanding)} note="Tuition not yet paid, incl. months still to come" />
            <StatTile label="Overdue now" value={accounts.isLoading ? "…" : formatRand(overdue)} tone={overdue > 0 ? "warn" : undefined}
              note={<Link to="/finance-portal/fees?tab=arrears" className="text-brand-700 hover:underline">{inArrears} learner{inArrears === 1 ? "" : "s"} behind → see who</Link>} />
            <StatTile label="Bills still to pay this month" value={formatRand(sum(billsOpen, (b) => b.amount))} tone={billsOpen.length ? "warn" : undefined}
              note={<Link to="/finance-portal/expenses" className="text-brand-700 hover:underline">{billsOpen.length} of {billsDue.length} regular bill{billsDue.length === 1 ? "" : "s"} open → pay</Link>} />
          </div>

          <Card className="p-5">
            <CardHeader title="Money in and out – last 12 months" description="Out = expenses + staff pay (gross). Hover a month for the figures." />
            <InOutChart data={trend} />
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-5">
              <CardHeader title={`Where the money came from · ${monthName(ym)}`} />
              <BarList data={incomeBy} format={formatRand} empty="No payments recorded this month." />
            </Card>
            <Card className="p-5">
              <CardHeader title={`Where the money went · ${monthName(ym)}`} />
              <BarList data={spendBy} format={formatRand} empty="No expenses or payslips this month." />
            </Card>
          </div>

          <Card className="p-5">
            <CardHeader title={`Regular bills · ${monthName(ym)}`} description="Rent and other monthly bills. Add or pay them under Expenses & bills." />
            {billsDue.length === 0 ? <p className="text-sm text-slate-500">No regular bills set up yet. <Link to="/finance-portal/expenses" className="text-brand-700 hover:underline">Add your rent →</Link></p> : (
              <ul className="divide-y divide-slate-100">
                {billsDue.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0 truncate">{b.name} <span className="text-slate-500">· due on the {b.day_of_month}{b.day_of_month === 1 ? "st" : b.day_of_month === 2 ? "nd" : b.day_of_month === 3 ? "rd" : "th"}</span></span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="font-semibold tabular-nums">{formatRand(b.amount)}</span>
                      {paidBills.has(b.id)
                        ? <Badge tone="green"><CheckCircle2 className="mr-1 inline h-3 w-3" />Paid</Badge>
                        : <Badge tone="gold"><AlertTriangle className="mr-1 inline h-3 w-3" />Not paid yet</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

/** Two series on one axis: money in (green) and money out (purple), side by side per month, with a table view. */
function InOutChart({ data }: { data: { label: string; axis: string; income: number; spending: number }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);
  const raw = Math.max(1, ...data.flatMap((d) => [d.income, d.spending]));
  const pow = 10 ** Math.floor(Math.log10(raw));
  const max = [1, 2, 2.5, 5, 10].map((s) => s * pow).find((v) => v >= raw) ?? raw;
  const fmt = (n: number) => (n >= 1_000_000 ? `R${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `R${Math.round(n / 1000)}K` : `R${Math.round(n)}`);
  const H = 240, padL = 56, padR = 8, padT = 12, padB = 28;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const band = plotW / data.length;
  const bw = Math.min(16, band * 0.3);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const bar = (x0: number, v: number) => {
    const h = (v / max) * plotH;
    if (h <= 0) return "";
    const r = Math.min(4, h), yb = padT + plotH, yt = yb - h, x1 = x0 + bw;
    return `M${x0},${yb} L${x0},${yt + r} Q${x0},${yt} ${x0 + r},${yt} L${x1 - r},${yt} Q${x1},${yt} ${x1},${yt + r} L${x1},${yb} Z`;
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: IN }} />Money in</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: OUT }} />Money out</span>
        </div>
        <button onClick={() => setTable(!table)} className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50">
          {table ? <><BarChart3 className="h-3.5 w-3.5" /> Chart</> : <><Table2 className="h-3.5 w-3.5" /> Table</>}
        </button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs uppercase text-slate-500"><th className="py-2">Month</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Result</th></tr></thead>
            <tbody>{data.map((d) => (
              <tr key={d.label} className="border-b border-slate-100 tabular-nums">
                <td className="py-1.5">{d.label}</td><td className="text-right">{formatRand(d.income)}</td><td className="text-right">{formatRand(d.spending)}</td>
                <td className={cn("text-right font-medium", d.income - d.spending < 0 && "text-red-700")}>{formatRand(d.income - d.spending)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative">
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label="Money in and out per month for the last 12 months">
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={y(t * max)} y2={y(t * max)} stroke={t === 0 ? "#c2c2c2" : "#e7e7e7"} />
                <text x={padL - 8} y={y(t * max) + 4} textAnchor="end" fontSize={11} fill="#666">{fmt(t * max)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = padL + band * i + band / 2;
              return (
                <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} tabIndex={0} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  aria-label={`${d.label}: in ${formatRand(d.income)}, out ${formatRand(d.spending)}`}>
                  <rect x={padL + band * i} y={padT} width={band} height={plotH} fill={hover === i ? "#f4f4f5" : "transparent"} />
                  <path d={bar(cx - bw - 1, d.income)} fill={IN} />
                  <path d={bar(cx + 1, d.spending)} fill={OUT} />
                  {(i % Math.ceil(data.length / (W < 400 ? 6 : 12)) === 0) && <text x={cx} y={H - 9} textAnchor="middle" fontSize={11} fill="#666">{W < 700 ? d.axis : d.label}</text>}
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
              style={{ left: `${Math.min(85, Math.max(15, ((padL + band * hover + band / 2) / W) * 100))}%` }}>
              <div className="font-semibold text-slate-800">{data[hover].label}</div>
              <div className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: IN }} />In {formatRand(data[hover].income)}</div>
              <div className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: OUT }} />Out {formatRand(data[hover].spending)}</div>
              <div className="mt-0.5 font-medium text-slate-800">Result {formatRand(data[hover].income - data[hover].spending)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
