import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { WebsiteCourse, WebsiteCourseCategory, WebsiteFaq, WebsiteLayout, WebsitePhoto, WebsitePost, WebsitePostKind, WebsiteSettings, WebsiteTestimonial } from "@/lib/types";

export const WEBSITE_BUCKET = "website";

export const POST_KINDS: Record<WebsitePostKind, string> = {
  advert: "Advert / special",
  news: "News",
  event: "Event / open day",
};

export const LAYOUTS: Record<WebsiteLayout, { name: string; description: string }> = {
  classic: { name: "Classic", description: "Green top with your photo next to the heading – the original design." },
  photo: { name: "Big photo", description: "Your photo fills the whole top of the page with the heading on it – bold and eye-catching." },
  light: { name: "Light & fresh", description: "Soft light colours, a rounded photo and green text – calm and modern." },
  modern: { name: "Modern (full website)", description: "The new design: separate pages for Programmes, Fees, Admissions, About us, FAQ, Contact and Privacy policy." },
};

export const COURSE_CATEGORIES: Record<WebsiteCourseCategory, string> = {
  qualification: "Occupational qualifications",
  skills: "Skills programmes",
  short: "Short courses",
};

/** Text boxes where each line is "Title | text". */
export function parsePairs(text: string | null | undefined) {
  return (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [title, ...rest] = l.split("|");
    return { title: title.trim(), text: rest.join("|").trim() };
  });
}

export function parseLines(text: string | null | undefined) {
  return (text ?? "").split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
}

/** Module lines "Group | Module | credits" -> groups in order. */
export function parseModules(text: string | null | undefined) {
  const groups: { name: string; credits: number; mods: { title: string; credits: string }[] }[] = [];
  for (const line of parseLines(text)) {
    const parts = line.split("|").map((p) => p.trim());
    const [group, title, credits] = parts.length >= 3 ? parts : parts.length === 2 ? ["Modules", parts[0], parts[1]] : ["Modules", parts[0], ""];
    let g = groups.find((x) => x.name === group);
    if (!g) groups.push((g = { name: group, credits: 0, mods: [] }));
    g.mods.push({ title, credits });
    g.credits += Number(credits) || 0;
  }
  return groups;
}

export function useWebsiteFaqs() {
  return useQuery({
    queryKey: ["website_faqs"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_faqs").select("*").order("sort_order").order("created_at");
      if (error) throw error;
      return data as WebsiteFaq[];
    },
  });
}

export function useWebsiteTestimonials() {
  return useQuery({
    queryKey: ["website_testimonials"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_testimonials").select("*").order("sort_order").order("created_at");
      if (error) throw error;
      return data as WebsiteTestimonial[];
    },
  });
}

export function useWebsiteGallery() {
  return useQuery({
    queryKey: ["website_gallery"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_gallery").select("*").order("sort_order").order("created_at");
      if (error) throw error;
      return data as WebsitePhoto[];
    },
  });
}

export function useWebsiteSettings() {
  return useQuery({
    queryKey: ["website_settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_settings").select("*").maybeSingle();
      if (error) throw error;
      return data as WebsiteSettings | null;
    },
  });
}

/** Visitors only get published courses (the database filters); admins get all. */
export function useWebsiteCourses() {
  return useQuery({
    queryKey: ["website_courses"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_courses").select("*").order("sort_order").order("title");
      if (error) throw error;
      return data as WebsiteCourse[];
    },
  });
}

/** Visitors only get live posts (published and within their dates); admins get all. */
export function useWebsitePosts() {
  return useQuery({
    queryKey: ["website_posts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("website_posts").select("*")
        .order("pinned", { ascending: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return data as WebsitePost[];
    },
  });
}

/** Whether a post shows on the website today (admins see every post, so check it here too). */
export function postIsLive(p: WebsitePost, today = new Date().toISOString().slice(0, 10)) {
  return p.published && (!p.show_from || p.show_from <= today) && (!p.show_until || p.show_until >= today);
}

export function imageUrl(path: string | null | undefined) {
  if (!path) return null;
  if (path.startsWith("/")) return path; // pictures that come with the website (public/site)
  return supabase.storage.from(WEBSITE_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Phone pictures are big: shrink to at most 1600px wide JPEG before uploading (saves storage and loads fast). */
async function shrinkImage(file: File, max = 1600): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export async function uploadWebsitePdf(file: File) {
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) throw new Error("Please choose a PDF file.");
  if (file.size > 20 * 1024 * 1024) throw new Error("That PDF is too big (over 20 MB). Please make it smaller first.");
  const safe = file.name.replace(/[^\w.-]+/g, "-").slice(-80);
  const path = `downloads/${crypto.randomUUID().slice(0, 8)}-${safe}`;
  const { error } = await supabase.storage.from(WEBSITE_BUCKET).upload(path, file, { contentType: "application/pdf", upsert: false });
  if (error) throw error;
  return path;
}

export async function uploadWebsiteImage(file: File, folder: "home" | "courses" | "posts" | "gallery") {
  if (!file.type.startsWith("image/")) throw new Error("Please choose a picture (JPG, PNG or WEBP).");
  const blob = await shrinkImage(file);
  if (blob.size > 8 * 1024 * 1024) throw new Error("That picture is too big (over 8 MB). Please choose a smaller one.");
  const ext = blob.type === "image/jpeg" ? "jpg" : (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(WEBSITE_BUCKET).upload(path, blob, { contentType: blob.type || file.type, upsert: false });
  if (error) throw error;
  return path;
}

export async function removeWebsiteImage(path: string | null | undefined) {
  if (path && !path.startsWith("/")) await supabase.storage.from(WEBSITE_BUCKET).remove([path]);
}

/** South African number -> wa.me link (0821234567 -> 27821234567). */
export function whatsappLink(number: string | null | undefined, text?: string) {
  if (!number) return null;
  let digits = number.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = "27" + digits.slice(1);
  if (digits.length < 9) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function telLink(number: string | null | undefined) {
  return number ? `tel:${number.replace(/[^\d+]/g, "")}` : null;
}

/** Only allow web links (and internal paths) as button targets. */
export function safeUrl(url: string | null | undefined) {
  if (!url) return null;
  const u = url.trim();
  if (u.startsWith("/")) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) return `https://${u}`;
  return null;
}

export function websiteError(err: unknown) {
  const m = (err as { message?: string })?.message ?? String(err);
  if (/(site_name|category|website_faqs|website_testimonials|website_gallery|gallery_title|layout)/.test(m) && /(does not exist|schema cache|column)/i.test(m))
    return "The new website parts are not set up yet. Run migration 024 in Supabase (see the README).";
  if (/website_(settings|courses|posts|enquiries)/.test(m) && /(does not exist|schema cache|relation)/i.test(m))
    return "The website tables are not set up yet. Run migration 023 in Supabase (see the README).";
  if (/bucket not found/i.test(m)) return "The picture store is not set up yet. Run migration 023 in Supabase.";
  return m;
}
