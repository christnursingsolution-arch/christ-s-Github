import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";

type Hit = { kind: "Learner" | "Application" | "Staff"; label: string; detail: string; to: string };

/** Top-bar search: learners, applications and staff in one box. Read-only – it only opens pages. */
export function GlobalSearch() {
  const { hasRole } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  // Phones: the search opens as a bar under the top bar.
  const [phone, setPhone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (phone) setTimeout(() => input.current?.focus(), 50); }, [phone]);

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const hits = useQuery({
    queryKey: ["global-search", term],
    enabled: term.length >= 2,
    queryFn: async () => {
      // Commas and brackets would break the search filter, so they are left out.
      const t = term.replace(/[,()%*]/g, " ").trim();
      const words = t.split(/\s+/).filter(Boolean);
      const like = (cols: string[]) => cols.map((c) => `${c}.ilike.%${words[0]}%`).join(",");
      const out: Hit[] = [];
      const second = (row: Record<string, unknown>, cols: string[]) =>
        words.slice(1).every((w) => cols.some((c) => String(row[c] ?? "").toLowerCase().includes(w.toLowerCase())));

      const st = await supabase.from("students").select("id, first_names, surname, student_number, id_number, email")
        .or(like(["first_names", "surname", "student_number", "id_number", "email"])).limit(12);
      for (const s of (st.data ?? []) as Record<string, string>[]) {
        if (!second(s, ["first_names", "surname", "student_number"])) continue;
        out.push({ kind: "Learner", label: `${s.first_names} ${s.surname}`, detail: s.student_number ?? "", to: `/students/${s.id}` });
      }
      if (hasRole("super_admin", "admin")) {
        const ap = await supabase.from("applications").select("id, first_names, surname, reference_number, email, status, student_id")
          .or(like(["first_names", "surname", "reference_number", "email", "id_number"])).order("created_at", { ascending: false }).limit(12);
        // Student numbers of the learners that enrolled applications became.
        const sids = [...new Set(((ap.data ?? []) as Record<string, string>[]).map((a) => a.student_id).filter(Boolean))];
        const sn = new Map<string, string>();
        if (sids.length) {
          const st = await supabase.from("students").select("id, student_number").in("id", sids);
          for (const r of (st.data ?? []) as Record<string, string>[]) sn.set(r.id, r.student_number);
        }
        for (const a of (ap.data ?? []) as Record<string, string>[]) {
          if (!second(a, ["first_names", "surname", "reference_number"])) continue;
          const num = a.student_id ? sn.get(a.student_id) : undefined;
          // An enrolled application is the same person as their learner file: show the learner only.
          if (num && out.some((o) => o.kind === "Learner" && o.detail === num)) continue;
          out.push({ kind: "Application", label: `${a.first_names} ${a.surname}`,
            detail: `${a.reference_number ?? ""} · ${num ? `enrolled – learner ${num}` : String(a.status ?? "").replace(/_/g, " ")}`, to: `/admissions/${a.id}` });
        }
      }
      if (hasRole("super_admin")) {
        const sf = await supabase.from("staff_members").select("id, first_names, surname, job_title")
          .or(like(["first_names", "surname", "email", "job_title"])).limit(8);
        for (const s of (sf.data ?? []) as Record<string, string>[]) {
          if (!second(s, ["first_names", "surname", "job_title"])) continue;
          out.push({ kind: "Staff", label: `${s.first_names} ${s.surname}`, detail: s.job_title ?? "", to: `/facilitators/${s.id}` });
        }
      }
      return out;
    },
  });

  function go(h: Hit) {
    setOpen(false);
    setText("");
    setPhone(false);
    navigate(h.to);
  }

  const list = hits.data ?? [];
  return (
    <>
    <button type="button" onClick={() => setPhone((v) => !v)} className="rounded-lg p-2 text-brand-800 hover:bg-brand-50 md:hidden" aria-label="Search">
      {phone ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
    </button>
    <div ref={box} className={phone
      ? "fixed left-0 right-0 top-16 z-50 border-b border-slate-200 bg-white p-2 shadow-md md:relative md:top-auto md:block md:max-w-md md:flex-1 md:border-0 md:p-0 md:shadow-none"
      : "relative hidden max-w-md flex-1 md:block"}>
      <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={input}
        value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Enter" && list[0]) go(list[0]); if (e.key === "Escape") setOpen(false); }}
        placeholder={hasRole("super_admin") ? "Search learner, application, staff…" : hasRole("admin") ? "Search learner or application…" : "Search learner…"}
        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-400 focus:bg-white"
        aria-label="Search"
      />
      </div>
      {open && term.length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {hits.isLoading ? <div className="px-4 py-3 text-sm text-slate-500">Searching…</div>
            : !list.length ? <div className="px-4 py-3 text-sm text-slate-500">Nothing found for “{term}”.</div>
            : list.map((h) => (
              <button key={h.kind + h.to} onClick={() => go(h)} className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-brand-50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-800">{h.label}</span>
                  <span className="block truncate text-xs text-slate-500">{h.detail}</span>
                </span>
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">{h.kind}</span>
              </button>
            ))}
        </div>
      )}
    </div>
    </>
  );
}
