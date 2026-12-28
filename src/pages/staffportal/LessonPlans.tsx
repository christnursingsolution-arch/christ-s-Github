import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NotebookPen, Plus } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { useGroups } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { StaffMember, StaffSubmission, StaffSubmissionStatus } from "@/lib/types";
import { useStaff } from "@/pages/staff/staffShared";
import { portalError, SubmissionForm, SubmissionList, WORK_STATUS } from "./portalShared";
import { LessonPlanForm, LessonPlanViewer, type LessonPlanData } from "./LessonPlanForm";
import { Upload } from "lucide-react";

function useLessonPlans(staffId: string | null | undefined, status: StaffSubmissionStatus | "", groupId: string) {
  return useQuery({
    queryKey: ["staff_submissions", "lesson_plan", staffId ?? "all", status, groupId],
    enabled: staffId !== null,
    queryFn: async () => {
      let q = supabase.from("staff_submissions").select("*").eq("category", "lesson_plan").order("created_at", { ascending: false });
      if (staffId) q = q.eq("staff_id", staffId);
      if (status) q = q.eq("status", status);
      if (groupId) q = q.eq("group_id", groupId);
      const { data, error } = await q;
      if (error) throw error;
      return data as StaffSubmission[];
    },
  });
}

/** Lesson plans: facilitators upload theirs; Management sees and reviews everyone's. */
export default function LessonPlans() {
  const { hasRole } = useAuth();
  return (
    <div className="space-y-6">
      <PageHeader title="Lesson plans" description={hasRole("super_admin")
        ? "Lesson plans uploaded by the facilitators. Open each one, then mark it reviewed or ask for changes."
        : "Upload your lesson plans. Management sees them straight away and may ask for changes."} />
      {hasRole("super_admin") ? <ManagementView /> : <FacilitatorView />}
    </div>
  );
}

function FacilitatorView() {
  const { actingUserId } = useAuth();
  const me = useQuery({
    queryKey: ["my-staff-file", actingUserId],
    enabled: Boolean(actingUserId),
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").eq("user_id", actingUserId!).maybeSingle();
      if (error) throw error;
      if (data) return data as StaffMember;
      // No staff file linked yet: link / make it automatically (update 166).
      const made = await supabase.rpc("ensure_my_staff_file" as never);
      if (made.error) return null;
      return { id: made.data as unknown as string } as StaffMember;
    },
  });
  const plans = useLessonPlans(me.data?.id ?? null, "", "");
  const [editing, setEditing] = useState<StaffSubmission | "new" | "upload" | null>(null);
  const [viewing, setViewing] = useState<LessonPlanData | null>(null);
  const editingItem = editing && typeof editing === "object" ? (editing as StaffSubmission & { plan?: unknown }) : null;
  if (me.isLoading) return <Spinner />;
  if (!me.data) return <Alert tone="gold">Lesson plans could not open your staff file. Management: run database update 166 in Supabase, then press Ctrl + F5.</Alert>;
  return (
    <Card>
      <CardHeader title="My lesson plans" description="Fill in the lesson plan on the system (the academy's layout), or upload a file."
        action={!editing ? <div className="flex gap-2">
          <Button size="sm" variant="gold" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New lesson plan</Button>
          <Button size="sm" variant="outline" onClick={() => setEditing("upload")}><Upload className="h-4 w-4" /> Upload a file</Button></div> : undefined} />
      {editing === "new" && <LessonPlanForm key="new" staffId={me.data.id} item={null} onDone={() => setEditing(null)} />}
      {editingItem && editingItem.plan != null && <LessonPlanForm key={editingItem.id} staffId={me.data.id} item={editingItem} onDone={() => setEditing(null)} />}
      {(editing === "upload" || (editingItem && editingItem.plan == null)) &&
        <SubmissionForm key={editingItem?.id ?? "upload"} staffId={me.data.id} item={editingItem} onDone={() => setEditing(null)} lessonPlan />}
      {viewing && <LessonPlanViewer plan={viewing} onClose={() => setViewing(null)} />}
      {plans.isLoading ? <Spinner /> : plans.error ? <div className="p-4"><Alert>{portalError(plans.error)}</Alert></div>
        : !(plans.data ?? []).length && !editing ? <EmptyState icon={<NotebookPen className="h-6 w-6" />} title="No lesson plans yet" description="Press “Upload lesson plan” to send your first one to Management." />
        : <SubmissionList items={plans.data ?? []} reviewer={false} onEdit={(s) => setEditing(s)} onOpenPlan={(s) => setViewing((s as { plan?: LessonPlanData }).plan!)} />}
    </Card>
  );
}

function ManagementView() {
  const [status, setStatus] = useState<StaffSubmissionStatus | "">("");
  const [staffId, setStaffId] = useState("");
  const [groupId, setGroupId] = useState("");
  const staff = useStaff();
  const groups = useGroups();
  const plans = useLessonPlans(staffId || undefined, status, groupId);
  const names = useMemo(() => new Map((staff.data ?? []).map((s) => [s.id, `${s.first_names} ${s.surname}`])), [staff.data]);
  const waiting = (plans.data ?? []).filter((p) => p.status === "submitted").length;
  const [viewing, setViewing] = useState<LessonPlanData | null>(null);
  return (
    <Card>
      <CardHeader title={`Lesson plans${waiting ? ` · ${waiting} to review` : ""}`} description="Newest first. You also get a notification in the bell when a facilitator uploads one." />
      <div className="flex flex-wrap gap-2 border-b border-slate-100 px-5 py-3">
        <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="">All</option>
          {(Object.keys(WORK_STATUS) as StaffSubmissionStatus[]).map((k) => <option key={k} value={k}>{WORK_STATUS[k].label}</option>)}
        </Select>
        <Select className="w-56" value={staffId} onChange={(e) => setStaffId(e.target.value)}>
          <option value="">All facilitators</option>
          {staff.data?.map((s) => <option key={s.id} value={s.id}>{s.first_names} {s.surname}</option>)}
        </Select>
        <Select className="w-56" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All classes</option>
          {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </div>
      {plans.isLoading ? <Spinner /> : plans.error ? <div className="p-4"><Alert>{portalError(plans.error)}</Alert></div>
        : !(plans.data ?? []).length ? <EmptyState icon={<NotebookPen className="h-6 w-6" />} title="No lesson plans" description="Lesson plans uploaded by facilitators show here." />
        : <SubmissionList items={plans.data ?? []} reviewer staffNames={names} onOpenPlan={(s) => setViewing((s as { plan?: LessonPlanData }).plan!)} />}
      {viewing && <LessonPlanViewer plan={viewing} onClose={() => setViewing(null)} />}
    </Card>
  );
}
