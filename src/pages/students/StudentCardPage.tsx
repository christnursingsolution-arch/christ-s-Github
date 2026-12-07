import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toPng } from "html-to-image";
import { ArrowLeft, Download, ExternalLink, Printer, RefreshCw, Save } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { CardBack, CardFront, cardDataFor, cardLink, loadPhotos } from "@/components/StudentCard";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { logActivity, usePrintLog } from "@/lib/activity";
import { supabase } from "@/lib/supabase";
import { formatDate, friendlyError, fullName } from "@/lib/utils";
import { useStudentFile } from "./StudentProfile";

export type PrintMode = "card" | "a4";

/** Print layout: a card printer takes one card per page; on A4 the cards are laid out to cut out. */
export function PrintStyle({ mode }: { mode: PrintMode }) {
  return (
    <style>{"@media print { * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } } " + (mode === "card"
      ? "@media print { @page { size: 85.6mm 54mm; margin: 0 } .card-sheet { display: block !important; } .card-sheet > * { break-after: page; margin: 0 !important; } }"
      : "@media print { @page { size: A4; margin: 10mm } .card-sheet > * { outline: 0.2mm dashed #94a3b8; } }")}
    </style>
  );
}

async function downloadPng(node: HTMLElement, fileName: string) {
  const url = await toPng(node, { pixelRatio: 4, cacheBust: true, backgroundColor: "#ffffff" });
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
}

/** One learner's student card: print, download, set the expiry date, or reissue a lost card. */
export default function StudentCardPage() {
  const { id } = useParams();
  const { student } = useStudentFile(id);
  const quals = useQualifications();
  const groups = useGroups();
  const settings = useInstitutionSettings();
  const queryClient = useQueryClient();
  const front = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<PrintMode>("a4");
  const [validUntil, setValidUntil] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ tone: "red" | "green"; text: string } | null>(null);

  const s = student.data;
  const photo = useQuery({
    queryKey: ["student-card-photo", s?.photo_path],
    enabled: Boolean(s?.photo_path),
    queryFn: async () => (await loadPhotos([s!.photo_path!]))[s!.photo_path!] ?? null,
  });
  useEffect(() => { if (s) setValidUntil(s.card_valid_until ?? ""); }, [s]);

  usePrintLog(s ? { type: "student_card", id: s.id, label: `${s.student_number} – ${fullName(s)}` } : null);

  if (student.isLoading || settings.isLoading) return <Spinner />;
  if (student.error || !s) return <Alert>{student.error ? friendlyError(student.error) : "Learner not found."}</Alert>;
  if (!s.card_token) return <Alert tone="gold">Student cards are not set up yet. Run migration 032 in Supabase (see the README), then reload this page.</Alert>;

  const data = cardDataFor(s, quals.data, groups.data, photo.data ?? null, settings.data);
  const label = `${s.student_number} – ${fullName(s)}`;
  const refresh = () => { queryClient.invalidateQueries({ queryKey: ["student", id] }); queryClient.invalidateQueries({ queryKey: ["students"] }); };

  async function download() {
    setBusy("download"); setMessage(null);
    try {
      await downloadPng(front.current!, `Student card ${s!.student_number} (front).png`);
      await downloadPng(back.current!, `Student card ${s!.student_number} (back).png`);
      logActivity("download", "student_card", s!.id, label);
    } catch (e) {
      setMessage({ tone: "red", text: `The picture could not be made: ${friendlyError(e)}` });
    } finally { setBusy(""); }
  }

  async function saveValid() {
    setBusy("valid"); setMessage(null);
    const { error } = await supabase.from("students").update({ card_valid_until: validUntil || null } as never).eq("id", s!.id);
    setBusy("");
    if (error) return setMessage({ tone: "red", text: friendlyError(error) });
    setMessage({ tone: "green", text: "Saved. Print the card again so the new date is on it." });
    refresh();
  }

  async function reissue() {
    if (!window.confirm("Make a NEW card for this learner?\n\nThe old card (lost or damaged) stops working straight away – at the gate it will show “Card not recognised”. Print the new card afterwards.")) return;
    setBusy("reissue"); setMessage(null);
    const { error } = await supabase.from("students").update({ card_token: crypto.randomUUID(), card_issued_at: new Date().toISOString() } as never).eq("id", s!.id);
    setBusy("");
    if (error) return setMessage({ tone: "red", text: friendlyError(error) });
    setMessage({ tone: "green", text: "New card made – the old one no longer works. Print or download the new card now." });
    refresh();
  }

  return (
    <div>
      <PrintStyle mode={mode} />
      <div className="print:hidden">
        <PageHeader
          title="Student card"
          description={`${fullName(s)} · ${s.student_number}`}
          actions={<Link to={`/students/${s.id}`}><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Learner file</Button></Link>}
        />
        {s.status !== "active" && <div className="mb-4"><Alert tone="gold">This learner's status is “{s.status}”. The card will show NOT ALLOWED at the gate until the learner is active.</Alert></div>}
        {!s.photo_path && <div className="mb-4"><Alert tone="gold">No photograph yet. Upload one on the learner file (camera button next to the picture) so the face shows on the card.</Alert></div>}
        {message && <div className="mb-4"><Alert tone={message.tone}>{message.text}</Alert></div>}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px] print:block">
        <Card className="print:border-0 print:shadow-none">
          <div className="print:hidden"><CardHeader title="Front and back" description="Exact bank-card size (85.6 × 54 mm)." /></div>
          <div className="card-sheet flex flex-wrap gap-6 p-6 print:gap-[4mm] print:p-0">
            <CardFront ref={front} data={data} />
            <CardBack ref={back} data={data} />
          </div>
        </Card>

        <div className="space-y-6 print:hidden">
          <Card>
            <CardHeader title="Print or download" />
            <div className="space-y-4 p-5">
              <Field label="Printing on">
                <Select value={mode} onChange={(e) => setMode(e.target.value as PrintMode)}>
                  <option value="a4">A4 paper (cut out, then laminate)</option>
                  <option value="card">Card printer (PVC card)</option>
                </Select>
              </Field>
              <Button variant="gold" className="w-full" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / save as PDF</Button>
              <Button variant="outline" className="w-full" onClick={download} disabled={busy === "download"}><Download className="h-4 w-4" /> {busy === "download" ? "Preparing…" : "Download (pictures)"}</Button>
              <p className="text-xs text-slate-500">
                In the print window choose <b>Margins: None</b> for a card printer, and switch on <b>Background graphics</b> so the colours print.
              </p>
            </div>
          </Card>
          <Card>
            <CardHeader title="Card details" />
            <div className="space-y-4 p-5">
              <Field label="Valid until" hint="Leave empty to use the end date of the learner's class.">
                <div className="flex gap-2">
                  <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
                  <Button variant="outline" onClick={saveValid} disabled={busy === "valid"}><Save className="h-4 w-4" /></Button>
                </div>
              </Field>
              <p className="text-sm text-slate-600">Card issued: <b>{s.card_issued_at ? formatDate(s.card_issued_at) : "—"}</b></p>
              <a href={cardLink(s.card_token)} target="_blank" rel="noopener" className="flex items-center gap-1 text-sm text-brand-700 hover:underline">
                <ExternalLink className="h-4 w-4" /> Open what the QR code shows
              </a>
              <Button variant="outline" className="w-full text-red-600 hover:bg-red-50" onClick={reissue} disabled={busy === "reissue"}>
                <RefreshCw className="h-4 w-4" /> Card lost? Make a new card
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
