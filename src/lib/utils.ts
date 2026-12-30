import { clsx, type ClassValue } from "clsx";
import type { AppRole, DocumentStatus, LearningMode, StudentStatus } from "./types";

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Management",
  admin: "Administrator",
  facilitator: "Facilitator",
  staff: "Staff member (staff portal)",
  student: "Student",
};

export const STATUS_LABELS: Record<StudentStatus, string> = {
  pending: "Pending",
  active: "Active",
  completed: "Completed",
  withdrawn: "No longer a student",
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

/** "08 Dec 2026" for a date; "08 Dec 2026, 14:05" when the value also has a time (when something happened). */
export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const date = d.toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" });
  return /[T ]\d{2}:\d{2}/.test(value) ? `${date}, ${formatTime(value)}` : date;
}

/** "14:05" */
export const formatTime = (value: string) =>
  new Date(value).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false });

/** Always date and time: "08 Dec 2026, 14:05". */
export const formatDateTime = (value: string | null | undefined) =>
  !value ? "—" : `${new Date(value).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" })}, ${formatTime(value)}`;

export const fullName = (s: { first_names: string; surname: string }) => `${s.first_names} ${s.surname}`;

/** The payment reference every learner uses: their name and surname (e.g. "Thandi Mokoena"). */
export const payReference = (s: { first_names?: string | null; surname?: string | null }) =>
  [String(s.first_names ?? "").trim().split(/\s+/)[0], String(s.surname ?? "").trim()].filter(Boolean).join(" ");

/** Shown to learners wherever fees come up. */
export const FEES_ADMIN_ONLY = "Fees and payments are handled only at the admin desk or here on your portal. Please do not ask your facilitator about fees or payments.";

/** Turn Supabase/Postgres errors into plain-language messages. */
export function friendlyError(error: unknown): string {
  const msg = (error as { message?: string })?.message ?? String(error);
  if (msg.includes("students_id_number_key")) return "A learner with this ID/passport number already exists.";
  if (msg.includes("row-level security")) return "You don't have permission to do that.";
  if (/Cannot coerce the result to a single JSON object|JSON object requested, multiple \(or no\) rows returned/i.test(msg))
    return "This record could not be found. It may have been deleted, or the link is old. Go back and open it again from the list.";
  if (msg.includes("Invalid login credentials")) return "Incorrect email or password.";
  return msg;
}

export const APP_STATUS_LABELS: Record<import("./types").ApplicationStatus, string> = {
  submitted: "New",
  under_review: "Under review",
  provisionally_accepted: "Provisionally accepted",
  approved: "Approved",
  rejected: "Not successful",
  enrolled: "Enrolled",
  withdrawn: "Withdrawn",
};

// Option lists for learner details (aligned with common QCTO / NLRD learner-record categories).
export const HOME_LANGUAGES = [
  "English", "Afrikaans", "isiNdebele", "isiXhosa", "isiZulu", "Sepedi", "Sesotho", "Setswana",
  "siSwati", "Tshivenda", "Xitsonga", "South African Sign Language", "Other",
];
export const POPULATION_GROUPS = ["African", "Coloured", "Indian / Asian", "White", "Other", "Prefer not to say"];
export const DISABILITY_OPTIONS = [
  "None", "Sight (blind / severely visually impaired)", "Hearing (deaf / profoundly hard of hearing)",
  "Communication (speech impairment)", "Physical (e.g. needs wheelchair)", "Intellectual", "Emotional / behavioural",
  "Multiple", "Other", "Prefer not to say",
];
export const EMPLOYMENT_OPTIONS = ["Unemployed", "Employed", "Self-employed", "Student / learner", "Other"];
export const HIGHEST_GRADE_OPTIONS = [
  "Grade 9 or lower", "Grade 10", "Grade 11", "Grade 12 (Matric)", "N-level / TVET certificate",
  "Higher certificate", "Diploma", "Degree", "Other",
];
export const HOW_HEARD_OPTIONS = ["Facebook", "WhatsApp", "Friend or family", "Website", "Poster / flyer", "Radio", "Other"];

/** Derive date of birth and gender from a 13-digit South African ID number. */
export function fromSaId(id: string): { dob?: string; gender?: string; nationality?: string } {
  if (!/^\d{13}$/.test(id)) return {};
  const yy = Number(id.slice(0, 2)), mm = id.slice(2, 4), dd = id.slice(4, 6);
  const century = yy > Number(String(new Date().getFullYear()).slice(2)) ? 1900 : 2000;
  const dob = `${century + yy}-${mm}-${dd}`;
  if (Number.isNaN(Date.parse(dob))) return {};
  return {
    dob,
    gender: Number(id.slice(6, 10)) >= 5000 ? "Male" : "Female",
    nationality: id[10] === "0" ? "South African" : undefined,
  };
}

export const PAYMENT_METHOD_LABELS: Record<import("./types").PaymentMethod, string> = {
  eft: "EFT / bank deposit", cash: "Cash", card: "Card (in office)", payfast: "PayFast (online)", other: "Other",
  academy: "Paid by the academy (bursary)",
};
export const PAYMENT_CATEGORY_LABELS: Record<import("./types").PaymentCategory, string> = {
  registration_fee: "Registration fee", tuition: "Tuition", graduation: "Graduation", uniform: "Uniform", other: "Other",
};

/** R 1 500.00 */
export function formatRand(value: number | string | null | undefined) {
  const n = Number(value ?? 0);
  return "R " + n.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Public online application form address (the old /apply link also still works). */
export const APPLICATION_FORM_PATH = "/cnsregistrationform";

export const MODULE_TYPE_LABELS: Record<import("./types").ModuleType, { short: string; long: string }> = {
  knowledge: { short: "KM", long: "Knowledge modules" },
  practical: { short: "PM", long: "Practical skills modules" },
  work_experience: { short: "WM", long: "Work experience modules" },
};

/** CPD skills programmes have Theory and Practical parts (stored as knowledge / practical units). */
export const CPD_TYPE_LABELS: Record<import("./types").ModuleType, { short: string; long: string }> = {
  knowledge: { short: "Theory", long: "Theory" },
  practical: { short: "Practical", long: "Practical" },
  work_experience: { short: "Work", long: "Workplace" },
};

/** Courses that are CPD skills programmes (filled in whenever the course list is loaded). */
export const CPD_COURSES = new Set<string>();

/** "KM" / "PM" / "WM" for QCTO modules, "Theory" / "Practical" for CPD programme units. */
export function moduleLabel(m: { module_type: import("./types").ModuleType; qualification_id?: string | null }) {
  return (m.qualification_id && CPD_COURSES.has(m.qualification_id) ? CPD_TYPE_LABELS : MODULE_TYPE_LABELS)[m.module_type];
}

export const ATTENDANCE_LABELS: Record<import("./types").AttendanceStatus, string> = {
  present: "Present", late: "Late", absent: "Absent", excused: "Excused",
};

/** "08:00:00" -> "08:00" */
export const shortTime = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

export const formatHours = (h: number | string | null | undefined) =>
  Number(h ?? 0).toLocaleString("en-ZA", { maximumFractionDigits: 2 });

export const ASSESSMENT_TYPE_LABELS: Record<import("./types").AssessmentType, string> = {
  formative: "Formative (class test / assignment)",
  summative: "Summative (final internal)",
  practical: "Practical task",
  workplace: "Workplace / logbook",
};

/** Kind of test (update 169) and the QCTO type it counts as. */
export const TEST_KINDS: Record<string, { label: string; type: import("./types").AssessmentType }> = {
  class_test: { label: "Class test", type: "formative" },
  quiz: { label: "Quiz / short test", type: "formative" },
  assignment: { label: "Assignment", type: "formative" },
  oral: { label: "Oral test", type: "formative" },
  project: { label: "Project", type: "formative" },
  case_study: { label: "Case study", type: "formative" },
  presentation: { label: "Presentation", type: "formative" },
  exam: { label: "Exam / final internal", type: "summative" },
  practical: { label: "Practical task", type: "practical" },
  workplace: { label: "Workplace / logbook", type: "workplace" },
  other: { label: "Other", type: "formative" },
};
/** "Class test" etc., or the QCTO type when no kind was chosen. */
export const assessmentKind = (a: { category?: string | null; assessment_type: import("./types").AssessmentType }) =>
  (a.category && TEST_KINDS[a.category]?.label) || ASSESSMENT_TYPE_LABELS[a.assessment_type]?.split(" (")[0] || "";

export const OUTCOME_LABELS: Record<import("./types").AssessmentOutcome, string> = {
  competent: "Competent",
  not_yet_competent: "Not yet competent",
};

export const ATTEMPT_LABELS = ["", "1st attempt", "Re-assessment (2nd attempt)", "Re-assessment (3rd attempt)"];

/** True when today (in South Africa) is this person's birthday – from the date of birth or a South African ID number. */
export function isBirthdayToday(dob: string | null | undefined, idNumber?: string | null) {
  let md = dob ? dob.slice(5, 10) : null;
  const id = (idNumber ?? "").replace(/\s/g, "");
  if (!md && /^\d{13}$/.test(id)) md = `${id.slice(2, 4)}-${id.slice(4, 6)}`;
  if (!md) return false;
  const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(5, 10);
  const y = new Date().getFullYear();
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return md === today || (!leap && md === "02-29" && today === "02-28");
}
