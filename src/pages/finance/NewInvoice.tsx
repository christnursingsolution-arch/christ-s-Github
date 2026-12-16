import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileText, Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import type { Bursary } from "@/components/BursaryPanel";
import { supabase } from "@/lib/supabase";
import type { Invoice, Student } from "@/lib/types";
import { cn, formatRand, friendlyError, fullName } from "@/lib/utils";

type Who = "student" | "sponsor" | "customer";
interface Line { description: string; amount: string }

const addDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Write an invoice or a quotation: for a learner, for a bursary sponsor, or for anyone else. */
export default function NewInvoice() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [docType, setDocType] = useState<"invoice" | "quotation">(params.get("type") === "quotation" ? "quotation" : "invoice");
  const [who, setWho] = useState<Who>(params.get("bursary") ? "sponsor" : params.get("student") ? "student" : "customer");
  const [studentId, setStudentId] = useState(params.get("student") ?? "");
  const [bursaryId, setBursaryId] = useState(params.get("bursary") ?? "");
  const [find, setFind] = useState("");
  const [cust, setCust] = useState({ name: "", company: "", contact: "", email: "", phone: "", address: "", vat_number: "" });
  const [lines, setLines] = useState<Line[]>([{ description: "", amount: "" }]);
  const [paid, setPaid] = useState("");
  const [due, setDue] = useState(addDays(14));
  const [validUntil, setValidUntil] = useState(addDays(30));
  const [course, setCourse] = useState("");
  const [duration, setDuration] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const students = useQuery({
    queryKey: ["students", "for-invoice"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number, status").order("surname").limit(2000);
      if (error) throw error;
      return data as Pick<Student, "id" | "first_names" | "surname" | "student_number" | "status">[];
    },
  });
  const courses = useQuery({
    queryKey: ["qualifications", "for-invoice"],
    queryFn: async () => {
      const { data, error } = await supabase.from("qualifications").select("id, title, duration_text").eq("is_active", true).order("title");
      if (error) throw error;
      return data as { id: string; title: string; duration_text: string | null }[];
    },
  });
  const bursaries = useQuery({
    queryKey: ["bursaries", "all"],
    queryFn: async () => {
      const { data, error } = await supabase.from("bursaries").select("*, students(id, first_names, surname, student_number), applications(id, first_names, surname, reference_number)")
        .neq("status", "declined").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return data as BursaryRow[];
    },
  });

  // Fill the sponsor's details when a bursary is chosen.
  const bursary = bursaries.data?.find((b) => b.id === bursaryId);
  useEffect(() => {
    if (who === "sponsor" && bursary) {
      setCust((c) => ({ ...c, name: bursary.provider, contact: bursary.contact_name ?? "", email: bursary.contact_email ?? "", phone: bursary.contact_phone ?? "" }));
    }
  }, [who, bursary]);

  const total = useMemo(() => lines.reduce((s, l) => s + (Number(l.amount.replace(",", ".")) || 0), 0), [lines]);
  const paidNum = docType === "quotation" ? 0 : Number(paid.replace(",", ".")) || 0;

  const matches = (students.data ?? []).filter((s) => {
    const t = find.trim().toLowerCase();
    return t.length >= 2 && [s.first_names, s.surname, s.student_number, `${s.first_names} ${s.surname}`].some((v) => v?.toLowerCase().includes(t));
  }).slice(0, 8);
  const chosen = students.data?.find((s) => s.id === studentId);

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  async function save() {
    setError("");
    const clean = lines.filter((l) => l.description.trim() || l.amount.trim());
    if (!clean.length) return setError("Add at least one line with a description and an amount.");
    for (const l of clean) {
      if (!l.description.trim()) return setError("Every line needs a description.");
      if (l.amount.trim() === "" || Number.isNaN(Number(l.amount.replace(",", ".")))) return setError(`Enter an amount for “${l.description}”.`);
    }
    if (who === "student" && !studentId) return setError("Choose the learner.");
    if (who === "sponsor" && !bursaryId) return setError("Choose the bursary / sponsor.");
    if (who !== "student" && !cust.name.trim()) return setError("Enter the name of the person or company.");
    if (paidNum > total) return setError("The amount already paid is more than the total.");
    if (!due) return setError("Choose the payment due date.");
    setBusy(true);
    const { data, error } = await supabase.rpc("create_custom_invoice", {
      _doc_type: docType,
      _student_id: who === "student" ? studentId : null,
      _bursary_id: who === "sponsor" ? bursaryId : null,
      _customer: {
        ...(who === "student" ? {} : cust),
        course: course.trim(), duration: duration.trim(),
        valid_until: docType === "quotation" ? validUntil : "",
      },
      _lines: clean.map((l) => ({ description: l.description.trim(), amount: Number(l.amount.replace(",", ".")) })),
      _paid: paidNum,
      _due: due || null,
      _notes: notes.trim() || null,
    });
    setBusy(false);
    if (error) {
      if (/create_custom_invoice/.test(error.message)) return setError("Please run update 099 in Supabase first (SQL editor), then try again.");
      return setError(friendlyError(error));
    }
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    navigate(`/invoices/${(data as Invoice).id}`);
  }

  const word = docType === "quotation" ? "quotation" : "invoice";
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={`New ${word}`} description="For a learner, a bursary sponsor, or someone who is not a learner (a person or a company)."
        actions={<Button variant="outline" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4" /> Back</Button>} />
      <Card className="space-y-6 p-5">
        <div>
          <div className="mb-2 text-sm font-semibold text-brand-900">1. What do you want to make?</div>
          <div className="flex flex-wrap gap-2">
            {(["invoice", "quotation"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setDocType(t)}
                className={cn("rounded-lg border px-4 py-2 text-sm font-medium", docType === t ? "border-brand-800 bg-brand-800 text-white" : "border-slate-300 text-slate-700 hover:bg-brand-50")}>
                {t === "invoice" ? "Invoice (asks for payment)" : "Quotation (price only)"}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold text-brand-900">2. Who is it for?</div>
          <div className="flex flex-wrap gap-2">
            {([["student", "A learner"], ["sponsor", "A bursary sponsor"], ["customer", "Someone else (not a learner)"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setWho(k)}
                className={cn("rounded-lg border px-4 py-2 text-sm font-medium", who === k ? "border-brand-800 bg-brand-800 text-white" : "border-slate-300 text-slate-700 hover:bg-brand-50")}>
                {label}
              </button>
            ))}
          </div>

          {who === "student" && (
            <div className="mt-3">
              {chosen ? (
                <div className="flex items-center justify-between rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm">
                  <span><strong>{fullName(chosen)}</strong> · {chosen.student_number}</span>
                  <button className="text-brand-700 underline" onClick={() => { setStudentId(""); setFind(""); }}>change</button>
                </div>
              ) : (
                <>
                  <Input placeholder="Type the learner's name or student number…" value={find} onChange={(e) => setFind(e.target.value)} />
                  {students.isLoading ? <Spinner /> : find.trim().length >= 2 && (
                    <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {matches.length ? matches.map((s) => (
                        <li key={s.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => setStudentId(s.id)}>
                          {fullName(s)} <span className="text-xs text-slate-500">{s.student_number}</span></button></li>
                      )) : <li className="px-3 py-2 text-sm text-slate-500">No learner found.</li>}
                    </ul>
                  )}
                </>
              )}
              <p className="mt-1 text-xs text-slate-500">The learner's name, ID number, address and course are filled in on the {word} automatically.</p>
            </div>
          )}

          {who === "sponsor" && (
            <div className="mt-3 space-y-3">
              {bursaries.isLoading ? <Spinner /> : !bursaries.data?.length ? (
                <Alert tone="gold">No bursaries captured yet. Add the bursary on the learner's file first (Student Management → open the learner → Bursary), or choose “Someone else”.</Alert>
              ) : (
                <Field label="Bursary / sponsor" required>
                  <Select value={bursaryId} onChange={(e) => setBursaryId(e.target.value)}>
                    <option value="">Choose…</option>
                    {bursaries.data.map((b) => (
                      <option key={b.id} value={b.id}>{b.provider} – for {personOf(b)}{b.reference ? ` (ref. ${b.reference})` : ""}</option>
                    ))}
                  </Select>
                </Field>
              )}
              {bursary && <p className="text-xs text-slate-500">The {word} is addressed to the sponsor and names the learner, {personOf(bursary)}. You can change the sponsor's details below.</p>}
            </div>
          )}

          {who !== "student" && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={who === "sponsor" ? "Sponsor name" : "Name (person or company)"} required><Input value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} /></Field>
              <Field label="Company (optional)"><Input value={cust.company} onChange={(e) => setCust({ ...cust, company: e.target.value })} /></Field>
              <Field label="Contact person (optional)"><Input value={cust.contact} onChange={(e) => setCust({ ...cust, contact: e.target.value })} /></Field>
              <Field label="VAT number (optional)"><Input value={cust.vat_number} onChange={(e) => setCust({ ...cust, vat_number: e.target.value })} /></Field>
              <Field label="Email (optional)"><Input type="email" value={cust.email} onChange={(e) => setCust({ ...cust, email: e.target.value })} /></Field>
              <Field label="Phone (optional)"><Input value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} /></Field>
              <Field label="Address (optional)" className="sm:col-span-2"><Textarea rows={2} value={cust.address} onChange={(e) => setCust({ ...cust, address: e.target.value })} /></Field>
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold text-brand-900">3. What is it for?</div>
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="mt-2.5 w-5 text-right text-xs text-slate-400">{i + 1}.</span>
                <Input className="flex-1" placeholder="Description, e.g. Home Based Care course – tuition" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                <Input className="w-32" inputMode="decimal" placeholder="Amount (R)" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} />
                <button type="button" title="Remove this line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  className="mt-1.5 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
          {lines.length < 30 && <Button size="sm" variant="outline" className="mt-2" onClick={() => setLines((ls) => [...ls, { description: "", amount: "" }])}><Plus className="h-4 w-4" /> Add a line</Button>}
          <p className="mt-1 text-xs text-slate-500">For a discount, add a line with a minus amount, e.g. −500.</p>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold text-brand-900">4. Course / programme and duration</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Course / programme" hint={who === "customer" ? undefined : "Leave empty to use the learner's own course."}>
              <Input list="invoice-courses" value={course} placeholder={who === "customer" ? "Choose or type…" : "The learner's course"}
                onChange={(e) => {
                  setCourse(e.target.value);
                  const c = courses.data?.find((x) => x.title === e.target.value);
                  if (c?.duration_text) setDuration(c.duration_text);
                }} />
              <datalist id="invoice-courses">{courses.data?.map((c) => <option key={c.id} value={c.title} />)}</datalist>
            </Field>
            <Field label="Duration" hint={who === "customer" ? "e.g. 12 months, 6 weeks, 3 days" : "Leave empty to use the course's duration (Settings → Courses)."}>
              <Input value={duration} placeholder="e.g. 12 months" onChange={(e) => setDuration(e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {docType === "invoice" && (
            <Field label="Already paid (R)" hint="Leave empty if nothing was paid yet."><Input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
          )}
          <Field label="Payment due date" required><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          {docType === "quotation" && <Field label="Quotation valid until"><Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>}
          <Field label="Note on the document (optional)" className="sm:col-span-2"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>

        <div className="rounded-lg bg-gold-100 p-4 text-sm">
          <div className="flex justify-between"><span>Total</span><strong>{formatRand(total)}</strong></div>
          {docType === "invoice" && <>
            <div className="flex justify-between text-slate-600"><span>Less already paid</span><span>– {formatRand(paidNum)}</span></div>
            <div className="mt-1 flex justify-between text-base font-bold text-brand-900"><span>Amount due</span><span>{formatRand(Math.max(total - paidNum, 0))}</span></div>
          </>}
        </div>

        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => navigate(-1)}>Cancel</Button>
          <Button variant="gold" onClick={save} loading={busy}><FileText className="h-4 w-4" /> Create {word}</Button>
        </div>
        <p className="text-right text-xs text-slate-500">Once created, a {word} gets its number and cannot be changed. To fix a mistake, cancel it and make a new one.</p>
      </Card>
    </div>
  );
}

export type BursaryRow = Bursary & {
  students: Pick<Student, "id" | "first_names" | "surname" | "student_number"> | null;
  applications: { id: string; first_names: string; surname: string; reference_number: string } | null;
};
export const personOf = (b: BursaryRow) => (b.students ? fullName(b.students) : b.applications ? fullName(b.applications) : "—");
