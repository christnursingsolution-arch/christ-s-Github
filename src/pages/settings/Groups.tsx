import { ClassStartedControl, NotStartedBadge } from "@/components/CourseStarted";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { approvalProblem } from "@/components/ApprovalDialog";
import type { StudentFeePlan } from "@/lib/types";
import { Layers, Pencil, Plus, Users } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner } from "@/components/ui";
import { lookup, useFacilitators, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LearnerGroup } from "@/lib/types";
import { formatDate, formatRand, friendlyError, MODE_LABELS } from "@/lib/utils";
import { classFees, hasClassFees } from "@/lib/classFees";

const FIELDS = ["name", "qualification_id", "facilitator_id", "learning_mode", "start_date", "end_date",
  "orientation_date", "orientation_time", "class_start_time", "class_end_time", "class_days", "venue_address",
  "registration_fee", "course_fee", "monthly_fee", "monthly_payments", "prev_tasks_done", "prev_tasks_total", "prev_average", "prev_standing"] as const;
const FEES = ["registration_fee", "course_fee", "monthly_fee", "monthly_payments"];
const PREV = ["prev_tasks_done", "prev_tasks_total", "prev_average"];
type Values = Record<(typeof FIELDS)[number], string>;
const EMPTY: Values = { name: "", qualification_id: "", facilitator_id: "", learning_mode: "face_to_face", start_date: "", end_date: "",
  orientation_date: "", orientation_time: "", class_start_time: "", class_end_time: "", class_days: "Monday to Friday", venue_address: "",
  registration_fee: "", course_fee: "", monthly_fee: "", monthly_payments: "", prev_tasks_done: "", prev_tasks_total: "", prev_average: "", prev_standing: "" };
const TIMES = ["orientation_time", "class_start_time", "class_end_time"];

export default function Groups() {
  const groups = useGroups();
  const quals = useQualifications();
  const facilitators = useFacilitators();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<LearnerGroup | "new" | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [hold, setHold] = useState(false);
  const isManagement = useAuth().hasRole("super_admin");
  const [feesFor, setFeesFor] = useState<LearnerGroup | null>(null);
  const qualMap = lookup(quals.data);
  const facMap = lookup(facilitators.data);

  function open(g: LearnerGroup | "new") {
    setError("");
    setEditing(g);
    setHold(g === "new" ? true : Boolean(g.dates_on_hold));
    setValues(g === "new" ? EMPTY : (Object.fromEntries(FIELDS.map((k) => {
      const raw = g[k];
      const v = raw === null || raw === undefined ? "" : String(raw);
      return [k, TIMES.includes(k) ? v.slice(0, 5) : v];
    })) as Values));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const payload: Record<string, unknown> = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim() || null]));
    if ("dates_on_hold" in (groups.data?.[0] ?? { dates_on_hold: true })) payload.dates_on_hold = hold;
    // Fees (empty = the course's fees).
    const anyFee = FEES.some((k) => payload[k] !== null);
    for (const k of FEES) {
      if (payload[k] !== null) payload[k] = Number(String(payload[k]).replace(",", "."));
      else if (!anyFee) delete payload[k]; // classes without own fees also save before update 093
    }
    // Online classes: work done on the previous system (update 117).
    const anyPrev = PREV.some((k) => payload[k] !== null);
    if (payload.prev_standing === null) delete payload.prev_standing; // saves before update 120 too
    for (const k of PREV) {
      if (payload[k] !== null) payload[k] = Number(String(payload[k]).replace(",", ".").replace("%", ""));
      else if (!anyPrev) delete payload[k];
    }
    if (anyPrev && PREV.some((k) => payload[k] != null && Number.isNaN(payload[k]))) { setSaving(false); return setError("Type numbers only in “Work done before the new portal”."); }
    const { error } = editing === "new"
      ? await supabase.from("learner_groups").insert(payload as never)
      : await supabase.from("learner_groups").update(payload as never).eq("id", (editing as LearnerGroup).id);
    setSaving(false);
    if (error) return setError(/registration_fee|course_fee|monthly_fee|monthly_payments/.test(error.message)
      ? "The class fees could not be saved: database update 093 is not in Supabase yet. Run it (SQL Editor), wait a minute and try again."
      : friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["learner_groups"] });
    setEditing(null);
  }

  const cq = qualMap.get(values.qualification_id);
  const courseFees = cq ? [Number(cq.registration_fee) > 0 && `registration ${formatRand(cq.registration_fee)}`,
    Number(cq.monthly_fee) > 0 && `${formatRand(cq.monthly_fee)} × ${cq.monthly_payments ?? "?"} months`,
    Number(cq.course_fee) > 0 && `full ${formatRand(cq.course_fee)}`].filter(Boolean).join(", ") : "";
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      {editing && (
        <Card>
          <CardHeader title={editing === "new" ? "Add group" : "Edit group"} />
          <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Group name" required><Input value={values.name} onChange={set("name")} required placeholder="e.g. HBC Group A – 2027" /></Field>
            <Field label="Qualification">
              <Select value={values.qualification_id} onChange={set("qualification_id")}>
                <option value="">Select…</option>
                {quals.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
              </Select>
            </Field>
            <Field label="Facilitator" hint={!facilitators.data?.length ? "Give someone the Facilitator role under Users & roles first." : undefined}>
              <Select value={values.facilitator_id} onChange={set("facilitator_id")}>
                <option value="">Not allocated</option>
                {facilitators.data?.map((f) => <option key={f.id} value={f.id}>{f.full_name || f.email}</option>)}
              </Select>
            </Field>
            <Field label="Learning mode" required>
              <Select value={values.learning_mode} onChange={set("learning_mode")}>
                {Object.entries(MODE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Start date"><Input type="date" value={values.start_date} onChange={set("start_date")} /></Field>
            <Field label="End date"><Input type="date" value={values.end_date} onChange={set("end_date")} /></Field>
            {values.learning_mode === "online" && (
              <>
                <div className="border-t border-slate-100 pt-3 text-sm font-semibold text-brand-900 sm:col-span-2 lg:col-span-3">
                  Work done before the new portal <span className="font-normal text-slate-500">– from your previous system's records. Learners see it in My Progress, added to the work handed in on this portal.</span>
                </div>
                <Field label="Assessments handed in"><Input inputMode="numeric" value={values.prev_tasks_done} onChange={set("prev_tasks_done")} placeholder="e.g. 18" /></Field>
                <Field label="Out of (assessments set)"><Input inputMode="numeric" value={values.prev_tasks_total} onChange={set("prev_tasks_total")} placeholder="e.g. 20" /></Field>
                <Field label="Overall standing">
                  <Select value={values.prev_standing} onChange={set("prev_standing")}>
                    <option value="">Not shown</option>
                    <option value="excellent">Excellent</option>
                    <option value="good">Good</option>
                    <option value="satisfactory">Satisfactory</option>
                  </Select>
                </Field>
                <Field label="Class average (%)"><Input inputMode="decimal" value={values.prev_average} onChange={set("prev_average")} placeholder="e.g. 72" /></Field>
              </>
            )}
            <div className="border-t border-slate-100 pt-3 text-sm font-semibold text-brand-900 sm:col-span-2 lg:col-span-3">
              Joining details <span className="font-normal text-slate-500">– sent to applicants when they are approved for this class</span>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-gold-300 bg-gold-50 p-3 text-sm sm:col-span-2 lg:col-span-3">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={hold} onChange={(e) => setHold(e.target.checked)} />
              <span>
                <strong>Dates on hold – not yet shared with applicants</strong>
                <span className="block text-xs text-slate-600">While ticked, applicants and learners in this class see “To be confirmed” for the starting date and orientation (emails, their application page and the enrolment letter). You can still fill in the dates below for planning. Untick when the dates are final.</span>
              </span>
            </label>
            <Field label="Orientation date"><Input type="date" value={values.orientation_date} onChange={set("orientation_date")} /></Field>
            <Field label="Orientation time"><Input type="time" value={values.orientation_time} onChange={set("orientation_time")} /></Field>
            <Field label="Class days"><Input value={values.class_days} onChange={set("class_days")} placeholder="e.g. Monday to Friday" /></Field>
            <Field label="Classes start at"><Input type="time" value={values.class_start_time} onChange={set("class_start_time")} /></Field>
            <Field label="Classes end at"><Input type="time" value={values.class_end_time} onChange={set("class_end_time")} /></Field>
            <Field label="Venue address" hint="Leave empty to use the institution's address." className="lg:col-span-1">
              <Input value={values.venue_address} onChange={set("venue_address")} />
            </Field>
            <div className="border-t border-slate-100 pt-3 text-sm font-semibold text-brand-900 sm:col-span-2 lg:col-span-3">
              Fees for this class / intake <span className="font-normal text-slate-500">– e.g. the 2027 intake pays different fees from 2026. Leave empty to use the course's fees{courseFees ? ` (${courseFees})` : ""}.</span>
            </div>
            <Field label="Registration fee (R)"><Input type="number" min={0} step="0.01" value={values.registration_fee} onChange={set("registration_fee")} placeholder={qualMap.get(values.qualification_id)?.registration_fee ? String(qualMap.get(values.qualification_id)!.registration_fee) : ""} /></Field>
            <Field label="Monthly fee (R)"><Input type="number" min={0} step="0.01" value={values.monthly_fee} onChange={set("monthly_fee")} placeholder={qualMap.get(values.qualification_id)?.monthly_fee ? String(qualMap.get(values.qualification_id)!.monthly_fee) : ""} /></Field>
            <Field label="Number of months"><Input type="number" min={1} max={60} value={values.monthly_payments} onChange={set("monthly_payments")} placeholder={qualMap.get(values.qualification_id)?.monthly_payments ? String(qualMap.get(values.qualification_id)!.monthly_payments) : ""} /></Field>
            <Field label="Full tuition fee (R)" hint="If the learner pays everything at once."><Input type="number" min={0} step="0.01" value={values.course_fee} onChange={set("course_fee")} placeholder={qualMap.get(values.qualification_id)?.course_fee ? String(qualMap.get(values.qualification_id)!.course_fee) : ""} /></Field>
            {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="gold" loading={saving}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <CardHeader title="Classes (groups & intakes)" description="Each class has its course, facilitator, dates, orientation and venue. Approved applicants receive these details by email."
          action={!editing && <Button size="sm" variant="gold" onClick={() => open("new")}><Plus className="h-4 w-4" /> Add</Button>} />
        {groups.isLoading ? <Spinner /> : !groups.data?.length ? (
          <EmptyState icon={<Layers className="h-6 w-6" />} title="No groups yet" description="Create a group to allocate learners and a facilitator together." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {groups.data.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-medium text-slate-800">{g.name} <NotStartedBadge group={g} /></div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone="green">{qualMap.get(g.qualification_id ?? "")?.title ?? "No qualification"}</Badge>
                    <Badge>{MODE_LABELS[g.learning_mode]}</Badge>
                    <Badge tone="blue">{facMap.get(g.facilitator_id ?? "")?.full_name ?? "No facilitator"}</Badge>
                    {(g.start_date || g.end_date) && <Badge tone="gold">{formatDate(g.start_date)} – {formatDate(g.end_date)}</Badge>}
                    {g.dates_on_hold && <Badge tone="gold">Dates on hold</Badge>}
                    {hasClassFees(g)
                      ? <Badge tone="gold">Class fees: {[g.registration_fee != null && `reg ${formatRand(g.registration_fee)}`, g.monthly_fee != null && `${formatRand(g.monthly_fee)}/month${g.monthly_payments ? ` × ${g.monthly_payments}` : ""}`, g.monthly_fee == null && g.monthly_payments != null && `${g.monthly_payments} months`, g.course_fee != null && `full ${formatRand(g.course_fee)}`].filter(Boolean).join(" · ")}</Badge>
                      : <Badge>Course fees</Badge>}
                    {g.orientation_date ? <Badge tone="blue">Orientation {formatDate(g.orientation_date)}</Badge> : <Badge tone="red">No orientation date</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isManagement && <Button size="sm" variant="outline" onClick={() => setFeesFor(feesFor?.id === g.id ? null : g)}><Users className="h-3.5 w-3.5" /> Learners &amp; fees</Button>}
                  <ClassStartedControl group={g} />
                  <Button size="sm" variant="outline" onClick={() => open(g)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                </div>
                {feesFor?.id === g.id && <div className="w-full"><ClassLearnerFees group={g} courseName={qualMap.get(g.qualification_id ?? "")?.title ?? ""} onClose={() => setFeesFor(null)} /></div>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Management: give the learners already in this class the class's fees (their payment plan / portal). */
function ClassLearnerFees({ group: g, courseName, onClose }: { group: LearnerGroup; courseName: string; onClose: () => void }) {
  const quals = useQualifications();
  const queryClient = useQueryClient();
  const q = quals.data?.find((x) => x.id === g.qualification_id);
  const f = classFees(q, g);
  const data = useQuery({
    queryKey: ["class_learner_fees", g.id],
    queryFn: async () => {
      const { data: learners, error } = await supabase.from("students").select("id, first_names, surname, student_number, status").eq("group_id", g.id).order("surname");
      if (error) throw error;
      const ids = (learners ?? []).map((l) => l.id);
      const { data: plans } = ids.length ? await supabase.from("student_fee_plans").select("*").in("student_id", ids) : { data: [] };
      const byId = new Map(((plans ?? []) as StudentFeePlan[]).map((p) => [p.student_id, p]));
      return (learners ?? []).map((l) => ({ ...l, plan: byId.get(l.id) ?? null }));
    },
  });
  const rows = data.data ?? [];
  const newText = (plan: StudentFeePlan | null) => {
    if (plan?.plan === "full" || (!plan && !(f.monthly_fee > 0))) return f.course_fee > 0 ? `${formatRand(f.course_fee)} full` : "—";
    return f.monthly_fee > 0 ? `${formatRand(f.monthly_fee)} × ${f.monthly_payments ?? plan?.months ?? "?"} months` : "—";
  };
  const oldText = (plan: StudentFeePlan | null) => !plan ? "No payment plan yet" : plan.plan === "full" ? `${formatRand(plan.total_amount)} full` : `${formatRand(plan.monthly_amount)} × ${plan.months} months`;
  const differs = (plan: StudentFeePlan | null) => newText(plan) !== "—" && oldText(plan) !== newText(plan);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const chosen = picked ?? new Set(rows.filter((r) => differs(r.plan)).map((r) => r.id));
  const toggle = (id: string) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  async function apply() {
    setError(""); setNotice("");
    if (!chosen.size) return setError("Tick the learners who must get the class fees.");
    if (!code) return setError("Type your management security code.");
    setSaving(true);
    const { data: res, error } = await supabase.rpc("apply_class_fees" as never, { _group_id: g.id, _student_ids: [...chosen], _key: code } as never);
    setSaving(false);
    if (error) return setError(/apply_class_fees/.test(error.message) ? "Run database update 094 in Supabase first." : friendlyError(error));
    const r = (res ?? {}) as { status?: string; count?: number };
    const problem = approvalProblem(r.status);
    if (problem) { setCode(""); return setError(problem); }
    setCode(""); setPicked(null);
    setNotice(`Done: ${r.count ?? 0} learner${r.count === 1 ? "" : "s"} now have the class fees. Their portal shows the new monthly fee. Payments already made stay as they are.`);
    ["class_learner_fees", "fee_schedule", "fee_accounts"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
      <div className="text-sm">
        <div className="font-semibold text-brand-900">Learners in {g.name}{courseName ? ` (${courseName})` : ""}</div>
        <div className="text-slate-600">Fees for this class: <strong>{f.monthly_fee > 0 ? `${formatRand(f.monthly_fee)} × ${f.monthly_payments ?? "?"} months` : "no monthly fee"}</strong>{f.course_fee > 0 && <> · full <strong>{formatRand(f.course_fee)}</strong></>}. Tick the learners who must get these fees on their payment plan.</div>
      </div>
      {data.isLoading ? <Spinner /> : !rows.length ? <p className="text-sm text-slate-500">No learners are in this class yet.</p> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase text-brand-800"><tr><th className="px-3 py-2"></th><th className="px-3 py-2">Learner</th><th className="px-3 py-2">Fees now</th><th className="px-3 py-2">New (class) fees</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className={differs(r.plan) ? "" : "text-slate-400"}>
                  <td className="px-3 py-2"><input type="checkbox" className="h-4 w-4 accent-brand-700" checked={chosen.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="px-3 py-2">{r.first_names} {r.surname} <span className="text-xs text-slate-500">· {r.student_number}</span></td>
                  <td className="px-3 py-2">{oldText(r.plan)}</td>
                  <td className="px-3 py-2 font-medium">{differs(r.plan) ? newText(r.plan) : "Same – nothing to change"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="green">{notice}</Alert>}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Management security code" className="w-64"><Input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Button variant="gold" loading={saving} onClick={apply}>Give {chosen.size} learner{chosen.size === 1 ? "" : "s"} the class fees</Button>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </div>
      )}
    </div>
  );
}
