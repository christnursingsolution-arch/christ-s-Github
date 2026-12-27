import { ReregistrationSettings } from "@/components/Reregistration";
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, CardHeader, Field, Input, Spinner, Textarea } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { EMAIL_FUNCTION, sendLoginEmail, supabase } from "@/lib/supabase";
import type { InstitutionSettings } from "@/lib/types";
import { friendlyError } from "@/lib/utils";
import { signatureUrl } from "@/pages/EnrolmentLetter";
import { SignaturePad, type SignatureValue } from "@/components/SignaturePad";

const TEXT_FIELDS = ["institution_name", "contact_phone", "contact_email", "bank_name", "account_name", "account_number", "branch_code", "account_type", "payment_instructions", "physical_address", "accreditation_number", "company_registration_number", "uif_reference_number", "paye_reference_number", "letter_contact_name", "letter_signatory", "letter_website", "email_copy_to", "reply_inbox", "mailboxes", "stationery_list"] as const;
type Values = Record<(typeof TEXT_FIELDS)[number], string> & { require_fee_before_enrolment: boolean; minimum_attendance_percent: string; payment_window_start_day: string; payment_due_day: string; late_penalty_percent: string; late_fee_free_percent: string; payment_reminders_enabled: boolean; default_pass_mark_percent: string; payfast_enabled: boolean; gate_block_overdue: boolean; birthday_wishes_enabled: boolean; birthday_wishes_staff: boolean; birthday_sms_enabled: boolean; birthday_message: string };

export default function InstitutionSettingsTab() {
  const settings = useInstitutionSettings();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "red" | "green"; text: string } | null>(null);

  useEffect(() => {
    if (settings.data) {
      const s = settings.data as InstitutionSettings;
      setValues({
        ...(Object.fromEntries(TEXT_FIELDS.map((k) => [k, (s[k] as string | null) ?? ""])) as Record<(typeof TEXT_FIELDS)[number], string>),
        require_fee_before_enrolment: s.require_fee_before_enrolment,
        minimum_attendance_percent: String(s.minimum_attendance_percent ?? 80),
        payment_window_start_day: String(s.payment_window_start_day ?? 25),
        payment_due_day: String(s.payment_due_day ?? 7),
        late_penalty_percent: String(s.late_penalty_percent ?? 33),
        late_fee_free_percent: String((s as { late_fee_free_percent?: number }).late_fee_free_percent ?? 50),
        payment_reminders_enabled: s.payment_reminders_enabled ?? true,
        default_pass_mark_percent: String(s.default_pass_mark_percent ?? 50),
        payfast_enabled: s.payfast_enabled ?? false,
        gate_block_overdue: s.gate_block_overdue ?? false,
        birthday_wishes_enabled: s.birthday_wishes_enabled ?? true,
        birthday_wishes_staff: s.birthday_wishes_staff ?? true,
        birthday_sms_enabled: s.birthday_sms_enabled ?? false,
        birthday_message: s.birthday_message ?? "",
      });
    }
  }, [settings.data]);

  if (settings.isLoading || !values) return settings.error ? <Alert>{friendlyError(settings.error)}</Alert> : <Spinner />;

  const hasPassMark = settings.data?.default_pass_mark_percent !== undefined;
  const set = (k: (typeof TEXT_FIELDS)[number]) => (e: { target: { value: string } }) => setValues((v) => v && { ...v, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const payload: Record<string, string | number | boolean | null> = {
      require_fee_before_enrolment: values!.require_fee_before_enrolment,
      minimum_attendance_percent: Math.min(100, Math.max(0, Number(values!.minimum_attendance_percent || 0))),
      payment_window_start_day: Math.min(28, Math.max(1, Number(values!.payment_window_start_day || 25))),
      payment_due_day: Math.min(28, Math.max(1, Number(values!.payment_due_day || 7))),
      late_penalty_percent: Math.min(100, Math.max(0, Number(values!.late_penalty_percent || 0))),
      payment_reminders_enabled: values!.payment_reminders_enabled,
    };
    // Only once update 132 has been run.
    if (settings.data && "late_fee_free_percent" in settings.data) payload.late_fee_free_percent = Math.min(100, Math.max(0, Number(values!.late_fee_free_percent || 0)));
    // Only once migration 014 (assessments) has been run.
    // Only once migration 021 (PayFast) has been run.
    if (settings.data && "payfast_enabled" in settings.data) payload.payfast_enabled = values!.payfast_enabled;
    // Only once migration 032 (student cards) has been run.
    if (settings.data && "gate_block_overdue" in settings.data) payload.gate_block_overdue = values!.gate_block_overdue;
    // Only once migration 035 (birthdays) has been run.
    if (settings.data && "birthday_wishes_enabled" in settings.data) {
      payload.birthday_wishes_enabled = values!.birthday_wishes_enabled;
      payload.birthday_wishes_staff = values!.birthday_wishes_staff;
      payload.birthday_sms_enabled = values!.birthday_sms_enabled;
      payload.birthday_message = values!.birthday_message.trim() || null;
    }
    if (hasPassMark) payload.default_pass_mark_percent = Math.min(100, Math.max(0, Number(values!.default_pass_mark_percent || 50)));
    // Only fields that exist in the database (newer ones need their migration first).
    TEXT_FIELDS.forEach((k) => { if (settings.data && k in settings.data) payload[k] = values![k].trim() || null; });
    payload.institution_name = values!.institution_name.trim() || "Christ Nursing Solution";
    const { error } = await supabase.from("institution_settings").update(payload).eq("id", true);
    setSaving(false);
    if (error) return setMessage({ tone: "red", text: friendlyError(error) });
    setMessage({ tone: "green", text: "Settings saved." });
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
  }

  return (
    <form onSubmit={save} className="space-y-6">
      <Card>
        <CardHeader title="Institution" />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Institution name"><Input value={values.institution_name} onChange={set("institution_name")} /></Field>
          <Field label="Office phone / WhatsApp"><Input value={values.contact_phone} onChange={set("contact_phone")} /></Field>
          <Field label="Office email"><Input type="email" value={values.contact_email} onChange={set("contact_email")} /></Field>
          {settings.data && "email_copy_to" in settings.data && (
            <Field label="Send a copy of every email to" className="sm:col-span-3" hint="Optional. Every email the system sends to learners and applicants is also sent (as BCC) to this address, e.g. admin@christnursingsolution.co.za, so it is in your own mailbox. Leave empty for no copies. You can always open the exact email in the system with “View email”.">
              <Input type="email" value={values.email_copy_to} onChange={set("email_copy_to")} placeholder="admin@christnursingsolution.co.za" />
            </Field>
          )}
          {settings.data && "reply_inbox" in settings.data && (
            <Field label="Replies from applicants go to" className="sm:col-span-3" hint="When applicants or learners press “Reply” on any email from the system, their answer goes to this address and appears in the system (on their application and under Admissions → New messages) – not in Gmail. Use an address on a sub-domain set up in Brevo, e.g. replies@reply.christnursingsolution.co.za (see the README). Leave empty to keep replies going to the office email.">
              <div className="flex flex-wrap gap-2">
                <Input type="email" className="max-w-md" value={values.reply_inbox} onChange={set("reply_inbox")} placeholder="replies@reply.christnursingsolution.co.za" />
                <ConnectInbox />
              </div>
            </Field>
          )}
          {settings.data && "stationery_list" in settings.data && (
            <Field label="Stationery & documents learners must bring" className="sm:col-span-3" hint="One item per line. Put * in front to make it bold (e.g. *Copy of ID). Sent with the “Send stationery reminder” button on each learner file.">
              <Textarea rows={8} value={values.stationery_list} onChange={set("stationery_list")} />
            </Field>
          )}
          {settings.data && "mailboxes" in settings.data && (
            <Field label="The academy's mailboxes" className="sm:col-span-3" hint="The email addresses that are connected to the system, separated by commas – e.g. admin@christnursingsolution.co.za, info@christnursingsolution.co.za, payments@christnursingsolution.co.za. On the Email page you choose which one you send from, and incoming emails show which mailbox they were sent to. (Each one needs a forwarder to the system's inbox address – see the README.) A Gmail address may be listed too: its emails arrive here through Gmail forwarding, and answers go from the academy's address.">
              <Input value={values.mailboxes} onChange={set("mailboxes")} placeholder="admin@christnursingsolution.co.za, info@christnursingsolution.co.za, payments@christnursingsolution.co.za" />
            </Field>
          )}
          <Field label="Physical address" className="sm:col-span-2" hint="Printed on invoices."><Input value={values.physical_address} onChange={set("physical_address")} /></Field>
          <Field label="Accreditation / registration number" hint="Printed on invoices (optional)."><Input value={values.accreditation_number} onChange={set("accreditation_number")} /></Field>
          {settings.data && "uif_reference_number" in settings.data && (
            <>
              <Field label="Company registration number" hint="Printed on payslips."><Input value={values.company_registration_number} onChange={set("company_registration_number")} placeholder="e.g. 2019/069752/07" /></Field>
              <Field label="UIF reference number" hint="Your employer UIF number – printed on payslips."><Input value={values.uif_reference_number} onChange={set("uif_reference_number")} /></Field>
              <Field label="PAYE reference number" hint="Optional – printed on payslips if filled in."><Input value={values.paye_reference_number} onChange={set("paye_reference_number")} placeholder="e.g. 7xxxxxxxxx" /></Field>
            </>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader title="Banking details for EFT payments" description="Shown publicly on the online application form so applicants can pay the registration fee." />
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Bank"><Input value={values.bank_name} onChange={set("bank_name")} placeholder="e.g. FNB" /></Field>
          <Field label="Account name"><Input value={values.account_name} onChange={set("account_name")} /></Field>
          <Field label="Account number"><Input value={values.account_number} onChange={set("account_number")} inputMode="numeric" /></Field>
          <Field label="Branch code"><Input value={values.branch_code} onChange={set("branch_code")} inputMode="numeric" /></Field>
          <Field label="Account type"><Input value={values.account_type} onChange={set("account_type")} placeholder="e.g. Cheque / Current" /></Field>
          <Field label="Extra payment instructions" className="sm:col-span-2 lg:col-span-3">
            <Textarea value={values.payment_instructions} onChange={set("payment_instructions")} placeholder="e.g. Send proof of payment to our WhatsApp number." />
          </Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Enrolment rule" />
        <label className="flex items-start gap-3 p-5 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.require_fee_before_enrolment}
            onChange={(e) => setValues((v) => v && { ...v, require_fee_before_enrolment: e.target.checked })} />
          <span><strong>Require the registration fee to be paid in full before an applicant can be enrolled.</strong><br />
            <span className="text-slate-500">Recommended. Untick to allow enrolment with the fee still outstanding.</span></span>
        </label>
      </Card>
      <ReregistrationSettings />
      <Card>
        <CardHeader title="Attendance & assessments" />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Minimum attendance (%)" hint="Learners below this are flagged in red.">
            <Input type="number" min={0} max={100} value={values.minimum_attendance_percent}
              onChange={(e) => setValues((v) => v && { ...v, minimum_attendance_percent: e.target.value })} />
          </Field>
          {hasPassMark && (
            <Field label="Default pass mark (%)" hint="Used for new assessments; can be changed per assessment.">
              <Input type="number" min={0} max={100} step="0.5" value={values.default_pass_mark_percent}
                onChange={(e) => setValues((v) => v && { ...v, default_pass_mark_percent: e.target.value })} />
            </Field>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader title="Monthly tuition payments" description="Applies to learners on a monthly payment plan." />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Payments open on day" hint="Day of the month, e.g. 25.">
            <Input type="number" min={1} max={28} value={values.payment_window_start_day}
              onChange={(e) => setValues((v) => v && { ...v, payment_window_start_day: e.target.value })} />
          </Field>
          <Field label="Must be paid by day (next month)" hint="e.g. 7 = the 7th of the next month.">
            <Input type="number" min={1} max={28} value={values.payment_due_day}
              onChange={(e) => setValues((v) => v && { ...v, payment_due_day: e.target.value })} />
          </Field>
          <Field label="Late penalty (%)" hint="Added to a month's fee if not enough of it is paid by the due day.">
            <Input type="number" min={0} max={100} step="0.01" value={values.late_penalty_percent}
              onChange={(e) => setValues((v) => v && { ...v, late_penalty_percent: e.target.value })} />
          </Field>
          {settings.data && "late_fee_free_percent" in settings.data ? (
            <Field label="No late fee if at least (%) is paid" hint="e.g. 50 = a learner who paid half of the month by the due day gets no late fee; the rest is still owed as a normal payment.">
              <Input type="number" min={0} max={100} step="1" value={values.late_fee_free_percent}
                onChange={(e) => setValues((v) => v && { ...v, late_fee_free_percent: e.target.value })} />
            </Field>
          ) : <p className="text-xs text-slate-500">Run database update 132 to set “no late fee if half is paid”.</p>}
        </div>
        <label className="flex items-start gap-3 border-t border-slate-100 px-5 py-4 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.payment_reminders_enabled}
            onChange={(e) => setValues((v) => v && { ...v, payment_reminders_enabled: e.target.checked })} />
          <span>
            <span className="font-medium text-slate-800">Send automatic payment reminders</span>
            <span className="block text-slate-500">
              Learners who have not paid (or whose payment is not yet captured) get an email – and an SMS if SMS is switched on – only twice a month:
              on the 25th (payments open) and on the 7th (last day to pay). Learners who have paid in full for the month get nothing.
            </span>
          </span>
        </label>
        {settings.data && "birthday_wishes_enabled" in settings.data && (
          <div className="space-y-3 border-t border-slate-100 px-5 py-4 text-sm">
            <div className="font-medium text-slate-800">🎂 Birthday wishes</div>
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.birthday_wishes_enabled}
                onChange={(e) => setValues((v) => v && { ...v, birthday_wishes_enabled: e.target.checked })} />
              <span>
                <span className="font-medium text-slate-800">Send birthday wishes automatically</span>
                <span className="block text-slate-500">Each morning, learners whose birthday it is get a “Happy birthday” email, and the office email gets a list of today's birthdays. Staff also see the birthdays on their dashboard. The date of birth comes from the learner file, or from the South African ID number.</span>
              </span>
            </label>
            {values.birthday_wishes_enabled && (
              <div className="space-y-3 pl-8">
                <label className="flex items-center gap-3">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={values.birthday_wishes_staff}
                    onChange={(e) => setValues((v) => v && { ...v, birthday_wishes_staff: e.target.checked })} />
                  <span>Also wish <strong>staff</strong> a happy birthday</span>
                </label>
                <label className="flex items-center gap-3">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={values.birthday_sms_enabled}
                    onChange={(e) => setValues((v) => v && { ...v, birthday_sms_enabled: e.target.checked })} />
                  <span>Also send an <strong>SMS</strong> (uses SMS credits)</span>
                </label>
                <Field label="Your own birthday message (optional)" hint="Leave empty for our standard message. {name} is replaced by the person's first name.">
                  <Textarea rows={3} value={values.birthday_message} placeholder="e.g. Happy birthday {name}! The whole CNS family wishes you a blessed day."
                    onChange={(e) => setValues((v) => v && { ...v, birthday_message: e.target.value })} />
                </Field>
              </div>
            )}
          </div>
        )}
        {settings.data && "gate_block_overdue" in settings.data && (
          <label className="flex items-start gap-3 border-t border-slate-100 px-5 py-4 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.gate_block_overdue}
              onChange={(e) => setValues((v) => v && { ...v, gate_block_overdue: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-800">Gate: refuse entry when fees are overdue</span>
              <span className="block text-slate-500">
                When the student card is scanned at the gate, learners with overdue fees are shown as NOT ALLOWED.
                When this is off, they are let in but the gate staff see a warning with the amount owed.
              </span>
            </span>
          </label>
        )}
        {settings.data && "payfast_enabled" in settings.data && (
          <label className="flex items-start gap-3 border-t border-slate-100 px-5 py-4 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.payfast_enabled}
              onChange={(e) => setValues((v) => v && { ...v, payfast_enabled: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-800">Online payments with PayFast</span>
              <span className="block text-slate-500">
                Shows “Pay online” buttons: applicants can pay the registration fee and learners their tuition by card or Instant EFT.
                Payments are recorded automatically once PayFast confirms them. Until your PayFast details are added to the email function,
                PayFast’s <strong>test</strong> mode is used (no real money).
              </span>
            </span>
          </label>
        )}
      </Card>
      {settings.data && "letter_signatory" in settings.data && (
        <Card>
          <CardHeader title="Confirmation of enrolment letter" description="Sent to every learner when they are enrolled. Also on the learner file and in the learner's portal." />
          <div className="grid gap-4 p-5 sm:grid-cols-3">
            <Field label="Contact person (top of the letter)"><Input value={values.letter_contact_name} onChange={set("letter_contact_name")} /></Field>
            <Field label="Signed by"><Input value={values.letter_signatory} onChange={set("letter_signatory")} /></Field>
            <Field label="Website"><Input value={values.letter_website} onChange={set("letter_website")} /></Field>
            <div className="sm:col-span-3"><SignatureUpload signatory={values.letter_signatory} onSigned={(n) => set("letter_signatory")({ target: { value: n } })} path={(settings.data as { letter_signature_path?: string | null }).letter_signature_path ?? null} /></div>
          </div>
        </Card>
      )}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" variant="gold" loading={saving}>Save settings</Button>
    </form>
  );
}

/** The stamp-and-signature picture printed at the bottom of the enrolment letter. Saved at once. */
function SignatureUpload({ path, signatory, onSigned }: { path: string | null; signatory: string; onSigned: (name: string) => void }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [signing, setSigning] = useState(false);
  const [sig, setSig] = useState<SignatureValue | null>(null);
  const [name, setName] = useState(signatory ?? "");
  const [error, setError] = useState("");
  const url = signatureUrl(path);

  async function upload(file: File, signedBy?: string) {
    setError("");
    if (!file.type.startsWith("image/")) return setError("Choose a picture (PNG or JPG).");
    if (file.size > 3 * 1024 * 1024) return setError("The picture must be smaller than 3 MB.");
    setBusy(true);
    const ext = file.name.split(".").pop()?.toLowerCase() || "png";
    const newPath = `letters/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from("website").upload(newPath, file, { contentType: file.type });
    if (up.error) { setBusy(false); return setError(friendlyError(up.error)); }
    const { error } = await supabase.from("institution_settings").update(signedBy ? { letter_signature_path: newPath, letter_signatory: signedBy } : { letter_signature_path: newPath }).eq("id", true);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (signedBy) onSigned(signedBy);
    if (path) void supabase.storage.from("website").remove([path]);
    setSigning(false); setSig(null);
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
  }

  /** The owner signs on screen (mouse, touch screen or signature pad): saved as the letter's signature. */
  async function saveDrawn() {
    setError("");
    if (!sig) return setError("Sign in the box first.");
    if (!name.trim()) return setError("Type the name that must show under the signature.");
    const blob = await (await fetch(sig.dataUrl)).blob();
    await upload(new File([blob], "signature.png", { type: "image/png" }), name.trim());
  }

  async function remove() {
    if (!path || !confirm("Remove the stamp and signature from the letter?")) return;
    setBusy(true);
    const { error } = await supabase.from("institution_settings").update({ letter_signature_path: null }).eq("id", true);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    void supabase.storage.from("website").remove([path]);
    queryClient.invalidateQueries({ queryKey: ["institution_settings"] });
  }

  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">Stamp and signature</div>
      <div className="flex flex-wrap items-center gap-4">
        {url ? <img src={url} alt="Stamp and signature" className="h-28 rounded border border-slate-200 bg-white p-1" /> : <span className="text-sm text-slate-500">No picture yet – the letter is printed without a stamp and signature.</span>}
        <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-brand-50">
          {busy ? "Saving…" : url ? "Change picture" : "Upload picture"}
          <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
        {!signing && <Button type="button" size="sm" variant="gold" onClick={() => { setName(signatory ?? ""); setSigning(true); }}>{url ? "Sign again on screen" : "Sign here on screen"}</Button>}
        {url && <Button type="button" size="sm" variant="ghost" onClick={remove}>Remove</Button>}
      </div>
      {signing && (
        <div className="mt-3 space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
          <p className="text-sm text-slate-600">The owner of the institution signs below (mouse, finger on a touch screen, or the signature pad). The signature and name are printed on the confirmation of enrolment letter.</p>
          <SignaturePad onChange={setSig} who={name || "the owner"} />
          <Field label="Name under the signature" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. M.C Nxedlana" /></Field>
          <div className="flex gap-2">
            <Button type="button" variant="gold" loading={busy} onClick={saveDrawn}>Save signature</Button>
            <Button type="button" variant="outline" onClick={() => { setSigning(false); setSig(null); }}>Cancel</Button>
          </div>
        </div>
      )}
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </div>
  );
}

/** Connects Brevo's inbound parsing to the email function (Management, once – after saving the address). */
function ConnectInbox() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="outline" loading={busy} onClick={async () => {
        setBusy(true); setMsg(null);
        const r = await sendLoginEmail({ run: "inbox-setup", fn: EMAIL_FUNCTION });
        setBusy(false); setMsg(r);
      }}>Connect to Brevo</Button>
      {msg && <span className={msg.ok ? "text-xs text-brand-700" : "text-xs text-red-700"}>{msg.message}</span>}
    </div>
  );
}
