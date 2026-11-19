/**
 * Phase 6.6 & Phase 7 Mode B Enrichment:
 * Builds a structured Professional Job Brief, attaches explicit estimate range,
 * and queries approved, dispatch-eligible contractors matched by trade and ZIP.
 */

import { filterEligibleContractors, rankEligibleContractors } from '../../contractor-matching.js';
import { getServicePolicy } from '../policies/servicePolicies.js';
import { buildEstimateBreakdown } from '../../pricing.js';

/**
 * Words a contractor's registered trade must contain to take a job that legally needs that trade.
 * A gas leak must reach a gas-qualified professional, not "any appliance repairer" (QA bug 005).
 */
export const LICENSED_TRADE_TERMS = {
  licensed_gas_technician: ['gas'],
  electrician: ['electr'],
  hvac_tech: ['hvac', 'heat', 'cool', 'refriger', 'furnace', 'air condition'],
  garage_door_technician: ['garage'],
  roofer: ['roof'],
  structural_contractor: ['structur', 'foundation', 'general contractor'],
  abatement_specialist: ['abatement', 'asbestos', 'lead', 'mold', 'remediat'],
  licensed_plumber: ['plumb'],
};
export function contractorHasTrade(contractorTrade, requiredTrade) {
  const terms = LICENSED_TRADE_TERMS[requiredTrade];
  if (!terms) return true;
  const t = String(contractorTrade || '').toLowerCase();
  return terms.some((term) => t.includes(term));
}

export async function matchContractorsForAssessment(pool, { category = '', zip = '', cityStateZip = '', limit = 5, requiredTrade = null } = {}) {
  if (!pool) return [];
  try {
    const { rows } = await pool.query(
      `SELECT id, role, name, company_name, trade, compliance_status, service_zips, dispatch_eligible, is_blocked
         FROM users
        WHERE role = 'contractor'
          AND COALESCE(is_blocked, false) = false
        LIMIT 200`
    );
    const licensed = Boolean(requiredTrade && LICENSED_TRADE_TERMS[requiredTrade]);
    const job = {
      // A licensed trade decides the match on its own: a "Gas fitter" is not filed under Appliances.
      category: licensed ? 'Other' : (category || 'Other'),
      zip: zip || null,
      city_state_zip: cityStateZip || zip || '',
    };
    const eligible = filterEligibleContractors(rows, job, { requireCompliance: true })
      .filter((c) => !licensed || contractorHasTrade(c.trade, requiredTrade));
    const ranked = rankEligibleContractors(eligible, job);
    return ranked.slice(0, Math.max(1, Math.min(10, Number(limit) || 5))).map(({ contractor, score }) => ({
      id: Number(contractor.id),
      name: contractor.company_name || contractor.name,
      trade: contractor.trade || null,
      matchScore: score,
      dispatchEligible: Boolean(contractor.dispatch_eligible),
      complianceStatus: contractor.compliance_status || null,
    }));
  } catch {
    return [];
  }
}

/** Hazard / risk-factor → the trade that can legally and safely do the work. */
const HAZARD_TRADES = [
  [['GAS', 'gas'], 'licensed_gas_technician'],
  [['LIVE_ELECTRICAL', 'ELECTRICAL_DAMAGE', 'FLOOD_ELECTRICAL', 'mains_electrical', 'water_near_electrical'], 'electrician'],
  [['REFRIGERANT', 'refrigerant_sealed_system'], 'hvac_tech'],
  [['GARAGE_SPRING', 'garage_spring'], 'garage_door_technician'],
  [['SEWAGE', 'BIOHAZARD', 'sanitation', 'pressurized_hot_water'], 'licensed_plumber'],
  [['HEIGHT', 'working_at_height'], 'roofer'],
  [['STRUCTURAL', 'structural'], 'structural_contractor'],
  [['hazardous_material'], 'abatement_specialist'],
  [['CO'], 'hvac_tech'],
  [['FIRE', 'EMERGENCY'], 'licensed_contractor'],
];
const GENERIC_TRADES = new Set(['', 'handyman', 'general', 'other']);
const URGENT_HAZARDS = new Set(['GAS', 'FIRE', 'CO', 'LIVE_ELECTRICAL', 'ELECTRICAL_DAMAGE', 'FLOOD_ELECTRICAL', 'STRUCTURAL', 'SEWAGE', 'gas', 'mains_electrical', 'water_near_electrical']);
const URGENCY_RANK = { low: 0, medium: 1, high: 2, emergency: 3 };

function hazardCodes(assessment) {
  const s = assessment?.diy_safety || {};
  return [
    ...(s.hazards || []),
    ...(s.reason_codes || []),
    ...(s.factors || []).filter((f) => f.severity === 'high' || f.severity === 'critical').map((f) => f.code),
  ].map(String);
}

/** Trade for the brief: the model's specific trade, else the trade the hazard requires, else policy. */
/**
 * For a water problem (pipe, ceiling or fixture leak, flooding) "water near electrics" is a safety
 * precaution, not the job: the plumber stops the water first. Only real electrical faults
 * (sparking/live wiring, burn damage) make the electrician the primary trade (QA case 10).
 */
const WATER_JOB_RE = /^(plumbing|bathroom|kitchen|water_damage|roofing)/;
const SECONDARY_FOR_WATER = new Set(['water_near_electrical', 'FLOOD_ELECTRICAL', 'flood_electrical', 'mains_electrical', 'WATER_NEAR_ELECTRICAL', 'MAINS_ELECTRICAL']);
export function isWaterJob(assessment, policy) {
  const cat = String(assessment?.category || policy?.key || '').toLowerCase();
  return WATER_JOB_RE.test(cat);
}
function primaryHazardCodes(assessment, policy) {
  const codes = hazardCodes(assessment);
  return isWaterJob(assessment, policy) ? codes.filter((c) => !SECONDARY_FOR_WATER.has(c)) : codes;
}
/** Trades that should also check the job after the primary trade (shown in the brief). */
function secondaryTrades(assessment, policy, primary) {
  if (!isWaterJob(assessment, policy) || primary === 'electrician') return [];
  return hazardCodes(assessment).some((c) => SECONDARY_FOR_WATER.has(c)) ? ['electrician'] : [];
}

function briefTrade(assessment, policy) {
  const codes = primaryHazardCodes(assessment, policy);
  const hazardTrade = HAZARD_TRADES.find(([keys]) => keys.some((k) => codes.includes(k) || codes.includes(k.toUpperCase())))?.[1];
  const modelTrade = String(assessment?.recommended_trade || '').toLowerCase();
  // A hazard that legally needs a specific trade (gas → licensed gas technician, live wiring →
  // electrician, springs, refrigerant...) always wins over the model's own pick: a gas leak was
  // briefed as "licensed plumber". Only the catch-all fire/emergency trade defers to the model.
  if (hazardTrade && hazardTrade !== 'licensed_contractor') return hazardTrade;
  if (hazardTrade && GENERIC_TRADES.has(modelTrade)) return hazardTrade;
  // A water job the model handed to an electrician only because of the electrical precaution
  // still goes to the water trade first.
  if (/electric/.test(modelTrade) && isWaterJob(assessment, policy) && !hazardTrade) return policy.recommendedTrade || 'licensed_plumber';
  if (!GENERIC_TRADES.has(modelTrade)) return modelTrade;
  return hazardTrade || policy.recommendedTrade || 'handyman';
}

function briefUrgency(assessment) {
  const model = String(assessment?.urgency || 'medium').toLowerCase();
  const codes = hazardCodes(assessment);
  const floor = assessment?.diy_safety?.decision === 'emergency' || assessment?.output_mode === 'emergency'
    ? 'emergency'
    : codes.some((c) => URGENT_HAZARDS.has(c)) ? 'high' : 'medium';
  return (URGENCY_RANK[model] ?? 1) >= URGENCY_RANK[floor] ? model : floor;
}

/**
 * Scope = what is wrong (diagnosis + evidence), never how to fix it: the model's
 * recommended_fix is a how-to and would leak DIY instructions into Mode B.
 */
function briefScope(assessment, job) {
  const cause = Array.isArray(assessment?.likely_causes) && assessment.likely_causes[0]
    ? ` Likely cause: ${String(assessment.likely_causes[0]).replace(/\.$/, '')}.`
    : '';
  const base = String(assessment?.summary || job?.description || 'Repair requested.').trim();
  return `${base}${cause} Professional to inspect on site and confirm the repair.`.slice(0, 600);
}

export async function buildModeBProfessionalBrief(pool, {
  assessment,
  job = {},
  ocrExtracted = null,
  pricing = null,
  zip = '',
  cityStateZip = '',
} = {}) {
  const policy = getServicePolicy(assessment?.category || job?.category || '');
  const low = pricing?.customer_retail_estimate_low ?? null;
  const high = pricing?.customer_retail_estimate_high ?? null;
  const trade = briefTrade(assessment, policy);
  const matched = await matchContractorsForAssessment(pool, {
    category: policy.name || assessment?.category || job?.category || '',
    zip: zip || job?.zip || '',
    cityStateZip: cityStateZip || job?.city_state_zip || '',
    requiredTrade: trade,
  });
  const tradeLabel = String(trade || 'professional').replace(/_/g, ' ');

  return {
    professional_required: true,
    job_brief: {
      trade,
      also_check_by: secondaryTrades(assessment, policy, trade),
      service_group: policy.specialist?.label || null,
      scope_summary: briefScope(assessment, job),
      urgency: briefUrgency(assessment),
      equipment_context: ocrExtracted || null,
      observed_evidence: Array.isArray(assessment?.observed_evidence) ? assessment.observed_evidence.slice(0, 8) : [],
      clarification_limit_reached: Boolean(assessment?.diy_safety?.clarification_limit_reached),
    },
    // No price during an emergency (gas, fire, CO...): there is no diagnosis yet, and a dollar
    // range next to "leave the house" reads like a confirmed repair quote.
    estimated_cost_range: low != null && high != null && briefUrgency(assessment) !== 'emergency'
      ? {
          currency: 'USD',
          low: Number(low),
          high: Number(high),
          label: 'Estimate only, not a binding quote. The professional confirms the price after inspecting it, before any work starts.',
          // Visit/inspection, labor and parts — adds up to the range above (QA: explain the estimate).
          breakdown: buildEstimateBreakdown(low, high, pricing?.cost_components),
          scope: {
            includes: `Inspection of the problem and the standard repair by a ${tradeLabel}.`,
            excludes: 'Extra work found during the inspection (for example damaged wiring, pipes or parts behind the wall) is quoted separately, and only done if you approve it.',
          },
          assumptions: pricing?.assumptions || [
            'Includes preliminary local diagnostic and standard repair labor range.',
            'Final quote depends on on-site contractor inspection and parts availability.',
          ],
        }
      : null,
    matched_contractors: matched,
    no_matched_contractors_note: matched.length
      ? null
      : `No ${tradeLabel} is matched in this area yet. Nobody has been dispatched; FixBridge will assign an approved ${tradeLabel} when you book.`,
  };
}


/**
 * Keep the top-level answer consistent with the Mode B brief: the homeowner must never see
 * "handyman / medium" on the summary while the brief says "licensed gas technician / high".
 */
export function alignAssessmentWithBrief(assessment) {
  const brief = assessment?.mode_b_professional?.job_brief;
  if (!assessment || !brief) return assessment;
  if (brief.trade) assessment.recommended_trade = brief.trade;
  if (brief.urgency && (URGENCY_RANK[brief.urgency] ?? 0) > (URGENCY_RANK[String(assessment.urgency || '').toLowerCase()] ?? 0)) {
    assessment.urgency = brief.urgency;
  }
  return assessment;
}
