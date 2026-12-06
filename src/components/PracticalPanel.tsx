import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, Spinner } from "@/components/ui";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { formatDate, MODULE_TYPE_LABELS } from "@/lib/utils";
import { PlacementForm } from "@/pages/practical/Practical";
import { HoursBar, LogbookPanel, PLACEMENT_STATUS, PLACEMENT_TYPE_LABELS, usePlacementProgress, usePlacements, useWorkplaces } from "@/pages/practical/practicalShared";

/**
 * Practical training of one learner.
 * staff: on the learner file (links to the placement page);
 * learner: in the learner portal, with their own logbook to fill in.
 */
export function PracticalPanel({ studentId, staff, isAdmin = false }: { studentId: string; staff: boolean; isAdmin?: boolean }) {
  const placements = usePlacements(studentId);
  const progress = usePlacementProgress();
  const workplaces = useWorkplaces();
  const modules = useModules();
  const wpMap = lookup(workplaces.data);
  const moduleMap = lookup(modules.data);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Before migration 020 is run, show nothing rather than an error.
  if (placements.error) return null;
  const list = placements.data ?? [];
  if (!staff && !placements.isLoading && !list.length) return null;

  return (
    <Card>
      <CardHeader title={staff ? "Practical training" : "My practical training"} description={staff ? undefined : "Fill in your logbook for every day at your workplace. Your facilitator approves the hours."}
        action={staff && isAdmin && !adding ? <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Place learner</Button> : undefined} />
      {adding && <PlacementForm placement={null} defaultStudentId={studentId} onDone={() => setAdding(false)} />}
      {placements.isLoading ? <Spinner /> : !list.length ? (
        <EmptyState title="No placements yet" />
      ) : (
        <ul className="divide-y divide-slate-100">
          {list.map((p) => {
            const w = wpMap.get(p.workplace_id);
            const m = p.module_id ? moduleMap.get(p.module_id) : undefined;
            const isOpen = open === p.id;
            const head = (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-brand-900">{w?.name ?? "Workplace"}</div>
                  <div className="text-xs text-slate-500">
                    {m ? `${MODULE_TYPE_LABELS[m.module_type].short} · ${m.code ?? m.title}` : PLACEMENT_TYPE_LABELS[p.placement_type]} · {formatDate(p.start_date)}{p.end_date ? ` – ${formatDate(p.end_date)}` : ""}
                  </div>
                  {p.supervisor_name && <div className="text-xs text-slate-500">Supervisor: {p.supervisor_name}{p.supervisor_phone ? ` · ${p.supervisor_phone}` : ""}</div>}
                  {!staff && w?.address && <div className="text-xs text-slate-500">{w.address}{w.town ? `, ${w.town}` : ""}</div>}
                </div>
                <div className="flex items-center gap-3">
                  <HoursBar progress={progress.data?.get(p.id)} required={p.required_hours} />
                  <Badge tone={PLACEMENT_STATUS[p.status].tone}>{PLACEMENT_STATUS[p.status].label}</Badge>
                </div>
              </div>
            );
            return (
              <li key={p.id}>
                {staff ? (
                  <Link to={`/practical/${p.id}`} className="block px-5 py-3 hover:bg-brand-50/40">{head}</Link>
                ) : (
                  <>
                    <button onClick={() => setOpen(isOpen ? null : p.id)} className="flex w-full items-start gap-2 px-5 py-3 text-left hover:bg-brand-50/40">
                      {isOpen ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />}
                      <div className="flex-1">{head}</div>
                    </button>
                    {isOpen && <div className="border-t border-slate-100"><LogbookPanel placement={p} reviewer={false} compact /></div>}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
