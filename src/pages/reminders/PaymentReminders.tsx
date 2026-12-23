import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, ChevronDown, ChevronRight, Mail, MessageSquare, Save, Send } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { EmailDelivery, ViewSentEmail, type EmailDeliveryInfo } from "@/components/EmailDelivery";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useStaffNames } from "@/hooks/useStaffNames";
import { EMAIL_FUNCTION, supabase } from "@/lib/supabase";
import { formatDateTime, formatRand, friendlyError } from "@/lib/utils";

const TYPES = ["payment-reminder", "payment-reminder-manual", "sms:payment-reminder"];
const WORDS = ["{name}", "{amount}", "{month_fee}", "{overdue}", "{opens}", "{due}", "{reference}", "{late_fee}", "{student_number}"];
const WORD_HELP: Record<string, string> = {
  "{name}": "first name", "{amount}": "amount to pay now", "{month_fee}": "this month's fee", "{overdue}": "outstanding from earlier months",
  "{opens}": "payment window opens", "{due}": "due date", "{reference}": "payment reference", "{late_fee}": "late fee %", "{student_number}": "student number",
};

type Log = EmailDeliveryInfo & { id: string; student_id: string | null; email_type: string; to_email: string; subject: string; error: string | null; created_at: string; sent_by?: string | null };
interface Learner { id: string; first_names: string; surname: string; student_number: string; email: string | null; phone: string | null; status: string }

function useLearners() {
  return useQuery({
    queryKey: ["reminder-learners"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number, email, phone, status").order("first_names");
      if (error) throw error;
      return (data ?? []) as Learner[];
    },
  });
}

/** Payment reminders: the history per learner (delivered / opened, with the wording), send our own, change the automatic wording. */
export default function PaymentReminders() {
  const [tab, setTab] = useState<"history" | "send" | "wording">("history");
  return (
    <div>
      <PageHeader title="Payment reminders" description="Every payment reminder sent to each learner – automatic or by the office – whether it was delivered and opened, and the exact wording. Send your own reminder, or change the wording of the automatic ones." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {([["history", "History per learner"], ["send", "Send a reminder"], ["wording", "Wording of automatic reminders"]] as const).map(([v, label]) => (
          <button key={v} onClick={() => setTab(v)} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${tab === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{label}</button>
        ))}
      </div>
      {tab === "history" && <History />}
      {tab === "send" && <SendReminder onSent={() => setTab("history")} />}
      {tab === "wording" && <Wording />}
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
        const emails = g.list.filter((l) => !l.email_type.startsWith("sms:"));
        if (show === "opened") return emails.some((l) => l.delivery_status === "opened" || l.delivery_status === "clicked");
        if (show === "received") return emails.some(received);
        if (show === "not") return g.list.some(failed) || (emails.length > 0 && !emails.some(received));
        return true;
      });
  }, [logs.data, byId, find, show]);
  const all = logs.data ?? [];
  const emails = all.filter((l) => !l.email_type.startsWith("sms:"));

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
            <span><strong>{all.length - emails.length}</strong> SMS</span>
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
            const em = list.filter((l) => !l.email_type.startsWith("sms:"));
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
                          {l.email_type.startsWith("sms:") ? <Badge><MessageSquare className="mr-1 inline h-3 w-3" />SMS</Badge> : <Badge><Mail className="mr-1 inline h-3 w-3" />Email</Badge>}
                          <Badge tone={l.email_type === "payment-reminder-manual" ? "gold" : "slate"}>
                            {l.email_type === "payment-reminder-manual" ? `Sent by the office${l.sent_by ? ` – ${staff(l.sent_by)}` : ""}` : "Automatic"}
                          </Badge>
                          {!l.success ? <Badge tone="red">Not sent</Badge> : l.email_type.startsWith("sms:") ? <Badge tone="blue">Sent</Badge> : l.delivery_status ? <EmailDelivery e={l} /> : <Badge tone="blue">Sent</Badge>}
                          <ViewSentEmail e={l} />
                        </div>
                        <div className="text-slate-700">{l.email_type.startsWith("sms:") ? <><span className="text-xs text-slate-500">To {l.to_email}: </span>{l.subject}…</> : <><span className="text-xs text-slate-500">To {l.to_email} · </span>{l.subject}</>}</div>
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
const DEFAULT_SUBJECT = "Payment reminder: {amount} to pay";
const DEFAULT_MESSAGE = "This is a friendly reminder that {amount} is due on your school fees account.\n\nPlease pay by {due} using your name and surname as reference. Thank you.";

function SendReminder({ onSent }: { onSent: () => void }) {
  const learners = useLearners();
  const queryClient = useQueryClient();
  const accounts = useQuery({
    queryKey: ["fee_accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_accounts");
      if (error) throw error;
      return (data ?? []) as { student_id: string; outstanding: number; overdue_balance: number }[];
    },
  });
  const [find, setFind] = useState("");
  const [only, setOnly] = useState<"overdue" | "owing" | "all">("overdue");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState(DEFAULT_SUBJECT);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [sms, setSms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const acc = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.student_id, a])), [accounts.data]);
  const list = (learners.data ?? []).filter((l) => (l.status === "active" || l.status === "pending") && acc.has(l.id))
    .filter((l) => only === "all" || (only === "overdue" ? Number(acc.get(l.id)!.overdue_balance) > 0 : Number(acc.get(l.id)!.outstanding) > 0))
    .filter((l) => !find.trim() || `${l.first_names} ${l.surname} ${l.student_number}`.toLowerCase().includes(find.trim().toLowerCase()));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const first = (learners.data ?? []).find((l) => picked.has(l.id));
  const preview = (t: string) => first ? t.replace(/\{name\}/g, first.first_names.split(" ")[0]).replace(/\{student_number\}/g, first.student_number).replace(/\{reference\}/g, `${first.first_names} ${first.surname}`) : t;

  async function send() {
    setMsg(null);
    if (!picked.size) return setMsg({ ok: false, text: "Tick at least one learner." });
    if (!subject.trim() || !message.trim()) return setMsg({ ok: false, text: "Type a subject and a message." });
    if (!confirm(`Send this payment reminder to ${picked.size} learner${picked.size === 1 ? "" : "s"}${sms ? " (email and SMS)" : ""}?`)) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "payment-reminder-send", student_ids: [...picked], subject, message, sms } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
        let m = text || error.message;
        try { const j = JSON.parse(text) as { error?: string }; m = j.error ?? m; } catch { /* plain text */ }
        throw new Error(/unknown|not found|run/i.test(m) && !/learner/i.test(m) ? "The email function must be updated first (version 107 – see the steps I sent)." : m);
      }
      const d = (data ?? {}) as { message?: string; sent?: number | string; failed?: number; details?: string[]; error?: string };
      if (d.error) throw new Error(d.error);
      if (!d.message) throw new Error("The email function must be updated first (version 107 – see the steps I sent).");
      setMsg({ ok: !d.failed, text: `${d.message}${d.details?.length ? " " + d.details.join(" · ") : ""}` });
      setPicked(new Set());
      queryClient.invalidateQueries({ queryKey: ["payment-reminder-log"] });
      if (!d.failed) setTimeout(onSent, 2000);
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
    } finally { setBusy(false); }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="1. Choose the learners" description="Only learners with a payment plan are listed." />
        <div className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Show"><Select value={only} onChange={(e) => setOnly(e.target.value as typeof only)}>
              <option value="overdue">Late (outstanding)</option><option value="owing">Still owing (incl. later months)</option><option value="all">Everyone with a payment plan</option>
            </Select></Field>
            <Field label="Search"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or student number" /></Field>
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <button className="font-semibold text-brand-700 underline" onClick={() => setPicked(new Set(list.map((l) => l.id)))}>Tick all {list.length}</button>
            {picked.size > 0 && <button className="text-slate-600 underline" onClick={() => setPicked(new Set())}>Untick all</button>}
            <span className="text-slate-600"><strong>{picked.size}</strong> ticked</span>
          </div>
          {learners.isLoading || accounts.isLoading ? <Spinner /> : accounts.error ? <Alert>{friendlyError(accounts.error)}</Alert> : !list.length ? (
            <p className="text-sm text-slate-500">No learners in this list.</p>
          ) : (
            <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {list.map((l) => {
                const a = acc.get(l.id)!;
                return (
                  <li key={l.id}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={picked.has(l.id)} onChange={() => toggle(l.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800">{l.first_names} {l.surname}</span> <span className="text-xs text-slate-500">{l.student_number}</span>
                        <span className="block text-xs text-slate-500">{l.email ?? <span className="text-red-600">no email address</span>}</span>
                      </span>
                      <span className="text-right text-xs">
                        {Number(a.overdue_balance) > 0 && <span className="block font-semibold text-red-700">Late {formatRand(a.overdue_balance)}</span>}
                        <span className="block text-slate-500">Owing {formatRand(a.outstanding)}</span>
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
        <CardHeader title="2. Your wording" description="Each learner's own amounts and dates are filled in. The email also shows their fees table, the bank details and their reference." />
        <div className="space-y-3 p-4">
          {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
          <Field label="Subject" required><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Message" required hint="The email starts with “Dear [first name],” – no need to type it."><Textarea rows={7} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <WordChips onPick={(w) => setMessage((m) => `${m}${m.endsWith(" ") || !m ? "" : " "}${w}`)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-700" checked={sms} onChange={(e) => setSms(e.target.checked)} /> Also send the message as an SMS (if SMS is switched on)</label>
          {first && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <div className="text-xs font-semibold uppercase text-slate-500">Preview for {first.first_names} (amounts are filled in when sending)</div>
              <div className="mt-1 font-semibold">{preview(subject)}</div>
              <div className="mt-1 whitespace-pre-wrap">Dear {first.first_names},{"\n\n"}{preview(message)}</div>
            </div>
          )}
          <Button variant="gold" loading={busy} onClick={send} disabled={!picked.size}><Send className="h-4 w-4" /> Send to {picked.size} learner{picked.size === 1 ? "" : "s"}</Button>
        </div>
      </Card>
    </div>
  );
}

function WordChips({ onPick }: { onPick: (w: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 text-xs">
      <span className="text-slate-500">Tap to add:</span>
      {WORDS.map((w) => (
        <button key={w} type="button" title={WORD_HELP[w]} onClick={() => onPick(w)} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono text-slate-700 hover:bg-brand-50">
          {w} <span className="font-sans text-slate-400">{WORD_HELP[w]}</span>
        </button>
      ))}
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
    setMsg({ ok: true, text: "Saved. The next automatic reminders use this wording (after the email function is updated to version 107)." });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
  }

  if (settings.isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      {!has && <Alert tone="gold">Run database update 129 in Supabase first, then refresh this page.</Alert>}
      <Alert tone="gold">Leave a box empty to keep the standard wording (shown in grey). The amounts table, bank details, reference and late-fee note are always added below your text.</Alert>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      {(["open", "last"] as const).map((k) => (
        <Card key={k}>
          <CardHeader title={k === "open" ? "The day the payment window opens" : "The last day to pay (due date)"} />
          <div className="space-y-3 p-4">
            <Field label="Subject"><Input value={w[k].subject} placeholder={STANDARD[k].subject} onChange={(e) => setW((x) => ({ ...x, [k]: { ...x[k], subject: e.target.value } }))} /></Field>
            <Field label="Message (after “Dear [first name],”)"><Textarea rows={5} value={w[k].text} placeholder={STANDARD[k].text} onChange={(e) => setW((x) => ({ ...x, [k]: { ...x[k], text: e.target.value } }))} /></Field>
            <WordChips onPick={(word) => setW((x) => ({ ...x, [k]: { ...x[k], text: `${x[k].text}${x[k].text && !x[k].text.endsWith(" ") ? " " : ""}${word}` } }))} />
          </div>
        </Card>
      ))}
      <Button variant="gold" loading={busy} onClick={save}><Save className="h-4 w-4" /> Save wording</Button>
    </div>
  );
}
