import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { approvalProblem, ManagerCodeChoice, ON_SITE_NEEDS_CODE, SENT_TO_MANAGEMENT } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { FeePlanType, Qualification } from "@/lib/types";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";
import { dueDateOf, monthForDate, paidLate, planMonths, withPeriods } from "@/lib/feeMonths";
import { useInstitutionSettings } from "@/hooks/useReferenceData";

/** Fees for a learner who was already with us before CNS-IMS. */
export type OpeningFeeValues = {
  plan: FeePlanType;
  monthly: string;
  months: string;
  total: string;
  firstMonth: string;
  registrationPaid: string;
  registrationDate: string;
  /** Each tuition payment made before the system, with its own date and the month it paid for. */
  payments: { key: number; date: string; amount: string; month: string }[];
};

let nextKey = 1;
const blankPayment = (amount = "") => ({ key: nextKey++, date: "", amount, month: "" });

/** The plan's months for the "month paid for" choice, from the form's plan fields. */
export const monthsOfPlan = (v: OpeningFeeValues) => planMonths(`${v.firstMonth}-01`, v.plan === "monthly" ? Number(v.months) || 1 : 1);

export const emptyOpeningFees = (q?: Qualification | null): OpeningFeeValues => ({
  plan: Number(q?.monthly_fee) > 0 ? "monthly" : "full",
  monthly: q?.monthly_fee ? String(q.monthly_fee) : "",
  months: q?.monthly_payments ? String(q.monthly_payments) : "",
  total: q?.course_fee ? String(q.course_fee) : "",
  firstMonth: new Date().toISOString().slice(0, 7),
  registrationPaid: "",
  registrationDate: "",
  payments: [blankPayment()],
});

const num = (v: string) => Math.round((Number(v.replace(",", ".")) || 0) * 100) / 100;

/** The payment plan part (monthly fee, months, first month) – the office types its own amounts. */
export function PlanFields({ v, set }: { v: OpeningFeeValues; set: (p: Partial<OpeningFeeValues>) => void }) {
  return (
    <>
      <Field label="Payment plan" required>
        <Select value={v.plan} onChange={(e) => set({ plan: e.target.value as FeePlanType })}>
          <option value="monthly">Monthly payments</option>
          <option value="full">Full tuition fee</option>
        </Select>
      </Field>
      {v.plan === "monthly" ? (
        <>
          <Field label="Monthly fee (R)" required hint="Type the amount this learner pays – it may differ from the course."><Input type="number" min={1} step="0.01" value={v.monthly} onChange={(e) => set({ monthly: e.target.value })} /></Field>
          <Field label="Number of months" required><Input type="number" min={1} max={60} value={v.months} onChange={(e) => set({ months: e.target.value })} /></Field>
        </>
      ) : (
        <Field label="Full tuition fee (R)" required className="sm:col-span-2"><Input type="number" min={0} step="0.01" value={v.total} onChange={(e) => set({ total: e.target.value })} /></Field>
      )}
      <Field label="First payment month" required hint="For a learner who started earlier, choose the month they started paying.">
        <Input type="month" value={v.firstMonth} onChange={(e) => set({ firstMonth: e.target.value })} />
      </Field>
      {v.plan === "monthly" && num(v.monthly) > 0 && Number(v.months) > 0 && (
        <p className="self-end pb-2 text-sm text-slate-600">Total: <strong>{formatRand(num(v.monthly) * Number(v.months))}</strong></p>
      )}
    </>
  );
}

/** What the learner already paid before the system: the registration fee and each tuition payment. */
export function PaidBeforeFields({ v, set, months }: { v: OpeningFeeValues; set: (p: Partial<OpeningFeeValues>) => void; months: { value: string; label: string }[] }) {
  const today = new Date().toISOString().slice(0, 10);
  const st = useInstitutionSettings().data;
  const penaltyPct = Number(st?.late_penalty_percent ?? 33);
  const total = v.payments.reduce((t, p) => t + num(p.amount), 0);
  const choices = withPeriods(months, st?.payment_window_start_day, st?.payment_due_day);
  // Typing the date picks its month (25 July – 7 August = July) unless a month was chosen already.
  const dateChanged = (p: { key: number; month: string }, date: string) => {
    const m = monthForDate(date, st?.payment_window_start_day, st?.payment_due_day);
    change(p.key, p.month || !m || !months.some((x) => x.value === m) ? { date } : { date, month: m });
  };
  const change = (key: number, p: Partial<{ date: string; amount: string; month: string }>) => set({ payments: v.payments.map((x) => (x.key === key ? { ...x, ...p } : x)) });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Registration fee already paid (R)" hint="Leave empty if none."><Input type="number" min={0} step="0.01" value={v.registrationPaid} onChange={(e) => set({ registrationPaid: e.target.value })} /></Field>
        {num(v.registrationPaid) > 0 && (
          <Field label="Date the registration fee was paid" required><Input type="date" max={today} value={v.registrationDate} onChange={(e) => set({ registrationDate: e.target.value })} /></Field>
        )}
      </div>
      <div>
        <div className="mb-1 text-sm font-medium text-slate-700">Tuition payments already made</div>
        <p className="mb-2 text-xs text-slate-500">Add every payment with the date it was paid and the month it paid for. The system then shows <strong>On time</strong> or <strong>Late</strong> by itself: a month paid after its due date is charged the {penaltyPct}% penalty.</p>
        <div className="space-y-2">
          {v.payments.map((p, i) => {
            const late = paidLate(p.month, p.date, st?.payment_due_day);
            return (
            <div key={p.key} className="flex flex-wrap items-end gap-2">
              <span className="w-8 pb-2.5 text-sm text-slate-500">{i + 1}.</span>
              <Field label={i === 0 ? "Date paid" : ""} className="w-44"><Input type="date" max={today} value={p.date} onChange={(e) => dateChanged(p, e.target.value)} /></Field>
              <Field label={i === 0 ? "Amount (R)" : ""} className="w-36"><Input type="number" min={0} step="0.01" value={p.amount} onChange={(e) => change(p.key, { amount: e.target.value })} /></Field>
              <Field label={i === 0 ? "Month paying for" : ""} className="w-80">
                <Select value={p.month} onChange={(e) => change(p.key, { month: e.target.value })}>
                  <option value="">Oldest unpaid month</option>
                  {choices.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </Select>
              </Field>
              <span className="w-56 pb-2.5 text-xs font-semibold">
                {late === true && <span className="text-red-700">Late – {penaltyPct}% penalty (due {formatDate(dueDateOf(p.month, st?.payment_due_day))})</span>}
                {late === false && <span className="text-brand-700">On time (due {formatDate(dueDateOf(p.month, st?.payment_due_day))})</span>}
              </span>
              <button type="button" className="mb-2.5 text-slate-400 hover:text-red-600" aria-label="Remove this payment"
                onClick={() => set({ payments: v.payments.length > 1 ? v.payments.filter((x) => x.key !== p.key) : [blankPayment()] })}><Trash2 className="h-4 w-4" /></button>
            </div>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <Button type="button" size="sm" variant="outline" onClick={() => set({ payments: [...v.payments, blankPayment(v.payments.at(-1)?.amount ?? "")] })}>
            <Plus className="h-4 w-4" /> Add payment
          </Button>
          {total > 0 && <span className="text-sm text-slate-600">{v.payments.filter((p) => num(p.amount) > 0).length} payments · total <strong>{formatRand(total)}</strong></span>}
        </div>
      </div>
    </div>
  );
}

export const hasPlan = (v: OpeningFeeValues) => (v.plan === "monthly" ? num(v.monthly) > 0 && Number(v.months) > 0 : num(v.total) > 0);
export const hasPaidBefore = (v: OpeningFeeValues) => num(v.registrationPaid) > 0 || v.payments.some((p) => num(p.amount) > 0);

export function openingFeesProblem(v: OpeningFeeValues): string | null {
  if (v.plan === "monthly" && (num(v.monthly) > 0) !== (Number(v.months) > 0)) return "Fill in both the monthly fee and the number of months (or leave both empty).";
  if (num(v.registrationPaid) < 0 || v.payments.some((p) => num(p.amount) < 0)) return "Amounts cannot be negative.";
  if (num(v.registrationPaid) > 0 && !v.registrationDate) return "Type the date the registration fee was paid.";
  const noDate = v.payments.findIndex((p) => num(p.amount) > 0 && !p.date);
  if (noDate >= 0) return `Payment ${noDate + 1}: type the date it was paid.`;
  return null;
}

export async function saveFeePlan(studentId: string, v: OpeningFeeValues) {
  const { error } = await supabase.from("student_fee_plans").upsert({
    student_id: studentId, plan: v.plan,
    total_amount: v.plan === "full" ? num(v.total) : 0,
    monthly_amount: v.plan === "monthly" ? num(v.monthly) : 0,
    months: v.plan === "monthly" ? Number(v.months) || null : null,
    first_month: `${v.firstMonth}-01`,
  } as never, { onConflict: "student_id" });
  return error ? friendlyError(error) : null;
}

/** Returns a message for the person: recorded, sent to Management, or what went wrong. */
export async function savePaidBefore(studentId: string, v: OpeningFeeValues, code: string): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await supabase.rpc("record_opening_payments" as never, {
    _student_id: studentId, _registration: num(v.registrationPaid), _registration_date: v.registrationDate || null,
    _tuition: v.payments.filter((p) => num(p.amount) > 0).map((p) => ({ date: p.date, amount: num(p.amount), for_month: p.month || null })), _key: code || null,
  } as never);
  if (error) return { ok: false, message: /record_opening_payments/.test(error.message) ? "Run database updates 088, 089, 090 and 091 in Supabase first, then enter the old payments on the learner's file." : friendlyError(error) };
  const status = (data as { status?: string } | null)?.status;
  const problem = approvalProblem(status);
  if (problem) return { ok: false, message: problem };
  return { ok: true, message: status === "recorded" ? "The payments made before the system were recorded." : `The payments made before the system were ${SENT_TO_MANAGEMENT.charAt(0).toLowerCase()}${SENT_TO_MANAGEMENT.slice(1)}` };
}

/** On the learner's file: enter payments made before the system. */
export function PaidBeforeForm({ studentId, months, onDone }: { studentId: string; months: { value: string; label: string }[]; onDone: (message: string) => void }) {
  const isManagement = useAuth().hasRole("super_admin");
  const queryClient = useQueryClient();
  const [v, setV] = useState<OpeningFeeValues>({ ...emptyOpeningFees(), payments: [blankPayment()] });
  const [code, setCode] = useState("");
  const [onSite, setOnSite] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<OpeningFeeValues>) => setV((x) => ({ ...x, ...p }));
  async function save() {
    setError("");
    if (!hasPaidBefore(v)) return setError("Enter the amount already paid.");
    const problem = openingFeesProblem(v);
    if (problem) return setError(problem);
    if (isManagement && !code) return setError("Type your management security code.");
    if (!isManagement && onSite && !code) return setError(ON_SITE_NEEDS_CODE);
    setSaving(true);
    const r = await savePaidBefore(studentId, v, code);
    setSaving(false);
    if (!r.ok) { setCode(""); return setError(r.message); }
    ["fee_schedule", "fee_accounts", "payments", "approvals"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    onDone(r.message);
  }
  return (
    <div className="space-y-4 border-b border-slate-100 bg-gold-50/40 p-5">
      <div className="text-sm font-semibold text-brand-900">Payments made before the system</div>
      <p className="text-xs text-slate-600">For a learner who was already with us: enter what they paid before CNS-IMS, one payment at a time with its date. No proof of payment is needed.</p>
      <PaidBeforeFields v={v} set={set} months={months} />
      <ManagerCodeChoice management={isManagement} onSite={onSite} onSiteChange={setOnSite} code={code} onCodeChange={setCode}
        sendLabel="It goes to Management to approve on their Approvals page. You can carry on working." />
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button variant="gold" loading={saving} onClick={save}>Save old payments</Button>
        <Button variant="outline" onClick={() => onDone("")}>Cancel</Button>
      </div>
    </div>
  );
}
