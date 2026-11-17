import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle, BookOpen, CheckCircle2, Download, FileText, FileUp, Loader2, MessageSquareText,
  PenLine, Search, Trash2, Upload, X,
} from "lucide-react";
import { api } from "./platformApi";

/**
 * Fixera Knowledge Base (admin): the library of manuals and repair guidance the AI cites.
 * Tabs: Library · Add knowledge · Ask & test · Import / Export.
 */

const SERVICES: Array<[string, string]> = [
  ["general", "General (all services)"],
  ["plumbing", "Plumbing"], ["bathroom", "Bathroom"], ["kitchen", "Kitchen"], ["water_damage", "Water Damage"],
  ["electrical", "Electrical"], ["lighting", "Lighting"], ["smart_home_and_technology", "Smart Home & Technology"],
  ["hvac_and_heating_cooling", "HVAC & Heating/Cooling"], ["appliances", "Appliances"],
  ["carpentry", "Carpentry"], ["doors_and_hardware", "Doors & Hardware"], ["locks_and_security", "Locks & Security"],
  ["drywall_and_wall_repair", "Drywall & Wall Repair"], ["flooring", "Flooring"], ["painting", "Painting"],
  ["windows_and_glass", "Windows & Glass"], ["handyman", "Handyman"],
  ["roofing_and_gutters", "Roofing & Gutters"], ["siding", "Siding"], ["concrete_and_driveways", "Concrete & Driveways"],
  ["fences_and_gates", "Fences & Gates"], ["garage_and_garage_doors", "Garage & Garage Doors"],
  ["cleaning", "Cleaning"], ["landscaping", "Landscaping"], ["snow_removal", "Snow Removal"], ["pest_control", "Pest Control"],
  ["other", "Other"],
];
const serviceLabel = (key: string) => SERVICES.find(([k]) => k === key)?.[1] || key;

type Status = "draft" | "active" | "archived";
type Tab = "library" | "add" | "ask" | "move";

type LibraryEntry = {
  id: number; title: string; category: string; content_preview: string; content_length: number;
  tags: string[]; source: string | null; status: Status; brand: string | null; model_pattern: string | null;
  page_count: number | null; chunk_count: number; embedded_count: number; updated_at: string;
};
type Library = {
  ok?: boolean; message?: string; entries: LibraryEntry[];
  totals: { entries: number; active: number; chunks: number; embedded: number };
  vectorEnabled?: boolean; embeddingModel?: string; embeddingReady?: boolean;
};
type IngestResult = { ok: boolean; message?: string; entry?: { id: number; duplicate?: boolean; chunkCount?: number; embeddedCount?: number; embeddingFailed?: number; ocrFailedPages?: number[]; warnings?: string[]; extractionMethod?: string; page_count?: number | null } };
type QueueItem = { key: string; file: File; title: string; state: "waiting" | "working" | "done" | "duplicate" | "error"; note?: string };
type ImportSummary = { added: number; skippedDuplicates: number; failed: number; chunks: number; embeddingsReused: number; embeddingsCreated: number; embeddingsMissing: number };
type AskSource = { n: number; entryId: number | null; title: string; category: string | null; status?: string; pageNumber: number | null; modelNumber: string | null; signals: string[]; score: number | null; excerpt: string };
type AskResult = {
  ok: boolean; message?: string; answer: string | null; grounded: boolean; cited?: number[]; sources: AskSource[];
  hazard?: { level: string; reasons?: string[] }; error?: string | null; totalMs?: number; retrievalMs?: number; draftMatches?: number; coverage?: "full" | "partial" | "none";
};
type Toast = { kind: "ok" | "error"; text: string } | null;

const MAX_FILE_MB = 14; // JSON body limit is 20 MB and base64 adds ~37%
const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";
const btnPrimary = "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50";
const btnSecondary = "inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 text-sm font-semibold hover:bg-muted disabled:opacity-50";

const STATUS_STYLE: Record<Status, string> = {
  active: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
  draft: "bg-amber-500/15 text-amber-900 dark:text-amber-200",
  archived: "bg-muted text-muted-foreground",
};
const STATUS_LABEL: Record<Status, string> = { active: "Active", draft: "Draft", archived: "Archived" };
const SIGNAL_LABEL: Record<string, string> = { vector: "Meaning match", keyword_fts: "Keyword match", model_exact: "Exact model" };

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
const stripExt = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 160);
const tagList = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

function downloadJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`grid gap-1.5 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function ServiceSelect({ value, onChange, includeAny, label }: { value: string; onChange: (v: string) => void; includeAny?: boolean; label?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label || "Service"} className={input}>
      {includeAny ? <option value="">Any service</option> : null}
      {SERVICES.filter(([k]) => !includeAny || k !== "general").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  );
}

export default function AdminKnowledgeBase() {
  const [tab, setTab] = useState<Tab>("library");
  const [library, setLibrary] = useState<Library | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<Toast>(null);

  const say = useCallback((kind: "ok" | "error", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), kind === "ok" ? 5000 : 9000);
  }, []);

  const load = useCallback(async () => {
    const res = await api<Library>("/api/admin/fixera/knowledge/library");
    setLoading(false);
    if (res.ok === false || !res.entries) return say("error", res.message || "Could not load the knowledge base.");
    setLibrary(res);
  }, [say]);
  useEffect(() => { void load(); }, [load]);

  const totals = library?.totals;
  const notSearchable = totals ? totals.chunks - totals.embedded : 0;
  const drafts = library?.entries.filter((e) => e.status === "draft").length || 0;

  async function embedMissing() {
    const res = await api<{ ok: boolean; updated?: number; skipped?: boolean; message?: string }>("/api/admin/fixera/knowledge/backfill", { method: "POST", body: JSON.stringify({ limit: 500 }) });
    if (!res.ok) return say("error", res.message || "Could not process passages.");
    say("ok", res.skipped ? "The AI provider is not available, so passages could not be processed." : `${res.updated} passages are now searchable.`);
    await load();
  }

  const TABS: Array<{ id: Tab; label: string; icon: ReactNode; badge?: number }> = [
    { id: "library", label: "Library", icon: <BookOpen className="h-4 w-4" />, badge: drafts || undefined },
    { id: "add", label: "Add knowledge", icon: <FileUp className="h-4 w-4" /> },
    { id: "ask", label: "Ask & test", icon: <MessageSquareText className="h-4 w-4" /> },
    { id: "move", label: "Import / Export", icon: <Download className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Knowledge Base</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Manuals and repair guidance Fixera uses to answer homeowners. Only <span className="font-semibold text-foreground">Active</span> documents are used.
          </p>
        </div>
        <button type="button" onClick={() => setTab("add")} className={btnPrimary}><FileUp className="h-4 w-4" /> Add knowledge</button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Documents", value: totals?.entries, note: drafts ? `${drafts} waiting for review` : "All reviewed" },
          { label: "Used by the AI", value: totals?.active, note: "Active documents" },
          { label: "Passages", value: totals?.chunks, note: "Searchable pieces of text" },
          { label: "Search ready", value: totals ? `${totals.chunks ? Math.round((totals.embedded / totals.chunks) * 100) : 100}%` : undefined, note: notSearchable ? `${notSearchable} not processed` : "Everything processed" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs font-medium text-muted-foreground">{s.label}</p>
            <p className="mt-1 text-2xl font-bold">{loading ? <span className="inline-block h-7 w-10 animate-pulse rounded bg-muted" /> : s.value ?? "—"}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{s.note}</p>
          </div>
        ))}
      </div>

      {notSearchable > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" /> {notSearchable} passages are not searchable yet, so the AI cannot find them.</span>
          <button type="button" onClick={() => void embedMissing()} className={btnSecondary}>Process now</button>
        </div>
      ) : null}
      {library && !library.embeddingReady ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">The AI provider is not configured. New documents are saved but will not be searchable by meaning until it is.</div>
      ) : null}

      {/* Tabs */}
      <div role="tablist" aria-label="Knowledge base sections" className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.icon}{t.label}
            {t.badge ? <span className="rounded-full bg-amber-500/20 px-1.5 text-[11px] text-amber-900 dark:text-amber-200">{t.badge}</span> : null}
          </button>
        ))}
      </div>

      {tab === "library" ? <LibraryTab library={library} loading={loading} reload={load} say={say} goAdd={() => setTab("add")} /> : null}
      {tab === "add" ? <AddTab reload={load} say={say} goLibrary={() => setTab("library")} /> : null}
      {tab === "ask" ? <AskTab say={say} /> : null}
      {tab === "move" ? <MoveTab reload={load} say={say} /> : null}

      {toast ? (
        <div role="status" className={`fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-xl border px-4 py-3 text-sm shadow-lg ${toast.kind === "ok" ? "border-emerald-500/30 bg-card" : "border-destructive/40 bg-card"}`}>
          {toast.kind === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />}
          <span className="flex-1">{toast.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}><X className="h-4 w-4 text-muted-foreground" /></button>
        </div>
      ) : null}
    </div>
  );
}

/* ───────────────────────────── Library ───────────────────────────── */

function LibraryTab({ library, loading, reload, say, goAdd }: { library: Library | null; loading: boolean; reload: () => Promise<void>; say: (k: "ok" | "error", t: string) => void; goAdd: () => void }) {
  const [status, setStatus] = useState<"all" | Status>("all");
  const [service, setService] = useState("");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const entries = library?.entries || [];
  const count = (s: Status) => entries.filter((e) => e.status === s).length;
  const visible = useMemo(() => {
    const t = text.trim().toLowerCase();
    return entries.filter((e) => (status === "all" || e.status === status) && (!service || e.category === service) &&
      (!t || `${e.title} ${e.source || ""} ${e.brand || ""} ${e.model_pattern || ""} ${(e.tags || []).join(" ")}`.toLowerCase().includes(t)));
  }, [entries, status, service, text]);

  async function changeStatus(e: LibraryEntry, next: Status) {
    setBusy(e.id);
    const res = await api<{ ok: boolean; message?: string }>(`/api/admin/fixera/knowledge/${e.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
    setBusy(null);
    if (!res.ok) return say("error", res.message || "Could not change the status.");
    say("ok", next === "active" ? `"${e.title}" is now used by the AI.` : `"${e.title}" moved to ${STATUS_LABEL[next]}.`);
    await reload();
  }

  async function remove(e: LibraryEntry) {
    if (!window.confirm(`Delete "${e.title}"? The AI will stop using it. This cannot be undone.`)) return;
    setBusy(e.id);
    const res = await api<{ ok: boolean; message?: string }>(`/api/admin/fixera/knowledge/${e.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return say("error", res.message || "Could not delete.");
    say("ok", `Deleted "${e.title}".`);
    await reload();
  }

  if (!loading && !entries.length) {
    return (
      <div className="flex flex-col items-center rounded-xl border border-dashed border-border bg-card px-6 py-14 text-center">
        <BookOpen className="h-10 w-10 text-muted-foreground" />
        <h3 className="mt-3 text-base font-semibold">No knowledge yet</h3>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">Upload repair manuals or write short repair notes. Fixera will cite them when homeowners ask about the same problem or model.</p>
        <button type="button" onClick={goAdd} className={`${btnPrimary} mt-4`}><FileUp className="h-4 w-4" /> Add your first document</button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-border p-0.5">
          {(["all", "active", "draft", "archived"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setStatus(s)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${status === s ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}>
              {s === "all" ? `All (${entries.length})` : `${STATUS_LABEL[s]} (${count(s)})`}
            </button>
          ))}
        </div>
        <div className="w-full sm:w-56"><ServiceSelect value={service} onChange={setService} includeAny label="Filter by service" /></div>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title, brand, model or tag" aria-label="Search library" className={`${input} pl-9`} />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="hidden grid-cols-[minmax(0,1fr)_160px_110px_130px_190px] gap-3 border-b border-border bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground md:grid">
          <span>Document</span><span>Service</span><span>Status</span><span>Passages</span><span className="text-right">Actions</span>
        </div>
        {loading ? <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p> : null}
        {!loading && !visible.length ? <p className="px-4 py-6 text-sm text-muted-foreground">No documents match these filters.</p> : null}
        {visible.map((e) => (
          <div key={e.id} className="border-b border-border last:border-0">
            <div className="grid gap-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_160px_110px_130px_190px] md:items-center md:gap-3">
              <button type="button" onClick={() => setOpen(open === e.id ? null : e.id)} className="min-w-0 text-left" aria-expanded={open === e.id}>
                <span className="flex items-center gap-2 font-semibold"><FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{e.title}</span></span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {[e.brand && `${e.brand}${e.model_pattern ? ` ${e.model_pattern}` : ""}`, e.page_count && `${e.page_count} page${e.page_count === 1 ? "" : "s"}`, e.source, `updated ${timeAgo(e.updated_at)}`].filter(Boolean).join(" · ")}
                </span>
              </button>
              <span className="text-sm">{serviceLabel(e.category)}</span>
              <span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[e.status]}`}>{STATUS_LABEL[e.status]}</span></span>
              <span className="text-sm">
                {e.chunk_count}
                {e.embedded_count < e.chunk_count ? <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">({e.chunk_count - e.embedded_count} pending)</span> : null}
              </span>
              <span className="flex flex-wrap justify-start gap-2 md:justify-end">
                {busy === e.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {e.status !== "active" ? (
                  <button type="button" disabled={busy === e.id} onClick={() => void changeStatus(e, "active")} className="h-8 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">Activate</button>
                ) : (
                  <button type="button" disabled={busy === e.id} onClick={() => void changeStatus(e, "archived")} className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50">Archive</button>
                )}
                <button type="button" disabled={busy === e.id} onClick={() => void remove(e)} aria-label={`Delete ${e.title}`} className="inline-flex h-8 items-center rounded-lg border border-border px-2 text-destructive hover:bg-destructive/10 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
              </span>
            </div>
            {open === e.id ? (
              <div className="border-t border-border bg-muted/30 px-4 py-3 text-sm">
                <p className="whitespace-pre-wrap text-muted-foreground">{e.content_preview}{e.content_length > e.content_preview.length ? "…" : ""}</p>
                {e.tags?.length ? <p className="mt-2 flex flex-wrap gap-1">{e.tags.map((t) => <span key={t} className="rounded-full bg-background px-2 py-0.5 text-xs">{t}</span>)}</p> : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────────── Add knowledge ───────────────────────────── */

function AddTab({ reload, say, goLibrary }: { reload: () => Promise<void>; say: (k: "ok" | "error", t: string) => void; goLibrary: () => void }) {
  const [mode, setMode] = useState<"files" | "text">("files");
  const [d, setD] = useState({ category: "general", status: "active" as Status, brand: "", modelNumber: "", tags: "", source: "" });
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState({ title: "", content: "" });
  const [added, setAdded] = useState(0);

  function addFiles(files: FileList | File[]) {
    const next: QueueItem[] = Array.from(files).map((file) => {
      const ext = file.name.toLowerCase().split(".").pop() || "";
      const bad = !["pdf", "txt", "md", "csv"].includes(ext) ? "Use PDF, TXT, MD or CSV." : file.size > MAX_FILE_MB * 1048576 ? `Over ${MAX_FILE_MB} MB.` : "";
      return { key: `${file.name}-${file.size}-${file.lastModified}`, file, title: stripExt(file.name), state: bad ? "error" : "waiting", note: bad || undefined };
    });
    setQueue((q) => [...q, ...next.filter((n) => !q.some((x) => x.key === n.key))]);
  }
  const patch = (key: string, p: Partial<QueueItem>) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const common = () => ({ category: d.category, status: d.status, brand: d.brand, modelNumber: d.modelNumber, tags: tagList(d.tags) });

  async function uploadAll() {
    setWorking(true);
    let ok = 0;
    for (const item of queue.filter((x) => x.state === "waiting")) {
      patch(item.key, { state: "working" });
      try {
        const body: Record<string, unknown> = { ...common(), title: item.title || stripExt(item.file.name), source: d.source || item.file.name };
        if (item.file.name.toLowerCase().endsWith(".pdf")) body.pdfBase64 = await readAsBase64(item.file);
        else body.content = await item.file.text();
        const res = await api<IngestResult>("/api/admin/fixera/knowledge/ingest", { method: "POST", body: JSON.stringify(body) });
        if (!res.ok || !res.entry) patch(item.key, { state: "error", note: res.message || "Upload failed." });
        else if (res.entry.duplicate) patch(item.key, { state: "duplicate", note: "Already in the library, skipped." });
        else {
          ok += 1;
          const warn = res.entry.warnings?.length ? ` · ⚠ ${res.entry.warnings.join(" ")}` : "";
          patch(item.key, { state: "done", note: `${res.entry.page_count ? `${res.entry.page_count} page${res.entry.page_count === 1 ? "" : "s"} · ` : ""}${res.entry.chunkCount} passages${res.entry.extractionMethod?.includes("ocr") ? " · scanned pages read with OCR" : ""}${warn}` });
        }
      } catch {
        patch(item.key, { state: "error", note: "Could not read this file." });
      }
    }
    setWorking(false);
    setAdded((n) => n + ok);
    if (ok) say("ok", `${ok} document${ok === 1 ? "" : "s"} added${d.status === "draft" ? " as Draft. Activate them in the Library when reviewed." : "."}`);
    await reload();
  }

  async function saveText() {
    setWorking(true);
    const res = await api<IngestResult>("/api/admin/fixera/knowledge/ingest", { method: "POST", body: JSON.stringify({ ...common(), source: d.source, title: text.title, content: text.content }) });
    setWorking(false);
    if (!res.ok || !res.entry) return say("error", res.message || "Could not save.");
    if (res.entry.duplicate) return say("error", "This exact text is already in the library.");
    setText({ title: "", content: "" });
    setAdded((n) => n + 1);
    say("ok", `Saved "${text.title}" (${res.entry.chunkCount} passage${res.entry.chunkCount === 1 ? "" : "s"}).`);
    await reload();
  }

  const waiting = queue.filter((x) => x.state === "waiting").length;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="inline-flex rounded-lg border border-border p-0.5">
          <button type="button" onClick={() => setMode("files")} className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold ${mode === "files" ? "bg-foreground text-background" : "text-muted-foreground"}`}><Upload className="h-4 w-4" /> Upload files</button>
          <button type="button" onClick={() => setMode("text")} className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold ${mode === "text" ? "bg-foreground text-background" : "text-muted-foreground"}`}><PenLine className="h-4 w-4" /> Write text</button>
        </div>

        {mode === "files" ? (
          <div className="mt-4 space-y-3">
            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
              role="button"
              tabIndex={0}
              aria-label="Choose files to upload"
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/60 hover:bg-muted/40"}`}
            >
              <FileUp className="h-9 w-9 text-muted-foreground" />
              <p className="mt-2 text-sm font-semibold">Drag files here or click to choose</p>
              <p className="mt-1 text-xs text-muted-foreground">PDF manuals (scanned ones too), TXT, MD or CSV · up to {MAX_FILE_MB} MB each · many at once</p>
              <input ref={fileRef} type="file" multiple accept=".pdf,.txt,.md,.csv" aria-label="Knowledge files" className="sr-only" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.currentTarget.value = ""; }} />
            </div>
            {queue.length ? (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {queue.map((item) => (
                  <li key={item.key} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <input value={item.title} disabled={item.state !== "waiting"} onChange={(e) => patch(item.key, { title: e.target.value })} aria-label={`Title for ${item.file.name}`} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm disabled:border-transparent disabled:bg-transparent disabled:font-medium" />
                    <span className="text-xs text-muted-foreground">{(item.file.size / 1048576).toFixed(1)} MB</span>
                    {item.state === "working" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : null}
                    {item.state === "done" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : null}
                    {item.state === "error" ? <AlertTriangle className="h-4 w-4 text-destructive" /> : null}
                    {item.state === "duplicate" ? <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Duplicate</span> : null}
                    {item.state === "waiting" || item.state === "error" ? <button type="button" aria-label={`Remove ${item.file.name}`} onClick={() => setQueue((q) => q.filter((x) => x.key !== item.key))}><X className="h-4 w-4 text-muted-foreground" /></button> : null}
                    {item.note ? <p className={`w-full pl-7 text-xs ${item.state === "error" ? "text-destructive" : "text-muted-foreground"}`}>{item.note}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={working || !waiting} onClick={() => void uploadAll()} className={btnPrimary}>
                {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {working ? "Processing…" : waiting ? `Upload ${waiting} file${waiting === 1 ? "" : "s"}` : "Upload"}
              </button>
              {queue.some((x) => x.state !== "waiting") && !working ? <button type="button" onClick={() => setQueue((q) => q.filter((x) => x.state === "waiting"))} className={btnSecondary}>Clear finished</button> : null}
              {added ? <button type="button" onClick={goLibrary} className={btnSecondary}>Review in Library</button> : null}
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-4">
            <Field label="Title"><input value={text.title} onChange={(e) => setText((t) => ({ ...t, title: e.target.value }))} maxLength={160} placeholder="e.g. Whirlpool washer F5 E2 door lock error" className={input} /></Field>
            <Field label="Guidance" hint="Write it the way a technician would explain it. Include model numbers and error codes exactly.">
              <textarea value={text.content} onChange={(e) => setText((t) => ({ ...t, content: e.target.value }))} rows={9} maxLength={200000} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={working || !text.title.trim() || text.content.trim().length < 20} onClick={() => void saveText()} className={btnPrimary}>
                {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Save to library
              </button>
              {added ? <button type="button" onClick={goLibrary} className={btnSecondary}>Review in Library</button> : null}
            </div>
          </div>
        )}
      </div>

      <aside className="h-fit rounded-xl border border-border bg-card p-5">
        <h3 className="text-sm font-semibold">Details</h3>
        <p className="mt-1 text-xs text-muted-foreground">Applied to everything you add here.</p>
        <div className="mt-4 grid gap-4">
          <Field label="Service"><ServiceSelect value={d.category} onChange={(v) => setD((x) => ({ ...x, category: v }))} /></Field>
          <Field label="Status" hint="Active documents are used by Fixera as soon as the upload finishes.">
            <select value={d.status} onChange={(e) => setD((x) => ({ ...x, status: e.target.value as Status }))} aria-label="Status" className={input}>
              <option value="active">Active (use now)</option>
              <option value="draft">Draft (review first)</option>
            </select>
          </Field>
          <Field label="Brand"><input value={d.brand} onChange={(e) => setD((x) => ({ ...x, brand: e.target.value }))} maxLength={80} placeholder="Optional" className={input} /></Field>
          <Field label="Model number" hint="Exact model matches rank first."><input value={d.modelNumber} onChange={(e) => setD((x) => ({ ...x, modelNumber: e.target.value }))} maxLength={120} placeholder="Optional" className={input} /></Field>
          <Field label="Source" hint="Where it came from, so others can check it."><input value={d.source} onChange={(e) => setD((x) => ({ ...x, source: e.target.value }))} maxLength={240} placeholder="e.g. GE service manual, 2024" className={input} /></Field>
          <Field label="Tags" hint="Comma separated."><input value={d.tags} onChange={(e) => setD((x) => ({ ...x, tags: e.target.value }))} placeholder="refrigerator, fan" className={input} /></Field>
        </div>
        <p className="mt-4 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">Never include homeowner names, addresses or phone numbers.</p>
      </aside>
    </div>
  );
}

/* ───────────────────────────── Ask & test ───────────────────────────── */

const EXAMPLES = ["What does error E1 mean on a GE PFE28 refrigerator?", "My gas water heater pilot keeps going out", "How do I reset a GFCI outlet?"];

function AskTab({ say }: { say: (k: "ok" | "error", t: string) => void }) {
  const [q, setQ] = useState({ question: "", category: "", model: "" });
  const [res, setRes] = useState<AskResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [withDrafts, setWithDrafts] = useState(false);

  async function ask(question = q.question, includeDrafts = withDrafts) {
    if (!question.trim()) return;
    setBusy(true);
    setRes(null);
    const r = await api<AskResult>("/api/admin/fixera/knowledge/ask", { method: "POST", body: JSON.stringify({ question, category: q.category, modelNumber: q.model, includeDrafts }) });
    setBusy(false);
    if (!r.ok) return say("error", r.message || "Could not answer.");
    setRes(r);
  }

  const renderAnswer = (text: string) => text.split(/(\[\d+\])/g).map((part, i) => (
    /^\[\d+\]$/.test(part)
      ? <a key={i} href={`#kb-src-${part.slice(1, -1)}`} className="mx-0.5 rounded bg-primary/10 px-1 text-xs font-semibold text-primary no-underline">{part.slice(1, -1)}</a>
      : <span key={i}>{part}</span>
  ));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="text-sm font-semibold">Ask a question like a homeowner would</h3>
        <p className="mt-1 text-xs text-muted-foreground">Fixera searches the Active documents the same way it does during a real assessment, then answers only from what it found.</p>
        <form onSubmit={(e) => { e.preventDefault(); void ask(); }} className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px_150px_auto]">
          <input value={q.question} onChange={(e) => setQ((x) => ({ ...x, question: e.target.value }))} placeholder="e.g. Ice maker shows error ER-IF" aria-label="Question" className={input} />
          <ServiceSelect value={q.category} onChange={(v) => setQ((x) => ({ ...x, category: v }))} includeAny label="Service" />
          <input value={q.model} onChange={(e) => setQ((x) => ({ ...x, model: e.target.value }))} placeholder="Model (optional)" aria-label="Model number" className={input} />
          <button type="submit" disabled={busy || !q.question.trim()} className={btnPrimary}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Ask</button>
        </form>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={withDrafts} onChange={(e) => setWithDrafts(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>Include Draft documents <span className="block text-xs text-muted-foreground">Preview a document before activating it. Homeowners only ever get answers from Active documents.</span></span>
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => { setQ((x) => ({ ...x, question: ex })); void ask(ex); }} className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted">{ex}</button>)}
        </div>
      </div>

      {busy ? <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Searching the knowledge base and writing an answer…</div> : null}

      {res ? (
        <>
          {res.hazard?.level === "red" ? (
            <div className="flex gap-2 rounded-xl border-2 border-red-600/40 bg-red-600/10 p-4 text-sm"><AlertTriangle className="h-5 w-5 shrink-0 text-red-600" /><span><b>Safety note:</b> in a real assessment this question would show the RED safety alert first ({(res.hazard.reasons || []).join(", ")}).</span></div>
          ) : null}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Answer</h3>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${res.grounded ? STATUS_STYLE.active : STATUS_STYLE.draft}`}>
                {res.coverage === "partial" ? `Partly answered · ${res.cited?.length || 0} source${res.cited?.length === 1 ? "" : "s"}` : res.grounded ? `Answered from ${res.cited?.length || 0} source${res.cited?.length === 1 ? "" : "s"}` : "No information"}
              </span>
            </div>
            {res.answer ? <p className="mt-3 text-sm leading-relaxed">{renderAnswer(res.answer)}</p> : res.draftMatches ? (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                <p><b>{res.draftMatches} Draft document{res.draftMatches === 1 ? "" : "s"}</b> match{res.draftMatches === 1 ? "es" : ""} this question, but Drafts are not used until they are activated.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => { setWithDrafts(true); void ask(q.question, true); }} className={btnSecondary}>Preview with drafts</button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">To make it live: Library → find the document → Activate.</p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">{res.sources.length && res.error ? res.error : "No information about this in the knowledge base. Add a document that covers it."}</p>
            )}
            {typeof res.totalMs === "number" ? <p className="mt-3 text-xs text-muted-foreground">{(res.totalMs / 1000).toFixed(1)} s</p> : null}
          </div>
          {res.sources.length ? (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Sources found ({res.sources.length})</h3>
              {res.sources.map((s) => (
                <div id={`kb-src-${s.n}`} key={s.n} className={`rounded-xl border bg-card p-4 ${res.cited?.includes(s.n) ? "border-primary/50" : "border-border"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{s.n}</span>
                    <span className="font-semibold">{s.title}</span>
                    {s.status === "draft" ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE.draft}`}>Draft · not live</span> : null}
                    <span className="text-xs text-muted-foreground">{[s.category && serviceLabel(s.category), s.pageNumber && `page ${s.pageNumber}`, s.modelNumber && `model ${s.modelNumber}`].filter(Boolean).join(" · ")}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.signals.map((sig) => <span key={sig} className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{SIGNAL_LABEL[sig] || sig}</span>)}
                    {s.score != null ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">score {s.score}</span> : null}
                  </div>
                  <p className="mt-2 line-clamp-4 text-sm text-muted-foreground">{s.excerpt}</p>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/* ───────────────────────────── Import / Export ───────────────────────────── */

function MoveTab({ reload, say }: { reload: () => Promise<void>; say: (k: "ok" | "error", t: string) => void }) {
  const [statuses, setStatuses] = useState<Status[]>(["active"]);
  const [bundle, setBundle] = useState<{ name: string; data: unknown } | null>(null);
  const [preview, setPreview] = useState<ImportSummary | null>(null);
  const [asDraft, setAsDraft] = useState(true);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  async function exportNow() {
    setBusy(true);
    const r = await api<{ ok: boolean; bundle?: { entryCount: number }; message?: string }>("/api/admin/fixera/knowledge/export", { method: "POST", body: JSON.stringify({ statuses }) });
    setBusy(false);
    if (!r.ok || !r.bundle) return say("error", r.message || "Export failed.");
    downloadJson(r.bundle, `knowledge-bundle-${new Date().toISOString().slice(0, 10)}.json`);
    say("ok", `Downloaded ${r.bundle.entryCount} documents.`);
  }

  async function pick(file: File) {
    setPreview(null);
    try {
      const data = JSON.parse(await file.text());
      setBusy(true);
      const r = await api<{ ok: boolean; summary?: ImportSummary; message?: string }>("/api/admin/fixera/knowledge/import", { method: "POST", body: JSON.stringify({ bundle: data, dryRun: true }) });
      setBusy(false);
      if (!r.ok || !r.summary) return say("error", r.message || "That file is not a knowledge bundle.");
      setBundle({ name: file.name, data });
      setPreview(r.summary);
    } catch {
      setBusy(false);
      say("error", "That file is not a knowledge bundle.");
    }
  }

  async function importNow() {
    if (!bundle) return;
    setBusy(true);
    const r = await api<{ ok: boolean; summary?: ImportSummary; message?: string }>("/api/admin/fixera/knowledge/import", { method: "POST", body: JSON.stringify({ bundle: bundle.data, statusOverride: asDraft ? "draft" : null }) });
    setBusy(false);
    if (!r.ok || !r.summary) return say("error", r.message || "Import failed.");
    say("ok", `Imported ${r.summary.added} documents${r.summary.skippedDuplicates ? `, ${r.summary.skippedDuplicates} already here` : ""}.${asDraft ? " They are Drafts until activated." : ""}`);
    setBundle(null);
    setPreview(null);
    await reload();
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-xl border border-border bg-card p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Step 1 · on the source environment</p>
        <h3 className="mt-1 text-base font-semibold">Export</h3>
        <p className="mt-1 text-sm text-muted-foreground">Download documents as one file to move them to another environment (for example dev to production).</p>
        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          {(["active", "draft", "archived"] as Status[]).map((s) => (
            <label key={s} className="flex items-center gap-2">
              <input type="checkbox" checked={statuses.includes(s)} onChange={(e) => setStatuses((c) => (e.target.checked ? [...c, s] : c.filter((x) => x !== s)))} className="h-4 w-4" />
              {STATUS_LABEL[s]}
            </label>
          ))}
        </div>
        <button type="button" disabled={busy || !statuses.length} onClick={() => void exportNow()} className={`${btnPrimary} mt-4`}><Download className="h-4 w-4" /> Download file</button>
      </div>
      <div className="rounded-xl border border-border bg-card p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Step 2 · on the target environment</p>
        <h3 className="mt-1 text-base font-semibold">Import</h3>
        <p className="mt-1 text-sm text-muted-foreground">Documents already here are skipped automatically, so importing the same file twice is safe.</p>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={asDraft} onChange={(e) => setAsDraft(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>Import as Draft <span className="block text-xs text-muted-foreground">Recommended for production: an admin reviews before the AI uses them.</span></span>
        </label>
        <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={`${btnSecondary} mt-4`}><FileUp className="h-4 w-4" /> Choose file</button>
        <input ref={ref} type="file" accept=".json,application/json" aria-label="Knowledge bundle file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.currentTarget.value = ""; }} />
        {bundle && preview ? (
          <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4 text-sm">
            <p className="font-semibold">{bundle.name}</p>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              <li><b className="text-foreground">{preview.added}</b> new documents ({preview.chunks} passages)</li>
              <li>{preview.skippedDuplicates} already here (skipped)</li>
              {preview.failed ? <li className="text-destructive">{preview.failed} cannot be imported</li> : null}
            </ul>
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={busy || !preview.added} onClick={() => void importNow()} className={btnPrimary}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Import {preview.added}</button>
              <button type="button" onClick={() => { setBundle(null); setPreview(null); }} className={btnSecondary}>Cancel</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
