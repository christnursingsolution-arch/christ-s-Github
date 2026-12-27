import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LearnerGroup, Student } from "@/lib/types";
import { friendlyError } from "@/lib/utils";

/** Update 157: course not started yet (e.g. 2027 intake) = hidden from the Facilitator Portal. */
async function setStarted(groupId: string | null, studentId: string | null, started: boolean) {
  const { error } = await supabase.rpc("set_course_started" as never, { _group_id: groupId, _student_id: studentId, _started: started } as never);
  if (!error) return null;
  return /set_course_started/.test(error.message) ? "Run database update 157 in Supabase first." : friendlyError(error);
}

/** Settings → Classes & intakes: per class. */
export function ClassStartedControl({ group }: { group: LearnerGroup }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const g = group as LearnerGroup & { not_started?: boolean };
  if (g.not_started === undefined) return null;
  async function go(started: boolean) {
    if (!confirm(started
      ? `Course started for "${g.name}"?\n\nThe lecturer will now see this class and its learners (registers, marks, learner files).`
      : `Mark "${g.name}" as not started?\n\nThe class and its learners will be hidden from the Facilitator Portal until you press "Course started".`)) return;
    setBusy(true);
    const problem = await setStarted(g.id, null, started);
    setBusy(false);
    if (problem) return alert(problem);
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["learner_groups"] });
    qc.invalidateQueries({ queryKey: ["students"] });
  }
  return g.not_started
    ? <Button size="sm" variant="gold" disabled={busy} onClick={() => go(true)} title="The lecturer cannot see this class yet"><PlayCircle className="h-3.5 w-3.5" /> Course started</Button>
    : <Button size="sm" variant="outline" disabled={busy} onClick={() => go(false)} title="Hide this class and its learners from the lecturer until the course starts"><EyeOff className="h-3.5 w-3.5" /> Not started yet</Button>;
}

export function NotStartedBadge({ group }: { group: LearnerGroup }) {
  return (group as LearnerGroup & { not_started?: boolean }).not_started
    ? <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700"><EyeOff className="h-3 w-3" /> Not started – hidden from lecturers</span>
    : null;
}

/** Learner file (Management / Admin): the learner's course has not started yet. */
export function LearnerStartedBar({ student }: { student: Student }) {
  const s = student as Student & { not_started?: boolean };
  const groups = useGroups();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (s.not_started === undefined) return null;
  const cls = groups.data?.find((g) => g.id === s.group_id) as (LearnerGroup & { not_started?: boolean }) | undefined;
  const classWaiting = Boolean(cls?.not_started);
  async function go(started: boolean) {
    setBusy(true);
    const problem = await setStarted(null, s.id, started);
    setBusy(false);
    if (problem) return alert(problem);
    qc.invalidateQueries({ queryKey: ["student", s.id] });
    qc.invalidateQueries({ queryKey: ["students"] });
  }
  if (!s.not_started && !classWaiting) {
    return (
      <div className="-mt-2 mb-3 text-right">
        <button className="text-xs text-slate-500 hover:text-red-700 hover:underline" disabled={busy} onClick={() => { if (confirm("Hide this learner from the lecturer until their course starts?")) void go(false); }}>
          Course not started yet? Hide from lecturer
        </button>
      </div>
    );
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
      <EyeOff className="h-5 w-5 shrink-0 text-red-600" />
      <span className="min-w-0 flex-1">
        <strong>Course not started yet – hidden from the lecturer.</strong>{" "}
        {classWaiting
          ? <>Their class <strong>{cls?.name}</strong> has not started: press “Course started” on the class (Settings → Classes &amp; intakes) to show the whole class.</>
          : <>The lecturer cannot see this learner (no file, registers or marks) until you press “Course started”.</>}
      </span>
      {!classWaiting && <Button size="sm" variant="gold" disabled={busy} onClick={() => go(true)}><PlayCircle className="h-4 w-4" /> Course started</Button>}
    </div>
  );
}
