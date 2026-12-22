import { Link } from "react-router-dom";
import { FileText, MessageCircle } from "lucide-react";
import { Button, Card, CardHeader, PageHeader, Spinner } from "@/components/ui";
import { NextPaymentCard } from "@/components/TuitionPanel";
import { BursaryPanel, useBursary } from "@/components/BursaryPanel";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useMyStudent } from "@/lib/portal";
import { NotLinked } from "./MyAttendance";
import { FEES_ADMIN_ONLY, payReference } from "@/lib/utils";

/** Learner portal: only the next payment (or what is late) and how to pay. Statements on request from the office. */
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
      <PageHeader title="My payments" description="Your next payment, or what is late, and how to pay." />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <NextPaymentCard student={s} />
          <Card>
            <CardHeader title="Need a statement?" />
            <div className="space-y-3 p-5 pt-0 text-sm text-slate-700">
              <p>For a full statement of your fees and payments, or an invoice, please ask the office (admin desk). We will send it to you.</p>
              <Link to="/messages"><Button variant="outline" size="sm"><FileText className="h-4 w-4" /> Request my statement from the office</Button></Link>
            </div>
          </Card>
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
                  <dt className="text-slate-500">Reference</dt><dd className="font-semibold text-brand-800">{payReference(s)}</dd>
                </dl>
              ) : (
                <p className="rounded-xl bg-brand-50 p-4">Please contact the office{st?.contact_phone ? ` on ${st.contact_phone}` : ""} for the banking details.</p>
              )}
              {st?.payment_instructions && <p className="whitespace-pre-wrap">{st.payment_instructions}</p>}
              <p>Always use your <strong>name and surname</strong> as the reference for every payment: <strong>{payReference(s)}</strong>.</p>
              <p className="rounded-lg bg-gold-100 p-3 text-gold-700">{FEES_ADMIN_ONLY}</p>
              <p className="text-slate-500">Paid by EFT or at the bank? Send the proof of payment to the office in Messages so it can be recorded.</p>
              <Link to="/messages"><Button variant="outline" size="sm"><MessageCircle className="h-4 w-4" /> Send proof of payment</Button></Link>
            </div>
          </Card>
          {bursary.data && bursary.data !== "missing" && <BursaryPanel studentId={s.id} />}
        </div>
      </div>
    </div>
  );
}
