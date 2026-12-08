import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mail, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Select, Spinner, type BadgeTone } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import type { AppRole, Profile } from "@/lib/types";
import { formatDate, friendlyError, ROLE_LABELS } from "@/lib/utils";
import { PORTALS } from "@/lib/portalHost";

const ROLE_TONES: Record<AppRole, BadgeTone> = { super_admin: "gold", admin: "green", facilitator: "blue", staff: "blue", student: "slate" };

export default function UsersRoles() {
  const { hasRole, session, refresh } = useAuth();
  const canManage = hasRole("super_admin");
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deciding, setDeciding] = useState<{ user: Profile; approve: boolean } | null>(null);
  const [role, setRole] = useState<AppRole>("staff");
  const [linkId, setLinkId] = useState("");
  const [sending, setSending] = useState("");

  // Staff files and learner files that have no login yet, to link on approval.
  const files = useQuery({
    queryKey: ["unlinked-files"],
    enabled: canManage,
    queryFn: async () => {
      const [staff, learners] = await Promise.all([
        supabase.from("staff_members").select("id, first_names, surname, email").is("user_id", null).eq("is_active", true).order("surname"),
        supabase.from("students").select("id, first_names, surname, email, student_number").is("user_id", null).in("status", ["active", "pending"]).order("surname").limit(1000),
      ]);
      return {
        staff: (staff.data ?? []) as { id: string; first_names: string; surname: string; email: string | null }[],
        learners: (learners.data ?? []) as { id: string; first_names: string; surname: string; email: string | null; student_number: string }[],
      };
    },
  });

  function startDecision(user: Profile, approve: boolean) {
    setError("");
    setNotice("");
    // Suggested access (Management can change it): learner → Learner, Facilitator Portal → Facilitator, else Staff.
    const r: AppRole = user.requested_as === "learner" ? "student" : user.requested_portal === "facilitator" ? "facilitator" : "staff";
    setRole(r);
    const email = (user.email ?? "").toLowerCase();
    const list = r === "student" ? files.data?.learners : files.data?.staff;
    setLinkId(list?.find((f) => (f.email ?? "").toLowerCase() === email)?.id ?? "");
    setDeciding({ user, approve });
  }

  async function sendDetails(u: Profile) {
    setError("");
    setNotice("");
    setSending(u.id);
    const r = await sendLoginEmail({ run: "login-details", user_id: u.id });
    setSending("");
    if (r.ok) setNotice(`Login details and a link to set a new password: ${r.message}`); else setError(r.message);
  }

  const users = useQuery({
    queryKey: ["users-with-roles"],
    queryFn: async () => {
      const [{ data: profiles, error }, { data: roles, error: e2 }] = await Promise.all([
        supabase.from("profiles").select("*").order("created_at"),
        supabase.from("user_roles").select("user_id, role"),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      return (profiles as Profile[]).map((p) => ({
        ...p,
        roles: (roles ?? []).filter((r) => r.user_id === p.id).map((r) => r.role as AppRole),
      }));
    },
  });

  async function change(userId: string, role: AppRole, add: boolean) {
    setError("");
    if (!add && role === "super_admin" && userId === session?.user.id) {
      return setError("You can't remove your own Management role. Ask someone else in Management to do it.");
    }
    const { error } = add
      ? await supabase.from("user_roles").insert({ user_id: userId, role })
      : await supabase.from("user_roles").delete().eq("user_id", userId).eq("role", role);
    if (error) setError(friendlyError(error));
    await queryClient.invalidateQueries({ queryKey: ["users-with-roles"] });
    queryClient.invalidateQueries({ queryKey: ["facilitators"] });
    queryClient.invalidateQueries({ queryKey: ["student-logins"] });
    if (userId === session?.user.id) refresh();
  }

  const pending = (users.data ?? []).filter((u) => u.roles.length === 0 && (u.access_status ?? "pending") === "pending");
  const rejected = (users.data ?? []).filter((u) => u.roles.length === 0 && u.access_status === "rejected");
  const others = (users.data ?? []).filter((u) => !pending.includes(u) && !rejected.includes(u));
  const linkList = role === "student" ? files.data?.learners : files.data?.staff;

  return (
    <div className="space-y-6">
    {pending.length > 0 && (
      <Card>
        <CardHeader
          title={`Waiting for approval (${pending.length})`}
          description={canManage ? "New registrations. Approve with your management security code; the person then gets an email with their login details." : "New registrations waiting for Management to approve."}
        />
        <ul className="divide-y divide-slate-100">
          {pending.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">{u.full_name || "—"} {u.requested_as && <Badge tone="blue">{u.requested_as === "staff" ? "Staff member" : "Learner"}</Badge>}{" "}
                  {u.requested_portal && <Badge tone="gold">{PORTALS[u.requested_portal].title}</Badge>}</div>
                <div className="text-xs text-slate-500">{u.email}{u.phone ? ` · ${u.phone}` : ""} · registered {formatDate(u.created_at)}</div>
              </div>
              {canManage && (
                <div className="flex gap-2">
                  <Button size="sm" variant="gold" onClick={() => startDecision(u, true)}><Check className="h-4 w-4" /> Approve</Button>
                  <Button size="sm" variant="outline" onClick={() => startDecision(u, false)}><X className="h-4 w-4" /> Reject</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    )}
    <Card>
      <CardHeader
        title="Users & roles"
        description={canManage ? "Everyone with a login. New registrations from the sign-in page wait for approval above. Use “Send login details” when someone forgot their password." : "Only Management can change roles."}
      />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      {notice && <div className="px-5 pt-4"><Alert tone="green">{notice}</Alert></div>}
      {users.isLoading ? <Spinner /> : users.error ? <div className="p-5"><Alert>{friendlyError(users.error)}</Alert></div> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Roles</th><th className="hidden px-4 py-3 md:table-cell">Joined</th>{canManage && <th className="px-4 py-3">Add role</th>}<th className="px-4 py-3">Login</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...others, ...rejected].map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3 font-medium text-slate-800">{u.full_name || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{u.email}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {u.roles.length === 0 && <Badge tone="red">{u.access_status === "rejected" ? "Rejected" : "No access"}</Badge>}
                      {u.roles.map((r) => (
                        <span key={r} className="inline-flex items-center gap-1">
                          <Badge tone={ROLE_TONES[r]}>
                            {ROLE_LABELS[r]}
                            {canManage && (
                              <button onClick={() => change(u.id, r, false)} className="ml-1 rounded-full hover:text-red-600" title={`Remove ${ROLE_LABELS[r]}`}>
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </Badge>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-slate-500 md:table-cell">{formatDate(u.created_at)}</td>
                  {canManage && (
                    <td className="px-4 py-3">
                      <Select className="h-8 w-44 text-xs" value="" onChange={(e) => e.target.value && change(u.id, e.target.value as AppRole, true)}>
                        <option value="">Add a role…</option>
                        {(Object.keys(ROLE_LABELS) as AppRole[]).filter((r) => !u.roles.includes(r)).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </Select>
                    </td>
                  )}
                  <td className="px-4 py-3">
                    {u.roles.length > 0 && u.email && (
                      <Button size="sm" variant="ghost" loading={sending === u.id} onClick={() => sendDetails(u)} title="Email their login details and a link to set a new password">
                        <Mail className="h-4 w-4" /> Send login details
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>

    <ApprovalDialog
      open={Boolean(deciding)}
      title={deciding?.approve ? "Approve registration" : "Reject registration"}
      description={deciding && <><strong>{deciding.user.full_name || deciding.user.email}</strong> ({deciding.user.email}){deciding.approve ? " will get an email with their login details." : " will not get access."}</>}
      reasonLabel={deciding?.approve ? undefined : "Reason for rejecting"}
      reasonRequired
      code="required"
      confirmLabel={deciding?.approve ? "Approve and email" : "Reject"}
      danger={!deciding?.approve}
      onClose={() => setDeciding(null)}
      onSubmit={async ({ reason, code }) => {
        const d = deciding!;
        const { data, error } = await supabase.rpc("decide_user_access", {
          _user_id: d.user.id, _decision: d.approve ? "approve" : "reject", _role: d.approve ? role : null,
          _link_id: d.approve ? linkId || null : null, _note: reason || null, _key: code,
        });
        if (error) return friendlyError(error);
        const problem = approvalProblem((data as { status?: string })?.status);
        if (problem) return problem;
        await queryClient.invalidateQueries({ queryKey: ["users-with-roles"] });
        queryClient.invalidateQueries({ queryKey: ["unlinked-files"] });
        queryClient.invalidateQueries({ queryKey: ["staff"] });
        queryClient.invalidateQueries({ queryKey: ["nav-badges"] });
        if (d.approve) {
          const r = await sendLoginEmail({ run: "access-approved", user_id: d.user.id });
          setNotice(r.ok ? `Approved. ${r.message}` : `Approved, but the email could not be sent: ${r.message}`);
        } else setNotice("Registration rejected.");
        return null;
      }}
    >
      {deciding?.approve && (
        <>
          <Field label="Give access as" required>
            <Select value={role} onChange={(e) => { setRole(e.target.value as AppRole); setLinkId(""); }}>
              {(Object.keys(ROLE_LABELS) as AppRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
          </Field>
          <Field label={role === "student" ? "Link to learner file" : "Link to staff file"} hint={role === "student" ? "So the learner sees their own file." : "Leave empty to create a new staff file for them."}>
            <Select value={linkId} onChange={(e) => setLinkId(e.target.value)}>
              <option value="">{role === "student" ? "Do not link now" : "Create a new staff file"}</option>
              {linkList?.map((f) => <option key={f.id} value={f.id}>{f.surname}, {f.first_names}{"student_number" in f ? ` (${f.student_number})` : ""}{f.email ? ` · ${f.email}` : ""}</option>)}
            </Select>
          </Field>
        </>
      )}
    </ApprovalDialog>
    </div>
  );
}
