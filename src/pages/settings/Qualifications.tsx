import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner } from "@/components/ui";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Qualification } from "@/lib/types";
import { formatRand, friendlyError } from "@/lib/utils";

const TEXT = ["title", "saqa_id", "qcto_code", "entry_requirement", "cpd_accredited_by", "duration_text"] as const;
const ENTRY_SUGGESTIONS = ["Grade 12 (Matric pass)", "Grade 12 (Matric) with Life Sciences", "Grade 10, 11 or 12", "Grade 10 or equivalent (NQF 2)", "Grade 9 or equivalent (ABET Level 4)", "A relevant NQF Level 4 qualification"];
const NUM = ["registration_fee", "course_fee", "monthly_fee", "monthly_payments", "nqf_level", "credits", "cpd_points"] as const;
/** Fields only a QCTO qualification has – cleared when a course is saved as a CPD skills programme. */
const QCTO_ONLY = ["saqa_id", "qcto_code", "nqf_level", "credits", "knowledge_hours", "practical_hours", "work_experience_hours"] as const;
/** Credits per part of the qualification. QCTO: 1 credit = 10 notional hours. */
const PARTS = [
  { key: "km", hours: "knowledge_hours", label: "Knowledge modules (KM)" },
  { key: "pm", hours: "practical_hours", label: "Practical skill modules (PM)" },
  { key: "wm", hours: "work_experience_hours", label: "Work experience modules (WM)" },
] as const;
export const HOURS_PER_CREDIT = 10;
type Values = Record<(typeof TEXT)[number] | (typeof NUM)[number] | (typeof PARTS)[number]["key"] | "accreditation_number", string> & { course_type: "qcto" | "cpd" };
const EMPTY = { ...Object.fromEntries([...TEXT, ...NUM, ...PARTS.map((p) => p.key), "accreditation_number"].map((k) => [k, ""])), course_type: "qcto" } as Values;
const toCredits = (hours: number | null | undefined) => (hours == null ? "" : String(Math.round((hours / HOURS_PER_CREDIT) * 10) / 10));

/** editId: open this course's form straight away (from the Courses & fees list). */
export default function Qualifications({ editId, onEditOpened }: { editId?: string | null; onEditOpened?: () => void } = {}) {
  const quals = useQualifications();
  const formRef = useRef<HTMLDivElement>(null);
  const settings = useInstitutionSettings();
  const missingBank = !settings.isLoading && !settings.data?.account_number;
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Qualification | "new" | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Qualification | null>(null);
  // Accreditation number per course (same record as on the QCTO Compliance page).
  const accreditations = useQuery({
    queryKey: ["qualification_accreditations"],
    queryFn: async () => {
      const { data, error } = await supabase.from("qualification_accreditations").select("*");
      if (error) throw error;
      return data as { qualification_id: string; accreditation_number: string | null }[];
    },
  });
  const accNo = (id: string) => accreditations.data?.find((a) => a.qualification_id === id)?.accreditation_number ?? "";

  function open(q: Qualification | "new") {
    setError("");
    setEditing(q);
    setValues(q === "new" ? EMPTY : {
      ...(Object.fromEntries([...TEXT, ...NUM].map((k) => [k, q[k]?.toString() ?? ""])) as Values),
      ...Object.fromEntries(PARTS.map((p) => [p.key, toCredits(q[p.hours])])),
      course_type: q.course_type === "cpd" ? "cpd" : "qcto",
      accreditation_number: accNo(q.id),
    });
  }

  useEffect(() => {
    if (!editId || !quals.data) return;
    const q = editId === "new" ? "new" : quals.data.find((x) => x.id === editId);
    if (!q) return;
    open(q);
    onEditOpened?.();
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, quals.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const was = editing !== "new" ? editing : null;
    if (cpd && was && was.course_type !== "cpd" && (was.saqa_id || was.qcto_code || was.credits != null)
      && !window.confirm("Change this course to a CPD skills programme?\n\nIts SAQA ID, QCTO code, NQF level, credits and KM/PM/WM hours will be removed.")) return;
    setSaving(true);
    setError("");
    const payload: Record<string, string | number | null> = {};
    TEXT.forEach((k) => (payload[k] = values[k].trim() || null));
    // Only once migration 033 (entry requirement) has been run.
    if (!entryReady) delete payload.entry_requirement;
    NUM.forEach((k) => (payload[k] = values[k] === "" ? null : Number(values[k])));
    payload.registration_fee = Number(values.registration_fee || 0);
    payload.course_fee = Number(values.course_fee || 0);
    payload.monthly_fee = Number(values.monthly_fee || 0);
    // Credits per part -> hours (1 credit = 10 hours); total credits = KM + PM + WM.
    PARTS.forEach((p) => (payload[p.hours] = values[p.key] === "" ? null : Math.round(Number(values[p.key]) * HOURS_PER_CREDIT)));
    if (hasParts) payload.credits = partCredits;
    payload.notional_hours = payload.credits == null ? null : Math.round(Number(payload.credits) * HOURS_PER_CREDIT);
    if (cpd) {
      // CPD skills programme: no SAQA/QCTO codes, credits or KM/PM/WM – just the total training hours.
      QCTO_ONLY.forEach((k) => (payload[k] = null));
      payload.notional_hours = null;   // CPD programmes have no hours (theory and practical only)
    }
    if (cpdReady) payload.course_type = values.course_type;
    else ["cpd_accredited_by", "duration_text", "cpd_points"].forEach((k) => delete payload[k]);
    const { data: savedRow, error } = editing === "new"
      ? await supabase.from("qualifications").insert(payload as never).select("id").single()
      : await supabase.from("qualifications").update(payload as never).eq("id", (editing as Qualification).id).select("id").single();
    if (error) {
      setSaving(false);
      return setError(/entry_requirement/.test(error.message) ? "Run migration 033 in Supabase first (see the README)."
        : /course_type|cpd_|duration_text/.test(error.message) ? "Run migration 034 in Supabase first (see the README)." : friendlyError(error));
    }
    const id = (savedRow as { id: string } | null)?.id;
    if (id && values.accreditation_number.trim() !== accNo(id)) {
      const { error: accErr } = await supabase.from("qualification_accreditations")
        .upsert({ qualification_id: id, accreditation_number: values.accreditation_number.trim() || null } as never, { onConflict: "qualification_id" });
      if (accErr) { setSaving(false); return setError(`Course saved, but the accreditation number was not: ${friendlyError(accErr)}`); }
      queryClient.invalidateQueries({ queryKey: ["qualification_accreditations"] });
    }
    setSaving(false);
    queryClient.invalidateQueries({ queryKey: ["qualifications"] });
    setEditing(null);
  }

  // The entry requirement can be saved once migration 033 has been run (the column then comes back with every qualification).
  const entryReady = !quals.data?.length || "entry_requirement" in quals.data[0];
  // CPD courses can be saved once migration 034 has been run.
  const cpdReady = !quals.data?.length || "course_type" in quals.data[0];
  const cpd = values.course_type === "cpd";
  const hasParts = PARTS.some((p) => values[p.key] !== "");
  const partCredits = Math.round(PARTS.reduce((sum, p) => sum + Number(values[p.key] || 0), 0) * 10) / 10;
  const totalCredits = hasParts ? partCredits : values.credits === "" ? null : Number(values.credits);
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <div className="space-y-6" ref={formRef}>
      {editing && (
        <Card>
          <CardHeader title={editing === "new" ? "Add course" : "Edit course"} />
          <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Title" required className="sm:col-span-2"><Input value={values.title} onChange={set("title")} required /></Field>
            <Field label="Type of course" required hint={cpdReady ? undefined : "Run migration 034 in Supabase first to save CPD courses."}>
              <Select value={values.course_type} onChange={(e) => setValues((v) => ({ ...v, course_type: e.target.value as Values["course_type"] }))}>
                <option value="qcto">QCTO occupational qualification</option>
                <option value="cpd">CPD-accredited skills programme</option>
              </Select>
            </Field>
            <Field label="Registration fee (R)" hint="Registration fee (non-refundable). Applicants may upload proof of payment, or send it later. 0 = no fee.">
              <Input type="number" min={0} step="0.01" value={values.registration_fee} onChange={set("registration_fee")} />
            </Field>
            <Field label="Full tuition fee (R)" hint="The full price of the course if paid in full.">
              <Input type="number" min={0} step="0.01" value={values.course_fee} onChange={set("course_fee")} />
            </Field>
            <Field label="Monthly fee (R)" hint="If students may pay per month. 0 = no monthly option.">
              <Input type="number" min={0} step="0.01" value={values.monthly_fee} onChange={set("monthly_fee")} />
            </Field>
            <Field label="Number of monthly payments" hint="How many months, e.g. 12.">
              <Input type="number" min={1} max={60} value={values.monthly_payments} onChange={set("monthly_payments")} />
            </Field>
            <FeeTotals reg={Number(values.registration_fee || 0)} full={Number(values.course_fee || 0)} monthly={Number(values.monthly_fee || 0)} months={Number(values.monthly_payments || 0)} />
            <Field label="Entry requirement" className="sm:col-span-2 lg:col-span-3"
              hint={entryReady ? "Type it in, or pick a suggestion. Shown on the application form and in the email applicants receive." : "Run migration 033 in Supabase first (see the README) to save this."}>
              <Input list="entry-suggestions" value={values.entry_requirement} onChange={set("entry_requirement")} placeholder="e.g. Grade 12 (Matric pass)" />
              <datalist id="entry-suggestions">{ENTRY_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
            </Field>
            <Field label={cpd ? "CPD accreditation number" : "QCTO accreditation number"} hint="Also shown on the QCTO Compliance page.">
              <Input value={values.accreditation_number} onChange={set("accreditation_number")} placeholder={cpd ? "e.g. CPD accreditation / activity number" : "e.g. 03-QCTO/SDP191124141352"} />
            </Field>
            {cpd ? (
              <>
                <Field label="CPD accredited by" hint="The body that accredited the programme."><Input value={values.cpd_accredited_by} onChange={set("cpd_accredited_by")} /></Field>
                <Field label="CPD points (optional)"><Input type="number" min={0} step="0.5" value={values.cpd_points} onChange={set("cpd_points")} /></Field>
                <Field label="Duration" hint="e.g. 12 months, or 6 weeks – shown on invoices and quotations."><Input value={values.duration_text} onChange={set("duration_text")} /></Field>
                <p className="self-end pb-2 text-xs text-slate-500 sm:col-span-1 lg:col-span-2">Skills-based CPD programme: <strong>theory and practical</strong> only – no SAQA/QCTO codes, credits, hours or KM/PM/WM modules. Add the theory and practical parts under Academic Management.</p>
              </>
            ) : (
              <>
            <Field label="SAQA ID"><Input value={values.saqa_id} onChange={set("saqa_id")} /></Field>
            <Field label="QCTO curriculum code"><Input value={values.qcto_code} onChange={set("qcto_code")} /></Field>
            <Field label="NQF level"><Input type="number" min={1} max={10} value={values.nqf_level} onChange={set("nqf_level")} /></Field>
            {cpdReady && <Field label="Duration" hint="e.g. 12 months – shown on invoices and quotations."><Input value={values.duration_text} onChange={set("duration_text")} /></Field>}
            <div className="sm:col-span-2 lg:col-span-3">
              <h3 className="text-sm font-semibold text-brand-900">Credits</h3>
              <p className="text-xs text-slate-500">Type the credits from the QCTO curriculum. The hours are worked out for you: 1 credit = {HOURS_PER_CREDIT} notional hours.</p>
            </div>
            {PARTS.map((p) => (
              <Field key={p.key} label={`${p.label} credits`} hint={values[p.key] !== "" ? `= ${(Number(values[p.key]) * HOURS_PER_CREDIT).toLocaleString()} hours` : undefined}>
                <Input type="number" min={0} step="0.5" value={values[p.key]} onChange={set(p.key)} />
              </Field>
            ))}
            {hasParts ? null : (
              <Field label="Total credits" hint="Or fill in KM, PM and WM above and the total is added up for you.">
                <Input type="number" min={0} value={values.credits} onChange={set("credits")} />
              </Field>
            )}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 sm:col-span-2 lg:col-span-3">
              <span>Total credits: <strong>{totalCredits ?? "—"}</strong>{hasParts && <span className="text-slate-500"> (KM {values.km || 0} + PM {values.pm || 0} + WM {values.wm || 0})</span>}</span>
              <span>Total notional hours: <strong>{totalCredits == null ? "—" : (totalCredits * HOURS_PER_CREDIT).toLocaleString()}</strong></span>
            </div>
              </>
            )}
            {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="gold" loading={saving}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      {missingBank && (
        <Alert tone="gold">Your banking details are not captured yet, so applicants can't see where to pay. Add them under the <strong>Institution &amp; banking</strong> tab.</Alert>
      )}
      <Card>
        <CardHeader title="Courses & fees" description="The courses you offer, with their registration fee, full tuition fee and monthly fee. Click Edit to set the fees."
          action={!editing && <Button size="sm" variant="gold" onClick={() => open("new")}><Plus className="h-4 w-4" /> Add</Button>} />
        {quals.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-slate-100">
            {quals.data?.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="font-medium text-slate-800">{q.title}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone={Number(q.registration_fee) > 0 ? "gold" : "red"}>Registration fee {Number(q.registration_fee) > 0 ? formatRand(q.registration_fee) : "not set"}</Badge>
                    <Badge tone={Number(q.course_fee) > 0 ? "gold" : "slate"}>Full tuition {Number(q.course_fee) > 0 ? formatRand(q.course_fee) : "not set"}</Badge>
                    {Number(q.monthly_fee) > 0 && <Badge tone="gold">Monthly {formatRand(q.monthly_fee)}{q.monthly_payments ? ` × ${q.monthly_payments}` : ""}</Badge>}
                    {feeTotals(q).map((t) => <Badge key={t.label} tone="slate">{t.label}: {formatRand(t.excl)} excl. / {formatRand(t.incl)} incl. registration</Badge>)}
                    {q.entry_requirement && <Badge tone="blue">Entry: {q.entry_requirement}</Badge>}
                    {q.course_type === "cpd" ? <Badge tone="blue">CPD skills programme · theory &amp; practical{q.cpd_accredited_by ? ` · ${q.cpd_accredited_by}` : ""}</Badge> : null}
                    {accNo(q.id) && <Badge tone="green">Accreditation {accNo(q.id)}</Badge>}
                    {q.cpd_points != null && <Badge>{q.cpd_points} CPD points</Badge>}
                    {q.duration_text && <Badge>{q.duration_text}</Badge>}
                    {q.qcto_code && <Badge tone="green">QCTO {q.qcto_code}</Badge>}
                    {q.saqa_id && <Badge>SAQA {q.saqa_id}</Badge>}
                    {q.nqf_level && <Badge>NQF {q.nqf_level}</Badge>}
                    {q.credits != null && <Badge>{q.credits} credits{q.knowledge_hours != null || q.practical_hours != null || q.work_experience_hours != null ? ` (KM ${toCredits(q.knowledge_hours) || 0} · PM ${toCredits(q.practical_hours) || 0} · WM ${toCredits(q.work_experience_hours) || 0})` : ""}</Badge>}
                    {q.notional_hours != null && <Badge tone="gold">{q.notional_hours.toLocaleString()} notional hours</Badge>}
                    {q.course_type !== "cpd" && !q.qcto_code && !q.saqa_id && <span className="text-slate-400">SAQA ID and QCTO code not captured yet</span>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => open(q)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  <Button size="sm" variant="outline" className="border-red-200 text-red-700 hover:border-red-300 hover:bg-red-50" onClick={() => setDeleting(deleting?.id === q.id ? null : q)}>
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
                {deleting?.id === q.id && (
                  <div className="w-full">
                    <DeleteCourse course={q} all={quals.data ?? []} onClose={() => setDeleting(null)}
                      onDone={() => { setDeleting(null); queryClient.invalidateQueries(); }} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** "Clinical Nursing Skills" for "Online: 2026 Clinical Nursing Skills". */
const plainTitle = (t: string) => t.toLowerCase().replace(/\bonline\b|\b20\d\d\b|[:()\-–]/g, " ").replace(/\s+/g, " ").trim();

/** Delete a course. Its learners, classes and applications move to another course first (update 104). */
function DeleteCourse({ course, all, onClose, onDone }: { course: Qualification; all: Qualification[]; onClose: () => void; onDone: () => void }) {
  const others = all.filter((q) => q.id !== course.id);
  const counts = useQuery({
    queryKey: ["course_usage", course.id],
    queryFn: async () => {
      const n = async (table: string) => {
        const { count } = await supabase.from(table).select("id", { count: "exact", head: true }).eq("qualification_id", course.id);
        return count ?? 0;
      };
      const [learners, extra, classes, apps] = await Promise.all([n("students"), n("student_courses"), n("learner_groups"), n("applications")]);
      return { learners: learners + extra, classes, apps };
    },
  });
  const isOnline = /online/i.test(course.title);
  const guess = others.find((q) => plainTitle(q.title) === plainTitle(course.title))?.id ?? "";
  const [moveTo, setMoveTo] = useState(guess);
  const [asOnline, setAsOnline] = useState(isOnline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const c = counts.data;
  const needsMove = Boolean(c && c.learners + c.classes + c.apps > 0);

  async function go() {
    if (needsMove && !moveTo) { setError("Choose the course to move them to."); return; }
    const target = others.find((q) => q.id === moveTo)?.title;
    if (!window.confirm(needsMove ? `Delete "${course.title}" and move everyone to "${target}"?` : `Delete "${course.title}"?`)) return;
    setBusy(true);
    setError("");
    const { error } = await supabase.rpc("delete_course", { _id: course.id, _move_to: needsMove ? moveTo : null, _as_online: needsMove && asOnline } as never);
    setBusy(false);
    if (error) {
      setError(/delete_course|function/i.test(error.message) && /not find|does not exist/i.test(error.message)
        ? "Please run update 104 in Supabase first (SQL editor), then try again."
        : error.message.replace(/^MOVE_NEEDED:\s*/, ""));
      return;
    }
    onDone();
  }

  return (
    <div className="mt-2 rounded-xl border-2 border-red-200 bg-red-50/40 p-4 text-sm">
      <p className="font-semibold text-red-800">Delete “{course.title}”</p>
      {counts.isLoading ? <Spinner /> : !needsMove ? (
        <p className="mt-1 text-slate-600">No learners, classes or applications are on this course.</p>
      ) : (
        <div className="mt-2 space-y-3">
          <p className="text-slate-700">
            On this course: <strong>{c!.learners}</strong> learner(s), <strong>{c!.classes}</strong> class(es), <strong>{c!.apps}</strong> application(s).
            Nobody is deleted – they move to the course you choose, and stay in their own class.
          </p>
          <Field label="Move them to which course?">
            <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">— Choose a course —</option>
              {others.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
            </Select>
          </Field>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={asOnline} onChange={(e) => setAsOnline(e.target.checked)} />
            <span>Keep them as <strong>Online</strong> learners (their class is marked Online, and they keep the Online Institution).</span>
          </label>
        </div>
      )}
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="danger" loading={busy} disabled={counts.isLoading} onClick={go}><Trash2 className="h-3.5 w-3.5" /> Delete course</Button>
        <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/** Course totals without and with the registration fee (full tuition and the monthly option). */
export function feeTotals(q: { registration_fee: number | string; course_fee: number | string; monthly_fee: number | string; monthly_payments: number | string | null }) {
  const reg = Number(q.registration_fee || 0);
  const out: { label: string; excl: number; incl: number }[] = [];
  if (Number(q.course_fee) > 0) out.push({ label: "Full tuition", excl: Number(q.course_fee), incl: Number(q.course_fee) + reg });
  const months = Number(q.monthly_payments || 0);
  if (Number(q.monthly_fee) > 0 && months > 0) {
    const total = Math.round(Number(q.monthly_fee) * months * 100) / 100;
    out.push({ label: "Monthly option total", excl: total, incl: total + reg });
  }
  return out;
}

function FeeTotals({ reg, full, monthly, months }: { reg: number; full: number; monthly: number; months: number }) {
  const rows = feeTotals({ registration_fee: reg, course_fee: full, monthly_fee: monthly, monthly_payments: months });
  if (!rows.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-gold-300 text-sm sm:col-span-2 lg:col-span-3">
      <table className="w-full">
        <thead className="bg-gold-100 text-left text-xs uppercase text-gold-800">
          <tr><th className="px-4 py-2">Course total</th><th className="px-4 py-2 text-right">Excluding registration fee</th><th className="px-4 py-2 text-right">Including registration fee ({formatRand(reg)})</th></tr>
        </thead>
        <tbody className="divide-y divide-gold-200 bg-gold-50/50">
          {rows.map((r) => (
            <tr key={r.label}>
              <td className="px-4 py-2 text-slate-700">{r.label}{r.label.startsWith("Monthly") ? ` (${formatRand(monthly)} × ${months})` : ""}</td>
              <td className="px-4 py-2 text-right font-medium">{formatRand(r.excl)}</td>
              <td className="px-4 py-2 text-right font-bold text-brand-900">{formatRand(r.incl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
