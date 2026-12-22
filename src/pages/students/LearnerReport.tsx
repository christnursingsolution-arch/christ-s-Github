import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Mail, Printer } from "lucide-react";
import { toCanvas } from "html-to-image";
import { jsPDF } from "jspdf";
import { Alert, Button, Card, Field, Input, PageHeader, Spinner, Textarea } from "@/components/ui";
import { LetterPage } from "@/components/Letterhead";
import { useLearnerScore } from "@/components/LearnerScore";
import { useFeeSchedule } from "@/components/TuitionPanel";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useInstitutionSettings, useModules, useQualifications } from "@/hooks/useReferenceData";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { useMySignature } from "@/lib/staffSignature";
import type { Assessment, AssessmentResult, LearnerHours } from "@/lib/types";
import { ASSESSMENT_TYPE_LABELS, formatDate, formatHours, formatRand, friendlyError, fullName, OUTCOME_LABELS, STATUS_LABELS } from "@/lib/utils";
import { useStudentFile } from "./StudentProfile";

const GREEN = "#0A4502";
type Result = AssessmentResult & { assessments: Assessment | null };
interface Sub { id: string; mark: number | null; feedback: string | null; submitted_at: string; online_items: { title: string; total_marks: number | null; due_date: string | null; module_id: string | null; kind: string } | null }
interface Att { status: string; class_sessions: { session_date: string; content_covered: string | null; module_id: string | null; session_type?: string | null } | null }

function H({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 mt-4 border-b pb-0.5 text-[12px] font-bold uppercase tracking-wide" style={{ color: GREEN, borderColor: "#E0C200" }}>{children}</h3>;
}
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex gap-2"><span className="w-36 shrink-0 text-slate-500">{k}</span><span className="font-medium">{v || "—"}</span></div>;
}

/** One learner's report on the letterhead: details, attendance & hours, marks, learner score and (admins) fees. Print or save as PDF. */
export default function LearnerReport() {
  const { id } = useParams();
  const { isAdmin, profile } = useAuth();
  const { student } = useStudentFile(id);
  const s = student.data;
  const quals = useQualifications();
  const groups = useGroups();
  const modules = useModules();
  const settings = useInstitutionSettings();
  const score = useLearnerScore(id!);
  const fees = useFeeSchedule(id!, isAdmin);
  const sig = useMySignature();
  const [comment, setComment] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const page = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [mailOpen, setMailOpen] = useState(false);
  const [mailTo, setMailTo] = useState("");
  const [mailMsg, setMailMsg] = useState("");
  const [mailing, setMailing] = useState(false);
  const [mailResult, setMailResult] = useState<{ ok: boolean; text: string } | null>(null);

  const hours = useQuery({
    queryKey: ["learner_hours", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("learner_hours").select("*").eq("student_id", id!).maybeSingle();
      if (error) throw error;
      return data as LearnerHours | null;
    },
  });
  const results = useQuery({
    queryKey: ["student_assessments", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("assessment_results").select("*, assessments(*)").eq("student_id", id!);
      if (error) throw error;
      return ((data ?? []) as Result[]).filter((r) => r.assessments)
        .sort((x, y) => x.assessments!.assessment_date.localeCompare(y.assessments!.assessment_date));
    },
  });
  const att = useQuery({
    queryKey: ["learner-report-attendance", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("attendance").select("status, class_sessions(session_date, content_covered, module_id, session_type)").eq("student_id", id!);
      if (error) throw error;
      return ((data ?? []) as unknown as Att[]).filter((a) => a.class_sessions)
        .sort((x, y) => y.class_sessions!.session_date.localeCompare(x.class_sessions!.session_date));
    },
  });

  // Assignments / tasks handed in online and marked by the facilitator.
  const subs = useQuery({
    queryKey: ["learner-report-submissions", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("online_submissions" as never).select("id, mark, feedback, submitted_at, online_items(title, total_marks, due_date, module_id, kind)").eq("student_id", id!);
      if (error) return [] as Sub[]; // online learning not switched on
      return ((data ?? []) as unknown as Sub[]).filter((x) => x.online_items)
        .sort((x, y) => x.submitted_at.localeCompare(y.submitted_at));
    },
  });

  /** The report as an A4 PDF (a long report continues on the next page). */
  async function makePdf() {
      const canvas = await toCanvas(page.current!, { pixelRatio: 2, cacheBust: true, backgroundColor: "#ffffff" });
      const pdf = new jsPDF({ unit: "mm", format: "a4" });
      const W = 210, H = 297, pageH = Math.floor((canvas.width * H) / W);
      for (let y = 0, n = 0; y < canvas.height; y += pageH, n++) {
        const part = document.createElement("canvas");
        part.width = canvas.width; part.height = Math.min(pageH, canvas.height - y);
        const g = part.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, part.width, part.height);
        g.drawImage(canvas, 0, -y);
        if (n) pdf.addPage();
        pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, W, (part.height * W) / part.width);
      }
      return pdf;
  }
  const pdfName = () => `Learner report ${s!.student_number} ${fullName(s!)}.pdf`.replace(/[^\w.\- ]+/g, "_");

  async function downloadPdf() {
    if (!page.current || !s) return;
    setSaving(true);
    try {
      (await makePdf()).save(pdfName());
    } catch (e) {
      alert("The PDF could not be made: " + friendlyError(e) + "\n\nUse Print / save as PDF instead.");
    } finally { setSaving(false); }
  }

  /** Email the report as a PDF attachment (Management / administrators). */
  async function emailPdf() {
    if (!page.current || !s) return;
    setMailResult(null);
    if (!mailTo.trim()) return setMailResult({ ok: false, text: "Type the email address." });
    setMailing(true);
    try {
      const blob = (await makePdf()).output("blob");
      const path = `mail/${crypto.randomUUID()}/${pdfName()}`;
      const up = await supabase.storage.from("application-files").upload(path, blob, { contentType: "application/pdf" });
      if (up.error) throw up.error;
      const body = (mailMsg.trim() || `Dear ${s.first_names}\n\nPlease find attached your learner progress report.`) + `\n\nKind regards\n${settings.data?.institution_name || "Christ Nursing Solution Academy"}`;
      const r = await sendLoginEmail({ run: "mail-send", to: mailTo.trim(), subject: `Learner report – ${fullName(s)} (${s.student_number})`, body, attachments: [{ path, name: pdfName() }] });
      setMailResult({ ok: r.ok, text: r.ok ? (r.message || `Sent to ${mailTo.trim()}.`) : r.message || "The email could not be sent." });
    } catch (e) {
      setMailResult({ ok: false, text: friendlyError(e) });
    } finally { setMailing(false); }
  }

  if (student.isLoading) return <Spinner />;
  if (student.error || !s) return <Alert>{student.error ? friendlyError(student.error) : "Learner not found."}</Alert>;

  const q = quals.data?.find((x) => x.id === s.qualification_id);
  const g = groups.data?.find((x) => x.id === s.group_id);
  const mods = lookup(modules.data);
  const h = hours.data;
  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
  const sessions = (att.data ?? []).filter((a) => inRange(a.class_sessions!.session_date));
  const marked = sessions.filter((a) => a.status !== "excused");
  const attended = marked.filter((a) => a.status === "present" || a.status === "late").length;
  const pct = marked.length ? Math.round((attended / marked.length) * 100) : null;
  const res = (results.data ?? []).filter((r) => inRange(r.assessments!.assessment_date) && (isAdmin || r.assessments!.published));
  const comp = res.filter((r) => r.outcome === "competent").length;
  const nyc = res.filter((r) => r.outcome === "not_yet_competent").length;
  const feeRows = fees.data ?? [];
  const outstanding = feeRows.reduce((t, r) => t + Number(r.balance), 0);
  const overdue = feeRows.filter((r) => r.status === "overdue").reduce((t, r) => t + Number(r.balance), 0);
  const paid = feeRows.reduce((t, r) => t + Number(r.paid), 0);
  const min = settings.data?.minimum_attendance_percent ?? 80;
  const period = from || to ? `${from ? formatDate(from) : "start"} – ${to ? formatDate(to) : "today"}` : "Whole course to date";
  const hourRows: [string, number, number | null | undefined][] = [
    ["Knowledge (KM)", Number(h?.knowledge_hours ?? 0), q?.knowledge_hours],
    ["Practical (PM)", Number(h?.practical_hours ?? 0), q?.practical_hours],
    ["Work experience (WM)", Number(h?.work_experience_hours ?? 0), q?.work_experience_hours],
    ["Total notional hours", Number(h?.total_hours ?? 0), q?.notional_hours],
  ];

  return (
    <div>
      <div className="print:hidden">
        <PageHeader title="Learner report" description={`${fullName(s)} · ${s.student_number}. Choose a period (optional), add a comment, then print or save as PDF.`}
          actions={<>
            <Link to={`/students/${s.id}`}><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Learner file</Button></Link>
            <Button variant="gold" loading={saving} onClick={downloadPdf}><Download className="h-4 w-4" /> Download PDF</Button>
            {isAdmin && <Button variant="outline" onClick={() => { setMailTo(s.email ?? ""); setMailOpen((o) => !o); setMailResult(null); }}><Mail className="h-4 w-4" /> Email</Button>}
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
          </>} />
        {isAdmin && mailOpen && (
          <Card className="mb-4">
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Send to (email address)" required><Input type="email" value={mailTo} onChange={(e) => setMailTo(e.target.value)} placeholder="learner, parent or sponsor" /></Field>
              <div className="text-xs text-slate-500 sm:pt-6">The report is attached as a PDF. Separate more addresses with a comma. Only send it to the learner or people the learner agreed to (POPIA).</div>
              <div className="sm:col-span-2"><Field label="Message (optional)"><Textarea rows={3} value={mailMsg} onChange={(e) => setMailMsg(e.target.value)} placeholder={`Dear ${s.first_names}\n\nPlease find attached your learner progress report.`} /></Field></div>
              {mailResult && <div className="sm:col-span-2"><Alert tone={mailResult.ok ? "green" : "red"}>{mailResult.text}</Alert></div>}
              <div className="sm:col-span-2"><Button variant="gold" loading={mailing} onClick={emailPdf}><Mail className="h-4 w-4" /> Send the report</Button></div>
            </div>
          </Card>
        )}
        <Card className="mb-4">
          <div className="grid gap-4 p-5 sm:grid-cols-3">
            <Field label="From (optional)"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To (optional)"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <div className="text-xs text-slate-500 sm:pt-6">Hours are always for the whole course. The period applies to attendance and marks. Fees are shown to Management and administrators only.</div>
            <div className="sm:col-span-3"><Field label="Comment from the facilitator / office (printed on the report)"><Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Thandi participates well in class and is on track to complete the programme." /></Field></div>
          </div>
        </Card>
      </div>

      <style>{"@media print { @page { size: A4; margin: 0 } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }"}</style>
      <p className="mb-2 text-xs text-slate-500 sm:hidden print:hidden">On a phone: swipe left and right to read the whole page, or press Download PDF.</p>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 print:overflow-visible"><div ref={page} className="w-[210mm] sm:w-auto print:w-auto"><LetterPage className="min-h-[297mm]">
        <div className="text-center">
          <div className="font-display text-[18px] font-extrabold uppercase tracking-wide" style={{ color: GREEN }}>Learner progress report</div>
          <div className="text-[11px] text-slate-500">{period} · printed {formatDate(new Date().toISOString())}</div>
        </div>

        <H>Learner</H>
        <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 text-[12px]">
          <Row k="Name" v={fullName(s)} />
          <Row k="Student number" v={s.student_number} />
          <Row k="ID / passport" v={s.id_number} />
          <Row k="Status" v={STATUS_LABELS[s.status] ?? s.status} />
          <Row k="Programme" v={q?.title} />
          <Row k="Class" v={g?.name} />
          <Row k="Learning mode" v={s.learning_mode ? String(s.learning_mode).replace(/_/g, " ") : null} />
          <Row k="Registered" v={s.registration_date ? formatDate(s.registration_date) : formatDate(s.created_at)} />
        </div>

        <H>Attendance</H>
        {att.isLoading ? <Spinner /> : !marked.length ? <p className="text-[12px] text-slate-500">No registers recorded{from || to ? " in this period" : ""}.</p> : (
          <p className="text-[12px]">
            Attended <strong>{attended}</strong> of <strong>{marked.length}</strong> classes – <strong style={{ color: pct! >= min ? GREEN : "#b91c1c" }}>{pct}%</strong>
            {" "}(minimum {min}%). Absent: {marked.filter((a) => a.status === "absent").length} · Late: {marked.filter((a) => a.status === "late").length} · Excused: {sessions.length - marked.length}
          </p>
        )}

        {q?.course_type !== "cpd" && <>
          <H>Hours (whole course)</H>
          <table className="w-full text-[12px]">
            <thead><tr className="text-left text-slate-500"><th className="font-medium">Component</th><th className="font-medium">Done</th><th className="font-medium">Required</th><th className="font-medium">Progress</th></tr></thead>
            <tbody>
              {hourRows.map(([label, done, req]) => (
                <tr key={label} className={label.startsWith("Total") ? "border-t font-semibold" : ""}>
                  <td>{label}</td><td>{formatHours(done)} h</td><td>{req ? `${formatHours(req)} h` : "—"}</td>
                  <td>{req ? `${Math.min(100, Math.round((done / Number(req)) * 100))}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>}

        <H>Assessment results</H>
        {results.isLoading ? <Spinner /> : !res.length ? <p className="text-[12px] text-slate-500">No results{from || to ? " in this period" : " yet"}.</p> : (
          <>
            <table className="w-full text-[11.5px]">
              <thead><tr className="text-left text-slate-500"><th className="font-medium">Date</th><th className="font-medium">Module</th><th className="font-medium">Assessment</th><th className="font-medium">Type</th><th className="font-medium">Mark</th><th className="font-medium">Outcome</th></tr></thead>
              <tbody>
                {res.map((r) => {
                  const a = r.assessments!; const m = a.module_id ? mods.get(a.module_id) : undefined;
                  return (
                    <tr key={r.id} className="border-t border-slate-100 align-top">
                      <td className="whitespace-nowrap pr-2">{formatDate(a.assessment_date)}</td>
                      <td className="pr-2">{m ? (m.code || m.title) : "General"}</td>
                      <td className="pr-2">{a.title}{a.attempt > 1 ? " (re-assessment)" : ""}</td>
                      <td className="pr-2">{ASSESSMENT_TYPE_LABELS[a.assessment_type]?.split(" (")[0]}</td>
                      <td className="whitespace-nowrap pr-2">{r.status === "absent" ? "Absent" : r.status === "exempt" ? "Exempt" : r.marks != null ? `${Number(r.marks)}/${Number(a.total_marks)} (${Number(r.percent)}%)` : "—"}</td>
                      <td>{r.outcome ? OUTCOME_LABELS[r.outcome] : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-1 text-[11.5px]">Competent: <strong>{comp}</strong> · Not yet competent: <strong>{nyc}</strong></p>
          </>
        )}

        {(() => {
          const list = (subs.data ?? []).filter((x) => inRange(x.submitted_at.slice(0, 10)));
          if (!list.length) return null;
          const markedList = list.filter((x) => x.mark != null && x.online_items!.total_marks);
          const avg = markedList.length ? Math.round(markedList.reduce((t, x) => t + (Number(x.mark) / Number(x.online_items!.total_marks)) * 100, 0) / markedList.length) : null;
          return <>
            <H>Assignments handed in</H>
            <table className="w-full text-[11.5px]">
              <thead><tr className="text-left text-slate-500"><th className="font-medium">Handed in</th><th className="font-medium">Module</th><th className="font-medium">Assignment / task</th><th className="font-medium">Mark</th><th className="font-medium">Feedback</th></tr></thead>
              <tbody>
                {list.map((x) => {
                  const it = x.online_items!; const m = it.module_id ? mods.get(it.module_id) : undefined;
                  return (
                    <tr key={x.id} className="border-t border-slate-100 align-top">
                      <td className="whitespace-nowrap pr-2">{formatDate(x.submitted_at)}</td>
                      <td className="pr-2">{m ? (m.code || m.title) : "—"}</td>
                      <td className="pr-2">{it.title}</td>
                      <td className="whitespace-nowrap pr-2">{x.mark == null ? "Not marked yet" : it.total_marks ? `${Number(x.mark)}/${Number(it.total_marks)} (${Math.round((Number(x.mark) / Number(it.total_marks)) * 100)}%)` : Number(x.mark)}</td>
                      <td>{x.feedback || ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-1 text-[11.5px]">Handed in: <strong>{list.length}</strong> · Marked: <strong>{markedList.length}</strong>{avg != null && <> · Average: <strong>{avg}%</strong></>}</p>
          </>;
        })()}

        {score.data && <>
          <H>Learner score</H>
          <p className="text-[12px]"><strong className="text-[14px]">{score.data.score}/100</strong> – {score.data.band}</p>
          <div className="grid grid-cols-2 gap-x-6 text-[11.5px]">
            {score.data.parts.filter((p) => isAdmin || p.key !== "payments").map((p) => (
              <div key={p.key}>{p.label}: <strong>{p.score == null ? "—" : `${Math.round(p.score)}%`}</strong> <span className="text-slate-500">({p.detail})</span></div>
            ))}
          </div>
        </>}

        {isAdmin && feeRows.length > 0 && <>
          <H>Fees</H>
          <p className="text-[12px]">Paid: <strong>{formatRand(paid)}</strong> · Still to pay: <strong>{formatRand(outstanding)}</strong> · Overdue: <strong style={{ color: overdue > 0 ? "#b91c1c" : GREEN }}>{formatRand(overdue)}</strong></p>
        </>}

        {comment.trim() && <>
          <H>Comment</H>
          <p className="whitespace-pre-wrap text-[12px]">{comment.trim()}</p>
        </>}

        <div className="mt-8 flex items-end justify-between gap-6 text-[12px]">
          <div>
            {sig.data?.signature ? <img src={sig.data.signature} alt="" className="h-14 max-w-[60mm] object-contain" /> : <div className="h-14" />}
            <div className="w-[60mm] border-t border-slate-400 pt-1">
              <div className="font-semibold">{sig.data?.full_name || profile?.full_name || ""}</div>
              <div className="text-slate-500">{sig.data?.job_title || "For the institution"}</div>
            </div>
          </div>
          <div className="text-right text-slate-500">Date: {formatDate(new Date().toISOString())}</div>
        </div>
      </LetterPage></div></div>
    </div>
  );
}
