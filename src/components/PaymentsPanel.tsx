import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner } from "@/components/ui";
import { ApprovalDialog, approvalProblem, ManagerCodeChoice, ON_SITE_NEEDS_CODE } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { useStudentCourses } from "@/components/CoursesPanel";
import { dueDateOf, monthForDate, monthLabel, paidLate, periodOf, planMonths, withPeriods } from "@/lib/feeMonths";
import { useFeeSchedule } from "@/components/TuitionPanel";
import type { StudentFeePlan } from "@/lib/types";
import type { Payment, PaymentCategory, PaymentMethod, PaymentRequest } from "@/lib/types";
import { formatDate, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

interface Props {
  /** Payments made against an application (before enrolment). */
  applicationId?: string;
  /** Payments on a learner's account. */
  studentId?: string;
  /** Registration fee owed, if known. */
  registrationFeeDue?: number;
  defaultReference?: string;
  editable: boolean;
}

export function paymentsKey(p: { applicationId?: string; studentId?: string }) {
  return ["payments", p.applicationId ?? null, p.studentId ?? null];
}

export function usePayments({ applicationId, studentId }: { applicationId?: string; studentId?: string }) {
  return useQuery({
    queryKey: paymentsKey({ applicationId, studentId }),
    enabled: Boolean(applicationId || studentId),
    refetchInterval: 20_000, // shows a payment as soon as Management accepts it
    queryFn: async () => {
      let q = supabase.from("payments").select("*").order("payment_date", { ascending: false });
      q = applicationId ? q.eq("application_id", applicationId) : q.eq("student_id", studentId!);
      const { data, error } = await q;
      if (error) throw error;
      return data as Payment[];
    },
  });
}

export const POP_BUCKET = "payment-proofs";
const MAX_POP_MB = 10;

export async function openPop(path: string) {
  const { data, error } = await supabase.storage.from(POP_BUCKET).createSignedUrl(path, 120);
  if (error) return alert(friendlyError(error));
  window.open(data.signedUrl, "_blank", "noopener");
}

/** Payments sent by an administrator that are waiting for management. */
export function usePaymentRequests({ applicationId, studentId }: { applicationId?: string; studentId?: string }) {
  return useQuery({
    queryKey: ["payments", "requests", applicationId ?? null, studentId ?? null],
    enabled: Boolean(applicationId || studentId),
    refetchInterval: 20_000,
    queryFn: async () => {
      let q = supabase.from("payment_requests").select("*").in("status", ["pending", "rejected"]).order("requested_at", { ascending: false });
      q = applicationId ? q.eq("application_id", applicationId) : q.eq("student_id", studentId!);
      const { data, error } = await q;
      if (error) {
        if (/payment_requests/.test(error.message)) return [] as PaymentRequest[]; // migration 036 not run yet
        throw error;
      }
      return data as PaymentRequest[];
    },
  });
}

const today = () => new Date().toISOString().slice(0, 10);

export function PaymentsPanel({ applicationId, studentId, registrationFeeDue, defaultReference, editable }: Props) {
  const { hasRole, session } = useAuth();
  const isManagement = hasRole("super_admin");
  const queryClient = useQueryClient();
  const payments = usePayments({ applicationId, studentId });
  // A learner with a second course: each payment is for course 1 or course 2 (update 146).
  const courses = useStudentCourses(studentId);
  const quals = useQualifications();
  const course2 = courses.data?.find((c) => c.status === "active");
  const course2Name = course2 ? quals.data?.find((q) => q.id === course2.qualification_id)?.title ?? "Second course" : "";
  const [payCourseRaw, setPayCourse] = useState<string>("auto");
  const requests = usePaymentRequests({ applicationId, studentId });
  const who = useStaffNames();
  // How each recorded payment was accepted by Management.
  const accepted = useQuery({
    queryKey: ["payments", "accepted", (payments.data ?? []).map((p) => p.id).join(",")],
    enabled: Boolean(payments.data?.length),
    queryFn: async () => {
      const ids = (payments.data ?? []).map((p) => p.id);
      const { data, error } = await supabase.from("payment_requests").select("payment_id, approved_with, decided_by, decided_at, requested_by").in("payment_id", ids);
      if (error) return new Map<string, { approved_with: string | null; decided_by: string | null; decided_at: string | null; requested_by: string | null }>();
      return new Map((data as { payment_id: string; approved_with: string | null; decided_by: string | null; decided_at: string | null; requested_by: string | null }[]).map((r) => [r.payment_id, r]));
    },
  });
  const acceptedText = (p: Payment) => {
    if (p.method === "payfast") return { tone: "green" as const, text: "Paid online – confirmed by PayFast" };
    const r = accepted.data?.get(p.id);
    if (!r) return { tone: "slate" as const, text: "Recorded before Management approval was switched on" };
    if (r.approved_with === "key") return { tone: "green" as const, text: `Accepted with the manager's code on site${r.decided_at ? ` · ${formatDate(r.decided_at)}` : ""}${r.requested_by ? ` · captured by ${who(r.requested_by)}` : ""}` };
    return { tone: "green" as const, text: `Accepted by Management${r.decided_by ? ` (${who(r.decided_by)})` : ""}${r.decided_at ? ` · ${formatDate(r.decided_at)}` : ""}` };
  };
  const [pop, setPop] = useState<File | null>(null);
  const [code, setCode] = useState("");
  const [onSite, setOnSite] = useState(false);
  const [notice, setNotice] = useState("");
  const [toDelete, setToDelete] = useState<Payment | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ amount: "", payment_date: today(), method: "eft" as PaymentMethod, category: "registration_fee" as PaymentCategory, reference: "", notes: "" });
  // The month a tuition payment pays for: the date paid decides on time / late.
  const [forMonth, setForMonth] = useState("");
  const [monthPicked, setMonthPicked] = useState(false);
  const [editing, setEditing] = useState<Payment | null>(null);
  const plan = useQuery({
    queryKey: ["fee_schedule", "plan", studentId],
    enabled: Boolean(studentId),
    queryFn: async () => {
      const { data } = await supabase.from("student_fee_plans").select("*").eq("student_id", studentId!).maybeSingle();
      return (data as StudentFeePlan | null) ?? null;
    },
  });
  const st = useInstitutionSettings().data;
  const penaltyPct = Number(st?.late_penalty_percent ?? 33);
  const dueDay = st?.payment_due_day;
  const startDay = st?.payment_window_start_day;
  // The learner's payment plan is for course 2 (the academy pays course 1, update 150): course 2 payments choose a month.
  const planCourse2 = Boolean(course2 && plan.data?.qualification_id && plan.data.qualification_id === course2.qualification_id);
  const payCourse = payCourseRaw === "auto" ? (planCourse2 && course2 ? course2.id : "") : payCourseRaw;
  const months = withPeriods(planMonths(plan.data?.first_month, plan.data?.plan === "monthly" ? plan.data?.months : 1), startDay, dueDay);
  const schedule = useFeeSchedule(studentId ?? "", Boolean(studentId && plan.data));
  const oldestUnpaid = () => {
    const k = (schedule.data ?? []).find((r) => Number(r.balance) > 0)?.instalment;
    return k ? months[k - 1]?.value ?? "" : "";
  };
  // The month the date paid belongs to: 25 July – 7 August pays for July.
  const suggestMonth = (date: string) => {
    const has = (v: string | null) => Boolean(v && months.some((m) => m.value === v));
    const m = monthForDate(date, startDay, dueDay);
    if (has(m)) return m!;
    if (!m && /^\d{4}-\d{2}/.test(date)) {
      // Between the due day and the next window (e.g. 8–24 August): July if July is still unpaid (late), otherwise August.
      const [y, mm] = date.split("-").map(Number);
      const prev = new Date(Date.UTC(y, mm - 2, 1)).toISOString().slice(0, 10);
      const cur = new Date(Date.UTC(y, mm - 1, 1)).toISOString().slice(0, 10);
      const prevRow = (schedule.data ?? []).find((r) => months[r.instalment - 1]?.value === prev);
      if (has(prev) && (!prevRow || Number(prevRow.balance) > 0)) return prev;
      if (has(cur)) return cur;
    }
    return oldestUnpaid();
  };

  const regPaid = (payments.data ?? []).filter((p) => p.category === "registration_fee").reduce((s, p) => s + Number(p.amount), 0);
  const due = Number(registrationFeeDue ?? 0);
  const outstanding = Math.max(0, due - regPaid);

  function startNew() {
    setError("");
    // On a learner's account (no fee owing on an application) the usual payment is tuition.
    const category: PaymentCategory = applicationId || outstanding > 0 ? "registration_fee" : "tuition";
    setForm({ amount: outstanding > 0 ? outstanding.toFixed(2) : "", payment_date: today(), method: "eft", category, reference: defaultReference ?? "", notes: "" });
    setPop(null);
    setCode("");
    setOnSite(false);
    setNotice("");
    setForMonth(suggestMonth(today()));
    setMonthPicked(false);
    setOpen(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    if (!pop && !isManagement) return setError("Attach the proof of payment (POP). Payments cannot be sent without it.");
    if (isManagement && !code) return setError("Type your management security code to record this payment.");
    if (!isManagement && onSite && !code) return setError(ON_SITE_NEEDS_CODE);
    if (pop && pop.size > MAX_POP_MB * 1024 * 1024) return setError(`The proof of payment must be smaller than ${MAX_POP_MB} MB.`);
    const forCourse2 = Boolean(course2 && payCourse === course2.id);
    const withMonth = form.category === "tuition" && Boolean(studentId) && months.length > 0 && (!forCourse2 || planCourse2);
    if (withMonth && !forMonth) return setError("Choose the month this payment is for.");
    setSaving(true);
    let popPath: string | null = null;
    if (pop) {
      const ext = pop.name.split(".").pop()?.toLowerCase() || "pdf";
      popPath = `${crypto.randomUUID()}/pop-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from(POP_BUCKET).upload(popPath, pop, { contentType: pop.type || undefined });
      if (upErr) { setSaving(false); return setError(friendlyError(upErr)); }
    }
    const { data, error } = await supabase.rpc("submit_payment", {
      _payment: {
        application_id: applicationId ?? null,
        student_id: studentId ?? null,
        amount: Number(form.amount),
        payment_date: form.payment_date,
        method: form.method,
        category: form.category,
        reference: form.reference.trim() || null,
        notes: form.notes.trim() || null,
        pop_path: popPath,
      },
      _key: code || null,
    });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    const status = (data as { status?: string; request_id?: string })?.status;
    const problem = approvalProblem(status);
    if (problem) { setCode(""); return setError(problem); }
    const requestId = (data as { request_id?: string })?.request_id;
    let lateNote = "";
    if (forCourse2 && requestId) {
      const { error: cErr } = await supabase.rpc("set_payment_course" as never, { _request_id: requestId, _course_id: course2!.id } as never);
      lateNote += cErr ? ` The course could not be saved: ${/set_payment_course/.test(cErr.message) ? "run database update 146 first" : friendlyError(cErr)}.` : ` For course 2: ${course2Name}.`;
    }
    if (withMonth && requestId) {
      const { error: monthErr } = await supabase.rpc("set_payment_month" as never, { _request_id: requestId, _month: forMonth } as never);
      const late = paidLate(forMonth, form.payment_date, dueDay);
      lateNote = monthErr
        ? ` The month could not be saved: ${/set_payment_month/.test(monthErr.message) ? "run database update 091 first" : friendlyError(monthErr)}.`
        : late
          ? ` For ${monthLabel(forMonth)} – LATE (due ${formatDate(dueDateOf(forMonth, dueDay))}): the ${penaltyPct}% penalty is charged for that month.`
          : ` For ${monthLabel(forMonth)} – on time.`;
    }
    setOpen(false);
    setNotice((status === "recorded"
      ? "Payment recorded."
      : "Payment sent to Management. It is NOT on the account yet – it is recorded only when Management accepts it on their Approvals page. You will get a notification.") + lateNote);
    refresh();
  }

  async function cancelRequest(r: PaymentRequest) {
    if (!confirm(`Cancel the payment of ${formatRand(r.amount)} waiting for approval?`)) return;
    const { data, error } = await supabase.rpc("decide_payment_request", { _request_id: r.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    const problem = approvalProblem((data as { status?: string })?.status);
    if (problem) return setError(problem);
    refresh();
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["payments"] });
    queryClient.invalidateQueries({ queryKey: ["applications"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    queryClient.invalidateQueries({ queryKey: ["fee_schedule"] });
    queryClient.invalidateQueries({ queryKey: ["fee_accounts"] });
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Card>
      <CardHeader
        title={registrationFeeDue !== undefined ? "Registration fee" : "Payments"}
        description={registrationFeeDue !== undefined ? `${formatRand(regPaid)} paid of ${formatRand(due)}` : "Payments recorded on this learner's account"}
        action={registrationFeeDue !== undefined && (
          due === 0 ? <Badge>No fee set</Badge> : outstanding === 0 ? <Badge tone="green">Paid ✓</Badge> : <Badge tone="red">{formatRand(outstanding)} owing</Badge>
        )}
      />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      {notice && <div className="px-5 pt-4"><Alert tone={/^Payment (recorded|changed)/.test(notice) && !/could not/.test(notice) ? "green" : "gold"}>{notice}</Alert></div>}
      {(requests.data?.length ?? 0) > 0 && (
        <ul className="divide-y divide-gold-100 border-b border-gold-100 bg-gold-50/60">
          {requests.data!.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">
                  {formatRand(r.amount)} <span className="font-normal text-slate-500">· {PAYMENT_CATEGORY_LABELS[r.category]}</span>{" "}
                  {r.status === "pending"
                    ? <Badge tone="gold"><Clock className="mr-1 inline h-3 w-3" />Waiting for Management – not on the account yet</Badge>
                    : <Badge tone="red">Rejected</Badge>}
                </div>
                <div className="text-xs text-slate-500">{formatDate(r.payment_date)} · {PAYMENT_METHOD_LABELS[r.method]}{r.reference ? ` · Ref ${r.reference}` : ""} · sent {formatDate(r.requested_at)}</div>
                {r.status === "rejected" && r.decision_note && <div className="text-xs text-red-600">Reason: {r.decision_note}</div>}
              </div>
              <div className="flex gap-1">
                {r.pop_path && <Button size="sm" variant="ghost" onClick={() => openPop(r.pop_path!)}><Paperclip className="h-4 w-4" /> POP</Button>}
                {r.status === "pending" && (r.requested_by === session?.user.id || isManagement) && editable && (
                  <Button size="sm" variant="ghost" onClick={() => cancelRequest(r)}>Cancel</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {payments.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-slate-100">
          {!payments.data?.length && <li className="px-5 py-4 text-sm text-slate-500">No payments recorded yet.</li>}
          {payments.data?.map((p) => editing?.id === p.id ? (
            <li key={p.id} className="px-5 py-3">
              <EditPayment payment={p} months={months} penaltyPct={penaltyPct} startDay={startDay} dueDay={dueDay}
                onDone={(m) => { setEditing(null); if (m) { setNotice(m); refresh(); } }} />
            </li>
          ) : (
            <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">{formatRand(p.amount)} <span className="font-normal text-slate-500">· {PAYMENT_CATEGORY_LABELS[p.category]}</span>
                  {course2 && (p.student_course_id ? <span className="ml-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">Course 2: {course2Name}</span> : <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Course 1</span>)}
                  {p.method === "academy" && <span className="ml-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">Paid by the academy – not money received</span>}
                </div>
                <div className="text-xs text-slate-500">{formatDate(p.payment_date)} · {PAYMENT_METHOD_LABELS[p.method]}{p.reference ? ` · Ref ${p.reference}` : ""}</div>
                {p.notes && <div className="text-xs text-slate-400">{p.notes}</div>}
                {p.category === "tuition" && p.for_month && (paidLate(p.for_month, p.payment_date, dueDay)
                  ? <div className="text-xs font-semibold text-red-700">For {monthLabel(p.for_month)} · Late (due {formatDate(dueDateOf(p.for_month, dueDay))}) – {penaltyPct}% penalty</div>
                  : <div className="text-xs font-semibold text-brand-700">For {monthLabel(p.for_month)} · On time</div>)}
                {p.late_for_month && p.late_for_month !== p.for_month && <div className="text-xs font-semibold text-red-700">Late payment – {penaltyPct}% penalty charged for {monthLabel(p.late_for_month)}</div>}
                {(() => { const a = acceptedText(p); return <div className={`text-xs font-medium ${a.tone === "green" ? "text-brand-700" : "text-slate-400"}`}>✓ {a.text}</div>; })()}
              </div>
              <div className="flex items-center gap-1">
                {p.pop_path && <button onClick={() => openPop(p.pop_path!)} className="rounded p-1 text-slate-400 hover:bg-brand-50 hover:text-brand-700" title="View proof of payment"><Paperclip className="h-4 w-4" /></button>}
                {editable && isManagement && (
                  <button onClick={() => { setEditing(editing?.id === p.id ? null : p); setNotice(""); }} className="rounded p-1 text-slate-400 hover:bg-brand-50 hover:text-brand-700" title="Edit payment"><Pencil className="h-4 w-4" /></button>
                )}
                {editable && isManagement && (
                  <button onClick={() => setToDelete(p)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Delete payment"><Trash2 className="h-4 w-4" /></button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editable && (open ? (
        <form onSubmit={save} className="grid gap-3 border-t border-slate-100 bg-brand-50/50 p-5 sm:grid-cols-2">
          <Field label="Amount (R)" required><Input type="number" min="0.01" step="0.01" value={form.amount} onChange={set("amount")} required /></Field>
          <Field label="Date paid" required><Input type="date" value={form.payment_date} onChange={(e) => { set("payment_date")(e); if (!monthPicked) setForMonth(suggestMonth(e.target.value)); }} required /></Field>
          <Field label="Method" required>
            <Select value={form.method} onChange={set("method")}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <Field label="For" required>
            <Select value={form.category} onChange={set("category")}>
              {Object.entries(PAYMENT_CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Reference / receipt no."><Input value={form.reference} onChange={set("reference")} /></Field>
          <Field label="Notes"><Input value={form.notes} onChange={set("notes")} /></Field>
          {studentId && course2 && (
            <Field label="Which course is this payment for?" required className="sm:col-span-2">
              <Select value={payCourse} onChange={(e) => setPayCourse(e.target.value)}>
                <option value="">Course 1 (main course)</option>
                <option value={course2.id}>Course 2: {course2Name}{course2.academy_funded ? " (funded by the academy)" : ""}</option>
              </Select>
            </Field>
          )}
          {form.method === "academy" && (
            <p className="rounded-lg bg-green-50 p-3 text-xs text-green-800 sm:col-span-2">Paid by the academy (bursary): the month is marked as paid on the learner's account, but this is not counted as money received.</p>
          )}
          {studentId && form.category === "tuition" && (!(course2 && payCourse === course2.id) || planCourse2) && (
            <MonthChoice months={months} value={forMonth} onChange={(v) => { setForMonth(v); setMonthPicked(true); }} paidOn={form.payment_date} startDay={startDay} dueDay={dueDay} penaltyPct={penaltyPct} />
          )}
          <Field label="Proof of payment (POP)" required={!isManagement} hint="Bank slip, EFT confirmation or a photo of the receipt. PDF or picture, max 10 MB.">
            <Input type="file" accept="application/pdf,image/*" onChange={(e) => setPop(e.target.files?.[0] ?? null)} className="py-1.5" />
          </Field>
          <div className="sm:col-span-2">
            <ManagerCodeChoice management={isManagement} onSite={onSite} onSiteChange={setOnSite} code={code} onCodeChange={setCode} />
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" variant="gold" loading={saving}>{isManagement || onSite ? "Record payment" : "Send to Management"}</Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="border-t border-slate-100 p-4">
          <Button size="sm" variant="outline" onClick={startNew}><Plus className="h-4 w-4" /> Record payment</Button>
        </div>
      ))}
      <ApprovalDialog
        open={Boolean(toDelete)}
        title="Delete payment"
        description={toDelete && <>Delete the payment of <strong>{formatRand(toDelete.amount)}</strong> on {formatDate(toDelete.payment_date)}? A copy is kept in the deleted-payments log.</>}
        reasonLabel="Reason"
        reasonRequired
        code="required"
        confirmLabel="Delete payment"
        danger
        onClose={() => setToDelete(null)}
        onSubmit={async ({ reason, code }) => {
          const { data, error } = await supabase.rpc("delete_payment", { _payment_id: toDelete!.id, _reason: reason, _key: code });
          if (error) return friendlyError(error);
          const problem = approvalProblem((data as { status?: string })?.status);
          if (problem) return problem;
          refresh();
          return null;
        }}
      />
    </Card>
  );
}

/** Management: change a recorded payment. Security code and a reason are needed; every change is logged. */
function EditPayment({ payment: p, months, penaltyPct, startDay, dueDay, onDone }: {
  payment: Payment; months: { value: string; label: string }[]; penaltyPct: number; startDay?: number; dueDay?: number; onDone: (message: string) => void;
}) {
  const [f, setF] = useState({
    amount: String(p.amount), payment_date: p.payment_date.slice(0, 10), method: p.method, category: p.category,
    reference: p.reference ?? "", notes: p.notes ?? "",
    for_month: (p.for_month ?? p.late_for_month)?.slice(0, 10) ?? "",
  });
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const payfast = p.method === "payfast";
  const monthList = f.for_month && !months.some((m) => m.value === f.for_month)
    ? [...months, { value: f.for_month, label: monthLabel(f.for_month) }] : months;

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!reason.trim()) return setError("Give a reason for the change.");
    if (!code) return setError("Type your management security code.");
    const changes: Record<string, unknown> = {};
    if (!payfast && Number(f.amount) !== Number(p.amount)) changes.amount = Number(f.amount);
    if (!payfast && f.payment_date !== p.payment_date.slice(0, 10)) changes.payment_date = f.payment_date;
    if (!payfast && f.method !== p.method) changes.method = f.method;
    if (f.category !== p.category) changes.category = f.category;
    if (f.reference.trim() !== (p.reference ?? "")) changes.reference = f.reference;
    if (f.notes.trim() !== (p.notes ?? "")) changes.notes = f.notes;
    const monthNow = f.category === "tuition" ? f.for_month : "";
    if (monthNow !== (p.for_month?.slice(0, 10) ?? "")) changes.for_month = monthNow || null;
    // On time / late now follows the date paid and the month (an old "late" mark is cleared).
    if (p.late_for_month && (changes.for_month !== undefined || changes.payment_date !== undefined)) changes.late_for_month = null;
    if (!Object.keys(changes).length) return setError("Nothing was changed.");
    setSaving(true);
    const { data, error } = await supabase.rpc("edit_payment" as never, { _payment_id: p.id, _changes: changes, _reason: reason.trim(), _key: code } as never);
    setSaving(false);
    if (error) return setError(/edit_payment/.test(error.message) ? "Run database update 090 in Supabase first." : friendlyError(error));
    const problem = approvalProblem((data as { status?: string } | null)?.status);
    if (problem) { setCode(""); return setError(problem); }
    onDone("Payment changed. The old and new details are kept in the payment log.");
  }

  return (
    <form onSubmit={save} className="grid gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4 sm:grid-cols-2">
      <div className="text-sm font-semibold text-brand-900 sm:col-span-2">Edit payment</div>
      {payfast && <p className="text-xs text-slate-600 sm:col-span-2">Paid online with PayFast: the amount, date and method come from PayFast and cannot be changed.</p>}
      <Field label="Amount (R)" required><Input type="number" min="0.01" step="0.01" value={f.amount} onChange={set("amount")} disabled={payfast} required /></Field>
      <Field label="Date paid" required><Input type="date" max={today()} value={f.payment_date} onChange={set("payment_date")} disabled={payfast} required /></Field>
      <Field label="Method" required>
        <Select value={f.method} onChange={set("method")} disabled={payfast}>
          {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="For" required>
        <Select value={f.category} onChange={set("category")}>
          {Object.entries(PAYMENT_CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Reference / receipt no."><Input value={f.reference} onChange={set("reference")} /></Field>
      <Field label="Notes"><Input value={f.notes} onChange={set("notes")} /></Field>
      {f.category === "tuition" && (
        <MonthChoice months={monthList} value={f.for_month} onChange={(v) => setF((x) => ({ ...x, for_month: v }))} paidOn={f.payment_date} startDay={startDay} dueDay={dueDay} penaltyPct={penaltyPct} />
      )}
      <Field label="Reason for the change" required className="sm:col-span-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong amount captured" /></Field>
      <Field label="Management security code" required><Input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>Save changes</Button>
        <Button type="button" variant="outline" onClick={() => onDone("")}>Cancel</Button>
      </div>
    </form>
  );
}

/** "Month paying for" + the date paid → On time / Late (with the penalty). */
function MonthChoice({ months, value, onChange, paidOn, startDay, dueDay, penaltyPct }: {
  months: { value: string; label: string }[]; value: string; onChange: (v: string) => void; paidOn: string; startDay?: number; dueDay?: number; penaltyPct: number;
}) {
  const late = paidLate(value, paidOn, dueDay);
  return (
    <div className={`rounded-lg border p-3 text-sm sm:col-span-2 ${late ? "border-red-300 bg-red-50" : late === false ? "border-brand-200 bg-brand-50" : "border-slate-200 bg-white"}`}>
      {months.length ? (
        <>
          <Field label="Month paying for" required className="max-w-sm">
            <Select value={value} onChange={(e) => onChange(e.target.value)}>
              <option value="">Choose the month…</option>
              {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          {value && <p className="mt-2 text-slate-600">The {monthLabel(value)} payment is paid from <strong>{periodOf(value, startDay, dueDay)}</strong>. Paid on or before {formatDate(dueDateOf(value, dueDay))} = on time.</p>}
          {late === true && <p className="mt-1 font-semibold text-red-700">Late – paid after {formatDate(dueDateOf(value, dueDay))}. The {penaltyPct}% late penalty is charged for {monthLabel(value)}.</p>}
          {late === false && <p className="mt-1 font-semibold text-brand-700">On time – this is the {monthLabel(value)} payment.</p>}
          {late === null && <p className="mt-2 text-slate-500">Choose the month and the date paid: the system shows on time or late.</p>}
        </>
      ) : <p className="text-amber-700">Set up the learner's payment plan first (Tuition fees), then the month can be chosen.</p>}
    </div>
  );
}
