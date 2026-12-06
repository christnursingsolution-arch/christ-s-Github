import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Alert, Badge, Card, CardHeader, Select, Spinner, type BadgeTone } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import type { AppRole, Profile } from "@/lib/types";
import { formatDate, friendlyError, ROLE_LABELS } from "@/lib/utils";

const ROLE_TONES: Record<AppRole, BadgeTone> = { super_admin: "gold", admin: "green", facilitator: "blue", staff: "blue", student: "slate" };

export default function UsersRoles() {
  const { hasRole, session, refresh } = useAuth();
  const canManage = hasRole("super_admin");
  const queryClient = useQueryClient();
  const [error, setError] = useState("");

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
      return setError("You can't remove your own Super Administrator role. Ask another Super Administrator to do it.");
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

  return (
    <Card>
      <CardHeader
        title="Users & roles"
        description={canManage ? "People create their own account on the sign-in page. Give them a role here to grant access." : "Only a Super Administrator can change roles."}
      />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      {users.isLoading ? <Spinner /> : users.error ? <div className="p-5"><Alert>{friendlyError(users.error)}</Alert></div> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-brand-50 text-xs uppercase tracking-wide text-brand-800">
              <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Roles</th><th className="hidden px-4 py-3 md:table-cell">Joined</th>{canManage && <th className="px-4 py-3">Add role</th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.data?.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3 font-medium text-slate-800">{u.full_name || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{u.email}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {u.roles.length === 0 && <Badge tone="red">No access</Badge>}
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
