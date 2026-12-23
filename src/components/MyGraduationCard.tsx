import { useQuery } from "@tanstack/react-query";
import { GraduationCap } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { formatDate, formatRand } from "@/lib/utils";

interface Row {
  status: "approved" | "graduated"; certificate_number: string | null; certificate_status: "preparing" | "ready" | "collected";
  collected_at: string | null; fee_paid: boolean; graduated_at: string | null;
  graduation_ceremonies: { title: string; ceremony_date: string; venue: string | null; fee: number; notes: string | null } | null;
}
const CERT = { preparing: ["Being prepared", "gold"], ready: ["Ready to collect at the office", "blue"], collected: ["Collected", "green"] } as const;

/** The learner's graduation: shown in their portal once Management approved them (update 128). */
export function MyGraduationCard({ studentId }: { studentId: string }) {
  const q = useQuery({
    queryKey: ["my-graduation", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.from("graduates" as never)
        .select("status, certificate_number, certificate_status, collected_at, fee_paid, graduated_at, graduation_ceremonies(title, ceremony_date, venue, fee, notes)")
        .eq("student_id", studentId).order("approved_at", { ascending: false }).limit(1).maybeSingle();
      if (error) return null; // update 128 not run yet
      return data as unknown as Row | null;
    },
  });
  const g = q.data;
  if (!g) return null;
  const c = g.graduation_ceremonies;
  const [label, tone] = CERT[g.certificate_status];
  return (
    <Card className="border-gold-300">
      <CardHeader title={g.status === "graduated" ? "Congratulations, graduate!" : "You are approved to graduate"} description={g.certificate_number ? `Certificate number ${g.certificate_number}` : undefined}
        action={<GraduationCap className="h-6 w-6 text-gold-600" />} />
      <div className="space-y-2 p-5 text-sm">
        {c ? (
          <div>
            <div className="font-semibold text-brand-900">{c.title}</div>
            <div className="text-slate-600">{formatDate(c.ceremony_date)}{c.venue ? ` · ${c.venue}` : ""}</div>
            {Number(c.fee) > 0 && <div className="text-slate-600">Graduation fee: {formatRand(c.fee)} · {g.fee_paid ? <span className="font-semibold text-brand-700">paid</span> : <span className="font-semibold text-red-700">not paid yet</span>}</div>}
            {c.notes && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{c.notes}</div>}
          </div>
        ) : g.status !== "graduated" && <div className="text-slate-600">The date of the graduation ceremony will be shown here.</div>}
        <div>Certificate: <Badge tone={tone}>{label}</Badge>{g.certificate_status === "collected" && g.collected_at ? ` on ${formatDate(g.collected_at)}` : ""}</div>
        {g.certificate_status === "ready" && <div className="text-xs text-slate-500">Bring your ID. If someone collects it for you, they need your written permission and a copy of your ID.</div>}
      </div>
    </Card>
  );
}
