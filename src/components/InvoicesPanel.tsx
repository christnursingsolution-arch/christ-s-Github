import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, Printer } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { SendStatementButton, SendUpToDateButton } from "@/components/SendStatement";
import type { Invoice } from "@/lib/types";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";

export function useInvoices(studentId?: string) {
  return useQuery({
    queryKey: ["invoices", studentId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("invoices").select("*").order("created_at", { ascending: false }).limit(300);
      if (studentId) q = q.eq("student_id", studentId);
      const { data, error } = await q;
      if (error) throw error;
      return data as Invoice[];
    },
  });
}

/** Invoice history for one learner, with "Create invoice" for administrators. */
export function InvoicesPanel({ studentId, editable }: { studentId: string; editable: boolean }) {
  const invoices = useInvoices(studentId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    setBusy(true);
    setError("");
    const { data, error } = await supabase.rpc("create_invoice", { _student_id: studentId });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    navigate(`/invoices/${(data as Invoice).id}`);
  }

  return (
    <Card>
      <CardHeader title="Invoices" description={editable ? "Every invoice you create is saved here with its number." : "Your invoices."}
        action={editable && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate(`/finance/new?student=${studentId}`)}>Own lines / quotation</Button>
          <Button size="sm" variant="gold" onClick={create} loading={busy}><Plus className="h-4 w-4" /> Create invoice</Button>
        </div>} />
      {editable && <div className="flex flex-wrap items-start gap-2 px-5 pt-4"><SendStatementButton studentId={studentId} /><SendUpToDateButton studentId={studentId} /></div>}
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      {invoices.isLoading ? <Spinner /> : !invoices.data?.length ? (
        <p className="px-5 py-4 text-sm text-slate-500">No invoices yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {invoices.data.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-brand-600" />
                  <span className="font-mono text-sm font-semibold text-brand-900">{inv.invoice_number}</span>
                  {inv.doc_type === "quotation" && <Badge tone="gold">Quotation</Badge>}
                  {inv.cancelled && <Badge tone="red">Cancelled</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  {formatDate(inv.issue_date)} · Amount due {formatRand(inv.amount_due)}{editable && ` · printed ${inv.print_count}×`}
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => navigate(`/invoices/${inv.id}`)}><Printer className="h-3.5 w-3.5" /> View / print</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
