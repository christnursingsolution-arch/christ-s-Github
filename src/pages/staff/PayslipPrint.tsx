import { usePrintLog } from "@/lib/activity";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Mail, Printer, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Input, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { sendPayslipEmail, supabase } from "@/lib/supabase";
import type { Payslip } from "@/lib/types";
import { formatDate, formatHours, formatRand, friendlyError } from "@/lib/utils";
import { EMPLOYMENT_LABELS } from "./staffShared";
import { Watermark } from "@/components/Watermark";

export default function PayslipPrint() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const settings = useInstitutionSettings();
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const isSuper = hasRole("super_admin");

  const slip = useQuery({
    queryKey: ["payslip", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("payslips").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Payslip | null;
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["payslip", id] });
    queryClient.invalidateQueries({ queryKey: ["payslips"] });
  };

  async function markPaid() {
    if (!confirm(`Mark this payslip as paid on ${formatDate(payDate)} and email it to the staff member? A paid payslip can't be changed.`)) return;
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.from("payslips").update({ paid: true, payment_date: payDate } as never).eq("id", id!);
    if (error) { setBusy(false); return setMsg({ tone: "red", text: friendlyError(error) }); }
    const r = await sendPayslipEmail(id!);
    setBusy(false);
    refresh();
    setMsg(r.ok ? { tone: "green", text: "Marked as paid and emailed to the staff member." } : { tone: "gold", text: `Marked as paid, but the email was not sent: ${r.message}` });
  }

  async function email() {
    setBusy(true);
    setMsg(null);
    const r = await sendPayslipEmail(id!);
    setBusy(false);
    refresh();
    setMsg(r.ok ? { tone: "green", text: "Payslip emailed." } : { tone: "red", text: r.message });
  }

  async function remove() {
    if (!confirm("Delete this payslip? (Only unpaid payslips can be deleted.)")) return;
    const { error } = await supabase.from("payslips").delete().eq("id", id!);
    if (error) return setMsg({ tone: "red", text: friendlyError(error) });
    refresh();
    navigate(-1);
  }

  usePrintLog(slip.data ? { type: "payslip", id: slip.data.id, label: `${slip.data.payslip_number} – ${slip.data.staff_snapshot?.name ?? "staff member"}` } : null);

  if (slip.isLoading || settings.isLoading) return <Spinner />;
  if (slip.error) return <div className="p-6"><Alert>{friendlyError(slip.error)}</Alert></div>;
  const p = slip.data;
  if (!p) return <div className="p-6"><Alert>Payslip not found.</Alert></div>;
  const st = settings.data;
  const sn = p.staff_snapshot;
  const earnings = p.lines.filter((l) => l.kind === "earning");
  const deductions = p.lines.filter((l) => l.kind === "deduction");
  const month = new Date(p.period_start).toLocaleDateString("en-ZA", { month: "long", year: "numeric" });

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-4 print:hidden">
        <Button variant="outline" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4" /> Back</Button>
        <div className="flex flex-wrap items-center gap-2">
          {isSuper && !p.paid && (
            <>
              <Input type="date" className="h-10 w-auto" value={payDate} onChange={(e) => setPayDate(e.target.value)} title="Date paid" />
              <Button variant="gold" onClick={markPaid} loading={busy}><CheckCircle2 className="h-4 w-4" /> Mark as paid & email</Button>
              <Button variant="outline" onClick={remove}><Trash2 className="h-4 w-4" /></Button>
            </>
          )}
          {isSuper && p.paid && <Button variant="outline" onClick={email} loading={busy}><Mail className="h-4 w-4" /> {p.emailed_at ? "Email again" : "Email to staff member"}</Button>}
          <Button variant={p.paid ? "gold" : "outline"} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
        </div>
      </div>
      {msg && <div className="mx-auto mb-4 max-w-[210mm] px-4 print:hidden"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {p.emailed_at && <div className="mx-auto mb-4 max-w-[210mm] px-4 text-sm text-slate-500 print:hidden">Emailed to {p.emailed_to} on {formatDate(p.emailed_at)}.</div>}

      <div className="relative isolate mx-auto max-w-[210mm] bg-white p-10 text-sm text-slate-800 shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <Watermark />
        <div className="flex items-start justify-between gap-6 border-b-4 border-gold-400 pb-5">
          <div className="flex items-center gap-4">
            <img src="/logo.png" alt="" className="h-20 w-20 rounded-full" />
            <div>
              <div className="text-lg font-bold text-brand-900">{(st?.institution_name || "Christ Nursing Solution Academy").toUpperCase()}</div>
              {st?.physical_address && <div className="text-slate-600">{st.physical_address}</div>}
              <div className="text-slate-600">{[st?.contact_phone, st?.contact_email].filter(Boolean).join(" · ")}</div>
              <div className="text-xs text-slate-600">
                {[st?.company_registration_number && `Company reg. no. ${st.company_registration_number}`, st?.uif_reference_number && `UIF ref. ${st.uif_reference_number}`, st?.paye_reference_number && `PAYE ref. ${st.paye_reference_number}`].filter(Boolean).join(" · ")}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-3xl font-bold tracking-wide text-brand-800">PAYSLIP</div>
            <div className="mt-1 font-mono text-base font-semibold">{p.payslip_number}</div>
            <div className="text-slate-600">{month}</div>
            <div className="mt-1">{p.paid ? <Badge tone="green">Paid {formatDate(p.payment_date)}</Badge> : <Badge tone="gold">Not paid yet</Badge>}</div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Employee</div>
            <div className="mt-1 font-semibold">{sn.name}</div>
            {sn.job_title && <div>{sn.job_title}</div>}
            {sn.id_number && <div>ID: {sn.id_number}</div>}
            {sn.tax_number && <div>Tax number: {sn.tax_number}</div>}
            {sn.employment && <div>{EMPLOYMENT_LABELS[sn.employment as keyof typeof EMPLOYMENT_LABELS] ?? sn.employment}</div>}
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Pay period</div>
            <div className="mt-1">{formatDate(p.period_start)} – {formatDate(p.period_end)}</div>
            {p.pay_type === "hourly" && <div>{formatHours(p.hours)} hours at {formatRand(p.rate)} per hour</div>}
            {sn.account_number && <div className="mt-2">Paid into: {sn.bank_name} · {sn.account_number}{sn.branch_code ? ` (${sn.branch_code})` : ""}</div>}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-6">
          <table className="w-full border-collapse self-start">
            <thead><tr className="bg-brand-800 text-left text-white"><th className="px-3 py-2">Earnings</th><th className="px-3 py-2 text-right">Amount</th></tr></thead>
            <tbody>
              {earnings.map((l, i) => <tr key={i} className="border-b border-slate-200"><td className="px-3 py-2">{l.description}</td><td className="whitespace-nowrap px-3 py-2 text-right">{formatRand(l.amount)}</td></tr>)}
              <tr className="font-semibold"><td className="px-3 py-2">Gross pay</td><td className="whitespace-nowrap px-3 py-2 text-right">{formatRand(p.gross_pay)}</td></tr>
            </tbody>
          </table>
          <table className="w-full border-collapse self-start">
            <thead><tr className="bg-brand-800 text-left text-white"><th className="px-3 py-2">Deductions</th><th className="px-3 py-2 text-right">Amount</th></tr></thead>
            <tbody>
              {!deductions.length && <tr className="border-b border-slate-200"><td className="px-3 py-2 text-slate-500" colSpan={2}>None</td></tr>}
              {deductions.map((l, i) => <tr key={i} className="border-b border-slate-200"><td className="px-3 py-2">{l.description}</td><td className="whitespace-nowrap px-3 py-2 text-right">{formatRand(l.amount)}</td></tr>)}
              <tr className="font-semibold"><td className="px-3 py-2">Total deductions</td><td className="whitespace-nowrap px-3 py-2 text-right">{formatRand(p.total_deductions)}</td></tr>
            </tbody>
          </table>
        </div>

        <div className="mt-6 flex justify-end">
          <div className="rounded-xl bg-gold-100 px-6 py-3 text-right">
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Net pay</div>
            <div className="text-2xl font-bold text-brand-900">{formatRand(p.net_pay)}</div>
          </div>
        </div>
        {p.notes && <p className="mt-4 text-slate-700">{p.notes}</p>}
        <p className="mt-10 text-center text-xs text-slate-400">This payslip was generated by CNS-IMS. Please keep it for your records.</p>
      </div>
    </div>
  );
}
