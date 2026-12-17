import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { classFees } from "@/lib/classFees";
import { supabase } from "@/lib/supabase";
import type { FeePlanType, FeeScheduleRow, InstalmentStatus, Student, StudentFeePlan } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError } from "@/lib/utils";
import { PaymentReturnNotice, PayOnlineButton } from "@/components/PayOnline";
import { PaidBeforeForm } from "@/components/OpeningFees";
import { planMonths } from "@/lib/feeMonths";
import { useAuth } from "@/hooks/useAuth";
import { askPaymentAction } from "@/components/PaymentsPanel";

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

/** Tuition payments per month (for the buttons on the fee table). */
function useTuitionPayments(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["payments", "tuition-by-month", studentId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("id, amount, payment_date, for_month, late_for_month")
        .eq("student_id", studentId).eq("category", "tuition").order("payment_date");
      if (error) throw error;
      return (data ?? []) as { id: string; amount: number; payment_date: string; for_month: string | null; late_for_month: string | null }[];
    },
  });
}

/** Add / edit / delete buttons for one month of the fee table. They open the Payments card below. */
function MonthActions({ studentId, month, balance, payments, management, onFee }: {
  studentId: string; month: string | undefined; balance: number;
  payments: { id: string; amount: number; payment_date: string }[]; management: boolean; onFee?: () => void;
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap gap-1">
        <button type="button" title="Add a payment for this month" onClick={() => askPaymentAction({ studentId, action: "add", month, amount: balance })}
          className="inline-flex items-center gap-1 rounded-md border border-brand-200 bg-white px-2 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-50">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
        {management && payments.length > 0 && (
          <button type="button" title="Remove a payment from this month"
            onClick={() => askPaymentAction({ studentId, action: "delete", paymentId: payments[payments.length - 1].id })}
            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        )}
        {onFee && (
          <button type="button" onClick={onFee} title="Change the monthly fee"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Pencil className="h-3.5 w-3.5" /> Fee
          </button>
        )}
      </div>
      {payments.map((p) => (
        <div key={p.id} className="flex items-center gap-1 text-xs text-slate-600">
          <span className="whitespace-nowrap">{formatRand(p.amount)} · {formatDate(p.payment_date)}</span>
          {management && <>
            <button type="button" title="Edit this payment" onClick={() => askPaymentAction({ studentId, action: "edit", paymentId: p.id })}
              className="rounded p-1 text-slate-500 hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-3.5 w-3.5" /></button>
            <button type="button" title="Delete this payment" onClick={() => askPaymentAction({ studentId, action: "delete", paymentId: p.id })}
              className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
          </>}
        </div>
      ))}
    </div>
  );
}

export function TuitionPanel({ student, editable }: { student: Student; editable: boolean }) {
  const plan = useFeePlan(student.id);
  const schedule = useFeeSchedule(student.id, Boolean(plan.data));
  const management = useAuth().hasRole("super_admin");
  const tuitionPays = useTuitionPayments(student.id, editable && Boolean(plan.data));
  const monthValues = planMonths(plan.data?.first_month, plan.data?.plan === "monthly" ? plan.data?.months : 1).map((m) => m.value);
  // Which payments belong to which month: a chosen month first; a payment without a month
  // goes to the oldest month that still owes (as the fee schedule does).
  const paysByMonth = (() => {
    const byMonth = new Map<number, { id: string; amount: number; payment_date: string }[]>();
    const sched = schedule.data ?? [];
    const left = new Map(sched.map((r) => [r.instalment, Number(r.amount) + Number(r.penalty)]));
    const loose: { id: string; amount: number; payment_date: string }[] = [];
    for (const p of tuitionPays.data ?? []) {
      const m = (p.for_month ?? p.late_for_month)?.slice(0, 10);
      const k = m ? monthValues.indexOf(m) + 1 : 0;
      if (k > 0) {
        byMonth.set(k, [...(byMonth.get(k) ?? []), p]);
        left.set(k, (left.get(k) ?? 0) - Number(p.amount));
      } else loose.push(p);
    }
    for (const p of loose) {
      const k = sched.find((r) => (left.get(r.instalment) ?? 0) > 0.005)?.instalment ?? sched[sched.length - 1]?.instalment;
      if (!k) continue;
      byMonth.set(k, [...(byMonth.get(k) ?? []), p]);
      let rest = Number(p.amount);
      for (const r of sched) {
        if (rest <= 0) break;
        const owe = left.get(r.instalment) ?? 0;
        if (owe <= 0) continue;
        const take = Math.min(owe, rest);
        left.set(r.instalment, owe - take);
        rest -= take;
      }
    }
    return byMonth;
  })();
  const paysFor = (instalment: number) => paysByMonth.get(instalment) ?? [];
  const cardRef = useRef<HTMLDivElement>(null);
  const openFee = () => { setEditing(true); setTimeout(() => cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const settings = useInstitutionSettings();
  const [editing, setEditing] = useState(false);
  const [oldPayments, setOldPayments] = useState(false);
  const [notice, setNotice] = useState("");
  const reminders = usePaymentReminders(student.id, editable && Boolean(plan.data));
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
    <div ref={cardRef} className="scroll-mt-4">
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
          {/* Phones: one card per month. */}
          <ul className="divide-y divide-slate-100 sm:hidden">
            {rows.map((r) => (
              <li key={r.instalment} className={cn("px-4 py-3 text-sm", r.status === "overdue" && "bg-red-50")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Month {r.instalment}</span>
                  {r.status === "open" && Number(r.paid) > 0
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
                {editable && <div className="mt-2"><MonthActions studentId={student.id} month={monthValues[r.instalment - 1]} balance={Number(r.balance)} payments={paysFor(r.instalment)} management={management} onFee={openFee} /></div>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Pay between</th><th className="whitespace-nowrap px-4 py-2 text-right">Fee</th>
                  <th className="whitespace-nowrap px-4 py-2 text-right">Penalty</th><th className="whitespace-nowrap px-4 py-2 text-right">Paid</th><th className="whitespace-nowrap px-4 py-2 text-right">Balance</th><th className="whitespace-nowrap px-4 py-2">Date paid</th><th className="px-4 py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.instalment} className={r.status === "overdue" ? "bg-red-50" : undefined}>
                    <td className="px-4 py-2 text-slate-500">{r.instalment}</td>
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(r.window_opens)} – {formatDate(r.due_date)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {formatRand(r.amount)}
                      {editable && <button type="button" onClick={openFee} title="Change the monthly fee" className="ml-1 rounded p-0.5 align-middle text-slate-400 hover:bg-brand-50 hover:text-brand-700"><Pencil className="inline h-3.5 w-3.5" /></button>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">{Number(r.penalty) > 0 ? <span className="font-medium text-red-700">{formatRand(r.penalty)}</span> : <span className="text-slate-300">—</span>}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right align-top">
                      {formatRand(r.paid)}
                      {editable && <div className="mt-1 flex justify-end"><MonthActions studentId={student.id} month={monthValues[r.instalment - 1]} balance={Number(r.balance)} payments={paysFor(r.instalment)} management={management} /></div>}
                    </td>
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
                      {r.status === "open" && Number(r.paid) > 0
                        ? <Badge tone="gold">Partly paid – rest due {formatDate(r.due_date)}</Badge>
                        : <Badge tone={INSTALMENT_STATUS[r.status].tone}>{INSTALMENT_STATUS[r.status].label}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editable && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Press <strong>Add payment</strong> on a month (or record payments below with the category <strong>Tuition</strong>). Editing or deleting a payment here or below changes both places. Choose the month each payment is for; the date paid decides whether it was on time or late. A payment without a month goes to the oldest unpaid month.</p>}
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
    </div>
  );
}

/** Why a month got the late fee: paid after the due date, or paid on time but less than the full fee. */
function lateText(r: { late?: boolean; paid_on?: string | null; due_date: string; paid: number; amount: number }) {
  if (r.paid_on && r.paid_on <= r.due_date && Number(r.paid) < Number(r.amount)) return "Paid on time, but not in full";
  return "Late";
}
