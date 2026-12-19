import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink, FileText, ImagePlus, Inbox, Mail, MessageCircle, Pencil, Phone, Pin, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea, type BadgeTone } from "@/components/ui";
import { useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { useStaffNames } from "@/hooks/useStaffNames";
import type { WebsiteLayout, WebsitePhoto, WebsiteCourse, WebsiteCourseCategory, WebsiteEnquiry, WebsiteFaq, WebsiteTestimonial, WebsiteEnquiryStatus, WebsitePost, WebsitePostKind, WebsiteSettings } from "@/lib/types";
import { cn, formatDate, formatRand } from "@/lib/utils";
import {
  COURSE_CATEGORIES, imageUrl, LAYOUTS, POST_KINDS, postIsLive, removeWebsiteImage, telLink, uploadWebsiteImage, uploadWebsitePdf, useWebsiteCourses,
  useWebsiteFaqs, useWebsiteGallery, useWebsitePosts, useWebsiteSettings, useWebsiteTestimonials,
  websiteError, whatsappLink,
} from "./websiteShared";

type Tab = "home" | "courses" | "posts" | "photos" | "faq" | "enquiries";
const TABS: [Tab, string][] = [["home", "Home page & contact"], ["courses", "Programmes"], ["posts", "Adverts & news"], ["photos", "Photos"], ["faq", "FAQ & reviews"], ["enquiries", "Enquiries"]];
type Msg = { tone: "green" | "red" | "gold"; text: string } | null;

function useEnquiries() {
  return useQuery({
    queryKey: ["website_enquiries"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_enquiries").select("*").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return data as WebsiteEnquiry[];
    },
  });
}

export default function WebsiteAdmin() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get("tab"))?.[0] ?? "home") as Tab;
  const settings = useWebsiteSettings();
  const enquiries = useEnquiries();
  const newCount = (enquiries.data ?? []).filter((e) => e.status === "new").length;
  const published = settings.data?.published;

  return (
    <div className="space-y-6">
      <PageHeader title="Website" description="Your public website: what you change here shows on the website straight away."
        actions={<a href="/home" target="_blank" rel="noopener noreferrer"><Button variant="outline"><ExternalLink className="h-4 w-4" /> View website</Button></a>} />
      {settings.data && (
        <Alert tone={published ? "green" : "gold"}>
          {published
            ? <>The website is <strong>switched on</strong>. Visitors who open your web address see it; staff and learners click “Login”.</>
            : <>The website is <strong>not switched on yet</strong> – visitors still see the sign-in page. Fill in the Home page, add your courses, then tick “Show the website to visitors”.</>}
        </Alert>
      )}
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {TABS.map(([t, label]) => (
          <button key={t} onClick={() => setParams({ tab: t })} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            {label}
            {t === "enquiries" && newCount > 0 && <span className={cn("ml-2 rounded-full px-2 text-xs", tab === t ? "bg-gold-400 text-brand-900" : "bg-gold-100 text-gold-700")}>{newCount}</span>}
          </button>
        ))}
      </div>
      {settings.error ? <Alert>{websiteError(settings.error)}</Alert>
        : settings.isLoading ? <Spinner />
        : !settings.data ? <Alert>The website settings are missing. Run migration 023 in Supabase (see the README).</Alert>
        : tab === "home" ? <HomeSettings s={settings.data} />
        : tab === "courses" ? <Courses />
        : tab === "posts" ? <Posts />
        : tab === "faq" ? <FaqAndReviews />
        : tab === "photos" ? <Photos s={settings.data} />
        : <Enquiries q={enquiries} />}
    </div>
  );
}

// ---------------------------------------------------------------------
function ImageInput({ path, onChange, folder, label = "Picture" }: { path: string | null; onChange: (p: string | null) => void; folder: "home" | "courses" | "posts"; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = imageUrl(path);
  async function pick(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try { onChange(await uploadWebsiteImage(file, folder)); } catch (e) { setError(websiteError(e)); }
    setBusy(false);
  }
  return (
    <Field label={label} hint="JPG or PNG. Big phone photos are made smaller automatically.">
      <div className="flex flex-wrap items-center gap-3">
        {url ? <img src={url} alt="" className="h-20 w-32 rounded-lg object-cover ring-1 ring-slate-200" /> : <div className="flex h-20 w-32 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-400">No picture</div>}
        <label className={cn("inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-brand-50", busy && "opacity-60")}>
          <ImagePlus className="h-4 w-4" /> {busy ? "Uploading…" : url ? "Change picture" : "Choose picture"}
          <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {url && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>Remove</Button>}
      </div>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Field>
  );
}

/** Extra photos for the slideshow at the top of the home page. Saved with the form. */
function SlidesInput({ slides, onChange }: { slides: string[]; onChange: (x: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const MAX = 12;
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    const added: string[] = [];
    const problems: string[] = [];
    for (const file of Array.from(files).slice(0, MAX - slides.length)) {
      try { added.push(await uploadWebsiteImage(file, "home")); } catch (e) { problems.push(`${file.name}: ${websiteError(e)}`); }
    }
    if (files.length > MAX - slides.length) problems.push(`only ${MAX} slideshow photos are allowed`);
    onChange([...slides, ...added]);
    setBusy(false);
    if (problems.length) setError(`Not added: ${problems.join("; ")}`);
  }
  function move(k: number, dir: -1 | 1) {
    const x = [...slides];
    [x[k], x[k + dir]] = [x[k + dir], x[k]];
    onChange(x);
  }
  return (
    <Field label="Slideshow photos (optional)" hint="These photos fade in one after the other after the main picture. Leave empty for one still picture. Remember to click “Save” below.">
      <div className="flex flex-wrap items-start gap-3">
        {slides.map((p, k) => (
          <div key={p} className="w-32">
            <img src={imageUrl(p) ?? ""} alt="" className="h-20 w-32 rounded-lg object-cover ring-1 ring-slate-200" />
            <div className="mt-1 flex items-center justify-between">
              <button type="button" disabled={k === 0} onClick={() => move(k, -1)} aria-label="Move earlier" className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" onClick={() => onChange(slides.filter((_, j) => j !== k))} className="text-xs font-medium text-red-600 hover:underline">Remove</button>
              <button type="button" disabled={k === slides.length - 1} onClick={() => move(k, 1)} aria-label="Move later" className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        ))}
        {slides.length < MAX && (
          <label className={cn("flex h-20 w-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 text-xs font-medium text-slate-600 hover:bg-brand-50", busy && "opacity-60")}>
            <ImagePlus className="h-5 w-5" /> {busy ? "Uploading…" : "Add photos"}
            <input type="file" accept="image/*" multiple className="hidden" disabled={busy} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Field>
  );
}

/** Small drawing of each layout, so it is easy to see the difference. */
function LayoutSketch({ layout }: { layout: WebsiteLayout }) {
  const bar = (w: string, c: string) => <div className={cn("h-1.5 rounded-full", w, c)} />;
  if (layout === "photo") return (
    <div className="relative h-28 overflow-hidden rounded-lg bg-[url('/site/hero.jpg')] bg-cover bg-center">
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#123A22]/70">
        {bar("w-24", "bg-white")}{bar("w-16", "bg-[#F2C21B]")}
        <div className="mt-1 flex gap-1"><div className="h-3 w-8 rounded bg-[#E2661C]" /><div className="h-3 w-8 rounded bg-white" /></div>
      </div>
    </div>
  );
  const light = layout === "light";
  return (
    <div className={cn("flex h-28 items-center gap-2 overflow-hidden rounded-lg p-3", light ? "bg-gradient-to-br from-[#F3F8F4] to-[#FFF6D6]" : "bg-[#174A2B]")}>
      <div className="flex flex-1 flex-col gap-1.5">
        {bar("w-20", light ? "bg-[#174A2B]" : "bg-white")}{bar("w-14", light ? "bg-[#E2661C]" : "bg-[#F2C21B]")}
        <div className="mt-1 flex gap-1"><div className="h-3 w-7 rounded bg-[#E2661C]" /><div className={cn("h-3 w-7 rounded", light ? "bg-[#174A2B]" : "bg-white")} /></div>
      </div>
      <div className={cn("h-20 w-24 bg-[url('/site/hero.jpg')] bg-cover bg-center", light ? "rounded-2xl shadow-md ring-4 ring-[#F2C21B]/40" : "rounded-md")} />
    </div>
  );
}

function LayoutChooser({ current }: { current: WebsiteLayout }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<WebsiteLayout | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  async function choose(l: WebsiteLayout) {
    setBusy(l);
    setMsg(null);
    const { error } = await supabase.from("website_settings").update({ layout: l } as never).eq("id", true);
    setBusy(null);
    if (error) return setMsg({ tone: "red", text: websiteError(error) });
    queryClient.invalidateQueries({ queryKey: ["website_settings"] });
    setMsg({ tone: "green", text: `Your website now uses the “${LAYOUTS[l].name}” layout.` });
  }
  return (
    <Card>
      <CardHeader title="Website layout" description="Choose how the top of your website looks. Click “Preview” to see it with your own content first – nothing changes until you click “Use this layout”." />
      <div className="grid gap-4 p-5 md:grid-cols-3">
        {(Object.keys(LAYOUTS) as WebsiteLayout[]).map((l) => (
          <div key={l} className={cn("flex flex-col gap-3 rounded-xl border-2 p-3", current === l ? "border-brand-700 bg-brand-50" : "border-slate-200")}>
            <LayoutSketch layout={l} />
            <div>
              <div className="flex items-center gap-2 font-semibold text-brand-900">{LAYOUTS[l].name}{current === l && <Badge tone="green">In use</Badge>}</div>
              <p className="mt-1 text-sm text-slate-600">{LAYOUTS[l].description}</p>
            </div>
            <div className="mt-auto flex gap-2">
              <a href={`/home?layout=${l}`} target="_blank" rel="noopener noreferrer" className="flex-1"><Button type="button" size="sm" variant="outline" className="w-full"><ExternalLink className="h-4 w-4" /> Preview</Button></a>
              {current !== l && <Button type="button" size="sm" variant="gold" className="flex-1" loading={busy === l} onClick={() => choose(l)}>Use this layout</Button>}
            </div>
          </div>
        ))}
      </div>
      {msg && <div className="px-5 pb-5"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
    </Card>
  );
}

function PdfInput({ path, onChange, label }: { path: string | null; onChange: (p: string | null) => void; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = imageUrl(path);
  async function pick(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try { onChange(await uploadWebsitePdf(file)); } catch (e) { setError(websiteError(e)); }
    setBusy(false);
  }
  return (
    <Field label={label} hint="PDF, up to 20 MB. Click Save after choosing.">
      <div className="flex flex-wrap items-center gap-3">
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><FileText className="h-4 w-4" /> Open current PDF</a> : <span className="text-sm text-slate-400">No PDF yet</span>}
        <label className={cn("inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-brand-50", busy && "opacity-60")}>
          <FileText className="h-4 w-4" /> {busy ? "Uploading…" : url ? "Replace PDF" : "Choose PDF"}
          <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {url && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>Remove</Button>}
      </div>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </Field>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} /> <span>{children}</span></label>;
}

// ---------------------------------------------------------------------
// Home page & contact
// ---------------------------------------------------------------------
function HomeSettings({ s }: { s: WebsiteSettings }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState(s);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => setV(s), [s]);
  const text = (k: keyof WebsiteSettings) => ({
    value: (v[k] as string | null) ?? "",
    onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { id: _id, updated_at: _u, layout: _l, ...rest } = v;
    const clean = Object.fromEntries(Object.entries(rest).map(([k, val]) => [k, typeof val === "string" && k !== "hero_title" && k !== "site_name" ? val.trim() || null : val]));
    const { error } = await supabase.from("website_settings").update(clean as never).eq("id", true);
    setBusy(false);
    if (error) return setMsg({ tone: "red", text: websiteError(error) });
    if (s.hero_image_path && s.hero_image_path !== v.hero_image_path) removeWebsiteImage(s.hero_image_path);
    for (const old of s.hero_slides ?? []) if (!(v.hero_slides ?? []).includes(old) && old !== v.hero_image_path) removeWebsiteImage(old);
    if (s.prospectus_path && s.prospectus_path !== v.prospectus_path) removeWebsiteImage(s.prospectus_path);
    if (s.guide_path && s.guide_path !== v.guide_path) removeWebsiteImage(s.guide_path);
    queryClient.invalidateQueries({ queryKey: ["website_settings"] });
    setMsg({ tone: "green", text: v.published ? "Saved – the website is updated." : "Saved. The website is still switched off for visitors." });
  }

  return (
    <form onSubmit={save} className="space-y-6">
      <LayoutChooser current={s.layout ?? "classic"} />
      <Card>
        <CardHeader title="Name" description="Shown next to the logo at the top of every page." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Name" required><Input required maxLength={80} {...text("site_name")} /></Field>
          <Field label="Small line under the name"><Input maxLength={60} {...text("tagline")} placeholder="Healthcare & Social Care" /></Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Top of the home page" description="The first thing visitors see." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Main heading" required hint="Each line shows on its own line; the last line is gold." className="sm:col-span-2"><Textarea required rows={3} maxLength={160} {...text("hero_title")} /></Field>
          <Field label="Short sentence under the heading" className="sm:col-span-2"><Textarea rows={2} maxLength={300} {...text("hero_subtitle")} /></Field>
          <div className="sm:col-span-2"><ImageInput folder="home" label="Main picture (shows first)" path={v.hero_image_path} onChange={(p) => setV({ ...v, hero_image_path: p })} /></div>
          <div className="sm:col-span-2">
            <SlidesInput slides={v.hero_slides ?? []} onChange={(x) => setV({ ...v, hero_slides: x })} />
          </div>
          {(v.hero_slides ?? []).length > 0 && (
            <Field label="Change photo every">
              <Select value={String(v.hero_slide_seconds ?? 5)} onChange={(e) => setV({ ...v, hero_slide_seconds: Number(e.target.value) })}>
                {[3, 4, 5, 6, 8, 10, 15].map((n) => <option key={n} value={n}>{n} seconds</option>)}
              </Select>
            </Field>
          )}
          <div className="space-y-2 sm:col-span-2">
            <Check checked={v.applications_open} onChange={(x) => setV({ ...v, applications_open: x })}>Applications are open (shows the “Apply now” buttons)</Check>
          </div>
          <Field label="Banner text" hint="e.g. “2027 registration now open”"><Input maxLength={100} {...text("applications_note")} /></Field>
          <Field label="Highlights strip (under the picture)" hint="One per line: Title | short text" className="sm:col-span-2">
            <Textarea rows={4} {...text("highlights")} placeholder={"QCTO accredited | Accreditation numbers listed on every programme\nRegistered company | Reg. No. …"} />
          </Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Programmes, applying and fees" description="Text for the Programmes, How to apply and Fees sections." />
        <div className="grid gap-4 p-5">
          <Field label="Note under the programmes" hint="e.g. which programmes don’t lead to registration as a nurse."><Textarea rows={2} {...text("programmes_note")} /></Field>
          <Field label="How to apply – steps" hint="One step per line: Title | short text"><Textarea rows={4} {...text("apply_steps")} placeholder={"Choose your programme | Check you meet the entry requirement."} /></Field>
          <Field label="Note about documents"><Input {...text("documents_note")} /></Field>
          <Field label="Fees & payment boxes" hint="One box per line: Title | short text"><Textarea rows={3} {...text("fees_boxes")} placeholder={"Registration fee | Payable upon registration to secure your place."} /></Field>
          <Field label="Payment terms (on every programme page)"><Input {...text("payment_terms")} /></Field>
          <Check checked={v.show_fees} onChange={(x) => setV({ ...v, show_fees: x })}>Show fees on the website</Check>
        </div>
      </Card>
      <Card>
        <CardHeader title="Downloads" description="PDFs visitors can download from the website." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <PdfInput label="Prospectus (with fees)" path={v.prospectus_path} onChange={(p) => setV({ ...v, prospectus_path: p })} />
          <PdfInput label="Programme & Qualification Guide" path={v.guide_path} onChange={(p) => setV({ ...v, guide_path: p })} />
        </div>
      </Card>
      <Card>
        <CardHeader title="About us" />
        <div className="grid gap-4 p-5">
          <Field label="Heading"><Input maxLength={100} {...text("about_title")} /></Field>
          <Field label="About the academy"><Textarea rows={5} {...text("about_text")} placeholder="Who you are, your accreditation, your mission…" /></Field>
          <Field label="Why choose us" hint="One reason per line."><Textarea rows={5} {...text("why_us")} placeholder={"QCTO accredited programmes\nExperienced nursing facilitators\nPractical training at real workplaces\nPayment plans available"} /></Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Contact details" description="Shown in the Contact section and at the bottom of every page." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Phone"><Input {...text("phone")} placeholder="e.g. 012 345 6789" /></Field>
          <Field label="WhatsApp number" hint="Adds a green WhatsApp button."><Input {...text("whatsapp")} placeholder="e.g. 072 123 4567" /></Field>
          <Field label="Email"><Input type="email" {...text("email")} /></Field>
          <Field label="Second email (optional)"><Input type="email" {...text("email2")} /></Field>
          <Field label="Company registration number"><Input {...text("company_reg")} placeholder="e.g. 2019/069752/07" /></Field>
          <Field label="Office hours"><Input {...text("office_hours")} placeholder="Mon–Fri 08:00–16:30" /></Field>
          <Field label="Address" className="sm:col-span-2"><Textarea rows={2} {...text("address")} /></Field>
          <Field label="Google Maps link" hint="Open your address in Google Maps, tap Share, copy the link." className="sm:col-span-2"><Input {...text("map_url")} placeholder="https://maps.app.goo.gl/…" /></Field>
          <Field label="Facebook page link"><Input {...text("facebook_url")} /></Field>
          <Field label="Instagram link"><Input {...text("instagram_url")} /></Field>
          <Field label="TikTok link"><Input {...text("tiktok_url")} /></Field>
        </div>
      </Card>
      <Card>
        <div className="space-y-4 p-5">
          <Check checked={v.published} onChange={(x) => setV({ ...v, published: x })}>
            <strong>Show the website to visitors.</strong> When ticked, people who open your web address see the website instead of the sign-in page.
          </Check>
          {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
          <Button type="submit" variant="gold" loading={busy}>Save</Button>
        </div>
      </Card>
    </form>
  );
}

// ---------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------
const EMPTY_COURSE = {
  title: "", summary: "", description: "", duration: "", requirements: "", fee_text: "", start_text: "", image_path: null as string | null,
  qualification_id: "", published: true, sort_order: 0 as number | string, category: "qualification" as WebsiteCourseCategory, course_type: "",
  nqf_level: "" as number | string, credits: "" as number | string, entry_text: "", registration_fee_text: "", monthly_fee_text: "",
  saqa_id: "", curriculum_code: "", accreditation_no: "", delivery: "", learn_points: "", modules: "", notice: "", careers: "",
};
const intOrNull = (x: number | string) => (String(x).trim() === "" || Number.isNaN(Number(x)) ? null : Math.round(Number(x)));
const txt = (x: string) => x.trim() || null;

function Courses() {
  const courses = useWebsiteCourses();
  const qualifications = useQualifications();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<WebsiteCourse | "new" | null>(null);
  const qMap = useMemo(() => new Map((qualifications.data ?? []).map((q) => [q.id, q])), [qualifications.data]);

  async function remove(c: WebsiteCourse) {
    if (!confirm(`Remove “${c.title}” from the website?`)) return;
    const { error } = await supabase.from("website_courses").delete().eq("id", c.id);
    if (error) return alert(websiteError(error));
    removeWebsiteImage(c.image_path);
    queryClient.invalidateQueries({ queryKey: ["website_courses"] });
  }

  return (
    <div className="space-y-6">
      {editing && <CourseForm course={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      <Card>
        <CardHeader title="Programmes on the website" description="Link a programme to a qualification so “Apply” opens the application form with that programme chosen."
          action={!editing && <Button variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add programme</Button>} />
        {courses.isLoading ? <Spinner /> : courses.error ? <div className="p-4"><Alert>{websiteError(courses.error)}</Alert></div> : !courses.data?.length ? (
          <EmptyState title="No courses yet" description="Add the courses you offer – with a picture, duration, requirements and fees." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {courses.data.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                {imageUrl(c.image_path) ? <img src={imageUrl(c.image_path)!} alt="" className="h-14 w-20 rounded-lg object-cover" /> : <div className="h-14 w-20 rounded-lg bg-brand-100" />}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-brand-900">{c.title}</div>
                  <div className="text-xs text-slate-500">{[COURSE_CATEGORIES[c.category] ?? null, c.duration, c.monthly_fee_text ? `${c.monthly_fee_text}/month` : c.fee_text, c.qualification_id ? `Apply → ${qMap.get(c.qualification_id)?.title ?? "qualification"}` : "Apply → form (no course chosen)"].filter(Boolean).join(" · ")}</div>
                </div>
                <Badge tone={c.published ? "green" : "slate"}>{c.published ? "Showing" : "Hidden"}</Badge>
                <a href={`/courses/${c.id}`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-700 hover:underline">View</a>
                <Button size="sm" variant="ghost" onClick={() => setEditing(c)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                <Button size="sm" variant="ghost" onClick={() => remove(c)} aria-label="Delete"><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function CourseForm({ course, onDone }: { course: WebsiteCourse | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const qualifications = useQualifications();
  const [v, setV] = useState(() => course ? Object.fromEntries(Object.entries({ ...EMPTY_COURSE, ...course }).map(([k, x]) => [k, x ?? (k === "image_path" ? null : "")])) as typeof EMPTY_COURSE : EMPTY_COURSE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof EMPTY_COURSE) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const q = (qualifications.data ?? []).find((x) => x.id === v.qualification_id);

  function fillFromQualification() {
    if (!q) return;
    setV({
      ...v,
      title: v.title || q.title,
      nqf_level: v.nqf_level || q.nqf_level || "",
      credits: v.credits || q.credits || "",
      saqa_id: v.saqa_id || q.saqa_id || "",
      curriculum_code: v.curriculum_code || q.qcto_code || "",
      registration_fee_text: v.registration_fee_text || (Number(q.registration_fee) > 0 ? formatRand(q.registration_fee) : ""),
      monthly_fee_text: v.monthly_fee_text || (Number(q.monthly_fee) > 0 ? formatRand(q.monthly_fee) : ""),
      fee_text: v.fee_text || (Number(q.course_fee) > 0 ? formatRand(q.course_fee) : ""),
      duration: v.duration || q.duration_text || (q.monthly_payments ? `${q.monthly_payments} months` : ""),
      requirements: v.requirements || q.entry_requirement || "",
      entry_text: v.entry_text || q.entry_requirement || "",
      ...(q.course_type === "cpd" ? {
        category: "skills",
        course_type: v.course_type || "Skills-based CPD programme",
        accreditation_no: v.accreditation_no || (q.cpd_accredited_by ? `CPD accredited – ${q.cpd_accredited_by}` : "CPD accredited"),
      } : {}),
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const row = {
      title: v.title.trim(), summary: txt(v.summary), description: txt(v.description), duration: txt(v.duration),
      requirements: txt(v.requirements), fee_text: txt(v.fee_text), start_text: txt(v.start_text),
      image_path: v.image_path, qualification_id: v.qualification_id || null, published: v.published, sort_order: Number(v.sort_order) || 0,
      category: v.category, course_type: txt(v.course_type), nqf_level: intOrNull(v.nqf_level), credits: intOrNull(v.credits),
      entry_text: txt(v.entry_text), registration_fee_text: txt(v.registration_fee_text), monthly_fee_text: txt(v.monthly_fee_text),
      saqa_id: txt(v.saqa_id), curriculum_code: txt(v.curriculum_code), accreditation_no: txt(v.accreditation_no), delivery: txt(v.delivery),
      learn_points: txt(v.learn_points), modules: txt(v.modules), notice: txt(v.notice), careers: txt(v.careers),
    };
    if (row.nqf_level !== null && (row.nqf_level < 1 || row.nqf_level > 10)) { setBusy(false); return setError("NQF level must be between 1 and 10."); }
    const { error } = course
      ? await supabase.from("website_courses").update(row as never).eq("id", course.id)
      : await supabase.from("website_courses").insert(row as never);
    setBusy(false);
    if (error) return setError(websiteError(error));
    if (course?.image_path && course.image_path !== v.image_path) removeWebsiteImage(course.image_path);
    queryClient.invalidateQueries({ queryKey: ["website_courses"] });
    onDone();
  }

  return (
    <Card>
      <CardHeader title={course ? `Edit: ${course.title}` : "Add a course"} />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Linked qualification (for Apply)" hint="Optional. Choose one, then click “Fill in from qualification”.">
          <div className="flex gap-2">
            <Select className="flex-1" value={v.qualification_id} onChange={set("qualification_id")}>
              <option value="">None</option>
              {qualifications.data?.filter((x) => x.is_active || x.id === v.qualification_id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </Select>
            {q && <Button type="button" size="sm" variant="outline" className="h-10" onClick={fillFromQualification}>Fill in from qualification</Button>}
          </div>
        </Field>
        <Field label="Programme name" required><Input required maxLength={150} value={v.title} onChange={set("title")} /></Field>
        <Field label="Group (tab on the website)">
          <Select value={v.category} onChange={set("category")}>
            {(Object.keys(COURSE_CATEGORIES) as WebsiteCourseCategory[]).map((k) => <option key={k} value={k}>{COURSE_CATEGORIES[k]}</option>)}
          </Select>
        </Field>
        <Field label="Type label" hint="Small orange text above the name."><Input value={v.course_type} onChange={set("course_type")} placeholder="e.g. Occupational certificate" /></Field>
        <div className="grid grid-cols-3 gap-3 sm:col-span-2">
          <Field label="NQF level"><Input type="number" min={1} max={10} value={v.nqf_level} onChange={set("nqf_level")} /></Field>
          <Field label="Credits"><Input type="number" min={0} value={v.credits} onChange={set("credits")} /></Field>
          <Field label="Duration"><Input value={v.duration} onChange={set("duration")} placeholder="e.g. 18 months" /></Field>
        </div>
        <Field label="Entry requirement (short)"><Input value={v.entry_text} onChange={set("entry_text")} placeholder="e.g. Grade 10, 11 or 12" /></Field>
        <Field label="Next intake / start date"><Input value={v.start_text} onChange={set("start_text")} placeholder="e.g. January 2027" /></Field>
        <div className="grid grid-cols-3 gap-3 sm:col-span-2">
          <Field label="Registration fee"><Input value={v.registration_fee_text} onChange={set("registration_fee_text")} placeholder="R700" /></Field>
          <Field label="Monthly fee"><Input value={v.monthly_fee_text} onChange={set("monthly_fee_text")} placeholder="R850" /></Field>
          <Field label="Full programme cost"><Input value={v.fee_text} onChange={set("fee_text")} placeholder="R16,000" /></Field>
        </div>
        <Field label="Short description" className="sm:col-span-2"><Textarea rows={2} maxLength={400} value={v.summary} onChange={set("summary")} /></Field>
        <Field label="More information (optional)" className="sm:col-span-2"><Textarea rows={4} value={v.description} onChange={set("description")} placeholder="Career opportunities, practical training…" /></Field>
        <Field label="What you will learn" hint="One per line." className="sm:col-span-2"><Textarea rows={4} value={v.learn_points} onChange={set("learn_points")} /></Field>
        <Field label="Career opportunities" hint="One per line. Shown on the programme page (Modern website)." className="sm:col-span-2"><Textarea rows={3} value={v.careers} onChange={set("careers")} /></Field>
        <Field label="Documents / requirements to apply" hint="One per line (optional)." className="sm:col-span-2"><Textarea rows={3} value={v.requirements} onChange={set("requirements")} /></Field>
        <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
          <Field label="SAQA ID"><Input value={v.saqa_id} onChange={set("saqa_id")} /></Field>
          <Field label="Curriculum code"><Input value={v.curriculum_code} onChange={set("curriculum_code")} /></Field>
          <Field label="QCTO accreditation number"><Input value={v.accreditation_no} onChange={set("accreditation_no")} /></Field>
          <Field label="Delivery"><Input value={v.delivery} onChange={set("delivery")} placeholder="Theory, practical & work experience" /></Field>
        </div>
        <Field label="Modules (qualification structure)" hint="One per line: Group | Module | credits  –  e.g. Knowledge modules | Communication and life skills | 13" className="sm:col-span-2">
          <Textarea rows={6} value={v.modules} onChange={set("modules")} className="font-mono text-xs" />
        </Field>
        <Field label="Important note (optional)" hint="Shows in yellow, e.g. does not lead to registration as a Professional Nurse." className="sm:col-span-2"><Textarea rows={2} value={v.notice} onChange={set("notice")} /></Field>
        <Field label="Order on the page" hint="Smaller numbers show first."><Input type="number" value={v.sort_order} onChange={set("sort_order")} /></Field>
        <div className="sm:col-span-2"><ImageInput folder="courses" path={v.image_path} onChange={(p) => setV({ ...v, image_path: p })} /></div>
        <div className="sm:col-span-2"><Check checked={v.published} onChange={(x) => setV({ ...v, published: x })}>Show this course on the website</Check></div>
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="gold" loading={busy}>Save course</Button>
          <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------
// Adverts & news
// ---------------------------------------------------------------------
function postState(p: WebsitePost): [string, BadgeTone] {
  const today = new Date().toISOString().slice(0, 10);
  if (!p.published) return ["Hidden", "slate"];
  if (p.show_from && p.show_from > today) return [`Shows from ${formatDate(p.show_from)}`, "blue"];
  if (p.show_until && p.show_until < today) return ["Ended", "slate"];
  return [postIsLive(p) ? "Showing" : "Hidden", postIsLive(p) ? "green" : "slate"];
}

const EMPTY_POST = { kind: "advert" as WebsitePostKind, title: "", summary: "", body: "", image_path: null as string | null, button_label: "", button_url: "", event_date: "", pinned: false, published: true, show_from: "", show_until: "" };

function Posts() {
  const posts = useWebsitePosts();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<WebsitePost | "new" | null>(null);

  async function remove(p: WebsitePost) {
    if (!confirm(`Delete “${p.title}”?`)) return;
    const { error } = await supabase.from("website_posts").delete().eq("id", p.id);
    if (error) return alert(websiteError(error));
    removeWebsiteImage(p.image_path);
    queryClient.invalidateQueries({ queryKey: ["website_posts"] });
  }

  return (
    <div className="space-y-6">
      {editing && <PostForm post={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      <Card>
        <CardHeader title="Adverts, news and events" description="Adverts show near the top of the home page; news and events lower down. Set an end date and it disappears by itself."
          action={!editing && <Button variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New advert or news</Button>} />
        {posts.isLoading ? <Spinner /> : posts.error ? <div className="p-4"><Alert>{websiteError(posts.error)}</Alert></div> : !posts.data?.length ? (
          <EmptyState title="Nothing posted yet" description="Advertise a new intake, a special, an open day or news." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {posts.data.map((p) => {
              const [label, tone] = postState(p);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  {imageUrl(p.image_path) ? <img src={imageUrl(p.image_path)!} alt="" className="h-14 w-20 rounded-lg object-cover" /> : <div className="h-14 w-20 rounded-lg bg-gold-100" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-semibold text-brand-900">{p.pinned && <Pin className="h-4 w-4 text-gold-600" />}{p.title}</div>
                    <div className="text-xs text-slate-500">{POST_KINDS[p.kind]} · added {formatDate(p.created_at)}{p.show_until ? ` · until ${formatDate(p.show_until)}` : ""}</div>
                  </div>
                  <Badge tone={tone}>{label}</Badge>
                  <a href={`/news/${p.id}`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-700 hover:underline">View</a>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(p)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(p)} aria-label="Delete"><Trash2 className="h-4 w-4" /></Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function PostForm({ post, onDone }: { post: WebsitePost | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState(() => post ? Object.fromEntries(Object.entries({ ...EMPTY_POST, ...post }).map(([k, x]) => [k, x ?? (k === "image_path" ? null : "")])) as typeof EMPTY_POST : EMPTY_POST);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof EMPTY_POST) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (v.show_from && v.show_until && v.show_until < v.show_from) return setError("The end date is before the start date.");
    if (v.button_url.trim() && !v.button_label.trim()) return setError("Give the button a label (e.g. “Apply now”), or clear the button link.");
    setBusy(true);
    setError("");
    const row = {
      kind: v.kind, title: v.title.trim(), summary: v.summary.trim() || null, body: v.body.trim() || null, image_path: v.image_path,
      button_label: v.button_label.trim() || null, button_url: v.button_url.trim() || null, event_date: v.event_date || null,
      pinned: v.pinned, published: v.published, show_from: v.show_from || null, show_until: v.show_until || null,
    };
    const { error } = post
      ? await supabase.from("website_posts").update(row as never).eq("id", post.id)
      : await supabase.from("website_posts").insert(row as never);
    setBusy(false);
    if (error) return setError(websiteError(error));
    if (post?.image_path && post.image_path !== v.image_path) removeWebsiteImage(post.image_path);
    queryClient.invalidateQueries({ queryKey: ["website_posts"] });
    onDone();
  }

  return (
    <Card>
      <CardHeader title={post ? `Edit: ${post.title}` : "New advert or news"} />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Type">
          <Select value={v.kind} onChange={set("kind")}>
            {(Object.keys(POST_KINDS) as WebsitePostKind[]).map((k) => <option key={k} value={k}>{POST_KINDS[k]}</option>)}
          </Select>
        </Field>
        {v.kind === "event" ? <Field label="Event date"><Input type="date" value={v.event_date} onChange={set("event_date")} /></Field> : <div />}
        <Field label="Heading" required className="sm:col-span-2"><Input required maxLength={150} value={v.title} onChange={set("title")} placeholder="e.g. January 2027 intake – apply now!" /></Field>
        <Field label="Short text (on the card)" className="sm:col-span-2"><Textarea rows={2} maxLength={400} value={v.summary} onChange={set("summary")} /></Field>
        <Field label="Full text (optional – opens with “Read more”)" className="sm:col-span-2"><Textarea rows={6} value={v.body} onChange={set("body")} /></Field>
        <div className="sm:col-span-2"><ImageInput folder="posts" label="Picture / poster" path={v.image_path} onChange={(p) => setV({ ...v, image_path: p })} /></div>
        <Field label="Button text (optional)"><Input maxLength={40} value={v.button_label} onChange={set("button_label")} placeholder="e.g. Apply now" /></Field>
        <Field label="Button link" hint="e.g. /cnsregistrationform for the application form, or a full web address."><Input value={v.button_url} onChange={set("button_url")} placeholder="/cnsregistrationform" /></Field>
        <Field label="Show from (optional)"><Input type="date" value={v.show_from} onChange={set("show_from")} /></Field>
        <Field label="Show until (optional)" hint="After this date it disappears from the website."><Input type="date" value={v.show_until} onChange={set("show_until")} /></Field>
        <div className="space-y-2 sm:col-span-2">
          <Check checked={v.pinned} onChange={(x) => setV({ ...v, pinned: x })}>Pin to the front (shows first)</Check>
          <Check checked={v.published} onChange={(x) => setV({ ...v, published: x })}>Show on the website</Check>
        </div>
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="gold" loading={busy}>Save</Button>
          <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------
// Enquiries
// ---------------------------------------------------------------------
const ENQ_STATUS: Record<WebsiteEnquiryStatus, [string, BadgeTone]> = { new: ["New", "gold"], contacted: ["Contacted", "blue"], closed: ["Closed", "slate"] };

function Enquiries({ q }: { q: ReturnType<typeof useEnquiries> }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<WebsiteEnquiryStatus | "">("new");
  const who = useStaffNames();
  const rows = (q.data ?? []).filter((e) => !status || e.status === status);

  async function update(e: WebsiteEnquiry, patch: Partial<WebsiteEnquiry>) {
    const { error } = await supabase.from("website_enquiries").update(patch as never).eq("id", e.id);
    if (error) return alert(websiteError(error));
    queryClient.invalidateQueries({ queryKey: ["website_enquiries"] });
    queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
  }
  async function remove(e: WebsiteEnquiry) {
    if (!confirm(`Delete the enquiry from ${e.name}?`)) return;
    const { error } = await supabase.from("website_enquiries").delete().eq("id", e.id);
    if (error) return alert(websiteError(error));
    queryClient.invalidateQueries({ queryKey: ["website_enquiries"] });
    queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
  }

  return (
    <Card>
      <CardHeader title="Enquiries from the website" description="People who filled in “Send us an enquiry”. Phone or WhatsApp them, then mark them contacted." />
      <div className="border-b border-slate-100 px-5 py-3">
        <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {(Object.keys(ENQ_STATUS) as WebsiteEnquiryStatus[]).map((k) => <option key={k} value={k}>{ENQ_STATUS[k][0]}</option>)}
          <option value="">All</option>
        </Select>
      </div>
      {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><Alert>{websiteError(q.error)}</Alert></div> : !rows.length ? (
        <EmptyState icon={<Inbox className="h-6 w-6" />} title={status === "new" ? "No new enquiries" : "No enquiries"} description="Enquiries from the website contact form show here." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((e) => {
            const wa = whatsappLink(e.phone, `Hello ${e.name}, this is Christ Nursing Solution Academy replying to your enquiry${e.course ? ` about ${e.course}` : ""}.`);
            return (
              <li key={e.id} className="space-y-2 px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="font-semibold text-brand-900">{e.name}</div>
                  <Badge tone={ENQ_STATUS[e.status][1]}>{ENQ_STATUS[e.status][0]}</Badge>
                  {e.course && <span className="text-sm text-slate-600">{e.course}</span>}
                  <span className="ml-auto text-xs text-slate-500">{new Date(e.created_at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</span>
                </div>
                {e.handled_by
                  ? <div className="text-xs font-medium text-brand-700">Answered by {who(e.handled_by)}{e.handled_at ? ` · ${new Date(e.handled_at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}` : ""}</div>
                  : e.status === "new" && <div className="text-xs font-medium text-red-600">Not answered yet</div>}
                {e.message && <p className="whitespace-pre-line text-sm text-slate-700">{e.message}</p>}
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  {e.phone && <a href={telLink(e.phone)!} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><Phone className="h-4 w-4" /> {e.phone}</a>}
                  {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#128C7E] hover:underline"><MessageCircle className="h-4 w-4" /> WhatsApp</a>}
                  {e.email && <a href={`mailto:${e.email}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><Mail className="h-4 w-4" /> {e.email}</a>}
                  <div className="ml-auto flex items-center gap-2">
                    <Select className="h-8 w-36 text-sm" value={e.status} onChange={(ev) => update(e, { status: ev.target.value as WebsiteEnquiryStatus })}>
                      {(Object.keys(ENQ_STATUS) as WebsiteEnquiryStatus[]).map((k) => <option key={k} value={k}>{ENQ_STATUS[k][0]}</option>)}
                    </Select>
                    <Button size="sm" variant="ghost" onClick={() => remove(e)} aria-label="Delete"><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>
                <Input className="h-8 text-sm" placeholder="Notes (e.g. called, will apply next week)" defaultValue={e.notes ?? ""}
                  onBlur={(ev) => ev.target.value.trim() !== (e.notes ?? "") && update(e, { notes: ev.target.value.trim() || null })} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// FAQ & learner reviews
// ---------------------------------------------------------------------
type Editable = { table: "website_faqs"; row: WebsiteFaq | null } | { table: "website_testimonials"; row: WebsiteTestimonial | null };

function FaqAndReviews() {
  const faqs = useWebsiteFaqs();
  const reviews = useWebsiteTestimonials();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Editable | null>(null);

  async function remove(table: Editable["table"], id: string, label: string) {
    if (!confirm(`Delete “${label}”?`)) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) return alert(websiteError(error));
    queryClient.invalidateQueries({ queryKey: [table] });
  }

  const list = <T extends { id: string; published: boolean }>(q: { isLoading: boolean; error: unknown; data?: T[] }, table: Editable["table"], title: (x: T) => string, sub: (x: T) => string, empty: string) =>
    q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><Alert>{websiteError(q.error)}</Alert></div> : !q.data?.length ? <EmptyState title={empty} /> : (
      <ul className="divide-y divide-slate-100">
        {q.data.map((x) => (
          <li key={x.id} className="flex items-start gap-3 px-5 py-3">
            <div className="min-w-0 flex-1"><div className="font-medium text-brand-900">{title(x)}</div><div className="line-clamp-2 text-sm text-slate-500">{sub(x)}</div></div>
            {!x.published && <Badge>Hidden</Badge>}
            <Button size="sm" variant="ghost" aria-label="Edit" onClick={() => setEditing({ table, row: x } as unknown as Editable)}><Pencil className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => remove(table, x.id, title(x))}><Trash2 className="h-4 w-4" /></Button>
          </li>
        ))}
      </ul>
    );

  return (
    <div className="space-y-6">
      {editing && <FaqReviewForm key={(editing.row?.id ?? "new") + editing.table} item={editing} onDone={() => setEditing(null)} />}
      <Card>
        <CardHeader title="Frequently asked questions" description="Shown in the FAQ section of the home page."
          action={<Button variant="gold" onClick={() => setEditing({ table: "website_faqs", row: null })}><Plus className="h-4 w-4" /> Add question</Button>} />
        {list(faqs, "website_faqs", (f: WebsiteFaq) => f.question, (f) => f.answer, "No questions yet")}
      </Card>
      <Card>
        <CardHeader title="What our learners say" description="Real learner reviews – only with the learner’s permission. The section shows once you add one."
          action={<Button variant="gold" onClick={() => setEditing({ table: "website_testimonials", row: null })}><Plus className="h-4 w-4" /> Add review</Button>} />
        {list(reviews, "website_testimonials", (r: WebsiteTestimonial) => `${r.name}${r.detail ? ` · ${r.detail}` : ""}`, (r) => r.quote, "No reviews yet")}
      </Card>
    </div>
  );
}

function FaqReviewForm({ item, onDone }: { item: Editable; onDone: () => void }) {
  const queryClient = useQueryClient();
  const isFaq = item.table === "website_faqs";
  const r = item.row as (Partial<WebsiteFaq> & Partial<WebsiteTestimonial>) | null;
  const [v, setV] = useState({
    a: (isFaq ? r?.question : r?.quote) ?? "", b: (isFaq ? r?.answer : r?.name) ?? "", c: r?.detail ?? "",
    sort_order: String(r?.sort_order ?? 0), published: r?.published ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const row = isFaq
      ? { question: v.a.trim(), answer: v.b.trim(), sort_order: Number(v.sort_order) || 0, published: v.published }
      : { quote: v.a.trim(), name: v.b.trim(), detail: v.c.trim() || null, sort_order: Number(v.sort_order) || 0, published: v.published };
    const { error } = r?.id
      ? await supabase.from(item.table).update(row as never).eq("id", r.id)
      : await supabase.from(item.table).insert(row as never);
    setBusy(false);
    if (error) return setError(websiteError(error));
    queryClient.invalidateQueries({ queryKey: [item.table] });
    onDone();
  }

  return (
    <Card>
      <CardHeader title={`${r?.id ? "Edit" : "Add"} ${isFaq ? "question" : "review"}`} />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label={isFaq ? "Question" : "What the learner said"} required className="sm:col-span-2">
          {isFaq ? <Input required maxLength={200} value={v.a} onChange={(e) => setV({ ...v, a: e.target.value })} /> : <Textarea required rows={3} maxLength={800} value={v.a} onChange={(e) => setV({ ...v, a: e.target.value })} />}
        </Field>
        {isFaq
          ? <Field label="Answer" required className="sm:col-span-2"><Textarea required rows={4} value={v.b} onChange={(e) => setV({ ...v, b: e.target.value })} /></Field>
          : <>
              <Field label="Learner’s name" required><Input required maxLength={80} value={v.b} onChange={(e) => setV({ ...v, b: e.target.value })} capitalize /></Field>
              <Field label="Programme, year"><Input maxLength={80} value={v.c} onChange={(e) => setV({ ...v, c: e.target.value })} placeholder="e.g. Home-Based Care Worker, 2026" /></Field>
            </>}
        <Field label="Order" hint="Smaller numbers show first."><Input type="number" value={v.sort_order} onChange={(e) => setV({ ...v, sort_order: e.target.value })} /></Field>
        <div className="self-end pb-2"><Check checked={v.published} onChange={(x) => setV({ ...v, published: x })}>Show on the website</Check></div>
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="gold" loading={busy}>Save</Button>
          <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------
// Photo gallery (bottom of the website)
// ---------------------------------------------------------------------
function Photos({ s }: { s: WebsiteSettings }) {
  const gallery = useWebsiteGallery();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(s.gallery_title ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["website_gallery"] });

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    const start = Math.max(0, ...(gallery.data ?? []).map((g) => g.sort_order)) + 1;
    let ok = 0;
    const problems: string[] = [];
    for (const [i, file] of Array.from(files).entries()) {
      try {
        const path = await uploadWebsiteImage(file, "gallery");
        const { error } = await supabase.from("website_gallery").insert({ image_path: path, sort_order: start + i } as never);
        if (error) { removeWebsiteImage(path); throw error; }
        ok++;
      } catch (e) { problems.push(`${file.name}: ${websiteError(e)}`); }
    }
    setBusy(false);
    refresh();
    setMsg(problems.length ? { tone: "gold", text: `${ok} added. Not added: ${problems.join("; ")}` } : { tone: "green", text: `${ok} photo${ok === 1 ? "" : "s"} added – they show on the website now. Add a caption below if you like.` });
  }
  async function update(g: WebsitePhoto, patch: Partial<WebsitePhoto>) {
    const { error } = await supabase.from("website_gallery").update(patch as never).eq("id", g.id);
    if (error) return alert(websiteError(error));
    refresh();
  }
  async function remove(g: WebsitePhoto) {
    if (!confirm("Remove this photo from the website?")) return;
    const { error } = await supabase.from("website_gallery").delete().eq("id", g.id);
    if (error) return alert(websiteError(error));
    removeWebsiteImage(g.image_path);
    refresh();
  }
  async function move(g: WebsitePhoto, dir: -1 | 1) {
    const list = gallery.data ?? [];
    const i = list.findIndex((x) => x.id === g.id);
    const other = list[i + dir];
    if (!other) return;
    await supabase.from("website_gallery").update({ sort_order: other.sort_order } as never).eq("id", g.id);
    await supabase.from("website_gallery").update({ sort_order: g.sort_order === other.sort_order ? g.sort_order + dir : g.sort_order } as never).eq("id", other.id);
    refresh();
  }
  async function saveTitle() {
    const { error } = await supabase.from("website_settings").update({ gallery_title: title.trim() || null } as never).eq("id", true);
    if (error) return setMsg({ tone: "red", text: websiteError(error) });
    queryClient.invalidateQueries({ queryKey: ["website_settings"] });
    setMsg({ tone: "green", text: "Heading saved." });
  }

  return (
    <Card>
      <CardHeader title="Photos at the bottom of the website" description="Graduations, classes, practicals and events. Only use photos of people who agreed to be shown (POPIA)."
        action={
          <label className={cn("inline-flex cursor-pointer items-center gap-2 rounded-lg bg-gold-400 px-4 py-2 text-sm font-semibold text-brand-950 hover:bg-gold-300", busy && "opacity-60")}>
            <ImagePlus className="h-4 w-4" /> {busy ? "Uploading…" : "Add photos"}
            <input type="file" accept="image/*" multiple className="hidden" disabled={busy} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </label>
        } />
      <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 px-5 py-4">
        <Field label="Heading above the photos" className="w-72"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Our graduates" /></Field>
        <Button variant="outline" onClick={saveTitle}>Save heading</Button>
      </div>
      {msg && <div className="px-5 pt-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {gallery.isLoading ? <Spinner /> : gallery.error ? <div className="p-4"><Alert>{websiteError(gallery.error)}</Alert></div> : !gallery.data?.length ? (
        <EmptyState title="No photos yet" description="Click “Add photos” – you can choose several at once." />
      ) : (
        <div className="grid gap-4 p-5 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
          {gallery.data.map((g, i) => (
            <div key={g.id} className={cn("overflow-hidden rounded-xl border border-slate-200", !g.published && "opacity-60")}>
              <img src={imageUrl(g.image_path)!} alt="" className="h-44 w-full object-cover object-top" />
              <div className="space-y-2 p-3">
                <Input className="h-8 text-sm" placeholder="Caption (optional)" defaultValue={g.caption ?? ""}
                  onBlur={(e) => e.target.value.trim() !== (g.caption ?? "") && update(g, { caption: e.target.value.trim() || null })} />
                <div className="flex items-center gap-1">
                  <Check checked={g.published} onChange={(x) => update(g, { published: x })}>Show</Check>
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" aria-label="Move earlier" disabled={i === 0} onClick={() => move(g, -1)}>←</Button>
                  <Button size="sm" variant="ghost" aria-label="Move later" disabled={i === gallery.data!.length - 1} onClick={() => move(g, 1)}>→</Button>
                  <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => remove(g)}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
