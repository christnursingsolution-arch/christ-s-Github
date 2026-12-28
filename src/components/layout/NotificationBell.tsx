import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarOff, CheckCheck, HandCoins, NotebookPen, CheckCircle2, ClipboardCheck, FileCheck, FileText, Inbox, Megaphone, MessageCircle, UserPlus, Video } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { AppNotification } from "@/lib/types";
import { cn, formatDateTime, formatTime } from "@/lib/utils";

/** "just now", "5 min ago", "3 h ago", "2 days ago", then the date. */
/** "5 min ago · 14:05" today, otherwise "08 Dec 2026, 14:05" — always a date and a time. */
function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return `just now · ${formatTime(iso)}`;
  if (mins < 60) return `${mins} min ago · ${formatTime(iso)}`;
  if (new Date(iso).toDateString() === new Date().toDateString()) return `Today, ${formatTime(iso)}`;
  return formatDateTime(iso);
}

const ICONS: Record<string, typeof Bell> = {
  approval: ClipboardCheck,
  decision: CheckCircle2,
  registration: UserPlus,
  application: FileText,
  message: MessageCircle,
  class: Video,
  absence: FileCheck,
  notice: Megaphone,
  funding: HandCoins,
  lesson_plan: NotebookPen,
  staff_request: CalendarOff,
};

export function useNotifications() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["notifications", uid],
    enabled: Boolean(uid),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(40);
      if (error) return null; // database update 045 not run yet
      return data as AppNotification[];
    },
  });

  // Live: a new notice appears straight away.
  useEffect(() => {
    if (!uid) return;
    const channel = supabase
      .channel(`notifications-${uid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, () => {
        queryClient.invalidateQueries({ queryKey: ["notifications", uid] });
        queryClient.invalidateQueries({ queryKey: ["approvals"] });
        queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
        queryClient.invalidateQueries({ queryKey: ["chat"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [uid, queryClient]);

  // When a new notice arrives (for example "Management approved: Payment …"),
  // reload what is on screen so payments, applications and orders show the change.
  const newest = query.data?.[0]?.id;
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!newest) return;
    if (seen.current && seen.current !== newest) {
      queryClient.invalidateQueries({ predicate: (q) => !["notifications", "chat"].includes(String(q.queryKey[0])) });
    }
    seen.current = newest;
  }, [newest, queryClient]);

  return query;
}

export function NotificationBell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session, isAdmin } = useAuth();
  const list = useNotifications();
  const [open, setOpen] = useState(false);
  // Funding & sponsors (update 133): put today's funding alerts in the bell, once a day per browser.
  useEffect(() => {
    if (!isAdmin || !session) return;
    const key = `funding-notify-${new Date().toISOString().slice(0, 10)}`;
    if (localStorage.getItem(key)) return;
    void supabase.rpc("funding_notify").then(({ error }) => {
      if (!error) { localStorage.setItem(key, "1"); void queryClient.invalidateQueries({ queryKey: ["notifications"] }); }
    });
  }, [isAdmin, session, queryClient]);
  const box = useRef<HTMLDivElement>(null);
  const all = list.data ?? [];
  // Attended to by someone (update 151): gone from the list for everyone, kept in the history.
  const items = all.filter((n) => !n.handled_at);
  const done = all.filter((n) => n.handled_at);
  const [showHistory, setShowHistory] = useState(false);
  const unread = items.filter((n) => !n.read_at).length;

  // Unread count in the browser tab, e.g. "(2) CNS-IMS".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = unread ? `(${unread}) ${base}` : base;
  }, [unread]);

  useEffect(() => {
    if (!open) return;
    void supabase.rpc("tidy_my_notifications");
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (list.data === null) return null; // notifications not switched on yet

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications", session?.user.id] });

  async function openOne(n: AppNotification) {
    setOpen(false);
    if (!n.handled_at) {
      // Attended to: it goes away for everyone else who got the same notification, with who did it.
      const { error } = await supabase.rpc("attend_notification" as never, { _id: n.id } as never);
      if (error && !n.read_at) await supabase.from("notifications").update({ read_at: new Date().toISOString() } as never).eq("id", n.id);
      refresh();
    }
    if (n.link) navigate(n.link);
  }

  async function readAll() {
    await supabase.from("notifications").update({ read_at: new Date().toISOString() } as never).is("read_at", null);
    refresh();
  }

  return (
    <div className="relative" ref={box}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={cn("relative rounded-lg p-2 text-slate-500 hover:bg-brand-50 hover:text-brand-800", open && "bg-brand-50 text-brand-800")}
        title={unread ? `${unread} waiting for your attention` : "Notifications"}
        aria-label="Notifications"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white ring-2 ring-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-brand-900">Notifications</div>
              <div className="text-xs text-slate-500">{unread ? `${unread} waiting for your attention` : "You are all caught up"}</div>
            </div>
            <button onClick={() => setShowHistory((h) => !h)} className="text-xs font-medium text-brand-700 hover:underline">
              {showHistory ? "Back to waiting" : `History${done.length ? ` (${done.length})` : ""}`}
            </button>
            {unread > 0 && !showHistory && (
              <button onClick={readAll} className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
              </button>
            )}
          </div>
          {showHistory ? (
            <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
              {!done.length && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing attended to yet.</li>}
              {done.map((n) => (
                <li key={n.id}>
                  <button onClick={() => { setOpen(false); if (n.link) navigate(n.link); }} className="flex w-full flex-col px-4 py-3 text-left hover:bg-slate-50">
                    <span className="text-sm text-slate-700">{n.title}</span>
                    {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
                    <span className="mt-0.5 text-[11px] font-medium text-brand-700">✓ Attended to by {n.handled_by_name ?? "someone"} · {timeAgo(n.handled_at!)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !items.length ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-sm text-slate-500">
              <Inbox className="h-8 w-8 text-slate-300" /> Nothing waiting for you.
            </div>
          ) : (
            <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
              {items.map((n) => {
                const Icon = ICONS[n.category] ?? Bell;
                const rejected = /^Management rejected/.test(n.title);
                return (
                  <li key={n.id}>
                    <button onClick={() => openOne(n)} className={cn("flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50", !n.read_at && "bg-gold-50/70")}>
                      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        rejected ? "bg-red-100 text-red-700" : n.category === "approval" ? "bg-gold-100 text-gold-800" : "bg-brand-100 text-brand-800")}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-sm", n.read_at ? "text-slate-700" : "font-semibold text-slate-900")}>{n.title}</span>
                        {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
                        <span className="mt-0.5 block text-[11px] text-slate-400">{timeAgo(n.created_at)}</span>
                      </span>
                      {!n.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-red-500" aria-label="Unread" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
