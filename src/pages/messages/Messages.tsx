import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCheck, MessageSquare, Search, Send } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { cn, friendlyError } from "@/lib/utils";

interface Contact {
  user_id: string;
  full_name: string;
  email: string | null;
  is_management: boolean;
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
}

const initials = (name: string) => name.split(/[\s@]/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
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
  return d.toDateString() === new Date().toDateString() ? time(iso) : d.toLocaleDateString("en-ZA", { day: "numeric", month: "short" });
}

export function useChatContacts() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["chat", "contacts", session?.user.id],
    enabled: Boolean(session),
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("chat_contacts");
      if (error) {
        if (/chat_contacts/.test(error.message)) return null; // database update 049 not run yet
        throw error;
      }
      return data as Contact[];
    },
  });
}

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
  const contacts = useChatContacts();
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
  const filtered = list.filter((c) => !search.trim() || `${c.full_name} ${c.email ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const current = list.find((c) => c.user_id === withId) ?? null;
  const open = (id: string | null) => setParams(id ? { with: id } : {}, { replace: false });

  if (contacts.data === null) {
    return (
      <div>
        <PageHeader title="Messages" description="Chat between administrators and Management." />
        <Alert tone="gold">Run database update 049 in Supabase to switch on Messages (see the README).</Alert>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Messages" description="Private chat between administrators and Management. Only the two people in a conversation can see it." />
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
            <EmptyState icon={<MessageSquare className="h-8 w-8" />} title="Nobody to chat to yet" description="Administrators and Management with an approved login show here." />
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
                          {c.last_body ? `${c.last_from_me ? "You: " : ""}${c.last_body}` : c.is_management ? "Management" : "Administrator"}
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
  const bottom = useRef<HTMLDivElement>(null);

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
    if (!body) return;
    setSending(true);
    setError("");
    const { error } = await supabase.from("chat_messages").insert({ recipient_id: other.user_id, body } as never);
    setSending(false);
    if (error) return setError(friendlyError(error));
    setText("");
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
          <div className="text-xs text-slate-500">{other.is_management ? <Badge tone="green">Management</Badge> : <Badge tone="slate">Administrator</Badge>}</div>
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
                  <div className="whitespace-pre-wrap break-words">{m.body}</div>
                  <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-[10px]", mine ? "text-brand-200" : "text-slate-400")}>
                    {time(m.created_at)}
                    {mine && (m.read_at ? <span title={`Seen ${time(m.read_at)}`} className="flex items-center text-gold-300"><CheckCheck className="h-3.5 w-3.5" /></span> : <span title="Sent"><Check className="h-3.5 w-3.5" /></span>)}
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
        <div className="flex items-end gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={1} maxLength={4000}
            placeholder={`Message ${other.full_name.split(" ")[0]}…  (Enter to send, Shift+Enter for a new line)`}
            className="max-h-40 min-h-[2.5rem] flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
          <Button type="submit" variant="gold" loading={sending} disabled={!text.trim()}><Send className="h-4 w-4" /> Send</Button>
        </div>
      </form>
    </>
  );
}
