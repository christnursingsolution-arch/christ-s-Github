import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, FileSpreadsheet, IdCard, Plus, Search, Users } from "lucide-react";
import { Button, Card, EmptyState, Input, PageHeader, Select, Spinner, Alert } from "@/components/ui";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import type { Student, StudentStatus } from "@/lib/types";
import { formatDate, fullName, friendlyError, MODE_LABELS, STATUS_LABELS } from "@/lib/utils";

export default function StudentsList() {
  const { isAdmin } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StudentStatus | "">("");
  const [qualificationId, setQualificationId] = useState("");
  const [messages, setMessages] = useState<"" | "paused" | "on">("");
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const queryClient = useQueryClient();

  const students = useQuery({
    queryKey: ["students"],
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data as Student[];
    },
  });
  const quals = useQualifications();
  const groups = useGroups();
  const qualMap = lookup(quals.data);
  const groupMap = lookup(groups.data);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (students.data ?? []).filter((s) => {
      if (status && s.status !== status) return false;
      if (qualificationId && s.qualification_id !== qualificationId) return false;
      if (messages === "paused" && !s.messages_paused) return false;
      if (messages === "on" && s.messages_paused) return false;
      if (!term) return true;
      return [s.student_number, s.first_names, s.surname, s.id_number, s.email, s.phone]
        .some((v) => v?.toLowerCase().includes(term));
    });
  }, [students.data, search, status, qualificationId, messages]);
  // Update 055 run? (the column is there)
  const canPause = isAdmin && (students.data ?? []).some((s) => s.messages_paused !== undefined);
  const pausedShown = filtered.filter((s) => s.messages_paused);

  async function switchOn() {
    if (!confirm(`Switch automatic messages on for ${pausedShown.length} learner${pausedShown.length === 1 ? "" : "s"}? From now on they get payment reminders, birthday wishes and other messages like everyone else.`)) return;
    setSwitching(true); setSwitchError("");
    const ids = pausedShown.map((s) => s.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from("students").update({ messages_paused: false } as never).in("id", ids.slice(i, i + 200));
      if (error) { setSwitchError(friendlyError(error)); break; }
    }
    setSwitching(false);
    queryClient.invalidateQueries({ queryKey: ["students"] });
  }

  return (
    <div>
      <PageHeader
        title="Student Management"
        description={isAdmin ? "Every learner's digital file in one place." : "Learners allocated to you."}
        actions={isAdmin && (<>
          <Link to="/cards"><Button variant="outline"><IdCard className="h-4 w-4" /> Print class cards</Button></Link>
          <Link to="/students/import"><Button variant="outline"><FileSpreadsheet className="h-4 w-4" /> Import from spreadsheet</Button></Link>
          <Link to="/students/new"><Button variant="gold"><Plus className="h-4 w-4" /> Register learner</Button></Link>
        </>)}
      />

      <Card>
        <div className={`grid gap-3 border-b border-slate-100 p-4 ${canPause ? "md:grid-cols-[1fr_180px_240px_190px]" : "md:grid-cols-[1fr_180px_240px]"}`}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search by name, student number, ID number, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value as StudentStatus | "")}>
            <option value="">All statuses</option>
            {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select value={qualificationId} onChange={(e) => setQualificationId(e.target.value)}>
            <option value="">All qualifications</option>
            {quals.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
          </Select>
          {canPause && (
            <Select value={messages} onChange={(e) => setMessages(e.target.value as typeof messages)}>
              <option value="">All messages</option>
              <option value="paused">Messages paused</option>
              <option value="on">Messages on</option>
            </Select>
          )}
        </div>
        {canPause && messages === "paused" && pausedShown.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-gold-200 bg-gold-50 px-4 py-3 text-sm text-brand-900">
            <BellOff className="h-4 w-4 text-gold-700" />
            <span className="flex-1">{pausedShown.length} learner{pausedShown.length === 1 ? "" : "s"} shown with automatic messages paused.</span>
            {switchError && <span className="text-red-700">{switchError}</span>}
            <Button size="sm" onClick={switchOn} loading={switching}><Bell className="h-4 w-4" /> Switch messages on for {pausedShown.length === 1 ? "this learner" : `all ${pausedShown.length}`}</Button>
          </div>
        )}

        {students.isLoading ? (
          <Spinner label="Loading learners…" />
        ) : students.error ? (
          <div className="p-4"><Alert>{friendlyError(students.error)}</Alert></div>
        ) : !filtered.length ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={students.data?.length ? "No learners match your search" : "No learners registered yet"}
            description={students.data?.length ? "Try a different name or clear the filters." : isAdmin ? "Register the first learner to create their digital student file." : "No learners have been allocated to you yet."}
            action={!students.data?.length && isAdmin ? <Link to="/students/new"><Button variant="gold"><Plus className="h-4 w-4" /> Register learner</Button></Link> : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Student no.</th>
                  <th className="px-4 py-3 font-semibold">Learner</th>
                  <th className="hidden px-4 py-3 font-semibold md:table-cell">Qualification</th>
                  <th className="hidden px-4 py-3 font-semibold lg:table-cell">Group</th>
                  <th className="hidden px-4 py-3 font-semibold lg:table-cell">Mode</th>
                  <th className="hidden px-4 py-3 font-semibold sm:table-cell">Registered</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-brand-50/50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-brand-800">
                      <Link to={`/students/${s.id}`} className="hover:underline">{s.student_number}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link to={`/students/${s.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(s)}</Link>
                      {isAdmin && s.messages_paused && <span title="Automatic messages paused" className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-gold-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-gold-800"><BellOff className="h-3 w-3" /> paused</span>}
                      <div className="text-xs text-slate-500">{s.phone || s.email || "—"}</div>
                    </td>
                    <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{qualMap.get(s.qualification_id ?? "")?.title ?? "—"}</td>
                    <td className="hidden px-4 py-3 text-slate-600 lg:table-cell">{groupMap.get(s.group_id ?? "")?.name ?? "—"}</td>
                    <td className="hidden px-4 py-3 text-slate-600 lg:table-cell">{MODE_LABELS[s.learning_mode]}</td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-slate-600 sm:table-cell">{formatDate(s.registration_date)}</td>
                    <td className="px-4 py-3"><StudentStatusBadge status={s.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              Showing {filtered.length} of {students.data?.length ?? 0} learners
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
