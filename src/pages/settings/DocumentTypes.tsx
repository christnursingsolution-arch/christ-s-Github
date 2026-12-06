import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { DocumentType } from "@/lib/types";
import { friendlyError } from "@/lib/utils";

export default function DocumentTypes() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const types = useQuery({
    queryKey: ["document_types"],
    queryFn: async () => {
      const { data, error } = await supabase.from("document_types").select("*").order("sort_order");
      if (error) throw error;
      return data as DocumentType[];
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["document_types"] });

  async function add(e: FormEvent) {
    e.preventDefault();
    setError("");
    const sort = Math.max(0, ...(types.data ?? []).map((t) => t.sort_order)) + 1;
    const { error } = await supabase.from("document_types").insert({ name: name.trim(), sort_order: sort });
    if (error) return setError(error.message.includes("duplicate") ? "That document type already exists." : friendlyError(error));
    setName("");
    refresh();
  }

  async function toggle(t: DocumentType) {
    setError("");
    const { error } = await supabase.from("document_types").update({ is_required: !t.is_required }).eq("id", t.id);
    if (error) setError(friendlyError(error));
    refresh();
  }

  return (
    <Card>
      <CardHeader title="Document types" description="Required documents are added automatically to every new learner's checklist." />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-5">
        <Field label="New document type" className="min-w-[240px] flex-1">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Medical certificate" required />
        </Field>
        <Button type="submit" variant="gold"><Plus className="h-4 w-4" /> Add</Button>
      </form>
      {types.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-slate-100">
          {types.data?.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <span className="text-sm font-medium text-slate-800">{t.name}</span>
              <div className="flex items-center gap-3">
                <Badge tone={t.is_required ? "green" : "slate"}>{t.is_required ? "Required" : "Optional"}</Badge>
                <Button size="sm" variant="ghost" onClick={() => toggle(t)}>{t.is_required ? "Make optional" : "Make required"}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Changes apply to learners registered from now on; existing checklists stay as they are.</p>
    </Card>
  );
}
