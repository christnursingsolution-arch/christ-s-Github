import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Table2, BarChart3 } from "lucide-react";
import { Card } from "@/components/ui";
import { cn } from "@/lib/utils";

/*
 * Small, dependency-free charts for Reports.
 * One series per chart, in the brand green (validated: lightness band, chroma, 3:1 contrast).
 * Thin bars (<= 24px), 4px rounded data-end, hairline grid, hover tooltip, and a table view.
 */
const SERIES = "#1F7A1C";
const GRID = "#e7e7e7";
const AXIS = "#c2c2c2";
const INK_2 = "#666666";

export interface Datum { label: string; value: number; hint?: string }

function niceMax(max: number) {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

function compact(n: number) {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1)}M`;
  if (a >= 10_000) return `${Math.round(n / 1000)}K`;
  return n.toLocaleString("en-ZA", { maximumFractionDigits: 1 });
}

/** Vertical columns over time (e.g. per month). Labels the highest and the latest column. */
export function ColumnChart({ data, format = compact, height = 220, ariaLabel }: {
  data: Datum[]; format?: (n: number) => string; height?: number; ariaLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the real width so text stays 11px and the chart keeps its height.
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  // Room on the left for the longest axis number (about 7px per character at 11px).
  const padL = Math.max(36, 14 + 7 * Math.max(...ticks.map((t) => format(t).length))), padR = 8, padT = 22, padB = 28, H = height;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const band = plotW / Math.max(1, data.length);
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const maxIdx = data.reduce((m, d, i) => (d.value > data[m].value ? i : m), 0);
  const labelled = new Set([maxIdx, data.length - 1].filter((i) => data[i] && data[i].value > 0));
  const every = Math.ceil(data.length / 12);

  return (
    <div ref={ref} className="relative">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={INK_2} style={{ fontVariantNumeric: "tabular-nums" }}>{format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + band * i + band / 2;
          const h = Math.max(0, (d.value / max) * plotH);
          const r = Math.min(4, h);
          const x0 = cx - bw / 2, x1 = cx + bw / 2, yb = padT + plotH, yt = yb - h;
          const path = h <= 0 ? "" : `M${x0},${yb} L${x0},${yt + r} Q${x0},${yt} ${x0 + r},${yt} L${x1 - r},${yt} Q${x1},${yt} ${x1},${yt + r} L${x1},${yb} Z`;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}
              aria-label={`${d.label}: ${format(d.value)}`}>
              <rect x={padL + band * i} y={padT} width={band} height={plotH} fill="transparent" />
              {path && <path d={path} fill={SERIES} opacity={hover === null || hover === i ? 1 : 0.55} />}
              {labelled.has(i) && <text x={cx} y={yt - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#191919">{format(d.value)}</text>}
              {i % every === 0 && <text x={cx} y={H - 9} textAnchor="middle" fontSize={11} fill={INK_2}>{d.label}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && data[hover] && (
        <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
          style={{ left: `${((padL + band * hover + band / 2) / W) * 100}%` }}>
          <div className="font-semibold text-slate-800">{data[hover].label}</div>
          <div className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: SERIES }} />{format(data[hover].value)}</div>
          {data[hover].hint && <div className="text-slate-500">{data[hover].hint}</div>}
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars (e.g. per course or status). Value printed at the bar tip. */
export function BarList({ data, format = compact, empty = "No data for this period." }: { data: Datum[]; format?: (n: number) => string; empty?: string }) {
  const max = Math.max(0, ...data.map((d) => d.value));
  if (!data.length || max === 0) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {data.map((d) => (
        <li key={d.label} className="group" title={`${d.label}: ${format(d.value)}${d.hint ? ` · ${d.hint}` : ""}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-slate-700">{d.label}</span>
            <span className="shrink-0 font-semibold tabular-nums text-slate-900">{format(d.value)}{d.hint && <span className="ml-1.5 text-xs font-normal text-slate-500">{d.hint}</span>}</span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100">
            <div className="h-2.5 rounded-full transition-[width] group-hover:opacity-80" style={{ width: `${Math.max(1.5, (d.value / max) * 100)}%`, background: SERIES }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StatTile({ label, value, note, tone }: { label: string; value: string; note?: ReactNode; tone?: "warn" }) {
  return (
    <div className={cn("rounded-xl border p-4 shadow-sm", tone === "warn" ? "border-gold-300 bg-gold-50" : "border-slate-200 bg-white")}>
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-brand-900">{value}</div>
      {note && <div className="mt-0.5 text-xs text-slate-500">{note}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------
// Excel download (CSV that Excel opens directly)
// ---------------------------------------------------------------------
export type Column<T> = { label: string; value: (row: T) => string | number | null | undefined };

export function downloadCsv<T>(filename: string, rows: T[], columns: Column<T>[]) {
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => cell(c.label)).join(","), ...rows.map((r) => columns.map((c) => cell(c.value(r))).join(","))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A report card: title, chart, a "Table" view of the same numbers and an Excel download. */
export function ReportCard<T>({ title, description, chart, rows, columns, filename, className }: {
  title: string; description?: string; chart: ReactNode; rows: T[]; columns: Column<T>[]; filename: string; className?: string;
}) {
  const [table, setTable] = useState(false);
  const shown = useMemo(() => rows.slice(0, 200), [rows]);
  return (
    <Card className={cn("break-inside-avoid", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <div>
          <h3 className="font-semibold text-brand-900">{title}</h3>
          {description && <p className="text-xs text-slate-500">{description}</p>}
        </div>
        <div className="flex gap-1 print:hidden">
          <button onClick={() => setTable((t) => !t)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100" title={table ? "Show the chart" : "Show the numbers as a table"}>
            {table ? <><BarChart3 className="h-3.5 w-3.5" /> Chart</> : <><Table2 className="h-3.5 w-3.5" /> Table</>}
          </button>
          <button onClick={() => downloadCsv(filename, rows, columns)} disabled={!rows.length}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40" title="Download for Excel">
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
        </div>
      </div>
      <div className="px-5 py-4">
        {table ? (
          !rows.length ? <p className="py-6 text-center text-sm text-slate-500">No data for this period.</p> : (
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-white text-xs uppercase text-slate-500"><tr>{columns.map((c) => <th key={c.label} className="py-1.5 pr-3">{c.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c.label} className="py-1.5 pr-3 tabular-nums">{c.value(r) ?? "—"}</td>)}</tr>)}
                </tbody>
              </table>
              {rows.length > shown.length && <p className="pt-2 text-xs text-slate-500">Showing {shown.length} of {rows.length}. Download for Excel to see all.</p>}
            </div>
          )
        ) : chart}
      </div>
    </Card>
  );
}
