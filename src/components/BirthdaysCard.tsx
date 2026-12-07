import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Cake } from "lucide-react";
import { Badge, Card, CardHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";

interface Birthday {
  kind: "learner" | "staff";
  person_id: string;
  first_names: string;
  surname: string;
  birthday: string;
  days_away: number;
  detail: string | null;
}

const dayName = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" });
const when = (d: number) => (d === 0 ? "Today" : d === 1 ? "Tomorrow" : `In ${d} days`);

/** Today's and upcoming birthdays of learners and staff (migration 035). */
export function BirthdaysCard({ days = 30, className }: { days?: number; className?: string }) {
  const { isAdmin, hasRole } = useAuth();
  const [all, setAll] = useState(false);
  const list = useQuery({
    queryKey: ["upcoming_birthdays", days],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("upcoming_birthdays", { _days: days });
      if (error) throw error;
      return data as Birthday[];
    },
  });

  // Not set up yet (migration 035 not run): administrators get a hint, others see nothing.
  if (list.error) {
    return isAdmin ? (
      <Card className={className}>
        <CardHeader title="Birthdays" />
        <p className="px-5 py-4 text-sm text-slate-500">Run migration 035 in Supabase (see the README) to see learners' and staff birthdays here.</p>
      </Card>
    ) : null;
  }
  const rows = list.data ?? [];
  const today = rows.filter((r) => r.days_away === 0);
  const later = rows.filter((r) => r.days_away > 0);
  const shown = all ? later : later.slice(0, 8);
  const canOpen = (r: Birthday) => (r.kind === "learner" ? hasRole("super_admin", "admin", "facilitator") : isAdmin);
  const name = (r: Birthday) => {
    const text = `${r.first_names} ${r.surname}`;
    return canOpen(r) ? <Link to={r.kind === "learner" ? `/students/${r.person_id}` : `/facilitators/${r.person_id}`} className="hover:text-brand-700 hover:underline">{text}</Link> : text;
  };

  return (
    <Card className={className}>
      <CardHeader title="Birthdays" description={`Learners and staff · next ${days} days`} />
      {list.isLoading ? <Spinner /> : !rows.length ? (
        <p className="px-5 py-6 text-center text-sm text-slate-500">No birthdays in the next {days} days.</p>
      ) : (
        <div>
          {today.length > 0 && (
            <ul className="space-y-2 border-b border-gold-200 bg-gold-50 px-5 py-4">
              {today.map((r) => (
                <li key={r.kind + r.person_id} className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold-400 text-brand-950"><Cake className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-brand-900">{name(r)} 🎉</div>
                    <div className="truncate text-xs text-slate-600">Birthday today{r.detail ? ` · ${r.detail}` : ""}</div>
                  </div>
                  <Badge tone={r.kind === "learner" ? "green" : "blue"}>{r.kind === "learner" ? "Learner" : "Staff"}</Badge>
                </li>
              ))}
            </ul>
          )}
          {later.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {shown.map((r) => (
                <li key={r.kind + r.person_id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <div className="w-20 shrink-0 text-xs text-slate-500">
                    <div className="font-medium text-slate-700">{dayName(r.birthday)}</div>
                    <div>{when(r.days_away)}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-slate-800">{name(r)}</div>
                    {r.detail && <div className="truncate text-xs text-slate-500">{r.detail}</div>}
                  </div>
                  <Badge tone={r.kind === "learner" ? "green" : "blue"}>{r.kind === "learner" ? "Learner" : "Staff"}</Badge>
                </li>
              ))}
            </ul>
          )}
          {later.length > 8 && (
            <button onClick={() => setAll(!all)} className="w-full border-t border-slate-100 px-5 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
              {all ? "Show fewer" : `Show all ${later.length} upcoming`}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}
