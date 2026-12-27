import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/**
 * ids: learners FULLY on an academy bursary (nothing owed). partIds: the academy pays course 1, the learner pays course 2.
 * Learners on an ACADEMY BURSARY (update 144): the academy pays their studies, so their school fees
 * are not money we expect or receive. Empty until update 144 has been run.
 */
export function useAcademyFunded() {
  return useQuery({
    queryKey: ["academy-funded"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("students")
        .select("id, first_names, surname, student_number, status, academy_funded_note, academy_funded_since")
        .eq("academy_funded" as never, true as never).order("first_names");
      if (error) return { ids: new Set<string>(), partIds: new Set<string>(), rows: [] as AcademyFundedRow[], missing: /academy_funded/.test(error.message) };
      const rows = (data ?? []) as unknown as AcademyFundedRow[];
      // The academy pays course 1, but the learner's payment plan is for their course 2 (update 150):
      // that learner still owes, and gets reminders, for course 2 – so they are not "fully funded".
      const partIds = new Set<string>();
      if (rows.length) {
        const [st, fp] = await Promise.all([
          supabase.from("students").select("id, qualification_id").in("id", rows.map((r) => r.id)),
          supabase.from("student_fee_plans").select("student_id, qualification_id").in("student_id", rows.map((r) => r.id)),
        ]);
        if (!st.error && !fp.error) {
          const main = new Map(((st.data ?? []) as { id: string; qualification_id: string | null }[]).map((x) => [x.id, x.qualification_id]));
          ((fp.data ?? []) as { student_id: string; qualification_id: string | null }[])
            .forEach((p) => { if (p.qualification_id && p.qualification_id !== main.get(p.student_id)) partIds.add(p.student_id); });
        }
      }
      return { ids: new Set(rows.filter((r) => !partIds.has(r.id)).map((r) => r.id)), partIds, rows, missing: false };
    },
  });
}
export interface AcademyFundedRow {
  id: string; first_names: string; surname: string; student_number: string; status: string;
  academy_funded_note: string | null; academy_funded_since: string | null;
}
