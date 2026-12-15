import { useQuery } from "@tanstack/react-query";
import { Printer, Users } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Spinner } from "@/components/ui";
import { lookup, useFacilitators, useQualifications } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { fetchClassLearners } from "@/lib/classLearners";
import type { Student } from "@/lib/types";
import { formatDate, friendlyError } from "@/lib/utils";
import { localToday } from "./DayReport";

type Learner = Pick<Student, "id" | "first_names" | "surname" | "student_number" | "status">;

/**
 * The class list: learners in alphabetical order (surname, then first names), numbered.
 * What you see on screen is exactly what prints.
 */
export default function ClassList({ groupId }: { groupId: string }) {
  const groups = useTeachingGroups();
  const quals = useQualifications();
  const facilitators = useFacilitators();
  const group = groups.data?.find((g) => g.id === groupId);
  const course = quals.data?.find((q) => q.id === group?.qualification_id);
  const facilitator = lookup(facilitators.data).get(group?.facilitator_id ?? "");

  const list = useQuery({
    queryKey: ["class-list", groupId],
    enabled: Boolean(groupId),
    queryFn: () => fetchClassLearners<Learner>(groupId, ["active", "pending"], "id, first_names, surname, student_number, status"),
  });

  if (!groupId) return <Card><EmptyState icon={<Users className="h-6 w-6" />} title="Choose a class" description="Select a class above to see and print its class list." /></Card>;
  if (list.isLoading) return <Spinner />;
  if (list.error) return <Alert>{friendlyError(list.error)}</Alert>;
  const rows = list.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Button type="button" variant="gold" onClick={() => window.print()} disabled={!rows.length}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
        <span className="text-sm text-slate-500">The printed list is exactly the same as the list below.</span>
      </div>
      <Card className="print:border-0 print:shadow-none">
        <div className="border-b border-slate-100 px-5 py-4 print:px-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Christ Nursing Solution Academy · Class list</div>
          <h2 className="mt-1 text-xl font-bold text-brand-900">{group?.name ?? "Class"}</h2>
          <div className="mt-1 grid gap-x-6 gap-y-0.5 text-sm text-slate-600 sm:grid-cols-2 print:grid-cols-2">
            {course && <div>Course: <span className="text-slate-800">{course.title}</span></div>}
            <div>Facilitator: <span className="text-slate-800">{facilitator?.full_name || "—"}</span></div>
            <div>Learners: <span className="text-slate-800">{rows.length}</span></div>
            <div>Date: <span className="text-slate-800">{formatDate(localToday())}</span></div>
          </div>
        </div>
        {!rows.length ? <EmptyState title="No learners in this class" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr>
                  <th className="w-10 px-3 py-2">No.</th>
                  <th className="px-3 py-2">Surname</th>
                  <th className="px-3 py-2">First name(s)</th>
                  <th className="px-3 py-2">Student number</th>
                  <th className="w-40 px-3 py-2">Signature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((l, i) => (
                  <tr key={l.id} className="break-inside-avoid">
                    <td className="px-3 py-2 text-slate-500">{i + 1}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{l.surname}</td>
                    <td className="px-3 py-2 text-slate-800">{l.first_names}{l.status === "pending" && <span className="ml-2"><Badge tone="gold">Pending</Badge></span>}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">{l.student_number}</td>
                    <td className="px-3 py-2"><div className="h-5 border-b border-slate-300" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
