import { LogoMark } from "./Logo";

export function PublicHeader({ subtitle }: { subtitle: string }) {
  return (
    <header className="bg-gradient-to-r from-brand-900 via-brand-800 to-brand-700 text-white">
      <div className="mx-auto flex max-w-3xl items-center gap-4 px-5 py-6">
        <LogoMark className="h-20 w-20 shrink-0 shadow-lg ring-4" />
        <div>
          <div className="font-bold tracking-wide">CHRIST NURSING SOLUTION ACADEMY</div>
          <div className="text-sm text-gold-300">{subtitle}</div>
        </div>
      </div>
    </header>
  );
}
