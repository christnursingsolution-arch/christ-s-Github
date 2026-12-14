import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { approvalProblem, ManagerCodeChoice, ON_SITE_NEEDS_CODE, SENT_TO_MANAGEMENT } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { FeePlanType, Qualification } from "@/lib/types";
import { formatRand, friendlyError } from "@/lib/utils";

/** Fees for a learner who was already with us before CNS-IMS. */
export type OpeningFeeValues = {
  plan: FeePlanType;
  monthly: string;
  months: string;
  total: string;
  firstMonth: string;
  registrationPaid: string;
  tuitionPaid: string;
  paidBy: string;
};

export const emptyOpeningFees = (q?: Qualification | null): OpeningFeeValues => ({
  plan: Number(q?.monthly_fee) > 0 ? "monthly" : "full",
  monthly: q?.monthly_fee ? String(q.monthly_fee) : "",
  months: q?.monthly_payments ? String(q.monthly_payments) : "",
  total: q?.course_fee ? String(q.course_fee) : "",
  firstMonth: new Date().toISOString().slice(0, 7),
  registrationPaid: "",
  tuitionPaid: "",
  paidBy: new Date().toISOString().slice(0, 10),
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

/** What the learner already paid before the system. */
export function PaidBeforeFields({ v, set }: { v: OpeningFeeValues; set: (p: Partial<OpeningFeeValues>) => void }) {
  return (
    <>
      <Field label="Registration fee already paid (R)" hint="Leave empty if none."><Input type="number" min={0} step="0.01" value={v.registrationPaid} onChange={(e) => set({ registrationPaid: e.target.value })} /></Field>
      <Field label="Tuition already paid so far (R)" hint="The total of all their tuition payments. It is applied to the oldest months first."><Input type="number" min={0} step="0.01" value={v.tuitionPaid} onChange={(e) => set({ tuitionPaid: e.target.value })} /></Field>
      <Field label="Paid up to (date)" hint="The date of their last payment."><Input type="date" max={new Date().toISOString().slice(0, 10)} value={v.paidBy} onChange={(e) => set({ paidBy: e.target.value })} /></Field>
    </>
  );
}

export const hasPlan = (v: OpeningFeeValues) => (v.plan === "monthly" ? num(v.monthly) > 0 && Number(v.months) > 0 : num(v.total) > 0);
export const hasPaidBefore = (v: OpeningFeeValues) => num(v.registrationPaid) > 0 || num(v.tuitionPaid) > 0;

export function openingFeesProblem(v: OpeningFeeValues): string | null {
  if (v.plan === "monthly" && (num(v.monthly) > 0) !== (Number(v.months) > 0)) return "Fill in both the monthly fee and the number of months (or leave both empty).";
  if (num(v.registrationPaid) < 0 || num(v.tuitionPaid) < 0) return "Amounts cannot be negative.";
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
    _student_id: studentId, _registration: num(v.registrationPaid), _tuition: num(v.tuitionPaid), _paid_by: v.paidBy || null, _key: code || null,
  } as never);
  if (error) return { ok: false, message: /record_opening_payments/.test(error.message) ? "Run database update 088 in Supabase first, then enter the old payments on the learner's file." : friendlyError(error) };
  const status = (data as { status?: string } | null)?.status;
  const problem = approvalProblem(status);
  if (problem) return { ok: false, message: problem };
  return { ok: true, message: status === "recorded" ? "The payments made before the system were recorded." : `The payments made before the system were ${SENT_TO_MANAGEMENT.charAt(0).toLowerCase()}${SENT_TO_MANAGEMENT.slice(1)}` };
}

/** On the learner's file: enter payments made before the system. */
export function PaidBeforeForm({ studentId, onDone }: { studentId: string; onDone: (message: string) => void }) {
  const isManagement = useAuth().hasRole("super_admin");
  const queryClient = useQueryClient();
  const [v, setV] = useState<OpeningFeeValues>(emptyOpeningFees());
  const [code, setCode] = useState("");
  const [onSite, setOnSite] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<OpeningFeeValues>) => setV((x) => ({ ...x, ...p }));
  async function save() {
    setError("");
    if (!hasPaidBefore(v)) return setError("Enter the amount already paid.");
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
      <p className="text-xs text-slate-600">For a learner who was already with us: enter what they paid before CNS-IMS. No proof of payment is needed.</p>
      <div className="grid gap-4 sm:grid-cols-3"><PaidBeforeFields v={v} set={set} /></div>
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
