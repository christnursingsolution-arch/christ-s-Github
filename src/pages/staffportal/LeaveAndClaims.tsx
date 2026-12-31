import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, Clock, Paperclip, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { formatDate, formatHours, friendlyError } from "@/lib/utils";
import { useStaff } from "@/pages/staff/staffShared";
import { openStaffFile, uploadStaffFile } from "./portalShared";

export const LEAVE_TYPES: Record<string, string> = {
  annual: "Annual leave", sick: "Sick leave", family: "Family responsibility", study: "Study / exam leave", unpaid: "Unpaid leave", other: "Other",
};
const STATUS: Record<string, { label: string; tone: "gold" | "green" | "red" | "slate" }> = {
  pending: { label: "Waiting for Management", tone: "gold" }, approved: { label: "Approved", tone: "green" },
  declined: { label: "Declined", tone: "red" }, cancelled: { label: "Cancelled", tone: "slate" },
};
const NEEDS_168 = "Run database update 168 in Supabase first (staff leave and hours claims).";
// Only "the table / function is missing" means update 168 was not run – any other error is shown as it is.
const err168 = (e: unknown) => {
  const m = String((e as { message?: string })?.message ?? e);
  return /(staff_leave|staff_hour_claims|register_hours_for|leave_taken)/i.test(m) && /does not exist|schema cache|could not find/i.test(m) ? NEEDS_168 : friendlyError(e);
};

export interface StaffLeave {
  id: string; staff_id: string; leave_type: string; start_date: string; end_date: string; days: number; reason: string | null;
  file_path: string | null; file_name: string | null; status: string; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; created_at: string;
}
export interface HourClaim {
  id: string; staff_id: string; month: string; register_hours: number; extra: { what: string; hours: number }[]; total_hours: number;
  note: string | null; status: string; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; created_at: string;
}

/** Working days (Mon–Fri) between two dates, both included. */
export function weekdays(from: string, to: string) {
  if (!from || !to || to < from) return 0;
  let n = 0;
  for (let d = new Date(from + "T12:00:00Z"); d <= new Date(to + "T12:00:00Z"); d = new Date(d.getTime() + 864e5)) if (d.getUTCDay() % 6 !== 0) n++;
  return n;
}
const monthName = (m: string) => new Date(m + "T12:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric" });

function useLeave(staffId?: string, status?: string) {
  return useQuery({
    queryKey: ["staff_leave", staffId ?? "all", status ?? ""],
    queryFn: async () => {
      let q = supabase.from("staff_leave" as never).select("*").order("start_date", { ascending: false });
      if (staffId) q = q.eq("staff_id", staffId);
      if (status) q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw error;
      return data as unknown as StaffLeave[];
    },
  });
}
function useClaims(staffId?: string, status?: string) {
  return useQuery({
    queryKey: ["staff_hour_claims", staffId ?? "all", status ?? ""],
    queryFn: async () => {
      let q = supabase.from("staff_hour_claims" as never).select("*").order("month", { ascending: false });
      if (staffId) q = q.eq("staff_id", staffId);
      if (status) q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw error;
      return data as unknown as HourClaim[];
    },
  });
}

/** Days left this year per leave type (from Settings: annual 15, sick 10, family 3 by default). */
function LeaveBalance({ staffId }: { staffId: string }) {
  const settings = useInstitutionSettings();
  const year = new Date().getFullYear();
  const taken = useQuery({
    queryKey: ["leave_taken", staffId, year],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("leave_taken" as never, { _staff_id: staffId, _year: year } as never);
      if (error) throw error;
      return new Map(((data ?? []) as unknown as { leave_type: string; days: number }[]).map((r) => [r.leave_type, Number(r.days)]));
    },
  });
  // Annual leave is earned: 1 day for every 16 days worked (update 170).
  const earned = useQuery({
    queryKey: ["leave_earned", staffId, year],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("leave_earned" as never, { _staff_id: staffId, _year: year } as never);
      if (error) return null;
      const r = ((data ?? []) as unknown as { days_worked: number; auto_days: number; manual_days: number; every_days: number; earned: number }[])[0];
      return r ? { worked: Number(r.days_worked), auto: Number(r.auto_days), manual: Number(r.manual_days), every: Number(r.every_days), earned: Number(r.earned) } : null;
    },
  });
  const s = settings.data as { annual_leave_days?: number; sick_leave_days?: number; family_leave_days?: number } | null | undefined;
  const rows: [string, number][] = [["annual", earned.data ? earned.data.earned : Number(s?.annual_leave_days ?? 15)], ["sick", Number(s?.sick_leave_days ?? 10)], ["family", Number(s?.family_leave_days ?? 3)]];
  return (
    <div className="grid gap-3 p-5 sm:grid-cols-3">
      {rows.map(([k, allowed]) => {
        const used = taken.data?.get(k) ?? 0;
        const left = allowed - used;
        return (
          <div key={k} className="rounded-xl border border-slate-200 p-3">
            <div className="text-xs font-semibold uppercase text-slate-500">{LEAVE_TYPES[k]} {year}</div>
            <div className={`text-2xl font-bold ${left <= 0 ? "text-red-700" : "text-brand-900"}`}>{left} <span className="text-sm font-normal text-slate-500">days left</span></div>
            <div className="text-xs text-slate-500">{used} taken of {allowed}{k === "annual" ? (earned.data ? ` earned` : " (run update 170)") : ""}</div>
            {k === "annual" && earned.data && <div className="text-xs text-slate-500">{earned.data.worked} days worked{earned.data.manual ? ` (${earned.data.auto} from registers + ${earned.data.manual} added by Management)` : ""} ÷ {earned.data.every} = {earned.data.earned} day{earned.data.earned === 1 ? "" : "s"} · next day after {Math.ceil((earned.data.earned + 1) * earned.data.every - earned.data.worked)} more days worked</div>}
          </div>
        );
      })}
    </div>
  );
}

function LeaveRow({ l, staffName, manage, onCancel }: { l: StaffLeave; staffName?: string; manage?: boolean; onCancel?: () => void }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
      <div>
        <div className="font-semibold text-slate-800">{staffName ? `${staffName} · ` : ""}{LEAVE_TYPES[l.leave_type] ?? l.leave_type}</div>
        <div className="text-sm text-slate-600">{formatDate(l.start_date)}{l.end_date !== l.start_date ? ` – ${formatDate(l.end_date)}` : ""} · {l.days} day{Number(l.days) === 1 ? "" : "s"}</div>
        {l.reason && <div className="text-sm text-slate-500">{l.reason}</div>}
        {l.file_path && <button onClick={() => openStaffFile(l.file_path!, "Leave proof")} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5" /> {l.file_name ?? "Proof"}</button>}
        {l.decided_at && <div className="mt-1 text-xs text-slate-500">{STATUS[l.status]?.label} by {l.decided_by_name ?? "Management"} on {formatDate(l.decided_at)}{l.decision_note ? ` – “${l.decision_note}”` : ""}</div>}
      </div>
      <div className="flex items-center gap-2">
        <Badge tone={STATUS[l.status]?.tone ?? "slate"}>{STATUS[l.status]?.label ?? l.status}</Badge>
        {manage && l.status === "pending" && <Decide table="staff_leave" id={l.id} />}
        {!manage && l.status === "pending" && onCancel && <button className="text-xs text-red-600 hover:underline" onClick={onCancel}>Cancel</button>}
      </div>
    </li>
  );
}

function ClaimRow({ c, staffName, manage, onEdit }: { c: HourClaim; staffName?: string; manage?: boolean; onEdit?: () => void }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
      <div>
        <div className="font-semibold text-slate-800">{staffName ? `${staffName} · ` : ""}{monthName(c.month)} · {formatHours(c.total_hours)} hours</div>
        <div className="text-sm text-slate-600">Registers taken: {formatHours(c.register_hours)} h{(c.extra ?? []).map((e, i) => <span key={i}> · {e.what}: {formatHours(e.hours)} h</span>)}</div>
        {c.note && <div className="text-sm text-slate-500">{c.note}</div>}
        {c.decided_at && <div className="mt-1 text-xs text-slate-500">{STATUS[c.status]?.label} by {c.decided_by_name ?? "Management"} on {formatDate(c.decided_at)}{c.decision_note ? ` – “${c.decision_note}”` : ""}</div>}
      </div>
      <div className="flex items-center gap-2">
        <Badge tone={STATUS[c.status]?.tone ?? "slate"}>{c.status === "approved" ? "Approved – used for the payslip" : STATUS[c.status]?.label ?? c.status}</Badge>
        {manage && c.status === "pending" && <Decide table="staff_hour_claims" id={c.id} />}
        {!manage && (c.status === "pending" || c.status === "declined") && onEdit && <button className="text-xs text-brand-700 hover:underline" onClick={onEdit}>{c.status === "declined" ? "Fix and resend" : "Change"}</button>}
      </div>
    </li>
  );
}

/** Management: approve / decline with an optional note. */
function Decide({ table, id }: { table: "staff_leave" | "staff_hour_claims"; id: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function go(status: "approved" | "declined") {
    const note = status === "declined" ? window.prompt("Why is it declined? (the staff member sees this)") : window.prompt("Note for the staff member (optional)", "") ;
    if (note === null) return;
    setBusy(true);
    const { error } = await supabase.from(table as never).update({ status, decision_note: note.trim() || null } as never).eq("id", id).eq("status", "pending");
    setBusy(false);
    if (error) return alert(err168(error));
    void qc.invalidateQueries({ queryKey: [table] });
    void qc.invalidateQueries({ queryKey: ["leave_taken"] }); void qc.invalidateQueries({ queryKey: ["leave_earned"] });
  }
  return (
    <>
      <Button size="sm" variant="gold" disabled={busy} onClick={() => go("approved")}>Approve</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => go("declined")}>Decline</Button>
    </>
  );
}

// ---------------------------------------------------------------------
// Staff side
// ---------------------------------------------------------------------
export function MyLeave({ staffId }: { staffId: string }) {
  const qc = useQueryClient();
  const leave = useLeave(staffId);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ leave_type: "annual", start_date: "", end_date: "", days: "", reason: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const auto = weekdays(f.start_date, f.end_date || f.start_date);

  async function save() {
    setError("");
    if (!f.start_date) return setError("Choose the first day of leave.");
    const end = f.end_date || f.start_date;
    if (end < f.start_date) return setError("The last day is before the first day.");
    const days = Number(f.days || auto);
    if (!(days > 0)) return setError("How many working days? (weekends are not counted)");
    if (f.leave_type === "sick" && days >= 2 && !file) return setError("Sick leave of 2 days or more needs a sick note – attach it.");
    setBusy(true);
    try {
      const path = file ? await uploadStaffFile(staffId, `leave-${f.leave_type}`, file) : null;
      const { error } = await supabase.from("staff_leave" as never).insert({ staff_id: staffId, leave_type: f.leave_type, start_date: f.start_date, end_date: end, days, reason: f.reason.trim() || null, file_path: path, file_name: file?.name ?? null } as never);
      if (error) throw error;
      setAdding(false); setF({ leave_type: "annual", start_date: "", end_date: "", days: "", reason: "" }); setFile(null);
      void qc.invalidateQueries({ queryKey: ["staff_leave"] });
    } catch (e) { setError(err168(e)); }
    setBusy(false);
  }
  async function cancel(id: string) {
    if (!confirm("Cancel this leave request?")) return;
    const { error } = await supabase.from("staff_leave" as never).update({ status: "cancelled" } as never).eq("id", id).eq("status", "pending");
    if (error) return alert(err168(error));
    void qc.invalidateQueries({ queryKey: ["staff_leave"] });
  }

  return (
    <Card>
      <CardHeader title="My leave" description="Ask for leave. Management approves it and you get a notification."
        action={!adding ? <Button size="sm" variant="gold" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Ask for leave</Button> : undefined} />
      <LeaveBalance staffId={staffId} />
      {adding && (
        <div className="space-y-3 border-y border-gold-200 bg-gold-50/50 p-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Type of leave"><Select value={f.leave_type} onChange={(e) => setF({ ...f, leave_type: e.target.value })}>{Object.entries(LEAVE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="First day" required><Input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
            <Field label="Last day"><Input type="date" value={f.end_date} min={f.start_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
            <Field label="Working days" hint={auto ? `Counted: ${auto} (Mon–Fri). Change for half days or public holidays.` : undefined}><Input type="number" min="0.5" step="0.5" value={f.days} placeholder={auto ? String(auto) : ""} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
          </div>
          <Field label="Reason (optional)"><Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Field label={f.leave_type === "sick" ? "Sick note (needed for 2 days or more)" : "Proof (optional)"}><input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></Field>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2"><Button variant="gold" onClick={save} loading={busy}>Send to Management</Button><Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></div>
        </div>
      )}
      {leave.isLoading ? <Spinner /> : leave.error ? <div className="p-4"><Alert>{err168(leave.error)}</Alert></div>
        : !leave.data?.length ? <EmptyState icon={<CalendarOff className="h-6 w-6" />} title="No leave requests yet" />
        : <ul className="divide-y divide-slate-100">{leave.data.map((l) => <LeaveRow key={l.id} l={l} onCancel={() => cancel(l.id)} />)}</ul>}
    </Card>
  );
}

export function MyClaims({ staffId }: { staffId: string }) {
  const qc = useQueryClient();
  const claims = useClaims(staffId);
  const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
  const [editing, setEditing] = useState<HourClaim | "new" | null>(null);
  const [month, setMonth] = useState(lastMonth());
  const [extra, setExtra] = useState<{ what: string; hours: string }[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reg = useQuery({
    queryKey: ["register_hours_for", staffId, month],
    enabled: Boolean(editing),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("register_hours_for" as never, { _staff_id: staffId, _month: `${month}-01` } as never);
      if (error) throw error;
      return Number(data ?? 0);
    },
  });
  const total = useMemo(() => (reg.data ?? 0) + extra.reduce((s, e) => s + Number(e.hours || 0), 0), [reg.data, extra]);

  function open(c: HourClaim | "new") {
    setEditing(c); setError("");
    if (c === "new") { setMonth(lastMonth()); setExtra([]); setNote(""); }
    else { setMonth(c.month.slice(0, 7)); setExtra((c.extra ?? []).map((e) => ({ what: e.what, hours: String(e.hours) }))); setNote(c.note ?? ""); }
  }
  async function save() {
    setError("");
    const clean = extra.filter((e) => e.what.trim() && Number(e.hours) > 0).map((e) => ({ what: e.what.trim().slice(0, 100), hours: Number(e.hours) }));
    if (!total) return setError("There are no hours for this month yet – no registers in your name and no extra hours.");
    setBusy(true);
    const row = { staff_id: staffId, month: `${month}-01`, register_hours: reg.data ?? 0, extra: clean, note: note.trim() || null, status: "pending" };
    const { error } = editing && editing !== "new"
      ? await supabase.from("staff_hour_claims" as never).update(row as never).eq("id", editing.id)
      : await supabase.from("staff_hour_claims" as never).insert(row as never);
    setBusy(false);
    if (error) return setError(/duplicate|unique/i.test(error.message) ? "You already sent a claim for this month – press “Change” on it below." : err168(error));
    setEditing(null);
    void qc.invalidateQueries({ queryKey: ["staff_hour_claims"] });
  }

  return (
    <Card>
      <CardHeader title="My hours claims" description="Once a month: the hours of the registers you took are added up for you. Add marking, moderation or other approved work. Management approves, and your payslip uses these hours."
        action={!editing ? <Button size="sm" variant="gold" onClick={() => open("new")}><Plus className="h-4 w-4" /> New claim</Button> : undefined} />
      {editing && (
        <div className="space-y-3 border-b border-gold-200 bg-gold-50/50 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Month"><Input type="month" value={month} disabled={editing !== "new"} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
            <Field label="Hours from your registers" hint="Every class register in your name this month (start to end time)."><Input value={reg.isLoading ? "Adding up…" : reg.error ? "—" : `${formatHours(reg.data)} h`} disabled /></Field>
            <Field label="Total claimed"><Input value={`${formatHours(total)} h`} disabled /></Field>
          </div>
          {reg.error && <Alert>{err168(reg.error)}</Alert>}
          <div className="space-y-2">
            <div className="text-sm font-semibold text-slate-700">Extra hours (not on a register)</div>
            {extra.map((e, i) => (
              <div key={i} className="flex gap-2">
                <Input className="flex-1" value={e.what} placeholder="e.g. Marking KM-01 scripts" onChange={(ev) => setExtra(extra.map((x, j) => (j === i ? { ...x, what: ev.target.value } : x)))} />
                <Input className="w-28" type="number" min="0" step="0.25" value={e.hours} placeholder="Hours" onChange={(ev) => setExtra(extra.map((x, j) => (j === i ? { ...x, hours: ev.target.value } : x)))} />
                <button className="text-slate-400 hover:text-red-600" onClick={() => setExtra(extra.filter((_, j) => j !== i))} title="Remove"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => setExtra([...extra, { what: "", hours: "" }])}><Plus className="h-3.5 w-3.5" /> Add extra hours</Button>
          </div>
          <Field label="Note to Management (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2"><Button variant="gold" onClick={save} loading={busy}>Send claim</Button><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></div>
        </div>
      )}
      {claims.isLoading ? <Spinner /> : claims.error ? <div className="p-4"><Alert>{err168(claims.error)}</Alert></div>
        : !claims.data?.length ? <EmptyState icon={<Clock className="h-6 w-6" />} title="No claims yet" description="Send one at the end of each month." />
        : <ul className="divide-y divide-slate-100">{claims.data.map((c) => <ClaimRow key={c.id} c={c} onEdit={() => open(c)} />)}</ul>}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Management side
// ---------------------------------------------------------------------
/** Management: days worked added by hand (e.g. before the system) and leave already taken, for the leave balance. */
function WorkedDaysCard({ staffId }: { staffId: string }) {
  const qc = useQueryClient();
  const year0 = new Date().getFullYear();
  const list = useQuery({
    queryKey: ["staff_worked_days", staffId],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_worked_days" as never).select("*").eq("staff_id", staffId).order("year", { ascending: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as { id: string; year: number; days: number; note: string | null; created_at: string }[];
    },
  });
  const [mode, setMode] = useState<"" | "days" | "leave">("");
  const [f, setF] = useState({ year: String(year0), days: "", note: "", leave_type: "annual", start_date: "", end_date: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = () => { ["staff_worked_days", "leave_earned", "leave_taken", "staff_leave"].forEach((k) => void qc.invalidateQueries({ queryKey: [k] })); };
  const err170 = (e: unknown) => { const m = String((e as { message?: string })?.message ?? e); return /staff_worked_days|leave_earned/i.test(m) && /does not exist|schema cache|could not find/i.test(m) ? "Run database update 170 in Supabase first." : err168(e); };

  async function save() {
    setError("");
    const days = Number(f.days);
    if (!days) return setError("How many days?");
    setBusy(true);
    const { error } = mode === "days"
      ? await supabase.from("staff_worked_days" as never).insert({ staff_id: staffId, year: Number(f.year), days, note: f.note.trim() || null } as never)
      : await supabase.from("staff_leave" as never).insert({ staff_id: staffId, leave_type: f.leave_type, start_date: f.start_date, end_date: f.end_date || f.start_date, days, status: "approved", reason: f.note.trim() || "Recorded by Management (leave taken earlier)" } as never);
    setBusy(false);
    if (error) return setError(err170(error));
    setMode(""); setF({ ...f, days: "", note: "", start_date: "", end_date: "" }); refresh();
  }
  async function remove(id: string) {
    if (!confirm("Remove these days?")) return;
    const { error } = await supabase.from("staff_worked_days" as never).delete().eq("id", id);
    if (error) return alert(err170(error));
    refresh();
  }
  return (
    <Card>
      <CardHeader title="Days worked for leave" description="Annual leave = 1 day for every 16 days worked. Days are counted automatically from the class registers they took and the staff work register. Add days worked before the system, or leave already taken, by hand."
        action={!mode ? <div className="flex gap-2"><Button size="sm" variant="gold" onClick={() => setMode("days")}><Plus className="h-4 w-4" /> Add days worked</Button><Button size="sm" variant="outline" onClick={() => setMode("leave")}>Record leave already taken</Button></div> : undefined} />
      {mode && (
        <div className="space-y-3 border-y border-gold-200 bg-gold-50/50 p-5">
          {mode === "days" ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Year"><Input type="number" min="2000" max="2100" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} /></Field>
              <Field label="Days worked" hint="Use a minus to correct, e.g. -2."><Input type="number" step="0.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
              <Field label="Note" className="sm:col-span-2"><Input value={f.note} placeholder="e.g. Jan – Oct 2026, before the system" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-5">
              <Field label="Type"><Select value={f.leave_type} onChange={(e) => setF({ ...f, leave_type: e.target.value })}>{Object.entries(LEAVE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="First day"><Input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value, days: f.days || String(weekdays(e.target.value, f.end_date || e.target.value) || "") })} /></Field>
              <Field label="Last day"><Input type="date" value={f.end_date} min={f.start_date} onChange={(e) => setF({ ...f, end_date: e.target.value, days: String(weekdays(f.start_date, e.target.value) || f.days) })} /></Field>
              <Field label="Working days"><Input type="number" step="0.5" min="0.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
              <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            </div>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2"><Button variant="gold" loading={busy} disabled={mode === "leave" && !f.start_date} onClick={save}>Save</Button><Button variant="ghost" onClick={() => setMode("")}>Cancel</Button></div>
        </div>
      )}
      {list.isLoading ? <Spinner /> : list.error ? <div className="p-4"><Alert>{err170(list.error)}</Alert></div>
        : !list.data?.length ? <p className="px-5 py-4 text-sm text-slate-500">No days added by hand – only the registers are counted.</p>
        : <ul className="divide-y divide-slate-100">{list.data.map((w) => (
            <li key={w.id} className="flex items-center justify-between px-5 py-2 text-sm">
              <span><strong>{w.year}</strong> · {Number(w.days) > 0 ? "+" : ""}{Number(w.days)} days worked{w.note ? ` – ${w.note}` : ""} <span className="text-xs text-slate-400">added {formatDate(w.created_at)}</span></span>
              <button className="text-slate-400 hover:text-red-600" title="Remove" onClick={() => remove(w.id)}><Trash2 className="h-4 w-4" /></button>
            </li>))}</ul>}
    </Card>
  );
}

export function StaffLeaveClaimsCards({ staffId }: { staffId?: string }) {
  const [status, setStatus] = useState(staffId ? "" : "pending");
  const leave = useLeave(staffId, status || undefined);
  const claims = useClaims(staffId, status || undefined);
  const staff = useStaff();
  const name = (id: string) => { const s = staff.data?.find((x) => x.id === id); return s ? `${s.first_names} ${s.surname}` : "Staff member"; };
  const filter = (
    <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
      <option value="pending">Waiting for you</option><option value="approved">Approved</option><option value="declined">Declined</option><option value="">All</option>
    </Select>
  );
  return (
    <div className="space-y-6">
      {staffId && <Card><CardHeader title="Leave days left" /><LeaveBalance staffId={staffId} /></Card>}
      {staffId && <WorkedDaysCard staffId={staffId} />}
      <Card>
        <CardHeader title={`Leave requests${!staffId && leave.data ? ` · ${leave.data.length}` : ""}`} action={filter} />
        {leave.isLoading ? <Spinner /> : leave.error ? <div className="p-4"><Alert>{err168(leave.error)}</Alert></div>
          : !leave.data?.length ? <EmptyState icon={<CalendarOff className="h-6 w-6" />} title="Nothing here" />
          : <ul className="divide-y divide-slate-100">{leave.data.map((l) => <LeaveRow key={l.id} l={l} manage staffName={staffId ? undefined : name(l.staff_id)} />)}</ul>}
      </Card>
      <Card>
        <CardHeader title={`Hours claims${!staffId && claims.data ? ` · ${claims.data.length}` : ""}`} description="Approved hours are used on the payslip (Hours & payslips → New payslip)." />
        {claims.isLoading ? <Spinner /> : claims.error ? <div className="p-4"><Alert>{err168(claims.error)}</Alert></div>
          : !claims.data?.length ? <EmptyState icon={<Clock className="h-6 w-6" />} title="Nothing here" />
          : <ul className="divide-y divide-slate-100">{claims.data.map((c) => <ClaimRow key={c.id} c={c} manage staffName={staffId ? undefined : name(c.staff_id)} />)}</ul>}
      </Card>
    </div>
  );
}

export default function StaffRequests() {
  return (
    <div className="space-y-6">
      <PageHeader title="Staff leave & hours claims" description="Approve or decline leave and monthly hours claims. The staff member gets a notification." />
      <StaffLeaveClaimsCards />
    </div>
  );
}
