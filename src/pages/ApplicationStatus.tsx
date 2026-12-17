import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Check, Circle, Download, FileUp, Search, X } from "lucide-react";
import { Alert, Button, Field, Input, Spinner } from "@/components/ui";
import { PublicHeader } from "@/components/layout/PublicHeader";
import { supabase } from "@/lib/supabase";
import type { ApplicationStatus as Status, InstitutionSettings, LearningMode } from "@/lib/types";
import { APPLICATION_FORM_PATH, cn, formatDate, formatRand, friendlyError, MODE_LABELS, shortTime, payReference } from "@/lib/utils";
import { institutionFileUrl } from "@/pages/settings/OnboardingTab";
import { PaymentReturnNotice, PayOnlineButton } from "@/components/PayOnline";

export const APPLICATION_STATUS_PATH = "/applicationstatus";

interface Tracked {
  reference_number: string;
  first_names: string;
  surname: string;
  course: string | null;
  learning_mode: LearningMode;
  status: Status;
  submitted_at: string;
  reviewed_at: string | null;
  registration_fee_due: number;
  amount_paid: number;
  student_number: string | null;
  documents: string[];
  decision_reason: string | null;
  onboarding: Onboarding | null;
  provisional?: Provisional | null;
}

interface Provisional {
  upload_key: string;
  reason: string | null;
  requirements: string | null;
  due: string | null;
  uploads: string[];
}

const needsList = (text: string | null) => (text ?? "").split(/\r?\n/).map((l) => l.replace(/^[-*•\s]+/, "").trim()).filter(Boolean);

interface Onboarding {
  upload_key: string;
  class_name: string | null;
  start_date: string | null;
  orientation_date: string | null;
  orientation_time: string | null;
  class_start_time: string | null;
  class_end_time: string | null;
  class_days: string | null;
  venue_address: string | null;
  uniform_info: string | null;
  deadline: string | null;
  documents: { id: string; title: string; description: string | null; file_path: string | null; requires_signature: boolean; submitted: boolean }[];
}

const DOCS: [string, string][] = [
  ["id-copy", "Certified copy of ID / passport"],
  ["school-certificate", "School certificate / latest report"],
  ["proof-of-residence", "Proof of residence"],
  ["proof-of-payment", "Proof of payment"],
];

type StepState = "done" | "current" | "todo" | "failed";

function Step({ state, title, children, last }: { state: StepState; title: string; children?: React.ReactNode; last?: boolean }) {
  return (
    <li className="relative flex gap-4 pb-6">
      {!last && <span className={cn("absolute left-4 top-9 h-[calc(100%-2rem)] w-0.5", state === "done" ? "bg-brand-500" : "bg-slate-200")} />}
      <span className={cn("relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2",
        state === "done" && "border-brand-600 bg-brand-600 text-white",
        state === "current" && "border-gold-500 bg-gold-100 text-gold-700",
        state === "todo" && "border-slate-300 bg-white text-slate-300",
        state === "failed" && "border-red-500 bg-red-500 text-white")}>
        {state === "done" ? <Check className="h-4 w-4" /> : state === "failed" ? <X className="h-4 w-4" /> : <Circle className="h-3 w-3 fill-current" />}
      </span>
      <div className="pt-1">
        <div className={cn("font-semibold", state === "todo" ? "text-slate-400" : "text-brand-900")}>{title}</div>
        {children && <div className="mt-1 text-sm text-slate-600">{children}</div>}
      </div>
    </li>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value) return null;
  return <div><dt className="text-slate-500">{label}</dt><dd className="font-medium text-slate-800">{value}</dd></div>;
}

function NextSteps({ ob, onUploaded }: { ob: Onboarding; onUploaded: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Update 108: documents that are only read here and signed at the academy.
  const [atAcademy, setAtAcademy] = useState<Set<string>>(new Set());
  useEffect(() => {
    supabase.from("onboarding_documents").select("id, sign_at_institution").then(({ data, error }) => {
      if (!error) setAtAcademy(new Set(((data ?? []) as { id: string; sign_at_institution: boolean }[]).filter((d) => d.sign_at_institution).map((d) => d.id)));
    });
  }, []);
  const toSign = ob.documents.filter((d) => d.requires_signature && !atAcademy.has(d.id));
  const outstanding = toSign.filter((d) => !d.submitted).length;

  async function upload(docId: string, file: File | undefined) {
    if (!file) return;
    setError("");
    if (file.size > 10 * 1024 * 1024) return setError(`"${file.name}" is larger than 10 MB. Please upload a smaller file or a photo.`);
    setBusy(docId);
    const ext = (file.name.split(".").pop() || "pdf").toLowerCase();
    const { error } = await supabase.storage.from("application-files").upload(`${ob.upload_key}/signed-${docId}.${ext}`, file);
    setBusy(null);
    if (error) return setError(/exists|duplicate/i.test(error.message) ? "This document was already received. Contact our office if you need to replace it." : friendlyError(error));
    onUploaded();
  }

  const time = (a: string | null, b: string | null) => (a ? `${shortTime(a)}${b ? ` – ${shortTime(b)}` : ""}` : null);
  return (
    <>
      <div className="rounded-2xl border-2 border-brand-300 bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-brand-900">Your class details</h2>
        {ob.class_name || ob.start_date ? (
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <Detail label="Class" value={ob.class_name} />
            <Detail label="Classes start" value={ob.start_date ? formatDate(ob.start_date) : "To be confirmed"} />
            <Detail label="Orientation" value={ob.orientation_date ? `${formatDate(ob.orientation_date)}${ob.orientation_time ? ` at ${shortTime(ob.orientation_time)}` : ""}` : "To be confirmed"} />
            <Detail label="Class times" value={[ob.class_days, time(ob.class_start_time, ob.class_end_time)].filter(Boolean).join(", ")} />
            <div className="sm:col-span-2"><Detail label="Venue" value={ob.venue_address} /></div>
          </dl>
        ) : <p className="mt-2 text-sm text-slate-600">Your class, starting date and orientation date will be confirmed. Our office will let you know, together with the venue.</p>}
        {(ob.class_name || ob.start_date) && (!ob.start_date || !ob.orientation_date) && (
          <p className="mt-4 rounded-xl bg-gold-100 p-3 text-sm text-slate-700"><strong>Please note:</strong> your starting date and orientation date will be confirmed. We will let you know as soon as they are set.</p>
        )}
        {ob.uniform_info && (
          <div className="mt-4 rounded-xl bg-gold-100 p-4 text-sm">
            <div className="font-semibold text-brand-900">Compulsory uniform</div>
            <p className="mt-1 whitespace-pre-line text-slate-700">{ob.uniform_info}</p>
          </div>
        )}
      </div>

      {ob.documents.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="font-semibold text-brand-900">{toSign.length ? "Documents to read, sign and return" : "Documents to read"}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {toSign.length > 0 && <>Download each document marked <strong>Upload signed copy</strong>, sign it and upload the signed copy here (PDF or a clear photo).{ob.deadline && <> Please submit them by <strong className="text-brand-900">{formatDate(ob.deadline)}</strong>.</>} </>}
            {ob.documents.some((d) => atAcademy.has(d.id)) && <>Please <strong>read</strong> the student code of conduct and the terms and conditions before you come. You do <strong>not</strong> sign or upload them now – you will sign them at the academy.</>}
          </p>
          {outstanding > 0 ? <p className="mt-2 text-sm font-medium text-red-700">{outstanding} still to submit. You will receive reminders until we have them.</p>
            : toSign.length > 0 && <p className="mt-2 text-sm font-medium text-brand-700">Thank you – all signed documents received.</p>}
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <ul className="mt-4 space-y-3">
            {ob.documents.map((d) => (
              <li key={d.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-800">{d.title}</div>
                    {d.description && <div className="text-xs text-slate-500">{d.description}</div>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {d.file_path && (
                      <a href={institutionFileUrl(d.file_path)} target="_blank" rel="noopener">
                        <Button size="sm" variant="outline"><Download className="h-4 w-4" /> Download</Button>
                      </a>
                    )}
                    {atAcademy.has(d.id) ? (
                      <span className="flex items-center gap-1 rounded-lg bg-sky-50 px-3 py-1.5 text-sm font-medium text-sky-800 ring-1 ring-sky-200">Read only – you sign it at the academy</span>
                    ) : d.requires_signature && (d.submitted ? (
                      <span className="flex items-center gap-1 rounded-lg bg-brand-100 px-3 py-1.5 text-sm font-medium text-brand-800"><Check className="h-4 w-4" /> Signed copy received</span>
                    ) : (
                      <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg bg-gold-400 px-3 py-1.5 text-sm font-semibold text-brand-950 hover:bg-gold-300", busy && "pointer-events-none opacity-60")}>
                        <FileUp className="h-4 w-4" /> {busy === d.id ? "Uploading…" : "Upload signed copy"}
                        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic" className="hidden" onChange={(e) => upload(d.id, e.target.files?.[0])} />
                      </label>
                    ))}
                  </div>
                </div>
                {!d.file_path && <p className="mt-2 text-xs text-slate-500">This document will be available here soon.</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Provisionally accepted: what is still needed, and a place to upload it. */
function MissingItems({ p, onUploaded }: { p: Provisional; onUploaded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(0);
  const needs = needsList(p.requirements);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    setDone(0);
    const files = Array.from(list);
    const big = files.find((f) => f.size > 10 * 1024 * 1024);
    if (big) return setError(`"${big.name}" is larger than 10 MB. Please upload a smaller file or a photo.`);
    if (p.uploads.length + files.length > 15) return setError("You can upload at most 15 files here. Please contact our office.");
    setBusy(true);
    let ok = 0;
    for (const [i, file] of files.entries()) {
      const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
      const { error } = await supabase.storage.from("application-files").upload(`${p.upload_key}/extra-${Date.now() + i}.${ext}`, file);
      if (error) { setError(/mime|type/i.test(error.message) ? `"${file.name}" is not a PDF or photo.` : friendlyError(error)); break; }
      ok++;
    }
    setBusy(false);
    setDone(ok);
    if (ok) onUploaded();
  }

  return (
    <div className="rounded-2xl border-2 border-gold-300 bg-white p-6 shadow-sm">
      <h2 className="font-semibold text-brand-900">What we still need from you</h2>
      {p.reason && <p className="mt-2 text-sm text-slate-600"><strong>Why provisionally:</strong> {p.reason}</p>}
      {needs.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-sm">
          {needs.map((n, i) => <li key={i} className="flex items-start gap-2"><Circle className="mt-1 h-2.5 w-2.5 shrink-0 fill-gold-500 text-gold-500" /><span className="text-slate-800">{n}</span></li>)}
        </ul>
      )}
      {p.due && <p className="mt-3 text-sm text-slate-700">Please send this by <strong>{formatDate(p.due)}</strong>.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg bg-gold-400 px-4 py-2 text-sm font-semibold text-brand-950 hover:bg-gold-300", busy && "pointer-events-none opacity-60")}>
          <FileUp className="h-4 w-4" /> {busy ? "Uploading…" : "Upload documents"}
          <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic" className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        </label>
        <span className="text-xs text-slate-500">PDF or photo, up to 10 MB each. You can choose several at once.</span>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {done > 0 && <div className="mt-3"><Alert tone="green">Thank you – {done} document{done === 1 ? "" : "s"} received. Our office will check {done === 1 ? "it" : "them"} and let you know.</Alert></div>}
      {p.uploads.length > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-brand-800"><Check className="h-4 w-4" /> You have uploaded {p.uploads.length} document{p.uploads.length === 1 ? "" : "s"} so far.</p>
      )}
    </div>
  );
}

function Progress({ app, settings, onRefresh, payTarget }: { app: Tracked; settings: InstitutionSettings | null; onRefresh: () => void; payTarget: { token?: string; reference?: string; id_number?: string } }) {
  const fee = Number(app.registration_fee_due);
  const owing = Math.max(0, fee - Number(app.amount_paid));
  const s = app.status;
  const reviewedOrLater = ["under_review", "provisionally_accepted", "approved", "rejected", "enrolled"].includes(s);
  const decided = ["approved", "rejected", "enrolled"].includes(s);
  // The "Pay online" button in our emails opens this page at the payment step.
  const payFocus = new URLSearchParams(window.location.search).get("pay") === "1" && owing > 0;
  useEffect(() => {
    if (payFocus) window.setTimeout(() => document.getElementById("pay")?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
  }, [payFocus]);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-slate-600">Hello <strong className="text-brand-900">{app.first_names}</strong>, here is the progress of your application.</p>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">Reference number</dt><dd className="font-mono text-lg font-bold text-brand-900">{app.reference_number}</dd></div>
          <div><dt className="text-slate-500">Course</dt><dd className="font-medium text-slate-800">{app.course ?? "—"}</dd></div>
          <div><dt className="text-slate-500">Learning mode</dt><dd className="text-slate-800">{MODE_LABELS[app.learning_mode]}</dd></div>
          <div><dt className="text-slate-500">Applied on</dt><dd className="text-slate-800">{formatDate(app.submitted_at)}</dd></div>
        </dl>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-5 font-semibold text-brand-900">Application progress</h2>
        <ol>
          <Step state="done" title="Application submitted">Received on {formatDate(app.submitted_at)}.</Step>
          {fee > 0 && (
            <Step state={owing === 0 ? "done" : "current"} title="Registration fee">
              {owing === 0 ? <>Payment of {formatRand(fee)} confirmed by our office.</> : (
                <div id="pay" className={`scroll-mt-6 rounded-xl ${payFocus ? "bg-gold-50 p-3 ring-2 ring-gold-400" : ""}`}>
                  {formatRand(owing)} still to be confirmed (non-refundable).{" "}
                  {app.documents.includes("proof-of-payment") ? "We have your proof of payment and will confirm it soon." : settings?.payfast_enabled ? "Pay online now, or pay by EFT and send us your proof of payment." : "Please pay and send us your proof of payment."}
                  {settings?.payfast_enabled && !app.documents.includes("proof-of-payment") && s !== "rejected" && (
                    <PayOnlineButton className="mt-3" target={{ kind: "registration_fee", ...payTarget }} label={`Pay ${formatRand(owing)} online`} />
                  )}
                  {settings?.account_number && (
                    <span className="mt-1 block text-xs text-slate-500">
                      {settings.bank_name} · {settings.account_name} · Acc {settings.account_number} · Branch {settings.branch_code} · Reference: your name and surname ({payReference(app)})
                    </span>
                  )}
                  <span className="mt-1 block text-xs text-slate-500">
                    Or pay at our office{settings?.physical_address ? `: ${settings.physical_address.replace(/\n/g, ", ")}` : ""} – give your name and surname ({payReference(app)}).
                  </span>
                </div>
              )}
            </Step>
          )}
          <Step state={reviewedOrLater ? (s === "under_review" ? "current" : "done") : "todo"} title="Being reviewed">
            {s === "submitted" ? "Our admissions team will review your application soon." : s === "under_review" ? "Our admissions team is reviewing your application now." : "Review completed."}
          </Step>
          {s === "provisionally_accepted" && (
            <Step state="current" title="Provisionally accepted">
              Good news – your application is <strong className="text-brand-700">provisionally accepted</strong>{app.reviewed_at ? ` (${formatDate(app.reviewed_at)})` : ""}.
              {" "}To be fully accepted, please send us what is listed below{owing > 0 ? <> and pay the registration fee of <strong>{formatRand(owing)}</strong> (see “Registration fee” above – {settings?.payfast_enabled ? "online, " : ""}by EFT or at our office)</> : null}.
            </Step>
          )}
          <Step state={s === "rejected" ? "failed" : decided ? "done" : "todo"} title={s === "rejected" ? "Not successful" : s === "provisionally_accepted" ? "Fully accepted" : "Decision"}>
            {s === "rejected" ? <>Unfortunately your application was not successful this time.{app.decision_reason && <> <strong>Reason:</strong> {app.decision_reason}</>} You are welcome to contact us or apply again for a future intake.</>
              : decided ? <>Congratulations, your application was <strong className="text-brand-700">approved</strong>{app.reviewed_at ? ` on ${formatDate(app.reviewed_at)}` : ""}.</>
              : s === "provisionally_accepted" ? "Once we have everything, you will be fully accepted and receive your class details."
              : "You will be emailed as soon as a decision is made."}
          </Step>
          {s !== "rejected" && (
            <Step last state={s === "enrolled" ? "done" : s === "approved" ? "current" : "todo"} title="Enrolled">
              {s === "enrolled" ? <>Welcome! Your student number is <strong className="font-mono text-brand-900">{app.student_number}</strong>.</>
                : s === "approved" ? "Our office will contact you with the next steps for enrolment." : null}
            </Step>
          )}
        </ol>
      </div>

      {app.provisional && <MissingItems p={app.provisional} onUploaded={onRefresh} />}
      {app.onboarding && <NextSteps ob={app.onboarding} onUploaded={onRefresh} />}

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-3 font-semibold text-brand-900">Documents we received</h2>
        <ul className="space-y-2 text-sm">
          {DOCS.filter(([k]) => k !== "proof-of-payment" || app.documents.includes(k) || (fee > 0 && owing > 0 && !settings?.payfast_enabled)).map(([k, label]) => {
            const got = app.documents.includes(k);
            return (
              <li key={k} className="flex items-center gap-2">
                {got ? <Check className="h-4 w-4 text-brand-600" /> : <X className="h-4 w-4 text-red-500" />}
                <span className={got ? "text-slate-700" : "text-red-600"}>{label}{!got && (app.provisional ? " — not received, you can upload it above" : " — not received, please send it to our office")}</span>
              </li>
            );
          })}
        </ul>
      </div>

      {(settings?.contact_phone || settings?.contact_email) && (
        <p className="text-center text-sm text-slate-500">
          Questions? Contact us{settings.contact_phone && <> on <strong>{settings.contact_phone}</strong></>}{settings.contact_email && <> or <strong>{settings.contact_email}</strong></>} and quote {app.reference_number}.
        </p>
      )}
    </div>
  );
}

interface ThreadItem { id: string; mine: boolean; body: string; subject: string | null; at: string; files: string[] }

/** Messages between the applicant and the office (update 078). */
function ApplicantMessages({ target }: { target: { p_token?: string; p_reference?: string; p_id_number?: string } }) {
  const [items, setItems] = useState<ThreadItem[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => {
    supabase.rpc("application_messages" as never, target as never).then(({ data, error }) => setItems(error ? null : ((data as ThreadItem[] | null) ?? [])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.p_token, target.p_reference, target.p_id_number]);
  if (items === null) return null; // before database update 078
  async function send() {
    setBusy(true); setError(""); setSent(false);
    const { data, error } = await supabase.rpc("post_application_message" as never, { p_body: text, ...target } as never);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setItems((data as ThreadItem[] | null) ?? []);
    setText(""); setSent(true);
  }
  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-brand-900">Messages</h2>
      <p className="text-sm text-slate-600">Have a question about your application? Write to us here – we answer by email, and our answers also show here.</p>
      {items.length > 0 && (
        <div className="mt-4 max-h-96 space-y-3 overflow-y-auto">
          {items.map((m) => (
            <div key={m.id} className={cn("flex", m.mine ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[85%] rounded-2xl px-4 py-2 text-sm", m.mine ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-800")}>
                <div className={cn("mb-1 text-[11px]", m.mine ? "text-brand-100" : "text-slate-500")}>{m.mine ? "You" : "Christ Nursing Solution Academy"} · {formatDate(m.at)}</div>
                <div className="whitespace-pre-wrap break-words">{m.body.replace(/\r/g, "").split(/\nOn .{5,200}wrote:/)[0].trim()}</div>
                {m.files.length > 0 && <div className="mt-1 text-xs opacity-80">Attached: {m.files.join(", ")}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4 space-y-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000}
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" placeholder="Type your message…" />
        {error && <Alert>{error}</Alert>}
        {sent && <Alert tone="green">Thank you – your message was sent to our office.</Alert>}
        <Button variant="primary" onClick={send} loading={busy} disabled={text.trim().length < 2}>Send message</Button>
      </div>
    </section>
  );
}

export default function ApplicationStatus() {
  const [params] = useSearchParams();
  const token = params.get("t");
  const state = useLocation().state as { reference?: string; idNumber?: string } | null;
  const [reference, setReference] = useState(state?.reference ?? params.get("ref") ?? "");
  const [idNumber, setIdNumber] = useState(state?.idNumber ?? "");
  const [app, setApp] = useState<Tracked | null>(null);
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function lookUp(args: { p_token?: string; p_reference?: string; p_id_number?: string }, note = true) {
    setBusy(true);
    setError("");
    const { data, error } = await supabase.rpc("track_application", args);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (!data) return setError(args.p_token
      ? "This tracking link is not valid any more. Please enter your reference number and ID number below."
      : "We could not find an application with that reference number and ID number. Please check both and try again.");
    setApp(data as Tracked);
    // Let the office see that the applicant looked at their application (update 076).
    if (note) void supabase.rpc("note_application_view" as never, args as never).then(() => null, () => null);
  }

  useEffect(() => {
    supabase.from("institution_settings").select("*").maybeSingle().then(({ data }) => setSettings((data as InstitutionSettings | null) ?? null));
    if (token && /^[0-9a-f-]{36}$/i.test(token)) lookUp({ p_token: token });
    else if (state?.reference && state?.idNumber) lookUp({ p_reference: state.reference, p_id_number: state.idNumber }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = () => lookUp(token ? { p_token: token } : { p_reference: app?.reference_number ?? reference, p_id_number: idNumber });

  function submit(e: FormEvent) {
    e.preventDefault();
    lookUp({ p_reference: reference.trim(), p_id_number: idNumber.trim() });
  }

  return (
    <div className="min-h-screen bg-brand-50">
      <PublicHeader subtitle="Application status" />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-5">
        {app ? (
          <>
            <div className="mb-4 empty:hidden"><PaymentReturnNotice /></div>
            <Progress app={app} settings={settings} onRefresh={refresh} payTarget={token ? { token } : { reference: app.reference_number, id_number: idNumber }} />
            <ApplicantMessages target={token ? { p_token: token } : { p_reference: app.reference_number, p_id_number: idNumber }} />
            <div className="mt-6 text-center">
              <Button variant="outline" onClick={refresh} loading={busy}>Refresh</Button>
            </div>
          </>
        ) : busy && !error ? <Spinner /> : (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h1 className="text-xl font-bold text-brand-900">Check your application status</h1>
            <p className="mt-1 text-sm text-slate-600">Enter the reference number from your confirmation email (for example APP2026-0001) and your ID or passport number.</p>
            <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
              <Field label="Reference number" required><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="APP2026-0001" required /></Field>
              <Field label="ID / passport number" required><Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} required /></Field>
              {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
              <div className="sm:col-span-2"><Button type="submit" variant="gold" loading={busy}><Search className="h-4 w-4" /> Check status</Button></div>
            </form>
            <p className="mt-6 text-sm text-slate-500">Haven't applied yet? <Link to={APPLICATION_FORM_PATH} className="font-medium text-brand-700 hover:underline">Apply online</Link></p>
          </div>
        )}
      </main>
    </div>
  );
}
