import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import type { Student } from "@/lib/types";
import { formatDate, friendlyError } from "@/lib/utils";

type ReStudent = Student & {
  reregistered_year?: number | null; reregistered_at?: string | null; reregistered_by?: string | null;
  reregistration_late?: boolean; reregistration_affidavit?: boolean; reregistration_note?: string | null;
};
type ReSettings = { reregistration_year?: number | null; reregistration_deadline?: string | null };

const today = () => new Date().toISOString().slice(0, 10);

/** Does this learner have to re-register (update 151)? Learners registered before the re-registration year. */
export function reregistrationStatus(s: ReStudent, st: ReSettings | null | undefined) {
  const year = st?.reregistration_year;
  if (!year || !("reregistered_year" in s)) return null;
  if (s.status !== "active" && s.status !== "pending") return null;
  const reg = (s.registration_date ?? s.created_at ?? "").slice(0, 10);
  if (reg && reg >= `${year}-01-01`) return null; // registered for that year already
  const done = s.reregistered_year === year;
  const deadline = st?.reregistration_deadline ?? null;
  return { year, deadline, done, late: !done && Boolean(deadline && today() > deadline) };
}

/** Top of the learner's file: red until the learner is ticked as re-registered; tick it here. */
export function ReregistrationBanner({ student, editable }: { student: Student; editable: boolean }) {
  const s = student as ReStudent;
  const settings = useInstitutionSettings();
  const { session } = useAuth();
  const who = useStaffNames();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [affidavit, setAffidavit] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const r = reregistrationStatus(s, settings.data as ReSettings | undefined);
  if (!r) return null;

  async function save(on: boolean) {
    if (on && r!.late && !affidavit) return setError("The deadline has passed: tick that the sworn affidavit from the police station was received.");
    if (!on && !confirm("Undo the re-registration tick? The red notice shows again.")) return;
    setBusy(true); setError("");
    const row = on
      ? { reregistered_year: r!.year, reregistered_at: new Date().toISOString(), reregistered_by: session?.user.id ?? null,
          reregistration_late: r!.late, reregistration_affidavit: affidavit, reregistration_note: note.trim() || null }
      : { reregistered_year: null, reregistered_at: null, reregistered_by: null, reregistration_late: false, reregistration_affidavit: false, reregistration_note: null };
    const { error: e } = await supabase.from("students").update(row as never).eq("id", s.id);
    setBusy(false);
    if (e) return setError(/reregist/.test(e.message) ? "Run database update 151 in Supabase first." : friendlyError(e));
    setOpen(false);
    qc.invalidateQueries({ queryKey: ["student", s.id] });
    qc.invalidateQueries({ queryKey: ["students"] });
    qc.invalidateQueries({ queryKey: ["my-student-record"] });
  }

  if (r.done) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-900">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-700" />
        <span className="min-w-0 flex-1">
          <strong>Re-registered for {r.year}</strong>
          {s.reregistered_at && <> on {formatDate(s.reregistered_at)}</>}
          {editable && s.reregistered_by && <> by {who(s.reregistered_by)}</>}
          {s.reregistration_late && <> · late{s.reregistration_affidavit ? " – police affidavit received" : ""}</>}
          {editable && s.reregistration_note && <> · {s.reregistration_note}</>}
        </span>
        {editable && <Button size="sm" variant="outline" disabled={busy} onClick={() => save(false)}>Undo</Button>}
      </div>
    );
  }
  return (
    <div className="mb-4 rounded-xl border-2 border-red-400 bg-red-50 px-4 py-3 text-sm text-red-900">
      <div className="flex flex-wrap items-center gap-3">
        <AlertTriangle className="h-6 w-6 shrink-0 text-red-600" />
        <div className="min-w-0 flex-1">
          <div className="text-base font-bold text-red-700">{editable ? "NOT RE-REGISTERED" : "You have not re-registered yet"} for {r.year}</div>
          {r.late ? (
            <div>The re-registration deadline <strong>{r.deadline ? formatDate(r.deadline) : ""}</strong> has passed. {editable ? "The learner" : "You"} must bring a <strong>sworn affidavit from the police station</strong> to re-register.</div>
          ) : r.deadline ? (
            <div>{editable ? "The learner must" : "Please"} re-register by <strong>{formatDate(r.deadline)}</strong>. After that date a sworn affidavit from the police station is needed.</div>
          ) : <div>{editable ? "The learner must re-register." : "Please come to the office to re-register."}</div>}
        </div>
        {editable && !open && <Button size="sm" variant="gold" onClick={() => { setOpen(true); setAffidavit(false); setNote(""); setError(""); }}><CheckCircle2 className="h-4 w-4" /> Tick as re-registered</Button>}
      </div>
      {editable && open && (
        <div className="mt-3 space-y-2 rounded-lg border border-red-200 bg-white p-3 text-slate-800">
          {r.late && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={affidavit} onChange={(e) => setAffidavit(e.target.checked)} />
              <span><strong>Sworn affidavit from the police station received</strong> (the deadline has passed)</span>
            </label>
          )}
          <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Re-registration form CNS-F01 signed" /></Field>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2">
            <Button size="sm" variant="gold" disabled={busy} onClick={() => save(true)}>Save – re-registered for {r.year}</Button>
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {!open && error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </div>
  );
}

/** Settings → Institution: the re-registration year and deadline. */
export function ReregistrationSettings() {
  const settings = useInstitutionSettings();
  const qc = useQueryClient();
  const st = settings.data as (ReSettings & Record<string, unknown>) | undefined;
  const [year, setYear] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!st) return null;
  const missing = !("reregistration_year" in st);
  const y = year ?? (st.reregistration_year ? String(st.reregistration_year) : "");
  const d = deadline ?? (st.reregistration_deadline ?? "");

  async function save() {
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("institution_settings")
      .update({ reregistration_year: y ? Number(y) : null, reregistration_deadline: d || null } as never).eq("id", true);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: friendlyError(error) });
    qc.invalidateQueries({ queryKey: ["institution-settings"] });
    qc.invalidateQueries({ queryKey: ["institution_settings"] });
    setMsg({ ok: true, text: y ? `Saved. Learners registered before ${y} show a red "Not re-registered" notice until they are ticked.` : "Re-registration switched off." });
  }

  return (
    <Card>
      <CardHeader title="Re-registration" description="Learners registered before this year must re-register. Their file (and their portal) shows a red notice until the office ticks them as re-registered. After the deadline they must bring a sworn affidavit from the police station." />
      <div className="grid gap-4 p-5 sm:grid-cols-3">
        {missing ? <div className="sm:col-span-3"><Alert tone="gold">Run database update 151 in Supabase first.</Alert></div> : (
          <>
            <Field label="Re-registration for the year"><Input type="number" min={2020} max={2100} placeholder="e.g. 2027" value={y} onChange={(e) => setYear(e.target.value)} /></Field>
            <Field label="Deadline (last day)"><Input type="date" value={d} onChange={(e) => setDeadline(e.target.value)} /></Field>
            <div className="flex items-end"><Button type="button" variant="gold" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save re-registration"}</Button></div>
            {msg && <div className="sm:col-span-3"><Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert></div>}
            <p className="text-xs text-slate-500 sm:col-span-3">Leave the year empty to switch re-registration off.</p>
          </>
        )}
      </div>
    </Card>
  );
}
