import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ExternalLink, UserRound, XCircle } from "lucide-react";
import { supabase, STUDENT_FILES_BUCKET } from "@/lib/supabase";
import { formatDate, formatRand } from "@/lib/utils";

/** What card_details / gate_scan (migration 032) return. Photo and fees are only included for staff. */
export interface CardCheck {
  found: boolean;
  allowed: boolean;
  reason: string | null;
  institution: string | null;
  first_names?: string;
  surname?: string;
  student_number?: string;
  status?: string;
  programme?: string | null;
  valid_until?: string | null;
  student_id?: string;
  photo_path?: string | null;
  class_name?: string | null;
  overdue?: number;
  outstanding?: number;
  months_overdue?: number;
  is_admin?: boolean;
}

export function useCardPhoto(path: string | null | undefined) {
  return useQuery({
    queryKey: ["card-photo", path],
    enabled: Boolean(path),
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.storage.from(STUDENT_FILES_BUCKET).createSignedUrl(path!, 900);
      return data?.signedUrl ?? null;
    },
  });
}

/** Big green ALLOWED / red NOT ALLOWED, with the learner's face, details and fees (for staff). */
export function CardResult({ d, big = false }: { d: CardCheck; big?: boolean }) {
  const photo = useCardPhoto(d.photo_path);
  const staffView = "outstanding" in d;
  const owing = Number(d.outstanding ?? 0);
  const overdue = Number(d.overdue ?? 0);
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`flex items-center gap-3 px-5 ${big ? "py-5" : "py-4"} text-white ${d.allowed ? "bg-emerald-600" : "bg-red-600"}`}>
        {d.allowed ? <CheckCircle2 className={big ? "h-12 w-12" : "h-8 w-8"} /> : <XCircle className={big ? "h-12 w-12" : "h-8 w-8"} />}
        <div>
          <div className={`${big ? "text-3xl" : "text-2xl"} font-extrabold tracking-wide`}>{d.allowed ? "ALLOWED" : "NOT ALLOWED"}</div>
          {d.allowed ? <div className="text-sm text-white/90">Valid student card</div> : d.reason && <div className="text-sm text-white/90">{d.reason}</div>}
        </div>
      </div>
      {d.found && (
        <div className="flex flex-wrap gap-5 p-5">
          {staffView && (
            <div className={`flex ${big ? "h-40 w-32" : "h-32 w-24"} shrink-0 items-center justify-center overflow-hidden rounded-xl bg-brand-50`}>
              {photo.data ? <img src={photo.data} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-12 w-12 text-brand-300" />}
            </div>
          )}
          <dl className="grid min-w-[12rem] flex-1 gap-3 text-sm sm:grid-cols-2">
            <div className="sm:col-span-2"><dt className="text-xs uppercase text-slate-400">Learner</dt><dd className={`${big ? "text-2xl" : "text-xl"} font-bold text-brand-900`}>{d.first_names} {d.surname}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Student number</dt><dd className="font-mono font-semibold text-brand-700">{d.student_number}</dd></div>
            <div><dt className="text-xs uppercase text-slate-400">Valid until</dt><dd>{d.valid_until ? formatDate(d.valid_until) : "End of programme"}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs uppercase text-slate-400">Programme</dt><dd className="font-medium">{d.programme ?? "—"}{d.class_name ? ` · ${d.class_name}` : ""}</dd></div>
            {staffView && (
              <div className="sm:col-span-2">
                <dt className="text-xs uppercase text-slate-400">Fees</dt>
                <dd className="mt-1">
                  {overdue > 0 ? (
                    <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span><b>{formatRand(overdue)} overdue</b>{d.months_overdue ? ` (${d.months_overdue} month${d.months_overdue === 1 ? "" : "s"})` : ""} · {formatRand(owing)} outstanding in total</span>
                    </div>
                  ) : owing > 0 ? (
                    <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Nothing overdue · {formatRand(owing)} still to pay for the programme</div>
                  ) : (
                    <div className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800">Up to date – nothing outstanding</div>
                  )}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
      {d.is_admin && d.student_id && (
        <div className="border-t border-slate-100 px-5 py-3">
          <Link to={`/students/${d.student_id}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
            <ExternalLink className="h-4 w-4" /> Open learner file (fees, documents, attendance)
          </Link>
        </div>
      )}
    </div>
  );
}
