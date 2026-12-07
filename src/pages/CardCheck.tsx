import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LogIn, ScanLine } from "lucide-react";
import { Alert, Button, Spinner } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { CardResult, type CardCheck as Check } from "@/components/CardResult";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

/** Where the login page sends people back to after signing in (see Login). */
export const NEXT_KEY = "cns-next";

/**
 * What a phone shows after scanning a student card's QR code (/card/<token>).
 * Anyone: whether the card is valid. Signed-in staff: also the photo and fees; administrators: a link to the learner file.
 */
export default function CardCheck() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { session, loading, hasRole } = useAuth();
  const staff = hasRole("super_admin", "admin", "staff");

  useEffect(() => { sessionStorage.removeItem(NEXT_KEY); }, []);

  const check = useQuery({
    queryKey: ["card-check", token, session?.user.id],
    enabled: !loading,
    queryFn: async () => {
      const valid = /^[0-9a-f-]{36}$/i.test(token ?? "");
      if (!valid) return { found: false, allowed: false, reason: "This is not a valid student card code.", institution: null } as Check;
      const { data, error } = await supabase.rpc("card_details", { _token: token, _student_number: null });
      if (error) throw error;
      return data as Check;
    },
  });

  function signIn() {
    sessionStorage.setItem(NEXT_KEY, `/card/${token}`);
    navigate("/login");
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6">
      <div className="mx-auto max-w-lg space-y-4">
        <div className="flex items-center gap-3">
          <LogoMark className="h-12 w-12" />
          <div>
            <div className="font-bold text-brand-900">{check.data?.institution || "Christ Nursing Solution Academy"}</div>
            <div className="text-sm text-slate-500">Student card check</div>
          </div>
        </div>
        {check.isLoading || loading ? <Spinner label="Checking the card…" /> : check.error ? (
          <Alert>{friendlyError(check.error)}</Alert>
        ) : check.data && <CardResult d={check.data} />}
        {!session && !loading && (
          <div className="rounded-xl bg-white p-4 text-sm text-slate-600 shadow-sm">
            <p>Staff: sign in to see the learner's photo and fees.</p>
            <Button variant="outline" className="mt-3" onClick={signIn}><LogIn className="h-4 w-4" /> Staff sign in</Button>
          </div>
        )}
        {staff && (
          <Link to="/gate" className="flex items-center justify-center gap-2 rounded-xl bg-brand-800 px-4 py-3 font-medium text-white hover:bg-brand-700">
            <ScanLine className="h-5 w-5" /> Open the gate scanner
          </Link>
        )}
      </div>
    </div>
  );
}
