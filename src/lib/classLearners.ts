import { supabase } from "@/lib/supabase";

/** Alphabetical order used for every class list and register: surname, then first names. */
export function compareLearners(a: { surname?: string | null; first_names?: string | null }, b: { surname?: string | null; first_names?: string | null }) {
  const opts = { sensitivity: "base" } as const;
  return String(a.surname ?? "").trim().localeCompare(String(b.surname ?? "").trim(), "en", opts)
    || String(a.first_names ?? "").trim().localeCompare(String(b.first_names ?? "").trim(), "en", opts);
}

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
  }
  return rows.sort((x, y) => compareLearners(x as never, y as never));
}
