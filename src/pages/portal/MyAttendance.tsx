import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, FileText, Paperclip, UserRound } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { HoursProgress } from "@/components/HoursProgress";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { ATTENDANCE_LABELS, formatDate, friendlyError, shortTime } from "@/lib/utils";
import {
  dayDate, proofLink, REASON_LABELS, REASON_STATUS, useAbsenceReasons, useMyAttendance, useMyStudent,
  type AbsenceReason, type MyAttendanceRow, type ReasonType,
} from "@/lib/portal";

const ATT_TONE = { present: "green", late: "gold", absent: "red", excused: "blue" } as const;
const MAX_FILE = 10 * 1024 * 1024;

export function NotLinked() {
  return (
    <Card>
      <EmptyState icon={<UserRound className="h-6 w-6" />} title="Your learner file isn't linked yet"
        description="Please ask the Christ Nursing Solution administration office to link your account to your student file." />
    </Card>
  );
}

/** Absence reasons are not open yet (planned for the 2027 learners): the button shows but does nothing. Set to true to open it. */
const REASONS_OPEN = false;

/** Learner portal: the registers the office / facilitator took, and absence reasons with proof. */
export default function MyAttendance() {
  const me = useMyStudent();
  const rows = useMyAttendance(me.data?.id);
  const reasons = useAbsenceReasons({ studentId: me.data?.id });
  const modules = useModules();
  const settings = useInstitutionSettings();
  const moduleMap = lookup(modules.data);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const list = rows.data ?? [];
  const byAttendance = new Map<string, AbsenceReason[]>();
  for (const r of reasons.data ?? []) byAttendance.set(r.attendance_id, [...(byAttendance.get(r.attendance_id) ?? []), r]);
  const count = (s: string) => list.filter((r) => r.status === s).length;
  const needsProof = list.filter((r) => r.status === "absent" && !(byAttendance.get(r.id) ?? []).some((x) => x.status !== "rejected"));
  const attended = count("present") + count("late");
  const pct = list.length ? Math.round((attended / list.length) * 100) : null;
  const min = settings.data?.minimum_attendance_percent ?? 80;

  return (
    <div>
      <PageHeader title="My attendance" description="Your class registers. If you were absent, you must give the reason with proof." />
      {notice && <div className="mb-4"><Alert tone="green">{notice}</Alert></div>}
      {REASONS_OPEN && needsProof.length > 0 && (
        <div className="mb-4">
          <Alert tone="gold">
            You were absent {needsProof.length === 1 ? "once" : `${needsProof.length} times`} without a reason. Click “Give reason with proof” and upload a doctor's letter or other proof.
            A reason without proof (word of mouth, WhatsApp or a message) is not accepted.
          </Alert>
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        {[
          ["Attendance", pct === null ? "—" : `${pct}%`, pct !== null && pct < min ? "text-red-700" : "text-brand-900"],
          ["Present", String(count("present")), "text-brand-900"],
          ["Late", String(count("late")), "text-gold-700"],
          ["Absent", String(count("absent")), "text-red-700"],
          ["Excused", String(count("excused")), "text-sky-700"],
        ].map(([label, value, tone]) => (
          <Card key={label} className="p-4">
            <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
            <div className={`text-2xl font-bold ${tone}`}>{value}</div>
          </Card>
        ))}
      </div>
      {pct !== null && pct < min && (
        <div className="mb-4"><Alert>Your attendance is below the required {min}%. Please speak to your facilitator or the office.</Alert></div>
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Registers" />
          {rows.isLoading ? <Spinner /> : rows.error ? <div className="p-4"><Alert>{friendlyError(rows.error)}</Alert></div> : !list.length ? (
            <EmptyState icon={<CalendarCheck className="h-6 w-6" />} title="No registers yet" description="When the register of your class is taken, it shows here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.map((r) => {
                const s = r.class_sessions;
                const m = s?.module_id ? moduleMap.get(s.module_id) : undefined;
                const mine = byAttendance.get(r.id) ?? [];
                const latest = mine[0];
                const canSend = r.status === "absent" && !mine.some((x) => x.status !== "rejected") && reasons.data !== null;
                return (
                  <li key={r.id} className="px-5 py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="w-32 shrink-0 text-sm">
                        <div className="font-medium text-slate-800">{s ? dayDate(s.session_date) : "—"}</div>
                        <div className="text-xs text-slate-500">{s ? `${shortTime(r.arrival_time ?? s.start_time)}–${shortTime(r.departure_time ?? s.end_time)}` : ""}</div>
                        {r.departure_time && <div className="text-xs font-semibold text-gold-800">Left early at {shortTime(r.departure_time)}</div>}
                      </div>
                      <div className="min-w-0 flex-1 text-sm text-slate-700">
                        {s?.topic || (m ? `${m.code ? m.code + " · " : ""}${m.title}` : "Class")}
                        {(() => { const m2 = s?.second_module_id ? moduleMap.get(s.second_module_id) : undefined; return m2 ? <span> + {m2.code ? m2.code + " · " : ""}{m2.title}</span> : null; })()}
                        {s?.session_type && <span className="ml-2"><Badge tone="slate">{s.session_type === "both" ? "Knowledge & practical" : s.session_type === "practical" ? "Practical" : "Knowledge"}</Badge></span>}
                        {s?.delivery === "online" && <span className="ml-2"><Badge tone="blue">Online</Badge></span>}
                        {s?.content_covered && <div className="mt-0.5 whitespace-pre-line text-xs text-slate-500"><span className="font-semibold text-slate-600">What we did:</span> {s.content_covered}</div>}
                      </div>
                      <Badge tone={ATT_TONE[r.status]}>{ATTENDANCE_LABELS[r.status]}</Badge>
                      {latest && <Badge tone={REASON_STATUS[latest.status].tone}>{REASON_STATUS[latest.status].label}</Badge>}
                      {canSend && open !== r.id && (
                        <Button size="sm" variant="gold" onClick={() => { if (REASONS_OPEN) setOpen(r.id); }} title={REASONS_OPEN ? undefined : "Coming soon"}
                          className={REASONS_OPEN ? undefined : "cursor-default opacity-60"}><Paperclip className="h-4 w-4" /> Give reason with proof</Button>
                      )}
                    </div>
                    {latest?.status === "rejected" && latest.review_note && (
                      <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">Not accepted: {latest.review_note}. You can send new proof.</div>
                    )}
                    {latest && latest.status !== "rejected" && (
                      <div className="mt-2 text-xs text-slate-500">You sent: {REASON_LABELS[latest.reason_type].split(" (")[0]} – “{latest.reason}” on {formatDate(latest.created_at)}
                        {" · "}<button className="text-brand-700 hover:underline" onClick={async () => window.open(await proofLink(latest.file_path), "_blank", "noopener")}>view proof</button></div>
                    )}
                    {open === r.id && (
                      <ReasonForm row={r} onClose={() => setOpen(null)} onSent={() => { setOpen(null); setNotice("Thank you. Your reason and proof were sent to the office. You will be told when it has been checked."); }} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <HoursProgress studentId={me.data.id} qualificationId={me.data.qualification_id} />
          <Card className="p-5 text-sm text-slate-600">
            <div className="mb-1 font-semibold text-brand-900">When you are absent</div>
            <ul className="list-disc space-y-1 pl-5">
              <li>Upload proof within 7 days: a doctor's letter / medical certificate, death certificate or funeral notice, or another official document.</li>
              <li>A reason by word of mouth, WhatsApp or a message alone is not accepted.</li>
              <li>When the proof is accepted, the absence shows as <strong>Excused</strong>.</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ReasonForm({ row, onClose, onSent }: { row: MyAttendanceRow; onClose: () => void; onSent: () => void }) {
  const { session } = useAuth();
  const qc = useQueryClient();
  const [type, setType] = useState<ReasonType>("sick");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (reason.trim().length < 5) return setError("Please explain the reason in a few words.");
    if (!file) return setError("Please attach proof (a photo or PDF of the doctor's letter or other document). Without proof the reason is not accepted.");
    if (file.size > MAX_FILE) return setError("The file is bigger than 10 MB. Take a smaller photo or scan.");
    setBusy(true);
    const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80) || "proof";
    const path = `${session!.user.id}/${crypto.randomUUID()}/${safe}`;
    const up = await supabase.storage.from("absence-proofs").upload(path, file, { contentType: file.type || undefined });
    if (up.error) { setBusy(false); return setError(friendlyError(up.error)); }
    const { error } = await supabase.rpc("submit_absence_reason", {
      _attendance_id: row.id, _reason_type: type, _reason: reason.trim(), _file_path: path, _file_name: file.name, _file_type: file.type || null,
    });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    void qc.invalidateQueries({ queryKey: ["absence-reasons"] });
    onSent();
  }

  return (
    <form onSubmit={send} className="mt-3 space-y-3 rounded-xl border border-gold-300 bg-gold-50/50 p-4">
      {error && <Alert>{error}</Alert>}
      <Field label="Reason" required>
        <Select value={type} onChange={(e) => setType(e.target.value as ReasonType)}>
          {(Object.keys(REASON_LABELS) as ReasonType[]).map((k) => <option key={k} value={k}>{REASON_LABELS[k]}</option>)}
        </Select>
      </Field>
      <Field label="Explain what happened" required>
        <Textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I had flu and the doctor booked me off for two days." />
      </Field>
      <Field label="Proof (photo or PDF, max 10 MB)" required hint="Doctor's letter, medical certificate, death certificate or another official document.">
        <input type="file" accept="image/*,.pdf,.doc,.docx" onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-800 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white" />
      </Field>
      {file && <div className="flex items-center gap-2 text-xs text-slate-600"><FileText className="h-4 w-4" /> {file.name}</div>}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>Send reason and proof</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </form>
  );
}
