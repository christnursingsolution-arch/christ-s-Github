import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";

/** Small counters next to menu items: unread staff messages and work to review. */
export function useNavBadges() {
  const { isAdmin, hasRole, session } = useAuth();
  const portal = hasRole("admin", "facilitator", "staff");
  return useQuery({
    queryKey: ["nav-badges", session?.user.id, isAdmin, portal],
    enabled: Boolean(session) && (isAdmin || portal),
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const out: Record<string, number> = {};
      const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
        const { count, error } = await q;
        return error ? 0 : count ?? 0;
      };
      if (isAdmin) {
        out["staff-inbox"] =
          (await count(supabase.from("staff_messages").select("id", { count: "exact", head: true }).eq("from_management", false).is("read_at", null))) +
          (await count(supabase.from("staff_submissions").select("id", { count: "exact", head: true }).eq("status", "submitted")));
        out["website"] = await count(supabase.from("website_enquiries").select("id", { count: "exact", head: true }).eq("status", "new"));
        out["approvals"] =
          (await count(supabase.from("payment_requests").select("id", { count: "exact", head: true }).eq("status", "pending"))) +
          (await count(supabase.from("student_requests").select("id", { count: "exact", head: true }).eq("status", "pending"))) +
          (await count(supabase.from("action_requests").select("id", { count: "exact", head: true }).eq("status", "pending")));
        if (hasRole("super_admin")) out["inventory"] = await count(supabase.from("inventory_charges").select("id", { count: "exact", head: true }).eq("status", "pending"));
        out["leads"] = await count(supabase.from("leads").select("id", { count: "exact", head: true })
          .in("status", ["new", "contacted", "interested"]).lte("next_follow_up", new Date().toLocaleDateString("en-CA")));
        out["licences"] = await count(supabase.from("council_licences").select("id", { count: "exact", head: true }).eq("status", "pending"));
        out["settings"] = await count(supabase.from("profiles").select("id", { count: "exact", head: true }).eq("access_status", "pending"));
      }
      if (isAdmin) {
        out["messages"] = await count(supabase.from("chat_messages").select("id", { count: "exact", head: true }).eq("recipient_id", session!.user.id).is("read_at", null));
      }
      if (portal) {
        const { data: me } = await supabase.from("staff_members").select("id").eq("user_id", session!.user.id).maybeSingle();
        if (me) {
          const id = (me as { id: string }).id;
          out["my-portal"] =
            (await count(supabase.from("staff_messages").select("id", { count: "exact", head: true }).eq("staff_id", id).eq("from_management", true).is("read_at", null))) +
            (await count(supabase.from("staff_submissions").select("id", { count: "exact", head: true }).eq("staff_id", id).eq("status", "needs_changes")));
        }
      }
      return out;
    },
  });
}
