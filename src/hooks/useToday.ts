import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";

/** Read-only numbers for the Today page and My Home. Nothing here changes data. */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function weekRange(now = new Date()) {
  const day = (now.getDay() + 6) % 7; // Monday = 0
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return { from: iso(mon), to: iso(sun), monday: mon, today: iso(now) };
}

async function count(q: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await q;
  return error ? null : count ?? 0;
}
const head = { count: "exact" as const, head: true };

export type ActionItem = { from: string; what: string; action: string; to: string; tone: "red" | "gold" | "blue" };

export function useTodayStats() {
  const { hasRole, session } = useAuth();
  const isAdmin = hasRole("super_admin", "admin");
  const isMgmt = hasRole("super_admin");
  return useQuery({
    queryKey: ["today-stats", session?.user.id, isAdmin, isMgmt],
    refetchInterval: 120_000,
    queryFn: async () => {
      const today = weekRange().today;
      const [total, active, noGroup, noLogin, noPhoto, docs, provisional, waiting] = await Promise.all([
        count(supabase.from("students").select("id", head).neq("status", "withdrawn")),
        count(supabase.from("students").select("id", head).eq("status", "active")),
        count(supabase.from("students").select("id", head).in("status", ["active", "pending"]).is("group_id", null)),
        count(supabase.from("students").select("id", head).eq("status", "active").is("user_id", null)),
        count(supabase.from("students").select("id", head).in("status", ["active", "pending"]).is("photo_path", null)),
        count(supabase.from("student_documents").select("id", head).eq("status", "outstanding")),
        isAdmin ? count(supabase.from("applications").select("id", head).eq("status", "provisionally_accepted")) : Promise.resolve(null),
        isAdmin ? count(supabase.from("applications").select("id", head).in("status", ["submitted", "under_review"])) : Promise.resolve(null),
      ]);

      let unreadApplicant: number | null = null;
      if (isAdmin) unreadApplicant = await count(supabase.from("inbox_messages").select("id", head).eq("direction", "in").is("read_at", null));

      // Money and accreditation: Management only.
      let tuition: { outstanding: number; overdue: number; accounts: number } | null = null;
      let noAccount: number | null = null;
      let staffExpired: number | null = null;
      let letterMissing = false;
      let coursesIncomplete: string[] = [];
      // Learners without a payment plan (who they are: /no-payment-plan) – for Management and administrators.
      if (isAdmin) {
        const [{ data: act }, { data: plans }, af] = await Promise.all([
          supabase.from("students").select("id").in("status", ["active", "pending"]),
          supabase.from("student_fee_plans").select("student_id"),
          supabase.from("students").select("id").eq("academy_funded" as never, true as never),
        ]);
        const withPlan = new Set(((plans ?? []) as { student_id: string }[]).map((p) => p.student_id));
        // Academy bursary (update 144): the academy pays, no payment plan needed.
        ((af.error ? [] : af.data ?? []) as { id: string }[]).forEach((x) => withPlan.add(x.id));
        noAccount = ((act ?? []) as { id: string }[]).filter((x) => !withPlan.has(x.id)).length;
      }
      if (isMgmt) {
        const { data: acc } = await supabase.rpc("fee_accounts");
        if (Array.isArray(acc)) {
          const { data: fnd, error: fe } = await supabase.from("students").select("id").eq("academy_funded" as never, true as never);
          const fundedIds = new Set(fe ? [] : ((fnd ?? []) as { id: string }[]).map((x) => x.id));
          const rows = (acc as { student_id: string; outstanding: number | string; overdue_balance: number | string }[]).filter((a) => !fundedIds.has(a.student_id));
          tuition = {
            outstanding: rows.reduce((s, a) => s + Number(a.outstanding || 0), 0),
            overdue: rows.reduce((s, a) => s + Number(a.overdue_balance || 0), 0),
            accounts: rows.length,
          };
        }
        const { data: staff } = await supabase.from("staff_members")
          .select("professional_reg_expiry, assessor_reg_expiry, moderator_reg_expiry").eq("is_active", true);
        staffExpired = ((staff ?? []) as Record<string, string | null>[])
          .filter((s) => [s.professional_reg_expiry, s.assessor_reg_expiry, s.moderator_reg_expiry].some((d) => d && d < today)).length;
        const { data: inst } = await supabase.from("institution_settings").select("accreditation_letter_path").maybeSingle();
        letterMissing = !(inst as { accreditation_letter_path?: string | null } | null)?.accreditation_letter_path;
        const [{ data: quals }, { data: mods }, { data: accs }] = await Promise.all([
          supabase.from("qualifications").select("id, title, course_type").eq("is_active", true),
          supabase.from("modules").select("qualification_id").eq("is_active", true),
          supabase.from("qualification_accreditations").select("qualification_id, accreditation_number"),
        ]);
        const withModules = new Set(((mods ?? []) as { qualification_id: string }[]).map((m) => m.qualification_id));
        const withAcc = new Set(((accs ?? []) as { qualification_id: string; accreditation_number: string | null }[]).filter((a) => a.accreditation_number).map((a) => a.qualification_id));
        coursesIncomplete = ((quals ?? []) as { id: string; title: string; course_type?: string }[])
          .filter((q) => q.course_type !== "cpd" && (!withAcc.has(q.id) || !withModules.has(q.id)))
          .map((q) => q.title);
      }

      return { total, active, noGroup, noLogin, noPhoto, docs, provisional, waiting, unreadApplicant, tuition, noAccount, staffExpired, letterMissing, coursesIncomplete };
    },
  });
}

export type TodayStats = NonNullable<ReturnType<typeof useTodayStats>["data"]>;

/** The "Needs action" queue, built from the numbers above. Each row opens the page where it is done. */
export function needsAction(s: TodayStats | undefined, approvals: number): ActionItem[] {
  if (!s) return [];
  const n = (v: number | null | undefined) => v ?? 0;
  const plural = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`;
  const out: (ActionItem | false)[] = [
    // Always shown: learners not in a class (cohort) yet – "See who" opens the learner list with only them.
    s.noGroup != null && { from: "Classes", what: n(s.noGroup) > 0 ? `${plural(n(s.noGroup), "learner")} not in a class (cohort) yet` : "Classes – every learner is in a class", action: "See who", to: "/students?class=none", tone: n(s.noGroup) > 0 ? "red" : "blue" },
    // Always shown (also when it is 0), so the list of learners without a payment plan is one click away.
    s.noAccount != null && { from: "School fees", what: n(s.noAccount) > 0 ? `${plural(n(s.noAccount), "learner")} without a payment plan` : "Payment plans – every learner has one", action: "See who", to: "/no-payment-plan", tone: n(s.noAccount) > 0 ? "red" : "blue" },
    n(s.waiting) > 0 && { from: "Admissions", what: `${plural(n(s.waiting), "new application")} to review`, action: "Review", to: "/admissions", tone: "gold" },
    n(s.provisional) > 0 && { from: "Admissions", what: `${plural(n(s.provisional), "provisional application")} need a decision`, action: "Review", to: "/admissions", tone: "gold" },
    n(s.unreadApplicant) > 0 && { from: "Communication", what: `${plural(n(s.unreadApplicant), "unread message")} from applicants or learners`, action: "Answer", to: "/applicant-messages", tone: "gold" },
    approvals > 0 && { from: "Approvals", what: `${plural(approvals, "request")} waiting for Management approval`, action: "Approve", to: "/approvals", tone: "gold" },
    n(s.noPhoto) > 0 && { from: "Learner files", what: `ID photograph missing for ${plural(n(s.noPhoto), "learner")}`, action: "Chase", to: "/students", tone: "gold" },
    n(s.noLogin) > 0 && { from: "Learner files", what: `${plural(n(s.noLogin), "active learner")} with no portal login`, action: "Send logins", to: "/students?portal=none", tone: "gold" },
    n(s.staffExpired) > 0 && { from: "Staff", what: `${plural(n(s.staffExpired), "staff member")} with an expired registration`, action: "Update", to: "/facilitators", tone: "red" },
    s.letterMissing && { from: "QCTO", what: "QCTO accreditation letter missing", action: "Upload", to: "/qcto", tone: "red" },
    ...s.coursesIncomplete.slice(0, 3).map((t) => ({ from: "Courses & fees", what: `${t}: no curriculum parts or accreditation number`, action: "Complete course", to: "/courses", tone: "blue" as const })),
  ];
  return out.filter(Boolean) as ActionItem[];
}

export type WeekClass = { date: string; start: string | null; end: string | null; title: string; group: string; facilitatorId: string | null; kind: string; venue: string | null };

/** This week's classes: timetable periods of running classes plus dated events. */
export function useWeekCalendar(onlyFacilitator?: string | null) {
  const { from, to, monday } = weekRange();
  return useQuery({
    queryKey: ["week-calendar", from, onlyFacilitator ?? "all"],
    queryFn: async () => {
      const [{ data: slots }, { data: events }, { data: groups }] = await Promise.all([
        supabase.from("timetable_slots").select("*, modules(title, code)"),
        supabase.from("timetable_events").select("*").gte("event_date", from).lte("event_date", to),
        supabase.from("learner_groups").select("id, name, start_date, end_date, is_active"),
      ]);
      type G = { id: string; name: string; start_date: string | null; end_date: string | null; is_active: boolean };
      const gmap = new Map(((groups ?? []) as G[]).map((g) => [g.id, g]));
      const out: WeekClass[] = [];
      for (const s of (slots ?? []) as { group_id: string; day_of_week: number; start_time: string; end_time: string; valid_from: string | null; valid_to: string | null; facilitator_id: string | null; venue: string | null; modules: { title: string } | null }[]) {
        const g = gmap.get(s.group_id);
        if (!g || !g.is_active) continue;
        const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + s.day_of_week - 1);
        const date = iso(d);
        if ((s.valid_from && date < s.valid_from) || (s.valid_to && date > s.valid_to)) continue;
        if ((g.start_date && date < g.start_date) || (g.end_date && date > g.end_date)) continue;
        out.push({ date, start: s.start_time, end: s.end_time, title: s.modules?.title ?? "Class", group: g.name, facilitatorId: s.facilitator_id, kind: "class", venue: s.venue });
      }
      for (const e of (events ?? []) as { group_id: string | null; event_date: string; start_time: string | null; end_time: string | null; title: string; kind: string; facilitator_id: string | null; venue: string | null }[]) {
        out.push({ date: e.event_date, start: e.start_time, end: e.end_time, title: e.title, group: e.group_id ? gmap.get(e.group_id)?.name ?? "" : "All classes", facilitatorId: e.facilitator_id, kind: e.kind, venue: e.venue });
      }
      const today = weekRange().today;
      const next = ((groups ?? []) as G[]).filter((g) => g.is_active && g.start_date && g.start_date >= today).map((g) => g.start_date!).sort()[0] ?? null;
      const list = out
        .filter((c) => !onlyFacilitator || c.facilitatorId === onlyFacilitator)
        .sort((a, b) => a.date.localeCompare(b.date) || String(a.start).localeCompare(String(b.start)));
      return { classes: list, firstClass: next };
    },
  });
}
