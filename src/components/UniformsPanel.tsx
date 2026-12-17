import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mail, Plus, Shirt } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { ApprovalDialog, approvalProblem, ManagerCodeChoice, ON_SITE_NEEDS_CODE, requestAction, SENT_TO_MANAGEMENT } from "@/components/ApprovalDialog";
import { POP_BUCKET } from "@/components/PaymentsPanel";
import { useAuth } from "@/hooks/useAuth";
import { useQualifications } from "@/hooks/useReferenceData";
import { sendUniformEmail, supabase } from "@/lib/supabase";
import type { ActionRequest, PaymentMethod, Student, UniformAccount, UniformItem, UniformOrder, UniformStatus } from "@/lib/types";
import { cn, formatDate, formatRand, friendlyError, PAYMENT_METHOD_LABELS, payReference } from "@/lib/utils";

export const UNIFORM_STATUS: Record<UniformStatus, { label: string; tone: BadgeTone }> = {
  awaiting_payment: { label: "Awaiting payment approval", tone: "red" },
  ordered: { label: "Ordered", tone: "gold" },
  ready: { label: "Ready to collect", tone: "blue" },
  collected: { label: "Collected", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const UNIFORM_IMAGE_BUCKET = "uniform-images";

/** Pictures are either part of the website (/uniforms/...) or uploaded by Management. */
export function uniformImageUrl(path: string | null | undefined) {
  if (!path) return null;
  if (path.startsWith("/") || path.startsWith("http")) return path;
  return supabase.storage.from(UNIFORM_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

export function itemPrice(item: UniformItem, size?: string | null) {
  const p = size ? item.size_prices?.[size] : undefined;
  return Number(p ?? item.price);
}

/** "R450 (XXL, XXXL: R550)" */
export function priceText(item: UniformItem) {
  const extra = Object.entries(item.size_prices ?? {});
  if (!extra.length) return formatRand(item.price);
  const groups = new Map<number, string[]>();
  for (const [s, p] of extra) groups.set(Number(p), [...(groups.get(Number(p)) ?? []), s]);
  return `${formatRand(item.price)} (${[...groups.entries()].map(([p, s]) => `${s.join(", ")}: ${formatRand(p)}`).join("; ")})`;
}

export function colourImage(item: UniformItem, colour: string | null | undefined) {
  if (!item.images?.length) return null;
  const i = colour ? item.colours.indexOf(colour) : -1;
  return uniformImageUrl(item.images[i >= 0 && item.images[i] ? i : 0]);
}

export function itemAllowed(item: UniformItem, courseIds: string[]) {
  if (item.audience === "only") return courseIds.some((c) => item.qualification_ids.includes(c));
  if (item.audience === "except") return !courseIds.some((c) => item.qualification_ids.includes(c));
  return true;
}

export function useUniformItems() {
  return useQuery({
    queryKey: ["uniforms", "items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("uniform_items").select("*").order("sort_order").order("name");
      if (error) throw error;
      return (data as UniformItem[]).map((i) => ({ ...i, colours: i.colours ?? [], images: i.images ?? [], qualification_ids: i.qualification_ids ?? [], size_prices: i.size_prices ?? {}, audience: i.audience ?? "all" }));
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

/** The learner's main course and any other active course. */
function useCourseIds(student: UniformLearner) {
  return useQuery({
    queryKey: ["uniforms", "courses", student.id],
    queryFn: async () => {
      const { data } = await supabase.from("student_courses").select("qualification_id").eq("student_id", student.id).eq("status", "active");
      const ids = ((data ?? []) as { qualification_id: string | null }[]).map((r) => r.qualification_id).filter(Boolean) as string[];
      return [...new Set([student.qualification_id, ...ids].filter(Boolean) as string[])];
    },
  });
}

export type UniformLearner = Pick<Student, "id" | "first_names" | "surname" | "student_number" | "qualification_id" | "phone" | "email"> & { gender?: string | null };

const today = () => new Date().toISOString().slice(0, 10);
const MAX_POP_MB = 10;

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-b border-slate-200 py-1.5 text-sm last:border-0">
      <span className="w-36 shrink-0 font-semibold text-slate-700">{label}:</span>
      <span className="text-slate-900">{value || "—"}</span>
    </div>
  );
}

/** The uniform order form: learner details, the uniform, size, and the payment with POP. */
export function UniformOrderForm({ student, onDone }: { student: UniformLearner; onDone: (message: string) => void }) {
  const items = useUniformItems();
  const courses = useCourseIds(student);
  const quals = useQualifications();
  const queryClient = useQueryClient();
  const isManagement = useAuth().hasRole("super_admin");

  const [itemId, setItemId] = useState("");
  const [colour, setColour] = useState("");
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [nameOn, setNameOn] = useState(`${student.first_names} ${student.surname}`.trim());
  const [notes, setNotes] = useState("");
  const [pop, setPop] = useState<File | null>(null);
  const [payDate, setPayDate] = useState(today());
  const [method, setMethod] = useState<PaymentMethod>("eft");
  const [reference, setReference] = useState(payReference(student));
  const [code, setCode] = useState("");
  const [onSite, setOnSite] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Already paid for and received (e.g. before the system): no POP, shows as Collected.
  // "no": new order · "ordered": ordered & paid before, not collected yet · "collected": paid and already collected.
  const [before, setBefore] = useState<"no" | "ordered" | "collected">("no");
  const already = before !== "no";
  const learnerFull = `${student.first_names} ${student.surname}`.trim();
  const [byWho, setByWho] = useState<"learner" | "other">("learner");
  const [otherName, setOtherName] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(today());

  const courseIds = courses.data ?? [];
  // The learner's own gender first (from their registration); the others stay orderable, marked.
  const g = (student.gender ?? "").trim().toLowerCase();
  const myGender = g.startsWith("f") ? "female" : g.startsWith("m") ? "male" : null;
  const itemGender = (i: UniformItem) => i.gender ?? (/^female/i.test(i.name) ? "female" : /^male/i.test(i.name) ? "male" : "all");
  const fits = (i: UniformItem) => !myGender || itemGender(i) === "all" || itemGender(i) === myGender;
  const available = useMemo(() => (items.data ?? []).filter((i) => i.active && Number(i.price) > 0 && itemAllowed(i, courseIds))
    .sort((a, b) => Number(fits(b)) - Number(fits(a))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items.data, courseIds, myGender]);
  const item = available.find((i) => i.id === itemId);
  const qty = Math.min(50, Math.max(1, Number(quantity) || 1));
  const unit = item ? itemPrice(item, size) : 0;
  const total = unit * qty;
  const courseNames = courseIds.map((id) => quals.data?.find((q) => q.id === id)?.title).filter(Boolean).join(", ");

  // Colours for this learner's gender (e.g. golf shirt: pink for females, green for males).
  const coloursFor = (i: UniformItem) => i.colours.filter((c) => {
    const cg = i.colour_genders?.[c];
    return !myGender || !cg || cg === "all" || cg === myGender;
  });
  function choose(i: UniformItem) {
    setItemId(i.id);
    const cs = coloursFor(i);
    setColour(cs.length === 1 ? cs[0] : "");
    setSize("");
    setError("");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!item) return setError("Choose the uniform.");
    if (item.colours.length && !colour) return setError("Choose the colour.");
    if (item.sizes.length && !size) return setError("Choose the size.");
    if (item.personalised && !nameOn.trim()) return setError("Type the name to put on the uniform.");
    if (already) return saveAlready();
    if (!pop && !isManagement) return setError("Attach the proof of payment (POP). The order cannot be captured without it.");
    if (isManagement && !code) return setError("Type your management security code.");
    if (!isManagement && onSite && !code) return setError(ON_SITE_NEEDS_CODE);
    if (pop && pop.size > MAX_POP_MB * 1024 * 1024) return setError(`The proof of payment must be smaller than ${MAX_POP_MB} MB.`);
    setSaving(true);
    let popPath: string | null = null;
    if (pop) {
      const ext = pop.name.split(".").pop()?.toLowerCase() || "pdf";
      popPath = `${crypto.randomUUID()}/uniform-pop-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from(POP_BUCKET).upload(popPath, pop, { contentType: pop.type || undefined });
      if (upErr) { setSaving(false); return setError(friendlyError(upErr)); }
    }
    const { data, error } = await supabase.rpc("place_uniform_order", {
      _student_id: student.id, _item_id: item.id, _size: size || null, _colour: colour || null, _quantity: qty,
      _notes: notes.trim() || null,
      _payment: { payment_date: payDate, method, reference: reference.trim() || null, pop_path: popPath },
      _key: code || null,
      _name_on_uniform: item.personalised ? nameOn.trim() : null,
    });
    if (error) { setSaving(false); return setError(friendlyError(error)); }
    const res = (data ?? {}) as { status?: string; order_id?: string };
    const problem = approvalProblem(res.status);
    if (problem) { setSaving(false); setCode(""); return setError(problem); }
    const mail = res.order_id ? await sendUniformEmail(res.order_id) : { ok: false, message: "" };
    setSaving(false);
    ["uniforms", "payments", "approvals", "invoices"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    onDone([
      res.status === "ordered" ? "Order captured and payment recorded." : "Order captured. The payment was sent to Management for approval; the order goes ahead once it is approved.",
      mail.ok ? `The learner was emailed with a tracking link (${mail.message.replace(/^Email sent to /, "").replace(/\.$/, "")}).` : `The learner was not emailed: ${mail.message}`,
    ].join(" "));
  }

  async function saveAlready() {
    if (!item) return;
    const amount = Number(paidAmount || total);
    if (!(amount > 0)) return setError("Type the amount the learner paid.");
    const collected = before === "collected";
    if (!payDate || (collected && !receivedOn)) return setError(collected ? "Type the date paid and the date collected." : "Type the date paid.");
    if (collected && byWho === "other" && otherName.trim().split(/\s+/).length < 2) return setError("Type the name and surname of the person who collected it.");
    if (isManagement && !code) return setError("Type your management security code.");
    if (!isManagement && onSite && !code) return setError(ON_SITE_NEEDS_CODE);
    setSaving(true);
    const { data, error } = await supabase.rpc("record_uniform_received" as never, {
      _student_id: student.id,
      _lines: [{ item_id: item.id, size: size || null, colour: colour || null, quantity: qty, name_on_uniform: item.personalised ? nameOn.trim() : null }],
      _amount: amount, _payment_date: payDate, _received_date: collected ? receivedOn : null, _method: method,
      _notes: notes.trim() || null, _key: code || null,
      _collected_by: collected ? (byWho === "learner" ? `${learnerFull} (learner)` : otherName.trim()) : null,
    } as never);
    setSaving(false);
    if (error) return setError(/record_uniform_received/.test(error.message) ? "Run database update 105 in Supabase first." : friendlyError(error));
    const res = (data ?? {}) as { status?: string };
    const problem = approvalProblem(res.status);
    if (problem) { setCode(""); return setError(problem); }
    ["uniforms", "payments", "approvals", "invoices"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    const shows = collected ? "paid and collected (Collected)" : "paid and ordered (Ordered) – mark it Collected when it is handed out";
    onDone(res.status === "recorded"
      ? `Recorded: the uniform shows as ${shows}. No email was sent to the learner.`
      : `Sent to Management for approval. Once approved, the uniform shows as ${shows}.`);
  }

  if (items.isLoading || courses.isLoading) return <Spinner />;

  return (
    <form onSubmit={save} className="space-y-5 rounded-xl border border-brand-200 bg-white p-5">
      {error && <Alert>{error}</Alert>}

      <div>
        <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-brand-700">Uniform order form</h3>
        <div className="rounded-lg bg-slate-50 px-4 py-2">
          <Row label="Name" value={student.first_names} />
          <Row label="Surname" value={student.surname} />
          <Row label="Course" value={courseNames} />
          <Row label="Contact details" value={[student.phone, student.email].filter(Boolean).join(" · ")} />
          <Row label="Date" value={formatDate(today())} />
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-800">1. Choose the uniform</h3>
        {!available.length ? (
          <Alert tone="gold">No uniforms are available for this learner's course yet. Management sets the items and prices under Uniforms → Items &amp; prices.</Alert>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {available.map((i) => (
              <button type="button" key={i.id} onClick={() => choose(i)}
                className={cn("overflow-hidden rounded-xl border-2 text-left transition", i.id === itemId ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                {colourImage(i, null) && <img src={colourImage(i, null)!} alt={i.name} className="h-40 w-full bg-slate-50 object-contain" />}
                <div className="p-3">
                  <div className="flex items-center gap-1 text-sm font-semibold text-slate-800">{i.id === itemId && <Check className="h-4 w-4 text-brand-700" />}{i.name}</div>
                  <div className="text-xs text-slate-600">{priceText(i)}</div>
                  {!fits(i) && <div className="text-xs text-amber-700">For {itemGender(i)} learners</div>}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {item && (
        <>
          {item.colours.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">2. Colour</h3>
              <div className="flex flex-wrap gap-3">
                {coloursFor(item).map((c) => (
                  <button type="button" key={c} onClick={() => setColour(c)}
                    className={cn("w-36 overflow-hidden rounded-xl border-2 text-center", colour === c ? "border-brand-600 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
                    {colourImage(item, c) && <img src={colourImage(item, c)!} alt={c} className="h-32 w-full bg-slate-50 object-contain" />}
                    <div className="flex items-center justify-center gap-1 py-1.5 text-sm font-medium">{colour === c && <Check className="h-4 w-4 text-brand-700" />}{c}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {item.sizes.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">{item.colours.length ? "3" : "2"}. Size</h3>
              <div className="flex flex-wrap gap-2">
                {item.sizes.map((s) => (
                  <button type="button" key={s} onClick={() => setSize(s)}
                    className={cn("flex h-14 w-14 items-center justify-center rounded-full border-2 text-sm font-bold", size === s ? "border-brand-700 bg-brand-700 text-white" : "border-slate-400 bg-white text-slate-800 hover:border-brand-500")}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {item.personalised && (
              <Field label="Name on the uniform" required className="sm:col-span-2" hint="Each uniform has the learner's own name on it.">
                <Input value={nameOn} maxLength={40} onChange={(e) => setNameOn(e.target.value)} capitalize />
              </Field>
            )}
            <Field label="Quantity" required>
              <Input type="number" min={1} max={50} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
            <Field label="Note" className={item.personalised ? "sm:col-span-3" : "sm:col-span-2"}>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
            </Field>
          </div>

          <div className="rounded-lg bg-brand-50 px-4 py-3 text-sm">
            <div>Price: <strong>{item.sizes.length && !size ? priceText(item) : formatRand(unit)}</strong>{qty > 1 && <> × {qty}</>}</div>
            <div className="text-base">Amount to pay: <strong>{item.sizes.length && !size ? "choose a size" : formatRand(total)}</strong></div>
            {item.order_note && <p className="mt-1 text-red-700"><strong>Please note:</strong> {item.order_note}</p>}
          </div>

          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="mb-2 font-semibold text-slate-800">Was this uniform already ordered before the system?</div>
            <div className="grid gap-2 sm:grid-cols-3">
              {([
                ["no", "No – new order", "Normal order with proof of payment."],
                ["ordered", "Yes – ordered & paid, not collected yet", "Shows as Ordered. Mark it Collected when it is handed out."],
                ["collected", "Yes – ordered, paid and collected", "Shows as Collected, with who collected it."],
              ] as const).map(([v, t, d]) => (
                <label key={v} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-3", before === v ? "border-brand-500 bg-brand-50" : "border-slate-200")}>
                  <input type="radio" name="uniform-before" className="mt-0.5 h-4 w-4 accent-brand-700" checked={before === v} onChange={() => { setBefore(v); setError(""); }} />
                  <span><span className="block font-semibold text-slate-800">{t}</span><span className="text-xs text-slate-600">{d}</span></span>
                </label>
              ))}
            </div>
            {already && <p className="mt-2 text-xs text-slate-500">No proof of payment needed and no email is sent.</p>}
          </div>

          {already ? (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">{before === "collected" ? "What was paid and when it was collected" : "What was paid"}</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Amount paid (R)" required hint={`Price now: ${item.sizes.length && !size ? "choose a size" : formatRand(total)}`}>
                  <Input type="number" min="0.01" step="0.01" value={paidAmount} placeholder={total ? total.toFixed(2) : ""} onChange={(e) => setPaidAmount(e.target.value)} />
                </Field>
                <Field label="Date paid" required><Input type="date" max={today()} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
                {before === "collected" && <Field label="Date collected" required><Input type="date" max={today()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} /></Field>}
                {before === "collected" && (
                  <div className="sm:col-span-3"><CollectedBy learnerName={learnerFull} who={byWho} onWho={setByWho} name={otherName} onName={setOtherName} /></div>
                )}
                <Field label="Method" required>
                  <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                    {Object.entries(PAYMENT_METHOD_LABELS).filter(([v]) => v !== "payfast").map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </Field>
                <div className="sm:col-span-3">
                  <ManagerCodeChoice management={isManagement} onSite={onSite} onSiteChange={setOnSite} code={code} onCodeChange={setCode}
                    sendLabel={`It goes to Management to approve on their Approvals page. Once approved it shows as ${before === "collected" ? "Collected" : "Ordered"}.`} />
                </div>
              </div>
            </div>
          ) : (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">Payment (must be made before the order is captured)</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Proof of payment (POP)" required={!isManagement} className="sm:col-span-3" hint="PDF or photo, up to 10 MB.">
                <Input type="file" accept="application/pdf,image/*" onChange={(e) => setPop(e.target.files?.[0] ?? null)} />
              </Field>
              <Field label="Date paid" required><Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
              <Field label="Method" required>
                <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
              <div className="sm:col-span-3">
                <ManagerCodeChoice management={isManagement} onSite={onSite} onSiteChange={setOnSite} code={code} onCodeChange={setCode}
                  sendLabel="The order is captured now and the payment goes to Management to approve on their Approvals page. You can carry on working." />
              </div>
            </div>
          </div>
          )}
        </>
      )}

      <div className="flex gap-2">
        <Button type="submit" loading={saving} disabled={!item}>{already ? (isManagement || onSite ? (before === "collected" ? "Record as paid and collected" : "Record as ordered and paid") : "Send to Management") : isManagement || onSite ? "Capture order" : "Capture order and send payment to Management"}</Button>
        <Button type="button" variant="outline" onClick={() => onDone("")}>Cancel</Button>
      </div>
    </form>
  );
}

/** Who collected the uniform: the learner, or someone else (name and surname). */
function CollectedBy({ learnerName, who, onWho, name, onName }: {
  learnerName: string; who: "learner" | "other"; onWho: (w: "learner" | "other") => void; name: string; onName: (n: string) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <div className="mb-2 font-semibold text-slate-800">Collected by</div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2"><input type="radio" className="h-4 w-4 accent-brand-700" checked={who === "learner"} onChange={() => onWho("learner")} /> The learner{learnerName ? `: ${learnerName}` : ""}</label>
        <label className="flex items-center gap-2"><input type="radio" className="h-4 w-4 accent-brand-700" checked={who === "other"} onChange={() => onWho("other")} /> Someone else</label>
      </div>
      {who === "other" && <Input className="mt-2 max-w-sm" value={name} onChange={(e) => onName(e.target.value)} placeholder="Name and surname of the person" autoFocus />}
    </div>
  );
}

/** Buttons to move an order along: ready, collected, cancel. The learner is emailed. */
export function UniformOrderActions({ order, learnerName = "" }: { order: UniformOrder; learnerName?: string }) {
  const queryClient = useQueryClient();
  const isManagement = useAuth().hasRole("super_admin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [byWho, setByWho] = useState<"learner" | "other">("learner");
  const [otherName, setOtherName] = useState("");

  async function markCollected() {
    if (byWho === "other" && otherName.trim().split(/\s+/).length < 2) return setError("Type the name and surname of the person who collected it.");
    setBusy(true);
    setError("");
    const by = byWho === "learner" ? `${learnerName || "Learner"} (learner)` : otherName.trim();
    const { error } = await supabase.from("uniform_orders").update({ status: "collected", collected_by_name: by } as never).eq("id", order.id);
    setBusy(false);
    if (error) return setError(/collected_by_name/.test(error.message) ? "Run database update 105 in Supabase first." : friendlyError(error));
    setCollecting(false);
    ["uniforms", "payments", "approvals"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  }

  async function setStatus(status: UniformStatus, cancel_reason?: string) {
    setBusy(true);
    setError("");
    setInfo("");
    const { error } = await supabase.from("uniform_orders").update({ status, cancel_reason: cancel_reason ?? null }).eq("id", order.id);
    if (error) { setBusy(false); return setError(friendlyError(error)); }
    setCancelling(false);
    if (status === "ready" || status === "cancelled") {
      const r = await sendUniformEmail(order.id);
      setInfo(r.ok ? "Learner emailed." : `Not emailed: ${r.message}`);
    }
    setBusy(false);
    ["uniforms", "payments", "approvals"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  }

  async function email() {
    setBusy(true);
    setError("");
    const r = await sendUniformEmail(order.id);
    setBusy(false);
    setInfo(r.ok ? r.message : `Not emailed: ${r.message}`);
  }

  // A paid order (ordered / ready / collected) can only be cancelled with Management's approval.
  const paid = order.status === "ordered" || order.status === "ready" || order.status === "collected";
  const waitingList = usePendingUniformCancels();
  const waiting = (waitingList.data ?? []).find((r) => r.target_id === order.id);
  const [askCancel, setAskCancel] = useState(false);

  async function cancelWaiting() {
    if (!waiting || !confirm("Cancel the request to Management?")) return;
    const { error } = await supabase.rpc("decide_action_request", { _request_id: waiting.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
  }

  const cancelDialog = (
    <ApprovalDialog
      open={askCancel}
      title="Cancel uniform order"
      description={<>Cancel {order.item_name}{order.size ? ` size ${order.size}` : ""} ({formatRand(order.total)}). This order has been paid, so cancelling it needs Management. The amount comes off the learner’s account once it is cancelled.</>}
      reasonLabel="Reason for cancelling"
      reasonRequired
      code={isManagement ? "required" : "optional"}
      confirmLabel="Cancel order now"
      danger
      onClose={() => setAskCancel(false)}
      onSubmit={async ({ reason, code }) => {
        if (code && !isManagement && order.status !== "ordered") return "Only Management can cancel an order that is ready or collected. Choose “No – manager is not here” to send it to Management.";
        const r = await requestAction("uniform_cancel", order.id, { reason }, code);
        if (r.problem) return r.problem;
        if (r.status === "pending") setInfo(SENT_TO_MANAGEMENT);
        else {
          const m = await sendUniformEmail(order.id);
          setInfo(m.ok ? "Order cancelled. Learner emailed." : `Order cancelled. Not emailed: ${m.message}`);
        }
        ["uniforms", "payments", "approvals"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
        return null;
      }}
    />
  );

  if (collecting) {
    return (
      <div className="mt-2 space-y-2">
        <CollectedBy learnerName={learnerName} who={byWho} onWho={setByWho} name={otherName} onName={setOtherName} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="gold" loading={busy} onClick={markCollected}>Save as collected</Button>
          <Button size="sm" variant="ghost" onClick={() => { setCollecting(false); setError(""); }}>Back</Button>
          {error && <span className="text-xs text-red-700">{error}</span>}
        </div>
      </div>
    );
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
      {order.status === "awaiting_payment" && <span className="text-xs text-slate-500">Waiting for Management to approve the payment (Approvals).</span>}
      {order.status === "ordered" && <Button size="sm" variant="outline" loading={busy} onClick={() => setStatus("ready")}>Mark ready</Button>}
      {(order.status === "ordered" || order.status === "ready") && <Button size="sm" variant="gold" loading={busy} onClick={() => { setCollecting(true); setError(""); }}>Mark collected</Button>}
      {order.status === "ready" && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ordered")}>Back to ordered</Button>}
      {order.status === "awaiting_payment" && (
        <Button size="sm" variant="ghost" className="text-red-700" onClick={() => { setReason(""); setCancelling(true); }}>Cancel…</Button>
      )}
      {paid && (waiting
        ? <span className="text-xs text-gold-800">Cancel request waiting for Management · <button className="font-semibold underline" onClick={cancelWaiting}>withdraw</button></span>
        : <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setAskCancel(true)}>Cancel…</Button>)}
      {isManagement && order.status === "cancelled" && order.payment_request_id === null && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ordered")}>Re-open</Button>}
      {isManagement && order.status === "collected" && <Button size="sm" variant="ghost" loading={busy} onClick={() => setStatus("ready")}>Undo collected</Button>}
      <Button size="sm" variant="ghost" loading={busy} onClick={email} title="Email the learner the order and tracking link"><Mail className="h-3.5 w-3.5" /> Email learner</Button>
      {error && <span className="text-xs text-red-700">{error}</span>}
      {info && <span className="text-xs text-slate-600">{info}</span>}
      {cancelDialog}
    </div>
  );
}

/** Cancel requests for uniform orders that are waiting for Management. */
function usePendingUniformCancels() {
  return useQuery({
    queryKey: ["approvals", "uniform-cancels"],
    queryFn: async () => {
      const { data, error } = await supabase.from("action_requests").select("id, target_id").eq("kind", "uniform_cancel").eq("status", "pending");
      if (error) return [] as Pick<ActionRequest, "id" | "target_id">[];
      return data as Pick<ActionRequest, "id" | "target_id">[];
    },
  });
}

export function UniformOrderLine({ order }: { order: UniformOrder }) {
  const st = UNIFORM_STATUS[order.status];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-800">{order.item_name}</span>
        {order.colour && <span className="text-sm text-slate-600">{order.colour}</span>}
        {order.size && <span className="text-sm text-slate-600">size {order.size}</span>}
        {order.quantity > 1 && <span className="text-sm text-slate-600">× {order.quantity}</span>}
        <Badge tone={st.tone}>{st.label}</Badge>
        {order.received_before && <Badge tone="slate">Paid &amp; received before the system</Badge>}
        {order.status === "collected" && order.collected_by_name && <Badge tone="green">Collected by {order.collected_by_name}</Badge>}
      </div>
      <div className="text-xs text-slate-500">
        {order.status === "cancelled" ? <s>{formatRand(order.total)}</s> : formatRand(order.total)} · ordered {formatDate(order.created_at)}
        {order.name_on_uniform && ` · name: ${order.name_on_uniform}`}
        {order.collected_at && ` · ${order.received_before ? "received" : "collected"} ${formatDate(order.received_on ?? order.collected_at)}`}
        {order.cancel_reason && ` · cancelled: ${order.cancel_reason}`}
        {order.notes && ` · ${order.notes}`}
      </div>
    </div>
  );
}

const STEPS: { key: UniformStatus; label: string }[] = [
  { key: "awaiting_payment", label: "Order captured" },
  { key: "ordered", label: "Payment approved – ordered" },
  { key: "ready", label: "Ready to collect" },
  { key: "collected", label: "Collected" },
];

/** Progress of one order, for the learner. */
export function UniformTracker({ status, cancelReason }: { status: UniformStatus; cancelReason?: string | null }) {
  if (status === "cancelled") return <Alert tone="red">This order was cancelled{cancelReason ? `: ${cancelReason}` : "."}</Alert>;
  const at = STEPS.findIndex((s) => s.key === status);
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {STEPS.map((s, i) => (
        <li key={s.key} className="flex items-center gap-2">
          <span className={cn("flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold",
            i < at || status === "collected" ? "bg-brand-700 text-white" : i === at ? "bg-gold-400 text-brand-950" : "bg-slate-200 text-slate-500")}>
            {i < at || status === "collected" ? <Check className="h-3 w-3" /> : i + 1}
          </span>
          <span className={cn(i <= at ? "font-semibold text-slate-800" : "text-slate-500")}>{s.label}</span>
          {i < STEPS.length - 1 && <span className="text-slate-300">→</span>}
        </li>
      ))}
    </ol>
  );
}

/** Uniforms on the learner file (staff) or in the learner's own portal. */
export function UniformsPanel({ student, editable }: { student: UniformLearner; editable: boolean }) {
  const orders = useUniformOrders(student.id);
  const account = useUniformAccount(student.id);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const list = orders.data ?? [];
  const acc = account.data;

  if (!editable && !orders.isLoading && !list.length) return null;

  return (
    <Card>
      <CardHeader title="Uniforms"
        description={editable ? "Uniform orders. Payment with POP is captured on the order form." : "Your uniform orders. Follow each order here."}
        action={editable && !adding && <Button size="sm" variant="gold" onClick={() => { setAdding(true); setNotice(""); }}><Plus className="h-4 w-4" /> Order uniform</Button>} />
      {notice && <div className="px-5 pt-4"><Alert tone="green">{notice}</Alert></div>}
      {acc && Number(acc.charged) > 0 && (
        <div className="grid grid-cols-3 gap-3 border-b border-slate-100 px-5 py-3 text-sm">
          <div><div className="text-xs text-slate-500">Uniform total</div><div className="font-semibold">{formatRand(acc.charged)}</div></div>
          <div><div className="text-xs text-slate-500">Paid</div><div className="font-semibold">{formatRand(acc.paid)}</div></div>
          <div><div className="text-xs text-slate-500">Outstanding</div><div className={Number(acc.outstanding) > 0 ? "font-semibold text-red-700" : "font-semibold text-brand-800"}>{formatRand(acc.outstanding)}</div></div>
        </div>
      )}
      {adding && <div className="p-5"><UniformOrderForm student={student} onDone={(m) => { setAdding(false); setNotice(m); }} /></div>}
      {orders.isLoading ? <Spinner /> : !list.length ? (
        !adding && <p className="flex items-center gap-2 px-5 py-4 text-sm text-slate-500"><Shirt className="h-4 w-4" /> No uniform orders yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {list.map((o) => (
            <li key={o.id} className="space-y-2 px-5 py-3">
              <UniformOrderLine order={o} />
              {!editable && <UniformTracker status={o.status} cancelReason={o.cancel_reason} />}
              {editable && <UniformOrderActions order={o} learnerName={`${student.first_names} ${student.surname}`.trim()} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}


