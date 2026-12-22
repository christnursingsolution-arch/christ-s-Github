/**
 * Wacom STU signature pads (STU-300 / 430 / 500 / 530 / 540) straight from the browser
 * with WebHID – no Wacom software needed. Works in Chrome and Edge on a computer.
 *
 * Reports used (Wacom STU protocol):
 *   input 0x01 / 0x1A   pen data: [sw/rdy | pressure hi][pressure lo][x hi][x lo][y hi][y lo]
 *   feature 0x09        capability: tablet max X, max Y, max pressure, screen width, height
 *   feature 0x20        clear the pad's screen
 *   feature 0x21        inking on/off (the pad shows the ink as the learner writes)
 *   feature 0x03        status (0 = ready)
 *   feature 0x25/26/27  start / send / end a picture on the pad's screen (the Clear button)
 */

const WACOM_VENDOR = 0x056a;

/* Minimal WebHID types (not in every TypeScript DOM library). */
interface HidReportEvent extends Event { reportId: number; data: DataView }
interface HidDevice extends EventTarget {
  opened: boolean; vendorId: number; productId: number; productName: string;
  collections: { inputReports?: { reportId: number }[] }[];
  open(): Promise<void>; close(): Promise<void>;
  sendFeatureReport(reportId: number, data: BufferSource): Promise<void>;
  receiveFeatureReport(reportId: number): Promise<DataView>;
}
interface Hid { getDevices(): Promise<HidDevice[]>; requestDevice(o: { filters: { vendorId: number }[] }): Promise<HidDevice[]> }
const hid = (): Hid | null => (typeof navigator !== "undefined" && "hid" in navigator ? (navigator as unknown as { hid: Hid }).hid : null);

/** True when this browser can talk to a signature pad (Chrome / Edge on a computer). */
export const padSupported = () => Boolean(hid()) && typeof window !== "undefined" && window.isSecureContext;

/** One pen sample: x and y from 0 to 1 across the pad, pressure from 0 to 1. */
export interface PenSample { x: number; y: number; pressure: number; down: boolean }

const PEN_REPORTS = new Set([0x01, 0x1a]);
/** Pressure (0–1) above which the pen counts as touching. */
const TOUCH = 0.04;

export class StuPad {
  maxX = 9600; maxY = 6000; maxPressure = 1023;
  screenW = 320; screenH = 200;
  /** Bottom part of the pad (0–1 from the top) that holds the Clear button; null when there is no button. */
  buttonsTop: number | null = null;
  private listener: ((e: Event) => void) | null = null;
  /** Only one signing box uses the pad at a time (e.g. the learner, then the witness). */
  private static active: StuPad | null = null;
  /** Called when another signing box takes over the pad. */
  onReleased: (() => void) | null = null;
  private constructor(private device: HidDevice) {}

  get name() { return this.device.productName || "Wacom signature pad"; }

  /** Width ÷ height of the pad's writing area. */
  get aspect() { return this.maxX / this.maxY; }

  /** Connect: uses a pad allowed before, otherwise the browser asks which device to use. */
  static async connect(): Promise<StuPad> {
    const h = hid();
    if (!h) throw new Error("This browser cannot use a signature pad. Use Google Chrome or Microsoft Edge on the computer.");
    const pick = (list: HidDevice[]) => list.find((d) => d.vendorId === WACOM_VENDOR && d.collections.some((c) => c.inputReports?.length)) ?? list.find((d) => d.vendorId === WACOM_VENDOR);
    let device = pick(await h.getDevices());
    if (!device) device = pick(await h.requestDevice({ filters: [{ vendorId: WACOM_VENDOR }] }));
    if (!device) throw new Error("No signature pad was chosen. Plug in the pad, press Connect again and choose the Wacom pad in the list.");
    if (!device.opened) {
      try { await device.open(); } catch {
        throw new Error("The signature pad is busy. Close other signature programs (e.g. Wacom sign pro PDF), unplug the pad, plug it in again and try once more.");
      }
    }
    const before = StuPad.active;
    if (before) { before.detach(); before.onReleased?.(); }
    const pad = new StuPad(device);
    StuPad.active = pad;
    await pad.readCapability();
    await pad.clear();
    await pad.showSignScreen();
    return pad;
  }

  private async readCapability() {
    try {
      const v = await this.device.receiveFeatureReport(0x09);
      const o = v.byteLength > 10 && v.getUint8(0) === 0x09 ? 1 : 0;
      const mx = v.getUint16(o), my = v.getUint16(o + 2), mp = v.getUint16(o + 4);
      if (mx > 100 && my > 100 && mp > 10) { this.maxX = mx; this.maxY = my; this.maxPressure = mp; }
      const sw = v.getUint16(o + 6), sh = v.getUint16(o + 8);
      if (sw >= 100 && sw <= 2000 && sh >= 50 && sh <= 2000) { this.screenW = sw; this.screenH = sh; }
    } catch { /* older pads: keep the standard sizes */ }
  }

  /** Wait until the pad is ready for the next command (status report 0x03, 0 = ready). */
  private async ready() {
    for (let i = 0; i < 40; i++) {
      try { const v = await this.device.receiveFeatureReport(0x03); const o = v.byteLength > 1 && v.getUint8(0) === 0x03 ? 1 : 0; if (v.getUint8(o) === 0) return; } catch { return; }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** Colour pads (STU-530 / 540) have an 800 × 480 colour screen; the others are black and white. */
  private get colour() { return this.screenW >= 800 && this.device.productId !== 0xa1; }

  /**
   * Draw the pad's screen: a line to sign on and a Clear button at the bottom left.
   * The learner taps Clear with the pen to start again. Returns false if the pad cannot show pictures.
   */
  async showSignScreen(): Promise<boolean> {
    const W = this.screenW, H = this.screenH;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); if (!g) return false;
    const strip = Math.round(H * 0.2), u = H / 200;
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#000"; g.strokeStyle = "#000";
    g.lineWidth = Math.max(1, Math.round(u)); g.beginPath(); g.moveTo(W * 0.08, H - strip - 22 * u); g.lineTo(W * 0.92, H - strip - 22 * u); g.stroke();
    g.font = `${Math.round(12 * u)}px sans-serif`; g.textBaseline = "middle";
    g.fillText("X  Sign above the line", W * 0.08, H - strip - 10 * u);
    // Clear button
    const bw = Math.round(W * 0.3), bx = 4 * u, by = H - strip + 3 * u, bh = strip - 7 * u;
    g.fillRect(bx, by, bw, bh);
    g.fillStyle = "#fff"; g.font = `bold ${Math.round(16 * u)}px sans-serif`; g.textAlign = "center";
    g.fillText("CLEAR", bx + bw / 2, by + bh / 2);
    g.fillStyle = "#000"; g.font = `${Math.round(11 * u)}px sans-serif`; g.textAlign = "left";
    g.fillText("Mistake? Tap CLEAR with the pen.", bx + bw + 8 * u, by + bh / 2);
    const px = g.getImageData(0, 0, W, H).data;
    let data: Uint8Array, mode: number;
    if (this.colour) {
      mode = 0x04; data = new Uint8Array(W * H * 3);                              // 24-bit, blue-green-red
      for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { data[j] = px[i + 2]; data[j + 1] = px[i + 1]; data[j + 2] = px[i]; }
    } else {
      mode = 0x00; const row = Math.ceil(W / 8); data = new Uint8Array(row * H);     // 1 bit per dot, 1 = light (0 = dark)
      // (Sending 1 for black showed everything inverted on the STU-430: a dark screen on which the ink could not be seen.)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4] >= 128) data[y * row + (x >> 3)] |= 0x80 >> (x & 7);
    }
    try {
      await this.inking(false);
      await this.ready();
      await this.device.sendFeatureReport(0x25, new Uint8Array([mode]));
      await this.ready();
      for (let at = 0; at < data.length; at += 253) {
        const part = data.subarray(at, at + 253);
        const block = new Uint8Array(255);
        block[0] = part.length & 0xff; block[1] = part.length >> 8; block.set(part, 2);
        await this.device.sendFeatureReport(0x26, block);
      }
      await this.device.sendFeatureReport(0x27, new Uint8Array([0]));
      await this.ready();
      this.buttonsTop = (H - strip) / H;
      return true;
    } catch {
      this.buttonsTop = null;
      return false;
    } finally {
      await this.inking(true);
    }
  }

  /** True when the pen is on the Clear button (x, y from 0 to 1). */
  onClearButton(x: number, y: number) { return this.buttonsTop !== null && y >= this.buttonsTop && x <= 0.33; }

  /** True when the pen is in the button strip at the bottom (ink there is not part of the signature). */
  inButtonStrip(y: number) { return this.buttonsTop !== null && y >= this.buttonsTop; }

  /** Clear the pad's own screen. */
  async clear() { try { await this.device.sendFeatureReport(0x20, new Uint8Array([0])); } catch { /* not supported */ } }

  /** Show the ink on the pad's screen while signing. */
  async inking(on: boolean) { try { await this.device.sendFeatureReport(0x21, new Uint8Array([on ? 1 : 0])); } catch { /* not supported */ } }

  /** Receive every pen sample. */
  onPen(cb: (s: PenSample) => void) {
    if (this.listener) this.device.removeEventListener("inputreport", this.listener);
    this.listener = (e: Event) => {
      const { reportId, data } = e as HidReportEvent;
      if (!PEN_REPORTS.has(reportId) || data.byteLength < 6) return;
      const b0 = data.getUint8(0);
      const pressure = Math.min(1, (((b0 & 0x0f) << 8) | data.getUint8(1)) / this.maxPressure);
      const x = data.getUint16(2) / this.maxX, y = data.getUint16(4) / this.maxY;
      cb({ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), pressure, down: pressure > TOUCH });
    };
    this.device.addEventListener("inputreport", this.listener);
  }

  private detach() {
    if (this.listener) this.device.removeEventListener("inputreport", this.listener);
    this.listener = null;
  }

  async disconnect() {
    this.detach();
    if (StuPad.active !== this) return; // another signing box is using the pad now
    StuPad.active = null;
    await this.inking(false);
    await this.clear();
    try { await this.device.close(); } catch { /* already closed */ }
  }
}
