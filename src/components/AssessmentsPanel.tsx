import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, Spinner } from "@/components/ui";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { Assessment, AssessmentResult } from "@/lib/types";
import { ASSESSMENT_TYPE_LABELS, formatDate, friendlyError, OUTCOME_LABELS, moduleLabel } from "@/lib/utils";

type Row = AssessmentResult & { assessments: Assessment | null };

/** A learner's assessment results, grouped by module. Learners only see published results. */
export function AssessmentsPanel({ studentId, staff }: { studentId: string; staff: boolean }) {
  const canOpen = useAuth().hasRole("super_admin", "facilitator");
  const modules = useModules();
  const moduleMap = lookup(modules.data);
  const results = useQuery({
    queryKey: ["student_assessments", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessment_results").select("*, assessments(*)").eq("student_id", studentId);
      if (error) throw error;
      return ((data ?? []) as Row[]).filter((r) => r.assessments)
        .sort((x, y) => y.assessments!.assessment_date.localeCompare(x.assessments!.assessment_date));
    },
  });

  const rows = results.data ?? [];
  const byModule = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.assessments!.module_id ?? "";
    byModule.set(key, [...(byModule.get(key) ?? []), r]);
  }
  const competent = rows.filter((r) => r.outcome === "competent").length;
  const notYet = rows.filter((r) => r.outcome === "not_yet_competent").length;

  return (
    <Card>
      <CardHeader title="Assessment results"
        description={rows.length ? `${competent} competent · ${notYet} not yet competent${staff ? "" : " · results appear here once your facilitator publishes them"}` : undefined} />
      {results.isLoading ? <Spinner /> : results.error ? (
        <div className="p-4"><Alert>{friendlyError(results.error)}</Alert></div>
      ) : !rows.length ? (
        <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="No results yet"
          description={staff ? "Results show here once marks are captured under Assessment Management." : "Your results will show here once they are published."} />
      ) : (
        [...byModule.entries()].map(([moduleId, list]) => {
          const m = moduleId ? moduleMap.get(moduleId) : undefined;
          return (
            <div key={moduleId || "general"}>
              <div className="border-y border-slate-100 bg-brand-50 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-brand-800">
                {m ? `${moduleLabel(m).short} · ${m.code ? `${m.code} ` : ""}${m.title}` : "General"}
              </div>
              <ul className="divide-y divide-slate-100">
                {list.map((r) => {
                  const a = r.assessments!;
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">
                          {staff && canOpen ? <Link to={`/assessments/${a.id}`} className="hover:text-brand-700 hover:underline">{a.title}</Link> : a.title}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDate(a.assessment_date)} · {ASSESSMENT_TYPE_LABELS[a.assessment_type].split(" (")[0]}{a.attempt > 1 ? ` · re-assessment` : ""}
                          {staff && !a.published && " · not yet published"}
                        </div>
                        {r.feedback && <div className="mt-1 text-xs text-slate-600">Feedback: {r.feedback}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-700">
                          {r.status === "absent" ? "Absent" : r.status === "exempt" ? "Exempt" : `${Number(r.marks)}/${Number(a.total_marks)} · ${Number(r.percent)}%`}
                        </span>
                        {r.outcome && <Badge tone={r.outcome === "competent" ? "green" : "red"}>{OUTCOME_LABELS[r.outcome]}</Badge>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })
      )}
    </Card>
  );
}
