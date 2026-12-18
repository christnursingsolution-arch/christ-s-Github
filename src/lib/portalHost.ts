import type { AppRole } from "@/lib/types";

/**
 * CNS-IMS can be opened on three addresses of your own domain:
 *   student.<domain>     learners (students.<domain> also works)
 *   admin.<domain>       administrators and staff (and Management)
 *   facilitator.<domain> facilitators
 *   management.<domain>  Management
 *   finance.<domain>     the Finance Portal (Management only)
 * It is one system: the address only decides who may sign in there and what the sign-in page says.
 * Any other address (e.g. christ-s-github.vercel.app) works for everyone, as before.
 */
export type Portal = "students" | "admin" | "facilitator" | "management" | "finance";

/** The first part of each portal's address. */
export const PORTAL_HOST: Record<Portal, string> = { students: "student", admin: "admin", facilitator: "facilitator", management: "management", finance: "finance" };
const FROM_HOST: Record<string, Portal> = { student: "students", students: "students", admin: "admin", facilitator: "facilitator", management: "management", finance: "finance" };

export const PORTALS: Record<Portal, { title: string; who: string; roles: AppRole[] }> = {
  students: { title: "Student Portal", who: "learners", roles: ["student"] },
  // Management may also use the Admin Portal.
  admin: { title: "Admin Portal", who: "administrators, staff and Management", roles: ["admin", "staff", "super_admin"] },
  facilitator: { title: "Facilitator Portal", who: "facilitators", roles: ["facilitator"] },
  management: { title: "Management Portal", who: "Management", roles: ["super_admin"] },
  finance: { title: "Finance Portal", who: "Management", roles: ["super_admin"] },
};

const parts = () => window.location.hostname.toLowerCase().split(".");

/** The portal this address belongs to, or null on any other address. */
export function currentPortal(): Portal | null {
  const p = parts();
  if (p.length < 3) return null;
  return Object.hasOwn(FROM_HOST, p[0]) ? FROM_HOST[p[0]] : null;
}

/** Which portal a person belongs to. */
export function portalForRoles(roles: AppRole[]): Portal {
  if (roles.length > 0 && roles.every((r) => r === "student")) return "students";
  if (roles.includes("super_admin")) return "management";
  if (roles.includes("facilitator") && !roles.some((r) => r === "admin" || r === "staff")) return "facilitator";
  return "admin";
}

/** May this person use the portal they are on? (Always yes on other addresses.) */
export function allowedHere(roles: AppRole[]): boolean {
  const here = currentPortal();
  return !here || roles.some((r) => PORTALS[here].roles.includes(r));
}

/** The sign-in page of another portal on the same domain. */
export function portalLoginUrl(p: Portal): string {
  const rest = parts().slice(1).join(".");
  const port = window.location.port ? `:${window.location.port}` : "";
  return `${window.location.protocol}//${PORTAL_HOST[p]}.${rest}${port}/login`;
}

/** applications.<domain>: the public application form (no sign-in). */
export const isApplicationsHost = () => {
  const p = parts();
  return p.length >= 3 && (p[0] === "applications" || p[0] === "apply");
};

/** The link to share for applying: applications.<domain> on your own domain, otherwise this address + the form's page. */
export function applicationLink(formPath: string): string {
  if (!currentPortal() && !isApplicationsHost()) return `${window.location.origin}${formPath}`;
  const port = window.location.port ? `:${window.location.port}` : "";
  return `${window.location.protocol}//applications.${parts().slice(1).join(".")}${port}`;
}

/** finance.<domain>: the Finance Portal. */
export const isFinanceHost = () => currentPortal() === "finance";

/** A public page (no sign-in) on applications.<domain> on your own domain, otherwise on this address. */
export function publicLink(path: string): string {
  if (!currentPortal() && !isApplicationsHost()) return `${window.location.origin}${path}`;
  const port = window.location.port ? `:${window.location.port}` : "";
  return `${window.location.protocol}//applications.${parts().slice(1).join(".")}${port}${path}`;
}
