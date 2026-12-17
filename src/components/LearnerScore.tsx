import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useStaffNames } from "@/hooks/useStaffNames";
import { supabase } from "@/lib/supabase";
import { cn, formatDate, friendlyError } from "@/lib/utils";

/** Learner score (update 106): 0–100 from payments, attendance, work and attitude & discipline. */
export interface ScorePart { key: "payments" | "attendance" | "work" | "conduct"; label: string; weight: number; score: number | null; detail: string }
export interface LearnerScore { score: number; band: string; parts: ScorePart[] }

export const BAND_TONE: Record<string, BadgeTone> = { Excellent: "green", Good: "blue", Fair: "gold", "Needs attention": "red" };
export const scoreColour = (n: number | null | undefined) =>
  n == null ? "text-slate-400" : n >= 85 ? "text-brand-700" : n >= 70 ? "text-sky-700" : n >= 50 ? "text-gold-700" : "text-red-700";
const barColour = (n: number) => (n >= 85 ? "bg-brand-600" : n >= 70 ? "bg-sky-600" : n >= 50 ? "bg-gold-500" : "bg-red-600");

/** True when database update 106 has not been run yet. */
export const scoreMissing = (e: unknown) => /learner_score|learner_conduct_notes/.test((e as Error)?.message ?? "");

export function useLearnerScore(studentId: string) {
  return useQuery({
    queryKey: ["learner_score", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("learner_score" as never, { _student_id: studentId } as never);
      if (error) throw error;
      return data as unknown as LearnerScore;
    },
  });
}

interface ConductNote { id: string; kind: "good" | "concern"; area: string; note: string; noted_on: string; created_by: string | null }
export const AREAS: Record<string, string> = { attitude: "Attitude", discipline: "Discipline", participation: "Participation", punctuality: "Punctuality", other: "Other" };

function useConductNotes(studentId: string) {
  return useQuery({
    queryKey: ["learner_score", "notes", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("learner_conduct_notes" as never).select("id, kind, area, note, noted_on, created_by")
        .eq("student_id", studentId).order("noted_on", { ascending: false }).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as unknown as ConductNote[];
    },
  });
}

/** The score card. staff: can add notes about attitude / discipline. */
export function LearnerScoreCard({ studentId, staff }: { studentId: string; staff: boolean }) {
  const score = useLearnerScore(studentId);
  const notes = useConductNotes(studentId);
  const who = useStaffNames();
  const { session, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState<"good" | "concern" | null>(null);
  const s = score.data;

  async function remove(n: ConductNote) {
    if (!confirm("Delete this note? The score changes back.")) return;
    const { error } = await supabase.from("learner_conduct_notes" as never).delete().eq("id", n.id);
    if (error) return alert(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["learner_score"] });
  }

  return (
    <Card>
      <CardHeader title={staff ? "Learner score" : "My learner score"}
        description={staff ? "How the learner handles payments, attendance, work and attitude & discipline – worked out from their file." : "How you are doing with your payments, class attendance, work and attitude. Keep it high!"} />
      {score.isLoading ? <Spinner /> : score.error ? (
        <div className="p-5"><Alert tone="gold">{scoreMissing(score.error) ? "Please run update 106 in Supabase first (SQL editor), then refresh." : friendlyError(score.error)}</Alert></div>
      ) : s && (
        <div className="p-5">
          <div className="flex items-center gap-4">
            <div className={cn("flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-full border-4", scoreColour(s.score),
              s.score >= 85 ? "border-brand-200" : s.score >= 70 ? "border-sky-200" : s.score >= 50 ? "border-gold-200" : "border-red-200")}>
              <span className="text-2xl font-bold leading-none">{s.score}</span>
              <span className="text-[10px] text-slate-500">out of 100</span>
            </div>
            <div>
              <Badge tone={BAND_TONE[s.band] ?? "slate"}>{s.band}</Badge>
              <p className="mt-1 text-xs text-slate-500">85+ Excellent · 70+ Good · 50+ Fair · below 50 Needs attention</p>
            </div>
          </div>
          <ul className="mt-4 space-y-3">
            {s.parts.map((p) => (
              <li key={p.key}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-slate-800">{p.label} <span className="text-xs font-normal text-slate-400">({p.weight}%)</span></span>
                  <span className={cn("font-semibold", scoreColour(p.score))}>{p.score == null ? "—" : p.score}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                  {p.score != null && <div className={cn("h-full rounded-full", barColour(p.score))} style={{ width: `${Math.max(2, p.score)}%` }} />}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{p.detail}{p.score == null && " – not counted yet"}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-t border-slate-100 px-5 py-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-slate-800">{staff ? "Notes on attitude & discipline" : "Notes from the academy"}</div>
          {staff && !adding && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setAdding("good")}><ThumbsUp className="h-3.5 w-3.5" /> Good</Button>
              <Button size="sm" variant="outline" className="text-red-700" onClick={() => setAdding("concern")}><ThumbsDown className="h-3.5 w-3.5" /> Concern</Button>
            </div>
          )}
        </div>
        {adding && <AddNote studentId={studentId} kind={adding} onDone={() => setAdding(null)} />}
        {notes.isLoading ? <Spinner /> : !(notes.data?.length) ? (
          <p className="text-sm text-slate-500">{staff ? "No notes yet. Warnings and early departures signed under Forms count automatically." : "No notes yet."}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {notes.data!.map((n) => (
              <li key={n.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {n.kind === "good" ? <Badge tone="green">Good · +5</Badge> : <Badge tone="red">Concern · −10</Badge>}
                    <span className="text-xs text-slate-500">{AREAS[n.area] ?? n.area} · {formatDate(n.noted_on)}{staff && n.created_by ? ` · ${who(n.created_by)}` : ""}</span>
                  </div>
                  <div className="mt-0.5 text-slate-700">{n.note}</div>
                </div>
                {staff && (hasRole("super_admin") || n.created_by === session?.user.id) && (
                  <button onClick={() => remove(n)} title="Delete note" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-400">Notes older than 12 months no longer count.</p>
      </div>
    </Card>
  );
}

function AddNote({ studentId, kind, onDone }: { studentId: string; kind: "good" | "concern"; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [area, setArea] = useState("attitude");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) return setError("Write what happened.");
    setSaving(true);
    setError("");
    const { error } = await supabase.from("learner_conduct_notes" as never).insert({ student_id: studentId, kind, area, note: note.trim(), noted_on: date } as never);
    setSaving(false);
    if (error) return setError(scoreMissing(error) ? "Please run update 106 in Supabase first." : friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["learner_score"] });
    onDone();
  }

  return (
    <form onSubmit={save} className={cn("mb-3 grid grid-cols-2 gap-3 rounded-xl border p-3", kind === "good" ? "border-brand-200 bg-brand-50/50" : "border-red-200 bg-red-50/50")}>
      <div className="text-sm font-semibold col-span-2">{kind === "good" ? "Good note (+5)" : "Concern (−10)"}</div>
      <Field label="About"><Select value={area} onChange={(e) => setArea(e.target.value)}>{Object.entries(AREAS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      <Field label="Date"><Input type="date" max={new Date().toISOString().slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="What happened" required className="col-span-2">
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} autoFocus
          placeholder={kind === "good" ? "e.g. Helped other learners in the practical" : "e.g. Disrespectful to the facilitator"} />
      </Field>
      {error && <div className="col-span-2"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 col-span-2">
        <Button type="submit" size="sm" variant="gold" loading={saving}>Save note</Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
      <p className="text-xs text-slate-500 col-span-2">The learner can see this note on their portal.</p>
    </form>
  );
}

export const ScoreIcon = Gauge;
