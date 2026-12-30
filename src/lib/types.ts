export type AppRole = "super_admin" | "admin" | "facilitator" | "staff" | "student";
export type StudentStatus = "pending" | "active" | "completed" | "withdrawn";
export type LearningMode = "online" | "face_to_face" | "blended";
export type DocumentStatus = "outstanding" | "received" | "in_progress" | "rejected";

export interface Profile {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  access_status?: "pending" | "approved" | "rejected";
  requested_as?: "staff" | "learner" | null;
  requested_portal?: "students" | "admin" | "facilitator" | "management" | null;
  access_note?: string | null;
  access_decided_at?: string | null;
}

export interface Qualification {
  id: string;
  saqa_id: string | null;
  qcto_code: string | null;
  title: string;
  nqf_level: number | null;
  credits: number | null;
  notional_hours: number | null;
  knowledge_hours: number | null;
  practical_hours: number | null;
  work_experience_hours: number | null;
  registration_fee: number;
  course_fee: number;
  monthly_fee: number;
  monthly_payments: number | null;
  /** Migration 033: e.g. "Grade 12 (Matric pass)", typed by the office. */
  entry_requirement?: string | null;
  /** Migration 034: QCTO occupational qualification or CPD-accredited skills programme (no codes or modules). */
  course_type?: "qcto" | "cpd";
  cpd_accredited_by?: string | null;
  cpd_points?: number | null;
  duration_text?: string | null;
  is_active: boolean;
}

export interface LearnerGroup {
  id: string;
  name: string;
  qualification_id: string | null;
  facilitator_id: string | null;
  learning_mode: LearningMode;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  orientation_date: string | null;
  orientation_time: string | null;
  class_start_time: string | null;
  class_end_time: string | null;
  class_days: string | null;
  venue_address: string | null;
  dates_on_hold?: boolean;
  /** Fees for this class / intake (update 093). Empty = the course's fees. */
  registration_fee?: number | null;
  course_fee?: number | null;
  monthly_fee?: number | null;
  monthly_payments?: number | null;
  /** Online classes: work done on the previous system (update 117). */
  prev_tasks_done?: number | null;
  prev_tasks_total?: number | null;
  prev_average?: number | null;
  /** Overall standing of an online class (update 120). */
  prev_standing?: "excellent" | "good" | "satisfactory" | null;
}

export interface Student extends LearnerDemographics {
  id: string;
  /** Online learners: overall progress %, set by the office (update 121). */
  online_progress?: number | null;
  /** Update 055: no automatic messages while true */
  messages_paused?: boolean;
  messages_paused_at?: string | null;
  application_id: string | null;
  student_number: string;
  user_id: string | null;
  first_names: string;
  surname: string;
  id_number: string | null;
  date_of_birth: string | null;
  gender: string | null;
  email: string | null;
  phone: string | null;
  alternative_phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_phone: string | null;
  photo_path: string | null;
  /** POPIA photo consent (migration 067). */
  photo_consent_at?: string | null;
  photo_marketing_consent?: boolean;
  photo_consent_withdrawn_at?: string | null;
  qualification_id: string | null;
  group_id: string | null;
  deregistered_at?: string | null;
  deregistration_reason?: string | null;
  facilitator_id: string | null;
  learning_mode: LearningMode;
  registration_date: string;
  status: StudentStatus;
  notes: string | null;
  /** Student card (migration 032): secret number in the QR code; changes when a card is reissued. */
  card_token?: string;
  letter_token?: string;
  card_issued_at?: string;
  card_valid_until?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentType {
  id: string;
  name: string;
  description: string | null;
  is_required: boolean;
  sort_order: number;
}

export interface StudentDocument {
  id: string;
  student_id: string;
  document_type_id: string;
  status: DocumentStatus;
  file_path: string | null;
  notes: string | null;
  received_at: string | null;
  document_types?: Pick<DocumentType, "name" | "sort_order"> | null;
}

export type ApplicationStatus = "submitted" | "under_review" | "provisionally_accepted" | "approved" | "rejected" | "enrolled" | "withdrawn";

/** Learner details used for QCTO learner records. */
export interface LearnerDemographics {
  nationality: string | null;
  home_language: string | null;
  population_group: string | null;
  disability: string | null;
  employment_status: string | null;
}

export interface Application extends LearnerDemographics {
  id: string;
  reference_number: string;
  first_names: string;
  surname: string;
  id_number: string;
  date_of_birth: string | null;
  gender: string | null;
  email: string | null;
  phone: string;
  alternative_phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_phone: string | null;
  qualification_id: string | null;
  learning_mode: LearningMode;
  highest_grade: string | null;
  school_name: string | null;
  how_heard: string | null;
  motivation: string | null;
  status: ApplicationStatus;
  registration_fee_due: number;
  group_id: string | null;
  decision_reason: string | null;
  /** Provisionally accepted: why, what is still needed (one per line) and by when. */
  provisional_reason?: string | null;
  provisional_requirements?: string | null;
  provisional_due?: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
  reviewed_by?: string | null;
  /** Who first answered it (so two people do not answer the same application). */
  first_answered_by?: string | null;
  first_answered_at?: string | null;
  student_id: string | null;
  created_at: string;
}

export type PaymentMethod = "eft" | "cash" | "card" | "payfast" | "other" | "academy";
export type PaymentCategory = "registration_fee" | "tuition" | "graduation" | "uniform" | "other";

export interface Payment {
  id: string;
  application_id: string | null;
  student_id: string | null;
  category: PaymentCategory;
  amount: number;
  payment_date: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  pop_path?: string | null;
  /** Marked "late payment": the late penalty is charged for this month (YYYY-MM-01). */
  late_for_month?: string | null;
  /** The month (first day) this tuition payment pays for. */
  for_month?: string | null;
  student_course_id?: string | null; // update 146: payment for the learner's second course
  created_at: string;
}

/** A payment sent by an administrator, waiting for management approval. */
export interface PaymentRequest {
  id: string;
  application_id: string | null;
  student_id: string | null;
  payer_label: string | null;
  category: PaymentCategory;
  amount: number;
  payment_date: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  pop_path: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approved_with: "management" | "key" | null;
  payment_id: string | null;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

/** An extra (second) course, or an earlier course kept as history. */
export interface StudentCourse {
  id: string;
  student_id: string;
  qualification_id: string | null;
  group_id: string | null;
  learning_mode: LearningMode | null;
  status: "active" | "completed" | "deregistered";
  application_id: string | null;
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  academy_funded?: boolean;   // update 145: the academy funds this course
  funding_note?: string | null;
}

/** Deregister / delete a learner: needs management approval. */
export interface StudentRequest {
  id: string;
  student_id: string | null;
  student_label: string;
  course_id: string | null;
  course_label: string | null;
  action: "deregister" | "delete" | "leave";
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approved_with: "management" | "key" | null;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

export type ActionKind = "application_status" | "application_enrol" | "uniform_cancel" | "invoice_cancel";

/** Something an administrator asked Management to approve (besides payments and deregistrations). */
export interface ActionRequest {
  id: string;
  kind: ActionKind;
  target_id: string;
  label: string;
  details: string | null;
  payload: Record<string, unknown>;
  link: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approved_with: "management" | "key" | null;
  result: Record<string, string> | null;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

/** A notice in the bell at the top of the screen. */
export interface AppNotification {
  id: string;
  user_id: string;
  category: "approval" | "decision" | "registration" | "application" | "general" | string;
  title: string;
  body: string | null;
  link: string | null;
  ref_id: string | null;
  created_at: string;
  read_at: string | null;
  handled_at?: string | null;      // update 151: someone attended to it (it goes away for everyone)
  handled_by?: string | null;
  handled_by_name?: string | null;
}

export interface InstitutionSettings {
  hold_portal_details?: boolean;
  email_copy_to?: string | null;
  reply_inbox?: string | null;
  /** Update 081: stationery & documents list, one item per line (* = bold). */
  stationery_list?: string | null;
  mailboxes?: string | null;
  institution_name: string;
  contact_phone: string | null;
  contact_email: string | null;
  bank_name: string | null;
  account_name: string | null;
  account_number: string | null;
  branch_code: string | null;
  account_type: string | null;
  physical_address: string | null;
  uniform_info: string | null;
  onboarding_lead_business_days: number;
  payfast_enabled?: boolean;
  accreditation_number: string | null;
  payment_instructions: string | null;
  require_fee_before_enrolment: boolean;
  minimum_attendance_percent: number;
  payment_window_start_day: number;
  payment_due_day: number;
  late_penalty_percent: number;
  late_fee_free_percent?: number;
  payment_reminders_enabled: boolean;
  accreditation_body: string;
  company_registration_number?: string | null;
  uif_reference_number?: string | null;
  paye_reference_number?: string | null;
  letter_contact_name?: string | null;
  letter_signatory?: string | null;
  letter_website?: string | null;
  letter_signature_path?: string | null;
  accreditation_type: string | null;
  accreditation_start_date: string | null;
  accreditation_expiry_date: string | null;
  accreditation_letter_path: string | null;
  compliance_warning_days: number;
  compliance_alerts_enabled: boolean;
  /** Migration 032: refuse gate entry when fees are overdue. */
  gate_block_overdue?: boolean;
  /** Migration 035: birthday wishes. */
  birthday_wishes_enabled?: boolean;
  birthday_wishes_staff?: boolean;
  birthday_sms_enabled?: boolean;
  birthday_message?: string | null;
  default_pass_mark_percent: number;
}

export type ModuleType = "knowledge" | "practical" | "work_experience";
export type AttendanceStatus = "present" | "late" | "absent" | "excused";

export interface CurriculumModule {
  id: string;
  qualification_id: string;
  module_type: ModuleType;
  code: string | null;
  title: string;
  nqf_level: number | null;
  credits: number | null;
  notional_hours: number | null;
  sort_order: number;
  is_active: boolean;
}

export interface ModuleTopic {
  id: string;
  module_id: string;
  code: string | null;
  title: string;
  sort_order: number;
}

export interface GroupModule {
  id: string;
  group_id: string;
  module_id: string;
  facilitator_id: string | null;
}

export interface ClassSession {
  id: string;
  group_id: string;
  module_id: string | null;
  /** Update 119: knowledge / practical / both; the practical module when both. */
  session_type?: "knowledge" | "practical" | "both" | null;
  second_module_id?: string | null;
  facilitator_id: string | null;
  session_date: string;
  start_time: string;
  end_time: string;
  venue: string | null;
  content_covered: string | null;
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  session_id: string;
  student_id: string;
  status: AttendanceStatus;
  arrival_time: string | null;
  departure_time: string | null;
  hours: number;
  notes: string | null;
}

export interface LearnerHours {
  student_id: string;
  knowledge_hours: number;
  practical_hours: number;
  work_experience_hours: number;
  unassigned_hours: number;
  total_hours: number;
  sessions_recorded: number;
  sessions_attended: number;
  sessions_absent: number;
}

export type FeePlanType = "full" | "monthly";

export interface StudentFeePlan {
  id: string;
  student_id: string;
  plan: FeePlanType;
  total_amount: number;
  monthly_amount: number;
  months: number | null;
  first_month: string;
  notes: string | null;
  qualification_id?: string | null; // update 150: the course this plan is for (empty = main course)
}

export type InstalmentStatus = "paid" | "overdue" | "open" | "upcoming";

export interface FeeScheduleRow {
  instalment: number;
  window_opens: string;
  due_date: string;
  amount: number;
  penalty: number;
  total_due: number;
  paid: number;
  balance: number;
  status: InstalmentStatus;
  /** Date of the (last) payment for this month – update 091. */
  paid_on?: string | null;
  late?: boolean;
}

export interface FeeAccount {
  student_id: string;
  plan: FeePlanType;
  total_charged: number;
  total_paid: number;
  overdue_balance: number;
  penalties: number;
  outstanding: number;
  months_overdue: number;
  next_due_date: string | null;
  next_due_amount: number | null;
}

export interface InvoiceLine {
  description: string;
  amount: number;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  student_id: string | null;
  /** 'invoice' (INV…) or 'quotation' (QUO…). Missing before update 099. */
  doc_type?: "invoice" | "quotation";
  bursary_id?: string | null;
  student_snapshot: {
    student_number: string; first_names: string; surname: string; id_number: string;
    phone: string | null; email: string | null; address: string | null; course: string | null; plan: FeePlanType | null;
    /** From update 099: who is billed – the learner, a bursary sponsor or another person/company. */
    kind?: "student" | "sponsor" | "customer";
    bill_name?: string | null; company?: string | null;
    /** From update 100: course duration, class dates, quotation valid-until date. */
    duration?: string | null; start_date?: string | null; end_date?: string | null; valid_until?: string | null; contact?: string | null; vat_number?: string | null; sponsor_reference?: string | null;
  };
  issue_date: string;
  pay_by_date: string | null;
  lines: InvoiceLine[];
  total_charges: number;
  total_paid: number;
  amount_due: number;
  notes: string | null;
  print_count: number;
  last_printed_at: string | null;
  cancelled: boolean;
  cancelled_reason: string | null;
  created_by: string | null;
  created_at: string;
}

export interface OnboardingDocument {
  id: string;
  title: string;
  description: string | null;
  file_path: string | null;
  requires_signature: boolean;
  /** Read only on the status page; signed at the academy on the signature pad (update 108). */
  sign_at_institution?: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface QualificationAccreditation {
  id: string;
  qualification_id: string;
  accreditation_number: string | null;
  start_date: string | null;
  expiry_date: string | null;
  learner_capacity: number | null;
  delivery_sites: string | null;
  letter_path: string | null;
  notes: string | null;
}

export interface ComplianceDocument {
  id: string;
  category: string;
  title: string;
  description: string | null;
  is_required: boolean;
  has_expiry: boolean;
  issue_date: string | null;
  expiry_date: string | null;
  file_path: string | null;
  file_name: string | null;
  notes: string | null;
  sort_order: number;
  is_custom: boolean;
  uploaded_at: string | null;
}

export type AssessmentType = "formative" | "summative" | "practical" | "workplace";
export type AssessmentMarkStatus = "marked" | "absent" | "exempt";
export type AssessmentOutcome = "competent" | "not_yet_competent";

export interface Assessment {
  id: string;
  group_id: string;
  module_id: string | null;
  title: string;
  assessment_type: AssessmentType;
  /** Kind of test (update 169): class_test, quiz, assignment … */
  category?: string | null;
  assessment_date: string;
  total_marks: number;
  pass_mark_percent: number;
  instructions: string | null;
  attempt: number;
  parent_id: string | null;
  facilitator_id: string | null;
  published: boolean;
  published_at: string | null;
  moderated: boolean;
  moderated_by: string | null;
  moderated_at: string | null;
  moderation_notes: string | null;
  created_at: string;
}

export interface AssessmentResult {
  id: string;
  assessment_id: string;
  student_id: string;
  status: AssessmentMarkStatus;
  marks: number | null;
  percent: number | null;
  outcome: AssessmentOutcome | null;
  feedback: string | null;
  updated_at: string;
}

export type EmploymentType = "full_time" | "part_time" | "contract" | "sessional" | "volunteer";

export interface StaffMember {
  id: string;
  user_id: string | null;
  first_names: string;
  surname: string;
  id_number: string | null;
  /** Migration 035 – optional; otherwise taken from a South African ID number. */
  date_of_birth?: string | null;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  staff_roles: string[];
  employment_type: EmploymentType;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  highest_qualification: string | null;
  professional_body: string | null;
  professional_reg_number: string | null;
  professional_reg_expiry: string | null;
  assessor_reg_number: string | null;
  assessor_reg_expiry: string | null;
  moderator_reg_number: string | null;
  moderator_reg_expiry: string | null;
  emergency_contact: string | null;
  notes: string | null;
}

export interface StaffDocument {
  id: string;
  staff_id: string;
  category: string;
  title: string;
  file_path: string | null;
  file_name: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  notes: string | null;
  uploaded_at: string;
}

export type StaffDayStatus = "worked" | "absent" | "leave" | "sick";

export interface StaffTimesheet {
  id: string;
  staff_id: string;
  work_date: string;
  status: StaffDayStatus;
  start_time: string | null;
  end_time: string | null;
  break_minutes: number;
  hours: number;
  work_done: string | null;
}

export interface StaffPay {
  staff_id: string;
  pay_type: "hourly" | "monthly";
  hourly_rate: number | null;
  monthly_salary: number | null;
  tax_number: string | null;
  bank_name: string | null;
  account_holder: string | null;
  account_number: string | null;
  branch_code: string | null;
  deduct_uif: boolean;
}

export interface PayslipLine { kind: "earning" | "deduction"; description: string; amount: number }

export interface Payslip {
  id: string;
  payslip_number: string;
  staff_id: string | null;
  staff_snapshot: Record<string, string | null>;
  period_start: string;
  period_end: string;
  pay_type: "hourly" | "monthly";
  hours: number;
  rate: number;
  lines: PayslipLine[];
  gross_pay: number;
  total_deductions: number;
  net_pay: number;
  payment_date: string | null;
  paid: boolean;
  emailed_at: string | null;
  emailed_to: string | null;
  notes: string | null;
  created_at: string;
}

export interface TimetableSlot {
  id: string;
  group_id: string;
  module_id: string | null;
  facilitator_id: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  venue: string | null;
  valid_from: string | null;
  valid_to: string | null;
  notes: string | null;
}

export type TimetableEventKind = "event" | "assessment" | "practical" | "no_class";

export interface TimetableEvent {
  id: string;
  group_id: string | null;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  title: string;
  kind: TimetableEventKind;
  venue: string | null;
  facilitator_id: string | null;
  notes: string | null;
}

export type PlacementType = "work_experience" | "practical";
export type PlacementStatus = "planned" | "active" | "completed" | "cancelled";
export type LogbookStatus = "pending" | "approved" | "rejected";

export interface Workplace {
  id: string;
  name: string;
  kind: string;
  contact_person: string | null;
  contact_position: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  address: string | null;
  town: string | null;
  approval_number: string | null;
  agreement_start: string | null;
  agreement_expiry: string | null;
  agreement_path: string | null;
  max_learners: number | null;
  is_active: boolean;
  notes: string | null;
}

export interface Placement {
  id: string;
  student_id: string;
  workplace_id: string;
  module_id: string | null;
  placement_type: PlacementType;
  supervisor_name: string | null;
  supervisor_position: string | null;
  supervisor_phone: string | null;
  supervisor_email: string | null;
  facilitator_id: string | null;
  start_date: string;
  end_date: string | null;
  required_hours: number | null;
  status: PlacementStatus;
  notes: string | null;
  created_at: string;
}

export interface PlacementProgress {
  placement_id: string;
  approved_hours: number;
  pending_hours: number;
  pending_entries: number;
  entries: number;
  last_entry: string | null;
}

export interface LogbookEntry {
  id: string;
  placement_id: string;
  student_id: string;
  entry_date: string;
  hours: number;
  activities: string;
  evidence_path: string | null;
  evidence_name: string | null;
  status: LogbookStatus;
  review_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface PayfastPayment {
  id: string;
  kind: "registration_fee" | "tuition";
  application_id: string | null;
  student_id: string | null;
  amount: number;
  item_name: string;
  status: "pending" | "complete" | "failed" | "cancelled";
  pf_payment_id: string | null;
  amount_paid: number | null;
  fee: number | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface StaffMessage {
  id: string;
  staff_id: string;
  sender_id: string | null;
  from_management: boolean;
  body: string;
  attachment_path: string | null;
  attachment_name: string | null;
  read_at: string | null;
  created_at: string;
}

export type StaffSubmissionStatus = "submitted" | "reviewed" | "needs_changes";

export interface StaffSubmission {
  id: string;
  staff_id: string;
  title: string;
  category: string;
  description: string | null;
  group_id: string | null;
  module_id: string | null;
  file_path: string | null;
  file_name: string | null;
  status: StaffSubmissionStatus;
  review_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface WebsiteSettings {
  id: boolean;
  published: boolean;
  hero_title: string;
  hero_subtitle: string | null;
  hero_image_path: string | null;
  about_title: string | null;
  about_text: string | null;
  why_us: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  office_hours: string | null;
  map_url: string | null;
  facebook_url: string | null;
  instagram_url: string | null;
  tiktok_url: string | null;
  show_fees: boolean;
  applications_open: boolean;
  applications_note: string | null;
  site_name: string;
  tagline: string | null;
  company_reg: string | null;
  email2: string | null;
  highlights: string | null;
  programmes_note: string | null;
  apply_steps: string | null;
  documents_note: string | null;
  fees_boxes: string | null;
  payment_terms: string | null;
  prospectus_path: string | null;
  guide_path: string | null;
  gallery_title: string | null;
  layout: WebsiteLayout;
  hero_slides: string[] | null;
  hero_slide_seconds: number | null;
  updated_at: string;
}

export type WebsiteLayout = "classic" | "photo" | "light" | "modern";

export interface WebsitePhoto {
  id: string;
  image_path: string;
  caption: string | null;
  sort_order: number;
  published: boolean;
  created_at: string;
}

export type WebsiteCourseCategory = "qualification" | "skills" | "short";

export interface WebsiteFaq {
  id: string;
  question: string;
  answer: string;
  sort_order: number;
  published: boolean;
}

export interface WebsiteTestimonial {
  id: string;
  quote: string;
  name: string;
  detail: string | null;
  sort_order: number;
  published: boolean;
}

export interface WebsiteCourse {
  id: string;
  title: string;
  summary: string | null;
  description: string | null;
  duration: string | null;
  requirements: string | null;
  fee_text: string | null;
  start_text: string | null;
  image_path: string | null;
  qualification_id: string | null;
  published: boolean;
  sort_order: number;
  created_at: string;
  category: WebsiteCourseCategory;
  course_type: string | null;
  nqf_level: number | null;
  credits: number | null;
  entry_text: string | null;
  registration_fee_text: string | null;
  monthly_fee_text: string | null;
  saqa_id: string | null;
  curriculum_code: string | null;
  accreditation_no: string | null;
  delivery: string | null;
  learn_points: string | null;
  modules: string | null;
  notice: string | null;
  careers: string | null;
}

export type WebsitePostKind = "advert" | "news" | "event";

export interface WebsitePost {
  id: string;
  kind: WebsitePostKind;
  title: string;
  summary: string | null;
  body: string | null;
  image_path: string | null;
  button_label: string | null;
  button_url: string | null;
  event_date: string | null;
  pinned: boolean;
  published: boolean;
  show_from: string | null;
  show_until: string | null;
  created_at: string;
}

export type WebsiteEnquiryStatus = "new" | "contacted" | "closed";

export interface WebsiteEnquiry {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  course: string | null;
  message: string | null;
  status: WebsiteEnquiryStatus;
  notes: string | null;
  created_at: string;
  handled_by?: string | null;
  handled_at?: string | null;
}

export type UniformStatus = "awaiting_payment" | "ordered" | "ready" | "collected" | "cancelled";

export interface UniformItem {
  id: string;
  name: string;
  description: string | null;
  sizes: string[];
  price: number;
  active: boolean;
  sort_order: number;
  colours: string[];
  images: string[];
  order_note: string | null;
  audience: "all" | "only" | "except";
  qualification_ids: string[];
  size_prices: Record<string, number>;
  personalised: boolean;
  /** Update 082: who wears it. */
  gender?: "all" | "female" | "male";
  /** Update 085: which colour is for whom, e.g. { Pink: "female", Green: "male" }. */
  colour_genders?: Record<string, "all" | "female" | "male">;
  created_at: string;
  updated_at: string;
}

export interface UniformOrder {
  id: string;
  student_id: string;
  item_id: string | null;
  item_name: string;
  colour: string | null;
  name_on_uniform: string | null;
  payment_request_id: string | null;
  track_token: string;
  size: string | null;
  quantity: number;
  unit_price: number;
  total: number;
  status: UniformStatus;
  notes: string | null;
  ordered_by: string | null;
  created_at: string;
  ready_at: string | null;
  collected_at: string | null;
  collected_by: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  /** Paid and received before the system (update 092). */
  received_before?: boolean;
  received_on?: string | null;
  /** Who collected it: the learner or another person (update 105). */
  collected_by_name?: string | null;
}

export interface UniformAccount {
  charged: number;
  paid: number;
  outstanding: number;
}
