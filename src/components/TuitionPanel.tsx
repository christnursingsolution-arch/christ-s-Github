import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { classFees } from "@/lib/classFees";
import { supabase } from "@/lib/supabase";
import type { FeePlanType, FeeScheduleRow, InstalmentStatus, Payment, Student, StudentFeePlan } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError } from "@/lib/utils";
import { PaymentReturnNotice, PayOnlineButton } from "@/components/PayOnline";
import { PaidBeforeForm } from "@/components/OpeningFees";
import { approvalProblem } from "@/components/ApprovalDialog";
import { monthLabel, planMonths, withPeriods } from "@/lib/feeMonths";
import { DeletePaymentDialog, EditPayment } from "@/components/PaymentEditing";
import { useAuth } from "@/hooks/useAuth";

export const INSTALMENT_STATUS: Record<InstalmentStatus, { label: string; tone: BadgeTone }> = {
  paid: { label: "Paid", tone: "green" },
  open: { label: "Pay now", tone: "gold" },
  overdue: { label: "Late + penalty", tone: "red" },
  upcoming: { label: "Upcoming", tone: "slate" },
};

export function useFeePlan(studentId: string) {
  return useQuery({
    queryKey: ["fee_schedule", "plan", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("student_fee_plans").select("*").eq("student_id", studentId).maybeSingle();
      if (error) throw error;
      return data as StudentFeePlan | null;
    },
  });
}

export function useFeeSchedule(studentId: string, enabled = true) {
  return useQuery({
    queryKey: ["fee_schedule", "rows", studentId],
    enabled,
    queryFn: async () => {
      // With the date each month was paid (update 091); the older function otherwise.
      const detail = await supabase.rpc("student_fee_schedule_detail" as never, { _student_id: studentId } as never);
      if (!detail.error) return (detail.data ?? []) as FeeScheduleRow[];
      const { data, error } = await supabase.rpc("student_fee_schedule", { _student_id: studentId });
      if (error) throw error;
      return (data ?? []) as FeeScheduleRow[];
    },
  });
}

const thisMonth = () => new Date().toISOString().slice(0, 7);

function PlanForm({ student, plan, onDone }: { student: Student; plan: StudentFeePlan | null; onDone: () => void }) {
  const quals = useQualifications();
  const groups = useGroups();
  // The learner's class fees if the class has them, otherwise the course's.
  const qual = classFees(quals.data?.find((q) => q.id === student.qualification_id), groups.data?.find((g) => g.id === student.group_id));
  const queryClient = useQueryClient();
  const [type, setType] = useState<FeePlanType>(plan?.plan ?? (Number(qual?.monthly_fee) > 0 ? "monthly" : "full"));
  const [total, setTotal] = useState(String(plan?.total_amount ?? qual?.course_fee ?? ""));
  const [monthly, setMonthly] = useState(String(plan?.monthly_amount ?? qual?.monthly_fee ?? ""));
  const [months, setMonths] = useState(String(plan?.months ?? qual?.monthly_payments ?? ""));
  const [first, setFirst] = useState(plan?.first_month?.slice(0, 7) ?? thisMonth());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const payload = {
      student_id: student.id,
      plan: type,
      total_amount: Number(total || 0),
      monthly_amount: type === "monthly" ? Number(monthly || 0) : 0,
      months: type === "monthly" ? Number(months || 0) || null : null,
      first_month: `${first}-01`,
    };
    const { error } = await supabase.from("student_fee_plans").upsert(payload as never, { onConflict: "student_id" });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["fee_schedule"] });
    queryClient.invalidateQueries({ queryKey: ["fee_accounts"] });
    onDone();
  }

  return (
    <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2">
      <Field label="Payment plan" required className="sm:col-span-2">
        <Select value={type} onChange={(e) => setType(e.target.value as FeePlanType)}>
          <option value="monthly">Monthly payments</option>
          <option value="full">Full tuition fee</option>
        </Select>
      </Field>
      {type === "full" ? (
        <Field label="Full tuition fee (R)" required><Input type="number" min={0} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} required /></Field>
      ) : (
        <>
          <Field label="Monthly fee (R)" required><Input type="number" min={1} step="0.01" value={monthly} onChange={(e) => setMonthly(e.target.value)} required /></Field>
          <Field label="Number of months" required><Input type="number" min={1} max={60} value={months} onChange={(e) => setMonths(e.target.value)} required /></Field>
        </>
      )}
      <Field label="First payment month" required hint="The month in which the first payment window opens.">
        <Input type="month" value={first} onChange={(e) => setFirst(e.target.value)} required />
      </Field>
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>Save plan</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/** Tuition plan and month-by-month schedule. Admins can set up / change the plan. */
/** Payment reminders the daily job sent to this learner (only staff admins can read the log). */
function usePaymentReminders(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["payment_reminders", studentId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("email_log").select("id, email_type, to_email, subject, success, created_at")
        .eq("student_id", studentId).in("email_type", ["payment-reminder", "sms:payment-reminder"])
        .order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      return (data ?? []) as { id: string; email_type: string; to_email: string; subject: string; success: boolean; created_at: string }[];
    },
  });
}

/** Learner: pay tuition online with PayFast. */
function PayOnlineBox({ rows, outstanding }: { rows: FeeScheduleRow[]; outstanding: number }) {
  const dueNow = rows.filter((r) => r.status === "overdue" || r.status === "open").reduce((s, r) => s + Number(r.balance), 0);
  const nextUp = rows.find((r) => r.status === "upcoming" && Number(r.balance) > 0);
  const suggested = Math.round((dueNow > 0 ? dueNow : Number(nextUp?.balance ?? outstanding)) * 100) / 100;
  const [choice, setChoice] = useState<"due" | "all" | "other">("due");
  const [other, setOther] = useState("");
  const amount = choice === "due" ? suggested : choice === "all" ? outstanding : Number(other);
  const valid = amount >= 10 && amount <= outstanding;
  return (
    <div className="border-b border-slate-100 bg-gold-50/60 p-5">
      <div className="mb-3 font-semibold text-brand-900">Pay online</div>
      <div className="mb-3 flex flex-wrap gap-4 text-sm">
        <label className="flex flex-wrap items-center gap-x-2"><input type="radio" checked={choice === "due"} onChange={() => setChoice("due")} /> {dueNow > 0 ? "Amount due now" : "Next payment"}: <strong>{formatRand(suggested)}</strong></label>
        {outstanding > suggested && <label className="flex flex-wrap items-center gap-x-2"><input type="radio" checked={choice === "all"} onChange={() => setChoice("all")} /> Everything outstanding: <strong>{formatRand(outstanding)}</strong></label>}
        <label className="flex flex-wrap items-center gap-x-2"><input type="radio" checked={choice === "other"} onChange={() => setChoice("other")} /> Other amount:
          <Input type="number" min="10" step="0.01" className="h-9 w-32" value={other} onFocus={() => setChoice("other")} onChange={(e) => setOther(e.target.value)} placeholder="R" />
        </label>
      </div>
      {choice === "other" && other && !valid && <p className="mb-2 text-sm text-red-600">Choose an amount between R10 and {formatRand(outstanding)}.</p>}
      <PayOnlineButton target={{ kind: "tuition", amount }} label={valid ? `Pay ${formatRand(amount)} now` : "Pay now"} disabled={!valid} />
    </div>
  );
}

/** The learner's tuition payments (same cache as the Payments list, so both stay in step). */
function useTuitionPayments(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["payments", null, studentId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("*").eq("student_id", studentId).order("payment_date", { ascending: false });
      if (error) throw error;
      return data as Payment[];
    },
  });
}

/** Edit / delete buttons for each payment counted on a month of the schedule. */
function FixPayments({ payments, onEdit, onDelete }: { payments: Payment[]; onEdit: (p: Payment) => void; onDelete: (p: Payment) => void }) {
  if (!payments.length) return <span className="text-slate-300">—</span>;
  return (
    <div className="space-y-1">
      {payments.map((p) => (
        <div key={p.id} className="flex items-center gap-1 whitespace-nowrap text-xs">
          <span className="text-slate-600">{formatRand(p.amount)} · {formatDate(p.payment_date)}</span>
          <button type="button" onClick={() => onEdit(p)} className="rounded p-1 text-slate-400 hover:bg-brand-50 hover:text-brand-700" title="Edit this payment" aria-label="Edit this payment"><Pencil className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => onDelete(p)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Delete this payment" aria-label="Delete this payment"><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      ))}
    </div>
  );
}

type MonthChange = { month: string; fee: number | null; waive_penalty: boolean; reason: string | null };

/** Months changed by Management (update 106): a different fee and/or no late penalty. */
function useMonthChanges(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["fee_schedule", "month_changes", studentId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("tuition_month_changes" as never).select("month, fee, waive_penalty, reason").eq("student_id", studentId);
      if (error) return [] as MonthChange[]; // update 106 not run yet
      return (data ?? []) as MonthChange[];
    },
  });
}

/** Management: edit one month of the schedule – mark it paid, fix its payments, change its fee or remove its penalty. */
function MonthEditor({ studentId, row, month, period, planFee, change, payments, onEditPayment, onDeletePayment, onDone }: {
  studentId: string; row: FeeScheduleRow; planFee: number; month: string; period: string; change?: MonthChange; payments: Payment[];
  onEditPayment: (p: Payment) => void; onDeletePayment: (p: Payment) => void; onDone: (message: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [paidOn, setPaidOn] = useState(row.due_date < today ? row.due_date : today);
  // Suggested: the month's fee still unpaid (the penalty falls away when it was paid on time).
  const unpaidFee = Math.max(0, Math.round((Number(row.amount) - Number(row.paid)) * 100) / 100);
  const [paidAmount, setPaidAmount] = useState(unpaidFee > 0 ? String(unpaidFee) : "");
  const [fee, setFee] = useState(String(row.amount));
  const [waive, setWaive] = useState(Boolean(change?.waive_penalty));
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "paid" | "change">("");
  const amountNum = (v: string) => Math.round((Number(v.replace(",", ".")) || 0) * 100) / 100;

  async function markPaid() {
    setError("");
    if (amountNum(paidAmount) <= 0) return setError("Type the amount paid.");
    if (!paidOn) return setError("Type the date it was paid.");
    if (!code) return setError("Type your management security code.");
    setBusy("paid");
    const { data, error } = await supabase.rpc("record_opening_payments" as never, {
      _student_id: studentId, _registration: 0, _registration_date: null,
      _tuition: [{ date: paidOn, amount: amountNum(paidAmount), for_month: month }], _key: code,
    } as never);
    setBusy("");
    if (error) return setError(friendlyError(error));
    const problem = approvalProblem((data as { status?: string } | null)?.status);
    if (problem) { setCode(""); return setError(problem); }
    onDone(`${monthLabel(month)}: payment of ${formatRand(amountNum(paidAmount))} recorded.`);
  }

  async function saveChange() {
    setError("");
    if (fee.trim() === "" || amountNum(fee) < 0) return setError("Type the fee for this month (0 if nothing is owed).");
    if (!reason.trim()) return setError("Give a reason for the change.");
    if (!code) return setError("Type your management security code.");
    const newFee = amountNum(fee);
    // Only store a fee when it differs from the plan's normal fee (back to the normal fee = no change).
    const storeFee = newFee === planFee ? null : newFee;
    setBusy("change");
    const { data, error } = await supabase.rpc("set_tuition_month" as never, {
      _student_id: studentId, _month: month, _fee: storeFee, _waive: waive, _reason: reason.trim(), _key: code,
    } as never);
    setBusy("");
    if (error) return setError(/set_tuition_month/.test(error.message) ? "Run database update 106 in Supabase first." : friendlyError(error));
    const problem = approvalProblem((data as { status?: string } | null)?.status);
    if (problem) { setCode(""); return setError(problem); }
    onDone(`${monthLabel(month)} changed. The change is kept in the log.`);
  }

  return (
    <div className="space-y-4 rounded-xl border border-brand-200 bg-brand-50/50 p-4 text-sm">
      <div>
        <div className="font-semibold text-brand-900">Edit month {row.instalment} – {monthLabel(month)}</div>
        <div className="text-xs text-slate-500">Pay {period} · fee {formatRand(row.amount)}{Number(row.penalty) > 0 && ` + ${formatRand(row.penalty)} penalty`} · paid {formatRand(row.paid)} · balance {formatRand(row.balance)}</div>
      </div>

      <div>
        <div className="mb-1 font-medium text-slate-700">Payments for this month</div>
        {payments.length ? <FixPayments payments={payments} onEdit={onEditPayment} onDelete={onDeletePayment} />
          : <p className="text-xs text-slate-500">No payment is linked to this month yet.</p>}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-2 font-medium text-slate-700">Mark this month as paid</div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Date paid" className="w-44"><Input type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
          <Field label="Amount (R)" className="w-36"><Input type="number" min={0} step="0.01" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} /></Field>
          <Button size="sm" variant="gold" loading={busy === "paid"} onClick={markPaid}>Mark as paid</Button>
        </div>
        <p className="mt-1 text-xs text-slate-500">No proof of payment needed. Paid on or before {formatDate(row.due_date)} = on time; after that the late penalty stays.</p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-2 font-medium text-slate-700">Change this month</div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Fee for this month (R)" className="w-44" hint="0 = nothing to pay this month"><Input type="number" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
          <label className="flex items-center gap-2 pb-2.5">
            <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
            Remove the late penalty for this month
          </label>
        </div>
        <Field label="Reason for the change" className="mt-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Old learner – paid before the system" /></Field>
        <div className="mt-2"><Button size="sm" variant="outline" loading={busy === "change"} onClick={saveChange}>Save change</Button></div>
      </div>

      <Field label="Management security code" required className="max-w-xs"><Input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
      {error && <Alert>{error}</Alert>}
      <Button size="sm" variant="ghost" onClick={() => onDone("")}>Close</Button>
    </div>
  );
}

export function TuitionPanel({ student, editable }: { student: Student; editable: boolean }) {
  const plan = useFeePlan(student.id);
  const schedule = useFeeSchedule(student.id, Boolean(plan.data));
  const settings = useInstitutionSettings();
  const [editing, setEditing] = useState(false);
  const [oldPayments, setOldPayments] = useState(false);
  const [notice, setNotice] = useState("");
  const reminders = usePaymentReminders(student.id, editable && Boolean(plan.data));
  // Management can edit or delete a wrongly captured payment straight from the schedule.
  const queryClient = useQueryClient();
  const isManagement = useAuth().hasRole("super_admin");
  const canFix = editable && isManagement;
  const payments = useTuitionPayments(student.id, canFix && Boolean(plan.data));
  const [fixing, setFixing] = useState<Payment | null>(null);
  const [editMonth, setEditMonth] = useState<number | null>(null);
  const changes = useMonthChanges(student.id, canFix && Boolean(plan.data));
  const changeFor = (r: FeeScheduleRow) => {
    const m = planMonthList[r.instalment - 1]?.value.slice(0, 7);
    return (changes.data ?? []).find((c) => c.month.slice(0, 7) === m);
  };
  const openMonth = (k: number) => { setEditMonth(k); setFixing(null); setNotice(""); setTimeout(() => document.getElementById("tuition-fix")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); };
  const [toDelete, setToDelete] = useState<Payment | null>(null);
  const planMonthList = planMonths(plan.data?.first_month, plan.data?.plan === "monthly" ? plan.data?.months : 1);
  const monthChoices = withPeriods(planMonthList, settings.data?.payment_window_start_day, settings.data?.payment_due_day);
  const tuition = (payments.data ?? []).filter((p) => p.category === "tuition");
  const monthOf = (p: Payment) => (p.for_month ?? p.late_for_month)?.slice(0, 7) ?? "";
  const paymentsFor = (r: FeeScheduleRow) => {
    const m = planMonthList[r.instalment - 1]?.value.slice(0, 7);
    return m ? tuition.filter((p) => monthOf(p) === m) : [];
  };
  // Payments with no month (or a month outside the plan) are counted against the oldest unpaid month.
  const noMonth = tuition.filter((p) => !planMonthList.some((m) => m.value.slice(0, 7) === monthOf(p)));
  const refreshAll = () => ["payments", "fee_schedule", "fee_accounts", "approvals", "dashboard-stats"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  const startFix = (p: Payment) => { setFixing(p); setEditMonth(null); setNotice(""); setTimeout(() => document.getElementById("tuition-fix")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); };
  const rows = schedule.data ?? [];
  const outstanding = rows.reduce((s, r) => s + Number(r.balance), 0);
  // What must be paid now (late or payment window open) and what is still to come later in the course.
  const owingNow = rows.filter((r) => r.status === "overdue" || r.status === "open").reduce((s, r) => s + Number(r.balance), 0);
  const later = outstanding - owingNow;
  const overdue = rows.filter((r) => r.status === "overdue").reduce((s, r) => s + Number(r.balance), 0);
  const penalties = rows.reduce((s, r) => s + Number(r.penalty), 0);
  const next = rows.find((r) => r.status === "open" || r.status === "upcoming");
  const st = settings.data;
  const rule = st?.payment_window_start_day && st?.payment_due_day ? `Payments open on the ${st.payment_window_start_day}th and must be paid by the ${st.payment_due_day}th of the next month. Late payments get a ${Number(st.late_penalty_percent)}% penalty.` : "";

  return (
    <Card>
      {!editable && <div className="px-5 pt-4 empty:hidden"><PaymentReturnNotice /></div>}
      <CardHeader title="Tuition fees" description={plan.data?.plan === "monthly" ? rule : undefined}
        action={editable && plan.data && !editing && (
          <div className="flex flex-wrap gap-2">
            {!oldPayments && <Button size="sm" variant="outline" onClick={() => { setOldPayments(true); setNotice(""); }}>Payments before the system</Button>}
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Change plan / monthly fee</Button>
          </div>
        )} />
      {notice && <div className="px-5 pt-3"><Alert tone="green">{notice}</Alert></div>}
      {editable && oldPayments && <PaidBeforeForm studentId={student.id} months={planMonths(plan.data?.first_month, plan.data?.plan === "monthly" ? plan.data?.months : 1)} onDone={(m) => { setOldPayments(false); setNotice(m); }} />}
      {plan.isLoading ? <Spinner /> : editing ? (
        <PlanForm student={student} plan={plan.data ?? null} onDone={() => setEditing(false)} />
      ) : !plan.data ? (
        <EmptyState icon={<Wallet className="h-6 w-6" />} title="No payment plan yet"
          description={editable ? "Choose full tuition or monthly payments for this learner. Tuition payments only show in Financial Management once a plan is set up." : "The office has not set up your payment plan yet."}
          action={editable && <Button variant="gold" size="sm" onClick={() => setEditing(true)}>Set up payment plan</Button>} />
      ) : schedule.isLoading ? <Spinner /> : schedule.error ? <div className="p-4"><Alert>{friendlyError(schedule.error)}</Alert></div> : (
        <>
          <div className="grid gap-3 border-b border-slate-100 p-5 sm:grid-cols-3">
            <div className="rounded-xl bg-brand-50 p-3">
              <div className="text-xs text-slate-500">To pay now</div>
              <div className="text-lg font-bold text-brand-900">{formatRand(owingNow)}</div>
              <div className="text-xs text-slate-600">{later > 0 ? `${formatRand(later)} still to come in later months (not late)` : outstanding === 0 ? "Everything is paid" : ""}</div>
            </div>
            <div className={overdue > 0 ? "rounded-xl bg-red-50 p-3" : "rounded-xl bg-brand-50 p-3"}>
              <div className="text-xs text-slate-500">Overdue (incl. penalties)</div>
              <div className={overdue > 0 ? "text-lg font-bold text-red-700" : "text-lg font-bold text-brand-900"}>{formatRand(overdue)}</div>
              {penalties > 0 && <div className="text-xs text-red-600">Penalties charged: {formatRand(penalties)}</div>}
            </div>
            <div className="rounded-xl bg-gold-100 p-3">
              <div className="text-xs text-slate-500">Next payment</div>
              <div className="text-lg font-bold text-brand-900">{next ? formatRand(next.balance) : "—"}</div>
              {next && <div className="text-xs text-slate-600">{formatDate(next.window_opens)} – {formatDate(next.due_date)}</div>}
            </div>
          </div>
          {!editable && st?.payfast_enabled && outstanding > 0 && <PayOnlineBox rows={rows} outstanding={outstanding} />}
          <div id="tuition-fix" className="scroll-mt-4">
            {canFix && editMonth !== null && rows.find((r) => r.instalment === editMonth) && (() => {
              const r = rows.find((x) => x.instalment === editMonth)!;
              const m = planMonthList[r.instalment - 1]?.value ?? "";
              return (
                <div className="border-b border-slate-100 p-5">
                  <MonthEditor key={r.instalment} studentId={student.id} row={r} month={m} period={`${formatDate(r.window_opens)} – ${formatDate(r.due_date)}`}
                    planFee={Number(plan.data?.plan === "monthly" ? plan.data?.monthly_amount : plan.data?.total_amount) || 0}
                    change={changeFor(r)} payments={paymentsFor(r)} onEditPayment={startFix} onDeletePayment={setToDelete}
                    onDone={(msg) => { setEditMonth(null); if (msg) { setNotice(msg); refreshAll(); } }} />
                </div>
              );
            })()}
            {canFix && fixing && (
              <div className="border-b border-slate-100 p-5">
                <EditPayment payment={fixing} months={monthChoices} penaltyPct={Number(st?.late_penalty_percent ?? 33)} startDay={st?.payment_window_start_day} dueDay={st?.payment_due_day}
                  onDone={(m) => { setFixing(null); if (m) { setNotice(m); refreshAll(); } }} />
              </div>
            )}
          </div>
          {/* Phones: one card per month. */}
          <ul className="divide-y divide-slate-100 sm:hidden">
            {rows.map((r) => (
              <li key={r.instalment} className={cn("px-4 py-3 text-sm", r.status === "overdue" && "bg-red-50")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Month {r.instalment}</span>
                  {Number(r.amount) === 0 ? <Badge tone="slate">No fee</Badge> : r.status === "open" && Number(r.paid) > 0
                    ? <Badge tone="gold">Partly paid</Badge>
                    : <Badge tone={INSTALMENT_STATUS[r.status].tone}>{INSTALMENT_STATUS[r.status].label}</Badge>}
                </div>
                <div className="text-xs text-slate-500">Pay {formatDate(r.window_opens)} – {formatDate(r.due_date)}</div>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  <div><div className="text-xs text-slate-500">Fee</div>{formatRand(r.amount)}{Number(r.penalty) > 0 && <div className="text-xs font-medium text-red-700">+ {formatRand(r.penalty)} penalty</div>}</div>
                  <div><div className="text-xs text-slate-500">Paid</div>{formatRand(r.paid)}</div>
                  <div><div className="text-xs text-slate-500">Balance</div><span className={cn("font-semibold", r.status === "overdue" && "text-red-700")}>{formatRand(r.balance)}</span></div>
                </div>
                {r.paid_on && <div className="mt-1 text-xs">Paid on {formatDate(r.paid_on)} · {r.late ? <span className="font-semibold text-red-700">{lateText(r)}</span> : <span className="font-semibold text-brand-700">On time</span>}</div>}
                {canFix && changeFor(r) && <div className="mt-1 text-xs text-slate-500">{changeNote(changeFor(r)!)}</div>}
                {canFix && <Button size="sm" variant="outline" className="mt-2" onClick={() => openMonth(r.instalment)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Pay between</th><th className="whitespace-nowrap px-4 py-2 text-right">Fee</th>
                  <th className="whitespace-nowrap px-4 py-2 text-right">Penalty</th><th className="whitespace-nowrap px-4 py-2 text-right">Paid</th><th className="whitespace-nowrap px-4 py-2 text-right">Balance</th><th className="whitespace-nowrap px-4 py-2">Date paid</th><th className="px-4 py-2">Status</th>{canFix && <th className="px-4 py-2"><span className="sr-only">Edit</span></th>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.instalment} className={r.status === "overdue" ? "bg-red-50" : undefined}>
                    <td className="px-4 py-2 text-slate-500">{r.instalment}</td>
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(r.window_opens)} – {formatDate(r.due_date)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">{formatRand(r.amount)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">{Number(r.penalty) > 0 ? <span className="font-medium text-red-700">{formatRand(r.penalty)}</span> : <span className="text-slate-300">—</span>}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">{formatRand(r.paid)}</td>
                    <td className={cn("whitespace-nowrap px-4 py-2 text-right font-semibold", r.status === "overdue" ? "text-red-700" : r.status === "open" && Number(r.paid) > 0 ? "text-gold-700" : "")}>
                      {formatRand(r.balance)}
                      {r.status === "overdue" && Number(r.paid) > 0 && <div className="text-xs font-normal text-red-600">only {formatRand(r.paid)} paid</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">
                      {r.paid_on ? (
                        <>
                          <div>{formatDate(r.paid_on)}</div>
                          {r.late ? <div className="text-xs font-semibold text-red-700" title="The late fee is added when a month is not paid in full by its due date.">{lateText(r)}</div> : <div className="text-xs font-semibold text-brand-700">On time</div>}
                        </>
                      ) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">
                      {Number(r.amount) === 0 ? <Badge tone="slate">No fee</Badge> : r.status === "open" && Number(r.paid) > 0
                        ? <Badge tone="gold">Partly paid – rest due {formatDate(r.due_date)}</Badge>
                        : <Badge tone={INSTALMENT_STATUS[r.status].tone}>{INSTALMENT_STATUS[r.status].label}</Badge>}
                    </td>
                    {canFix && (
                      <td className="whitespace-nowrap px-4 py-2">
                        <Button size="sm" variant="outline" onClick={() => openMonth(r.instalment)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                        {changeFor(r) && <div className="mt-1 text-xs text-slate-500">{changeNote(changeFor(r)!)}</div>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canFix && noMonth.length > 0 && (
            <div className="border-t border-slate-100 px-5 py-3 text-sm">
              <div className="mb-1 font-medium text-slate-700">Tuition payments without a month</div>
              <p className="mb-2 text-xs text-slate-500">These are counted against the oldest unpaid month. Use the pencil to choose the right month, or the bin to delete a wrong payment.</p>
              <FixPayments payments={noMonth} onEdit={startFix} onDelete={setToDelete} />
            </div>
          )}
          {canFix && <DeletePaymentDialog payment={toDelete} onClose={() => setToDelete(null)} onDeleted={() => { if (fixing?.id === toDelete?.id) setFixing(null); setNotice("Payment deleted. The tuition schedule and the Payments list are updated."); refreshAll(); }} />}
          {editable && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{canFix && "Click Edit next to a month to mark it paid, fix or delete its payments, change its fee or remove its penalty. "}Record payments below with the category <strong>Tuition</strong>. Choose the month each payment is for; the date paid decides whether it was on time or late. A payment without a month goes to the oldest unpaid month.</p>}
          {editable && (reminders.data?.length ?? 0) > 0 && (
            <div className="border-t border-slate-100 px-5 py-3 text-sm">
              <div className="mb-1 font-medium text-slate-700">Payment reminders sent</div>
              <ul className="space-y-1 text-slate-600">
                {reminders.data!.map((r) => (
                  <li key={r.id} className="flex flex-wrap gap-x-2">
                    <span className="whitespace-nowrap text-slate-500">{formatDate(r.created_at)}</span>
                    <span>{r.email_type.startsWith("sms:") ? "SMS" : "Email"} to {r.to_email}: {r.subject}</span>
                    {!r.success && <Badge tone="red">Not delivered</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** Why a month got the late fee: paid after the due date, or paid on time but less than the full fee. */
function lateText(r: { late?: boolean; paid_on?: string | null; due_date: string; paid: number; amount: number }) {
  if (r.paid_on && r.paid_on <= r.due_date && Number(r.paid) < Number(r.amount)) return "Paid on time, but not in full";
  return "Late";
}

/** "Fee changed to R0,00 · penalty removed" for a month Management changed. */
function changeNote(c: { fee: number | null; waive_penalty: boolean }) {
  return [c.fee != null && `Fee changed to ${formatRand(c.fee)}`, c.waive_penalty && "Penalty removed"].filter(Boolean).join(" · ");
}
