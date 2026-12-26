import { forwardRef, useEffect, useState } from "react";
import QRCode from "qrcode";
import { UserRound } from "lucide-react";
import { supabase, STUDENT_FILES_BUCKET } from "@/lib/supabase";
import type { InstitutionSettings, LearnerGroup, Qualification, Student } from "@/lib/types";
import { formatDate } from "@/lib/utils";

/**
 * Student cards (migration 032).
 * The QR code holds a web link with a secret card number (card_token), never the ID number:
 *   https://<your site>/card/<card_token>
 * Any phone camera opens it. Staff who are signed in see the photo and fees; others only see whether the card is valid.
 * Reissuing a card (lost card) changes the token, so the old card stops working.
 */
export const cardLink = (token: string) => `${window.location.origin}/card/${token}`;

/** Pulls the card number out of whatever a scanner read (the full link, or just the number). */
export function tokenFromScan(text: string): string | null {
  const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return m ? m[0].toLowerCase() : null;
}

/** Loads a picture as a data: URL so it is embedded in downloads and prints (no expiring links). */
async function asDataUrl(url: string): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Signed photo links for many learners at once, turned into embedded pictures. */
export async function loadPhotos(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data } = await supabase.storage.from(STUDENT_FILES_BUCKET).createSignedUrls(unique, 600);
  const out: Record<string, string> = {};
  await Promise.all((data ?? []).map(async (d) => {
    if (d.signedUrl && d.path) { const u = await asDataUrl(d.signedUrl); if (u) out[d.path] = u; }
  }));
  return out;
}

export function useQr(text: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return setSrc(null);
    let live = true;
    QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, width: 360, color: { dark: "#0b2545", light: "#ffffff" } })
      .then((u) => live && setSrc(u), () => live && setSrc(null));
    return () => { live = false; };
  }, [text]);
  return src;
}

export interface CardData {
  student: Pick<Student, "first_names" | "surname" | "student_number" | "card_token" | "card_valid_until" | "status">;
  programme: string | null;
  className: string | null;
  validUntil: string | null;
  photo: string | null;
  /** CPD skills courses (e.g. Clinical / Foundation Nursing Skills): no accreditation number on the card. */
  cpd?: boolean;
  settings: Pick<InstitutionSettings, "institution_name" | "contact_phone" | "contact_email" | "physical_address" | "accreditation_number"> | undefined;
}

export function cardDataFor(student: Student, quals: Qualification[] | undefined, groups: LearnerGroup[] | undefined, photo: string | null, settings: InstitutionSettings | null | undefined): CardData {
  const group = groups?.find((g) => g.id === student.group_id);
  return {
    student,
    programme: quals?.find((q) => q.id === student.qualification_id)?.title ?? null,
    cpd: quals?.find((q) => q.id === student.qualification_id)?.course_type === "cpd",
    className: group?.name ?? null,
    validUntil: student.card_valid_until ?? group?.end_date ?? null,
    photo,
    settings: settings ?? undefined,
  };
}

const CARD = "relative h-[54mm] w-[85.6mm] shrink-0 overflow-hidden rounded-[3mm] bg-white text-brand-950 shadow-md print:rounded-none print:shadow-none";

/** Front of the card – the size of a bank card (85.6 × 54 mm). */
export const CardFront = forwardRef<HTMLDivElement, { data: CardData }>(({ data }, ref) => {
  const { student: s, settings } = data;
  const qr = useQr(s.card_token ? cardLink(s.card_token) : null);
  const name = settings?.institution_name || "Christ Nursing Solution Academy";
  return (
    <div ref={ref} className={CARD} style={{ fontFamily: "Inter, Arial, sans-serif" }}>
      <div className="flex h-[13mm] items-center gap-[2mm] bg-gradient-to-r from-brand-900 to-brand-700 px-[3mm] text-white">
        <img src="/logo.png" alt="" className="h-[10mm] w-[10mm] rounded-full bg-white object-contain p-[0.4mm]" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="line-clamp-2 text-[7.5pt] font-bold uppercase leading-[1.15] tracking-wide">{name}</div>
          {settings?.accreditation_number && !data.cpd && <div className="truncate text-[5.5pt] text-white/80">Accreditation no. {settings.accreditation_number}</div>}
        </div>
        <div className="rounded-[1mm] bg-gold-400 px-[1.6mm] py-[0.6mm] text-[6pt] font-extrabold tracking-wider text-brand-950">STUDENT</div>
      </div>
      <div className="flex gap-[3mm] px-[3mm] pt-[2.5mm]">
        <div className="flex h-[30mm] w-[23mm] shrink-0 items-center justify-center overflow-hidden rounded-[1.5mm] border-[0.4mm] border-brand-200 bg-brand-50">
          {data.photo ? <img src={data.photo} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-[12mm] w-[12mm] text-brand-300" />}
        </div>
        <div className="min-w-0 flex-1 text-[6pt] leading-snug">
          <div className="text-[9pt] font-bold leading-tight text-brand-900">{s.first_names}</div>
          <div className="mb-[1.2mm] text-[9pt] font-bold uppercase leading-tight text-brand-900">{s.surname}</div>
          <div className="text-[5pt] uppercase text-slate-500">Student number</div>
          <div className="mb-[0.8mm] font-mono text-[7.5pt] font-bold text-brand-700">{s.student_number}</div>
          <div className="text-[5pt] uppercase text-slate-500">Programme</div>
          <div className="mb-[0.8mm] line-clamp-2 font-semibold">{data.programme ?? "—"}</div>
          {data.className && <div className="truncate text-slate-600">Class: {data.className}</div>}
        </div>
        <div className="flex w-[21mm] shrink-0 flex-col items-center">
          {qr ? <img src={qr} alt="QR code" className="h-[21mm] w-[21mm]" /> : <div className="h-[21mm] w-[21mm] bg-slate-100" />}
          <div className="mt-[0.5mm] text-center text-[4.5pt] leading-tight text-slate-500">Scan to check</div>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex h-[5.5mm] items-center justify-between bg-gold-400 px-[3mm] text-[5.5pt] font-semibold text-brand-950">
        <span>Valid until: {data.validUntil ? formatDate(data.validUntil) : "end of programme"}</span>
        <span>Keep this with you – institution &amp; practicals</span>
      </div>
    </div>
  );
});

/** Back of the card: what to do if it is found, and contact details. */
export const CardBack = forwardRef<HTMLDivElement, { data: CardData }>(({ data }, ref) => {
  const st = data.settings;
  const name = st?.institution_name || "Christ Nursing Solution Academy";
  return (
    <div ref={ref} className={CARD} style={{ fontFamily: "Inter, Arial, sans-serif" }}>
      <div className="h-[3mm] bg-gradient-to-r from-brand-900 to-brand-700" />
      <div className="flex h-[51mm] flex-col justify-between px-[4mm] py-[3mm] text-[6pt] leading-snug text-slate-700">
        <div>
          <div className="mb-[1mm] text-[7.5pt] font-bold text-brand-900">This card belongs to {name}</div>
          <p>It must be shown at the gate, at practicals and on request. It is personal and may not be lent to anyone else. You are responsible for this card; misuse may lead to disciplinary action.</p>
          <p className="mt-[1mm]">If found, please return it to our office or contact us:</p>
        </div>
        <div className="space-y-[0.4mm]">
          {st?.physical_address && <div><b>Address:</b> {st.physical_address}</div>}
          {st?.contact_phone && <div><b>Phone:</b> {st.contact_phone}</div>}
          {st?.contact_email && <div><b>Email:</b> {st.contact_email}</div>}
        </div>
        <div className="flex items-end justify-between border-t border-slate-200 pt-[1.2mm]">
          <div>
            <div className="h-[6mm] w-[34mm] border-b border-slate-400" />
            <div className="text-[5pt] text-slate-500">Learner signature</div>
          </div>
          <img src="/logo.png" alt="" className="h-[9mm] w-[9mm] opacity-80" />
        </div>
      </div>
    </div>
  );
});
