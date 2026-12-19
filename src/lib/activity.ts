import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";

/**
 * History of who printed or downloaded what (migration 031).
 * Recording never blocks the person: if it fails, the print or download still happens.
 */
export type ActivityAction =
  | "print" | "download" | "export"
  | "create" | "submit" | "record" | "approve" | "reject" | "cancel" | "register" | "status" | "delete" | "request" | "send";

export const ACTION_LABELS: Record<ActivityAction, string> = {
  print: "Printed / saved as PDF",
  download: "Opened / downloaded",
  export: "Exported",
  create: "Captured / added",
  submit: "Sent for approval / received",
  request: "Requested",
  record: "Done with the code",
  approve: "Approved / accepted",
  reject: "Rejected",
  cancel: "Cancelled / withdrawn",
  register: "Registered / enrolled",
  status: "Updated",
  delete: "Deleted",
  send: "Sent",
};

/** History categories (migration 043). */
export const HISTORY_CATEGORIES: Record<string, string> = {
  uniforms: "Uniforms",
  payments: "Payments & payment approvals",
  admissions: "Applications & admissions",
  registrations: "Learner registrations",
  learner_requests: "Deregistrations & deletions",
  access: "Staff & learner registration approvals",
  classes: "Online classes & absence reasons",
  prints: "Prints & downloads",
  sent: "Emails, SMS & WhatsApp sent",
};

export const ITEM_TYPES: Record<string, string> = {
  invoice: "Invoice",
  quotation: "Quotation",
  course: "Course",
  council_licence: "Council licence",
  lead: "Lead",
  usage_report: "System usage report",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
  signed_form: "Signed form",
  class_list: "Class list",
  attendance_report: "Attendance report",
  money_report: "Monthly money report",
  payslip: "Payslip",
  learner_document: "Learner document",
  application_document: "Applicant document",
  staff_document: "Staff document",
  compliance_document: "QCTO / compliance document",
  practical_document: "Practical training document",
  timetable: "Timetable",
  marksheet: "Mark sheet",
  logbook: "Logbook",
  compliance_report: "QCTO compliance report",
  history: "History report",
  student_card: "Student card",
  enrolment_letter: "Enrolment letter",
  payment: "Payment",
  uniform_order: "Uniform order",
  uniform_item: "Uniform (item / price)",
  application: "Application",
  learner: "Learner",
  learner_course: "Second course",
  online_class: "Online class",
  absence_reason: "Absence reason",
  learner_request: "Learner request",
  portal_access: "Portal registration",
};

export function logActivity(action: ActivityAction, itemType: string, itemId: string | null, label: string, details?: string) {
  void supabase
    .rpc("log_activity", { _action: action, _item_type: itemType, _item_id: itemId, _item_label: label, _details: details ?? null })
    .then(() => undefined, () => undefined);
}

/** "abc/123-id-copy.pdf" -> "123-id-copy.pdf" */
export const fileNameOf = (path: string) => path.split("/").pop() || path;

/**
 * Records every print of this page – the Print button, Ctrl+P and "Save as PDF" all count.
 * `onPrint` runs at the same moment (e.g. to count invoice prints).
 */
export function usePrintLog(item: { type: string; id: string | null; label: string } | null, onPrint?: () => void) {
  const latest = useRef({ item, onPrint });
  latest.current = { item, onPrint };
  useEffect(() => {
    let last = 0;
    const handler = () => {
      const { item: it, onPrint: cb } = latest.current;
      if (!it || Date.now() - last < 2000) return;   // some browsers fire twice
      last = Date.now();
      logActivity("print", it.type, it.id, it.label);
      cb?.();
    };
    window.addEventListener("beforeprint", handler);
    return () => window.removeEventListener("beforeprint", handler);
  }, []);
}
