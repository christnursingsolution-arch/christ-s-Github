import { ArrowRight, Clock, Database, DoorOpen, LogOut } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { useAuth } from "@/hooks/useAuth";
import { currentPortal, PORTALS, portalForRoles, portalLoginUrl } from "@/lib/portalHost";

function Screen({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-50 p-6">
      <Card className="w-full max-w-lg p-8 text-center">
        <LogoMark className="mx-auto h-24 w-24 shadow ring-4" />
        <div className="mx-auto mt-6 flex h-12 w-12 items-center justify-center rounded-full bg-gold-100 text-gold-700">{icon}</div>
        <h1 className="mt-4 text-xl font-bold text-brand-900">{title}</h1>
        <div className="mt-3 space-y-3 text-sm text-slate-600">{children}</div>
      </Card>
    </div>
  );
}

export function SetupRequired() {
  return (
    <Screen icon={<Database className="h-6 w-6" />} title="Connect CNS-IMS to Supabase">
      <p>The system needs your Supabase project details before it can start.</p>
      <ol className="space-y-1 text-left">
        <li>1. Copy <code className="rounded bg-slate-100 px-1">.env.example</code> to <code className="rounded bg-slate-100 px-1">.env</code></li>
        <li>2. Fill in <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_URL</code> and <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_ANON_KEY</code></li>
        <li>3. Run the database migration (see README)</li>
        <li>4. Restart the app</li>
      </ol>
    </Screen>
  );
}

export function AwaitingAccess() {
  const { signOut, session, profile } = useAuth();
  const rejected = profile?.access_status === "rejected";
  return (
    <Screen icon={<Clock className="h-6 w-6" />} title={rejected ? "Your registration was not approved" : "Waiting for Management to approve your registration"}>
      <p>You are signed in as <strong>{session?.user.email}</strong>.</p>
      {rejected ? (
        <>
          {profile?.access_note && <p>Reason: {profile.access_note}</p>}
          <p>If you think this is a mistake, please contact the Christ Nursing Solution Academy office.</p>
        </>
      ) : (
        <p>Management checks every new registration. Once your registration is approved you will receive an email with your login details, and you can sign in and start using the system.</p>
      )}
      <Button variant="outline" onClick={signOut} className="mt-2">
        <LogOut className="h-4 w-4" /> Sign out
      </Button>
    </Screen>
  );
}

/** Signed in on a portal that is not theirs, e.g. a learner on admin.<domain>. */
export function WrongPortal() {
  const { signOut, session, roles } = useAuth();
  const here = PORTALS[currentPortal() ?? "admin"];
  const theirs = portalForRoles(roles);
  const go = async () => {
    await signOut();
    window.location.href = portalLoginUrl(theirs);
  };
  return (
    <Screen icon={<DoorOpen className="h-6 w-6" />} title={`This is the ${here.title}`}>
      <p>You are signed in as <strong>{session?.user.email}</strong>. The {here.title} is only for {here.who}.</p>
      <p>Please sign in on the <strong>{PORTALS[theirs].title}</strong> instead:<br /><span className="font-mono text-xs text-brand-700">{portalLoginUrl(theirs).replace(/^https?:\/\//, "")}</span></p>
      <div className="flex flex-wrap justify-center gap-2 pt-2">
        <Button variant="primary" onClick={go}>Go to the {PORTALS[theirs].title} <ArrowRight className="h-4 w-4" /></Button>
        <Button variant="outline" onClick={signOut}><LogOut className="h-4 w-4" /> Sign out</Button>
      </div>
    </Screen>
  );
}
