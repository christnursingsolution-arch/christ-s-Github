import { Link } from "react-router-dom";
import { BirthdaysCard } from "@/components/BirthdaysCard";
import { MyLinksCard } from "@/components/MyLinksCard";
import { usePendingApprovals } from "@/pages/approvals/Approvals";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, FileWarning, Hourglass, Inbox, UserCheck, Users, type LucideIcon } from "lucide-react";
import { Card, CardHeader, PageHeader, Spinner } from "@/components/ui";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { NAV_ITEMS, PHASE_NAMES } from "@/lib/navigation";
import type { Student } from "@/lib/types";
import { cn, formatDate, fullName } from "@/lib/utils";

async function count(table: string, filter?: (q: any) => any) {
  let q = supabase.from(table).select("id", { count: "exact", head: true });
  if (filter) q = filter(q);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

function Stat({ label, value, icon: Icon, tone, note }: { label: string; value: number | string | undefined; icon: LucideIcon; tone: "green" | "gold" | "light" | "dark"; note?: string }) {
  const tones = {
    dark: "bg-brand-800 text-white",
    green: "bg-white text-brand-900",
    light: "bg-brand-100 text-brand-900",
    gold: "bg-gold-400 text-brand-950",
  };
  return (
    <div className={cn("rounded-xl border border-slate-200/70 p-5 shadow-sm", tones[tone])}>
      <div className="flex items-start justify-between">
        <div className={cn("text-sm font-medium", tone === "dark" ? "text-brand-100" : "opacity-75")}>{label}</div>
        <Icon className={cn("h-5 w-5", tone === "dark" ? "text-gold-400" : "opacity-70")} />
      </div>
      <div className="mt-3 text-3xl font-bold">{value ?? "…"}</div>
      {note && <div className={cn("mt-1 text-xs", tone === "dark" ? "text-brand-200" : "opacity-70")}>{note}</div>}
    </div>
  );
}

export default function Dashboard() {
  const { profile, isAdmin } = useAuth();

  const stats = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const [total, active, pending, completed, outstandingDocs, facilitators, applications] = await Promise.all([
        count("students"),
        count("students", (q) => q.eq("status", "active")),
        count("students", (q) => q.eq("status", "pending")),
        count("students", (q) => q.eq("status", "completed")),
        count("student_documents", (q) => q.eq("status", "outstanding")),
        count("user_roles", (q) => q.eq("role", "facilitator")).catch(() => 0),
        count("applications", (q) => q.in("status", ["submitted", "under_review"])).catch(() => 0),
      ]);
      return { total, active, pending, completed, outstandingDocs, facilitators, applications };
    },
  });

  const recent = useQuery({
    queryKey: ["recent-students"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").order("created_at", { ascending: false }).limit(6);
      if (error) throw error;
      return data as Student[];
    },
  });

  const s = stats.data;
  const upcoming = NAV_ITEMS.filter((i) => i.phase !== "live");
  const phases = [...new Set(upcoming.map((i) => i.phase as number))].sort();

  return (
    <div>
      <PageHeader
        title={`Welcome${profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}`}
        description="Christ Nursing Solution Academy · Institutional overview"
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <Stat label="Total students" value={s?.total} icon={Users} tone="dark" note="All registered learners" />
        <Stat label="Active students" value={s?.active} icon={CheckCircle2} tone="green" note="Currently studying" />
        {isAdmin ? (
          <Link to="/admissions"><Stat label="Pending applications" value={s?.applications} icon={Inbox} tone="gold" note="Awaiting review →" /></Link>
        ) : (
          <Stat label="Pending" value={s?.pending} icon={Hourglass} tone="gold" note="Awaiting activation" />
        )}
        <Stat label="Completed" value={s?.completed} icon={CheckCircle2} tone="light" note="Finished their programme" />
        <Link to={isAdmin ? "/documents" : "/students"}><Stat label="Outstanding documents" value={s?.outstandingDocs} icon={FileWarning} tone="green" note="Across all learner files" /></Link>
        {isAdmin && <Stat label="Facilitators" value={s?.facilitators} icon={UserCheck} tone="light" note="With system access" />}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Recently registered learners"
            action={<Link to="/students" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">View all <ArrowRight className="h-4 w-4" /></Link>}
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
        </Card>
        <ApprovalsCard />
        <MyLinksCard />
        <BirthdaysCard />

        <Card>
          <CardHeader title="System roadmap" description="Modules being added to CNS-IMS" />
          <div className="space-y-4 px-5 py-4">
            {phases.map((p) => (
              <div key={p}>
                <div className="text-xs font-semibold uppercase tracking-wide text-gold-600">{PHASE_NAMES[p]}</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {upcoming.filter((i) => i.phase === p).map((i) => (
                    <span key={i.key} className="rounded-md bg-brand-50 px-2 py-1 text-xs text-brand-800">{i.label}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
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
