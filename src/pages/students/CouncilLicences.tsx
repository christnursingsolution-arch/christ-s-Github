import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Paperclip } from "lucide-react";
import { Alert, Badge, Card, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { LicenceReview, LICENCE_STATUS, isExpired, openLicenceFile, type CouncilLicence } from "@/components/CouncilLicence";
import { supabase } from "@/lib/supabase";
import { cn, formatDate, formatDateTime, friendlyError } from "@/lib/utils";

type Tab = "pending" | "approved" | "declined" | "all";
const TABS: { key: Tab; label: string }[] = [
  { key: "pending", label: "Waiting for approval" }, { key: "approved", label: "Approved" }, { key: "declined", label: "Declined" }, { key: "all", label: "All" },
];

/** Council (SACSSP) licences uploaded by Social Auxiliary Worker learners. Administrators and Management approve or decline. */
export default function CouncilLicences() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("pending");
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["council-licences", "all"],
    queryFn: async () => {
      const { data, error } = await supabase.from("council_licences")
        .select("*, students(id, first_names, surname, student_number)").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as (CouncilLicence & { students: { id: string; first_names: string; surname: string; student_number: string } | null })[];
    },
  });
  const rows = list.data ?? [];
  const count = (t: Tab) => (t === "all" ? rows.length : rows.filter((r) => r.status === t).length);
  const shown = tab === "all" ? rows : rows.filter((r) => r.status === tab);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["council-licences"] }); qc.invalidateQueries({ queryKey: ["nav-badges"] }); };

  return (
    <div>
      <PageHeader title="Council licences" description="Social Auxiliary Worker learners upload their licence from the council (SACSSP). Check each one and approve or decline it. The learner is told either way." />
      <div className="mb-4 flex flex-wrap gap-1">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            {t.label} ({count(t.key)})
          </button>
        ))}
      </div>
      {(error || list.error) && <div className="mb-3"><Alert>{error ?? friendlyError(list.error)}</Alert></div>}
      {list.isLoading ? <Spinner /> : shown.length === 0 ? (
        <Card><EmptyState icon={<BadgeCheck className="h-8 w-8" />} title={tab === "pending" ? "Nothing waiting" : "None here"} description={tab === "pending" ? "All uploaded licences have been checked." : undefined} /></Card>
      ) : (
        <div className="space-y-3">
          {shown.map((l) => (
            <Card key={l.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    {l.students ? <Link to={`/students/${l.students.id}`} className="font-semibold text-brand-800 hover:underline">{l.students.first_names} {l.students.surname}</Link> : <span>Learner</span>}
                    <span className="text-xs text-slate-500">{l.students?.student_number}</span>
                    <Badge tone={LICENCE_STATUS[l.status].tone}>{LICENCE_STATUS[l.status].label}</Badge>
                    {isExpired(l) && <Badge tone="red">Expired</Badge>}
                  </div>
                  <div className="text-slate-600">
                    {l.council} · Reg. no. <span className="font-medium text-slate-900">{l.registration_number ?? "not given"}</span>
                    {l.expiry_date && <> · valid until {formatDate(l.expiry_date)}</>}
                  </div>
                  <div className="text-xs text-slate-500">Uploaded {formatDateTime(l.created_at)}
                    {l.reviewed_at && <> · {l.status === "approved" ? "approved" : "declined"} by {l.reviewed_by_name ?? "staff"} on {formatDateTime(l.reviewed_at)}</>}</div>
                  {l.decline_reason && <div className="text-xs text-red-700">Reason: {l.decline_reason}</div>}
                  <button onClick={() => openLicenceFile(l.file_path).catch((e) => setError(friendlyError(e)))} className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                    <Paperclip className="h-3.5 w-3.5" /> View the licence
                  </button>
                </div>
                {l.status === "pending" && <div className="w-full sm:w-auto sm:min-w-72"><LicenceReview licence={l} onDone={refresh} /></div>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
