import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, Spinner } from "@/components/ui";
import { SignaturePad, type SignatureValue } from "@/components/SignaturePad";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { useMySignature } from "@/lib/staffSignature";
import { formatDateTime, friendlyError } from "@/lib/utils";

/** Managers and staff sign once; the signature is used on the letters and forms they print. */
export function MySignatureCard() {
  const { session, profile } = useAuth();
  const mine = useMySignature();
  const queryClient = useQueryClient();
  const [redo, setRedo] = useState(false);
  const [sig, setSig] = useState<SignatureValue | null>(null);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setName(mine.data?.full_name ?? profile?.full_name ?? "");
    setTitle(mine.data?.job_title ?? "");
  }, [mine.data, profile?.full_name]);

  async function save() {
    setMsg(null);
    const signature = sig?.dataUrl ?? mine.data?.signature;
    if (!signature) return setMsg({ ok: false, text: "Sign in the box first." });
    if (!name.trim()) return setMsg({ ok: false, text: "Type your name as it must show under the signature." });
    setSaving(true);
    const { error } = await supabase.from("staff_signatures" as never).upsert({
      user_id: session!.user.id, signature, full_name: name.trim(), job_title: title.trim() || null, updated_at: new Date().toISOString(),
    } as never);
    setSaving(false);
    if (error) return setMsg({ ok: false, text: /staff_signatures/.test(error.message) ? "Run database update 125 in Supabase first." : friendlyError(error) });
    setRedo(false); setSig(null);
    setMsg({ ok: true, text: "Saved. Your signature is now used on the letters and forms you print." });
    queryClient.invalidateQueries({ queryKey: ["my-signature"] });
  }

  return (
    <Card>
      <CardHeader title="My signature" description="Sign once. Your signature, name and job title are placed on the letters and forms you print, and used as the supervisor / manager signature when a learner signs a form." />
      <div className="space-y-4 p-5">
        {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
        {mine.isLoading ? <Spinner /> : (
          <>
            {mine.data && !redo ? (
              <div className="flex flex-wrap items-end gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3"><img src={mine.data.signature} alt="My saved signature" className="h-24 max-w-[80mm] object-contain" /></div>
                <div className="text-xs text-slate-500">Saved {formatDateTime(mine.data.updated_at)}</div>
                <Button type="button" variant="outline" onClick={() => setRedo(true)}>Sign again</Button>
              </div>
            ) : (
              <SignaturePad onChange={setSig} who={name || "you"} />
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name under the signature" required><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. M.C Nxedlana" /></Field>
              <Field label="Job title"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Academy Manager" /></Field>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="gold" loading={saving} onClick={save}><Save className="h-4 w-4" /> Save my signature</Button>
              {redo && <Button type="button" variant="outline" onClick={() => { setRedo(false); setSig(null); }}>Cancel</Button>}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
