import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, FileUp, Send } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { supabase } from "@/lib/supabase";
import type { Qualification } from "@/lib/types";
import {
  DISABILITY_OPTIONS, EMPLOYMENT_OPTIONS, friendlyError, fromSaId, HIGHEST_GRADE_OPTIONS, HOME_LANGUAGES,
  HOW_HEARD_OPTIONS, MODE_LABELS, POPULATION_GROUPS, SA_PROVINCES,
} from "@/lib/utils";

const MAX_MB = 5;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic";
const UPLOADS = [
  { key: "id-copy", label: "Certified copy of ID / passport" },
  { key: "school-certificate", label: "Highest school certificate or latest report" },
  { key: "proof-of-residence", label: "Proof of residence" },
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

export default function Apply() {
  const [values, setValues] = useState<Values>(EMPTY);
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [consent, setConsent] = useState(false);
  const [qualifications, setQualifications] = useState<Qualification[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ reference: string; uploadProblems: string[] } | null>(null);

  useEffect(() => {
    supabase.from("qualifications").select("*").eq("is_active", true).order("title")
      .then(({ data }) => setQualifications((data ?? []) as Qualification[]));
  }, []);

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
    if (!consent) return setError("Please tick the consent box at the bottom of the form.");
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("submit_application", { application: { ...values, consent_given: true } });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { id: string; reference_number: string };

      const uploadProblems: string[] = [];
      for (const u of UPLOADS) {
        const file = files[u.key];
        if (!file) continue;
        const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
        const { error: upErr } = await supabase.storage.from("application-files").upload(`${row.id}/${u.key}.${ext}`, file);
        if (upErr) uploadProblems.push(u.label);
      }
      setDone({ reference: row.reference_number, uploadProblems });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-brand-50">
      <header className="bg-gradient-to-r from-brand-900 via-brand-800 to-brand-700 text-white">
        <div className="mx-auto flex max-w-3xl items-center gap-4 px-5 py-6">
          <LogoMark className="h-12 w-12 shrink-0" />
          <div>
            <div className="font-bold tracking-wide">CHRIST NURSING SOLUTION</div>
            <div className="text-sm text-gold-300">Online application</div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-5">
        {done ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <CheckCircle2 className="mx-auto h-14 w-14 text-brand-600" />
            <h1 className="mt-4 text-2xl font-bold text-brand-900">Application received</h1>
            <p className="mt-2 text-slate-600">Thank you for applying to Christ Nursing Solution.</p>
            <div className="mx-auto mt-6 max-w-xs rounded-xl border-2 border-dashed border-gold-400 bg-gold-100 px-6 py-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-gold-700">Your reference number</div>
              <div className="mt-1 font-mono text-2xl font-bold text-brand-900">{done.reference}</div>
            </div>
            <p className="mt-4 text-sm text-slate-500">Please save this number (take a screenshot). Our office will contact you about the outcome of your application.</p>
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
                Complete the form below. Fields marked <span className="text-red-600">*</span> are required. It takes about 10 minutes.
              </p>
            </div>

            <Section n={1} title="Programme">
              <Field label="Programme you are applying for" required className="sm:col-span-2">
                <Select value={values.qualification_id} onChange={set("qualification_id")} required>
                  <option value="">Select a programme…</option>
                  {qualifications.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </Select>
              </Field>
              <Field label="Preferred learning mode" required>
                <Select value={values.learning_mode} onChange={set("learning_mode")} required>
                  {Object.entries(MODE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </Field>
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

            <Section n={6} title="Documents (optional)">
              <p className="text-sm text-slate-600 sm:col-span-2">
                Upload a PDF or a clear photo of each document (max {MAX_MB} MB each). If you don't have them now, you can submit them to our office later.
              </p>
              {UPLOADS.map((u) => (
                <label key={u.key} className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/60 p-4 hover:bg-brand-50 sm:col-span-2">
                  <FileUp className="h-5 w-5 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-800">{u.label}</span>
                    <span className="block truncate text-xs text-slate-500">{files[u.key]?.name ?? "Tap to choose a file"}</span>
                  </span>
                  <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => pickFile(u.key, e.target.files?.[0])} />
                </label>
              ))}
            </Section>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <label className="flex items-start gap-3 text-sm text-slate-700">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 rounded accent-brand-700" />
                <span>
                  I confirm that the information I have provided is true and correct, and I consent to Christ Nursing Solution
                  processing my personal information for admission, registration and QCTO reporting purposes, in line with the
                  Protection of Personal Information Act (POPIA). <span className="text-red-600">*</span>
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
