import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { invokeEmailFunction, supabase } from "@/lib/supabase";
import type { AttendanceStatus, ClassSession, Student } from "@/lib/types";

export type Platform = "teams" | "google_meet" | "zoom" | "other";
export type SessionStatus = "scheduled" | "held" | "cancelled";

/** A class session with the online-class fields (database update 056). */
export interface PortalSession extends ClassSession {
  delivery?: "in_person" | "online";
  platform?: Platform | null;
  meeting_url?: string | null;
  meeting_details?: string | null;
  topic?: string | null;
  status?: SessionStatus;
  cancel_reason?: string | null;
  recording_url?: string | null;
}

export const PLATFORM_LABELS: Record<Platform, string> = {
  teams: "Microsoft Teams", google_meet: "Google Meet", zoom: "Zoom", other: "Other (link)",
};

export const SESSION_STATUS: Record<SessionStatus, { label: string; tone: "blue" | "green" | "red" }> = {
  scheduled: { label: "Scheduled", tone: "blue" }, held: { label: "Held", tone: "green" }, cancelled: { label: "Cancelled", tone: "red" },
};

export type ReasonType = "sick" | "family" | "bereavement" | "transport" | "appointment" | "other";
export const REASON_LABELS: Record<ReasonType, string> = {
  sick: "Sick (doctor's letter / medical certificate)",
  bereavement: "Death in the family (death certificate / funeral notice)",
  family: "Family emergency (proof)",
  appointment: "Official appointment – court, Home Affairs, clinic (proof)",
  transport: "Transport problem (proof, e.g. notice from the operator)",
  other: "Other (with proof)",
};

export interface AbsenceReason {
  id: string;
  attendance_id: string;
  student_id: string;
  session_id: string;
  reason_type: ReasonType;
  reason: string;
  file_path: string;
  file_name: string | null;
  file_type: string | null;
  status: "pending" | "accepted" | "rejected";
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export const REASON_STATUS: Record<AbsenceReason["status"], { label: string; tone: "gold" | "green" | "red" }> = {
  pending: { label: "Waiting to be checked", tone: "gold" }, accepted: { label: "Accepted – excused", tone: "green" }, rejected: { label: "Not accepted", tone: "red" },
};

export interface Notice {
  id: string;
  title: string;
  body: string;
  group_id: string | null;
  important: boolean;
  show_until: string | null;
  created_by: string | null;
  created_at: string;
}

export interface MyAttendanceRow {
  id: string;
  session_id: string;
  status: AttendanceStatus;
  hours: number;
  notes: string | null;
  arrival_time?: string | null;
  departure_time?: string | null;
  class_sessions: PortalSession | null;
}

/** Today in South Africa, as yyyy-mm-dd. */
export const todayIso = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);

/** When a session starts / ends, as a Date (South African time). */
export const sessionStart = (s: { session_date: string; start_time: string }) => new Date(`${s.session_date}T${s.start_time.slice(0, 5)}:00+02:00`);
export const sessionEnd = (s: { session_date: string; end_time: string }) => new Date(`${s.session_date}T${s.end_time.slice(0, 5)}:00+02:00`);

/** The logged-in learner's own student file. */
export function useMyStudent() {
  const { session, preview } = useAuth();
  // Management previewing the Student Portal sees the chosen learner's portal.
  const previewId = preview?.portal === "student" ? preview.studentId : null;
  return useQuery({
    queryKey: ["my-student-record", session?.user.id, previewId],
    enabled: Boolean(session),
    queryFn: async () => {
      const q = supabase.from("students").select("*");
      const { data, error } = await (previewId ? q.eq("id", previewId) : q.eq("user_id", session!.user.id)).maybeSingle();
      if (error) throw error;
      return data as Student | null;
    },
  });
}

/** Every class session of the learner's class (newest first), with the learner's own attendance. */
export function useMyClassSessions(student: Student | null | undefined) {
  return useQuery({
    queryKey: ["my-class-sessions", student?.id, student?.group_id],
    enabled: Boolean(student?.group_id),
    queryFn: async () => {
      const { data, error } = await supabase.from("class_sessions").select("*").eq("group_id", student!.group_id!)
        .order("session_date", { ascending: false }).order("start_time", { ascending: false }).limit(400);
      if (error) throw error;
      return data as PortalSession[];
    },
  });
}

export function useMyAttendance(studentId: string | undefined) {
  return useQuery({
    queryKey: ["my-attendance", studentId],
    enabled: Boolean(studentId),
    queryFn: async () => {
      const { data, error } = await supabase.from("attendance").select("id, session_id, status, hours, notes, arrival_time, departure_time, class_sessions(*)")
        .eq("student_id", studentId!).limit(1000);
      if (error) throw error;
      return (data as unknown as MyAttendanceRow[]).sort((a, b) =>
        `${b.class_sessions?.session_date}${b.class_sessions?.start_time}`.localeCompare(`${a.class_sessions?.session_date}${a.class_sessions?.start_time}`));
    },
  });
}

/** Absence reasons. Returns null when database update 056 has not been run yet. */
export function useAbsenceReasons(filter: { studentId?: string; all?: boolean }) {
  return useQuery({
    queryKey: ["absence-reasons", filter.studentId ?? "all"],
    enabled: Boolean(filter.studentId || filter.all),
    queryFn: async () => {
      let q = supabase.from("absence_reasons").select("*").order("created_at", { ascending: false }).limit(500);
      if (filter.studentId) q = q.eq("student_id", filter.studentId);
      const { data, error } = await q;
      if (error) {
        if (/absence_reasons/.test(error.message)) return null;
        throw error;
      }
      return data as AbsenceReason[];
    },
  });
}

export function useNotices(enabled = true) {
  return useQuery({
    queryKey: ["notices"],
    enabled,
    queryFn: async () => {
      // Scheduled notices whose day has come: send their notifications (update 162; ignored before it).
      await supabase.rpc("release_due_notices" as never).then(() => undefined, () => undefined);
      const { data, error } = await supabase.from("notices").select("*").order("created_at", { ascending: false }).limit(100);
      if (error) {
        if (/notices/.test(error.message)) return null;
        throw error;
      }
      return data as Notice[];
    },
  });
}

/** A private link (1 hour) to an absence proof file. */
export async function proofLink(path: string) {
  const { data, error } = await supabase.storage.from("absence-proofs").createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

/** Email the learners of the class about an online class (skips learners whose messages are paused). */
export function sendOnlineClassEmail(sessionId: string, kind: "scheduled" | "changed" | "cancelled") {
  return invokeEmailFunction({ run: "online-class", session_id: sessionId, kind });
}

/** "Mon 14 Dec 2026" */
export const dayDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/**
 * Is the logged-in learner an online learner? Yes when their own learning mode is "online",
 * or their class (or a second course's class) is an online class. Undefined while loading.
 */
export function useIsOnlineLearner() {
  const me = useMyStudent();
  const s = me.data;
  const q = useQuery({
    queryKey: ["is-online-learner", s?.id, s?.group_id, s?.learning_mode],
    enabled: Boolean(s),
    queryFn: async () => {
      if (s!.learning_mode === "online") return true;
      const ids = [s!.group_id];
      const extra = await supabase.from("student_courses").select("group_id").eq("student_id", s!.id).eq("status", "active");
      if (!extra.error) ids.push(...(extra.data as { group_id: string | null }[]).map((r) => r.group_id));
      const list = ids.filter(Boolean) as string[];
      if (!list.length) return false;
      const { data } = await supabase.from("learner_groups").select("id, learning_mode").in("id", list);
      return ((data ?? []) as { learning_mode: string }[]).some((g) => g.learning_mode === "online");
    },
  });
  if (me.isLoading) return undefined;
  if (!s) return false;
  return q.data;
}
