import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/**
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
      if (error) return { ids: new Set<string>(), rows: [] as AcademyFundedRow[], missing: /academy_funded/.test(error.message) };
      const rows = (data ?? []) as unknown as AcademyFundedRow[];
      return { ids: new Set(rows.map((r) => r.id)), rows, missing: false };
    },
  });
}
export interface AcademyFundedRow {
  id: string; first_names: string; surname: string; student_number: string; status: string;
  academy_funded_note: string | null; academy_funded_since: string | null;
}
