import { useParams } from "react-router-dom";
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

/** The Confirmation of Enrolment letter, A4. */
export function LetterBody({ d }: { d: LetterData }) {
  const school = d.institution || "Christ Nursing Solution";
  const isCpd = d.course_type === "cpd";
  const address = (d.address || "16 Market Street\nCity Centre\nKimberley\n8301").split(/\n|,\s*/).filter(Boolean);
  const sig = signatureUrl(d.signature_path);
  return (
    <div className="relative mx-auto min-h-[297mm] max-w-[210mm] overflow-hidden bg-white px-[18mm] py-[12mm] text-[15px] leading-relaxed text-slate-900 shadow-sm print:min-h-0 print:max-w-none print:p-0 print:shadow-none"
      style={{ fontFamily: "Calibri, Carlito, 'Segoe UI', Arial, sans-serif" }}>
      <img src="/letters/watermark.png" alt="" className="pointer-events-none absolute left-1/2 top-[32%] w-[78%] -translate-x-1/2 select-none" />
      <div className="relative">
        <div className="text-center">
          <img src="/logo.png" alt="" className="mx-auto h-24 w-24" />
          <div className="mt-1 text-xs">Reg: {d.reg_number}</div>
        </div>
        <div className="mt-1 flex justify-between text-xs leading-snug" style={{ fontFamily: "Arial, sans-serif" }}>
          <div>
            {d.contact_name && <div>{d.contact_name}</div>}
            {d.phone && <div>Tel: {d.phone.replace(/\s+/g, "")}</div>}
            {d.email && <div>Email: <span className="text-sky-700">{d.email}</span></div>}
            {d.website && <div>{d.website}</div>}
          </div>
          <div className="text-left">{address.map((l) => <div key={l}>{l}</div>)}</div>
        </div>
        <div className="mt-4 h-px bg-sky-700/50" />

        <h1 className="mt-5 text-center text-xl font-bold">CONFIRMATION OF ENROLMENT</h1>
        <p className="mt-3">This document confirms registration for the following student at {school}</p>
        <p>Student enrolment information is accurate as of: {longDate(d.issued)}</p>

        <div className="mt-2 bg-slate-400/70 px-1 font-bold">STUDENT DETAILS:</div>
        <div className="mt-4 space-y-0.5 text-[14px]">
          <div><strong>STUDENT NO:</strong> {d.student_number}</div>
          <div><strong>NAME &amp; SURNAME:</strong> {`${d.first_names} ${d.surname}`.toUpperCase()}</div>
          {d.id_number && <div><strong>ID NUMBER:</strong> {d.id_number}</div>}
        </div>

        <p className="mt-6 text-[16px] leading-[2.2]">
          The above-mentioned student is enrolled with {school} for the{" "}
          {isCpd ? (
            <>{d.course} skills programme{d.cpd_accredited_by ? <>, a CPD-accredited programme ({d.cpd_accredited_by})</> : null}.</>
          ) : (
            <>
              {d.course}{d.nqf_level ? ` (NQF Level ${d.nqf_level})` : ""} Programme, an accredited qualification offered under the Quality Council for Trades and Occupations (QCTO)
              {d.accreditation_number && <>, Accreditation Number: <strong>{d.accreditation_number}</strong></>}
              {d.saqa_id && <>, <strong>SAQA ID:</strong> {d.saqa_id}</>}.
            </>
          )}
        </p>

        <div className="mt-4 text-[16px]">
          {d.duration && <div><strong>Programme Duration:</strong> {titleCase(d.duration)}</div>}
          {d.commencement && <div><strong>Commencement Date:</strong> {monthYear(d.commencement)}</div>}
        </div>

        <p className="mt-5 text-[16px]">This letter serves as official confirmation of the student’s enrolment in the above-mentioned programme.</p>

        <div className="mt-8 text-[16px] leading-snug">
          <div>Sincerely,</div>
          {d.signatory && <div>{d.signatory}</div>}
          <div>{school}</div>
        </div>
        {sig && <img src={sig} alt="Stamp and signature" className="mx-auto mt-4 max-h-44" />}
      </div>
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
      ) : <LetterBody d={d} />}
    </div>
  );
}
