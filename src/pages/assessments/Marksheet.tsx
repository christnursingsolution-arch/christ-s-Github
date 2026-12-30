import { usePrintLog } from "@/lib/activity";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Pencil, Printer, RotateCcw, Save, ShieldCheck, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import type { Assessment, AssessmentMarkStatus, AssessmentResult, AssessmentType, Student } from "@/lib/types";
import { ASSESSMENT_TYPE_LABELS, ATTEMPT_LABELS, TEST_KINDS, assessmentKind, cn, formatDate, friendlyError, fullName, OUTCOME_LABELS, moduleLabel } from "@/lib/utils";

const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------
// Assessment details (new or edit)
// ---------------------------------------------------------------------
function DetailsForm({ current, onSaved, onCancel }: { current: Assessment | null; onSaved: (id: string) => void; onCancel: () => void }) {
  const { isAdmin, session, actingUserId } = useAuth();
  const groups = useTeachingGroups();
  const settings = useInstitutionSettings();
  const [form, setForm] = useState({
    group_id: current?.group_id ?? "", module_id: current?.module_id ?? "", title: current?.title ?? "",
    assessment_type: (current?.assessment_type ?? "formative") as AssessmentType, category: current?.category ?? (current ? "" : "class_test"), assessment_date: current?.assessment_date ?? today(),
    total_marks: current ? String(current.total_marks) : "", pass_mark_percent: current ? String(current.pass_mark_percent) : "",
    instructions: current?.instructions ?? "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const group = groups.data?.find((g) => g.id === form.group_id);
  const modules = useModules(group?.qualification_id ?? null);
  const moduleOptions = useMemo(() => {
    const list = (modules.data ?? []).filter((m) => m.is_active);
    if (isAdmin || !group || group.facilitator_id === actingUserId) return list;
    return list.filter((m) => groups.allocations?.some((a) => a.group_id === group.id && a.module_id === m.id && a.facilitator_id === actingUserId));
  }, [modules.data, isAdmin, group, groups.allocations, session]);

  useEffect(() => {
    if (!current && settings.data && !form.pass_mark_percent) {
      setForm((f) => ({ ...f, pass_mark_percent: String(Number(settings.data?.default_pass_mark_percent ?? 50)) }));
    }
  }, [settings.data, current, form.pass_mark_percent]);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const payload = {
      group_id: form.group_id, module_id: form.module_id || null, title: form.title.trim(), assessment_type: form.assessment_type, ...(form.category ? { category: form.category } : {}),
      assessment_date: form.assessment_date, total_marks: Number(form.total_marks), pass_mark_percent: Number(form.pass_mark_percent || 50),
      instructions: form.instructions.trim() || null,
    };
    const write = (p: Record<string, unknown>) => current
      ? supabase.from("assessments").update(p as never).eq("id", current.id).select("id").single()
      : supabase.from("assessments").insert(p as never).select("id").single();
    let res = await write(payload);
    // Before database update 169 there is no "kind of test" column: save without it.
    if (res.error && /category/i.test(res.error.message)) { const { category: _c, ...older } = payload as Record<string, unknown>; res = await write(older); }
    setSaving(false);
    if (res.error) return setError(friendlyError(res.error));
    onSaved((res.data as { id: string }).id);
  }

  return (
    <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Class" required>
        <Select value={form.group_id} onChange={(e) => setForm((f) => ({ ...f, group_id: e.target.value, module_id: "" }))} required disabled={Boolean(current)}>
          <option value="">Select a class…</option>
          {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </Field>
      <Field label="Module">
        <Select value={form.module_id} onChange={set("module_id")} disabled={!form.group_id}>
          <option value="">General / not module-specific</option>
          {moduleOptions.map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
        </Select>
      </Field>
      <Field label="Assessment name" required className="sm:col-span-2"><Input value={form.title} onChange={set("title")} required placeholder="e.g. KM1 Test 1 – Infection control" /></Field>
      <Field label="Kind of test" required>
        <Select value={form.category} onChange={(e) => { const k = TEST_KINDS[e.target.value]; setForm((f) => ({ ...f, category: e.target.value, assessment_type: k ? k.type : f.assessment_type })); }}>
          {!form.category && <option value="">—</option>}
          {Object.entries(TEST_KINDS).map(([v, k]) => <option key={v} value={v}>{k.label}</option>)}
        </Select>
      </Field>
      <Field label="Counts as (QCTO)" required>
        <Select value={form.assessment_type} onChange={set("assessment_type")}>
          {Object.entries(ASSESSMENT_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Date written" required hint="Past dates are fine."><Input type="date" value={form.assessment_date} onChange={set("assessment_date")} required /></Field>
      <Field label="Total marks" required><Input type="number" min="1" step="0.5" value={form.total_marks} onChange={set("total_marks")} required /></Field>
      <Field label="Pass mark (%)" required hint="At or above this = Competent."><Input type="number" min="0" max="100" step="0.5" value={form.pass_mark_percent} onChange={set("pass_mark_percent")} required /></Field>
      <Field label="Instructions / what is assessed" className="sm:col-span-2 lg:col-span-4"><Textarea rows={2} value={form.instructions} onChange={set("instructions")} /></Field>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={saving}><Save className="h-4 w-4" /> {current ? "Save changes" : "Create and open mark sheet"}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Mark sheet
// ---------------------------------------------------------------------
interface Entry { status: AssessmentMarkStatus | ""; marks: string; feedback: string }
const STATUS_BUTTONS: { value: AssessmentMarkStatus; label: string; on: string }[] = [
  { value: "marked", label: "Marked", on: "bg-brand-700 text-white border-brand-700" },
  { value: "absent", label: "Absent", on: "bg-red-600 text-white border-red-600" },
  { value: "exempt", label: "Exempt", on: "bg-slate-500 text-white border-slate-500" },
];

function preview(a: Assessment, e: Entry) {
  if (e.status === "absent") return { percent: null, outcome: "not_yet_competent" as const };
  if (e.status === "exempt" || e.status === "" || e.marks === "") return { percent: null, outcome: null };
  const pct = Math.round((Number(e.marks) / Number(a.total_marks)) * 1000) / 10;
  return { percent: pct, outcome: pct >= Number(a.pass_mark_percent) ? ("competent" as const) : ("not_yet_competent" as const) };
}

export default function Marksheet() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin, actingUserId } = useAuth();
  const groups = useTeachingGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const [editing, setEditing] = useState(false);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [modNotes, setModNotes] = useState("");

  const data = useQuery({
    queryKey: ["assessment", id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data: a, error } = await supabase.from("assessments").select("*").eq("id", id!).single();
      if (error) throw error;
      const assessment = a as Assessment;
      const { data: res, error: e2 } = await supabase.from("assessment_results").select("*").eq("assessment_id", id!);
      if (e2) throw e2;
      const results = (res ?? []) as AssessmentResult[];
      // Who is on this mark sheet: the class (1st attempt) or those not yet competent in the previous attempt.
      let ids: string[];
      let parent: Assessment | null = null;
      if (assessment.parent_id) {
        const { data: p } = await supabase.from("assessments").select("*").eq("id", assessment.parent_id).maybeSingle();
        parent = p as Assessment | null;
        const { data: pr } = await supabase.from("assessment_results").select("student_id").eq("assessment_id", assessment.parent_id).eq("outcome", "not_yet_competent");
        ids = (pr ?? []).map((r) => r.student_id as string);
      } else {
        const st = assessment.group_id ? await fetchClassLearners<{ id: string }>(assessment.group_id, ["active", "pending"], "id, surname") : [];
        ids = st.map((s) => s.id);
      }
      ids = [...new Set([...ids, ...results.map((r) => r.student_id)])];
      const { data: learners, error: e3 } = ids.length
        ? await supabase.from("students").select("*").in("id", ids).order("surname").order("first_names")
        : { data: [], error: null };
      if (e3) throw e3;
      return { assessment, results, learners: (learners ?? []) as Student[], parent };
    },
  });

  useEffect(() => {
    if (!data.data) return;
    const byStudent = new Map(data.data.results.map((r) => [r.student_id, r]));
    setEntries(Object.fromEntries(data.data.learners.map((l) => {
      const r = byStudent.get(l.id);
      return [l.id, { status: r?.status ?? "", marks: r?.marks != null ? String(Number(r.marks)) : "", feedback: r?.feedback ?? "" }];
    })));
    setModNotes(data.data.assessment.moderation_notes ?? "");
  }, [data.data]);

  if (!id) {
    return (
      <div>
        <PageHeader title="New assessment" description="Set up the assessment, then capture each learner's marks."
          actions={<Link to="/assessments"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>} />
        <Card>
          <CardHeader title="Assessment details" />
          <DetailsForm current={null} onSaved={(newId) => { queryClient.invalidateQueries({ queryKey: ["assessments"] }); navigate(`/assessments/${newId}`, { replace: true }); }} onCancel={() => navigate("/assessments")} />
        </Card>
      </div>
    );
  }

  const printed = data.data?.assessment;
  usePrintLog(printed ? { type: "marksheet", id: printed.id, label: `${printed.title} – ${groups.data?.find((g) => g.id === printed.group_id)?.name ?? "class"}` } : null);

  if (data.isLoading) return <Spinner label="Opening mark sheet…" />;
  if (data.error || !data.data) return <Alert>{friendlyError(data.error ?? "Assessment not found")}</Alert>;
  const { assessment: a, learners, parent, results } = data.data;
  // Update 159: every facilitator of the class may edit and mark it (not only the one who created it).
  const canEdit = isAdmin || (!a.moderated && (a.facilitator_id === actingUserId || Boolean(groups.data?.some((g) => g.id === a.group_id))));
  const group = groups.data?.find((g) => g.id === a.group_id);
  const module = modules.data?.find((m) => m.id === a.module_id);
  const facMap = lookup(facilitators.data);

  const rows = learners.map((l) => ({ l, e: entries[l.id] ?? { status: "", marks: "", feedback: "" } }));
  const previews = rows.map(({ e }) => preview(a, e));
  const competent = previews.filter((p) => p.outcome === "competent").length;
  const notYet = previews.filter((p) => p.outcome === "not_yet_competent").length;
  const scored = previews.filter((p) => p.percent !== null).map((p) => p.percent!);
  const average = scored.length ? Math.round((scored.reduce((s, x) => s + x, 0) / scored.length) * 10) / 10 : null;
  const savedNyc = results.filter((r) => r.outcome === "not_yet_competent").length;

  const setEntry = (sid: string, patch: Partial<Entry>) => setEntries((m) => ({ ...m, [sid]: { ...m[sid], ...patch } }));
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["assessment", id] });
    queryClient.invalidateQueries({ queryKey: ["assessments"] });
    queryClient.invalidateQueries({ queryKey: ["student_assessments"] });
  };

  async function saveMarks() {
    setError("");
    setNotice("");
    const bad = rows.find(({ e }) => e.status === "marked" && (e.marks === "" || Number(e.marks) < 0 || Number(e.marks) > Number(a.total_marks)));
    if (bad) return setError(`Check the marks for ${fullName(bad.l)}: enter a number from 0 to ${Number(a.total_marks)}.`);
    setSaving(true);
    try {
      const upserts = rows.filter(({ e }) => e.status !== "").map(({ l, e }) => ({
        assessment_id: a.id, student_id: l.id, status: e.status, marks: e.status === "marked" ? Number(e.marks) : null, feedback: e.feedback.trim() || null,
      }));
      if (upserts.length) {
        const { error } = await supabase.from("assessment_results").upsert(upserts as never, { onConflict: "assessment_id,student_id" });
        if (error) throw error;
      }
      const cleared = rows.filter(({ l, e }) => e.status === "" && results.some((r) => r.student_id === l.id)).map(({ l }) => l.id);
      if (cleared.length) {
        const { error } = await supabase.from("assessment_results").delete().eq("assessment_id", a.id).in("student_id", cleared);
        if (error) throw error;
      }
      refresh();
      setNotice(`Marks saved for ${upserts.length} learner${upserts.length === 1 ? "" : "s"}.${a.published ? "" : " Learners can't see them until you click “Publish results”."}`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function update(patch: Partial<Assessment>, done?: string) {
    setError("");
    setNotice("");
    const { error } = await supabase.from("assessments").update(patch as never).eq("id", a.id);
    if (error) return setError(friendlyError(error));
    refresh();
    if (done) setNotice(done);
  }

  async function createReassessment() {
    if (!confirm(`Create a re-assessment for the ${savedNyc} learner${savedNyc === 1 ? "" : "s"} who are not yet competent?`)) return;
    const { data: created, error } = await supabase.from("assessments").insert({
      group_id: a.group_id, module_id: a.module_id, title: `${a.title.replace(/ – re-assessment( \d)?$/, "")} – re-assessment${a.attempt + 1 > 2 ? " 2" : ""}`,
      assessment_type: a.assessment_type, assessment_date: today(), total_marks: a.total_marks, pass_mark_percent: a.pass_mark_percent,
      instructions: a.instructions, attempt: a.attempt + 1, parent_id: a.id,
    } as never).select("id").single();
    if (error) return setError(friendlyError(error));
    refresh();
    navigate(`/assessments/${(created as { id: string }).id}`);
  }

  async function remove() {
    if (!confirm("Delete this assessment and all its marks?")) return;
    const { error } = await supabase.from("assessments").delete().eq("id", a.id);
    if (error) return setError(friendlyError(error));
    refresh();
    navigate("/assessments");
  }

  return (
    <div className="space-y-6">
      <PageHeader title={a.title}
        description={`${group?.name ?? "Class"} · ${formatDate(a.assessment_date)} · ${assessmentKind(a)}${a.category ? ` · counts as ${ASSESSMENT_TYPE_LABELS[a.assessment_type].split(" (")[0]}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Link to="/assessments"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            {canEdit && (a.published
              ? <Button variant="outline" onClick={() => update({ published: false }, "Results hidden from learners.")}><EyeOff className="h-4 w-4" /> Unpublish</Button>
              : <Button variant="outline" onClick={() => update({ published: true }, "Results published – learners can now see them on their learner file.")} disabled={!results.length}><Eye className="h-4 w-4" /> Publish results</Button>)}
            {canEdit && <Button variant="gold" onClick={saveMarks} loading={saving}><Save className="h-4 w-4" /> Save marks</Button>}
          </div>
        } />

      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="green">{notice}</Alert>}
      {a.moderated && !isAdmin && <Alert tone="gold"><Lock className="mr-1 inline h-4 w-4" /> This assessment has been moderated and is locked. Ask an administrator if something must change.</Alert>}
      {!a.moderated && !canEdit && <Alert tone="gold">This assessment is not for one of your classes, so you can view it but not change it.</Alert>}

      <Card>
        <CardHeader title="Assessment details"
          action={canEdit && !editing && <Button size="sm" variant="outline" className="print:hidden" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>} />
        {editing ? (
          <DetailsForm current={a} onSaved={() => { setEditing(false); refresh(); }} onCancel={() => setEditing(false)} />
        ) : (
          <div className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Detail label="Module">{module ? `${moduleLabel(module).short} · ${module.code ? `${module.code} ` : ""}${module.title}` : "General"}</Detail>
            <Detail label="Total marks · pass mark">{Number(a.total_marks)} marks · {Number(a.pass_mark_percent)}%</Detail>
            <Detail label="Attempt">{ATTEMPT_LABELS[a.attempt]}{parent && <> of <Link to={`/assessments/${parent.id}`} className="text-brand-700 underline">{parent.title}</Link></>}</Detail>
            <Detail label="Facilitator">{facMap.get(a.facilitator_id ?? "")?.full_name ?? "—"}</Detail>
            <Detail label="Status">
              <div className="flex flex-wrap gap-1">{a.published ? <Badge tone="green">Published {formatDate(a.published_at)}</Badge> : <Badge>Draft – learners can't see it</Badge>}{a.moderated && <Badge tone="gold">Moderated</Badge>}</div>
            </Detail>
            {a.instructions && <Detail label="Instructions" className="sm:col-span-2 lg:col-span-3">{a.instructions}</Detail>}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Mark sheet"
          description={`${rows.length} learner${rows.length === 1 ? "" : "s"} · ${competent} competent · ${notYet} not yet competent${average !== null ? ` · class average ${average}%` : ""}`}
          action={canEdit && rows.length > 0 && (
            <Button size="sm" variant="outline" className="print:hidden" onClick={() => setEntries(() => Object.fromEntries(rows.map(({ l, e }) => [l.id, { ...e, status: e.status || "marked" }])))}>
              <CheckCircle2 className="h-4 w-4" /> Mark everyone as written
            </Button>
          )} />
        {!rows.length ? (
          <EmptyState title={a.parent_id ? "Nobody needs this re-assessment" : "No learners in this class"}
            description={a.parent_id ? "Everyone was competent in the previous attempt." : "Allocate learners to this class from their learner file."} />
        ) : (
          <fieldset disabled={!canEdit}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                  <tr><th className="px-4 py-3">Learner</th><th className="px-4 py-3">Written?</th><th className="px-4 py-3">Marks / {Number(a.total_marks)}</th>
                    <th className="px-4 py-3">%</th><th className="px-4 py-3">Result</th><th className="px-4 py-3">Feedback</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(({ l, e }, i) => {
                    const p = previews[i];
                    return (
                      <tr key={l.id} className={cn(p.outcome === "not_yet_competent" && "bg-red-50/50")}>
                        <td className="px-4 py-2"><div className="font-medium text-slate-800">{fullName(l)}</div><div className="text-xs text-slate-500">{l.student_number}</div></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            {STATUS_BUTTONS.map((b) => (
                              <button key={b.value} type="button" onClick={() => setEntry(l.id, { status: e.status === b.value ? "" : b.value })}
                                className={cn("rounded-lg border px-2.5 py-1 text-xs font-semibold", e.status === b.value ? b.on : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}>
                                {b.label}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <Input type="number" min="0" max={Number(a.total_marks)} step="0.5" className="h-9 w-24" value={e.marks} disabled={e.status !== "marked" && e.status !== ""}
                            onChange={(ev) => setEntry(l.id, { marks: ev.target.value, status: ev.target.value === "" ? e.status : "marked" })} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 font-medium">{p.percent !== null ? `${p.percent}%` : "—"}</td>
                        <td className="whitespace-nowrap px-4 py-2">
                          {p.outcome ? <Badge tone={p.outcome === "competent" ? "green" : "red"}>{OUTCOME_LABELS[p.outcome]}</Badge> : e.status === "exempt" ? <Badge>Exempt</Badge> : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-4 py-2"><Input className="h-9 min-w-[12rem]" value={e.feedback} onChange={(ev) => setEntry(l.id, { feedback: ev.target.value })} placeholder="Optional" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </fieldset>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500 print:hidden">
          The percentage and result are worked out automatically. Absent counts as not yet competent. Remember to click <strong>Save marks</strong>.
        </p>
      </Card>

      {savedNyc > 0 && a.attempt < 3 && canEdit && (
        <Card className="print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="font-semibold text-brand-900">Re-assessment</div>
              <div className="text-sm text-slate-600">{savedNyc} learner{savedNyc === 1 ? " is" : "s are"} not yet competent. Create a re-assessment ({a.attempt + 1 === 2 ? "2nd" : "3rd"} attempt) with only them on the mark sheet.</div>
            </div>
            <Button variant="outline" onClick={createReassessment}><RotateCcw className="h-4 w-4" /> Create re-assessment</Button>
          </div>
        </Card>
      )}

      <Card className="break-inside-avoid">
        <CardHeader title="Internal moderation" description="An administrator (moderator) checks the marking. Once moderated, the mark sheet is locked for facilitators." />
        <div className="space-y-3 p-5 text-sm">
          {a.moderated ? (
            <div className="flex items-center gap-2 text-brand-800"><ShieldCheck className="h-5 w-5" /> Moderated by {facMap.get(a.moderated_by ?? "")?.full_name ?? "an administrator"} on {formatDate(a.moderated_at)}</div>
          ) : <div className="text-slate-600">Not moderated yet.</div>}
          {isAdmin ? (
            <>
              <Field label="Moderator's notes"><Textarea rows={2} value={modNotes} onChange={(e) => setModNotes(e.target.value)} placeholder="e.g. Sample of 5 scripts checked; marking consistent with memo." /></Field>
              <div className="flex flex-wrap gap-2 print:hidden">
                {a.moderated ? (
                  <>
                    <Button variant="outline" onClick={() => update({ moderation_notes: modNotes.trim() || null }, "Notes saved.")}>Save notes</Button>
                    <Button variant="outline" onClick={() => update({ moderated: false }, "Moderation removed – the mark sheet is unlocked.")}>Remove moderation</Button>
                  </>
                ) : (
                  <Button variant="gold" onClick={() => update({ moderated: true, moderation_notes: modNotes.trim() || null }, "Signed off as moderated.")} disabled={!results.length}>
                    <ShieldCheck className="h-4 w-4" /> Sign off as moderated
                  </Button>
                )}
              </div>
            </>
          ) : a.moderation_notes && <div className="text-slate-700">{a.moderation_notes}</div>}
        </div>
      </Card>

      {canEdit && !a.moderated && (
        <div className="print:hidden">
          <Button variant="outline" className="text-red-600 hover:bg-red-50" onClick={remove}><Trash2 className="h-4 w-4" /> Delete assessment</Button>
        </div>
      )}
    </div>
  );
}

function Detail({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-slate-800">{children}</div>
    </div>
  );
}
