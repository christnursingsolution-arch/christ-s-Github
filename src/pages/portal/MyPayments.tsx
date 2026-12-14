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
import { usePayments } from "@/components/PaymentsPanel";
import { dueDateOf, monthLabel, paidLate } from "@/lib/feeMonths";
import { FEES_ADMIN_ONLY, payReference, formatDate, formatRand, PAYMENT_CATEGORY_LABELS } from "@/lib/utils";

/** The learner's own payments, with the date paid and the month each one was for. */
function PaymentsReceived({ studentId }: { studentId: string }) {
  const payments = usePayments({ studentId });
  const st = useInstitutionSettings().data;
  return (
    <Card>
      <CardHeader title="Payments received" description="Every payment on your account, with the date it was paid." />
      {payments.isLoading ? <Spinner /> : !payments.data?.length ? (
        <p className="px-5 py-4 text-sm text-slate-500">No payments recorded yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {payments.data.map((p) => {
            const late = p.category === "tuition" ? paidLate(p.for_month, p.payment_date, st?.payment_due_day) : null;
            return (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                <div>
                  <div className="font-semibold text-slate-800">{formatRand(p.amount)} <span className="font-normal text-slate-500">· {PAYMENT_CATEGORY_LABELS[p.category]}</span></div>
                  <div className="text-xs text-slate-500">Paid on {formatDate(p.payment_date)}{p.for_month ? ` · for ${monthLabel(p.for_month)}` : ""}</div>
                </div>
                {late === true && <span className="text-xs font-semibold text-red-700">Late (due {formatDate(dueDateOf(p.for_month!, st?.payment_due_day))})</span>}
                {late === false && <span className="text-xs font-semibold text-brand-700">On time</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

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
          <PaymentsReceived studentId={s.id} />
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
          <InvoicesPanel studentId={s.id} editable={false} />
        </div>
      </div>
    </div>
  );
}
