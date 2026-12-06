import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Spinner } from "@/components/ui";
import { useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Qualification } from "@/lib/types";
import { formatRand, friendlyError } from "@/lib/utils";

const TEXT = ["title", "saqa_id", "qcto_code"] as const;
const NUM = ["registration_fee", "nqf_level", "credits", "notional_hours", "knowledge_hours", "practical_hours", "work_experience_hours"] as const;
type Values = Record<(typeof TEXT)[number] | (typeof NUM)[number], string>;
const EMPTY = Object.fromEntries([...TEXT, ...NUM].map((k) => [k, ""])) as Values;

export default function Qualifications() {
  const quals = useQualifications();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Qualification | "new" | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function open(q: Qualification | "new") {
    setError("");
    setEditing(q);
    setValues(q === "new" ? EMPTY : (Object.fromEntries([...TEXT, ...NUM].map((k) => [k, q[k]?.toString() ?? ""])) as Values));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const payload: Record<string, string | number | null> = {};
    TEXT.forEach((k) => (payload[k] = values[k].trim() || null));
    NUM.forEach((k) => (payload[k] = values[k] === "" ? null : Number(values[k])));
    payload.registration_fee = Number(values.registration_fee || 0);
    const { error } = editing === "new"
      ? await supabase.from("qualifications").insert(payload as never)
      : await supabase.from("qualifications").update(payload as never).eq("id", (editing as Qualification).id);
    setSaving(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["qualifications"] });
    setEditing(null);
  }

  const split = Number(values.knowledge_hours || 0) + Number(values.practical_hours || 0) + Number(values.work_experience_hours || 0);
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      {editing && (
        <Card>
          <CardHeader title={editing === "new" ? "Add qualification" : "Edit qualification"} />
          <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Title" required className="sm:col-span-2 lg:col-span-3"><Input value={values.title} onChange={set("title")} required /></Field>
            <Field label="Registration fee (R)" hint="Shown to applicants on the online form. 0 = no fee.">
              <Input type="number" min={0} step="0.01" value={values.registration_fee} onChange={set("registration_fee")} />
            </Field>
            <Field label="SAQA ID"><Input value={values.saqa_id} onChange={set("saqa_id")} /></Field>
            <Field label="QCTO curriculum code"><Input value={values.qcto_code} onChange={set("qcto_code")} /></Field>
            <Field label="NQF level"><Input type="number" min={1} max={10} value={values.nqf_level} onChange={set("nqf_level")} /></Field>
            <Field label="Credits"><Input type="number" min={0} value={values.credits} onChange={set("credits")} /></Field>
            <Field label="Total notional hours"><Input type="number" min={0} value={values.notional_hours} onChange={set("notional_hours")} /></Field>
            <div />
            <Field label="Knowledge module hours (KM)"><Input type="number" min={0} value={values.knowledge_hours} onChange={set("knowledge_hours")} /></Field>
            <Field label="Practical skills hours (PM)"><Input type="number" min={0} value={values.practical_hours} onChange={set("practical_hours")} /></Field>
            <Field label="Work experience hours (WM)"><Input type="number" min={0} value={values.work_experience_hours} onChange={set("work_experience_hours")} /></Field>
            {split > 0 && values.notional_hours && split !== Number(values.notional_hours) && (
              <div className="sm:col-span-2 lg:col-span-3"><Alert tone="gold">KM + PM + WM = {split} hours, but total notional hours is {values.notional_hours}.</Alert></div>
            )}
            {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" variant="gold" loading={saving}>Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <CardHeader title="Qualifications" description="The QCTO occupational qualifications and programmes the institution offers."
          action={!editing && <Button size="sm" variant="gold" onClick={() => open("new")}><Plus className="h-4 w-4" /> Add</Button>} />
        {quals.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-slate-100">
            {quals.data?.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="font-medium text-slate-800">{q.title}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone={Number(q.registration_fee) > 0 ? "gold" : "slate"}>Registration fee {formatRand(q.registration_fee)}</Badge>
                    {q.qcto_code && <Badge tone="green">QCTO {q.qcto_code}</Badge>}
                    {q.saqa_id && <Badge>SAQA {q.saqa_id}</Badge>}
                    {q.nqf_level && <Badge>NQF {q.nqf_level}</Badge>}
                    {q.credits != null && <Badge>{q.credits} credits</Badge>}
                    {q.notional_hours != null && <Badge tone="gold">{q.notional_hours.toLocaleString()} notional hours</Badge>}
                    {!q.qcto_code && !q.saqa_id && <span className="text-slate-400">SAQA ID and QCTO code not captured yet</span>}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => open(q)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
