import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileText, GraduationCap, Mail, Search, XCircle } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { ApplicationStatusBadge } from "@/components/StatusBadges";
import { PaymentsPanel, usePayments } from "@/components/PaymentsPanel";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { useOnboardingDocuments } from "@/pages/settings/OnboardingTab";
import { notifyApplicant, sendApplicantEmail, supabase } from "@/lib/supabase";
import type { Application, ApplicationStatus } from "@/lib/types";
import { formatDate, formatRand, friendlyError, fullName, MODE_LABELS } from "@/lib/utils";

const BUCKET = "application-files";

interface EmailLogRow { id: string; email_type: string; to_email: string; subject: string; success: boolean; error: string | null; created_at: string }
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
  const onboardingDocs = useOnboardingDocuments();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const app = useQuery({
    queryKey: ["application", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("applications").select("*").eq("id", id!).single();
      if (error) throw error;
      return data as Application;
    },
  });

  const files = useQuery({
    queryKey: ["application-files", id],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).list(id!);
      if (error) throw error;
      return (data ?? []).filter((f) => f.name && !f.name.startsWith("."));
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
        supabase.from("students").select("id, student_number, first_names, surname").eq("id_number", idNo),
        supabase.from("applications").select("id, reference_number, status").eq("id_number", idNo).neq("id", id!),
      ]);
      return { students: students ?? [], others: others ?? [] };
    },
  });

  useEffect(() => {
    if (app.data) {
      setNotes(app.data.review_notes ?? "");
      setReason(app.data.decision_reason ?? "");
      const match = app.data.group_id ?? groups.data?.find((g) => g.qualification_id === app.data!.qualification_id && g.is_active)?.id;
      if (match && !groupId) setGroupId(match);
    }
  }, [app.data, groups.data]);

  const groupStart = (gid: string) => {
    const g = groups.data?.find((x) => x.id === gid);
    if (!g) return undefined;
    return g.start_date ? `Starts ${formatDate(g.start_date)}${g.orientation_date ? ` · orientation ${formatDate(g.orientation_date)}` : " · no orientation date set yet"}` : "No start date set for this class yet.";
  };

  if (app.isLoading) return <Spinner label="Opening application…" />;
  if (app.error || !app.data) return <Alert>{app.error ? friendlyError(app.error) : "Application not found."}</Alert>;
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
    const update: Record<string, unknown> = { status, review_notes: notes.trim() || null, reviewed_by: user.user?.id, reviewed_at: new Date().toISOString() };
    if (status === "approved") update.group_id = groupId || null;
    if (status === "rejected") update.decision_reason = reason.trim();
    const { error } = await supabase.from("applications").update(update as never).eq("id", a.id);
    setBusy(null);
    if (error) return setError(friendlyError(error));
    await notifyApplicant(a.id);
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
    setBusy("enrol");
    const { data, error } = await supabase.rpc("enrol_application", { _application_id: a.id, _group_id: groupId || null });
    setBusy(null);
    if (error) return setError(friendlyError(error));
    await notifyApplicant(a.id);
    await refresh();
    queryClient.invalidateQueries({ queryKey: ["students"] });
    navigate(`/students/${data as string}`);
  }

  async function openFile(name: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(`${a.id}/${name}`, 60);
    if (error) return setError(friendlyError(error));
    window.open(data.signedUrl, "_blank", "noopener");
  }

  const address = [a.address_line1, a.address_line2, a.city, a.province, a.postal_code].filter(Boolean).join(", ");
  const dup = duplicates.data;

  return (
    <div>
      <PageHeader
        title={fullName(a)}
        description={`Application ${a.reference_number} · received ${formatDate(a.created_at)}`}
        actions={<Link to="/admissions"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> All applications</Button></Link>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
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
            <CardHeader title="Decision" description={a.reviewed_at ? `Last updated ${formatDate(a.reviewed_at)}` : "Not reviewed yet"} />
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
              {(a.status === "submitted" || a.status === "under_review" || a.status === "rejected") && (
                <div className="space-y-3">
                  <Field label="Class offered (sent to the applicant when approved)" hint={groupStart(groupId)}>
                    <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                      <option value="">No class yet – details will follow</option>
                      {groups.data?.filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="primary" onClick={() => setStatus("approved")} loading={busy === "approved"}>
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
                  <Button variant="gold" className="w-full" onClick={enrol} loading={busy === "enrol"} disabled={feeBlocks}>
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
            <PaymentsPanel applicationId={a.id} registrationFeeDue={Number(a.registration_fee_due)} defaultReference={a.id_number} editable={a.status !== "withdrawn"} />
          ) : (
            <p className="px-1 text-xs text-slate-500">Payments for this applicant are now on their learner file.</p>
          )}

          {(a.status === "approved" || a.status === "enrolled") && (
            <Card>
              <CardHeader title="Signed documents" description={signedDeadline ? `Due ${formatDate(signedDeadline)} (uploaded by the applicant on their status page)` : "Choose a class with a start date to set the deadline."} />
              <ul className="divide-y divide-slate-100">
                {(onboardingDocs.data ?? []).filter((d) => d.is_active && d.requires_signature).map((d) => {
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

          <Card>
            <CardHeader title="Emails to applicant" description={a.email ? `Sent automatically to ${a.email}` : "No email address on this application"}
              action={a.email && <Button size="sm" variant="outline" loading={sending} onClick={resendEmail}><Mail className="h-3.5 w-3.5" /> Send email now</Button>} />
            {sendResult && <div className="px-5 pt-4"><Alert tone={sendResult.ok ? "green" : "red"}>{sendResult.message}</Alert></div>}
            {!emails.data?.length ? (
              <p className="px-5 py-4 text-sm text-slate-500">{a.email ? "No emails sent yet." : "The applicant will not receive automatic emails."}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {emails.data.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 px-5 py-3 text-sm">
                    <Mail className={e.success ? "mt-0.5 h-4 w-4 text-brand-600" : "mt-0.5 h-4 w-4 text-red-500"} />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800">{e.subject}</div>
                      <div className="text-xs text-slate-500">{formatDate(e.created_at)} · {e.success ? "Sent" : "Failed"}</div>
                      {!e.success && e.error && <div className="truncate text-xs text-red-600" title={e.error}>{e.error}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Documents uploaded" description="Sent with the application." />
            {files.isLoading ? <Spinner /> : !files.data?.length ? (
              <p className="px-5 py-6 text-sm text-slate-500">No documents were uploaded with this application.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {files.data.filter((f) => !f.name.startsWith("signed-")).map((f) => (
                  <li key={f.name} className="flex items-center justify-between gap-3 px-5 py-3">
                    <span className="flex items-center gap-2 text-sm text-slate-700">
                      <FileText className="h-4 w-4 text-brand-600" /> {FILE_LABELS[f.name.replace(/\.[^.]+$/, "")] ?? f.name}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => openFile(f.name)}><Download className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
