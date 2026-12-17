import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp, Pencil, Plus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { OnboardingDocument } from "@/lib/types";
import { friendlyError } from "@/lib/utils";

export const INSTITUTION_FILES_BUCKET = "institution-files";
export const institutionFileUrl = (path: string) => supabase.storage.from(INSTITUTION_FILES_BUCKET).getPublicUrl(path).data.publicUrl;

export function useOnboardingDocuments() {
  return useQuery({
    queryKey: ["onboarding_documents"],
    queryFn: async () => {
      const { data, error } = await supabase.from("onboarding_documents").select("*").order("sort_order").order("title");
      if (error) throw error;
      return data as OnboardingDocument[];
    },
  });
}

function UniformAndDeadline() {
  const settings = useInstitutionSettings();
  const queryClient = useQueryClient();
  const [uniform, setUniform] = useState("");
  const [days, setDays] = useState("5");
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings.data) {
      setUniform(settings.data.uniform_info ?? "");
      setDays(String(settings.data.onboarding_lead_business_days ?? 5));
    }
  }, [settings.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    const { error } = await supabase.from("institution_settings")
      .update({ uniform_info: uniform.trim() || null, onboarding_lead_business_days: Math.min(30, Math.max(0, Number(days || 5))) } as never).eq("id", true);
    setSaving(false);
    if (error) return setMsg({ tone: "red", text: friendlyError(error) });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
    setMsg({ tone: "green", text: "Saved." });
  }

  if (settings.isLoading) return <Spinner />;
  return (
    <Card>
      <CardHeader title="Uniform & deadline" description="Sent to every approved applicant with their class details." />
      <form onSubmit={save} className="grid gap-4 p-5">
        <Field label="Compulsory uniform" hint="What to wear, where to buy it and the price. Shown exactly as typed.">
          <Textarea rows={4} value={uniform} onChange={(e) => setUniform(e.target.value)} placeholder="e.g. Green CNS scrubs (R450 from our office), white closed shoes, name badge." />
        </Field>
        <Field label="Signed documents due (business days before class starts)" hint="Mon–Fri; public holidays are not counted." className="max-w-xs">
          <Input type="number" min={0} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        <div><Button type="submit" variant="gold" loading={saving}>Save</Button></div>
      </form>
    </Card>
  );
}

function DocumentForm({ doc, onDone }: { doc: OnboardingDocument | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(doc?.title ?? "");
  const [description, setDescription] = useState(doc?.description ?? "");
  // How the learner handles it: sign & upload, read only and sign at the academy, or just read.
  const [how, setHow] = useState<"upload" | "academy" | "read">(doc?.sign_at_institution ? "academy" : doc?.requires_signature === false ? "read" : "upload");
  const [active, setActive] = useState(doc?.is_active ?? true);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      let file_path = doc?.file_path ?? null;
      if (file) {
        if (file.size > 10 * 1024 * 1024) throw new Error("The file is larger than 10 MB.");
        const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
        const safe = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "document";
        file_path = `onboarding/${safe}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage.from(INSTITUTION_FILES_BUCKET).upload(file_path, file);
        if (upErr) throw upErr;
      }
      const payload: Record<string, unknown> = { title: title.trim(), description: description.trim() || null, requires_signature: how === "upload", is_active: active, file_path };
      if (how === "academy" || doc?.sign_at_institution !== undefined) payload.sign_at_institution = how === "academy";
      const { error } = doc
        ? await supabase.from("onboarding_documents").update(payload as never).eq("id", doc.id)
        : await supabase.from("onboarding_documents").insert(payload as never);
      if (error) throw /sign_at_institution/.test(error.message) ? new Error("Please run update 108 in Supabase first.") : error;
      queryClient.invalidateQueries({ queryKey: ["onboarding_documents"] });
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2">
      <Field label="Document title" required><Input value={title} onChange={(e) => setTitle(e.target.value)} required /></Field>
      <Field label={doc?.file_path ? "Replace file (PDF or Word)" : "Upload file (PDF or Word)"} hint="Max 10 MB. You can add it later.">
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-brand-50">
          <FileUp className="h-4 w-4 text-brand-600" />
          <span className="truncate">{file ? file.name : "Choose file…"}</span>
          <input type="file" accept=".pdf,.doc,.docx,.jpg,.png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      </Field>
      <Field label="Instructions for the applicant" className="sm:col-span-2"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Read, sign every page and upload." /></Field>
      <Field label="What the learner does with it">
        <Select value={how} onChange={(e) => setHow(e.target.value as typeof how)}>
          <option value="upload">Sign it and upload the signed copy</option>
          <option value="academy">Read only – signed at the academy (signature pad)</option>
          <option value="read">Read only – for information</option>
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use (sent to approved applicants)</label>
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>Save</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

export default function OnboardingTab() {
  const docs = useOnboardingDocuments();
  const [editing, setEditing] = useState<OnboardingDocument | "new" | null>(null);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Documents for new students" description="Approved applicants see these on their application status page. Documents to sign & upload get automatic reminders until they are in. Read-only documents (like the code of conduct and terms) are signed at the academy under Forms & signatures."
          action={!editing && <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add document</Button>} />
        {editing && <DocumentForm doc={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
        {docs.isLoading ? <Spinner /> : docs.error ? <div className="p-4"><Alert>{friendlyError(docs.error)}</Alert></div> : (
          <ul className="divide-y divide-slate-100">
            {docs.data?.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="font-medium text-slate-800">{d.title}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    {d.file_path ? <Badge tone="green">File uploaded</Badge> : <Badge tone="red">No file yet – upload it</Badge>}
                    {d.sign_at_institution ? <Badge tone="blue">Read only – signed at the academy</Badge> : d.requires_signature ? <Badge tone="gold">Sign &amp; upload</Badge> : <Badge>For information</Badge>}
                    {!d.is_active && <Badge>Not in use</Badge>}
                  </div>
                </div>
                <div className="flex gap-2">
                  {d.file_path && <a href={institutionFileUrl(d.file_path)} target="_blank" rel="noopener"><Button size="sm" variant="ghost"><Download className="h-4 w-4" /></Button></a>}
                  <Button size="sm" variant="outline" onClick={() => setEditing(d)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <UniformAndDeadline />
    </div>
  );
}
