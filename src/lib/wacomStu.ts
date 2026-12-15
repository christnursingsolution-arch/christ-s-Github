/**
 * Wacom STU signature pads (STU-300 / 430 / 500 / 530 / 540) straight from the browser
 * with WebHID – no Wacom software needed. Works in Chrome and Edge on a computer.
 *
 * Reports used (Wacom STU protocol):
 *   input 0x01 / 0x1A   pen data: [sw/rdy | pressure hi][pressure lo][x hi][x lo][y hi][y lo]
 *   feature 0x09        capability: tablet max X, max Y, max pressure, screen width, height
 *   feature 0x20        clear the pad's screen
 *   feature 0x21        inking on/off (the pad shows the ink as the learner writes)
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
  private listener: ((e: Event) => void) | null = null;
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
    const pad = new StuPad(device);
    await pad.readCapability();
    await pad.clear();
    await pad.inking(true);
    return pad;
  }

  private async readCapability() {
    try {
      const v = await this.device.receiveFeatureReport(0x09);
      const o = v.byteLength > 10 && v.getUint8(0) === 0x09 ? 1 : 0;
      const mx = v.getUint16(o), my = v.getUint16(o + 2), mp = v.getUint16(o + 4);
      if (mx > 100 && my > 100 && mp > 10) { this.maxX = mx; this.maxY = my; this.maxPressure = mp; }
    } catch { /* older pads: keep the standard sizes */ }
  }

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

  async disconnect() {
    if (this.listener) this.device.removeEventListener("inputreport", this.listener);
    this.listener = null;
    await this.inking(false);
    await this.clear();
    try { await this.device.close(); } catch { /* already closed */ }
  }
}
