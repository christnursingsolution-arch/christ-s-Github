import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, GraduationCap } from "lucide-react";
import { Alert, Card, CardHeader, Spinner } from "@/components/ui";
import { useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

/** The courses a staff member teaches (update 103). */
export function useStaffCourses(staffId: string | null) {
  return useQuery({
    queryKey: ["staff_courses", staffId],
    enabled: Boolean(staffId),
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_courses").select("qualification_id").eq("staff_id", staffId!);
      if (error) {
        if (/staff_courses/.test(error.message)) throw new Error("Please run update 103 in Supabase first (SQL editor), then refresh.");
        throw error;
      }
      return (data as { qualification_id: string }[]).map((r) => r.qualification_id);
    },
  });
}

/** Save the ticked courses for this staff member. */
export async function saveStaffCourses(staffId: string, chosen: string[], before: string[]) {
  const add = chosen.filter((c) => !before.includes(c));
  const remove = before.filter((c) => !chosen.includes(c));
  if (add.length) {
    const { error } = await supabase.from("staff_courses").insert(add.map((qualification_id) => ({ staff_id: staffId, qualification_id })) as never);
    if (error) throw error;
  }
  if (remove.length) {
    const { error } = await supabase.from("staff_courses").delete().eq("staff_id", staffId).in("qualification_id", remove);
    if (error) throw error;
  }
}

/** Tick the course(s) this staff member teaches. */
export function CoursePicker({ staffId, value, onChange }: { staffId: string | null; value: string[]; onChange: (v: string[]) => void }) {
  const quals = useQualifications();
  const saved = useStaffCourses(staffId);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!loaded && saved.data) { onChange(saved.data); setLoaded(true); }
  }, [saved.data, loaded, onChange]);

  const list = (quals.data ?? []).filter((q) => q.is_active || value.includes(q.id));
  return (
    <Card>
      <CardHeader title="Which course do they teach?" description="Tick one or more. They will see only the learners of these courses, and those learners will see them." />
      <div className="p-5">
        {saved.error && <div className="mb-3"><Alert tone="gold">{(saved.error as Error).message}</Alert></div>}
        {quals.isLoading ? <Spinner /> : !list.length ? <p className="text-sm text-slate-500">No courses yet. Add them under System Settings → Courses.</p> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {list.map((q) => {
              const on = value.includes(q.id);
              return (
                <button key={q.id} type="button" onClick={() => onChange(on ? value.filter((x) => x !== q.id) : [...value, q.id])}
                  className={cn("flex items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm font-medium transition",
                    on ? "border-brand-700 bg-brand-50 text-brand-900" : "border-slate-200 text-slate-700 hover:border-brand-300")}>
                  <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2", on ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300")}>
                    {on && <Check className="h-4 w-4" />}
                  </span>
                  <GraduationCap className="h-5 w-5 shrink-0 text-brand-600" />
                  {q.title}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
