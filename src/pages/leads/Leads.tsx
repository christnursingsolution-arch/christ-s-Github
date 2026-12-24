import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, MessageCircle, Phone, Plus, Search, Target } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { BarList, StatTile } from "@/components/charts";
import { useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { cn, formatDate, friendlyError } from "@/lib/utils";
import { OnlineLinks } from "./OnlineLinks";
import { followUpState, LEAD_SOURCES, LEAD_STATUS, OPEN_STATUSES, today, whatsappLink, type Lead, type LeadStatus } from "./leadData";

type Tab = "follow" | "open" | LeadStatus | "all";

export function useLeads() {
  return useQuery({
    queryKey: ["leads"],
    queryFn: async () => {
      const out: Lead[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("leads").select("*").order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        out.push(...((data ?? []) as Lead[]));
        if ((data ?? []).length < 1000) return out;
      }
    },
  });
}

/** Everyone who showed interest in a course, until they enrol (or we lose them). */
export default function Leads() {
  const leads = useLeads();
  const quals = useQualifications();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("follow");
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [course, setCourse] = useState("");
  const [adding, setAdding] = useState(false);
  const [links, setLinks] = useState(false);

  const all = leads.data ?? [];
  const courseName = (l: Lead) => quals.data?.find((q) => q.id === l.qualification_id)?.title ?? l.course_text ?? "";
  const due = all.filter((l) => { const f = followUpState(l); return f === "overdue" || f === "today" || (l.status === "new" && !l.next_follow_up); });
  const month = today().slice(0, 7);
  const thisMonth = all.filter((l) => l.created_at.slice(0, 7) === month);
  const enrolledMonth = thisMonth.filter((l) => l.status === "enrolled").length;

  const tabs: { key: Tab; label: string; n: number }[] = [
    { key: "follow", label: "To follow up now", n: due.length },
    { key: "open", label: "Still open", n: all.filter((l) => OPEN_STATUSES.includes(l.status)).length },
    ...(["applied", "enrolled", "lost"] as LeadStatus[]).map((s) => ({ key: s as Tab, label: LEAD_STATUS[s].label, n: all.filter((l) => l.status === s).length })),
    { key: "all", label: "All", n: all.length },
  ];

  const rows = (tab === "follow" ? due : tab === "open" ? all.filter((l) => OPEN_STATUSES.includes(l.status)) : tab === "all" ? all : all.filter((l) => l.status === tab))
    .filter((l) => !source || l.source === source)
    .filter((l) => !course || l.qualification_id === course)
    .filter((l) => {
      const t = search.trim().toLowerCase();
      return !t || [l.name, l.phone, l.email, l.course_text].some((v) => v?.toLowerCase().includes(t));
    });
  if (tab === "follow") rows.sort((a, b) => (a.next_follow_up ?? "").localeCompare(b.next_follow_up ?? ""));

  const bySource = useMemo(() => {
    const m = new Map<string, { n: number; won: number }>();
    for (const l of all) { const e = m.get(l.source) ?? { n: 0, won: 0 }; e.n++; if (l.status === "enrolled") e.won++; m.set(l.source, e); }
    return [...m].map(([k, e]) => ({ label: LEAD_SOURCES[k] ?? k, value: e.n, hint: `${e.won} enrolled` })).sort((a, b) => b.value - a.value);
  }, [all]);

  return (
    <div>
      <PageHeader title="Leads" description="Everyone who asked about a course: walk-ins, calls, WhatsApp, Facebook and the website. Follow up until they apply and enrol."
        actions={<>
          <Link to="/funding" className="inline-flex h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-brand-800 hover:bg-brand-50">Funding & sponsors</Link>
          <Button variant="gold" onClick={() => setLinks(true)}><Globe className="h-4 w-4" /> Get leads online</Button>
          <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add lead</Button>
        </>} />
      {leads.error && <div className="mb-4"><Alert>{friendlyError(leads.error)}</Alert></div>}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Follow up now" value={String(due.length)} tone={due.length ? "warn" : undefined} note="Due today, overdue or never contacted" />
        <StatTile label="Still open" value={String(all.filter((l) => OPEN_STATUSES.includes(l.status)).length)} note="New, contacted or interested" />
        <StatTile label="New leads this month" value={String(thisMonth.length)} note={`${thisMonth.filter((l) => l.status === "applied" || l.status === "enrolled").length} applied so far`} />
        <StatTile label="Enrolled from this month" value={String(enrolledMonth)} note={thisMonth.length ? `${Math.round((enrolledMonth / thisMonth.length) * 100)}% of this month's leads` : "No leads yet this month"} />
      </div>

      {links && <OnlineLinks onClose={() => setLinks(false)} />}
      {adding && <AddLead onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); navigate(`/leads/${id}`); }} />}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                {t.label} ({t.n})
              </button>
            ))}
          </div>
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <Input className="pl-9" placeholder="Name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <Select value={source} onChange={(e) => setSource(e.target.value)}><option value="">All sources</option>{Object.entries(LEAD_SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select value={course} onChange={(e) => setCourse(e.target.value)}><option value="">All courses</option>{(quals.data ?? []).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}</Select>
          </div>
          {leads.isLoading ? <Spinner /> : rows.length === 0 ? (
            <EmptyState icon={<Target className="h-8 w-8" />} title={tab === "follow" ? "Nobody to follow up right now" : "No leads here"} description="Press “Add lead” when someone asks about a course." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {rows.map((l) => {
                const f = followUpState(l);
                return (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/leads/${l.id}`} className="font-semibold text-brand-800 hover:underline">{l.name}</Link>
                        <Badge tone={LEAD_STATUS[l.status].tone}>{LEAD_STATUS[l.status].label}</Badge>
                        {f === "overdue" && <Badge tone="red">Follow-up overdue ({formatDate(l.next_follow_up)})</Badge>}
                        {f === "today" && <Badge tone="gold">Follow up today</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {courseName(l) || "Course not known"} · {LEAD_SOURCES[l.source] ?? l.source}{l.campaign ? ` (${l.campaign})` : ""} · added {formatDate(l.created_at)}
                        {l.last_contact_at ? ` · last contact ${formatDate(l.last_contact_at)}` : " · not contacted yet"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {l.phone && <a href={`tel:${l.phone}`} title={`Call ${l.phone}`} className="rounded-lg p-2 text-slate-600 hover:bg-brand-50"><Phone className="h-4 w-4" /></a>}
                      {l.phone && <a href={whatsappLink(l.phone)} target="_blank" rel="noreferrer" title="WhatsApp" className="rounded-lg p-2 text-green-700 hover:bg-brand-50"><MessageCircle className="h-4 w-4" /></a>}
                      <Button size="sm" variant="outline" onClick={() => navigate(`/leads/${l.id}`)}>Open</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card className="h-fit p-5">
          <CardHeader title="Where leads come from" description="All leads, with how many enrolled." />
          <BarList data={bySource} empty="No leads yet." />
        </Card>
      </div>
    </div>
  );
}

function AddLead({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const quals = useQualifications();
  const leads = useLeads();
  const [f, setF] = useState({ name: "", phone: "", email: "", qualification_id: "", course_text: "", source: "walk_in", next_follow_up: today(), notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const key = (p: string) => p.replace(/\D/g, "").slice(-9);
  const twin = f.phone.replace(/\D/g, "").length >= 9 ? leads.data?.find((l) => l.phone && key(l.phone) === key(f.phone)) : undefined;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError("Type the person's name.");
    if (!f.phone.trim() && !f.email.trim()) return setError("Type a phone number or email so you can follow up.");
    setBusy(true); setError(null);
    const { data, error } = await supabase.from("leads").insert({
      name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null, qualification_id: f.qualification_id || null,
      course_text: f.course_text.trim() || null, source: f.source, next_follow_up: f.next_follow_up || null, notes: f.notes.trim() || null,
    } as never).select("id").single();
    setBusy(false);
    if (error) return setError(friendlyError(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
    onSaved((data as { id: string }).id);
  }

  return (
    <Card className="mb-6 border-brand-200 p-5">
      <CardHeader title="Add a lead" description="Someone who asked about studying with us." />
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Name and surname" required><Input capitalize value={f.name} onChange={(e) => set("name")(e.target.value)} autoFocus /></Field>
        <Field label="Phone / WhatsApp"><Input inputMode="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} placeholder="082 123 4567" /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} /></Field>
        <Field label="Course they want"><Select value={f.qualification_id} onChange={(e) => set("qualification_id")(e.target.value)}>
          <option value="">Not sure yet</option>{(quals.data ?? []).filter((q) => q.is_active).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}</Select></Field>
        <Field label="How did they hear about us?"><Select value={f.source} onChange={(e) => set("source")(e.target.value)}>
          {Object.entries(LEAD_SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Follow up on"><Input type="date" value={f.next_follow_up} onChange={(e) => set("next_follow_up")(e.target.value)} /></Field>
        <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea rows={2} value={f.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="e.g. Wants the February intake, asked about payment plans" /></Field>
        {twin && <div className="sm:col-span-2 lg:col-span-3"><Alert tone="gold">This phone number is already a lead: <Link to={`/leads/${twin.id}`} className="font-semibold underline">{twin.name}</Link> ({LEAD_STATUS[twin.status].label}).</Alert></div>}
        {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
          <Button type="submit" loading={busy}>Save lead</Button>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
