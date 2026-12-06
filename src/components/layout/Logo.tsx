import { cn } from "@/lib/utils";

/** The official Christ Nursing Solution Academy logo, on a white disc so it reads on any background. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-2 ring-gold-400", className)}>
      <img src="/logo.png" alt="Christ Nursing Solution Academy logo" className="h-full w-full object-contain" />
    </span>
  );
}

export function Logo({ collapsed = false, light = true }: { collapsed?: boolean; light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <LogoMark className="h-11 w-11" />
      {!collapsed && (
        <div className="leading-tight">
          <div className={cn("text-[13px] font-bold tracking-wide", light ? "text-white" : "text-brand-900")}>CHRIST NURSING SOLUTION</div>
          <div className={cn("text-xs font-semibold tracking-[0.25em]", light ? "text-gold-400" : "text-gold-600")}>ACADEMY</div>
        </div>
      )}
    </div>
  );
}
