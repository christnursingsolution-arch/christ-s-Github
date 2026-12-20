import { Link } from "react-router-dom";
import { Info } from "lucide-react";
import { APPLICATION_FORM_PATH, cn } from "@/lib/utils";

/**
 * Important notice: the advertised fees are for self-paying learners only.
 * Bursaries, trusts, employers and other third-party funders are quoted separately.
 */
export function FeeNotice({ contactHref, compact, className }: { contactHref: string; compact?: boolean; className?: string }) {
  const linkCls = "font-semibold text-[#0f6b45] underline underline-offset-2 hover:text-[#0b5a3c]";
  const contactLink = contactHref.includes("#")
    ? <a href={contactHref} className={linkCls}>contact us</a>
    : <Link to={contactHref} className={linkCls}>contact us</Link>;
  if (compact) {
    return (
      <p className={cn("rounded-md border-l-4 border-[#f5c400] bg-[#fff8dc] px-3 py-2 text-xs leading-relaxed text-[#3d3a1e]", className)}>
        <strong>Important:</strong> advertised fees apply to self-paying learners only. Learners funded by a bursary, trust, employer or other third party,
        please visit our offices, {contactLink}, or add your funder&rsquo;s details on our <Link to={APPLICATION_FORM_PATH} className={linkCls}>application form</Link>.
      </p>
    );
  }
  return (
    <div role="note" aria-label="Important notice about fees" className={cn("flex gap-3 rounded-lg border border-[#f0d36b] border-l-4 border-l-[#f5c400] bg-[#fff8dc] p-4 sm:p-5", className)}>
      <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#a07a00]" aria-hidden />
      <div className="text-sm leading-relaxed text-[#3d3a1e]">
        <p className="font-bold uppercase tracking-wide text-[#7a5d00]">Important notice: fees</p>
        <p className="mt-1">
          The tuition and registration fees advertised on this website apply to <strong>self-paying learners only</strong>.
          They do not apply to learners whose studies are funded by a <strong>bursary, trust, employer or any other third party</strong>.
        </p>
        <p className="mt-2">
          Third-party funders and sponsored learners are welcome to visit our offices, {contactLink} for a formal quotation,
          or add the funder&rsquo;s details under &ldquo;How will your studies be paid?&rdquo; on our{" "}
          <Link to={APPLICATION_FORM_PATH} className={linkCls}>online application form</Link>.
        </p>
      </div>
    </div>
  );
}
