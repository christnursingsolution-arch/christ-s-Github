import { useState } from "react";
import { CreditCard } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { payWithPayfast } from "@/lib/supabase";
import { cn } from "@/lib/utils";

type Target = { kind: "registration_fee"; token?: string; reference?: string; id_number?: string } | { kind: "tuition"; amount: number } | { kind: "uniform"; item_id: string; size?: string; colour?: string; quantity: number; name_on_uniform?: string };

/** "Pay now" button that takes the payer to PayFast (card, Instant EFT, SnapScan, …). */
export function PayOnlineButton({ target, label, className, disabled }: { target: Target; label: string; className?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    setBusy(true);
    setError("");
    const err = await payWithPayfast(target);
    if (err) { setError(err); setBusy(false); }
  }
  return (
    <div className={cn("space-y-2", className)}>
      <Button type="button" variant="gold" onClick={go} loading={busy} disabled={disabled}><CreditCard className="h-4 w-4" /> {label}</Button>
      <p className="text-xs text-slate-500">Secure payment by card or Instant EFT through PayFast. Your payment shows here automatically within a few minutes.</p>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** Message after coming back from PayFast (?payment=done / cancelled). */
export function PaymentReturnNotice() {
  const p = new URLSearchParams(window.location.search).get("payment");
  if (p === "done") return <Alert tone="green">Thank you! Your payment was received by PayFast. It will show here within a few minutes once it is confirmed – refresh the page to see it.</Alert>;
  if (p === "cancelled") return <Alert tone="gold">The payment was cancelled. Nothing was paid. You can try again at any time.</Alert>;
  return null;
}
