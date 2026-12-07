import { Badge, type BadgeTone } from "@/components/ui";
import type { ApplicationStatus, DocumentStatus, StudentStatus } from "@/lib/types";
import { APP_STATUS_LABELS, DOC_STATUS_LABELS, STATUS_LABELS } from "@/lib/utils";

const studentTone: Record<StudentStatus, BadgeTone> = { active: "green", pending: "gold", completed: "blue", withdrawn: "slate" };
const docTone: Record<DocumentStatus, BadgeTone> = { received: "green", outstanding: "red", in_progress: "gold", rejected: "slate" };
export const appTone: Record<ApplicationStatus, BadgeTone> = {
  submitted: "gold", under_review: "blue", provisionally_accepted: "gold", approved: "green", rejected: "red", enrolled: "green", withdrawn: "slate",
};

export const StudentStatusBadge = ({ status }: { status: StudentStatus }) => <Badge tone={studentTone[status]}>{STATUS_LABELS[status]}</Badge>;
export const DocumentStatusBadge = ({ status }: { status: DocumentStatus }) => <Badge tone={docTone[status]}>{DOC_STATUS_LABELS[status]}</Badge>;
export const ApplicationStatusBadge = ({ status }: { status: ApplicationStatus }) => <Badge tone={appTone[status]}>{APP_STATUS_LABELS[status]}</Badge>;
