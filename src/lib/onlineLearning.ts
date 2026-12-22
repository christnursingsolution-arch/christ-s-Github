import { useQuery } from "@tanstack/react-query";
import { BookOpen, ClipboardList, FileText, Image as ImageIcon, Link2, PlayCircle, type LucideIcon } from "lucide-react";
import { supabase } from "@/lib/supabase";

/** Online learning (database update 098). */
export type OnlineKind = "textbook" | "video" | "picture" | "link" | "notes" | "task";

export interface OnlineItem {
  id: string;
  group_id: string;
  module_id: string | null;
  kind: OnlineKind;
  title: string;
  description: string | null;
  url: string | null;
  file_path: string | null;
  file_name: string | null;
  due_date: string | null;
  total_marks: number | null;
  published: boolean;
  sort_order: number;
  created_at: string;
}

export interface OnlineSubmission {
  id: string;
  item_id: string;
  student_id: string;
  answer_text: string | null;
  file_path: string | null;
  file_name: string | null;
  submitted_at: string;
  mark: number | null;
  feedback: string | null;
  marked_at: string | null;
}

export const KIND_ORDER: OnlineKind[] = ["textbook", "notes", "video", "picture", "link", "task"];
/** Order of the buttons when adding work (the textbook is added once, so it comes last). */
export const ADD_ORDER: OnlineKind[] = ["notes", "video", "picture", "link", "task", "textbook"];
export const KINDS: Record<OnlineKind, { label: string; plural: string; icon: LucideIcon; hint: string }> = {
  textbook: { label: "Textbook", plural: "Textbook", icon: BookOpen, hint: "Upload the textbook or a chapter as a PDF." },
  video: { label: "Video", plural: "Videos", icon: PlayCircle, hint: "Upload a video from your computer or phone (50 MB at most – about 3 to 5 minutes), or paste a YouTube link for longer videos." },
  picture: { label: "Pictures", plural: "Pictures", icon: ImageIcon, hint: "Upload one or more pictures (JPG or PNG). Learners see them in their portal and can tap to enlarge." },
  link: { label: "Link", plural: "Links", icon: Link2, hint: "A web page learners must read or use." },
  notes: { label: "PDF / notes", plural: "PDFs & notes", icon: FileText, hint: "Upload a PDF (lesson, workbook, worksheet or notes) and/or type the notes." },
  task: { label: "Task to hand in", plural: "Tasks to hand in", icon: ClipboardList, hint: "Work learners must do and hand in (typed answer and/or a file). You mark it here." },
};

export const MISSING_TABLE = (e: unknown) => /online_items|online_submissions|schema cache|does not exist/i.test(String((e as { message?: string })?.message ?? e));
export const BUCKET = "online-learning";
export const MAX_FILE = 50 * 1024 * 1024;

export const safeName = (n: string) => n.replace(/[^\w.\- ]+/g, "_").slice(0, 100) || "file";

/** Open a stored file (signed link, 10 minutes). */
export async function openOnlineFile(path: string) {
  const w = window.open("", "_blank");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) { w?.close(); alert("The file could not be opened."); return; }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

/** A short-lived link to a stored file, to show a picture or play a video in the page. */
export function useOnlineFileUrl(path: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["online_file_url", path],
    enabled: Boolean(path) && enabled,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
}

/** Uploaded video files are played in the page; other files are opened. */
export const isVideoFile = (name: string | null | undefined) => /\.(mp4|webm|mov|m4v|ogg|ogv|3gp)$/i.test(name ?? "");

/** YouTube / Vimeo link → address that can be shown inside the page. */
export function embedUrl(url: string | null | undefined) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1);
    else if (host.endsWith("youtube.com")) id = u.searchParams.get("v") ?? (u.pathname.match(/\/(embed|shorts|live)\/([\w-]+)/)?.[2] ?? "");
    if (/^[\w-]{6,}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
    const vimeo = host === "vimeo.com" && u.pathname.match(/^\/(\d+)/)?.[1];
    if (vimeo) return `https://player.vimeo.com/video/${vimeo}`;
  } catch { /* not a link */ }
  return null;
}

export function useOnlineItems(groupIds: string[]) {
  const key = [...groupIds].sort().join(",");
  return useQuery({
    queryKey: ["online_items", key],
    enabled: groupIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("online_items" as never).select("*").in("group_id", groupIds)
        .order("sort_order").order("created_at", { ascending: false });
      if (error) { if (MISSING_TABLE(error)) return null; throw error; }
      return data as unknown as OnlineItem[];
    },
  });
}

export function useOnlineSubmissions(itemIds: string[], studentId?: string) {
  const key = [...itemIds].sort().join(",");
  return useQuery({
    queryKey: ["online_submissions", key, studentId ?? "all"],
    enabled: itemIds.length > 0,
    queryFn: async () => {
      let q = supabase.from("online_submissions" as never).select("*").in("item_id", itemIds);
      if (studentId) q = q.eq("student_id", studentId);
      const { data, error } = await q;
      if (error) { if (MISSING_TABLE(error)) return []; throw error; }
      return data as unknown as OnlineSubmission[];
    },
  });
}
