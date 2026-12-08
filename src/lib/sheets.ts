// Read a spreadsheet the user picked: Excel (.xlsx) or CSV.
// Google Sheets / Google Drive: File -> Download -> Microsoft Excel (.xlsx) or CSV.
// No extra library: .xlsx is a zip of XML files, unzipped with the browser's own DecompressionStream.

export type SheetRow = Record<string, string>;

/** "First name(s)" -> "firstnames" */
export const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function readSheet(file: File): Promise<{ headers: string[]; rows: string[][] }> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) return tidy(parseCsv(await file.text()));
  if (name.endsWith(".xlsx")) return tidy(await parseXlsx(await file.arrayBuffer()));
  if (name.endsWith(".xls")) throw new Error("This is an old Excel file (.xls). Open it and save it as .xlsx or .csv first.");
  if (name.endsWith(".ods")) throw new Error("Save the file as Excel (.xlsx) or CSV first.");
  throw new Error("Choose an Excel (.xlsx) or CSV file.");
}

/** First non-empty row is the headings; empty rows are dropped. */
function tidy(all: string[][]) {
  const rows = all.map((r) => r.map((c) => (c ?? "").trim())).filter((r) => r.some((c) => c !== ""));
  const headers = rows.shift() ?? [];
  return { headers, rows: rows.map((r) => headers.map((_, i) => r[i] ?? "")) };
}

// ---------------------------------------------------------------------
// CSV (comma or semicolon, quotes allowed)
// ---------------------------------------------------------------------
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------------
// XLSX (first sheet only)
// ---------------------------------------------------------------------
async function unzip(buf: ArrayBuffer): Promise<Map<string, string>> {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This file could not be read as Excel. Try saving it as CSV.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, dec.decode(data));
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      out.set(name, await new Response(stream).text());
    }
  }
  return out;
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf);
  const xml = (s: string | undefined) => new DOMParser().parseFromString(s ?? "<x/>", "application/xml");
  const all = (doc: Document | Element, tag: string) => Array.from(doc.getElementsByTagNameNS("*", tag));

  // Which file is the first sheet?
  const wb = xml(files.get("xl/workbook.xml"));
  const rid = all(wb, "sheet")[0]?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")
    ?? all(wb, "sheet")[0]?.getAttribute("r:id");
  const rel = all(xml(files.get("xl/_rels/workbook.xml.rels")), "Relationship").find((r) => r.getAttribute("Id") === rid);
  let target = rel?.getAttribute("Target") ?? "worksheets/sheet1.xml";
  target = target.replace(/^\/?xl\//, "").replace(/^\//, "");
  const sheet = files.get(`xl/${target}`) ?? [...files.entries()].find(([k]) => k.startsWith("xl/worksheets/"))?.[1];
  if (!sheet) throw new Error("No sheet found in this Excel file.");

  const shared = all(xml(files.get("xl/sharedStrings.xml")), "si").map((si) => all(si, "t").map((t) => t.textContent ?? "").join(""));
  const rows: string[][] = [];
  for (const r of all(xml(sheet), "row")) {
    const row: string[] = [];
    for (const c of all(r, "c")) {
      const ref = c.getAttribute("r");
      const idx = ref ? colIndex(ref) : row.length;
      const type = c.getAttribute("t");
      const val = all(c, "v")[0]?.textContent ?? "";
      let text = val;
      if (type === "s") text = shared[Number(val)] ?? "";
      else if (type === "inlineStr") text = all(c, "t").map((t) => t.textContent ?? "").join("");
      else if (type === "b") text = val === "1" ? "TRUE" : "FALSE";
      while (row.length < idx) row.push("");
      row[idx] = text;
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Dates as people type them -> "YYYY-MM-DD". South African order (day first). Unknown text is returned as is. */
export function toIsoDate(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel date number
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${pad(+m[2])}-${pad(+m[1])}`; }
  m = s.match(/^(\d{1,2})\s+([a-z]+)\.?,?\s+(\d{4})$/i);
  if (m && MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return `${m[3]}-${pad(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1)}-${pad(+m[1])}`;
  return s;
}

/** "2025-02", "Feb 2025", "02/2025" or a full date -> "YYYY-MM-01" */
export function toIsoMonth(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) return `${m[1]}-${pad(+m[2])}-01`;
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[2]}-${pad(+m[1])}-01`;
  m = s.match(/^([a-z]+)\.?\s+(\d{4})$/i);
  if (m && MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return `${m[2]}-${pad(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1)}-01`;
  const d = toIsoDate(s);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(0, 7)}-01` : s;
}

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
