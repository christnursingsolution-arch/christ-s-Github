import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, History as HistoryIcon, Printer } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, type BadgeTone } from "@/components/ui";
import { ACTION_LABELS, HISTORY_CATEGORIES, ITEM_TYPES, logActivity, usePrintLog, type ActivityAction } from "@/lib/activity";
import { supabase } from "@/lib/supabase";
import { formatDate } from "@/lib/utils";

interface Row {
  id: string;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  action: ActivityAction;
  item_type: string;
  item_id: string | null;
  item_label: string;
  details: string | null;
  category: string | null;
}

const LIMIT = 5000;
const ACTION_TONE: Record<ActivityAction, BadgeTone> = {
  print: "gold", download: "blue", export: "slate", create: "blue", submit: "gold", request: "gold", record: "green",
  approve: "green", reject: "red", cancel: "slate", register: "green", status: "blue", delete: "red", send: "green",
};
const PLURAL: Record<string, string> = {
  invoice: "invoices", payslip: "payslips", learner_document: "learner documents", application_document: "applicant documents",
  staff_document: "staff documents", compliance_document: "compliance documents", practical_document: "practical documents",
  timetable: "timetables", marksheet: "mark sheets", logbook: "logbooks", compliance_report: "compliance reports", history: "history reports", student_card: "student cards", enrolment_letter: "enrolment letters",
  payment: "payments", uniform_order: "uniform orders", uniform_item: "uniform items", application: "applications", learner: "learners",
  learner_course: "second courses", learner_request: "learner requests", portal_access: "portal registrations",
  quotation: "quotations", email: "emails", sms: "SMS messages", whatsapp: "WhatsApp messages", signed_form: "signed forms",
  class_list: "class lists", attendance_report: "attendance reports", money_report: "money reports",
};
const VERB: Record<ActivityAction, string> = {
  print: "printed", download: "opened", export: "exported", create: "captured", submit: "sent for approval / received", request: "requested",
  record: "done with the code", approve: "approved", reject: "rejected", cancel: "cancelled", register: "registered", status: "updated", delete: "deleted", send: "sent",
};
const categoryOf = (r: Row) => r.category || "prints";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const who = (r: Row) => r.user_name || r.user_email || "Unknown person";
const time = (s: string) => new Date(s).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });

export default function History() {
  const [params] = useSearchParams();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(iso(new Date()));
  const [person, setPerson] = useState("");
  const [action, setAction] = useState("");
  const [type, setType] = useState("");
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [category, setCategory] = useState(params.get("category") ?? "");

  const log = useQuery({
    queryKey: ["activity_log", from, to],
    queryFn: async () => {
      const end = new Date(to + "T00:00:00");
      end.setDate(end.getDate() + 1);
      const { data, error } = await supabase.from("activity_log").select("*")
        .gte("created_at", new Date(from + "T00:00:00").toISOString()).lt("created_at", end.toISOString())
        .order("created_at", { ascending: false }).limit(LIMIT);
      if (error) throw error;
      return data as Row[];
    },
  });

  const all = log.data ?? [];
  const people = useMemo(() => [...new Map(all.map((r) => [r.user_id ?? who(r), who(r)])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) =>
      (!category || categoryOf(r) === category) &&
      (!person || (r.user_id ?? who(r)) === person) && (!action || r.action === action) && (!type || r.item_type === type) &&
      (!q || `${r.item_label} ${who(r)} ${r.user_email ?? ""}`.toLowerCase().includes(q)));
  }, [all, category, person, action, type, search]);
  const perCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of all) m.set(categoryOf(r), (m.get(categoryOf(r)) ?? 0) + 1);
    return m;
  }, [all]);

  // Who did what: per person, how many of each kind.
  const summary = useMemo(() => {
    const m = new Map<string, { name: string; total: number; counts: Map<string, number> }>();
    for (const r of rows) {
      const k = r.user_id ?? who(r);
      const e = m.get(k) ?? { name: who(r), total: 0, counts: new Map() };
      e.total++;
      const c = `${r.action}|${r.item_type}`;
      e.counts.set(c, (e.counts.get(c) ?? 0) + 1);
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [rows]);

  const period = `${formatDate(from)} – ${formatDate(to)}`;
  const filterText = [
    category && (HISTORY_CATEGORIES[category] ?? category),
    person && `person: ${people.find(([k]) => k === person)?.[1]}`, action && ACTION_LABELS[action as ActivityAction].toLowerCase(),
    type && (ITEM_TYPES[type] ?? type).toLowerCase(), search.trim() && `“${search.trim()}”`,
  ].filter(Boolean).join(" · ");
  usePrintLog({ type: "history", id: null, label: `History ${period}${filterText ? ` (${filterText})` : ""}` });

  function downloadCsv() {
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      ["Date", "Time", "Category", "Person", "Email", "Action", "Type", "Item", "Details"].map(cell).join(","),
      ...rows.map((r) => [iso(new Date(r.created_at)), time(r.created_at), HISTORY_CATEGORIES[categoryOf(r)] ?? categoryOf(r), who(r), r.user_email, ACTION_LABELS[r.action] ?? r.action, ITEM_TYPES[r.item_type] ?? r.item_type, r.item_label, r.details].map(cell).join(",")),
    ];
    // The BOM makes Excel read the file as UTF-8 (names with accents, the "–" sign).
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `history-${from}-to-${to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    logActivity("export", "history", null, `History ${period}${filterText ? ` (${filterText})` : ""}`, `${rows.length} rows`);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="History" description="Everything that was done, by whom and when: uniform orders, payments, applications, registrations, approvals, prints and downloads."
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={downloadCsv} disabled={!rows.length}><Download className="h-4 w-4" /> Download for Excel</Button>
            <Button variant="gold" onClick={() => window.print()} disabled={!rows.length}><Printer className="h-4 w-4" /> Print</Button>
          </div>
        } />
      <p className="hidden text-sm text-slate-600 print:block">{period}{filterText ? ` · ${filterText}` : ""} · {rows.length} entries · printed {formatDate(iso(new Date()))}</p>

      <div className="flex flex-wrap gap-2 print:hidden">
        {[["", "Everything"], ...Object.entries(HISTORY_CATEGORIES)].map(([k, l]) => (
          <button key={k} onClick={() => setCategory(k)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${category === k ? "bg-brand-800 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-brand-50"}`}>
            {l}{k ? ` (${perCategory.get(k) ?? 0})` : ` (${all.length})`}
          </button>
        ))}
      </div>

      <Card className="print:hidden">
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-6">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
          <Field label="Person">
            <Select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Everyone</option>
              {people.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </Select>
          </Field>
          <Field label="What happened">
            <Select value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">Everything</option>
              {(Object.keys(ACTION_LABELS) as ActivityAction[]).map((a) => <option key={a} value={a}>{ACTION_LABELS[a]}</option>)}
            </Select>
          </Field>
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(ITEM_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Search"><Input placeholder="Invoice number, name…" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">Quick:</span>
          {[["Today", 0], ["Last 7 days", 7], ["Last 30 days", 30], ["Last 12 months", 365]].map(([l, n]) => (
            <button key={l} className="font-medium text-brand-700 hover:underline" onClick={() => { setFrom(daysAgo(n as number)); setTo(iso(new Date())); }}>{l}</button>
          ))}
          <button className="ml-auto text-slate-500 hover:underline" onClick={() => { setCategory(""); setPerson(""); setAction(""); setType(""); setSearch(""); }}>Clear filters</button>
        </div>
      </Card>

      {log.isLoading ? <Spinner label="Loading history…" />
        : log.error ? <Alert>{/activity_log/.test((log.error as Error).message) ? "Run migration 031 in Supabase first (see the README)." : (log.error as Error).message}</Alert>
        : !rows.length ? <EmptyState icon={<HistoryIcon className="h-6 w-6" />} title="Nothing in this period" description={all.length ? "Nothing matches the filters." : "Everything done in the system shows here from now on."} />
        : (
          <>
            {all.length >= LIMIT && <Alert tone="gold">Only the latest {LIMIT.toLocaleString("en-ZA")} entries are shown – choose a shorter period to see everything.</Alert>}
            <Card className="break-inside-avoid">
              <CardHeader title="Who did what" description={`${period} · ${rows.length} ${rows.length === 1 ? "entry" : "entries"}`} />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                    <tr><th className="px-4 py-2">Person</th><th className="px-4 py-2">Details</th><th className="px-4 py-2 text-right">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.map((p) => (
                      <tr key={p.name} className="align-top">
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{p.name}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {[...p.counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
                            const [act, t] = k.split("|");
                            return <span key={k} className="mr-3 inline-block"><strong className="text-slate-800">{n}</strong> {n === 1 ? (ITEM_TYPES[t] ?? t).toLowerCase() : PLURAL[t] ?? t} {VERB[act as ActivityAction] ?? act}</span>;
                          })}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold">{p.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <CardHeader title="Everything, newest first" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                    <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">Category</th><th className="px-4 py-2">What</th><th className="px-4 py-2">Item</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => (
                      <tr key={r.id} className="break-inside-avoid">
                        <td className="whitespace-nowrap px-4 py-2 text-slate-500">{formatDate(r.created_at)} {time(r.created_at)}</td>
                        <td className="whitespace-nowrap px-4 py-2 font-medium text-slate-800" title={r.user_email ?? ""}>{who(r)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-slate-600">{HISTORY_CATEGORIES[categoryOf(r)] ?? categoryOf(r)}</td>
                        <td className="whitespace-nowrap px-4 py-2"><Badge tone={ACTION_TONE[r.action] ?? "slate"}>{ACTION_LABELS[r.action] ?? r.action}</Badge></td>
                        <td className="min-w-[22rem] px-4 py-2 text-slate-800">
                          <span className="text-xs text-slate-500">{ITEM_TYPES[r.item_type] ?? r.item_type}: </span>{r.item_label}
                          {r.details && <div className="text-xs text-slate-500">{r.details}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
    </div>
  );
}
