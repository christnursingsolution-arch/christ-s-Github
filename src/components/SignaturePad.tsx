import { useEffect, useRef, useState } from "react";
import { Eraser, PenLine, Plug, Unplug } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { padSupported, StuPad, type PenSample } from "@/lib/wacomStu";
import { cn } from "@/lib/utils";

export interface SignatureValue { dataUrl: string; via: "pad" | "screen" }

const W = 800, H = 500; // drawing size (same shape as the Wacom pad: 16 × 10)

/**
 * A box to sign in: with the Wacom signature pad (Chrome / Edge on a computer),
 * or with a mouse, touch screen, phone or pen on screen.
 */
export function SignaturePad({ onChange, disabled, who = "the learner" }: { onChange: (v: SignatureValue | null) => void; disabled?: boolean; who?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const inked = useRef<"pad" | "screen" | null>(null);
  const [pad, setPad] = useState<StuPad | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [hasInk, setHasInk] = useState(false);
  const [notice, setNotice] = useState("");
  const off = useRef(disabled);
  off.current = disabled;

  const ctx = () => canvas.current?.getContext("2d") ?? null;
  // The ink alone (no guide line), for the saved signature.
  const ink = useRef<HTMLCanvasElement | null>(null);
  const box = useRef({ x0: W, y0: H, x1: 0, y1: 0 });
  const inkCtx = () => {
    if (!ink.current) { ink.current = document.createElement("canvas"); ink.current.width = W; ink.current.height = H; }
    return ink.current.getContext("2d");
  };

  function paper() {
    const c = ctx(); if (!c) return;
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, W, H);
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 2; c.beginPath(); c.moveTo(60, H - 155); c.lineTo(W - 60, H - 155); c.stroke();
    c.fillStyle = "#94a3b8"; c.font = "22px sans-serif"; c.fillText("✕  Sign above the line", 60, H - 120);
  }
  useEffect(paper, []);

  function line(x: number, y: number, pressure: number) {
    const from = last.current ?? { x, y };
    for (const c of [ctx(), inkCtx()]) {
      if (!c) continue;
      c.strokeStyle = "#0b1f3a"; c.lineCap = "round"; c.lineJoin = "round";
      c.lineWidth = 2 + pressure * 4;
      c.beginPath(); c.moveTo(from.x, from.y); c.lineTo(x + (from.x === x && from.y === y ? 0.1 : 0), y); c.stroke();
    }
    const b = box.current;
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
    last.current = { x, y };
  }

  /** The signature as a PNG: the ink only, trimmed to its edges, on white. */
  function exportInk() {
    const b = box.current, pad = 16;
    const x0 = Math.max(0, Math.floor(b.x0 - pad)), y0 = Math.max(0, Math.floor(b.y0 - pad));
    const w = Math.max(20, Math.min(W, Math.ceil(b.x1 + pad)) - x0), h = Math.max(20, Math.min(H, Math.ceil(b.y1 + pad)) - y0);
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const o = out.getContext("2d")!;
    o.fillStyle = "#ffffff"; o.fillRect(0, 0, w, h);
    o.drawImage(ink.current!, x0, y0, w, h, 0, 0, w, h);
    return out.toDataURL("image/png");
  }

  function finishStroke(via: "pad" | "screen") {
    last.current = null;
    if (!inked.current) return;
    inked.current = via;
    setHasInk(true);
    onChange({ dataUrl: exportInk(), via });
  }

  function clear(fromPad = false) {
    paper(); inkCtx()?.clearRect(0, 0, W, H); box.current = { x0: W, y0: H, x1: 0, y1: 0 }; last.current = null; inked.current = null; setHasInk(false); onChange(null);
    if (pad) void pad.clear().then(() => pad.showSignScreen());
    if (fromPad) setNotice("Cleared – the learner can sign again.");
  }

  // ---- On screen: mouse, touch, pen ----
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const pressureOf = (e: React.PointerEvent) => (e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.35);

  // ---- The Wacom pad ----
  useEffect(() => {
    if (!pad) return;
    pad.onReleased = () => setPad(null);
    let down = false, onClear = false;
    pad.onPen((s: PenSample) => {
      if (off.current) return;
      // The Clear button on the pad's screen: clears when the pen lifts off it.
      if (pad.inButtonStrip(s.y)) {
        if (s.down) { onClear = pad.onClearButton(s.x, s.y); if (down) { down = false; finishStroke("pad"); } }
        else if (onClear) { onClear = false; clear(true); }
        return;
      }
      onClear = false;
      if (s.down) {
        if (!down) last.current = null;
        down = true;
        inked.current = "pad";
        setNotice("");
        line(s.x * W, s.y * H, s.pressure);
      } else if (down) {
        down = false;
        finishStroke("pad");
      }
    });
    return () => { void pad.disconnect(); };
  }, [pad]); // eslint-disable-line react-hooks/exhaustive-deps

  async function connect() {
    setError(""); setConnecting(true);
    try { setPad(await StuPad.connect()); } catch (e) { setError((e as Error).message); } finally { setConnecting(false); }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {padSupported() && (pad ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-800"><PenLine className="h-4 w-4" /> {pad.name} connected – {who} signs on the pad</span>
            <Button type="button" size="sm" variant="outline" onClick={() => setPad(null)}><Unplug className="h-4 w-4" /> Disconnect pad</Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="gold" onClick={connect} loading={connecting} disabled={disabled}><Plug className="h-4 w-4" /> Connect signature pad</Button>
        ))}
        <Button type="button" size="sm" variant="danger" onClick={() => clear()} disabled={!hasInk || disabled}><Eraser className="h-4 w-4" /> Clear – sign again</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <p className="text-sm font-medium text-brand-700">{notice}</p>}
      <canvas ref={canvas} width={W} height={H}
        className={cn("block w-full max-w-2xl touch-none rounded-xl border-2 border-dashed bg-white", hasInk ? "border-brand-300" : "border-slate-300", disabled && "opacity-60")}
        style={{ aspectRatio: `${W} / ${H}` }}
        onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); last.current = null; inked.current = "screen"; const p = point(e); line(p.x, p.y, pressureOf(e)); }}
        onPointerMove={(e) => { if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return; const p = point(e); line(p.x, p.y, pressureOf(e)); }}
        onPointerUp={() => !disabled && finishStroke("screen")}
        onPointerCancel={() => !disabled && finishStroke("screen")}
      />
      <p className="text-xs text-slate-500">
        {padSupported()
          ? `Press “Connect signature pad” and choose the Wacom pad (first time only), then ${who} signs on the pad. Made a mistake? Tap CLEAR on the pad with the pen, or press “Clear – sign again” here. You can also sign in the box with a mouse, touch screen or phone.`
          : "Sign in the box with a finger, pen or mouse. Made a mistake? Press “Clear – sign again”. To use the Wacom signature pad, open the system in Google Chrome or Microsoft Edge on the computer the pad is plugged into."}
      </p>
    </div>
  );
}
