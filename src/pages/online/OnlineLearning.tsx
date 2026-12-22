import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, EyeOff, ExternalLink, Laptop, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import { cn, formatDate, formatDateTime, friendlyError } from "@/lib/utils";
import {
  ADD_ORDER, BUCKET, KINDS, MAX_FILE, openOnlineFile, safeName, useOnlineFileUrl, useOnlineItems, useOnlineSubmissions,
  type OnlineItem, type OnlineKind, type OnlineSubmission,
} from "@/lib/onlineLearning";

const MODE_LABEL: Record<string, string> = { online: "online", blended: "blended", face_to_face: "contact" };

/** Management, admin and facilitators: put work online for a class (videos, links, textbook, notes, tasks) and mark what learners hand in. */
export default function OnlineLearning() {
  const groups = useTeachingGroups();
  const { isAdmin } = useAuth();
  const list = useMemo(() => [...(groups.data ?? [])].filter((g) => g.is_active)
    .sort((a, b) => Number(b.learning_mode !== "face_to_face") - Number(a.learning_mode !== "face_to_face") || a.name.localeCompare(b.name)), [groups.data]);
  const [groupId, setGroupId] = useState("");
  useEffect(() => { if (!groupId && list.length) setGroupId(list[0].id); }, [list, groupId]);
  const group = list.find((g) => g.id === groupId);
  const items = useOnlineItems(groupId ? [groupId] : []);
  const [tab, setTab] = useState<"work" | "marking" | "progress">("work");
  const [editing, setEditing] = useState<OnlineItem | "new" | null>(null);

  if (groups.isLoading) return <Spinner />;
  return (
    <div>
      <PageHeader title="Online learning" description="Put work online for a class – PDFs, videos, pictures, links and tasks (and the textbook once) – and mark what learners hand in." />
      {!list.length ? (
        <EmptyState icon={<Laptop className="h-6 w-6" />} title="No classes" description={isAdmin ? "There are no active classes yet. Add a class under Classes first." : "You are not the facilitator of an active class yet."} />
      ) : (
        <>
          <Card className="mb-4 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Class" className="min-w-[260px] flex-1">
                <Select value={groupId} onChange={(e) => { setGroupId(e.target.value); setEditing(null); }}>
                  {list.map((g) => <option key={g.id} value={g.id}>{g.name} ({MODE_LABEL[g.learning_mode] ?? g.learning_mode})</option>)}
                </Select>
              </Field>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {(["work", "marking", ...(isAdmin && group?.learning_mode === "online" ? ["progress"] as const : [])] as const).map((t) => (
                  <button key={t} onClick={() => setTab(t)} className={cn("rounded-lg px-4 py-2 text-sm", tab === t ? "bg-brand-800 font-semibold text-white" : "text-slate-600")}>
                    {t === "work" ? "Work" : t === "marking" ? "Marking" : "Progress"}
                  </button>
                ))}
              </div>
            </div>
            {group && group.learning_mode === "face_to_face" && (
              <p className="mt-2 text-xs text-slate-500">This is a contact class. Work you add here is also shown to its learners in their portal.</p>
            )}
          </Card>
          {!group ? <Spinner /> : items.data === null ? (
            <Alert tone="gold">Online learning is not switched on yet. Run database update 098 (supabase/migrations/20261215000098_online_learning.sql) in Supabase.</Alert>
          ) : items.isLoading ? <Spinner /> : tab === "work" ? (
            <WorkTab group={group} classes={isAdmin ? list : []} items={items.data ?? []} editing={editing} setEditing={setEditing} />
          ) : tab === "progress" && isAdmin ? (
            <ProgressTab groupId={groupId} />
          ) : (
            <MarkingTab groupId={groupId} tasks={(items.data ?? []).filter((i) => i.kind === "task")} />
          )}
        </>
      )}
    </div>
  );
}

/** Small preview of an uploaded picture. */
function Thumb({ path, alt }: { path: string; alt: string }) {
  const url = useOnlineFileUrl(path);
  return url.data ? <img src={url.data} alt={alt} loading="lazy" className="mt-2 max-h-32 rounded-lg border border-slate-200 object-contain" /> : <div className="mt-2 h-24 w-36 animate-pulse rounded-lg bg-slate-100" />;
}

/** "Hand_washing-steps.pdf" → "Hand washing steps" */
const fileTitle = (name: string) => (name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || name).slice(0, 200);

type ClassOpt = { id: string; name: string; qualification_id: string | null };

function WorkTab({ group, classes, items, editing, setEditing }: { group: { id: string; qualification_id: string | null }; classes: ClassOpt[]; items: OnlineItem[]; editing: OnlineItem | "new" | null; setEditing: (v: OnlineItem | "new" | null) => void }) {
  const queryClient = useQueryClient();
  const modules = useModules(group.qualification_id);
  const moduleMap = lookup(modules.data);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["online_items"] });
  async function togglePublished(i: OnlineItem) {
    const { error } = await supabase.from("online_items" as never).update({ published: !i.published } as never).eq("id", i.id);
    if (error) alert(friendlyError(error)); else refresh();
  }
  async function remove(i: OnlineItem) {
    if (!confirm(`Delete “${i.title}”? Learners will no longer see it${i.kind === "task" ? ", and their handed-in work for it is deleted too" : ""}.`)) return;
    if (i.file_path) await supabase.storage.from(BUCKET).remove([i.file_path]);
    const { error } = await supabase.from("online_items" as never).delete().eq("id", i.id);
    if (error) alert(friendlyError(error)); else refresh();
  }

  return (
    <div className="space-y-4">
      {editing === "new" ? (
        <ItemForm key="new" hasTextbook={items.some((x) => x.kind === "textbook")} groupId={group.id} qualificationId={group.qualification_id} otherClasses={editing === "new" ? classes.filter((c) => c.id !== group.id) : []} modules={modules.data ?? []} item={null}
          onDone={() => { setEditing(null); refresh(); }} />
      ) : (
        <Button variant="primary" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add work</Button>
      )}
      {!items.length && editing !== "new" && (
        <EmptyState icon={<Laptop className="h-6 w-6" />} title="No work yet" description="Click “Add work” to put a PDF, a video, pictures, a link or a task online for this class." />
      )}
      {items.length > 0 && (
        <Card>
          <ul className="divide-y divide-slate-100">
              {items.map((i) => editing !== "new" && editing?.id === i.id ? (
                <li key={i.id} className="bg-brand-50/40 p-3">
                  <ItemForm hasTextbook={items.some((x) => x.kind === "textbook")} groupId={group.id} qualificationId={group.qualification_id} otherClasses={[]} modules={modules.data ?? []} item={i}
                    onDone={() => { setEditing(null); refresh(); }} />
                </li>
              ) : (
                <li key={i.id} className="flex flex-wrap items-start gap-3 p-4">
                  {(() => { const Icon = KINDS[i.kind].icon; return <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />; })()}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-brand-900">{i.title}</span>
                      <Badge tone="slate">{KINDS[i.kind].label}</Badge>
                      {!i.published && <Badge tone="slate">Hidden from learners</Badge>}
                      {i.due_date && <Badge tone="gold">Due {formatDate(i.due_date)}</Badge>}
                      {i.total_marks != null && <Badge tone="blue">{Number(i.total_marks)} marks</Badge>}
                    </div>
                    {i.module_id && <div className="text-xs text-slate-500">{moduleMap.get(i.module_id)?.code} {moduleMap.get(i.module_id)?.title}</div>}
                    {i.description && <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-slate-600">{i.description}</p>}
                    {i.kind === "picture" && i.file_path && <Thumb path={i.file_path} alt={i.title} />}
                    <div className="mt-2 flex flex-wrap gap-3 text-xs">
                      {i.url && <a href={i.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-700 underline"><ExternalLink className="h-3 w-3" /> Open link</a>}
                      {i.file_path && <button onClick={() => openOnlineFile(i.file_path!)} className="inline-flex items-center gap-1 text-brand-700 underline"><Paperclip className="h-3 w-3" /> {i.file_name ?? "File"}</button>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button variant="outline" size="sm" onClick={() => setEditing(i)} title="Edit or correct"><Pencil className="h-4 w-4" /> Edit</Button>
                    <Button variant="ghost" size="sm" onClick={() => togglePublished(i)} title={i.published ? "Hide from learners" : "Show to learners"}>
                      {i.published ? <><EyeOff className="h-4 w-4" /> Hide</> : <><Eye className="h-4 w-4" /> Show</>}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => remove(i)} title="Delete"><Trash2 className="h-4 w-4 text-red-600" /> <span className="text-red-600">Delete</span></Button>
                  </div>
                </li>
              ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function ItemForm({ groupId, qualificationId, otherClasses, modules, item, onDone, hasTextbook = false }: { groupId: string; qualificationId: string | null; otherClasses: ClassOpt[]; hasTextbook?: boolean; modules: { id: string; code: string | null; title: string }[]; item: OnlineItem | null; onDone: () => void }) {
  const [kind, setKind] = useState<OnlineKind>(item?.kind ?? "notes");
  const [title, setTitle] = useState(item?.title ?? "");
  const [moduleId, setModuleId] = useState(item?.module_id ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [url, setUrl] = useState(item?.url ?? "");
  const [due, setDue] = useState(item?.due_date ?? "");
  const [marks, setMarks] = useState(item?.total_marks != null ? String(item.total_marks) : "");
  const [published, setPublished] = useState(item?.published ?? true);
  const [file, setFile] = useState<File | null>(null);
  const [pictures, setPictures] = useState<File[]>([]);
  const [dropFile, setDropFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [alsoFor, setAlsoFor] = useState<string[]>([]);
  const wantsUrl = kind === "video" || kind === "link";
  const wantsFile = kind !== "link";

  /** No title typed: use the file name, the link, the first line of the text, or the type and date. */
  function autoTitle() {
    const typed = title.trim();
    if (typed) return typed;
    const f = file ?? pictures[0];
    if (f) return fileTitle(f.name);
    if (item?.file_name) return fileTitle(item.file_name);
    const firstLine = description.trim().split("\n")[0]?.trim();
    if (firstLine) return firstLine.slice(0, 80) + (firstLine.length > 80 ? "…" : "");
    if (url.trim()) { try { return new URL(url.trim()).hostname.replace(/^www\./, ""); } catch { /* not a link */ } }
    return `${KINDS[kind].label} – ${new Date().toLocaleDateString("en-ZA")}`;
  }

  async function save() {
    setError("");
    const link = url.trim();
    if (title.trim().length > 200) return setError(`The title is too long (${title.trim().length} characters – 200 at most). Keep the title short, e.g. “Task 1 – Infection control”, and put the rest in the box below.`);
    if (link && !/^https?:\/\//i.test(link)) return setError("The link must start with https://");
    if (kind === "link" && !link) return setError("Paste the link.");
    if (kind === "textbook" && !file && !item?.file_path) return setError("Choose the PDF of the textbook.");
    const keepsFile = Boolean(item?.file_path) && !dropFile;
    if (kind === "video" && !link && !file && !keepsFile) return setError("Choose the video file, or paste a YouTube link.");
    if ((kind === "notes" || kind === "task") && dropFile && !file && !description.trim()) return setError("Type the notes or instructions, or choose a file.");
    if (kind === "picture" && !item && !pictures.length) return setError("Choose one or more pictures.");
    if (kind === "picture" && item && !file && !item.file_path) return setError("Choose the picture.");
    const tooBig = [file, ...pictures].find((f) => f && f.size > MAX_FILE);
    if (tooBig) return setError(`${tooBig.name} is too big (50 MB at most).${kind === "video" ? " Shorten the video, or put it on YouTube (Unlisted) and paste the link." : ""}`);
    if (marks && !(Number(marks) > 0)) return setError("Total marks must be a number above 0.");
    setBusy(true);
    const row = {
      group_id: groupId, kind, title: autoTitle(), module_id: moduleId || null, description: description.trim() || null,
      url: wantsUrl && link ? link : null, due_date: kind === "task" && due ? due : null,
      total_marks: kind === "task" && marks ? Number(marks) : null, published,
    };
    const friendly = (e: unknown) => /online_items_kind_check/i.test(String((e as { message?: string })?.message)) ? "Pictures are not switched on yet – run database update 115 in Supabase first." : friendlyError(e);

    /** Add one item (with its file) for one class. Returns an error text or null. */
    async function addOne(gid: string, mod: string | null, f: File | null, t: string): Promise<string | null> {
      const { data, error } = await supabase.from("online_items" as never).insert({ ...row, group_id: gid, module_id: mod, title: t } as never).select("id").single();
      if (error) return friendly(error);
      if (!f) return null;
      const id = (data as { id: string }).id;
      const path = `items/${id}/${Date.now()}-${safeName(f.name)}`;
      const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined });
      if (up.error) return `the file ${f.name} could not be uploaded (${up.error.message})`;
      const { error: e2 } = await supabase.from("online_items" as never).update({ file_path: path, file_name: f.name.slice(0, 120) } as never).eq("id", id);
      return e2 ? friendly(e2) : null;
    }

    const problems: string[] = [];
    const targets = [{ id: groupId, name: "this class", mod: row.module_id },
      ...otherClasses.filter((x) => alsoFor.includes(x.id)).map((c) => ({ id: c.id, name: c.name, mod: c.qualification_id === qualificationId ? row.module_id : null }))];

    if (item) {
      // Changing existing work (this class only).
      const { error } = await supabase.from("online_items" as never).update(row as never).eq("id", item.id);
      if (error) { setBusy(false); return setError(friendly(error)); }
      if (file && wantsFile) {
        const path = `items/${item.id}/${Date.now()}-${safeName(file.name)}`;
        const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
        if (up.error) { setBusy(false); return setError(`The work is saved, but the file could not be uploaded: ${up.error.message}`); }
        const { error: e2 } = await supabase.from("online_items" as never).update({ file_path: path, file_name: file.name.slice(0, 120) } as never).eq("id", item.id);
        if (e2) { setBusy(false); return setError(friendly(e2)); }
        if (item.file_path) await supabase.storage.from(BUCKET).remove([item.file_path]);
      } else if (dropFile && item.file_path) {
        const { error: e3 } = await supabase.from("online_items" as never).update({ file_path: null, file_name: null } as never).eq("id", item.id);
        if (e3) { setBusy(false); return setError(friendly(e3)); }
        await supabase.storage.from(BUCKET).remove([item.file_path]);
      }
    } else {
      const files: (File | null)[] = kind === "picture" ? pictures : [wantsFile ? file : null];
      for (const t of targets) {
        for (const [n, f] of files.entries()) {
          const name = !title.trim() && f ? fileTitle(f.name) : files.length > 1 ? `${row.title} (${n + 1} of ${files.length})` : row.title;
          const err = await addOne(t.id, t.mod, f, name.slice(0, 200));
          if (err) problems.push(`${t.name}: ${err}`);
        }
      }
    }
    setBusy(false);
    if (problems.length) return setError(`Not everything was saved – ${problems.join("; ")}`);
    onDone();
  }

  return (
    <Card className="p-5">
      <div className="mb-3 text-base font-semibold text-slate-800">{item ? `Edit: ${item.title}` : "Add work"}</div>
      {item && <p className="mb-3 text-xs text-slate-500">Correct anything below and click “Save changes”. To replace the file, choose a new one; to keep it, leave the file box empty.{item.kind === "task" ? " A task stays a task, so learners' handed-in work is kept." : ""}</p>}
      <div className="mb-4 flex flex-wrap gap-2">
        {ADD_ORDER.filter((k) => k !== "textbook" || !hasTextbook || item?.kind === "textbook").map((k) => {
          const Icon = KINDS[k].icon;
          return (
            <button key={k} type="button" disabled={Boolean(item) && (item!.kind === "task" || k === "task")} onClick={() => setKind(k)}
              className={cn("inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm disabled:opacity-40", kind === k ? "border-brand-700 bg-brand-50 font-semibold text-brand-800" : "border-slate-200 text-slate-600")}>
              <Icon className="h-4 w-4" /> {KINDS[k].label}
            </button>
          );
        })}
      </div>
      <p className="mb-3 text-xs text-slate-500">{KINDS[kind].hint}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title (optional)" className="sm:col-span-2" hint={title.length > 150 ? `${title.length} / 200 characters` : "Leave empty and the file name (or the first line of the text) is used."}><Input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "task" ? "e.g. Task 1 – Infection control" : kind === "textbook" ? "e.g. Home-Based Care textbook" : ""} /></Field>
        {modules.length > 0 && (
          <Field label="Module (optional)" className="sm:col-span-2">
            <Select value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
              <option value="">– Whole course –</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{m.code ? `${m.code} · ` : ""}{m.title}</option>)}
            </Select>
          </Field>
        )}
        {kind === "link" && (
          <Field label="Link" required className="sm:col-span-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </Field>
        )}
        <Field label={kind === "task" ? "What must learners do? (questions / instructions)" : kind === "notes" ? "Notes (optional if you upload a file)" : "Description (optional)"} className="sm:col-span-2">
          <Textarea rows={kind === "task" || kind === "notes" ? 10 : 3} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder={kind === "task" ? "1. Explain …\n2. List …" : ""} />
        </Field>
        {kind === "picture" ? (
          <Field label={item ? "Picture" : "Pictures"} required={!item?.file_path} className="sm:col-span-2"
            hint={item?.file_name ? `Now: ${item.file_name}. Choose a new picture only to replace it.` : pictures.length ? `${pictures.length} picture${pictures.length > 1 ? "s" : ""} chosen.` : "You can choose several pictures at once (hold Ctrl, or select them on your phone)."}>
            <input type="file" accept="image/*" multiple={!item}
              onChange={(e) => { const list = Array.from(e.target.files ?? []); if (item) setFile(list[0] ?? null); else setPictures(list); }}
              className="block w-full text-sm" />
          </Field>
        ) : wantsFile && (
          <Field label={kind === "textbook" ? "Textbook (PDF)" : kind === "video" ? "Upload a video from your computer or phone" : kind === "notes" ? "PDF (or Word / slides)" : "File (optional – PDF, Word, slides)"} required={kind === "textbook" && !item?.file_path} className="sm:col-span-2"
            hint={item?.file_name ? `Now: ${item.file_name}. Choose a new file only to replace it.` : kind === "video" ? "MP4 works best. 50 MB at most (about 3 to 5 minutes). For longer videos use a YouTube link below." : "50 MB at most."}>
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              accept={kind === "textbook" ? "application/pdf" : kind === "video" ? "video/*" : ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,image/*"}
              className="block w-full text-sm" />
          </Field>
        )}
        {item?.file_path && !file && (kind === "video" || kind === "notes" || kind === "task") && (
          <label className="flex items-center gap-2 text-sm text-red-700 sm:col-span-2">
            <input type="checkbox" checked={dropFile} onChange={(e) => setDropFile(e.target.checked)} /> Remove the current file ({item.file_name ?? "file"})
          </label>
        )}
        {kind === "video" && (
          <Field label="Or paste a YouTube link (optional)" className="sm:col-span-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </Field>
        )}
        {kind === "task" && (
          <>
            <Field label="Hand in by (optional)"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            <Field label="Total marks (optional)"><Input type="number" min="1" value={marks} onChange={(e) => setMarks(e.target.value)} /></Field>
          </>
        )}
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} /> Learners can see this now
        </label>
      </div>
      {otherClasses.length > 0 && (
        <div className="mt-4 rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-slate-800">Also add this work to other classes (optional)</div>
            <div className="flex gap-3 text-xs">
              <button type="button" className="text-brand-700 underline" onClick={() => setAlsoFor(otherClasses.map((c) => c.id))}>Select all</button>
              <button type="button" className="text-brand-700 underline" onClick={() => setAlsoFor([])}>Clear</button>
            </div>
          </div>
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {otherClasses.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={alsoFor.includes(c.id)} onChange={(e) => setAlsoFor((a) => e.target.checked ? [...a, c.id] : a.filter((x) => x !== c.id))} /> {c.name}
              </label>
            ))}
          </div>
        </div>
      )}
      {error && <div className="mt-3"><Alert tone="red">{error}</Alert></div>}
      <div className="mt-4 flex gap-2">
        <Button variant="primary" onClick={save} loading={busy}>{item ? "Save changes" : alsoFor.length ? `Add to ${alsoFor.length + 1} classes` : "Add"}</Button>
        <Button variant="ghost" onClick={onDone} disabled={busy}>Cancel</Button>
      </div>
    </Card>
  );
}

interface Learner { id: string; first_names: string; surname: string; student_number: string | null }

/** Management / administrators: each online learner's own overall progress %. */
function ProgressTab({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const learners = useQuery({
    queryKey: ["online-class-progress", groupId],
    queryFn: () => fetchClassLearners<Learner & { online_progress: number | null }>(groupId, ["active", "pending"], "id, first_names, surname, student_number, online_progress"),
  });
  const [vals, setVals] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  useEffect(() => {
    if (learners.data) setVals(Object.fromEntries(learners.data.map((l) => [l.id, l.online_progress != null ? String(Math.round(Number(l.online_progress))) : ""])));
  }, [learners.data]);

  async function save() {
    setMsg(null);
    const changed = (learners.data ?? []).filter((l) => (vals[l.id] ?? "") !== (l.online_progress != null ? String(Math.round(Number(l.online_progress))) : ""));
    for (const l of changed) {
      const v = vals[l.id].trim();
      if (v && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > 100)) return setMsg({ tone: "red", text: `${l.first_names} ${l.surname}: type a number from 0 to 100.` });
    }
    setSaving(true);
    for (const l of changed) {
      const v = vals[l.id].trim();
      const { error } = await supabase.from("students").update({ online_progress: v ? Number(v) : null } as never).eq("id", l.id);
      if (error) {
        setSaving(false);
        return setMsg({ tone: "red", text: /online_progress/.test(error.message) ? "Run database update 121 in Supabase first." : friendlyError(error) });
      }
    }
    setSaving(false);
    setMsg({ tone: "green", text: changed.length ? `Saved for ${changed.length} learner${changed.length === 1 ? "" : "s"}.` : "Nothing changed." });
    qc.invalidateQueries({ queryKey: ["online-class-progress", groupId] });
  }

  if (learners.isLoading) return <Spinner />;
  if (learners.error) return <Alert>{friendlyError(learners.error)}</Alert>;
  const list = learners.data ?? [];
  if (!list.length) return <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="No learners in this class" />;
  return (
    <Card>
      <CardHeader title="Learner progress" description="Type each learner's overall progress (0–100 %) from your records. The learner sees it in My Progress." />
      <ul className="divide-y divide-slate-100">
        {list.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-slate-800">{l.surname}, {l.first_names}</div>
              <div className="text-xs text-slate-500">{l.student_number}</div>
            </div>
            <div className="flex items-center gap-1">
              <Input inputMode="numeric" className="h-9 w-20 text-right" value={vals[l.id] ?? ""} placeholder="—" aria-label={`Progress of ${l.first_names} ${l.surname}`}
                onChange={(e) => setVals((v) => ({ ...v, [l.id]: e.target.value.replace(/[^0-9.,]/g, "").replace(",", ".") }))} />
              <span className="text-sm text-slate-500">%</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
        <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save progress"}</Button>
        {msg && <span className={cn("text-sm", msg.tone === "green" ? "text-green-700" : "text-red-700")}>{msg.text}</span>}
      </div>
    </Card>
  );
}

function MarkingTab({ groupId, tasks }: { groupId: string; tasks: OnlineItem[] }) {
  const [taskId, setTaskId] = useState("");
  useEffect(() => { if (!tasks.some((t) => t.id === taskId)) setTaskId(tasks[0]?.id ?? ""); }, [tasks, taskId]);
  const task = tasks.find((t) => t.id === taskId);
  const learners = useQuery({
    queryKey: ["online-class-learners", groupId],
    queryFn: () => fetchClassLearners<Learner>(groupId, ["active", "pending"], "id, first_names, surname, student_number"),
  });
  const subs = useOnlineSubmissions(taskId ? [taskId] : []);
  const byStudent = new Map((subs.data ?? []).map((s) => [s.student_id, s]));
  const [open, setOpen] = useState<string | null>(null);

  if (!tasks.length) return <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="No tasks yet" description="Add a “Task to hand in” under Work. What learners hand in appears here for marking." />;
  const handed = (subs.data ?? []).length;
  const marked = (subs.data ?? []).filter((s) => s.marked_at).length;
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">
        <Field label="Task" className="min-w-[260px] flex-1">
          <Select value={taskId} onChange={(e) => { setTaskId(e.target.value); setOpen(null); }}>
            {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}{t.due_date ? ` – due ${formatDate(t.due_date)}` : ""}</option>)}
          </Select>
        </Field>
        <div className="text-sm text-slate-600">{handed} of {learners.data?.length ?? "…"} handed in · {marked} marked</div>
      </div>
      {learners.isLoading || subs.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-slate-100">
          {(learners.data ?? []).map((l, n) => {
            const s = byStudent.get(l.id);
            return (
              <li key={l.id} className="p-4">
                <button className="flex w-full flex-wrap items-center gap-3 text-left" onClick={() => setOpen(open === l.id ? null : l.id)} disabled={!s}>
                  <span className="w-6 text-xs text-slate-400">{n + 1}.</span>
                  <span className="flex-1 font-medium text-slate-800">{l.surname}, {l.first_names} <span className="text-xs font-normal text-slate-500">{l.student_number}</span></span>
                  {!s ? <Badge tone="slate">Not handed in</Badge>
                    : s.marked_at ? <Badge tone="green">Marked {s.mark != null ? `${Number(s.mark)}${task?.total_marks ? ` / ${Number(task.total_marks)}` : ""}` : ""}</Badge>
                    : <Badge tone="gold">Handed in {formatDateTime(s.submitted_at)} – mark it</Badge>}
                </button>
                {s && open === l.id && task && <MarkForm sub={s} task={task} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function MarkForm({ sub, task }: { sub: OnlineSubmission; task: OnlineItem }) {
  const queryClient = useQueryClient();
  const [mark, setMark] = useState(sub.mark != null ? String(sub.mark) : "");
  const [feedback, setFeedback] = useState(sub.feedback ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    const m = mark.trim() === "" ? null : Number(mark);
    if (m != null && (!(m >= 0) || (task.total_marks != null && m > Number(task.total_marks)))) return setMsg({ ok: false, text: `The mark must be between 0 and ${task.total_marks ?? "the total"}.` });
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("online_submissions" as never).update({ mark: m, feedback: feedback.trim() || null } as never).eq("id", sub.id);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: friendlyError(error) });
    setMsg({ ok: true, text: "Saved – the learner sees the mark and feedback in their portal." });
    queryClient.invalidateQueries({ queryKey: ["online_submissions"] });
  }
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4 text-sm">
      {sub.answer_text && <div><div className="mb-1 font-semibold">Answer</div><div className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3">{sub.answer_text}</div></div>}
      {sub.file_path && <button onClick={() => openOnlineFile(sub.file_path!)} className="inline-flex items-center gap-1 text-brand-700 underline"><Paperclip className="h-4 w-4" /> {sub.file_name ?? "File"}</button>}
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <Field label={`Mark${task.total_marks ? ` (out of ${Number(task.total_marks)})` : ""}`}><Input type="number" min="0" value={mark} onChange={(e) => setMark(e.target.value)} /></Field>
        <Field label="Feedback to the learner"><Textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></Field>
      </div>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      <Button variant="primary" onClick={save} loading={busy}>Save mark</Button>
      <p className="text-xs text-slate-500">Once marked, the learner can no longer change their answer.</p>
    </div>
  );
}
