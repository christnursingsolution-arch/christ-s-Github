import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, MessagesSquare } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Select, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { AppRole, Profile, StaffMember } from "@/lib/types";
import { friendlyError, ROLE_LABELS } from "@/lib/utils";
import { portalError, SubmissionList, useSubmissions } from "./portalShared";

/** On the staff file: link a login, give staff-portal access, and see their messages and work. */
export function PortalAccessCard({ staff: s }: { staff: StaffMember }) {
  const queryClient = useQueryClient();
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
      return (profiles as Profile[]).filter((p) => !taken.has(p.id));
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
  const link = () => run(async () => {
    const res = await supabase.from("staff_members").update({ user_id: pick } as never).eq("id", s.id);
    if (res.error) return res;
    // Give the portal at once if the login has no role yet.
    const { data } = await supabase.from("user_roles").select("role").eq("user_id", pick);
    if (!data?.length) return supabase.from("user_roles").insert({ user_id: pick, role: "staff" } as never);
    return { error: null };
  });
  const give = () => run(() => supabase.from("user_roles").insert({ user_id: s.user_id!, role: "staff" } as never));
  const take = () => confirm(`Remove ${s.first_names}'s staff-portal access? They can no longer log in to the portal.`) && run(() => supabase.from("user_roles").delete().eq("user_id", s.user_id!).eq("role", "staff"));

  return (
    <Card>
      <CardHeader title="Staff portal" description="Their own login to read messages, upload work and see their register, payslips and documents."
        action={<Link to={`/staff-inbox?tab=messages&staff=${s.id}`}><Button size="sm" variant="outline"><MessagesSquare className="h-4 w-4" /> Messages</Button></Link>} />
      <div className="space-y-3 border-b border-slate-100 p-5 text-sm">
        {!s.user_id ? (
          <>
            <p className="text-slate-600">
              <strong>No login linked yet.</strong> Ask {s.first_names} to create an account on the sign-in page (with “Create account”), using
              {s.email ? <> the email <strong>{s.email}</strong></> : " their own email address"}. Then choose their login here:
            </p>
            {logins.isLoading ? <Spinner /> : (
              <div className="flex flex-wrap gap-2">
                <Select className="w-72" value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">{logins.data?.length ? "Choose their login…" : "No new logins yet"}</option>
                  {logins.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}{p.email && p.full_name ? ` (${p.email})` : ""}</option>)}
                </Select>
                <Button variant="gold" disabled={!pick} loading={busy} onClick={link}><KeyRound className="h-4 w-4" /> Link and give access</Button>
              </div>
            )}
          </>
        ) : roles.isLoading ? <Spinner /> : (
          <div className="flex flex-wrap items-center gap-2">
            <span>Login linked · access:</span>
            {r.length ? r.map((x) => <Badge key={x} tone={x === "staff" ? "blue" : "green"}>{ROLE_LABELS[x] ?? x}</Badge>) : <Badge tone="red">No access</Badge>}
            {!hasPortal && <Button size="sm" variant="gold" loading={busy} onClick={give}><KeyRound className="h-4 w-4" /> Give portal access</Button>}
            {r.includes("staff") && <Button size="sm" variant="outline" loading={busy} onClick={take}>Remove portal access</Button>}
          </div>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
      <div className="px-5 pt-4 text-sm font-semibold text-brand-900">Work they uploaded</div>
      {work.isLoading ? <Spinner /> : work.error ? <div className="p-4"><Alert>{portalError(work.error)}</Alert></div> : <SubmissionList items={(work.data ?? []).slice(0, 10)} reviewer />}
    </Card>
  );
}
