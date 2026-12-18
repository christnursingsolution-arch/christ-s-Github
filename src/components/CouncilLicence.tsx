import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Clock, Paperclip, Upload, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Textarea } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { formatDate, formatDateTime, friendlyError } from "@/lib/utils";

export const LICENCE_BUCKET = "council-licences";

export interface CouncilLicence {
  id: string;
  student_id: string;
  council: string;
  registration_number: string | null;
  expiry_date: string | null;
  file_path: string;
  file_name: string | null;
  status: "pending" | "approved" | "declined";
  decline_reason: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export const LICENCE_STATUS: Record<CouncilLicence["status"], { label: string; tone: "gold" | "green" | "red" }> = {
  pending: { label: "Waiting for approval", tone: "gold" },
  approved: { label: "Approved", tone: "green" },
  declined: { label: "Declined", tone: "red" },
};

export const isExpired = (l: Pick<CouncilLicence, "expiry_date">) => Boolean(l.expiry_date && l.expiry_date < new Date().toISOString().slice(0, 10));

export async function openLicenceFile(path: string) {
  const { data, error } = await supabase.storage.from(LICENCE_BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw error ?? new Error("Could not open the file");
  window.open(data.signedUrl, "_blank", "noopener");
}

/** Is this learner on a Social Auxiliary Worker course? Only they have a council licence. */
export function useIsSawLearner(studentId: string) {
  return useQuery({
    queryKey: ["is-saw", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_saw_learner", { _student_id: studentId });
      if (error) return false; // update 110 not run yet: show nothing
      return Boolean(data);
    },
  });
}

/** Approve straight away, or decline with a reason. */
export function LicenceReview({ licence, onDone }: { licence: CouncilLicence; onDone: () => void }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function review(approve: boolean) {
    if (!approve && !reason.trim()) return setError("Say why it is declined. The learner will see this.");
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("review_council_licence", { _id: licence.id, _approve: approve, _reason: approve ? null : reason.trim() });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setDeclining(false); setReason("");
    onDone();
  }
  return (
    <div className="space-y-2">
      {declining ? (
        <>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. The photo is blurry / the licence has expired / wrong document" autoFocus />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="danger" loading={busy} onClick={() => review(false)}><XCircle className="h-4 w-4" /> Decline</Button>
            <Button size="sm" variant="ghost" onClick={() => { setDeclining(false); setError(null); }}>Cancel</Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy} onClick={() => review(true)}><BadgeCheck className="h-4 w-4" /> Approve</Button>
          <Button size="sm" variant="outline" onClick={() => setDeclining(true)}><XCircle className="h-4 w-4 text-red-600" /> Decline</Button>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/**
 * The council (SACSSP) licence on a learner's file. Only shown for Social Auxiliary Worker learners.
 * The learner uploads it; administrators and Management approve or decline it.
 */
export function CouncilLicenceCard({ studentId, staff }: { studentId: string; staff: boolean }) {
  const qc = useQueryClient();
  const saw = useIsSawLearner(studentId);
  const licences = useQuery({
    queryKey: ["council-licences", studentId],
    enabled: saw.data === true,
    queryFn: async () => {
      const { data, error } = await supabase.from("council_licences").select("*").eq("student_id", studentId).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CouncilLicence[];
    },
  });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (saw.data !== true) return null;

  const refresh = () => { qc.invalidateQueries({ queryKey: ["council-licences"] }); qc.invalidateQueries({ queryKey: ["nav-badges"] }); };
  const list = licences.data ?? [];
  const latest = list[0];
  const canUpload = !latest || latest.status !== "pending";
  const open = (p: string) => openLicenceFile(p).catch((e) => setError(friendlyError(e)));

  return (
    <Card className="p-5">
      <CardHeader title="Council licence (SACSSP)"
        description={staff ? "The learner's registration with the South African Council for Social Service Professions." : "Upload your registration / licence from the council (SACSSP). The academy will check it."} />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {licences.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : !latest ? (
        <p className="mb-3 text-sm text-slate-600">{staff ? "Not uploaded yet." : "You have not uploaded your licence yet."}</p>
      ) : (
        <div className="mb-3 space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={LICENCE_STATUS[latest.status].tone}>
              {latest.status === "pending" ? <Clock className="mr-1 inline h-3 w-3" /> : latest.status === "approved" ? <BadgeCheck className="mr-1 inline h-3 w-3" /> : <XCircle className="mr-1 inline h-3 w-3" />}
              {LICENCE_STATUS[latest.status].label}
            </Badge>
            {isExpired(latest) && <Badge tone="red">Expired</Badge>}
            <button onClick={() => open(latest.file_path)} className="inline-flex items-center gap-1 text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5" />View licence</button>
          </div>
          <div className="text-slate-600">
            {latest.registration_number ? <>Reg. no. <span className="font-medium text-slate-900">{latest.registration_number}</span> · </> : null}
            {latest.expiry_date ? <>valid until {formatDate(latest.expiry_date)} · </> : null}
            uploaded {formatDateTime(latest.created_at)}
          </div>
          {latest.status === "declined" && latest.decline_reason && <Alert>Declined: {latest.decline_reason}{staff ? "" : " Please upload it again."}</Alert>}
          {latest.reviewed_at && <div className="text-xs text-slate-500">{latest.status === "approved" ? "Approved" : "Declined"} by {latest.reviewed_by_name ?? "staff"} on {formatDateTime(latest.reviewed_at)}</div>}
          {staff && latest.status === "pending" && <LicenceReview licence={latest} onDone={refresh} />}
        </div>
      )}

      {canUpload && (uploading
        ? <UploadForm studentId={studentId} onClose={() => setUploading(false)} onSaved={() => { setUploading(false); refresh(); }} />
        : <Button size="sm" variant={latest ? "outline" : "primary"} onClick={() => setUploading(true)}>
            <Upload className="h-4 w-4" /> {latest ? (latest.status === "declined" ? "Upload again" : "Upload a new / renewed licence") : "Upload licence"}
          </Button>)}

      {list.length > 1 && (
        <details className="mt-3 text-xs text-slate-500">
          <summary className="cursor-pointer">Earlier uploads ({list.length - 1})</summary>
          <ul className="mt-2 space-y-1">
            {list.slice(1).map((l) => (
              <li key={l.id}>{formatDate(l.created_at)} · {LICENCE_STATUS[l.status].label}{l.decline_reason ? ` (${l.decline_reason})` : ""} · <button onClick={() => open(l.file_path)} className="text-brand-700 hover:underline">view</button></li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function UploadForm({ studentId, onClose, onSaved }: { studentId: string; onClose: () => void; onSaved: () => void }) {
  const [reg, setReg] = useState("");
  const [expiry, setExpiry] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose the photo or PDF of your licence.");
    if (file.size > 10 * 1024 * 1024) return setError("The file is bigger than 10 MB. Take a smaller photo.");
    setBusy(true); setError(null);
    const path = `${studentId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
    const up = await supabase.storage.from(LICENCE_BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (up.error) { setBusy(false); return setError(friendlyError(up.error)); }
    const { error } = await supabase.from("council_licences").insert({
      student_id: studentId, registration_number: reg.trim() || null, expiry_date: expiry || null, file_path: path, file_name: file.name,
    } as never);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    onSaved();
  }
  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3">
      <Field label="Registration number (on the licence)"><Input value={reg} onChange={(e) => setReg(e.target.value)} /></Field>
      <Field label="Valid until (if it shows a date)"><Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
      <Field label="Photo or PDF of the licence" required><Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}><Upload className="h-4 w-4" /> Send for approval</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
