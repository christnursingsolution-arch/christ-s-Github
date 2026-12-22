import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, FileCheck, Plus, Video } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { attendancePercent } from "@/components/HoursProgress";
import { lookup, useFacilitators, useInstitutionSettings, useModules, useQualifications } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import type { LearnerHours, Student } from "@/lib/types";
import DayReport from "./DayReport";
import ClassList from "./ClassList";
import { useReportGroups, useReportsOnly } from "@/lib/attendanceReports";
import { useAbsenceReasons, type PortalSession } from "@/lib/portal";
import { cn, formatDate, formatHours, friendlyError, fullName, shortTime, moduleLabel } from "@/lib/utils";

function Registers({ groupId }: { groupId: string }) {
  const groups = useTeachingGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);

  const sessions = useQuery({
    queryKey: ["class_sessions", groupId, from, to],
    queryFn: async () => {
      let q = supabase.from("class_sessions").select("*, attendance(status)").order("session_date", { ascending: false }).order("start_time", { ascending: false }).limit(300);
      if (groupId) q = q.eq("group_id", groupId);
      if (from) q = q.gte("session_date", from);
      if (to) q = q.lte("session_date", to);
      const { data, error } = await q;
      if (error) throw error;
      return data as (PortalSession & { attendance: { status: string }[] })[];
    },
  });

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <span className="text-sm text-slate-500">From</span>
        <Input type="date" className="w-auto" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-slate-500">to</span>
        <Input type="date" className="w-auto" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {sessions.isLoading ? <Spinner /> : sessions.error ? <div className="p-4"><Alert>{friendlyError(sessions.error)}</Alert></div> : !sessions.data?.length ? (
        <EmptyState icon={<CalendarCheck className="h-6 w-6" />} title="No registers yet" description="Click “Take register” to record attendance for a class session." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Group</th><th className="px-4 py-3">Module</th>
                <th className="hidden px-4 py-3 md:table-cell">Facilitator</th><th className="px-4 py-3">Attendance</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.data.map((s) => {
                const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
                const attended = s.attendance.filter((a) => a.status === "present" || a.status === "late").length;
                return (
                  <tr key={s.id} className="hover:bg-brand-50/50">
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link to={`/attendance/${s.id}`} className="font-medium text-brand-800 hover:underline">{formatDate(s.session_date)}</Link>
                      <div className="text-xs text-slate-500">{shortTime(s.start_time)}–{shortTime(s.end_time)}</div>
                      {s.delivery === "online" && <div className="mt-0.5 flex gap-1"><Badge tone="blue">Online</Badge>{s.status !== "held" && <Badge tone={s.status === "cancelled" ? "red" : "slate"}>{s.status === "cancelled" ? "Cancelled" : "Scheduled"}</Badge>}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{groupMap.get(s.group_id)?.name ?? "—"}</td>
                    <td className="px-4 py-3 text-slate-700">{m ? <><Badge tone="green">{moduleLabel(m).short}</Badge> <span className="ml-1">{m.code ?? m.title}</span>{(() => { const m2 = s.second_module_id ? moduleMap.get(s.second_module_id) : undefined; return m2 ? <> + <Badge tone="gold">{moduleLabel(m2).short}</Badge> <span className="ml-1">{m2.code ?? m2.title}</span></> : null; })()}</> : s.content_covered ? <span className="text-slate-700" title={s.content_covered}>{s.content_covered.length > 60 ? s.content_covered.slice(0, 60) + "…" : s.content_covered}</span> : <span className="text-slate-400">General</span>}</td>
                    <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{facMap.get(s.facilitator_id ?? "")?.full_name ?? "—"}</td>
                    <td className="px-4 py-3"><Badge tone={s.attendance.length && attended === s.attendance.length ? "green" : "gold"}>{attended}/{s.attendance.length} present</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function HoursReport({ groupId }: { groupId: string }) {
  const groups = useTeachingGroups();
  const quals = useQualifications();
  const settings = useInstitutionSettings();
  const group = groups.data?.find((g) => g.id === groupId);
  const qual = quals.data?.find((q) => q.id === group?.qualification_id);
  const min = settings.data?.minimum_attendance_percent ?? 80;

  const report = useQuery({
    queryKey: ["learner_hours", "group", groupId],
    enabled: Boolean(groupId),
    queryFn: async () => {
      const students = await fetchClassLearners<Student>(groupId, null);
      const ids = (students as Student[]).map((s) => s.id);
      const { data: hours, error: e2 } = ids.length ? await supabase.from("learner_hours").select("*").in("student_id", ids) : { data: [], error: null };
      if (e2) throw e2;
      const map = new Map((hours as LearnerHours[]).map((h) => [h.student_id, h]));
      return (students as Student[]).map((s) => ({ student: s, hours: map.get(s.id) }));
    },
  });

  if (!groupId) return <Card><EmptyState title="Choose a group" description="Select a group above to see each learner's accumulated hours." /></Card>;
  const cpd = qual?.course_type === "cpd";
  const cell = (v: number | undefined, target: number | null | undefined) => (
    <span>{formatHours(v ?? 0)}{target ? <span className="text-slate-400"> / {target}</span> : null}</span>
  );

  return (
    <Card>
      <CardHeader title={`Hours report · ${group?.name ?? ""}`} description={qual ? `${qual.title}${cpd ? " · CPD skills programme (theory and practical)" : qual.notional_hours ? ` · ${qual.notional_hours} notional hours` : ""}` : undefined} />
      {report.isLoading ? <Spinner /> : !report.data?.length ? <EmptyState title="No learners in this group" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Learner</th>{!cpd && <><th className="px-4 py-3">KM h</th><th className="px-4 py-3">PM h</th><th className="px-4 py-3">WM h</th></>}
                <th className="px-4 py-3">{cpd ? "Sessions attended" : "Total h"}</th><th className="px-4 py-3">Attendance</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.data.map(({ student: s, hours: h }) => {
                const pct = attendancePercent(h);
                return (
                  <tr key={s.id} className="hover:bg-brand-50/50">
                    <td className="px-4 py-3"><Link to={`/students/${s.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(s)}</Link><div className="text-xs text-slate-500">{s.student_number}</div></td>
                    {!cpd && <>
                      <td className="px-4 py-3">{cell(Number(h?.knowledge_hours ?? 0), qual?.knowledge_hours)}</td>
                      <td className="px-4 py-3">{cell(Number(h?.practical_hours ?? 0), qual?.practical_hours)}</td>
                      <td className="px-4 py-3">{cell(Number(h?.work_experience_hours ?? 0), qual?.work_experience_hours)}</td>
                    </>}
                    <td className="px-4 py-3 font-semibold text-brand-900">{cpd ? `${h?.sessions_attended ?? 0} of ${h?.sessions_recorded ?? 0}` : cell(Number(h?.total_hours ?? 0), qual?.notional_hours)}</td>
                    <td className="px-4 py-3">{pct === null ? <span className="text-slate-400">—</span> : <Badge tone={pct >= min ? "green" : "red"}>{pct}%</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">Attendance below {min}% is shown in red. Change the minimum under System Settings → Institution & banking.</p>
        </div>
      )}
    </Card>
  );
}

export default function AttendanceList() {
  const groups = useReportGroups();
  const reportsOnly = useReportsOnly();
  const tabs = reportsOnly ? (["day", "list"] as const) : (["registers", "day", "list", "hours"] as const);
  const [params] = useSearchParams();
  const [groupId, setGroupId] = useState(params.get("group") ?? "");
  const [tab, setTab] = useState<"registers" | "day" | "hours" | "list">(tabs.find((t) => t === params.get("tab")) ?? tabs[0]);
  const sorted = useMemo(() => groups.data ?? [], [groups.data]);
  const reasons = useAbsenceReasons({ all: true });
  const toCheck = (reasons.data ?? []).filter((r) => r.status === "pending").length;

  return (
    <div>
      <div className="print:hidden"><PageHeader title="Attendance Management" description={reportsOnly ? "Day attendance reports and class lists (view and print)." : "Class registers, accumulated hours and attendance rates."}
        actions={reportsOnly ? undefined : <>
          <Link to="/attendance/reasons"><Button variant="outline"><FileCheck className="h-4 w-4" /> Absence reasons{toCheck ? ` (${toCheck} to check)` : ""}</Button></Link>
          <Link to="/online-classes"><Button variant="outline"><Video className="h-4 w-4" /> Online classes</Button></Link>
          <Link to="/attendance/new"><Button variant="gold"><Plus className="h-4 w-4" /> Take register</Button></Link>
        </>} /></div>
      {!groups.isLoading && !sorted.length && !reportsOnly && (
        <div className="mb-4"><Alert tone="gold">You aren't allocated to any group yet. An administrator can allocate you under Academic Management → Facilitator allocation, or as a group's facilitator.</Alert></div>
      )}
      <div className="mb-6 flex flex-wrap items-center gap-3 print:hidden">
        <Select className="w-full max-w-xs" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">{tab === "hours" || tab === "list" ? "Choose a group…" : reportsOnly ? "All classes" : "All my groups"}</option>
          {sorted.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {tabs.map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
              {t === "registers" ? "Registers" : t === "day" ? "Day report" : t === "list" ? "Class list" : "Hours report"}
            </button>
          ))}
        </div>
      </div>
      {tab === "registers" ? <Registers groupId={groupId} /> : tab === "day" ? <DayReport groupId={groupId} /> : tab === "list" ? <ClassList groupId={groupId} /> : <HoursReport groupId={groupId} />}
    </div>
  );
}
