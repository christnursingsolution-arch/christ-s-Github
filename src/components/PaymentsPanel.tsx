import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { Payment, PaymentCategory, PaymentMethod } from "@/lib/types";
import { formatDate, formatRand, friendlyError, PAYMENT_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/utils";

interface Props {
  /** Payments made against an application (before enrolment). */
  applicationId?: string;
  /** Payments on a learner's account. */
  studentId?: string;
  /** Registration fee owed, if known. */
  registrationFeeDue?: number;
  defaultReference?: string;
  editable: boolean;
}

export function paymentsKey(p: { applicationId?: string; studentId?: string }) {
  return ["payments", p.applicationId ?? null, p.studentId ?? null];
}

export function usePayments({ applicationId, studentId }: { applicationId?: string; studentId?: string }) {
  return useQuery({
    queryKey: paymentsKey({ applicationId, studentId }),
    enabled: Boolean(applicationId || studentId),
    queryFn: async () => {
      let q = supabase.from("payments").select("*").order("payment_date", { ascending: false });
      q = applicationId ? q.eq("application_id", applicationId) : q.eq("student_id", studentId!);
      const { data, error } = await q;
      if (error) throw error;
      return data as Payment[];
    },
  });
}

const today = () => new Date().toISOString().slice(0, 10);

export function PaymentsPanel({ applicationId, studentId, registrationFeeDue, defaultReference, editable }: Props) {
  const { hasRole } = useAuth();
  const queryClient = useQueryClient();
  const payments = usePayments({ applicationId, studentId });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ amount: "", payment_date: today(), method: "eft" as PaymentMethod, category: "registration_fee" as PaymentCategory, reference: "", notes: "" });

  const regPaid = (payments.data ?? []).filter((p) => p.category === "registration_fee").reduce((s, p) => s + Number(p.amount), 0);
  const due = Number(registrationFeeDue ?? 0);
  const outstanding = Math.max(0, due - regPaid);

  function startNew() {
    setError("");
    // On a learner's account (no fee owing on an application) the usual payment is tuition.
    const category: PaymentCategory = applicationId || outstanding > 0 ? "registration_fee" : "tuition";
    setForm({ amount: outstanding > 0 ? outstanding.toFixed(2) : "", payment_date: today(), method: "eft", category, reference: defaultReference ?? "", notes: "" });
    setOpen(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const { error } = await supabase.from("payments").insert({
      application_id: applicationId ?? null,
      student_id: studentId ?? null,
      amount: Number(form.amount),
      payment_date: form.payment_date,
      method: form.method,
      category: form.category,
      reference: form.reference.trim() || null,
      notes: form.notes.trim() || null,
    });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    setOpen(false);
    refresh();
  }

  async function remove(p: Payment) {
    if (!confirm(`Delete the payment of ${formatRand(p.amount)} on ${formatDate(p.payment_date)}?`)) return;
    const { error } = await supabase.from("payments").delete().eq("id", p.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["payments"] });
    queryClient.invalidateQueries({ queryKey: ["applications"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    queryClient.invalidateQueries({ queryKey: ["fee_schedule"] });
    queryClient.invalidateQueries({ queryKey: ["fee_accounts"] });
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Card>
      <CardHeader
        title={registrationFeeDue !== undefined ? "Registration fee" : "Payments"}
        description={registrationFeeDue !== undefined ? `${formatRand(regPaid)} paid of ${formatRand(due)}` : "Payments recorded on this learner's account"}
        action={registrationFeeDue !== undefined && (
          due === 0 ? <Badge>No fee set</Badge> : outstanding === 0 ? <Badge tone="green">Paid ✓</Badge> : <Badge tone="red">{formatRand(outstanding)} owing</Badge>
        )}
      />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      {payments.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-slate-100">
          {!payments.data?.length && <li className="px-5 py-4 text-sm text-slate-500">No payments recorded yet.</li>}
          {payments.data?.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">{formatRand(p.amount)} <span className="font-normal text-slate-500">· {PAYMENT_CATEGORY_LABELS[p.category]}</span></div>
                <div className="text-xs text-slate-500">{formatDate(p.payment_date)} · {PAYMENT_METHOD_LABELS[p.method]}{p.reference ? ` · Ref ${p.reference}` : ""}</div>
                {p.notes && <div className="text-xs text-slate-400">{p.notes}</div>}
              </div>
              {editable && hasRole("super_admin") && (
                <button onClick={() => remove(p)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Delete payment"><Trash2 className="h-4 w-4" /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (open ? (
        <form onSubmit={save} className="grid gap-3 border-t border-slate-100 bg-brand-50/50 p-5 sm:grid-cols-2">
          <Field label="Amount (R)" required><Input type="number" min="0.01" step="0.01" value={form.amount} onChange={set("amount")} required /></Field>
          <Field label="Date paid" required><Input type="date" value={form.payment_date} onChange={set("payment_date")} required /></Field>
          <Field label="Method" required>
            <Select value={form.method} onChange={set("method")}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <Field label="For" required>
            <Select value={form.category} onChange={set("category")}>
              {Object.entries(PAYMENT_CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Reference / receipt no."><Input value={form.reference} onChange={set("reference")} /></Field>
          <Field label="Notes"><Input value={form.notes} onChange={set("notes")} /></Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" variant="gold" loading={saving}>Save payment</Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="border-t border-slate-100 p-4">
          <Button size="sm" variant="outline" onClick={startNew}><Plus className="h-4 w-4" /> Record payment</Button>
        </div>
      ))}
    </Card>
  );
}
