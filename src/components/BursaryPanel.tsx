import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, HandCoins, Paperclip, Pencil, Plus, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Textarea } from "@/components/ui";
import { useQualifications } from "@/hooks/useReferenceData";
import { useStudentCourses } from "@/components/CoursesPanel";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { cn, formatDate, formatRand, friendlyError } from "@/lib/utils";

export interface Bursary {
  id: string; application_id: string | null; student_id: string | null; provider: string;
  contact_name: string | null; contact_phone: string | null; contact_email: string | null; reference: string | null;
  covers: string[]; amount: number | null; notes: string | null;
  qualification_id?: string | null; // update 148: the course the bursary pays for
  status: "not_checked" | "confirmed" | "declined"; checked_by: string | null; checked_at: string | null; created_at: string;
}
export const COVER_LABELS: Record<string, string> = {
  registration_fee: "Registration fee", tuition: "Tuition", uniform: "Uniform", books: "Books & equipment", other: "Other costs",
};
const STATUS: Record<Bursary["status"], { label: string; tone: "gold" | "green" | "red" }> = {
  not_checked: { label: "Not checked yet", tone: "gold" }, confirmed: { label: "Confirmed with sponsor", tone: "green" }, declined: { label: "Declined", tone: "red" },
};
const APP_BUCKET = "application-files";
const STAFF_BUCKET = "bursary-files";
const MAX_MB = 10;

/** The bursary of an application, or of a learner (directly or through their application). Null when none; undefined while loading or before update 054. */
export function useBursary(opts: { applicationId?: string | null; studentId?: string | null }) {
  return useQuery({
    queryKey: ["bursary", opts.applicationId ?? null, opts.studentId ?? null],
    queryFn: async () => {
      let q = supabase.from("bursaries").select("*");
      const ors = [opts.applicationId && `application_id.eq.${opts.applicationId}`, opts.studentId && `student_id.eq.${opts.studentId}`].filter(Boolean);
      if (!ors.length) return null;
      q = q.or(ors.join(","));
      const { data, error } = await q.order("created_at", { ascending: false }).limit(1);
      if (error) {
        if (/bursaries/.test(error.message)) return "missing" as const;
        throw error;
      }
      return ((data ?? [])[0] as Bursary | undefined) ?? null;
    },
  });
}

/** Documents: from the online application, and any added by staff. */
function useBursaryFiles(b: Bursary | null | undefined | "missing") {
  return useQuery({
    queryKey: ["bursary-files", b && b !== "missing" ? b.id : null],
    enabled: Boolean(b && b !== "missing"),
    queryFn: async () => {
      const bur = b as Bursary;
      const out: { bucket: string; path: string; name: string; from: string }[] = [];
      if (bur.application_id) {
        const { data } = await supabase.storage.from(APP_BUCKET).list(`${bur.application_id}/bursary`);
        (data ?? []).filter((f) => f.id).forEach((f) => out.push({ bucket: APP_BUCKET, path: `${bur.application_id}/bursary/${f.name}`, name: f.name.replace(/^\d+-/, ""), from: "From the application" }));
      }
      const { data } = await supabase.storage.from(STAFF_BUCKET).list(bur.id);
      (data ?? []).filter((f) => f.id).forEach((f) => out.push({ bucket: STAFF_BUCKET, path: `${bur.id}/${f.name}`, name: f.name.replace(/^\d+-/, ""), from: "Added by staff" }));
      return out;
    },
  });
}

async function openFile(bucket: string, path: string) {
  const w = window.open("", "_blank");
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300);
  if (error || !data) { w?.close(); alert(friendlyError(error)); return; }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

export function BursaryPanel({ applicationId, studentId }: { applicationId?: string | null; studentId?: string | null }) {
  const { session, isAdmin } = useAuth();
  const qc = useQueryClient();
  const q = useBursary({ applicationId, studentId });
  const files = useBursaryFiles(q.data);
  const quals = useQualifications();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (q.data === "missing" || q.isLoading) return null; // update 054 not run yet
  const b = q.data ?? null;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["bursary"] }); qc.invalidateQueries({ queryKey: ["bursary-files"] }); };

  async function setStatus(status: Bursary["status"]) {
    if (!b) return;
    setBusy(true); setError("");
    const { error: err } = await supabase.from("bursaries").update({ status, checked_by: session?.user.id ?? null, checked_at: new Date().toISOString() } as never).eq("id", b.id);
    setBusy(false);
    if (err) setError(friendlyError(err)); else refresh();
  }

  async function upload(list: FileList | null) {
    if (!b || !list?.length) return;
    setBusy(true); setError("");
    try {
      for (const f of Array.from(list)) {
        if (f.size > MAX_MB * 1024 * 1024) throw new Error(`"${f.name}" is larger than ${MAX_MB} MB.`);
        const safe = f.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80);
        const { error: err } = await supabase.storage.from(STAFF_BUCKET).upload(`${b.id}/${Date.now()}-${safe}`, f);
        if (err) throw err;
      }
      refresh();
    } catch (e) { setError(friendlyError(e)); } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader title="Bursary / sponsor"
        description={b ? (b.application_id ? `Given on the application · ${formatDate(b.created_at)}` : `Added ${formatDate(b.created_at)}`) : "Studies paid by the learner or their family."}
        action={isAdmin && !editing ? (b
          ? <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Edit</Button>
          : <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Plus className="h-4 w-4" /> Add bursary</Button>) : undefined} />
      <div className="space-y-4 p-5">
        {error && <Alert>{error}</Alert>}
        {editing ? (
          <BursaryForm bursary={b} applicationId={applicationId} studentId={studentId} onDone={() => { setEditing(false); refresh(); }} />
        ) : !b ? (
          <p className="text-sm text-slate-500">No bursary.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <HandCoins className="h-5 w-5 text-brand-700" />
              <span className="text-base font-semibold text-brand-900">{b.provider}</span>
              <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge>
            </div>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Item label="For which course" value={b.qualification_id ? quals.data?.find((x) => x.id === b.qualification_id)?.title : null} />
              <Item label="Pays for" value={b.covers.length ? b.covers.map((c) => COVER_LABELS[c] ?? c).join(", ") : "Not said"} />
              <Item label="Amount" value={b.amount != null ? formatRand(b.amount) : null} />
              <Item label="Reference" value={b.reference} />
              <Item label="Contact person" value={b.contact_name} />
              <Item label="Phone" value={b.contact_phone && <a className="text-brand-700 hover:underline" href={`tel:${b.contact_phone}`}>{b.contact_phone}</a>} />
              <Item label="Email" value={b.contact_email && <a className="text-brand-700 hover:underline" href={`mailto:${b.contact_email}`}>{b.contact_email}</a>} />
              {b.notes && <div className="sm:col-span-2"><Item label="Notes" value={<span className="whitespace-pre-wrap">{b.notes}</span>} /></div>}
            </dl>

            <div>
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Bursary documents</div>
              {files.data?.length ? (
                <ul className="space-y-1.5">
                  {files.data.map((f) => (
                    <li key={f.path}>
                      <button onClick={() => openFile(f.bucket, f.path)} className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-brand-50">
                        <FileText className="h-4 w-4 shrink-0 text-brand-700" />
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{f.name}</span>
                        <span className="shrink-0 text-xs text-slate-400">{f.from}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">{files.isLoading ? "Loading…" : "No documents yet."}</p>}
              {isAdmin && (
                <label className={cn("mt-2 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-brand-300 px-3 py-2 text-sm font-medium text-brand-800 hover:bg-brand-50", busy && "opacity-60")}>
                  <Paperclip className="h-4 w-4" /> Add documents
                  <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx" className="hidden" disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
                </label>
              )}
            </div>

            {isAdmin && (
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                {b.status !== "confirmed" && <Button size="sm" disabled={busy} onClick={() => setStatus("confirmed")}><CheckCircle2 className="h-4 w-4" /> Confirmed with sponsor</Button>}
                {b.status !== "declined" && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus("declined")}><XCircle className="h-4 w-4" /> Declined</Button>}
                {b.status !== "not_checked" && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus("not_checked")}>Not checked yet</Button>}
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-800">{value || <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

function BursaryForm({ bursary, applicationId, studentId, onDone }: { bursary: Bursary | null; applicationId?: string | null; studentId?: string | null; onDone: () => void }) {
  const [v, setV] = useState({
    provider: bursary?.provider ?? "", contact_name: bursary?.contact_name ?? "", contact_phone: bursary?.contact_phone ?? "",
    contact_email: bursary?.contact_email ?? "", reference: bursary?.reference ?? "", amount: bursary?.amount != null ? String(bursary.amount) : "", notes: bursary?.notes ?? "",
  });
  const [covers, setCovers] = useState<string[]>(bursary?.covers ?? ["tuition"]);
  // Which course the bursary pays for: the learner's courses first (course 1, course 2), then all courses.
  const quals = useQualifications();
  const courses = useStudentCourses(studentId ?? undefined);
  const main = useQuery({
    queryKey: ["bursary-main-course", studentId ?? null, applicationId ?? null],
    queryFn: async () => {
      const { data } = studentId
        ? await supabase.from("students").select("qualification_id").eq("id", studentId).maybeSingle()
        : applicationId ? await supabase.from("applications").select("qualification_id").eq("id", applicationId).maybeSingle() : { data: null };
      return ((data as { qualification_id: string | null } | null)?.qualification_id) ?? null;
    },
  });
  const course2 = courses.data?.find((c) => c.status === "active")?.qualification_id ?? null;
  const [course, setCourse] = useState<string | null>(bursary?.qualification_id ?? null);
  const courseValue = course ?? main.data ?? "";
  const title = (id: string | null) => quals.data?.find((x) => x.id === id)?.title ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function save() {
    if (!v.provider.trim()) return setError("Give the name of the bursary or sponsor.");
    const amount = v.amount.trim() ? Number(v.amount.replace(/[^0-9.]/g, "")) : null;
    if (amount != null && Number.isNaN(amount)) return setError("The amount is not a number.");
    setBusy(true); setError("");
    const row = {
      provider: v.provider.trim(), contact_name: v.contact_name.trim() || null, contact_phone: v.contact_phone.trim() || null,
      contact_email: v.contact_email.trim().toLowerCase() || null, reference: v.reference.trim() || null, amount, notes: v.notes.trim() || null, covers,
      qualification_id: courseValue || null,
    };
    const { error: err } = bursary
      ? await supabase.from("bursaries").update(row as never).eq("id", bursary.id)
      : await supabase.from("bursaries").insert({ ...row, application_id: studentId ? null : applicationId ?? null, student_id: studentId ?? null } as never);
    setBusy(false);
    if (err) setError(/qualification_id/.test(err.message) ? "Run database update 148 in Supabase first (it adds the course to bursaries)." : friendlyError(err)); else onDone();
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <Field label="Bursary or sponsor" required className="sm:col-span-2"><Input value={v.provider} onChange={set("provider")} maxLength={200} /></Field>
      <Field label="For which course?" required className="sm:col-span-2">
        <Select value={courseValue} onChange={(e) => setCourse(e.target.value)}>
          <option value="">Select…</option>
          {main.data && <option value={main.data}>Course 1: {title(main.data)}</option>}
          {course2 && <option value={course2}>Course 2: {title(course2)}</option>}
          <optgroup label="Other courses">
            {quals.data?.filter((x) => x.id !== main.data && x.id !== course2).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </optgroup>
        </Select>
      </Field>
      <Field label="Contact person"><Input value={v.contact_name} onChange={set("contact_name")} capitalize /></Field>
      <Field label="Phone"><Input value={v.contact_phone} onChange={set("contact_phone")} /></Field>
      <Field label="Email"><Input type="email" value={v.contact_email} onChange={set("contact_email")} /></Field>
      <Field label="Reference number"><Input value={v.reference} onChange={set("reference")} /></Field>
      <div className="sm:col-span-2">
        <div className="mb-1.5 text-sm font-medium text-slate-700">Pays for</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(COVER_LABELS).map(([k, l]) => (
            <label key={k} className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm", covers.includes(k) ? "border-brand-600 bg-brand-50 text-brand-900" : "border-slate-200 text-slate-600")}>
              <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={covers.includes(k)} onChange={(e) => setCovers((c) => (e.target.checked ? [...c, k] : c.filter((x) => x !== k)))} />{l}
            </label>
          ))}
        </div>
      </div>
      <Field label="Amount (R)"><Input inputMode="decimal" value={v.amount} onChange={set("amount")} /></Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={v.notes} onChange={set("notes")} /></Field>
      <div className="flex gap-2 sm:col-span-2">
        <Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
        <Button variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
