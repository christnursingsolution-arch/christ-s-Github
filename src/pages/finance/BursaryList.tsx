import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText, HandCoins } from "lucide-react";
import { Alert, Badge, EmptyState, Spinner } from "@/components/ui";
import { COVER_LABELS } from "@/components/BursaryPanel";
import { supabase } from "@/lib/supabase";
import { useQualifications } from "@/hooks/useReferenceData";
import { cn, formatRand, friendlyError } from "@/lib/utils";
import { personOf, type BursaryRow } from "./NewInvoice";

const STATUS = {
  not_checked: { label: "Not checked yet", tone: "gold" },
  confirmed: { label: "Confirmed", tone: "green" },
  declined: { label: "Declined", tone: "red" },
} as const;

/** Every learner / applicant with a bursary, with a quick way to invoice or quote the sponsor. */
export function BursaryList({ search, showTotals }: { search: string; showTotals: boolean }) {
  const quals = useQualifications();
  const [status, setStatus] = useState<"all" | keyof typeof STATUS>("all");
  const q = useQuery({
    queryKey: ["bursaries", "list"],
    queryFn: async () => {
      const { data, error } = await supabase.from("bursaries").select("*, students(id, first_names, surname, student_number), applications(id, first_names, surname, reference_number)")
        .order("created_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return data as BursaryRow[];
    },
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <div className="p-4"><Alert>{friendlyError(q.error)}</Alert></div>;
  const all = q.data ?? [];
  const t = search.trim().toLowerCase();
  const rows = all.filter((b) => status === "all" || b.status === status).filter((b) => !t || [b.provider, b.reference, personOf(b), b.students?.student_number, b.applications?.reference_number].some((v) => v?.toLowerCase().includes(t)));
  const sum = (list: BursaryRow[]) => list.reduce((s, b) => s + Number(b.amount ?? 0), 0);
  const confirmed = all.filter((b) => b.status === "confirmed");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 text-sm">
        {(["all", "not_checked", "confirmed", "declined"] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} className={cn("rounded-full border px-3 py-1", status === s ? "border-brand-800 bg-brand-800 text-white" : "border-slate-300 text-slate-600 hover:bg-brand-50")}>
            {s === "all" ? `All (${all.length})` : `${STATUS[s].label} (${all.filter((b) => b.status === s).length})`}
          </button>
        ))}
        {showTotals && <span className="ml-auto text-slate-600">Confirmed bursaries: <strong>{confirmed.length}</strong> · <strong>{formatRand(sum(confirmed))}</strong></span>}
      </div>
      {!rows.length ? (
        <EmptyState icon={<HandCoins className="h-6 w-6" />} title={all.length ? "No bursaries match" : "No bursaries yet"}
          description="A bursary is added on the learner's file (Student Management → open the learner → Bursary) or comes in with an online application." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Learner / applicant</th><th className="px-4 py-3">Sponsor</th><th className="hidden px-4 py-3 md:table-cell">Course</th><th className="hidden px-4 py-3 md:table-cell">Pays for</th>
                <th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3">Status</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((b) => (
                <tr key={b.id} className="hover:bg-brand-50/50">
                  <td className="px-4 py-3">
                    {b.students ? <Link to={`/students/${b.students.id}`} className="font-medium text-slate-800 hover:text-brand-700">{personOf(b)}</Link>
                      : b.applications ? <Link to={`/admissions/${b.applications.id}`} className="font-medium text-slate-800 hover:text-brand-700">{personOf(b)}</Link> : "—"}
                    <div className="text-xs text-slate-500">{b.students?.student_number ?? (b.applications ? `Application ${b.applications.reference_number}` : "")}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{b.provider}</div>
                    <div className="text-xs text-slate-500">{[b.reference && `ref. ${b.reference}`, b.contact_name, b.contact_phone, b.contact_email].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{quals.data?.find((q) => q.id === (b as { qualification_id?: string | null }).qualification_id)?.title ?? "—"}</td>
                  <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{b.covers.map((c) => COVER_LABELS[c] ?? c).join(", ") || "—"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{b.amount != null ? formatRand(b.amount) : "—"}</td>
                  <td className="px-4 py-3"><Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge></td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-xs">
                    {b.status !== "declined" && <>
                      <Link to={`/finance/new?type=invoice&bursary=${b.id}`} className="font-medium text-brand-700 hover:underline"><FileText className="mr-0.5 inline h-3.5 w-3.5" />Invoice sponsor</Link>
                      <span className="mx-1 text-slate-300">|</span>
                      <Link to={`/finance/new?type=quotation&bursary=${b.id}`} className="font-medium text-brand-700 hover:underline">Quotation</Link>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
