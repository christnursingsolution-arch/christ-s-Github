import { Check } from "lucide-react";

/** The right-hand helper card on the joined pages: what this page is for and what it is linked to. */
export function WhatYouCanDo({ can, joined, readsFrom, separate }: { can: string[]; joined?: string[]; readsFrom?: string[]; separate?: string[] }) {
  const chips = (title: string, list: string[] | undefined, cls: string) =>
    list?.length ? (
      <div className="mt-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{title}</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {list.map((c) => <span key={c} className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{c}</span>)}
        </div>
      </div>
    ) : null;
  return (
    <aside className="rounded-xl border border-slate-200 border-t-4 border-t-gold-400 bg-white p-5 shadow-sm">
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">What you can do here</div>
      <ul className="mt-2 space-y-1.5">
        {can.map((c) => (
          <li key={c} className="flex gap-2 text-sm text-slate-700">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700"><Check className="h-3 w-3" /></span>
            {c}
          </li>
        ))}
      </ul>
      {chips("Joined into this page", joined, "bg-brand-100 text-brand-800")}
      {chips("Reads from (captured once elsewhere)", readsFrom, "bg-gold-100 text-gold-700")}
      {chips("Kept separate on purpose", separate, "bg-blue-50 text-blue-700")}
    </aside>
  );
}

/** A number card as on the Today page. */
export function StatTile({ label, value, note, tone = "plain" }: { label: string; value: string | number | null | undefined; note?: string; tone?: "plain" | "dark" | "gold" | "red" }) {
  const cls = { plain: "bg-white text-brand-900", dark: "bg-brand-800 text-white", gold: "bg-gold-400 text-brand-950", red: "bg-white text-red-700" }[tone];
  return (
    <div className={`h-full rounded-xl border border-slate-200/70 p-4 shadow-sm ${cls}`}>
      <div className={`text-[11px] font-bold uppercase tracking-wider ${tone === "dark" ? "text-brand-200" : "text-slate-500"}`}>{label}</div>
      <div className="mt-2 text-3xl font-bold">{value ?? "…"}</div>
      {note && <div className={`mt-1 text-xs ${tone === "dark" ? "text-brand-200" : "text-slate-500"}`}>{note}</div>}
    </div>
  );
}
