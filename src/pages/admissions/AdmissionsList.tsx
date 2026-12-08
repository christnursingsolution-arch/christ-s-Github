import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Inbox, Search, Share2 } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { ApplicationStatusBadge } from "@/components/StatusBadges";
import { BulkDeleteBar, SelectAllBox, useSelection } from "@/components/BulkDelete";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useQualifications } from "@/hooks/useReferenceData";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import type { Application, ApplicationStatus, Payment } from "@/lib/types";
import { APP_STATUS_LABELS, APPLICATION_FORM_PATH, cn, formatDate, friendlyError, fullName } from "@/lib/utils";
import { applicationLink } from "@/lib/portalHost";

const TABS: { key: ApplicationStatus | "open" | "all"; label: string }[] = [
  { key: "open", label: "To review" },
  { key: "provisionally_accepted", label: "Provisional" },
  { key: "approved", label: "Approved" },
  { key: "enrolled", label: "Enrolled" },
  { key: "rejected", label: APP_STATUS_LABELS.rejected },
  { key: "all", label: "All" },
];
const isOpen = (s: ApplicationStatus) => s === "submitted" || s === "under_review";

function ShareLink() {
  const url = applicationLink(APPLICATION_FORM_PATH);
  const [copied, setCopied] = useState(false);
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Apply to study at Christ Nursing Solution: ${url}`)}`;
  return (
    <Card className="mb-6 flex flex-wrap items-center gap-4 border-gold-300 bg-gold-100/60 p-4">
      <Share2 className="h-5 w-5 text-gold-700" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-brand-900">Public application link</div>
        <div className="truncate font-mono text-sm text-brand-700">{url}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copied" : "Copy link"}
        </Button>
        <a href={whatsapp} target="_blank" rel="noreferrer"><Button size="sm" variant="primary">Share on WhatsApp</Button></a>
        <a href={url} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost"><ExternalLink className="h-4 w-4" /> Open form</Button></a>
      </div>
    </Card>
  );
}

export default function AdmissionsList() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("open");
  const [search, setSearch] = useState("");
  const isManagement = useAuth().hasRole("super_admin");
  const queryClient = useQueryClient();
  const sel = useSelection();
  const quals = useQualifications();
  const qualMap = lookup(quals.data);
  const apps = useQuery({
    queryKey: ["applications"],
    queryFn: async () => {
      const { data, error } = await supabase.from("applications").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data as Application[];
    },
  });

  const who = useStaffNames();
  // Applications sent to Management and not decided yet.
  const waiting = useQuery({
    queryKey: ["approvals", "applications-waiting"],
    queryFn: async () => {
      const { data, error } = await supabase.from("action_requests").select("target_id").in("kind", ["application_status", "application_enrol"]).eq("status", "pending");
      if (error) return new Set<string>();
      return new Set((data as { target_id: string }[]).map((r) => r.target_id));
    },
  });

  const paid = useQuery({
    queryKey: ["payments", "registration-totals"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("application_id, amount").eq("category", "registration_fee").not("application_id", "is", null);
      if (error) throw error;
      const m = new Map<string, number>();
      for (const p of data as Pick<Payment, "application_id" | "amount">[]) m.set(p.application_id!, (m.get(p.application_id!) ?? 0) + Number(p.amount));
      return m;
    },
  });

  const counts = useMemo(() => {
    const all = apps.data ?? [];
    return {
      open: all.filter((a) => isOpen(a.status)).length,
      provisionally_accepted: all.filter((a) => a.status === "provisionally_accepted").length,
      approved: all.filter((a) => a.status === "approved").length,
      enrolled: all.filter((a) => a.status === "enrolled").length,
      rejected: all.filter((a) => a.status === "rejected").length,
      all: all.length,
    } as Record<string, number>;
  }, [apps.data]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (apps.data ?? []).filter((a) => {
      if (tab === "open" && !isOpen(a.status)) return false;
      if (tab !== "open" && tab !== "all" && a.status !== tab) return false;
      return !term || [a.reference_number, a.first_names, a.surname, a.id_number, a.phone, a.email].some((v) => v?.toLowerCase().includes(term));
    });
  }, [apps.data, tab, search]);

  return (
    <div>
      <PageHeader title="Admissions & Registration" description="Review online applications and enrol successful applicants." />
      <ShareLink />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
          <div className="flex gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={cn("flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium",
                  tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                {t.label}
                <span className={cn("rounded-full px-1.5 text-xs", tab === t.key ? "bg-gold-400 text-brand-950" : "bg-slate-100 text-slate-600")}>{counts[t.key] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search name, reference, ID…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        {isManagement && (
          <BulkDeleteBar kind="application" picked={sel.picked} onClear={sel.clear}
            names={new Map((apps.data ?? []).map((a) => [a.id, `${fullName(a)} (${a.reference_number})`]))}
            onDone={() => { queryClient.invalidateQueries({ queryKey: ["applications"] }); queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] }); }} />
        )}
        {apps.isLoading ? <Spinner /> : apps.error ? <div className="p-4"><Alert>{friendlyError(apps.error)}</Alert></div> : !rows.length ? (
          <EmptyState icon={<Inbox className="h-6 w-6" />} title={apps.data?.length ? "Nothing here" : "No applications yet"}
            description={apps.data?.length ? "No applications match this tab or search." : "Share the public application link above. New applications will appear here."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr>
                  {isManagement && <th className="w-10 px-4 py-3"><SelectAllBox ids={rows.map((a) => a.id)} picked={sel.picked} setAll={sel.setAll} /></th>}
                  <th className="px-4 py-3">Reference</th><th className="px-4 py-3">Applicant</th>
                  <th className="hidden px-4 py-3 md:table-cell">Programme</th><th className="hidden px-4 py-3 sm:table-cell">Applied</th><th className="hidden px-4 py-3 md:table-cell">Fee</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.id} className={sel.picked.has(a.id) ? "bg-red-50/60" : "hover:bg-brand-50/50"}>
                    {isManagement && <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${fullName(a)}`} className="h-4 w-4 accent-brand-700" checked={sel.picked.has(a.id)} onChange={() => sel.toggle(a.id)} /></td>}
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-brand-800"><Link to={`/admissions/${a.id}`} className="hover:underline">{a.reference_number}</Link></td>
                    <td className="px-4 py-3">
                      <Link to={`/admissions/${a.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(a)}</Link>
                      <div className="text-xs text-slate-500">{a.phone}</div>
                    </td>
                    <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{qualMap.get(a.qualification_id ?? "")?.title ?? "—"}</td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-slate-600 sm:table-cell">{formatDate(a.created_at)}</td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      {a.status === "enrolled" || Number(a.registration_fee_due) === 0 ? <span className="text-slate-400">—</span>
                        : (paid.data?.get(a.id) ?? 0) >= Number(a.registration_fee_due) ? <Badge tone="green">Paid</Badge> : <Badge tone="red">Unpaid</Badge>}
                    </td>
                    <td className="px-4 py-3">
                      <ApplicationStatusBadge status={a.status} />
                      {waiting.data?.has(a.id) && <div className="mt-1"><Badge tone="gold">Waiting for Management</Badge></div>}
                      {a.status === "submitted"
                        ? <div className="mt-1 text-xs font-medium text-red-600">Not answered yet</div>
                        : (a.first_answered_by || a.reviewed_by) && (
                          <div className="mt-1 text-xs text-slate-500" title={a.reviewed_at ? `Last updated ${formatDate(a.reviewed_at)}${a.reviewed_by ? ` by ${who(a.reviewed_by)}` : ""}` : undefined}>
                            Answered by {who(a.first_answered_by ?? a.reviewed_by)}{(a.first_answered_at ?? a.reviewed_at) ? ` · ${formatDate((a.first_answered_at ?? a.reviewed_at)!)}` : ""}
                          </div>
                        )}
                    </td>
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
