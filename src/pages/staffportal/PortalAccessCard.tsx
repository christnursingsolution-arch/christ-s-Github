import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Mail, MessagesSquare, UserPlus } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Select, Spinner } from "@/components/ui";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { useAuth } from "@/hooks/useAuth";
import { sendLoginEmail, supabase } from "@/lib/supabase";
import type { AppRole, Profile, StaffMember } from "@/lib/types";
import { friendlyError, ROLE_LABELS } from "@/lib/utils";
import { portalError, SubmissionList, useSubmissions } from "./portalShared";

/** On the staff file: link a login, give staff-portal access, and see their messages and work. */
export function PortalAccessCard({ staff: s }: { staff: StaffMember }) {
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const isManagement = hasRole("super_admin");
  const [dialog, setDialog] = useState<"" | "create" | "link">("");
  const [role, setRole] = useState<AppRole>("staff");
  const [notice, setNotice] = useState("");
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const roles = useQuery({
    queryKey: ["user-roles", s.user_id],
    enabled: Boolean(s.user_id),
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", s.user_id!);
      if (error) throw error;
      return (data as { role: AppRole }[]).map((r) => r.role);
    },
  });
  const logins = useQuery({
    queryKey: ["unlinked-logins"],
    enabled: !s.user_id,
    queryFn: async () => {
      const [{ data: profiles, error }, { data: staff }, { data: students }] = await Promise.all([
        supabase.from("profiles").select("*").order("full_name"),
        supabase.from("staff_members").select("user_id"),
        supabase.from("user_roles").select("user_id").eq("role", "student"),
      ]);
      if (error) throw error;
      const taken = new Set([...(staff ?? []).map((x: { user_id: string | null }) => x.user_id), ...(students ?? []).map((x: { user_id: string }) => x.user_id)]);
      return (profiles as Profile[]).filter((p) => !taken.has(p.id) && p.access_status !== "rejected");
    },
  });
  const work = useSubmissions(s.id);
  const r = roles.data ?? [];
  const hasPortal = r.some((x) => x === "staff" || x === "facilitator" || x === "admin" || x === "super_admin");

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["user-roles"] });
    queryClient.invalidateQueries({ queryKey: ["staff_members"] });
    queryClient.invalidateQueries({ queryKey: ["staff_member"] });
    queryClient.invalidateQueries({ queryKey: ["unlinked-logins"] });
  };
  async function run(fn: () => PromiseLike<{ error: unknown }>) {
    setBusy(true);
    setError("");
    const { error } = await fn();
    setBusy(false);
    if (error) return setError(friendlyError(error));
    refresh();
  }
  async function sendDetails() {
    setBusy(true);
    setError("");
    setNotice("");
    const r = await sendLoginEmail({ run: "login-details", staff_id: s.id });
    setBusy(false);
    if (r.ok) setNotice(`Login details and a link to set a new password: ${r.message}`); else setError(r.message);
  }
  const give = () => run(() => supabase.from("user_roles").insert({ user_id: s.user_id!, role: "staff" } as never));
  const take = () => confirm(`Remove ${s.first_names}'s staff-portal access? They can no longer log in to the portal.`) && run(() => supabase.from("user_roles").delete().eq("user_id", s.user_id!).eq("role", "staff"));

  return (
    <Card>
      <CardHeader title="Staff portal" description="Their own login to read messages, upload work and see their register, payslips and documents."
        action={<Link to={`/staff-inbox?tab=messages&staff=${s.id}`}><Button size="sm" variant="outline"><MessagesSquare className="h-4 w-4" /> Messages</Button></Link>} />
      <div className="space-y-3 border-b border-slate-100 p-5 text-sm">
        {!s.user_id ? (
          isManagement ? (
            <>
              <p className="text-slate-600">
                <strong>No login yet.</strong> Create a login for {s.first_names}: they get an email{s.email ? <> at <strong>{s.email}</strong></> : ""} with their details and a button to choose their own password.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="gold" disabled={!s.email} onClick={() => { setNotice(""); setError(""); setRole("staff"); setDialog("create"); }}>
                  <UserPlus className="h-4 w-4" /> Create login and email it
                </Button>
                {!s.email && <span className="self-center text-xs text-red-600">Add their email address first (Edit).</span>}
              </div>
              {(logins.data?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <span className="text-slate-600">Or they already registered themselves:</span>
                  <Select className="w-72" value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">Choose their registration…</option>
                    {logins.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}{p.email && p.full_name ? ` (${p.email})` : ""}</option>)}
                  </Select>
                  <Button variant="outline" disabled={!pick} onClick={() => { setNotice(""); setError(""); setRole("staff"); setDialog("link"); }}><KeyRound className="h-4 w-4" /> Approve and link</Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-slate-600"><strong>No login yet.</strong> Management creates {s.first_names}'s login here, or approves their registration under Settings → Users &amp; roles.</p>
          )
        ) : roles.isLoading ? <Spinner /> : (
          <div className="flex flex-wrap items-center gap-2">
            <span>Login linked · access:</span>
            {r.length ? r.map((x) => <Badge key={x} tone={x === "staff" ? "blue" : "green"}>{ROLE_LABELS[x] ?? x}</Badge>) : <Badge tone="red">No access</Badge>}
            {!hasPortal && isManagement && <Button size="sm" variant="gold" loading={busy} onClick={give}><KeyRound className="h-4 w-4" /> Give portal access</Button>}
            {r.includes("staff") && isManagement && <Button size="sm" variant="outline" loading={busy} onClick={take}>Remove portal access</Button>}
            {r.length > 0 && <Button size="sm" variant="outline" loading={busy} onClick={sendDetails} title="Also for a forgotten password"><Mail className="h-4 w-4" /> Send login details</Button>}
          </div>
        )}
        {error && <Alert>{error}</Alert>}
        {notice && <Alert tone="green">{notice}</Alert>}
      </div>
      <ApprovalDialog
        open={Boolean(dialog)}
        title={dialog === "create" ? "Create login" : "Approve and link registration"}
        description={dialog === "create"
          ? <>A login is created for <strong>{s.first_names} {s.surname}</strong> ({s.email}) and they get an email to choose their password.</>
          : <>The registration is approved, linked to this staff file, and {s.first_names} gets an email with their login details.</>}
        code="required"
        confirmLabel={dialog === "create" ? "Create and email" : "Approve and email"}
        onClose={() => setDialog("")}
        onSubmit={async ({ code }) => {
          if (dialog === "create") {
            const r = await sendLoginEmail({ run: "login-details", staff_id: s.id, role, key: code });
            if (r.status) return approvalProblem(r.status === "wrong" ? "wrong_key" : r.status) ?? "That security code is not correct.";
            if (!r.ok) return r.message;
            setNotice(r.message);
          } else {
            const { data, error } = await supabase.rpc("decide_user_access", { _user_id: pick, _decision: "approve", _role: role, _link_id: s.id, _note: null, _key: code });
            if (error) return friendlyError(error);
            const problem = approvalProblem((data as { status?: string })?.status);
            if (problem) return problem;
            const r = await sendLoginEmail({ run: "access-approved", user_id: pick });
            setNotice(r.ok ? `Approved and linked. ${r.message}` : `Approved and linked, but the email could not be sent: ${r.message}`);
          }
          refresh();
          queryClient.invalidateQueries({ queryKey: ["users-with-roles"] });
          return null;
        }}
      >
        <Field label="Give access as" required>
          <Select value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
            {(["staff", "facilitator", "admin", "super_admin"] as AppRole[]).map((x) => <option key={x} value={x}>{ROLE_LABELS[x]}</option>)}
          </Select>
        </Field>
      </ApprovalDialog>
      <div className="px-5 pt-4 text-sm font-semibold text-brand-900">Work they uploaded</div>
      {work.isLoading ? <Spinner /> : work.error ? <div className="p-4"><Alert>{portalError(work.error)}</Alert></div> : <SubmissionList items={(work.data ?? []).slice(0, 10)} reviewer />}
    </Card>
  );
}
