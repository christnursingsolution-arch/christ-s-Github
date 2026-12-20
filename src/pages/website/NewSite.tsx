import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { Award, BadgeCheck, Check, CheckCircle2, ChevronDown, Mail, MapPin, Menu, Phone, Quote, ShieldCheck, Users, X } from "lucide-react";
import { Alert, Spinner, nameCase } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { WebsiteCourse, WebsiteFaq, WebsiteSettings, WebsiteTestimonial } from "@/lib/types";
import { APPLICATION_FORM_PATH, cn, friendlyError } from "@/lib/utils";
import { imageUrl, parseLines, safeUrl, telLink, useWebsiteCourses, useWebsiteFaqs, useWebsiteSettings, useWebsiteTestimonials, websiteError, whatsappLink } from "./websiteShared";
import { PRIVACY_SECTIONS, PRIVACY_UPDATED } from "./privacyText";
import { WhatsAppFloat, WhatsAppIcon } from "./WhatsAppButton";

/*
 * The "Modern" website (Website → Home page & contact → Website layout → Modern).
 * Separate pages: Home, Programmes, each programme, Fees, Admissions, About us, FAQ, Contact, Privacy policy.
 * Wording comes from the Website screens in the system; the texts below are used where nothing was filled in.
 */

export const SITE_PATHS = {
  home: "/home", programmes: "/programmes", fees: "/fees", admissions: "/admissions-info",
  about: "/about", faq: "/faq", contact: "/contact", privacy: "/privacy",
} as const;

export type ModernPageName = keyof typeof SITE_PATHS | "programme";

const CPD_NUMBER = "50502026/0031";
const QCTO_URL = "https://www.qcto.org.za";
const saqaUrl = (id: string) => `https://allqs.saqa.org.za/showQualification.php?id=${encodeURIComponent(id)}`;
const applyLink = (c?: WebsiteCourse | null) => (c?.qualification_id ? `${APPLICATION_FORM_PATH}?course=${c.qualification_id}` : APPLICATION_FORM_PATH);

// Colours of the design
const HERO_BG = "bg-[linear-gradient(118deg,#3aa76d_0%,#1c8452_42%,#0b5a3c_100%)]";
const BTN_YELLOW = "inline-flex items-center justify-center gap-2 rounded-md bg-[#f5c400] px-5 py-3 text-sm font-bold text-[#123524] no-underline shadow-sm hover:brightness-95";
const BTN_GHOST = "inline-flex items-center justify-center gap-2 rounded-md border border-white/60 bg-white/10 px-5 py-3 text-sm font-semibold text-white no-underline hover:bg-white/20";
const BTN_GREEN = "inline-flex items-center justify-center gap-2 rounded-md bg-[#0f6b45] px-5 py-3 text-sm font-bold text-white no-underline hover:bg-[#0b5a3c]";
const CARD = "rounded-lg border border-[#e3e8e4] bg-white shadow-[0_1px_3px_rgba(16,40,28,.08)]";
const LINK = "font-semibold text-[#0f6b45] underline underline-offset-2 hover:text-[#0b5a3c]";
const FIELD = "mt-1 block w-full rounded-md border border-[#cfd8d2] bg-white px-3 py-2.5 text-[15px] text-[#1f2a24] outline-none focus:border-[#0f6b45] focus:ring-2 focus:ring-[#0f6b45]/20";
const H2 = "text-[26px] font-extrabold tracking-[-.01em] text-[#10241a] sm:text-[30px]";

const isQcto = (c: WebsiteCourse) => c.category === "qualification";
const months = (c: WebsiteCourse) => Number((c.duration ?? "").match(/\d+/)?.[0]) || null;
const levelText = (c: WebsiteCourse) => (c.nqf_level ? `NQF Level ${c.nqf_level}${c.credits ? ` · ${c.credits} credits` : ""}` : "CPD skills programme");
const entryText = (c: WebsiteCourse) => c.entry_text || parseLines(c.requirements)[0] || "Contact us";
const typeText = (c: WebsiteCourse) => (isQcto(c) ? `QCTO qualification${c.nqf_level ? `, NQF Level ${c.nqf_level}` : ""}` : "CPD skills programme");

interface SiteData {
  s: WebsiteSettings | null | undefined;
  courses: WebsiteCourse[];
  faqs: WebsiteFaq[];
  reviews: WebsiteTestimonial[];
  preview: boolean;
}

function contact(s: WebsiteSettings | null | undefined) {
  const phone = s?.phone || "067 781 6652";
  const whatsapp = s?.whatsapp || phone;
  const lines = (s?.address || "16 Market Street, Kimberley, 8301").split("\n").map((l) => l.trim()).filter(Boolean);
  const map = safeUrl(s?.map_url) ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lines.join(", "))}`;
  return {
    phone, whatsapp, lines, map, email: s?.email || null, email2: s?.email2 || null, hours: s?.office_hours || null,
    tel: telLink(phone), wa: whatsappLink(whatsapp, "Hello, I would like to know more about your programmes."),
    facebook: safeUrl(s?.facebook_url), instagram: safeUrl(s?.instagram_url), tiktok: safeUrl(s?.tiktok_url),
  };
}

// ---------------------------------------------------------------------
// Page loader: website switched on? (admins may preview before that)
// ---------------------------------------------------------------------
export function ModernSite({ page }: { page: ModernPageName }) {
  const settings = useWebsiteSettings();
  const courses = useWebsiteCourses();
  const faqs = useWebsiteFaqs();
  const reviews = useWebsiteTestimonials();
  const { isAdmin, loading } = useAuth();
  const { pathname } = useLocation();
  const { id } = useParams();
  const s = settings.data;
  const preview = Boolean(s && !s.published && isAdmin);

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  const data: SiteData = useMemo(() => ({
    s, preview,
    courses: (courses.data ?? []).filter((c) => c.published || preview),
    faqs: (faqs.data ?? []).filter((f) => f.published),
    reviews: (reviews.data ?? []).filter((r) => r.published),
  }), [s, preview, courses.data, faqs.data, reviews.data]);

  const course = page === "programme" ? data.courses.find((c) => c.id === id) ?? null : null;
  const title = { home: "", programmes: "Programmes", programme: course?.title ?? "Programme", fees: "Tuition fees", admissions: "Admissions", about: "About us", faq: "FAQ", contact: "Contact", privacy: "Privacy policy" }[page];
  useEffect(() => {
    const old = document.title;
    const site = s?.site_name || "Christ Nursing Solutions";
    document.title = title ? `${title} | ${site}` : `${site} | ${s?.tagline || "Healthcare & social care training"}`;
    return () => { document.title = old; };
  }, [title, s?.site_name, s?.tagline]);

  if (settings.isLoading || loading || courses.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (settings.error) return <div className="mx-auto max-w-xl p-10"><Alert>{websiteError(settings.error)}</Alert></div>;
  if (!s?.published && !isAdmin) return <Navigate to="/login" replace />;

  return (
    <Shell d={data}>
      {page === "home" && <HomePage d={data} />}
      {page === "programmes" && <ProgrammesPage d={data} />}
      {page === "programme" && (course ? <ProgrammePage d={data} c={course} /> : <NotFound />)}
      {page === "fees" && <FeesPage d={data} />}
      {page === "admissions" && <AdmissionsPage d={data} />}
      {page === "about" && <AboutPage d={data} />}
      {page === "faq" && <FaqPage d={data} />}
      {page === "contact" && <ContactPage d={data} />}
      {page === "privacy" && <PrivacyPage d={data} />}
    </Shell>
  );
}

// ---------------------------------------------------------------------
// Header and footer
// ---------------------------------------------------------------------
const NAV: [string, string][] = [
  ["Home", SITE_PATHS.home], ["Programmes", SITE_PATHS.programmes], ["Fees", SITE_PATHS.fees], ["Admissions", SITE_PATHS.admissions],
  ["About us", SITE_PATHS.about], ["FAQ", SITE_PATHS.faq], ["Contact", SITE_PATHS.contact],
];

function isActive(path: string, pathname: string) {
  if (path === SITE_PATHS.home) return pathname === "/" || pathname === "/home";
  if (path === SITE_PATHS.programmes) return pathname.startsWith("/programmes") || pathname.startsWith("/courses");
  return pathname === path;
}

function Logo({ s, light }: { s: WebsiteSettings | null | undefined; light?: boolean }) {
  return (
    <Link to={SITE_PATHS.home} className="flex min-w-0 items-center gap-2.5 no-underline">
      <img src="/logo.png" alt="" className="h-10 w-10 shrink-0 rounded-full bg-white object-contain" />
      <span className="min-w-0 leading-tight">
        <span className={cn("block truncate text-[15px] font-extrabold", light ? "text-white" : "text-[#10241a]")}>{s?.site_name || "Christ Nursing Solutions"}</span>
        {!light && <span className="block truncate text-xs text-[#5b6660]">{s?.tagline || "Healthcare & social care training"}</span>}
      </span>
    </Link>
  );
}

function Shell({ d, children }: { d: SiteData; children: ReactNode }) {
  const { s, preview } = d;
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [pathname]);
  const applyOpen = s?.applications_open !== false;
  return (
    <div className="min-h-screen bg-[#f8f7f3] font-sans text-[#1f2a24] antialiased">
      {preview && (
        <div className="bg-[#f5c400] px-4 py-2 text-center text-sm font-semibold text-[#123524]">
          Preview – visitors cannot see the website yet. Switch it on under Website → Home page & contact.
        </div>
      )}
      <header className="sticky top-0 z-40 border-b border-[#e3e8e4] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
          <Logo s={s} />
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
            {NAV.map(([label, path]) => (
              <Link key={path} to={path} className={cn("rounded-md px-3 py-2 text-sm font-semibold no-underline", isActive(path, pathname) ? "bg-[#e9f4ee] text-[#0b5a3c] shadow-[inset_0_-2px_0_#0f6b45]" : "text-[#26342c] hover:bg-[#f1f5f2]")}>{label}</Link>
            ))}
            {applyOpen && <Link to={APPLICATION_FORM_PATH} className={cn(BTN_GREEN, "ml-2 py-2.5")}>Apply online</Link>}
          </nav>
          <button type="button" onClick={() => setOpen(!open)} className="rounded-md p-2 text-[#10241a] lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open}>
            {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
        {open && (
          <nav className="border-t border-[#e3e8e4] bg-white px-4 pb-4 pt-2 lg:hidden" aria-label="Main">
            {NAV.map(([label, path]) => (
              <Link key={path} to={path} className={cn("block rounded-md px-3 py-3 font-semibold no-underline", isActive(path, pathname) ? "bg-[#e9f4ee] text-[#0b5a3c]" : "text-[#26342c]")}>{label}</Link>
            ))}
            {applyOpen && <Link to={APPLICATION_FORM_PATH} className={cn(BTN_GREEN, "mt-2 w-full")}>Apply online</Link>}
          </nav>
        )}
      </header>
      <main>{children}</main>
      <Footer d={d} />
      <WhatsAppFloat href={contact(s).wa} />
    </div>
  );
}

function Footer({ d }: { d: SiteData }) {
  const { s, courses } = d;
  const c = contact(s);
  const F = "text-[13px] text-white/80 no-underline hover:text-white";
  return (
    <footer className="bg-[linear-gradient(160deg,#0d5a3c,#08402b)] text-white">
      <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.1fr_1.3fr_1fr_1.2fr]">
        <div>
          <Logo s={s} light />
          <p className="mt-3 max-w-[260px] text-[13px] leading-relaxed text-white/75">Accredited occupational qualifications and skills-based healthcare programmes.</p>
        </div>
        <div>
          <h2 className="text-sm font-bold">Programmes</h2>
          <ul className="mt-3 space-y-2">{courses.map((x) => <li key={x.id}><Link to={`/programmes/${x.id}`} className={F}>{x.title}</Link></li>)}</ul>
        </div>
        <div>
          <h2 className="text-sm font-bold">Students</h2>
          <ul className="mt-3 space-y-2">
            <li><Link to={SITE_PATHS.fees} className={F}>Tuition fees</Link></li>
            <li><Link to={SITE_PATHS.admissions} className={F}>Admissions</Link></li>
            <li><Link to={APPLICATION_FORM_PATH} className={F}>Apply online</Link></li>
            <li><Link to="/login" className={F}>Student Portal</Link></li>
            <li><Link to={SITE_PATHS.faq} className={F}>FAQ</Link></li>
          </ul>
        </div>
        <div>
          <h2 className="text-sm font-bold">Our location</h2>
          <div className="mt-3 rounded-md border border-white/15 bg-white/5 p-3.5">
            <p className="text-[13px] font-bold">Kimberley office</p>
            <p className="mt-1 text-[13px] text-white/80">{c.lines[0]}</p>
            <a href={c.map} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[13px] font-semibold text-[#f5c400] underline">View on map</a>
          </div>
          <p className="mt-3 text-[13px] text-white/85">
            {c.tel ? <a href={c.tel} className="text-white/85 no-underline hover:text-white">{c.phone}</a> : c.phone}
            {c.wa && <> · <a href={c.wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-white/85 no-underline hover:text-white"><WhatsAppIcon className="h-3.5 w-3.5" color="#25D366" /> WhatsApp</a></>}
          </p>
          {c.email && <a href={`mailto:${c.email}`} className="block text-[13px] text-white/85 no-underline hover:text-white">{c.email}</a>}
          {c.email2 && <a href={`mailto:${c.email2}`} className="block text-[13px] text-white/85 no-underline hover:text-white">{c.email2}</a>}
        </div>
      </div>
      <div className="mx-auto flex max-w-[1200px] flex-col gap-3 border-t border-white/15 px-4 py-5 text-xs text-white/70 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span>© {new Date().getFullYear()} {s?.site_name || "Christ Nursing Solutions"}. All rights reserved.</span>
        <span className="flex flex-wrap gap-4">
          <Link to={SITE_PATHS.about} className="text-white/80 no-underline hover:text-white">About us</Link>
          <Link to={SITE_PATHS.privacy} className="text-white/80 no-underline hover:text-white">Privacy policy</Link>
          <Link to={SITE_PATHS.contact} className="text-white/80 no-underline hover:text-white">Contact</Link>
          {c.facebook && <a href={c.facebook} target="_blank" rel="noreferrer" className="text-white/80 no-underline hover:text-white">Facebook</a>}
          {c.instagram && <a href={c.instagram} target="_blank" rel="noreferrer" className="text-white/80 no-underline hover:text-white">Instagram</a>}
          {c.tiktok && <a href={c.tiktok} target="_blank" rel="noreferrer" className="text-white/80 no-underline hover:text-white">TikTok</a>}
        </span>
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------
function PageHero({ crumbs, title, text, children, aside, chip }: {
  crumbs: [string, string?][]; title: string; text?: string | null; children?: ReactNode; aside?: ReactNode; chip?: ReactNode;
}) {
  return (
    <section className={cn(HERO_BG, "text-white")}>
      <div className={cn("mx-auto grid max-w-[1200px] items-center gap-8 px-4 py-12 sm:px-6 sm:py-16", aside && "lg:grid-cols-[1.1fr_1fr]")}>
        <div>
          <nav aria-label="Breadcrumb" className="text-xs text-white/85">
            {crumbs.map(([label, to], i) => (
              <span key={label}>
                {i > 0 && " / "}
                {to ? <Link to={to} className="text-white/90 underline underline-offset-2">{label}</Link> : <span aria-current="page">{label}</span>}
              </span>
            ))}
          </nav>
          {chip && <div className="mt-3">{chip}</div>}
          <h1 className="mt-3 max-w-[720px] text-[34px] font-extrabold leading-[1.1] tracking-[-.02em] sm:text-[44px]">{title}</h1>
          {text && <p className="mt-4 max-w-[620px] text-[15px] leading-relaxed text-white/90 sm:text-base">{text}</p>}
          {children && <div className="mt-6 flex flex-wrap gap-3">{children}</div>}
        </div>
        {aside}
      </div>
    </section>
  );
}

function Section({ children, tint, className, id }: { children: ReactNode; tint?: boolean; className?: string; id?: string }) {
  return (
    <section id={id} className={cn(tint ? "bg-[linear-gradient(180deg,#e6f2eb,#f3f8f5)]" : "", "py-14 sm:py-16", className)}>
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">{children}</div>
    </section>
  );
}

function TypeChip({ c }: { c: WebsiteCourse }) {
  return (
    <span className={cn("inline-block rounded-full px-2.5 py-1 text-[11px] font-bold", isQcto(c) ? "bg-[#e3f3ea] text-[#0b5a3c]" : "bg-[#fff4cc] text-[#6b5200]")}>
      {isQcto(c) ? "QCTO qualification" : "CPD skills programme"}
    </span>
  );
}

function Photo({ path, alt, className }: { path: string | null | undefined; alt: string; className?: string }) {
  const url = imageUrl(path);
  if (!url) return <div className={cn("bg-[linear-gradient(135deg,#cfe6d8,#e9f4ee)]", className)} aria-hidden />;
  return <img src={url} alt={alt} loading="lazy" className={cn("object-cover", className)} />;
}

function Ticks({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2.5">
      {items.map((t) => (
        <li key={t} className="flex gap-2.5 text-[15px] leading-snug">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0f6b45]" strokeWidth={3} aria-hidden /> <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

function CourseCard({ c, showFees }: { c: WebsiteCourse; showFees: boolean }) {
  const m = months(c);
  return (
    <Link to={`/programmes/${c.id}`} className={cn(CARD, "group flex flex-col overflow-hidden text-[#1f2a24] no-underline transition hover:-translate-y-0.5 hover:shadow-md")}>
      <Photo path={c.image_path} alt={c.title} className="aspect-[16/10] w-full" />
      <div className="flex flex-1 flex-col p-4">
        <div><TypeChip c={c} /></div>
        <h3 className="mt-2.5 text-[17px] font-bold text-[#10241a] group-hover:text-[#0b5a3c]">{c.title}</h3>
        {c.summary && <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#4c5852]">{c.summary}</p>}
        <dl className="mb-4 mt-3 grid grid-cols-[72px_1fr] gap-y-1 text-[13px]">
          <dt className="text-[#5b6660]">Level</dt><dd className="font-semibold">{levelText(c)}</dd>
          {c.duration && <><dt className="text-[#5b6660]">Duration</dt><dd className="font-semibold">{c.duration}</dd></>}
          <dt className="text-[#5b6660]">Entry</dt><dd className="font-semibold">{entryText(c)}</dd>
        </dl>
        <div className="mt-auto flex items-baseline justify-between border-t border-[#e3e8e4] pt-3">
          {showFees && c.monthly_fee_text ? (
            <>
              <span className="text-xl font-extrabold text-[#0b5a3c]">{c.monthly_fee_text}</span>
              <span className="text-xs text-[#5b6660]">per month{m ? ` · ${m} months` : ""}</span>
            </>
          ) : <span className="text-sm font-bold text-[#0b5a3c]">View programme →</span>}
        </div>
      </div>
    </Link>
  );
}

function CourseGrid({ list, d }: { list: WebsiteCourse[]; d: SiteData }) {
  const showFees = d.s?.show_fees !== false;
  return <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{list.map((c) => <CourseCard key={c.id} c={c} showFees={showFees} />)}</div>;
}

function Steps() {
  const steps = [
    ["Select a programme", "Review the programme details and entry requirements, or send us an enquiry for guidance."],
    ["Apply online or at our office", "Complete our quick online application, or visit our office, where our friendly staff will gladly assist you every step of the way."],
    ["Confirm your enrolment", "Your registration fee confirms your place in the programme of your choice."],
    ["Begin your journey", "Welcome to Christ Nursing Solutions. We share your class arrangements and support you from your first day."],
  ];
  return (
    <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {steps.map(([t, x], i) => (
        <li key={t} className={cn(CARD, "p-5")}>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1c8452] text-sm font-bold text-white">{i + 1}</span>
          <h3 className="mt-3 font-bold text-[#10241a]">{t}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">{x}</p>
        </li>
      ))}
    </ol>
  );
}

// "I want to study" / "Send an enquiry" – goes to Leads in the system.
function StudyForm({ d, title, intro, course, consentText, showApply }: {
  d: SiteData; title: string; intro?: string; course?: WebsiteCourse | null; consentText: string; showApply?: boolean;
}) {
  const [f, setF] = useState({ name: "", phone: "", email: "", course: course?.id ?? "", message: "", consent: false, website: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (f.website) return setDone(true); // only spam robots fill this in
    if (!f.consent) return setError("Please tick the box so we may contact you.");
    const picked = d.courses.find((c) => c.id === f.course);
    const message = [picked && !picked.qualification_id ? `Programme: ${picked.title}` : "", f.message.trim()].filter(Boolean).join("\n");
    setBusy(true);
    const { error } = await supabase.rpc("submit_lead_enquiry", {
      p_name: f.name, p_phone: f.phone, p_email: f.email, p_qualification_id: picked?.qualification_id ?? null,
      p_message: message, p_source: "website", p_campaign: null, p_consent: f.consent,
    });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setDone(true);
  }

  if (done) return (
    <div role="status" className={cn(CARD, "p-8 text-center")}>
      <CheckCircle2 className="mx-auto h-12 w-12 text-[#1c8452]" />
      <h3 className="mt-3 text-xl font-bold text-[#10241a]">Thank you!</h3>
      <p className="mt-1 text-[#4c5852]">We received your details. One of our representatives will contact you.</p>
    </div>
  );

  return (
    <form onSubmit={submit} className={cn(CARD, "space-y-3.5 p-5 sm:p-6")}>
      <h3 className="text-lg font-bold text-[#10241a]">{title}</h3>
      {intro && <p className="text-sm text-[#4c5852]">{intro}</p>}
      <label className="block text-[13px] font-semibold">Name and surname *
        <input required className={FIELD} value={f.name} autoCapitalize="words" onChange={(e) => setF({ ...f, name: nameCase(e.target.value) })} maxLength={120} autoComplete="name" />
      </label>
      <label className="block text-[13px] font-semibold">Cellphone / WhatsApp number *
        <input required type="tel" inputMode="tel" placeholder="082 123 4567" className={FIELD} value={f.phone} onChange={set("phone")} maxLength={30} autoComplete="tel" />
      </label>
      <label className="block text-[13px] font-semibold">Email <span className="font-normal text-[#5b6660]">(optional)</span>
        <input type="email" className={FIELD} value={f.email} onChange={set("email")} maxLength={160} autoComplete="email" />
      </label>
      <label className="block text-[13px] font-semibold">Which programme are you interested in?
        <select className={FIELD} value={f.course} onChange={set("course")}>
          <option value="">I'm not sure yet</option>
          {d.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
      </label>
      <label className="block text-[13px] font-semibold">Question <span className="font-normal text-[#5b6660]">(optional)</span>
        <textarea rows={3} placeholder="e.g. When does the next class start?" className={FIELD} value={f.message} onChange={set("message")} maxLength={900} />
      </label>
      <input type="text" name="website" value={f.website} onChange={set("website")} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <label className="flex gap-2.5 text-[12.5px] leading-relaxed text-[#4c5852]">
        <input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} className="mt-0.5 h-4 w-4 shrink-0 accent-[#0f6b45]" />
        <span>{consentText} See our <Link to={SITE_PATHS.privacy} className={LINK}>privacy policy</Link>.</span>
      </label>
      {error && <Alert>{error}</Alert>}
      <button type="submit" disabled={busy} className={cn(BTN_GREEN, "w-full disabled:opacity-60")}>{busy ? "Sending…" : "Send my details"}</button>
      {showApply && <p className="text-center text-[13px] text-[#4c5852]">Already decided? <Link to={applyLink(course)} className={LINK}>Apply online now</Link></p>}
    </form>
  );
}

const CONSENT_STUDY = "I agree that Christ Nursing Solutions may contact me by phone, WhatsApp, SMS or email about its programmes. My details will be used for this purpose only, in line with the Protection of Personal Information Act (POPIA).";
const CONSENT_ENQUIRY = "I agree that Christ Nursing Solutions may contact me by phone, WhatsApp, SMS or email about my enquiry. My details will be used for this purpose only, in line with the Protection of Personal Information Act (POPIA).";

function NotFound() {
  return (
    <Section>
      <div className="py-16 text-center">
        <h1 className={H2}>Page not found</h1>
        <p className="mt-2 text-[#4c5852]">This programme is not available any more.</p>
        <Link to={SITE_PATHS.programmes} className={cn(BTN_GREEN, "mt-6")}>See all programmes</Link>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------
function HomePage({ d }: { d: SiteData }) {
  const { s, courses, reviews } = d;
  const applyOpen = s?.applications_open !== false;
  const lowest = courses.map((c) => Number((c.monthly_fee_text ?? "").replace(/[^\d]/g, ""))).filter((n) => n > 0).sort((a, b) => a - b)[0];
  const chips = ["QCTO-accredited qualifications", "SA CPD Body accredited", "Face-to-face and online classes", ...(lowest && s?.show_fees !== false ? [`Monthly tuition from R${lowest.toLocaleString("en-ZA")}`] : [])];
  const badges = [
    { icon: ShieldCheck, bg: "bg-[#0f6b45]", title: "QCTO accredited", text: "Occupational qualifications quality-assured by the Quality Council for Trades and Occupations" },
    { icon: Award, bg: "bg-[#c8920a]", title: "SA CPD Body accredited", text: `CPD programmes accredited under number ${CPD_NUMBER}` },
    { icon: Users, bg: "bg-[#14838a]", title: "SACSSP recognised", text: "Recognised skills development provider for social auxiliary work" },
    { icon: BadgeCheck, bg: "bg-[#3b4fb8]", title: "SAQA registered", text: "Qualifications verifiable on the national SAQA register" },
  ];
  const pillars = [
    ["Workplace-ready skills", "Programmes combine theory with practical training, so students develop the competence and confidence the workplace demands."],
    ["A pathway to nursing", "Some of our students have gone on to further their studies in nursing, building on the strong foundation in patient care and professional practice gained with us."],
    ["Community-driven", "We train people to serve where they are needed most: in homes, healthcare facilities and communities."],
  ];
  return (
    <>
      <section className={cn(HERO_BG, "pb-24 text-white")}>
        <div className="mx-auto grid max-w-[1200px] items-center gap-8 px-4 pt-10 sm:px-6 sm:pt-14 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-xl border border-white/15 bg-[#0b5a3c]/45 p-6 shadow-lg backdrop-blur-sm sm:p-8">
            {s?.applications_note && <span className="mb-3 inline-block rounded bg-[#f5c400] px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-[#123524]">{s.applications_note}</span>}
            <h1 className="text-[34px] font-extrabold leading-[1.08] tracking-[-.02em] sm:text-[46px]">{s?.hero_title || "Accredited healthcare and social care training"}</h1>
            <p className="mt-4 text-[15px] leading-relaxed text-white/90 sm:text-base">{s?.hero_subtitle}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              {applyOpen && <Link to={APPLICATION_FORM_PATH} className={BTN_YELLOW}>Apply online</Link>}
              <a href="#enquire" className={BTN_GHOST}>Make an enquiry</a>
            </div>
            <p className="mt-4 text-[13px] text-white/85">Prefer to apply in person? Our friendly staff will gladly assist you at <Link to={SITE_PATHS.contact} className="text-white underline">our office</Link>.</p>
            <ul className="mt-5 flex flex-wrap gap-2">
              {chips.map((t) => <li key={t} className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs font-semibold">{t}</li>)}
            </ul>
          </div>
          <div className="overflow-hidden rounded-xl border-4 border-white/90 shadow-xl">
            <Photo path={s?.hero_image_path || "/site/gallery-class-group.jpg"} alt="Our students" className="aspect-[4/3] w-full" />
          </div>
        </div>
      </section>

      <div className="mx-auto -mt-16 max-w-[1200px] px-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {badges.map(({ icon: Icon, bg, title, text }) => (
            <div key={title} className={cn(CARD, "p-5")}>
              <span className={cn("flex h-9 w-9 items-center justify-center rounded-md text-white", bg)}><Icon className="h-5 w-5" aria-hidden /></span>
              <h2 className="mt-3 text-[15px] font-bold text-[#0b5a3c]">{title}</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[#4c5852]">{text}</p>
            </div>
          ))}
        </div>
      </div>

      <Section tint className="mt-14">
        <h2 className={H2}>Our programmes</h2>
        <p className="mb-7 mt-2 max-w-[620px] text-[15px] text-[#4c5852]">{s?.programmes_note || "Occupational qualifications and skills programmes for careers in personal care, health promotion and social services."}</p>
        <CourseGrid list={courses} d={d} />
      </Section>

      <Section>
        <h2 className={H2}>Skilling people. Strengthening communities.</h2>
        <p className="mb-7 mt-2 max-w-[620px] text-[15px] text-[#4c5852]">Our training is practical, career-focused and community-driven, from a student's first qualification to further studies.</p>
        <div className="grid gap-4 md:grid-cols-3">
          {pillars.map(([t, x]) => (
            <div key={t} className={cn(CARD, "p-5")}>
              <h3 className="font-bold text-[#10241a]">{t}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">{x}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section tint id="enquire">
        <div className="grid items-start gap-8 lg:grid-cols-2">
          <div>
            <h2 className={H2}>Start your career in care</h2>
            <p className="mt-2 text-[15px] text-[#4c5852]">Leave your details and an admissions representative will contact you about the programme, the fees and the next intake.</p>
            <div className="mt-6 overflow-hidden rounded-lg shadow-md">
              <Photo path="/site/care-at-home.jpg" alt="A carer assisting an elderly lady at home" className="aspect-[16/10] w-full" />
            </div>
          </div>
          <StudyForm d={d} title="I want to study" consentText={CONSENT_STUDY} showApply />
        </div>
      </Section>

      <Section>
        <h2 className={cn(H2, "mb-7")}>Admission in four steps</h2>
        <Steps />
      </Section>

      {reviews.length > 0 && (
        <Section tint>
          <h2 className={cn(H2, "mb-7")}>What our students say</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {reviews.slice(0, 6).map((r) => (
              <figure key={r.id} className={cn(CARD, "border-t-4 border-t-[#f5c400] p-5")}>
                <Quote className="h-5 w-5 text-[#1c8452]" aria-hidden />
                <blockquote className="mt-2 text-[15px] leading-relaxed">{r.quote}</blockquote>
                <figcaption className="mt-4 text-sm font-bold text-[#10241a]">{r.name}<span className="block text-xs font-normal text-[#5b6660]">{r.detail || "Student"}</span></figcaption>
              </figure>
            ))}
          </div>
        </Section>
      )}

      <Section>
        <CtaBand applyOpen={applyOpen} />
      </Section>
    </>
  );
}

function CtaBand({ applyOpen }: { applyOpen: boolean }) {
  return (
    <div className={cn(HERO_BG, "flex flex-col gap-5 rounded-xl p-7 text-white shadow-lg sm:p-9 md:flex-row md:items-center md:justify-between")}>
      <div>
        <h2 className="text-2xl font-extrabold">Begin your career in care</h2>
        <p className="mt-1.5 max-w-[560px] text-sm text-white/85">Apply online in about ten minutes, or visit our office, where our friendly staff will gladly assist you.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        {applyOpen && <Link to={APPLICATION_FORM_PATH} className={BTN_YELLOW}>Apply online</Link>}
        <Link to={SITE_PATHS.contact} className={BTN_GHOST}>Visit our office</Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Programmes
// ---------------------------------------------------------------------
type Filter = "all" | "qcto" | "cpd" | "grade10";

function ProgrammesPage({ d }: { d: SiteData }) {
  const [filter, setFilter] = useState<Filter>("all");
  const tabs: [Filter, string][] = [["all", "All programmes"], ["qcto", "QCTO qualifications"], ["cpd", "CPD skills programmes"], ["grade10", "Grade 10 entry"]];
  const list = d.courses.filter((c) =>
    filter === "all" ? true : filter === "qcto" ? isQcto(c) : filter === "cpd" ? !isQcto(c) : /10/.test(entryText(c)));
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Programmes"]]} title="Our programmes"
        text="QCTO occupational qualifications lead to a nationally recognised occupational certificate. Skills-based CPD programmes develop practical competencies for the healthcare environment." />
      <Section>
        <div role="tablist" aria-label="Filter programmes" className={cn(CARD, "mb-6 inline-flex flex-wrap gap-1 p-1")}>
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={filter === k} type="button" onClick={() => setFilter(k)}
              className={cn("rounded-md px-3.5 py-2 text-[13px] font-semibold", filter === k ? "bg-[#0f6b45] text-white" : "text-[#26342c] hover:bg-[#f1f5f2]")}>{label}</button>
          ))}
        </div>
        <CourseGrid list={list} d={d} />
        <p className="mt-8 rounded-md border-l-4 border-[#1c8452] bg-[#e9f4ee] px-5 py-4 text-sm leading-relaxed">
          <strong>Interested in a career in nursing?</strong> Our programmes build a solid foundation in patient care, communication and professional practice, and some of our students have gone on to further their studies in nursing. Our admissions team will gladly guide you on the pathway that suits your goals.
        </p>
      </Section>
    </>
  );
}

function ProgrammePage({ d, c }: { d: SiteData; c: WebsiteCourse }) {
  const applyOpen = d.s?.applications_open !== false;
  const showFees = d.s?.show_fees !== false && c.monthly_fee_text;
  const m = months(c);
  const learn = parseLines(c.learn_points);
  const careers = parseLines(c.careers);
  const related = [...d.courses.filter((x) => x.id !== c.id && x.category === c.category), ...d.courses.filter((x) => x.id !== c.id && x.category !== c.category)].slice(0, 3);
  const rows: [string, ReactNode][] = isQcto(c)
    ? [
      ["Qualification type", c.course_type || "Occupational certificate"],
      ["NQF level", c.nqf_level ? `NQF Level ${c.nqf_level}` : null],
      ["Credits", c.credits],
      ["SAQA ID", c.saqa_id && <>{c.saqa_id} · <a href={saqaUrl(c.saqa_id)} target="_blank" rel="noreferrer" className={LINK}>verify on SAQA</a></>],
      ["Curriculum code", c.curriculum_code],
      ["QCTO accreditation", c.accreditation_no],
      ["Entry requirement", entryText(c)],
      ["Mode of delivery", c.delivery],
      ["Duration", c.duration],
    ]
    : [
      ["Programme type", c.course_type || "Skills-based CPD programme"],
      ["CPD accreditation", `SA CPD Body, accreditation number ${CPD_NUMBER}`],
      ["Learning partner", "Alison, international learning provider"],
      ["Entry requirement", entryText(c)],
      ["Mode of delivery", c.delivery],
      ["Duration", c.duration],
    ];
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Programmes", SITE_PATHS.programmes], [c.title]]} title={c.title} text={c.summary}
        chip={<TypeChip c={c} />}
        aside={<div className="overflow-hidden rounded-xl border-4 border-white/90 shadow-xl"><Photo path={c.image_path} alt={c.title} className="aspect-[16/10] w-full" /></div>}>
        {applyOpen && <Link to={applyLink(c)} className={BTN_YELLOW}>Apply for this programme</Link>}
        <a href="#enquire" className={BTN_GHOST}>Make an enquiry</a>
      </PageHero>
      <Section>
        <div className="grid items-start gap-8 lg:grid-cols-[1.35fr_1fr]">
          <div className="space-y-8">
            {isQcto(c) ? (
              <p className="rounded-md border-l-4 border-[#1c8452] bg-[#e9f4ee] px-4 py-3 text-sm leading-relaxed">
                <strong>Verify this qualification</strong> on the <a href={QCTO_URL} target="_blank" rel="noreferrer" className={LINK}>QCTO website</a>, by contacting the QCTO directly, or on the {c.saqa_id ? <a href={saqaUrl(c.saqa_id)} target="_blank" rel="noreferrer" className={LINK}>SAQA register</a> : "SAQA register"}.
              </p>
            ) : null}
            {c.notice && (
              <p className={cn("rounded-md border-l-4 px-4 py-3 text-sm leading-relaxed", isQcto(c) ? "border-[#1c8452] bg-[#e9f4ee]" : "border-[#f5c400] bg-[#fff8dc]")}>
                {!isQcto(c) && <strong>Please note: </strong>}{c.notice}
              </p>
            )}
            {learn.length > 0 && (
              <div>
                <h2 className={cn(H2, "mb-4 text-[24px] sm:text-[26px]")}>Programme content</h2>
                <Ticks items={learn} />
              </div>
            )}
            {c.description && <p className="whitespace-pre-line text-[15px] leading-relaxed text-[#33413a]">{c.description}</p>}
            <div>
              <h2 className={cn(H2, "mb-4 text-[24px] sm:text-[26px]")}>Programme details</h2>
              <div className={cn(CARD, "px-4")}>
                <table className="w-full text-sm">
                  <tbody>
                    {rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => (
                      <tr key={k} className="border-b border-[#e3e8e4] last:border-0">
                        <th scope="row" className="w-[42%] py-3 pr-3 text-left font-normal text-[#5b6660]">{k}</th>
                        <td className="py-3 font-semibold">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="space-y-5 lg:sticky lg:top-24">
            {showFees && (
              <div className={cn(CARD, "p-5")}>
                <p className="text-xs text-[#5b6660]">Monthly tuition</p>
                <p className="text-[34px] font-extrabold leading-tight text-[#0b5a3c]">{c.monthly_fee_text}</p>
                {m && <p className="text-sm font-semibold">Spread across {m} convenient monthly instalments.</p>}
                {c.registration_fee_text && <p className="mt-1 text-sm">Registration fee: <strong>{c.registration_fee_text}</strong></p>}
                <p className="mt-2 text-xs text-[#5b6660]">Fees for bursary and sponsored students differ. <Link to={SITE_PATHS.contact} className={LINK}>Request a quotation</Link>.</p>
              </div>
            )}
            {careers.length > 0 && (
              <div className={cn(CARD, "p-5")}>
                <h2 className="mb-3 font-bold text-[#10241a]">Career opportunities</h2>
                <Ticks items={careers} />
              </div>
            )}
            <div id="enquire" className="scroll-mt-24">
              <StudyForm d={d} title="Ask about this programme" course={c} consentText={CONSENT_ENQUIRY} showApply />
            </div>
          </div>
        </div>
      </Section>
      {related.length > 0 && (
        <Section tint>
          <h2 className={cn(H2, "mb-7")}>Related programmes</h2>
          <CourseGrid list={related} d={d} />
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------
// Fees
// ---------------------------------------------------------------------
function FeesPage({ d }: { d: SiteData }) {
  const c = contact(d.s);
  const showFees = d.s?.show_fees !== false;
  const terms = parseLines(d.s?.payment_terms);
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Fees"]]} title="Tuition fees"
        text="Quality training made accessible: tuition for each programme is spread across convenient monthly instalments, giving students the freedom to focus on their studies." />
      <Section>
        <div className={cn(CARD, "overflow-x-auto px-4")}>
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-[#d6ddd8] text-left text-xs text-[#5b6660]">
                <th className="py-3 font-semibold">Programme</th><th className="py-3 font-semibold">Type</th><th className="py-3 font-semibold">Duration</th><th className="py-3 font-semibold">Monthly tuition</th>
              </tr>
            </thead>
            <tbody>
              {d.courses.map((x) => (
                <tr key={x.id} className="border-b border-[#e3e8e4] last:border-0">
                  <td className="py-3 pr-3"><Link to={`/programmes/${x.id}`} className={LINK}>{x.title}</Link></td>
                  <td className="py-3 pr-3">{typeText(x)}</td>
                  <td className="py-3 pr-3">{x.duration}</td>
                  <td className="py-3 font-bold">{showFees && x.monthly_fee_text ? `${x.monthly_fee_text} per month` : "Contact us"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 rounded-md border-l-4 border-[#f5c400] bg-[#fff8dc] px-4 py-3 text-sm">
          Fees for students funded by a bursary or sponsor differ from the fees above. Sponsors and employers may <Link to={SITE_PATHS.contact} className={LINK}>contact our office</Link> for a formal quotation.
        </p>
      </Section>
      <Section tint>
        <div className="grid gap-5 md:grid-cols-2">
          <div className={cn(CARD, "p-5")}>
            <h2 className="mb-3 font-bold text-[#10241a]">Payment information</h2>
            <Ticks items={[
              "Our banking details are provided in the online application form once a programme has been selected, and are also available at our office.",
              "Use your name and surname as the payment reference.",
              "A once-off registration fee confirms your enrolment.",
              ...terms,
            ]} />
          </div>
          <div className={cn(CARD, "p-5")}>
            <h2 className="mb-3 font-bold text-[#10241a]">Payment safety</h2>
            <p className="text-sm leading-relaxed">{d.s?.site_name || "Christ Nursing Solutions"} will never request payment into a personal account, and will never change its banking details by WhatsApp or SMS.</p>
            <p className="mt-3 text-sm leading-relaxed">If anything appears unusual, please confirm with our office on {c.tel ? <a href={c.tel} className={LINK}>{c.phone}</a> : c.phone} before making a payment.</p>
          </div>
        </div>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------
// Admissions
// ---------------------------------------------------------------------
function AdmissionsPage({ d }: { d: SiteData }) {
  const applyOpen = d.s?.applications_open !== false;
  const docs = parseLines(d.s?.documents_note);
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Admissions"]]} title="Admissions"
        text="Apply online in approximately ten minutes, or visit our office, where our friendly staff will gladly assist you with your application.">
        {applyOpen && <Link to={APPLICATION_FORM_PATH} className={BTN_YELLOW}>Apply online</Link>}
        <Link to={SITE_PATHS.contact} className={BTN_GHOST}>Visit our office</Link>
      </PageHero>
      <Section><Steps /></Section>
      <Section tint>
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <div className={cn(CARD, "p-5")}>
            <h2 className="mb-3 font-bold text-[#10241a]">Required documents</h2>
            <Ticks items={docs.length ? docs : ["Certified copy of ID or passport", "Highest school certificate or latest school report", "Proof of residence", "Proof of payment of the registration fee"]} />
          </div>
          <div className={cn(CARD, "overflow-x-auto p-5")}>
            <h2 className="mb-2 font-bold text-[#10241a]">Entry requirements</h2>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-[#d6ddd8] text-left text-xs text-[#5b6660]"><th className="py-2 font-semibold">Programme</th><th className="py-2 font-semibold">Minimum entry</th><th className="py-2 font-semibold">Duration</th></tr></thead>
              <tbody>
                {d.courses.map((x) => (
                  <tr key={x.id} className="border-b border-[#e3e8e4] last:border-0">
                    <td className="py-2.5 pr-3"><Link to={`/programmes/${x.id}`} className={LINK}>{x.title}</Link></td>
                    <td className="py-2.5 pr-3">{entryText(x)}</td>
                    <td className="py-2.5">{x.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>
      <Section>
        <h2 className={cn(H2, "mb-7")}>Information for parents and guardians</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">Accreditation</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">Our occupational qualifications are registered with SAQA and quality-assured by the QCTO. Details are published on each programme page and on our <Link to={SITE_PATHS.about} className={LINK}>About us</Link> page.</p>
          </div>
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">Fees</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">Each programme page shows the monthly tuition and duration. A formal quotation is available from our office.</p>
          </div>
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">Visit us</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">Parents and guardians are welcome to visit our office to meet our staff and discuss their child's studies.</p>
          </div>
        </div>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------
// About us
// ---------------------------------------------------------------------
function AboutPage({ d }: { d: SiteData }) {
  const quals = d.courses.filter(isQcto);
  const values = [
    ["Compassion and dignity", "We instil care that honours the dignity, rights and wellbeing of every individual.", "border-t-[#1c8452]"],
    ["Integrity", "We uphold honesty, transparency and accountability in everything we do.", "border-t-[#14838a]"],
    ["Excellence", "We pursue the highest standards in teaching, practical training and assessment, so that every student performs with competence and confidence.", "border-t-[#c8920a]"],
    ["Service to communities", "We nurture a spirit of service, equipping students to make a meaningful difference in the lives of individuals, families and communities.", "border-t-[#3b4fb8]"],
  ];
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["About us"]]} title={`About ${d.s?.site_name || "Christ Nursing Solutions"}`} text={d.s?.about_text} />
      <Section>
        <div className="grid items-center gap-8 lg:grid-cols-2">
          <div className="space-y-6">
            <div>
              <h2 className={H2}>Our mission</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-[#33413a]">To develop skilled, compassionate and workplace-ready professionals for South Africa's healthcare and social care sectors through accredited occupational qualifications, practical training and community-driven learning.</p>
            </div>
            <div>
              <h2 className={H2}>Our vision</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-[#33413a]">To continue equipping and empowering our communities through quality, accessible healthcare and social care education, developing competent, compassionate and workplace-ready professionals who uplift the people they serve.</p>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl shadow-lg"><Photo path={d.s?.hero_image_path || "/site/gallery-class-group.jpg"} alt="Our students and staff" className="aspect-[4/3] w-full" /></div>
        </div>
      </Section>
      <Section tint>
        <h2 className={cn(H2, "mb-7")}>Our values</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {values.map(([t, x, b]) => (
            <div key={t} className={cn(CARD, "border-t-4 p-5", b)}>
              <h3 className="font-bold text-[#10241a]">{t}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">{x}</p>
            </div>
          ))}
        </div>
      </Section>
      <Section>
        <h2 className={cn(H2, "mb-7")}>Accreditation and recognition</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">Quality Council for Trades and Occupations (QCTO)</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">The QCTO is the statutory quality council established in terms of the Skills Development Act, 1998 (Act No. 97 of 1998). It oversees the development, delivery, assessment and certification of occupational qualifications, and quality-assures accredited skills development providers, including their programmes and learning material.</p>
          </div>
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">South African Council for Social Service Professions (SACSSP)</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">The SACSSP is the statutory body that registers and regulates social service practitioners in South Africa. {d.s?.site_name || "Christ Nursing Solutions"} is recognised by the SACSSP as a skills development provider, and our Social Auxiliary Worker students register with the Council.</p>
          </div>
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">SA CPD Body</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">Our skills-based CPD programmes are accredited by the SA CPD Body under accreditation number {CPD_NUMBER}.</p>
          </div>
          <div className={cn(CARD, "p-5")}>
            <h3 className="font-bold text-[#10241a]">Verify our accreditation</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4c5852]">Our QCTO accreditation may be verified on the <a href={QCTO_URL} target="_blank" rel="noreferrer" className={LINK}>QCTO website</a> or by contacting the QCTO directly. Our qualifications may be verified on the <a href="https://allqs.saqa.org.za" target="_blank" rel="noreferrer" className={LINK}>SAQA register</a>.</p>
          </div>
        </div>
        {quals.length > 0 && (
          <div className={cn(CARD, "mt-5 overflow-x-auto px-4")}>
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b border-[#d6ddd8] text-left text-xs text-[#5b6660]"><th className="py-3 font-semibold">Qualification</th><th className="py-3 font-semibold">NQF level</th><th className="py-3 font-semibold">Credits</th><th className="py-3 font-semibold">SAQA ID</th><th className="py-3 font-semibold">QCTO accreditation</th></tr></thead>
              <tbody>
                {quals.map((x) => (
                  <tr key={x.id} className="border-b border-[#e3e8e4] last:border-0">
                    <td className="py-3 pr-3">{x.title}</td>
                    <td className="py-3">{x.nqf_level}</td>
                    <td className="py-3">{x.credits}</td>
                    <td className="py-3">{x.saqa_id && <a href={saqaUrl(x.saqa_id)} target="_blank" rel="noreferrer" className={LINK}>{x.saqa_id}</a>}</td>
                    <td className="py-3 font-semibold">{x.accreditation_no}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------
// FAQ
// ---------------------------------------------------------------------
function FaqPage({ d }: { d: SiteData }) {
  const [open, setOpen] = useState<string | null>(d.faqs[0]?.id ?? null);
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["FAQ"]]} title="Frequently asked questions" />
      <Section>
        <div className="mx-auto max-w-[860px] space-y-3">
          {d.faqs.map((f) => {
            const isOpen = open === f.id;
            return (
              <div key={f.id} className={CARD}>
                <h2>
                  <button type="button" onClick={() => setOpen(isOpen ? null : f.id)} aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left text-[15px] font-bold text-[#10241a]">
                    {f.question}
                    <ChevronDown className={cn("h-5 w-5 shrink-0 text-[#0f6b45] transition", isOpen && "rotate-180")} aria-hidden />
                  </button>
                </h2>
                {isOpen && <p className="whitespace-pre-line px-5 pb-5 text-sm leading-relaxed text-[#33413a]">{f.answer}</p>}
              </div>
            );
          })}
          {d.faqs.length === 0 && <p className="text-center text-[#4c5852]">Questions will appear here soon. <Link to={SITE_PATHS.contact} className={LINK}>Contact us</Link> in the meantime.</p>}
        </div>
      </Section>
    </>
  );
}

const WaIcon = ({ className }: { className?: string }) => <WhatsAppIcon className={cn(className, "!text-[#25D366]")} />;

// ---------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------
function ContactPage({ d }: { d: SiteData }) {
  const c = contact(d.s);
  const social = [c.facebook && ["Facebook", c.facebook], c.instagram && ["Instagram", c.instagram], c.tiktok && ["TikTok", c.tiktok]].filter(Boolean) as [string, string][];
  const Row = ({ icon: Icon, label, children }: { icon: (p: { className?: string }) => ReactNode; label: string; children: ReactNode }) => (
    <div className="flex gap-3 border-b border-[#e3e8e4] py-3.5 last:border-0">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#0f6b45]" aria-hidden />
      <div><p className="text-xs text-[#5b6660]">{label}</p><div className="text-[15px] font-semibold">{children}</div></div>
    </div>
  );
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Contact"]]} title="Contact us"
        text="Contact our office by telephone, WhatsApp or email, visit us in person, or send an enquiry using the form below." />
      <Section>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <div className="space-y-5">
            <div className={cn(CARD, "px-5 py-1")}>
              <Row icon={Phone} label="Telephone">{c.tel ? <a href={c.tel} className="text-[#10241a] no-underline">{c.phone}</a> : c.phone}</Row>
              {c.wa && <Row icon={WaIcon} label="WhatsApp"><a href={c.wa} target="_blank" rel="noreferrer" className="text-[#10241a] no-underline">{c.whatsapp}</a></Row>}
              {(c.email || c.email2) && (
                <Row icon={Mail} label="Email">
                  {[c.email, c.email2].filter(Boolean).map((e) => <a key={e} href={`mailto:${e}`} className="block break-all text-[#10241a] no-underline">{e}</a>)}
                </Row>
              )}
              {social.length > 0 && (
                <Row icon={Users} label="Social media">
                  {social.map(([label, url], i) => <span key={label}>{i > 0 && " · "}<a href={url} target="_blank" rel="noreferrer" className={LINK}>{label}</a></span>)}
                </Row>
              )}
            </div>
            <div className={cn(CARD, "p-5")}>
              <h2 className="flex items-center gap-2 font-bold text-[#10241a]"><MapPin className="h-5 w-5 text-[#0f6b45]" aria-hidden /> Our office</h2>
              <p className="mt-2 font-semibold">Kimberley</p>
              <p className="text-sm text-[#33413a]">{c.lines.join(", ")}</p>
              {c.hours && <p className="mt-2 whitespace-pre-line text-sm text-[#33413a]">{c.hours}</p>}
              <a href={c.map} target="_blank" rel="noreferrer" className={cn(LINK, "mt-3 inline-block text-sm")}>View on Google Maps</a>
            </div>
          </div>
          <StudyForm d={d} title="Send an enquiry" consentText={CONSENT_ENQUIRY} />
        </div>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------
// Privacy policy
// ---------------------------------------------------------------------
function PrivacyPage({ d }: { d: SiteData }) {
  const c = contact(d.s);
  const fill = (t: string) => t.replace(", or by email at {email}", c.email ? `, or by email at ${c.email}` : "").replace("{email}", c.email ?? "");
  return (
    <>
      <PageHero crumbs={[["Home", SITE_PATHS.home], ["Privacy policy"]]} title="Privacy policy"
        text={`Protection of Personal Information Policy, issued in terms of the Protection of Personal Information Act, 2013 (Act No. 4 of 2013). Last updated: ${PRIVACY_UPDATED}`} />
      <Section>
        <div className="mx-auto max-w-[860px]">
          <nav aria-label="Contents" className={cn(CARD, "mb-8 p-5")}>
            <h2 className="mb-3 font-bold text-[#10241a]">Contents</h2>
            <ol className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              {PRIVACY_SECTIONS.map((s, i) => <li key={s.title}><a href={`#p${i + 1}`} className={LINK}>{s.title}</a></li>)}
            </ol>
          </nav>
          <div className="space-y-7">
            {PRIVACY_SECTIONS.map((s, i) => {
              const groups: (string | string[])[] = [];
              for (const [kind, text] of s.blocks) {
                if (kind === "li") {
                  const last = groups[groups.length - 1];
                  if (Array.isArray(last)) last.push(text); else groups.push([text]);
                } else groups.push(text);
              }
              return (
                <section key={s.title} id={`p${i + 1}`} className="scroll-mt-24">
                  <h2 className="text-lg font-bold text-[#10241a]">{s.title}</h2>
                  <div className="mt-2 space-y-2.5 text-[14.5px] leading-relaxed text-[#33413a]">
                    {groups.map((g, j) => Array.isArray(g)
                      ? <ul key={j} className="list-disc space-y-1 pl-6">{g.map((t) => <li key={t}>{fill(t)}</li>)}</ul>
                      : <p key={j}>{fill(g)}</p>)}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </Section>
    </>
  );
}
