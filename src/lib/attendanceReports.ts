import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useQualifications } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";

/** A class as the attendance reports show it. */
export interface ReportGroup { id: string; name: string; qualification_id: string | null; course: string | null; facilitator_id: string | null; facilitator: string | null; is_active: boolean }

/** True when database update 095 has not been run yet. */
export const isMissingFunction = (e: unknown) => {
  const err = e as { code?: string; message?: string } | null;
  return err?.code === "PGRST202" || /could not find the function/i.test(err?.message ?? "");
};

/** Other staff (not Management, admin or facilitator) only see the day report and class list. */
export function useReportsOnly() {
  const { hasRole } = useAuth();
  return hasRole("staff") && !hasRole("super_admin", "admin", "facilitator");
}

/** Classes this person may see in the day report and class list. */
export function useReportGroups() {
  const { actingUserId, preview } = useAuth();
  // In Management's Facilitator Portal preview, show that facilitator's own classes.
  const previewing = preview?.portal === "facilitator";
  const teaching = useTeachingGroups();
  const quals = useQualifications();
  const facilitators = useFacilitators();
  const rpc = useQuery({
    queryKey: ["attendance_report_groups", actingUserId],
    enabled: !previewing,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("attendance_report_groups");
      if (error) { if (isMissingFunction(error)) return null; throw error; }
      return data as ReportGroup[];
    },
  });
  if (rpc.data && !previewing) return { data: rpc.data, isLoading: false };
  const q = lookup(quals.data), f = lookup(facilitators.data);
  const data = rpc.isLoading && !previewing ? undefined : teaching.data?.map((g): ReportGroup => ({
    id: g.id, name: g.name, qualification_id: g.qualification_id, course: q.get(g.qualification_id ?? "")?.title ?? null,
    facilitator_id: g.facilitator_id, facilitator: f.get(g.facilitator_id ?? "")?.full_name ?? null, is_active: g.is_active,
  }));
  return { data, isLoading: (rpc.isLoading && !previewing) || teaching.isLoading };
}
