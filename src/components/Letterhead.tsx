import type { ReactNode } from "react";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { Watermark } from "@/components/Watermark";

const GREEN = "#0A4502";
const GOLD = "#E0C200";

/**
 * The academy letterhead (same design as the confirmation of enrolment letter):
 * green and gold bands, logo, name and contact details, the watermark behind the text
 * and the footer. Wrap every printed letter or form in it.
 */
export function LetterPage({ children, className = "" }: { children: ReactNode; className?: string }) {
  const st = useInstitutionSettings().data;
  const school = st?.institution_name || "Christ Nursing Solution";
  const name = school.replace(/\s+academy\s*$/i, "");
  const address = (st?.physical_address || "16 Market Street, Kimberley, 8301").split(/\n|,\s*/).map((l) => l.trim()).filter(Boolean);
  const website = st?.letter_website?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (
    <div className={`relative isolate mx-auto flex w-full max-w-[210mm] flex-col bg-white text-slate-900 shadow-sm print:max-w-none print:shadow-none ${className}`}
      style={{ fontFamily: "Inter, 'Segoe UI', Arial, sans-serif" }}>
      <Watermark />
      <div className="h-[5mm]" style={{ background: GREEN }} />
      <div className="h-[1.2mm]" style={{ background: GOLD }} />
      <header className="flex items-center gap-5 px-[14mm] pb-4 pt-6">
        <img src="/logo.png" alt="" className="h-[24mm] w-[24mm] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-display text-[21px] font-extrabold uppercase leading-tight tracking-wide" style={{ color: GREEN }}>{name}</div>
          <div className="font-display text-[12px] font-bold uppercase tracking-[0.35em]" style={{ color: "#B89D00" }}>Academy</div>
          <div className="mt-1.5 text-[10.5px] text-slate-500">Healthcare &amp; social care training{st?.company_registration_number ? <> · Reg. No. {st.company_registration_number}</> : null}</div>
        </div>
        <div className="shrink-0 border-l-2 pl-4 text-right text-[10.5px] leading-[1.55] text-slate-600" style={{ borderColor: GOLD }}>
          {st?.contact_phone && <div><span className="font-semibold" style={{ color: GREEN }}>T</span> {st.contact_phone}</div>}
          {st?.contact_email && <div><span className="font-semibold" style={{ color: GREEN }}>E</span> {st.contact_email}</div>}
          {website && <div><span className="font-semibold" style={{ color: GREEN }}>W</span> {website}</div>}
          {address.slice(0, 2).map((l) => <div key={l}>{l}</div>)}
        </div>
      </header>
      <div className="mx-[14mm] h-[2px]" style={{ background: GREEN }} />
      <div className="mx-[14mm] mt-[2px] h-px" style={{ background: GOLD }} />
      <main className="relative flex-1 px-[14mm] pb-6 pt-5 text-[13px] leading-relaxed">{children}</main>
      <footer className="relative mt-auto">
        <div className="h-px" style={{ background: GOLD }} />
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 px-[12mm] py-2.5 text-center text-[9.5px] text-white" style={{ background: GREEN }}>
          <span className="font-semibold">{school}</span>
          <span className="opacity-50">|</span><span>{address.join(", ")}</span>
          {st?.contact_phone && <><span className="opacity-50">|</span><span>{st.contact_phone}</span></>}
          {website && <><span className="opacity-50">|</span><span>{website}</span></>}
        </div>
      </footer>
    </div>
  );
}
