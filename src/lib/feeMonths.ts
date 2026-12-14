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
