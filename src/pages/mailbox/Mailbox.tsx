import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowLeft, Inbox, Mail, Paperclip, PenSquare, Reply, Search, Send, X } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Spinner, Textarea } from "@/components/ui";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { EmailCounter } from "@/components/EmailCounter";
import { cn, formatDateTime } from "@/lib/utils";

interface Mail {
  id: string;
  application_id: string | null;
  student_id: string | null;
  direction: "in" | "out";
  via: "email" | "page" | "system";
  from_email: string | null;
  from_name: string | null;
  to_email: string | null;
  cc?: string | null;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  attachments: { name: string; path: string; size: number; type: string }[] | null;
  read_at: string | null;
  archived?: boolean;
  mailbox?: string | null;
  created_at: string;
}

/** The academy's mailboxes from Settings (update 080). */
function useMailboxes() {
  const settings = useInstitutionSettings();
  const raw = (settings.data as { mailboxes?: string | null } | null | undefined)?.mailboxes ?? "";
  return [...new Set(raw.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
}
const short = (box: string) => (FREE_MAIL.test(box) ? box : box.split("@")[0] + "@");
/** Gmail, Yahoo, Outlook… addresses can be received here (via forwarding) but emails cannot be sent from them. */
const FREE_MAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol)\./i;

type Folder = "inbox" | "unread" | "sent" | "archived";
const contactOf = (m: Mail) => ((m.direction === "in" ? m.from_email : m.to_email) ?? "").trim().toLowerCase() || "(unknown)";

function cleanBody(text: string | null) {
  let t = (text ?? "").replace(/\r/g, "");
  // Some emails arrive as (escaped) HTML: turn that back into plain text.
  const decode = (v: string) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  if (/&lt;\/?[a-z!]/i.test(t)) t = decode(t);
  if (/<\/?(html|meta|div|p|br|body|span|table)\b/i.test(t)) {
    t = decode(t.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<a\s[^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>/gi, " $1 ").replace(/<[^>]+>/g, "")).replace(/\n{3,}/g, "\n\n");
  }
  const cut = t.search(/\n(On .{5,200}wrote:|-{2,} ?Original Message|From: .+\nSent: )/i);
  return (cut > 0 ? t.slice(0, cut) : t).trim();
}
async function openFile(path: string) {
  const { data } = await supabase.storage.from("application-files").createSignedUrl(path, 300);
  if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
}
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Attach files: uploaded straight away to application-files/mail/…, sent with the email. */
function useAttachments() {
  const [files, setFiles] = useState<{ name: string; path: string; size: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function add(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true); setError("");
    for (const f of Array.from(list).slice(0, 5 - files.length)) {
      if (f.size > 8 * 1024 * 1024) { setError(`${f.name} is too big (8 MB at most).`); continue; }
      const path = `mail/${crypto.randomUUID()}/${f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 100)}`;
      const { error } = await supabase.storage.from("application-files").upload(path, f, { contentType: f.type || undefined });
      if (error) { setError(`${f.name}: ${error.message}`); continue; }
      setFiles((x) => [...x, { name: f.name, path, size: f.size }]);
    }
    setBusy(false);
  }
  return { files, busy, error, add, remove: (p: string) => setFiles((x) => x.filter((f) => f.path !== p)), clear: () => setFiles([]) };
}

function AttachButton({ att }: { att: ReturnType<typeof useAttachments> }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={ref} type="file" multiple className="hidden" onChange={(e) => { void att.add(e.target.files); e.target.value = ""; }} />
        <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()} loading={att.busy} disabled={att.files.length >= 5}>
          <Paperclip className="h-4 w-4" /> Attach file
        </Button>
        {att.files.map((f) => (
          <span key={f.path} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">
            {f.name} ({kb(f.size)}) <button onClick={() => att.remove(f.path)} aria-label="Remove"><X className="h-3 w-3" /></button>
          </span>
        ))}
      </div>
      {att.error && <p className="text-xs text-red-700">{att.error}</p>}
    </div>
  );
}

/** Split "a@x.co, b@y.co; c@z.co" into clean addresses (duplicates removed). */
function splitEmails(v: string) {
  const all = v.split(/[,;\s]+/).map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean);
  const seen = new Set<string>();
  const good: string[] = []; const bad: string[] = [];
  for (const x of all) {
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(x)) { bad.push(x); continue; }
    const k = x.toLowerCase();
    if (!seen.has(k)) { seen.add(k); good.push(x); }
  }
  return { good, bad };
}
const MAX_ADDRESSES = 50;

function Compose({ onClose, onSent, to: toInit = "", subject: subInit = "", replyToId, from: fromInit = "" }: { onClose?: () => void; onSent: () => void; to?: string; subject?: string; replyToId?: string | null; from?: string }) {
  const boxes = useMailboxes().filter((b) => !FREE_MAIL.test(b));
  // Your own address (e.g. merentinoj@…) is used when it is one of the academy's mailboxes.
  const mine = (useAuth().session?.user?.email ?? "").toLowerCase();
  const [from, setFrom] = useState(fromInit);
  useEffect(() => { setFrom(fromInit && boxes.includes(fromInit) ? fromInit : boxes.includes(mine) ? mine : boxes[0] ?? ""); }, [fromInit, mine, boxes.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [to, setTo] = useState(toInit);
  const [cc, setCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState(subInit);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const att = useAttachments();
  useEffect(() => { setTo(toInit); setSubject(subInit); setResult(null); setChecking(false); }, [toInit, subInit]);
  const toL = splitEmails(to);
  const ccL = splitEmails(cc);
  const ccGood = ccL.good.filter((x) => !toL.good.some((t) => t.toLowerCase() === x.toLowerCase()));
  const total = toL.good.length + ccGood.length;
  const bad = [...toL.bad, ...ccL.bad];
  const problem = !toL.good.length ? "Type a valid email address in “To”."
    : bad.length ? `These are not valid email addresses: ${bad.join(", ")}`
    : total > MAX_ADDRESSES ? `At most ${MAX_ADDRESSES} addresses per email (now ${total}).` : "";
  async function send() {
    setBusy(true); setResult(null);
    const r = await sendLoginEmail({ run: "mail-send", to: toL.good.join(", "), cc: ccGood.join(", "), subject, body, attachments: att.files.map(({ path, name }) => ({ path, name })), reply_to_id: replyToId ?? null, ...(from ? { from } : {}) });
    setBusy(false);
    setResult(r);
    if (r.ok) { setBody(""); setCc(""); setShowCc(false); setChecking(false); att.clear(); onSent(); }
  }
  const reply = Boolean(replyToId);
  const List = ({ items }: { items: string[] }) => (
    <ol className="mt-1 list-decimal space-y-0.5 pl-6">{items.map((x) => <li key={x} className="break-all">{x}</li>)}</ol>
  );

  if (checking) {
    return (
      <div className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-sm">
        <div className="text-base font-semibold text-slate-800">Check before you send</div>
        <p className="text-slate-600">Is everything right? Look carefully at the email addresses.</p>
        {from && <div><span className="font-semibold">From:</span> {from}</div>}
        <div><span className="font-semibold">To ({toL.good.length}):</span><List items={toL.good} /></div>
        {ccGood.length > 0 && <div><span className="font-semibold">Cc ({ccGood.length}):</span><List items={ccGood} /></div>}
        <div><span className="font-semibold">Subject:</span> {subject}</div>
        <div>
          <span className="font-semibold">Message:</span>
          <div className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-amber-200 bg-white p-3 text-slate-700">{body}</div>
        </div>
        {att.files.length > 0 && <div><span className="font-semibold">Attachments ({att.files.length}):</span> {att.files.map((f) => f.name).join(", ")}</div>}
        <div className="text-xs text-slate-500">{total} {total === 1 ? "person receives" : "people receive"} this email. Everyone can see the addresses in To and Cc.</div>
        {result && <Alert tone={result.ok ? "green" : "red"}>{result.message}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={send} loading={busy}><Send className="h-4 w-4" /> Yes, send it</Button>
          <Button variant="ghost" onClick={() => { setChecking(false); setResult(null); }} disabled={busy}><ArrowLeft className="h-4 w-4" /> Go back and change</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {boxes.length > 0 && (
        <Field label="From">
          <select value={from} onChange={(e) => setFrom(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
            {boxes.map((b) => <option key={b} value={b}>{b}{b === mine ? " (you)" : ""}</option>)}
          </select>
        </Field>
      )}
      {reply ? (
        <div className="text-xs text-slate-500">To: <span className="font-medium text-slate-700">{to}</span></div>
      ) : (
        <Field label="To" hint="One or more email addresses, separated by commas.">
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" />
        </Field>
      )}
      {showCc ? (
        <Field label={`Cc${ccGood.length ? ` (${ccGood.length})` : ""}`} hint={`Copy to other people – as many as you need (up to ${MAX_ADDRESSES - 1}). Separate them with commas, or paste a list (one per line).`}>
          <Textarea rows={3} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="name1@example.com, name2@example.com, …" />
        </Field>
      ) : <button onClick={() => setShowCc(true)} className="text-xs text-brand-700 underline">Add Cc (copy to more people)</button>}
      <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label={reply ? "Your reply" : "Message"}>
        <Textarea rows={reply ? 4 : 8} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Type your message… (“Kind regards”, your name and surname and the academy’s details are added at the bottom)" />
      </Field>
      <AttachButton att={att} />
      {(to.trim() || cc.trim()) && problem && <p className="text-xs text-red-700">{problem}</p>}
      {result && <Alert tone={result.ok ? "green" : "red"}>{result.message}</Alert>}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => { setResult(null); setChecking(true); }} disabled={att.busy || !!problem || !subject.trim() || !body.trim()}>
          <Send className="h-4 w-4" /> Check and send
        </Button>
        {onClose && <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      </div>
    </div>
  );
}

/** Plain text with the web links clickable (opened in a new tab). */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"')\]]+)/g);
  return <>{parts.map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="break-all text-brand-700 underline">{p}</a> : p))}</>;
}

function Original({ html }: { html: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button onClick={() => setOpen(true)} className="text-xs text-brand-700 underline">Show the original email</button>;
  return (
    <div className="mt-2 rounded-lg border border-slate-200">
      <div className="flex justify-end p-1"><button onClick={() => setOpen(false)} className="text-xs text-slate-500 underline">Hide</button></div>
      <iframe title="Original email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={`<base target="_blank">${html}`} className="h-[420px] w-full rounded-b-lg bg-white" />
    </div>
  );
}

export default function Mailbox() {
  const queryClient = useQueryClient();
  const [folder, setFolder] = useState<Folder>("inbox");
  const boxes = useMailboxes();
  const [box, setBox] = useState("");
  const [search, setSearch] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);

  const mail = useQuery({
    queryKey: ["mailbox"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("inbox_messages" as never).select("*").order("created_at", { ascending: false }).limit(2000);
      if (error) return null;
      return data as unknown as Mail[];
    },
  });
  const hasArchive = (mail.data ?? []).some((m) => m.archived !== undefined) || !(mail.data ?? []).length;

  const conversations = useMemo(() => {
    const map = new Map<string, Mail[]>();
    for (const m of mail.data ?? []) {
      if (box && (m.mailbox ?? "") !== box) continue;
      map.set(contactOf(m), [...(map.get(contactOf(m)) ?? []), m]);
    }
    const term = search.trim().toLowerCase();
    return [...map.entries()].map(([contact, msgs]) => {
      const last = msgs[0];
      const name = msgs.find((m) => m.direction === "in" && m.from_name)?.from_name ?? null;
      return {
        contact, msgs, last, name,
        unread: msgs.filter((m) => m.direction === "in" && !m.read_at).length,
        archived: msgs.every((m) => m.archived),
        hasIn: msgs.some((m) => m.direction === "in"),
        hasOut: msgs.some((m) => m.direction === "out"),
        applicationId: msgs.find((m) => m.application_id)?.application_id ?? null,
        studentId: msgs.find((m) => m.student_id)?.student_id ?? null,
        mailbox: msgs.find((m) => m.mailbox)?.mailbox ?? null,
      };
    }).filter((c) => {
      if (folder === "archived" ? !c.archived : c.archived) return false;
      if (folder === "unread" && !c.unread) return false;
      if (folder === "sent" && !c.hasOut) return false;
      if (folder === "inbox" && !c.hasIn) return false;
      if (!term) return true;
      return [c.contact, c.name, ...c.msgs.map((m) => m.subject), ...c.msgs.map((m) => m.body_text)].some((v) => v?.toLowerCase().includes(term));
    });
  }, [mail.data, folder, search, box]);

  const totalUnread = (mail.data ?? []).filter((m) => m.direction === "in" && !m.read_at && !m.archived).length;
  const conv = conversations.find((c) => c.contact === current) ?? null;
  const thread = conv ? [...conv.msgs].reverse() : [];
  const lastIn = conv?.msgs.find((m) => m.direction === "in") ?? null;

  // Opening a conversation marks its emails as read.
  useEffect(() => {
    const ids = (conv?.msgs ?? []).filter((m) => m.direction === "in" && !m.read_at).map((m) => m.id);
    if (!ids.length) return;
    void supabase.from("inbox_messages" as never).update({ read_at: new Date().toISOString() } as never).in("id", ids)
      .then(() => { queryClient.invalidateQueries({ queryKey: ["mailbox"] }); queryClient.invalidateQueries({ queryKey: ["inbox-unread"] }); });
  }, [conv?.contact, conv?.unread]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setArchived(value: boolean) {
    if (!conv) return;
    await supabase.from("inbox_messages" as never).update({ archived: value } as never).in("id", conv.msgs.map((m) => m.id));
    setCurrent(null);
    queryClient.invalidateQueries({ queryKey: ["mailbox"] });
  }
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["mailbox"] });

  if (mail.data === null) return (
    <div>
      <PageHeader title="Email" description="Your academy's email inside the system." />
      <Alert tone="gold">Run database updates 078 and 079 in Supabase first (see the README), then refresh this page.</Alert>
    </div>
  );

  const subjectRe = (s: string | null) => (!s ? "" : /^re:/i.test(s) ? s : `Re: ${s}`);

  return (
    <div>
      <PageHeader title="Email" description="Write to anyone and read the emails that come in – all inside the system."
        actions={<Button variant="gold" onClick={() => { setComposing(true); setCurrent(null); }}><PenSquare className="h-4 w-4" /> New email</Button>} />
      <EmailCounter />

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        {/* Conversations */}
        <Card className={cn("flex flex-col", (current || composing) && "hidden lg:flex")}>
          <div className="space-y-3 border-b border-slate-100 p-3">
            <div className="flex flex-wrap gap-1">
              {([["inbox", "Inbox"], ["unread", `Unread${totalUnread ? ` (${totalUnread})` : ""}`], ["sent", "Sent"], ...(hasArchive ? [["archived", "Archived"]] : [])] as [Folder, string][]).map(([f, label]) => (
                <button key={f} onClick={() => { setFolder(f); setCurrent(null); }} className={cn("rounded-lg px-3 py-1 text-sm font-medium", folder === f ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>{label}</button>
              ))}
            </div>
            {boxes.length > 0 && (
              <div className="flex flex-wrap gap-1 text-xs">
                {["", ...boxes].map((b) => (
                  <button key={b || "all"} onClick={() => { setBox(b); setCurrent(null); }} className={cn("rounded-full border px-2.5 py-0.5", box === b ? "border-brand-700 bg-brand-50 font-semibold text-brand-800" : "border-slate-200 text-slate-600 hover:bg-slate-50")}>
                    {b ? short(b) : "All mailboxes"}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="Search name, email or text" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          {mail.isLoading ? <Spinner label="Loading emails…" /> : !conversations.length ? (
            <EmptyState icon={<Inbox className="h-6 w-6" />} title="No emails here" description={folder === "inbox" ? "Emails people send you appear here." : "Nothing in this folder."} />
          ) : (
            <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
              {conversations.map((c) => (
                <li key={c.contact}>
                  <button onClick={() => { setCurrent(c.contact); setComposing(false); }} className={cn("w-full px-4 py-3 text-left hover:bg-brand-50/60", current === c.contact && "bg-brand-50")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-sm", c.unread ? "font-bold text-slate-900" : "font-medium text-slate-700")}>{c.name || c.contact}</span>
                      <span className="shrink-0 text-[11px] text-slate-500">{formatDateTime(c.last.created_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn("truncate text-xs", c.unread ? "font-semibold text-slate-800" : "text-slate-600")}>{c.last.direction === "out" && "You: "}{c.last.subject || "(no subject)"}</span>
                      {c.unread > 0 && <span className="ml-auto rounded-full bg-gold-500 px-1.5 text-[11px] font-bold text-white">{c.unread}</span>}
                    </div>
                    <div className="truncate text-xs text-slate-500">{cleanBody(c.last.body_text).slice(0, 90)}</div>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {c.mailbox && <Badge tone="slate">{short(c.mailbox)}</Badge>}
                      {(c.applicationId || c.studentId) && <Badge tone="green">{c.studentId ? "Learner" : "Applicant"}</Badge>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Reading / writing */}
        <div className={cn(!current && !composing && "hidden lg:block")}>
          {composing ? (
            <Card>
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
                <span className="font-semibold text-brand-900">New email</span>
                <button onClick={() => setComposing(false)} className="lg:hidden"><ArrowLeft className="h-4 w-4" /></button>
              </div>
              <div className="p-5"><Compose onClose={() => setComposing(false)} onSent={() => { refresh(); }} /></div>
            </Card>
          ) : conv ? (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
                <div className="flex items-center gap-2">
                  <button onClick={() => setCurrent(null)} className="lg:hidden" aria-label="Back"><ArrowLeft className="h-4 w-4" /></button>
                  <div>
                    <div className="font-semibold text-brand-900">{conv.name || conv.contact}</div>
                    <div className="text-xs text-slate-500">{conv.contact}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {conv.applicationId && <Link to={`/admissions/${conv.applicationId}`}><Button size="sm" variant="outline">Open application</Button></Link>}
                  {conv.studentId && <Link to={`/students/${conv.studentId}`}><Button size="sm" variant="outline">Open learner file</Button></Link>}
                  {hasArchive && (conv.archived
                    ? <Button size="sm" variant="ghost" onClick={() => setArchived(false)}><ArchiveRestore className="h-4 w-4" /> Back to inbox</Button>
                    : <Button size="sm" variant="ghost" onClick={() => setArchived(true)}><Archive className="h-4 w-4" /> Archive</Button>)}
                </div>
              </div>
              <div className="max-h-[60vh] space-y-3 overflow-y-auto p-5">
                {thread.map((m) => (
                  <div key={m.id} className={cn("rounded-xl border p-4 text-sm", m.direction === "out" ? "ml-6 border-brand-200 bg-brand-50" : "mr-6 border-slate-200 bg-white")}>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {m.direction === "out" ? <>{m.mailbox ? `${m.mailbox} ` : "You "}→ {m.to_email}{m.cc ? `, ${m.cc}` : ""}</> : <><strong className="text-slate-700">{m.from_name || m.from_email}</strong>{m.via === "page" ? " · on their application page" : ""}{m.mailbox ? ` → ${m.mailbox}` : ""}</>}
                      </span>
                      <span>{formatDateTime(m.created_at)}</span>
                    </div>
                    {m.subject && <div className="mb-1 font-semibold text-slate-800">{m.subject}</div>}
                    <div className="whitespace-pre-wrap break-words text-slate-700">{cleanBody(m.body_text) ? <Linked text={cleanBody(m.body_text)} /> : (m.body_html ? "" : "(no text)")}</div>
                    {!!m.attachments?.length && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {m.attachments.map((f) => (
                          <button key={f.path} onClick={() => openFile(f.path)} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs underline">
                            <Paperclip className="h-3 w-3" /> {f.name}
                          </button>
                        ))}
                      </div>
                    )}
                    {m.direction === "in" && m.body_html && <div className="mt-2"><Original html={m.body_html} /></div>}
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-100 p-5">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-brand-900"><Reply className="h-4 w-4" /> Reply to {conv.name || conv.contact}</div>
                <Compose to={conv.contact} subject={subjectRe((lastIn ?? conv.last).subject)} replyToId={lastIn?.id ?? null} from={(lastIn ?? conv.last).mailbox ?? conv.mailbox ?? ""} onSent={refresh} />
              </div>
            </Card>
          ) : (
            <Card><EmptyState icon={<Mail className="h-6 w-6" />} title="Choose an email" description="Pick a conversation on the left, or press “New email” to write to anyone." /></Card>
          )}
        </div>
      </div>
    </div>
  );
}
