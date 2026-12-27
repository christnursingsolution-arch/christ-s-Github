import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileSignature, Pencil, Plus, Printer, Save, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { SignaturePad, type SignatureValue } from "@/components/SignaturePad";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { compareLearners } from "@/lib/classLearners";
import { useMyStudent } from "@/lib/portal";
import { localToday } from "@/pages/attendance/DayReport";
import {
  fillFormText, FORM_KIND_LABELS, formsMissing, templateName, useFormTemplates, useSignedForms, WARNING_LEVELS,
  type FormKind, type FormTemplate, type SignedForm,
} from "@/lib/signedForms";
import { cn, formatDate, formatDateTime, friendlyError, fullName } from "@/lib/utils";
import { LetterPage } from "@/components/Letterhead";
import { MySignatureCard } from "@/components/MySignatureCard";
import { useMySignature, type StaffSignature } from "@/lib/staffSignature";
import { signatureUrl } from "@/pages/EnrolmentLetter";
import { usePrintLog } from "@/lib/activity";

const KIND_TONE: Record<FormKind, "green" | "red" | "gold" | "blue" | "slate"> = {
  early_departure: "gold", warning: "red", code_of_conduct: "green", terms: "blue", other: "slate",
};
const RUN_096 = "Run database update 096 in Supabase first (see the README), then forms can be signed.";
const RUN_097 = "Run database update 097 in Supabase first (see the README), then the witness signature can be saved.";
const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/* ------------------------------------------------------------------ list */

function SignedList() {
  const forms = useSignedForms();
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const rows = (forms.data ?? []).filter((f) => (!kind || f.kind === kind)
    && (!search.trim() || `${f.students?.first_names} ${f.students?.surname} ${f.students?.student_number} ${f.title}`.toLowerCase().includes(search.trim().toLowerCase())));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <Input className="w-full max-w-xs" placeholder="Search learner or form…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select className="w-auto" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All forms</option>
          {(Object.keys(FORM_KIND_LABELS) as FormKind[]).map((k) => <option key={k} value={k}>{FORM_KIND_LABELS[k]}</option>)}
        </Select>
      </div>
      {forms.isLoading ? <Spinner /> : forms.error ? <div className="p-4"><Alert>{formsMissing(forms.error) ? RUN_096 : friendlyError(forms.error)}</Alert></div> : !rows.length ? (
        <EmptyState icon={<FileSignature className="h-6 w-6" />} title="No signed forms yet" description="Press “Sign a form” to let a learner sign an early departure form, a warning, the code of conduct or the terms and conditions." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Signed</th><th className="px-4 py-3">Learner</th><th className="px-4 py-3">Form</th><th className="hidden px-4 py-3 md:table-cell">Witness</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((f) => (
                <tr key={f.id} className="hover:bg-brand-50/50">
                  <td className="whitespace-nowrap px-4 py-3"><Link to={`/forms/${f.id}`} className="font-medium text-brand-800 hover:underline">{formatDateTime(f.signed_at)}</Link></td>
                  <td className="px-4 py-3">{f.students ? <><div className="font-medium text-slate-800">{fullName(f.students)}</div><div className="text-xs text-slate-500">{f.students.student_number}</div></> : "—"}</td>
                  <td className="px-4 py-3"><Badge tone={KIND_TONE[f.kind] ?? "slate"}>{FORM_KIND_LABELS[f.kind] ?? "Form"}</Badge> <span className="ml-1 text-slate-700">{f.title}</span></td>
                  <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{f.witness_name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ templates */

function TemplateEditor({ template, onDone }: { template: FormTemplate | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState({ kind: template?.kind ?? "other", title: template?.title ?? "", body: template?.body ?? "", is_active: template?.is_active ?? true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault(); setError(""); setSaving(true);
    const row = { kind: v.kind, title: v.title.trim(), body: v.body.trim(), is_active: v.is_active, updated_at: new Date().toISOString() };
    const { error } = template ? await supabase.from("form_templates").update(row).eq("id", template.id) : await supabase.from("form_templates").insert(row);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["form_templates"] });
    onDone();
  }
  return (
    <form onSubmit={save} className="space-y-4 bg-brand-50/40 p-5">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Form name" required><Input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required /></Field>
        <Field label="Type">
          <Select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as FormKind })}>
            {(Object.keys(FORM_KIND_LABELS) as FormKind[]).map((k) => <option key={k} value={k}>{FORM_KIND_LABELS[k]}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Text the learner signs" hint="Start a line with “- ” for a bullet point. You can use {learner}, {student_number}, {id_number}, {course}, {class} and {today}. Forms already signed keep the text they were signed with.">
        <Textarea rows={10} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={v.is_active} onChange={(e) => setV({ ...v, is_active: e.target.checked })} /> In use (shows when signing)
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="gold" loading={saving}><Save className="h-4 w-4" /> Save form</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function Templates() {
  const templates = useFormTemplates(true);
  const { isAdmin } = useAuth();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader title="Form templates" description="The wording learners sign. Change it any time – forms already signed keep their own text."
        action={isAdmin && editing !== "new" && <Button size="sm" variant="outline" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New form</Button>} />
      {editing === "new" && <TemplateEditor template={null} onDone={() => setEditing(null)} />}
      {templates.isLoading ? <Spinner /> : templates.error ? <div className="p-4"><Alert>{formsMissing(templates.error) ? RUN_096 : friendlyError(templates.error)}</Alert></div> : (
        <ul className="divide-y divide-slate-100">
          {(templates.data ?? []).map((t) => (
            <li key={t.id}>
              {editing === t.id ? <TemplateEditor template={t} onDone={() => setEditing(null)} /> : (
                <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-800">{templateName(t)}</span>{t.doc_type === "letter" ? <Badge tone="blue">Letter</Badge> : <Badge tone={KIND_TONE[t.kind]}>{FORM_KIND_LABELS[t.kind]}</Badge>}{!t.is_active && <Badge>Not in use</Badge>}</div>
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-slate-500">{t.body}</p>
                  </div>
                  {isAdmin && <Button size="sm" variant="outline" onClick={() => setEditing(t.id)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function SignedFormsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "templates" ? "templates" : params.get("tab") === "signature" ? "signature" : "signed";
  return (
    <div>
      <PageHeader title="Forms & signatures" description="Learners sign early departure forms, warnings, the code of conduct and the terms and conditions on the signature pad or on screen."
        actions={<Link to="/forms/new"><Button variant="gold"><FileSignature className="h-4 w-4" /> Sign or print a form / letter</Button></Link>} />
      <div className="mb-6 flex w-fit gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {(["signed", "templates", "signature"] as const).map((t) => (
          <button key={t} onClick={() => setParams(t === "signed" ? {} : { tab: t })}
            className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            {t === "signed" ? "Signed forms" : t === "templates" ? "Form templates" : "My signature"}
          </button>
        ))}
      </div>
      {tab === "signed" ? <SignedList /> : tab === "templates" ? <Templates /> : <MySignatureCard />}
    </div>
  );
}

/* --------------------------------------------------------------- sign */

type Learner = { id: string; first_names: string; surname: string; student_number: string; id_number?: string | null; status: string; qualification_id: string | null; group_id: string | null };

/** Shows the form text with “- ” lines as bullet points. */
export function FormText({ body }: { body: string }) {
  const lines = body.split("\n");
  const out: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => { if (bullets.length) out.push(<ul key={out.length} className="my-1 list-disc space-y-0.5 pl-6">{bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>); bullets = []; };
  for (const l of lines) {
    if (/^\s*[-•]\s+/.test(l)) bullets.push(l.replace(/^\s*[-•]\s+/, ""));
    else { flush(); if (l.trim()) out.push(<p key={out.length} className="my-1">{l}</p>); }
  }
  flush();
  return <div className="text-sm leading-relaxed text-slate-800">{out}</div>;
}

export function SignFormPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, session } = useAuth();
  const templates = useFormTemplates();
  const quals = useQualifications();
  const groups = useGroups();
  const [studentId, setStudentId] = useState(params.get("student") ?? "");
  const [search, setSearch] = useState("");
  const [templateId, setTemplateId] = useState(params.get("template") ?? "");
  const [d, setD] = useState({ date: localToday(), time: nowTime(), reason: "", level: WARNING_LEVELS[1], expected: "", note: "" });
  const [read, setRead] = useState(false);
  const [fv, setFv] = useState<Record<string, string>>({});
  const mySig = useMySignature();
  const [signAgain, setSignAgain] = useState(false);
  const saved = mySig.data && !signAgain ? mySig.data : null;
  useEffect(() => { if (saved) setWitnessSig({ dataUrl: saved.signature, via: "screen" }); }, [saved?.signature]);
  const [witnessSig, setWitnessSig] = useState<SignatureValue | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const learners = useQuery({
    queryKey: ["sign-form-learners"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number, id_number, status, qualification_id, group_id").in("status", ["active", "pending"]).limit(2000);
      if (error) throw error;
      return (data as Learner[]).sort(compareLearners);
    },
  });
  const learner = learners.data?.find((l) => l.id === studentId);
  const template = templates.data?.find((t) => t.id === templateId);
  const found = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (learners.data ?? []).filter((l) => !s || `${l.first_names} ${l.surname} ${l.student_number}`.toLowerCase().includes(s)).slice(0, 50);
  }, [learners.data, search]);

  useEffect(() => { setRead(false); }, [templateId, studentId]);
  useEffect(() => { setFv({}); }, [templateId]);

  const kind = template?.kind;
  const fields = template?.fields ?? [];
  const isLetter = template?.doc_type === "letter";
  const fieldValue = (f: { type: string }, v: string) => (f.type === "date" && v ? formatDate(v) : v.trim());
  const items = (): { label: string; value: string }[] => {
    if (fields.length) return fields.map((f) => ({ label: f.label, value: fieldValue(f, fv[f.label] ?? "") })).filter((i) => i.value);
    if (kind === "early_departure") return [
      { label: "Date", value: formatDate(d.date) }, { label: "Time leaving", value: d.time },
      { label: "Reason for leaving early", value: d.reason.trim() },
    ];
    if (kind === "warning") return [
      { label: "Warning", value: d.level }, { label: "Date of the incident", value: formatDate(d.date) },
      { label: "What happened", value: d.reason.trim() },
      ...(d.expected.trim() ? [{ label: "What is expected from the learner", value: d.expected.trim() }] : []),
    ];
    return d.note.trim() ? [{ label: "Note", value: d.note.trim() }] : [];
  };

  const qual = lookup(quals.data).get(learner?.qualification_id ?? ""), grp = lookup(groups.data).get(learner?.group_id ?? "");
  const ctx = {
    learner: learner ? fullName(learner) : "", student_number: learner?.student_number ?? "", id_number: learner?.id_number ?? "",
    course: qual?.title ?? "", class: grp?.name ?? "", today: formatDate(localToday()),
    // Supervision sentence: only for the Social Auxiliary Worker course.
    supervision: /social\s+auxiliary/i.test(qual?.title ?? "") ? " The learner will be supervised and assessed according to the programme's practical requirements." : "",
    details: items().filter((i) => !/^addressed to/i.test(i.label)).map((i) => `${i.label}: ${i.value}`).join("\n"),
  };
  const filled = template ? fillFormText(template.body, ctx) : "";
  const [printing, setPrinting] = useState(false);
  function printPaper() {
    setError("");
    if (!learner || !template) return setError("Choose the learner and the form.");
    const missing = fields.find((f) => f.required && !(fv[f.label] ?? "").trim());
    if (missing) return setError(`Fill in “${missing.label}”.`);
    setPrinting(true);
    setTimeout(() => { window.print(); setPrinting(false); }, 150);
  }

  async function save(e: FormEvent) {
    e.preventDefault(); setError("");
    if (!learner || !template) return setError("Choose the learner and the form.");
    const missing = fields.find((f) => f.required && !(fv[f.label] ?? "").trim());
    if (missing) return setError(`Fill in “${missing.label}”.`);
    if (!fields.length && (kind === "early_departure" || kind === "warning") && !d.reason.trim()) return setError(kind === "warning" ? "Write what happened." : "Write the reason for leaving early.");
    if (!read) return setError("Tick that the learner has read the form (or that it was read to them).");
    if (!witnessSig) return setError("The supervisor / manager must sign.");
    setSaving(true);
    const q = lookup(quals.data).get(learner.qualification_id ?? ""), g = lookup(groups.data).get(learner.group_id ?? "");
    const { data, error } = await supabase.from("signed_forms").insert({
      student_id: learner.id, template_id: template.id, kind: template.kind, title: templateName(template), body: filled,
      details: { learner: { name: fullName(learner), number: learner.student_number, course: q?.title ?? null, class: g?.name ?? null }, items: items(),
        // Update 158: the leaving time goes on that day's register by itself.
        ...(kind === "early_departure" && !fields.length ? { leave_date: d.date, leave_time: d.time } : {}) },
      signature: null, signed_with: witnessSig.via, witness_signature: witnessSig.dataUrl, witnessed_by: session?.user.id, witness_name: (saved?.full_name ? `${saved.full_name}${saved.job_title ? `, ${saved.job_title}` : ""}` : null) || profile?.full_name || session?.user.email || null,
    }).select("id").single();
    setSaving(false);
    if (error) return setError(/witness_signature/.test(error.message) ? RUN_097 : formsMissing(error) ? RUN_096 : friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["signed_forms"] });
    navigate(`/forms/${data.id}`);
  }

  return (
    <>
    {printing && template && learner && (
      <PaperDoc title={templateName(template)} letter={isLetter} body={filled}
        learner={{ name: fullName(learner), number: learner.student_number, course: qual?.title ?? null, class: grp?.name ?? null }}
        items={isLetter ? items().filter((i) => /^addressed to/i.test(i.label)) : items()} staff={mySig.data ?? null} />
    )}
    <form onSubmit={save} className={printing ? "print:hidden" : ""}>
      <PageHeader title="Forms & letters" description="Choose the learner and the form, let the learner read it, then the learner signs on the signature pad or on screen."
        actions={<Link to="/forms"><Button type="button" variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <div className="space-y-6">
        <Card>
          <CardHeader title="1. Learner and form" />
          <div className="grid gap-4 p-5 lg:grid-cols-2">
            <Field label="Learner" required>
              {learner ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2">
                  <div><div className="font-medium text-slate-900">{fullName(learner)}</div><div className="text-xs text-slate-500">{learner.student_number}</div></div>
                  <Button type="button" size="sm" variant="outline" onClick={() => setStudentId("")}>Change</Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input placeholder="Type a name, surname or student number…" value={search} onChange={(e) => setSearch(e.target.value)} />
                  {learners.isLoading ? <Spinner /> : (
                    <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                      {found.map((l) => (
                        <li key={l.id}><button type="button" onClick={() => setStudentId(l.id)} className="flex w-full justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-brand-50">
                          <span>{l.surname}, {l.first_names}</span><span className="text-xs text-slate-500">{l.student_number}</span></button></li>
                      ))}
                      {!found.length && <li className="px-3 py-2 text-sm text-slate-500">No learner found.</li>}
                    </ul>
                  )}
                </div>
              )}
            </Field>
            <Field label="Form" required>
              <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
                <option value="">Choose a form…</option>
                {templates.data?.map((t) => <option key={t.id} value={t.id}>{templateName(t)}{t.doc_type === "letter" ? " (letter)" : ""}</option>)}
              </Select>
              {templates.error && <div className="mt-2"><Alert>{formsMissing(templates.error) ? RUN_096 : friendlyError(templates.error)}</Alert></div>}
            </Field>
          </div>
        </Card>

        {template && (
          <Card>
            <CardHeader title={`2. ${templateName(template)}`} description={isLetter ? "Fill in the details, check the letter, then print it on the letterhead." : fields.length || kind === "early_departure" || kind === "warning" ? "Fill in the details, then let the learner read the form." : "Let the learner read the form."} />
            <div className="space-y-4 p-5">
              {fields.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {fields.map((f) => (
                    <Field key={f.label} label={f.label} required={f.required} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
                      {f.type === "textarea"
                        ? <Textarea rows={3} value={fv[f.label] ?? ""} onChange={(e) => setFv({ ...fv, [f.label]: e.target.value })} />
                        : <Input type={f.type} value={fv[f.label] ?? ""} onChange={(e) => setFv({ ...fv, [f.label]: e.target.value })} />}
                    </Field>
                  ))}
                </div>
              )}
              {!fields.length && kind === "early_departure" && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Date" required><Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} required /></Field>
                  <Field label="Time leaving" required><Input type="time" value={d.time} onChange={(e) => setD({ ...d, time: e.target.value })} required /></Field>
                  <Field label="Reason for leaving early" required className="sm:col-span-3"><Textarea rows={2} value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} /></Field>
                </div>
              )}
              {!fields.length && kind === "warning" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Warning" required><Select value={d.level} onChange={(e) => setD({ ...d, level: e.target.value })}>{WARNING_LEVELS.map((w) => <option key={w}>{w}</option>)}</Select></Field>
                  <Field label="Date of the incident" required><Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} required /></Field>
                  <Field label="What happened" required className="sm:col-span-2"><Textarea rows={3} value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} /></Field>
                  <Field label="What is expected from the learner" className="sm:col-span-2"><Textarea rows={2} value={d.expected} onChange={(e) => setD({ ...d, expected: e.target.value })} /></Field>
                </div>
              )}
              {!fields.length && kind !== "early_departure" && kind !== "warning" && (
                <Field label="Note (optional)"><Input value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} /></Field>
              )}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><FormText body={filled} /></div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant={isLetter ? "gold" : "outline"} onClick={printPaper} disabled={!learner}><Printer className="h-4 w-4" /> {isLetter ? "Print letter / save as PDF" : "Print to sign on paper"}</Button>
                {!learner && <span className="self-center text-xs text-slate-500">Choose the learner first.</span>}
              </div>
              {!isLetter && <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={read} onChange={(e) => setRead(e.target.checked)} />
                {learner ? `${fullName(learner)} has read this form (or it was read to them) and understands it.` : "The learner has read this form (or it was read to them) and understands it."}
              </label>}
            </div>
          </Card>
        )}


        {template && learner && !isLetter && (
          <Card>
            <CardHeader title={`3. Supervisor / manager signs – ${saved?.full_name || profile?.full_name || "you"}`} description="Only the supervisor / manager signs. Save your signature once under My signature and it is filled in here." />
            <div className="space-y-4 p-5">
              {saved ? (
                <div className="flex flex-wrap items-end gap-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-3"><img src={saved.signature} alt="Saved signature" className="h-20 max-w-[70mm] object-contain" /></div>
                  <div className="text-sm text-slate-600">Your saved signature is used{saved.full_name ? ` (${saved.full_name}${saved.job_title ? `, ${saved.job_title}` : ""})` : ""}.</div>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setSignAgain(true); setWitnessSig(null); }}>Sign by hand instead</Button>
                </div>
              ) : (
                <>
                  <SignaturePad onChange={setWitnessSig} disabled={!read} who={profile?.full_name || "the supervisor / manager"} />
                  {mySig.data === null && <p className="text-xs text-slate-500">Tip: save your signature once under Forms &amp; signatures → My signature, then it is filled in for you.</p>}
                </>
              )}
              {!read && <p className="text-sm text-gold-700">Tick that the learner has read the form (or that it was read to them) first.</p>}
              <Button type="submit" variant="gold" loading={saving} disabled={!witnessSig || !read}><Save className="h-4 w-4" /> Save form</Button>
            </div>
          </Card>
        )}
      </div>
    </form>
    </>
  );
}

/** A form to sign on paper, or a letter on the letterhead – shown only when printing. */
function PaperDoc({ title, letter, body, learner, items, staff }: {
  title: string; letter: boolean; body: string; items: { label: string; value: string }[]; staff: StaffSignature | null;
  learner: { name: string; number: string; course: string | null; class: string | null };
}) {
  const st = useInstitutionSettings().data;
  const name = st?.institution_name || "Christ Nursing Solution Academy";
  const sig = signatureUrl(st?.letter_signature_path ?? null);
  return (
    <div className="hidden print:block">
    <LetterPage>
      {letter ? (
        <>
          <div className="mt-6 flex justify-between text-sm"><span>{items.map((i) => i.value).join(", ")}</span><span>{formatDate(localToday())}</span></div>
          <div className="mt-1 text-xs text-slate-500">Ref: {title.split(" ")[0]} · {learner.number}</div>
          <div className="mt-6 leading-relaxed"><FormText body={body} /></div>
          {staff ? <img src={staff.signature} alt="Signature" className="my-2 max-h-28 max-w-[75mm]" />
            : sig ? <img src={sig} alt="Stamp and signature" className="my-2 max-h-36 max-w-[85mm]" /> : <div className="mt-16" />}
          <div className="w-72 border-t border-slate-500 pt-1">
            <div className="text-sm font-semibold">{staff?.full_name || st?.letter_signatory || "Management"}</div>
            <div className="text-xs text-slate-600">{staff?.job_title ? `${staff.job_title}, ` : ""}{name}</div>
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-5 text-xl font-bold text-brand-900">{title}</h1>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            <dt className="text-slate-500">Learner</dt><dd className="font-medium">{learner.name}</dd>
            <dt className="text-slate-500">Student number</dt><dd>{learner.number}</dd>
            {learner.course && <><dt className="text-slate-500">Course</dt><dd>{learner.course}</dd></>}
            {learner.class && <><dt className="text-slate-500">Class</dt><dd>{learner.class}</dd></>}
            {items.map((i) => <Fragment key={i.label}><dt className="text-slate-500">{i.label}</dt><dd className="whitespace-pre-wrap">{i.value}</dd></Fragment>)}
          </dl>
          <div className="mt-5 rounded-lg border border-slate-200 p-4"><FormText body={body} /></div>
          <div className="mt-10 grid max-w-[95mm] gap-10">
            <div>
              <div className="flex h-16 items-end border-b border-slate-500">{staff && <img src={staff.signature} alt="Signature" className="max-h-full max-w-full object-contain object-left-bottom" />}</div>
              <div className="mt-1 text-xs text-slate-500">Signature of supervisor / manager</div>
              <div className="mt-3 text-xs text-slate-500">Date: {formatDate(localToday())}</div>
              <div className="mt-1 text-xs text-slate-500">Name: {staff?.full_name ? `${staff.full_name}${staff.job_title ? `, ${staff.job_title}` : ""}` : "____________________"}</div>
            </div>
          </div>
        </>
      )}
      <p className="mt-10 text-center text-[10px] text-slate-400">{title} · printed {formatDate(localToday())}</p>
    </LetterPage>
    </div>
  );
}

/* --------------------------------------------------------------- view */

export function SignedFormView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const form = useQuery({
    queryKey: ["signed_form", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("signed_forms").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as SignedForm | null;
    },
  });
  usePrintLog(form.data ? { type: "signed_form", id: form.data.id, label: `${form.data.title} – ${form.data.details?.learner?.name ?? "learner"}${form.data.details?.learner?.number ? ` (${form.data.details.learner.number})` : ""}` } : null);
  if (form.isLoading) return <Spinner label="Opening the form…" />;
  if (form.error) return <Alert>{friendlyError(form.error)}</Alert>;
  const f = form.data;
  if (!f) return <Alert>This signed form was not found, or you may not see it.</Alert>;
  const who = f.details?.learner;
  const staff = hasRole("super_admin", "admin", "facilitator");

  async function remove() {
    if (!confirm("Delete this signed form for good? Only do this if it was signed by mistake.")) return;
    const { error } = await supabase.from("signed_forms").delete().eq("id", id!);
    if (error) return alert(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["signed_forms"] });
    navigate(staff ? "/forms" : "/my-forms");
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        <Button variant="outline" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4" /> Back</Button>
        <Button variant="gold" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
        {hasRole("super_admin") && <Button variant="outline" className="text-red-600 hover:bg-red-50" onClick={remove}><Trash2 className="h-4 w-4" /> Delete</Button>}
      </div>
      <LetterPage>
        <h1 className="text-xl font-bold text-brand-900">{f.title}</h1>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="text-slate-500">Learner</dt><dd className="font-medium">{who?.name ?? "—"}</dd>
          <dt className="text-slate-500">Student number</dt><dd>{who?.number ?? "—"}</dd>
          {who?.course && <><dt className="text-slate-500">Course</dt><dd>{who.course}</dd></>}
          {who?.class && <><dt className="text-slate-500">Class</dt><dd>{who.class}</dd></>}
          {(f.details?.items ?? []).map((i) => <Fragment key={i.label}><dt className="text-slate-500">{i.label}</dt><dd className="whitespace-pre-wrap">{i.value}</dd></Fragment>)}
        </dl>
        <div className="mt-5 rounded-lg border border-slate-200 p-4"><FormText body={f.body} /></div>
        <div className={cn("mt-6 grid gap-6", f.signature ? "sm:grid-cols-2 print:grid-cols-2" : "max-w-[95mm]")}>
          {f.signature && (
            <div>
              <div className="flex h-28 items-end border-b border-slate-400"><img src={f.signature} alt="Learner's signature" className="max-h-full max-w-full object-contain object-left-bottom" /></div>
              <div className="mt-1 text-xs text-slate-500">Signature of learner · {who?.name}</div>
            </div>
          )}
          <div className="flex flex-col justify-end">
            <div className="flex h-28 items-end border-b border-slate-400">{f.witness_signature && <img src={f.witness_signature} alt="Signature" className="max-h-full max-w-full object-contain object-left-bottom" />}</div>
            <div className="mt-1 text-xs text-slate-500">Supervisor / manager: {f.witness_name ?? "—"}</div>
            <div className="text-xs text-slate-500">Signed {formatDateTime(f.signed_at)}</div>
          </div>
        </div>
        <p className="mt-8 text-center text-[10px] text-slate-400">Signed electronically in CNS-IMS · form reference {f.id.slice(0, 8).toUpperCase()}</p>
      </LetterPage>
    </div>
  );
}

/* ------------------------------------------------- learner file & portal */

export function SignedFormsPanel({ studentId, canSign }: { studentId: string; canSign: boolean }) {
  const forms = useSignedForms(studentId);
  if (forms.error && formsMissing(forms.error)) return null;
  return (
    <Card>
      <CardHeader title="Signed forms" description="Early departures, warnings, code of conduct, terms and conditions."
        action={canSign && <Link to={`/forms/new?student=${studentId}`}><Button size="sm" variant="outline"><FileSignature className="h-4 w-4" /> Sign or print a form / letter</Button></Link>} />
      {forms.isLoading ? <Spinner /> : !forms.data?.length ? <p className="px-5 py-4 text-sm text-slate-500">No forms signed yet.</p> : (
        <ul className="divide-y divide-slate-100">
          {forms.data.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 px-5 py-3">
              <div className="min-w-0"><Link to={`/forms/${f.id}`} className="font-medium text-brand-800 hover:underline">{f.title}</Link><div className="text-xs text-slate-500">{formatDateTime(f.signed_at)}</div></div>
              <Badge tone={KIND_TONE[f.kind] ?? "slate"}>{FORM_KIND_LABELS[f.kind] ?? "Form"}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function MySignedForms() {
  const me = useMyStudent();
  return (
    <div>
      <PageHeader title="My signed forms" description="Forms you signed at the academy. Open one to read or print it." />
      {me.isLoading ? <Spinner /> : !me.data ? <Alert tone="gold">Your login is not linked to a learner file yet. Please contact the office.</Alert> : <SignedFormsPanel studentId={me.data.id} canSign={false} />}
    </div>
  );
}
