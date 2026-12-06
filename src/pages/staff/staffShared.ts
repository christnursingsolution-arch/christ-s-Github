import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { EmploymentType, StaffDocument, StaffMember } from "@/lib/types";
import { complianceStatus, type ComplianceStatus } from "@/pages/qcto/Compliance";

export const STAFF_ROLE_LABELS: Record<string, string> = {
  facilitator: "Facilitator",
  assessor: "Assessor",
  moderator: "Moderator",
  administration: "Administration",
  management: "Management",
  support: "Support staff",
};

export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  sessional: "Sessional / per session",
  volunteer: "Volunteer",
};

export const STAFF_DOC_CATEGORIES = [
  "CV", "ID copy", "Qualification certificate", "Professional registration (e.g. SANC)", "Assessor certificate",
  "Moderator certificate", "Employment contract", "Police clearance", "Signed code of conduct", "Other",
];

export function useStaff() {
  return useQuery({
    queryKey: ["staff_members"],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").order("surname").order("first_names");
      if (error) throw error;
      return data as StaffMember[];
    },
  });
}

export function useStaffDocuments(staffId?: string) {
  return useQuery({
    queryKey: ["staff_documents", staffId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("staff_documents").select("*").order("uploaded_at", { ascending: false });
      if (staffId) q = q.eq("staff_id", staffId);
      const { data, error } = await q;
      if (error) throw error;
      return data as StaffDocument[];
    },
  });
}

export interface Registration { key: string; label: string; number: string | null; expiry: string | null; status: ComplianceStatus }

/** Registrations QCTO checks: professional (if captured), assessor and moderator (required for those roles). */
export function registrations(s: StaffMember, warnDays: number): Registration[] {
  const list: Registration[] = [];
  const add = (key: string, label: string, number: string | null, expiry: string | null, required: boolean) => {
    if (!number && !required) return;
    list.push({ key, label, number, expiry, status: complianceStatus({ hasFile: Boolean(number), required, expiry, hasExpiry: Boolean(number) }, warnDays) });
  };
  add("professional", s.professional_body ? `${s.professional_body} registration` : "Professional registration", s.professional_reg_number, s.professional_reg_expiry, false);
  add("assessor", "Assessor registration", s.assessor_reg_number, s.assessor_reg_expiry, s.staff_roles.includes("assessor"));
  add("moderator", "Moderator registration", s.moderator_reg_number, s.moderator_reg_expiry, s.staff_roles.includes("moderator"));
  return list;
}

const RANK: Record<ComplianceStatus, number> = { expired: 0, missing: 1, expiring: 2, valid: 3, optional: 4 };

export function worstStatus(statuses: ComplianceStatus[]): ComplianceStatus | null {
  if (!statuses.length) return null;
  return statuses.reduce((w, s) => (RANK[s] < RANK[w] ? s : w));
}

export function documentStatus(d: StaffDocument, warnDays: number) {
  return complianceStatus({ hasFile: Boolean(d.file_path), required: true, expiry: d.expiry_date, hasExpiry: Boolean(d.expiry_date) }, warnDays);
}
