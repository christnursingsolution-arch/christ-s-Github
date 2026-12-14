import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, CreditCard, FileUp, Paperclip, Send, X } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { cn, payReference } from "@/lib/utils";
import { PublicHeader } from "@/components/layout/PublicHeader";
import { PayOnlineButton } from "@/components/PayOnline";
import { notifyApplicant, payWithPayfast, supabase } from "@/lib/supabase";
import type { InstitutionSettings, Qualification } from "@/lib/types";
import {
  DISABILITY_OPTIONS, EMPLOYMENT_OPTIONS, formatRand, friendlyError, fromSaId, HIGHEST_GRADE_OPTIONS, HOME_LANGUAGES,
  HOW_HEARD_OPTIONS, MODE_LABELS, POPULATION_GROUPS, SA_PROVINCES,
} from "@/lib/utils";

const MAX_MB = 10;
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

const COVERS = [
  { key: "registration_fee", label: "Registration fee" }, { key: "tuition", label: "Tuition / course fees" },
  { key: "uniform", label: "Uniform" }, { key: "books", label: "Books & equipment" }, { key: "other", label: "Other costs" },
] as const;
const MAX_BURSARY_FILES = 6;
const EMPTY_BURSARY = { provider: "", contact_name: "", contact_phone: "", contact_email: "", reference: "", amount: "", notes: "" };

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

function PaymentDetails({ fee, settings, reference, payNow }: { fee: number; settings: InstitutionSettings | null; reference: string; payNow?: { value: boolean; set: (v: boolean) => void } }) {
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
      {settings?.payfast_enabled && (payNow ? (
        <label className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 ${payNow.value ? "border-gold-400 bg-gold-50" : "border-slate-200 bg-white"}`}>
          <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-700" checked={payNow.value} onChange={(e) => payNow.set(e.target.checked)} />
          <span>
            <span className="flex items-center gap-1.5 font-semibold text-brand-900"><CreditCard className="h-4 w-4" /> Pay {formatRand(fee)} online now (card or Instant EFT)</span>
            <span className="block text-xs text-slate-600">When you press Submit, you go straight to PayFast’s secure payment page. No proof of payment needed – the payment is confirmed automatically.</span>
          </span>
        </label>
      ) : (
        <p className="rounded-xl border border-gold-300 bg-gold-50 p-3 font-medium text-brand-900">
          Or pay online by card or Instant EFT – then you don’t need a proof of payment.
        </p>
      ))}
      <p className="text-xs text-slate-500">
        If you have already paid, upload your proof of payment in the Documents section below. Not paid yet? You can still submit your application – we will email you a reminder of what is still needed. Questions? Contact our office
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
  // How the studies are paid: themselves, or a bursary / sponsor
  const [funding, setFunding] = useState<"self" | "bursary">("self");
  // An application with this ID number or email address was already received.
  const [duplicate, setDuplicate] = useState(false);
  const [bursary, setBursary] = useState(EMPTY_BURSARY);
  const [covers, setCovers] = useState<string[]>(["registration_fee", "tuition"]);
  const [bursaryFiles, setBursaryFiles] = useState<File[]>([]);
  const navigate = useNavigate();
  const [qualifications, setQualifications] = useState<Qualification[]>([]);
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [busy, setBusy] = useState(false);
  // Pay the registration fee online (PayFast) straight after submitting.
  const [payNow, setPayNow] = useState(true);
  const [payProblem, setPayProblem] = useState("");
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
  // Proof of payment is never required to submit: the upload is offered when there is a registration fee,
  // and the office reminds the applicant by email if it is still missing.
  const sponsorPaysFee = funding === "bursary" && covers.includes("registration_fee");
  const requiredUploads = UPLOADS.filter((u) => u.key !== "proof-of-payment");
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

  function addBursaryFiles(list: FileList | null) {
    setError("");
    const picked = Array.from(list ?? []);
    const tooBig = picked.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (tooBig) return setError(`"${tooBig.name}" is larger than ${MAX_MB} MB. Please choose a smaller file or a photo.`);
    setBursaryFiles((f) => {
      const next = [...f, ...picked].slice(0, MAX_BURSARY_FILES);
      if (f.length + picked.length > MAX_BURSARY_FILES) setError(`You can attach up to ${MAX_BURSARY_FILES} bursary documents.`);
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (funding === "bursary" && !bursary.provider.trim()) {
      return setError("Please give the name of your bursary or sponsor (in “How will your studies be paid?”).");
    }
    const missingDocs = requiredUploads.filter((u) => !files[u.key]);
    if (missingDocs.length) {
      setShowMissing(true);
      return setError(`Please attach all required documents before submitting. Still missing: ${missingDocs.map((u) => u.label).join("; ")}.`);
    }
    if (!consent) return setError("Please tick the consent box at the bottom of the form.");
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("submit_application", { application: {
        ...values, learning_mode: modeChoice ? values.learning_mode : "face_to_face", consent_given: true,
        ...(funding === "bursary" ? { bursary: { ...bursary, covers } } : {}),
      } });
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
      if (funding === "bursary") {
        for (const [i, file] of bursaryFiles.entries()) {
          const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80);
          const { error: upErr } = await supabase.storage.from("application-files").upload(`${row.id}/bursary/${i + 1}-${safe}`, file);
          if (upErr) uploadProblems.push(`Bursary document “${file.name}”`);
        }
      }
      // Wait for the confirmation email request before possibly leaving for PayFast.
      const goPay = Boolean(settings?.payfast_enabled) && payNow && !sponsorPaysFee && fee > 0 && !files["proof-of-payment"];
      if (goPay) await notifyApplicant(row.id); else notifyApplicant(row.id);
      setDone({ reference: row.reference_number, uploadProblems, fee: sponsorPaysFee ? 0 : fee, idNumber: values.id_number.trim(), paidProof: Boolean(files["proof-of-payment"]) && !uploadProblems.includes(UPLOADS[3].label) });
      if (goPay) {
        // Off to PayFast. If it cannot start, the "Application received" page shows the pay button and banking details.
        const err = await payWithPayfast({ kind: "registration_fee", reference: row.reference_number, id_number: values.id_number.trim() });
        if (err) setPayProblem(`Your application was received, but online payment could not start: ${err}`);
      }
      window.scrollTo({ top: 0 });
    } catch (err) {
      const msg = (err as { message?: string })?.message ?? "";
      const dup = msg.match(/CNS_DUPLICATE_(ID|EMAIL):\s*(.*)/);
      setDuplicate(Boolean(dup));
      setError(dup ? dup[2] : friendlyError(err));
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
                {payProblem && <div className="mb-3"><Alert tone="gold">{payProblem}</Alert></div>}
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
                Complete the form below. Fields marked <span className="text-red-600">*</span> are required. It takes about 10 minutes. Have your documents ready: a certified ID copy, school certificate, proof of residence and, if you have paid already, proof of payment of the registration fee.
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
                    <div className="mb-2 border-b border-gold-300 pb-2">CPD-accredited skills programme{selected.cpd_accredited_by ? ` (${selected.cpd_accredited_by})` : ""}{selected.duration_text ? ` · ${selected.duration_text}` : ""} · theory and practical</div>
                  )}
                  {selected.entry_requirement && (
                    <div className="mb-2 border-b border-gold-300 pb-2">Entry requirement: <strong className="text-brand-900">{selected.entry_requirement}</strong></div>
                  )}
                  {fee > 0 ? (
                    <>Registration fee for this programme: <strong className="text-brand-900">{formatRand(fee)}</strong> <span className="text-gold-700">(non-refundable)</span>. Payment details are in section 6. You can submit your application before paying.</>
                  ) : (
                    <>There is no registration fee for this programme.</>
                  )}
                  {(Number(selected.course_fee) > 0 || Number(selected.monthly_fee) > 0) && (
                    <div className="mt-2 border-t border-gold-300 pt-2">
                      <div className="font-medium text-brand-900">Course fees <span className="font-normal text-gold-800">(excluding the registration fee, paid after you are accepted)</span></div>
                      {Number(selected.course_fee) > 0 && <div>Full fee: <strong className="text-brand-900">{formatRand(selected.course_fee)}</strong></div>}
                      {Number(selected.monthly_fee) > 0 && <div>{Number(selected.course_fee) > 0 ? "Or monthly" : "Monthly"}: <strong className="text-brand-900">{formatRand(selected.monthly_fee)}</strong> per month{selected.monthly_payments ? ` for ${selected.monthly_payments} months` : ""}</div>}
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
              <Field label="First name(s)" required><Input value={values.first_names} onChange={set("first_names")} required capitalize autoComplete="given-name" /></Field>
              <Field label="Surname" required><Input value={values.surname} onChange={set("surname")} required capitalize autoComplete="family-name" /></Field>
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
              <Field label="Street address" className="sm:col-span-2"><Input value={values.address_line1} onChange={set("address_line1")} capitalize autoComplete="address-line1" /></Field>
              <Field label="Suburb"><Input value={values.address_line2} onChange={set("address_line2")} capitalize /></Field>
              <Field label="City / town"><Input value={values.city} onChange={set("city")} capitalize /></Field>
              <Field label="Province">
                <Select value={values.province} onChange={set("province")}><Options items={SA_PROVINCES} /></Select>
              </Field>
              <Field label="Postal code"><Input value={values.postal_code} onChange={set("postal_code")} inputMode="numeric" /></Field>
            </Section>

            <Section n={4} title="Emergency contact">
              <Field label="Full name"><Input value={values.emergency_contact_name} onChange={set("emergency_contact_name")} capitalize /></Field>
              <Field label="Relationship"><Input value={values.emergency_contact_relationship} onChange={set("emergency_contact_relationship")} placeholder="e.g. Mother" /></Field>
              <Field label="Phone number"><Input type="tel" value={values.emergency_contact_phone} onChange={set("emergency_contact_phone")} /></Field>
            </Section>

            <Section n={5} title="Education & background">
              <Field label="Highest grade / qualification passed">
                <Select value={values.highest_grade} onChange={set("highest_grade")}><Options items={HIGHEST_GRADE_OPTIONS} /></Select>
              </Field>
              <Field label="School or institution"><Input value={values.school_name} onChange={set("school_name")} capitalize /></Field>
              <Field label="How did you hear about us?">
                <Select value={values.how_heard} onChange={set("how_heard")}><Options items={HOW_HEARD_OPTIONS} /></Select>
              </Field>
              <Field label="Why do you want to study this programme?" className="sm:col-span-2">
                <Textarea value={values.motivation} onChange={set("motivation")} maxLength={2000} />
              </Field>
            </Section>

            <Section n={6} title="How will your studies be paid?">
              <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
                {([["self", "I (or my family) will pay"], ["bursary", "I have a bursary or sponsor"]] as const).map(([k, l]) => (
                  <label key={k} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-sm font-medium",
                    funding === k ? "border-brand-600 bg-brand-50 text-brand-900" : "border-slate-200 text-slate-700 hover:bg-slate-50")}>
                    <input type="radio" name="funding" checked={funding === k} onChange={() => setFunding(k)} className="h-4 w-4 accent-brand-700" />{l}
                  </label>
                ))}
              </div>
              {funding === "bursary" && <>
                <p className="rounded-xl border border-gold-300 bg-gold-50 p-3 text-sm text-brand-900 sm:col-span-2">
                  <strong>Please note:</strong> when a bursary, sponsor, employer or any other party is involved, the course fees change.
                  The fees shown on this form are for learners who pay themselves. We will confirm the fees that apply to you once we have
                  confirmed the bursary with your sponsor.
                </p>
                <Field label="Name of the bursary or sponsor" required className="sm:col-span-2">
                  <Input value={bursary.provider} onChange={(e) => setBursary((b) => ({ ...b, provider: e.target.value }))} placeholder="e.g. HWSETA, employer or municipality" maxLength={200} />
                </Field>
                <Field label="Contact person at the sponsor"><Input value={bursary.contact_name} onChange={(e) => setBursary((b) => ({ ...b, contact_name: e.target.value }))} capitalize maxLength={200} /></Field>
                <Field label="Their phone number"><Input type="tel" value={bursary.contact_phone} onChange={(e) => setBursary((b) => ({ ...b, contact_phone: e.target.value }))} maxLength={40} /></Field>
                <Field label="Their email address"><Input type="email" value={bursary.contact_email} onChange={(e) => setBursary((b) => ({ ...b, contact_email: e.target.value }))} maxLength={200} /></Field>
                <Field label="Bursary / reference number"><Input value={bursary.reference} onChange={(e) => setBursary((b) => ({ ...b, reference: e.target.value }))} maxLength={100} /></Field>
                <div className="sm:col-span-2">
                  <div className="mb-1.5 text-sm font-medium text-slate-700">What does the bursary pay for?</div>
                  <div className="flex flex-wrap gap-2">
                    {COVERS.map((c) => (
                      <label key={c.key} className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm",
                        covers.includes(c.key) ? "border-brand-600 bg-brand-50 text-brand-900" : "border-slate-200 text-slate-600")}>
                        <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={covers.includes(c.key)}
                          onChange={(e) => setCovers((v) => (e.target.checked ? [...v, c.key] : v.filter((x) => x !== c.key)))} />{c.label}
                      </label>
                    ))}
                  </div>
                </div>
                <Field label="Amount of the bursary (if you know it)"><Input inputMode="decimal" value={bursary.amount} onChange={(e) => setBursary((b) => ({ ...b, amount: e.target.value }))} placeholder="e.g. 15000" maxLength={20} /></Field>
                <Field label="Anything else we should know" className="sm:col-span-2"><Textarea value={bursary.notes} onChange={(e) => setBursary((b) => ({ ...b, notes: e.target.value }))} maxLength={1000} rows={2} /></Field>
                <div className="sm:col-span-2">
                  <div className="mb-1.5 text-sm font-medium text-slate-700">Bursary documents <span className="font-normal text-slate-500">(award letter, contract, sponsor letter… PDF or photo, up to {MAX_BURSARY_FILES} files, max {MAX_MB} MB each)</span></div>
                  {bursaryFiles.length > 0 && (
                    <ul className="mb-2 space-y-1.5">
                      {bursaryFiles.map((f, i) => (
                        <li key={i} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
                          <Paperclip className="h-4 w-4 shrink-0 text-brand-600" /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                          <button type="button" onClick={() => setBursaryFiles((v) => v.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600" aria-label={`Remove ${f.name}`}><X className="h-4 w-4" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {bursaryFiles.length < MAX_BURSARY_FILES && (
                    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/60 p-4 hover:bg-brand-50">
                      <FileUp className="h-5 w-5 shrink-0 text-brand-600" />
                      <span className="text-sm font-medium text-slate-800">{bursaryFiles.length ? "Add another document" : "Tap to choose bursary documents"}</span>
                      <input type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => { addBursaryFiles(e.target.files); e.target.value = ""; }} />
                    </label>
                  )}
                </div>
                {sponsorPaysFee && fee > 0 && <p className="rounded-xl bg-gold-50 p-3 text-sm text-brand-900 sm:col-span-2">Your sponsor pays the registration fee, so you don’t need to pay it now. We will confirm the bursary with your sponsor.</p>}
              </>}
              {/* Banking details: whenever the applicant pays the registration fee themselves */}
              {!sponsorPaysFee && (
                <div className="sm:col-span-2">
                  {fee > 0 ? (
                    <div className="rounded-xl border border-brand-200 p-4">
                      <h3 className="mb-2 font-semibold text-brand-900">{funding === "bursary" ? "Your sponsor does not pay the registration fee – please pay it" : "Pay the registration fee"}</h3>
                      <PaymentDetails fee={fee} settings={settings} reference={payReference(values) || "your name and surname"} payNow={{ value: payNow, set: setPayNow }} />
                    </div>
                  ) : !values.qualification_id ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">Choose your programme at the top of the form to see the registration fee and our banking details.</p>
                  ) : funding === "self" ? (
                    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">There is no registration fee for this programme.</p>
                  ) : null}
                </div>
              )}
            </Section>

            <Section n={7} title="Documents">
              <p className="text-sm text-slate-600 sm:col-span-2">
                Upload a PDF or a clear photo of each document (max {MAX_MB} MB each). Documents marked <span className="text-red-600">*</span> are needed to submit. Proof of payment is optional – you can send it later.
              </p>
              {uploadList.map((u) => {
                const required = u.key !== "proof-of-payment";
                const missing = required && showMissing && !files[u.key];
                return (
                  <label key={u.key} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border border-dashed p-4 sm:col-span-2",
                    files[u.key] ? "border-brand-500 bg-brand-50" : missing ? "border-red-400 bg-red-50" : "border-brand-300 bg-brand-50/60 hover:bg-brand-50")}>
                    {files[u.key] ? <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-600" /> : <FileUp className={cn("h-5 w-5 shrink-0", missing ? "text-red-500" : "text-brand-600")} />}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-slate-800">{u.label} {required ? <span className="text-red-600">*</span> : <span className="font-normal text-slate-500">{sponsorPaysFee ? "(not needed – your sponsor pays)" : "(optional – you can also send it later)"}</span>}</span>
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

            {error && <Alert>{error}{duplicate && <> <Link to="/applicationstatus" className="font-semibold underline">Track my application</Link></>}</Alert>}
            <Button type="submit" variant="gold" className="h-12 w-full text-base" loading={busy}>
              {settings?.payfast_enabled && payNow && !sponsorPaysFee && fee > 0 && !files["proof-of-payment"]
                ? <><CreditCard className="h-4 w-4" /> Submit and pay {formatRand(fee)} online</>
                : <><Send className="h-4 w-4" /> Submit application</>}
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
