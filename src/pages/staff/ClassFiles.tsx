import { useState } from "react";
import { Card, CardHeader, Field, PageHeader, Select, Button } from "@/components/ui";
import { ClassFileOverview, ClassFilePanel } from "@/components/ClassFile";
import { useTeachingGroups } from "@/hooks/useTeachingGroups";

/** Lecturers / Management: learners' class files per class – up to date or behind. */
export default function ClassFiles() {
  const groups = useTeachingGroups();
  const [groupId, setGroupId] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const g = groupId || groups.data?.[0]?.id || "";
  return (
    <div className="space-y-6">
      <PageHeader title="Learner class files" description="Which learners have filed the classes you marked “Learners must file this” on the register, and who is behind." />
      <Card>
        <CardHeader title="Class" action={<Field label=""><Select className="w-64" value={g} onChange={(e) => { setGroupId(e.target.value); setOpen(null); }}>
          {!groups.data?.length && <option value="">No classes allocated</option>}
          {groups.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select></Field>} />
        {g && <ClassFileOverview groupId={g} onOpen={setOpen} />}
      </Card>
      {open && (
        <div className="space-y-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>← Back to the class</Button>
          <ClassFilePanel studentId={open} mode="staff" />
        </div>
      )}
    </div>
  );
}
