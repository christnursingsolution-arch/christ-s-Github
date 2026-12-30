// CNS-IMS · Edge Function "application-email"
//
// Emails an applicant about their application: received, under review,
// approved, not successful, enrolled. Call it with { "application_id": "..." }
// after an application is submitted or its status changes.
//
// Safe to call from the public form: it only ever sends the fixed CNS email for
// the application's CURRENT status, only to the applicant's own email address,
// and never twice for the same status.
//
// It also sends REMINDERS – to approved applicants who have not yet returned their
// signed onboarding documents, and to learners whose monthly tuition is not yet
// paid (on the 25th when the payment window opens, and on the 7th, the last day),
// and emails the office when a QCTO accreditation or compliance document is
// about to expire: call it with { "run": "reminders" } once a day
// (Supabase Cron), with the header  x-cron-secret: <REMINDER_SECRET>,
// or as a logged-in administrator.
//
// Secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   BREVO_API_KEY     API key from brevo.com (SMTP & API -> API keys)
//   EMAIL_FROM        a sender address verified in Brevo, e.g. admissions@example.com
//   EMAIL_FROM_NAME   optional, defaults to the institution name
//   SITE_URL          optional, your CNS-IMS address, e.g. https://christ-s-github.vercel.app (built in already)
//   EXTRA_SITES       optional, more addresses of your own, comma separated (e.g. a new domain)
//   REMINDER_SECRET   optional, any long random text; the daily reminder job sends it
//   SMS_SENDER        optional, turns on SMS via Brevo (needs SMS credits), e.g. CNSAcademy (max 11 letters)
//
// SMS: { "run": "sms-status" } says whether SMS is on and how many Brevo SMS credits are left;
// { "run": "sms-send", "message": "...", "audience": "...", "student_ids": [...],
//   "application_ids": [...], "staff_ids": [...] } sends an SMS to those people (administrators only).
// The automatic SMS (application updates, document and payment reminders) can each be switched
// off under Communication -> SMS -> Automatic SMS.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Administrators can send the current email again with { "application_id": "...", "force": true }.
//
// PAYFAST: { "run": "payfast-start", ... } starts an online payment (registration fee or
// tuition); PayFast then notifies this function at ?payfast=itn and the payment is
// recorded automatically. See the PAYFAST_* secrets further down.

import { createClient } from "npm:@supabase/supabase-js@2";
import { createHash } from "node:crypto";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GREEN = "#0A4502";
const GOLD = "#F9DF06";

type Status = "submitted" | "under_review" | "provisionally_accepted" | "approved" | "rejected" | "enrolled" | "withdrawn";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** The payment reference every learner uses: their name and surname. */
const payRef = (p: { first_names?: string | null; surname?: string | null } | null | undefined) =>
  [String(p?.first_names ?? "").trim().split(/\s+/)[0], String(p?.surname ?? "").trim()].filter(Boolean).join(" ");
const FEES_NOTE = `<p style="font-size:13px;color:#475569">Always use your <strong>name and surname</strong> as the payment reference. Fees and payments are handled only at the admin desk or on your student portal – please do not ask your facilitator about fees or payments.</p>`;

// "R 1 500.00" – formatted by hand so it looks the same on every server.
const rand = (n: number) => {
  const [whole, cents] = Math.abs(Number(n)).toFixed(2).split(".");
  return "R " + whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + "." + cents;
};

function layout(institution: string, logoUrl: string | null, body: string, footer: string) {
  return `<!doctype html><html><body style="margin:0;background:#f3fbf2;font-family:Segoe UI,Arial,sans-serif;color:#1e293b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3fbf2;padding:24px 12px"><tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
      <tr><td style="background:${GREEN};padding:20px 24px;border-bottom:4px solid ${GOLD}">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          ${logoUrl ? `<td style="padding-right:14px"><img src="${esc(logoUrl)}" width="56" height="56" alt="" style="border-radius:50%;background:#fff;display:block"></td>` : ""}
          <td style="color:#ffffff;font-weight:700;font-size:16px;letter-spacing:.5px">${esc(institution.toUpperCase())}</td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:28px 24px;font-size:15px;line-height:1.6">${body}</td></tr>
      <tr><td style="padding:16px 24px;background:#f8fafc;color:#64748b;font-size:12px;line-height:1.5">${footer}</td></tr>
    </table>
  </td></tr></table></body></html>`;
}

const MODES: Record<string, string> = { online: "Online", face_to_face: "Face-to-face", blended: "Blended" };
const DOC_LABELS: Record<string, string> = {
  "id-copy": "Certified copy of ID / passport",
  "school-certificate": "School certificate / latest report",
  "proof-of-residence": "Proof of residence",
  "proof-of-payment": "Proof of payment of the registration fee",
};

// "9001015800087" -> "900101 •••• 087" (enough to recognise, not the full number)
const maskId = (v: string | null) => {
  const t = String(v ?? "").replace(/\s/g, "");
  return t.length > 9 ? `${t.slice(0, 6)} •••• ${t.slice(-3)}` : t;
};

function detailsTable(sections: [string, [string, unknown][]][]) {
  const rows = sections.map(([title, items]) => {
    const filled = items.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");
    if (!filled.length) return "";
    return `<tr><td colspan="2" style="padding:14px 0 6px;font-weight:700;color:${GREEN};border-bottom:2px solid ${GOLD}">${esc(title)}</td></tr>` +
      filled.map(([k, v]) => k === "✔" || k === ""
        ? `<tr><td colspan="2" style="padding:6px 0;color:#1e293b">${k ? `<span style="color:${GREEN};font-weight:700">✔</span>&nbsp; ` : ""}${esc(v)}</td></tr>`
        : `<tr><td style="padding:6px 12px 6px 0;color:#64748b;vertical-align:top;width:42%">${esc(k)}</td><td style="padding:6px 0;color:#1e293b">${esc(v)}</td></tr>`).join("");
  }).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse;margin:8px 0 18px">${rows}</table>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:22px 0;text-align:center"><a href="${esc(href)}" style="display:inline-block;background:${GREEN};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 26px;border-radius:10px;border-bottom:3px solid ${GOLD}">${esc(label)}</a></p>`;

const box = (inner: string) =>
  `<div style="margin:18px 0;padding:14px 16px;border-radius:12px;background:#fef9d4;border:1px dashed #e0c200">${inner}</div>`;


type Db = ReturnType<typeof createClient>;

const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(String(iso).slice(0, 10) + "T00:00:00Z");
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};
const fmtTime = (t: string | null | undefined) => (t ? String(t).slice(0, 5) : "");

// n business days (Mon–Fri) before an ISO date. Same rule as business_days_before() in the database.
function businessDaysBefore(iso: string, n: number) {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

// South African numbers: 082 123 4567 -> 27821234567
function smsNumber(raw: string | null | undefined) {
  let n = String(raw ?? "").replace(/\D/g, "");
  if (n.startsWith("0") && n.length === 10) n = "27" + n.slice(1);
  return n.length >= 11 && n.length <= 15 ? n : null;
}

/** One clean email address, or null (e.g. "Info@x.co.za / 082…" -> "info@x.co.za"). */
function cleanEmail(raw: string | null | undefined): string | null {
  const m = String(raw ?? "").trim().match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/);
  return m ? m[0].toLowerCase() : null;
}

/** Brevo's answer, in plain words where we know what it means (the full text is kept). */
function emailError(status: number, body: string) {
  let m = body;
  try { m = (JSON.parse(body) as { message?: string }).message ?? body; } catch { /* keep text */ }
  let hint = "";
  if (/sender/i.test(m)) hint = " – check the EMAIL_FROM secret is a sender you verified in Brevo (Senders, domains & IPs).";
  else if (/key|unauthori[sz]ed/i.test(m) || status === 401) hint = " – Brevo did not accept the API key (BREVO_API_KEY).";
  else if (/unrecognised IP|authorised_ips/i.test(m)) hint = " – in Brevo go to Security → Authorised IPs and switch off the IP blocking.";
  else if ([429, 500, 502, 503, 504].includes(status)) hint = " – Brevo (the email service) was busy for a moment. Nothing is wrong on our side: wait a minute and press send again.";
  else if (/not.*activated|suspend|blocked/i.test(m)) hint = " – the Brevo account needs attention: log in to Brevo and check the messages there.";
  return `Brevo ${status}: ${m}${hint}`.slice(0, 600);
}

type MailExtra = { cc?: string[]; attachment?: { name: string; content: string }[]; headers?: Record<string, string>; keepReplyTo?: boolean };
async function sendEmail(apiKey: string, from: { email: string; name: string }, to: { email: string; name: string }, replyTo: string | null, subject: string, html: string, extra: MailExtra = {}) {
  const toEmail = cleanEmail(to.email);
  if (!toEmail) return { ok: false, error: `Not a valid email address: "${String(to.email ?? "").slice(0, 80)}"` };
  const fromEmail = cleanEmail(from.email);
  if (!fromEmail) return { ok: false, error: "The EMAIL_FROM secret is not a valid email address – fix it in Supabase → Edge Functions → Secrets." };
  // Update 078: replies from applicants / learners go to the system's inbox address when it is set up.
  const inboxAddress = (await mailSettings()).inbox;
  const reply = (!extra.keepReplyTo && inboxAddress && toEmail.toLowerCase() !== inboxAddress.toLowerCase() ? inboxAddress : null) ?? cleanEmail(replyTo);
  const copyTo = await emailCopyTo();
  const bcc = copyTo && copyTo.toLowerCase() !== toEmail.toLowerCase() ? [{ email: copyTo }] : undefined;
  // Brevo is sometimes briefly overloaded (429 / 502 / 503 / 504, or the connection drops):
  // wait a moment and try again, up to 3 times, before giving up.
  const send = async (withReply: boolean) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await sendOnce(withReply);
        if (attempt >= 3 || ![429, 500, 502, 503, 504].includes(r.status)) return r;
        await r.text().catch(() => "");
      } catch (e) {
        if (attempt >= 3) throw e;
      }
      await new Promise((ok) => setTimeout(ok, attempt * 2000));
    }
  };
  const sendOnce = (withReply: boolean) => fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sender: { email: fromEmail, name: (from.name || "").trim().slice(0, 70) || undefined },
      to: [{ email: toEmail, name: (to.name || "").replace(/\s+/g, " ").trim().slice(0, 70) || undefined }],
      replyTo: withReply && reply ? { email: reply } : undefined,
      bcc,
      cc: extra.cc?.length ? extra.cc.map((email) => ({ email })) : undefined,
      attachment: extra.attachment?.length ? extra.attachment : undefined,
      headers: extra.headers && Object.keys(extra.headers).length ? extra.headers : undefined,
      subject: (subject || "Message").replace(/\s+/g, " ").trim().slice(0, 250),
      htmlContent: html,
    }),
  });
  try {
    let res = await send(true);
    // A bad reply-to address must never stop the email: try once more without it.
    if (res.status === 400 && reply) {
      const first = await res.text();
      res = await send(false);
      if (!res.ok) return { ok: false, error: emailError(res.status, await res.text() || first) };
    }
    if (!res.ok) return { ok: false, error: emailError(res.status, await res.text()) };
    const messageId = ((await res.json().catch(() => ({}))) as { messageId?: string }).messageId ?? null;
    await keepCopy(toEmail, (subject || "Message").replace(/\s+/g, " ").trim().slice(0, 250), html, messageId);
    return { ok: true, error: null, messageId };
  } catch (e) {
    return { ok: false, error: `Could not reach Brevo: ${(e as Error).message}`.slice(0, 300) };
  }
}

// ------------------------------------------------------------------
// A copy of every email sent: kept in the system (email_copies, update 075)
// and, when "email_copy_to" is set in the settings, sent as BCC.
// ------------------------------------------------------------------
let copyDb: ReturnType<typeof createClient> | null = null;
const copyClient = () => (copyDb ??= createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }));
let settingsCache: { copyTo: string | null; inbox: string | null; mailboxes: string[]; at: number } | null = null;
async function mailSettings() {
  if (settingsCache && Date.now() - settingsCache.at < 60_000) return settingsCache;
  let copyTo: string | null = null;
  let inbox: string | null = null;
  let mailboxes: string[] = [];
  try {
    const { data } = await copyClient().from("institution_settings").select("*").maybeSingle();
    const d = (data ?? {}) as { email_copy_to?: string; reply_inbox?: string; mailboxes?: string };
    copyTo = cleanEmail(d.email_copy_to ?? null);
    inbox = cleanEmail(d.reply_inbox ?? null);
    mailboxes = parseMailboxes(d.mailboxes);
  } catch { /* keep the defaults */ }
  settingsCache = { copyTo, inbox, mailboxes, at: Date.now() };
  return settingsCache;
}
/** "admin@x.co.za, info@x.co.za" -> ["admin@x.co.za", "info@x.co.za"] (update 080) */
function parseMailboxes(raw: string | null | undefined): string[] {
  return [...new Set(String(raw ?? "").split(/[,;\s]+/).map((x) => cleanEmail(x)?.toLowerCase()).filter(Boolean) as string[])];
}
async function emailCopyTo(): Promise<string | null> {
  return (await mailSettings()).copyTo;
}
async function keepCopy(to: string, subject: string, html: string, messageId: string | null) {
  try {
    await copyClient().from("email_copies").insert({ to_email: to, subject, html, message_id: messageId });
  } catch { /* before update 075 – nothing to keep */ }
}

/** Sends one SMS through Brevo. */
async function brevoSms(apiKey: string, sender: string, to: string, text: string) {
  try {
    const res = await fetch("https://api.brevo.com/v3/transactionalSMS/sms", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sender: sender.slice(0, 11), recipient: to, content: text.slice(0, 640), type: "transactional" }),
    });
    return { ok: res.ok, error: res.ok ? null : smsError(res.status, await res.text()) };
  } catch (e) {
    return { ok: false, error: (e as Error).message.slice(0, 300) };
  }
}

/** Brevo's answer, in plain words where we know what it means. */
function smsError(status: number, body: string) {
  if (status === 402 || /credit/i.test(body)) return "Not enough SMS credits in Brevo – buy SMS credits in Brevo.";
  if (/unrecognised IP|authorised_ips/i.test(body)) return "Brevo blocked the server's IP address. In Brevo go to Security → Authorised IPs and switch off the IP blocking.";
  if (status === 401) return "Brevo did not accept the API key.";
  if (/not yet activated|request activation/i.test(body)) return "SMS is not activated on your Brevo account yet. Ask Brevo support to activate SMS sending (Brevo → Help → Contact us), or switch the automatic SMS off under Communication → SMS. The email was still sent.";
  return `${status} ${body}`.slice(0, 500);
}

// Optional automatic SMS. Only used when SMS_SENDER is set and the matching switch is on
// (Communication -> SMS -> Automatic SMS).
async function sendSms(db: Db, apiKey: string, app: Record<string, any>, type: string, textIn: string) {
  const text = noBold(textIn);
  const sender = Deno.env.get("SMS_SENDER");
  const to = smsNumber(app.phone) ?? smsNumber(app.alternative_phone);
  if (!sender || !to) return;
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  const flag = type === "payment-reminder" ? "sms_payment_reminders" : type === "reminder" ? "sms_document_reminders"
    : type === "uniform_reminder" || type === "stationery_reminder" ? "sms_learner_reminders"
    : type === "birthday" ? "birthday_sms_enabled" : "sms_application_updates";
  if ((settings as Record<string, unknown> | null)?.[flag] === false) return;
  if (flag === "sms_learner_reminders" && (settings as Record<string, unknown> | null)?.[flag] !== true) return;
  const r = await brevoSms(apiKey, sender, to, text);
  await db.from("email_log").insert({
    application_id: app.id, student_id: app.student_id, email_type: `sms:${type}`, to_email: to,
    subject: text.slice(0, 120), success: r.ok, error: r.error,
  });
}

// ---------------------------------------------------------------------
// Optional automatic WhatsApp (update 066): the same applicant messages as the
// emails, sent through the WhatsApp Business (Meta Cloud) API. Nothing is sent
// until the secrets WHATSAPP_TOKEN and WHATSAPP_PHONE_ID are set in Supabase and
// the message templates below are approved by Meta. A WhatsApp problem never
// stops the email.
// ---------------------------------------------------------------------
const WHATSAPP_TEMPLATES: Record<string, string> = {
  submitted: "cns_application_received",
  under_review: "cns_application_review",
  provisionally_accepted: "cns_application_provisional",
  approved: "cns_application_approved",
  rejected: "cns_application_unsuccessful",
  enrolled: "cns_application_enrolled",
  reminder: "cns_documents_reminder",
  uniform_reminder: "cns_uniform_reminder",
  stationery_reminder: "cns_stationery_reminder",
  "payment-reminder": "cns_payment_reminder",
};

/** WhatsApp does not allow new lines, tabs or empty values in template fields. */
const waField = (v: unknown, fallback = "-") =>
  (String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || fallback).slice(0, 900);

function whatsappError(status: number, body: string) {
  let m = body;
  try { m = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? body; } catch { /* keep text */ }
  if (status === 401 || /access token/i.test(m)) return "WhatsApp did not accept the token (WHATSAPP_TOKEN) – it may have expired.";
  if (/template/i.test(m)) return `WhatsApp template problem – check the template is approved in Meta: ${m}`.slice(0, 500);
  return `${status} ${m}`.slice(0, 500);
}

async function sendWhatsApp(db: Db, app: Record<string, any>, type: string, fields: unknown[]) {
  const token = Deno.env.get("WHATSAPP_TOKEN");
  const phoneId = Deno.env.get("WHATSAPP_PHONE_ID");
  const template = WHATSAPP_TEMPLATES[type];
  const to = smsNumber(app.phone) ?? smsNumber(app.alternative_phone);
  if (!token || !phoneId || !template || !to) return;
  try {
    const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
    const flag = type === "reminder" ? "whatsapp_document_reminders"
      : type === "uniform_reminder" || type === "stationery_reminder" ? "whatsapp_learner_reminders"
      : type === "payment-reminder" ? "whatsapp_payment_reminders" : "whatsapp_application_updates";
    // Off until update 066 is run and the switch is on.
    if ((settings as Record<string, unknown> | null)?.[flag] !== true) return;
    if (app.student_id) {
      const { data: st } = await db.from("students").select("messages_paused").eq("id", app.student_id).maybeSingle();
      if ((st as { messages_paused?: boolean } | null)?.messages_paused) return;
    }
    const version = Deno.env.get("WHATSAPP_API_VERSION") || "v23.0";
    const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "template",
        template: {
          name: template, language: { code: Deno.env.get("WHATSAPP_LANGUAGE") || "en" },
          components: [{ type: "body", parameters: fields.map((f) => ({ type: "text", text: waField(f) })) }],
        },
      }),
    });
    const err = res.ok ? null : whatsappError(res.status, await res.text());
    await db.from("email_log").insert({
      application_id: app.id, student_id: app.student_id, email_type: `whatsapp:${type}`, to_email: to,
      subject: `WhatsApp: ${template}`, success: res.ok, error: err,
    });
  } catch (e) {
    await db.from("email_log").insert({
      application_id: app.id, student_id: app.student_id, email_type: `whatsapp:${type}`, to_email: to,
      subject: `WhatsApp: ${template}`, success: false, error: (e as Error).message.slice(0, 300),
    }).then(() => {}, () => {});
  }
}

async function loadContext(db: Db, app: Record<string, any>) {
  const [{ data: settings }, { data: qual }, { data: student }, { data: paid }, { data: files }, { data: docs }] = await Promise.all([
    db.from("institution_settings").select("*").maybeSingle(),
    app.qualification_id ? db.from("qualifications").select("*").eq("id", app.qualification_id).maybeSingle() : Promise.resolve({ data: null }),
    app.student_id ? db.from("students").select("student_number, group_id, letter_token, registration_date").eq("id", app.student_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("payments").select("amount").eq("application_id", app.id).eq("category", "registration_fee"),
    db.storage.from("application-files").list(app.id),
    db.from("onboarding_documents").select("*").eq("is_active", true).order("sort_order").order("title"),
  ]);
  const groupId = app.group_id ?? student?.group_id ?? null;
  const { data: rawGroup } = groupId ? await db.from("learner_groups").select("*").eq("id", groupId).maybeSingle() : { data: null };
  // Update 077: while a class's dates are on hold, applicants see "To be confirmed".
  const group = rawGroup?.dates_on_hold ? { ...rawGroup, start_date: null, end_date: null, orientation_date: null, orientation_time: null } : rawGroup;
  const fileNames: string[] = (files ?? []).map((f: { name: string }) => f.name);
  const lead = Number(settings?.onboarding_lead_business_days ?? 5);
  const deadline = group?.start_date ? businessDaysBefore(group.start_date, lead) : null;
  const toSign = (docs ?? []).filter((d: any) => d.requires_signature);
  const missing = toSign.filter((d: any) => !fileNames.some((n) => n.startsWith(`signed-${d.id}.`)));
  return { settings, qual, student, paid, fileNames, docs: docs ?? [], group, deadline, missing };
}

function docLinks(docs: any[], fileNames: string[]) {
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 14px">` +
    docs.map((d: any) => {
      const got = fileNames.some((n) => n.startsWith(`signed-${d.id}.`));
      const link = d.file_path ? `<a href="${esc(`${base}/storage/v1/object/public/institution-files/${d.file_path}`)}" style="color:${GREEN};font-weight:700">Download</a>` : `<span style="color:#64748b">available soon</span>`;
      const state = !d.requires_signature ? "for your information" : got ? `<span style="color:${GREEN}">✔ signed copy received</span>` : `<span style="color:#b91c1c">sign &amp; return</span>`;
      return `<tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0"><strong>${esc(d.title)}</strong>${d.description ? `<br><span style="color:#64748b;font-size:12px">${esc(d.description)}</span>` : ""}</td>
        <td style="padding:6px 0 6px 12px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">${link}<br><span style="font-size:12px">${state}</span></td></tr>`;
    }).join("") + `</table>`;
}

function classDetails(ctx: Awaited<ReturnType<typeof loadContext>>) {
  const g = ctx.group;
  const venue = g?.venue_address || ctx.settings?.physical_address;
  const tbc = "To be confirmed – we will let you know";
  const note = `<p style="margin:12px 0 0;padding:10px 12px;background:#fef9c3;border-radius:8px"><strong>Please note:</strong> your starting date and orientation date will be confirmed. We will let you know as soon as they are set.</p>`;
  if (!g) return `<p>Your class, starting date and orientation date will be confirmed. Our office will let you know, together with the venue.</p>`;
  return detailsTable([["Your class", [
    ["Class", g.name],
    ["Orientation", g.orientation_date ? `${fmtDate(g.orientation_date)}${g.orientation_time ? ` at ${fmtTime(g.orientation_time)}` : ""}` : tbc],
    ["Classes start", g.start_date ? fmtDate(g.start_date) : tbc],
    ["Class days", g.class_days],
    ["Class times", g.class_start_time ? `${fmtTime(g.class_start_time)}${g.class_end_time ? ` – ${fmtTime(g.class_end_time)}` : ""}` : null],
    ["Venue", venue],
  ]]]) + (!g.start_date || !g.orientation_date ? note : "");
}


// ------------------------------------------------------------------
// Tuition payment reminders (monthly plans): only on the day the payment
// window opens (25th) and on the last day to pay (7th) – only for a
// month that is not yet fully paid in the system.
// ------------------------------------------------------------------
const addDays = (iso: string, n: number) => {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------------------------------------------------------------------
// Festive top for season's greetings (like the birthday email): Christmas, Santa, New Year or both.
const GREETING_THEMES: Record<string, { emoji: string; title: string; colour: string; bg: string }> = {
  festive: { emoji: "🎄🎅🎆", title: "Merry Christmas & Happy New Year", colour: "#b91c1c", bg: "#fef2f2" },
  christmas: { emoji: "🎄🎁⭐", title: "Merry Christmas", colour: "#b91c1c", bg: "#fef2f2" },
  santa: { emoji: "🎅🦌🛷", title: "Ho Ho Ho! Merry Christmas", colour: "#b91c1c", bg: "#fef2f2" },
  newyear: { emoji: "🎆🥂✨", title: "Happy New Year", colour: GREEN, bg: "#fefce8" },
};
/** Greeting emails end with the team, not one person: "Kind regards, Christ Nursing Solution Team". */
function teamSignOff(institution: string, contact = "") {
  return `<p style="margin-top:20px;color:#334155;font-size:14px">Kind regards,<br><strong>${esc(institution.replace(/\s+academy$/i, ""))} Team</strong>${contact ? `<br><span style="color:#64748b;font-size:13px">${contact}</span>` : ""}</p>`;
}
function greetingTop(themeKey: string, who: string) {
  const theme = GREETING_THEMES[themeKey];
  return theme ? `<div style="background:${theme.bg};border-radius:12px;padding:18px 12px;margin:0 0 18px;text-align:center">
      <p style="font-size:44px;line-height:1.2;margin:0">${theme.emoji}</p>
      <p style="font-size:24px;font-weight:700;color:${theme.colour};margin:8px 0 0">${esc(theme.title)}${who ? `, ${esc(who)}` : ""}!</p></div>` : "";
}

// Greeting emails scheduled on Communication → New (update 138), sent by the daily 08:00 job.
async function sendScheduledGreetings(db: Db, apiKey: string, fromEmail: string, logoUrl: string | null, today: string) {
  const out: string[] = [];
  const { data: jobs, error } = await db.from("scheduled_greetings").select("*").eq("status", "pending").lte("send_on", today);
  if (error || !jobs?.length) return out;
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
  const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map((x: string) => esc(x)).join(" · ");
  const ours = (await mailSettings()).mailboxes;
  for (const job of jobs as any[]) {
    // Claim the job first so it can never go out twice.
    const { data: claimed } = await db.from("scheduled_greetings").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", job.id).eq("status", "pending").select("id");
    if (!claimed?.length) continue;
    const { data: learners } = await db.from("students").select("id, first_names, surname, email, user_id").in("status", ["active", "pending"]);
    const list = ((learners ?? []) as any[]).filter((l) => l.email && (job.audience !== "portal" || l.user_id));
    const wanted = String(job.from_email ?? "").trim().toLowerCase();
    const sender = wanted && ours.includes(wanted) ? wanted : fromEmail;
    let sent = 0, failed = 0;
    for (let i = 0; i < list.length; i += 8) {
      await Promise.all(list.slice(i, i + 8).map(async (l) => {
        const first = String(l.first_names ?? "").trim().split(/\s+/)[0] || "";
        const top = greetingTop(String(job.theme ?? ""), first);
        const text = top ? String(job.body) : `Dear ${first}\n\n${job.body}`;
        const signoff = teamSignOff(institution, contact);
        const html = layout(institution, logoUrl, `${top}<div style="white-space:pre-wrap">${boldHtml(esc(text))}</div>${signoff}`, esc(institution));
        const r = await sendEmail(apiKey, { email: sender, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: l.email, name: `${l.first_names ?? ""} ${l.surname ?? ""}`.trim() },
          sender !== fromEmail ? sender : (settings?.contact_email ?? null), job.subject, html, sender !== fromEmail ? { keepReplyTo: true } : {});
        await db.from("email_log").insert({ application_id: null, student_id: l.id, email_type: "greeting", to_email: l.email, subject: job.subject, success: r.ok, error: r.error });
        if (r.ok) sent++; else failed++;
      }));
    }
    await db.from("scheduled_greetings").update({ sent_count: sent, failed_count: failed }).eq("id", job.id);
    out.push(`${job.subject}: ${sent} sent, ${failed} failed`);
  }
  return out;
}

// Birthday wishes (migration 035): learners and staff whose birthday is today,
// plus one email to the office with today's list.
// ---------------------------------------------------------------------
/** Date of birth from a South African ID number (YYMMDD...). */
function dobFromId(id: string | null | undefined): string | null {
  const d = String(id ?? "").replace(/\s/g, "");
  if (!/^\d{13}$/.test(d)) return null;
  const yy = Number(d.slice(0, 2)), mm = d.slice(2, 4), dd = d.slice(4, 6);
  if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return null;
  const year = 2000 + yy > new Date().getFullYear() ? 1900 + yy : 2000 + yy;
  return `${year}-${mm}-${dd}`;
}

/** Learners whose automatic messages are paused (update 055). Empty if that update has not been run. */
async function pausedLearners(db: Db): Promise<Set<string>> {
  const { data, error } = await db.from("students").select("id").eq("messages_paused", true);
  return new Set(error ? [] : ((data ?? []) as { id: string }[]).map((r) => r.id));
}

/** Learners whose school fees are not due yet (update 139) – no payment reminders until the office confirms. */
async function feesNotDue(db: Db): Promise<Set<string>> {
  const { data, error } = await db.from("students").select("id").eq("fees_not_due", true);
  return new Set(error ? [] : ((data ?? []) as { id: string }[]).map((r) => r.id));
}

/**
 * Academy bursary (update 144): the academy pays these learners' studies – no payment reminders.
 * Not when the learner's payment plan is for their OTHER course (update 150): the academy pays course 1,
 * the learner pays course 2 monthly – they still get the reminders for course 2.
 */
async function academyFunded(db: Db): Promise<Set<string>> {
  const { data, error } = await db.from("students").select("id, qualification_id").eq("academy_funded", true);
  if (error) return new Set();
  const rows = (data ?? []) as { id: string; qualification_id: string | null }[];
  const other = await planForOtherCourse(db, rows);
  return new Set(rows.filter((r) => !other.has(r.id)).map((r) => r.id));
}
/** Learners whose payment plan is for a course other than their main course (update 150). */
async function planForOtherCourse(db: Db, rows: { id: string; qualification_id: string | null }[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const { data, error } = await db.from("student_fee_plans").select("student_id, qualification_id").in("student_id", rows.map((r) => r.id));
  if (error) return new Set(); // update 150 not run yet
  const main = new Map(rows.map((r) => [r.id, r.qualification_id]));
  return new Set(((data ?? []) as { student_id: string; qualification_id: string | null }[])
    .filter((p) => p.qualification_id && p.qualification_id !== main.get(p.student_id)).map((p) => p.student_id));
}

async function sendBirthdayWishes(db: Db, apiKey: string, fromEmail: string, logoUrl: string | null, today: string) {
  const out = { sent: 0, failed: 0, people: [] as string[] };
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  if (!settings || settings.birthday_wishes_enabled === undefined || settings.birthday_wishes_enabled === false) return out;
  const institution: string = settings.institution_name || "Christ Nursing Solution Academy";
  const md = today.slice(5);
  const year = Number(today.slice(0, 4));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  // 29 February birthdays are celebrated on 28 February in other years.
  const isToday = (dob: string | null) => Boolean(dob) && (dob!.slice(5) === md || (!leap && md === "02-28" && dob!.slice(5) === "02-29"));

  const people: { kind: "learner" | "staff"; id: string; first_names: string; surname: string; email: string | null; phone: string | null; alternative_phone?: string | null; detail: string | null }[] = [];
  const { data: students } = await db.from("students")
    .select("id, first_names, surname, email, phone, alternative_phone, date_of_birth, id_number, status, student_number")
    .in("status", ["pending", "active"]);
  const paused = await pausedLearners(db);
  for (const st of students ?? []) {
    if (paused.has(st.id)) continue;
    if (isToday(st.date_of_birth ?? dobFromId(st.id_number))) people.push({ kind: "learner", id: st.id, first_names: st.first_names, surname: st.surname, email: st.email, phone: st.phone, alternative_phone: st.alternative_phone, detail: st.student_number });
  }
  if (settings.birthday_wishes_staff !== false) {
    const { data: staff } = await db.from("staff_members").select("id, first_names, surname, email, phone, date_of_birth, id_number, job_title").eq("is_active", true);
    for (const m of staff ?? []) {
      if (isToday(m.date_of_birth ?? dobFromId(m.id_number))) people.push({ kind: "staff", id: m.id, first_names: m.first_names, surname: m.surname, email: m.email, phone: m.phone, detail: m.job_title });
    }
  }
  if (!people.length) return out;

  const from = { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution };
  const custom = String(settings.birthday_message ?? "").trim();
  for (const p of people) {
    out.people.push(`${p.first_names} ${p.surname} (${p.kind === "learner" ? "learner" : "staff"})`);
    const message = custom
      ? boldHtml(esc(custom.replace(/\{name\}/g, p.first_names))).replace(/\n/g, "<br>")
      : p.kind === "learner"
        ? `Everyone at ${esc(institution)} wishes you a very happy birthday! We hope your day is filled with joy, and that the year ahead brings you health, happiness and success in your studies.`
        : `Everyone at ${esc(institution)} wishes you a very happy birthday! Thank you for all you do for our learners – we hope you have a wonderful day and a great year ahead.`;
    // Once a day per person: the log key is their email address, or a marker for people without one.
    const key = p.email || `no-email:${p.id}`;
    const { data: already } = await db.from("email_log").select("id").eq("email_type", "birthday").eq("to_email", key)
      .gte("created_at", `${today}T00:00:00Z`).limit(1);
    if (already?.length) continue;
    const subject = `Happy birthday, ${p.first_names}! 🎂`;
    let r: { ok: boolean; error: string | null } = { ok: false, error: "No email address" };
    if (p.email) {
      const html = layout(institution, logoUrl, `<p style="font-size:40px;margin:0;text-align:center">🎂🎉</p>
        <p style="text-align:center;font-size:22px;font-weight:700;color:${GREEN};margin:8px 0 18px">Happy birthday, ${esc(p.first_names)}!</p>
        <p>${message}</p>
        <p>Warm wishes,<br><strong>${esc(institution)}</strong></p>`, `${esc(institution)} · birthday wishes`);
      r = await sendEmail(apiKey, from, { email: p.email, name: `${p.first_names} ${p.surname}` }, settings.contact_email ?? null, subject, html);
      if (r.ok) out.sent++; else out.failed++;
    }
    await db.from("email_log").insert({ application_id: null, student_id: p.kind === "learner" ? p.id : null, email_type: "birthday", to_email: key, subject, success: r.ok, error: r.error });
    await sendSms(db, apiKey, { id: null, student_id: p.kind === "learner" ? p.id : null, phone: p.phone, alternative_phone: p.alternative_phone ?? null }, "birthday",
      custom ? `${institution}: ${custom.replace(/\{name\}/g, p.first_names)}` : `${institution}: Happy birthday, ${p.first_names}! Wishing you a wonderful day and a great year ahead.`);
  }

  // One email to the office with today's birthdays, so staff can wish them too.
  if (settings.contact_email) {
    const { data: already } = await db.from("email_log").select("id").eq("email_type", "birthday-list")
      .gte("created_at", `${today}T00:00:00Z`).limit(1);
    if (!already?.length) {
      const subject = `🎂 Today's birthdays (${people.length})`;
      const rows = people.map((p) => `<li style="margin:4px 0"><strong>${esc(p.first_names)} ${esc(p.surname)}</strong> – ${p.kind === "learner" ? "learner" : "staff"}${p.detail ? ` (${esc(p.detail)})` : ""}${p.email ? "" : " – <em>no email address, please wish them in person</em>"}</li>`).join("");
      const html = layout(institution, logoUrl, `<p>Good morning,</p><p>It is the birthday of:</p><ul style="padding-left:20px">${rows}</ul>
        <p>${people.some((p) => p.email) ? "A birthday email was sent automatically to those with an email address." : ""} Please wish them a happy birthday! 🎉</p>`,
        `${esc(institution)} · daily birthday list`);
      const r = await sendEmail(apiKey, from, { email: settings.contact_email, name: institution }, null, subject, html);
      await db.from("email_log").insert({ application_id: null, student_id: null, email_type: "birthday-list", to_email: settings.contact_email, subject, success: r.ok, error: r.error });
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// Monthly report for Management (last month's numbers)
// ---------------------------------------------------------------------
async function sendMonthlyReport(db: Db, apiKey: string, fromEmail: string, siteUrl: string, logoUrl: string | null, today: string) {
  const [y, m] = today.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);   // 1st of last month
  const end = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);     // 1st of this month
  const monthName = new Date(start + "T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
  const count = async (q: any) => { const { count: c } = await q; return c ?? 0; };
  const rows = async (q: any) => { const { data } = await q; return (data ?? []) as any[]; };

  // Learners and admissions
  const newLearners = await count(db.from("students").select("id", { count: "exact", head: true }).gte("registration_date", start).lt("registration_date", end));
  const current = await count(db.from("students").select("id", { count: "exact", head: true }).in("status", ["active", "pending"]));
  const apps = await rows(db.from("applications").select("status").gte("created_at", start).lt("created_at", end));
  const enrolled = apps.filter((a) => a.status === "enrolled").length;
  // Attendance (excused not counted)
  const att = (await rows(db.from("attendance").select("status, class_sessions!inner(session_date)")
    .gte("class_sessions.session_date", start).lt("class_sessions.session_date", end).limit(20000))).filter((a) => a.status !== "excused");
  const attRate = att.length ? Math.round((att.filter((a) => a.status === "present" || a.status === "late").length / att.length) * 100) : null;
  // Results
  const res = (await rows(db.from("assessment_results").select("outcome, assessments!inner(assessment_date, published)")
    .gte("assessments.assessment_date", start).lt("assessments.assessment_date", end).limit(20000))).filter((r) => r.outcome && r.assessments?.published);
  const passRate = res.length ? Math.round((res.filter((r) => r.outcome === "competent").length / res.length) * 100) : null;
  // Money
  const pays = await rows(db.from("payments").select("amount, category").gte("payment_date", start).lt("payment_date", end).limit(20000));
  const received = pays.reduce((t, p) => t + Number(p.amount), 0);
  let arrearsCount = 0;
  let arrearsTotal = 0;
  const plans = await rows(db.from("student_fee_plans").select("student_id, students(status)"));
  for (const plan of plans) {
    if (!["pending", "active"].includes(plan.students?.status)) continue;
    const { data: sched } = await db.rpc("student_fee_schedule", { _student_id: plan.student_id });
    const overdue = ((sched ?? []) as any[]).filter((r) => r.status === "overdue").reduce((t, r) => t + Number(r.balance), 0);
    if (overdue > 0) { arrearsCount++; arrearsTotal += overdue; }
  }
  // Practical training (if switched on)
  const logs = await rows(db.from("logbook_entries").select("hours, status, entry_date").gte("entry_date", start).lt("entry_date", end));
  const hours = logs.filter((l) => l.status === "approved").reduce((t, l) => t + Number(l.hours), 0);
  const waiting = await count(db.from("logbook_entries").select("id", { count: "exact", head: true }).eq("status", "pending"));
  // Uniform sales (if switched on)
  const uni = (await rows(db.from("uniform_orders").select("quantity, total, status").gte("created_at", start).lt("created_at", end))).filter((u) => u.status !== "cancelled");
  // Low stock (if inventory is switched on)
  const items = await rows(db.from("inventory_items").select("id, name, unit, reorder_level").eq("active", true).gt("reorder_level", 0));
  const stock = await rows(db.from("inventory_stock").select("item_id, quantity"));
  const low = items.map((it) => ({ ...it, on: stock.filter((s) => s.item_id === it.id).reduce((t, s) => t + Number(s.quantity), 0) }))
    .filter((it) => it.on <= it.reorder_level);

  const n = (v: number) => v.toLocaleString("en-ZA");
  const table = detailsTable([
    ["Learners", [["New learners registered", n(newLearners)], ["Current learners (active and pending)", n(current)]]],
    ["Admissions", [["Applications received", n(apps.length)], ["Of these, enrolled", apps.length ? `${n(enrolled)} (${Math.round((enrolled / apps.length) * 100)}%)` : "0"]]],
    ["Classes", [["Attendance (present or late)", attRate === null ? "No classes marked" : `${attRate}% of ${n(att.length)} marks`],
      ["Pass rate (competent)", passRate === null ? "No published results" : `${passRate}% of ${n(res.length)} results`]]],
    ["Practical training", [["Approved logbook hours", `${Math.round(hours * 10) / 10} hours`], ["Logbook entries waiting for approval", n(waiting)]]],
    ["Finance", [["Money received", rand(received)], ["Uniform sales", `${rand(uni.reduce((t, u) => t + Number(u.total), 0))} (${n(uni.reduce((t, u) => t + Number(u.quantity), 0))} items)`],
      ["Learners in arrears (right now)", arrearsCount ? `${n(arrearsCount)} – ${rand(arrearsTotal)} overdue` : "None"]]],
    ["Stock running low", low.length ? low.slice(0, 15).map((it) => ["", `${it.name}: ${it.on} ${it.unit} left (re-order at ${it.reorder_level})`] as [string, unknown]) : [["", "Nothing is below its re-order level."]]],
  ]);
  const subject = `${institution} – monthly report for ${monthName}`;
  const html = layout(institution, logoUrl, `<p>Good morning,</p>
    <p>Here is the summary for <strong>${esc(monthName)}</strong>.</p>${table}
    ${siteUrl ? `<p>Open the full reports, with charts and Excel downloads:</p>${button(`${siteUrl}/reports`, "Open Reports & Analytics")}` : ""}`,
    `${esc(institution)} · sent automatically on the 1st of every month to Management`);

  const { data: mgmt } = await db.from("user_roles").select("user_id").eq("role", "super_admin");
  const ids = (mgmt ?? []).map((r: { user_id: string }) => r.user_id);
  const { data: people } = ids.length ? await db.from("profiles").select("full_name, email").in("id", ids) : { data: [] };
  const out = { month: monthName, sent: 0, failed: 0, details: [] as string[] };
  for (const p of (people ?? []) as { full_name: string | null; email: string | null }[]) {
    if (!p.email) continue;
    const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
      { email: p.email, name: p.full_name || "Management" }, settings?.contact_email ?? null, subject, html);
    if (r.ok) out.sent++; else { out.failed++; out.details.push(r.error ?? "failed"); }
  }
  return out;
}

// Payment reminder wording (update 129): Management can write their own text.
// {name} {amount} {month_fee} {overdue} {opens} {due} {reference} {late_fee} {student_number} are filled in.
type ReminderWords = { subject?: string; text?: string };
function fillReminder(t: string, v: Record<string, string>) {
  return t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
}
/** Bold copied in (**like this**, from the paste in the office screens) stays bold in the email. Use AFTER esc(). */
const boldHtml = (h: string) => h.replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, "<strong>$1</strong>");
/** Plain text (SMS, WhatsApp): no ** marks. */
const noBold = (t: string) => t.replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, "$1");
const textToHtml = (t: string) => t.trim().split(/\n{2,}/).map((para) => `<p>${boldHtml(esc(para)).replace(/\n/g, "<br>")}</p>`).join("");

/** The payment reminder email (automatic or sent by the office): own wording, the amounts table, bank details. */
/** The learner's class has not started yet (start date in the future): no school fees are due, so no payment reminder. */
async function notStartedYet(db: Db, st: { group_id?: string | null }) {
  if (!st.group_id) return false;
  const { data: g } = await db.from("learner_groups").select("start_date").eq("id", st.group_id).maybeSingle();
  const start = (g as { start_date?: string | null } | null)?.start_date;
  return !!start && String(start).slice(0, 10) > new Date().toISOString().slice(0, 10);
}

/** Every school fees payment with the date paid and the months it went to (update 140), newest last. */
type PayHist = { date: string; amount: number; reference: string | null; months: { instalment: number | null; month_start: string | null; allocated: number; due: string | null; onTime: boolean | null }[] };
async function paymentHistory(db: Db, studentId: string, schedule: any[]): Promise<PayHist[]> {
  const dueOf = new Map(schedule.map((x) => [Number(x.instalment), String(x.due_date ?? "").slice(0, 10)]));
  const { data, error } = await db.rpc("student_payment_allocation", { _student_id: studentId });
  if (!error && data) {
    const by = new Map<string, PayHist>();
    for (const a of data as any[]) {
      const k = String(a.payment_id);
      const h = by.get(k) ?? { date: String(a.payment_date).slice(0, 10), amount: Number(a.payment_amount), reference: a.reference ?? null, months: [] };
      const due = a.instalment != null ? dueOf.get(Number(a.instalment)) ?? null : null;
      h.months.push({ instalment: a.instalment ?? null, month_start: a.month_start ?? null, allocated: Number(a.allocated), due, onTime: due ? h.date <= due : null });
      by.set(k, h);
    }
    return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  // Update 140 not run yet: just the payments.
  const { data: pays } = await db.from("payments").select("payment_date, amount, reference").eq("student_id", studentId).eq("category", "tuition").order("payment_date");
  return ((pays ?? []) as any[]).map((p) => ({ date: String(p.payment_date).slice(0, 10), amount: Number(p.amount), reference: p.reference ?? null, months: [] }));
}
const monthWord = (iso: string | null) => iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : "";
/** "Month 2 (Aug 2026) R 400,00 – on time" for each month a payment went to. */
function histFor(h: PayHist, monthly: boolean) {
  if (!h.months.length) return "";
  return h.months.map((m) => m.instalment == null ? `${rand(m.allocated)} in credit`
    : `${monthly ? `${monthWord(m.month_start)} (month ${m.instalment})` : "Tuition fee"} ${rand(m.allocated)}${m.onTime === null ? "" : m.onTime ? " – on time" : " – paid late"}`).join("; ");
}
function historyHtml(hist: PayHist[], monthly: boolean) {
  if (!hist.length) return "";
  const td = 'style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;vertical-align:top"';
  const tdr = 'style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;text-align:right;white-space:nowrap;vertical-align:top"';
  return `<h3 style="margin:22px 0 6px;color:#0A4502;font-size:16px">Payments we received from you</h3>
    <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0">
      <tr style="background:#0A4502;color:#fff"><th align="left" style="padding:7px 8px;font-size:12px">Date paid</th><th align="right" style="padding:7px 8px;font-size:12px">Amount</th><th align="left" style="padding:7px 8px;font-size:12px">Paid for</th></tr>
      ${hist.map((h) => `<tr><td ${td}>${esc(fmtDate(h.date))}${h.reference ? `<br><span style="color:#64748b;font-size:11px">${esc(h.reference)}</span>` : ""}</td><td ${tdr}><strong>${rand(h.amount)}</strong></td><td ${td}>${esc(histFor(h, monthly))}</td></tr>`).join("")}
      <tr style="background:#f0fdf4"><td ${td}><strong>Total paid</strong></td><td ${tdr}><strong>${rand(hist.reduce((n, h) => n + h.amount, 0))}</strong></td><td ${td}></td></tr>
    </table>`;
}

/**
 * School fees statement as a PDF (attached to payment reminders). Made with pdf-lib; if the library
 * cannot be loaded the reminder email still goes, just without the PDF.
 */
async function statementPdf(o: { institution: string; logoUrl: string | null; settings: any; st: any; schedule: any[]; overdue: number; total: number; next: any; monthly: boolean; history?: PayHist[];
  /** "Fees up to date" invoice: every month with Paid / Paid in advance / Next payment, outstanding R 0. */ paid?: { invoiceNo?: string | null } }) {
  try {
    const { PDFDocument, StandardFonts, rgb } = await import("npm:pdf-lib@1.17.1");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    let page = doc.addPage([595.28, 841.89]); // A4
    const W = 595.28, M = 40;
    const green = rgb(10 / 255, 69 / 255, 2 / 255), gold = rgb(224 / 255, 194 / 255, 0), grey = rgb(0.4, 0.45, 0.5), red = rgb(0.72, 0.11, 0.11), black = rgb(0.1, 0.1, 0.12);
    // Only characters the standard PDF font can draw.
    const clean = (t: unknown) => String(t ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
    const text = (t: unknown, x: number, y: number, size = 10, f = font, color = black) => page.drawText(clean(t), { x, y, size, font: f, color });
    const right = (t: unknown, x: number, y: number, size = 10, f = font, color = black) => { const c = clean(t); page.drawText(c, { x: x - f.widthOfTextAtSize(c, size), y, size, font: f, color }); };
    const short = (iso: string | null | undefined) => iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "";
    const month = (iso: string) => new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

    // Letterhead
    page.drawRectangle({ x: 0, y: 826, width: W, height: 16, color: green });
    page.drawRectangle({ x: 0, y: 822, width: W, height: 4, color: gold });
    let x0 = M;
    if (o.logoUrl) {
      try {
        const bytes = new Uint8Array(await (await fetch(o.logoUrl)).arrayBuffer());
        const img = /\.jpe?g($|\?)/i.test(o.logoUrl) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
        page.drawImage(img, { x: M, y: 745, width: 62, height: 62 });
        x0 = M + 74;
      } catch { /* no logo */ }
    }
    text(o.institution.toUpperCase(), x0, 785, 15, bold, green);
    const contact = [o.settings?.contact_phone ? `T ${o.settings.contact_phone}` : "", o.settings?.contact_email ? `E ${o.settings.contact_email}` : ""].filter(Boolean).join("   ");
    if (contact) text(contact, x0, 768, 9, font, grey);
    if (o.settings?.physical_address) text(String(o.settings.physical_address).replace(/\s*\n\s*/g, ", "), x0, 756, 9, font, grey);
    page.drawRectangle({ x: M, y: 735, width: W - 2 * M, height: 1.5, color: green });

    text(o.paid ? "INVOICE - SCHOOL FEES UP TO DATE" : "SCHOOL FEES STATEMENT", M, 708, 14, bold, green);
    if (o.paid?.invoiceNo) right(`Invoice ${o.paid.invoiceNo}`, W - M, 692, 9, font, grey);
    right(`Date: ${short(new Date().toISOString())}`, W - M, 708, 10);
    text(`${o.st.first_names ?? ""} ${o.st.surname ?? ""}`, M, 688, 11, bold);
    text(`Student number: ${o.st.student_number ?? ""}    Payment reference: ${payRef(o.st)}`, M, 673, 10, font, grey);

    // Table
    const cols = [M, 300, 375, 445, W - M]; // month | fee | late fee | paid | owing (right edges for numbers)
    let y = 640;
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 22, color: green });
    const white = rgb(1, 1, 1);
    text("Month", M + 6, y, 10, bold, white);
    right("School fee", cols[1] + 20, y, 10, bold, white); right("Late fee", cols[2] + 20, y, 10, bold, white);
    right("Paid", cols[3] + 20, y, 10, bold, white); right("Still owing", cols[4] - 6, y, 10, bold, white);
    y -= 26;
    const late = o.schedule.filter((x) => x.status === "overdue" && Number(x.balance) > 0);
    const todayIso = new Date().toISOString().slice(0, 10);
    const rows = o.paid ? o.schedule.map((x) => ({ x, now: x === o.next }))
      : [...late.map((x) => ({ x, now: false })), ...(o.next && !late.includes(o.next) ? [{ x: o.next, now: true }] : [])];
    for (const { x, now } of rows) {
      if (o.paid && y < 120) { page = doc.addPage([595.28, 841.89]); y = 790; }
      text(o.monthly ? `School fees for ${month(x.window_opens)} (month ${x.instalment})` : "Tuition fee", M + 6, y, 10);
      if (o.paid) {
        const done = Number(x.balance) <= 0;
        const ahead = done && String(x.window_opens).slice(0, 10) > todayIso;
        text(done ? (ahead ? "Paid in advance - thank you" : "Paid - thank you") : now ? `Next payment - pay ${short(x.window_opens)} to ${short(x.due_date)}` : "Not due yet",
          M + 6, y - 12, 8.5, done ? bold : font, done ? green : grey);
      } else
      text(now ? `Pay by ${short(x.due_date)}` : `Was due ${short(x.due_date)} - late`, M + 6, y - 12, 8.5, font, now ? grey : red);
      right(rand(Number(x.amount)), cols[1] + 20, y, 10);
      right(Number(x.penalty) > 0 ? rand(Number(x.penalty)) : "-", cols[2] + 20, y, 10, font, Number(x.penalty) > 0 ? red : black);
      right(Number(x.paid) > 0 ? rand(Number(x.paid)) : "-", cols[3] + 20, y, 10);
      right(rand(Number(x.balance)), cols[4] - 6, y, 10, bold);
      page.drawLine({ start: { x: M, y: y - 18 }, end: { x: W - M, y: y - 18 }, thickness: 0.5, color: rgb(0.85, 0.87, 0.9) });
      y -= 32;
      if (!o.paid && y < 200) break;
    }
    const lateFees = late.reduce((n, x) => n + Number(x.penalty), 0);
    y -= 4;
    if (o.overdue > 0) {
      text("Outstanding (late months, incl. late fees)", M + 6, y, 10, bold); right(rand(o.overdue), cols[4] - 6, y, 10, bold, red); y -= 16;
      if (lateFees > 0) { text("Of which late fees", M + 6, y, 9.5, font, grey); right(rand(lateFees), cols[4] - 6, y, 9.5, font, grey); y -= 16; }
    }
    if (o.paid && y < 200) { page = doc.addPage([595.28, 841.89]); y = 790; }
    page.drawRectangle({ x: M, y: y - 7, width: W - 2 * M, height: 22, color: rgb(0.93, 0.99, 0.95) });
    if (o.paid) {
      text("OUTSTANDING TODAY", M + 6, y, 11, bold, green); right(rand(0), cols[4] - 6, y, 11, bold, green);
      if (o.next) { y -= 18; text(`Next payment: ${rand(Number(o.next.balance))} - pay ${short(o.next.window_opens)} to ${short(o.next.due_date)}`, M + 6, y, 10); }
    } else {
    text("TOTAL TO PAY NOW", M + 6, y, 11, bold, green); right(rand(o.total), cols[4] - 6, y, 11, bold, green);
    }
    y -= 40;

    // Payments received: the date of each payment and the months it went to.
    const hist = o.history ?? [];
    if (hist.length) {
      if (y < 160) { page = doc.addPage([595.28, 841.89]); y = 790; }
      text("PAYMENTS RECEIVED", M, y, 11, bold, green); y -= 20;
      page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 20, color: green });
      text("Date paid", M + 6, y, 9.5, bold, white); right("Amount", 200, y, 9.5, bold, white); text("Paid for", 215, y, 9.5, bold, white);
      y -= 22;
      for (const h of hist) {
        const parts = histFor(h, o.monthly).split("; ").filter(Boolean);
        const need = Math.max(1, parts.length) * 12 + 8;
        if (y - need < 60) { page = doc.addPage([595.28, 841.89]); y = 790; }
        text(short(h.date), M + 6, y, 9.5);
        if (h.reference) text(String(h.reference).slice(0, 28), M + 6, y - 11, 7.5, font, grey);
        right(rand(h.amount), 200, y, 9.5, bold);
        let yy = y;
        for (const p of parts.length ? parts : [""]) { text(p.slice(0, 70), 215, yy, 8.5, font, /paid late/.test(p) ? red : black); yy -= 12; }
        const bottom = Math.min(yy + 12, y - (h.reference ? 13 : 0)) - 6;   // under the last line of this payment
        page.drawLine({ start: { x: M, y: bottom }, end: { x: W - M, y: bottom }, thickness: 0.5, color: rgb(0.85, 0.87, 0.9) });
        y = bottom - 14;
      }
      text("Total paid", M + 6, y - 4, 10, bold); right(rand(hist.reduce((n, h) => n + h.amount, 0)), 200, y - 4, 10, bold, green);
      y -= 30;
      if (y < 140) { page = doc.addPage([595.28, 841.89]); y = 790; }
    }

    // Bank details
    if (o.settings?.account_number) {
      text("Bank details", M, y, 11, bold, green); y -= 16;
      for (const [k, v] of [["Bank", o.settings.bank_name], ["Account name", o.settings.account_name], ["Account number", o.settings.account_number], ["Branch code", o.settings.branch_code], ["Reference", `${payRef(o.st)} (your name and surname)`]] as [string, unknown][]) {
        if (!v) continue;
        text(`${k}:`, M, y, 10, font, grey); text(v, M + 110, y, 10, k === "Reference" ? bold : font); y -= 14;
      }
      y -= 10;
    }
    if (o.next) { text(`${short(o.next.due_date)} is the last day to pay to keep your school fees up to date.`, M, y, 10); y -= 14; }
    text("Already paid? Please send your proof of payment directly to our office.", M, y, 10, bold); y -= 14;
    text("Fees and payments are handled only at the admin desk - please do not ask your facilitator about fees.", M, y, 9, font, grey);

    page.drawRectangle({ x: 0, y: 0, width: W, height: 24, color: green });
    text(`${o.institution}${o.settings?.physical_address ? " | " + String(o.settings.physical_address).replace(/\s*\n\s*/g, ", ") : ""}`, M, 8, 8, font, white);
    const bytes = await doc.save();
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const name = `${o.paid ? "Invoice - school fees up to date" : "School fees statement"} ${String(o.st.student_number ?? "")} ${payRef(o.st)}.pdf`.replace(/[^\w.\- ]+/g, "_");
    return { name, content: btoa(bin) };
  } catch (e) {
    console.error("statement PDF failed", e);
    return null;
  }
}

/** The "View my account" button in payment reminders – off until the student portal is launched; set to true then. */
const SHOW_ACCOUNT_BUTTON = false;

/** The late months in one line, for SMS and WhatsApp: "Oct 2026 R 830,00 (late fee R 330,00); Nov 2026 R 1 330,00 (late fee R 330,00)". */
function owingLine(schedule: any[] | undefined, exceptInstalment?: number) {
  const late = (schedule ?? []).filter((x) => x.status === "overdue" && Number(x.balance) > 0 && x.instalment !== exceptInstalment);
  return late.map((x) => {
    const m = new Date(String(x.window_opens).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-ZA", { month: "short", year: "numeric", timeZone: "Africa/Johannesburg" });
    return `${m} ${rand(Number(x.balance))}${Number(x.penalty) > 0 ? ` (late fee ${rand(Number(x.penalty))})` : ""}`;
  }).join("; ");
}

/** Payment reminder on WhatsApp (template cns_payment_reminder, approved in Meta) – only when switched on. */
async function paymentWhatsApp(db: Db, st: any, schedule: any[], overdue: number, total: number, next: any) {
  const lines = owingLine(schedule, next?.instalment);
  await sendWhatsApp(db, { id: null, student_id: st.id, phone: st.phone, alternative_phone: st.alternative_phone }, "payment-reminder", [
    String(st.first_names ?? "").trim().split(/\s+/)[0] || "learner",
    overdue > 0 ? `${rand(overdue)} (${lines})` : "none – thank you",
    rand(total),
    next ? fmtDate(next.due_date) : "as soon as possible",
    payRef(st),
  ]).catch(() => {});
}

function paymentReminderHtml(o: {
  institution: string; logoUrl: string | null; siteUrl: string; settings: any; st: any; monthly: boolean; pct: number;
  row: any; overdue: number; total: number; words: string; footer: string; schedule?: any[]; history?: PayHist[];
}) {
  const { settings, st, row } = o;
  // Outstanding fees: a school fees statement with every unpaid month, its late fee and what is still owing.
  const owingRows = (o.schedule ?? []).filter((x) => x.status === "overdue" && Number(x.balance) > 0);
  const td = 'style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-size:13px"';
  const tdr = 'style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;text-align:right;white-space:nowrap"';
  const monthName = (iso: string) => new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "Africa/Johannesburg" });
  const line = (x: any, now: boolean) => `<tr>
      <td ${td}>${o.monthly ? `School fees for <strong>${esc(monthName(x.window_opens))}</strong> (month ${x.instalment})` : "Tuition fee"}<br><span style="color:#64748b;font-size:12px">${now ? "Pay by" : "Was due"} ${esc(fmtDate(x.due_date))}${now ? "" : " – <strong style=\"color:#b91c1c\">late</strong>"}</span></td>
      <td ${tdr}>${rand(Number(x.amount))}</td>
      <td ${tdr}>${Number(x.penalty) > 0 ? `<span style="color:#b91c1c">${rand(Number(x.penalty))}</span>` : "–"}</td>
      <td ${tdr}>${Number(x.paid) > 0 ? rand(Number(x.paid)) : "–"}</td>
      <td ${tdr}><strong>${rand(Number(x.balance))}</strong></td></tr>`;
  const statement = owingRows.length ? `
      <h3 style="margin:22px 0 6px;color:#0A4502;font-size:16px">School fees statement – ${esc(fmtDate(new Date().toISOString()))}</h3>
      <p style="margin:0 0 8px;font-size:13px;color:#475569">${esc(st.first_names)} ${esc(st.surname)} · student number ${esc(st.student_number ?? "")}</p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0">
        <tr style="background:#0A4502;color:#fff"><th align="left" style="padding:7px 8px;font-size:12px">Month</th><th align="right" style="padding:7px 8px;font-size:12px">School fee</th><th align="right" style="padding:7px 8px;font-size:12px">Late fee</th><th align="right" style="padding:7px 8px;font-size:12px">Paid</th><th align="right" style="padding:7px 8px;font-size:12px">Still owing</th></tr>
        ${owingRows.map((x) => line(x, false)).join("")}
        ${row && !owingRows.includes(row) ? line(row, true) : ""}
        <tr style="background:#fefce8"><td colspan="4" ${td}><strong>Outstanding (late months, incl. late fees)</strong></td><td ${tdr}><strong style="color:#b91c1c">${rand(o.overdue)}</strong></td></tr>
        ${owingRows.reduce((n, x) => n + Number(x.penalty), 0) > 0 ? `<tr><td colspan="4" ${td}>Of which late fees</td><td ${tdr}>${rand(owingRows.reduce((n, x) => n + Number(x.penalty), 0))}</td></tr>` : ""}
        <tr style="background:#ecfdf5"><td colspan="4" ${td}><strong>Total to pay now</strong></td><td ${tdr}><strong>${rand(o.total)}</strong></td></tr>
      </table>` : "";
  const due = String(row?.due_date ?? "").slice(0, 10);
  const bank = settings?.account_number ? box(`<strong>Amount to pay: ${rand(o.total)}</strong><br>
      Bank: ${esc(settings.bank_name)}<br>Account name: ${esc(settings.account_name)}<br>
      Account number: ${esc(settings.account_number)}<br>Branch code: ${esc(settings.branch_code)}<br>
      Reference: <strong>${esc(payRef(st))}</strong> (your name and surname)`) : box(`<strong>Amount to pay: ${rand(o.total)}</strong><br>Reference: <strong>${esc(payRef(st))}</strong> (your name and surname)`);
  return layout(o.institution, o.logoUrl, `<p>Dear ${esc(st.first_names)},</p>
      ${o.words}
      ${statement}
      ${!statement && row ? detailsTable([["Your tuition", [
        [o.monthly ? `Month ${row.instalment} fee` : "Tuition fee", rand(Number(row.balance))],
        ["Outstanding from earlier months", o.overdue > 0 ? rand(o.overdue) : null],
        ["Pay between", `${fmtDate(row.window_opens)} and ${fmtDate(due)}`],
      ]]]) : ""}
      ${historyHtml(o.history ?? [], o.monthly)}
      ${bank}
      ${row ? `<p>Please note: <strong>${esc(fmtDate(due))}</strong> is the last day to pay to keep your school fees up to date.</p>` : ""}
      ${/proof of payment/i.test(o.words) ? "" : `<p><strong>Already paid?</strong> Please send your proof of payment – reply to this email with the proof attached, or hand it in at the admin desk – so that we can capture it. Thank you.</p>`}
      <p style="font-size:13px;color:#475569">Fees and payments are handled only at the admin desk – please do not ask your facilitator about fees or payments.</p>
      ${SHOW_ACCOUNT_BUTTON && o.siteUrl ? button(`${o.siteUrl}/login`, "View my account") : ""}`, o.footer);
}

async function sendPaymentReminders(db: Db, apiKey: string, fromEmail: string, siteUrl: string, logoUrl: string | null, today: string, stopAt = Infinity) {
  // stopAt: the function may only run for a limited time. When time is nearly up, stop – "more" is set and the
  // next run carries on (learners who already got today's reminder are skipped).
  const out = { checked: 0, sent: 0, failed: 0, details: [] as string[], more: false };
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  if (settings && settings.payment_reminders_enabled === false) return out;
  const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
  const pct = Number(settings?.late_penalty_percent ?? 33);

  const { data: plans } = await db.from("student_fee_plans")
    .select("*, students(id, first_names, surname, email, phone, alternative_phone, student_number, status, group_id)");
  const paused = await pausedLearners(db);
  const notDue = await feesNotDue(db);
  const funded = await academyFunded(db);
  for (const plan of plans ?? []) {
    if (Date.now() > stopAt) { out.more = true; break; }
    const st = plan.students;
    if (!st || !["pending", "active"].includes(st.status)) continue;
    if (paused.has(st.id) || notDue.has(st.id) || funded.has(st.id)) continue;
    // The payment plan's first month decides when school fees start (not the class start date).
    if (String(plan.first_month).slice(0, 7) > today.slice(0, 7)) continue;
    const { data: rows, error } = await db.rpc("student_fee_schedule", { _student_id: st.id });
    if (error) { out.failed++; out.details.push(`${st.student_number}: ${error.message}`); continue; }
    const schedule = (rows ?? []) as any[];
    const unpaid = schedule.filter((r) => Number(r.balance) > 0);
    let kind: "upcoming" | "open" | "last-day" | null = null;
    let row: any = null;
    // Reminder days: the day a month's payment window opens and its last day to pay. Every month counts –
    // also one that is already paid – so a learner who still owes on an earlier (partly paid) month is reminded too.
    for (const r of [...unpaid, ...schedule.filter((x) => Number(x.balance) <= 0)]) {
      const w = String(r.window_opens).slice(0, 10);
      const d = String(r.due_date).slice(0, 10);
      if (today === w) { kind = "open"; row = r; break; }
      if (today === d) { kind = "last-day"; row = r; break; }
    }
    if (!kind || !row) continue;
    // Nothing owing at all (this month paid in full and nothing left on earlier months): no reminder.
    if (Number(row.balance) <= 0 && !unpaid.some((x) => x.status === "overdue")) continue;
    out.checked++;
    if (!st.email && !st.phone) continue;

    const { data: already } = await db.from("email_log").select("id").eq("student_id", st.id)
      .eq("email_type", "payment-reminder").gte("created_at", `${today}T00:00:00Z`).limit(1);
    if (already?.length) continue;

    const overdue = schedule.filter((r) => r.status === "overdue" && r.instalment !== row.instalment)
      .reduce((sum, r) => sum + Number(r.balance), 0);
    const thisMonth = Number(row.balance);
    const total = thisMonth + overdue;
    const due = String(row.due_date).slice(0, 10);
    const monthly = plan.plan === "monthly";
    const headline = kind === "upcoming"
      ? `Your payment window opens on ${fmtDate(row.window_opens)}`
      : thisMonth <= 0 ? "You still have school fees outstanding"
      : kind === "open" ? "Your monthly payment is now due" : "Today is the last day to pay";
    const custom = ((settings?.payment_reminder_wording ?? {}) as Record<string, ReminderWords>)[kind === "last-day" ? "last" : "open"] ?? {};
    const vars = { name: String(st.first_names ?? ""), amount: rand(total), month_fee: rand(thisMonth), overdue: rand(overdue), opens: fmtDate(row.window_opens),
      due: fmtDate(due), reference: payRef(st), late_fee: `${pct}%`, student_number: String(st.student_number ?? "") };
    const subject = custom.subject?.trim() ? fillReminder(custom.subject.trim(), vars) : kind === "last-day"
      ? `Last day to pay – ${rand(total)} due today`
      : kind === "open" ? `Payment due: ${rand(total)} by ${fmtDate(due)}` : `Reminder: payment of ${rand(total)} from ${fmtDate(row.window_opens)}`;
    const words = custom.text?.trim() ? textToHtml(fillReminder(custom.text, vars))
      : `<p><strong>${esc(headline)}.</strong> ${kind === "upcoming" ? "This is a friendly reminder so that you can plan ahead." : ""}</p>`;
    const history = await paymentHistory(db, st.id, schedule);
    const html = paymentReminderHtml({ institution, logoUrl, siteUrl, settings, st, monthly, pct, row, overdue, total, words, schedule, history,
      footer: `${esc(institution)} · automatic payment reminder for student ${esc(st.student_number)}` });

    let ok = false;
    let err: string | null = "No email address";
    if (st.email) {
      const pdf = await statementPdf({ institution, logoUrl, settings, st, schedule, overdue, total, next: Number(row.balance) > 0 ? row : null, monthly, history });
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
        { email: st.email, name: `${st.first_names} ${st.surname}` }, settings?.contact_email ?? null, subject, html, pdf ? { attachment: [pdf] } : {});
      ok = r.ok;
      err = r.error;
      const row1 = { application_id: null, student_id: st.id, email_type: "payment-reminder", to_email: st.email, subject, success: ok, error: err, message_id: (r as { messageId?: string | null }).messageId ?? null };
      const { error: le } = await db.from("email_log").insert(row1);
      if (le) { const { message_id: _m, ...older } = row1; await db.from("email_log").insert(older); }
    }
    const lateLine = owingLine(schedule, row.instalment);
    await sendSms(db, apiKey, { id: null, student_id: st.id, phone: st.phone, alternative_phone: st.alternative_phone }, "payment-reminder",
      `${institution}: Hi ${st.first_names}, ${kind === "last-day" ? `today is the last day to pay ${rand(total)}` : `please pay ${rand(total)} between ${fmtDate(row.window_opens)} and ${fmtDate(due)}`}.${overdue > 0 ? ` Outstanding ${rand(overdue)}: ${lateLine}.` : ""} Ref: ${payRef(st)}.${overdue > 0 ? " Statement sent by email." : ""} Already paid? Send proof to the office.${kind !== "last-day" ? ` ${fmtDate(due)} is the last day to pay.` : ""}`.slice(0, 480));
    await paymentWhatsApp(db, st, schedule, overdue, total, row);
    if (ok) out.sent++; else out.failed++;
    out.details.push(`${st.student_number} (${kind}): ${ok ? "sent" : err}`);
  }
  return out;
}


// ------------------------------------------------------------------
// QCTO compliance: one email to the office when an accreditation or a
// compliance document is about to expire (warning days, 30, 7, on the day)
// and every Monday while something is expired.
// ------------------------------------------------------------------
async function sendComplianceAlerts(db: Db, apiKey: string, fromEmail: string, siteUrl: string, logoUrl: string | null, today: string) {
  const out = { due: 0, sent: false, error: null as string | null };
  const { data: settings, error: sErr } = await db.from("institution_settings").select("*").maybeSingle();
  if (sErr || !settings || settings.compliance_alerts_enabled === false || !settings.contact_email) return out;
  const warn = Number(settings.compliance_warning_days ?? 60);
  const monday = new Date(today + "T00:00:00Z").getUTCDay() === 1;
  const days = (iso: string) => Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86400000);
  const items: { what: string; expiry: string; left: number }[] = [];
  const consider = (what: string, expiry: string | null) => {
    if (!expiry) return;
    const left = days(expiry);
    if ([warn, 30, 7, 0].includes(left) || (left < 0 && monday)) items.push({ what, expiry: expiry.slice(0, 10), left });
  };

  consider(`Institution accreditation ${settings.accreditation_number ?? ""}`.trim(), settings.accreditation_expiry_date);
  const [{ data: accs }, { data: quals }, { data: docs, error: dErr }] = await Promise.all([
    db.from("qualification_accreditations").select("*"),
    db.from("qualifications").select("id, title, is_active"),
    db.from("compliance_documents").select("*").eq("has_expiry", true),
  ]);
  if (dErr) return out; // migration 013 not run yet
  const titles = new Map((quals ?? []).map((q: any) => [q.id, q]));
  for (const a of accs ?? []) {
    const q: any = titles.get(a.qualification_id);
    if (q?.is_active !== false) consider(`Course accreditation: ${q?.title ?? "course"}`, a.expiry_date);
  }
  for (const d of docs ?? []) consider(d.title, d.expiry_date);

  // Staff registrations and documents (migration 015).
  const [{ data: staff, error: stErr }, { data: staffDocs }] = await Promise.all([
    db.from("staff_members").select("*").eq("is_active", true),
    db.from("staff_documents").select("staff_id, title, expiry_date"),
  ]);
  if (!stErr) {
    const names = new Map<string, string>();
    for (const m of staff ?? []) {
      const who = `${m.first_names} ${m.surname}`;
      names.set(m.id, who);
      if (m.professional_reg_number) consider(`${who}: ${m.professional_body || "professional"} registration`, m.professional_reg_expiry);
      if (m.assessor_reg_number) consider(`${who}: assessor registration`, m.assessor_reg_expiry);
      if (m.moderator_reg_number) consider(`${who}: moderator registration`, m.moderator_reg_expiry);
    }
    for (const d of staffDocs ?? []) {
      if (names.has(d.staff_id)) consider(`${names.get(d.staff_id)}: ${d.title}`, d.expiry_date);
    }
  }
  // Workplace agreements for practical training (migration 020).
  const { data: wps, error: wErr } = await db.from("workplaces").select("name, agreement_expiry").eq("is_active", true);
  if (!wErr) for (const w of wps ?? []) consider(`Workplace agreement: ${w.name}`, w.agreement_expiry);

  out.due = items.length;
  if (!items.length) return out;

  const { data: already } = await db.from("compliance_alerts").select("id").eq("item_key", "daily-summary").eq("sent_on", today).limit(1);
  if (already?.length) return out;

  items.sort((a, b) => a.left - b.left);
  const institution: string = settings.institution_name || "Christ Nursing Solution Academy";
  const expired = items.filter((i) => i.left < 0).length;
  const subject = expired
    ? `QCTO compliance: ${expired} item${expired === 1 ? "" : "s"} expired`
    : `QCTO compliance: ${items.length} item${items.length === 1 ? "" : "s"} expiring soon`;
  const rows = items.map((i) => `<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb">${esc(i.what)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;white-space:nowrap">${esc(fmtDate(i.expiry))}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;white-space:nowrap;color:${i.left < 0 ? "#b91c1c" : i.left <= 7 ? "#b45309" : "#14532d"};font-weight:bold">
        ${i.left < 0 ? `Expired ${-i.left} day${i.left === -1 ? "" : "s"} ago` : i.left === 0 ? "Expires today" : `${i.left} days left`}</td></tr>`).join("");
  const html = layout(institution, logoUrl, `<p>Good day,</p>
    <p>The following accreditation or compliance items need attention:</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr style="background:#14532d;color:#fff;text-align:left"><th style="padding:6px 8px">Item</th><th style="padding:6px 8px">Expiry / review date</th><th style="padding:6px 8px">Status</th></tr>
      ${rows}
    </table>
    <p>Please renew them and upload the new documents on the QCTO Compliance page.</p>
    ${siteUrl ? button(`${siteUrl}/qcto`, "Open QCTO Compliance") : ""}`,
    `${esc(institution)} · automatic compliance reminder`);
  const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
    { email: settings.contact_email, name: institution }, null, subject, html);
  await db.from("compliance_alerts").insert({ item_key: "daily-summary", sent_on: today, to_email: settings.contact_email, success: r.ok, error: r.error });
  out.sent = r.ok;
  out.error = r.error;
  return out;
}

// ---------------------------------------------------------------------
// PayFast online payments
// ---------------------------------------------------------------------
// Secrets (optional – without them the PayFast SANDBOX test account is used):
//   PAYFAST_MODE         "live" for real payments; anything else = sandbox (testing)
//   PAYFAST_MERCHANT_ID  from your PayFast dashboard (Settings -> Integration)
//   PAYFAST_MERCHANT_KEY from your PayFast dashboard
//   PAYFAST_PASSPHRASE   the passphrase you set in PayFast (Settings -> Integration -> Security passphrase)
const SANDBOX_MERCHANT = { id: "10000100", key: "46f0cd694581a", passphrase: "jt7NOE43FZPn" };

function payfastConfig() {
  const live = (Deno.env.get("PAYFAST_MODE") || "").toLowerCase() === "live";
  const id = Deno.env.get("PAYFAST_MERCHANT_ID");
  const key = Deno.env.get("PAYFAST_MERCHANT_KEY");
  if (live && (!id || !key)) return null;
  const host = live ? "https://www.payfast.co.za" : "https://sandbox.payfast.co.za";
  return {
    live,
    merchantId: id || SANDBOX_MERCHANT.id,
    merchantKey: key || SANDBOX_MERCHANT.key,
    passphrase: (id ? Deno.env.get("PAYFAST_PASSPHRASE") : SANDBOX_MERCHANT.passphrase) || "",
    processUrl: `${host}/eng/process`,
    validateUrl: `${host}/eng/query/validate`,
  };
}

/** PHP urlencode(), which PayFast uses for its signature. */
const pfEncode = (v: string) =>
  encodeURIComponent(v).replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, "+");

function pfParamString(pairs: [string, string][]) {
  return pairs.map(([k, v]) => `${k}=${pfEncode(v.trim())}`).join("&");
}

function pfSignature(pairs: [string, string][], passphrase: string) {
  let s = pfParamString(pairs);
  if (passphrase) s += `&passphrase=${pfEncode(passphrase.trim())}`;
  return createHash("md5").update(s).digest("hex");
}

const saToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

/** PayFast tells us about a payment (ITN). Checks it, then records the payment. */
async function handlePayfastItn(req: Request) {
  const ok = () => new Response("OK", { status: 200 });
  const cfg = payfastConfig();
  const body = await req.text();
  const pairs = [...new URLSearchParams(body).entries()];
  const data = Object.fromEntries(pairs);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const id = data.m_payment_id;
  if (!cfg || !id || !/^[0-9a-f-]{36}$/i.test(id)) return ok();

  const { data: rec } = await db.from("payfast_payments").select("*").eq("id", id).maybeSingle();
  if (!rec) return ok();
  const fail = async (error: string) => {
    await db.from("payfast_payments").update({ error, itn: data }).eq("id", id);
    return ok();
  };

  // 1. Signature
  const withoutSig = pairs.filter(([k]) => k !== "signature");
  if (pfSignature(withoutSig, cfg.passphrase) !== data.signature) return fail("Invalid signature");
  // 2. Merchant and amount
  if (data.merchant_id !== cfg.merchantId) return fail("Wrong merchant");
  if (Math.abs(Number(data.amount_gross) - Number(rec.amount)) > 0.01) return fail(`Amount ${data.amount_gross} does not match ${rec.amount}`);
  // 3. Confirm with PayFast that it really sent this
  try {
    const v = await fetch(cfg.validateUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: pfParamString(withoutSig) });
    if ((await v.text()).trim() !== "VALID") return fail("PayFast did not confirm this notification");
  } catch (e) {
    return fail(`Could not reach PayFast to confirm: ${(e as Error).message}`);
  }

  if (rec.status === "complete") return ok(); // already recorded
  const status = data.payment_status;
  if (status !== "COMPLETE") {
    await db.from("payfast_payments").update({ status: status === "CANCELLED" ? "cancelled" : "failed", pf_payment_id: data.pf_payment_id || null, itn: data, error: null }).eq("id", id);
    return ok();
  }

  // Record the payment in Financial Management.
  let studentId: string | null = rec.student_id;
  if (!studentId && rec.application_id) {
    const { data: app } = await db.from("applications").select("student_id").eq("id", rec.application_id).maybeSingle();
    studentId = app?.student_id ?? null;
  }
  const { data: pay, error: payErr } = await db.from("payments").insert({
    application_id: rec.application_id, student_id: studentId, category: rec.kind, amount: Number(data.amount_gross),
    payment_date: saToday(), method: "payfast", reference: data.pf_payment_id || null,
    notes: `${cfg.live ? "" : "TEST ONLY – PayFast sandbox, no real money. "}Paid online with PayFast${data.amount_fee ? ` (PayFast fee R${Math.abs(Number(data.amount_fee)).toFixed(2)})` : ""}`, recorded_by: null,
  }).select("id").single();
  if (payErr) return fail(`Payment could not be recorded: ${payErr.message}`);
  await db.from("payfast_payments").update({
    status: "complete", pf_payment_id: data.pf_payment_id || null, amount_paid: Number(data.amount_gross), fee: data.amount_fee ? Math.abs(Number(data.amount_fee)) : null,
    payment_id: pay.id, itn: data, error: null, completed_at: new Date().toISOString(),
  }).eq("id", id);
  // A uniform paid online: the order is created now, already paid ("Ordered").
  if (rec.kind === "uniform") {
    const { error: oErr } = await db.rpc("record_payfast_uniform_order", { _pf: id });
    if (oErr) await db.from("payfast_payments").update({ error: `Paid, but the uniform order could not be created: ${oErr.message}. Please capture it by hand.` }).eq("id", id);
  }
  return ok();
}

/**
 * Brevo webhook (Transactional -> Settings -> Webhooks), address:
 *   <SUPABASE_URL>/functions/v1/<function name>?brevo=events&key=<BREVO_WEBHOOK_KEY>
 * The key must match the BREVO_WEBHOOK_KEY secret, so nobody else can post events.
 */
async function handleBrevoEvents(req: Request) {
  const expected = (Deno.env.get("BREVO_WEBHOOK_KEY") ?? "").trim();
  const given = new URL(req.url).searchParams.get("key") ?? "";
  if (!expected || given.length !== expected.length || given !== expected) return new Response("Not allowed", { status: 403 });
  const body = await req.json().catch(() => null);
  const events = (Array.isArray(body) ? body : body ? [body] : []) as Record<string, unknown>[];
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let matched = 0;
  for (const e of events.slice(0, 500)) {
    const ts = Number(e.ts_event ?? e.ts ?? 0);
    const at = ts > 0 ? new Date(ts * 1000).toISOString() : (typeof e.date === "string" && !Number.isNaN(Date.parse(e.date)) ? new Date(e.date).toISOString() : new Date().toISOString());
    const { data } = await db.rpc("record_email_event", {
      _message_id: typeof e["message-id"] === "string" ? e["message-id"] : null,
      _email: typeof e.email === "string" ? e.email : null,
      _subject: typeof e.subject === "string" ? e.subject : null,
      _event: typeof e.event === "string" ? e.event : null,
      _at: at,
      _reason: typeof e.reason === "string" ? e.reason : null,
    });
    matched += Number(data ?? 0);
  }
  return new Response(JSON.stringify({ received: events.length, matched }), { status: 200, headers: { "Content-Type": "application/json" } });
}

/**
 * Incoming emails (update 078). Applicants' and learners' replies to our emails
 * arrive at the inbox address (institution_settings.reply_inbox). Brevo's
 * "inbound parsing" posts them here:
 *   <SUPABASE_URL>/functions/v1/<function name>?brevo=inbound&key=<BREVO_WEBHOOK_KEY>
 * Each email is kept in inbox_messages, on the matching application / learner.
 */
async function handleBrevoInbound(req: Request) {
  const expected = (Deno.env.get("BREVO_WEBHOOK_KEY") ?? "").trim();
  const given = new URL(req.url).searchParams.get("key") ?? "";
  if (!expected || given.length !== expected.length || given !== expected) return new Response("Not allowed", { status: 403 });
  const body = await req.json().catch(() => null) as any;
  const items: any[] = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : body ? [body] : [];
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const apiKey = Deno.env.get("BREVO_API_KEY") ?? "";
  const pick = (o: any, ...keys: string[]) => { for (const k of keys) if (o && o[k] != null) return o[k]; return null; };
  const addr = (v: any) => (typeof v === "string" ? v : pick(v, "Address", "address", "email")) as string | null;
  let kept = 0;
  for (const it of items.slice(0, 50)) {
    const fromObj = pick(it, "From", "from");
    const fromEmail = cleanEmail(addr(Array.isArray(fromObj) ? fromObj[0] : fromObj));
    const fromName = String(pick(Array.isArray(fromObj) ? fromObj[0] : fromObj, "Name", "name") ?? "").slice(0, 120) || null;
    const subject = String(pick(it, "Subject", "subject") ?? "").slice(0, 300);
    const text = String(pick(it, "RawTextBody", "ExtractedMarkdownMessage", "text") ?? "").slice(0, 20000);
    let html = String(pick(it, "RawHtmlBody", "html") ?? "").slice(0, 200000) || null;
    if (!html) {
      // No HTML part: keep everything Brevo sent (subject, headers, all text
      // versions) as the "original", with web links clickable – so nothing is
      // lost when the short text cuts a link (e.g. Gmail's forwarding link).
      const { Attachments: _a, attachments: _b, ...rest } = it ?? {};
      const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const raw = esc(JSON.stringify(rest, null, 2).replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\u0026/g, "&").replace(/\\u003d/g, "=")).slice(0, 200000);
      html = `<pre style="white-space:pre-wrap;word-break:break-all;font:12px monospace">${raw.replace(/https?:\/\/[^\s"<>]+/g, (u) => `<a href="${u}">${u}</a>`)}</pre>`;
    }
    const messageId = String(pick(it, "MessageId", "messageId") ?? "").slice(0, 300) || null;
    const toList = pick(it, "To", "to");
    const toEmail = cleanEmail(addr(Array.isArray(toList) ? toList[0] : toList));
    if (messageId) {
      const { data: dup } = await db.from("inbox_messages").select("id").eq("message_id", messageId).maybeSingle();
      if (dup) continue;
    }
    const { data: m } = await db.rpc("match_inbox_sender", { _email: fromEmail, _text: `${subject}\n${text}`.slice(0, 5000) });
    const match = (Array.isArray(m) ? m[0] : m) ?? {};
    // Attachments (up to 5 MB each) are kept with the message.
    const files: { name: string; path: string; size: number; type: string }[] = [];
    for (const a of ((pick(it, "Attachments", "attachments") ?? []) as any[]).slice(0, 10)) {
      const token = pick(a, "DownloadToken", "downloadToken");
      const name = String(pick(a, "Name", "name") ?? "file").replace(/[^\w.\- ]+/g, "_").slice(0, 100);
      const size = Number(pick(a, "ContentLength", "size") ?? 0);
      if (!token || !apiKey || size > 5 * 1024 * 1024) continue;
      try {
        const r = await fetch(`https://api.brevo.com/v3/inbound/attachments/${encodeURIComponent(String(token))}`, { headers: { "api-key": apiKey } });
        if (!r.ok) continue;
        const bytes = new Uint8Array(await r.arrayBuffer());
        const path = `inbox/${match.application_id ?? match.student_id ?? "unmatched"}/${Date.now()}-${name}`;
        const type = String(pick(a, "ContentType", "contentType") ?? "application/octet-stream");
        const up = await db.storage.from("application-files").upload(path, bytes, { contentType: type, upsert: false });
        if (!up.error) files.push({ name, path, size: bytes.length, type });
      } catch { /* skip this attachment */ }
    }
    const row: Record<string, unknown> = {
      application_id: match.application_id ?? null, student_id: match.student_id ?? null,
      direction: "in", via: "email", from_email: fromEmail, from_name: fromName, to_email: toEmail,
      subject, body_text: text, body_html: html, attachments: files, message_id: messageId,
    };
    // Which of our mailboxes (admin@, info@, payments@ …) was it sent to? (update 080)
    const ours = (await mailSettings()).mailboxes;
    const seen = ["To", "Cc", "Recipients", "to", "cc", "recipients"].flatMap((k) => { const v = it?.[k]; return Array.isArray(v) ? v : v ? [v] : []; })
      .map((v: any) => cleanEmail(addr(v))?.toLowerCase()).filter(Boolean) as string[];
    const headerTo = String(pick(pick(it, "Headers", "headers") ?? {}, "X-Forwarded-To", "Delivered-To", "X-Original-To") ?? "").toLowerCase();
    const mailbox = ours.find((b) => seen.includes(b) || headerTo.includes(b)) ?? null;
    const inReplyTo = String(pick(it, "InReplyTo", "inReplyTo") ?? "").slice(0, 300);
    const ccList = pick(it, "Cc", "cc");
    const cc = (Array.isArray(ccList) ? ccList : []).map(addr).filter(Boolean).join(", ").slice(0, 500);
    let { error } = await db.from("inbox_messages").insert({ ...row, in_reply_to: inReplyTo || null, cc: cc || null, ...(mailbox ? { mailbox } : {}) });
    if (error && /column/i.test(error.message)) ({ error } = await db.from("inbox_messages").insert(row)); // before update 079
    if (!error) kept++;
  }
  return new Response(JSON.stringify({ received: items.length, kept }), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** Start an online payment: returns the PayFast address and the form fields to post. */
async function startPayfast(req: Request, input: Record<string, unknown>) {
  const cfg = payfastConfig();
  const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  if (!cfg) return out({ error: "PayFast is not set up yet (PAYFAST_MERCHANT_ID / PAYFAST_MERCHANT_KEY)." }, 400);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
  if (!settings?.payfast_enabled) return out({ error: "Online payments are switched off." }, 400);

  const fn = typeof input.fn === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.fn) ? input.fn : "application-email";
  const originOf = (raw: string | null | undefined) => {
    const v = (raw ?? "").trim();
    if (!v) return "";
    try { return new URL(v.includes("://") ? v : `https://${v}`).origin; } catch { return ""; }
  };
  // Come back to the page the person paid from (one of our own addresses only),
  // otherwise SITE_URL, otherwise the live address.
  const fromPage = originOf(typeof input.origin === "string" ? input.origin : "");
  const fromHost = fromPage ? new URL(fromPage).hostname.toLowerCase() : "";
  const ownBases = [OWN_DOMAIN, (Deno.env.get("PORTAL_DOMAIN") ?? "").trim().toLowerCase(), LIVE_SITE, new URL(originOf(Deno.env.get("SITE_URL")) || `https://${LIVE_SITE}`).hostname]
    .filter(Boolean);
  const ours = fromHost && fromPage.startsWith("https://") && ownBases.some((b) => fromHost === b || fromHost.endsWith(`.${b}`));
  const site = (ours ? fromPage : "") || originOf(Deno.env.get("SITE_URL")) || `https://${LIVE_SITE}`;
  if (!site) return out({ error: "SITE_URL is not set." }, 400);
  const institution: string = settings.institution_name || "Christ Nursing Solution Academy";

  let rec: Record<string, unknown>;
  let back: string;
  let person: { first: string; last: string; email: string | null };
  if (input.kind === "tuition") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = token ? await db.auth.getUser(token).catch(() => ({ data: { user: null } })) : { data: { user: null } };
    if (!who?.user) return out({ error: "Please log in first." }, 401);
    const { data: st } = await db.from("students").select("id, first_names, surname, email, student_number").eq("user_id", who.user.id).maybeSingle();
    if (!st) return out({ error: "No learner file is linked to your login." }, 403);
    const { data: rows, error } = await db.rpc("student_fee_schedule", { _student_id: st.id });
    if (error) return out({ error: error.message }, 400);
    const outstanding = Math.round(((rows ?? []) as any[]).reduce((s, r) => s + Number(r.balance), 0) * 100) / 100;
    const amount = Math.round(Number(input.amount) * 100) / 100;
    if (!(outstanding > 0)) return out({ error: "You have nothing outstanding." }, 400);
    if (!(amount >= 10) || amount > outstanding) return out({ error: `Choose an amount between R10 and ${rand(outstanding)}.` }, 400);
    rec = { kind: "tuition", student_id: st.id, amount, item_name: `Tuition – ${st.first_names} ${st.surname}`.replace(/\s+/g, " ").trim().slice(0, 100) };
    back = `${site}/my-file`;
    person = { first: st.first_names, last: st.surname, email: st.email || who.user.email || null };
  } else if (input.kind === "uniform") {
    // From the learner's uniform order link (no login needed) or the student portal.
    const st = await uniformLearner(db, req, input);
    if (!st) return out({ error: "This uniform order link is not valid. Please ask the office for a new one." }, 404);
    const lines = uniformLines(input.lines);
    const { data: total, error: qErr } = await db.rpc("uniform_order_total", { _student_id: st.id, _lines: lines });
    if (qErr) return out({ error: qErr.message }, 400);
    const { data: its } = await db.from("uniform_items").select("id, name").in("id", lines.map((l) => l.item_id));
    const names = new Map(((its ?? []) as any[]).map((i) => [i.id, i.name]));
    const what = lines.length === 1
      ? [names.get(lines[0].item_id) ?? "Uniform", lines[0].colour, lines[0].size && `size ${lines[0].size}`, lines[0].quantity > 1 && `x${lines[0].quantity}`].filter(Boolean).join(" ")
      : `${lines.reduce((n, l) => n + l.quantity, 0)} items`;
    rec = { kind: "uniform", student_id: st.id, amount: Number(total), details: { lines },
      item_name: `Uniform – ${what} – ${st.first_names} ${st.surname}`.replace(/\s+/g, " ").trim().slice(0, 100) };
    back = input.back === "my-uniform" ? `${site}/my-uniform` : `${site}/uniform-order/${st.uniform_token}`;
    person = { first: st.first_names, last: st.surname, email: st.email || null };
  } else if (input.kind === "registration_fee") {
    let q = db.from("applications").select("*");
    if (typeof input.token === "string" && /^[0-9a-f-]{36}$/i.test(input.token)) q = q.eq("tracking_token", input.token);
    else if (typeof input.reference === "string" && typeof input.id_number === "string" && input.reference.trim() && input.id_number.trim()) q = q.ilike("reference_number", input.reference.trim().replace(/[\\%_]/g, "\\$&"));
    else return out({ error: "Application not found." }, 404);
    const { data: found } = await q.limit(5);
    const idNo = typeof input.id_number === "string" ? input.id_number.replace(/\s/g, "") : null;
    const app = ((found ?? []) as any[]).find((a) => !idNo || String(a.id_number ?? "").replace(/\s/g, "") === idNo) ?? null;
    if (!app) return out({ error: "Application not found." }, 404);
    if (app.status === "rejected") return out({ error: "This application was not successful." }, 400);
    const { data: paid } = await db.rpc("application_amount_paid", { _application_id: app.id });
    const owing = Math.round((Number(app.registration_fee_due) - Number(paid ?? 0)) * 100) / 100;
    if (!(owing > 0)) return out({ error: "The registration fee is already paid." }, 400);
    rec = { kind: "registration_fee", application_id: app.id, student_id: app.student_id ?? null, amount: owing, item_name: `Registration fee – ${app.first_names} ${app.surname}`.replace(/\s+/g, " ").trim().slice(0, 100) };
    back = `${site}/applicationstatus?t=${app.tracking_token}`;
    person = { first: app.first_names, last: app.surname, email: app.email || null };
  } else {
    return out({ error: "Unknown payment" }, 400);
  }

  const { data: created, error: cErr } = await db.from("payfast_payments").insert(rec).select("id").single();
  if (cErr) return out({ error: cErr.message }, 500);
  const sep = back.includes("?") ? "&" : "?";
  const fields: [string, string][] = [
    ["merchant_id", cfg.merchantId],
    ["merchant_key", cfg.merchantKey],
    ["return_url", `${back}${sep}payment=done`],
    ["cancel_url", `${back}${sep}payment=cancelled`],
    ["notify_url", `${Deno.env.get("SUPABASE_URL")}/functions/v1/${fn}?payfast=itn`],
    ["name_first", String(person.first ?? "").slice(0, 100)],
    ["name_last", String(person.last ?? "").slice(0, 100)],
    ["email_address", person.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email) ? person.email.slice(0, 100) : ""],
    ["m_payment_id", created.id],
    ["amount", Number(rec.amount).toFixed(2)],
    // What the payer and PayFast see: the person's name, not our reference number. The payment is
    // still matched to the right learner automatically by m_payment_id (our own record of the attempt).
    ["item_name", String(rec.item_name)],
    ["item_description", institution.slice(0, 255)],
  ].filter(([, v]) => String(v).trim() !== "") as [string, string][];
  fields.push(["signature", pfSignature(fields, cfg.passphrase)]);
  return out({ url: cfg.processUrl, fields, sandbox: !cfg.live });
}

// ---------------------------------------------------------------------
// The learner's uniform order link (no login): /uniform-order/<token>
// ---------------------------------------------------------------------
/** The learner from the order link's token, or from their login (student portal). */
async function uniformLearner(db: any, req: Request, input: Record<string, unknown>) {
  const cols = "id, first_names, surname, email, phone, student_number, qualification_id, gender, uniform_token";
  if (typeof input.token === "string" && /^[0-9a-f]{32}$/i.test(input.token)) {
    const { data } = await db.from("students").select(cols).eq("uniform_token", input.token.toLowerCase()).maybeSingle();
    return data ?? null;
  }
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!token || token === anon) return null;
  const { data: who } = await db.auth.getUser(token).catch(() => ({ data: { user: null } }));
  if (!who?.user) return null;
  const { data } = await db.from("students").select(cols).eq("user_id", who.user.id).maybeSingle();
  return data ?? null;
}

type UniformLine = { item_id: string; size: string; colour: string; quantity: number; name_on_uniform: string };
/** Clean order lines; the same item, colour, size and name become one line. */
function uniformLines(raw: unknown): UniformLine[] {
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const out: UniformLine[] = [];
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, 20) as Record<string, unknown>[]) {
    const l = { item_id: str(r?.item_id, 36), size: str(r?.size, 20), colour: str(r?.colour, 40),
      quantity: Math.min(50, Math.max(1, Math.floor(Number(r?.quantity) || 1))), name_on_uniform: str(r?.name_on_uniform, 40) };
    if (!/^[0-9a-f-]{36}$/i.test(l.item_id)) continue;
    const same = out.find((o) => o.item_id === l.item_id && o.size === l.size && o.colour === l.colour && o.name_on_uniform === l.name_on_uniform);
    if (same) same.quantity = Math.min(50, same.quantity + l.quantity); else out.push(l);
  }
  return out;
}

async function uniformLink(req: Request, input: Record<string, unknown>, notify: (studentId: string, total: number, lines: UniformLine[]) => Promise<void>) {
  const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const st = await uniformLearner(db, req, input);
  if (!st) return out({ error: "This uniform order link is not valid. Please ask the office for a new one." }, 404);

  if (input.run === "uniform-link-order") {
    const lines = uniformLines(input.lines);
    if (!lines.length) return out({ error: "Add at least one uniform to your order." }, 400);
    const pop = input.pop as { name?: unknown; type?: unknown; data?: unknown } | undefined;
    if (!pop || typeof pop.data !== "string" || !pop.data) return out({ error: "Attach your proof of payment (POP)." }, 400);
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(pop.data.replace(/^data:[^,]*,/, "")), (c) => c.charCodeAt(0)); } catch { return out({ error: "The proof of payment could not be read. Please attach it again." }, 400); }
    if (bytes.length > 10 * 1024 * 1024) return out({ error: "The proof of payment must be smaller than 10 MB." }, 400);
    const type = typeof pop.type === "string" && /^(application\/pdf|image\/[a-z0-9.+-]+)$/i.test(pop.type) ? pop.type : "application/pdf";
    const ext = (typeof pop.name === "string" && /\.([a-z0-9]{2,5})$/i.exec(pop.name)?.[1]?.toLowerCase()) || (type === "application/pdf" ? "pdf" : "jpg");
    // Check the order first, so no file is stored for an order that cannot go through.
    const { error: qErr } = await db.rpc("uniform_order_total", { _student_id: st.id, _lines: lines });
    if (qErr) return out({ error: qErr.message }, 400);
    const path = `${crypto.randomUUID()}/uniform-pop-${Date.now()}.${ext}`;
    const { error: upErr } = await db.storage.from("payment-proofs").upload(path, bytes, { contentType: type });
    if (upErr) return out({ error: `The proof of payment could not be uploaded: ${upErr.message}` }, 500);
    const date = typeof input.payment_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.payment_date) ? input.payment_date : null;
    const { data: res, error } = await db.rpc("place_uniform_order_with_pop", {
      _student_id: st.id, _lines: lines,
      _payment: { pop_path: path, payment_date: date, method: "eft", reference: typeof input.reference === "string" ? input.reference.trim().slice(0, 60) : payRef(st) },
    });
    if (error) {
      await db.storage.from("payment-proofs").remove([path]).catch(() => {});
      return out({ error: error.message }, 400);
    }
    await notify(st.id, Number((res as any)?.total ?? 0), lines).catch(() => {});
    return out({ ok: true, status: "awaiting_payment" });
  }

  // The order page: the learner, the uniforms for them, their orders.
  const [{ data: items }, { data: orders }, { data: settings }, courseIds] = await Promise.all([
    db.from("uniform_items").select("*").eq("active", true).order("sort_order").order("name"),
    db.from("uniform_orders").select("id, item_name, colour, size, quantity, total, status, name_on_uniform, track_token, created_at, cancel_reason").eq("student_id", st.id).order("created_at", { ascending: false }).limit(100),
    db.from("institution_settings").select("*").maybeSingle(),
    db.from("student_courses").select("qualification_id").eq("student_id", st.id).eq("status", "active")
      .then((r: any) => [...new Set([st.qualification_id, ...((r.data ?? []) as any[]).map((c) => c.qualification_id)].filter(Boolean))] as string[]),
  ]);
  const { data: quals } = courseIds.length ? await db.from("qualifications").select("id, title").in("id", courseIds) : { data: [] };
  const g = String(st.gender ?? "").trim().toLowerCase();
  const gender = g.startsWith("f") ? "female" : g.startsWith("m") ? "male" : null;
  const mine = ((items ?? []) as any[]).filter((i) => {
    if (!(Number(i.price) > 0)) return false;
    const ig = i.gender ?? (/^female/i.test(i.name) ? "female" : /^male/i.test(i.name) ? "male" : "all");
    if (gender && ig !== "all" && ig !== gender) return false;
    const list = (i.qualification_ids ?? []) as string[];
    if (i.audience === "only") return courseIds.some((c) => list.includes(c));
    if (i.audience === "except") return !courseIds.some((c) => list.includes(c));
    return true;
  }).map((i) => {
    const colours = (i.colours ?? []) as string[];
    const images = (i.images ?? []) as string[];
    const cg = (i.colour_genders ?? {}) as Record<string, string>;
    const keep = colours.map((c) => !gender || !cg[c] || cg[c] === "all" || cg[c] === gender);
    return {
      id: i.id, name: i.name, description: i.description ?? null, sizes: i.sizes ?? [], price: Number(i.price), size_prices: i.size_prices ?? {},
      personalised: !!i.personalised, order_note: i.order_note ?? null, gender: i.gender ?? null, active: true, audience: "all", qualification_ids: [],
      colours: colours.filter((_, k) => keep[k]),
      images: images.length === colours.length && colours.length > 1 ? images.filter((_, k) => keep[k]) : images,
    };
  });
  return out({
    student: { first_names: st.first_names, surname: st.surname, student_number: st.student_number, phone: st.phone, email: st.email, token: st.uniform_token,
      courses: ((quals ?? []) as any[]).map((q) => q.title) },
    items: mine,
    orders: orders ?? [],
    payfast: !!settings?.payfast_enabled && !!payfastConfig(),
    bank: { bank_name: settings?.bank_name ?? null, account_name: settings?.account_name ?? null, account_number: settings?.account_number ?? null,
      branch_code: settings?.branch_code ?? null, account_type: settings?.account_type ?? null },
    institution: settings?.institution_name || "Christ Nursing Solution Academy",
    contact_phone: settings?.contact_phone ?? null,
  });
}

/** The live CNS-IMS address. Used when SITE_URL is not set. */
const LIVE_SITE = "christ-s-github.vercel.app";
/** Your own domain: students., admin. and management. in front of it are CNS-IMS portals. */
const OWN_DOMAIN = "christnursingsolution.co.za";

/** Start a new run of this function for the rest of today's payment reminders (it runs on its own). */
async function carryOn(req: Request, secret: string) {
  try {
    const name = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "Application-email";
    const base = Deno.env.get("SUPABASE_URL");
    await fetch(base ? `${base}/functions/v1/${name}` : req.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": secret, Authorization: req.headers.get("Authorization") ?? "" },
      body: JSON.stringify({ run: "reminders-payments" }),
      signal: AbortSignal.timeout(3000),   // only start it – do not wait for it to finish
    });
  } catch { /* the new run keeps going */ }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const startedAt = Date.now();
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

  try {
    // PayFast payment notifications (posted by PayFast, not JSON).
    if (new URL(req.url).searchParams.get("payfast") === "itn" || (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) {
      return await handlePayfastItn(req);
    }
    // Brevo tells us what happened to an email (delivered, opened, clicked, bounced…).
    if (new URL(req.url).searchParams.get("brevo") === "events") return await handleBrevoEvents(req);
    if (new URL(req.url).searchParams.get("brevo") === "inbound") return await handleBrevoInbound(req);
    const input = await req.json().catch(() => ({}));
    const { application_id, force, run } = input as { application_id?: unknown; force?: unknown; run?: unknown };
    if (run === "payfast-start") return await startPayfast(req, input as Record<string, unknown>);
    // The learner's uniform order page (no login needed).
    if (run === "uniform-link") return await uniformLink(req, input as Record<string, unknown>, async () => {});

    const apiKey = Deno.env.get("BREVO_API_KEY");
    const fromEmail = Deno.env.get("EMAIL_FROM") ?? "";
    const smsRun = run === "sms-status" || run === "sms-send" || run === "whatsapp-status";
    if (!apiKey && run === "sms-status") return json({ configured: false, missing: "BREVO_API_KEY" });
    if (!apiKey || (!fromEmail && !smsRun)) return json({ skipped: "Email is not configured yet (BREVO_API_KEY / EMAIL_FROM)." });

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });

    /**
     * Who is calling, and their roles. First the Auth server; if that cannot check the
     * sign-in token, the database itself checks it (it only answers for a real token).
     */
    async function caller(): Promise<{ id: string; roles: string[] } | null> {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!token || token.split(".").length !== 3) return null;
      const { data: who } = await db.auth.getUser(token).catch(() => ({ data: { user: null } }));
      if (who?.user) {
        const { data: roles } = await db.from("user_roles").select("role").eq("user_id", who.user.id);
        return { id: who.user.id, roles: (roles ?? []).map((r: { role: string }) => r.role) };
      }
      let sub = "";
      try { sub = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub ?? ""; } catch { return null; }
      if (!/^[0-9a-f-]{36}$/i.test(sub)) return null;
      const anon = Deno.env.get("SUPABASE_ANON_KEY");
      if (!anon) return null;
      const asUser = createClient(Deno.env.get("SUPABASE_URL")!, anon, {
        auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data, error } = await asUser.from("user_roles").select("role").eq("user_id", sub);
      if (error) return null; // the database did not accept the token
      return { id: sub, roles: (data ?? []).map((r: { role: string }) => r.role) };
    }
    async function callerIsAdmin() {
      const c = await caller();
      return Boolean(c?.roles.some((r) => r === "super_admin" || r === "admin"));
    }
    async function callerIsManagement() {
      const c = await caller();
      return Boolean(c?.roles.includes("super_admin"));
    }

    /** The signed-in staff member's name for "Kind regards" – from their staff file, else their login profile. */
    async function callerName(): Promise<{ id: string | null; name: string }> {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: who } = token ? await db.auth.getUser(token).catch(() => ({ data: { user: null } })) : { data: { user: null } };
      const id = who?.user?.id ?? null;
      if (!id) return { id, name: "" };
      const [{ data: sm }, { data: pr }] = await Promise.all([
        db.from("staff_members").select("first_names, surname").eq("user_id", id).maybeSingle(),
        db.from("profiles").select("full_name").eq("id", id).maybeSingle(),
      ]);
      const staffName = sm ? `${sm.first_names ?? ""} ${sm.surname ?? ""}`.replace(/\s+/g, " ").trim() : "";
      return { id, name: staffName || String(pr?.full_name ?? "").trim() };
    }
    const signOff = (name: string, institution: string, contact = "") =>
      `<p style="margin-top:20px;color:#334155;font-size:14px">Kind regards<br>${name ? `<strong>${esc(name)}</strong><br>` : ""}${esc(institution)}${contact ? `<br><span style="color:#64748b;font-size:13px">${contact}</span>` : ""}</p>`;

    // Only the main address is used, even if SITE_URL was saved with a page on the end
    // (e.g. https://example.vercel.app/admissions -> https://example.vercel.app).
    // The address used in every email button. It never depends on one setting being right:
    //  1. the CNS-IMS page the person pressed the button on (only if it is one of our own addresses),
    //  2. otherwise SITE_URL,
    //  3. otherwise the live address below.
    // Any other address is ignored, so nobody can make the emails point to a strange website.
    const hostOf = (raw: string | null | undefined) =>
      (raw ?? "").trim().replace(/^[a-z]*(:\/*|\/\/+)/i, "").match(/^([a-z0-9-]+\.)+[a-z]{2,}/i)?.[0]?.toLowerCase() ?? "";
    // cns-ims.vercel.app was an early guess that never existed, so it is skipped if it is still saved.
    const configured = ((h) => (h === "cns-ims.vercel.app" ? "" : h))(hostOf(Deno.env.get("SITE_URL")));
    const ourSites = new Set([LIVE_SITE, configured, ...(Deno.env.get("EXTRA_SITES") ?? "").split(",").map(hostOf)].filter(Boolean));
    // Separate portals on your own domain: student., admin., facilitator. and management.<domain>.
    // PORTAL_DOMAIN (e.g. christnursingsolution.co.za) switches them on for every email;
    // until then they are used only when the button was pressed on one of those portals.
    const portalDomain = hostOf(Deno.env.get("PORTAL_DOMAIN"));
    const portalHost = (h: string) =>
      [portalDomain, OWN_DOMAIN].filter(Boolean).map((b) => h.match(new RegExp(`^(?:student|students|admin|facilitator|management|applications|apply)\\.(${b.replace(/\./g, "\\.")})$`))?.[1]).find(Boolean) ?? "";
    const fromPage = hostOf(req.headers.get("origin"));
    const siteUrl = `https://${ourSites.has(fromPage) || portalHost(fromPage) ? fromPage : configured || LIVE_SITE}`;
    const portalBase = portalDomain || portalHost(fromPage);
    type Portal = "students" | "admin" | "facilitator" | "management";
    /** The address of one portal: learners, facilitators, staff (admin, staff portal) or Management. */
    const PORTAL_HOST: Record<Portal, string> = { students: "student", admin: "admin", facilitator: "facilitator", management: "management" };
    const portalSite = (p: Portal) => (portalBase ? `https://${PORTAL_HOST[p]}.${portalBase}` : siteUrl);
    /** applications.<domain>: the application form and "track my application" for applicants. */
    const applySite = portalBase ? `https://applications.${portalBase}` : siteUrl;
    const portalForRoles = (roles: string[]): Portal =>
      roles.length > 0 && roles.every((x) => x === "student") ? "students"
        : roles.includes("super_admin") ? "management"
        : roles.includes("facilitator") && !roles.some((x) => x === "admin" || x === "staff") ? "facilitator"
        : "admin";
    const logoUrl = siteUrl ? `${siteUrl}/logo.png` : null;
    /** The learner's own uniform order page (no login): choose, pay and track. */
    const uniformOrderUrl = (token: string | null | undefined) => (token ? `${applySite}/uniform-order/${token}` : `${portalSite("students")}/my-uniform`);

    // A learner sends a uniform order from their order link, with their proof of payment.
    if (run === "uniform-link-order") {
      return await uniformLink(req, input as Record<string, unknown>, async (studentId, total, lines) => {
        const [{ data: s }, { data: settings }, { data: its }] = await Promise.all([
          db.from("students").select("first_names, email, student_number, uniform_token").eq("id", studentId).maybeSingle(),
          db.from("institution_settings").select("*").maybeSingle(),
          db.from("uniform_items").select("id, name").in("id", lines.map((l) => l.item_id)),
        ]);
        if (!s?.email) return;
        const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
        const names = new Map(((its ?? []) as any[]).map((i) => [i.id, i.name]));
        const list = lines.map((l) => `<li>${esc([names.get(l.item_id) ?? "Uniform", l.colour, l.size && `size ${l.size}`, l.quantity > 1 && `× ${l.quantity}`].filter(Boolean).join(" · "))}${l.name_on_uniform ? ` <span style="color:#64748b">(name: ${esc(l.name_on_uniform)})</span>` : ""}</li>`).join("");
        const html = layout(institution, logoUrl, `<p>Dear ${esc(s.first_names || "learner")},</p>
          <p>We have received your uniform order and your proof of payment. Management will check the payment; as soon as it is approved, your uniform is ordered and you will get an email.</p>
          ${box(`<ul style="margin:0;padding-left:20px;line-height:1.7">${list}</ul><strong>Total: ${esc(rand(total))}</strong><br>Student number: ${esc(s.student_number ?? "")}`)}
          <p>You can see where your order is at any time:</p>${button(uniformOrderUrl(s.uniform_token), "My uniform orders")}
          ${settings?.contact_phone ? `<p style="font-size:13px;color:#475569">Questions? Call ${esc(settings.contact_phone)}.</p>` : ""}`,
          `${esc(institution)} · uniforms`);
        const subject = `We have received your uniform order – ${institution}`;
        const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: s.email, name: s.first_names ?? "" }, settings?.contact_email ?? null, subject, html);
        await db.from("email_log").insert({ application_id: null, student_id: studentId, email_type: "uniform-awaiting_payment", to_email: s.email, subject, success: r.ok, error: r.error });
      });
    }

    // ------------------------------------------------------------------
    // SMS: is it switched on, and how many credits are left (administrators)
    // ------------------------------------------------------------------
    if (run === "whatsapp-status") {
      if (!(await callerIsManagement())) return json({ error: "Only Management can see WhatsApp settings." }, 403);
      const missing = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID"].filter((k) => !Deno.env.get(k));
      return json({ configured: missing.length === 0, missing: missing.join(", ") || null, templates: WHATSAPP_TEMPLATES });
    }

    if (run === "sms-status") {
      if (!(await callerIsManagement())) return json({ error: "Only Management can see SMS settings." }, 403);
      const sender = (Deno.env.get("SMS_SENDER") ?? "").trim().slice(0, 11);
      let credits: number | null = null;
      try {
        const res = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": apiKey, Accept: "application/json" } });
        if (res.ok) {
          const acc = await res.json() as { plan?: { type?: string; credits?: number }[] };
          const sms = (acc.plan ?? []).find((p) => p.type === "sms");
          credits = sms ? Number(sms.credits ?? 0) : 0;
        }
      } catch { /* credits unknown */ }
      return json({ configured: !!sender, sender: sender || null, missing: sender ? null : "SMS_SENDER", credits });
    }

    // ------------------------------------------------------------------
    // SMS written by the office to learners, applicants and / or staff (administrators)
    // ------------------------------------------------------------------
    if (run === "sms-send") {
      if (!(await callerIsManagement())) return json({ error: "Only Management can send SMS." }, 403);
      const sender = (Deno.env.get("SMS_SENDER") ?? "").trim();
      if (!sender) return json({ error: "SMS is not switched on yet: add the SMS_SENDER secret in Supabase (see Communication -> SMS)." }, 400);
      const t = input as { message?: unknown; audience?: unknown; student_ids?: unknown; application_ids?: unknown; staff_ids?: unknown };
      const message = typeof t.message === "string" ? t.message.trim() : "";
      if (!message || message.length > 480) return json({ error: "Write a message of up to 480 characters." }, 400);
      const ids = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) : [];
      const studentIds = [...new Set(ids(t.student_ids))];
      const applicationIds = [...new Set(ids(t.application_ids))];
      const staffIds = [...new Set(ids(t.staff_ids))];
      const total = studentIds.length + applicationIds.length + staffIds.length;
      if (!total) return json({ error: "Choose who should get the SMS." }, 400);
      if (total > 500) return json({ error: "You can send to at most 500 people at a time." }, 400);
      const audience = typeof t.audience === "string" && t.audience.trim() ? t.audience.trim().slice(0, 200) : "Chosen people";

      const [{ data: settings }, { data: sts }, { data: apps }, { data: staff }] = await Promise.all([
        db.from("institution_settings").select("*").maybeSingle(),
        studentIds.length ? db.from("students").select("id, first_names, surname, phone, alternative_phone").in("id", studentIds) : Promise.resolve({ data: [] }),
        applicationIds.length ? db.from("applications").select("id, first_names, surname, phone, alternative_phone").in("id", applicationIds) : Promise.resolve({ data: [] }),
        staffIds.length ? db.from("staff_members").select("id, first_names, surname, phone").in("id", staffIds) : Promise.resolve({ data: [] }),
      ]);
      const pausedSet = studentIds.length ? await pausedLearners(db) : new Set<string>();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const signature = String((settings as Record<string, unknown> | null)?.sms_signature ?? "").trim();
      type Person = { kind: "student_id" | "application_id" | "staff_id"; id: string; first_names: string; surname: string; phone?: string | null; alternative_phone?: string | null };
      const people: Person[] = [
        ...((sts ?? []) as any[]).filter((p) => !pausedSet.has(p.id)).map((p) => ({ ...p, kind: "student_id" as const })),
        ...((apps ?? []) as any[]).map((p) => ({ ...p, kind: "application_id" as const })),
        ...((staff ?? []) as any[]).map((p) => ({ ...p, kind: "staff_id" as const })),
      ];

      const { data: batch, error: bErr } = await db.from("sms_batches").insert({
        message, audience, recipient_count: people.length, created_by: await (async () => {
          const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
          const { data: who } = await db.auth.getUser(token).catch(() => ({ data: { user: null } }));
          return who?.user?.id ?? null;
        })(),
      }).select("id").single();
      if (bErr) return json({ error: bErr.message.includes("sms_batches") ? "Run migration 029 in Supabase first (see the README)." : bErr.message }, 500);

      const seen = new Set<string>();
      const rows: Record<string, unknown>[] = [];
      const jobs: { row: Record<string, unknown>; to: string; text: string }[] = [];
      for (const p of people) {
        const name = `${p.first_names ?? ""} ${p.surname ?? ""}`.trim() || "Unknown";
        const to = smsNumber(p.phone) ?? smsNumber(p.alternative_phone);
        const row: Record<string, unknown> = { batch_id: batch.id, [p.kind]: p.id, name, phone: to ?? (p.phone || null), success: false, error: null };
        rows.push(row);
        if (!to) { row.error = "No valid cellphone number"; continue; }
        if (seen.has(to)) { row.error = "Same number as someone above – sent once"; continue; }
        seen.add(to);
        const first = String(p.first_names ?? "").trim().split(/\s+/)[0] || "";
        const body = message.replace(/\{name\}/gi, first);
        jobs.push({ row, to, text: `${institution}: ${body}${signature ? `\n${signature}` : ""}` });
      }
      // A few at a time, so a big class does not take too long.
      for (let i = 0; i < jobs.length; i += 5) {
        await Promise.all(jobs.slice(i, i + 5).map(async (j) => {
          const r = await brevoSms(apiKey, sender, j.to, j.text);
          j.row.success = r.ok;
          j.row.error = r.error;
        }));
      }
      for (let i = 0; i < rows.length; i += 200) await db.from("sms_recipients").insert(rows.slice(i, i + 200));
      const sent = rows.filter((r) => r.success).length;
      await db.from("sms_batches").update({ sent_count: sent, failed_count: rows.length - sent }).eq("id", batch.id);
      const firstError = (rows.find((r) => !r.success && jobs.some((j) => j.row === r))?.error as string | undefined) ?? null;
      return json({ sent_count: sent, failed_count: rows.length - sent, batch_id: batch.id, first_error: firstError });
    }

    // ------------------------------------------------------------------
    // "You have a new message" email to staff (administrators only)
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Uniform order: tell the learner what was ordered and where it is,
    // with a link to track it (administrators).
    // ------------------------------------------------------------------
    if (run === "uniform-order") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send uniform emails." }, 403);
      const orderId = (input as { order_id?: unknown }).order_id;
      if (typeof orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "order_id is required" }, 400);
      const { data: o } = await db.from("uniform_orders").select("*").eq("id", orderId).maybeSingle();
      if (!o) return json({ error: "Order not found" }, 404);
      const [{ data: s }, { data: settings }, { data: item }] = await Promise.all([
        db.from("students").select("first_names, surname, email, student_number").eq("id", o.student_id).maybeSingle(),
        db.from("institution_settings").select("*").maybeSingle(),
        o.item_id ? db.from("uniform_items").select("order_note").eq("id", o.item_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (!s?.email) return json({ skipped: "The learner has no email address on their file." });
      if ((await pausedLearners(db)).has(o.student_id)) return json({ skipped: "Automatic messages are paused for this learner – no email sent." });
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const what = [o.item_name, o.colour, o.size ? `size ${o.size}` : null, o.quantity > 1 ? `× ${o.quantity}` : null].filter(Boolean).join(" · ");
      const msg: Record<string, [string, string]> = {
        awaiting_payment: ["We have received your uniform order", "Your order has been captured. Your payment is being checked by management. As soon as it is approved, we will order your uniform."],
        ordered: ["Your uniform order is confirmed", "Your payment has been approved and your uniform has been ordered. We will let you know when it is ready to collect."],
        ready: ["Your uniform is ready to collect", "Your uniform is ready. Please collect it at the academy office."],
        collected: ["Your uniform has been collected", "Your uniform has been collected. Thank you."],
        cancelled: ["Your uniform order was cancelled", `Your uniform order was cancelled${o.cancel_reason ? `: ${o.cancel_reason}` : "."} Please contact the office if you have questions.`],
      };
      const [subjectText, intro] = msg[o.status] ?? msg.ordered;
      const trackUrl = `${portalSite("students")}/uniform/${o.track_token}`;
      const html = layout(institution, logoUrl, `<p>Dear ${esc(s.first_names || "learner")},</p>
        <p>${esc(intro)}</p>
        ${box(`<strong>${esc(what)}</strong>${o.name_on_uniform ? `<br>Name on the uniform: ${esc(o.name_on_uniform)}` : ""}<br>Amount: ${esc(rand(Number(o.total)))}<br>Student number: ${esc(s.student_number)}`)}
        ${item?.order_note ? `<p style="font-size:13px;color:#b91c1c">${esc(item.order_note)}</p>` : ""}
        ${trackUrl ? `<p>You can see where your order is at any time:</p>${button(trackUrl, "Track my uniform order")}` : ""}
        ${settings?.contact_phone ? `<p style="font-size:13px;color:#475569">Questions? Call ${esc(settings.contact_phone)}.</p>` : ""}`,
        `${esc(institution)} · uniforms`);
      const subject = `${subjectText} – ${institution}`;
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: s.email, name: s.first_names ?? "" }, settings?.contact_email ?? null, subject, html);
      await db.from("email_log").insert({ application_id: null, student_id: o.student_id, email_type: `uniform-${o.status}`, to_email: s.email, subject, success: r.ok, error: r.error });
      if (!r.ok) return json({ error: "Email provider rejected the message", detail: r.error }, 502);
      return json({ sent: s.email });
    }

    // ------------------------------------------------------------------
    // Uniform / stationery reminder to one learner (administrators). The email
    // always goes; SMS and WhatsApp only when they are switched on.
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Payment reminder with the office's own wording (update 129), to one or many learners.
    // ------------------------------------------------------------------
    // "Email: fees up to date" – thanks the learner: nothing is outstanding. Lists the payments received
    // (with dates), the next payment, and attaches the statement PDF. Refused when something is still owed.
    if (run === "fees-up-to-date") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send this email." }, 403);
      const inp = input as { student_id?: unknown; message?: unknown };
      const id = typeof inp.student_id === "string" && /^[0-9a-f-]{36}$/i.test(inp.student_id) ? inp.student_id : "";
      const messageT = typeof inp.message === "string" ? inp.message.trim().slice(0, 5000) : "";
      if (!id) return json({ error: "Choose a learner." }, 400);
      const { data: st } = await db.from("students").select("*").eq("id", id).maybeSingle();
      if (!st) return json({ error: "Learner not found." }, 404);
      if (!st.email) return json({ error: `${st.first_names} ${st.surname} has no email address on their file.` }, 400);
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const { data: plan } = await db.from("student_fee_plans").select("plan, first_month").eq("student_id", id).maybeSingle();
      if (!plan) return json({ error: "This learner has no school fees plan yet, so there is nothing to confirm." }, 400);
      const { data: rows } = await db.rpc("student_fee_schedule", { _student_id: id });
      const schedule = (rows ?? []) as any[];
      const overdue = Math.round(schedule.filter((x) => x.status === "overdue").reduce((n, x) => n + Number(x.balance), 0) * 100) / 100;
      if (overdue > 0) return json({ error: `Not sent: ${st.first_names} still has ${rand(overdue)} outstanding. Use “Email outstanding fees” instead.` }, 400);
      const next = schedule.find((x) => Number(x.balance) > 0) ?? null;
      const history = await paymentHistory(db, st.id, schedule);
      const paid = Math.round(history.reduce((n, h) => n + Number(h.amount), 0) * 100) / 100;
      const left = Math.round(schedule.reduce((n, x) => n + Math.max(0, Number(x.balance)), 0) * 100) / 100;
      const monthly = plan.plan === "monthly";
      // Up to date ≠ fully paid: paid up to the last month in a row that has nothing left, maybe months in advance.
      const todayIso = new Date().toISOString().slice(0, 10);
      let upTo: any = null;
      for (const x of schedule) { if (Number(x.balance) > 0) break; upTo = x; }
      const ahead = schedule.filter((x) => Number(x.balance) <= 0 && String(x.window_opens).slice(0, 10) > todayIso).length;
      const upToWord = upTo ? monthWord(upTo.window_opens) : "";
      const headline = left <= 0 ? "Your school fees are fully paid"
        : ahead > 0 && monthly ? `Your school fees are paid up to ${upToWord} – ${ahead} month${ahead === 1 ? "" : "s"} in advance`
        : "Your school fees are up to date";
      const subline = left <= 0 ? "Thank you! Your course fees are paid in full. Nothing is outstanding."
        : ahead > 0 && monthly ? `Thank you for paying ahead. Nothing is outstanding, and you don't need to pay again until ${next ? fmtDate(next.window_opens) : "your next month"}.`
        : `Thank you for paying on time. Nothing is outstanding on your account today${upToWord && monthly ? ` – you are paid up to ${upToWord}` : ""}.`;
      // The learner's latest invoice (not a quotation, not cancelled).
      const { data: invs } = await db.from("invoices").select("*").eq("student_id", st.id).eq("cancelled", false).order("issue_date", { ascending: false }).limit(5);
      const inv = ((invs ?? []) as any[]).find((x) => x.doc_type !== "quotation") ?? null;
      const me = await callerName();
      const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map((x: string) => esc(x)).join(" · ");
      const cell = "padding:6px 10px;border-bottom:1px solid #e2e8f0";
      const status = (x: any) => Number(x.balance) <= 0
        ? `<span style="color:#065f46;font-weight:bold">${String(x.window_opens).slice(0, 10) > todayIso ? "Paid in advance ✓" : "Paid ✓"}</span>`
        : x === next ? `Next payment – pay ${fmtDate(x.window_opens)} to ${fmtDate(x.due_date)}` : `<span style="color:#64748b">Not due yet</span>`;
      const invRows = schedule.map((x) => `<tr><td style="${cell}">${monthly ? `${esc(monthWord(x.window_opens))} (month ${x.instalment})` : "Tuition fee"}</td>
        <td style="${cell};text-align:right">${rand(Number(x.total_due ?? x.amount))}</td><td style="${cell};text-align:right">${Number(x.paid) > 0 ? rand(Number(x.paid)) : "–"}</td>
        <td style="${cell};text-align:right">${rand(Math.max(0, Number(x.balance)))}</td><td style="${cell}">${status(x)}</td></tr>`).join("");
      const histRows = history.slice(-12).map((h) => `<tr><td style="${cell}">${fmtDate(h.date)}</td><td style="${cell};text-align:right">${rand(Number(h.amount))}</td><td style="${cell}">${esc(h.reference ?? "")}</td></tr>`).join("");
      const words = messageT ? textToHtml(messageT.replace(/\{name\}/g, String(st.first_names ?? ""))) : "";
      const inner = `<p>Dear ${esc(st.first_names)},</p>
        <div style="margin:14px 0;padding:14px 16px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0">
          <div style="font-size:18px;font-weight:bold;color:#065f46">✓ ${esc(headline)}</div>
          <div style="color:#065f46">${esc(subline)}</div>
        </div>
        ${words}
        <table style="border-collapse:collapse;margin:10px 0;font-size:14px">
          <tr><td style="${cell}">Student number</td><td style="${cell};font-weight:bold">${esc(st.student_number ?? "")}</td></tr>
          ${upToWord && monthly ? `<tr><td style="${cell}">Paid up to</td><td style="${cell};font-weight:bold;color:#065f46">${esc(upToWord)}${ahead ? ` (${ahead} month${ahead === 1 ? "" : "s"} in advance)` : ""}</td></tr>` : ""}
          <tr><td style="${cell}">Total paid so far</td><td style="${cell};font-weight:bold">${rand(paid)}</td></tr>
          <tr><td style="${cell}">Outstanding today</td><td style="${cell};font-weight:bold;color:#065f46">${rand(0)}</td></tr>
          ${next ? `<tr><td style="${cell}">Next payment</td><td style="${cell};font-weight:bold">${rand(Number(next.balance))} – pay between ${fmtDate(next.window_opens)} and ${fmtDate(next.due_date)}</td></tr>` : ""}
          <tr><td style="${cell}">${left > 0 ? "Still to pay for the course (later months)" : "Course fees"}</td><td style="${cell};font-weight:bold${left > 0 ? "" : ";color:#065f46"}">${left > 0 ? rand(left) : "Fully paid ✓"}</td></tr>
        </table>
        <p style="margin:16px 0 4px;font-weight:bold">Your invoice – school fees${inv ? ` (invoice ${esc(inv.invoice_number)})` : ""}</p>
        <table style="border-collapse:collapse;font-size:13px"><tr><th style="${cell};text-align:left">Month</th><th style="${cell};text-align:right">Fee</th><th style="${cell};text-align:right">Paid</th><th style="${cell};text-align:right">Still owing</th><th style="${cell};text-align:left">Status</th></tr>${invRows}</table>
        ${histRows ? `<p style="margin:16px 0 4px;font-weight:bold">Payments we received${history.length > 12 ? " (last 12)" : ""}</p>
          <table style="border-collapse:collapse;font-size:14px"><tr><th style="${cell};text-align:left">Date</th><th style="${cell};text-align:right">Amount</th><th style="${cell};text-align:left">Reference</th></tr>${histRows}</table>` : ""}
        <p>Your up-to-date invoice is attached as a PDF. Please keep it for your records.</p>`;
      const html = layout(institution, logoUrl, inner + signOff(me.name, institution, contact), `${esc(institution)} · school fees invoice for student ${esc(st.student_number)}`);
      const subject = left <= 0 ? "Thank you – your school fees are fully paid"
        : ahead > 0 && monthly ? `Thank you – school fees paid up to ${upToWord}` : "Thank you – your school fees are up to date";
      const pdf = await statementPdf({ institution, logoUrl, settings, st, schedule, overdue: 0, total: 0, next, monthly, history, paid: { invoiceNo: inv?.invoice_number ?? null } });
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
        { email: st.email, name: `${st.first_names} ${st.surname}` }, settings?.contact_email ?? null, subject, html, pdf ? { attachment: [pdf] } : {});
      const logRow = { application_id: null, student_id: st.id, email_type: "fees-up-to-date", to_email: st.email, subject, success: r.ok, error: r.error,
        message_id: (r as { messageId?: string | null }).messageId ?? null, sent_by: me.id };
      let { error: logErr } = await db.from("email_log").insert(logRow);
      if (logErr) { const { message_id: _m, sent_by: _s, ...older } = logRow; ({ error: logErr } = await db.from("email_log").insert(older)); }
      return r.ok ? json({ sent: st.email }) : json({ error: `Not sent: ${r.error}` }, 502);
    }

    if (run === "payment-reminder-send") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send payment reminders." }, 403);
      const inp = input as { student_ids?: unknown; subject?: unknown; message?: unknown; sms?: unknown; whatsapp?: unknown };
      const ids = (Array.isArray(inp.student_ids) ? inp.student_ids : []).filter((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 300) as string[];
      const subjectT = typeof inp.subject === "string" ? inp.subject.trim().slice(0, 200) : "";
      const messageT = typeof inp.message === "string" ? inp.message.trim().slice(0, 5000) : "";
      if (!ids.length) return json({ error: "Choose at least one learner." }, 400);
      if (!messageT) return json({ error: "Type the message." }, 400);
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const pct = Number(settings?.late_penalty_percent ?? 33);
      const me = await callerName();
      const out = { sent: 0, failed: 0, skipped: 0, details: [] as string[] };
      for (const id of ids) {
        const { data: st } = await db.from("students").select("*").eq("id", id).maybeSingle();
        if (!st) { out.skipped++; continue; }
        if (st.academy_funded && !(await planForOtherCourse(db, [st])).has(st.id)) { out.skipped++; out.details.push(`${st.first_names} ${st.surname}: academy bursary – the academy pays, no reminder`); continue; }
        if (st.fees_not_due) { out.skipped++; out.details.push(`${st.first_names} ${st.surname}: school fees not due yet (on hold) – no reminder`); continue; }
        const { data: plan } = await db.from("student_fee_plans").select("plan, first_month").eq("student_id", id).maybeSingle();
        if (plan ? String(plan.first_month).slice(0, 7) > new Date().toISOString().slice(0, 7) : await notStartedYet(db, st)) {
          out.skipped++; out.details.push(`${st.first_names} ${st.surname}: has not started yet – no school fees due`); continue;
        }
        const { data: rows } = plan ? await db.rpc("student_fee_schedule", { _student_id: id }) : { data: [] };
        const schedule = (rows ?? []) as any[];
        const overdue = schedule.filter((x) => x.status === "overdue").reduce((n, x) => n + Number(x.balance), 0);
        const next = schedule.find((x) => (x.status === "open" || x.status === "upcoming") && Number(x.balance) > 0) ?? null;
        const total = Math.round((overdue + Number(next?.balance ?? 0)) * 100) / 100;
        // Already paid for this month (nothing late, the next payment is more than a month away): no reminder.
        const dueInDays = next ? (new Date(String(next.due_date).slice(0, 10)).getTime() - Date.now()) / 86400_000 : Infinity;
        if (overdue <= 0 && dueInDays > 31) { out.skipped++; out.details.push(`${st.first_names} ${st.surname}: already paid for this month – no reminder`); continue; }
        const vars = { name: String(st.first_names ?? ""), amount: rand(total), month_fee: rand(Number(next?.balance ?? 0)), overdue: rand(overdue),
          opens: next ? fmtDate(next.window_opens) : "", due: next ? fmtDate(next.due_date) : "", reference: payRef(st), late_fee: `${pct}%`, student_number: String(st.student_number ?? "") };
        const subject = subjectT ? fillReminder(subjectT, vars)
          : overdue > 0 ? `School fees statement – ${rand(overdue)} outstanding, ${rand(total)} to pay now`
          : next ? `Payment reminder – ${rand(total)} school fees due by ${fmtDate(next.due_date)}` : "School fees reminder";
        const history = await paymentHistory(db, st.id, schedule);
        const html = paymentReminderHtml({ institution, logoUrl, siteUrl: portalSite("students"), settings, st, monthly: plan?.plan === "monthly", pct,
          row: next, overdue, total, words: textToHtml(fillReminder(messageT, vars)), schedule, history,
          footer: `${esc(institution)} · payment reminder for student ${esc(st.student_number)}` });
        if (!st.email) { out.skipped++; out.details.push(`${st.first_names} ${st.surname}: no email address${inp.sms === true || inp.whatsapp === true ? " (SMS / WhatsApp only)" : ""}`); }
        const pdf = st.email && (overdue > 0 || next) ? await statementPdf({ institution, logoUrl, settings, st, schedule, overdue, total, next, monthly: plan?.plan === "monthly", history }) : null;
        const r = st.email ? await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
          { email: st.email, name: `${st.first_names} ${st.surname}` }, settings?.contact_email ?? null, subject, html, pdf ? { attachment: [pdf] } : {}) : null;
        if (r) {
        const logRow = { application_id: null, student_id: st.id, email_type: "payment-reminder-manual", to_email: st.email, subject, success: r.ok, error: r.error,
          message_id: (r as { messageId?: string | null }).messageId ?? null, sent_by: me.id };
        let { error: logErr } = await db.from("email_log").insert(logRow);
        if (logErr) { const { message_id: _m, sent_by: _s, ...older } = logRow; ({ error: logErr } = await db.from("email_log").insert(older)); }
        if (r.ok) out.sent++; else { out.failed++; out.details.push(`${st.first_names} ${st.surname}: ${r.error}`); }
        }
        if (inp.sms === true) {
          const plain = fillReminder(messageT, vars).replace(/\s+/g, " ").trim();
          const money = overdue > 0 ? ` Outstanding ${rand(overdue)}: ${owingLine(schedule, next?.instalment)}. To pay now ${rand(total)}${next ? ` by ${fmtDate(next.due_date)}` : ""}.`
            : next ? ` Next payment ${rand(total)} by ${fmtDate(next.due_date)}.` : "";
          await sendSms(db, apiKey, { id: null, student_id: st.id, phone: st.phone, alternative_phone: st.alternative_phone }, "payment-reminder",
            `${institution}: Hi ${st.first_names}, ${plain}${money} Ref: ${payRef(st)}.${st.email && overdue > 0 ? " Statement sent by email." : ""} Already paid? Send proof to the office.`.slice(0, 480));
        }
        if (inp.whatsapp === true) await paymentWhatsApp(db, st, schedule, overdue, total, next);
      }
      return json({ sent: out.sent ? "ok" : "", message: `Sent to ${out.sent} learner${out.sent === 1 ? "" : "s"}${out.failed ? `, ${out.failed} failed` : ""}${out.skipped ? `, ${out.skipped} skipped` : ""}.`, ...out });
    }

    if (run === "learner-reminder") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send reminders." }, 403);
      const inp = input as { student_id?: unknown; kind?: unknown };
      const kind = inp.kind === "uniform" || inp.kind === "stationery" ? inp.kind : null;
      if (!kind) return json({ error: "kind must be uniform or stationery" }, 400);
      if (typeof inp.student_id !== "string" || !/^[0-9a-f-]{36}$/i.test(inp.student_id)) return json({ error: "student_id is required" }, 400);
      const { data: st } = await db.from("students").select("*").eq("id", inp.student_id).maybeSingle();
      if (!st) return json({ error: "Learner not found" }, 404);
      if (!st.email) return json({ error: "This learner has no email address on their file." }, 400);
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const contactPhone: string = settings?.contact_phone ?? "";
      const first = String(st.first_names ?? "").trim().split(/\s+/)[0] || "learner";
      let subject: string;
      let inner: string;
      let smsText: string;
      let included: string[] = [];
      if (kind === "uniform") {
        const [{ data: items }, { data: orders }, { data: extraCourses }] = await Promise.all([
          db.from("uniform_items").select("*").eq("active", true).order("sort_order").order("name"),
          db.from("uniform_orders").select("item_id, item_name, status").eq("student_id", st.id).neq("status", "cancelled"),
          db.from("student_courses").select("qualification_id").eq("student_id", st.id).eq("status", "active"),
        ]);
        // Main course plus any other active course (same rule as the order screen).
        const myCourses = [st.qualification_id, ...((extraCourses ?? []) as any[]).map((c) => c.qualification_id)].filter(Boolean) as string[];
        // Their gender from the registration: female / male uniforms plus the ones for everyone.
        const g = String(st.gender ?? "").trim().toLowerCase();
        const gender = g.startsWith("f") ? "female" : g.startsWith("m") ? "male" : null;
        const forMe = ((items ?? []) as any[]).filter((i) => {
          if (gender && i.gender && i.gender !== "all" && i.gender !== gender) return false;
          if (!i.gender && gender) {
            // Before update 082: go by the name (Female … / Male …).
            const n = String(i.name ?? "").toLowerCase();
            if ((n.startsWith("female") && gender !== "female") || (n.startsWith("male") && gender !== "male")) return false;
          }
          const list = (i.qualification_ids ?? []) as string[];
          if (i.audience === "only") return myCourses.some((c) => list.includes(c));
          if (i.audience === "except") return !myCourses.some((c) => list.includes(c));
          return true;
        });
        const ordered = new Set(((orders ?? []) as any[]).map((o) => o.item_id ?? o.item_name));
        // The learner's own uniform page: order, pay with PayFast and track orders.
        const myUniform = uniformOrderUrl(st.uniform_token);
        const payOnline = !!settings?.payfast_enabled && !!payfastConfig();
        const canOrder = forMe.some((i) => Number(i.price) > 0);
        included = forMe.map((i) => i.name);
        const rows = forMe.map((i) => {
          // Colours for this learner's gender only (e.g. golf shirt: pink for females, green for males).
          const cg = (i.colour_genders ?? {}) as Record<string, string>;
          const allColours = (i.colours ?? []) as string[];
          const keep = allColours.map((c) => !gender || !cg[c] || cg[c] === "all" || cg[c] === gender);
          const myColours = allColours.filter((_, k) => keep[k]);
          const extra = Object.entries((i.size_prices ?? {}) as Record<string, number>).map(([sz, p]) => `${sz}: ${rand(Number(p))}`).join(", ");
          const bits = [
            myColours.length ? `${myColours.length === 1 ? "Colour" : "Colours"}: ${myColours.join(", ")}` : "",
            i.sizes?.length ? `Sizes: ${i.sizes.join(", ")}` : "",
          ].filter(Boolean).join(" · ");
          const done = ordered.has(i.id) || ordered.has(i.name);
          // The uniform's pictures (one per colour), from the public uniform-images folder.
          const pics = ((i.images ?? []) as string[]).map((path, k) => (allColours.length > 1 && !keep[k] ? "" : path)).filter(Boolean).slice(0, 4).map((path, k) => {
            const url = /^https?:/.test(path) ? path : path.startsWith("/") ? (siteUrl ? `${siteUrl}${path}` : "")
              : `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/uniform-images/${path.split("/").map(encodeURIComponent).join("/")}`;
            if (!url) return "";
            const colour = (allColours.length > 1 ? myColours : allColours)[k];
            return `<td style="padding:0 8px 0 0;vertical-align:top;text-align:center"><img src="${esc(url)}" alt="${esc(i.name)}" width="120" style="display:block;width:120px;height:auto;max-height:150px;border:1px solid #e2e8f0;border-radius:8px;background:#fff">${colour ? `<span style="font-size:11px;color:#64748b">${esc(colour)}</span>` : ""}</td>`;
          }).join("");
          const picRow = pics ? `<table role="presentation" style="border-collapse:collapse;margin-top:6px"><tr>${pics}</tr></table>` : "";
          return `<tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;vertical-align:top"><strong>${esc(i.name)}</strong>${done ? ' <span style="color:#15803d">(already ordered)</span>' : ""}${bits ? `<br><span style="font-size:12px;color:#64748b">${esc(bits)}</span>` : ""}${i.order_note ? `<br><span style="font-size:12px;color:#b91c1c">${esc(i.order_note)}</span>` : ""}${picRow}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap;vertical-align:top">${Number(i.price) > 0 ? esc(rand(Number(i.price))) : '<span style="font-size:12px;color:#64748b">Price: ask the office</span>'}${extra ? `<br><span style="font-size:11px;color:#64748b">${esc(extra)}</span>` : ""}</td></tr>`;
        }).join("");
        subject = `Reminder: please order your uniform – ${institution}`;
        inner = `<p>Dear ${esc(first)},</p>
          <p>This is a friendly reminder to <strong>order and pay for your uniform</strong> before classes start. Learners must wear the full uniform in class and during practical training. These are the uniforms for you:</p>
          ${rows ? `<table style="width:100%;border-collapse:collapse;font-size:14px;margin:12px 0">${rows}</table>` : ""}
          ${canOrder ? `<p><strong>Order online:</strong> press the button below, choose your uniform${forMe.some((i) => i.colours?.length) ? ", colour" : ""}, size and how many you need. ${payOnline ? "Then pay securely by card or Instant EFT with PayFast, <strong>or</strong> if you paid by EFT / at the bank, upload your proof of payment." : "Pay by EFT / at the bank with the details below and upload your proof of payment."} No login is needed.</p>
          ${button(myUniform, "Order my uniform")}` : ""}
          <p>${canOrder ? "You can also order at the office" : "To order: tell the office which item, size and quantity you need, and send your proof of payment"}. Please use your name and surname <strong>${esc(payRef(st))}</strong> as the payment reference. Fees and payments are handled only at the admin desk or on your student portal – not by your facilitator.</p>
          ${settings?.account_number ? box(`<strong>Banking details</strong><br>${esc(settings.bank_name ?? "")}<br>Account name: ${esc(settings.account_name ?? "")}<br>Account number: ${esc(settings.account_number)}${settings.branch_code ? `<br>Branch code: ${esc(settings.branch_code)}` : ""}`) : ""}
          <p>Once your order is placed you can follow it on the same page: <a href="${esc(myUniform)}">my uniform orders</a> shows every order and where it is (ordered, ready to collect, collected).</p>`;
        smsText = `${institution}: Hi ${first}, a reminder to order and pay for your uniform before classes start. The items, sizes and prices were emailed to you.${contactPhone ? ` Questions: ${contactPhone}` : ""}`;
      } else {
        const lines = String(settings?.stationery_list ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (!lines.length) return json({ error: "The stationery list is empty – fill it in under System Settings → Institution." }, 400);
        const li = lines.map((l) => l.startsWith("*") ? `<li><strong>${esc(l.slice(1).trim())}</strong></li>` : `<li>${esc(l)}</li>`).join("");
        subject = `Reminder: stationery and documents to bring – ${institution}`;
        inner = `<p>Dear ${esc(first)},</p>
          <p>This is a friendly reminder of the <strong>stationery and documents</strong> every learner needs. Please have them with you from the first day of class.</p>
          ${box(`<strong>Learner stationery &amp; document requirements</strong><ul style="margin:8px 0 0;padding-left:20px;line-height:1.7">${li}</ul>`)}`;
        smsText = `${institution}: Hi ${first}, a reminder to bring your stationery and documents (incl. updated CV and copy of ID) from the first day of class. The full list was emailed to you.${contactPhone ? ` Questions: ${contactPhone}` : ""}`;
      }
      const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map((x: string) => esc(x)).join(" · ");
      const me = await callerName();
      const html = layout(institution, logoUrl, inner + signOff(me.name, institution, contact), `${esc(institution)} · ${kind === "uniform" ? "uniforms" : "stationery"}`);
      const type = `${kind}_reminder`;
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: st.email, name: st.first_names ?? "" }, settings?.contact_email ?? null, subject, html);
      await db.from("email_log").insert({ application_id: null, student_id: st.id, email_type: type, to_email: st.email, subject, success: r.ok, error: r.error });
      if (!r.ok) return json({ error: "Email provider rejected the message", detail: r.error }, 502);
      // Extra channels – only when switched on; a problem there never stops the email.
      const person = { id: null, student_id: st.id, phone: st.phone, alternative_phone: st.alternative_phone };
      await sendSms(db, apiKey, person, type, smsText).catch(() => {});
      await sendWhatsApp(db, person, type, [first]).catch(() => {});
      return json({ sent: st.email, items: kind === "uniform" ? included : undefined });
    }

    if (run === "staff-message") {
      if (!(await callerIsManagement())) return json({ error: "Only Management can notify staff." }, 403);
      const ids = (input as { message_ids?: unknown }).message_ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 300 || !ids.every((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x))) return json({ error: "message_ids is required" }, 400);
      const [{ data: msgs }, { data: settings }] = await Promise.all([
        db.from("staff_messages").select("*").in("id", ids),
        db.from("institution_settings").select("*").maybeSingle(),
      ]);
      const list = ((msgs ?? []) as any[]).filter((m) => m.from_management);
      const staffIds = [...new Set(list.map((m) => m.staff_id))];
      const { data: staff } = staffIds.length ? await db.from("staff_members").select("id, first_names, email").in("id", staffIds) : { data: [] };
      const staffMap = new Map(((staff ?? []) as any[]).map((s) => [s.id, s]));
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      let sent = 0;
      let skipped = 0;
      for (const m of list) {
        const s = staffMap.get(m.staff_id);
        if (!s?.email) { skipped++; continue; }
        const preview = String(m.body).length > 600 ? String(m.body).slice(0, 600) + "…" : String(m.body);
        const html = layout(institution, logoUrl, `<p>Dear ${esc(s.first_names || "colleague")},</p>
          <p>You have a new message from management:</p>
          ${box(boldHtml(esc(preview)).replace(/\n/g, "<br>"))}
          ${m.attachment_name ? `<p style="font-size:13px;color:#475569">Attachment: ${esc(m.attachment_name)} (open it in your staff portal)</p>` : ""}
          <p>Please log in to your staff portal to read and reply.</p>
          ${button(`${portalSite("admin")}/my-portal?tab=messages`, "Open my staff portal")}`,
          `${esc(institution)} · staff portal`);
        const subject = `New message from ${institution}`;
        const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: s.email, name: s.first_names ?? "" }, settings?.contact_email ?? null, subject, html);
        await db.from("email_log").insert({ application_id: null, student_id: null, email_type: "staff-message", to_email: s.email, subject, success: r.ok, error: r.error });
        if (r.ok) sent++;
      }
      if (!sent) return json({ skipped: skipped ? "The staff member has no email address on their staff file." : "Nothing to send." });
      return json({ sent: `${sent} email${sent === 1 ? "" : "s"}` });
    }

    // ------------------------------------------------------------------
    // Timetable email to a class's learners and / or facilitators (admins)
    // ------------------------------------------------------------------
    if (run === "timetable") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send timetables." }, 403);
      const t = input as { group_id?: unknown; period?: unknown; start?: unknown; to_learners?: unknown; to_facilitators?: unknown; message?: unknown; student_ids?: unknown; emails?: unknown };
      // Individual learners (picked from the system) and / or typed email addresses.
      const pickedIds = (Array.isArray(t.student_ids) ? t.student_ids : []).filter((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200) as string[];
      const typedEmails = [...new Set(String(typeof t.emails === "string" ? t.emails : "").split(/[,;\s]+/).map((x) => cleanEmail(x)).filter(Boolean) as string[])].slice(0, 50);
      const groupId = typeof t.group_id === "string" && /^[0-9a-f-]{36}$/i.test(t.group_id) ? t.group_id : null;
      const period = t.period === "month" ? "month" : "week";
      const startRaw = typeof t.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.start) ? t.start : null;
      if (!groupId || !startRaw) return json({ error: "group_id and start are required" }, 400);
      if (!t.to_learners && !t.to_facilitators && !pickedIds.length && !typedEmails.length) return json({ error: "Choose who gets the timetable." }, 400);
      const message = typeof t.message === "string" ? t.message.trim().slice(0, 2000) : "";

      // Period: Monday–Sunday of that week, or the 1st to the last day of that month.
      const dow = (iso: string) => ((new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
      const from = period === "week" ? addDays(startRaw, 1 - dow(startRaw)) : startRaw.slice(0, 8) + "01";
      const to = period === "week" ? addDays(from, 6) : (() => { const d = new Date(from + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); })();

      const [{ data: group }, { data: settings }, { data: slots }, { data: events }, { data: gms }] = await Promise.all([
        db.from("learner_groups").select("*").eq("id", groupId).maybeSingle(),
        db.from("institution_settings").select("*").maybeSingle(),
        db.from("timetable_slots").select("*").eq("group_id", groupId),
        db.from("timetable_events").select("*").gte("event_date", from).lte("event_date", to),
        db.from("group_modules").select("facilitator_id").eq("group_id", groupId),
      ]);
      if (!group) return json({ error: "Class not found" }, 404);
      const evs = ((events ?? []) as any[]).filter((e) => !e.group_id || e.group_id === groupId);
      const sl = (slots ?? []) as any[];
      const modIds = [...new Set(sl.map((s) => s.module_id).filter(Boolean))];
      const facIds = [...new Set([...sl.map((s) => s.facilitator_id), ...evs.map((e) => e.facilitator_id), group.facilitator_id, ...((gms ?? []) as any[]).map((g) => g.facilitator_id)].filter(Boolean))] as string[];
      const [{ data: mods }, { data: profs }] = await Promise.all([
        modIds.length ? db.from("modules").select("id, code, title").in("id", modIds) : Promise.resolve({ data: [] }),
        facIds.length ? db.from("profiles").select("id, full_name, email").in("id", facIds) : Promise.resolve({ data: [] }),
      ]);
      const modMap = new Map(((mods ?? []) as any[]).map((m) => [m.id, m]));
      const profMap = new Map(((profs ?? []) as any[]).map((p) => [p.id, p]));
      const active = (s: any, iso: string) => (!s.valid_from || String(s.valid_from) <= iso) && (!s.valid_to || String(s.valid_to) >= iso);
      const KIND: Record<string, string> = { event: "Event", assessment: "Assessment", practical: "Practical", no_class: "No class" };

      // One row per item, date by date.
      const td = "padding:5px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top";
      let rows = "";
      let count = 0;
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const dayEvents = evs.filter((e) => String(e.event_date).slice(0, 10) === d);
        const noClass = dayEvents.some((e) => e.kind === "no_class");
        const items: { time: string; what: string; who: string; venue: string; style?: string }[] = [];
        if (!noClass) for (const s of sl.filter((s) => s.day_of_week === dow(d) && active(s, d))) {
          const m = s.module_id ? modMap.get(s.module_id) : null;
          items.push({ time: `${fmtTime(s.start_time)}–${fmtTime(s.end_time)}`, what: esc(m ? `${m.code ? m.code + " · " : ""}${m.title}` : "Class"), who: profMap.get(s.facilitator_id)?.full_name ?? "", venue: s.venue ?? "" });
        }
        for (const e of dayEvents) items.push({
          time: e.start_time ? `${fmtTime(e.start_time)}${e.end_time ? "–" + fmtTime(e.end_time) : ""}` : "All day",
          what: `<strong>${esc(KIND[e.kind] ?? "Event")}:</strong> ${esc(e.title)}${e.notes ? `<br><span style="color:#64748b">${esc(e.notes)}</span>` : ""}`,
          who: profMap.get(e.facilitator_id)?.full_name ?? "", venue: e.venue ?? "", style: e.kind === "no_class" ? "background:#fef2f2" : "background:#fefce8",
        });
        if (!items.length) continue;
        items.sort((a, b) => a.time.localeCompare(b.time));
        count += items.length;
        rows += items.map((it, i) => `<tr style="${it.style ?? ""}">${i === 0 ? `<td rowspan="${items.length}" style="${td};font-weight:bold;background:#f0fdf4">${esc(fmtDate(d))}</td>` : ""}<td style="${td};white-space:nowrap">${esc(it.time)}</td><td style="${td}">${it.what}</td><td style="${td}">${esc(it.who)}</td><td style="${td}">${esc(it.venue)}</td></tr>`).join("");
      }
      if (!count) return json({ skipped: "There is nothing on the timetable for this class in that period." });

      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const label = period === "week" ? `week of ${fmtDate(from)}` : new Date(from + "T00:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });
      const table = `<table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:12px"><tr style="background:${GREEN};color:#fff;text-align:left"><th style="padding:6px 8px">Date</th><th style="padding:6px 8px">Time</th><th style="padding:6px 8px">What</th><th style="padding:6px 8px">Facilitator</th><th style="padding:6px 8px">Venue</th></tr>${rows}</table>`;
      const subject = `Timetable: ${group.name} – ${label}`;

      const recipients: { email: string; name: string; student_id: string | null }[] = [];
      if (t.to_learners) {
        const { data: sts } = await db.from("students").select("id, first_names, surname, email, status").eq("group_id", groupId).in("status", ["active", "pending"]);
        const paused = await pausedLearners(db);
        for (const s of (sts ?? []) as any[]) if (s.email && !paused.has(s.id)) recipients.push({ email: s.email, name: `${s.first_names ?? ""} ${s.surname ?? ""}`.trim(), student_id: s.id });
      }
      if (t.to_facilitators) for (const id of facIds) { const p = profMap.get(id); if (p?.email) recipients.push({ email: p.email, name: p.full_name ?? "", student_id: null }); }
      // Picked one by one: sent even if their automatic messages are paused (you chose them).
      const noEmail: string[] = [];
      if (pickedIds.length) {
        const { data: sts } = await db.from("students").select("id, first_names, surname, email").in("id", pickedIds);
        for (const s of (sts ?? []) as any[]) {
          const name = `${s.first_names ?? ""} ${s.surname ?? ""}`.trim();
          if (cleanEmail(s.email)) recipients.push({ email: cleanEmail(s.email)!, name, student_id: s.id }); else noEmail.push(name);
        }
      }
      if (typedEmails.length) {
        const { data: known } = await db.from("students").select("id, first_names, surname, email").in("email", typedEmails);
        for (const e of typedEmails) {
          const s = ((known ?? []) as any[]).find((k) => String(k.email ?? "").trim().toLowerCase() === e.toLowerCase());
          recipients.push({ email: e, name: s ? `${s.first_names ?? ""} ${s.surname ?? ""}`.trim() : "", student_id: s?.id ?? null });
        }
      }
      const seen = new Set<string>();
      const list = recipients.filter((r) => { const k = r.email.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      if (!list.length) return json({ skipped: noEmail.length ? `No email address on file for: ${noEmail.join(", ")}.` : "Nobody to send to – the learners / facilitators of this class have no email addresses." });

      let sent = 0;
      let failed = 0;
      for (const r of list) {
        const typed = !r.student_id && typedEmails.includes(r.email);
        const html = layout(institution, logoUrl, `<p>Dear ${esc(r.name.split(" ")[0] || (r.student_id || typed ? "learner" : "colleague"))},</p>
          <p>Here is the timetable for <strong>${esc(group.name)}</strong> for the <strong>${esc(label)}</strong> (${esc(fmtDate(from))} – ${esc(fmtDate(to))}).</p>
          ${message ? box(boldHtml(esc(message)).replace(/\n/g, "<br>")) : ""}
          ${table}
          <p>If anything changes we will let you know. Please contact the office if you have any questions.</p>
          ${typed ? "" : button(r.student_id ? `${portalSite("students")}/my-file` : `${portalSite("facilitator")}/timetables`, "Open CNS-IMS")}`,
          `${esc(institution)} · timetable`);
        const res = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: r.email, name: r.name }, settings?.contact_email ?? null, subject, html);
        await db.from("email_log").insert({ application_id: null, student_id: r.student_id, email_type: "timetable", to_email: r.email, subject, success: res.ok, error: res.error });
        if (res.ok) sent++; else failed++;
      }
      if (!sent) return json({ error: "No emails could be sent", detail: `${failed} failed` }, 502);
      return json({ sent: `${sent} email${sent === 1 ? "" : "s"}${noEmail.length ? ` (no email address on file for: ${noEmail.join(", ")})` : ""}`, failed, total: list.length });
    }

    // ------------------------------------------------------------------
    // Online class: email the learners of the class that an online class was
    // scheduled, changed or cancelled (the portal notice is made by the
    // database). Administrators, or the facilitator who teaches the class.
    // Learners whose automatic messages are paused are skipped.
    // ------------------------------------------------------------------
    if (run === "online-class") {
      const o = input as { session_id?: unknown; kind?: unknown };
      const sessionId = typeof o.session_id === "string" && /^[0-9a-f-]{36}$/i.test(o.session_id) ? o.session_id : null;
      const kind = o.kind === "cancelled" ? "cancelled" : o.kind === "changed" ? "changed" : "scheduled";
      if (!sessionId) return json({ error: "session_id is required" }, 400);
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: who } = token ? await db.auth.getUser(token).catch(() => ({ data: { user: null } })) : { data: { user: null } };
      if (!who?.user) return json({ error: "Please sign in again." }, 401);
      const { data: cs } = await db.from("class_sessions").select("*").eq("id", sessionId).maybeSingle();
      if (!cs || cs.delivery !== "online") return json({ error: "Online class not found" }, 404);
      const { data: roles } = await db.from("user_roles").select("role").eq("user_id", who.user.id);
      const isAdmin = (roles ?? []).some((r: { role: string }) => r.role === "super_admin" || r.role === "admin");
      let allowed = isAdmin;
      if (!allowed && (roles ?? []).some((r: { role: string }) => r.role === "facilitator")) {
        const { data: teaches } = await db.rpc("teaches_group", { _user_id: who.user.id, _group_id: cs.group_id });
        allowed = teaches === true;
      }
      if (!allowed) return json({ error: "Only administrators or the class facilitator can send this." }, 403);

      const [{ data: group }, { data: settings }, { data: mod }, { data: fac }, { data: sts }] = await Promise.all([
        db.from("learner_groups").select("name").eq("id", cs.group_id).maybeSingle(),
        db.from("institution_settings").select("*").maybeSingle(),
        cs.module_id ? db.from("modules").select("code, title").eq("id", cs.module_id).maybeSingle() : Promise.resolve({ data: null }),
        cs.facilitator_id ? db.from("profiles").select("full_name").eq("id", cs.facilitator_id).maybeSingle() : Promise.resolve({ data: null }),
        db.from("students").select("id, first_names, surname, email").eq("group_id", cs.group_id).in("status", ["active", "pending"]),
      ]);
      const paused = await pausedLearners(db);
      const list = ((sts ?? []) as any[]).filter((s) => s.email && !paused.has(s.id));
      if (!list.length) return json({ skipped: "No learner in this class has an email address (or their messages are paused)." });

      const PLATFORM: Record<string, string> = { teams: "Microsoft Teams", google_meet: "Google Meet", zoom: "Zoom", other: "Online" };
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const what = cs.topic || (mod ? `${mod.code ? mod.code + " · " : ""}${mod.title}` : "Online class");
      const when = `${fmtDate(cs.session_date)}, ${fmtTime(cs.start_time)}–${fmtTime(cs.end_time)}`;
      const subject = kind === "cancelled" ? `Cancelled: online class ${fmtDate(cs.session_date)}` : kind === "changed" ? `Changed: online class ${fmtDate(cs.session_date)}` : `Online class: ${what} – ${fmtDate(cs.session_date)}`;
      const rows = [
        ["Class", group?.name ?? ""], ["Topic", what], ["Date and time", when], ["Platform", PLATFORM[cs.platform] ?? "Online"],
        ["Facilitator", fac?.full_name ?? ""], ["Meeting details", cs.meeting_details ?? ""],
      ].filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:4px 8px;color:#64748b">${esc(k)}</td><td style="padding:4px 8px;font-weight:bold">${esc(v).replace(/\n/g, "<br>")}</td></tr>`).join("");
      let sent = 0;
      let failed = 0;
      for (const s of list) {
        const name = `${s.first_names ?? ""} ${s.surname ?? ""}`.trim();
        const intro = kind === "cancelled"
          ? `<p>The online class below is <strong>cancelled</strong>.${cs.cancel_reason ? ` Reason: ${esc(cs.cancel_reason)}` : ""}</p>`
          : kind === "changed" ? `<p>The details of your online class have <strong>changed</strong>. Here are the new details:</p>`
          : `<p>An online class has been scheduled for your class.</p>`;
        const html = layout(institution, logoUrl, `<p>Dear ${esc(s.first_names || "learner")},</p>${intro}
          <table style="border-collapse:collapse;font-size:14px;margin:10px 0">${rows}</table>
          ${kind !== "cancelled" && cs.meeting_url ? button(cs.meeting_url, `Join on ${PLATFORM[cs.platform] ?? "the meeting"}`) : ""}
          <p>Please join on time and keep your camera on when asked. Attendance is taken for online classes too.</p>
          ${siteUrl ? `<p><a href="${portalSite("students")}/my-classes">See all your classes in your portal</a></p>` : ""}`,
          `${esc(institution)} · online class`);
        const res = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: s.email, name }, settings?.contact_email ?? null, subject, html);
        await db.from("email_log").insert({ application_id: null, student_id: s.id, email_type: "online_class", to_email: s.email, subject, success: res.ok, error: res.error });
        if (res.ok) sent++; else failed++;
      }
      if (!sent) return json({ error: "No emails could be sent", detail: `${failed} failed` }, 502);
      return json({ sent: `${sent} email${sent === 1 ? "" : "s"}`, failed, total: list.length });
    }

    // ------------------------------------------------------------------
    // Login access emails
    //   access-approved  Management approved a registration: send the person
    //                    their details and the login link.
    //   login-details    Send someone their details and a link to set a new
    //                    password (also for "I forgot my password"). With a
    //                    staff file that has no login yet, Management can create
    //                    the login here (needs role + management security code).
    //   forgot-password  Public: the sign-in page's "Forgot password?".
    // ------------------------------------------------------------------
    if (run === "access-approved" || run === "login-details" || run === "forgot-password" || run === "registration-notice") {
      const ROLE_NAMES: Record<string, string> = { super_admin: "Management", admin: "Administrator", facilitator: "Facilitator", staff: "Staff", student: "Learner" };
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      // Each person's links open their own portal (the page they are on for "Forgot password?").
      const siteFor = (roles: string[]) => (roles.length ? portalSite(portalForRoles(roles)) : siteUrl);
      const validEmail = (v: unknown) => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const me = await caller();
      const who = { user: me ? { id: me.id } : null };
      const callerRoles: string[] = me?.roles ?? [];
      const isManagement = callerRoles.includes("super_admin");
      const isAdmin = isManagement || callerRoles.includes("admin");

      // A one-time link straight to our own "Choose your password" page. The
      // page checks the code only when the person saves their new password, so
      // email scanners that open links cannot use it up, and no Supabase
      // redirect settings are needed.
      async function passwordLink(email: string, type: "recovery" | "invite", fullName?: string, requestedAs = "staff", site = siteUrl) {
        const setPasswordUrl = `${site}/set-password`;
        const { data, error } = await db.auth.admin.generateLink(type === "invite"
          ? { type, email, options: { redirectTo: setPasswordUrl, data: { full_name: fullName ?? "", requested_as: requestedAs } } }
          : { type, email, options: { redirectTo: setPasswordUrl } });
        if (error) throw error;
        const hashed = data.properties?.hashed_token as string | undefined;
        const link = setPasswordUrl && hashed
          ? `${setPasswordUrl}?token_hash=${encodeURIComponent(hashed)}&type=${type}&email=${encodeURIComponent(email)}`
          : (data.properties?.action_link as string);
        return { link, userId: data.user?.id as string | undefined };
      }

      async function sendAccessEmail(opts: { to: string; name: string; roles: string[]; kind: "approved" | "details" | "invite" | "forgot"; link?: string; note?: string }) {
        const first = opts.name.split(" ")[0] || "there";
        const loginUrl = `${siteFor(opts.roles)}/login`;
        const roleText = opts.roles.map((r) => ROLE_NAMES[r] ?? r).join(", ");
        const intro = {
          approved: `Good news – Management has <strong>approved your registration</strong> on CNS-IMS, the ${esc(institution)} system.`,
          details: `Here are your login details for CNS-IMS, the ${esc(institution)} system.`,
          invite: `A login has been created for you on CNS-IMS, the ${esc(institution)} system. Please choose your own password using the button below.`,
          forgot: `We received a request to reset your CNS-IMS password. If this was not you, you can ignore this email – your password stays the same.`,
        }[opts.kind];
        const details = box(`<strong>Your login details</strong><br>
          Login (email): <strong>${esc(opts.to)}</strong><br>
          ${roleText ? `Access: <strong>${esc(roleText)}</strong><br>` : ""}
          ${loginUrl ? `Login page: <a href="${loginUrl}">${esc(loginUrl)}</a>` : ""}`);
        const body = `<p>Dear ${esc(first)},</p><p>${intro}</p>
          ${opts.kind !== "forgot" ? details : ""}
          ${opts.note ? `<p>${esc(opts.note)}</p>` : ""}
          ${opts.link
            ? `${button(opts.link, opts.kind === "invite" ? "Choose my password" : opts.kind === "forgot" ? "Choose a new password" : "Set a new password")}
               <p style="font-size:13px;color:#475569">This button works once and expires after a short while. ${opts.kind === "invite" ? "After choosing your password, sign in on the login page with your email address." : "Need a new one? Use \"Forgot password?\" on the login page."}</p>`
            : loginUrl ? button(loginUrl, "Go to the login page") : ""}
          ${opts.kind === "approved" ? `<p>Forgot your password? Click <strong>Forgot password?</strong> on the login page and we will email you a link.</p>` : ""}
          <p>Never share your password with anyone. If you have any questions, contact the office.</p>`;
        const subject = {
          approved: `Your CNS-IMS access is approved – ${institution}`,
          details: `Your CNS-IMS login details – ${institution}`,
          invite: `Your CNS-IMS login – ${institution}`,
          forgot: `Reset your CNS-IMS password – ${institution}`,
        }[opts.kind];
        const html = layout(institution, logoUrl, body, `${esc(institution)} · CNS-IMS login`);
        const r = await sendEmail(apiKey!, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
          { email: opts.to, name: opts.name }, settings?.contact_email ?? null, subject, html);
        // Keep it on the learner's file (history of login links), with who sent it.
        const likeSafe = opts.to.trim().replace(/[\\%_]/g, (c) => "\\" + c);
        const { data: lf } = await db.from("students").select("id").ilike("email", likeSafe).limit(1);
        const row = { application_id: null, student_id: lf?.[0]?.id ?? null, email_type: `login-${opts.kind}`, to_email: opts.to, subject, success: r.ok, error: r.error };
        const { error: logErr } = await db.from("email_log").insert({ ...row, sent_by: who?.user?.id ?? null });
        if (logErr) await db.from("email_log").insert(row); // before database update 058
        return r;
      }

      if (run === "forgot-password") {
        if (!siteUrl) return json({ fallback: true });
        // Always the same answer, so nobody can find out which emails are registered.
        const email = String((input as { email?: unknown }).email ?? "").trim().toLowerCase();
        if (!validEmail(email)) return json({ ok: true });
        const { data: prof } = await db.from("profiles").select("id, full_name, email, access_status").eq("email", email).maybeSingle();
        if (!prof || prof.access_status === "rejected") return json({ ok: true });
        const since = new Date(Date.now() - 5 * 60_000).toISOString();
        const { data: recent } = await db.from("email_log").select("id").like("email_type", "login-%").eq("to_email", prof.email).gte("created_at", since).limit(1);
        if (recent?.length) return json({ ok: true });
        const { link } = await passwordLink(prof.email, "recovery");
        await sendAccessEmail({ to: prof.email, name: prof.full_name ?? "", roles: [], kind: "forgot", link });
        return json({ ok: true });
      }

      // registration-notice: public, sent by the sign-in page right after someone creates an account.
      // Emails every Management user once about a registration that waits for approval.
      if (run === "registration-notice") {
        const email = String((input as { email?: unknown }).email ?? "").trim().toLowerCase();
        if (!validEmail(email)) return json({ ok: true });
        type Reg = { id: string; full_name: string | null; email: string; phone: string | null; requested_as: string | null; requested_portal?: string | null; access_status: string; created_at: string };
        let { data: prof, error: pErr } = await db.from("profiles")
          .select("id, full_name, email, phone, requested_as, requested_portal, access_status, created_at").eq("email", email).maybeSingle();
        if (pErr) ({ data: prof } = await db.from("profiles") // before database update 061
          .select("id, full_name, email, phone, requested_as, access_status, created_at").eq("email", email).maybeSingle());
        const reg = prof as Reg | null;
        // Only a brand-new registration that is still waiting, and only once.
        if (!reg || reg.access_status !== "pending" || Date.now() - new Date(reg.created_at).getTime() > 60 * 60_000) return json({ ok: true });
        const tag = `[${reg.id.slice(0, 8)}]`;
        const { data: done } = await db.from("email_log").select("id").eq("email_type", "registration-notice").like("subject", `%${tag}%`).limit(1);
        if (done?.length) return json({ ok: true });
        const { data: mg } = await db.from("user_roles").select("user_id").eq("role", "super_admin");
        const ids = (mg ?? []).map((m: { user_id: string }) => m.user_id);
        if (!ids.length) return json({ ok: true });
        const { data: people } = await db.from("profiles").select("email, full_name").in("id", ids).eq("access_status", "approved");
        const PORTAL_NAME: Record<string, string> = { students: "Student Portal", admin: "Admin Portal", facilitator: "Facilitator Portal", management: "Management Portal" };
        const name = (reg.full_name ?? "").trim() || reg.email;
        const when = new Date(reg.created_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
        const subject = `New registration waiting for approval: ${name} ${tag}`;
        const body = `<p>Someone has created an account on CNS-IMS and is waiting for Management to approve it.</p>
          ${box(`<strong>${esc(name)}</strong><br>
            Email: ${esc(reg.email)}<br>
            ${reg.phone ? `Cellphone: ${esc(reg.phone)}<br>` : ""}
            Joining as: <strong>${reg.requested_as === "learner" ? "a learner" : reg.requested_as === "staff" ? "a staff member" : "not given"}</strong><br>
            ${reg.requested_portal && PORTAL_NAME[reg.requested_portal] ? `Signed up on: <strong>${PORTAL_NAME[reg.requested_portal]}</strong><br>` : ""}
            Registered: ${esc(when)}`)}
          <p>Nobody can use the account until you approve it. If you don't know this person, reject the registration.</p>
          ${button(`${portalSite("management")}/settings`, "Review in Users & roles")}`;
        const html = layout(institution, logoUrl, body, `${esc(institution)} · CNS-IMS`);
        for (const m of (people ?? []) as { email: string | null; full_name: string | null }[]) {
          if (!m.email || !validEmail(m.email)) continue;
          const r = await sendEmail(apiKey!, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
            { email: m.email, name: m.full_name ?? "" }, null, subject, html);
          await db.from("email_log").insert({ application_id: null, student_id: null, email_type: "registration-notice", to_email: m.email, subject, success: r.ok, error: r.error });
        }
        return json({ ok: true });
      }

      if (!me) return json({ error: "Your sign-in could not be checked. Sign out, sign in again and try once more." }, 401);
      if (!isAdmin) return json({ error: "Only Management and administrators can send login details." }, 403);
      const userId = (input as { user_id?: unknown }).user_id;
      const staffId = (input as { staff_id?: unknown }).staff_id;
      const studentId = (input as { student_id?: unknown }).student_id;
      const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

      if (run === "access-approved") {
        if (!isManagement) return json({ error: "Only Management approves registrations." }, 403);
        if (!isUuid(userId)) return json({ error: "user_id is required" }, 400);
        const { data: prof } = await db.from("profiles").select("id, full_name, email, access_status").eq("id", userId).maybeSingle();
        if (!prof?.email) return json({ skipped: "This account has no email address." });
        if (prof.access_status !== "approved") return json({ error: "This registration is not approved." }, 400);
        const { data: roles } = await db.from("user_roles").select("role").eq("user_id", prof.id);
        const r = await sendAccessEmail({ to: prof.email, name: prof.full_name ?? "", roles: (roles ?? []).map((x: { role: string }) => x.role), kind: "approved" });
        if (!r.ok) return json({ error: "Email could not be sent", detail: r.error }, 502);
        return json({ sent: prof.email });
      }

      // login-details: for an existing login (user_id), a staff file (staff_id) or a learner file (student_id).
      let targetUser: string | null = isUuid(userId) ? (userId as string) : null;
      let staff: { id: string; user_id: string | null; first_names: string; surname: string; email: string | null } | null = null;
      let isLearner = false;
      if (isUuid(staffId)) {
        const { data } = await db.from("staff_members").select("id, user_id, first_names, surname, email").eq("id", staffId).maybeSingle();
        if (!data) return json({ error: "Staff file not found" }, 404);
        staff = data;
        targetUser = data.user_id ?? null;
      } else if (isUuid(studentId)) {
        const { data } = await db.from("students").select("id, user_id, first_names, surname, email, status").eq("id", studentId).maybeSingle();
        if (!data) return json({ error: "Learner file not found" }, 404);
        if (data.status !== "active") return json({ error: "Portal login details are only sent to enrolled learners. Set this learner's status to Active first." }, 400);
        staff = data;
        isLearner = true;
        targetUser = data.user_id ?? null;
      }

      if (targetUser) {
        const { data: prof } = await db.from("profiles").select("id, full_name, email, access_status").eq("id", targetUser).maybeSingle();
        if (!prof?.email) return json({ skipped: "This login has no email address." });
        if (!staff) {
          // A learner's login (sent from Settings → Users & roles): only for enrolled learners.
          const [{ data: lr }, { data: rl }] = await Promise.all([
            db.from("students").select("status").eq("user_id", targetUser).maybeSingle(),
            db.from("user_roles").select("role").eq("user_id", targetUser),
          ]);
          const onlyLearner = (rl ?? []).every((x: { role: string }) => x.role === "student");
          if (lr && lr.status !== "active" && onlyLearner) return json({ error: "Portal login details are only sent to enrolled learners. Set this learner's status to Active first." }, 400);
        }
        if (prof.access_status === "rejected") return json({ error: "This registration was rejected. Management must approve it first." }, 400);
        const { data: roles } = await db.from("user_roles").select("role").eq("user_id", prof.id);
        const { link } = await passwordLink(prof.email, "recovery", undefined, undefined, siteFor((roles ?? []).map((x: { role: string }) => x.role)));
        const r = await sendAccessEmail({ to: prof.email, name: prof.full_name || (staff ? `${staff.first_names} ${staff.surname}` : ""), roles: (roles ?? []).map((x: { role: string }) => x.role), kind: "details", link });
        if (!r.ok) return json({ error: "Email could not be sent", detail: r.error }, 502);
        return json({ sent: prof.email });
      }

      // A staff or learner file without a login: Management creates one and sends the invitation.
      if (!staff) return json({ error: "user_id, staff_id or student_id is required" }, 400);
      if (!isManagement) return json({ error: `This ${isLearner ? "learner" : "staff member"} has no login yet. Only Management can create one.` }, 403);
      const email = (staff.email ?? "").trim().toLowerCase();
      if (!validEmail(email)) return json({ error: `Add a valid email address on the ${isLearner ? "learner" : "staff"} file first.` }, 400);
      const role = isLearner ? "student" : String((input as { role?: unknown }).role ?? "");
      if (!["staff", "facilitator", "admin", "super_admin", "student"].includes(role)) return json({ error: "Choose the access to give." }, 400);
      const key = String((input as { key?: unknown }).key ?? "");
      const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data: check, error: checkErr } = await asCaller.rpc("verify_management_code", { _key: key });
      if (checkErr) return json({ error: checkErr.message }, 400);
      if (check !== "ok") return json({ status: check === "not_set" ? "no_key_set" : check === "locked" ? "locked" : "wrong_key" });
      const { data: existing } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
      if (existing) return json({ error: `Someone already registered with this email. Approve them on Settings → Users & roles and link this ${isLearner ? "learner" : "staff"} file.` }, 400);

      const name = `${staff.first_names} ${staff.surname}`.trim();
      const { link, userId: newId } = await passwordLink(email, "invite", name, isLearner ? "learner" : "staff", siteFor([role]));
      if (!newId) return json({ error: "The login could not be created." }, 502);
      const { data: res, error: decErr } = await asCaller.rpc("decide_user_access", {
        _user_id: newId, _decision: "approve", _role: role, _link_id: staff.id, _note: `Login created from the ${isLearner ? "learner" : "staff"} file`, _key: key,
      });
      if (decErr || (res as { status?: string })?.status !== "done") {
        await db.auth.admin.deleteUser(newId).catch(() => null);
        return json({ error: decErr?.message ?? "The login could not be approved.", status: (res as { status?: string })?.status }, 400);
      }
      const r = await sendAccessEmail({ to: email, name, roles: [role], kind: "invite", link });
      if (!r.ok) return json({ error: "The login was created but the email could not be sent. Use \"Send login details\" again.", detail: r.error }, 502);
      return json({ sent: email, created: true });
    }

    // ------------------------------------------------------------------
    // Payslip email (Management only)
    // ------------------------------------------------------------------
    if (run === "payslip") {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: who } = token ? await db.auth.getUser(token).catch(() => ({ data: { user: null } })) : { data: { user: null } };
      const { data: roles } = who?.user ? await db.from("user_roles").select("role").eq("user_id", who.user.id) : { data: [] };
      if (!(roles ?? []).some((r: { role: string }) => r.role === "super_admin")) return json({ error: "Only Management can email payslips." }, 403);
      const payslipId = (input as { payslip_id?: unknown }).payslip_id;
      if (typeof payslipId !== "string" || !/^[0-9a-f-]{36}$/i.test(payslipId)) return json({ error: "payslip_id is required" }, 400);

      const [{ data: p, error: pErr }, { data: settings }] = await Promise.all([
        db.from("payslips").select("*").eq("id", payslipId).maybeSingle(),
        db.from("institution_settings").select("*").maybeSingle(),
      ]);
      if (pErr) throw pErr;
      if (!p) return json({ error: "Payslip not found" }, 404);
      let to: string | null = p.staff_snapshot?.email ?? null;
      if (p.staff_id) {
        const { data: m } = await db.from("staff_members").select("email").eq("id", p.staff_id).maybeSingle();
        to = m?.email || to;
      }
      if (!to) return json({ skipped: "This staff member has no email address. Add it on their staff file." });

      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const sn = p.staff_snapshot ?? {};
      const month = new Date(p.period_start + "T00:00:00Z").toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });
      const row = (l: { description: string; amount: number }) => `<tr><td style="padding:5px 8px;border-bottom:1px solid #e5e7eb">${esc(l.description)}</td><td style="padding:5px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap">${rand(l.amount)}</td></tr>`;
      const earnings = (p.lines ?? []).filter((l: any) => l.kind === "earning");
      const deductions = (p.lines ?? []).filter((l: any) => l.kind === "deduction");
      const head = (t: string) => `<tr style="background:#14532d;color:#fff;text-align:left"><th style="padding:6px 8px">${t}</th><th style="padding:6px 8px;text-align:right">Amount</th></tr>`;
      const html = layout(institution, logoUrl, `<p>Dear ${esc(String(sn.name ?? "").split(" ")[0] || "colleague")},</p>
        <p>${p.paid ? `Your pay for <strong>${esc(month)}</strong> was paid on <strong>${esc(fmtDate(p.payment_date))}</strong>.` : `Here is your payslip for <strong>${esc(month)}</strong>.`} Your payslip is below.</p>
        <p style="margin:0 0 8px;font-size:13px;color:#475569">${esc(institution)}${[settings?.company_registration_number && `Company reg. no. ${settings.company_registration_number}`, settings?.uif_reference_number && `UIF ref. ${settings.uif_reference_number}`, settings?.paye_reference_number && `PAYE ref. ${settings.paye_reference_number}`].filter(Boolean).map((x) => ` · ${esc(x as string)}`).join("")}</p>
        <p style="margin:0"><strong>Payslip ${esc(p.payslip_number)}</strong> · ${esc(fmtDate(p.period_start))} – ${esc(fmtDate(p.period_end))}${p.pay_type === "hourly" ? ` · ${Number(p.hours)} hours at ${rand(p.rate)} per hour` : ""}</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:12px">${head("Earnings")}${earnings.map(row).join("")}
          <tr><td style="padding:5px 8px;font-weight:bold">Gross pay</td><td style="padding:5px 8px;text-align:right;font-weight:bold">${rand(p.gross_pay)}</td></tr></table>
        <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:12px">${head("Deductions")}${deductions.length ? deductions.map(row).join("") : `<tr><td style="padding:5px 8px" colspan="2">None</td></tr>`}
          <tr><td style="padding:5px 8px;font-weight:bold">Total deductions</td><td style="padding:5px 8px;text-align:right;font-weight:bold">${rand(p.total_deductions)}</td></tr></table>
        ${box(`<strong>Net pay: ${rand(p.net_pay)}</strong>${sn.account_number ? `<br>Paid into: ${esc(sn.bank_name)} · ${esc(sn.account_number)}` : ""}`)}
        ${p.notes ? `<p>${esc(p.notes)}</p>` : ""}
        <p>Please keep this email for your records. If anything is wrong, contact the office.</p>`,
        `${esc(institution)} · payslip ${esc(p.payslip_number)} · confidential`);
      const subject = `Payslip ${month} – ${institution}`;
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
        { email: to, name: String(sn.name ?? "") }, settings?.contact_email ?? null, subject, html);
      await db.from("email_log").insert({ application_id: null, student_id: null, email_type: "payslip", to_email: to, subject: `${subject} (${p.payslip_number})`, success: r.ok, error: r.error });
      if (!r.ok) return json({ error: "Email could not be sent", detail: r.error }, 502);
      await db.from("payslips").update({ emailed_at: new Date().toISOString(), emailed_to: to }).eq("id", p.id);
      return json({ sent: to });
    }

    // ------------------------------------------------------------------
    // Monthly report for Management (1st of each month, or "Send now")
    // ------------------------------------------------------------------
    if (run === "monthly-report") {
      const secret = Deno.env.get("REMINDER_SECRET");
      const okCron = Boolean(secret) && req.headers.get("x-cron-secret") === secret;
      if (!okCron && !(await callerIsManagement())) return json({ error: "Not allowed" }, 403);
      const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
      return json(await sendMonthlyReport(db, apiKey, fromEmail, portalSite("management"), logoUrl, today));
    }

    // ------------------------------------------------------------------
    // Daily reminders for signed onboarding documents
    // ------------------------------------------------------------------
    // The rest of today's automatic payment reminders (when the daily run ran out of time),
    // or the office pressing "Send today's reminders to the rest" on the Payment reminders page.
    if (run === "reminders-payments") {
      const secret = Deno.env.get("REMINDER_SECRET");
      const okCron = Boolean(secret) && req.headers.get("x-cron-secret") === secret;
      if (!okCron && !(await callerIsAdmin())) return json({ error: "Not allowed" }, 403);
      const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
      const payments = await sendPaymentReminders(db, apiKey, fromEmail, portalSite("students"), logoUrl, today, startedAt + 100_000);
      if (payments.more && okCron) await carryOn(req, secret!);
      return json({ payments });
    }

    if (run === "reminders") {
      const secret = Deno.env.get("REMINDER_SECRET");
      const okCron = Boolean(secret) && req.headers.get("x-cron-secret") === secret;
      if (!okCron && !(await callerIsAdmin())) return json({ error: "Not allowed" }, 403);

      // Today's date in South Africa (UTC+2), so the job always uses the local day.
      const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
      const { data: apps } = await db.from("applications").select("*").in("status", ["approved", "enrolled"]);
      const result = { checked: 0, sent: 0, failed: 0, details: [] as string[] };

      for (const app of apps ?? []) {
        const ctx = await loadContext(db, app);
        const start = ctx.group?.start_date;
        if (!start || !ctx.deadline || start < today) continue;
        const missing = ctx.missing.filter((d: any) => d.file_path); // only documents they can download
        if (!missing.length) continue;
        result.checked++;
        const daysLeft = Math.round((Date.parse(ctx.deadline) - Date.parse(today)) / 86400000);
        const due = [7, 3, 1, 0].includes(daysLeft) || (daysLeft < 0 && daysLeft % 2 === 0);
        if (!due) continue;
        const { data: already } = await db.from("email_log").select("id").eq("application_id", app.id)
          .eq("email_type", "reminder").gte("created_at", `${today}T00:00:00Z`).limit(1);
        if (already?.length) continue;

        const institution: string = ctx.settings?.institution_name || "Christ Nursing Solution Academy";
        const trackUrl = siteUrl && app.tracking_token ? `${applySite}/applicationstatus?t=${app.tracking_token}` : null;
        const when = daysLeft > 1 ? `in ${daysLeft} days` : daysLeft === 1 ? "tomorrow" : daysLeft === 0 ? "today" : `${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago`;
        const subject = daysLeft < 0 ? `Overdue: signed documents for ${institution}` : `Reminder: signed documents due ${daysLeft === 0 ? "today" : fmtDate(ctx.deadline)}`;
        const html = layout(institution, logoUrl, `<p>Dear ${esc(app.first_names)},</p>
          <p>${daysLeft < 0 ? "We have <strong>not yet received</strong>" : "This is a friendly reminder that we still need"} the following signed document${missing.length > 1 ? "s" : ""} before your classes start on <strong>${esc(fmtDate(start))}</strong>.
          ${daysLeft < 0 ? `They were due ${when} (${esc(fmtDate(ctx.deadline))}).` : `They are due <strong>${when}</strong> (${esc(fmtDate(ctx.deadline))}).`}</p>
          ${docLinks(missing, ctx.fileNames)}
          ${trackUrl ? `<p>Download, sign and upload them on your application page:</p>${button(trackUrl, "Upload signed documents")}` : "<p>Please bring or send the signed copies to our office.</p>"}`,
          `${esc(institution)} · automatic reminder for application ${esc(app.reference_number)}`);
        let ok = false;
        let err: string | null = "No email address";
        if (app.email) {
          const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
            { email: app.email, name: `${app.first_names} ${app.surname}` }, ctx.settings?.contact_email ?? null, subject, html);
          ok = r.ok;
          err = r.error;
          await db.from("email_log").insert({ application_id: app.id, student_id: app.student_id, email_type: "reminder", to_email: app.email, subject, success: ok, error: err });
        }
        await sendSms(db, apiKey, app, "reminder",
          `${institution}: Hi ${app.first_names}, please submit your signed ${missing.map((d: any) => d.title).join(", ")} by ${fmtDate(ctx.deadline)}.${trackUrl ? ` Upload here: ${trackUrl}` : ""}`);
        await sendWhatsApp(db, app, "reminder", [app.first_names, missing.map((d: any) => d.title).join(", "),
          daysLeft < 0 ? `on ${fmtDate(ctx.deadline)} (now overdue)` : `${when} (${fmtDate(ctx.deadline)})`,
          trackUrl ?? "please bring them to our office"]);
        if (ok) result.sent++; else result.failed++;
        result.details.push(`${app.reference_number}: ${ok ? "sent" : err}`);
      }
      // Scheduled greeting emails first, so they arrive right at 08:00.
      const greetings = await sendScheduledGreetings(db, apiKey, fromEmail, logoUrl, today).catch((e) => [String(e)]);
      const payments = await sendPaymentReminders(db, apiKey, fromEmail, portalSite("students"), logoUrl, today, startedAt + 100_000);
      // Out of time: start a new run for the rest of the payment reminders.
      if (payments.more && okCron) await carryOn(req, secret!);
      const compliance = await sendComplianceAlerts(db, apiKey, fromEmail, portalSite("management"), logoUrl, today);
      const birthdays = await sendBirthdayWishes(db, apiKey, fromEmail, logoUrl, today);
      return json({ greetings, documents: result, payments, compliance, birthdays });
    }

    // ------------------------------------------------------------------
    // Status email for one application
    // ------------------------------------------------------------------
    // "student-enrolled": the acceptance / enrolment email for a learner who was
    // registered by hand (no application), sent from the learner's file.
    let app: Record<string, any> | null = null;
    let studentMode = false;
    let resend = false;
    // ------------------------------------------------------------------
    // Email page (update 079): write to any address, with attachments
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Resend an email that was already sent, or send it again as a reminder
    // (update 099 – buttons under every email in the lists). The exact copy the
    // system kept (update 075) is sent again to the same address.
    // ------------------------------------------------------------------
    if (run === "mail-resend") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can resend emails." }, 403);
      const inp = input as { log_id?: unknown; reminder?: unknown };
      const logId = typeof inp.log_id === "string" && /^[0-9a-f-]{36}$/i.test(inp.log_id) ? inp.log_id : null;
      if (!logId) return json({ error: "Which email?" }, 400);
      const reminder = inp.reminder === true;
      const { data: row } = await db.from("email_log").select("*").eq("id", logId).maybeSingle();
      if (!row) return json({ error: "That email was not found." }, 404);
      if (/^(sms|whatsapp):/.test(String(row.email_type))) return json({ error: "Only emails can be resent here (not SMS / WhatsApp)." }, 400);
      const to = cleanEmail(String(row.to_email ?? "").split(/[,;]/)[0]);
      if (!to) return json({ error: "The email address of this email is not valid." }, 400);
      const at = new Date(row.created_at).getTime();
      const { data: copies } = await db.from("email_copies").select("html, created_at")
        .ilike("to_email", to).eq("subject", String(row.subject).replace(/\s+/g, " ").trim())
        .gte("created_at", new Date(at - 10 * 60_000).toISOString()).lte("created_at", new Date(at + 10 * 60_000).toISOString())
        .order("created_at", { ascending: false }).limit(5);
      const copy = ((copies ?? []) as { html: string; created_at: string }[])
        .sort((a, b) => Math.abs(new Date(a.created_at).getTime() - at) - Math.abs(new Date(b.created_at).getTime() - at))[0];
      if (!copy?.html) return json({ error: row.success ? "No copy of this email was kept (it was sent before update 075), so it cannot be resent. Use “Send email now” instead." : "This email was never sent (it failed), so there is no copy. Use “Send email now” instead." }, 400);
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const baseSubject = String(row.subject).replace(/^\s*(reminder|herinnering)\s*:\s*/i, "").trim();
      const subject = reminder ? `Reminder: ${baseSubject}` : baseSubject;
      const sentOn = new Date(row.created_at).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg" });
      const banner = reminder
        ? `<div style="max-width:600px;margin:12px auto;padding:12px 16px;border:1px solid #facc15;background:#fefce8;border-radius:10px;font-family:Arial,sans-serif;font-size:14px;color:#713f12"><strong>Friendly reminder</strong> – we sent you this email on ${esc(sentOn)}. Please read it and follow the next steps. If you have already done so, thank you – you can ignore this reminder.</div>`
        : "";
      const html = banner ? (/<body[^>]*>/i.test(copy.html) ? copy.html.replace(/<body[^>]*>/i, (b) => b + banner) : banner + copy.html) : copy.html;
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: to, name: "" },
        settings?.contact_email ?? null, subject, html);
      const me = await callerName();
      const baseType = String(row.email_type).replace(/:(resend|reminder)$/, "");
      const logRow = { application_id: row.application_id, student_id: row.student_id, email_type: `${baseType}:${reminder ? "reminder" : "resend"}`,
        to_email: to, subject, success: r.ok, error: r.error, message_id: (r as { messageId?: string | null }).messageId ?? null, sent_by: me.id };
      let { error: logErr } = await db.from("email_log").insert(logRow);
      if (logErr) { const { message_id: _m, sent_by: _s, ...older } = logRow; ({ error: logErr } = await db.from("email_log").insert(older)); }
      if (!r.ok) return json({ error: r.error }, 502);
      return json({ sent: to, message: `${reminder ? "Reminder" : "Email"} sent again to ${to}.` });
    }

    if (run === "mail-send") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send emails." }, 403);
      const inp = input as { to?: unknown; cc?: unknown; subject?: unknown; body?: unknown; attachments?: unknown; reply_to_id?: unknown; from?: unknown; theme?: unknown; name?: unknown };
      // Send from one of the academy's mailboxes (update 080), else the normal sender.
      const ours = (await mailSettings()).mailboxes;
      // Gmail / Yahoo / Outlook addresses only receive (through forwarding): answers go from the academy's address.
      const freeMail = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol)\./i;
      const wanted = typeof inp.from === "string" && !freeMail.test(inp.from) ? inp.from.trim().toLowerCase() : "";
      if (wanted && !ours.includes(wanted)) return json({ error: "That “From” address is not one of the academy's mailboxes (Settings → Institution)." }, 400);
      const sender = wanted || fromEmail;
      const list = (v: unknown) => String(typeof v === "string" ? v : "").split(/[,;\s]+/).map((x) => cleanEmail(x)).filter(Boolean) as string[];
      const toList = [...new Set(list(inp.to))];
      const ccList = [...new Set(list(inp.cc))].filter((x) => !toList.includes(x));
      if (!toList.length) return json({ error: "Type a valid email address in “To”." }, 400);
      if (toList.length + ccList.length > 50) return json({ error: "At most 50 addresses per email." }, 400);
      const text = typeof inp.body === "string" ? inp.body.trim().slice(0, 20000) : "";
      const subject = typeof inp.subject === "string" ? inp.subject.trim().slice(0, 250) : "";
      if (!subject) return json({ error: "Type a subject." }, 400);
      if (text.length < 1) return json({ error: "Type your message." }, 400);
      // Attachments: uploaded first to application-files/mail/…
      const files: { name: string; path: string; size: number; type: string }[] = [];
      const attachment: { name: string; content: string }[] = [];
      let total = 0;
      for (const a of (Array.isArray(inp.attachments) ? inp.attachments : []).slice(0, 5) as { path?: unknown; name?: unknown }[]) {
        const path = typeof a?.path === "string" && /^mail\/[\w\-./ ]+$/.test(a.path) && !a.path.includes("..") ? a.path : null;
        if (!path) continue;
        const { data: blob } = await db.storage.from("application-files").download(path);
        if (!blob) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        total += bytes.length;
        if (total > 10 * 1024 * 1024) return json({ error: "The attachments are too big together (10 MB at most)." }, 400);
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        const name = (typeof a.name === "string" && a.name.trim() ? a.name.trim() : path.split("/").pop()!).slice(0, 120);
        attachment.push({ name, content: btoa(bin) });
        files.push({ name, path, size: bytes.length, type: blob.type || "application/octet-stream" });
      }
      let inReplyTo: string | null = null;
      const replyId = typeof inp.reply_to_id === "string" && /^[0-9a-f-]{36}$/i.test(inp.reply_to_id) ? inp.reply_to_id : null;
      if (replyId) {
        const { data: orig } = await db.from("inbox_messages").select("message_id").eq("id", replyId).maybeSingle();
        inReplyTo = orig?.message_id ?? null;
      }
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map((x: string) => esc(x)).join(" · ");
      const me = await callerName();
      const theme = typeof inp.theme === "string" ? inp.theme : "";
      const who = typeof inp.name === "string" ? inp.name.trim().slice(0, 60) : "";
      const top = greetingTop(theme, who);
      const html = layout(institution, logoUrl, `${top}<div style="white-space:pre-wrap">${boldHtml(esc(text))}</div>${top ? teamSignOff(institution, contact) : signOff(me.name, institution, contact)}`,
        esc(institution));
      const headers: Record<string, string> = inReplyTo ? { "In-Reply-To": inReplyTo, References: inReplyTo } : {};
      const r = await sendEmail(apiKey, { email: sender, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
        { email: toList[0], name: "" }, wanted || (settings?.contact_email ?? null), subject, html,
        { cc: [...toList.slice(1), ...ccList], attachment, headers, keepReplyTo: Boolean(wanted) });
      const { data: m } = await db.rpc("match_inbox_sender", { _email: toList[0], _text: subject });
      const match = (Array.isArray(m) ? m[0] : m) ?? {};
      await db.from("email_log").insert({ application_id: match.application_id ?? null, student_id: match.student_id ?? null, email_type: "email", to_email: toList.join(", "), subject, success: r.ok, error: r.error });
      if (!r.ok) return json({ error: r.error }, 502);
      await db.from("inbox_messages").insert({
        application_id: match.application_id ?? null, student_id: match.student_id ?? null, direction: "out", via: "email",
        ...(wanted ? { mailbox: wanted } : {}),
        from_email: sender, to_email: toList[0], cc: [...toList.slice(1), ...ccList].join(", ") || null, subject, body_text: text,
        attachments: files, message_id: (r as { messageId?: string | null }).messageId ?? null, in_reply_to: inReplyTo,
        sent_by: me.id, read_at: new Date().toISOString(),
      });
      return json({ sent: toList.join(", ") });
    }

    // ------------------------------------------------------------------
    // Answer an applicant / learner from the system (update 078)
    // ------------------------------------------------------------------
    if (run === "inbox-reply") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can answer messages." }, 403);
      const inp = input as { application_id?: unknown; student_id?: unknown; to_email?: unknown; body?: unknown; subject?: unknown };
      const text = typeof inp.body === "string" ? inp.body.trim().slice(0, 8000) : "";
      if (text.length < 2) return json({ error: "Type your answer first." }, 400);
      const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
      const appId = uuid(inp.application_id);
      const stId = uuid(inp.student_id);
      const [{ data: ap }, { data: st }, { data: settings }] = await Promise.all([
        appId ? db.from("applications").select("*").eq("id", appId).maybeSingle() : Promise.resolve({ data: null }),
        stId ? db.from("students").select("*").eq("id", stId).maybeSingle() : Promise.resolve({ data: null }),
        db.from("institution_settings").select("*").maybeSingle(),
      ]);
      const person: any = ap ?? st;
      const to = cleanEmail(person?.email ?? (typeof inp.to_email === "string" ? inp.to_email : null));
      if (!to) return json({ error: "There is no email address to answer to." }, 400);
      const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
      const ref = ap?.reference_number ?? st?.student_number ?? "";
      const subject = (typeof inp.subject === "string" && inp.subject.trim()) ? inp.subject.trim().slice(0, 200)
        : `Message from ${institution}${ref ? ` (${ref})` : ""}`;
      const track = ap?.tracking_token ? `${applySite}/applicationstatus?t=${ap.tracking_token}` : null;
      const me = await callerName();
      const html = layout(institution, logoUrl, `<p>Dear ${esc(person?.first_names || "applicant")},</p>
        ${box(boldHtml(esc(text)).replace(/\n/g, "<br>"))}
        ${signOff(me.name, institution)}
        <p style="font-size:13px;color:#475569">You can answer by replying to this email${track ? " or on your application page" : ""}.</p>
        ${track ? button(track, "Open my application") : ""}`,
        `${esc(institution)}${ref ? ` · ${esc(ref)}` : ""}`);
      const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution }, { email: to, name: person?.first_names ?? "" }, settings?.contact_email ?? null, subject, html);
      await db.from("email_log").insert({ application_id: ap?.id ?? null, student_id: st?.id ?? ap?.student_id ?? null, email_type: "message", to_email: to, subject, success: r.ok, error: r.error });
      if (!r.ok) return json({ error: r.error }, 502);
      await db.from("inbox_messages").insert({
        application_id: ap?.id ?? null, student_id: st?.id ?? ap?.student_id ?? null, direction: "out", via: "email",
        from_email: fromEmail, to_email: to, subject, body_text: text, message_id: (r as { messageId?: string | null }).messageId ?? null,
        sent_by: me.id, read_at: new Date().toISOString(),
      });
      return json({ sent: to });
    }

    // Connect Brevo's inbound parsing to this function (Management, once).
    if (run === "inbox-setup") {
      if (!(await callerIsManagement())) return json({ error: "Only Management can set this up." }, 403);
      const key = (Deno.env.get("BREVO_WEBHOOK_KEY") ?? "").trim();
      if (!key) return json({ error: "Add the BREVO_WEBHOOK_KEY secret in Supabase → Edge Functions → Secrets first (any long random word)." }, 400);
      const { data: settings } = await db.from("institution_settings").select("*").maybeSingle();
      const inbox = cleanEmail(settings?.reply_inbox ?? null);
      if (!inbox) return json({ error: "Fill in “Replies from applicants go to” in Settings first, then save." }, 400);
      const domain = inbox.split("@")[1];
      const fn = typeof (input as { fn?: unknown }).fn === "string" && /^[A-Za-z0-9_-]{1,64}$/.test((input as { fn: string }).fn) ? (input as { fn: string }).fn : "Application-email";
      const url = `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "")}/functions/v1/${fn}?brevo=inbound&key=${encodeURIComponent(key)}`;
      const res = await fetch("https://api.brevo.com/v3/webhooks", {
        method: "POST",
        headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ type: "inbound", events: ["inboundEmailProcessed"], url, domain, description: "CNS-IMS: replies from applicants" }),
      });
      const out = await res.text();
      if (!res.ok) {
        if (/exist/i.test(out)) return json({ sent: `Already connected for ${domain}.` });
        return json({ error: `Brevo ${res.status}: ${out.slice(0, 300)}` }, 502);
      }
      return json({ sent: `Connected: emails to ${domain} now arrive in the system.` });
    }

    if (run === "student-enrolled") {
      if (!(await callerIsAdmin())) return json({ error: "Only administrators can send this email." }, 403);
      const sid = (input as { student_id?: unknown }).student_id;
      if (typeof sid !== "string" || !/^[0-9a-f-]{36}$/i.test(sid)) return json({ error: "student_id is required" }, 400);
      const { data: st } = await db.from("students").select("*").eq("id", sid).maybeSingle();
      if (!st) return json({ error: "Learner not found" }, 404);
      if (st.messages_paused && (input as { force?: unknown }).force !== true) return json({ skipped: "Messages are paused for this learner (existing learner)." });
      const { data: ap } = await db.from("applications").select("id").eq("student_id", st.id).order("created_at", { ascending: false }).limit(1);
      const appId = st.application_id ?? ap?.[0]?.id ?? null;
      // Which email: the same ones applicants get (learners registered by hand).
      const opt = input as { email_status?: unknown; reason?: unknown; requirements?: unknown; due?: unknown; fee_owing?: unknown };
      const wanted = ["submitted", "under_review", "provisionally_accepted", "approved", "rejected", "enrolled"].includes(String(opt.email_status)) ? String(opt.email_status) : "enrolled";
      const txt = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "") || null;
      const due = typeof opt.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(opt.due) ? opt.due : null;
      const fee = Math.max(0, Math.min(1_000_000, Number(opt.fee_owing) || 0));
      if (wanted === "provisionally_accepted" && !txt(opt.requirements, 3000)) return json({ error: "Type what is still needed (one item per line)." }, 400);
      if (wanted === "rejected" && !txt(opt.reason, 1000)) return json({ error: "Type the reason." }, 400);
      app = {
        ...st,
        id: appId ?? st.id, application_id: appId, student_id: st.id,
        first_names: st.first_names, surname: st.surname, email: st.email, phone: st.phone,
        qualification_id: st.qualification_id, group_id: st.group_id, reference_number: st.student_number,
        status: wanted, last_emailed_status: null, tracking_token: null,
        provisional_reason: txt(opt.reason, 1000), provisional_requirements: txt(opt.requirements, 3000), provisional_due: due,
        decision_reason: txt(opt.reason, 1000), registration_fee_due: fee,
      };
      studentMode = true;
      resend = true;
    } else {
      if (typeof application_id !== "string" || !/^[0-9a-f-]{36}$/i.test(application_id)) {
        return json({ error: "application_id is required" }, 400);
      }
      const { data, error } = await db.from("applications").select("*").eq("id", application_id).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Application not found" }, 404);
      app = data;
      // "Send again" is only honoured for a logged-in administrator.
      if (force === true) {
        resend = await callerIsAdmin();
        if (!resend) return json({ error: "Only administrators can resend emails." }, 403);
      }
    }
    if (!app) return json({ error: "Application not found" }, 404);

    const status = app.status as Status;
    if (!app.email) return json({ skipped: "Applicant has no email address." });
    if (app.last_emailed_status === status && !resend) return json({ skipped: "Already emailed about this status." });
    if (status === "withdrawn") return json({ skipped: "No email for withdrawn applications." });

    // Claim this email first, so that two requests arriving at the same moment
    // (e.g. a double click, or the page and the server both asking) never send it twice.
    const before = app.last_emailed_status ?? null;
    if (!resend) {
      let claim = db.from("applications").update({ last_emailed_status: status }).eq("id", app.id);
      claim = before === null ? claim.is("last_emailed_status", null) : claim.eq("last_emailed_status", before);
      const { data: claimed } = await claim.select("id");
      if (!claimed?.length) return json({ skipped: "Already emailed about this status." });
    }

    const ctx = await loadContext(db, app);
    const { settings, qual, student, paid } = ctx;

    const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
    const programme = qual?.title ? `<strong>${esc(qual.title)}</strong>` : "your chosen programme";
    const name = esc(app.first_names);
    const ref = esc(app.reference_number);
    const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map(esc).join(" · ");
    const owing = Math.max(0, Number(app.registration_fee_due || 0) - (paid ?? []).reduce((s: number, p: { amount: number }) => s + Number(p.amount), 0));

    const trackUrl = siteUrl && app.tracking_token ? `${applySite}/applicationstatus?t=${app.tracking_token}` : null;
    const trackButton = trackUrl ? button(trackUrl, "Track my application") : "";
    const docsReceived = ctx.fileNames.filter((n) => !n.startsWith("signed-")).map((n) => DOC_LABELS[n.split(".")[0]] ?? n);
    // Ways to pay the registration fee: online (PayFast), bank transfer (EFT) or at our office.
    const payOnline = Boolean(settings?.payfast_enabled) && trackUrl ? `${trackUrl}&pay=1` : null;
    const option = (n: number, title: string, inner: string) =>
      `<div style="margin:10px 0 0"><strong style="color:${GREEN}">Option ${n}: ${title}</strong><div style="margin-top:4px">${inner}</div></div>`;
    const payOptions: string[] = [];
    if (payOnline) payOptions.push(option(payOptions.length + 1, "Pay online now (card or Instant EFT)",
      `Safe and quick with PayFast. The payment is confirmed automatically – no proof of payment needed.
       <p style="margin:12px 0 4px"><a href="${esc(payOnline)}" style="display:inline-block;background:${GREEN};color:#ffffff;text-decoration:none;font-weight:700;padding:10px 22px;border-radius:10px;border-bottom:3px solid ${GOLD}">Pay ${esc(rand(owing))} online</a></p>`));
    if (settings?.account_number) payOptions.push(option(payOptions.length + 1, "Bank transfer (EFT)",
      `Bank: ${esc(settings.bank_name)}<br>Account name: ${esc(settings.account_name)}<br>
       Account number: ${esc(settings.account_number)}<br>Branch code: ${esc(settings.branch_code)}${settings.account_type ? `<br>Account type: ${esc(settings.account_type)}` : ""}<br>
       Reference: <strong>${esc(payRef(app))}</strong> (your name and surname)<br>
       ${trackUrl ? "Then upload your proof of payment on your application page, or send it to our office." : "Then send your proof of payment to our office."}`));
    payOptions.push(option(payOptions.length + 1, "Pay at our office",
      `${settings?.physical_address ? `${esc(settings.physical_address).replace(/\n/g, "<br>")}<br>` : ""}${settings?.contact_phone ? `Phone: ${esc(settings.contact_phone)}<br>` : ""}
       Give your name and surname (<strong>${esc(payRef(app))}</strong>). You will get a receipt.`));
    const bankDetails = box(`<strong style="font-size:16px">Registration fee to pay: ${rand(owing)}</strong> (non-refundable)
      <div style="margin-top:2px;color:#475569">Choose whichever way suits you:</div>${payOptions.join("")}`);

    let subject = "";
    let body = "";
    switch (status) {
      case "submitted":
        subject = `Application received – ${app.reference_number}${qual?.title ? ` – ${qual.title}` : ""}`;
        body = `<p>Dear ${name},</p>
          <p>Thank you for applying to <strong>${esc(institution)}</strong> for ${programme}. Your application has been <strong>received</strong> and is now <strong>in process</strong>.</p>
          ${box(`Your application reference number:<br><span style="font-size:22px;font-weight:700;color:${GREEN};font-family:monospace">${ref}</span>`)}
          <p>Please keep this number. Quote it whenever you contact us.</p>
          ${trackButton ? `<p>You can follow the progress of your application at any time:</p>${trackButton}` : ""}
          <p style="margin-top:24px"><strong>Please check the details you sent us.</strong> If anything is wrong, contact our office and quote your reference number.</p>
          ${detailsTable([
            ["Course", [["Course applied for", qual?.title], ["Entry requirement", qual?.entry_requirement], ["Learning mode", MODES[app.learning_mode] ?? app.learning_mode],
              ["Registration fee", Number(app.registration_fee_due) > 0 ? `${rand(app.registration_fee_due)} (non-refundable)` : null],
              ["Full fee (excl. registration)", Number(qual?.course_fee) > 0 ? rand(qual.course_fee) : null],
              ["Monthly fee (excl. registration)", Number(qual?.monthly_fee) > 0 ? `${rand(qual.monthly_fee)} per month${qual.monthly_payments ? ` for ${qual.monthly_payments} months` : ""}` : null]]],
            ["Personal details", [["Full names", app.first_names], ["Surname", app.surname], ["ID / passport number", maskId(app.id_number)],
              ["Date of birth", app.date_of_birth], ["Gender", app.gender], ["Nationality", app.nationality], ["Home language", app.home_language]]],
            ["Contact details", [["Cellphone", app.phone], ["Alternative number", app.alternative_phone], ["Email", app.email],
              ["Address", [app.address_line1, app.address_line2, app.city, app.province, app.postal_code].filter(Boolean).join(", ")]]],
            ["Emergency contact", [["Name", app.emergency_contact_name], ["Relationship", app.emergency_contact_relationship], ["Phone", app.emergency_contact_phone]]],
            ["Education", [["Highest grade passed", app.highest_grade], ["School", app.school_name]]],
            ...(studentMode ? [] : [["Documents received", docsReceived.length ? docsReceived.map((d: string) => ["✔", d] as [string, unknown]) : [["", "No documents were received – please send them to our office."]]]] as [string, [string, unknown][]][]),
          ])}
          ${owing > 0 ? `<p>Our records show the registration fee is still to be confirmed. If you have not paid yet, please pay using one of the options below:</p>${bankDetails}` : ""}
          <p>We will review your application and let you know the outcome by email.</p>`;
        break;
      case "under_review":
        subject = `Your application is being reviewed – ${app.reference_number}`;
        body = `<p>Dear ${name},</p>
          <p>Your application (<strong>${ref}</strong>) for ${programme} is now <strong>being reviewed</strong> by our admissions team.</p>
          <p>We will contact you if we need anything further, and you will receive another email once a decision has been made.</p>
          ${trackButton}`;
        break;
      case "provisionally_accepted": {
        subject = `Your application has been provisionally accepted – ${app.reference_number}`;
        const needs = String(app.provisional_requirements ?? "").split(/\r?\n/).map((l: string) => l.replace(/^[-*•\s]+/, "").trim()).filter(Boolean);
        body = `<p>Dear ${name},</p>
          <p>Good news! Your application (<strong>${ref}</strong>) for ${programme} has been <strong style="color:${GREEN}">provisionally accepted</strong>.</p>
          ${app.provisional_reason ? box(`<strong>Why provisionally:</strong> ${esc(app.provisional_reason).replace(/\n/g, "<br>")}`) : ""}
          ${needs.length ? `<p style="margin-bottom:4px"><strong>To be fully accepted, we still need:</strong></p>
            <ul style="margin-top:4px;padding-left:20px">${needs.map((n: string) => `<li style="margin:4px 0">${esc(n)}</li>`).join("")}</ul>` : ""}
          ${app.provisional_due ? `<p>Please send this by <strong>${esc(fmtDate(app.provisional_due))}</strong>.</p>` : ""}
          ${trackUrl ? `<p>You can upload the missing documents on your application page:</p>${button(trackUrl, "Upload what is missing")}` : "<p>Please send the missing items to our office and quote your reference number.</p>"}
          ${owing > 0 ? `<p style="margin-top:22px"><strong>Registration fee:</strong> to secure your place, please pay the registration fee${app.provisional_due ? ` by <strong>${esc(fmtDate(app.provisional_due))}</strong>` : ""}. If you have already paid, thank you – we will confirm it shortly.</p>${bankDetails}` : ""}
          <p>As soon as we have everything, your application moves to the next step and you will receive your class details. If you have any questions, please contact our office.</p>`;
        break;
      }
      case "approved": {
        subject = `Your application has been approved – next steps (${app.reference_number})`;
        const lead = Number(settings?.onboarding_lead_business_days ?? 5);
        body = `<p>Dear ${name},</p>
          <p>Your application (<strong>${ref}</strong>) for ${programme} has been <strong style="color:${GREEN}">approved</strong>. Please complete the steps below. Once you are enrolled you will receive your student number and your confirmation of enrolment letter.</p>
          ${classDetails(ctx)}
          ${settings?.uniform_info ? `<p style="margin-bottom:4px"><strong>Compulsory uniform</strong></p>${box(esc(settings.uniform_info).replace(/\n/g, "<br>"))}` : ""}
          ${ctx.docs.length ? `<p style="margin-bottom:4px"><strong>Documents to read, sign and return</strong></p>
            <p style="margin-top:0">Please download, read and sign the documents below and ${trackUrl ? "upload the signed copies on your application page" : "bring or send the signed copies to our office"}${ctx.deadline ? ` by <strong>${esc(fmtDate(ctx.deadline))}</strong> (${lead} business days before classes start)` : ` at least ${lead} business days before classes start`}. You will receive reminders until we have received them.</p>
            ${docLinks(ctx.docs, ctx.fileNames)}` : ""}
          ${trackUrl ? button(trackUrl, "View class details & upload documents") : ""}
          ${owing > 0 ? `<p>To complete your registration, please also pay the outstanding registration fee:</p>${bankDetails}` : ""}
          ${qual ? detailsTable([["Course information", [
            ["Course", qual.title],
            ["Type", qual.course_type === "cpd" ? `CPD-accredited skills programme – theory and practical${qual.cpd_accredited_by ? ` (${qual.cpd_accredited_by})` : ""}` : null],
            ["CPD points", qual.cpd_points], ["NQF level", qual.nqf_level], ["Credits", qual.credits],
            ["Duration", [qual.duration_text, qual.course_type !== "cpd" && qual.notional_hours ? `${qual.notional_hours} notional hours` : null].filter(Boolean).join(" · ") || null],
            ["Full tuition fee", Number(qual.course_fee) > 0 ? rand(qual.course_fee) : null],
            ["Monthly fee option", Number(qual.monthly_fee) > 0 ? `${rand(qual.monthly_fee)} per month${qual.monthly_payments ? ` for ${qual.monthly_payments} months` : ""}` : null],
          ]]]) : ""}
          <p>We look forward to welcoming you. If you have any questions, please contact our office.</p>`;
        break;
      }
      case "rejected":
        subject = `Your application to ${institution}`;
        body = `<p>Dear ${name},</p>
          <p>Thank you for your interest in ${programme} and for the time you took to apply (<strong>${ref}</strong>).</p>
          <p>After careful consideration, we regret to inform you that your application was <strong>not successful</strong> on this occasion.</p>
          ${app.decision_reason ? box(`<strong>Reason:</strong> ${esc(app.decision_reason)}`) : ""}
          <p>You are welcome to contact our office if you have any questions, or to apply again for a future intake.</p>`;
        break;
      case "enrolled": {
        subject = `Congratulations ${app.first_names} – you have been accepted and enrolled`;
        const letterUrl = siteUrl && student?.letter_token ? `${portalSite("students")}/letter/${student.letter_token}` : null;
        body = `<p>Dear ${name},</p>
          <p><strong style="color:${GREEN};font-size:17px">Congratulations!</strong> We are delighted to inform you that you have been <strong style="color:${GREEN}">accepted and enrolled</strong> for ${programme}. Welcome to ${esc(institution)}!</p>
          ${student?.student_number ? box(`Your student number:<br><span style="font-size:22px;font-weight:700;color:${GREEN};font-family:monospace">${esc(student.student_number)}</span>`) : ""}
          <p>Please use your student number in all communication with us.</p>
          ${letterUrl ? `<p style="margin-bottom:4px"><strong>Your confirmation of enrolment letter</strong></p>
            <p style="margin-top:0">Your official letter confirming your enrolment is ready. Open it to print it or save it as a PDF – keep it safe, you may need it for bursaries, employers or other institutions.</p>
            ${button(letterUrl, "View my confirmation letter")}` : ""}
          ${classDetails(ctx)}
          ${settings?.hold_portal_details === false ? `<p style="margin-bottom:4px"><strong>Your photograph for your student card</strong></p>
          <p style="margin-top:0">Please sign in to your student portal, read our POPIA notice, give your consent and upload a clear passport-style photo of yourself. It is used for your learner file and your student card.</p>
          ${button(`${portalSite("students")}/`, "Open my student portal")}`
          : `<p><strong>Your student portal:</strong> your online student portal link and login details will be sent to you closer to the start of your classes.</p>`}
          <p>Our office will share your timetable and class details. If you have any questions, please contact our office.</p>`;
        break;
      }
    }

    const footer = `${esc(institution)}${contact ? ` · ${contact}` : ""}<br>${studentMode ? `This is an automatic message for student ${ref}.` : `This is an automatic message about application ${ref}.`}`;
    const html = layout(institution, logoUrl, body, footer);

    const r = await sendEmail(apiKey, { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
      { email: app.email, name: `${app.first_names} ${app.surname}` }, settings?.contact_email ?? null, subject, html);
    const ok = r.ok;
    const errText = r.error;

    await db.from("email_log").insert({
      application_id: studentMode ? app.application_id : app.id, student_id: app.student_id, email_type: status, to_email: app.email, subject, success: ok, error: errText,
    });
    if (studentMode) return ok ? json({ sent: app.email }) : json({ error: "Email could not be sent", detail: errText }, 502);
    if (ok) await db.from("applications").update({ last_emailed_status: status }).eq("id", app.id);
    // Not sent: give the claim back, so that the email can be sent again later.
    else if (!resend) await db.from("applications").update({ last_emailed_status: before }).eq("id", app.id).eq("last_emailed_status", status);

    const smsText: Record<string, string> = {
      submitted: `${institution}: Hi ${app.first_names}, we received your application ${app.reference_number}. It is now in process.${trackUrl ? ` Track it: ${trackUrl}` : ""}`,
      under_review: `${institution}: Your application ${app.reference_number} is being reviewed.`,
      provisionally_accepted: `${institution}: Hi ${app.first_names}, your application ${app.reference_number} is provisionally accepted. Please check your email for what is still needed${app.provisional_due ? ` by ${fmtDate(app.provisional_due)}` : ""}.${owing > 0 ? ` Reg. fee ${rand(owing)}: pay ${settings?.payfast_enabled ? "online, " : ""}by EFT (ref: your ID no.) or at our office.` : ""}${trackUrl ? ` ${owing > 0 ? "Upload / pay" : "Upload"} here: ${trackUrl}` : ""}`,
      approved: `${institution}: Hi ${app.first_names}, your application ${app.reference_number} is approved. Check your email for the next steps and documents to sign.${trackUrl ? ` ${trackUrl}` : ""}`,
      rejected: `${institution}: Your application ${app.reference_number} was not successful. Please check your email for details.`,
      enrolled: `${institution}: Congratulations ${app.first_names}! You are accepted and enrolled.${student?.student_number ? ` Student number: ${student.student_number}.` : ""} Your confirmation letter is in your email.`,
    };
    if (smsText[status]) await sendSms(db, apiKey, app, status, smsText[status]);

    // The same message on WhatsApp (only when switched on – see sendWhatsApp).
    // Never twice for the same step, unless an administrator presses "Send again".
    const { data: waSent } = resend ? { data: [] } : await db.from("email_log").select("id").eq("application_id", app.id)
      .eq("email_type", `whatsapp:${status}`).eq("success", true).limit(1);
    if (!waSent?.length) {
      const track = trackUrl ?? "please contact our office";
      const course = qual?.title ?? "your chosen programme";
      const needs = String(app.provisional_requirements ?? "").split(/\r?\n/).map((l: string) => l.replace(/^[-*•\s]+/, "").trim()).filter(Boolean);
      const waFields: Record<string, unknown[]> = {
        submitted: [app.first_names, course, app.reference_number, track],
        under_review: [app.first_names, app.reference_number],
        provisionally_accepted: [app.first_names, app.reference_number,
          [needs.join("; ") || "see your email", app.provisional_due ? `(by ${fmtDate(app.provisional_due)})` : "", owing > 0 ? `and the registration fee of ${rand(owing)}` : ""].filter(Boolean).join(" "), track],
        approved: [app.first_names, app.reference_number, track],
        rejected: [app.first_names, app.reference_number, app.decision_reason || "not given"],
        enrolled: [app.first_names, course, student?.student_number ?? "sent by email"],
      };
      if (waFields[status]) await sendWhatsApp(db, app, status, waFields[status]);
    }

    return json(ok ? { sent: status } : { error: "Email provider rejected the message", detail: errText }, ok ? 200 : 502);
  } catch (err) {
    return json({ error: (err as Error).message ?? String(err) }, 500);
  }
});
