import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Megaphone, MessagesSquare, Search } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { lookup, useFacilitators } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { StaffSubmissionStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useStaff } from "@/pages/staff/staffShared";
import { emailStaffAboutMessages, MessageThread, portalError, SubmissionList, useStaffMessages, useSubmissions, WORK_STATUS } from "./portalShared";

/** Management's side of the staff portal: messages with each staff member, and work they uploaded. */
export default function StaffInbox() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "work" ? "work" : "messages";
  const staff = useStaff();
  const allMessages = useStaffMessages();
  const pendingWork = useSubmissions(undefined, "submitted");
  const unreadTotal = (allMessages.data ?? []).filter((m) => !m.from_management && !m.read_at).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Staff Inbox" description="Messages from staff and the work they upload in their staff portal." />
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {(["messages", "work"] as const).map((t) => {
          const n = t === "messages" ? unreadTotal : pendingWork.data?.length ?? 0;
          return (
            <button key={t} onClick={() => setParams({ tab: t })} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
              {t === "messages" ? "Messages" : "Work submitted"}
              {n > 0 && <span className={cn("ml-2 rounded-full px-2 text-xs", tab === t ? "bg-gold-400 text-brand-900" : "bg-gold-100 text-gold-700")}>{n}</span>}
            </button>
          );
        })}
      </div>
      {staff.error ? <Alert>{portalError(staff.error)}</Alert> : tab === "messages" ? <Messages /> : <Work />}
    </div>
  );
}

function Messages() {
  const [params, setParams] = useSearchParams();
  const staff = useStaff();
  const all = useStaffMessages();
  const facilitators = useFacilitators();
  const [search, setSearch] = useState("");
  const [broadcast, setBroadcast] = useState(false);
  const selected = params.get("staff");
  const names = useMemo(() => new Map((facilitators.data ?? []).map((p) => [p.id, p.full_name || "Management"])), [facilitators.data]);

  // Conversations: staff with messages first (newest first), then the rest.
  const rows = useMemo(() => {
    const msgs = all.data ?? [];
    return (staff.data ?? []).filter((s) => s.is_active || msgs.some((m) => m.staff_id === s.id)).map((s) => {
      const mine = msgs.filter((m) => m.staff_id === s.id);
      const last = mine[mine.length - 1];
      return { s, last, unread: mine.filter((m) => !m.from_management && !m.read_at).length };
    }).filter((r) => `${r.s.first_names} ${r.s.surname}`.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => (b.last?.created_at ?? "").localeCompare(a.last?.created_at ?? "") || a.s.surname.localeCompare(b.s.surname));
  }, [staff.data, all.data, search]);
  const current = (staff.data ?? []).find((s) => s.id === selected);

  return (
    <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
      <Card className="self-start">
        <div className="space-y-2 border-b border-slate-100 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="w-full pl-9" placeholder="Search staff…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button size="sm" variant="outline" className="w-full" onClick={() => { setBroadcast(true); setParams({ tab: "messages" }); }}><Megaphone className="h-4 w-4" /> Message all staff</Button>
        </div>
        {staff.isLoading || all.isLoading ? <Spinner /> : all.error ? <div className="p-3"><Alert>{portalError(all.error)}</Alert></div> : !rows.length ? (
          <EmptyState title="No staff" description="Add staff in Facilitator & Staff." />
        ) : (
          <ul className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto">
            {rows.map(({ s, last, unread }) => (
              <li key={s.id}>
                <button onClick={() => { setBroadcast(false); setParams({ tab: "messages", staff: s.id }); }}
                  className={cn("flex w-full items-start gap-2 px-4 py-3 text-left hover:bg-brand-50/50", selected === s.id && !broadcast && "bg-brand-50")}>
                  <div className="min-w-0 flex-1">
                    <div className={cn("truncate text-sm", unread ? "font-bold text-brand-900" : "font-medium text-slate-800")}>{s.first_names} {s.surname}</div>
                    <div className="truncate text-xs text-slate-500">{last ? `${last.from_management ? "You: " : ""}${last.body}` : s.user_id ? "No messages yet" : "No login yet – can’t read messages"}</div>
                  </div>
                  {unread > 0 && <span className="rounded-full bg-gold-400 px-2 text-xs font-semibold text-brand-900">{unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {broadcast ? <Broadcast onDone={() => setBroadcast(false)} /> : current ? (
        <Card>
          <CardHeader title={`${current.first_names} ${current.surname}`} description={current.user_id ? current.job_title ?? undefined : "This staff member has no login yet – they will only see messages once they have portal access."}
            action={<Link to={`/facilitators/${current.id}`} className="text-sm font-medium text-brand-700 hover:underline">Staff file</Link>} />
          <MessageThread key={current.id} staffId={current.id} asManagement staffName={current.first_names} names={names} />
        </Card>
      ) : (
        <Card><EmptyState icon={<MessagesSquare className="h-6 w-6" />} title="Choose a staff member" description="Their conversation shows here." /></Card>
      )}
    </div>
  );
}

function Broadcast({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const staff = useStaff();
  const targets = (staff.data ?? []).filter((s) => s.is_active);
  const [body, setBody] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim() || !targets.length) return;
    if (!confirm(`Send this message to all ${targets.length} active staff members?`)) return;
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.from("staff_messages").insert(targets.map((s) => ({ staff_id: s.id, body: body.trim() })) as never).select("id");
    if (error) { setBusy(false); return setMsg({ tone: "red", text: portalError(error) }); }
    queryClient.invalidateQueries({ queryKey: ["staff_messages"] });
    let text = `Sent to ${targets.length} staff members.`;
    let tone: "green" | "gold" = "green";
    if (notify) {
      const r = await emailStaffAboutMessages(((data ?? []) as { id: string }[]).map((x) => x.id));
      if (r.ok) text += ` ${r.message}`; else { tone = "gold"; text += ` The email notices were not sent: ${r.message}`; }
    }
    setBusy(false);
    setBody("");
    setMsg({ tone, text });
  }

  return (
    <Card>
      <CardHeader title="Message all staff" description={`Goes into the conversation of each of the ${targets.length} active staff members; each can reply privately.`} />
      <form onSubmit={send} className="space-y-3 p-5">
        <Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="e.g. Staff meeting on Friday at 14:00 in Classroom 1." />
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Also email everyone (counts towards your daily email limit)</label>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" variant="gold" loading={busy} disabled={!body.trim()}><Megaphone className="h-4 w-4" /> Send to all</Button>
          <Button type="button" variant="outline" onClick={onDone}>Close</Button>
        </div>
      </form>
    </Card>
  );
}

function Work() {
  const [status, setStatus] = useState<StaffSubmissionStatus | "">("submitted");
  const [staffId, setStaffId] = useState("");
  const staff = useStaff();
  const work = useSubmissions(staffId || undefined, status);
  const names = useMemo(() => new Map((staff.data ?? []).map((s) => [s.id, `${s.first_names} ${s.surname}`])), [staff.data]);
  const staffMap = lookup(staff.data);
  return (
    <Card>
      <CardHeader title="Work submitted by staff" description="Open each file, then mark it reviewed or ask for changes (the staff member sees your comment)." />
      <div className="flex flex-wrap gap-2 border-b border-slate-100 px-5 py-3">
        <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {(Object.keys(WORK_STATUS) as StaffSubmissionStatus[]).map((k) => <option key={k} value={k}>{WORK_STATUS[k].label}</option>)}
          <option value="">All</option>
        </Select>
        <Select className="w-56" value={staffId} onChange={(e) => setStaffId(e.target.value)}>
          <option value="">All staff</option>
          {staff.data?.map((s) => <option key={s.id} value={s.id}>{s.first_names} {s.surname}</option>)}
        </Select>
        {staffId && staffMap.get(staffId) && <Link to={`/staff-inbox?tab=messages&staff=${staffId}`} className="self-center text-sm font-medium text-brand-700 hover:underline">Message {staffMap.get(staffId)!.first_names}</Link>}
      </div>
      {work.isLoading ? <Spinner /> : work.error ? <div className="p-4"><Alert>{portalError(work.error)}</Alert></div> : <SubmissionList items={work.data ?? []} reviewer staffNames={names} />}
    </Card>
  );
}
