import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCheck, ExternalLink, FileText, ImageIcon, Link2, MessageSquare, Paperclip, Search, Send, X } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { cn, friendlyError } from "@/lib/utils";

interface Contact {
  user_id: string;
  full_name: string;
  email: string | null;
  is_management: boolean;
  /** management / admin / facilitator / learner (database update 056) */
  kind?: string;
  /** a learner's student number and class */
  detail?: string | null;
  last_body: string | null;
  last_at: string | null;
  last_from_me: boolean;
  unread: number;
}

interface ChatMessage {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  attachment_path?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | null;
}

const MAX_FILE = 10 * 1024 * 1024;
const FILE_TYPES = "image/*,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx";
const fileSize = (n?: number | null) => !n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const isImage = (type?: string | null, name?: string | null) => (type ?? "").startsWith("image/") || /\.(jpe?g|png|gif|webp|heic)$/i.test(name ?? "");

// Turns web links in a message into clickable links that open in a new tab.
function Linkify({ text, mine }: { text: string; mine: boolean }) {
  const parts = text.split(/((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)"'\]])/gi);
  return (
    <>
      {parts.map((part, i) => i % 2 === 1 ? (
        <a key={i} href={/^https?:/i.test(part) ? part : `https://${part}`} target="_blank" rel="noopener noreferrer"
          className={cn("break-all underline", mine ? "text-gold-300 hover:text-gold-200" : "text-brand-700 hover:text-brand-900")}>{part}</a>
      ) : <span key={i}>{part}</span>)}
    </>
  );
}

// A private link to a chat file, valid for one hour.
function useFileLink(path?: string | null) {
  return useQuery({
    queryKey: ["chat", "file", path],
    enabled: Boolean(path),
    staleTime: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from("chat-files").createSignedUrl(path!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
}

function Attachment({ m, mine, onLoad }: { m: ChatMessage; mine: boolean; onLoad?: () => void }) {
  const link = useFileLink(m.attachment_path);
  const name = m.attachment_name ?? "File";
  if (isImage(m.attachment_type, name)) {
    return link.data ? (
      <a href={link.data} target="_blank" rel="noopener noreferrer" title={`Open ${name}`} className="mb-1 block">
        <img src={link.data} alt={name} onLoad={onLoad} className="max-h-56 max-w-[16rem] rounded-lg object-cover" />
      </a>
    ) : (
      <div className="mb-1 flex h-32 w-48 items-center justify-center rounded-lg bg-black/10 text-xs">{link.error ? "Picture could not load" : "Loading picture…"}</div>
    );
  }
  return (
    <a href={link.data ?? undefined} target="_blank" rel="noopener noreferrer"
      onClick={(e) => { if (!link.data) e.preventDefault(); }}
      className={cn("mb-1 flex items-center gap-3 rounded-lg px-3 py-2", mine ? "bg-white/10 hover:bg-white/20" : "bg-slate-100 hover:bg-slate-200")}>
      <FileText className={cn("h-8 w-8 shrink-0", mine ? "text-gold-300" : "text-brand-700")} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{name}</span>
        <span className={cn("block text-[11px]", mine ? "text-brand-200" : "text-slate-500")}>
          {[fileSize(m.attachment_size), link.error ? "Could not open" : link.data ? "Click to open" : "Loading…"].filter(Boolean).join(" · ")}
        </span>
      </span>
      <ExternalLink className="h-4 w-4 shrink-0 opacity-70" />
    </a>
  );
}

const initials = (name: string) => name.split(/[\s@]/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false });
/** "08 Dec 2026, 14:05" */
const stamp = (iso: string) => `${new Date(iso).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" })}, ${time(iso)}`;
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
function shortWhen(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? `Today ${time(iso)}` : `${d.toLocaleDateString("en-ZA", { day: "numeric", month: "short" })}, ${time(iso)}`;
}

export function useChatContacts(withId?: string | null) {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["chat", "contacts", session?.user.id, withId ?? null],
    enabled: Boolean(session),
    refetchInterval: 30_000,
    queryFn: async () => {
      let { data, error } = await supabase.rpc("chat_contacts", withId ? { _with: withId } : {});
      if (error && withId) ({ data, error } = await supabase.rpc("chat_contacts")); // before update 056
      if (error) {
        if (/chat_contacts/.test(error.message)) return null; // database update 049 not run yet
        throw error;
      }
      return data as Contact[];
    },
  });
}

const KIND_LABEL: Record<string, { label: string; tone: "green" | "slate" | "gold" | "blue" }> = {
  management: { label: "Management", tone: "green" }, admin: { label: "Administrator", tone: "slate" },
  facilitator: { label: "Facilitator", tone: "gold" }, learner: { label: "Learner", tone: "blue" }, staff: { label: "Staff", tone: "slate" },
};
const kindOf = (c: Contact) => KIND_LABEL[c.kind ?? (c.is_management ? "management" : "admin")] ?? KIND_LABEL.staff;

function Avatar({ name, management }: { name: string; management: boolean }) {
  return (
    <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
      management ? "bg-brand-800 text-gold-400" : "bg-gold-100 text-brand-900")}>{initials(name)}</span>
  );
}

export default function Messages() {
  const { session } = useAuth();
  const me = session?.user.id;
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const withId = params.get("with");
  const contacts = useChatContacts(withId);
  const { hasRole } = useAuth();
  const learner = hasRole("student") && !hasRole("super_admin", "admin", "facilitator");
  const facilitator = hasRole("facilitator") && !hasRole("super_admin", "admin");
  const intro = learner
    ? "Message your facilitator, your classmates or the office. Fees, payments and proof of payment go to the office (admin) only – never to your facilitator. Only you and the person you write to can see the conversation."
    : facilitator
      ? "Private chat with the office and with the learners you teach. Send learners with fee or payment questions to the admin desk or their portal – facilitators do not handle finances. Only the two people in a conversation can see it."
      : "Private chat with Management, administrators, facilitators and learners. Only the two people in a conversation can see it.";
  const [search, setSearch] = useState("");

  // Live: refresh when a message arrives.
  useEffect(() => {
    if (!me) return;
    const channel = supabase
      .channel(`chat-${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `recipient_id=eq.${me}` }, () => {
        queryClient.invalidateQueries({ queryKey: ["chat"] });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_messages", filter: `sender_id=eq.${me}` }, () => {
        queryClient.invalidateQueries({ queryKey: ["chat", "thread"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [me, queryClient]);

  const list = contacts.data ?? [];
  const filtered = list.filter((c) => !search.trim() || `${c.full_name} ${c.email ?? ""} ${c.detail ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const current = list.find((c) => c.user_id === withId) ?? null;
  const open = (id: string | null) => setParams(id ? { with: id } : {}, { replace: false });

  if (contacts.data === null) {
    return (
      <div>
        <PageHeader title="Messages" description={intro} />
        <Alert tone="gold">Run database update 049 in Supabase to switch on Messages (see the README).</Alert>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Messages" description={intro} />
      {contacts.error && <div className="mb-4"><Alert>{friendlyError(contacts.error)}</Alert></div>}
      <Card className="flex h-[calc(100vh-15rem)] min-h-[28rem] overflow-hidden">
        {/* People */}
        <div className={cn("flex w-full flex-col border-r border-slate-100 md:w-80", current && "hidden md:flex")}>
          <div className="border-b border-slate-100 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="Search people…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          {contacts.isLoading ? <Spinner /> : !filtered.length ? (
            <EmptyState icon={<MessageSquare className="h-8 w-8" />} title="Nobody to chat to yet" description={learner ? "The office and your facilitator show here once your class is set up." : "People with an approved login show here."} />
          ) : (
            <ul className="flex-1 overflow-y-auto">
              {filtered.map((c) => (
                <li key={c.user_id}>
                  <button onClick={() => open(c.user_id)}
                    className={cn("flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-slate-50", c.user_id === withId && "bg-brand-50")}>
                    <Avatar name={c.full_name} management={c.is_management} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={cn("truncate text-sm", c.unread ? "font-bold text-slate-900" : "font-semibold text-slate-800")}>{c.full_name}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-slate-400">{shortWhen(c.last_at)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className={cn("truncate text-xs", c.unread ? "font-semibold text-slate-800" : "text-slate-500")}>
                          {c.last_body ? `${c.last_from_me ? "You: " : ""}${c.last_body}` : c.detail ? `${kindOf(c).label} · ${c.detail}` : kindOf(c).label}
                        </span>
                        {c.unread > 0 && <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">{c.unread}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {/* Conversation */}
        <div className={cn("min-w-0 flex-1 flex-col", current ? "flex" : "hidden md:flex")}>
          {current && me && learner && current.kind === "facilitator" && (
            <div className="border-b border-gold-200 bg-gold-100 px-4 py-2 text-xs text-gold-700">Questions about fees or payments? Please ask the admin desk or use My payments – not your facilitator.</div>
          )}
          {current && me ? <Thread me={me} other={current} onBack={() => open(null)} /> : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <MessageSquare className="h-10 w-10 text-slate-300" />
              Choose a person on the left to start chatting.
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Thread({ me, other, onBack }: { me: string; other: Contact; onBack: () => void }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const photoPicker = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");

  function addLink(e?: FormEvent) {
    e?.preventDefault();
    let url = linkUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url.replace(/^\/+/, "")}`;
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) return setError("That doesn't look like a web link. Example: www.example.co.za/page");
    setError("");
    const line = linkName.trim() ? `${linkName.trim()}: ${url}` : url;
    setText((t) => (t.trim() ? `${t.trimEnd()}\n${line}` : line));
    setLinkUrl(""); setLinkName(""); setLinkOpen(false);
  }
  const preview = useMemo(() => file?.type.startsWith("image/") ? URL.createObjectURL(file) : null, [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function pickFile(f?: File | null) {
    if (!f) return;
    if (f.size > MAX_FILE) return setError(`"${f.name}" is too big. Files can be up to 10 MB.`);
    setError("");
    setFile(f);
  }

  const thread = useQuery({
    queryKey: ["chat", "thread", other.user_id],
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("chat_messages").select("*")
        .or(`and(sender_id.eq.${me},recipient_id.eq.${other.user_id}),and(sender_id.eq.${other.user_id},recipient_id.eq.${me})`)
        .order("created_at", { ascending: true }).limit(500);
      if (error) throw error;
      return data as ChatMessage[];
    },
  });

  // Mark their messages as read, and close the bell notice for this conversation.
  const unreadIds = useMemo(() => (thread.data ?? []).filter((m) => m.recipient_id === me && !m.read_at).map((m) => m.id), [thread.data, me]);
  useEffect(() => {
    if (!unreadIds.length) return;
    const now = new Date().toISOString();
    void (async () => {
      await supabase.from("chat_messages").update({ read_at: now } as never).in("id", unreadIds);
      await supabase.from("notifications").update({ read_at: now } as never).eq("category", "message").eq("ref_id", other.user_id).is("read_at", null);
      queryClient.invalidateQueries({ queryKey: ["chat", "contacts"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
    })();
  }, [unreadIds, other.user_id, queryClient]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [thread.data?.length, other.user_id]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body && !file) return;
    setSending(true);
    setError("");
    let attachment = {};
    if (file) {
      const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-100) || "file";
      const path = `${me}/${crypto.randomUUID()}/${safe}`;
      const up = await supabase.storage.from("chat-files").upload(path, file, { contentType: file.type || undefined });
      if (up.error) {
        setSending(false);
        return setError(/bucket/i.test(up.error.message) ? "Run database update 050 in Supabase to switch on files in Messages." : friendlyError(up.error));
      }
      attachment = { attachment_path: path, attachment_name: file.name, attachment_type: file.type || null, attachment_size: file.size };
    }
    const { error } = await supabase.from("chat_messages").insert({ recipient_id: other.user_id, body, ...attachment } as never);
    setSending(false);
    if (error) return setError(friendlyError(error));
    setText("");
    setFile(null);
    queryClient.invalidateQueries({ queryKey: ["chat"] });
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
  }

  const msgs = thread.data ?? [];
  return (
    <>
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <button onClick={onBack} className="rounded p-1 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Back to people"><ArrowLeft className="h-5 w-5" /></button>
        <Avatar name={other.full_name} management={other.is_management} />
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-brand-900">{other.full_name}</div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><Badge tone={kindOf(other).tone}>{kindOf(other).label}</Badge>{other.detail && <span>{other.detail}</span>}</div>
        </div>
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto bg-slate-50 px-4 py-4">
        {thread.isLoading ? <Spinner /> : thread.error ? <Alert>{friendlyError(thread.error)}</Alert> : !msgs.length ? (
          <div className="py-10 text-center text-sm text-slate-500">No messages yet. Say hello to {other.full_name.split(" ")[0]}.</div>
        ) : msgs.map((m, i) => {
          const mine = m.sender_id === me;
          const newDay = i === 0 || new Date(msgs[i - 1].created_at).toDateString() !== new Date(m.created_at).toDateString();
          return (
            <div key={m.id}>
              {newDay && <div className="my-3 text-center"><span className="rounded-full bg-white px-3 py-1 text-[11px] font-medium text-slate-500 shadow-sm">{dayLabel(m.created_at)}</span></div>}
              <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[75%] rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                  mine ? "rounded-br-sm bg-brand-800 text-white" : "rounded-bl-sm bg-white text-slate-800")}>
                  {m.attachment_path && <Attachment m={m} mine={mine} onLoad={() => bottom.current?.scrollIntoView({ block: "end" })} />}
                  {m.body && <div className="whitespace-pre-wrap break-words"><Linkify text={m.body} mine={mine} /></div>}
                  <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[10px]", mine ? "text-brand-200" : "text-slate-400")}>
                    {stamp(m.created_at)}
                    {mine && (m.read_at ? <span title={`Seen ${stamp(m.read_at)}`} className="flex items-center text-gold-300"><CheckCheck className="h-3.5 w-3.5" /></span> : <span title="Sent"><Check className="h-3.5 w-3.5" /></span>)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="border-t border-slate-100 p-3">
        {error && <div className="mb-2"><Alert>{error}</Alert></div>}
        {file && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            {preview ? <img src={preview} alt="" className="h-10 w-10 rounded object-cover" /> : <FileText className="h-6 w-6 text-brand-700" />}
            <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{file.name}</span>
            <span className="text-xs text-slate-500">{fileSize(file.size)}</span>
            <button type="button" onClick={() => setFile(null)} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Remove file"><X className="h-4 w-4" /></button>
          </div>
        )}
        {linkOpen && (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 p-2">
            <Link2 className="h-4 w-4 text-brand-700" />
            <Input autoFocus className="min-w-[12rem] flex-[2]" placeholder="Paste the link, e.g. https://…" value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addLink(e as unknown as FormEvent); }} />
            <Input className="min-w-[8rem] flex-1" placeholder="Name (optional)" value={linkName}
              onChange={(e) => setLinkName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addLink(e as unknown as FormEvent); }} />
            <Button type="button" size="sm" onClick={() => addLink()} disabled={!linkUrl.trim()}>Add link</Button>
            <button type="button" onClick={() => setLinkOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-200" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
        )}
        <input ref={picker} type="file" accept={FILE_TYPES} className="hidden"
          onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={photoPicker} type="file" accept="image/*" className="hidden"
          onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="mb-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => picker.current?.click()}><Paperclip className="h-4 w-4" /> Add file</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => photoPicker.current?.click()}><ImageIcon className="h-4 w-4" /> Add picture</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setLinkOpen((o) => !o)}><Link2 className="h-4 w-4" /> Add link</Button>
        </div>
        <div className="flex items-end gap-2">
          <textarea onPaste={(e) => { const f = e.clipboardData.files?.[0]; if (f) { e.preventDefault(); pickFile(f); } }} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={1} maxLength={4000}
            placeholder={`Message ${other.full_name.split(" ")[0]}…  (Enter to send, Shift+Enter for a new line)`}
            className="max-h-40 min-h-[2.5rem] flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
          <Button type="submit" variant="gold" loading={sending} disabled={!text.trim() && !file}><Send className="h-4 w-4" /> Send</Button>
        </div>
      </form>
    </>
  );
}
