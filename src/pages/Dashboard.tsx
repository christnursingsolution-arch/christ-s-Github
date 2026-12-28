import { Link } from "react-router-dom";
import { BirthdaysCard } from "@/components/BirthdaysCard";
import { MyLinksCard } from "@/components/MyLinksCard";
import { usePendingApprovals } from "@/pages/approvals/Approvals";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Megaphone, Plus } from "lucide-react";
import { Badge, Button, Card, CardHeader, Spinner } from "@/components/ui";
import { StatTile, WhatYouCanDo } from "@/components/WhatYouCanDo";
import { needsAction, useTodayStats, useWeekCalendar } from "@/hooks/useToday";
import { useFacilitators } from "@/hooks/useReferenceData";
import { useComplianceReadiness } from "@/pages/qcto/Compliance";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { Student } from "@/lib/types";
import { APPLICATION_FORM_PATH, formatDate, formatRand, fullName } from "@/lib/utils";

export default function Dashboard() {
  const { profile, isAdmin, hasRole } = useAuth();
  const isMgmt = hasRole("super_admin");
  const stats = useTodayStats();
  const qcto = useComplianceReadiness();
  const week = useWeekCalendar();
  const pendingApprovals = usePendingApprovals(isMgmt);
  const approvals = isMgmt ? (pendingApprovals.data?.payments ?? 0) + (pendingApprovals.data?.learners ?? 0) + (pendingApprovals.data?.other ?? 0) : 0;
  const facilitators = useFacilitators();
  const facName = (id: string | null) => (id ? facilitators.data?.find((f) => f.id === id)?.full_name ?? "" : "");

  const recent = useQuery({
    queryKey: ["recent-students"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").order("created_at", { ascending: false }).limit(6);
      if (error) throw error;
      return data as Student[];
    },
  });

  const s = stats.data;
  // Lecturers: no office to-do list (logins, photos, payment plans…) – only Management / Admin.
  const actions = isAdmin ? needsAction(s, approvals) : [];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = profile?.full_name?.split(" ")[0];
  const classes = week.data?.classes ?? [];
  const noFacilitator = classes.filter((c) => c.kind === "class" && !c.facilitatorId).length;
  const n = (v: number | null | undefined) => (v == null ? undefined : v);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-gold-600">CNS-IMS · Today</div>
          <h1 className="mt-0.5 text-2xl font-bold text-brand-900">{greeting}{first ? `, ${first}` : ""}</h1>
          <p className="text-sm text-slate-500">{new Date().toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · what needs you today</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <Link to="/students/new"><Button variant="outline"><Plus className="h-4 w-4" /> Register a learner</Button></Link>}
          {isAdmin && <a href={APPLICATION_FORM_PATH} target="_blank" rel="noreferrer"><Button variant="outline"><Plus className="h-4 w-4" /> New application</Button></a>}
          <Link to="/talk"><Button variant="gold"><Megaphone className="h-4 w-4" /> Send a notice</Button></Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <Link to="/students"><StatTile tone="dark" label="Active learners" value={n(s?.active)} note={s?.total != null ? `of ${s.total} registered` : undefined} /></Link>
        {isAdmin && <Link to="/admissions"><StatTile tone="gold" label="Applications" value={s ? (s.provisional ?? 0) + (s.waiting ?? 0) : undefined} note={s ? `${s.provisional ?? 0} provisional · ${s.waiting ?? 0} new – need a decision` : undefined} /></Link>}
        {isAdmin && <Link to="/documents"><StatTile label="Documents outstanding" value={n(s?.docs)} note="across all learner files" /></Link>}
        {isMgmt && <Link to="/finance"><StatTile tone={s?.tuition?.overdue ? "red" : "plain"} label="Tuition outstanding" value={s?.tuition ? formatRand(s.tuition.outstanding) : s ? "—" : undefined} note={s?.tuition ? `${formatRand(s.tuition.overdue)} overdue` : undefined} /></Link>}
        {isMgmt && <Link to="/qcto"><StatTile label="QCTO readiness" value={qcto.loading ? undefined : `${qcto.pct}%`} note={qcto.loading ? undefined : `${qcto.counts.missing} item${qcto.counts.missing === 1 ? "" : "s"} missing`} /></Link>}
        <Link to="/timetables"><StatTile label="Classes this week" value={week.data ? classes.filter((c) => c.kind !== "no_class").length : undefined}
          note={week.data?.firstClass ? `next class starts ${formatDate(week.data.firstClass)}` : undefined} /></Link>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {isAdmin && <Card>
            <CardHeader title="Needs action" description="Everything waiting for someone, from every part of the system. Open a row to do it." />
            {stats.isLoading ? <Spinner /> : !actions.length ? (
              <p className="flex items-center gap-2 px-5 py-6 text-sm text-brand-700"><CheckCircle2 className="h-5 w-5" /> Nothing waiting. Well done!</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <tr><th className="px-5 py-2">From</th><th className="px-3 py-2">What</th><th className="px-5 py-2 text-right" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {actions.map((a) => (
                    <tr key={a.what}>
                      <td className="whitespace-nowrap px-5 py-3"><Badge tone={a.tone}>{a.from}</Badge></td>
                      <td className="px-3 py-3 text-slate-700">{a.what}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right"><Link to={a.to}><Button size="sm" variant="outline">{a.action} <ArrowRight className="h-3.5 w-3.5" /></Button></Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>}

          <Card>
            <CardHeader title="This week on the calendar"
              description={noFacilitator ? `${noFacilitator} period${noFacilitator === 1 ? "" : "s"} still need a facilitator` : "Timetable periods and dated events for this week"}
              action={<Link to="/timetables" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">Class calendar <ArrowRight className="h-4 w-4" /></Link>} />
            {week.isLoading ? <Spinner /> : !classes.length ? (
              <p className="px-5 py-6 text-sm text-slate-500">No classes this week.{week.data?.firstClass ? ` The next class starts ${formatDate(week.data.firstClass)}.` : ""}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {classes.slice(0, 12).map((c, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                    <div>
                      <span className="font-medium text-slate-800">{new Date(c.date + "T00:00").toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" })}</span>
                      <span className="text-slate-500">{c.start ? ` · ${c.start.slice(0, 5)}${c.end ? `–${c.end.slice(0, 5)}` : ""}` : ""}</span>
                      <span className="text-slate-700"> · {c.title}</span>
                      <span className="text-slate-500"> · {c.group}</span>
                    </div>
                    {c.kind === "no_class" ? <Badge tone="slate">No class</Badge>
                      : c.facilitatorId ? <span className="text-xs text-slate-500">{facName(c.facilitatorId)}</span>
                      : c.kind === "class" ? <Badge tone="red">Needs a facilitator</Badge> : <Badge tone="blue">{c.kind}</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {isAdmin && <Card>
            <CardHeader
              title="Recently enrolled"
              action={<Link to="/students" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">Learner files <ArrowRight className="h-4 w-4" /></Link>}
            />
            {recent.isLoading ? (
              <Spinner />
            ) : !recent.data?.length ? (
              <p className="px-5 py-10 text-center text-sm text-slate-500">No learners registered yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recent.data.map((st) => (
                  <li key={st.id}>
                    <Link to={`/students/${st.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-brand-50/60">
                      <div>
                        <div className="font-medium text-slate-800">{fullName(st)}</div>
                        <div className="text-xs text-slate-500">{st.student_number} · registered {formatDate(st.registration_date)}</div>
                      </div>
                      <StudentStatusBadge status={st.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>}
        </div>

        <div className="space-y-6">
          <WhatYouCanDo
            can={["See the whole academy at a glance", "Work through the Needs action list", "See this week's classes", "Open any learner, application or staff member from the search box"]}
            readsFrom={["Admissions", "Learner files", "Finance", "QCTO", "Class calendar"]}
            separate={["Reports: charts and exports", "My Home: only your own day"]} />
          <ApprovalsCard />
          <MyLinksCard />
          <BirthdaysCard />
        </div>
      </div>
    </div>
  );
}

/** Management sees what is waiting for their approval. */
function ApprovalsCard() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole("super_admin"); // approvals are for Management only
  const pending = usePendingApprovals(isAdmin);
  // Registrations are approved on System Settings, which only Management opens.
  const registrations = hasRole("super_admin") ? pending.data?.registrations ?? 0 : 0;
  const other = pending.data?.other ?? 0;
  const total = (pending.data?.payments ?? 0) + (pending.data?.learners ?? 0) + other + registrations;
  if (!isAdmin || !total) return null;
  return (
    <Link to={pending.data!.payments || pending.data!.learners || other ? "/approvals" : "/settings"} className="block rounded-xl border border-gold-300 bg-gold-50 p-5 shadow-sm hover:bg-gold-100">
      <div className="text-sm font-bold text-brand-900">Waiting for management approval</div>
      <div className="mt-1 text-sm text-slate-700">
        {[pending.data!.payments && `${pending.data!.payments} payment${pending.data!.payments === 1 ? "" : "s"}`,
          pending.data!.learners && `${pending.data!.learners} learner request${pending.data!.learners === 1 ? "" : "s"}`,
          other && `${other} application, uniform or invoice request${other === 1 ? "" : "s"}`,
          registrations && `${registrations} new registration${registrations === 1 ? "" : "s"} (Settings → Users & roles)`].filter(Boolean).join(" · ")}
      </div>
      <div className="mt-2 text-xs font-semibold text-brand-700">{pending.data!.payments || pending.data!.learners || other ? "Open Approvals →" : "Open Users & roles →"}</div>
    </Link>
  );
}
