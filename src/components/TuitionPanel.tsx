import { useState, type FormEvent } from "react";
import { AcademyBursaryBox } from "@/components/AcademyBursary";
import { useAcademyFunded } from "@/hooks/useAcademyFunded";
import { Course2PlanForm, Course2Summary, useCourse2 } from "@/components/Course2Fees";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { classFees } from "@/lib/classFees";
import { supabase } from "@/lib/supabase";
import type { FeePlanType, FeeScheduleRow, InstalmentStatus, Student, StudentFeePlan } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError } from "@/lib/utils";
import { PaymentReturnNotice, PayOnlineButton } from "@/components/PayOnline";
import { PaidBeforeForm } from "@/components/OpeningFees";
import { planMonths } from "@/lib/feeMonths";
import { useIsOnlineLearner } from "@/lib/portal";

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
    // Always the same as the payment records: fetched fresh, and again every 20 seconds (like the payments list).
    staleTime: 0,
    refetchInterval: 20_000,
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

function PlanForm({ student, plan, onDone, forCourse }: { student: Student; plan: StudentFeePlan | null; onDone: () => void;
  /** The plan is for the learner's course 2 (the academy pays course 1, update 150). */
  forCourse?: { qualification_id: string | null; name: string } }) {
  const quals = useQualifications();
  const groups = useGroups();
  // The learner's class fees if the class has them, otherwise the course's.
  const qual = forCourse ? quals.data?.find((q) => q.id === forCourse.qualification_id)
    : classFees(quals.data?.find((q) => q.id === student.qualification_id), groups.data?.find((g) => g.id === student.group_id));
  const queryClient = useQueryClient();
  // "academy": the academy funds this learner (academy bursary, update 144) – no money expected from them.
  const fundedQ = useAcademyFunded();
  const funded = !forCourse && Boolean(fundedQ.data?.ids.has(student.id));
  const [type, setType] = useState<FeePlanType | "academy">(funded ? "academy" : plan?.plan ?? (Number(qual?.monthly_fee) > 0 ? "monthly" : "full"));
  const [fundNote, setFundNote] = useState(fundedQ.data?.rows.find((x) => x.id === student.id)?.academy_funded_note ?? "");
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
    const refresh = () => ["fee_schedule", "fee_accounts", "academy-funded", "monthly-report", "expected-fees-month", "reminder-learners", "no-payment-plan", "today-stats"]
      .forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    // The academy funds the learner: mark the bursary (a payment plan, if any, stays for the record but is not counted).
    if (type === "academy" || funded) {
      const on = type === "academy";
      const { error: fe } = await supabase.from("students").update((on
        ? { academy_funded: true, academy_funded_note: fundNote.trim() || "Funded by the academy", academy_funded_since: new Date().toISOString().slice(0, 10) }
        : { academy_funded: false, academy_funded_note: null, academy_funded_since: null }) as never).eq("id", student.id);
      if (fe) { setSaving(false); return setError(friendlyError(fe) + (/academy_funded/.test(fe.message) ? " – run update 144 first." : "")); }
      if (on) { setSaving(false); refresh(); return onDone(); }
    }
    const payload = {
      student_id: student.id,
      plan: type as FeePlanType,
      total_amount: Number(total || 0),
      monthly_amount: type === "monthly" ? Number(monthly || 0) : 0,
      months: type === "monthly" ? Number(months || 0) || null : null,
      first_month: `${first}-01`,
      qualification_id: forCourse?.qualification_id ?? null, // update 150: which course this plan is for
    };
    let { error } = await supabase.from("student_fee_plans").upsert(payload as never, { onConflict: "student_id" });
    if (error && /qualification_id/.test(error.message)) {
      if (forCourse) { setSaving(false); return setError("Run database update 150 in Supabase first (a payment plan for course 2)."); }
      const { qualification_id: _q, ...older } = payload;
      ({ error } = await supabase.from("student_fee_plans").upsert(older as never, { onConflict: "student_id" }));
    }
    setSaving(false);
    if (error) return setError(friendlyError(error));
    refresh();
    onDone();
  }

  // Remove the plan: the learner then has no payment plan (payments already captured stay on their file).
  async function removePlan() {
    if (!confirm("Remove this payment plan? The learner will have no payment plan and owe nothing until you set up a new one. Payments already captured are kept.")) return;
    setSaving(true);
    setError("");
    const { error } = await supabase.from("student_fee_plans").delete().eq("student_id", student.id);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    ["fee_schedule", "fee_accounts", "no-payment-plan", "today-stats", "expected-fees-month"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    onDone();
  }

  return (
    <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2">
      <Field label="Payment plan" required className="sm:col-span-2">
        <Select value={type} onChange={(e) => setType(e.target.value as FeePlanType | "academy")}>
          <option value="monthly">Monthly payments</option>
          <option value="full">Full tuition fee</option>
          {!forCourse && <option value="academy">Funded by the academy (bursary – the academy pays)</option>}
        </Select>
      </Field>
      {forCourse && <p className="text-xs text-brand-800 sm:col-span-2">This plan is for <strong>course 2: {forCourse.name}</strong>. The academy pays course 1. Outstanding fees, late fees and the monthly payment reminders work as usual for this course.</p>}
      {type === "academy" ? (
        <div className="space-y-2 sm:col-span-2">
          <Alert tone="green">The academy pays this learner's studies. Their school fees are not counted in fees expected, outstanding, arrears or money received, and they get no payment reminders.</Alert>
          <Field label="Note (optional)"><Input value={fundNote} onChange={(e) => setFundNote(e.target.value)} placeholder="e.g. Full bursary from the academy 2026" /></Field>
        </div>
      ) : type === "full" ? (
        <Field label="Full tuition fee (R)" required><Input type="number" min={0} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} required /></Field>
      ) : (
        <>
          <Field label="Monthly fee (R)" required><Input type="number" min={1} step="0.01" value={monthly} onChange={(e) => setMonthly(e.target.value)} required /></Field>
          <Field label="Number of months" required><Input type="number" min={1} max={60} value={months} onChange={(e) => setMonths(e.target.value)} required /></Field>
        </>
      )}
      {type !== "academy" && (
        <Field label="First payment month" required hint="The month in which the first payment window opens.">
          <Input type="month" value={first} onChange={(e) => setFirst(e.target.value)} required />
        </Field>
      )}
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>Save plan</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        {plan && <Button type="button" variant="outline" className="ml-auto border-red-300 text-red-700 hover:bg-red-50" disabled={saving} onClick={removePlan}><Trash2 className="h-4 w-4" /> Remove plan</Button>}
      </div>
    </form>
  );
}

/** "For which course?" – course 1 (the main course) uses the full plan; course 2 its own plan (update 149). */
function PlanFor({ student, plan, onDone }: { student: Student; plan: StudentFeePlan | null; onDone: () => void }) {
  const quals = useQualifications();
  const { course, name } = useCourse2(student.id);
  const fundedQ = useAcademyFunded();
  // The academy pays course 1 (academy bursary): course 2's plan becomes the learner's real plan, with reminders.
  const course1Funded = Boolean(fundedQ.data?.rows.some((r) => r.id === student.id));
  const planIs2 = Boolean(plan?.qualification_id && plan.qualification_id !== student.qualification_id);
  const [which, setWhich] = useState<"1" | "2">(planIs2 || (course1Funded && course) ? "2" : "1");
  return (
    <div>
      <div className="px-5 pt-5">
        <Field label="For which course?" required>
          <Select value={which} onChange={(e) => setWhich(e.target.value as "1" | "2")}>
            <option value="1">Course 1: {quals.data?.find((q) => q.id === student.qualification_id)?.title ?? "main course"}</option>
            {course && <option value="2">Course 2: {name}</option>}
          </Select>
        </Field>
      </div>
      {which === "2" && course
        ? (course1Funded
          ? <PlanForm student={student} plan={planIs2 ? plan : null} onDone={onDone} forCourse={{ qualification_id: course.qualification_id, name }} />
          : <div className="p-5"><Course2PlanForm course={course} name={name} onDone={onDone} /></div>)
        : <PlanForm student={student} plan={planIs2 ? null : plan} onDone={onDone} />}
    </div>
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
        .eq("student_id", studentId).in("email_type", ["payment-reminder", "payment-reminder-manual", "fees-up-to-date", "sms:payment-reminder", "whatsapp:payment-reminder"])
        .order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      return (data ?? []) as { id: string; email_type: string; to_email: string; subject: string; success: boolean; created_at: string }[];
    },
  });
}

/** Learner: pay tuition online with PayFast. */
function PayOnlineBox({ rows, outstanding }: { rows: FeeScheduleRow[]; outstanding: number }) {
  // Full amount: everything late (with late fees) + this month's fees, or the next school fees.
  const late = rows.filter((r) => r.status === "overdue").reduce((s, r) => s + Number(r.balance), 0);
  const nextUp = rows.find((r) => (r.status === "open" || r.status === "upcoming") && Number(r.balance) > 0);
  const dueNow = late + Number(nextUp?.status === "open" ? nextUp.balance : 0);
  const suggested = Math.round(Math.min(outstanding, late + Number(nextUp?.balance ?? 0)) * 100) / 100;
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

type AllocRow = { payment_id: string; payment_date: string; payment_amount: number; reference: string | null; instalment: number | null; month_start: string | null; allocated: number; month_total: number | null; month_penalty: number | null; month_left: number | null };

/** Each school fees payment (e.g. R 2 849 on 17 Sep 2026) and how it was split over the months (update 140). */
function PaymentSplit({ studentId }: { studentId: string }) {
  const q = useQuery({
    queryKey: ["fee_schedule", "split", studentId],
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("student_payment_allocation" as never, { _student_id: studentId } as never);
      if (error) return null; // before update 140
      return (data ?? []) as unknown as AllocRow[];
    },
  });
  if (!q.data?.length) return null;
  const pays: { id: string; date: string; amount: number; reference: string | null; parts: AllocRow[] }[] = [];
  for (const r of q.data) {
    let p = pays.find((x) => x.id === r.payment_id);
    if (!p) { p = { id: r.payment_id, date: r.payment_date, amount: Number(r.payment_amount), reference: r.reference, parts: [] }; pays.push(p); }
    p.parts.push(r);
  }
  pays.sort((a, b) => b.date.localeCompare(a.date));
  const monthName = (d: string) => new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString("en-ZA", { month: "long", year: "numeric" });
  return (
    <div className="border-t border-slate-100 px-5 py-4">
      <div className="mb-2 text-sm font-semibold text-brand-900">Payments received and how each one was split over the months</div>
      <ul className="space-y-2">
        {pays.map((p) => (
          <li key={p.id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span><strong>{formatRand(p.amount)}</strong> paid on <strong>{formatDate(p.date)}</strong>{p.reference ? <span className="text-slate-500"> · ref {p.reference}</span> : null}</span>
              {p.parts.length > 1 && <span className="text-xs text-slate-500">split over {p.parts.filter((x) => x.instalment).length} month{p.parts.filter((x) => x.instalment).length === 1 ? "" : "s"}</span>}
            </div>
            <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
              {p.parts.map((x, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span>→ {x.instalment ? <><strong>{monthName(x.month_start!)}</strong> (month {x.instalment}){Number(x.month_penalty) > 0 ? <span className="text-red-700"> (incl. late fee {formatRand(Number(x.month_penalty))})</span> : null}</> : "Extra (credit for later)"}</span>
                  <span>
                    <strong className="text-slate-800">{formatRand(Number(x.allocated))}</strong>
                    {x.instalment ? (Number(x.month_left) > 0 ? <span className="text-gold-700"> · {formatRand(Number(x.month_left))} still owing on this month</span> : <span className="text-brand-700"> · month paid</span>) : null}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The month a learner pays for: the month in which the payment window opens (25 Jul – 7 Aug = July). */
const feeMonth = (windowOpens: string) => new Date(String(windowOpens).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric" });

export function TuitionPanel({ student, editable }: { student: Student; editable: boolean }) {
  const plan = useFeePlan(student.id);
  const academy = Boolean(useAcademyFunded().data?.ids.has(student.id));
  const c2 = useCourse2(student.id);
  const quals = useQualifications();
  const fundedAll = useAcademyFunded();
  const rawFunded = Boolean(fundedAll.data?.rows.some((r) => r.id === student.id));
  const planFor2 = Boolean(c2.course && plan.data?.qualification_id && plan.data.qualification_id !== student.qualification_id);
  const qcRemove = useQueryClient();
  // Remove the saved plan straight away (payments already captured stay on the file).
  async function removeSavedPlan() {
    if (!confirm("Remove this learner's saved payment plan (course 1)? They will have no payment plan and owe nothing until you set up a new one. Payments already captured are kept.")) return;
    const { error } = await supabase.from("student_fee_plans").delete().eq("student_id", student.id);
    if (error) return alert(friendlyError(error));
    ["fee_schedule", "fee_accounts", "no-payment-plan", "today-stats", "expected-fees-month"].forEach((k) => qcRemove.invalidateQueries({ queryKey: [k] }));
    setNotice("The payment plan was removed. Payments already captured are kept.");
  }
  const schedule = useFeeSchedule(student.id, Boolean(plan.data));
  const settings = useInstitutionSettings();
  const [editing, setEditing] = useState(false);
  const [oldPayments, setOldPayments] = useState(false);
  const [notice, setNotice] = useState("");
  const reminders = usePaymentReminders(student.id, editable && Boolean(plan.data));
  // Academy bursary: every month is covered by the academy – nothing owed, no penalties (update 147 does the same in the database).
  const rows = (schedule.data ?? []).map((r) => academy ? { ...r, penalty: 0, total_due: r.amount, paid: r.amount, balance: 0, status: "paid" as const } : r);
  const outstanding = rows.reduce((s, r) => s + Number(r.balance), 0);
  const overdue = rows.filter((r) => r.status === "overdue").reduce((s, r) => s + Number(r.balance), 0);
  const penalties = rows.reduce((s, r) => s + Number(r.penalty), 0);
  const next = rows.find((r) => (r.status === "open" || r.status === "upcoming") && Number(r.balance) > 0);
  // To pay now = everything outstanding (late, with late fees) + this month's fees (or the next school fees).
  const toPay = Math.round((overdue + Number(next?.balance ?? 0)) * 100) / 100;
  const st = settings.data;
  const rule = st?.payment_window_start_day && st?.payment_due_day ? `Payments open on the ${st.payment_window_start_day}th and must be paid by the ${st.payment_due_day}th of the next month. If less than ${Number(st.late_fee_free_percent ?? 50)}% of a month is paid by then, a ${Number(st.late_penalty_percent)}% late fee is added.` : "";

  return (
    <Card>
      {!editable && <div className="px-5 pt-4 empty:hidden"><PaymentReturnNotice /></div>}
      <CardHeader title="Tuition fees" description={plan.data?.plan === "monthly" ? rule : undefined}
        action={editable && plan.data && !editing && (
          <div className="flex flex-wrap gap-2">
            {!oldPayments && <Button size="sm" variant="outline" onClick={() => { setOldPayments(true); setNotice(""); }}>Payments before the system</Button>}
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Change plan / monthly fee / academy bursary</Button>
            <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={removeSavedPlan}><Trash2 className="h-3.5 w-3.5" /> Remove plan</Button>
          </div>
        )} />
      {notice && <div className="px-5 pt-3"><Alert tone="green">{notice}</Alert></div>}
      {editable && <AcademyBursaryBox studentId={student.id} courseName={c2.course ? quals.data?.find((q) => q.id === student.qualification_id)?.title : undefined} />}
      {planFor2 && !editing && <div className="px-5 pt-3"><Alert tone="gold">This payment plan is for <strong>course 2: {c2.name}</strong> – the learner pays it monthly and gets the payment reminders.{rawFunded ? " The academy pays course 1." : ""}</Alert></div>}
      {editable && oldPayments && <PaidBeforeForm studentId={student.id} months={planMonths(plan.data?.first_month, plan.data?.plan === "monthly" ? plan.data?.months : 1)} onDone={(m) => { setOldPayments(false); setNotice(m); }} />}
      {plan.isLoading ? <Spinner /> : editing ? (
        <PlanFor student={student} plan={plan.data ?? null} onDone={() => setEditing(false)} />
      ) : !plan.data ? (
        academy ? (
          <div className="p-5 text-sm">
            <p className="text-slate-600">No payment plan needed{c2.course ? " for course 1" : ""} – the academy pays{c2.course ? ` course 1: ${quals.data?.find((q) => q.id === student.qualification_id)?.title ?? ""}` : " for this learner"}.</p>
            {editable && <Button className="mt-2" size="sm" variant="outline" onClick={() => setEditing(true)}>{c2.course ? `Set up the monthly payment plan for course 2: ${c2.name}` : "Change: the learner pays (set up payment plan)"}</Button>}
          </div>
        ) :
        <EmptyState icon={<Wallet className="h-6 w-6" />} title="No payment plan yet"
          description={editable ? "Choose full tuition, monthly payments or funded by the academy for this learner. Tuition payments only show in Financial Management once a plan is set up." : "The office has not set up your payment plan yet."}
          action={editable && <Button variant="gold" size="sm" onClick={() => setEditing(true)}>Set up payment plan</Button>} />
      ) : schedule.isLoading ? <Spinner /> : schedule.error ? <div className="p-4"><Alert>{friendlyError(schedule.error)}</Alert></div> : (
        <>
          <div className="grid gap-3 border-b border-slate-100 p-5 sm:grid-cols-3">
            <div className="rounded-xl bg-brand-50 p-3">
              <div className="text-xs text-slate-500">To pay now</div>
              <div className="text-lg font-bold text-brand-900">{academy ? "Nothing to pay" : toPay > 0 ? formatRand(toPay) : "Fully paid"}</div>
              <div className="text-xs text-slate-600">
                {academy ? "Funded by the academy (bursary)" : toPay === 0 ? "All school fees are paid"
                  : overdue > 0 ? `Outstanding ${formatRand(overdue)} (late, incl. late fees)${next ? ` + ${next.status === "open" ? "this month" : "next school fees"} ${formatRand(next.balance)}` : ""}`
                  : next?.status === "open" ? `This month's school fees · pay by ${formatDate(next.due_date)}`
                  : next ? `Next school fees · pay ${formatDate(next.window_opens)} – ${formatDate(next.due_date)}` : ""}
              </div>
            </div>
            <div className={overdue > 0 ? "rounded-xl bg-red-50 p-3" : "rounded-xl bg-brand-50 p-3"}>
              <div className="text-xs text-slate-500">Overdue (incl. penalties)</div>
              <div className={overdue > 0 ? "text-lg font-bold text-red-700" : "text-lg font-bold text-brand-900"}>{formatRand(overdue)}</div>
              {penalties > 0 && <div className="text-xs text-red-600">Penalties charged: {formatRand(penalties)}</div>}
            </div>
            <div className="rounded-xl bg-gold-100 p-3">
              <div className="text-xs text-slate-500">Next payment</div>
              <div className="text-lg font-bold text-brand-900">{toPay > 0 ? formatRand(toPay) : "—"}</div>
              {next && <div className="text-xs text-slate-600">{overdue > 0 ? `Incl. outstanding ${formatRand(overdue)} · ` : ""}{formatDate(next.window_opens)} – {formatDate(next.due_date)}</div>}
            </div>
          </div>
          {!editable && st?.payfast_enabled && outstanding > 0 && <PayOnlineBox rows={rows} outstanding={outstanding} />}
          {/* Phones: one card per month. */}
          <ul className="divide-y divide-slate-100 sm:hidden">
            {rows.map((r) => (
              <li key={r.instalment} className={cn("px-4 py-3 text-sm", r.status === "overdue" && "bg-red-50")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">{feeMonth(r.window_opens)} <span className="text-xs font-normal text-slate-500">(month {r.instalment})</span></span>
                  {r.status === "open" && Number(r.paid) > 0
                    ? <Badge tone="gold">Partly paid</Badge>
                    : academy ? <Badge tone="green">Paid by the academy</Badge> : <Badge tone={INSTALMENT_STATUS[r.status].tone}>{INSTALMENT_STATUS[r.status].label}</Badge>}
                </div>
                <div className="text-xs text-slate-500">Pay {formatDate(r.window_opens)} – {formatDate(r.due_date)}</div>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  <div><div className="text-xs text-slate-500">Fee</div>{formatRand(r.amount)}{Number(r.penalty) > 0 && <div className="text-xs font-medium text-red-700">+ {formatRand(r.penalty)} penalty</div>}</div>
                  <div><div className="text-xs text-slate-500">Paid</div>{formatRand(r.paid)}</div>
                  <div><div className="text-xs text-slate-500">Balance</div><span className={cn("font-semibold", r.status === "overdue" && "text-red-700")}>{formatRand(r.balance)}</span></div>
                </div>
                {r.paid_on && <div className="mt-1 text-xs">Paid on {formatDate(r.paid_on)} · {r.late ? <span className="font-semibold text-red-700">{lateText(r)}</span> : <span className="font-semibold text-brand-700">On time</span>}</div>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-2">Paying for</th><th className="px-4 py-2">Pay between</th><th className="whitespace-nowrap px-4 py-2 text-right">Fee</th>
                  <th className="whitespace-nowrap px-4 py-2 text-right">Penalty</th><th className="whitespace-nowrap px-4 py-2 text-right">Paid</th><th className="whitespace-nowrap px-4 py-2 text-right">Balance</th><th className="whitespace-nowrap px-4 py-2">Date paid</th><th className="px-4 py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.instalment} className={r.status === "overdue" ? "bg-red-50" : undefined}>
                    <td className="whitespace-nowrap px-4 py-2"><span className="font-semibold text-slate-800">{feeMonth(r.window_opens)}</span><div className="text-xs text-slate-500">month {r.instalment}</div></td>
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
                      {r.status === "open" && Number(r.paid) > 0
                        ? <Badge tone="gold">Partly paid – rest due {formatDate(r.due_date)}</Badge>
                        : academy ? <Badge tone="green">Paid by the academy</Badge> : <Badge tone={INSTALMENT_STATUS[r.status].tone}>{INSTALMENT_STATUS[r.status].label}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaymentSplit studentId={student.id} />
          {editable && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Record payments below with the category <strong>Tuition</strong>. Choose the month each payment is for; the date paid decides whether it was on time or late. A payment without a month goes to the oldest unpaid month.</p>}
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
      {c2.course && !editing && !planFor2 && <Course2Summary course={c2.course} name={c2.name} editable={editable} />}
    </Card>
  );
}

/** Why a month got the late fee: paid after the due date, or paid on time but less than the full fee. */
function lateText(r: { late?: boolean; paid_on?: string | null; due_date: string; paid: number; amount: number }) {
  if (r.paid_on && r.paid_on <= r.due_date && Number(r.paid) < Number(r.amount)) return "Paid on time, but not in full";
  return "Late";
}

/**
 * Learner portal: only the next payment (or what is late) – no month-by-month list,
 * no totals. Learners who want a statement ask the office.
 */
export function NextPaymentCard({ student }: { student: Student }) {
  const plan = useFeePlan(student.id);
  const schedule = useFeeSchedule(student.id, Boolean(plan.data));
  const st = useInstitutionSettings().data;
  const rows = schedule.data ?? [];
  const late = rows.filter((r) => r.status === "overdue" && Number(r.balance) > 0);
  const lateAmount = late.reduce((s, r) => s + Number(r.balance), 0);
  const open = rows.find((r) => r.status === "open" && Number(r.balance) > 0);
  const upcoming = rows.find((r) => r.status === "upcoming" && Number(r.balance) > 0);
  const next = open ?? upcoming;
  // Late fees plus this month; when nothing is due yet, the next school fees can be paid in advance.
  // Pay now = everything outstanding (late, with late fees) + this month's fees, or the next school fees.
  const payNow = Math.round((lateAmount + Number(next?.balance ?? 0)) * 100) / 100;
  const pct = Number(st?.late_penalty_percent ?? 0);
  // PayFast: online learners always; other learners only when a payment is late (else EFT / bank deposit).
  const online = useIsOnlineLearner();
  const canPayfast = Boolean(st?.payfast_enabled) && (online === true || lateAmount > 0);

  return (
    <Card>
      <div className="px-5 pt-4 empty:hidden"><PaymentReturnNotice /></div>
      <CardHeader title="My next payment" />
      {plan.isLoading || (plan.data && schedule.isLoading) ? <Spinner /> : !plan.data ? (
        <p className="px-5 pb-5 text-sm text-slate-600">The office has not set up your payment plan yet.</p>
      ) : schedule.error ? <div className="p-4"><Alert>{friendlyError(schedule.error)}</Alert></div> : (
        <div className="space-y-3 p-5 pt-0">
          {lateAmount > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4">
              <div className="text-xs font-bold uppercase tracking-wide text-red-700">Late payment</div>
              <div className="text-2xl font-bold text-red-700">{formatRand(lateAmount)}</div>
              <div className="text-sm text-red-800">Was due by {formatDate(late[0].due_date)}{late.length > 1 ? ` (${late.length} months not paid in full)` : ""}. Late penalties are included. Please pay as soon as possible.</div>
            </div>
          )}
          {next ? (
            <div className={cn("rounded-xl p-4", open ? "bg-gold-100" : "bg-brand-50")}>
              <div className="text-xs font-bold uppercase tracking-wide text-slate-600">{open ? "Payment due now" : "Next payment"}</div>
              <div className="text-2xl font-bold text-brand-900">{formatRand(payNow)}</div>
              {lateAmount > 0 && <div className="text-sm font-medium text-slate-700">Outstanding {formatRand(lateAmount)} + {open ? "this month" : "next school fees"} {formatRand(next.balance)}</div>}
              <div className="text-sm text-slate-700">{open ? <>Pay by <strong>{formatDate(next.due_date)}</strong>.</> : <>Pay between <strong>{formatDate(next.window_opens)}</strong> and <strong>{formatDate(next.due_date)}</strong>.</>}
                {pct > 0 && plan.data.plan === "monthly" ? ` A ${pct}% late fee is added if it is not paid in full by then.` : ""}</div>
            </div>
          ) : lateAmount === 0 && (
            <div className="rounded-xl bg-brand-50 p-4 text-sm font-semibold text-brand-800">✔ You are up to date. Thank you!</div>
          )}
          {canPayfast && payNow >= 10 && (
            <>
              <PayOnlineButton target={{ kind: "tuition", amount: payNow }} label={`Pay ${formatRand(payNow)} online now`} />
              <p className="text-xs text-slate-500">Or pay by EFT / bank deposit with the banking details below.</p>
            </>
          )}
          {!canPayfast && payNow > 0 && <p className="text-sm text-slate-600">Pay by EFT or bank deposit with the banking details below, then send the proof of payment to the office.</p>}
        </div>
      )}
    </Card>
  );
}
