import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, GraduationCap } from "lucide-react";
import { Alert, Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { supabase } from "@/lib/supabase";
import { APPLICATION_FORM_PATH, friendlyError } from "@/lib/utils";
import type { Qualification } from "@/lib/types";

/**
 * Public "I want to study" page for adverts and social media.
 * Each platform gets its own link (?src=facebook, ?src=instagram ...) so the lead shows where it came from.
 */
export default function Enquire() {
  const [params] = useSearchParams();
  const source = params.get("src") ?? "website";
  const campaign = params.get("c") ?? "";
  const [courses, setCourses] = useState<Qualification[]>([]);
  const [f, setF] = useState({ name: "", phone: "", email: "", qualification_id: params.get("course") ?? "", message: "", consent: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    document.title = "Study with Christ Nursing Solution Academy";
    supabase.from("qualifications").select("*").eq("is_active", true).order("title").then(({ data }) => setCourses((data ?? []) as Qualification[]));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.consent) return setError("Please tick the box so we may contact you.");
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("submit_lead_enquiry", {
      p_name: f.name, p_phone: f.phone, p_email: f.email, p_qualification_id: f.qualification_id || null,
      p_message: f.message, p_source: source, p_campaign: campaign, p_consent: f.consent,
    });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setDone(true);
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 px-4 py-8">
      <div className="mx-auto max-w-lg">
        <div className="mb-6 flex items-center gap-3 text-white">
          <LogoMark className="h-14 w-14" />
          <div>
            <div className="text-lg font-bold leading-tight">Christ Nursing Solution Academy</div>
            <div className="text-sm text-gold-300">Start your career in care</div>
          </div>
        </div>
        <Card className="p-6">
          {done ? (
            <div className="space-y-4 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-brand-700" />
              <h1 className="text-xl font-bold text-brand-900">Thank you, {f.name.split(" ")[0]}!</h1>
              <p className="text-slate-600">We received your details. One of our representatives will contact you soon.</p>
              <p className="text-sm text-slate-600">Ready now? You can apply straight away:</p>
              <a href={APPLICATION_FORM_PATH}><Button variant="gold" className="w-full"><GraduationCap className="h-4 w-4" /> Apply online now</Button></a>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <h1 className="text-xl font-bold text-brand-900">I want to study</h1>
                <p className="text-sm text-slate-600">Leave your details and one of our representatives will contact you about the course, fees and the next intake.</p>
              </div>
              <Field label="Name and surname" required><Input capitalize value={f.name} onChange={(e) => set("name")(e.target.value)} autoComplete="name" /></Field>
              <Field label="Cellphone / WhatsApp number" required><Input inputMode="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} autoComplete="tel" placeholder="082 123 4567" /></Field>
              <Field label="Email (optional)"><Input type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} autoComplete="email" /></Field>
              <Field label="Which course are you interested in?">
                <Select value={f.qualification_id} onChange={(e) => set("qualification_id")(e.target.value)}>
                  <option value="">I'm not sure yet</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </Select>
              </Field>
              <Field label="Question (optional)"><Textarea rows={2} value={f.message} onChange={(e) => set("message")(e.target.value)} placeholder="e.g. When does the next class start?" /></Field>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" className="mt-1" checked={f.consent} onChange={(e) => set("consent")(e.target.checked)} />
                <span>I agree that Christ Nursing Solution Academy may contact me by phone, WhatsApp, SMS or email about its courses. My details will only be used for this (POPIA).</span>
              </label>
              {error && <Alert>{error}</Alert>}
              <Button type="submit" className="w-full" loading={busy}>Send my details</Button>
              <p className="text-center text-xs text-slate-500">Already sure? <a href={APPLICATION_FORM_PATH} className="font-semibold text-brand-700 hover:underline">Apply online now</a></p>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
