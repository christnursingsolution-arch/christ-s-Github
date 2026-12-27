import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Megaphone, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { todayIso, useNotices } from "@/lib/portal";
import { cn, formatDate, friendlyError } from "@/lib/utils";

/** Notices on the learners' portal home (all learners, or one class). */
export default function Notices() {
  const { isAdmin, actingUserId } = useAuth();
  const me = actingUserId;
  const qc = useQueryClient();
  const notices = useNotices();
  const groups = useTeachingGroups();
  const groupMap = lookup(groups.data);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [groupId, setGroupId] = useState(isAdmin ? "" : "pick");
  const [important, setImportant] = useState(false);
  const [until, setUntil] = useState("");
  const [postOn, setPostOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);

  if (notices.data === null) {
    return <div><PageHeader title="Notices to learners" /><Alert tone="gold">Run database update 056 in Supabase to switch on notices (see the README).</Alert></div>;
  }

  async function post(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (title.trim().length < 2 || body.trim().length < 2) return setMsg({ tone: "red", text: "Give the notice a title and a message." });
    if (groupId === "pick") return setMsg({ tone: "red", text: "Choose the class." });
    if (until && until < todayIso()) return setMsg({ tone: "red", text: "“Show until” has passed." });
    if (postOn && postOn <= todayIso()) return setMsg({ tone: "red", text: "“Post on” must be a day from tomorrow – or leave it empty to post now." });
    setBusy(true);
    const { error } = await supabase.from("notices").insert({ title: title.trim(), body: body.trim(), group_id: groupId || null, important, show_until: until || null, ...(postOn ? { publish_on: postOn } : {}) } as never);
    setBusy(false);
    if (error) return setMsg({ tone: "red", text: /publish_on/.test(error.message) ? "Run database update 162 in Supabase first to schedule a notice." : friendlyError(error) });
    setMsg({ tone: "green", text: postOn ? `Notice scheduled – the learners see it and get a notification on ${formatDate(postOn)}.` : "Notice posted. The learners see it on their portal and get a notification." });
    setTitle(""); setBody(""); setImportant(false); setUntil(""); setPostOn("");
    void qc.invalidateQueries({ queryKey: ["notices"] });
  }

  async function remove(id: string) {
    if (!window.confirm("Remove this notice from the learners' portal?")) return;
    const { error } = await supabase.from("notices").delete().eq("id", id);
    if (error) setMsg({ tone: "red", text: friendlyError(error) });
    else void qc.invalidateQueries({ queryKey: ["notices"] });
  }

  const today = todayIso();
  return (
    <div>
      <PageHeader title="Notices to learners" description="Post a notice on the learners' portal – for all learners or for one class. Each learner it is meant for gets a notification." />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="New notice" />
          <form onSubmit={post} className="space-y-4 p-5">
            <Field label="For" required>
              <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                {isAdmin ? <option value="">All learners</option> : <option value="pick">Choose your class…</option>}
                {(groups.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            <Field label="Title" required><Input value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Practical exam on Friday" /></Field>
            <Field label="Message" required><Textarea rows={5} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></Field>
            <Field label="Post on (optional)" hint="Choose a later day to schedule it. Empty = post now."><Input type="date" value={postOn} onChange={(e) => setPostOn(e.target.value)} /></Field>
            <Field label="Show until" hint="Leave empty to keep it showing."><Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} className="h-4 w-4 rounded border-slate-300" /> Mark as important
            </label>
            <Button type="submit" loading={busy}><Megaphone className="h-4 w-4" /> Post notice</Button>
          </form>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Posted notices" />
          {notices.isLoading ? <Spinner /> : !notices.data?.length ? <EmptyState icon={<Megaphone className="h-6 w-6" />} title="No notices yet" /> : (
            <ul className="divide-y divide-slate-100">
              {notices.data.map((n) => {
                const expired = Boolean(n.show_until && n.show_until < today);
                return (
                  <li key={n.id} className={cn("px-5 py-3", expired && "opacity-60")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-brand-900">{n.title}</span>
                      {n.important && <Badge tone="gold">Important</Badge>}
                      <Badge tone="slate">{n.group_id ? groupMap.get(n.group_id)?.name ?? "One class" : "All learners"}</Badge>
                      {expired && <Badge tone="slate">No longer shown</Badge>}
                      {(n as { publish_on?: string | null }).publish_on && (n as { publish_on?: string | null }).publish_on! > today && <Badge tone="blue">Scheduled · posts on {formatDate((n as { publish_on?: string | null }).publish_on!)}</Badge>}
                      <span className="ml-auto text-xs text-slate-400">{formatDate(n.created_at)}{n.show_until ? ` · until ${formatDate(n.show_until)}` : ""}</span>
                      {(isAdmin || n.created_by === me) && (
                        <button onClick={() => remove(n.id)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Remove"><Trash2 className="h-4 w-4" /></button>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{n.body}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
