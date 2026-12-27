import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import { WhatYouCanDo } from "@/components/WhatYouCanDo";
import { InboxOverview } from "@/components/InboxThread";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useInstitutionSettings } from "@/hooks/useReferenceData";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import { cn, formatDate, friendlyError } from "@/lib/utils";
import { StudentPicker, type PickStudent } from "@/pages/timetables/Timetable";

type Who = "all" | "portal" | "group" | "learners";
type Learner = { id: string; first_names: string; surname: string; email: string | null; user_id: string | null };

const todayIso = () => new Date().toISOString().slice(0, 10);
/** Gmail, Yahoo, Outlook… addresses cannot send through the system. */
const FREE_MAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol)\./i;
const PREFERRED_FROM = "admin@christnursingsolution.co.za";

type Theme = "" | "festive" | "christmas" | "santa" | "newyear";
/** Ready-made season's greetings – the email gets a festive top (like the birthday email); edit the words freely. */
const GREETINGS: { label: string; theme: Exclude<Theme, "">; title: string; body: string }[] = [
  { label: "🎄🎆 Christmas & New Year", theme: "festive", title: "Merry Christmas & Happy New Year! 🎄🎆",
    body: "Wishing you and your family a joyful and blessed Christmas! Rest well and enjoy the holidays! 🎄✨" },
  { label: "🎄 Christmas", theme: "christmas", title: "Merry Christmas! 🎄",
    body: "Wishing you and your family a joyful and blessed Christmas! 🎁✨ Thank you for your hard work this year. Rest well and enjoy the holidays! ❤️" },
  { label: "🎅 Santa", theme: "santa", title: "Ho Ho Ho! 🎅",
    body: "Santa heard you worked hard this year! 🎅🎁 Wishing you a merry Christmas full of love, laughter and good food. 🎄😊 Enjoy the holidays!" },
  { label: "🎆 New Year", theme: "newyear", title: "Happy New Year! 🎆",
    body: "Cheers to a fresh start! 🥂✨ May the new year bring you health, happiness and success in your studies. 🎓💚 See you soon!" },
];

/** Christmas / New Year greetings only show from 1 December 2027 to 7 January (each year after that). */
function greetingSeason(d = new Date()) {
  if (d < new Date("2027-12-01T00:00:00")) return false;
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 7);
}

/** Communication centre → New: choose who first, then how (portal notice, email, message). */
export default function Talk() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole("super_admin", "admin");
  const groups = useGroups();
  const qc = useQueryClient();
  const [who, setWho] = useState<Who>("all");
  const [groupId, setGroupId] = useState("");
  const [picked, setPicked] = useState<PickStudent[]>([]);
  const [how, setHow] = useState({ notice: true, email: false, message: false });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [until, setUntil] = useState("");
  const [postOn, setPostOn] = useState("");
  const [important, setImportant] = useState(false);
  const [busy, setBusy] = useState("");
  // Send emails from one of the academy's mailboxes (Settings → Institution → Mailboxes).
  const settings = useInstitutionSettings();
  const mailboxes = useMemo(() => {
    const raw = (settings.data as { mailboxes?: string | null } | null | undefined)?.mailboxes ?? "";
    return [...new Set(raw.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x) && !FREE_MAIL.test(x)))];
  }, [settings.data]);
  const [fromBox, setFromBox] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>("");
  // Email later: saved and sent by the daily 08:00 job on that day (update 138).
  const [later, setLater] = useState(false);
  const tomorrowIso = () => new Date(Date.now() + 86400_000 + 2 * 3600_000).toISOString().slice(0, 10);
  const [sendOn, setSendOn] = useState(tomorrowIso());
  const canSchedule = isAdmin && how.email && (who === "all" || who === "portal");
  const scheduled = useQuery({
    queryKey: ["scheduled-greetings"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("scheduled_greetings" as never).select("id, send_on, audience, subject, status, sent_count, failed_count, created_at").order("send_on", { ascending: false }).limit(10);
      if (error) return [];
      return (data ?? []) as unknown as { id: string; send_on: string; audience: string; subject: string; status: string; sent_count: number; failed_count: number }[];
    },
  });
  async function cancelScheduled(id: string) {
    if (!window.confirm("Cancel this scheduled email?")) return;
    await supabase.from("scheduled_greetings" as never).update({ status: "cancelled" } as never).eq("id", id).eq("status", "pending");
    void qc.invalidateQueries({ queryKey: ["scheduled-greetings"] });
  }
  const from = fromBox ?? (mailboxes.includes(PREFERRED_FROM) ? PREFERRED_FROM : "");
  const [result, setResult] = useState<{ tone: "green" | "red" | "gold"; lines: string[] } | null>(null);

  // A portal notice goes to everyone or to one class; for single learners use email or a message.
  const noticeAllowed = who !== "learners";
  const channels = [
    noticeAllowed && how.notice && "notice",
    isAdmin && how.email && "email",
    how.message && "message",
  ].filter(Boolean) as string[];

  async function recipients(): Promise<Learner[]> {
    const cols = "id, first_names, surname, email, user_id";
    if (who === "group") return fetchClassLearners<Learner>(groupId, ["active", "pending"], cols);
    if (who === "learners") {
      if (!picked.length) return [];
      const { data, error } = await supabase.from("students").select(cols).in("id", picked.map((p) => p.id));
      if (error) throw error;
      return (data ?? []) as unknown as Learner[];
    }
    const { data, error } = await supabase.from("students").select(cols).in("status", ["active", "pending"]);
    if (error) throw error;
    const all = (data ?? []) as unknown as Learner[];
    // Only learners who are registered on the learner portal (have a login).
    return who === "portal" ? all.filter((l) => l.user_id) : all;
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setResult(null);
    if (title.trim().length < 2 || body.trim().length < 2) return setResult({ tone: "red", lines: ["Give the message a title and type the message."] });
    if (who === "group" && !groupId) return setResult({ tone: "red", lines: ["Choose the class."] });
    if (who === "learners" && !picked.length) return setResult({ tone: "red", lines: ["Search and pick at least one learner."] });
    if (!channels.length) return setResult({ tone: "red", lines: ["Tick at least one way to send it (portal notice, email or message)."] });
    if (until && until < todayIso()) return setResult({ tone: "red", lines: ["“Show until” has passed."] });
    if (postOn && postOn <= todayIso()) return setResult({ tone: "red", lines: ["“Post on” must be a day from tomorrow – or leave it empty to post now."] });
    if (postOn && channels.some((c) => c !== "notice")) return setResult({ tone: "red", lines: ["A notice posted later goes alone – untick Email and Message, or send those now separately."] });
    if (canSchedule && later) {
      if (!sendOn || sendOn <= todayIso()) return setResult({ tone: "red", lines: ["Choose a day from tomorrow onwards."] });
      if (channels.length > 1) return setResult({ tone: "red", lines: ["A scheduled send is for email only – untick Portal notice and Message, or send those now separately."] });
      setBusy("Saving…");
      const { error } = await supabase.from("scheduled_greetings" as never).insert({
        send_on: sendOn, audience: who === "portal" ? "portal" : "all", subject: title.trim().slice(0, 250), body: body.trim(),
        theme: theme || null, from_email: from || null, sender_name: null,
      } as never);
      setBusy("");
      if (error) return setResult({ tone: "red", lines: [friendlyError(error) + (/scheduled_greetings/.test(error.message) ? " – run update 138 first." : "")] });
      void qc.invalidateQueries({ queryKey: ["scheduled-greetings"] });
      return setResult({ tone: "green", lines: [`Scheduled: the email goes out automatically on ${formatDate(sendOn)} at 08:00 to ${who === "portal" ? "every learner registered on the portal" : "all learners"}. You can cancel it below until then.`] });
    }
    const lines: string[] = [];
    let failed = false;
    try {
      setBusy("Finding the learners…");
      const people = channels.some((c) => c !== "notice") ? await recipients() : [];
      const withEmail = people.filter((p) => p.email);
      const withLogin = people.filter((p) => p.user_id);
      const askEmail = channels.includes("email") && withEmail.length > 1;
      if (askEmail && !window.confirm(`Send an email to ${withEmail.length} learners? Each learner gets their own email (they do not see each other's addresses).`)) { setBusy(""); return; }

      if (channels.includes("notice")) {
        setBusy("Posting the notice…");
        const { error } = await supabase.from("notices").insert({ title: title.trim().slice(0, 150), body: body.trim(), group_id: who === "group" ? groupId : null, important, show_until: until || null, ...(postOn ? { publish_on: postOn } : {}) } as never);
        if (error) { failed = true; lines.push(`Portal notice not posted: ${/publish_on/.test(error.message) ? "Run database update 162 in Supabase first to schedule a notice." : friendlyError(error)}`); }
        else if (postOn) lines.push(`Notice scheduled – the learners see it (and get a notification) on ${formatDate(postOn)}.`);
        else lines.push(`Portal notice posted for ${who === "group" ? "the class" : "all learners"} – they see it on their portal and get a notification.`);
      }

      if (channels.includes("message")) {
        setBusy("Sending messages…");
        if (!withLogin.length) lines.push("Message: none of these learners has a portal login yet, so no message was sent.");
        else {
          const { error } = await supabase.from("chat_messages").insert(withLogin.map((p) => ({ recipient_id: p.user_id, body: `${title.trim()}\n\n${body.trim()}`.slice(0, 4000) })) as never);
          if (error) { failed = true; lines.push(`Messages not sent: ${friendlyError(error)}`); }
          else lines.push(`Message sent to ${withLogin.length} learner${withLogin.length === 1 ? "" : "s"} (Messages).${people.length > withLogin.length ? ` ${people.length - withLogin.length} without a portal login did not get it.` : ""}`);
        }
      }

      if (channels.includes("email")) {
        let ok = 0;
        const errors: string[] = [];
        for (const [i, p] of withEmail.entries()) {
          setBusy(`Emailing ${i + 1} of ${withEmail.length}…`);
          const r = await sendLoginEmail({ run: "mail-send", to: p.email!, subject: title.trim(), body: theme ? body.trim() : `Dear ${p.first_names}\n\n${body.trim()}`, ...(from ? { from } : {}), ...(theme ? { theme, name: p.first_names } : {}) });
          if (r.ok) ok++; else errors.push(`${p.first_names} ${p.surname}: ${r.message}`);
        }
        lines.push(`Email sent to ${ok} learner${ok === 1 ? "" : "s"}.${people.length > withEmail.length ? ` ${people.length - withEmail.length} have no email address on file.` : ""}`);
        if (errors.length) { failed = true; lines.push(...errors.slice(0, 5)); }
      }
    } catch (err) {
      failed = true;
      lines.push(friendlyError(err));
    }
    setBusy("");
    setResult({ tone: failed ? "gold" : "green", lines });
    if (!failed) { setTitle(""); setBody(""); setUntil(""); setPostOn(""); setImportant(false); setPicked([]); }
    void qc.invalidateQueries({ queryKey: ["sent-history"] });
    void qc.invalidateQueries({ queryKey: ["notices"] });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-3">
      <div className="space-y-6 xl:col-span-2">
        <Card>
          <CardHeader title="New message" description="Choose who first, then how. One message can go out on more than one channel." />
          <form onSubmit={send} className="space-y-4 px-5 pb-5">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="1 · Who">
                <Select value={who} onChange={(e) => setWho(e.target.value as Who)}>
                  <option value="all">All learners</option>
                  <option value="portal">Learners registered on the portal (with a login)</option>
                  <option value="group">One class</option>
                  <option value="learners">Individual learners</option>
                </Select>
              </Field>
              <div>
                <div className="mb-1.5 text-sm font-medium text-slate-700">2 · How</div>
                <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-sm">
                  <label className={cn("flex items-center gap-2", !noticeAllowed && "opacity-50")} title={noticeAllowed ? undefined : "A portal notice goes to all learners or one class"}>
                    <input type="checkbox" disabled={!noticeAllowed} checked={noticeAllowed && how.notice} onChange={(e) => setHow({ ...how, notice: e.target.checked })} /> Portal notice
                  </label>
                  {isAdmin && <label className="flex items-center gap-2"><input type="checkbox" checked={how.email} onChange={(e) => setHow({ ...how, email: e.target.checked })} /> Email</label>}
                  <label className="flex items-center gap-2"><input type="checkbox" checked={how.message} onChange={(e) => setHow({ ...how, message: e.target.checked })} /> Message</label>
                </div>
              </div>
            </div>
            {who === "group" && (
              <Field label="Class">
                <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                  <option value="">Choose the class…</option>
                  {(groups.data ?? []).filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </Select>
              </Field>
            )}
            {who === "learners" && <Field label="Learners"><StudentPicker picked={picked} setPicked={setPicked} /></Field>}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-500">Greeting emails (with a festive top):</span>
              {(greetingSeason() ? GREETINGS : []).map((g) => (
                <Button key={g.label} type="button" size="sm" variant={theme === g.theme ? "gold" : "outline"} onClick={() => { setTitle(g.title); setBody(g.body); setTheme(g.theme); setHow((h) => ({ ...h, email: true })); }}>{g.label}</Button>
              ))}
            </div>
            {theme && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                The email starts with a {theme === "festive" ? "🎄🎅🎆 Merry Christmas & Happy New Year" : theme === "newyear" ? "🎆 Happy New Year" : theme === "santa" ? "🎅 Ho Ho Ho! Merry Christmas" : "🎄 Merry Christmas"}, (first name)! top and ends with “Kind regards, Christ Nursing Solution Team” – just type your message below.
                <button type="button" className="underline" onClick={() => setTheme("")}>Normal email instead</button>
              </div>
            )}
            <Field label="Title" hint={how.email && isAdmin ? "Also the subject of the email." : undefined}><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Practical exam on Friday" maxLength={150} /></Field>
            <Field label="Message"><Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
            {how.email && isAdmin && <p className="-mt-2 text-xs text-slate-500">Emails start with “Dear (first name)” and end with “Kind regards” and your name. Each learner gets their own email.</p>}
            {how.email && isAdmin && (
              <Field label="Send the email from" className="max-w-md" hint={mailboxes.includes(PREFERRED_FROM) ? "Learners' answers come back to this address." : `To send from ${PREFERRED_FROM}, add it under Settings → Institution → Mailboxes (and as a sender in Brevo).`}>
                <Select value={from} onChange={(e) => setFromBox(e.target.value)}>
                  <option value="">The normal system address</option>
                  {mailboxes.map((m) => <option key={m} value={m}>{m}</option>)}
                </Select>
              </Field>
            )}
            {canSchedule && (
              <div className="flex flex-wrap items-end gap-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="flex gap-4 pb-2 text-sm">
                  <label className="flex items-center gap-2"><input type="radio" checked={!later} onChange={() => setLater(false)} /> Send now</label>
                  <label className="flex items-center gap-2"><input type="radio" checked={later} onChange={() => { setLater(true); setHow((h) => ({ ...h, notice: false, message: false })); }} /> Send automatically later</label>
                </div>
                {later && <Field label="Day (sent at 08:00)" className="w-48"><Input type="date" value={sendOn} min={tomorrowIso()} onChange={(e) => setSendOn(e.target.value)} /></Field>}
              </div>
            )}
            <div className="flex flex-wrap items-end justify-between gap-4">
              {noticeAllowed && how.notice ? (
                <div className="flex flex-wrap items-end gap-4">
                  <Field label="Post on (optional)" className="w-48" hint="A later day: learners see it from then."><Input type="date" value={postOn} min={tomorrowIso()} onChange={(e) => setPostOn(e.target.value)} /></Field>
                  <Field label="Show until (notice)" className="w-48"><Input type="date" value={until} min={todayIso()} onChange={(e) => setUntil(e.target.value)} /></Field>
                  <label className="mb-2.5 flex items-center gap-2 text-sm"><input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} /> Mark as important</label>
                </div>
              ) : <span />}
              <Button type="submit" variant="gold" disabled={Boolean(busy)}>{busy || (canSchedule && later ? "Schedule" : "Send")}</Button>
            </div>
            {result && <Alert tone={result.tone}>{result.lines.map((l) => <div key={l}>{l}</div>)}</Alert>}
            {isAdmin && (scheduled.data ?? []).length > 0 && (
              <div className="rounded-lg border border-slate-200">
                <div className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">Scheduled emails</div>
                {(scheduled.data ?? []).map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                    <span><strong>{formatDate(g.send_on)} 08:00</strong> · {g.subject} · {g.audience === "portal" ? "learners on the portal" : "all learners"}</span>
                    {g.status === "pending" ? <span className="flex items-center gap-2"><Badge tone="gold">Waiting</Badge><button type="button" className="text-red-700 underline" onClick={() => void cancelScheduled(g.id)}>Cancel</button></span>
                      : g.status === "sent" ? <Badge tone="green">Sent to {g.sent_count}{g.failed_count ? ` · ${g.failed_count} failed` : ""}</Badge> : <Badge tone="slate">Cancelled</Badge>}
                  </div>
                ))}
              </div>
            )}
          </form>
        </Card>
        <SentHistory />
      </div>
      <div>
        <WhatYouCanDo
          can={["Choose who first, then how: one message, many channels", "Post notices to all learners or one class", isAdmin ? "Email or message one learner" : "Message one learner", ...(isAdmin ? ["Answer applicants (tab Applicants)"] : []), "See one sent history for every channel"]}
          joined={["Notices to Learners", ...(isAdmin ? ["Email", "Applicant messages"] : []), "Messages", ...(hasRole("super_admin") ? ["SMS"] : [])]}
          separate={["Staff Inbox: staff and their submitted work"]} />
      </div>
    </div>
  );
}

type Sent = { channel: string; subject: string; to: string; date: string; important?: boolean };

/** One list of what went out: notices, emails (written and automatic), applicant replies and SMS. */
function SentHistory() {
  const { hasRole, actingUserId } = useAuth();
  const isAdmin = hasRole("super_admin", "admin");
  const isMgmt = hasRole("super_admin");
  const groups = useGroups();
  const [filter, setFilter] = useState("All");
  const q = useQuery({
    queryKey: ["sent-history", isAdmin, isMgmt, actingUserId],
    queryFn: async () => {
      const out: Sent[] = [];
      const gname = new Map((groups.data ?? []).map((g) => [g.id, g.name]));
      // Lecturers: only what they sent themselves (update 162 also hides Management's notices from them).
      let nq = supabase.from("notices").select("*").order("created_at", { ascending: false }).limit(30);
      if (!isAdmin && actingUserId) nq = nq.eq("created_by", actingUserId);
      const n = await nq;
      for (const r of (n.data ?? []) as { title: string; group_id: string | null; important: boolean; created_at: string; publish_on?: string | null }[]) {
        const later = r.publish_on && r.publish_on > todayIso();
        out.push({ channel: later ? "Scheduled notice" : "Notice", subject: r.title + (later ? ` (posts on ${formatDate(r.publish_on!)})` : ""), to: r.group_id ? gname.get(r.group_id) ?? "One class" : "All learners", date: r.created_at, important: r.important });
      }
      if (!isAdmin) {
        // Emails from Management where this lecturer was CC'd.
        const m = await supabase.from("inbox_messages" as never).select("subject, to_email, created_at").eq("direction", "out").not("cc", "is", null).order("created_at", { ascending: false }).limit(30);
        for (const r of ((m.error ? [] : m.data) ?? []) as unknown as { subject: string | null; to_email: string | null; created_at: string }[]) {
          out.push({ channel: "Email (you were CC'd)", subject: r.subject || "(no subject)", to: r.to_email ?? "", date: r.created_at });
        }
      }
      if (isAdmin) {
        const m = await supabase.from("inbox_messages" as never).select("subject, to_email, application_id, via, created_at").eq("direction", "out").order("created_at", { ascending: false }).limit(30);
        for (const r of ((m.error ? [] : m.data) ?? []) as unknown as { subject: string | null; to_email: string | null; application_id: string | null; created_at: string }[]) {
          out.push({ channel: r.application_id ? "Applicants" : "Email", subject: r.subject || "(no subject)", to: r.to_email ?? "", date: r.created_at });
        }
        const l = await supabase.from("email_log").select("subject, to_email, email_type, success, created_at").order("created_at", { ascending: false }).limit(30);
        for (const r of ((l.error ? [] : l.data) ?? []) as { subject: string; to_email: string; email_type: string; success: boolean; created_at: string }[]) {
          out.push({ channel: r.success ? "Automatic email" : "Email failed", subject: r.subject, to: r.to_email, date: r.created_at });
        }
      }
      if (isMgmt) {
        const s = await supabase.from("sms_batches").select("message, audience, recipient_count, created_at").order("created_at", { ascending: false }).limit(20);
        for (const r of ((s.error ? [] : s.data) ?? []) as { message: string; audience: string; recipient_count: number; created_at: string }[]) {
          out.push({ channel: "SMS", subject: r.message.slice(0, 80) + (r.message.length > 80 ? "…" : ""), to: `${r.audience} (${r.recipient_count})`, date: r.created_at });
        }
      }
      return out.sort((a, b) => b.date.localeCompare(a.date));
    },
    enabled: !groups.isLoading,
  });
  const kinds = useMemo(() => ["All", ...new Set((q.data ?? []).map((r) => r.channel))], [q.data]);
  const rows = (q.data ?? []).filter((r) => filter === "All" || r.channel === filter).slice(0, 60);
  const tone = (c: string) => (c === "Notice" ? "green" : c === "SMS" ? "blue" : c === "Email failed" ? "red" : c === "Applicants" ? "gold" : "slate") as "green" | "blue" | "red" | "gold" | "slate";
  return (
    <Card>
      <CardHeader title={isAdmin ? "Sent history · every channel in one list" : "My sent history"}
        description={isAdmin ? undefined : "Only what you sent yourself, and emails from Management where you were CC'd."} />
      <div className="flex flex-wrap gap-1.5 px-5 pb-3">
        {kinds.map((k) => (
          <button key={k} onClick={() => setFilter(k)} className={cn("rounded-full px-3 py-1 text-xs font-medium", filter === k ? "bg-brand-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-brand-50")}>{k}</button>
        ))}
      </div>
      {q.isLoading ? <Spinner /> : !rows.length ? <p className="px-5 pb-5 text-sm text-slate-500">Nothing sent yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-2">Channel</th><th className="px-3 py-2">Subject</th><th className="px-3 py-2">To</th><th className="px-5 py-2">Date</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap px-5 py-2.5"><Badge tone={tone(r.channel)}>{r.channel}</Badge></td>
                  <td className="px-3 py-2.5 text-slate-800">{r.subject} {r.important && <Badge tone="gold">Important</Badge>}</td>
                  <td className="max-w-[14rem] truncate px-3 py-2.5 text-slate-600">{r.to}</td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-slate-500">{formatDate(r.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Communication centre → Applicants: unread messages from applicants and learners (also still shown on Admissions). */
export function ApplicantMessages() {
  return (
    <div className="space-y-4">
      <InboxOverview />
      <p className="text-sm text-slate-500">Each message opens the applicant's application (or the learner's file), where the whole conversation is kept and where you answer it. If nothing shows here at all, run database update 078 in Supabase first.</p>
    </div>
  );
}
