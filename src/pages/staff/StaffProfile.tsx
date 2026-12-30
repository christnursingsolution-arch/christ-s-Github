import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileUp, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { EmploymentType, Profile, StaffMember } from "@/lib/types";
import { formatDate, friendlyError, moduleLabel } from "@/lib/utils";
import { ComplianceStatusBadge, openComplianceFile, uploadComplianceFile } from "@/pages/qcto/Compliance";
import { StaffPayPanel, WorkRegisterCard } from "./StaffPayPanel";
import { LecturerComplianceCard, StaffWorkCard, TestsMarksCard } from "./LecturerWork";
import { StaffLeaveClaimsCards } from "@/pages/staffportal/LeaveAndClaims";
import { cn } from "@/lib/utils";
import { PortalAccessCard } from "@/pages/staffportal/PortalAccessCard";
import { CoursePicker, saveStaffCourses, useStaffCourses } from "./StaffCourses";
import { documentStatus, EMPLOYMENT_LABELS, registrations, STAFF_DOC_CATEGORIES, STAFF_ROLE_LABELS, useStaff, useStaffDocuments } from "./staffShared";

// ---------------------------------------------------------------------
// Add / edit form
// ---------------------------------------------------------------------
function StaffForm({ current, onDone }: { current: StaffMember | null; onDone: (id: string | null) => void }) {
  const queryClient = useQueryClient();
  const staff = useStaff();
  const logins = useQuery({
    queryKey: ["profiles-for-staff"],
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("*").order("full_name");
      if (error) throw error;
      return data as Profile[];
    },
  });
  const linked = new Set((staff.data ?? []).filter((s) => s.id !== current?.id).map((s) => s.user_id).filter(Boolean));
  const [f, setF] = useState({
    user_id: current?.user_id ?? "", first_names: current?.first_names ?? "", surname: current?.surname ?? "", id_number: current?.id_number ?? "",
    email: current?.email ?? "", phone: current?.phone ?? "", job_title: current?.job_title ?? "", employment_type: (current?.employment_type ?? "full_time") as EmploymentType,
    start_date: current?.start_date ?? "", end_date: current?.end_date ?? "", is_active: current?.is_active ?? true,
    highest_qualification: current?.highest_qualification ?? "", professional_body: current?.professional_body ?? "",
    professional_reg_number: current?.professional_reg_number ?? "", professional_reg_expiry: current?.professional_reg_expiry ?? "",
    assessor_reg_number: current?.assessor_reg_number ?? "", assessor_reg_expiry: current?.assessor_reg_expiry ?? "",
    moderator_reg_number: current?.moderator_reg_number ?? "", moderator_reg_expiry: current?.moderator_reg_expiry ?? "",
    emergency_contact: current?.emergency_contact ?? "", notes: current?.notes ?? "",
    date_of_birth: current?.date_of_birth ?? "",
  });
  const [roles, setRoles] = useState<string[]>(current?.staff_roles ?? ["facilitator"]);
  const [courses, setCourses] = useState<string[]>([]);
  const savedCourses = useStaffCourses(current?.id ?? null);
  const [newRole, setNewRole] = useState("");
  const knownRoles = [...new Set([...Object.keys(STAFF_ROLE_LABELS), ...(staff.data ?? []).flatMap((s) => s.staff_roles), ...roles])];
  function addRole() {
    const r = newRole.trim();
    if (r && !roles.includes(r)) setRoles((x) => [...x, r]);
    setNewRole("");
  }
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  function pickLogin(id: string) {
    const p = logins.data?.find((x) => x.id === id);
    setF((x) => {
      if (!p || x.first_names) return { ...x, user_id: id };
      const [first, ...rest] = (p.full_name || "").trim().split(/\s+/);
      return { ...x, user_id: id, first_names: first ?? "", surname: rest.join(" "), email: x.email || p.email || "", phone: x.phone || p.phone || "" };
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const t = (v: string) => v.trim() || null;
    const payload = {
      user_id: f.user_id || null, first_names: f.first_names.trim(), surname: f.surname.trim(), id_number: t(f.id_number), email: t(f.email), phone: t(f.phone),
      job_title: t(f.job_title), staff_roles: roles, employment_type: f.employment_type, start_date: f.start_date || null, end_date: f.end_date || null,
      is_active: f.is_active, highest_qualification: t(f.highest_qualification), professional_body: t(f.professional_body),
      professional_reg_number: t(f.professional_reg_number), professional_reg_expiry: f.professional_reg_expiry || null,
      assessor_reg_number: t(f.assessor_reg_number), assessor_reg_expiry: f.assessor_reg_expiry || null,
      moderator_reg_number: t(f.moderator_reg_number), moderator_reg_expiry: f.moderator_reg_expiry || null,
      emergency_contact: t(f.emergency_contact), notes: t(f.notes),
      // Only once migration 035 (birthdays) has been run.
      ...(current && !("date_of_birth" in current) ? {} : { date_of_birth: f.date_of_birth || null }),
    };
    // If the database has not had an update yet (e.g. 035 birthdays), leave out the missing column and save the rest.
    const data: Record<string, unknown> = { ...payload };
    let res;
    for (let tries = 0; ; tries++) {
      res = current
        ? await supabase.from("staff_members").update(data as never).eq("id", current.id).select("id").single()
        : await supabase.from("staff_members").insert(data as never).select("id").single();
      const missing = res.error?.message.match(/find the '([a-z_]+)' column of 'staff_members'/)?.[1];
      if (!missing || !(missing in data) || tries > 5) break;
      delete data[missing];
    }
    if (res.error) { setSaving(false); return setError(friendlyError(res.error)); }
    // The course(s) they teach – saved with the staff member, also without a login.
    const staffId = (res.data as { id: string }).id;
    const before = savedCourses.data ?? [];
    if (courses.length || before.length) {
      try {
        await saveStaffCourses(staffId, courses, before);
      } catch (err) {
        setSaving(false);
        return setError(`Saved, but the course could not be saved: ${friendlyError(err)}`);
      }
      queryClient.invalidateQueries({ queryKey: ["staff_courses"] });
    }
    setSaving(false);
    queryClient.invalidateQueries({ queryKey: ["staff_members"] });
    onDone((res.data as { id: string }).id);
  }

  return (
    <form onSubmit={save} className="space-y-6">
      <Card>
        <CardHeader title="Personal & employment details" />
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="First names" required><Input value={f.first_names} onChange={set("first_names")} required capitalize /></Field>
          <Field label="Surname" required><Input value={f.surname} onChange={set("surname")} required capitalize /></Field>
          <Field label="ID / passport number"><Input value={f.id_number} onChange={set("id_number")} /></Field>
          <Field label="Date of birth" hint="For birthday wishes. Not needed with a South African ID number – it is read from the ID.">
            <Input type="date" value={f.date_of_birth} onChange={set("date_of_birth")} />
          </Field>
          <Field label="Phone"><Input value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Job title"><Input value={f.job_title} onChange={set("job_title")} placeholder="e.g. Nursing facilitator" /></Field>
          <Field label="Employment" required>
            <Select value={f.employment_type} onChange={set("employment_type")}>{Object.entries(EMPLOYMENT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          </Field>
          <Field label="Start date"><Input type="date" value={f.start_date} onChange={set("start_date")} /></Field>
          <Field label="End date" hint="Leave empty while employed."><Input type="date" value={f.end_date} onChange={set("end_date")} /></Field>
          <Field label="Highest qualification" className="sm:col-span-2"><Input value={f.highest_qualification} onChange={set("highest_qualification")} placeholder="e.g. Diploma in Nursing (R425)" /></Field>
          <Field label="CNS-IMS login" hint="Link their login so their classes and registers show here.">
            <Select value={f.user_id} onChange={(e) => pickLogin(e.target.value)}>
              <option value="">No login</option>
              {logins.data?.filter((p) => !linked.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
            </Select>
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <div className="mb-2 text-sm font-medium text-slate-700">Roles</div>
            <div className="flex flex-wrap gap-4">
              {knownRoles.map((v) => (
                <label key={v} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={roles.includes(v)}
                    onChange={(e) => setRoles((r) => (e.target.checked ? [...r, v] : r.filter((x) => x !== v)))} /> {STAFF_ROLE_LABELS[v] ?? v}
                </label>
              ))}
            </div>
            <div className="mt-3 flex max-w-sm gap-2">
              <Input className="h-9" placeholder="Add another role, e.g. Receptionist" value={newRole} onChange={(e) => setNewRole(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRole(); } }} />
              <Button type="button" size="sm" variant="outline" onClick={addRole}><Plus className="h-4 w-4" /> Add</Button>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={f.is_active} onChange={(e) => setF((x) => ({ ...x, is_active: e.target.checked }))} /> Currently working here
          </label>
        </div>
      </Card>
      <CoursePicker staffId={current?.id ?? null} value={courses} onChange={setCourses} />
      <Card>
        <CardHeader title="Registrations" description="QCTO checks that facilitators are qualified and that assessors and moderators are registered. You get an email before any of these expire." />
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <Field label="Professional body"><Input value={f.professional_body} onChange={set("professional_body")} placeholder="e.g. SANC" /></Field>
          <Field label="Professional registration number"><Input value={f.professional_reg_number} onChange={set("professional_reg_number")} /></Field>
          <Field label="Valid until"><Input type="date" value={f.professional_reg_expiry} onChange={set("professional_reg_expiry")} /></Field>
          <Field label="Assessor registration number" className="sm:col-span-2"><Input value={f.assessor_reg_number} onChange={set("assessor_reg_number")} /></Field>
          <Field label="Valid until"><Input type="date" value={f.assessor_reg_expiry} onChange={set("assessor_reg_expiry")} /></Field>
          <Field label="Moderator registration number" className="sm:col-span-2"><Input value={f.moderator_reg_number} onChange={set("moderator_reg_number")} /></Field>
          <Field label="Valid until"><Input type="date" value={f.moderator_reg_expiry} onChange={set("moderator_reg_expiry")} /></Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Other" />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Emergency contact"><Input value={f.emergency_contact} onChange={set("emergency_contact")} placeholder="Name, relationship, phone" /></Field>
          <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        </div>
      </Card>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" variant="gold" loading={saving}>{current ? "Save changes" : "Add staff member"}</Button>
        <Button type="button" variant="outline" onClick={() => onDone(null)}>Cancel</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------
function DocumentsCard({ staff, warnDays }: { staff: StaffMember; warnDays: number }) {
  const docs = useStaffDocuments(staff.id);
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ category: STAFF_DOC_CATEGORIES[0], title: "", issue: "", expiry: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose the file to upload.");
    setSaving(true);
    setError("");
    try {
      const title = form.title.trim() || form.category;
      const path = await uploadComplianceFile(`staff/${staff.id}`, title, file);
      const { error } = await supabase.from("staff_documents").insert({
        staff_id: staff.id, category: form.category, title, file_path: path, file_name: file.name,
        issue_date: form.issue || null, expiry_date: form.expiry || null, notes: form.notes.trim() || null,
      } as never);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ["staff_documents"] });
      setAdding(false);
      setFile(null);
      setForm({ category: STAFF_DOC_CATEGORIES[0], title: "", issue: "", expiry: "", notes: "" });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string, title: string) {
    if (!confirm(`Remove “${title}” from this staff file?`)) return;
    const { error } = await supabase.from("staff_documents").delete().eq("id", id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["staff_documents"] });
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((x) => ({ ...x, [k]: e.target.value }));
  const have = new Set((docs.data ?? []).map((d) => d.category));
  const suggested = ["CV", "ID copy", "Qualification certificate", "Employment contract"].filter((c) => !have.has(c));

  return (
    <Card>
      <CardHeader title="Staff documents" description={suggested.length ? `Still to upload: ${suggested.join(", ")}` : "CV, ID, certificates, contract and clearances."}
        action={!adding && <Button size="sm" variant="gold" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Upload document</Button>} />
      {adding && (
        <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Type" required><Select value={form.category} onChange={set("category")}>{STAFF_DOC_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Description" hint="Optional, e.g. “Diploma in Nursing”."><Input value={form.title} onChange={set("title")} /></Field>
          <Field label="File" required hint="PDF, Word or a photo. Max 20 MB.">
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-brand-50">
              <FileUp className="h-4 w-4 shrink-0 text-brand-600" /><span className="truncate">{file ? file.name : "Choose file…"}</span>
              <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </Field>
          <Field label="Date issued"><Input type="date" value={form.issue} onChange={set("issue")} /></Field>
          <Field label="Expires" hint="Leave empty if it doesn't expire."><Input type="date" value={form.expiry} onChange={set("expiry")} /></Field>
          <Field label="Notes"><Input value={form.notes} onChange={set("notes")} /></Field>
          {error && <div className="sm:col-span-2 lg:col-span-3"><Alert>{error}</Alert></div>}
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <Button type="submit" variant="gold" loading={saving}>Upload</Button>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {docs.isLoading ? <Spinner /> : !docs.data?.length ? (
        <EmptyState title="No documents yet" description="Upload the CV, ID copy, qualification certificates and contract." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {docs.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <div className="font-medium text-slate-800">{d.title}{d.title !== d.category && <span className="ml-2 text-xs font-normal text-slate-500">{d.category}</span>}</div>
                <div className="text-xs text-slate-500">
                  {[d.issue_date && `Issued ${formatDate(d.issue_date)}`, d.expiry_date && `Expires ${formatDate(d.expiry_date)}`, d.file_name, `uploaded ${formatDate(d.uploaded_at)}`].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {d.expiry_date && <ComplianceStatusBadge status={documentStatus(d, warnDays)} expiry={d.expiry_date} hasExpiry />}
                {d.file_path && <Button size="sm" variant="outline" onClick={() => openComplianceFile(d.file_path!, `${d.title} – ${staff.first_names} ${staff.surname}`)}>View</Button>}
                {hasRole("super_admin") && <button onClick={() => remove(d.id, d.title)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Remove"><Trash2 className="h-4 w-4" /></button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Teaching load (for staff with a login)
// ---------------------------------------------------------------------
function TeachingLoad({ userId }: { userId: string }) {
  const groups = useGroups();
  const modules = useModules();
  const groupMap = lookup(groups.data);
  const moduleMap = lookup(modules.data);
  const load = useQuery({
    queryKey: ["teaching-load", userId],
    queryFn: async () => {
      const [{ data: alloc }, { data: sessions }, assessments] = await Promise.all([
        supabase.from("group_modules").select("group_id, module_id").eq("facilitator_id", userId),
        supabase.from("class_sessions").select("session_date, start_time, end_time").eq("facilitator_id", userId).order("session_date", { ascending: false }).limit(500),
        supabase.from("assessments").select("id, moderated").eq("facilitator_id", userId),
      ]);
      const hours = (sessions ?? []).reduce((sum, s) => {
        const [h1, m1] = String(s.start_time).split(":").map(Number);
        const [h2, m2] = String(s.end_time).split(":").map(Number);
        return sum + Math.max(0, (h2 * 60 + m2 - h1 * 60 - m1) / 60);
      }, 0);
      return {
        alloc: (alloc ?? []) as { group_id: string; module_id: string }[],
        sessions: sessions?.length ?? 0,
        lastSession: sessions?.[0]?.session_date as string | undefined,
        hours: Math.round(hours * 10) / 10,
        assessments: assessments.error ? null : assessments.data?.length ?? 0,
      };
    },
  });
  const ownGroups = (groups.data ?? []).filter((g) => g.facilitator_id === userId);

  return (
    <Card>
      <CardHeader title="Teaching load" description="From class allocations, attendance registers and assessments." />
      {load.isLoading ? <Spinner /> : (
        <div className="space-y-4 p-5 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Registers taken" value={String(load.data?.sessions ?? 0)} sub={load.data?.lastSession ? `last ${formatDate(load.data.lastSession)}` : undefined} />
            <Stat label="Hours facilitated" value={String(load.data?.hours ?? 0)} />
            <Stat label="Assessments" value={load.data?.assessments == null ? "—" : String(load.data.assessments)} />
          </div>
          <div>
            <div className="mb-1 font-medium text-slate-700">Classes & modules</div>
            {!ownGroups.length && !load.data?.alloc.length ? <div className="text-slate-500">Not allocated yet – allocate under Academic Management → Facilitator allocation.</div> : (
              <ul className="space-y-1 text-slate-700">
                {ownGroups.map((g) => <li key={g.id}><Badge tone="green">Class facilitator</Badge> <span className="ml-1">{g.name}</span></li>)}
                {load.data?.alloc.map((a) => {
                  const m = moduleMap.get(a.module_id);
                  return <li key={a.group_id + a.module_id}>{groupMap.get(a.group_id)?.name ?? "Class"} · {m ? `${moduleLabel(m).short} ${m.code ?? m.title}` : "Module"}</li>;
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-brand-50 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-bold text-brand-900">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-slate-800">{children || <span className="text-slate-400">—</span>}</div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
export default function StaffProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const staff = useStaff();
  const settings = useInstitutionSettings();
  const warn = settings.data?.compliance_warning_days ?? 60;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "overview";

  if (!id) {
    return (
      <div>
        <PageHeader title="Add staff member" actions={<Link to="/facilitators"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>} />
        <StaffForm current={null} onDone={(newId) => navigate(newId ? `/facilitators/${newId}` : "/facilitators", { replace: true })} />
      </div>
    );
  }
  if (staff.isLoading) return <Spinner />;
  const s = staff.data?.find((x) => x.id === id);
  if (!s) return <Alert>{staff.error ? friendlyError(staff.error) : "Staff member not found."}</Alert>;

  async function remove() {
    if (!confirm(`Delete ${s!.first_names} ${s!.surname} and all their documents from the staff register? (To keep the record, untick “Currently working here” instead.)`)) return;
    const { error } = await supabase.from("staff_members").delete().eq("id", s!.id);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["staff_members"] });
    navigate("/facilitators");
  }

  const regs = registrations(s, warn);

  return (
    <div className="space-y-6">
      <PageHeader title={`${s.first_names} ${s.surname}`} description={[s.job_title, EMPLOYMENT_LABELS[s.employment_type], !s.is_active && "Former staff"].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link to="/facilitators"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Back</Button></Link>
            {!editing && <Button variant="gold" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Edit</Button>}
            {hasRole("super_admin") && <Button variant="outline" className="text-red-600 hover:bg-red-50" onClick={remove}><Trash2 className="h-4 w-4" /></Button>}
          </>
        } />
      {error && <Alert>{error}</Alert>}
      {!editing && (
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {[["overview", "Profile"], ["hours", "Hours, leave & payslips"], ["work", "Submitted work & lesson plans"], ["teaching", "Teaching & compliance"], ["marks", "Tests & marks"], ["documents", "Documents"]]
            .filter(([k]) => k !== "teaching" || s.user_id)
            .map(([k, label]) => (
              <button key={k} onClick={() => setParams({ tab: k })} className={cn("rounded-lg px-3 py-2 text-sm font-medium", tab === k ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>{label}</button>
            ))}
        </div>
      )}
      {editing ? <StaffForm current={s} onDone={() => setEditing(false)} /> : (
        <>
          {tab === "overview" && <><Card>
            <CardHeader title="Details" />
            <div className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Info label="Roles"><div className="flex flex-wrap gap-1">{s.staff_roles.map((r) => <Badge key={r} tone={STAFF_ROLE_LABELS[r] ? "green" : "slate"}>{STAFF_ROLE_LABELS[r] ?? r}</Badge>)}</div></Info>
              <Info label="Phone">{s.phone}</Info>
              <Info label="Email">{s.email}</Info>
              <Info label="ID / passport">{s.id_number}</Info>
              <Info label="Birthday">{birthdayOf(s.date_of_birth, s.id_number)}</Info>
              <Info label="Employed">{s.start_date ? `${formatDate(s.start_date)}${s.end_date ? ` – ${formatDate(s.end_date)}` : " – now"}` : null}</Info>
              <Info label="Highest qualification">{s.highest_qualification}</Info>
              <Info label="CNS-IMS login">{s.user_id ? "Linked" : "No login"}</Info>
              <Info label="Emergency contact">{s.emergency_contact}</Info>
              {s.notes && <div className="sm:col-span-2 lg:col-span-4"><Info label="Notes">{s.notes}</Info></div>}
            </div>
          </Card>
          <Card>
            <CardHeader title="Registrations" />
            {!regs.length ? <EmptyState title="No registrations captured" description="Click Edit to add a professional (e.g. SANC), assessor or moderator registration." /> : (
              <ul className="divide-y divide-slate-100">
                {regs.map((r) => (
                  <li key={r.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                    <div>
                      <div className="font-medium text-slate-800">{r.label}</div>
                      <div className="text-xs text-slate-500">{r.number ? `No. ${r.number}${r.expiry ? ` · valid until ${formatDate(r.expiry)}` : " · no expiry date captured"}` : "Not captured – required for this role"}</div>
                    </div>
                    <ComplianceStatusBadge status={r.status} expiry={r.expiry} hasExpiry={Boolean(r.number)} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <PortalAccessCard staff={s} /></>}
          {tab === "documents" && <DocumentsCard staff={s} warnDays={warn} />}
          {tab === "hours" && <><WorkRegisterCard staff={s} />
          {hasRole("super_admin") ? <><StaffLeaveClaimsCards staffId={s.id} /><StaffPayPanel staff={s} /></> : <Alert tone="gold">Leave, claims, pay and payslips are for Management only.</Alert>}</>}
          {tab === "marks" && (s.user_id ? <TestsMarksCard userId={s.user_id} /> : <Alert tone="gold">This staff file has no CNS-IMS login yet, so no tests were captured by them.</Alert>)}
          {tab === "work" && <StaffWorkCard staffId={s.id} name={`${s.first_names} ${s.surname}`} />}
          {tab === "teaching" && s.user_id && <><LecturerComplianceCard userId={s.user_id} /><TeachingLoad userId={s.user_id} /></>}
        </>
      )}
    </div>
  );
}

/** "12 March" from the date of birth, or from a South African ID number (YYMMDD...). */
function birthdayOf(dob: string | null | undefined, idNumber: string | null) {
  let md = dob ? dob.slice(5, 10) : null;
  const id = (idNumber ?? "").replace(/\s/g, "");
  if (!md && /^\d{13}$/.test(id)) md = `${id.slice(2, 4)}-${id.slice(4, 6)}`;
  if (!md) return null;
  const d = new Date(`2000-${md}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-ZA", { day: "numeric", month: "long" });
}
