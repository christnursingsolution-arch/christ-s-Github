import { usePrintLog } from "@/lib/activity";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Flag, Pencil, Plus, Printer, Search, Send, Trash2, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea, type BadgeTone } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useGroups, useModules } from "@/hooks/useReferenceData";
import { sendTimetableEmail, supabase } from "@/lib/supabase";
import type { TimetableEvent, TimetableEventKind, TimetableSlot } from "@/lib/types";
import { cn, formatDate, friendlyError, shortTime, moduleLabel } from "@/lib/utils";

export const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const todayIso = () => new Date().toISOString().slice(0, 10);
/** 1 = Monday … 7 = Sunday */
const isoDay = (iso: string) => ((new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = (iso: string) => addDays(iso, 1 - isoDay(iso));
const monthStart = (iso: string) => iso.slice(0, 8) + "01";
const monthEnd = (iso: string) => { const d = new Date(monthStart(iso) + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const addMonths = (iso: string, n: number) => { const d = new Date(monthStart(iso) + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const monthName = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const EVENT_KIND_LABELS: Record<TimetableEventKind, { label: string; tone: BadgeTone; box: string }> = {
  event: { label: "Event", tone: "blue", box: "border-sky-200 bg-sky-50" },
  assessment: { label: "Assessment", tone: "gold", box: "border-gold-300 bg-gold-50" },
  practical: { label: "Practical", tone: "green", box: "border-brand-300 bg-brand-100/60" },
  no_class: { label: "No class", tone: "red", box: "border-red-200 bg-red-50" },
};

export function useTimetable(groupId?: string | null, enabled = true) {
  return useQuery({
    queryKey: ["timetable_slots", groupId ?? "all"],
    enabled,
    queryFn: async () => {
      let q = supabase.from("timetable_slots").select("*").order("day_of_week").order("start_time");
      if (groupId) q = q.eq("group_id", groupId);
      const { data, error } = await q;
      if (error) throw error;
      return data as TimetableSlot[];
    },
  });
}

/** One-off dated events (tests, outings, public holidays …). */
export function useTimetableEvents(enabled = true) {
  return useQuery({
    queryKey: ["timetable_events"],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("timetable_events").select("*").order("event_date").order("start_time");
      if (error) throw error;
      return data as TimetableEvent[];
    },
  });
}

/** Is a "No class" event cancelling this class period on this date? */
export const cancelledBy = (s: TimetableSlot, iso: string, events: TimetableEvent[]) =>
  events.find((e) => e.kind === "no_class" && e.event_date === iso && (!e.group_id || e.group_id === s.group_id));

/** Is the period running on this date (its from / until dates)? */
export const activeOn = (s: TimetableSlot, iso: string) => (!s.valid_from || s.valid_from <= iso) && (!s.valid_to || s.valid_to >= iso);

// ---------------------------------------------------------------------
// Add / edit a period
// ---------------------------------------------------------------------
function SlotForm({ slot, venues, defaults, onDone }: { slot: TimetableSlot | null; venues: string[]; defaults: { group_id?: string; facilitator_id?: string }; onDone: () => void }) {
  const queryClient = useQueryClient();
  const groups = useGroups();
  const facilitators = useFacilitators();
  const [f, setF] = useState({
    group_id: slot?.group_id ?? defaults.group_id ?? "", module_id: slot?.module_id ?? "", facilitator_id: slot?.facilitator_id ?? defaults.facilitator_id ?? "",
    start_time: slot ? shortTime(slot.start_time) : "08:00", end_time: slot ? shortTime(slot.end_time) : "10:00", venue: slot?.venue ?? "",
    valid_from: slot?.valid_from ?? "", valid_to: slot?.valid_to ?? "", notes: slot?.notes ?? "",
  });
  const [days, setDays] = useState<number[]>(slot ? [slot.day_of_week] : [1]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const group = groups.data?.find((g) => g.id === f.group_id);
  const modules = useModules(group?.qualification_id ?? null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Default the period dates to the class's start and end dates.
  useEffect(() => {
    if (!slot && group) setF((x) => ({ ...x, valid_from: x.valid_from || group.start_date || "", valid_to: x.valid_to || group.end_date || "" }));
  }, [group, slot]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!days.length) return setError("Choose at least one day.");
    if (f.end_time <= f.start_time) return setError("The end time must be after the start time.");
    setSaving(true);
    setError("");
    const base = {
      group_id: f.group_id, module_id: f.module_id || null, facilitator_id: f.facilitator_id || null, start_time: f.start_time, end_time: f.end_time,
      venue: f.venue.trim() || null, valid_from: f.valid_from || null, valid_to: f.valid_to || null, notes: f.notes.trim() || null,
    };
    try {
      if (slot) {
        const { error } = await supabase.from("timetable_slots").update({ ...base, day_of_week: days[0] } as never).eq("id", slot.id);
        if (error) throw error;
      } else {
        // One day at a time, so a clash names the day it happened on.
        for (const d of [...days].sort()) {
          const { error } = await supabase.from("timetable_slots").insert({ ...base, day_of_week: d } as never);
          if (error) throw new Error(`${DAY_NAMES[d]}: ${friendlyError(error)}`);
        }
      }
      queryClient.invalidateQueries({ queryKey: ["timetable_slots"] });
      onDone();
    } catch (err) {
      queryClient.invalidateQueries({ queryKey: ["timetable_slots"] });
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
      <Field label="Class" required>
        <Select value={f.group_id} onChange={(e) => setF((x) => ({ ...x, group_id: e.target.value, module_id: "" }))} required>
          <option value="">Select a class…</option>
          {groups.data?.filter((g) => g.is_active || g.id === f.group_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </Field>
      <Field label="Module">
        <Select value={f.module_id} onChange={set("module_id")} disabled={!f.group_id}>
          <option value="">General / not module-specific</option>
          {(modules.data ?? []).filter((m) => m.is_active).map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
        </Select>
      </Field>
      <Field label="Facilitator">
        <Select value={f.facilitator_id} onChange={set("facilitator_id")}>
          <option value="">Not assigned</option>
          {facilitators.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
        </Select>
      </Field>
      <Field label="Venue">
        <Input list="timetable-venues" value={f.venue} onChange={set("venue")} placeholder="e.g. Classroom 1 / Practical room" />
        <datalist id="timetable-venues">{venues.map((v) => <option key={v} value={v} />)}</datalist>
      </Field>
      <div className="sm:col-span-2 lg:col-span-4">
        <div className="mb-2 text-sm font-medium text-slate-700">{slot ? "Day" : "Day(s)"} <span className="text-red-600">*</span></div>
        <div className="flex flex-wrap gap-1">
          {DAY_NAMES.slice(1).map((name, i) => {
            const d = i + 1;
            const on = days.includes(d);
            return (
              <button key={d} type="button" onClick={() => setDays((x) => (slot ? [d] : on ? x.filter((y) => y !== d) : [...x, d]))}
                className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold", on ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}>
                {name.slice(0, 3)}
              </button>
            );
          })}
        </div>
      </div>
      <Field label="Start" required><Input type="time" value={f.start_time} onChange={set("start_time")} required /></Field>
      <Field label="End" required><Input type="time" value={f.end_time} onChange={set("end_time")} required /></Field>
      <Field label="From" hint="Leave empty for no start date."><Input type="date" value={f.valid_from} onChange={set("valid_from")} /></Field>
      <Field label="Until" hint="Leave empty to keep running."><Input type="date" value={f.valid_to} onChange={set("valid_to")} /></Field>
      <Field label="Notes" className="sm:col-span-2 lg:col-span-4"><Input value={f.notes} onChange={set("notes")} placeholder="e.g. Bring uniform for practical" /></Field>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={saving}>{slot ? "Save period" : days.length > 1 ? `Add ${days.length} periods` : "Add period"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}


// ---------------------------------------------------------------------
// Add / edit a one-off event
// ---------------------------------------------------------------------
function EventForm({ event, venues, defaults, onDone }: { event: TimetableEvent | null; venues: string[]; defaults: { group_id?: string; facilitator_id?: string; event_date: string }; onDone: () => void }) {
  const queryClient = useQueryClient();
  const groups = useGroups();
  const facilitators = useFacilitators();
  const [f, setF] = useState({
    title: event?.title ?? "", kind: (event?.kind ?? "event") as TimetableEventKind, group_id: event ? event.group_id ?? "" : defaults.group_id ?? "",
    event_date: event?.event_date ?? defaults.event_date, start_time: event?.start_time ? shortTime(event.start_time) : "", end_time: event?.end_time ? shortTime(event.end_time) : "",
    venue: event?.venue ?? "", facilitator_id: event?.facilitator_id ?? defaults.facilitator_id ?? "", notes: event?.notes ?? "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (f.start_time && f.end_time && f.end_time <= f.start_time) return setError("The end time must be after the start time.");
    setSaving(true);
    setError("");
    const row = {
      title: f.title.trim(), kind: f.kind, group_id: f.group_id || null, event_date: f.event_date, start_time: f.start_time || null, end_time: f.start_time ? f.end_time || null : null,
      venue: f.venue.trim() || null, facilitator_id: f.facilitator_id || null, notes: f.notes.trim() || null,
    };
    const { error } = event
      ? await supabase.from("timetable_events").update(row as never).eq("id", event.id)
      : await supabase.from("timetable_events").insert(row as never);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["timetable_events"] });
    onDone();
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-gold-50/50 p-5 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
      <Field label="What" required className="sm:col-span-2">
        <Input value={f.title} onChange={set("title")} required placeholder="e.g. Orientation, Module 1 test, Public holiday" />
      </Field>
      <Field label="Type" required>
        <Select value={f.kind} onChange={set("kind")}>
          {(Object.keys(EVENT_KIND_LABELS) as TimetableEventKind[]).map((k) => <option key={k} value={k}>{EVENT_KIND_LABELS[k].label}{k === "no_class" ? " (cancels classes that day)" : ""}</option>)}
        </Select>
      </Field>
      <Field label="Class">
        <Select value={f.group_id} onChange={set("group_id")}>
          <option value="">All classes</option>
          {groups.data?.filter((g) => g.is_active || g.id === f.group_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </Field>
      <Field label="Date" required><Input type="date" value={f.event_date} onChange={set("event_date")} required /></Field>
      <Field label="Start" hint="Leave empty for all day."><Input type="time" value={f.start_time} onChange={set("start_time")} /></Field>
      <Field label="End"><Input type="time" value={f.end_time} onChange={set("end_time")} disabled={!f.start_time} /></Field>
      <Field label="Venue">
        <Input list="timetable-venues-ev" value={f.venue} onChange={set("venue")} />
        <datalist id="timetable-venues-ev">{venues.map((v) => <option key={v} value={v} />)}</datalist>
      </Field>
      <Field label="Facilitator">
        <Select value={f.facilitator_id} onChange={set("facilitator_id")}>
          <option value="">None</option>
          {facilitators.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
        </Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Input value={f.notes} onChange={set("notes")} placeholder="e.g. Bring your ID and a black pen" /></Field>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={saving}>{event ? "Save event" : "Add event"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Email the timetable to a class
// ---------------------------------------------------------------------
interface PickStudent { id: string; first_names: string; surname: string; student_number: string | null; email: string | null; group_id: string | null }

/** Search learners already in the system and pick them one by one. */
function StudentPicker({ picked, setPicked }: { picked: PickStudent[]; setPicked: (p: PickStudent[]) => void }) {
  const [term, setTerm] = useState("");
  const all = useQuery({
    queryKey: ["timetable-student-picker"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number, email, group_id, status").neq("status", "withdrawn").order("first_names");
      if (error) throw error;
      return data as unknown as PickStudent[];
    },
  });
  const t = term.trim().toLowerCase();
  const matches = !t ? [] : (all.data ?? []).filter((x) => !picked.some((p) => p.id === x.id)
    && [`${x.first_names} ${x.surname}`, x.student_number, x.email].some((v) => v?.toLowerCase().includes(t))).slice(0, 8);
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input className="pl-9" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search a learner by name, student number or email…" />
      </div>
      {matches.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
          {matches.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => { setPicked([...picked, x]); setTerm(""); }} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-brand-50">
                <span><strong>{x.first_names} {x.surname}</strong> <span className="text-xs text-slate-500">{x.student_number}</span></span>
                <span className={cn("text-xs", x.email ? "text-slate-500" : "text-red-600")}>{x.email || "no email on file"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {t && !matches.length && !all.isLoading && <p className="text-xs text-slate-500">No learner found – you can type their email address in the box below instead.</p>}
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {picked.map((x) => (
            <span key={x.id} className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs", x.email ? "bg-brand-100 text-brand-900" : "bg-red-100 text-red-800")}>
              {x.first_names} {x.surname}{!x.email && " (no email)"}
              <button type="button" onClick={() => setPicked(picked.filter((p) => p.id !== x.id))} aria-label="Remove"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function SendForm({ defaults, onDone }: { defaults: { group_id: string; period: "week" | "month"; start: string }; onDone: () => void }) {
  const groups = useGroups();
  const [f, setF] = useState({ ...defaults, to_learners: true, to_facilitators: true, message: "" });
  const [individual, setIndividual] = useState(false);
  const [picked, setPicked] = useState<PickStudent[]>([]);
  const [emails, setEmails] = useState("");
  const typed = emails.split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  const pickedWithEmail = picked.filter((p) => p.email);
  // Picking a learner whose class is different: offer their own class.
  const otherClass = individual && picked.length === 1 && picked[0].group_id && picked[0].group_id !== f.group_id ? picked[0].group_id : null;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const from = f.period === "week" ? mondayOf(f.start) : monthStart(f.start);
  const to = f.period === "week" ? addDays(from, 6) : monthEnd(f.start);
  const group = groups.data?.find((g) => g.id === f.group_id);

  async function send(e: FormEvent) {
    e.preventDefault();
    const people = individual ? pickedWithEmail.length + typed.length : 0;
    const classWide = !individual && (f.to_learners || f.to_facilitators);
    if (!classWide && !people) return setMsg({ tone: "red", text: individual ? "Pick a learner or type an email address." : "Tick learners and / or facilitators." });
    const who = individual
      ? [...pickedWithEmail.map((p) => `${p.first_names} ${p.surname}`), ...typed].join(", ")
      : `its ${[f.to_learners && "learners", f.to_facilitators && "facilitators"].filter(Boolean).join(" and ")}`;
    if (!confirm(`Email the ${f.period === "week" ? "weekly" : "monthly"} timetable of ${group?.name ?? "this class"} (${formatDate(from)} – ${formatDate(to)}) to ${who}?`)) return;
    setBusy(true);
    setMsg(null);
    const r = await sendTimetableEmail({
      group_id: f.group_id, period: f.period, start: f.start, message: f.message,
      to_learners: !individual && f.to_learners, to_facilitators: !individual && f.to_facilitators,
      ...(individual ? { student_ids: pickedWithEmail.map((p) => p.id), emails: typed.join(",") } : {}),
    });
    setBusy(false);
    setMsg({ tone: r.ok ? "green" : "red", text: r.message });
  }

  return (
    <form onSubmit={send} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
      <Field label="Class" required>
        <Select value={f.group_id} onChange={(e) => setF((x) => ({ ...x, group_id: e.target.value }))} required>
          <option value="">Select a class…</option>
          {groups.data?.filter((g) => g.is_active || g.id === f.group_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </Field>
      <Field label="Timetable for">
        <Select value={f.period} onChange={(e) => setF((x) => ({ ...x, period: e.target.value as "week" | "month" }))}>
          <option value="week">A week</option>
          <option value="month">A month</option>
        </Select>
      </Field>
      <Field label={f.period === "week" ? "Any day in the week" : "Any day in the month"} hint={`${formatDate(from)} – ${formatDate(to)}`}>
        <Input type="date" value={f.start} onChange={(e) => e.target.value && setF((x) => ({ ...x, start: e.target.value }))} required />
      </Field>
      <div>
        <div className="mb-2 text-sm font-medium text-slate-700">Send to</div>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="tt-who" checked={!individual} onChange={() => setIndividual(false)} /> The whole class</label>
        {!individual && (
          <div className="ml-6 mt-1 space-y-1">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.to_learners} onChange={(e) => setF((x) => ({ ...x, to_learners: e.target.checked }))} /> Learners of the class</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.to_facilitators} onChange={(e) => setF((x) => ({ ...x, to_facilitators: e.target.checked }))} /> Its facilitators</label>
          </div>
        )}
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="radio" name="tt-who" checked={individual} onChange={() => setIndividual(true)} /> Individual learners / email addresses</label>
      </div>
      {individual && (
        <div className="space-y-3 rounded-xl border border-brand-200 bg-white p-4 sm:col-span-2 lg:col-span-4">
          <Field label="Learners in the system"><StudentPicker picked={picked} setPicked={setPicked} /></Field>
          {otherClass && (
            <Alert tone="gold">
              {picked[0].first_names} is in another class ({groups.data?.find((g) => g.id === otherClass)?.name ?? "another class"}).{" "}
              <button type="button" className="font-semibold underline" onClick={() => setF((x) => ({ ...x, group_id: otherClass }))}>Use their class's timetable</button>
            </Alert>
          )}
          <Field label="Or type email addresses" hint="For someone not in the system yet. Separate several addresses with commas.">
            <Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="e.g. learner@gmail.com" />
          </Field>
          <p className="text-xs text-slate-500">They get the timetable of the class chosen above{group ? ` (${group.name})` : ""}. {pickedWithEmail.length + typed.length > 0 && <strong>{pickedWithEmail.length + typed.length} recipient{pickedWithEmail.length + typed.length === 1 ? "" : "s"}.</strong>}</p>
        </div>
      )}
      <Field label="Message (optional)" className="sm:col-span-2 lg:col-span-4">
        <Textarea rows={2} value={f.message} onChange={(e) => setF((x) => ({ ...x, message: e.target.value }))} placeholder="e.g. Please note there is no class on Wednesday because of the public holiday." />
      </Field>
      {msg && <div className="sm:col-span-2 lg:col-span-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={busy} disabled={!f.group_id}><Send className="h-4 w-4" /> Send timetable</Button>
        <Button type="button" variant="outline" onClick={onDone}>Close</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
type View = "class" | "facilitator" | "venue";
type Layout = "week" | "month";

export default function Timetable() {
  const { isAdmin, session } = useAuth();
  const queryClient = useQueryClient();
  const groups = useGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const slots = useTimetable();
  const eventsQ = useTimetableEvents();
  const [view, setView] = useState<View>(isAdmin ? "class" : "facilitator");
  const [layout, setLayout] = useState<Layout>("week");
  const [key, setKey] = useState<string>(isAdmin ? "" : session?.user.id ?? "");
  const [anchor, setAnchor] = useState(todayIso());
  const [editing, setEditing] = useState<TimetableSlot | "new" | null>(null);
  const [editingEvent, setEditingEvent] = useState<TimetableEvent | "new" | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);
  const allEvents = eventsQ.data ?? [];

  const venues = useMemo(() => [...new Set([...(slots.data ?? []).map((s) => s.venue?.trim()), ...allEvents.map((e) => e.venue?.trim())].filter(Boolean) as string[])].sort(), [slots.data, allEvents]);
  const options = view === "class" ? (groups.data ?? []).filter((g) => g.is_active).map((g) => ({ id: g.id, name: g.name }))
    : view === "facilitator" ? (facilitators.data ?? []).map((p) => ({ id: p.id, name: p.full_name || p.email || "Facilitator" }))
    : venues.map((v) => ({ id: v, name: v }));

  const shownName = options.find((o) => o.id === key)?.name;
  usePrintLog(shownName ? { type: "timetable", id: null, label: `${shownName} – ${layout === "week" ? "week" : "month"} of ${formatDate(anchor)}` } : null);

  // Pick the first option when switching view.
  useEffect(() => {
    if (!options.length) return;
    if (!options.some((o) => o.id === key)) setKey(options[0].id);
  }, [view, options, key]);

  const shown = (slots.data ?? []).filter((s) =>
    (view === "class" ? s.group_id === key : view === "facilitator" ? s.facilitator_id === key : (s.venue ?? "").trim().toLowerCase() === key.toLowerCase()));
  const shownGroups = new Set(shown.map((s) => s.group_id));
  // Events for this class (or all classes); for a facilitator: theirs, or for the classes they teach; for a venue: held there.
  const events = allEvents.filter((e) =>
    view === "class" ? !e.group_id || e.group_id === key
      : view === "facilitator" ? e.facilitator_id === key || (e.group_id ? shownGroups.has(e.group_id) : e.kind === "no_class")
      : (e.venue ?? "").trim().toLowerCase() === key.toLowerCase() || (!e.group_id && e.kind === "no_class"));

  const week = mondayOf(anchor);
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const period = layout === "week" ? { from: week, to: addDays(week, 6) } : { from: monthStart(anchor), to: monthEnd(anchor) };
  const periodEvents = events.filter((e) => e.event_date >= period.from && e.event_date <= period.to);

  /** Everything on one date: running periods (and cancelled ones) plus events, by time. */
  const itemsOn = (iso: string) => {
    const list: ({ type: "slot"; s: TimetableSlot; cancelled?: TimetableEvent } | { type: "event"; e: TimetableEvent })[] = [];
    for (const s of shown) if (s.day_of_week === isoDay(iso) && (layout === "week" || activeOn(s, iso))) list.push({ type: "slot", s, cancelled: cancelledBy(s, iso, allEvents) });
    for (const e of periodEvents) if (e.event_date === iso) list.push({ type: "event", e });
    const time = (x: (typeof list)[number]) => (x.type === "slot" ? x.s.start_time : x.e.start_time ?? "00:00");
    return list.sort((a, b) => time(a).localeCompare(time(b)));
  };

  let periodHours = 0;
  for (let d = period.from; d <= period.to; d = addDays(d, 1))
    for (const s of shown) if (s.day_of_week === isoDay(d) && activeOn(s, d) && !cancelledBy(s, d, allEvents)) periodHours += (minutes(s.end_time) - minutes(s.start_time)) / 60;

  async function remove(s: TimetableSlot) {
    if (!confirm(`Remove this ${DAY_NAMES[s.day_of_week]} ${shortTime(s.start_time)}–${shortTime(s.end_time)} period from the timetable?`)) return;
    const { error } = await supabase.from("timetable_slots").delete().eq("id", s.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["timetable_slots"] });
  }
  async function removeEvent(e: TimetableEvent) {
    if (!confirm(`Remove “${e.title}” on ${formatDate(e.event_date)}?`)) return;
    const { error } = await supabase.from("timetable_events").delete().eq("id", e.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["timetable_events"] });
  }

  const title = options.find((o) => o.id === key)?.name ?? "";
  const step = (n: number) => setAnchor(layout === "week" ? addDays(week, 7 * n) : addMonths(anchor, n));
  const openForm = (which: "slot" | "event" | "send") => { setEditing(which === "slot" ? "new" : null); setEditingEvent(which === "event" ? "new" : null); setSending(which === "send"); };

  const slotCard = (s: TimetableSlot, date: string, cancelled?: TimetableEvent) => {
    const running = activeOn(s, date) && !cancelled;
    const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
    const isToday = date === todayIso();
    return (
      <div key={s.id} className={cn("break-inside-avoid rounded-lg border p-2 text-xs", running ? "border-brand-200 bg-brand-50" : "border-dashed border-slate-200 bg-slate-50 opacity-60")}>
        <div className={cn("font-semibold text-brand-900", cancelled && "line-through")}>{shortTime(s.start_time)}–{shortTime(s.end_time)}</div>
        <div className="text-slate-800">{m ? <><Badge tone="green">{moduleLabel(m).short}</Badge> {m.code ?? m.title}</> : "General"}</div>
        {view !== "class" && <div className="text-slate-600">{groupMap.get(s.group_id)?.name}</div>}
        {view !== "facilitator" && <div className="text-slate-600">{facMap.get(s.facilitator_id ?? "")?.full_name ?? (s.facilitator_id ? "Facilitator" : "No facilitator")}</div>}
        {view !== "venue" && s.venue && <div className="text-slate-500">{s.venue}</div>}
        {s.notes && <div className="italic text-slate-500">{s.notes}</div>}
        {cancelled ? <div className="font-medium text-red-700">No class: {cancelled.title}</div>
          : !activeOn(s, date) && <div className="text-slate-500">Not running this week{s.valid_from ? ` (from ${formatDate(s.valid_from)})` : ""}</div>}
        <div className="mt-1 flex flex-wrap gap-1 print:hidden">
          {running && isToday && (
            <Link to={`/attendance/new?group=${s.group_id}&module=${s.module_id ?? ""}&start=${shortTime(s.start_time)}&end=${shortTime(s.end_time)}&venue=${encodeURIComponent(s.venue ?? "")}`}>
              <Button size="sm" variant="gold" className="h-7 px-2 text-xs"><ClipboardList className="h-3.5 w-3.5" /> Take register</Button>
            </Link>
          )}
          {isAdmin && <button onClick={() => { openForm("slot"); setEditing(s); }} className="rounded p-1 text-slate-400 hover:bg-white hover:text-brand-700" title="Edit"><Pencil className="h-3.5 w-3.5" /></button>}
          {isAdmin && <button onClick={() => remove(s)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-red-600" title="Remove"><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      </div>
    );
  };

  const eventCard = (e: TimetableEvent) => {
    const k = EVENT_KIND_LABELS[e.kind];
    return (
      <div key={e.id} className={cn("break-inside-avoid rounded-lg border p-2 text-xs", k.box)}>
        <div className="font-semibold text-brand-900">{e.start_time ? `${shortTime(e.start_time)}${e.end_time ? `–${shortTime(e.end_time)}` : ""}` : "All day"}</div>
        <div className="text-slate-800"><Badge tone={k.tone}>{k.label}</Badge> {e.title}</div>
        <div className="text-slate-600">{e.group_id ? view !== "class" && groupMap.get(e.group_id)?.name : "All classes"}</div>
        {e.facilitator_id && view !== "facilitator" && <div className="text-slate-600">{facMap.get(e.facilitator_id)?.full_name ?? "Facilitator"}</div>}
        {e.venue && view !== "venue" && <div className="text-slate-500">{e.venue}</div>}
        {e.notes && <div className="italic text-slate-500">{e.notes}</div>}
        {isAdmin && (
          <div className="mt-1 flex gap-1 print:hidden">
            <button onClick={() => { openForm("event"); setEditingEvent(e); }} className="rounded p-1 text-slate-400 hover:bg-white hover:text-brand-700" title="Edit"><Pencil className="h-3.5 w-3.5" /></button>
            <button onClick={() => removeEvent(e)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-red-600" title="Remove"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        )}
      </div>
    );
  };

  // Month grid: whole weeks (Monday–Sunday) covering the month.
  const monthCells = (() => {
    const first = mondayOf(monthStart(anchor));
    const last = addDays(mondayOf(monthEnd(anchor)), 6);
    const out: string[] = [];
    for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
    return out;
  })();
  const showWeekend = [6, 7].some((d) => shown.some((s) => s.day_of_week === d) || periodEvents.some((e) => isoDay(e.event_date) === d));
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || showWeekend);
  const nothing = !shown.length && !periodEvents.length;

  return (
    <div className="space-y-6">
      <PageHeader title="Timetable Management" description="Weekly and monthly timetables per class, facilitator and venue, with one-off events. Double bookings are refused automatically."
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            {isAdmin && <Button variant="outline" onClick={() => openForm("send")}><Send className="h-4 w-4" /> Send timetable</Button>}
            {isAdmin && <Button variant="outline" onClick={() => openForm("event")}><Flag className="h-4 w-4" /> Add event</Button>}
            {isAdmin && <Button variant="gold" onClick={() => openForm("slot")}><Plus className="h-4 w-4" /> Add period</Button>}
          </div>
        } />

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(["class", "facilitator", "venue"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", view === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
              {v === "class" ? "By class" : v === "facilitator" ? "By facilitator" : "By venue"}
            </button>
          ))}
        </div>
        <Select className="w-full max-w-xs" value={key} onChange={(e) => setKey(e.target.value)} disabled={!options.length}>
          {!options.length && <option value="">{view === "venue" ? "No venues yet" : "Nothing to show yet"}</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(["week", "month"] as const).map((l) => (
            <button key={l} onClick={() => setLayout(l)} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", layout === l ? "bg-gold-400 text-brand-900" : "text-slate-600 hover:bg-gold-50")}>
              {l === "week" ? "Week" : "Month"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Button size="sm" variant="outline" onClick={() => step(-1)} title={layout === "week" ? "Previous week" : "Previous month"}><ChevronLeft className="h-4 w-4" /></Button>
          {layout === "week" ? (
            <Input type="date" className="w-auto" value={week} onChange={(e) => e.target.value && setAnchor(e.target.value)} title="Any day in the week" />
          ) : (
            <Input type="month" className="w-auto" value={anchor.slice(0, 7)} onChange={(e) => e.target.value && setAnchor(e.target.value + "-01")} />
          )}
          <Button size="sm" variant="outline" onClick={() => step(1)} title={layout === "week" ? "Next week" : "Next month"}><ChevronRight className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => setAnchor(todayIso())}>{layout === "week" ? "This week" : "This month"}</Button>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {eventsQ.error && <Alert tone="gold">Events can’t be loaded yet – run migration 019 in Supabase. ({friendlyError(eventsQ.error)})</Alert>}
      <Card>
        <CardHeader title={title ? `${title} – ${layout === "week" ? `week of ${formatDate(week)}` : monthName(monthStart(anchor))}` : "Timetable"}
          description={`${shown.length} weekly period${shown.length === 1 ? "" : "s"} · ${periodEvents.length} event${periodEvents.length === 1 ? "" : "s"} · ${Math.round(periodHours * 10) / 10} class hours this ${layout}`} />
        {editing && (
          <SlotForm key={editing === "new" ? "new" : editing.id} slot={editing === "new" ? null : editing} venues={venues} onDone={() => setEditing(null)}
            defaults={view === "class" ? { group_id: key } : view === "facilitator" ? { facilitator_id: key } : {}} />
        )}
        {editingEvent && (
          <EventForm key={editingEvent === "new" ? "new" : editingEvent.id} event={editingEvent === "new" ? null : editingEvent} venues={venues} onDone={() => setEditingEvent(null)}
            defaults={{ ...(view === "class" ? { group_id: key } : view === "facilitator" ? { facilitator_id: key } : {}), event_date: layout === "week" ? (weekDates.includes(todayIso()) ? todayIso() : week) : anchor }} />
        )}
        {sending && <SendForm onDone={() => setSending(false)} defaults={{ group_id: view === "class" ? key : "", period: layout, start: layout === "week" ? week : monthStart(anchor) }} />}
        {slots.isLoading ? <Spinner /> : slots.error ? (
          <div className="p-4"><Alert>{friendlyError(slots.error)} – if this mentions “timetable_slots”, run migration 018 in Supabase first.</Alert></div>
        ) : nothing ? (
          <EmptyState icon={<CalendarDays className="h-6 w-6" />} title={`Nothing this ${layout}`} description={isAdmin ? "Click “Add period” for weekly classes (you can add the same period to several days at once), or “Add event” for a test, outing or public holiday." : "Nothing is timetabled for you yet."} />
        ) : layout === "week" ? (
          <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-5 xl:auto-cols-fr xl:grid-flow-col xl:grid-cols-none">
            {days.map((d) => {
              const date = weekDates[d - 1];
              const list = itemsOn(date);
              const isToday = date === todayIso();
              return (
                <div key={d} className={cn("min-h-[8rem] bg-white p-3", isToday && "bg-gold-50")}>
                  <div className="mb-2">
                    <div className="font-semibold text-brand-900">{DAY_NAMES[d]}{isToday && <span className="ml-2 text-xs font-medium text-gold-700">Today</span>}</div>
                    <div className="text-xs text-slate-500">{formatDate(date)}</div>
                  </div>
                  <div className="space-y-2">
                    {!list.length && <div className="text-xs text-slate-400">—</div>}
                    {list.map((x) => (x.type === "slot" ? slotCard(x.s, date, x.cancelled) : eventCard(x.e)))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className={cn("grid min-w-[48rem] gap-px bg-slate-100", showWeekend ? "grid-cols-7" : "grid-cols-5")}>
              {days.map((d) => <div key={d} className="bg-brand-800 px-2 py-1.5 text-center text-xs font-semibold text-white">{DAY_NAMES[d].slice(0, 3)}</div>)}
              {monthCells.filter((iso) => showWeekend || isoDay(iso) <= 5).map((iso) => {
                const inMonth = iso.slice(0, 7) === anchor.slice(0, 7);
                const isToday = iso === todayIso();
                const list = inMonth ? itemsOn(iso) : [];
                return (
                  <div key={iso} className={cn("min-h-[6.5rem] break-inside-avoid bg-white p-1.5", !inMonth && "bg-slate-50", isToday && "bg-gold-50")}>
                    <button onClick={() => { setAnchor(iso); setLayout("week"); }} title="Open this week"
                      className={cn("mb-1 rounded px-1 text-xs font-semibold hover:bg-brand-50", inMonth ? "text-brand-900" : "text-slate-300", isToday && "bg-gold-400 text-brand-900")}>
                      {Number(iso.slice(8))}
                    </button>
                    <div className="space-y-0.5">
                      {list.map((x) => {
                        if (x.type === "event") {
                          const k = EVENT_KIND_LABELS[x.e.kind];
                          return (
                            <button key={x.e.id} onClick={() => isAdmin && (openForm("event"), setEditingEvent(x.e))} title={[k.label, x.e.title, x.e.venue, x.e.notes].filter(Boolean).join(" · ")}
                              className={cn("block w-full truncate rounded border px-1 py-0.5 text-left text-[11px] text-slate-800", k.box)}>
                              {x.e.start_time ? `${shortTime(x.e.start_time)} ` : ""}<strong>{x.e.title}</strong>
                            </button>
                          );
                        }
                        const s = x.s;
                        const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
                        const label = view === "class" ? (m ? m.code ?? m.title : "Class") : groupMap.get(s.group_id)?.name ?? "Class";
                        return (
                          <div key={s.id} title={[`${shortTime(s.start_time)}–${shortTime(s.end_time)}`, m?.title, groupMap.get(s.group_id)?.name, facMap.get(s.facilitator_id ?? "")?.full_name, s.venue].filter(Boolean).join(" · ")}
                            className={cn("truncate rounded px-1 py-0.5 text-[11px]", x.cancelled ? "text-slate-400 line-through" : "bg-brand-50 text-brand-900")}>
                            {shortTime(s.start_time)} {label}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
