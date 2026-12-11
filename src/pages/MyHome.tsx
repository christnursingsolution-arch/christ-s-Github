import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button, Card, CardHeader, Spinner } from "@/components/ui";
import { MyLinksCard } from "@/components/MyLinksCard";
import { BirthdaysCard } from "@/components/BirthdaysCard";
import { WhatYouCanDo } from "@/components/WhatYouCanDo";
import { useAuth } from "@/hooks/useAuth";
import { needsAction, useTodayStats, useWeekCalendar, weekRange } from "@/hooks/useToday";
import { usePendingApprovals } from "@/pages/approvals/Approvals";

/** My Home for staff: only your own day. Learners keep their own My Home (/my-file). */
export default function MyHome() {
  const { session, hasRole, isAdmin } = useAuth();
  const isMgmt = hasRole("super_admin");
  const hasPortal = hasRole("admin", "facilitator", "staff");
  const teaches = hasRole("facilitator");
  const me = session?.user.id ?? null;
  // Facilitators see their own periods; Management and administrators see every class today.
  const week = useWeekCalendar(teaches && !isAdmin ? me : null);
  const today = weekRange().today;
  const todays = (week.data?.classes ?? []).filter((c) => c.date === today && c.kind !== "no_class");
  const mine = todays.filter((c) => c.facilitatorId === me);
  const shown = teaches ? mine : todays;
  const stats = useTodayStats();
  const approvals = usePendingApprovals(isMgmt);
  const approvalCount = isMgmt ? (approvals.data?.payments ?? 0) + (approvals.data?.learners ?? 0) + (approvals.data?.other ?? 0) : 0;
  const tasks = isAdmin ? needsAction(stats.data, approvalCount).slice(0, 6) : [];

  return (
    <div className="grid gap-6 xl:grid-cols-3">
      <div className="grid gap-6 md:grid-cols-2 xl:col-span-2">
        <Card>
          <CardHeader title={teaches ? "My classes today" : "Classes today"} />
          <div className="px-5 pb-5">
            {week.isLoading ? <Spinner /> : !shown.length ? <p className="text-sm text-slate-500">No classes today.</p> : (
              <ul className="space-y-1.5 text-sm">
                {shown.map((c, i) => (
                  <li key={i}><span className="font-medium text-slate-800">{c.start?.slice(0, 5) ?? ""}{c.end ? `–${c.end.slice(0, 5)}` : ""}</span> · {c.title} · <span className="text-slate-500">{c.group}</span></li>
                ))}
              </ul>
            )}
            {hasRole("super_admin", "admin", "facilitator") && <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/timetables"><Button size="sm" variant="outline">My calendar <ArrowRight className="h-3.5 w-3.5" /></Button></Link>
              <Link to="/attendance/new"><Button size="sm" variant="outline">Take a register</Button></Link>
            </div>}
          </div>
        </Card>

        <Card>
          <CardHeader title="My tasks" />
          <div className="px-5 pb-5">
            {isAdmin ? (
              stats.isLoading ? <Spinner /> : !tasks.length ? <p className="text-sm text-slate-500">Nothing waiting.</p> : (
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {tasks.map((t) => <li key={t.what}><Link to={t.to} className="hover:text-brand-700 hover:underline">{t.what}</Link></li>)}
                </ul>
              )
            ) : (
              <p className="text-sm text-slate-500">Your work from Management and work to hand in is on your staff portal.</p>
            )}
            {isAdmin && <Link to="/" className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline">Everything on Today →</Link>}
            {!isAdmin && hasPortal && <Link to="/my-portal"><Button size="sm" variant="outline" className="mt-3">My staff portal <ArrowRight className="h-3.5 w-3.5" /></Button></Link>}
          </div>
        </Card>

        <Card>
          <CardHeader title="My attendance" />
          <div className="px-5 pb-5">
            <p className="text-sm text-slate-500">Your sign-in times and your staff register, month by month{hasPortal ? ", with your payslips" : ""}.</p>
            {hasPortal ? <Link to="/my-portal"><Button size="sm" variant="outline" className="mt-3">Open my register <ArrowRight className="h-3.5 w-3.5" /></Button></Link>
              : isMgmt ? <Link to="/facilitators/register"><Button size="sm" variant="outline" className="mt-3">Staff register <ArrowRight className="h-3.5 w-3.5" /></Button></Link> : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="Messages for me" />
          <div className="px-5 pb-5">
            <p className="text-sm text-slate-500">Your conversations with management, staff and learners.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {isMgmt && <Link to="/staff-inbox"><Button size="sm" variant="outline">Open Staff Inbox <ArrowRight className="h-3.5 w-3.5" /></Button></Link>}
              {hasRole("super_admin", "admin", "facilitator") && <Link to="/messages"><Button size="sm" variant="outline">Messages <ArrowRight className="h-3.5 w-3.5" /></Button></Link>}
              {hasPortal && <Link to="/my-portal"><Button size="sm" variant="outline">Messages from Management</Button></Link>}
            </div>
          </div>
        </Card>

        <MyLinksCard />
        <BirthdaysCard />
      </div>
      <div>
        <WhatYouCanDo
          can={["See your own day in one place", "Open your classes and take registers", "Check your own attendance", hasPortal ? "See your own payslips and work" : "See what waits for your approval", "Keep your own saved links"]}
          joined={["My Home", hasPortal ? "My staff portal" : "My tasks", "My links"]}
          separate={["Today: the whole academy", "Attendance & Finance: everyone"]} />
      </div>
    </div>
  );
}
