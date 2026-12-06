import { Badge, Card, CardHeader, EmptyState, Spinner } from "@/components/ui";
import { lookup, useFacilitators, useModules } from "@/hooks/useReferenceData";
import { formatDate, MODULE_TYPE_LABELS, shortTime } from "@/lib/utils";
import { activeOn, DAY_NAMES, EVENT_KIND_LABELS, useTimetable, useTimetableEvents } from "@/pages/timetables/Timetable";

/** The weekly timetable of one class (shown on the learner file). */
export function ClassTimetableCard({ groupId }: { groupId: string | null }) {
  const slots = useTimetable(groupId, Boolean(groupId));
  const modules = useModules();
  const facilitators = useFacilitators();
  const moduleMap = lookup(modules.data);
  const facMap = lookup(facilitators.data);
  const today = new Date().toISOString().slice(0, 10);
  const current = (slots.data ?? []).filter((s) => activeOn(s, today) || (s.valid_from && s.valid_from > today));
  const days = [...new Set(current.map((s) => s.day_of_week))].sort();
  const eventsQ = useTimetableEvents(Boolean(groupId));
  const in60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const upcoming = (eventsQ.data ?? []).filter((e) => (!e.group_id || e.group_id === groupId) && e.event_date >= today && e.event_date <= in60);

  return (
    <Card>
      <CardHeader title="Class timetable" />
      {groupId && upcoming.length > 0 && (
        <div className="border-b border-slate-100 bg-gold-50/50 px-5 py-3 text-sm">
          <div className="mb-1 font-semibold text-brand-900">Coming up</div>
          <ul className="space-y-1">
            {upcoming.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 text-slate-700">
                <span className="font-medium">{formatDate(e.event_date)}{e.start_time ? ` ${shortTime(e.start_time)}` : ""}</span>
                <Badge tone={EVENT_KIND_LABELS[e.kind].tone}>{EVENT_KIND_LABELS[e.kind].label}</Badge> {e.title}
                {e.venue && <span className="text-slate-500">· {e.venue}</span>}
                {e.notes && <span className="text-slate-500">· {e.notes}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!groupId ? <EmptyState title="No class yet" description="The timetable shows once you are placed in a class." /> : slots.isLoading ? <Spinner /> : !current.length ? (
        <EmptyState title="No timetable yet" />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {days.map((d) => (
            <li key={d} className="grid gap-2 px-5 py-3 sm:grid-cols-[7rem_1fr]">
              <div className="font-semibold text-brand-900">{DAY_NAMES[d]}</div>
              <div className="space-y-1">
                {current.filter((s) => s.day_of_week === d).map((s) => {
                  const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
                  return (
                    <div key={s.id} className="flex flex-wrap items-center gap-2 text-slate-700">
                      <span className="font-medium">{shortTime(s.start_time)}–{shortTime(s.end_time)}</span>
                      {m ? <><Badge tone="green">{MODULE_TYPE_LABELS[m.module_type].short}</Badge> {m.code ?? m.title}</> : "Class"}
                      {s.venue && <span className="text-slate-500">· {s.venue}</span>}
                      {facMap.get(s.facilitator_id ?? "")?.full_name && <span className="text-slate-500">· {facMap.get(s.facilitator_id ?? "")?.full_name}</span>}
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
