import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, GraduationCap, Plus, UserMinus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Student, StudentCourse, StudentRequest } from "@/lib/types";
import { formatDate, friendlyError, fullName, MODE_LABELS } from "@/lib/utils";

export function useStudentCourses(studentId: string | undefined) {
  return useQuery({
    queryKey: ["student-courses", studentId],
    enabled: Boolean(studentId),
    queryFn: async () => {
      const { data, error } = await supabase.from("student_courses").select("*").eq("student_id", studentId!).order("started_at", { ascending: false });
      if (error) {
        if (/student_courses/.test(error.message)) return [] as StudentCourse[]; // migration 036 not run yet
        throw error;
      }
      return data as StudentCourse[];
    },
  });
}

export function useStudentRequests(studentId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["student-requests", studentId],
    enabled: Boolean(studentId) && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("student_requests").select("*").eq("student_id", studentId!).order("requested_at", { ascending: false });
      if (error) {
        if (/student_requests/.test(error.message)) return [] as StudentRequest[];
        throw error;
      }
      return data as StudentRequest[];
    },
  });
}

/** Send a deregister / delete request. Returns a problem message, or null when sent or done. */
export async function sendStudentAction(
  student: Student, action: "deregister" | "delete" | "leave", reason: string, code: string, courseId: string | null,
  onResult: (status: "done" | "pending") => void,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("request_student_action", {
    _student_id: student.id, _action: action, _reason: reason, _course_id: courseId, _key: code || null,
  });
  if (error) return friendlyError(error);
  const status = (data as { status: string })?.status;
  const problem = approvalProblem(status);
  if (problem) return problem;
  onResult(status as "done" | "pending");
  return null;
}

interface Target { courseId: string | null; label: string }

export function CoursesPanel({ student }: { student: Student }) {
  const { isAdmin, hasRole, session } = useAuth();
  const user = session?.user;
  const isManagement = hasRole("super_admin");
  const queryClient = useQueryClient();
  const quals = useQualifications();
  const groups = useGroups();
  const courses = useStudentCourses(student.id);
  const requests = useStudentRequests(student.id, isAdmin);
  const [target, setTarget] = useState<Target | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Add a second course (update 145): course, class, and who pays for it.
  const [adding, setAdding] = useState(false);
  const [add, setAdd] = useState({ qualification_id: "", group_id: "", learning_mode: "", payer: "learner" as "learner" | "academy", note: "" });
  const [busy, setBusy] = useState(false);
  async function saveCourse() {
    setError("");
    if (!add.qualification_id) return setError("Choose the second course.");
    setBusy(true);
    const { error: e } = await supabase.rpc("add_student_course", {
      _student_id: student.id, _qualification_id: add.qualification_id, _group_id: add.group_id || null,
      _learning_mode: add.learning_mode || null, _academy_funded: add.payer === "academy", _note: add.note || null,
    });
    setBusy(false);
    if (e) return setError(/add_student_course/.test(e.message) ? "Run database update 145 in Supabase first." : friendlyError(e));
    setAdding(false);
    setAdd({ qualification_id: "", group_id: "", learning_mode: "", payer: "learner", note: "" });
    setNotice("The second course was added.");
    refresh();
  }
  async function setPayer(c: StudentCourse, academy: boolean) {
    const { error: e } = await supabase.from("student_courses").update({ academy_funded: academy } as never).eq("id", c.id);
    if (e) return setError(/academy_funded/.test(e.message) ? "Run database update 145 in Supabase first." : friendlyError(e));
    refresh();
  }

  const qualName = (id: string | null) => quals.data?.find((q) => q.id === id)?.title ?? "No qualification";
  const groupName = (id: string | null) => groups.data?.find((g) => g.id === id)?.name;
  const extra = courses.data?.find((c) => c.status === "active");
  const history = courses.data?.filter((c) => c.status !== "active") ?? [];
  const pending = requests.data?.filter((r) => r.status === "pending") ?? [];
  const registered = student.status === "active" || student.status === "pending";
  const waiting = (courseId: string | null) => pending.some((r) => r.action === "deregister" && r.course_id === courseId);

  function refresh() {
    for (const key of [["student", student.id], ["student-courses", student.id], ["student-requests", student.id], ["students"], ["approvals"]]) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  }

  async function cancel(r: StudentRequest) {
    if (!confirm("Cancel this request?")) return;
    const { data, error } = await supabase.rpc("decide_student_request", { _request_id: r.id, _decision: "cancel", _note: null, _key: null });
    if (error) return setError(friendlyError(error));
    if ((data as { status?: string })?.status !== "done") return setError(approvalProblem((data as { status?: string })?.status) ?? "Could not cancel.");
    refresh();
  }

  const row = (title: string, tag: string, groupId: string | null, mode: string | null | undefined, courseId: string | null, active: boolean, course?: StudentCourse) => (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div>
        <div className="text-sm font-semibold text-slate-800">{title} <Badge tone="blue">{tag}</Badge>
          {course && (course.academy_funded ? <> <Badge tone="green">Funded by the academy</Badge></> : <> <Badge tone="slate">Learner pays</Badge></>)}
        </div>
        <div className="text-xs text-slate-500">{[groupName(groupId), mode ? MODE_LABELS[mode as keyof typeof MODE_LABELS] : null].filter(Boolean).join(" · ") || "No class allocated yet"}</div>
        {course && isAdmin && (
          <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setPayer(course, !course.academy_funded)}>
            {course.academy_funded ? "Change: the learner pays for this course" : "Change: the academy funds this course"}
          </button>
        )}
      </div>
      {isAdmin && active && (waiting(courseId) ? (
        <Badge tone="gold"><Clock className="mr-1 inline h-3 w-3" />Waiting for management</Badge>
      ) : (
        <Button size="sm" variant="outline" onClick={() => { setNotice(""); setError(""); setTarget({ courseId, label: title }); }}>
          <UserMinus className="h-4 w-4" /> Deregister
        </Button>
      ))}
    </li>
  );

  return (
    <Card>
      <CardHeader
        title="Courses"
        description={isAdmin ? "A learner may do at most two courses at the same time. A learner who stops attending must be deregistered (approved by management) before starting another course." : undefined}
      />
      {notice && <div className="px-5 pt-4"><Alert tone="green">{notice}</Alert></div>}
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      <ul className="divide-y divide-slate-100">
        {registered
          ? row(qualName(student.qualification_id), extra ? "Course 1" : "Current course", student.group_id, student.learning_mode, null, true)
          : (
            <li className="px-5 py-3 text-sm text-slate-600">
              {student.status === "withdrawn" ? "No longer a student" : "Completed"}: <span className="font-semibold">{qualName(student.qualification_id)}</span>
              {student.deregistered_at && <> on {formatDate(student.deregistered_at)}</>}
              {student.deregistration_reason && <span className="text-slate-500"> — {student.deregistration_reason}</span>}
            </li>
          )}
        {extra && row(qualName(extra.qualification_id), "Course 2", extra.group_id, extra.learning_mode, extra.id, true, extra)}
        {history.map((c) => (
          <li key={c.id} className="px-5 py-2 text-xs text-slate-500">
            Earlier: <span className="font-medium text-slate-700">{qualName(c.qualification_id)}</span> · {c.status === "completed" ? "completed" : "deregistered"}
            {c.ended_at && <> on {formatDate(c.ended_at)}</>}{c.end_reason && <> — {c.end_reason}</>}
          </li>
        ))}
      </ul>
      {isAdmin && registered && !extra && (
        <div className="border-t border-slate-100 px-5 py-3">
          {!adding ? (
            <Button size="sm" variant="outline" onClick={() => { setAdding(true); setNotice(""); setError(""); }}><Plus className="h-4 w-4" /> Add a second course</Button>
          ) : (
            <div className="grid gap-3 rounded-xl border border-brand-200 bg-brand-50/40 p-4 sm:grid-cols-2">
              <div className="font-semibold text-brand-900 sm:col-span-2">Add a second course for {fullName(student)}</div>
              <Field label="Second course" required>
                <Select value={add.qualification_id} onChange={(e) => setAdd({ ...add, qualification_id: e.target.value })}>
                  <option value="">Select…</option>
                  {quals.data?.filter((q) => q.id !== student.qualification_id).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </Select>
              </Field>
              <Field label="Class (optional)">
                <Select value={add.group_id} onChange={(e) => setAdd({ ...add, group_id: e.target.value })}>
                  <option value="">Not allocated yet</option>
                  {groups.data?.filter((g) => !add.qualification_id || g.qualification_id === add.qualification_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </Select>
              </Field>
              <Field label="Learning mode">
                <Select value={add.learning_mode} onChange={(e) => setAdd({ ...add, learning_mode: e.target.value })}>
                  <option value="">Same as the class</option>
                  {Object.entries(MODE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Who pays the school fees for this course?" required>
                <Select value={add.payer} onChange={(e) => setAdd({ ...add, payer: e.target.value as "learner" | "academy" })}>
                  <option value="learner">The learner pays</option>
                  <option value="academy">Funded by the academy (bursary – the academy pays)</option>
                </Select>
              </Field>
              {add.payer === "academy" && (
                <Field label="Note (optional)" className="sm:col-span-2"><Input value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} placeholder="e.g. Bursary from the academy for the second course" /></Field>
              )}
              <div className="flex gap-2 sm:col-span-2">
                <Button size="sm" variant="gold" disabled={busy} onClick={saveCourse}><GraduationCap className="h-4 w-4" /> {busy ? "Saving…" : "Add course"}</Button>
                <Button size="sm" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      )}
      {isAdmin && pending.length > 0 && (
        <div className="border-t border-slate-100 bg-gold-50/60 px-5 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-gold-800">Waiting for management approval</div>
          <ul className="mt-2 space-y-2">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <span className="font-semibold">{r.action === "delete" ? "Delete learner file" : r.action === "leave" ? "No longer a student" : `Deregister from ${r.course_label ?? "course"}`}</span>
                  <span className="text-slate-500"> · {r.reason} · {formatDate(r.requested_at)}</span>
                </span>
                {(r.requested_by === user?.id || isManagement) && (
                  <Button size="sm" variant="ghost" onClick={() => cancel(r)}>Cancel request</Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ApprovalDialog
        open={Boolean(target)}
        title="Deregister learner"
        description={<>Deregister <strong>{fullName(student)}</strong> ({student.student_number}) from <strong>{target?.label}</strong>. {isManagement ? "Type your management security code to confirm." : "Choose below whether a manager is on site."}</>}
        reasonLabel="Reason for deregistering"
        reasonRequired
        code={isManagement ? "required" : "optional"}
        confirmLabel="Deregister now"
        danger
        onClose={() => setTarget(null)}
        onSubmit={(input) => sendStudentAction(student, "deregister", input.reason, input.code, target?.courseId ?? null, (status) => {
          setNotice(status === "done" ? "The learner has been deregistered from this course." : "Sent to management for approval. Nothing changes until it is approved.");
          refresh();
        })}
      />
    </Card>
  );
}
