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

export interface Student {
  id: string;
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
