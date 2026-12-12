import { useParams } from "react-router-dom";
import { UniformOrderLink } from "@/components/UniformOrderLink";

/** Public page from the uniform reminder email: order, pay and track. No login needed. */
export default function UniformOrderPage() {
  const { token } = useParams();
  return (
    <div className="min-h-screen bg-brand-50/50 px-4 py-8">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-center justify-center gap-3">
          <img src="/logo.png" alt="" className="h-14 w-14" />
          <div className="text-lg font-bold text-brand-900">Christ Nursing Solution Academy</div>
        </div>
        <h1 className="mb-4 text-2xl font-bold text-brand-900">Order my uniform</h1>
        <UniformOrderLink token={token} />
      </div>
    </div>
  );
}
