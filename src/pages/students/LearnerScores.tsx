import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { Alert, Badge, Card, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { BAND_TONE, scoreColour, scoreMissing } from "@/components/LearnerScore";
import { lookup, useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { cn, friendlyError } from "@/lib/utils";

interface Row { student_id: string; score: number; band: string; payments: number | null; attendance: number | null; work: number | null; conduct: number | null }
interface Learner { id: string; first_names: string; surname: string; student_number: string; group_id: string | null }

const BANDS = ["Excellent", "Good", "Fair", "Needs attention"];

/** All current learners with their learner score (update 106). */
export default function LearnerScores() {
  const groups = useGroups();
  const groupMap = lookup(groups.data);
  const data = useQuery({
    queryKey: ["learner_score", "all"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("learner_scores" as never, {} as never);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Row[];
      const ids = rows.map((r) => r.student_id);
      const learners = ids.length
        ? (await supabase.from("students").select("id, first_names, surname, student_number, group_id").in("id", ids)).data ?? []
        : [];
      const byId = new Map((learners as Learner[]).map((l) => [l.id, l]));
      return rows.map((r) => ({ ...r, learner: byId.get(r.student_id) }));
    },
  });
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [band, setBand] = useState("");
  const [order, setOrder] = useState<"low" | "high" | "name">("low");

  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (data.data ?? [])
      .filter((r) => !group || r.learner?.group_id === group)
      .filter((r) => !band || r.band === band)
      .filter((r) => !t || [r.learner?.first_names, r.learner?.surname, r.learner?.student_number, `${r.learner?.first_names} ${r.learner?.surname}`]
        .some((v) => v?.toLowerCase().includes(t)))
      .sort((a, b) => order === "name"
        ? `${a.learner?.surname} ${a.learner?.first_names}`.localeCompare(`${b.learner?.surname} ${b.learner?.first_names}`)
        : order === "low" ? a.score - b.score : b.score - a.score);
  }, [data.data, search, group, band, order]);

  const counts = BANDS.map((b) => ({ b, n: (data.data ?? []).filter((r) => r.band === b).length }));
  const cell = (n: number | null) => <span className={cn("font-semibold", scoreColour(n))}>{n == null ? "—" : n}</span>;

  return (
    <div>
      <PageHeader title="Learner scores"
        description="A score out of 100 for each learner: payments (30%), class attendance (30%), work & assessments (20%) and attitude & discipline (20%). Open a learner to see why, and to add Good or Concern notes." />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {counts.map(({ b, n }) => (
          <button key={b} type="button" onClick={() => setBand(band === b ? "" : b)}
            className={cn("rounded-xl border p-3 text-left transition", band === b ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:border-brand-300")}>
            <div className="text-xs text-slate-500">{b}</div>
            <div className="text-xl font-bold text-brand-900">{n}</div>
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Input className="w-64" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search learner or number" />
        <Select className="w-56" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">All classes</option>
          {(groups.data ?? []).filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select className="w-52" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
          <option value="low">Lowest score first</option>
          <option value="high">Highest score first</option>
          <option value="name">By surname</option>
        </Select>
      </div>
      <Card>
        {data.isLoading ? <Spinner /> : data.error ? (
          <div className="p-5"><Alert tone="gold">{scoreMissing(data.error) ? "Please run update 106 in Supabase first (SQL editor), then refresh." : friendlyError(data.error)}</Alert></div>
        ) : !rows.length ? (
          <EmptyState icon={<Gauge className="h-6 w-6" />} title="No learners here" description="Current learners show here with their score." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr>
                  <th className="px-4 py-2">Learner</th><th className="px-4 py-2">Class</th>
                  <th className="px-4 py-2 text-right">Score</th><th className="px-4 py-2"></th>
                  <th className="px-4 py-2 text-right">Payments</th><th className="px-4 py-2 text-right">Attendance</th>
                  <th className="px-4 py-2 text-right">Work</th><th className="px-4 py-2 text-right">Attitude</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.student_id} className="hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <Link to={`/students/${r.student_id}`} className="font-medium text-brand-700 hover:underline">{r.learner ? `${r.learner.first_names} ${r.learner.surname}` : "Learner"}</Link>
                      <div className="text-xs text-slate-500">{r.learner?.student_number}</div>
                    </td>
                    <td className="px-4 py-2 text-slate-600">{groupMap.get(r.learner?.group_id ?? "")?.name ?? "—"}</td>
                    <td className={cn("px-4 py-2 text-right text-lg font-bold", scoreColour(r.score))}>{r.score}</td>
                    <td className="px-4 py-2"><Badge tone={BAND_TONE[r.band] ?? "slate"}>{r.band}</Badge></td>
                    <td className="px-4 py-2 text-right">{cell(r.payments)}</td>
                    <td className="px-4 py-2 text-right">{cell(r.attendance)}</td>
                    <td className="px-4 py-2 text-right">{cell(r.work)}</td>
                    <td className="px-4 py-2 text-right">{cell(r.conduct)}</td>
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
