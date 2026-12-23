import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

/** Midnight in South Africa (UTC+2), today or on the 1st of this month, as an ISO time. */
function saStart(month: boolean) {
  const sa = new Date(Date.now() + 2 * 3600_000);
  const y = sa.getUTCFullYear(), m = sa.getUTCMonth(), d = month ? 1 : sa.getUTCDate();
  return new Date(Date.UTC(y, m, d) - 2 * 3600_000).toISOString();
}

async function count(from: string, success: boolean) {
  const { count: n, error } = await supabase.from("email_log").select("id", { count: "exact", head: true })
    .gte("created_at", from).eq("success", success).not("email_type", "like", "sms:%").not("email_type", "like", "whatsapp:%");
  if (error) throw error;
  return n ?? 0;
}

/** How many emails the system sent today and this month, and how many are left today on the Brevo plan. */
export function EmailCounter() {
  const [limit, setLimit] = useState(() => Number(localStorage.getItem("cns-email-daily-limit")) || 300);
  const q = useQuery({
    queryKey: ["email-counter"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [today, month, failed] = await Promise.all([count(saStart(false), true), count(saStart(true), true), count(saStart(false), false)]);
      return { today, month, failed };
    },
  });
  const d = q.data;
  const left = d ? Math.max(0, limit - d.today) : null;
  const pct = d ? Math.min(100, Math.round((d.today / limit) * 100)) : 0;
  function changeLimit() {
    const v = prompt("How many emails may your Brevo plan send per day?\n(The free Brevo plan: 300 per day.)", String(limit));
    const n = Number(v);
    if (v && n > 0) { localStorage.setItem("cns-email-daily-limit", String(Math.round(n))); setLimit(Math.round(n)); }
  }
  return (
    <Card className="mb-4">
      <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
        <Tile label="Sent today" value={d?.today} />
        <Tile label="Left today" value={left} tone={left !== null && left < limit * 0.1 ? "red" : "green"} sub={<button className="underline" onClick={changeLimit}>of {limit} per day</button>} />
        <Tile label="Sent this month" value={d?.month} />
        <Tile label="Failed today" value={d?.failed} tone={d && d.failed > 0 ? "red" : undefined} sub={d && d.failed > 0 ? "Open Sent to see them" : undefined} />
      </div>
      <div className="px-4 pb-4">
        <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={cn("h-full rounded-full", pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-gold-500" : "bg-brand-600")} style={{ width: `${pct}%` }} /></div>
        <p className="mt-1 text-xs text-slate-500">All emails the system sends (letters, reminders, logins, your own emails). SMS and WhatsApp are not counted. The day starts at midnight; the count updates every minute.</p>
      </div>
    </Card>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: number | null | undefined; sub?: React.ReactNode; tone?: "red" | "green" }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cn("text-2xl font-bold", tone === "red" ? "text-red-700" : tone === "green" ? "text-brand-700" : "text-brand-900")}>{value ?? "…"}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
