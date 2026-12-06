import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { Alert, Badge, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { FeeAccount, Student } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError, fullName } from "@/lib/utils";

export default function Finance() {
  const settings = useInstitutionSettings();
  const [tab, setTab] = useState<"arrears" | "all">("arrears");
  const [search, setSearch] = useState("");

  const accounts = useQuery({
    queryKey: ["fee_accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_accounts");
      if (error) throw error;
      const rows = (data ?? []) as FeeAccount[];
      const ids = rows.map((r) => r.student_id);
      const { data: students, error: e2 } = ids.length ? await supabase.from("students").select("*").in("id", ids) : { data: [], error: null };
      if (e2) throw e2;
      const map = new Map((students as Student[]).map((s) => [s.id, s]));
      return rows.map((r) => ({ ...r, student: map.get(r.student_id) }));
    },
  });

  const all = accounts.data ?? [];
  const totals = useMemo(() => ({
    outstanding: all.reduce((s, a) => s + Number(a.outstanding), 0),
    overdue: all.reduce((s, a) => s + Number(a.overdue_balance), 0),
    penalties: all.reduce((s, a) => s + Number(a.penalties), 0),
    inArrears: all.filter((a) => Number(a.overdue_balance) > 0).length,
  }), [all]);

  const rows = all
    .filter((a) => tab === "all" || Number(a.overdue_balance) > 0)
    .filter((a) => {
      const t = search.trim().toLowerCase();
      return !t || [a.student?.first_names, a.student?.surname, a.student?.student_number].some((v) => v?.toLowerCase().includes(t));
    })
    .sort((a, b) => Number(b.overdue_balance) - Number(a.overdue_balance));

  const st = settings.data;
  return (
    <div>
      <PageHeader title="Financial Management" description={st ? `Tuition accounts. Monthly payments open on the ${st.payment_window_start_day}th and are due by the ${st.payment_due_day}th of the next month; late payments get a ${Number(st.late_penalty_percent)}% penalty.` : "Tuition accounts."} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        {[
          ["Total outstanding", formatRand(totals.outstanding), "text-brand-900"],
          ["Overdue now", formatRand(totals.overdue), totals.overdue > 0 ? "text-red-700" : "text-brand-900"],
          ["Penalties charged", formatRand(totals.penalties), "text-brand-900"],
          ["Learners in arrears", String(totals.inArrears), totals.inArrears > 0 ? "text-red-700" : "text-brand-900"],
        ].map(([label, value, cls]) => (
          <Card key={label} className="p-4"><div className="text-xs text-slate-500">{label}</div><div className={cn("mt-1 text-xl font-bold", cls)}>{value}</div></Card>
        ))}
      </div>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
          <div className="flex gap-1">
            {(["arrears", "all"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                {t === "arrears" ? "In arrears" : "All accounts"}
              </button>
            ))}
          </div>
          <Input className="w-full sm:w-72" placeholder="Search name or student number…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {accounts.isLoading ? <Spinner /> : accounts.error ? <div className="p-4"><Alert>{friendlyError(accounts.error)}</Alert></div> : !rows.length ? (
          <EmptyState icon={<Wallet className="h-6 w-6" />} title={tab === "arrears" ? "No learners in arrears" : "No payment plans yet"}
            description="Set up a payment plan on each learner's file (Student Management → open the learner → Tuition fees)." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Learner</th><th className="px-4 py-3">Plan</th><th className="px-4 py-3 text-right">Overdue</th>
                  <th className="hidden px-4 py-3 text-right md:table-cell">Penalties</th><th className="px-4 py-3 text-right">Outstanding</th><th className="hidden px-4 py-3 sm:table-cell">Next payment</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.student_id} className="hover:bg-brand-50/50">
                    <td className="px-4 py-3">
                      <Link to={`/students/${a.student_id}`} className="font-medium text-slate-800 hover:text-brand-700">{a.student ? fullName(a.student) : "—"}</Link>
                      <div className="text-xs text-slate-500">{a.student?.student_number}</div>
                    </td>
                    <td className="px-4 py-3"><Badge tone={a.plan === "monthly" ? "gold" : "green"}>{a.plan === "monthly" ? "Monthly" : "Full"}</Badge></td>
                    <td className="px-4 py-3 text-right">{Number(a.overdue_balance) > 0 ? <span className="font-semibold text-red-700">{formatRand(a.overdue_balance)}</span> : <span className="text-slate-400">—</span>}
                      {a.months_overdue > 0 && <div className="text-xs text-red-600">{a.months_overdue} month{a.months_overdue > 1 ? "s" : ""} late</div>}</td>
                    <td className="hidden px-4 py-3 text-right md:table-cell">{Number(a.penalties) > 0 ? formatRand(a.penalties) : <span className="text-slate-400">—</span>}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatRand(a.outstanding)}</td>
                    <td className="hidden px-4 py-3 sm:table-cell">{a.next_due_date ? <>{formatRand(a.next_due_amount)} <span className="text-xs text-slate-500">by {formatDate(a.next_due_date)}</span></> : <span className="text-slate-400">—</span>}</td>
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
