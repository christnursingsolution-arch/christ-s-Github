import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";

export interface StaffSignature { user_id: string; signature: string; full_name: string | null; job_title: string | null; updated_at: string }

/** The signed-in staff member's saved signature (update 125). null = none saved, undefined = loading. */
export function useMySignature() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["my-signature", session?.user.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_signatures" as never).select("*").eq("user_id", session!.user.id).maybeSingle();
      if (error) {
        if (/staff_signatures/.test(error.message)) return null; // update 125 not run yet
        throw error;
      }
      return (data ?? null) as StaffSignature | null;
    },
  });
}
