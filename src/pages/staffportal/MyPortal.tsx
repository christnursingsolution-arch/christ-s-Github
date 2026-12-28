import { useState } from "react";
import { BirthdaysCard } from "@/components/BirthdaysCard";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, CalendarDays, Clock, FileText, MessagesSquare, Paperclip, Receipt, UserRound, CalendarOff } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Payslip, StaffMember, StaffSubmission, StaffTimesheet } from "@/lib/types";
import { cn, formatDate, formatHours, formatRand, friendlyError, shortTime } from "@/lib/utils";
import { openComplianceFile } from "@/pages/qcto/Compliance";
import { documentStatus, EMPLOYMENT_LABELS, STAFF_ROLE_LABELS, useStaffDocuments } from "@/pages/staff/staffShared";
import { activeOn, DAY_NAMES, useTimetable } from "@/pages/timetables/Timetable";
import { ComplianceStatusBadge } from "@/pages/qcto/Compliance";
import { MyClaims, MyLeave } from "./LeaveAndClaims";
import { MessageThread, NewWorkButton, portalError, SubmissionForm, SubmissionList, useStaffMessages, useSubmissions } from "./portalShared";

const TABS = [
  { key: "home", label: "Home", icon: UserRound },
  { key: "messages", label: "Messages", icon: MessagesSquare },
  { key: "work", label: "My work", icon: BriefcaseBusiness },
  { key: "register", label: "My register", icon: Clock },
  { key: "leave", label: "Leave", icon: CalendarOff },
  { key: "claims", label: "Hours claims", icon: Clock },
  { key: "payslips", label: "Payslips & documents", icon: Receipt },
] as const;
type Tab = (typeof TABS)[number]["key"];

function useMyStaffFile(userId?: string) {
  return useQuery({
    queryKey: ["my-staff-file", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").eq("user_id", userId!).maybeSingle();
      if (error) throw error;
      if (data) return data as StaffMember;
      // Not linked yet: link the staff file with the same email, or make one (update 166).
      const made = await supabase.rpc("ensure_my_staff_file" as never);
      if (made.error) return null;
      const again = await supabase.from("staff_members").select("*").eq("user_id", userId!).maybeSingle();
      return (again.data ?? { id: made.data as unknown as string, first_names: "", surname: "" }) as StaffMember;
    },
  });
}

const monthStart = () => new Date().toISOString().slice(0, 8) + "01";

export default function MyPortal() {
  const { actingUserId } = useAuth();
  const userId = actingUserId ?? undefined;
  const me = useMyStaffFile(userId);
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "home") as Tab;
  const setTab = (t: Tab) => setParams({ tab: t });

  if (me.isLoading) return <Spinner />;
  if (me.error) return <Alert>{friendlyError(me.error)}</Alert>;
  const s = me.data;
  if (!s) {
    return (
      <div className="space-y-6">
        <PageHeader title="My Staff Portal" />
        <Card><EmptyState icon={<UserRound className="h-6 w-6" />} title="Your login is not linked to a staff file yet"
          description="Please ask the office to open your staff file (Facilitator & Staff) and choose your login under “CNS-IMS login”." /></Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${s.first_names}`} description="Your Christ Nursing Solution Academy staff portal" />
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={cn("flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>
      {tab === "home" && <Home staff={s} userId={userId!} goTo={setTab} />}
      {tab === "messages" && (
        <Card>
          <CardHeader title="Messages with management" description="Ask questions, report problems or send updates. Management replies here." />
          <MessageThread staffId={s.id} asManagement={false} staffName={s.first_names} />
        </Card>
      )}
      {tab === "work" && <MyWork staffId={s.id} />}
      {tab === "register" && <MyRegister staffId={s.id} />}
      {tab === "leave" && <MyLeave staffId={s.id} />}
      {tab === "claims" && <MyClaims staffId={s.id} />}
      {tab === "payslips" && <PayslipsAndDocs staffId={s.id} />}
    </div>
  );
}

function Home({ staff: s, userId, goTo }: { staff: StaffMember; userId: string; goTo: (t: Tab) => void }) {
  const messages = useStaffMessages(s.id);
  const work = useSubmissions(s.id);
  const slots = useTimetable();
  const groups = useGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const hours = useQuery({
    queryKey: ["my-hours", s.id, monthStart()],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_timesheets").select("hours").eq("staff_id", s.id).gte("work_date", monthStart());
      if (error) throw error;
      return (data as { hours: number }[]).reduce((sum, r) => sum + Number(r.hours), 0);
    },
  });
  const unread = (messages.data ?? []).filter((m) => m.from_management && !m.read_at).length;
  const needsChanges = (work.data ?? []).filter((w) => w.status === "needs_changes").length;
  const waiting = (work.data ?? []).filter((w) => w.status === "submitted").length;
  const today = new Date().toISOString().slice(0, 10);
  const mine = (slots.data ?? []).filter((x) => x.facilitator_id === userId && activeOn(x, today));
  const days = [...new Set(mine.map((x) => x.day_of_week))].sort();

  const tile = (label: string, value: string, sub: string, onClick: () => void, alert = false) => (
    <button onClick={onClick} className={cn("rounded-2xl border p-4 text-left shadow-sm transition hover:shadow", alert ? "border-red-200 bg-red-50" : "border-slate-200 bg-white")}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn("mt-1 text-2xl font-bold", alert ? "text-red-700" : "text-brand-900")}>{value}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tile("New messages", String(unread), unread ? "Tap to read" : "No new messages", () => goTo("messages"), unread > 0)}
        {tile("Work needing changes", String(needsChanges), needsChanges ? "Management asked for changes" : "Nothing to fix", () => goTo("work"), needsChanges > 0)}
        {tile("Work waiting for review", String(waiting), "Submitted to management", () => goTo("work"))}
        {tile("Hours this month", hours.data != null ? formatHours(hours.data) : "…", "From the staff register", () => goTo("register"))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <BirthdaysCard className="lg:col-span-2" />
        <Card>
          <CardHeader title="My details" />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <div><dt className="text-xs uppercase text-slate-400">Name</dt><dd className="font-medium">{s.first_names} {s.surname}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Job title</dt><dd>{s.job_title || "—"}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Roles</dt><dd className="flex flex-wrap gap-1">{s.staff_roles.map((r) => <Badge key={r} tone="green">{STAFF_ROLE_LABELS[r] ?? r}</Badge>)}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Employment</dt><dd>{EMPLOYMENT_LABELS[s.employment_type]}{s.start_date ? ` since ${formatDate(s.start_date)}` : ""}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Email</dt><dd>{s.email || "—"}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Phone</dt><dd>{s.phone || "—"}</dd></div>
          </dl>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Something wrong? Send management a message to have it corrected.</p>
        </Card>
        <Card>
          <CardHeader title="My teaching timetable" action={mine.length ? <Link to="/timetables" className="text-sm font-medium text-brand-700 hover:underline">Full timetable</Link> : undefined} />
          {!mine.length ? <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="No classes on your timetable" /> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {days.map((d) => (
                <li key={d} className="grid gap-2 px-5 py-3 sm:grid-cols-[7rem_1fr]">
                  <div className="font-semibold text-brand-900">{DAY_NAMES[d]}</div>
                  <div className="space-y-1">
                    {mine.filter((x) => x.day_of_week === d).map((x) => {
                      const m = x.module_id ? moduleMap.get(x.module_id) : undefined;
                      return <div key={x.id} className="text-slate-700"><span className="font-medium">{shortTime(x.start_time)}–{shortTime(x.end_time)}</span> · {groupMap.get(x.group_id)?.name}{m ? ` · ${m.code ?? m.title}` : ""}{x.venue ? ` · ${x.venue}` : ""}</div>;
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function MyWork({ staffId }: { staffId: string }) {
  const work = useSubmissions(staffId);
  const [editing, setEditing] = useState<StaffSubmission | "new" | null>(null);
  return (
    <Card>
      <CardHeader title="My work" description="Upload lesson plans, marked scripts, registers, reports and evidence. Management reviews it and may ask for changes."
        action={!editing ? <NewWorkButton onClick={() => setEditing("new")} /> : undefined} />
      {editing && <SubmissionForm key={editing === "new" ? "new" : editing.id} staffId={staffId} item={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      {work.isLoading ? <Spinner /> : work.error ? <div className="p-4"><Alert>{portalError(work.error)}</Alert></div> : <SubmissionList items={work.data ?? []} reviewer={false} onEdit={(s) => setEditing(s)} />}
    </Card>
  );
}

function MyRegister({ staffId }: { staffId: string }) {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const rows = useQuery({
    queryKey: ["my-register", staffId, month],
    queryFn: async () => {
      const end = new Date(month + "-01T00:00:00Z");
      end.setUTCMonth(end.getUTCMonth() + 1);
      const { data, error } = await supabase.from("staff_timesheets").select("*").eq("staff_id", staffId)
        .gte("work_date", month + "-01").lt("work_date", end.toISOString().slice(0, 10)).order("work_date");
      if (error) throw error;
      return data as StaffTimesheet[];
    },
  });
  const total = (rows.data ?? []).reduce((s, r) => s + Number(r.hours), 0);
  const STATUS: Record<string, string> = { worked: "Worked", absent: "Absent", leave: "Leave", sick: "Sick" };
  return (
    <Card>
      <CardHeader title="My register" description="Your days and hours as recorded by the office. Something missing? Send management a message."
        action={<input type="month" className="rounded-lg border border-slate-300 px-2 py-1 text-sm" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />} />
      {rows.isLoading ? <Spinner /> : !rows.data?.length ? <EmptyState icon={<Clock className="h-6 w-6" />} title="Nothing recorded for this month" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Times</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2">What was done</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.data.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-4 py-2">{formatDate(r.work_date)}</td>
                  <td className="whitespace-nowrap px-4 py-2">{r.status === "worked" ? `${shortTime(r.start_time)}–${shortTime(r.end_time)}` : <Badge tone="slate">{STATUS[r.status]}</Badge>}</td>
                  <td className="px-4 py-2 text-right font-medium">{formatHours(r.hours)}</td>
                  <td className="px-4 py-2 text-slate-700">{r.work_done}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="bg-slate-50 font-semibold"><td className="px-4 py-2" colSpan={2}>Total</td><td className="px-4 py-2 text-right">{formatHours(total)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}

function PayslipsAndDocs({ staffId }: { staffId: string }) {
  const settings = useInstitutionSettings();
  const warn = Number(settings.data?.compliance_warning_days ?? 60);
  const slips = useQuery({
    queryKey: ["my-payslips", staffId],
    queryFn: async () => {
      const { data, error } = await supabase.from("payslips").select("*").eq("staff_id", staffId).eq("paid", true).order("period_start", { ascending: false });
      if (error) throw error;
      return data as Payslip[];
    },
  });
  const docs = useStaffDocuments(staffId);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="My payslips" description="Paid payslips. Open one to print or save it as PDF." />
        {slips.isLoading ? <Spinner /> : !slips.data?.length ? <EmptyState icon={<Receipt className="h-6 w-6" />} title="No payslips yet" /> : (
          <ul className="divide-y divide-slate-100">
            {slips.data.map((p) => (
              <li key={p.id}>
                <Link to={`/payslips/${p.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-brand-50/40">
                  <div>
                    <div className="font-semibold text-brand-900">{new Date(p.period_start).toLocaleDateString("en-ZA", { month: "long", year: "numeric" })}</div>
                    <div className="text-xs text-slate-500">{p.payslip_number} · paid {formatDate(p.payment_date)}</div>
                  </div>
                  <div className="font-semibold">{formatRand(p.net_pay)}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="My documents" description="Your contract, certificates and other documents on your staff file." />
        {docs.isLoading ? <Spinner /> : !docs.data?.length ? <EmptyState icon={<FileText className="h-6 w-6" />} title="No documents yet" /> : (
          <ul className="divide-y divide-slate-100">
            {docs.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div>
                  <div className="font-medium text-slate-800">{d.title}</div>
                  {d.expiry_date && <div className="mt-0.5"><ComplianceStatusBadge status={documentStatus(d, warn)} expiry={d.expiry_date} hasExpiry /></div>}
                </div>
                {d.file_path && <button onClick={() => openComplianceFile(d.file_path!, `${d.title} (own staff file)`)} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Paperclip className="h-4 w-4" /> Open</button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
