import { useState } from "react";
import { BookOpen, Building2, ClipboardSignature, FileText, Layers, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { cn } from "@/lib/utils";
import UsersRoles from "./UsersRoles";
import Qualifications from "./Qualifications";
import Groups from "./Groups";
import DocumentTypes from "./DocumentTypes";
import InstitutionSettingsTab from "./InstitutionSettingsTab";
import OnboardingTab from "./OnboardingTab";

const TABS = [
  { key: "users", label: "Users & roles", icon: ShieldCheck, el: <UsersRoles /> },
  { key: "institution", label: "Institution & banking", icon: Building2, el: <InstitutionSettingsTab /> },
  { key: "qualifications", label: "Courses & fees", icon: BookOpen, el: <Qualifications /> },
  { key: "groups", label: "Classes & intakes", icon: Layers, el: <Groups /> },
  { key: "onboarding", label: "New students", icon: ClipboardSignature, el: <OnboardingTab /> },
  { key: "documents", label: "Document types", icon: FileText, el: <DocumentTypes /> },
];

export default function Settings() {
  const [tab, setTab] = useState("users");
  return (
    <div>
      <PageHeader title="System Settings" description="Manage who can use CNS-IMS and how programmes are set up." />
      <div className="mb-6 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={cn("flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition",
              tab === t.key ? "bg-brand-800 text-white shadow" : "text-slate-600 hover:bg-brand-50")}>
            <t.icon className={cn("h-4 w-4", tab === t.key && "text-gold-400")} /> {t.label}
          </button>
        ))}
      </div>
      {TABS.find((t) => t.key === tab)?.el}
    </div>
  );
}
