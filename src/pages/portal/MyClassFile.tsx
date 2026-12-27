import { BookOpen } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { ClassFilePanel } from "@/components/ClassFile";
import { lookup, useModules } from "@/hooks/useReferenceData";
import { useMyClassSessions, useMyStudent } from "@/lib/portal";
import { formatDate, shortTime } from "@/lib/utils";
import { NotLinked } from "./MyAttendance";

/** Learner portal: what the lecturer covered in every class, and my class file. */
export default function MyClassFile() {
  const me = useMyStudent();
  const sessions = useMyClassSessions(me.data);
  const modules = useModules();
  const moduleMap = lookup(modules.data);
  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const today = new Date().toISOString().slice(0, 10);
  const held = (sessions.data ?? []).filter((s) => s.session_date <= today && s.status !== "cancelled" && (s.content_covered || s.module_id));
  return (
    <div className="space-y-6">
      <PageHeader title="My Class File" description="What your lecturer covered in class, and your class file on the portal (next to your physical file)." />
      <ClassFilePanel studentId={me.data.id} mode="learner" />
      <Card>
        <CardHeader title="What was covered in class" description="Written by your lecturer on the register." />
        {sessions.isLoading ? <Spinner /> : !held.length ? (
          <EmptyState icon={<BookOpen className="h-6 w-6" />} title="Nothing yet" description="When your lecturer takes a register, what was covered shows here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {held.map((s) => {
              const m = s.module_id ? moduleMap.get(s.module_id) : undefined;
              return (
                <li key={s.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-slate-800">{formatDate(s.session_date)} · {shortTime(s.start_time)}–{shortTime(s.end_time)}</span>
                    {m && <span className="text-slate-500">{m.code ? `${m.code} ` : ""}{m.title}</span>}
                    {(s as { file_required?: boolean }).file_required && <Badge tone="gold">Must be filed</Badge>}
                  </div>
                  {s.content_covered && <div className="mt-0.5 whitespace-pre-line text-sm text-slate-600">{s.content_covered}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
