import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, FileText, X } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";
import { supabase } from "@/lib/supabase";
import { dayDate, proofLink, REASON_LABELS, REASON_STATUS, useAbsenceReasons, type AbsenceReason, type PortalSession } from "@/lib/portal";
import type { Student } from "@/lib/types";
import { cn, formatDate, friendlyError, fullName, shortTime } from "@/lib/utils";

/** Administrators and facilitators check the proof learners upload for an absence. */
export default function AbsenceReasons() {
  const qc = useQueryClient();
  const reasons = useAbsenceReasons({ all: true });
  const groups = useTeachingGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const [view, setView] = useState<"pending" | "done">("pending");
  const [notice, setNotice] = useState<{ tone: "green" | "red"; text: string } | null>(null);

  const rows = reasons.data ?? [];
  const studentIds = [...new Set(rows.map((r) => r.student_id))];
  const sessionIds = [...new Set(rows.map((r) => r.session_id))];
  const extra = useQuery({
    queryKey: ["absence-reasons", "extra", studentIds.join(","), sessionIds.join(",")],
    enabled: rows.length > 0,
    queryFn: async () => {
      const [st, cs] = await Promise.all([
        supabase.from("students").select("id, first_names, surname, student_number").in("id", studentIds),
        supabase.from("class_sessions").select("*").in("id", sessionIds),
      ]);
      if (st.error) throw st.error;
      if (cs.error) throw cs.error;
      return { students: lookup(st.data as Student[]), sessions: lookup(cs.data as PortalSession[]) };
    },
  });

  if (reasons.data === null) {
    return (
      <div>
        <PageHeader title="Absence reasons" />
        <Alert tone="gold">Run database update 056 in Supabase to switch on absence reasons (see the README).</Alert>
      </div>
    );
  }

  const pending = rows.filter((r) => r.status === "pending");
  const done = rows.filter((r) => r.status !== "pending");
  const shown = view === "pending" ? pending : done;

  return (
    <div>
      <Link to="/attendance" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" /> Attendance</Link>
      <PageHeader title="Absence reasons"
        description="Learners who were absent upload a reason with proof (doctor's letter or other document). Word of mouth is not accepted. Accepting marks the absence as excused." />
      {notice && <div className="mb-4"><Alert tone={notice.tone}>{notice.text}</Alert></div>}
      <div className="mb-4 flex gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:inline-flex">
        {(["pending", "done"] as const).map((t) => (
          <button key={t} onClick={() => setView(t)}
            className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", view === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            {t === "pending" ? `To check (${pending.length})` : `Checked (${done.length})`}
          </button>
        ))}
      </div>
      <Card>
        {reasons.isLoading || (rows.length > 0 && extra.isLoading) ? <Spinner /> : reasons.error ? <div className="p-4"><Alert>{friendlyError(reasons.error)}</Alert></div> : !shown.length ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title={view === "pending" ? "Nothing to check" : "Nothing checked yet"} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((r) => (
              <ReasonRow key={r.id} r={r} student={extra.data?.students.get(r.student_id)} session={extra.data?.sessions.get(r.session_id)}
                groupName={groupMap.get(extra.data?.sessions.get(r.session_id)?.group_id ?? "")?.name}
                moduleName={(() => { const m = moduleMap.get(extra.data?.sessions.get(r.session_id)?.module_id ?? ""); return m ? m.code ?? m.title : undefined; })()}
                onDone={(text, tone) => { setNotice({ text, tone }); void qc.invalidateQueries({ queryKey: ["absence-reasons"] }); void qc.invalidateQueries({ queryKey: ["notifications"] }); }} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ReasonRow({ r, student, session, groupName, moduleName, onDone }: {
  r: AbsenceReason; student?: Student; session?: PortalSession; groupName?: string; moduleName?: string;
  onDone: (text: string, tone: "green" | "red") => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const st = REASON_STATUS[r.status];

  async function open() {
    try { window.open(await proofLink(r.file_path), "_blank", "noopener"); } catch (e) { setError(friendlyError(e)); }
  }
  async function review(accept: boolean) {
    setBusy(true);
    setError("");
    const { error } = await supabase.rpc("review_absence_reason", { _id: r.id, _accept: accept, _note: note.trim() || null });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    onDone(accept ? `Accepted – ${student ? fullName(student) : "the learner"}'s absence is now excused.` : "Not accepted – the learner was told why and can send new proof.", "green");
  }

  return (
    <li className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {student ? <Link to={`/students/${student.id}`} className="font-semibold text-brand-900 hover:underline">{fullName(student)}</Link> : <span className="font-semibold">Learner</span>}
            {student && <span className="font-mono text-xs text-slate-500">{student.student_number}</span>}
            <Badge tone={st.tone}>{st.label}</Badge>
            {session?.delivery === "online" && <Badge tone="blue">Online class</Badge>}
          </div>
          <div className="text-sm text-slate-500">
            Absent {session ? `${dayDate(session.session_date)} ${shortTime(session.start_time)}–${shortTime(session.end_time)}` : ""}
            {groupName ? ` · ${groupName}` : ""}{moduleName ? ` · ${moduleName}` : ""} · sent {formatDate(r.created_at)}
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={open}><FileText className="h-4 w-4" /> Open proof</Button>
      </div>
      <div className="rounded-xl bg-slate-50 p-3 text-sm">
        <div className="text-xs font-semibold uppercase text-slate-400">{REASON_LABELS[r.reason_type]}</div>
        <p className="whitespace-pre-wrap text-slate-800">{r.reason}</p>
        {r.file_name && <div className="mt-1 text-xs text-slate-500">Proof: {r.file_name}</div>}
        {r.review_note && <div className="mt-2 text-xs text-slate-600">Note: {r.review_note}</div>}
      </div>
      {error && <Alert>{error}</Alert>}
      {r.status === "pending" && (
        rejecting ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input className="min-w-[16rem] flex-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why not accepted? e.g. Letter has no doctor's stamp" />
            <Button size="sm" variant="danger" loading={busy} onClick={() => review(false)}>Not accepted</Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>Back</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={busy} onClick={() => review(true)}><Check className="h-4 w-4" /> Accept – mark excused</Button>
            <Button size="sm" variant="outline" onClick={() => setRejecting(true)}><X className="h-4 w-4" /> Not accepted…</Button>
          </div>
        )
      )}
    </li>
  );
}
