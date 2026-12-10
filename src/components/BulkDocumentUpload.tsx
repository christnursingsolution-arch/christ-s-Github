import { useState, type DragEvent } from "react";
import { unzipSync } from "fflate";
import { FolderUp, Trash2, Upload } from "lucide-react";
import { Alert, Button, Select } from "@/components/ui";
import type { StudentDocument } from "@/lib/types";

/**
 * Upload many scanned documents at once onto a learner's checklist – picked on the computer,
 * from "Google Drive" in the Windows file picker (Google Drive for desktop), or a ZIP
 * downloaded from drive.google.com. Each file is matched to a document by its name.
 */
type Item = { key: string; file: File; docId: string };

const OK_EXT = /\.(pdf|jpe?g|png|heic|webp|docx?)$/i;
const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

// Words in a file name that point to a document (checked in this order).
const HINTS: [RegExp, RegExp][] = [
  [/proof.?of.?pay|payment|receipt|\bpop\b|deposit|eft/i, /payment/i],
  [/residence|address|utility|municipal|\bpor\b/i, /residence/i],
  [/photo|picture|selfie|passport.?photo|headshot/i, /photo/i],
  [/\bid\b|identity|id.?copy|id.?doc|smart.?card|passport/i, /\bid\b/i],
  [/matric|certificate|school|grade|report|nsc|transcript|results/i, /certificate|school/i],
  [/agreement|contract|signed.?terms/i, /agreement/i],
  [/registration|enrol|application|reg.?form/i, /registration/i],
  [/\bpoe\b|portfolio/i, /portfolio/i],
];

export function guessDocument(fileName: string, documents: StudentDocument[]): string {
  const name = fileName.replace(/\.[^.]+$/, "").replace(/[_\-.]+/g, " ");
  for (const [inFile, inDoc] of HINTS) {
    if (!inFile.test(name)) continue;
    const d = documents.find((x) => inDoc.test(x.document_types?.name ?? ""));
    if (d) return d.id;
  }
  // Otherwise: the document whose name shares the most words with the file name.
  const words = new Set(name.toLowerCase().split(/\s+/).filter((w) => w.length > 2));
  let best = "", score = 0;
  for (const d of documents) {
    const s = (d.document_types?.name ?? "").toLowerCase().split(/\s+/).filter((w) => words.has(w)).length;
    if (s > score) { best = d.id; score = s; }
  }
  return best;
}

async function expand(files: File[]): Promise<{ files: File[]; skipped: string[] }> {
  const out: File[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const entries = unzipSync(new Uint8Array(await f.arrayBuffer()));
      for (const [path, data] of Object.entries(entries)) {
        const base = path.split("/").pop() ?? path;
        if (!base || path.endsWith("/") || base.startsWith(".") || path.includes("__MACOSX")) continue;
        if (!OK_EXT.test(base)) { skipped.push(base); continue; }
        const ext = base.split(".").pop()!.toLowerCase();
        out.push(new File([data as BlobPart], base, { type: MIME[ext] ?? "application/octet-stream" }));
      }
    } else if (OK_EXT.test(f.name)) out.push(f);
    else skipped.push(f.name);
  }
  return { files: out, skipped };
}

export function BulkDocumentUpload({ documents, maxMb, upload }: {
  documents: StudentDocument[];
  maxMb: number;
  upload: (doc: StudentDocument, file: File) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState(false);

  async function add(list: FileList | File[] | null) {
    if (!list?.length) return;
    setResult(null);
    try {
      const { files, skipped } = await expand([...list]);
      const tooBig = files.filter((f) => f.size > maxMb * 1024 * 1024).map((f) => f.name);
      const fresh = files.filter((f) => f.size <= maxMb * 1024 * 1024);
      setItems((cur) => {
        const taken = new Set(cur.map((i) => i.docId));
        return [...cur, ...fresh.map((file, i) => {
          let docId = guessDocument(file.name, documents);
          if (docId && taken.has(docId)) docId = "";
          if (docId) taken.add(docId);
          return { key: `${Date.now()}-${i}-${file.name}`, file, docId };
        })];
      });
      setNote([
        skipped.length ? `Skipped (not a PDF, photo or Word file): ${skipped.join(", ")}.` : "",
        tooBig.length ? `Too large (over ${maxMb} MB): ${tooBig.join(", ")}.` : "",
      ].filter(Boolean).join(" "));
    } catch {
      setNote("That ZIP file could not be opened. Download it from Google Drive again, or pick the files one by one.");
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); setDrag(false);
    void add(e.dataTransfer.files);
  }

  const dup = new Set(items.map((i) => i.docId).filter((id, i, all) => id && all.indexOf(id) !== i));
  const ready = items.filter((i) => i.docId);
  const replacing = ready.filter((i) => documents.find((d) => d.id === i.docId)?.file_path).length;

  async function uploadAll() {
    if (!ready.length || dup.size) return;
    if (replacing && !confirm(`${replacing} of these document${replacing === 1 ? " already has" : "s already have"} a file. Replace ${replacing === 1 ? "it" : "them"} with the new file?`)) return;
    setBusy({ done: 0, total: ready.length });
    let ok = 0;
    const failed: string[] = [];
    for (const [n, it] of ready.entries()) {
      const doc = documents.find((d) => d.id === it.docId)!;
      if (await upload(doc, it.file)) ok++; else failed.push(it.file.name);
      setBusy({ done: n + 1, total: ready.length });
    }
    setBusy(null);
    setItems((cur) => cur.filter((i) => !i.docId || failed.includes(i.file.name)));
    setResult({ ok: !failed.length, text: `${ok} document${ok === 1 ? "" : "s"} uploaded and marked Received.${failed.length ? ` Not uploaded: ${failed.join(", ")}.` : ""}` });
  }

  if (!open) return (
    <div className="px-5 pt-4">
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><FolderUp className="h-4 w-4" /> Upload many documents at once (computer / Google Drive)</Button>
    </div>
  );

  return (
    <div className="mx-5 mt-4 rounded-xl border border-brand-200 bg-brand-50/40 p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="font-semibold text-brand-900">Upload the scanned documents</div>
        <button className="text-xs text-slate-500 hover:underline" onClick={() => { setOpen(false); setItems([]); setNote(""); setResult(null); }}>Close</button>
      </div>
      <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
        <li><strong>From your computer:</strong> click below and select all the learner's files (hold <kbd>Ctrl</kbd> to pick several).</li>
        <li><strong>From Google Drive:</strong> if Google Drive is installed on this computer, choose <em>Google Drive</em> in the window that opens. Otherwise open drive.google.com, select the learner's files → ⋮ → <em>Download</em> (Drive makes one ZIP file), then pick that ZIP here.</li>
        <li>Each file is matched to a document by its name (e.g. “ID”, “matric”, “proof of address”). Check the list and change it where needed.</li>
      </ul>
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}
        className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center ${drag ? "border-brand-500 bg-brand-100" : "border-slate-300 bg-white hover:bg-brand-50"}`}>
        <Upload className="h-6 w-6 text-brand-700" />
        <span className="mt-1 font-medium text-brand-900">Click to choose files, or drag them here</span>
        <span className="text-xs text-slate-500">PDF, photos, Word or a ZIP from Google Drive · up to {maxMb} MB per file</span>
        <input type="file" multiple className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.zip"
          onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
      </label>
      {note && <div className="mt-3"><Alert tone="gold">{note}</Alert></div>}
      {items.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {items.map((it) => (
            <li key={it.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-xs text-slate-700" title={it.file.name}>{it.file.name}</span>
              <Select className={`h-8 w-48 text-xs ${!it.docId || dup.has(it.docId) ? "border-red-400" : ""}`} value={it.docId}
                onChange={(e) => setItems((cur) => cur.map((x) => (x.key === it.key ? { ...x, docId: e.target.value } : x)))}>
                <option value="">– Choose the document –</option>
                {documents.map((d) => <option key={d.id} value={d.id}>{d.document_types?.name}{d.file_path ? " (has a file)" : ""}</option>)}
              </Select>
              <button className="text-slate-400 hover:text-red-600" title="Remove from the list" onClick={() => setItems((cur) => cur.filter((x) => x.key !== it.key))}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {dup.size > 0 && <p className="mt-2 text-xs text-red-600">Two files are set to the same document. Each document takes one file – change or remove one of them.</p>}
      {items.some((i) => !i.docId) && <p className="mt-2 text-xs text-slate-500">Files without a document chosen are not uploaded.</p>}
      {items.length > 0 && (
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" onClick={uploadAll} loading={Boolean(busy)} disabled={!ready.length || dup.size > 0}>
            <Upload className="h-4 w-4" /> {busy ? `Uploading ${busy.done} of ${busy.total}…` : `Upload ${ready.length} document${ready.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      )}
      {result && <p className={`mt-2 text-xs ${result.ok ? "text-brand-700" : "text-red-600"}`}>{result.text}</p>}
    </div>
  );
}
