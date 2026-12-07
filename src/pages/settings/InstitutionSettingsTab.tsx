import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, CardHeader, Field, Input, Spinner, Textarea } from "@/components/ui";
import { useInstitutionSettings } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { InstitutionSettings } from "@/lib/types";
import { friendlyError } from "@/lib/utils";

const TEXT_FIELDS = ["institution_name", "contact_phone", "contact_email", "bank_name", "account_name", "account_number", "branch_code", "account_type", "payment_instructions", "physical_address", "accreditation_number", "company_registration_number", "uif_reference_number", "paye_reference_number"] as const;
type Values = Record<(typeof TEXT_FIELDS)[number], string> & { require_fee_before_enrolment: boolean; minimum_attendance_percent: string; payment_window_start_day: string; payment_due_day: string; late_penalty_percent: string; payment_reminders_enabled: boolean; default_pass_mark_percent: string; payfast_enabled: boolean; gate_block_overdue: boolean; birthday_wishes_enabled: boolean; birthday_wishes_staff: boolean; birthday_sms_enabled: boolean; birthday_message: string };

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
          <Field label="Late penalty (%)" hint="Added to a month's fee if it is not paid in full by the due day.">
            <Input type="number" min={0} max={100} step="0.01" value={values.late_penalty_percent}
              onChange={(e) => setValues((v) => v && { ...v, late_penalty_percent: e.target.value })} />
          </Field>
        </div>
        <label className="flex items-start gap-3 border-t border-slate-100 px-5 py-4 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={values.payment_reminders_enabled}
            onChange={(e) => setValues((v) => v && { ...v, payment_reminders_enabled: e.target.checked })} />
          <span>
            <span className="font-medium text-slate-800">Send automatic payment reminders</span>
            <span className="block text-slate-500">
              Learners who have not paid (or whose payment is not yet captured) get an email – and an SMS if SMS is switched on – 2 days before payments open,
              on the day payments open, and on the last day to pay. Learners who have paid in full for the month get nothing.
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
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" variant="gold" loading={saving}>Save settings</Button>
    </form>
  );
}
