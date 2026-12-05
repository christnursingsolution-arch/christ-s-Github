import { clsx, type ClassValue } from "clsx";
import type { AppRole, DocumentStatus, LearningMode, StudentStatus } from "./types";

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Super Administrator",
  admin: "Administrator",
  facilitator: "Facilitator",
  student: "Student",
};

export const STATUS_LABELS: Record<StudentStatus, string> = {
  pending: "Pending",
  active: "Active",
  completed: "Completed",
  withdrawn: "Withdrawn",
};

export const MODE_LABELS: Record<LearningMode, string> = {
  online: "Online",
  face_to_face: "Face-to-face",
  blended: "Blended",
};

export const DOC_STATUS_LABELS: Record<DocumentStatus, string> = {
  outstanding: "Outstanding",
  received: "Received",
  in_progress: "In progress",
  rejected: "Rejected",
};

export const SA_PROVINCES = [
  "Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo",
  "Mpumalanga", "North West", "Northern Cape", "Western Cape",
];

export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" });
}

export const fullName = (s: { first_names: string; surname: string }) => `${s.first_names} ${s.surname}`;

/** Turn Supabase/Postgres errors into plain-language messages. */
export function friendlyError(error: unknown): string {
  const msg = (error as { message?: string })?.message ?? String(error);
  if (msg.includes("students_id_number_key")) return "A learner with this ID/passport number already exists.";
  if (msg.includes("row-level security")) return "You don't have permission to do that.";
  if (msg.includes("Invalid login credentials")) return "Incorrect email or password.";
  return msg;
}
