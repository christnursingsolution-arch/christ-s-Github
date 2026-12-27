import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Save } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useFacilitators, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { ManagerCodeChoice, ON_SITE_NEEDS_CODE } from "@/components/ApprovalDialog";
import { classFees } from "@/lib/classFees";
import type { Qualification } from "@/lib/types";
import { emptyOpeningFees, hasPaidBefore, hasPlan, openingFeesProblem, PaidBeforeFields, PlanFields, monthsOfPlan, saveFeePlan, savePaidBefore, type OpeningFeeValues } from "@/components/OpeningFees";
import type { Student } from "@/lib/types";
import { DISABILITY_OPTIONS, EMPLOYMENT_OPTIONS, formatDate, friendlyError, fromSaId, HOME_LANGUAGES, MODE_LABELS, POPULATION_GROUPS, SA_PROVINCES, STATUS_LABELS } from "@/lib/utils";

const EDITABLE_FIELDS = [
  "first_names", "surname", "id_number", "date_of_birth", "gender",
  "nationality", "home_language", "population_group", "disability", "employment_status", "email", "phone", "alternative_phone",
  "address_line1", "address_line2", "city", "province", "postal_code",
  "emergency_contact_name", "emergency_contact_relationship", "emergency_contact_phone",
  "qualification_id", "group_id", "facilitator_id", "learning_mode", "registration_date", "status", "notes",
] as const;
type FormValues = Record<(typeof EDITABLE_FIELDS)[number], string>;

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY: FormValues = Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, ""])) as FormValues;

export default function StudentForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const quals = useQualifications();
  const groups = useGroups();
  const facilitators = useFacilitators();
  const [values, setValues] = useState<FormValues>({ ...EMPTY, learning_mode: "face_to_face", status: "pending", registration_date: today() });
  const [saving, setSaving] = useState(false);
  // Existing (old) learner: no automatic messages until someone switches them on
  const [paused, setPaused] = useState(true);
  // Until someone ticks / unticks it, the tick follows the registration date:
  // learners registered in 2026 or earlier are existing learners (no emails).
  const [pausedTouched, setPausedTouched] = useState(false);
  // Student number: blank on a new learner = created automatically.
  const [studentNumber, setStudentNumber] = useState("");
  // Same person, second course (update 145): their other learner file(s), and the academy bursary tick.
  const [otherFiles, setOtherFiles] = useState<{ id: string; student_number: string; first_names: string; surname: string; qualification_id: string | null }[]>([]);
  const [academyPays, setAcademyPays] = useState(false);
  const [error, setError] = useState("");
  // Existing learner: their own monthly fee and what they already paid before the system.
  const isManagement = useAuth().hasRole("super_admin");
  const [fees, setFees] = useState<OpeningFeeValues>(emptyOpeningFees());
  const [feesTouched, setFeesTouched] = useState(false);
  const [feeCode, setFeeCode] = useState("");
  const [feeOnSite, setFeeOnSite] = useState(false);
  const setFee = (p: Partial<OpeningFeeValues>) => { setFeesTouched(true); setFees((f) => ({ ...f, ...p })); };

  // When may this learner be marked Completed? (needs update 071)
  const completeFrom = useQuery({
    queryKey: ["student-completion-date", id],
    enabled: isEdit,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("student_completion_date" as never, { _student_id: id } as never);
      return error ? null : ((data as string | null) ?? null);
    },
  });
  const completeTooEarly = Boolean(completeFrom.data && completeFrom.data.slice(0, 10) > new Date().toISOString().slice(0, 10));
  const existing = useQuery({
    queryKey: ["student", id],
    enabled: isEdit,
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").eq("id", id!).single();
      if (error) throw error;
      return data as Student;
    },
  });

  useEffect(() => {
    if (existing.data) {
      const s = existing.data as unknown as Record<string, unknown>;
      setValues(Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, (s[f] as string | null) ?? ""])) as FormValues);
      setStudentNumber(existing.data.student_number ?? "");
    }
  }, [existing.data]);

  const set = (field: keyof FormValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [field]: e.target.value }));
  useEffect(() => {
    if (!isEdit && !pausedTouched) setPaused(!values.registration_date || Number(values.registration_date.slice(0, 4)) <= 2026);
  }, [values.registration_date, isEdit, pausedTouched]);

  // The class's fees (or else the course's) are filled in as a start; the office can change them.
  useEffect(() => {
    if (isEdit || feesTouched) return;
    const q = quals.data?.find((x) => x.id === values.qualification_id) ?? null;
    const g = groups.data?.find((x) => x.id === values.group_id) ?? null;
    const fees = q || g ? ({ ...q, ...classFees(q, g) } as Qualification) : null;
    setFees((f) => ({ ...emptyOpeningFees(fees), firstMonth: values.registration_date ? values.registration_date.slice(0, 7) : f.firstMonth }));
  }, [values.qualification_id, values.group_id, values.registration_date, quals.data, groups.data, isEdit, feesTouched]);

  function onIdNumberBlur() {
    const idn = values.id_number.replace(/[\s-]/g, "").toUpperCase();
    if (!isEdit && idn.length >= 6) {
      void supabase.from("students").select("id, student_number, first_names, surname, qualification_id, id_number")
        .ilike("id_number", `%${idn.slice(-6)}%`).limit(20)
        .then(({ data }) => setOtherFiles(((data ?? []) as (typeof otherFiles[number] & { id_number: string | null })[])
          .filter((x) => String(x.id_number ?? "").replace(/[\s-]/g, "").toUpperCase() === idn)));
    } else setOtherFiles([]);
    const { dob, gender, nationality } = fromSaId(values.id_number.trim());
    setValues((v) => ({ ...v, date_of_birth: v.date_of_birth || dob || "", gender: v.gender || gender || "", nationality: v.nationality || nationality || "" }));
  }

  function onGroupChange(groupId: string) {
    const g = groups.data?.find((x) => x.id === groupId);
    setValues((v) => ({
      ...v,
      group_id: groupId,
      qualification_id: g?.qualification_id ?? v.qualification_id,
      facilitator_id: g?.facilitator_id ?? v.facilitator_id,
      learning_mode: g?.learning_mode ?? v.learning_mode,
    }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    // Empty strings become NULL so optional fields stay blank in the database.
    const payload: Record<string, unknown> = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim() === "" ? null : v.trim()]));
    if (!isEdit && paused) payload.messages_paused = true;
    const sn = studentNumber.trim().toUpperCase().replace(/\s+/g, "");
    if (isEdit && !sn) { setSaving(false); return setError("The student number cannot be empty."); }
    if (sn && !/^[A-Z0-9/-]{3,20}$/.test(sn)) { setSaving(false); return setError("A student number may only have letters, numbers, - and / (3 to 20 characters)."); }
    if (sn) payload.student_number = sn;
    const withFees = !isEdit && paused;
    if (withFees) {
      const problem = openingFeesProblem(fees);
      if (problem) { setSaving(false); return setError(problem); }
      if (hasPaidBefore(fees) && isManagement && !feeCode) { setSaving(false); return setError("Type your management security code for the payments already made (or leave those amounts empty)."); }
      if (hasPaidBefore(fees) && !isManagement && feeOnSite && !feeCode) { setSaving(false); return setError(ON_SITE_NEEDS_CODE); }
    }
    try {
      const query = isEdit
        ? supabase.from("students").update(payload as never).eq("id", id!).select("id").single()
        : supabase.from("students").insert(payload as never).select("id").single();
      const { data, error } = await query;
      if (error) throw error;
      if (!isEdit && academyPays) {
        const { error: ae } = await supabase.from("students").update({ academy_funded: true, academy_funded_note: otherFiles.length ? "Second course – paid by the academy" : "Paid by the academy", academy_funded_since: today() } as never).eq("id", data.id);
        if (ae) window.alert(`The learner was registered, but the academy bursary could not be marked (${/academy_funded/.test(ae.message) ? "run update 144 first" : friendlyError(ae)}). Mark it on their file under Tuition fees.`);
      }
      if (withFees) {
        // The learner is saved; now their fees. A problem here is shown, but the learner stays registered.
        const notes: string[] = [];
        if (hasPlan(fees)) { const e = await saveFeePlan(data.id, fees); if (e) notes.push(`The payment plan was not saved: ${e}. Set it up on the learner's file under Tuition fees.`); }
        if (hasPaidBefore(fees)) {
          const r = await savePaidBefore(data.id, fees, feeCode);
          notes.push(r.ok ? r.message : `The payments made before the system were not saved: ${r.message} You can enter them on the learner's file under Tuition fees → Payments before the system.`);
        }
        ["fee_schedule", "fee_accounts", "payments", "approvals"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
        if (notes.length) window.alert(`The learner was registered.\n\n${notes.join("\n\n")}`);
      }
      await queryClient.invalidateQueries({ queryKey: ["students"] });
      await queryClient.invalidateQueries({ queryKey: ["student", data.id] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
      navigate(`/students/${data.id}`);
    } catch (err) {
      const m = String((err as Error)?.message);
      setError(/messages_paused/.test(m) ? "Run database update 055 in Supabase first (see the README), or untick “Existing learner”."
        : /enum student_status: "deregistered"/.test(m) ? "Run database update 071 in Supabase first (see the README), then save again."
        : /student_number/.test(m) && /duplicate|unique/i.test(m) ? `Student number ${sn} is already used by another learner. Please choose a different number.`
        : friendlyError(err));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSaving(false);
    }
  }

  if (isEdit && existing.isLoading) return <Spinner />;

  return (
    <form onSubmit={submit}>
      <PageHeader
        title={isEdit ? "Edit learner" : "Register a new learner"}
        description={isEdit ? existing.data?.student_number : "A student number and document checklist are created automatically."}
        actions={
          <>
            <Link to={isEdit ? `/students/${id}` : "/students"}><Button type="button" variant="outline"><ArrowLeft className="h-4 w-4" /> Cancel</Button></Link>
            <Button type="submit" variant="gold" loading={saving}><Save className="h-4 w-4" /> {isEdit ? "Save changes" : "Register learner"}</Button>
          </>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="space-y-6">
        <Card>
          <CardHeader title="Personal details" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Student number" required={isEdit} hint={isEdit ? "Change it only if needed, e.g. to keep a learner's old number. It must not be used by anyone else." : "Leave empty to create one automatically, or type the learner's existing number."}>
              <Input value={studentNumber} onChange={(e) => setStudentNumber(e.target.value)} placeholder={isEdit ? "" : "Automatic"} className="font-mono" />
            </Field>
            <Field label="First name(s)" required><Input value={values.first_names} onChange={set("first_names")} required capitalize /></Field>
            <Field label="Surname" required><Input value={values.surname} onChange={set("surname")} required capitalize /></Field>
            <Field label="ID / passport number" hint="A SA ID number fills in date of birth and gender.">
              <Input value={values.id_number} onChange={set("id_number")} onBlur={onIdNumberBlur} />
            </Field>
            <Field label="Date of birth"><Input type="date" value={values.date_of_birth} onChange={set("date_of_birth")} /></Field>
            <Field label="Gender">
              <Select value={values.gender} onChange={set("gender")}>
                <option value="">Select…</option>
                <option>Female</option><option>Male</option><option>Other</option>
              </Select>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Learner details for QCTO records" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Nationality"><Input value={values.nationality} onChange={set("nationality")} placeholder="e.g. South African" /></Field>
            <Field label="Home language">
              <Select value={values.home_language} onChange={set("home_language")}>
                <option value="">Select…</option>
                {HOME_LANGUAGES.map((o) => <option key={o}>{o}</option>)}
              </Select>
            </Field>
            <Field label="Population group">
              <Select value={values.population_group} onChange={set("population_group")}>
                <option value="">Select…</option>
                {POPULATION_GROUPS.map((o) => <option key={o}>{o}</option>)}
              </Select>
            </Field>
            <Field label="Disability">
              <Select value={values.disability} onChange={set("disability")}>
                <option value="">Select…</option>
                {DISABILITY_OPTIONS.map((o) => <option key={o}>{o}</option>)}
              </Select>
            </Field>
            <Field label="Employment status">
              <Select value={values.employment_status} onChange={set("employment_status")}>
                <option value="">Select…</option>
                {EMPLOYMENT_OPTIONS.map((o) => <option key={o}>{o}</option>)}
              </Select>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Contact details" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Cellphone number"><Input type="tel" value={values.phone} onChange={set("phone")} /></Field>
            <Field label="Alternative number"><Input type="tel" value={values.alternative_phone} onChange={set("alternative_phone")} /></Field>
            <Field label="Email address"><Input type="email" value={values.email} onChange={set("email")} /></Field>
            <Field label="Street address" className="sm:col-span-2"><Input value={values.address_line1} onChange={set("address_line1")} capitalize /></Field>
            <Field label="Suburb"><Input value={values.address_line2} onChange={set("address_line2")} capitalize /></Field>
            <Field label="City / town"><Input value={values.city} onChange={set("city")} capitalize /></Field>
            <Field label="Province">
              <Select value={values.province} onChange={set("province")}>
                <option value="">Select…</option>
                {SA_PROVINCES.map((p) => <option key={p}>{p}</option>)}
              </Select>
            </Field>
            <Field label="Postal code"><Input value={values.postal_code} onChange={set("postal_code")} /></Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Emergency contact" />
          <div className="grid gap-4 p-5 sm:grid-cols-3">
            <Field label="Full name"><Input value={values.emergency_contact_name} onChange={set("emergency_contact_name")} capitalize /></Field>
            <Field label="Relationship"><Input value={values.emergency_contact_relationship} onChange={set("emergency_contact_relationship")} placeholder="e.g. Mother" /></Field>
            <Field label="Phone number"><Input type="tel" value={values.emergency_contact_phone} onChange={set("emergency_contact_phone")} /></Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Enrolment" description="Choosing a group fills in its qualification, facilitator and learning mode." />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Group / cohort">
              <Select value={values.group_id} onChange={(e) => onGroupChange(e.target.value)}>
                <option value="">Not allocated</option>
                {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            <Field label="Qualification / course">
              <Select value={values.qualification_id} onChange={set("qualification_id")}>
                <option value="">Select…</option>
                {quals.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
              </Select>
            </Field>
            <Field label="Facilitator">
              <Select value={values.facilitator_id} onChange={set("facilitator_id")}>
                <option value="">Not allocated</option>
                {facilitators.data?.map((f) => <option key={f.id} value={f.id}>{f.full_name || f.email}</option>)}
              </Select>
            </Field>
            <Field label="Learning mode" required>
              <Select value={values.learning_mode} onChange={set("learning_mode")} required>
                {Object.entries(MODE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Registration date" required><Input type="date" value={values.registration_date} onChange={set("registration_date")} required /></Field>
            <Field label="Status" required hint={completeTooEarly && values.status !== "completed"
              ? `Completed can be chosen from ${formatDate(completeFrom.data!)}, when the course has run its full duration. To deregister, use the learner's file.`
              : "Completed is only possible once the course has run its full duration. To deregister a learner, use Deregister on their file (management must approve)."}>
              <Select value={values.status} onChange={set("status")} required>
                {/* Deregistering needs management approval: use "Deregister" on the learner file. */}
                {Object.entries(STATUS_LABELS).filter(([v]) => v !== "withdrawn" || values.status === "withdrawn").map(([v, l]) => (
                  <option key={v} value={v} disabled={v === "completed" && completeTooEarly && values.status !== "completed"}>
                    {l}{v === "completed" && completeTooEarly && values.status !== "completed" ? ` (from ${formatDate(completeFrom.data!)})` : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea value={values.notes} onChange={set("notes")} /></Field>
            {!isEdit && otherFiles.length > 0 && (
              <div className="rounded-xl border border-gold-400 bg-gold-50 p-4 text-sm sm:col-span-2 lg:col-span-3">
                <div className="font-semibold text-brand-900">This person already has a learner file:</div>
                <ul className="mt-1 list-disc pl-5">
                  {otherFiles.map((f) => (
                    <li key={f.id}>{f.first_names} {f.surname} ({f.student_number}) – {quals.data?.find((q) => q.id === f.qualification_id)?.title ?? "no course"}</li>
                  ))}
                </ul>
                <p className="mt-1 text-slate-700">You can register them again <strong>for a different course</strong> (e.g. two courses at once). The same course twice is not possible.</p>
                {otherFiles.some((f) => f.qualification_id && f.qualification_id === values.qualification_id) && (
                  <p className="mt-1 font-semibold text-red-700">They already have a file for this course – choose the other course.</p>
                )}
              </div>
            )}
            {!isEdit && (
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm sm:col-span-2 lg:col-span-3 ${academyPays ? "border-green-400 bg-green-50" : "border-slate-200"}`}>
                <input type="checkbox" checked={academyPays} onChange={(e) => setAcademyPays(e.target.checked)} className="mt-0.5 h-5 w-5 rounded accent-brand-700" />
                <span>
                  <span className="block font-semibold text-brand-900">Academy bursary – the academy pays the school fees for this course</span>
                  <span className="text-slate-600">Their school fees are not counted in fees expected, outstanding, arrears or money received, and they get no payment reminders.</span>
                </span>
              </label>
            )}
            {!isEdit && (
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm sm:col-span-2 lg:col-span-3 ${paused ? "border-gold-400 bg-gold-50" : "border-slate-200"}`}>
                <input type="checkbox" checked={paused} onChange={(e) => { setPausedTouched(true); setPaused(e.target.checked); }} className="mt-0.5 h-5 w-5 rounded accent-brand-700" />
                <span>
                  <span className="block font-semibold text-brand-900">Existing learner – send no emails or SMS{!pausedTouched && paused ? " (ticked because the registration date is in 2026 or earlier)" : ""}</span>
                  <span className="text-slate-600">For a learner who was already with us before the system. They get no payment reminders, birthday wishes, timetable or uniform emails and no bulk SMS until you switch messages on (on their file, or for many learners at once in Student Management).</span>
                  {!paused && <span className="mt-1 block font-medium text-brand-800">New learner: no email is sent when you save. To send the “accepted and enrolled” email, open their file and press “Send acceptance email” under “Emails sent”.</span>}
                </span>
              </label>
            )}
          </div>
        </Card>

        {!isEdit && paused && (
          <Card>
            <CardHeader title="Fees – existing learner"
              description="For a learner who was already with us: type their own monthly fee (it may differ from the course) and what they already paid before the system. Leave empty to set it up later on their file." />
            <div className="space-y-5 p-5">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-800">Payment plan</h3>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><PlanFields v={fees} set={setFee} /></div>
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-800">Already paid before the system</h3>
                <PaidBeforeFields v={fees} set={setFee} months={monthsOfPlan(fees)} />
                {hasPaidBefore(fees) && (
                  <div className="mt-4">
                    <ManagerCodeChoice management={isManagement} onSite={feeOnSite} onSiteChange={setFeeOnSite} code={feeCode} onCodeChange={setFeeCode}
                      sendLabel="The learner is registered now and these old payments go to Management to approve on their Approvals page." />
                  </div>
                )}
              </div>
            </div>
          </Card>
        )}
      </div>

      <div className="mt-6 flex justify-end">
        <Button type="submit" variant="gold" loading={saving}><Save className="h-4 w-4" /> {isEdit ? "Save changes" : "Register learner"}</Button>
      </div>
    </form>
  );
}
