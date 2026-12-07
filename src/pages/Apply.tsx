import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { feeTotals } from "@/pages/settings/Qualifications";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, FileUp, Send } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/lib/utils";
import { PublicHeader } from "@/components/layout/PublicHeader";
import { PayOnlineButton } from "@/components/PayOnline";
import { notifyApplicant, supabase } from "@/lib/supabase";
import type { InstitutionSettings, Qualification } from "@/lib/types";
import {
  DISABILITY_OPTIONS, EMPLOYMENT_OPTIONS, formatRand, friendlyError, fromSaId, HIGHEST_GRADE_OPTIONS, HOME_LANGUAGES,
  HOW_HEARD_OPTIONS, MODE_LABELS, POPULATION_GROUPS, SA_PROVINCES,
} from "@/lib/utils";

const MAX_MB = 5;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic";
const UPLOADS = [
  { key: "id-copy", label: "Certified copy of ID / passport" },
  { key: "school-certificate", label: "Highest school certificate or latest report" },
  { key: "proof-of-residence", label: "Proof of residence" },
  { key: "proof-of-payment", label: "Proof of payment of the registration fee" },
] as const;

const FIELDS = [
  "first_names", "surname", "id_number", "date_of_birth", "gender", "nationality", "home_language",
  "population_group", "disability", "employment_status", "email", "phone", "alternative_phone",
  "address_line1", "address_line2", "city", "province", "postal_code",
  "emergency_contact_name", "emergency_contact_relationship", "emergency_contact_phone",
  "qualification_id", "learning_mode", "highest_grade", "school_name", "how_heard", "motivation",
] as const;
type Values = Record<(typeof FIELDS)[number], string>;
const EMPTY = { ...Object.fromEntries(FIELDS.map((f) => [f, ""])), learning_mode: "face_to_face" } as Values;

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-800 text-sm font-bold text-gold-400">{n}</span>
        <h2 className="font-semibold text-brand-900">{title}</h2>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}

const Options = ({ items }: { items: string[] }) => (
  <>
    <option value="">Select…</option>
    {items.map((o) => <option key={o}>{o}</option>)}
  </>
);

function PaymentDetails({ fee, settings, reference }: { fee: number; settings: InstitutionSettings | null; reference: string }) {
  const rows: [string, string | null | undefined][] = [
    ["Bank", settings?.bank_name], ["Account name", settings?.account_name], ["Account number", settings?.account_number],
    ["Branch code", settings?.branch_code], ["Account type", settings?.account_type],
  ];
  const hasBank = rows.some(([, v]) => v);
  return (
    <div className="space-y-3 text-sm text-slate-700">
      <p>Amount: <strong className="text-brand-900">{formatRand(fee)}</strong> (non-refundable)</p>
      {hasBank ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-brand-50 p-4">
          {rows.filter(([, v]) => v).flatMap(([k, v]) => [
            <dt key={k + "-label"} className="text-slate-500">{k}</dt>,
            <dd key={k + "-value"} className="font-medium text-slate-900">{v}</dd>,
          ])}
          <dt className="text-slate-500">Payment reference</dt><dd className="font-mono font-semibold text-brand-800">{reference}</dd>
        </dl>
      ) : (
        <p className="rounded-xl bg-brand-50 p-4">Please contact our office{settings?.contact_phone ? ` on ${settings.contact_phone}` : ""} for payment details.</p>
      )}
      {settings?.payment_instructions && <p className="whitespace-pre-wrap">{settings.payment_instructions}</p>}
      {settings?.payfast_enabled && (
        <p className="rounded-xl border border-gold-300 bg-gold-50 p-3 font-medium text-brand-900">
          Or pay online by card or Instant EFT straight after you submit this form – then you don’t need a proof of payment.
        </p>
      )}
      <p className="text-xs text-slate-500">
        {settings?.payfast_enabled ? "If you pay by EFT, pay before submitting this form and" : "Pay before submitting this form, then"} upload your proof of payment in the Documents section below. Questions? Contact our office
        {settings?.contact_phone ? ` on ${settings.contact_phone}` : ""}{settings?.contact_email ? ` or ${settings.contact_email}` : ""}.
      </p>
    </div>
  );
}

export default function Apply() {
  const [searchParams] = useSearchParams();
  const [values, setValues] = useState<Values>(() => ({ ...EMPTY, qualification_id: searchParams.get("course") ?? "" }));
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [consent, setConsent] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const navigate = useNavigate();
  const [qualifications, setQualifications] = useState<Qualification[]>([]);
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ reference: string; uploadProblems: string[]; fee: number; idNumber: string; paidProof: boolean } | null>(null);

  useEffect(() => {
    supabase.from("qualifications").select("*").eq("is_active", true).order("title")
      .then(({ data }) => {
        const list = (data ?? []) as Qualification[];
        setQualifications(list);
        // A course link from the website (?course=...) that is no longer offered: let them choose.
        setValues((v) => (v.qualification_id && !list.some((q) => q.id === v.qualification_id) ? { ...v, qualification_id: "" } : v));
      });
    supabase.from("institution_settings").select("*").maybeSingle()
      .then(({ data }) => setSettings((data as InstitutionSettings | null) ?? null));
  }, []);

  const selected = qualifications.find((q) => q.id === values.qualification_id);
  // Occupational (QCTO) qualifications are face-to-face only; only CPD skills programmes offer a choice.
  const modeChoice = selected?.course_type === "cpd";
  useEffect(() => {
    if (!modeChoice) setValues((v) => (v.learning_mode === "face_to_face" ? v : { ...v, learning_mode: "face_to_face" }));
  }, [modeChoice]);
  const fee = Number(selected?.registration_fee ?? 0);
  // Proof of payment is only needed when the programme has a registration fee.
  // With online payments switched on, it can also be paid by card after submitting.
  const requiredUploads = UPLOADS.filter((u) => u.key !== "proof-of-payment" || (fee > 0 && !settings?.payfast_enabled));
  const uploadList = UPLOADS.filter((u) => u.key !== "proof-of-payment" || fee > 0);

  const set = (k: keyof Values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  function onIdBlur() {
    const { dob, gender, nationality } = fromSaId(values.id_number.trim());
    setValues((v) => ({ ...v, date_of_birth: v.date_of_birth || dob || "", gender: v.gender || gender || "", nationality: v.nationality || nationality || "" }));
  }

  function pickFile(key: string, file: File | undefined) {
    setError("");
    if (file && file.size > MAX_MB * 1024 * 1024) {
      setError(`"${file.name}" is larger than ${MAX_MB} MB. Please choose a smaller file or a photo.`);
      return;
    }
    setFiles((f) => ({ ...f, [key]: file }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const missingDocs = requiredUploads.filter((u) => !files[u.key]);
    if (missingDocs.length) {
      setShowMissing(true);
      return setError(`Please attach all required documents before submitting. Still missing: ${missingDocs.map((u) => u.label).join("; ")}.`);
    }
    if (!consent) return setError("Please tick the consent box at the bottom of the form.");
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("submit_application", { application: { ...values, learning_mode: modeChoice ? values.learning_mode : "face_to_face", consent_given: true } });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { id: string; reference_number: string };

      const uploadProblems: string[] = [];
      for (const u of uploadList) {
        const file = files[u.key];
        if (!file) continue;
        const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
        const { error: upErr } = await supabase.storage.from("application-files").upload(`${row.id}/${u.key}.${ext}`, file);
        if (upErr) uploadProblems.push(u.label);
      }
      notifyApplicant(row.id);
      setDone({ reference: row.reference_number, uploadProblems, fee, idNumber: values.id_number.trim(), paidProof: Boolean(files["proof-of-payment"]) && !uploadProblems.includes(UPLOADS[3].label) });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-brand-50">
      <PublicHeader subtitle="Online application" />

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-5">
        {done ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <CheckCircle2 className="mx-auto h-14 w-14 text-brand-600" />
            <h1 className="mt-4 text-2xl font-bold text-brand-900">Application received</h1>
            <p className="mt-2 text-slate-600">Thank you for applying to Christ Nursing Solution Academy.</p>
            <div className="mx-auto mt-6 max-w-xs rounded-xl border-2 border-dashed border-gold-400 bg-gold-100 px-6 py-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-gold-700">Your reference number</div>
              <div className="mt-1 font-mono text-2xl font-bold text-brand-900">{done.reference}</div>
            </div>
            <p className="mt-4 text-sm text-slate-500">Please save this number (take a screenshot). If you gave an email address, a confirmation has been sent to it, and you will be emailed about the outcome of your application.</p>
            <Button className="mt-5" variant="gold" onClick={() => navigate("/applicationstatus", { state: { reference: done.reference, idNumber: done.idNumber } })}>
              Track my application
            </Button>
            <p className="mt-2 text-xs text-slate-500">You can check your progress any time at <strong>{window.location.origin}/applicationstatus</strong> with your reference number and ID number.</p>
            {done.fee > 0 && !done.paidProof && (
              <div className="mt-6 text-left">
                <h2 className="mb-2 font-semibold text-brand-900">Next step: pay the registration fee</h2>
                {settings?.payfast_enabled && (
                  <div className="mb-4 rounded-xl border border-gold-300 bg-gold-50 p-4">
                    <div className="mb-2 font-medium text-brand-900">Pay now by card or Instant EFT</div>
                    <PayOnlineButton target={{ kind: "registration_fee", reference: done.reference, id_number: done.idNumber }} label={`Pay ${formatRand(done.fee)} online`} />
                  </div>
                )}
                <PaymentDetails fee={done.fee} settings={settings} reference={done.idNumber} />
              </div>
            )}
            {done.uploadProblems.length > 0 && (
              <div className="mt-6 text-left">
                <Alert tone="gold">
                  Your application was saved, but these documents did not upload: <strong>{done.uploadProblems.join(", ")}</strong>.
                  You can bring or send them to our office later — quote your reference number.
                </Alert>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-brand-900">Apply to study with us</h1>
              <p className="mt-1 text-sm text-slate-600">
                Complete the form below. Fields marked <span className="text-red-600">*</span> are required. It takes about 10 minutes. Have your documents ready: a certified ID copy, school certificate, proof of residence and proof of payment of the registration fee.
              </p>
            </div>

            <Section n={1} title="Programme">
              <Field label="Programme you are applying for" required className="sm:col-span-2">
                <Select value={values.qualification_id} onChange={set("qualification_id")} required>
                  <option value="">Select a programme…</option>
                  {qualifications.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </Select>
              </Field>
              {selected && (
                <div className="rounded-xl border border-gold-300 bg-gold-100 px-4 py-3 text-sm sm:col-span-2">
                  {selected.course_type === "cpd" && (
                    <div className="mb-2 border-b border-gold-300 pb-2">CPD-accredited skills programme{selected.cpd_accredited_by ? ` (${selected.cpd_accredited_by})` : ""}{selected.duration_text ? ` · ${selected.duration_text}` : ""}{selected.notional_hours ? ` · ${selected.notional_hours} training hours` : ""}</div>
                  )}
                  {selected.entry_requirement && (
                    <div className="mb-2 border-b border-gold-300 pb-2">Entry requirement: <strong className="text-brand-900">{selected.entry_requirement}</strong></div>
                  )}
                  {fee > 0 ? (
                    <>Registration fee for this programme: <strong className="text-brand-900">{formatRand(fee)}</strong> <span className="text-gold-700">(non-refundable)</span>. It must be paid before you submit — payment details are in section 6.</>
                  ) : (
                    <>There is no registration fee for this programme.</>
                  )}
                  {(Number(selected.course_fee) > 0 || Number(selected.monthly_fee) > 0) && (
                    <div className="mt-2 border-t border-gold-300 pt-2">
                      <div className="font-medium text-brand-900">Course fees (paid after you are accepted)</div>
                      {Number(selected.course_fee) > 0 && <div>Full tuition fee: <strong className="text-brand-900">{formatRand(selected.course_fee)}</strong></div>}
                      {Number(selected.monthly_fee) > 0 && <div>Or monthly: <strong className="text-brand-900">{formatRand(selected.monthly_fee)}</strong> per month{selected.monthly_payments ? ` for ${selected.monthly_payments} months` : ""}</div>}
                      {feeTotals(selected).map((t) => (
                        <div key={t.label} className="text-gold-800">{t.label}: {formatRand(t.excl)} excluding the registration fee · <strong className="text-brand-900">{formatRand(t.incl)}</strong> including it</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {modeChoice ? (
                <Field label="Preferred learning mode" required>
                  <Select value={values.learning_mode} onChange={set("learning_mode")} required>
                    {Object.entries(MODE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </Field>
              ) : (
                <Field label="Learning mode">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                    <strong>{MODE_LABELS.face_to_face}</strong>
                    <span className="block text-xs text-slate-500">{selected ? "This occupational qualification is offered face-to-face only." : "Occupational qualifications are face-to-face only. CPD skills programmes may offer a choice."}</span>
                  </div>
                </Field>
              )}
            </Section>

            <Section n={2} title="Personal details">
              <Field label="First name(s)" required><Input value={values.first_names} onChange={set("first_names")} required autoComplete="given-name" /></Field>
              <Field label="Surname" required><Input value={values.surname} onChange={set("surname")} required autoComplete="family-name" /></Field>
              <Field label="ID or passport number" required><Input value={values.id_number} onChange={set("id_number")} onBlur={onIdBlur} required /></Field>
              <Field label="Date of birth"><Input type="date" value={values.date_of_birth} onChange={set("date_of_birth")} /></Field>
              <Field label="Gender">
                <Select value={values.gender} onChange={set("gender")}><Options items={["Female", "Male", "Other"]} /></Select>
              </Field>
              <Field label="Nationality"><Input value={values.nationality} onChange={set("nationality")} placeholder="e.g. South African" /></Field>
              <Field label="Home language">
                <Select value={values.home_language} onChange={set("home_language")}><Options items={HOME_LANGUAGES} /></Select>
              </Field>
              <Field label="Population group">
                <Select value={values.population_group} onChange={set("population_group")}><Options items={POPULATION_GROUPS} /></Select>
              </Field>
              <Field label="Disability">
                <Select value={values.disability} onChange={set("disability")}><Options items={DISABILITY_OPTIONS} /></Select>
              </Field>
              <Field label="Employment status">
                <Select value={values.employment_status} onChange={set("employment_status")}><Options items={EMPLOYMENT_OPTIONS} /></Select>
              </Field>
            </Section>

            <Section n={3} title="Contact details">
              <Field label="Cellphone number" required><Input type="tel" value={values.phone} onChange={set("phone")} required autoComplete="tel" /></Field>
              <Field label="Alternative number"><Input type="tel" value={values.alternative_phone} onChange={set("alternative_phone")} /></Field>
              <Field label="Email address" className="sm:col-span-2"><Input type="email" value={values.email} onChange={set("email")} autoComplete="email" /></Field>
              <Field label="Street address" className="sm:col-span-2"><Input value={values.address_line1} onChange={set("address_line1")} autoComplete="address-line1" /></Field>
              <Field label="Suburb"><Input value={values.address_line2} onChange={set("address_line2")} /></Field>
              <Field label="City / town"><Input value={values.city} onChange={set("city")} /></Field>
              <Field label="Province">
                <Select value={values.province} onChange={set("province")}><Options items={SA_PROVINCES} /></Select>
              </Field>
              <Field label="Postal code"><Input value={values.postal_code} onChange={set("postal_code")} inputMode="numeric" /></Field>
            </Section>

            <Section n={4} title="Emergency contact">
              <Field label="Full name"><Input value={values.emergency_contact_name} onChange={set("emergency_contact_name")} /></Field>
              <Field label="Relationship"><Input value={values.emergency_contact_relationship} onChange={set("emergency_contact_relationship")} placeholder="e.g. Mother" /></Field>
              <Field label="Phone number"><Input type="tel" value={values.emergency_contact_phone} onChange={set("emergency_contact_phone")} /></Field>
            </Section>

            <Section n={5} title="Education & background">
              <Field label="Highest grade / qualification passed">
                <Select value={values.highest_grade} onChange={set("highest_grade")}><Options items={HIGHEST_GRADE_OPTIONS} /></Select>
              </Field>
              <Field label="School or institution"><Input value={values.school_name} onChange={set("school_name")} /></Field>
              <Field label="How did you hear about us?">
                <Select value={values.how_heard} onChange={set("how_heard")}><Options items={HOW_HEARD_OPTIONS} /></Select>
              </Field>
              <Field label="Why do you want to study this programme?" className="sm:col-span-2">
                <Textarea value={values.motivation} onChange={set("motivation")} maxLength={2000} />
              </Field>
            </Section>

            {fee > 0 && (
              <Section n={6} title="Pay the registration fee">
                <div className="sm:col-span-2"><PaymentDetails fee={fee} settings={settings} reference={values.id_number.trim() || "your ID number"} /></div>
              </Section>
            )}

            <Section n={fee > 0 ? 7 : 6} title="Documents (all required)">
              <p className="text-sm text-slate-600 sm:col-span-2">
                Upload a PDF or a clear photo of each document (max {MAX_MB} MB each). Your application can only be submitted once all documents are attached.
              </p>
              {uploadList.map((u) => {
                const required = requiredUploads.includes(u);
                const missing = required && showMissing && !files[u.key];
                return (
                  <label key={u.key} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border border-dashed p-4 sm:col-span-2",
                    files[u.key] ? "border-brand-500 bg-brand-50" : missing ? "border-red-400 bg-red-50" : "border-brand-300 bg-brand-50/60 hover:bg-brand-50")}>
                    {files[u.key] ? <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-600" /> : <FileUp className={cn("h-5 w-5 shrink-0", missing ? "text-red-500" : "text-brand-600")} />}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-slate-800">{u.label} {required ? <span className="text-red-600">*</span> : <span className="font-normal text-slate-500">(optional – or pay online after submitting)</span>}</span>
                      <span className={cn("block truncate text-xs", missing ? "font-medium text-red-600" : "text-slate-500")}>
                        {files[u.key]?.name ?? (missing ? "Required – tap to choose a file" : "Tap to choose a file")}
                      </span>
                    </span>
                    <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => pickFile(u.key, e.target.files?.[0])} />
                  </label>
                );
              })}
            </Section>


            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <label className="flex items-start gap-3 text-sm text-slate-700">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 rounded accent-brand-700" />
                <span>
                  I confirm that the information I have provided is true and correct, and I consent to Christ Nursing Solution
                  processing my personal information for admission, registration and QCTO reporting purposes, in line with the
                  Protection of Personal Information Act (POPIA).{fee > 0 && " I understand that the registration fee is non-refundable."} <span className="text-red-600">*</span>
                </span>
              </label>
            </div>

            {error && <Alert>{error}</Alert>}
            <Button type="submit" variant="gold" className="h-12 w-full text-base" loading={busy}>
              <Send className="h-4 w-4" /> Submit application
            </Button>
            <p className="text-center text-xs text-slate-500">
              Staff member? <Link to="/login" className="font-medium text-brand-700 hover:underline">Sign in to CNS-IMS</Link>
            </p>
          </form>
        )}
      </main>
    </div>
  );
}
