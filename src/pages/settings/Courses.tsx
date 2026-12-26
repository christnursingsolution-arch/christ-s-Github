import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Check, Pencil, Plus } from "lucide-react";
import { Badge, Button, Card, CardHeader, Spinner } from "@/components/ui";
import { WhatYouCanDo } from "@/components/WhatYouCanDo";
import { useGroups, useQualifications } from "@/hooks/useReferenceData";
import { supabase } from "@/lib/supabase";
import { cn, formatDate, formatRand } from "@/lib/utils";
import Qualifications from "./Qualifications";

/** Courses & fees: one course list for the whole system, with what is still needed before a course can open. */
export default function Courses() {
  const quals = useQualifications();
  const groups = useGroups();
  const [editId, setEditId] = useState<string | null>(null);

  const extra = useQuery({
    queryKey: ["courses-overview"],
    queryFn: async () => {
      const [acc, mods, web] = await Promise.all([
        supabase.from("qualification_accreditations").select("qualification_id, accreditation_number, expiry_date, letter_path"),
        supabase.from("modules").select("qualification_id, module_type").eq("is_active", true),
        supabase.from("website_courses").select("qualification_id, published"),
      ]);
      return {
        acc: (acc.data ?? []) as { qualification_id: string; accreditation_number: string | null; expiry_date: string | null; letter_path: string | null }[],
        mods: (mods.data ?? []) as { qualification_id: string; module_type: string }[],
        web: (web.error ? [] : web.data ?? []) as { qualification_id: string | null; published: boolean }[],
      };
    },
  });

  const rows = (quals.data ?? []).map((q) => {
    const a = extra.data?.acc.find((x) => x.qualification_id === q.id);
    const mods = extra.data?.mods.filter((m) => m.qualification_id === q.id) ?? [];
    const theory = mods.filter((m) => m.module_type === "knowledge").length;
    const practical = mods.filter((m) => m.module_type === "practical").length;
    const work = mods.filter((m) => m.module_type === "work_experience").length;
    const live = extra.data?.web.some((w) => w.qualification_id === q.id && w.published) ?? false;
    const classes = (groups.data ?? []).filter((g) => g.qualification_id === q.id && g.is_active);
    const steps = [
      Number(q.course_fee) > 0 || Number(q.monthly_fee) > 0,
      q.course_type === "cpd" || Boolean(a?.accreditation_number && a?.letter_path),
      theory + practical + work > 0,
      classes.length > 0 && classes.every((g) => g.facilitator_id),
      live,
    ];
    return { q, a, theory, practical, work, live, classes, steps };
  });

  const STEPS = ["Fee and payment plan set", "Accreditation number and letter uploaded", "Theory and practical parts captured", "Facilitator allocated to each class", "Then switch it on on the website"];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-gold-600">CNS-IMS · Settings · Courses &amp; fees</div>
          <h1 className="mt-0.5 text-2xl font-bold text-brand-900">Courses &amp; fees</h1>
          <p className="text-sm text-slate-500">One course list for the whole system.</p>
        </div>
        <Button variant="gold" onClick={() => setEditId("new")}><Plus className="h-4 w-4" /> Add course</Button>
      </div>

      <div className="grid gap-6 2xl:grid-cols-3">
        <div className="space-y-6 2xl:col-span-2">
          <Card>
            {quals.isLoading || extra.isLoading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <tr><th className="px-5 py-3">Course</th><th className="px-3 py-3">Fee &amp; plan</th><th className="whitespace-nowrap px-3 py-3">Accreditation</th><th className="px-3 py-3">Curriculum</th><th className="px-3 py-3">Website</th><th className="px-5 py-3" /></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map(({ q, a, theory, practical, work, live, steps }) => (
                      <tr key={q.id} className={cn(!q.is_active && "opacity-60")}>
                        <td className="min-w-[13rem] px-5 py-3">
                          <div className="font-semibold text-slate-800">{q.title}</div>
                          <div className="text-xs text-slate-500">{q.course_type === "cpd" ? "CPD skills programme" : "Occupational qualification"}{!q.is_active && " · closed"}</div>
                          <div className="mt-1 flex gap-0.5" title={`${steps.filter(Boolean).length} of 5 ready`}>
                            {steps.map((ok, i) => <span key={i} className={cn("h-1.5 w-5 rounded-full", ok ? "bg-brand-500" : "bg-slate-200")} />)}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-slate-700">
                          {Number(q.course_fee) > 0 ? formatRand(q.course_fee) : <Badge tone="red">Not set</Badge>}
                          {Number(q.monthly_fee) > 0 && <div className="text-xs text-slate-500">or {formatRand(q.monthly_fee)} × {q.monthly_payments ?? "?"}</div>}
                          {Number(q.registration_fee) > 0 && <div className="text-xs text-slate-500">+ {formatRand(q.registration_fee)} registration</div>}
                        </td>
                        <td className="px-3 py-3">
                          {q.course_type === "cpd" ? <span className="text-xs text-slate-500">Not needed (CPD skills)</span> : a?.accreditation_number ? <span className="text-slate-700">{a.accreditation_number}</span> : <Badge tone="red">Missing</Badge>}
                          {a?.expiry_date && <div className="text-xs text-slate-500">expires {formatDate(a.expiry_date)}</div>}
                          {q.course_type !== "cpd" && a?.accreditation_number && !a.letter_path && <div><Badge tone="gold">Letter not uploaded</Badge></div>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <Badge tone={theory + practical + work ? "green" : "red"}>
                            {q.course_type === "cpd" ? `${theory} theory · ${practical} practical` : `KM ${theory} · PM ${practical} · WM ${work}`}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">{live ? <Badge tone="green">Live</Badge> : <Badge tone="slate">Not live</Badge>}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right"><Button size="sm" variant="outline" onClick={() => setEditId(q.id)}><Pencil className="h-3.5 w-3.5" /> Edit</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Change a course here once, and it updates in:" description="These screens pick the course from this list and never retype it." />
            <div className="grid gap-2 px-5 pb-5 sm:grid-cols-3">
              {[["Website programmes", "/website"], ["Admissions form", "/admissions"], ["Curriculum", "/academics"], ["QCTO accredited courses", "/qcto"], ["Finance plans", "/finance"], ["Classes & intakes", "/settings"]].map(([l, to]) => (
                <Link key={l} to={to} className="rounded-lg bg-gold-100 px-3 py-3 text-center text-sm font-semibold text-brand-900 hover:bg-gold-200">{l}</Link>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Course is ready to open when…" description="The five little bars next to each course show how far it is." />
            <div className="grid gap-2 px-5 pb-5 sm:grid-cols-3">
              {STEPS.map((t, i) => (
                <div key={t} className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">{i + 1}</span>{t}
                </div>
              ))}
            </div>
          </Card>

          <div>
            <h2 className="mb-3 text-lg font-bold text-brand-900">Course details</h2>
            <Qualifications editId={editId} onEditOpened={() => setEditId(null)} />
          </div>
        </div>
        <div>
          <WhatYouCanDo
            can={["Add, rename or close a course", "Set the fee and payment plan", "Capture the accreditation number (letter and expiry on QCTO Compliance)", "Open the curriculum (theory and practical parts)", "See whether each class has a facilitator", "See whether the course is on the website"]}
            joined={["Courses & fees", "Curriculum list", "Website programmes", "QCTO course list"]}
            separate={["QCTO: academy documents", "Calendar: when it is taught"]} />
          <p className="mt-3 flex items-center gap-1.5 px-1 text-xs text-slate-500"><Check className="h-3.5 w-3.5" /> The same list is still in System Settings → Courses &amp; fees.</p>
        </div>
      </div>
    </div>
  );
}
