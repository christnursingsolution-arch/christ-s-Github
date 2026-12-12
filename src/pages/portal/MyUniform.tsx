import { Link } from "react-router-dom";
import { ExternalLink, Shirt } from "lucide-react";
import { Badge, Card, CardHeader, PageHeader, Spinner } from "@/components/ui";
import { PaymentReturnNotice } from "@/components/PayOnline";
import { LearnerUniformOrder, UNIFORM_STATUS, UniformTracker, useUniformOrders } from "@/components/UniformsPanel";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { useMyStudent } from "@/lib/portal";
import { formatDate, formatRand } from "@/lib/utils";
import { NotLinked } from "./MyAttendance";

/** Learner portal: follow my uniform orders, and order + pay online with PayFast. */
export default function MyUniform() {
  const me = useMyStudent();
  const settings = useInstitutionSettings();
  const orders = useUniformOrders(me.data?.id);
  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const s = me.data;
  const list = orders.data ?? [];
  const paidOnline = new URLSearchParams(window.location.search).get("payment") === "done";

  return (
    <div className="space-y-6">
      <PageHeader title="My Uniform" description="Order and pay for your uniform, and see where each order is." />
      <PaymentReturnNotice />
      {paidOnline && <p className="text-sm text-slate-600">Your new order appears under <strong>My uniform orders</strong> as soon as PayFast confirms the payment (usually within a minute). Refresh the page if you don't see it yet.</p>}

      <Card>
        <CardHeader title="My uniform orders" description="Ordered → Ready to collect → Collected. You also get an email when your uniform is ready." />
        {orders.isLoading ? <Spinner /> : !list.length ? (
          <p className="flex items-center gap-2 px-5 py-4 text-sm text-slate-500"><Shirt className="h-4 w-4" /> You have no uniform orders yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.map((o) => (
              <li key={o.id} className="space-y-2 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800">{o.item_name}{o.quantity > 1 && ` × ${o.quantity}`}</div>
                    <div className="text-xs text-slate-500">
                      {[o.colour, o.size && `Size ${o.size}`, o.name_on_uniform && `Name: ${o.name_on_uniform}`, formatRand(o.total), `Ordered ${formatDate(o.created_at)}`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <Badge tone={UNIFORM_STATUS[o.status].tone}>{UNIFORM_STATUS[o.status].label}</Badge>
                </div>
                <UniformTracker status={o.status} cancelReason={o.cancel_reason} />
                {o.track_token && (
                  <Link to={`/uniform/${o.track_token}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                    <ExternalLink className="h-3 w-3" /> Tracking page (can be shared)
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <LearnerUniformOrder student={s} payOnline={Boolean(settings.data?.payfast_enabled)} />
    </div>
  );
}
