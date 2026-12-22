import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Link2, Merge } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { formatDate, friendlyError } from "@/lib/utils";

interface Person {
  grp: string; kind: "learner" | "application"; id: string; name: string; ref: string | null; status: string;
  id_number: string | null; phone: string | null; email: string | null; course: string | null; has_login: boolean; created_at: string;
}

const RUN_127 = "Run database update 127 in Supabase first (see the README), then duplicates can be found and merged.";
const STATUS_RANK: Record<string, number> = { active: 0, completed: 1, pending: 2, enrolled: 3, approved: 4, provisionally_accepted: 5, under_review: 6, submitted: 7 };
const reason = (g: string) => (g.startsWith("id:") ? "Same ID / passport number" : g.startsWith("np:") ? "Same name and cellphone" : "Same name and email");

/** The record to keep by default: a learner before an application, an active learner first, then the oldest. */
function bestOf(list: Person[]) {
  return [...list].sort((a, b) =>
    (a.kind === "learner" ? 0 : 1) - (b.kind === "learner" ? 0 : 1)
    || (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)
    || Number(b.has_login) - Number(a.has_login)
    || a.created_at.localeCompare(b.created_at))[0];
}

export default function Duplicates() {
  const queryClient = useQueryClient();
  const dups = useQuery({
    queryKey: ["duplicate_people"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("duplicate_people" as never);
      if (error) throw error;
      return (data ?? []) as unknown as Person[];
    },
  });
  // One group per set of records (the same pair can match on ID and on name + phone).
  const groups = useMemo(() => {
    const byKey = new Map<string, Person[]>();
    for (const p of dups.data ?? []) byKey.set(p.grp, [...(byKey.get(p.grp) ?? []), p]);
    const seen = new Set<string>();
    const out: { key: string; reasons: string[]; people: Person[] }[] = [];
    for (const [k, people] of byKey) {
      const ids = people.map((p) => p.id).sort().join(",");
      const existing = out.find((o) => o.people.map((p) => p.id).sort().join(",") === ids);
      if (existing) { existing.reasons.push(reason(k)); continue; }
      if (seen.has(ids)) continue;
      seen.add(ids);
      out.push({ key: k, reasons: [reason(k)], people });
    }
    return out;
  }, [dups.data]);

  return (
    <div>
      <PageHeader title="Duplicate learners & applicants"
        description="One person may only have one learner file and one portal. Merge duplicates into the record that was accepted – everything (registers, payments, documents, forms, marks, messages and the login) moves to it." />
      {dups.isLoading ? <Spinner /> : dups.error ? (
        <Alert>{/duplicate_people/.test((dups.error as Error).message) ? RUN_127 : friendlyError(dups.error)}</Alert>
      ) : !groups.length ? (
        <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="No duplicates found" description="Every learner and applicant has only one record." />
      ) : (
        <div className="space-y-4">
          <Alert tone="gold">{groups.length} possible duplicate{groups.length === 1 ? "" : "s"} found. Check that it really is the same person before merging – a merge cannot be undone.</Alert>
          {groups.map((g) => <Group key={g.key} reasons={g.reasons} people={g.people} onDone={() => queryClient.invalidateQueries()} />)}
        </div>
      )}
    </div>
  );
}

function Group({ reasons, people, onDone }: { reasons: string[]; people: Person[]; onDone: () => void }) {
  const [keepId, setKeepId] = useState(bestOf(people).id);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const keep = people.find((p) => p.id === keepId)!;
  const others = people.filter((p) => p.id !== keepId);

  async function run() {
    setMsg(null);
    const what = others.map((o) => `${o.kind === "learner" ? "learner" : "application"} ${o.ref ?? ""} (${o.name})`).join(", ");
    if (!confirm(`Merge ${what} into ${keep.kind === "learner" ? "learner" : "application"} ${keep.ref ?? ""} (${keep.name})?\n\nEverything moves to ${keep.ref}; the duplicate is removed. This cannot be undone.`)) return;
    setBusy(true);
    try {
      for (const o of others) {
        let res;
        if (keep.kind === "learner" && o.kind === "learner") res = await supabase.rpc("merge_students" as never, { _keep: keep.id, _remove: o.id } as never);
        else if (keep.kind === "learner" && o.kind === "application") res = await supabase.rpc("link_application" as never, { _application: o.id, _student: keep.id } as never);
        else if (keep.kind === "application" && o.kind === "application") res = await supabase.rpc("merge_applications" as never, { _keep: keep.id, _remove: o.id } as never);
        else throw new Error("Keep the learner file (not the application) when a learner and an application are the same person.");
        if (res.error) throw res.error;
      }
      setMsg({ ok: true, text: `Done – ${keep.ref} is now the only record of ${keep.name}.` });
      setTimeout(onDone, 1200);
    } catch (e) {
      setMsg({ ok: false, text: /merge_students|link_application|merge_applications/.test((e as Error).message) ? RUN_127 : friendlyError(e) });
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader title={keep.name} description={reasons.join(" · ")} />
      <div className="space-y-3 p-5">
        {msg && <Alert tone={msg.ok ? "green" : "red"}>{msg.text}</Alert>}
        <p className="text-sm text-slate-600">Choose the record to <strong>keep</strong> (usually the one that was accepted and has the most information):</p>
        <ul className="space-y-2">
          {people.map((p) => (
            <li key={p.id}>
              <label className={`flex cursor-pointer flex-wrap items-start gap-3 rounded-xl border p-3 text-sm ${p.id === keepId ? "border-brand-600 bg-brand-50 ring-2 ring-brand-200" : "border-slate-200 hover:bg-slate-50"}`}>
                <input type="radio" className="mt-1 h-4 w-4 accent-brand-700" checked={p.id === keepId} onChange={() => setKeepId(p.id)} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={p.kind === "learner" ? `/students/${p.id}` : `/admissions/${p.id}`} className="font-semibold text-brand-800 hover:underline" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                    <Badge tone={p.kind === "learner" ? "green" : "blue"}>{p.kind === "learner" ? `Learner ${p.ref ?? ""}` : `Application ${p.ref ?? ""}`}</Badge>
                    <Badge>{p.status.replace(/_/g, " ")}</Badge>
                    {p.has_login && <Badge tone="gold">Has a portal login</Badge>}
                    {p.id === keepId && <Badge tone="green">Keep</Badge>}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {[p.id_number && `ID ${p.id_number}`, p.phone, p.email, p.course, `added ${formatDate(p.created_at)}`].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="gold" loading={busy} onClick={run} disabled={Boolean(msg?.ok)}>
            {others.every((o) => o.kind === "application") && keep.kind === "learner" ? <><Link2 className="h-4 w-4" /> Link to this learner</> : <><Merge className="h-4 w-4" /> Merge into the one kept</>}
          </Button>
          <span className="self-center text-xs text-slate-500"><Copy className="mr-1 inline h-3.5 w-3.5" />The kept record gets the other's missing details, registers, payments, documents and login.</span>
        </div>
      </div>
    </Card>
  );
}
