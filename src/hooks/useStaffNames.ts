import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/** Names of the people who use the system, to show "answered by …". */
export function useStaffNames() {
  const q = useQuery({
    queryKey: ["staff-names"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name, email");
      if (error) return new Map<string, string>();
      return new Map((data as { id: string; full_name: string | null; email: string | null }[]).map((p) => [p.id, p.full_name || p.email || "Someone"]));
    },
  });
  return (id: string | null | undefined) => (id ? q.data?.get(id) ?? "Someone" : null);
}
