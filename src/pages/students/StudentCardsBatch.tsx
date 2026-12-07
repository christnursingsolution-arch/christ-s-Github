import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, IdCard, Printer } from "lucide-react";
import { Alert, Button, Card, EmptyState, Field, PageHeader, Select, Spinner } from "@/components/ui";
import { CardBack, CardFront, cardDataFor, loadPhotos } from "@/components/StudentCard";
import { useGroups, useInstitutionSettings, useQualifications } from "@/hooks/useReferenceData";
import { usePrintLog } from "@/lib/activity";
import { supabase } from "@/lib/supabase";
import type { Student } from "@/lib/types";
import { friendlyError, fullName } from "@/lib/utils";
import { PrintStyle, type PrintMode } from "./StudentCardPage";

/** Print the student cards of a whole class at once. */
export default function StudentCardsBatch() {
  const [params, setParams] = useSearchParams();
  const groupId = params.get("group") ?? "";
  const quals = useQualifications();
  const groups = useGroups();
  const settings = useInstitutionSettings();
  const [mode, setMode] = useState<PrintMode>("a4");
  const [backs, setBacks] = useState(true);

  const students = useQuery({
    queryKey: ["card-batch", groupId],
    enabled: Boolean(groupId),
    queryFn: async () => {
      const { data, error } = await supabase.from("students").select("*").eq("group_id", groupId).eq("status", "active").order("surname");
      if (error) throw error;
      return data as Student[];
    },
  });
  const list = useMemo(() => students.data ?? [], [students.data]);
  const photos = useQuery({
    queryKey: ["card-batch-photos", groupId, list.map((s) => s.photo_path).join()],
    enabled: list.length > 0,
    queryFn: () => loadPhotos(list.map((s) => s.photo_path ?? "")),
  });

  const group = groups.data?.find((g) => g.id === groupId);
  usePrintLog(group && list.length ? { type: "student_card", id: group.id, label: `Class cards – ${group.name} (${list.length} learners)` } : null);

  const missingPhotos = list.filter((s) => !s.photo_path);
  const ready = !photos.isLoading;

  return (
    <div>
      <PrintStyle mode={mode} />
      <div className="print:hidden">
        <PageHeader
          title="Print student cards"
          description="All active learners of a class, ready to print and cut out (or for a card printer)."
          actions={<Link to="/students"><Button variant="outline"><ArrowLeft className="h-4 w-4" /> Learners</Button></Link>}
        />
        <Card className="mb-6">
          <div className="grid gap-4 p-5 md:grid-cols-[1fr_1fr_auto_auto] md:items-end">
            <Field label="Class">
              <Select value={groupId} onChange={(e) => setParams(e.target.value ? { group: e.target.value } : {})}>
                <option value="">Choose a class…</option>
                {(groups.data ?? []).filter((g) => g.is_active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            <Field label="Printing on">
              <Select value={mode} onChange={(e) => setMode(e.target.value as PrintMode)}>
                <option value="a4">A4 paper (cut out, then laminate)</option>
                <option value="card">Card printer (PVC card)</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-700" checked={backs} onChange={(e) => setBacks(e.target.checked)} /> Include backs</label>
            <Button variant="gold" disabled={!list.length || !ready} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print {list.length || ""} cards</Button>
          </div>
        </Card>
        {students.error && <Alert>{friendlyError(students.error)}</Alert>}
        {list.length > 0 && list[0].card_token === undefined && <Alert tone="gold">Student cards are not set up yet. Run migration 032 in Supabase (see the README).</Alert>}
        {missingPhotos.length > 0 && (
          <div className="mb-4"><Alert tone="gold">No photograph yet for: {missingPhotos.map((s) => fullName(s)).join(", ")}. Upload them on each learner file first so the faces show on the cards.</Alert></div>
        )}
      </div>

      {!groupId ? (
        <Card><EmptyState icon={<IdCard className="h-6 w-6" />} title="Choose a class" description="The cards of all active learners in that class appear here." /></Card>
      ) : students.isLoading || !ready ? <Spinner label="Preparing the cards…" /> : !list.length ? (
        <Card><EmptyState icon={<IdCard className="h-6 w-6" />} title="No active learners in this class" /></Card>
      ) : (
        <div className="card-sheet flex flex-wrap gap-4 print:gap-[4mm]">
          {list.map((s) => {
            const data = cardDataFor(s, quals.data, groups.data, s.photo_path ? photos.data?.[s.photo_path] ?? null : null, settings.data);
            return backs
              ? [<CardFront key={s.id + "f"} data={data} />, <CardBack key={s.id + "b"} data={data} />]
              : <CardFront key={s.id} data={data} />;
          })}
        </div>
      )}
    </div>
  );
}
