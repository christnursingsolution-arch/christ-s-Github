import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, FileText, Mail, MessageCircle, Phone, Send, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useQualifications } from "@/hooks/useReferenceData";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { formatDate, formatDateTime, friendlyError } from "@/lib/utils";
import {
  ACTIVITY_KINDS, applyMessage, followUpState, LEAD_SOURCES, LEAD_STATUS, LOST_REASONS, whatsappLink,
  type Lead, type LeadActivity, type LeadStatus,
} from "./leadData";

export default function LeadDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const lead = useQuery({
    queryKey: ["lead", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("leads").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Lead | null;
    },
  });
  const timeline = useQuery({
    queryKey: ["lead-activities", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("lead_activities").select("*").eq("lead_id", id!).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as LeadActivity[];
    },
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["lead", id] });
    qc.invalidateQueries({ queryKey: ["lead-activities", id] });
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["nav-badges"] });
  };
  const [error, setError] = useState<string | null>(null);

  if (lead.isLoading) return <Spinner />;
  if (!lead.data) return <Alert>{lead.error ? friendlyError(lead.error) : "This lead was not found."}</Alert>;
  const l = lead.data;
  const f = followUpState(l);

  /** Opening WhatsApp / a call is also written on the timeline. */
  async function logQuick(kind: LeadActivity["kind"], note: string) {
    await supabase.from("lead_activities").insert({ lead_id: l.id, kind, note } as never);
    refresh();
  }

  async function remove() {
    if (!confirm(`Delete the lead "${l.name}" and its timeline? This can't be undone.`)) return;
    const { error } = await supabase.from("leads").delete().eq("id", l.id);
    if (error) return setError(friendlyError(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
    navigate("/leads");
  }

  return (
    <div>
      <PageHeader title={l.name}
        description={`${LEAD_SOURCES[l.source] ?? l.source}${l.campaign ? ` (${l.campaign})` : ""}${l.consent_at ? " · agreed to be contacted (POPIA)" : ""} · added ${formatDate(l.created_at)}${l.last_contact_at ? ` · last contact ${formatDateTime(l.last_contact_at)}` : " · not contacted yet"}`}
        actions={<div className="flex flex-wrap items-center gap-2">
          <Badge tone={LEAD_STATUS[l.status].tone}>{LEAD_STATUS[l.status].label}</Badge>
          {f === "overdue" && <Badge tone="red">Follow-up overdue</Badge>}
          {f === "today" && <Badge tone="gold">Follow up today</Badge>}
          {hasRole("super_admin") && <Button size="sm" variant="ghost" onClick={remove}><Trash2 className="h-4 w-4 text-red-600" /> Delete</Button>}
        </div>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Contact" />
            <div className="flex flex-wrap gap-2">
              {l.phone && <a href={`tel:${l.phone}`} onClick={() => logQuick("call", "Phoned")}><Button variant="outline"><Phone className="h-4 w-4" /> Call {l.phone}</Button></a>}
              {l.phone && <a href={whatsappLink(l.phone)} target="_blank" rel="noreferrer" onClick={() => logQuick("whatsapp", "Opened WhatsApp chat")}><Button variant="outline"><MessageCircle className="h-4 w-4 text-green-700" /> WhatsApp</Button></a>}
              {l.phone && <a href={whatsappLink(l.phone, applyMessage(l.name))} target="_blank" rel="noreferrer" onClick={() => logQuick("whatsapp", "Sent the application link on WhatsApp")}><Button><Send className="h-4 w-4" /> Send application link</Button></a>}
              {l.email && <a href={`mailto:${l.email}?subject=${encodeURIComponent("Studying at Christ Nursing Solution Academy")}&body=${encodeURIComponent(applyMessage(l.name))}`} onClick={() => logQuick("email", "Emailed the application link")}><Button variant="outline"><Mail className="h-4 w-4" /> Email</Button></a>}
              {l.application_id && <Link to={`/admissions/${l.application_id}`}><Button variant="outline"><FileText className="h-4 w-4" /> Open their application</Button></Link>}
            </div>
            {!l.phone && !l.email && <p className="text-sm text-slate-500">No phone or email yet. Add one under Details.</p>}
          </Card>

          <LogContact lead={l} onSaved={refresh} />

          <Card className="p-5">
            <CardHeader title="Timeline" description="Every call, message, visit and change, newest first." />
            {timeline.isLoading ? <Spinner /> : (timeline.data ?? []).length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
              <ol className="space-y-3">
                {(timeline.data ?? []).map((a) => (
                  <li key={a.id} className="border-l-2 border-brand-200 pl-3 text-sm">
                    <div className="text-xs text-slate-500">{formatDateTime(a.created_at)} · {a.kind === "status" ? "Change" : ACTIVITY_KINDS[a.kind]} · {a.created_by_name ?? "System"}</div>
                    <div className={a.kind === "status" ? "text-slate-600" : "text-slate-900"}>{a.note}</div>
                  </li>
                ))}
                <li className="border-l-2 border-slate-200 pl-3 text-sm">
                  <div className="text-xs text-slate-500">{formatDateTime(l.created_at)}</div>
                  <div className="text-slate-600">Lead added ({LEAD_SOURCES[l.source] ?? l.source}){l.website_enquiry_id ? " from the website enquiry form" : l.consent_at ? " – filled in by the person online" : ""}</div>
                </li>
              </ol>
            )}
          </Card>
        </div>
        <Details lead={l} onSaved={refresh} />
      </div>
    </div>
  );
}

function LogContact({ lead, onSaved }: { lead: Lead; onSaved: () => void }) {
  const [kind, setKind] = useState<Exclude<LeadActivity["kind"], "status">>("call");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) return setError("Write what was said.");
    setBusy(true); setError(null);
    const { error } = await supabase.from("lead_activities").insert({ lead_id: lead.id, kind, note: note.trim() } as never);
    if (!error && next) await supabase.from("leads").update({ next_follow_up: next } as never).eq("id", lead.id);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setNote(""); setNext("");
    onSaved();
  }
  return (
    <Card className="p-5">
      <CardHeader title="Write down a contact" description="What happened when you spoke to them, and when to try again." />
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <Field label="How"><Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {Object.entries(ACTIVITY_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="What was said"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Will bring her ID and matric on Monday" /></Field>
        <Field label="Next follow-up">
          <Input type="date" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          {[1, 3, 7].map((d) => (
            <Button key={d} type="button" size="sm" variant="ghost" onClick={() => { const t = new Date(); t.setDate(t.getDate() + d); setNext(t.toLocaleDateString("en-CA")); }}>
              <CalendarClock className="h-4 w-4" /> In {d} day{d === 1 ? "" : "s"}
            </Button>
          ))}
        </div>
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <div className="sm:col-span-2"><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Card>
  );
}

function Details({ lead, onSaved }: { lead: Lead; onSaved: () => void }) {
  const quals = useQualifications();
  const init = () => ({
    name: lead.name, phone: lead.phone ?? "", email: lead.email ?? "", qualification_id: lead.qualification_id ?? "", course_text: lead.course_text ?? "",
    source: lead.source, status: lead.status, lost_reason: lead.lost_reason ?? "", next_follow_up: lead.next_follow_up ?? "", notes: lead.notes ?? "",
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [lead]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (k: keyof ReturnType<typeof init>) => (v: string) => { setSaved(false); setF((p) => ({ ...p, [k]: v })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError("The name can't be empty.");
    if (f.status === "lost" && !f.lost_reason.trim()) return setError("Choose why we lost this lead.");
    setBusy(true); setError(null);
    const { error } = await supabase.from("leads").update({
      name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null, qualification_id: f.qualification_id || null,
      course_text: f.course_text.trim() || null, source: f.source, status: f.status, lost_reason: f.status === "lost" ? f.lost_reason.trim() : null,
      next_follow_up: f.status === "lost" || f.status === "enrolled" ? null : f.next_follow_up || null, notes: f.notes.trim() || null,
    } as never).eq("id", lead.id);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setSaved(true);
    onSaved();
  }

  return (
    <Card className="h-fit p-5">
      <CardHeader title="Details" />
      <form onSubmit={save} className="space-y-3">
        <Field label="Status"><Select value={f.status} onChange={(e) => set("status")(e.target.value)}>
          {(Object.keys(LEAD_STATUS) as LeadStatus[]).map((s) => <option key={s} value={s}>{LEAD_STATUS[s].label} – {LEAD_STATUS[s].hint}</option>)}</Select></Field>
        {f.status === "lost" && <Field label="Why lost?" required><Select value={f.lost_reason} onChange={(e) => set("lost_reason")(e.target.value)}>
          <option value="">Choose…</option>{LOST_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>}
        {f.status !== "lost" && f.status !== "enrolled" && <Field label="Next follow-up"><Input type="date" value={f.next_follow_up} onChange={(e) => set("next_follow_up")(e.target.value)} /></Field>}
        <Field label="Name and surname" required><Input value={f.name} onChange={(e) => set("name")(e.target.value)} /></Field>
        <Field label="Phone / WhatsApp"><Input inputMode="tel" value={f.phone} onChange={(e) => set("phone")(e.target.value)} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} /></Field>
        <Field label="Course they want"><Select value={f.qualification_id} onChange={(e) => set("qualification_id")(e.target.value)}>
          <option value="">Not sure yet</option>{(quals.data ?? []).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}</Select></Field>
        {f.course_text && <Field label="What they asked about"><Input value={f.course_text} onChange={(e) => set("course_text")(e.target.value)} /></Field>}
        <Field label="How they heard about us"><Select value={f.source} onChange={(e) => set("source")(e.target.value)}>
          {Object.entries(LEAD_SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Notes"><Textarea rows={3} value={f.notes} onChange={(e) => set("notes")(e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        {saved && <Alert tone="green">Saved.</Alert>}
        <Button type="submit" loading={busy}>Save details</Button>
      </form>
    </Card>
  );
}
