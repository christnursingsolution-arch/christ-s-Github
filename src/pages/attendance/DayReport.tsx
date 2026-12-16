import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, Printer } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, Spinner } from "@/components/ui";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { isMissingFunction, useReportGroups, useReportsOnly } from "@/lib/attendanceReports";
import { supabase } from "@/lib/supabase";
import { compareLearners, fetchClassLearners } from "@/lib/classLearners";
import type { AttendanceStatus, Student } from "@/lib/types";
import { cn, formatDate, friendlyError, fullName, shortTime } from "@/lib/utils";
import { usePrintLog } from "@/lib/activity";

/** Today's date on this device (not UTC), as yyyy-mm-dd. */
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface DaySession {
  id: string; group_id: string; module_id: string | null; module?: string | null; start_time: string; end_time: string;
  delivery?: string | null; status?: string | null;
  attendance: { student_id: string; status: AttendanceStatus }[];
}
type Learner = Pick<Student, "id" | "first_names" | "surname" | "student_number">;
type DayResult = "present" | "late" | "part" | "absent" | "excused" | "none";

const CELL: Record<AttendanceStatus, { short: string; cls: string }> = {
  present: { short: "P", cls: "bg-brand-100 text-brand-800" },
  late: { short: "L", cls: "bg-gold-100 text-gold-700" },
  absent: { short: "A", cls: "bg-red-100 text-red-700" },
  excused: { short: "E", cls: "bg-slate-200 text-slate-700" },
};
const RESULT: Record<DayResult, { label: string; tone: "green" | "gold" | "red" | "slate" }> = {
  present: { label: "Present", tone: "green" },
  late: { label: "Present (late)", tone: "gold" },
  part: { label: "Part of the day", tone: "gold" },
  absent: { label: "Absent", tone: "red" },
  excused: { label: "Excused", tone: "slate" },
  none: { label: "Not marked", tone: "slate" },
};

/** One learner's result for the whole day, from their marks in each period. */
function dayResult(marks: (AttendanceStatus | undefined)[]): DayResult {
  const got = marks.filter(Boolean) as AttendanceStatus[];
  if (!got.length) return "none";
  const here = got.filter((m) => m === "present" || m === "late");
  if (!here.length) return got.every((m) => m === "excused") ? "excused" : "absent";
  if (here.length < got.length) return "part";
  return here.some((m) => m === "late") ? "late" : "present";
}

/** Who was present and absent on one day, per class and per period. Printable. */
export default function DayReport({ groupId }: { groupId: string }) {
  const groups = useReportGroups();
  const reportsOnly = useReportsOnly();
  const modules = useModules();
  const moduleMap = lookup(modules.data);
  const [date, setDate] = useState(localToday());
  const shownGroup = groups.data?.find((g) => g.id === groupId);
  usePrintLog({ type: "attendance_report", id: groupId || null, label: `Attendance ${date}${shownGroup ? ` – ${shownGroup.name}` : ""}` });
  const myGroupIds = useMemo(() => (groups.data ?? []).map((g) => g.id), [groups.data]);

  const report = useQuery({
    queryKey: ["attendance-day", date, groupId, myGroupIds.join(",")],
    enabled: Boolean(date) && !groups.isLoading,
    queryFn: async () => {
      const r = await supabase.rpc("attendance_day", { _date: date, _group_id: groupId || null });
      if (!r.error) return ((r.data ?? []) as { group_id: string; sessions: DaySession[]; roster: Learner[] }[])
        .map((c) => ({ groupId: c.group_id, sessions: c.sessions, roster: c.roster }))
        .filter((c) => groupId || !groups.data || myGroupIds.includes(c.groupId));
      if (!isMissingFunction(r.error)) throw r.error;
      let q = supabase.from("class_sessions").select("id, group_id, module_id, start_time, end_time, delivery, status, attendance(student_id, status)")
        .eq("session_date", date).order("start_time");
      if (groupId) q = q.eq("group_id", groupId);
      else if (myGroupIds.length) q = q.in("group_id", myGroupIds);
      const { data, error } = await q;
      if (error) throw error;
      const sessions = ((data ?? []) as unknown as DaySession[]).filter((s) => s.status !== "cancelled");
      const classIds = groupId ? [groupId] : [...new Set(sessions.map((s) => s.group_id))];
      const classes = await Promise.all(classIds.map(async (gid) => {
        const own = sessions.filter((s) => s.group_id === gid);
        const roster = await fetchClassLearners<Learner>(gid, ["active", "pending"], "id, first_names, surname, student_number");
        // Learners marked that day who have since left the class still show.
        const have = new Set(roster.map((l) => l.id));
        const missing = [...new Set(own.flatMap((s) => s.attendance.map((a) => a.student_id)))].filter((id) => !have.has(id));
        if (missing.length) {
          const { data: extra } = await supabase.from("students").select("id, first_names, surname, student_number").in("id", missing);
          roster.push(...((extra ?? []) as Learner[]));
          roster.sort(compareLearners);
        }
        return { groupId: gid, sessions: own, roster };
      }));
      return classes;
    },
  });

  const groupMap = lookup(groups.data);

  return (
    <div className="space-y-4">
      <Card className="print:hidden">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <span className="text-sm text-slate-500">Day</span>
          <Input type="date" className="w-auto" value={date} onChange={(e) => setDate(e.target.value)} />
          <Button type="button" variant="outline" onClick={() => setDate(localToday())}>Today</Button>
          <Button type="button" variant="gold" onClick={() => window.print()} disabled={!report.data?.length}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
          <p className="w-full text-xs text-slate-500">Shows every register taken on this day, with each learner's mark per period and their result for the day. Choose a class above to see only that class.</p>
        </div>
      </Card>

      <div className="hidden print:block">
        <h1 className="text-xl font-bold text-brand-900">Attendance – {formatDate(date)}</h1>
        <p className="text-sm text-slate-600">Christ Nursing Solution Academy · day attendance report</p>
      </div>

      {report.isLoading || groups.isLoading ? <Spinner /> : report.error ? <Alert>{friendlyError(report.error)}</Alert> : !report.data?.length ? (
        <Card><EmptyState icon={<CalendarCheck className="h-6 w-6" />} title={`No registers on ${formatDate(date)}`} description="No register was taken for your classes on this day. Choose another day, or take a register." /></Card>
      ) : report.data.map(({ groupId: gid, sessions, roster }) => {
        const rows = roster.map((l) => {
          const marks = sessions.map((s) => s.attendance.find((a) => a.student_id === l.id)?.status);
          return { l, marks, result: dayResult(marks) };
        });
        const count = (r: DayResult[]) => rows.filter((x) => r.includes(x.result)).length;
        const absent = rows.filter((x) => x.result === "absent" || x.result === "part");
        return (
          <Card key={gid} className="break-inside-avoid print:border-0 print:shadow-none">
            <CardHeader title={groupMap.get(gid)?.name ?? "Class"}
              description={sessions.length ? `${sessions.length} register${sessions.length === 1 ? "" : "s"} · ${roster.length} learners` : "No register taken for this class on this day yet"} />
            <div className="flex flex-wrap gap-2 px-5 pt-4">
              <Badge tone="green">{count(["present", "late"])} present</Badge>
              <Badge tone="gold">{count(["part"])} part of the day</Badge>
              <Badge tone="red">{count(["absent"])} absent</Badge>
              <Badge tone="slate">{count(["excused"])} excused</Badge>
              {count(["none"]) > 0 && <Badge tone="slate">{count(["none"])} not marked</Badge>}
            </div>
            {absent.length > 0 && (
              <p className="px-5 pt-3 text-sm text-slate-700">
                <span className="font-semibold text-red-700">Absent: </span>
                {absent.map((x) => `${fullName(x.l)}${x.result === "part" ? " (part)" : ""}`).join(", ")}
              </p>
            )}
            {!sessions.length ? (reportsOnly ? null :
              <div className="p-5 print:hidden"><Link to={`/attendance/new?group=${gid}`}><Button size="sm" variant="outline">Take register</Button></Link></div>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                    <tr>
                      <th className="px-4 py-2">Learner</th>
                      {sessions.map((s) => {
                        const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
                        return (
                          <th key={s.id} className="px-2 py-2 text-center normal-case">
                            {reportsOnly ? <span>{shortTime(s.start_time)}–{shortTime(s.end_time)}</span>
                              : <Link to={`/attendance/${s.id}`} className="hover:underline">{shortTime(s.start_time)}–{shortTime(s.end_time)}</Link>}
                            <div className="font-normal text-slate-500">{s.module ?? (m ? (m.code ?? m.title) : "General")}</div>
                          </th>
                        );
                      })}
                      <th className="px-4 py-2">Day</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map(({ l, marks, result }) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2"><div className="font-medium text-slate-800">{fullName(l)}</div><div className="text-xs text-slate-500">{l.student_number}</div></td>
                        {marks.map((m, i) => (
                          <td key={sessions[i].id} className="px-2 py-2 text-center">
                            {m ? <span className={cn("inline-block min-w-[1.75rem] rounded px-1.5 py-0.5 text-xs font-bold", CELL[m].cls)}>{CELL[m].short}</span> : <span className="text-slate-300">–</span>}
                          </td>
                        ))}
                        <td className="px-4 py-2"><Badge tone={RESULT[result].tone}>{RESULT[result].label}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">P = present · L = late · A = absent · E = excused · – = not on that register</p>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
