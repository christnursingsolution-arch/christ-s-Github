import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { Logo, LogoMark } from "@/components/layout/Logo";
import { useAuth } from "@/hooks/useAuth";
import { requestPasswordReset, supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";
import { useWebsiteSettings } from "@/pages/website/websiteShared";
import { NEXT_KEY } from "@/pages/CardCheck";
import { currentPortal, PORTALS, portalLoginUrl, type Portal } from "@/lib/portalHost";

type Mode = "signin" | "signup" | "reset";

export default function Login() {
  const { session, loading } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const portal = currentPortal();
  const [joiningAs, setJoiningAs] = useState<"" | "staff" | "learner">(portal === "students" ? "learner" : portal ? "staff" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const websitePublished = useWebsiteSettings().data?.published;
  // After scanning a student card, staff come back to that card once signed in.
  const next = sessionStorage.getItem(NEXT_KEY);
  if (!loading && session) return <Navigate to={next && /^\/(card\/|gate)/.test(next) ? next : "/"} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName.trim(), phone: phone.trim(), requested_as: joiningAs }, emailRedirectTo: window.location.origin },
        });
        if (error) {
          if (/CNS_NOT_ENROLLED|database error saving new user/i.test(error.message)) {
            throw new Error(joiningAs === "learner"
              ? "Only enrolled learners can create a learner account. Use the email address the academy has on your learner file, or ask the office to send you your login link."
              : "The account could not be created. Please contact the office.");
          }
          throw error;
        }
        if (!data.session) setMessage("Account created. Check your email to confirm it. Management will then approve your registration and you will get an email with your login details.");
      } else {
        await requestPasswordReset(email.trim());
        setMessage("If that email is registered, we have sent a link to choose a new password. Check your inbox (and spam folder).");
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 p-12 text-white lg:flex">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/20" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-gold-400/10" />
        <Logo />
        <div className="relative">
          <LogoMark className="mb-8 h-40 w-40 shadow-2xl ring-4" />
          <h1 className="text-4xl font-bold leading-tight">
            {portal ? PORTALS[portal].title : <>Institutional <br /> Management System</>}
          </h1>
          <div className="mt-4 h-1 w-20 rounded bg-gold-400" />
          <p className="mt-6 max-w-md text-brand-100">
            {portal === "students"
              ? "Your classes, attendance, payments, notices and messages – all in one place."
              : "One place for learner records, admissions, attendance, assessments, finances and QCTO compliance evidence."}
          </p>
          <ul className="mt-8 space-y-3 text-sm text-brand-100">
            {["Digital file for every learner", "Role-based access for staff and learners", "Records owned by the institution"].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-gold-400" /> {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-200">© {new Date().getFullYear()} Christ Nursing Solution Academy</p>
      </div>

      <div className="flex items-center justify-center bg-brand-50 p-6">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center text-center lg:hidden">
            <LogoMark className="h-28 w-28 shadow-lg ring-4" />
            <div className="mt-3 font-bold text-brand-900">CHRIST NURSING SOLUTION ACADEMY</div>
            <div className="text-xs font-semibold tracking-widest text-gold-600">{portal ? PORTALS[portal].title.toUpperCase() : "CNS-IMS"}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
            <h2 className="text-xl font-bold text-brand-900">
              {mode === "signin" ? "Sign in" : mode === "signup" ? "Create an account" : "Reset your password"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {mode === "signin" && (portal ? `${PORTALS[portal].title} – for ${PORTALS[portal].who}.` : "Welcome back. Sign in to continue.")}
              {mode === "signup" && "For staff and enrolled learners of the academy only. Learners must use the email address on their learner file. Management approves every new account before it can be used."}
              {mode === "reset" && "Enter your email and we'll send you a reset link."}
            </p>
            <form onSubmit={submit} className="mt-6 space-y-4">
              {mode === "signup" && (
                <>
                  <Field label="Full name" required>
                    <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required autoComplete="name" />
                  </Field>
                  {!portal && <Field label="I am joining as" required>
                    <Select value={joiningAs} onChange={(e) => setJoiningAs(e.target.value as typeof joiningAs)} required>
                      <option value="">Choose…</option>
                      <option value="staff">A staff member</option>
                      <option value="learner">A learner</option>
                    </Select>
                  </Field>}
                  <Field label="Cellphone number">
                    <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
                  </Field>
                </>
              )}
              <Field label="Email address" required>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </Field>
              {mode !== "reset" && (
                <Field label="Password" required hint={mode === "signup" ? "At least 8 characters." : undefined}>
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={mode === "signup" ? 8 : undefined}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  />
                </Field>
              )}
              {error && <Alert>{error}</Alert>}
              {message && <Alert tone="green">{message}</Alert>}
              <Button type="submit" variant="primary" className="w-full" loading={busy}>
                {mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
              </Button>
            </form>
            <div className="mt-6 flex flex-wrap justify-between gap-2 text-sm">
              {mode !== "signin" ? (
                <button className="font-medium text-brand-700 hover:underline" onClick={() => setMode("signin")}>Back to sign in</button>
              ) : (
                <>
                  <button className="font-medium text-brand-700 hover:underline" onClick={() => setMode("signup")}>Create an account</button>
                  <button className="text-slate-500 hover:underline" onClick={() => setMode("reset")}>Forgot password?</button>
                </>
              )}
            </div>
          </div>
          {portal && (
            <div className="mt-4 text-center text-xs text-slate-500">
              Other portals:{" "}
              {(Object.keys(PORTALS) as Portal[]).filter((p) => p !== portal).map((p, i) => (
                <span key={p}>{i > 0 && " · "}<a href={portalLoginUrl(p)} className="font-medium text-brand-700 hover:underline">{PORTALS[p].title}</a></span>
              ))}
            </div>
          )}
          {websitePublished && !portal && (
            <Link to="/home" className="mt-2 block text-center text-sm text-slate-500 hover:underline">← Back to our website</Link>
          )}
        </div>
      </div>
    </div>
  );
}
