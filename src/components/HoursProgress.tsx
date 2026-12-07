import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Badge, Card, CardHeader, Spinner } from "@/components/ui";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LearnerHours, ModuleType } from "@/lib/types";
import { formatHours, MODULE_TYPE_LABELS } from "@/lib/utils";

export function attendancePercent(h: Pick<LearnerHours, "sessions_recorded" | "sessions_attended"> | undefined) {
  if (!h || !Number(h.sessions_recorded)) return null;
  return Math.round((Number(h.sessions_attended) / Number(h.sessions_recorded)) * 100);
}

function Bar({ label, value, target }: { label: string; value: number; target: number | null }) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="text-slate-500">{formatHours(value)}{target ? ` / ${formatHours(target)} h` : " h"}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-gold-400" style={{ width: `${target ? pct : value > 0 ? 100 : 0}%` }} />
      </div>
    </div>
  );
}

/** Hours towards KM / PM / WM and the total notional hours, plus attendance rate. */
export function HoursProgress({ studentId, qualificationId }: { studentId: string; qualificationId: string | null }) {
  const quals = useQualifications();
  const settings = useInstitutionSettings();
  const hours = useQuery({
    queryKey: ["learner_hours", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("learner_hours").select("*").eq("student_id", studentId).maybeSingle();
      if (error) throw error;
      return data as LearnerHours | null;
    },
  });
  const q = quals.data?.find((x) => x.id === qualificationId);
  const h = hours.data;
  const cpd = q?.course_type === "cpd";
  const pct = attendancePercent(h ?? undefined);
  const min = settings.data?.minimum_attendance_percent ?? 80;
  const types: [ModuleType, number, number | null][] = [
    ["knowledge", Number(h?.knowledge_hours ?? 0), q?.knowledge_hours ?? null],
    ["practical", Number(h?.practical_hours ?? 0), q?.practical_hours ?? null],
    ["work_experience", Number(h?.work_experience_hours ?? 0), q?.work_experience_hours ?? null],
  ];

  return (
    <Card>
      <CardHeader title={cpd ? "Attendance" : "Attendance & hours"}
        description={h ? `${h.sessions_attended} of ${h.sessions_recorded} sessions attended` : "No registers recorded yet"}
        action={pct !== null && <Badge tone={pct >= min ? "green" : "red"}>{pct}% attendance</Badge>} />
      {hours.isLoading ? <Spinner /> : (
        <div className="space-y-4 p-5">
          {pct !== null && pct < min && (
            <div className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              <AlertTriangle className="h-4 w-4" /> Below the {min}% minimum attendance requirement.
            </div>
          )}
          {/* CPD skills programmes have no hours – only theory and practical sessions, so only attendance is shown. */}
          {cpd ? (
            <p className="text-sm text-slate-600">CPD skills programme (theory and practical) – there are no hours to complete. Attendance at the sessions is shown above.</p>
          ) : <>
            {types.map(([t, v, target]) => <Bar key={t} label={`${MODULE_TYPE_LABELS[t].short} · ${MODULE_TYPE_LABELS[t].long}`} value={v} target={target} />)}
            <div className="border-t border-slate-100 pt-4">
              <Bar label="Total notional hours" value={Number(h?.total_hours ?? 0)} target={q?.notional_hours ?? null} />
            </div>
          </>}
          {!cpd && Number(h?.unassigned_hours ?? 0) > 0 && (
            <p className="text-xs text-slate-500">{formatHours(h!.unassigned_hours)} h were recorded in sessions without a module.</p>
          )}
        </div>
      )}
    </Card>
  );
}
