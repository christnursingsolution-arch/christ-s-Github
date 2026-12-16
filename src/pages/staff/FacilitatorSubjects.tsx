import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { Alert, Badge, Card, CardHeader, Spinner } from "@/components/ui";
import { useGroups, useModules, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { cn, moduleLabel } from "@/lib/utils";

type Alloc = { group_id: string; module_id: string; facilitator_id: string | null };
export const key = (g: string, m: string) => `${g}|${m}`;

/** All subject allocations (class + subject → facilitator). */
export function useAllocations() {
  return useQuery({
    queryKey: ["group_modules", "all"],
    queryFn: async () => {
      const { data, error } = await supabase.from("group_modules").select("group_id, module_id, facilitator_id");
      if (error) throw error;
      return data as Alloc[];
    },
  });
}

/**
 * Save which subjects (class + module) this facilitator teaches. Ticked ones are given to them;
 * ones they had and are no longer ticked become unallocated. The facilitator then sees only the
 * learners of these classes, and those learners see this facilitator.
 */
export async function saveSubjects(userId: string, chosen: Set<string>, current: Alloc[]) {
  const mine = current.filter((a) => a.facilitator_id === userId);
  const add = [...chosen].filter((k) => !mine.some((a) => key(a.group_id, a.module_id) === k)).map((k) => {
    const [group_id, module_id] = k.split("|");
    return { group_id, module_id, facilitator_id: userId };
  });
  const remove = mine.filter((a) => !chosen.has(key(a.group_id, a.module_id)));
  if (add.length) {
    const { error } = await supabase.from("group_modules").upsert(add as never, { onConflict: "group_id,module_id" });
    if (error) throw error;
  }
  for (const r of remove) {
    const { error } = await supabase.from("group_modules").update({ facilitator_id: null } as never)
      .eq("group_id", r.group_id).eq("module_id", r.module_id).eq("facilitator_id", userId);
    if (error) throw error;
  }
}

/** Tick the subjects a facilitator teaches, class by class. */
export function SubjectPicker({ userId, value, onChange, loginIsFacilitator }: {
  userId: string | null; value: Set<string>; onChange: (v: Set<string>) => void; loginIsFacilitator: boolean | undefined;
}) {
  const groups = useGroups();
  const modules = useModules();
  const quals = useQualifications();
  const allocs = useAllocations();
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const active = (groups.data ?? []).filter((g) => g.is_active);
  const others = useMemo(() => new Map((allocs.data ?? []).filter((a) => a.facilitator_id && a.facilitator_id !== userId).map((a) => [key(a.group_id, a.module_id), a.facilitator_id])), [allocs.data, userId]);

  if (groups.isLoading || modules.isLoading || allocs.isLoading) return <Spinner />;
  const toggle = (k: string) => { const n = new Set(value); if (n.has(k)) n.delete(k); else n.add(k); onChange(n); };

  return (
    <Card>
      <CardHeader title="Subjects this facilitator teaches"
        description="Tick the subjects per class. The facilitator then sees only the learners of those classes on their portal, and those learners see only their own facilitators." />
      <div className="space-y-3 p-5">
        {!userId && <Alert tone="gold">Choose their <strong>CNS-IMS login</strong> above first. Subjects are linked to the login, so the facilitator sees their learners when they log in.</Alert>}
        {userId && loginIsFacilitator === false && <Alert tone="gold">This login does not have the <strong>Facilitator</strong> role yet. Give it under System Settings → Users & roles, otherwise they cannot see their learners.</Alert>}
        {!active.length && <p className="text-sm text-slate-500">No active classes yet. Create a class under System Settings → Classes & intakes.</p>}
        {active.map((g) => {
          const mods = (modules.data ?? []).filter((m) => m.qualification_id === g.qualification_id && m.is_active !== false);
          const picked = mods.filter((m) => value.has(key(g.id, m.id))).length;
          const isOpen = openGroup === g.id || picked > 0;
          return (
            <div key={g.id} className="rounded-xl border border-slate-200">
              <button type="button" onClick={() => setOpenGroup(openGroup === g.id ? null : g.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                <span>
                  <span className="font-semibold text-brand-900">{g.name}</span>
                  <span className="ml-2 text-xs text-slate-500">{quals.data?.find((q) => q.id === g.qualification_id)?.title ?? ""}</span>
                </span>
                {picked > 0 ? <Badge tone="green">{picked} subject{picked > 1 ? "s" : ""}</Badge> : <span className="text-xs text-brand-700">Choose subjects</span>}
              </button>
              {isOpen && (
                <div className="border-t border-slate-100 px-4 py-3">
                  {!mods.length ? <p className="text-sm text-slate-500">This course has no subjects (modules) yet. Add them under Curriculum.</p> : (
                    <>
                      <div className="mb-2 flex gap-3 text-xs">
                        <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => { const n = new Set(value); mods.forEach((m) => n.add(key(g.id, m.id))); onChange(n); }}>Tick all</button>
                        <button type="button" className="font-medium text-slate-500 hover:underline" onClick={() => { const n = new Set(value); mods.forEach((m) => n.delete(key(g.id, m.id))); onChange(n); }}>Untick all</button>
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {mods.map((m) => {
                          const k = key(g.id, m.id);
                          const taken = others.has(k);
                          return (
                            <label key={m.id} className={cn("flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm", value.has(k) ? "bg-brand-50" : "hover:bg-slate-50")}>
                              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={value.has(k)} onChange={() => toggle(k)} />
                              <span><BookOpen className="mr-1 inline h-3.5 w-3.5 text-brand-600" />{m.code ? `${m.code} · ` : ""}{m.title} <span className="text-xs text-slate-400">({moduleLabel(m).short})</span>
                                {taken && !value.has(k) && <span className="block text-xs text-gold-700">Another facilitator teaches this now – ticking it moves it to this facilitator.</span>}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** The subjects ticked now for a facilitator's login, kept in sync when the login changes. */
export function useSubjectSelection(userId: string | null) {
  const allocs = useAllocations();
  const [value, setValue] = useState<Set<string>>(new Set());
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!allocs.data || loadedFor === userId) return;
    setValue(new Set(allocs.data.filter((a) => userId && a.facilitator_id === userId).map((a) => key(a.group_id, a.module_id))));
    setLoadedFor(userId);
  }, [allocs.data, userId, loadedFor]);
  return { value, setValue, allocs: allocs.data ?? [] };
}

/** Does this login have the Facilitator role? */
export function useLoginIsFacilitator(userId: string | null) {
  return useQuery({
    queryKey: ["login-is-facilitator", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data } = await supabase.from("user_roles").select("role").eq("user_id", userId!).eq("role", "facilitator");
      return Boolean(data?.length);
    },
  }).data;
}
