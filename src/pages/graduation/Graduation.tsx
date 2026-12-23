import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CalendarDays, CheckCircle2, Download, GraduationCap, Plus, RefreshCw, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";

const RUN_128 = "Run database update 128 (graduation) in Supabase first – see the README – then refresh this page.";
const err = (e: unknown) => (/graduat|ceremon|certificate/.test((e as Error)?.message ?? "") && /exist|schema cache|function/.test((e as Error)?.message ?? "") ? RUN_128 : friendlyError(e));

interface Check {
  student_id: string; student_number: string; name: string; group_id: string | null; group_name: string | null; course: string | null;
  student_status: string; attendance_pct: number | null; min_attendance: number;
  km_done: number; km_req: number | null; pm_done: number; pm_req: number | null; wm_done: number; wm_req: number | null;
  total_done: number; total_req: number | null; not_yet_competent: number; docs_outstanding: number;
  fees_owing: number; fees_overdue: number; problems: string[]; ready: boolean;
  graduate_id: string | null; graduate_status: string | null; certificate_number: string | null;
}
interface Ceremony { id: string; title: string; ceremony_date: string; venue: string | null; fee: number; notes: string | null }
interface Graduate {
  id: string; student_id: string; ceremony_id: string | null; status: "approved" | "graduated"; certificate_number: string | null;
  certificate_status: "preparing" | "ready" | "collected"; collected_at: string | null; collected_by_name: string | null;
  attending: boolean | null; fee_paid: boolean; override_reason: string | null; notes: string | null; approved_at: string; graduated_at: string | null;
  students: { first_names: string; surname: string; student_number: string; phone: string | null; email: string | null } | null;
  qualifications: { title: string } | null;
}
interface Replacement {
  id: string; graduate_id: string; reason: string; fee: number; fee_paid: boolean; status: "requested" | "printed" | "collected" | "declined";
  new_certificate_number: string | null; created_at: string;
}

const CERT: Record<Graduate["certificate_status"], { label: string; tone: "gold" | "blue" | "green" }> = {
  preparing: { label: "Being prepared", tone: "gold" }, ready: { label: "Ready to collect", tone: "blue" }, collected: { label: "Collected", tone: "green" },
};
const REPL: Record<Replacement["status"], { label: string; tone: "gold" | "blue" | "green" | "red" }> = {
  requested: { label: "Requested", tone: "gold" }, printed: { label: "Printed – ready", tone: "blue" }, collected: { label: "Collected", tone: "green" }, declined: { label: "Declined", tone: "red" },
};
const hrs = (n: number) => (Math.round(Number(n) * 10) / 10).toString().replace(".", ",");

function useCeremonies() {
  return useQuery({
    queryKey: ["graduation_ceremonies"],
    queryFn: async () => {
      const { data, error } = await supabase.from("graduation_ceremonies" as never).select("*").order("ceremony_date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Ceremony[];
    },
  });
}
function useGraduates() {
  return useQuery({
    queryKey: ["graduates"],
    queryFn: async () => {
      const { data, error } = await supabase.from("graduates" as never)
        .select("*, students(first_names, surname, student_number, phone, email), qualifications(title)").order("certificate_number");
      if (error) throw error;
      return (data ?? []) as unknown as Graduate[];
    },
  });
}

/** Graduation (Management): who is ready, graduates and certificates, ceremonies, replacement certificates. */
export default function Graduation() {
  const [tab, setTab] = useState<"check" | "graduates" | "ceremonies" | "replacements">("check");
  return (
    <div>
      <PageHeader title="Graduation" description="Check who is ready to graduate, approve graduates (each gets a certificate number), plan the ceremony and follow every certificate until it is collected." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {([["check", "1. Who is ready?"], ["graduates", "2. Graduates & certificates"], ["ceremonies", "Ceremonies"], ["replacements", "Replacement certificates"]] as const).map(([v, label]) => (
          <button key={v} onClick={() => setTab(v)} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${tab === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{label}</button>
        ))}
      </div>
      {tab === "check" && <ReadyCheck onApproved={() => setTab("graduates")} />}
      {tab === "graduates" && <Graduates />}
      {tab === "ceremonies" && <Ceremonies />}
      {tab === "replacements" && <Replacements />}
    </div>
  );
}

// ------------------------------------------------------------------ 1. who is ready
function ReadyCheck({ onApproved }: { onApproved: () => void }) {
  const groups = useGroups();
  const ceremonies = useCeremonies();
  const queryClient = useQueryClient();
  const [groupId, setGroupId] = useState("");
  const [show, setShow] = useState<"all" | "ready" | "not">("all");
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ceremonyId, setCeremonyId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const check = useQuery({
    queryKey: ["graduation_check", groupId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("graduation_check" as never, { _group_id: groupId || null } as never);
      if (error) throw error;
      return (data ?? []) as unknown as Check[];
    },
  });
  const all = check.data ?? [];
  const rows = all.filter((r) => (show === "all" || (show === "ready" ? r.ready : !r.ready))
    && (!find.trim() || `${r.name} ${r.student_number}`.toLowerCase().includes(find.trim().toLowerCase())));
  const choosable = rows.filter((r) => !r.graduate_id);
  const chosen = all.filter((r) => picked.has(r.student_id) && !r.graduate_id);
  const notReady = chosen.filter((r) => !r.ready);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function approve() {
    setMsg(null);
    if (!chosen.length) return setMsg({ ok: false, text: "Tick the learners to approve first." });
    if (notReady.length && !reason.trim()) return setMsg({ ok: false, text: `${notReady.length} of the ticked learners are not ready. Type the reason they may graduate anyway, or untick them.` });
    setBusy(true);
    const { data, error } = await supabase.rpc("approve_graduates" as never, { _student_ids: chosen.map((r) => r.student_id), _ceremony_id: ceremonyId || null, _override_reason: reason.trim() || null } as never);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: err(error) });
    setPicked(new Set()); setReason("");
    setMsg({ ok: true, text: `${data} learner${data === 1 ? "" : "s"} approved for graduation, each with a certificate number.` });
    queryClient.invalidateQueries({ queryKey: ["graduation_check"] });
    queryClient.invalidateQueries({ queryKey: ["graduates"] });
    setTimeout(onApproved, 1500);
  }

  function downloadCsv() {
    const head = ["Student number", "Name", "Class", "Course", "Ready", "Attendance %", "KM done", "KM required", "PM done", "PM required", "WM done", "WM required", "Not yet competent", "Documents outstanding", "Fees owing", "What is missing", "Certificate number"];
    const lines = rows.map((r) => [r.student_number, r.name, r.group_name ?? "", r.course ?? "", r.ready ? "Yes" : "No", r.attendance_pct ?? "", r.km_done, r.km_req ?? "", r.pm_done, r.pm_req ?? "", r.wm_done, r.wm_req ?? "", r.not_yet_competent, r.docs_outstanding, Number(r.fees_owing).toFixed(2), r.problems.join("; "), r.certificate_number ?? ""]);
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = "Graduation check.csv"; a.click();
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 p-4 sm:grid-cols-4">
          <Field label="Class"><Select value={groupId} onChange={(e) => { setGroupId(e.target.value); setPicked(new Set()); }}>
            <option value="">All classes</option>
            {(groups.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select></Field>
          <Field label="Show"><Select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="all">Everyone</option><option value="ready">Ready to graduate</option><option value="not">Not ready yet</option>
          </Select></Field>
          <Field label="Search"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or student number" /></Field>
          <div className="flex items-end gap-2">
            <Button variant="outline" onClick={() => check.refetch()}><RefreshCw className="h-4 w-4" /> Check again</Button>
            <Button variant="outline" onClick={downloadCsv} disabled={!rows.length}><Download className="h-4 w-4" /> Excel</Button>
          </div>
        </div>
        <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
          Ready = attendance at least the minimum, all required knowledge / practical / work-experience hours done, no result still “not yet competent”, all required documents received and no fees owing.
        </p>
      </Card>

      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}

      {check.isLoading ? <Spinner /> : check.error ? <Alert>{err(check.error)}</Alert> : !rows.length ? (
        <EmptyState icon={<GraduationCap className="h-6 w-6" />} title="Nobody to show" description="Choose another class or show everyone." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <span><strong className="text-brand-800">{all.filter((r) => r.ready && !r.graduate_id).length}</strong> ready · <strong className="text-red-700">{all.filter((r) => !r.ready && !r.graduate_id).length}</strong> not ready · <strong>{all.filter((r) => r.graduate_id).length}</strong> already approved</span>
            {choosable.length > 0 && <button className="font-semibold text-brand-700 underline" onClick={() => setPicked(new Set(choosable.filter((r) => r.ready).map((r) => r.student_id)))}>Tick everyone who is ready</button>}
          </div>
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.student_id} className={`rounded-xl border bg-white p-3 ${r.graduate_id ? "border-brand-200 bg-brand-50/40" : r.ready ? "border-brand-200" : "border-slate-200"}`}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 h-5 w-5 accent-brand-700" disabled={Boolean(r.graduate_id)} checked={picked.has(r.student_id)} onChange={() => toggle(r.student_id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/students/${r.student_id}`} className="font-semibold text-brand-800 hover:underline" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
                      <span className="text-xs text-slate-500">{r.student_number}{r.group_name ? ` · ${r.group_name}` : ""}</span>
                      {r.graduate_id ? <Badge tone="green">{r.graduate_status === "graduated" ? "Graduated" : "Approved"} · {r.certificate_number}</Badge>
                        : r.ready ? <Badge tone="green"><CheckCircle2 className="mr-1 inline h-3 w-3" />Ready</Badge> : <Badge tone="red"><XCircle className="mr-1 inline h-3 w-3" />Not ready</Badge>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
                      <span>Attendance: <strong>{r.attendance_pct == null ? "—" : `${r.attendance_pct}%`}</strong></span>
                      {r.km_req ? <span>KM: {hrs(r.km_done)}/{hrs(r.km_req)} h</span> : null}
                      {r.pm_req ? <span>PM: {hrs(r.pm_done)}/{hrs(r.pm_req)} h</span> : null}
                      {r.wm_req ? <span>WM: {hrs(r.wm_done)}/{hrs(r.wm_req)} h</span> : null}
                      <span>Fees owing: <strong className={Number(r.fees_owing) > 0 ? "text-red-700" : ""}>{formatRand(r.fees_owing)}</strong></span>
                    </div>
                    {!r.ready && !r.graduate_id && r.problems.length > 0 && (
                      <ul className="mt-1 list-inside list-disc text-xs text-red-700">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul>
                    )}
                  </div>
                </label>
              </li>
            ))}
          </ul>

          <Card className={chosen.length ? "sticky bottom-2 z-10 shadow-lg" : ""}>
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <div className="text-sm sm:col-span-3"><strong>{chosen.length}</strong> ticked{notReady.length ? <span className="text-red-700"> · {notReady.length} not ready</span> : null}</div>
              <Field label="Ceremony (optional – can be set later)"><Select value={ceremonyId} onChange={(e) => setCeremonyId(e.target.value)}>
                <option value="">– Not yet –</option>
                {(ceremonies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.title} · {formatDate(c.ceremony_date)}</option>)}
              </Select></Field>
              {notReady.length > 0 && <Field label="Reason to approve learners who are not ready" required className="sm:col-span-2">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Fees arrangement agreed with Management" />
              </Field>}
              <div className="flex items-end sm:col-span-3"><Button variant="gold" loading={busy} onClick={approve} disabled={!chosen.length}><Award className="h-4 w-4" /> Approve for graduation</Button></div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. graduates & certificates
function Graduates() {
  const graduates = useGraduates();
  const ceremonies = useCeremonies();
  const queryClient = useQueryClient();
  const [ceremonyId, setCeremonyId] = useState("");
  const [cert, setCert] = useState("");
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cer = useMemo(() => new Map((ceremonies.data ?? []).map((c) => [c.id, c])), [ceremonies.data]);

  const rows = (graduates.data ?? []).filter((g) => (!ceremonyId || (ceremonyId === "none" ? !g.ceremony_id : g.ceremony_id === ceremonyId))
    && (!cert || g.certificate_status === cert)
    && (!find.trim() || `${g.students?.first_names} ${g.students?.surname} ${g.students?.student_number} ${g.certificate_number}`.toLowerCase().includes(find.trim().toLowerCase())));

  async function save(id: string, patch: Record<string, unknown>) {
    setMsg(null);
    const { error } = await supabase.from("graduates" as never).update({ ...patch, updated_at: new Date().toISOString() } as never).eq("id", id);
    if (error) return setMsg({ ok: false, text: err(error) });
    queryClient.invalidateQueries({ queryKey: ["graduates"] });
  }
  async function setCertStatus(g: Graduate, v: Graduate["certificate_status"]) {
    if (v === "collected") {
      const who = prompt(`Who collected the certificate of ${g.students?.first_names} ${g.students?.surname}?\n\nType their full name (the learner, or the person they sent with written permission):`, `${g.students?.first_names ?? ""} ${g.students?.surname ?? ""}`.trim());
      if (!who?.trim()) return;
      return save(g.id, { certificate_status: v, collected_by_name: who.trim(), collected_at: new Date().toISOString() });
    }
    return save(g.id, { certificate_status: v, collected_by_name: null, collected_at: null });
  }
  async function markGraduated() {
    const ids = [...picked].filter((id) => rows.find((g) => g.id === id && g.status !== "graduated"));
    if (!ids.length) return setMsg({ ok: false, text: "Tick the approved graduates first." });
    if (!confirm(`Mark ${ids.length} learner${ids.length === 1 ? "" : "s"} as graduated?\n\nTheir learner file becomes "Completed" and their course is closed as Graduated.`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("mark_graduated" as never, { _graduate_ids: ids } as never);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: err(error) });
    setPicked(new Set());
    setMsg({ ok: true, text: `${data} learner${data === 1 ? "" : "s"} marked as graduated.` });
    queryClient.invalidateQueries();
  }
  async function remove(g: Graduate) {
    if (!confirm(`Remove ${g.students?.first_names} ${g.students?.surname} from the graduates?\n\nCertificate number ${g.certificate_number} will not be used again.`)) return;
    const { error } = await supabase.from("graduates" as never).delete().eq("id", g.id);
    if (error) return setMsg({ ok: false, text: err(error) });
    queryClient.invalidateQueries({ queryKey: ["graduates"] }); queryClient.invalidateQueries({ queryKey: ["graduation_check"] });
  }
  function downloadCsv() {
    const head = ["Certificate number", "Student number", "Name", "Course", "Ceremony", "Ceremony date", "Status", "Attending", "Graduation fee paid", "Certificate", "Collected by", "Collected on", "Phone", "Email", "Approved with reason"];
    const lines = rows.map((g) => { const c = g.ceremony_id ? cer.get(g.ceremony_id) : undefined; return [g.certificate_number ?? "", g.students?.student_number ?? "", `${g.students?.first_names ?? ""} ${g.students?.surname ?? ""}`, g.qualifications?.title ?? "", c?.title ?? "", c ? c.ceremony_date : "", g.status === "graduated" ? "Graduated" : "Approved", g.attending == null ? "" : g.attending ? "Yes" : "No", g.fee_paid ? "Yes" : "No", CERT[g.certificate_status].label, g.collected_by_name ?? "", g.collected_at ? g.collected_at.slice(0, 10) : "", g.students?.phone ?? "", g.students?.email ?? "", g.override_reason ?? ""]; });
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = "Graduates.csv"; a.click();
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 p-4 sm:grid-cols-4">
          <Field label="Ceremony"><Select value={ceremonyId} onChange={(e) => setCeremonyId(e.target.value)}>
            <option value="">All</option><option value="none">No ceremony yet</option>
            {(ceremonies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.title} · {formatDate(c.ceremony_date)}</option>)}
          </Select></Field>
          <Field label="Certificate"><Select value={cert} onChange={(e) => setCert(e.target.value)}>
            <option value="">All</option>{Object.entries(CERT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select></Field>
          <Field label="Search"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name, student or certificate number" /></Field>
          <div className="flex items-end"><Button variant="outline" onClick={downloadCsv} disabled={!rows.length}><Download className="h-4 w-4" /> Excel list</Button></div>
        </div>
      </Card>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      {graduates.isLoading ? <Spinner /> : graduates.error ? <Alert>{err(graduates.error)}</Alert> : !rows.length ? (
        <EmptyState icon={<Award className="h-6 w-6" />} title="No graduates yet" description="Approve learners under “1. Who is ready?” – they appear here with their certificate number." />
      ) : (
        <>
          <ul className="space-y-2">
            {rows.map((g) => {
              const c = g.ceremony_id ? cer.get(g.ceremony_id) : undefined;
              return (
                <li key={g.id} className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" className="mt-1 h-5 w-5 accent-brand-700" disabled={g.status === "graduated"} checked={picked.has(g.id)}
                      onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/students/${g.student_id}`} className="font-semibold text-brand-800 hover:underline">{g.students?.first_names} {g.students?.surname}</Link>
                        <span className="text-xs text-slate-500">{g.students?.student_number} · {g.qualifications?.title}</span>
                        <Badge tone="slate">Certificate {g.certificate_number}</Badge>
                        <Badge tone={g.status === "graduated" ? "green" : "blue"}>{g.status === "graduated" ? `Graduated ${g.graduated_at ? formatDate(g.graduated_at) : ""}` : "Approved"}</Badge>
                        <Badge tone={CERT[g.certificate_status].tone}>{CERT[g.certificate_status].label}</Badge>
                      </div>
                      {g.override_reason && <div className="mt-1 text-xs text-gold-700">Approved with reason: {g.override_reason}</div>}
                      {g.certificate_status === "collected" && <div className="mt-1 text-xs text-slate-600">Collected by {g.collected_by_name} on {g.collected_at ? formatDate(g.collected_at) : ""}</div>}
                      <div className="mt-2 grid gap-2 sm:grid-cols-4">
                        <Select value={g.ceremony_id ?? ""} onChange={(e) => save(g.id, { ceremony_id: e.target.value || null })} aria-label="Ceremony">
                          <option value="">– No ceremony yet –</option>
                          {(ceremonies.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.title} · {formatDate(x.ceremony_date)}</option>)}
                        </Select>
                        <Select value={g.attending == null ? "" : g.attending ? "yes" : "no"} onChange={(e) => save(g.id, { attending: e.target.value === "" ? null : e.target.value === "yes" })} aria-label="Attending the ceremony">
                          <option value="">Attending? (not known)</option><option value="yes">Attending the ceremony</option><option value="no">Not attending</option>
                        </Select>
                        <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                          <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={g.fee_paid} onChange={(e) => save(g.id, { fee_paid: e.target.checked })} />
                          Graduation fee paid{c && Number(c.fee) > 0 ? ` (${formatRand(c.fee)})` : ""}
                        </label>
                        <Select value={g.certificate_status} onChange={(e) => setCertStatus(g, e.target.value as Graduate["certificate_status"])} aria-label="Certificate">
                          {Object.entries(CERT).map(([k, v]) => <option key={k} value={k}>Certificate: {v.label}</option>)}
                        </Select>
                      </div>
                      {g.status !== "graduated" && <button className="mt-2 text-xs text-red-600 underline" onClick={() => remove(g)}>Remove from graduates</button>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <Card className={picked.size ? "sticky bottom-2 z-10 shadow-lg" : ""}>
            <div className="flex flex-wrap items-center gap-3 p-4">
              <span className="text-sm"><strong>{picked.size}</strong> ticked</span>
              <Button variant="gold" loading={busy} onClick={markGraduated} disabled={!picked.size}><GraduationCap className="h-4 w-4" /> Mark as graduated</Button>
              <span className="text-xs text-slate-500">After the ceremony: their learner file becomes “Completed”.</span>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ ceremonies
function Ceremonies() {
  const ceremonies = useCeremonies();
  const graduates = useGraduates();
  const queryClient = useQueryClient();
  const blank = { title: "", ceremony_date: "", venue: "", fee: "0", notes: "" };
  const [form, setForm] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setMsg(null);
    if (!form.title.trim() || !form.ceremony_date) return setMsg({ ok: false, text: "Type a name and choose the date." });
    const row = { title: form.title.trim(), ceremony_date: form.ceremony_date, venue: form.venue.trim() || null, fee: Number(form.fee || 0), notes: form.notes.trim() || null };
    const { error } = editId
      ? await supabase.from("graduation_ceremonies" as never).update(row as never).eq("id", editId)
      : await supabase.from("graduation_ceremonies" as never).insert(row as never);
    if (error) return setMsg({ ok: false, text: err(error) });
    setForm(blank); setEditId(null); setOpen(false);
    setMsg({ ok: true, text: "Ceremony saved." });
    queryClient.invalidateQueries({ queryKey: ["graduation_ceremonies"] });
  }

  return (
    <div className="space-y-4">
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      {!open ? <Button variant="gold" onClick={() => { setForm(blank); setEditId(null); setOpen(true); }}><Plus className="h-4 w-4" /> New ceremony</Button> : (
        <Card>
          <CardHeader title={editId ? "Change ceremony" : "New ceremony"} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Name" required><Input value={form.title} onChange={set("title")} placeholder="e.g. Graduation ceremony 2027" /></Field>
            <Field label="Date" required><Input type="date" value={form.ceremony_date} onChange={set("ceremony_date")} /></Field>
            <Field label="Venue"><Input value={form.venue} onChange={set("venue")} placeholder="e.g. Kimberley City Hall" /></Field>
            <Field label="Graduation fee per learner (R)"><Input type="number" min="0" step="0.01" value={form.fee} onChange={set("fee")} /></Field>
            <Field label="Notes (time, dress code, guests …)" className="sm:col-span-2"><Textarea rows={3} value={form.notes} onChange={set("notes")} /></Field>
            <div className="flex gap-2 sm:col-span-2">
              <Button variant="gold" onClick={save}>Save ceremony</Button>
              <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        </Card>
      )}
      {ceremonies.isLoading ? <Spinner /> : ceremonies.error ? <Alert>{err(ceremonies.error)}</Alert> : !ceremonies.data?.length ? (
        <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="No ceremonies yet" description="Add the graduation ceremony: date, venue and graduation fee." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {ceremonies.data.map((c) => {
            const list = (graduates.data ?? []).filter((g) => g.ceremony_id === c.id);
            return (
              <Card key={c.id}>
                <div className="space-y-1 p-4 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-brand-900">{c.title}</div>
                    <button className="text-xs font-semibold text-brand-700 underline" onClick={() => { setForm({ title: c.title, ceremony_date: c.ceremony_date, venue: c.venue ?? "", fee: String(c.fee), notes: c.notes ?? "" }); setEditId(c.id); setOpen(true); }}>Change</button>
                  </div>
                  <div className="text-slate-600">{formatDate(c.ceremony_date)}{c.venue ? ` · ${c.venue}` : ""}</div>
                  <div className="text-slate-600">Graduation fee: {formatRand(c.fee)}</div>
                  <div className="text-slate-600">Graduates: <strong>{list.length}</strong> · attending: <strong>{list.filter((g) => g.attending).length}</strong> · fee paid: <strong>{list.filter((g) => g.fee_paid).length}</strong></div>
                  {c.notes && <div className="whitespace-pre-wrap text-xs text-slate-500">{c.notes}</div>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ replacement certificates
function Replacements() {
  const graduates = useGraduates();
  const queryClient = useQueryClient();
  const reps = useQuery({
    queryKey: ["certificate_replacements"],
    queryFn: async () => {
      const { data, error } = await supabase.from("certificate_replacements" as never).select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Replacement[];
    },
  });
  const byId = useMemo(() => new Map((graduates.data ?? []).map((g) => [g.id, g])), [graduates.data]);
  const [form, setForm] = useState({ graduate_id: "", reason: "", fee: "0" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["certificate_replacements"] });

  async function add() {
    setMsg(null);
    if (!form.graduate_id || !form.reason.trim()) return setMsg({ ok: false, text: "Choose the graduate and type the reason (e.g. lost, damaged, name spelt wrong)." });
    const { error } = await supabase.from("certificate_replacements" as never).insert({ graduate_id: form.graduate_id, reason: form.reason.trim(), fee: Number(form.fee || 0) } as never);
    if (error) return setMsg({ ok: false, text: err(error) });
    setForm({ graduate_id: "", reason: "", fee: "0" });
    setMsg({ ok: true, text: "Request saved." }); refresh();
  }
  async function update(r: Replacement, patch: Record<string, unknown>) {
    const { error } = await supabase.from("certificate_replacements" as never).update({ ...patch, updated_at: new Date().toISOString() } as never).eq("id", r.id);
    if (error) return setMsg({ ok: false, text: err(error) });
    refresh();
  }
  async function printed(r: Replacement) {
    const { data, error } = await supabase.rpc("replacement_printed" as never, { _id: r.id } as never);
    if (error) return setMsg({ ok: false, text: err(error) });
    setMsg({ ok: true, text: `Printed. New certificate number: ${data}.` }); refresh();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="New request" description="When a graduate asks for a new certificate. The replacement gets a new certificate number when it is printed." />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Graduate" required><Select value={form.graduate_id} onChange={(e) => setForm((f) => ({ ...f, graduate_id: e.target.value }))}>
            <option value="">– Choose –</option>
            {(graduates.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.students?.first_names} {g.students?.surname} · {g.certificate_number}</option>)}
          </Select></Field>
          <Field label="Reason" required><Input value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="Lost, damaged, name spelt wrong …" /></Field>
          <Field label="Fee (R)"><Input type="number" min="0" step="0.01" value={form.fee} onChange={(e) => setForm((f) => ({ ...f, fee: e.target.value }))} /></Field>
          <div className="sm:col-span-3"><Button variant="gold" onClick={add}><Plus className="h-4 w-4" /> Save request</Button></div>
        </div>
      </Card>
      {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
      {reps.isLoading ? <Spinner /> : reps.error ? <Alert>{err(reps.error)}</Alert> : !reps.data?.length ? (
        <EmptyState icon={<Award className="h-6 w-6" />} title="No replacement requests" description="Requests for a new certificate show here." />
      ) : (
        <ul className="space-y-2">
          {reps.data.map((r) => {
            const g = byId.get(r.graduate_id);
            return (
              <li key={r.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-brand-800">{g?.students?.first_names} {g?.students?.surname}</span>
                  <span className="text-xs text-slate-500">Old certificate {g?.certificate_number}{r.new_certificate_number ? ` → new ${r.new_certificate_number}` : ""}</span>
                  <Badge tone={REPL[r.status].tone}>{REPL[r.status].label}</Badge>
                </div>
                <div className="mt-1 text-xs text-slate-600">Asked {formatDate(r.created_at)} · Reason: {r.reason} · Fee {formatRand(r.fee)}</div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs">
                    <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={r.fee_paid} onChange={(e) => update(r, { fee_paid: e.target.checked })} /> Fee paid
                  </label>
                  {r.status === "requested" && <Button size="sm" variant="outline" onClick={() => printed(r)}>Printed (new number)</Button>}
                  {r.status === "printed" && <Button size="sm" variant="outline" onClick={() => update(r, { status: "collected" })}>Collected</Button>}
                  {r.status === "requested" && <Button size="sm" variant="ghost" onClick={() => update(r, { status: "declined" })}>Decline</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
