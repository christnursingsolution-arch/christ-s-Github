import { useState, type FormEvent } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { ArrowLeft, BarChart3, FileSpreadsheet, Lock, LogOut, Receipt, Users, Wallet } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { currentPortal, portalLoginUrl } from "@/lib/portalHost";
import { Alert, Button, Card, Input } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { cn, friendlyError } from "@/lib/utils";

const LINKS = [
  { to: "/finance-portal", end: true, label: "Overview", icon: BarChart3 },
  { to: "/finance-portal/fees", end: false, label: "Student fees & outstanding", icon: Wallet },
  { to: "/finance-portal/payroll", end: false, label: "Payroll", icon: Users },
  { to: "/finance-portal/expenses", end: false, label: "Expenses & bills", icon: Receipt },
  { to: "/finance-portal/reports", end: false, label: "Reports (Excel)", icon: FileSpreadsheet },
];

/** On finance.<domain> the way back is the Management Portal; elsewhere it is this site's home page. */
const mainSystem = () => (currentPortal() === "finance" ? portalLoginUrl("management").replace(/\/login$/, "/") : "/");

/**
 * The Finance Portal: its own menu and its own lock. Management types the Management security code
 * once per browser tab before any money figures show.
 */
export function FinanceLayout() {
  const { session, signOut } = useAuth();
  const key = `cns-finance-unlocked-${session?.user.id ?? ""}`;
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(key) === "yes");

  if (!unlocked) return <Unlock onDone={() => { sessionStorage.setItem(key, "yes"); setUnlocked(true); }} />;

  return (
    <div className="min-h-screen bg-slate-50 lg:flex">
      <aside className="bg-gradient-to-b from-brand-900 via-brand-800 to-brand-900 text-brand-100 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
          <LogoMark />
          <div className="leading-tight">
            <div className="text-sm font-bold text-white">Finance Portal</div>
            <div className="text-[11px] font-semibold tracking-wider text-gold-400">CNS ACADEMY · MANAGEMENT</div>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible lg:p-3">
          {LINKS.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              className={({ isActive }) => cn("flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium",
                isActive ? "bg-white/15 text-white" : "text-brand-100 hover:bg-white/10")}>
              <l.icon className="h-4 w-4" />{l.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex gap-1 overflow-x-auto border-t border-white/10 p-2 lg:flex-col lg:overflow-visible lg:p-3">
          <a href={mainSystem()} className="flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm text-brand-100 hover:bg-white/10">
            <ArrowLeft className="h-4 w-4" /> Main system
          </a>
          <button onClick={() => { sessionStorage.removeItem(key); setUnlocked(false); }} className="flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm text-brand-100 hover:bg-white/10">
            <Lock className="h-4 w-4" /> Lock
          </button>
          <button onClick={() => { sessionStorage.removeItem(key); signOut(); }} className="flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm text-brand-100 hover:bg-white/10">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8"><Outlet /></main>
    </div>
  );
}

function Unlock({ onDone }: { onDone: () => void }) {
  const { signOut } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const { data, error } = await supabase.rpc("verify_management_code", { _key: code });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (data === "ok") return onDone();
    setError(data === "locked" ? "Too many wrong tries. Wait 15 minutes and try again."
      : data === "not_set" ? "No Management security code is set yet. Set it under Approvals in the main system first."
      : "That code is not right. Try again.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-900 to-brand-700 p-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-4 flex items-center gap-3">
          <LogoMark />
          <div>
            <h1 className="text-lg font-bold text-brand-900">Finance Portal</h1>
            <p className="text-xs text-slate-500">Management only</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-sm font-medium text-slate-700" htmlFor="fp-code">Type the Management security code</label>
          <Input id="fp-code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" className="w-full" loading={busy} disabled={!code.trim()}><Lock className="h-4 w-4" /> Open the Finance Portal</Button>
        </form>
        <div className="mt-4 flex justify-between text-xs">
          <a href={mainSystem()} className="text-brand-700 hover:underline">← Main system</a>
          <button onClick={() => signOut()} className="text-slate-500 hover:underline">Sign out</button>
        </div>
      </Card>
    </div>
  );
}
