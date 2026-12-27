import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import type { AppRole, Profile } from "@/lib/types";

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  roles: AppRole[];
  loading: boolean;
  hasRole: (...roles: AppRole[]) => boolean;
  /** Management or Administrator */
  isAdmin: boolean;
  primaryRole: AppRole | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** The roles the person really has (roles above can be a Management preview). */
  realRoles: AppRole[];
  /** Management only: look at the Admin Portal or a learner's Student Portal. */
  preview: Preview | null;
  setPreview: (p: Preview | null) => void;
  /** Whose own classes, registers and timetable to show: the facilitator being previewed, otherwise the person signed in. */
  actingUserId: string | null;
}

export type Preview = { portal: "admin" }
  | { portal: "student"; studentId: string; studentName: string }
  | { portal: "facilitator"; userId: string; name: string; testing?: boolean };
const PREVIEW_KEY = "cns-portal-preview";
function readPreview(): Preview | null {
  try { return JSON.parse(sessionStorage.getItem(PREVIEW_KEY) ?? "null") as Preview | null; } catch { return null; }
}
/** Read by the Supabase client: a Student Portal preview may only look, never change anything. */
export function studentPreviewActive() {
  return readPreview()?.portal === "student";
}

const AuthContext = createContext<AuthState | null>(null);
const ROLE_ORDER: AppRole[] = ["super_admin", "admin", "facilitator", "staff", "student"];

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [preview, setPreviewState] = useState<Preview | null>(readPreview);

  async function loadUser(s: Session | null) {
    setSession(s);
    if (!s) {
      setProfile(null);
      setRoles([]);
      setLoading(false);
      return;
    }
    const [{ data: p }, { data: r }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", s.user.id),
    ]);
    setProfile((p as Profile) ?? null);
    setRoles(((r ?? []) as { role: AppRole }[]).map((x) => x.role));
    setLoading(false);
  }

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => loadUser(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      // Defer so Supabase finishes its own auth work before we query.
      setTimeout(() => loadUser(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Only Management can preview another portal; everyone else always sees their own.
  const isManagement = roles.includes("super_admin");
  const active = isManagement ? preview : null;
  const effective: AppRole[] = !active ? roles : active.portal === "admin" ? ["admin"] : active.portal === "facilitator" ? ["facilitator"] : ["student"];
  const hasRole = (...wanted: AppRole[]) => wanted.some((w) => effective.includes(w));
  const setPreview = (p: Preview | null) => {
    if (p && !isManagement) return;
    if (p) sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(p)); else sessionStorage.removeItem(PREVIEW_KEY);
    setPreviewState(p);
  };
  const value: AuthState = {
    session,
    profile,
    roles: effective,
    loading,
    hasRole,
    isAdmin: hasRole("super_admin", "admin"),
    primaryRole: ROLE_ORDER.find((r) => effective.includes(r)) ?? null,
    refresh: () => loadUser(session),
    signOut: async () => {
      sessionStorage.removeItem(PREVIEW_KEY);
      // Who's online: switch this person's green dot off (never blocks signing out).
      await Promise.race([supabase.rpc("presence_leave").then(() => undefined, () => undefined), new Promise((r) => setTimeout(r, 1500))]);
      await supabase.auth.signOut();
    },
    realRoles: roles,
    preview: active,
    setPreview,
    actingUserId: active?.portal === "facilitator" ? active.userId : session?.user.id ?? null,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
