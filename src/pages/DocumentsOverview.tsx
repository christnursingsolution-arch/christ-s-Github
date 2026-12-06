import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileCheck2, Search } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { DocumentStatusBadge } from "@/components/StatusBadges";
import { supabase } from "@/lib/supabase";
import type { DocumentStatus, StudentStatus } from "@/lib/types";
import { cn, DOC_STATUS_LABELS, friendlyError } from "@/lib/utils";

interface Row {
  id: string;
  status: DocumentStatus;
  document_type_id: string;
  document_types: { name: string; sort_order: number } | null;
  students: { id: string; student_number: string; first_names: string; surname: string; status: StudentStatus } | null;
}

export default function DocumentsOverview() {
  const [status, setStatus] = useState<DocumentStatus | "missing">("missing");
  const [typeId, setTypeId] = useState("");
  const [search, setSearch] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);

  const docs = useQuery({
    queryKey: ["all-student-documents"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_documents")
        .select("id, status, document_type_id, document_types(name, sort_order), students(id, student_number, first_names, surname, status)");
      if (error) throw error;
      return data as unknown as Row[];
    },
  });

  const relevant = useMemo(
    () => (docs.data ?? []).filter((d) => d.students && (includeInactive || d.students.status === "active" || d.students.status === "pending")),
    [docs.data, includeInactive],
  );

  // Per document type: how many learners are still missing it.
  const summary = useMemo(() => {
    const m = new Map<string, { name: string; sort: number; missing: number; total: number }>();
    for (const d of relevant) {
      const e = m.get(d.document_type_id) ?? { name: d.document_types?.name ?? "", sort: d.document_types?.sort_order ?? 0, missing: 0, total: 0 };
      e.total++;
      if (d.status !== "received") e.missing++;
      m.set(d.document_type_id, e);
    }
    return [...m.entries()].sort((a, b) => a[1].sort - b[1].sort);
  }, [relevant]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return relevant
      .filter((d) => (status === "missing" ? d.status !== "received" : d.status === status))
      .filter((d) => !typeId || d.document_type_id === typeId)
      .filter((d) => !term || [d.students!.student_number, d.students!.first_names, d.students!.surname].some((v) => v.toLowerCase().includes(term)))
      .sort((a, b) => a.students!.surname.localeCompare(b.students!.surname) || (a.document_types?.sort_order ?? 0) - (b.document_types?.sort_order ?? 0));
  }, [relevant, status, typeId, search]);

  return (
    <div>
      <PageHeader title="Document Management" description="Every learner's document status in one place. The system flags missing documents automatically." />
      {docs.error && <div className="mb-4"><Alert>{friendlyError(docs.error)}</Alert></div>}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.map(([id, s]) => (
          <button key={id} onClick={() => { setTypeId(typeId === id ? "" : id); setStatus("missing"); }}
            className={cn("rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-brand-400",
              typeId === id ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200")}>
            <div className="truncate text-sm font-medium text-slate-700">{s.name}</div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className={cn("text-2xl font-bold", s.missing ? "text-red-600" : "text-brand-700")}>{s.missing}</span>
              <span className="text-xs text-slate-500">missing of {s.total}</span>
            </div>
          </button>
        ))}
      </div>

      <Card>
        <CardHeader title={status === "missing" ? "Outstanding documents" : `Documents: ${DOC_STATUS_LABELS[status]}`} description={`${rows.length} item(s)`} />
        <div className="grid gap-3 border-b border-slate-100 p-4 md:grid-cols-[1fr_200px_220px_auto] md:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search learner name or student number" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value as DocumentStatus | "missing")}>
            <option value="missing">Not yet received</option>
            {Object.entries(DOC_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">All document types</option>
            {summary.map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}
          </Select>
          <label className="flex items-center gap-2 whitespace-nowrap text-sm text-slate-600">
            <input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} className="accent-brand-700" />
            Include completed / withdrawn
          </label>
        </div>
        {docs.isLoading ? <Spinner /> : !rows.length ? (
          <EmptyState icon={<FileCheck2 className="h-6 w-6" />} title="Nothing outstanding" description="No documents match these filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr><th className="px-4 py-3">Learner</th><th className="px-4 py-3">Student no.</th><th className="px-4 py-3">Document</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((d) => (
                  <tr key={d.id} className="hover:bg-brand-50/50">
                    <td className="px-4 py-3"><Link to={`/students/${d.students!.id}`} className="font-medium text-slate-800 hover:text-brand-700">{d.students!.first_names} {d.students!.surname}</Link></td>
                    <td className="px-4 py-3 font-mono text-xs text-brand-800">{d.students!.student_number}</td>
                    <td className="px-4 py-3 text-slate-700">{d.document_types?.name}</td>
                    <td className="px-4 py-3"><DocumentStatusBadge status={d.status} /></td>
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
