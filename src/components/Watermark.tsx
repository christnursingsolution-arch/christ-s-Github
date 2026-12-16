/**
 * The academy logo in light grey, large and centred behind the text of letters,
 * invoices, quotations and forms. Put it as the first child of the page and give
 * the page `relative isolate` so it stays behind the text. When printing it is
 * repeated in the middle of every page.
 */
export function Watermark({ className = "" }: { className?: string }) {
  return (
    <img src="/letters/watermark-grey.png" alt="" aria-hidden="true"
      className={`pointer-events-none absolute left-1/2 top-1/2 -z-10 w-[74%] max-w-[150mm] -translate-x-1/2 -translate-y-1/2 select-none opacity-[0.22] print:fixed ${className}`} />
  );
}
