import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Clock, GraduationCap, Mail, MapPin, Menu,
  MessageCircle, Megaphone, Newspaper, Phone, Send, Wallet, X,
} from "lucide-react";
import { Alert, Button, Input, Select, Spinner, Textarea } from "@/components/ui";
import { Logo, LogoMark } from "@/components/layout/Logo";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { WebsiteCourse, WebsitePost, WebsiteSettings } from "@/lib/types";
import { APPLICATION_FORM_PATH, cn, formatDate } from "@/lib/utils";
import {
  imageUrl, POST_KINDS, postIsLive, safeUrl, telLink, useWebsiteCourses, useWebsitePosts, useWebsiteSettings, websiteError, whatsappLink,
} from "./websiteShared";

const NAME = "Christ Nursing Solution Academy";
const applyLink = (c?: WebsiteCourse | null) => (c?.qualification_id ? `${APPLICATION_FORM_PATH}?course=${c.qualification_id}` : APPLICATION_FORM_PATH);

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

function usePageTitle(title?: string) {
  useEffect(() => {
    const old = document.title;
    document.title = title ? `${title} | ${NAME}` : `${NAME} | Nursing training`;
    return () => { document.title = old; };
  }, [title]);
}

// ---------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------
function SiteShell({ s, preview, children }: { s: WebsiteSettings | null | undefined; preview: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const links: [string, string][] = [["Courses", "/home#courses"], ["News", "/home#news"], ["About", "/home#about"], ["Contact", "/home#contact"]];
  const wa = whatsappLink(s?.whatsapp, "Hello, I would like to know more about your courses.");
  return (
    <div className="min-h-screen bg-white text-slate-800">
      {preview && (
        <div className="bg-gold-400 px-4 py-2 text-center text-sm font-medium text-brand-950">
          Preview – visitors can’t see the website yet. Switch it on in <Link to="/website" className="underline">Website → Home page</Link>.
        </div>
      )}
      <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Link to="/home" aria-label="Home"><Logo light={false} /></Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            {links.map(([l, to]) => <Link key={l} to={to} className="hover:text-brand-800">{l}</Link>)}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link to="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-brand-800 hover:bg-brand-50">Login</Link>
            {s?.applications_open !== false && <Link to={APPLICATION_FORM_PATH} className="rounded-lg bg-gold-400 px-4 py-2 text-sm font-semibold text-brand-950 hover:bg-gold-300">Apply now</Link>}
          </div>
          <button className="rounded-lg p-2 text-brand-800 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}</button>
        </div>
        {open && (
          <nav className="space-y-1 border-t border-slate-100 px-5 py-3 md:hidden">
            {links.map(([l, to]) => <Link key={l} to={to} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-brand-50">{l}</Link>)}
            <Link to="/login" className="block rounded-lg px-3 py-2 font-medium text-brand-800 hover:bg-brand-50">Staff & learner login</Link>
            {s?.applications_open !== false && <Link to={APPLICATION_FORM_PATH} className="block rounded-lg bg-gold-400 px-3 py-2 text-center font-semibold text-brand-950">Apply now</Link>}
          </nav>
        )}
      </header>
      <main>{children}</main>
      <Footer s={s} />
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp"
          className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-[#25D366] px-4 py-3 font-semibold text-white shadow-lg hover:brightness-95">
          <MessageCircle className="h-5 w-5" /> <span className="hidden sm:inline">WhatsApp us</span>
        </a>
      )}
    </div>
  );
}

function Footer({ s }: { s: WebsiteSettings | null | undefined }) {
  const socials = [[s?.facebook_url, "Facebook"], [s?.instagram_url, "Instagram"], [s?.tiktok_url, "TikTok"]] as const;
  return (
    <footer className="bg-brand-950 text-brand-100">
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 md:grid-cols-3">
        <div className="space-y-3">
          <Logo />
          <p className="text-sm text-brand-200">Practical, caring nursing training for South Africa’s future healthcare workers.</p>
          <div className="flex gap-3">
            {socials.map(([url, label]) => safeUrl(url) && (
              <a key={label} href={safeUrl(url)!} target="_blank" rel="noopener noreferrer" className="rounded-full bg-brand-800 px-3 py-1 text-xs font-semibold hover:bg-brand-700">{label}</a>
            ))}
          </div>
        </div>
        <div className="space-y-2 text-sm">
          <div className="font-semibold text-gold-400">Contact</div>
          {s?.phone && <a href={telLink(s.phone)!} className="flex items-center gap-2 hover:text-white"><Phone className="h-4 w-4" /> {s.phone}</a>}
          {s?.email && <a href={`mailto:${s.email}`} className="flex items-center gap-2 hover:text-white"><Mail className="h-4 w-4" /> {s.email}</a>}
          {s?.address && <div className="flex items-start gap-2 whitespace-pre-line"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {s.address}</div>}
          {s?.office_hours && <div className="flex items-start gap-2 whitespace-pre-line"><Clock className="mt-0.5 h-4 w-4 shrink-0" /> {s.office_hours}</div>}
        </div>
        <div className="space-y-2 text-sm">
          <div className="font-semibold text-gold-400">Quick links</div>
          <Link to={APPLICATION_FORM_PATH} className="block hover:text-white">Apply online</Link>
          <Link to="/applicationstatus" className="block hover:text-white">Track my application</Link>
          <Link to="/login" className="block hover:text-white">Staff & learner login</Link>
          <Link to="/home#courses" className="block hover:text-white">Our courses</Link>
        </div>
      </div>
      <div className="border-t border-brand-900 py-4 text-center text-xs text-brand-300">© {new Date().getFullYear()} {NAME}</div>
    </footer>
  );
}

function Picture({ path, alt, className }: { path: string | null; alt: string; className?: string }) {
  const url = imageUrl(path);
  if (!url) return (
    <div className={cn("flex items-center justify-center bg-gradient-to-br from-brand-800 to-brand-600", className)}>
      <LogoMark className="h-16 w-16 opacity-90" />
    </div>
  );
  return <img src={url} alt={alt} loading="lazy" className={cn("object-cover", className)} />;
}

function SectionTitle({ kicker, title, text }: { kicker: string; title: string; text?: string }) {
  return (
    <div className="mb-8 max-w-2xl">
      <div className="text-sm font-semibold uppercase tracking-widest text-gold-600">{kicker}</div>
      <h2 className="mt-1 text-3xl font-bold text-brand-900">{title}</h2>
      {text && <p className="mt-2 text-slate-600">{text}</p>}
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
  const location = useLocation();
  usePageTitle();

  const ready = !settings.isLoading && !courses.isLoading && !posts.isLoading;
  useEffect(() => {
    if (!ready || !location.hash) return;
    const t = setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "smooth" }), 50);
    return () => clearTimeout(t);
  }, [ready, location.hash]);

  if (blocked) return <Navigate to="/login" replace />;
  if (!ready) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (settings.error) return <div className="mx-auto max-w-xl p-10"><Alert>{websiteError(settings.error)}</Alert></div>;

  const liveCourses = (courses.data ?? []).filter((c) => c.published);
  const live = (posts.data ?? []).filter((p) => postIsLive(p));
  const adverts = live.filter((p) => p.kind === "advert");
  const news = live.filter((p) => p.kind !== "advert");
  const reasons = (s?.why_us ?? "").split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
  const hero = imageUrl(s?.hero_image_path);
  const wa = whatsappLink(s?.whatsapp, "Hello, I would like to know more about your courses.");

  return (
    <SiteShell s={s} preview={preview}>
      {/* Hero */}
      <section className="relative overflow-hidden bg-brand-900 text-white">
        {hero && <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" />}
        <div className="absolute inset-0 bg-gradient-to-r from-brand-950/90 via-brand-900/70 to-transparent" />
        <div className="relative mx-auto max-w-6xl px-5 py-20 sm:py-28">
          {s?.applications_open !== false && (
            <span className="inline-flex items-center gap-2 rounded-full bg-gold-400 px-3 py-1 text-xs font-bold uppercase tracking-wider text-brand-950">
              <GraduationCap className="h-4 w-4" /> {s?.applications_note || "Applications are open"}
            </span>
          )}
          <h1 className="mt-5 max-w-3xl text-4xl font-extrabold leading-tight sm:text-5xl">{s?.hero_title || "Start your nursing career with us"}</h1>
          {s?.hero_subtitle && <p className="mt-4 max-w-2xl text-lg text-brand-100">{s.hero_subtitle}</p>}
          <div className="mt-8 flex flex-wrap gap-3">
            {s?.applications_open !== false && <Link to={APPLICATION_FORM_PATH} className="inline-flex items-center gap-2 rounded-xl bg-gold-400 px-6 py-3 font-semibold text-brand-950 hover:bg-gold-300">Apply now <ArrowRight className="h-4 w-4" /></Link>}
            <Link to="/home#courses" className="inline-flex items-center gap-2 rounded-xl border border-white/40 px-6 py-3 font-semibold text-white hover:bg-white/10">View courses</Link>
            {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl px-4 py-3 font-semibold text-gold-300 hover:text-gold-200"><MessageCircle className="h-5 w-5" /> WhatsApp us</a>}
          </div>
        </div>
      </section>

      {/* Adverts */}
      {adverts.length > 0 && (
        <section className="bg-gold-100/60">
          <div className="mx-auto max-w-6xl px-5 py-12">
            <SectionTitle kicker="Don’t miss out" title="Specials & announcements" />
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">{adverts.map((p) => <PostCard key={p.id} p={p} />)}</div>
          </div>
        </section>
      )}

      {/* Courses */}
      <section id="courses" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <SectionTitle kicker="Study with us" title="Our courses" text="Choose a course to see what it involves, the requirements and how to apply." />
          {!liveCourses.length ? <p className="text-slate-500">Course information is coming soon – please contact us.</p> : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {liveCourses.map((c) => (
                <article key={c.id} className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
                  <Link to={`/courses/${c.id}`}><Picture path={c.image_path} alt={c.title} className="h-44 w-full" /></Link>
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="text-lg font-bold text-brand-900"><Link to={`/courses/${c.id}`} className="hover:underline">{c.title}</Link></h3>
                    {c.summary && <p className="mt-2 text-sm text-slate-600">{c.summary}</p>}
                    <dl className="mt-3 space-y-1 text-sm text-slate-600">
                      {c.duration && <div className="flex items-center gap-2"><Clock className="h-4 w-4 text-brand-600" /> {c.duration}</div>}
                      {c.start_text && <div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-brand-600" /> {c.start_text}</div>}
                      {s?.show_fees && c.fee_text && <div className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand-600" /> {c.fee_text}</div>}
                    </dl>
                    <div className="mt-auto flex gap-2 pt-5">
                      <Link to={`/courses/${c.id}`} className="flex-1 rounded-lg border border-brand-200 px-3 py-2 text-center text-sm font-semibold text-brand-800 hover:bg-brand-50">More info</Link>
                      {s?.applications_open !== false && <Link to={applyLink(c)} className="flex-1 rounded-lg bg-brand-800 px-3 py-2 text-center text-sm font-semibold text-white hover:bg-brand-700">Apply</Link>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* About + why us */}
      {(s?.about_text || reasons.length > 0) && (
        <section id="about" className="scroll-mt-20 bg-brand-50">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2">
            <div>
              <SectionTitle kicker="Who we are" title={s?.about_title || "About us"} />
              {s?.about_text && <p className="whitespace-pre-line leading-relaxed text-slate-700">{s.about_text}</p>}
            </div>
            {reasons.length > 0 && (
              <div className="rounded-2xl bg-white p-6 shadow-sm">
                <h3 className="mb-4 text-lg font-bold text-brand-900">Why choose us</h3>
                <ul className="space-y-3">
                  {reasons.map((r, i) => <li key={i} className="flex gap-3 text-slate-700"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" /> {r}</li>)}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}

      {/* News & events */}
      {news.length > 0 && (
        <section id="news" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <SectionTitle kicker="What’s happening" title="News & events" />
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">{news.map((p) => <PostCard key={p.id} p={p} />)}</div>
          </div>
        </section>
      )}

      {/* Contact */}
      <section id="contact" className="scroll-mt-20 bg-brand-900 text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2">
          <div>
            <div className="text-sm font-semibold uppercase tracking-widest text-gold-400">Get in touch</div>
            <h2 className="mt-1 text-3xl font-bold">Ask us anything</h2>
            <p className="mt-2 text-brand-100">Leave your details and we will contact you – or reach us directly:</p>
            <div className="mt-6 space-y-3">
              {s?.phone && <a href={telLink(s.phone)!} className="flex items-center gap-3 hover:text-gold-300"><Phone className="h-5 w-5 text-gold-400" /> {s.phone}</a>}
              {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 hover:text-gold-300"><MessageCircle className="h-5 w-5 text-gold-400" /> WhatsApp {s?.whatsapp}</a>}
              {s?.email && <a href={`mailto:${s.email}`} className="flex items-center gap-3 hover:text-gold-300"><Mail className="h-5 w-5 text-gold-400" /> {s.email}</a>}
              {s?.address && <div className="flex items-start gap-3 whitespace-pre-line"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-gold-400" /> {s.address}</div>}
              {s?.office_hours && <div className="flex items-start gap-3 whitespace-pre-line"><Clock className="mt-0.5 h-5 w-5 shrink-0 text-gold-400" /> {s.office_hours}</div>}
              {safeUrl(s?.map_url) && <a href={safeUrl(s?.map_url)!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold hover:bg-white/10"><MapPin className="h-4 w-4" /> Open in Google Maps</a>}
            </div>
          </div>
          <div className="rounded-2xl bg-white p-6 text-slate-800 shadow-xl">
            <EnquiryForm courses={liveCourses} />
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

function PostCard({ p }: { p: WebsitePost }) {
  const url = safeUrl(p.button_url);
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {p.image_path && <Link to={`/news/${p.id}`}><Picture path={p.image_path} alt={p.title} className="h-48 w-full" /></Link>}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gold-700">
          {p.kind === "news" ? <Newspaper className="h-4 w-4" /> : p.kind === "event" ? <CalendarDays className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
          {p.kind === "event" && p.event_date ? formatDate(p.event_date) : POST_KINDS[p.kind]}
        </div>
        <h3 className="mt-2 text-lg font-bold text-brand-900"><Link to={`/news/${p.id}`} className="hover:underline">{p.title}</Link></h3>
        {p.summary && <p className="mt-2 text-sm text-slate-600">{p.summary}</p>}
        <div className="mt-auto flex flex-wrap gap-3 pt-4 text-sm font-semibold">
          {p.body && <Link to={`/news/${p.id}`} className="text-brand-700 hover:underline">Read more</Link>}
          {url && p.button_label && <ButtonLink href={url}>{p.button_label}</ButtonLink>}
        </div>
      </div>
    </article>
  );
}

function ButtonLink({ href, children }: { href: string; children: ReactNode }) {
  const cls = "inline-flex items-center gap-1 rounded-lg bg-gold-400 px-3 py-1.5 text-brand-950 hover:bg-gold-300";
  return href.startsWith("/")
    ? <Link to={href} className={cls}>{children} <ArrowRight className="h-4 w-4" /></Link>
    : <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{children} <ArrowRight className="h-4 w-4" /></a>;
}

// ---------------------------------------------------------------------
// Enquiry form
// ---------------------------------------------------------------------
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
    <div className="py-8 text-center">
      <CheckCircle2 className="mx-auto h-12 w-12 text-brand-600" />
      <h3 className="mt-3 text-xl font-bold text-brand-900">Thank you!</h3>
      <p className="mt-1 text-slate-600">We received your enquiry and will contact you soon.</p>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-3">
      <h3 className="text-lg font-bold text-brand-900">Send us an enquiry</h3>
      <Input required placeholder="Your name and surname *" value={v.name} onChange={set("name")} maxLength={120} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input type="tel" placeholder="Phone / WhatsApp" value={v.phone} onChange={set("phone")} maxLength={30} />
        <Input type="email" placeholder="Email" value={v.email} onChange={set("email")} maxLength={160} />
      </div>
      <Select value={v.course} onChange={set("course")}>
        <option value="">Which course are you interested in?</option>
        {courses.map((c) => <option key={c.id} value={c.title}>{c.title}</option>)}
        <option value="Not sure yet">Not sure yet</option>
      </Select>
      <Textarea rows={3} placeholder="Your question (optional)" value={v.message} onChange={set("message")} maxLength={2000} />
      <input type="text" name="website" value={v.website} onChange={set("website")} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      {error && <Alert>{error}</Alert>}
      <Button type="submit" variant="gold" loading={busy} className="w-full"><Send className="h-4 w-4" /> Send enquiry</Button>
      <p className="text-xs text-slate-500">We only use your details to answer your enquiry.</p>
    </form>
  );
}

// ---------------------------------------------------------------------
// Course and news pages
// ---------------------------------------------------------------------
export function CoursePage() {
  const { id } = useParams();
  const { s, blocked, preview, settings } = useSiteGate();
  const courses = useWebsiteCourses();
  const c = (courses.data ?? []).find((x) => x.id === id && (x.published || preview));
  usePageTitle(c?.title);
  if (blocked) return <Navigate to="/login" replace />;
  if (courses.isLoading || settings.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (!c) return <NotFound s={s} preview={preview} what="course" />;
  const rows: [string, string | null, ReactNode][] = [
    ["Duration", c.duration, <Clock className="h-5 w-5" />],
    ["Next intake", c.start_text, <CalendarDays className="h-5 w-5" />],
    ["Fees", s?.show_fees ? c.fee_text : null, <Wallet className="h-5 w-5" />],
  ];
  return (
    <SiteShell s={s} preview={preview}>
      <div className="mx-auto max-w-5xl px-5 py-10">
        <Link to="/home#courses" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" /> All courses</Link>
        <div className="mt-4 overflow-hidden rounded-2xl"><Picture path={c.image_path} alt={c.title} className="h-56 w-full sm:h-72" /></div>
        <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_20rem]">
          <div>
            <h1 className="text-3xl font-bold text-brand-900">{c.title}</h1>
            {c.summary && <p className="mt-3 text-lg text-slate-600">{c.summary}</p>}
            {c.description && <div className="mt-6 whitespace-pre-line leading-relaxed text-slate-700">{c.description}</div>}
            {c.requirements && (
              <div className="mt-8 rounded-2xl bg-brand-50 p-5">
                <h2 className="mb-2 font-bold text-brand-900">Entry requirements</h2>
                <ul className="space-y-2">
                  {c.requirements.split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean).map((l, i) => (
                    <li key={i} className="flex gap-2 text-slate-700"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" /> {l}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <aside className="space-y-4 self-start">
            <div className="space-y-3 rounded-2xl border border-slate-200 p-5">
              {rows.filter(([, v]) => v).map(([k, v, icon]) => (
                <div key={k} className="flex gap-3"><span className="text-brand-600">{icon}</span><div><div className="text-xs uppercase tracking-wider text-slate-500">{k}</div><div className="font-medium text-slate-800">{v}</div></div></div>
              ))}
              {s?.applications_open !== false && <Link to={applyLink(c)} className="block rounded-xl bg-gold-400 px-4 py-3 text-center font-semibold text-brand-950 hover:bg-gold-300">Apply for this course</Link>}
            </div>
            <div className="rounded-2xl border border-slate-200 p-5"><EnquiryForm courses={(courses.data ?? []).filter((x) => x.published)} course={c.title} /></div>
          </aside>
        </div>
      </div>
    </SiteShell>
  );
}

export function PostPage() {
  const { id } = useParams();
  const { s, blocked, preview, settings } = useSiteGate();
  const posts = useWebsitePosts();
  const p = (posts.data ?? []).find((x) => x.id === id && (postIsLive(x) || preview));
  usePageTitle(p?.title);
  if (blocked) return <Navigate to="/login" replace />;
  if (posts.isLoading || settings.isLoading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (!p) return <NotFound s={s} preview={preview} what="page" />;
  const url = safeUrl(p.button_url);
  return (
    <SiteShell s={s} preview={preview}>
      <article className="mx-auto max-w-3xl px-5 py-10">
        <Link to="/home#news" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" /> Back</Link>
        <div className="mt-4 text-xs font-semibold uppercase tracking-wider text-gold-700">{POST_KINDS[p.kind]}{p.event_date ? ` · ${formatDate(p.event_date)}` : ` · ${formatDate(p.created_at)}`}</div>
        <h1 className="mt-2 text-3xl font-bold text-brand-900">{p.title}</h1>
        {p.summary && <p className="mt-3 text-lg text-slate-600">{p.summary}</p>}
        {p.image_path && <img src={imageUrl(p.image_path)!} alt={p.title} className="mt-6 w-full rounded-2xl" />}
        {p.body && <div className="mt-6 whitespace-pre-line leading-relaxed text-slate-700">{p.body}</div>}
        {url && p.button_label && <div className="mt-8"><ButtonLink href={url}>{p.button_label}</ButtonLink></div>}
      </article>
    </SiteShell>
  );
}

function NotFound({ s, preview, what }: { s: WebsiteSettings | null | undefined; preview: boolean; what: string }) {
  return (
    <SiteShell s={s} preview={preview}>
      <div className="mx-auto max-w-xl px-5 py-24 text-center">
        <h1 className="text-2xl font-bold text-brand-900">This {what} is no longer available</h1>
        <Link to="/home" className="mt-4 inline-block font-semibold text-brand-700 hover:underline">Go to the home page</Link>
      </div>
    </SiteShell>
  );
}
