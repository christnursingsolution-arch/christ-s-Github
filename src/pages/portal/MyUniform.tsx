import { PageHeader, Spinner } from "@/components/ui";
import { UniformOrderLink } from "@/components/UniformOrderLink";
import { useMyStudent } from "@/lib/portal";
import { NotLinked } from "./MyAttendance";

/** Learner portal: the same uniform order form as the link in the email. */
export default function MyUniform() {
  const me = useMyStudent();
  if (me.isLoading) return <Spinner />;
  if (!me.data) return <NotLinked />;
  const token = (me.data as { uniform_token?: string | null }).uniform_token ?? null;
  return (
    <div>
      <PageHeader title="My Uniform" description="Order and pay for your uniform, and see where each order is." />
      <UniformOrderLink token={token} fromPortal />
    </div>
  );
}
