import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, ExternalLink, FileText, HandCoins, Pencil, Plus, Search } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { StatTile } from "@/components/charts";
import { supabase } from "@/lib/supabase";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";

type Kind = "opportunity" | "sponsor";
interface Funding {
  id: string; kind: Kind; name: string; funder_type: string; website: string | null;
  what_is_funded: string | null; who_qualifies: string | null; documents_needed: string | null;
  usual_open_month: number | null; opens_on: string | null; closes_on: string | null; follow_up_on: string | null;
  status: string; amount_requested: number | null; amount_awarded: number | null; learners_funded: number | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null; notes: string | null; last_checked: string | null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TYPES: Record<string, string> = { seta: "SETA", government: "Government", employer: "Company / employer", foundation: "Foundation / CSI", other: "Other" };
const STATUS: Record<Kind, Record<string, { label: string; tone: "slate" | "gold" | "blue" | "green" | "red" }>> = {
  opportunity: {
    watching: { label: "Watching – not open yet", tone: "slate" }, open: { label: "Open – apply", tone: "gold" }, preparing: { label: "Preparing documents", tone: "blue" },
    applied: { label: "Applied – waiting", tone: "blue" }, approved: { label: "Approved", tone: "green" }, declined: { label: "Not successful", tone: "red" }, closed: { label: "Closed", tone: "slate" },
  },
  sponsor: {
    to_contact: { label: "To contact", tone: "slate" }, contacted: { label: "Contacted", tone: "blue" }, meeting: { label: "Meeting set", tone: "gold" },
    proposal: { label: "Proposal sent", tone: "blue" }, agreed: { label: "Agreed – sponsoring", tone: "green" }, declined: { label: "Said no", tone: "red" },
  },
};
const DONE = ["applied", "approved", "declined", "closed", "agreed"];
const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

/** The same rules as funding_alerts() in the database. */
function alertOf(f: Funding): { text: string; tone: "red" | "gold" | "blue" } | null {
  if (DONE.includes(f.status)) return null;
  const t = todayIso();
  if (f.closes_on && f.closes_on >= t && f.closes_on <= addDays(7)) return { text: f.closes_on === t ? "Closes TODAY – apply now" : `Closes ${formatDate(f.closes_on)} – apply now`, tone: "red" };
  if (f.opens_on && f.opens_on <= t && (!f.closes_on || f.closes_on >= t)) return { text: `Open now${f.closes_on ? ` – apply by ${formatDate(f.closes_on)}` : ""}`, tone: "gold" };
  if (f.opens_on && f.opens_on > t && f.opens_on <= addDays(14)) return { text: `Opens ${formatDate(f.opens_on)} – get the documents ready`, tone: "blue" };
  if (f.follow_up_on && f.follow_up_on <= t) return { text: "Follow up today", tone: "gold" };
  const month = new Date().getMonth() + 1;
  if (f.usual_open_month === month && (!f.last_checked || f.last_checked < t.slice(0, 8) + "01") && (!f.opens_on || f.opens_on < t.slice(0, 4) + "-01-01"))
    return { text: "Usually opens this month – check the website", tone: "blue" };
  return null;
}

/** Funding & sponsors: where to apply for funding for learners, companies that could sponsor them, and alerts when something opens. */
export default function FundingPage() {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>("opportunity");
  const [find, setFind] = useState("");
  const [edit, setEdit] = useState<Funding | "new" | null>(null);
  const list = useQuery({
    queryKey: ["funding"],
    queryFn: async () => {
      const { data, error } = await supabase.from("funding_opportunities").select("*").order("name");
      if (error) throw error;
      return (data ?? []) as Funding[];
    },
  });
  const all = list.data ?? [];
  const alerts = all.map((f) => ({ f, a: alertOf(f) })).filter((x) => x.a);
  const rows = useMemo(() => all.filter((f) => f.kind === kind)
    .filter((f) => !find.trim() || `${f.name} ${f.notes ?? ""} ${f.contact_name ?? ""}`.toLowerCase().includes(find.trim().toLowerCase()))
    .sort((a, b) => Number(!!alertOf(b)) - Number(!!alertOf(a))), [all, kind, find]);
  const funded = all.reduce((n, f) => n + Number(f.amount_awarded ?? 0), 0);
  const learners = all.reduce((n, f) => n + Number(f.learners_funded ?? 0), 0);

  async function checked(f: Funding) {
    await supabase.from("funding_opportunities").update({ last_checked: todayIso(), updated_at: new Date().toISOString() } as never).eq("id", f.id);
    queryClient.invalidateQueries({ queryKey: ["funding"] });
  }

  return (
    <div>
      <PageHeader title="Funding & sponsors" description="Where to apply for funding for learners who cannot afford their fees, and companies that could sponsor them. The bell tells you when something opens, closes soon, usually opens this month, or needs a follow-up."
        actions={<>
          <Link to="/funding/proposal" className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-brand-800 hover:bg-brand-50"><FileText className="h-4 w-4" /> Letters to companies</Link>
          <Button onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> Add</Button>
        </>} />
      {list.error ? <Alert>{/funding_opportunities/.test((list.error as Error).message) ? "Run database update 133 in Supabase first." : friendlyError(list.error)}</Alert> : null}
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <StatTile label="Needs attention" value={String(alerts.length)} tone={alerts.length ? "warn" : undefined} note="Open, closing, expected or follow-up" />
        <StatTile label="Applied – waiting" value={String(all.filter((f) => f.status === "applied" || f.status === "proposal").length)} />
        <StatTile label="Funding received" value={formatRand(funded)} note={`${all.filter((f) => f.status === "approved" || f.status === "agreed").length} approved / agreed`} />
        <StatTile label="Learners funded" value={String(learners)} />
      </div>
      {alerts.length > 0 && (
        <Card className="mb-4">
          <CardHeader title="Needs attention now" />
          <ul className="divide-y divide-slate-100">
            {alerts.map(({ f, a }) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                <BellRing className="h-4 w-4 text-amber-600" />
                <Badge tone={a!.tone}>{a!.text}</Badge>
                <button className="font-medium text-brand-800 hover:underline" onClick={() => setEdit(f)}>{f.name}</button>
                <span className="ml-auto flex gap-2">
                  {f.website && <a href={f.website} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand-700 underline">Website</a>}
                  {a!.text.startsWith("Usually") && <button className="text-xs text-slate-600 underline" onClick={() => checked(f)}>I checked – not open yet</button>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {([["opportunity", "Funding to apply for"], ["sponsor", "Companies to approach"]] as const).map(([v, l]) => (
            <button key={v} onClick={() => setKind(v)} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${kind === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{l} ({all.filter((f) => f.kind === v).length})</button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" />
        </div>
      </div>
      {list.isLoading ? <Spinner /> : !rows.length ? (
        <EmptyState icon={<HandCoins className="h-6 w-6" />} title="Nothing here yet" description="Press Add to add a funder or a company." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {rows.map((f) => {
            const a = alertOf(f);
            const st = STATUS[f.kind][f.status] ?? { label: f.status, tone: "slate" as const };
            return (
              <Card key={f.id} className="p-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-brand-900">{f.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge>{TYPES[f.funder_type] ?? f.funder_type}</Badge>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {a && <Badge tone={a.tone}>{a.text}</Badge>}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setEdit(f)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                </div>
                <dl className="mt-2 space-y-1 text-sm text-slate-700">
                  {f.what_is_funded && <div><dt className="inline font-medium">Funds: </dt><dd className="inline">{f.what_is_funded}</dd></div>}
                  {f.who_qualifies && <div><dt className="inline font-medium">Who can apply: </dt><dd className="inline">{f.who_qualifies}</dd></div>}
                  <div className="text-xs text-slate-500">
                    {f.opens_on || f.closes_on ? <>Window: {f.opens_on ? formatDate(f.opens_on) : "?"} – {f.closes_on ? formatDate(f.closes_on) : "?"}</> : f.usual_open_month ? <>Usually opens in {MONTHS[f.usual_open_month - 1]}</> : f.kind === "opportunity" ? "Dates not known yet" : null}
                    {f.follow_up_on && <> · Follow up {formatDate(f.follow_up_on)}</>}
                    {f.last_checked && <> · Last checked {formatDate(f.last_checked)}</>}
                  </div>
                  {(f.amount_awarded || f.learners_funded) ? <div className="text-xs font-semibold text-green-700">{f.amount_awarded ? formatRand(f.amount_awarded) : ""}{f.learners_funded ? ` · ${f.learners_funded} learners` : ""}</div> : null}
                  {f.contact_name && <div className="text-xs">Contact: {f.contact_name}{f.contact_phone ? ` · ${f.contact_phone}` : ""}{f.contact_email ? ` · ${f.contact_email}` : ""}</div>}
                  {f.notes && <div className="whitespace-pre-wrap text-xs text-slate-600">{f.notes}</div>}
                </dl>
                <div className="mt-2 flex flex-wrap gap-3">
                  {f.website && <a href={f.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 underline"><ExternalLink className="h-3 w-3" /> Website</a>}
                  {f.kind === "sponsor" && <Link to={`/funding/proposal?f=${f.id}${["to_contact", "contacted"].includes(f.status) ? "" : "&m=proposal"}`} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 underline"><FileText className="h-3 w-3" /> {["to_contact", "contacted"].includes(f.status) ? "First letter" : "Proposal letter"}</Link>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <p className="mt-4 text-xs text-slate-500">Websites are not checked automatically. When a funder announces its dates, open it, press Edit and type the opening and closing dates – the bell then reminds you while it is open and a week before it closes. Only share a learner's details with a funder or company if the learner agreed in writing (POPIA).</p>
      {edit && <EditFunding item={edit === "new" ? null : edit} kind={kind} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EditFunding({ item, kind, onClose }: { item: Funding | null; kind: Kind; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState<Funding>(item ?? {
    id: "", kind, name: "", funder_type: kind === "sponsor" ? "employer" : "seta", website: null, what_is_funded: null, who_qualifies: null, documents_needed: null,
    usual_open_month: null, opens_on: null, closes_on: null, follow_up_on: null, status: kind === "sponsor" ? "to_contact" : "watching",
    amount_requested: null, amount_awarded: null, learners_funded: null, contact_name: null, contact_email: null, contact_phone: null, notes: null, last_checked: null,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const s = (k: keyof Funding) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value === "" ? null : e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!v.name.trim()) return setErr("Type a name.");
    setBusy(true); setErr(null);
    const { id, ...rest } = v;
    const row = { ...rest, name: v.name.trim(), usual_open_month: v.usual_open_month ? Number(v.usual_open_month) : null,
      amount_requested: v.amount_requested ? Number(v.amount_requested) : null, amount_awarded: v.amount_awarded ? Number(v.amount_awarded) : null,
      learners_funded: v.learners_funded ? Number(v.learners_funded) : null, updated_at: new Date().toISOString() };
    const { error } = id ? await supabase.from("funding_opportunities").update(row as never).eq("id", id) : await supabase.from("funding_opportunities").insert(row as never);
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["funding"] });
    void supabase.rpc("funding_notify");
    onClose();
  }
  async function remove() {
    if (!item || !confirm(`Remove “${item.name}”?`)) return;
    const { error } = await supabase.from("funding_opportunities").delete().eq("id", item.id);
    if (error) return setErr(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["funding"] });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-8" onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-2xl bg-white shadow-xl">
        <div className="border-b border-slate-100 px-5 py-3 text-lg font-semibold text-brand-900">{item ? "Edit" : "Add"} – {v.kind === "sponsor" ? "company to approach" : "funding to apply for"}</div>
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          {err && <div className="sm:col-span-2"><Alert>{err}</Alert></div>}
          <Field label="Name" required><Input value={v.name} onChange={s("name")} /></Field>
          <Field label="What is it"><Select value={v.kind} onChange={(e) => setV((x) => ({ ...x, kind: e.target.value as Kind, status: e.target.value === "sponsor" ? "to_contact" : "watching" }))}>
            <option value="opportunity">Funding to apply for</option><option value="sponsor">Company to approach</option>
          </Select></Field>
          <Field label="Type"><Select value={v.funder_type} onChange={s("funder_type")}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Status"><Select value={v.status} onChange={s("status")}>{Object.entries(STATUS[v.kind]).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</Select></Field>
          <Field label="Website"><Input value={v.website ?? ""} onChange={s("website")} placeholder="https://" /></Field>
          {v.kind === "opportunity" ? (
            <Field label="Usually opens in" hint="The bell reminds you to check the website that month."><Select value={v.usual_open_month ?? ""} onChange={s("usual_open_month")}>
              <option value="">Not known</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select></Field>
          ) : <Field label="Follow up on"><Input type="date" value={v.follow_up_on ?? ""} onChange={s("follow_up_on")} /></Field>}
          {v.kind === "opportunity" && <>
            <Field label="Opens on" hint="When the funder announces it."><Input type="date" value={v.opens_on ?? ""} onChange={s("opens_on")} /></Field>
            <Field label="Closes on (deadline)"><Input type="date" value={v.closes_on ?? ""} onChange={s("closes_on")} /></Field>
            <Field label="Follow up on"><Input type="date" value={v.follow_up_on ?? ""} onChange={s("follow_up_on")} /></Field>
          </>}
          <Field label="Amount asked (R)"><Input type="number" min={0} value={v.amount_requested ?? ""} onChange={s("amount_requested")} /></Field>
          <Field label="Amount received / agreed (R)"><Input type="number" min={0} value={v.amount_awarded ?? ""} onChange={s("amount_awarded")} /></Field>
          <Field label="Learners funded"><Input type="number" min={0} value={v.learners_funded ?? ""} onChange={s("learners_funded")} /></Field>
          <Field label="Contact person"><Input value={v.contact_name ?? ""} onChange={s("contact_name")} /></Field>
          <Field label="Contact phone"><Input value={v.contact_phone ?? ""} onChange={s("contact_phone")} /></Field>
          <Field label="Contact email"><Input type="email" value={v.contact_email ?? ""} onChange={s("contact_email")} /></Field>
          <div className="sm:col-span-2"><Field label="What it funds"><Textarea rows={2} value={v.what_is_funded ?? ""} onChange={s("what_is_funded")} /></Field></div>
          <div className="sm:col-span-2"><Field label="Who can apply"><Textarea rows={2} value={v.who_qualifies ?? ""} onChange={s("who_qualifies")} /></Field></div>
          <div className="sm:col-span-2"><Field label="Documents needed"><Textarea rows={2} value={v.documents_needed ?? ""} onChange={s("documents_needed")} /></Field></div>
          <div className="sm:col-span-2"><Field label="Notes"><Textarea rows={3} value={v.notes ?? ""} onChange={s("notes")} /></Field></div>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3">
          <Button type="submit" loading={busy}>Save</Button>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          {item && <Button type="button" variant="outline" className="ml-auto text-red-700" onClick={remove}>Remove</Button>}
        </div>
      </form>
    </div>
  );
}
