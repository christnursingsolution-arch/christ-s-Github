import { fileNameOf, logActivity, usePrintLog } from "@/lib/activity";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileUp, Pencil, Plus, Printer, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea, type BadgeTone } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { ComplianceDocument, QualificationAccreditation } from "@/lib/types";
import { cn, formatDate, friendlyError } from "@/lib/utils";

export const COMPLIANCE_BUCKET = "compliance-files";
const CATEGORIES = ["Accreditation", "Legal & tax", "Premises", "Health & safety", "Policies", "Teaching & learning", "Other"];

// ---------------------------------------------------------------------
// Status rules
// ---------------------------------------------------------------------
export type ComplianceStatus = "valid" | "expiring" | "expired" | "missing" | "optional";
const STATUS: Record<ComplianceStatus, { label: string; tone: BadgeTone }> = {
  valid: { label: "In order", tone: "green" },
  expiring: { label: "Expires soon", tone: "gold" },
  expired: { label: "Expired", tone: "red" },
  missing: { label: "Missing", tone: "red" },
  optional: { label: "Optional – not uploaded", tone: "slate" },
};

const todayIso = () => new Date().toISOString().slice(0, 10);
const daysUntil = (iso: string) => Math.round((Date.parse(iso) - Date.parse(todayIso())) / 86400000);

export function complianceStatus(o: { hasFile: boolean; required: boolean; expiry: string | null; hasExpiry: boolean }, warnDays: number): ComplianceStatus {
  if (!o.hasFile) return o.required ? "missing" : "optional";
  if (o.hasExpiry) {
    if (!o.expiry) return "expiring"; // a date is needed to stay in order
    const d = daysUntil(o.expiry);
    if (d < 0) return "expired";
    if (d <= warnDays) return "expiring";
  }
  return "valid";
}

export function ComplianceStatusBadge({ status, expiry, hasExpiry }: { status: ComplianceStatus; expiry?: string | null; hasExpiry?: boolean }) {
  let label = STATUS[status].label;
  if (status === "expiring" && hasExpiry && !expiry) label = "No expiry date";
  else if ((status === "expiring" || status === "expired") && expiry) {
    const d = daysUntil(expiry);
    label = d < 0 ? `Expired ${Math.abs(d)} day${Math.abs(d) === 1 ? "" : "s"} ago` : d === 0 ? "Expires today" : `Expires in ${d} day${d === 1 ? "" : "s"}`;
  }
  return <Badge tone={STATUS[status].tone}>{label}</Badge>;
}

export async function openComplianceFile(path: string, label?: string) {
  const { data, error } = await supabase.storage.from(COMPLIANCE_BUCKET).createSignedUrl(path, 120);
  if (error) return alert(friendlyError(error));
  logActivity("download", "compliance_document", path, label || fileNameOf(path));
  window.open(data.signedUrl, "_blank", "noopener");
}

export async function uploadComplianceFile(folder: string, label: string, file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error("The file is larger than 20 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
  const safe = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document";
  const path = `${folder}/${safe}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(COMPLIANCE_BUCKET).upload(path, file);
  if (error) throw error;
  return path;
}

function FilePicker({ label, file, setFile, current }: { label: string; file: File | null; setFile: (f: File | null) => void; current?: string | null }) {
  return (
    <Field label={current ? `Replace ${label}` : `Upload ${label}`} hint="PDF, Word or a photo. Max 20 MB.">
      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-brand-50">
        <FileUp className="h-4 w-4 shrink-0 text-brand-600" />
        <span className="truncate">{file ? file.name : "Choose file…"}</span>
        <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
    </Field>
  );
}

function ViewButton({ path, label }: { path: string | null; label?: string }) {
  if (!path) return null;
  return <Button type="button" size="sm" variant="outline" className="print:hidden" onClick={() => openComplianceFile(path, label)}><Download className="h-3.5 w-3.5" /> View</Button>;
}

// ---------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------
function useComplianceDocuments() {
  return useQuery({
    queryKey: ["compliance_documents"],
    queryFn: async () => {
      const { data, error } = await supabase.from("compliance_documents").select("*").order("sort_order").order("title");
      if (error) throw error;
      return data as ComplianceDocument[];
    },
  });
}

function useCourseAccreditations() {
  return useQuery({
    queryKey: ["qualification_accreditations"],
    queryFn: async () => {
      const { data, error } = await supabase.from("qualification_accreditations").select("*");
      if (error) throw error;
      return data as QualificationAccreditation[];
    },
  });
}

// ---------------------------------------------------------------------
// Provider accreditation
// ---------------------------------------------------------------------
function ProviderCard({ warnDays }: { warnDays: number }) {
  const settings = useInstitutionSettings();
  const isManagement = useAuth().hasRole("super_admin");
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ body: "QCTO", type: "", number: "", start: "", expiry: "", warn: "60", alerts: true });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const st = settings.data;

  useEffect(() => {
    if (st) setForm({
      body: st.accreditation_body || "QCTO", type: st.accreditation_type ?? "", number: st.accreditation_number ?? "", start: st.accreditation_start_date ?? "",
      expiry: st.accreditation_expiry_date ?? "", warn: String(st.compliance_warning_days ?? 60), alerts: st.compliance_alerts_enabled ?? true,
    });
  }, [st, editing]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const letter = file ? await uploadComplianceFile("accreditation", "provider-accreditation-letter", file) : st?.accreditation_letter_path ?? null;
      const { error } = await supabase.from("institution_settings").update({
        accreditation_body: form.body.trim() || "QCTO", accreditation_type: form.type.trim() || null, accreditation_number: form.number.trim() || null,
        accreditation_start_date: form.start || null, accreditation_expiry_date: form.expiry || null, accreditation_letter_path: letter,
        compliance_warning_days: Math.min(365, Math.max(1, Number(form.warn || 60))), compliance_alerts_enabled: form.alerts,
      } as never).eq("id", true);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
      setFile(null);
      setEditing(false);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  if (settings.isLoading) return <Card><Spinner /></Card>;
  const status = complianceStatus({ hasFile: Boolean(st?.accreditation_letter_path), required: true, expiry: st?.accreditation_expiry_date ?? null, hasExpiry: true }, warnDays);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Card>
      <CardHeader title="Institution accreditation" description={st?.accreditation_type ? `Accredited as: ${st.accreditation_type}` : "Your institution's accreditation."}
        action={!editing && isManagement && <Button size="sm" variant="outline" className="print:hidden" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>} />
      {editing ? (
        <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Accredited by"><Input value={form.body} onChange={set("body")} /></Field>
          <Field label="Accredited as"><Input value={form.type} onChange={set("type")} placeholder="e.g. Assessment Centre (AC) / Skills development provider (SDP)" /></Field>
          <Field label="Accreditation number"><Input value={form.number} onChange={set("number")} placeholder="e.g. 03-QCTO/AC-…" /></Field>
          <FilePicker label="accreditation letter" file={file} setFile={setFile} current={st?.accreditation_letter_path} />
          <Field label="Accredited from"><Input type="date" value={form.start} onChange={set("start")} /></Field>
          <Field label="Accreditation expires"><Input type="date" value={form.expiry} onChange={set("expiry")} /></Field>
          <Field label="Warn me this many days before expiry"><Input type="number" min={1} max={365} value={form.warn} onChange={set("warn")} /></Field>
          <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={form.alerts} onChange={(e) => setForm((f) => ({ ...f, alerts: e.target.checked }))} />
            <span>Email the office (your contact email under Institution & banking) when an accreditation or document is about to expire – {form.warn} and 30 days before, 7 days before, on the day, and every Monday while it stays expired.</span>
          </label>
          {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <Button type="submit" variant="gold" loading={saving}>Save</Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Info label="Accredited by">{st?.accreditation_body || "QCTO"}</Info>
          <Info label="Accreditation number">{st?.accreditation_number || <span className="text-red-600">Not captured</span>}</Info>
          <Info label="Valid">{st?.accreditation_start_date || st?.accreditation_expiry_date ? `${formatDate(st?.accreditation_start_date)} – ${formatDate(st?.accreditation_expiry_date)}` : <span className="text-red-600">Dates not captured</span>}</Info>
          <Info label="Letter & status">
            <div className="flex flex-wrap items-center gap-2">
              <ComplianceStatusBadge status={status} expiry={st?.accreditation_expiry_date} hasExpiry />
              <ViewButton path={st?.accreditation_letter_path ?? null} label="Accreditation letter" />
            </div>
          </Info>
        </div>
      )}
    </Card>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 font-medium text-slate-800">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Course accreditations
// ---------------------------------------------------------------------
function CourseForm({ qualificationId, title, current, onDone }: { qualificationId: string; title: string; current: QualificationAccreditation | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    number: current?.accreditation_number ?? "", start: current?.start_date ?? "", expiry: current?.expiry_date ?? "",
    capacity: current?.learner_capacity != null ? String(current.learner_capacity) : "", sites: current?.delivery_sites ?? "", notes: current?.notes ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const letter = file ? await uploadComplianceFile("accreditation", `course-${title}`, file) : current?.letter_path ?? null;
      const { error } = await supabase.from("qualification_accreditations").upsert({
        qualification_id: qualificationId, accreditation_number: form.number.trim() || null, start_date: form.start || null,
        expiry_date: form.expiry || null, learner_capacity: form.capacity ? Number(form.capacity) : null,
        delivery_sites: form.sites.trim() || null, notes: form.notes.trim() || null, letter_path: letter,
      } as never, { onConflict: "qualification_id" });
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["qualification_accreditations"] });
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Accreditation / programme number"><Input value={form.number} onChange={set("number")} /></Field>
      <Field label="Accredited from"><Input type="date" value={form.start} onChange={set("start")} /></Field>
      <Field label="Accreditation expires"><Input type="date" value={form.expiry} onChange={set("expiry")} /></Field>
      <Field label="Learner capacity" hint="Maximum learners you are approved for."><Input type="number" min={0} value={form.capacity} onChange={set("capacity")} /></Field>
      <Field label="Delivery site(s)"><Input value={form.sites} onChange={set("sites")} placeholder="e.g. Main institution site" /></Field>
      <FilePicker label="letter (only if different from the main letter)" file={file} setFile={setFile} current={current?.letter_path} />
      <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Input value={form.notes} onChange={set("notes")} /></Field>
      {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit" variant="gold" loading={saving}>Save</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function CoursesCard({ warnDays }: { warnDays: number }) {
  const settings = useInstitutionSettings();
  const providerLetter = settings.data?.accreditation_letter_path ?? null;
  const quals = useQualifications();
  const accs = useCourseAccreditations();
  const [editing, setEditing] = useState<string | null>(null);
  const active = (quals.data ?? []).filter((q) => q.is_active);
  const byQual = new Map((accs.data ?? []).map((a) => [a.qualification_id, a]));

  return (
    <Card>
      <CardHeader title="Accredited courses" description="Accreditation for each course you offer. A course without its own letter uses the institution's accreditation letter above. Courses are added under System Settings → Courses & fees." />
      {quals.isLoading || accs.isLoading ? <Spinner /> : accs.error ? <div className="p-4"><Alert>{friendlyError(accs.error)}</Alert></div> : !active.length ? (
        <EmptyState title="No courses yet" description="Add your courses under System Settings → Courses & fees." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {active.map((q) => {
            const a = byQual.get(q.id) ?? null;
            const letter = a?.letter_path ?? (a ? providerLetter : null);
            const status = complianceStatus({ hasFile: Boolean(letter), required: true, expiry: a?.expiry_date ?? null, hasExpiry: true }, warnDays);
            return (
              <li key={q.id} className="break-inside-avoid">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800">{q.title}</div>
                    <div className="text-xs text-slate-500">
                      {q.course_type === "cpd"
                        ? ["CPD-accredited skills programme", q.cpd_accredited_by && `accredited by ${q.cpd_accredited_by}`, q.cpd_points != null && `${q.cpd_points} CPD points`].filter(Boolean).join(" · ")
                        : [q.qcto_code && `QCTO ${q.qcto_code}`, q.saqa_id && `SAQA ${q.saqa_id}`, q.nqf_level && `NQF ${q.nqf_level}`, q.credits && `${q.credits} credits`].filter(Boolean).join(" · ") || "Curriculum code not captured"}
                    </div>
                    <div className="mt-1 text-sm text-slate-600">
                      {a?.accreditation_number ? <>No. <span className="font-medium">{a.accreditation_number}</span> · </> : <span className="text-red-600">No accreditation number · </span>}
                      {a?.expiry_date ? `valid until ${formatDate(a.expiry_date)}` : <span className="text-red-600">no expiry date</span>}
                      {a?.learner_capacity != null && ` · capacity ${a.learner_capacity}`}
                      {a?.delivery_sites && ` · ${a.delivery_sites}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ComplianceStatusBadge status={status} expiry={a?.expiry_date} hasExpiry />
                    <ViewButton path={letter} label={`Programme accreditation letter – ${q.title}`} />
                    {editing !== q.id && <Button size="sm" variant="outline" className="print:hidden" onClick={() => setEditing(q.id)}><Pencil className="h-3.5 w-3.5" /> {a ? "Edit" : "Add accreditation"}</Button>}
                  </div>
                </div>
                {editing === q.id && <CourseForm qualificationId={q.id} title={q.title} current={a} onDone={() => setEditing(null)} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Compliance documents
// ---------------------------------------------------------------------
function DocumentForm({ doc, onDone }: { doc: ComplianceDocument | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: doc?.title ?? "", category: doc?.category ?? "Other", description: doc?.description ?? "",
    issue: doc?.issue_date ?? "", expiry: doc?.expiry_date ?? "", notes: doc?.notes ?? "",
    required: doc?.is_required ?? true, hasExpiry: doc?.has_expiry ?? false,
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const upload = file ? { file_path: await uploadComplianceFile("documents", form.title, file), file_name: file.name, uploaded_at: new Date().toISOString(), uploaded_by: (await supabase.auth.getUser()).data.user?.id ?? null } : {};
      const payload = {
        title: form.title.trim(), category: form.category, description: form.description.trim() || null,
        issue_date: form.issue || null, expiry_date: form.hasExpiry ? form.expiry || null : null, notes: form.notes.trim() || null,
        is_required: form.required, has_expiry: form.hasExpiry, ...upload,
      };
      const { error } = doc
        ? await supabase.from("compliance_documents").update(payload as never).eq("id", doc.id)
        : await supabase.from("compliance_documents").insert({ ...payload, sort_order: 900 } as never);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["compliance_documents"] });
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-3 print:hidden">
      <Field label="Document" required className="lg:col-span-2"><Input value={form.title} onChange={set("title")} required /></Field>
      <Field label="Section">
        <Select value={form.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select>
      </Field>
      <FilePicker label="document" file={file} setFile={setFile} current={doc?.file_path} />
      <Field label="Date issued / approved"><Input type="date" value={form.issue} onChange={set("issue")} /></Field>
      <Field label="Expires / review by" hint={form.hasExpiry ? undefined : "Tick “Expires” below to set a date."}>
        <Input type="date" value={form.expiry} onChange={set("expiry")} disabled={!form.hasExpiry} />
      </Field>
      <Field label="Description" className="sm:col-span-2 lg:col-span-3"><Input value={form.description} onChange={set("description")} /></Field>
      <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea rows={2} value={form.notes} onChange={set("notes")} /></Field>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-4 w-4 accent-brand-700" checked={form.required} onChange={(e) => setForm((f) => ({ ...f, required: e.target.checked }))} /> Required for QCTO</label>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-4 w-4 accent-brand-700" checked={form.hasExpiry} onChange={(e) => setForm((f) => ({ ...f, hasExpiry: e.target.checked }))} /> Expires or must be reviewed</label>
      {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit" variant="gold" loading={saving}>Save</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

type Filter = "all" | "attention";

function DocumentsCard({ docs, warnDays }: { docs: ComplianceDocument[]; warnDays: number }) {
  const { hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");

  const rows = docs.map((d) => ({ d, status: complianceStatus({ hasFile: Boolean(d.file_path), required: d.is_required, expiry: d.expiry_date, hasExpiry: d.has_expiry }, warnDays) }));
  const shown = filter === "all" ? rows : rows.filter((r) => r.status === "missing" || r.status === "expired" || r.status === "expiring");
  const sections = CATEGORIES.concat([...new Set(docs.map((d) => d.category))].filter((c) => !CATEGORIES.includes(c)))
    .map((c) => [c, shown.filter((r) => r.d.category === c)] as const).filter(([, list]) => list.length);

  async function remove(d: ComplianceDocument) {
    if (!confirm(`Remove “${d.title}” from the checklist? Its uploaded file is kept in storage.`)) return;
    const { error } = await supabase.from("compliance_documents").delete().eq("id", d.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["compliance_documents"] });
  }

  return (
    <Card>
      <CardHeader title="Compliance documents" description="What QCTO usually asks for at accreditation, re-accreditation and site visits. Upload each document and capture its expiry or review date."
        action={
          <div className="flex flex-wrap gap-2 print:hidden">
            <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
              {(["all", "attention"] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={cn("rounded-lg px-3 py-1 text-xs font-medium", filter === f ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                  {f === "all" ? "All" : "Needs attention"}
                </button>
              ))}
            </div>
            {editing !== "new" && <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add document</Button>}
          </div>
        } />
      {error && <div className="p-4"><Alert>{error}</Alert></div>}
      {editing === "new" && <DocumentForm doc={null} onDone={() => setEditing(null)} />}
      {!sections.length ? (
        <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title={filter === "all" ? "No documents on the checklist" : "Nothing needs attention"} description={filter === "all" ? "Click “Add document”." : "All required documents are uploaded and up to date."} />
      ) : sections.map(([category, list]) => (
        <div key={category} className="break-inside-avoid">
          <div className="border-y border-slate-100 bg-brand-50 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-brand-800">{category}</div>
          <ul className="divide-y divide-slate-100">
            {list.map(({ d, status }) => (
              <li key={d.id} className="break-inside-avoid">
                <div className={cn("flex flex-wrap items-center justify-between gap-3 px-5 py-3", (status === "missing" || status === "expired") && "bg-red-50/40")}>
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800">{d.title}{!d.is_required && <span className="ml-2 text-xs font-normal text-slate-400">(optional)</span>}</div>
                    <div className="text-xs text-slate-500">
                      {[d.description, d.issue_date && `Issued ${formatDate(d.issue_date)}`, d.has_expiry && d.expiry_date && `Expires / review by ${formatDate(d.expiry_date)}`, d.file_name && `File: ${d.file_name}`].filter(Boolean).join(" · ")}
                    </div>
                    {d.notes && <div className="text-xs text-slate-400">{d.notes}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ComplianceStatusBadge status={status} expiry={d.expiry_date} hasExpiry={d.has_expiry} />
                    <ViewButton path={d.file_path} label={d.title} />
                    {editing !== d.id && (
                      <Button size="sm" variant={d.file_path ? "outline" : "gold"} className="print:hidden" onClick={() => setEditing(d.id)}>
                        {d.file_path ? <><Pencil className="h-3.5 w-3.5" /> Update</> : <><FileUp className="h-3.5 w-3.5" /> Upload</>}
                      </Button>
                    )}
                    {hasRole("super_admin") && (
                      <button onClick={() => remove(d)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 print:hidden" title="Remove from checklist"><Trash2 className="h-4 w-4" /></button>
                    )}
                  </div>
                </div>
                {editing === d.id && <DocumentForm doc={d} onDone={() => setEditing(null)} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
/** Overall QCTO readiness – also shown on the Today page. */
export function useComplianceReadiness() {
  const settings = useInstitutionSettings();
  const quals = useQualifications();
  const docs = useComplianceDocuments();
  const accs = useCourseAccreditations();
  const warnDays = settings.data?.compliance_warning_days ?? 60;
  const counts = useMemo(() => {
    const st = settings.data;
    const items: ComplianceStatus[] = [];
    if (st) items.push(complianceStatus({ hasFile: Boolean(st.accreditation_letter_path), required: true, expiry: st.accreditation_expiry_date, hasExpiry: true }, warnDays));
    const byQual = new Map((accs.data ?? []).map((a) => [a.qualification_id, a]));
    for (const q of (quals.data ?? []).filter((x) => x.is_active)) {
      const a = byQual.get(q.id);
      items.push(complianceStatus({ hasFile: Boolean(a?.letter_path ?? (a ? st?.accreditation_letter_path : null)), required: true, expiry: a?.expiry_date ?? null, hasExpiry: true }, warnDays));
    }
    for (const d of docs.data ?? []) items.push(complianceStatus({ hasFile: Boolean(d.file_path), required: d.is_required, expiry: d.expiry_date, hasExpiry: d.has_expiry }, warnDays));
    const n = (s: ComplianceStatus) => items.filter((i) => i === s).length;
    return { valid: n("valid"), expiring: n("expiring"), expired: n("expired"), missing: n("missing"), total: items.filter((i) => i !== "optional").length };
  }, [settings.data, quals.data, accs.data, docs.data, warnDays]);
  const pct = counts.total ? Math.round((counts.valid / counts.total) * 100) : 0;
  return { counts, pct, warnDays, settings, docs, loading: docs.isLoading || settings.isLoading || quals.isLoading };
}

export default function Compliance() {
  const { counts, warnDays, settings, docs } = useComplianceReadiness();
  const quals = useQualifications();
  const accs = useCourseAccreditations();
  usePrintLog({ type: "compliance_report", id: null, label: "QCTO compliance checklist" });
  void quals; void accs;

  if (docs.isLoading || settings.isLoading) return <Spinner label="Loading compliance…" />;
  if (docs.error) {
    return (
      <div>
        <PageHeader title="QCTO Compliance" />
        <Alert>{friendlyError(docs.error)} – if this mentions “compliance_documents”, run migration 013 in Supabase first.</Alert>
      </div>
    );
  }
  const pct = counts.total ? Math.round((counts.valid / counts.total) * 100) : 0;
  const tiles = [
    { label: "In order", value: counts.valid, icon: <CheckCircle2 className="h-5 w-5" />, cls: "bg-brand-50 text-brand-800" },
    { label: `Expiring within ${warnDays} days`, value: counts.expiring, icon: <AlertTriangle className="h-5 w-5" />, cls: "bg-gold-100 text-gold-700" },
    { label: "Expired", value: counts.expired, icon: <XCircle className="h-5 w-5" />, cls: counts.expired ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-500" },
    { label: "Missing", value: counts.missing, icon: <XCircle className="h-5 w-5" />, cls: counts.missing ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-500" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="QCTO Compliance" description="Accreditation and compliance documents, ready for a QCTO site visit."
        actions={<Button variant="outline" className="print:hidden" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print checklist</Button>} />
      <div className="hidden text-sm text-slate-600 print:block">
        {settings.data?.institution_name} · compliance checklist printed {formatDate(todayIso())}
      </div>

      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-800 text-gold-400"><ShieldCheck className="h-7 w-7" /></div>
          <div className="min-w-[12rem] flex-1">
            <div className="text-sm text-slate-500">Overall readiness</div>
            <div className="text-2xl font-bold text-brand-900">{pct}% in order</div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className={cn("h-full rounded-full", pct >= 90 ? "bg-brand-600" : pct >= 60 ? "bg-gold-400" : "bg-red-500")} style={{ width: `${pct}%` }} />
            </div>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className={cn("flex items-center gap-3 rounded-xl p-3", t.cls)}>
              {t.icon}
              <div><div className="text-xl font-bold">{t.value}</div><div className="text-xs">{t.label}</div></div>
            </div>
          ))}
        </div>
      </Card>

      <ProviderCard warnDays={warnDays} />
      <CoursesCard warnDays={warnDays} />
      <DocumentsCard docs={docs.data ?? []} warnDays={warnDays} />
    </div>
  );
}
