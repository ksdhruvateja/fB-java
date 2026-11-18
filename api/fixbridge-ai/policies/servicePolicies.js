/**
 * Canonical 27-service policy table + 6 specialist profiles + reviewed hazard copy + kill switch.
 * Enforced deterministically by the safety engine, never inferred by the LLM.
 */

/**
 * Specialist profiles: appended to the diagnosis prompt for every service in the group.
 * They add trade knowledge (common problems, what evidence to ask for, maintenance intervals).
 * They do NOT decide safety: the deterministic safety engine (RISK_FACTORS in safetyEngine.js)
 * makes every DIY / Pro / emergency decision, and the DIY / Pro lines below are worded to match
 * its allowed and prohibited lists. Keep each profile short: it is sent with every assessment.
 * After any change, run: node --test api/fixbridge-ai/*.test.js && npm run eval:services
 */
export const SPECIALIST_GROUPS = {
  plumbing_water: {
    id: 'plumbing_water',
    label: 'Plumbing & Water',
    prompt: `Specialist focus: Plumbing & water (plumbing, bathroom, kitchen, water damage).
Common problems -> usual causes: dripping faucet -> worn cartridge, washer or O-ring; running toilet -> flapper, fill valve or chain; slow or clogged drain -> hair, grease or a clogged P-trap; leak under sink -> loose slip nut, compression fitting or supply line; low pressure at one fixture -> clogged aerator or partly closed valve; no or little hot water -> heating element, thermostat, pilot or sediment; water stain on ceiling or wall -> leak above (fixture, pipe or roof).
Ask for: a photo of the fixture and of the shut-off valve; whether the leak is constant or only during use; the water heater rating plate (brand, model, gas or electric, age); for stains, whether the area is still wet.
Usually DIY: close the fixture or main shut-off first; aerators, faucet cartridges, toilet flappers and fill valves, P-traps and slip nuts, supply lines, plunging and snaking, re-caulking; push-to-connect or compression fittings instead of soldering.
Professional only: main or sewer lines and opening the main cleanout during a backup; raw sewage; gas water heater controls or gas lines; torch soldering; pipes inside walls or floors; the T&P relief valve.
Emergency signs: burst pipe, water spreading fast, a bulging ceiling holding water, sewage backing up, water reaching outlets, appliances or the electrical panel. Give shut-off and keep-away steps first.
Maintenance: check under sinks and around toilets every 3 months; clean aerators every 6 months; flush the water heater every 12 months; exercise shut-off valves once a year.`,
  },
  electrical_smart_tech: {
    id: 'electrical_smart_tech',
    label: 'Electrical & Smart Tech',
    prompt: `Specialist focus: Electrical, lighting & smart home (electrical, lighting, smart home & technology).
Common problems -> usual causes: outlet dead or won't power a plug-in device (hair dryer, toaster) -> tripped GFCI elsewhere on the circuit or a tripped breaker; this is an electrical (outlet) problem, not an appliance problem, unless the device fails on every outlet; GFCI keeps tripping -> moisture or a faulty appliance or receptacle; bulb burns out often -> wrong wattage, loose socket or vibration; flickering light -> loose bulb, faulty dimmer or loose connection; smart device offline -> Wi-Fi change, weak signal, low battery or power loss; smart doorbell or thermostat not powering -> transformer, C-wire or loose low-voltage wire.
Ask for: a photo of the device and of the outlet, switch or fixture; whether other outlets or rooms are affected; whether a breaker or GFCI has tripped; for smart devices, brand and model, the app error message and recent router changes.
Usually DIY: turn power off at the breaker you normally use, from a dry spot; confirm it is off with a non-contact voltage tester; reset a breaker or GFCI once and stop if it trips again; replace bulbs; like-for-like replacement of a switch, outlet or light fixture on a circuit confirmed off, within the homeowner's experience (permits may apply); battery, app, Wi-Fi and low-voltage reconnection on smart devices.
Professional only: inside the electrical panel or replacing breakers; any energized circuit; new or extended circuits or wiring; bypassing GFCI, AFCI or breakers; aluminum or knob-and-tube wiring; burnt, melted or sparking parts.
Emergency signs: sparks, smoke, burning smell, melted or hot outlets or switches, an electric shock, water near outlets or the panel. Keep away and isolate power only from a dry, safe spot.
Maintenance: test GFCI outlets monthly; test smoke and CO alarms monthly and replace batteries yearly; update smart-device firmware when prompted.`,
  },
  hvac_appliances: {
    id: 'hvac_appliances',
    label: 'HVAC & Appliances',
    prompt: `Specialist focus: HVAC & appliances (heating, cooling, ventilation, household appliances).
Common problems -> usual causes: weak airflow or poor cooling -> dirty filter, blocked return, frozen coil or dirty condenser; AC dripping or shut off -> clogged condensate drain or tripped float switch; furnace not heating -> thermostat setting or batteries, filter, pilot or ignitor; dishwasher not draining -> clogged filter or drain hose; washer stops mid-cycle -> lid switch, unbalanced load or drain pump; dryer not drying -> clogged lint duct; fridge warm -> dirty condenser coils, door seal or blocked vents; error code on display -> look it up for that model.
Ask for: a photo of the rating plate (brand, model, serial) and of any error code; system or appliance age; gas or electric; what changed and when; any smell, noise or tripped breaker.
Usually DIY: thermostat mode, setpoint and batteries; replace air filters; clear the condensate drain and reset the float switch; rinse the outdoor coil with the unit off at its disconnect; unplug an appliance before opening any panel; clean filters, lint ducts and door seals; replace plug-in parts (lid switch, filter, belt, hose) with the part matching the model.
Professional only: refrigerant and the sealed system; capacitors and contactors; gas valves, burners and gas connections; repairing power cords or internal wiring; bypassing door locks or safety switches; working inside an appliance that is plugged in.
Emergency signs: gas smell, CO alarm, smoke or burning smell, an appliance on fire or overheating, sparking. Stop using it, cut power only if safe, and leave the area for gas or CO.
Maintenance: replace HVAC filters every 1-3 months; professional HVAC service every 6 months (before summer and winter); clean the dryer vent and fridge coils every 12 months; clean dishwasher and washer filters monthly.`,
  },
  interior_handyman: {
    id: 'interior_handyman',
    label: 'Interior & Handyman',
    prompt: `Specialist focus: Interior & handyman (carpentry, doors & hardware, locks & security, drywall, flooring, painting, windows & glass, general handyman).
Common problems -> usual causes: door sticks or rubs -> loose hinge screws, swelling or settling; door won't latch -> misaligned strike plate; stiff lock or deadbolt -> dry mechanism or misaligned bolt; small holes or hairline cracks in drywall -> settling or impact; loose trim or baseboard -> failed nails or adhesive; lifting laminate or vinyl plank -> moisture or no expansion gap; peeling paint -> moisture or poor surface prep; drafty window -> worn weatherstripping or caulk; torn screen -> wear.
Ask for: a close photo and a wide photo of the area; house build year (pre-1978 means possible lead paint or asbestos); any moisture source nearby; for locks and doors, brand and whether it is an exterior door; size of any crack or hole.
Usually DIY: tighten or replace hinges and handles; adjust strike plates; lubricate locks; replace like-for-like lock hardware; patch small drywall holes and hairline cracks; re-secure trim; caulk and weatherstrip; paint over prepared surfaces; replace screens; assemble and mount items into studs or proper anchors.
Professional only: sanding, scraping or cutting suspected lead paint or asbestos; cutting, notching or removing framing or load-bearing walls; jacking or shoring; large or growing cracks; broken glass in upper-story windows; wiring for electronic locks or keypads.
Emergency signs: a sagging ceiling, a floor giving way, a door frame cracking under a sagging wall, a shattered window hanging loose, an exterior door that will not lock. Keep people clear and secure the area.
Maintenance: re-caulk tubs, sinks and windows every 1-2 years; lubricate locks and hinges every 12 months; check weatherstripping before winter.`,
  },
  exterior_roof_garage: {
    id: 'exterior_roof_garage',
    label: 'Exterior, Roof & Garage',
    prompt: `Specialist focus: Exterior, roof & garage (roofing & gutters, siding, concrete & driveways, fences & gates, garage & garage doors).
Common problems -> usual causes: overflowing gutter -> clogged gutter or downspout; ceiling stain after rain -> roof, flashing or gutter leak; loose siding panel -> failed fasteners or wind; driveway crack -> settling or freeze-thaw; leaning fence -> rotted or broken post; gate won't latch -> sagging hinges or post; garage door reverses or won't close -> blocked or dirty photo-eye sensors or misalignment; garage door noisy -> dry rollers or loose hardware; opener runs but door doesn't move -> broken spring or cable (Pro).
Ask for: photos taken from the ground (never from a roof); number of stories; for leaks, where the stain is and when it appears; for garage doors, whether a spring looks gapped or a cable is loose, and the opener brand and model; size of cracks and whether they grow.
Usually DIY: inspect from the ground or the attic; contain water inside with buckets and plastic sheeting; clean gutters by ladder on a single-story home with a helper; re-secure a loose vinyl siding panel at ground level; fill small driveway cracks; adjust gate latches and hinges; clean and align garage door photo-eye sensors; lubricate rollers; opener remote and keypad batteries and reprogramming.
Professional only: walking on any roof; ladder work above single-story height or in wet, icy or windy weather; structural concrete, steps or foundations; anything near power lines; garage door torsion or extension springs, lift cables, bottom brackets and red-painted hardware.
Emergency signs: storm damage with an open roof, a sagging or falling structure, siding or trees near power lines, a garage door that fell or hangs crooked, a snapped spring or cable. Keep everyone clear and do not operate the door.
Maintenance: clean gutters twice a year; inspect the roof from the ground after storms; lubricate garage door rollers and test auto-reverse every 6 months; seal driveway cracks every 1-2 years.`,
  },
  property_care: {
    id: 'property_care',
    label: 'Property Care & Recurring',
    prompt: `Specialist focus: Property care & recurring services (cleaning, landscaping, snow removal, pest control). These services are done by professionals.
Your job is a clear professional scope, not a DIY plan: what needs doing, where, how large the area is, how urgent it is, and how often to repeat it.
Common requests -> scope notes: deep cleaning -> rooms, surfaces, appliances, move-in or move-out; lawn and garden -> mowing, edging, trimming, leaf removal, yard size; snow -> driveway, walkways and steps, depth, timing; pests -> type (ants, rodents, termites, bed bugs, wasps), where they are seen, how long, signs (droppings, damage, nests).
Ask for: photos of the area and of the pests or signs; property size or room count; pets and children (for treatments); access details; preferred frequency.
Homeowner can safely do while waiting: keep people and pets away from nests and treated areas; store food sealed; clear walkways of loose items; move belongings before cleaning.
Professional only: pesticide and rodenticide application; wasp or hornet nests; tree work near power lines; roof snow removal; cleaning of sewage, mold or biohazards.
Emergency signs: a branch or tree on a power line, snow load bending a roof or ceiling, a large wasp nest by a doorway, sewage on floors, rodents in living areas with children present.
Recommend a frequency, for example lawn weekly in season, pest prevention quarterly, deep cleaning every 3-6 months, gutter-area cleanup in spring and fall.`,
  },
};

export const SERVICE_POLICIES = {
  // 1. Plumbing & Water
  plumbing: {
    name: 'Plumbing',
    group: 'plumbing_water',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'licensed_plumber',
    subscription: { frequency: 'annually', label: 'Annually' },
  },
  bathroom: {
    name: 'Bathroom',
    group: 'plumbing_water',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'licensed_plumber',
    subscription: null,
  },
  kitchen: {
    name: 'Kitchen',
    group: 'plumbing_water',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'licensed_plumber',
    subscription: null,
  },
  water_damage: {
    name: 'Water Damage',
    group: 'plumbing_water',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'licensed_plumber',
    subscription: null,
  },

  // 2. Electrical & Smart Tech
  electrical: {
    name: 'Electrical',
    group: 'electrical_smart_tech',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'electrician',
    subscription: null,
  },
  lighting: {
    name: 'Lighting',
    group: 'electrical_smart_tech',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'electrician',
    subscription: null,
  },
  smart_home_and_technology: {
    name: 'Smart Home & Technology',
    group: 'electrical_smart_tech',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'electrician',
    subscription: null,
  },

  // 3. HVAC & Appliances
  hvac_and_heating_cooling: {
    name: 'HVAC & Heating/Cooling',
    group: 'hvac_appliances',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'hvac_tech',
    subscription: { frequency: 'every_6_months', label: 'Every 6 months' },
  },
  appliances: {
    name: 'Appliances',
    group: 'hvac_appliances',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'hvac_tech',
    subscription: null,
  },

  // 4. Interior & Handyman
  carpentry: {
    name: 'Carpentry',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'carpenter',
    subscription: null,
  },
  doors_and_hardware: {
    name: 'Doors & Hardware',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  locks_and_security: {
    name: 'Locks & Security',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  drywall_and_wall_repair: {
    name: 'Drywall & Wall Repair',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  flooring: {
    name: 'Flooring',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'flooring_tech',
    subscription: null,
  },
  painting: {
    name: 'Painting',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'painter',
    subscription: null,
  },
  windows_and_glass: {
    name: 'Windows & Glass',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  handyman: {
    name: 'Handyman',
    group: 'interior_handyman',
    diyPolicy: 'generally_eligible',
    recommendedTrade: 'handyman',
    subscription: null,
  },

  // 5. Exterior, Roof & Garage
  roofing_and_gutters: {
    name: 'Roofing & Gutters',
    group: 'exterior_roof_garage',
    diyPolicy: 'restricted_diy',
    recommendedTrade: 'roofer',
    subscription: { frequency: 'every_6_months', label: 'Every 6 months' },
  },
  siding: {
    name: 'Siding',
    group: 'exterior_roof_garage',
    diyPolicy: 'pro_only',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  concrete_and_driveways: {
    name: 'Concrete & Driveways',
    group: 'exterior_roof_garage',
    diyPolicy: 'pro_only',
    recommendedTrade: 'handyman',
    subscription: null,
  },
  fences_and_gates: {
    name: 'Fences & Gates',
    group: 'exterior_roof_garage',
    diyPolicy: 'restricted_diy',
    recommendedTrade: 'carpenter',
    subscription: null,
  },
  garage_and_garage_doors: {
    name: 'Garage & Garage Doors',
    group: 'exterior_roof_garage',
    diyPolicy: 'restricted_diy',
    recommendedTrade: 'handyman',
    subscription: null,
  },

  // 6. Property Care & Recurring (Pro-only)
  cleaning: {
    name: 'Cleaning',
    group: 'property_care',
    diyPolicy: 'restricted_diy',
    recommendedTrade: 'handyman',
    subscription: { frequency: 'biweekly', label: 'Biweekly' },
  },
  landscaping: {
    name: 'Landscaping',
    group: 'property_care',
    diyPolicy: 'restricted_diy',
    recommendedTrade: 'handyman',
    subscription: { frequency: 'biweekly', label: 'Biweekly' },
  },
  snow_removal: {
    name: 'Snow Removal',
    group: 'property_care',
    diyPolicy: 'pro_only',
    recommendedTrade: 'handyman',
    subscription: { frequency: 'seasonal', label: 'Seasonal' },
  },
  pest_control: {
    name: 'Pest Control',
    group: 'property_care',
    diyPolicy: 'pro_only',
    recommendedTrade: 'handyman',
    subscription: { frequency: 'quarterly', label: 'Quarterly' },
  },

  // 27th canonical category ("Other")
  other: {
    name: 'Other',
    group: 'interior_handyman',
    diyPolicy: 'conditional_diy',
    recommendedTrade: 'handyman',
    subscription: null,
  },
};

export function normalizePolicyKey(category = '') {
  const raw = String(category || '').toLowerCase().trim();
  if (!raw) return 'other';
  const slug = raw.replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (slug === 'landscaping_and_yard') return 'landscaping';
  if (SERVICE_POLICIES[slug]) return slug;
  if (raw.includes('plumb')) return 'plumbing';
  if (raw.includes('electr')) return 'electrical';
  if (raw.includes('hvac') || raw.includes('heat') || raw.includes('cool') || raw.includes('air condition')) return 'hvac_and_heating_cooling';
  if (raw.includes('appliance')) return 'appliances';
  if (raw.includes('roof') || raw.includes('gutter')) return 'roofing_and_gutters';
  if (raw.includes('garage')) return 'garage_and_garage_doors';
  if (raw.includes('fence') || raw.includes('gate')) return 'fences_and_gates';
  if (raw.includes('concrete') || raw.includes('driveway')) return 'concrete_and_driveways';
  if (raw.includes('siding')) return 'siding';
  if (raw.includes('clean') || raw.includes('janitor')) return 'cleaning';
  if (raw.includes('landscap') || raw.includes('lawn') || raw.includes('yard')) return 'landscaping';
  if (raw.includes('snow') || raw.includes('plow')) return 'snow_removal';
  if (raw.includes('pest')) return 'pest_control';
  if (raw.includes('drywall')) return 'drywall_and_wall_repair';
  if (raw.includes('paint')) return 'painting';
  if (raw.includes('floor')) return 'flooring';
  if (raw.includes('carp')) return 'carpentry';
  if (raw.includes('door')) return 'doors_and_hardware';
  if (raw.includes('lock')) return 'locks_and_security';
  if (raw.includes('window') || raw.includes('glass')) return 'windows_and_glass';
  if (raw.includes('light')) return 'lighting';
  if (raw.includes('smart')) return 'smart_home_and_technology';
  if (raw.includes('water damage')) return 'water_damage';
  if (raw.includes('bathroom')) return 'bathroom';
  if (raw.includes('kitchen')) return 'kitchen';
  return 'other';
}

/**
 * Resolves effective service policy, applying runtime kill switches and optional
 * 19/8 strict split (`FIXERA_ROOFING_GARAGE_PRO_ONLY=true`) without code changes.
 */
export function getServicePolicy(category = '') {
  const key = normalizePolicyKey(category);
  const base = SERVICE_POLICIES[key] || SERVICE_POLICIES.other;
  const specialist = SPECIALIST_GROUPS[base.group] || SPECIALIST_GROUPS.interior_handyman;

  const killAllPro = String(process.env.FIXERA_KILL_SWITCH_ALL_PRO || '').toLowerCase() === 'true';
  const proOverrides = new Set(
    String(process.env.FIXERA_PRO_ONLY_SERVICES || '')
      .split(',')
      .map((s) => normalizePolicyKey(s))
      .filter((s) => s && s !== 'other')
  );
  const strictRoofGarage = String(process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY || '').toLowerCase() === 'true';

  let diyPolicy = base.diyPolicy;
  let killSwitchApplied = false;
  if (killAllPro || proOverrides.has(key)) {
    diyPolicy = 'pro_only';
    killSwitchApplied = true;
  } else if (strictRoofGarage && (key === 'roofing_and_gutters' || key === 'garage_and_garage_doors')) {
    diyPolicy = 'pro_only';
  }

  return {
    key,
    ...base,
    diyPolicy,
    killSwitchApplied,
    specialist,
  };
}

/**
 * Reviewed, version-controlled immediate safety instructions per hazard code.
 * Never generated free-form by the LLM during active hazards.
 */
export const HAZARD_SAFETY_GUIDE = {
  GAS: {
    callEmergencyServices: true,
    doNow: [
      'Leave the home immediately with all people and pets.',
      'Leave doors open behind you as you exit if safe to do so.',
      'Once outside and well clear of the building, call your gas utility emergency line or 911.',
    ],
    doNot: [
      'Do not flip any light switches, unplug appliances, or use anything that can create a spark.',
      'Do not use open flames, matches, lighters, or smoke inside or near the home.',
      'Do not attempt to tighten, loosen, or locate a gas leak yourself.',
    ],
  },
  // Gas appliance fault with NO reported gas smell / leak (e.g. a burner flame in the wrong place).
  // Used only when no active GAS hazard was detected; a smell, hissing or leak still uses GAS above.
  // DRAFT COPY — have it reviewed before production, like the other entries.
  GAS_APPLIANCE: {
    callEmergencyServices: false,
    doNow: [
      'Turn the burner or appliance off at its own control knob, and do not use it until a technician has checked it.',
      'Keep children, pets and anything flammable (towels, paper, cooking oil) away from the appliance.',
      'Open a nearby window for fresh air.',
      'If you smell gas at any point, leave the home, keep doors open behind you, and call your gas utility or 911 from outside.',
    ],
    doNot: [
      'Do not take apart, adjust or clean the burner, valve or gas parts yourself.',
      'Do not keep using the appliance while the flame looks wrong.',
      'Do not test for leaks with a flame.',
    ],
  },
  FIRE: {
    callEmergencyServices: true,
    doNow: [
      'Evacuate everyone from the building immediately.',
      'Close doors behind you as you leave if safe, to slow smoke spread.',
      'Call 911 from outside at a safe distance.',
    ],
    doNot: [
      'Do not re-enter the building until emergency responders declare it safe.',
      'Do not use water on an electrical or grease fire.',
    ],
  },
  CO: {
    callEmergencyServices: true,
    doNow: [
      'Move everyone and pets outside into fresh air immediately.',
      'Call 911 or your local fire department from outside.',
      'Seek medical attention if anyone feels dizzy, nauseated, or has a headache.',
    ],
    doNot: [
      'Do not turn off fuel-burning appliances only to stay inside and troubleshoot.',
      'Do not silence the carbon monoxide alarm and remain indoors.',
    ],
  },
  LIVE_ELECTRICAL: {
    callEmergencyServices: true,
    doNow: [
      'Stay clear of sparking, smoking, melted, or hot outlets, switches, wires, or panels.',
      'Keep people and pets away from the affected area.',
      'If there is burning smoke or active fire, evacuate and call 911.',
      'Request a licensed electrician through FixBridge.',
    ],
    doNot: [
      'Do not touch exposed wires, scorched outlets, or open the electrical panel.',
      'Do not plug anything into the circuit or repeatedly reset a breaker that trips.',
    ],
  },
  ELECTRICAL_DAMAGE: {
    callEmergencyServices: false,
    doNow: [
      'Stop using the outlet or switch and anything plugged into it. Do not touch the damaged area.',
      'If you can reach the breaker panel safely and know the circuit, switch that one circuit off. Do not open the panel.',
      'Check from a distance: if it is hot, smoking, sparking or smells of burning right now, leave the home and call 911.',
      'Book a licensed electrician urgently — burn marks mean a loose or overheating connection behind the cover.',
    ],
    doNot: [
      'Do not remove the cover plate, touch the wires, or open the electrical panel.',
      'Do not keep using the outlet, run an extension cord from it, or reset a breaker that keeps tripping.',
    ],
  },
  FLOOD_ELECTRICAL: {
    callEmergencyServices: true,
    doNow: [
      'Stay completely out of standing water near outlets, panels, cords, or appliances.',
      'Shut off the main water valve only if it is in a dry, safe location away from electricity.',
      'If water has reached the electrical panel or energized devices, leave the area and call your utility or emergency services.',
    ],
    doNot: [
      'Do not step into flooded water to reach a breaker box or unplug electronics.',
      'Do not touch wet switches, fixtures, or powered tools.',
    ],
  },
  STRUCTURAL: {
    callEmergencyServices: true,
    doNow: [
      'Keep people and pets out of the area beneath sagging ceilings, buckling walls, or shifting framing.',
      'If there are signs of imminent collapse, exit the home and call emergency services.',
      'Take photos only from a safe distance.',
    ],
    doNot: [
      'Do not poke, drill, cut, or push on a sagging or bulging ceiling or load-bearing wall.',
      'Do not attempt to jack up or remove framing members.',
    ],
  },
  SEWAGE: {
    callEmergencyServices: false,
    doNow: [
      'Stop running water, flushing toilets, or using dishwashers and washing machines.',
      'Keep people and pets away from backed-up drains or standing wastewater.',
      'Ventilate the area and request a licensed plumber.',
    ],
    doNot: [
      'Do not open the main sewer cleanout cap while drains are backed up.',
      'Do not contact sewage without heavy waterproof gloves and eye protection.',
    ],
  },
  BIOHAZARD: {
    callEmergencyServices: false,
    doNow: [
      'Keep people and pets out of any area with black water or contaminated flooding.',
      'Turn off HVAC fans if safe from dry controls so contaminated air is not circulated.',
      'Request a qualified water/biohazard restoration professional.',
    ],
    doNot: [
      'Do not use household vacuums or fans on contaminated floodwater.',
      'Do not handle contaminated materials bare-handed.',
    ],
  },
  GARAGE_SPRING: {
    callEmergencyServices: false,
    doNow: [
      'Keep everyone clear of the garage door and do not stand underneath it.',
      'Disconnect the automatic opener only if the door is fully closed on the ground.',
      'Request a qualified garage door technician.',
    ],
    doNot: [
      'Do not touch, loosen, wind, or remove torsion springs, extension springs, or lift cables.',
      'Do not attempt to force open a heavy door with a broken spring.',
    ],
  },
  DEFAULT_RED: {
    callEmergencyServices: false,
    doNow: [
      'Stop using the affected system or equipment.',
      'Shut off water or power at accessible homeowner controls only if it is completely safe to reach them.',
      'Take clear photos from a safe distance for the professional.',
    ],
    doNot: [
      'Do not disassemble sealed, pressurized, high-voltage, or gas components.',
      'Do not climb onto roofs or enter hazardous spaces.',
    ],
  },
};

export function safetyGuideForHazards(hazardCodes = [], { emergency = false } = {}) {
  const doNow = [];
  const doNot = [];
  let callEmergencyServices = Boolean(emergency);
  const codes = Array.isArray(hazardCodes) ? hazardCodes : [];

  for (const raw of codes) {
    const code = String(raw || '').toUpperCase();
    const guide = HAZARD_SAFETY_GUIDE[code];
    if (!guide) continue;
    if (guide.callEmergencyServices) callEmergencyServices = true;
    for (const item of guide.doNow) if (!doNow.includes(item)) doNow.push(item);
    for (const item of guide.doNot) if (!doNot.includes(item)) doNot.push(item);
  }

  if (!doNow.length) {
    doNow.push(...HAZARD_SAFETY_GUIDE.DEFAULT_RED.doNow);
    doNot.push(...HAZARD_SAFETY_GUIDE.DEFAULT_RED.doNot);
  }

  return {
    callEmergencyServices,
    doNow: doNow.slice(0, 6),
    doNot: doNot.slice(0, 6),
  };
}

