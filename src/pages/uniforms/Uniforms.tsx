import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Shirt } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { UniformOrderActions, UniformOrderForm, UniformOrderLine, useUniformItems, useUniformOrders } from "@/components/UniformsPanel";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { Student, UniformItem, UniformStatus } from "@/lib/types";
import { cn, formatRand, friendlyError, fullName } from "@/lib/utils";

type Tab = "orders" | "sizes" | "items";
type Learner = Pick<Student, "id" | "first_names" | "surname" | "student_number">;

function useLearners() {
  return useQuery({
    queryKey: ["uniforms", "learners"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number")
        .in("status", ["active", "pending"]).order("surname").limit(2000);
      if (error) throw error;
      return data as Learner[];
    },
  });
}

export default function Uniforms() {
  const isManagement = useAuth().hasRole("super_admin");
  const [tab, setTab] = useState<Tab>("orders");
  return (
    <div>
      <PageHeader title="Uniforms" description="Learner uniform orders, sizes and collection. The price of each order is added to what the learner owes." />
      <div className="mb-5 flex flex-wrap gap-2">
        {([["orders", "Orders"], ["sizes", "Sizes to order"], ["items", isManagement ? "Items & prices" : "Price list"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("rounded-full px-4 py-1.5 text-sm font-medium", tab === k ? "bg-brand-800 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-brand-50")}>{l}</button>
        ))}
      </div>
      {tab === "orders" && <OrdersTab />}
      {tab === "sizes" && <SizesTab />}
      {tab === "items" && <ItemsTab editable={isManagement} />}
    </div>
  );
}

function OrdersTab() {
  const orders = useUniformOrders();
  const learners = useLearners();
  const [status, setStatus] = useState<UniformStatus | "open" | "all">("open");
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickSearch, setPickSearch] = useState("");
  const [picked, setPicked] = useState<Learner | null>(null);
  const byId = useMemo(() => new Map((learners.data ?? []).map((l) => [l.id, l])), [learners.data]);

  const t = search.trim().toLowerCase();
  const rows = (orders.data ?? [])
    .filter((o) => status === "all" || (status === "open" ? o.status === "ordered" || o.status === "ready" : o.status === status))
    .filter((o) => {
      if (!t) return true;
      const l = byId.get(o.student_id);
      return [l?.first_names, l?.surname, l?.student_number, o.item_name].some((v) => v?.toLowerCase().includes(t));
    });

  const p = pickSearch.trim().toLowerCase();
  const matches = p.length < 2 ? [] : (learners.data ?? [])
    .filter((l) => [l.first_names, l.surname, l.student_number, `${l.first_names} ${l.surname}`].some((v) => v?.toLowerCase().includes(p))).slice(0, 8);

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="New order" description="Find the learner, then choose the item, size and quantity."
          action={!picking && <Button size="sm" variant="gold" onClick={() => { setPicking(true); setPicked(null); setPickSearch(""); }}><Plus className="h-4 w-4" /> Order uniform</Button>} />
        {picking && (
          <div className="space-y-3 p-5">
            {!picked ? (
              <>
                <Input autoFocus value={pickSearch} onChange={(e) => setPickSearch(e.target.value)} placeholder="Type the learner's name or student number" />
                {matches.length > 0 && (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {matches.map((l) => (
                      <li key={l.id}><button className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => setPicked(l)}>
                        {fullName(l)} <span className="text-slate-500">· {l.student_number}</span></button></li>
                    ))}
                  </ul>
                )}
                <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>Close</Button>
              </>
            ) : (
              <>
                <p className="text-sm">Ordering for <strong>{fullName(picked)}</strong> ({picked.student_number}) <button className="ml-2 text-brand-700 underline" onClick={() => setPicked(null)}>change</button></p>
                <UniformOrderForm studentId={picked.id} onDone={() => { setPicking(false); setPicked(null); }} />
              </>
            )}
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Select className="w-52" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="open">Not yet collected</option>
          <option value="ordered">Ordered</option>
          <option value="ready">Ready to collect</option>
          <option value="collected">Collected</option>
          <option value="cancelled">Cancelled</option>
          <option value="all">All orders</option>
        </Select>
        <Input className="w-72" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search learner or item" />
      </div>

      <Card>
        {orders.isLoading || learners.isLoading ? <Spinner /> : orders.error ? <div className="p-5"><Alert>{friendlyError(orders.error)}</Alert></div> : !rows.length ? (
          <EmptyState icon={<Shirt className="h-6 w-6" />} title="No orders here" description="Orders you add show here until they are collected." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((o) => {
              const l = byId.get(o.student_id);
              return (
                <li key={o.id} className="px-5 py-3">
                  <div className="mb-1 text-sm">
                    {l ? <Link to={`/students/${l.id}`} className="font-medium text-brand-700 hover:underline">{fullName(l)}</Link> : <span className="text-slate-500">Learner</span>}
                    {l && <span className="text-slate-500"> · {l.student_number}</span>}
                  </div>
                  <UniformOrderLine order={o} />
                  <UniformOrderActions order={o} />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function SizesTab() {
  const orders = useUniformOrders();
  const [which, setWhich] = useState<"ordered" | "open">("ordered");
  const groups = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const o of orders.data ?? []) {
      if (which === "ordered" ? o.status !== "ordered" : !(o.status === "ordered" || o.status === "ready")) continue;
      const sizes = m.get(o.item_name) ?? new Map<string, number>();
      sizes.set(o.size ?? "One size", (sizes.get(o.size ?? "One size") ?? 0) + o.quantity);
      m.set(o.item_name, sizes);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [orders.data, which]);

  return (
    <div className="space-y-4">
      <Select className="w-72" value={which} onChange={(e) => setWhich(e.target.value as typeof which)}>
        <option value="ordered">Still to get from supplier (Ordered)</option>
        <option value="open">Not yet collected (Ordered + Ready)</option>
      </Select>
      {orders.isLoading ? <Spinner /> : !groups.length ? (
        <Card><EmptyState icon={<Shirt className="h-6 w-6" />} title="Nothing to order" description="There are no open uniform orders." /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map(([name, sizes]) => (
            <Card key={name} className="p-4">
              <div className="mb-2 font-semibold text-brand-900">{name}</div>
              <table className="w-full text-sm">
                <tbody>
                  {[...sizes.entries()].map(([s, n]) => (
                    <tr key={s} className="border-t border-slate-100"><td className="py-1 text-slate-600">{s}</td><td className="py-1 text-right font-semibold">{n}</td></tr>
                  ))}
                  <tr className="border-t border-slate-200"><td className="py-1 font-medium">Total</td><td className="py-1 text-right font-bold">{[...sizes.values()].reduce((a, b) => a + b, 0)}</td></tr>
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ItemsTab({ editable }: { editable: boolean }) {
  const items = useUniformItems();
  const [editing, setEditing] = useState<UniformItem | "new" | null>(null);
  return (
    <Card>
      <CardHeader title={editable ? "Items & prices" : "Price list"}
        description={editable ? "Only Management can add items and change prices. A price change applies to new orders only." : "Set by Management. Ask Management if something needs to change."}
        action={editable && editing === null && <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add item</Button>} />
      {editing === "new" && <div className="p-5"><ItemForm item={null} onDone={() => setEditing(null)} /></div>}
      {items.isLoading ? <Spinner /> : !items.data?.length ? (
        editing === null && <EmptyState icon={<Shirt className="h-6 w-6" />} title="No uniform items yet" description={editable ? "Add items such as scrubs, a name badge or shoes, with their sizes and prices." : "Management has not added any uniform items yet."} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.data.map((i) => editing !== "new" && editing?.id === i.id ? (
            <li key={i.id} className="p-5"><ItemForm item={i} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={i.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-800">{i.name}</span>
                  <span className="text-sm text-slate-600">{formatRand(i.price)}</span>
                  {!i.active && <Badge tone="slate">Not available</Badge>}
                </div>
                <div className="text-xs text-slate-500">{i.sizes.length ? `Sizes: ${i.sizes.join(", ")}` : "One size"}{i.description && ` · ${i.description}`}</div>
              </div>
              {editable && editing === null && <Button size="sm" variant="outline" onClick={() => setEditing(i)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ItemForm({ item, onDone }: { item: UniformItem | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(item ? String(item.price) : "");
  const [sizes, setSizes] = useState(item?.sizes.join(", ") ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [active, setActive] = useState(item?.active ?? true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Give the item a name.");
    const amount = Number(price);
    if (!(amount >= 0) || price.trim() === "") return setError("Enter a price.");
    const payload = {
      name: name.trim(), price: amount, description: description.trim() || null, active,
      sizes: [...new Set(sizes.split(",").map((s) => s.trim()).filter(Boolean))],
    };
    setSaving(true);
    const { error } = item ? await supabase.from("uniform_items").update(payload).eq("id", item.id) : await supabase.from("uniform_items").insert(payload);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["uniforms"] });
    onDone();
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Item" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Scrubs (top and pants)" /></Field>
        <Field label="Price (R)" required><Input type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Sizes" hint="Separate with commas, e.g. XS, S, M, L, XL. Leave empty for one size."><Input value={sizes} onChange={(e) => setSizes(e.target.value)} /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Available to order</label>
      <div className="flex gap-2">
        <Button type="submit" loading={saving}>Save</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
