import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import QRCode from "qrcode";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Alert, Button, Spinner } from "@/components/ui";
import { logActivity } from "@/lib/activity";
import { supabase } from "@/lib/supabase";

export interface LetterData {
  found: boolean;
  student_number: string;
  first_names: string;
  surname: string;
  id_number: string | null;
  course: string | null;
  course_type: string | null;
  nqf_level: number | null;
  saqa_id: string | null;
  accreditation_number: string | null;
  cpd_accredited_by: string | null;
  duration: string | null;
  commencement: string | null;
  issued: string;
  institution: string | null;
  reg_number: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  signatory: string | null;
  signature_path: string | null;
}

const longDate = (d: string) => new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
const monthYear = (d: string) => new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-ZA", { month: "long", year: "numeric" });
/** "18 months" -> "18 Months" */
const titleCase = (s: string) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());

export function signatureUrl(path: string | null) {
  if (!path) return null;
  return supabase.storage.from("website").getPublicUrl(path).data.publicUrl;
}

const GREEN = "#0A4502";
const GREEN_DARK = "#063306";
const GOLD = "#E0C200";

/** QR code (as an image) for a link, used to verify the letter. */
function useQr(url?: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    QRCode.toDataURL(url, { margin: 0, width: 220, color: { dark: GREEN_DARK, light: "#ffffff" } }).then((d) => { if (live) setSrc(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [url]);
  return src;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr className="border-b border-slate-200 last:border-0">
      <th className="w-[38%] bg-brand-50 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide" style={{ color: GREEN }}>{label}</th>
      <td className="px-3 py-1.5 text-[13.5px]">{children}</td>
    </tr>
  );
}

/** The Confirmation of Enrolment letter on the Academy letterhead, A4. */
export function LetterBody({ d, verifyUrl }: { d: LetterData; verifyUrl?: string | null }) {
  const school = d.institution || "Christ Nursing Solution";
  const isCpd = d.course_type === "cpd";
  const addressLines = (d.address || "16 Market Street\nCity Centre\nKimberley\n8301").split(/\n|,\s*/).map((l) => l.trim()).filter(Boolean);
  const sig = signatureUrl(d.signature_path);
  const qr = useQr(verifyUrl);
  const website = d.website?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const programme = isCpd
    ? `${d.course ?? "Skills programme"} (skills programme)`
    : `${d.course ?? "Programme"}${d.nqf_level ? ` – NQF Level ${d.nqf_level}` : ""}`;

  return (
    <div className="letter-page relative mx-auto flex min-h-[297mm] w-full max-w-[210mm] flex-col overflow-hidden bg-white text-slate-900 shadow-sm print:h-[297mm] print:min-h-0 print:max-w-none print:shadow-none"
      style={{ fontFamily: "Inter, 'Segoe UI', Arial, sans-serif" }}>
      {/* Top band */}
      <div className="h-[5mm]" style={{ background: GREEN }} />
      <div className="h-[1.2mm]" style={{ background: GOLD }} />

      {/* Letterhead */}
      <header className="relative flex items-center gap-5 px-[16mm] pb-4 pt-6">
        <img src="/logo.png" alt="" className="h-[26mm] w-[26mm] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-display text-[23px] font-extrabold uppercase leading-tight tracking-wide" style={{ color: GREEN }}>{school}</div>
          <div className="font-display text-[13px] font-bold uppercase tracking-[0.35em]" style={{ color: "#B89D00" }}>Academy</div>
          <div className="mt-1.5 text-[10.5px] text-slate-500">Healthcare training &amp; skills development{d.reg_number ? <> · Reg. No. {d.reg_number}</> : null}</div>
        </div>
        <div className="shrink-0 border-l-2 pl-4 text-right text-[10.5px] leading-[1.55] text-slate-600" style={{ borderColor: GOLD }}>
          {d.phone && <div><span className="font-semibold" style={{ color: GREEN }}>T</span> {d.phone}</div>}
          {d.email && <div><span className="font-semibold" style={{ color: GREEN }}>E</span> {d.email}</div>}
          {website && <div><span className="font-semibold" style={{ color: GREEN }}>W</span> {website}</div>}
          {addressLines.slice(0, 2).map((l) => <div key={l}>{l}</div>)}
        </div>
      </header>
      <div className="mx-[16mm] h-[2px]" style={{ background: GREEN }} />
      <div className="mx-[16mm] mt-[2px] h-px" style={{ background: GOLD }} />

      {/* Watermark */}
      <img src="/letters/watermark.png" alt="" className="pointer-events-none absolute left-1/2 top-[38%] w-[62%] -translate-x-1/2 select-none opacity-[0.07]" />

      <main className="relative flex-1 px-[16mm] pt-5 text-[13.5px] leading-relaxed">
        <div className="flex justify-between text-[12px] text-slate-600">
          <div><span className="font-semibold text-slate-800">Our ref:</span> {d.student_number}</div>
          <div><span className="font-semibold text-slate-800">Date:</span> {longDate(d.issued)}</div>
        </div>

        <p className="mt-5">To whom it may concern</p>

        <h1 className="mt-4 text-center font-display text-[19px] font-extrabold uppercase tracking-[0.18em]" style={{ color: GREEN }}>Confirmation of Enrolment</h1>
        <div className="mx-auto mt-1.5 h-[3px] w-16 rounded" style={{ background: GOLD }} />

        <p className="mt-5">
          This letter confirms that the student named below is registered and enrolled at {school}. The information is correct as at {longDate(d.issued)}.
        </p>

        <table className="mt-4 w-full overflow-hidden rounded border border-slate-200 bg-white/90">
          <tbody>
            <Row label="Student number"><span className="font-mono font-bold" style={{ color: GREEN }}>{d.student_number}</span></Row>
            <Row label="Full name"><span className="font-semibold">{`${d.first_names} ${d.surname}`.toUpperCase()}</span></Row>
            {d.id_number && <Row label="ID number">{d.id_number}</Row>}
            <Row label="Programme">{programme}</Row>
            {isCpd ? (d.cpd_accredited_by && <Row label="Accreditation">CPD-accredited ({d.cpd_accredited_by})</Row>) : (
              <Row label="Accreditation">
                Quality Council for Trades and Occupations (QCTO)
                {d.accreditation_number && <> · Accreditation No. <strong>{d.accreditation_number}</strong></>}
              </Row>
            )}
            {!isCpd && d.saqa_id && <Row label="SAQA ID">{d.saqa_id}</Row>}
            {d.duration && <Row label="Duration">{titleCase(d.duration)}</Row>}
            <Row label="Commencement">{d.commencement ? monthYear(d.commencement) : "To be confirmed"}</Row>
            <Row label="Status"><span className="rounded-full bg-brand-100 px-2 py-0.5 text-[12px] font-semibold" style={{ color: GREEN }}>Enrolled</span></Row>
          </tbody>
        </table>

        <p className="mt-5">
          This letter serves as official confirmation of the student’s enrolment in the above-mentioned programme.
          Should you need any further information, please contact our office{d.phone ? <> on {d.phone}</> : null}{d.email ? <> or at {d.email}</> : null}.
        </p>

        <div className="mt-6 flex items-end justify-between gap-6">
          <div>
            <div>Yours sincerely,</div>
            {sig ? <img src={sig} alt="Stamp and signature" className="my-1 max-h-36 max-w-[85mm]" /> : <div className="h-16" />}
            <div className="w-56 border-t border-slate-400 pt-1">
              {d.signatory && <div className="font-semibold">{d.signatory}</div>}
              <div className="text-[12px] text-slate-600">{school}</div>
            </div>
          </div>
          {qr && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
              <img src={qr} alt="QR code to verify this letter" className="h-[22mm] w-[22mm]" />
              <div className="w-[30mm] text-[9.5px] leading-snug text-slate-500">
                <div className="font-semibold" style={{ color: GREEN }}>Verify this letter</div>
                Scan the code to view the original letter online.
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="relative mt-6">
        <div className="h-px" style={{ background: GOLD }} />
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 px-[12mm] py-2.5 text-center text-[9.5px] text-white" style={{ background: GREEN }}>
          <span className="font-semibold">{school}</span>
          <span className="opacity-50">|</span><span>{addressLines.join(", ")}</span>
          {d.phone && <><span className="opacity-50">|</span><span>{d.phone}</span></>}
          {website && <><span className="opacity-50">|</span><span>{website}</span></>}
        </div>
      </footer>
    </div>
  );
}

/** Public page from the learner's email (and the learner file / portal): view, print or save as PDF. */
export default function EnrolmentLetter() {
  const { token } = useParams();
  const q = useQuery({
    queryKey: ["enrolment-letter", token],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("enrolment_letter", { _token: token ?? "", _student_id: null });
      if (error) throw error;
      return data as LetterData;
    },
  });
  const d = q.data;

  // The letter has its own margins and coloured bands: print edge to edge.
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = "@media print { @page { size: A4; margin: 0; } }";
    document.head.appendChild(style);
    return () => { style.remove(); };
  }, []);

  function print() {
    if (d?.found) logActivity("print", "enrolment_letter", d.student_number, `Confirmation of enrolment – ${d.first_names} ${d.surname} (${d.student_number})`);
    window.print();
  }

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <div className="text-sm text-slate-600">Confirmation of enrolment</div>
        {d?.found && <Button variant="gold" onClick={print}><Printer className="h-4 w-4" /> Print / save as PDF</Button>}
      </div>
      {q.isLoading ? <Spinner /> : q.error || !d?.found ? (
        <div className="mx-auto max-w-xl px-4"><Alert>{q.error && /enrolment_letter/i.test(String((q.error as Error).message)) ? "Letters are not switched on yet. Run database update 044 in Supabase (see the README)." : "We could not find this letter. Please check the link, or contact the office."}</Alert></div>
      ) : <LetterBody d={d} verifyUrl={token ? `${window.location.origin}/letter/${token}` : null} />}
    </div>
  );
}
