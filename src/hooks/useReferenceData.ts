import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { LearnerGroup, Profile, Qualification } from "@/lib/types";
import { CPD_COURSES } from "@/lib/utils";

export function useQualifications() {
  return useQuery({
    queryKey: ["qualifications"],
    queryFn: async () => {
      const { data, error } = await supabase.from("qualifications").select("*").order("title");
      if (error) throw error;
      CPD_COURSES.clear();
      (data as Qualification[]).forEach((q) => { if (q.course_type === "cpd") CPD_COURSES.add(q.id); });
      return data as Qualification[];
    },
  });
}

export function useGroups() {
  return useQuery({
    queryKey: ["learner_groups"],
    queryFn: async () => {
      const { data, error } = await supabase.from("learner_groups").select("*").order("name");
      if (error) throw error;
      return data as LearnerGroup[];
    },
  });
}

/** Everyone with the Facilitator role. */
export function useFacilitators() {
  return useQuery({
    queryKey: ["facilitators"],
    queryFn: async () => {
      const { data: roles, error } = await supabase.from("user_roles").select("user_id").eq("role", "facilitator");
      if (error) throw error;
      const ids = (roles ?? []).map((r) => r.user_id as string);
      if (!ids.length) return [] as Profile[];
      const { data, error: e2 } = await supabase.from("profiles").select("*").in("id", ids).order("full_name");
      if (e2) throw e2;
      return data as Profile[];
    },
  });
}

export const lookup = <T extends { id: string }>(rows: T[] | undefined) =>
  new Map((rows ?? []).map((r) => [r.id, r] as const));

export function useInstitutionSettings() {
  return useQuery({
    queryKey: ["institution_settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("institution_settings").select("*").maybeSingle();
      if (error) throw error;
      return data as import("@/lib/types").InstitutionSettings | null;
    },
  });
}

export function useModules(qualificationId?: string | null) {
  return useQuery({
    queryKey: ["modules", qualificationId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("modules").select("*").order("module_type").order("sort_order").order("code");
      if (qualificationId) q = q.eq("qualification_id", qualificationId);
      const { data, error } = await q;
      if (error) throw error;
      return data as import("@/lib/types").CurriculumModule[];
    },
  });
}

export function useGroupModules(groupId?: string | null) {
  return useQuery({
    queryKey: ["group_modules", groupId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("group_modules").select("*");
      if (groupId) q = q.eq("group_id", groupId);
      const { data, error } = await q;
      if (error) throw error;
      return data as import("@/lib/types").GroupModule[];
    },
  });
}
