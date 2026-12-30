import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Mail } from "lucide-react";
import { Alert, Button, Textarea } from "@/components/ui";
import { EMAIL_FUNCTION, supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

export const DEFAULT_MESSAGE = "This is a friendly reminder regarding your school fees. Please find the amount payable below.\n\nSchool fees are payable from the 25th of each month until the 7th of the following month. The 7th is the last day to pay to keep your school fees up to date.\n\nWhen making payment, please use your name and surname as the payment reference. If your school fees have already been paid, please send your proof of payment directly to our office.\n\nThank you for your prompt attention to this matter.";

/** "Email outstanding fees": sends the learner their school fees statement again (email + PDF statement with payments received). */
export function SendStatementButton({ studentId, size = "sm" }: { studentId: string; size?: "sm" | "md" }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setBusy(true);
    setResult(null);
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "payment-reminder-send", student_ids: [studentId], message } });
    setBusy(false);
    if (error) return setResult({ ok: false, text: friendlyError(error) });
    const d = data as { sent?: string; message?: string; details?: string[]; error?: string };
    if (d?.error) return setResult({ ok: false, text: d.error });
    // The email (sent or failed) is saved in "Emails sent" at the bottom of the learner's file: show it there now.
    qc.invalidateQueries({ queryKey: ["email_log_student", studentId] });
    const why = d?.details?.length ? ` ${d.details.join(" · ")}` : "";
    setResult({ ok: Boolean(d?.sent), text: d?.sent ? "The email with the outstanding fees statement was sent to the learner. You can see it under “Emails sent” at the bottom of their file." : `Not sent.${why}` });
    if (d?.sent) setOpen(false);
  }

  return (
    <div className="print:hidden">
      <Button size={size} variant="outline" onClick={() => { setOpen((o) => !o); setResult(null); }}><Mail className="h-4 w-4" /> Email outstanding fees</Button>
      {open && (
        <div className="mt-2 w-full max-w-xl space-y-2 rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-left">
          <div className="text-sm font-semibold text-brand-900">Email the learner their outstanding school fees again</div>
          <p className="text-xs text-slate-600">They get this message, the amount to pay now, what is outstanding month by month, the payments we received (with the dates), and a PDF statement.</p>
          <Textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="gold" disabled={busy || !message.trim()} onClick={send}>{busy ? "Sending…" : "Send email now"}</Button>
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {result && <div className="mt-2 max-w-xl"><Alert tone={result.ok ? "green" : "red"}>{result.text}</Alert></div>}
    </div>
  );
}

export const UP_TO_DATE_MESSAGE = "Thank you for keeping your school fees up to date. We appreciate it.\n\nPlease keep paying between the 25th of each month and the 7th of the following month, using your name and surname as the payment reference.";

/** "Email: fees up to date": thanks the learner; lists payments received and the next payment, with the PDF statement. */
export function SendUpToDateButton({ studentId, size = "sm" }: { studentId: string; size?: "sm" | "md" }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(UP_TO_DATE_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setBusy(true);
    setResult(null);
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "fees-up-to-date", student_id: studentId, message } });
    setBusy(false);
    let d = data as { sent?: string; error?: string } | null;
    if (error) {
      try { d = await (error as { context?: Response }).context?.json(); } catch { /* keep error */ }
      if (!d?.error) return setResult({ ok: false, text: /fees-up-to-date|not found|unknown/i.test(String(error.message)) ? "Deploy the new email function (v123) in Supabase first." : friendlyError(error) });
    }
    if (d?.error) return setResult({ ok: false, text: d.error });
    qc.invalidateQueries({ queryKey: ["email_log_student", studentId] });
    setResult({ ok: true, text: `Sent to ${d?.sent}. You can see it under “Emails sent” at the bottom of their file.` });
    setOpen(false);
  }

  return (
    <div className="print:hidden">
      <Button size={size} variant="outline" onClick={() => { setOpen((o) => !o); setResult(null); }}><BadgeCheck className="h-4 w-4 text-brand-700" /> Email: fees up to date</Button>
      {open && (
        <div className="mt-2 w-full max-w-xl space-y-2 rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-left">
          <div className="text-sm font-semibold text-brand-900">Thank the learner: their school fees are up to date</div>
          <p className="text-xs text-slate-600">Up to date means nothing is late – not that the course is fully paid. The email says “up to date”, “paid up to June 2027 – 6 months in advance” or “fully paid”, whichever is true. It includes their invoice (every month: Paid / Paid in advance / Next payment), the payments received with dates, the next payment, and the invoice as a PDF. It is not sent if something is still outstanding.</p>
          <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="gold" disabled={busy} onClick={send}>{busy ? "Sending…" : "Send email now"}</Button>
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {result && <div className="mt-2 max-w-xl"><Alert tone={result.ok ? "green" : "red"}>{result.text}</Alert></div>}
    </div>
  );
}
