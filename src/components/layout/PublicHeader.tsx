import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useWebsiteSettings } from "@/pages/website/websiteShared";
import { LogoMark } from "./Logo";

export function PublicHeader({ subtitle }: { subtitle: string }) {
  // Once the public website is switched on, the application pages link back to it.
  const website = useWebsiteSettings().data;
  return (
    <header className="bg-gradient-to-r from-brand-900 via-brand-800 to-brand-700 text-white">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-4 px-5 py-6">
        <LogoMark className="h-20 w-20 shrink-0 shadow-lg ring-4" />
        <div className="flex-1">
          <div className="font-bold tracking-wide">CHRIST NURSING SOLUTION ACADEMY</div>
          <div className="text-sm text-gold-300">{subtitle}</div>
        </div>
        {website?.published && (
          <Link to="/home" className="inline-flex items-center gap-1 rounded-lg border border-white/40 px-3 py-2 text-sm font-semibold text-white hover:bg-white/10">
            <ArrowLeft className="h-4 w-4" /> Back to website
          </Link>
        )}
      </div>
    </header>
  );
}
