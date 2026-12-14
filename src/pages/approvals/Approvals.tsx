import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, FileText, KeyRound, Paperclip, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { openPop, POP_BUCKET } from "@/components/PaymentsPanel";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { notifyApplicant, supabase, sendUniformEmail } from "@/lib/supabase";
import type { ActionRequest, PaymentRequest, StudentRequest } from "@/lib/types";
import { formatDate, formatDateTime, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

/** The learner or applicant a request is about, shown so Management can decide without opening other pages. */
interface Person {
  kind: "student" | "applicant";
  id: string;
  number: string | null;
  first_names: string;
  surname: string;
  id_number: string | null;
  date_of_birth: string | null;
  phone: string | null;
  email: string | null;
  qualification_id: string | null;
  group_id: string | null;
  status: string;
  created_at?: string;
  registration_fee_due?: number;
}

function PersonCard({ person }: { person: Person | undefined }) {
  const quals = useQualifications();
  const groups = useGroups();
  if (!person) return null;
  const course = quals.data?.find((q) => q.id === person.qualification_id)?.title;
  const cls = groups.data?.find((g) => g.id === person.group_id)?.name;
  const row = (label: string, value: string | null | undefined) => value ? (
    <div><span className="text-slate-400">{label}: </span><span className="text-slate-700">{value}</span></div>
  ) : null;
  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-800">{person.first_names} {person.surname}</span>
        {person.number && <span className="font-mono text-brand-800">{person.number}</span>}
        <Badge tone="slate">{person.kind === "student" ? `Learner · ${person.status}` : `Applicant · ${person.status.replace(/_/g, " ")}`}</Badge>
      </div>
      <div className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
        {row("ID / passport", person.id_number)}
        {row("Date of birth", person.date_of_birth ? formatDate(person.date_of_birth) : null)}
        {row("Course", course)}
        {row("Class", cls)}
        {row("Phone", person.phone)}
        {row("Email", person.email)}
        {row("Applied", person.created_at && person.kind === "applicant" ? formatDate(person.created_at) : null)}
        {row("Registration fee", person.kind === "applicant" && person.registration_fee_due !== undefined ? formatRand(person.registration_fee_due) : null)}
      </div>
      <Link to={person.kind === "student" ? `/students/${person.id}` : `/admissions/${person.id}`} className="mt-1 inline-block font-medium text-brand-700 hover:underline">
        {person.kind === "student" ? "Open full learner file →" : "Open full application →"}
      </Link>
    </div>
  );
}

type Item =
  | { kind: "student"; row: StudentRequest }
  | { kind: "payment"; row: PaymentRequest }
  | { kind: "action"; row: ActionRequest };

const DECIDE_FN = { student: "decide_student_request", payment: "decide_payment_request", action: "decide_action_request" } as const;

const ACTION_TITLES: Record<ActionRequest["kind"], string> = {
  application_status: "Application",
  application_enrol: "Enrolment",
  uniform_cancel: "Uniform order",
  invoice_cancel: "Invoice",
};

/** Number of requests waiting for management (for badges and the dashboard). */
export function usePendingApprovals(enabled = true) {
  return useQuery({
    queryKey: ["approvals", "count"],
    enabled,
    queryFn: async () => {
      const [a, b, c, d] = await Promise.all([
        supabase.from("student_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("payment_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("profiles").select("id", { count: "exact", head: true }).eq("access_status", "pending"),
        supabase.from("action_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ]);
      return { learners: a.error ? 0 : a.count ?? 0, payments: b.error ? 0 : b.count ?? 0, registrations: c.error ? 0 : c.count ?? 0, other: d.error ? 0 : d.count ?? 0 };
    },
  });
}

function useApprovals(showDone: boolean) {
  return useQuery({
    queryKey: ["approvals", "list", showDone],
    queryFn: async () => {
      const statuses = showDone ? ["approved", "rejected", "cancelled"] : ["pending"];
      const [s, p, x, people] = await Promise.all([
        supabase.from("student_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(300),
        supabase.from("payment_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(300),
        supabase.from("action_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(300),
        supabase.from("profiles").select("id, full_name, email"),
      ]);
      if (s.error && !/student_requests/.test(s.error.message)) throw s.error;
      if (p.error && !/payment_requests/.test(p.error.message)) throw p.error;
      // The learners / applicants the requests are about.
      const actions = (x.error ? [] : x.data ?? []) as ActionRequest[];
      const studentIds = new Set<string>();
      const appIds = new Set<string>();
      for (const r of (s.data ?? []) as StudentRequest[]) if (r.student_id) studentIds.add(r.student_id);
      for (const r of (p.data ?? []) as PaymentRequest[]) {
        if (r.student_id) studentIds.add(r.student_id); else if (r.application_id) appIds.add(r.application_id);
      }
      const orderIds = actions.filter((r) => r.kind === "uniform_cancel").map((r) => r.target_id);
      const invoiceIds = actions.filter((r) => r.kind === "invoice_cancel").map((r) => r.target_id);
      for (const r of actions) if (r.kind.startsWith("application")) appIds.add(r.target_id);
      const [orders, invoices] = await Promise.all([
        orderIds.length ? supabase.from("uniform_orders").select("id, student_id").in("id", orderIds) : Promise.resolve({ data: [] }),
        invoiceIds.length ? supabase.from("invoices").select("id, student_id").in("id", invoiceIds) : Promise.resolve({ data: [] }),
      ]);
      const ownerOf = new Map<string, string>();
      for (const o of [...((orders.data ?? []) as { id: string; student_id: string | null }[]), ...((invoices.data ?? []) as { id: string; student_id: string | null }[])]) {
        if (o.student_id) { ownerOf.set(o.id, o.student_id); studentIds.add(o.student_id); }
      }
      const [stu, apps] = await Promise.all([
        studentIds.size ? supabase.from("students").select("id, student_number, first_names, surname, id_number, date_of_birth, phone, email, qualification_id, group_id, status").in("id", [...studentIds]) : Promise.resolve({ data: [] }),
        appIds.size ? supabase.from("applications").select("id, reference_number, first_names, surname, id_number, date_of_birth, phone, email, qualification_id, group_id, status, created_at, registration_fee_due").in("id", [...appIds]) : Promise.resolve({ data: [] }),
      ]);
      const who = new Map<string, Person>();
      for (const r of (stu.data ?? []) as (Omit<Person, "kind" | "number"> & { student_number: string })[]) who.set(r.id, { ...r, kind: "student", number: r.student_number });
      for (const r of (apps.data ?? []) as (Omit<Person, "kind" | "number"> & { reference_number: string })[]) who.set(r.id, { ...r, kind: "applicant", number: r.reference_number, registration_fee_due: Number(r.registration_fee_due) });
      const personOf = (item: Item): Person | undefined => {
        if (item.kind === "student") return item.row.student_id ? who.get(item.row.student_id) : undefined;
        if (item.kind === "payment") return who.get(item.row.student_id ?? item.row.application_id ?? "");
        const r = item.row;
        if (r.kind.startsWith("application")) {
          const a = who.get(r.target_id);
          // Once enrolled, show the new learner file instead.
          return r.result?.student_id ? who.get(r.result.student_id) ?? a : a;
        }
        return who.get(ownerOf.get(r.target_id) ?? "");
      };
      const names = new Map((people.data ?? []).map((x: { id: string; full_name: string | null; email: string | null }) => [x.id, x.full_name || x.email || "Someone"]));
      return {
        missing: Boolean(s.error || p.error),
        learners: (s.data ?? []) as StudentRequest[],
        payments: (p.data ?? []) as PaymentRequest[],
        actions,
        personOf,
        actionsMissing: Boolean(x.error),
        name: (id: string | null) => (id ? names.get(id) ?? "Someone" : "—"),
      };
    },
  });
}

const STATUS_TONE = { pending: "gold", approved: "green", rejected: "red", cancelled: "slate" } as const;

function ManagementCode() {
  const info = useQuery({
    queryKey: ["management-key-info"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("management_key_info");
      if (error) throw error;
      return data as { is_set: boolean; set_at: string | null; locked_until: string | null } | null;
    },
  });
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ current: "", next: "", again: "" });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (form.next.length < 6) return setError("The security code must be at least 6 characters.");
    if (form.next !== form.again) return setError("The two new codes are not the same.");
    setBusy(true);
    const { data, error } = await supabase.rpc("set_management_key", { _key: form.next, _current_key: form.current || null });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (data === "wrong") return setError("The current security code is not correct.");
    if (data === "locked") return setError("Too many wrong tries. Try again in 15 minutes.");
    setSaved(true);
    setOpen(false);
    setForm({ current: "", next: "", again: "" });
    queryClient.invalidateQueries({ queryKey: ["management-key-info"] });
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const isSet = info.data?.is_set;

  return (
    <Card className="mb-6">
      <CardHeader
        title="Management security code"
        description="Management types this code to approve, reject, deregister, delete or record payments. An administrator may use it only when management gives it to them."
        action={isSet ? <Badge tone="green">Set{info.data?.set_at ? ` · ${formatDate(info.data.set_at)}` : ""}</Badge> : <Badge tone="red">Not set</Badge>}
      />
      <div className="p-5">
        {saved && <div className="mb-3"><Alert tone="green">The security code has been saved. Keep it private.</Alert></div>}
        {info.data?.locked_until && <div className="mb-3"><Alert tone="gold">Locked after too many wrong tries until {formatDateTime(info.data.locked_until)}.</Alert></div>}
        {open ? (
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
            {isSet && <Field label="Current code" required><Input type="password" autoComplete="off" value={form.current} onChange={set("current")} required /></Field>}
            <Field label="New code" required hint="At least 6 characters"><Input type="password" autoComplete="new-password" value={form.next} onChange={set("next")} required /></Field>
            <Field label="New code again" required><Input type="password" autoComplete="new-password" value={form.again} onChange={set("again")} required /></Field>
            {error && <div className="sm:col-span-3"><Alert>{error}</Alert></div>}
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit" variant="gold" loading={busy}>Save code</Button>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" onClick={() => { setSaved(false); setError(""); setOpen(true); }}>
            <KeyRound className="h-4 w-4" /> {isSet ? "Change security code" : "Set security code"}
          </Button>
        )}
      </div>
    </Card>
  );
}

export default function Approvals() {
  const { hasRole, session } = useAuth();
  const isManagement = hasRole("super_admin");
  const queryClient = useQueryClient();
  const [showDone, setShowDone] = useState(false);
  const list = useApprovals(showDone);
  const [decision, setDecision] = useState<{ item: Item; approve: boolean } | null>(null);
  const [error, setError] = useState("");

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
    queryClient.invalidateQueries({ queryKey: ["payments"] });
    queryClient.invalidateQueries({ queryKey: ["students"] });
    queryClient.invalidateQueries({ queryKey: ["student"] });
    queryClient.invalidateQueries({ queryKey: ["student-courses"] });
    queryClient.invalidateQueries({ queryKey: ["student-requests"] });
    queryClient.invalidateQueries({ queryKey: ["applications"] });
    queryClient.invalidateQueries({ queryKey: ["fee_schedule"] });
    queryClient.invalidateQueries({ queryKey: ["fee_accounts"] });
  }

  async function cancel(item: Item) {
    if (!confirm("Cancel this request?")) return;
    const { data, error } = await supabase.rpc(DECIDE_FN[item.kind], { _request_id: item.row.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    const problem = approvalProblem((data as { status?: string })?.status);
    if (problem) return setError(problem);
    refresh();
  }

  const actions = (item: Item) => item.row.status === "pending" && (
    <div className="flex flex-wrap gap-2">
      {isManagement && (
        <>
          <Button size="sm" variant="gold" onClick={() => setDecision({ item, approve: true })}><Check className="h-4 w-4" /> {item.kind === "payment" ? "Accept payment" : "Approve"}</Button>
          <Button size="sm" variant="outline" onClick={() => setDecision({ item, approve: false })}><X className="h-4 w-4" /> {item.kind === "payment" ? "Reject payment" : "Reject"}</Button>
        </>
      )}
      {(item.row.requested_by === session?.user.id || isManagement) && (
        <Button size="sm" variant="ghost" onClick={() => cancel(item)}>Cancel</Button>
      )}
    </div>
  );

  const decided = (r: StudentRequest | PaymentRequest | ActionRequest, name: (id: string | null) => string) => r.status !== "pending" && (
    <div className="mt-1 text-xs text-slate-500">
      {r.status === "approved" ? "Approved" : r.status === "rejected" ? "Rejected" : "Cancelled"} by {name(r.decided_by)}
      {r.decided_at && <> on {formatDate(r.decided_at)}</>}
      {r.approved_with === "key" && " (manager on site – security code typed)"}
      {r.decision_note && <> — {r.decision_note}</>}
    </div>
  );

  const d = decision;
  const describe = d && (d.item.kind === "action"
    ? <>{d.approve ? "Approve" : "Reject"}: <strong>{d.item.row.label}</strong>{d.item.row.details && <><br /><span className="text-slate-500">{d.item.row.details}</span></>}</>
    : d.item.kind === "student"
    ? <>{d.approve ? "Approve" : "Reject"}: <strong>{d.item.row.action === "delete" ? "delete the learner file of" : d.item.row.action === "leave" ? "mark as no longer a student:" : `deregister from ${d.item.row.course_label ?? "course"}`}</strong> {d.item.row.student_label}.<br /><span className="text-slate-500">Reason given: {d.item.row.reason}</span></>
    : <>{d.approve ? "Accept" : "Reject"} the payment of <strong>{formatRand(d.item.row.amount)}</strong> ({PAYMENT_CATEGORY_LABELS[d.item.row.category]}) from {d.item.row.payer_label}. {d.approve ? "It will be recorded on their account." : "It will not be recorded; the admin is told why."}</>);

  return (
    <div>
      <PageHeader
        title="Approvals"
        description={isManagement
          ? "Requests from administrators that need management approval, with the learner's details, documents and proof of payment. Type your security code to approve or reject."
          : "Requests you sent to management. Nothing changes until management approves."}
      />
      {isManagement && !showDone && <ManagementCode />}
      <div className="mb-6 flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {([[false, "Waiting for a decision"], [true, "History – approved and declined"]] as const).map(([done, label]) => (
          <button key={label} onClick={() => setShowDone(done)}
            className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition ${showDone === done ? "bg-brand-800 text-white shadow" : "text-slate-600 hover:bg-brand-50"}`}>
            {label}
          </button>
        ))}
      </div>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {list.isLoading ? <Spinner /> : list.error ? <Alert>{friendlyError(list.error)}</Alert> : showDone ? (
        <DecisionHistory data={list.data!} />
      ) : (
        <div className="space-y-6">
          {list.data!.missing && <Alert tone="gold">Run database update 036 in Supabase to switch on approvals.</Alert>}
          {list.data!.actionsMissing && <Alert tone="gold">Run database update 045 in Supabase to switch on approvals for applications, uniform cancellations and invoices.</Alert>}
          <Card>
            <CardHeader title="Payments to accept" description="Payments captured by administrators, with the proof of payment (POP). A payment is recorded on the account only once you accept it." />
            {!list.data!.payments.length ? (
              <EmptyState icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing waiting" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.data!.payments.map((r) => {
                  const who = list.data!.personOf({ kind: "payment", row: r });
                  return (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="blue">{r.category === "uniform" ? "Uniform payment" : "Payment"}</Badge>
                        <span className="text-lg font-bold text-brand-900">{formatRand(r.amount)}</span>
                        <span className="text-sm font-medium text-slate-700">{PAYMENT_CATEGORY_LABELS[r.category]}</span>
                        <Badge tone={STATUS_TONE[r.status]}>{r.status === "pending" ? "waiting to be accepted" : r.status}</Badge>
                      </div>
                      <dl className="mt-2 grid gap-x-6 gap-y-0.5 text-xs sm:grid-cols-2">
                        <div><dt className="inline text-slate-400">Paid by: </dt><dd className="inline font-medium text-slate-800">{r.payer_label}</dd></div>
                        <div><dt className="inline text-slate-400">Date paid: </dt><dd className="inline text-slate-700">{formatDate(r.payment_date)}</dd></div>
                        <div><dt className="inline text-slate-400">Method: </dt><dd className="inline text-slate-700">{PAYMENT_METHOD_LABELS[r.method]}</dd></div>
                        <div><dt className="inline text-slate-400">Reference: </dt><dd className="inline text-slate-700">{r.reference || "—"}</dd></div>
                        {who?.id_number && <div><dt className="inline text-slate-400">ID number: </dt><dd className="inline text-slate-700">{who.id_number}</dd></div>}
                        {who?.phone && <div><dt className="inline text-slate-400">Phone: </dt><dd className="inline text-slate-700">{who.phone}</dd></div>}
                        <div><dt className="inline text-slate-400">Captured by: </dt><dd className="inline text-slate-700">{list.data!.name(r.requested_by)} on {formatDate(r.requested_at)}</dd></div>
                        {r.notes && <div><dt className="inline text-slate-400">Notes: </dt><dd className="inline text-slate-700">{r.notes}</dd></div>}
                      </dl>
                      {r.pop_path ? <PopPreview path={r.pop_path} /> : r.reference?.startsWith("Before CNS-IMS") ? <div className="mt-2 text-xs font-semibold text-amber-700">Paid before the system (existing learner) – no proof of payment</div> : <div className="mt-2 text-xs font-semibold text-red-600">No proof of payment attached</div>}
                      <div className="mt-1 text-xs">
                        {r.student_id ? <Link to={`/students/${r.student_id}`} className="font-medium text-brand-700 hover:underline">Learner's account →</Link>
                          : r.application_id && <Link to={`/admissions/${r.application_id}`} className="font-medium text-brand-700 hover:underline">Applicant →</Link>}
                      </div>
                      {decided(r, list.data!.name)}
                    </div>
                    {actions({ kind: "payment", row: r })}
                  </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Applications, enrolments, uniform and invoice cancellations" description="Approving or enrolling an applicant, cancelling a paid uniform order and cancelling an invoice need Management" />
            {!list.data!.actions.length ? (
              <EmptyState icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing waiting" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.data!.actions.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div>
                      <div className="text-sm font-semibold text-slate-800">
                        <Badge tone="blue">{ACTION_TITLES[r.kind]}</Badge> {r.label} <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      </div>
                      {r.details && <div className="text-xs text-slate-500">{r.details}</div>}
                      <div className="text-xs text-slate-500">Asked by {list.data!.name(r.requested_by)} on {formatDate(r.requested_at)}</div>
                      {(r.result?.student_id || r.link) && (
                        <Link to={r.result?.student_id ? `/students/${r.result.student_id}` : r.link!} className="text-xs font-medium text-brand-700 hover:underline">
                          {r.result?.student_id ? "Learner file →" : "Open →"}
                        </Link>
                      )}
                      <PersonCard person={list.data!.personOf({ kind: "action", row: r })} />
                      {r.kind.startsWith("application") && <ApplicationEvidence applicationId={r.target_id} />}
                      {decided(r, list.data!.name)}
                    </div>
                    {actions({ kind: "action", row: r })}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Deregister and delete learners" />
            {!list.data!.learners.length ? (
              <EmptyState icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing waiting" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.data!.learners.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div>
                      <div className="text-sm font-semibold text-slate-800">
                        {r.action === "delete" ? "Delete learner file" : r.action === "leave" ? "No longer a student" : `Deregister from ${r.course_label ?? "course"}`} · {r.student_label} <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      </div>
                      <div className="text-xs text-slate-500">Reason: {r.reason}</div>
                      <div className="text-xs text-slate-500">Asked by {list.data!.name(r.requested_by)} on {formatDate(r.requested_at)}</div>
                      {r.student_id && <Link to={`/students/${r.student_id}`} className="text-xs font-medium text-brand-700 hover:underline">Learner file →</Link>}
                      <PersonCard person={list.data!.personOf({ kind: "student", row: r })} />
                      {decided(r, list.data!.name)}
                    </div>
                    {actions({ kind: "student", row: r })}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <ApprovalDialog
        open={Boolean(decision)}
        title={decision?.item.kind === "payment" ? (decision.approve ? "Accept payment" : "Reject payment") : decision?.approve ? "Approve request" : "Reject request"}
        description={describe}
        reasonLabel={decision?.approve ? "Note (optional)" : "Reason for rejecting"}
        reasonRequired={!decision?.approve}
        code="required"
        confirmLabel={decision?.item.kind === "payment" ? (decision.approve ? "Accept payment" : "Reject payment") : decision?.approve ? "Approve" : "Reject"}
        danger={!decision?.approve}
        onClose={() => setDecision(null)}
        onSubmit={async ({ reason, code }) => {
          const item = decision!.item;
          const { data, error } = await supabase.rpc(DECIDE_FN[item.kind], {
            _request_id: item.row.id, _decision: decision!.approve ? "approve" : "reject", _note: reason || null, _key: code,
          });
          if (error) return friendlyError(error);
          const problem = approvalProblem((data as { status?: string })?.status);
          if (problem) return problem;
          if (item.kind === "action" && decision!.approve) {
            // Email the applicant / learner, as when it is done on the spot.
            const r = item.row;
            if (r.kind === "application_status" || r.kind === "application_enrol") await notifyApplicant(r.target_id);
            if (r.kind === "uniform_cancel") await sendUniformEmail(r.target_id);
          }
          if (item.kind === "payment" && item.row.category === "uniform") {
            // Tell the learner their uniform order went ahead (or was cancelled).
            const { data: orders } = await supabase.from("uniform_orders").select("id").eq("payment_request_id", item.row.id);
            for (const o of (orders ?? []) as { id: string }[]) await sendUniformEmail(o.id);
          }
          refresh();
          return null;
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------
// Documents and proof of payment, so Management can check before accepting
// ---------------------------------------------------------------------
const APP_BUCKET = "application-files";
const APP_FILE_LABELS: Record<string, string> = {
  "id-copy": "Certified copy of ID / passport",
  "school-certificate": "School certificate / report",
  "proof-of-residence": "Proof of residence",
  "proof-of-payment": "Proof of payment",
};
const REQUIRED_FILES = ["id-copy", "school-certificate", "proof-of-residence"];
const fileLabel = (name: string) => {
  const base = name.replace(/\.[^.]+$/, "");
  return APP_FILE_LABELS[base] ?? (name.startsWith("signed-") ? `Signed: ${base.slice(7).replace(/-\d+$/, "").replace(/-/g, " ")}` : name.startsWith("extra-") ? `Extra document: ${base.slice(6).replace(/-\d+$/, "").replace(/-/g, " ")}` : name);
};

async function openSigned(bucket: string, path: string) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300);
  if (error) return alert(friendlyError(error));
  window.open(data.signedUrl, "_blank", "noopener");
}

/** The applicant's uploaded documents and their registration fee payments with POP. */
function ApplicationEvidence({ applicationId }: { applicationId: string }) {
  const q = useQuery({
    queryKey: ["approvals", "evidence", applicationId],
    queryFn: async () => {
      const [files, paid, waiting] = await Promise.all([
        supabase.storage.from(APP_BUCKET).list(applicationId),
        supabase.from("payments").select("id, amount, payment_date, method, reference, pop_path, category").eq("application_id", applicationId),
        supabase.from("payment_requests").select("id, amount, payment_date, method, reference, pop_path, category, status").eq("application_id", applicationId).eq("status", "pending"),
      ]);
      return {
        files: (files.data ?? []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => f.name),
        paid: (paid.data ?? []) as { id: string; amount: number; payment_date: string; method: string; reference: string | null; pop_path: string | null }[],
        waiting: (waiting.data ?? []) as { id: string; amount: number; payment_date: string; pop_path: string | null }[],
      };
    },
  });
  if (q.isLoading) return <div className="mt-2 text-xs text-slate-400">Loading documents…</div>;
  if (!q.data) return null;
  const { files, paid, waiting } = q.data;
  const have = new Set(files.map((f) => f.replace(/\.[^.]+$/, "")));
  const missing = REQUIRED_FILES.filter((f) => !have.has(f));
  return (
    <div className="mt-2 rounded-lg border border-brand-100 bg-white px-3 py-2 text-xs">
      <div className="mb-1 font-semibold text-brand-900">Documents sent with the application</div>
      {!files.length ? <div className="text-red-600">No documents uploaded.</div> : (
        <div className="flex flex-wrap gap-1.5">
          {files.map((f) => (
            <button key={f} onClick={() => openSigned(APP_BUCKET, `${applicationId}/${f}`)}
              className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 font-medium text-brand-800 hover:bg-brand-100">
              <FileText className="h-3 w-3" /> {fileLabel(f)}
            </button>
          ))}
        </div>
      )}
      {missing.length > 0 && <div className="mt-1 text-red-600">Missing: {missing.map((m) => APP_FILE_LABELS[m]).join(", ")}</div>}
      <div className="mb-1 mt-2 font-semibold text-brand-900">Registration fee payments <span className="font-normal text-slate-500">(for information – payments are accepted separately under “Payments to accept”)</span></div>
      {!paid.length && !waiting.length ? <div className="text-slate-500">No payments recorded yet.</div> : (
        <ul className="space-y-1">
          {paid.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2">
              <Badge tone="green">Accepted</Badge> {formatRand(p.amount)} · {formatDate(p.payment_date)}{p.reference ? ` · Ref ${p.reference}` : ""}
              {p.pop_path ? <button onClick={() => openPop(p.pop_path!)} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><Paperclip className="h-3 w-3" /> POP</button> : <span className="text-slate-400">no POP</span>}
            </li>
          ))}
          {waiting.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2">
              <Badge tone="gold">Waiting for approval</Badge> {formatRand(p.amount)} · {formatDate(p.payment_date)}
              {p.pop_path ? <button onClick={() => openPop(p.pop_path!)} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><Paperclip className="h-3 w-3" /> POP</button> : <span className="text-red-600">no POP</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A small picture of the proof of payment (or a button for a PDF). */
function PopPreview({ path }: { path: string }) {
  const url = useQuery({
    queryKey: ["pop-url", path],
    staleTime: 4 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(POP_BUCKET).createSignedUrl(path, 300);
      if (error) return null;
      return data.signedUrl;
    },
  });
  const isImage = /\.(jpe?g|png|webp|heic)$/i.test(path);
  if (isImage && url.data) {
    return (
      <button onClick={() => window.open(url.data!, "_blank", "noopener")} className="mt-2 block overflow-hidden rounded-lg border border-slate-200 hover:border-brand-400" title="Open the proof of payment">
        <img src={url.data} alt="Proof of payment" className="h-32 w-auto max-w-[16rem] object-cover" />
        <span className="block bg-slate-50 px-2 py-1 text-left text-[11px] font-medium text-brand-700">Proof of payment – click to enlarge</span>
      </button>
    );
  }
  return (
    <button onClick={() => openPop(path)} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-800 hover:bg-brand-100">
      <FileText className="h-4 w-4" /> Open proof of payment (PDF)
    </button>
  );
}

// ---------------------------------------------------------------------
// History: everything Management approved or declined
// ---------------------------------------------------------------------
type HistoryType = "all" | "applications" | "payments" | "uniforms" | "invoices" | "learners";
type ApprovalsData = NonNullable<ReturnType<typeof useApprovals>["data"]>;

function DecisionHistory({ data }: { data: ApprovalsData }) {
  const [type, setType] = useState<HistoryType>("all");
  const [outcome, setOutcome] = useState<"all" | "approved" | "rejected" | "cancelled">("all");
  const [search, setSearch] = useState("");
  const rows = useMemo(() => {
    const out: { id: string; type: Exclude<HistoryType, "all">; title: string; label: string; detail: string | null; status: "approved" | "rejected" | "cancelled"; with: string | null; requested_by: string | null; requested_at: string; decided_by: string | null; decided_at: string | null; note: string | null; item: Item }[] = [];
    for (const r of data.actions) out.push({
      id: r.id, type: r.kind.startsWith("application") ? "applications" : r.kind === "uniform_cancel" ? "uniforms" : "invoices",
      title: ACTION_TITLES[r.kind], label: r.label, detail: r.details, status: r.status as "approved", with: r.approved_with,
      requested_by: r.requested_by, requested_at: r.requested_at, decided_by: r.decided_by, decided_at: r.decided_at, note: r.decision_note, item: { kind: "action", row: r },
    });
    for (const r of data.payments) out.push({
      id: r.id, type: r.category === "uniform" ? "uniforms" : "payments",
      title: r.category === "uniform" ? "Uniform payment" : "Payment", label: `${formatRand(r.amount)} – ${r.payer_label}`, detail: `${PAYMENT_CATEGORY_LABELS[r.category]} · ${PAYMENT_METHOD_LABELS[r.method]}${r.reference ? ` · Ref ${r.reference}` : ""}`,
      status: r.status as "approved", with: r.approved_with, requested_by: r.requested_by, requested_at: r.requested_at, decided_by: r.decided_by, decided_at: r.decided_at, note: r.decision_note, item: { kind: "payment", row: r },
    });
    for (const r of data.learners) out.push({
      id: r.id, type: "learners", title: r.action === "delete" ? "Delete learner" : r.action === "leave" ? "No longer a student" : "Deregister",
      label: `${r.action === "delete" ? "Delete learner file" : r.action === "leave" ? "No longer a student" : `Deregister from ${r.course_label ?? "course"}`} – ${r.student_label}`, detail: `Reason: ${r.reason}`,
      status: r.status as "approved", with: r.approved_with, requested_by: r.requested_by, requested_at: r.requested_at, decided_by: r.decided_by, decided_at: r.decided_at, note: r.decision_note, item: { kind: "student", row: r },
    });
    const term = search.trim().toLowerCase();
    return out
      .filter((r) => (type === "all" || r.type === type) && (outcome === "all" || r.status === outcome))
      .filter((r) => !term || `${r.label} ${r.detail ?? ""} ${r.note ?? ""} ${data.name(r.requested_by)} ${data.name(r.decided_by)}`.toLowerCase().includes(term))
      .sort((a, b) => (b.decided_at ?? b.requested_at).localeCompare(a.decided_at ?? a.requested_at));
  }, [data, type, outcome, search]);

  const TYPES: [HistoryType, string][] = [["all", "All"], ["applications", "Applications"], ["payments", "Payments"], ["uniforms", "Uniforms"], ["invoices", "Invoices"], ["learners", "Deregister / delete"]];
  const OUTCOMES: [typeof outcome, string][] = [["all", "Any outcome"], ["approved", "Approved"], ["rejected", "Declined"], ["cancelled", "Withdrawn"]];
  const chip = (active: boolean) => `rounded-full px-3 py-1 text-xs font-medium ${active ? "bg-brand-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-brand-50"}`;

  return (
    <Card>
      <CardHeader title="Decision history" description="Every request Management approved or declined, and requests that were withdrawn – newest first." />
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
        {TYPES.map(([k, l]) => <button key={k} className={chip(type === k)} onClick={() => setType(k)}>{l}</button>)}
        <span className="mx-1 h-5 w-px bg-slate-200" />
        {OUTCOMES.map(([k, l]) => <button key={k} className={chip(outcome === k)} onClick={() => setOutcome(k)}>{l}</button>)}
        <Input className="ml-auto h-8 w-56 text-sm" placeholder="Search name, number…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!rows.length ? <EmptyState icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing here yet" /> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => {
            const person = data.personOf(r.item);
            return (
              <li key={r.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <div className="w-28 shrink-0 text-xs text-slate-500">{r.decided_at ? formatDate(r.decided_at) : formatDate(r.requested_at)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone="blue">{r.title}</Badge>
                    <span className="font-semibold text-slate-800">{r.label}</span>
                    <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "slate"}>{r.status === "approved" ? "Approved" : r.status === "rejected" ? "Declined" : "Withdrawn"}</Badge>
                  </div>
                  {r.detail && <div className="text-xs text-slate-500">{r.detail}</div>}
                  <div className="text-xs text-slate-500">
                    Asked by {data.name(r.requested_by)} on {formatDate(r.requested_at)} · {r.status === "approved" ? "approved" : r.status === "rejected" ? "declined" : "withdrawn"} by {data.name(r.decided_by)}
                    {r.with === "key" && " (manager on site – security code typed)"}
                  </div>
                  {r.note && <div className="text-xs text-slate-700">Note: {r.note}</div>}
                  {person && (
                    <Link to={person.kind === "student" ? `/students/${person.id}` : `/admissions/${person.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                      {person.first_names} {person.surname}{person.number ? ` (${person.number})` : ""} →
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
