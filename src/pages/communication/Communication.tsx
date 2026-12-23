import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Send } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useGroups, useInstitutionSettings } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { EMAIL_FUNCTION, supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import type { InstitutionSettings } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";

type Tab = "send" | "sent" | "auto" | "whatsapp";
const TABS: [Tab, string][] = [["send", "Send an SMS"], ["sent", "Sent SMS"], ["auto", "Automatic SMS"], ["whatsapp", "WhatsApp"]];

type SmsStatus = { configured: boolean; sender: string | null; credits: number | null; missing: string | null };
type SmsSettings = InstitutionSettings & {
  sms_application_updates?: boolean; sms_document_reminders?: boolean; sms_payment_reminders?: boolean; sms_signature?: string | null; sms_learner_reminders?: boolean; whatsapp_learner_reminders?: boolean; whatsapp_payment_reminders?: boolean;
  whatsapp_application_updates?: boolean; whatsapp_document_reminders?: boolean;
};
type Kind = "student_ids" | "application_ids" | "staff_ids";
type Person = { id: string; kind: Kind; name: string; first: string; phone: string | null; ok: boolean; extra?: string };
type Audience = "class" | "learners" | "applicants" | "staff" | "pick";

const MAX_MESSAGE = 480;
const APPLICANT_STATUSES: [string, string][] = [["submitted", "New applications"], ["under_review", "Under review"], ["provisionally_accepted", "Provisionally accepted"], ["approved", "Approved (not yet enrolled)"]];

/** South African cellphone numbers: 082 123 4567 -> 27821234567 (the same rule the SMS function uses). */
export function smsNumber(raw: string | null | undefined) {
  let n = String(raw ?? "").replace(/\D/g, "");
  if (n.startsWith("0") && n.length === 10) n = "27" + n.slice(1);
  return n.length >= 11 && n.length <= 15 ? n : null;
}

// Plain letters fit 160 in one SMS; emojis and some special letters only fit 70.
const GSM = /^[A-Za-z0-9 \n\r@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;
export function smsParts(text: string) {
  const plain = GSM.test(text);
  const len = text.length;
  const [one, many] = plain ? [160, 153] : [70, 67];
  return { len, plain, parts: len <= one ? 1 : Math.ceil(len / many) };
}

async function callSms<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
    let msg = error.message;
    try { msg = (JSON.parse(text) as { error?: string }).error || msg; } catch { if (text) msg = text; }
    throw new Error(msg);
  }
  const d = data as T & { error?: string; skipped?: string };
  if (d?.error) throw new Error(d.error);
  if (d?.skipped) throw new Error(d.skipped);
  return d;
}

function useSmsStatus() {
  return useQuery({
    queryKey: ["sms_status"],
    queryFn: () => callSms<SmsStatus>({ run: "sms-status" }),
    retry: false,
    staleTime: 60_000,
  });
}

export default function Communication() {
  const [params, setParams] = useSearchParams();
  // Automatic SMS settings are System Settings: Management only.
  const isManagement = useAuth().hasRole("super_admin");
  const tabs = TABS.filter(([t]) => (t !== "auto" && t !== "whatsapp") || isManagement);
  const tab = (tabs.find(([t]) => t === params.get("tab"))?.[0] ?? "send") as Tab;
  const status = useSmsStatus();

  return (
    <div className="space-y-6">
      <PageHeader title="Communication" description="Send SMS to learners, applicants and staff, and choose which automatic SMS go out." />
      {tab !== "whatsapp" && <SmsStatusBanner q={status} />}
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {tabs.map(([t, label]) => (
          <button key={t} onClick={() => setParams({ tab: t })} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>{label}</button>
        ))}
      </div>
      {tab === "send" ? <SendSms ready={!!status.data?.configured} />
        : tab === "sent" ? <SentSms />
        : tab === "whatsapp" ? <WhatsAppSettings />
        : <AutomaticSms />}
    </div>
  );
}

// ---------------------------------------------------------------------
function SmsStatusBanner({ q }: { q: ReturnType<typeof useSmsStatus> }) {
  if (q.isLoading) return <Spinner label="Checking SMS…" />;
  if (q.error) {
    return (
      <Alert tone="gold">
        Could not check SMS: {(q.error as Error).message}. If this keeps showing, deploy the latest <strong>{EMAIL_FUNCTION}</strong> function in Supabase (see “How to switch SMS on” under Automatic SMS).
      </Alert>
    );
  }
  const s = q.data!;
  if (!s.configured) {
    return (
      <Alert tone="gold">
        <strong>SMS is not switched on yet.</strong> You can prepare messages, but nothing is sent until SMS is switched on.
        See <strong>Automatic SMS → How to switch SMS on</strong> below.
      </Alert>
    );
  }
  const low = s.credits !== null && s.credits < 50;
  return (
    <Alert tone={low ? "gold" : "green"}>
      SMS is <strong>switched on</strong> (sender name “{s.sender}”).
      {s.credits !== null && <> SMS credits left in Brevo: <strong>{s.credits.toLocaleString("en-ZA")}</strong>.</>}
      {low && <> Buy more SMS credits in Brevo soon – SMS stop when the credits run out.</>}
    </Alert>
  );
}

// ---------------------------------------------------------------------
// Send an SMS
// ---------------------------------------------------------------------
function usePeople(audience: Audience, groupId: string, appStatus: string) {
  return useQuery({
    queryKey: ["sms_people", audience, groupId, appStatus],
    enabled: audience !== "class" || !!groupId,
    queryFn: async (): Promise<Person[]> => {
      const map = (rows: Record<string, any>[], kind: Kind, extra?: (r: Record<string, any>) => string | undefined) =>
        rows.map((r) => {
          const phone = smsNumber(r.phone) ? r.phone : smsNumber(r.alternative_phone) ? r.alternative_phone : r.phone;
          return {
            id: r.id as string, kind, name: `${r.first_names ?? ""} ${r.surname ?? ""}`.trim(),
            first: String(r.first_names ?? "").trim().split(/\s+/)[0] ?? "", phone: phone ?? null, ok: !!smsNumber(phone), extra: extra?.(r),
          };
        });
      if (audience === "staff") {
        const { data, error } = await supabase.from("staff_members").select("id, first_names, surname, phone, is_active").eq("is_active", true).order("surname");
        if (error) throw error;
        return map(data ?? [], "staff_ids");
      }
      if (audience === "applicants") {
        const { data, error } = await supabase.from("applications").select("id, first_names, surname, phone, alternative_phone, reference_number").eq("status", appStatus).order("surname").limit(1000);
        if (error) throw error;
        return map(data ?? [], "application_ids", (r) => r.reference_number);
      }
      if (audience === "class") {
        const data = await fetchClassLearners<{ id: string; first_names: string; surname: string; phone: string | null; alternative_phone: string | null; student_number: string; status: string }>(
          groupId, ["active", "pending"], "id, first_names, surname, phone, alternative_phone, student_number, status");
        return map(data, "student_ids", (r) => r.student_number);
      }
      let q = supabase.from("students").select("id, first_names, surname, phone, alternative_phone, student_number, status").order("surname").limit(2000);
      q = audience === "learners" ? q.eq("status", "active") : q.in("status", ["active", "pending"]);
      const { data, error } = await q;
      if (error) throw error;
      return map(data ?? [], "student_ids", (r) => r.student_number);
    },
  });
}

function SendSms({ ready }: { ready: boolean }) {
  const isManagement = useAuth().hasRole("super_admin");
  const queryClient = useQueryClient();
  const groups = useGroups();
  const settings = useInstitutionSettings();
  const s = settings.data as SmsSettings | null | undefined;
  const [audience, setAudience] = useState<Audience>("class");
  const [groupId, setGroupId] = useState("");
  const [appStatus, setAppStatus] = useState("approved");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const people = usePeople(audience, groupId, appStatus);

  // Everyone with a number is ticked, except when picking people one by one.
  useEffect(() => {
    setPicked(audience === "pick" ? new Set() : new Set((people.data ?? []).filter((p) => p.ok).map((p) => p.id)));
  }, [people.data, audience]);

  const list = people.data ?? [];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? list.filter((p) => `${p.name} ${p.extra ?? ""} ${p.phone ?? ""}`.toLowerCase().includes(q)) : list;
  }, [list, search]);
  const chosen = list.filter((p) => picked.has(p.id) && p.ok);
  const noNumber = list.filter((p) => !p.ok).length;

  const institution = s?.institution_name || "Christ Nursing Solution Academy";
  const signature = (s?.sms_signature ?? "").trim();
  const sample = (first: string) => `${institution}: ${message.trim().replace(/\{name\}/gi, first)}${signature ? `\n${signature}` : ""}`;
  const size = smsParts(sample(chosen[0]?.first || "Thandiwe"));
  // Names differ in length, so count the longest one.
  const parts = chosen.reduce((m, p) => Math.max(m, smsParts(sample(p.first)).parts), size.parts);
  const groupName = groups.data?.find((g) => g.id === groupId)?.name;
  const audienceLabel =
    audience === "class" ? `Class: ${groupName ?? ""}` :
    audience === "learners" ? "All active learners" :
    audience === "applicants" ? `Applicants: ${APPLICANT_STATUSES.find(([v]) => v === appStatus)?.[1]}` :
    audience === "staff" ? "All active staff" : "Chosen learners";

  function toggle(id: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!message.trim()) return setMsg({ tone: "red", text: "Write the message first." });
    if (!chosen.length) return setMsg({ tone: "red", text: "Tick at least one person with a cellphone number." });
    if (chosen.length > 500) return setMsg({ tone: "red", text: "You can send to at most 500 people at a time." });
    const total = chosen.length * parts;
    if (!confirm(`Send this SMS to ${chosen.length} ${chosen.length === 1 ? "person" : "people"}?\n\nIt uses about ${total} SMS credit${total === 1 ? "" : "s"}.`)) return;
    setBusy(true);
    try {
      const ids: Record<Kind, string[]> = { student_ids: [], application_ids: [], staff_ids: [] };
      for (const p of chosen) ids[p.kind].push(p.id);
      const r = await callSms<{ sent_count: number; failed_count: number; first_error: string | null }>({ run: "sms-send", message: message.trim(), audience: audienceLabel, ...ids });
      queryClient.invalidateQueries({ queryKey: ["sms_batches"] });
      queryClient.invalidateQueries({ queryKey: ["sms_status"] });
      if (r.sent_count && !r.failed_count) {
        setMsg({ tone: "green", text: `Sent to ${r.sent_count} ${r.sent_count === 1 ? "person" : "people"}.` });
        setMessage("");
      } else if (r.sent_count) {
        setMsg({ tone: "gold", text: `Sent to ${r.sent_count}; ${r.failed_count} not sent${r.first_error ? ` (${r.first_error})` : ""}. See “Sent SMS” for who did not get it.` });
      } else {
        setMsg({ tone: "red", text: `Nothing was sent${r.first_error ? `: ${r.first_error}` : "."}` });
      }
    } catch (err) {
      setMsg({ tone: "red", text: (err as Error).message });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={send} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader title="1. Who gets the SMS?" description="Choose a group, then untick anyone who should not get it." />
        <div className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Send to">
              <Select value={audience} onChange={(e) => { setAudience(e.target.value as Audience); setSearch(""); }}>
                <option value="class">A class</option>
                <option value="learners">All active learners</option>
                <option value="applicants">Applicants</option>
                {isManagement && <option value="staff">All active staff</option>}
                <option value="pick">Choose learners one by one</option>
              </Select>
            </Field>
            {audience === "class" && (
              <Field label="Class">
                <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                  <option value="">Choose a class…</option>
                  {(groups.data ?? []).filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </Select>
              </Field>
            )}
            {audience === "applicants" && (
              <Field label="Which applicants">
                <Select value={appStatus} onChange={(e) => setAppStatus(e.target.value)}>
                  {APPLICANT_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </Field>
            )}
          </div>

          {audience === "class" && !groupId ? <p className="text-sm text-slate-500">Choose a class to see its learners.</p>
            : people.isLoading ? <Spinner />
            : people.error ? <Alert>{(people.error as Error).message}</Alert>
            : !list.length ? <EmptyState title="Nobody here" description="There is nobody in this group yet." />
            : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <Input className="h-9 max-w-xs" placeholder="Search name or number…" value={search} onChange={(e) => setSearch(e.target.value)} />
                  <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setPicked(new Set([...picked, ...shown.filter((p) => p.ok).map((p) => p.id)]))}>Tick all</button>
                  <button type="button" className="font-medium text-slate-500 hover:underline" onClick={() => setPicked(new Set([...picked].filter((id) => !shown.some((p) => p.id === id))))}>Untick all</button>
                </div>
                <div className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                  {shown.map((p) => (
                    <label key={p.id} className={cn("flex items-center gap-3 px-3 py-2 text-sm", p.ok ? "cursor-pointer hover:bg-brand-50" : "opacity-60")}>
                      <input type="checkbox" disabled={!p.ok} checked={p.ok && picked.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800">{p.name}</span>
                        {p.extra && <span className="ml-2 text-xs text-slate-400">{p.extra}</span>}
                      </span>
                      {p.ok ? <span className="text-slate-500">{p.phone}</span> : <Badge tone="red">No cellphone number</Badge>}
                    </label>
                  ))}
                </div>
                <p className="text-sm text-slate-600">
                  <strong>{chosen.length}</strong> of {list.length} ticked.
                  {noNumber > 0 && <> {noNumber} {noNumber === 1 ? "has" : "have"} no valid cellphone number – fix it on their file.</>}
                </p>
              </div>
            )}
        </div>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader title="2. Write the message" description="Short and clear works best." />
          <div className="space-y-4 p-5">
            <Field label="Message" required hint="Type {name} where you want each person's first name.">
              <Textarea rows={5} maxLength={MAX_MESSAGE} value={message} onChange={(e) => setMessage(e.target.value)}
                placeholder="Hi {name}, reminder: class starts at 08:00 tomorrow. Please bring your workbook." />
            </Field>
            <div className="rounded-lg bg-slate-50 p-3 text-sm">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">What they will see</p>
              <p className="whitespace-pre-wrap text-slate-800">{sample(chosen[0]?.first || "Thandiwe")}</p>
            </div>
            <p className="text-sm text-slate-600">
              {size.len} characters · <strong>{parts} SMS</strong> per person
              {chosen.length > 0 && <> · about <strong>{parts * chosen.length}</strong> SMS credits in total</>}
              {!size.plain && <span className="block text-xs text-gold-700">Emojis or special letters make each SMS hold only 70 characters.</span>}
            </p>
            <p className="text-xs text-slate-500">Your institution name is put at the start automatically, so people know who it is from.{signature ? "" : " You can add a line at the end (e.g. a WhatsApp number) under Automatic SMS."}</p>
          </div>
        </Card>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {!ready && <Alert tone="gold">SMS is not switched on yet, so nothing can be sent.</Alert>}
        <Button type="submit" disabled={busy || !ready || !chosen.length || !message.trim()} className="w-full sm:w-auto">
          <Send className="h-4 w-4" /> {busy ? "Sending…" : `Send SMS to ${chosen.length} ${chosen.length === 1 ? "person" : "people"}`}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Sent SMS
// ---------------------------------------------------------------------
type Batch = { id: string; message: string; audience: string; recipient_count: number; sent_count: number; failed_count: number; created_at: string };
type Recipient = { id: string; name: string; phone: string | null; success: boolean; error: string | null };
type AutoSms = { id: string; email_type: string; to_email: string; subject: string; success: boolean; error: string | null; created_at: string };

const AUTO_LABELS: Record<string, string> = {
  "sms:submitted": "Application received", "sms:under_review": "Application under review", "sms:approved": "Application approved",
  "sms:rejected": "Application not successful", "sms:enrolled": "Enrolled", "sms:reminder": "Document reminder", "sms:payment-reminder": "Payment reminder",
};

function SentSms() {
  const [open, setOpen] = useState<string | null>(null);
  const batches = useQuery({
    queryKey: ["sms_batches"],
    queryFn: async () => {
      const { data, error } = await supabase.from("sms_batches").select("*").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data as Batch[];
    },
  });
  const auto = useQuery({
    queryKey: ["sms_auto_log"],
    queryFn: async () => {
      const { data, error } = await supabase.from("email_log").select("id, email_type, to_email, subject, success, error, created_at").like("email_type", "sms:%").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data as AutoSms[];
    },
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="SMS sent from this page" description="The last 100. Click one to see who got it." />
        {batches.isLoading ? <div className="p-5"><Spinner /></div>
          : batches.error ? <div className="p-5"><Alert>{/sms_batches/.test((batches.error as Error).message) ? "Run migration 029 in Supabase first (see the README)." : (batches.error as Error).message}</Alert></div>
          : !batches.data?.length ? <EmptyState icon={<MessageSquare className="h-6 w-6" />} title="No SMS sent yet" description="SMS you send under “Send an SMS” show here." />
          : (
            <div className="divide-y divide-slate-100">
              {batches.data.map((b) => (
                <div key={b.id} className="p-4">
                  <button type="button" onClick={() => setOpen(open === b.id ? null : b.id)} className="w-full text-left">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-800">{b.audience}</span>
                      <span className="text-slate-400">{formatDate(b.created_at)} {new Date(b.created_at).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}</span>
                      <Badge tone="green">{b.sent_count} sent</Badge>
                      {b.failed_count > 0 && <Badge tone="red">{b.failed_count} not sent</Badge>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{b.message}</p>
                  </button>
                  {open === b.id && <Recipients batchId={b.id} />}
                </div>
              ))}
            </div>
          )}
      </Card>
      <Card>
        <CardHeader title="Automatic SMS" description="Application updates and reminders the system sent by itself – the last 100." />
        {auto.isLoading ? <div className="p-5"><Spinner /></div>
          : auto.error ? <div className="p-5"><Alert>{(auto.error as Error).message}</Alert></div>
          : !auto.data?.length ? <p className="p-5 text-sm text-slate-500">No automatic SMS yet.</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">To</th><th className="px-4 py-2">Message</th><th className="px-4 py-2">Result</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auto.data.map((a) => (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-500">{formatDate(a.created_at)}</td>
                      <td className="whitespace-nowrap px-4 py-2">{AUTO_LABELS[a.email_type] ?? a.email_type.replace("sms:", "")}</td>
                      <td className="whitespace-nowrap px-4 py-2">{a.to_email}</td>
                      <td className="max-w-md px-4 py-2 text-slate-600">{a.subject}</td>
                      <td className="px-4 py-2">{a.success ? <Badge tone="green">Sent</Badge> : <span title={a.error ?? ""}><Badge tone="red">Not sent</Badge></span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  );
}

function Recipients({ batchId }: { batchId: string }) {
  const q = useQuery({
    queryKey: ["sms_recipients", batchId],
    queryFn: async () => {
      const { data, error } = await supabase.from("sms_recipients").select("id, name, phone, success, error").eq("batch_id", batchId).order("success").order("name");
      if (error) throw error;
      return data as Recipient[];
    },
  });
  if (q.isLoading) return <div className="mt-3"><Spinner /></div>;
  if (q.error) return <div className="mt-3"><Alert>{(q.error as Error).message}</Alert></div>;
  return (
    <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
      {(q.data ?? []).map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
          <span className="min-w-0 flex-1 font-medium text-slate-800">{r.name}</span>
          <span className="text-slate-500">{r.phone ?? "—"}</span>
          {r.success ? <Badge tone="green">Sent</Badge> : <Badge tone="red">{r.error || "Not sent"}</Badge>}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------
// Automatic SMS switches + how to switch SMS on
// ---------------------------------------------------------------------
function AutomaticSms() {
  const queryClient = useQueryClient();
  const settings = useInstitutionSettings();
  const s = settings.data as SmsSettings | null | undefined;
  const [v, setV] = useState({ sms_application_updates: true, sms_document_reminders: true, sms_payment_reminders: true, sms_signature: "", sms_learner_reminders: false });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  useEffect(() => {
    if (s) setV({
      sms_application_updates: s.sms_application_updates !== false, sms_document_reminders: s.sms_document_reminders !== false,
      sms_payment_reminders: s.sms_payment_reminders !== false, sms_signature: s.sms_signature ?? "", sms_learner_reminders: s.sms_learner_reminders === true,
    });
  }, [s]);
  const missing = !!s && s.sms_application_updates === undefined;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { sms_learner_reminders, ...rest } = v;
    // The reminders switch needs update 081; leave it out before that, so the other switches still save.
    const payload = { ...rest, sms_signature: v.sms_signature.trim() || null, ...(s && "sms_learner_reminders" in s ? { sms_learner_reminders } : {}) };
    const { error } = await supabase.from("institution_settings").update(payload as never).eq("id", true);
    setBusy(false);
    if (error) return setMsg({ tone: "red", text: /sms_/.test(error.message) ? "Run migration 029 in Supabase first (see the README)." : error.message });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
    setMsg({ tone: "green", text: "Saved." });
  }

  const Switch = ({ k, title, children }: { k: "sms_application_updates" | "sms_document_reminders" | "sms_payment_reminders" | "sms_learner_reminders"; title: string; children: ReactNode }) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-4 hover:bg-brand-50">
      <input type="checkbox" className="mt-1" checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      <span><span className="block font-medium text-slate-800">{title}</span><span className="text-sm text-slate-500">{children}</span></span>
    </label>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form onSubmit={save}>
        <Card>
          <CardHeader title="Automatic SMS" description="The system sends these by itself (together with the email). Untick what you do not want, to save SMS credits." />
          <div className="space-y-3 p-5">
            {missing && <Alert tone="gold">Run migration 029 in Supabase first (see the README), then these switches work.</Alert>}
            <Switch k="sms_application_updates" title="Application updates">Application received, approved, not successful and enrolled.</Switch>
            <Switch k="sms_document_reminders" title="Document reminders">Approved applicants who have not returned their signed documents.</Switch>
            <Switch k="sms_payment_reminders" title="Payment reminders">Learners whose monthly fees are not paid yet (when payment reminders are on in System Settings).</Switch>
            {s && "sms_learner_reminders" in s && <Switch k="sms_learner_reminders" title="Uniform & stationery reminders">Also send an SMS when you press “Send uniform reminder” or “Send stationery reminder” on a learner file. Leave off until SMS is activated in Brevo.</Switch>}
            <Field label="Line at the end of SMS you send" hint="Optional, e.g. “Questions? WhatsApp 067 781 6652”. Added to SMS sent from this page.">
              <Input maxLength={80} value={v.sms_signature} onChange={(e) => setV({ ...v, sms_signature: e.target.value })} />
            </Field>
            {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
            <Button type="submit" disabled={busy || missing}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </Card>
      </form>
      <Card>
        <CardHeader title="How to switch SMS on" description="One time only. SMS go through Brevo – the same account that sends your emails." />
        <ol className="list-decimal space-y-3 p-5 pl-10 text-sm text-slate-700">
          <li>Log in to <a className="font-medium text-brand-700 underline" href="https://app.brevo.com" target="_blank" rel="noopener noreferrer">Brevo</a> and buy <strong>SMS credits</strong> (top right: your name → <em>Plan / Usage</em> → SMS). Check the price per SMS to South Africa there.</li>
          <li>In Supabase go to <strong>Edge Functions → Secrets</strong> and add a secret named <code className="rounded bg-slate-100 px-1">SMS_SENDER</code> with your sender name, at most 11 letters and no spaces, e.g. <code className="rounded bg-slate-100 px-1">CNSAcademy</code>.</li>
          <li>In Supabase, deploy the latest <strong>{EMAIL_FUNCTION}</strong> function (the same way as before).</li>
          <li>Come back here: the green bar at the top says “SMS is switched on” and shows your credits.</li>
        </ol>
        <p className="px-5 pb-5 text-xs text-slate-500">
          South African networks sometimes show a number instead of your sender name – that is why your institution name is put at the start of every SMS.
          People cannot reply to these SMS, so add your WhatsApp number at the end if you want replies.
        </p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------
// Automatic WhatsApp (update 066): applicants get the same messages as by email
// ---------------------------------------------------------------------
type WhatsAppStatus = { configured: boolean; missing: string | null; templates: Record<string, string> };

/** The templates to create in Meta (WhatsApp Manager -> Message templates), category "Utility", language "English". */
export const WHATSAPP_TEMPLATE_TEXTS: { name: string; when: string; text: string }[] = [
  { name: "cns_application_received", when: "Application received", text: "Hi {{1}}, thank you for applying to Christ Nursing Solution Academy for {{2}}. Your application reference number is {{3}}. Your application is now in process. You can track it here: {{4}} Please keep your reference number." },
  { name: "cns_application_review", when: "Being reviewed", text: "Hi {{1}}, your application {{2}} at Christ Nursing Solution Academy is now being reviewed by our admissions team. We will let you know as soon as a decision has been made." },
  { name: "cns_application_provisional", when: "Provisionally accepted", text: "Hi {{1}}, good news! Your application {{2}} at Christ Nursing Solution Academy has been provisionally accepted. To be fully accepted we still need: {{3}}. Full details are in your email. Upload here: {{4}} Thank you." },
  { name: "cns_application_approved", when: "Approved", text: "Hi {{1}}, your application {{2}} at Christ Nursing Solution Academy has been approved. Your class details, the documents to sign and the next steps are in your email and here: {{3}} We look forward to welcoming you." },
  { name: "cns_application_unsuccessful", when: "Not successful", text: "Hi {{1}}, thank you for applying to Christ Nursing Solution Academy (application {{2}}). Unfortunately your application was not successful this time. Reason: {{3}}. You are welcome to contact our office or apply again for a future intake." },
  { name: "cns_application_enrolled", when: "Enrolled", text: "Congratulations {{1}}! You have been accepted and enrolled at Christ Nursing Solution Academy for {{2}}. Your student number is {{3}}. Your confirmation of enrolment letter has been sent to your email." },
  { name: "cns_uniform_reminder", when: "Uniform reminder", text: "Hi {{1}}, this is a reminder from Christ Nursing Solution Academy to order and pay for your uniform before classes start. The items, sizes and prices were sent to your email. Thank you." },
  { name: "cns_stationery_reminder", when: "Stationery reminder", text: "Hi {{1}}, this is a reminder from Christ Nursing Solution Academy to bring your stationery and documents, including your updated CV and a copy of your ID, from the first day of class. The full list was sent to your email. Thank you." },
  { name: "cns_payment_reminder", when: "Payment reminder", text: "Hi {{1}}, this is a school fees reminder from Christ Nursing Solution Academy. Outstanding (late months incl. late fees): {{2}}. Total to pay now: {{3}}, please pay by {{4}}. Reference: {{5}}. Your full school fees statement was sent to your email. If you have already paid, please send your proof of payment to the office. Thank you." },
  { name: "cns_documents_reminder", when: "Signed documents reminder", text: "Hi {{1}}, this is a reminder from Christ Nursing Solution Academy: we still need your signed {{2}}. They are due {{3}}. Upload them here: {{4}} Thank you." },
];

function WhatsAppSettings() {
  const queryClient = useQueryClient();
  const settings = useInstitutionSettings();
  const s = settings.data as SmsSettings | null | undefined;
  const status = useQuery({
    queryKey: ["whatsapp_status"],
    queryFn: () => callSms<WhatsAppStatus>({ run: "whatsapp-status" }),
    retry: false,
    staleTime: 60_000,
  });
  const log = useQuery({
    queryKey: ["whatsapp_log"],
    queryFn: async () => {
      const { data, error } = await supabase.from("email_log").select("id, email_type, to_email, subject, success, error, created_at").like("email_type", "whatsapp:%").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data as AutoSms[];
    },
  });
  const [v, setV] = useState({ whatsapp_application_updates: false, whatsapp_document_reminders: false, whatsapp_learner_reminders: false, whatsapp_payment_reminders: false });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  useEffect(() => {
    if (s) setV({ whatsapp_application_updates: s.whatsapp_application_updates === true, whatsapp_document_reminders: s.whatsapp_document_reminders === true, whatsapp_learner_reminders: s.whatsapp_learner_reminders === true, whatsapp_payment_reminders: s.whatsapp_payment_reminders === true });
  }, [s]);
  const missing = !!s && s.whatsapp_application_updates === undefined;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { whatsapp_learner_reminders, whatsapp_payment_reminders, ...rest } = v;
    const { error } = await supabase.from("institution_settings").update({ ...rest, ...(s && "whatsapp_learner_reminders" in s ? { whatsapp_learner_reminders } : {}), ...(s && "whatsapp_payment_reminders" in s ? { whatsapp_payment_reminders } : {}) } as never).eq("id", true);
    setBusy(false);
    if (error) return setMsg({ tone: "red", text: /whatsapp_/.test(error.message) ? "Run update 066 in Supabase first (see the README)." : error.message });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
    setMsg({ tone: "green", text: "Saved." });
  }

  const Switch = ({ k, title, children }: { k: keyof typeof v; title: string; children: ReactNode }) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-4 hover:bg-brand-50">
      <input type="checkbox" className="mt-1" checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      <span><span className="block font-medium text-slate-800">{title}</span><span className="text-sm text-slate-500">{children}</span></span>
    </label>
  );

  return (
    <div className="space-y-6">
      {status.isLoading ? <Spinner label="Checking WhatsApp…" />
        : status.error ? <Alert tone="gold">Could not check WhatsApp: {(status.error as Error).message}. Deploy the latest <strong>{EMAIL_FUNCTION}</strong> function in Supabase.</Alert>
        : status.data?.configured ? <Alert tone="green">WhatsApp is <strong>connected</strong>. Messages go out when the switches below are on and Meta has approved the templates.</Alert>
        : <Alert tone="gold"><strong>WhatsApp is not connected yet</strong> (missing secret{status.data?.missing?.includes(",") ? "s" : ""}: {status.data?.missing}). Emails keep working as normal. See “How to connect WhatsApp” below.</Alert>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form onSubmit={save}>
          <Card>
            <CardHeader title="Automatic WhatsApp" description="Applicants get the same messages on WhatsApp as by email, on the cellphone number in their application." />
            <div className="space-y-3 p-5">
              {missing && <Alert tone="gold">Run update 066 in Supabase first (see the README), then these switches work.</Alert>}
              <Switch k="whatsapp_application_updates" title="Application updates">Application received, being reviewed, provisionally accepted, approved, not successful and enrolled.</Switch>
              <Switch k="whatsapp_document_reminders" title="Document reminders">Approved applicants who have not returned their signed documents.</Switch>
              {s && "whatsapp_learner_reminders" in s && <Switch k="whatsapp_learner_reminders" title="Uniform & stationery reminders">When you press “Send uniform reminder” or “Send stationery reminder” on a learner file.</Switch>}
              {s && "whatsapp_payment_reminders" in s ? <Switch k="whatsapp_payment_reminders" title="Payment reminders">Automatic payment reminders, and when you tick WhatsApp in Payment reminders – with the outstanding months, late fees, total to pay now and reference.</Switch>
                : s && <p className="text-xs text-slate-500">Payment reminders on WhatsApp: run update 130 in Supabase first.</p>}
              <p className="text-xs text-slate-500">Learners whose automatic messages are paused get no WhatsApp either. If WhatsApp fails, the email still goes.</p>
              {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
              <Button type="submit" disabled={busy || missing}>{busy ? "Saving…" : "Save"}</Button>
            </div>
          </Card>
        </form>
        <Card>
          <CardHeader title="How to connect WhatsApp" description="One time only. Uses the official WhatsApp Business Platform from Meta." />
          <ol className="list-decimal space-y-3 p-5 pl-10 text-sm text-slate-700">
            <li>Use a phone number that is <strong>not</strong> on the WhatsApp app (or the WhatsApp Business app) – a second number for automatic messages is easiest.</li>
            <li>Go to <a className="font-medium text-brand-700 underline" href="https://business.facebook.com" target="_blank" rel="noopener noreferrer">Meta Business</a>, verify your business, then add WhatsApp and your number in <strong>WhatsApp Manager</strong>.</li>
            <li>In WhatsApp Manager → <strong>Message templates</strong>, create the 9 templates below exactly as written (category <strong>Utility</strong>, language <strong>English</strong>) and wait for “Approved”.</li>
            <li>Create a <strong>permanent access token</strong> (Business settings → System users) and copy your <strong>Phone number ID</strong>.</li>
            <li>In Supabase → <strong>Edge Functions → Secrets</strong> add <code className="rounded bg-slate-100 px-1">WHATSAPP_TOKEN</code> and <code className="rounded bg-slate-100 px-1">WHATSAPP_PHONE_ID</code>. Never send these in a chat or email.</li>
            <li>Come back here, tick the switches and press Save.</li>
          </ol>
          <p className="px-5 pb-5 text-xs text-slate-500">Meta charges a small fee per message (Utility). Check the current price for South Africa in WhatsApp Manager.</p>
        </Card>
      </div>
      <Card>
        <CardHeader title="Templates to create in Meta" description="Name and text must match exactly. {{1}}, {{2}}… are filled in by the system." />
        <div className="divide-y divide-slate-100">
          {WHATSAPP_TEMPLATE_TEXTS.map((t) => (
            <div key={t.name} className="p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2"><code className="rounded bg-slate-100 px-1.5 font-semibold">{t.name}</code><span className="text-slate-500">{t.when}</span></div>
              <p className="mt-1 text-slate-700">{t.text}</p>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader title="WhatsApp sent" description="The last 100." />
        {log.isLoading ? <div className="p-5"><Spinner /></div>
          : log.error ? <div className="p-5"><Alert>{(log.error as Error).message}</Alert></div>
          : !log.data?.length ? <p className="p-5 text-sm text-slate-500">No WhatsApp messages yet.</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Message</th><th className="px-4 py-2">To</th><th className="px-4 py-2">Result</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {log.data.map((a) => (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-500">{formatDate(a.created_at)}</td>
                      <td className="whitespace-nowrap px-4 py-2">{WHATSAPP_TEMPLATE_TEXTS.find((t) => `whatsapp:${t.name}` === a.email_type || a.subject?.endsWith(t.name))?.when ?? a.email_type.replace("whatsapp:", "")}</td>
                      <td className="whitespace-nowrap px-4 py-2">{a.to_email}</td>
                      <td className="px-4 py-2">{a.success ? <Badge tone="green">Sent</Badge> : <span title={a.error ?? ""}><Badge tone="red">Not sent</Badge><span className="mt-1 block max-w-xs text-xs text-red-700">{a.error}</span></span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  );
}
