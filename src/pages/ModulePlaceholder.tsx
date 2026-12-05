import { Construction, Check } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { PHASE_NAMES, type NavItem } from "@/lib/navigation";

export default function ModulePlaceholder({ item }: { item: NavItem }) {
  return (
    <div>
      <PageHeader title={item.label} description={item.summary} />
      <Card className="overflow-hidden">
        <div className="flex items-center gap-4 border-b border-gold-200 bg-gold-100 px-6 py-4">
          <div className="rounded-lg bg-gold-400 p-2 text-brand-950"><Construction className="h-5 w-5" /></div>
          <div>
            <div className="font-semibold text-brand-900">This module is planned</div>
            <div className="text-sm text-gold-700">{typeof item.phase === "number" ? PHASE_NAMES[item.phase] : ""}</div>
          </div>
        </div>
        <div className="px-6 py-5">
          <h3 className="text-sm font-semibold text-slate-700">What it will include</h3>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {item.planned.map((f) => (
              <li key={f} className="flex items-start gap-2 text-sm text-slate-600">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> {f}
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </div>
  );
}
