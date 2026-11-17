import { useEffect, useState, type ReactNode } from "react";
import { api } from "./platformApi";
import AdminFixeraReviewQueue from "./AdminFixeraReviewQueue";
import AdminKnowledgeBase from "./AdminKnowledgeBase";

type FixeraProvider = {
  id: string;
  name: string;
  status: string;
  defaultModel?: string | null;
  keyHint?: string | null;
  note?: string;
};

type FixeraAdmin = {
  assistant: string;
  principle?: string;
  currentProvider?: string;
  currentModel?: string;
  connection?: string;
  health?: {
    configured?: boolean;
    authenticated?: boolean | null;
    modelReachable?: boolean | null;
    provider?: string | null;
    model?: string | null;
    fallbackProvider?: string | null;
    fallbackModel?: string | null;
    fallbackProviders?: Array<{ provider: string; model?: string | null }>;
    healthy?: boolean;
    providerStatus?: number;
    providerCode?: string;
    code?: string;
    latencyMs?: number;
  };
  providers: FixeraProvider[];
  observability?: {
    successRate?: number | null;
    avgLatencyMs?: number | null;
    schemaFailures?: number;
    safetyRejections?: number;
    evaluatorFailures?: number;
  };
  note?: string;
};

type PricingIntel = {
  comparisonLevel?: string;
  confidence?: string;
  sampleSize?: number;
  median?: number | null;
  typicalRange?: { low: number; high: number } | null;
  authority?: string;
  homeownerSafeSummary?: string | null;
  evaluation?: { signal?: string; recommendedAction?: string; fact?: string } | null;
};

type TrainingOverview = {
  productName?: string;
  datasetVersion?: string;
  totalCandidates?: number;
  approvedForTraining?: number;
  goldExamples?: number;
  safetyRejected?: number;
  professionalCorrected?: number;
  interactions?: number;
  exportReady?: boolean;
};

const TABS = ["Overview", "Providers", "Health", "Experience", "Review", "Knowledge", "Pricing", "Evaluations", "Training", "Models"] as const;

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="mt-2 space-y-1 text-sm">{children}</div>
    </div>
  );
}

export default function AdminFixeraPanel() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [data, setData] = useState<FixeraAdmin | null>(null);
  const [pricing, setPricing] = useState<PricingIntel | null>(null);
  const [training, setTraining] = useState<TrainingOverview | null>(null);
  const [error, setError] = useState("");
  const [zip, setZip] = useState("");
  const [category, setCategory] = useState("");

  useEffect(() => {
    let cancelled = false;
    api<FixeraAdmin & { ok?: boolean; message?: string }>("/api/admin/fixera/providers")
      .then((res) => {
        if (cancelled) return;
        if (!res?.providers) {
          setError(res?.message || "Fixera provider status is unavailable.");
          return;
        }
        setData(res);
      })
      .catch(() => {
        if (!cancelled) setError("Fixera provider status is unavailable.");
      });
    api<TrainingOverview>("/api/admin/fixera/training")
      .then((res) => {
        if (!cancelled) setTraining(res);
      })
      .catch(() => {
        if (!cancelled) setTraining(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadPricing() {
    const params = new URLSearchParams();
    if (zip.trim()) params.set("zip", zip.trim());
    if (category.trim()) params.set("category", category.trim());
    const res = await api<PricingIntel>(`/api/admin/fixera/pricing?${params.toString()}`);
    setPricing(res);
  }

  return (
    <section className="mx-auto w-full max-w-5xl space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Fixera</h2>
        <p className="text-sm text-muted-foreground">
          Permanent intelligence for FixBridge. Models are replaceable. Fixera does not change customer prices.
        </p>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setTab(name)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold ${tab === name ? "border-foreground bg-foreground text-background" : "border-border"}`}
          >
            {name}
          </button>
        ))}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {tab === "Review" ? <AdminFixeraReviewQueue /> : null}

      {tab === "Overview" || tab === "Health" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Card title="Fixera status">
            <p className="font-semibold">{data?.connection === "connected" ? "Healthy" : data?.connection || "Unknown"}</p>
            <p>Provider: {data?.currentProvider || "Not configured"}</p>
            <p>Model: {data?.currentModel || "Not configured"}</p>
            <p>Fallbacks: {data?.health?.fallbackProviders?.length
              ? data.health.fallbackProviders.map((fallback) => `${fallback.provider}${fallback.model ? ` (${fallback.model})` : ""}`).join(", ")
              : data?.health?.fallbackProvider || "None configured"}</p>
            <p>Authentication probe: {data?.health?.authenticated == null ? "Not checked" : data.health.authenticated ? "Passed" : "Failed"}</p>
            <p>Model probe: {data?.health?.modelReachable == null ? "Not checked" : data.health.modelReachable ? "Passed" : "Failed"}</p>
          </Card>
          <Card title="Signals">
            <p>Success rate: {data?.observability?.successRate ?? "—"}%</p>
            <p>Average latency: {data?.observability?.avgLatencyMs ?? "—"} ms</p>
            <p>Evaluator rejections: {data?.observability?.evaluatorFailures ?? 0}</p>
            <p>Safety rejections: {data?.observability?.safetyRejections ?? 0}</p>
            <p>Training candidates: {training?.totalCandidates ?? training?.interactions ?? 0}</p>
            <p>Approved examples: {training?.approvedForTraining ?? 0}</p>
          </Card>
        </div>
      ) : null}

      {tab === "Providers" || tab === "Models" ? (
        <div className="grid gap-3">
          {(data?.providers || []).map((provider) => (
            <div key={provider.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{provider.name}</p>
                  <p className="break-words text-sm text-muted-foreground">
                    {provider.defaultModel ? `Model: ${provider.defaultModel}` : provider.note || "Not configured"}
                  </p>
                  {provider.keyHint ? <p className="mt-1 text-xs text-muted-foreground">Identifier: {provider.keyHint}</p> : null}
                </div>
                <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold">
                  {provider.status === "configured" || provider.status === "connected" ? "Active" : provider.status.replaceAll("_", " ")}
                </span>
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Homeowners never see provider names. Fixera Local is not deployed and is not claimed as a working generative model.
          </p>
        </div>
      ) : null}

      {tab === "Experience" || tab === "Training" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Card title="Fixera Super Training">
            <p>{training?.productName || "Fixera Super Training"}</p>
            <p>Dataset: {training?.datasetVersion || "fixera-training-v1"}</p>
            <p>Candidates: {training?.totalCandidates ?? 0}</p>
            <p>Approved: {training?.approvedForTraining ?? 0}</p>
            <p>Gold examples: {training?.goldExamples ?? 0}</p>
            <p>Professional corrections: {training?.professionalCorrected ?? 0}</p>
            <p>Safety-rejected, not trainable: {training?.safetyRejected ?? 0}</p>
          </Card>
          <Card title="Export">
            <p>Approved export is available only after review. Raw names, emails, phones, and addresses are not included.</p>
            <p>{training?.exportReady ? "Approved rows can be exported as JSONL." : "No approved examples yet."}</p>
          </Card>
        </div>
      ) : null}

      {tab === "Knowledge" ? <AdminKnowledgeBase /> : null}

      {tab === "Evaluations" ? (
        <Card title="Fixera Evaluator">
          <p>Schema failures: {data?.observability?.schemaFailures ?? 0}</p>
          <p>Evaluator failures: {data?.observability?.evaluatorFailures ?? 0}</p>
          <p>Safety rejections stay in the evaluation set and are never promoted as good training examples.</p>
        </Card>
      ) : null}

      {tab === "Pricing" ? (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input
              value={zip}
              onChange={(e) => setZip(e.target.value)}
              placeholder="ZIP"
              className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category"
              className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <button type="button" onClick={() => void loadPricing()} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold">
              Compare
            </button>
          </div>
          <Card title="Pricing intelligence">
            <p>{pricing?.authority || "Admin pricing rules remain authoritative."}</p>
            <p>Level: {pricing?.comparisonLevel || "—"}</p>
            <p>Confidence: {pricing?.confidence || "—"}</p>
            <p>Sample: {pricing?.sampleSize ?? "—"}</p>
            <p>Median: {pricing?.median != null ? `$${pricing.median}` : "—"}</p>
            <p>
              Typical range: {pricing?.typicalRange ? `$${pricing.typicalRange.low}–$${pricing.typicalRange.high}` : "Insufficient history"}
            </p>
            <p>{pricing?.evaluation?.fact || pricing?.homeownerSafeSummary || "No quote comparison loaded."}</p>
          </Card>
        </div>
      ) : null}
    </section>
  );
}
