import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Paperclip } from "lucide-react";
import { Badge } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { Assessment, LearnerGroup, StaffSubmission, TimetableEvent, TimetableSlot } from "@/lib/types";
import { formatDate, shortTime } from "@/lib/utils";
import { openStaffFile, WORK_CATEGORIES, WORK_STATUS } from "@/pages/staffportal/portalShared";

export type Period = "7" | "30" | "90";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const weekday = (d: string) => { const n = new Date(d + "T12:00:00Z").getUTCDay(); return n === 0 ? 7 : n; };

export interface Compliance {
  missing: { date: string; group: string; groupId: string; start: string; end: string }[];
  registers: number;
  plans: StaffSubmission[];
  otherWork: StaffSubmission[];
  unmarked: Assessment[];
  online: { id: string; title: string; kind: string; created_at: string; group_id: string }[];
  ok: boolean;
  reasons: string[];
}

/** Everything Management needs to check a lecturer's work over the last N days. */
export function useCompliance(days: Period, groups: LearnerGroup[] | undefined) {
  return useQuery({
    queryKey: ["lecturer-compliance", days, (groups ?? []).length],
    enabled: Boolean(groups),
    queryFn: async () => {
      const today = iso(new Date());
      const from = iso(new Date(Date.now() - (Number(days) - 1) * 864e5));
      const [slots, events, sessions, subs, staff, assess, online] = await Promise.all([
        supabase.from("timetable_slots").select("*"),
        supabase.from("timetable_events").select("*").gte("event_date", from).lte("event_date", today),
        supabase.from("class_sessions").select("id, group_id, facilitator_id, session_date, start_time, end_time").gte("session_date", from).lte("session_date", today),
        supabase.from("staff_submissions").select("*").gte("created_at", from).order("created_at", { ascending: false }),
        supabase.from("staff_members").select("id, user_id"),
        supabase.from("assessments").select("*").gte("assessment_date", from).lte("assessment_date", today),
        supabase.from("online_items").select("id, title, kind, created_at, group_id, created_by").gte("created_at", from).order("created_at", { ascending: false }),
      ]);
      const assessments = (assess.data ?? []) as Assessment[];
      const res = assessments.length
        ? await supabase.from("assessment_results").select("assessment_id").in("assessment_id", assessments.map((a) => a.id))
        : { data: [] };
      return {
        from, today,
        slots: (slots.data ?? []) as TimetableSlot[],
        events: (events.data ?? []) as TimetableEvent[],
        sessions: (sessions.data ?? []) as { id: string; group_id: string; facilitator_id: string | null; session_date: string; start_time: string; end_time: string }[],
        subs: (subs.data ?? []) as StaffSubmission[],
        staffUser: new Map(((staff.data ?? []) as { id: string; user_id: string | null }[]).map((s) => [s.id, s.user_id])),
        assessments,
        marked: new Set(((res.data ?? []) as { assessment_id: string }[]).map((r) => r.assessment_id)),
        online: (online.data ?? []) as { id: string; title: string; kind: string; created_at: string; group_id: string; created_by: string | null }[],
      };
    },
  });
}

type Data = NonNullable<ReturnType<typeof useCompliance>["data"]>;

export function complianceFor(userId: string, classes: LearnerGroup[], d: Data): Compliance {
  const ids = new Set(classes.filter((g) => !(g as { not_started?: boolean }).not_started).map((g) => g.id));
  const name = new Map(classes.map((g) => [g.id, g.name]));
  const leadOf = new Set(classes.filter((g) => g.facilitator_id === userId).map((g) => g.id));
  // Timetable periods that were theirs (their name on the period, or the class's facilitator when none).
  const mySlots = d.slots.filter((s) => ids.has(s.group_id) && (s.facilitator_id ? s.facilitator_id === userId : leadOf.has(s.group_id)));
  const missing: Compliance["missing"] = [];
  for (let t = new Date(d.from + "T12:00:00Z"); iso(t) <= d.today; t = new Date(t.getTime() + 864e5)) {
    const day = iso(t);
    for (const s of mySlots) {
      if (s.day_of_week !== weekday(day)) continue;
      if ((s.valid_from && s.valid_from > day) || (s.valid_to && s.valid_to < day)) continue;
      if (d.events.some((e) => e.kind === "no_class" && e.event_date === day && (!e.group_id || e.group_id === s.group_id))) continue;
      const st = shortTime(s.start_time), en = shortTime(s.end_time);
      const taken = d.sessions.some((c) => c.group_id === s.group_id && c.session_date === day && shortTime(c.start_time) < en && shortTime(c.end_time) > st);
      if (!taken) missing.push({ date: day, group: name.get(s.group_id) ?? "Class", groupId: s.group_id, start: st, end: en });
    }
  }
  const registers = d.sessions.filter((c) => c.facilitator_id === userId).length;
  const mine = d.subs.filter((s) => d.staffUser.get(s.staff_id) === userId);
  const plans = mine.filter((s) => s.category === "lesson_plan");
  const otherWork = mine.filter((s) => s.category !== "lesson_plan");
  const weekAgo = iso(new Date(Date.now() - 7 * 864e5));
  const unmarked = d.assessments.filter((a) => ids.has(a.group_id) && (a.facilitator_id === userId || leadOf.has(a.group_id)) && a.assessment_date <= weekAgo && !d.marked.has(a.id));
  const online = d.online.filter((o) => o.created_by === userId);
  const reasons: string[] = [];
  if (missing.length) reasons.push(`${missing.length} register${missing.length === 1 ? "" : "s"} not taken`);
  if (!plans.length && ids.size) reasons.push("no lesson plan uploaded");
  if (plans.some((p) => p.status === "needs_changes")) reasons.push("lesson plan needs changes");
  if (unmarked.length) reasons.push(`${unmarked.length} assessment${unmarked.length === 1 ? "" : "s"} not marked`);
  return { missing, registers, plans, otherWork, unmarked, online, ok: !reasons.length, reasons };
}

export function ComplianceBadge({ c }: { c: Compliance }) {
  return c.ok ? <Badge tone="green">✓ Compliant</Badge> : <Badge tone="red">Needs attention</Badge>;
}

/** The lecturer's work in detail: uploads, registers and marking. */
export function ComplianceDetail({ c, groupName }: { c: Compliance; groupName: (id: string | null) => string }) {
  const box = "rounded-lg border border-slate-200 bg-white p-3";
  return (
    <div className="grid gap-3 bg-slate-50 p-4 lg:grid-cols-2">
      <div className={box}>
        <div className="mb-1 text-sm font-semibold text-brand-900">Lesson plans uploaded ({c.plans.length})</div>
        {!c.plans.length ? <p className="text-sm text-red-700">None in this period.</p> : (
          <ul className="space-y-1.5 text-sm">
            {c.plans.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-800">{p.title}</span>
                <span className="text-xs text-slate-500">{groupName(p.group_id)} · {formatDate(p.created_at)}</span>
                <Badge tone={WORK_STATUS[p.status].tone}>{WORK_STATUS[p.status].label}</Badge>
                {p.file_path && <button className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => openStaffFile(p.file_path!, p.title)}><Paperclip className="h-3 w-3" /> Open</button>}
              </li>
            ))}
          </ul>
        )}
        <Link to="/lesson-plans" className="mt-2 inline-block text-xs font-medium text-brand-700 hover:underline">Review lesson plans →</Link>
      </div>
      <div className={box}>
        <div className="mb-1 text-sm font-semibold text-brand-900">Registers: {c.registers} taken · {c.missing.length} not taken</div>
        {!c.missing.length ? <p className="text-sm text-brand-700">Every timetable period has a register.</p> : (
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
            {c.missing.map((m, i) => <li key={i} className="text-red-700">{formatDate(m.date)} · {m.start}–{m.end} · {m.group}</li>)}
          </ul>
        )}
      </div>
      <div className={box}>
        <div className="mb-1 text-sm font-semibold text-brand-900">Assessments not marked (more than a week old): {c.unmarked.length}</div>
        {!c.unmarked.length ? <p className="text-sm text-brand-700">All assessments are marked.</p> : (
          <ul className="space-y-1 text-sm">
            {c.unmarked.map((a) => <li key={a.id}><Link to={`/assessments/${a.id}`} className="text-red-700 hover:underline">{a.title}</Link> <span className="text-xs text-slate-500">· {groupName(a.group_id)} · {formatDate(a.assessment_date)}</span></li>)}
          </ul>
        )}
      </div>
      <div className={box}>
        <div className="mb-1 text-sm font-semibold text-brand-900">Other uploads ({c.otherWork.length + c.online.length})</div>
        {!c.otherWork.length && !c.online.length ? <p className="text-sm text-slate-500">Nothing else uploaded in this period.</p> : (
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
            {c.otherWork.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <span className="text-slate-800">{p.title}</span>
                <span className="text-xs text-slate-500">{WORK_CATEGORIES[p.category] ?? p.category} · {formatDate(p.created_at)}</span>
                {p.file_path && <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => openStaffFile(p.file_path!, p.title)}>Open</button>}
              </li>
            ))}
            {c.online.map((o) => <li key={o.id} className="text-slate-800">{o.title} <span className="text-xs text-slate-500">· Online learning ({o.kind}) · {groupName(o.group_id)} · {formatDate(o.created_at)}</span></li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
