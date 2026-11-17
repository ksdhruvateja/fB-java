import { useState } from "react";
import { AlertTriangle, HardHat, Loader2, ShieldCheck } from "lucide-react";
import { requestProfessionalContinuation, type ProfessionalContinuationResult } from "../managedJobs";

/**
 * "Continue as a professional" (test manual variants E/F). The server decides — role, FixBridge
 * verification, assignment to this case, matching trade and the site controls — on every request.
 * Warnings stay visible; nothing here unlocks the homeowner DIY plan.
 */
export function ProfessionalContinuationCard({ jobId, riskLevel }: { jobId: number; riskLevel?: string | null }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProfessionalContinuationResult | null>(null);
  const [controls, setControls] = useState<Record<string, boolean>>({});

  const ask = async (next: Record<string, boolean> = controls) => {
    setBusy(true);
    try {
      setResult(await requestProfessionalContinuation(jobId, next));
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : "Professional access could not be checked." });
    } finally {
      setBusy(false);
    }
  };

  const required = result?.code === "CONTROLS_REQUIRED" ? result.required || [] : [];
  const allConfirmed = required.length > 0 && required.every((c) => controls[c.key]);
  const scope = result?.allowed ? result.scope : null;

  return (
    <section aria-label="Continue as a professional" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-800 dark:bg-amber-950/30">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
        <div>
          <p className="font-semibold">WARNING — {riskLevel === "red" ? "hazard reported on this case" : "restricted repair"}</p>
          <p className="text-xs text-muted-foreground">Homeowner DIY is locked. Verified professionals assigned to this case can view the professional scope after confirming site controls.</p>
        </div>
      </div>

      {!result ? (
        <button type="button" disabled={busy} onClick={() => void ask({})} className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardHat className="h-4 w-4" />} Continue as a professional
        </button>
      ) : null}

      {result && !result.allowed && result.code !== "CONTROLS_REQUIRED" ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-white p-3 text-red-800 dark:bg-transparent">{result.message || "Professional access was refused."}</p>
      ) : null}

      {required.length ? (
        <div className="space-y-2">
          <p className="font-medium">Confirm before the professional scope is shown:</p>
          {required.map((c) => (
            <label key={c.key} className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={Boolean(controls[c.key])} onChange={(e) => setControls((v) => ({ ...v, [c.key]: e.target.checked }))} />
              <span>{c.label}</span>
            </label>
          ))}
          <button type="button" disabled={!allConfirmed || busy} onClick={() => void ask()} className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Confirm and show scope
          </button>
        </div>
      ) : null}

      {scope ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300"><ShieldCheck className="h-4 w-4" /> Professional scope unlocked (logged)</p>
          {scope.summary ? <p>{scope.summary}</p> : null}
          {scope.warnings.length ? (
            <div><p className="font-medium">Warnings (still in force)</p><ul className="list-disc pl-5">{scope.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>
          ) : null}
          {scope.removed_homeowner_steps.length ? (
            <div><p className="font-medium">Work removed from the homeowner plan (assess on site)</p><ul className="list-disc pl-5">{scope.removed_homeowner_steps.map((s) => <li key={s}>{s}</li>)}</ul></div>
          ) : null}
          <div><p className="font-medium">Hold points</p><ul className="list-disc pl-5">{scope.hold_points.map((h) => <li key={h}>{h}</li>)}</ul></div>
        </div>
      ) : null}
    </section>
  );
}
