import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, Plus } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Select, Spinner } from "@/components/ui";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import type { Assessment, AssessmentType } from "@/lib/types";
import { ASSESSMENT_TYPE_LABELS, assessmentKind, formatDate, friendlyError, moduleLabel } from "@/lib/utils";

type Row = Assessment & { assessment_results: { status: string; outcome: string | null; percent: number | null }[] };

export default function AssessmentList() {
  const groups = useTeachingGroups();
  const modules = useModules();
  const [groupId, setGroupId] = useState("");
  const [type, setType] = useState<AssessmentType | "">("");
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);

  const list = useQuery({
    queryKey: ["assessments", groupId, type],
    queryFn: async () => {
      let q = supabase.from("assessments").select("*, assessment_results(status, outcome, percent)").order("assessment_date", { ascending: false }).limit(300);
      if (groupId) q = q.eq("group_id", groupId);
      if (type) q = q.eq("assessment_type", type);
      const { data, error } = await q;
      if (error) throw error;
      return data as Row[];
    },
  });

  return (
    <div>
      <PageHeader title="Assessment Management" description="Tests, assignments, practical and workplace tasks with mark sheets, Competent / Not yet competent results, re-assessments and moderation."
        actions={<Link to="/assessments/new"><Button variant="gold"><Plus className="h-4 w-4" /> Capture test marks</Button></Link>} />
      {!groups.isLoading && !groups.data?.length && (
        <div className="mb-4"><Alert tone="gold">You aren't allocated to any class yet. An administrator can allocate you under Academic Management → Facilitator allocation.</Alert></div>
      )}
      <div className="mb-4"><Alert tone="gold">Tests already written? Press <strong>Capture test marks</strong>, choose the kind of test and the <strong>date it was written</strong> (past dates are fine), then type each learner's mark. The marks go onto each learner's profile and their learner report. Press <strong>Publish</strong> on the mark sheet when the learners may see them.</Alert></div>
      <div className="mb-6 flex flex-wrap gap-3">
        <Select className="w-full max-w-xs" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All my classes</option>
          {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select className="w-full max-w-xs" value={type} onChange={(e) => setType(e.target.value as AssessmentType | "")}>
          <option value="">All types</option>
          {Object.entries(ASSESSMENT_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
      <Card>
        {list.isLoading ? <Spinner /> : list.error ? (
          <div className="p-4"><Alert>{friendlyError(list.error)} – if this mentions “assessments”, run migration 014 in Supabase first.</Alert></div>
        ) : !list.data?.length ? (
          <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="No assessments yet" description="Click “New assessment” to set up a test, assignment or practical task and capture marks." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Assessment</th><th className="px-4 py-3">Class</th><th className="hidden px-4 py-3 md:table-cell">Module</th>
                  <th className="px-4 py-3">Results</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((a) => {
                  const m = a.module_id ? moduleMap.get(a.module_id) : undefined;
                  const marked = a.assessment_results.filter((r) => r.status !== "exempt");
                  const comp = marked.filter((r) => r.outcome === "competent").length;
                  const nyc = marked.filter((r) => r.outcome === "not_yet_competent").length;
                  return (
                    <tr key={a.id} className="hover:bg-brand-50/50">
                      <td className="px-4 py-3">
                        <Link to={`/assessments/${a.id}`} className="font-medium text-brand-800 hover:underline">{a.title}</Link>
                        <div className="text-xs text-slate-500">{formatDate(a.assessment_date)} · {assessmentKind(a)}{a.attempt > 1 ? ` · re-assessment ${a.attempt}` : ""}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{groupMap.get(a.group_id)?.name ?? "—"}</td>
                      <td className="hidden px-4 py-3 text-slate-700 md:table-cell">{m ? <><Badge tone="green">{moduleLabel(m).short}</Badge> <span className="ml-1 whitespace-nowrap">{m.code ?? m.title}</span></> : <span className="text-slate-400">General</span>}</td>
                      <td className="px-4 py-3">
                        {!a.assessment_results.length ? <span className="text-slate-400">Not marked yet</span> : (
                          <div className="flex flex-wrap gap-1">
                            <Badge tone="green">{comp} competent</Badge>
                            {nyc > 0 && <Badge tone="red">{nyc} not yet</Badge>}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {a.published ? <Badge tone="green">Published</Badge> : <Badge>Draft</Badge>}
                          {a.moderated && <Badge tone="gold">Moderated</Badge>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
