import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Plus, UserCheck } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { friendlyError } from "@/lib/utils";
import { ComplianceStatusBadge } from "@/pages/qcto/Compliance";
import { documentStatus, EMPLOYMENT_LABELS, registrations, STAFF_ROLE_LABELS, useStaff, useStaffDocuments, worstStatus } from "./staffShared";

export default function StaffList() {
  const staff = useStaff();
  const docs = useStaffDocuments();
  const settings = useInstitutionSettings();
  const warn = settings.data?.compliance_warning_days ?? 60;
  const [role, setRole] = useState("");
  const [show, setShow] = useState<"active" | "inactive" | "all">("active");
  const [search, setSearch] = useState("");

  const rows = (staff.data ?? [])
    .filter((s) => show === "all" || (show === "active" ? s.is_active : !s.is_active))
    .filter((s) => !role || s.staff_roles.includes(role))
    .filter((s) => !search || `${s.first_names} ${s.surname} ${s.email ?? ""} ${s.job_title ?? ""}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <PageHeader title="Facilitator & Staff" description="Staff register with registrations, documents and teaching load – what QCTO checks for facilitators, assessors and moderators."
        actions={<><Link to="/facilitators/register"><Button variant="outline"><CalendarDays className="h-4 w-4" /> Staff register</Button></Link><Link to="/facilitators/new"><Button variant="gold"><Plus className="h-4 w-4" /> Add staff member</Button></Link></>} />
      <div className="mb-6 flex flex-wrap gap-3">
        <Input className="w-full max-w-xs" placeholder="Search name, email or job title…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select className="w-full max-w-[14rem]" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {[...new Set([...Object.keys(STAFF_ROLE_LABELS), ...(staff.data ?? []).flatMap((s) => s.staff_roles)])].map((v) => <option key={v} value={v}>{STAFF_ROLE_LABELS[v] ?? v}</option>)}
        </Select>
        <Select className="w-full max-w-[12rem]" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <option value="active">Current staff</option>
          <option value="inactive">Former staff</option>
          <option value="all">Everyone</option>
        </Select>
      </div>
      <Card>
        {staff.isLoading ? <Spinner /> : staff.error ? (
          <div className="p-4"><Alert>{friendlyError(staff.error)} – if this mentions “staff_members”, run migration 015 in Supabase first.</Alert></div>
        ) : !rows.length ? (
          <EmptyState icon={<UserCheck className="h-6 w-6" />} title="No staff found" description="Click “Add staff member” to add a facilitator, assessor, moderator or office staff member." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Roles</th><th className="hidden px-4 py-3 md:table-cell">Employment</th>
                  <th className="hidden px-4 py-3 lg:table-cell">Contact</th><th className="px-4 py-3">Registrations & documents</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((s) => {
                  const regs = registrations(s, warn);
                  const myDocs = (docs.data ?? []).filter((d) => d.staff_id === s.id);
                  const worst = worstStatus([...regs.map((r) => r.status), ...myDocs.map((d) => documentStatus(d, warn))]);
                  return (
                    <tr key={s.id} className="hover:bg-brand-50/50">
                      <td className="px-4 py-3">
                        <Link to={`/facilitators/${s.id}`} className="font-medium text-brand-800 hover:underline">{s.first_names} {s.surname}</Link>
                        <div className="text-xs text-slate-500">{s.job_title ?? ""}{!s.is_active && " · former staff"}{s.user_id ? "" : " · no login"}</div>
                      </td>
                      <td className="px-4 py-3"><div className="flex flex-wrap gap-1">{s.staff_roles.length ? s.staff_roles.map((r) => <Badge key={r} tone={r === "facilitator" || r === "assessor" || r === "moderator" ? "green" : "slate"}>{STAFF_ROLE_LABELS[r] ?? r}</Badge>) : <span className="text-slate-400">—</span>}</div></td>
                      <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{EMPLOYMENT_LABELS[s.employment_type]}</td>
                      <td className="hidden px-4 py-3 text-slate-600 lg:table-cell"><div>{s.phone ?? ""}</div><div className="text-xs">{s.email ?? ""}</div></td>
                      <td className="px-4 py-3">
                        {worst ? <ComplianceStatusBadge status={worst} /> : <span className="text-slate-400">Nothing captured</span>}
                        <div className="mt-1 text-xs text-slate-500">{regs.filter((r) => r.number).length} registration{regs.filter((r) => r.number).length === 1 ? "" : "s"} · {myDocs.length} document{myDocs.length === 1 ? "" : "s"}</div>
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
