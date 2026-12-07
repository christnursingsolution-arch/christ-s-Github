import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { KeyRound, X } from "lucide-react";
import { Alert, Button, Field, Input, Textarea } from "@/components/ui";
import { friendlyError } from "@/lib/utils";

/** Statuses the approval functions in the database can return. */
export type ApprovalStatus = "done" | "recorded" | "pending" | "wrong_key" | "locked" | "no_key_set" | "key_required";

/** Plain-language message for a status that means "not done yet". */
export function approvalProblem(status: string | undefined): string | null {
  switch (status) {
    case "wrong_key": return "That security code is not correct.";
    case "locked": return "Too many wrong tries. The security code is locked for 15 minutes.";
    case "no_key_set": return "No management security code has been set yet. The Super Administrator sets it on the Approvals page.";
    case "key_required": return "Please type the management security code.";
    default: return null;
  }
}

export interface ApprovalInput { reason: string; code: string }

interface Props {
  open: boolean;
  title: string;
  description?: ReactNode;
  /** Ask for a reason (required). */
  reasonLabel?: string;
  reasonRequired?: boolean;
  /** "required": management must type it; "optional": admin may type it to act at once. */
  code: "required" | "optional";
  confirmLabel: string;
  danger?: boolean;
  /** Return an error message to keep the dialog open, or null when finished. */
  onSubmit: (input: ApprovalInput) => Promise<string | null>;
  onClose: () => void;
  children?: ReactNode;
}

export function ApprovalDialog({ open, title, description, reasonLabel, reasonRequired, code, confirmLabel, danger, onSubmit, onClose, children }: Props) {
  const [reason, setReason] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setReason(""); setSecret(""); setError(""); } }, [open]);
  if (!open) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (reasonLabel && reasonRequired && !reason.trim()) return setError("Please give a reason.");
    if (code === "required" && !secret) return setError("Please type the management security code.");
    setBusy(true);
    try {
      const problem = await onSubmit({ reason: reason.trim(), code: secret });
      if (problem) { setError(problem); setSecret(""); } else onClose();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="w-full max-w-md rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-brand-900">{title}</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" title="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 px-5 py-4">
          {description && <div className="text-sm text-slate-600">{description}</div>}
          {children}
          {reasonLabel && (
            <Field label={reasonLabel} required={reasonRequired}>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
            </Field>
          )}
          <Field
            label="Management security code"
            required={code === "required"}
            hint={code === "optional" ? "Only if management is not available and gave you the code. Leave empty to send it to management for approval." : undefined}
          >
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} className="pl-9" />
            </div>
          </Field>
          {error && <Alert>{error}</Alert>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? "danger" : "gold"} loading={busy}>
            {code === "optional" && !secret ? "Send for approval" : confirmLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
