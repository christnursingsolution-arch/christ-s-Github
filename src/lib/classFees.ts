import type { LearnerGroup, Qualification } from "@/lib/types";

export interface Fees {
  registration_fee: number;
  course_fee: number;
  monthly_fee: number;
  monthly_payments: number | null;
}

const set = (v: unknown) => v !== null && v !== undefined && v !== "";

/** The fees that apply: the class / intake's own fees where it has them, otherwise the course's. */
export function classFees(q: Partial<Qualification> | null | undefined, g?: Partial<LearnerGroup> | null): Fees {
  return {
    registration_fee: Number(set(g?.registration_fee) ? g!.registration_fee : q?.registration_fee ?? 0),
    course_fee: Number(set(g?.course_fee) ? g!.course_fee : q?.course_fee ?? 0),
    monthly_fee: Number(set(g?.monthly_fee) ? g!.monthly_fee : q?.monthly_fee ?? 0),
    monthly_payments: set(g?.monthly_payments) ? Number(g!.monthly_payments) : q?.monthly_payments ? Number(q.monthly_payments) : null,
  };
}

export const hasClassFees = (g?: Partial<LearnerGroup> | null) =>
  Boolean(g && (set(g.registration_fee) || set(g.course_fee) || set(g.monthly_fee) || set(g.monthly_payments)));
