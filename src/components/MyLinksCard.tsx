import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Link2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Alert, Button, Card, CardHeader, Input, Spinner } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/utils";

interface UserLink {
  id: string;
  title: string;
  url: string;
  sort: number;
  created_at: string;
}

/** Turns what was typed into a link we can save: https://… or a page in CNS-IMS (/students). */
function cleanUrl(raw: string): string | null {
  let url = raw.trim();
  if (!url) return null;
  // A link to a page in this system, e.g. https://cns-ims.vercel.app/approvals -> /approvals
  if (url.startsWith(window.location.origin + "/")) url = url.slice(window.location.origin.length);
  if (url.startsWith("/")) return /\s/.test(url) ? null : url;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url) ? url : null;
}

const host = (url: string) => {
  if (url.startsWith("/")) return "CNS-IMS page";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};

/** Each person's own saved links, shown on the Dashboard. */
export function MyLinksCard() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<UserLink | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const links = useQuery({
    queryKey: ["my-links", session?.user.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data, error } = await supabase.from("user_links").select("*").order("sort").order("created_at");
      if (error) {
        if (/user_links/.test(error.message)) return null; // database update 051 not run yet
        throw error;
      }
      return data as UserLink[];
    },
  });

  function open(l: UserLink | "new") {
    setEditing(l);
    setTitle(l === "new" ? "" : l.title);
    setUrl(l === "new" ? "" : l.url);
    setError("");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const clean = cleanUrl(url);
    if (!title.trim()) return setError("Give the link a name.");
    if (!clean) return setError("That doesn't look like a web link. Example: www.example.co.za/page");
    setBusy(true);
    setError("");
    const row = { title: title.trim(), url: clean };
    const { error } = editing === "new" || !editing
      ? await supabase.from("user_links").insert({ ...row, sort: (links.data?.length ?? 0) } as never)
      : await supabase.from("user_links").update(row as never).eq("id", editing.id);
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setEditing(null);
    queryClient.invalidateQueries({ queryKey: ["my-links"] });
  }

  async function remove(l: UserLink) {
    if (!confirm(`Remove the link "${l.title}"?`)) return;
    const { error } = await supabase.from("user_links").delete().eq("id", l.id);
    if (error) return alert(friendlyError(error));
    queryClient.invalidateQueries({ queryKey: ["my-links"] });
  }

  const list = links.data ?? [];
  return (
    <Card>
      <CardHeader title="My links" description="Your own saved links – only you can see them."
        action={links.data !== null && !editing ? <Button size="sm" variant="outline" onClick={() => open("new")}><Plus className="h-4 w-4" /> Add link</Button> : undefined} />
      <div className="px-5 pb-4 pt-3">
        {links.data === null ? (
          <Alert tone="gold">Run database update 051 in Supabase to switch on saved links (see the README).</Alert>
        ) : links.isLoading ? <Spinner /> : links.error ? <Alert>{friendlyError(links.error)}</Alert> : (
          <>
            {editing && (
              <form onSubmit={save} className="mb-3 space-y-2 rounded-lg border border-brand-200 bg-brand-50 p-3">
                <Input autoFocus placeholder="Name, e.g. Supabase SQL editor" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
                <Input placeholder="Paste the link, e.g. https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
                {error && <Alert>{error}</Alert>}
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}><X className="h-4 w-4" /> Cancel</Button>
                  <Button type="submit" size="sm" loading={busy}>{editing === "new" ? "Save link" : "Save changes"}</Button>
                </div>
              </form>
            )}
            {!list.length && !editing ? (
              <button onClick={() => open("new")} className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 hover:border-brand-300 hover:bg-brand-50">
                <Link2 className="h-6 w-6 text-slate-400" />
                No saved links yet. Click to add your first one.
              </button>
            ) : (
              <ul className="divide-y divide-slate-100">
                {list.map((l) => {
                  const inner = (
                    <>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><Link2 className="h-4 w-4" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-800 group-hover:text-brand-700">{l.title}</span>
                        <span className="block truncate text-xs text-slate-500">{host(l.url)}</span>
                      </span>
                      {!l.url.startsWith("/") && <ExternalLink className="h-4 w-4 shrink-0 text-slate-400" />}
                    </>
                  );
                  return (
                    <li key={l.id} className="flex items-center gap-1 py-1.5">
                      {l.url.startsWith("/")
                        ? <Link to={l.url} className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 hover:bg-slate-50">{inner}</Link>
                        : <a href={l.url} target="_blank" rel="noopener noreferrer" className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 hover:bg-slate-50">{inner}</a>}
                      <button onClick={() => open(l)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="Edit" aria-label={`Edit ${l.title}`}><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => remove(l)} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Remove" aria-label={`Remove ${l.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
