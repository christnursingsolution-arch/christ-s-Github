import { SendStatementButton, SendUpToDateButton } from "@/components/SendStatement";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Printer } from "lucide-react";
import { Alert, Badge, Button, Spinner } from "@/components/ui";
import { ApprovalDialog, requestAction, SENT_TO_MANAGEMENT } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { usePrintLog } from "@/lib/activity";
import type { ActionRequest, Invoice } from "@/lib/types";
import { formatDate, formatRand, friendlyError, payReference } from "@/lib/utils";
import { Watermark } from "@/components/Watermark";

export default function InvoicePrint() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isAdmin, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const settings = useInstitutionSettings();
  const quals = useQualifications();
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [info, setInfo] = useState("");
  const isManagement = hasRole("super_admin");
  const waiting = useQuery({
    queryKey: ["approvals", "invoice", id],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("action_requests").select("*").eq("target_id", id!).eq("kind", "invoice_cancel").eq("status", "pending").maybeSingle();
      if (error) return null;
      return data as ActionRequest | null;
    },
  });

  const invoice = useQuery({
    queryKey: ["invoice", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Invoice | null;
    },
  });

  // Every print is recorded in the History (who, when) – the button, Ctrl+P and "Save as PDF" all count.
  const invData = invoice.data;
  usePrintLog(invData ? { type: invData.doc_type === "quotation" ? "quotation" : "invoice", id: invData.id, label: `${invData.invoice_number} – ${invData.student_snapshot?.bill_name || [invData.student_snapshot?.first_names, invData.student_snapshot?.surname].filter(Boolean).join(" ")}` } : null, () => {
    if (!isAdmin || !invData) return;
    void supabase.from("invoices")
      .update({ print_count: invData.print_count + 1, last_printed_at: new Date().toISOString() } as never).eq("id", invData.id)
      .then(({ error }) => {
        if (error) return setError(friendlyError(error));
        queryClient.invalidateQueries({ queryKey: ["invoices"] });
        queryClient.invalidateQueries({ queryKey: ["invoice", id] });
      });
  });

  function print() {
    setError("");
    window.print();
  }

  async function withdraw() {
    if (!waiting.data || !confirm("Withdraw the request to cancel this invoice?")) return;
    const { error } = await supabase.rpc("decide_action_request", { _request_id: waiting.data.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    setInfo("");
    waiting.refetch();
  }

  const payData = useInvoicePayments(invoice.data && invoice.data.doc_type !== "quotation" ? invoice.data.student_id : null);
  if (invoice.isLoading || settings.isLoading) return <Spinner />;
  if (invoice.error) return <div className="p-6"><Alert>{friendlyError(invoice.error)}</Alert></div>;
  const inv = invoice.data;
  if (!inv) return <div className="p-6"><Alert>Invoice not found.</Alert></div>;
  const st = settings.data;
  const sn = inv.student_snapshot;
  const isQuote = inv.doc_type === "quotation";
  const word = isQuote ? "quotation" : "invoice";
  // For each tuition line ("… month 3 …" or "Full tuition fee"): the payments that went to it, with the date paid.
  const dueOf = new Map((payData.data?.sched ?? []).map((x) => [x.instalment, String(x.due_date).slice(0, 10)]));
  // Month number → the month paid for (from the tuition lines), for the late fee lines.
  const lineMonths = new Map<number, string>();
  for (const l of inv.lines) {
    const t = /^Tuition fee – month (\d+) \(pay \d{1,2} (\w+) (\d{4})/.exec(l.description);
    if (t) lineMonths.set(Number(t[1]), `${(MON[t[2]] ?? t[2]).toUpperCase()} ${t[3]}`);
  }
  const paidFor = (desc: string) => {
    if (!payData.data || isQuote) return [];
    const m = /month (\d+)/i.exec(desc);
    const inst = m ? Number(m[1]) : /tuition/i.test(desc) ? 1 : null;
    if (inst === null) return [];
    return payData.data.alloc
      .filter((a) => a.instalment === inst && Number(a.allocated) > 0 && String(a.payment_date).slice(0, 10) <= inv.issue_date)
      .map((a) => {
        const date = String(a.payment_date).slice(0, 10);
        const d = dueOf.get(inst);
        return { amount: Number(a.allocated), date, late: d ? date > d : null };
      });
  };
  const kind = sn.kind ?? "student";
  const hasLearner = kind !== "customer" && Boolean(sn.student_number || sn.surname);
  // Since update 100 a quotation keeps its "valid until" date in the snapshot and pay_by_date is the payment due date.
  const newQuote = "valid_until" in sn;
  const quoteDue = isQuote && newQuote ? inv.pay_by_date : null;
  const quoteValid = isQuote ? (newQuote ? sn.valid_until ?? null : inv.pay_by_date) : null;
  const reference = kind === "customer" ? inv.invoice_number : payReference(sn);

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-4 print:hidden">
        <Button variant="outline" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4" /> Back</Button>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && <Link to={`/history?q=${encodeURIComponent(inv.invoice_number)}`} className="text-xs text-slate-500 hover:underline" title="See who printed it">Printed {inv.print_count}×{inv.last_printed_at ? `, last ${formatDate(inv.last_printed_at)}` : ""}</Link>}
          {isAdmin && !inv.cancelled && (waiting.data
            ? <span className="text-xs text-gold-800">Cancel request waiting for Management · <button className="font-semibold underline" onClick={withdraw}>withdraw</button></span>
            : <Button variant="outline" onClick={() => { setInfo(""); setAsking(true); }}><Ban className="h-4 w-4" /> Cancel {word}</Button>)}
          <Button variant="gold" onClick={print}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
        </div>
      </div>
      {isAdmin && !isQuote && inv.student_id && <div className="mx-auto mb-4 flex max-w-[210mm] justify-end px-4 print:hidden"><div className="flex flex-wrap items-start gap-2"><SendStatementButton studentId={inv.student_id} size="md" /><SendUpToDateButton studentId={inv.student_id} size="md" /></div></div>}
      {error && <div className="mx-auto mb-4 max-w-[210mm] px-4 print:hidden"><Alert>{error}</Alert></div>}
      {info && <div className="mx-auto mb-4 max-w-[210mm] px-4 print:hidden"><Alert tone="green">{info}</Alert></div>}
      <ApprovalDialog
        open={asking}
        title={`Cancel ${word} ${inv.invoice_number}`}
        description={`The ${word} stays on record, marked Cancelled. Cancelling needs Management.`}
        reasonLabel={`Why is this ${word} being cancelled?`}
        reasonRequired
        code={isManagement ? "required" : "optional"}
        confirmLabel={`Cancel ${word} now`}
        danger
        onClose={() => setAsking(false)}
        onSubmit={async ({ reason, code }) => {
          const r = await requestAction("invoice_cancel", inv.id, { reason }, code);
          if (r.problem) return r.problem;
          setInfo(r.status === "pending" ? SENT_TO_MANAGEMENT : `The ${word} has been cancelled.`);
          queryClient.invalidateQueries({ queryKey: ["invoices"] });
          queryClient.invalidateQueries({ queryKey: ["invoice", id] });
          waiting.refetch();
          return null;
        }}
      />

      <div className="relative isolate mx-auto max-w-[210mm] bg-white p-10 text-sm text-slate-800 shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <Watermark />
        {inv.cancelled && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rotate-[-25deg] rounded-xl border-4 border-red-500 px-8 py-2 text-5xl font-bold text-red-500/70">CANCELLED</span>
          </div>
        )}
        <div className="flex items-start justify-between gap-6 border-b-4 border-gold-400 pb-5">
          <div className="flex items-center gap-4">
            <img src="/logo.png" alt="" className="h-20 w-20 rounded-full" />
            <div>
              <div className="text-lg font-bold text-brand-900">{(st?.institution_name || "Christ Nursing Solution Academy").toUpperCase()}</div>
              {st?.physical_address && <div className="text-slate-600">{st.physical_address}</div>}
              <div className="text-slate-600">{[st?.contact_phone, st?.contact_email].filter(Boolean).join(" · ")}</div>
              {st?.accreditation_number && !(quals.data ?? []).some((q) => q.course_type === "cpd" && q.title === inv.student_snapshot?.course) && <div className="text-xs text-slate-500">Accreditation no. {st.accreditation_number}</div>}
            </div>
          </div>
          <div className="text-right">
            <div className="text-3xl font-bold tracking-wide text-brand-800">{isQuote ? "QUOTATION" : "INVOICE"}</div>
            <div className="mt-1 font-mono text-base font-semibold">{inv.invoice_number}</div>
            <div className="text-slate-600">Date: {formatDate(inv.issue_date)}</div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-6">
          {kind === "student" ? (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">{isQuote ? "Prepared for" : "Bill to"}</div>
              <div className="mt-1 font-semibold">{sn.first_names} {sn.surname}</div>
              <div>Student no: <span className="font-mono">{sn.student_number}</span></div>
              {sn.address && <div>{sn.address}</div>}
              {sn.phone && <div>{sn.phone}</div>}
              {sn.email && <div>{sn.email}</div>}
            </div>
          ) : (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">{isQuote ? "Prepared for" : "Bill to"}</div>
              <div className="mt-1 font-semibold">{sn.bill_name}</div>
              {sn.company && sn.company !== sn.bill_name && <div>{sn.company}</div>}
              {sn.contact && <div>Attention: {sn.contact}</div>}
              {sn.vat_number && <div>VAT no: {sn.vat_number}</div>}
              {sn.sponsor_reference && <div>Bursary reference: {sn.sponsor_reference}</div>}
              {sn.address && <div className="whitespace-pre-line">{sn.address}</div>}
              {sn.phone && <div>{sn.phone}</div>}
              {sn.email && <div>{sn.email}</div>}
            </div>
          )}
          <div>
            {hasLearner && kind === "sponsor" && (
              <div className="mb-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Learner</div>
                <div className="mt-1 font-semibold">{sn.first_names} {sn.surname}</div>
                {sn.student_number && <div>Student no: <span className="font-mono">{sn.student_number}</span></div>}
              </div>
            )}
            {(hasLearner || sn.course || sn.duration) && (
              <>
                <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Course / programme</div>
                <div className="mt-1">{sn.course ?? "—"}</div>
                {sn.duration && <div>Duration: <strong>{sn.duration}</strong></div>}
                {sn.start_date && <div className="text-slate-600">From {formatDate(sn.start_date)}{sn.end_date ? ` to ${formatDate(sn.end_date)}` : ""}</div>}
                {sn.plan && <div className="text-slate-600">Payment plan: {sn.plan === "monthly" ? "Monthly" : "Full tuition fee"}</div>}
              </>
            )}
            {inv.cancelled && <div className="mt-2"><Badge tone="red">Cancelled: {inv.cancelled_reason}</Badge></div>}
          </div>
        </div>

        <table className="mt-6 w-full border-collapse border border-slate-500 [&_td]:border [&_td]:border-slate-400 [&_th]:border [&_th]:border-slate-500">
          <thead>
            <tr className="bg-brand-800 text-left text-white">
              <th className="w-10 px-2 py-2 text-center font-semibold">No.</th>
              <th className="px-3 py-2 font-semibold">Description</th>
              {!isQuote && <th className="whitespace-nowrap px-3 py-2 font-semibold">Date paid</th>}
              <th className="px-3 py-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              // A late fee goes in the same box as its late month (it comes right after that month's line).
              const isLate = (d: string) => d.startsWith("Late");
              const rowsOut: { l: (typeof inv.lines)[number]; fee: (typeof inv.lines)[number] | null }[] = [];
              inv.lines.forEach((l, i) => {
                if (isLate(l.description) && i > 0 && !isLate(inv.lines[i - 1].description)) return;   // shown with its month
                const next = inv.lines[i + 1];
                rowsOut.push({ l, fee: !isLate(l.description) && next && isLate(next.description) ? next : null });
              });
              return rowsOut.map(({ l, fee }, i) => {
                const late = isLate(l.description);
                const paid = late ? [] : paidFor(l.description);
                const lt = lineText(l.description, lineMonths);
                const ft = fee ? lineText(fee.description, lineMonths) : null;
                return (
                  <tr key={i} className="border-b border-slate-200 align-top">
                    <td className="px-2 py-2 text-center text-slate-600">{i + 1}</td>
                    <td className={late ? "px-3 py-2 text-red-700" : "px-3 py-2"}>
                      {lt.title}{lt.sub && <div className="text-xs text-slate-500">{lt.sub}</div>}
                      {ft && <div className="mt-1 text-red-700">+ Late payment fee<span className="text-xs"> ({ft.sub})</span></div>}
                    </td>
                    {!isQuote && (
                      <td className="whitespace-nowrap px-3 py-2 text-sm">
                        {paid.length ? paid.map((x, j) => (
                          <div key={j}>
                            <strong>{formatDate(x.date)}</strong>
                            <span className={x.late ? "text-xs text-red-700" : "text-xs text-green-700"}> {formatRand(x.amount)}{x.late === null ? "" : x.late ? " – late" : " – on time"}</span>
                          </div>
                        )) : <span className="font-semibold text-red-700">{!late && /tuition/i.test(l.description) ? "Not paid yet" : ""}</span>}
                      </td>
                    )}
                    <td className={late ? "whitespace-nowrap px-3 py-2 text-right text-red-700" : "whitespace-nowrap px-3 py-2 text-right"}>
                      {formatRand(l.amount)}
                      {fee && <>
                        <div className="mt-1 text-red-700">+ {formatRand(fee.amount)}</div>
                        <div className="border-t border-slate-300 font-semibold">{formatRand(Number(l.amount) + Number(fee.amount))}</div>
                      </>}
                    </td>
                  </tr>
                );
              });
            })()}
          </tbody>
          {isQuote ? (
          <tfoot>
            <tr>
              <td colSpan={2} className="px-3 pt-3 text-right font-bold text-brand-900">TOTAL</td>
              <td className="whitespace-nowrap bg-gold-100 px-3 pt-3 pb-2 text-right text-lg font-bold text-brand-900">{formatRand(inv.total_charges)}</td>
            </tr>
          </tfoot>
          ) : (
          <tfoot>
            <tr><td colSpan={3} className="px-3 pt-3 text-right text-slate-600">Total charges</td><td className="whitespace-nowrap px-3 pt-3 text-right">{formatRand(inv.total_charges)}</td></tr>
            <tr><td colSpan={3} className="px-3 py-1 text-right text-slate-600">Less payments received</td><td className="whitespace-nowrap px-3 py-1 text-right">– {formatRand(inv.total_paid)}</td></tr>
            <tr>
              <td colSpan={3} className="px-3 py-2 text-right font-bold text-brand-900">AMOUNT DUE</td>
              <td className="whitespace-nowrap bg-gold-100 px-3 py-2 text-right text-lg font-bold text-brand-900">{formatRand(inv.amount_due)}</td>
            </tr>
          </tfoot>
          )}
        </table>

        {!isQuote && inv.student_id && <PaymentsOnInvoice data={payData.data} upTo={inv.issue_date} monthly={sn.plan === "monthly"} />}

        {isQuote && (quoteDue || quoteValid) && (
          <p className="mt-4 font-medium text-brand-900">
            {quoteDue && <>Payment due by <strong>{formatDate(quoteDue)}</strong>. </>}
            {quoteValid && <>This quotation is valid until {formatDate(quoteValid)}.</>}
          </p>
        )}
        {!isQuote && Number(inv.amount_due) > 0 && inv.pay_by_date && (
          <p className="mt-4 font-medium text-brand-900">Payment due date: <strong>{formatDate(inv.pay_by_date)}</strong>. Overdue amounts are payable immediately.</p>
        )}

        <div className="mt-6 grid grid-cols-2 gap-6">
          <div className="rounded-lg border border-brand-200 p-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">Banking details</div>
            {st?.account_number ? (
              <>
                <div>Bank: {st.bank_name}</div>
                <div>Account name: {st.account_name}</div>
                <div>Account number: {st.account_number}</div>
                <div>Branch code: {st.branch_code}</div>
                {st.account_type && <div>Account type: {st.account_type}</div>}
                <div className="mt-1 font-semibold">Reference: {reference}{kind === "customer" ? "" : kind === "sponsor" ? " (the learner's name)" : " (your name and surname)"}</div>
              </>
            ) : <div className="text-slate-500">Banking details not captured.</div>}
          </div>
          <div className="text-xs text-slate-600">
            {kind === "student" && !isQuote && sn.plan === "monthly" && st && (
              <p>Monthly fees are payable between the {st.payment_window_start_day}th and the {st.payment_due_day}th of the following month. A late fee of {Number(st.late_penalty_percent)}% of the monthly fee is added if less than {Number(st.late_fee_free_percent ?? 50)}% of a month is paid by the {st.payment_due_day}th.</p>
            )}
            {inv.notes && <p className="mt-2">{inv.notes}</p>}
            {kind === "student" ? <>
              <p className="mt-2">Always use your name and surname as the payment reference and send proof of payment to the admin desk or through your portal.</p>
              <p className="mt-2">Fees and payments are handled only at the admin desk or on your portal – please do not ask your facilitator about fees.</p>
            </> : (
              <p className="mt-2">Please use the reference shown and email the proof of payment to {st?.contact_email || "the academy"}{isQuote ? " once you accept this quotation" : ""}.</p>
            )}
          </div>
        </div>
        <div className="mt-6 rounded-lg border-2 border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <strong>No refunds:</strong> once a payment has been made, it is not refundable, unless a refund has been arranged or approved otherwise by the academy in writing.
        </div>
        <p className="mt-8 text-center text-xs text-slate-400">{kind === "student" ? "Thank you for studying with" : "Thank you for choosing"} {st?.institution_name || "Christ Nursing Solution Academy"}.</p>
      </div>
    </div>
  );
}

type Alloc = { payment_id: string; payment_date: string; payment_amount: number; reference: string | null; instalment: number | null; month_start: string | null; allocated: number; month_left: number };
type Sched = { instalment: number; window_opens: string; due_date: string; amount: number; penalty: number; paid: number; balance: number; status: string };
const monthLong = (iso: string | null) => iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-ZA", { month: "long", year: "numeric" }) : "";
const MON: Record<string, string> = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", May: "May", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Sept: "September", Oct: "October", Nov: "November", Dec: "December" };
/**
 * Invoice lines name the month the learner pays for: the month in which the payment window opens
 * ("Tuition fee – month 1 (pay 25 Jul 2026 – 07 Aug 2026)" → "School fees for JULY 2026 (month 1) …").
 */
function lineText(desc: string, months: Map<number, string>) {
  const t = /^Tuition fee – month (\d+) \(pay \d{1,2} (\w+) (\d{4}) – (.+)\)$/.exec(desc);
  if (t) return { title: `School fees for ${(MON[t[2]] ?? t[2]).toUpperCase()} ${t[3]} (month ${t[1]})`, sub: `Pay between ${desc.match(/\(pay (.+)\)$/)![1]}` };
  const l = /^Late payment fee – month (\d+) (.*)$/.exec(desc);
  if (l && months.has(Number(l[1]))) return { title: `Late payment fee – ${months.get(Number(l[1]))} (month ${l[1]})`, sub: l[2].replace(/^\(|\)$/g, "") };
  return { title: desc, sub: "" };
}

/** A learner's school fees payments (date paid, months it went to) and the payment schedule. */
function useInvoicePayments(studentId: string | null) {
  return useQuery({
    enabled: Boolean(studentId),
    queryKey: ["invoice-payments", studentId],
    queryFn: async () => {
      const [a, sc] = await Promise.all([
        supabase.rpc("student_payment_allocation", { _student_id: studentId }),
        supabase.rpc("student_fee_schedule", { _student_id: studentId }),
      ]);
      let alloc = (a.error ? null : a.data) as Alloc[] | null;
      if (!alloc) {
        const p = await supabase.from("payments").select("id, payment_date, amount, reference").eq("student_id", studentId).eq("category", "tuition").order("payment_date");
        alloc = ((p.data ?? []) as { id: string; payment_date: string; amount: number; reference: string | null }[])
          .map((x) => ({ payment_id: x.id, payment_date: x.payment_date, payment_amount: x.amount, reference: x.reference, instalment: null, month_start: null, allocated: 0, month_left: 0 }));
      }
      return { alloc, sched: ((sc.error ? [] : sc.data) ?? []) as Sched[] };
    },
  });
}

type PayRow = { date: string; amount: number; ref: string | null; parts: { label: string; amount: number; late: boolean | null }[] };
function groupPayments(data: { alloc: Alloc[]; sched: Sched[] }, monthly: boolean): PayRow[] {
  const due = new Map(data.sched.map((x) => [x.instalment, String(x.due_date).slice(0, 10)]));
  const pays = new Map<string, PayRow>();
  for (const a of data.alloc) {
    const p = pays.get(a.payment_id) ?? { date: String(a.payment_date).slice(0, 10), amount: Number(a.payment_amount), ref: a.reference, parts: [] };
    if (Number(a.allocated) > 0) {
      const d = a.instalment != null ? due.get(a.instalment) : undefined;
      p.parts.push({
        label: a.instalment == null ? "In credit" : monthly ? `${monthLong(a.month_start)} (month ${a.instalment})` : "Tuition fee",
        amount: Number(a.allocated), late: d ? p.date > d : null,
      });
    }
    pays.set(a.payment_id, p);
  }
  return [...pays.values()].sort((x, y) => x.date.localeCompare(y.date));
}

/** On a learner's invoice: what is still owing, and payments made after the invoice date. */
function PaymentsOnInvoice({ data, upTo, monthly }: { data: { alloc: Alloc[]; sched: Sched[] } | undefined; upTo: string; monthly: boolean }) {
  if (!data) return null;
  // Payments up to the invoice date are listed in the invoice itself (under "Less payments received").
  const list = groupPayments(data, monthly).filter((p) => p.date > upTo);
  const owing = data.sched.filter((x) => Number(x.balance) > 0 && String(x.window_opens).slice(0, 10) <= upTo);
  if (!list.length && !owing.length) return null;
  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2 print:grid-cols-2">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">School fees paid after this invoice date</div>
        {!list.length ? <p className="text-slate-500">None.</p> : (
          <table className="w-full border-collapse border border-slate-500 text-xs [&_td]:border [&_td]:border-slate-400 [&_th]:border [&_th]:border-slate-500">
            <thead><tr className="bg-brand-50 text-left"><th className="px-2 py-1">Date paid</th><th className="px-2 py-1 text-right">Amount</th><th className="px-2 py-1">Paid for</th></tr></thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={i} className="border-b border-slate-200 align-top">
                  <td className="whitespace-nowrap px-2 py-1">{formatDate(p.date)}{p.ref && <div className="text-[10px] text-slate-500">{p.ref}</div>}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right font-semibold">{formatRand(p.amount)}</td>
                  <td className="px-2 py-1">{p.parts.map((x, j) => (
                    <div key={j} className={x.late ? "text-red-700" : ""}>{x.label} {formatRand(x.amount)}{x.late === null ? "" : x.late ? " – paid late" : " – on time"}</div>
                  ))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td className="px-2 py-1 font-semibold">Total paid</td><td className="whitespace-nowrap px-2 py-1 text-right font-bold">{formatRand(list.reduce((n, p) => n + p.amount, 0))}</td><td /></tr></tfoot>
          </table>
        )}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-red-700">School fees still outstanding</div>
        {!owing.length ? <p className="text-green-700">Nothing outstanding – thank you.</p> : (
          <table className="w-full border-collapse border border-slate-500 text-xs [&_td]:border [&_td]:border-slate-400 [&_th]:border [&_th]:border-slate-500">
            <thead><tr className="bg-red-50 text-left"><th className="px-2 py-1">Month</th><th className="px-2 py-1 text-right">Fee</th><th className="px-2 py-1 text-right">Late fee</th><th className="px-2 py-1 text-right">Paid</th><th className="px-2 py-1 text-right">Still owing</th></tr></thead>
            <tbody>
              {owing.map((x) => (
                <tr key={x.instalment} className="border-b border-slate-200">
                  <td className="px-2 py-1">{monthly ? `${monthLong(x.window_opens)} (month ${x.instalment})` : "Tuition fee"}<div className="text-[10px] text-slate-500">{x.status === "overdue" ? `was due ${formatDate(x.due_date)} – late` : `pay by ${formatDate(x.due_date)}`}</div></td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">{formatRand(x.amount)}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">{Number(x.penalty) > 0 ? formatRand(x.penalty) : "–"}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">{Number(x.paid) > 0 ? formatRand(x.paid) : "–"}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right font-semibold text-red-700">{formatRand(x.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td className="px-2 py-1 font-semibold" colSpan={4}>Total outstanding</td><td className="whitespace-nowrap px-2 py-1 text-right font-bold text-red-700">{formatRand(owing.reduce((n, x) => n + Number(x.balance), 0))}</td></tr></tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
