import type React from "react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, X } from "lucide-react";
import { Card, CardHeader, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/lib/utils";

/** Delivery fields Brevo reports back (update 070). All optional: older rows have none. */
export interface EmailDeliveryInfo {
  success: boolean;
  delivery_status?: string | null;
  delivery_note?: string | null;
  delivered_at?: string | null;
  opened_at?: string | null;
  open_count?: number | null;
  clicked_at?: string | null;
  bounced_at?: string | null;
}

const STYLE: Record<string, [string, string]> = {
  sent: ["Sent – waiting for delivery", "bg-slate-100 text-slate-700"],
  delayed: ["Delayed – Brevo keeps trying", "bg-gold-100 text-gold-800"],
  delivered: ["Delivered – not opened yet", "bg-brand-50 text-brand-800"],
  opened: ["Opened", "bg-brand-700 text-white"],
  clicked: ["Opened – link clicked", "bg-brand-800 text-white"],
  bounced: ["Not delivered (bounced)", "bg-red-100 text-red-800"],
  blocked: ["Not delivered (blocked)", "bg-red-100 text-red-800"],
  spam: ["Marked as spam", "bg-red-100 text-red-800"],
};

/** "Delivered / Opened / Bounced…" for one email, with the times in the tooltip. */
export function EmailDelivery({ e }: { e: EmailDeliveryInfo }) {
  if (!e.success || !e.delivery_status) return null;
  const [label, cls] = STYLE[e.delivery_status] ?? [e.delivery_status, "bg-slate-100 text-slate-700"];
  const lines = [
    e.delivered_at && `Delivered ${formatDateTime(e.delivered_at)}`,
    e.opened_at && `First opened ${formatDateTime(e.opened_at)}${e.open_count && e.open_count > 1 ? ` (opened ${e.open_count} times)` : ""}`,
    e.clicked_at && `Link clicked ${formatDateTime(e.clicked_at)}`,
    e.bounced_at && `Not delivered ${formatDateTime(e.bounced_at)}`,
    e.delivery_note && `Reason: ${e.delivery_note}`,
  ].filter(Boolean).join("\n");
  const when = e.delivery_status === "opened" || e.delivery_status === "clicked" ? e.opened_at : e.delivery_status === "delivered" ? e.delivered_at : null;
  return (
    <span title={lines || undefined} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {label}{when ? ` · ${formatDateTime(when)}` : ""}
    </span>
  );
}

type LogRow = EmailDeliveryInfo & { id: string; email_type: string; to_email: string; subject: string; error: string | null; created_at: string };

/** The last emails (and SMS / WhatsApp) sent to a learner, with delivered / opened. */
export function EmailHistory({ studentId, action }: { studentId: string; action?: React.ReactNode }) {
  const q = useQuery({
    queryKey: ["email_log_student", studentId],
    queryFn: async () => {
      // Also the emails about the learner's application(s), sent before they were a learner.
      const { data: apps } = await supabase.from("applications").select("id").eq("student_id", studentId);
      const appIds = (apps ?? []).map((a: { id: string }) => a.id);
      let q = supabase.from("email_log").select("*");
      q = appIds.length ? q.or(`student_id.eq.${studentId},application_id.in.(${appIds.join(",")})`) : q.eq("student_id", studentId);
      const { data, error } = await q.order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return data as LogRow[];
    },
  });
  return (
    <Card>
      <CardHeader title="Emails sent" description="The last 30 messages to this learner (and about their application). Delivered / Opened show once Brevo reports it – hover over a label to see the times." />
      {action && <div className="border-b border-slate-100 px-5 py-3">{action}</div>}
      {q.isLoading ? <div className="p-5"><Spinner /></div>
        : q.error ? <p className="px-5 py-4 text-sm text-red-600">{(q.error as Error).message}</p>
        : !q.data?.length ? <p className="px-5 py-4 text-sm text-slate-500">No emails sent yet.</p>
        : (
          <ul className="divide-y divide-slate-100">
            {q.data.map((e) => (
              <li key={e.id} className="px-5 py-3 text-sm">
                <div className="font-medium text-slate-800">{e.subject}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{formatDateTime(e.created_at)} · {e.email_type.startsWith("sms:") ? "SMS" : e.email_type.startsWith("whatsapp:") ? "WhatsApp" : "Email"} {e.success ? "sent" : "failed"}</span>
                  <EmailDelivery e={e} />
                  <ViewSentEmail e={e} />
                </div>
                {!e.success && e.error && <div className="truncate text-xs text-red-600" title={e.error}>{e.error}</div>}
                {e.delivery_note && e.delivery_status && ["bounced", "blocked", "spam"].includes(e.delivery_status) && <div className="text-xs text-red-600">{e.delivery_note}</div>}
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
}

/**
 * "View" – opens the exact email that was sent (the copy the system keeps, update 075).
 * The copy is found by address + subject, sent at (nearly) the same moment as the log row.
 */
export function ViewSentEmail({ e }: { e: { email_type: string; to_email: string; subject: string; success: boolean; created_at: string } }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ html?: string; text?: string } | null>(null);
  if (!e.success || /^(sms|whatsapp):/.test(e.email_type)) return null;
  async function show() {
    setOpen(true); setState(null);
    const at = new Date(e.created_at).getTime();
    const { data, error } = await supabase.from("email_copies").select("html, created_at")
      .ilike("to_email", e.to_email.trim()).eq("subject", e.subject.replace(/\s+/g, " ").trim())
      .gte("created_at", new Date(at - 10 * 60_000).toISOString()).lte("created_at", new Date(at + 10 * 60_000).toISOString())
      .order("created_at", { ascending: false }).limit(5);
    if (error) return setState({ text: /email_copies/.test(error.message) ? "Run database update 075 in Supabase first (see the README)." : error.message });
    const rows = (data ?? []) as { html: string; created_at: string }[];
    const best = rows.sort((a, b) => Math.abs(new Date(a.created_at).getTime() - at) - Math.abs(new Date(b.created_at).getTime() - at))[0];
    setState(best ? { html: best.html } : { text: "No copy of this email is kept. Copies are kept for emails sent after update 075 and the new email function were installed." });
  }
  return (
    <>
      <button type="button" onClick={show} className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-brand-50">
        <Eye className="h-3 w-3" /> View email
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3" onClick={() => setOpen(false)}>
          <div className="flex h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3">
              <div className="min-w-0 text-sm">
                <div className="truncate font-semibold text-brand-900">{e.subject}</div>
                <div className="text-xs text-slate-500">To {e.to_email} · {formatDateTime(e.created_at)}</div>
              </div>
              <button onClick={() => setOpen(false)} className="text-slate-500 hover:text-slate-800" title="Close"><X className="h-5 w-5" /></button>
            </div>
            {!state ? <div className="p-6"><Spinner /></div>
              : state.html ? <iframe title="Sent email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={state.html.replace("<head>", '<head><base target="_blank">')} className="h-full w-full flex-1 bg-slate-50" />
              : <p className="p-6 text-sm text-slate-600">{state.text}</p>}
          </div>
        </div>
      )}
    </>
  );
}
