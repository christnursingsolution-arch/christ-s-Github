import { logActivity } from "@/lib/activity";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CheckCircle2, ClipboardList, Download, FileText, GraduationCap, Mail, Search, Trash2, XCircle } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { ApprovalDialog, approvalProblem, requestAction, SENT_TO_MANAGEMENT } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { useStaffNames } from "@/hooks/useStaffNames";
import { ApplicationStatusBadge } from "@/components/StatusBadges";
import { PaymentsPanel, usePayments } from "@/components/PaymentsPanel";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { useOnboardingDocuments } from "@/pages/settings/OnboardingTab";
import { BursaryPanel } from "@/components/BursaryPanel";
import { LearnerTick } from "@/components/BulkDelete";
import { InboxThread } from "@/components/InboxThread";
import { EmailDelivery, ResendButtons, ViewSentEmail, type EmailDeliveryInfo } from "@/components/EmailDelivery";
import { managementDelete, notifyApplicant, sendApplicantEmail, supabase } from "@/lib/supabase";
import type { ActionRequest, Application, ApplicationStatus } from "@/lib/types";
import { formatDate, formatDateTime, formatRand, friendlyError, fullName, MODE_LABELS, payReference } from "@/lib/utils";

const BUCKET = "application-files";

interface EmailLogRow extends EmailDeliveryInfo { id: string; email_type: string; to_email: string; subject: string; success: boolean; error: string | null; created_at: string }
const FILE_LABELS: Record<string, string> = {
  "id-copy": "Certified copy of ID / passport",
  "school-certificate": "School certificate / report",
  "proof-of-residence": "Proof of residence",
  "proof-of-payment": "Proof of payment",
};

/** n business days (Mon–Fri) before an ISO date. Matches business_days_before() in the database. */
function businessDaysBefore(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00");
  let left = n;
  while (left > 0) {
    d.setDate(d.getDate() - 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) left--;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap text-sm text-slate-800">{value || "—"}</dd>
    </div>
  );
}

export default function ApplicationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const quals = useQualifications();
  const groups = useGroups();
  const settings = useInstitutionSettings();
  const payments = usePayments({ applicationId: id });
  const [notes, setNotes] = useState("");
  const [groupId, setGroupId] = useState("");
  const [reason, setReason] = useState("");
  const [askReason, setAskReason] = useState(false);
  const [prov, setProv] = useState({ reason: "", needs: "", due: "", fee: "" });
  const [askProv, setAskProv] = useState(false);
  const onboardingDocs = useOnboardingDocuments();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const isManagement = useAuth().hasRole("super_admin");
  const [deleting, setDeleting] = useState(false);
  const [withLearner, setWithLearner] = useState(false);
  const who = useStaffNames();
  // Approve / provisionally accept / enrol need Management (code on site, or sent for approval).
  const [ask, setAsk] = useState<{ kind: "application_status" | "application_enrol"; title: string; text: string; payload: Record<string, unknown> } | null>(null);
  const [sent, setSent] = useState("");

  // Management already approved a step for this application: the next steps need no new request.
  const cleared = useQuery({
    queryKey: ["approvals", "application-cleared", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("action_requests").select("id, label, decided_at").eq("target_id", id!).eq("status", "approved").in("kind", ["application_status", "application_enrol"]).order("decided_at", { ascending: false }).limit(1);
      if (error) return null;
      return (data as { id: string; label: string; decided_at: string | null }[])[0] ?? null;
    },
  });

  // Provisionally accepted or approved can only happen with Management's approval, so the next steps are open too.
  const isCleared = () => Boolean(cleared.data) || app.data?.status === "approved" || app.data?.status === "provisionally_accepted";

  const waiting = useQuery({
    queryKey: ["approvals", "application", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("action_requests").select("*").eq("target_id", id!).eq("status", "pending");
      if (error) return [] as ActionRequest[];
      return data as ActionRequest[];
    },
  });

  const app = useQuery({
    queryKey: ["application", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("applications").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Application;
    },
  });

  const files = useQuery({
    queryKey: ["application-files", id],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).list(id!);
      if (error) throw error;
      return (data ?? []).filter((f) => f.id && f.name && !f.name.startsWith(".")); // folders (e.g. bursary/) have no id
    },
  });

  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<{ ok: boolean; message: string } | null>(null);
  async function resendEmail() {
    setSending(true);
    setSendResult(null);
    const result = await sendApplicantEmail(id!, true);
    setSending(false);
    setSendResult(result.ok ? { ok: true, message: `Email sent to ${app.data?.email}. Ask them to check their inbox and spam folder.` } : result);
    queryClient.invalidateQueries({ queryKey: ["email_log", id] });
  }

  const emails = useQuery({
    queryKey: ["email_log", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("email_log").select("*").eq("application_id", id!).order("created_at", { ascending: false });
      if (error) return [] as EmailLogRow[];
      return data as EmailLogRow[];
    },
  });

  // Possible duplicates: existing learners or other applications with the same ID number.
  const duplicates = useQuery({
    queryKey: ["application-duplicates", id, app.data?.id_number],
    enabled: Boolean(app.data?.id_number),
    queryFn: async () => {
      const idNo = app.data!.id_number;
      const [{ data: students }, { data: others }] = await Promise.all([
        supabase.from("students").select("id, student_number, first_names, surname, application_id").eq("id_number", idNo),
        supabase.from("applications").select("id, reference_number, status, student_id").eq("id_number", idNo).neq("id", id!),
      ]);
      // The learner this application became is not a duplicate – it is the same, linked person.
      const own = (st: { id: string; application_id?: string | null }) => st.id === app.data!.student_id || st.application_id === id;
      return { students: (students ?? []).filter((st) => !own(st as never)), others: (others ?? []).filter((o) => !(o as { student_id?: string | null }).student_id || (o as { student_id?: string | null }).student_id !== app.data!.student_id) };
    },
  });

  useEffect(() => {
    if (app.data) {
      setNotes(app.data.review_notes ?? "");
      setReason(app.data.decision_reason ?? "");
      setProv({ reason: app.data.provisional_reason ?? "", needs: app.data.provisional_requirements ?? "", due: app.data.provisional_due ?? "", fee: String(Number(app.data.registration_fee_due ?? 0)) });
      const match = app.data.group_id ?? groups.data?.find((g) => g.qualification_id === app.data!.qualification_id && g.is_active)?.id;
      if (match && !groupId) setGroupId(match);
    }
  }, [app.data, groups.data]);

  const groupStart = (gid: string) => {
    const g = groups.data?.find((x) => x.id === gid);
    if (!g) return undefined;
    if (g.dates_on_hold) return "Dates on hold – the applicant sees “To be confirmed” (change under Settings → Classes).";
    return g.start_date ? `Starts ${formatDate(g.start_date)}${g.orientation_date ? ` · orientation ${formatDate(g.orientation_date)}` : " · no orientation date set yet"}` : "No start date set for this class yet.";
  };

  if (app.isLoading) return <Spinner label="Opening application…" />;
  if (app.error || !app.data) return (
    <div className="space-y-4">
      <Alert>{app.error ? friendlyError(app.error) : "This application could not be found. It may have been deleted (or the link is old)."}</Alert>
      <Link to="/admissions" className="text-sm font-medium text-brand-700 hover:underline">← Back to all applications</Link>
    </div>
  );
  const a = app.data;
  const qual = quals.data?.find((q) => q.id === a.qualification_id);
  const decided = a.status === "enrolled" || a.status === "withdrawn";
  const regPaid = (payments.data ?? []).filter((p) => p.category === "registration_fee").reduce((sum, p) => sum + Number(p.amount), 0);
  const owing = Math.max(0, Number(a.registration_fee_due) - regPaid);
  const feeBlocks = (settings.data?.require_fee_before_enrolment ?? true) && owing > 0;
  const offered = groups.data?.find((g) => g.id === (a.group_id ?? groupId));
  const signedDeadline = offered?.start_date ? businessDaysBefore(offered.start_date, settings.data?.onboarding_lead_business_days ?? 5) : null;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["application", id] });
    queryClient.invalidateQueries({ queryKey: ["email_log", id] });
    queryClient.invalidateQueries({ queryKey: ["applications"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
  }

  async function setStatus(status: ApplicationStatus) {
    setError("");
    setBusy(status);
    const { data: user } = await supabase.auth.getUser();
    if (status === "rejected" && !reason.trim()) {
      setBusy(null);
      setAskReason(true);
      return setError("Please type the reason the applicant will receive, then click “Confirm: not successful”.");
    }
    if (status === "provisionally_accepted" && !prov.needs.trim()) {
      setBusy(null);
      setAskProv(true);
      return setError("Please list what is still needed (one item per line), then click “Confirm: provisionally accept”.");
    }
    if ((status === "approved" || status === "provisionally_accepted") && !isCleared()) {
      // Acceptance needs Management: open the "manager on site?" dialog.
      setBusy(null);
      const payload: Record<string, unknown> = { status, review_notes: notes.trim() || "" };
      if (status === "approved") payload.group_id = groupId || "";
      else Object.assign(payload, provisionalFields());
      const qualTitle = quals.data?.find((q) => q.id === app.data?.qualification_id)?.title ?? "the programme";
      setAsk(status === "approved"
        ? { kind: "application_status", title: "Approve application", text: `Approve ${fullName(app.data!)} for ${qualTitle}. The applicant is emailed once it is approved.`, payload }
        : { kind: "application_status", title: "Provisionally accept", text: `Provisionally accept ${fullName(app.data!)} for ${qualTitle}. The applicant is emailed the list of what is still needed once it is approved.`, payload });
      return;
    }
    const update: Record<string, unknown> = { status, review_notes: notes.trim() || null, reviewed_by: user.user?.id, reviewed_at: new Date().toISOString() };
    if (status === "approved") update.group_id = groupId || null;
    if (status === "rejected") update.decision_reason = reason.trim();
    if (status === "provisionally_accepted") Object.assign(update, provisionalFields());
    const { error } = await supabase.from("applications").update(update as never).eq("id", a.id);
    setBusy(null);
    if (error) return setError(/provisional/i.test(error.message) ? "Run migration 030 in Supabase first (see the README)." : friendlyError(error));
    setAskProv(false);
    await notifyApplicant(a.id);
    refresh();
  }

  function provisionalFields() {
    const fields: Record<string, unknown> = { provisional_reason: prov.reason.trim() || null, provisional_requirements: prov.needs.trim(), provisional_due: prov.due || null };
    // (null values are read as "clear it" when Management approves.)
    // The registration fee the applicant must pay (the email gives them the ways to pay).
    const fee = Number(prov.fee.replace(",", "."));
    if (prov.fee.trim() !== "" && Number.isFinite(fee) && fee >= 0) fields.registration_fee_due = Math.round(fee * 100) / 100;
    return fields;
  }

  /** Already provisionally accepted: save the changed list and email the applicant again. */
  async function updateProvisional() {
    setError("");
    if (!prov.needs.trim()) return setError("Please list what is still needed (one item per line).");
    setBusy("prov-update");
    const { error } = await supabase.from("applications").update(provisionalFields() as never).eq("id", a.id);
    if (error) { setBusy(null); return setError(friendlyError(error)); }
    const result = await sendApplicantEmail(a.id, true);
    setBusy(null);
    setAskProv(false);
    setSendResult(result.ok ? { ok: true, message: `Updated list emailed to ${a.email}.` } : { ok: false, message: `Saved, but the email was not sent: ${result.message}` });
    refresh();
  }

  async function saveNotes() {
    setError("");
    setBusy("notes");
    const { error } = await supabase.from("applications").update({ review_notes: notes.trim() || null }).eq("id", a.id);
    setBusy(null);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  async function enrol() {
    setError("");
    if (isCleared()) {
      // Management already approved this application – enrol straight away.
      setBusy("enrol");
      const { data, error } = await supabase.rpc("enrol_application", { _application_id: a.id, _group_id: groupId || null });
      setBusy(null);
      if (error) return setError(friendlyError(error));
      await notifyApplicant(a.id);
      await refresh();
      queryClient.invalidateQueries({ queryKey: ["students"] });
      navigate(`/students/${data as string}`);
      return;
    }
    const g = groups.data?.find((x) => x.id === groupId);
    setAsk({ kind: "application_enrol", title: "Enrol learner", text: `Enrol ${fullName(a)} as a learner${g ? ` in ${g.name}` : ""}. A student number is given and the congratulations email with the confirmation letter is sent.`, payload: { group_id: groupId || "" } });
  }

  /** The dialog's answer: done at once (code typed) or sent to Management. */
  async function submitAsk(code: string): Promise<string | null> {
    const r = await requestAction(ask!.kind, a.id, ask!.payload, code);
    if (r.problem) return r.problem;
    setAskProv(false);
    if (r.status === "pending") {
      setSent(SENT_TO_MANAGEMENT);
      waiting.refetch();
      return null;
    }
    setSent("");
    cleared.refetch();
    await notifyApplicant(a.id);
    await refresh();
    if (ask!.kind === "application_enrol" && r.result?.student_id) {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      navigate(`/students/${r.result.student_id}`);
    }
    return null;
  }

  async function cancelWaiting(r: ActionRequest) {
    if (!confirm("Cancel this request to Management?")) return;
    const { error } = await supabase.rpc("decide_action_request", { _request_id: r.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    setSent("");
    waiting.refetch();
  }
  const pendingAsk = (waiting.data ?? [])[0];

  async function openFile(name: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(`${a.id}/${name}`, 60);
    if (error) return setError(friendlyError(error));
    const what = FILE_LABELS[name.replace(/\.[^.]+$/, "")] ?? (name.startsWith("signed-") ? "Signed document" : name.startsWith("extra-") ? "Missing item uploaded" : name);
    logActivity("download", "application_document", `${a.id}/${name}`, `${what} – ${a.reference_number} ${fullName(a)}`);
    window.open(data.signedUrl, "_blank", "noopener");
  }

  const extraFiles = (files.data ?? []).filter((f) => f.name.startsWith("extra-"));
  const address = [a.address_line1, a.address_line2, a.city, a.province, a.postal_code].filter(Boolean).join(", ");
  const dup = duplicates.data;

  return (
    <div>
      <PageHeader
        title={fullName(a)}
        description={`Application ${a.reference_number} · received ${formatDate(a.created_at)}`}
        actions={<>
          <Link to="/admissions"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> All applications</Button></Link>
          {isManagement && <Button variant="outline" onClick={() => setDeleting(true)} className="text-red-600 hover:bg-red-50" title="Delete this application"><Trash2 className="h-4 w-4" /> Delete</Button>}
        </>}
      />
      <ApprovalDialog
        open={deleting}
        title="Delete application"
        description={<>Permanently delete the application of <strong>{fullName(a)}</strong> ({a.reference_number}) with their uploaded documents and bursary details. Payments are kept as financial records. The person can then apply again. This cannot be undone. Type your management security code to confirm.</>}
        reasonLabel="Reason for deleting"
        reasonRequired
        code="required"
        confirmLabel="Delete now"
        danger
        onClose={() => setDeleting(false)}
        onSubmit={async (input) => {
          const r = await managementDelete("application", a.id, input.reason, input.code, withLearner);
          if (r.problem) return r.problem;
          const problem = approvalProblem(r.status);
          if (problem) return problem;
          queryClient.invalidateQueries({ queryKey: ["applications"] });
          queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
          queryClient.invalidateQueries({ queryKey: ["students"] });
          navigate("/admissions");
          return null;
        }}
      >
        <LearnerTick checked={withLearner} onChange={setWithLearner} />
      </ApprovalDialog>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {pendingAsk ? (
        <div className="mb-4">
          <Alert tone="gold">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><strong>Waiting for Management:</strong> {pendingAsk.label.replace(/ – .*$/, "")}. {sent || "Nothing changes until Management approves it on their Approvals page."}</span>
              <button onClick={() => cancelWaiting(pendingAsk)} className="text-xs font-semibold underline">Cancel request</button>
            </div>
          </Alert>
        </div>
      ) : sent ? <div className="mb-4"><Alert tone="green">{sent}</Alert></div>
        : isCleared() && a.status !== "enrolled" && a.status !== "rejected" && a.status !== "withdrawn" ? (
          <div className="mb-4"><Alert tone="green"><strong>Management approved this application</strong>{cleared.data?.decided_at ? ` on ${formatDate(cleared.data.decided_at)}` : ""}. You can carry on (approve, enrol) without sending another request.</Alert></div>
        ) : null}
      {dup && (dup.students.length > 0 || dup.others.length > 0) && (
        <div className="mb-4">
          <Alert tone="gold">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <strong>Possible duplicate.</strong> ID/passport number {a.id_number} also appears on:{" "}
                {dup.students.map((s) => (
                  <Link key={s.id} to={`/students/${s.id}`} className="mr-2 font-semibold underline">learner {s.student_number}</Link>
                ))}
                {dup.others.map((o) => (
                  <Link key={o.id} to={`/admissions/${o.id}`} className="mr-2 font-semibold underline">application {o.reference_number}</Link>
                ))}
                <div className="mt-1">One person may only have one file. <Link to="/duplicates" className="font-semibold underline">Link or merge duplicates</Link>.</div>
              </div>
            </div>
          </Alert>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Programme" action={<ApplicationStatusBadge status={a.status} />} />
            <dl className="grid gap-5 p-5 sm:grid-cols-3">
              <Detail label="Programme" value={qual?.title} />
              <Detail label="Learning mode" value={MODE_LABELS[a.learning_mode]} />
              <Detail label="Highest grade" value={a.highest_grade} />
              <Detail label="School / institution" value={a.school_name} />
              <Detail label="Heard about us via" value={a.how_heard} />
              {a.motivation && <div className="sm:col-span-3"><Detail label="Motivation" value={a.motivation} /></div>}
            </dl>
          </Card>
          <BursaryPanel applicationId={a.id} />
          <Card>
            <CardHeader title="Personal & contact details" />
            <dl className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="ID / passport number" value={a.id_number} />
              <Detail label="Date of birth" value={a.date_of_birth ? formatDate(a.date_of_birth) : null} />
              <Detail label="Gender" value={a.gender} />
              <Detail label="Nationality" value={a.nationality} />
              <Detail label="Home language" value={a.home_language} />
              <Detail label="Population group" value={a.population_group} />
              <Detail label="Disability" value={a.disability} />
              <Detail label="Employment status" value={a.employment_status} />
              <Detail label="Cellphone" value={a.phone && <a href={`tel:${a.phone}`} className="text-brand-700 hover:underline">{a.phone}</a>} />
              <Detail label="Alternative number" value={a.alternative_phone} />
              <Detail label="Email" value={a.email && <a href={`mailto:${a.email}`} className="text-brand-700 hover:underline">{a.email}</a>} />
              <div className="sm:col-span-2 lg:col-span-3"><Detail label="Residential address" value={address} /></div>
              <Detail label="Emergency contact" value={a.emergency_contact_name} />
              <Detail label="Relationship" value={a.emergency_contact_relationship} />
              <Detail label="Emergency phone" value={a.emergency_contact_phone} />
            </dl>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Decision" description={a.status === "submitted" ? "Not answered yet" : [
              (a.first_answered_by || a.reviewed_by) && `Answered by ${who(a.first_answered_by ?? a.reviewed_by)}${(a.first_answered_at ?? a.reviewed_at) ? ` on ${formatDate((a.first_answered_at ?? a.reviewed_at)!)}` : ""}`,
              a.reviewed_at && `last updated ${formatDate(a.reviewed_at)}${a.reviewed_by ? ` by ${who(a.reviewed_by)}` : ""}`,
            ].filter(Boolean).join(" · ") || "Not reviewed yet"} />
            <div className="space-y-4 p-5">
              <Field label="Review notes" hint="Internal only – applicants never see these.">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} disabled={decided} />
              </Field>
              {!decided && (
                <Button size="sm" variant="outline" onClick={saveNotes} loading={busy === "notes"}>Save notes</Button>
              )}

              {a.status === "submitted" && (
                <Button className="w-full" variant="outline" onClick={() => setStatus("under_review")} loading={busy === "under_review"}>
                  <Search className="h-4 w-4" /> Mark as under review
                </Button>
              )}
              {a.status === "provisionally_accepted" && !askProv && (
                <div className="space-y-2 rounded-xl border border-gold-300 bg-gold-50 p-4 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-gold-700"><ClipboardList className="h-4 w-4" /> Provisionally accepted – waiting for:</div>
                  <ul className="list-disc space-y-0.5 pl-5 text-slate-700">
                    {(a.provisional_requirements ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l, i) => <li key={i}>{l}</li>)}
                  </ul>
                  {a.provisional_reason && <p className="text-slate-600"><strong>Reason sent:</strong> {a.provisional_reason}</p>}
                  {a.provisional_due && <p className="text-slate-600"><strong>Due:</strong> {formatDate(a.provisional_due)}</p>}
                  <p className="text-slate-600"><strong>Registration fee:</strong> {owing > 0 ? <>{formatRand(owing)} still to pay – the applicant was sent the ways to pay ({settings.data?.payfast_enabled ? "online, " : ""}EFT or at the office).</> : Number(a.registration_fee_due) > 0 ? "paid ✔" : "none asked"}</p>
                  {extraFiles.length > 0 && <p className="font-medium text-brand-800">{extraFiles.length} document{extraFiles.length === 1 ? "" : "s"} uploaded by the applicant – see “Documents uploaded” below.</p>}
                  <button onClick={() => { setAskProv(true); setError(""); }} className="text-xs font-medium text-brand-700 hover:underline">Change the list and email the applicant again</button>
                  <p className="text-xs text-slate-500">When everything is in, choose the class and click <strong>Approve</strong>.</p>
                </div>
              )}
              {askProv && (
                <div className="space-y-2 rounded-xl border border-gold-300 bg-gold-50 p-3">
                  <Field label="Reason (sent to the applicant)" hint="Optional – why it is provisional.">
                    <Textarea rows={2} value={prov.reason} onChange={(e) => setProv({ ...prov, reason: e.target.value })} placeholder="e.g. Your final Matric results are still outstanding." />
                  </Field>
                  <Field label="What is still needed (sent to the applicant)" required hint="One item per line. The applicant can upload these on their tracking page.">
                    <Textarea rows={4} value={prov.needs} onChange={(e) => setProv({ ...prov, needs: e.target.value })} placeholder={"Certified copy of your Matric certificate\nProof of payment of the registration fee"} />
                  </Field>
                  <Field label="Due date (optional)">
                    <Input type="date" value={prov.due} onChange={(e) => setProv({ ...prov, due: e.target.value })} />
                  </Field>
                  <Field label="Registration fee to pay (R)" hint={`${regPaid > 0 ? `Already paid: ${formatRand(regPaid)}. ` : ""}If anything is still owing, the email gives the ways to pay: ${settings.data?.payfast_enabled ? "online (PayFast), " : ""}bank transfer (EFT) or at our office. Put 0 if no payment is needed.`}>
                    <Input type="number" min={0} step="0.01" value={prov.fee} onChange={(e) => setProv({ ...prov, fee: e.target.value })} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {a.status === "provisionally_accepted"
                      ? <Button size="sm" onClick={updateProvisional} loading={busy === "prov-update"}>Save &amp; email the applicant again</Button>
                      : <Button size="sm" onClick={() => setStatus("provisionally_accepted")} loading={busy === "provisionally_accepted"} disabled={Boolean(pendingAsk)}>Confirm: provisionally accept</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setAskProv(false)}>Cancel</Button>
                  </div>
                </div>
              )}
              {(a.status === "submitted" || a.status === "under_review" || a.status === "rejected" || a.status === "provisionally_accepted") && (
                <div className="space-y-3">
                  <Field label="Class offered (sent to the applicant when approved)" hint={groupStart(groupId)}>
                    <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                      <option value="">No class yet – details will follow</option>
                      {groups.data?.filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                  </Field>
                  {a.status !== "provisionally_accepted" && !askProv && (
                    <Button variant="outline" className="w-full border-gold-400 text-gold-700 hover:bg-gold-50" onClick={() => { setAskProv(true); setAskReason(false); setError(""); }}>
                      <ClipboardList className="h-4 w-4" /> Provisionally accept
                    </Button>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="primary" onClick={() => setStatus("approved")} loading={busy === "approved"} disabled={Boolean(pendingAsk)}>
                      <CheckCircle2 className="h-4 w-4" /> Approve
                    </Button>
                    {a.status !== "rejected" && !askReason && (
                      <Button variant="outline" className="text-red-600 hover:bg-red-50" onClick={() => { setAskReason(true); setError(""); }}>
                        <XCircle className="h-4 w-4" /> Not successful
                      </Button>
                    )}
                  </div>
                  {askReason && a.status !== "rejected" && (
                    <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
                      <Field label="Reason (sent to the applicant)" required>
                        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. A Grade 12 certificate is required for this programme." />
                      </Field>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" className="text-red-700" onClick={() => setStatus("rejected")} loading={busy === "rejected"}>Confirm: not successful</Button>
                        <Button size="sm" variant="ghost" onClick={() => setAskReason(false)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                  {a.status === "rejected" && a.decision_reason && (
                    <p className="text-xs text-slate-600">Reason sent: <em>{a.decision_reason}</em></p>
                  )}
                </div>
              )}

              {a.status === "approved" && (
                <div className="space-y-3 rounded-xl border border-brand-200 bg-brand-50 p-4">
                  <div className="text-sm font-semibold text-brand-900">Enrol as a learner</div>
                  <p className="text-xs text-slate-600">Creates the learner file with a student number and document checklist.</p>
                  <Field label="Group / cohort">
                    <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                      <option value="">Allocate later</option>
                      {groups.data?.filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                  </Field>
                  {feeBlocks && (
                    <Alert tone="gold">Record the registration fee first: {formatRand(owing)} still owing.</Alert>
                  )}
                  <Button variant="gold" className="w-full" onClick={enrol} loading={busy === "enrol"} disabled={feeBlocks || Boolean(pendingAsk)}>
                    <GraduationCap className="h-4 w-4" /> Enrol learner
                  </Button>
                  <button onClick={() => setStatus("under_review")} className="w-full text-center text-xs text-slate-500 hover:underline">Undo approval</button>
                </div>
              )}

              {a.status === "enrolled" && a.student_id && (
                <Link to={`/students/${a.student_id}`}><Button variant="gold" className="w-full"><GraduationCap className="h-4 w-4" /> Open learner file</Button></Link>
              )}
            </div>
          </Card>

          {a.status !== "enrolled" ? (
            <PaymentsPanel applicationId={a.id} registrationFeeDue={Number(a.registration_fee_due)} defaultReference={payReference(a)} editable={a.status !== "withdrawn"} />
          ) : (
            <p className="px-1 text-xs text-slate-500">Payments for this applicant are now on their learner file.</p>
          )}

          {(a.status === "approved" || a.status === "enrolled") && (
            <Card>
              <CardHeader title="Signed documents" description={signedDeadline ? `Due ${formatDate(signedDeadline)} (uploaded by the applicant on their status page)` : "Choose a class with a start date to set the deadline."} />
              <ul className="divide-y divide-slate-100">
                {(onboardingDocs.data ?? []).filter((d) => d.is_active && d.requires_signature && !d.sign_at_institution).map((d) => {
                  const f = files.data?.find((x) => x.name.startsWith(`signed-${d.id}.`));
                  return (
                    <li key={d.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                      <span className="flex items-center gap-2">
                        {f ? <CheckCircle2 className="h-4 w-4 text-brand-600" /> : <XCircle className="h-4 w-4 text-red-500" />}
                        <span className={f ? "text-slate-700" : "text-red-700"}>{d.title}{!f && " – not received"}</span>
                      </span>
                      {f && <Button size="sm" variant="ghost" onClick={() => openFile(f.name)}><Download className="h-4 w-4" /></Button>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          <InboxThread applicationId={a.id} studentId={a.student_id} email={a.email} title="Messages from the applicant" />

          <Card>
            <CardHeader title="Emails to applicant" description={a.email ? `Sent automatically to ${a.email}` : "No email address on this application"}
              action={a.email && <Button size="sm" variant="outline" loading={sending} onClick={resendEmail}><Mail className="h-3.5 w-3.5" /> Send email now</Button>} />
            {sendResult && <div className="px-5 pt-4"><Alert tone={sendResult.ok ? "green" : "red"}>{sendResult.message}</Alert></div>}
            <ApplicantSeen applicationId={a.id} emails={emails.data ?? []} />
            {!emails.data?.length ? (
              <p className="px-5 py-4 text-sm text-slate-500">{a.email ? "No emails sent yet." : "The applicant will not receive automatic emails."}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {emails.data.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 px-5 py-3 text-sm">
                    <Mail className={e.success ? "mt-0.5 h-4 w-4 text-brand-600" : "mt-0.5 h-4 w-4 text-red-500"} />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800">{e.subject}</div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>{formatDate(e.created_at)} · {e.email_type.startsWith("sms:") ? "SMS" : e.email_type.startsWith("whatsapp:") ? "WhatsApp" : "Email"} {e.success ? "sent" : "failed"}</span>
                        <EmailDelivery e={e} />
                        <ViewSentEmail e={e} />
                      </div>
                      {e.delivery_note && e.delivery_status && ["bounced", "blocked", "spam"].includes(e.delivery_status) && <div className="text-xs text-red-600">{e.delivery_note}</div>}
                      {!e.success && e.error && <div className="truncate text-xs text-red-600" title={e.error}>{e.error}</div>}
                      <ResendButtons e={e} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Documents uploaded" description={extraFiles.length ? "Sent with the application, and missing items uploaded later." : "Sent with the application."} />
            {files.isLoading ? <Spinner /> : !files.data?.length ? (
              <p className="px-5 py-6 text-sm text-slate-500">No documents were uploaded with this application.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {files.data.filter((f) => !f.name.startsWith("signed-")).map((f) => (
                  <li key={f.name} className="flex items-center justify-between gap-3 px-5 py-3">
                    <span className="flex items-center gap-2 text-sm text-slate-700">
                      <FileText className="h-4 w-4 text-brand-600" />
                      {f.name.startsWith("extra-")
                        ? <span>Missing item uploaded by the applicant{f.created_at ? <span className="text-slate-400"> · {formatDate(f.created_at)}</span> : null}</span>
                        : FILE_LABELS[f.name.replace(/\.[^.]+$/, "")] ?? f.name}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => openFile(f.name)}><Download className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <ApprovalDialog
        open={Boolean(ask)}
        title={ask?.title ?? ""}
        description={<>{ask?.text}{!isManagement && <><br /><span className="text-slate-500">Approving and enrolling needs Management.</span></>}</>}
        code={isManagement ? "required" : "optional"}
        confirmLabel={ask?.kind === "application_enrol" ? "Enrol now" : "Approve now"}
        onClose={() => setAsk(null)}
        onSubmit={({ code }) => submitAsk(code)}
      />
    </div>
  );
}

/** Has the applicant opened our emails and their "Track my application" page? (updates 070 and 076) */
function ApplicantSeen({ applicationId, emails }: { applicationId: string; emails: EmailLogRow[] }) {
  const views = useQuery({
    queryKey: ["application-page-views", applicationId],
    queryFn: async () => {
      const { data, error } = await supabase.from("application_page_views" as never).select("viewed_at, via").eq("application_id", applicationId).order("viewed_at", { ascending: false }).limit(200);
      if (error) return null;
      return data as unknown as { viewed_at: string; via: string }[];
    },
  });
  const mails = emails.filter((e) => e.success && !/^(sms|whatsapp):/.test(e.email_type));
  const opened = mails.filter((e) => e.opened_at).sort((x, y) => (y.opened_at! > x.opened_at! ? 1 : -1));
  const tracked = mails.some((e) => e.delivery_status);
  const v = views.data;
  return (
    <div className="mx-5 mt-4 grid gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-2">
      <div>
        <div className="font-semibold text-slate-700">Emails opened</div>
        {!mails.length ? <span className="text-slate-500">No emails sent yet.</span>
          : opened.length ? <span className="text-brand-800">✔ {opened.length} of {mails.length} opened · last {formatDateTime(opened[0].opened_at!)}</span>
          : tracked ? <span className="text-gold-700">Not opened yet ({mails.length} sent)</span>
          : <span className="text-slate-500">Unknown – the Brevo webhook (update 070) is not reporting yet.</span>}
      </div>
      <div>
        <div className="font-semibold text-slate-700">“Track my application” page</div>
        {v === null || v === undefined ? <span className="text-slate-500">{views.isLoading ? "…" : "Run database update 076 to see this."}</span>
          : v.length ? <span className="text-brand-800">✔ Opened {v.length} time{v.length === 1 ? "" : "s"} · last {formatDateTime(v[0].viewed_at)}{v[0].via === "link" ? " (from the email link)" : " (with reference + ID)"}</span>
          : <span className="text-gold-700">Not opened yet</span>}
      </div>
    </div>
  );
}
