import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { currentPortal, portalForRoles } from "@/lib/portalHost";
import type { AppRole } from "@/lib/types";

/*
 * Who is online (migration 114).
 * While a signed-in person has the system open on their screen, their browser says "I am here"
 * when a page opens and about once a minute. Management sees a green dot for everyone seen in the
 * last 2½ minutes, and a usage report (time in the system, pages opened, actions).
 */

export type UsagePortal = "management" | "admin" | "facilitator" | "staff" | "students" | "finance";

export const USAGE_PORTALS: Record<UsagePortal, string> = {
  management: "Management Portal",
  admin: "Admin Portal",
  facilitator: "Facilitator Portal",
  staff: "Staff portal",
  students: "Student Portal",
  finance: "Finance Portal",
};

const onlyStaff = (roles: AppRole[]) => roles.length > 0 && roles.every((r) => r === "staff");

export function portalNow(pathname: string, roles: AppRole[]): UsagePortal {
  if (pathname.startsWith("/finance-portal")) return "finance";
  const p = currentPortal() ?? portalForRoles(roles);
  return p === "admin" && onlyStaff(roles) ? "staff" : p;
}

export function deviceName() {
  const ua = navigator.userAgent;
  const kind = /iPad|Tablet/i.test(ua) ? "Tablet" : /Mobi|Android|iPhone/i.test(ua) ? "Phone" : "Computer";
  const browser = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /OPR\//.test(ua) ? "Opera"
    : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${kind} · ${browser}`;
}

/** Placed once in the app: keeps this person's green dot on while the system is open. */
export function PresenceBeat() {
  const { session, realRoles } = useAuth();
  const { pathname } = useLocation();
  const active = Boolean(session?.user.id && realRoles.length);
  const latest = useRef({ pathname, roles: realRoles });
  latest.current = { pathname, roles: realRoles };

  useEffect(() => {
    if (!active) return;
    const { pathname: p, roles } = latest.current;
    void supabase.rpc("presence_ping", { p_portal: portalNow(p, roles), p_page: p, p_device: deviceName(), p_new_page: true })
      .then(() => undefined, () => undefined);
  }, [active, pathname]);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      const { pathname: p, roles } = latest.current;
      void supabase.rpc("presence_ping", { p_portal: portalNow(p, roles), p_page: p, p_device: null, p_new_page: false })
        .then(() => undefined, () => undefined);
    };
    const id = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [active]);

  return null;
}

export interface PresenceRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  roles: AppRole[];
  portal: UsagePortal | null;
  page: string | null;
  device: string | null;
  visit_start: string | null;
  last_seen: string | null;
  signed_out: boolean;
  online: boolean;
}

/** Everyone, with where they are now (Management only). Refreshes every 20 seconds. */
export function usePresenceList(enabled = true) {
  return useQuery({
    queryKey: ["presence-list"],
    enabled,
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("presence_list");
      if (error) throw error;
      return (data ?? []) as PresenceRow[];
    },
  });
}

/** Seen in the last 15 minutes but not right now (page closed or phone locked). */
export function isAway(r: PresenceRow) {
  return !r.online && !r.signed_out && Boolean(r.last_seen) && Date.now() - new Date(r.last_seen!).getTime() < 15 * 60_000;
}
