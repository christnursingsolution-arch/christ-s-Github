import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, CardHeader, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

type Row = { id: string; first_names: string; surname: string; student_number: string; status: string; qualification_id: string | null; group_id: string | null };

/** Learners (active or pending) who have no payment plan yet – open their file to set one up. */
export default function NoPaymentPlan() {
  const quals = useQualifications();
  const groups = useGroups();
  const [course, setCourse] = useState("");
  const [find, setFind] = useState("");
  const q = useQuery({
    queryKey: ["no-payment-plan"],
    queryFn: async () => {
      const [st, pl, nd, af] = await Promise.all([
        supabase.from("students").select("id, first_names, surname, student_number, status, qualification_id, group_id").in("status", ["active", "pending"]).order("first_names"),
        supabase.from("student_fee_plans").select("student_id"),
        supabase.from("students").select("id").eq("fees_not_due" as never, true as never),
        supabase.from("students").select("id").eq("academy_funded" as never, true as never),
      ]);
      if (st.error) throw st.error;
      const funded = new Set(af.error ? [] : ((af.data ?? []) as { id: string }[]).map((x) => x.id));   // academy bursary: no plan needed
      const withPlan = new Set(((pl.data ?? []) as { student_id: string }[]).map((p) => p.student_id));
      const notDue = new Set(nd.error ? [] : ((nd.data ?? []) as { id: string }[]).map((x) => x.id));
      return ((st.data ?? []) as Row[]).filter((s) => !withPlan.has(s.id) && !funded.has(s.id)).map((s) => ({ ...s, notDue: notDue.has(s.id) }));
    },
  });
  const qName = useMemo(() => new Map((quals.data ?? []).map((x) => [x.id, x.title])), [quals.data]);
  const gName = useMemo(() => new Map((groups.data ?? []).map((x) => [x.id, x.name])), [groups.data]);
  const rows = (q.data ?? []).filter((r) => !course || r.qualification_id === course)
    .filter((r) => !find.trim() || `${r.first_names} ${r.surname} ${r.student_number}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div>
      <PageHeader title="Learners without a payment plan" description="Active and pending learners who have no payment plan yet. Open the learner's file and set up the plan under School fees – only then do their school fees, statements and reminders work." />
      <Card>
        <CardHeader title={`${rows.length} learner${rows.length === 1 ? "" : "s"} without a payment plan`} />
        <div className="space-y-3 px-5 pb-5">
          <div className="flex flex-wrap gap-2">
            <Select className="w-64" value={course} onChange={(e) => setCourse(e.target.value)}>
              <option value="">All courses</option>
              {(quals.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </Select>
            <Input className="w-64" placeholder="Search name or student number…" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          {q.isLoading ? <Spinner /> : q.error ? <Alert>{friendlyError(q.error)}</Alert> : rows.length === 0 ? (
            <EmptyState title="Everyone has a payment plan" description="All active and pending learners have a payment plan." />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr><th className="px-3 py-2">Learner</th><th className="px-3 py-2">Course</th><th className="px-3 py-2">Class</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="px-3 py-2">{r.first_names} {r.surname}<div className="text-xs text-slate-500">{r.student_number}</div></td>
                      <td className="px-3 py-2">{(r.qualification_id && qName.get(r.qualification_id)) || "–"}</td>
                      <td className="px-3 py-2">{(r.group_id && gName.get(r.group_id)) || <span className="text-slate-400">no class</span>}</td>
                      <td className="px-3 py-2"><Badge tone={r.status === "active" ? "green" : "gold"}>{r.status === "active" ? "Active" : "Pending"}</Badge>{r.notDue && <div className="mt-1"><Badge tone="slate">Fees not due yet</Badge></div>}</td>
                      <td className="px-3 py-2 text-right"><Link className="font-medium text-brand-700 underline" to={`/students/${r.id}`}>Set up plan</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
