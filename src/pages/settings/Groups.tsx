import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Layers, Pencil, Plus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Spinner } from "@/components/ui";
import { lookup, useFacilitators, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LearnerGroup } from "@/lib/types";
import { formatDate, friendlyError, MODE_LABELS } from "@/lib/utils";

const FIELDS = ["name", "qualification_id", "facilitator_id", "learning_mode", "start_date", "end_date"] as const;
type Values = Record<(typeof FIELDS)[number], string>;
const EMPTY: Values = { name: "", qualification_id: "", facilitator_id: "", learning_mode: "face_to_face", start_date: "", end_date: "" };

export default function Groups() {
  const groups = useGroups();
  const quals = useQualifications();
  const facilitators = useFacilitators();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<LearnerGroup | "new" | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const qualMap = lookup(quals.data);
  const facMap = lookup(facilitators.data);

  function open(g: LearnerGroup | "new") {
    setError("");
    setEditing(g);
    setValues(g === "new" ? EMPTY : (Object.fromEntries(FIELDS.map((k) => [k, (g[k] as string | null) ?? ""])) as Values));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const payload = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim() || null]));
    const { error } = editing === "new"
      ? await supabase.from("learner_groups").insert(payload as never)
      : await supabase.from("learner_groups").update(payload as never).eq("id", (editing as LearnerGroup).id);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["learner_groups"] });
    setEditing(null);
  }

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
            {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="gold" loading={saving}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <CardHeader title="Groups & cohorts" description="Learner groups, their qualification and responsible facilitator."
          action={!editing && <Button size="sm" variant="gold" onClick={() => open("new")}><Plus className="h-4 w-4" /> Add</Button>} />
        {groups.isLoading ? <Spinner /> : !groups.data?.length ? (
          <EmptyState icon={<Layers className="h-6 w-6" />} title="No groups yet" description="Create a group to allocate learners and a facilitator together." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {groups.data.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="font-medium text-slate-800">{g.name}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone="green">{qualMap.get(g.qualification_id ?? "")?.title ?? "No qualification"}</Badge>
                    <Badge>{MODE_LABELS[g.learning_mode]}</Badge>
                    <Badge tone="blue">{facMap.get(g.facilitator_id ?? "")?.full_name ?? "No facilitator"}</Badge>
                    {(g.start_date || g.end_date) && <Badge tone="gold">{formatDate(g.start_date)} – {formatDate(g.end_date)}</Badge>}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => open(g)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
