import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ClipboardList, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useGroups, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { TimetableSlot } from "@/lib/types";
import { cn, formatDate, friendlyError, MODULE_TYPE_LABELS, shortTime } from "@/lib/utils";

export const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const todayIso = () => new Date().toISOString().slice(0, 10);
/** 1 = Monday … 7 = Sunday */
const isoDay = (iso: string) => ((new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = (iso: string) => addDays(iso, 1 - isoDay(iso));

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
          {(modules.data ?? []).filter((m) => m.is_active).map((m) => <option key={m.id} value={m.id}>{MODULE_TYPE_LABELS[m.module_type].short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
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
// Page
// ---------------------------------------------------------------------
type View = "class" | "facilitator" | "venue";

export default function Timetable() {
  const { isAdmin, session } = useAuth();
  const queryClient = useQueryClient();
  const groups = useGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const slots = useTimetable();
  const [view, setView] = useState<View>(isAdmin ? "class" : "facilitator");
  const [key, setKey] = useState<string>(isAdmin ? "" : session?.user.id ?? "");
  const [week, setWeek] = useState(mondayOf(todayIso()));
  const [editing, setEditing] = useState<TimetableSlot | "new" | null>(null);
  const [error, setError] = useState("");
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);

  const venues = useMemo(() => [...new Set((slots.data ?? []).map((s) => s.venue?.trim()).filter(Boolean) as string[])].sort(), [slots.data]);
  const options = view === "class" ? (groups.data ?? []).filter((g) => g.is_active).map((g) => ({ id: g.id, name: g.name }))
    : view === "facilitator" ? (facilitators.data ?? []).map((p) => ({ id: p.id, name: p.full_name || p.email || "Facilitator" }))
    : venues.map((v) => ({ id: v, name: v }));

  // Pick the first option when switching view.
  useEffect(() => {
    if (!options.length) return;
    if (!options.some((o) => o.id === key)) setKey(options[0].id);
  }, [view, options, key]);

  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const shown = (slots.data ?? []).filter((s) =>
    (view === "class" ? s.group_id === key : view === "facilitator" ? s.facilitator_id === key : (s.venue ?? "").trim().toLowerCase() === key.toLowerCase()));
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || shown.some((s) => s.day_of_week === d));
  const weeklyHours = shown.filter((s) => activeOn(s, weekDates[s.day_of_week - 1]))
    .reduce((sum, s) => sum + (Number(s.end_time.slice(0, 2)) * 60 + Number(s.end_time.slice(3, 5)) - Number(s.start_time.slice(0, 2)) * 60 - Number(s.start_time.slice(3, 5))) / 60, 0);

  async function remove(s: TimetableSlot) {
    if (!confirm(`Remove this ${DAY_NAMES[s.day_of_week]} ${shortTime(s.start_time)}–${shortTime(s.end_time)} period from the timetable?`)) return;
    const { error } = await supabase.from("timetable_slots").delete().eq("id", s.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["timetable_slots"] });
  }

  const title = options.find((o) => o.id === key)?.name ?? "";

  return (
    <div className="space-y-6">
      <PageHeader title="Timetable Management" description="Weekly timetable per class, facilitator and venue. Double bookings are refused automatically."
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            {isAdmin && <Button variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add period</Button>}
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
        <div className="flex items-center gap-2 text-sm text-slate-600">
          Week of
          <Input type="date" className="w-auto" value={week} onChange={(e) => e.target.value && setWeek(mondayOf(e.target.value))} />
          <Button size="sm" variant="outline" onClick={() => setWeek(mondayOf(todayIso()))}>This week</Button>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      <Card>
        <CardHeader title={title ? `${title} – week of ${formatDate(week)}` : "Timetable"}
          description={`${shown.length} weekly period${shown.length === 1 ? "" : "s"} · ${Math.round(weeklyHours * 10) / 10} hours this week`} />
        {editing && (
          <SlotForm slot={editing === "new" ? null : editing} venues={venues} onDone={() => setEditing(null)}
            defaults={view === "class" ? { group_id: key } : view === "facilitator" ? { facilitator_id: key } : {}} />
        )}
        {slots.isLoading ? <Spinner /> : slots.error ? (
          <div className="p-4"><Alert>{friendlyError(slots.error)} – if this mentions “timetable_slots”, run migration 018 in Supabase first.</Alert></div>
        ) : !shown.length ? (
          <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="No periods yet" description={isAdmin ? "Click “Add period” to build the timetable. You can add the same period to several days at once." : "Nothing is timetabled for you yet."} />
        ) : (
          <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-5 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none">
            {days.map((d) => {
              const date = weekDates[d - 1];
              const list = shown.filter((s) => s.day_of_week === d).sort((a, b) => a.start_time.localeCompare(b.start_time));
              const isToday = date === todayIso();
              return (
                <div key={d} className={cn("min-h-[8rem] bg-white p-3", isToday && "bg-gold-50")}>
                  <div className="mb-2">
                    <div className="font-semibold text-brand-900">{DAY_NAMES[d]}{isToday && <span className="ml-2 text-xs font-medium text-gold-700">Today</span>}</div>
                    <div className="text-xs text-slate-500">{formatDate(date)}</div>
                  </div>
                  <div className="space-y-2">
                    {!list.length && <div className="text-xs text-slate-400">—</div>}
                    {list.map((s) => {
                      const running = activeOn(s, date);
                      const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
                      return (
                        <div key={s.id} className={cn("break-inside-avoid rounded-lg border p-2 text-xs", running ? "border-brand-200 bg-brand-50" : "border-dashed border-slate-200 bg-slate-50 opacity-60")}>
                          <div className="font-semibold text-brand-900">{shortTime(s.start_time)}–{shortTime(s.end_time)}</div>
                          <div className="text-slate-800">{m ? <><Badge tone="green">{MODULE_TYPE_LABELS[m.module_type].short}</Badge> {m.code ?? m.title}</> : "General"}</div>
                          {view !== "class" && <div className="text-slate-600">{groupMap.get(s.group_id)?.name}</div>}
                          {view !== "facilitator" && <div className="text-slate-600">{facMap.get(s.facilitator_id ?? "")?.full_name ?? (s.facilitator_id ? "Facilitator" : "No facilitator")}</div>}
                          {view !== "venue" && s.venue && <div className="text-slate-500">{s.venue}</div>}
                          {s.notes && <div className="text-slate-500 italic">{s.notes}</div>}
                          {!running && <div className="text-slate-500">Not running this week{s.valid_from ? ` (from ${formatDate(s.valid_from)})` : ""}</div>}
                          <div className="mt-1 flex flex-wrap gap-1 print:hidden">
                            {running && isToday && (
                              <Link to={`/attendance/new?group=${s.group_id}&module=${s.module_id ?? ""}&start=${shortTime(s.start_time)}&end=${shortTime(s.end_time)}&venue=${encodeURIComponent(s.venue ?? "")}`}>
                                <Button size="sm" variant="gold" className="h-7 px-2 text-xs"><ClipboardList className="h-3.5 w-3.5" /> Take register</Button>
                              </Link>
                            )}
                            {isAdmin && <button onClick={() => setEditing(s)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-brand-700" title="Edit"><Pencil className="h-3.5 w-3.5" /></button>}
                            {isAdmin && <button onClick={() => remove(s)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-red-600" title="Remove"><Trash2 className="h-3.5 w-3.5" /></button>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
