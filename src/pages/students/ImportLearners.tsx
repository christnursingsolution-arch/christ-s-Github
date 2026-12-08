import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileSpreadsheet, Upload, XCircle, MinusCircle } from "lucide-react";
import { Alert, Button, Card, PageHeader } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { downloadCsv } from "@/components/charts";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { headerKey, isIsoDate, readSheet, toIsoDate, toIsoMonth } from "@/lib/sheets";
import { cn, friendlyError } from "@/lib/utils";

// ---------------------------------------------------------------------
// Columns: the name we use, and other headings people often use for it
// ---------------------------------------------------------------------
interface Col { key: string; label: string; aliases: string[]; kind?: "date" | "month" | "amount"; required?: boolean; example: string }

const LEARNER_COLS: Col[] = [
  { key: "first_names", label: "First names", aliases: ["firstname", "firstnames", "name", "names", "firstnamess"], required: true, example: "Lerato" },
  { key: "surname", label: "Surname", aliases: ["lastname", "familyname"], required: true, example: "Dlamini" },
  { key: "id_number", label: "ID number", aliases: ["id", "idno", "idnumber", "identitynumber", "said", "passport", "passportnumber", "idpassport", "idorpassportnumber"], example: "0105120345087" },
  { key: "student_number", label: "Student number", aliases: ["studentno", "studentnumber", "learnernumber", "learnerno", "studentid"], example: "" },
  { key: "date_of_birth", label: "Date of birth", aliases: ["dob", "birthdate", "birthday"], kind: "date", example: "2001-05-12" },
  { key: "gender", label: "Gender", aliases: ["sex"], example: "Female" },
  { key: "email", label: "Email", aliases: ["emailaddress", "mail"], example: "lerato@example.com" },
  { key: "phone", label: "Phone", aliases: ["cell", "cellphone", "cellno", "mobile", "phonenumber", "contactnumber", "tel", "cellnumber"], example: "071 234 5678" },
  { key: "alternative_phone", label: "Other phone", aliases: ["alternativephone", "altphone", "otherphone", "phone2", "alternativenumber"], example: "" },
  { key: "address_line1", label: "Address", aliases: ["address", "addressline1", "streetaddress", "physicaladdress"], example: "12 Main Road" },
  { key: "address_line2", label: "Address line 2", aliases: ["addressline2", "suburb"], example: "" },
  { key: "city", label: "City / town", aliases: ["city", "town", "citytown"], example: "Durban" },
  { key: "province", label: "Province", aliases: [], example: "KwaZulu-Natal" },
  { key: "postal_code", label: "Postal code", aliases: ["postalcode", "postcode", "code", "zip"], example: "4001" },
  { key: "emergency_contact_name", label: "Next of kin", aliases: ["nextofkin", "emergencycontact", "emergencycontactname", "nextofkinname"], example: "Thandi Dlamini" },
  { key: "emergency_contact_relationship", label: "Next of kin relationship", aliases: ["relationship", "nextofkinrelationship", "emergencycontactrelationship"], example: "Mother" },
  { key: "emergency_contact_phone", label: "Next of kin phone", aliases: ["nextofkinphone", "emergencycontactphone", "emergencyphone", "nextofkinnumber"], example: "082 345 6789" },
  { key: "course", label: "Course", aliases: ["qualification", "programme", "program", "coursename"], example: "Health Promotion Officer" },
  { key: "group", label: "Group", aliases: ["class", "intake", "groupname", "cohort"], example: "" },
  { key: "learning_mode", label: "Learning mode", aliases: ["mode", "learningmode", "studymode"], example: "Face to face" },
  { key: "registration_date", label: "Registration date", aliases: ["registrationdate", "dateregistered", "startdate", "registered", "enrolmentdate", "enrollmentdate", "datejoined"], kind: "date", example: "2025-02-03" },
  { key: "status", label: "Status", aliases: [], example: "Active" },
  { key: "notes", label: "Notes", aliases: ["comments", "note"], example: "" },
  { key: "fee_plan", label: "Fee plan", aliases: ["feeplan", "paymentplan", "plan"], example: "Monthly" },
  { key: "total_fee", label: "Total fee", aliases: ["totalfee", "coursefee", "fullfee", "fee"], kind: "amount", example: "" },
  { key: "monthly_fee", label: "Monthly fee", aliases: ["monthlyfee", "monthlyamount", "instalment"], kind: "amount", example: "850" },
  { key: "months", label: "Months", aliases: ["numberofmonths", "nummonths", "duration"], example: "12" },
  { key: "first_payment_month", label: "First payment month", aliases: ["firstpaymentmonth", "firstmonth", "paymentsstart", "firstpayment"], kind: "month", example: "2025-02" },
];

const PAYMENT_COLS: Col[] = [
  { key: "student_number", label: "Student number", aliases: ["studentno", "studentnumber", "learnernumber", "learnerno", "studentid"], example: "" },
  { key: "id_number", label: "ID number", aliases: ["id", "idno", "idnumber", "identitynumber", "said", "passport", "passportnumber"], example: "0105120345087" },
  { key: "payment_date", label: "Payment date", aliases: ["date", "paymentdate", "datepaid", "paid", "paidon"], kind: "date", required: true, example: "2025-02-05" },
  { key: "amount", label: "Amount", aliases: ["amountpaid", "paidamount", "total", "rand"], kind: "amount", required: true, example: "850" },
  { key: "category", label: "Type", aliases: ["type", "category", "paymenttype", "paidfor", "for"], example: "Tuition" },
  { key: "method", label: "Method", aliases: ["paymentmethod", "how", "paidby"], example: "EFT" },
  { key: "reference", label: "Reference", aliases: ["ref", "receipt", "receiptno", "receiptnumber", "reference"], example: "FEB" },
  { key: "notes", label: "Notes", aliases: ["comments", "note"], example: "" },
];

/** "R 1 500,00" / "1,500.00" -> "1500.00" */
function toAmount(raw: string) {
  let s = raw.replace(/[R\s ]/gi, "");
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  return s.replace(/,/g, "");
}

function mapHeaders(headers: string[], cols: Col[]) {
  const used = new Map<number, Col>();
  for (const col of cols) {
    const names = [headerKey(col.key), headerKey(col.label), ...col.aliases];
    const i = headers.findIndex((h, idx) => !used.has(idx) && names.includes(headerKey(h)));
    if (i >= 0) used.set(i, col);
  }
  return used;
}

type Result = { row: number; result: "added" | "skipped" | "error"; name?: string; message: string; student_id?: string; student_number?: string };

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
export default function ImportLearners() {
  const { hasRole } = useAuth();
  const mgmt = hasRole("super_admin");
  const [tab, setTab] = useState<"learners" | "payments">("learners");
  return (
    <div>
      <PageHeader title="Import learners from a spreadsheet"
        description="For learners who trained with us before the system. Nobody is emailed, sent an SMS or notified when they are added." />
      <div className="mb-5 flex flex-wrap gap-1.5">
        {([["learners", "1. Learners"], ...(mgmt ? [["payments", "2. Payments they already made"]] : [])] as [typeof tab, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium", tab === k ? "bg-brand-800 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-brand-50")}>{l}</button>
        ))}
      </div>
      {tab === "learners" ? <Importer key="l" kind="learners" cols={LEARNER_COLS} /> : <Importer key="p" kind="payments" cols={PAYMENT_COLS} />}
      {!mgmt && <p className="mt-4 text-sm text-slate-500">Payments they already made are added by Management (with the security code).</p>}
    </div>
  );
}

function Importer({ kind, cols }: { kind: "learners" | "payments"; cols: Col[] }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [sheet, setSheet] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [askCode, setAskCode] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [pause, setPause] = useState(true);
  const [pauseNote, setPauseNote] = useState("");
  const learners = kind === "learners";

  const mapped = useMemo(() => (sheet ? mapHeaders(sheet.headers, cols) : new Map<number, Col>()), [sheet, cols]);
  // One "Full name" column instead of first names and surname: the last word is the surname.
  const fullNameIdx = useMemo(() => {
    if (!sheet || !learners) return -1;
    const vals = [...mapped.values()].map((c) => c.key);
    if (vals.includes("surname")) return -1;
    return sheet.headers.findIndex((h, i) => !mapped.has(i) && ["fullname", "nameandsurname", "namesurname", "learnername", "studentname", "fullnames"].includes(headerKey(h)));
  }, [sheet, mapped, learners]);
  const ignored = sheet ? sheet.headers.filter((_, i) => !mapped.has(i) && i !== fullNameIdx) : [];

  // Rows ready to send, with problems we can already see here
  const prepared = useMemo(() => {
    if (!sheet) return [];
    return sheet.rows.map((cells) => {
      const o: Record<string, string> = {};
      mapped.forEach((col, i) => {
        let v = cells[i] ?? "";
        if (col.kind === "date") v = toIsoDate(v);
        if (col.kind === "month") v = toIsoMonth(v);
        if (col.kind === "amount") v = toAmount(v);
        o[col.key] = v;
      });
      if (fullNameIdx >= 0) {
        const parts = (cells[fullNameIdx] ?? "").trim().split(/\s+/).filter(Boolean);
        o.surname = parts.length > 1 ? parts.pop()! : "";
        o.first_names = parts.join(" ");
      }
      const problems: string[] = [];
      for (const c of cols) {
        if (c.required && !o[c.key]) problems.push(`${c.label} missing`);
        if (c.kind === "date" && o[c.key] && !isIsoDate(o[c.key])) problems.push(`${c.label} "${o[c.key]}" is not a date`);
        if (c.kind === "amount" && o[c.key] && !/^-?\d+(\.\d+)?$/.test(o[c.key])) problems.push(`${c.label} "${o[c.key]}" is not an amount`);
      }
      if (learners && /^full/i.test(o.fee_plan ?? "") && !(Number(o.total_fee) > 0)) problems.push("Full fee plan needs the total fee");
      if (learners && /^month/i.test(o.fee_plan ?? "") && (!(Number(o.monthly_fee) > 0) || !o.months)) problems.push("Monthly fee plan needs the monthly fee and months");
      if (!learners && !o.student_number && !o.id_number) problems.push("Student number or ID number needed");
      return { data: o, problems };
    });
  }, [sheet, mapped, cols, learners, fullNameIdx]);
  const good = prepared.filter((r) => !r.problems.length);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(""); setResults(null); setSheet(null); setFileName(file.name);
    try {
      const s = await readSheet(file);
      if (!s.rows.length) throw new Error("The file has no rows under the headings.");
      setSheet(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function runLearners() {
    setBusy(true); setError("");
    try {
      const { data, error: err } = await supabase.rpc("import_learners", { _rows: good.map((r) => r.data) });
      if (err) throw err;
      const res = data as Result[];
      setPauseNote("");
      // Existing learners: no automatic messages until someone switches them on
      const added = res.filter((r) => r.result === "added" && r.student_id).map((r) => r.student_id!);
      if (pause && added.length) {
        for (let i = 0; i < added.length; i += 200) {
          const { error: pErr } = await supabase.from("students").update({ messages_paused: true } as never).in("id", added.slice(i, i + 200));
          if (pErr) {
            setPauseNote(/messages_paused/.test(pErr.message)
              ? "The learners were added, but their messages could NOT be paused: run database update 055 in Supabase first. Until then they get automatic messages like everyone else."
              : `The learners were added, but pausing their messages failed: ${friendlyError(pErr)}`);
            break;
          }
        }
      }
      finish(res);
    } catch (e) {
      setError(/import_learners/.test(String((e as Error).message)) ? "Run database update 053 in Supabase first (see the README)." : friendlyError(e));
    } finally { setBusy(false); }
  }

  async function runPayments(code: string): Promise<string | null> {
    const { data, error: err } = await supabase.rpc("import_payments", { _rows: good.map((r) => r.data), _key: code });
    if (err) return /import_payments/.test(err.message) ? "Run database update 053 in Supabase first (see the README)." : friendlyError(err);
    const d = data as { status: string; results?: Result[] };
    if (d.status !== "done") return approvalProblem(d.status) ?? "Could not import.";
    finish(d.results ?? []);
    return null;
  }

  function finish(res: Result[]) {
    // Map back to the spreadsheet row numbers (heading row is row 1)
    const goodIdx = prepared.map((r, i) => (r.problems.length ? -1 : i)).filter((i) => i >= 0);
    setResults(res.map((r) => ({ ...r, row: goodIdx[r.row - 1] + 2 })));
    qc.invalidateQueries();
  }

  const template = () => downloadCsv(learners ? "CNS learners import template" : "CNS payments import template", [Object.fromEntries(cols.map((c) => [c.key, c.example]))],
    cols.map((c) => ({ label: c.label, value: (r: Record<string, string>) => r[c.key] })));

  const counts = results && { added: results.filter((r) => r.result === "added").length, skipped: results.filter((r) => r.result === "skipped").length, error: results.filter((r) => r.result === "error").length };

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
          {learners ? <>
            <li>Open your list in Google Drive. Choose <strong>File → Download → Microsoft Excel (.xlsx)</strong> (or CSV).</li>
            <li>The first row must be the headings. Use the headings in our template, or similar ones such as “Name”, “Cell”, “ID” – we recognise most of them.</li>
            <li><strong>First names</strong> and <strong>Surname</strong> are needed. The <strong>ID number</strong> stops the same learner being added twice. Course and group must be written as they are in the system.</li>
            <li>Status: <em>Active</em> (studying now – the default), <em>Completed</em> or <em>Withdrawn</em>. Only active and pending learners get payment reminders and birthday wishes.</li>
            <li>To add their tuition plan, fill in <em>Fee plan</em> (Full or Monthly), the fee, number of months and the first payment month. Then import their past payments in step 2, so they are not reminded about months they already paid.</li>
          </> : <>
            <li>One row per payment. Each row needs the learner's <strong>student number</strong> or <strong>ID number</strong>, the <strong>payment date</strong> and the <strong>amount</strong>.</li>
            <li>Type: Tuition (default), Registration, Uniform, Graduation or Other. Method: EFT (default), Cash, Card or Other.</li>
            <li>Import the learners first (step 1). Payments go straight onto their accounts with your security code – the learner is not told.</li>
            <li>A payment already on the account (same learner, type, date, amount and reference) is skipped, so importing the same file twice is safe.</li>
          </>}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" onClick={template}><Download className="h-4 w-4" /> Download template</Button>
          <Button variant="gold" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Choose the spreadsheet</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt,.xls" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        </div>
      </Card>

      {error && <Alert>{error}</Alert>}

      {sheet && !results && (
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <FileSpreadsheet className="h-4 w-4 text-brand-700" />
            <span className="font-semibold text-brand-900">{fileName}</span>
            <span className="text-slate-500">· {prepared.length} row{prepared.length === 1 ? "" : "s"} · {good.length} ready{prepared.length - good.length ? ` · ${prepared.length - good.length} with problems (will be left out)` : ""}</span>
          </div>
          {ignored.length > 0 && <p className="mb-3 text-sm text-amber-700">Columns not used: {ignored.join(", ")}. Rename them like the template if they are needed.</p>}
          <div className="max-h-[28rem] overflow-auto rounded-lg ring-1 ring-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                <tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Check</th>{fullNameIdx >= 0 && <><th className="px-3 py-2">First names</th><th className="px-3 py-2">Surname</th></>}{[...mapped.values()].map((c) => <th key={c.key} className="whitespace-nowrap px-3 py-2">{c.label}</th>)}</tr>
              </thead>
              <tbody>
                {prepared.slice(0, 300).map((r, i) => (
                  <tr key={i} className={cn("border-t border-slate-100", r.problems.length && "bg-red-50")}>
                    <td className="px-3 py-1.5 text-slate-400">{i + 2}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">{r.problems.length ? <span className="font-medium text-red-700">{r.problems.join("; ")}</span> : <span className="text-brand-700">OK</span>}</td>
                    {fullNameIdx >= 0 && <><td className="whitespace-nowrap px-3 py-1.5">{r.data.first_names}</td><td className="whitespace-nowrap px-3 py-1.5">{r.data.surname}</td></>}
                    {[...mapped.values()].map((c) => <td key={c.key} className="whitespace-nowrap px-3 py-1.5">{r.data[c.key]}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {prepared.length > 300 && <p className="mt-2 text-xs text-slate-500">Showing the first 300 rows. All {prepared.length} are imported.</p>}
          {learners && (
            <label className={cn("mt-3 flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm", pause ? "border-gold-400 bg-gold-50" : "border-slate-200")}>
              <input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} className="mt-0.5 h-5 w-5 rounded accent-brand-700" />
              <span>
                <span className="block font-semibold text-brand-900">Pause automatic messages for these learners</span>
                <span className="text-slate-600">No payment reminders, birthday wishes, timetable or uniform emails and no bulk SMS until you switch them on – in Student Management choose “Messages paused” and click “Switch messages on”.</span>
              </span>
            </label>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button disabled={!good.length || busy} onClick={() => (learners ? runLearners() : setAskCode(true))}>
              {busy ? "Importing…" : `Import ${good.length} ${learners ? `learner${good.length === 1 ? "" : "s"}` : `payment${good.length === 1 ? "" : "s"}`}`}
            </Button>
            <Button variant="outline" onClick={() => { setSheet(null); setFileName(""); }}>Cancel</Button>
            {learners && <span className="text-sm text-slate-500">No email, SMS or notification is sent to the learners.</span>}
          </div>
        </Card>
      )}

      {results && counts && (
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
            <span className="font-semibold text-brand-900">Import finished</span>
            <span className="text-brand-700">{counts.added} added</span>
            <span className="text-slate-500">{counts.skipped} already there</span>
            {counts.error > 0 && <span className="text-red-700">{counts.error} not added</span>}
            <Button variant="outline" onClick={() => downloadCsv(`CNS ${kind} import results`, results, [
              { label: "Row", value: (r: Result) => r.row }, { label: "Name", value: (r: Result) => r.name ?? "" },
              { label: "Student number", value: (r: Result) => r.student_number ?? "" }, { label: "Result", value: (r: Result) => r.result },
              { label: "Message", value: (r: Result) => r.message }])}><Download className="h-4 w-4" /> Results (Excel)</Button>
            <Button variant="outline" onClick={() => { setResults(null); setSheet(null); setFileName(""); }}>Import another file</Button>
          </div>
          <div className="max-h-[28rem] overflow-auto rounded-lg ring-1 ring-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                <tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th>{learners && <th className="px-3 py-2">Student number</th>}<th className="px-3 py-2">Result</th></tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="px-3 py-1.5 text-slate-400">{r.row}</td>
                    <td className="px-3 py-1.5">{r.student_id ? <Link className="text-brand-800 underline" to={`/students/${r.student_id}`}>{r.name}</Link> : r.name}</td>
                    {learners && <td className="px-3 py-1.5 font-mono text-xs">{r.student_number}</td>}
                    <td className="px-3 py-1.5">
                      <span className={cn("inline-flex items-center gap-1.5", r.result === "added" ? "text-brand-700" : r.result === "skipped" ? "text-slate-500" : "text-red-700")}>
                        {r.result === "added" ? <CheckCircle2 className="h-4 w-4" /> : r.result === "skipped" ? <MinusCircle className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                        {r.message}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pauseNote && <div className="mt-3"><Alert tone="gold">{pauseNote}</Alert></div>}
          {learners && counts.added > 0 && pause && !pauseNote && <p className="mt-3 text-sm text-brand-800">Automatic messages are paused for the {counts.added} new learner{counts.added === 1 ? "" : "s"}.</p>}
          {learners && counts.added > 0 && <p className="mt-3 text-sm text-slate-600">Next: if they already paid fees, Management adds those payments in step 2. Each learner can be given portal access later from their file.</p>}
        </Card>
      )}

      {askCode && (
        <ApprovalDialog open title={`Import ${good.length} payment${good.length === 1 ? "" : "s"}`} code="required" confirmLabel="Import payments"
          description="The payments go straight onto the learners' accounts as already received."
          onClose={() => setAskCode(false)} onSubmit={({ code }) => runPayments(code)} />
      )}
    </div>
  );
}
