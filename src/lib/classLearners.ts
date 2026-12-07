import { supabase } from "@/lib/supabase";

/**
 * Learners in a class: those whose main course is in the class, plus those
 * doing it as their second course (student_courses).
 */
export async function fetchClassLearners<T = Record<string, unknown>>(
  groupId: string, statuses: string[] | null = ["active", "pending"], columns = "*",
): Promise<T[]> {
  let main = supabase.from("students").select(columns).eq("group_id", groupId);
  if (statuses) main = main.in("status", statuses);
  const [a, extra] = await Promise.all([
    main.order("surname"),
    supabase.from("student_courses").select("student_id").eq("group_id", groupId).eq("status", "active"),
  ]);
  if (a.error) throw a.error;
  const rows = (a.data ?? []) as unknown as (T & { id: string })[];
  const have = new Set(rows.map((r) => r.id));
  const ids = ((extra.error ? [] : extra.data) as { student_id: string }[]).map((r) => r.student_id).filter((id) => !have.has(id));
  if (ids.length) {
    let more = supabase.from("students").select(columns).in("id", ids);
    if (statuses) more = more.in("status", statuses);
    const b = await more;
    if (b.error) throw b.error;
    rows.push(...((b.data ?? []) as unknown as (T & { id: string })[]));
    rows.sort((x, y) => String((x as { surname?: string }).surname ?? "").localeCompare(String((y as { surname?: string }).surname ?? "")));
  }
  return rows;
}
