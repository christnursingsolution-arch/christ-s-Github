import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Card, Spinner } from "@/components/ui";
import { UNIFORM_STATUS, uniformImageUrl, UniformTracker } from "@/components/UniformsPanel";
import { supabase } from "@/lib/supabase";
import type { UniformStatus } from "@/lib/types";
import { formatDate, formatRand } from "@/lib/utils";

interface Tracked {
  found: boolean;
  first_name?: string;
  student_number?: string;
  item?: string;
  colour?: string | null;
  size?: string | null;
  quantity?: number;
  total?: number;
  status?: UniformStatus;
  name_on_uniform?: string | null;
  ordered_at?: string;
  ready_at?: string | null;
  collected_at?: string | null;
  cancel_reason?: string | null;
  image?: string | null;
  institution?: string;
  phone?: string | null;
}

/** Public page from the learner's email: where is my uniform order? */
export default function UniformTrack() {
  const { token } = useParams();
  const q = useQuery({
    queryKey: ["uniform-track", token],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("track_uniform_order", { _token: token ?? "" });
      if (error) throw error;
      return data as Tracked;
    },
  });
  const o = q.data;

  return (
    <div className="min-h-screen bg-brand-50/50 px-4 py-10">
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex items-center justify-center gap-3">
          <img src="/logo.png" alt="" className="h-14 w-14" />
          <div className="text-lg font-bold text-brand-900">{o?.institution ?? "Christ Nursing Solution Academy"}</div>
        </div>
        <Card className="p-6">
          <h1 className="mb-4 text-xl font-bold text-brand-900">Uniform order</h1>
          {q.isLoading ? <Spinner /> : q.error || !o?.found ? (
            <Alert>We could not find this order. Please check the link in your email, or contact the office.</Alert>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-slate-700">Hello {o.first_name} ({o.student_number}). This is where your order is:</p>
              <div className="flex gap-4">
                {o.image && <img src={uniformImageUrl(o.image)!} alt="" className="h-28 w-28 rounded-lg border border-slate-200 bg-white object-contain" />}
                <div className="text-sm">
                  <div className="font-semibold text-slate-900">{o.item}</div>
                  <div className="text-slate-600">{[o.colour, o.size && `size ${o.size}`, (o.quantity ?? 1) > 1 && `× ${o.quantity}`].filter(Boolean).join(" · ")}</div>
                  {o.name_on_uniform && <div className="text-slate-600">Name: {o.name_on_uniform}</div>}
                  <div className="text-slate-600">Amount: {formatRand(o.total ?? 0)}</div>
                  <div className="mt-1 font-semibold">{UNIFORM_STATUS[o.status!].label}</div>
                </div>
              </div>
              <UniformTracker status={o.status!} cancelReason={o.cancel_reason} />
              <div className="text-xs text-slate-500">
                Ordered {formatDate(o.ordered_at!)}{o.ready_at && ` · ready ${formatDate(o.ready_at)}`}{o.collected_at && ` · collected ${formatDate(o.collected_at)}`}
              </div>
              {o.phone && <p className="text-xs text-slate-500">Questions? Call {o.phone}.</p>}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
