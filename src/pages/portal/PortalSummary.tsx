import { Link } from "react-router-dom";
import { CalendarCheck, Megaphone, MessageCircle, Video, Wallet } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui";
import { useFeePlan, useFeeSchedule } from "@/components/TuitionPanel";
import { useChatContacts } from "@/pages/messages/Messages";
import { useGroups } from "@/hooks/useReferenceData";
import type { Student } from "@/lib/types";
import { cn, formatDate, formatRand, shortTime } from "@/lib/utils";
import { dayDate, sessionEnd, sessionStart, todayIso, useAbsenceReasons, useIsOnlineLearner, useMyAttendance, useMyClassSessions, useNotices } from "@/lib/portal";

function Tile({ to, icon, label, value, sub, alert }: { to: string; icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode; alert?: boolean }) {
  return (
    <Link to={to} className={cn("block rounded-2xl border bg-white p-4 shadow-sm transition hover:border-brand-300 hover:shadow",
      alert ? "border-gold-400 bg-gold-50/60" : "border-slate-200")}>
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{icon} {label}</div>
      <div className="mt-1 text-lg font-bold text-brand-900">{value}</div>
      {sub && <div className="text-xs text-slate-600">{sub}</div>}
    </Link>
  );
}

/** The four tiles at the top of the learner portal. */
export function PortalSummary({ student }: { student: Student }) {
  const online = useIsOnlineLearner();
  const sessions = useMyClassSessions(student);
  const attendance = useMyAttendance(student.id);
  const reasons = useAbsenceReasons({ studentId: student.id });
  const contacts = useChatContacts();
  const plan = useFeePlan(student.id);
  const schedule = useFeeSchedule(student.id, Boolean(plan.data));

  const now = Date.now();
  const nextOnline = (sessions.data ?? []).filter((s) => s.delivery === "online" && s.status === "scheduled" && sessionEnd(s).getTime() >= now)
    .sort((a, b) => `${a.session_date}${a.start_time}`.localeCompare(`${b.session_date}${b.start_time}`))[0];
  const rows = attendance.data ?? [];
  const attended = rows.filter((r) => r.status === "present" || r.status === "late").length;
  const sent = new Set((reasons.data ?? []).filter((r) => r.status !== "rejected").map((r) => r.attendance_id));
  const needsProof = rows.filter((r) => r.status === "absent" && !sent.has(r.id)).length;
  const unread = (contacts.data ?? []).reduce((n, c) => n + c.unread, 0);
  const fees = schedule.data ?? [];
  const lastPaid = fees.filter((r) => r.paid_on).map((r) => r.paid_on!).sort().at(-1);
  const overdue = fees.some((r) => r.status === "overdue");
  // Nothing to pay now: show the next school fees (never R 0,00 while months are still to come).
  const coming = fees.find((r) => r.status === "upcoming" && Number(r.balance) > 0);
  // To pay now = everything outstanding (late, with late fees) + this month's fees, or else the next school fees.
  const lateSum = fees.filter((r) => r.status === "overdue").reduce((n, r) => n + Number(r.balance), 0);
  const nowRow = fees.find((r) => r.status === "open" && Number(r.balance) > 0) ?? coming;
  const toPay = Math.round((lateSum + Number(nowRow?.balance ?? 0)) * 100) / 100;
  const live = nextOnline && now >= sessionStart(nextOnline).getTime() - 15 * 60e3;

  return (
    <div className={`mb-6 grid gap-4 sm:grid-cols-2 ${online === true ? "xl:grid-cols-3" : "xl:grid-cols-4"}`}>
      <Tile to="/my-classes" icon={<Video className="h-4 w-4" />} label="Next online class" alert={Boolean(live)}
        value={nextOnline ? (nextOnline.session_date === todayIso() ? `Today ${shortTime(nextOnline.start_time)}` : `${dayDate(nextOnline.session_date)}`) : "None scheduled"}
        sub={nextOnline ? (live ? "Starting now – open to join" : `${shortTime(nextOnline.start_time)}–${shortTime(nextOnline.end_time)} · ${nextOnline.topic ?? "Online class"}`) : "See your timetable"} />
      {online !== true && <Tile to="/my-attendance" icon={<CalendarCheck className="h-4 w-4" />} label="Attendance" alert={needsProof > 0}
        value={rows.length ? `${Math.round((attended / rows.length) * 100)}%` : "—"}
        sub={needsProof > 0 ? <span className="font-semibold text-red-700">{needsProof} absence{needsProof === 1 ? "" : "s"} need proof</span> : `${attended} of ${rows.length} classes attended`} />}
      <Tile to="/my-payments" icon={<Wallet className="h-4 w-4" />} label="Fees to pay now" alert={overdue}
        value={!plan.data ? "—" : toPay > 0 ? formatRand(toPay) : "Fully paid"}
        sub={!plan.data ? "Payment plan not set up yet"
          : overdue ? <span className="font-semibold text-red-700">Outstanding {formatRand(lateSum)} (late){nowRow ? ` + ${nowRow.status === "open" ? "this month" : "next fees"} ${formatRand(nowRow.balance)}` : ""}</span>
          : nowRow?.status === "open" ? `This month · pay by ${formatDate(nowRow.due_date)}`
          : nowRow ? `Next school fees · pay ${formatDate(nowRow.window_opens)} – ${formatDate(nowRow.due_date)}`
          : lastPaid ? `All school fees paid · last paid ${formatDate(lastPaid)}` : "All school fees paid"} />
      <Tile to="/messages" icon={<MessageCircle className="h-4 w-4" />} label="Messages" alert={unread > 0}
        value={unread ? `${unread} new` : "No new messages"} sub="Fee questions: admin desk only" />
    </div>
  );
}

/** Notices from Management, the office and facilitators. */
export function NoticesBoard() {
  const notices = useNotices();
  const groups = useGroups();
  const today = todayIso();
  const list = (notices.data ?? []).filter((n) => !n.show_until || n.show_until >= today).slice(0, 8);
  if (!notices.data || !list.length) return null;
  return (
    <Card>
      <CardHeader title="Notices" />
      <ul className="divide-y divide-slate-100">
        {list.map((n) => (
          <li key={n.id} className={cn("px-5 py-3", n.important && "bg-gold-50/60")}>
            <div className="flex flex-wrap items-center gap-2">
              <Megaphone className={cn("h-4 w-4", n.important ? "text-gold-600" : "text-brand-600")} />
              <span className="font-semibold text-brand-900">{n.title}</span>
              {n.important && <Badge tone="gold">Important</Badge>}
              {n.group_id && <Badge tone="slate">{groups.data?.find((g) => g.id === n.group_id)?.name ?? "Your class"}</Badge>}
              <span className="ml-auto text-xs text-slate-400">{formatDate(n.created_at)}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{n.body}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
