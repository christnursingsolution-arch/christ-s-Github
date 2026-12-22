import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Laptop, Paperclip } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, PageHeader, Spinner, Textarea } from "@/components/ui";
import { lookup, useGroups, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { useMyStudent } from "@/lib/portal";
import { formatDate, formatDateTime, friendlyError } from "@/lib/utils";
import {
  BUCKET, embedUrl, isVideoFile, KIND_ORDER, useOnlineFileUrl, KINDS, MAX_FILE, openOnlineFile, safeName, useOnlineItems, useOnlineSubmissions,
  type OnlineItem, type OnlineSubmission,
} from "@/lib/onlineLearning";
import { NotLinked } from "./MyAttendance";

/** Learner portal: the online work of the learner's class(es) – textbook, videos, links, notes and tasks to hand in. */
export default function MyOnlineLearning({ only, embedded }: { only?: "materials" | "tasks"; embedded?: boolean } = {}) {
  const me = useMyStudent();
  const extra = useQuery({
    queryKey: ["my-extra-groups", me.data?.id],
    enabled: Boolean(me.data?.id),
    queryFn: async () => {
      const { data, error } = await supabase.from("student_courses").select("group_id").eq("student_id", me.data!.id).eq("status", "active");
      if (error) return [];
      return (data as { group_id: string | null }[]).map((r) => r.group_id).filter(Boolean) as string[];
    },
  });
  const groupIds = [...new Set([me.data?.group_id, ...(extra.data ?? [])].filter(Boolean) as string[])];
  const items = useOnlineItems(groupIds);
  const groups = lookup(useGroups().data);
  const modules = lookup(useModules().data);
  const list = (items.data ?? []).filter((i) => i.published && (!only || (only === "tasks") === (i.kind === "task")));
  const subs = useOnlineSubmissions((items.data ?? []).filter((i) => i.published).filter((i) => i.kind === "task").map((i) => i.id), me.data?.id);
  const [kind, setKind] = useState<"all" | OnlineItem["kind"]>("all");

  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const subMap = new Map((subs.data ?? []).map((s) => [s.item_id, s]));
  const open = list.filter((i) => i.kind === "task" && !subMap.has(i.id)).length;
  const present = KIND_ORDER.filter((k) => list.some((i) => i.kind === k));

  return (
    <div>
      {!embedded && <PageHeader title="Online learning" description="Your textbook, videos, links, notes and tasks from your facilitator." />}
      {items.isLoading || extra.isLoading ? <Spinner /> : !list.length ? (
        <EmptyState icon={<Laptop className="h-6 w-6" />} title={only === "tasks" ? "No assessments yet" : only === "materials" ? "No learning materials yet" : "No online work yet"} description="When your facilitator puts work online, it appears here." />
      ) : (
        <>
          {open > 0 && <div className="mb-4"><Alert tone="gold">You have {open} task{open > 1 ? "s" : ""} still to hand in.</Alert></div>}
          {present.length > 1 && <div className="mb-4 flex flex-wrap gap-2">
            {(["all", ...present] as const).map((k) => (
              <button key={k} onClick={() => setKind(k)} className={`rounded-xl px-3 py-1.5 text-sm ${kind === k ? "bg-brand-800 font-semibold text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
                {k === "all" ? "Everything" : KINDS[k].plural}
              </button>
            ))}
          </div>}
          <div className="space-y-4">
            {present.filter((k) => kind === "all" || kind === k).map((k) => (
              <Card key={k}>
                <CardHeader title={KINDS[k].plural} />
                <ul className="divide-y divide-slate-100">
                  {list.filter((i) => i.kind === k).map((i) => (
                    <ItemView key={i.id} item={i} sub={subMap.get(i.id)} studentId={me.data!.id}
                      context={[groupIds.length > 1 ? groups.get(i.group_id)?.name : null, i.module_id ? [modules.get(i.module_id)?.code, modules.get(i.module_id)?.title].filter(Boolean).join(" ") : null].filter(Boolean).join(" · ")} />
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ItemView({ item: i, sub, studentId, context }: { item: OnlineItem; sub?: OnlineSubmission; studentId: string; context: string }) {
  const Icon = KINDS[i.kind].icon;
  const embed = i.kind === "video" ? embedUrl(i.url) : null;
  const [show, setShow] = useState(false);
  const playable = i.kind === "video" && isVideoFile(i.file_name);
  const media = useOnlineFileUrl(i.file_path, i.kind === "picture" || (playable && show));
  return (
    <li className="p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-800">{i.title}</span>
            {i.kind === "task" && (sub?.marked_at ? <Badge tone="green">Marked</Badge> : sub ? <Badge tone="blue">Handed in</Badge> : <Badge tone="gold">To do</Badge>)}
            {i.due_date && <Badge tone={!sub && i.due_date < new Date().toISOString().slice(0, 10) ? "red" : "slate"}>Hand in by {formatDate(i.due_date)}</Badge>}
          </div>
          {context && <div className="text-xs text-slate-500">{context}</div>}
          {i.description && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{i.description}</p>}
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            {embed && <button onClick={() => setShow(!show)} className="text-brand-700 underline">{show ? "Hide video" : "Watch video"}</button>}
            {i.url && <a href={i.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-700 underline"><ExternalLink className="h-4 w-4" /> {i.kind === "video" ? "Open on YouTube" : "Open link"}</a>}
            {playable && !embed && <button onClick={() => setShow(!show)} className="text-brand-700 underline">{show ? "Hide video" : "Watch video"}</button>}
            {i.file_path && i.kind !== "picture" && !playable && <button onClick={() => openOnlineFile(i.file_path!)} className="inline-flex items-center gap-1 text-brand-700 underline"><Paperclip className="h-4 w-4" /> {i.kind === "textbook" ? "Open the textbook" : /\.pdf$/i.test(i.file_name ?? "") ? "Open PDF" : i.file_name ?? "Open file"}</button>}
          </div>
          {embed && show && (
            <div className="mt-3 aspect-video w-full max-w-2xl overflow-hidden rounded-xl bg-black">
              <iframe src={embed} title={i.title} className="h-full w-full" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
            </div>
          )}
          {playable && show && !embed && (
            <div className="mt-3 w-full max-w-2xl overflow-hidden rounded-xl bg-black">
              {media.data ? <video src={media.data} controls playsInline preload="metadata" className="max-h-[70vh] w-full" /> : <div className="p-6 text-center text-sm text-white">Loading the video…</div>}
            </div>
          )}
          {i.kind === "picture" && i.file_path && (
            media.data
              ? <a href={media.data} target="_blank" rel="noopener noreferrer" className="mt-3 block w-fit"><img src={media.data} alt={i.title} loading="lazy" className="max-h-80 max-w-full rounded-xl border border-slate-200 object-contain" /></a>
              : <div className="mt-3 h-40 w-64 animate-pulse rounded-xl bg-slate-100" />
          )}
          {i.kind === "task" && <HandIn item={i} sub={sub} studentId={studentId} />}
        </div>
      </div>
    </li>
  );
}

function HandIn({ item, sub, studentId }: { item: OnlineItem; sub?: OnlineSubmission; studentId: string }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(sub?.answer_text ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(!sub);

  if (sub?.marked_at) {
    return (
      <div className="mt-3 rounded-xl border border-green-200 bg-green-50 p-3 text-sm">
        {sub.mark != null && <div className="font-semibold text-green-800">Your mark: {Number(sub.mark)}{item.total_marks ? ` / ${Number(item.total_marks)}` : ""}</div>}
        {sub.feedback && <div className="mt-1 whitespace-pre-wrap text-slate-700"><span className="font-semibold">Feedback:</span> {sub.feedback}</div>}
        <div className="mt-1 text-xs text-slate-500">Handed in {formatDateTime(sub.submitted_at)}</div>
      </div>
    );
  }
  if (sub && !editing) {
    return (
      <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
        <div className="font-semibold text-blue-900">Handed in {formatDateTime(sub.submitted_at)} – waiting for your facilitator to mark it.</div>
        {sub.file_name && <div className="mt-1 text-xs text-slate-600">File: {sub.file_name}</div>}
        <button onClick={() => setEditing(true)} className="mt-2 text-xs text-brand-700 underline">Change my answer</button>
      </div>
    );
  }

  async function submit() {
    setMsg(null);
    if (!text.trim() && !file && !sub?.file_path) return setMsg({ ok: false, text: "Type your answer or choose a file." });
    if (file && file.size > MAX_FILE) return setMsg({ ok: false, text: "The file is too big (50 MB at most)." });
    setBusy(true);
    let path = sub?.file_path ?? null, name = sub?.file_name ?? null;
    if (file) {
      path = `submissions/${item.id}/${studentId}/${Date.now()}-${safeName(file.name)}`;
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
      if (up.error) { setBusy(false); return setMsg({ ok: false, text: `The file could not be uploaded: ${up.error.message}` }); }
      name = file.name.slice(0, 120);
    }
    const row = { answer_text: text.trim() || null, file_path: path, file_name: name };
    const { error } = sub
      ? await supabase.from("online_submissions" as never).update(row as never).eq("id", sub.id)
      : await supabase.from("online_submissions" as never).insert({ ...row, item_id: item.id, student_id: studentId } as never);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: friendlyError(error) });
    setMsg({ ok: true, text: "Handed in. Your facilitator will mark it." });
    setEditing(false);
    queryClient.invalidateQueries({ queryKey: ["online_submissions"] });
  }

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <Field label="Your answer"><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your answer here…" /></Field>
      <Field label="Or add a file (optional – PDF, Word or a photo of your work)" hint={sub?.file_name ? `Now: ${sub.file_name}` : undefined}>
        <input type="file" accept=".pdf,.doc,.docx,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
      </Field>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      <div className="flex gap-2">
        <Button variant="primary" onClick={submit} loading={busy}>Hand in</Button>
        {sub && <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>}
      </div>
    </div>
  );
}
