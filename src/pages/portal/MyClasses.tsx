import { useState } from "react";
import { CalendarDays, ExternalLink, Video } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { ClassTimetableCard } from "@/components/ClassTimetableCard";
import { lookup, useFacilitators, useModules } from "@/hooks/useReferenceData";
import { ATTENDANCE_LABELS, cn, friendlyError, shortTime } from "@/lib/utils";
import {
  dayDate, PLATFORM_LABELS, SESSION_STATUS, sessionEnd, sessionStart, useMyAttendance, useIsOnlineLearner, useMyClassSessions, useMyStudent, type PortalSession,
} from "@/lib/portal";
import { NotLinked } from "./MyAttendance";

const ATT_TONE = { present: "green", late: "gold", absent: "red", excused: "blue" } as const;

/** Learner portal: online classes (with the link to join), the weekly timetable and the history of classes. */
export default function MyClasses() {
  const me = useMyStudent();
  const online = useIsOnlineLearner();
  const sessions = useMyClassSessions(me.data);
  const attendance = useMyAttendance(me.data?.id);
  const modules = useModules();
  const facilitators = useFacilitators();
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);
  const [tab, setTab] = useState<"online" | "all">("online");

  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const now = Date.now();
  const all = sessions.data ?? [];
  const attMap = new Map((attendance.data ?? []).map((a) => [a.session_id, a]));
  const upcomingOnline = all.filter((s) => s.delivery === "online" && s.status === "scheduled" && sessionEnd(s).getTime() >= now)
    .sort((a, b) => `${a.session_date}${a.start_time}`.localeCompare(`${b.session_date}${b.start_time}`));
  const past = all.filter((s) => !upcomingOnline.includes(s) && (tab === "all" || s.delivery === "online"));

  const what = (s: PortalSession) => {
    const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
    return s.topic || (m ? `${m.code ? m.code + " · " : ""}${m.title}` : "Class");
  };

  return (
    <div>
      <PageHeader title="My classes" description={online === true ? "Your online classes and the classes you have had." : "Your online classes, timetable and the classes you have had."} />
      {!me.data.group_id && <div className="mb-4"><Alert tone="gold">You are not placed in a class yet. Your classes show here once the office places you in one.</Alert></div>}
      <div className={online === true ? "grid gap-6" : "grid gap-6 xl:grid-cols-3"}>
        <div className={online === true ? "space-y-6" : "space-y-6 xl:col-span-2"}>
          <Card>
            <CardHeader title="Upcoming online classes" description="Join with the button at the class time. Attendance is taken for online classes too." />
            {sessions.isLoading ? <Spinner /> : sessions.error ? <div className="p-4"><Alert>{friendlyError(sessions.error)}</Alert></div> : !upcomingOnline.length ? (
              <EmptyState icon={<Video className="h-6 w-6" />} title="No online classes scheduled" description="When your facilitator schedules one, you get a notice here and in the bell at the top." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {upcomingOnline.map((s) => {
                  const start = sessionStart(s).getTime();
                  const live = now >= start - 15 * 60e3;
                  const today = s.session_date === new Date(now + 2 * 3600e3).toISOString().slice(0, 10);
                  return (
                    <li key={s.id} className={cn("flex flex-wrap items-center gap-4 px-5 py-4", live && "bg-brand-50/60")}>
                      <div className="w-32 shrink-0">
                        <div className="text-sm font-semibold text-brand-900">{today ? "Today" : dayDate(s.session_date)}</div>
                        <div className="text-xs text-slate-500">{shortTime(s.start_time)}–{shortTime(s.end_time)}</div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-800">{what(s)}</span>
                          {s.platform && <Badge tone="slate">{PLATFORM_LABELS[s.platform]}</Badge>}
                          {live && <Badge tone="green">Starting now</Badge>}
                        </div>
                        <div className="text-sm text-slate-500">{facMap.get(s.facilitator_id ?? "")?.full_name ?? ""}</div>
                        {s.meeting_details && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{s.meeting_details}</div>}
                      </div>
                      {s.meeting_url && (
                        <a href={s.meeting_url} target="_blank" rel="noopener noreferrer">
                          <Button variant={live ? "gold" : "outline"}><Video className="h-4 w-4" /> Join class</Button>
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Class history" action={
              <div className="flex gap-1 rounded-lg border border-slate-200 p-0.5 text-xs">
                {(["online", "all"] as const).map((t) => (
                  <button key={t} onClick={() => setTab(t)} className={cn("rounded-md px-3 py-1 font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                    {t === "online" ? "Online classes" : "All classes"}
                  </button>
                ))}
              </div>} />
            {sessions.isLoading ? <Spinner /> : !past.length ? (
              <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="No classes yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                    <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">How</th><th className="px-4 py-3">Me</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {past.map((s) => {
                      const a = attMap.get(s.id);
                      const st = SESSION_STATUS[s.status ?? "held"];
                      return (
                        <tr key={s.id}>
                          <td className="whitespace-nowrap px-4 py-3">{dayDate(s.session_date)}<div className="text-xs text-slate-500">{shortTime(s.start_time)}–{shortTime(s.end_time)}</div></td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800">{what(s)}</div>
                            {s.status === "cancelled" && <div className="text-xs text-red-700">Cancelled{s.cancel_reason ? `: ${s.cancel_reason}` : ""}</div>}
                            {s.recording_url && <a href={s.recording_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline"><ExternalLink className="h-3 w-3" /> Watch the recording</a>}
                          </td>
                          <td className="px-4 py-3">{s.delivery === "online" ? <Badge tone="blue">Online</Badge> : <Badge tone="slate">{s.venue || "At the academy"}</Badge>}
                            {s.status !== "held" && <span className="ml-1"><Badge tone={st.tone}>{st.label}</Badge></span>}</td>
                          <td className="px-4 py-3">{a ? <Badge tone={ATT_TONE[a.status]}>{ATTENDANCE_LABELS[a.status]}</Badge> : <span className="text-slate-400">—</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
        {online !== true && (
          <div className="space-y-6">
            <ClassTimetableCard groupId={me.data.group_id} />
          </div>
        )}
      </div>
    </div>
  );
}
