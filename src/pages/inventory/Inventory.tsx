import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Boxes, ChevronDown, PackagePlus, Plus, Search, Store } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Spinner } from "@/components/ui";
import {
  ChargeDecisionDialog, CloseLoanDialog, CountDialog, IssueDialog, ItemDialog, Modal, ReceiveDialog, TransferDialog, UseDialog,
  WriteOffDialog, useRefreshInventory,
} from "@/components/inventory/InventoryDialogs";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import {
  ASSET_STATUS, INV_CATEGORY_LABELS, LOAN_STATUS, MOVE_LABELS, invCall, onHand, useCharges, useInventory, useLoans,
  type InvCategory, type InvCharge, type InvItem, type InvLoan, type InvMovement, type InvStore, type InventoryData,
} from "@/lib/inventory";
import { cn, formatDate, formatRand, friendlyError, fullName } from "@/lib/utils";

type Mode = "management" | "desk";
type Tab = "stock" | "out" | "charges" | "history" | "stores";

const today = () => new Date().toISOString().slice(0, 10);

/** Management: the full Inventory page. */
export default function Inventory() {
  return <InventoryScreen mode="management" />;
}

/** Administrators: hand out, take back and record use – no prices or settings. */
export function StockDesk() {
  return <InventoryScreen mode="desk" />;
}

function InventoryScreen({ mode }: { mode: Mode }) {
  const mgmt = mode === "management";
  const inv = useInventory();
  const loans = useLoans({ open: true });
  const charges = useCharges();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "stock";
  const setTab = (t: Tab) => setParams(t === "stock" ? {} : { tab: t }, { replace: true });
  const [issuing, setIssuing] = useState(false);
  const [editing, setEditing] = useState<InvItem | "new" | null>(null);

  const pending = (charges.data ?? []).filter((c) => c.status === "pending").length;
  const overdue = (loans.data ?? []).filter((l) => l.due_back && l.due_back < today()).length;
  const tabs: { key: Tab; label: string }[] = [
    { key: "stock", label: "Stock" },
    { key: "out", label: `Handed out${loans.data?.length ? ` (${loans.data.length})` : ""}` },
    ...(mgmt ? [{ key: "charges" as Tab, label: `Charges${pending ? ` (${pending})` : ""}` }] : []),
    { key: "history", label: "History" },
    ...(mgmt ? [{ key: "stores" as Tab, label: "Stores" }] : []),
  ];

  if (inv.data === null) {
    return (
      <div>
        <PageHeader title={mgmt ? "Inventory" : "Stock desk"} />
        <Alert tone="gold">Run database update 052 in Supabase to switch on Inventory (see the README).</Alert>
      </div>
    );
  }
  const d = inv.data;

  return (
    <div>
      <PageHeader
        title={mgmt ? "Inventory" : "Stock desk"}
        description={mgmt ? "Learning materials, equipment, consumables and uniform stock in your stores." : "Hand out items, take them back and record consumables used."}
        actions={d && (
          <>
            <Button variant="gold" onClick={() => setIssuing(true)}><PackagePlus className="h-4 w-4" /> Hand out an item</Button>
            {mgmt && <Button variant="outline" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New item</Button>}
          </>
        )}
      />
      {inv.error && <div className="mb-4"><Alert>{friendlyError(inv.error)}</Alert></div>}
      {mgmt && d && <Summary d={d} overdue={overdue} pending={pending} onTab={setTab} />}
      <Card>
        <div className="flex flex-wrap gap-1 border-b border-slate-100 p-3">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>{t.label}</button>
          ))}
        </div>
        {inv.isLoading || !d ? <Spinner /> : tab === "stock" ? <StockTab d={d} mode={mode} onEdit={setEditing} />
          : tab === "out" ? <OutTab d={d} loans={loans.data ?? []} loading={loans.isLoading} />
          : tab === "charges" ? <ChargesTab charges={charges.data ?? []} loading={charges.isLoading} />
          : tab === "history" ? <HistoryTab d={d} mode={mode} />
          : <StoresTab d={d} />}
      </Card>
      {issuing && d && <IssueDialog d={d} onClose={() => setIssuing(false)} />}
      {editing && <ItemDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Summary({ d, overdue, pending, onTab }: { d: InventoryData; overdue: number; pending: number; onTab: (t: Tab) => void }) {
  const active = d.items.filter((i) => i.active);
  const low = active.filter((i) => i.reorder_level > 0 && onHand(d, i.id) <= i.reorder_level).length;
  const value = active.reduce((t, i) => t + onHand(d, i.id) * Number(i.replacement_price || 0), 0);
  const tile = "rounded-xl border p-4 text-left shadow-sm";
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className={cn(tile, "border-slate-200 bg-white")}><div className="text-xs font-semibold uppercase text-slate-500">Stock value</div><div className="mt-1 text-xl font-bold text-brand-900">{formatRand(value)}</div><div className="text-xs text-slate-500">at replacement prices</div></div>
      <button onClick={() => onTab("stock")} className={cn(tile, low ? "border-red-200 bg-red-50" : "border-slate-200 bg-white")}><div className="text-xs font-semibold uppercase text-slate-500">Low stock</div><div className={cn("mt-1 text-xl font-bold", low ? "text-red-700" : "text-brand-900")}>{low}</div><div className="text-xs text-slate-500">items to re-order</div></button>
      <button onClick={() => onTab("out")} className={cn(tile, overdue ? "border-gold-300 bg-gold-50" : "border-slate-200 bg-white")}><div className="text-xs font-semibold uppercase text-slate-500">Overdue returns</div><div className="mt-1 text-xl font-bold text-brand-900">{overdue}</div><div className="text-xs text-slate-500">past the return date</div></button>
      <button onClick={() => onTab("charges")} className={cn(tile, pending ? "border-gold-300 bg-gold-50" : "border-slate-200 bg-white")}><div className="text-xs font-semibold uppercase text-slate-500">Charges to approve</div><div className="mt-1 text-xl font-bold text-brand-900">{pending}</div><div className="text-xs text-slate-500">lost or damaged items</div></button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------
type ItemAction = "issue" | "use" | "receive" | "transfer" | "count" | "writeoff" | "assets";

function StockTab({ d, mode, onEdit }: { d: InventoryData; mode: Mode; onEdit: (i: InvItem) => void }) {
  const mgmt = mode === "management";
  const [cat, setCat] = useState<InvCategory | "all">("all");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [act, setAct] = useState<{ item: InvItem; action: ItemAction } | null>(null);
  const outCount = useLoans({ open: true }).data ?? [];
  const stores = d.stores;
  const items = d.items
    .filter((i) => (showHidden || i.active) && (cat === "all" || i.category === cat))
    .filter((i) => !search.trim() || i.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
        <div className="flex flex-wrap gap-1">
          {(["all", ...Object.keys(INV_CATEGORY_LABELS)] as (InvCategory | "all")[]).map((c) => (
            <button key={c} onClick={() => setCat(c)} className={cn("rounded-full px-3 py-1 text-xs font-semibold", cat === c ? "bg-gold-400 text-brand-950" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>
              {c === "all" ? "All" : INV_CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {mgmt && <label className="flex items-center gap-1.5 text-xs text-slate-500"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show items not in use</label>}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
      </div>
      {!items.length ? (
        <EmptyState icon={<Boxes className="h-8 w-8" />} title={d.items.length ? "No items match" : "No stock items yet"}
          description={mgmt ? "Click “New item” to add your first learning material, piece of equipment, consumable or uniform stock." : "Management adds the stock items."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr>
                <th className="px-4 py-3">Item</th>
                {stores.map((s) => <th key={s.id} className="px-3 py-3 text-right">{s.name}{!s.is_open && <div className="text-[10px] font-normal normal-case text-slate-500">opens soon</div>}</th>)}
                <th className="px-3 py-3 text-right">Handed out</th>
                {mgmt && <th className="hidden px-3 py-3 text-right lg:table-cell">Value</th>}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((i) => {
                const total = onHand(d, i.id);
                const low = i.reorder_level > 0 && total <= i.reorder_level;
                const out = outCount.filter((l) => l.item_id === i.id).reduce((t, l) => t + l.quantity, 0);
                return (
                  <tr key={i.id} className={cn("hover:bg-brand-50/40", !i.active && "opacity-50")}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800">{i.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <Badge tone={i.category === "equipment" ? "green" : i.category === "consumable" ? "slate" : "gold"}>{INV_CATEGORY_LABELS[i.category]}</Badge>
                        <span>per {i.unit}</span>
                        {i.track_each && <span>· asset numbers</span>}
                        {low && <span className="flex items-center gap-1 font-semibold text-red-700"><AlertTriangle className="h-3.5 w-3.5" /> Low stock</span>}
                      </div>
                    </td>
                    {stores.map((s) => {
                      const q = onHand(d, i.id, s.id);
                      return <td key={s.id} className={cn("px-3 py-3 text-right font-mono", q < 0 ? "font-bold text-red-700" : q === 0 ? "text-slate-400" : "font-semibold text-slate-800")}>{q}</td>;
                    })}
                    <td className="px-3 py-3 text-right font-mono text-slate-600">{out || "–"}</td>
                    {mgmt && <td className="hidden whitespace-nowrap px-3 py-3 text-right text-slate-600 lg:table-cell">{formatRand(total * Number(i.replacement_price || 0))}</td>}
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5 whitespace-nowrap">
                        {i.active && (i.category === "consumable"
                          ? <Button size="sm" variant="outline" onClick={() => setAct({ item: i, action: "use" })}>Record use</Button>
                          : <Button size="sm" variant="outline" onClick={() => setAct({ item: i, action: "issue" })}>Hand out</Button>)}
                        {i.track_each && <Button size="sm" variant="ghost" onClick={() => setAct({ item: i, action: "assets" })}>Each one</Button>}
                        {mgmt && <MoreMenu onPick={(a) => a === "edit" ? onEdit(i) : setAct({ item: i, action: a })} item={i} />}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {act?.action === "issue" && <IssueDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "use" && <UseDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "receive" && <ReceiveDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "transfer" && <TransferDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "count" && <CountDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "writeoff" && <WriteOffDialog d={d} item={act.item} onClose={() => setAct(null)} />}
      {act?.action === "assets" && <AssetsDialog d={d} item={act.item} onClose={() => setAct(null)} />}
    </div>
  );
}

function MoreMenu({ item, onPick }: { item: InvItem; onPick: (a: ItemAction | "edit") => void }) {
  const [open, setOpen] = useState(false);
  const opts: [ItemAction | "edit", string][] = [
    ["receive", "Stock in (bought / received)"], ["transfer", "Move to another store"],
    ...(item.track_each ? [] : [["count", "Stock-take (count)"] as [ItemAction, string]]),
    ["writeoff", "Write off"], ["edit", "Edit item"],
  ];
  return (
    <div className="relative">
      <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)} onBlur={() => setTimeout(() => setOpen(false), 150)}>More <ChevronDown className="h-3.5 w-3.5" /></Button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {opts.map(([k, label]) => (
            <button key={k} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); onPick(k); }}
              className={cn("block w-full px-3 py-2 text-left text-sm hover:bg-brand-50", k === "writeoff" && "text-red-700")}>{label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function AssetsDialog({ d, item, onClose }: { d: InventoryData; item: InvItem; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const [error, setError] = useState("");
  const assets = d.assets.filter((a) => a.item_id === item.id);
  const store = (id: string | null) => d.stores.find((s) => s.id === id)?.name ?? "";
  async function back(id: string) {
    setError("");
    const storeId = d.stores.find((s) => s.is_open)?.id;
    try { await invCall("inv_asset_repaired", { _asset: id, _store: storeId, _note: null }); refresh(); } catch (e) { setError(friendlyError(e)); }
  }
  return (
    <Modal title={`${item.name} – each one`} onClose={onClose} onSubmit={(e) => { e.preventDefault(); onClose(); }} wide
      footer={<Button type="submit" variant="outline">Close</Button>}>
      {!assets.length ? <p className="text-sm text-slate-500">No asset numbers yet. Management adds them with “Stock in”.</p> : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Asset no.</th><th className="py-2">Where</th><th className="py-2">Status</th><th /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {assets.map((a) => (
              <tr key={a.id}>
                <td className="py-2 font-mono font-semibold">{a.asset_number}</td>
                <td className="py-2 text-slate-600">{store(a.store_id)}</td>
                <td className="py-2"><Badge tone={ASSET_STATUS[a.status].tone}>{ASSET_STATUS[a.status].label}</Badge></td>
                <td className="py-2 text-right">{(a.status === "repair" || a.status === "lost") && <Button type="button" size="sm" variant="outline" onClick={() => back(a.id)}>{a.status === "repair" ? "Back from repair" : "Found"}</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Handed out
// ---------------------------------------------------------------------
export function LoanRows({ d, loans, showWho = true }: { d: InventoryData; loans: InvLoan[]; showWho?: boolean }) {
  const who = useStaffNames();
  const [closing, setClosing] = useState<{ loan: InvLoan; outcome: "returned" | "damaged" | "lost" } | null>(null);
  const item = (id: string) => d.items.find((i) => i.id === id);
  const asset = (id: string | null) => d.assets.find((a) => a.id === id)?.asset_number;
  return (
    <>
      <ul className="divide-y divide-slate-100">
        {loans.map((l) => {
          const it = item(l.item_id);
          const late = l.status === "out" && l.due_back && l.due_back < today();
          const open = l.status === "out" || l.status === "kept";
          return (
            <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-800">
                  {it?.name ?? "Item"}{l.quantity > 1 ? ` × ${l.quantity}` : ""}{asset(l.asset_id) && <span className="ml-1 font-mono text-xs text-slate-500">{asset(l.asset_id)}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  {showWho && (l.students ? <Link to={`/students/${l.students.id}`} className="font-medium text-brand-700 hover:underline">{fullName(l.students)} ({l.students.student_number})</Link> : <span className="font-medium">{who(l.staff_id)} (staff)</span>)}
                  {showWho && " · "}given {formatDate(l.issued_at)} by {who(l.issued_by)}
                  {l.due_back && l.status === "out" && <span className={cn(late && "font-semibold text-red-700")}> · back by {formatDate(l.due_back)}{late ? " (overdue)" : ""}</span>}
                  {l.closed_at && <> · {LOAN_STATUS[l.status].label.toLowerCase()} {formatDate(l.closed_at)}{l.close_note ? ` – ${l.close_note}` : ""}</>}
                </div>
              </div>
              <Badge tone={late ? "red" : LOAN_STATUS[l.status].tone}>{late ? "Overdue" : LOAN_STATUS[l.status].label}</Badge>
              {open && (
                <div className="flex gap-1.5">
                  {l.status === "out" && <Button size="sm" variant="outline" onClick={() => setClosing({ loan: l, outcome: "returned" })}>Returned</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setClosing({ loan: l, outcome: "damaged" })}>Damaged</Button>
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setClosing({ loan: l, outcome: "lost" })}>Lost</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {closing && <CloseLoanDialog loan={closing.loan} item={item(closing.loan.item_id)} outcome={closing.outcome} onClose={() => setClosing(null)} />}
    </>
  );
}

function OutTab({ d, loans, loading }: { d: InventoryData; loans: InvLoan[]; loading: boolean }) {
  const [search, setSearch] = useState("");
  const [lateOnly, setLateOnly] = useState(false);
  const list = loans
    .filter((l) => !lateOnly || (l.due_back && l.due_back < today()))
    .filter((l) => {
      const t = search.trim().toLowerCase();
      if (!t) return true;
      const it = d.items.find((i) => i.id === l.item_id)?.name ?? "";
      return `${it} ${l.students ? `${fullName(l.students)} ${l.students.student_number}` : ""}`.toLowerCase().includes(t);
    })
    .sort((a, b) => (a.due_back ?? "9999").localeCompare(b.due_back ?? "9999"));
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={lateOnly} onChange={(e) => setLateOnly(e.target.checked)} /> Only overdue</label>
        <Input className="w-full sm:w-72" placeholder="Search item, learner or number…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {loading ? <Spinner /> : !list.length ? (
        <EmptyState icon={<Boxes className="h-8 w-8" />} title="Nothing to be returned" description="Items that must come back show here until they are returned." />
      ) : <LoanRows d={d} loans={list} />}
    </div>
  );
}

// ---------------------------------------------------------------------
// Charges (Management)
// ---------------------------------------------------------------------
function ChargesTab({ charges, loading }: { charges: InvCharge[]; loading: boolean }) {
  const who = useStaffNames();
  const [deciding, setDeciding] = useState<{ charge: InvCharge; decision: "approve" | "reject" } | null>(null);
  const pending = charges.filter((c) => c.status === "pending");
  const done = charges.filter((c) => c.status !== "pending").slice(0, 50);
  const row = (c: InvCharge) => (
    <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-800">{c.description} · {formatRand(c.amount)}</div>
        <div className="text-xs text-slate-500">
          {c.students && <Link to={`/students/${c.students.id}`} className="font-medium text-brand-700 hover:underline">{fullName(c.students)} ({c.students.student_number})</Link>}
          {" · "}sent by {who(c.requested_by)} {formatDate(c.requested_at)}
          {c.decided_at && <> · {c.status} by {who(c.decided_by)} {formatDate(c.decided_at)}{c.decision_note ? ` – ${c.decision_note}` : ""}</>}
        </div>
      </div>
      {c.status === "pending" ? (
        <div className="flex gap-1.5">
          <Button size="sm" variant="gold" onClick={() => setDeciding({ charge: c, decision: "approve" })}>Approve</Button>
          <Button size="sm" variant="outline" onClick={() => setDeciding({ charge: c, decision: "reject" })}>Reject</Button>
        </div>
      ) : <Badge tone={c.status === "approved" ? "green" : c.status === "rejected" ? "red" : "slate"}>{c.status === "approved" ? "Approved – on next invoice" : c.status === "rejected" ? "Rejected" : "Cancelled"}</Badge>}
    </li>
  );
  if (loading) return <Spinner />;
  return (
    <div>
      <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-brand-900">Waiting for you ({pending.length})</div>
      {pending.length ? <ul className="divide-y divide-slate-100">{pending.map(row)}</ul> : <p className="px-4 py-6 text-center text-sm text-slate-500">No charges waiting.</p>}
      {done.length > 0 && <>
        <div className="border-y border-slate-100 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-700">Decided</div>
        <ul className="divide-y divide-slate-100">{done.map(row)}</ul>
      </>}
      {deciding && <ChargeDecisionDialog charge={deciding.charge} decision={deciding.decision} onClose={() => setDeciding(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------
// History
// ---------------------------------------------------------------------
function HistoryTab({ d, mode }: { d: InventoryData; mode: Mode }) {
  const who = useStaffNames();
  const [kind, setKind] = useState("");
  const [itemId, setItemId] = useState("");
  const moves = useQuery({
    queryKey: ["inventory", "moves", kind, itemId],
    queryFn: async () => {
      let q = supabase.from("inventory_movements").select("*, students(id, first_names, surname, student_number)").order("done_at", { ascending: false }).limit(300);
      if (kind) q = q.eq("kind", kind);
      if (itemId) q = q.eq("item_id", itemId);
      const { data, error } = await q;
      if (error) throw error;
      return data as (InvMovement & { students: { id: string; first_names: string; surname: string; student_number: string } | null })[];
    },
  });
  const item = (id: string) => d.items.find((i) => i.id === id);
  const store = (id: string | null) => d.stores.find((s) => s.id === id)?.name;
  return (
    <div>
      <div className="flex flex-wrap gap-3 border-b border-slate-100 p-3">
        <select className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Everything</option>{Object.entries(MOVE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">All items</option>{d.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
      </div>
      {moves.isLoading ? <Spinner /> : moves.error ? <div className="p-4"><Alert>{friendlyError(moves.error)}</Alert></div> : !moves.data?.length ? (
        <p className="px-4 py-10 text-center text-sm text-slate-500">Nothing recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">When</th><th className="px-3 py-3">What</th><th className="px-3 py-3">Item</th><th className="px-3 py-3 text-right">Change</th><th className="hidden px-3 py-3 md:table-cell">Details</th><th className="px-3 py-3">By</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {moves.data.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{new Date(m.done_at).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  <td className="px-3 py-2.5"><Badge tone={m.change > 0 ? "green" : m.kind === "lost" || m.kind === "damaged" || m.kind === "write_off" ? "red" : "slate"}>{MOVE_LABELS[m.kind] ?? m.kind}</Badge></td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{item(m.item_id)?.name ?? "—"}</td>
                  <td className={cn("px-3 py-2.5 text-right font-mono", m.change > 0 ? "text-brand-700" : m.change < 0 ? "text-red-700" : "text-slate-400")}>{m.change > 0 ? `+${m.change}` : m.change || "–"}</td>
                  <td className="hidden px-3 py-2.5 text-xs text-slate-600 md:table-cell">
                    {[store(m.store_id), m.students ? `${fullName(m.students)} (${m.students.student_number})` : m.staff_id ? `${who(m.staff_id)} (staff)` : null,
                      mode === "management" && m.unit_cost != null ? `${formatRand(m.unit_cost)} each` : null, m.note].filter(Boolean).join(" · ")}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{who(m.done_by)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Stores (Management)
// ---------------------------------------------------------------------
function StoresTab({ d }: { d: InventoryData }) {
  const [editing, setEditing] = useState<InvStore | "new" | null>(null);
  return (
    <div>
      <ul className="divide-y divide-slate-100">
        {d.stores.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <Store className="h-5 w-5 text-brand-700" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-800">{s.name}</div>
              <div className="text-xs text-slate-500">{s.address || "No address yet"} · {d.items.filter((i) => onHand(d, i.id, s.id) > 0).length} items in stock</div>
            </div>
            <Badge tone={s.is_open ? "green" : "slate"}>{s.is_open ? "Open" : "Not open yet"}</Badge>
            <Button size="sm" variant="outline" onClick={() => setEditing(s)}>Edit</Button>
          </li>
        ))}
      </ul>
      <div className="border-t border-slate-100 p-3"><Button size="sm" variant="outline" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add a store</Button></div>
      {editing && <StoreDialog store={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function StoreDialog({ store, onClose }: { store: InvStore | null; onClose: () => void }) {
  const refresh = useRefreshInventory();
  const [name, setName] = useState(store?.name ?? "");
  const [address, setAddress] = useState(store?.address ?? "");
  const [open, setOpen] = useState(store?.is_open ?? false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the store a name.");
    setBusy(true);
    const row = { name: name.trim(), address: address.trim() || null, is_open: open };
    const { error } = store ? await supabase.from("inventory_stores").update(row as never).eq("id", store.id) : await supabase.from("inventory_stores").insert({ ...row, sort_order: 9 } as never);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    refresh(); onClose();
  }
  return (
    <Modal title={store ? `Edit – ${store.name}` : "New store"} onClose={onClose} onSubmit={submit}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant="gold" loading={busy}>Save</Button></>}>
      <Field label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main store, Second institution site" /></Field>
      <Field label="Address"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={open} onChange={(e) => setOpen(e.target.checked)} />
        <span><strong>Open</strong> – items can be handed out from this store. Leave unticked until it opens (you can already move stock into it).</span></label>
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}
