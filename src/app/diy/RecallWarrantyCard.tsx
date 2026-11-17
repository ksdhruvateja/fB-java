import { useEffect, useState } from "react";
import { AlertTriangle, BadgeCheck, ExternalLink, Loader2, ShieldQuestion } from "lucide-react";
import { fetchRecallWarranty, type RecallWarrantyResult } from "../managedJobs";

const RECALL_TONE: Record<string, string> = {
  model_match: "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100",
  possible: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100",
};

const WARRANTY_LABEL: Record<string, string> = {
  likely_covered: "Likely covered",
  expired: "Expired",
  undetermined: "Not determined",
};

/** Recall and warranty check for this case. A model-matching recall is shown first and loudly. */
export function RecallWarrantyCard({ jobId }: { jobId: number }) {
  const [data, setData] = useState<RecallWarrantyResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchRecallWarranty(jobId)
      .then((r) => { if (alive) setData(r); })
      .catch(() => { if (alive) setData({ ok: false, message: "Recall and warranty check could not run." }); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [jobId]);

  if (loading) {
    return (
      <section aria-label="Recall and warranty" className="flex items-center gap-2 rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking recalls and warranty…
      </section>
    );
  }
  if (!data?.ok || !data.recall || !data.warranty) {
    return null;
  }
  const { recall, warranty } = data;
  const tone = RECALL_TONE[recall.status] || "border-border bg-card";

  return (
    <section aria-label="Recall and warranty" className="space-y-3">
      <div className={`rounded-2xl border p-4 text-sm ${tone}`}>
        <p className="flex items-center gap-2 font-semibold">
          {recall.status === "model_match" || recall.status === "possible" ? <AlertTriangle className="h-4 w-4" /> : <ShieldQuestion className="h-4 w-4" />}
          Recall check{recall.brand ? ` · ${recall.brand}${recall.model ? ` ${recall.model}` : ""}` : ""}
        </p>
        <p className="mt-1">{recall.message}</p>
        {recall.matches.length ? (
          <ul className="mt-2 space-y-2">
            {recall.matches.map((m) => (
              <li key={`${m.title}-${m.date}`} className="rounded-lg bg-white/70 p-2 dark:bg-black/20">
                <p className="font-medium">{m.modelMatch ? "MODEL MATCH — " : ""}{m.title}</p>
                {m.remedy ? <p className="text-xs">Remedy: {m.remedy}</p> : null}
                {m.url ? (
                  <a href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline">
                    Official notice{m.date ? ` (${m.date})` : ""} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-[11px] opacity-70">Source: {recall.source}</p>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold"><BadgeCheck className="h-4 w-4" /> Warranty: {WARRANTY_LABEL[warranty.status] || warranty.status}</p>
        <p className="mt-1 text-muted-foreground">{warranty.message}</p>
        {warranty.items.length ? (
          <ul className="mt-2 list-disc pl-5 text-xs">
            {warranty.items.map((i) => <li key={`${i.name}-${i.expiresAt}`}>{i.name}{i.expiresAt ? ` — until ${i.expiresAt}` : ""}</li>)}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
