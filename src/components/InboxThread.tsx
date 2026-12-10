import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, MessageSquare, Paperclip, Send } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Textarea } from "@/components/ui";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { cn, formatDateTime } from "@/lib/utils";

export interface InboxMessage {
  id: string;
  application_id: string | null;
  student_id: string | null;
  direction: "in" | "out";
  via: "email" | "page" | "system";
  from_email: string | null;
  from_name: string | null;
  to_email: string | null;
  subject: string | null;
  body_text: string | null;
  attachments: { name: string; path: string; size: number; type: string }[] | null;
  read_at: string | null;
  created_at: string;
}

const NOT_RUN = "Run database update 078 in Supabase to see messages from applicants here (see the README).";

/** Opens an attachment that came with an email (kept in application-files/inbox/…). */
async function openFile(path: string) {
  const { data } = await supabase.storage.from("application-files").createSignedUrl(path, 300);
  if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
}

/** Strip the quoted earlier email ("On … wrote:") from a reply, so the thread stays readable. */
function cleanBody(text: string | null) {
  const t = (text ?? "").replace(/\r/g, "");
  const cut = t.search(/\n(On .{5,200}wrote:|-{2,} ?Original Message|From: .+\nSent: )/i);
  return (cut > 0 ? t.slice(0, cut) : t).trim();
}

function Bubble({ m }: { m: InboxMessage }) {
  const mine = m.direction === "out";
  return (
    <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[85%] rounded-2xl px-4 py-2 text-sm shadow-sm", mine ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-800")}>
        <div className={cn("mb-1 text-[11px]", mine ? "text-brand-100" : "text-slate-500")}>
          {mine ? "Our answer (email)" : `${m.from_name || m.from_email || "Applicant"} · ${m.via === "page" ? "on their application page" : "by email"}`} · {formatDateTime(m.created_at)}
        </div>
        {m.subject && m.via === "email" && !mine && <div className="mb-1 text-xs font-semibold">{m.subject}</div>}
        <div className="whitespace-pre-wrap break-words">{cleanBody(m.body_text) || "(no text)"}</div>
        {!!m.attachments?.length && (
          <div className="mt-2 flex flex-wrap gap-2">
            {m.attachments.map((f) => (
              <button key={f.path} onClick={() => openFile(f.path)} className={cn("inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs underline", mine ? "bg-brand-800" : "bg-white")}>
                <Paperclip className="h-3 w-3" /> {f.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The conversation with one applicant / learner, with an answer box. */
export function InboxThread({ applicationId, studentId, email, title = "Messages" }: { applicationId?: string | null; studentId?: string | null; email?: string | null; title?: string }) {
  const queryClient = useQueryClient();
  const key = ["inbox", applicationId ?? null, studentId ?? null];
  const msgs = useQuery({
    queryKey: key,
    enabled: Boolean(applicationId || studentId),
    queryFn: async () => {
      let q = supabase.from("inbox_messages" as never).select("*").order("created_at", { ascending: true }).limit(300);
      q = applicationId && studentId ? q.or(`application_id.eq.${applicationId},student_id.eq.${studentId}`)
        : applicationId ? q.eq("application_id", applicationId) : q.eq("student_id", studentId!);
      const { data, error } = await q;
      if (error) return null;
      return data as unknown as InboxMessage[];
    },
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Opening the conversation marks the applicant's messages as read.
  const unread = (msgs.data ?? []).filter((m) => m.direction === "in" && !m.read_at).map((m) => m.id);
  useEffect(() => {
    if (!unread.length) return;
    void supabase.from("inbox_messages" as never).update({ read_at: new Date().toISOString() } as never).in("id", unread)
      .then(() => queryClient.invalidateQueries({ queryKey: ["inbox-unread"] }));
  }, [unread.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    setBusy(true);
    setResult(null);
    const r = await sendLoginEmail({ run: "inbox-reply", application_id: applicationId ?? null, student_id: studentId ?? null, body: text });
    setBusy(false);
    setResult(r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message });
    if (r.ok) {
      setText("");
      queryClient.invalidateQueries({ queryKey: key });
    }
  }

  return (
    <Card>
      <CardHeader title={title} description={email ? `Emails from ${email} and messages from their application page arrive here. Your answer is emailed to them.` : "Messages from the applicant arrive here."} />
      <div className="space-y-3 p-5">
        {msgs.data === null ? <p className="text-sm text-slate-500">{NOT_RUN}</p>
          : !msgs.data?.length ? <p className="flex items-center gap-2 text-sm text-slate-500"><MessageSquare className="h-4 w-4" /> No messages yet.</p>
          : <div className="max-h-[480px] space-y-3 overflow-y-auto pr-1">{msgs.data.map((m) => <Bubble key={m.id} m={m} />)}</div>}
        {msgs.data !== null && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your answer…" rows={3} />
            {result && <Alert tone={result.ok ? "green" : "red"}>{result.message}</Alert>}
            <Button variant="primary" onClick={send} loading={busy} disabled={text.trim().length < 2 || !email}>
              <Send className="h-4 w-4" /> Send answer by email
            </Button>
            {!email && <p className="text-xs text-slate-500">There is no email address to answer to.</p>}
          </div>
        )}
      </div>
    </Card>
  );
}

/** New (unread) messages from applicants and learners – shown on the Admissions page. */
export function InboxOverview({ extra }: { extra?: ReactNode }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ["inbox-unread"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("inbox_messages" as never).select("*")
        .eq("direction", "in").is("read_at", null).order("created_at", { ascending: false }).limit(50);
      if (error) return null;
      return data as unknown as InboxMessage[];
    },
  });
  const [open, setOpen] = useState<string | null>(null);
  if (list.data === null || list.data === undefined) return null;
  const markRead = async (id: string) => {
    await supabase.from("inbox_messages" as never).update({ read_at: new Date().toISOString() } as never).eq("id", id);
    queryClient.invalidateQueries({ queryKey: ["inbox-unread"] });
  };
  return (
    <Card>
      <CardHeader title={`New messages from applicants${list.data.length ? ` (${list.data.length})` : ""}`}
        description="Replies to our emails and messages from the application page. Open one to read and answer it."
        action={<Inbox className="h-5 w-5 text-slate-400" />} />
      {!list.data.length ? <p className="px-5 pb-5 text-sm text-slate-500">No new messages.</p> : (
        <ul className="divide-y divide-slate-100">
          {list.data.map((m) => {
            const to = m.application_id ? `/admissions/${m.application_id}` : m.student_id ? `/students/${m.student_id}` : null;
            const body = cleanBody(m.body_text);
            return (
              <li key={m.id} className="px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{m.from_name || m.from_email || "Unknown sender"} <span className="font-normal text-slate-500">· {m.via === "page" ? "application page" : "email"} · {formatDateTime(m.created_at)}</span></span>
                  {to ? <Link to={to} className="text-xs font-semibold text-brand-700 hover:underline">Open &amp; answer →</Link>
                    : <span className="flex gap-2"><Badge tone="slate">Not linked to an application</Badge><button onClick={() => markRead(m.id)} className="text-xs text-slate-500 hover:underline">Mark as read</button></span>}
                </div>
                <button onClick={() => setOpen(open === m.id ? null : m.id)} className="mt-1 block w-full text-left text-slate-600">
                  {open === m.id ? <span className="whitespace-pre-wrap">{body}</span> : body.slice(0, 160) + (body.length > 160 ? "…" : "")}
                </button>
                {!to && m.from_email && <p className="mt-1 text-xs text-slate-500">From {m.from_email}. No application uses this address – answer them from your own email, or ask them to apply.</p>}
              </li>
            );
          })}
        </ul>
      )}
      {extra}
    </Card>
  );
}
