import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Mail, Printer } from "lucide-react";
import { toCanvas } from "html-to-image";
import { jsPDF } from "jspdf";
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { LetterPage } from "@/components/Letterhead";
import { useAuth } from "@/hooks/useAuth";
import { useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import { useMySignature } from "@/lib/staffSignature";
import { formatDate, formatRand, friendlyError } from "@/lib/utils";

const GREEN = "#0A4502";
interface Line { qualification_id: string; learners: string; cost: string }

/** "Sponsor a learner" proposal on the academy letterhead: download as PDF, print or email it to a company. */
export default function ProposalLetter() {
  const [params] = useSearchParams();
  const fid = params.get("f");
  const { profile } = useAuth();
  const settings = useInstitutionSettings();
  const quals = useQualifications();
  const sig = useMySignature();
  const queryClient = useQueryClient();
  const page = useRef<HTMLDivElement>(null);
  const st = settings.data;
  const school = st?.institution_name || "Christ Nursing Solution Academy";

  const funder = useQuery({
    queryKey: ["funding-one", fid],
    enabled: Boolean(fid),
    queryFn: async () => {
      const { data, error } = await supabase.from("funding_opportunities").select("id, name, contact_name, contact_email").eq("id", fid!).maybeSingle();
      if (error) throw error;
      return data as { id: string; name: string; contact_name: string | null; contact_email: string | null } | null;
    },
  });

  // First approach (no prices) or the full proposal with the costs.
  const [mode, setMode] = useState<"first" | "proposal">(params.get("m") === "proposal" ? "proposal" : "first");
  const first = mode === "first";
  const [company, setCompany] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [lines, setLines] = useState<Line[]>([{ qualification_id: "", learners: "1", cost: "" }]);
  const [about, setAbout] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!funder.data) return;
    setCompany((c) => c || funder.data!.name);
    setContact((c) => c || funder.data!.contact_name || "");
    setEmail((c) => c || funder.data!.contact_email || "");
  }, [funder.data]);

  const qual = (id: string) => quals.data?.find((q) => q.id === id);
  const costOf = (l: Line) => (l.cost !== "" ? Number(l.cost) : Number(qual(l.qualification_id)?.course_fee ?? 0) + Number(qual(l.qualification_id)?.registration_fee ?? 0));
  const used = lines.filter((l) => l.qualification_id);
  const total = used.reduce((n, l) => n + costOf(l) * Number(l.learners || 0), 0);
  const learners = used.reduce((n, l) => n + Number(l.learners || 0), 0);
  const accreditation = [st?.accreditation_body, st?.accreditation_number ? `accreditation number ${st.accreditation_number}` : ""].filter(Boolean).join(", ");
  const setLine = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  // The town from the address, without the street or postal code, e.g. "Kimberley".
  const town = (st?.physical_address ?? "").split(/\n|,/).map((x) => x.replace(/\b\d{4}\b/g, "").trim()).filter((x) => x && !/\d/.test(x)).pop() ?? "";
  const fileName = () => `${first ? "Request for assistance" : "Sponsorship proposal"} ${company || "company"}.pdf`.replace(/[^\w.\- ]+/g, "_");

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
  async function download() {
    setBusy(true);
    try { (await makePdf()).save(fileName()); } catch (e) { alert("The PDF could not be made: " + friendlyError(e) + "\n\nUse Print / save as PDF instead."); } finally { setBusy(false); }
  }
  async function send() {
    setMsg(null);
    if (!email.trim()) return setMsg({ ok: false, text: "Type the company's email address." });
    if (!first && !used.length) return setMsg({ ok: false, text: "Choose at least one course." });
    setBusy(true);
    try {
      const blob = (await makePdf()).output("blob");
      const path = `mail/${crypto.randomUUID()}/${fileName()}`;
      const up = await supabase.storage.from("application-files").upload(path, blob, { contentType: "application/pdf" });
      if (up.error) throw up.error;
      const body = first
        ? `Dear ${contact.trim() || "Sir / Madam"}\n\nPlease find attached our letter asking whether ${company.trim() || "your company"} would consider assisting learners at ${school} who cannot afford to fund their own studies.\n\nWe would welcome the opportunity to meet and tell you more.\n\nKind regards\n${sig.data?.full_name || profile?.full_name || ""}\n${school}`
        : `Dear ${contact.trim() || "Sir / Madam"}\n\nThank you for your interest. Please find attached our proposal for ${company.trim() || "your company"} to sponsor learners at ${school}, with the courses and costs.\n\nWe would welcome the opportunity to meet and discuss it.\n\nKind regards\n${sig.data?.full_name || profile?.full_name || ""}\n${school}`;
      const r = await sendLoginEmail({ run: "mail-send", to: email.trim(), subject: first ? `Request for assistance: helping our learners study – ${school}` : `Proposal: sponsor a learner at ${school}`, body, attachments: [{ path, name: fileName() }] });
      if (!r.ok) throw new Error(r.message || "The email could not be sent.");
      if (fid) {
        await supabase.from("funding_opportunities").update({ status: first ? "contacted" : "proposal", follow_up_on: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10), contact_email: email.trim(), contact_name: contact.trim() || null, updated_at: new Date().toISOString() } as never).eq("id", fid);
        queryClient.invalidateQueries({ queryKey: ["funding"] });
      }
      setMsg({ ok: true, text: `Sent to ${email.trim()}.${fid ? ` Status set to “${first ? "Contacted" : "Proposal sent"}”, with a follow-up in 7 days.` : ""}` });
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
    } finally { setBusy(false); }
  }

  const H = ({ children }: { children: string }) => <h3 className="mb-1 mt-4 text-[13px] font-bold uppercase tracking-wide" style={{ color: GREEN }}>{children}</h3>;
  const signer = sig.data?.full_name || profile?.full_name || "";

  return (
    <div>
      <div className="print:hidden">
        <Link to="/funding" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" /> Funding & sponsors</Link>
        <PageHeader title="Letters to companies – asking for assistance" description="Step 1: a first letter asking if they would assist learners who cannot afford their studies (no prices). Step 2: once they are interested, the full proposal with the courses and costs. On your letterhead with your saved signature – download, print or email." />
        <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
          {([["first", "1. First letter – ask for assistance (no prices)"], ["proposal", "2. Full proposal – courses and costs"]] as const).map(([v, l]) => (
            <button key={v} onClick={() => setMode(v)} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${mode === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{l}</button>
          ))}
        </div>
        <Card className="mb-4">
          <CardHeader title="Details" />
          <div className="grid gap-3 p-4 sm:grid-cols-3">
            <Field label="Company"><Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. the hospital or company name" /></Field>
            <Field label="Contact person"><Input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="e.g. Ms Dlamini, HR Manager" /></Field>
            <Field label="Their email (to send it)"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            {lines.map((l, i) => (
              <div key={i} className="grid gap-3 sm:col-span-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <Field label={`Course ${lines.length > 1 ? i + 1 : ""}`}><select className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm" value={l.qualification_id} onChange={(e) => setLine(i, "qualification_id", e.target.value)}>
                  <option value="">Choose…</option>{(quals.data ?? []).map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </select></Field>
                {!first && <Field label="Learners"><Input type="number" min={1} value={l.learners} onChange={(e) => setLine(i, "learners", e.target.value)} /></Field>}
                {!first && <Field label="Cost per learner (R)" hint={l.qualification_id && l.cost === "" ? "From the course fees" : undefined}><Input type="number" min={0} value={l.cost} placeholder={l.qualification_id ? String(costOf(l)) : ""} onChange={(e) => setLine(i, "cost", e.target.value)} /></Field>}
                <div className="flex items-end">{lines.length > 1 && <Button variant="outline" size="sm" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Remove</Button>}</div>
              </div>
            ))}
            <div className="sm:col-span-3"><Button variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { qualification_id: "", learners: "1", cost: "" }])}>+ Another course</Button></div>
            <div className="sm:col-span-3"><Field label="About the academy (optional)" hint="Only true facts: e.g. years open, learners trained, pass rate, where learners work now."><Textarea rows={2} value={about} onChange={(e) => setAbout(e.target.value)} /></Field></div>
            <div className="sm:col-span-3"><Field label="Extra paragraph (optional)"><Textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} /></Field></div>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-slate-100 p-4">
            {msg && <div className="w-full"><Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert></div>}
            <Button onClick={download} loading={busy}><Download className="h-4 w-4" /> Download PDF</Button>
            <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            <Button variant="gold" onClick={send} loading={busy}><Mail className="h-4 w-4" /> Email to {email.trim() || "the company"}</Button>
          </div>
        </Card>
      </div>

      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 print:overflow-visible"><div ref={page} className="w-[210mm] sm:w-auto print:w-auto"><LetterPage className="min-h-[297mm]">
        <div className="text-right text-[12px]">{formatDate(new Date().toISOString().slice(0, 10))}</div>
        <div className="mt-2 text-[12.5px]">
          {contact.trim() && <div>{contact.trim()}</div>}
          <div className="font-semibold">{company.trim() || "[Company name]"}</div>
        </div>
        <p className="mt-4 font-bold" style={{ color: GREEN }}>{first ? "REQUEST FOR ASSISTANCE: HELPING OUR LEARNERS TO STUDY" : `PROPOSAL: SPONSOR A LEARNER AT ${school.toUpperCase()}`}</p>
        <p className="mt-3">Dear {contact.trim() || "Sir / Madam"},</p>
        <p className="mt-2">{school} trains people for careers in healthcare and social care{town ? ` in ${town}` : ""}.{accreditation ? ` We are accredited (${accreditation}).` : ""} {about.trim()}</p>
        <p className="mt-2">Many of our learners are young people from our community with a real passion for caring for others. Unfortunately, many of them struggle to pay their school fees, and some cannot start their training at all because they cannot afford it.</p>
        {first ? <>
          <p className="mt-2">We believe that no one with the heart and the ability to care for others should be stopped by money. We would like to make a real difference in the lives of these learners – and in the communities they will serve – and we are reaching out to companies like <strong>{company.trim() || "yours"}</strong> who share this vision.</p>
          <p className="mt-2">We would therefore like to ask whether <strong>{company.trim() || "your company"}</strong> would consider assisting learners who cannot fund their own studies.</p>
          {used.length > 0 && <p className="mt-2">Our training includes: {used.map((l) => qual(l.qualification_id)?.title).filter(Boolean).join(", ")}.</p>}
        </> : <p className="mt-2">Thank you for your interest in assisting our learners. As discussed, we would like to invite <strong>{company.trim() || "your company"}</strong> to partner with us by sponsoring one or more learners.</p>}

        {!first && <><H>The training</H>
        <table className="w-full border-collapse text-[12px]">
          <thead><tr style={{ background: GREEN, color: "#fff" }}><th className="px-2 py-1 text-left">Course</th><th className="px-2 py-1 text-left">Duration</th><th className="px-2 py-1 text-right">Cost per learner</th><th className="px-2 py-1 text-right">Learners</th><th className="px-2 py-1 text-right">Total</th></tr></thead>
          <tbody>
            {used.length ? used.map((l, i) => {
              const q = qual(l.qualification_id);
              return <tr key={i} className="border-b border-slate-200"><td className="px-2 py-1">{q?.title}{q?.nqf_level ? ` (NQF ${q.nqf_level})` : ""}</td><td className="px-2 py-1">{q?.duration_text || "–"}</td><td className="px-2 py-1 text-right">{formatRand(costOf(l))}</td><td className="px-2 py-1 text-right">{l.learners}</td><td className="px-2 py-1 text-right">{formatRand(costOf(l) * Number(l.learners || 0))}</td></tr>;
            }) : <tr><td colSpan={5} className="px-2 py-2 text-slate-400">[Choose the courses above]</td></tr>}
            {used.length > 0 && <tr className="font-bold"><td colSpan={3} className="px-2 py-1">Total for {learners} learner{learners === 1 ? "" : "s"}</td><td /><td className="px-2 py-1 text-right">{formatRand(total)}</td></tr>}
          </tbody>
        </table></>}

        <H>{first ? "How your assistance would help" : "How your sponsorship helps"}</H>
        <ul className="ml-5 list-disc space-y-1">
          <li>A learner who could not afford it completes recognised training and can find work in healthcare or social care.</li>
          <li>Your company can gain skilled, work-ready people – sponsored learners can do their practical training at your workplace.</li>
          <li>Training black people, including unemployed people, may count towards your <strong>B-BBEE skills development</strong> points.</li>
          <li>If the training is a registered learnership, your company may qualify for the <strong>Section 12H learnership tax allowance</strong> and SETA grants (please confirm with your tax adviser and SETA).</li>
          <li>We give you an invoice and statement for every payment, and – with each learner's written consent – a progress report on attendance and results.</li>
        </ul>

        <H>{first ? "Ways you could assist" : "Ways to sponsor"}</H>
        <ul className="ml-5 list-disc space-y-1">
          <li><strong>Full sponsorship</strong> – all school fees for one or more learners.</li>
          <li><strong>Part sponsorship</strong> – for example the registration fee or a number of months.</li>
          <li><strong>Practical training placement</strong> – learners do their workplace training with you.</li>
          <li><strong>Learnership</strong> – you employ learners on a learnership while they train with us.</li>
        </ul>
        {first ? <p className="mt-2">If you are open to assisting, we will gladly send you a detailed proposal with the courses, the costs and the number of learners, so that you can decide what suits your company.</p>
          : <p className="mt-2">Payments are made directly to the academy, never to the learner.</p>}
        {extra.trim() && <p className="mt-2 whitespace-pre-wrap">{extra.trim()}</p>}
        <p className="mt-3">We would welcome the opportunity to meet with you to discuss {first ? "how we could work together" : "this proposal"}. Please contact us{st?.contact_phone ? ` on ${st.contact_phone}` : ""}{st?.contact_email ? ` or at ${st.contact_email}` : ""}.</p>
        <p className="mt-2">Thank you for considering this request.</p>
        <p className="mt-4">Yours faithfully,</p>
        <div className="mt-1">
          {sig.data?.signature ? <img src={sig.data.signature} alt="" className="h-14 max-w-[60mm] object-contain" /> : <div className="h-14" />}
          <div className="w-[60mm] border-t border-slate-400 pt-1 text-[12px]">
            <div className="font-semibold">{signer}</div>
            <div className="text-slate-500">{sig.data?.job_title || school}</div>
          </div>
        </div>
      </LetterPage></div></div>
    </div>
  );
}
