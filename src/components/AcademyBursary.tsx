import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GraduationCap } from "lucide-react";
import { Alert, Badge, Button, Input } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { useAcademyFunded } from "@/hooks/useAcademyFunded";
import { formatDate, friendlyError, fullName } from "@/lib/utils";

/** Refresh every list that counts money after a learner is marked or unmarked. */
function useRefresh() {
  const qc = useQueryClient();
  return () => ["academy-funded", "fee_accounts", "monthly-report", "expected-fees-month", "today", "reminder-learners", "no-payment-plan"]
    .forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

async function mark(ids: string[], on: boolean, note: string) {
  return supabase.from("students").update((on
    ? { academy_funded: true, academy_funded_note: note.trim() || null, academy_funded_since: new Date().toISOString().slice(0, 10) }
    : { academy_funded: false, academy_funded_note: null, academy_funded_since: null }) as never).in("id", ids);
}

/** On the learner's file (Tuition fees): mark or unmark an academy bursary. */
export function AcademyBursaryBox({ studentId, courseName }: { studentId: string; courseName?: string }) {
  const funded = useAcademyFunded();
  const refresh = useRefresh();
  const row = funded.data?.rows.find((r) => r.id === studentId);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (funded.data?.missing) return null;
  async function save(on: boolean) {
    if (!on && !confirm("Remove the academy bursary? The learner's school fees will count again (expected, outstanding, reminders).")) return;
    setBusy(true);
    const { error } = await mark([studentId], on, note);
    setBusy(false);
    if (error) return setMsg({ ok: false, text: friendlyError(error) + (/academy_funded/.test(error.message) ? " – run update 144 first." : "") });
    setMsg({ ok: true, text: on ? "Marked: academy bursary." : "Academy bursary removed." });
    setOpen(false); setNote(""); refresh();
  }
  return (
    <div className="border-b border-slate-100 px-5 py-3 text-sm">
      {msg && <div className="mb-2"><Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert></div>}
      {row ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-green-50 p-3">
          <GraduationCap className="h-5 w-5 text-green-700" />
          <div className="flex-1">
            <div className="font-semibold text-green-800">Academy bursary – the academy pays {courseName ? <>course 1: {courseName}</> : "this learner's studies"}</div>
            <div className="text-xs text-slate-600">
              {row.academy_funded_since && <>Since {formatDate(row.academy_funded_since)}. </>}{row.academy_funded_note}
              {funded.data?.partIds.has(studentId)
                ? " The learner pays their course 2 – its school fees, outstanding and monthly reminders are below."
                : " Not counted in fees expected, outstanding, arrears or money received, and no payment reminders."}
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => save(false)}>Remove</Button>
        </div>
      ) : open ? (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <div className="font-medium">Mark as academy bursary (the academy pays {courseName ? <>course 1: {courseName}</> : "this learner's studies"})</div>
          <Input placeholder="Note, e.g. full bursary from the academy 2026 (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="gold" disabled={busy} onClick={() => save(true)}>Mark academy bursary</Button>
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setOpen(true)}>
          <GraduationCap className="mr-1 inline h-3.5 w-3.5" />Academy bursary? Mark this learner (the academy pays their studies)
        </button>
      )}
    </div>
  );
}

/** Finance → Bursaries: every learner on an academy bursary, and a quick way to mark more. */
export function AcademyFundedList() {
  const funded = useAcademyFunded();
  const refresh = useRefresh();
  const [find, setFind] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const t = find.trim().toLowerCase();
  const search = useQuery({
    queryKey: ["academy-funded-find", t],
    enabled: t.length >= 2,
    queryFn: async () => {
      const { data } = await supabase.from("students").select("id, first_names, surname, student_number, status")
        .in("status", ["active", "pending"]).or(`first_names.ilike.%${t}%,surname.ilike.%${t}%,student_number.ilike.%${t}%`).limit(8);
      return (data ?? []) as { id: string; first_names: string; surname: string; student_number: string; status: string }[];
    },
  });
  async function save(ids: string[], on: boolean) {
    if (!on && !confirm("Remove the academy bursary? Their school fees will count again.")) return;
    const { error } = await mark(ids, on, note);
    if (error) return setMsg({ ok: false, text: friendlyError(error) + (/academy_funded/.test(error.message) ? " – run update 144 first." : "") });
    setMsg({ ok: true, text: on ? "Marked as academy bursary." : "Academy bursary removed." });
    setFind(""); refresh();
  }
  if (funded.data?.missing) return <div className="border-b border-slate-100 p-4"><Alert tone="gold">Run database update 144 in Supabase to mark learners on an academy bursary.</Alert></div>;
  const rows = funded.data?.rows ?? [];
  return (
    <div className="border-b border-slate-100 p-4">
      <div className="mb-1 flex items-center gap-2 font-semibold text-brand-900"><GraduationCap className="h-5 w-5" /> Academy bursaries ({rows.length})</div>
      <p className="mb-3 text-xs text-slate-500">Learners whose studies the academy itself pays. Their school fees are not counted in fees expected, outstanding, arrears or money received, and they get no payment reminders.</p>
      {msg && <div className="mb-2"><Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert></div>}
      <div className="mb-3 flex flex-wrap gap-2">
        <Input className="w-64" placeholder="Find a learner to mark (name or number)…" value={find} onChange={(e) => setFind(e.target.value)} />
        <Input className="w-64" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {t.length >= 2 && (
        <ul className="mb-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {(search.data ?? []).filter((s) => !funded.data?.ids.has(s.id)).map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span>{fullName(s)} <span className="text-xs text-slate-500">{s.student_number}</span></span>
              <Button size="sm" variant="gold" onClick={() => save([s.id], true)}>Mark academy bursary</Button>
            </li>
          ))}
          {search.data && !search.data.filter((s) => !funded.data?.ids.has(s.id)).length && <li className="px-3 py-2 text-slate-500">Nobody found.</li>}
        </ul>
      )}
      {rows.length > 0 && (
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={`/students/${r.id}`} className="font-medium hover:text-brand-700 hover:underline">{fullName(r)}</Link>
              <span className="text-xs text-slate-500"> {r.student_number}</span>{" "}
              <Badge tone="green">Academy bursary</Badge>
              {r.academy_funded_note && <span className="text-xs text-slate-600"> – {r.academy_funded_note}</span>}
              {r.academy_funded_since && <span className="text-xs text-slate-400"> (since {formatDate(r.academy_funded_since)})</span>}
              {" "}<button type="button" className="text-xs text-red-700 hover:underline" onClick={() => save([r.id], false)}>Remove</button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
