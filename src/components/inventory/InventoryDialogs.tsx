import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import { friendlyError, formatRand, fullName } from "@/lib/utils";
import {
  INV_CATEGORY_LABELS, invCall, onHand, type InvCategory, type InvCharge, type InvItem, type InvLoan, type InventoryData,
} from "@/lib/inventory";

export function useRefreshInventory() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["inventory"] });
    qc.invalidateQueries({ queryKey: ["nav-badges"] });
  };
}

export function Modal({ title, onClose, children, footer, onSubmit, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer: ReactNode; onSubmit: (e: FormEvent) => void; wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
      <form onSubmit={onSubmit} className={`flex max-h-[92vh] w-full flex-col rounded-xl bg-white shadow-xl ${wide ? "max-w-2xl" : "max-w-md"}`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-brand-900">{title}</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" title="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>
      </form>
    </div>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<void>) {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(friendlyError(e)); } finally { setBusy(false); }
  }
  return { busy, error, setError, run };
}

const openStores = (d: InventoryData) => d.stores.filter((s) => s.is_open);

// ---------------------------------------------------------------------
// Pick a learner by name or student number
// ---------------------------------------------------------------------
type StudentLite = { id: string; first_names: string; surname: string; student_number: string };
export function StudentPicker({ value, onChange }: { value: StudentLite | null; onChange: (s: StudentLite | null) => void }) {
  const [term, setTerm] = useState("");
  const results = useQuery({
    queryKey: ["inventory", "student-search", term],
    enabled: term.trim().length >= 2,
    queryFn: async () => {
      const t = term.trim().replace(/[%,()]/g, "");
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number")
        .or(`first_names.ilike.%${t}%,surname.ilike.%${t}%,student_number.ilike.%${t}%`).order("surname").limit(8);
      if (error) throw error;
      return data as StudentLite[];
    },
  });
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
        <span><strong>{fullName(value)}</strong> <span className="text-slate-500">{value.student_number}</span></span>
        <button type="button" onClick={() => onChange(null)} className="text-xs font-semibold text-brand-700 hover:underline">Change</button>
      </div>
    );
  }
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input className="pl-9" placeholder="Type a name or student number…" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {term.trim().length >= 2 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200">
          {results.isLoading ? <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>
            : !results.data?.length ? <li className="px-3 py-2 text-sm text-slate-500">No learner found.</li>
            : results.data.map((s) => (
              <li key={s.id}><button type="button" onClick={() => onChange(s)} className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50">
                <strong>{fullName(s)}</strong> <span className="text-slate-500">{s.student_number}</span></button></li>
            ))}
        </ul>
      )}
    </div>
  );
}

function useStaffList() {
  const who = useStaffNames();
  const q = useQuery({
    queryKey: ["inventory", "staff-list"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("user_id, role").neq("role", "student");
      if (error) return [] as string[];
      return [...new Set((data as { user_id: string }[]).map((r) => r.user_id))];
    },
  });
  return (q.data ?? []).map((id) => ({ id, name: who(id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------
// Hand out an item (administrators and Management)
// ---------------------------------------------------------------------
export function IssueDialog({ d, item: fixedItem, student: fixedStudent, onClose }: {
  d: InventoryData; item?: InvItem | null; student?: StudentLite | null; onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const staff = useStaffList();
  const { busy, error, setError, run } = useBusy();
  const stores = openStores(d);
  const [itemId, setItemId] = useState(fixedItem?.id ?? "");
  const item = d.items.find((i) => i.id === itemId) ?? null;
  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [to, setTo] = useState<"learner" | "staff">("learner");
  const [student, setStudent] = useState<StudentLite | null>(fixedStudent ?? null);
  const [staffId, setStaffId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [qty, setQty] = useState("1");
  const [keep, setKeep] = useState(false);
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { setKeep(item ? !item.returnable : false); setAssetId(""); }, [item]);

  const assets = item?.track_each ? d.assets.filter((a) => a.item_id === item.id && a.status === "in_store" && a.store_id === storeId) : [];
  const available = item ? onHand(d, item.id, storeId) : 0;
  const choices = d.items.filter((i) => i.active);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!item) return setError("Choose the item.");
    if (!storeId) return setError("No store is open.");
    if (to === "learner" && !student) return setError("Choose the learner.");
    if (to === "staff" && !staffId) return setError("Choose the staff member.");
    if (item.track_each && !assetId) return setError("Choose which one (asset number).");
    void run(async () => {
      await invCall("inv_issue", {
        _item: item.id, _store: storeId, _quantity: item.track_each ? 1 : Number(qty),
        _student: to === "learner" ? student!.id : null, _staff: to === "staff" ? staffId : null,
        _asset: item.track_each ? assetId : null, _due_back: !keep && due ? due : null, _keep: keep, _note: note,
      });
      refresh();
      onClose();
    });
  }

  return (
    <Modal title="Hand out an item" onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Hand out</Button></>}>
      {!fixedItem && (
        <Field label="Item" required>
          <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">Choose…</option>
            {(Object.keys(INV_CATEGORY_LABELS) as InvCategory[]).map((c) => (
              <optgroup key={c} label={INV_CATEGORY_LABELS[c]}>
                {choices.filter((i) => i.category === c).map((i) => <option key={i.id} value={i.id}>{i.name} ({onHand(d, i.id)} {i.unit})</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
      {fixedItem && <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm"><strong>{fixedItem.name}</strong></div>}
      {stores.length > 1 && (
        <Field label="From store" required>
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
      )}
      {!fixedStudent && (
        <Field label="Give to" required>
          <div className="mb-2 flex gap-2">
            <Button type="button" size="sm" variant={to === "learner" ? "primary" : "outline"} onClick={() => setTo("learner")}>A learner</Button>
            <Button type="button" size="sm" variant={to === "staff" ? "primary" : "outline"} onClick={() => setTo("staff")}>A staff member</Button>
          </div>
          {to === "learner" ? <StudentPicker value={student} onChange={setStudent} /> : (
            <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">Choose…</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}
        </Field>
      )}
      {fixedStudent && <div className="text-sm text-slate-600">To <strong>{fullName(fixedStudent)}</strong> ({fixedStudent.student_number})</div>}
      {item && (item.track_each ? (
        <Field label="Which one (asset number)" required hint={assets.length ? undefined : "None of these are in the store right now."}>
          <Select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">Choose…</option>
            {assets.map((a) => <option key={a.id} value={a.id}>{a.asset_number}{a.serial_number ? ` · ${a.serial_number}` : ""}</option>)}
          </Select>
        </Field>
      ) : (
        <Field label={`How many (${item.unit})`} required hint={`${available} in the store`}>
          <Input type="number" min={1} max={available || undefined} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
      ))}
      {item && (
        <>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            <span><strong>Given to keep</strong> – it does not come back{item.returnable ? "" : " (normal for this item)"}.</span>
          </label>
          {!keep && (
            <Field label="Must be back by" hint="Optional. Overdue items are shown in red.">
              <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
          )}
        </>
      )}
      <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></Field>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Record consumables used
// ---------------------------------------------------------------------
export function UseDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const { busy, error, run } = useBusy();
  const stores = openStores(d);
  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await invCall("inv_use", { _item: item.id, _store: storeId, _quantity: Number(qty), _note: note });
      refresh(); onClose();
    });
  }
  return (
    <Modal title={`Record use – ${item.name}`} onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Save</Button></>}>
      {stores.length > 1 && (
        <Field label="From store" required><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      )}
      <Field label={`How many (${item.unit})`} required hint={`${onHand(d, item.id, storeId)} in the store`}>
        <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
      </Field>
      <Field label="Used for" required><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Practical class 8 Dec, HPO Feb group" /></Field>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Returned / damaged / lost
// ---------------------------------------------------------------------
export function CloseLoanDialog({ loan, item, outcome, onClose }: { loan: InvLoan; item: InvItem | undefined; outcome: "returned" | "damaged" | "lost"; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const { busy, error, run } = useBusy();
  const [note, setNote] = useState("");
  const [charge, setCharge] = useState(Boolean(loan.student_id) && outcome !== "returned");
  const titles = { returned: "Mark as returned", damaged: "Report damaged", lost: "Report lost" };
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await invCall("inv_close_loan", { _loan: loan.id, _outcome: outcome, _note: note, _charge: charge });
      refresh(); onClose();
    });
  }
  return (
    <Modal title={`${titles[outcome]} – ${item?.name ?? "item"}`} onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant={outcome === "returned" ? "gold" : "danger"} loading={busy}>{titles[outcome]}</Button></>}>
      {outcome === "returned"
        ? <p className="text-sm text-slate-600">It goes back into the store{loan.quantity > 1 ? ` (${loan.quantity} ${item?.unit ?? ""})` : ""}.</p>
        : <p className="text-sm text-slate-600">{outcome === "damaged" ? "Damaged equipment is set aside for repair; it does not go back into the store." : "The item is marked lost."}</p>}
      <Field label={outcome === "returned" ? "Note" : "What happened"} required={outcome !== "returned"}>
        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {loan.student_id && outcome !== "returned" && (
        <label className="flex items-start gap-2 rounded-lg border border-gold-300 bg-gold-50 p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={charge} onChange={(e) => setCharge(e.target.checked)} />
          <span><strong>Charge the learner</strong> for a replacement. Management approves the amount; it is then added to the learner's next invoice.</span>
        </label>
      )}
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Management: stock in, move, count, write off, set up items
// ---------------------------------------------------------------------
export function ReceiveDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const { busy, error, run } = useBusy();
  const [storeId, setStoreId] = useState(d.stores.find((s) => s.is_open)?.id ?? d.stores[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const [assets, setAssets] = useState("");
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const numbers = assets.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await invCall("inv_receive", {
        _item: item.id, _store: storeId, _quantity: item.track_each ? null : Number(qty),
        _unit_cost: cost ? Number(cost) : null, _note: note, _asset_numbers: item.track_each ? numbers : null,
      });
      refresh(); onClose();
    });
  }
  return (
    <Modal title={`Stock in – ${item.name}`} onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Add to stock</Button></>}>
      <Field label="Into store" required>
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name}{s.is_open ? "" : " (not open yet)"}</option>)}</Select>
      </Field>
      {item.track_each ? (
        <Field label="Asset numbers" required hint={`One per line, e.g. BP-001. ${numbers.length} typed.`}>
          <Textarea rows={4} value={assets} onChange={(e) => setAssets(e.target.value)} placeholder={"BP-001\nBP-002"} />
        </Field>
      ) : (
        <Field label={`How many came in (${item.unit})`} required><Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
      )}
      <Field label="Cost price each (R)" hint="Optional – used for stock value."><Input type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
      <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. supplier, invoice number" /></Field>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

export function TransferDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const { busy, error, run } = useBusy();
  const [from, setFrom] = useState(d.stores[0]?.id ?? "");
  const [to, setTo] = useState(d.stores[1]?.id ?? "");
  const [qty, setQty] = useState("1");
  const [assetId, setAssetId] = useState("");
  const [note, setNote] = useState("");
  const assets = d.assets.filter((a) => a.item_id === item.id && a.status === "in_store" && a.store_id === from);
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await invCall("inv_transfer", { _item: item.id, _from: from, _to: to, _quantity: item.track_each ? null : Number(qty), _asset: item.track_each ? assetId : null, _note: note });
      refresh(); onClose();
    });
  }
  return (
    <Modal title={`Move between stores – ${item.name}`} onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Move</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From"><Select value={from} onChange={(e) => setFrom(e.target.value)}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name} ({onHand(d, item.id, s.id)})</option>)}</Select></Field>
        <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      </div>
      {item.track_each ? (
        <Field label="Which one" required><Select value={assetId} onChange={(e) => setAssetId(e.target.value)}><option value="">Choose…</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.asset_number}</option>)}</Select></Field>
      ) : (
        <Field label={`How many (${item.unit})`} required><Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
      )}
      <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

export function CountDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const [storeId, setStoreId] = useState(d.stores[0]?.id ?? "");
  const [counted, setCounted] = useState("");
  return (
    <ApprovalDialog open title={`Stock-take – ${item.name}`} code="required" confirmLabel="Save count" onClose={onClose}
      description={<>The system says <strong>{onHand(d, item.id, storeId)} {item.unit}</strong> in this store. Type what you counted on the shelf; the difference is recorded.</>}
      reasonLabel="Note (optional)"
      onSubmit={async ({ reason, code }) => {
        if (counted === "") return "Type the number counted.";
        const status = await invCall("inv_count", { _item: item.id, _store: storeId, _counted: Number(counted), _note: reason, _key: code });
        const problem = approvalProblem(status);
        if (!problem) refresh();
        return problem;
      }}>
      <Field label="Store"><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      <Field label={`Counted (${item.unit})`} required><Input type="number" min={0} value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
    </ApprovalDialog>
  );
}

export function WriteOffDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const [storeId, setStoreId] = useState(d.stores[0]?.id ?? "");
  const [qty, setQty] = useState("1");
  const [assetId, setAssetId] = useState("");
  const assets = d.assets.filter((a) => a.item_id === item.id && ["in_store", "repair", "lost"].includes(a.status));
  return (
    <ApprovalDialog open title={`Write off – ${item.name}`} code="required" confirmLabel="Write off" danger onClose={onClose}
      description="Use this for stock that is broken beyond repair, expired or missing. It is taken off the stock count."
      reasonLabel="Reason" reasonRequired
      onSubmit={async ({ reason, code }) => {
        if (item.track_each && !assetId) return "Choose which one.";
        const status = await invCall("inv_write_off", { _item: item.id, _store: storeId, _quantity: item.track_each ? null : Number(qty), _asset: item.track_each ? assetId : null, _reason: reason, _key: code });
        const problem = approvalProblem(status);
        if (!problem) refresh();
        return problem;
      }}>
      {item.track_each ? (
        <Field label="Which one" required><Select value={assetId} onChange={(e) => setAssetId(e.target.value)}><option value="">Choose…</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.asset_number} ({a.status.replace("_", " ")})</option>)}</Select></Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Store"><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{d.stores.map((s) => <option key={s.id} value={s.id}>{s.name} ({onHand(d, item.id, s.id)})</option>)}</Select></Field>
          <Field label={`How many (${item.unit})`} required><Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        </div>
      )}
    </ApprovalDialog>
  );
}

export function ChargeDecisionDialog({ charge, decision, onClose }: { charge: InvCharge; decision: "approve" | "reject"; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const [amount, setAmount] = useState(String(charge.amount));
  return (
    <ApprovalDialog open title={decision === "approve" ? "Approve the charge" : "Reject the charge"} code="required"
      confirmLabel={decision === "approve" ? "Approve" : "Reject"} danger={decision === "reject"} onClose={onClose}
      description={<>{charge.description}{charge.students ? <> – <strong>{fullName(charge.students)}</strong> ({charge.students.student_number})</> : null}</>}
      reasonLabel={decision === "approve" ? "Note (optional)" : "Why is it rejected?"} reasonRequired={decision === "reject"}
      onSubmit={async ({ reason, code }) => {
        const status = await invCall("inv_decide_charge", { _charge: charge.id, _decision: decision, _amount: decision === "approve" ? Number(amount) : null, _note: reason, _key: code });
        const problem = approvalProblem(status);
        if (!problem) refresh();
        return problem;
      }}>
      {decision === "approve" && (
        <Field label="Amount to charge (R)" hint={`Replacement price: ${formatRand(charge.amount)}. You can lower it, or set 0 for no charge.`}>
          <Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      )}
    </ApprovalDialog>
  );
}

const UNITS = ["each", "box", "pack", "pair", "set", "bottle", "roll", "ream"];

export function ItemDialog({ item, onClose }: { item: InvItem | null; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const { busy, error, setError, run } = useBusy();
  const [f, setF] = useState<Partial<InvItem>>(item ?? { category: "learning_material", unit: "each", returnable: true, track_each: false, replacement_price: 0, reorder_level: 0, active: true });
  const set = (patch: Partial<InvItem>) => setF((x) => ({ ...x, ...patch }));
  const quals = useQuery({ queryKey: ["inventory", "quals"], queryFn: async () => (await supabase.from("qualifications").select("id, title").order("title")).data as { id: string; title: string }[] ?? [] });
  const uniforms = useQuery({ queryKey: ["inventory", "uniform-items"], queryFn: async () => (await supabase.from("uniform_items").select("id, name, sizes").order("name")).data as { id: string; name: string; sizes: string[] }[] ?? [] });
  const uni = useMemo(() => uniforms.data?.find((u) => u.id === f.uniform_item_id), [uniforms.data, f.uniform_item_id]);

  function changeCategory(c: InvCategory) {
    set({ category: c, returnable: c === "equipment" || c === "learning_material", track_each: c === "equipment" ? f.track_each : false, uniform_item_id: c === "uniform" ? f.uniform_item_id : null });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name?.trim()) return setError("Give the item a name.");
    void run(async () => {
      const row = {
        name: f.name!.trim(), category: f.category, unit: f.unit || "each", track_each: Boolean(f.track_each), returnable: Boolean(f.returnable),
        replacement_price: Number(f.replacement_price || 0), reorder_level: Number(f.reorder_level || 0), qualification_id: f.qualification_id || null,
        uniform_item_id: f.category === "uniform" ? f.uniform_item_id || null : null, uniform_size: f.category === "uniform" ? f.uniform_size || null : null,
        notes: f.notes?.trim() || null, active: f.active !== false,
      };
      const { error } = item ? await supabase.from("inventory_items").update(row as never).eq("id", item.id) : await supabase.from("inventory_items").insert(row as never);
      if (error) throw error;
      refresh(); onClose();
    });
  }
  return (
    <Modal title={item ? `Edit – ${item.name}` : "New stock item"} onClose={onClose} onSubmit={submit} wide
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2"><Input value={f.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. HPO learner guide, BP machine, Gloves (box of 100)" /></Field>
        <Field label="Type" required>
          <Select value={f.category} onChange={(e) => changeCategory(e.target.value as InvCategory)}>
            {(Object.keys(INV_CATEGORY_LABELS) as InvCategory[]).map((c) => <option key={c} value={c}>{INV_CATEGORY_LABELS[c]}</option>)}
          </Select>
        </Field>
        <Field label="Counted in">
          <Select value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select>
        </Field>
        <Field label="Replacement price (R)" hint="Charged to a learner who loses or damages it (Management approves)."><Input type="number" min={0} step="0.01" value={f.replacement_price ?? 0} onChange={(e) => set({ replacement_price: Number(e.target.value) })} /></Field>
        <Field label="Warn me when stock is at or below" hint="0 = no warning"><Input type="number" min={0} value={f.reorder_level ?? 0} onChange={(e) => set({ reorder_level: Number(e.target.value) })} /></Field>
        {f.category !== "uniform" && (
          <Field label="For course" hint="Optional" className="sm:col-span-2">
            <Select value={f.qualification_id ?? ""} onChange={(e) => set({ qualification_id: e.target.value || null })}>
              <option value="">All courses</option>{quals.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
            </Select>
          </Field>
        )}
        {f.category === "uniform" && (
          <>
            <Field label="Uniform item" hint="When an order for it is collected, it comes off this stock.">
              <Select value={f.uniform_item_id ?? ""} onChange={(e) => set({ uniform_item_id: e.target.value || null, uniform_size: null })}>
                <option value="">Choose…</option>{uniforms.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
            <Field label="Size">
              <Select value={f.uniform_size ?? ""} onChange={(e) => set({ uniform_size: e.target.value || null })}>
                <option value="">All sizes</option>{uni?.sizes?.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
          </>
        )}
      </div>
      <div className="space-y-2 text-sm">
        {f.category === "equipment" && (
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={Boolean(f.track_each)} disabled={Boolean(item)} onChange={(e) => set({ track_each: e.target.checked })} />
            <span><strong>Track each one with an asset number</strong> (e.g. BP-001){item ? " – cannot be changed after the item is created" : ""}.</span></label>
        )}
        {f.category !== "consumable" && (
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={Boolean(f.returnable)} onChange={(e) => set({ returnable: e.target.checked })} />
            <span><strong>Must be returned</strong> – untick for things learners keep (e.g. their own workbook).</span></label>
        )}
        {item && (
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.active !== false} onChange={(e) => set({ active: e.target.checked })} />
            <span><strong>In use</strong> – untick to hide it from the hand-out list.</span></label>
        )}
      </div>
      <Field label="Notes"><Textarea rows={2} value={f.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} /></Field>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}
