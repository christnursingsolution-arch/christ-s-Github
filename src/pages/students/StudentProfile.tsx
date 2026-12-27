import { LearnerStartedBar } from "@/components/CourseStarted";
import { ClassFilePanel } from "@/components/ClassFile";
import { ReregistrationBanner } from "@/components/Reregistration";
import { applicationLink } from "@/lib/portalHost";
import { fileNameOf, logActivity } from "@/lib/activity";
import { useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BarChart3, Bell, BellOff, Camera, Download, FileText, IdCard, KeyRound, Mail, MessageCircle, Pencil, Trash2, Upload, UserMinus, UserPlus, UserRound } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { DocumentStatusBadge, StudentStatusBadge } from "@/components/StatusBadges";
import { PaymentsPanel } from "@/components/PaymentsPanel";
import { CoursesPanel, sendStudentAction, useStudentCourses } from "@/components/CoursesPanel";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { HoursProgress } from "@/components/HoursProgress";
import { PracticalPanel } from "@/components/PracticalPanel";
import { AssessmentsPanel } from "@/components/AssessmentsPanel";
import { TuitionPanel } from "@/components/TuitionPanel";
import { UniformsPanel } from "@/components/UniformsPanel";
import { BursaryPanel } from "@/components/BursaryPanel";
import { LearnerItemsPanel } from "@/components/inventory/LearnerItemsPanel";
import { InvoicesPanel } from "@/components/InvoicesPanel";
import { SignedFormsPanel } from "@/pages/forms/Forms";
import { LearnerScoreCard } from "@/components/LearnerScore";
import { CouncilLicenceCard } from "@/components/CouncilLicence";
import { EmailHistory } from "@/components/EmailDelivery";
import { InboxThread } from "@/components/InboxThread";
import { BulkDocumentUpload } from "@/components/BulkDocumentUpload";
import { useAuth } from "@/hooks/useAuth";
import { useFacilitators, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { itemAllowed, useUniformItems } from "@/components/UniformsPanel";
import { managementDelete, sendLoginEmail, STUDENT_FILES_BUCKET, supabase } from "@/lib/supabase";
import type { DocumentStatus, Profile, Student, StudentDocument } from "@/lib/types";
import { cn, DOC_STATUS_LABELS, formatDate, formatDateTime, friendlyError, fullName, MODE_LABELS, isBirthdayToday } from "@/lib/utils";

const MAX_FILE_MB = 10;

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{value || "—"}</dd>
    </div>
  );
}

async function openFile(path: string, label?: string) {
  const { data, error } = await supabase.storage.from(STUDENT_FILES_BUCKET).createSignedUrl(path, 60);
  if (error) return alert(friendlyError(error));
  logActivity("download", "learner_document", path, label || fileNameOf(path));
  window.open(data.signedUrl, "_blank", "noopener");
}

export function useStudentFile(id: string | undefined) {
  const student = useQuery({
    queryKey: ["student", id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Student;
    },
  });
  const documents = useQuery({
    queryKey: ["student-documents", id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_documents")
        .select("*, document_types(name, sort_order)")
        .eq("student_id", id!);
      if (error) throw error;
      return (data as StudentDocument[]).sort((a, b) => (a.document_types?.sort_order ?? 0) - (b.document_types?.sort_order ?? 0));
    },
  });
  const photo = useQuery({
    queryKey: ["student-photo", student.data?.photo_path],
    enabled: Boolean(student.data?.photo_path),
    queryFn: async () => {
      const { data } = await supabase.storage.from(STUDENT_FILES_BUCKET).createSignedUrl(student.data!.photo_path!, 3600);
      return data?.signedUrl ?? null;
    },
  });
  return { student, documents, photo };
}

export function DocumentChecklist({ studentId, documents, editable, ownerName }: { studentId: string; documents: StudentDocument[]; editable: boolean; ownerName?: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["student-documents", studentId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
  };

  async function setStatus(doc: StudentDocument, status: DocumentStatus) {
    setError("");
    const { error } = await supabase
      .from("student_documents")
      .update({ status, received_at: status === "received" ? new Date().toISOString() : null })
      .eq("id", doc.id);
    if (error) setError(friendlyError(error));
    refresh();
  }

  async function upload(doc: StudentDocument, file: File): Promise<boolean> {
    setError("");
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`Files must be smaller than ${MAX_FILE_MB} MB.`); return false; }
    setUploadingId(doc.id);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
      const path = `${studentId}/documents/${doc.document_type_id}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from(STUDENT_FILES_BUCKET).upload(path, file);
      if (upErr) throw upErr;
      const { error } = await supabase
        .from("student_documents")
        .update({ file_path: path, status: "received", received_at: new Date().toISOString() })
        .eq("id", doc.id);
      if (error) throw error;
      refresh();
      return true;
    } catch (err) {
      setError(friendlyError(err));
      return false;
    } finally {
      setUploadingId(null);
    }
  }

  // One file (e.g. one PDF with the ID, matric and proof of address in it) for several documents.
  async function uploadToMany(docs: StudentDocument[], file: File): Promise<boolean> {
    if (!docs.length) return false;
    setError("");
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`Files must be smaller than ${MAX_FILE_MB} MB.`); return false; }
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
      const path = `${studentId}/documents/${docs.length === 1 ? docs[0].document_type_id : "combined"}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from(STUDENT_FILES_BUCKET).upload(path, file);
      if (upErr) throw upErr;
      const { error } = await supabase.from("student_documents")
        .update({ file_path: path, status: "received", received_at: new Date().toISOString() })
        .in("id", docs.map((d) => d.id));
      if (error) throw error;
      refresh();
      return true;
    } catch (err) {
      setError(friendlyError(err));
      return false;
    }
  }

  const received = documents.filter((d) => d.status === "received").length;
  const pct = documents.length ? Math.round((received / documents.length) * 100) : 0;

  return (
    <Card>
      <CardHeader
        title="Document checklist"
        description={`${received} of ${documents.length} received`}
        action={<Badge tone={pct === 100 ? "green" : "gold"}>{pct}% complete</Badge>}
      />
      <div className="px-5 pt-4">
        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-gold-400 transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {editable && documents.length > 0 && <BulkDocumentUpload documents={documents} maxMb={MAX_FILE_MB} upload={uploadToMany} />}
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      <ul className="divide-y divide-slate-100 p-2">
        {documents.map((doc) => (
          <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-800">{doc.document_types?.name}</div>
              {doc.received_at && <div className="text-xs text-slate-500">Received {formatDate(doc.received_at)}</div>}
            </div>
            <div className="flex items-center gap-2">
              {doc.file_path && (
                <Button size="sm" variant="ghost" onClick={() => openFile(doc.file_path!, `${doc.document_types?.name ?? "Document"}${ownerName ? ` – ${ownerName}` : ""}`)} title="View file"><Download className="h-4 w-4" /></Button>
              )}
              {editable ? (
                <>
                  <label className={cn("inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-600 hover:bg-brand-50", uploadingId === doc.id && "opacity-60")}>
                    <Upload className="h-3.5 w-3.5" /> {uploadingId === doc.id ? "Uploading…" : "Upload"}
                    <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" disabled={uploadingId !== null}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(doc, f); e.target.value = ""; }} />
                  </label>
                  <Select className="h-8 w-36 text-xs" value={doc.status} onChange={(e) => setStatus(doc, e.target.value as DocumentStatus)}>
                    {Object.entries(DOC_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </>
              ) : (
                <DocumentStatusBadge status={doc.status} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const LOGIN_EMAIL_LABELS: Record<string, string> = {
  "login-details": "Login link sent",
  "login-invite": "Login created and emailed",
  "login-forgot": "Learner asked: forgot password",
  "login-approved": "Access approved email",
};

/** Every login email sent to this learner: when, what, by whom, and whether it went out. */
function LoginLinkHistory({ studentId }: { studentId: string }) {
  const history = useQuery({
    queryKey: ["login-link-history", studentId],
    queryFn: async () => {
      let res = await supabase.from("email_log").select("id, email_type, to_email, success, error, created_at, sent_by")
        .eq("student_id", studentId).like("email_type", "login-%").order("created_at", { ascending: false }).limit(50);
      if (res.error && /sent_by/.test(res.error.message)) { // before database update 058
        res = await supabase.from("email_log").select("id, email_type, to_email, success, error, created_at")
          .eq("student_id", studentId).like("email_type", "login-%").order("created_at", { ascending: false }).limit(50) as typeof res;
      }
      if (res.error) throw res.error;
      const rows = (res.data ?? []) as { id: string; email_type: string; to_email: string; success: boolean; error: string | null; created_at: string; sent_by?: string | null }[];
      const ids = [...new Set(rows.map((r) => r.sent_by).filter(Boolean))] as string[];
      const { data: people } = ids.length ? await supabase.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] };
      const names = new Map(((people ?? []) as Profile[]).map((p) => [p.id, p.full_name || p.email || "Staff"]));
      return rows.map((r) => ({ ...r, by: r.sent_by ? names.get(r.sent_by) ?? "Staff" : null }));
    },
  });
  const rows = history.data ?? [];
  const sent = rows.filter((r) => r.success).length;
  return (
    <div className="border-t border-slate-100 pt-3">
      <div className="mb-1 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
        <span>Login link history</span>
        <span className="normal-case tracking-normal">{history.isLoading ? "…" : `Sent ${sent} time${sent === 1 ? "" : "s"}`}</span>
      </div>
      {history.error ? <p className="text-xs text-red-600">{friendlyError(history.error)}</p> : !rows.length && !history.isLoading ? (
        <p className="text-xs text-slate-500">No login link sent yet.</p>
      ) : (
        <ul className="max-h-56 space-y-1.5 overflow-y-auto text-xs">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg bg-slate-50 px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800">{LOGIN_EMAIL_LABELS[r.email_type] ?? r.email_type}</span>
                <span className={r.success ? "text-brand-700" : "font-semibold text-red-600"}>{r.success ? "Sent" : "Failed"}</span>
              </div>
              <div className="text-slate-500">
                {new Date(r.created_at).toLocaleString("en-ZA", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                {r.by ? ` · by ${r.by}` : r.email_type === "login-forgot" ? " · by the learner" : ""} · {r.to_email}
              </div>
              {!r.success && r.error && <div className="text-red-600">{r.error.slice(0, 160)}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PortalAccess({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const isManagement = hasRole("super_admin");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const learners = useQuery({
    queryKey: ["student-logins"],
    queryFn: async () => {
      const { data: roles } = await supabase.from("user_roles").select("user_id").eq("role", "student");
      const ids = (roles ?? []).map((r) => r.user_id as string);
      if (!ids.length) return [] as Profile[];
      const { data } = await supabase.from("profiles").select("*").in("id", ids).order("full_name");
      return (data ?? []) as Profile[];
    },
  });
  const save = useMutation({
    mutationFn: async (userId: string | null) => {
      const { error } = await supabase.from("students").update({ user_id: userId }).eq("id", student.id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student", student.id] }),
    onError: (e) => setError(friendlyError(e)),
  });
  async function sendDetails() {
    setBusy(true);
    setError("");
    setNotice("");
    const r = await sendLoginEmail({ run: "login-details", student_id: student.id });
    setBusy(false);
    queryClient.invalidateQueries({ queryKey: ["login-link-history", student.id] });
    if (r.ok) setNotice(`Login details and a link to set a new password: ${r.message}`); else setError(r.message);
  }
  return (
    <Card className="scroll-mt-24" >
      <div id="portal-access" />
      <CardHeader title="Learner portal access" description="The learner's own login to view their record, marks, timetable and fees." />
      <div className="space-y-3 p-5">
        <Select value={student.user_id ?? ""} disabled={save.isPending} onChange={(e) => { setError(""); setNotice(""); save.mutate(e.target.value || null); }}>
          <option value="">No portal login linked</option>
          {learners.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email} ({p.email})</option>)}
        </Select>
        {student.status !== "active" ? (
          <p className="rounded-lg bg-gold-50 px-3 py-2 text-xs text-brand-900">
            The portal login link is only sent to <strong>enrolled</strong> learners. Set this learner's status to <strong>Active</strong> (Edit) to send it.
          </p>
        ) : student.user_id ? (
          <Button variant="gold" loading={busy} onClick={() => { if (confirm(`Email ${fullName(student)} their portal login link?`)) void sendDetails(); }} className="w-full" title="Also for a forgotten password">
            <Mail className="h-4 w-4" /> Send login link
          </Button>
        ) : isManagement ? (
          <>
            <Button variant="gold" className="w-full" disabled={!student.email} onClick={() => { setError(""); setNotice(""); setCreating(true); }}>
              <UserPlus className="h-4 w-4" /> Create login and email it
            </Button>
            {!student.email && <p className="text-xs text-red-600">Add the learner's email address first (Edit).</p>}
          </>
        ) : null}
        <p className="text-xs text-slate-500">
          {student.user_id
            ? "“Send login link” emails the learner their login and a link to choose a new password (also when they forgot it). Every email is listed below."
            : "Management can create the learner's login here: they get an email with a button to choose their password. If the learner registered themselves, Management approves them under Settings → Users & roles."}
        </p>
        {error && <Alert>{error}</Alert>}
        {notice && <Alert tone="green">{notice}</Alert>}
        <LoginLinkHistory studentId={student.id} />
      </div>
      <ApprovalDialog
        open={creating}
        title="Create learner login"
        description={<>A login is created for <strong>{fullName(student)}</strong> ({student.email}) and they get an email to choose their password.</>}
        code="required"
        confirmLabel="Create and email"
        onClose={() => setCreating(false)}
        onSubmit={async ({ code }) => {
          const r = await sendLoginEmail({ run: "login-details", student_id: student.id, key: code });
          if (r.status) return approvalProblem(r.status) ?? "That security code is not correct.";
          if (!r.ok) return r.message;
          setNotice(r.message);
          queryClient.invalidateQueries({ queryKey: ["login-link-history", student.id] });
          queryClient.invalidateQueries({ queryKey: ["student", student.id] });
          queryClient.invalidateQueries({ queryKey: ["student-logins"] });
          return null;
        }}
      />
    </Card>
  );
}

const UPCOMING = [
  { title: "Assessments & results", phase: "Phase 3b" },
  { title: "QCTO progress (KM · PM · WEM)", phase: "Phase 4" },
  { title: "Invoices, receipts & statements", phase: "Phase 5" },
];

/** Common reasons a learner leaves (one tap in the “No longer a student” box). */
const LEAVE_REASONS = ["Stopped attending", "Moved away", "Financial reasons", "Personal / family reasons", "Health reasons", "Transferred to another institution", "Found employment", "Disciplinary"];

export default function StudentProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin, hasRole, session } = useAuth();
  const { student, documents, photo } = useStudentFile(id);
  const quals = useQualifications();
  const groups = useGroups();
  const facilitators = useFacilitators();
  const photoInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveReason, setLeaveReason] = useState("");
  const courses = useStudentCourses(id);

  if (student.isLoading) return <Spinner label="Opening learner file…" />;
  if (student.error || !student.data) return <Alert>{student.error ? friendlyError(student.error) : "This learner could not be found. They may have been deleted (or the link is old). Go back to Student Management."}</Alert>;
  const s = student.data;

  async function uploadPhoto(file: File) {
    setError("");
    if (!file.type.startsWith("image/")) return setError("Please choose an image file.");
    if (file.size > 5 * 1024 * 1024) return setError("Photographs must be smaller than 5 MB.");
    const path = `${s.id}/photo-${Date.now()}.${file.name.split(".").pop()?.toLowerCase() || "jpg"}`;
    const { error: upErr } = await supabase.storage.from(STUDENT_FILES_BUCKET).upload(path, file);
    if (upErr) return setError(friendlyError(upErr));
    const { error } = await supabase.from("students").update({ photo_path: path }).eq("id", s.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["student", s.id] });
  }

  async function setPaused(on: boolean) {
    setError("");
    const { error } = await supabase.from("students").update({ messages_paused: on } as never).eq("id", s.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["student", s.id] });
    queryClient.invalidateQueries({ queryKey: ["students"] });
  }

  function deleted(status: "done" | "pending") {
    queryClient.invalidateQueries({ queryKey: ["students"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    queryClient.invalidateQueries({ queryKey: ["student-requests", s.id] });
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
    if (status === "done") navigate("/students");
    else setNotice("The request to delete this learner was sent to management. Nothing is deleted until management approves it.");
  }

  const qual = quals.data?.find((q) => q.id === s.qualification_id);
  const group = groups.data?.find((g) => g.id === s.group_id);
  const facilitator = facilitators.data?.find((f) => f.id === s.facilitator_id);
  const address = [s.address_line1, s.address_line2, s.city, s.province, s.postal_code].filter(Boolean).join(", ");

  return (
    <div>
      <PageHeader
        title="Learner file"
        actions={
          <>
            <Link to="/students"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> All learners</Button></Link>
            {s.user_id && s.user_id !== session?.user.id && <Link to={`/messages?with=${s.user_id}`}><Button variant="outline" title="Send this learner a message in their portal"><MessageCircle className="h-4 w-4" /> Message</Button></Link>}
            {isAdmin && <a href="#portal-access"><Button variant="outline" title="Send the portal login link and see when it was sent"><KeyRound className="h-4 w-4" /> Portal login</Button></a>}
            <Link to={`/students/${s.id}/report`}><Button variant="outline" title="A one-page report on the letterhead: attendance, hours, marks, score and fees"><BarChart3 className="h-4 w-4" /> Learner report</Button></Link>
            {isAdmin && <Link to={`/students/${s.id}/card`}><Button variant="outline"><IdCard className="h-4 w-4" /> Student card</Button></Link>}
            {isAdmin && (s.letter_token
              ? <a href={`/letter/${s.letter_token}`} target="_blank" rel="noopener"><Button variant="outline"><FileText className="h-4 w-4" /> Enrolment letter</Button></a>
              : <Button variant="outline" onClick={() => alert("The enrolment letter is not switched on yet.\n\nRun database update 044 (enrolment letter and student numbers) in Supabase, then refresh this page.")}><FileText className="h-4 w-4" /> Enrolment letter</Button>)}
            {isAdmin && <Link to={`/students/${s.id}/edit`}><Button variant="gold"><Pencil className="h-4 w-4" /> Edit</Button></Link>}
            {isAdmin && (s.status === "active" || s.status === "pending") && <Button variant="outline" onClick={() => { setLeaveReason(""); setLeaving(true); }} title="The learner left: keep their file and history, end their courses and portal access"><UserMinus className="h-4 w-4" /> No longer a student</Button>}
            {isAdmin && <Button variant="outline" onClick={() => setDeleting(true)} className="text-red-600 hover:bg-red-50" title="Delete learner file"><Trash2 className="h-4 w-4" />{hasRole("super_admin") && " Delete"}</Button>}
          </>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-4"><Alert tone="gold">{notice}</Alert></div>}
      <ReregistrationBanner student={s} editable={isAdmin} />
      {isAdmin && <LearnerStartedBar student={s} />}
      {isAdmin && s.messages_paused !== undefined && (s.messages_paused ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 text-sm text-brand-900">
          <BellOff className="h-5 w-5 shrink-0 text-gold-700" />
          <span className="min-w-0 flex-1"><strong>Automatic messages are paused</strong>{s.messages_paused_at ? ` since ${formatDate(s.messages_paused_at)}` : ""}. This learner gets no payment reminders, birthday wishes, timetable or uniform emails and no bulk SMS.</span>
          <Button size="sm" onClick={() => setPaused(false)}><Bell className="h-4 w-4" /> Switch messages on</Button>
        </div>
      ) : (
        <div className="-mt-3 mb-3 text-right">
          <button onClick={() => { if (confirm("Pause all automatic messages to this learner?")) setPaused(true); }} className="text-xs font-medium text-slate-500 hover:text-brand-700 hover:underline">Pause automatic messages</button>
        </div>
      ))}
      {s.status === "withdrawn" && (
        <div className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          <UserMinus className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
          <span className="min-w-0 flex-1">
            <strong>No longer a student</strong>{s.deregistered_at ? ` since ${formatDate(s.deregistered_at)}` : ""}.
            {s.deregistration_reason && <> Reason: {s.deregistration_reason}.</>} Their file and history are kept; they have no access to the student portal.
            They may apply again online with the same details; when the new application is enrolled, this same file is used again and portal access returns. (Or open Edit and set the status back to Active.)
          </span>
        </div>
      )}
      <ApprovalDialog
        open={leaving}
        title="No longer a student"
        description={<>
          Mark <strong>{fullName(s)}</strong> ({s.student_number}) as no longer a student. Their file, payments, marks, attendance and history are <strong>kept</strong>; every course they are doing ends and they lose access to the student portal. {hasRole("super_admin") ? "Type your management security code to confirm." : "Management must approve this, or type the management security code if a manager gives it to you."}
          <span className="mt-3 block text-xs font-medium text-slate-600">Quick reason (adds to the reason box):</span>
          <span className="mt-1 flex flex-wrap gap-1.5">
            {LEAVE_REASONS.map((r) => <button type="button" key={r} onClick={() => setLeaveReason(r)} className={`rounded-full border px-2.5 py-0.5 text-xs ${leaveReason === r ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 text-slate-700 hover:bg-brand-50"}`}>{r}</button>)}
          </span>
        </>}
        reasonLabel={leaveReason ? `Reason – ${leaveReason} (add details)` : "Reason the learner left"}
        reasonRequired={!leaveReason}
        code={hasRole("super_admin") ? "required" : "optional"}
        confirmLabel="Confirm"
        danger
        onClose={() => setLeaving(false)}
        onSubmit={(input) => {
          const reason = [leaveReason, input.reason.trim()].filter(Boolean).join(" – ");
          return sendStudentAction(s, "leave", reason, input.code, null, (status) => {
            setLeaving(false);
            setNotice(status === "done" ? "Marked as no longer a student. Their file stays under Students → No longer a student." : "Sent to Management for approval. Nothing changes until it is approved.");
            queryClient.invalidateQueries({ queryKey: ["student", s.id] });
            queryClient.invalidateQueries({ queryKey: ["students"] });
            queryClient.invalidateQueries({ queryKey: ["student-requests", s.id] });
          });
        }}
      />
      <ApprovalDialog
        open={deleting}
        title="Delete learner file"
        description={<>Permanently delete <strong>{fullName(s)}</strong> ({s.student_number}) with their application, document checklist, marks, attendance, portal login and uploaded files. Payments and invoices are kept as financial records. This cannot be undone. {hasRole("super_admin") ? "Type your management security code to confirm." : "Management must approve this."}<br /><span className="text-xs text-slate-500">To stop a learner who left, use “No longer a student” instead; their file and history are kept.</span></>}
        reasonLabel="Reason for deleting"
        reasonRequired
        code={hasRole("super_admin") ? "required" : "optional"}
        confirmLabel="Delete now"
        danger
        onClose={() => setDeleting(false)}
        onSubmit={async (input) => {
          if (!hasRole("super_admin")) return sendStudentAction(s, "delete", input.reason, input.code, null, deleted);
          const r = await managementDelete("student", s.id, input.reason, input.code);
          if (r.problem) return r.problem;
          const problem = approvalProblem(r.status);
          if (problem) return problem;
          deleted("done");
          return null;
        }}
      />

      <Card className="mb-6 overflow-hidden">
        <div className="h-20 bg-gradient-to-r from-brand-800 via-brand-700 to-brand-500" />
        <div className="flex flex-wrap items-end gap-5 px-6 pb-5">
          <div className="relative -mt-12">
            <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border-4 border-white bg-brand-100 shadow">
              {photo.data ? <img src={photo.data} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-12 w-12 text-brand-400" />}
            </div>
            {isAdmin && (
              <>
                <button onClick={() => photoInput.current?.click()} className="absolute -bottom-1 -right-1 rounded-full bg-gold-400 p-1.5 text-brand-950 shadow hover:bg-gold-300" title="Upload photograph">
                  <Camera className="h-4 w-4" />
                </button>
                <input ref={photoInput} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadPhoto(f); e.target.value = ""; }} />
              </>
            )}
          </div>
          <div className="flex-1 pt-3">
            <h2 className="text-xl font-bold text-brand-900">{fullName(s)}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span className="font-mono font-semibold text-brand-700">{s.student_number}</span>
              <span>·</span><span>{qual?.title ?? "No qualification allocated"}</span>
              {isBirthdayToday(s.date_of_birth, s.id_number) && <span className="rounded-full bg-gold-100 px-2 py-0.5 text-xs font-semibold text-gold-800">🎂 Birthday today</span>}
            </div>
            {s.photo_consent_at !== undefined && (
              <div className="mt-1 text-xs">
                {s.photo_consent_at
                  ? <span className="text-brand-700">✔ POPIA photo consent given {formatDate(s.photo_consent_at)}{s.photo_marketing_consent ? " · website / social media: yes" : " · website / social media: no"}</span>
                  : <span className="text-amber-700">No POPIA photo consent yet{s.photo_consent_withdrawn_at ? ` (withdrawn ${formatDate(s.photo_consent_withdrawn_at)})` : ""} – the learner is asked in their portal.</span>}
              </div>
            )}
          </div>
          <StudentStatusBadge status={s.status} />
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Personal & contact details" />
            <dl className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="ID / passport number" value={s.id_number} />
              <Detail label="Date of birth" value={s.date_of_birth ? formatDate(s.date_of_birth) : null} />
              <Detail label="Gender" value={s.gender} />
              <Detail label="Nationality" value={s.nationality} />
              <Detail label="Home language" value={s.home_language} />
              <Detail label="Population group" value={s.population_group} />
              <Detail label="Disability" value={s.disability} />
              <Detail label="Employment status" value={s.employment_status} />
              <Detail label="Cellphone" value={s.phone} />
              <Detail label="Alternative number" value={s.alternative_phone} />
              <Detail label="Email" value={s.email} />
              <div className="sm:col-span-2 lg:col-span-3"><Detail label="Residential address" value={address} /></div>
            </dl>
          </Card>
          <Card>
            <CardHeader title="Enrolment" />
            <dl className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Qualification" value={qual?.title} />
              <Detail label="Group / cohort" value={group?.name} />
              <Detail label="Facilitator" value={facilitator?.full_name || facilitator?.email} />
              <Detail label="Learning mode" value={MODE_LABELS[s.learning_mode]} />
              <Detail label="Registration date" value={formatDate(s.registration_date)} />
              <Detail label="Status" value={<StudentStatusBadge status={s.status} />} />
              {s.application_id && isAdmin && (
                <Detail label="Admitted through" value={<Link to={`/admissions/${s.application_id}`} className="font-medium text-brand-700 hover:underline">Online application →</Link>} />
              )}
              {s.notes && <div className="sm:col-span-2 lg:col-span-3"><Detail label="Notes" value={<span className="whitespace-pre-wrap">{s.notes}</span>} /></div>}
            </dl>
          </Card>
          <Card>
            <CardHeader title="Emergency contact" />
            <dl className="grid gap-5 p-5 sm:grid-cols-3">
              <Detail label="Name" value={s.emergency_contact_name} />
              <Detail label="Relationship" value={s.emergency_contact_relationship} />
              <Detail label="Phone" value={s.emergency_contact_phone} />
            </dl>
          </Card>
          <CoursesPanel student={s} />
          <HoursProgress studentId={s.id} qualificationId={s.qualification_id} />
          {courses.data?.filter((c) => c.status === "active").map((c) => <HoursProgress key={c.id} studentId={s.id} qualificationId={c.qualification_id} />)}
          <AssessmentsPanel studentId={s.id} staff />
          <PracticalPanel studentId={s.id} staff isAdmin={isAdmin} />
          {isAdmin && <TuitionPanel student={s} editable />}
          {isAdmin && <BursaryPanel studentId={s.id} applicationId={s.application_id} />}
          {isAdmin && <UniformsPanel student={s} editable />}
          {isAdmin && <LearnerItemsPanel student={s} />}
          <div className="grid gap-4 sm:grid-cols-3">
            {UPCOMING.map((u) => (
              <div key={u.title} className="rounded-xl border border-dashed border-brand-300 bg-brand-50/50 p-4">
                <div className="text-sm font-semibold text-brand-800">{u.title}</div>
                <div className="mt-1 text-xs text-slate-500">Will appear in this learner file in {u.phase}.</div>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-6">
          <LearnerScoreCard studentId={s.id} staff />
          {isAdmin && <CouncilLicenceCard studentId={s.id} staff />}
          {documents.isLoading ? <Spinner /> : <DocumentChecklist studentId={s.id} documents={documents.data ?? []} editable={isAdmin} ownerName={`${fullName(s)} (${s.student_number})`} />}
          <ClassFilePanel studentId={s.id} mode="staff" />
          {isAdmin && <SignedFormsPanel studentId={s.id} canSign />}
          {isAdmin && <PaymentsPanel studentId={s.id} editable />}
          {isAdmin && <InvoicesPanel studentId={s.id} editable />}
          {isAdmin && <PortalAccess student={s} />}
          {isAdmin && <InboxThread studentId={s.id} email={s.email} title="Messages from the learner" />}
          {isAdmin && <LearnerReminders student={s} />}
          {isAdmin && <EmailHistory studentId={s.id} action={<AcceptanceEmailButton student={s} />} />}
          <p className="px-1 text-xs text-slate-400">Created {formatDate(s.created_at)} · Last updated {formatDate(s.updated_at)}</p>
        </div>
      </div>
    </div>
  );
}

/** One-click reminders: the email is written by the system; SMS / WhatsApp go too when they are switched on. */
function LearnerReminders({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"" | "uniform" | "stationery">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const last = useQuery({
    queryKey: ["learner-reminders", student.id],
    queryFn: async () => {
      const { data } = await supabase.from("email_log").select("email_type, created_at, success")
        .eq("student_id", student.id).in("email_type", ["uniform_reminder", "stationery_reminder"]).eq("success", true)
        .order("created_at", { ascending: false }).limit(20);
      const rows = (data ?? []) as { email_type: string; created_at: string }[];
      return { uniform: rows.find((r) => r.email_type === "uniform_reminder")?.created_at ?? null, stationery: rows.find((r) => r.email_type === "stationery_reminder")?.created_at ?? null };
    },
  });
  async function send(kind: "uniform" | "stationery") {
    const what = kind === "uniform" ? "uniform reminder" : "stationery reminder";
    if (!confirm(`Send the ${what} to ${student.email}?`)) return;
    setBusy(kind); setMsg(null);
    const r = await sendLoginEmail({ run: "learner-reminder", student_id: student.id, kind });
    setBusy("");
    const inc = preview.filter((p) => !p.why).map((p) => p.name).join(", ");
    setMsg({ ok: r.ok, text: r.ok ? `The ${what} was sent to ${student.email}.${kind === "uniform" && inc ? ` Uniforms in it: ${inc}.` : ""}` : /kind must be|Unknown run|not found/i.test(r.message) ? "Deploy the latest email function (Application-email) first, then try again." : r.message });
    void queryClient.invalidateQueries({ queryKey: ["learner-reminders", student.id] });
    void queryClient.invalidateQueries({ queryKey: ["email_log_student", student.id] });
  }
  // Which uniforms the reminder will include for this learner, and why others are left out.
  const uniformItems = useUniformItems();
  const quals = useQualifications();
  const courses = useQuery({
    queryKey: ["uniforms", "courses", student.id],
    queryFn: async () => {
      const { data } = await supabase.from("student_courses").select("qualification_id").eq("student_id", student.id).eq("status", "active");
      const ids = ((data ?? []) as { qualification_id: string | null }[]).map((r) => r.qualification_id).filter(Boolean) as string[];
      return [...new Set([student.qualification_id, ...ids].filter(Boolean) as string[])];
    },
  });
  const g = (student.gender ?? "").trim().toLowerCase();
  const myGender = g.startsWith("f") ? "female" : g.startsWith("m") ? "male" : null;
  const preview = (uniformItems.data ?? []).map((i) => {
    const ig = i.gender ?? (/^female/i.test(i.name) ? "female" : /^male/i.test(i.name) ? "male" : "all");
    const names = (ids: string[]) => ids.map((id) => quals.data?.find((q) => q.id === id)?.title ?? "a course").join(", ");
    let why = "";
    if (!i.active) why = "switched off (tick “Available to order”)";
    else if (myGender && ig !== "all" && ig !== myGender) why = `for ${ig} learners`;
    else if (!itemAllowed(i, courses.data ?? [])) why = i.audience === "only" ? `only for ${names(i.qualification_ids)}` : `not for ${names(i.qualification_ids)}`;
    const cols = i.colours.filter((c) => { const cg = i.colour_genders?.[c]; return !myGender || !cg || cg === "all" || cg === myGender; });
    return { name: i.colours.length > 1 && cols.length ? `${i.name} (${cols.join(", ")})` : i.name, why };
  });
  const row = (kind: "uniform" | "stationery", title: string, about: string) => (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-800">{title}</div>
        <div className="text-xs text-slate-500">{about}</div>
        <div className="text-xs text-slate-400">{last.data?.[kind] ? `Last sent ${formatDateTime(last.data[kind]!)}` : "Not sent yet"}</div>
      </div>
      <Button size="sm" variant={kind === "uniform" ? "gold" : "outline"} loading={busy === kind} disabled={!student.email || Boolean(busy)} onClick={() => send(kind)}>
        <Mail className="h-4 w-4" /> {kind === "uniform" ? "Send uniform reminder" : "Send stationery reminder"}
      </Button>
    </div>
  );
  return (
    <Card>
      <CardHeader title="Reminders" description="The message is ready – just press send. By email (and SMS / WhatsApp once those are switched on under Communication)." />
      {!student.email && <p className="px-5 pb-2 text-sm text-red-600">No email address on this learner's file.</p>}
      <div className="divide-y divide-slate-100">
        {row("uniform", "Uniform", "The uniforms for their course with pictures, sizes and prices, how to order and the banking details.")}
        {uniformItems.data && (
          <div className="px-5 pb-3 text-xs">
            <div className="text-slate-500">This learner{myGender ? ` (${myGender})` : " (gender not filled in – gets all)"} will get:</div>
            <ul className="mt-1 space-y-0.5">
              {preview.map((p) => (
                <li key={p.name} className={p.why ? "text-slate-400" : "font-medium text-brand-800"}>
                  {p.why ? "✗" : "✓"} {p.name}{p.why && ` – left out: ${p.why}`}
                </li>
              ))}
            </ul>
            {preview.some((p) => p.why && /scrub/i.test(p.name) && !/for (fe)?male learners/.test(p.why)) && (
              <p className="mt-1 text-amber-700">To include it: Inventory &amp; uniforms → Uniform orders → Uniforms &amp; prices → Edit that uniform.</p>
            )}
          </div>
        )}
        {(student as Student & { uniform_token?: string | null }).uniform_token && (
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
            <span className="text-slate-600">Uniform order link (no login needed – also in the uniform reminder):</span>
            <Button size="sm" variant="outline" onClick={async () => {
              const url = `${applicationLink("").replace(/\/$/, "")}/uniform-order/${(student as Student & { uniform_token?: string | null }).uniform_token}`;
              try { await navigator.clipboard.writeText(url); setMsg({ ok: true, text: `Link copied: ${url}` }); } catch { setMsg({ ok: true, text: url }); }
            }}>Copy order link</Button>
          </div>
        )}
        {row("stationery", "Stationery & documents", "The stationery list from System Settings → Institution (2 A4 files, pens… CV and copy of ID).")}
      </div>
      {msg && <p className={cn("px-5 pb-4 text-sm", msg.ok ? "text-brand-700" : "text-red-600")}>{msg.text}</p>}
    </Card>
  );
}

/** Send (again) the "accepted and enrolled" email – for learners registered by hand, or to resend it. */
function AcceptanceEmailButton({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Only for learners registered by hand: learners who applied online get it from their application.
  const fromApplication = useQuery({
    queryKey: ["student-application", student.id],
    queryFn: async () => {
      const { data } = await supabase.from("applications").select("id, reference_number").eq("student_id", student.id).limit(1);
      return (data?.[0] as { id: string; reference_number: string } | undefined) ?? null;
    },
  });
  if (fromApplication.isLoading) return null;
  if (fromApplication.data) return (
    <p className="text-xs text-slate-500">
      This learner applied online, so the acceptance email is sent from their application{" "}
      (<Link to={`/admissions/${fromApplication.data.id}`} className="text-brand-700 hover:underline">{fromApplication.data.reference_number}</Link>).
    </p>
  );
  if (!student.email) return <p className="text-xs text-slate-500">No email address on this learner's file, so no emails can be sent.</p>;
  return <LearnerStatusEmail student={student} onSent={() => queryClient.invalidateQueries({ queryKey: ["email_log_student", student.id] })} busy={busy} setBusy={setBusy} msg={msg} setMsg={setMsg} />;
}

const LEARNER_EMAILS: [string, string, string][] = [
  ["enrolled", "Accepted and enrolled", "Congratulations, student number, class details and enrolment letter."],
  ["provisionally_accepted", "Provisionally accepted", "What is still needed and by when."],
  ["approved", "Approved – next steps", "Class details, documents to sign, uniform and the registration fee."],
  ["submitted", "Registration received", "Thank you – we received the registration and it is in process."],
  ["under_review", "Being reviewed", "The registration is being reviewed."],
  ["rejected", "Not successful", "With the reason."],
];

/** Send a learner registered by hand the same emails applicants get. */
function LearnerStatusEmail({ student, onSent, busy, setBusy, msg, setMsg }: {
  student: Student; onSent: () => void; busy: boolean; setBusy: (b: boolean) => void;
  msg: { ok: boolean; text: string } | null; setMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const [kind, setKind] = useState("enrolled");
  const [reason, setReason] = useState("");
  const [requirements, setRequirements] = useState("");
  const [due, setDue] = useState("");
  const [fee, setFee] = useState("");
  const label = LEARNER_EMAILS.find((k) => k[0] === kind)?.[1] ?? "";
  async function send() {
    const paused = Boolean((student as { messages_paused?: boolean }).messages_paused);
    if (!confirm(`${paused ? "Messages are paused for this learner (existing learner). " : ""}Send the "${label}" email to ${student.email}?`)) return;
    setBusy(true); setMsg(null);
    const r = await sendLoginEmail({
      run: "student-enrolled", student_id: student.id, force: paused, email_status: kind,
      ...(reason.trim() ? { reason: reason.trim() } : {}), ...(requirements.trim() ? { requirements: requirements.trim() } : {}),
      ...(due ? { due } : {}), ...(Number(fee) > 0 ? { fee_owing: Number(fee) } : {}),
    });
    setBusy(false);
    setMsg({ ok: r.ok, text: r.ok ? `"${label}" email sent to ${student.email}.` : /student_id is required|application_id is required/.test(r.message) ? "Redeploy the email function (Application-email) first, then try again." : r.message });
    if (r.ok) { setReason(""); setRequirements(""); setDue(""); setFee(""); }
    onSent();
  }
  const needsFee = kind === "provisionally_accepted" || kind === "approved" || kind === "submitted";
  return (
    <div className="w-full space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="font-medium text-slate-700">Send this learner an email</div>
      <div className="grid gap-1.5">
        {LEARNER_EMAILS.map(([v, t, d]) => (
          <label key={v} className={cn("flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1", kind === v && "bg-white ring-1 ring-brand-200")}>
            <input type="radio" name={`learner-email-${student.id}`} className="mt-1" checked={kind === v} onChange={() => { setKind(v); setMsg(null); }} />
            <span><strong>{t}</strong> <span className="text-xs text-slate-500">– {d}</span></span>
          </label>
        ))}
      </div>
      {kind === "provisionally_accepted" && (
        <>
          <label className="block"><span className="text-xs font-medium text-slate-600">Why provisionally (optional)</span>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Your Grade 12 results are still outstanding." /></label>
          <label className="block"><span className="text-xs font-medium text-slate-600">What is still needed – one item per line *</span>
            <Textarea rows={3} value={requirements} onChange={(e) => setRequirements(e.target.value)} placeholder={"Certified copy of ID\nGrade 12 certificate"} /></label>
          <label className="block"><span className="text-xs font-medium text-slate-600">Needed by (optional)</span>
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="max-w-xs" /></label>
        </>
      )}
      {kind === "rejected" && (
        <label className="block"><span className="text-xs font-medium text-slate-600">Reason (sent to the learner) *</span>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. A Grade 12 certificate is required for this programme." /></label>
      )}
      {needsFee && (
        <label className="block"><span className="text-xs font-medium text-slate-600">Registration fee still owing (optional, R)</span>
          <Input type="number" min="0" step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0 = paid / leave out" className="max-w-xs" /></label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="primary" loading={busy} onClick={send}
          disabled={(kind === "provisionally_accepted" && !requirements.trim()) || (kind === "rejected" && !reason.trim())}>
          <Mail className="h-4 w-4" /> Send “{label}” email
        </Button>
        {msg && <span className={msg.ok ? "text-brand-700" : "text-red-600"}>{msg.text}</span>}
      </div>
    </div>
  );
}
