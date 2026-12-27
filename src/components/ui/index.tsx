import { pasteKeepingBold } from "@/lib/pasteBold";
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ChangeEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { CalendarDays, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "gold" | "outline" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-brand-800 text-white hover:bg-brand-700 focus-visible:ring-brand-500",
  gold: "bg-gold-400 text-brand-950 hover:bg-gold-300 focus-visible:ring-gold-500",
  outline: "border border-slate-300 bg-white text-slate-700 hover:bg-brand-50 hover:border-brand-300",
  ghost: "text-slate-600 hover:bg-brand-50 hover:text-brand-800",
  danger: "bg-red-600 text-white hover:bg-red-700",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean }
>(({ className, variant = "primary", size = "md", loading, disabled, children, ...props }, ref) => (
  <button
    ref={ref}
    disabled={disabled || loading}
    className={cn(
      "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
      size === "sm" ? "h-8 px-3 text-sm" : "h-10 px-4 text-sm",
      variants[variant],
      className,
    )}
    {...props}
  >
    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
    {children}
  </button>
));
Button.displayName = "Button";

/** Full width unless the caller gives its own width (e.g. "w-32", "w-auto"). */
const width = (className?: string) => (className && /(^|\s)w-/.test(className) ? "" : "w-full");

const fieldBase =
  "rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:bg-slate-50";

/**
 * Names and addresses: a capital at the start of every name, the rest small letters.
 * "tHANDI mary-JANE" -> "Thandi Mary-Jane", "12 main ROAD" -> "12 Main Road".
 */
export function nameCase(value: string) {
  return value.toLowerCase().replace(/(^|[\s\-'’.(/])(\p{L})/gu, (_m, before: string, letter: string) => before + letter.toUpperCase());
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { capitalize?: boolean }>(({ className, capitalize, onChange, ...props }, ref) => props.type === "date" ? (
  <DateInput ref={ref} className={className} onChange={onChange} {...props} />
) : (
  <input ref={ref} className={cn(fieldBase, width(className), "h-10", className)} {...props}
    autoCapitalize={capitalize ? "words" : props.autoCapitalize}
    onChange={capitalize && onChange ? (e) => {
      // Fix the letters as the person types; the cursor stays where it was.
      const el = e.target;
      const fixed = nameCase(el.value);
      if (fixed !== el.value) {
        const [start, end] = [el.selectionStart, el.selectionEnd];
        el.value = fixed;
        if (start !== null && end !== null) { try { el.setSelectionRange(start, end); } catch { /* not a text box */ } }
      }
      onChange(e);
    } : onChange} />
));
Input.displayName = "Input";

/** "2026-08-07" -> "07/08/2026" */
export function isoToDmy(iso: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** "7/8/2026", "07-08-2026", "07.08.2026" or "07082026" -> "2026-08-07"; null when it is not a real date. */
export function dmyToIso(text: string) {
  const t = text.trim();
  const m = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1900 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Date box that always reads day/month/year (dd/mm/yyyy), whatever the computer's or phone's language.
 * Type the date, or press the calendar to pick it. The value stays "yyyy-mm-dd" for the rest of the system.
 */
const DateInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, value, defaultValue, onChange, min, max, required, disabled, id, name, title, autoFocus, onBlur }, ref) => {
  const iso = String(value ?? defaultValue ?? "");
  const [text, setText] = useState(isoToDmy(iso));
  const picker = useRef<HTMLInputElement>(null);
  // A new value from outside (e.g. the form was reset) shows in the box.
  useEffect(() => {
    setText((t) => (dmyToIso(t) === (iso || null) || (!iso && !t) ? t : isoToDmy(iso)));
  }, [iso]);

  const emit = (v: string) => {
    if (!onChange) return;
    const target = { value: v, name: name ?? "", type: "date" } as unknown as HTMLInputElement;
    onChange({ target, currentTarget: target } as ChangeEvent<HTMLInputElement>);
  };

  function typed(e: ChangeEvent<HTMLInputElement>) {
    let t = e.target.value.replace(/[^\d/.\-]/g, "");
    // Add the slashes while typing digits: 07 -> 07/, 07/08 -> 07/08/.
    const adding = t.length > text.length;
    if (adding && /^\d{2}$/.test(t)) t += "/";
    else if (adding && /^\d{1,2}\/\d{2}$/.test(t)) t += "/";
    t = t.slice(0, 10);
    setText(t);
    const v = dmyToIso(t);
    if (v) emit(v);
    else if (t === "") emit("");
  }

  const bad = text !== "" && !dmyToIso(text);
  const outside = !bad && dmyToIso(text) && ((min && dmyToIso(text)! < String(min)) || (max && dmyToIso(text)! > String(max)));

  return (
    <span className={cn("relative inline-block", width(className), className)}>
      <input ref={ref} id={id} name={name} title={title} autoFocus={autoFocus} disabled={disabled} required={required}
        inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" maxLength={10}
        pattern="\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4}"
        className={cn(fieldBase, "h-10 w-full pr-10", (bad || outside) && "border-red-400 focus:border-red-500 focus:ring-red-100")}
        value={text} onChange={typed}
        onBlur={(e) => {
          // Tidy "7/8/2026" into "07/08/2026".
          const v = dmyToIso(text);
          if (v) setText(isoToDmy(v));
          onBlur?.(e);
        }} />
      <span className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500">
        <CalendarDays className="pointer-events-none h-4 w-4" />
        {/* The phone's or computer's own calendar, invisible on top of the icon. */}
        <input ref={picker} type="date" tabIndex={-1} aria-label="Choose the date on a calendar" disabled={disabled}
          min={min} max={max} value={dmyToIso(text) ?? ""}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          onClick={() => { try { picker.current?.showPicker?.(); } catch { /* the browser opens it itself */ } }}
          onChange={(e) => { const v = e.target.value; setText(isoToDmy(v)); emit(v); }} />
      </span>
    </span>
  );
});
DateInput.displayName = "DateInput";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldBase, width(className), "h-10", className)} {...props} />
));
Select.displayName = "Select";

/** Text box. Pasted bold text stays bold (as **bold**; emails show it in bold). */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, onPaste, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBase, width(className), "min-h-[88px] py-2", className)}
    onPaste={(e) => { onPaste?.(e); if (!e.defaultPrevented) pasteKeepingBold(e); }} {...props} />
));
Textarea.displayName = "Textarea";

export function Field({ label, required, hint, children, className }: { label: string; required?: boolean; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="text-sm font-medium text-slate-700">
        {label} {required && <span className="text-red-600">*</span>}
      </span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>{children}</div>;
}

export function CardHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div>
        <h2 className="font-semibold text-brand-900">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

const badgeTones = {
  green: "bg-brand-100 text-brand-800 ring-brand-200",
  gold: "bg-gold-100 text-gold-700 ring-gold-200",
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200",
} as const;
export type BadgeTone = keyof typeof badgeTones;

export function Badge({ tone = "slate", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", badgeTones[tone])}>{children}</span>;
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin text-brand-600" /> {label}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-3 rounded-full bg-brand-50 p-3 text-brand-700">{icon}</div>}
      <h3 className="font-semibold text-slate-800">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({ tone = "red", children }: { tone?: "red" | "gold" | "green"; children: ReactNode }) {
  const tones = {
    red: "border-red-200 bg-red-50 text-red-800",
    gold: "border-gold-300 bg-gold-100 text-gold-700",
    green: "border-brand-200 bg-brand-50 text-brand-800",
  };
  return <div className={cn("rounded-lg border px-4 py-3 text-sm", tones[tone])}>{children}</div>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-brand-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
