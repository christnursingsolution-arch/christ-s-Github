import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { Alert, Button, Field, Input, Spinner } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

/**
 * Opened from the "Choose my password" / "Set a new password" email button.
 * New links carry ?token_hash=…&type=recovery|invite: the code is only used
 * when the person saves, so a link that an email scanner opened still works.
 * Older links (from Supabase's own email) sign the person in first.
 */
export default function SetPassword() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const params = new URLSearchParams(window.location.search);
  const tokenHash = params.get("token_hash");
  const type = params.get("type") === "invite" ? "invite" : "recovery";
  const linkEmail = params.get("email");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(false);

  useEffect(() => { const t = setTimeout(() => setWaited(true), 2500); return () => clearTimeout(t); }, []);
  const hashError = new URLSearchParams(window.location.hash.slice(1)).get("error_description");

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Your password must be at least 8 characters.");
    if (password !== again) return setError("The two passwords are not the same.");
    setBusy(true);
    try {
      if (tokenHash) {
        const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        if (error) { setExpired(true); return; }
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return setError(friendlyError(error));
      window.history.replaceState(null, "", "/set-password");
      navigate("/", { replace: true });
    } finally {
      setBusy(false);
    }
  }

  const canSet = Boolean(tokenHash) || Boolean(session);
  const who = linkEmail || session?.user.email;

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-50 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex justify-center"><LogoMark className="h-20 w-20 shadow ring-4" /></div>
        <h1 className="mt-5 flex items-center justify-center gap-2 text-xl font-bold text-brand-900"><KeyRound className="h-5 w-5 text-gold-600" /> Choose your password</h1>
        {!tokenHash && (loading || (!session && !waited && !hashError)) ? <Spinner label="Opening your link…" /> : expired || !canSet ? (
          <div className="mt-4 space-y-3 text-sm text-slate-600">
            <Alert>{hashError ? `${hashError}.` : "This link has expired or was already used."}</Alert>
            <p>Go to the login page and click <strong>Forgot password?</strong> to get a new link, or ask the office to send your login details again. Use the newest email only.</p>
            <Link to="/login"><Button variant="outline" className="w-full">Go to the login page</Button></Link>
          </div>
        ) : (
          <form onSubmit={save} className="mt-5 space-y-4">
            {who && <p className="text-center text-sm text-slate-500">For <strong>{who}</strong></p>}
            <Field label="New password" required hint="At least 8 characters."><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></Field>
            <Field label="New password again" required><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></Field>
            {error && <Alert>{error}</Alert>}
            <Button type="submit" variant="primary" className="w-full" loading={busy}>Save password and sign in</Button>
          </form>
        )}
      </div>
    </div>
  );
}
