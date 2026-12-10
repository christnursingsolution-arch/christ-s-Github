import {
  BarChart3, CheckCheck, Shirt, BookOpen, BriefcaseBusiness, Globe, MessageCircle, MessagesSquare, Boxes, PackageOpen, CalendarCheck, CalendarDays, ClipboardCheck, FileText,
  GraduationCap, HeartPulse, Mail, History, House, LayoutDashboard, Megaphone, Video, Wallet as WalletIcon, CalendarRange, UserRoundCheck, ScanLine, Settings, ShieldCheck, UserCheck, UserPlus, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import type { AppRole } from "./types";

export interface NavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
  roles: AppRole[];
  /** live = working now; otherwise the build phase it is planned for */
  phase: "live" | 2 | 3 | 4 | 5 | 6;
  summary: string;
  planned: string[];
}

const ADMIN: AppRole[] = ["super_admin", "admin"];
const STAFF: AppRole[] = ["super_admin", "admin", "facilitator"];
const MGMT: AppRole[] = ["super_admin"];
const MARKERS: AppRole[] = ["super_admin", "facilitator"];

// The 16 CNS-IMS modules, in menu order.
export const NAV_ITEMS: NavItem[] = [
  { key: "my-file", label: "My Home", path: "/my-file", icon: House, roles: ["student"], phase: "live",
    summary: "Your learner portal: notices, next class, attendance, fees and your learner file.", planned: [] },
  { key: "my-classes", label: "My Classes", path: "/my-classes", icon: CalendarRange, roles: ["student"], phase: "live",
    summary: "Online classes with the link to join, your timetable and class history.", planned: [] },
  { key: "my-attendance", label: "My Attendance", path: "/my-attendance", icon: UserRoundCheck, roles: ["student"], phase: "live",
    summary: "Your registers. Give the reason for an absence with proof.", planned: [] },
  { key: "my-payments", label: "My Payments", path: "/my-payments", icon: WalletIcon, roles: ["student"], phase: "live",
    summary: "Your fees, payments, invoices and how to pay.", planned: [] },
  { key: "my-portal", label: "My Staff Portal", path: "/my-portal", icon: BriefcaseBusiness, roles: ["admin", "facilitator", "staff"], phase: "live",
    summary: "Your own staff portal: messages, work, register and payslips.", planned: [] },
  { key: "dashboard", label: "Dashboard", path: "/", icon: LayoutDashboard, roles: STAFF, phase: "live",
    summary: "Institutional overview.", planned: [] },
  { key: "students", label: "Student Management", path: "/students", icon: Users, roles: STAFF, phase: "live",
    summary: "Digital learner files with automatic student numbers.", planned: [] },
  { key: "admissions", label: "Admissions & Registration", path: "/admissions", icon: UserPlus, roles: ADMIN, phase: "live",
    summary: "Applications, acceptance and enrolment.",
    planned: ["Online application form", "Application review and approval", "Acceptance letters", "Convert approved applicant to learner", "Registration fee capture", "Pending applications report"] },
  { key: "academics", label: "Academic Management", path: "/academics", icon: BookOpen, roles: ADMIN, phase: "live",
    summary: "Qualifications, modules and learning outcomes.",
    planned: ["Knowledge (KM), Practical (PM) and Work Experience (WM) modules", "Study units and learning outcomes", "Record topics covered with date and evidence", "Learner progress per module", "Academic progress reports"] },
  { key: "qcto", label: "QCTO Compliance", path: "/qcto", icon: ShieldCheck, roles: MGMT, phase: "live",
    summary: "Evidence for QCTO monitoring and verification.",
    planned: ["KM, PM and WEM progress per learner", "Portfolio of Evidence tracking", "Internal moderation records", "Learner feedback and evaluations", "Workplace exposure records", "Reports by qualification, cohort and learner"] },
  { key: "attendance", label: "Attendance Management", path: "/attendance", icon: CalendarCheck, roles: STAFF, phase: "live",
    summary: "Daily registers and notional hours.",
    planned: ["Daily registers by class and group", "Arrival and departure times", "Automatic hour calculation", "Accumulated hours towards the 1,350 notional hours", "Facilitator attendance", "Monthly and absentee reports"] },
  { key: "assessments", label: "Assessment Management", path: "/assessments", icon: ClipboardCheck, roles: MARKERS, phase: "live",
    summary: "Marks, competence and moderation.",
    planned: ["Assessment schedules", "Facilitators capture marks directly", "Competent / Not Yet Competent results", "Assessment attempts and re-assessments", "Moderation status", "Management access to all records"] },
  { key: "finance", label: "Financial Management", path: "/finance", icon: Wallet, roles: MGMT, phase: "live",
    summary: "Student accounts, payments and balances.",
    planned: ["Student accounts opened automatically", "Registration and monthly tuition fees", "Invoices and automatic receipts", "Payment allocation and history", "Outstanding balances and overdue reminders", "Discounts, sponsorships and financial reports"] },
  { key: "facilitators", label: "Facilitator & Staff", path: "/facilitators", icon: UserCheck, roles: MGMT, phase: "live",
    summary: "Staff profiles, contracts and allocations.",
    planned: ["Staff profiles and qualifications", "Employment contracts", "Module and group allocations", "Assessment responsibilities", "Staff attendance and performance records"] },
  { key: "staff-inbox", label: "Staff Inbox", path: "/staff-inbox", icon: MessagesSquare, roles: MGMT, phase: "live",
    summary: "Messages from staff and work they uploaded.", planned: [] },
  { key: "timetables", label: "Timetable Management", path: "/timetables", icon: CalendarDays, roles: STAFF, phase: "live",
    summary: "Programme, class and facilitator schedules.",
    planned: ["Programme and module timetables", "Facilitator schedules", "Classroom and group allocation", "Assessment and practical training dates"] },
  { key: "online-classes", label: "Online Classes", path: "/online-classes", icon: Video, roles: STAFF, phase: "live",
    summary: "Schedule classes on Teams, Google Meet or Zoom; learners are notified. Full history.", planned: [] },
  { key: "notices", label: "Notices to Learners", path: "/notices", icon: Megaphone, roles: STAFF, phase: "live",
    summary: "Notices on the learners' portal, for everyone or one class.", planned: [] },
  { key: "practical", label: "Practical Training", path: "/practical", icon: HeartPulse, roles: STAFF, phase: "live",
    summary: "Workplace placement and practical evidence.",
    planned: ["Workplace placements", "Supervisor details", "Logbooks and practical hours", "Practical assessment evidence"] },
  { key: "documents", label: "Document Management", path: "/documents", icon: FileText, roles: ADMIN, phase: "live",
    summary: "Institution-wide view of learner documents.",
    planned: ["Upload documents to each learner file", "Outstanding documents across all learners", "Document reminders", "Document type configuration"] },
  { key: "website", label: "Website", path: "/website", icon: Globe, roles: MGMT, phase: "live",
    summary: "Your public website: courses, adverts, news and enquiries.", planned: [] },
  { key: "graduation", label: "Graduation Management", path: "/graduation", icon: GraduationCap, roles: MGMT, phase: 6,
    summary: "Eligibility, fees and certificates.",
    planned: ["Graduation eligibility check", "Outstanding academic and financial requirements", "Graduation fees and attendance", "Certificate numbers, preparation and collection", "Replacement certificate requests"] },
  { key: "inventory", label: "Inventory", path: "/inventory", icon: Boxes, roles: MGMT, phase: "live",
    summary: "Learning materials, equipment, consumables and uniform stock.", planned: [] },
  { key: "stock-desk", label: "Stock desk", path: "/stock-desk", icon: PackageOpen, roles: ["admin"], phase: "live",
    summary: "Hand out books and equipment, take them back and record consumables used.", planned: [] },
  { key: "uniforms", label: "Uniforms", path: "/uniforms", icon: Shirt, roles: ADMIN, phase: "live",
    summary: "Learner uniform orders, sizes and collection.", planned: [] },
  { key: "reports", label: "Reports & Analytics", path: "/reports", icon: BarChart3, roles: ADMIN, phase: "live",
    summary: "Learners, admissions, attendance, results and money – with charts, Excel and PDF.", planned: [] },
  { key: "communication", label: "Communication", path: "/communication", icon: Megaphone, roles: MGMT, phase: "live",
    summary: "SMS to learners, applicants and staff, and the automatic SMS.",
    planned: ["Registration confirmations", "Outstanding document and payment reminders", "Assessment and timetable announcements", "Attendance warnings", "Graduation and completion notices", "Email and WhatsApp integration"] },
  { key: "mailbox", label: "Email", path: "/mailbox", icon: Mail, roles: ADMIN, phase: "live",
    summary: "The academy's email inside the system: write to anyone, read and answer incoming emails.", planned: [] },
  { key: "messages", label: "Messages", path: "/messages", icon: MessageCircle, roles: ["super_admin", "admin", "facilitator", "student"], phase: "live",
    summary: "Private chat: Management, administrators, facilitators and learners.", planned: [] },
  { key: "approvals", label: "Approvals", path: "/approvals", icon: CheckCheck, roles: MGMT, phase: "live",
    summary: "Payments, deregistrations and deletions waiting for management approval.", planned: [] },
  { key: "gate", label: "Gate", path: "/gate", icon: ScanLine, roles: ["super_admin", "admin", "staff"], phase: "live",
    summary: "Scan student cards at the entrance.", planned: [] },
  { key: "history", label: "History", path: "/history", icon: History, roles: MGMT, phase: "live",
    summary: "Who printed or downloaded what, and when.", planned: [] },
  { key: "settings", label: "System Settings", path: "/settings", icon: Settings, roles: MGMT, phase: "live",
    summary: "Users, roles, qualifications and groups.", planned: [] },
];

export const PHASE_NAMES: Record<number, string> = {
  3: "Phase 3b · Assessments, Timetables & Staff",
  4: "Phase 4 · QCTO Compliance & Practical Training",
  5: "Phase 5 · Financial Management",
  6: "Phase 6 · Graduation, Inventory, Reports & Communication",
};
