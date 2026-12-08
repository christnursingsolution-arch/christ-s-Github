import { useState } from "react";
import { PackagePlus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Spinner } from "@/components/ui";
import { IssueDialog } from "@/components/inventory/InventoryDialogs";
import { LoanRows } from "@/pages/inventory/Inventory";
import { useCharges, useInventory, useLoans } from "@/lib/inventory";
import { formatDate, formatRand } from "@/lib/utils";

/** Learner file: books, equipment and other items the learner has received. */
export function LearnerItemsPanel({ student }: { student: { id: string; first_names: string; surname: string; student_number: string } }) {
  const inv = useInventory();
  const loans = useLoans({ studentId: student.id });
  const charges = useCharges({ studentId: student.id });
  const [issuing, setIssuing] = useState(false);
  if (inv.data === null || loans.data === null) return null; // database update 052 not run yet
  const list = loans.data ?? [];
  const open = list.filter((l) => l.status === "out");
  const kept = list.filter((l) => l.status === "kept");
  const closed = list.filter((l) => l.status !== "out" && l.status !== "kept");
  const ch = (charges.data ?? []).filter((c) => c.status === "pending" || c.status === "approved");

  return (
    <Card>
      <CardHeader title="Books & equipment" description={open.length ? `${open.length} item${open.length === 1 ? "" : "s"} still to be returned` : "Items handed out to this learner"}
        action={inv.data && <Button size="sm" variant="outline" onClick={() => setIssuing(true)}><PackagePlus className="h-4 w-4" /> Hand out</Button>} />
      {inv.isLoading || loans.isLoading ? <Spinner /> : !list.length ? (
        <p className="px-5 py-6 text-center text-sm text-slate-500">Nothing handed out yet.</p>
      ) : inv.data && (
        <>
          {open.length > 0 && <LoanRows d={inv.data} loans={open} showWho={false} />}
          {kept.length > 0 && <><div className="border-y border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase text-slate-500">Given to keep</div><LoanRows d={inv.data} loans={kept} showWho={false} /></>}
          {closed.length > 0 && <><div className="border-y border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase text-slate-500">Returned, lost or damaged</div><LoanRows d={inv.data} loans={closed.slice(0, 10)} showWho={false} /></>}
        </>
      )}
      {ch.length > 0 && (
        <div className="border-t border-slate-100 px-4 py-3">
          <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Charges</div>
          {ch.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 py-1 text-sm">
              <span>{c.description} <span className="text-xs text-slate-500">· {formatDate(c.requested_at)}</span></span>
              <Badge tone={c.status === "approved" ? "green" : "gold"}>{c.status === "approved" ? `${formatRand(c.amount)} – on next invoice` : "Waiting for Management"}</Badge>
            </div>
          ))}
        </div>
      )}
      {inv.error && <div className="p-4"><Alert>{String(inv.error)}</Alert></div>}
      {issuing && inv.data && <IssueDialog d={inv.data} student={student} onClose={() => setIssuing(false)} />}
    </Card>
  );
}
