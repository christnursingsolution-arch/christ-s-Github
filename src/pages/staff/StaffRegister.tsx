import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Save, Wand2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { StaffDayStatus, StaffTimesheet } from "@/lib/types";
import { cn, formatDate, formatHours, friendlyError, shortTime } from "@/lib/utils";
import { useStaff } from "./staffShared";

interface Row { status: StaffDayStatus | ""; start: string; end: string; breakMin: string; work: string }
const STATUSES: { value: StaffDayStatus; label: string; on: string }[] = [
  { value: "worked", label: "Worked", on: "bg-brand-700 text-white border-brand-700" },
  { value: "absent", label: "Absent", on: "bg-red-600 text-white border-red-600" },
  { value: "leave", label: "Leave", on: "bg-gold-400 text-brand-950 border-gold-400" },
  { value: "sick", label: "Sick", on: "bg-slate-500 text-white border-slate-500" },
];
const empty: Row = { status: "", start: "", end: "", breakMin: "0", work: "" };

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
function hoursOf(r: Row) {
  if (r.status !== "worked" || !r.start || !r.end || r.end <= r.start) return 0;
  return Math.max(0, (toMin(r.end) - toMin(r.start) - Number(r.breakMin || 0)) / 60);
}
const shift = (iso: string, days: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Daily staff register: everyone's hours and what they covered, for one day. */
export default function StaffRegister() {
  const [params, setParams] = useSearchParams();
  const date = params.get("date") || new Date().toISOString().slice(0, 10);
  const staff = useStaff();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const active = (staff.data ?? []).filter((s) => s.is_active);

  const day = useQuery({
    queryKey: ["staff_timesheets", "day", date],
    queryFn: async () => {
      const [{ data: sheets, error }, { data: sessions }] = await Promise.all([
        supabase.from("staff_timesheets").select("*").eq("work_date", date),
        supabase.from("class_sessions").select("facilitator_id, start_time, end_time, content_covered, learner_groups(name), modules(code, title)").eq("session_date", date).order("start_time"),
      ]);
      if (error) throw error;
      return { sheets: (sheets ?? []) as StaffTimesheet[], sessions: (sessions ?? []) as unknown as { facilitator_id: string | null; start_time: string; end_time: string; content_covered: string | null; learner_groups: { name: string } | null; modules: { code: string | null; title: string } | null }[] };
    },
  });

  useEffect(() => {
    if (!day.data) return;
    const by = new Map(day.data.sheets.map((t) => [t.staff_id, t]));
    setRows(Object.fromEntries((staff.data ?? []).map((s) => {
      const t = by.get(s.id);
      return [s.id, t ? { status: t.status, start: shortTime(t.start_time), end: shortTime(t.end_time), breakMin: String(t.break_minutes), work: t.work_done ?? "" } : { ...empty }];
    })));
    setNotice("");
  }, [day.data, staff.data]);

  const set = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...(r[id] ?? empty), ...patch } }));

  /** Fill facilitators' rows from the class registers they took on this day. */
  function fillFromClasses() {
    let filled = 0;
    for (const s of active) {
      if (!s.user_id || rows[s.id]?.status) continue;
      const mine = (day.data?.sessions ?? []).filter((x) => x.facilitator_id === s.user_id);
      if (!mine.length) continue;
      const start = mine.map((x) => shortTime(x.start_time)).sort()[0];
      const end = mine.map((x) => shortTime(x.end_time)).sort().at(-1)!;
      const work = mine.map((x) => [x.learner_groups?.name, x.modules ? (x.modules.code ?? x.modules.title) : null, x.content_covered].filter(Boolean).join(" – ")).join("; ");
      set(s.id, { status: "worked", start, end, breakMin: "0", work });
      filled++;
    }
    setNotice(filled ? `Filled in ${filled} facilitator${filled === 1 ? "" : "s"} from today's class registers. Check the times and click Save register.` : "No class registers for facilitators without an entry on this day.");
  }

  async function save() {
    setError("");
    setNotice("");
    for (const s of active) {
      const r = rows[s.id];
      if (r?.status === "worked" && (!r.start || !r.end || r.end <= r.start)) return setError(`Check the times for ${s.first_names} ${s.surname}: time out must be after time in.`);
    }
    setSaving(true);
    try {
      const upserts = active.filter((s) => rows[s.id]?.status).map((s) => {
        const r = rows[s.id];
        const worked = r.status === "worked";
        return { staff_id: s.id, work_date: date, status: r.status, start_time: worked ? r.start : null, end_time: worked ? r.end : null,
          break_minutes: worked ? Number(r.breakMin || 0) : 0, work_done: r.work.trim() || null };
      });
      if (upserts.length) {
        const { error } = await supabase.from("staff_timesheets").upsert(upserts as never, { onConflict: "staff_id,work_date" });
        if (error) throw error;
      }
      const cleared = active.filter((s) => !rows[s.id]?.status && day.data?.sheets.some((t) => t.staff_id === s.id)).map((s) => s.id);
      if (cleared.length) {
        const { error } = await supabase.from("staff_timesheets").delete().eq("work_date", date).in("staff_id", cleared);
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ["staff_timesheets"] });
      setNotice(`Register saved for ${formatDate(date)}.`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  const total = active.reduce((sum, s) => sum + hoursOf(rows[s.id] ?? empty), 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Staff register" description="Hours worked and what each staff member covered. Used for hourly pay on payslips."
        actions={
          <>
            <Link to="/facilitators"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Staff</Button></Link>
            <Button variant="gold" onClick={save} loading={saving}><Save className="h-4 w-4" /> Save register</Button>
          </>
        } />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setParams({ date: shift(date, -1) })}><ChevronLeft className="h-4 w-4" /></Button>
        <Input type="date" className="w-auto" value={date} onChange={(e) => e.target.value && setParams({ date: e.target.value })} />
        <Button variant="outline" size="sm" onClick={() => setParams({ date: shift(date, 1) })}><ChevronRight className="h-4 w-4" /></Button>
        <span className="ml-2 text-sm font-medium text-slate-700">{formatDate(date)}</span>
        <Button variant="outline" size="sm" className="ml-auto" onClick={fillFromClasses} disabled={!day.data?.sessions.length}><Wand2 className="h-4 w-4" /> Fill from class registers</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="green">{notice}</Alert>}
      <Card>
        <CardHeader title={`${active.length} staff member${active.length === 1 ? "" : "s"}`} description={`Total ${formatHours(total)} hours`} />
        {staff.isLoading || day.isLoading ? <Spinner /> : day.error ? <div className="p-4"><Alert>{friendlyError(day.error)} – if this mentions “staff_timesheets”, run migration 016 in Supabase first.</Alert></div> : !active.length ? (
          <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="No staff yet" description="Add staff members first." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {active.map((s) => {
              const r = rows[s.id] ?? empty;
              const worked = r.status === "worked";
              return (
                <li key={s.id} className="grid gap-3 px-5 py-3 xl:grid-cols-[14rem_auto_1fr] xl:items-start">
                  <div>
                    <Link to={`/facilitators/${s.id}`} className="font-medium text-slate-800 hover:text-brand-700">{s.first_names} {s.surname}</Link>
                    <div className="text-xs text-slate-500">{s.job_title ?? ""}{worked ? ` · ${formatHours(hoursOf(r))} h` : ""}</div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {STATUSES.map((b) => (
                        <button key={b.value} type="button" onClick={() => set(s.id, { status: r.status === b.value ? "" : b.value })}
                          className={cn("rounded-lg border px-2.5 py-1 text-xs font-semibold", r.status === b.value ? b.on : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}>
                          {b.label}
                        </button>
                      ))}
                    </div>
                    {worked && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <Input type="time" className="h-9 w-[7.5rem]" title="Time in" value={r.start} onChange={(e) => set(s.id, { start: e.target.value })} />
                        –
                        <Input type="time" className="h-9 w-[7.5rem]" title="Time out" value={r.end} onChange={(e) => set(s.id, { end: e.target.value })} />
                        <Input type="number" min={0} max={600} className="h-9 w-20" title="Break (minutes)" value={r.breakMin} onChange={(e) => set(s.id, { breakMin: e.target.value })} /> min break
                      </div>
                    )}
                  </div>
                  <Input className="h-9" placeholder={worked ? "What they covered / did today" : "Note (optional)"} value={r.work} disabled={!r.status} onChange={(e) => set(s.id, { work: e.target.value })} />
                </li>
              );
            })}
          </ul>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Leave a person unmarked if they weren't scheduled. Hours = time out − time in − break.</p>
      </Card>
    </div>
  );
}
