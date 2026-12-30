import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, NotebookPen } from "lucide-react";
import { Link } from "react-router-dom";
import { Alert, Badge, Card, CardHeader, EmptyState, Select, Spinner } from "@/components/ui";
import { assessmentKind, formatDate, moduleLabel } from "@/lib/utils";
import type { Assessment } from "@/lib/types";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { useGroupModules, useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { StaffSubmission } from "@/lib/types";
import { portalError, SubmissionList, WORK_CATEGORIES } from "@/pages/staffportal/portalShared";
import { LessonPlanViewer, type LessonPlanData } from "@/pages/staffportal/LessonPlanForm";
import { complianceFor, ComplianceBadge, ComplianceDetail, useCompliance, type Period } from "./LecturerCompliance";

/** Management: everything a staff member submitted (lesson plans, marked scripts, reports …), to review. */
export function StaffWorkCard({ staffId, name }: { staffId: string; name: string }) {
  const [cat, setCat] = useState("");
  const [viewing, setViewing] = useState<LessonPlanData | null>(null);
  const work = useQuery({
    queryKey: ["staff_submissions", "staff", staffId],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_submissions").select("*").eq("staff_id", staffId).order("created_at", { ascending: false });
      if (error) throw error;
      return data as StaffSubmission[];
    },
  });
  const rows = (work.data ?? []).filter((w) => !cat || w.category === cat);
  const waiting = (work.data ?? []).filter((w) => w.status === "submitted").length;
  return (
    <Card>
      <CardHeader title={`Submitted work${waiting ? ` · ${waiting} to review` : ""}`} description="Lesson plans, marked scripts, reports and evidence this staff member submitted. Open, then mark Reviewed or Needs changes."
        action={<Select className="w-52" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All types</option>
          {Object.entries(WORK_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>} />
      {work.isLoading ? <Spinner /> : work.error ? <div className="p-4"><Alert>{portalError(work.error)}</Alert></div>
        : !rows.length ? <EmptyState icon={<NotebookPen className="h-6 w-6" />} title="Nothing submitted yet" />
        : <SubmissionList items={rows} reviewer staffNames={new Map([[staffId, name]])} onOpenPlan={(s) => setViewing((s as { plan?: LessonPlanData }).plan!)} />}
      {viewing && <LessonPlanViewer plan={viewing} onClose={() => setViewing(null)} />}
    </Card>
  );
}

/** Management: is the lecturer up to date – registers vs timetable, lesson plans, marking. */
export function LecturerComplianceCard({ userId }: { userId: string }) {
  const [period, setPeriod] = useState<Period>("30");
  const groups = useGroups();
  const allocations = useGroupModules();
  const comp = useCompliance(period, groups.data);
  const classes = useMemo(() => (groups.data ?? []).filter((g) => g.facilitator_id === userId || (allocations.data ?? []).some((a) => a.group_id === g.id && a.facilitator_id === userId)), [groups.data, allocations.data, userId]);
  const c = comp.data ? complianceFor(userId, classes, comp.data) : null;
  const groupName = (id: string | null) => (id ? groups.data?.find((g) => g.id === id)?.name ?? "Class" : "No class");
  return (
    <Card>
      <CardHeader title="Compliance" description={c && !c.ok ? c.reasons.join(" · ") : "Registers against the timetable, lesson plans and marking."}
        action={<div className="flex items-center gap-2">{c && <ComplianceBadge c={c} />}
          <Select className="w-40" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
          </Select></div>} />
      {!c ? <Spinner /> : <ComplianceDetail c={c} groupName={groupName} />}
    </Card>
  );
}

type TestRow = Assessment & { assessment_results: { status: string; outcome: string | null; percent: number | null }[] };

/** Management: every test / assessment this facilitator captured, with how many learners were marked and the average. */
export function TestsMarksCard({ userId }: { userId: string }) {
  const groups = useGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const [groupId, setGroupId] = useState("");
  const tests = useQuery({
    queryKey: ["assessments", "by-facilitator", userId],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessments").select("*, assessment_results(status, outcome, percent)")
        .or(`facilitator_id.eq.${userId},created_by.eq.${userId}`).order("assessment_date", { ascending: false }).limit(500);
      if (error) throw error;
      return data as unknown as TestRow[];
    },
  });
  const rows = (tests.data ?? []).filter((t) => !groupId || t.group_id === groupId);
  const classes = [...new Set((tests.data ?? []).map((t) => t.group_id))];
  const unmarked = rows.filter((t) => !t.assessment_results.length).length;
  return (
    <Card>
      <CardHeader title={`Tests & marks captured · ${rows.length}${unmarked ? ` · ${unmarked} without marks` : ""}`}
        description="Every class test, quiz, assignment, exam or practical this facilitator captured. Open one to see each learner's mark. The marks are also on each learner's profile and report."
        action={classes.length > 1 ? <Select className="w-52" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All their classes</option>
          {classes.map((g) => <option key={g} value={g}>{groupMap.get(g)?.name ?? "Class"}</option>)}
        </Select> : undefined} />
      {tests.isLoading ? <Spinner /> : tests.error ? <div className="p-4"><Alert>{String((tests.error as Error).message)}</Alert></div>
        : !rows.length ? <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="No tests captured yet" description="The facilitator captures marks under TEACHING → Assessment → Capture test marks." />
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Date written</th><th className="px-4 py-3">Test</th><th className="px-4 py-3">Class · module</th><th className="px-4 py-3 text-right">Marked</th><th className="px-4 py-3 text-right">Average</th><th className="px-4 py-3">Results</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((t) => {
                  const marked = t.assessment_results.filter((r) => r.status === "marked");
                  const pcts = marked.map((r) => Number(r.percent)).filter((n) => !Number.isNaN(n));
                  const avg = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null;
                  const comp = t.assessment_results.filter((r) => r.outcome === "competent").length;
                  const nyc = t.assessment_results.filter((r) => r.outcome === "not_yet_competent").length;
                  const absent = t.assessment_results.filter((r) => r.status === "absent").length;
                  const m = t.module_id ? moduleMap.get(t.module_id) : undefined;
                  return (
                    <tr key={t.id} className="hover:bg-brand-50/50">
                      <td className="whitespace-nowrap px-4 py-3">{formatDate(t.assessment_date)}</td>
                      <td className="px-4 py-3"><Link to={`/assessments/${t.id}`} className="font-medium text-brand-800 hover:underline">{t.title}</Link><div className="text-xs text-slate-500">{assessmentKind(t)} · out of {Number(t.total_marks)}{t.attempt > 1 ? " · re-assessment" : ""}</div></td>
                      <td className="px-4 py-3 text-slate-700">{groupMap.get(t.group_id)?.name ?? "—"}{m && <div className="text-xs text-slate-500">{moduleLabel(m).short} · {m.code ?? m.title}</div>}</td>
                      <td className="px-4 py-3 text-right">{marked.length}{absent ? <div className="text-xs text-red-600">{absent} absent</div> : null}</td>
                      <td className="px-4 py-3 text-right font-semibold">{avg == null ? "—" : `${avg}%`}</td>
                      <td className="px-4 py-3">{!t.assessment_results.length ? <Badge tone="red">No marks yet</Badge> : <div className="flex flex-wrap gap-1"><Badge tone="green">{comp} competent</Badge>{nyc > 0 && <Badge tone="red">{nyc} not yet</Badge>}</div>}</td>
                      <td className="px-4 py-3"><div className="flex flex-wrap gap-1">{t.published ? <Badge tone="green">Published</Badge> : <Badge>Draft</Badge>}{t.moderated && <Badge tone="gold">Moderated</Badge>}</div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  );
}
