/** The months of a payment plan, for "Late payment – for which month?". */
export function planMonths(firstMonth: string | null | undefined, count: number | null | undefined) {
  if (!firstMonth || !/^\d{4}-\d{2}/.test(firstMonth)) return [];
  const [y, m] = firstMonth.slice(0, 7).split("-").map(Number);
  const n = Math.min(Math.max(Number(count) || 1, 1), 60);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    const value = d.toISOString().slice(0, 10);
    return { value, label: `Month ${i + 1} – ${monthLabel(value)}` };
  });
}

/** "2026-09-01" -> "September 2026" */
export function monthLabel(value: string | null | undefined) {
  if (!value) return "";
  const d = new Date(`${value.slice(0, 7)}-01T00:00:00Z`);
  return d.toLocaleDateString("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Due date of a plan month: the payment due day of the following month (as in the database). */
export function dueDateOf(month: string, dueDay: number | null | undefined) {
  const [y, m] = month.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(y, m, Math.max(1, Number(dueDay) || 7)));
  return d.toISOString().slice(0, 10);
}

/** On time or late: paid on or before the month's due date. */
export function paidLate(month: string | null | undefined, paidOn: string | null | undefined, dueDay: number | null | undefined) {
  if (!month || !paidOn) return null;
  return paidOn.slice(0, 10) > dueDateOf(month, dueDay);
}

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "short", timeZone: "UTC" });

/** Window of a plan month: e.g. July → "25 Jul – 7 Aug" (opens on the start day, due on the due day of the next month). */
export function periodOf(month: string, startDay: number | null | undefined, dueDay: number | null | undefined) {
  const [y, m] = month.slice(0, 7).split("-").map(Number);
  const opens = new Date(Date.UTC(y, m - 1, Math.max(1, Number(startDay) || 25))).toISOString().slice(0, 10);
  return `${shortDate(opens)} – ${shortDate(dueDateOf(month, dueDay))}`;
}

/** The months with their payment period in the label: "Month 1 – July 2026 (pay 25 Jul – 7 Aug)". */
export function withPeriods(months: { value: string; label: string }[], startDay: number | null | undefined, dueDay: number | null | undefined) {
  return months.map((m) => ({ ...m, label: `${m.label} (pay ${periodOf(m.value, startDay, dueDay)})` }));
}

/**
 * The month a payment date falls in: 25 July – 7 August is the July payment.
 * Between the due day and the start day (e.g. 8–24 August) it returns null: the caller decides.
 */
export function monthForDate(date: string, startDay: number | null | undefined, dueDay: number | null | undefined) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const first = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  if (d >= (Number(startDay) || 25)) return first(y, m);
  if (d <= (Number(dueDay) || 7)) return first(y, m - 1);
  return null;
}
