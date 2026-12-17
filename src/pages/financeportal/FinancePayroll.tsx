import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Input, PageHeader, Spinner } from "@/components/ui";
import { StatTile, downloadCsv } from "@/components/charts";
import { supabase } from "@/lib/supabase";
import type { StaffMember, StaffPay } from "@/lib/types";
import { formatDate, formatRand, friendlyError, fullName } from "@/lib/utils";
import { monthName, monthRange, sum, thisMonth, usePayslips } from "./financeData";

/** Who the academy pays, what each person earns, and this month's payslips. */
export default function FinancePayroll() {
  const [ym, setYm] = useState(thisMonth());
  const { from, to } = monthRange(ym);
  const slips = usePayslips(from, to);
  const staff = useQuery({
    queryKey: ["fp-staff-pay"],
    queryFn: async () => {
      const [{ data: people, error: e1 }, { data: pay, error: e2 }] = await Promise.all([
        supabase.from("staff_members").select("id, first_names, surname, job_title, employment_type, is_active").eq("is_active", true).order("surname"),
        supabase.from("staff_pay").select("staff_id, pay_type, hourly_rate, monthly_salary"),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      const payBy = new Map(((pay ?? []) as StaffPay[]).map((p) => [p.staff_id, p]));
      return ((people ?? []) as Pick<StaffMember, "id" | "first_names" | "surname" | "job_title" | "employment_type">[]).map((s) => ({ ...s, pay: payBy.get(s.id) }));
    },
  });

  const rows = staff.data ?? [];
  const paidStaff = rows.filter((r) => r.pay);
  const salaries = sum(paidStaff, (r) => (r.pay!.pay_type === "monthly" ? r.pay!.monthly_salary : 0));
  const hourly = paidStaff.filter((r) => r.pay!.pay_type === "hourly").length;
  const slipBy = new Map<string, NonNullable<typeof slips.data>>();
  for (const s of slips.data ?? []) if (s.staff_id) slipBy.set(s.staff_id, [...(slipBy.get(s.staff_id) ?? []), s]);
  const gross = sum(slips.data, (s) => s.gross_pay);
  const net = sum(slips.data, (s) => s.net_pay);
  const unpaid = (slips.data ?? []).filter((s) => !s.paid);
  const noSlip = paidStaff.filter((r) => !slipBy.has(r.id));

  function exportCsv() {
    downloadCsv(`payroll-${ym}.csv`, slips.data ?? [], [
      { label: "Payslip", value: (s) => s.payslip_number },
      { label: "Staff member", value: (s) => s.staff_snapshot?.name ?? "" },
      { label: "Period from", value: (s) => s.period_start },
      { label: "Period to", value: (s) => s.period_end },
      { label: "Gross pay", value: (s) => Number(s.gross_pay).toFixed(2) },
      { label: "Deductions", value: (s) => Number(s.total_deductions).toFixed(2) },
      { label: "Net pay", value: (s) => Number(s.net_pay).toFixed(2) },
      { label: "Paid", value: (s) => (s.paid ? `Yes ${s.payment_date ?? ""}` : "No") },
    ]);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Payroll" description="Everyone the academy pays, their rate or salary, and the payslips for the month. Payslips are made on each staff member's page."
        actions={<>
          <label className="flex items-center gap-2 text-sm text-slate-600">Month <Input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="w-44" /></label>
          <Button variant="outline" onClick={exportCsv} disabled={!slips.data?.length}><Download className="h-4 w-4" /> Excel</Button>
        </>} />
      {(staff.error || slips.error) && <Alert>{friendlyError(staff.error || slips.error)}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="People on payroll" value={String(paidStaff.length)} note={`${rows.length - paidStaff.length} active staff without pay details`} />
        <StatTile label="Monthly salaries" value={formatRand(salaries)} note={`Plus ${hourly} paid by the hour`} />
        <StatTile label={`Payslips · ${monthName(ym)}`} value={formatRand(gross)} note={`Gross. Take-home (net) ${formatRand(net)}`} />
        <StatTile label="Still to pay" value={formatRand(sum(unpaid, (s) => s.net_pay))} tone={unpaid.length || noSlip.length ? "warn" : undefined}
          note={`${unpaid.length} unpaid payslip${unpaid.length === 1 ? "" : "s"} · ${noSlip.length} without a payslip`} />
      </div>

      <Card className="p-5">
        <CardHeader title={`Staff to pay · ${monthName(ym)}`} description="Click a name to set pay details or make a payslip." />
        {staff.isLoading || slips.isLoading ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-500">No active staff.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Name</th><th className="pr-3">Job</th><th className="pr-3">Pay type</th><th className="pr-3 text-right">Rate / salary</th><th className="pr-3 text-right">Gross this month</th><th className="pr-3 text-right">Net</th><th>Payslip</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const mine = slipBy.get(r.id) ?? [];
                  return (
                    <tr key={r.id} className="border-b border-slate-100 align-top">
                      <td className="py-2 pr-3"><Link to={`/facilitators/${r.id}`} className="font-medium text-brand-800 hover:underline">{fullName(r)}</Link></td>
                      <td className="pr-3 text-slate-600">{r.job_title ?? "—"}</td>
                      <td className="pr-3">{r.pay ? (r.pay.pay_type === "monthly" ? "Monthly" : "Per hour") : <Badge tone="gold">No pay details</Badge>}</td>
                      <td className="pr-3 text-right tabular-nums">{r.pay ? (r.pay.pay_type === "monthly" ? formatRand(r.pay.monthly_salary) : `${formatRand(r.pay.hourly_rate)}/h`) : "—"}</td>
                      <td className="pr-3 text-right tabular-nums">{mine.length ? formatRand(sum(mine, (s) => s.gross_pay)) : "—"}</td>
                      <td className="pr-3 text-right tabular-nums">{mine.length ? formatRand(sum(mine, (s) => s.net_pay)) : "—"}</td>
                      <td className="space-x-1">
                        {mine.length === 0 ? (r.pay ? <Link to={`/facilitators/${r.id}`} className="text-xs text-brand-700 hover:underline">Make payslip →</Link> : null)
                          : mine.map((s) => (
                            <a key={s.id} href={`/payslips/${s.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1">
                              <Badge tone={s.paid ? "green" : "gold"}>{s.paid ? `Paid ${formatDate(s.payment_date)}` : "Not paid"}</Badge><ExternalLink className="h-3 w-3 text-slate-400" />
                            </a>))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
