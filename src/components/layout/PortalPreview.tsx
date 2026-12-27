import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Eye, FlaskConical, X } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { useAuth, type Preview } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { useFacilitators } from "@/hooks/useReferenceData";

/** Management only: open the Admin Portal, or a learner's Student Portal, to see what they see. */
export function PortalPreviewMenu() {
  const { realRoles, preview, setPreview } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickingFac, setPickingFac] = useState(false);
  const facilitators = useFacilitators();
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setPicking(false); setPickingFac(false); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const t = search.trim();
  const learners = useQuery({
    queryKey: ["portal-preview-learners", t],
    enabled: picking && t.length >= 2,
    queryFn: async () => {
      const like = `%${t.replace(/[%_,()]/g, " ")}%`;
      const { data } = await supabase.from("students").select("id, first_names, surname, student_number, user_id")
        .or(`first_names.ilike.${like},surname.ilike.${like},student_number.ilike.${like}`).order("surname").limit(10);
      return (data ?? []) as { id: string; first_names: string; surname: string; student_number: string; user_id: string | null }[];
    },
  });
  if (!realRoles.includes("super_admin")) return null;

  function go(p: Preview | null) {
    setPreview(p);
    setOpen(false); setPicking(false); setPickingFac(false); setSearch("");
    void queryClient.invalidateQueries();
    navigate(p?.portal === "student" ? "/my-file" : "/");
  }

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" variant="outline" onClick={() => setOpen(!open)} title="See the Admin, Facilitator or Student Portal">
        <Eye className="h-4 w-4" /> <span className="hidden md:inline">View portal</span> <ChevronDown className="h-3 w-3" />
      </Button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <div className="px-2 pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Only Management can do this</div>
          <MenuItem active={!preview} onClick={() => go(null)} title="Management Portal" about="Your own portal." />
          <MenuItem active={preview?.portal === "admin"} onClick={() => go({ portal: "admin" })} title="Admin Portal" about="What administrators see. You keep your Management rights." />
          <MenuItem active={preview?.portal === "facilitator"} onClick={() => { setPickingFac(true); setPicking(false); }} title="Facilitator Portal…"
            about={preview?.portal === "facilitator" ? `Now: ${preview.name}` : "Choose a facilitator and see exactly what they see – only their learners and classes. Test mode lets you try things."} />
          {pickingFac && (
            <div className="mt-1 max-h-64 space-y-1 overflow-y-auto border-t border-slate-100 p-2">
              {facilitators.isLoading ? <p className="px-1 text-xs text-slate-500">Loading…</p>
                : !(facilitators.data ?? []).length ? <p className="px-1 text-xs text-slate-500">No one has the Facilitator role yet (Settings → Users &amp; roles).</p>
                : (facilitators.data ?? []).map((f) => (
                  <button key={f.id} className="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-brand-50"
                    onClick={() => go({ portal: "facilitator", userId: f.id, name: f.full_name || f.email || "Facilitator" })}>
                    {f.full_name || f.email}
                  </button>
                ))}
            </div>
          )}
          <MenuItem active={preview?.portal === "student"} onClick={() => { setPicking(true); setPickingFac(false); }} title="Student Portal…"
            about={preview?.portal === "student" ? `Now: ${preview.studentName}` : "Choose a learner and see their portal (look only)."} />
          {picking && (
            <div className="mt-1 space-y-1 border-t border-slate-100 p-2">
              <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Learner name or student number" />
              {t.length >= 2 && !learners.isLoading && !(learners.data ?? []).length && <p className="px-1 text-xs text-slate-500">No learner found.</p>}
              {(learners.data ?? []).map((l) => (
                <button key={l.id} className="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-brand-50"
                  onClick={() => go({ portal: "student", studentId: l.id, studentName: `${l.first_names} ${l.surname} (${l.student_number})` })}>
                  {l.first_names} {l.surname} <span className="text-slate-500">· {l.student_number}</span>
                  {!l.user_id && <span className="block text-xs text-amber-700">Has no login yet – this is what they will see once they do.</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({ active, onClick, title, about }: { active: boolean; onClick: () => void; title: string; about: string }) {
  return (
    <button onClick={onClick} className={"block w-full rounded-lg px-2 py-2 text-left " + (active ? "bg-brand-50" : "hover:bg-slate-50")}>
      <div className="text-sm font-medium text-slate-800">{active ? "● " : ""}{title}</div>
      <div className="text-xs text-slate-500">{about}</div>
    </button>
  );
}

/** The bar across the top while Management is looking at another portal. */
export function PortalPreviewBanner() {
  const { preview, setPreview } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  if (!preview) return null;
  return (
    <div className={"flex flex-wrap items-center justify-between gap-2 px-4 " + (preview.portal === "facilitator" && preview.testing ? "bg-red-200" : "bg-gold-400") + " py-2 text-sm font-medium text-brand-950 print:hidden sm:px-6"}>
      <span className="flex items-center gap-2">
        <Eye className="h-4 w-4" />
        {preview.portal === "admin"
          ? "You are viewing the Admin Portal (as Management – everything you do still counts)."
          : preview.portal === "facilitator"
            ? preview.testing
              ? `TEST MODE in the Facilitator Portal of ${preview.name}: what you change here is real (saved under your name). Emails and SMS are not sent.`
              : `You are viewing the Facilitator Portal of ${preview.name} – exactly what they see. Look only.`
            : `You are viewing the Student Portal of ${preview.studentName}. Look only – nothing can be changed or sent here.`}
      </span>
      <div className="flex flex-wrap gap-2">
      {preview.portal === "facilitator" && (
        <button className={"flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold " + (preview.testing ? "bg-white text-brand-900 hover:bg-gold-50" : "bg-red-600 text-white hover:bg-red-700")}
          onClick={() => {
            if (!preview.testing && !confirm(`Test mode: you can try things in ${preview.name}'s portal, e.g. mark a register or enter marks.\n\nWhat you change is REAL and is saved under your name. Emails and SMS are not sent.\n\nSwitch test mode on?`)) return;
            setPreview({ ...preview, testing: !preview.testing });
            void queryClient.invalidateQueries();
          }}>
          <FlaskConical className="h-3 w-3" /> {preview.testing ? "Stop testing (look only)" : "Test mode"}
        </button>
      )}
      <button className="flex items-center gap-1 rounded-lg bg-brand-900 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-800"
        onClick={() => { setPreview(null); void queryClient.invalidateQueries(); navigate("/"); }}>
        <X className="h-3 w-3" /> Back to Management
      </button>
      </div>
    </div>
  );
}
