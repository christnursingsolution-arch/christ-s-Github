import { useQuery } from "@tanstack/react-query";
import { UserRound } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { Student } from "@/lib/types";
import { formatDate, fullName, MODE_LABELS } from "@/lib/utils";
import { DocumentChecklist, useStudentFile } from "./students/StudentProfile";
import { HoursProgress } from "@/components/HoursProgress";
import { AssessmentsPanel } from "@/components/AssessmentsPanel";
import { ClassTimetableCard } from "@/components/ClassTimetableCard";
import { PracticalPanel } from "@/components/PracticalPanel";
import { TuitionPanel } from "@/components/TuitionPanel";
import { InvoicesPanel } from "@/components/InvoicesPanel";

/** Learner portal: a student's own read-only file. */
export default function MyProfile() {
  const { session } = useAuth();
  const mine = useQuery({
    queryKey: ["my-student-record", session?.user.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").eq("user_id", session!.user.id).maybeSingle();
      if (error) throw error;
      return data as Student | null;
    },
  });
  const { documents, photo } = useStudentFile(mine.data?.id);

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
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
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
            Timetables, results and announcements will appear here as those modules are added.
          </p>
        </Card>
          <TuitionPanel student={s} editable={false} />
          <PracticalPanel studentId={s.id} staff={false} />
        </div>
        <div className="space-y-6">
          <HoursProgress studentId={s.id} qualificationId={s.qualification_id} />
          <ClassTimetableCard groupId={s.group_id} />
          <AssessmentsPanel studentId={s.id} staff={false} />
          <InvoicesPanel studentId={s.id} editable={false} />
          {documents.data && <DocumentChecklist studentId={s.id} documents={documents.data} editable={false} ownerName={`${s.first_names} ${s.surname} (own file)`} />}
        </div>
      </div>
    </div>
  );
}
