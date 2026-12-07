import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useFacilitators, useGroupModules, useGroups, useModules, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { CurriculumModule, ModuleTopic, ModuleType } from "@/lib/types";
import { cn, CPD_TYPE_LABELS, formatHours, friendlyError, MODULE_TYPE_LABELS, moduleLabel } from "@/lib/utils";

const TYPES: ModuleType[] = ["knowledge", "practical", "work_experience"];
const TARGET: Record<ModuleType, "knowledge_hours" | "practical_hours" | "work_experience_hours"> = {
  knowledge: "knowledge_hours", practical: "practical_hours", work_experience: "work_experience_hours",
};

type ModuleForm = { module_type: ModuleType; code: string; title: string; nqf_level: string; credits: string; notional_hours: string };
const EMPTY_MODULE: ModuleForm = { module_type: "knowledge", code: "", title: "", nqf_level: "", credits: "", notional_hours: "" };

function Topics({ module, editable }: { module: CurriculumModule; editable: boolean }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const topics = useQuery({
    queryKey: ["module_topics", module.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("module_topics").select("*").eq("module_id", module.id).order("sort_order");
      if (error) throw error;
      return data as ModuleTopic[];
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["module_topics", module.id] });

  async function add(e: FormEvent) {
    e.preventDefault();
    setError("");
    const next = Math.max(0, ...(topics.data ?? []).map((t) => t.sort_order)) + 1;
    const { error } = await supabase.from("module_topics").insert({ module_id: module.id, title: title.trim(), sort_order: next });
    if (error) return setError(friendlyError(error));
    setTitle("");
    refresh();
  }
  async function remove(t: ModuleTopic) {
    if (!confirm(`Remove "${t.title}"?`)) return;
    const { error } = await supabase.from("module_topics").delete().eq("id", t.id);
    if (error) setError(friendlyError(error));
    refresh();
  }

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Study units / topics</div>
      {topics.isLoading ? <Spinner /> : (
        <ol className="space-y-1">
          {!topics.data?.length && <li className="text-sm text-slate-400">No topics captured yet.</li>}
          {topics.data?.map((t, i) => (
            <li key={t.id} className="flex items-center justify-between gap-2 text-sm text-slate-700">
              <span><span className="mr-2 text-slate-400">{i + 1}.</span>{t.title}</span>
              {editable && <button onClick={() => remove(t)} className="text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
            </li>
          ))}
        </ol>
      )}
      {editable && (
        <form onSubmit={add} className="mt-3 flex gap-2">
          <Input className="h-9" placeholder="Add a study unit or topic" value={title} onChange={(e) => setTitle(e.target.value)} required />
          <Button size="sm" type="submit" variant="outline"><Plus className="h-4 w-4" /> Add</Button>
        </form>
      )}
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </div>
  );
}

function Curriculum({ qualificationId, editable }: { qualificationId: string; editable: boolean }) {
  const quals = useQualifications();
  const modules = useModules(qualificationId);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CurriculumModule | "new" | null>(null);
  const [form, setForm] = useState<ModuleForm>(EMPTY_MODULE);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const qual = quals.data?.find((q) => q.id === qualificationId);

  function start(m: CurriculumModule | "new", type?: ModuleType) {
    setError("");
    setEditing(m);
    setForm(m === "new" ? { ...EMPTY_MODULE, module_type: type ?? "knowledge" } : {
      module_type: m.module_type, code: m.code ?? "", title: m.title, nqf_level: m.nqf_level?.toString() ?? "",
      credits: m.credits?.toString() ?? "", notional_hours: m.notional_hours?.toString() ?? "",
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const num = (v: string) => (v === "" ? null : Number(v));
    const payload = {
      qualification_id: qualificationId, module_type: form.module_type, code: form.code.trim() || null, title: form.title.trim(),
      nqf_level: num(form.nqf_level), credits: num(form.credits), notional_hours: num(form.notional_hours),
      ...(cpd ? { code: null, nqf_level: null, credits: null, notional_hours: null } : {}),
    };
    const { error } = editing === "new"
      ? await supabase.from("modules").insert({ ...payload, sort_order: (modules.data?.length ?? 0) + 1 })
      : await supabase.from("modules").update(payload).eq("id", (editing as CurriculumModule).id);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    setEditing(null);
    queryClient.invalidateQueries({ queryKey: ["modules"] });
  }

  async function remove(m: CurriculumModule) {
    if (!confirm(`Delete module "${m.title}" and its topics? Registers that used it will keep their hours but lose the module link.`)) return;
    const { error } = await supabase.from("modules").delete().eq("id", m.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["modules"] });
  }

  const set = (k: keyof ModuleForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  if (modules.isLoading) return <Spinner />;
  // CPD skills programmes: only Theory and Practical units – no codes, NQF level, credits or hours.
  const cpd = qual?.course_type === "cpd";
  const types = cpd ? TYPES.filter((t) => t !== "work_experience") : TYPES;
  const L = cpd ? CPD_TYPE_LABELS : MODULE_TYPE_LABELS;

  return (
    <div className="space-y-6">
      {error && <Alert>{error}</Alert>}
      {editing && (
        <Card>
          <CardHeader title={cpd ? (editing === "new" ? "Add a theory or practical part" : "Edit part") : editing === "new" ? "Add module" : "Edit module"} />
          <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={cpd ? "Theory or practical" : "Module type"} required>
              <Select value={form.module_type} onChange={set("module_type")}>
                {types.map((t) => <option key={t} value={t}>{cpd ? L[t].long : `${L[t].short} – ${L[t].long}`}</option>)}
              </Select>
            </Field>
            {!cpd && <Field label="Module code" hint="As in the QCTO curriculum document."><Input value={form.code} onChange={set("code")} /></Field>}
            <Field label="Title" required className={cpd ? "sm:col-span-1 lg:col-span-2" : undefined}><Input value={form.title} onChange={set("title")} required placeholder={cpd ? "e.g. Vital signs" : undefined} /></Field>
            {!cpd && <>
            <Field label="NQF level"><Input type="number" min={1} max={10} value={form.nqf_level} onChange={set("nqf_level")} /></Field>
            <Field label="Credits" hint="1 credit = 10 notional hours.">
              <Input type="number" min={0} value={form.credits}
                onChange={(e) => { const c = e.target.value; setForm((f) => ({ ...f, credits: c, notional_hours: c === "" ? "" : String(Math.round(Number(c) * 10)) })); }} />
            </Field>
            <Field label="Notional hours" hint="Filled in from the credits. Change it only if the curriculum says otherwise."><Input type="number" min={0} value={form.notional_hours} onChange={set("notional_hours")} /></Field>
            </>}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="gold" loading={saving}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      {cpd && (
        <Alert tone="gold">CPD-accredited skills programme{qual?.cpd_accredited_by ? ` (${qual.cpd_accredited_by})` : ""}: it is made up of <strong>Theory</strong> and <strong>Practical</strong> only – no codes, credits or hours. Add each part below; open a part to list its topics.</Alert>
      )}
      {types.map((type) => {
        const list = (modules.data ?? []).filter((m) => m.module_type === type);
        const hours = list.reduce((s, m) => s + (m.notional_hours ?? 0), 0);
        const credits = list.reduce((s, m) => s + (m.credits ?? 0), 0);
        const target = qual?.[TARGET[type]];
        return (
          <Card key={type}>
            <CardHeader
              title={cpd ? L[type].long : `${L[type].short} · ${L[type].long}`}
              description={cpd ? `${list.length} part(s)` : `${list.length} module(s) · ${credits} credits${target ? ` of ${Math.round(target / 10)}` : ""} · ${formatHours(hours)} notional hours${target ? ` of ${formatHours(target)} required` : ""}`}
              action={editable && !editing && <Button size="sm" variant="outline" onClick={() => start("new", type)}><Plus className="h-4 w-4" /> Add {cpd ? L[type].long.toLowerCase() : L[type].short}</Button>}
            />
            {!list.length ? (
              <p className="px-5 py-4 text-sm text-slate-400">No {L[type].long.toLowerCase()} {cpd ? "parts " : ""}captured yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.map((m) => (
                  <li key={m.id}>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <button onClick={() => setOpen(open === m.id ? null : m.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        {open === m.id ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                        <span className="min-w-0">
                          <span className="block font-medium text-slate-800">{m.code && <span className="mr-2 font-mono text-xs text-brand-700">{m.code}</span>}{m.title}</span>
                          <span className="mt-0.5 flex flex-wrap gap-1.5">
                            {m.nqf_level && <Badge>NQF {m.nqf_level}</Badge>}
                            {m.credits != null && <Badge>{m.credits} credits</Badge>}
                            {m.notional_hours != null && <Badge tone="gold">{m.notional_hours} hours</Badge>}
                          </span>
                        </span>
                      </button>
                      {editable && (
                        <div className="flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => start(m)}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => remove(m)} className="hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      )}
                    </div>
                    {open === m.id && <Topics module={m} editable={editable} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function Allocations({ qualificationId }: { qualificationId: string }) {
  const groups = useGroups();
  const modules = useModules(qualificationId);
  const facilitators = useFacilitators();
  const allocations = useGroupModules();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const qualGroups = (groups.data ?? []).filter((g) => g.qualification_id === qualificationId);

  async function assign(groupId: string, moduleId: string, facilitatorId: string) {
    setError("");
    const { error } = facilitatorId
      ? await supabase.from("group_modules").upsert({ group_id: groupId, module_id: moduleId, facilitator_id: facilitatorId }, { onConflict: "group_id,module_id" })
      : await supabase.from("group_modules").delete().eq("group_id", groupId).eq("module_id", moduleId);
    if (error) setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["group_modules"] });
  }

  if (groups.isLoading || modules.isLoading) return <Spinner />;
  if (!qualGroups.length) return <Card><EmptyState title="No groups for this qualification" description="Create a group under System Settings → Classes & intakes first." /></Card>;
  if (!modules.data?.length) return <Card><EmptyState title="No modules yet" description="Capture the curriculum modules first, on the Curriculum tab." /></Card>;

  return (
    <div className="space-y-6">
      {error && <Alert>{error}</Alert>}
      {!facilitators.data?.length && <Alert tone="gold">No facilitators yet. Give staff the Facilitator role under System Settings → Users & roles.</Alert>}
      {qualGroups.map((g) => (
        <Card key={g.id}>
          <CardHeader title={g.name} description="Who delivers each module to this group." />
          <div className="divide-y divide-slate-100">
            {modules.data!.map((m) => {
              const current = allocations.data?.find((a) => a.group_id === g.id && a.module_id === m.id);
              return (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
                  <span className="text-sm text-slate-700"><Badge tone="green">{moduleLabel(m).short}</Badge> <span className="ml-1">{m.code && <span className="mr-1 font-mono text-xs text-brand-700">{m.code}</span>}{m.title}</span></span>
                  <Select className="h-9 w-60 text-sm" value={current?.facilitator_id ?? ""} onChange={(e) => assign(g.id, m.id, e.target.value)}>
                    <option value="">Not allocated</option>
                    {facilitators.data?.map((f) => <option key={f.id} value={f.id}>{f.full_name || f.email}</option>)}
                  </Select>
                </div>
              );
            })}
          </div>
        </Card>
      ))}
    </div>
  );
}

export default function Academics() {
  const { isAdmin } = useAuth();
  const quals = useQualifications();
  const [qualificationId, setQualificationId] = useState("");
  const [tab, setTab] = useState<"curriculum" | "allocations">("curriculum");
  const active = useMemo(() => (quals.data ?? []).filter((q) => q.is_active), [quals.data]);

  useEffect(() => {
    if (!qualificationId && active.length) setQualificationId(active[0].id);
  }, [active, qualificationId]);

  return (
    <div>
      <PageHeader title="Academic Management" description="Curriculum modules, study units and facilitator allocations per qualification." />
      {quals.isLoading ? <Spinner /> : !active.length ? (
        <Card><EmptyState icon={<BookOpen className="h-6 w-6" />} title="No qualifications yet" description="Add a qualification under System Settings → Courses & fees." /></Card>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <Select className="w-full max-w-md" value={qualificationId} onChange={(e) => setQualificationId(e.target.value)}>
              {active.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
            </Select>
            {isAdmin && (
              <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
                {(["curriculum", "allocations"] as const).map((t) => (
                  <button key={t} onClick={() => setTab(t)}
                    className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
                    {t === "curriculum" ? "Curriculum" : "Facilitator allocation"}
                  </button>
                ))}
              </div>
            )}
          </div>
          {qualificationId && (tab === "curriculum" || !isAdmin
            ? <Curriculum qualificationId={qualificationId} editable={isAdmin} />
            : <Allocations qualificationId={qualificationId} />)}
        </>
      )}
    </div>
  );
}
