import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NotebookPen } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, Select, Spinner } from "@/components/ui";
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
