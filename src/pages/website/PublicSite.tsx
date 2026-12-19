import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Clock, Mail, MapPin, Menu, Megaphone, Newspaper, Phone, Send, X } from "lucide-react";
import { Alert, Spinner, nameCase } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { WebsiteCourse, WebsiteCourseCategory, WebsiteLayout, WebsitePost, WebsiteSettings } from "@/lib/types";
import { APPLICATION_FORM_PATH, cn, formatDate } from "@/lib/utils";
import {
  COURSE_CATEGORIES, imageUrl, LAYOUTS, parseLines, parseModules, parsePairs, POST_KINDS, postIsLive, safeUrl, telLink, useWebsiteCourses,
  useWebsiteFaqs, useWebsiteGallery, useWebsitePosts, useWebsiteSettings, useWebsiteTestimonials, websiteError, whatsappLink,
} from "./websiteShared";
import { ModernSite } from "./NewSite";

const applyLink = (c?: WebsiteCourse | null) => (c?.qualification_id ? `${APPLICATION_FORM_PATH}?course=${c.qualification_id}` : APPLICATION_FORM_PATH);
const H = "font-display font-extrabold";
const KICKER = "text-[13px] font-bold uppercase tracking-[.14em] text-site-rust";
const BTN_ORANGE = "inline-flex items-center justify-center gap-2 rounded-lg bg-site-orange px-6 py-3.5 font-bold text-white hover:brightness-95";
const BTN_GREEN = "inline-flex items-center justify-center rounded-lg bg-site-mid px-4 py-3 text-sm font-bold text-white hover:bg-site-green";
const BTN_GREEN_OUTLINE = "inline-flex items-center justify-center rounded-lg border-2 border-site-mid px-4 py-2.5 text-sm font-bold text-site-mid hover:bg-site-mint";

/** "/" for visitors: the website when it is switched on, otherwise the sign-in page. */
export function VisitorHome() {
  const settings = useWebsiteSettings();
  if (settings.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (!settings.data?.published) return <Navigate to="/login" replace />;
  return <PublicHome />;
}

/** Website pages are only shown once published; admins can preview them before that. */
function useSiteGate() {
  const settings = useWebsiteSettings();
  const { isAdmin, loading } = useAuth();
  const s = settings.data;
  const blocked = !settings.isLoading && !loading && !settings.error && !s?.published && !isAdmin;
  return { settings, s, blocked, preview: Boolean(s && !s.published && isAdmin) };
}

function usePageTitle(name: string | undefined, title?: string) {
  useEffect(() => {
    const old = document.title;
    const site = name || "Christ Nursing Solutions";
    document.title = title ? `${title} | ${site}` : `${site} | Healthcare & Social Care training`;
    return () => { document.title = old; };
  }, [name, title]);
}

const waText = "Hello, I would like to know more about your programmes.";

// ---------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------
function Brand({ s, small }: { s: WebsiteSettings | null | undefined; small?: boolean }) {
  return (
    <Link to="/home" className="flex items-center gap-3 no-underline">
      <img src="/logo.png" alt={`${s?.site_name ?? "Christ Nursing Solutions"} logo`} className={cn("rounded-full bg-white object-contain", small ? "h-12 w-12" : "h-[52px] w-[52px]")} />
      <span className={cn(H, "leading-tight text-site-green", small ? "text-lg" : "text-[19px]")}>
        {s?.site_name || "Christ Nursing Solutions"}
        {!small && s?.tagline && <span className="block text-[11px] font-bold uppercase tracking-[.18em] text-[#8A6A00]">{s.tagline}</span>}
      </span>
    </Link>
  );
}

function SiteShell({ s, preview, children }: { s: WebsiteSettings | null | undefined; preview: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const links: [string, string][] = [["Programmes", "/home#programmes"], ["How to Apply", "/home#apply"], ["Fees", "/home#fees"], ["FAQ", "/home#faq"], ["Contact", "/home#contact"]];
  const wa = whatsappLink(s?.whatsapp, waText);
  const applyOpen = s?.applications_open !== false;
  return (
    <div className="min-h-screen bg-white font-sans text-[#1F2A24]">
      {preview && (
        <div className="bg-site-gold px-4 py-2 text-center text-sm font-medium text-site-dark">
          Preview – visitors can’t see the website yet. Switch it on in <Link to="/website" className="underline">Website → Home page</Link>.
        </div>
      )}
      {/* top bar */}
      <div className="hidden bg-site-dark text-[13px] text-site-soft md:block">
        <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-x-6 gap-y-1 px-6 py-2">
          <span>{(s?.address ?? "").replace(/\n/g, ", ")}</span>
          <span className="flex flex-wrap gap-5">
            {s?.whatsapp && <a href={wa ?? "#"} target="_blank" rel="noopener noreferrer" className="text-site-soft hover:text-white">WhatsApp {s.whatsapp}</a>}
            {s?.phone && <a href={telLink(s.phone)!} className="text-site-soft hover:text-white">Tel {s.phone}</a>}
            {s?.email && <a href={`mailto:${s.email}`} className="text-site-soft hover:text-white">{s.email}</a>}
          </span>
        </div>
      </div>
      {/* header */}
      <header className="sticky top-0 z-30 border-b border-site-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-3.5">
          <Brand s={s} />
          <nav aria-label="Main" className="hidden items-center gap-[22px] text-[15px] font-semibold lg:flex">
            {links.map(([l, to]) => <Link key={l} to={to} className="text-[#1F2A24] no-underline hover:text-site-mid">{l}</Link>)}
            <Link to="/login" className="text-site-mid no-underline hover:underline">Login</Link>
            {applyOpen && <Link to={APPLICATION_FORM_PATH} className="rounded-lg bg-site-orange px-[22px] py-3 font-bold text-white no-underline hover:brightness-95">Apply Now</Link>}
          </nav>
          <button className="rounded-lg p-2 text-site-green lg:hidden" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
            {open ? <X className="h-7 w-7" /> : <Menu className="h-7 w-7" />}
          </button>
        </div>
        {open && (
          <nav aria-label="Main" className="space-y-1 border-t border-site-line px-6 py-3 lg:hidden">
            {links.map(([l, to]) => <Link key={l} to={to} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 font-semibold text-[#1F2A24] hover:bg-site-mint">{l}</Link>)}
            <Link to="/login" className="block rounded-lg px-3 py-3 font-semibold text-site-mid hover:bg-site-mint">Staff & learner login</Link>
            {applyOpen && <Link to={APPLICATION_FORM_PATH} className="block rounded-lg bg-site-orange px-3 py-3 text-center font-bold text-white">Apply Now</Link>}
          </nav>
        )}
      </header>
      <main>{children}</main>
      <Footer s={s} />
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp"
          className="fixed bottom-[22px] right-[22px] z-30 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#25A244] shadow-[0_6px_18px_rgba(0,0,0,.25)] hover:brightness-95">
          <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm4.5 12.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z" /></svg>
        </a>
      )}
    </div>
  );
}

function Footer({ s }: { s: WebsiteSettings | null | undefined }) {
  const socials = [[s?.facebook_url, "Facebook"], [s?.instagram_url, "Instagram"], [s?.tiktok_url, "TikTok"]] as const;
  return (
    <footer id="contact-footer" className="bg-site-dark text-site-soft">
      <div className="mx-auto grid max-w-[1200px] gap-7 px-6 pb-7 pt-14 text-sm leading-[1.7] sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <h3 className={cn(H, "text-lg text-white")}>{s?.site_name || "Christ Nursing Solutions"}</h3>
          <p className="mt-2">{s?.tagline ? `${s.tagline} training` : "Training"}{s?.address ? ` in ${s.address.split("\n").pop()?.split(",")[0]}` : ""}.{s?.company_reg && <><br />Reg. No. {s.company_reg}</>}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {socials.map(([url, label]) => safeUrl(url) && (
              <a key={label} href={safeUrl(url)!} target="_blank" rel="noopener noreferrer" className="rounded-full bg-site-green px-3 py-1 text-xs font-semibold text-white hover:bg-site-mid">{label}</a>
            ))}
          </div>
        </div>
        <div>
          <h4 className="text-sm font-bold text-site-gold">Contact</h4>
          <p className="mt-2">
            {s?.whatsapp && <>WhatsApp {s.whatsapp}<br /></>}
            {s?.phone && <>Tel {s.phone}<br /></>}
            {s?.email && <><a href={`mailto:${s.email}`} className="text-site-soft hover:text-white">{s.email}</a><br /></>}
            {s?.email2 && <a href={`mailto:${s.email2}`} className="text-site-soft hover:text-white">{s.email2}</a>}
          </p>
        </div>
        <div>
          <h4 className="text-sm font-bold text-site-gold">Location</h4>
          <p className="mt-2 whitespace-pre-line">{s?.address}</p>
          {s?.office_hours && <p className="mt-1 whitespace-pre-line">{s.office_hours}</p>}
          {safeUrl(s?.map_url) && <a href={safeUrl(s?.map_url)!} target="_blank" rel="noopener noreferrer" className="text-site-soft underline hover:text-white">Open in Google Maps</a>}
        </div>
        <div>
          <h4 className="text-sm font-bold text-site-gold">Quick links</h4>
          <p className="mt-2 flex flex-col">
            <Link to="/home#programmes" className="text-site-soft hover:text-white">Programmes</Link>
            <Link to={APPLICATION_FORM_PATH} className="text-site-soft hover:text-white">Apply online</Link>
            <Link to="/applicationstatus" className="text-site-soft hover:text-white">Track my application</Link>
            <Link to="/home#fees" className="text-site-soft hover:text-white">Fees</Link>
            <Link to="/home#faq" className="text-site-soft hover:text-white">FAQ</Link>
            <Link to="/login" className="text-site-soft hover:text-white">Staff & learner login</Link>
          </p>
        </div>
      </div>
      <p className="mx-auto max-w-[1200px] border-t border-[#2C5A3C] px-6 pb-7 pt-4 text-[13px]">© {new Date().getFullYear()} {s?.site_name || "Christ Nursing Solutions"}. All rights reserved.</p>
    </footer>
  );
}

function Picture({ path, alt, className }: { path: string | null; alt: string; className?: string }) {
  const url = imageUrl(path);
  if (!url) return (
    <div className={cn("flex items-center justify-center bg-gradient-to-br from-site-green to-site-mid", className)}>
      <img src="/logo.png" alt="" className="h-20 w-20 rounded-full bg-white object-contain opacity-90" />
    </div>
  );
  return <img src={url} alt={alt} loading="lazy" className={cn("block object-cover", className)} />;
}

const Section = ({ id, className, children }: { id?: string; className?: string; children: ReactNode }) => (
  <section id={id} className={cn("scroll-mt-24", className)}><div className="mx-auto max-w-[1200px] px-6">{children}</div></section>
);

function Heading({ kicker, title, center }: { kicker?: string; title: string; center?: boolean }) {
  return (
    <div className={cn(center && "text-center")}>
      {kicker && <p className={KICKER}>{kicker}</p>}
      <h2 className={cn(H, "mt-1.5 text-[30px] leading-tight text-site-green sm:text-4xl")}>{title}</h2>
    </div>
  );
}

// ---------------------------------------------------------------------
// Home page
// ---------------------------------------------------------------------
export function PublicHome() {
  const { settings, s, blocked, preview } = useSiteGate();
  const courses = useWebsiteCourses();
  const posts = useWebsitePosts();
  const faqs = useWebsiteFaqs();
  const reviews = useWebsiteTestimonials();
  const gallery = useWebsiteGallery();
  const [bigPhoto, setBigPhoto] = useState<string | null>(null);
  const location = useLocation();
  const [tab, setTab] = useState<WebsiteCourseCategory | "all">("all");
  usePageTitle(s?.site_name);

  const ready = !settings.isLoading && !courses.isLoading && !posts.isLoading;
  useEffect(() => {
    if (!ready || !location.hash) return;
    const t = setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "smooth" }), 60);
    return () => clearTimeout(t);
  }, [ready, location.hash]);

  const liveCourses = useMemo(() => (courses.data ?? []).filter((c) => c.published), [courses.data]);
  const cats = (Object.keys(COURSE_CATEGORIES) as WebsiteCourseCategory[]).filter((k) => liveCourses.some((c) => c.category === k));

  if (blocked) return <Navigate to="/login" replace />;
  if (!ready) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (settings.error) return <div className="mx-auto max-w-xl p-10"><Alert>{websiteError(settings.error)}</Alert></div>;

  const shown = tab === "all" ? liveCourses : liveCourses.filter((c) => c.category === tab);
  const live = (posts.data ?? []).filter((p) => postIsLive(p));
  const adverts = live.filter((p) => p.kind === "advert");
  const news = live.filter((p) => p.kind !== "advert");
  const faqList = (faqs.data ?? []).filter((f) => f.published);
  const reviewList = (reviews.data ?? []).filter((r) => r.published);
  const photos = (gallery.data ?? []).filter((g) => g.published && imageUrl(g.image_path));
  const highlights = parsePairs(s?.highlights);
  const steps = parsePairs(s?.apply_steps);
  const feeBoxes = parsePairs(s?.fees_boxes);
  const reasons = parseLines(s?.why_us);
  const titleLines = (s?.hero_title || "Start today.").split("\n").filter(Boolean);
  const wa = whatsappLink(s?.whatsapp, waText);
  const prospectus = imageUrl(s?.prospectus_path);
  const guide = imageUrl(s?.guide_path);
  const applyOpen = s?.applications_open !== false;

  const wanted = new URLSearchParams(location.search).get("layout");
  const layoutPreview = Boolean(wanted && wanted in LAYOUTS && wanted !== (s?.layout ?? "classic"));
  const layout: WebsiteLayout = layoutPreview ? (wanted as WebsiteLayout) : s?.layout && s.layout in LAYOUTS ? s.layout : "classic";
  if (layout === "modern") return <ModernSite page="home" />;

  return (
    <SiteShell s={s} preview={preview}>
      {layoutPreview && (
        <div className="bg-site-cream px-4 py-2 text-center text-sm font-medium text-[#6B4A00]">
          You are previewing the “{LAYOUTS[layout].name}” layout. To use it, choose it in the system under Website → Home page & contact → Website layout.
        </div>
      )}
      <Hero layout={layout} s={s} titleLines={titleLines} applyOpen={applyOpen} prospectus={prospectus} />

      {/* trust strip */}
      {highlights.length > 0 && (
        <section aria-label="Accreditation" className="border-b border-site-line bg-site-mint">
          <div className="mx-auto grid max-w-[1200px] gap-5 px-6 py-6 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
            {highlights.map((h, i) => (
              <div key={i}><h3 className={cn(H, "text-base font-bold text-site-green")}>{h.title}</h3>{h.text && <p className="mt-1 text-sm text-site-text">{h.text}</p>}</div>
            ))}
          </div>
        </section>
      )}

      {/* adverts */}
      {adverts.length > 0 && (
        <Section className="bg-site-cream py-12">
          <Heading kicker="Don’t miss out" title="Specials & announcements" />
          <div className="mt-6 grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">{adverts.map((p) => <PostCard key={p.id} p={p} />)}</div>
        </Section>
      )}

      {/* programmes */}
      <Section id="programmes" className="pb-6 pt-16 sm:pt-[72px]">
        <Heading kicker="Choose your career path" title="Our programmes" />
        {cats.length > 1 && (
          <div role="tablist" aria-label="Programme type" className="my-6 flex flex-wrap gap-2.5">
            {([["all", "All programmes"], ...cats.map((k) => [k, COURSE_CATEGORIES[k]])] as [WebsiteCourseCategory | "all", string][]).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn("min-h-11 rounded-full border-2 px-[18px] py-2.5 text-sm font-semibold", tab === k ? "border-site-green bg-site-green text-white" : "border-site-line bg-white text-site-green hover:border-site-mid")}>
                {label}
              </button>
            ))}
          </div>
        )}
        {!shown.length ? <p className="mt-6 text-site-text">Programme information is coming soon – please contact us.</p> : (
          <div className={cn("grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))] sm:[grid-template-columns:repeat(auto-fill,minmax(340px,1fr))]", cats.length <= 1 && "mt-6")}>
            {shown.map((c) => <CourseCard key={c.id} c={c} s={s} />)}
          </div>
        )}
        {s?.programmes_note && <p className="mt-5 rounded-lg bg-site-cream px-4 py-3 text-[13px] text-[#6B4A00]">{s.programmes_note}</p>}
      </Section>

      {/* how to apply */}
      <Section id="apply" className="mt-14 bg-site-mint py-16 sm:py-[72px]">
        <Heading kicker="Start today" title="How to apply" />
        {steps.length > 0 && (
          <ol className="mt-7 grid list-none gap-[18px] p-0 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
            {steps.map((st, i) => (
              <li key={i} className="rounded-xl border-t-4 border-site-mid bg-white p-[22px]">
                <span className={cn(H, "text-[28px] text-site-orange")}>{String(i + 1).padStart(2, "0")}</span>
                <h3 className={cn(H, "mb-1.5 mt-2 text-[17px] font-bold text-site-green")}>{st.title}</h3>
                {st.text && <p className="text-sm text-site-text">{st.text}</p>}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-7 grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(250px,1fr))]">
          {applyOpen && (
            <Link to={APPLICATION_FORM_PATH} className="rounded-xl bg-site-green p-[22px] no-underline hover:bg-site-mid">
              <h3 className={cn(H, "text-[17px] font-bold text-site-gold")}>Apply online</h3>
              <p className="mt-1.5 text-sm text-site-soft">Fill in the form and upload your documents. Fastest option.</p>
            </Link>
          )}
          {s?.whatsapp && (
            <a href={wa ?? "#"} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-site-line bg-white p-[22px] no-underline hover:border-site-mid">
              <h3 className={cn(H, "text-[17px] font-bold text-site-green")}>WhatsApp</h3>
              <p className="mt-1.5 text-sm text-site-text">{s.whatsapp} – our team will guide you.</p>
            </a>
          )}
          {s?.email && (
            <a href={`mailto:${s.email}`} className="rounded-xl border border-site-line bg-white p-[22px] no-underline hover:border-site-mid">
              <h3 className={cn(H, "text-[17px] font-bold text-site-green")}>Email</h3>
              <p className="mt-1.5 break-words text-sm text-site-text">All documents in one email to {s.email}{s.email2 ? ` or ${s.email2}` : ""}, with your programme.</p>
            </a>
          )}
          {s?.address && (
            <div className="rounded-xl border border-site-line bg-white p-[22px]">
              <h3 className={cn(H, "text-[17px] font-bold text-site-green")}>Visit our office</h3>
              <p className="mt-1.5 text-sm text-site-text">{s.address.replace(/\n/g, ", ")}.</p>
            </div>
          )}
        </div>
        {s?.documents_note && <p className="mt-[18px] rounded-lg bg-[#FDEEE4] px-4 py-3 text-sm text-[#7A3510]"><strong>Please note:</strong> {s.documents_note}</p>}
      </Section>

      {/* fees */}
      {feeBoxes.length > 0 && (
        <Section id="fees" className="py-16 sm:py-[72px]">
          <Heading title="Fees & payment" />
          <div className="mt-6 grid gap-[18px] [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
            {feeBoxes.map((f, i) => (
              <div key={i} className="rounded-xl border border-site-line p-[22px]">
                <h3 className={cn(H, "text-lg font-bold text-site-green")}>{f.title}</h3>
                {f.text && <p className="mt-1.5 text-[15px] text-site-text">{f.text}</p>}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* downloads */}
      {(prospectus || guide) && (
        <section id="downloads" className="bg-site-cream">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-5 px-6 py-12">
            <div className="flex-[1_1_420px]">
              <h2 className={cn(H, "text-[28px] text-site-green")}>Download our documents</h2>
              <p className="mt-1.5 text-[15px] text-site-text">{prospectus && guide ? "Prospectus with fees, and the full Programme & Qualification Guide with modules." : prospectus ? "Our prospectus with programmes and fees." : "The Programme & Qualification Guide with modules."}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              {prospectus && <a href={prospectus} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-site-mid px-[22px] py-3.5 font-bold text-white hover:bg-site-green">Prospectus (PDF)</a>}
              {guide && <a href={guide} target="_blank" rel="noopener noreferrer" className="rounded-lg border-2 border-site-mid bg-white px-5 py-3 font-bold text-site-mid hover:bg-site-mint">Qualification Guide (PDF)</a>}
            </div>
          </div>
        </section>
      )}

      {/* about */}
      {(s?.about_text || reasons.length > 0) && (
        <Section id="about" className="py-16">
          <div className="grid gap-10 lg:grid-cols-2">
            <div>
              <Heading kicker="Who we are" title={s?.about_title || "About us"} />
              {s?.about_text && <p className="mt-4 whitespace-pre-line leading-relaxed text-site-text">{s.about_text}</p>}
            </div>
            {reasons.length > 0 && (
              <div className="rounded-xl border border-site-line p-6">
                <h3 className={cn(H, "mb-4 text-lg font-bold text-site-green")}>Why choose us</h3>
                <ul className="space-y-3">{reasons.map((r, i) => <li key={i} className="flex gap-3 text-site-text"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-site-mid" /> {r}</li>)}</ul>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* faq */}
      {faqList.length > 0 && (
        <section id="faq" className="scroll-mt-24">
          <div className="mx-auto max-w-[900px] px-6 py-16 sm:py-[72px]">
            <Heading title="Frequently asked questions" center />
            <div className="mt-7 flex flex-col gap-3">
              {faqList.map((f) => (
                <details key={f.id} className="group rounded-[10px] border border-site-line px-5 py-[18px]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-bold text-site-green [&::-webkit-details-marker]:hidden">
                    {f.question}<span aria-hidden className="text-xl text-site-mid transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-2.5 whitespace-pre-line text-[15px] leading-relaxed text-site-text">{f.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* news */}
      {news.length > 0 && (
        <Section id="news" className="pb-16">
          <Heading kicker="What’s happening" title="News & events" />
          <div className="mt-6 grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">{news.map((p) => <PostCard key={p.id} p={p} />)}</div>
        </Section>
      )}

      {/* reviews */}
      {reviewList.length > 0 && (
        <Section className="bg-site-mint py-16">
          <h2 className={cn(H, "text-[32px] text-site-green")}>What our learners say</h2>
          <div className="mt-[22px] grid gap-[18px] [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
            {reviewList.map((r) => (
              <figure key={r.id} className="m-0 rounded-xl bg-white p-[22px]">
                <blockquote className="m-0 whitespace-pre-line text-[15px] text-site-text">“{r.quote}”</blockquote>
                <figcaption className="mt-3 font-bold text-site-green">{r.name}{r.detail ? ` · ${r.detail}` : ""}</figcaption>
              </figure>
            ))}
          </div>
        </Section>
      )}

      {/* photo gallery */}
      {photos.length > 0 && (
        <Section id="gallery" className="py-16">
          <Heading kicker="Proud moments" title={s?.gallery_title || "Our graduates"} />
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((g) => (
              <figure key={g.id} className="m-0 overflow-hidden rounded-[14px] border border-site-line bg-white">
                <button type="button" onClick={() => setBigPhoto(imageUrl(g.image_path))} className="block w-full" aria-label={`Open photo${g.caption ? `: ${g.caption}` : ""}`}>
                  <img src={imageUrl(g.image_path)!} alt={g.caption || "Photo"} loading="lazy" className="block aspect-[4/3] w-full object-cover object-[50%_25%] transition hover:opacity-90" />
                </button>
                {g.caption && <figcaption className="px-4 py-3 text-sm font-semibold text-site-green">{g.caption}</figcaption>}
              </figure>
            ))}
          </div>
        </Section>
      )}
      {bigPhoto && (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={() => setBigPhoto(null)}>
          <img src={bigPhoto} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
          <button type="button" onClick={() => setBigPhoto(null)} aria-label="Close" className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-site-dark"><X className="h-6 w-6" /></button>
        </div>
      )}

      {/* contact / enquiry */}
      <section id="contact" className="scroll-mt-24 bg-site-green text-white">
        <div className="mx-auto grid max-w-[1200px] gap-10 px-6 py-16 lg:grid-cols-2">
          <div>
            <p className="text-[13px] font-bold uppercase tracking-[.14em] text-site-gold">Get in touch</p>
            <h2 className={cn(H, "mt-1.5 text-[32px]")}>Ask us anything</h2>
            <p className="mt-2 text-site-soft">Leave your details and we will contact you – or reach us directly:</p>
            <div className="mt-6 space-y-3">
              {s?.whatsapp && <a href={wa!} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 text-white hover:text-site-gold"><Phone className="h-5 w-5 text-site-gold" /> WhatsApp {s.whatsapp}</a>}
              {s?.phone && <a href={telLink(s.phone)!} className="flex items-center gap-3 text-white hover:text-site-gold"><Phone className="h-5 w-5 text-site-gold" /> Tel {s.phone}</a>}
              {s?.email && <a href={`mailto:${s.email}`} className="flex items-center gap-3 break-all text-white hover:text-site-gold"><Mail className="h-5 w-5 shrink-0 text-site-gold" /> {s.email}</a>}
              {s?.address && <div className="flex items-start gap-3 whitespace-pre-line"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-site-gold" /> {s.address}</div>}
              {s?.office_hours && <div className="flex items-start gap-3 whitespace-pre-line"><Clock className="mt-0.5 h-5 w-5 shrink-0 text-site-gold" /> {s.office_hours}</div>}
            </div>
          </div>
          <div className="rounded-[14px] bg-white p-6 text-[#1F2A24] shadow-xl"><EnquiryForm courses={liveCourses} /></div>
        </div>
      </section>
    </SiteShell>
  );
}

// ---------------------------------------------------------------------
// Top of the home page – one of three layouts (Website → Home page → Website layout)
// ---------------------------------------------------------------------
/** The main picture first, then the slideshow photos (no repeats). */
function heroSlides(s: WebsiteSettings | null | undefined) {
  const paths = [s?.hero_image_path, ...(s?.hero_slides ?? [])].filter((p): p is string => !!p);
  return [...new Set(paths)].map((p) => imageUrl(p)).filter((u): u is string => !!u);
}

/** Photos that fade from one to the next. One photo = a still picture. */
function Slideshow({ slides, seconds, alt, className, dots }: {
  slides: string[]; seconds?: number | null; alt: string; className?: string; dots?: boolean;
}) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = slides.length;
  useEffect(() => {
    if (n < 2 || paused || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % n), Math.min(15, Math.max(3, seconds ?? 5)) * 1000);
    return () => window.clearInterval(t);
  }, [n, paused, seconds]);
  if (!n) return null;
  const at = i % n;
  return (
    <div className={className} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      {slides.map((src, k) => (
        <img key={src} src={src} alt={k === at ? alt : ""} aria-hidden={k !== at} loading={k === 0 ? "eager" : "lazy"}
          className={cn("absolute inset-0 h-full w-full object-cover object-[50%_25%] transition-opacity duration-1000 ease-in-out", k === at ? "opacity-100" : "opacity-0")} />
      ))}
      {dots && n > 1 && (
        <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
          {slides.map((src, k) => (
            <button key={src} type="button" onClick={() => setI(k)} aria-label={`Show photo ${k + 1} of ${n}`}
              className={cn("h-2.5 rounded-full shadow ring-1 ring-black/10 transition-all", k === at ? "w-6 bg-white" : "w-2.5 bg-white/60 hover:bg-white/90")} />
          ))}
        </div>
      )}
    </div>
  );
}

function Hero({ layout, s, titleLines, applyOpen, prospectus }: {
  layout: WebsiteLayout; s: WebsiteSettings | null | undefined; titleLines: string[]; applyOpen: boolean; prospectus: string | null;
}) {
  const slides = heroSlides(s);
  const dark = layout !== "light";
  const badge = applyOpen && s?.applications_note && (
    <span className={cn(H, "rounded px-3.5 py-[7px] text-[13px] uppercase tracking-[.14em]", dark ? "bg-site-gold text-site-dark" : "bg-site-green text-white", layout === "photo" ? "self-center" : "self-start")}>{s.applications_note}</span>
  );
  const title = (
    <h1 className={cn(H, "leading-[1.04] tracking-[-.02em]", layout === "photo" ? "text-[42px] sm:text-[64px]" : "text-[40px] sm:text-[54px]", !dark && "text-site-green")}>
      {titleLines.map((l, i) => (
        <span key={i} className={cn("block", i === titleLines.length - 1 && titleLines.length > 1 && (dark ? "text-site-gold" : "text-site-orange"))}>{l}</span>
      ))}
    </h1>
  );
  const subtitle = s?.hero_subtitle && (
    <p className={cn("max-w-[560px] text-lg leading-relaxed", layout === "photo" ? "mx-auto text-white/90" : dark ? "text-site-soft" : "text-site-text")}>{s.hero_subtitle}</p>
  );
  const buttons = (
    <div className={cn("mt-1.5 flex flex-wrap gap-3", layout === "photo" && "justify-center")}>
      {applyOpen && <Link to={APPLICATION_FORM_PATH} className={BTN_ORANGE}>Apply online</Link>}
      <Link to="/home#programmes" className={cn("inline-flex items-center rounded-lg px-6 py-3.5 font-bold", dark ? "bg-white text-site-green hover:bg-site-mint" : "bg-site-green text-white hover:bg-site-mid")}>View programmes</Link>
      {prospectus && (
        <a href={prospectus} target="_blank" rel="noopener noreferrer"
          className={cn("inline-flex items-center rounded-lg border-2 px-6 py-3 font-bold", dark ? "border-site-gold text-site-gold hover:bg-white/5" : "border-site-green text-site-green hover:bg-white")}>Download prospectus</a>
      )}
    </div>
  );

  if (layout === "photo") {
    return (
      <section id="top" className="relative overflow-hidden bg-site-dark text-white">
        <Slideshow slides={slides} seconds={s?.hero_slide_seconds} alt="" className="absolute inset-0" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-site-dark/80 via-site-dark/65 to-site-dark/90" />
        <div className="relative mx-auto flex min-h-[520px] max-w-[900px] flex-col items-center justify-center gap-5 px-6 py-20 text-center sm:min-h-[600px]">
          {badge}{title}{subtitle}{buttons}
        </div>
      </section>
    );
  }

  return (
    <section id="top" className={dark ? "bg-site-green text-white" : "bg-gradient-to-br from-site-mint via-white to-site-cream"}>
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-12 px-6 py-12 sm:py-16">
        <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-5">{badge}{title}{subtitle}{buttons}</div>
        {slides.length > 0 && (
          <div className="relative min-w-0 flex-[1_1_420px]">
            {!dark && <div aria-hidden className="absolute -right-3 -top-3 h-full w-full rounded-[28px] bg-site-gold/40" />}
            <Slideshow slides={slides} seconds={s?.hero_slide_seconds} alt={`${s?.site_name ?? ""} learners`} dots
              className={cn("relative w-full overflow-hidden", dark ? "h-[260px] rounded-[14px] sm:h-[380px]" : "h-[280px] rounded-[28px] shadow-xl sm:h-[420px]")} />
          </div>
        )}
      </div>
    </section>
  );
}

function CourseCard({ c, s }: { c: WebsiteCourse; s: WebsiteSettings | null | undefined }) {
  const meta = [c.nqf_level && `NQF ${c.nqf_level}`, c.credits && `${c.credits} credits`, c.duration].filter(Boolean).join(" · ");
  const fees = s?.show_fees !== false && (c.monthly_fee_text || c.registration_fee_text || c.fee_text);
  return (
    <article className="flex flex-col overflow-hidden rounded-[14px] border border-site-line bg-white">
      <Link to={`/courses/${c.id}`} tabIndex={-1}><Picture path={c.image_path} alt={c.title} className="h-[190px] w-full" /></Link>
      <div className="flex flex-1 flex-col gap-2.5 p-5">
        {c.course_type && <p className="text-xs font-bold uppercase tracking-[.1em] text-site-rust">{c.course_type}</p>}
        <h3 className={cn(H, "text-xl font-bold text-site-green")}><Link to={`/courses/${c.id}`} className="text-site-green no-underline hover:underline">{c.title}</Link></h3>
        {meta && <p className="text-sm font-semibold text-site-text">{meta}</p>}
        {c.entry_text && <p className="text-sm text-site-text">Entry: {c.entry_text}</p>}
        {!c.entry_text && c.summary && <p className="text-sm text-site-text">{c.summary}</p>}
        {fees && (
          <p className="mt-auto pt-2 text-[15px]">
            {c.monthly_fee_text ? <><strong className="text-site-green">{c.monthly_fee_text}</strong> / month</> : c.fee_text ? <strong className="text-site-green">{c.fee_text}</strong> : null}
            {c.registration_fee_text && <>{c.monthly_fee_text || c.fee_text ? " · " : ""}{c.registration_fee_text} registration</>}
          </p>
        )}
        <div className={cn("flex gap-2.5", fees ? "mt-1.5" : "mt-auto pt-2")}>
          <Link to={`/courses/${c.id}`} className={cn(BTN_GREEN_OUTLINE, "flex-1")}>View details</Link>
          {s?.applications_open !== false && <Link to={applyLink(c)} className={cn(BTN_GREEN, "flex-1")}>Apply</Link>}
        </div>
      </div>
    </article>
  );
}

function PostCard({ p }: { p: WebsitePost }) {
  const url = safeUrl(p.button_url);
  return (
    <article className="flex flex-col overflow-hidden rounded-[14px] border border-site-line bg-white">
      {p.image_path && <Link to={`/news/${p.id}`} tabIndex={-1}><Picture path={p.image_path} alt={p.title} className="h-48 w-full" /></Link>}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.1em] text-site-rust">
          {p.kind === "news" ? <Newspaper className="h-4 w-4" /> : p.kind === "event" ? <CalendarDays className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
          {p.kind === "event" && p.event_date ? formatDate(p.event_date) : POST_KINDS[p.kind]}
        </div>
        <h3 className={cn(H, "mt-2 text-lg font-bold text-site-green")}><Link to={`/news/${p.id}`} className="text-site-green no-underline hover:underline">{p.title}</Link></h3>
        {p.summary && <p className="mt-2 text-sm text-site-text">{p.summary}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-3 pt-4 text-sm font-bold">
          {p.body && <Link to={`/news/${p.id}`} className="text-site-mid hover:underline">Read more</Link>}
          {url && p.button_label && <ButtonLink href={url}>{p.button_label}</ButtonLink>}
        </div>
      </div>
    </article>
  );
}

function ButtonLink({ href, children }: { href: string; children: ReactNode }) {
  const cls = "inline-flex items-center gap-1 rounded-lg bg-site-orange px-3.5 py-2 text-white no-underline hover:brightness-95";
  return href.startsWith("/")
    ? <Link to={href} className={cls}>{children} <ArrowRight className="h-4 w-4" /></Link>
    : <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{children} <ArrowRight className="h-4 w-4" /></a>;
}

// ---------------------------------------------------------------------
// Enquiry form
// ---------------------------------------------------------------------
const FIELD = "h-12 w-full rounded-lg border border-[#A9BDB0] bg-white px-3 text-[15px] focus:outline focus:outline-[3px] focus:outline-offset-1 focus:outline-site-gold";

function EnquiryForm({ courses, course }: { courses: WebsiteCourse[]; course?: string }) {
  const [v, setV] = useState({ name: "", phone: "", email: "", course: course ?? "", message: "", website: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (v.website) return setDone(true); // filled by spam robots only
    if (!v.phone.trim() && !v.email.trim()) return setError("Please enter a phone number or email address so we can contact you.");
    setBusy(true);
    const { error } = await supabase.rpc("submit_website_enquiry", { p_name: v.name, p_phone: v.phone, p_email: v.email, p_course: v.course, p_message: v.message });
    setBusy(false);
    if (error) return setError(websiteError(error));
    setDone(true);
  }

  if (done) return (
    <div role="status" className="py-8 text-center">
      <CheckCircle2 className="mx-auto h-12 w-12 text-site-mid" />
      <h3 className={cn(H, "mt-3 text-xl text-site-green")}>Thank you!</h3>
      <p className="mt-1 text-site-text">We received your enquiry and will contact you soon.</p>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-3">
      <h3 className={cn(H, "text-lg text-site-green")}>Send us an enquiry</h3>
      <label className="block text-sm font-semibold">Name and surname *<input required className={cn(FIELD, "mt-1.5")} value={v.name} autoCapitalize="words" onChange={(e) => setV({ ...v, name: nameCase(e.target.value) })} maxLength={120} autoComplete="name" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">Phone / WhatsApp<input type="tel" className={cn(FIELD, "mt-1.5")} value={v.phone} onChange={set("phone")} maxLength={30} autoComplete="tel" /></label>
        <label className="block text-sm font-semibold">Email<input type="email" className={cn(FIELD, "mt-1.5")} value={v.email} onChange={set("email")} maxLength={160} autoComplete="email" /></label>
      </div>
      <label className="block text-sm font-semibold">Programme
        <select className={cn(FIELD, "mt-1.5")} value={v.course} onChange={set("course")}>
          <option value="">Which programme are you interested in?</option>
          {courses.map((c) => <option key={c.id} value={c.title}>{c.title}</option>)}
          <option value="Not sure yet">Not sure yet</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">Your question (optional)<textarea rows={3} className={cn(FIELD, "mt-1.5 h-auto py-2")} value={v.message} onChange={set("message")} maxLength={2000} /></label>
      <input type="text" name="website" value={v.website} onChange={set("website")} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      {error && <Alert>{error}</Alert>}
      <button type="submit" disabled={busy} className={cn(BTN_ORANGE, "w-full disabled:opacity-60")}><Send className="h-4 w-4" /> {busy ? "Sending…" : "Send enquiry"}</button>
      <p className="text-xs text-site-text">We only use your details to answer your enquiry (POPIA).</p>
    </form>
  );
}

// ---------------------------------------------------------------------
// Programme page
// ---------------------------------------------------------------------
const GROUP_COLOURS = ["bg-site-mid", "bg-[#8A6A00]", "bg-site-rust", "bg-site-green"];

export function CoursePage() {
  const { id } = useParams();
  const { s, blocked, preview, settings } = useSiteGate();
  const courses = useWebsiteCourses();
  const c = (courses.data ?? []).find((x) => x.id === id && (x.published || preview));
  usePageTitle(s?.site_name, c?.title);
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  if (blocked) return <Navigate to="/login" replace />;
  if (courses.isLoading || settings.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (s?.layout === "modern") return <ModernSite page="programme" />;
  if (!c) return <NotFound s={s} preview={preview} what="programme" />;

  const chips = [c.nqf_level && `NQF Level ${c.nqf_level}`, c.credits && `${c.credits} Credits`, c.duration].filter(Boolean) as string[];
  const details = ([["SAQA ID", c.saqa_id], ["Curriculum code", c.curriculum_code], ["QCTO accreditation", c.accreditation_no], ["Delivery", c.delivery], ["Starts", c.start_text]] as [string, string | null][]).filter(([, v]) => v);
  const learn = parseLines(c.learn_points);
  const requirements = parseLines(c.requirements);
  const groups = parseModules(c.modules);
  const totalCredits = groups.reduce((a, g) => a + g.credits, 0);
  const showFees = s?.show_fees !== false && (c.registration_fee_text || c.monthly_fee_text || c.fee_text);
  const wa = whatsappLink(s?.whatsapp, `Hello, I have a question about ${c.title}.`);
  const guide = imageUrl(s?.guide_path);
  const applyOpen = s?.applications_open !== false;

  return (
    <SiteShell s={s} preview={preview}>
      <nav aria-label="Breadcrumb" className="mx-auto max-w-[1200px] px-6 py-4 text-sm text-site-text">
        <Link to="/home" className="text-site-mid">Home</Link> › <Link to="/home#programmes" className="text-site-mid">Programmes</Link> › {c.title}
      </nav>

      <section className="mx-auto max-w-[1200px] px-6">
        <div className="flex flex-wrap overflow-hidden rounded-[18px] bg-site-green text-white">
          <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-4 p-7 sm:p-11">
            {c.course_type && <p className="text-[13px] font-bold uppercase tracking-[.14em] text-site-gold">{c.course_type}{c.accreditation_no ? " · QCTO accredited" : ""}</p>}
            <h1 className={cn(H, "text-[34px] leading-[1.08] sm:text-[44px]")}>{c.title}</h1>
            {c.summary && <p className="text-[17px] leading-relaxed text-site-soft">{c.summary}</p>}
            {chips.length > 0 && (
              <div className="flex flex-wrap gap-2.5">{chips.map((x) => <span key={x} className="rounded-full bg-white/[.12] px-3.5 py-2 text-sm font-semibold">{x}</span>)}</div>
            )}
            <div className="mt-2 flex flex-wrap gap-3">
              {applyOpen && <Link to={applyLink(c)} className={BTN_ORANGE}>Apply for this programme</Link>}
              {guide && <a href={guide} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-lg border-2 border-site-gold px-[22px] py-3 font-bold text-site-gold hover:bg-white/5">Download Qualification Guide (PDF)</a>}
            </div>
          </div>
          <Picture path={c.image_path} alt={c.title} className="h-[280px] min-w-0 flex-[1_1_380px] sm:h-[420px]" />
        </div>
      </section>

      <section className="mx-auto flex max-w-[1200px] flex-wrap items-start gap-7 px-6 pt-12">
        <div className="min-w-0 flex-[999_1_560px]">
          {(details.length > 0 || c.entry_text) && (
            <>
              <h2 className={cn(H, "text-[26px] text-site-green")}>Qualification details</h2>
              <dl className="mt-[18px] grid overflow-hidden rounded-xl border border-site-line [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
                {details.map(([k, v]) => (
                  <div key={k} className="border-b border-site-line px-[18px] py-3.5">
                    <dt className="text-xs font-semibold uppercase tracking-[.08em] text-site-text">{k}</dt>
                    <dd className="mt-1 font-semibold">{v}</dd>
                  </div>
                ))}
                {c.entry_text && (
                  <div className="col-span-full bg-site-cream px-[18px] py-3.5">
                    <dt className="text-xs font-semibold uppercase tracking-[.08em] text-[#6B4A00]">Entry requirement</dt>
                    <dd className="mt-1 font-semibold">{c.entry_text}</dd>
                  </div>
                )}
              </dl>
            </>
          )}
          {c.notice && <p className="mt-5 rounded-lg bg-site-cream px-4 py-3 text-sm text-[#6B4A00]">{c.notice}</p>}
          {c.description && <div className="mt-8 whitespace-pre-line text-base leading-relaxed text-[#2F3B34]">{c.description}</div>}
          {learn.length > 0 && (
            <>
              <h2 className={cn(H, "mt-10 text-[26px] text-site-green")}>What you will learn</h2>
              <ul className="mt-4 list-disc pl-5 text-base leading-[1.8] text-[#2F3B34]">{learn.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </>
          )}
          {requirements.length > 0 && requirements.join("") !== (c.entry_text ?? "") && (
            <>
              <h2 className={cn(H, "mt-10 text-[26px] text-site-green")}>What you need to apply</h2>
              <ul className="mt-4 space-y-2">{requirements.map((l, i) => <li key={i} className="flex gap-2 text-[#2F3B34]"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-site-mid" /> {l}</li>)}</ul>
            </>
          )}
        </div>

        <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 rounded-[14px] border-2 border-site-mid p-6">
          <h2 className={cn(H, "text-xl text-site-green")}>{showFees ? "Fees" : "Interested?"}</h2>
          {showFees && (
            <>
              {c.registration_fee_text && <div className="flex justify-between text-[15px]"><span>Registration fee</span><strong>{c.registration_fee_text}</strong></div>}
              {c.monthly_fee_text && <div className="flex justify-between text-[15px]"><span>Monthly fee{c.duration ? ` (${c.duration})` : ""}</span><strong className="text-site-rust">{c.monthly_fee_text}</strong></div>}
              {c.fee_text && <div className="flex justify-between border-t border-site-line pt-3 text-[17px]"><span className="font-semibold">Full programme cost</span><strong className="text-site-green">{c.fee_text}</strong></div>}
              {s?.payment_terms && <p className="rounded-lg bg-site-mint p-3 text-[13px] leading-normal text-site-text">{s.payment_terms}</p>}
            </>
          )}
          {applyOpen && <Link to={applyLink(c)} className={cn(BTN_GREEN, "py-3.5 text-base")}>Apply now</Link>}
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(BTN_GREEN_OUTLINE, "py-3 text-base")}>Ask a question on WhatsApp</a>}
        </aside>
      </section>

      {groups.length > 0 && (
        <section id="modules" className="mx-auto max-w-[1200px] px-6 pt-12">
          <h2 className={cn(H, "text-[26px] text-site-green")}>Qualification structure</h2>
          <p className="mt-2 text-base text-site-text">
            {groups.map((g) => `${g.mods.length} ${g.name.toLowerCase().replace(/ modules?$/, "")}`).join(" + ")} = {groups.reduce((a, g) => a + g.mods.length, 0)} modules{totalCredits ? `, ${totalCredits} credits` : ""}.
          </p>
          <div className="mt-5 grid gap-[18px] [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
            {groups.map((g, i) => (
              <div key={g.name} className="overflow-hidden rounded-xl border border-site-line">
                <h3 className={cn("m-0 px-4 py-3.5 text-[15px] font-bold text-white", GROUP_COLOURS[i % GROUP_COLOURS.length])}>{g.name}{g.credits ? ` · ${g.credits} credits` : ""}</h3>
                <ul className="m-0 list-none p-0">
                  {g.mods.map((m, j) => (
                    <li key={j} className="flex justify-between gap-3 border-t border-[#E6EEE8] px-4 py-[11px] text-sm"><span>{m.title}</span>{m.credits && <strong className="whitespace-nowrap">{m.credits}</strong>}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-5 rounded-lg bg-site-mint px-4 py-3.5 text-[13px] leading-normal text-site-text">Qualification details reflect what is currently registered with SAQA and the QCTO, and may be updated when SAQA and the QCTO revise qualification structures.</p>
        </section>
      )}

      <section className="mx-auto max-w-[1200px] px-6 py-12">
        <div className="max-w-xl rounded-[14px] border border-site-line p-6"><EnquiryForm courses={(courses.data ?? []).filter((x) => x.published)} course={c.title} /></div>
      </section>
    </SiteShell>
  );
}

// ---------------------------------------------------------------------
// News / advert page
// ---------------------------------------------------------------------
export function PostPage() {
  const { id } = useParams();
  const { s, blocked, preview, settings } = useSiteGate();
  const posts = useWebsitePosts();
  const p = (posts.data ?? []).find((x) => x.id === id && (postIsLive(x) || preview));
  usePageTitle(s?.site_name, p?.title);
  if (blocked) return <Navigate to="/login" replace />;
  if (posts.isLoading || settings.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (!p) return <NotFound s={s} preview={preview} what="page" />;
  const url = safeUrl(p.button_url);
  return (
    <SiteShell s={s} preview={preview}>
      <article className="mx-auto max-w-3xl px-6 py-10">
        <Link to="/home" className="inline-flex items-center gap-1 text-sm font-semibold text-site-mid hover:underline"><ArrowLeft className="h-4 w-4" /> Back</Link>
        <div className="mt-4 text-xs font-bold uppercase tracking-[.1em] text-site-rust">{POST_KINDS[p.kind]} · {formatDate(p.event_date ?? p.created_at)}</div>
        <h1 className={cn(H, "mt-2 text-3xl text-site-green")}>{p.title}</h1>
        {p.summary && <p className="mt-3 text-lg text-site-text">{p.summary}</p>}
        {p.image_path && <img src={imageUrl(p.image_path)!} alt={p.title} className="mt-6 w-full rounded-[14px]" />}
        {p.body && <div className="mt-6 whitespace-pre-line leading-relaxed text-[#2F3B34]">{p.body}</div>}
        {url && p.button_label && <div className="mt-8"><ButtonLink href={url}>{p.button_label}</ButtonLink></div>}
      </article>
    </SiteShell>
  );
}

function NotFound({ s, preview, what }: { s: WebsiteSettings | null | undefined; preview: boolean; what: string }) {
  return (
    <SiteShell s={s} preview={preview}>
      <div className="mx-auto max-w-xl px-6 py-24 text-center">
        <h1 className={cn(H, "text-2xl text-site-green")}>This {what} is no longer available</h1>
        <Link to="/home" className="mt-4 inline-block font-semibold text-site-mid hover:underline">Go to the home page</Link>
      </div>
    </SiteShell>
  );
}
