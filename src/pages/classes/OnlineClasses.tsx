import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ClipboardList, Copy, ExternalLink, Mail, Pencil, Plus, Video, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { dayDate, PLATFORM_LABELS, SESSION_STATUS, sendOnlineClassEmail, sessionEnd, todayIso, type Platform, type PortalSession } from "@/lib/portal";
import { cn, friendlyError, shortTime } from "@/lib/utils";

interface Draft {
  id?: string;
  group_id: string;
  module_id: string;
  facilitator_id: string;
  session_date: string;
  start_time: string;
  end_time: string;
  platform: Platform;
  meeting_url: string;
  meeting_details: string;
  topic: string;
  email: boolean;
}

const blank = (me: string): Draft => ({
  group_id: "", module_id: "", facilitator_id: me, session_date: todayIso(), start_time: "09:00", end_time: "11:00",
  platform: "teams", meeting_url: "", meeting_details: "", topic: "", email: true,
});

type Row = PortalSession & { attendance: { status: string }[] };

function useOnlineClasses() {
  return useQuery({
    queryKey: ["online-classes"],
    queryFn: async () => {
      const { data, error } = await supabase.from("class_sessions").select("*, attendance(status)").eq("delivery", "online")
        .order("session_date", { ascending: false }).order("start_time", { ascending: false }).limit(500);
      if (error) {
        if (/delivery/.test(error.message)) return null; // database update 056 not run yet
        throw error;
      }
      return data as Row[];
    },
  });
}

export default function OnlineClasses() {
  const { isAdmin, actingUserId } = useAuth();
  const me = actingUserId ?? "";
  const qc = useQueryClient();
  const groups = useTeachingGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const list = useOnlineClasses();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [groupFilter, setGroupFilter] = useState("");
  const [view, setView] = useState<"upcoming" | "history">("upcoming");
  const [notice, setNotice] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const [busyId, setBusyId] = useState("");
  const [cancelling, setCancelling] = useState<Row | null>(null);

  const now = Date.now();
  const rows = (list.data ?? []).filter((r) => !groupFilter || r.group_id === groupFilter);
  const upcoming = rows.filter((r) => r.status === "scheduled" && sessionEnd(r).getTime() >= now - 3600e3)
    .sort((a, b) => `${a.session_date}${a.start_time}`.localeCompare(`${b.session_date}${b.start_time}`));
  const history = rows.filter((r) => !upcoming.includes(r));
  const shown = view === "upcoming" ? upcoming : history;
  const counts = useMemo(() => ({
    held: history.filter((r) => r.status === "held").length,
    cancelled: history.filter((r) => r.status === "cancelled").length,
    noRegister: history.filter((r) => r.status === "scheduled").length,
  }), [history]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["online-classes"] });
    void qc.invalidateQueries({ queryKey: ["class_sessions"] });
  };

  async function email(id: string, kind: "scheduled" | "changed" | "cancelled") {
    const res = await sendOnlineClassEmail(id, kind);
    return res.ok ? `Email: ${res.message}` : `The portal notice was sent, but the email was not: ${res.message}`;
  }

  async function setStatus(r: Row, status: "held") {
    setBusyId(r.id);
    const { error } = await supabase.from("class_sessions").update({ status }).eq("id", r.id);
    setBusyId("");
    if (error) setNotice({ tone: "red", text: friendlyError(error) });
    else { setNotice({ tone: "green", text: "Marked as held. Remember to take the register." }); refresh(); }
  }

  async function addRecording(r: Row) {
    const url = window.prompt("Paste the link to the recording (must start with https://):", r.recording_url ?? "");
    if (url === null) return;
    const clean = url.trim();
    if (clean && !/^https:\/\/\S+$/i.test(clean)) { setNotice({ tone: "red", text: "The link must start with https://" }); return; }
    const { error } = await supabase.from("class_sessions").update({ recording_url: clean || null }).eq("id", r.id);
    if (error) setNotice({ tone: "red", text: friendlyError(error) });
    else { setNotice({ tone: "green", text: clean ? "Recording link saved – the learners were notified." : "Recording link removed." }); refresh(); }
  }

  function copy(r: Row) {
    if (!r.meeting_url) return;
    void navigator.clipboard?.writeText(r.meeting_url);
    setNotice({ tone: "green", text: "Meeting link copied." });
  }

  if (list.data === null) {
    return (
      <div>
        <PageHeader title="Online classes" />
        <Alert tone="gold">Run database update 056 in Supabase to switch on online classes (see the README).</Alert>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Online classes"
        description="Schedule classes on Teams, Google Meet or Zoom. The learners of the class are told in their portal (and by email). Every online class stays in the history."
        actions={<Button variant="gold" onClick={() => setDraft(blank(me))}><Plus className="h-4 w-4" /> Schedule online class</Button>} />
      {notice && <div className="mb-4"><Alert tone={notice.tone}>{notice.text}</Alert></div>}
      {!groups.isLoading && !groups.data?.length && (
        <div className="mb-4"><Alert tone="gold">You aren't allocated to any class yet, so you can't schedule online classes.</Alert></div>
      )}

      {draft && (
        <ClassForm draft={draft} setDraft={setDraft} isAdmin={isAdmin} me={me}
          onSaved={async (id, wasNew, changed) => {
            let text = wasNew ? "Online class scheduled. The learners were notified in their portal." : changed ? "Saved. The learners were told about the change." : "Saved.";
            if (draft.email && (wasNew || changed)) text += " " + (await email(id, wasNew ? "scheduled" : "changed"));
            setNotice({ tone: "green", text });
            setDraft(null);
            refresh();
          }} />
      )}

      {cancelling && (
        <CancelBox row={cancelling} onClose={() => setCancelling(null)}
          onDone={async (sendEmail) => {
            let text = "Class cancelled. The learners were notified in their portal.";
            if (sendEmail) text += " " + (await email(cancelling.id, "cancelled"));
            setNotice({ tone: "gold", text });
            setCancelling(null);
            refresh();
          }} />
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select className="w-full max-w-xs" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
          <option value="">All my classes</option>
          {(groups.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(["upcoming", "history"] as const).map((t) => (
            <button key={t} onClick={() => setView(t)}
              className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", view === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
              {t === "upcoming" ? `Upcoming (${upcoming.length})` : `History (${history.length})`}
            </button>
          ))}
        </div>
        {view === "history" && (
          <span className="text-sm text-slate-500">{counts.held} held · {counts.cancelled} cancelled{counts.noRegister ? ` · ${counts.noRegister} without a register` : ""}</span>
        )}
      </div>

      <Card>
        {list.isLoading ? <Spinner /> : list.error ? <div className="p-4"><Alert>{friendlyError(list.error)}</Alert></div> : !shown.length ? (
          <EmptyState icon={<Video className="h-6 w-6" />} title={view === "upcoming" ? "No online classes coming up" : "No online classes yet"}
            description={view === "upcoming" ? "Click “Schedule online class” to add one." : "Online classes show here once their date has passed."} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((r) => {
              const m = r.module_id ? moduleMap.get(r.module_id) : undefined;
              const st = SESSION_STATUS[r.status ?? "held"];
              const mine = isAdmin || r.facilitator_id === me;
              const past = sessionEnd(r).getTime() < now;
              const present = r.attendance.filter((a) => a.status === "present" || a.status === "late").length;
              return (
                <li key={r.id} className="flex flex-wrap items-start gap-4 px-5 py-4">
                  <div className="w-28 shrink-0">
                    <div className="text-sm font-semibold text-brand-900">{dayDate(r.session_date)}</div>
                    <div className="text-xs text-slate-500">{shortTime(r.start_time)}–{shortTime(r.end_time)}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">{r.topic || m?.title || "Online class"}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {r.platform && <Badge tone="slate">{PLATFORM_LABELS[r.platform]}</Badge>}
                      {r.attendance.length > 0 && <Badge tone="green">{present}/{r.attendance.length} attended</Badge>}
                    </div>
                    <div className="mt-0.5 text-sm text-slate-500">
                      {groupMap.get(r.group_id)?.name ?? "Class"}{m ? ` · ${m.code ?? m.title}` : ""} · {facMap.get(r.facilitator_id ?? "")?.full_name ?? "—"}
                    </div>
                    {r.status === "cancelled" && r.cancel_reason && <div className="mt-1 text-sm text-red-700">Cancelled: {r.cancel_reason}</div>}
                    {r.meeting_details && r.status !== "cancelled" && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{r.meeting_details}</div>}
                    {r.recording_url && <a href={r.recording_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"><ExternalLink className="h-3.5 w-3.5" /> Recording</a>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {r.status === "scheduled" && r.meeting_url && (
                      <>
                        <a href={r.meeting_url} target="_blank" rel="noopener noreferrer"><Button size="sm"><Video className="h-4 w-4" /> Join</Button></a>
                        <Button size="sm" variant="outline" onClick={() => copy(r)} title="Copy the meeting link"><Copy className="h-4 w-4" /></Button>
                      </>
                    )}
                    {r.status !== "cancelled" && mine && (
                      <Link to={`/attendance/${r.id}`}><Button size="sm" variant="outline"><ClipboardList className="h-4 w-4" /> Register</Button></Link>
                    )}
                    {r.status === "scheduled" && mine && past && (
                      <Button size="sm" variant="outline" loading={busyId === r.id} onClick={() => setStatus(r, "held")}>Mark held</Button>
                    )}
                    {r.status === "scheduled" && mine && !past && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setDraft({
                          id: r.id, group_id: r.group_id, module_id: r.module_id ?? "", facilitator_id: r.facilitator_id ?? me, session_date: r.session_date,
                          start_time: shortTime(r.start_time), end_time: shortTime(r.end_time), platform: r.platform ?? "teams",
                          meeting_url: r.meeting_url ?? "", meeting_details: r.meeting_details ?? "", topic: r.topic ?? "", email: true,
                        })}><Pencil className="h-4 w-4" /> Change</Button>
                        <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}><X className="h-4 w-4" /> Cancel</Button>
                      </>
                    )}
                    {r.status === "held" && mine && (
                      <Button size="sm" variant="ghost" onClick={() => addRecording(r)}>{r.recording_url ? "Change recording" : "Add recording"}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">
        Take the register for an online class the same way as for a class at the academy (Register button). Learners who were absent must upload proof
        of the reason in their portal; you can check it under Attendance → Absence reasons.
      </p>
    </div>
  );
}

function ClassForm({ draft, setDraft, isAdmin, me, onSaved }: {
  draft: Draft; setDraft: (d: Draft | null) => void; isAdmin: boolean; me: string;
  onSaved: (id: string, wasNew: boolean, changed: boolean) => Promise<void>;
}) {
  const groups = useTeachingGroups();
  const facilitators = useFacilitators();
  const group = groups.data?.find((g) => g.id === draft.group_id);
  const modules = useModules(group?.qualification_id ?? undefined);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
  const allowedModules = (modules.data ?? []).filter((m) => isAdmin || !groups.allocations?.some((a) => a.group_id === draft.group_id)
    || groups.allocations?.some((a) => a.group_id === draft.group_id && a.module_id === m.id && a.facilitator_id === me)
    || group?.facilitator_id === me);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    const url = draft.meeting_url.trim();
    if (!draft.group_id) return setError("Choose the class.");
    if (!/^https:\/\/\S+$/i.test(url)) return setError("Paste the full meeting link, starting with https:// (copy it from Teams, Google Meet or Zoom).");
    if (draft.end_time <= draft.start_time) return setError("The end time must be after the start time.");
    if (!draft.id && draft.session_date < todayIso()) return setError("The date has passed. Choose today or a later date.");
    setSaving(true);
    const row = {
      group_id: draft.group_id, module_id: draft.module_id || null, facilitator_id: isAdmin ? (draft.facilitator_id || null) : me,
      session_date: draft.session_date, start_time: draft.start_time, end_time: draft.end_time, delivery: "online", platform: draft.platform,
      meeting_url: url, meeting_details: draft.meeting_details.trim() || null, topic: draft.topic.trim() || null,
    };
    if (draft.id) {
      const { data: before } = await supabase.from("class_sessions").select("session_date, start_time, end_time, meeting_url, platform").eq("id", draft.id).single();
      const { error } = await supabase.from("class_sessions").update(row).eq("id", draft.id);
      setSaving(false);
      if (error) return setError(friendlyError(error));
      const b = before as { session_date: string; start_time: string; end_time: string; meeting_url: string; platform: string } | null;
      const changed = !b || b.session_date !== row.session_date || shortTime(b.start_time) !== row.start_time || shortTime(b.end_time) !== row.end_time
        || b.meeting_url !== row.meeting_url || b.platform !== row.platform;
      await onSaved(draft.id, false, changed);
    } else {
      const { data, error } = await supabase.from("class_sessions").insert({ ...row, status: "scheduled" }).select("id").single();
      setSaving(false);
      if (error) return setError(friendlyError(error));
      await onSaved((data as { id: string }).id, true, true);
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader title={draft.id ? "Change online class" : "Schedule an online class"}
        description="Create the meeting in Teams, Google Meet or Zoom first, then paste its link here." />
      <form onSubmit={save} className="grid gap-4 p-5 md:grid-cols-2">
        {error && <div className="md:col-span-2"><Alert>{error}</Alert></div>}
        <Field label="Class" required>
          <Select value={draft.group_id} onChange={(e) => setDraft({ ...draft, group_id: e.target.value, module_id: "" })} disabled={Boolean(draft.id)}>
            <option value="">Choose…</option>
            {(groups.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
        </Field>
        <Field label="Module">
          <Select value={draft.module_id} onChange={(e) => set("module_id", e.target.value)}>
            <option value="">General / not linked to a module</option>
            {allowedModules.map((m) => <option key={m.id} value={m.id}>{m.code ? `${m.code} · ` : ""}{m.title}</option>)}
          </Select>
        </Field>
        <Field label="Topic" hint="What the class is about, e.g. “Taking vital signs”.">
          <Input value={draft.topic} maxLength={150} onChange={(e) => set("topic", e.target.value)} />
        </Field>
        {isAdmin ? (
          <Field label="Facilitator">
            <Select value={draft.facilitator_id} onChange={(e) => set("facilitator_id", e.target.value)}>
              <option value={me}>Me</option>
              {(facilitators.data ?? []).filter((f) => f.id !== me).map((f) => <option key={f.id} value={f.id}>{f.full_name ?? f.email}</option>)}
            </Select>
          </Field>
        ) : <div />}
        <Field label="Date" required><Input type="date" value={draft.session_date} onChange={(e) => set("session_date", e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts" required><Input type="time" value={draft.start_time} onChange={(e) => set("start_time", e.target.value)} /></Field>
          <Field label="Ends" required><Input type="time" value={draft.end_time} onChange={(e) => set("end_time", e.target.value)} /></Field>
        </div>
        <Field label="Platform" required>
          <Select value={draft.platform} onChange={(e) => set("platform", e.target.value as Platform)}>
            {(Object.keys(PLATFORM_LABELS) as Platform[]).map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
          </Select>
        </Field>
        <Field label="Meeting link" required hint="Starts with https://">
          <Input value={draft.meeting_url} placeholder="https://teams.microsoft.com/…" onChange={(e) => set("meeting_url", e.target.value)} />
        </Field>
        <Field label="Meeting ID / passcode / what to prepare" className="md:col-span-2">
          <Textarea rows={2} value={draft.meeting_details} maxLength={1000} onChange={(e) => set("meeting_details", e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2">
          <input type="checkbox" checked={draft.email} onChange={(e) => set("email", e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-700" />
          Also email the learners (learners whose automatic messages are paused are skipped)
        </label>
        <div className="flex gap-2 md:col-span-2">
          <Button type="submit" loading={saving}><CalendarClock className="h-4 w-4" /> {draft.id ? "Save changes" : "Schedule and notify learners"}</Button>
          <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Close</Button>
        </div>
      </form>
    </Card>
  );
}

function CancelBox({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (email: boolean) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    if (reason.trim().length < 3) return setError("Please give the reason, so the learners know.");
    setBusy(true);
    const { error } = await supabase.from("class_sessions").update({ status: "cancelled", cancel_reason: reason.trim() }).eq("id", row.id);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    await onDone(sendEmail);
  }
  return (
    <Card className="mb-6 border-red-200">
      <CardHeader title={`Cancel the online class of ${dayDate(row.session_date)} ${shortTime(row.start_time)}`} description="The class stays in the history as cancelled." />
      <div className="space-y-3 p-5">
        {error && <Alert>{error}</Alert>}
        <Field label="Reason" required><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Facilitator ill – new date will follow" /></Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          <Mail className="h-4 w-4 text-slate-400" /> Also email the learners
        </label>
        <div className="flex gap-2">
          <Button variant="danger" loading={busy} onClick={go}>Cancel the class</Button>
          <Button variant="ghost" onClick={onClose}>Keep it</Button>
        </div>
      </div>
    </Card>
  );
}
