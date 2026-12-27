import { useAuth } from "@/hooks/useAuth";
import { useGroupModules, useGroups } from "@/hooks/useReferenceData";

/** Groups the current user may take registers for: all groups for administrators, allocated groups for facilitators. */
export function useTeachingGroups() {
  const { isAdmin, actingUserId } = useAuth();
  const groups = useGroups();
  const allocations = useGroupModules();
  const me = actingUserId;
  const data = isAdmin
    ? groups.data
    : groups.data?.filter((g) => !(g as { not_started?: boolean }).not_started).filter((g) => g.facilitator_id === me || allocations.data?.some((a) => a.group_id === g.id && a.facilitator_id === me));
  return { data, isLoading: groups.isLoading || allocations.isLoading, allocations: allocations.data };
}
