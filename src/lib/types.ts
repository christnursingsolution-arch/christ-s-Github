export type AppRole = "super_admin" | "admin" | "facilitator" | "student";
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
}

export interface Student extends LearnerDemographics {
  id: string;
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
  qualification_id: string | null;
  group_id: string | null;
  facilitator_id: string | null;
  learning_mode: LearningMode;
  registration_date: string;
  status: StudentStatus;
  notes: string | null;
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

export type ApplicationStatus = "submitted" | "under_review" | "approved" | "rejected" | "enrolled" | "withdrawn";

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
  review_notes: string | null;
  reviewed_at: string | null;
  student_id: string | null;
  created_at: string;
}
