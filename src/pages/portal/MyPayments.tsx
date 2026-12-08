import { Link } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { Button, Card, CardHeader, PageHeader, Spinner } from "@/components/ui";
import { TuitionPanel } from "@/components/TuitionPanel";
import { InvoicesPanel } from "@/components/InvoicesPanel";
import { UniformsPanel } from "@/components/UniformsPanel";
import { BursaryPanel, useBursary } from "@/components/BursaryPanel";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useMyStudent } from "@/lib/portal";
import { NotLinked } from "./MyAttendance";

/** Learner portal: fees, what was paid, invoices, and how to pay. */
export default function MyPayments() {
  const me = useMyStudent();
  const settings = useInstitutionSettings();
  const bursary = useBursary({ studentId: me.data?.id });
  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const s = me.data;
  const st = settings.data;
  const bank: [string, string | null | undefined][] = [
    ["Bank", st?.bank_name], ["Account name", st?.account_name], ["Account number", st?.account_number],
    ["Branch code", st?.branch_code], ["Account type", st?.account_type],
  ];
  const hasBank = bank.some(([, v]) => v);

  return (
    <div>
      <PageHeader title="My payments" description="Your fees, what you have paid, what is still due, and your invoices." />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <TuitionPanel student={s} editable={false} />
          <UniformsPanel student={s} editable={false} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="How to pay" />
            <div className="space-y-3 p-5 text-sm text-slate-700">
              {hasBank ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-brand-50 p-4">
                  {bank.filter(([, v]) => v).flatMap(([k, v]) => [
                    <dt key={k + "-l"} className="text-slate-500">{k}</dt>,
                    <dd key={k + "-v"} className="font-medium text-slate-900">{v}</dd>,
                  ])}
                  <dt className="text-slate-500">Reference</dt><dd className="font-mono font-semibold text-brand-800">{s.student_number}</dd>
                </dl>
              ) : (
                <p className="rounded-xl bg-brand-50 p-4">Please contact the office{st?.contact_phone ? ` on ${st.contact_phone}` : ""} for the banking details.</p>
              )}
              {st?.payment_instructions && <p className="whitespace-pre-wrap">{st.payment_instructions}</p>}
              <p>Always use your student number <strong className="font-mono">{s.student_number}</strong> as the reference.</p>
              <p className="text-slate-500">Paid by EFT or at the bank? Send the proof of payment to the office in Messages so it can be recorded.</p>
              <Link to="/messages"><Button variant="outline" size="sm"><MessageCircle className="h-4 w-4" /> Send proof of payment</Button></Link>
            </div>
          </Card>
          {bursary.data && bursary.data !== "missing" && <BursaryPanel studentId={s.id} />}
          <InvoicesPanel studentId={s.id} editable={false} />
        </div>
      </div>
    </div>
  );
}
