import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { ApprovalDialog, approvalProblem } from "@/components/ApprovalDialog";
import { Alert, Button } from "@/components/ui";
import { managementDelete } from "@/lib/supabase";

/** Tick boxes on a list: which rows are selected. */
export function useSelection() {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setAll = (ids: string[], on: boolean) => setPicked((p) => { const n = new Set(p); for (const id of ids) { if (on) n.add(id); else n.delete(id); } return n; });
  const clear = () => setPicked(new Set());
  return { picked, toggle, setAll, clear };
}

/** The tick box in the table header: select / unselect everything shown. */
export function SelectAllBox({ ids, picked, setAll }: { ids: string[]; picked: Set<string>; setAll: (ids: string[], on: boolean) => void }) {
  const all = ids.length > 0 && ids.every((id) => picked.has(id));
  const some = !all && ids.some((id) => picked.has(id));
  return (
    <input type="checkbox" aria-label="Select all shown" title="Select all shown" className="h-4 w-4 accent-brand-700"
      checked={all} ref={(el) => { if (el) el.indeterminate = some; }} onChange={() => setAll(ids, !all)} />
  );
}

/** Management: the bar above a list to delete the selected learners / applications at once. */
export function BulkDeleteBar({ kind, picked, names, onClear, onDone }: {
  kind: "student" | "application";
  picked: Set<string>;
  /** Name shown for each selected id (for the confirmation). */
  names: Map<string, string>;
  onClear: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Applications: also delete the learner if the applicant was already enrolled.
  const [withLearner, setWithLearner] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ tone: "green" | "red" | "gold"; text: string } | null>(null);
  const word = kind === "student" ? "learner" : "application";
  const n = picked.size;

  async function run({ reason, code }: { reason: string; code: string }): Promise<string | null> {
    const ids = [...picked];
    const failed: string[] = [];
    let done = 0;
    setProgress({ done: 0, total: ids.length });
    for (const id of ids) {
      const r = await managementDelete(kind, id, reason, code, kind === "application" && withLearner);
      const problem = r.problem ?? approvalProblem(r.status);
      if (problem && done === 0 && failed.length === 0 && r.status && r.status !== "done") {
        // Wrong or locked security code: stop before anything is deleted.
        setProgress(null);
        return problem;
      }
      if (problem) failed.push(`${names.get(id) ?? id}: ${problem}`);
      else done++;
      setProgress({ done: done + failed.length, total: ids.length });
    }
    setProgress(null);
    setResult(failed.length
      ? { tone: done ? "gold" : "red", text: `${done} ${word}${done === 1 ? "" : "s"} deleted. Not deleted: ${failed.join(" · ")}` }
      : { tone: "green", text: `${done} ${word}${done === 1 ? "" : "s"} deleted.` });
    onClear();
    onDone();
    return null;
  }

  if (!n && !result) return null;
  const list = [...picked].map((id) => names.get(id) ?? "").filter(Boolean);
  return (
    <>
      {n > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <Trash2 className="h-4 w-4 text-red-600" />
          <span className="flex-1"><strong>{n}</strong> {word}{n === 1 ? "" : "s"} selected{progress ? ` – deleting ${progress.done} of ${progress.total}…` : ""}</span>
          <Button size="sm" variant="outline" onClick={onClear}><X className="h-4 w-4" /> Clear selection</Button>
          <Button size="sm" variant="danger" onClick={() => { setResult(null); setOpen(true); }} loading={Boolean(progress)}><Trash2 className="h-4 w-4" /> Delete {n === 1 ? `this ${word}` : `all ${n}`}</Button>
        </div>
      )}
      {result && <div className="border-b border-slate-100 p-4"><Alert tone={result.tone}>{result.text}</Alert></div>}
      <ApprovalDialog
        open={open}
        title={`Delete ${n} ${word}${n === 1 ? "" : "s"}`}
        description={<>
          Permanently delete {n === 1 ? "this" : "these"} {n} {word}{n === 1 ? "" : "s"}
          {kind === "student"
            ? " with their applications, checklists, marks, attendance, portal logins and uploaded files"
            : " with their uploaded documents and bursary details"}. Payments are kept as financial records. This cannot be undone.
          <span className="mt-2 block max-h-32 overflow-y-auto rounded-lg bg-slate-50 p-2 text-xs text-slate-600">{list.join(" · ")}</span>
          Type your management security code to confirm.
        </>}
        reasonLabel="Reason for deleting"
        reasonRequired
        code="required"
        confirmLabel={`Delete ${n === 1 ? "" : `all ${n} `}now`}
        danger
        onClose={() => setOpen(false)}
        onSubmit={run}
      >
        {kind === "application" && <LearnerTick checked={withLearner} onChange={setWithLearner} many={n !== 1} />}
      </ApprovalDialog>
    </>
  );
}

/** "Also delete the learner": for applicants who were already enrolled. */
export function LearnerTick({ checked, onChange, many }: { checked: boolean; onChange: (on: boolean) => void; many?: boolean }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-red-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>Also delete the learner</strong> if {many ? "an applicant was" : "this applicant was"} already enrolled
        <span className="block text-xs text-red-800">Their learner file, marks, attendance, portal login and files are deleted too. Without this tick, enrolled applicants are skipped.</span>
      </span>
    </label>
  );
}
