import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2, X } from "lucide-react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import type { CurriculumModule, StaffSubmission } from "@/lib/types";
import { cn, friendlyError, moduleLabel } from "@/lib/utils";

export const TEACHING_METHODS = [
  "LECTURE", "LECTURE WITH DISCUSSION", "BRAIN-STORM", "DVDS/VIDEOS", "CLASS DISCUSSION",
  "CASE STUDIES", "ROLE-PLAY", "REPORT BACK", "WORKSHEETS", "SMALL GROUP DISCUSSION",
  "DEMONSTRATION", "SURVEYS", "PAST QUESTION PAPERS", "OTHER",
];
export const RESOURCES = [
  "TEXTBOOK", "MAGAZINES", "WHITE-BOARD", "FLIP CHART",
  "NEWSPAPER", "COMPUTER", "OHP", "TV/DATA PROJECTOR",
  "INTERNET", "TV", "MAPS", "OTHER",
];

export interface LessonPlanData {
  subject: string;
  topic: string;
  days: string[];
  rows: { outcome: string; cells: string[] }[];
  module_heading: string;
  knowledge_topic: string;
  km_outcomes: string;
  methods: string[];
  methods_other: string;
  resources: string[];
  resources_other: string;
}

const emptyPlan = (): LessonPlanData => ({
  subject: "", topic: "", days: ["DAY 1", "DAY 2"], rows: [{ outcome: "", cells: ["", ""] }],
  module_heading: "", knowledge_topic: "", km_outcomes: "", methods: [], methods_other: "", resources: [], resources_other: "",
});

/** "KNOWLEDGE MODULE 1: <title>" – the number is its place among the course's modules of that type. */
export function moduleHeading(m: CurriculumModule | undefined, all: CurriculumModule[]) {
  if (!m) return "";
  const same = all.filter((x) => x.qualification_id === m.qualification_id && x.module_type === m.module_type);
  const n = same.findIndex((x) => x.id === m.id) + 1;
  return `${moduleLabel(m).long.replace(/s$/, "").toUpperCase()} ${n || ""}:\n${m.code ? `${m.code} ` : ""}${m.title}`.toUpperCase();
}

/** Tick grid like the paper form: a name cell, then the tick cell (✕ and coloured when chosen). */
function TickGrid({ items, perRow, chosen, onToggle, readOnly }: { items: string[]; perRow: number; chosen: string[]; onToggle?: (x: string) => void; readOnly?: boolean }) {
  const rows: string[][] = [];
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow));
  return (
    <table className="w-full border-collapse text-[11px] font-bold uppercase">
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((x) => {
              const on = chosen.includes(x);
              return [
                <td key={x} className={cn("border border-slate-700 px-1.5 py-2 text-center", on && "bg-gold-100")}>{x}</td>,
                <td key={x + "-t"} className={cn("w-8 border border-slate-700 text-center text-sm", on && "bg-gold-300", !readOnly && "cursor-pointer hover:bg-gold-100 print:cursor-auto")}
                  onClick={() => !readOnly && onToggle?.(x)} title={readOnly ? undefined : on ? "Untick" : "Tick"}>{on ? "✕" : ""}</td>,
              ];
            })}
            {Array.from({ length: perRow - r.length }).map((_, k) => [<td key={"e" + k} className="border border-slate-700" />, <td key={"f" + k} className="w-8 border border-slate-700" />])}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const head = "bg-[#7fb3c8] text-center text-xs font-bold uppercase text-slate-900";

/** The lesson plan as it prints: page 1 (outcomes per day), page 2 (module, methods, resources). */
export function LessonPlanSheet({ plan }: { plan: LessonPlanData }) {
  return (
    <div className="space-y-6 bg-white text-slate-900">
      <section className="break-after-page p-6">
        <Title />
        <div className="mt-6 border-2 border-slate-800 text-sm font-bold">
          <div className="border-b-2 border-slate-800 px-2 py-1">SUBJECT: {plan.subject}</div>
          <div className="px-2 py-1">TOPIC: {plan.topic}</div>
        </div>
        <table className="mt-8 w-full border-collapse text-sm">
          <thead><tr><th className={cn(head, "w-1/3 border border-slate-700 px-2 py-2")}>LEARNING OUTCOMES<br /><span className="normal-case">(SWAT – student will be able to do)</span></th>
            {plan.days.map((d, i) => <th key={i} className={cn(head, "border border-slate-700 px-2 py-2")}>{d}</th>)}</tr></thead>
          <tbody>
            {plan.rows.map((r, i) => (
              <tr key={i} className="align-top">
                <td className="whitespace-pre-wrap border border-slate-700 px-2 py-2 font-bold italic">{r.outcome}</td>
                {plan.days.map((_, d) => <td key={d} className="whitespace-pre-wrap border border-slate-700 px-2 py-2">{r.cells[d] ?? ""}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="p-6">
        <Title />
        <div className="mt-6 whitespace-pre-wrap text-sm font-bold uppercase">{plan.module_heading}</div>
        <table className="mt-4 w-full border-collapse text-sm">
          <tbody>
            <tr><td className="w-44 border border-slate-700 px-2 py-3 font-bold">KNOWLEDGE TOPIC 1</td><td className="border border-slate-700 px-2 py-3 font-bold">{plan.knowledge_topic}</td></tr>
            <tr><td className="border border-slate-700 px-2 py-3 font-bold">LEARNING OUTCOMES</td><td className="whitespace-pre-wrap border border-slate-700 px-2 py-3 font-bold">{plan.km_outcomes}</td></tr>
          </tbody>
        </table>
        <div className={cn(head, "mt-6 border border-b-0 border-slate-700 py-1.5")}>TEACHING METHODS</div>
        <TickGrid items={TEACHING_METHODS} perRow={5} chosen={plan.methods} readOnly />
        {plan.methods.includes("OTHER") && plan.methods_other && <p className="mt-1 text-xs">Other: {plan.methods_other}</p>}
        <div className={cn(head, "mt-6 border border-b-0 border-slate-700 py-1.5")}>SUPPLEMENTARY MATERIALS/RESOURCES/TEACHING AIDS</div>
        <TickGrid items={RESOURCES} perRow={4} chosen={plan.resources} readOnly />
        {plan.resources.includes("OTHER") && plan.resources_other && <p className="mt-1 text-xs">Other: {plan.resources_other}</p>}
      </section>
    </div>
  );
}

function Title() {
  return <div className="text-center text-xl font-bold leading-tight">Lesson Plan<br />Christ Nursing Solutions</div>;
}

const box = "w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none";

/** Fill in the lesson plan (facilitator). Saved as a lesson plan for Management to review. */
export function LessonPlanForm({ staffId, item, onDone }: { staffId: string; item: StaffSubmission | null; onDone: () => void }) {
  const qc = useQueryClient();
  const groups = useTeachingGroups();
  const allModules = useModules();
  const existing = (item as { plan?: LessonPlanData | null } | null)?.plan;
  const [p, setP] = useState<LessonPlanData>(() => ({ ...emptyPlan(), ...(existing ?? {}) }));
  const [groupId, setGroupId] = useState(item?.group_id ?? "");
  const [moduleId, setModuleId] = useState(item?.module_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof LessonPlanData>(k: K, v: LessonPlanData[K]) => setP((x) => ({ ...x, [k]: v }));

  const group = groups.data?.find((g) => g.id === groupId);
  const qualId = (group as { qualification_id?: string | null } | undefined)?.qualification_id ?? null;
  const modules = (allModules.data ?? []).filter((m) => m.is_active !== false && (!qualId || m.qualification_id === qualId));
  const topics = useQuery({
    queryKey: ["module-topics", moduleId],
    enabled: Boolean(moduleId),
    queryFn: async () => ((await supabase.from("module_topics").select("title, code").eq("module_id", moduleId).order("sort_order")).data ?? []) as { title: string; code: string | null }[],
  });
  // Subjects / topics typed before, to choose again.
  const used = useQuery({
    queryKey: ["lesson-plan-used", staffId],
    queryFn: async () => ((await supabase.from("staff_submissions").select("plan").eq("category", "lesson_plan").not("plan", "is", null).limit(200)).data ?? []) as { plan: LessonPlanData }[],
  });
  const subjectOptions = useMemo(() => [...new Set([...modules.map((m) => m.title), ...(used.data ?? []).map((u) => u.plan?.subject).filter(Boolean) as string[]])], [modules, used.data]);
  const topicOptions = useMemo(() => [...new Set([...(topics.data ?? []).map((t) => `${t.code ? t.code + " " : ""}${t.title}`), ...(used.data ?? []).map((u) => u.plan?.topic).filter(Boolean) as string[]])], [topics.data, used.data]);

  function pickModule(id: string) {
    setModuleId(id);
    const m = (allModules.data ?? []).find((x) => x.id === id);
    setP((x) => ({ ...x, module_heading: moduleHeading(m, allModules.data ?? []), subject: x.subject || (m?.title ?? "") }));
  }
  const toggle = (k: "methods" | "resources", v: string) => set(k, p[k].includes(v) ? p[k].filter((x) => x !== v) : [...p[k], v]);
  const setCell = (r: number, d: number, v: string) => set("rows", p.rows.map((row, i) => (i === r ? { ...row, cells: p.days.map((_, j) => (j === d ? v : row.cells[j] ?? "")) } : row)));

  async function save() {
    setError("");
    if (!groupId) return setError("Choose the class.");
    if (!p.subject.trim() || !p.topic.trim()) return setError("Fill in the subject and the topic.");
    if (!p.rows.some((r) => r.outcome.trim())) return setError("Type at least one learning outcome.");
    setBusy(true);
    const row = {
      staff_id: staffId, category: "lesson_plan", title: `${p.topic.trim()}`.slice(0, 200), description: p.subject.trim().slice(0, 2000),
      group_id: groupId, module_id: moduleId || null, plan: p,
      ...(item?.status === "needs_changes" ? { status: "submitted" } : {}),
    };
    const { error } = item
      ? await supabase.from("staff_submissions").update(row as never).eq("id", item.id)
      : await supabase.from("staff_submissions").insert(row as never);
    setBusy(false);
    if (error) return setError(/plan/.test(error.message) ? "Run database update 165 in Supabase first (lesson plan form)." : friendlyError(error));
    void qc.invalidateQueries({ queryKey: ["staff_submissions"] });
    onDone();
  }

  const label = (t: ReactNode) => <span className="text-xs font-bold uppercase text-slate-600">{t}</span>;
  return (
    <div className="space-y-5 border-b border-gold-200 bg-gold-50/40 p-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Class" required>
          <Select value={groupId} onChange={(e) => { setGroupId(e.target.value); setModuleId(""); }}>
            <option value="">Choose…</option>
            {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
        </Field>
        <Field label="Knowledge module" hint="The modules on the system for this class's course.">
          <Select value={moduleId} onChange={(e) => pickModule(e.target.value)}>
            <option value="">Choose…</option>
            {modules.map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
          </Select>
        </Field>
      </div>

      <div className="rounded-lg border border-slate-300 bg-white p-4">
        <div className="mb-3 text-center text-lg font-bold">Page 1 · Lesson Plan</div>
        <div className="space-y-2 border-2 border-slate-800 p-2">
          <label className="block">{label("Subject")} <span className="text-[11px] text-slate-400">(choose or type)</span>
            <Input list="lp-subjects" value={p.subject} onChange={(e) => set("subject", e.target.value)} placeholder="e.g. Social Auxiliary work and Social welfare services in South African context" /></label>
          <datalist id="lp-subjects">{subjectOptions.map((s) => <option key={s} value={s} />)}</datalist>
          <label className="block">{label("Topic")} <span className="text-[11px] text-slate-400">(choose or type)</span>
            <Input list="lp-topics" value={p.topic} onChange={(e) => set("topic", e.target.value)} placeholder="e.g. Fundamental definitions and principles associated with Social work" /></label>
          <datalist id="lp-topics">{topicOptions.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead><tr>
              <th className={cn(head, "w-1/3 border border-slate-700 px-2 py-2")}>LEARNING OUTCOMES<br /><span className="normal-case">(SWAT – student will be able to do)</span></th>
              {p.days.map((d, i) => (
                <th key={i} className={cn(head, "border border-slate-700 px-1 py-1")}>
                  <div className="flex items-center gap-1"><input className="w-full rounded bg-white/70 px-1 py-1 text-center font-bold" value={d} onChange={(e) => set("days", p.days.map((x, j) => (j === i ? e.target.value : x)))} />
                    {p.days.length > 1 && <button type="button" title="Remove this day" onClick={() => setP((x) => ({ ...x, days: x.days.filter((_, j) => j !== i), rows: x.rows.map((r) => ({ ...r, cells: r.cells.filter((_, j) => j !== i) })) }))}><X className="h-3.5 w-3.5" /></button>}</div>
                </th>
              ))}
            </tr></thead>
            <tbody>
              {p.rows.map((r, i) => (
                <tr key={i} className="align-top">
                  <td className="border border-slate-700 p-1">
                    <Textarea rows={5} className={box} value={r.outcome} onChange={(e) => set("rows", p.rows.map((x, j) => (j === i ? { ...x, outcome: e.target.value } : x)))} placeholder="e.g. KT0102 Define the concept of Social auxiliary work" />
                    {p.rows.length > 1 && <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs text-red-600" onClick={() => set("rows", p.rows.filter((_, j) => j !== i))}><Trash2 className="h-3 w-3" /> Remove row</button>}
                  </td>
                  {p.days.map((_, d) => <td key={d} className="border border-slate-700 p-1"><Textarea rows={8} className={box} value={r.cells[d] ?? ""} onChange={(e) => setCell(i, d, e.target.value)} placeholder="a) …&#10;b) …" /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => set("rows", [...p.rows, { outcome: "", cells: p.days.map(() => "") }])}><Plus className="h-3.5 w-3.5" /> Add learning outcome</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setP((x) => ({ ...x, days: [...x.days, `DAY ${x.days.length + 1}`], rows: x.rows.map((r) => ({ ...r, cells: [...r.cells, ""] })) }))}><Plus className="h-3.5 w-3.5" /> Add day</Button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-300 bg-white p-4">
        <div className="mb-3 text-center text-lg font-bold">Page 2 · Lesson Plan</div>
        <label className="block">{label("Knowledge module")} <span className="text-[11px] text-slate-400">(filled in from the module you chose – you may change it)</span>
          <Textarea rows={2} className={cn(box, "font-bold uppercase")} value={p.module_heading} onChange={(e) => set("module_heading", e.target.value)} /></label>
        <table className="mt-3 w-full border-collapse text-sm">
          <tbody>
            <tr><td className="w-44 border border-slate-700 px-2 py-2 font-bold">KNOWLEDGE TOPIC 1</td>
              <td className="border border-slate-700 p-1"><Input list="lp-topics" value={p.knowledge_topic} onChange={(e) => set("knowledge_topic", e.target.value)} placeholder="Choose or type the topic" /></td></tr>
            <tr><td className="border border-slate-700 px-2 py-2 font-bold">LEARNING OUTCOMES</td>
              <td className="border border-slate-700 p-1"><Textarea rows={2} className={box} value={p.km_outcomes} onChange={(e) => set("km_outcomes", e.target.value)} placeholder="e.g. KT0102 History of social work and social auxiliary work in South Africa" /></td></tr>
          </tbody>
        </table>
        <div className={cn(head, "mt-5 border border-b-0 border-slate-700 py-1.5")}>TEACHING METHODS <span className="font-normal normal-case">– tap the box next to each method you use</span></div>
        <TickGrid items={TEACHING_METHODS} perRow={5} chosen={p.methods} onToggle={(x) => toggle("methods", x)} />
        {p.methods.includes("OTHER") && <Input className="mt-1" value={p.methods_other} onChange={(e) => set("methods_other", e.target.value)} placeholder="Other teaching method…" />}
        <div className={cn(head, "mt-5 border border-b-0 border-slate-700 py-1.5")}>SUPPLEMENTARY MATERIALS/RESOURCES/TEACHING AIDS</div>
        <TickGrid items={RESOURCES} perRow={4} chosen={p.resources} onToggle={(x) => toggle("resources", x)} />
        {p.resources.includes("OTHER") && <Input className="mt-1" value={p.resources_other} onChange={(e) => set("resources_other", e.target.value)} placeholder="Other resource…" />}
      </div>

      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button variant="gold" onClick={save} loading={busy}>{item ? (item.status === "needs_changes" ? "Save and resubmit" : "Save") : "Submit lesson plan"}</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

/** Opened lesson plan with a Print / PDF button. */
export function LessonPlanViewer({ plan, onClose }: { plan: LessonPlanData; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  // Print only the lesson plan (in its own window, with the app's styles), not the menu behind it.
  function print() {
    const w = window.open("", "_blank");
    if (!w || !sheet.current) return window.print();
    const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => n.outerHTML).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Lesson plan</title>${styles}<style>@page{size:A4;margin:12mm}.break-after-page{break-after:page}</style></head><body>${sheet.current.innerHTML}</body></html>`);
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch { /* already printed */ } }, 800);
  }
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 p-4 print:static print:bg-white print:p-0" onClick={onClose}>
      <div className="mx-auto max-w-4xl rounded-xl bg-white shadow-xl print:max-w-none print:shadow-none" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end gap-2 border-b p-3 print:hidden">
          <Button size="sm" variant="gold" onClick={print}><Printer className="h-4 w-4" /> Print / Save as PDF</Button>
          <Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Close</Button>
        </div>
        <div ref={sheet}><LessonPlanSheet plan={plan} /></div>
      </div>
    </div>
  );
}
