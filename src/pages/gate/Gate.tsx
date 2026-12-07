import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import jsQR from "jsqr";
import { Camera, CameraOff, Search } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, PageHeader, Spinner } from "@/components/ui";
import { CardResult, type CardCheck } from "@/components/CardResult";
import { tokenFromScan } from "@/components/StudentCard";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

interface Entry { id: string; scanned_at: string; allowed: boolean; reason: string | null; student_label: string | null; scanner_name: string | null }

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const time = (s: string) => new Date(s).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });

/** Short beep: high = allowed, low = not allowed. */
function beep(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    o.frequency.value = ok ? 880 : 220;
    o.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.15 : 0.5));
  } catch { /* no sound available */ }
}

/**
 * Gate scanner: point the phone or tablet camera at a student card.
 * Every scan is recorded (who scanned, when, allowed or not).
 */
export default function Gate() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const last = useRef({ code: "", at: 0 });
  const busy = useRef(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [result, setResult] = useState<CardCheck | null>(null);
  const [error, setError] = useState("");
  const [number, setNumber] = useState("");

  const entries = useQuery({
    queryKey: ["gate_entries"],
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("gate_entries").select("id, scanned_at, allowed, reason, student_label, scanner_name")
        .gte("scanned_at", startOfToday()).order("scanned_at", { ascending: false }).limit(300);
      if (error) throw error;
      return data as Entry[];
    },
  });

  const check = useCallback(async (token: string | null, studentNumber: string | null) => {
    if (busy.current) return;
    busy.current = true;
    setError("");
    const { data, error } = await supabase.rpc("gate_scan", { _token: token, _student_number: studentNumber });
    busy.current = false;
    if (error) { setError(friendlyError(error)); beep(false); return; }
    const d = data as CardCheck;
    setResult(d);
    beep(d.allowed);
    queryClient.invalidateQueries({ queryKey: ["gate_entries"] });
  }, [queryClient]);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setCameraOn(false);
  }, []);

  async function start() {
    setCameraError("");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      stream.current = s;
      if (video.current) { video.current.srcObject = s; await video.current.play(); }
      setCameraOn(true);
    } catch (e) {
      setCameraError(e instanceof Error && e.name === "NotAllowedError"
        ? "The camera is blocked. Allow the camera for this website in the browser settings, then try again."
        : "No camera could be opened on this device. You can still type the student number below.");
    }
  }

  // Read the camera picture a few times a second and look for a QR code.
  useEffect(() => {
    if (!cameraOn) return;
    const timer = window.setInterval(() => {
      const v = video.current, c = canvas.current;
      if (!v || !c || v.readyState < 2) return;
      const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w) || 360;
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, w, h);
      const qr = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
      if (!qr) return;
      const token = tokenFromScan(qr.data);
      const now = Date.now();
      if (!token) { if (now - last.current.at > 3000) { last.current = { code: qr.data, at: now }; setError("That QR code is not one of our student cards."); beep(false); } return; }
      if (token === last.current.code && now - last.current.at < 4000) return;   // same card still in front of the camera
      last.current = { code: token, at: now };
      void check(token, null);
    }, 250);
    return () => window.clearInterval(timer);
  }, [cameraOn, check]);

  useEffect(() => stop, [stop]);

  function byNumber(e: FormEvent) {
    e.preventDefault();
    if (!number.trim()) return;
    void check(null, number.trim());
    setNumber("");
  }

  const list = entries.data ?? [];
  const allowedCount = list.filter((e) => e.allowed).length;

  return (
    <div>
      <PageHeader title="Gate" description="Scan student cards at the entrance. Every scan is recorded." />
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="relative aspect-[4/3] bg-slate-900">
              <video ref={video} playsInline muted className={`h-full w-full object-cover ${cameraOn ? "" : "hidden"}`} />
              {cameraOn && <div className="pointer-events-none absolute inset-[15%] rounded-2xl border-4 border-gold-400/80" />}
              {!cameraOn && (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
                  <Camera className="h-10 w-10 text-gold-400" />
                  <p className="text-sm text-white/80">Use a phone or tablet with a camera. Hold the card's QR code inside the frame.</p>
                  <Button variant="gold" onClick={start}><Camera className="h-4 w-4" /> Start camera</Button>
                </div>
              )}
              <canvas ref={canvas} className="hidden" />
            </div>
            <div className="flex flex-wrap items-center gap-3 p-4">
              {cameraOn && <Button variant="outline" onClick={stop}><CameraOff className="h-4 w-4" /> Stop camera</Button>}
              <form onSubmit={byNumber} className="flex flex-1 gap-2">
                <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Or type the student number" className="min-w-0" />
                <Button type="submit" variant="outline"><Search className="h-4 w-4" /></Button>
              </form>
            </div>
            {cameraError && <div className="px-4 pb-4"><Alert tone="gold">{cameraError}</Alert></div>}
          </Card>
          {error && <Alert>{error}</Alert>}
          {result && <CardResult d={result} big />}
        </div>

        <Card>
          <CardHeader title="Today at the gate" description={`${list.length} scans · ${allowedCount} allowed · ${list.length - allowedCount} not allowed${isAdmin ? "" : " (your scans)"}`} />
          {entries.isLoading ? <Spinner /> : entries.error ? <div className="p-5"><Alert>{friendlyError(entries.error)}</Alert></div> : !list.length ? (
            <EmptyState title="No scans yet today" />
          ) : (
            <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
              {list.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-5 py-3 text-sm">
                  <span className="w-12 shrink-0 font-mono text-slate-500">{time(e.scanned_at)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-800">{e.student_label ?? "Unknown card"}</div>
                    {!e.allowed && e.reason && <div className="text-xs text-red-600">{e.reason}</div>}
                    {isAdmin && e.scanner_name && <div className="text-xs text-slate-400">Scanned by {e.scanner_name}</div>}
                  </div>
                  <Badge tone={e.allowed ? "green" : "red"}>{e.allowed ? "Allowed" : "Not allowed"}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
