import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ImagePlus, Mail, Pencil, Plus, Shirt, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import {
  priceText, UNIFORM_IMAGE_BUCKET, uniformImageUrl, UniformOrderActions, UniformOrderForm, UniformOrderLine,
  useUniformItems, useUniformOrders, type UniformLearner,
} from "@/components/UniformsPanel";
import { useAuth } from "@/hooks/useAuth";
import { useQualifications } from "@/hooks/useReferenceData";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { applicationLink } from "@/lib/portalHost";
import type { UniformItem, UniformStatus } from "@/lib/types";
import { cn, formatDateTime, friendlyError, fullName } from "@/lib/utils";

type Tab = "orders" | "sizes" | "items";

function useLearners() {
  return useQuery({
    queryKey: ["uniforms", "learners"],
    queryFn: async () => {
      // "*" so the order link (uniform_token) and gender come along once update 087 is run.
      const { data, error } = await supabase.from("students").select("*")
        .in("status", ["active", "pending"]).order("surname").limit(3000);
      if (error) throw error;
      return data as (UniformLearner & { uniform_token?: string | null; status?: string })[];
    },
  });
}

export default function Uniforms() {
  const isManagement = useAuth().hasRole("super_admin");
  const [tab, setTab] = useState<Tab>("orders");
  return (
    <div>
      <PageHeader title="Uniforms" description="Uniform orders are captured with their payment and POP. Learners are emailed and can track their order." />
      <div className="mb-5 flex flex-wrap gap-2">
        {([["orders", "Orders"], ["sizes", "Sizes to order"], ["items", isManagement ? "Items & prices" : "Uniforms & prices"]] as [Tab, string][]).map(([k, l]) => (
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
  const [picked, setPicked] = useState<UniformLearner | null>(null);
  const [notice, setNotice] = useState("");
  const byId = useMemo(() => new Map((learners.data ?? []).map((l) => [l.id, l])), [learners.data]);

  const t = search.trim().toLowerCase();
  const rows = (orders.data ?? [])
    .filter((o) => status === "all" || (status === "open" ? ["awaiting_payment", "ordered", "ready"].includes(o.status) : o.status === status))
    .filter((o) => {
      if (!t) return true;
      const l = byId.get(o.student_id);
      return [l?.first_names, l?.surname, l?.student_number, o.item_name, o.name_on_uniform].some((v) => v?.toLowerCase().includes(t));
    });

  const p = pickSearch.trim().toLowerCase();
  const matches = p.length < 2 ? [] : (learners.data ?? [])
    .filter((l) => [l.first_names, l.surname, l.student_number, `${l.first_names} ${l.surname}`].some((v) => v?.toLowerCase().includes(p))).slice(0, 8);

  return (
    <div className="space-y-5">
      {notice && <Alert tone="green">{notice}</Alert>}
      <Card>
        <CardHeader title="New order" description="Find the learner, choose the uniform and size, and attach the proof of payment."
          action={!picking && <Button size="sm" variant="gold" onClick={() => { setPicking(true); setPicked(null); setPickSearch(""); setNotice(""); }}><Plus className="h-4 w-4" /> Order uniform</Button>} />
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">Ordering for <strong>{fullName(picked)}</strong> ({picked.student_number}) <button className="ml-2 text-brand-700 underline" onClick={() => setPicked(null)}>change</button></p>
                  <ReminderButtons learner={picked} />
                </div>
                <UniformOrderForm student={picked} onDone={(m) => { setPicking(false); setPicked(null); setNotice(m); }} />
              </>
            )}
          </div>
        )}
      </Card>

      <UniformReminders learners={learners.data ?? []} orderedIds={new Set((orders.data ?? []).filter((o) => o.status !== "cancelled").map((o) => o.student_id))} />

      <div className="flex flex-wrap items-center gap-3">
        <Select className="w-56" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="open">Not yet collected</option>
          <option value="awaiting_payment">Awaiting payment approval</option>
          <option value="ordered">Ordered</option>
          <option value="ready">Ready to collect</option>
          <option value="collected">Collected</option>
          <option value="cancelled">Cancelled</option>
          <option value="all">All orders</option>
        </Select>
        <Input className="w-72" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search learner, item or name" />
      </div>

      <Card>
        {orders.isLoading || learners.isLoading ? <Spinner /> : orders.error ? <div className="p-5"><Alert>{friendlyError(orders.error)}</Alert></div> : !rows.length ? (
          <EmptyState icon={<Shirt className="h-6 w-6" />} title="No orders here" description="Orders show here until they are collected." />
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
                  <UniformOrderActions order={o} learnerName={l ? fullName(l) : undefined} />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

type ReminderLearner = UniformLearner & { uniform_token?: string | null; status?: string };

/** When each learner last got the uniform reminder. */
function useLastUniformReminders() {
  return useQuery({
    queryKey: ["learner-reminders", "uniform-all"],
    queryFn: async () => {
      const { data } = await supabase.from("email_log").select("student_id, created_at").eq("email_type", "uniform_reminder").eq("success", true)
        .order("created_at", { ascending: false }).limit(5000);
      const map = new Map<string, string>();
      for (const r of (data ?? []) as { student_id: string | null; created_at: string }[]) if (r.student_id && !map.has(r.student_id)) map.set(r.student_id, r.created_at);
      return map;
    },
  });
}

const orderLink = (l: ReminderLearner) => (l.uniform_token ? `${applicationLink("").replace(/\/$/, "")}/uniform-order/${l.uniform_token}` : "");

/** Send the uniform reminder email (with the order link) and copy the learner's order link. */
function ReminderButtons({ learner, last, compact = false }: { learner: ReminderLearner; last?: string | null; compact?: boolean }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function send() {
    if (!learner.email) return setMsg({ ok: false, text: "No email address on this learner's file." });
    if (!confirm(`Send the uniform reminder to ${learner.email}?`)) return;
    setBusy(true); setMsg(null);
    const r = await sendLoginEmail({ run: "learner-reminder", student_id: learner.id, kind: "uniform" });
    setBusy(false);
    setMsg({ ok: r.ok, text: r.ok ? `Sent to ${learner.email}.` : /kind must be|Unknown run|not found/i.test(r.message) ? "Deploy the latest email function (Application-email) first." : r.message });
    void queryClient.invalidateQueries({ queryKey: ["learner-reminders"] });
  }
  async function copy() {
    const url = orderLink(learner);
    if (!url) return setMsg({ ok: false, text: "Run database update 087 first – then every learner has an order link." });
    try { await navigator.clipboard.writeText(url); setMsg({ ok: true, text: "Order link copied – paste it in WhatsApp or SMS." }); } catch { setMsg({ ok: true, text: url }); }
  }
  return (
    <div className={cn("flex flex-col gap-1", compact ? "items-end" : "items-start sm:items-end")}>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="gold" loading={busy} disabled={!learner.email} onClick={send}><Mail className="h-4 w-4" /> Send uniform reminder</Button>
        <Button size="sm" variant="outline" onClick={copy}><Copy className="h-4 w-4" /> Copy order link</Button>
      </div>
      {last !== undefined && <span className="text-xs text-slate-400">{last ? `Reminder sent ${formatDateTime(last)}` : "No reminder sent yet"}</span>}
      {msg && <span className={cn("text-xs", msg.ok ? "text-brand-700" : "text-red-600")}>{msg.text}</span>}
    </div>
  );
}

/** Learners who have not ordered a uniform yet, with one-click reminders. */
function UniformReminders({ learners, orderedIds }: { learners: ReminderLearner[]; orderedIds: Set<string> }) {
  const last = useLastUniformReminders();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyNotOrdered, setOnlyNotOrdered] = useState(true);
  const t = search.trim().toLowerCase();
  const list = learners
    .filter((l) => !onlyNotOrdered || !orderedIds.has(l.id))
    .filter((l) => !t || [l.first_names, l.surname, l.student_number, `${l.first_names} ${l.surname}`].some((v) => v?.toLowerCase().includes(t)));
  const notOrdered = learners.filter((l) => !orderedIds.has(l.id)).length;
  return (
    <Card>
      <CardHeader title="Uniform reminders"
        description={`The email lists the learner's uniforms (by course and gender) with pictures and prices, and has their order link: they order, pay online or upload the POP – no login needed. ${notOrdered} learner${notOrdered === 1 ? " has" : "s have"} not ordered yet.`}
        action={<Button size="sm" variant={open ? "outline" : "gold"} onClick={() => setOpen(!open)}><Mail className="h-4 w-4" /> {open ? "Close" : "Send reminders"}</Button>} />
      {open && (
        <div className="space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="w-72" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search learner or student number" />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={onlyNotOrdered} onChange={(e) => setOnlyNotOrdered(e.target.checked)} /> Only learners who have not ordered yet
            </label>
          </div>
          {!list.length ? <p className="text-sm text-slate-500">No learners here.</p> : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {list.slice(0, 100).map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="text-sm">
                    <Link to={`/students/${l.id}`} className="font-medium text-brand-700 hover:underline">{fullName(l)}</Link>
                    <span className="text-slate-500"> · {l.student_number}</span>
                    {orderedIds.has(l.id) && <Badge tone="green">Has ordered</Badge>}
                    {!l.email && <div className="text-xs text-red-600">No email address</div>}
                  </div>
                  <ReminderButtons learner={l} last={last.data?.get(l.id) ?? null} compact />
                </li>
              ))}
            </ul>
          )}
          {list.length > 100 && <p className="text-xs text-slate-500">Showing the first 100 – search to find others.</p>}
        </div>
      )}
    </Card>
  );
}

function SizesTab() {
  const orders = useUniformOrders();
  const [which, setWhich] = useState<"ordered" | "open">("ordered");
  const groups = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const o of orders.data ?? []) {
      if (which === "ordered" ? o.status !== "ordered" : !(o.status === "ordered" || o.status === "ready")) continue;
      const key = [o.item_name, o.colour].filter(Boolean).join(" – ");
      const sizes = m.get(key) ?? new Map<string, number>();
      sizes.set(o.size ?? "One size", (sizes.get(o.size ?? "One size") ?? 0) + o.quantity);
      m.set(key, sizes);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [orders.data, which]);

  return (
    <div className="space-y-4">
      <Select className="w-80" value={which} onChange={(e) => setWhich(e.target.value as typeof which)}>
        <option value="ordered">Still to get from supplier (payment approved)</option>
        <option value="open">Not yet collected (ordered + ready)</option>
      </Select>
      {orders.isLoading ? <Spinner /> : !groups.length ? (
        <Card><EmptyState icon={<Shirt className="h-6 w-6" />} title="Nothing to order" description="There are no open uniform orders with approved payments." /></Card>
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

function audienceText(item: UniformItem, titles: Map<string, string>) {
  const names = item.qualification_ids.map((id) => titles.get(id) ?? "a course").join(", ");
  if (item.audience === "only") return `Only for: ${names || "no course chosen"}`;
  if (item.audience === "except") return `All courses except: ${names || "none"}`;
  return "All courses";
}

function ItemsTab({ editable }: { editable: boolean }) {
  const items = useUniformItems();
  const quals = useQualifications();
  const titles = useMemo(() => new Map((quals.data ?? []).map((q) => [q.id, q.title])), [quals.data]);
  const [editing, setEditing] = useState<UniformItem | "new" | null>(null);
  return (
    <Card>
      <CardHeader title={editable ? "Items & prices" : "Uniforms & prices"}
        description={editable ? "Only Management can add uniforms, pictures and prices. A price change applies to new orders only." : "Set by Management. Ask Management if something needs to change."}
        action={editable && editing === null && <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add uniform</Button>} />
      {editing === "new" && <div className="p-5"><ItemForm item={null} onDone={() => setEditing(null)} /></div>}
      {items.isLoading ? <Spinner /> : !items.data?.length ? (
        editing === null && <EmptyState icon={<Shirt className="h-6 w-6" />} title="No uniforms yet" description={editable ? "Add uniforms with their sizes, pictures and prices." : "Management has not added any uniforms yet."} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.data.map((i) => editing !== "new" && editing?.id === i.id ? (
            <li key={i.id} className="p-5"><ItemForm item={i} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={i.id} className="flex items-start gap-4 px-5 py-4">
              <div className="flex shrink-0 gap-1">
                {(i.images.length ? i.images : [null]).slice(0, 2).map((img, k) => img
                  ? <img key={k} src={uniformImageUrl(img)!} alt="" className="h-20 w-20 rounded-lg border border-slate-200 bg-slate-50 object-contain" />
                  : <div key={k} className="flex h-20 w-20 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-400"><Shirt className="h-6 w-6" /></div>)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-800">{i.name}</span>
                  {Number(i.price) > 0 ? <span className="text-sm text-slate-700">{priceText(i)}</span> : <Badge tone="red">No price yet</Badge>}
                  {!i.active && <Badge tone="slate">Not available</Badge>}
                  {i.personalised && <Badge tone="blue">Name on it</Badge>}
                  {i.gender === "female" && <Badge tone="gold">Female</Badge>}
                  {i.gender === "male" && <Badge tone="green">Male</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  {i.sizes.length ? `Sizes: ${i.sizes.join(", ")}` : "One size"}{i.colours.length ? ` · Colours: ${i.colours.join(", ")}` : ""} · {audienceText(i, titles)}
                </div>
                {i.description && <div className="text-xs text-slate-500">{i.description}</div>}
                {i.order_note && <div className="text-xs text-red-700">{i.order_note}</div>}
              </div>
              {editable && editing === null && <Button size="sm" variant="outline" onClick={() => setEditing(i)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function parseSizePrices(text: string): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(.+?)\s*[=:]\s*R?\s*([\d.]+)$/i);
    if (!m) return null;
    out[m[1].trim()] = Number(m[2]);
  }
  return out;
}

function ItemForm({ item, onDone }: { item: UniformItem | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const quals = useQualifications();
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(item ? String(item.price) : "");
  const [sizes, setSizes] = useState(item?.sizes.join(", ") ?? "XS, S, M, L, XL, XXL, XXXL");
  const [sizePrices, setSizePrices] = useState(Object.entries(item?.size_prices ?? {}).map(([s, p]) => `${s}=${p}`).join(", "));
  const [colours, setColours] = useState(item?.colours.join(", ") ?? "");
  const [images, setImages] = useState<string[]>(item?.images ?? []);
  const [description, setDescription] = useState(item?.description ?? "");
  const [note, setNote] = useState(item?.order_note ?? "No refunds or exchanges will be allowed.");
  const [audience, setAudience] = useState<UniformItem["audience"]>(item?.audience ?? "all");
  const [courseIds, setCourseIds] = useState<string[]>(item?.qualification_ids ?? []);
  const [personalised, setPersonalised] = useState(item?.personalised ?? false);
  const [colourGenders, setColourGenders] = useState<Record<string, "all" | "female" | "male">>(item?.colour_genders ?? {});
  const [gender, setGender] = useState<"all" | "female" | "male">(item?.gender ?? (/^female/i.test(item?.name ?? "") ? "female" : /^male/i.test(item?.name ?? "") ? "male" : "all"));
  const [active, setActive] = useState(item?.active ?? true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const colourList = colours.split(",").map((s) => s.trim()).filter(Boolean);

  async function upload(file: File, index: number) {
    if (file.size > 5 * 1024 * 1024) return setError("Pictures must be smaller than 5 MB.");
    setUploading(true);
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `items/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from(UNIFORM_IMAGE_BUCKET).upload(path, file, { contentType: file.type || undefined });
    setUploading(false);
    if (error) return setError(friendlyError(error));
    setImages((list) => { const next = [...list]; next[index] = path; return next; });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Give the uniform a name.");
    const amount = Number(price);
    if (price.trim() === "" || !(amount >= 0)) return setError("Enter a price.");
    const sp = parseSizePrices(sizePrices);
    if (!sp) return setError("Write other size prices like: XXL=550, XXXL=550");
    if (audience !== "all" && !courseIds.length) return setError("Choose the course(s).");
    if (active && amount <= 0) return setError("Set a price before making the uniform available to order.");
    const sizeList = [...new Set(sizes.split(",").map((s) => s.trim()).filter(Boolean))];
    const payload = {
      name: name.trim(), price: amount, description: description.trim() || null, active, sizes: sizeList,
      colours: colourList, images: images.filter(Boolean), size_prices: sp, order_note: note.trim() || null,
      audience, qualification_ids: audience === "all" ? [] : courseIds, personalised,
    };
    setSaving(true);
    const write = (p: Record<string, unknown>) => item ? supabase.from("uniform_items").update(p).eq("id", item.id) : supabase.from("uniform_items").insert(p);
    const cg = Object.fromEntries(colourList.filter((c) => colourGenders[c] && colourGenders[c] !== "all").map((c) => [c, colourGenders[c]]));
    let { error } = await write({ ...payload, gender, colour_genders: cg });
    if (error && /colour_genders/.test(error.message)) ({ error } = await write({ ...payload, gender })); // before update 085
    if (error && /gender/.test(error.message)) ({ error } = await write(payload)); // before update 082

    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["uniforms"] });
    onDone();
  }

  const pictureSlots = Math.max(1, colourList.length, images.filter(Boolean).length);

  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Uniform" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Female scrubs" /></Field>
        <Field label="Price (R)" required><Input type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Sizes" hint="Separate with commas. Leave empty for one size."><Input value={sizes} onChange={(e) => setSizes(e.target.value)} /></Field>
        <Field label="Other prices for some sizes" hint="e.g. XXL=550, XXXL=550. Leave empty if every size is the same price."><Input value={sizePrices} onChange={(e) => setSizePrices(e.target.value)} /></Field>
        <Field label="Colours" hint="e.g. Pink, Green. Leave empty if there is one colour."><Input value={colours} onChange={(e) => setColours(e.target.value)} /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></Field>
        <Field label="Note on the order form" className="sm:col-span-2"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-slate-700">Pictures{colourList.length > 1 && " (one per colour, in the same order)"}</div>
        <div className="flex flex-wrap gap-3">
          {Array.from({ length: pictureSlots }).map((_, k) => (
            <div key={k} className="w-32 text-center">
              {images[k] ? (
                <div className="relative">
                  <img src={uniformImageUrl(images[k])!} alt="" className="h-32 w-32 rounded-lg border border-slate-200 bg-white object-contain" />
                  <button type="button" title="Remove picture" onClick={() => setImages((l) => l.map((x, j) => (j === k ? "" : x)))}
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-slate-600 shadow hover:text-red-700"><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <label className="flex h-32 w-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white text-xs text-slate-500 hover:border-brand-400">
                  <ImagePlus className="h-5 w-5" /> {uploading ? "Uploading…" : "Add picture"}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], k)} />
                </label>
              )}
              <div className="mt-1 text-xs text-slate-600">{colourList[k] ?? (k === 0 ? "Picture" : "")}</div>
              {colourList.length > 1 && colourList[k] && (
                <select className="mt-1 w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-xs" title="Who gets this colour"
                  value={colourGenders[colourList[k]] ?? "all"} onChange={(e) => setColourGenders((m) => ({ ...m, [colourList[k]]: e.target.value as "all" | "female" | "male" }))}>
                  <option value="all">Everyone</option><option value="female">Females</option><option value="male">Males</option>
                </select>
              )}
            </div>
          ))}
        </div>
      </div>

      <Field label="Who wears it" hint="The uniform reminder email sends each learner only the uniforms for their gender (from their registration) and the ones for everyone.">
        <Select value={gender} onChange={(e) => setGender(e.target.value as "all" | "female" | "male")} className="max-w-xs">
          <option value="all">Everyone</option>
          <option value="female">Female learners</option>
          <option value="male">Male learners</option>
        </Select>
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who can order it">
          <Select value={audience} onChange={(e) => setAudience(e.target.value as UniformItem["audience"])}>
            <option value="all">All courses</option>
            <option value="only">Only the courses I tick</option>
            <option value="except">All courses except the ones I tick</option>
          </Select>
        </Field>
        {audience !== "all" && (
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 text-sm">
            {(quals.data ?? []).map((q) => (
              <label key={q.id} className="flex items-center gap-2">
                <input type="checkbox" checked={courseIds.includes(q.id)}
                  onChange={(e) => setCourseIds((l) => (e.target.checked ? [...l, q.id] : l.filter((x) => x !== q.id)))} />
                {q.title}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-5 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={personalised} onChange={(e) => setPersonalised(e.target.checked)} /> The learner's name goes on it</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Available to order</label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" loading={saving} disabled={uploading}>Save</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
