import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("h-10 w-10", className)} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#0B4D2C" />
      <rect x="3" y="3" width="58" height="58" rx="11" fill="none" stroke="#F2C230" strokeWidth="2" />
      <path d="M28 14h8v14h14v8H36v14h-8V36H14v-8h14z" fill="#F2C230" />
    </svg>
  );
}

export function Logo({ collapsed = false, light = true }: { collapsed?: boolean; light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark className="shrink-0" />
      {!collapsed && (
        <div className="leading-tight">
          <div className={cn("text-sm font-bold tracking-wide", light ? "text-white" : "text-brand-900")}>CHRIST NURSING</div>
          <div className={cn("text-xs font-semibold tracking-[0.2em]", light ? "text-gold-400" : "text-gold-600")}>SOLUTION</div>
        </div>
      )}
    </div>
  );
}
