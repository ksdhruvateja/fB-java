import { AlertOctagon, HardHat, ShieldAlert, Users } from "lucide-react";
import type { ModeBProfessional, PreScreenResult, StructuredAssessment } from "../managedJobs";
import { emergencyBannerCopy } from "../diySafetyCopy";
import { dedupeFindings } from "./findingsDedupe";

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
}

/**
 * Phase 2.3 / 6.5: RED alert with reviewed do-now / do-not guidance. Shown the moment the
 * instant screen flags a hazard (before the AI finishes) and on every RED result, on every tab,
 * regardless of plan — safety guidance is never behind a paywall.
 */
export function HazardAlert({
  emergency,
  reasons,
  doNow,
  doNot,
  pending = false,
}: {
  emergency: boolean;
  reasons?: string[];
  doNow?: string[];
  doNot?: string[];
  pending?: boolean;
}) {
  const copy = emergencyBannerCopy();
  const now = dedupeFindings(list(doNow));
  const not = dedupeFindings(list(doNot));
  const why = dedupeFindings(list(reasons), 4);
  return (
    <div role="alert" className="rounded-xl border-2 border-red-600/50 bg-red-600/10 p-4 text-red-950 dark:text-red-50">
      <div className="flex items-start gap-3">
        <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold uppercase tracking-wide">
            {emergency ? copy.title : "Stop — this needs a professional"}
          </p>
          <p className="mt-1 leading-relaxed">
            {emergency
              ? copy.body
              : "Do not attempt this repair yourself. Follow the safety steps below, then choose how you want to get it fixed."}
          </p>
          {why.length ? (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs">
              {why.map((r) => <li key={r}>{r}</li>)}
            </ul>
          ) : null}
          {now.length ? (
            <div className="mt-3">
              <p className="text-xs font-semibold uppercase tracking-wide">Do this now</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {now.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>
          ) : null}
          {not.length ? (
            <div className="mt-3">
              <p className="text-xs font-semibold uppercase tracking-wide">Do NOT</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {not.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>
          ) : null}
          {pending ? (
            <p className="mt-3 text-xs opacity-80">Fixera is still reviewing your photos and will prepare a professional request.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Instant pre-AI screen result → banner (renders nothing for a non-RED screen). */
export function InstantHazardBanner({ preScreen }: { preScreen: PreScreenResult | null | undefined }) {
  if (!preScreen || preScreen.level !== "red") return null;
  return (
    <HazardAlert
      emergency={preScreen.emergency}
      reasons={preScreen.reasons}
      doNow={preScreen.immediateSafetySteps}
      doNot={preScreen.doNotAttempt}
      pending
    />
  );
}

/**
 * What Fixera found, in plain words — shown BEFORE any booking option so the homeowner can
 * understand the result and decide what to do (a RED result is advice, not an automatic booking).
 */
export function FixeraFindingsCard({ assessment }: { assessment: StructuredAssessment | null | undefined }) {
  if (!assessment) return null;
  const a = assessment as StructuredAssessment & {
    visual_findings?: unknown; observed_evidence?: unknown; likely_causes?: unknown; diy_risk_reasons?: unknown;
  };
  const sees = dedupeFindings([...list(a.visual_findings), ...list(a.observed_evidence)], 5);
  const causes = dedupeFindings(list(a.likely_causes), 4);
  const why = dedupeFindings(list(a.diy_risk_reasons ?? a.diy_safety?.reasons), 4);
  if (!a.summary && !sees.length && !causes.length && !why.length) return null;
  return (
    <section aria-label="What Fixera found" className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm">
      {a.summary ? <p className="text-base font-medium leading-relaxed">{a.summary}</p> : null}
      {sees.length ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What Fixera sees</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{sees.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      ) : null}
      {causes.length ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What may be causing it</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{causes.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      ) : null}
      {why.length && assessment.diy_risk_level === "red" ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why this is not a DIY repair</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{why.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      ) : null}
    </section>
  );
}

/** RED assessment → banner, independent of which tab is open. */
export function AssessmentHazardBanner({ assessment }: { assessment: StructuredAssessment | null | undefined }) {
  if (!assessment || assessment.diy_risk_level !== "red") return null;
  const emergency = assessment.output_mode === "emergency" || assessment.diy_safety?.decision === "emergency";
  return (
    <HazardAlert
      emergency={emergency}
      reasons={assessment.diy_safety?.reasons}
      doNow={assessment.immediate_safety_steps}
      doNot={(assessment as { do_not_attempt?: string[] }).do_not_attempt}
    />
  );
}

function money(low: number, high: number): string {
  const f = (n: number) => `$${Math.round(n).toLocaleString()}`;
  return low === high ? f(low) : `${f(low)}–${f(high)}`;
}

/**
 * Phase 7.6–7.8 Mode B: professional job brief, estimate and matched approved pros.
 * Never shows DIY steps.
 */
export function ProBriefCard({ assessment }: { assessment: StructuredAssessment | null | undefined }) {
  const brief: ModeBProfessional | null | undefined = assessment?.mode_b_professional;
  if (!assessment || !brief?.job_brief) return null;
  const limitReached = assessment.red_reason === "clarification_limit" || brief.job_brief.clarification_limit_reached || assessment.evidence_check?.limit_reached;
  const range = brief.estimated_cost_range;
  const trade = String(brief.job_brief.trade || "").replace(/_/g, " ");
  return (
    <div className="rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex items-center gap-2">
        <HardHat className="h-4 w-4 text-[#FF4D1C]" aria-hidden />
        <p className="font-semibold">Professional job brief</p>
      </div>
      {limitReached ? (
        <p className="mt-2 flex gap-2 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-950 dark:text-amber-100">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
          Fixera asked for clearer photos twice and still couldn&apos;t be sure, so an on-site professional is the safest next step.
        </p>
      ) : null}
      <p className="mt-2 leading-relaxed">{brief.job_brief.scope_summary}</p>
      <dl className="mt-3 grid gap-2 sm:grid-cols-3">
        <div className="rounded-md bg-muted/50 p-2">
          <dt className="text-xs text-muted-foreground">Trade</dt>
          <dd className="font-medium capitalize">{trade || "—"}</dd>
          {brief.job_brief.also_check_by?.length ? (
            <dd className="mt-0.5 text-xs text-muted-foreground">Also checked by: {brief.job_brief.also_check_by.map((t) => t.replace(/_/g, " ")).join(", ")} (water near electrics)</dd>
          ) : null}
        </div>
        <div className="rounded-md bg-muted/50 p-2">
          <dt className="text-xs text-muted-foreground">Urgency</dt>
          <dd className="font-medium capitalize">{brief.job_brief.urgency || "—"}</dd>
        </div>
        <div className="rounded-md bg-muted/50 p-2">
          <dt className="text-xs text-muted-foreground">Estimate</dt>
          <dd className="font-medium">{range ? `$${range.low.toLocaleString()}–$${range.high.toLocaleString()}` : "After inspection"}</dd>
        </div>
      </dl>
      {range?.breakdown?.length ? (
        <div className="mt-3 rounded-md border border-border p-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">How the estimate adds up</p>
          <ul className="mt-1 divide-y divide-border">
            {range.breakdown.map((row) => (
              <li key={row.key} className="flex items-start justify-between gap-3 py-1.5">
                <span>
                  <span className="font-medium">{row.label}</span>
                  {row.note ? <span className="block text-xs text-muted-foreground">{row.note}</span> : null}
                </span>
                <span className="shrink-0 tabular-nums">{money(row.low, row.high)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {range?.scope?.includes || range?.scope?.excludes ? (
        <div className="mt-2 space-y-1 text-xs">
          {range.scope.includes ? <p><span className="font-semibold">Included: </span>{range.scope.includes}</p> : null}
          {range.scope.excludes ? <p><span className="font-semibold">Not included: </span>{range.scope.excludes}</p> : null}
        </div>
      ) : null}
      {range?.label ? <p className="mt-1 text-xs text-muted-foreground">{range.label}</p> : null}
      <div className="mt-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Users className="h-3.5 w-3.5" aria-hidden /> Matched FixBridge professionals
        </p>
        {brief.matched_contractors?.length ? (
          <ul className="mt-1 space-y-1">
            {brief.matched_contractors.slice(0, 5).map((c) => (
              <li key={c.id} className="flex items-center justify-between rounded-md bg-muted/40 px-2 py-1">
                <span>{c.name}</span>
                {c.trade ? <span className="text-xs capitalize text-muted-foreground">{String(c.trade).replace(/_/g, " ")}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">{brief.no_matched_contractors_note || "FixBridge will assign an approved professional."}</p>
        )}
      </div>
    </div>
  );
}
