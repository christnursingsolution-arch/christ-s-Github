import { useIsOnlineLearner, useMyStudent } from "@/lib/portal";
import { LearnerScoreCard } from "@/components/LearnerScore";
import { CouncilLicenceCard } from "@/components/CouncilLicence";
import { useQuery } from "@tanstack/react-query";
import { Camera, ShieldCheck, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { STUDENT_FILES_BUCKET, supabase } from "@/lib/supabase";
import type { Student } from "@/lib/types";
import { formatDate, fullName, isBirthdayToday, MODE_LABELS } from "@/lib/utils";
import { DocumentChecklist, useStudentFile } from "./students/StudentProfile";
import { HoursProgress } from "@/components/HoursProgress";
import { AssessmentsPanel } from "@/components/AssessmentsPanel";
import { PracticalPanel } from "@/components/PracticalPanel";
import { PortalSummary, NoticesBoard } from "@/pages/portal/PortalSummary";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CardFront, cardDataFor, loadPhotos } from "@/components/StudentCard";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";

/** Learner portal home: a summary, notices and the student's own read-only file. */
export default function MyProfile() {
  const mine = useMyStudent();
  const { documents, photo } = useStudentFile(mine.data?.id);
  const online = useIsOnlineLearner();
  const [params] = useSearchParams();
  // Online learners start on their Online Campus (once per visit; "My Profile" there comes back here).
  if (online && !params.get("stay") && !sessionStorage.getItem("cns-online-campus")) {
    sessionStorage.setItem("cns-online-campus", "1");
    return <Navigate to="/my-learning" replace />;
  }

  if (mine.isLoading) return <Spinner />;
  if (!mine.data) {
    return (
      <Card>
        <EmptyState icon={<UserRound className="h-6 w-6" />} title="Your learner file isn't linked yet"
          description="Please ask the Christ Nursing Solution administration office to link your account to your student file." />
      </Card>
    );
  }
  const s = mine.data;
  return (
    <div>
      <PageHeader title={`Welcome, ${s.first_names}`} description="Your Christ Nursing Solution learner portal" />
      {isBirthdayToday(s.date_of_birth, s.id_number) && (
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-gold-300 to-gold-400 px-6 py-4 text-brand-950 shadow-sm">
          <div className="text-xl font-bold">🎂 Happy birthday, {s.first_names}!</div>
          <div className="text-sm">Everyone at Christ Nursing Solution Academy wishes you a wonderful day.</div>
        </div>
      )}
      <PhotoConsent student={s} />
      <PortalSummary student={s} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
        <NoticesBoard />
        <Card>
          <CardHeader title="My details" />
          <div className="flex flex-wrap gap-6 p-5">
            <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl bg-brand-100">
              {photo.data ? <img src={photo.data} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-12 w-12 text-brand-400" />}
            </div>
            <dl className="grid flex-1 gap-4 text-sm sm:grid-cols-2">
              <div><dt className="text-xs uppercase text-slate-400">Name</dt><dd className="font-medium">{fullName(s)}</dd></div>
              <div><dt className="text-xs uppercase text-slate-400">Student number</dt><dd className="font-mono font-semibold text-brand-700">{s.student_number}</dd></div>
              <div><dt className="text-xs uppercase text-slate-400">Learning mode</dt><dd>{MODE_LABELS[s.learning_mode]}</dd></div>
              <div><dt className="text-xs uppercase text-slate-400">Registered</dt><dd>{formatDate(s.registration_date)}</dd></div>
              <div><dt className="text-xs uppercase text-slate-400">Status</dt><dd><StudentStatusBadge status={s.status} /></dd></div>
            </dl>
          </div>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
            Something wrong or changed (phone, address, email)? <Link to="/messages" className="font-medium text-brand-700 hover:underline">Send the office a message</Link> and they will update your file.
          </p>
        </Card>
          {s.letter_token && s.status !== "pending" && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <div className="font-semibold text-brand-900">Confirmation of enrolment</div>
                <div className="text-sm text-slate-500">Your official letter confirming your enrolment. Print it or save it as a PDF.</div>
              </div>
              <a href={`/letter/${s.letter_token}`} target="_blank" rel="noopener"><Button variant="gold">View my letter</Button></a>
            </Card>
          )}
          <PracticalPanel studentId={s.id} staff={false} />
        </div>
        <div className="space-y-6">
          <CouncilLicenceCard studentId={s.id} staff={false} />
          {s.status === "active" && <LearnerScoreCard studentId={s.id} staff={false} />}
          {s.card_token && <MyCard student={s} />}
          <HoursProgress studentId={s.id} qualificationId={s.qualification_id} />
          <AssessmentsPanel studentId={s.id} staff={false} />
          {documents.data && <DocumentChecklist studentId={s.id} documents={documents.data} editable={false} ownerName={`${s.first_names} ${s.surname} (own file)`} />}
        </div>
      </div>
    </div>
  );
}

/** The learner's own student card, so they can show it on their phone too. */
function MyCard({ student }: { student: Student }) {
  const quals = useQualifications();
  const groups = useGroups();
  const settings = useInstitutionSettings();
  const photo = useQuery({
    queryKey: ["student-card-photo", student.photo_path],
    enabled: Boolean(student.photo_path),
    queryFn: async () => (await loadPhotos([student.photo_path!]))[student.photo_path!] ?? null,
  });
  return (
    <Card>
      <CardHeader title="My student card" description="Show it at the gate. Your printed card is collected from the office." />
      <div className="flex justify-center overflow-x-auto p-5">
        <CardFront data={cardDataFor(student, quals.data, groups.data, photo.data ?? null, settings.data)} />
      </div>
    </Card>
  );
}

/** The POPIA notice shown to the learner before they upload their photograph. */
const POPIA_POINTS = [
  "Why: your photograph is used for your learner file, your student card, to identify you at the gate, in class and in assessments, and for records the QCTO and other education authorities require.",
  "Who sees it: only staff of Christ Nursing Solution Academy who need it. It is stored securely and is not shared with anyone else, unless the law requires it.",
  "How long: for as long as the law requires us to keep learner records.",
  "Your rights (POPIA): you may withdraw this consent at any time on this page, and you may ask to see or correct your information. Questions or complaints: contact our office, or the Information Regulator (inforegulator.org.za).",
];

/**
 * Learner gives POPIA consent and uploads their own photograph (migration 067).
 * Shows as a prompt until it is done; afterwards a short line with "withdraw".
 */
function PhotoConsent({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [agree, setAgree] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  if (student.photo_consent_at === undefined) return null; // update 067 not run yet
  if (student.status === "pending") return null; // only once fully accepted
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["my-student-record"] });
  const friendly = (m: string) => /give_photo_consent|set_my_photo|withdraw_photo_consent|schema cache/i.test(m) ? "This is not switched on yet – please tell the office (update 067)." : m;

  async function upload(file: File) {
    setError(""); setDone("");
    if (!file.type.startsWith("image/")) return setError("Please choose a photo (JPG or PNG).");
    if (file.size > 5 * 1024 * 1024) return setError("The photo must be smaller than 5 MB.");
    setBusy(true);
    try {
      if (!student.photo_consent_at || marketing !== Boolean(student.photo_marketing_consent)) {
        const { error } = await supabase.rpc("give_photo_consent", { _marketing: marketing });
        if (error) throw error;
      }
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const path = `${student.id}/my-photo-${Date.now()}.${ext}`;
      const up = await supabase.storage.from(STUDENT_FILES_BUCKET).upload(path, file, { contentType: file.type });
      if (up.error) throw up.error;
      const { error } = await supabase.rpc("set_my_photo", { _path: path });
      if (error) throw error;
      setDone("Thank you! Your photograph was uploaded. The office has been told.");
      refresh();
    } catch (e) {
      setError(friendly((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (!confirm("Withdraw your consent? Your photograph will be removed from the system and will not be used any more. Your student card will then have no photo.")) return;
    setBusy(true); setError(""); setDone("");
    const { data, error } = await supabase.rpc("withdraw_photo_consent");
    if (error) { setBusy(false); return setError(friendly(error.message)); }
    if (typeof data === "string" && data.includes("/my-photo-")) await supabase.storage.from(STUDENT_FILES_BUCKET).remove([data]);
    setBusy(false);
    setDone("Your consent was withdrawn and your photograph removed.");
    refresh();
  }

  const fileInput = <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />;

  if (student.photo_consent_at && student.photo_path) {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-900">
        <ShieldCheck className="h-5 w-5 text-brand-700" />
        <span className="flex-1">You gave POPIA consent for your photograph on {formatDate(student.photo_consent_at)}{student.photo_marketing_consent ? " (also for our website / social media)" : ""}.</span>
        <button className="font-medium text-brand-700 hover:underline" disabled={busy} onClick={() => input.current?.click()}>Change photo</button>
        <button className="font-medium text-red-700 hover:underline" disabled={busy} onClick={withdraw}>Withdraw consent</button>
        {fileInput}
        {(error || done) && <div className="w-full"><Alert tone={error ? "red" : "green"}>{error || done}</Alert></div>}
      </div>
    );
  }

  return (
    <Card className="mb-6 border-gold-300">
      <CardHeader title="Your photograph – POPIA consent" description="Welcome! Please upload a clear passport-style photo of yourself for your learner file and student card. First read how we use it." />
      <div className="space-y-4 p-5 text-sm text-slate-700">
        <ul className="list-disc space-y-1.5 pl-5">{POPIA_POINTS.map((p) => <li key={p}>{p}</li>)}</ul>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-brand-50">
          <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span><strong>I give my consent</strong> under the Protection of Personal Information Act (POPIA) for Christ Nursing Solution Academy to keep and use my photograph as explained above.</span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-brand-50">
          <input type="checkbox" className="mt-1" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
          <span><strong>Optional:</strong> photos of me (for example at graduation or in class) may also be used on the academy's website and social media. You can say no – it does not affect your studies.</span>
        </label>
        <p className="text-xs text-slate-500">Photo tips: face the camera, plain light background, no sunglasses or hat, good light.</p>
        {student.photo_consent_withdrawn_at && <Alert tone="gold">You withdrew your consent on {formatDate(student.photo_consent_withdrawn_at)}. You can give it again here at any time.</Alert>}
        {error && <Alert>{error}</Alert>}
        {done && <Alert tone="green">{done}</Alert>}
        <Button disabled={!agree || busy} onClick={() => input.current?.click()}>
          <Camera className="h-4 w-4" /> {busy ? "Uploading…" : "Agree and upload my photo"}
        </Button>
        {fileInput}
      </div>
    </Card>
  );
}
