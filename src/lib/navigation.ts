import {
  BarChart3, CheckCheck, Shirt, BookOpen, BriefcaseBusiness, Globe, MessageCircle, MessagesSquare, Boxes, PackageOpen, CalendarCheck, CalendarDays, ClipboardCheck, FileText,
  FolderOpen, GraduationCap, HeartPulse, Mail, History, House, LayoutDashboard, Megaphone, Video, Wallet as WalletIcon, CalendarRange, UserRoundCheck, ScanLine, Settings, ShieldCheck, UserCheck, UserPlus, Users, Wallet,
  type LucideIcon,
  FileSignature,
  Receipt,
  CalendarOff,
  Timer,
  Laptop,
  Gauge,
  Landmark,
  BadgeCheck,
  Target,
  Activity,
  Copy,
  NotebookPen,
  BellRing,
  HandCoins,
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
  /** Sidebar section (design: TODAY, LEARNERS, TEACHING …). */
  section?: Section;
  /** Only for learners in an online class (or with learning mode "online"). */
  onlineOnly?: boolean;
  /** Hidden for online learners (no attendance register, uniform or signed forms). */
  notOnline?: boolean;
  /** Shown inside a joined page's tabs instead of on its own in the menu. */
  inHub?: HubKey;
  /** Small tag next to the menu item, e.g. JOINED / ONE LIST. */
  tag?: string;
}

export type Section = "TODAY" | "LEARNERS" | "TEACHING" | "MONEY & STOCK" | "TALK" | "ACADEMY" | "OVERSIGHT" | "SETTINGS";
export const SECTIONS: Section[] = ["TODAY", "LEARNERS", "TEACHING", "MONEY & STOCK", "TALK", "ACADEMY", "OVERSIGHT", "SETTINGS"];
export type HubKey = "home" | "calendar" | "stock" | "talk";

const ADMIN: AppRole[] = ["super_admin", "admin"];
const STAFF: AppRole[] = ["super_admin", "admin", "facilitator"];
const MGMT: AppRole[] = ["super_admin"];
const MARKERS: AppRole[] = ["super_admin", "facilitator"];

const ALL_STAFF: AppRole[] = ["super_admin", "admin", "facilitator", "staff"];

// Menu order, grouped into sections. Pages marked inHub are reached through the tabs of a joined page.
export const NAV_ITEMS: NavItem[] = [
  // TODAY
  { key: "dashboard", label: "Today", path: "/", icon: LayoutDashboard, roles: STAFF, phase: "live", section: "TODAY",
    summary: "The whole academy today: what needs action, this week's classes and new learners.", planned: [] },
  { key: "home", label: "My Home", path: "/my-home", icon: House, roles: [...ALL_STAFF, "student"], phase: "live", section: "TODAY", tag: "JOINED",
    summary: "Your own day: classes, tasks, attendance, payments and links.", planned: [] },
  { key: "my-home", label: "My Home", path: "/my-home", icon: House, roles: ALL_STAFF, phase: "live", inHub: "home",
    summary: "Your own day in one place.", planned: [] },
  { key: "my-learning", label: "My Online Portal", path: "/my-learning", icon: Laptop, roles: ["student"], phase: "live", inHub: "home", onlineOnly: true,
    summary: "Online learners: your programme, learning materials, assessments, online classes and announcements in one place.", planned: [] },
  { key: "my-file", label: "My Home", path: "/my-file", icon: House, roles: ["student"], phase: "live", inHub: "home",
    summary: "Your learner portal: notices, next class, attendance, fees and your learner file.", planned: [] },
  { key: "my-classes", label: "My Classes", path: "/my-classes", icon: CalendarRange, roles: ["student"], phase: "live", inHub: "home",
    summary: "Online classes with the link to join, your timetable and class history.", planned: [] },
  { key: "my-class-file", label: "My Class File", path: "/my-class-file", icon: FolderOpen, roles: ["student"], phase: "live", inHub: "home",
    summary: "What your lecturer covered, and your class file (add a photo of your page).", planned: [] },
  { key: "my-attendance", label: "My Attendance", path: "/my-attendance", icon: UserRoundCheck, roles: ["student"], phase: "live", inHub: "home", notOnline: true,
    summary: "Your registers. Give the reason for an absence with proof.", planned: [] },
  { key: "my-payments", label: "My Payments", path: "/my-payments", icon: WalletIcon, roles: ["student"], phase: "live", inHub: "home",
    summary: "Your fees, payments, invoices and how to pay.", planned: [] },
  { key: "my-uniform", label: "My Uniform", path: "/my-uniform", icon: Shirt, roles: ["student"], phase: "live", inHub: "home", notOnline: true,
    summary: "Order and pay for your uniform online, and follow your orders.", planned: [] },
  { key: "my-online", label: "Online Learning", path: "/my-online", icon: Laptop, roles: ["student"], phase: "live", inHub: "home",
    summary: "Your textbook, videos, links, notes and tasks to hand in.", planned: [] },
  { key: "my-forms", label: "My Signed Forms", path: "/my-forms", icon: FileSignature, roles: ["student"], phase: "live", inHub: "home", notOnline: true,
    summary: "Forms you signed: early departures, warnings, code of conduct, terms and conditions.", planned: [] },
  { key: "my-leave", label: "My leave", path: "/my-portal?tab=leave", icon: CalendarOff, roles: ["admin", "facilitator", "staff"], phase: "live", section: "TEACHING",
    summary: "Ask for leave; see your days left.", planned: [] },
  { key: "my-claims", label: "My hours claims", path: "/my-portal?tab=claims", icon: Timer, roles: ["admin", "facilitator", "staff"], phase: "live", section: "TEACHING",
    summary: "Monthly hours claim from your registers, for your payslip.", planned: [] },
  { key: "my-payslips", label: "My payslips", path: "/my-portal?tab=payslips", icon: Receipt, roles: ["admin", "facilitator", "staff"], phase: "live", section: "TEACHING",
    summary: "Your payslips: open, print or save them as PDF.", planned: [] },
  { key: "my-portal", label: "My Staff Portal", path: "/my-portal", icon: BriefcaseBusiness, roles: ["admin", "facilitator", "staff"], phase: "live", inHub: "home",
    summary: "Your own staff portal: messages, work, register and payslips.", planned: [] },
  // LEARNERS
  { key: "leads", label: "Leads", path: "/leads", icon: Target, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "People interested in a course: follow up until they apply and enrol.", planned: [] },
  { key: "admissions", label: "Admissions", path: "/admissions", icon: UserPlus, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "Applications, acceptance and enrolment.",
    planned: ["Online application form", "Application review and approval", "Acceptance letters", "Convert approved applicant to learner", "Registration fee capture", "Pending applications report"] },
  { key: "students", label: "Learner files", path: "/students", icon: Users, roles: STAFF, phase: "live", section: "LEARNERS",
    summary: "Digital learner files with automatic student numbers.", planned: [] },
  { key: "licences", label: "Council licences", path: "/licences", icon: BadgeCheck, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "Social Auxiliary Worker learners' SACSSP licences: approve or decline.", planned: [] },
  { key: "duplicates", label: "Duplicates", path: "/duplicates", icon: Copy, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "Learners and applicants with two records: merge them into one file and one portal.", planned: [] },
  { key: "scores", label: "Learner scores", path: "/scores", icon: Gauge, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "A score out of 100 per learner from payments, attendance, work and attitude & discipline.", planned: [] },
  { key: "forms", label: "Forms & signatures", path: "/forms", icon: FileSignature, roles: ["super_admin", "admin"], phase: "live", section: "LEARNERS",
    summary: "Learners sign early departure forms, warnings, the code of conduct and terms on the signature pad.", planned: [] },
  { key: "documents", label: "Documents", path: "/documents", icon: FileText, roles: ADMIN, phase: "live", section: "LEARNERS",
    summary: "Institution-wide view of learner documents.",
    planned: ["Upload documents to each learner file", "Outstanding documents across all learners", "Document reminders", "Document type configuration"] },
  // TEACHING
  { key: "calendar", label: "Class calendar", path: "/timetables", icon: CalendarDays, roles: STAFF, phase: "live", section: "TEACHING", tag: "JOINED",
    summary: "Timetables, online classes and class dates in one place.", planned: [] },
  { key: "timetables", label: "Timetables", path: "/timetables", icon: CalendarDays, roles: STAFF, phase: "live", inHub: "calendar",
    summary: "Programme, class and facilitator schedules.",
    planned: ["Programme and module timetables", "Facilitator schedules", "Classroom and group allocation", "Assessment and practical training dates"] },
  { key: "online-classes", label: "Online Classes", path: "/online-classes", icon: Video, roles: STAFF, phase: "live", inHub: "calendar",
    summary: "Schedule classes on Teams, Google Meet or Zoom; learners are notified. Full history.", planned: [] },
  { key: "attendance", label: "Attendance", path: "/attendance", icon: CalendarCheck, roles: ALL_STAFF, phase: "live", section: "TEACHING",
    summary: "Daily registers and notional hours.",
    planned: ["Daily registers by class and group", "Arrival and departure times", "Automatic hour calculation", "Accumulated hours towards the 1,350 notional hours", "Facilitator attendance", "Monthly and absentee reports"] },
  { key: "online", label: "Online learning", path: "/online", icon: Laptop, roles: STAFF, phase: "live", section: "TEACHING",
    summary: "Put work online for a class – textbook, videos, links, notes, tasks – and mark what learners hand in.", planned: [] },
  { key: "class-files", label: "Learner class files", path: "/class-files", icon: FolderOpen, roles: ["super_admin", "admin", "facilitator"], phase: "live", section: "TEACHING",
    summary: "Who filed their class file and who is behind.", planned: [] },
  { key: "lesson-plans", label: "Lesson plans", path: "/lesson-plans", icon: NotebookPen, roles: ["super_admin", "admin", "facilitator"], phase: "live", section: "TEACHING",
    summary: "Facilitators upload their lesson plans; Management sees and reviews them.", planned: [] },
  { key: "assessments", label: "Assessment", path: "/assessments", icon: ClipboardCheck, roles: MARKERS, phase: "live", section: "TEACHING",
    summary: "Marks, competence and moderation.",
    planned: ["Assessment schedules", "Facilitators capture marks directly", "Competent / Not Yet Competent results", "Assessment attempts and re-assessments", "Moderation status", "Management access to all records"] },
  { key: "practical", label: "Practical Training", path: "/practical", icon: HeartPulse, roles: STAFF, phase: "live", section: "TEACHING",
    summary: "Workplace placement and practical evidence.",
    planned: ["Workplace placements", "Supervisor details", "Logbooks and practical hours", "Practical assessment evidence"] },
  { key: "academics", label: "Curriculum", path: "/academics", icon: BookOpen, roles: ADMIN, phase: "live", section: "TEACHING",
    summary: "Qualifications, modules and learning outcomes.",
    planned: ["Knowledge (KM), Practical (PM) and Work Experience (WM) modules", "Study units and learning outcomes", "Record topics covered with date and evidence", "Learner progress per module", "Academic progress reports"] },
  // MONEY & STOCK
  { key: "funding", label: "Funding & sponsors", path: "/funding", icon: HandCoins, roles: ADMIN, phase: "live", section: "MONEY & STOCK",
    summary: "Bursaries, SETA grants and companies that could pay for learners – with alerts when something opens.", planned: [] },
  { key: "payment-reminders", label: "Payment reminders", path: "/payment-reminders", icon: BellRing, roles: ADMIN, phase: "live", section: "MONEY & STOCK",
    summary: "Every payment reminder per learner: delivered, opened and the wording. Send your own reminder.", planned: [] },
  { key: "finance", label: "Finance", path: "/finance", icon: Wallet, roles: MGMT, phase: "live", section: "MONEY & STOCK",
    summary: "Student accounts, payments and balances.",
    planned: ["Student accounts opened automatically", "Registration and monthly tuition fees", "Invoices and automatic receipts", "Payment allocation and history", "Outstanding balances and overdue reminders", "Discounts, sponsorships and financial reports"] },
  { key: "finance-portal", label: "Finance Portal", path: "/finance-portal", icon: Landmark, roles: MGMT, phase: "live", section: "MONEY & STOCK",
    summary: "The whole money picture: income, expenses, rent, payroll and what learners owe.", planned: [] },
  { key: "stock", label: "Inventory & uniforms", path: "/inventory", icon: Boxes, roles: ADMIN, phase: "live", section: "MONEY & STOCK", tag: "JOINED",
    summary: "One stock list. Uniform orders, handing out and charges.", planned: [] },
  { key: "inventory", label: "Stock", path: "/inventory", icon: Boxes, roles: MGMT, phase: "live", inHub: "stock",
    summary: "Learning materials, equipment, consumables and uniform stock.", planned: [] },
  { key: "stock-desk", label: "Stock desk", path: "/stock-desk", icon: PackageOpen, roles: ["admin"], phase: "live", inHub: "stock",
    summary: "Hand out books and equipment, take them back and record consumables used.", planned: [] },
  { key: "uniforms", label: "Uniform orders", path: "/uniforms", icon: Shirt, roles: ADMIN, phase: "live", inHub: "stock",
    summary: "Learner uniform orders, sizes and collection.", planned: [] },
  // TALK
  { key: "talk", label: "Communication", path: "/talk", icon: Megaphone, roles: ["super_admin", "admin", "facilitator", "student"], phase: "live", section: "TALK", tag: "JOINED",
    summary: "Every message to learners and applicants, from one place.", planned: [] },
  { key: "talk-new", label: "New", path: "/talk", icon: Megaphone, roles: STAFF, phase: "live", inHub: "talk",
    summary: "One message to learners: portal notice, email or message. Sent history of every channel.", planned: [] },
  { key: "notices", label: "Notices", path: "/notices", icon: Megaphone, roles: STAFF, phase: "live", inHub: "talk",
    summary: "Notices on the learners' portal, for everyone or one class.", planned: [] },
  { key: "mailbox", label: "Email", path: "/mailbox", icon: Mail, roles: ADMIN, phase: "live", inHub: "talk",
    summary: "The academy's email inside the system: write to anyone, read and answer incoming emails.", planned: [] },
  { key: "messages", label: "Messages", path: "/messages", icon: MessageCircle, roles: ["super_admin", "admin", "facilitator", "student"], phase: "live", inHub: "talk",
    summary: "Private chat: Management, administrators, facilitators and learners.", planned: [] },
  { key: "applicant-messages", label: "Applicants", path: "/applicant-messages", icon: MessagesSquare, roles: ADMIN, phase: "live", inHub: "talk",
    summary: "Messages from applicants and learners (email and the tracking page), to answer.", planned: [] },
  { key: "communication", label: "SMS", path: "/communication", icon: Megaphone, roles: MGMT, phase: "live", inHub: "talk",
    summary: "SMS to learners, applicants and staff, and the automatic SMS.",
    planned: ["Registration confirmations", "Outstanding document and payment reminders", "Assessment and timetable announcements", "Attendance warnings", "Graduation and completion notices", "Email and WhatsApp integration"] },
  { key: "staff-inbox", label: "Staff Inbox", path: "/staff-inbox", icon: MessagesSquare, roles: MGMT, phase: "live", section: "TALK",
    summary: "Messages from staff and work they uploaded.", planned: [] },
  // ACADEMY
  { key: "staff-requests", label: "Staff leave & claims", path: "/staff-requests", icon: CalendarOff, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Approve staff leave and monthly hours claims.", planned: [] },
  { key: "lecturers", label: "Facilitators", path: "/lecturers", icon: UserRoundCheck, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Every facilitator with their classes and learners.", planned: [] },
  { key: "facilitators", label: "Staff", path: "/facilitators", icon: UserCheck, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Staff profiles, contracts and allocations.",
    planned: ["Staff profiles and qualifications", "Employment contracts", "Module and group allocations", "Assessment responsibilities", "Staff attendance and performance records"] },
  { key: "qcto", label: "QCTO Compliance", path: "/qcto", icon: ShieldCheck, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Evidence for QCTO monitoring and verification.",
    planned: ["KM, PM and WEM progress per learner", "Portfolio of Evidence tracking", "Internal moderation records", "Learner feedback and evaluations", "Workplace exposure records", "Reports by qualification, cohort and learner"] },
  { key: "website", label: "Website", path: "/website", icon: Globe, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Your public website: courses, adverts, news and enquiries.", planned: [] },
  { key: "graduation", label: "Graduation", path: "/graduation", icon: GraduationCap, roles: MGMT, phase: "live", section: "ACADEMY",
    summary: "Who is ready to graduate, ceremonies, graduation fees, certificate numbers and collection, replacement certificates.", planned: [] },
  // OVERSIGHT
  { key: "reports", label: "Reports", path: "/reports", icon: BarChart3, roles: ADMIN, phase: "live", section: "OVERSIGHT",
    summary: "Learners, admissions, attendance, results and money – with charts, Excel and PDF.", planned: [] },
  { key: "approvals", label: "Approvals", path: "/approvals", icon: CheckCheck, roles: MGMT, phase: "live", section: "OVERSIGHT",
    summary: "Payments, deregistrations and deletions waiting for management approval.", planned: [] },
  { key: "gate", label: "Gate", path: "/gate", icon: ScanLine, roles: ["super_admin", "admin", "staff"], phase: "live", section: "OVERSIGHT",
    summary: "Scan student cards at the entrance.", planned: [] },
  { key: "system-use", label: "Who's online", path: "/system-use", icon: Activity, roles: MGMT, phase: "live", section: "OVERSIGHT",
    summary: "Who is signed in right now in each portal (green dot), and a report of how everyone has used the system.", planned: [] },
  { key: "history", label: "History", path: "/history", icon: History, roles: MGMT, phase: "live", section: "OVERSIGHT",
    summary: "Who printed or downloaded what, and when.", planned: [] },
  // SETTINGS
  { key: "courses", label: "Courses & fees", path: "/courses", icon: BookOpen, roles: MGMT, phase: "live", section: "SETTINGS", tag: "ONE LIST",
    summary: "One course list for the whole system: fees, accreditation, curriculum and website.", planned: [] },
  { key: "settings", label: "System Settings", path: "/settings", icon: Settings, roles: MGMT, phase: "live", section: "SETTINGS",
    summary: "Users, roles, qualifications and groups.", planned: [] },
];

/** A joined page: one menu item, the old pages as its tabs. */
export const HUBS: Record<HubKey, { title: string; description: string; menuKey: string }> = {
  home: { title: "My Home", description: "Your own classes, attendance, payments and tasks as tabs on one page.", menuKey: "home" },
  calendar: { title: "Class calendar", description: "Timetables and online classes – when each class is taught.", menuKey: "calendar" },
  stock: { title: "Inventory & uniforms", description: "One stock list. Uniform orders, handing out and charges.", menuKey: "stock" },
  talk: { title: "Communication centre", description: "Every message to learners and applicants, from one place.", menuKey: "talk" },
};

/** The tabs of a joined page that someone with these roles may open. */
export function hubTabs(hub: HubKey, can: (...r: AppRole[]) => boolean) {
  return NAV_ITEMS.filter((i) => i.inHub === hub && can(...i.roles));
}

/** Which page an address belongs to (longest matching path wins). */
export function navItemFor(pathname: string) {
  const matches = NAV_ITEMS.filter((i) => (i.path === "/" ? pathname === "/" : pathname === i.path || pathname.startsWith(i.path + "/")));
  return matches.sort((a, b) => Number(Boolean(b.inHub)) - Number(Boolean(a.inHub)) || b.path.length - a.path.length)[0];
}

export const PHASE_NAMES: Record<number, string> = {
  3: "Phase 3b · Assessments, Timetables & Staff",
  4: "Phase 4 · QCTO Compliance & Practical Training",
  5: "Phase 5 · Financial Management",
  6: "Phase 6 · Graduation, Inventory, Reports & Communication",
};
