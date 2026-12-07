import { fileNameOf, logActivity } from "@/lib/activity";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileUp, Paperclip, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Field, Input, Textarea, type BadgeTone } from "@/components/ui";
import { lookup, useFacilitators } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LogbookEntry, LogbookStatus, Placement, PlacementProgress, PlacementStatus, PlacementType, Workplace } from "@/lib/types";
import { cn, formatDate, formatHours, friendlyError } from "@/lib/utils";

export const PRACTICAL_BUCKET = "practical-files";

export const WORKPLACE_KINDS: Record<string, string> = {
  clinic: "Clinic",
  hospital: "Hospital",
  old_age_home: "Old-age home / frail care",
  hospice: "Hospice",
  home_based_care: "Home-based care organisation",
  ngo: "NGO / community organisation",
  other: "Other",
};

export const PLACEMENT_TYPE_LABELS: Record<PlacementType, string> = {
  work_experience: "Workplace experience (WM)",
  practical: "Practical skills (PM)",
};

export const PLACEMENT_STATUS: Record<PlacementStatus, { label: string; tone: BadgeTone }> = {
  planned: { label: "Planned", tone: "blue" },
  active: { label: "In progress", tone: "green" },
  completed: { label: "Completed", tone: "gold" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const LOGBOOK_STATUS: Record<LogbookStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting for approval", tone: "gold" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Sent back", tone: "red" },
};

const MIGRATION_HINT = " – if this mentions “workplaces”, “placements” or “logbook”, run migration 020 in Supabase first.";
export const practicalError = (e: unknown) => friendlyError(e) + MIGRATION_HINT;

export function useWorkplaces() {
  return useQuery({
    queryKey: ["workplaces"],
    queryFn: async () => {
      const { data, error } = await supabase.from("workplaces").select("*").order("name");
      if (error) throw error;
      return data as Workplace[];
    },
  });
}

export function usePlacements(studentId?: string | null, enabled = true) {
  return useQuery({
    queryKey: ["placements", studentId ?? "all"],
    enabled,
    queryFn: async () => {
      let q = supabase.from("placements").select("*").order("start_date", { ascending: false });
      if (studentId) q = q.eq("student_id", studentId);
      const { data, error } = await q;
      if (error) throw error;
      return data as Placement[];
    },
  });
}

export function usePlacementProgress(enabled = true) {
  return useQuery({
    queryKey: ["placement_progress"],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("placement_progress").select("*");
      if (error) throw error;
      return new Map((data as PlacementProgress[]).map((p) => [p.placement_id, p]));
    },
  });
}

export function useLogbook(placementId?: string | null) {
  return useQuery({
    queryKey: ["logbook", placementId ?? "pending"],
    queryFn: async () => {
      let q = supabase.from("logbook_entries").select("*");
      q = placementId ? q.eq("placement_id", placementId).order("entry_date") : q.eq("status", "pending").order("entry_date");
      const { data, error } = await q;
      if (error) throw error;
      return data as LogbookEntry[];
    },
  });
}

export async function openPracticalFile(path: string, label?: string) {
  const { data, error } = await supabase.storage.from(PRACTICAL_BUCKET).createSignedUrl(path, 120);
  if (error) return alert(friendlyError(error));
  logActivity("download", "practical_document", path, label || fileNameOf(path));
  window.open(data.signedUrl, "_blank", "noopener");
}

export async function uploadPracticalFile(folder: string, label: string, file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error("The file is larger than 20 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
  const safe = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "file";
  const path = `${folder}/${safe}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(PRACTICAL_BUCKET).upload(path, file);
  if (error) throw error;
  return path;
}

export function FileInput({ label, file, setFile, hint = "PDF, Word or a photo. Max 20 MB." }: { label: string; file: File | null; setFile: (f: File | null) => void; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-brand-50">
        <FileUp className="h-4 w-4 shrink-0 text-brand-600" />
        <span className="truncate">{file ? file.name : "Choose file…"}</span>
        <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
    </Field>
  );
}

/** Hours progress bar: approved (green) and waiting (gold) against the hours required. */
export function HoursBar({ progress, required }: { progress?: PlacementProgress; required: number | null }) {
  const approved = Number(progress?.approved_hours ?? 0);
  const pending = Number(progress?.pending_hours ?? 0);
  if (!required) return <span className="text-sm text-slate-600">{formatHours(approved)} h approved{pending ? ` · ${formatHours(pending)} h waiting` : ""}</span>;
  const pct = (h: number) => Math.min(100, (h / required) * 100);
  return (
    <div className="min-w-[10rem]">
      <div className="flex h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="bg-brand-600" style={{ width: `${pct(approved)}%` }} />
        <div className="bg-gold-400" style={{ width: `${Math.min(100 - pct(approved), pct(pending))}%` }} />
      </div>
      <div className="mt-1 text-xs text-slate-600">
        <strong>{formatHours(approved)}</strong> of {formatHours(required)} h{pending ? <span className="text-gold-700"> · {formatHours(pending)} h waiting</span> : ""}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Logbook: entries, add / edit, approve / send back
// ---------------------------------------------------------------------
function EntryForm({ placement, entry, onDone }: { placement: Placement; entry: LogbookEntry | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [f, setF] = useState({ entry_date: entry?.entry_date ?? new Date().toISOString().slice(0, 10), hours: entry ? String(entry.hours) : "", activities: entry?.activities ?? "" });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const hours = Number(f.hours);
    if (!(hours > 0 && hours <= 24)) return setError("Hours must be more than 0 and not more than 24.");
    if (f.entry_date < placement.start_date) return setError(`The date is before the placement started (${formatDate(placement.start_date)}).`);
    setSaving(true);
    setError("");
    try {
      const row: Record<string, unknown> = { placement_id: placement.id, student_id: placement.student_id, entry_date: f.entry_date, hours, activities: f.activities.trim() };
      if (file) {
        row.evidence_path = await uploadPracticalFile(placement.student_id, `logbook-${f.entry_date}`, file);
        row.evidence_name = file.name;
      }
      if (entry && entry.status === "rejected") row.status = "pending"; // resubmit after fixing
      const { error } = entry
        ? await supabase.from("logbook_entries").update(row as never).eq("id", entry.id)
        : await supabase.from("logbook_entries").insert(row as never);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["logbook"] });
      queryClient.invalidateQueries({ queryKey: ["placement_progress"] });
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-3 print:hidden">
      <Field label="Date" required><Input type="date" value={f.entry_date} onChange={(e) => setF((x) => ({ ...x, entry_date: e.target.value }))} required /></Field>
      <Field label="Hours" required><Input type="number" min="0.25" max="24" step="0.25" value={f.hours} onChange={(e) => setF((x) => ({ ...x, hours: e.target.value }))} required placeholder="e.g. 8" /></Field>
      <FileInput label={entry?.evidence_path ? "Replace evidence (optional)" : "Evidence (optional)"} file={file} setFile={setFile} hint="Photo of the signed logbook page, attendance sheet … Max 20 MB." />
      <Field label="What was done" required className="sm:col-span-3">
        <Textarea rows={3} value={f.activities} onChange={(e) => setF((x) => ({ ...x, activities: e.target.value }))} required placeholder="e.g. Assisted with bed baths, took and recorded vital signs, helped with feeding" />
      </Field>
      {error && <div className="sm:col-span-3"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-3">
        <Button type="submit" variant="gold" loading={saving}>{entry ? (entry.status === "rejected" ? "Save and resubmit" : "Save entry") : "Add entry"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/**
 * The logbook of one placement.
 * reviewer: may approve / send back (staff). Learners can add entries and fix entries that are not approved.
 */
export function LogbookPanel({ placement, reviewer, isAdmin = false, compact = false }: { placement: Placement; reviewer: boolean; isAdmin?: boolean; compact?: boolean }) {
  const queryClient = useQueryClient();
  const entries = useLogbook(placement.id);
  const facilitators = useFacilitators();
  const facMap = lookup(facilitators.data);
  const [editing, setEditing] = useState<LogbookEntry | "new" | null>(null);
  const [error, setError] = useState("");
  const closed = placement.status === "cancelled";

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["logbook"] });
    queryClient.invalidateQueries({ queryKey: ["placement_progress"] });
  };

  async function review(e: LogbookEntry, status: LogbookStatus) {
    let comment = e.review_comment;
    if (status === "rejected") {
      const c = prompt("Why is this entry sent back? (The learner will see this.)", e.review_comment ?? "");
      if (c === null) return;
      comment = c.trim() || null;
    }
    const { error } = await supabase.from("logbook_entries").update({ status, review_comment: comment } as never).eq("id", e.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  async function remove(e: LogbookEntry) {
    if (!confirm(`Delete the logbook entry of ${formatDate(e.entry_date)}?`)) return;
    const { error } = await supabase.from("logbook_entries").delete().eq("id", e.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  const list = entries.data ?? [];
  const approved = list.filter((e) => e.status === "approved").reduce((s, e) => s + Number(e.hours), 0);

  return (
    <div>
      {!closed && !editing && (
        <div className={cn("flex justify-end px-5 pt-4 print:hidden", compact && "px-4 pt-3")}>
          <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add logbook entry</Button>
        </div>
      )}
      {editing && <EntryForm placement={placement} entry={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      {error && <div className="p-4"><Alert>{error}</Alert></div>}
      {entries.error ? <div className="p-4"><Alert>{practicalError(entries.error)}</Alert></div> : !list.length ? (
        <EmptyState title="No logbook entries yet" description={reviewer ? "Entries added by the learner or by staff will show here." : "Add an entry for every day you worked: the date, hours and what you did."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2">What was done</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 print:hidden" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((e) => {
                const canEdit = !closed && (reviewer ? e.status !== "approved" || isAdmin : e.status !== "approved");
                return (
                  <tr key={e.id} className="break-inside-avoid align-top">
                    <td className="whitespace-nowrap px-4 py-2">{formatDate(e.entry_date)}</td>
                    <td className="px-4 py-2 text-right font-medium">{formatHours(e.hours)}</td>
                    <td className="px-4 py-2">
                      <div className="whitespace-pre-line">{e.activities}</div>
                      {e.evidence_path && (
                        <button onClick={() => openPracticalFile(e.evidence_path!, `Logbook evidence: ${e.evidence_name || "file"} (${formatDate(e.entry_date)})`)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline print:hidden">
                          <Paperclip className="h-3.5 w-3.5" /> {e.evidence_name || "Evidence"}
                        </button>
                      )}
                      {e.review_comment && <div className={cn("mt-1 text-xs", e.status === "rejected" ? "text-red-700" : "text-slate-500")}>Comment: {e.review_comment}</div>}
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={LOGBOOK_STATUS[e.status].tone}>{LOGBOOK_STATUS[e.status].label}</Badge>
                      {e.reviewed_by && e.status !== "pending" && <div className="mt-1 text-xs text-slate-500">by {facMap.get(e.reviewed_by)?.full_name ?? "staff"}{e.reviewed_at ? `, ${formatDate(e.reviewed_at)}` : ""}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right print:hidden">
                      {reviewer && e.status !== "approved" && <Button size="sm" variant="gold" className="h-8 px-2" onClick={() => review(e, "approved")} title="Approve"><Check className="h-4 w-4" /></Button>}
                      {reviewer && e.status === "pending" && <Button size="sm" variant="outline" className="ml-1 h-8 px-2" onClick={() => review(e, "rejected")} title="Send back"><X className="h-4 w-4" /></Button>}
                      {reviewer && e.status === "approved" && <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => review(e, "pending")} title="Undo approval"><RotateCcw className="h-4 w-4" /></Button>}
                      {canEdit && <button onClick={() => setEditing(e)} className="ml-1 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-700" title="Edit"><Pencil className="h-4 w-4" /></button>}
                      {(isAdmin || (!reviewer && e.status !== "approved")) && <button onClick={() => remove(e)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600" title="Delete"><Trash2 className="h-4 w-4" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-semibold"><td className="whitespace-nowrap px-4 py-2">Approved hours</td><td className="px-4 py-2 text-right">{formatHours(approved)}</td><td className="px-4 py-2 text-slate-500" colSpan={3}>{placement.required_hours ? `of ${formatHours(placement.required_hours)} required` : ""}</td></tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
