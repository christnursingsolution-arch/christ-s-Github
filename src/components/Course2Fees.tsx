import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select } from "@/components/ui";
import { useStudentCourses } from "@/components/CoursesPanel";
import { useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { StudentCourse } from "@/lib/types";
import { formatRand, friendlyError } from "@/lib/utils";

/** Course 2's payment plan (update 149), kept on the student_courses row. */
export type Course2 = StudentCourse & {
  fee_plan?: "full" | "monthly" | null; total_amount?: number | null; monthly_amount?: number | null; months?: number | null; first_month?: string | null;
};

/** The learner's active second course, if any, and its name. */
export function useCourse2(studentId: string) {
  const courses = useStudentCourses(studentId);
  const quals = useQualifications();
  const c = courses.data?.find((x) => x.status === "active") as Course2 | undefined;
  return { course: c, name: c ? quals.data?.find((q) => q.id === c.qualification_id)?.title ?? "Second course" : "" };
}

const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-ZA", { month: "long", year: "numeric" });

/** Course 2 – choose: monthly payments, full tuition fee, or funded by the academy. */
export function Course2PlanForm({ course, name, onDone }: { course: Course2; name: string; onDone: () => void }) {
  const qc = useQueryClient();
  const quals = useQualifications();
  const q = quals.data?.find((x) => x.id === course.qualification_id);
  const [type, setType] = useState<"monthly" | "full" | "academy">(course.academy_funded ? "academy" : course.fee_plan ?? (Number(q?.monthly_fee) > 0 ? "monthly" : "full"));
  const [total, setTotal] = useState(String(course.total_amount ?? q?.course_fee ?? ""));
  const [monthly, setMonthly] = useState(String(course.monthly_amount ?? q?.monthly_fee ?? ""));
  const [months, setMonths] = useState(String(course.months ?? q?.monthly_payments ?? ""));
  const [first, setFirst] = useState(course.first_month?.slice(0, 7) ?? new Date().toISOString().slice(0, 7));
  const [note, setNote] = useState(course.funding_note ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    setSaving(true);
    const row = type === "academy"
      ? { academy_funded: true, funding_note: note.trim() || "Funded by the academy" }
      : {
          academy_funded: false, fee_plan: type, first_month: `${first}-01`,
          total_amount: type === "full" ? Number(total || 0) : Number(monthly || 0) * Number(months || 0),
          monthly_amount: type === "monthly" ? Number(monthly || 0) : null,
          months: type === "monthly" ? Number(months || 0) || null : null,
        };
    const { error: e } = await supabase.from("student_courses").update(row as never).eq("id", course.id);
    setSaving(false);
    if (e) return setError(/fee_plan|academy_funded|total_amount|first_month/.test(e.message) ? "Run database update 149 in Supabase first." : friendlyError(e));
    qc.invalidateQueries({ queryKey: ["student-courses", course.student_id] });
    onDone();
  }

  async function removePlan() {
    if (!confirm(`Remove the payment plan of course 2 (${name})? Nothing will be owed for course 2 until you set up a new plan. Payments already captured are kept.`)) return;
    setSaving(true);
    const { error: e } = await supabase.from("student_courses").update({ fee_plan: null, total_amount: null, monthly_amount: null, months: null, first_month: null, academy_funded: false, funding_note: null } as never).eq("id", course.id);
    setSaving(false);
    if (e) return setError(friendlyError(e));
    qc.invalidateQueries({ queryKey: ["student-courses", course.student_id] });
    onDone();
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={`Payment plan for course 2: ${name}`} required className="sm:col-span-2">
        <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="monthly">Monthly payments</option>
          <option value="full">Full tuition fee</option>
          <option value="academy">Funded by the academy (bursary – the academy pays)</option>
        </Select>
      </Field>
      {type === "academy" ? (
        <div className="space-y-2 sm:col-span-2">
          <Alert tone="green">The academy pays this course. Nothing is owed for course 2.</Alert>
          <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bursary from the academy for the second course" /></Field>
        </div>
      ) : type === "full" ? (
        <Field label="Full tuition fee (R)" required><Input type="number" min={0} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
      ) : (
        <>
          <Field label="Monthly fee (R)" required><Input type="number" min={1} step="0.01" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field>
          <Field label="Number of months" required><Input type="number" min={1} max={60} value={months} onChange={(e) => setMonths(e.target.value)} /></Field>
        </>
      )}
      {type !== "academy" && (
        <Field label="First payment month" required><Input type="month" value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
      )}
      {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button variant="gold" loading={saving} onClick={save}>Save plan</Button>
        <Button variant="outline" onClick={onDone}>Cancel</Button>
        {(course.fee_plan || course.academy_funded) && (
          <Button variant="outline" className="ml-auto border-red-300 text-red-700 hover:bg-red-50" disabled={saving} onClick={removePlan}><Trash2 className="h-4 w-4" /> Remove plan</Button>
        )}
      </div>
    </div>
  );
}

/** Course 2 summary on the learner's Tuition fees: plan, paid (payments marked "Course 2"), still to pay. */
export function Course2Summary({ course, name, editable = false }: { course: Course2; name: string; editable?: boolean }) {
  const qc = useQueryClient();
  async function remove() {
    if (!confirm(`Remove the saved payment plan of course 2 (${name})? Nothing will be owed for course 2 until you set up a new plan. Payments already captured are kept.`)) return;
    const { error } = await supabase.from("student_courses").update({ fee_plan: null, total_amount: null, monthly_amount: null, months: null, first_month: null, academy_funded: false, funding_note: null } as never).eq("id", course.id);
    if (error) return alert(friendlyError(error));
    qc.invalidateQueries({ queryKey: ["student-courses", course.student_id] });
  }
  const paid = useQuery({
    queryKey: ["course2-paid", course.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("amount, method").eq("student_course_id", course.id).eq("category", "tuition");
      if (error) return null; // update 146 not run yet
      return (data as { amount: number; method: string }[]).reduce((s, p) => s + Number(p.amount), 0);
    },
  });
  const total = Number(course.total_amount ?? 0);
  const left = Math.max(0, Math.round((total - Number(paid.data ?? 0)) * 100) / 100);
  return (
    <div className="border-t border-slate-100 p-5">
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-brand-900">
        Course 2: {name} <Badge tone="blue">Course 2</Badge>
        {course.academy_funded && <Badge tone="green">Funded by the academy</Badge>}
        {editable && (course.fee_plan || course.academy_funded) && (
          <Button size="sm" variant="outline" className="ml-auto border-red-300 text-red-700 hover:bg-red-50" onClick={remove}><Trash2 className="h-3.5 w-3.5" /> Remove plan</Button>
        )}
      </div>
      {course.academy_funded ? (
        <p className="mt-1 text-sm text-slate-600">Nothing to pay – the academy funds this course.{course.funding_note ? ` ${course.funding_note}.` : ""}</p>
      ) : !course.fee_plan ? (
        <p className="mt-1 text-sm text-slate-500">No payment plan for course 2 yet – press “Change plan” above and choose course 2.</p>
      ) : (
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-brand-50 p-3"><div className="text-xs text-slate-500">Plan</div>
            <div className="font-bold text-brand-900">{course.fee_plan === "monthly" ? `${formatRand(course.monthly_amount)} × ${course.months} months` : `Full fee ${formatRand(total)}`}</div>
            {course.first_month && <div className="text-xs text-slate-600">From {monthName(course.first_month.slice(0, 7))}</div>}</div>
          <div className="rounded-xl bg-brand-50 p-3"><div className="text-xs text-slate-500">Paid for course 2</div><div className="font-bold text-brand-900">{formatRand(paid.data ?? 0)}</div></div>
          <div className={left > 0 ? "rounded-xl bg-gold-100 p-3" : "rounded-xl bg-brand-50 p-3"}><div className="text-xs text-slate-500">Still to pay for course 2</div><div className="font-bold text-brand-900">{left > 0 ? formatRand(left) : "Fully paid"}</div></div>
        </div>
      )}
    </div>
  );
}
