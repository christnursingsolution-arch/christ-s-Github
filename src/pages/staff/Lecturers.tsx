import { Fragment, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Eye, Search, UserCheck } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useFacilitators, useGroupModules, useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { formatDate, friendlyError } from "@/lib/utils";
import { complianceFor, ComplianceBadge, ComplianceDetail, useCompliance, type Period } from "./LecturerCompliance";

type Lite = { id: string; group_id: string | null; facilitator_id: string | null; status: string; not_started?: boolean };

/** Management: every facilitator with their classes and learners. */
export default function Lecturers() {
  const facilitators = useFacilitators();
  const groups = useGroups();
  const allocations = useGroupModules();
  const { setPreview } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [find, setFind] = useState("");
  const [period, setPeriod] = useState<Period>("30");
  const [open, setOpen] = useState<string | null>(null);
  const comp = useCompliance(period, groups.data);
  const groupName = (id: string | null) => (id ? groups.data?.find((g) => g.id === id)?.name ?? "Class" : "No class");
  const learners = useQuery({
    queryKey: ["lecturers-learners"],
    queryFn: async () => {
      const [s, c] = await Promise.all([
        supabase.from("students").select("*").in("status", ["active", "pending"]),
        supabase.from("student_courses").select("student_id, group_id, status").eq("status", "active"),
      ]);
      if (s.error) throw s.error;
      return { students: (s.data ?? []) as Lite[], second: ((c.data ?? []) as { student_id: string; group_id: string | null }[]) };
    },
  });
  const staffFiles = useQuery({
    queryKey: ["staff-files-by-login"],
    queryFn: async () => new Map((((await supabase.from("staff_members").select("id, user_id")).data ?? []) as { id: string; user_id: string | null }[]).filter((x) => x.user_id).map((x) => [x.user_id!, x.id] as const)),
  });
  const lastRegister = useQuery({
    queryKey: ["lecturers-last-register"],
    queryFn: async () => {
      const { data } = await supabase.from("class_sessions").select("facilitator_id, session_date").order("session_date", { ascending: false }).limit(2000);
      const m = new Map<string, string>();
      for (const r of (data ?? []) as { facilitator_id: string | null; session_date: string }[]) if (r.facilitator_id && !m.has(r.facilitator_id)) m.set(r.facilitator_id, r.session_date);
      return m;
    },
  });

  const rows = useMemo(() => (facilitators.data ?? []).map((f) => {
    const classes = (groups.data ?? []).filter((g) => g.facilitator_id === f.id || (allocations.data ?? []).some((a) => a.group_id === g.id && a.facilitator_id === f.id));
    const ids = new Set(classes.map((g) => g.id));
    const started = new Set(classes.filter((g) => !(g as { not_started?: boolean }).not_started).map((g) => g.id));
    const students = learners.data?.students ?? [];
    const second = new Set((learners.data?.second ?? []).filter((c) => c.group_id && ids.has(c.group_id)).map((c) => c.student_id));
    const mine = students.filter((s) => s.facilitator_id === f.id || (s.group_id && ids.has(s.group_id)) || second.has(s.id));
    const visible = mine.filter((s) => !s.not_started && (s.facilitator_id === f.id || (s.group_id && started.has(s.group_id)) || second.has(s.id)));
    const c = comp.data ? complianceFor(f.id, classes, comp.data) : null;
    return { f, classes, learners: mine.length, visible: visible.length, waiting: mine.length - visible.length, last: lastRegister.data?.get(f.id), c };
  }), [facilitators.data, groups.data, allocations.data, learners.data, lastRegister.data, comp.data]);
  const attention = rows.filter((r) => r.c && !r.c.ok).length;
  const t = find.trim().toLowerCase();
  const shown = rows.filter((r) => !t || `${r.f.full_name} ${r.f.email ?? ""} ${r.classes.map((c) => c.name).join(" ")}`.toLowerCase().includes(t));

  function openPortal(id: string, name: string) {
    setPreview({ portal: "facilitator", userId: id, name });
    void queryClient.invalidateQueries();
    navigate("/");
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Facilitators" description="Every lecturer with the classes and learners allocated to them. Allocate classes under Settings → Classes & intakes, or a learner on their file (Facilitator)." />
      <Card>
        <CardHeader title={`${rows.length} facilitator${rows.length === 1 ? "" : "s"}${comp.data ? ` · ${attention} need${attention === 1 ? "s" : ""} attention` : ""}`}
          description="Compliant = every timetable period has a register, at least one lesson plan was uploaded and assessments older than a week are marked. Press “Work” to see what they uploaded." />
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          <Select className="w-44" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </Select>
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search a facilitator or class…" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
        </div>
        {facilitators.isLoading || groups.isLoading || learners.isLoading ? <Spinner /> : facilitators.error ? <div className="p-4"><Alert>{friendlyError(facilitators.error)}</Alert></div>
          : !shown.length ? <EmptyState icon={<UserCheck className="h-6 w-6" />} title="No facilitators" description="Give someone the Facilitator role under Settings → Users & roles." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Facilitator</th><th className="px-4 py-2">Classes</th><th className="px-4 py-2 text-right">Learners</th><th className="px-4 py-2">Last register</th><th className="px-4 py-2">Compliance</th><th className="px-4 py-2" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r, i) => (
                  <Fragment key={r.f.id}>
                  <tr className="align-top">
                    <td className="px-4 py-3 text-slate-400">{i + 1}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-brand-900">{r.f.full_name || r.f.email}</div>
                      <div className="text-xs text-slate-500">{[r.f.email, r.f.phone].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-4 py-3">
                      {!r.classes.length ? <span className="text-xs text-red-700">No class allocated</span> : (
                        <div className="flex flex-wrap gap-1">
                          {r.classes.map((c) => <Badge key={c.id} tone={(c as { not_started?: boolean }).not_started ? "red" : c.facilitator_id === r.f.id ? "green" : "blue"}>
                            {c.name}{c.facilitator_id !== r.f.id ? " (module)" : ""}{(c as { not_started?: boolean }).not_started ? " · not started" : ""}
                          </Badge>)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-semibold text-slate-800">{r.visible}</div>
                      {r.waiting > 0 && <div className="text-xs text-red-700">+{r.waiting} waiting</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{r.last ? formatDate(r.last) : "—"}</td>
                    <td className="px-4 py-3">
                      {!r.c ? <span className="text-xs text-slate-400">Checking…</span> : (
                        <div><ComplianceBadge c={r.c} />{!r.c.ok && <div className="mt-1 text-xs text-red-700">{r.c.reasons.join(" · ")}</div>}
                          <div className="mt-1 text-xs text-slate-500">{r.c.plans.length} lesson plan{r.c.plans.length === 1 ? "" : "s"} · {r.c.registers} register{r.c.registers === 1 ? "" : "s"}</div></div>
                      )}
                    </td>
                    <td className="space-y-1 px-4 py-3 text-right">
                      {staffFiles.data?.get(r.f.id)
                        ? <Link to={`/facilitators/${staffFiles.data.get(r.f.id)}?tab=work`}><Button size="sm" variant="gold">Profile</Button></Link>
                        : <Link to="/facilitators/new"><Button size="sm" variant="outline" title="This login has no staff file yet">Add staff file</Button></Link>}{" "}
                      {r.c && <Button size="sm" variant="outline" onClick={() => setOpen(open === r.f.id ? null : r.f.id)}>{open === r.f.id ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Work</Button>}
                      <Button size="sm" variant="outline" onClick={() => openPortal(r.f.id, r.f.full_name || r.f.email || "Facilitator")} title="See and work in their portal exactly like them">
                        <Eye className="h-3.5 w-3.5" /> Open portal
                      </Button>
                    </td>
                  </tr>
                  {open === r.f.id && r.c && <tr><td colSpan={7} className="p-0"><ComplianceDetail c={r.c} groupName={groupName} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
