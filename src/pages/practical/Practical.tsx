import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, ClipboardCheck, ExternalLink, HeartPulse, Paperclip, Pencil, Plus, Search, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useFacilitators, useGroups, useInstitutionSettings, useModules } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { LogbookEntry, Placement, PlacementStatus, PlacementType, Student, Workplace } from "@/lib/types";
import { cn, formatDate, formatHours, friendlyError, fullName, moduleLabel } from "@/lib/utils";
import { complianceStatus, ComplianceStatusBadge } from "@/pages/qcto/Compliance";
import {
  FileInput, HoursBar, openPracticalFile, PLACEMENT_STATUS, PLACEMENT_TYPE_LABELS, practicalError, uploadPracticalFile,
  useLogbook, usePlacementProgress, usePlacements, useWorkplaces, WORKPLACE_KINDS,
} from "./practicalShared";

type StudentLite = Pick<Student, "id" | "first_names" | "surname" | "student_number" | "group_id" | "qualification_id" | "status">;

export function useStudentsLite() {
  return useQuery({
    queryKey: ["students-lite"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("id, first_names, surname, student_number, group_id, qualification_id, status").order("surname");
      if (error) throw error;
      return data as StudentLite[];
    },
  });
}

// ---------------------------------------------------------------------
// Workplace form
// ---------------------------------------------------------------------
function WorkplaceForm({ workplace, onDone }: { workplace: Workplace | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const w = workplace;
  const [f, setF] = useState({
    name: w?.name ?? "", kind: w?.kind ?? "clinic", contact_person: w?.contact_person ?? "", contact_position: w?.contact_position ?? "", contact_phone: w?.contact_phone ?? "",
    contact_email: w?.contact_email ?? "", address: w?.address ?? "", town: w?.town ?? "", approval_number: w?.approval_number ?? "", agreement_start: w?.agreement_start ?? "",
    agreement_expiry: w?.agreement_expiry ?? "", max_learners: w?.max_learners != null ? String(w.max_learners) : "", is_active: w?.is_active ?? true, notes: w?.notes ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const t = (v: string) => v.trim() || null;
    const row: Record<string, unknown> = {
      name: f.name.trim(), kind: f.kind, contact_person: t(f.contact_person), contact_position: t(f.contact_position), contact_phone: t(f.contact_phone), contact_email: t(f.contact_email),
      address: t(f.address), town: t(f.town), approval_number: t(f.approval_number), agreement_start: f.agreement_start || null, agreement_expiry: f.agreement_expiry || null,
      max_learners: f.max_learners ? Number(f.max_learners) : null, is_active: f.is_active, notes: t(f.notes),
    };
    try {
      let id = w?.id;
      if (w) {
        const { error } = await supabase.from("workplaces").update(row as never).eq("id", w.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("workplaces").insert(row as never).select("id").single();
        if (error) throw error;
        id = (data as { id: string }).id;
      }
      if (file && id) {
        const path = await uploadPracticalFile(`workplaces/${id}`, "agreement", file);
        const { error } = await supabase.from("workplaces").update({ agreement_path: path } as never).eq("id", id);
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ["workplaces"] });
      onDone();
    } catch (err) {
      setError(practicalError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Name of workplace" required className="sm:col-span-2"><Input value={f.name} onChange={set("name")} required placeholder="e.g. Galeshewe Day Hospital" /></Field>
      <Field label="Type">
        <Select value={f.kind} onChange={set("kind")}>{Object.entries(WORKPLACE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Field>
      <Field label="Max learners at a time"><Input type="number" min="0" value={f.max_learners} onChange={set("max_learners")} /></Field>
      <Field label="Contact person / supervisor"><Input value={f.contact_person} onChange={set("contact_person")} capitalize /></Field>
      <Field label="Position"><Input value={f.contact_position} onChange={set("contact_position")} placeholder="e.g. Operational manager" /></Field>
      <Field label="Phone"><Input value={f.contact_phone} onChange={set("contact_phone")} /></Field>
      <Field label="Email"><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></Field>
      <Field label="Street address" className="sm:col-span-2"><Input value={f.address} onChange={set("address")} /></Field>
      <Field label="Town"><Input value={f.town} onChange={set("town")} capitalize /></Field>
      <Field label="QCTO workplace approval no." hint="If the workplace is approved."><Input value={f.approval_number} onChange={set("approval_number")} /></Field>
      <Field label="Agreement (MOU) from"><Input type="date" value={f.agreement_start} onChange={set("agreement_start")} /></Field>
      <Field label="Agreement expires" hint="You get an email before it expires."><Input type="date" value={f.agreement_expiry} onChange={set("agreement_expiry")} /></Field>
      <div className="sm:col-span-2"><FileInput label={w?.agreement_path ? "Replace signed agreement" : "Signed agreement (MOU)"} file={file} setFile={setFile} /></div>
      <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Input value={f.notes} onChange={set("notes")} placeholder="e.g. Learners must wear full uniform; report to reception" /></Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF((x) => ({ ...x, is_active: e.target.checked }))} /> In use</label>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={saving}>{w ? "Save workplace" : "Add workplace"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function WorkplacesTab({ isAdmin }: { isAdmin: boolean }) {
  const workplaces = useWorkplaces();
  const placements = usePlacements();
  const settings = useInstitutionSettings();
  const [editing, setEditing] = useState<Workplace | "new" | null>(null);
  const warn = Number(settings.data?.compliance_warning_days ?? 60);
  const activeCount = (id: string) => (placements.data ?? []).filter((p) => p.workplace_id === id && p.status === "active").length;

  return (
    <Card>
      <CardHeader title="Workplaces" description="Clinics, old-age homes, hospices and other sites where learners do their practical and workplace hours."
        action={isAdmin && !editing ? <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add workplace</Button> : undefined} />
      {editing && <WorkplaceForm key={editing === "new" ? "new" : editing.id} workplace={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      {workplaces.isLoading ? <Spinner /> : workplaces.error ? <div className="p-4"><Alert>{practicalError(workplaces.error)}</Alert></div> : !workplaces.data?.length ? (
        <EmptyState icon={<Building2 className="h-6 w-6" />} title="No workplaces yet" description={isAdmin ? "Add the sites you have agreements with, then place learners there." : "No workplaces have been added yet."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Workplace</th><th className="px-4 py-2">Contact</th><th className="px-4 py-2">Learners now</th><th className="px-4 py-2">Agreement</th><th className="px-4 py-2" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {workplaces.data.map((w) => {
                const n = activeCount(w.id);
                const st = complianceStatus({ hasFile: Boolean(w.agreement_path), required: true, expiry: w.agreement_expiry, hasExpiry: true }, warn);
                return (
                  <tr key={w.id} className={cn("align-top", !w.is_active && "opacity-50")}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-brand-900">{w.name}</div>
                      <div className="text-xs text-slate-500">{WORKPLACE_KINDS[w.kind] ?? w.kind}{w.town ? ` · ${w.town}` : ""}{!w.is_active ? " · not in use" : ""}</div>
                      {w.approval_number && <div className="text-xs text-slate-500">QCTO approval {w.approval_number}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div>{w.contact_person ?? "—"}{w.contact_position ? <span className="text-slate-500"> ({w.contact_position})</span> : ""}</div>
                      <div className="text-xs text-slate-500">{[w.contact_phone, w.contact_email].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-4 py-3">{n}{w.max_learners != null ? ` of ${w.max_learners}` : ""}{w.max_learners != null && n > w.max_learners && <Badge tone="red">Over capacity</Badge>}</td>
                    <td className="px-4 py-3">
                      <ComplianceStatusBadge status={st} expiry={w.agreement_expiry} hasExpiry />
                      <div className="mt-1 text-xs text-slate-500">{w.agreement_expiry ? `Until ${formatDate(w.agreement_expiry)}` : "No expiry date"}</div>
                      {w.agreement_path && <button onClick={() => openPracticalFile(w.agreement_path!, `Workplace agreement – ${w.name}`)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5" /> Agreement</button>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {isAdmin && <button onClick={() => setEditing(w)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-700" title="Edit"><Pencil className="h-4 w-4" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Placement form (one or many learners at once)
// ---------------------------------------------------------------------
export function PlacementForm({ placement, defaultStudentId, onDone }: { placement: Placement | null; defaultStudentId?: string; onDone: (id?: string) => void }) {
  const queryClient = useQueryClient();
  const p = placement;
  const groups = useGroups();
  const students = useStudentsLite();
  const workplaces = useWorkplaces();
  const facilitators = useFacilitators();
  const [groupId, setGroupId] = useState("");
  const [picked, setPicked] = useState<string[]>(p ? [p.student_id] : defaultStudentId ? [defaultStudentId] : []);
  const [f, setF] = useState({
    workplace_id: p?.workplace_id ?? "", module_id: p?.module_id ?? "", placement_type: (p?.placement_type ?? "work_experience") as PlacementType,
    supervisor_name: p?.supervisor_name ?? "", supervisor_position: p?.supervisor_position ?? "", supervisor_phone: p?.supervisor_phone ?? "", supervisor_email: p?.supervisor_email ?? "",
    facilitator_id: p?.facilitator_id ?? "", start_date: p?.start_date ?? "", end_date: p?.end_date ?? "", required_hours: p?.required_hours != null ? String(p.required_hours) : "",
    status: (p?.status ?? "planned") as PlacementStatus, notes: p?.notes ?? "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const studentMap = lookup(students.data);
  const firstStudent = studentMap.get(picked[0] ?? "");
  const modules = useModules(firstStudent?.qualification_id ?? null);
  const wp = workplaces.data?.find((w) => w.id === f.workplace_id);
  const classStudents = (students.data ?? []).filter((s) => s.group_id === groupId && (s.status === "active" || s.status === "pending"));

  // Fill the supervisor from the workplace contact.
  useEffect(() => {
    if (!wp || p) return;
    setF((x) => ({ ...x, supervisor_name: x.supervisor_name || wp.contact_person || "", supervisor_position: x.supervisor_position || wp.contact_position || "", supervisor_phone: x.supervisor_phone || wp.contact_phone || "", supervisor_email: x.supervisor_email || wp.contact_email || "" }));
  }, [wp, p]);

  // Module hours as the default hours required; module type as the placement type.
  const module = modules.data?.find((m) => m.id === f.module_id);
  useEffect(() => {
    if (!module || p) return;
    setF((x) => ({ ...x, required_hours: x.required_hours || (module.notional_hours ? String(module.notional_hours) : ""), placement_type: module.module_type === "practical" ? "practical" : "work_experience" }));
  }, [module, p]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!picked.length) return setError("Choose at least one learner.");
    setSaving(true);
    setError("");
    const t = (v: string) => v.trim() || null;
    const base = {
      workplace_id: f.workplace_id, module_id: f.module_id || null, placement_type: f.placement_type, supervisor_name: t(f.supervisor_name), supervisor_position: t(f.supervisor_position),
      supervisor_phone: t(f.supervisor_phone), supervisor_email: t(f.supervisor_email), facilitator_id: f.facilitator_id || null, start_date: f.start_date, end_date: f.end_date || null,
      required_hours: f.required_hours ? Number(f.required_hours) : null, status: f.status, notes: t(f.notes),
    };
    const { data, error } = p
      ? await supabase.from("placements").update(base as never).eq("id", p.id).select("id")
      : await supabase.from("placements").insert(picked.map((student_id) => ({ ...base, student_id })) as never).select("id");
    setSaving(false);
    if (error) return setError(practicalError(error));
    queryClient.invalidateQueries({ queryKey: ["placements"] });
    queryClient.invalidateQueries({ queryKey: ["placement_progress"] });
    const rows = (data ?? []) as { id: string }[];
    onDone(rows.length === 1 ? rows[0].id : undefined);
  }

  return (
    <form onSubmit={save} className="grid gap-4 border-b border-slate-100 bg-brand-50/40 p-5 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
      {p ? (
        <Field label="Learner" className="sm:col-span-2"><Input value={firstStudent ? `${fullName(firstStudent)} (${firstStudent.student_number})` : "…"} disabled /></Field>
      ) : (
        <div className="space-y-2 sm:col-span-2 lg:col-span-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Learner(s)" required>
              <Select className="w-72" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">Pick a class to choose learners…</option>
                {groups.data?.filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            {groupId && classStudents.length > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={() => setPicked((x) => [...new Set([...x, ...classStudents.map((s) => s.id)])])}>Select whole class</Button>
            )}
            {picked.length > 0 && <span className="pb-2 text-sm text-slate-600">{picked.length} learner{picked.length === 1 ? "" : "s"} chosen</span>}
          </div>
          {groupId && !classStudents.length && <div className="text-sm text-slate-500">No active learners in this class.</div>}
          <div className="flex flex-wrap gap-1.5">
            {[...new Set([...picked, ...classStudents.map((s) => s.id)])].map((id) => {
              const s = studentMap.get(id);
              if (!s) return null;
              const on = picked.includes(id);
              return (
                <button key={id} type="button" onClick={() => setPicked((x) => (on ? x.filter((y) => y !== id) : [...x, id]))}
                  className={cn("rounded-lg border px-2.5 py-1 text-xs font-medium", on ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50")}>
                  {fullName(s)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Field label="Workplace" required className={p ? "sm:col-span-2" : "sm:col-span-2"}>
        <Select value={f.workplace_id} onChange={set("workplace_id")} required>
          <option value="">Select a workplace…</option>
          {workplaces.data?.filter((w) => w.is_active || w.id === f.workplace_id).map((w) => <option key={w.id} value={w.id}>{w.name}{w.town ? ` (${w.town})` : ""}</option>)}
        </Select>
      </Field>
      <Field label="Module">
        <Select value={f.module_id} onChange={set("module_id")} disabled={!firstStudent}>
          <option value="">Not module-specific</option>
          {(modules.data ?? []).filter((m) => m.is_active && m.module_type !== "knowledge").map((m) => <option key={m.id} value={m.id}>{moduleLabel(m).short} · {m.code ? `${m.code} ` : ""}{m.title}</option>)}
        </Select>
      </Field>
      <Field label="Type">
        <Select value={f.placement_type} onChange={set("placement_type")}>{Object.entries(PLACEMENT_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Field>
      <Field label="Workplace supervisor / mentor"><Input value={f.supervisor_name} onChange={set("supervisor_name")} /></Field>
      <Field label="Supervisor's position"><Input value={f.supervisor_position} onChange={set("supervisor_position")} placeholder="e.g. Professional nurse" /></Field>
      <Field label="Supervisor's phone"><Input value={f.supervisor_phone} onChange={set("supervisor_phone")} /></Field>
      <Field label="Supervisor's email"><Input type="email" value={f.supervisor_email} onChange={set("supervisor_email")} /></Field>
      <Field label="Our facilitator / assessor" hint="Can approve this learner's logbook.">
        <Select value={f.facilitator_id} onChange={set("facilitator_id")}>
          <option value="">Not assigned</option>
          {facilitators.data?.map((x) => <option key={x.id} value={x.id}>{x.full_name || x.email}</option>)}
        </Select>
      </Field>
      <Field label="Start date" required><Input type="date" value={f.start_date} onChange={set("start_date")} required /></Field>
      <Field label="End date"><Input type="date" value={f.end_date} onChange={set("end_date")} /></Field>
      <Field label="Hours required" hint="From the module's hours, if set."><Input type="number" min="0" step="0.5" value={f.required_hours} onChange={set("required_hours")} /></Field>
      <Field label="Status">
        <Select value={f.status} onChange={set("status")}>{(Object.keys(PLACEMENT_STATUS) as PlacementStatus[]).map((k) => <option key={k} value={k}>{PLACEMENT_STATUS[k].label}</option>)}</Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
      {error && <div className="sm:col-span-2 lg:col-span-4"><Alert>{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="gold" loading={saving}>{p ? "Save placement" : picked.length > 1 ? `Place ${picked.length} learners` : "Add placement"}</Button>
        <Button type="button" variant="outline" onClick={() => onDone()}>Cancel</Button>
      </div>
    </form>
  );
}

function PlacementsTab({ isAdmin }: { isAdmin: boolean }) {
  const placements = usePlacements();
  const progress = usePlacementProgress();
  const students = useStudentsLite();
  const workplaces = useWorkplaces();
  const groups = useGroups();
  const modules = useModules();
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState<"open" | PlacementStatus | "">("open");
  const [groupId, setGroupId] = useState("");
  const [workplaceId, setWorkplaceId] = useState("");
  const [search, setSearch] = useState("");
  const studentMap = lookup(students.data);
  const wpMap = lookup(workplaces.data);
  const moduleMap = lookup(modules.data);

  const rows = useMemo(() => (placements.data ?? []).filter((p) => {
    const s = studentMap.get(p.student_id);
    if (status === "open" ? !["planned", "active"].includes(p.status) : status && p.status !== status) return false;
    if (groupId && s?.group_id !== groupId) return false;
    if (workplaceId && p.workplace_id !== workplaceId) return false;
    if (search && !`${s ? fullName(s) : ""} ${s?.student_number ?? ""} ${p.supervisor_name ?? ""}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [placements.data, studentMap, status, groupId, workplaceId, search]);
  // Lecturers: also their learners who have no placement yet, so they see all their learners here.
  const unplaced = useMemo(() => (students.data ?? []).filter((s) =>
    ["active", "pending"].includes(s.status) && !(placements.data ?? []).some((p) => p.student_id === s.id)
    && (!groupId || s.group_id === groupId) && !workplaceId && (status === "open" || status === "")
    && (!search || `${fullName(s)} ${s.student_number ?? ""}`.toLowerCase().includes(search.toLowerCase()))), [students.data, placements.data, groupId, workplaceId, status, search]);

  return (
    <Card>
      <CardHeader title="Placements" description="Which learner is placed where, with whom, and how many hours are done."
        action={isAdmin && !adding ? <Button size="sm" variant="gold" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Place learners</Button> : undefined} />
      {adding && <PlacementForm placement={null} onDone={() => setAdding(false)} />}
      <div className="flex flex-wrap gap-2 border-b border-slate-100 px-5 py-3">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="w-full pl-9" placeholder="Search learner…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="open">Planned & in progress</option>
          {(Object.keys(PLACEMENT_STATUS) as PlacementStatus[]).map((k) => <option key={k} value={k}>{PLACEMENT_STATUS[k].label}</option>)}
          <option value="">All</option>
        </Select>
        <Select className="w-52" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All classes</option>
          {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select className="w-56" value={workplaceId} onChange={(e) => setWorkplaceId(e.target.value)}>
          <option value="">All workplaces</option>
          {workplaces.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
      </div>
      {placements.isLoading ? <Spinner /> : placements.error ? <div className="p-4"><Alert>{practicalError(placements.error)}</Alert></div> : !rows.length && !unplaced.length ? (
        <EmptyState icon={<HeartPulse className="h-6 w-6" />} title="No placements" description={isAdmin ? "Add your workplaces first (Workplaces tab), then click “Place learners”." : "No placements for your learners yet."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Learner</th><th className="px-4 py-2">Workplace</th><th className="px-4 py-2">Dates</th><th className="px-4 py-2">Hours</th><th className="px-4 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((p) => {
                const s = studentMap.get(p.student_id);
                const pr = progress.data?.get(p.id);
                const m = p.module_id ? moduleMap.get(p.module_id) : undefined;
                return (
                  <tr key={p.id} className="align-top hover:bg-brand-50/40">
                    <td className="px-4 py-3">
                      <Link to={`/practical/${p.id}`} className="font-semibold text-brand-800 hover:underline">{s ? fullName(s) : "Learner"}</Link>
                      <div className="text-xs text-slate-500">{s?.student_number}{s?.group_id ? ` · ${groups.data?.find((g) => g.id === s.group_id)?.name ?? ""}` : ""}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{wpMap.get(p.workplace_id)?.name ?? "—"}</div>
                      <div className="text-xs text-slate-500">{m ? `${moduleLabel(m).short} · ${m.code ?? m.title}` : PLACEMENT_TYPE_LABELS[p.placement_type]}{p.supervisor_name ? ` · ${p.supervisor_name}` : ""}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(p.start_date)}{p.end_date ? <div className="text-xs text-slate-500">to {formatDate(p.end_date)}</div> : null}</td>
                    <td className="px-4 py-3">
                      <HoursBar progress={pr} required={p.required_hours} />
                      {Number(pr?.pending_entries ?? 0) > 0 && <div className="mt-1"><Badge tone="gold">{pr!.pending_entries} to approve</Badge></div>}
                    </td>
                    <td className="px-4 py-3"><Badge tone={PLACEMENT_STATUS[p.status].tone}>{PLACEMENT_STATUS[p.status].label}</Badge></td>
                  </tr>
                );
              })}
              {unplaced.map((s) => (
                <tr key={s.id} className="align-top bg-slate-50/50">
                  <td className="px-4 py-3">
                    <Link to={`/students/${s.id}`} className="font-semibold text-brand-800 hover:underline">{fullName(s)}</Link>
                    <div className="text-xs text-slate-500">{s.student_number}{s.group_id ? ` · ${groups.data?.find((g) => g.id === s.group_id)?.name ?? ""}` : ""}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-400" colSpan={3}>{isAdmin ? "Not placed yet – use “Place learners”." : "Not placed yet – Management places learners at a workplace."}</td>
                  <td className="px-4 py-3"><Badge tone="slate">Not placed</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Logbook entries waiting for approval (all learners the user may review)
// ---------------------------------------------------------------------
function ApprovalsTab() {
  const queryClient = useQueryClient();
  const pending = useLogbook(null);
  const placements = usePlacements();
  const students = useStudentsLite();
  const workplaces = useWorkplaces();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const studentMap = lookup(students.data);
  const placementMap = lookup(placements.data);
  const wpMap = lookup(workplaces.data);
  const list = pending.data ?? [];

  async function review(ids: string[], status: "approved" | "rejected", comment: string | null = null) {
    setBusy(true);
    const { error } = await supabase.from("logbook_entries").update({ status, review_comment: comment } as never).in("id", ids);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["logbook"] });
    queryClient.invalidateQueries({ queryKey: ["placement_progress"] });
  }
  function sendBack(e: LogbookEntry) {
    const c = prompt("Why is this entry sent back? (The learner will see this.)");
    if (c === null) return;
    review([e.id], "rejected", c.trim() || null);
  }

  return (
    <Card>
      <CardHeader title="Logbook entries to approve" description="Check each entry (and its evidence) before approving. Only approved hours count."
        action={list.length > 1 ? <Button size="sm" variant="gold" loading={busy} onClick={() => confirm(`Approve all ${list.length} entries?`) && review(list.map((e) => e.id), "approved")}><Check className="h-4 w-4" /> Approve all</Button> : undefined} />
      {error && <div className="p-4"><Alert>{error}</Alert></div>}
      {pending.isLoading ? <Spinner /> : pending.error ? <div className="p-4"><Alert>{practicalError(pending.error)}</Alert></div> : !list.length ? (
        <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="Nothing waiting" description="New logbook entries from learners will show here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Learner</th><th className="px-4 py-2">Date</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2">What was done</th><th className="px-4 py-2" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((e) => {
                const s = studentMap.get(e.student_id);
                const p = placementMap.get(e.placement_id);
                return (
                  <tr key={e.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link to={`/practical/${e.placement_id}`} className="font-semibold text-brand-800 hover:underline">{s ? fullName(s) : "Learner"}</Link>
                      <div className="text-xs text-slate-500">{p ? wpMap.get(p.workplace_id)?.name : ""}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(e.entry_date)}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatHours(e.hours)}</td>
                    <td className="px-4 py-3">
                      <div className="whitespace-pre-line">{e.activities}</div>
                      {e.evidence_path && <button onClick={() => openPracticalFile(e.evidence_path!, `Logbook evidence: ${e.evidence_name || "file"} (${formatDate(e.entry_date)})`)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5" /> {e.evidence_name || "Evidence"}</button>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <Button size="sm" variant="gold" className="h-8 px-2" onClick={() => review([e.id], "approved")} title="Approve"><Check className="h-4 w-4" /> Approve</Button>
                      <Button size="sm" variant="outline" className="ml-1 h-8 px-2" onClick={() => sendBack(e)} title="Send back"><X className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
const TABS = [
  { key: "placements", label: "Placements" },
  { key: "approve", label: "To approve" },
  { key: "workplaces", label: "Workplaces" },
] as const;

export default function Practical() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "placements") as (typeof TABS)[number]["key"];
  const pending = useLogbook(null);
  const count = pending.data?.length ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Practical Training" description="Workplaces, learner placements, supervisors and logbooks with practical / workplace hours." />
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setParams({ tab: t.key })}
            className={cn("rounded-lg px-4 py-1.5 text-sm font-medium", tab === t.key ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50")}>
            {t.label}{t.key === "approve" && count > 0 && <span className={cn("ml-2 rounded-full px-2 text-xs", tab === t.key ? "bg-gold-400 text-brand-900" : "bg-gold-100 text-gold-700")}>{count}</span>}
          </button>
        ))}
      </div>
      {tab === "placements" && <PlacementsTab isAdmin={isAdmin} />}
      {tab === "approve" && <ApprovalsTab />}
      {tab === "workplaces" && <WorkplacesTab isAdmin={isAdmin} />}
      <p className="text-xs text-slate-500"><ExternalLink className="mr-1 inline h-3 w-3" />Learners add their own logbook entries in their portal; facilitators and administrators approve them here.</p>
    </div>
  );
}
