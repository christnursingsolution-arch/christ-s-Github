import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, ChevronDown, ChevronRight, Mail, MessageSquare, Save, Send } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { EmailDelivery, ViewSentEmail, type EmailDeliveryInfo } from "@/components/EmailDelivery";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { useFeeSchedule } from "@/components/TuitionPanel";
import type { FeeScheduleRow } from "@/lib/types";
import { useStaffNames } from "@/hooks/useStaffNames";
import { EMAIL_FUNCTION, supabase } from "@/lib/supabase";
import { formatDate, formatDateTime, formatRand, friendlyError } from "@/lib/utils";

const TYPES = ["payment-reminder", "payment-reminder-manual", "sms:payment-reminder", "whatsapp:payment-reminder"];
const isEmail = (t: string) => !t.startsWith("sms:") && !t.startsWith("whatsapp:");

type Log = EmailDeliveryInfo & { id: string; student_id: string | null; email_type: string; to_email: string; subject: string; error: string | null; created_at: string; sent_by?: string | null };
interface Learner { id: string; first_names: string; surname: string; student_number: string; email: string | null; phone: string | null; status: string; qualification_id: string | null; starts_on?: string | null; not_due?: boolean }

function useLearners() {
  return useQuery({
    queryKey: ["reminder-learners"],
    queryFn: async () => {
      const [st, gr, pl, nd, af] = await Promise.all([
        supabase.from("students").select("id, first_names, surname, student_number, email, phone, status, qualification_id, group_id").order("first_names"),
        supabase.from("learner_groups").select("id, start_date"),
        supabase.from("student_fee_plans").select("student_id, first_month"),
        // School fees not due yet (update 139): on hold until the office confirms.
        supabase.from("students").select("id").eq("fees_not_due" as never, true as never),
        // Academy bursary (update 144): the academy pays – no payment reminders.
        supabase.from("students").select("id").eq("academy_funded" as never, true as never),
      ]);
      const funded = new Set(af.error ? [] : ((af.data ?? []) as { id: string }[]).map((x) => x.id));
      const notDue = new Set(nd.error ? [] : ((nd.data ?? []) as { id: string }[]).map((x) => x.id));
      if (st.error) throw st.error;
      // Not started yet: the class starts later, or the first school fees month is still to come – no school fees due.
      const today = new Date().toISOString().slice(0, 10);
      const start = new Map(((gr.data ?? []) as { id: string; start_date: string | null }[]).map((g) => [g.id, g.start_date]));
      const first = new Map(((pl.data ?? []) as { student_id: string; first_month: string }[]).map((p) => [p.student_id, p.first_month]));
      return ((st.data ?? []) as (Learner & { group_id: string | null })[]).filter((l) => !funded.has(l.id)).map((l) => {
        const g = l.group_id ? start.get(l.group_id) : null;
        const f = first.get(l.id);
        // With a payment plan, its first month decides when school fees start (not the class start date).
        const startsOn = f ? (f.slice(0, 7) > today.slice(0, 7) ? f : null) : g && g > today ? g : null;
        return { ...l, starts_on: startsOn, not_due: notDue.has(l.id) };
      });
    },
  });
}

/** Payment reminders: the history per learner (delivered / opened, with the wording), send our own, change the automatic wording. */
export default function PaymentReminders() {
  const [tab, setTab] = useState<"history" | "send" | "paid" | "notdue" | "wording">("history");
  return (
    <div>
      <PageHeader title="Payment reminders" description="Every payment reminder sent to each learner – automatic or by the office – whether it was delivered and opened, and the exact wording. Send your own reminder, or change the wording of the automatic ones." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {([["history", "History per learner"], ["send", "Send a reminder"], ["paid", "Paid this month"], ["notdue", "Not due yet"], ["wording", "Wording of automatic reminders"]] as const).map(([v, label]) => (
          <button key={v} onClick={() => setTab(v)} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${tab === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{label}</button>
        ))}
      </div>
      <FinishToday />
      {tab === "history" && <History />}
      {tab === "send" && <SendReminder onSent={() => setTab("history")} />}
      {tab === "paid" && <PaidThisMonth />}
      {tab === "notdue" && <NotDueYet />}
      {tab === "wording" && <Wording />}
    </div>
  );
}

/**
 * Today's automatic reminders (the day a payment window opens, and the last day to pay): send them to everyone
 * who should get one today and has not had it yet – e.g. when the 08:00 run stopped early. Nobody gets it twice.
 */
function FinishToday() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function go() {
    if (!confirm("Send today's automatic payment reminder to every learner who should get one today and has not received it yet?\n\nLearners who already got it today are skipped.")) return;
    setBusy(true); setMsg(null);
    let sent = 0, failed = 0, checked = 0;
    try {
      for (let round = 0; round < 15; round++) {
        setMsg({ ok: true, text: `Sending… ${sent} sent so far. Please keep this page open.` });
        const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "reminders-payments" } });
        if (error) throw error;
        const p = (data as { payments?: { sent: number; failed: number; checked: number; more: boolean } }).payments;
        sent += p?.sent ?? 0; failed += p?.failed ?? 0; checked += p?.checked ?? 0;
        if (!p?.more) break;
      }
      setMsg({ ok: failed === 0, text: sent || failed ? `Done: ${sent} reminder${sent === 1 ? "" : "s"} sent${failed ? `, ${failed} could not be sent (see History)` : ""}.` : "Everyone who should get today's reminder already has it." });
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
    }
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ["payment-reminder-log"] });
    void checked;
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-gold-300 bg-gold-50 p-3 text-sm">
      <div className="flex-1">
        <strong>Today's automatic reminders</strong> go out at 08:00 to learners whose payment window opens today or whose last day to pay is today.
        If not everyone got one, press the button – only those who have not received it today get it.
      </div>
      <Button size="sm" variant="gold" disabled={busy} onClick={go}><Send className="h-4 w-4" /> {busy ? "Sending…" : "Send today's reminders to the rest"}</Button>
      {msg && <div className="w-full"><Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert></div>}
    </div>
  );
}

// ------------------------------------------------------------------ history
const received = (l: Log) => l.success && ["delivered", "opened", "clicked"].includes(l.delivery_status ?? "");
const failed = (l: Log) => !l.success || ["bounced", "blocked", "spam"].includes(l.delivery_status ?? "");

function History() {
  const learners = useLearners();
  const staff = useStaffNames();
  const [find, setFind] = useState("");
  const [days, setDays] = useState("90");
  const [show, setShow] = useState<"all" | "opened" | "received" | "not">("all");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const logs = useQuery({
    queryKey: ["payment-reminder-log", days],
    queryFn: async () => {
      let q = supabase.from("email_log").select("*").in("email_type", TYPES).order("created_at", { ascending: false }).limit(2000);
      if (days !== "all") q = q.gte("created_at", new Date(Date.now() - Number(days) * 86400_000).toISOString());
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as Log[];
    },
  });
  const byId = useMemo(() => new Map((learners.data ?? []).map((l) => [l.id, l])), [learners.data]);
  const groups = useMemo(() => {
    const m = new Map<string, Log[]>();
    for (const l of logs.data ?? []) {
      const k = l.student_id ?? `addr:${l.to_email}`;
      m.set(k, [...(m.get(k) ?? []), l]);
    }
    const term = find.trim().toLowerCase();
    return [...m.entries()].map(([k, list]) => ({ k, list, st: byId.get(k) }))
      .filter((g) => !term || `${g.st?.first_names ?? ""} ${g.st?.surname ?? ""} ${g.st?.student_number ?? ""} ${g.list[0].to_email}`.toLowerCase().includes(term))
      .filter((g) => {
        const emails = g.list.filter((l) => isEmail(l.email_type));
        if (show === "opened") return emails.some((l) => l.delivery_status === "opened" || l.delivery_status === "clicked");
        if (show === "received") return emails.some(received);
        if (show === "not") return g.list.some(failed) || (emails.length > 0 && !emails.some(received));
        return true;
      });
  }, [logs.data, byId, find, show]);
  const all = logs.data ?? [];
  const emails = all.filter((l) => isEmail(l.email_type));

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <Field label="Learner"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name, surname or student number" /></Field>
          <Field label="Period"><Select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 3 months</option><option value="365">Last 12 months</option><option value="all">Everything</option>
          </Select></Field>
          <Field label="Show"><Select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="all">All learners</option><option value="opened">Opened the email</option><option value="received">Received (delivered)</option><option value="not">Not received / failed</option>
          </Select></Field>
        </div>
        {all.length > 0 && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
            <span><strong>{emails.length}</strong> emails</span>
            <span><strong>{all.filter((l) => l.email_type.startsWith("sms:")).length}</strong> SMS</span>
            <span><strong>{all.filter((l) => l.email_type.startsWith("whatsapp:")).length}</strong> WhatsApp</span>
            <span className="text-brand-700"><strong>{emails.filter(received).length}</strong> received</span>
            <span className="text-brand-800"><strong>{emails.filter((l) => l.delivery_status === "opened" || l.delivery_status === "clicked").length}</strong> opened</span>
            <span className="text-red-700"><strong>{all.filter(failed).length}</strong> not received / failed</span>
          </div>
        )}
      </Card>
      {logs.isLoading || learners.isLoading ? <Spinner /> : logs.error ? <Alert>{friendlyError(logs.error)}</Alert> : !groups.length ? (
        <EmptyState icon={<BellRing className="h-6 w-6" />} title="No payment reminders" description="Reminders sent in this period show here, per learner." />
      ) : (
        <ul className="space-y-2">
          {groups.map(({ k, list, st }) => {
            const isOpen = open.has(k);
            const last = list[0];
            const em = list.filter((l) => isEmail(l.email_type));
            return (
              <li key={k} className="rounded-xl border border-slate-200 bg-white">
                <button className="flex w-full items-start gap-2 p-3 text-left" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
                  {isOpen ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-brand-800">{st ? `${st.first_names} ${st.surname}` : last.to_email}</span>
                      {st && <span className="text-xs text-slate-500">{st.student_number}</span>}
                      <Badge>{list.length} reminder{list.length === 1 ? "" : "s"}</Badge>
                      {em.some((l) => l.delivery_status === "opened" || l.delivery_status === "clicked") ? <Badge tone="green">Opened</Badge>
                        : em.some(received) ? <Badge tone="blue">Received</Badge> : null}
                      {list.some(failed) && <Badge tone="red">Not received</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">Last: {formatDateTime(last.created_at)} · {last.subject}</div>
                  </div>
                </button>
                {isOpen && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {list.map((l) => (
                      <li key={l.id} className="space-y-1 px-4 py-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(l.created_at)}</span>
                          {l.email_type.startsWith("sms:") ? <Badge><MessageSquare className="mr-1 inline h-3 w-3" />SMS</Badge> : l.email_type.startsWith("whatsapp:") ? <Badge tone="green"><MessageSquare className="mr-1 inline h-3 w-3" />WhatsApp</Badge> : <Badge><Mail className="mr-1 inline h-3 w-3" />Email</Badge>}
                          <Badge tone={l.email_type === "payment-reminder-manual" ? "gold" : "slate"}>
                            {l.email_type === "payment-reminder-manual" ? `Sent by the office${l.sent_by ? ` – ${staff(l.sent_by)}` : ""}` : "Automatic"}
                          </Badge>
                          {!l.success ? <Badge tone="red">Not sent</Badge> : !isEmail(l.email_type) ? <Badge tone="blue">Sent</Badge> : l.delivery_status ? <EmailDelivery e={l} /> : <Badge tone="blue">Sent</Badge>}
                          <ViewSentEmail e={l} />
                        </div>
                        <div className="text-slate-700">{!isEmail(l.email_type) ? <><span className="text-xs text-slate-500">To {l.to_email}: </span>{l.subject}…</> : <><span className="text-xs text-slate-500">To {l.to_email} · </span>{l.subject}</>}</div>
                        {!l.success && l.error && <div className="text-xs text-red-700">{l.error}</div>}
                        {l.delivery_note && <div className="text-xs text-red-700">{l.delivery_note}</div>}
                      </li>
                    ))}
                    {st && <li className="px-4 py-2"><Link to={`/students/${st.id}`} className="text-xs font-semibold text-brand-700 underline">Open learner file</Link></li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-slate-500">“Received” and “Opened” come from Brevo. Some email apps hide that an email was opened, so “Received – not opened” does not always mean it was not read. Press <strong>View email</strong> to see the exact wording that was sent.</p>
    </div>
  );
}

// ------------------------------------------------------------------ send our own
const DEFAULT_MESSAGE = "This is a friendly reminder regarding your school fees. Please find the amount payable below.\n\nSchool fees are payable from the 25th of each month until the 7th of the following month. The 7th is the last day to pay to keep your school fees up to date.\n\nWhen making payment, please use your name and surname as the payment reference. If your school fees have already been paid, please send your proof of payment directly to our office.\n\nThank you for your prompt attention to this matter.";

type Account = { student_id: string; plan: string; outstanding: number; overdue_balance: number; penalties: number; months_overdue: number; total_paid: number; next_due_date: string | null; next_due_amount: number | null };
function useAccounts() {
  return useQuery({
    queryKey: ["fee_accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_accounts");
      if (error) throw error;
      return (data ?? []) as Account[];
    },
  });
}
/** This month's fee is still unpaid: the next unpaid payment is due within a month. */
const thisMonthDue = (a: Pick<Account, "next_due_date" | "next_due_amount">) =>
  !!a.next_due_date && Number(a.next_due_amount ?? 0) > 0 && (new Date(a.next_due_date).getTime() - Date.now()) / 86400_000 <= 31;
const owesNow = (a: Account) => Number(a.overdue_balance) > 0 || thisMonthDue(a);

function SendReminder({ onSent }: { onSent: () => void }) {
  const learners = useLearners();
  const quals = useQualifications();
  const queryClient = useQueryClient();
  const accounts = useAccounts();
  const [course, setCourse] = useState("");
  const [find, setFind] = useState("");
  const [only, setOnly] = useState<"all" | "overdue" | "normal">("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [sms, setSms] = useState(false);
  const [whatsapp, setWhatsapp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const acc = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.student_id, a])), [accounts.data]);
  // Only learners who have not paid this month (or have late fees): someone who already paid gets no reminder.
  const inCourseAll = (learners.data ?? []).filter((l) => (l.status === "active" || l.status === "pending") && acc.has(l.id))
    .filter((l) => !course || l.qualification_id === course);
  const notStarted = inCourseAll.filter((l) => l.starts_on || l.not_due);
  const inCourse = inCourseAll.filter((l) => !l.starts_on && !l.not_due);
  const paidUp = inCourse.filter((l) => !owesNow(acc.get(l.id)!)).length;
  const list = inCourse
    .filter((l) => { const a = acc.get(l.id)!; return only === "all" ? owesNow(a) : only === "overdue" ? Number(a.overdue_balance) > 0 : Number(a.overdue_balance) <= 0 && thisMonthDue(a); })
    .filter((l) => !find.trim() || `${l.first_names} ${l.surname} ${l.student_number}`.toLowerCase().includes(find.trim().toLowerCase()));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const first = (learners.data ?? []).find((l) => picked.has(l.id));
  const lateCount = [...picked].filter((id) => Number(acc.get(id)?.overdue_balance ?? 0) > 0).length;

  async function send() {
    setMsg(null);
    if (!picked.size) return setMsg({ ok: false, text: "Tick at least one learner." });
    if (!message.trim()) return setMsg({ ok: false, text: "Type the message." });
    if (!confirm(`Send to ${picked.size} learner${picked.size === 1 ? "" : "s"}${sms || whatsapp ? ` (email${sms ? ", SMS" : ""}${whatsapp ? ", WhatsApp" : ""})` : ""}?\n\n${lateCount} with outstanding fees get their school fees statement (every late month and late fee); the others get a reminder of their next payment.`)) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "payment-reminder-send", student_ids: [...picked], message, sms, whatsapp } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
        let m = text || error.message;
        try { const j = JSON.parse(text) as { error?: string }; m = j.error ?? m; } catch { /* plain text */ }
        throw new Error(/unknown|not found|run/i.test(m) && !/learner|message/i.test(m) ? "The email function must be updated first (version 108 – see the steps I sent)." : m);
      }
      const d = (data ?? {}) as { message?: string; failed?: number; details?: string[]; error?: string };
      if (d.error) throw new Error(d.error);
      if (!d.message) throw new Error("The email function must be updated first (version 108 – see the steps I sent).");
      setMsg({ ok: !d.failed, text: `${d.message}${d.details?.length ? " " + d.details.join(" · ") : ""}` });
      setPicked(new Set());
      queryClient.invalidateQueries({ queryKey: ["payment-reminder-log"] });
      if (!d.failed) setTimeout(onSent, 2500);
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
    } finally { setBusy(false); }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="1. Choose the learners" description="Only learners who have not paid this month, or have late fees, are listed. Amounts come from each learner's own account." />
        <div className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Course"><Select value={course} onChange={(e) => { setCourse(e.target.value); setPicked(new Set()); }}>
              <option value="">All students (all courses)</option>
              {(quals.data ?? []).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
            </Select></Field>
            <Field label="Show"><Select value={only} onChange={(e) => { setOnly(e.target.value as typeof only); setPicked(new Set()); }}>
              <option value="all">Everyone who has not paid this month</option><option value="overdue">Only with outstanding (late) fees</option><option value="normal">Only this month's fee (nothing late)</option>
            </Select></Field>
            <Field label="Search"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or number" /></Field>
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <button className="font-semibold text-brand-700 underline" onClick={() => setPicked(new Set(list.map((l) => l.id)))}>Tick all {list.length}</button>
            {picked.size > 0 && <button className="text-slate-600 underline" onClick={() => setPicked(new Set())}>Untick all</button>}
            <span className="text-slate-600"><strong>{picked.size}</strong> ticked{lateCount ? ` · ${lateCount} with outstanding fees` : ""}</span>
          </div>
          {paidUp > 0 && <p className="text-xs text-brand-700">{paidUp} learner{paidUp === 1 ? " has" : "s have"} already paid for this month – they are not listed and get no reminder.</p>}
          {notStarted.length > 0 && <p className="text-xs text-slate-500">{notStarted.length} learner{notStarted.length === 1 ? " is" : "s are"} not due yet (e.g. registered for 2027) – no school fees are due yet, so they are not listed and get no reminder. See the tab “Not due yet”.</p>}
          {learners.isLoading || accounts.isLoading ? <Spinner /> : accounts.error ? <Alert>{friendlyError(accounts.error)}</Alert> : !list.length ? (
            <p className="text-sm text-slate-500">No learners in this list.</p>
          ) : (
            <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {list.map((l) => {
                const a = acc.get(l.id)!;
                const late = Number(a.overdue_balance) > 0;
                return (
                  <li key={l.id}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={picked.has(l.id)} onChange={() => toggle(l.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800">{l.first_names} {l.surname}</span> <span className="text-xs text-slate-500">{l.student_number}</span>
                        <span className="block text-xs text-slate-500">{l.email ?? <span className="text-red-600">no email address</span>}</span>
                      </span>
                      <span className="text-right text-xs">
                        {late ? <>
                          <span className="block font-semibold text-red-700">Outstanding {formatRand(a.overdue_balance)}</span>
                          {(Number(a.months_overdue) > 0 || Number(a.penalties) > 0) && <span className="block text-red-600">{Number(a.months_overdue) > 0 ? `${a.months_overdue} month${a.months_overdue === 1 ? "" : "s"} late` : ""}{Number(a.months_overdue) > 0 && Number(a.penalties) > 0 ? " · " : ""}{Number(a.penalties) > 0 ? `late fees ${formatRand(a.penalties)}` : ""}</span>}
                        </> : <>
                          <span className="block font-semibold text-slate-800">This month {formatRand(a.next_due_amount ?? 0)}</span>
                          {a.next_due_date && <span className="block text-slate-500">pay by {formatDate(a.next_due_date)}</span>}
                        </>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader title="2. Your message" description="Type only your message. Everything else is added for each learner automatically." />
        <div className="space-y-3 p-4">
          {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
          <Field label="Message" required hint="The email starts with “Dear [first name],”."><Textarea rows={6} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <div className="rounded-lg bg-brand-50 p-3 text-xs text-slate-700">
            <div className="mb-1 font-semibold text-brand-900">Added to every email automatically:</div>
            <ul className="list-inside list-disc space-y-0.5">
              <li><strong>Outstanding fees:</strong> a <strong>school fees statement</strong> – every late month, its school fee, late fee, what was paid and what is still owing, plus this month, the outstanding total and the total to pay now.</li>
              <li><strong>Only this month's fee:</strong> a reminder of this month's payment and the dates to pay.</li>
              <li>The bank details and their payment reference (name and surname).</li>
              <li>“Already paid? Send your proof of payment” – added only if your message does not already ask for it. They can reply to the email with the proof (it arrives in Email) or hand it in at the office.</li>
            </ul>
          </div>
          <div className="space-y-1.5 rounded-lg border border-slate-200 p-3 text-sm">
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={sms} onChange={(e) => setSms(e.target.checked)} /> <span>Also send by <strong>SMS</strong> – your message, the outstanding months with their late fees, the total to pay now and the reference.</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} /> <span>Also send by <strong>WhatsApp</strong> – the approved payment-reminder message with the outstanding months, late fees, total to pay now and reference (WhatsApp does not allow your own typed text).</span></label>
            <p className="text-xs text-slate-500">SMS and WhatsApp only go out once they are switched on in Communication (Payment reminders). Learners without an email address still get the SMS / WhatsApp.</p>
          </div>
          {first && <StatementPreview learner={first} message={message} />}
          <Button variant="gold" loading={busy} onClick={send} disabled={!picked.size}><Send className="h-4 w-4" /> Send to {picked.size} learner{picked.size === 1 ? "" : "s"}</Button>
        </div>
      </Card>
    </div>
  );
}

/** What the first ticked learner will receive: the message and their own statement (from their account). */
function StatementPreview({ learner, message }: { learner: Learner; message: string }) {
  const schedule = useFeeSchedule(learner.id, true);
  const rows = schedule.data ?? [];
  const late = rows.filter((r) => r.status === "overdue" && Number(r.balance) > 0);
  const next = rows.find((r) => (r.status === "open" || r.status === "upcoming") && Number(r.balance) > 0);
  const overdue = late.reduce((n, r) => n + Number(r.balance), 0);
  const total = overdue + Number(next?.balance ?? 0);
  const month = (iso: string) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-ZA", { month: "long", year: "numeric" });
  const Row = ({ r, now }: { r: FeeScheduleRow; now: boolean }) => (
    <tr className="border-t border-slate-200">
      <td className="py-1 pr-2">Month {r.instalment} – {month(r.window_opens)}<div className={now ? "text-slate-500" : "text-red-700"}>{now ? "Pay by" : "Was due"} {formatDate(r.due_date)}</div></td>
      <td className="py-1 pr-2 text-right">{formatRand(r.amount)}</td>
      <td className="py-1 pr-2 text-right text-red-700">{Number(r.penalty) > 0 ? formatRand(r.penalty) : "–"}</td>
      <td className="py-1 pr-2 text-right">{Number(r.paid) > 0 ? formatRand(r.paid) : "–"}</td>
      <td className="py-1 text-right font-semibold">{formatRand(r.balance)}</td>
    </tr>
  );
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="text-xs font-semibold uppercase text-slate-500">Preview – what {learner.first_names} will receive</div>
      <div className="mt-1 font-semibold">{overdue > 0 ? `School fees statement – ${formatRand(overdue)} outstanding, ${formatRand(total)} to pay now` : next ? `Payment reminder – ${formatRand(total)} school fees due by ${formatDate(next.due_date)}` : "School fees reminder"}</div>
      <div className="mt-1 whitespace-pre-wrap">Dear {learner.first_names},{"\n\n"}{message}</div>
      {schedule.isLoading ? <Spinner /> : late.length ? (
        <div className="mt-2 overflow-x-auto">
          <div className="font-semibold text-brand-900">School fees statement</div>
          <table className="w-full text-[11px]">
            <thead><tr className="text-left align-bottom text-slate-500"><th>Month</th><th className="text-right">Fee</th><th className="text-right">Late fee</th><th className="text-right">Paid</th><th className="text-right">Owing</th></tr></thead>
            <tbody>
              {late.map((r) => <Row key={r.instalment} r={r} now={false} />)}
              {next && <Row r={next} now />}
              <tr className="border-t border-slate-300 font-semibold"><td colSpan={4} className="py-1">Outstanding (late months, incl. late fees)</td><td className="py-1 text-right text-red-700">{formatRand(overdue)}</td></tr>
              <tr className="font-semibold"><td colSpan={4} className="py-1">Total to pay now</td><td className="py-1 text-right">{formatRand(total)}</td></tr>
            </tbody>
          </table>
        </div>
      ) : next ? (
        <p className="mt-2 text-xs">Next payment: <strong>{formatRand(next.balance)}</strong> · pay {formatDate(next.window_opens)} – {formatDate(next.due_date)}</p>
      ) : null}
      <p className="mt-2 text-xs text-slate-500">+ bank details, reference and “Already paid? Send your proof of payment”.</p>
    </div>
  );
}

// ------------------------------------------------------------------ who already paid
function PaidThisMonth() {
  const learners = useLearners();
  const quals = useQualifications();
  const accounts = useAccounts();
  const [course, setCourse] = useState("");
  const [find, setFind] = useState("");
  const acc = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.student_id, a])), [accounts.data]);
  const qName = useMemo(() => new Map((quals.data ?? []).map((q) => [q.id, q.title])), [quals.data]);
  const inCourseAll = (learners.data ?? []).filter((l) => (l.status === "active" || l.status === "pending") && acc.has(l.id))
    .filter((l) => !course || l.qualification_id === course);
  const notStarted = inCourseAll.filter((l) => l.starts_on || l.not_due);
  const inCourse = inCourseAll.filter((l) => !l.starts_on && !l.not_due);
  const paid = inCourse.filter((l) => !owesNow(acc.get(l.id)!))
    .filter((l) => !find.trim() || `${l.first_names} ${l.surname} ${l.student_number}`.toLowerCase().includes(find.trim().toLowerCase()));
  const notPaid = inCourse.filter((l) => owesNow(acc.get(l.id)!)).length;

  function csv() {
    const rows = [["Name", "Surname", "Student number", "Course", "Total paid", "Still to pay (later months)", "Next payment", "Next due date"],
      ...paid.map((l) => { const a = acc.get(l.id)!; return [l.first_names, l.surname, l.student_number, qName.get(l.qualification_id ?? "") ?? "", Number(a.total_paid).toFixed(2), Number(a.outstanding).toFixed(2), Number(a.next_due_amount ?? 0).toFixed(2), a.next_due_date ?? ""]; })];
    const blob = new Blob([rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `paid-this-month-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <Field label="Course"><Select value={course} onChange={(e) => setCourse(e.target.value)}>
            <option value="">All students (all courses)</option>
            {(quals.data ?? []).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
          </Select></Field>
          <Field label="Search"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or student number" /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-100 px-4 py-2 text-sm">
          <span className="text-brand-700"><strong>{inCourse.length - notPaid}</strong> paid for this month</span>
          <span className="text-red-700"><strong>{notPaid}</strong> not paid yet / late</span>
          {notStarted.length > 0 && <span className="text-slate-500"><strong>{notStarted.length}</strong> not started yet – no school fees due</span>}
          {paid.length > 0 && <button className="ml-auto text-xs font-semibold text-brand-700 underline" onClick={csv}>Download list (Excel)</button>}
        </div>
      </Card>
      {learners.isLoading || accounts.isLoading ? <Spinner /> : accounts.error ? <Alert>{friendlyError(accounts.error)}</Alert> : !paid.length ? (
        <EmptyState icon={<BellRing className="h-6 w-6" />} title="Nobody in this list has paid for this month yet" description="Payments show here once they are captured on the learner's file." />
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {paid.map((l) => {
            const a = acc.get(l.id)!;
            return (
              <li key={l.id} className="flex flex-wrap items-start gap-3 px-4 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <Link to={`/students/${l.id}`} className="font-medium text-brand-800 hover:underline">{l.first_names} {l.surname}</Link> <span className="text-xs text-slate-500">{l.student_number}</span>
                  <div className="text-xs text-slate-500">{qName.get(l.qualification_id ?? "") ?? ""}</div>
                </div>
                <div className="text-right text-xs">
                  <Badge tone="green">{Number(a.outstanding) <= 0 ? "Fully paid" : "Paid for this month"}</Badge>
                  <div className="mt-0.5 text-slate-500">Paid so far {formatRand(a.total_paid)}</div>
                  {Number(a.outstanding) > 0 && a.next_due_date && <div className="text-slate-500">Next: {formatRand(a.next_due_amount ?? 0)} by {formatDate(a.next_due_date)}</div>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-slate-500">Learners listed here get no payment reminder this month. Only payments captured on the learner's file count.</p>
    </div>
  );
}

// ------------------------------------------------------------------ automatic wording
const STANDARD = {
  open: { subject: "Payment due: {amount} by {due}", text: "Your monthly payment is now due." },
  last: { subject: "Last day to pay – {amount} due today", text: "Today is the last day to pay." },
};

function Wording() {
  const settings = useInstitutionSettings();
  const queryClient = useQueryClient();
  const saved = ((settings.data as { payment_reminder_wording?: Record<string, { subject?: string; text?: string }> } | undefined)?.payment_reminder_wording) ?? {};
  const has = settings.data ? "payment_reminder_wording" in (settings.data as object) : true;
  const [w, setW] = useState<{ open: { subject: string; text: string }; last: { subject: string; text: string } }>({ open: { subject: "", text: "" }, last: { subject: "", text: "" } });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setW({ open: { subject: saved.open?.subject ?? "", text: saved.open?.text ?? "" }, last: { subject: saved.last?.subject ?? "", text: saved.last?.text ?? "" } });
  }, [settings.data]);

  async function save() {
    setMsg(null); setBusy(true);
    const clean = Object.fromEntries(Object.entries(w).map(([k, v]) => [k, { subject: v.subject.trim() || undefined, text: v.text.trim() || undefined }]));
    const { error } = await supabase.from("institution_settings").update({ payment_reminder_wording: clean } as never).eq("id", true);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: /payment_reminder_wording/.test(error.message) ? "Run database update 129 in Supabase first." : friendlyError(error) });
    setMsg({ ok: true, text: "Saved. The next automatic reminders use this wording (after the email function is updated to version 108)." });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
  }

  if (settings.isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      {!has && <Alert tone="gold">Run database update 129 in Supabase first, then refresh this page.</Alert>}
      <Alert tone="gold">Type only your message. Leave a box empty to keep the standard wording (shown in grey). Each learner's amounts are added below your message automatically: learners with outstanding fees get their school fees statement (every late month and late fee), the others the next payment – plus the bank details and “Already paid? Send your proof of payment”.</Alert>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      {(["open", "last"] as const).map((k) => (
        <Card key={k}>
          <CardHeader title={k === "open" ? "The day the payment window opens" : "The last day to pay (due date)"} />
          <div className="space-y-3 p-4">
            <Field label="Message (after “Dear [first name],”)"><Textarea rows={5} value={w[k].text} placeholder={STANDARD[k].text} onChange={(e) => setW((x) => ({ ...x, [k]: { ...x[k], text: e.target.value } }))} /></Field>
          </div>
        </Card>
      ))}
      <Button variant="gold" loading={busy} onClick={save}><Save className="h-4 w-4" /> Save wording</Button>
    </div>
  );
}

/** Learners whose school fees are not due yet (e.g. registered for 2027): they get no payment reminders until you confirm. */
function NotDueYet() {
  const learners = useLearners();
  const qc = useQueryClient();
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const current = (learners.data ?? []).filter((l) => l.status === "active" || l.status === "pending");
  const onHold = current.filter((l) => l.not_due);
  const laterStart = current.filter((l) => !l.not_due && l.starts_on);
  const matches = find.trim().length < 2 ? [] : current.filter((l) => !l.not_due && `${l.first_names} ${l.surname} ${l.student_number}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8);
  async function set(ids: string[], notDue: boolean) {
    if (!ids.length) return;
    if (!notDue && !window.confirm(ids.length === 1 ? "Confirm that this learner's school fees are now due? They will get payment reminders from now on." : `Confirm that the school fees of all ${ids.length} learners are now due? They will get payment reminders from now on.`)) return;
    setBusy(notDue ? "hold" : "due"); setMsg(null);
    const { error } = await supabase.from("students").update({ fees_not_due: notDue } as never).in("id", ids);
    setBusy("");
    if (error) return setMsg({ ok: false, text: friendlyError(error) + (/fees_not_due/.test(error.message) ? " – run update 139 first." : "") });
    setMsg({ ok: true, text: notDue ? "On hold – no payment reminders until you confirm." : `Confirmed – ${ids.length === 1 ? "this learner gets" : `these ${ids.length} learners get`} payment reminders from now on.` });
    setFind("");
    void qc.invalidateQueries({ queryKey: ["reminder-learners"] });
  }
  if (learners.isLoading) return <Spinner />;
  return (
    <Card>
      <CardHeader title={`Not due yet · ${onHold.length} learner${onHold.length === 1 ? "" : "s"}`} description="Learners whose school fees are not due yet, e.g. registered for 2027. They get no payment reminders (email, SMS or WhatsApp) – automatic or sent by the office – until you press “Fees are now due”." />
      <div className="space-y-4 px-5 pb-5">
        {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
        {onHold.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Learner</th><th className="px-3 py-2">Student number</th><th className="px-3 py-2" /></tr></thead>
              <tbody>
                {onHold.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">{l.first_names} {l.surname}</td>
                    <td className="px-3 py-2 text-slate-500">{l.student_number}</td>
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void set([l.id], false)}>Fees are now due</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No learners on hold" description="Every learner with school fees can get payment reminders." />}
        {onHold.length > 1 && <Button variant="outline" disabled={Boolean(busy)} onClick={() => void set(onHold.map((l) => l.id), false)}>Fees are now due for all {onHold.length}</Button>}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="mb-2 text-sm font-semibold">Put another learner on hold (not due yet)</div>
          <Input placeholder="Search name or student number…" value={find} onChange={(e) => setFind(e.target.value)} />
          {matches.map((l) => (
            <div key={l.id} className="mt-2 flex items-center justify-between gap-2 text-sm">
              <span>{l.first_names} {l.surname} <span className="text-slate-500">· {l.student_number}</span></span>
              <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void set([l.id], true)}>Not due yet</Button>
            </div>
          ))}
        </div>
        {laterStart.length > 0 && <p className="text-xs text-slate-500">Also no reminders: {laterStart.length} learner{laterStart.length === 1 ? " whose" : "s whose"} class or first school fees month is still to come.</p>}
      </div>
    </Card>
  );
}
