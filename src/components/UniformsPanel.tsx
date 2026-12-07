import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Shirt } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { UniformAccount, UniformItem, UniformOrder, UniformStatus } from "@/lib/types";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";

export const UNIFORM_STATUS: Record<UniformStatus, { label: string; tone: BadgeTone }> = {
  ordered: { label: "Ordered", tone: "gold" },
  ready: { label: "Ready to collect", tone: "blue" },
  collected: { label: "Collected", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export function useUniformItems() {
  return useQuery({
    queryKey: ["uniforms", "items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("uniform_items").select("*").order("sort_order").order("name");
      if (error) throw error;
      return data as UniformItem[];
    },
  });
}

export function useUniformOrders(studentId?: string) {
  return useQuery({
    queryKey: ["uniforms", "orders", studentId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("uniform_orders").select("*").order("created_at", { ascending: false }).limit(1000);
      if (studentId) q = q.eq("student_id", studentId);
      const { data, error } = await q;
      if (error) throw error;
      return data as UniformOrder[];
    },
  });
}

export function useUniformAccount(studentId: string) {
  return useQuery({
    queryKey: ["uniforms", "account", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("uniform_account", { _student_id: studentId });
      if (error) throw error;
      const row = (data as UniformAccount[] | null)?.[0];
      return row ?? { charged: 0, paid: 0, outstanding: 0 };
    },
  });
}

/** Add a uniform order for one learner. */
export function UniformOrderForm({ studentId, onDone }: { studentId: string; onDone: () => void }) {
  const items = useUniformItems();
  const queryClient = useQueryClient();
  const active = (items.data ?? []).filter((i) => i.active);
  const [itemId, setItemId] = useState("");
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const item = active.find((i) => i.id === itemId);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!item) return setError("Choose a uniform item.");
    if (item.sizes.length && !size) return setError("Choose a size.");
    setSaving(true);
    const { error } = await supabase.from("uniform_orders").insert({
      student_id: studentId, item_id: item.id, size: size || null,
      quantity: Math.max(1, Number(quantity) || 1), notes: notes.trim() || null,
    });
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["uniforms"] });
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    onDone();
  }

  if (items.isLoading) return <Spinner />;
  if (!active.length) return <Alert tone="gold">No uniform items have been set up yet. Management adds the items and prices on the Uniforms page.</Alert>;

  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Item" required className="sm:col-span-3">
          <Select value={itemId} onChange={(e) => { setItemId(e.target.value); setSize(""); }}>
            <option value="">Choose…</option>
            {active.map((i) => <option key={i.id} value={i.id}>{i.name} – {formatRand(i.price)}</option>)}
          </Select>
        </Field>
        {item && item.sizes.length > 0 && (
          <Field label="Size" required>
            <Select value={size} onChange={(e) => setSize(e.target.value)}>
              <option value="">Choose…</option>
              {item.sizes.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Quantity" required>
          <Input type="number" min={1} max={50} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <Field label="Note" className={item?.sizes.length ? "" : "sm:col-span-2"}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </Field>
      </div>
      {item && <p className="text-sm text-slate-600">Total: <strong>{formatRand(item.price * Math.max(1, Number(quantity) || 1))}</strong>. This is added to what the learner owes.</p>}
      <div className="flex gap-2">
        <Button type="submit" loading={saving}>Save order</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

/** Buttons to move an order along: ready, collected, cancel. */
export function UniformOrderActions({ order }: { order: UniformOrder }) {
  const queryClient = useQueryClient();
  const isManagement = useAuth().hasRole("super_admin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");

  async function setStatus(status: UniformStatus, cancel_reason?: string) {
    setBusy(true);
    setError("");
    const { error } = await supabase.from("uniform_orders").update({ status, cancel_reason: cancel_reason ?? null }).eq("id", order.id);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setCancelling(false);
    queryClient.invalidateQueries({ queryKey: ["uniforms"] });
  }

  if (cancelling) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input className="w-56" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for cancelling" autoFocus />
        <Button size="sm" variant="danger" loading={busy} onClick={() => reason.trim() ? setStatus("cancelled", reason.trim()) : setError("Please give a reason.")}>Cancel order</Button>
        <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>Back</Button>
        {error && <span className="text-xs text-red-700">{error}</span>}
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {order.status === "ordered" && <Button size="sm" variant="outline" loading={busy} onClick={() => setStatus("ready")}>Mark ready</Button>}
      {(order.status === "ordered" || order.status === "ready") && <Button size="sm" variant="gold" loading={busy} onClick={() => setStatus("collected")}>Mark collected</Button>}
      {order.status === "ready" && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ordered")}>Back to ordered</Button>}
      {(order.status === "ordered" || (isManagement && order.status !== "cancelled")) && (
        <Button size="sm" variant="ghost" className="text-red-700" onClick={() => { setReason(""); setCancelling(true); }}>Cancel…</Button>
      )}
      {isManagement && order.status === "cancelled" && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ordered")}>Re-open</Button>}
      {isManagement && order.status === "collected" && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ready")}>Undo collected</Button>}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </div>
  );
}

export function UniformOrderLine({ order }: { order: UniformOrder }) {
  const st = UNIFORM_STATUS[order.status];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-800">{order.item_name}</span>
        {order.size && <span className="text-sm text-slate-600">size {order.size}</span>}
        {order.quantity > 1 && <span className="text-sm text-slate-600">× {order.quantity}</span>}
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <div className="text-xs text-slate-500">
        {order.status === "cancelled" ? <s>{formatRand(order.total)}</s> : formatRand(order.total)} · ordered {formatDate(order.created_at)}
        {order.collected_at && ` · collected ${formatDate(order.collected_at)}`}
        {order.cancel_reason && ` · cancelled: ${order.cancel_reason}`}
        {order.notes && ` · ${order.notes}`}
      </div>
    </div>
  );
}

/** Uniforms on the learner file (staff) or in the learner's own portal. */
export function UniformsPanel({ studentId, editable }: { studentId: string; editable: boolean }) {
  const orders = useUniformOrders(studentId);
  const account = useUniformAccount(studentId);
  const [adding, setAdding] = useState(false);
  const list = orders.data ?? [];
  const acc = account.data;

  if (!editable && !orders.isLoading && !list.length) return null;

  return (
    <Card>
      <CardHeader title="Uniforms"
        description={editable ? "Uniform orders. The price is added to what the learner owes. Record uniform payments under Payments with the type “Uniform”." : "Your uniform orders and what you still owe for them."}
        action={editable && !adding && <Button size="sm" variant="gold" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Order uniform</Button>} />
      {acc && Number(acc.charged) > 0 && (
        <div className="grid grid-cols-3 gap-3 border-b border-slate-100 px-5 py-3 text-sm">
          <div><div className="text-xs text-slate-500">Uniform total</div><div className="font-semibold">{formatRand(acc.charged)}</div></div>
          <div><div className="text-xs text-slate-500">Paid</div><div className="font-semibold">{formatRand(acc.paid)}</div></div>
          <div><div className="text-xs text-slate-500">Outstanding</div><div className={Number(acc.outstanding) > 0 ? "font-semibold text-red-700" : "font-semibold text-brand-800"}>{formatRand(acc.outstanding)}</div></div>
        </div>
      )}
      {adding && <div className="p-5"><UniformOrderForm studentId={studentId} onDone={() => setAdding(false)} /></div>}
      {orders.isLoading ? <Spinner /> : !list.length ? (
        !adding && <p className="flex items-center gap-2 px-5 py-4 text-sm text-slate-500"><Shirt className="h-4 w-4" /> No uniform orders yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {list.map((o) => (
            <li key={o.id} className="px-5 py-3">
              <UniformOrderLine order={o} />
              {editable && <UniformOrderActions order={o} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
