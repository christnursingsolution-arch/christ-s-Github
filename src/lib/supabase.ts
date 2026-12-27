import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True once the Supabase Project URL and anon key are set in .env */
export const isSupabaseConfigured = Boolean(url && anonKey);

// When not configured, the app shows a setup screen instead of using this client.
/** Message when Management tries to change something while looking at a learner's Student Portal. */
export const PREVIEW_ONLY = "Preview only: Management is looking at another person's portal, so nothing can be changed or sent here. In the Facilitator Portal press “Test mode” in the yellow bar to try things out, or go back to Management to make changes.";
const CHANGING_RPC = /^(create|decide|give|place|set|submit|withdraw|record|update|delete|mark|send|request|approve|reject|cancel|add|remove|save|upsert|insert|link|unlink|claim|accept|register|enrol|book|pay|upload)_/;

/**
 * While Management previews a learner's Student Portal (see useAuth), every request that
 * would change data is stopped here: the preview can only look.
 */
async function previewGuardFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let previewing = false;
  let asFacilitator: string | null = null;
  let testing = false;
  try {
    const p = JSON.parse(sessionStorage.getItem("cns-portal-preview") ?? "null") as { portal?: string; userId?: string; testing?: boolean } | null;
    previewing = p?.portal === "student" || p?.portal === "facilitator";
    if (p?.portal === "facilitator" && p.userId) { asFacilitator = p.userId; testing = Boolean(p.testing); }
  } catch { /* no preview */ }
  if (previewing) {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    // Facilitator Portal preview (update 156): the database answers as that facilitator –
    // only their learners and classes, nothing from Management.
    if (asFacilitator && (u.pathname.startsWith("/rest/v1/") || u.pathname.startsWith("/storage/v1/"))) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("x-client-info", `${headers.get("x-client-info") ?? "supabase-js-web"} preview-as=${asFacilitator}`);
      init = { ...init, headers };
    }
    // Test mode: changes in the Facilitator Portal are allowed (they are real); emails and SMS are never sent.
    if (testing && !u.pathname.startsWith("/functions/v1/")) return fetch(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const path = u.pathname;
    let blocked = false;
    if (path.startsWith("/rest/v1/rpc/")) blocked = CHANGING_RPC.test(path.slice("/rest/v1/rpc/".length));
    else if (path.startsWith("/rest/v1/")) blocked = method !== "GET" && method !== "HEAD";
    else if (path.startsWith("/storage/v1/object")) blocked = method !== "GET" && method !== "HEAD" && !path.includes("/object/sign/");
    else if (path.startsWith("/functions/v1/")) {
      const body = typeof init?.body === "string" ? init.body : "";
      blocked = !/"run"\s*:\s*"uniform-link"/.test(body);
    }
    if (blocked) {
      return new Response(JSON.stringify({ message: PREVIEW_ONLY, error: PREVIEW_ONLY }), { status: 403, headers: { "Content-Type": "application/json" } });
    }
  }
  return fetch(input, init);
}

export const supabase: SupabaseClient = createClient(
  url || "http://localhost:54321",
  anonKey || "not-configured",
  { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: previewGuardFetch } },
);

export const STUDENT_FILES_BUCKET = "student-files";

/**
 * Name of the email Edge Function exactly as it was created in Supabase
 * (Edge Functions -> Overview -> Endpoint URL). Names are case-sensitive:
 * this project's function was created as "Application-email".
 */
export const EMAIL_FUNCTION = (import.meta.env.VITE_EMAIL_FUNCTION as string | undefined) || "Application-email";

/**
 * Ask the "application-email" Edge Function to email the applicant about their
 * application's current status. Never throws: email problems must not block admissions.
 */
/** Result of asking the email function to send, in plain words for the office. */
export async function sendApplicantEmail(applicationId: string, force = false): Promise<{ ok: boolean; message: string }> {
  return invokeEmailFunction({ application_id: applicationId, force });
}

/** Email a payslip to the staff member (Management only). */
export function sendPayslipEmail(payslipId: string) {
  return invokeEmailFunction({ run: "payslip", payslip_id: payslipId });
}

/** Email a class's weekly or monthly timetable to its learners and / or facilitators (admins). */
export async function sendTimetableEmail(body: { group_id: string; period: "week" | "month"; start: string; to_learners: boolean; to_facilitators: boolean; message: string; student_ids?: string[]; emails?: string }) {
  return invokeEmailFunction({ run: "timetable", ...body });
}

export type UniformLineInput = { item_id: string; size?: string; colour?: string; quantity: number; name_on_uniform?: string };

/** The learner's uniform order link (no login): load the page, or send an order with the POP. */
export async function uniformLinkCall<T>(body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
      try { return { data: null, error: (JSON.parse(text) as { error?: string }).error || error.message }; } catch { return { data: null, error: text || error.message }; }
    }
    const d = data as T & { error?: string; skipped?: string };
    if (d?.error || d?.skipped) return { data: null, error: d.error || d.skipped || "Something went wrong" };
    return { data: d, error: null };
  } catch (err) {
    return { data: null, error: (err as Error).message };
  }
}

/**
 * Start a PayFast online payment and go to PayFast's payment page.
 * Registration fee: give the application's tracking token, or its reference + ID number.
 * Tuition: the logged-in learner pays (amount between R10 and what is outstanding).
 */
export async function payWithPayfast(body: { kind: "registration_fee"; token?: string; reference?: string; id_number?: string } | { kind: "tuition"; amount: number } | { kind: "uniform"; token?: string; lines: UniformLineInput[]; back?: "my-uniform" }): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "payfast-start", fn: EMAIL_FUNCTION, origin: window.location.origin, ...body } });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
      try { return (JSON.parse(text) as { error?: string }).error || error.message; } catch { return text || error.message; }
    }
    const d = data as { url?: string; fields?: [string, string][]; error?: string };
    if (!d?.url || !d.fields) return d?.error || "PayFast could not be started.";
    const form = document.createElement("form");
    form.method = "POST";
    form.action = d.url;
    for (const [name, value] of d.fields) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

export async function invokeEmailFunction(body: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body });
    if (error) {
      let detail = error.message;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.text === "function") {
        const text = await ctx.text().catch(() => "");
        detail = `${ctx.status ?? ""} ${text || detail}`.trim();
        if (ctx.status === 401) detail += ` — switch OFF “Enforce JWT Verification” on the ${EMAIL_FUNCTION} function in Supabase.`;
        if (ctx.status === 404) detail += ` — the function “${EMAIL_FUNCTION}” was not found. Check its name in Supabase → Edge Functions.`;
      } else if (/Failed to send a request|fetch/i.test(detail)) {
        detail += ` — the function could not be reached. Check it is deployed as “${EMAIL_FUNCTION}” in Supabase → Edge Functions.`;
      }
      return { ok: false, message: detail };
    }
    const d = (data ?? {}) as { sent?: string; skipped?: string; error?: string; detail?: string };
    if (d.sent) return { ok: true, message: d.sent.includes("email") ? `Sent ${d.sent}.` : "Email sent." };
    if (d.skipped) return { ok: false, message: d.skipped };
    return { ok: false, message: [d.error, d.detail].filter(Boolean).join(": ") || "Unknown response" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function notifyApplicant(applicationId: string) {
  try {
    await supabase.functions.invoke(EMAIL_FUNCTION, { body: { application_id: applicationId } });
  } catch {
    /* ignored – see the Emails card on the application */
  }
}

/**
 * Login access emails (approved registration, login details / set-password link,
 * or create a login for a staff file). `status` is set when the management
 * security code was wrong / locked / not set.
 */
export async function sendLoginEmail(body:
  | { run: "access-approved"; user_id: string }
  | { run: "login-details"; user_id?: string; staff_id?: string; student_id?: string; role?: string; key?: string }
  | { run: "student-enrolled"; student_id: string; force?: boolean; email_status?: string; reason?: string; requirements?: string; due?: string; fee_owing?: number }
  | { run: "inbox-reply"; application_id?: string | null; student_id?: string | null; body: string }
  | { run: "inbox-setup"; fn: string }
  | { run: "learner-reminder"; student_id: string; kind: "uniform" | "stationery" }
  | { run: "mail-resend"; log_id: string; reminder: boolean }
  | { run: "mail-send"; to: string; cc?: string; subject: string; body: string; attachments?: { path: string; name: string }[]; reply_to_id?: string | null; from?: string; theme?: "festive" | "christmas" | "santa" | "newyear"; name?: string },
): Promise<{ ok: boolean; message: string; status?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
      try {
        const j = JSON.parse(text) as { error?: string; detail?: string; status?: string };
        return { ok: false, message: [j.error, j.detail].filter(Boolean).join(": ") || error.message, status: j.status };
      } catch {
        return { ok: false, message: text || error.message };
      }
    }
    const d = (data ?? {}) as { sent?: string; skipped?: string; error?: string; status?: string; created?: boolean; message?: string };
    if (d.sent && d.message) return { ok: true, message: d.message };
    if (d.sent && body.run === "inbox-setup") return { ok: true, message: d.sent };
    if (d.sent) return { ok: true, message: d.created ? `Login created and emailed to ${d.sent}.` : `Emailed to ${d.sent}.` };
    if (d.status) return { ok: false, message: "", status: d.status };
    return { ok: false, message: d.skipped || d.error || "The email could not be sent." };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

/** After someone creates an account: emails Management that a registration is waiting (never fails the sign-up). */
export async function notifyRegistration(email: string) {
  try {
    await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "registration-notice", email: email.trim().toLowerCase() } });
  } catch { /* the bell notification still reaches Management */ }
}

/** "Forgot password?": a branded email through the email function, or Supabase's own email as a fallback. */
export async function requestPasswordReset(email: string) {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "forgot-password", email } });
    if (!error && (data as { ok?: boolean })?.ok) return;
  } catch { /* fall back below */ }
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/set-password` });
  if (error) throw error;
}

/** Emails the learner about their uniform order (what was ordered, its status and a tracking link). */
export async function sendUniformEmail(orderId: string): Promise<{ ok: boolean; message: string }> {
  try {
    const { data, error } = await supabase.functions.invoke(EMAIL_FUNCTION, { body: { run: "uniform-order", order_id: orderId } });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const text = ctx && typeof ctx.text === "function" ? await ctx.text().catch(() => "") : "";
      try {
        const j = JSON.parse(text) as { error?: string; detail?: string };
        return { ok: false, message: [j.error, j.detail].filter(Boolean).join(": ") || error.message };
      } catch {
        return { ok: false, message: text || error.message };
      }
    }
    const d = (data ?? {}) as { sent?: string; skipped?: string; error?: string };
    if (d.sent) return { ok: true, message: `Email sent to ${d.sent}.` };
    return { ok: false, message: d.skipped || d.error || "The email could not be sent." };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

/**
 * Management: permanently delete a learner (with their applications, login and files)
 * or an application. Returns a problem message, or null when done.
 */
export async function managementDelete(kind: "student" | "application", id: string, reason: string, code: string, withLearner = false): Promise<{ problem: string | null; status?: string }> {
  const { data, error } = kind === "student"
    ? await supabase.rpc("delete_student", { _student_id: id, _key: code, _reason: reason })
    : await supabase.rpc("delete_application", { _application_id: id, _key: code, _reason: reason, ...(withLearner ? { _with_learner: true } : {}) });
  if (error) {
    if (/delete_(student|application)/.test(error.message) && /function|schema cache/i.test(error.message)) {
      return { problem: "Deleting is not switched on yet. Run database update 063 in Supabase, then try again." };
    }
    return { problem: error.message };
  }
  const res = data as { status: string; files?: { bucket: string; name: string }[] };
  if (res.status !== "done") return { problem: null, status: res.status };
  // Remove their uploaded files too (POPIA). The records are already gone, so a failure here is not shown.
  const byBucket = new Map<string, string[]>();
  for (const f of res.files ?? []) {
    const list = byBucket.get(f.bucket) ?? [];
    if (!list.includes(f.name)) byBucket.set(f.bucket, [...list, f.name]);
  }
  for (const [bucket, names] of byBucket) {
    for (let i = 0; i < names.length; i += 100) await supabase.storage.from(bucket).remove(names.slice(i, i + 100)).catch(() => null);
  }
  return { problem: null, status: "done" };
}
