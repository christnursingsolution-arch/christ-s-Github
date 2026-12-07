import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, KeyRound, Paperclip, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { openPop } from "@/components/PaymentsPanel";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { notifyApplicant, supabase, sendUniformEmail } from "@/lib/supabase";
import type { ActionRequest, PaymentRequest, StudentRequest } from "@/lib/types";
import { formatDate, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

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
      const statuses = showDone ? ["pending", "approved", "rejected", "cancelled"] : ["pending"];
      const [s, p, x, people] = await Promise.all([
        supabase.from("student_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(100),
        supabase.from("payment_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(100),
        supabase.from("action_requests").select("*").in("status", statuses).order("requested_at", { ascending: false }).limit(100),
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
        {info.data?.locked_until && <div className="mb-3"><Alert tone="gold">Locked after too many wrong tries until {new Date(info.data.locked_until).toLocaleTimeString()}.</Alert></div>}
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
          <Button size="sm" variant="gold" onClick={() => setDecision({ item, approve: true })}><Check className="h-4 w-4" /> Approve</Button>
          <Button size="sm" variant="outline" onClick={() => setDecision({ item, approve: false })}><X className="h-4 w-4" /> Reject</Button>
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
    ? <>{d.approve ? "Approve" : "Reject"}: <strong>{d.item.row.action === "delete" ? "delete the learner file of" : `deregister from ${d.item.row.course_label ?? "course"}`}</strong> {d.item.row.student_label}.<br /><span className="text-slate-500">Reason given: {d.item.row.reason}</span></>
    : <>{d.approve ? "Approve" : "Reject"} the payment of <strong>{formatRand(d.item.row.amount)}</strong> from {d.item.row.payer_label}. {d.approve && "It will be added to their account."}</>);

  return (
    <div>
      <PageHeader
        title="Approvals"
        description={isManagement
          ? "Requests from administrators that need management approval. Type your security code to approve or reject."
          : "Requests you sent to management. Nothing changes until management approves."}
        actions={<label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show handled requests</label>}
      />
      {isManagement && <ManagementCode />}
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {list.isLoading ? <Spinner /> : list.error ? <Alert>{friendlyError(list.error)}</Alert> : (
        <div className="space-y-6">
          {list.data!.missing && <Alert tone="gold">Run database update 036 in Supabase to switch on approvals.</Alert>}
          {list.data!.actionsMissing && <Alert tone="gold">Run database update 045 in Supabase to switch on approvals for applications, uniform cancellations and invoices.</Alert>}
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
                      {decided(r, list.data!.name)}
                    </div>
                    {actions({ kind: "action", row: r })}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Payments" description="Payments sent by administrators with proof of payment (POP)" />
            {!list.data!.payments.length ? (
              <EmptyState icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing waiting" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.data!.payments.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div>
                      <div className="text-sm font-semibold text-slate-800">
                        {formatRand(r.amount)} · {r.payer_label} <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      </div>
                      <div className="text-xs text-slate-500">
                        {PAYMENT_CATEGORY_LABELS[r.category]} · paid {formatDate(r.payment_date)} · {PAYMENT_METHOD_LABELS[r.method]}{r.reference ? ` · Ref ${r.reference}` : ""}
                      </div>
                      <div className="text-xs text-slate-500">Sent by {list.data!.name(r.requested_by)} on {formatDate(r.requested_at)}{r.notes ? ` · ${r.notes}` : ""}</div>
                      <div className="mt-1 flex gap-3 text-xs">
                        {r.pop_path ? <button onClick={() => openPop(r.pop_path!)} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><Paperclip className="h-3 w-3" /> View proof of payment</button> : <span className="text-red-600">No POP attached</span>}
                        {r.student_id ? <Link to={`/students/${r.student_id}`} className="font-medium text-brand-700 hover:underline">Learner file →</Link>
                          : r.application_id && <Link to={`/admissions/${r.application_id}`} className="font-medium text-brand-700 hover:underline">Application →</Link>}
                      </div>
                      <PersonCard person={list.data!.personOf({ kind: "payment", row: r })} />
                      {decided(r, list.data!.name)}
                    </div>
                    {actions({ kind: "payment", row: r })}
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
                        {r.action === "delete" ? "Delete learner file" : `Deregister from ${r.course_label ?? "course"}`} · {r.student_label} <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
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
        title={decision?.approve ? "Approve request" : "Reject request"}
        description={describe}
        reasonLabel={decision?.approve ? "Note (optional)" : "Reason for rejecting"}
        reasonRequired={!decision?.approve}
        code="required"
        confirmLabel={decision?.approve ? "Approve" : "Reject"}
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
