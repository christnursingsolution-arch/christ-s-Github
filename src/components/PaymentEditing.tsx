import { useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { supabase } from "@/lib/supabase";
import { dueDateOf, monthLabel, paidLate, periodOf } from "@/lib/feeMonths";
import type { Payment } from "@/lib/types";
import { formatDate, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

/** Editing and deleting a recorded payment: used by the Payments list and the tuition schedule. */

const today = () => new Date().toISOString().slice(0, 10);

/** Management: delete a recorded payment. A reason and the security code are needed; a copy is kept in the deleted-payments log. */
export function DeletePaymentDialog({ payment, onClose, onDeleted }: { payment: Payment | null; onClose: () => void; onDeleted: () => void }) {
  return (
    <ApprovalDialog
      open={Boolean(payment)}
      title="Delete payment"
      description={payment && <>Delete the payment of <strong>{formatRand(payment.amount)}</strong> on {formatDate(payment.payment_date)}? It is taken off the tuition schedule too. A copy is kept in the deleted-payments log.</>}
      reasonLabel="Reason"
      reasonRequired
      code="required"
      confirmLabel="Delete payment"
      danger
      onClose={onClose}
      onSubmit={async ({ reason, code }) => {
        const { data, error } = await supabase.rpc("delete_payment", { _payment_id: payment!.id, _reason: reason, _key: code });
        if (error) return friendlyError(error);
        const problem = approvalProblem((data as { status?: string })?.status);
        if (problem) return problem;
        onDeleted();
        return null;
      }}
    />
  );
}

/** Management: change a recorded payment. Security code and a reason are needed; every change is logged. */
export function EditPayment({ payment: p, months, penaltyPct, startDay, dueDay, onDone }: {
  payment: Payment; months: { value: string; label: string }[]; penaltyPct: number; startDay?: number; dueDay?: number; onDone: (message: string) => void;
}) {
  const [f, setF] = useState({
    amount: String(p.amount), payment_date: p.payment_date.slice(0, 10), method: p.method, category: p.category,
    reference: p.reference ?? "", notes: p.notes ?? "",
    for_month: (p.for_month ?? p.late_for_month)?.slice(0, 10) ?? "",
  });
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const payfast = p.method === "payfast";
  const monthList = f.for_month && !months.some((m) => m.value === f.for_month)
    ? [...months, { value: f.for_month, label: monthLabel(f.for_month) }] : months;

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!reason.trim()) return setError("Give a reason for the change.");
    if (!code) return setError("Type your management security code.");
    const changes: Record<string, unknown> = {};
    if (!payfast && Number(f.amount) !== Number(p.amount)) changes.amount = Number(f.amount);
    if (!payfast && f.payment_date !== p.payment_date.slice(0, 10)) changes.payment_date = f.payment_date;
    if (!payfast && f.method !== p.method) changes.method = f.method;
    if (f.category !== p.category) changes.category = f.category;
    if (f.reference.trim() !== (p.reference ?? "")) changes.reference = f.reference;
    if (f.notes.trim() !== (p.notes ?? "")) changes.notes = f.notes;
    const monthNow = f.category === "tuition" ? f.for_month : "";
    if (monthNow !== (p.for_month?.slice(0, 10) ?? "")) changes.for_month = monthNow || null;
    // On time / late now follows the date paid and the month (an old "late" mark is cleared).
    if (p.late_for_month && (changes.for_month !== undefined || changes.payment_date !== undefined)) changes.late_for_month = null;
    if (!Object.keys(changes).length) return setError("Nothing was changed.");
    setSaving(true);
    const { data, error } = await supabase.rpc("edit_payment" as never, { _payment_id: p.id, _changes: changes, _reason: reason.trim(), _key: code } as never);
    setSaving(false);
    if (error) return setError(/edit_payment/.test(error.message) ? "Run database update 090 in Supabase first." : friendlyError(error));
    const problem = approvalProblem((data as { status?: string } | null)?.status);
    if (problem) { setCode(""); return setError(problem); }
    onDone("Payment changed. The old and new details are kept in the payment log.");
  }

  return (
    <form onSubmit={save} className="grid gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4 sm:grid-cols-2">
      <div className="text-sm font-semibold text-brand-900 sm:col-span-2">Edit payment</div>
      {payfast && <p className="text-xs text-slate-600 sm:col-span-2">Paid online with PayFast: the amount, date and method come from PayFast and cannot be changed.</p>}
      <Field label="Amount (R)" required><Input type="number" min="0.01" step="0.01" value={f.amount} onChange={set("amount")} disabled={payfast} required /></Field>
      <Field label="Date paid" required><Input type="date" max={today()} value={f.payment_date} onChange={set("payment_date")} disabled={payfast} required /></Field>
      <Field label="Method" required>
        <Select value={f.method} onChange={set("method")} disabled={payfast}>
          {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="For" required>
        <Select value={f.category} onChange={set("category")}>
          {Object.entries(PAYMENT_CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Reference / receipt no."><Input value={f.reference} onChange={set("reference")} /></Field>
      <Field label="Notes"><Input value={f.notes} onChange={set("notes")} /></Field>
      {f.category === "tuition" && (
        <MonthChoice months={monthList} value={f.for_month} onChange={(v) => setF((x) => ({ ...x, for_month: v }))} paidOn={f.payment_date} startDay={startDay} dueDay={dueDay} penaltyPct={penaltyPct} />
      )}
      <Field label="Reason for the change" required className="sm:col-span-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong amount captured" /></Field>
      <Field label="Management security code" required><Input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="gold" loading={saving}>Save changes</Button>
        <Button type="button" variant="outline" onClick={() => onDone("")}>Cancel</Button>
      </div>
    </form>
  );
}

/** "Month paying for" + the date paid → On time / Late (with the penalty). */
export function MonthChoice({ months, value, onChange, paidOn, startDay, dueDay, penaltyPct }: {
  months: { value: string; label: string }[]; value: string; onChange: (v: string) => void; paidOn: string; startDay?: number; dueDay?: number; penaltyPct: number;
}) {
  const late = paidLate(value, paidOn, dueDay);
  return (
    <div className={`rounded-lg border p-3 text-sm sm:col-span-2 ${late ? "border-red-300 bg-red-50" : late === false ? "border-brand-200 bg-brand-50" : "border-slate-200 bg-white"}`}>
      {months.length ? (
        <>
          <Field label="Month paying for" required className="max-w-sm">
            <Select value={value} onChange={(e) => onChange(e.target.value)}>
              <option value="">Choose the month…</option>
              {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          {value && <p className="mt-2 text-slate-600">The {monthLabel(value)} payment is paid from <strong>{periodOf(value, startDay, dueDay)}</strong>. Paid on or before {formatDate(dueDateOf(value, dueDay))} = on time.</p>}
          {late === true && <p className="mt-1 font-semibold text-red-700">Late – paid after {formatDate(dueDateOf(value, dueDay))}. The {penaltyPct}% late penalty is charged for {monthLabel(value)}.</p>}
          {late === false && <p className="mt-1 font-semibold text-brand-700">On time – this is the {monthLabel(value)} payment.</p>}
          {late === null && <p className="mt-2 text-slate-500">Choose the month and the date paid: the system shows on time or late.</p>}
        </>
      ) : <p className="text-amber-700">Set up the learner's payment plan first (Tuition fees), then the month can be chosen.</p>}
    </div>
  );
}
