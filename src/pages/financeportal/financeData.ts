import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { PaymentCategory } from "@/lib/types";

/** What the academy spends money on (the list Management picks from). */
export const EXPENSE_CATEGORIES: Record<string, string> = {
  rent: "Rent (building)",
  utilities: "Water & electricity",
  internet_phone: "Internet & phones",
  salaries_other: "Wages paid outside payroll",
  training_materials: "Training materials & books",
  clinical_equipment: "Clinical equipment",
  uniform_stock: "Uniform stock",
  stationery_printing: "Stationery & printing",
  cleaning: "Cleaning & hygiene",
  maintenance: "Repairs & maintenance",
  transport: "Transport & fuel",
  marketing: "Marketing & advertising",
  accreditation: "Accreditation & QCTO fees",
  software: "Software & website",
  bank_charges: "Bank charges",
  insurance: "Insurance",
  tax: "Tax (SARS)",
  professional_fees: "Accountant & legal",
  other: "Other",
};
export const expenseCategoryLabel = (c: string) => EXPENSE_CATEGORIES[c] ?? c;

export const EXPENSE_METHODS: Record<string, string> = {
  eft: "EFT / bank transfer", cash: "Cash", card: "Card", debit_order: "Debit order", other: "Other",
};

export interface Expense {
  id: string;
  expense_date: string;
  category: string;
  supplier: string | null;
  description: string;
  amount: number;
  vat_amount: number;
  method: string;
  reference: string | null;
  receipt_path: string | null;
  recurring_id: string | null;
  for_month: string | null;
  created_at: string;
}

export interface RecurringExpense {
  id: string;
  name: string;
  category: string;
  supplier: string | null;
  amount: number;
  day_of_month: number;
  starts_on: string;
  ends_on: string | null;
  active: boolean;
  notes: string | null;
}

export interface IncomeRow { id: string; amount: number; category: PaymentCategory; payment_date: string; method: string; student_id: string | null; application_id: string | null; reference: string | null }
export interface PayslipRow { id: string; payslip_number: string; staff_id: string | null; staff_snapshot: Record<string, string | null>; period_start: string; period_end: string; gross_pay: number; net_pay: number; total_deductions: number; paid: boolean; payment_date: string | null }

/** yyyy-mm-dd of a local date. */
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The first and last day of a month ("2026-12"). */
export function monthRange(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
}
export const thisMonth = () => iso(new Date()).slice(0, 7);
export const monthName = (ym: string, short = false) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-ZA", { month: short ? "short" : "long", year: "numeric" });
};
/** The months from `ym` back `n - 1` months, oldest first. */
export function lastMonths(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => iso(new Date(y, m - n + i, 1)).slice(0, 7));
}

/** Supabase gives at most 1000 rows at a time: keep asking until all are in. */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

/** Money in: every payment recorded between two dates. */
export function useIncome(from: string, to: string) {
  return useQuery({
    queryKey: ["fp-income", from, to],
    queryFn: () => all<IncomeRow>((a, b) => supabase.from("payments").select("id, amount, category, payment_date, method, student_id, application_id, reference")
      .gte("payment_date", from).lte("payment_date", to).order("payment_date").range(a, b))
      .then((rows) => rows.filter((x) => (x as { method?: string }).method !== "academy")), // paid by the academy = not money received
  });
}

/** Money out: expenses between two dates. */
export function useExpenses(from: string, to: string) {
  return useQuery({
    queryKey: ["fp-expenses", from, to],
    queryFn: () => all<Expense>((a, b) => supabase.from("expenses").select("*")
      .gte("expense_date", from).lte("expense_date", to).order("expense_date", { ascending: false }).order("created_at", { ascending: false }).range(a, b)),
  });
}

/** Payslips whose pay period ends between two dates (that month's payroll). */
export function usePayslips(from: string, to: string) {
  return useQuery({
    queryKey: ["fp-payslips", from, to],
    queryFn: () => all<PayslipRow>((a, b) => supabase.from("payslips").select("id, payslip_number, staff_id, staff_snapshot, period_start, period_end, gross_pay, net_pay, total_deductions, paid, payment_date")
      .gte("period_end", from).lte("period_end", to).order("period_end").range(a, b)),
  });
}

export function useRecurring() {
  return useQuery({
    queryKey: ["fp-recurring"],
    queryFn: async () => {
      const { data, error } = await supabase.from("recurring_expenses").select("*").order("active", { ascending: false }).order("name");
      if (error) throw error;
      return (data ?? []) as RecurringExpense[];
    },
  });
}

/** Is a recurring bill due in this month (started, not ended, switched on)? */
export const billDueIn = (r: RecurringExpense, ym: string) => {
  const { from, to } = monthRange(ym);
  return r.active && r.starts_on <= to && (!r.ends_on || r.ends_on >= from);
};

export const sum = <T,>(rows: T[] | undefined, f: (r: T) => number | string | null | undefined) => (rows ?? []).reduce((s, r) => s + Number(f(r) ?? 0), 0);
