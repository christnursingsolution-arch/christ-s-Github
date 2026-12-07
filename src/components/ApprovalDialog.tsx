import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { KeyRound, X } from "lucide-react";
import { Alert, Button, Field, Input, Textarea } from "@/components/ui";
import { friendlyError } from "@/lib/utils";
import { supabase } from "@/lib/supabase";
import type { ActionKind } from "@/lib/types";

/** Statuses the approval functions in the database can return. */
export type ApprovalStatus = "done" | "recorded" | "pending" | "wrong_key" | "locked" | "no_key_set" | "key_required";

/** Plain-language message for a status that means "not done yet". */
export function approvalProblem(status: string | undefined): string | null {
  switch (status) {
    case "wrong_key": return "That security code is not correct.";
    case "locked": return "Too many wrong tries. The security code is locked for 15 minutes.";
    case "no_key_set": return "No management security code has been set yet. Management sets it on the Approvals page.";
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
  const [onSite, setOnSite] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setReason(""); setSecret(""); setError(""); setOnSite(false); } }, [open]);
  if (!open) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (reasonLabel && reasonRequired && !reason.trim()) return setError("Please give a reason.");
    if (code === "required" && !secret) return setError("Please type the management security code.");
    if (code === "optional" && onSite && !secret) return setError(ON_SITE_NEEDS_CODE);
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
          <ManagerCodeChoice management={code === "required"} onSite={onSite} onSiteChange={setOnSite} code={secret} onCodeChange={setSecret} />
          {error && <Alert>{error}</Alert>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? "danger" : "gold"} loading={busy}>
            {code === "optional" && !onSite ? "Send to Management" : confirmLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * Is a manager on site? If yes, the manager types their security code and it is done at once.
 * If not, the administrator sends it to Management, who approve it on their Approvals page,
 * and the administrator can carry on working. Management always type their code.
 */
export function ManagerCodeChoice({ management, onSite, onSiteChange, code, onCodeChange, sendLabel = "Send it to Management to approve on their Approvals page. You can carry on working." }: {
  management: boolean;
  onSite: boolean;
  onSiteChange: (v: boolean) => void;
  code: string;
  onCodeChange: (v: string) => void;
  sendLabel?: string;
}) {
  const codeInput = (
    <Field label="Management security code" required hint={management ? "Your security code is needed every time." : "The manager types their code here."}>
      <div className="relative">
        <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input type="password" autoComplete="off" value={code} onChange={(e) => onCodeChange(e.target.value)} className="pl-9" />
      </div>
    </Field>
  );
  if (management) return codeInput;
  const option = (value: boolean, title: string, text: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-lg border-2 p-3 text-sm ${onSite === value ? "border-brand-600 bg-brand-50" : "border-slate-200 hover:border-brand-300"}`}>
      <input type="radio" className="mt-1" checked={onSite === value} onChange={() => { onSiteChange(value); if (!value) onCodeChange(""); }} />
      <span><span className="block font-semibold text-slate-800">{title}</span><span className="text-slate-600">{text}</span></span>
    </label>
  );
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-slate-700">Is a manager on site?</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {option(false, "No – manager is not here", sendLabel)}
        {option(true, "Yes – manager is here", "The manager types their security code now and it is done straight away.")}
      </div>
      {onSite && codeInput}
    </div>
  );
}

/** Message when "manager is here" was chosen but no code was typed. */
export const ON_SITE_NEEDS_CODE = "Ask the manager to type their security code, or choose “No – manager is not here” to send it for approval.";

export interface ActionOutcome { status: ApprovalStatus; result?: Record<string, string> | null; problem: string | null }

/**
 * Ask for an action that needs Management (approve / enrol an application, cancel a paid
 * uniform order, cancel an invoice). With the security code it is done at once ("done");
 * without it the request waits for Management ("pending").
 */
export async function requestAction(kind: ActionKind, targetId: string, payload: Record<string, unknown>, code: string): Promise<ActionOutcome> {
  const { data, error } = await supabase.rpc("request_action", { _kind: kind, _target_id: targetId, _payload: payload, _key: code || null });
  if (error) {
    const problem = /request_action/.test(error.message) ? "Run database update 045 in Supabase first (see the README)." : friendlyError(error);
    return { status: "pending", problem };
  }
  const out = data as { status: ApprovalStatus; result?: Record<string, string> | null };
  return { status: out.status, result: out.result ?? null, problem: approvalProblem(out.status) };
}

/** Message shown to an administrator after sending something to Management. */
export const SENT_TO_MANAGEMENT = "Sent to Management for approval. You will get a notification (the bell at the top) when they decide – you can carry on working.";
