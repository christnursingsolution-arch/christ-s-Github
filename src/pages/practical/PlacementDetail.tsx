import { Watermark } from "@/components/Watermark";
import { usePrintLog } from "@/lib/activity";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Printer, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useGroups, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Placement } from "@/lib/types";
import { formatDate, friendlyError, fullName, moduleLabel } from "@/lib/utils";
import { PlacementForm, useStudentsLite } from "./Practical";
import { HoursBar, LogbookPanel, PLACEMENT_STATUS, PLACEMENT_TYPE_LABELS, practicalError, usePlacementProgress, useWorkplaces, WORKPLACE_KINDS } from "./practicalShared";

export default function PlacementDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const settings = useInstitutionSettings();
  const students = useStudentsLite();
  const workplaces = useWorkplaces();
  const groups = useGroups();
  const modules = useModules();
  const facilitators = useFacilitators();
  const progress = usePlacementProgress();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");

  const placement = useQuery({
    queryKey: ["placement", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("placements").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Placement | null;
    },
  });

  async function remove() {
    if (!confirm("Delete this placement and all its logbook entries? This can't be undone. (To keep the record, set the status to Cancelled instead.)")) return;
    const { error } = await supabase.from("placements").delete().eq("id", id!);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["placements"] });
    navigate("/practical");
  }

  const logStudent = placement.data ? lookup(students.data).get(placement.data.student_id) : undefined;
  usePrintLog(placement.data ? { type: "logbook", id: placement.data.id, label: `Logbook – ${logStudent ? `${logStudent.first_names} ${logStudent.surname}` : "learner"}` } : null);

  if (placement.isLoading) return <Spinner />;
  if (placement.error) return <Alert>{practicalError(placement.error)}</Alert>;
  const p = placement.data;
  if (!p) return <Alert>Placement not found.</Alert>;
  const s = lookup(students.data).get(p.student_id);
  const w = lookup(workplaces.data).get(p.workplace_id);
  const m = p.module_id ? lookup(modules.data).get(p.module_id) : undefined;
  const fac = p.facilitator_id ? lookup(facilitators.data).get(p.facilitator_id) : undefined;
  const group = s?.group_id ? groups.data?.find((g) => g.id === s.group_id) : undefined;
  const st = settings.data;

  const row = (label: string, value: React.ReactNode) => (
    <div><dt className="text-xs uppercase text-slate-400">{label}</dt><dd className="mt-0.5">{value || "—"}</dd></div>
  );

  return (
    <div className="relative isolate space-y-6">
      <div className="hidden print:block"><Watermark /></div>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/practical"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Practical Training</Button></Link>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print logbook</Button>
          {isAdmin && <Button variant="outline" onClick={() => setEditing((x) => !x)}><Pencil className="h-4 w-4" /> Edit</Button>}
          {isAdmin && <Button variant="outline" onClick={remove}><Trash2 className="h-4 w-4" /></Button>}
        </div>
      </div>

      {/* Print header */}
      <div className="hidden items-center gap-4 border-b-4 border-gold-400 pb-4 print:flex">
        <img src="/logo.png" alt="" className="h-16 w-16 rounded-full" />
        <div>
          <div className="text-lg font-bold text-brand-900">{(st?.institution_name || "Christ Nursing Solution Academy").toUpperCase()}</div>
          <div className="text-sm text-slate-600">{st?.accreditation_number ? `QCTO accreditation ${st.accreditation_number}` : ""}</div>
          <div className="text-xl font-bold text-brand-800">{p.placement_type === "practical" ? "PRACTICAL SKILLS LOGBOOK" : "WORKPLACE EXPERIENCE LOGBOOK"}</div>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      <Card>
        <CardHeader title={s ? `${fullName(s)} – ${w?.name ?? "placement"}` : "Placement"} description={`${s?.student_number ?? ""}${group ? ` · ${group.name}` : ""}`}
          action={<Badge tone={PLACEMENT_STATUS[p.status].tone}>{PLACEMENT_STATUS[p.status].label}</Badge>} />
        {editing && <PlacementForm placement={p} onDone={() => { setEditing(false); queryClient.invalidateQueries({ queryKey: ["placement", id] }); }} />}
        <dl className="grid gap-5 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {row("Workplace", w && <>{w.name}<div className="text-xs text-slate-500">{WORKPLACE_KINDS[w.kind] ?? w.kind}{w.town ? ` · ${w.town}` : ""}</div>{w.address && <div className="text-xs text-slate-500">{w.address}</div>}</>)}
          {row("Module", m ? `${moduleLabel(m).short} · ${m.code ? `${m.code} ` : ""}${m.title}` : PLACEMENT_TYPE_LABELS[p.placement_type])}
          {row("Dates", `${formatDate(p.start_date)}${p.end_date ? ` – ${formatDate(p.end_date)}` : ""}`)}
          {row("Hours", <HoursBar progress={progress.data?.get(p.id)} required={p.required_hours} />)}
          {row("Workplace supervisor / mentor", p.supervisor_name && <>{p.supervisor_name}{p.supervisor_position && <span className="text-slate-500"> ({p.supervisor_position})</span>}<div className="text-xs text-slate-500">{[p.supervisor_phone, p.supervisor_email].filter(Boolean).join(" · ")}</div></>)}
          {row("Our facilitator / assessor", fac?.full_name)}
          {row("Workplace approval", w?.approval_number)}
          {row("Notes", p.notes)}
        </dl>
      </Card>

      <Card>
        <CardHeader title="Logbook" description="Every day worked: date, hours and what was done. Only approved hours count towards the hours required." />
        <LogbookPanel placement={p} reviewer isAdmin={isAdmin} />
      </Card>

      {/* Signatures (print only) */}
      <div className="hidden break-inside-avoid grid-cols-3 gap-8 pt-10 text-sm print:grid">
        {["Learner", "Workplace supervisor / mentor", "Facilitator / assessor"].map((who) => (
          <div key={who}>
            <div className="h-12 border-b border-slate-400" />
            <div className="mt-1 font-medium">{who}</div>
            <div className="mt-4 h-6 border-b border-slate-300" />
            <div className="mt-1 text-xs text-slate-500">Date</div>
          </div>
        ))}
      </div>
    </div>
  );
}
