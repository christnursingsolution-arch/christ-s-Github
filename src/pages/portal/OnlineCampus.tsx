import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Bell, BookOpen, CalendarDays, ChevronRight, ClipboardCheck, FileText, House, LifeBuoy, Megaphone, Stethoscope, UserRound, Video,
} from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, Spinner } from "@/components/ui";
import { HoursProgress } from "@/components/HoursProgress";
import { PracticalPanel } from "@/components/PracticalPanel";
import { lookup, useFacilitators, useGroups, useModules, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { useOnlineItems, useOnlineSubmissions } from "@/lib/onlineLearning";
import {
  dayDate, PLATFORM_LABELS, sessionEnd, sessionStart, todayIso, useIsOnlineLearner, useMyClassSessions, useMyStudent, useNotices, type PortalSession,
} from "@/lib/portal";
import type { Student } from "@/lib/types";
import { cn, formatDate, shortTime } from "@/lib/utils";
import MyOnlineLearning from "./MyOnlineLearning";
import MyClasses from "./MyClasses";
import { NoticesBoard } from "./PortalSummary";
import { NotLinked } from "./MyAttendance";

type View = "home" | "programme" | "materials" | "assessments" | "practical" | "classes" | "announcements";
const MENU: { key: View | "profile"; label: string; icon: typeof House }[] = [
  { key: "home", label: "Home", icon: House },
  { key: "programme", label: "My Programme", icon: BookOpen },
  { key: "materials", label: "Learning Materials", icon: FileText },
  { key: "assessments", label: "Formative Assessments", icon: ClipboardCheck },
  { key: "practical", label: "Practical Learning", icon: Stethoscope },
  { key: "classes", label: "Online Classes", icon: Video },
  { key: "announcements", label: "Announcements", icon: Bell },
  { key: "profile", label: "My Profile", icon: UserRound },
];

/** The learner's classes: the main one and any second course's class. */
function useMyGroupIds(me: Student | null | undefined) {
  const extra = useQuery({
    queryKey: ["my-extra-groups", me?.id],
    enabled: Boolean(me?.id),
    queryFn: async () => {
      const { data, error } = await supabase.from("student_courses").select("group_id").eq("student_id", me!.id).eq("status", "active");
      if (error) return [];
      return (data as { group_id: string | null }[]).map((r) => r.group_id).filter(Boolean) as string[];
    },
  });
  return [...new Set([me?.group_id, ...(extra.data ?? [])].filter(Boolean) as string[])];
}

/** Ticks every 30 seconds, for the countdown to the next class. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

function countdown(ms: number) {
  if (ms <= 0) return "Started";
  const m = Math.round(ms / 60e3);
  if (m < 60) return `Starts in ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `Starts in ${h} h ${m % 60} min`;
  return `Starts in ${Math.round(h / 24)} days`;
}

/** Online learners: one place for their programme, materials, assessments, classes and announcements. */
export default function OnlineCampus() {
  const me = useMyStudent();
  const online = useIsOnlineLearner();
  const [params, setParams] = useSearchParams();
  const view = (MENU.some((m) => m.key === params.get("view")) ? params.get("view") : "home") as View;
  const go = (v: View) => { setParams(v === "home" ? {} : { view: v }); window.scrollTo({ top: 0 }); };

  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const s = me.data;

  return (
    <div className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm">
      {/* Top band */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-brand-900 via-brand-800 to-brand-700 px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <UserRound className="h-7 w-7" />
          <div>
            <div className="text-lg font-bold">Student Dashboard</div>
            <div className="text-xs text-brand-100">Christ Nursing Solution Academy · Online campus</div>
          </div>
        </div>
        <div className="text-sm">Welcome, <strong>{s.first_names}</strong></div>
      </div>
      {online === false && (
        <div className="border-b border-gold-200 bg-gold-100 px-5 py-2 text-sm text-gold-700">This page is made for online learners. You can still use it, but your class is not an online class.</div>
      )}
      <div className="flex flex-col md:flex-row">
        {/* Menu: a column on big screens, a scrolling row on phones */}
        <nav className="flex shrink-0 gap-1 overflow-x-auto bg-brand-900 p-2 md:w-60 md:flex-col md:overflow-visible md:p-3">
          {MENU.map((m) => {
            const active = m.key === view;
            const cls = cn("flex shrink-0 items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium transition",
              active ? "bg-gradient-to-r from-gold-300 to-gold-400 text-brand-950 shadow" : "text-brand-100 hover:bg-white/10");
            return m.key === "profile"
              ? <Link key={m.key} to="/my-file?stay=1" className={cls}><m.icon className="h-5 w-5" /> {m.label}</Link>
              : <button key={m.key} onClick={() => go(m.key as View)} className={cls}><m.icon className="h-5 w-5" /> {m.label}</button>;
          })}
          <Link to="/messages" className="flex shrink-0 items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium text-brand-100 hover:bg-white/10 md:mt-4 md:border-t md:border-white/10 md:pt-4">
            <LifeBuoy className="h-5 w-5" /> Get support
          </Link>
        </nav>
        <div className="min-w-0 flex-1 bg-slate-50/60 p-4 sm:p-6">
          {view === "home" && <Home student={s} go={go} />}
          {view === "programme" && <Programme student={s} />}
          {view === "materials" && <Section title="Learning Materials" sub="Your textbook, notes, videos and links. Open them any time."><MyOnlineLearning only="materials" embedded /></Section>}
          {view === "assessments" && <Section title="Formative Assessments" sub="Do the activity, hand it in before the due date and see your mark and feedback here."><MyOnlineLearning only="tasks" embedded /></Section>}
          {view === "practical" && (
            <Section title="Practical Learning" sub="Your workplace / practical training and your logbook.">
              <div className="space-y-6"><HoursProgress studentId={s.id} qualificationId={s.qualification_id} /><PracticalPanel studentId={s.id} staff={false} /></div>
            </Section>
          )}
          {view === "classes" && <MyClasses />}
          {view === "announcements" && (
            <Section title="Announcements" sub="News, important dates and deadlines from the academy and your facilitator.">
              <NoticesBoard /><NoAnnouncements />
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div>
      <h1 className="font-display text-2xl font-bold text-brand-900">{title}</h1>
      <p className="mb-5 text-sm text-slate-500">{sub}</p>
      {children}
    </div>
  );
}

function NoAnnouncements() {
  const notices = useNotices();
  const today = todayIso();
  if (!notices.data || (notices.data ?? []).some((n) => !n.show_until || n.show_until >= today)) return null;
  return <Card><EmptyState icon={<Megaphone className="h-6 w-6" />} title="No announcements right now" /></Card>;
}

/** Programme progress: how much of the class's time has passed (start to end date). */
function useProgramme(s: Student) {
  const groups = useGroups();
  const quals = useQualifications();
  const g = groups.data?.find((x) => x.id === s.group_id);
  const q = quals.data?.find((x) => x.id === (g?.qualification_id ?? s.qualification_id));
  let pct: number | null = null;
  if (g?.start_date && g?.end_date) {
    const a = new Date(g.start_date).getTime(), b = new Date(g.end_date).getTime();
    if (b > a) pct = Math.min(100, Math.max(0, Math.round(((Date.now() - a) / (b - a)) * 100)));
  }
  return { group: g, qual: q, pct, loading: groups.isLoading || quals.isLoading };
}

function Home({ student: s, go }: { student: Student; go: (v: View) => void }) {
  const now = useNow();
  const prog = useProgramme(s);
  const sessions = useMyClassSessions(s);
  const groupIds = useMyGroupIds(s);
  const items = useOnlineItems(groupIds);
  const tasks = (items.data ?? []).filter((i) => i.published && i.kind === "task");
  const subs = useOnlineSubmissions(tasks.map((t) => t.id), s.id);
  const notices = useNotices();
  const modules = lookup(useModules().data);

  const next = (sessions.data ?? []).filter((x) => x.delivery === "online" && x.status === "scheduled" && sessionEnd(x).getTime() >= now)
    .sort((a, b) => `${a.session_date}${a.start_time}`.localeCompare(`${b.session_date}${b.start_time}`))[0] as PortalSession | undefined;
  const handed = new Set((subs.data ?? []).map((x) => x.item_id));
  const open = tasks.filter((t) => !handed.has(t.id))
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const nextTask = open[0];
  const today = todayIso();
  const latest = (notices.data ?? []).filter((n) => !n.show_until || n.show_until >= today)[0];
  const live = next && now >= sessionStart(next).getTime() - 15 * 60e3;
  const what = (x: PortalSession) => x.topic || (x.module_id ? modules.get(x.module_id)?.title : null) || prog.qual?.title || "Online class";

  return (
    <div>
      <h1 className="font-display text-2xl font-bold text-brand-900">Welcome back, {s.first_names}!</h1>
      <p className="mb-5 text-sm text-slate-500">Your learning journey continues here.</p>

      {/* My programme */}
      <button onClick={() => go("programme")} className="mb-4 flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm hover:border-brand-300">
        <BookOpen className="h-9 w-9 shrink-0 text-brand-700" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-brand-900">My Programme</div>
          <div className="text-sm text-slate-600">{prog.qual?.title ?? "Your programme"}{prog.qual?.nqf_level ? ` (NQF ${prog.qual.nqf_level})` : ""}</div>
          <div className="mt-2 flex items-center gap-3">
            <div className="h-2.5 flex-1 rounded-full bg-slate-200"><div className="h-2.5 rounded-full bg-brand-700" style={{ width: `${prog.pct ?? 0}%` }} /></div>
            <span className="w-28 text-right text-xs text-slate-600">{prog.pct != null ? `${prog.pct}% of the time` : "Dates not set yet"}</span>
          </div>
          {tasks.length > 0 && <div className="mt-1 text-xs text-slate-500">Assessments handed in: <strong>{handed.size} of {tasks.length}</strong></div>}
        </div>
        <ChevronRight className="h-5 w-5 text-slate-400" />
      </button>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Next online class */}
        <Card className={cn("p-5", live && "ring-2 ring-gold-400")}>
          <div className="flex items-start gap-3">
            <CalendarDays className="h-8 w-8 shrink-0 text-brand-700" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-brand-900">Next Online Class</div>
              {sessions.isLoading ? <Spinner /> : next ? (
                <>
                  <div className="text-sm text-slate-700">{what(next)}</div>
                  <div className="text-xs text-slate-500">{next.session_date === today ? "Today" : dayDate(next.session_date)} · {shortTime(next.start_time)} – {shortTime(next.end_time)}{next.platform ? ` · ${PLATFORM_LABELS[next.platform]}` : ""}</div>
                  <div className={cn("mt-1 text-xs font-semibold", live ? "text-green-700" : "text-gold-700")}>{live ? "Starting now – join" : countdown(sessionStart(next).getTime() - now)}</div>
                </>
              ) : <div className="text-sm text-slate-500">No online class scheduled yet.</div>}
            </div>
          </div>
          {next?.meeting_url ? (
            <a href={next.meeting_url} target="_blank" rel="noopener noreferrer" className="mt-4 block">
              <Button variant={live ? "gold" : "primary"} className="w-full"><Video className="h-4 w-4" /> Join Class</Button>
            </a>
          ) : (
            <Button variant="outline" className="mt-4 w-full" onClick={() => go("classes")}>See my timetable</Button>
          )}
        </Card>

        {/* Upcoming assessments */}
        <Card className="p-5">
          <div className="flex items-start gap-3">
            <ClipboardCheck className="h-8 w-8 shrink-0 text-brand-700" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-brand-900">Upcoming Assessments</div>
              {items.isLoading ? <Spinner /> : nextTask ? (
                <>
                  <div className="text-sm text-slate-700">{nextTask.title}</div>
                  <div className={cn("text-xs", nextTask.due_date && nextTask.due_date < today ? "font-semibold text-red-700" : "text-slate-500")}>
                    {nextTask.due_date ? `Due: ${formatDate(nextTask.due_date)}${nextTask.due_date < today ? " – late, hand it in now" : ""}` : "No due date"}
                  </div>
                  {open.length > 1 && <div className="mt-1 text-xs text-slate-500">+ {open.length - 1} more to hand in</div>}
                </>
              ) : <div className="text-sm text-slate-500">{tasks.length ? "Everything is handed in. Well done!" : "No assessments yet."}</div>}
            </div>
          </div>
          <Button variant="outline" className="mt-4 w-full" onClick={() => go("assessments")}>View details <ChevronRight className="h-4 w-4" /></Button>
        </Card>
      </div>

      {/* Recent announcement */}
      <button onClick={() => go("announcements")} className="mt-4 flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm hover:border-brand-300">
        <Megaphone className="h-8 w-8 shrink-0 text-brand-700" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-brand-900">Recent Announcements {latest?.important && <Badge tone="gold">Important</Badge>}</div>
          <div className="line-clamp-2 text-sm text-slate-600">{latest ? <><strong>{latest.title}</strong> – {latest.body}</> : "No announcements right now."}</div>
        </div>
        <ChevronRight className="h-5 w-5 text-slate-400" />
      </button>

      {/* Quick links */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([["materials", "Learning Materials", FileText], ["practical", "Practical Learning", Stethoscope], ["classes", "Online Classes", Video], ["programme", "My Progress", BookOpen]] as const).map(([v, label, Icon]) => (
          <button key={v} onClick={() => go(v)} className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-medium text-brand-900 shadow-sm hover:border-brand-300">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-800 text-white"><Icon className="h-5 w-5" /></span>{label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Programme({ student: s }: { student: Student }) {
  const prog = useProgramme(s);
  const fac = lookup(useFacilitators().data);
  const groupIds = useMyGroupIds(s);
  const items = useOnlineItems(groupIds);
  const tasks = (items.data ?? []).filter((i) => i.published && i.kind === "task");
  const subs = useOnlineSubmissions(tasks.map((t) => t.id), s.id);
  const subMap = new Map((subs.data ?? []).map((x) => [x.item_id, x]));
  if (prog.loading) return <Spinner />;
  const g = prog.group;
  const marked = tasks.filter((t) => subMap.get(t.id)?.mark != null);
  return (
    <Section title="My Programme" sub="Your course, class and how far you are.">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={prog.qual?.title ?? "Your programme"} />
          <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
            {prog.qual?.nqf_level != null && <div><dt className="text-xs uppercase text-slate-400">NQF level</dt><dd>{prog.qual.nqf_level}</dd></div>}
            {prog.qual?.duration_text && <div><dt className="text-xs uppercase text-slate-400">Duration</dt><dd>{prog.qual.duration_text}</dd></div>}
            <div><dt className="text-xs uppercase text-slate-400">My class</dt><dd>{g?.name ?? "Not placed yet"}</dd></div>
            {g?.facilitator_id && <div><dt className="text-xs uppercase text-slate-400">Facilitator</dt><dd>{fac.get(g.facilitator_id)?.full_name ?? "—"}</dd></div>}
            {g?.start_date && <div><dt className="text-xs uppercase text-slate-400">Started</dt><dd>{formatDate(g.start_date)}</dd></div>}
            {g?.end_date && <div><dt className="text-xs uppercase text-slate-400">Ends</dt><dd>{formatDate(g.end_date)}</dd></div>}
            <div><dt className="text-xs uppercase text-slate-400">Student number</dt><dd className="font-mono">{s.student_number}</dd></div>
          </dl>
        </Card>
        <Card className="p-5">
          <div className="text-sm font-semibold text-brand-900">My progress</div>
          <div className="mt-3 text-xs text-slate-500">Programme time</div>
          <div className="flex items-center gap-3">
            <div className="h-3 flex-1 rounded-full bg-slate-200"><div className="h-3 rounded-full bg-brand-700" style={{ width: `${prog.pct ?? 0}%` }} /></div>
            <span className="text-sm font-semibold">{prog.pct != null ? `${prog.pct}%` : "—"}</span>
          </div>
          <div className="mt-4 text-xs text-slate-500">Assessments handed in</div>
          <div className="flex items-center gap-3">
            <div className="h-3 flex-1 rounded-full bg-slate-200"><div className="h-3 rounded-full bg-gold-400" style={{ width: `${tasks.length ? (subMap.size / tasks.length) * 100 : 0}%` }} /></div>
            <span className="text-sm font-semibold">{subMap.size} of {tasks.length}</span>
          </div>
          {marked.length > 0 && (
            <>
              <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Marks so far</div>
              <ul className="mt-1 divide-y divide-slate-100 text-sm">
                {marked.map((t) => <li key={t.id} className="flex justify-between py-1.5"><span>{t.title}</span><strong>{subMap.get(t.id)!.mark}{t.total_marks ? ` / ${t.total_marks}` : ""}</strong></li>)}
              </ul>
            </>
          )}
        </Card>
      </div>
    </Section>
  );
}
