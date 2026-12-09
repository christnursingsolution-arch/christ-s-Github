import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, FileSpreadsheet, IdCard, KeyRound, Plus, Search, Users } from "lucide-react";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { Button, Card, EmptyState, Input, PageHeader, Select, Spinner, Alert } from "@/components/ui";
import { StudentStatusBadge } from "@/components/StatusBadges";
import { BulkDeleteBar, SelectAllBox, useSelection } from "@/components/BulkDelete";
import { useAuth } from "@/hooks/useAuth";
import { lookup, useGroups, useQualifications } from "@/hooks/useReferenceData";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import type { Student, StudentStatus } from "@/lib/types";
import { formatDate, fullName, friendlyError, MODE_LABELS, STATUS_LABELS } from "@/lib/utils";

export default function StudentsList() {
  const { isAdmin, hasRole } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StudentStatus | "">("");
  // "Current learners" or the learners who are no longer students (file kept).
  const [view, setView] = useState<"current" | "left">("current");
  const [qualificationId, setQualificationId] = useState("");
  const [messages, setMessages] = useState<"" | "paused" | "on">("");
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [portal, setPortal] = useState<"" | "none" | "has">("");
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [sendResult, setSendResult] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const [askCode, setAskCode] = useState(false);
  const isManagement = hasRole("super_admin");
  const queryClient = useQueryClient();
  const sel = useSelection();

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
      if (view === "left" ? s.status !== "withdrawn" : s.status === "withdrawn") return false;
      if (status && s.status !== status) return false;
      if (qualificationId && s.qualification_id !== qualificationId) return false;
      if (messages === "paused" && !s.messages_paused) return false;
      if (messages === "on" && s.messages_paused) return false;
      if (portal === "none" && s.user_id) return false;
      if (portal === "has" && !s.user_id) return false;
      if (!term) return true;
      return [s.student_number, s.first_names, s.surname, s.id_number, s.email, s.phone]
        .some((v) => v?.toLowerCase().includes(term));
    });
  }, [students.data, search, status, qualificationId, messages, portal, view]);
  const leftCount = (students.data ?? []).filter((s) => s.status === "withdrawn").length;
  // Update 055 run? (the column is there)
  const canPause = isAdmin && (students.data ?? []).some((s) => s.messages_paused !== undefined);
  const pausedShown = filtered.filter((s) => s.messages_paused);

  // Portal login links: only enrolled (Active) learners with an email address.
  // Learners whose messages are paused (existing / 2026 learners) are left out: no emails to them.
  const enrolledShown = filtered.filter((s) => s.status === "active" && s.email && !s.messages_paused);
  const withLogin = enrolledShown.filter((s) => s.user_id);
  const withoutLogin = enrolledShown.filter((s) => !s.user_id);
  const canSendAll = withLogin.length + (isManagement ? withoutLogin.length : 0);

  async function sendLinks(code?: string): Promise<string | null> {
    const list = [...withLogin, ...(code ? withoutLogin : [])];
    setSending({ done: 0, total: list.length });
    setSendResult(null);
    let sent = 0, created = 0;
    const failed: string[] = [];
    for (const [i, s] of list.entries()) {
      const r = await sendLoginEmail({ run: "login-details", student_id: s.id, ...(s.user_id ? {} : { key: code }) });
      if (r.status) { setSending(null); return approvalProblem(r.status) ?? "That security code is not correct."; }
      if (r.ok) { sent++; if (!s.user_id) created++; } else failed.push(`${fullName(s)}: ${r.message}`);
      setSending({ done: i + 1, total: list.length });
    }
    setSending(null);
    queryClient.invalidateQueries({ queryKey: ["students"] });
    setSendResult({
      tone: failed.length ? (sent ? "gold" : "red") : "green",
      text: `Login links emailed to ${sent} learner${sent === 1 ? "" : "s"}${created ? ` (${created} new login${created === 1 ? "" : "s"} created)` : ""}.`
        + (failed.length ? ` Not sent: ${failed.slice(0, 5).join("; ")}${failed.length > 5 ? ` and ${failed.length - 5} more` : ""}.` : "")
        + (!code && withoutLogin.length ? ` ${withoutLogin.length} learner${withoutLogin.length === 1 ? " has" : "s have"} no login yet – only Management can create those.` : ""),
    });
    return null;
  }

  function startSending() {
    if (!canSendAll) return;
    if (isManagement && withoutLogin.length) { setAskCode(true); return; }
    if (!confirm(`Email the portal login link to ${withLogin.length} enrolled learner${withLogin.length === 1 ? "" : "s"}? Each gets a link to choose a new password and sign in.`)) return;
    void sendLinks();
  }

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

      <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {([["current", "Current learners"], ["left", `No longer a student${leftCount ? ` (${leftCount})` : ""}`]] as const).map(([v, label]) => (
          <button key={v} onClick={() => { setView(v); setStatus(""); }} className={`rounded-lg px-4 py-1.5 text-sm font-medium ${view === v ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-brand-50"}`}>{label}</button>
        ))}
      </div>
      {view === "left" && <div className="mb-4"><Alert tone="gold">Learners who left. Their files, payments, marks and history are kept, but they have no access to the student portal. They may apply again online with the same details; when enrolled again, their old file (with its history) is used and portal access returns.</Alert></div>}

      <Card>
        <div className={`grid gap-3 border-b border-slate-100 p-4 ${canPause ? "md:grid-cols-[1fr_160px_220px_170px_170px]" : "md:grid-cols-[1fr_160px_220px_170px]"}`}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search by name, student number, ID number, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value as StudentStatus | "")}>
            <option value="">All statuses</option>
            {Object.entries(STATUS_LABELS).filter(([v]) => (view === "left") === (v === "withdrawn")).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select value={qualificationId} onChange={(e) => setQualificationId(e.target.value)}>
            <option value="">All qualifications</option>
            {quals.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
          </Select>
          {isAdmin && (
            <Select value={portal} onChange={(e) => setPortal(e.target.value as typeof portal)}>
              <option value="">Portal: all</option>
              <option value="has">Has portal login</option>
              <option value="none">No portal login yet</option>
            </Select>
          )}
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

        {isAdmin && (enrolledShown.length > 0 || portal || status === "active") && (
          <div className="flex flex-wrap items-center gap-3 border-b border-brand-100 bg-brand-50/60 px-4 py-3 text-sm text-brand-900">
            <KeyRound className="h-4 w-4 text-brand-700" />
            <span className="flex-1">
              {enrolledShown.length
                ? <>{enrolledShown.length} enrolled (Active) learner{enrolledShown.length === 1 ? "" : "s"} with an email shown{withoutLogin.length ? <> · {withoutLogin.length} without a login yet{isManagement ? " (a login is created for them)" : " (only Management can create those)"}</> : null}.</>
                : "No enrolled (Active) learners with an email address in this list. Portal login links are only sent to enrolled learners."}
              {sending && <> Sending {sending.done} of {sending.total}…</>}
            </span>
            {canSendAll > 0 && (
              <Button size="sm" onClick={startSending} loading={Boolean(sending)}><KeyRound className="h-4 w-4" /> Email portal login link to {canSendAll === 1 ? "this learner" : `all ${canSendAll}`}</Button>
            )}
          </div>
        )}
        {sendResult && <div className="border-b border-slate-100 p-4"><Alert tone={sendResult.tone}>{sendResult.text}</Alert></div>}
        <ApprovalDialog
          open={askCode}
          title="Email portal login links"
          description={<>Send the login link to <strong>{withLogin.length + withoutLogin.length}</strong> enrolled learner{withLogin.length + withoutLogin.length === 1 ? "" : "s"}. A login is created for the <strong>{withoutLogin.length}</strong> who don't have one yet; each chooses their own password from the email.</>}
          code="required"
          confirmLabel="Send now"
          onClose={() => setAskCode(false)}
          onSubmit={async ({ code }) => sendLinks(code)}
        />
        {isManagement && (
          <BulkDeleteBar kind="student" picked={sel.picked} onClear={sel.clear}
            names={new Map((students.data ?? []).map((s) => [s.id, `${fullName(s)} (${s.student_number})`]))}
            onDone={() => { queryClient.invalidateQueries({ queryKey: ["students"] }); queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] }); }} />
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
                  {isManagement && <th className="w-10 px-4 py-3"><SelectAllBox ids={filtered.map((s) => s.id)} picked={sel.picked} setAll={sel.setAll} /></th>}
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
                  <tr key={s.id} className={sel.picked.has(s.id) ? "bg-red-50/60" : "hover:bg-brand-50/50"}>
                    {isManagement && <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${fullName(s)}`} className="h-4 w-4 accent-brand-700" checked={sel.picked.has(s.id)} onChange={() => sel.toggle(s.id)} /></td>}
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-brand-800">
                      <Link to={`/students/${s.id}`} className="hover:underline">{s.student_number}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link to={`/students/${s.id}`} className="font-medium text-slate-800 hover:text-brand-700">{fullName(s)}</Link>
                      {isAdmin && s.status === "active" && !s.user_id && <span title="No portal login yet" className="ml-1.5 inline-flex items-center rounded-full bg-slate-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-slate-600">no portal</span>}
                      {isAdmin && s.messages_paused && <span title="Automatic messages paused" className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-gold-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-gold-800"><BellOff className="h-3 w-3" /> paused</span>}
                      <div className="text-xs text-slate-500">{s.phone || s.email || "—"}</div>
                    </td>
                    <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{qualMap.get(s.qualification_id ?? "")?.title ?? "—"}</td>
                    <td className="hidden px-4 py-3 text-slate-600 lg:table-cell">{groupMap.get(s.group_id ?? "")?.name ?? "—"}</td>
                    <td className="hidden px-4 py-3 text-slate-600 lg:table-cell">{MODE_LABELS[s.learning_mode]}</td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-slate-600 sm:table-cell">{formatDate(s.registration_date)}</td>
                    <td className="px-4 py-3">
                      <StudentStatusBadge status={s.status} />
                      {s.status === "withdrawn" && (s.deregistered_at || s.deregistration_reason) && (
                        <div className="mt-1 max-w-xs text-xs text-slate-500">{s.deregistered_at ? formatDate(s.deregistered_at) : ""}{s.deregistration_reason ? ` · ${s.deregistration_reason}` : ""}</div>
                      )}
                    </td>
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
