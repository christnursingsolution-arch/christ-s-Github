import { fileNameOf, logActivity } from "@/lib/activity";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileUp, Paperclip, Pencil, Plus, Send, Trash2, X, NotebookPen } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Field, Input, Select, Textarea, type BadgeTone } from "@/components/ui";
import { lookup, useGroups, useModules } from "@/hooks/useReferenceData";
import { invokeEmailFunction, supabase } from "@/lib/supabase";
import type { StaffMessage, StaffSubmission, StaffSubmissionStatus } from "@/lib/types";
import { cn, formatDate, friendlyError } from "@/lib/utils";

export const STAFF_BUCKET = "staff-files";

export const WORK_CATEGORIES: Record<string, string> = {
  lesson_plan: "Lesson plan / session plan",
  marked_assessment: "Marked assessments / scripts",
  register: "Class register",
  report: "Report",
  poe_evidence: "PoE evidence",
  other: "Other",
};

export const WORK_STATUS: Record<StaffSubmissionStatus, { label: string; tone: BadgeTone }> = {
  submitted: { label: "Waiting for review", tone: "gold" },
  needs_changes: { label: "Needs changes", tone: "red" },
  reviewed: { label: "Reviewed", tone: "green" },
};

const MIGRATION_HINT = " – if this mentions “staff_messages” or “staff_submissions”, run migration 022 in Supabase first.";
export const portalError = (e: unknown) => friendlyError(e) + MIGRATION_HINT;

export async function uploadStaffFile(staffId: string, label: string, file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error("The file is larger than 20 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
  const safe = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "file";
  const path = `${staffId}/${safe}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(STAFF_BUCKET).upload(path, file);
  if (error) throw error;
  return path;
}

export async function openStaffFile(path: string, label?: string) {
  const { data, error } = await supabase.storage.from(STAFF_BUCKET).createSignedUrl(path, 120);
  if (error) return alert(friendlyError(error));
  logActivity("download", "staff_document", path, label || fileNameOf(path));
  window.open(data.signedUrl, "_blank", "noopener");
}

function FilePick({ file, setFile, label = "Attach a file" }: { file: File | null; setFile: (f: File | null) => void; label?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-brand-50">
      <FileUp className="h-4 w-4 shrink-0 text-brand-600" />
      <span className="truncate">{file ? file.name : label}</span>
      {file && <button type="button" onClick={(e) => { e.preventDefault(); setFile(null); }} className="ml-auto text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>}
      <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
    </label>
  );
}

// ---------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------
export function useStaffMessages(staffId?: string | null) {
  return useQuery({
    queryKey: ["staff_messages", staffId ?? "all"],
    enabled: staffId !== null,
    refetchInterval: 30_000,
    queryFn: async () => {
      let q = supabase.from("staff_messages").select("*").order("created_at");
      if (staffId) q = q.eq("staff_id", staffId);
      const { data, error } = await q;
      if (error) throw error;
      return data as StaffMessage[];
    },
  });
}

/** Ask the email function to tell staff about new messages from management. */
export const emailStaffAboutMessages = (ids: string[]) => invokeEmailFunction({ run: "staff-message", message_ids: ids });

/**
 * One conversation between a staff member and management.
 * asManagement: the reader is management (admin) – otherwise the staff member.
 */
export function MessageThread({ staffId, asManagement, staffName, names }: { staffId: string; asManagement: boolean; staffName?: string; names?: Map<string, string> }) {
  const queryClient = useQueryClient();
  const messages = useStaffMessages(staffId);
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "red" | "gold" | "green"; text: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const list = messages.data ?? [];

  // Mark messages from the other side as read.
  useEffect(() => {
    const unread = list.filter((m) => !m.read_at && m.from_management !== asManagement).map((m) => m.id);
    if (!unread.length) return;
    supabase.from("staff_messages").update({ read_at: new Date().toISOString() } as never).in("id", unread)
      .then(() => queryClient.invalidateQueries({ queryKey: ["nav-badges"] }));
  }, [list, asManagement, queryClient]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [list.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const row: Record<string, unknown> = { staff_id: staffId, body: body.trim() };
      if (file) {
        row.attachment_path = await uploadStaffFile(staffId, "message", file);
        row.attachment_name = file.name;
      }
      const { data, error } = await supabase.from("staff_messages").insert(row as never).select("id").single();
      if (error) throw error;
      setBody("");
      setFile(null);
      queryClient.invalidateQueries({ queryKey: ["staff_messages"] });
      if (asManagement && notify) {
        const r = await emailStaffAboutMessages([(data as { id: string }).id]);
        if (!r.ok) setNote({ tone: "gold", text: `Message sent, but the email notice was not: ${r.message}` });
      }
    } catch (err) {
      setNote({ tone: "red", text: portalError(err) });
    } finally {
      setBusy(false);
    }
  }

  const who = (m: StaffMessage) => (m.from_management ? (asManagement ? names?.get(m.sender_id ?? "") ?? "Management" : "Management") : staffName ?? "Me");

  return (
    <div className="flex flex-col">
      <div className="max-h-[28rem] min-h-[12rem] space-y-3 overflow-y-auto bg-slate-50 p-4">
        {messages.error ? <Alert>{portalError(messages.error)}</Alert> : !list.length ? (
          <EmptyState title="No messages yet" description={asManagement ? "Write the first message below." : "Write to management below – they will reply here."} />
        ) : list.map((m) => {
          const mine = m.from_management === asManagement;
          return (
            <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[80%] rounded-2xl px-4 py-2 text-sm shadow-sm", mine ? "rounded-br-sm bg-brand-700 text-white" : "rounded-bl-sm bg-white text-slate-800")}>
                <div className={cn("mb-0.5 text-xs font-semibold", mine ? "text-gold-300" : "text-brand-700")}>{mine ? "You" : who(m)}</div>
                <div className="whitespace-pre-line break-words">{m.body}</div>
                {m.attachment_path && (
                  <button onClick={() => openStaffFile(m.attachment_path!, `Message attachment: ${m.attachment_name ?? "file"}`)} className={cn("mt-1 inline-flex items-center gap-1 text-xs font-medium underline", mine ? "text-gold-200" : "text-brand-700")}>
                    <Paperclip className="h-3.5 w-3.5" /> {m.attachment_name || "Attachment"}
                  </button>
                )}
                <div className={cn("mt-1 text-[11px]", mine ? "text-brand-100" : "text-slate-400")}>
                  {new Date(m.created_at).toLocaleString("en-ZA", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {mine && (m.read_at ? " · read" : " · not read yet")}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="space-y-2 border-t border-slate-100 p-4">
        <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={asManagement ? `Write to ${staffName ?? "the staff member"}…` : "Write to management…"} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[12rem] flex-1"><FilePick file={file} setFile={setFile} /></div>
          {asManagement && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Also email them</label>}
          <Button type="submit" variant="gold" loading={busy} disabled={!body.trim()}><Send className="h-4 w-4" /> Send</Button>
        </div>
        {note && <Alert tone={note.tone}>{note.text}</Alert>}
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------
// Work uploaded by staff
// ---------------------------------------------------------------------
export function useSubmissions(staffId?: string | null, status?: StaffSubmissionStatus | "") {
  return useQuery({
    queryKey: ["staff_submissions", staffId ?? "all", status ?? ""],
    enabled: staffId !== null,
    queryFn: async () => {
      let q = supabase.from("staff_submissions").select("*").order("created_at", { ascending: false });
      if (staffId) q = q.eq("staff_id", staffId);
      if (status) q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw error;
      return data as StaffSubmission[];
    },
  });
}

export function SubmissionForm({ staffId, item, onDone, lessonPlan = false }: { staffId: string; item: StaffSubmission | null; onDone: () => void; lessonPlan?: boolean }) {
  const queryClient = useQueryClient();
  const groups = useGroups();
  const [f, setF] = useState({ title: item?.title ?? "", category: item?.category ?? "lesson_plan", description: item?.description ?? "", group_id: item?.group_id ?? "", module_id: item?.module_id ?? "" });
  const group = groups.data?.find((g) => g.id === f.group_id);
  const modules = useModules(group?.qualification_id ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!item && !file && !f.description.trim()) return setError("Attach a file or describe the work.");
    setSaving(true);
    setError("");
    try {
      const row: Record<string, unknown> = { staff_id: staffId, title: f.title.trim(), category: f.category, description: f.description.trim() || null, group_id: f.group_id || null, module_id: f.module_id || null };
      if (file) {
        row.file_path = await uploadStaffFile(staffId, f.title || "work", file);
        row.file_name = file.name;
      }
      const { error } = item ? await supabase.from("staff_submissions").update(row as never).eq("id", item.id) : await supabase.from("staff_submissions").insert(row as never);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["staff_submissions"] });
      queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
      onDone();
    } catch (err) {
      setError(portalError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2">
      <Field label="Title" required><Input value={f.title} onChange={set("title")} required placeholder="e.g. Lesson plans week 3 – KM-01" /></Field>
      {lessonPlan ? <Field label="Type of work"><Input value={WORK_CATEGORIES.lesson_plan} disabled /></Field> : (
        <Field label="Type of work">
          <Select value={f.category} onChange={set("category")}>{Object.entries(WORK_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
      )}
      <Field label="Class (optional)">
        <Select value={f.group_id} onChange={(e) => setF((x) => ({ ...x, group_id: e.target.value, module_id: "" }))}>
          <option value="">Not for a specific class</option>
          {groups.data?.filter((g) => g.is_active || g.id === f.group_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </Field>
      <Field label="Module (optional)">
        <Select value={f.module_id} onChange={set("module_id")} disabled={!f.group_id}>
          <option value="">—</option>
          {(modules.data ?? []).filter((m) => m.is_active).map((m) => <option key={m.id} value={m.id}>{m.code ? `${m.code} ` : ""}{m.title}</option>)}
        </Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={set("description")} placeholder="Anything management should know" /></Field>
      <div className="sm:col-span-2"><FilePick file={file} setFile={setFile} label={item?.file_name ? `Replace “${item.file_name}”` : "Choose the file (PDF, Word, Excel, photo …, max 20 MB)"} /></div>
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>{item ? (item.status === "needs_changes" ? "Save and resubmit" : "Save") : lessonPlan ? "Upload lesson plan" : "Submit work"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/** List of submitted work. reviewer = management (can review); otherwise the staff member's own list. */
export function SubmissionList({ items, reviewer, staffNames, onEdit, onOpenPlan }: { items: StaffSubmission[]; reviewer: boolean; staffNames?: Map<string, string>; onEdit?: (s: StaffSubmission) => void; onOpenPlan?: (s: StaffSubmission) => void }) {
  const queryClient = useQueryClient();
  const groups = useGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const [error, setError] = useState("");

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["staff_submissions"] });
    queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
  };
  async function review(s: StaffSubmission, status: StaffSubmissionStatus) {
    let comment = s.review_comment;
    if (status === "needs_changes") {
      const c = prompt("What must be changed? (The staff member will see this.)", s.review_comment ?? "");
      if (c === null) return;
      comment = c.trim() || null;
    }
    const { error } = await supabase.from("staff_submissions").update({ status, review_comment: comment } as never).eq("id", s.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }
  async function remove(s: StaffSubmission) {
    if (!confirm(`Delete “${s.title}”?`)) return;
    const { error } = await supabase.from("staff_submissions").delete().eq("id", s.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  if (!items.length) return <EmptyState title="No work here" description={reviewer ? "Work uploaded by staff in their portal shows here." : "Click “Submit work” to upload lesson plans, marked scripts, reports or evidence."} />;
  return (
    <div>
      {error && <div className="p-4"><Alert>{error}</Alert></div>}
      <ul className="divide-y divide-slate-100">
        {items.map((s) => {
          const g = s.group_id ? groupMap.get(s.group_id) : undefined;
          const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
          return (
            <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-brand-900">{s.title}</div>
                <div className="text-xs text-slate-500">
                  {reviewer && staffNames && <><strong className="text-slate-700">{staffNames.get(s.staff_id) ?? "Staff member"}</strong> · </>}
                  {WORK_CATEGORIES[s.category] ?? s.category}{g ? ` · ${g.name}` : ""}{m ? ` · ${m.code ?? m.title}` : ""} · {formatDate(s.created_at)}
                </div>
                {s.description && <div className="mt-1 whitespace-pre-line text-sm text-slate-700">{s.description}</div>}
                {onOpenPlan && (s as { plan?: unknown }).plan != null && <button onClick={() => onOpenPlan(s)} className="mr-3 mt-1 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><NotebookPen className="h-4 w-4" /> Open lesson plan</button>}
                {s.file_path && <button onClick={() => openStaffFile(s.file_path!, `${s.title}${staffNames ? ` – ${staffNames.get(s.staff_id) ?? "staff member"}` : ""}`)} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Paperclip className="h-4 w-4" /> {s.file_name || "Open file"}</button>}
                {s.review_comment && <div className={cn("mt-1 text-sm", s.status === "needs_changes" ? "text-red-700" : "text-slate-600")}>Management: {s.review_comment}</div>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Badge tone={WORK_STATUS[s.status].tone}>{WORK_STATUS[s.status].label}</Badge>
                {reviewer && s.status !== "reviewed" && <Button size="sm" variant="gold" className="h-8 px-2" onClick={() => review(s, "reviewed")}><Check className="h-4 w-4" /> Reviewed</Button>}
                {reviewer && s.status === "submitted" && <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => review(s, "needs_changes")}>Needs changes</Button>}
                {reviewer && s.status === "reviewed" && <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => review(s, "submitted")}>Undo</Button>}
                {!reviewer && s.status !== "reviewed" && onEdit && <button onClick={() => onEdit(s)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-700" title="Edit"><Pencil className="h-4 w-4" /></button>}
                {(reviewer || s.status !== "reviewed") && <button onClick={() => remove(s)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600" title="Delete"><Trash2 className="h-4 w-4" /></button>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export const NewWorkButton = ({ onClick }: { onClick: () => void }) => <Button size="sm" variant="gold" onClick={onClick}><Plus className="h-4 w-4" /> Submit work</Button>;
