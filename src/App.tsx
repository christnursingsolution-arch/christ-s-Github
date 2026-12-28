import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Spinner } from "@/components/ui";
import { AppLayout } from "@/components/layout/AppLayout";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { isSupabaseConfigured } from "@/lib/supabase";
import { NAV_ITEMS } from "@/lib/navigation";
import type { AppRole } from "@/lib/types";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import MyProfile from "@/pages/MyProfile";
import ModulePlaceholder from "@/pages/ModulePlaceholder";
import Finance from "@/pages/finance/Finance";
import NoPaymentPlan from "@/pages/finance/NoPaymentPlan";
import Inventory, { StockDesk } from "@/pages/inventory/Inventory";
import Reports from "@/pages/reports/Reports";
import InvoicePrint from "@/pages/finance/InvoicePrint";
import NewInvoice from "@/pages/finance/NewInvoice";
import StudentsList from "@/pages/students/StudentsList";
import StudentForm from "@/pages/students/StudentForm";
import StudentProfile from "@/pages/students/StudentProfile";
import Settings from "@/pages/settings/Settings";
import Apply from "@/pages/Apply";
import ApplicationStatus from "@/pages/ApplicationStatus";
import AdmissionsList from "@/pages/admissions/AdmissionsList";
import ApplicationDetail from "@/pages/admissions/ApplicationDetail";
import DocumentsOverview from "@/pages/DocumentsOverview";
import Academics from "@/pages/academics/Academics";
import AttendanceList from "@/pages/attendance/AttendanceList";
import Register from "@/pages/attendance/Register";
import Compliance from "@/pages/qcto/Compliance";
import AssessmentList from "@/pages/assessments/AssessmentList";
import Marksheet from "@/pages/assessments/Marksheet";
import StaffList from "@/pages/staff/StaffList";
import StaffProfile from "@/pages/staff/StaffProfile";
import StaffRegister from "@/pages/staff/StaffRegister";
import PayslipPrint from "@/pages/staff/PayslipPrint";
import Timetable from "@/pages/timetables/Timetable";
import Practical from "@/pages/practical/Practical";
import PlacementDetail from "@/pages/practical/PlacementDetail";
import MyPortal from "@/pages/staffportal/MyPortal";
import LessonPlans from "@/pages/staffportal/LessonPlans";
import Lecturers from "@/pages/staff/Lecturers";
import StaffRequests from "@/pages/staffportal/LeaveAndClaims";
import ClassFiles from "@/pages/staff/ClassFiles";
import MyClassFile from "@/pages/portal/MyClassFile";
import StaffInbox from "@/pages/staffportal/StaffInbox";
import { AwaitingAccess, SetupRequired, WrongPortal } from "@/pages/StatusScreens";
import { CoursePage, PostPage, PublicHome, VisitorHome } from "@/pages/website/PublicSite";
import { ModernSite } from "@/pages/website/NewSite";
import WebsiteAdmin from "@/pages/website/WebsiteAdmin";
import Communication from "@/pages/communication/Communication";
import Mailbox from "@/pages/mailbox/Mailbox";
import Talk, { ApplicantMessages } from "@/pages/communication/Talk";
import MyHome from "@/pages/MyHome";
import Courses from "@/pages/settings/Courses";
import LearnerScores from "@/pages/students/LearnerScores";
import Duplicates from "@/pages/students/Duplicates";
import LearnerReport from "@/pages/students/LearnerReport";
import Graduation from "@/pages/graduation/Graduation";
import PaymentReminders from "@/pages/reminders/PaymentReminders";
import FundingPage from "@/pages/funding/Funding";
import ProposalLetter from "@/pages/funding/ProposalLetter";
import History from "@/pages/history/History";
import SystemUse from "@/pages/usage/SystemUse";
import { PresenceBeat } from "@/hooks/usePresence";
import CardCheck from "@/pages/CardCheck";
import Gate from "@/pages/gate/Gate";
import Approvals from "@/pages/approvals/Approvals";
import Messages from "@/pages/messages/Messages";
import MyClasses from "@/pages/portal/MyClasses";
import MyAttendance from "@/pages/portal/MyAttendance";
import MyPayments from "@/pages/portal/MyPayments";
import MyUniform from "@/pages/portal/MyUniform";
import UniformOrderPage from "@/pages/UniformOrderPage";
import OnlineClasses from "@/pages/classes/OnlineClasses";
import Notices from "@/pages/classes/Notices";
import AbsenceReasons from "@/pages/attendance/AbsenceReasons";
import OnlineLearning from "@/pages/online/OnlineLearning";
import MyOnlineLearning from "@/pages/portal/MyOnlineLearning";
import OnlineCampus from "@/pages/portal/OnlineCampus";
import { MySignedForms, SignedFormsPage, SignedFormView, SignFormPage } from "@/pages/forms/Forms";
import Uniforms from "@/pages/uniforms/Uniforms";
import UniformTrack from "@/pages/UniformTrack";
import EnrolmentLetter from "@/pages/EnrolmentLetter";
import SetPassword from "@/pages/SetPassword";
import { APPLICATION_FORM_PATH } from "@/lib/utils";
import { allowedHere, currentPortal, isApplicationsHost, isFinanceHost } from "@/lib/portalHost";
import { FinanceLayout } from "@/pages/financeportal/FinanceLayout";
import Leads from "@/pages/leads/Leads";
import Enquire from "@/pages/leads/Enquire";
import LeadDetail from "@/pages/leads/LeadDetail";
import CouncilLicences from "@/pages/students/CouncilLicences";
import FinanceOverview from "@/pages/financeportal/FinanceOverview";
import FinancePayroll from "@/pages/financeportal/FinancePayroll";
import FinanceExpenses from "@/pages/financeportal/FinanceExpenses";
import FinanceReports from "@/pages/financeportal/FinanceReports";
import StudentCardPage from "@/pages/students/StudentCardPage";
import StudentCardsBatch from "@/pages/students/StudentCardsBatch";
import ImportLearners from "@/pages/students/ImportLearners";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } });

const STAFF: AppRole[] = ["super_admin", "admin", "facilitator"];
const ADMIN: AppRole[] = ["super_admin", "admin"];
const MGMT: AppRole[] = ["super_admin"];
const MARKERS: AppRole[] = ["super_admin", "facilitator"];

/** Signed in with at least one role, otherwise sign-in page / awaiting-access screen. */
function Protected({ children }: { children: ReactNode }) {
  const { session, loading, realRoles: roles } = useAuth();
  const { pathname } = useLocation();
  // applications.<domain> opens straight on the application form.
  if (pathname === "/" && isApplicationsHost()) return <Navigate to={APPLICATION_FORM_PATH} replace />;
  if (loading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  // Visitors opening the main web address see the public website (when it is switched on).
  // On the students./admin./management. addresses the home page is the sign-in page.
  if (!session) return pathname === "/" && !currentPortal() ? <VisitorHome /> : <Navigate to="/login" replace />;
  if (!roles.length) return <AwaitingAccess />;
  if (!allowedHere(roles)) return <WrongPortal />;
  // finance.<domain> opens straight on the Finance Portal.
  if (pathname === "/" && isFinanceHost()) return <Navigate to="/finance-portal" replace />;
  return <>{children}</>;
}

/** Page-level role check; sends people to their own home page if not allowed. */
function RequireRole({ roles, children }: { roles: AppRole[]; children: ReactNode }) {
  const { hasRole } = useAuth();
  if (!hasRole(...roles)) return <Navigate to={hasRole(...STAFF) ? "/" : hasRole("staff") ? "/my-portal" : "/my-file"} replace />;
  return <>{children}</>;
}

const PLANNED = NAV_ITEMS.filter((i) => i.phase !== "live");

export default function App() {
  if (!isSupabaseConfigured) return <SetupRequired />;
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <PresenceBeat />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/cnsregistrationform" element={<Apply />} />
            <Route path="/apply" element={<Apply />} />
            <Route path="/applicationstatus" element={<ApplicationStatus />} />
            {/* Links sent while SITE_URL had a page on the end, e.g. /admissions/applicationstatus */}
            <Route path="/admissions/applicationstatus" element={<ApplicationStatus />} />
            <Route path="/:page/applicationstatus" element={<ApplicationStatus />} />
            <Route path="/home" element={<PublicHome />} />
            <Route path="/enquire" element={<Enquire />} />
            <Route path="/card/:token" element={<CardCheck />} />
            <Route path="/uniform/:token" element={<UniformTrack />} />
            <Route path="/uniform-order/:token" element={<UniformOrderPage />} />
            <Route path="/letter/:token" element={<EnrolmentLetter />} />
            <Route path="/courses/:id" element={<CoursePage />} />
            {/* Pages of the "Modern" website design */}
            <Route path="/programmes" element={<ModernSite page="programmes" />} />
            <Route path="/programmes/:id" element={<ModernSite page="programme" />} />
            <Route path="/fees" element={<ModernSite page="fees" />} />
            <Route path="/admissions-info" element={<ModernSite page="admissions" />} />
            <Route path="/about" element={<ModernSite page="about" />} />
            <Route path="/faq" element={<ModernSite page="faq" />} />
            <Route path="/contact" element={<ModernSite page="contact" />} />
            <Route path="/privacy" element={<ModernSite page="privacy" />} />
            <Route path="/news/:id" element={<PostPage />} />
            <Route path="/payslips/:id" element={<Protected><PayslipPrint /></Protected>} />
            <Route path="/invoices/:id" element={<Protected><InvoicePrint /></Protected>} />
            {/* The Finance Portal: its own menu and lock, Management only. */}
            <Route path="/finance-portal" element={<Protected><RequireRole roles={MGMT}><FinanceLayout /></RequireRole></Protected>}>
              <Route index element={<FinanceOverview />} />
              <Route path="fees" element={<Finance />} />
              <Route path="payroll" element={<FinancePayroll />} />
              <Route path="expenses" element={<FinanceExpenses />} />
              <Route path="reports" element={<FinanceReports />} />
            </Route>
            <Route element={<Protected><AppLayout /></Protected>}>
              <Route index element={<RequireRole roles={STAFF}><Dashboard /></RequireRole>} />
              <Route path="my-file" element={<RequireRole roles={["student"]}><MyProfile /></RequireRole>} />
              <Route path="students" element={<RequireRole roles={STAFF}><StudentsList /></RequireRole>} />
              <Route path="students/new" element={<RequireRole roles={ADMIN}><StudentForm /></RequireRole>} />
              <Route path="students/import" element={<RequireRole roles={ADMIN}><ImportLearners /></RequireRole>} />
              <Route path="leads" element={<RequireRole roles={ADMIN}><Leads /></RequireRole>} />
              <Route path="leads/:id" element={<RequireRole roles={ADMIN}><LeadDetail /></RequireRole>} />
              <Route path="licences" element={<RequireRole roles={ADMIN}><CouncilLicences /></RequireRole>} />
              <Route path="scores" element={<RequireRole roles={ADMIN}><LearnerScores /></RequireRole>} />
              <Route path="funding/proposal" element={<RequireRole roles={ADMIN}><ProposalLetter /></RequireRole>} />
              <Route path="funding" element={<RequireRole roles={ADMIN}><FundingPage /></RequireRole>} />
              <Route path="no-payment-plan" element={<RequireRole roles={ADMIN}><NoPaymentPlan /></RequireRole>} />
              <Route path="payment-reminders" element={<RequireRole roles={ADMIN}><PaymentReminders /></RequireRole>} />
              <Route path="graduation" element={<RequireRole roles={["super_admin"]}><Graduation /></RequireRole>} />
              <Route path="duplicates" element={<RequireRole roles={ADMIN}><Duplicates /></RequireRole>} />
              <Route path="students/:id" element={<RequireRole roles={STAFF}><StudentProfile /></RequireRole>} />
              <Route path="students/:id/report" element={<RequireRole roles={ADMIN}><LearnerReport /></RequireRole>} />
              <Route path="students/:id/card" element={<RequireRole roles={ADMIN}><StudentCardPage /></RequireRole>} />
              <Route path="cards" element={<RequireRole roles={ADMIN}><StudentCardsBatch /></RequireRole>} />
              <Route path="messages" element={<RequireRole roles={["super_admin", "admin", "facilitator", "student"]}><Messages /></RequireRole>} />
              <Route path="my-classes" element={<RequireRole roles={["student"]}><MyClasses /></RequireRole>} />
              <Route path="my-attendance" element={<RequireRole roles={["student"]}><MyAttendance /></RequireRole>} />
              <Route path="my-payments" element={<RequireRole roles={["student"]}><MyPayments /></RequireRole>} />
              <Route path="my-uniform" element={<RequireRole roles={["student"]}><MyUniform /></RequireRole>} />
              <Route path="my-online" element={<RequireRole roles={["student"]}><MyOnlineLearning /></RequireRole>} />
              <Route path="my-learning" element={<RequireRole roles={["student"]}><OnlineCampus /></RequireRole>} />
              <Route path="online" element={<RequireRole roles={STAFF}><OnlineLearning /></RequireRole>} />
              <Route path="my-forms" element={<RequireRole roles={["student"]}><MySignedForms /></RequireRole>} />
              <Route path="forms" element={<RequireRole roles={ADMIN}><SignedFormsPage /></RequireRole>} />
              <Route path="forms/new" element={<RequireRole roles={ADMIN}><SignFormPage /></RequireRole>} />
              <Route path="forms/:id" element={<RequireRole roles={[...ADMIN, "student"]}><SignedFormView /></RequireRole>} />
              <Route path="online-classes" element={<RequireRole roles={STAFF}><OnlineClasses /></RequireRole>} />
              <Route path="notices" element={<RequireRole roles={STAFF}><Notices /></RequireRole>} />
              <Route path="attendance/reasons" element={<RequireRole roles={STAFF}><AbsenceReasons /></RequireRole>} />
              <Route path="approvals" element={<RequireRole roles={MGMT}><Approvals /></RequireRole>} />
              <Route path="gate" element={<RequireRole roles={["super_admin", "admin", "staff"]}><Gate /></RequireRole>} />
              <Route path="students/:id/edit" element={<RequireRole roles={ADMIN}><StudentForm /></RequireRole>} />
              <Route path="admissions" element={<RequireRole roles={ADMIN}><AdmissionsList /></RequireRole>} />
              <Route path="admissions/:id" element={<RequireRole roles={ADMIN}><ApplicationDetail /></RequireRole>} />
              <Route path="academics" element={<RequireRole roles={ADMIN}><Academics /></RequireRole>} />
              <Route path="attendance" element={<RequireRole roles={[...STAFF, "staff"]}><AttendanceList /></RequireRole>} />
              <Route path="attendance/new" element={<RequireRole roles={STAFF}><Register /></RequireRole>} />
              <Route path="attendance/:id" element={<RequireRole roles={STAFF}><Register /></RequireRole>} />
              <Route path="assessments" element={<RequireRole roles={MARKERS}><AssessmentList /></RequireRole>} />
              <Route path="assessments/new" element={<RequireRole roles={MARKERS}><Marksheet /></RequireRole>} />
              <Route path="assessments/:id" element={<RequireRole roles={MARKERS}><Marksheet /></RequireRole>} />
              <Route path="facilitators" element={<RequireRole roles={MGMT}><StaffList /></RequireRole>} />
              <Route path="facilitators/register" element={<RequireRole roles={MGMT}><StaffRegister /></RequireRole>} />
              <Route path="facilitators/new" element={<RequireRole roles={MGMT}><StaffProfile /></RequireRole>} />
              <Route path="facilitators/:id" element={<RequireRole roles={MGMT}><StaffProfile /></RequireRole>} />
              <Route path="timetables" element={<RequireRole roles={STAFF}><Timetable /></RequireRole>} />
              <Route path="class-files" element={<RequireRole roles={["super_admin", "admin", "facilitator"]}><ClassFiles /></RequireRole>} />
              <Route path="my-class-file" element={<RequireRole roles={["student"]}><MyClassFile /></RequireRole>} />
              <Route path="staff-requests" element={<RequireRole roles={MGMT}><StaffRequests /></RequireRole>} />
              <Route path="lecturers" element={<RequireRole roles={MGMT}><Lecturers /></RequireRole>} />
              <Route path="lesson-plans" element={<RequireRole roles={["super_admin", "admin", "facilitator"]}><LessonPlans /></RequireRole>} />
              <Route path="my-portal" element={<RequireRole roles={["admin", "facilitator", "staff"]}><MyPortal /></RequireRole>} />
              <Route path="staff-inbox" element={<RequireRole roles={MGMT}><StaffInbox /></RequireRole>} />
              <Route path="practical" element={<RequireRole roles={STAFF}><Practical /></RequireRole>} />
              <Route path="practical/:id" element={<RequireRole roles={STAFF}><PlacementDetail /></RequireRole>} />
              <Route path="qcto" element={<RequireRole roles={MGMT}><Compliance /></RequireRole>} />
              <Route path="documents" element={<RequireRole roles={ADMIN}><DocumentsOverview /></RequireRole>} />
              <Route path="uniforms" element={<RequireRole roles={ADMIN}><Uniforms /></RequireRole>} />
              <Route path="reports" element={<RequireRole roles={ADMIN}><Reports /></RequireRole>} />
              <Route path="inventory" element={<RequireRole roles={MGMT}><Inventory /></RequireRole>} />
              <Route path="stock-desk" element={<RequireRole roles={ADMIN}><StockDesk /></RequireRole>} />
              <Route path="finance" element={<RequireRole roles={MGMT}><Finance /></RequireRole>} />
              <Route path="finance/new" element={<RequireRole roles={["super_admin", "admin"]}><NewInvoice /></RequireRole>} />
              <Route path="website" element={<RequireRole roles={MGMT}><WebsiteAdmin /></RequireRole>} />
              <Route path="communication" element={<RequireRole roles={MGMT}><Communication /></RequireRole>} />
              <Route path="talk" element={<RequireRole roles={STAFF}><Talk /></RequireRole>} />
              <Route path="applicant-messages" element={<RequireRole roles={ADMIN}><ApplicantMessages /></RequireRole>} />
              <Route path="my-home" element={<RequireRole roles={["super_admin", "admin", "facilitator", "staff"]}><MyHome /></RequireRole>} />
              <Route path="courses" element={<RequireRole roles={MGMT}><Courses /></RequireRole>} />
              <Route path="mailbox" element={<RequireRole roles={ADMIN}><Mailbox /></RequireRole>} />
              <Route path="history" element={<RequireRole roles={MGMT}><History /></RequireRole>} />
              <Route path="system-use" element={<RequireRole roles={MGMT}><SystemUse /></RequireRole>} />
              <Route path="settings" element={<RequireRole roles={MGMT}><Settings /></RequireRole>} />
              {PLANNED.map((item) => (
                <Route key={item.key} path={item.path.slice(1)} element={<RequireRole roles={item.roles}><ModulePlaceholder item={item} /></RequireRole>} />
              ))}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
