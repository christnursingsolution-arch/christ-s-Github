import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True once the Supabase Project URL and anon key are set in .env */
export const isSupabaseConfigured = Boolean(url && anonKey);

// When not configured, the app shows a setup screen instead of using this client.
export const supabase: SupabaseClient = createClient(
  url || "http://localhost:54321",
  anonKey || "not-configured",
  { auth: { persistSession: true, autoRefreshToken: true } },
);

export const STUDENT_FILES_BUCKET = "student-files";

/**
 * Ask the "application-email" Edge Function to email the applicant about their
 * application's current status. Never throws: email problems must not block admissions.
 */
/** Result of asking the email function to send, in plain words for the office. */
export async function sendApplicantEmail(applicationId: string, force = false): Promise<{ ok: boolean; message: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("application-email", { body: { application_id: applicationId, force } });
    if (error) {
      let detail = error.message;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.text === "function") {
        const text = await ctx.text().catch(() => "");
        detail = `${ctx.status ?? ""} ${text || detail}`.trim();
        if (ctx.status === 401) detail += " — switch OFF “Enforce JWT Verification” on the application-email function in Supabase.";
        if (ctx.status === 404) detail += " — the function “application-email” was not found. Check its name in Supabase → Edge Functions.";
      } else if (/Failed to send a request|fetch/i.test(detail)) {
        detail += " — the function could not be reached. Check it is deployed as “application-email” in Supabase → Edge Functions.";
      }
      return { ok: false, message: detail };
    }
    const d = (data ?? {}) as { sent?: string; skipped?: string; error?: string; detail?: string };
    if (d.sent) return { ok: true, message: "Email sent." };
    if (d.skipped) return { ok: false, message: d.skipped };
    return { ok: false, message: [d.error, d.detail].filter(Boolean).join(": ") || "Unknown response" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function notifyApplicant(applicationId: string) {
  try {
    await supabase.functions.invoke("application-email", { body: { application_id: applicationId } });
  } catch {
    /* ignored – see the Emails card on the application */
  }
}
