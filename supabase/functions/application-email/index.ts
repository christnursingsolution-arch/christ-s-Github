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
// Secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   BREVO_API_KEY     API key from brevo.com (SMTP & API -> API keys)
//   EMAIL_FROM        a sender address verified in Brevo, e.g. admissions@example.com
//   EMAIL_FROM_NAME   optional, defaults to the institution name
//   SITE_URL          optional, your CNS-IMS address, e.g. https://cns-ims.vercel.app (used for the logo)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Administrators can send the current email again with { "application_id": "...", "force": true }.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GREEN = "#0A4502";
const GOLD = "#F9DF06";

type Status = "submitted" | "under_review" | "approved" | "rejected" | "enrolled" | "withdrawn";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

  try {
    const { application_id, force } = await req.json().catch(() => ({}));
    if (typeof application_id !== "string" || !/^[0-9a-f-]{36}$/i.test(application_id)) {
      return json({ error: "application_id is required" }, 400);
    }

    const apiKey = Deno.env.get("BREVO_API_KEY");
    const fromEmail = Deno.env.get("EMAIL_FROM");
    if (!apiKey || !fromEmail) return json({ skipped: "Email is not configured yet (BREVO_API_KEY / EMAIL_FROM)." });

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });

    const { data: app, error } = await db.from("applications").select("*").eq("id", application_id).maybeSingle();
    if (error) throw error;
    if (!app) return json({ error: "Application not found" }, 404);

    // "Send again" is only honoured for a logged-in administrator.
    let resend = false;
    if (force === true) {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: who } = token ? await db.auth.getUser(token) : { data: { user: null } };
      if (who?.user) {
        const { data: roles } = await db.from("user_roles").select("role").eq("user_id", who.user.id);
        resend = (roles ?? []).some((r: { role: string }) => r.role === "super_admin" || r.role === "admin");
      }
      if (!resend) return json({ error: "Only administrators can resend emails." }, 403);
    }

    const status = app.status as Status;
    if (!app.email) return json({ skipped: "Applicant has no email address." });
    if (app.last_emailed_status === status && !resend) return json({ skipped: "Already emailed about this status." });
    if (status === "withdrawn") return json({ skipped: "No email for withdrawn applications." });

    const [{ data: settings }, { data: qual }, { data: student }, { data: paid }, { data: files }] = await Promise.all([
      db.from("institution_settings").select("*").maybeSingle(),
      app.qualification_id ? db.from("qualifications").select("*").eq("id", app.qualification_id).maybeSingle() : Promise.resolve({ data: null }),
      app.student_id ? db.from("students").select("student_number, group_id").eq("id", app.student_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from("payments").select("amount").eq("application_id", app.id).eq("category", "registration_fee"),
      db.storage.from("application-files").list(app.id),
    ]);

    const institution: string = settings?.institution_name || "Christ Nursing Solution Academy";
    const siteUrl = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
    const logoUrl = siteUrl ? `${siteUrl}/logo.png` : null;
    const programme = qual?.title ? `<strong>${esc(qual.title)}</strong>` : "your chosen programme";
    const name = esc(app.first_names);
    const ref = esc(app.reference_number);
    const contact = [settings?.contact_phone, settings?.contact_email].filter(Boolean).map(esc).join(" · ");
    const owing = Math.max(0, Number(app.registration_fee_due || 0) - (paid ?? []).reduce((s: number, p: { amount: number }) => s + Number(p.amount), 0));

    const trackUrl = siteUrl && app.tracking_token ? `${siteUrl}/applicationstatus?t=${app.tracking_token}` : null;
    const trackButton = trackUrl ? button(trackUrl, "Track my application") : "";
    const docsReceived = (files ?? []).map((f: { name: string }) => DOC_LABELS[f.name.split(".")[0]] ?? f.name);

    const bankDetails = settings?.account_number
      ? box(`<strong>Registration fee outstanding: ${rand(owing)}</strong> (non-refundable)<br>
          Bank: ${esc(settings.bank_name)}<br>Account name: ${esc(settings.account_name)}<br>
          Account number: ${esc(settings.account_number)}<br>Branch code: ${esc(settings.branch_code)}<br>
          Reference: <strong>${esc(app.id_number)}</strong>`)
      : "";

    let subject = "";
    let body = "";
    switch (status) {
      case "submitted":
        subject = `Application received – ${app.reference_number}${qual?.title ? ` – ${qual.title}` : ""}`;
        body = `<p>Dear ${name},</p>
          <p>Thank you for applying to <strong>${esc(institution)}</strong> for ${programme}. We have received your application.</p>
          ${box(`Your application reference number:<br><span style="font-size:22px;font-weight:700;color:${GREEN};font-family:monospace">${ref}</span>`)}
          <p>Please keep this number. Quote it whenever you contact us.</p>
          ${trackButton ? `<p>You can follow the progress of your application at any time:</p>${trackButton}` : ""}
          <p style="margin-top:24px"><strong>Please check the details you sent us.</strong> If anything is wrong, contact our office and quote your reference number.</p>
          ${detailsTable([
            ["Course", [["Course applied for", qual?.title], ["Learning mode", MODES[app.learning_mode] ?? app.learning_mode],
              ["Registration fee", Number(app.registration_fee_due) > 0 ? `${rand(app.registration_fee_due)} (non-refundable)` : null],
              ["Full tuition fee", Number(qual?.course_fee) > 0 ? rand(qual.course_fee) : null],
              ["Monthly fee option", Number(qual?.monthly_fee) > 0 ? `${rand(qual.monthly_fee)} per month${qual.monthly_payments ? ` for ${qual.monthly_payments} months` : ""}` : null]]],
            ["Personal details", [["Full names", app.first_names], ["Surname", app.surname], ["ID / passport number", maskId(app.id_number)],
              ["Date of birth", app.date_of_birth], ["Gender", app.gender], ["Nationality", app.nationality], ["Home language", app.home_language]]],
            ["Contact details", [["Cellphone", app.phone], ["Alternative number", app.alternative_phone], ["Email", app.email],
              ["Address", [app.address_line1, app.address_line2, app.city, app.province, app.postal_code].filter(Boolean).join(", ")]]],
            ["Emergency contact", [["Name", app.emergency_contact_name], ["Relationship", app.emergency_contact_relationship], ["Phone", app.emergency_contact_phone]]],
            ["Education", [["Highest grade passed", app.highest_grade], ["School", app.school_name]]],
            ["Documents received", docsReceived.length ? docsReceived.map((d: string) => ["✔", d] as [string, unknown]) : [["", "No documents were received – please send them to our office."]]],
          ])}
          ${owing > 0 ? `<p>Our records show the registration fee is still to be confirmed. If you have not paid yet, please pay using these details and send us the proof of payment:</p>${bankDetails}` : ""}
          <p>We will review your application and let you know the outcome by email.</p>`;
        break;
      case "under_review":
        subject = `Your application is being reviewed – ${app.reference_number}`;
        body = `<p>Dear ${name},</p>
          <p>Your application (<strong>${ref}</strong>) for ${programme} is now <strong>being reviewed</strong> by our admissions team.</p>
          <p>We will contact you if we need anything further, and you will receive another email once a decision has been made.</p>
          ${trackButton}`;
        break;
      case "approved":
        subject = `Congratulations – your application has been approved`;
        body = `<p>Dear ${name},</p>
          <p>We are pleased to inform you that your application (<strong>${ref}</strong>) for ${programme} has been <strong style="color:${GREEN}">approved</strong>.</p>
          ${owing > 0 ? `<p>To complete your registration, please pay the outstanding registration fee:</p>${bankDetails}` : ""}
          <p>Our office will be in touch with the next steps for your enrolment.</p>
          ${trackButton}`;
        break;
      case "rejected":
        subject = `Your application to ${institution}`;
        body = `<p>Dear ${name},</p>
          <p>Thank you for your interest in ${programme} and for the time you took to apply (<strong>${ref}</strong>).</p>
          <p>After careful consideration, we regret to inform you that your application was <strong>not successful</strong> on this occasion.</p>
          <p>You are welcome to contact our office if you have any questions, or to apply again for a future intake.</p>`;
        break;
      case "enrolled":
        subject = `Welcome to ${institution} – you are enrolled`;
        body = `<p>Dear ${name},</p>
          <p>Welcome! You are now <strong style="color:${GREEN}">enrolled</strong> for ${programme}.</p>
          ${student?.student_number ? box(`Your student number:<br><span style="font-size:22px;font-weight:700;color:${GREEN};font-family:monospace">${esc(student.student_number)}</span>`) : ""}
          <p>Please use your student number in all communication with us. Our office will share your timetable and class details.</p>
          ${trackButton}`;
        break;
    }

    const footer = `${esc(institution)}${contact ? ` · ${contact}` : ""}<br>This is an automatic message about application ${ref}.`;
    const html = layout(institution, logoUrl, body, footer);

    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: { email: fromEmail, name: Deno.env.get("EMAIL_FROM_NAME") || institution },
        to: [{ email: app.email, name: `${app.first_names} ${app.surname}` }],
        replyTo: settings?.contact_email ? { email: settings.contact_email } : undefined,
        subject,
        htmlContent: html,
      }),
    });
    const ok = res.ok;
    const errText = ok ? null : (await res.text()).slice(0, 500);

    await db.from("email_log").insert({
      application_id: app.id, student_id: app.student_id, email_type: status, to_email: app.email, subject, success: ok, error: errText,
    });
    if (ok) await db.from("applications").update({ last_emailed_status: status }).eq("id", app.id);

    return json(ok ? { sent: status } : { error: "Email provider rejected the message", detail: errText }, ok ? 200 : 502);
  } catch (err) {
    return json({ error: (err as Error).message ?? String(err) }, 500);
  }
});
