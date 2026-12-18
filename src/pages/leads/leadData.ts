import type { BadgeTone } from "@/components/ui";
import { applicationLink } from "@/lib/portalHost";
import { APPLICATION_FORM_PATH } from "@/lib/utils";

export type LeadStatus = "new" | "contacted" | "interested" | "applied" | "enrolled" | "lost";

export interface Lead {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  qualification_id: string | null;
  course_text: string | null;
  source: string;
  status: LeadStatus;
  lost_reason: string | null;
  next_follow_up: string | null;
  last_contact_at: string | null;
  notes: string | null;
  website_enquiry_id: string | null;
  campaign?: string | null;
  consent_at?: string | null;
  application_id: string | null;
  created_at: string;
}

export interface LeadActivity {
  id: string;
  lead_id: string;
  kind: "call" | "whatsapp" | "sms" | "email" | "visit" | "note" | "status";
  note: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}

export const LEAD_STATUS: Record<LeadStatus, { label: string; tone: BadgeTone; hint: string }> = {
  new: { label: "New", tone: "blue", hint: "Not contacted yet" },
  contacted: { label: "Contacted", tone: "slate", hint: "We spoke to them" },
  interested: { label: "Interested", tone: "gold", hint: "Wants to study, not applied yet" },
  applied: { label: "Applied", tone: "green", hint: "Sent in an application" },
  enrolled: { label: "Enrolled", tone: "green", hint: "Now a learner" },
  lost: { label: "Lost", tone: "red", hint: "Not coming" },
};
export const OPEN_STATUSES: LeadStatus[] = ["new", "contacted", "interested"];

export const LEAD_SOURCES: Record<string, string> = {
  walk_in: "Walked in", phone: "Phone call", whatsapp: "WhatsApp", facebook: "Facebook", instagram: "Instagram",
  tiktok: "TikTok", google: "Google", youtube: "YouTube", linkedin: "LinkedIn", website: "Website", referral: "Friend / learner referral", radio: "Radio", poster: "Poster / flyer",
  event: "Event / career day", other: "Other",
};

export const ACTIVITY_KINDS: Record<Exclude<LeadActivity["kind"], "status">, string> = {
  call: "Phone call", whatsapp: "WhatsApp", sms: "SMS", email: "Email", visit: "Visit to the academy", note: "Note",
};

export const LOST_REASONS = ["Too expensive", "Chose another school", "Not the right time", "No matric / requirements", "No answer after many tries", "Other"];

/** WhatsApp chat with the person (South African numbers: 0… → 27…), with an optional message. */
export function whatsappLink(phone: string | null, text?: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const intl = digits.startsWith("0") ? `27${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export const applyMessage = (name: string) =>
  `Good day ${name.split(" ")[0]}, thank you for your interest in Christ Nursing Solution Academy. You can apply here: ${applicationLink(APPLICATION_FORM_PATH)}`;

export const today = () => new Date().toLocaleDateString("en-CA");
export const followUpState = (l: Pick<Lead, "next_follow_up" | "status">) => {
  if (!l.next_follow_up || !OPEN_STATUSES.includes(l.status)) return null;
  const t = today();
  return l.next_follow_up < t ? "overdue" : l.next_follow_up === t ? "today" : "later";
};
