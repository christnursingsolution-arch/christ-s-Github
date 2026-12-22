import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export type FormKind = "early_departure" | "warning" | "code_of_conduct" | "terms" | "other";

export const FORM_KIND_LABELS: Record<FormKind, string> = {
  early_departure: "Early departure",
  warning: "Warning",
  code_of_conduct: "Code of conduct",
  terms: "Terms and conditions",
  other: "Other form",
};

export const WARNING_LEVELS = ["Verbal warning (recorded)", "First written warning", "Final written warning"];

export interface FormField { label: string; type: "text" | "textarea" | "date" | "time"; required?: boolean }
export interface FormTemplate {
  id: string; kind: FormKind; title: string; body: string; is_active: boolean; sort_order: number;
  /** Update 123: CNS-F01…, the boxes to fill in, and form (learner signs) or letter (printed on the letterhead). */
  code?: string | null; fields?: FormField[] | null; doc_type?: "form" | "letter" | null;
}

/** Template title with its code, e.g. "CNS-F07 Final Written Warning Form". */
export const templateName = (t: Pick<FormTemplate, "code" | "title">) => (t.code ? `${t.code} ${t.title}` : t.title);

/** Fill {learner}, {student_number}, {id_number}, {course}, {class}, {today}, {details} and {supervision} in a form's text. */
export function fillFormText(body: string, v: Record<string, string | null | undefined>) {
  return body.replace(/\{(learner|student_number|id_number|course|class|today|details|supervision)\}/g, (_, k: string) => k === "supervision" ? (v[k] ?? "") : (v[k] ?? "").trim() || (k === "details" || k === "supervision" ? "" : "________________"));
}

export interface SignedFormDetails {
  learner?: { name: string; number: string; course?: string | null; class?: string | null };
  items?: { label: string; value: string }[];
}

export interface SignedForm {
  id: string; student_id: string; template_id: string | null; kind: FormKind; title: string; body: string;
  details: SignedFormDetails; signature: string | null; signed_with: "pad" | "screen"; signed_at: string;
  witnessed_by: string | null; witness_name: string | null; witness_signature?: string | null; created_at: string;
}

/** True when database update 096 has not been run yet. */
export const formsMissing = (e: unknown) => /signed_forms|form_templates/.test((e as Error)?.message ?? "") && /does not exist|schema cache|not find/i.test((e as Error)?.message ?? "");

export function useFormTemplates(all = false) {
  return useQuery({
    queryKey: ["form_templates", all],
    queryFn: async () => {
      let q = supabase.from("form_templates").select("*").order("sort_order").order("title");
      if (!all) q = q.eq("is_active", true);
      const { data, error } = await q;
      if (error) throw error;
      return data as FormTemplate[];
    },
  });
}

/** Signed forms (without the signature picture, to keep lists light). */
export function useSignedForms(studentId?: string) {
  return useQuery({
    queryKey: ["signed_forms", studentId ?? "all"],
    queryFn: async () => {
      let q = supabase.from("signed_forms").select("id, student_id, kind, title, details, signed_with, signed_at, witness_name, students(first_names, surname, student_number)")
        .order("signed_at", { ascending: false }).limit(500);
      if (studentId) q = q.eq("student_id", studentId);
      const { data, error } = await q;
      if (error) throw error;
      return data as unknown as (Omit<SignedForm, "signature" | "body"> & { students: { first_names: string; surname: string; student_number: string } | null })[];
    },
  });
}
