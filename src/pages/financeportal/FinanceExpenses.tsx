import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, Paperclip, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { StatTile, downloadCsv } from "@/components/charts";
import { supabase } from "@/lib/supabase";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";
import {
  billDueIn, EXPENSE_CATEGORIES, EXPENSE_METHODS, expenseCategoryLabel, iso, monthName, monthRange, sum, thisMonth,
  useExpenses, useRecurring, type Expense, type RecurringExpense,
} from "./financeData";

const BUCKET = "expense-receipts";

export default function FinanceExpenses() {
  const qc = useQueryClient();
  const [ym, setYm] = useState(thisMonth());
  const { from, to } = monthRange(ym);
  const expenses = useExpenses(from, to);
  const recurring = useRecurring();
  const [editing, setEditing] = useState<Expense | "new" | null>(null);
  const [billForm, setBillForm] = useState<RecurringExpense | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["fp-expenses"] }); qc.invalidateQueries({ queryKey: ["fp-recurring"] }); };
  const rows = expenses.data ?? [];
  const paidBills = new Map(rows.filter((e) => e.recurring_id).map((e) => [e.recurring_id!, e]));
  const bills = recurring.data ?? [];
  const dueBills = bills.filter((b) => billDueIn(b, ym));
  const openBills = dueBills.filter((b) => !paidBills.has(b.id));

  async function payBill(b: RecurringExpense) {
    const day = `${ym}-${String(b.day_of_month).padStart(2, "0")}`;
    const date = ym === thisMonth() ? iso(new Date()) : day;
    if (!confirm(`Record ${b.name} of ${formatRand(b.amount)} as paid for ${monthName(ym)} (on ${formatDate(date)})?`)) return;
    setBusy(b.id); setError(null);
    const { error } = await supabase.from("expenses").insert({
      expense_date: date, category: b.category, supplier: b.supplier, description: `${b.name} – ${monthName(ym)}`,
      amount: b.amount, method: "eft", recurring_id: b.id, for_month: `${ym}-01`,
    } as never);
    setBusy(null);
    if (error) return setError(error.code === "23505" ? `${b.name} is already recorded for ${monthName(ym)}.` : friendlyError(error));
    refresh();
  }

  async function removeExpense(e: Expense) {
    if (!confirm(`Delete "${e.description}" (${formatRand(e.amount)})? This can't be undone.`)) return;
    setBusy(e.id); setError(null);
    const { error } = await supabase.from("expenses").delete().eq("id", e.id);
    if (!error && e.receipt_path) await supabase.storage.from(BUCKET).remove([e.receipt_path]);
    setBusy(null);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  async function openReceipt(path: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error || !data) return setError(friendlyError(error));
    window.open(data.signedUrl, "_blank", "noopener");
  }

  async function removeBill(b: RecurringExpense) {
    if (!confirm(`Delete the regular bill "${b.name}"? Payments already recorded stay in the expenses.`)) return;
    const { error } = await supabase.from("recurring_expenses").delete().eq("id", b.id);
    if (error) return setError(friendlyError(error));
    refresh();
  }

  function exportCsv() {
    downloadCsv(`expenses-${ym}.csv`, rows, [
      { label: "Date", value: (e) => e.expense_date },
      { label: "Description", value: (e) => e.description },
      { label: "Category", value: (e) => expenseCategoryLabel(e.category) },
      { label: "Supplier", value: (e) => e.supplier },
      { label: "Paid by", value: (e) => EXPENSE_METHODS[e.method] ?? e.method },
      { label: "Reference", value: (e) => e.reference },
      { label: "Amount", value: (e) => Number(e.amount).toFixed(2) },
      { label: "VAT included", value: (e) => Number(e.vat_amount).toFixed(2) },
      { label: "Receipt", value: (e) => (e.receipt_path ? "Yes" : "No") },
    ]);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Expenses & bills" description="Everything the academy pays: rent for the training building, water & electricity, materials and more. Keep the slip with each expense."
        actions={<>
          <label className="flex items-center gap-2 text-sm text-slate-600">Month <Input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="w-44" /></label>
          <Button variant="outline" onClick={exportCsv} disabled={!rows.length}><Download className="h-4 w-4" /> Excel</Button>
          <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add expense</Button>
        </>} />
      {error && <Alert>{error}</Alert>}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label={`Spent · ${monthName(ym)}`} value={formatRand(sum(rows, (e) => e.amount))} note={`${rows.length} expense${rows.length === 1 ? "" : "s"} (staff pay is under Payroll)`} />
        <StatTile label="VAT in these expenses" value={formatRand(sum(rows, (e) => e.vat_amount))} note="For your accountant" />
        <StatTile label="Regular bills still open" value={formatRand(sum(openBills, (b) => b.amount))} tone={openBills.length ? "warn" : undefined}
          note={`${openBills.length} of ${dueBills.length} not recorded as paid`} />
      </div>

      {editing && <ExpenseForm expense={editing === "new" ? null : editing} defaultDate={ym === thisMonth() ? iso(new Date()) : from}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}

      <Card className="p-5">
        <CardHeader title="Regular monthly bills" description="Set up rent and other bills once. Each month press “Record payment” when it is paid."
          action={<Button size="sm" variant="outline" onClick={() => setBillForm("new")}><Repeat className="h-4 w-4" /> Add regular bill</Button>} />
        {billForm && <BillForm bill={billForm === "new" ? null : billForm} onClose={() => setBillForm(null)} onSaved={() => { setBillForm(null); refresh(); }} />}
        {recurring.isLoading ? <Spinner /> : bills.length === 0 ? (
          <p className="text-sm text-slate-500">No regular bills yet. Start with the rent for the building where you train.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {bills.map((b) => {
              const paid = paidBills.get(b.id);
              const due = billDueIn(b, ym);
              return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">{b.name} {!b.active && <Badge>Stopped</Badge>}</div>
                    <div className="text-xs text-slate-500">{expenseCategoryLabel(b.category)}{b.supplier ? ` · ${b.supplier}` : ""} · due on day {b.day_of_month} of each month{b.ends_on ? ` · until ${formatDate(b.ends_on)}` : ""}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums">{formatRand(b.amount)}</span>
                    {paid ? <Badge tone="green"><CheckCircle2 className="mr-1 inline h-3 w-3" />Paid {formatDate(paid.expense_date)}</Badge>
                      : due ? <Button size="sm" loading={busy === b.id} onClick={() => payBill(b)}>Record payment for {monthName(ym, true)}</Button>
                      : <span className="text-xs text-slate-400">Not due this month</span>}
                    <Button size="sm" variant="ghost" onClick={() => setBillForm(b)} aria-label={`Edit ${b.name}`}><Pencil className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => removeBill(b)} aria-label={`Delete ${b.name}`}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="p-5">
        <CardHeader title={`Expenses · ${monthName(ym)}`} />
        {expenses.isLoading ? <Spinner /> : expenses.error ? <Alert>{friendlyError(expenses.error)}</Alert> : rows.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing recorded for this month yet. Press “Add expense”.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Date</th><th className="pr-3">What</th><th className="pr-3">Category</th><th className="pr-3">Paid by</th><th className="pr-3 text-right">Amount</th><th className="pr-3">Slip</th><th />
              </tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-b border-slate-100 align-top">
                    <td className="whitespace-nowrap py-2 pr-3">{formatDate(e.expense_date)}</td>
                    <td className="pr-3"><div className="font-medium text-slate-900">{e.description}</div>{e.supplier && <div className="text-xs text-slate-500">{e.supplier}{e.reference ? ` · ref ${e.reference}` : ""}</div>}</td>
                    <td className="pr-3 text-slate-600">{expenseCategoryLabel(e.category)}</td>
                    <td className="pr-3 text-slate-600">{EXPENSE_METHODS[e.method] ?? e.method}</td>
                    <td className="pr-3 text-right font-semibold tabular-nums">{formatRand(e.amount)}{Number(e.vat_amount) > 0 && <div className="text-xs font-normal text-slate-500">VAT {formatRand(e.vat_amount)}</div>}</td>
                    <td className="pr-3">{e.receipt_path ? <button onClick={() => openReceipt(e.receipt_path!)} className="inline-flex items-center gap-1 text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5" />View</button> : <span className="text-xs text-slate-400">None</span>}</td>
                    <td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(e)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                      <Button size="sm" variant="ghost" loading={busy === e.id} onClick={() => removeExpense(e)} aria-label="Delete"><Trash2 className="h-4 w-4 text-red-600" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-semibold"><td colSpan={4} className="py-2">Total</td><td className="pr-3 text-right tabular-nums">{formatRand(sum(rows, (e) => e.amount))}</td><td colSpan={2} /></tr></tfoot>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function CategorySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(EXPENSE_CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </Select>
  );
}

function ExpenseForm({ expense, defaultDate, onClose, onSaved }: { expense: Expense | null; defaultDate: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    expense_date: expense?.expense_date ?? defaultDate, category: expense?.category ?? "rent", description: expense?.description ?? "",
    supplier: expense?.supplier ?? "", amount: expense ? String(expense.amount) : "", vat_amount: expense ? String(expense.vat_amount) : "",
    method: expense?.method ?? "eft", reference: expense?.reference ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  async function save(ev: FormEvent) {
    ev.preventDefault();
    const amount = Number(f.amount.replace(",", "."));
    const vat = f.vat_amount ? Number(f.vat_amount.replace(",", ".")) : 0;
    if (!f.description.trim()) return setError("Say what it was for.");
    if (!(amount > 0)) return setError("Type the amount paid.");
    if (!(vat >= 0) || vat > amount) return setError("The VAT can't be more than the amount.");
    setBusy(true); setError(null);
    let receipt_path = expense?.receipt_path ?? null;
    if (file) {
      if (file.size > 10 * 1024 * 1024) { setBusy(false); return setError("The slip is bigger than 10 MB. Take a smaller photo."); }
      const path = `${f.expense_date.slice(0, 7)}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
      if (up.error) { setBusy(false); return setError(friendlyError(up.error)); }
      if (receipt_path) await supabase.storage.from(BUCKET).remove([receipt_path]);
      receipt_path = path;
    }
    const row = {
      expense_date: f.expense_date, category: f.category, description: f.description.trim(), supplier: f.supplier.trim() || null,
      amount, vat_amount: vat, method: f.method, reference: f.reference.trim() || null, receipt_path,
    };
    const { error } = expense
      ? await supabase.from("expenses").update(row as never).eq("id", expense.id)
      : await supabase.from("expenses").insert(row as never);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    onSaved();
  }

  return (
    <Card className="border-brand-200 p-5">
      <CardHeader title={expense ? "Change expense" : "Add an expense"} />
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Date paid" required><Input type="date" value={f.expense_date} onChange={(e) => set("expense_date")(e.target.value)} /></Field>
        <Field label="Category" required><CategorySelect value={f.category} onChange={set("category")} /></Field>
        <Field label="What was it for?" required><Input value={f.description} onChange={(e) => set("description")(e.target.value)} placeholder="e.g. Rent – December" /></Field>
        <Field label="Paid to (supplier / landlord)"><Input value={f.supplier} onChange={(e) => set("supplier")(e.target.value)} /></Field>
        <Field label="Amount paid (R)" required><Input inputMode="decimal" value={f.amount} onChange={(e) => set("amount")(e.target.value)} placeholder="0.00" /></Field>
        <Field label="VAT included (R)" hint="Leave empty if there was no VAT"><Input inputMode="decimal" value={f.vat_amount} onChange={(e) => set("vat_amount")(e.target.value)} placeholder="0.00" /></Field>
        <Field label="Paid by"><Select value={f.method} onChange={(e) => set("method")(e.target.value)}>{Object.entries(EXPENSE_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Reference / invoice number"><Input value={f.reference} onChange={(e) => set("reference")(e.target.value)} /></Field>
        <Field label={expense?.receipt_path ? "Replace the slip (optional)" : "Slip or invoice (photo or PDF)"}>
          <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
          <Button type="submit" loading={busy}>{expense ? "Save changes" : "Save expense"}</Button>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

function BillForm({ bill, onClose, onSaved }: { bill: RecurringExpense | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: bill?.name ?? "Rent – training building", category: bill?.category ?? "rent", supplier: bill?.supplier ?? "",
    amount: bill ? String(bill.amount) : "", day_of_month: String(bill?.day_of_month ?? 1),
    starts_on: bill?.starts_on ?? `${thisMonth()}-01`, ends_on: bill?.ends_on ?? "", active: bill?.active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((p) => ({ ...p, [k]: v }));

  async function save(ev: FormEvent) {
    ev.preventDefault();
    const amount = Number(f.amount.replace(",", "."));
    if (!f.name.trim()) return setError("Give the bill a name.");
    if (!(amount > 0)) return setError("Type the monthly amount.");
    setBusy(true); setError(null);
    const row = {
      name: f.name.trim(), category: f.category, supplier: f.supplier.trim() || null, amount,
      day_of_month: Math.min(28, Math.max(1, Number(f.day_of_month) || 1)), starts_on: f.starts_on, ends_on: f.ends_on || null, active: f.active,
    };
    const { error } = bill
      ? await supabase.from("recurring_expenses").update(row as never).eq("id", bill.id)
      : await supabase.from("recurring_expenses").insert(row as never);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    onSaved();
  }

  return (
    <form onSubmit={save} className="mb-4 grid gap-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Name of the bill" required><Input value={f.name} onChange={(e) => set("name")(e.target.value)} /></Field>
      <Field label="Category"><CategorySelect value={f.category} onChange={(v) => set("category")(v)} /></Field>
      <Field label="Paid to (landlord / supplier)"><Input value={f.supplier} onChange={(e) => set("supplier")(e.target.value)} /></Field>
      <Field label="Amount each month (R)" required><Input inputMode="decimal" value={f.amount} onChange={(e) => set("amount")(e.target.value)} placeholder="0.00" /></Field>
      <Field label="Due on day of the month (1–28)"><Input type="number" min={1} max={28} value={f.day_of_month} onChange={(e) => set("day_of_month")(e.target.value)} /></Field>
      <Field label="Starts"><Input type="date" value={f.starts_on} onChange={(e) => set("starts_on")(e.target.value)} /></Field>
      <Field label="Ends (empty = no end date)"><Input type="date" value={f.ends_on} onChange={(e) => set("ends_on")(e.target.value)} /></Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set("active")(e.target.checked)} /> Still paying this bill</label>
      {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit" loading={busy}>{bill ? "Save changes" : "Save bill"}</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
