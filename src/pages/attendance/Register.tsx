import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck, Save, Trash2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useFacilitators, useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { fetchClassLearners } from "@/lib/classLearners";
import type { AttendanceRecord, AttendanceStatus, ClassSession, ModuleTopic, Student, TimetableSlot } from "@/lib/types";
import { localToday } from "./DayReport";
import { ATTENDANCE_LABELS, cn, formatDate, formatHours, friendlyError, shortTime, moduleLabel } from "@/lib/utils";

interface Mark { status: AttendanceStatus; arrival: string; departure: string; notes: string }
const STATUSES: AttendanceStatus[] = ["present", "late", "absent", "excused"];
const STATUS_STYLE: Record<AttendanceStatus, string> = {
  present: "bg-brand-700 text-white border-brand-700",
  late: "bg-gold-400 text-brand-950 border-gold-400",
  absent: "bg-red-600 text-white border-red-600",
  excused: "bg-slate-500 text-white border-slate-500",
};

function hoursFor(m: Mark, start: string, end: string) {
  if (m.status === "absent" || m.status === "excused") return 0;
  const toMin = (t: string) => { const [h, mm] = t.split(":").map(Number); return h * 60 + mm; };
  const from = m.arrival || start, to = m.departure || end;
  if (!from || !to) return 0;
  return Math.max(0, (toMin(to) - toMin(from)) / 60);
}

const today = localToday;
/** 1 = Monday … 7 = Sunday, as the timetable stores it. */
const weekday = (iso: string) => { const d = new Date(`${iso}T12:00:00`).getDay(); return d === 0 ? 7 : d; };
const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => aStart < bEnd && bStart < aEnd;

export default function Register() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin, session: auth, actingUserId } = useAuth();
  const groups = useTeachingGroups();
  const facilitators = useFacilitators();

  // "Take register" from the timetable passes the class, module, times and venue.
  const [params] = useSearchParams();
  const [form, setForm] = useState({
    group_id: params.get("group") ?? "", module_id: params.get("module") ?? "", facilitator_id: "", session_date: today(),
    start_time: params.get("start") || "08:00", end_time: params.get("end") || "16:00", venue: params.get("venue") ?? "", content_covered: "",
    session_type: "", second_module_id: "", file_required: false, file_note: "",
  });
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const existing = useQuery({
    queryKey: ["class_session", id],
    enabled: !isNew,
    queryFn: async () => {
      const [{ data: s, error }, { data: att }, { data: tops }] = await Promise.all([
        supabase.from("class_sessions").select("*").eq("id", id!).single(),
        supabase.from("attendance").select("*").eq("session_id", id!),
        supabase.from("session_topics").select("topic_id").eq("session_id", id!),
      ]);
      if (error) throw error;
      return { session: s as ClassSession, attendance: (att ?? []) as AttendanceRecord[], topics: (tops ?? []).map((t) => t.topic_id as string) };
    },
  });

  useEffect(() => {
    if (!existing.data) return;
    const s = existing.data.session;
    setForm({
      group_id: s.group_id, module_id: s.module_id ?? "", facilitator_id: s.facilitator_id ?? "", session_date: s.session_date,
      start_time: shortTime(s.start_time), end_time: shortTime(s.end_time), venue: s.venue ?? "", content_covered: s.content_covered ?? "",
      session_type: s.session_type ?? "", second_module_id: s.second_module_id ?? "",
      file_required: Boolean((s as { file_required?: boolean }).file_required), file_note: (s as { file_note?: string | null }).file_note ?? "",
    });
    setTopicIds(existing.data.topics);
    setMarks(Object.fromEntries(existing.data.attendance.map((a) => [a.student_id, {
      status: a.status, arrival: shortTime(a.arrival_time), departure: shortTime(a.departure_time), notes: a.notes ?? "",
    }])));
  }, [existing.data]);

  const group = groups.data?.find((g) => g.id === form.group_id);
  const modules = useModules(group?.qualification_id ?? null);

  // Modules this user may record: all for admins; allocated modules (or all, if they are the group facilitator) for facilitators.
  const moduleOptions = useMemo(() => {
    const list = (modules.data ?? []).filter((m) => m.is_active);
    if (isAdmin || !group || group.facilitator_id === actingUserId) return list;
    return list.filter((m) => groups.allocations?.some((a) => a.group_id === group.id && a.module_id === m.id && a.facilitator_id === actingUserId));
  }, [modules.data, isAdmin, group, groups.allocations, auth]);
  const practicalOptions = moduleOptions.filter((m) => m.module_type !== "knowledge");
  const firstOptions = form.session_type === "knowledge" || form.session_type === "both"
    ? moduleOptions.filter((m) => m.module_type === "knowledge")
    : form.session_type === "practical" ? practicalOptions : moduleOptions;

  const learners = useQuery({
    queryKey: ["group-learners", form.group_id],
    enabled: Boolean(form.group_id),
    queryFn: async () => {
      return fetchClassLearners<Student>(form.group_id);
    },
  });

  const topics = useQuery({
    queryKey: ["module_topics", form.module_id],
    enabled: Boolean(form.module_id),
    queryFn: async () => {
      const { data, error } = await supabase.from("module_topics").select("*").eq("module_id", form.module_id).order("sort_order");
      if (error) throw error;
      return data as ModuleTopic[];
    },
  });

  // The class's timetable periods on the chosen day.
  const periods = useQuery({
    queryKey: ["register-periods", form.group_id, form.session_date],
    enabled: Boolean(form.group_id && form.session_date),
    queryFn: async () => {
      const { data, error } = await supabase.from("timetable_slots").select("*").eq("group_id", form.group_id)
        .eq("day_of_week", weekday(form.session_date)).order("start_time");
      if (error) throw error;
      return (data as TimetableSlot[]).filter((t) => (!t.valid_from || t.valid_from <= form.session_date) && (!t.valid_to || t.valid_to >= form.session_date));
    },
  });

  // Registers already taken for this class on this day (one register per period).
  const sameDay = useQuery({
    queryKey: ["class_sessions", "same-day", form.group_id, form.session_date],
    enabled: Boolean(form.group_id && form.session_date),
    queryFn: async () => {
      const { data, error } = await supabase.from("class_sessions").select("id, module_id, start_time, end_time, status")
        .eq("group_id", form.group_id).eq("session_date", form.session_date).order("start_time");
      if (error) throw error;
      return (data as { id: string; module_id: string | null; start_time: string; end_time: string; status?: string | null }[])
        .filter((s) => s.id !== id && s.status !== "cancelled");
    },
  });
  const clash = (sameDay.data ?? []).find((s) => overlaps(form.start_time, form.end_time, shortTime(s.start_time), shortTime(s.end_time)));
  const takenFor = (start: string, end: string) => (sameDay.data ?? []).find((s) => overlaps(start, end, shortTime(s.start_time), shortTime(s.end_time)));
  function choosePeriod(t: TimetableSlot) {
    setForm((f) => ({ ...f, start_time: shortTime(t.start_time), end_time: shortTime(t.end_time), module_id: t.module_id ?? f.module_id,
      venue: t.venue ?? f.venue, facilitator_id: isAdmin && t.facilitator_id ? t.facilitator_id : f.facilitator_id }));
    if (t.module_id && t.module_id !== form.module_id) setTopicIds([]);
  }

  // A new register starts on the day's first period that has no register yet.
  const autoPicked = useRef("");
  useEffect(() => {
    const key = `${form.group_id}|${form.session_date}`;
    if (!isNew || params.get("start") || !periods.data || !sameDay.data || autoPicked.current === key) return;
    autoPicked.current = key;
    const free = periods.data.find((t) => !takenFor(shortTime(t.start_time), shortTime(t.end_time)));
    if (free) choosePeriod(free);
  }, [periods.data, sameDay.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // New register: everyone starts as present.
  useEffect(() => {
    if (!learners.data) return;
    setMarks((prev) => {
      const next = { ...prev };
      for (const s of learners.data) if (!next[s.id]) next[s.id] = { status: "present", arrival: "", departure: "", notes: "" };
      return next;
    });
  }, [learners.data]);

  // Default facilitator when an admin picks a group/module.
  useEffect(() => {
    if (!isAdmin || !isNew || !group) return;
    const allocated = groups.allocations?.find((a) => a.group_id === group.id && a.module_id === form.module_id)?.facilitator_id;
    setForm((f) => ({ ...f, facilitator_id: allocated ?? group.facilitator_id ?? f.facilitator_id }));
  }, [isAdmin, isNew, group, form.module_id, groups.allocations]);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const mark = (studentId: string, patch: Partial<Mark>) => setMarks((m) => ({ ...m, [studentId]: { ...m[studentId], ...patch } }));
  // Only learners who had started by the day of this register (registration date on or before it).
  // Learners already recorded on this register stay on it.
  const recorded = new Set((existing.data?.attendance ?? []).map((a) => a.student_id));
  const startedBy = (l: Student) => !l.registration_date || l.registration_date <= form.session_date || recorded.has(l.id);
  const roster = (learners.data ?? []).filter(startedBy);
  const notYet = (learners.data ?? []).filter((l) => !startedBy(l));
  const [find, setFind] = useState("");
  const needle = find.trim().toLowerCase();
  const shown = needle ? roster.filter((l) => `${l.first_names} ${l.surname} ${l.surname} ${l.first_names} ${l.student_number ?? ""}`.toLowerCase().includes(needle)) : roster;
  const totals = STATUSES.map((s) => [s, roster.filter((l) => marks[l.id]?.status === s).length] as const);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (form.end_time <= form.start_time) return setError("The end time must be after the start time.");
    if (form.session_type === "both" && form.module_id && !form.second_module_id) return setError("You chose “Both”: choose the practical module too.");
    if (!form.module_id && !form.content_covered.trim()) return setError("Choose the module / curriculum code, or type what was covered in this class.");
    if (clash) return setError(`A register for this class was already taken for this period (${shortTime(clash.start_time)}–${shortTime(clash.end_time)}). Only one register per period: open that register to change it.`);
    setSaving(true);
    try {
      const payload = {
        group_id: form.group_id, module_id: form.module_id || null, session_date: form.session_date,
        start_time: form.start_time, end_time: form.end_time, venue: form.venue.trim() || null, content_covered: form.content_covered.trim() || null,
        ...(isAdmin ? { facilitator_id: form.facilitator_id || null } : {}),
        // Update 119: knowledge / practical / both (sent only when chosen, so registers still save before the update).
        ...(form.session_type ? { session_type: form.session_type, second_module_id: form.session_type === "both" ? form.second_module_id || null : null } : {}),
      };
      // Before update 119: save without the class type, and put the practical module in "What we did".
      const pm = moduleOptions.find((m) => m.id === form.second_module_id);
      const oldPayload = {
        ...payload, session_type: undefined, second_module_id: undefined,
        content_covered: [form.content_covered.trim(), form.session_type === "both" && pm ? `Practical module: ${pm.code ? pm.code + " " : ""}${pm.title}` : ""].filter(Boolean).join("\n") || null,
      };
      delete oldPayload.session_type; delete oldPayload.second_module_id;
      const no119 = (e: { message?: string } | null) => Boolean(e && /second_module_id|session_type/.test(e.message ?? ""));
      let sessionId = id;
      if (isNew) {
        let { data, error } = await supabase.from("class_sessions").insert(payload).select("id").single();
        if (no119(error)) ({ data, error } = await supabase.from("class_sessions").insert(oldPayload).select("id").single());
        if (error) throw error;
        sessionId = data!.id;
      } else {
        let { error } = await supabase.from("class_sessions").update(payload).eq("id", id!);
        if (no119(error)) ({ error } = await supabase.from("class_sessions").update(oldPayload).eq("id", id!));
        if (error) throw error;
      }
      // Update 161: learners must file this class in their class file (portal).
      {
        const { error: fe } = await supabase.from("class_sessions").update({ file_required: form.file_required, file_note: form.file_required ? form.file_note.trim() || null : null } as never).eq("id", sessionId!);
        if (fe && form.file_required && /file_required|file_note/.test(fe.message)) throw new Error("Run database update 161 in Supabase first to ask learners to file this class.");
      }
      const rows = roster.map((l) => {
        const m = marks[l.id];
        const present = m.status === "present" || m.status === "late";
        return {
          session_id: sessionId, student_id: l.id, status: m.status,
          arrival_time: present && m.arrival ? m.arrival : null, departure_time: present && m.departure ? m.departure : null,
          notes: m.notes.trim() || null,
        };
      });
      if (rows.length) {
        const { error } = await supabase.from("attendance").upsert(rows, { onConflict: "session_id,student_id" });
        if (error) throw error;
      }
      await supabase.from("session_topics").delete().eq("session_id", sessionId!);
      if (topicIds.length) {
        const { error } = await supabase.from("session_topics").insert(topicIds.map((t) => ({ session_id: sessionId, topic_id: t })));
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ["class_sessions"] });
      queryClient.invalidateQueries({ queryKey: ["class_session", sessionId] });
      queryClient.invalidateQueries({ queryKey: ["learner_hours"] });
      navigate("/attendance");
    } catch (err) {
      setError(friendlyError(err));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm("Delete this register and all its attendance marks?")) return;
    const { error } = await supabase.from("class_sessions").delete().eq("id", id!);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["class_sessions"] });
    queryClient.invalidateQueries({ queryKey: ["learner_hours"] });
    navigate("/attendance");
  }

  if (!isNew && existing.isLoading) return <Spinner label="Opening register…" />;
  if (!isNew && existing.error) return <Alert>{friendlyError(existing.error)}</Alert>;
  const canEdit = isNew || isAdmin || existing.data?.session.facilitator_id === actingUserId;

  return (
    <form onSubmit={save}>
      <PageHeader
        title={isNew ? "Take a register" : "Attendance register"}
        description="Set the class start and end time, then mark each learner. Present = attended the whole class, unless an early departure form was signed."
        actions={
          <>
            <Link to="/attendance"><Button type="button" variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>
            {!isNew && canEdit && <Button type="button" variant="outline" className="text-red-600 hover:bg-red-50" onClick={remove}><Trash2 className="h-4 w-4" /></Button>}
            {canEdit && <Button type="submit" variant="gold" loading={saving} disabled={!form.group_id || Boolean(clash)}><Save className="h-4 w-4" /> Save register</Button>}
          </>
        }
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!canEdit && <div className="mb-4"><Alert tone="gold">This register was taken by another facilitator, so you can view it but not change it.</Alert></div>}

      <fieldset disabled={!canEdit} className="space-y-6">
        <Card>
          <CardHeader title="Session" />
          <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Group" required>
              <Select value={form.group_id} onChange={(e) => { setMarks({}); setForm((f) => ({ ...f, group_id: e.target.value, module_id: "" })); setTopicIds([]); }} required disabled={!isNew}>
                <option value="">Select a group…</option>
                {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            <Field label="Type of class" className="sm:col-span-2">
              <div className="flex flex-wrap gap-2">
                {([["knowledge", "Knowledge module"], ["practical", "Practical module"], ["both", "Both – knowledge & practical"]] as const).map(([v, l]) => (
                  <button type="button" key={v} disabled={!form.group_id}
                    onClick={() => { setForm((f) => ({ ...f, session_type: f.session_type === v ? "" : v, module_id: "", second_module_id: "" })); setTopicIds([]); }}
                    className={cn("rounded-xl border px-4 py-2 text-sm font-semibold transition disabled:opacity-50",
                      form.session_type === v ? "border-brand-800 bg-brand-800 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50")}>
                    {l}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={form.session_type === "both" ? "Knowledge module" : form.session_type === "practical" ? "Practical module" : form.session_type === "knowledge" ? "Knowledge module" : "Module / curriculum code"}
              hint="Choose the module – or leave it and type what was covered below.">
              <Select value={form.module_id} onChange={(e) => { setForm((f) => ({ ...f, module_id: e.target.value })); setTopicIds([]); }} disabled={!form.group_id}>
                <option value="">– No module: I will type what was covered –</option>
                {firstOptions.map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
              </Select>
            </Field>
            {form.session_type === "both" && (
              <Field label="Practical module" hint="The practical module done in the same class.">
                <Select value={form.second_module_id} onChange={set("second_module_id")} disabled={!form.group_id}>
                  <option value="">– Choose the practical module –</option>
                  {practicalOptions.map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
                </Select>
              </Field>
            )}
            <Field label="What we did in class" required={!form.module_id} className="sm:col-span-2"
              hint="Learners see this in their portal under My Attendance, next to this class.">
              <Textarea rows={3} value={form.content_covered} onChange={set("content_covered")}
                placeholder={form.module_id ? "e.g. Pages 4–8: the heart and its valves. Group activity on blood flow." : "e.g. KM-01 Anatomy – the cardiovascular system, pages 4–8, or Infant CPR practical"} />
            </Field>
            <div className="space-y-2 rounded-lg border border-gold-200 bg-gold-50/60 p-3 sm:col-span-2">
              <label className="flex items-start gap-2 text-sm text-slate-800">
                <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={form.file_required}
                  onChange={(e) => setForm((f) => ({ ...f, file_required: e.target.checked }))} />
                <span><strong>Learners must file this in their class file</strong> – each learner adds a photo or file of their page in their portal (My Class File). You see who is up to date.</span>
              </label>
              {form.file_required && (
                <Input value={form.file_note} onChange={set("file_note")} placeholder="What must be filed? e.g. Notes on vital signs + worksheet 3" />
              )}
            </div>
            <Field label="Date" required><Input type="date" value={form.session_date} onChange={set("session_date")} required /></Field>
            <Field label="Venue"><Input value={form.venue} onChange={set("venue")} placeholder="e.g. Classroom 1 / Online" /></Field>
            <Field label="Start time" required><Input type="time" value={form.start_time} onChange={set("start_time")} required /></Field>
            <Field label="End time" required><Input type="time" value={form.end_time} onChange={set("end_time")} required /></Field>
            {isAdmin && (
              <Field label="Facilitator" className="sm:col-span-2">
                <Select value={form.facilitator_id} onChange={set("facilitator_id")}>
                  <option value="">Not recorded</option>
                  {facilitators.data?.map((f) => <option key={f.id} value={f.id}>{f.full_name || f.email}</option>)}
                </Select>
              </Field>
            )}
          </div>
          {form.group_id && (
            <div className="space-y-3 border-t border-slate-100 px-5 py-4">
              {!!periods.data?.length && (
                <div>
                  <div className="mb-2 text-sm font-medium text-slate-700">Periods on the timetable for this day – tap one</div>
                  <div className="flex flex-wrap gap-2">
                    {periods.data.map((t) => {
                      const m = moduleOptions.find((x) => x.id === t.module_id) ?? modules.data?.find((x) => x.id === t.module_id);
                      const chosen = shortTime(t.start_time) === form.start_time && shortTime(t.end_time) === form.end_time;
                      const done = takenFor(shortTime(t.start_time), shortTime(t.end_time));
                      return (
                        <button type="button" key={t.id} onClick={() => choosePeriod(t)}
                          className={cn("rounded-lg border px-3 py-1.5 text-left text-xs transition",
                            chosen ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-brand-50")}>
                          <span className="font-semibold">{shortTime(t.start_time)}–{shortTime(t.end_time)}</span>
                          {m && <span> · {m.code ?? m.title}</span>}
                          {done && <span className={chosen ? "" : "text-brand-700"}> · register taken</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {!!sameDay.data?.length && (
                <div className="text-sm text-slate-600">
                  <span className="font-medium text-slate-700">Registers already taken for this class on this day: </span>
                  {sameDay.data.map((s, i) => (
                    <span key={s.id}>{i > 0 && ", "}<Link to={`/attendance/${s.id}`} className="text-brand-700 hover:underline">{shortTime(s.start_time)}–{shortTime(s.end_time)}</Link></span>
                  ))}
                </div>
              )}
              {clash && (
                <Alert>
                  A register for this class was already taken for this period ({shortTime(clash.start_time)}–{shortTime(clash.end_time)}). Only one register per period –{" "}
                  <Link to={`/attendance/${clash.id}`} className="font-semibold underline">open that register</Link> to change it, or choose another period.
                </Alert>
              )}
              {!periods.data?.length && !sameDay.data?.length && !clash && (
                <p className="text-xs text-slate-500">No timetable periods for this class on this day. Type the start and end time of the period.</p>
              )}
            </div>
          )}
        </Card>

        {form.module_id && !!topics.data?.length && (
          <Card>
            <CardHeader title="Topics covered" description="Tick the topics of this module covered in this class – recorded as evidence of curriculum delivery." />
            <div className="space-y-4 p-5">
              {!!topics.data?.length && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {topics.data.map((t) => (
                    <label key={t.id} className="flex items-start gap-2 text-sm text-slate-700">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={topicIds.includes(t.id)}
                        onChange={(e) => setTopicIds((ids) => e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id))} />
                      {t.title}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </Card>
        )}

        {form.group_id && (
          <Card>
            <CardHeader title="Learners"
              description={totals.map(([s, n]) => `${n} ${ATTENDANCE_LABELS[s].toLowerCase()}`).join(" · ")}
              action={canEdit && roster.length > 0 && (
                <Button type="button" size="sm" variant="outline" onClick={() => setMarks(Object.fromEntries(roster.map((l) => [l.id, { status: "present", arrival: "", departure: "", notes: marks[l.id]?.notes ?? "" }])))}>
                  <CheckCheck className="h-4 w-4" /> Mark all present
                </Button>
              )} />
            {notYet.length > 0 && (
              <div className="border-b border-gold-200 bg-gold-50 px-5 py-2 text-xs text-gold-800">
                <strong>{notYet.length} learner{notYet.length === 1 ? " is" : "s are"} not on this register</strong> – they started after {formatDate(form.session_date)}, so they were not learners yet on that day:{" "}
                {notYet.map((l) => `${l.first_names} ${l.surname} (started ${formatDate(l.registration_date)})`).join(", ")}.
              </div>
            )}
            {roster.length > 0 && (
              <div className="border-b border-slate-100 px-5 py-3">
                <Input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search a learner by name, surname or student number…" aria-label="Search a learner" />
                {find.trim() && <p className="mt-1 text-xs text-slate-500">{shown.length} of {roster.length} learners shown. <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setFind("")}>Show everyone</button></p>}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-2 text-xs text-slate-500">
              <span>In alphabetical order by surname.</span>
              <Link to={`/attendance?tab=list&group=${form.group_id}`} className="font-medium text-brand-700 hover:underline">Print the class list</Link>
            </div>
            {learners.isLoading ? <Spinner /> : !roster.length ? (
              <EmptyState title="No active learners in this group" description="Allocate learners to this group from their learner file." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {shown.map((l) => {
                  const i = roster.indexOf(l);
                  const m = marks[l.id] ?? { status: "present", arrival: "", departure: "", notes: "" };
                  const present = m.status === "present" || m.status === "late";
                  return (
                    <li key={l.id} className="grid gap-3 px-5 py-3 lg:grid-cols-[1fr_auto_auto] lg:items-center">
                      <div>
                        <div className="font-medium text-slate-800"><span className="mr-1.5 text-slate-400">{i + 1}.</span>{l.surname}, {l.first_names}</div>
                        <div className="text-xs text-slate-500">{l.student_number} · {formatHours(hoursFor(m, form.start_time, form.end_time))} h</div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {STATUSES.map((s) => (
                          <button type="button" key={s} onClick={() => mark(l.id, { status: s })}
                            className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold transition",
                              m.status === s ? STATUS_STYLE[s] : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}>
                            {ATTENDANCE_LABELS[s]}
                          </button>
                        ))}
                      </div>
                      {isAdmin ? (
                        <div className="flex items-center gap-2">
                          <Input type="time" className="h-9 w-[7.5rem]" title="Arrival (Management / Admin only)" value={m.arrival} disabled={!present} placeholder={form.start_time}
                            onChange={(e) => mark(l.id, { arrival: e.target.value })} />
                          <span className="text-slate-400">–</span>
                          <Input type="time" className="h-9 w-[7.5rem]" title="Left early at (Management / Admin only)" value={m.departure} disabled={!present}
                            onChange={(e) => mark(l.id, { departure: e.target.value })} />
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 lg:w-40 lg:text-right">
                          {present && m.departure ? <span className="font-semibold text-gold-800">Left early at {m.departure}</span>
                            : present && m.arrival ? <span>Arrived {m.arrival}</span>
                            : present ? <span>{form.start_time}–{form.end_time}</span> : null}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {roster.length > 0 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              Everyone marked present attended the whole class ({form.start_time}–{form.end_time}). A learner who leaves early signs the
              <strong> Early Departure form</strong> with Management or Admin (Forms &amp; signatures): the leaving time then shows here and on the learner's profile by itself.
              {isAdmin && " Management / Admin can still correct a learner's times in the boxes above."}
            </p>}
          </Card>
        )}
      </fieldset>
    </form>
  );
}
