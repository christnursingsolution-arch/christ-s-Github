/**
 * Pasting text copied from Word, an email or a web page: bold words stay bold.
 * They are kept as **bold** in the box, and the emails show them in bold (the SMS leaves the ** out).
 */
const BLOCK = /^(P|DIV|LI|TR|H[1-6]|BLOCKQUOTE|UL|OL|TABLE|SECTION|ARTICLE)$/;

function isBold(el: HTMLElement) {
  const w = el.style?.fontWeight;
  if (w === "normal" || w === "400" || w === "lighter") return false; // e.g. Google Docs wraps everything in <b style="font-weight:normal">
  if (el.tagName === "B" || el.tagName === "STRONG") return true;
  return w === "bold" || w === "bolder" || (Number(w) >= 600);
}

function walk(node: Node, out: string[], inBold: boolean) {
  if (node.nodeType === Node.TEXT_NODE) { out.push((node.textContent ?? "").replace(/\s+/g, " ")); return; }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  if (el.tagName === "STYLE" || el.tagName === "SCRIPT" || el.tagName === "META" || el.tagName === "TITLE") return;
  if (el.tagName === "BR") { out.push("\n"); return; }
  const block = BLOCK.test(el.tagName);
  const bold = !inBold && isBold(el);
  if (block) out.push("\n");
  if (el.tagName === "LI") out.push("• ");
  const inner: string[] = [];
  el.childNodes.forEach((c) => walk(c, inner, inBold || bold));
  let text = inner.join("");
  if (bold && text.trim()) {
    const lead = text.match(/^\s*/)![0], trail = text.match(/\s*$/)![0];
    text = `${lead}**${text.trim()}**${trail}`;
  }
  out.push(text);
  if (block) out.push("\n");
}

/** The pasted HTML as text with **bold**, or null when nothing in it is bold. */
export function htmlToBoldText(html: string): string | null {
  if (!/<(b|strong)\b|font-weight\s*:\s*(bold|[6-9]00)/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];
  doc.body.childNodes.forEach((c) => walk(c, out, false));
  const text = out.join("").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/\*\*\*\*/g, "").trim();
  return text.includes("**") ? text : null;
}

/** onPaste for a <textarea>: keeps bold. Inserts like a normal paste (undo works, React sees the change). */
export function pasteKeepingBold(e: React.ClipboardEvent<HTMLTextAreaElement>) {
  const html = e.clipboardData?.getData("text/html");
  if (!html) return;
  const text = htmlToBoldText(html);
  if (!text) return;
  e.preventDefault();
  if (!document.execCommand("insertText", false, text)) {
    const t = e.currentTarget;
    const v = t.value.slice(0, t.selectionStart) + text + t.value.slice(t.selectionEnd);
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(t, v);
    t.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
