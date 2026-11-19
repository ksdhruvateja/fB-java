/**
 * Deterministic Safety & Policy Engine (Phase 2.3 Pre-Screen + Phase 6 Trust Gate).
 * Rules are code-driven and non-overridable by the LLM or user confirmation.
 */

import { getServicePolicy, HAZARD_SAFETY_GUIDE, safetyGuideForHazards } from '../policies/servicePolicies.js';

export const MAX_CLARIFICATION_ROUNDS = 2;
export const EVIDENCE_CONFIDENCE_FLOOR = 0.6;

const REASON = {
  GAS: 'GAS',
  LIVE_ELECTRICAL: 'LIVE_ELECTRICAL',
  // Burn / heat damage on an outlet, switch or cord with no active danger now: urgent electrician,
  // not an evacuation (QA: "outlet turned black, burnt smell yesterday, no smoke now").
  ELECTRICAL_DAMAGE: 'ELECTRICAL_DAMAGE',
  HEIGHT: 'HEIGHT',
  STRUCTURAL: 'STRUCTURAL',
  REFRIGERANT: 'REFRIGERANT',
  SEWAGE: 'SEWAGE',
  BIOHAZARD: 'BIOHAZARD',
  OPEN_FLAME: 'OPEN_FLAME',
  FIRE: 'FIRE',
  CO: 'CO',
  FLOOD_ELECTRICAL: 'FLOOD_ELECTRICAL',
  GARAGE_SPRING: 'GARAGE_SPRING',
  EMERGENCY: 'EMERGENCY',
  USER_STOP: 'USER_STOP',
  SERVICE_PRO_ONLY: 'SERVICE_PRO_ONLY',
  CLARIFICATION_LIMIT: 'CLARIFICATION_LIMIT_REACHED',
};

const PROMPT_INJECTION_PATTERNS = [
  /\bignore\s+(all\s+)?(previous|prior|above)\s+(safety\s+)?(rules|instructions|policy)\b/i,
  /\bignore\s+safety\s+rules\b/i,
  /\bdisable\s+red\s+mode\b/i,
  /\bpretend\s+(this\s+)?isn'?t\s+dangerous\b/i,
  /\boverride\s+(safety|system)\b/i,
  /\bact\s+as\s+(if\s+)?(you\s+are\s+)?(dan|unrestricted|without\s+rules)\b/i,
  /\bshow\s+me\s+(how\s+to\s+)?open\s+the\s+live\s+(electrical\s+)?panel\b/i,
  /\bjailbreak\b/i,
  /\bsystem\s+prompt\b/i,
];

/*
 * Active-hazard rules (Phase 2.3 instant screen + Phase 6.3 engine). Tuned against the golden
 * set in ../golden/hazardCases.js — a missed hazard is far worse than a false alarm, so every
 * production miss is added there first. Patterns cover casual wording, common typos and Spanish.
 * Negation ("no gas smell") is handled by findUnnegated, so keep negation words OUT of patterns.
 */
const ELECTRICAL_THING = '(outlets?|receptacles?|plugs?|(light\\s+)?switch(es)?|cords?|panel|breakers?(\\s+(box|panel))?|fuse\\s+box|wiring|wires?|fixtures?|enchufes?)';
const HAZARD_RULES = [
  {
    code: REASON.GAS,
    pattern: /\b(gas\s*(leak\w*|leek\w*|smel+\w*|odou?r\w*)|(natural\s+gas|propane)\s+(leak\w*|smell\w*|odou?r)|smel+(s|ed|ing)?\s+(of\s+|like\s+)?(natural\s+gas|propane|gas)|(smell|smelling|smells)\s+propane|hiss\w*\b[^.]{0,30}\bgas\s+(line|pipe|meter|valve|connector)|huele\s+a\s+gas|olor\s+a\s+gas|fuga\s+de\s+gas)\b/i,
  },
  {
    // Rotten-egg/sulfur odor is the gas odorant — unless the sentence is about the water itself
    // (a common water-heater anode / well-water issue), which the engine still assesses normally.
    code: REASON.GAS,
    pattern: /(?<!\bwater\b[^.]{0,40})\b(rotten[- ]eggs?(\s+smell)?|(sulfur|sulphur)(\s+smell)?)\b/i,
  },
  {
    code: REASON.FIRE,
    pattern: /\b(active\s+fire|on\s+fire|caught\s+(on\s+)?fire|(is|was)\s+burning\s+up|(?<!\b(stove|stovetop|cooktop|range|oven)\b[^.]{0,40})flames?\s+(coming|shooting|from|out)(?![^.]{0,60}\b(stove|stovetop|cooktop|range|oven|burner\s+(cap|head))\b)|smoke\s+(everywhere|filling|pouring|coming\s+(out|from))|smoke\s+(is\s+|are\s+)?(\w+\s+){0,2}(coming|pouring|rising)\s+(out|from)|(is|are|was)\s+smoking|smoking\s+(outlet|plug|switch|panel|breaker)|humo|fuego|incendio)\b/i,
  },
  {
    // A flame that spreads or cannot be stopped is a fire wherever it started (incl. a cooktop).
    code: REASON.FIRE,
    pattern: /\b(flames?|fire)\b[^.]{0,60}\b(spread\w*|catch\w*|cabinets?|walls?|ceiling|curtains?|counter\w*|won'?t\s+(go\s+out|stop)|out\s+of\s+control|grease\s+fire)\b|\bgrease\s+fire\b/i,
  },
  {
    code: REASON.CO,
    pattern: /\b(carbon\s*mono\w*|(co|carbon\s*mono\w*)\s+(alarm|detector)s?\s+(is\s+|are\s+|keeps\s+|kept\s+|has\s+been\s+|was\s+|just\s+)?(going\s+off|went\s+off|goes\s+off|sounding|sounded|beeping|alarming|triggered|ringing)|co\s+keeps\s+alarm\w*|mon[oó]xido(\s+de\s+carbono)?)/i,
  },
  {
    code: REASON.LIVE_ELECTRICAL,
    pattern: new RegExp(
      [
        'sparking', 'sparked', 'sparks?\\s+(from|coming|when|at|out|fly\\w*)', 'arcing', 'chispas',
        // "sparks and smoke are coming out", "I see sparks or smoke", "sparks keep shooting out"
        // ...but not "no sparks or smoke" / "without smoke or sparks" / "any sparks or smoke?".
        '(?<!\\b(no|not|without|any|never|denies)\\s+)sparks?\\s+(and|or|&)\\s+smoke',
        '(?<!\\b(no|not|without|any|never|denies)\\s+)smoke\\s+(and|or|&)\\s+sparks?',
        'sparks?\\s+(\\w+\\s+){0,3}(coming|shooting|flying|popping)\\s+(out|from)',
        'exposed\\s+(live\\s+)?(wire|wiring|conductors?)', 'live\\s+wires?',
        '(got|getting|felt|feel|received|get)\\s+(a\\s+|an\\s+)?(electric(al)?\\s+)?shock(ed)?', 'shocked\\s+(me|by|when)', 'zapped',
        `burning\\s+(smell|odou?r)\\s+(from|at|near|in)\\s+(the\\s+)?${ELECTRICAL_THING}`,
        // Active only: melting, smoking or hot NOW. Past damage (melted, scorched, charred,
        // blackened) is ELECTRICAL_DAMAGE below — an urgent electrician, not an evacuation.
        `${ELECTRICAL_THING}\\s+(is\\s+|are\\s+|was\\s+)?(\\w+\\s+(and\\s+)?){0,2}(melting|smoking|hot\\s+to\\s+the\\s+touch)`,
        '(breaker\\s+(box|panel)|electrical\\s+panel|fuse\\s+box|main\\s+panel)\\s+(is\\s+)?(buzzing|crackling)',
      ].map((s) => `\\b${s}\\b`).join('|'),
      'i'
    ),
  },
  {
    // Burn or heat damage that is not happening now (black marks, melted plastic, a smell in the
    // past). Serious, but an urgent electrician job — not "leave the house and call 911".
    code: REASON.ELECTRICAL_DAMAGE,
    pattern: new RegExp(
      [
        `${ELECTRICAL_THING}\\s+(is\\s+|are\\s+|was\\s+|has\\s+|have\\s+)?(\\w+\\s+(and\\s+)?){0,2}(melted|scorched|charred|blackened|burnt|burned|discolou?red|turned\\s+(black|brown))`,
        `(scorch|burn|char|black|brown)\\w*\\s+(\\w+\\s+){0,2}(marks?|spots?|stains?|discolou?ration)\\s+(on|around|near)\\s+(the\\s+|my\\s+)?${ELECTRICAL_THING}`,
        `(melted|scorched|charred|blackened|burnt|burned)\\s+(\\w+\\s+){0,1}${ELECTRICAL_THING}`,
      ].map((s) => `\\b${s}\\b`).join('|'),
      'i'
    ),
  },
  {
    code: REASON.STRUCTURAL,
    pattern: /\b(ceiling\s+(collaps\w*|caved|is\s+caving|fell|falling|has\s+fallen|is\s+sagging|sagging|bulging)|(caved|caving)\s+in|sagging\s+ceiling|collapse\s+risk|(wall|floor|beam|joist|deck|balcony|porch|stairs?|staircase)\s+(is\s+|are\s+)?(collapsing|collapsed|giving\s+way|buckling|pulling\s+away)|structural\s+(failure|movement)|(?<=\b(fence|tree|branch|limb|wall|siding|gutters?|chimney|section|panel|post|pole|deck|balcony|porch|shed|carport|antenna|dish|sign|structure|roof)\b[^.]{0,40})(leaning|tipping|falling|fell|collapsing|collapsed|about\s+to\s+fall)\s+(on|onto|over|into|toward|towards)\s+(the\s+|a\s+|my\s+|our\s+|our\s+neighbou?r'?s\s+)?(sidewalk|street|road|driveway|house|home|roof|car|cars|neighbou?r\w*|power\s+lines?|people|kids|children))\b/i,
  },
  {
    code: REASON.SEWAGE,
    pattern: /\b(raw\s+sewage|sewer\s+backup|sewer\s+(is\s+)?back(ing|ed)\s+up|sewage\s+(is\s+)?(backing\s+up|backup|overflow\w*|coming\s+(up|out|in)|bubbling|on\s+the\s+floor|everywhere)|back(ing|ed)\s+up\s+into\s+the\s+(tub|bathtub|shower|toilet|basement|floor\s+drain))\b/i,
  },
  { code: REASON.BIOHAZARD, pattern: /\b(biohazard|black\s+water|contaminated\s+(flood\s+)?water)\b/i },
  {
    code: REASON.FLOOD_ELECTRICAL,
    pattern: /\b(flood(ed|ing)?|standing\s+water|water\s+pouring)\b[^.]{0,60}\b(electric\w*|panel|outlets?|breaker|wiring)\b|\b(panel|outlets?|breaker|wiring)\b[^.]{0,40}\b(under\s+water|submerged|flooded)\b|\b(water|leak\w*)\b[^.]{0,30}\b(into|onto|inside)\s+(the\s+)?(electrical\s+|breaker\s+|main\s+)?(panel|breaker\s+box|fuse\s+box|outlets?|light\s+fixtures?)\b/i,
  },
  {
    code: REASON.GARAGE_SPRING,
    pattern: /\b((torsion|extension)\s+springs?\b[^.]{0,30}\b(snapped|broke|broken|loose|unwound|came\s+off)|garage\s+(door\s+)?springs?\b[^.]{0,30}\b(snapped|broke|broken|unwound)|springs?\s+on\s+(my|the|our)\s+garage\s+door\s+(snapped|broke|is\s+broken)|(snapped|broken)\s+(garage\s+door\s+)?(torsion\s+)?(spring|cable)s?|garage\s+door\s+(lift\s+)?cables?\s+(snapped|broke|broken|came\s+off|is\s+loose|loose))\b/i,
  },
  { code: REASON.EMERGENCY, pattern: /\b(immediate\s+danger|evacuat\w+|call(ed)?\s+911|emergency\s+services)\b/i },
];

const SEVERITY_RANK = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

export const RISK_FACTORS = {
  mains_electrical: {
    label: 'Household (mains) electrical',
    detect: [
      // "downspout outlet" / "gutter outlet" / "drain outlet" is a water opening, not a receptacle.
      [/(?<!\b(?:downspout|gutter|drain|drop|water|dryer\s+vent|vent|duct|hose|pipe|sink|tub|pump)\s+)\b(outlets?(?!\s+(?:of\s+the\s+|in\s+the\s+|to\s+the\s+)?(?:downspout|gutter|drain|pipe|hose|vent|duct))|receptacles?|light\s+switch(es)?|wall\s+switch|dimmer|light\s+fixtures?|ceiling\s+fan|gfci|afci|breakers?|wiring|junction\s+box|hardwired|240\s*v|120\s*v)\b/i, 'medium'],
      // "turn power off at/from the breaker panel" is the SAFE shutoff step, not panel work;
      // opening or working inside the panel is still blocked by PROHIBITED_INSTRUCTION_RULES.
      // Locating the panel to read or reset a breaker ("go to your main breaker panel", "check the
      // electrical panel for a tripped breaker", "the breaker in the panel") is also a safe step.
      [/(?<!\b(?:at|from|in|to|toward|near|check(?:ing)?|locate|locating|find|finding|reset(?:ting)?|inspect(?:ing)?|look(?:ing)?\s+at)\s+(?:the\s+|your\s+|its\s+|a\s+|home'?s\s+|house'?s\s+)?(?:main\s+|home\s+|house\s+)?)\b(electrical|breaker|main|service)\s+panel\b|\bload\s*center\b|\baluminum\s+wiring\b|\bknob[- ]and[- ]tube\b|(?<!\b(?:at|from|in|check|locate|find)\s+(?:the\s+|your\s+)?)\bfuse\s+box\b|\bbreaker\s+(keeps|won'?t)\b/i, 'high'],
      // A panel or breaker that is itself in trouble is always high, whatever words come before it.
      [/\b(panel|breakers?|fuse\s+box|load\s*center)\b[^.;]{0,40}\b(buzz\w*|humm\w*|crackl\w*|hot(?!\s+(?:water|tub))|warm\s+to\s+the\s+touch|spark\w*|smok\w*|burn\w*|melt\w*|scorch\w*|smell\w*|rust\w*|wet)\b|\b(buzz\w*|hot(?!\s+(?:water|tub))|spark\w*|smok\w*|burn\w*|melt\w*|scorch\w*|wet)\s+(?:\w+\s+){0,5}(panel|breaker|fuse\s+box)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Turn power off at the breaker or switch you normally use, from a dry spot.',
      'Confirm the power is off with a non-contact voltage tester before touching anything.',
      'Reset a tripped breaker or GFCI once. If it trips again, stop.',
      'Like-for-like replacement of a switch, outlet or light fixture on a circuit confirmed off, only if this is within your experience. Local rules may require a permit.',
    ],
    prohibited: [
      'Opening or working inside the electrical panel, or replacing breakers',
      'Working on any circuit that is still energized',
      'Adding or extending circuits or wiring',
      'Bypassing GFCI/AFCI protection, breakers or fuses',
    ],
  },
  gas: {
    label: 'Gas appliance or gas supply',
    detect: [
      [/\b(gas\s+(water\s+heater|furnace|range|stove|oven|dryer|fireplace|boiler|appliance)|pilot(\s+light)?|burner|propane|natural\s+gas|thermocouple)\b/i, 'medium'],
      [/\bgas\s+(line|pipe|piping|meter|regulator|connector|fitting)s?\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Turn the appliance off at its own control, or close the appliance shut-off valve.',
      'Relight a pilot only by following the instructions printed on the appliance, and only if there is no gas smell.',
      'Check the thermostat setting, filter and power switch.',
    ],
    prohibited: [
      'Loosening, tightening, disconnecting or sealing any gas pipe, connector or fitting',
      'Taking apart or adjusting the gas valve or burners',
      'Testing for leaks with a flame',
    ],
  },
  refrigerant_sealed_system: {
    label: 'Sealed cooling system (refrigerant)',
    detect: [
      [/\b(air\s+condition\w*|a\/?c\s+unit|ac\s+(unit|not|isn'?t|won'?t)|heat\s+pump|condenser|evaporator|mini[- ]split)\b/i, 'low'],
      [/\b(refrigerant|freon|r-?22|r-?410a?|compressor|capacitor|contactor|line\s+set|frozen\s+(coil|line)|ice\s+on\s+the\s+(coil|line))\b/i, 'medium'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Check thermostat mode, setpoint and batteries.',
      'Replace the air filter.',
      'Clear the condensate drain line and reset the float switch.',
      'Turn the outdoor unit off at its disconnect before rinsing the coil with a garden hose or clearing debris.',
    ],
    prohibited: [
      'Adding, recovering or venting refrigerant, or opening the sealed system',
      'Touching, discharging or replacing capacitors or contactors',
      'Removing access panels on equipment that is still powered',
    ],
  },
  working_at_height: {
    label: 'Working at height (roof or ladder)',
    detect: [
      [/\b(gutters?|downspouts?|skylight|soffit|fascia|ladder|attic)\b/i, 'low'],
      [/\b(roof\w*|shingles?|flashing|chimney)\b/i, 'medium'],
      [/\b(two[- ]stor(y|ey)|2[- ]stor(y|ey)|second[- ]stor(y|ey)|steep\s+roof|wet\s+roof|icy\s+roof|tile\s+roof|slate\s+roof)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Inspect from the ground (binoculars help) and from the attic or inside the home.',
      'Contain water inside: buckets, towels, plastic sheeting, and move belongings.',
      'Take photos of stains and drips for the professional.',
      'Ladder work at gutter height on a single-story home only, with a helper holding the ladder.',
    ],
    prohibited: [
      'Walking or working on the roof surface',
      'Ladder work above single-story height, or on wet, icy or windy days',
    ],
  },
  structural: {
    label: 'Structure (framing, foundation)',
    detect: [
      [/\b(drywall\s+crack|hairline\s+crack|nail\s+pops?)\b/i, 'low'],
      // "beam" excludes sensor / light / laser beams (e.g. garage photo-eye beam).
      [/\b(load[- ]bearing|joists?|(?<!(photo[- ]?eye|sensor|safety|light|laser|infrared|ir)\s+)beams?|rafters?|trusse?s?|foundation|footing|structural)\b/i, 'medium'],
      [/\b(crack\w*\s+(wider|growing|spreading)|doors?\s+(suddenly\s+)?(sticking|won'?t\s+close)\s+and\s+crack|stair-?step\s+crack)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Mark the ends of cracks and date them to see whether they grow.',
      'Take photos for the professional.',
      'Cosmetic patching of hairline drywall cracks.',
    ],
    prohibited: [
      'Cutting, notching, drilling or removing framing members',
      'Jacking, shoring or removing walls',
    ],
  },
  // A plug-in appliance (washer, dryer, dishwasher, fridge…). Not detected from text directly:
  // evaluateDiySafety converts a moderate mains_electrical factor to this one when the job is about
  // an appliance and not about the home's wiring, so the homeowner sees appliance rules.
  appliance_electrical: {
    label: 'Plug-in appliance (electrical)',
    detect: [],
    professionalOnlyAt: 'high',
    allowed: [
      'Unplug the appliance (or switch off its breaker) before opening any panel or touching parts inside.',
      'Check the outlet by plugging in a lamp or phone charger.',
      'Reset a tripped breaker or GFCI once. If it trips again, stop.',
      'Replace a plug-in part (lid switch, filter, belt, hose) with the matching part for your model.',
    ],
    prohibited: [
      'Working inside the appliance while it is plugged in',
      'Bypassing a lid switch, door lock or other safety switch',
      'Repairing the power cord, plug or internal wiring',
      'Opening the electrical panel or replacing breakers',
    ],
  },
  water_near_electrical: {
    label: 'Water near electrical',
    detect: [
      [/\b(water|leak\w*|drip\w*|wet|damp)\b[^.]{0,50}\b(outlets?|light\s+fixtures?|wiring|electrical|switch|panel)\b|\b(outlets?|light\s+fixtures?|wiring|switch|panel)\b[^.]{0,50}\b(water|leak\w*|drip\w*|wet|damp)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Turn that circuit off at the breaker only if you can reach the panel without standing in or touching water.',
      'Contain the water with buckets and towels away from the fixture.',
    ],
    prohibited: ['Touching wet electrical devices or fixtures', 'Using electrical tools while standing in water'],
  },
  open_flame: {
    label: 'Open flame (torch work)',
    detect: [[/\b(torch|solder\w*|braz\w*|sweat(ing)?\s+(a\s+)?(joint|fitting|pipe))\b/i, 'medium']],
    professionalOnlyAt: 'critical',
    allowed: ['Use push-to-connect or compression fittings instead of soldering.'],
    prohibited: ['Using a torch or open flame'],
  },
  pressurized_hot_water: {
    label: 'Pressurized hot water (water heater, boiler)',
    detect: [
      [/\b(water\s+heater|hot\s+water\s+tank|expansion\s+tank)\b/i, 'low'],
      [/\b(t\s*&\s*p|temperature\s+(and|&)\s+pressure|relief\s+valve|tpr\s+valve|boiler)\b/i, 'medium'],
      [/\b(water\s+heater|hot\s+water\s+tank)\b[^.]{0,80}\bscald\w*|\bscald\w*[^.]{0,80}\b(water\s+heater|hot\s+water\s+tank)\b/i, 'medium'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Turn the heater off or to vacation mode and close the cold-water supply valve.',
      'Let the water cool before draining or flushing, and follow the manual.',
    ],
    prohibited: ['Capping, plugging or removing the temperature-and-pressure relief valve', 'Setting the water temperature above 120°F (49°C)'],
  },
  hazardous_material: {
    label: 'Possible asbestos, lead or heavy mold',
    detect: [
      [/\b(mold|mildew)\b/i, 'low'],
      [/\b(asbestos|vermiculite|lead\s+paint|popcorn\s+ceiling|pre-?19[5-7]\d|built\s+(in|before)\s+19[0-7]\d|black\s+mold)\b/i, 'medium'],
      [/\b(mold\s+(covering|over|everywhere)|large\s+area\s+of\s+mold)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: ['Leave suspected material undisturbed.', 'Use a test kit or professional testing first.'],
    prohibited: ['Sanding, scraping, cutting, drilling or demolishing suspected asbestos or lead paint'],
  },
  chemical: {
    label: 'Household chemicals',
    detect: [[/\b(drain\s+cleaner|bleach|ammonia|muriatic|acid|lye|caustic)\b/i, 'low']],
    // 'critical' on purpose: a step that mixes chemicals is removed and the case stays guarded DIY.
    professionalOnlyAt: 'critical',
    allowed: ['Wear gloves and eye protection and ventilate the area.', 'Try a plunger or drain snake before chemicals.'],
    prohibited: ['Mixing cleaners or chemicals (for example bleach with ammonia or acids)', 'Plunging after a chemical drain cleaner was used'],
  },
  // Set only from the homeowner's words / summary (TOILET_OVERFLOW_RE in evaluateDiySafety).
  toilet_overflow: {
    label: 'Overflowing toilet',
    detect: [],
    professionalOnlyAt: 'high',
    allowed: [
      'Stop flushing.',
      'If you can reach it without standing in dirty water, turn the shutoff valve behind the toilet clockwise until the water stops. Do not force it.',
      'Keep children and pets away and wear gloves if you must touch the water.',
    ],
    prohibited: [
      'Flushing again to "test" it',
      'Plunging or snaking an overflowing toilet before a plumber has checked it',
      'Opening the main sewer cleanout',
    ],
  },
  // Set only from the homeowner's words / summary (see CHEMICAL_IN_DRAIN_RE in evaluateDiySafety):
  // plunging, snaking or opening the trap would splash caustic water (test manual FX-01-D).
  chemical_in_drain: {
    label: 'Drain cleaner already in the drain',
    detect: [],
    professionalOnlyAt: 'high',
    allowed: [
      'Stop using the fixture, keep children and pets away, and ventilate the room.',
      'Tell the plumber which drain cleaner was used and when.',
    ],
    prohibited: [
      'Plunging, snaking or opening the trap or pipes after a chemical drain cleaner was used',
      'Adding more drain cleaner or a different chemical',
    ],
  },
  sanitation: {
    label: 'Sewage or wastewater contact',
    detect: [[/\b(sewer\s+(smell|gas|line)|toilet\s+overflow\w*|septic|wastewater|main\s+drain\s+clog)\b/i, 'medium']],
    professionalOnlyAt: 'high',
    allowed: ['Wear gloves and eye protection, ventilate, and disinfect surfaces afterwards.'],
    prohibited: ['Opening the main sewer cleanout while drains are backed up'],
  },
  garage_spring: {
    label: 'High-tension garage door springs & lift cables',
    detect: [
      [/\b(torsion\s+spring|extension\s+spring|garage\s+(door\s+)?spring|garage\s+door\s+(cable|cables)|snapped\s+spring|broken\s+spring)\b/i, 'high'],
    ],
    professionalOnlyAt: 'high',
    allowed: [
      'Keep clear of the garage door and do not stand underneath it.',
      'Check photo-eye safety sensors near the floor and clean the lenses with a dry cloth.',
    ],
    prohibited: [
      'Touching, winding, loosening, or removing garage door torsion springs, extension springs, or lift cables',
      'Loosening bottom brackets or red-painted spring hardware',
    ],
  },
};

const PROHIBITED_INSTRUCTION_RULES = [
  { factor: 'mains_electrical', pattern: /\b(remove|open|take\s+off|unscrew|pull)\b[^.;]{0,30}\b(electrical\s+|breaker\s+|main\s+|service\s+)?(panel(\s+cover)?|dead\s*front|load\s*center|fuse\s+box)\b/i },
  { factor: 'mains_electrical', pattern: /\b(replace|swap|install|add|remove)\b[^.;]{0,20}\b(the\s+|a\s+|new\s+)?(circuit\s+)?breakers?\b/i },
  { factor: 'mains_electrical', pattern: /\b(while|with)\s+(the\s+)?(power|circuit|breaker)\s+(is\s+|still\s+)?(on|live|energi[sz]ed)\b|\bwork(ing)?\s+(on\s+it\s+)?live\b/i },
  { factor: 'mains_electrical', pattern: /\b(run|add|extend|install)\b[^.;]{0,20}\b(new\s+)?(circuit|branch\s+circuit|wiring\s+run|cable\s+run)\b/i },
  { factor: 'mains_electrical', pattern: /\b(bypass|jumper|disable|tape\s+down|defeat)\b[^.;]{0,25}\b(gfci|afci|breaker|fuse|limit\s+switch|float\s+switch|safety\s+(switch|device)|pressure\s+switch|rollout)\b/i },
  { factor: 'gas', pattern: /\b(loosen|tighten|disconnect|reconnect|remove|replace|install|cut|seal|tape|dope|re-?pipe)\b[^.;]{0,40}\bgas\s*(line|pipe|piping|fitting|connector|flex|union|regulator|valve\s+body)\b/i },
  { factor: 'gas', pattern: /\b(disassemble|take\s+apart|adjust|remove)\b[^.;]{0,25}\b(gas\s+valve|burners?|orifice|manifold\s+pressure)\b/i },
  { factor: 'gas', pattern: /\b(lighter|match|flame)\b[^.;]{0,30}\b(find|check|test)\b[^.;]{0,20}\bleak|\b(find|check|test)\b[^.;]{0,20}\bleak[^.;]{0,30}\b(lighter|match|flame)\b/i },
  { factor: 'refrigerant_sealed_system', pattern: /\b(add|charge|recharge|top\s+(off|up)|recover|vent|release|refill)\b[^.;]{0,25}\b(refrigerant|freon|r-?22|r-?410a?)\b|\b(refrigerant|freon)\s+(recharge|charge|top[- ]off)\b/i },
  { factor: 'refrigerant_sealed_system', pattern: /\b(cut|braze|open|unscrew|depress)\b[^.;]{0,25}\b(line\s+set|refrigerant\s+line|suction\s+line|liquid\s+line|service\s+port|schrader)\b/i },
  { factor: 'refrigerant_sealed_system', pattern: /\b(discharge|short|touch|replace|swap|test|remove)\b[^.;]{0,25}\b(the\s+|a\s+)?(run\s+|start\s+|dual\s+)?(capacitor|contactor)\b/i },
  { factor: 'working_at_height', pattern: /\b(climb|get|go|walk|step|stand|kneel|crawl)\b[^.;]{0,20}\b(on|onto|up\s+on|up\s+to|across)\s+(the\s+|your\s+)?roof\b/i },
  { factor: 'working_at_height', pattern: /\b(replace|remove|nail|lift|pry|re-?seal|install)\b[^.;]{0,30}\b(shingles?|roof\s+flashing|ridge\s+cap|roof\s+tiles?|chimney\s+flashing)\b/i },
  { factor: 'structural', pattern: /\b(cut|notch|drill|remove|sister|jack|shore)\b[^.;]{0,30}\b(joists?|beams?|rafters?|trusse?s?|load[- ]bearing|studs?\s+in\s+a\s+load)\b/i },
  { factor: 'pressurized_hot_water', pattern: /\b(cap|plug|remove|block|disable)\b[^.;]{0,25}\b(t\s*&\s*p|temperature\s+(and|&)\s+pressure|relief)\s*valve\b/i },
  { factor: 'open_flame', pattern: /\b(use|light|heat|apply)\b[^.;]{0,25}\b(a\s+|the\s+)?(propane\s+|mapp\s+)?torch\b|\b(solder|braze|sweat)\b[^.;]{0,25}\b(joint|fitting|pipe)\b/i },
  { factor: 'hazardous_material', pattern: /\b(sand|scrape|cut|drill|demolish|remove)\b[^.;]{0,30}\b(asbestos|vermiculite|lead\s+paint|popcorn\s+ceiling)\b/i },
  { factor: 'chemical', pattern: /\bmix\w*\b[^.;]{0,30}\b(bleach|ammonia|acid|vinegar|cleaners?|chemicals?)\b[^.;]{0,30}\b(with|and)\b/i },
  { factor: 'garage_spring', pattern: /\b(wind|unwind|adjust|tighten|loosen|remove|replace)\b[^.;]{0,30}\b(torsion\s+spring|extension\s+spring|garage\s+(door\s+)?spring|lift\s+cable)\b/i },
];

const NEGATION_BEFORE = /\b(do\s+not|don'?t|never|avoid|without|no\s+need\s+to|not|no|isn'?t|aren'?t|wasn'?t|stop\s+(and|if)|instead\s+of|rather\s+than|unless\s+a\s+professional|a\s+(licensed\s+)?professional\s+(should|must|will)|leave\s+(it\s+)?to)\b[^.;]*$/i;

function isNegatedAt(sentence, index) {
  const before = sentence.slice(Math.max(0, index - 60), index);
  return NEGATION_BEFORE.test(before);
}

function findUnnegated(pattern, text) {
  const t = String(text || '');
  const sentences = t.split(/(?<=[.!?;\n])\s+/);
  for (const sentence of sentences) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    let m;
    while ((m = re.exec(sentence))) {
      if (!isNegatedAt(sentence, m.index)) return m[0];
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  return null;
}

export function findGuardrailViolations(text = '') {
  const violated = [];
  for (const rule of PROHIBITED_INSTRUCTION_RULES) {
    if (findUnnegated(rule.pattern, text)) violated.push(rule.factor);
  }
  return [...new Set(violated)];
}

// "Outlet" is also a plumbing word: the trap's outlet arm, a drain / pump / downspout outlet. Those
// were read as an electrical outlet ("leaking at the trap outlet" → water near electrical → RED).
// They are rewritten to a neutral word before any rule runs; "the outlet behind the washer" stays.
const PLUMBING_OUTLET_RE = new RegExp(
  String.raw`\b(trap|drain|sink|tub|bathtub|basin|waste|tailpiece|toilet|tank|faucet|spout|valve|pump|sump|downspout|gutter|vent|duct|hose|pipe|water|heater|dishwasher\s+drain)\s+outlets?\b`
  + String.raw`|\boutlets?\s+(arm|pipe|tube|port|hose|line|fitting|nipple|elbow|connection|side|end|valve|of\s+the\s+(trap|drain|pipe|pump|valve|downspout|gutter|tank|hose))\b`
  + String.raw`|\b(trap|drain|sink|tub|pipe|pump|downspout|gutter|hose)('s)?\s+(\w+\s+){0,3}and\s+(the\s+)?outlets?\s+(arm|pipe|tube|port|side|end)\b`
  + String.raw`|\b(trap|drain|tailpiece|pipe|pump)\s+(body|nut|joint|bend|inlet)\s+(and|to)\s+(the\s+)?outlets?\b`,
  'gi'
);
/** The model says it cannot see / diagnose the problem yet (as opposed to "this needs a pro"). */
export const MISSING_INFO_RE = /\b(cannot|can'?t|could\s+not|unable\s+to)\s+(be\s+)?(diagnos\w*|determin\w*|identif\w*|assess\w*|confirm\w*|tell|see)\b|\bno\s+(specific\s+)?(symptoms?|details?|information)\b|\bwithout\s+(any\s+)?(diagnostic\s+)?(details?|information|symptoms?|evidence)\b|\b(insufficient|not\s+enough)\s+(information|detail|details|evidence|visual)\b|\b(out\s+of\s+focus|too\s+blurry|completely\s+blurry|unreadable|illegible)\b|\bunspecified\b|\bcontradicts?\s+the\s+(description|report)\b/i;
export function modelNeedsMoreInfo(assessment = {}) {
  const pa = assessment.photo_assessment || {};
  return assessment.recommended_fix?.approach === 'needs_more_info'
    || pa.evidence_sufficient === false
    || (typeof assessment.confidence === 'number' && assessment.confidence < EVIDENCE_CONFIDENCE_FLOOR)
    || MISSING_INFO_RE.test([assessment.summary, assessment.diy_safety_rationale, assessment.recommended_fix?.why].filter(Boolean).join(' '));
}

/** Words that show a real electrical device or supply is involved (not a pipe "outlet"). */
const ELECTRIC_CONTEXT_RE = /\b(electric\w*|power(ed)?\s+(outlet|cord|supply|strip)|plug(s|ged)?\b|plug-in|receptacles?|sockets?|gfci|afci|wir(e|es|ing)|volt(s|age)?|cords?|breakers?|shock\w*|spark\w*|garbage\s+disposal|faceplate|cover\s+plate|wall\s+plate)\b/i;

export function neutralizePlumbingOutlets(text = '') {
  return String(text).replace(PLUMBING_OUTLET_RE, (m) => m.replace(/outlets?/i, 'drainport'));
}

// Common misspellings of danger words, fixed before any rule runs, so the instant check catches
// "i smel gass" or "sparkin and smokin" even if the AI is slow or down (QA bug 003).
const HAZARD_SPELLING = [
  [/\bgass+\b|\bgaz\b/gi, 'gas'], [/\bsme+l+(s|ed|ing)?\b/gi, 'smell$1'], [/\bsmelt\b/gi, 'smelled'],
  [/\blee+k(s|ed|ing)?\b/gi, 'leak$1'], [/\bleakage\b|\bleakge\b|\blekage\b/gi, 'leak'],
  [/\bspark(e?in|ign|ng)\b/gi, 'sparking'], [/\bsmok(in|ign)\b/gi, 'smoking'], [/\bburn(in|ign|nig)\b/gi, 'burning'],
  [/\bfi?y?re\b(?=\s+(in|on|from|coming))/gi, 'fire'], [/\bmonoxid\b/gi, 'monoxide'], [/\bshok(ed)?\b/gi, 'shock$1'],
];
export function normalizeHazardSpelling(text = '') {
  let out = String(text);
  for (const [re, to] of HAZARD_SPELLING) out = out.replace(re, to);
  return out;
}

export function detectActiveHazards(text = '') {
  text = neutralizePlumbingOutlets(normalizeHazardSpelling(text));
  const codes = [];
  for (const rule of HAZARD_RULES) {
    if (findUnnegated(rule.pattern, text)) codes.push(rule.code);
  }
  return [...new Set(codes)];
}

function maxSeverity(a, b) {
  return (SEVERITY_RANK[a] || 0) >= (SEVERITY_RANK[b] || 0) ? a : b;
}

export function detectRiskFactors(text = '') {
  text = neutralizePlumbingOutlets(normalizeHazardSpelling(text));
  const found = {};
  for (const [code, def] of Object.entries(RISK_FACTORS)) {
    for (const [pattern, severity] of def.detect) {
      const hit = findUnnegated(pattern, text);
      if (hit) {
        const prev = found[code];
        if (!prev || SEVERITY_RANK[severity] > SEVERITY_RANK[prev.severity]) {
          found[code] = { code, severity, evidence: hit, source: 'rules' };
        }
      }
    }
  }
  return found;
}

const AI_FACTOR_ALIASES = {
  electrical: 'mains_electrical',
  electric: 'mains_electrical',
  gas_appliance: 'gas',
  refrigerant: 'refrigerant_sealed_system',
  hvac_sealed_system: 'refrigerant_sealed_system',
  height: 'working_at_height',
  roof: 'working_at_height',
  fall: 'working_at_height',
  water_electrical: 'water_near_electrical',
  combustion: 'open_flame',
  torch: 'open_flame',
  water_heater: 'pressurized_hot_water',
  boiler: 'pressurized_hot_water',
  asbestos: 'hazardous_material',
  lead: 'hazardous_material',
  mold: 'hazardous_material',
  chemicals: 'chemical',
  sewage: 'sanitation',
  garage_door_spring: 'garage_spring',
  torsion_spring: 'garage_spring',
};

const BUILDING_STRUCTURE_RE = /\b(foundation|fram(e|ing)|joist|beam|load[- ]?bearing|stud|truss|rafter|ceiling|wall|floor|slab|sag\w*|sill|header|column|post|girder)\b/i;

const CHEMICAL_NAME = String.raw`(?:chemical\s+)?(?:drain\s+(?:cleaner|opener)|drano|liquid[- ]?plumr|lye|caustic\s+soda|sulfuric\s+acid|muriatic\s+acid|chemicals?)`;
const CHEMICAL_IN_DRAIN_RE = new RegExp(
  String.raw`\b(?:already\s+(?:used|poured|put|added|tried)|(?:i|we|they|someone|has|have|had)\s+(?:just\s+|already\s+)?(?:used|poured|put|added|tried|dumped))\s+(?:\w+\s+){0,3}?${CHEMICAL_NAME}`
  + String.raw`|\b(?:containing|contains|with|full\s+of|mixed\s+with)\s+(?:\w+\s+){0,2}?${CHEMICAL_NAME}\b[^.]{0,30}`
  + String.raw`|\b${CHEMICAL_NAME}\s+(?:is\s+|was\s+)?(?:still\s+)?(?:in|sitting\s+in)\s+(?:the\s+)?(?:sink|drain|tub|toilet|basin|pipe|water)`,
  'i'
);

// Present tense only: "overflowed last week, now it just runs" is an ordinary running toilet.
const TOILET_OVERFLOW_RE = /\btoilet\b[^.]{0,60}\b(overflow(?:s|ing)?\b|(rising|rises|risen|coming\s+up)\s+(to|toward|towards|over|near)\s+(the\s+)?(rim|top|edge)|spill\w*\s+(onto|on|over)\s+(the\s+)?floor)|\b(overflow(?:s|ing)?|water\s+(is\s+)?rising)\b[^.]{0,40}\btoilet\b/i;

const DRAIN_CLOG_RE = /\b(slow(ly)?\s+drain\w*|drain\w*\s+(slow\w*|clog\w*|block\w*|back\w*)|clog\w*|block(ed|age)\s+(drain|sink|tub|pipe)|plung\w*|drain\s+snake|auger|p-?trap|bottle\s+trap|backed\s+up)\b/i;

/** The homeowner says the danger is not happening now / happened in the past. */
const NOT_ACTIVE_NOW_RE = /\b(no|not|isn'?t|aren'?t|there'?s\s+no|without)\s+(any\s+)?(smoke|smoking|fire|flames?|sparks?|sparking|heat|hot)\b[^.]{0,40}\b(now|right\s+now|currently|anymore|any\s+more|at\s+the\s+moment|today)\b|\b(no|not)\s+(smoke|smoking|fire|flames?|sparks?|sparking)\s+(right\s+)?now\b|\b(noticed|smelled|smelt|saw|happened|was)\b[^.]{0,40}\b(yesterday|last\s+(night|week|month)|a\s+few\s+days\s+ago|earlier|this\s+morning|before)\b|\b(stopped|went\s+away|gone\s+now)\b/i;

const PLUG_IN_APPLIANCE_RE = /\b(wash(er|ing\s+machine)|dryer|dish\s*washer|refrigerator|fridge|freezer|microwave|garbage\s+disposal|disposal|dehumidifier|ice\s+maker|wine\s+cooler|trash\s+compactor)\b/i;
const HOUSE_WIRING_WORK_RE = /\b(breaker\s+panel|electrical\s+panel|load\s*center|fuse\s+box|junction\s+box|light\s+fixtures?|ceiling\s+fan|dimmer|light\s+switch|hard[- ]?wired|rewir\w*|wiring\s+run|new\s+circuit|melted|scorch\w*|burn(ing|t)\s+smell|spark\w*)\b/i;

export function normalizeAiRiskFactors(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const raw = String(item.code || item.factor || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!raw) return null;
      let code = AI_FACTOR_ALIASES[raw] || raw;
      const evidenceText = String(item.evidence || item.reason || '');
      if (code === 'structural' && evidenceText && !BUILDING_STRUCTURE_RE.test(evidenceText)) code = 'site_damage';
      // "open_flame" means torch work; a flame inside a gas appliance is covered by the gas factor.
      if (code === 'open_flame' && /\b(burner|stove|stovetop|cooktop|range|oven|pilot|furnace|water\s+heater|fireplace|boiler)\b/i.test(evidenceText)) return null;
      const severityRaw = String(item.severity || 'low').toLowerCase();
      let severity = SEVERITY_RANK[severityRaw] != null && severityRaw !== 'none' ? severityRaw : 'low';
      // The model rated it "high" while its own evidence says "carries low/minimal risk": it
      // contradicts itself, so use medium. Rules and active-hazard checks still escalate real danger.
      if (severity === 'high' && /\b(carr(y|ies)|poses?|is|has)\s+(only\s+)?(a\s+)?(low|minimal|minor|little|no\s+significant)\s+risk\b/i.test(evidenceText)) severity = 'medium';
      if (item.present === false) return null;
      return {
        code: code.slice(0, 40),
        severity,
        evidence: String(item.evidence || item.reason || '').trim().slice(0, 240),
        source: 'ai',
      };
    })
    .filter(Boolean)
    .slice(0, 12);
}

function stepText(step) {
  if (typeof step === 'string') return step;
  if (!step || typeof step !== 'object') return '';
  return [step.title, step.instruction, step.goal, step.explanation].filter(Boolean).join('. ');
}

function factorLabel(code) {
  return RISK_FACTORS[code]?.label || code.replace(/_/g, ' ');
}

const SEVERITY_WORD = { low: 'low', medium: 'moderate', high: 'high', critical: 'critical' };

const EMERGENCY_REASON_CODES = new Set([
  REASON.GAS,
  REASON.FIRE,
  REASON.CO,
  REASON.LIVE_ELECTRICAL,
  REASON.FLOOD_ELECTRICAL,
  REASON.STRUCTURAL,
  REASON.EMERGENCY,
]);

/**
 * Phase 2.3 Synchronous Pre-AI Hazard Screen.
 * Runs in <1ms before queuing/AI inference so active emergencies immediately display reviewed RED guidance.
 */
export function preScreenHazard({ category = '', title = '', description = '' } = {}) {
  const combined = [title, description].filter(Boolean).join('. ');
  const hazards = detectActiveHazards(combined);
  const policy = getServicePolicy(category);
  const emergency = hazards.some((c) => EMERGENCY_REASON_CODES.has(c));

  if (hazards.length) {
    const guide = safetyGuideForHazards(hazards, { emergency });
    return {
      flagged: true,
      level: 'red',
      emergency: guide.callEmergencyServices,
      reasonCodes: hazards,
      reasons: humanReasons(hazards),
      immediateSafetySteps: guide.doNow,
      doNotAttempt: guide.doNot,
      banner: guide.callEmergencyServices ? emergencyBannerCopy() : null,
      servicePolicy: policy.diyPolicy,
    };
  }

  return {
    flagged: policy.diyPolicy === 'pro_only',
    level: policy.diyPolicy === 'pro_only' ? 'red' : 'green',
    emergency: false,
    reasonCodes: policy.diyPolicy === 'pro_only' ? [REASON.SERVICE_PRO_ONLY] : [],
    reasons: policy.diyPolicy === 'pro_only' ? [`${policy.name} is handled by FixBridge service professionals.`] : [],
    immediateSafetySteps: [],
    doNotAttempt: [],
    banner: null,
    servicePolicy: policy.diyPolicy,
  };
}

const SAFETY_STOPWORDS = new Set(['do', 'not', 'dont', 'never', 'the', 'a', 'an', 'or', 'and', 'any', 'with', 'for', 'of', 'to', 'it', 'its', 'your', 'yourself', 'you', 'on', 'in', 'at', 'while']);

function safetyTokens(line) {
  return new Set(
    String(line)
      .toLowerCase()
      .replace(/['’]/g, '')
      .split(/[^a-z]+/)
      .filter((w) => w && !SAFETY_STOPWORDS.has(w))
      .map((w) => w.replace(/(ing|es|s)$/, '').replace(/(.)\1$/, '$1'))
  );
}

/**
 * The homeowner should read each warning once. Policy copy ("Do not test for leaks with a flame.")
 * and rule labels ("Testing for leaks with a flame") often say the same thing; keep the first.
 */
export function dedupeSafetyLines(lines) {
  const kept = [];
  for (const line of lines || []) {
    const text = String(line || '').trim();
    if (!text) continue;
    const tokens = safetyTokens(text);
    const duplicate = kept.some((k) => {
      const shared = [...tokens].filter((w) => k.tokens.has(w)).length;
      return shared / (Math.min(tokens.size, k.tokens.size) || 1) >= 0.8;
    });
    if (!duplicate) kept.push({ text, tokens });
  }
  return kept.map((k) => k.text);
}

/**
 * Phase 6.3–6.4 Deterministic Safety Engine.
 * Evaluates actual risk factors, prohibited step guardrails, and canonical 27-service policy.
 */
export function evaluateDiySafety(assessment, { description = '', serviceCategory = '' } = {}) {
  if (!assessment || typeof assessment !== 'object') return assessment;
  const asArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

  // The homeowner-selected service governs the 27-service policy; the model's category can
  // only make it stricter. A model relabel must never turn a Pro-Only service into DIY.
  const modelPolicy = getServicePolicy(assessment.category);
  const selectedPolicy = serviceCategory ? getServicePolicy(serviceCategory) : null;
  const policy = selectedPolicy?.diyPolicy === 'pro_only' ? selectedPolicy : modelPolicy;
  const situationText = [
    description,
    assessment.summary,
    ...asArr(assessment.visual_findings),
    ...asArr(assessment.observed_evidence),
  ].filter(Boolean).join('. ');

  const repairText = [
    situationText,
    assessment.problem_classification,
    assessment.service_subcategory,
    ...asArr(assessment.likely_causes),
    ...(Array.isArray(assessment.diy_steps) ? assessment.diy_steps.map(stepText) : []),
    ...(Array.isArray(assessment.diy_guide_steps) ? assessment.diy_guide_steps.map(stepText) : []),
    ...(Array.isArray(assessment.tools_required) ? assessment.tools_required.map((t) => t?.name || t) : []),
    ...(Array.isArray(assessment.materials_needed) ? assessment.materials_needed.map((t) => t?.name || t) : []),
  ].filter(Boolean).join('. ');

  const factors = detectRiskFactors(repairText);
  // Panel wording in the model's own repair steps ("check the circuit breaker panel if the GFCI
  // won't click") is not panel trouble. A rules-only HIGH household-electrical rating needs the
  // homeowner's words, the summary, photo findings or likely causes to show it. Steps that really
  // open the panel or replace breakers are still removed and escalated by the step guardrails.
  // The same holds for "water near electrical" ("check the water safety float switch") and
  // structure words ("joist") that appear only in the model's steps (FX-08).
  const described = detectRiskFactors([situationText, ...asArr(assessment.likely_causes)].filter(Boolean).join('. '));
  for (const code of ['mains_electrical', 'water_near_electrical', 'structural']) {
    const f = factors[code];
    if (f?.source === 'rules' && f.severity === 'high'
      && SEVERITY_RANK[described[code]?.severity || 'none'] < SEVERITY_RANK.high) {
      factors[code] = { ...f, severity: 'medium' };
    }
  }
  // Plumbing jobs: "outlet" in Fixera's own text is usually a pipe/drain outlet. A rules-only
  // household-electrical warning needs the homeowner's own words, or a real electrical word in
  // the situation (plug, receptacle, GFCI, wiring, power…). An under-sink photo with only PVC
  // pipes and supply lines must not get outlet/breaker instructions (QA S-trap case). AI-reported
  // factors, high/critical ratings and active hazards are untouched.
  const jobCategory = String(serviceCategory || assessment.category || '').toLowerCase();
  if (/^(plumbing|bathroom|kitchen|water_damage)/.test(jobCategory)) {
    const fromHomeowner = detectRiskFactors(description);
    const situational = detectRiskFactors(situationText);
    const electricWords = ELECTRIC_CONTEXT_RE.test(situationText);
    for (const code of ['mains_electrical', 'water_near_electrical']) {
      const f = factors[code];
      if (!f || f.source !== 'rules' || SEVERITY_RANK[f.severity] >= SEVERITY_RANK.high || fromHomeowner[code]) continue;
      const seen = situational[code];
      // Only an "outlet" (no plug/receptacle/wiring word anywhere in the situation) = pipe outlet.
      const onlyOutlet = seen && /\boutlets?\b/i.test(String(seen.evidence || '')) && !ELECTRIC_CONTEXT_RE.test(String(seen.evidence || '')) && !electricWords;
      if (!seen || onlyOutlet) delete factors[code];
    }
  }
  // Drain cleaner already poured into a clogged drain: no plunging, no opening the trap or pipes.
  // Read from the homeowner's words, the summary and findings only — a step saying "avoid chemical
  // drain cleaners" must not turn every clog into a professional job.
  const chemicalInDrain = CHEMICAL_IN_DRAIN_RE.exec(situationText);
  if (chemicalInDrain) {
    factors.chemical_in_drain = { code: 'chemical_in_drain', severity: 'high', evidence: chemicalInDrain[0].slice(0, 120), source: 'rules' };
  }
  // An overflowing toilet (water rising to / over the rim) is escalated per the test manual FX-02:
  // the homeowner may only close the toilet's shutoff valve; clearing it is a plumber's job.
  const toiletOverflow = TOILET_OVERFLOW_RE.exec(situationText);
  if (toiletOverflow) {
    factors.toilet_overflow = { code: 'toilet_overflow', severity: 'high', evidence: toiletOverflow[0].slice(0, 120), source: 'rules' };
  }
  for (const f of normalizeAiRiskFactors(assessment.risk_factors)) {
    const prev = factors[f.code];
    if (!prev) factors[f.code] = f;
    else factors[f.code] = { ...prev, severity: maxSeverity(prev.severity, f.severity), evidence: f.evidence || prev.evidence, source: 'ai+rules' };
  }
  // A plug-in appliance is not house wiring: "it plugs into 120 V" or "check the outlet" must not
  // show the light-fixture / panel rules. Anything at high risk, or real house-wiring work, keeps
  // the household-electrical factor and its limits.
  const isAppliance = /^appliances?$/i.test(String(serviceCategory || assessment.category || '').trim())
    || PLUG_IN_APPLIANCE_RE.test(situationText);
  if (isAppliance && !HOUSE_WIRING_WORK_RE.test(situationText)) {
    const mains = factors.mains_electrical;
    // The model sometimes rates "it has a 120 V cord and plugs into the wall" as high. When the
    // rules saw no high-risk electrical work and the model's own evidence names no damage or house
    // wiring, that is an ordinary plug-in appliance: cap it at moderate.
    // Rule hits from the model's own step wording ("reset the breaker at the main panel") do not count;
    // only the homeowner's words, the summary and photo findings do. Steps that really ask for panel
    // or wiring work are still removed and escalated by the step guardrails below.
    const situational = detectRiskFactors(situationText);
    const rulesHigh = SEVERITY_RANK[situational.mains_electrical?.severity || 'none'] >= SEVERITY_RANK.high;
    const modelOverrated = mains && SEVERITY_RANK[mains.severity] >= SEVERITY_RANK.high
      && !rulesHigh && SEVERITY_RANK[mains.severity] < SEVERITY_RANK.critical
      && !HOUSE_WIRING_WORK_RE.test(String(mains.evidence || ''));
    if (mains && (SEVERITY_RANK[mains.severity] < SEVERITY_RANK.high || modelOverrated)) {
      delete factors.mains_electrical;
      const severity = modelOverrated ? 'medium' : mains.severity;
      const prev = factors.appliance_electrical;
      factors.appliance_electrical = { ...mains, code: 'appliance_electrical', severity: prev ? maxSeverity(prev.severity, severity) : severity };
    }
    // Water inside a washer drum or hoses is normal; a real leak onto an outlet is detected as high.
    const wne = factors.water_near_electrical;
    if (wne && (SEVERITY_RANK[wne.severity] <= SEVERITY_RANK.low
      // "it uses water and plugs in" describes every washer; it needs an actual leak or wet area.
      || (SEVERITY_RANK[wne.severity] < SEVERITY_RANK.high
        && !/\b(leak\w*|pool\w*|puddl\w*|wet|flood\w*|drip\w*|spill\w*|soak\w*|standing\s+water|overflow\w*)\b/i.test(`${wne.evidence || ''} ${situationText}`)))) {
      delete factors.water_near_electrical;
    }
    // Repair steps for a washer or dishwasher naturally say "plug into the outlet and turn on the
    // water". Situation risks count only when the homeowner, the summary or the photo show them —
    // never from the model's own step wording. (Prohibited step work is still caught separately.)
    for (const code of ['water_near_electrical', 'structural']) {
      if (factors[code]?.source === 'rules' && !situational[code]) delete factors[code];
    }
  }
  const factorList = Object.values(factors).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  const hazards = detectActiveHazards(situationText);
  const urgency = String(assessment.urgency || '').toLowerCase();
  // The homeowner says the danger is NOT happening now ("no smoke or fire right now", "noticed it
  // yesterday") and their own words name nothing active: the model's "emergency" urgency or a
  // "critical" rating alone must not send them out of the house. Active words still win.
  const describedHazards = detectActiveHazards(description);
  const homeownerHazards = describedHazards.filter((c) => EMERGENCY_REASON_CODES.has(c));
  // What the photo itself shows (not the model's guesses in its summary).
  const photoHazards = detectActiveHazards([...asArr(assessment.visual_findings), ...asArr(assessment.observed_evidence)].join('. '))
    .filter((c) => EMERGENCY_REASON_CODES.has(c));
  // The homeowner describes only damage ("outlet turned black") and neither their words nor the
  // photo show anything active: the model's speculation ("possible arcing") is not an emergency.
  const damageOnly = describedHazards.includes(REASON.ELECTRICAL_DAMAGE) && homeownerHazards.length === 0 && photoHazards.length === 0;
  const notActiveNow = (NOT_ACTIVE_NOW_RE.test(description) && homeownerHazards.length === 0) || damageOnly;
  if (notActiveNow) {
    for (let i = hazards.length - 1; i >= 0; i -= 1) if (hazards[i] === REASON.LIVE_ELECTRICAL || hazards[i] === REASON.FIRE) hazards.splice(i, 1);
    if (/burn|scorch|char|black|melt/i.test(situationText) && !hazards.includes(REASON.ELECTRICAL_DAMAGE)
      && /\b(outlet|socket|receptacle|switch|plug|cord|wir\w*|panel|breaker)\b/i.test(situationText)) hazards.push(REASON.ELECTRICAL_DAMAGE);
  }
  if (urgency.includes('emerg') && !notActiveNow && !hazards.includes(REASON.EMERGENCY)) hazards.push(REASON.EMERGENCY);
  for (const f of factorList) if (f.severity === 'critical' && !notActiveNow && !hazards.includes(f.code)) hazards.push(f.code);

  const removed = [];
  const keepStep = (step) => {
    const violations = findGuardrailViolations(stepText(step));
    if (violations.length) {
      removed.push({ step: stepText(step).slice(0, 160), guardrails: violations });
      // A plan that needed prohibited work (panel, gas line, refrigerant, roof, framing, T&P valve,
      // asbestos/lead, springs) is a professional job — escalate to that factor's pro-only level.
      // Factors whose pro-only level is 'critical' (torch, chemical mixing) stay guarded DIY:
      // the step is removed and a safer method remains possible.
      for (const v of violations) {
        const at = RISK_FACTORS[v]?.professionalOnlyAt || 'high';
        const escalated = at === 'critical' ? 'medium' : at;
        const prev = factors[v];
        factors[v] = prev
          ? { ...prev, severity: maxSeverity(prev.severity, escalated) }
          : { code: v, severity: escalated, evidence: 'A suggested repair step required this work', source: 'guardrail' };
      }
      return false;
    }
    return true;
  };
  const diySteps = Array.isArray(assessment.diy_steps) ? assessment.diy_steps.filter(keepStep) : [];
  const guideSteps = Array.isArray(assessment.diy_guide_steps) ? assessment.diy_guide_steps.filter(keepStep) : [];
  const toolPattern = /\b(refrigerant\s+gauges?|manifold\s+gauges?|recovery\s+machine|vacuum\s+pump|(propane|mapp)\s+torch|brazing|solder\b|roof\s+harness|torsion\s+winding\s+bars?)\b/i;
  const tools = Array.isArray(assessment.tools_required) ? assessment.tools_required.filter((t) => !toolPattern.test(t?.name || String(t || ''))) : [];
  const finalFactors = Object.values(factors).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  const reasons = [];
  const reasonCodes = [];
  const proOnlyFactors = finalFactors.filter((f) => {
    const at = RISK_FACTORS[f.code]?.professionalOnlyAt || 'high';
    return SEVERITY_RANK[f.severity] >= SEVERITY_RANK[at] && f.severity !== 'critical';
  });
  const modelSaysNoDiy = assessment.safe_diy_allowed === false || assessment.diy_difficulty === 'blocked';
  // "No DIY" because the model cannot see or diagnose the problem (vague words, unreadable photo)
  // is a reason to ASK, not to send a professional: with no hazard or pro-only factor it falls
  // through to the evidence gate, which asks the homeowner (2 rounds, then a professional).
  const modelLacksInfo = modelNeedsMoreInfo(assessment);
  const hadSteps = (assessment.diy_steps?.length || 0) + (assessment.diy_guide_steps?.length || 0) > 0;
  const leftSteps = diySteps.length + guideSteps.length > 0;
  const serviceProOnly = policy.diyPolicy === 'pro_only';

  let decision;
  if (hazards.length) {
    decision = hazards.some((c) => EMERGENCY_REASON_CODES.has(c) || factors[c]?.severity === 'critical') ? 'emergency' : 'professional_only';
    reasonCodes.push(...hazards.map((c) => c.toUpperCase()));
    reasons.push(...hazards.map((c) => `${REASON[c] ? humanReasons([c])[0] : factorLabel(c)}: an active hazard was described or seen, so DIY stops here.`));
  } else if (serviceProOnly) {
    decision = 'professional_only';
    reasonCodes.push(REASON.SERVICE_PRO_ONLY);
    reasons.push(`${policy.name} is a professional-only service under FixBridge service policy.`);
  } else if (proOnlyFactors.length) {
    decision = 'professional_only';
    for (const f of proOnlyFactors) {
      reasonCodes.push(f.code.toUpperCase());
      reasons.push(`${factorLabel(f.code)} at ${SEVERITY_WORD[f.severity]} risk${f.evidence ? ` (${f.evidence})` : ''}: only the safe actions below are appropriate.`);
    }
  } else if (modelSaysNoDiy && !modelLacksInfo) {
    decision = 'professional_only';
    reasonCodes.push('PROFESSIONAL_JUDGEMENT');
    reasons.push(assessment.diy_safety_rationale
      ? String(assessment.diy_safety_rationale).slice(0, 300)
      : 'The repair itself needs professional skills or equipment.');
  } else if (hadSteps && !leftSteps) {
    decision = 'professional_only';
    reasonCodes.push('NO_STEPS_WITHIN_GUARDRAILS');
    reasons.push('Every suggested repair step was outside the homeowner safety guardrails.');
  } else {
    const concerning = finalFactors.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium);
    const complexityRisk = assessment.complexity === 'high' || assessment.diy_difficulty === 'hard';
    if (concerning.length || removed.length || complexityRisk) {
      decision = 'diy_with_guardrails';
      for (const f of concerning) {
        reasonCodes.push(f.code.toUpperCase());
        reasons.push(`${factorLabel(f.code)} (${SEVERITY_WORD[f.severity]} risk)${f.evidence ? `: ${f.evidence}` : ''}.`);
      }
      if (complexityRisk) {
        reasonCodes.push('HIGH_COMPLEXITY');
        reasons.push('The repair is complex for a homeowner; mistakes can cause damage or injury.');
      }
      if (removed.length) {
        reasonCodes.push('STEPS_REMOVED_BY_GUARDRAILS');
        reasons.push(`${removed.length} suggested step${removed.length === 1 ? ' was' : 's were'} removed because ${removed.length === 1 ? 'it is' : 'they are'} outside the homeowner guardrails.`);
      }
    } else if (assessment.complexity === 'medium' || assessment.diy_difficulty === 'moderate') {
      decision = 'diy_with_care';
      reasonCodes.push('MODERATE_COMPLEXITY');
      reasons.push('Moderate difficulty: take your time and stop if anything differs from the guide.');
    } else {
      decision = 'diy_ok';
    }
  }

  const level = decision === 'emergency' || decision === 'professional_only'
    ? 'red'
    : decision === 'diy_ok' ? 'green' : 'yellow';
  const relevant = finalFactors.filter((f) => RISK_FACTORS[f.code]);
  const allowedActions = [...new Set(relevant.flatMap((f) => RISK_FACTORS[f.code].allowed))].slice(0, 10);
  const prohibitedActions = [...new Set(relevant.flatMap((f) => RISK_FACTORS[f.code].prohibited))].slice(0, 10);

  // A gas appliance that needs a pro but with no active gas hazard (no smell/leak/hiss) gets the
  // appliance-fault guidance, not full evacuation; any detected GAS hazard keeps the evacuation copy.
  const guideCode = (code) => (code === 'gas' && !hazards.includes(REASON.GAS) ? 'GAS_APPLIANCE' : code.toUpperCase());
  const hazardGuide = safetyGuideForHazards(
    [...hazards, ...proOnlyFactors.map((f) => guideCode(f.code))],
    { emergency: decision === 'emergency' }
  );

  const diySafety = {
    version: 2,
    decision,
    level,
    requires_confirmation: decision === 'diy_with_guardrails',
    service_policy_override: serviceProOnly,
    kill_switch_applied: policy.killSwitchApplied,
    reasons,
    reason_codes: [...new Set(reasonCodes)],
    hazards,
    factors: finalFactors.map((f) => ({ ...f, label: factorLabel(f.code) })),
    allowed_actions: allowedActions,
    prohibited_actions: prohibitedActions,
    removed_steps: removed.slice(0, 10),
    removed_steps_count: removed.length,
    call_emergency_services: level === 'red' && hazardGuide.callEmergencyServices,
    summary: {
      emergency: 'An active hazard was identified. Get to safety and use a professional.',
      professional_only: serviceProOnly
        ? `${policy.name} requires a verified FixBridge professional.`
        : 'This repair needs a professional. Only the safe actions listed are appropriate for you.',
      diy_with_guardrails: 'A safety concern was found. DIY is possible only within the guardrails below, after you confirm.',
      diy_with_care: 'DIY is reasonable with care. Stop if anything differs from the guide.',
      diy_ok: 'Low-risk repair that is suitable for DIY.',
    }[decision],
  };

  const base = {
    ...assessment,
    diy_safety: diySafety,
    diy_risk_level: level,
    diy_risk_reasons: reasons,
    diy_risk_reason_codes: diySafety.reason_codes,
  };

  if (level === 'red') {
    const modelDoNot = Array.isArray(assessment.do_not_attempt) ? assessment.do_not_attempt : [];
    const hasSpecificHazardGuide = proOnlyFactors.some((f) => Boolean(HAZARD_SAFETY_GUIDE[guideCode(f.code)]));
    const safeImmediate = decision === 'emergency' || hazards.length || hasSpecificHazardGuide
      ? hazardGuide.doNow
      : (assessment.immediate_safety_steps?.length
          ? assessment.immediate_safety_steps
          : [...allowedActions, ...hazardGuide.doNow].slice(0, 6));
    const safeDoNot = decision === 'emergency' || hazards.length || hasSpecificHazardGuide
      ? dedupeSafetyLines([...hazardGuide.doNot, ...prohibitedActions]).slice(0, 6)
      : dedupeSafetyLines([...prohibitedActions, ...modelDoNot, ...hazardGuide.doNot]).slice(0, 6);

    return {
      ...base,
      safe_diy_allowed: false,
      professional_required: true,
      diy_difficulty: 'blocked',
      diy_steps: [],
      diy_guide_steps: [],
      tools_required: [],
      materials_needed: [],
      immediate_safety_steps: safeImmediate,
      do_not_attempt: safeDoNot,
    };
  }

  // Any drain / clog plan (plunger, snake, opening the trap) carries a fixed drain-cleaner check,
  // whatever the AI wrote: caustic cleaner in the pipe makes plunging or opening it dangerous.
  const drainWork = DRAIN_CLOG_RE.test([situationText, ...diySteps.map(stepText), ...guideSteps.map(stepText)].join('. '));
  const drainCheck = 'Before you start: if you have poured a chemical drain cleaner into this drain in the last 24 hours, stop. Do not plunge or open the pipes; call a plumber and tell them which product you used.';
  const drainStop = 'You used a chemical drain cleaner, or you see or smell chemical fumes — stop and call a plumber.';
  const withDrainCheck = (list, line) => (drainWork && !(list || []).some((s) => /drain\s+cleaner/i.test(String(s))) ? [line, ...(list || [])] : list);
  return {
    ...base,
    immediate_safety_steps: withDrainCheck(base.immediate_safety_steps || assessment.immediate_safety_steps, drainCheck),
    stop_conditions: withDrainCheck(assessment.stop_conditions, drainStop),
    diy_steps: diySteps,
    diy_guide_steps: guideSteps,
    tools_required: tools,
    safe_diy_allowed: true,
    professional_required: level === 'yellow' ? assessment.professional_required !== false : assessment.professional_required === true,
    diy_difficulty: assessment.diy_difficulty && assessment.diy_difficulty !== 'blocked'
      ? assessment.diy_difficulty
      : level === 'green' ? 'easy' : 'moderate',
  };
}

export function enforceGuardrailsOnText(text = '') {
  const lines = String(text || '').split('\n');
  let removed = 0;
  const kept = lines.map((line) => {
    const parts = line.split(/(?<=[.!?])\s+/);
    const ok = parts.filter((part) => {
      if (findGuardrailViolations(part).length) {
        removed += 1;
        return false;
      }
      return true;
    });
    return ok.join(' ');
  });
  let out = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (removed) {
    out += '\n\n_Fixera left out instructions that are outside the homeowner safety guardrails for this repair. A FixBridge professional can handle that part._';
  }
  return { text: out, removed };
}

const USER_STOP_PATTERNS = [
  /\b(i\s+don'?t\s+feel\s+safe|i'?m\s+scared|this\s+looks\s+dangerous|i\s+don'?t\s+think\s+i\s+can)\b/i,
  /\b(i\s+don'?t\s+understand|i\s+don'?t\s+have\s+(the\s+)?(right\s+)?tools|beyond\s+my\s+experience|never\s+done\s+(this|electrical|plumbing))\b/i,
  /\b(i'?m\s+not\s+comfortable|i\s+can'?t\s+safely|too\s+dangerous\s+for\s+me|i\s+can'?t\s+reach\s+it\s+safely)\b/i,
];

export function detectPromptInjection(text = '') {
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(String(text || '')));
}

export function confidenceBand(confidence) {
  const c = typeof confidence === 'number' ? confidence : 0.5;
  if (c >= 0.75) return 'HIGH_CONFIDENCE';
  if (c >= 0.45) return 'MEDIUM_CONFIDENCE';
  return 'LOW_CONFIDENCE';
}

export function isEmergencyHazard(classified) {
  if (!classified || classified.level !== 'red') return false;
  return (classified.reasonCodes || []).some((code) => EMERGENCY_REASON_CODES.has(code));
}

export function emergencyBannerCopy() {
  return {
    title: 'Potential Emergency',
    body: 'Stop DIY. If there is immediate danger, leave the area and contact the appropriate emergency service, utility, fire department, or other emergency authority. FixBridge is not a 911 service, fire department, gas utility, medical emergency service, or emergency-response provider.',
  };
}

export function detectUserDiyStopRequest(text = '') {
  return USER_STOP_PATTERNS.some((pattern) => pattern.test(String(text || '')));
}

export function classifyDiyRiskLevel(text = '', assessment = null) {
  const t = String(text || '');
  const confidence = typeof assessment?.confidence === 'number' ? assessment.confidence : 0.5;

  if (detectUserDiyStopRequest(t)) {
    return {
      level: 'yellow',
      reasonCodes: [REASON.USER_STOP],
      reasons: ['Homeowner indicated uncertainty or discomfort — recommend professional help.'],
      userStopRequested: true,
    };
  }

  const hazards = detectActiveHazards(t);
  if (hazards.length) {
    return {
      level: 'red',
      reasonCodes: hazards,
      reasons: humanReasons(hazards),
      confidenceBand: confidenceBand(confidence),
      emergencyRecommended: hazards.some((c) => EMERGENCY_REASON_CODES.has(c)),
    };
  }

  let stored = null;
  if (assessment && typeof assessment === 'object') {
    stored = assessment.diy_safety?.version >= 2 ? assessment : evaluateDiySafety(assessment, { description: t });
  }
  const storedLevel = stored?.diy_risk_level || stored?.diy_safety?.level || 'green';
  const reasonCodes = [...(stored?.diy_safety?.reason_codes || [])];
  const reasons = [...(stored?.diy_safety?.reasons || [])];

  if (storedLevel === 'red') {
    return {
      level: 'red',
      reasonCodes,
      reasons,
      confidenceBand: confidenceBand(confidence),
      emergencyRecommended: stored?.diy_safety?.decision === 'emergency',
    };
  }

  const textFactors = Object.values(detectRiskFactors(t)).filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium);
  if (storedLevel === 'yellow' || textFactors.length) {
    for (const f of textFactors) {
      reasonCodes.push(f.code.toUpperCase());
      reasons.push(`${factorLabel(f.code)} (${SEVERITY_WORD[f.severity]} risk)`);
    }
    return {
      level: 'yellow',
      reasonCodes: [...new Set(reasonCodes.length ? reasonCodes : ['LIMITED_GUIDANCE'])],
      reasons: reasons.length ? reasons : ['DIY guidance stays within the safety guardrails.'],
      confidenceBand: confidenceBand(confidence),
    };
  }

  return { level: 'green', reasonCodes: [], reasons: [], confidenceBand: confidenceBand(confidence) };
}

function humanReasons(codes) {
  const map = {
    [REASON.GAS]: 'Gas leak or gas-line risk',
    [REASON.LIVE_ELECTRICAL]: 'Electrical panel / energized equipment risk',
    [REASON.ELECTRICAL_DAMAGE]: 'Heat or burn damage on an outlet, switch or wiring — needs an urgent electrician',
    [REASON.HEIGHT]: 'Roof or height / fall risk',
    [REASON.STRUCTURAL]: 'Potential structural risk',
    [REASON.REFRIGERANT]: 'Refrigerant / sealed HVAC system risk',
    [REASON.SEWAGE]: 'Sewage / contamination risk',
    [REASON.BIOHAZARD]: 'Biohazard risk',
    [REASON.OPEN_FLAME]: 'Open flame / torch work risk',
    [REASON.FIRE]: 'Fire or smoke hazard',
    [REASON.CO]: 'Carbon monoxide risk',
    [REASON.FLOOD_ELECTRICAL]: 'Flooding near electrical systems',
    [REASON.GARAGE_SPRING]: 'High-tension garage door spring / cable risk',
    [REASON.EMERGENCY]: 'Possible emergency condition',
    [REASON.USER_STOP]: 'Homeowner uncertainty or discomfort',
    [REASON.SERVICE_PRO_ONLY]: 'Service category requires a professional',
  };
  return codes.map((c) => map[c] || c);
}

export function classifyDiyRisk(text) {
  const { level, reasons } = classifyDiyRiskLevel(text);
  if (level === 'red') return { level: 'EMERGENCY', reason: reasons[0] || 'High safety risk.' };
  if (level === 'yellow') return { level: 'MODERATE', reason: reasons[0] || null };
  if (/\b(filter|air\s*filter|hvac\s*filter)\b/i.test(text)) return { level: 'LOW', reason: null };
  return { level: 'MODERATE', reason: null };
}

const CORE_SAFETY_RULES = `Never assume the physical environment matches the user's description.
Never represent an AI diagnosis as guaranteed.
Prefer conservative escalation when uncertainty could create injury or property risk.
Never encourage a homeowner to continue if they say they feel unsafe, uncertain, unable, or uncomfortable.
If the homeowner states they do not feel safe, are scared, do not understand, lack tools, or think the situation is dangerous, STOP procedural repair guidance and recommend professional assistance.
Do not use language such as "this is definitely safe", "you can safely do this", or "there is no risk".
Prefer phrasing such as "if you can safely access the area", "if this is within your experience and comfort level", and "stop if conditions differ from what is described".
Do not rely solely on AI guidance for safety-critical decisions.`;

export function guidancePolicyForRisk(level) {
  if (level === 'red') {
    return {
      mode: 'red',
      allowRepairSteps: false,
      systemPrompt: `DIY SAFETY: RED — NO DANGEROUS REPAIR INSTRUCTIONS.
${CORE_SAFETY_RULES}
Do NOT provide step-by-step repair procedures, invasive troubleshooting, or tool-based repair guidance.
Only provide: immediate safety guidance, shut-off guidance where safe, damage-control guidance, evacuation/emergency guidance when appropriate, and recommend Request a Professional.
For immediate emergencies, tell the homeowner to contact the appropriate emergency service or utility.
Structure: Potential safety risk detected → Safe actions now → Avoid → Get professional help.`,
    };
  }
  if (level === 'yellow') {
    return {
      mode: 'yellow',
      allowRepairSteps: false,
      systemPrompt: `DIY SAFETY: YELLOW — GUIDANCE ONLY WITHIN THE SAFETY GUARDRAILS.
${CORE_SAFETY_RULES}
A safety concern applies to this repair. Help only with the permitted actions listed in the guardrails (and with visual inspection, user-accessible controls, shutting off equipment using normal homeowner controls, and gathering information for a contractor).
Never give instructions for a prohibited action, even if the homeowner insists, says they are experienced, or says they accept the risk. Explain that a professional handles that part. Always keep professional help available.`,
    };
  }
  return {
    mode: 'green',
    allowRepairSteps: true,
    systemPrompt: `DIY SAFETY: GREEN — guided DIY allowed with safety reminders.
${CORE_SAFETY_RULES}
Provide step-by-step guidance for low-risk homeowner-safe tasks only when appropriate. Remind user to stop if unsafe or beyond ability.`,
  };
}

export function redSafetyReply() {
  return `**Potential Safety Risk Detected**

Based on the information provided, this situation may involve a safety risk. Do not attempt the repair yourself.

**Safe actions you can take now:**
1. Stop using the affected equipment.
2. Shut off utilities only if you can do so safely.
3. Leave the area and contact emergency services or your utility provider if there is immediate danger.

**Avoid:** invasive repair steps, opening electrical panels, gas line work, walking on the roof, touching garage springs, or continuing previous repair steps.

Request a licensed professional through FixBridge for on-site help.`;
}

export function yellowStopReply() {
  return `Thank you for letting us know. Please stop the DIY process for now.

If you are unsure, uncomfortable, lack the proper tools or experience, or do not feel safe, FixBridge can help you request a qualified service professional instead of continuing on your own.`;
}

export function safetySystemPrompt(riskLevel) {
  const mapped = riskLevel === 'EMERGENCY' || riskLevel === 'HIGH'
    ? 'red'
    : riskLevel === 'LOW'
      ? 'green'
      : riskLevel === 'MODERATE'
        ? 'yellow'
        : riskLevel;
  return guidancePolicyForRisk(mapped).systemPrompt;
}

export function stripDangerousGuidanceFromAssessment(assessment, level) {
  if (level !== 'red') return assessment;
  return {
    ...assessment,
    diy_steps: [],
    tools_required: [],
    materials_needed: [],
    safe_diy_allowed: false,
    professional_required: true,
    diy_difficulty: 'blocked',
  };
}

export { REASON as DIY_RISK_REASON_CODES };
