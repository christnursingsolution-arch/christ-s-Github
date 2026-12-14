import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Minus, Plus, Shirt, Trash2, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Spinner } from "@/components/ui";
import { PaymentReturnNotice, PayOnlineButton } from "@/components/PayOnline";
import { colourImage, itemPrice, priceText, UNIFORM_STATUS, UniformTracker } from "@/components/UniformsPanel";
import { uniformLinkCall, type UniformLineInput } from "@/lib/supabase";
import type { UniformItem, UniformStatus } from "@/lib/types";
import { cn, formatDate, formatRand, payReference } from "@/lib/utils";

type LinkOrder = { id: string; item_name: string; colour: string | null; size: string | null; quantity: number; total: number; status: UniformStatus; name_on_uniform: string | null; track_token: string; created_at: string; cancel_reason: string | null };
type LinkData = {
  student: { first_names: string; surname: string; student_number: string; phone: string | null; email: string | null; token: string | null; courses: string[] };
  items: UniformItem[];
  orders: LinkOrder[];
  payfast: boolean;
  bank: { bank_name: string | null; account_name: string | null; account_number: string | null; branch_code: string | null; account_type: string | null };
  institution: string;
  contact_phone: string | null;
};
type Line = UniformLineInput & { key: string };

const today = () => new Date().toISOString().slice(0, 10);
const MAX_POP_MB = 10;

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-b border-slate-200 py-1.5 text-sm last:border-0">
      <span className="w-32 shrink-0 font-semibold text-slate-700">{label}:</span>
      <span className="text-slate-900">{value || "—"}</span>
    </div>
  );
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/**
 * The learner's uniform order form (no login needed with the link from the email):
 * choose one or more uniforms, pay online with PayFast OR upload the proof of payment
 * of an EFT, and follow every order.
 */
export function UniformOrderLink({ token, fromPortal = false }: { token?: string | null; fromPortal?: boolean }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["uniform-link", token ?? "me"],
    queryFn: async () => {
      const { data, error } = await uniformLinkCall<LinkData>({ run: "uniform-link", token: token ?? undefined });
      if (error) throw new Error(error);
      // An old email function (not redeployed) answers without the learner: show a message, not a blank page.
      if (!data || !(data as Partial<LinkData>).student) throw new Error("The uniform order form could not be loaded right now.");
      return data;
    },
    retry: false,
  });

  const [itemId, setItemId] = useState("");
  const [colours, setColours] = useState<string[]>([]);
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [nameOn, setNameOn] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [addError, setAddError] = useState("");
  const [way, setWay] = useState<"" | "payfast" | "pop">("");
  const [pop, setPop] = useState<File | null>(null);
  const [payDate, setPayDate] = useState(today());
  const [reference, setReference] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sent, setSent] = useState("");

  const d = q.data;
  const items = useMemo(() => d?.items ?? [], [d]);
  const item = items.find((i) => i.id === itemId);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const lineTotal = (l: UniformLineInput) => { const i = byId.get(l.item_id); return i ? itemPrice(i, l.size) * l.quantity : 0; };
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);

  if (q.isLoading) return <Spinner />;
  if (q.error || !d) return <Alert>{(q.error as Error)?.message || "This uniform order link is not valid."} Please contact the office.</Alert>;
  const s = d.student;
  const ref = reference || payReference(s);

  function choose(i: UniformItem) {
    setItemId(i.id);
    setColours(i.colours.length === 1 ? [i.colours[0]] : []);
    setSize(i.sizes.length === 1 ? i.sizes[0] : "");
    setQuantity(1);
    setNameOn(`${s.first_names} ${s.surname}`.trim());
    setAddError("");
  }

  function add() {
    if (!item) return;
    if (item.colours.length && !colours.length) return setAddError("Choose the colour (you may choose more than one).");
    if (item.sizes.length && !size) return setAddError("Choose the size.");
    if (item.personalised && !nameOn.trim()) return setAddError("Type the name to put on the uniform.");
    const add = (item.colours.length ? colours : [""]).map((c) => ({
      key: `${item.id}|${c}|${size}|${item.personalised ? nameOn.trim() : ""}`,
      item_id: item.id, colour: c || undefined, size: size || undefined, quantity, name_on_uniform: item.personalised ? nameOn.trim() : undefined,
    }));
    setLines((prev) => {
      const next = [...prev];
      for (const l of add) {
        const same = next.find((x) => x.key === l.key);
        if (same) same.quantity = Math.min(50, same.quantity + l.quantity); else next.push(l);
      }
      return next.map((x) => ({ ...x }));
    });
    setItemId("");
    setAddError("");
    setSent("");
  }

  const setQty = (key: string, n: number) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, Math.max(1, n)) } : l)));
  const remove = (key: string) => setLines((prev) => prev.filter((l) => l.key !== key));
  const payload = lines.map(({ key: _k, ...l }) => l);

  async function sendWithPop() {
    setSendError("");
    if (!lines.length) return setSendError("Add at least one uniform to your order.");
    if (!pop) return setSendError("Attach your proof of payment (POP).");
    if (pop.size > MAX_POP_MB * 1024 * 1024) return setSendError(`The proof of payment must be smaller than ${MAX_POP_MB} MB.`);
    setSending(true);
    const data = await readAsDataUrl(pop).catch(() => "");
    const { error } = await uniformLinkCall<{ ok: boolean }>({
      run: "uniform-link-order", token: token ?? undefined, lines: payload, payment_date: payDate, reference: ref,
      pop: { name: pop.name, type: pop.type, data },
    });
    setSending(false);
    if (error) return setSendError(error);
    setLines([]); setPop(null); setWay("");
    setSent("Thank you! Your order and proof of payment were sent. Management will check the payment; once it is approved your uniform is ordered. You can follow it below, and you will get an email.");
    queryClient.invalidateQueries({ queryKey: ["uniform-link"] });
    queryClient.invalidateQueries({ queryKey: ["uniforms"] });
  }

  const hasBank = Object.values(d.bank).some(Boolean);

  return (
    <div className="space-y-6">
      <PaymentReturnNotice />
      {new URLSearchParams(window.location.search).get("payment") === "done" && (
        <p className="text-sm text-slate-600">Your paid order appears under <strong>My uniform orders</strong> as soon as PayFast confirms the payment (usually within a minute). Refresh the page if you don't see it yet.</p>
      )}
      {sent && <Alert tone="green">{sent}</Alert>}

      <Card>
        <div className="space-y-5 p-5">
          <div>
            <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-brand-700">Uniform order form</h2>
            <div className="rounded-lg bg-slate-50 px-4 py-2">
              <Row label="Name" value={s.first_names} />
              <Row label="Surname" value={s.surname} />
              <Row label="Student number" value={s.student_number} />
              <Row label="Course" value={s.courses.join(", ")} />
              <Row label="Contact details" value={[s.phone, s.email].filter(Boolean).join(" · ")} />
              <Row label="Date" value={formatDate(today())} />
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">1. Choose the uniform</h3>
            {!items.length ? (
              <Alert tone="gold">No uniforms can be ordered for your course yet. Please contact the office{d.contact_phone ? ` on ${d.contact_phone}` : ""}.</Alert>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((i) => (
                  <button type="button" key={i.id} onClick={() => choose(i)}
                    className={cn("overflow-hidden rounded-xl border-2 text-left transition", i.id === itemId ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                    {colourImage(i, null) && <img src={colourImage(i, null)!} alt={i.name} className="h-40 w-full bg-slate-50 object-contain" />}
                    <div className="p-3">
                      <div className="flex items-center gap-1 text-sm font-semibold text-slate-800">{i.id === itemId && <Check className="h-4 w-4 text-brand-700" />}{i.name}</div>
                      <div className="text-xs text-slate-600">{priceText(i)}</div>
                      {i.colours.length > 1 && <div className="text-xs text-slate-500">{i.colours.join(" or ")} – you may order both</div>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {item && (
            <div className="space-y-4 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
              <div className="text-sm font-semibold text-brand-900">{item.name}</div>
              {item.colours.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-slate-800">Colour {item.colours.length > 1 && <span className="font-normal text-slate-500">(tap one, or both to order both)</span>}</h3>
                  <div className="flex flex-wrap gap-3">
                    {item.colours.map((c) => {
                      const on = colours.includes(c);
                      return (
                        <button type="button" key={c} onClick={() => setColours((prev) => (on ? prev.filter((x) => x !== c) : [...prev, c]))}
                          className={cn("w-32 overflow-hidden rounded-xl border-2 bg-white text-center", on ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                          {colourImage(item, c) && <img src={colourImage(item, c)!} alt={c} className="h-28 w-full bg-slate-50 object-contain" />}
                          <div className="flex items-center justify-center gap-1 py-1.5 text-sm font-medium">{on && <Check className="h-4 w-4 text-brand-700" />}{c}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {item.sizes.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-slate-800">Size</h3>
                  <div className="flex flex-wrap gap-2">
                    {item.sizes.map((z) => (
                      <button type="button" key={z} onClick={() => setSize(z)}
                        className={cn("flex h-12 w-12 items-center justify-center rounded-full border-2 text-sm font-bold", size === z ? "border-brand-700 bg-brand-700 text-white" : "border-slate-400 bg-white text-slate-800 hover:border-brand-500")}>
                        {z}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <div className="mb-1 text-sm font-semibold text-slate-800">How many{colours.length > 1 ? " of each colour" : ""}?</div>
                  <Qty value={quantity} onChange={setQuantity} />
                </div>
                {item.personalised && (
                  <Field label="Name on the uniform" required className="min-w-[14rem] flex-1">
                    <Input value={nameOn} maxLength={40} onChange={(e) => setNameOn(e.target.value)} capitalize />
                  </Field>
                )}
              </div>
              {item.order_note && <p className="text-sm text-red-700"><strong>Please note:</strong> {item.order_note}</p>}
              {addError && <Alert>{addError}</Alert>}
              <div className="flex gap-2">
                <Button type="button" onClick={add}><Plus className="h-4 w-4" /> Add to my order</Button>
                <Button type="button" variant="outline" onClick={() => setItemId("")}>Cancel</Button>
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">2. My order</h3>
            {!lines.length ? (
              <p className="text-sm text-slate-500">Nothing added yet. Choose a uniform above and press <strong>Add to my order</strong>. You can add as many as you need.</p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <ul className="divide-y divide-slate-100">
                  {lines.map((l) => {
                    const i = byId.get(l.item_id);
                    return (
                      <li key={l.key} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                        <div className="min-w-[10rem] flex-1">
                          <div className="font-semibold text-slate-800">{i?.name}</div>
                          <div className="text-xs text-slate-500">{[l.colour, l.size && `Size ${l.size}`, l.name_on_uniform && `Name: ${l.name_on_uniform}`, i && `${formatRand(itemPrice(i, l.size))} each`].filter(Boolean).join(" · ")}</div>
                        </div>
                        <Qty value={l.quantity} onChange={(n) => setQty(l.key, n)} />
                        <div className="w-24 text-right font-semibold">{formatRand(lineTotal(l))}</div>
                        <button type="button" onClick={() => remove(l.key)} className="text-slate-400 hover:text-red-600" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex justify-between bg-brand-50 px-4 py-3 text-base"><span>Amount to pay</span><strong>{formatRand(total)}</strong></div>
              </div>
            )}
          </div>

          {lines.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">3. Payment</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {d.payfast && (
                  <button type="button" onClick={() => setWay("payfast")}
                    className={cn("rounded-xl border-2 p-4 text-left", way === "payfast" ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                    <div className="font-semibold text-slate-800">Pay online now</div>
                    <div className="text-xs text-slate-500">Card or Instant EFT with PayFast. Your order is placed as soon as the payment goes through. No proof of payment needed.</div>
                  </button>
                )}
                <button type="button" onClick={() => setWay("pop")}
                  className={cn("rounded-xl border-2 p-4 text-left", way === "pop" ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                  <div className="font-semibold text-slate-800">I paid by EFT / at the bank</div>
                  <div className="text-xs text-slate-500">Pay into our bank account, then upload your proof of payment (POP) here.</div>
                </button>
              </div>

              {way === "payfast" && d.payfast && (
                <div className="mt-4">
                  <PayOnlineButton label={`Pay ${formatRand(total)} online and order`}
                    target={{ kind: "uniform", token: token ?? undefined, lines: payload, back: fromPortal ? "my-uniform" : undefined }} />
                </div>
              )}

              {way === "pop" && (
                <div className="mt-4 space-y-4">
                  {hasBank ? (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-brand-50 p-4 text-sm">
                      {([["Bank", d.bank.bank_name], ["Account name", d.bank.account_name], ["Account number", d.bank.account_number], ["Branch code", d.bank.branch_code], ["Account type", d.bank.account_type]] as const)
                        .filter(([, v]) => v).flatMap(([k, v]) => [<dt key={k} className="text-slate-500">{k}</dt>, <dd key={k + "v"} className="font-medium text-slate-900">{v}</dd>])}
                      <dt className="text-slate-500">Reference</dt><dd className="font-semibold text-brand-800">{payReference(s)} <span className="font-normal text-slate-500">(your name and surname)</span></dd>
                      <dt className="text-slate-500">Amount</dt><dd className="font-semibold">{formatRand(total)}</dd>
                    </dl>
                  ) : (
                    <p className="rounded-xl bg-brand-50 p-4 text-sm">Please contact the office{d.contact_phone ? ` on ${d.contact_phone}` : ""} for the banking details.</p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Proof of payment (POP)" required className="sm:col-span-3" hint="PDF or photo, up to 10 MB.">
                      <Input type="file" accept="application/pdf,image/*" onChange={(e) => setPop(e.target.files?.[0] ?? null)} />
                    </Field>
                    <Field label="Date paid" required><Input type="date" value={payDate} max={today()} onChange={(e) => setPayDate(e.target.value)} /></Field>
                    <Field label="Reference used" className="sm:col-span-2"><Input value={ref} onChange={(e) => setReference(e.target.value)} /></Field>
                  </div>
                  {sendError && <Alert>{sendError}</Alert>}
                  <Button type="button" variant="gold" loading={sending} onClick={sendWithPop}><Upload className="h-4 w-4" /> Send my order and proof of payment</Button>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="My uniform orders" description="Ordered → Ready to collect → Collected. You also get an email when your uniform is ready." />
        {!d.orders.length ? (
          <p className="flex items-center gap-2 px-5 py-4 text-sm text-slate-500"><Shirt className="h-4 w-4" /> You have no uniform orders yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {d.orders.map((o) => (
              <li key={o.id} className="space-y-2 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800">{o.item_name}{o.quantity > 1 && ` × ${o.quantity}`}</div>
                    <div className="text-xs text-slate-500">
                      {[o.colour, o.size && `Size ${o.size}`, o.name_on_uniform && `Name: ${o.name_on_uniform}`, formatRand(o.total), `Ordered ${formatDate(o.created_at)}`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <Badge tone={UNIFORM_STATUS[o.status].tone}>{UNIFORM_STATUS[o.status].label}</Badge>
                </div>
                <UniformTracker status={o.status} cancelReason={o.cancel_reason} />
                <Link to={`/uniform/${o.track_token}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                  <ExternalLink className="h-3 w-3" /> Tracking page
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Qty({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white">
      <button type="button" className="px-2.5 py-2 text-slate-600 hover:text-brand-700 disabled:opacity-30" disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label="Less"><Minus className="h-4 w-4" /></button>
      <input type="number" min={1} max={50} value={value} onChange={(e) => onChange(Math.min(50, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
        className="w-12 border-x border-slate-200 py-1.5 text-center text-sm font-semibold outline-none" />
      <button type="button" className="px-2.5 py-2 text-slate-600 hover:text-brand-700 disabled:opacity-30" disabled={value >= 50} onClick={() => onChange(value + 1)} aria-label="More"><Plus className="h-4 w-4" /></button>
    </div>
  );
}
