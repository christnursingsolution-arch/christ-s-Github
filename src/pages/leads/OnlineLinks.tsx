import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Download, ExternalLink, X } from "lucide-react";
import { Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { publicLink } from "@/lib/portalHost";

const PLATFORMS: { src: string; name: string; where: string }[] = [
  { src: "facebook", name: "Facebook", where: "Page button (“Sign up”), posts, adverts and the About section" },
  { src: "instagram", name: "Instagram", where: "Link in bio, stories (link sticker) and adverts" },
  { src: "tiktok", name: "TikTok", where: "Link in bio and video captions" },
  { src: "google", name: "Google", where: "Google Business Profile (website button) and Google Ads" },
  { src: "whatsapp", name: "WhatsApp", where: "WhatsApp status, broadcast lists and the business profile" },
  { src: "youtube", name: "YouTube", where: "Video descriptions and channel links" },
  { src: "linkedin", name: "LinkedIn", where: "Company page and posts" },
  { src: "website", name: "Website", where: "Buttons on your own website" },
  { src: "poster", name: "Posters & flyers", where: "Print the QR code – people scan it with their phone camera" },
  { src: "radio", name: "Radio", where: "Read out on air, or send by SMS to listeners" },
];

/** One link (and QR code) per platform; every lead from it shows where it came from. */
export function OnlineLinks({ onClose }: { onClose: () => void }) {
  const [campaign, setCampaign] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const link = (src: string) => publicLink(`/enquire?src=${src}${campaign.trim() ? `&c=${encodeURIComponent(campaign.trim().toLowerCase().replace(/\s+/g, "-"))}` : ""}`);

  async function copy(src: string) {
    await navigator.clipboard.writeText(link(src));
    setCopied(src);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <Card className="mb-6 border-gold-300 p-5">
      <CardHeader title="Get leads from Facebook, Instagram, Google and more"
        description="Put these links on your pages, adverts and posters. People who want to study fill in their own details (with POPIA consent) and appear here as new leads, marked with where they came from."
        action={<Button size="sm" variant="ghost" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>} />
      <Field label="Advert / campaign name (optional)" hint="e.g. January intake – so you can see which advert worked" className="mb-4 max-w-md">
        <Input value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="January intake" />
      </Field>
      <ul className="divide-y divide-slate-100">
        {PLATFORMS.map((p) => (
          <li key={p.src} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="font-medium text-slate-900">{p.name}</div>
              <div className="text-xs text-slate-500">{p.where}</div>
              <div className="mt-1 truncate font-mono text-xs text-brand-700">{link(p.src)}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => copy(p.src)}>
                {copied === p.src ? <><Check className="h-4 w-4" /> Copied</> : <><Copy className="h-4 w-4" /> Copy link</>}
              </Button>
              <QrDownload url={link(p.src)} name={`enquiry-qr-${p.src}`} />
              <a href={link(p.src)} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost"><ExternalLink className="h-4 w-4" /> Try it</Button></a>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-slate-500">
        Facebook / Instagram “Lead form” adverts and Google Ads lead forms can also send their leads straight in here. That needs your Meta and Google
        advertising accounts, and is a separate setup step.
      </p>
    </Card>
  );
}

function QrDownload({ url, name }: { url: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 2, width: 600, color: { dark: "#0b3d0b", light: "#ffffff" } }).then(setSrc).catch(() => setSrc(null));
  }, [url]);
  if (!src) return null;
  return (
    <a href={src} download={`${name}.png`}><Button size="sm" variant="outline"><Download className="h-4 w-4" /> QR code</Button></a>
  );
}
