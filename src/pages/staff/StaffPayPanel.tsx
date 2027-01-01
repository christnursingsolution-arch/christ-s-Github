import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { Payslip, PayslipLine, StaffMember, StaffPay, StaffTimesheet } from "@/lib/types";
import { formatDate, formatHours, formatRand, friendlyError } from "@/lib/utils";

/** UIF: 1% of remuneration, up to the monthly ceiling (R17 712 → max R177.12). */
export const UIF_RATE = 0.01;
export const UIF_MAX = 177.12;

const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthRange = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start: `${ym}-01`, end };
};
const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------
// Work register (hours per month) – for all administrators
// ---------------------------------------------------------------------
export function WorkRegisterCard({ staff }: { staff: StaffMember }) {
  const [month, setMonth] = useState(thisMonth());
  const { start, end } = monthRange(month);
  const sheets = useQuery({
    queryKey: ["staff_timesheets", staff.id, month],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_timesheets").select("*").eq("staff_id", staff.id).gte("work_date", start).lte("work_date", end).order("work_date");
      if (error) throw error;
      return data as StaffTimesheet[];
    },
  });
  const rows = sheets.data ?? [];
  const total = rows.reduce((s, r) => s + Number(r.hours), 0);
  const days = rows.filter((r) => r.status === "worked").length;
  const LABEL: Record<string, string> = { worked: "Worked", absent: "Absent", leave: "Leave", sick: "Sick" };

  return (
    <Card>
      <CardHeader title="Work register" description={`${days} day${days === 1 ? "" : "s"} worked · ${formatHours(total)} hours in ${new Date(start).toLocaleDateString("en-ZA", { month: "long", year: "numeric" })}`}
        action={
          <div className="flex gap-2">
            <Input type="month" className="h-9 w-auto" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            <Link to="/facilitators/register"><Button size="sm" variant="outline"><CalendarDays className="h-4 w-4" /> Staff register</Button></Link>
          </div>
        } />
      {sheets.isLoading ? <Spinner /> : sheets.error ? <div className="p-4"><Alert>{friendlyError(sheets.error)}</Alert></div> : !rows.length ? (
        <EmptyState title="Nothing recorded this month" description="Capture hours on the daily Staff register." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Day</th><th className="px-4 py-2">Time</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2">What was covered</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-4 py-2"><Link to={`/facilitators/register?date=${r.work_date}`} className="text-brand-800 hover:underline">{formatDate(r.work_date)}</Link></td>
                  <td className="px-4 py-2">{r.status === "worked" ? LABEL.worked : <Badge tone={r.status === "absent" ? "red" : "slate"}>{LABEL[r.status]}</Badge>}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-600">{r.start_time ? `${r.start_time.slice(0, 5)}–${r.end_time?.slice(0, 5)}${r.break_minutes ? ` (${r.break_minutes} min break)` : ""}` : "—"}</td>
                  <td className="px-4 py-2 text-right font-medium">{formatHours(r.hours)}</td>
                  <td className="px-4 py-2 text-slate-600">{r.work_done ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Pay settings and payslips – Management only
// ---------------------------------------------------------------------
function usePay(staffId: string) {
  return useQuery({
    queryKey: ["staff_pay", staffId],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_pay").select("*").eq("staff_id", staffId).maybeSingle();
      if (error) throw error;
      return data as StaffPay | null;
    },
  });
}

function PaySettingsForm({ staff, pay, onDone }: { staff: StaffMember; pay: StaffPay | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [f, setF] = useState({
    pay_type: pay?.pay_type ?? "hourly", hourly_rate: pay?.hourly_rate != null ? String(pay.hourly_rate) : "", monthly_salary: pay?.monthly_salary != null ? String(pay.monthly_salary) : "",
    tax_number: pay?.tax_number ?? "", bank_name: pay?.bank_name ?? "", account_holder: pay?.account_holder ?? `${staff.first_names} ${staff.surname}`,
    account_number: pay?.account_number ?? "", branch_code: pay?.branch_code ?? "", deduct_uif: false,
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const t = (v: string) => v.trim() || null;
    const { error } = await supabase.from("staff_pay").upsert({
      staff_id: staff.id, pay_type: f.pay_type, hourly_rate: f.hourly_rate ? Number(f.hourly_rate) : null, monthly_salary: f.monthly_salary ? Number(f.monthly_salary) : null,
      tax_number: t(f.tax_number), bank_name: t(f.bank_name), account_holder: t(f.account_holder), account_number: t(f.account_number), branch_code: t(f.branch_code), deduct_uif: f.deduct_uif,
    } as never, { onConflict: "staff_id" });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["staff_pay", staff.id] });
    onDone();
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Paid" required>
        <Select value={f.pay_type} onChange={set("pay_type")}><option value="hourly">Per hour (from the staff register)</option><option value="monthly">Monthly salary</option></Select>
      </Field>
      {f.pay_type === "hourly"
        ? <Field label="Rate per hour (R)" hint="Optional – used as a suggestion."><Input type="number" min="0" step="0.01" value={f.hourly_rate} onChange={set("hourly_rate")} /></Field>
        : <Field label="Monthly salary (R)" hint="Optional – used as a suggestion."><Input type="number" min="0" step="0.01" value={f.monthly_salary} onChange={set("monthly_salary")} /></Field>}
      <Field label="Income tax number"><Input value={f.tax_number} onChange={set("tax_number")} /></Field>
      <Field label="Bank"><Input value={f.bank_name} onChange={set("bank_name")} /></Field>
      <Field label="Account holder"><Input value={f.account_holder} onChange={set("account_holder")} /></Field>
      <Field label="Account number"><Input value={f.account_number} onChange={set("account_number")} /></Field>
      <Field label="Branch code"><Input value={f.branch_code} onChange={set("branch_code")} /></Field>
      <p className="text-sm text-slate-600 sm:col-span-2">UIF and PAYE are typed on each payslip – leave them empty when the academy pays them. The rate is only a suggestion: you type the salary on each payslip.</p>
      {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit" variant="gold" loading={saving}>Save pay details</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function PayslipForm({ staff, pay, onCancel }: { staff: StaffMember; pay: StaffPay | null; onCancel: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(thisMonth());
  const { start, end } = monthRange(month);
  const [hoursText, setHoursText] = useState("");
  const [extras, setExtras] = useState<PayslipLine[]>([]);
  // No UIF or PAYE on the payslip: the academy pays those. Management types the salary earned.
  const [salaryText, setSalaryText] = useState("");
  const [salaryTouched, setSalaryTouched] = useState(false);
  const [uifText, setUifText] = useState("");
  const [payeText, setPayeText] = useState("");
  const NO_TAX_NOTE = "Full salary – UIF and PAYE are paid by the academy.";
  const [notes, setNotes] = useState(NO_TAX_NOTE);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const sheetHours = useQuery({
    queryKey: ["staff_timesheets", staff.id, month, "sum"],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_timesheets").select("hours").eq("staff_id", staff.id).gte("work_date", start).lte("work_date", end);
      if (error) throw error;
      return round2((data ?? []).reduce((s, r) => s + Number(r.hours), 0));
    },
  });
  // An approved monthly hours claim (update 168) wins over the staff register.
  const claim = useQuery({
    queryKey: ["staff_hour_claims", staff.id, month, "approved"],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_hour_claims" as never).select("total_hours").eq("staff_id", staff.id).eq("month", `${month}-01`).eq("status", "approved").maybeSingle();
      if (error) return null;
      return data ? Number((data as { total_hours: number }).total_hours) : null;
    },
  });
  useEffect(() => {
    if (claim.isLoading || sheetHours.data === undefined) return;
    setHoursText(String(claim.data ?? sheetHours.data));
  }, [sheetHours.data, claim.data, claim.isLoading]);

  const hourly = pay?.pay_type === "hourly";
  const rate = Number(hourly ? pay?.hourly_rate ?? 0 : pay?.monthly_salary ?? 0);
  const hours = Number(hoursText || 0);
  const suggested = round2(hourly ? hours * rate : rate);
  useEffect(() => { if (!salaryTouched) setSalaryText(suggested ? String(suggested) : ""); }, [suggested, salaryTouched]);
  const basic = round2(Number(salaryText || 0));
  const earnings = extras.filter((l) => l.kind === "earning" && l.description.trim() && Number(l.amount));
  const otherDeductions = extras.filter((l) => l.kind === "deduction" && l.description.trim() && Number(l.amount));
  const gross = round2(basic + earnings.reduce((s, l) => s + Number(l.amount), 0));
  const lines: PayslipLine[] = useMemo(() => [
    { kind: "earning", description: hours > 0 ? `Salary – ${hours} hours worked` : "Salary", amount: basic },
    ...earnings.map((l) => ({ ...l, amount: round2(Number(l.amount)) })),
    ...(Number(uifText) > 0 ? [{ kind: "deduction" as const, description: "UIF", amount: round2(Number(uifText)) }] : []),
    ...(Number(payeText) > 0 ? [{ kind: "deduction" as const, description: "PAYE (income tax)", amount: round2(Number(payeText)) }] : []),
    ...otherDeductions.map((l) => ({ ...l, amount: round2(Number(l.amount)) })),
  ], [hours, basic, earnings, otherDeductions, uifText, payeText]);
  // The "paid by the academy" note is wrong once UIF or PAYE is deducted.
  useEffect(() => {
    const taxed = Number(uifText) > 0 || Number(payeText) > 0;
    setNotes((n) => (taxed && n === NO_TAX_NOTE ? "" : !taxed && n === "" ? NO_TAX_NOTE : n));
  }, [uifText, payeText]);
  const deductions = round2(lines.filter((l) => l.kind === "deduction").reduce((s, l) => s + l.amount, 0));
  const net = round2(gross - deductions);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!(basic > 0)) return setError("Type the salary they earned this month.");
    if (net < 0) return setError("Deductions are more than the pay.");
    setSaving(true);
    setError("");
    const { data, error } = await supabase.from("payslips").insert({
      payslip_number: "", staff_id: staff.id, period_start: start, period_end: end, pay_type: pay?.pay_type ?? "monthly", hours, rate: hourly ? rate : basic, lines,
      gross_pay: gross, total_deductions: deductions, net_pay: net, notes: notes.trim() || null,
      staff_snapshot: {
        name: `${staff.first_names} ${staff.surname}`, id_number: staff.id_number, job_title: staff.job_title, email: staff.email, phone: staff.phone,
        tax_number: pay?.tax_number ?? null, bank_name: pay?.bank_name ?? null, account_holder: pay?.account_holder ?? null, account_number: pay?.account_number ?? null, branch_code: pay?.branch_code ?? null,
        employment: staff.employment_type,
      },
    } as never).select("id").single();
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["payslips"] });
    navigate(`/payslips/${(data as { id: string }).id}`);
  }

  const setExtra = (i: number, patch: Partial<PayslipLine>) => setExtras((x) => x.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <form onSubmit={save} className="space-y-4 border-b border-slate-100 bg-brand-50/40 p-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Month" required><Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} required /></Field>
        <Field label="Hours worked" hint={sheetHours.isLoading || claim.isLoading ? "Adding up the hours…" : claim.data != null ? `From the approved hours claim: ${claim.data} h (staff register: ${sheetHours.data ?? 0} h). You can change it.` : `From the staff register: ${sheetHours.data ?? 0} h. No approved hours claim for this month. You can change it.`}>
            <Input type="number" min="0" step="0.25" value={hoursText} onChange={(e) => setHoursText(e.target.value)} />
          </Field>
        <Field label="Salary earned this month (R)" required
          hint={suggested ? `Suggested: ${formatRand(suggested)} (${hourly ? `${hours} h × ${formatRand(rate)}` : "monthly salary"}). Type the amount they earned.` : "Type the amount they earned this month."}>
          <Input type="number" min="0" step="0.01" value={salaryText} onChange={(e) => { setSalaryTouched(true); setSalaryText(e.target.value); }} required />
        </Field>
        <Field label="UIF to deduct (R)" hint="Leave empty if the academy pays it."><Input type="number" min="0" step="0.01" value={uifText} placeholder="0.00" onChange={(e) => setUifText(e.target.value)} /></Field>
        <Field label="PAYE to deduct (R)" hint="Leave empty if the academy pays it. Amount from your tax tables or accountant."><Input type="number" min="0" step="0.01" value={payeText} placeholder="0.00" onChange={(e) => setPayeText(e.target.value)} /></Field>
      </div>
      <div>
        <div className="mb-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setExtras((x) => [...x, { kind: "earning", description: "", amount: 0 }])}><Plus className="h-3.5 w-3.5" /> Add earning (bonus, overtime, travel…)</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setExtras((x) => [...x, { kind: "deduction", description: "", amount: 0 }])}><Plus className="h-3.5 w-3.5" /> Add deduction (advance, uniform…)</Button>
        </div>
        {extras.map((l, i) => (
          <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone={l.kind === "earning" ? "green" : "red"}>{l.kind === "earning" ? "Earning" : "Deduction"}</Badge>
            <Input className="h-9 max-w-xs" placeholder="Description" value={l.description} onChange={(e) => setExtra(i, { description: e.target.value })} />
            <Input className="h-9 w-32" type="number" min="0" step="0.01" placeholder="Amount" value={l.amount || ""} onChange={(e) => setExtra(i, { amount: Number(e.target.value) })} />
            <button type="button" className="rounded p-1 text-slate-400 hover:text-red-600" onClick={() => setExtras((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
      <Field label="Note on payslip"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-white p-3"><div className="text-xs text-slate-500">Gross pay</div><div className="text-lg font-bold text-brand-900">{formatRand(gross)}</div></div>
        <div className="rounded-xl bg-white p-3"><div className="text-xs text-slate-500">Deductions{Number(uifText) > 0 || Number(payeText) > 0 ? " (incl. UIF / PAYE you typed)" : " (no UIF or PAYE)"}</div><div className="text-lg font-bold text-red-700">{formatRand(deductions)}</div></div>
        <div className="rounded-xl bg-gold-100 p-3"><div className="text-xs text-slate-600">Net pay</div><div className="text-lg font-bold text-brand-900">{formatRand(net)}</div></div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" variant="gold" loading={saving}><FileText className="h-4 w-4" /> Create payslip</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function StaffPayPanel({ staff }: { staff: StaffMember }) {
  const pay = usePay(staff.id);
  const [mode, setMode] = useState<"view" | "settings" | "payslip">("view");
  const payslips = useQuery({
    queryKey: ["payslips", staff.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("payslips").select("*").eq("staff_id", staff.id).order("period_start", { ascending: false });
      if (error) throw error;
      return data as Payslip[];
    },
  });
  const p = pay.data;

  return (
    <Card>
      <CardHeader title="Pay & payslips" description="Only Management can see this."
        action={mode === "view" && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode("settings")}><Pencil className="h-3.5 w-3.5" /> Pay details</Button>
            {<Button size="sm" variant="gold" onClick={() => setMode("payslip")}><Plus className="h-4 w-4" /> Create payslip</Button>}
          </div>
        )} />
      {pay.isLoading ? <Spinner /> : pay.error ? <div className="p-4"><Alert>{friendlyError(pay.error)} – if this mentions “staff_pay”, run migration 016 in Supabase first.</Alert></div> : (
        <>
          {mode === "settings" && <PaySettingsForm staff={staff} pay={p ?? null} onDone={() => setMode("view")} />}
          {mode === "payslip" && <PayslipForm staff={staff} pay={p ?? null} onCancel={() => setMode("view")} />}
          {mode === "view" && (
            <div className="grid gap-4 border-b border-slate-100 p-5 text-sm sm:grid-cols-4">
              {p ? (
                <>
                  <div><div className="text-xs uppercase tracking-wide text-slate-500">Pay</div><div className="mt-1 font-semibold text-brand-900">{p.pay_type === "hourly" ? `${formatRand(p.hourly_rate)} per hour` : `${formatRand(p.monthly_salary)} per month`}</div></div>
                  <div><div className="text-xs uppercase tracking-wide text-slate-500">Tax number</div><div className="mt-1">{p.tax_number || "—"}</div></div>
                  <div><div className="text-xs uppercase tracking-wide text-slate-500">Bank</div><div className="mt-1">{p.bank_name ? `${p.bank_name} · ${p.account_number ?? ""}` : "—"}</div></div>
                  <div><div className="text-xs uppercase tracking-wide text-slate-500">UIF &amp; PAYE</div><div className="mt-1">Typed on each payslip (empty = paid by the academy)</div></div>
                </>
              ) : <div className="text-slate-600 sm:col-span-4">No pay details yet. Click <strong>Pay details</strong> to add the rate per hour or monthly salary.</div>}
            </div>
          )}
          {!payslips.data?.length ? (
            <EmptyState title="No payslips yet" description="Click “Create payslip” at the end of the month." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {payslips.data.map((ps) => (
                <li key={ps.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div>
                    <Link to={`/payslips/${ps.id}`} className="font-mono font-semibold text-brand-800 hover:underline">{ps.payslip_number}</Link>
                    <span className="ml-2 text-slate-600">{new Date(ps.period_start).toLocaleDateString("en-ZA", { month: "long", year: "numeric" })}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{formatRand(ps.net_pay)}</span>
                    {ps.paid ? <Badge tone="green">Paid {formatDate(ps.payment_date)}</Badge> : <Badge tone="gold">Not paid yet</Badge>}
                    {ps.emailed_at && <Badge>Emailed</Badge>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
