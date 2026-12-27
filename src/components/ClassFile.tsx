import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FolderOpen, Paperclip, Upload } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, Spinner, Textarea } from "@/components/ui";
import { lookup, useGroups, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { formatDate, friendlyError, fullName, shortTime } from "@/lib/utils";

export interface ClassFileEntry {
  id: string; student_id: string; session_id: string | null; title: string; note: string | null;
  file_path: string | null; file_name: string | null; checked_at: string | null; checked_by_name: string | null; created_at: string;
}
export interface RequiredPage {
  session_id: string; session_date: string; start_time: string; group_id: string; module_id: string | null;
  file_note: string | null; content_covered: string | null; filed: boolean; checked: boolean;
}
const MAX = 20 * 1024 * 1024;
const NEEDS_161 = "Run database update 161 in Supabase first (learner class file).";
const err161 = (e: unknown) => (/class_file|function .* does not exist|schema cache/i.test(String((e as { message?: string })?.message ?? e)) ? NEEDS_161 : friendlyError(e));

export function useClassFile(studentId: string | undefined) {
  return useQuery({
    queryKey: ["class-file", studentId],
    enabled: Boolean(studentId),
    queryFn: async () => {
      const [req, ent] = await Promise.all([
        supabase.rpc("class_file_required", { _student_id: studentId }),
        supabase.from("class_file_entries").select("*").eq("student_id", studentId!).order("created_at", { ascending: false }),
      ]);
      if (req.error) throw req.error;
      if (ent.error) throw ent.error;
      return { required: (req.data ?? []) as RequiredPage[], entries: (ent.data ?? []) as ClassFileEntry[] };
    },
  });
}

export async function openClassFile(path: string) {
  const { data, error } = await supabase.storage.from("class-files").createSignedUrl(path, 300);
  if (error) return alert(friendlyError(error));
  window.open(data.signedUrl, "_blank", "noopener");
}

export function FileStatus({ required, filed }: { required: number; filed: number }) {
  if (!required) return <Badge tone="slate">Nothing to file yet</Badge>;
  const behind = required - filed;
  return behind <= 0 ? <Badge tone="green">✓ Up to date ({filed}/{required})</Badge> : <Badge tone="red">Behind – {behind} missing ({filed}/{required})</Badge>;
}

/**
 * The learner's class file. mode "learner": they add pages (photo / file).
 * mode "staff": Management / the lecturer sees it and ticks pages as checked.
 */
export function ClassFilePanel({ studentId, mode }: { studentId: string; mode: "learner" | "staff" }) {
  const file = useClassFile(studentId);
  const groups = useGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const qc = useQueryClient();
  const [adding, setAdding] = useState<RequiredPage | "own" | null>(null);
  const [error, setError] = useState("");

  async function check(id: string, on: boolean) {
    setError("");
    const { error } = await supabase.rpc("check_class_file_entry", { _id: id, _checked: on });
    if (error) return setError(err161(error));
    void qc.invalidateQueries({ queryKey: ["class-file", studentId] });
  }
  async function remove(e: ClassFileEntry) {
    if (!confirm(`Remove “${e.title}” from your class file?`)) return;
    const { error } = await supabase.from("class_file_entries").delete().eq("id", e.id);
    if (error) return setError(err161(error));
    if (e.file_path) await supabase.storage.from("class-files").remove([e.file_path]);
    void qc.invalidateQueries({ queryKey: ["class-file", studentId] });
  }

  const req = file.data?.required ?? [];
  const filedCount = req.filter((r) => r.filed).length;
  const bySession = new Map((file.data?.entries ?? []).filter((e) => e.session_id).map((e) => [e.session_id!, e] as const));
  const own = (file.data?.entries ?? []).filter((e) => !e.session_id || !req.some((r) => r.session_id === e.session_id));
  const label = (r: RequiredPage) => {
    const m = r.module_id ? moduleMap.get(r.module_id) : undefined;
    return [formatDate(r.session_date), shortTime(r.start_time), groupMap.get(r.group_id)?.name, m?.code ?? m?.title].filter(Boolean).join(" · ");
  };

  const entryLine = (e: ClassFileEntry) => (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {e.file_path && <button className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={() => openClassFile(e.file_path!)}><Paperclip className="h-3.5 w-3.5" /> {e.file_name ?? "Open"}</button>}
      <span className="text-xs text-slate-500">filed {formatDate(e.created_at)}</span>
      {e.checked_at ? <Badge tone="green">✓ Checked{e.checked_by_name ? ` by ${e.checked_by_name}` : ""}</Badge> : <Badge tone="gold">Not checked yet</Badge>}
      {mode === "staff" && (e.checked_at
        ? <button className="text-xs text-slate-500 hover:underline" onClick={() => check(e.id, false)}>Undo</button>
        : <Button size="sm" variant="outline" onClick={() => check(e.id, true)}><CheckCircle2 className="h-3.5 w-3.5" /> Mark checked</Button>)}
      {mode === "learner" && !e.checked_at && <button className="text-xs text-red-600 hover:underline" onClick={() => remove(e)}>Remove</button>}
    </div>
  );

  return (
    <Card>
      <CardHeader title={mode === "learner" ? "My class file" : "Class file (portal copy)"}
        description={mode === "learner"
          ? "Your physical class file, also on the portal. When your lecturer asks you to file a class, add a photo or scan of your page here."
          : "What the learner filed on the portal. The lecturer marks “Learners must file this” on the register."}
        action={<div className="flex items-center gap-2"><FileStatus required={req.length} filed={filedCount} />
          {mode === "learner" && !adding && <Button size="sm" variant="outline" onClick={() => setAdding("own")}><Upload className="h-3.5 w-3.5" /> Add other page</Button>}</div>} />
      {error && <div className="px-5 pt-3"><Alert>{error}</Alert></div>}
      {adding && <AddPage studentId={studentId} page={adding === "own" ? null : adding} title={adding === "own" ? "" : `${label(adding)}${adding.file_note ? ` – ${adding.file_note}` : ""}`}
        onDone={() => { setAdding(null); void qc.invalidateQueries({ queryKey: ["class-file", studentId] }); }} />}
      {file.isLoading ? <Spinner /> : file.error ? <div className="p-4"><Alert>{err161(file.error)}</Alert></div> : !req.length && !own.length ? (
        <EmptyState icon={<FolderOpen className="h-6 w-6" />} title="Nothing in the class file yet"
          description={mode === "learner" ? "When your lecturer marks a class as “must be filed”, it shows here." : "No class has been marked “Learners must file this” yet."} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {req.map((r) => {
            const e = bySession.get(r.session_id);
            return (
              <li key={r.session_id} className={`px-5 py-3 ${e ? "" : "bg-red-50/40"}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-800">{label(r)}</div>
                    {r.content_covered && <div className="whitespace-pre-line text-sm text-slate-600">Covered: {r.content_covered}</div>}
                    {r.file_note && <div className="text-sm text-brand-800">To file: {r.file_note}</div>}
                  </div>
                  {!e && (mode === "learner"
                    ? <Button size="sm" variant="gold" onClick={() => setAdding(r)}><Upload className="h-3.5 w-3.5" /> File it</Button>
                    : <Badge tone="red">Not filed</Badge>)}
                </div>
                {e && <div className="mt-1">{entryLine(e)}</div>}
              </li>
            );
          })}
          {own.map((e) => (
            <li key={e.id} className="px-5 py-3">
              <div className="text-sm font-semibold text-slate-800">{e.title} <span className="text-xs font-normal text-slate-500">(own page)</span></div>
              {e.note && <div className="text-sm text-slate-600">{e.note}</div>}
              <div className="mt-1">{entryLine(e)}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AddPage({ studentId, page, title, onDone }: { studentId: string; page: RequiredPage | null; title: string; onDone: () => void }) {
  const [name, setName] = useState(title);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function save() {
    setError("");
    const f = input.current?.files?.[0];
    if (!f) return setError("Choose a photo or file of your page.");
    if (f.size > MAX) return setError("The file is bigger than 20 MB. Take a smaller photo.");
    if (!name.trim()) return setError("Give the page a name.");
    setBusy(true);
    const path = `${studentId}/${crypto.randomUUID()}-${f.name.replace(/[^\w.-]+/g, "_")}`;
    const up = await supabase.storage.from("class-files").upload(path, f, { contentType: f.type || undefined });
    if (up.error) { setBusy(false); return setError(err161(up.error)); }
    const { error } = await supabase.from("class_file_entries").insert({ student_id: studentId, session_id: page?.session_id ?? null, title: name.trim().slice(0, 200), note: note.trim() || null, file_path: path, file_name: f.name } as never);
    setBusy(false);
    if (error) { await supabase.storage.from("class-files").remove([path]); return setError(err161(error)); }
    onDone();
  }

  return (
    <div className="space-y-2 border-b border-gold-200 bg-gold-50/60 px-5 py-4">
      <div className="text-sm font-semibold text-brand-900">{page ? "File this class" : "Add a page to my class file"}</div>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of the page, e.g. Notes – vital signs" />
      <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
      <input ref={input} type="file" accept="image/*,application/pdf,.doc,.docx" capture="environment" className="block text-sm" />
      <p className="text-xs text-slate-500">Take a clear photo of your page with your phone, or choose a PDF / Word file (max 20 MB).</p>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2"><Button size="sm" variant="gold" onClick={save} disabled={busy}>{busy ? "Uploading…" : "Save to my class file"}</Button><Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </div>
  );
}

/** Lecturer / Management: per learner in a class – up to date or behind. */
export function ClassFileOverview({ groupId, onOpen }: { groupId: string; onOpen: (studentId: string) => void }) {
  const data = useQuery({
    queryKey: ["class-file-overview", groupId],
    enabled: Boolean(groupId),
    queryFn: async () => {
      const [o, s] = await Promise.all([
        supabase.rpc("class_file_overview", { _group_id: groupId }),
        supabase.from("students").select("id, first_names, surname, student_number"),
      ]);
      if (o.error) throw o.error;
      const names = new Map(((s.data ?? []) as { id: string; first_names: string; surname: string; student_number: string | null }[]).map((x) => [x.id, x] as const));
      return ((o.data ?? []) as { student_id: string; required: number; filed: number; checked: number; last_filed: string | null }[])
        .map((r) => ({ ...r, s: names.get(r.student_id) })).sort((a, b) => (a.filed - a.required) - (b.filed - b.required) || (a.s ? fullName(a.s as never) : "").localeCompare(b.s ? fullName(b.s as never) : ""));
    },
  });
  if (data.isLoading) return <Spinner />;
  if (data.error) return <div className="p-4"><Alert>{err161(data.error)}</Alert></div>;
  if (!data.data?.length) return <EmptyState icon={<FolderOpen className="h-6 w-6" />} title="No learners in this class" description="" />;
  const behind = data.data.filter((r) => r.filed < r.required).length;
  return (
    <div>
      <div className="px-5 py-2 text-sm text-slate-600">{behind ? <span className="font-semibold text-red-700">{behind} learner{behind === 1 ? " is" : "s are"} behind.</span> : <span className="font-semibold text-brand-700">Everyone is up to date.</span>}</div>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Learner</th><th className="px-4 py-2">Class file</th><th className="px-4 py-2">Checked</th><th className="px-4 py-2">Last filed</th><th /></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {data.data.map((r) => (
            <tr key={r.student_id}>
              <td className="px-4 py-2.5"><div className="font-semibold text-brand-900">{r.s ? fullName(r.s as never) : "Learner"}</div><div className="text-xs text-slate-500">{r.s?.student_number}</div></td>
              <td className="px-4 py-2.5"><FileStatus required={r.required} filed={r.filed} /></td>
              <td className="px-4 py-2.5 text-slate-600">{r.checked} of {r.filed}</td>
              <td className="px-4 py-2.5 text-slate-600">{r.last_filed ? formatDate(r.last_filed) : "—"}</td>
              <td className="px-4 py-2.5 text-right"><Button size="sm" variant="outline" onClick={() => onOpen(r.student_id)}>Open file</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
