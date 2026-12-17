'use strict';

/**
 * PIDEngine — self-contained P&ID (Piping & Instrumentation Diagram) generator
 * for oil & gas production facilities. Produces standards-conforming SVG
 * drawing sheets (ISO/ISA-5.1-style symbology), a full tag/line/instrument/
 * valve schedule, and a real validation report.
 *
 * Deterministic: identical config produces identical SVG. No randomness,
 * no Date.now() in geometry (the date comes from config), no external
 * dependencies, pure geometry.
 */

/* =============================== Constants =============================== */

const SHEET_W = 1189; // A0 landscape width (mm)
const SHEET_H = 841; // A0 landscape height (mm)
const MARGIN = 20; // border frame margin (mm)
const FRAME_INNER = 5; // inner frame offset from outer frame (mm)
const PLOT_TOP = 24;
const PLOT_BOTTOM = 640;
const TITLE_BLOCK_X = 810;
const TITLE_BLOCK_Y = 680;
const TITLE_BLOCK_W = 359;
const TITLE_BLOCK_H = 141;
const NOTES_X = 810;
const NOTES_Y = 518;
const NOTES_W = 359;
const LEGEND_X = 20;
const LEGEND_Y = 650;
const LEGEND_W = 380;
const LINECLASS_X = 410;
const LINECLASS_Y = 650;
const LINECLASS_W = 398;
const EQUIP_SPACING = 120;
const NOZZLE_STUB = 14;
const BUBBLE_D = 8;
const FONT = 'Arial, Helvetica, sans-serif';
const LINE_RE = /^[A-Z]{1,3}-\d{3,5}-\d{1,2}-[A-Z]{2}-\d{3}(-[A-Z0-9]+)?$/;
const VALID_CLASSES = new Set(['150', '300', '600', '900']);
const VALID_LOCATIONS = new Set(['field', 'local', 'panel', 'dcs']);
const VALVE_TYPES = new Set([
  'control',
  'gate',
  'globe',
  'ball',
  'butterfly',
  'check',
  'psv',
  'xv',
  'manual',
  'bsv',
  'needle',
  'plug',
  'spectacle_blind',
  'angle'
]);
const ACTUATORS = new Set([
  'hand',
  'motor',
  'pneumatic-fo',
  'pneumatic-fc',
  'spring',
  'hydraulic',
  'solenoid',
  'manual-wheel',
  'lever'
]);

const EQUIP_TYPES = new Set([
  'wellhead',
  'manifold',
  'slug_catcher',
  'horizontal_vessel',
  'vertical_separator',
  'heater_treater',
  'absorption_column',
  'scrubber',
  'filter_separator',
  'compressor',
  'pump',
  'heat_exchanger',
  'air_cooler',
  'storage_tank',
  'produced_water_tank',
  'flare',
  'pig_launcher',
  'pig_receiver',
  'meter_skid',
  'knockout_drum',
  'stabilizer_column',
  'battery_limit',
  'claus_furnace',
  'heat_recovery',
  'whb',
  'incinerator',
  'sulfur_pit',
  'pig_trap',
  'cold_box',
  'mche',
  'blower',
  'gtg',
  'stg',
  'boiler',
  'hrsg',
  'cooling_tower',
  'flare_stack',
  'loading_arm'
]);

const VESSEL_LIKE = new Set([
  'horizontal_vessel',
  'vertical_separator',
  'slug_catcher',
  'heater_treater',
  'absorption_column',
  'scrubber',
  'filter_separator',
  'knockout_drum',
  'stabilizer_column',
  'storage_tank',
  'produced_water_tank',
  'claus_furnace',
  'heat_recovery',
  'whb',
  'incinerator',
  'sulfur_pit',
  'pig_trap',
  'cold_box',
  'mche',
  'boiler',
  'hrsg',
  'cooling_tower',
  'flare_stack'
]);

const HYDROCARBON_RE =
  /oil|gas|condensate|hydrocarbon|glycol|crude|sales|fuel|well|vapor|vapour|export|recycle|production|multiphase/i;

const TYPE_DIMS = {
  wellhead: [30, 34],
  manifold: [70, 36],
  slug_catcher: [92, 34],
  horizontal_vessel: [80, 36],
  vertical_separator: [40, 70],
  heater_treater: [72, 58],
  absorption_column: [42, 88],
  scrubber: [35, 60],
  filter_separator: [48, 52],
  compressor: [42, 42],
  pump: [30, 30],
  heat_exchanger: [45, 30],
  air_cooler: [60, 44],
  storage_tank: [60, 50],
  produced_water_tank: [55, 45],
  flare: [24, 78],
  pig_launcher: [74, 34],
  pig_receiver: [74, 34],
  meter_skid: [64, 40],
  knockout_drum: [40, 55],
  stabilizer_column: [40, 100],
  battery_limit: [32, 14],
  claus_furnace: [48, 28],
  heat_recovery: [44, 40],
  whb: [44, 40],
  incinerator: [32, 52],
  sulfur_pit: [48, 28],
  pig_trap: [54, 24],
  cold_box: [36, 72],
  mche: [36, 72],
  blower: [36, 44],
  gtg: [52, 28],
  stg: [52, 28],
  boiler: [48, 56],
  hrsg: [48, 56],
  cooling_tower: [44, 48],
  flare_stack: [24, 76],
  loading_arm: [36, 44]
};

/* ============================== Small helpers ============================ */

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function r(n) {
  return Math.round(n * 10) / 10;
}

function pointsAttr(pts) {
  return pts.map((p) => `${r(p[0])},${r(p[1])}`).join(' ');
}

function text(x, y, str, opts) {
  const o = opts || {};
  const fs = o.size === undefined ? 3 : o.size;
  const weight = o.weight || 'normal';
  const anchor = o.anchor || 'middle';
  const fill = o.fill || '#1a1a1a';
  const rot = o.rotate || 0;
  const t =
    `<text x="${r(x)}" y="${r(y)}" font-size="${fs}" font-weight="${weight}" ` +
    `text-anchor="${anchor}" fill="${fill}"` +
    (rot ? ` transform="rotate(${rot} ${r(x)} ${r(y)})"` : '') +
    `>${esc(str)}</text>`;
  return t;
}

function cvsField(field) {
  const s = String(field === undefined || field === null ? '' : field);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(fields) {
  return fields.map(cvsField).join(',');
}

/* ================== Equipment Category & Piping Spec Helpers ============= */

function getEquipmentCategory(type) {
  const t = String(type || '').toLowerCase();
  const rotating = [
    'pump',
    'centrifugal_pump',
    'cryogenic_pump',
    'reciprocating_pump',
    'compressor',
    'centrifugal_compressor',
    'axial_compressor',
    'reciprocating_compressor',
    'expander',
    'turboexpander',
    'gas_turbine',
    'blower',
    'air_cooler',
    'gtg',
    'stg',
    'turbine',
    'generator'
  ];
  if (rotating.some((r) => t.includes(r))) return 'Rotating';
  return 'Static';
}

function inferChemicalFromService(service, lineNumber, classCode, fromTag, toTag) {
  const s = String(service || '').trim();
  const ln = String(lineNumber || '').trim();
  const from = String(fromTag || '').trim().toUpperCase();
  const to = String(toTag || '').trim().toUpperCase();
  const combined = `${s} ${ln} ${classCode || ''} ${from} ${to}`.toUpperCase();

  // 1. Sulfur Recovery & Claus / SCOT
  if (/SULFUR|MOLTEN|S8\b/i.test(combined)) {
    return 'Liquid Elemental Sulfur (S8)';
  }
  if (/SCOT|TGTU|HYDROGENATION/i.test(combined)) {
    return 'SCOT Treated Off-Gas (H2S / N2)';
  }
  if (/TAIL\s*GAS|CLAUS.*GAS/i.test(combined)) {
    return 'Claus Tail Gas (H2S / SO2 / N2)';
  }
  if (/FURNACE\s*GAS|REACTION.*FURNACE/i.test(combined)) {
    return 'Claus Furnace Gas (H2S / SO2 / CO)';
  }

  // 2. Amine / Acid Gas
  if (/ACID\s*GAS/i.test(combined) || /^(AG)/i.test(s)) {
    return 'Acid Gas (82% H2S / 18% CO2)';
  }
  if (/RICH\s*AMINE|RICH\s*MDEA/i.test(combined)) {
    return 'Rich MDEA Amine Solvent';
  }
  if (/LEAN\s*AMINE|LEAN\s*MDEA/i.test(combined)) {
    return 'Lean MDEA Amine Solvent';
  }
  if (/^(AM|MDEA)/i.test(s) || /AMINE/i.test(combined)) {
    return 'aMDEA Aqueous Amine Solvent';
  }

  // 2b. CCPP Power / Utilities / Fuel Conditioning Services (before 11-unit LNG prefix fallback)
  if (/\bTHT\b|ODORANT/i.test(combined)) {
    return 'Tetrahydrothiophene (THT) Odorant';
  }
  if (/NAOCL|HYPOCHLORITE|CHLORINAT/i.test(combined)) {
    return 'Sodium Hypochlorite (NaOCl)';
  }
  if (/AMMONIA|\bNH3\b|\bAIG\b/i.test(combined)) {
    return 'Vaporized Ammonia (NH3) / Air';
  }
  if (/^(FL|REL)/i.test(s) || /FLARE|RELIEF/i.test(combined)) {
    return 'Flare Relief Gas';
  }
  if (/SEAWATER|SW\b/i.test(combined)) {
    return 'Seawater Cooling (SW)';
  }
  if (/VACUUM.*STEAM|EXHAUST\s*STEAM/i.test(combined)) {
    return 'Vacuum Exhaust Steam (H2O)';
  }
  if (/LP.*STEAM/i.test(combined)) {
    return 'LP Steam (3.5 barg)';
  }
  if (/DEMIN|DEIONIZED|\bSWRO\b/i.test(combined)) {
    return 'Demineralized Makeup Water (H2O)';
  }
  if (/\bBFW\b|BOILER\s*FEED\s*WATER|DEAERATED\s*BFW/i.test(combined)) {
    return 'Boiler Feed Water (BFW)';
  }
  if (/HOTWELL|CONDENSATE.*DEAERAT|STEAM.*CONDENSATE|TURBINE.*CONDENSATE/i.test(combined) || (/CONDENSATE/i.test(combined) && /^L-?50/i.test(ln))) {
    return 'Steam Turbine Condensate (H2O)';
  }
  if (/EXHAUST\s*GAS|FLUE\s*GAS|\bSCR\b/i.test(combined)) {
    return 'GTG Exhaust / Flue Gas';
  }
  if (/INTAKE\s*AIR|COMBUSTION\s*AIR|FILTERED\s*AIR/i.test(combined)) {
    return 'Filtered Combustion Air (N2 / O2)';
  }
  if (/FUEL\s*GAS|SUPERHEATED.*GAS|FILTERED\s*GAS|GAS\s*INLET.*FILTER|SCRUBBED.*GAS|METERED.*GAS|REGASIFIED\s*GAS|ODORIZED/i.test(combined)) {
    return 'Clean Fuel Natural Gas (CH4)';
  }

  // 3. LNG / Cryogenic Refrigerants
  if (/\bLNG\b/i.test(s) && !/BOIL.?OFF|BOG\b/i.test(s)) {
    return 'Subcooled LNG (-162°C Liquid CH4)';
  }
  if (/^(LNG)/i.test(s) || /SUBCOOLED|PRODUCT.*LNG/i.test(combined)) {
    return 'Subcooled LNG (-162°C Liquid CH4)';
  }
  if (/BOIL.?OFF|BOG\b/i.test(combined)) {
    return 'Boil-Off Gas (BOG)';
  }
  if (/^(MR)/i.test(s) || /MIXED\s*REFRIGERANT/i.test(combined)) {
    return 'Mixed Refrigerant (N2 / CH4 / C2H6 / C3H8)';
  }
  if (/^(PR|C3)/i.test(s) || /PROPANE/i.test(combined)) {
    return 'Propane Refrigerant (C3H8)';
  }

  // 4. Feed Gas & Sweet/Dry Gas
  if (/FILTERED.*FEED/i.test(combined)) {
    return 'Filtered Feed Gas (CH4)';
  }
  if (/^(FG|FEED)/i.test(s) || /FEED\s*GAS|SOUR/i.test(combined)) {
    return 'Sour Feed Gas (CH4 / H2S / CO2)';
  }
  if (/BONE\s*DRY|DRY\s*SWEET|DRY\s*GAS|DEHY/i.test(combined)) {
    return 'Dry Sweet Gas (CH4)';
  }
  if (/REGEN.*GAS/i.test(combined)) {
    return 'Dry Regeneration Fuel Gas (CH4)';
  }
  if (/SPENT.*REGEN/i.test(combined)) {
    return 'Spent Regeneration Gas (H2O / Fuel)';
  }
  if (/^(TG|SALES)/i.test(s) || /SWEET|TREATED\s*GAS|SALES\s*GAS|SENDOUT/i.test(combined)) {
    return 'HP Sendout Natural Gas (CH4)';
  }

  // 5. Fractionation / NGL / Condensate
  if (/DEETHANIZER|C1.?C2/i.test(combined)) {
    return 'Deethanizer Overhead (C1/C2)';
  }
  if (/DEPROPANIZER|DEBUTANIZER|BUTANE|LPG/i.test(combined)) {
    return 'LPG / Butane+ (C3/C4+)';
  }
  if (/NGL\s*FEED/i.test(combined)) {
    return 'NGL Feed Gas (C1–C5+)';
  }
  if (/CONDENSATE|STABILIZED/i.test(combined)) {
    return 'Stabilized Condensate (C5+)';
  }
  if (/^(NGL|COND|LPG)/i.test(s)) {
    return 'Stabilized NGL / Condensate (C3–C5+)';
  }

  // 6. Utilities & Steam
  if (/HP.*STEAM|SUPERHEAT/i.test(combined)) {
    return 'HP Superheated Steam (42 barg)';
  }
  if (/^(ST|STM)/i.test(s) || /STEAM/i.test(combined)) {
    return 'High-Pressure Steam (H2O)';
  }
  if (/^(CW)/i.test(s) || /COOLING\s*WATER/i.test(combined)) {
    return 'Treated Cooling Water (CW)';
  }
  if (/^(OIL|CRUDE)/i.test(s) || /WELLFLUID|PRODUCTION/i.test(combined)) {
    return 'Multiphase Wellfluid (Crude / Gas / Brine)';
  }
  if (/^(N2|NIT)/i.test(s) || /NITROGEN/i.test(combined)) {
    return 'Gaseous Nitrogen (N2 Utility)';
  }
  if (/^(IA|AIR)/i.test(s) || /INSTRUMENT\s*AIR/i.test(combined)) {
    return 'Instrument Air (Dry N2 / O2)';
  }
  if (/^(PW|WW)/i.test(s) || /PRODUCED\s*WATER|WATER/i.test(combined)) {
    return 'Treated Produced Water (Brine)';
  }

  // 7. Unit-based line number heuristics (never return generic "Process")
  // 4-digit CCPP line numbers (L-1001..L-6010)
  if (/^L-?10\d\d\b/i.test(ln)) return 'Subcooled LNG (-162°C Liquid CH4)';
  if (/^L-?20\d\d\b/i.test(ln)) return 'HP Sendout Natural Gas (CH4)';
  if (/^L-?30\d\d\b/i.test(ln)) return 'Clean Fuel Natural Gas (CH4)';
  if (/^L-?40\d\d\b/i.test(ln)) return 'CCPP GTG / HRSG Service Stream';
  if (/^L-?50\d\d\b/i.test(ln)) return 'Steam / Condensate / BFW (H2O)';
  if (/^L-?60\d\d\b/i.test(ln)) return 'Plant Cooling / Utility / Flare Stream';
  // 3-digit 11-unit LNG line numbers (L-101..L-959)
  if (/^L-?10/i.test(ln)) return 'Sour Feed Gas (CH4 / H2S / CO2)';
  if (/^L-?20/i.test(ln)) return 'Sweet Natural Gas (CH4)';
  if (/^L-?30/i.test(ln)) return 'Liquid Elemental Sulfur (S8)';
  if (/^L-?35/i.test(ln)) return 'SCOT Treated Off-Gas';
  if (/^L-?40/i.test(ln)) return 'Bone Dry Gas (CH4)';
  if (/^L-?50/i.test(ln)) return 'NGL Fractionation Gas (C1–C5+)';
  if (/^L-?60/i.test(ln)) return 'Mixed Refrigerant (MR)';
  if (/^L-?70/i.test(ln)) return 'LNG Product (-162°C)';
  if (/^L-?80/i.test(ln)) return 'HP Sendout Natural Gas (CH4)';
  if (/^L-?90/i.test(ln)) return 'HP Superheated Steam (42 barg)';
  if (/^L-?95/i.test(ln)) return 'Cooling Water (CW)';

  if (s) {
    const cleanS = s.replace(/process/i, '').trim();
    return cleanS ? `${cleanS} Hydrocarbon Stream` : 'Natural Gas Feed Stream';
  }
  return 'Natural Gas Feed Stream';
}

function inferTargetSheetIndex(eq) {
  if (eq && eq.targetSheetIndex !== undefined && eq.targetSheetIndex !== null && Number.isInteger(eq.targetSheetIndex)) {
    return eq.targetSheetIndex;
  }
  const tag = String((eq && eq.tag) || '').toUpperCase();
  const dwg = String((eq && (eq.toDwg || eq.fromDwg || (eq.continuation && (eq.continuation.toDwg || eq.continuation.fromDwg)))) || '').toUpperCase();
  const unit = String((eq && (eq.toUnit || eq.fromUnit || eq.description)) || '').toUpperCase();

  // Prioritize explicit 6-sheet CCPP Unit 100..600 drawing/unit metadata over 11-unit BL-* tag IDs
  const unitDwg = `${dwg} ${unit}`;
  if (/PID-U100\b|\bU-?100\b|\bUNIT\s*100\b|SSLNG\s*JETTY|PID-JETTY/i.test(unitDwg)) return 0;
  if (/PID-U200\b|\bU-?200\b|\bUNIT\s*200\b/i.test(unitDwg)) return 1;
  if (/PID-U300\b|\bU-?300\b|\bUNIT\s*300\b/i.test(unitDwg)) return 2;
  if (/PID-U400\b|\bU-?400\b|\bUNIT\s*400\b/i.test(unitDwg)) return 3;
  if (/PID-U500\b|\bU-?500\b|\bUNIT\s*500\b/i.test(unitDwg)) return 4;
  if (/PID-U600\b|\bU-?600\b|\bUNIT\s*600\b|PID-SW-001|SEA\s*INTAKE/i.test(unitDwg)) return 5;

  // Match explicitly by tag in LNG 11-sheet package
  if (tag === 'BL-1000') return 0;
  if (tag === 'BL-1001') return 1; // Unit 20 AGRU
  if (tag === 'BL-1002') return 5; // Unit 50 Frac
  if (tag === 'BL-2000') return 0; // Unit 10 Feed
  if (tag === 'BL-2001') return 4; // Unit 40 Dehy
  if (tag === 'BL-2002') return 2; // Unit 30 Claus
  if (tag === 'BL-3000') return 1; // Unit 20
  if (tag === 'BL-3001') return 3; // Unit 35 SCOT
  if (tag === 'BL-3002') return 6; // Unit 60 / Loading Pit
  if (tag === 'BL-3500') return 2; // Unit 30
  if (tag === 'BL-3501') return 2; // Unit 30
  if (tag === 'BL-3502') return 10; // Unit 95 Sour Water
  if (tag === 'BL-4000') return 1; // Unit 20
  if (tag === 'BL-4001') return 5; // Unit 50
  if (tag === 'BL-4002') return 4;
  if (tag === 'BL-4003') return 9; // Unit 90 Fuel
  if (tag === 'BL-5000') return 4; // Unit 40
  if (tag === 'BL-5001') return 6; // Unit 60 LNG
  if (tag === 'BL-5002') return 6; // Unit 60 C3MR
  if (tag === 'BL-5003') return 8; // Unit 80 Export
  if (tag === 'BL-6000') return 5;
  if (tag === 'BL-6001') return 7; // Unit 70 Storage
  if (tag === 'BL-6002') return 9; // Unit 90 Fuel
  if (tag === 'BL-7000') return 6;
  if (tag === 'BL-7001') return 8; // Unit 80 Regas
  if (tag === 'BL-7002') return 8;
  if (tag === 'BL-8000') return 7;
  if (tag === 'BL-8001') return 10; // Unit 95 Flare
  if (tag === 'BL-9000') return 4;
  if (tag === 'BL-9001') return 10;
  if (tag === 'BL-9500') return 7;

  // Match by drawing or unit name
  if (/U-?10\b|FEED\s*REC/i.test(dwg) || /U-?10\b|FEED\s*REC/i.test(unit)) return 0;
  if (/U-?20\b|AGRU/i.test(dwg) || /U-?20\b|AGRU/i.test(unit)) return 1;
  if (/U-?30\b|CLAUS/i.test(dwg) || /U-?30\b|CLAUS/i.test(unit)) return 2;
  if (/U-?35\b|SCOT/i.test(dwg) || /U-?35\b|SCOT/i.test(unit)) return 3;
  if (/U-?40\b|DEHY/i.test(dwg) || /U-?40\b|DEHY/i.test(unit)) return 4;
  if (/U-?50\b|FRAC|NGL/i.test(dwg) || /U-?50\b|FRAC|NGL/i.test(unit)) return 5;
  if (/U-?60\b|LIQ|LNG|C3MR/i.test(dwg) || /U-?60\b|LIQ|LNG|C3MR/i.test(unit)) return 6;
  if (/U-?70\b|STORAGE|BOG/i.test(dwg) || /U-?70\b|STORAGE|BOG/i.test(unit)) return 7;
  if (/U-?80\b|REGAS/i.test(dwg) || /U-?80\b|REGAS/i.test(unit)) return 8;
  if (/U-?90\b|POWER|STEAM/i.test(dwg) || /U-?90\b|POWER|STEAM/i.test(unit)) return 9;
  if (/U-?95\b|UTIL|FLARE/i.test(dwg) || /U-?95\b|UTIL|FLARE/i.test(unit)) return 10;

  // Match for oilgas template areas
  if (/A-?100|WELL/i.test(dwg) || /A-?100|WELL/i.test(unit)) return 0;
  if (/A-?200|SEP/i.test(dwg) || /A-?200|SEP/i.test(unit)) return 1;
  if (/A-?300|DEHY/i.test(dwg) || /A-?300|DEHY/i.test(unit)) return 2;
  if (/A-?400|COMP/i.test(dwg) || /A-?400|COMP/i.test(unit)) return 3;
  if (/A-?500|EXP|FLARE/i.test(dwg) || /A-?500|EXP|FLARE/i.test(unit)) return 4;

  return 1;
}

function getShortChem(chem, service) {
  const c = String(chem || '');
  const s = String(service || '');
  if (/Sour/i.test(c)) return 'Sour Gas';
  if (/Sweet/i.test(c)) return 'Sweet Gas';
  if (/Acid Gas/i.test(c)) return 'Acid Gas';
  if (/aMDEA|Amine/i.test(c)) return 'aMDEA';
  if (/LNG/i.test(c)) return 'LNG';
  if (/Mixed Refrigerant/i.test(c)) return 'MR';
  if (/Propane/i.test(c)) return 'Propane';
  if (/NGL|Condensate/i.test(c)) return 'NGL';
  if (/Flare|Relief/i.test(c)) return 'Flare Gas';
  if (/Seawater/i.test(c)) return 'Seawater';
  if (/Cooling Water/i.test(c)) return 'Cooling Water';
  if (/Vacuum Exhaust Steam/i.test(c)) return 'Vac Steam';
  if (/Steam/i.test(c)) return 'Steam';
  if (/Crude|Wellfluid/i.test(c)) return 'Crude';
  if (/Nitrogen/i.test(c)) return 'N2';
  if (/Instrument Air/i.test(c)) return 'Inst Air';
  if (/Produced Water|Water/i.test(c)) return 'Water';
  if (/Hydrocarbon/i.test(c)) return 'HC';
  if (s && !/process/i.test(s)) return s;
  return 'Natural Gas';
}

function inferMaterialSpec(materialCode, classCode, temperatureC) {
  const m = String(materialCode || '').toUpperCase().trim();
  const temp = typeof temperatureC === 'number' ? temperatureC : null;

  if (m === 'LTCS' || (temp !== null && temp < -29 && (m === 'CS' || !m))) {
    return 'Low-Temp Carbon Steel (ASTM A333 Gr.6)';
  }
  if (m === '9NI' || m === '9%NI' || (temp !== null && temp <= -100 && (m === 'CS' || !m))) {
    return '9% Nickel Steel (ASTM A333 Gr.8)';
  }
  if (m === 'DS' || m === 'DSS' || m === 'DUPLEX' || /2205|S32750|UNS\s*S31803/i.test(m)) {
    return m === 'DS' ? 'Super Duplex Stainless Steel (UNS S32750)' : 'Duplex Stainless (ASTM A790 UNS S31803)';
  }
  if (m === 'CM' || m === 'CRMO' || /P11|P22|A335/i.test(m)) {
    return 'Alloy Steel (ASTM A335 Gr. P11)';
  }
  if (m === 'SS316' || m === 'SS316L' || m === '316' || m === '316L') {
    return 'Corrosion-Resistant SS (ASTM A312 TP316L)';
  }
  if (m === 'SS' || m === 'SS304' || m === 'SS304L' || m === '304' || m === '304L') {
    if (temp !== null && temp < -20) {
      return 'Cryogenic Stainless (ASTM A312 TP304L)';
    }
    return 'Austenitic Stainless Steel (ASTM A312 TP304L/316L)';
  }
  if (m === 'CS' || !m) {
    return 'Carbon Steel (ASTM A106 Gr.B)';
  }
  return `${m} Piping Spec`;
}

function equipmentSvg(eq) {
  return drawEquipmentSymbol(eq, { inLayout: false });
}

function valveSvg(v) {
  const type = v.type || 'gate';
  const { angle, mirrorX } = valveNormalizedOrientation(type, v.angle, v.turnSign);
  const parts = [];
  parts.push(
    `<g id="valve-${v.tag || ''}" data-tag="${v.tag || ''}" data-valve-type="${esc(type)}" data-actuator="${esc(v.actuator || '')}" data-line-number="${esc(v.lineNumber || '')}" data-size="${esc(v.sizeIn || '')}" class="pid-valves pid-layer-valves" transform="translate(${r(v.x || 0)},${r(v.y || 0)}) rotate(${r(angle)})" stroke="#1a1a1a" stroke-width="1.1" fill="none">`
  );
  for (const p of valveAndActuatorParts(type, v.actuator, mirrorX, angle)) parts.push('  ' + p);
  parts.push('</g>');
  return parts.join('\n');
}

/* ============================ Geometry helpers =========================== */

const NOZZLE_DIR = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1]
};

function nozzlePoint(eq, nozzleId) {
  const nz = eq.nozzles[nozzleId];
  if (!nz) return null;
  const side = nz.side;
  const off = nz.offset || 0;
  const g = (v) => Math.round(v);
  const snapOut = (v, d) => (d > 0 ? Math.ceil(v - 1e-9) : d < 0 ? Math.floor(v + 1e-9) : Math.round(v));
  if (side === 'left') return [snapOut(eq.cx - eq.w / 2, -1), g(eq.cy + off * eq.h)];
  if (side === 'right') return [snapOut(eq.cx + eq.w / 2, 1), g(eq.cy + off * eq.h)];
  if (side === 'top') return [g(eq.cx + off * eq.w), snapOut(eq.cy - eq.h / 2, -1)];
  return [g(eq.cx + off * eq.w), snapOut(eq.cy + eq.h / 2, 1)];
}

// ISA-5.1 first-tier routing discipline: every path emitted by routeLine is
// strictly orthogonal (no segment may carry both |dx|>0 and |dy|>0) and every
// vertex is snapped to the 1 mm grid. Elbows are exclusively horizontal-then-
// vertical or vertical-then-horizontal. Attached ends snap CONSERVATIVELY
// outward off their own symbol edge, so a line tip never lands inside an
// equipment box interior (it stays within the 1 mm nozzle marker). Candidates
// that would double back through an endpoint's reservation boxes are scored
// against the optional guardRects (the two endpoint equipments' symbol+label
// rects) and the cleanest structure wins; collisions with UNRELATED equipment
// are repaired afterwards by computeLayout's corridor pass.
// guardRects (optional): { from: [...], to: [...] } — the two endpoint
// equipments' reservation rectangles (symbol+label+caption), used to score
// candidate elbow structures so the chosen dogleg never re-enters either
// endpoint's footprint.
function routeLine(fromPt, fromPtSide, toPt, toPtSide, guardRects) {
  const g = (v) => Math.round(v); // 1 mm grid snap
  // Attached ends snap outward off their own symbol edge: for a nozzle whose
  // outward direction is +axis the rounding rounds up, for -axis down, so
  // the tip can never sit inside the box interior.
  const snapOut = (v, d) => (d > 0 ? Math.ceil(v - 1e-9) : d < 0 ? Math.floor(v + 1e-9) : Math.round(v));
  const d1 = NOZZLE_DIR[fromPtSide] || [0, 0];
  const d2 = NOZZLE_DIR[toPtSide] || [0, 0];
  const p0 = [
    d1[0] !== 0 ? snapOut(fromPt[0], d1[0]) : g(fromPt[0]),
    d1[1] !== 0 ? snapOut(fromPt[1], d1[1]) : g(fromPt[1])
  ];
  const pN = [d2[0] !== 0 ? snapOut(toPt[0], d2[0]) : g(toPt[0]), d2[1] !== 0 ? snapOut(toPt[1], d2[1]) : g(toPt[1])];
  const a = [g(p0[0] + d1[0] * NOZZLE_STUB), g(p0[1] + d1[1] * NOZZLE_STUB)];
  const b = [g(pN[0] + d2[0] * NOZZLE_STUB), g(pN[1] + d2[1] * NOZZLE_STUB)];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];

  // Corridor lanes: 10 mm clear of every reserved rectangle of one endpoint
  // footprint, rounded AWAY from the footprint so the clearance never dips
  // below 10 mm.
  const guardsFrom = guardRects && Array.isArray(guardRects.from) ? guardRects.from : [];
  const guardsTo = guardRects && Array.isArray(guardRects.to) ? guardRects.to : [];
  const laneYOf = (rects, above) => {
    if (rects.length === 0) return null;
    return above
      ? Math.floor(Math.min(...rects.map((rr) => rr.y1)) - ROUTE_CLEARANCE_MM)
      : Math.ceil(Math.max(...rects.map((rr) => rr.y2)) + ROUTE_CLEARANCE_MM);
  };
  const laneXOf = (rects, left) => {
    if (rects.length === 0) return null;
    return left
      ? Math.floor(Math.min(...rects.map((rr) => rr.x1)) - ROUTE_CLEARANCE_MM)
      : Math.ceil(Math.max(...rects.map((rr) => rr.x2)) + ROUTE_CLEARANCE_MM);
  };

  const candidates = [];
  if (dx === 0 && dy === 0) {
    candidates.push([p0, a, b, pN]);
  } else if (d1[0] !== 0 && d2[0] !== 0) {
    // Both nozzles horizontal (left / right)
    if (Math.sign(dx) === Math.sign(d1[0]) && Math.sign(-dx) === Math.sign(d2[0])) {
      // Stubs face each other: one elbow between them.
      const midX = g((a[0] + b[0]) / 2);
      candidates.push([p0, a, [midX, a[1]], [midX, b[1]], b, pN]);
    } else {
      candidates.push([p0, a, Math.abs(dx) >= Math.abs(dy) ? [b[0], a[1]] : [a[0], b[1]], b, pN]);
      for (const rects of [guardsTo, guardsFrom]) {
        for (const above of [true, false]) {
          const lane = laneYOf(rects, above);
          if (lane === null) continue;
          candidates.push([p0, a, [a[0], lane], [b[0], lane], b, pN]);
        }
      }
    }
  } else if (d1[1] !== 0 && d2[1] !== 0) {
    // Both nozzles vertical (top / bottom)
    if (Math.sign(dy) === Math.sign(d1[1]) && Math.sign(-dy) === Math.sign(d2[1])) {
      const midY = g((a[1] + b[1]) / 2);
      candidates.push([p0, a, [a[0], midY], [b[0], midY], b, pN]);
    } else {
      candidates.push([p0, a, Math.abs(dy) >= Math.abs(dx) ? [a[0], b[1]] : [b[0], a[1]], b, pN]);
      for (const rects of [guardsTo, guardsFrom]) {
        for (const left of [true, false]) {
          const lane = laneXOf(rects, left);
          if (lane === null) continue;
          candidates.push([p0, a, [lane, a[1]], [lane, b[1]], b, pN]);
        }
      }
    }
  } else if (d1[0] !== 0) {
    // Horizontal exit, vertical entrance
    candidates.push([p0, a, [b[0], a[1]], b, pN]);
    for (const rects of [guardsTo, guardsFrom]) {
      for (const above of [true, false]) {
        const lane = laneYOf(rects, above);
        if (lane === null) continue;
        candidates.push([p0, a, [a[0], lane], [b[0], lane], b, pN]);
      }
    }
  } else {
    // Vertical exit, horizontal entrance
    candidates.push([p0, a, [a[0], b[1]], b, pN]);
    for (const rects of [guardsTo, guardsFrom]) {
      for (const left of [true, false]) {
        const lane = laneXOf(rects, left);
        if (lane === null) continue;
        candidates.push([p0, a, [lane, a[1]], [lane, b[1]], b, pN]);
      }
    }
  }

  const bendsOf = (pts) => Math.max(0, pts.length - 2);
  const selfReverseCount = (pts) => {
    let rev = 0;
    for (let i = 0; i < pts.length - 2; i++) {
      const dx1 = pts[i + 1][0] - pts[i][0];
      const dy1 = pts[i + 1][1] - pts[i][1];
      const dx2 = pts[i + 2][0] - pts[i + 1][0];
      const dy2 = pts[i + 2][1] - pts[i + 1][1];
      if ((Math.abs(dy1) <= ROUTE_EPS_MM && Math.abs(dy2) <= ROUTE_EPS_MM && Math.sign(dx1) * Math.sign(dx2) < 0) ||
          (Math.abs(dx1) <= ROUTE_EPS_MM && Math.abs(dx2) <= ROUTE_EPS_MM && Math.sign(dy1) * Math.sign(dy2) < 0)) {
        rev += 1;
      }
    }
    return rev;
  };
  const lengthOf = (pts) => {
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    return total;
  };
  const hitsOf = (pts) => {
    if (!guardRects) return 0;
    const all = guardsFrom.concat(guardsTo);
    let n = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      for (const box of all) {
        if (orthoSegBoxOverlap(pts[i], pts[i + 1], box)) n += 1;
      }
    }
    return n;
  };

  const scoreOf = (pts) => [hitsOf(pts), selfReverseCount(pts), bendsOf(pts), Math.round(lengthOf(pts) * 10)];
  const lexLess = (s, t) => {
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== t[i]) return s[i] < t[i];
    }
    return false; // full tie keeps the earlier candidate
  };

  let best = null;
  let bestScore = null;
  candidates.forEach((cand) => {
    const simp = simplifyOrthoPath(cand);
    if (simp.length < 2) return;
    const score = scoreOf(simp);
    if (!bestScore || lexLess(score, bestScore)) {
      bestScore = score;
      best = simp;
    }
  });
  return best || simplifyOrthoPath([p0, a, pN]);
}

function segmentInfo(pts) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const x1 = pts[i][0];
    const y1 = pts[i][1];
    const x2 = pts[i + 1][0];
    const y2 = pts[i + 1][1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    total += len;
    segs.push({
      x1,
      y1,
      x2,
      y2,
      len,
      midX: (x1 + x2) / 2,
      midY: (y1 + y2) / 2,
      deg: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
    });
  }
  return { segs, total };
}

function pointAtLength(segs, target) {
  let acc = 0;
  for (const s of segs) {
    if (acc + s.len >= target) {
      const t = target - acc;
      const f = s.len > 0.001 ? t / s.len : 0;
      const x = s.x1 + (s.x2 - s.x1) * f;
      const y = s.y1 + (s.y2 - s.y1) * f;
      return { x, y, deg: s.deg };
    }
    acc += s.len;
  }
  const last = segs[segs.length - 1];
  return { x: last.midX, y: last.midY, deg: last.deg };
}

function longestSegment(segs) {
  let best = segs[0];
  for (const s of segs) if (s.len > best.len) best = s;
  return best;
}

/* ==================== Obstacle-aware corridor routing ==================== */

// Lines are routed through corridors reserved between placed equipment.
// Every equipment item claims AABB reservation boxes (symbol body plus its
// rendered tag/label/caption rectangles) on a 5 mm obstacle grid:
//   - reservation cells flagged hard overlap an equipment box interior and
//     are impassable: a polyline segment may never cross an equipment box
//     interior;
//   - cells flagged soft sit within ROUTE_CLEARANCE_MM of some equipment box
//     but outside its interior; free corridor lanes (>= 10 mm clearance from
//     every equipment box) are always preferred over soft cells, and soft
//     cells are only conceded where the line must reach its own equipment
//     nozzle.
const ROUTE_CELL_MM = 5; // obstacle reservation grid cell size (mm)
const ROUTE_CLEARANCE_MM = 10; // required corridor clearance from equipment boxes
const ROUTE_ARC_R = 3; // ISA-5.1 bridge loop arc radius (mm)
const ROUTE_STUB_SLACK_MM = 1; // rounding slack kept for nozzle attachment stubs
const ROUTE_EPS_MM = 0.02; // geometry epsilon (mm)
const ROUTE_CROSSING_MARGIN_MM = 0.5; // H x V contact below this is a junction, not a crossing
const ROUTE_MAX_ROUNDS = 32; // repair round cap per line (monotone progress guaranteed)
const CROSSING_BRIDGE_ARC = 'A 3 3 0 0 1'; // ISA-5.1 bridge loop arc command

function expandBox(box, by) {
  return { x1: box.x1 - by, y1: box.y1 - by, x2: box.x2 + by, y2: box.y2 + by };
}

/**
 * Reservation boxes for one placed equipment item: the symbol body plus the
 * rectangles its rendered text occupies (tag label under the symbol, type
 * caption above for the three horizontally-captioned vessels, tag above and
 * description below for battery-limit markers).
 */
function equipmentTrimObstacleRects(eq) {
  const tr = typeof getEquipmentTrimPlacement === 'function' ? getEquipmentTrimPlacement(eq, eq.w, eq.h) : null;
  if (!tr || !Array.isArray(tr.localBoxes)) return [];
  const rects = [];
  const stubZones = [];
  if (eq.worldNozzles && eq.nozzles) {
    for (const [id, nz] of Object.entries(eq.nozzles)) {
      const pt = eq.worldNozzles[id];
      const dir = nz && NOZZLE_DIR[nz.side];
      if (!pt || !dir) continue;
      const sx2 = pt[0] + dir[0] * 14;
      const sy2 = pt[1] + dir[1] * 14;
      stubZones.push({
        x1: Math.min(pt[0], sx2) - 3.5,
        y1: Math.min(pt[1], sy2) - 3.5,
        x2: Math.max(pt[0], sx2) + 3.5,
        y2: Math.max(pt[1], sy2) + 3.5
      });
    }
  }
  tr.localBoxes.forEach((lb, idx) => {
    const box = {
      eqTag: eq.tag,
      kind: `trim-${idx}`,
      x1: eq.cx + lb.x1,
      y1: eq.cy + lb.y1,
      x2: eq.cx + lb.x2,
      y2: eq.cy + lb.y2
    };
    const hitsOwnStub = stubZones.some(
      (sz) => box.x1 < sz.x2 && sz.x1 < box.x2 && box.y1 < sz.y2 && sz.y1 < box.y2
    );
    if (!hitsOwnStub) rects.push(box);
  });
  return rects;
}

function equipmentObstacleRects(eq) {
  const rects = [];
  const push = (kind, x1, y1, x2, y2) => {
    if (x2 <= x1 + ROUTE_EPS_MM || y2 <= y1 + ROUTE_EPS_MM) return;
    rects.push({ eqTag: eq.tag, kind, x1, y1, x2, y2 });
  };
  const x1 = eq.cx - eq.w / 2;
  const x2 = eq.cx + eq.w / 2;
  push('symbol', x1, eq.cy - eq.h / 2, x2, eq.cy + eq.h / 2);
  push('label', x1, eq.cy + eq.h / 2 + 1, x2, eq.cy + eq.h / 2 + 9);
  if (
    eq.type === 'horizontal_vessel' ||
    eq.type === 'vertical_separator' ||
    eq.type === 'slug_catcher' ||
    eq.isBoundary ||
    eq.type === 'battery_limit'
  ) {
    push('caption', x1, eq.cy - eq.h / 2 - 8, x2, eq.cy - eq.h / 2 - 2);
  }
  for (const trRect of equipmentTrimObstacleRects(eq)) {
    push(trRect.kind, trRect.x1, trRect.y1, trRect.x2, trRect.y2);
  }
  return rects;
}

/**
 * AABB obstacle reservation grid over the whole sheet. Cell state bits:
 * 2 = hard (cell overlaps an equipment box interior), 1 = soft (cell is
 * inside a box expanded by ROUTE_CLEARANCE_MM but not hard), 0 = free
 * corridor cell with >= 10 mm clearance from every equipment box.
 */
function buildRouteGrid(obstacleRects) {
  const cols = Math.ceil(SHEET_W / ROUTE_CELL_MM);
  const rows = Math.ceil(SHEET_H / ROUTE_CELL_MM);
  const cells = new Uint8Array(cols * rows);
  for (const rect of obstacleRects) markRouteGridBox(cells, cols, rows, rect, 2);
  for (const rect of obstacleRects) markRouteGridBox(cells, cols, rows, expandBox(rect, ROUTE_CLEARANCE_MM), 1);
  return { cellMm: ROUTE_CELL_MM, cols, rows, cells };
}

const ROUTE_POKE_MM = 1; // min box-bite depth (per axis) that makes a cell hard

function markRouteGridBox(cells, cols, rows, box, bit) {
  const eps = ROUTE_EPS_MM;
  const cell = ROUTE_CELL_MM;
  const gx0 = Math.max(0, Math.floor(box.x1 / cell) - 1);
  const gx1 = Math.min(cols - 1, Math.floor(box.x2 / cell) + 1);
  const gy0 = Math.max(0, Math.floor(box.y1 / cell) - 1);
  const gy1 = Math.min(rows - 1, Math.floor(box.y2 / cell) + 1);
  for (let gx = gx0; gx <= gx1; gx++) {
    const cx1 = gx * cell;
    const cx2 = cx1 + cell;
    const ovX = Math.min(cx2, box.x2) - Math.max(cx1, box.x1);
    if (ovX <= eps) continue;
    for (let gy = gy0; gy <= gy1; gy++) {
      const cy1 = gy * cell;
      const cy2 = cy1 + cell;
      const ovY = Math.min(cy2, box.y2) - Math.max(cy1, box.y1);
      if (ovY <= eps) continue;
      const index = gy * cols + gx;
      if (bit === 2) {
        // Hard only where the box bites at least ROUTE_POKE_MM deep on both
        // axes: shallow straddle cells stay soft so the squeeze corridors
        // between closely packed equipment remain routable (the exact
        // segment/box checks still arbitrate every accepted segment).
        if (ovX >= ROUTE_POKE_MM && ovY >= ROUTE_POKE_MM) cells[index] |= 2;
      } else if (!(cells[index] & 2)) {
        cells[index] |= 1;
      }
    }
  }
}

/** Highest reservation state (0 free, 1 soft, 2 hard) along a lane over a span. */
function routeLaneState(grid, laneCell, spanCellLo, spanCellHi, horizontal) {
  let state = 0;
  if (horizontal) {
    const gy = laneCell;
    if (gy < 0 || gy >= grid.rows) return 2;
    for (let gx = spanCellLo; gx <= spanCellHi; gx++) {
      if (gx < 0 || gx >= grid.cols) return 2;
      state = Math.max(state, grid.cells[gy * grid.cols + gx]);
    }
  } else {
    const gx = laneCell;
    if (gx < 0 || gx >= grid.cols) return 2;
    for (let gy = spanCellLo; gy <= spanCellHi; gy++) {
      if (gy < 0 || gy >= grid.rows) return 2;
      state = Math.max(state, grid.cells[gy * grid.cols + gx]);
    }
  }
  return state;
}

/**
 * Corridor lane candidates for jogging a segment out of an obstacle:
 * grid-aligned lanes sorted by reservation state (free 10 mm corridors
 * first, then soft lanes), then by distance from the current lane. Lanes
 * sit on cell centres so a segment never straddles a cell boundary.
 */
function corridorLaneCandidates(grid, horizontal, fixedLo, fixedHi, curCoord, reachMm) {
  const cell = grid.cellMm;
  const spanLo = Math.floor(Math.min(fixedLo, fixedHi) / cell);
  const spanHi = Math.floor(Math.max(fixedLo, fixedHi) / cell);
  const curCell = Math.floor(curCoord / cell);
  const reach = Math.ceil(reachMm / cell);
  const out = [];
  const lo = Math.max(0, curCell - reach);
  const hi = Math.min((horizontal ? grid.rows : grid.cols) - 1, curCell + reach);
  for (let gIdx = lo; gIdx <= hi; gIdx++) {
    const state = routeLaneState(grid, gIdx, spanLo, spanHi, horizontal);
    if (state >= 2) continue;
    const lane = gIdx * cell + cell / 2;
    out.push({ lane, rank: state, dist: Math.abs(lane - curCoord) });
  }
  out.sort((a, b) => a.rank - b.rank || a.dist - b.dist || a.lane - b.lane);
  return out.map((c) => c.lane);
}

/**
 * Exact overlap of an axis-aligned segment with a box interior. Returns
 * null for no overlap, and for boundary grazes (overlap thinner than the
 * geometry epsilon), which drafting treats as touching, not crossing.
 */
function orthoSegBoxOverlap(p1, p2, box) {
  const eps = ROUTE_EPS_MM;
  if (Math.abs(p1[1] - p2[1]) <= eps) {
    const y = (p1[1] + p2[1]) / 2;
    if (y <= box.y1 + eps || y >= box.y2 - eps) return null;
    const a = Math.max(Math.min(p1[0], p2[0]), box.x1);
    const b = Math.min(Math.max(p1[0], p2[0]), box.x2);
    if (b - a <= eps) return null;
    return { axis: 'h', coord: y, a, b };
  }
  if (Math.abs(p1[0] - p2[0]) <= eps) {
    const x = (p1[0] + p2[0]) / 2;
    if (x <= box.x1 + eps || x >= box.x2 - eps) return null;
    const a = Math.max(Math.min(p1[1], p2[1]), box.y1);
    const b = Math.min(Math.max(p1[1], p2[1]), box.y2);
    if (b - a <= eps) return null;
    return { axis: 'v', coord: x, a, b };
  }
  return null;
}

/**
 * Nozzle attachment stub of a line end: the straight 14 mm + slack reach
 * from the vertex the router anchors on, along the nozzle axis. Overlap
 * between a segment and boxes of the SAME equipment is legal exactly there.
 */
function nozzleStubForAnchor(pathPt, eq, nozzleId) {
  if (!pathPt) return null;
  const nz = eq && eq.nozzles ? eq.nozzles[nozzleId] : null;
  const dir = nz ? NOZZLE_DIR[nz.side] || [0, 0] : [0, 0];
  const len = NOZZLE_STUB + ROUTE_STUB_SLACK_MM;
  if (dir[0] !== 0) return { eqTag: eq.tag, axis: 'h', coord: pathPt[1], a: pathPt[0], b: pathPt[0] + dir[0] * len };
  if (dir[1] !== 0) return { eqTag: eq.tag, axis: 'v', coord: pathPt[0], a: pathPt[1], b: pathPt[1] + dir[1] * len };
  return null;
}

function overlapAllowedByStub(ov, stub) {
  if (!stub) return false;
  const eps = ROUTE_STUB_SLACK_MM;
  if (ov.axis !== stub.axis) return false;
  if (Math.abs(ov.coord - stub.coord) > eps) return false;
  return ov.a >= Math.min(stub.a, stub.b) - eps && ov.b <= Math.max(stub.a, stub.b) + eps;
}

/** All (segment, box) interior overlaps of a path that no nozzle stub excuses. */
function pathCollisions(path, obstacleRects, stubs) {
  const out = [];
  if (!Array.isArray(path) || path.length < 2) return out;
  for (let i = 0; i < path.length - 1; i++) {
    for (const box of obstacleRects) {
      const ov = orthoSegBoxOverlap(path[i], path[i + 1], box);
      if (!ov) continue;
      if (stubs.some((stub) => stub && stub.eqTag === box.eqTag && overlapAllowedByStub(ov, stub))) continue;
      out.push({ segIndex: i, box, ov });
    }
  }
  return out;
}

/** Euclidean clearance between an orthogonal segment and a box (0 if touching). */
function orthoSegBoxDistance(p1, p2, box) {
  const dx = Math.max(Math.min(p1[0], p2[0]) - box.x2, box.x1 - Math.max(p1[0], p2[0]), 0);
  const yLo = Math.min(p1[1], p2[1]);
  const yHi = Math.max(p1[1], p2[1]);
  const dy = Math.max(yLo - box.y2, box.y1 - yHi, 0);
  if (Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM) {
    const y = (p1[1] + p2[1]) / 2;
    const dyv = Math.max(box.y1 - y, y - box.y2, 0);
    const dxv = Math.max(Math.min(p1[0], p2[0]) - box.x2, box.x1 - Math.max(p1[0], p2[0]), 0);
    return Math.hypot(dxv, dyv);
  }
  if (Math.abs(p1[0] - p2[0]) <= ROUTE_EPS_MM) {
    const x = (p1[0] + p2[0]) / 2;
    const dxv = Math.max(box.x1 - x, x - box.x2, 0);
    return Math.hypot(dxv, dy);
  }
  return Math.hypot(dx, dy);
}

function simplifyOrthoPath(pts) {
  // Snap every vertex to the 1 mm drafting grid, split any residual
  // diagonal with an H-then-V corner, drop zero-length runs and collapse
  // only SAME-DIRECTION collinear runs. A collinear vertex where the path
  // REVERSES direction is a real double-back corner (dropping it would
  // weld two opposing runs into one long segment that cuts through
  // whatever lies between, so it is always kept).
  const g = (v) => Math.round(v);
  const split = [];
  for (const p of pts) {
    const q = [g(p[0]), g(p[1])];
    const last = split[split.length - 1];
    if (!last) {
      split.push(q);
      continue;
    }
    const ddx = q[0] - last[0];
    const ddy = q[1] - last[1];
    if (ddx === 0 && ddy === 0) continue;
    if (ddx !== 0 && ddy !== 0) split.push([q[0], last[1]]); // H then V corner
    split.push(q);
  }
  const out = [];
  for (const p of split) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    const pr = out[out.length - 2];
    if (last && pr) {
      if (pr[1] === last[1] && last[1] === p[1]) {
        // Horizontal run: collapse only when the direction is preserved.
        const dirPrev = Math.sign(last[0] - pr[0]);
        const dirNext = Math.sign(p[0] - last[0]);
        if (dirPrev === dirNext && dirPrev !== 0) {
          out[out.length - 1] = p;
          continue;
        }
      }
      if (pr[0] === last[0] && last[0] === p[0]) {
        const dirPrev = Math.sign(last[1] - pr[1]);
        const dirNext = Math.sign(p[1] - last[1]);
        if (dirPrev === dirNext && dirPrev !== 0) {
          out[out.length - 1] = p;
          continue;
        }
      }
    }
    out.push(p);
  }
  return out;
}

function spliceJog(path, segIndex, lane) {
  const p1 = path[segIndex];
  const p2 = path[segIndex + 1];
  const out = path.slice(0, segIndex + 1);
  if (Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM) {
    out.push([p1[0], lane]);
    out.push([p2[0], lane]);
  } else {
    out.push([lane, p1[1]]);
    out.push([lane, p2[1]]);
  }
  out.push(p2);
  for (let i = segIndex + 2; i < path.length; i++) out.push(path[i]);
  return out;
}

function stubPreservedAfterEdit(path, expectedDir0, expectedDirN, minStartLen, minEndLen) {
  if (!Array.isArray(path) || path.length < 2) return false;
  if (expectedDir0 && (expectedDir0[0] !== 0 || expectedDir0[1] !== 0) && minStartLen > 0) {
    const dx0 = path[1][0] - path[0][0];
    const dy0 = path[1][1] - path[0][1];
    if (Math.sign(dx0) !== Math.sign(expectedDir0[0]) || Math.sign(dy0) !== Math.sign(expectedDir0[1])) {
      return false;
    }
    if (Math.hypot(dx0, dy0) + ROUTE_EPS_MM < minStartLen) return false;
  }
  if (expectedDirN && (expectedDirN[0] !== 0 || expectedDirN[1] !== 0) && minEndLen > 0) {
    const n = path.length;
    const dxN = path[n - 2][0] - path[n - 1][0];
    const dyN = path[n - 2][1] - path[n - 1][1];
    if (Math.sign(dxN) !== Math.sign(expectedDirN[0]) || Math.sign(dyN) !== Math.sign(expectedDirN[1])) {
      return false;
    }
    if (Math.hypot(dxN, dyN) + ROUTE_EPS_MM < minEndLen) return false;
  }
  return true;
}

function repairLineAgainstObstacles(path, obstacleRects, stubs, laneBounds, grid, dir0, dirN) {
  let cur = simplifyOrthoPath(path);
  let jogs = 0;
  let remaining = pathCollisions(cur, obstacleRects, stubs).length;
  const origStartLen =
    cur.length >= 2 ? Math.hypot(cur[1][0] - cur[0][0], cur[1][1] - cur[0][1]) : 0;
  const origEndLen =
    cur.length >= 2 ? Math.hypot(cur[cur.length - 1][0] - cur[cur.length - 2][0], cur[cur.length - 1][1] - cur[cur.length - 2][1]) : 0;
  const minStart = dir0 && origStartLen >= NOZZLE_STUB - ROUTE_EPS_MM ? NOZZLE_STUB : 0;
  const minEnd = dirN && origEndLen >= NOZZLE_STUB - ROUTE_EPS_MM ? NOZZLE_STUB : 0;

  for (let round = 0; round < ROUTE_MAX_ROUNDS && remaining > 0; round++) {
    const hits = pathCollisions(cur, obstacleRects, stubs);
    remaining = hits.length;
    if (hits.length === 0) break;
    // Prefer repairing interior segments (1 .. len-3) so nozzle stubs never bend inside stub clearance.
    const hit =
      hits.find((h) => h.segIndex >= 1 && h.segIndex <= cur.length - 3) || hits[0];
    if (hit.segIndex === 0 || hit.segIndex >= cur.length - 2) {
      return { path: cur, jogs, resolved: false, remaining };
    }
    const p1 = cur[hit.segIndex];
    const p2 = cur[hit.segIndex + 1];
    const horizontal = Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM;
    const curCoord = horizontal ? p1[1] : p1[0];
    const fixedLo = horizontal ? Math.min(p1[0], p2[0]) : Math.min(p1[1], p2[1]);
    const fixedHi = horizontal ? Math.max(p1[0], p2[0]) : Math.max(p1[1], p2[1]);
    const lanes = corridorLaneCandidates(grid, horizontal, fixedLo, fixedHi, curCoord, 180);
    let best = null;
    for (const lane of lanes) {
      const lo = horizontal ? laneBounds.yMin : laneBounds.xMin;
      const hi = horizontal ? laneBounds.yMax : laneBounds.xMax;
      if (lane < lo || lane > hi) continue;
      const cand = simplifyOrthoPath(spliceJog(cur, hit.segIndex, lane));
      if (cand.length < 2) continue;
      if (!stubPreservedAfterEdit(cand, dir0, dirN, minStart, minEnd)) continue;
      if (pathCollisions(cand, obstacleRects, stubs).length < hits.length) {
        best = cand;
        break;
      }
    }
    if (!best) return { path: cur, jogs, resolved: false, remaining };
    cur = best;
    jogs += 1;
    remaining = pathCollisions(cur, obstacleRects, stubs).length;
  }
  return { path: cur, jogs, resolved: remaining === 0, remaining };
}

/* --- Grid A* re-route (fallback when jogs cannot resolve a collision) ---- */

function routeCellOf(grid, x, y) {
  const cell = grid.cellMm;
  return {
    gx: Math.min(grid.cols - 1, Math.max(0, Math.floor(x / cell))),
    gy: Math.min(grid.rows - 1, Math.max(0, Math.floor(y / cell)))
  };
}

/** Minimal binary heap for the A* open set (deterministic tie-breaks). */
class RouteHeap {
  constructor() {
    this.items = [];
  }
  push(item) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.less(items[i], items[parent])) {
        const tmp = items[i];
        items[i] = items[parent];
        items[parent] = tmp;
        i = parent;
      } else break;
    }
  }
  less(a, b) {
    if (a.f !== b.f) return a.f < b.f;
    if (a.h !== b.h) return a.h < b.h;
    return a.seq < b.seq;
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const rIs = i * 2 + 2;
        let m = i;
        if (l < items.length && this.less(items[l], items[m])) m = l;
        if (rIs < items.length && this.less(items[rIs], items[m])) m = rIs;
        if (m === i) break;
        const tmp = items[i];
        items[i] = items[m];
        items[m] = tmp;
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.items.length;
  }
}

/**
 * A* over the obstacle reservation grid from one anchor to the other.
 * Hard reservation cells are impassable; soft cells are traversed only under
 * a penalty so >= 10 mm corridors win.
 */
function rerouteThroughGrid(grid, p0, dir0, pN, dirN, laneBounds, seedAtStartPoint) {
  const start = seedAtStartPoint
    ? routeCellOf(grid, p0[0], p0[1])
    : routeCellOf(grid, p0[0] + dir0[0] * ROUTE_CELL_MM * 0.5, p0[1] + dir0[1] * ROUTE_CELL_MM * 0.5);
  const goal = routeCellOf(grid, pN[0], pN[1]);
  const cells = grid.cells;
  const cols = grid.cols;
  const rows = grid.rows;
  const cell = grid.cellMm;
  const gxLo = laneBounds ? Math.max(0, Math.floor(laneBounds.xMin / cell)) : 0;
  const gxHi = laneBounds ? Math.min(cols - 1, Math.floor(laneBounds.xMax / cell)) : cols - 1;
  const gyLo = laneBounds ? Math.max(0, Math.floor(laneBounds.yMin / cell)) : 0;
  const gyHi = laneBounds ? Math.min(rows - 1, Math.floor(laneBounds.yMax / cell)) : rows - 1;
  const passable = (gx, gy) => {
    if (gx < gxLo || gy < gyLo || gx > gxHi || gy > gyHi) return false;
    return (cells[gy * cols + gx] & 2) === 0;
  };
  const isFirst = (gx, gy) => gx === start.gx && gy === start.gy;
  const isGoal = (gx, gy) => gx === goal.gx && gy === goal.gy;
  if (seedAtStartPoint && !passable(start.gx, start.gy)) return null;
  const seedMoves = [];
  if (dir0[0] !== 0 || dir0[1] !== 0) seedMoves.push([dir0[0], dir0[1]]);
  seedMoves.push([0, 1], [0, -1], [1, 0], [-1, 0]);
  const seedStates = [];
  for (const move of seedMoves) {
    if (move[0] === -dir0[0] && move[1] === -dir0[1]) continue;
    const gx = start.gx + move[0];
    const gy = start.gy + move[1];
    if (gx === start.gx && gy === start.gy) continue;
    if (!passable(gx, gy)) continue;
    if (seedStates.some((s) => s.gx === gx && s.gy === gy)) continue;
    seedStates.push({ gx, gy, move });
  }
  if (seedStates.length === 0) return null;
  const hasDirN = dirN[0] !== 0 || dirN[1] !== 0;
  const invDirN = [-dirN[0], -dirN[1]];

  const gScore = new Map();
  const cameFrom = new Map();
  const cameMove = new Map();
  const heap = new RouteHeap();
  let seq = 0;
  const hOf = (gx, gy) => Math.abs(gx - goal.gx) + Math.abs(gy - goal.gy);
  const key = (gx, gy) => gy * cols + gx;
  const softAt = (gx, gy) => (cells[gy * cols + gx] & 1) !== 0;
  const STEP_COST = 1;
  const SOFT_COST = 24;
  const TURN_COST = 18;

  for (const seed of seedStates) {
    const g = STEP_COST + (seed.move[0] === dir0[0] && seed.move[1] === dir0[1] ? 0 : TURN_COST);
    const k = key(seed.gx, seed.gy);
    gScore.set(k, g);
    cameFrom.set(k, null);
    cameMove.set(k, seed.move);
    heap.push({
      f: g + hOf(seed.gx, seed.gy),
      h: hOf(seed.gx, seed.gy),
      gx: seed.gx,
      gy: seed.gy,
      g,
      move: seed.move,
      seq: seq++
    });
  }
  let endNode = null;
  while (heap.size > 0) {
    const node = heap.pop();
    const nk = key(node.gx, node.gy);
    if (gScore.get(nk) !== undefined && gScore.get(nk) < node.g) continue;
    if (isGoal(node.gx, node.gy)) {
      if (!hasDirN || (node.move[0] === invDirN[0] && node.move[1] === invDirN[1])) {
        endNode = node;
        break;
      }
      continue;
    }
    for (const move of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const nx = node.gx + move[0];
      const ny = node.gy + move[1];
      if (nx < gxLo || gyLo > ny || nx > gxHi || ny > gyHi) continue;
      const nKey = key(nx, ny);
      if (isGoal(nx, ny)) {
        if (hasDirN && !(move[0] === invDirN[0] && move[1] === invDirN[1])) continue;
      } else if (isFirst(nx, ny)) {
        continue;
      } else if (!passable(nx, ny)) {
        continue;
      }
      const turn = node.move && (node.move[0] !== move[0] || node.move[1] !== move[1]) ? TURN_COST : 0;
      const step = STEP_COST + turn + (softAt(nx, ny) ? SOFT_COST : 0);
      const ng = node.g + step;
      const known = gScore.get(nKey);
      if (known !== undefined && known <= ng) continue;
      cameFrom.set(nKey, nk);
      cameMove.set(nKey, move);
      gScore.set(nKey, ng);
      const h = hOf(nx, ny);
      heap.push({ f: ng + h, h, gx: nx, gy: ny, g: ng, move, seq: seq++ });
    }
  }
  if (!endNode) return null;
  const out = [];
  let cur = endNode;
  for (;;) {
    out.unshift({ gx: cur.gx, gy: cur.gy });
    const prevKey = cameFrom.get(key(cur.gx, cur.gy));
    if (prevKey === null || prevKey === undefined) break;
    const pgx = Math.floor(prevKey / cols);
    cur = { gx: prevKey - pgx * cols, gy: pgx };
    if (isFirst(cur.gx, cur.gy)) {
      out.unshift({ gx: start.gx, gy: start.gy });
      break;
    }
  }
  if (out[0].gx !== start.gx || out[0].gy !== start.gy) out.unshift({ gx: start.gx, gy: start.gy });
  return out;
}

function rerouteLineWithStubs(grid, p0, dir0, pN, dirN, obstacleRects, stubs, bounds) {
  const g = (v) => Math.round(v);
  const a = [g(p0[0] + dir0[0] * NOZZLE_STUB), g(p0[1] + dir0[1] * NOZZLE_STUB)];
  const b = [g(pN[0] + dirN[0] * NOZZLE_STUB), g(pN[1] + dirN[1] * NOZZLE_STUB)];
  // Try routing strictly from nozzle stub tip a to stub tip b first so both stubs remain >= NOZZLE_STUB.
  if (
    a[0] >= bounds.xMin &&
    a[0] <= bounds.xMax &&
    a[1] >= bounds.yMin &&
    a[1] <= bounds.yMax &&
    b[0] >= bounds.xMin &&
    b[0] <= bounds.xMax &&
    b[1] >= bounds.yMin &&
    b[1] <= bounds.yMax
  ) {
    const stubOnlyHit = pathCollisions([p0, a], obstacleRects, stubs).length + pathCollisions([b, pN], obstacleRects, stubs).length;
    if (stubOnlyHit === 0) {
      const midCells = rerouteThroughGrid(grid, a, dir0, b, dirN, bounds, true);
      if (midCells) {
        const midVerts = cellPathVertices(grid, midCells, a, a, b, dir0);
        if (midVerts) {
          const full = simplifyOrthoPath([p0, ...midVerts, pN]);
          if (
            stubPreservedAfterEdit(full, dir0, dirN, NOZZLE_STUB, NOZZLE_STUB) &&
            pathCollisions(full, obstacleRects, stubs).length === 0
          ) {
            return full;
          }
        }
      }
    }
  }
  const cells = rerouteThroughGrid(grid, p0, dir0, pN, dirN, bounds, false);
  const s0 = [p0[0] + dir0[0] * ROUTE_CELL_MM * 0.5, p0[1] + dir0[1] * ROUTE_CELL_MM * 0.5];
  const verts = cells ? cellPathVertices(grid, cells, s0, p0, pN, dir0) : null;
  const alt = verts ? simplifyOrthoPath(verts) : null;
  if (alt && pathCollisions(alt, obstacleRects, stubs).length === 0) return alt;
  return null;
}

/**
 * Reconstruct an exactly-anchored orthogonal vertex path from a cell path.
 */
function cellPathVertices(grid, cellPath, s0, p0, pN, dir0) {
  if (!cellPath || cellPath.length === 0) return null;
  const cell = grid.cellMm;
  const dirs = [];
  for (let i = 1; i < cellPath.length; i++) {
    dirs.push([Math.sign(cellPath[i].gx - cellPath[i - 1].gx), Math.sign(cellPath[i].gy - cellPath[i - 1].gy)]);
  }
  if (dirs.length === 0) {
    if (p0[0] === pN[0] || p0[1] === pN[1]) return [p0, pN];
    return simplifyOrthoPath([p0, [s0[0], p0[1]], s0, [s0[0], pN[1]], pN]);
  }
  const runs = [];
  const sameDir = (aDirs, bDirs) => aDirs[0] === bDirs[0] && aDirs[1] === bDirs[1];
  const firstIsStub = sameDir(dirs[0], dir0);
  if (!firstIsStub) runs.push({ dir: [dir0[0], dir0[1]], count: 0 });
  for (const mv of dirs) {
    const last = runs[runs.length - 1];
    if (last && sameDir(last.dir, mv)) last.count += 1;
    else runs.push({ dir: [mv[0], mv[1]], count: 1 });
  }
  const runStart = [];
  {
    let acc = 0;
    for (const run of runs) {
      runStart.push(acc);
      acc += run.count;
    }
  }
  const lineVal = [];
  for (let j = 0; j < runs.length; j++) {
    if (j === 0) {
      lineVal.push(runs[0].dir[0] !== 0 ? s0[1] : s0[0]);
      continue;
    }
    if (j === 1 && !firstIsStub) {
      lineVal.push(Math.round(runs[1].dir[0] !== 0 ? s0[1] : s0[0]));
      continue;
    }
    const turnCell = cellPath[runStart[j] - 1];
    const horizontal = runs[j].dir[0] !== 0;
    lineVal.push(Math.round(horizontal ? turnCell.gy * cell + cell / 2 : turnCell.gx * cell + cell / 2));
  }
  const lastRun = runs[runs.length - 1];
  if (lastRun.dir[0] !== 0) lineVal[lineVal.length - 1] = pN[1];
  else lineVal[lineVal.length - 1] = pN[0];

  const vertices = [p0, s0];
  for (let k = 1; k < runs.length; k++) {
    const prev = lineVal[k - 1];
    const next = lineVal[k];
    if (runs[k - 1].dir[0] !== 0) vertices.push([next, prev]);
    else vertices.push([prev, next]);
  }
  vertices.push(pN);
  return simplifyOrthoPath(vertices);
}

/** Reporting-only count: line/box pairs closer than ROUTE_CLEARANCE_MM. */
function corridorViolations(path, obstacleRects, stubs) {
  let count = 0;
  const ownTags = new Set(stubs.filter(Boolean).map((s) => s.eqTag));
  if (!Array.isArray(path) || path.length < 2) return 0;
  for (let i = 0; i < path.length - 1; i++) {
    for (const box of obstacleRects) {
      if (ownTags.has(box.eqTag)) continue;
      const d = orthoSegBoxDistance(path[i], path[i + 1], box);
      if (d < ROUTE_CLEARANCE_MM - ROUTE_EPS_MM) count += 1;
    }
  }
  return count;
}

/**
 * Lane-stagger guard: a shared-corridor run may only shift onto lanes the
 * obstacle grid marks clear, preserving obstacles and >= 10 mm clearance.
 */
function laneShiftClear(grid, fixedLo, fixedHi, laneCoord, horizontal) {
  if (!grid) return true;
  const cell = grid.cellMm;
  const maxSpan = horizontal ? grid.cols - 1 : grid.rows - 1;
  const spanA = Math.max(0, Math.floor(Math.min(fixedLo, fixedHi) / cell));
  const spanB = Math.min(maxSpan, Math.floor(Math.max(fixedLo, fixedHi) / cell));
  return routeLaneState(grid, Math.floor(laneCoord / cell), spanA, spanB, horizontal) === 0;
}

function shiftSegmentIntoFreeLane(
  lineLayoutEntry,
  segIndex,
  offsetBase,
  grid,
  obstacleRects,
  otherSegments,
  bounds
) {
  const path = lineLayoutEntry.path;
  if (segIndex <= 0 || segIndex >= path.length - 2) return 0;
  const p1 = path[segIndex];
  const p2 = path[segIndex + 1];
  const axis = lineAxisOf(p1, p2);
  if (!axis) return 0;
  const horizontal = axis === 'h';
  const curCoord = horizontal ? p1[1] : p1[0];
  const fixedLo = horizontal ? Math.min(p1[0], p2[0]) : Math.min(p1[1], p2[1]);
  const fixedHi = horizontal ? Math.max(p1[0], p2[0]) : Math.max(p1[1], p2[1]);
  const origStartLen = Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]);
  const origEndLen = Math.hypot(
    path[path.length - 1][0] - path[path.length - 2][0],
    path[path.length - 1][1] - path[path.length - 2][1]
  );
  const minStart = lineLayoutEntry.dir0 && origStartLen >= NOZZLE_STUB - ROUTE_EPS_MM ? NOZZLE_STUB : 0;
  const minEnd = lineLayoutEntry.dirN && origEndLen >= NOZZLE_STUB - ROUTE_EPS_MM ? NOZZLE_STUB : 0;

  const mag = Math.max(7, Math.abs(offsetBase));
  const sign = offsetBase < 0 ? -1 : 1;
  const candidates = [];
  for (let k = 1; k <= 5; k++) {
    candidates.push(sign * mag * k, -sign * mag * k);
  }
  const prev = path[segIndex - 1];
  const next = path[segIndex + 2];
  for (const delta of candidates) {
    const lane = Math.round(curCoord + delta);
    if (bounds) {
      const lo = horizontal ? bounds.yMin : bounds.xMin;
      const hi = horizontal ? bounds.yMax : bounds.xMax;
      if (lane < lo || lane > hi) continue;
    }
    if (horizontal) {
      if (prev && Math.abs(lane - prev[1]) < 4) continue;
      if (next && Math.abs(next[1] - lane) < 4) continue;
    } else {
      if (prev && Math.abs(lane - prev[0]) < 4) continue;
      if (next && Math.abs(next[0] - lane) < 4) continue;
    }
    if (!laneShiftClear(grid, fixedLo, fixedHi, lane, horizontal)) continue;
    const cand = path.map((pt, idx) => {
      if (idx !== segIndex && idx !== segIndex + 1) return [pt[0], pt[1]];
      return horizontal ? [pt[0], lane] : [lane, pt[1]];
    });
    if (!stubPreservedAfterEdit(cand, lineLayoutEntry.dir0, lineLayoutEntry.dirN, minStart, minEnd)) continue;
    if (Array.isArray(obstacleRects) && obstacleRects.length > 0) {
      if (pathCollisions(cand, obstacleRects, lineLayoutEntry.stubs || []).length > 0) continue;
    }
    if (Array.isArray(otherSegments)) {
      const overlapsOther = otherSegments.some((seg) => {
        if (seg.axis !== axis) return false;
        if (Math.abs(seg.coord - lane) >= 6.5) return false;
        return Math.min(seg.hi, fixedHi) - Math.max(seg.lo, fixedLo) > 1.0;
      });
      if (overlapsOther) continue;
    }
    if (horizontal) {
      p1[1] = lane;
      p2[1] = lane;
    } else {
      p1[0] = lane;
      p2[0] = lane;
    }
    return delta;
  }
  return 0;
}

function staggerSharedCorridors(lineLayouts, routeGrid, obstacleRects, boundsByLine) {
  const seenSegs = [];
  for (let li = 0; li < lineLayouts.length; li++) {
    const l = lineLayouts[li];
    const bounds = boundsByLine ? boundsByLine[li] : null;
    for (let i = 1; i < l.path.length - 2; i++) {
      const axis = lineAxisOf(l.path[i], l.path[i + 1]);
      if (!axis) continue;
      const len = Math.hypot(l.path[i + 1][0] - l.path[i][0], l.path[i + 1][1] - l.path[i][1]);
      if (len < 4) continue;
      const coord = axis === 'h' ? l.path[i][1] : l.path[i][0];
      const lo = axis === 'h' ? Math.min(l.path[i][0], l.path[i + 1][0]) : Math.min(l.path[i][1], l.path[i + 1][1]);
      const hi = axis === 'h' ? Math.max(l.path[i][0], l.path[i + 1][0]) : Math.max(l.path[i][1], l.path[i + 1][1]);
      const conflicts = seenSegs.filter(
        (s) => s.li !== li && s.axis === axis && Math.abs(s.coord - coord) < 6.5 && Math.min(s.hi, hi) - Math.max(s.lo, lo) > 1.0
      );
      if (conflicts.length > 0) {
        const othersSameLineScope = seenSegs.filter((s) => s.li !== li);
        shiftSegmentIntoFreeLane(l, i, 8, routeGrid, obstacleRects, othersSameLineScope, bounds);
      }
      const nCoord = axis === 'h' ? l.path[i][1] : l.path[i][0];
      const nLo = axis === 'h' ? Math.min(l.path[i][0], l.path[i + 1][0]) : Math.min(l.path[i][1], l.path[i + 1][1]);
      const nHi = axis === 'h' ? Math.max(l.path[i][0], l.path[i + 1][0]) : Math.max(l.path[i][1], l.path[i + 1][1]);
      seenSegs.push({ li, axis, coord: nCoord, lo: nLo, hi: nHi });
    }
  }
}

function lineAxisOf(p1, p2) {
  if (Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM) return 'h';
  if (Math.abs(p1[0] - p2[0]) <= ROUTE_EPS_MM) return 'v';
  return null;
}

function pickMinorLineIndex(lineLayouts, liA, liB) {
  const sizeA = Number(lineLayouts[liA].config.sizeIn) || 0;
  const sizeB = Number(lineLayouts[liB].config.sizeIn) || 0;
  if (sizeA !== sizeB) return sizeA < sizeB ? liA : liB;
  return liB;
}

/**
 * ISA-5.1 crossing discipline. Detects every proper horizontal x vertical
 * intersection between two DIFFERENT lines (endpoint contacts within
 * ROUTE_CROSSING_MARGIN_MM are junctions, not crossings) and reserves a
 * semicircular bridge loop on the minor line's segment (falling back to the
 * crossing mate's perpendicular segment only when the minor segment is too
 * short or already crowded).
 */
function insertBridgeLoops(lineLayouts) {
  const segs = [];
  lineLayouts.forEach((l, li) => {
    for (let i = 0; i < l.path.length - 1; i++) {
      segs.push({ li, i, p1: l.path[i], p2: l.path[i + 1] });
    }
  });
  const hopsByLine = lineLayouts.map(() => new Map());
  let crossings = 0;
  let bridges = 0;
  let skipped = 0;
  const m = ROUTE_CROSSING_MARGIN_MM;

  const tryPlaceHopOn = (lineIdx, segIndex, onHorizontal, center) => {
    const v1 = lineLayouts[lineIdx].path[segIndex];
    const v2 = lineLayouts[lineIdx].path[segIndex + 1];
    const axis = onHorizontal ? 0 : 1;
    const lo = Math.min(v1[axis], v2[axis]);
    const hi = Math.max(v1[axis], v2[axis]);
    if (hi - lo < 2 * ROUTE_ARC_R + 1.0) return false;
    const margin = Math.min(0.6, (hi - lo - 2 * ROUTE_ARC_R) / 2);
    const c = Math.min(Math.max(center, lo + ROUTE_ARC_R + margin), hi - ROUTE_ARC_R - margin);
    const interval = { a: c - ROUTE_ARC_R, b: c + ROUTE_ARC_R };
    const list = hopsByLine[lineIdx].get(segIndex) || [];
    const overlaps = list.some((prev) => interval.a < prev.b + 0.3 && prev.a < interval.b + 0.3);
    if (overlaps) return false;
    list.push(interval);
    list.sort((p, q) => p.a - q.a);
    hopsByLine[lineIdx].set(segIndex, list);
    return true;
  };

  // Grid-row bucket index so the H x V pair scan below only visits candidate
  // pairs on near rows (O(n·k) instead of O(n^2) over all segments). Pure perf
  // refactor: the pair enumeration order (and therefore hop placement order)
  // is preserved exactly.
  const segAxis = segs.map((s) => lineAxisOf(s.p1, s.p2));
  const horizBucketsByY = new Map(); // int y bucket -> [seg index] (horizontal segs)
  const vertBucketsByY = new Map(); // int y bucket -> [seg index] (vertical segs spanned)
  const regBucket = (map, key, idx) => {
    if (!Number.isFinite(key)) return;
    const k = Math.floor(key);
    const arr = map.get(k);
    if (arr) arr.push(idx);
    else map.set(k, [idx]);
  };
  segs.forEach((s, idx) => {
    if (segAxis[idx] === 'h') {
      regBucket(horizBucketsByY, s.p1[1], idx);
      if (s.p2[1] !== s.p1[1]) regBucket(horizBucketsByY, s.p2[1], idx);
    } else if (segAxis[idx] === 'v') {
      const yLo = Math.min(s.p1[1], s.p2[1]) - 2 - m;
      const yHi = Math.max(s.p1[1], s.p2[1]) + 2 + m;
      for (let k = Math.floor(yLo); k <= Math.floor(yHi); k++) regBucket(vertBucketsByY, k, idx);
    }
  });

  for (let a = 0; a < segs.length; a++) {
    const axisA = segAxis[a];
    if (!axisA) continue;
    const sA = segs[a];
    const cand = [];
    const seenCand = new Set();
    const qLo = Math.floor(Math.min(sA.p1[1], sA.p2[1]) - 2 - m);
    const qHi = Math.floor(Math.max(sA.p1[1], sA.p2[1]) + 2 + m);
    const partnerBuckets = axisA === 'h' ? vertBucketsByY : horizBucketsByY;
    for (let k = qLo; k <= qHi; k++) {
      const arr = partnerBuckets.get(k);
      if (!arr) continue;
      for (const idx of arr) {
        if (idx > a && !seenCand.has(idx)) {
          seenCand.add(idx);
          cand.push(idx);
        }
      }
    }
    cand.sort((x, y) => x - y);
    for (const b of cand) {
      const sB = segs[b];
      if (sA.li === sB.li) continue;
      const axisB = segAxis[b];
      if (!axisB || axisB === axisA) continue;
      const h = axisA === 'h' ? sA : sB;
      const v = axisA === 'v' ? sA : sB;
      const cx = v.p1[0];
      const cy = h.p1[1];
      if (!(
        cx > Math.min(h.p1[0], h.p2[0]) + m &&
        cx < Math.max(h.p1[0], h.p2[0]) - m &&
        cy > Math.min(v.p1[1], v.p2[1]) + m &&
        cy < Math.max(v.p1[1], v.p2[1]) - m
      )) {
        continue;
      }
      crossings += 1;
      const minorLi = pickMinorLineIndex(lineLayouts, h.li, v.li);
      const majorLi = minorLi === h.li ? v.li : h.li;
      const minorHoriz = minorLi === h.li;
      const minorSeg = minorHoriz ? h.i : v.i;
      const majorSeg = majorLi === h.li ? h.i : v.i;
      if (tryPlaceHopOn(minorLi, minorSeg, minorHoriz, minorHoriz ? cx : cy)) {
        bridges += 1;
      } else if (tryPlaceHopOn(majorLi, majorSeg, !minorHoriz, !minorHoriz ? cx : cy)) {
        bridges += 1;
      } else {
        skipped += 1;
      }
    }
  }
  lineLayouts.forEach((l, li) => {
    l.hops = hopsByLine[li];
  });
  return { crossings, bridges, skipped };
}

/**
 * Path data with bridge loops spliced in: the minor line becomes a single
 * <path> whose straight legs remain strictly orthogonal and whose hop arcs
 * (A 3 3 0 0 1) replace the 6 mm stretch around each crossing.
 */
function pathDataWithHops(path, hopsBySeg) {
  let d = `M ${r(path[0][0])},${r(path[0][1])}`;
  for (let i = 0; i < path.length - 1; i++) {
    const p1 = path[i];
    const p2 = path[i + 1];
    const horizontal = Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM;
    const list = (hopsBySeg.get(i) || []).slice();
    const forward = horizontal ? p2[0] >= p1[0] : p2[1] >= p1[1];
    if (!forward) list.reverse();
    for (const hop of list) {
      const from = forward ? hop.a : hop.b;
      const to = forward ? hop.b : hop.a;
      if (horizontal) {
        d += ` L ${r(from)},${r(p1[1])}`;
        d += ` ${CROSSING_BRIDGE_ARC} ${r(to)},${r(p1[1])}`;
      } else {
        d += ` L ${r(p1[0])},${r(from)}`;
        d += ` ${CROSSING_BRIDGE_ARC} ${r(p1[0])},${r(to)}`;
      }
    }
    d += ` L ${r(p2[0])},${r(p2[1])}`;
  }
  return d;
}

/* ============================ Symbol fragments =========================== */

function symbWellhead() {
  return [
    '<circle cx="0.01" cy="0" r="10" fill="#ffffff" stroke="#1a1a1a"/>',
    '<circle cx="0.01" cy="0" r="2.6" fill="#1a1a1a"/>',
    '<line x1="0" y1="-10" x2="0" y2="-16"/>',
    '<line x1="-4.5" y1="-13" x2="4.5" y2="-13"/>'
  ];
}

function symbManifold() {
  return [
    '<rect x="-35" y="-4" width="70" height="8" rx="1.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>',
    '<line x1="-35" y1="0" x2="35" y2="0" stroke-width="0.8"/>',
    '<line x1="-20" y1="-4" x2="-20" y2="-12"/>',
    '<line x1="0" y1="-4" x2="0" y2="-12"/>',
    '<line x1="20" y1="-4" x2="20" y2="-12"/>',
    '<circle cx="-20" cy="-12" r="2.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<circle cx="0.01" cy="-12" r="2.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<circle cx="20" cy="-12" r="2.5" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbSlugCatcher() {
  return [
    '<rect x="-37" y="-10" width="74" height="20" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="-37" cy="0" rx="7" ry="10" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="37" cy="0" rx="7" ry="10" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-37" y1="-10" x2="37" y2="-10"/>',
    '<line x1="-37" y1="10" x2="37" y2="7"/>',
    '<line x1="-37" y1="-10" x2="-37" y2="10" stroke-width="0.6"/>',
    '<line x1="37" y1="-10" x2="37" y2="7" stroke-width="0.6"/>',
    '<line x1="0" y1="-2" x2="0" y2="9" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-30" y1="2" x2="-1" y2="2" stroke-dasharray="3 2" stroke-width="0.6"/>',
    '<path d="M-20 9.2 L-20 16.5"/>',
    '<path d="M20 7.8 L20 15.5"/>',
    '<path d="M-24 16.5 L-16 16.5"/>',
    '<path d="M16 15.5 L24 15.5"/>',
    '<path d="M-28 10 L-25 15 L-31 15 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M28 8.5 L31 14 L25 14 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbHorizontalVessel() {
  return [
    '<rect x="-31" y="-12" width="62" height="24" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="-31" cy="0" rx="6" ry="12" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="31" cy="0" rx="6" ry="12" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-31" y1="-12" x2="31" y2="-12"/>',
    '<line x1="-31" y1="12" x2="31" y2="12"/>',
    '<line x1="-31" y1="-12" x2="-31" y2="12" stroke-width="0.6"/>',
    '<line x1="31" y1="-12" x2="31" y2="12" stroke-width="0.6"/>',
    '<line x1="-28" y1="-7" x2="-20" y2="-7" stroke-width="0.8"/>',
    '<line x1="-20" y1="-7" x2="-20" y2="0" stroke-width="0.8"/>',
    '<line x1="8" y1="-2" x2="8" y2="12" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-29" y1="3" x2="7" y2="3" stroke-dasharray="3 2" stroke-width="0.6"/>',
    '<line x1="9" y1="8" x2="29" y2="8" stroke-dasharray="3 2" stroke-width="0.6"/>',
    '<path d="M-22 12 L-17 17.5 L-27 17.5 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M22 12 L27 17.5 L17 17.5 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbVerticalSeparator() {
  return [
    '<rect x="-14" y="-26" width="28" height="52" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-26" rx="14" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="26" rx="14" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-14" y1="-26" x2="-14" y2="26"/>',
    '<line x1="14" y1="-26" x2="14" y2="26"/>',
    '<line x1="-14" y1="-26" x2="14" y2="-26" stroke-width="0.6"/>',
    '<line x1="-14" y1="26" x2="14" y2="26" stroke-width="0.6"/>',
    '<rect x="-11" y="-18" width="22" height="4" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.6" stroke-dasharray="2 1.5"/>',
    '<line x1="-11" y1="-18" x2="11" y2="-14" stroke-width="0.6"/>',
    '<line x1="-11" y1="-14" x2="11" y2="-18" stroke-width="0.6"/>',
    '<path d="M-14 -4 L-7 -4 L-7 3" fill="none" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-4" y1="24" x2="4" y2="24" stroke-width="0.8"/>',
    '<line x1="0" y1="21" x2="0" y2="26" stroke-width="0.8"/>',
    '<line x1="-12" y1="12" x2="12" y2="12" stroke-dasharray="3 2" stroke-width="0.6"/>',
    '<path d="M-8 30 L-5 34.5 L-11 34.5 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M8 30 L11 34.5 L5 34.5 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbHeaterTreater() {
  return [
    '<rect x="-24" y="-15" width="48" height="30" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="-24" cy="0" rx="6" ry="15" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="24" cy="0" rx="6" ry="15" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-24" y1="-15" x2="24" y2="-15"/>',
    '<line x1="-24" y1="15" x2="24" y2="15"/>',
    '<line x1="-24" y1="-15" x2="-24" y2="15" stroke-width="0.6"/>',
    '<line x1="24" y1="-15" x2="24" y2="15" stroke-width="0.6"/>',
    '<rect x="-28" y="18" width="56" height="10" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-34" y1="23" x2="-28" y2="23"/>',
    '<line x1="28" y1="23" x2="34" y2="23"/>',
    '<path d="M0 1 L5 9.5 L0 18 L-5 9.5 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbColumn(extra) {
  const parts = [
    '<rect x="-15" y="-34" width="30" height="67" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-34" rx="15" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="33" rx="15" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-15" y1="-34" x2="-15" y2="33"/>',
    '<line x1="15" y1="-34" x2="15" y2="33"/>',
    '<line x1="-15" y1="-34" x2="15" y2="-34" stroke-width="0.6"/>',
    '<line x1="-15" y1="33" x2="15" y2="33" stroke-width="0.6"/>',
    '<line x1="-15" y1="-20" x2="15" y2="-20" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-15" y1="-7" x2="15" y2="-7" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-15" y1="6" x2="15" y2="6" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-15" y1="19" x2="15" y2="19" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<path d="M-15 33 L-18 43 L-10 43 L-12 34" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M15 33 L18 43 L10 43 L12 34" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
  return extra ? parts.concat(extra) : parts;
}

function symbScrubber() {
  return [
    '<rect x="-13" y="-21" width="26" height="42" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-21" rx="13" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="21" rx="13" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-13" y1="-21" x2="-13" y2="21"/>',
    '<line x1="13" y1="-21" x2="13" y2="21"/>',
    '<line x1="-13" y1="-21" x2="13" y2="-21" stroke-width="0.6"/>',
    '<line x1="-13" y1="21" x2="13" y2="21" stroke-width="0.6"/>',
    '<rect x="-10" y="-12" width="20" height="4" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.6" stroke-dasharray="2 1.5"/>',
    '<path d="M-7 25 L-4 29.5 L-10 29.5 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M7 25 L10 29.5 L4 29.5 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbFilterSeparator() {
  return [
    '<rect x="-16" y="-17" width="32" height="34" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-17" rx="16" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="17" rx="16" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-16" y1="-17" x2="-16" y2="17"/>',
    '<line x1="16" y1="-17" x2="16" y2="17"/>',
    '<line x1="-16" y1="-17" x2="16" y2="-17" stroke-width="0.6"/>',
    '<line x1="-16" y1="17" x2="16" y2="17" stroke-width="0.6"/>',
    '<rect x="-9" y="-11" width="7" height="20" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="-9" y1="-11" x2="-2" y2="9" stroke-dasharray="2 1.5" stroke-width="0.6"/>',
    '<rect x="2" y="-11" width="7" height="20" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="2" y1="-11" x2="9" y2="9" stroke-dasharray="2 1.5" stroke-width="0.6"/>',
    '<path d="M-9 20.5 L-6 25.5 L-12 25.5 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M9 20.5 L12 25.5 L6 25.5 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbCompressor() {
  return [
    '<polygon points="-14,-8 6,-12 6,12 -14,8" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<line x1="-14" y1="0" x2="6" y2="0" stroke-dasharray="2 1.5" stroke-width="0.7"/>',
    '<line x1="-7" y1="-6" x2="-7" y2="6" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-1" y1="-8" x2="-1" y2="8" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<path d="M-11 7.5 L-13 14 L-7 14 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<path d="M3 11.5 L1 16 L7 16 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="6" y1="0" x2="9" y2="0" stroke="#1a1a1a" stroke-width="1.0"/>',
    '<rect x="9" y="-5.5" width="9" height="11" rx="0.8" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<text x="13.5" y="1.8" font-size="2.6" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">GT</text>'
  ];
}

function symbPump() {
  return [
    '<circle cx="-4" cy="-1" r="9" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<path d="M5 -1 L5 -12" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<path d="M3 -1 L-6.5 -5 L-6.5 3 Z" fill="#1a1a1a"/>',
    '<line x1="-13" y1="-1" x2="-4" y2="-1" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<path d="M-10 8 L-13 13.5 L5 13.5 L2 8" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="5" y1="-1" x2="7" y2="-1" stroke="#1a1a1a" stroke-width="1.0"/>',
    '<rect x="7" y="-5.5" width="7" height="9" rx="0.8" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<text x="10.5" y="0.8" font-size="2.6" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">M</text>'
  ];
}

function symbHeatExchanger() {
  return [
    '<circle cx="0.01" cy="0" r="12" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>',
    '<line x1="-8" y1="-7" x2="-8" y2="7" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="8" y1="-7" x2="8" y2="7" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<path d="M-12 0 L-6 0 L-6 -4.5 L-2 -4.5 L-2 0 L2 0 L2 4.5 L6 4.5 L6 0 L12 0" fill="none" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-16" y1="0" x2="-12" y2="0"/>',
    '<line x1="12" y1="0" x2="16" y2="0"/>'
  ];
}

function symbAirCooler() {
  return [
    '<rect x="-22" y="-5" width="44" height="17" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.0"/>',
    '<line x1="-22" y1="-1" x2="22" y2="-1" stroke-dasharray="3 2" stroke-width="0.7"/>',
    '<line x1="-22" y1="3.5" x2="22" y2="3.5" stroke-dasharray="3 2" stroke-width="0.7"/>',
    '<line x1="-22" y1="8" x2="22" y2="8" stroke-dasharray="3 2" stroke-width="0.7"/>',
    '<circle cx="-11" cy="-14" r="5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<circle cx="11" cy="-14" r="5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-11" y1="-19" x2="-11" y2="-9" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="-15" y1="-14" x2="-7" y2="-14" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="11" y1="-19" x2="11" y2="-9" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<line x1="7" y1="-14" x2="15" y2="-14" stroke="#1a1a1a" stroke-width="0.7"/>',
    '<rect x="-3" y="-16.5" width="6" height="5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<text x="0" y="-12.8" font-size="2.4" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">M</text>'
  ];
}

function symbStorageTank() {
  return [
    '<rect x="-24" y="-11" width="48" height="31" rx="1.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-21" y1="-11" x2="-21" y2="20" stroke-dasharray="2.5 1.5" stroke-width="0.6"/>',
    '<line x1="21" y1="-11" x2="21" y2="20" stroke-dasharray="2.5 1.5" stroke-width="0.6"/>',
    '<path d="M-24 -11 Q0 -23 24 -11 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="0" y1="-17" x2="0" y2="-23.5"/>',
    '<circle cx="0.01" cy="-24" r="1.2" fill="#1a1a1a"/>',
    '<rect x="-26" y="20" width="52" height="4" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbWaterTank() {
  return [
    '<rect x="-21" y="-9" width="42" height="26" rx="1.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M-21 -9 L-13 -18 L13 -18 L21 -9 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="0" y1="-18" x2="0" y2="-21.5"/>',
    '<circle cx="0.01" cy="-21.8" r="1.1" fill="#1a1a1a"/>',
    '<rect x="-23" y="17" width="46" height="4" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbFlare() {
  return [
    '<rect x="-4" y="-24" width="8" height="52" fill="#ffffff" stroke="none"/>',
    '<line x1="0" y1="-24" x2="0" y2="28"/>',
    '<line x1="-11" y1="28" x2="11" y2="28"/>',
    '<line x1="0" y1="28" x2="0" y2="33"/>',
    '<line x1="-3.5" y1="-24" x2="-3.5" y2="28"/>',
    '<line x1="3.5" y1="-24" x2="3.5" y2="28"/>',
    '<line x1="-5" y1="-24" x2="5" y2="-24"/>',
    '<path d="M0 -37 L5.5 -28 L0 -20 L-5.5 -28 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M0 -32.5 L2.5 -27.5 L0 -23.5 L-2.5 -27.5 Z" fill="#1a1a1a"/>'
  ];
}

function symbPigLauncher() {
  return [
    '<rect x="-22" y="-9" width="46" height="18" rx="3" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M-22 -9 L-33 0 L-22 9 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="18" y1="-9" x2="18" y2="9"/>',
    '<circle cx="18" cy="9" r="1.6" fill="#1a1a1a"/>',
    '<line x1="-37" y1="0" x2="-33" y2="0"/>'
  ];
}

function symbPigReceiver() {
  return [
    '<rect x="-24" y="-9" width="46" height="18" rx="3" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M22 -9 L33 0 L22 9 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-18" y1="-9" x2="-18" y2="9"/>',
    '<circle cx="-18" cy="9" r="1.6" fill="#1a1a1a"/>',
    '<line x1="33" y1="0" x2="37" y2="0"/>'
  ];
}

function symbMeterSkid() {
  return [
    '<rect x="-26" y="-15" width="52" height="30" rx="1.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-22" y1="-15" x2="-22" y2="15" stroke-width="0.6"/>',
    '<line x1="22" y1="-15" x2="22" y2="15" stroke-width="0.6"/>',
    '<line x1="-26" y1="0" x2="-7" y2="0" stroke-width="0.8"/>',
    '<line x1="7" y1="0" x2="26" y2="0" stroke-width="0.8"/>',
    '<path d="M0 -7 L7 0 L0 7 L-7 0 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-32" y1="0" x2="-26" y2="0"/>',
    '<line x1="26" y1="0" x2="32" y2="0"/>'
  ];
}

function symbKnockoutDrum() {
  return [
    '<rect x="-13" y="-18" width="26" height="36" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-18" rx="13" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="18" rx="13" ry="4.5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-13" y1="-18" x2="-13" y2="18"/>',
    '<line x1="13" y1="-18" x2="13" y2="18"/>',
    '<line x1="-13" y1="-18" x2="13" y2="-18" stroke-width="0.6"/>',
    '<line x1="-13" y1="18" x2="13" y2="18" stroke-width="0.6"/>',
    '<rect x="-10" y="-11" width="20" height="3.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.6" stroke-dasharray="2 1.5"/>',
    '<path d="M-13 -3 L-6 -3 L-6 3" fill="none" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-3" y1="16" x2="3" y2="16" stroke-width="0.8"/>',
    '<line x1="-11" y1="10" x2="11" y2="10" stroke-dasharray="3 2" stroke-width="0.6"/>',
    '<path d="M-7 22 L-4 27 L-10 27 Z" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M7 22 L10 27 L4 27 Z" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbStabilizer() {
  return [
    '<rect x="-14" y="-40" width="28" height="64" fill="#ffffff" stroke="none"/>',
    '<ellipse cx="0" cy="-40" rx="14" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<ellipse cx="0" cy="24" rx="14" ry="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-14" y1="-40" x2="-14" y2="24"/>',
    '<line x1="14" y1="-40" x2="14" y2="24"/>',
    '<line x1="-14" y1="-40" x2="14" y2="-40" stroke-width="0.6"/>',
    '<line x1="-14" y1="24" x2="14" y2="24" stroke-width="0.6"/>',
    '<line x1="-14" y1="-26" x2="14" y2="-26" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-14" y1="-13" x2="14" y2="-13" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-14" y1="0" x2="14" y2="0" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<line x1="-14" y1="12" x2="14" y2="12" stroke-dasharray="4 2.5" stroke-width="0.7"/>',
    '<circle cx="0.01" cy="38" r="5" fill="#ffffff" stroke="#1a1a1a"/>',
    '<line x1="-3" y1="28.5" x2="-3" y2="34" stroke-width="0.8"/>',
    '<line x1="3" y1="28.5" x2="3" y2="34" stroke-width="0.8"/>',
    '<path d="M-11 26 L-13 48.5 L-7 48.5 L-9 27" fill="#ffffff" stroke="#1a1a1a"/>',
    '<path d="M11 26 L13 48.5 L7 48.5 L9 27" fill="#ffffff" stroke="#1a1a1a"/>'
  ];
}

function symbBatteryLimit() {
  return [
    '<polygon points="-16,-7 6,-7 16,0 6,7 -16,7" fill="#f8fafc" stroke="#0f172a" stroke-width="1.5"/>',
    '<line x1="-16" y1="-7.5" x2="-16" y2="7.5" stroke="#0f172a" stroke-width="2.5"/>',
    '<path d="M 9,-3 L 13,0 L 9,3" fill="none" stroke="#0f172a" stroke-width="1.1"/>',
    '<line x1="6" y1="-7" x2="6" y2="7" stroke="#0f172a" stroke-width="0.8" stroke-dasharray="1 1.5"/>'
  ];
}

function symbClausFurnace(w, h) {
  return [
    '<rect x="-24" y="-14" width="48" height="28" rx="3" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<polygon points="-32,-8 -24,-12 -24,12 -32,8" fill="#f8fafc" stroke="#0f172a" stroke-width="1.1"/>',
    '<circle cx="-28" cy="0" r="1.8" fill="#0f172a"/>',
    '<rect x="-22" y="-12" width="44" height="24" rx="2" fill="none" stroke="#64748b" stroke-width="0.6" stroke-dasharray="2 1.5"/>',
    '<line x1="-2" y1="-12" x2="-2" y2="-4" stroke="#0f172a" stroke-width="1.6"/>',
    '<line x1="-2" y1="4" x2="-2" y2="12" stroke="#0f172a" stroke-width="1.6"/>',
    '<text x="-2" y="-1.5" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#64748b" stroke="none">CHOKE</text>',
    '<path d="M -16,-6 Q -12,0 -16,6 M -10,-8 Q -6,0 -10,8" fill="none" stroke="#dc2626" stroke-width="0.8"/>',
    '<text x="10" y="2" font-size="2.2" font-weight="bold" fill="#475569" stroke="none">RADIANT</text>'
  ];
}

function symbWasteHeatBoiler(w, h) {
  return [
    '<rect x="-22" y="-6" width="44" height="20" rx="2.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="-11" y1="-6" x2="-11" y2="8" stroke="#0f172a" stroke-width="1.0"/>',
    '<line x1="0" y1="-2" x2="0" y2="14" stroke="#0f172a" stroke-width="1.0"/>',
    '<line x1="11" y1="-6" x2="11" y2="8" stroke="#0f172a" stroke-width="1.0"/>',
    '<path d="M -20 -1 L 14 -1 A 3 3 0 0 1 14 5 L -20 5" fill="none" stroke="#475569" stroke-width="0.8"/>',
    '<path d="M -20 -4 L 17 -4 A 6 6 0 0 1 17 8 L -20 8" fill="none" stroke="#475569" stroke-width="0.8"/>',
    '<rect x="-14" y="-22" width="28" height="11" rx="4" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<text x="0" y="-15.5" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">STEAM DRUM</text>',
    '<line x1="-8" y1="-11" x2="-8" y2="-6" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="8" y1="-11" x2="8" y2="-6" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="-10" y1="-19" x2="10" y2="-19" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1 1"/>'
  ];
}

function symbIncinerator(w, h) {
  return [
    '<rect x="-16" y="-6" width="32" height="24" rx="2" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<rect x="-13.5" y="-3.5" width="27" height="19" fill="none" stroke="#64748b" stroke-width="0.6" stroke-dasharray="2 1.5"/>',
    '<polygon points="-24,6 -16,2 -16,10" fill="#f8fafc" stroke="#0f172a" stroke-width="1.1"/>',
    '<path d="M -12,4 Q -8,6 -12,8" fill="none" stroke="#dc2626" stroke-width="0.8"/>',
    '<line x1="2" y1="-3.5" x2="2" y2="6" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="8" y1="2" x2="8" y2="15.5" stroke="#0f172a" stroke-width="1.3"/>',
    '<text x="-2" y="14" font-size="2.0" font-weight="bold" fill="#64748b" stroke="none">CHECKERWORK</text>',
    '<path d="M -6,-6 L -4,-28 L 4,-28 L 6,-6 Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="-5" y1="-28" x2="5" y2="-28" stroke="#0f172a" stroke-width="1.5"/>'
  ];
}

function symbSulfurPit(w, h) {
  return [
    '<rect x="-24" y="-12" width="48" height="24" fill="#ffffff" stroke="#0f172a" stroke-width="1.8"/>',
    '<rect x="-26" y="-14" width="52" height="28" fill="none" stroke="#64748b" stroke-width="0.8" stroke-dasharray="3 2"/>',
    '<path d="M -20,7 Q -16,4 -12,7 T -4,7 T 4,7 T 12,7 T 20,7" fill="none" stroke="#dc2626" stroke-width="1.0"/>',
    '<text x="0" y="10.8" font-size="1.9" font-weight="bold" text-anchor="middle" fill="#dc2626" stroke="none">STEAM COIL</text>',
    '<line x1="4" y1="-6" x2="4" y2="6" stroke="#0f172a" stroke-width="1.4"/>',
    '<path d="M -22,-2 Q -15,-3.5 -8,-2 T 4,-2" fill="none" stroke="#ca8a04" stroke-width="0.9"/>',
    '<polygon points="-10,-2 -11.5,-4.5 -8.5,-4.5" fill="#ca8a04"/>',
    '<text x="-12" y="-5.2" font-size="2.0" font-weight="bold" fill="#ca8a04" stroke="none">SULFUR</text>',
    '<rect x="12" y="-18" width="6" height="6" fill="#ffffff" stroke="#0f172a" stroke-width="1.0"/>',
    '<line x1="15" y1="-12" x2="15" y2="5" stroke="#0f172a" stroke-width="1.4"/>',
    '<circle cx="15" cy="5" r="2.2" fill="#ffffff" stroke="#0f172a" stroke-width="0.9"/>'
  ];
}

function symbPigTrap(w, h) {
  return [
    '<rect x="-26" y="-6" width="20" height="12" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<polygon points="-6,-6 4,-10 4,10 -6,6" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<rect x="4" y="-10" width="24" height="20" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<path d="M 28,-11 A 3 11 0 0 1 28,11 Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.5"/>',
    '<line x1="28" y1="-12" x2="28" y2="12" stroke="#0f172a" stroke-width="2.0"/>',
    '<circle cx="28" cy="-12" r="1.3" fill="#0f172a"/>',
    '<line x1="6" y1="-6" x2="26" y2="-6" stroke="#64748b" stroke-width="0.8" stroke-dasharray="2 1.5"/>',
    '<line x1="6" y1="6" x2="26" y2="6" stroke="#64748b" stroke-width="0.8" stroke-dasharray="2 1.5"/>',
    '<text x="15" y="1" font-size="2.1" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">PIG TRAY</text>'
  ];
}

function symbMeterSkidDedicated(w, h) {
  return [
    '<rect x="-20" y="-10" width="40" height="20" rx="1.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="-20" y1="-13" x2="-20" y2="13" stroke="#0f172a" stroke-width="2.2"/>',
    '<line x1="20" y1="-13" x2="20" y2="13" stroke="#0f172a" stroke-width="2.2"/>',
    '<line x1="-12" y1="-10" x2="-12" y2="10" stroke="#0f172a" stroke-width="1.2" stroke-dasharray="1.5 1"/>',
    '<line x1="-6" y1="-8" x2="10" y2="8" stroke="#0284c7" stroke-width="0.8" stroke-dasharray="2 1"/>',
    '<line x1="-6" y1="8" x2="10" y2="-8" stroke="#0284c7" stroke-width="0.8" stroke-dasharray="2 1"/>',
    '<circle cx="-6" cy="-8" r="1.2" fill="#0284c7"/>',
    '<circle cx="10" cy="8" r="1.2" fill="#0284c7"/>',
    '<circle cx="-6" cy="8" r="1.2" fill="#0284c7"/>',
    '<circle cx="10" cy="-8" r="1.2" fill="#0284c7"/>',
    '<text x="2" y="-1.5" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#0369a1" stroke="none">ULTRASONIC</text>'
  ];
}

function symbColdBoxMche(w, h) {
  return [
    '<rect x="-18" y="-36" width="36" height="72" rx="3" fill="#ffffff" stroke="#0f172a" stroke-width="1.4"/>',
    '<rect x="-20" y="-38" width="40" height="76" rx="4" fill="none" stroke="#3b82f6" stroke-width="0.6" stroke-dasharray="3 2"/>',
    '<rect x="-14" y="-32" width="28" height="4.5" fill="#f1f5f9" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1 1"/>',
    '<text x="0" y="-29" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">MESH</text>',
    '<path d="M -14 -20 Q 0 -24 14 -20 Q 0 -16 -14 -20" fill="none" stroke="#0f172a" stroke-width="0.9"/>',
    '<path d="M -14 -12 Q 0 -16 14 -12 Q 0 -8 -14 -12" fill="none" stroke="#0f172a" stroke-width="0.9"/>',
    '<text x="0" y="-15" font-size="2.1" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">WARM BUNDLE</text>',
    '<line x1="-15" y1="-4" x2="15" y2="-4" stroke="#64748b" stroke-width="0.9" stroke-dasharray="2 1"/>',
    '<path d="M -14 8 Q 0 4 14 8 Q 0 12 -14 8" fill="none" stroke="#0f172a" stroke-width="0.9"/>',
    '<path d="M -14 16 Q 0 12 14 16 Q 0 20 -14 16" fill="none" stroke="#0f172a" stroke-width="0.9"/>',
    '<text x="0" y="13" font-size="2.1" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">COLD BUNDLE</text>',
    '<line x1="-12" y1="-24" x2="12" y2="-24" stroke="#0284c7" stroke-width="1.1"/>',
    '<path d="M -8 -24 L -10 -21 M 0 -24 L 0 -21 M 8 -24 L 10 -21" stroke="#0284c7" stroke-width="0.8"/>'
  ];
}

function symbBlower(w, h) {
  return [
    '<circle cx="-2" cy="0" r="14" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<path d="M 5,9 L 18,18 L 18,8 L 11,2" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<circle cx="-2" cy="0" r="4" fill="#f8fafc" stroke="#0f172a" stroke-width="0.8"/>',
    '<line x1="-2" y1="-12" x2="-2" y2="12" stroke="#0f172a" stroke-width="0.9"/>',
    '<line x1="-14" y1="0" x2="10" y2="0" stroke="#0f172a" stroke-width="0.9"/>',
    '<rect x="-18" y="-7" width="4" height="14" fill="#f1f5f9" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1 1"/>',
    '<line x1="-22" y1="0" x2="-18" y2="0" stroke="#0f172a" stroke-width="1.2"/>',
    '<circle cx="-2" cy="-22" r="5.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.1"/>',
    '<text x="-2" y="-19.8" font-size="3.2" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">M</text>',
    '<line x1="-2" y1="-16.5" x2="-2" y2="-14" stroke="#0f172a" stroke-width="1.4"/>'
  ];
}

function symbGasTurbineGenerator(w, h) {
  return [
    '<polygon points="-21,-10 -11,-6 -11,6 -21,10" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<rect x="-11" y="-11" width="6" height="22" fill="#f8fafc" stroke="#0f172a" stroke-width="1.1"/>',
    '<text x="-8" y="1" font-size="1.9" font-weight="bold" text-anchor="middle" fill="#dc2626" stroke="none">CC</text>',
    '<polygon points="-5,-6 5,-10 5,10 -5,6" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="-21" y1="0" x2="8.5" y2="0" stroke="#0f172a" stroke-width="1.5"/>',
    '<circle cx="14.5" cy="0" r="6.0" fill="#ffffff" stroke="#0f172a" stroke-width="1.25"/>',
    '<text x="14.5" y="1.8" font-size="3.4" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">G</text>',
    '<path d="M 12.2,-2.3 Q 14.5,-3.9 14.5,-2.3 Q 14.5,-0.7 16.8,-2.3" fill="none" stroke="#0f172a" stroke-width="0.65"/>'
  ];
}

function symbBoilerHrsg(w, h) {
  return [
    '<rect x="-24" y="-12" width="36" height="34" rx="2" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<path d="M -18,16 L -18,-4 L -14,-4 L -14,16 L -10,16 L -10,-4 L -6,-4 L -6,16" fill="none" stroke="#475569" stroke-width="0.9"/>',
    '<ellipse cx="-6" cy="-20" rx="10" ry="4.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<text x="-6" y="-19" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">STEAM</text>',
    '<ellipse cx="-6" cy="26" rx="8" ry="3.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<text x="-6" y="27" font-size="1.8" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">MUD</text>',
    '<line x1="-12" y1="-16" x2="-12" y2="23" stroke="#0f172a" stroke-width="1.1"/>',
    '<line x1="0" y1="-16" x2="0" y2="23" stroke="#0f172a" stroke-width="1.1"/>',
    '<path d="M 12,-12 L 14,-32 L 20,-32 L 22,-12 Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>'
  ];
}

function symbCoolingTowerDedicated(w, h) {
  return [
    '<path d="M -22,22 Q -12,0 -16,-16 L 16,-16 Q 12,0 22,22 Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<rect x="-14" y="-22" width="28" height="6" fill="#f8fafc" stroke="#0f172a" stroke-width="1.1"/>',
    '<ellipse cx="0" cy="-19" rx="11" ry="2" fill="none" stroke="#0f172a" stroke-width="0.8"/>',
    '<line x1="-9" y1="-19" x2="9" y2="-19" stroke="#0f172a" stroke-width="1.2"/>',
    '<circle cx="0" cy="-19" r="2.2" fill="#0f172a"/>',
    '<rect x="-14" y="-4" width="28" height="12" fill="#f1f5f9" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1.5 1"/>',
    '<line x1="-14" y1="-4" x2="14" y2="8" stroke="#64748b" stroke-width="0.5"/>',
    '<line x1="-14" y1="8" x2="14" y2="-4" stroke="#64748b" stroke-width="0.5"/>',
    '<text x="0" y="3" font-size="2.1" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">FILL</text>',
    '<rect x="-24" y="22" width="48" height="6" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2"/>',
    '<path d="M -22,25 Q -11,23.5 0,25 T 22,25" fill="none" stroke="#0284c7" stroke-width="0.8"/>'
  ];
}

function symbFlareStackDedicated(w, h) {
  return [
    '<ellipse cx="0" cy="24" rx="11" ry="4.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<rect x="-11" y="24" width="22" height="10" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="-11" y1="24" x2="11" y2="24" stroke="#0f172a" stroke-width="0.6"/>',
    '<text x="0" y="30.5" font-size="1.9" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">KO DRUM</text>',
    '<line x1="-2.5" y1="20" x2="-2.0" y2="-28" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="2.5" y1="20" x2="2.0" y2="-28" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="-14" y1="24" x2="0" y2="-10" stroke="#64748b" stroke-width="0.7"/>',
    '<line x1="14" y1="24" x2="0" y2="-10" stroke="#64748b" stroke-width="0.7"/>',
    '<line x1="-10" y1="6" x2="10" y2="6" stroke="#64748b" stroke-width="0.7"/>',
    '<rect x="-5" y="-24" width="10" height="4" fill="#ffffff" stroke="#0f172a" stroke-width="0.9"/>',
    '<text x="0" y="-21.2" font-size="1.8" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">SEAL</text>',
    '<polygon points="-4,-28 4,-28 5,-33 -5,-33" fill="#ffffff" stroke="#0f172a" stroke-width="1.1"/>',
    '<path d="M 0,-33 Q -3,-38 0,-43 Q 3,-38 0,-33 Z" fill="#ef4444" stroke="#dc2626" stroke-width="0.8"/>',
    '<path d="M 0,-34 Q -1.5,-37 0,-40 Q 1.5,-37 0,-34 Z" fill="#fbbf24" stroke="#f59e0b" stroke-width="0.5"/>'
  ];
}

function symbLoadingArmDedicated(w, h) {
  return [
    '<rect x="-16" y="8" width="8" height="18" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>',
    '<line x1="-19" y1="26" x2="-5" y2="26" stroke="#0f172a" stroke-width="2.2"/>',
    '<circle cx="-12" cy="8" r="3.2" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<rect x="-22" y="5" width="7" height="6" rx="1" fill="#475569" stroke="#0f172a" stroke-width="0.9"/>',
    '<line x1="-12" y1="8" x2="2" y2="-14" stroke="#0f172a" stroke-width="1.8"/>',
    '<circle cx="2" cy="-14" r="3.2" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="2" y1="-14" x2="16" y2="10" stroke="#0f172a" stroke-width="1.8"/>',
    '<circle cx="16" cy="10" r="2.8" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>',
    '<line x1="16" y1="10" x2="16" y2="18" stroke="#0f172a" stroke-width="1.5"/>',
    '<line x1="12" y1="18" x2="20" y2="18" stroke="#0f172a" stroke-width="2.2"/>',
    '<text x="4" y="23.5" font-size="1.9" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">CRYO ARM</text>'
  ];
}

function symbFiredHeater() {
  return [
    '<rect x="-15" y="-10" width="30" height="24" rx="1" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<rect x="-12.5" y="-7.5" width="25" height="19" fill="none" stroke="#1a1a1a" stroke-width="0.5" stroke-dasharray="2 1.5"/>',
    '<path d="M-5 -10 L-3 -19 L3 -19 L5 -10 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<line x1="-4" y1="-19" x2="4" y2="-19" stroke="#1a1a1a" stroke-width="1.0"/>',
    '<path d="M-15 -2 L9 -2 L9 2 L-9 2 L-9 6 L15 6" fill="none" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<path d="M-4 14 L0 8 L4 14 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-18" y1="14" x2="18" y2="14" stroke="#1a1a1a" stroke-width="0.9"/>'
  ];
}

function symbExpander() {
  return [
    '<polygon points="-14,-5 6,-12 6,12 -14,5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.9"/>',
    '<line x1="-14" y1="0" x2="6" y2="0" stroke-dasharray="2 1.5" stroke-width="0.7"/>',
    '<line x1="-7" y1="-7.5" x2="-7" y2="7.5" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="-1" y1="-9.5" x2="-1" y2="9.5" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<path d="M-11 6.5 L-13 13 L-7 13 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<path d="M3 11.5 L1 16 L7 16 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<line x1="6" y1="0" x2="9" y2="0" stroke="#1a1a1a" stroke-width="1.0"/>',
    '<rect x="9" y="-5.5" width="9" height="11" rx="0.8" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
    '<text x="13.5" y="1.8" font-size="2.6" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">C</text>'
  ];
}

function equipmentSymbolParts(type) {
  const t = String(type || '').toLowerCase();
  const isa = require('./isa51_symbols.js');
  if (isa.Equipment[type]) return isa.Equipment[type]();
  if (isa.ActuatorGlyphs[type]) return isa.ActuatorGlyphs[type]();

  if (t === 'wellhead') return symbWellhead();
  if (t === 'manifold') return symbManifold();
  if (t === 'slug_catcher') return symbSlugCatcher();
  if (t === 'horizontal_vessel') return symbHorizontalVessel();
  if (t === 'vertical_separator' || t === 'flash_drum') return symbVerticalSeparator();
  if (t === 'heater_treater') return symbHeaterTreater();
  if (t === 'fired_heater') return symbFiredHeater();
  if (t === 'absorption_column' || t === 'column' || t === 'absorber' || t === 'stripper' || t === 'fractionator') return symbColumn();
  if (t === 'scrubber') return symbScrubber();
  if (t === 'filter_separator' || t === 'molecular_sieve_dryer' || t === 'desiccant_dryer') return symbFilterSeparator();
  if (t === 'compressor' || t === 'centrifugal_compressor' || t === 'axial_compressor' || t === 'reciprocating_compressor') return symbCompressor();
  if (t === 'pump' || t === 'centrifugal_pump' || t === 'cryogenic_pump' || t === 'reciprocating_pump') return symbPump();
  if (t === 'expander' || t === 'turboexpander') return symbExpander();
  if (t === 'heat_exchanger' || t === 'kettle_reboiler' || t === 'mche' || t === 'reboiler') return symbHeatExchanger();
  if (t === 'air_cooler') return symbAirCooler();
  if (t === 'storage_tank') return symbStorageTank();
  if (t === 'produced_water_tank') return symbWaterTank();
  if (t === 'flare') return symbFlare();
  if (t === 'pig_launcher') return symbPigLauncher();
  if (t === 'pig_receiver') return symbPigReceiver();
  if (t === 'meter_skid') return symbMeterSkid();
  if (t === 'knockout_drum') return symbKnockoutDrum();
  if (t === 'stabilizer_column') return symbStabilizer();
  if (t === 'battery_limit') return symbBatteryLimit();

  // 13 dedicated specialized types
  if (t === 'claus_furnace') return symbClausFurnace(48, 28);
  if (t === 'heat_recovery' || t === 'whb') return symbWasteHeatBoiler(44, 40);
  if (t === 'incinerator') return symbIncinerator(32, 52);
  if (t === 'sulfur_pit') return symbSulfurPit(48, 28);
  if (t === 'pig_trap') return symbPigTrap(54, 24);
  if (t === 'cold_box') return symbColdBoxMche(36, 72);
  if (t === 'blower') return symbBlower(36, 44);
  if (t === 'gtg' || t === 'stg') return symbGasTurbineGenerator(52, 28);
  if (t === 'boiler' || t === 'hrsg') return symbBoilerHrsg(48, 56);
  if (t === 'cooling_tower') return symbCoolingTowerDedicated(44, 48);
  if (t === 'flare_stack') return symbFlareStackDedicated(24, 76);
  if (t === 'loading_arm') return symbLoadingArmDedicated(36, 44);

  return [];
}

function equipmentInternalsSvg(eq, w, h) {
  const t = String((eq && eq.type) || '').toLowerCase();
  const tag = String((eq && eq.tag) || '').toUpperCase();
  const desc = String((eq && eq.description) || '');
  const metaText = `${tag} ${desc}`;
  const el = [];

  // 1. Wire-mesh demister mist extractor pad (MESH)
  const needsMesh =
    (/knockout|drum|separator|scrubber|absorb|column|stripper|cold_box|mche|dehydrator/i.test(t) ||
      /demister|mesh|scrubber|absorber|contactor|\bseparator\b|\bdrum\b/i.test(desc) ||
      /^V-|^C-|^E-[56]01\b|^F-1001\b/i.test(tag)) &&
    !/filter_separator|heat_exchanger/i.test(t) &&
    !/catalyst|\bSCR\b|denox|swro|demin|deaerator|coalesc|^SCR-|^DA-|^PKG-|^E-/i.test(metaText);
  if (needsMesh) {
    const mw = Math.max(10, w - 8);
    const my = -h / 2 + 7;
    el.push(
      `    <g class="demister-pad" data-label="Wire-Mesh Demister Pad">`,
      `      <rect x="${r(-mw / 2)}" y="${r(my)}" width="${r(mw)}" height="4.5" fill="#f1f5f9" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1.5 1"/>`,
      `      <line x1="${r(-mw / 2 + 2)}" y1="${r(my + 4.5)}" x2="${r(mw / 2 - 2)}" y2="${r(my)}" stroke="#475569" stroke-width="0.4"/>`,
      `      <line x1="${r(-mw / 2 + 2)}" y1="${r(my)}" x2="${r(mw / 2 - 2)}" y2="${r(my + 4.5)}" stroke="#475569" stroke-width="0.4"/>`,
      `      <text x="0" y="${r(my + 3.1)}" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#334155" stroke="none">MESH</text>`,
      `    </g>`
    );
  }

  // 2. Internal baffles, weir plates, vortex breaker (cross), liquid level wave with level triangle
  const isSeparatorLike =
    (/separator|horizontal_vessel|slug_catcher|knockout_drum|sulfur_pit/i.test(t) ||
      /\bseparator\b|\bdrum\b|flash|slug|\bpit\b/i.test(desc) ||
      /^V-|^SC-|^TK-3001/i.test(tag)) &&
    !/filter_separator/i.test(t) &&
    !/catalyst|\bSCR\b|denox|swro|demin|coalesc|^SCR-|^F-|^PKG-/i.test(metaText);
  if (isSeparatorLike) {
    const waveY = h * 0.12;
    el.push(
      `    <g class="vessel-baffles-weir" data-label="Internal Baffles and Weir Plates">`,
      `      <!-- inlet deflector baffle -->`,
      `      <line x1="${r(-w / 2 + 5)}" y1="${r(-5)}" x2="${r(-w / 2 + 5)}" y2="${r(5)}" stroke="#0f172a" stroke-width="1.2"/>`,
      `      <!-- overflow weir plate -->`,
      `      <line x1="${r(w * 0.12)}" y1="${r(h * 0.05)}" x2="${r(w * 0.12)}" y2="${r(h * 0.42)}" stroke="#0f172a" stroke-width="1.2"/>`,
      `      <!-- underflow baffle plate -->`,
      `      <line x1="${r(w * 0.22)}" y1="${r(h * 0.15)}" x2="${r(w * 0.22)}" y2="${r(h * 0.46)}" stroke="#0f172a" stroke-width="1.2"/>`,
      `      <!-- bottom vortex breaker cross -->`,
      `      <path d="M -3.5 ${r(h / 2 - 3)} L 3.5 ${r(h / 2 - 3)} M 0 ${r(h / 2 - 6.5)} L 0 ${r(h / 2)}" stroke="#0f172a" stroke-width="1.1"/>`,
      `      <!-- liquid level wave and level triangle -->`,
      `      <path d="M ${r(-w / 2 + 4)} ${r(waveY)} Q ${r(-w / 4)} ${r(waveY - 1.5)} 0 ${r(waveY)} T ${r(w / 2 - 4)} ${r(waveY)}" fill="none" stroke="#0284c7" stroke-width="0.8" stroke-dasharray="2 1.5"/>`,
      `      <polygon points="0,${r(waveY)} -2.2,${r(waveY - 3.5)} 2.2,${r(waveY - 3.5)}" fill="#0284c7" stroke="#0284c7" stroke-width="0.4"/>`,
      `    </g>`
    );
  }

  // 3. Sieve trays with downcomer baffles & structured packing mesh
  const isColumnLike =
    (/column|absorb|stripper|fractionator|stabilizer/i.test(t) ||
      /column|absorber|stripper|contactor|\btray\b/i.test(desc) ||
      /^C-/i.test(tag)) &&
    t !== 'horizontal_vessel' &&
    !/deaerator|^DA-/i.test(metaText);
  if (isColumnLike) {
    el.push(
      `    <g class="column-trays-packing" data-label="Trays and Structured Packing">`,
      `      <!-- top spray distributor header -->`,
      `      <line x1="${r(-w / 2 + 4)}" y1="${r(-h / 2 + 15)}" x2="${r(w / 2 - 4)}" y2="${r(-h / 2 + 15)}" stroke="#0f172a" stroke-width="1.0"/>`,
      `      <path d="M -4 ${r(-h / 2 + 15)} L -6 ${r(-h / 2 + 18)} M 0 ${r(-h / 2 + 15)} L 0 ${r(-h / 2 + 18)} M 4 ${r(-h / 2 + 15)} L 6 ${r(-h / 2 + 18)}" stroke="#0f172a" stroke-width="0.8"/>`,
      `      <!-- structured packing zone -->`,
      `      <rect x="${r(-w / 2 + 3)}" y="${r(-h * 0.16)}" width="${r(w - 6)}" height="${r(h * 0.15)}" fill="#f8fafc" stroke="#64748b" stroke-width="0.6" stroke-dasharray="1.5 1"/>`,
      `      <line x1="${r(-w / 2 + 4)}" y1="${r(-0.01)}" x2="${r(w / 2 - 4)}" y2="${r(-h * 0.16)}" stroke="#64748b" stroke-width="0.4"/>`,
      `      <line x1="${r(-w / 2 + 4)}" y1="${r(-h * 0.16)}" x2="${r(w / 2 - 4)}" y2="${r(-0.01)}" stroke="#64748b" stroke-width="0.4"/>`,
      `      <text x="0" y="${r(-h * 0.07)}" font-size="2.0" font-weight="bold" text-anchor="middle" fill="#475569" stroke="none">PACKING</text>`,
      `      <!-- sieve trays with alternating downcomers -->`,
      `      <line x1="${r(-w / 2 + 3)}" y1="${r(h * 0.1)}" x2="${r(w / 2 - 7)}" y2="${r(h * 0.1)}" stroke="#0f172a" stroke-width="0.8" stroke-dasharray="1.2 1"/>`,
      `      <line x1="${r(w / 2 - 7)}" y1="${r(h * 0.1)}" x2="${r(w / 2 - 7)}" y2="${r(h * 0.18)}" stroke="#0f172a" stroke-width="0.9"/>`,
      `      <line x1="${r(-w / 2 + 7)}" y1="${r(h * 0.22)}" x2="${r(w / 2 - 3)}" y2="${r(h * 0.22)}" stroke="#0f172a" stroke-width="0.8" stroke-dasharray="1.2 1"/>`,
      `      <line x1="${r(-w / 2 + 7)}" y1="${r(h * 0.22)}" x2="${r(-w / 2 + 7)}" y2="${r(h * 0.3)}" stroke="#0f172a" stroke-width="0.9"/>`,
      `      <line x1="${r(-w / 2 + 3)}" y1="${r(h * 0.34)}" x2="${r(w / 2 - 7)}" y2="${r(h * 0.34)}" stroke="#0f172a" stroke-width="0.8" stroke-dasharray="1.2 1"/>`,
      `      <line x1="${r(w / 2 - 7)}" y1="${r(h * 0.34)}" x2="${r(w / 2 - 7)}" y2="${r(h * 0.42)}" stroke="#0f172a" stroke-width="0.9"/>`,
      `    </g>`
    );
  }

  // 4. Multi-Bed Catalyst / Sieve Mesh Beds (BED 1, BED 2) with quench distributor baffle
  const isReactorLike =
    /reactor|dehydrator/i.test(t) ||
    /catalyst|reactor|sieve bed|hydrogenation|guard bed/i.test(desc) ||
    /^R-|^V-400[12]/i.test(tag);
  if (isReactorLike) {
    el.push(
      `    <g class="catalyst-beds" data-label="Multi-Bed Catalyst and Quench Baffle">`,
      `      <!-- bed 1 -->`,
      `      <rect x="${r(-w / 2 + 3)}" y="${r(-h * 0.34)}" width="${r(w - 6)}" height="${r(h * 0.18)}" fill="#f1f5f9" stroke="#64748b" stroke-width="0.7"/>`,
      `      <line x1="${r(-w / 2 + 3)}" y1="${r(-h * 0.16)}" x2="${r(w / 2 - 3)}" y2="${r(-h * 0.16)}" stroke="#0f172a" stroke-width="1.2" stroke-dasharray="1 1"/>`,
      `      <text x="0" y="${r(-h * 0.23)}" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#334155" stroke="none">BED 1</text>`,
      `      <!-- quench distributor baffle -->`,
      `      <path d="M ${r(-w / 2 + 5)} ${r(-h * 0.07)} L 0 ${r(-h * 0.04)} L ${r(w / 2 - 5)} ${r(-h * 0.07)}" fill="none" stroke="#0f172a" stroke-width="1.0"/>`,
      `      <line x1="-3" y1="${r(-h * 0.04)}" x2="3" y2="${r(-h * 0.04)}" stroke="#0f172a" stroke-width="1.4"/>`,
      `      <!-- bed 2 -->`,
      `      <rect x="${r(-w / 2 + 3)}" y="${r(h * 0.03)}" width="${r(w - 6)}" height="${r(h * 0.18)}" fill="#f1f5f9" stroke="#64748b" stroke-width="0.7"/>`,
      `      <line x1="${r(-w / 2 + 3)}" y1="${r(h * 0.21)}" x2="${r(w / 2 - 3)}" y2="${r(h * 0.21)}" stroke="#0f172a" stroke-width="1.2" stroke-dasharray="1 1"/>`,
      `      <text x="0" y="${r(h * 0.14)}" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#334155" stroke="none">BED 2</text>`,
      `    </g>`
    );
  }

  // 5. Segmental shell baffles & U-tube bundles (scaled cleanly inside r=12 circle when t === 'heat_exchanger')
  const isExchangerLike =
    (/heat_exchanger|exchanger|reboiler|kettle|condenser|heat_recovery|whb/i.test(t) ||
      /exchanger|reboiler|\bcondenser\b|boiler|cooler|bundle/i.test(desc) ||
      /^E-/i.test(tag)) &&
    !/vertical_separator|knockout|scrubber/i.test(t) &&
    !/recondenser/i.test(metaText);
  if (isExchangerLike) {
    if (t === 'heat_exchanger') {
      el.push(
        `    <g class="exchanger-bundle-baffles" data-label="Segmental Baffles and Tube Bundle">`,
        `      <line x1="-4" y1="-8" x2="-4" y2="3" stroke="#0f172a" stroke-width="0.8"/>`,
        `      <line x1="0" y1="-4" x2="0" y2="8" stroke="#0f172a" stroke-width="0.8"/>`,
        `      <line x1="4" y1="-8" x2="4" y2="3" stroke="#0f172a" stroke-width="0.8"/>`,
        `      <path d="M -9.5 -2.2 L 4.5 -2.2 A 2.2 2.2 0 0 1 4.5 2.2 L -9.5 2.2" fill="none" stroke="#475569" stroke-width="0.7"/>`,
        `      <path d="M -8.5 -4.4 L 5.5 -4.4 A 4.4 4.4 0 0 1 5.5 4.4 L -8.5 4.4" fill="none" stroke="#475569" stroke-width="0.7"/>`,
        `    </g>`
      );
    } else {
      el.push(
        `    <g class="exchanger-bundle-baffles" data-label="Segmental Baffles and Tube Bundle">`,
        `      <!-- segmental baffles -->`,
        `      <line x1="${r(-w * 0.25)}" y1="${r(-h / 2 + 2)}" x2="${r(-w * 0.25)}" y2="${r(h / 2 - 5)}" stroke="#0f172a" stroke-width="1.0"/>`,
        `      <line x1="0" y1="${r(-h / 2 + 5)}" x2="0" y2="${r(h / 2 - 2)}" stroke="#0f172a" stroke-width="1.0"/>`,
        `      <line x1="${r(w * 0.25)}" y1="${r(-h / 2 + 2)}" x2="${r(w * 0.25)}" y2="${r(h / 2 - 5)}" stroke="#0f172a" stroke-width="1.0"/>`,
        `      <!-- tube bundle -->`,
        `      <path d="M ${r(-w / 2 + 3)} -3 L ${r(w * 0.25)} -3 A 3 3 0 0 1 ${r(w * 0.25)} 3 L ${r(-w / 2 + 3)} 3" fill="none" stroke="#475569" stroke-width="0.8"/>`,
        `      <path d="M ${r(-w / 2 + 3)} -6 L ${r(w * 0.3)} -6 A 6 6 0 0 1 ${r(w * 0.3)} 6 L ${r(-w / 2 + 3)} 6" fill="none" stroke="#475569" stroke-width="0.8"/>`,
        `    </g>`
      );
    }
  }

  if (el.length === 0) return '';
  return `<g class="pid-equip-internals">\n${el.join('\n')}\n    </g>`;
}

const TRIM_ELIGIBLE_TYPES = new Set([
  'storage_tank',
  'produced_water_tank',
  'vertical_separator',
  'horizontal_vessel',
  'slug_catcher',
  'absorption_column',
  'scrubber',
  'knockout_drum',
  'stabilizer_column',
  'flash_drum',
  'column',
  'absorber',
  'stripper',
  'fractionator',
  'boiler',
  'hrsg',
  'cold_box',
  'mche',
  'heat_recovery',
  'whb'
]);

function normalizeEquipmentNozzleList(eq) {
  const out = [];
  if (!eq || !eq.nozzles) return out;
  if (Array.isArray(eq.nozzles)) {
    for (const nz of eq.nozzles) {
      if (nz && nz.side) out.push({ id: nz.id, side: nz.side, offset: Number(nz.offset) || 0 });
    }
  } else if (typeof eq.nozzles === 'object') {
    for (const [id, nz] of Object.entries(eq.nozzles)) {
      if (nz && nz.side) out.push({ id, side: nz.side, offset: Number(nz.offset) || 0 });
    }
  }
  return out;
}

function getEquipmentTrimPlacement(eq, w, h) {
  const t = String((eq && eq.type) || '').toLowerCase();
  const tag = String((eq && eq.tag) || '').toUpperCase();
  if (!eq || t === 'battery_limit' || /^BL-/i.test(tag)) return null;
  if (!TRIM_ELIGIBLE_TYPES.has(t)) return null;

  const nzList = normalizeEquipmentNozzleList(eq);
  const hasNozzleNear = (side, offLo, offHi) =>
    nzList.some((nz) => nz.side === side && nz.offset >= offLo && nz.offset <= offHi);

  // 1. Bridle side & vertical band: avoid any nozzle stub on the bridle side.
  const rightMidBusy = hasNozzleNear('right', -0.32, 0.35);
  const leftMidBusy = hasNozzleNear('left', -0.32, 0.35);
  let bridleSide = 'right';
  let topY = r(-h * 0.18);
  let botY = r(h * 0.32);
  let lgY = r(h * 0.04);
  let ltY = r(-h * 0.05);
  let leadDir = -1; // -1 = lead goes up

  if (!rightMidBusy) {
    bridleSide = 'right';
  } else if (!leftMidBusy) {
    bridleSide = 'left';
  } else {
    // Both left & right have center nozzles (e.g., TK-1001A, E-2001A): place bridle in upper-right quadrant strictly above y=-4mm.
    bridleSide = 'right';
    topY = r(-Math.max(12, h * 0.44));
    botY = -4.5;
    lgY = r(topY + 1.5);
    ltY = r(topY + 5.0);
    leadDir = -1;
  }

  const bx = bridleSide === 'right' ? r(w / 2 + 5) : r(-w / 2 - 5);
  const wallX = bridleSide === 'right' ? r(w / 2) : r(-w / 2);
  const outSign = bridleSide === 'right' ? 1 : -1;

  // 2. Top Pressure Transmitter (PT): shift away if a top nozzle exists near center.
  const topCenterBusy = hasNozzleNear('top', -0.25, 0.05);
  const ptx = topCenterBusy ? r(-w * 0.28) : r(-w * 0.14);
  const pty = r(-h / 2);

  // 3. Shell Temperature Transmitter (TT): place on opposite side of left nozzle if needed, or below centerline.
  const leftLowBusy = hasNozzleNear('left', 0.1, 0.45);
  const leftAnyCenter = hasNozzleNear('left', -0.2, 0.2);
  const ttSide = leftLowBusy && !hasNozzleNear('right', 0.1, 0.45) && bridleSide !== 'right' ? 'right' : 'left';
  const ttSign = ttSide === 'left' ? -1 : 1;
  const ttx = r(ttSign * (w / 2));
  const tty = leftAnyCenter ? r(Math.max(8, h * 0.3)) : r(h * 0.22);

  const localBoxes = [
    // Bridle + LG + LT + 4-20mA
    {
      x1: Math.min(wallX, bx + outSign * 16) - 1,
      y1: Math.min(topY - 3, ltY - 11) - 1,
      x2: Math.max(wallX, bx + outSign * 16) + (outSign > 0 ? 7 : 1),
      y2: Math.max(botY + 3, lgY + 9) + 1
    },
    // Top PT
    {
      x1: ptx - 5,
      y1: pty - 20,
      x2: ptx + 5,
      y2: pty - 1
    },
    // Shell TT + pneumatic tick
    {
      x1: Math.min(ttx, ttx + ttSign * 13) - 1,
      y1: tty - 4.5,
      x2: Math.max(ttx, ttx + ttSign * 13) + 1,
      y2: tty + 10.5
    }
  ];

  return {
    bridleSide,
    outSign,
    wallX,
    bx,
    topY,
    botY,
    lgY,
    ltY,
    leadDir,
    ptx,
    pty,
    ttSide,
    ttSign,
    ttx,
    tty,
    localBoxes
  };
}

function equipmentTrimSvg(eq, w, h) {
  const tr = getEquipmentTrimPlacement(eq, w, h);
  if (!tr) return '';

  const parts = [];
  const { wallX, bx, outSign, topY, botY, lgY, ltY, leadDir, ptx, pty, ttSign, ttx, tty } = tr;
  const ltCx = r(bx + outSign * 9.8);
  const ltArmX = r(bx + outSign * 6);
  const ltOuterX = r(bx + outSign * 13.6);
  const lgTxtX = outSign > 0 ? r(bx + 2.5) : r(bx - 6.5);
  const maTxtX = outSign > 0 ? r(ltCx + 1.4) : r(ltCx - 12.5);
  const ltLeadY2 = r(ltY + leadDir * 9.8);
  const ltLeadY1 = r(ltY + leadDir * 3.8);
  const maTxtY = r(ltY + leadDir * 5.5);

  parts.push(
    `    <!-- External Level Bridle Assembly -->`,
    `    <line x1="${wallX}" y1="${topY}" x2="${bx}" y2="${topY}" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <line x1="${wallX}" y1="${botY}" x2="${bx}" y2="${botY}" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <line x1="${bx}" y1="${r(topY - 2.5)}" x2="${bx}" y2="${r(botY + 2.5)}" stroke="#0f172a" stroke-width="1.0"/>`,
    `    <!-- Sight Glass Level Gauge (LG) -->`,
    `    <rect x="${r(bx - 1.2)}" y="${lgY}" width="2.4" height="6.8" fill="#ffffff" stroke="#0f172a" stroke-width="0.7"/>`,
    `    <line x1="${bx}" y1="${lgY}" x2="${bx}" y2="${r(lgY + 6.8)}" stroke="#0f172a" stroke-width="0.5" stroke-dasharray="1 1"/>`,
    `    <text x="${lgTxtX}" y="${r(lgY + 4.8)}" font-size="2.0" font-weight="bold" fill="#0f172a" stroke="none">LG</text>`,
    `    <!-- Attached Level Transmitter (LT) -->`,
    `    <line x1="${bx}" y1="${ltY}" x2="${ltArmX}" y2="${ltY}" stroke="#0f172a" stroke-width="0.7"/>`,
    `    <circle cx="${ltCx}" cy="${ltY}" r="3.6" fill="#ffffff" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <line x1="${r(ltCx - 3.6)}" y1="${ltY}" x2="${r(ltCx + 3.6)}" y2="${ltY}" stroke="#0f172a" stroke-width="0.5"/>`,
    `    <text x="${ltCx}" y="${r(ltY + 0.8)}" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">LT</text>`,
    `    <!-- Electrical signal lead (4-20mA) -->`,
    `    <line x1="${ltCx}" y1="${ltLeadY1}" x2="${ltCx}" y2="${ltLeadY2}" stroke="#0f172a" stroke-width="0.7" stroke-dasharray="3 2"/>`,
    `    <text x="${maTxtX}" y="${maTxtY}" font-size="1.85" fill="#2563eb" stroke="none">4-20mA</text>`
  );

  // 2. Top Pressure Transmitter (PT)
  parts.push(
    `    <!-- Top Pressure Transmitter (PT) -->`,
    `    <line x1="${ptx}" y1="${pty}" x2="${ptx}" y2="${r(pty - 7)}" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <polygon points="${r(ptx - 1.5)},${r(pty - 3.5)} ${r(ptx + 1.5)},${r(pty - 3.5)} ${ptx},${r(pty - 2.5)}" fill="#0f172a"/>`,
    `    <polygon points="${r(ptx - 1.5)},${r(pty - 1.5)} ${r(ptx + 1.5)},${r(pty - 1.5)} ${ptx},${r(pty - 2.5)}" fill="#0f172a"/>`,
    `    <circle cx="${ptx}" cy="${r(pty - 10.8)}" r="3.6" fill="#ffffff" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <line x1="${r(ptx - 3.6)}" y1="${r(pty - 10.8)}" x2="${r(ptx + 3.6)}" y2="${r(pty - 10.8)}" stroke="#0f172a" stroke-width="0.5"/>`,
    `    <text x="${ptx}" y="${r(pty - 11.4)}" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">PT</text>`,
    `    <line x1="${ptx}" y1="${r(pty - 14.4)}" x2="${ptx}" y2="${r(pty - 19.2)}" stroke="#0f172a" stroke-width="0.7" stroke-dasharray="3 2"/>`
  );

  // 3. Shell Temperature Transmitter (TT / TE)
  const ttCx = r(ttx + ttSign * 8.8);
  const ttStemX1 = r(ttx + ttSign * 5);
  const ttStemX2 = r(ttx - ttSign * 4);
  const ttTipX = r(ttx - ttSign * 6);
  parts.push(
    `    <!-- Shell Temperature Transmitter (TT) -->`,
    `    <line x1="${ttStemX1}" y1="${tty}" x2="${ttStemX2}" y2="${tty}" stroke="#0f172a" stroke-width="0.9"/>`,
    `    <polygon points="${ttStemX2},${r(tty - 1)} ${ttTipX},${tty} ${ttStemX2},${r(tty + 1)}" fill="#0f172a"/>`,
    `    <circle cx="${ttCx}" cy="${tty}" r="3.6" fill="#ffffff" stroke="#0f172a" stroke-width="0.8"/>`,
    `    <line x1="${r(ttCx - 3.6)}" y1="${tty}" x2="${r(ttCx + 3.6)}" y2="${tty}" stroke="#0f172a" stroke-width="0.5"/>`,
    `    <text x="${ttCx}" y="${r(tty - 0.6)}" font-size="2.2" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">TT</text>`,
    `    <g class="pid-pneumatic-tick">`,
    `      <line x1="${ttCx}" y1="${r(tty + 3.6)}" x2="${ttCx}" y2="${r(tty + 9.4)}" stroke="#0f172a" stroke-width="0.7"/>`,
    `      <line x1="${r(ttCx - 1.7)}" y1="${r(tty + 5.2)}" x2="${r(ttCx + 1.7)}" y2="${r(tty + 7.2)}" stroke="#0f172a" stroke-width="0.8"/>`,
    `      <line x1="${r(ttCx - 1.7)}" y1="${r(tty + 7.2)}" x2="${r(ttCx + 1.7)}" y2="${r(tty + 9.2)}" stroke="#0f172a" stroke-width="0.8"/>`,
    `    </g>`
  );

  return `<g class="pid-equip-trim">\n${parts.join('\n')}\n    </g>`;
}

function drawBatteryLimitSymbol(eq, opts) {
  const o = opts || {};
  const targetSheet = eq.targetSheetIndex ?? inferTargetSheetIndex(eq);
  const desc = eq.description || '';
  const toMatch = desc.match(/\bto\s+([^,()]+)/i);
  const fromMatch = desc.match(/\bfrom\s+([^,()]+)/i);
  const isFrom = Boolean(eq.fromUnit || fromMatch || (eq.nozzles && eq.nozzles.N1 && eq.nozzles.N1.side === 'right'));
  const targetUnit = eq.toUnit || (toMatch ? toMatch[1].trim() : eq.fromUnit || (fromMatch ? fromMatch[1].trim() : ''));
  const prefix = isFrom ? 'FROM' : 'TO';
  const dwgRef = eq.toDwg || eq.fromDwg || (eq.continuation && (eq.continuation.toDwg || eq.continuation.fromDwg)) || (targetSheet !== undefined ? `SH-${Number(targetSheet) + 1}` : (targetUnit ? `PID-${targetUnit.replace(/\s+/g, '-').slice(0, 8)}` : ''));
  const rawDest = `${prefix} ${targetUnit ? targetUnit.slice(0, 18).trim() : 'NEXT PG'}`;
  const destFs = rawDest.length > 14 ? 1.55 : 1.9;

  const pointRight = !isFrom;
  const pts = pointRight
    ? '-16,-7 6,-7 16,0 6,7 -16,7'
    : '16,-7 -6,-7 -16,0 -6,7 16,7';
  const neckX = pointRight ? -16 : 16;
  const chevD = pointRight ? 'M 9,-3 L 13,0 L 9,3' : 'M -9,-3 L -13,0 L -9,3';
  const textX = pointRight ? -2 : 2;
  const tagShort = String(eq.tag || '').length > 16 ? String(eq.tag).slice(0, 14) + '..' : eq.tag;

  const parts = [];
  parts.push(`<polygon points="${pts}" fill="#f8fafc" stroke="#0f172a" stroke-width="1.35"/>`);
  parts.push(`<line x1="${neckX}" y1="-7.2" x2="${neckX}" y2="7.2" stroke="#0f172a" stroke-width="2.2"/>`);
  parts.push(`<path d="${chevD}" fill="none" stroke="#0f172a" stroke-width="1.05"/>`);
  if (!o.deferText) {
    parts.push(`<text x="${textX}" y="-9.2" font-size="2.6" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">${esc(tagShort)}</text>`);
    parts.push(`<text x="${textX}" y="-0.3" font-size="${destFs}" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">${esc(rawDest)}</text>`);
    if (dwgRef) {
      parts.push(`<text x="${textX}" y="4.0" font-size="1.7" font-weight="bold" text-anchor="middle" fill="#2563eb" stroke="none">${esc(dwgRef.slice(0, 16))}</text>`);
    }
  }
  return parts;
}

function getDedicatedOrStandardSymbolParts(eq, w, h) {
  const t = String((eq && eq.type) || '').toLowerCase();
  const tag = String((eq && eq.tag) || '').toUpperCase();
  const desc = String((eq && eq.description) || '');

  if (t === 'claus_furnace' || tag === 'F-3001' || /claus.*furnace/i.test(desc)) return symbClausFurnace(w, h);
  if (t === 'heat_recovery' || t === 'whb' || tag === 'E-3001' || /waste\s*heat\s*boiler|whb/i.test(desc)) return symbWasteHeatBoiler(w, h);
  if (t === 'incinerator' || tag === 'F-3501' || /thermal\s*oxidizer|incinerator/i.test(desc)) return symbIncinerator(w, h);
  if (t === 'sulfur_pit' || tag === 'TK-3001' || /sulfur.*pit/i.test(desc)) return symbSulfurPit(w, h);
  if (t === 'pig_trap' || t === 'pig_receiver' || t === 'pig_launcher' || tag === 'PR-1001' || /^P[RL]-/i.test(tag)) return symbPigTrap(w, h);
  if (t === 'meter_skid' || tag === 'M-1001' || /meter.*skid|ultrasonic/i.test(desc)) return symbMeterSkidDedicated(w, h);
  if (t === 'cold_box' || t === 'mche' || /^E-[56]01/i.test(tag) || /mche|cold\s*box/i.test(desc)) return symbColdBoxMche(w, h);
  if (t === 'blower' || /^B-3001/i.test(tag) || /blower/i.test(desc)) return symbBlower(w, h);
  if (t === 'gtg' || t === 'stg' || /^GT-|^ST-/i.test(tag) || /turbine\s*gen/i.test(desc)) return symbGasTurbineGenerator(w, h);
  if (t === 'boiler' || t === 'hrsg' || /^B-9|^HRSG-/i.test(tag) || /hrsg|boiler/i.test(desc)) return symbBoilerHrsg(w, h);
  if (t === 'cooling_tower' || /^CT-9/i.test(tag) || /cooling\s*tower/i.test(desc)) return symbCoolingTowerDedicated(w, h);
  if (t === 'flare_stack' || /^FL-9/i.test(tag) || /flare\s*stack/i.test(desc)) return symbFlareStackDedicated(w, h);
  if (t === 'loading_arm' || /^LA-8/i.test(tag) || /loading\s*arm/i.test(desc)) return symbLoadingArmDedicated(w, h);

  return equipmentSymbolParts(eq ? eq.type : '');
}

function drawEquipmentSymbol(eq, opts) {
  if (!eq) return '';
  const o = opts || {};
  const t = String(eq.type || '').toLowerCase();
  const tag = String(eq.tag || '').toUpperCase();
  const cat = eq.category || getEquipmentCategory(eq.type);
  const cx = eq.cx ?? eq.x ?? 0;
  const cy = eq.cy ?? eq.y ?? 0;
  const w = eq.w || (TYPE_DIMS[t] ? TYPE_DIMS[t][0] : 40);
  const h = eq.h || (TYPE_DIMS[t] ? TYPE_DIMS[t][1] : 40);

  const isBL = t === 'battery_limit' || /^BL-/i.test(tag) || Boolean(eq.isBoundary);
  const targetSheet = isBL ? (eq.targetSheetIndex ?? inferTargetSheetIndex(eq)) : undefined;
  const targetAttr = targetSheet !== undefined && targetSheet !== null ? ` data-target-sheet="${targetSheet}"` : '';
  const typeAttr = isBL ? ' data-type="BATTERY_LIMIT"' : '';

  const parts = [];
  parts.push(
    `<g id="eq-${eq.tag}" data-tag="${eq.tag}" data-eq-type="${eq.type}"${typeAttr} data-category="${esc(cat)}"${targetAttr} class="pid-equipment pid-layer-equipment" transform="translate(${r(cx)},${r(cy)})" stroke="#1a1a1a" stroke-width="1.1" fill="none">`
  );

  if (isBL) {
    for (const p of drawBatteryLimitSymbol(eq, { deferText: Boolean(o.deferText) })) parts.push('  ' + p);
  } else {
    // 1. Symbol body
    const baseParts = getDedicatedOrStandardSymbolParts(eq, w, h);
    for (const p of baseParts) parts.push('  ' + p);

    // 2. Cutaway internals & vessel trim for static equipment
    if (cat === 'Static') {
      const internals = equipmentInternalsSvg(eq, w, h);
      if (internals) parts.push('  ' + internals);

      const trim = equipmentTrimSvg(eq, w, h);
      if (trim) parts.push('  ' + trim);
    }
  }

  // 3. Nozzle stubs and flange lines if worldNozzles present in layout
  if (eq.worldNozzles) {
    for (const id of Object.keys(eq.worldNozzles)) {
      const nz = eq.nozzles && eq.nozzles[id];
      const pt = eq.worldNozzles[id];
      if (!nz || !pt) continue;
      const lx = pt[0] - cx;
      const ly = pt[1] - cy;
      const tgt = symbolNozzleTarget(eq, nz.side, lx, ly);
      const dx = lx - tgt[0];
      const dy = ly - tgt[1];
      if (dx * dx + dy * dy > 0.25) {
        if (Math.abs(dx) > 0.2 && Math.abs(dy) > 0.2) {
          parts.push(`  <line x1="${r(tgt[0])}" y1="${r(tgt[1])}" x2="${r(tgt[0])}" y2="${r(ly)}" stroke-width="1.05"/>`);
          parts.push(`  <line x1="${r(tgt[0])}" y1="${r(ly)}" x2="${r(lx)}" y2="${r(ly)}" stroke-width="1.05"/>`);
        } else {
          parts.push(`  <line x1="${r(tgt[0])}" y1="${r(tgt[1])}" x2="${r(lx)}" y2="${r(ly)}" stroke-width="1.05"/>`);
        }
      }
      if (!eq.isBoundary && t !== 'battery_limit' && !/^BL-/i.test(tag)) {
        if (nz.side === 'left' || nz.side === 'right') {
          parts.push(`  <line x1="${r(lx)}" y1="${r(ly - 2.5)}" x2="${r(lx)}" y2="${r(ly + 2.5)}" stroke-width="1.25"/>`);
        } else {
          parts.push(`  <line x1="${r(lx - 2.5)}" y1="${r(ly)}" x2="${r(lx + 2.5)}" y2="${r(ly)}" stroke-width="1.25"/>`);
        }
      }
    }
  }

  parts.push('</g>');

  if (o.inLayout) {
    if (!o.deferText && !eq.isBoundary && !isBL) {
      parts.push(text(cx, cy + h / 2 + 7, eq.tag, { size: 3.5, weight: 'bold' }));
      if (t === 'horizontal_vessel' || t === 'vertical_separator' || t === 'slug_catcher') {
        parts.push(text(cx, cy - h / 2 - 4, t.replace(/_/g, ' '), { size: 2.2, fill: '#666' }));
      }
    }

    if (eq.worldNozzles) {
      parts.push(`<g stroke="#1a1a1a" stroke-width="0.5" fill="#ffffff">`);
      for (const id of Object.keys(eq.worldNozzles)) {
        const pt = eq.worldNozzles[id];
        parts.push(`  <circle cx="${r(pt[0])}" cy="${r(pt[1])}" r="1.3"/>`);
      }
      parts.push('</g>');
    }
  }

  return parts.join('\n');
}

/* ============================ Valve fragments ============================ */

function valveMask(type, mirrorX) {
  if (type === 'psv' || type === 'prv' || type === 'tsv' || type === 'angle') {
    return [
      '<rect x="-5.0" y="-0.5" width="10.0" height="8.0" fill="#ffffff" stroke="none"/>',
      `<rect x="${mirrorX ? -7.5 : 0}" y="-5.0" width="7.5" height="10.0" fill="#ffffff" stroke="none"/>`
    ];
  }
  return ['<rect x="-5.0" y="-3.0" width="10.0" height="6.0" fill="#ffffff" stroke="none"/>'];
}

function valveCoreBody(type, mirrorX) {
  const mask = valveMask(type, mirrorX);
  const bowtie = [
    '<polygon points="-5,-3 0,0 -5,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
    '<polygon points="5,-3 0,0 5,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
  ];

  switch (type) {
    case 'gate':
    case 'manual':
      return mask.concat(bowtie);
    case 'globe':
      return mask.concat(bowtie, [
        '<circle cx="0" cy="0" r="1.45" fill="#1a1a1a"/>'
      ]);
    case 'ball':
      return mask.concat(bowtie, [
        '<circle cx="0" cy="0" r="1.65" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
      ]);
    case 'plug':
      return mask.concat(bowtie, [
        '<polygon points="0,-1.8 1.6,0 0,1.8 -1.6,0" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.6"/>'
      ]);
    case 'butterfly':
      return mask.concat([
        '<line x1="-4.2" y1="-3" x2="-4.2" y2="3" stroke="#1a1a1a" stroke-width="0.9"/>',
        '<line x1="4.2" y1="-3" x2="4.2" y2="3" stroke="#1a1a1a" stroke-width="0.9"/>',
        '<line x1="-3.4" y1="2.6" x2="3.4" y2="-2.6" stroke="#1a1a1a" stroke-width="1.2"/>',
        '<circle cx="0" cy="0" r="1.1" fill="#1a1a1a"/>'
      ]);
    case 'needle':
      return mask.concat(bowtie, [
        '<polygon points="-1.2,-4.5 1.2,-4.5 0,0" fill="#1a1a1a"/>'
      ]);
    case 'diaphragm':
      return mask.concat([
        '<path d="M-5,0 Q0,2 5,0 Q0,-4 -5,0 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<path d="M-4.2,-1.5 Q0,-5.5 4.2,-1.5" fill="none" stroke="#1a1a1a" stroke-width="0.8"/>'
      ]);
    case 'check': {
      const flapper = mirrorX
        ? '<line x1="4.5" y1="-2.8" x2="-4.5" y2="2.8" stroke="#1a1a1a" stroke-width="1.2"/>'
        : '<line x1="-4.5" y1="-2.8" x2="4.5" y2="2.8" stroke="#1a1a1a" stroke-width="1.2"/>';
      const stop = mirrorX
        ? '<line x1="-4.5" y1="-3.2" x2="-4.5" y2="3.2" stroke="#1a1a1a" stroke-width="1.4"/>'
        : '<line x1="4.5" y1="-3.2" x2="4.5" y2="3.2" stroke="#1a1a1a" stroke-width="1.4"/>';
      const pivot = mirrorX
        ? '<circle cx="4.5" cy="-2.8" r="1.0" fill="#1a1a1a"/>'
        : '<circle cx="-4.5" cy="-2.8" r="1.0" fill="#1a1a1a"/>';
      const arrow = mirrorX
        ? '<path d="M 2,4.5 L -2,4.5 M -0.5,3.3 L -2,4.5 L -0.5,5.7" fill="none" stroke="#1a1a1a" stroke-width="0.7"/>'
        : '<path d="M -2,4.5 L 2,4.5 M 0.5,3.3 L 2,4.5 L 0.5,5.7" fill="none" stroke="#1a1a1a" stroke-width="0.7"/>';
      return mask.concat([flapper, stop, pivot, arrow]);
    }
    case 'control':
    case 'fcv':
    case 'pcv':
    case 'lcv':
    case 'tcv':
    case 'jtv':
      return mask.concat(bowtie, [
        '<circle cx="0" cy="0" r="1.1" fill="#1a1a1a"/>'
      ]);
    case 'sdv':
    case 'esdv':
    case 'bdv':
    case 'xv':
    case 'mov':
      return mask.concat(bowtie);
    case 'psv':
    case 'prv':
    case 'tsv':
    case 'angle':
      return mask.concat([
        '<polygon points="-4.5,7 4.5,7 0,0" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        mirrorX
          ? '<polygon points="0,0 -7,-4.5 -7,4.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
          : '<polygon points="0,0 7,-4.5 7,4.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
      ]);
    case 'three_way':
      return mask.concat([
        '<polygon points="-5,-3 0,0 -5,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<polygon points="5,-3 0,0 5,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<polygon points="-3,5 0,0 3,5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
      ]);
    case 'spectacle_blind':
      return [
        '<circle cx="-1.8" cy="-2.2" r="1.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<circle cx="1.8" cy="-2.2" r="1.5" fill="#1a1a1a" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<line x1="-1.8" y1="-2.2" x2="1.8" y2="-2.2" stroke="#1a1a1a" stroke-width="0.8"/>'
      ];
    case 'bsv':
      return mask.concat([
        '<polygon points="-7,-3 -2,0 -7,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<polygon points="7,-3 2,0 7,3" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<line x1="0" y1="0" x2="0" y2="4.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<polygon points="-2.5,4.5 2.5,4.5 0,7" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<line x1="-2.5" y1="8" x2="2.5" y2="8" stroke="#1a1a1a" stroke-width="1.0"/>'
      ]);
    default:
      return mask.concat(bowtie);
  }
}

function valveDefaultActuator(type, mirrorX, angle = 0) {
  switch (type) {
    case 'gate':
    case 'globe':
    case 'manual':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.2" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="-2.8" y1="-5.2" x2="2.8" y2="-5.2" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    case 'ball':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.2" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="0" y1="-5.2" x2="4.5" y2="-7.2" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    case 'plug':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.2" stroke="#1a1a1a" stroke-width="0.8"/>'
      ];
    case 'needle':
      return [
        '<line x1="0" y1="-4.5" x2="0" y2="-7" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="-2.8" y1="-7" x2="2.8" y2="-7" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    case 'diaphragm':
      return [
        '<line x1="0" y1="-3.5" x2="0" y2="-6.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="-2.8" y1="-6.5" x2="2.8" y2="-6.5" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    case 'control':
    case 'fcv':
    case 'pcv':
    case 'lcv':
    case 'tcv':
    case 'jtv':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M -3.8,-5.5 A 3.8,3.0 0 0,1 3.8,-5.5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>'
      ];
    case 'sdv':
    case 'esdv':
    case 'bdv':
    case 'xv': {
      const rotTf = Math.abs(angle || 0) > 1 ? ` transform="rotate(${r(-(angle || 0))},0,-6.7)"` : '';
      const sY = Math.abs(angle || 0) > 1 ? '-6.7' : '-5.8';
      const domBase = Math.abs(angle || 0) > 1 ? ' dominant-baseline="central"' : '';
      return [
        '<line x1="0" y1="0" x2="0" y2="-4.8" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<rect x="-3.4" y="-8.6" width="6.8" height="3.8" rx="0.6" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        `<text x="0" y="${sY}"${domBase}${rotTf} font-size="2.6" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">S</text>`
      ];
    }
    case 'mov': {
      const rotTf = Math.abs(angle || 0) > 1 ? ` transform="rotate(${r(-(angle || 0))},0,-6.8)"` : '';
      const mY = Math.abs(angle || 0) > 1 ? '-6.8' : '-5.9';
      const domBase = Math.abs(angle || 0) > 1 ? ' dominant-baseline="central"' : '';
      return [
        '<line x1="0" y1="0" x2="0" y2="-4.6" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<circle cx="0" cy="-6.8" r="2.2" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        `<text x="0" y="${mY}"${domBase}${rotTf} font-size="2.4" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">M</text>`
      ];
    }
    case 'psv':
    case 'prv':
    case 'tsv':
    case 'angle':
      return [
        '<line x1="0" y1="0" x2="0" y2="-4" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M0 -4 L-2.5 -5.5 L2.5 -7 L-2.5 -8.5 L2.5 -10 L0 -11.5" fill="none" stroke="#1a1a1a" stroke-width="0.9"/>',
        '<rect x="-3" y="-13.5" width="6" height="2" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
        `<line x1="0" y1="-13.5" x2="${mirrorX ? -3.5 : 3.5}" y2="-16" stroke="#1a1a1a" stroke-width="0.8"/>`
      ];
    default:
      return [];
  }
}

function actuatorParts(actuator, angle = 0) {
  const ipRot = Math.abs(angle || 0) > 1 ? ` transform="rotate(${r(-(angle || 0))},4.5,-7.25)"` : '';
  const ipY = Math.abs(angle || 0) > 1 ? '-7.25' : '-6.3';
  const ipDom = Math.abs(angle || 0) > 1 ? ' dominant-baseline="central"' : '';
  switch (actuator) {
    case 'hand':
    case 'manual-wheel':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.2" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="-2.8" y1="-5.2" x2="2.8" y2="-5.2" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    case 'motor': {
      const rotTf = Math.abs(angle || 0) > 1 ? ` transform="rotate(${r(-(angle || 0))},0,-6.8)"` : '';
      const mY = Math.abs(angle || 0) > 1 ? '-6.8' : '-5.9';
      const domBase = Math.abs(angle || 0) > 1 ? ' dominant-baseline="central"' : '';
      return [
        '<line x1="0" y1="0" x2="0" y2="-4.6" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<circle cx="0" cy="-6.8" r="2.2" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        `<text x="0" y="${mY}"${domBase}${rotTf} font-size="2.4" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">M</text>`
      ];
    }
    case 'pneumatic':
    case 'diaphragm':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M -3.8,-5.5 A 3.8,3.0 0 0,1 3.8,-5.5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        `<g class="pid-ip-transducer"><rect x="1.5" y="-9.5" width="6" height="4.5" rx="0.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.5"/><text x="4.5" y="${ipY}"${ipDom}${ipRot} font-size="2.0" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">I/P</text></g>`
      ];
    case 'pneumatic-fo':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M -3.8,-5.5 A 3.8,3.0 0 0,1 3.8,-5.5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<path d="M-1.5 -8 L1.5 -8 L0 -6.5 Z" fill="#1a1a1a"/>',
        `<g class="pid-ip-transducer"><rect x="1.5" y="-9.5" width="6" height="4.5" rx="0.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.5"/><text x="4.5" y="${ipY}"${ipDom}${ipRot} font-size="2.0" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">I/P</text></g>`
      ];
    case 'pneumatic-fc':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.5" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M -3.8,-5.5 A 3.8,3.0 0 0,1 3.8,-5.5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        '<path d="M-1.5 -6.5 L1.5 -6.5 L0 -8 Z" fill="#1a1a1a"/>',
        `<g class="pid-ip-transducer"><rect x="1.5" y="-9.5" width="6" height="4.5" rx="0.5" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.5"/><text x="4.5" y="${ipY}"${ipDom}${ipRot} font-size="2.0" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">I/P</text></g>`
      ];
    case 'spring':
      return [
        '<line x1="0" y1="0" x2="0" y2="-4" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<path d="M0 -4 L-2.5 -5.5 L2.5 -7 L-2.5 -8.5 L2.5 -10 L0 -11.5" fill="none" stroke="#1a1a1a" stroke-width="0.9"/>',
        '<rect x="-3" y="-13.5" width="6" height="2" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="0" y1="-13.5" x2="3.5" y2="-16" stroke="#1a1a1a" stroke-width="0.8"/>'
      ];
    case 'hydraulic':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.0" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<rect x="-2.5" y="-8.5" width="5" height="3.5" rx="0.5" fill="#1a1a1a" stroke="#1a1a1a"/>'
      ];
    case 'solenoid': {
      const rotTf = Math.abs(angle || 0) > 1 ? ` transform="rotate(${r(-(angle || 0))},0,-6.7)"` : '';
      const sY = Math.abs(angle || 0) > 1 ? '-6.7' : '-5.8';
      const domBase = Math.abs(angle || 0) > 1 ? ' dominant-baseline="central"' : '';
      return [
        '<line x1="0" y1="0" x2="0" y2="-4.8" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<rect x="-3.4" y="-8.6" width="6.8" height="3.8" rx="0.6" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.65"/>',
        `<text x="0" y="${sY}"${domBase}${rotTf} font-size="2.6" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">S</text>`
      ];
    }
    case 'lever':
      return [
        '<line x1="0" y1="0" x2="0" y2="-5.2" stroke="#1a1a1a" stroke-width="0.8"/>',
        '<line x1="0" y1="-5.2" x2="4.5" y2="-7.2" stroke="#1a1a1a" stroke-width="1.4"/>'
      ];
    default:
      return [];
  }
}

function valveNormalizedOrientation(type, rawAngle, nextTurnSign) {
  const deg = Number(rawAngle) || 0;
  // Angle/PSV springs always stand upright regardless of stub climb direction.
  if (type === 'psv' || type === 'prv' || type === 'tsv' || type === 'angle') {
    const mirrorX = nextTurnSign ? nextTurnSign < 0 : Math.abs(Math.abs(deg) - 180) < 1;
    return { angle: 0, mirrorX };
  }
  // Right-to-left horizontal lines (180/-180 deg) keep upright stems/actuators.
  if (Math.abs(Math.abs(deg) - 180) < 1) {
    return { angle: 0, mirrorX: type === 'check' };
  }
  return { angle: deg, mirrorX: false };
}

function valveAndActuatorParts(type, actuator, mirrorX, angle = 0) {
  const body = valveCoreBody(type, mirrorX);
  const act = actuator ? actuatorParts(actuator, angle) : valveDefaultActuator(type, mirrorX, angle);
  return body.concat(act);
}

function valveSymbolBox(v) {
  const { angle } = valveNormalizedOrientation(v.type, v.angle, v.turnSign);
  const vertical = Math.abs(Math.abs(angle) - 90) < 1;
  const hasTopFeature =
    Boolean(v.actuator) ||
    v.type === 'xv' ||
    v.type === 'manual' ||
    v.type === 'needle' ||
    v.type === 'psv' ||
    v.type === 'angle';
  const topReach = hasTopFeature ? 17.5 : 6.5;
  const botReach = v.type === 'bsv' ? 12 : v.type === 'psv' || v.type === 'angle' ? 8 : 6;
  const halfRun = 9;
  if (!vertical) {
    return { x1: v.x - halfRun, y1: v.y - topReach, x2: v.x + halfRun, y2: v.y + botReach };
  }
  // In SVG y-down coordinates, rotate(+90) maps local (0, -y) to (+y, 0) and rotate(-90) maps it to (-y, 0).
  const dir = angle > 0 ? 1 : -1;
  return {
    x1: v.x - (dir < 0 ? topReach : botReach),
    y1: v.y - halfRun,
    x2: v.x + (dir > 0 ? topReach : botReach),
    y2: v.y + halfRun
  };
}

/* ============================== Template data ============================ */

function nz(defs) {
  const out = [];
  const sides = ['left', 'right', 'top', 'bottom'];
  for (const side of sides) {
    if (!defs[side]) continue;
    for (const entry of defs[side]) {
      out.push({ id: entry[0], side, offset: entry[1] });
    }
  }
  return out;
}

function buildOilGasTemplate() {
  const eq = (tag, type, description, nozzles, inlets, outlets, vents, extra) => {
    const obj = {
      tag,
      type,
      description,
      x: 0,
      y: 0,
      nozzles: nz(nozzles),
      inletNozzles: inlets,
      outletNozzles: outlets,
      ventNozzles: vents
    };
    if (extra) Object.assign(obj, extra);
    return obj;
  };

  const areas = [
    {
      id: 'A-10',
      name: 'Gas Gathering',
      order: 1,
      notes: [
        'Wellhead ESD XV-1001/XV-1002 trip on site emergency shutdown signal.',
        'Slug catcher PSV-1010 (140 barg) discharges to the flare KO drum.'
      ],
      equipment: [
        eq(
          'W-1001',
          'wellhead',
          'Oil & gas production wellhead 1',
          { right: [['N1', 0]], top: [['N2', 0]] },
          [],
          ['N1'],
          []
        ),
        eq(
          'W-1002',
          'wellhead',
          'Oil & gas production wellhead 2',
          { right: [['N1', 0]], top: [['N2', 0]] },
          [],
          ['N1'],
          []
        ),
        eq(
          'M-1001',
          'manifold',
          'Production header manifold',
          {
            left: [
              ['N1', -0.33],
              ['N2', 0.33]
            ],
            right: [['N3', 0]]
          },
          ['N1', 'N2'],
          ['N3'],
          []
        ),
        eq(
          'V-1010',
          'slug_catcher',
          'Slugcatcher (two-phase separator)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        )
      ]
    },
    {
      id: 'A-20',
      name: 'Separation',
      order: 2,
      notes: [
        'HP separator PIC-1020 controls PCV-1020 on the gas outlet.',
        'Produced water is routed to T-1031; flare gas to V-1035.'
      ],
      equipment: [
        eq(
          'V-1020',
          'horizontal_vessel',
          'High-pressure production separator',
          {
            left: [['N1', 0]],
            right: [
              ['N2', -0.25],
              ['N3', 0.3]
            ],
            top: [['N4', 0]],
            bottom: [['N5', 0]]
          },
          ['N1'],
          ['N2', 'N3'],
          ['N4']
        ),
        eq(
          'V-1021',
          'horizontal_vessel',
          'Low-pressure production separator',
          {
            left: [['N1', 0]],
            right: [
              ['N2', -0.25],
              ['N3', 0.3]
            ],
            top: [['N4', 0]],
            bottom: [['N5', 0]]
          },
          ['N1'],
          ['N2', 'N3'],
          ['N4']
        ),
        eq(
          'H-1030',
          'heater_treater',
          'Heater treater (wellstream heating)',
          {
            left: [['N1', 0]],
            right: [
              ['N2', -0.25],
              ['N5', 0.3]
            ],
            top: [['N3', 0]],
            bottom: [['N4', 0]]
          },
          ['N1', 'N5'],
          ['N2'],
          ['N3']
        ),
        eq(
          'T-1031',
          'produced_water_tank',
          'Produced water storage tank',
          { left: [['N1', -0.2]], right: [['N2', -0.2]], top: [['N3', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        ),
        eq(
          'V-1035',
          'knockout_drum',
          'LP flare knockout drum',
          {
            left: [
              ['N1', -0.35],
              ['N2', -0.12],
              ['N3', 0.12],
              ['N4', 0.35]
            ],
            top: [
              ['N5', 0],
              ['N6', -0.35]
            ],
            bottom: [['N7', 0]]
          },
          ['N1', 'N2', 'N3', 'N4'],
          ['N5'],
          []
        )
      ]
    },
    {
      id: 'A-30',
      name: 'Dehydration',
      order: 3,
      notes: [
        'TEG contactor C-1040: lean glycol in from E-1043, rich glycol out to reboiler.',
        'Dry gas from C-1040 passes through E-1043 (gas/glycol exchanger).'
      ],
      equipment: [
        eq(
          'C-1040',
          'absorption_column',
          'TEG absorption column (contactor)',
          {
            left: [
              ['N1', 0.3],
              ['N6', -0.3]
            ],
            right: [['N3', 0]],
            top: [
              ['N2', 0],
              ['N7', -0.35]
            ],
            bottom: [['N5', -0.3]]
          },
          ['N1', 'N6'],
          ['N2', 'N5'],
          ['N7']
        ),
        eq(
          'E-1041',
          'heat_exchanger',
          'TEG regenerator reboiler',
          { left: [['N1', 0]], right: [['N2', -0.25]], top: [['N3', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq('P-1042', 'pump', 'Glycol circulation pump', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq(
          'E-1043',
          'heat_exchanger',
          'Gas/glycol exchanger',
          {
            left: [
              ['N1', -0.35],
              ['N3', 0],
              ['N5', 0.35]
            ],
            right: [
              ['N2', -0.35],
              ['N4', 0.35],
              ['N6', 0]
            ]
          },
          ['N1', 'N3', 'N5'],
          ['N2', 'N4', 'N6'],
          []
        ),
        eq(
          'V-1044',
          'filter_separator',
          'Filter separator (glycol carryover)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        )
      ]
    },
    {
      id: 'A-40',
      name: 'Compression',
      order: 4,
      notes: [
        'Reciprocating compressor K-1051 with anti-surge recycle line L-1054.',
        'Discharge cooled in E-1052 and scrubbed in V-1053 before export.'
      ],
      equipment: [
        eq(
          'V-1050',
          'scrubber',
          'Compressor suction scrubber',
          {
            left: [
              ['N1', 0],
              ['N5', -0.35]
            ],
            right: [['N2', 0]],
            top: [['N3', 0]],
            bottom: [['N4', 0]]
          },
          ['N1', 'N5'],
          ['N2'],
          ['N3']
        ),
        eq(
          'K-1051',
          'compressor',
          'Reciprocating gas compressor',
          {
            left: [['N1', 0]],
            right: [
              ['N2', -0.25],
              ['N3', 0.25]
            ]
          },
          ['N1'],
          ['N2', 'N3'],
          []
        ),
        eq(
          'E-1052',
          'air_cooler',
          'Compressor discharge air cooler',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'V-1053',
          'scrubber',
          'Compressor discharge scrubber',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N2'],
          ['N4']
        )
      ]
    },
    {
      id: 'A-50',
      name: 'Export & Utilities',
      order: 5,
      notes: [
        'Export pig launcher L-1060 then fiscal metering skid F-1061.',
        'Flare F-1070 receives relief gas via KO drum V-1035.'
      ],
      equipment: [
        eq(
          'L-1060',
          'pig_launcher',
          'Export pig launcher',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', -0.3]] },
          ['N1'],
          ['N2'],
          ['N3']
        ),
        eq(
          'F-1061',
          'meter_skid',
          'Fiscal metering skid (orifice)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq('F-1070', 'flare', 'Elevated flare', { bottom: [['N1', 0]] }, ['N1'], [], []),
        eq(
          'V-1071',
          'knockout_drum',
          'Fuel gas knockout drum',
          {
            left: [['N1', 0]],
            right: [
              ['N2', -0.3],
              ['N3', 0.3]
            ],
            top: [['N4', 0]]
          },
          ['N1'],
          ['N2', 'N3'],
          ['N4']
        ),
        eq('BL-EXPORT', 'battery_limit', 'Battery limit - export sales gas', { left: [['N1', 0]] }, ['N1'], [], [], {
          isBoundary: true,
          w: 32,
          h: 14,
          targetSheetIndex: 4
        }),
        eq('BL-FGUSER', 'battery_limit', 'Battery limit - fuel gas users', { left: [['N1', 0]] }, ['N1'], [], [], {
          isBoundary: true,
          w: 32,
          h: 14,
          targetSheetIndex: 4
        })
      ]
    }
  ];

  const line = (lineNumber, from, to, sizeIn, service, material, cls, insulation, extra) => {
    const chem = (extra && (extra.chemical || extra.fluid)) || inferChemicalFromService(service, lineNumber, cls);
    return Object.assign(
      {
        lineNumber,
        from,
        to,
        sizeIn,
        service,
        chemical: chem,
        fluid: chem,
        material,
        class: cls,
        insulation
      },
      extra || {}
    );
  };

  const lines = [
    line(
      'L-1001-4-CS-150',
      { tag: 'W-1001', nozzle: 'N1' },
      { tag: 'M-1001', nozzle: 'N1' },
      4,
      'well fluids',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 1,
        operatingPressureBarg: 45.0,
        operatingTemperatureC: 65.0,
        flowRateTH: 40.0,
        vaporFraction: 0.35
      }
    ),
    line(
      'L-1002-4-CS-150',
      { tag: 'W-1002', nozzle: 'N1' },
      { tag: 'M-1001', nozzle: 'N2' },
      4,
      'well fluids',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 2,
        operatingPressureBarg: 45.0,
        operatingTemperatureC: 65.0,
        flowRateTH: 40.0,
        vaporFraction: 0.35
      }
    ),
    line(
      'L-1010-12-CS-300-A1F',
      { tag: 'M-1001', nozzle: 'N3' },
      { tag: 'V-1010', nozzle: 'N1' },
      12,
      'multiphase production',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 3,
        operatingPressureBarg: 42.0,
        operatingTemperatureC: 62.0,
        flowRateTH: 80.0,
        vaporFraction: 0.35
      }
    ),
    line(
      'L-1011-12-CS-300-A1F',
      { tag: 'V-1010', nozzle: 'N2' },
      { tag: 'V-1020', nozzle: 'N1' },
      12,
      'hydrocarbon gas',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 4,
        operatingPressureBarg: 40.0,
        operatingTemperatureC: 58.0,
        flowRateTH: 25.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1020-10-CS-300-A1F',
      { tag: 'V-1020', nozzle: 'N2' },
      { tag: 'H-1030', nozzle: 'N1' },
      10,
      'hydrocarbon gas',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 5,
        operatingPressureBarg: 25.0,
        operatingTemperatureC: 50.0,
        flowRateTH: 18.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1022-6-CS-300-A1F',
      { tag: 'V-1020', nozzle: 'N3' },
      { tag: 'V-1021', nozzle: 'N1' },
      6,
      'crude oil',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 6,
        operatingPressureBarg: 25.0,
        operatingTemperatureC: 50.0,
        flowRateTH: 45.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1030-6-CS-150-A1F',
      { tag: 'H-1030', nozzle: 'N2' },
      { tag: 'C-1040', nozzle: 'N1' },
      6,
      'wet gas',
      'CS',
      '150',
      'A1F',
      { streamNumber: 7, operatingPressureBarg: 5.0, operatingTemperatureC: 75.0, flowRateTH: 12.0, vaporFraction: 1.0 }
    ),
    line(
      'L-1040-6-CS-600-A1F',
      { tag: 'C-1040', nozzle: 'N2' },
      { tag: 'E-1043', nozzle: 'N1' },
      6,
      'dry gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 8,
        operatingPressureBarg: 65.0,
        operatingTemperatureC: 38.0,
        flowRateTH: 11.5,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1041-6-CS-600-A1F',
      { tag: 'E-1043', nozzle: 'N2' },
      { tag: 'V-1044', nozzle: 'N1' },
      6,
      'dry gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 9,
        operatingPressureBarg: 64.0,
        operatingTemperatureC: 28.0,
        flowRateTH: 11.5,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1042-6-CS-600-A1F',
      { tag: 'V-1044', nozzle: 'N2' },
      { tag: 'V-1050', nozzle: 'N1' },
      6,
      'gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 10,
        operatingPressureBarg: 63.5,
        operatingTemperatureC: 27.0,
        flowRateTH: 11.4,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1050-6-CS-600',
      { tag: 'V-1050', nozzle: 'N2' },
      { tag: 'K-1051', nozzle: 'N1' },
      6,
      'suction gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 11,
        operatingPressureBarg: 62.0,
        operatingTemperatureC: 25.0,
        flowRateTH: 11.4,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1051-6-CS-600-A1F',
      { tag: 'K-1051', nozzle: 'N2' },
      { tag: 'E-1052', nozzle: 'N1' },
      6,
      'compressor discharge gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 12,
        operatingPressureBarg: 110.0,
        operatingTemperatureC: 115.0,
        flowRateTH: 11.4,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1052-6-CS-600-A1F',
      { tag: 'E-1052', nozzle: 'N2' },
      { tag: 'V-1053', nozzle: 'N1' },
      6,
      'cooled gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 13,
        operatingPressureBarg: 108.0,
        operatingTemperatureC: 45.0,
        flowRateTH: 11.4,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1053-8-CS-600-A1F',
      { tag: 'V-1053', nozzle: 'N2' },
      { tag: 'L-1060', nozzle: 'N1' },
      8,
      'sales gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 14,
        operatingPressureBarg: 106.0,
        operatingTemperatureC: 42.0,
        flowRateTH: 11.3,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1054-4-CS-600',
      { tag: 'K-1051', nozzle: 'N3' },
      { tag: 'V-1050', nozzle: 'N5' },
      4,
      'recycle gas',
      'CS',
      '600',
      'A1F'
    ),
    line(
      'L-1060-8-CS-600-A1F',
      { tag: 'L-1060', nozzle: 'N2' },
      { tag: 'F-1061', nozzle: 'N1' },
      8,
      'sales gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 15,
        operatingPressureBarg: 105.0,
        operatingTemperatureC: 40.0,
        flowRateTH: 11.3,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1061-8-CS-600-A1F',
      { tag: 'F-1061', nozzle: 'N2' },
      { tag: 'BL-EXPORT', nozzle: 'N1' },
      8,
      'export gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 16,
        operatingPressureBarg: 104.0,
        operatingTemperatureC: 40.0,
        flowRateTH: 11.3,
        vaporFraction: 1.0
      }
    ),
    line(
      'TG-1045-2-SS-150-A1F',
      { tag: 'C-1040', nozzle: 'N5' },
      { tag: 'E-1043', nozzle: 'N3' },
      2,
      'rich triethylene glycol',
      'SS',
      '150',
      'A1F',
      {
        streamNumber: 17,
        operatingPressureBarg: 65.0,
        operatingTemperatureC: 40.0,
        flowRateTH: 3.5,
        vaporFraction: 0.0
      }
    ),
    line(
      'TG-1046-2-SS-150-A1F',
      { tag: 'E-1043', nozzle: 'N4' },
      { tag: 'E-1041', nozzle: 'N1' },
      2,
      'rich triethylene glycol',
      'SS',
      '150',
      'A1F',
      { streamNumber: 18, operatingPressureBarg: 4.0, operatingTemperatureC: 85.0, flowRateTH: 3.5, vaporFraction: 0.0 }
    ),
    line(
      'TG-1047-2-SS-150-A1F',
      { tag: 'E-1041', nozzle: 'N2' },
      { tag: 'P-1042', nozzle: 'N1' },
      2,
      'lean triethylene glycol',
      'SS',
      '150',
      'A1F',
      {
        streamNumber: 19,
        operatingPressureBarg: 1.5,
        operatingTemperatureC: 130.0,
        flowRateTH: 3.4,
        vaporFraction: 0.0
      }
    ),
    line(
      'TG-1048-2-SS-150-A1F',
      { tag: 'P-1042', nozzle: 'N2' },
      { tag: 'E-1043', nozzle: 'N5' },
      2,
      'lean triethylene glycol',
      'SS',
      '150',
      'A1F',
      {
        streamNumber: 20,
        operatingPressureBarg: 70.0,
        operatingTemperatureC: 131.0,
        flowRateTH: 3.4,
        vaporFraction: 0.0
      }
    ),
    line(
      'TG-1049-2-SS-150-A1F',
      { tag: 'E-1043', nozzle: 'N6' },
      { tag: 'C-1040', nozzle: 'N6' },
      2,
      'lean triethylene glycol',
      'SS',
      '150',
      'A1F',
      {
        streamNumber: 21,
        operatingPressureBarg: 68.0,
        operatingTemperatureC: 45.0,
        flowRateTH: 3.4,
        vaporFraction: 0.0
      }
    ),
    line(
      'PW-1021-6-CS-150',
      { tag: 'V-1021', nozzle: 'N3' },
      { tag: 'T-1031', nozzle: 'N1' },
      6,
      'produced water',
      'CS',
      '150',
      'N',
      {
        streamNumber: 22,
        operatingPressureBarg: 2.0,
        operatingTemperatureC: 45.0,
        flowRateTH: 10.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'FG-1021-4-CS-150',
      { tag: 'V-1021', nozzle: 'N2' },
      { tag: 'V-1071', nozzle: 'N1' },
      4,
      'fuel gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FG-1030-2-CS-150',
      { tag: 'V-1071', nozzle: 'N3' },
      { tag: 'H-1030', nozzle: 'N5' },
      2,
      'fuel gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FG-1071-4-CS-150',
      { tag: 'V-1071', nozzle: 'N2' },
      { tag: 'BL-FGUSER', nozzle: 'N1' },
      4,
      'fuel gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1010-6-CS-150',
      { tag: 'V-1010', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N1' },
      6,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1020-4-CS-150',
      { tag: 'V-1020', nozzle: 'N4' },
      { tag: 'V-1035', nozzle: 'N2' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1021-4-CS-150',
      { tag: 'V-1021', nozzle: 'N4' },
      { tag: 'V-1035', nozzle: 'N3' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1030-4-CS-150',
      { tag: 'H-1030', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N4' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1031-2-CS-150',
      { tag: 'T-1031', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N1' },
      2,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1034-3-CS-150',
      { tag: 'V-1035', nozzle: 'N6' },
      { tag: 'F-1070', nozzle: 'N1' },
      3,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1035-16-CS-150',
      { tag: 'V-1035', nozzle: 'N5' },
      { tag: 'F-1070', nozzle: 'N1' },
      16,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1040-4-CS-150',
      { tag: 'C-1040', nozzle: 'N7' },
      { tag: 'V-1035', nozzle: 'N2' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1044-3-CS-150',
      { tag: 'V-1044', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N2' },
      3,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1050-4-CS-150',
      { tag: 'V-1050', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N3' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1053-4-CS-150',
      { tag: 'V-1053', nozzle: 'N4' },
      { tag: 'V-1035', nozzle: 'N4' },
      4,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1060-3-CS-150',
      { tag: 'L-1060', nozzle: 'N3' },
      { tag: 'V-1035', nozzle: 'N1' },
      3,
      'flare gas',
      'CS',
      '150',
      'N'
    ),
    line(
      'FL-1071-3-CS-150',
      { tag: 'V-1071', nozzle: 'N4' },
      { tag: 'V-1035', nozzle: 'N2' },
      3,
      'flare gas',
      'CS',
      '150',
      'N'
    )
  ];

  const inst = (tag, firstLetter, modifier, loopId, suffix, description, location, connectedTo) => ({
    tag,
    firstLetter,
    modifier,
    loopId,
    suffix,
    description,
    location,
    connectedTo
  });

  const instruments = [
    inst('PT-1001', 'P', 'T', '1001', 'A', 'Slug catcher pressure transmitter', 'field', {
      tag: 'V-1010',
      nozzle: 'N3'
    }),
    inst('PIC-1001', 'P', 'I', '1001', '', 'Slug catcher pressure indicating controller', 'dcs', {
      tag: 'V-1010',
      nozzle: 'N3'
    }),
    inst('LT-1001', 'L', 'T', '1001', 'A', 'Slug catcher level transmitter', 'field', { tag: 'V-1010', nozzle: 'N4' }),
    inst('LIC-1001', 'L', 'I', '1001', '', 'Slug catcher level indicating controller', 'dcs', {
      tag: 'V-1010',
      nozzle: 'N4'
    }),
    inst('PG-1001', 'P', 'G', '1001', '', 'Slug catcher local pressure gauge', 'local', {
      tag: 'V-1010',
      nozzle: 'N3'
    }),
    inst('PT-1020', 'P', 'T', '1020', '', 'HP separator pressure transmitter', 'field', {
      tag: 'V-1020',
      nozzle: 'N4'
    }),
    inst('PIC-1020', 'P', 'I', '1020', '', 'HP separator pressure indicating controller', 'dcs', {
      tag: 'V-1020',
      nozzle: 'N4'
    }),
    inst('LT-1020', 'L', 'T', '1020', '', 'HP separator level transmitter', 'field', { tag: 'V-1020', nozzle: 'N5' }),
    inst('LIC-1020', 'L', 'I', '1020', '', 'HP separator level indicating controller', 'dcs', {
      tag: 'V-1020',
      nozzle: 'N5'
    }),
    inst('TT-1020', 'T', 'T', '1020', '', 'HP separator temperature transmitter', 'field', {
      tag: 'V-1020',
      nozzle: 'N1'
    }),
    inst('LG-1020', 'L', 'G', '1020', '', 'HP separator local level gauge', 'local', { tag: 'V-1020', nozzle: 'N5' }),
    inst('PG-1020', 'P', 'G', '1020', '', 'HP separator local pressure gauge', 'local', {
      tag: 'V-1020',
      nozzle: 'N4'
    }),
    inst('PT-1021', 'P', 'T', '1021', '', 'LP separator pressure transmitter', 'field', {
      tag: 'V-1021',
      nozzle: 'N4'
    }),
    inst('PIC-1021', 'P', 'I', '1021', '', 'LP separator pressure indicating controller', 'dcs', {
      tag: 'V-1021',
      nozzle: 'N4'
    }),
    inst('LT-1021', 'L', 'T', '1021', '', 'LP separator level transmitter', 'field', { tag: 'V-1021', nozzle: 'N5' }),
    inst('LIC-1021', 'L', 'I', '1021', '', 'LP separator level indicating controller', 'dcs', {
      tag: 'V-1021',
      nozzle: 'N5'
    }),
    inst('TT-1021', 'T', 'T', '1021', '', 'LP separator temperature transmitter', 'field', {
      tag: 'V-1021',
      nozzle: 'N1'
    }),
    inst('TT-1030', 'T', 'T', '1030', '', 'Heater treater outlet temperature transmitter', 'field', {
      tag: 'H-1030',
      nozzle: 'N1'
    }),
    inst('TIC-1030', 'T', 'I', '1030', '', 'Heater treater temperature indicating controller', 'dcs', {
      tag: 'H-1030',
      nozzle: 'N1'
    }),
    inst('LT-1030', 'L', 'T', '1030', '', 'Heater treater level transmitter', 'field', { tag: 'H-1030', nozzle: 'N4' }),
    inst('PT-1030', 'P', 'T', '1030', '', 'Heater treater pressure transmitter', 'field', {
      tag: 'H-1030',
      nozzle: 'N3'
    }),
    inst('PG-1030', 'P', 'G', '1030', '', 'Heater treater local pressure gauge', 'local', {
      tag: 'H-1030',
      nozzle: 'N3'
    }),
    inst('LT-1031', 'L', 'T', '1031', '', 'Produced water tank level transmitter', 'field', {
      tag: 'T-1031',
      nozzle: 'N3'
    }),
    inst('LIC-1031', 'L', 'I', '1031', '', 'Produced water tank level indicating controller', 'dcs', {
      tag: 'T-1031',
      nozzle: 'N3'
    }),
    inst('PT-1031', 'P', 'T', '1031', '', 'Produced water tank pressure transmitter', 'field', {
      tag: 'T-1031',
      nozzle: 'N3'
    }),
    inst('LT-1035', 'L', 'T', '1035', '', 'Flare KO drum level transmitter', 'field', { tag: 'V-1035', nozzle: 'N7' }),
    inst('LIC-1035', 'L', 'I', '1035', '', 'Flare KO drum level indicating controller', 'dcs', {
      tag: 'V-1035',
      nozzle: 'N7'
    }),
    inst('PT-1035', 'P', 'T', '1035', '', 'Flare KO drum pressure transmitter', 'field', {
      tag: 'V-1035',
      nozzle: 'N5'
    }),
    inst('LG-1035', 'L', 'G', '1035', '', 'Flare KO drum local level gauge', 'local', { tag: 'V-1035', nozzle: 'N7' }),
    inst('PT-1040', 'P', 'T', '1040', '', 'TEG contactor pressure transmitter', 'field', {
      tag: 'C-1040',
      nozzle: 'N7'
    }),
    inst('PIC-1040', 'P', 'I', '1040', '', 'TEG contactor pressure indicating controller', 'dcs', {
      tag: 'C-1040',
      nozzle: 'N7'
    }),
    inst('LT-1040', 'L', 'T', '1040', '', 'TEG contactor level transmitter', 'field', { tag: 'C-1040', nozzle: 'N5' }),
    inst('LIC-1040', 'L', 'I', '1040', '', 'TEG contactor level indicating controller', 'dcs', {
      tag: 'C-1040',
      nozzle: 'N5'
    }),
    inst('TT-1040', 'T', 'T', '1040', '', 'TEG contactor overhead temperature transmitter', 'field', {
      tag: 'C-1040',
      nozzle: 'N2'
    }),
    inst('LG-1040', 'L', 'G', '1040', '', 'TEG contactor local level gauge', 'local', { tag: 'C-1040', nozzle: 'N5' }),
    inst('TT-1041', 'T', 'T', '1041', '', 'Reboiler temperature transmitter', 'field', { tag: 'E-1041', nozzle: 'N3' }),
    inst('TIC-1041', 'T', 'I', '1041', '', 'Reboiler temperature indicating controller', 'dcs', {
      tag: 'E-1041',
      nozzle: 'N3'
    }),
    inst('LT-1041', 'L', 'T', '1041', '', 'Reboiler level transmitter', 'field', { tag: 'E-1041', nozzle: 'N1' }),
    inst('FT-1042', 'F', 'T', '1042', '', 'Glycol circulation flow transmitter', 'field', {
      tag: 'P-1042',
      nozzle: 'N2'
    }),
    inst('TT-1043', 'T', 'T', '1043', '', 'Lean glycol outlet temperature transmitter', 'field', {
      tag: 'E-1043',
      nozzle: 'N6'
    }),
    inst('LT-1044', 'L', 'T', '1044', '', 'Filter separator level transmitter', 'field', {
      tag: 'V-1044',
      nozzle: 'N4'
    }),
    inst('LIC-1044', 'L', 'I', '1044', '', 'Filter separator level indicating controller', 'dcs', {
      tag: 'V-1044',
      nozzle: 'N4'
    }),
    inst('PT-1044', 'P', 'T', '1044', '', 'Filter separator pressure transmitter', 'field', {
      tag: 'V-1044',
      nozzle: 'N3'
    }),
    inst('LT-1050', 'L', 'T', '1050', '', 'Suction scrubber level transmitter', 'field', {
      tag: 'V-1050',
      nozzle: 'N4'
    }),
    inst('LIC-1050', 'L', 'I', '1050', '', 'Suction scrubber level indicating controller', 'dcs', {
      tag: 'V-1050',
      nozzle: 'N4'
    }),
    inst('PT-1050', 'P', 'T', '1050', '', 'Suction pressure transmitter (anti-surge)', 'field', {
      tag: 'V-1050',
      nozzle: 'N3'
    }),
    inst('PIC-1050', 'P', 'I', '1050', '', 'Suction pressure indicating controller', 'dcs', {
      tag: 'V-1050',
      nozzle: 'N3'
    }),
    inst('TT-1051', 'T', 'T', '1051', '', 'Compressor discharge temperature transmitter', 'field', {
      tag: 'K-1051',
      nozzle: 'N2'
    }),
    inst('PT-1051', 'P', 'T', '1051', '', 'Compressor discharge pressure transmitter', 'field', {
      tag: 'K-1051',
      nozzle: 'N2'
    }),
    inst('TT-1052', 'T', 'T', '1052', '', 'Discharge cooler outlet temperature transmitter', 'field', {
      tag: 'E-1052',
      nozzle: 'N2'
    }),
    inst('LT-1053', 'L', 'T', '1053', '', 'Discharge scrubber level transmitter', 'field', {
      tag: 'V-1053',
      nozzle: 'N4'
    }),
    inst('LIC-1053', 'L', 'I', '1053', '', 'Discharge scrubber level indicating controller', 'dcs', {
      tag: 'V-1053',
      nozzle: 'N4'
    }),
    inst('PT-1053', 'P', 'T', '1053', '', 'Discharge scrubber pressure transmitter', 'field', {
      tag: 'V-1053',
      nozzle: 'N3'
    }),
    inst('PG-1053', 'P', 'G', '1053', '', 'Discharge scrubber local pressure gauge', 'local', {
      tag: 'V-1053',
      nozzle: 'N3'
    }),
    inst('PT-1060', 'P', 'T', '1060', '', 'Pig launcher pressure transmitter', 'field', {
      tag: 'L-1060',
      nozzle: 'N3'
    }),
    inst('FT-1061', 'F', 'T', '1061', 'A', 'Metering skid flow transmitter (orifice)', 'field', {
      tag: 'F-1061',
      nozzle: 'N2'
    }),
    inst('FIC-1061', 'F', 'I', '1061', '', 'Metering skid flow indicating controller', 'dcs', {
      tag: 'F-1061',
      nozzle: 'N2'
    }),
    inst('PT-1061', 'P', 'T', '1061', '', 'Metering skid pressure transmitter', 'field', {
      tag: 'F-1061',
      nozzle: 'N1'
    }),
    inst('LT-1071', 'L', 'T', '1071', '', 'Fuel gas KO drum level transmitter', 'field', {
      tag: 'V-1071',
      nozzle: 'N4'
    }),
    inst('LIC-1071', 'L', 'I', '1071', '', 'Fuel gas KO drum level indicating controller', 'dcs', {
      tag: 'V-1071',
      nozzle: 'N4'
    }),
    inst('PT-1071', 'P', 'T', '1071', '', 'Fuel gas KO drum pressure transmitter', 'field', {
      tag: 'V-1071',
      nozzle: 'N4'
    }),
    inst('PG-1071', 'P', 'G', '1071', '', 'Fuel gas KO drum local pressure gauge', 'local', {
      tag: 'V-1071',
      nozzle: 'N4'
    })
  ];

  const valve = (tag, type, actuator, lineNumber, sizeIn, setPressureBarg) => {
    const v = { tag, type, actuator, lineNumber, sizeIn };
    if (setPressureBarg !== undefined) v.setPressureBarg = setPressureBarg;
    return v;
  };

  const valves = [
    valve('PCV-1001', 'control', 'pneumatic-fc', 'L-1011-12-CS-300-A1F', 12),
    valve('PCV-1020', 'control', 'pneumatic-fc', 'L-1020-10-CS-300-A1F', 10),
    valve('LCV-1020', 'control', 'pneumatic-fo', 'L-1022-6-CS-300-A1F', 6),
    valve('LCV-1023', 'control', 'pneumatic-fo', 'PW-1021-6-CS-150', 6),
    valve('PCV-1021', 'control', 'pneumatic-fo', 'FG-1021-4-CS-150', 4),
    valve('TCV-1030', 'control', 'pneumatic-fo', 'FG-1030-2-CS-150', 2),
    valve('PCV-1040', 'control', 'pneumatic-fc', 'L-1040-6-CS-600-A1F', 6),
    valve('PCV-1050', 'control', 'pneumatic-fo', 'L-1054-4-CS-600', 4),
    valve('LCV-1053', 'control', 'pneumatic-fo', 'L-1053-8-CS-600-A1F', 8),
    valve('FCV-1061', 'control', 'pneumatic-fo', 'L-1061-8-CS-600-A1F', 8),
    valve('XV-1001', 'xv', 'solenoid', 'L-1001-4-CS-150', 4),
    valve('XV-1060', 'xv', 'solenoid', 'L-1053-8-CS-600-A1F', 8),
    valve('GV-1001', 'gate', 'hand', 'L-1002-4-CS-150', 4),
    valve('GV-1050', 'gate', 'hand', 'L-1050-6-CS-600', 6),
    valve('GV-1061', 'gate', 'hand', 'L-1061-8-CS-600-A1F', 8),
    valve('BV-1010', 'ball', 'hand', 'L-1010-12-CS-300-A1F', 12),
    valve('BV-1040', 'ball', 'hand', 'L-1041-6-CS-600-A1F', 6),
    valve('CV-1042', 'check', 'spring', 'TG-1048-2-SS-150-A1F', 2),
    valve('CV-1051', 'check', 'spring', 'L-1051-6-CS-600-A1F', 6),
    valve('PSV-1010', 'psv', 'spring', 'FL-1010-6-CS-150', 6, 140),
    valve('PSV-1020', 'psv', 'spring', 'FL-1020-4-CS-150', 4, 120),
    valve('PSV-1021', 'psv', 'spring', 'FL-1021-4-CS-150', 4, 20),
    valve('PSV-1030', 'psv', 'spring', 'FL-1030-4-CS-150', 4, 90),
    valve('PSV-1031', 'psv', 'spring', 'FL-1031-2-CS-150', 2, 3),
    valve('PSV-1035', 'psv', 'spring', 'FL-1034-3-CS-150', 3, 15),
    valve('PSV-1040', 'psv', 'spring', 'FL-1040-4-CS-150', 4, 90),
    valve('PSV-1044', 'psv', 'spring', 'FL-1044-3-CS-150', 3, 90),
    valve('PSV-1050', 'psv', 'spring', 'FL-1050-4-CS-150', 4, 50),
    valve('PSV-1053', 'psv', 'spring', 'FL-1053-4-CS-150', 4, 80),
    valve('PSV-1060', 'psv', 'spring', 'FL-1060-3-CS-150', 3, 100),
    valve('PSV-1071', 'psv', 'spring', 'FL-1071-3-CS-150', 3, 10)
  ];

  const controlLoops = [
    {
      loopTag: 'PIC-1001',
      sensorTag: 'PT-1001',
      controllerTag: 'PIC-1001',
      finalElementTag: 'PCV-1001',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-1020',
      sensorTag: 'PT-1020',
      controllerTag: 'PIC-1020',
      finalElementTag: 'PCV-1020',
      type: 'feedback'
    },
    {
      loopTag: 'LIC-1020',
      sensorTag: 'LT-1020',
      controllerTag: 'LIC-1020',
      finalElementTag: 'LCV-1020',
      type: 'feedback'
    },
    {
      loopTag: 'LIC-1021',
      sensorTag: 'LT-1021',
      controllerTag: 'LIC-1021',
      finalElementTag: 'LCV-1023',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-1021',
      sensorTag: 'PT-1021',
      controllerTag: 'PIC-1021',
      finalElementTag: 'PCV-1021',
      type: 'feedback'
    },
    {
      loopTag: 'TIC-1030',
      sensorTag: 'TT-1030',
      controllerTag: 'TIC-1030',
      finalElementTag: 'TCV-1030',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-1040',
      sensorTag: 'PT-1040',
      controllerTag: 'PIC-1040',
      finalElementTag: 'PCV-1040',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-1050',
      sensorTag: 'PT-1050',
      controllerTag: 'PIC-1050',
      finalElementTag: 'PCV-1050',
      type: 'feedback'
    },
    {
      loopTag: 'LIC-1053',
      sensorTag: 'LT-1053',
      controllerTag: 'LIC-1053',
      finalElementTag: 'LCV-1053',
      type: 'feedback'
    },
    {
      loopTag: 'FIC-1061',
      sensorTag: 'FT-1061',
      controllerTag: 'FIC-1061',
      finalElementTag: 'FCV-1061',
      type: 'feedback'
    }
  ];

  return {
    project: {
      name: 'OmniEng Gas Gathering & Processing Facility',
      number: 'OMNI-PID-001',
      client: 'OmniEng EPC',
      location: 'Permian Basin, TX',
      revision: '0',
      date: '2026-10-28',
      drawnBy: 'OmniEng Engineering',
      checkedBy: 'OmniEng Engineering',
      approvedBy: 'OmniEng Engineering'
    },
    areas,
    lines,
    instruments,
    valves,
    controlLoops,
    options: { padInches: 0.25, gridMm: 10, showGrid: true }
  };
}

function buildLngTemplate() {
  const eq = (tag, type, description, nozzles, inlets, outlets, vents, extra) => {
    const obj = {
      tag,
      type,
      description,
      x: 0,
      y: 0,
      nozzles: nz(nozzles),
      inletNozzles: inlets,
      outletNozzles: outlets,
      ventNozzles: vents
    };
    if (extra) Object.assign(obj, extra);
    return obj;
  };

  const line = (lineNumber, from, to, sizeIn, service, material, cls, insulation, extra) => {
    const chem = (extra && (extra.chemical || extra.fluid)) || inferChemicalFromService(service, lineNumber, cls);
    return Object.assign(
      {
        lineNumber,
        from,
        to,
        sizeIn,
        service,
        chemical: chem,
        fluid: chem,
        material,
        class: cls,
        insulation
      },
      extra || {}
    );
  };

  const areas = [
    {
      id: 'A-10',
      name: 'Feed Gas Preparation',
      order: 1,
      notes: [
        'Inlet battery limit BL-1000; feed gas ESD valve XV-1001 on high-high pressure.',
        'Inlet separator V-1001 protects downstream equipment from liquid slugs; relief via PSV-1001.',
        'Filtration F-1001 removes particulates; fiscal metering via M-1001.'
      ],
      equipment: [
        eq(
          'BL-1000',
          'battery_limit',
          'Feed gas from upstream pipeline',
          { right: [['N1', 0]] },
          [],
          ['N1'],
          [],
          { fromUnit: 'UPSTREAM FIELD', fromDwg: 'PL-IN-001', streamNumber: 101, w: 32, h: 14, targetSheetIndex: 0 }
        ),
        eq(
          'V-1001',
          'vertical_separator',
          'Inlet feed-gas separator (3-phase)',
          { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N2', 'N4'],
          []
        ),
        eq(
          'F-1001',
          'filter_separator',
          'Coalescing filter separator',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'M-1001',
          'meter_skid',
          'Custody transfer fiscal metering skid',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        )
      ]
    },
    {
      id: 'A-20',
      name: 'Acid Gas Removal (Amine)',
      order: 2,
      notes: [
        'Lean amine circulation via P-2001/2002; rich amine regenerated in T-2002.',
        'Acid gas from T-2002 overhead vented to flare via V-2001 knockout drum.',
        'Absorber sweet gas routed from T-2001 overhead to dehydration.'
      ],
      equipment: [
        eq(
          'T-2001',
          'absorption_column',
          'Amine absorber (MDEA), 30 trays',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1', 'N2'],
          ['N3', 'N4'],
          []
        ),
        eq(
          'P-2001',
          'pump',
          'Lean amine circulation pump (100%)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'P-2002',
          'pump',
          'Lean amine circulation pump (100% spare)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'E-2001',
          'heat_exchanger',
          'Rich/lean amine heat exchanger',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1', 'N4'],
          ['N2', 'N3'],
          []
        ),
        eq(
          'T-2002',
          'stabilizer_column',
          'Amine regenerator column with reboiler',
          { left: [['N1', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N3', 'N4'],
          []
        ),
        eq(
          'V-2001',
          'knockout_drum',
          'Acid gas knockout drum',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        )
      ]
    },
    {
      id: 'A-30',
      name: 'Dehydration (Glycol)',
      order: 3,
      notes: [
        'Triethylene glycol (TEG) contactor T-3001 dries sweet gas to <0.1 ppmv water.',
        'Glycol regenerator T-3002 with stripping gas; circulation P-3001/3002.',
        'Heat recovery via rich/lean glycol exchanger E-3001.'
      ],
      equipment: [
        eq(
          'T-3001',
          'absorption_column',
          'TEG contactor, 16 trays',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1', 'N2'],
          ['N3', 'N4'],
          []
        ),
        eq(
          'P-3001',
          'pump',
          'Lean glycol circulation pump (100%)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'P-3002',
          'pump',
          'Lean glycol circulation pump (100% spare)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'T-3002',
          'stabilizer_column',
          'Glycol regenerator with reboiler and stripping section',
          { left: [['N1', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1'],
          ['N3', 'N4'],
          []
        ),
        eq(
          'E-3001',
          'heat_exchanger',
          'Rich/lean glycol heat exchanger',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]], bottom: [['N4', 0]] },
          ['N1', 'N3'],
          ['N2', 'N4'],
          []
        )
      ]
    },
    {
      id: 'A-40',
      name: 'Liquefaction & Refrigeration',
      order: 4,
      notes: [
        'Propane pre-cooling cycle C-4001 (closed loop) chills feed to -35 degC.',
        'Mixed-refrigerant (MR) cycle C-4002/C-4003 cools through main cryogenic exchanger E-4001.',
        'MCHE cold end delivers LNG at -155 degC to the end flash drum V-4001.'
      ],
      equipment: [
        eq(
          'E-4001',
          'heat_exchanger',
          'Main cryogenic heat exchanger (MCHE / coil-wound)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', -0.15], ['N5', 0.15]], bottom: [['N4', -0.15], ['N6', 0.15]] },
          ['N1', 'N3', 'N5'],
          ['N2', 'N4', 'N6'],
          []
        ),
        eq(
          'C-4001',
          'compressor',
          'Propane refrigeration compressor (1 of 2)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'C-4002',
          'compressor',
          'Mixed-refrigerant compressor (stage 1)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'C-4003',
          'compressor',
          'Mixed-refrigerant compressor (stage 2)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'A-4001',
          'air_cooler',
          'Propane condenser / aftercooler',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq('A-4002', 'air_cooler', 'MR intercooler / aftercooler', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq(
          'V-4001',
          'horizontal_vessel',
          'LNG flash drum (end flash)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        ),
        eq(
          'V-4002',
          'vertical_separator',
          'Refrigerant suction drum (MR)',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        )
      ]
    },
    {
      id: 'A-50',
      name: 'LNG Storage, Boil-off & Send-out',
      order: 5,
      notes: [
        'LNG storage T-5001/5002 at 1.15 barg, -161.5 degC; full-containment design.',
        'BOG compressor C-5001 returns boil-off gas and end-flash vapor to fuel gas header.',
        'Submerged send-out pumps P-5001/5002 feed open-rack seawater vaporizer E-5001.',
        'High-pressure gas exported via fiscal metering skid M-5001 to BL-5000 pipeline.'
      ],
      equipment: [
        eq(
          'V-5001',
          'knockout_drum',
          'Flare knockout drum',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq('F-5001', 'flare', 'Elevated relief flare', { left: [['N1', 0]], bottom: [['N2', 0]] }, ['N1', 'N2'], [], []),
        eq(
          'T-5001',
          'storage_tank',
          'LNG storage tank (full containment, 160 000 m3)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        ),
        eq(
          'T-5002',
          'storage_tank',
          'LNG storage tank (full containment, 160 000 m3)',
          { left: [['N1', 0]], right: [['N2', 0]], top: [['N3', 0]] },
          ['N1'],
          ['N2'],
          ['N3']
        ),
        eq(
          'C-5001',
          'compressor',
          'Boil-off gas compressor',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'P-5001',
          'pump',
          'LNG send-out primary pump',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq('P-5002', 'pump', 'LNG send-out spare pump', { left: [['N1', 0]], right: [['N2', 0]] }, ['N1'], ['N2'], []),
        eq(
          'E-5001',
          'heat_exchanger',
          'LNG vaporizer (open-rack seawater)',
          { left: [['N1', 0]], right: [['N2', 0]], bottom: [['N3', 0]] },
          ['N1', 'N3'],
          ['N2'],
          []
        ),
        eq(
          'M-5001',
          'meter_skid',
          'LNG export custody transfer metering',
          { left: [['N1', 0]], right: [['N2', 0]] },
          ['N1'],
          ['N2'],
          []
        ),
        eq(
          'BL-5000',
          'battery_limit',
          'Natural gas export to pipeline grid',
          { left: [['N1', 0]] },
          ['N1'],
          [],
          [],
          { toUnit: 'GAS GRID', toDwg: 'PL-EXP-001', streamNumber: 508, w: 32, h: 14, targetSheetIndex: 4 }
        ),
        eq(
          'BL-5001',
          'battery_limit',
          'BOG fuel gas to turbine power complex',
          { left: [['N1', 0]] },
          ['N1'],
          [],
          [],
          { toUnit: 'FUEL GAS HDR', toDwg: 'FG-HDR-001', streamNumber: 512, w: 32, h: 14, targetSheetIndex: 4 }
        ),
        eq(
          'BL-5002',
          'battery_limit',
          'Seawater supply from cooling intake',
          { right: [['N1', 0]] },
          [],
          ['N1'],
          [],
          { fromUnit: 'SEAWATER', fromDwg: 'SW-UTL-001', streamNumber: 514, w: 32, h: 14, targetSheetIndex: 4 }
        )
      ]
    }
  ];

  /* Lines with ISO 10628 stream numbers, design pressures, temperatures, and flows */
  const lines = [
    line(
      'L-1010-24-CS-600-A1F',
      { tag: 'BL-1000', nozzle: 'N1' },
      { tag: 'V-1001', nozzle: 'N1' },
      24,
      'Feed gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 101,
        operatingPressureBarg: 60.0,
        operatingTemperatureC: 35.0,
        flowRateTH: 320.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1011-16-CS-600-A1F',
      { tag: 'V-1001', nozzle: 'N2' },
      { tag: 'F-1001', nozzle: 'N1' },
      16,
      'Feed gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 102,
        operatingPressureBarg: 59.5,
        operatingTemperatureC: 34.8,
        flowRateTH: 315.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1012-16-CS-600-A1F',
      { tag: 'F-1001', nozzle: 'N2' },
      { tag: 'M-1001', nozzle: 'N1' },
      16,
      'Feed gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 103,
        operatingPressureBarg: 59.0,
        operatingTemperatureC: 34.5,
        flowRateTH: 315.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1013-16-CS-600-A1F',
      { tag: 'M-1001', nozzle: 'N2' },
      { tag: 'T-2001', nozzle: 'N1' },
      16,
      'Feed gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 104,
        operatingPressureBarg: 58.5,
        operatingTemperatureC: 35.0,
        flowRateTH: 315.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1014-4-CS-300-A1F',
      { tag: 'V-1001', nozzle: 'N4' },
      { tag: 'V-5001', nozzle: 'N1' },
      4,
      'Condensate',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 105,
        operatingPressureBarg: 5.0,
        operatingTemperatureC: 35.0,
        flowRateTH: 5.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1020-8-CS-300-A1F',
      { tag: 'T-2002', nozzle: 'N3' },
      { tag: 'V-2001', nozzle: 'N1' },
      8,
      'Acid gas',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 201,
        operatingPressureBarg: 1.4,
        operatingTemperatureC: 48.0,
        flowRateTH: 12.5,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1021-8-CS-300-A1F',
      { tag: 'V-2001', nozzle: 'N2' },
      { tag: 'F-5001', nozzle: 'N2' },
      8,
      'Acid gas',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 202,
        operatingPressureBarg: 0.8,
        operatingTemperatureC: 40.0,
        flowRateTH: 12.5,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1022-6-CS-300-A1F',
      { tag: 'T-2001', nozzle: 'N4' },
      { tag: 'P-2001', nozzle: 'N1' },
      6,
      'Amine',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 203,
        operatingPressureBarg: 58.0,
        operatingTemperatureC: 52.0,
        flowRateTH: 180.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1023-6-CS-300-A1F',
      { tag: 'T-2001', nozzle: 'N4' },
      { tag: 'P-2002', nozzle: 'N1' },
      6,
      'Amine',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 204,
        operatingPressureBarg: 58.0,
        operatingTemperatureC: 52.0,
        flowRateTH: 0.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1024-6-CS-300-A1F',
      { tag: 'P-2001', nozzle: 'N2' },
      { tag: 'E-2001', nozzle: 'N1' },
      6,
      'Amine',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 205,
        operatingPressureBarg: 62.0,
        operatingTemperatureC: 53.0,
        flowRateTH: 180.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1028-6-CS-300-A1F',
      { tag: 'P-2002', nozzle: 'N2' },
      { tag: 'E-2001', nozzle: 'N1' },
      6,
      'Amine (standby)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 209,
        operatingPressureBarg: 62.0,
        operatingTemperatureC: 53.0,
        flowRateTH: 0.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1025-6-CS-300-A1F',
      { tag: 'E-2001', nozzle: 'N2' },
      { tag: 'T-2002', nozzle: 'N1' },
      6,
      'Amine',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 206,
        operatingPressureBarg: 3.0,
        operatingTemperatureC: 98.0,
        flowRateTH: 180.0,
        vaporFraction: 0.05
      }
    ),
    line(
      'L-1026-6-CS-300-A1F',
      { tag: 'T-2002', nozzle: 'N4' },
      { tag: 'E-2001', nozzle: 'N4' },
      6,
      'Lean amine (hot)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 207,
        operatingPressureBarg: 61.0,
        operatingTemperatureC: 125.0,
        flowRateTH: 167.5,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1027-6-CS-300-A1F',
      { tag: 'E-2001', nozzle: 'N3' },
      { tag: 'T-2001', nozzle: 'N2' },
      6,
      'Lean amine (cooled)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 208,
        operatingPressureBarg: 58.5,
        operatingTemperatureC: 45.0,
        flowRateTH: 167.5,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1030-16-CS-600-A1F',
      { tag: 'T-2001', nozzle: 'N3' },
      { tag: 'T-3001', nozzle: 'N1' },
      16,
      'Sweet gas',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 301,
        operatingPressureBarg: 57.5,
        operatingTemperatureC: 38.0,
        flowRateTH: 302.5,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1031-6-CS-300-A1F',
      { tag: 'T-3001', nozzle: 'N4' },
      { tag: 'P-3001', nozzle: 'N1' },
      6,
      'Glycol',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 302,
        operatingPressureBarg: 57.0,
        operatingTemperatureC: 40.0,
        flowRateTH: 15.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1032-6-CS-300-A1F',
      { tag: 'T-3001', nozzle: 'N4' },
      { tag: 'P-3002', nozzle: 'N1' },
      6,
      'Glycol',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 303,
        operatingPressureBarg: 57.0,
        operatingTemperatureC: 40.0,
        flowRateTH: 0.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1033-6-CS-300-A1F',
      { tag: 'P-3001', nozzle: 'N2' },
      { tag: 'E-3001', nozzle: 'N1' },
      6,
      'Glycol',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 304,
        operatingPressureBarg: 60.0,
        operatingTemperatureC: 41.0,
        flowRateTH: 15.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1037-6-CS-300-A1F',
      { tag: 'P-3002', nozzle: 'N2' },
      { tag: 'E-3001', nozzle: 'N1' },
      6,
      'Glycol (standby)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 308,
        operatingPressureBarg: 60.0,
        operatingTemperatureC: 41.0,
        flowRateTH: 0.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1034-6-CS-300-A1F',
      { tag: 'E-3001', nozzle: 'N2' },
      { tag: 'T-3002', nozzle: 'N1' },
      6,
      'Glycol',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 305,
        operatingPressureBarg: 1.5,
        operatingTemperatureC: 110.0,
        flowRateTH: 15.0,
        vaporFraction: 0.02
      }
    ),
    line(
      'L-1035-6-CS-300-A1F',
      { tag: 'T-3002', nozzle: 'N4' },
      { tag: 'E-3001', nozzle: 'N3' },
      6,
      'Lean glycol (hot)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 306,
        operatingPressureBarg: 59.0,
        operatingTemperatureC: 204.0,
        flowRateTH: 14.2,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1036-6-CS-300-A1F',
      { tag: 'E-3001', nozzle: 'N4' },
      { tag: 'T-3001', nozzle: 'N2' },
      6,
      'Lean glycol (cooled)',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 307,
        operatingPressureBarg: 57.5,
        operatingTemperatureC: 43.0,
        flowRateTH: 14.2,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1038-4-CS-150-A1F',
      { tag: 'T-3002', nozzle: 'N3' },
      { tag: 'V-5001', nozzle: 'N1' },
      4,
      'TEG regen vent',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 309,
        operatingPressureBarg: 0.5,
        operatingTemperatureC: 102.0,
        flowRateTH: 0.8,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1040-14-SS-600-A1F',
      { tag: 'T-3001', nozzle: 'N3' },
      { tag: 'E-4001', nozzle: 'N1' },
      14,
      'Dry gas',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 401,
        operatingPressureBarg: 56.5,
        operatingTemperatureC: 30.0,
        flowRateTH: 301.7,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1041-14-SS-600-A1F',
      { tag: 'E-4001', nozzle: 'N2' },
      { tag: 'V-4001', nozzle: 'N1' },
      14,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 402,
        operatingPressureBarg: 52.0,
        operatingTemperatureC: -155.0,
        flowRateTH: 301.7,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1042-12-CS-600-A1F',
      { tag: 'C-4001', nozzle: 'N2' },
      { tag: 'A-4001', nozzle: 'N1' },
      12,
      'Propane',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 403,
        operatingPressureBarg: 18.0,
        operatingTemperatureC: 85.0,
        flowRateTH: 220.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1043-12-CS-600-A1F',
      { tag: 'A-4001', nozzle: 'N2' },
      { tag: 'E-4001', nozzle: 'N3' },
      12,
      'Propane',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 404,
        operatingPressureBarg: 16.5,
        operatingTemperatureC: 40.0,
        flowRateTH: 220.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1048-12-CS-600-A1F',
      { tag: 'E-4001', nozzle: 'N4' },
      { tag: 'C-4001', nozzle: 'N1' },
      12,
      'Propane return',
      'CS',
      '600',
      'A1F',
      {
        streamNumber: 409,
        operatingPressureBarg: 1.5,
        operatingTemperatureC: -35.0,
        flowRateTH: 220.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1044-10-SS-600-A1F',
      { tag: 'C-4002', nozzle: 'N2' },
      { tag: 'A-4002', nozzle: 'N1' },
      10,
      'Mixed refrigerant',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 405,
        operatingPressureBarg: 22.0,
        operatingTemperatureC: 92.0,
        flowRateTH: 195.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1047-10-SS-600-A1F',
      { tag: 'A-4002', nozzle: 'N2' },
      { tag: 'C-4003', nozzle: 'N1' },
      10,
      'Mixed refrigerant',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 408,
        operatingPressureBarg: 21.0,
        operatingTemperatureC: 38.0,
        flowRateTH: 195.0,
        vaporFraction: 0.85
      }
    ),
    line(
      'L-1049-10-SS-600-A1F',
      { tag: 'C-4003', nozzle: 'N2' },
      { tag: 'E-4001', nozzle: 'N5' },
      10,
      'HP Mixed Refrig',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 410,
        operatingPressureBarg: 48.0,
        operatingTemperatureC: 85.0,
        flowRateTH: 195.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1045-10-SS-600-A1F',
      { tag: 'E-4001', nozzle: 'N6' },
      { tag: 'V-4002', nozzle: 'N1' },
      10,
      'LP Mixed Refrig',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 406,
        operatingPressureBarg: 4.5,
        operatingTemperatureC: -32.0,
        flowRateTH: 195.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1046-10-SS-600-A1F',
      { tag: 'V-4002', nozzle: 'N2' },
      { tag: 'C-4002', nozzle: 'N1' },
      10,
      'MR suction vapor',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 407,
        operatingPressureBarg: 4.2,
        operatingTemperatureC: -34.0,
        flowRateTH: 195.0,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1050-16-SS-600-A1F',
      { tag: 'V-4001', nozzle: 'N2' },
      { tag: 'T-5001', nozzle: 'N1' },
      16,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 501,
        operatingPressureBarg: 1.15,
        operatingTemperatureC: -161.5,
        flowRateTH: 143.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1051-16-SS-600-A1F',
      { tag: 'V-4001', nozzle: 'N2' },
      { tag: 'T-5002', nozzle: 'N1' },
      16,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 502,
        operatingPressureBarg: 1.15,
        operatingTemperatureC: -161.5,
        flowRateTH: 143.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1058-6-SS-300-A1F',
      { tag: 'V-4001', nozzle: 'N3' },
      { tag: 'C-5001', nozzle: 'N1' },
      6,
      'End-flash gas',
      'SS',
      '300',
      'A1F',
      {
        streamNumber: 509,
        operatingPressureBarg: 1.1,
        operatingTemperatureC: -158.0,
        flowRateTH: 15.7,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1052-4-CS-150-A1F',
      { tag: 'T-5001', nozzle: 'N3' },
      { tag: 'C-5001', nozzle: 'N1' },
      4,
      'Boil-off gas',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 503,
        operatingPressureBarg: 1.05,
        operatingTemperatureC: -140.0,
        flowRateTH: 4.8,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1062-4-CS-150-A1F',
      { tag: 'T-5002', nozzle: 'N3' },
      { tag: 'C-5001', nozzle: 'N1' },
      4,
      'Tank 2 BOG',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 513,
        operatingPressureBarg: 1.05,
        operatingTemperatureC: -140.0,
        flowRateTH: 4.8,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1061-6-CS-300-A1F',
      { tag: 'C-5001', nozzle: 'N2' },
      { tag: 'BL-5001', nozzle: 'N1' },
      6,
      'Compressed BOG',
      'CS',
      '300',
      'A1F',
      {
        streamNumber: 512,
        operatingPressureBarg: 8.5,
        operatingTemperatureC: 35.0,
        flowRateTH: 25.3,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1060-10-CS-150-A1F',
      { tag: 'V-5001', nozzle: 'N2' },
      { tag: 'F-5001', nozzle: 'N1' },
      10,
      'Flare header',
      'CS',
      '150',
      'A1F',
      {
        streamNumber: 511,
        operatingPressureBarg: 0.4,
        operatingTemperatureC: 38.0,
        flowRateTH: 0.8,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1053-16-SS-600-A1F',
      { tag: 'T-5001', nozzle: 'N2' },
      { tag: 'P-5001', nozzle: 'N1' },
      16,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 504,
        operatingPressureBarg: 1.2,
        operatingTemperatureC: -161.0,
        flowRateTH: 138.2,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1054-16-SS-600-A1F',
      { tag: 'T-5002', nozzle: 'N2' },
      { tag: 'P-5002', nozzle: 'N1' },
      16,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 505,
        operatingPressureBarg: 1.2,
        operatingTemperatureC: -161.0,
        flowRateTH: 138.2,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1055-16-SS-600-A1F',
      { tag: 'P-5001', nozzle: 'N2' },
      { tag: 'E-5001', nozzle: 'N1' },
      16,
      'LNG',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 506,
        operatingPressureBarg: 75.0,
        operatingTemperatureC: -159.5,
        flowRateTH: 276.4,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1059-16-SS-600-A1F',
      { tag: 'P-5002', nozzle: 'N2' },
      { tag: 'E-5001', nozzle: 'N1' },
      16,
      'LNG (standby)',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 510,
        operatingPressureBarg: 75.0,
        operatingTemperatureC: -159.5,
        flowRateTH: 0.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1063-18-CS-150-N',
      { tag: 'BL-5002', nozzle: 'N1' },
      { tag: 'E-5001', nozzle: 'N3' },
      18,
      'Seawater heating',
      'CS',
      '150',
      'N',
      {
        streamNumber: 514,
        operatingPressureBarg: 4.0,
        operatingTemperatureC: 22.0,
        flowRateTH: 4200.0,
        vaporFraction: 0.0
      }
    ),
    line(
      'L-1056-16-SS-600-A1F',
      { tag: 'E-5001', nozzle: 'N2' },
      { tag: 'M-5001', nozzle: 'N1' },
      16,
      'Natural gas',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 507,
        operatingPressureBarg: 72.0,
        operatingTemperatureC: 15.0,
        flowRateTH: 276.4,
        vaporFraction: 1.0
      }
    ),
    line(
      'L-1057-16-SS-600-A1F',
      { tag: 'M-5001', nozzle: 'N2' },
      { tag: 'BL-5000', nozzle: 'N1' },
      16,
      'Natural gas',
      'SS',
      '600',
      'A1F',
      {
        streamNumber: 508,
        operatingPressureBarg: 70.0,
        operatingTemperatureC: 15.0,
        flowRateTH: 276.4,
        vaporFraction: 1.0
      }
    )
  ];

  /* Instruments (ISA-5.1 tags) */
  const instruments = [
    {
      tag: 'FIC-1001',
      loopId: 'FIC-1001',
      firstLetter: 'F',
      modifier: 'IC',
      description: 'Feed gas flow control to amine absorber',
      location: 'dcs',
      connectedTo: { tag: 'T-2001' }
    },
    {
      tag: 'PIC-1001',
      loopId: 'PIC-1001',
      firstLetter: 'P',
      modifier: 'IC',
      description: 'Inlet separator pressure control',
      location: 'dcs',
      connectedTo: { tag: 'V-1001' }
    },
    {
      tag: 'LIC-1001',
      loopId: 'LIC-1001',
      firstLetter: 'L',
      modifier: 'IC',
      description: 'Inlet separator level control',
      location: 'dcs',
      connectedTo: { tag: 'V-1001' }
    },
    {
      tag: 'TIC-1001',
      loopId: 'TIC-1001',
      firstLetter: 'T',
      modifier: 'IC',
      description: 'Feed pre-heat temperature control',
      location: 'dcs',
      connectedTo: { tag: 'E-2001' }
    },
    {
      tag: 'FIC-2001',
      loopId: 'FIC-2001',
      firstLetter: 'F',
      modifier: 'IC',
      description: 'Lean amine circulation flow control',
      location: 'dcs',
      connectedTo: { tag: 'P-2001' }
    },
    {
      tag: 'LIC-2001',
      loopId: 'LIC-2001',
      firstLetter: 'L',
      modifier: 'IC',
      description: 'Amine regenerator reboiler level control',
      location: 'dcs',
      connectedTo: { tag: 'T-2002' }
    },
    {
      tag: 'TIC-2001',
      loopId: 'TIC-2001',
      firstLetter: 'T',
      modifier: 'IC',
      description: 'Regenerator overhead temperature control',
      location: 'dcs',
      connectedTo: { tag: 'T-2002' }
    },
    {
      tag: 'FIC-3001',
      loopId: 'FIC-3001',
      firstLetter: 'F',
      modifier: 'IC',
      description: 'Glycol circulation flow control',
      location: 'dcs',
      connectedTo: { tag: 'P-3001' }
    },
    {
      tag: 'TIC-3001',
      loopId: 'TIC-3001',
      firstLetter: 'T',
      modifier: 'IC',
      description: 'Glycol regenerator temperature control',
      location: 'dcs',
      connectedTo: { tag: 'T-3002' }
    },
    {
      tag: 'PIC-4001',
      loopId: 'PIC-4001',
      firstLetter: 'P',
      modifier: 'IC',
      description: 'MR compressor suction pressure control',
      location: 'dcs',
      connectedTo: { tag: 'V-4002' }
    },
    {
      tag: 'TIC-4001',
      loopId: 'TIC-4001',
      firstLetter: 'T',
      modifier: 'IC',
      description: 'MCHE LNG outlet temperature control',
      location: 'dcs',
      connectedTo: { tag: 'E-4001' }
    },
    {
      tag: 'PIC-4002',
      loopId: 'PIC-4002',
      firstLetter: 'P',
      modifier: 'IC',
      description: 'LNG flash drum pressure control',
      location: 'dcs',
      connectedTo: { tag: 'V-4001' }
    },
    {
      tag: 'LIC-4001',
      loopId: 'LIC-4001',
      firstLetter: 'L',
      modifier: 'IC',
      description: 'LNG flash drum liquid level control',
      location: 'dcs',
      connectedTo: { tag: 'V-4001' }
    },
    {
      tag: 'PIC-5001',
      loopId: 'PIC-5001',
      firstLetter: 'P',
      modifier: 'IC',
      description: 'LNG tank 1 pressure control (BOG suction)',
      location: 'dcs',
      connectedTo: { tag: 'T-5001' }
    },
    {
      tag: 'LIC-5001',
      loopId: 'LIC-5001',
      firstLetter: 'L',
      modifier: 'IC',
      description: 'LNG tank 1 level monitoring',
      location: 'dcs',
      connectedTo: { tag: 'T-5001' }
    },
    {
      tag: 'LIC-5002',
      loopId: 'LIC-5002',
      firstLetter: 'L',
      modifier: 'IC',
      description: 'LNG tank 2 level monitoring',
      location: 'dcs',
      connectedTo: { tag: 'T-5002' }
    },
    {
      tag: 'FIC-5001',
      loopId: 'FIC-5001',
      firstLetter: 'F',
      modifier: 'IC',
      description: 'LNG send-out flow control',
      location: 'dcs',
      connectedTo: { tag: 'P-5001' }
    },
    {
      tag: 'TIC-5001',
      loopId: 'TIC-5001',
      firstLetter: 'T',
      modifier: 'IC',
      description: 'LNG vaporizer outlet gas temperature control',
      location: 'dcs',
      connectedTo: { tag: 'E-5001' }
    },
    {
      tag: 'PIC-5002',
      loopId: 'PIC-5002',
      firstLetter: 'P',
      modifier: 'IC',
      description: 'Export gas pipeline pressure control',
      location: 'dcs',
      connectedTo: { tag: 'M-5001' }
    }
  ];

  /* Valves */
  const valves = [
    { tag: 'XV-1001', type: 'xv', actuator: 'solenoid', lineNumber: 'L-1010-24-CS-600-A1F', sizeIn: 24 },
    { tag: 'PCV-1001', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1011-16-CS-600-A1F', sizeIn: 16 },
    { tag: 'FCV-1013', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1013-16-CS-600-A1F', sizeIn: 16 },
    { tag: 'LCV-1014', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1014-4-CS-300-A1F', sizeIn: 4 },
    { tag: 'PCV-1020', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1020-8-CS-300-A1F', sizeIn: 8 },
    { tag: 'FCV-1024', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1024-6-CS-300-A1F', sizeIn: 6 },
    { tag: 'TCV-1026', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1027-6-CS-300-A1F', sizeIn: 6 },
    { tag: 'FCV-1033', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1033-6-CS-300-A1F', sizeIn: 6 },
    { tag: 'TCV-1035', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1036-6-CS-300-A1F', sizeIn: 6 },
    { tag: 'JTV-1041', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1041-14-SS-600-A1F', sizeIn: 14 },
    { tag: 'PCV-1042', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1042-12-CS-600-A1F', sizeIn: 12 },
    { tag: 'PCV-1044', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1044-10-SS-600-A1F', sizeIn: 10 },
    { tag: 'LCV-1050', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1050-16-SS-600-A1F', sizeIn: 16 },
    { tag: 'LCV-1051', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1051-16-SS-600-A1F', sizeIn: 16 },
    { tag: 'PCV-1052', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1052-4-CS-150-A1F', sizeIn: 4 },
    { tag: 'FCV-1055', type: 'control', actuator: 'pneumatic-fc', lineNumber: 'L-1055-16-SS-600-A1F', sizeIn: 16 },
    { tag: 'PCV-1057', type: 'control', actuator: 'pneumatic-fo', lineNumber: 'L-1057-16-SS-600-A1F', sizeIn: 16 },
    {
      tag: 'PSV-1001',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1010-24-CS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 75.0
    },
    {
      tag: 'PSV-1002',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1012-16-CS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 72.0
    },
    {
      tag: 'PSV-2001',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1020-8-CS-300-A1F',
      sizeIn: 3,
      setPressureBarg: 72.0
    },
    {
      tag: 'PSV-2002',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1030-16-CS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 68.0
    },
    {
      tag: 'PSV-3001',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1040-14-SS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 68.0
    },
    {
      tag: 'PSV-3002',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1038-4-CS-150-A1F',
      sizeIn: 3,
      setPressureBarg: 5.0
    },
    {
      tag: 'PSV-4001',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1058-6-SS-300-A1F',
      sizeIn: 3,
      setPressureBarg: 6.0
    },
    {
      tag: 'PSV-4002',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1046-10-SS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 15.0
    },
    {
      tag: 'PSV-5001',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1053-16-SS-600-A1F',
      sizeIn: 4,
      setPressureBarg: 1.5
    },
    {
      tag: 'PSV-5002',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1062-4-CS-150-A1F',
      sizeIn: 3,
      setPressureBarg: 1.5
    },
    {
      tag: 'PSV-5003',
      type: 'psv',
      actuator: 'spring',
      lineNumber: 'L-1060-10-CS-150-A1F',
      sizeIn: 4,
      setPressureBarg: 6.0
    }
  ];

  /* Control loops */
  const controlLoops = [
    {
      loopTag: 'FIC-1001',
      sensorTag: 'FIC-1001',
      controllerTag: 'FIC-1001',
      finalElementTag: 'FCV-1013',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-1001',
      sensorTag: 'PIC-1001',
      controllerTag: 'PIC-1001',
      finalElementTag: 'PCV-1001',
      type: 'feedback'
    },
    {
      loopTag: 'LIC-1001',
      sensorTag: 'LIC-1001',
      controllerTag: 'LIC-1001',
      finalElementTag: 'LCV-1014',
      type: 'feedback'
    },
    {
      loopTag: 'FIC-2001',
      sensorTag: 'FIC-2001',
      controllerTag: 'FIC-2001',
      finalElementTag: 'FCV-1024',
      type: 'feedback'
    },
    {
      loopTag: 'TIC-2001',
      sensorTag: 'TIC-2001',
      controllerTag: 'TIC-2001',
      finalElementTag: 'TCV-1026',
      type: 'feedback'
    },
    {
      loopTag: 'FIC-3001',
      sensorTag: 'FIC-3001',
      controllerTag: 'FIC-3001',
      finalElementTag: 'FCV-1033',
      type: 'feedback'
    },
    {
      loopTag: 'TIC-3001',
      sensorTag: 'TIC-3001',
      controllerTag: 'TIC-3001',
      finalElementTag: 'TCV-1035',
      type: 'feedback'
    },
    {
      loopTag: 'TIC-4001',
      sensorTag: 'TIC-4001',
      controllerTag: 'TIC-4001',
      finalElementTag: 'JTV-1041',
      type: 'feedback'
    },
    {
      loopTag: 'PIC-5001',
      sensorTag: 'PIC-5001',
      controllerTag: 'PIC-5001',
      finalElementTag: 'PCV-1052',
      type: 'feedback'
    },
    {
      loopTag: 'FIC-5001',
      sensorTag: 'FIC-5001',
      controllerTag: 'FIC-5001',
      finalElementTag: 'FCV-1055',
      type: 'feedback'
    }
  ];

  return {
    project: {
      name: 'LNG Receiving & Liquefaction Facility',
      number: 'PID-LNG-2026-001',
      client: 'Global Clean Energy Terminals',
      location: 'Cryogenic Liquefaction Train 1',
      revision: '0',
      date: '2026-11-03',
      drawnBy: 'OmniEng PIDEngine',
      checkedBy: 'Tier-1 Engineering Verification',
      approvedBy: 'Process Engineering Lead'
    },
    areas,
    lines,
    instruments,
    valves,
    controlLoops,
    options: { padInches: 0.25, gridMm: 10, showGrid: true }
  };
}

/* ============================ Config normalization ======================= */

function normalizeConfig(config) {
  const src = config && typeof config === 'object' ? config : {};
  const project = Object.assign(
    {
      name: 'Untitled Project',
      number: 'PID-0000',
      client: '',
      location: '',
      revision: '0',
      date: '',
      drawnBy: '',
      checkedBy: '',
      approvedBy: ''
    },
    src.project || {}
  );
  const areas = Array.isArray(src.areas) ? src.areas.slice() : [];
  const lines = Array.isArray(src.lines) ? src.lines.slice() : [];
  const instruments = Array.isArray(src.instruments) ? src.instruments.slice() : [];
  const valves = Array.isArray(src.valves) ? src.valves.slice() : [];
  const controlLoops = Array.isArray(src.controlLoops) ? src.controlLoops.slice() : [];
  const options = Object.assign({ padInches: 0.25, gridMm: 10, showGrid: true }, src.options || {});
  return { project, areas, lines, instruments, valves, controlLoops, options };
}

/* ================================ Validation ============================ */

function validateConfig(cfg) {
  const errors = [];
  const warnings = [];

  const sortedAreas = cfg.areas
    .map((a, i) => ({ area: a, seq: i }))
    .sort((a, b) => (a.area.order || a.seq) - (b.area.order || b.seq))
    .map((x) => x.area);

  if (sortedAreas.length === 0) {
    errors.push('Config must define at least one area');
  }

  const equipList = [];
  for (const area of sortedAreas) {
    if (!Array.isArray(area.equipment)) {
      errors.push(`Area ${area.id || '?'} has no equipment array`);
      continue;
    }
    for (const eqObj of area.equipment) {
      equipList.push({ eq: eqObj, area });
    }
  }

  const eqByTag = new Map();
  const eqTags = new Set();
  for (const { eq, area } of equipList) {
    const tag = eq.tag;
    if (!tag || typeof tag !== 'string') {
      errors.push(`Equipment in area ${area.id || '?'} is missing a tag`);
      continue;
    }
    if (eqTags.has(tag)) {
      errors.push(`Duplicate equipment tag "${tag}" defined in area ${area.id || '?'}`);
    } else {
      eqTags.add(tag);
      eqByTag.set(tag, { eq, area });
    }
    if (!EQUIP_TYPES.has(eq.type)) {
      errors.push(`Unsupported equipment type "${eq.type}" for tag "${tag}"`);
    }
    const x = eq.x;
    const y = eq.y;
    if (typeof x === 'number' && !Number.isFinite(x)) {
      errors.push(`Equipment ${tag}: non-finite coordinate x=${x}`);
    }
    if (typeof y === 'number' && !Number.isFinite(y)) {
      errors.push(`Equipment ${tag}: non-finite coordinate y=${y}`);
    }
    if (typeof x === 'number' && x < 0) {
      errors.push(`Equipment ${tag}: negative coordinate x=${x}`);
    }
    if (typeof y === 'number' && y < 0) {
      errors.push(`Equipment ${tag}: negative coordinate y=${y}`);
    }
    const nozzleIds = new Set((eq.nozzles || []).map((n) => n.id));
    for (const ref of [].concat(eq.inletNozzles || [], eq.outletNozzles || [], eq.ventNozzles || [])) {
      if (ref && !nozzleIds.has(ref)) {
        errors.push(`Equipment ${tag}: reference to undefined nozzle "${ref}" in inlet/outlet/vent lists`);
      }
    }
  }

  const lineNumbers = new Set();
  const lineByNumber = new Map();
  for (const ln of cfg.lines) {
    const num = ln.lineNumber;
    if (!num || typeof num !== 'string') {
      errors.push('Line entry is missing lineNumber');
      continue;
    }
    if (lineNumbers.has(num)) {
      errors.push(`Duplicate line number "${num}"`);
    } else {
      lineNumbers.add(num);
      lineByNumber.set(num, ln);
    }
    if (!LINE_RE.test(num)) {
      errors.push(`Line "${num}" does not match the ISA line number pattern (e.g. L-1010-12-CS-150-A1F)`);
    }
    if (ln.sizeIn === undefined || ln.sizeIn === null) {
      errors.push(`Line ${num}: missing sizeIn`);
    }
    if (!ln.material) {
      errors.push(`Line ${num}: missing material`);
    }
    if (!ln.class) {
      errors.push(`Line ${num}: missing class`);
    }
    const fromTag = ln.from && ln.from.tag;
    const toTag = ln.to && ln.to.tag;
    if (!fromTag) {
      errors.push(`Line ${num}: missing "from" endpoint tag`);
    } else if (!eqByTag.has(fromTag)) {
      errors.push(`Line ${num}: endpoint references nonexistent equipment tag "${fromTag}"`);
    } else {
      const nzId = ln.from.nozzle;
      const nozzleIds = new Set((eqByTag.get(fromTag).eq.nozzles || []).map((n) => n.id));
      if (nzId && !nozzleIds.has(nzId)) {
        errors.push(`Line ${num}: nozzle "${nzId}" does not exist on equipment "${fromTag}"`);
      }
    }
    if (!toTag) {
      errors.push(`Line ${num}: missing "to" endpoint tag`);
    } else if (!eqByTag.has(toTag)) {
      errors.push(`Line ${num}: endpoint references nonexistent equipment tag "${toTag}"`);
    } else {
      const nzId = ln.to.nozzle;
      const nozzleIds = new Set((eqByTag.get(toTag).eq.nozzles || []).map((n) => n.id));
      if (nzId && !nozzleIds.has(nzId)) {
        errors.push(`Line ${num}: nozzle "${nzId}" does not exist on equipment "${toTag}"`);
      }
    }
    if (HYDROCARBON_RE.test(String(ln.service || '')) && !ln.insulation) {
      warnings.push(`Line ${num}: hydrocarbon service has no insulation specified`);
    }
    if (typeof ln.sizeIn === 'number' && ln.sizeIn > 24) {
      warnings.push(`Line ${num}: size ${ln.sizeIn} in exceeds 24 in`);
    }
    if (ln.class && !VALID_CLASSES.has(String(ln.class))) {
      warnings.push(`Line ${num}: class "${ln.class}" is nonstandard (150/300/600/900)`);
    }
  }

  const instrumentTags = new Set();
  for (const ic of cfg.instruments) {
    const tag = ic.tag;
    if (!tag) {
      errors.push('Instrument entry is missing a tag');
      continue;
    }
    if (instrumentTags.has(tag)) {
      errors.push(`Duplicate instrument tag "${tag}"`);
    } else {
      instrumentTags.add(tag);
    }
    if (ic.location && !VALID_LOCATIONS.has(ic.location)) {
      warnings.push(`Instrument ${tag}: location "${ic.location}" is not standard (field/local/panel/dcs)`);
    }
    if (ic.connectedTo) {
      const pTag = ic.connectedTo.tag;
      if (!eqByTag.has(pTag)) {
        errors.push(`Instrument ${tag}: connectedTo references nonexistent equipment tag "${pTag}"`);
      } else {
        const nzId = ic.connectedTo.nozzle;
        const nozzleIds = new Set((eqByTag.get(pTag).eq.nozzles || []).map((n) => n.id));
        if (nzId && !nozzleIds.has(nzId)) {
          errors.push(`Instrument ${tag}: nozzle "${nzId}" does not exist on equipment "${pTag}"`);
        }
      }
    } else {
      warnings.push(`Instrument ${tag}: no connectedTo process connection defined`);
    }
  }

  const valveTags = new Set();
  const valveByTag = new Map();
  for (const v of cfg.valves) {
    const tag = v.tag;
    if (!tag) {
      errors.push('Valve entry is missing a tag');
      continue;
    }
    if (valveTags.has(tag)) {
      errors.push(`Duplicate valve tag "${tag}"`);
    } else {
      valveTags.add(tag);
      valveByTag.set(tag, v);
    }
    if (!VALVE_TYPES.has(v.type)) {
      errors.push(`Unsupported valve type "${v.type}" for tag "${tag}"`);
    }
    if (v.actuator && !ACTUATORS.has(v.actuator)) {
      warnings.push(`Valve ${tag}: actuator "${v.actuator}" is not a standard symbol`);
    }
    if (v.type === 'psv' && (v.setPressureBarg === undefined || v.setPressureBarg === null)) {
      errors.push(`Valve ${tag}: missing setPressureBarg (required for psv)`);
    }
    if (
      v.type === 'psv' &&
      typeof v.setPressureBarg === 'number' &&
      (!Number.isFinite(v.setPressureBarg) || v.setPressureBarg <= 0)
    ) {
      errors.push(`Valve ${tag}: setPressureBarg must be a positive finite number`);
    }
    if (!v.lineNumber || !lineByNumber.has(v.lineNumber)) {
      errors.push(`Valve ${tag}: references nonexistent line "${v.lineNumber || ''}"`);
    }
  }

  const loopTags = new Set();
  for (const lp of cfg.controlLoops) {
    const lt = lp.loopTag;
    if (!lt) {
      errors.push('Control loop entry is missing loopTag');
      continue;
    }
    if (loopTags.has(lt)) {
      errors.push(`Duplicate control loop tag "${lt}"`);
    } else {
      loopTags.add(lt);
    }
    for (const role of [
      ['sensorTag', 'sensor'],
      ['controllerTag', 'controller']
    ]) {
      const key = role[0];
      const label = role[1];
      if (!lp[key]) {
        errors.push(`Control loop ${lt}: missing ${label} tag`);
      } else if (!instrumentTags.has(lp[key])) {
        errors.push(`Control loop ${lt}: ${label} tag "${lp[key]}" does not exist`);
      }
    }
    if (!lp.finalElementTag) {
      errors.push(`Control loop ${lt}: missing final element tag`);
    } else if (!valveTags.has(lp.finalElementTag)) {
      errors.push(`Control loop ${lt}: final element tag "${lp.finalElementTag}" does not exist`);
    }
    if (lp.type && !['feedback', 'cascade', 'ratio'].includes(lp.type)) {
      warnings.push(`Control loop ${lt}: type "${lp.type}" is not a standard loop type`);
    }
  }

  if (cfg.project.revision !== '0') {
    warnings.push(`Project revision "${cfg.project.revision}" is not "0"`);
  }

  const psvCoveredTags = new Set();
  for (const v of cfg.valves) {
    if (v.type !== 'psv') continue;
    const ln = lineByNumber.get(v.lineNumber);
    if (!ln) continue;
    if (ln.from && ln.from.tag) psvCoveredTags.add(ln.from.tag);
    if (ln.to && ln.to.tag) psvCoveredTags.add(ln.to.tag);
  }

  const connectedNozzleKeys = new Set();
  for (const ln of cfg.lines) {
    if (ln.from && ln.from.tag && ln.from.nozzle) connectedNozzleKeys.add(`${ln.from.tag}:${ln.from.nozzle}`);
    if (ln.to && ln.to.tag && ln.to.nozzle) connectedNozzleKeys.add(`${ln.to.tag}:${ln.to.nozzle}`);
  }

  for (const { eq, area } of equipList) {
    if (VESSEL_LIKE.has(eq.type) && !psvCoveredTags.has(eq.tag)) {
      warnings.push(`Equipment ${eq.tag} (${area.id || '?'}): pressure vessel has no PSV relief device`);
    }
    for (const ventId of eq.ventNozzles || []) {
      if (!connectedNozzleKeys.has(`${eq.tag}:${ventId}`)) {
        warnings.push(`Equipment ${eq.tag}: vent nozzle ${ventId} is not connected`);
      }
    }
  }

  return { errors, warnings };
}

/* ================================= Layout ================================ */

function pickBubblePosition(nozzlePt, nzDir, prefDist, bounds, obsList, pipeSegs, valveBoxes, siblingInsts, nozzleZones) {
  const xMin = bounds.xMin;
  const xMax = bounds.xMax;
  const yMin = bounds.yMin;
  const yMax = bounds.yMax;
  const nx0 = nozzlePt[0];
  const ny0 = nozzlePt[1];
  const dxPref = nzDir[0] || 0;
  const dyPref = nzDir[1] || 0;

  let bestPos = [
    Math.max(xMin, Math.min(xMax, Math.round(nx0 + dxPref * prefDist))),
    Math.max(yMin, Math.min(yMax, Math.round(ny0 + dyPref * prefDist)))
  ];
  let bestScore = Infinity;
  const seen = new Set();

  const segHitsBubble = (seg, x1, y1, x2, y2) => {
    if (Math.abs(seg.y1 - seg.y2) <= ROUTE_EPS_MM) {
      const y = seg.y1;
      const dy = y < y1 ? y1 - y : y > y2 ? y - y2 : 0;
      if (dy >= 2.2) return false;
      const sLo = seg.x1 < seg.x2 ? seg.x1 : seg.x2;
      const sHi = seg.x1 < seg.x2 ? seg.x2 : seg.x1;
      const dx = sHi < x1 ? x1 - sHi : sLo > x2 ? sLo - x2 : 0;
      return dx * dx + dy * dy < 4.84;
    }
    if (Math.abs(seg.x1 - seg.x2) <= ROUTE_EPS_MM) {
      const x = seg.x1;
      const dx = x < x1 ? x1 - x : x > x2 ? x - x2 : 0;
      if (dx >= 2.2) return false;
      const sLo = seg.y1 < seg.y2 ? seg.y1 : seg.y2;
      const sHi = seg.y1 < seg.y2 ? seg.y2 : seg.y1;
      const dy = sHi < y1 ? y1 - sHi : sLo > y2 ? sLo - y2 : 0;
      return dx * dx + dy * dy < 4.84;
    }
    return false;
  };

  const evalCandidate = (rawX, rawY) => {
    const cx = Math.max(xMin, Math.min(xMax, Math.round(rawX)));
    const cy = Math.max(yMin, Math.min(yMax, Math.round(rawY)));
    const key = cx * 2048 + cy;
    if (seen.has(key)) return;
    seen.add(key);

    const x1 = cx - 5.2;
    const y1 = cy - 5.2;
    const x2 = cx + 5.2;
    const y2 = cy + 5.6;

    let hitsObs = false;
    for (let i = 0; i < obsList.length; i++) {
      const ob = obsList[i];
      if (x1 - 2.2 < ob.x2 && ob.x1 - 2.2 < x2 && y1 - 2.2 < ob.y2 && ob.y1 - 2.2 < y2) {
        hitsObs = true;
        break;
      }
    }
    let hitsPipe = false;
    for (let i = 0; i < pipeSegs.length; i++) {
      if (segHitsBubble(pipeSegs[i], x1, y1, x2, y2)) {
        hitsPipe = true;
        break;
      }
    }
    let hitsValve = false;
    for (let i = 0; i < valveBoxes.length; i++) {
      const vb = valveBoxes[i];
      if (x1 - 2.0 < vb.x2 && vb.x1 - 2.0 < x2 && y1 - 2.0 < vb.y2 && vb.y1 - 2.0 < y2) {
        hitsValve = true;
        break;
      }
    }
    let hitsInst = false;
    for (let i = 0; i < siblingInsts.length; i++) {
      const other = siblingInsts[i];
      if (Math.abs(other.x - cx) < 13 && Math.abs(other.y - cy) < 13) {
        hitsInst = true;
        break;
      }
    }
    let hitsZone = false;
    if (nozzleZones) {
      for (let i = 0; i < nozzleZones.length; i++) {
        const zn = nozzleZones[i];
        if (x1 - 0.5 < zn.x2 && zn.x1 - 0.5 < x2 && y1 - 0.5 < zn.y2 && zn.y1 - 0.5 < y2) {
          hitsZone = true;
          break;
        }
      }
    }
    const dist = Math.abs(cx - nx0) + Math.abs(cy - ny0);
    const wrongSide = (cx - nx0) * dxPref + (cy - ny0) * dyPref < -2 ? 120 : 0;
    const distErr = Math.abs(dist - prefDist);
    const score =
      (hitsObs ? 1e6 : 0) +
      (hitsPipe ? 5e5 : 0) +
      (hitsValve ? 2e5 : 0) +
      (hitsInst ? 3e5 : 0) +
      (hitsZone ? 5e3 : 0) +
      wrongSide +
      distErr * 1.5 +
      dist * 0.4;
    if (score < bestScore) {
      bestScore = score;
      bestPos = [cx, cy];
    }
  };

  // Phase 1: fast radial nozzle rings (~99 candidates).
  const stepList = [prefDist, 14, 18, 24, 30, 36, 44, 52, 62];
  const perpOffsets = [0, -12, 12, -20, 20, -28, 28, -38, 38, -48, 48];
  for (const d of stepList) {
    for (const p of perpOffsets) {
      evalCandidate(nx0 + dxPref * d + (dxPref === 0 ? p : 0), ny0 + dyPref * d + (dyPref === 0 ? p : 0));
    }
  }
  // Phase 2: bounded local grid ONLY when every primary ring slot collided.
  if (bestScore >= 1e5) {
    const gxLo = Math.max(xMin, Math.ceil((nx0 - 130) / 6) * 6);
    const gxHi = Math.min(xMax, nx0 + 130);
    const gyLo = Math.max(yMin, Math.ceil((ny0 - 100) / 6) * 6);
    const gyHi = Math.min(yMax, ny0 + 100);
    for (let gx = gxLo; gx <= gxHi; gx += 6) {
      for (let gy = gyLo; gy <= gyHi; gy += 6) {
        evalCandidate(gx, gy);
      }
    }
  }
  return bestPos;
}

function computeLayout(cfg) {
  const sortedAreas = cfg.areas
    .map((a, i) => ({ area: a, seq: i }))
    .sort((a, b) => (a.area.order || a.seq) - (b.area.order || b.seq))
    .map((x) => x.area);

  const padInches = Number(cfg.options.padInches) || 0.25;
  const plotLeft = MARGIN + padInches * 25.4;
  const plotRight = 808;
  const plotTop = PLOT_TOP;
  const plotBottom = PLOT_BOTTOM;

  const areaCount = Math.max(1, sortedAreas.length);
  const bandW = (plotRight - plotLeft) / areaCount;

  // Allocate band widths proportionally to column widths and density so wide
  // 2-column areas (such as LNG A-40/A-50 and OilGas A-50) keep >= 34 mm
  // internal aisle space for opposing NOZZLE_STUB clearances.
  const areaMetrics = sortedAreas.map((area) => {
    const list = Array.isArray(area.equipment) ? area.equipment : [];
    let numCols;
    if (areaCount === 1) {
      if (list.length <= 1) numCols = 1;
      else if (list.length === 2) numCols = 2;
      else if (list.length <= 6) numCols = 3;
      else if (list.length <= 16) numCols = 4;
      else numCols = 5;
    } else {
      numCols = list.length > 5 ? 2 : 1;
    }
    const itemsPerCol = Math.max(1, Math.ceil(list.length / numCols));
    const colCounts = new Array(numCols).fill(0);
    if (areaCount === 1 && numCols > 1) {
      const base = Math.floor(list.length / numCols);
      const rem = list.length % numCols;
      for (let c = 0; c < numCols; c++) colCounts[c] = base;
      // Distribute extra items starting from right-interior columns (preserving clean Col 0 and tank Col 1)
      const order = [];
      for (let c = numCols - 2; c >= 1; c--) order.push(c);
      order.push(0);
      if (numCols > 1) order.push(numCols - 1);
      for (let rIdx = 0; rIdx < rem; rIdx++) {
        colCounts[order[rIdx % order.length]]++;
      }
    } else {
      for (let idx = 0; idx < list.length; idx++) {
        const c = Math.min(numCols - 1, Math.floor(idx / itemsPerCol));
        colCounts[c]++;
      }
    }
    const colOfIndex = (idx) => {
      if (areaCount === 1 && numCols > 1) {
        let acc = 0;
        for (let c = 0; c < numCols; c++) {
          if (idx < acc + colCounts[c]) return { col: c, row: idx - acc };
          acc += colCounts[c];
        }
      }
      const col = Math.min(numCols - 1, Math.floor(idx / itemsPerCol));
      return { col, row: idx - col * itemsPerCol };
    };
    const colMaxWidths = new Array(numCols).fill(40);
    let maxW = 40;
    list.forEach((eqObj, idx) => {
      const w = TYPE_DIMS[eqObj.type] ? TYPE_DIMS[eqObj.type][0] : 40;
      if (w > maxW) maxW = w;
      const { col } = colOfIndex(idx);
      colMaxWidths[col] = Math.max(colMaxWidths[col], w);
    });
    const col0MaxW = colMaxWidths[0] || 40;
    const col1MaxW = colMaxWidths[1] || 0;
    const sumW = colMaxWidths.reduce((s, x) => s + x, 0);
    const weight = numCols >= 2 ? sumW + numCols * 47 : maxW + 64;
    return { numCols, itemsPerCol, colCounts, colOfIndex, col0MaxW, col1MaxW, colMaxWidths, weight };
  });
  const totalWeight = areaMetrics.reduce((acc, m) => acc + m.weight, 0) || 1;
  const bandRects = [];
  let curBandX = plotLeft;
  for (let ai = 0; ai < areaCount; ai++) {
    const w =
      ai === areaCount - 1
        ? plotRight - curBandX
        : ((plotRight - plotLeft) * areaMetrics[ai].weight) / totalWeight;
    bandRects.push({
      index: ai,
      areaId: (sortedAreas[ai] && sortedAreas[ai].id) || '',
      left: curBandX,
      right: curBandX + w,
      width: w
    });
    curBandX += w;
  }

  const topPsvTags = new Set();
  for (const v of cfg.valves || []) {
    if (v.type !== 'psv' || !v.lineNumber) continue;
    const ln = (cfg.lines || []).find((l) => l.lineNumber === v.lineNumber);
    if (ln && ln.from && ln.from.tag) topPsvTags.add(ln.from.tag);
  }

  const equip = [];
  const eqByTag = new Map();
  const bandIndexByTag = new Map();

  let eqIndex = 0;
  sortedAreas.forEach((area, ai) => {
    const band = bandRects[ai];
    const metrics = areaMetrics[ai];
    const list = Array.isArray(area.equipment) ? area.equipment : [];
    const numCols = metrics.numCols;
    const colCounts = metrics.colCounts;
    const colOfIndex = metrics.colOfIndex;
    const colMaxWidths = metrics.colMaxWidths;

    const colXs = [];
    if (numCols === 1) {
      const spare = Math.max(20, band.width - metrics.col0MaxW);
      colXs.push(band.left + spare * 0.44 + metrics.col0MaxW / 2);
    } else if (areaCount >= 2 && numCols === 2) {
      const spare = Math.max(24, band.width - (metrics.col0MaxW + metrics.col1MaxW));
      const gL = spare * 0.25;
      const gM = spare * 0.48;
      colXs.push(band.left + gL + metrics.col0MaxW / 2);
      colXs.push(band.left + gL + metrics.col0MaxW + gM + metrics.col1MaxW / 2);
    } else {
      const sumColW = colMaxWidths.reduce((s, x) => s + x, 0);
      const spare = Math.max(24 * (numCols + 1), band.width - sumColW);
      const denom = numCols + 0.1;
      const gEdge = (spare * 0.55) / denom;
      const gMid = spare / denom;
      let curColX = band.left + gEdge;
      for (let c = 0; c < numCols; c++) {
        colXs.push(curColX + colMaxWidths[c] / 2);
        curColX += colMaxWidths[c] + gMid;
      }
    }
    for (let c = 0; c < colXs.length; c++) {
      colXs[c] = Math.round(colXs[c] * 10) / 10;
    }

    const topMargin = 58;
    const bottomMargin = 50;
    const usableH = Math.max(80, plotBottom - plotTop - topMargin - bottomMargin);

    list.forEach((eqObj, localIndex) => {
      const w = TYPE_DIMS[eqObj.type] ? TYPE_DIMS[eqObj.type][0] : 40;
      const h = TYPE_DIMS[eqObj.type] ? TYPE_DIMS[eqObj.type][1] : 40;
      const { col, row } = colOfIndex(localIndex);
      const eqX = Math.round(colXs[col] * 10) / 10;
      const thisColCount = colCounts[col];

      let cy;
      if (col % 2 === 0) {
        if (thisColCount <= 1) {
          cy = (plotTop + plotBottom) / 2;
        } else if (areaCount === 1 && thisColCount === 2) {
          cy = plotTop + topMargin + (row === 0 ? 0.22 : 0.78) * usableH;
        } else {
          const step0 = usableH / (thisColCount - 1);
          cy = plotTop + topMargin + row * step0;
        }
      } else {
        // Stagger odd columns vertically relative to even columns so opposing nozzles avoid dead-level collisions.
        const stagger = Math.min(26, Math.round(usableH / 12));
        const yLo = plotTop + topMargin + stagger;
        const yHi = plotBottom - bottomMargin - (areaCount === 1 ? Math.round(stagger * 0.4) : 0);
        if (thisColCount <= 1) {
          cy = (yLo + yHi) / 2 + (areaCount === 1 ? 16 : 0);
        } else if (areaCount === 1 && thisColCount === 2) {
          cy = yLo + (row === 0 ? 0.25 : 0.78) * Math.max(60, yHi - yLo);
        } else {
          const step1 = Math.max(60, yHi - yLo) / (thisColCount - 1);
          cy = yLo + row * step1;
        }
      }
      // Keep tall symbols, top/bottom nozzle stubs (>= 14 mm), and annotations inside the plot box below the area header.
      const hasTopNozzle = Array.isArray(eqObj.nozzles) && eqObj.nozzles.some((nz) => nz.side === 'top');
      const hasBotNozzle = Array.isArray(eqObj.nozzles) && eqObj.nozzles.some((nz) => nz.side === 'bottom');
      const extraTop = Math.max(topPsvTags.has(eqObj.tag) ? 28 : 0, hasTopNozzle ? 14 : 0);
      const minCy = plotTop + 28 + extraTop + h / 2;
      const maxCy = plotBottom - (hasBotNozzle ? 24 : 16) - h / 2;
      cy = Math.max(minCy, Math.min(maxCy, Math.round(cy)));
      cy = Math.round(cy * 10) / 10;

      const nozzleMap = {};
      for (const nz of eqObj.nozzles || []) {
        nozzleMap[nz.id] = { side: nz.side, offset: nz.offset || 0 };
      }
      const entry = {
        index: eqIndex,
        tag: eqObj.tag,
        type: eqObj.type,
        category: getEquipmentCategory(eqObj.type),
        description: eqObj.description || '',
        area: area.id || '',
        cx: eqX,
        cy,
        w,
        h,
        nozzles: nozzleMap,
        inlets: (eqObj.inletNozzles || []).slice(),
        outlets: (eqObj.outletNozzles || []).slice(),
        vents: (eqObj.ventNozzles || []).slice(),
        isBoundary: !!eqObj.isBoundary || eqObj.type === 'battery_limit',
        toDwg: eqObj.toDwg,
        fromDwg: eqObj.fromDwg,
        toUnit: eqObj.toUnit,
        fromUnit: eqObj.fromUnit,
        continuation: eqObj.continuation,
        streamNumber: eqObj.streamNumber
      };
      const worldNozzles = {};
      for (const id of Object.keys(nozzleMap)) {
        worldNozzles[id] = nozzlePoint(entry, id);
      }
      entry.worldNozzles = worldNozzles;
      equip.push(entry);
      eqByTag.set(entry.tag, entry);
      if (!bandIndexByTag.has(entry.tag)) bandIndexByTag.set(entry.tag, ai);
      eqIndex += 1;
    });
  });

  /* ---------------- Placement solver: label-safe packing ------------------ */
  // Every equipment symbol, tag and caption claims its occupancy cells on a
  // 5 mm grid; items that would collide shift vertically to the nearest free lane.
  const occCells = new Set();
  const occFits = (x1, y1, x2, y2) => {
    const gx0 = Math.floor(x1 / 5);
    const gx1 = Math.ceil(x2 / 5) - 1;
    const gy0 = Math.floor(y1 / 5);
    const gy1 = Math.ceil(y2 / 5) - 1;
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        if (occCells.has(`${gx}:${gy}`)) return false;
      }
    }
    return true;
  };
  const occMark = (x1, y1, x2, y2) => {
    const gx0 = Math.floor(x1 / 5);
    const gx1 = Math.ceil(x2 / 5) - 1;
    const gy0 = Math.floor(y1 / 5);
    const gy1 = Math.ceil(y2 / 5) - 1;
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) occCells.add(`${gx}:${gy}`);
    }
  };
  // Reserve top area header strip and bottom plot margin in the occupancy grid.
  occMark(plotLeft, plotTop, plotRight, plotTop + 20);
  occMark(plotLeft, plotBottom - 10, plotRight, plotBottom + 20);

  for (const eq of equip) {
    const rects = [];
    const addRect = (x1, y1, x2, y2) => {
      if (x2 <= x1 || y2 <= y1) return;
      rects.push({ x1, y1, x2, y2 });
    };
    const padX = areaCount === 1 ? 6 : 0;
    const padY = areaCount === 1 ? 6 : 0;
    addRect(eq.cx - eq.w / 2 - padX, eq.cy - eq.h / 2 - padY, eq.cx + eq.w / 2 + padX, eq.cy + eq.h / 2 + padY);
    addRect(eq.cx - eq.w / 2, eq.cy + eq.h / 2 + 1, eq.cx + eq.w / 2, eq.cy + eq.h / 2 + 9);
    if (
      eq.type === 'horizontal_vessel' ||
      eq.type === 'vertical_separator' ||
      eq.type === 'slug_catcher' ||
      eq.isBoundary ||
      eq.type === 'battery_limit'
    ) {
      addRect(eq.cx - eq.w / 2, eq.cy - eq.h / 2 - 8, eq.cx + eq.w / 2, eq.cy - eq.h / 2 - 1);
    }
    if (areaCount === 1) {
      const trimPl = getEquipmentTrimPlacement(eq, eq.w, eq.h);
      if (trimPl) {
        for (const lb of trimPl.localBoxes) {
          addRect(eq.cx + lb.x1, eq.cy + lb.y1, eq.cx + lb.x2, eq.cy + lb.y2);
        }
      }
    }
    let slot = 0;
    const minSlotY = topPsvTags.has(eq.tag) ? plotTop + 56 + eq.h / 2 : -Infinity;
    for (const dy of [0, 5, -5, 10, -10, 15, -15, 20, -20, 25, -25, 30, -30, 35, -35]) {
      if (eq.cy + dy < minSlotY) continue;
      if (rects.every((rc) => occFits(rc.x1, rc.y1 + dy, rc.x2, rc.y2 + dy))) {
        slot = dy;
        break;
      }
    }
    for (const rc of rects) {
      occMark(rc.x1, rc.y1 + slot, rc.x2, rc.y2 + slot);
    }
    eq.cy += slot;
    if (slot !== 0) {
      for (const id of Object.keys(eq.nozzles)) {
        eq.worldNozzles[id] = nozzlePoint(eq, id);
      }
    }
  }

  /* ------------ Obstacle reservation grid: equipment corridors ----------- */
  const obstacleRects = [];
  for (const eq of equip) {
    for (const rect of equipmentObstacleRects(eq)) obstacleRects.push(rect);
  }
  const routeGrid = buildRouteGrid(obstacleRects);
  const laneBounds = {
    xMin: plotLeft + 2,
    xMax: plotRight - 2,
    yMin: plotTop + 20,
    yMax: plotBottom - 6
  };
  let jogOperations = 0;

  const lineLayouts = [];
  const boundsByLine = [];
  const valvesByTag = new Map();

  for (const ln of cfg.lines) {
    const fromEq = eqByTag.get(ln.from && ln.from.tag);
    const toEq = eqByTag.get(ln.to && ln.to.tag);
    if (!fromEq || !toEq) continue;
    const fromP = fromEq.worldNozzles[ln.from.nozzle];
    const toP = toEq.worldNozzles[ln.to.nozzle];
    if (!fromP || !toP) continue;
    const fromSide = fromEq.nozzles[ln.from.nozzle].side;
    const toSide = toEq.nozzles[ln.to.nozzle].side;
    const dir0 = NOZZLE_DIR[fromSide] || [0, 0];
    const dirN = NOZZLE_DIR[toSide] || [0, 0];
    const fromBand = bandIndexByTag.get(fromEq.tag);
    const toBand = bandIndexByTag.get(toEq.tag);
    const isCrossArea = fromBand !== undefined && toBand !== undefined && fromBand !== toBand;
    const scopedBounds =
      !isCrossArea && fromBand !== undefined && bandRects[fromBand]
        ? {
            xMin: Math.max(plotLeft + 2, bandRects[fromBand].left + 4),
            xMax: Math.min(plotRight - 2, bandRects[fromBand].right - 4),
            yMin: plotTop + 20,
            yMax: plotBottom - 6
          }
        : laneBounds;

    const path0 = routeLine(fromP, fromSide, toP, toSide, {
      from: equipmentObstacleRects(fromEq),
      to: equipmentObstacleRects(toEq)
    });
    const stubs = [
      nozzleStubForAnchor(path0[0], fromEq, ln.from.nozzle),
      nozzleStubForAnchor(path0[path0.length - 1], toEq, ln.to.nozzle)
    ];

    let repair = repairLineAgainstObstacles(path0, obstacleRects, stubs, scopedBounds, routeGrid, dir0, dirN);
    let path = repair.path;
    const stubOk = stubPreservedAfterEdit(path, dir0, dirN, NOZZLE_STUB, NOZZLE_STUB);
    if (!repair.resolved || !stubOk) {
      const altScoped = rerouteLineWithStubs(
        routeGrid,
        path0[0],
        dir0,
        path0[path0.length - 1],
        dirN,
        obstacleRects,
        stubs,
        scopedBounds
      );
      if (altScoped) {
        path = altScoped;
        repair = { path: altScoped, jogs: repair.jogs + 1, resolved: true, remaining: 0 };
      } else if (scopedBounds !== laneBounds) {
        const repairGlobal = repairLineAgainstObstacles(path0, obstacleRects, stubs, laneBounds, routeGrid, dir0, dirN);
        const stubGlobalOk = stubPreservedAfterEdit(repairGlobal.path, dir0, dirN, NOZZLE_STUB, NOZZLE_STUB);
        if (repairGlobal.resolved && stubGlobalOk) {
          path = repairGlobal.path;
          repair = repairGlobal;
        } else {
          const altGlobal = rerouteLineWithStubs(
            routeGrid,
            path0[0],
            dir0,
            path0[path0.length - 1],
            dirN,
            obstacleRects,
            stubs,
            laneBounds
          );
          if (altGlobal) {
            path = altGlobal;
            repair = { path: altGlobal, jogs: repair.jogs + 1, resolved: true, remaining: 0 };
          } else if (repairGlobal.resolved) {
            path = repairGlobal.path;
            repair = repairGlobal;
          }
        }
      }
    }
    jogOperations += repair.jogs;
    const layoutEntry = {
      config: ln,
      path,
      stubs,
      dir0,
      dirN,
      fromBand,
      toBand,
      isCrossArea,
      segs: [],
      total: 0,
      arrow: null,
      label: null
    };
    lineLayouts.push(layoutEntry);
    boundsByLine.push(scopedBounds);
  }

  // Separate shared horizontal and vertical corridor runs cleanly onto free lanes
  // BEFORE computing segment metrics, bridge loops, arrows, valves, and labels.
  staggerSharedCorridors(lineLayouts, routeGrid, obstacleRects, boundsByLine);

  let unresolvedLineCount = 0;
  let corridorViolationCount = 0;
  for (const l of lineLayouts) {
    l.path = simplifyOrthoPath(l.path);
    const hits = pathCollisions(l.path, obstacleRects, l.stubs).length;
    if (hits > 0) unresolvedLineCount += 1;
    corridorViolationCount += corridorViolations(l.path, obstacleRects, l.stubs);
    const info = segmentInfo(l.path);
    l.segs = info.segs;
    l.total = info.total;
    l.arrow = pointAtLength(l.segs, l.total / 2);
    const longSeg = longestSegment(l.segs);
    l.label =
      Math.abs(longSeg.deg) > 45 && Math.abs(longSeg.deg) < 135
        ? { x: longSeg.midX, y: longSeg.midY, rotate: 90, axis: 'v' }
        : { x: longSeg.midX, y: longSeg.midY, rotate: 0, axis: 'h' };
  }

  // Compute global bridge stats for whole-plant layout report; each sheet view
  // also computes sheet-local bridge stats cleanly on its own visible lines.
  const globalBridgeStats = insertBridgeLoops(lineLayouts);

  // Build lookup of crossing intersection coordinates per line so valves and
  // arrows avoid sitting directly on top of a crossing bridge arc.
  const crossingsByLineIdx = lineLayouts.map(() => []);
  for (let a = 0; a < lineLayouts.length; a++) {
    for (let b = a + 1; b < lineLayouts.length; b++) {
      const pA = lineLayouts[a].path;
      const pB = lineLayouts[b].path;
      for (let ia = 0; ia < pA.length - 1; ia++) {
        const axA = lineAxisOf(pA[ia], pA[ia + 1]);
        for (let ib = 0; ib < pB.length - 1; ib++) {
          const axB = lineAxisOf(pB[ib], pB[ib + 1]);
          if (!axA || !axB || axA === axB) continue;
          const h = axA === 'h' ? [pA[ia], pA[ia + 1]] : [pB[ib], pB[ib + 1]];
          const v = axA === 'v' ? [pA[ia], pA[ia + 1]] : [pB[ib], pB[ib + 1]];
          const cx = v[0][0];
          const cy = h[0][1];
          if (
            cx > Math.min(h[0][0], h[1][0]) + ROUTE_CROSSING_MARGIN_MM &&
            cx < Math.max(h[0][0], h[1][0]) - ROUTE_CROSSING_MARGIN_MM &&
            cy > Math.min(v[0][1], v[1][1]) + ROUTE_CROSSING_MARGIN_MM &&
            cy < Math.max(v[0][1], v[1][1]) - ROUTE_CROSSING_MARGIN_MM
          ) {
            crossingsByLineIdx[a].push([cx, cy]);
            crossingsByLineIdx[b].push([cx, cy]);
          }
        }
      }
    }
  }

  // Place valves along unobstructed straight spans away from corners, crossings, and prior valves.
  const placedValves = [];
  const boxOverlaps = (a, b, pad) =>
    a.x1 - pad < b.x2 && b.x1 - pad < a.x2 && a.y1 - pad < b.y2 && b.y1 - pad < a.y2;

  const valvesByLine = new Map();
  for (const v of cfg.valves) {
    if (!valvesByLine.has(v.lineNumber)) valvesByLine.set(v.lineNumber, []);
    valvesByLine.get(v.lineNumber).push(v);
  }

  for (const [lineNum, vList] of valvesByLine) {
    const idx = lineLayouts.findIndex((l) => l.config.lineNumber === lineNum);
    if (idx < 0) continue;
    const l = lineLayouts[idx];
    const lineCrossPts = crossingsByLineIdx[idx] || [];
    const nValves = vList.length;

    vList.forEach((v, vIndex) => {
      let bestCand = null;
      if (v.type === 'psv') {
        const p0 = l.path[0];
        const p1 = l.path[1] || p0;
        const p2 = l.path[2] || null;
        const turnSign = p2 ? Math.sign(p2[0] - p1[0]) : 0;
        const segYLo = Math.min(p0[1], p1[1]);
        const segYHi = Math.max(p0[1], p1[1]);
        const targetY = Math.max(plotTop + 36, Math.min(plotBottom - 16, p1[1]));
        const py = segYHi > segYLo ? Math.max(segYLo, Math.min(segYHi, targetY)) : p1[1];
        const deg0 = l.segs[0] ? l.segs[0].deg : -90;
        bestCand = { x: p1[0], y: py, angle: deg0, turnSign };
      } else {
        const candidates = [];
        const targetRatio = v.positionRatio !== undefined ? v.positionRatio : (vIndex + 1) / (nValves + 1);
        let accLen = 0;
        l.segs.forEach((s, si) => {
          const trim0 = si === 0 ? 11 : 8;
          const trim1 = si === l.segs.length - 1 ? 11 : 8;
          const usable = s.len - trim0 - trim1;
          const startF = usable >= 2 ? trim0 / s.len : Math.min(0.4, 4 / Math.max(1, s.len));
          const endF = usable >= 2 ? 1 - trim1 / s.len : Math.max(0.6, 1 - 4 / Math.max(1, s.len));
          const fracSamples = [targetRatio, 0.5, 0.35, 0.65, 0.25, 0.75, 0.2, 0.8];
          const midSpan = endF - startF;
          for (const fr of fracSamples) {
            const clampedF = startF + Math.max(0, Math.min(1, fr)) * Math.max(0.05, midSpan);
            const px = s.x1 + (s.x2 - s.x1) * clampedF;
            const py = s.y1 + (s.y2 - s.y1) * clampedF;
            const lenFrac = (accLen + clampedF * s.len) / Math.max(1, l.total);
            candidates.push({ x: px, y: py, angle: s.deg, segLen: s.len, ratioErr: Math.abs(lenFrac - targetRatio) });
          }
          accLen += s.len;
        });

        let bestScore = Infinity;
        for (const cand of candidates) {
          const vbox = valveSymbolBox({ x: cand.x, y: cand.y, angle: cand.angle, type: v.type, actuator: v.actuator });
          const outOfBounds =
            vbox.x1 < plotLeft + 6 || vbox.x2 > plotRight - 6 || vbox.y1 < plotTop + 20 || vbox.y2 > plotBottom - 8;
          const hitsObs = obstacleRects.some((ob) => boxOverlaps(vbox, ob, 1));
          const nearValve = placedValves.some((pv) => Math.hypot(pv.x - cand.x, pv.y - cand.y) < 20);
          const nearCross = lineCrossPts.some((cp) => Math.hypot(cp[0] - cand.x, cp[1] - cand.y) < 11);
          const shortSeg = cand.segLen < 16 ? 1 : 0;
          const score =
            (outOfBounds ? 1e6 : 0) +
            (hitsObs ? 5e4 : 0) +
            (nearValve ? 2e4 : 0) +
            (nearCross ? 3e3 : 0) +
            shortSeg * 1500 +
            cand.ratioErr * 40 -
            Math.min(cand.segLen, 80) * 0.2;
          if (score < bestScore) {
            bestScore = score;
            bestCand = { x: cand.x, y: cand.y, angle: cand.angle, turnSign: 0 };
          }
        }
        if (!bestCand) {
          const fallbackPt = pointAtLength(l.segs, l.total * targetRatio);
          bestCand = { x: fallbackPt.x, y: fallbackPt.y, angle: fallbackPt.deg, turnSign: 0 };
        }
      }

      const valveEntry = {
        x: bestCand.x,
        y: bestCand.y,
        angle: bestCand.angle,
        turnSign: bestCand.turnSign || 0,
        type: v.type,
        actuator: v.actuator,
        tag: v.tag,
        sizeIn: v.sizeIn,
        state:
          v.state ||
          (v.actuator === 'pneumatic-fc'
            ? 'FC'
            : v.actuator === 'pneumatic-fo'
              ? 'FO'
              : v.type === 'manual' || v.type === 'gate'
                ? 'LO'
                : v.type === 'bsv'
                  ? 'NC'
                  : null),
        setPressureBarg: v.setPressureBarg,
        description: v.description,
        lineNumber: v.lineNumber
      };
      valvesByTag.set(v.tag, valveEntry);
      placedValves.push(valveEntry);
    });
  }

  // Re-evaluate each line's arrow point so it sits clear of valves and crossing bridge arcs.
  lineLayouts.forEach((l, li) => {
    const lineCrossPts = crossingsByLineIdx[li] || [];
    const lineValves = placedValves.filter((pv) => pv.lineNumber === l.config.lineNumber);
    let bestArrow = l.arrow;
    let bestScore = Infinity;
    for (const s of l.segs) {
      if (s.len < 8) continue;
      for (const fr of [0.5, 0.35, 0.65, 0.25, 0.75, 0.18, 0.82]) {
        const ax = s.x1 + (s.x2 - s.x1) * fr;
        const ay = s.y1 + (s.y2 - s.y1) * fr;
        const nearValve = lineValves.some((pv) => Math.hypot(pv.x - ax, pv.y - ay) < 13);
        const nearCross = lineCrossPts.some((cp) => Math.hypot(cp[0] - ax, cp[1] - ay) < 8);
        const cornerDist = Math.min(fr * s.len, (1 - fr) * s.len);
        const nearCorner = cornerDist < 5;
        const score =
          (nearValve ? 5000 : 0) + (nearCross ? 2000 : 0) + (nearCorner ? 400 : 0) + Math.abs(fr - 0.5) * 20;
        if (score < bestScore) {
          bestScore = score;
          bestArrow = { x: ax, y: ay, deg: s.deg };
        }
      }
    }
    l.arrow = bestArrow;
  });

  // Collect nozzle stub corridors so instrument bubbles never cover active nozzle exits.
  const nozzleZones = [];
  for (const l of lineLayouts) {
    for (const st of l.stubs || []) {
      if (!st) continue;
      nozzleZones.push({
        x1: Math.min(st.a, st.axis === 'h' ? st.a : st.coord) - 6,
        y1: Math.min(st.a, st.axis === 'v' ? st.a : st.coord) - 6,
        x2: Math.max(st.b, st.axis === 'h' ? st.b : st.coord) + 6,
        y2: Math.max(st.b, st.axis === 'v' ? st.b : st.coord) + 6
      });
    }
  }
  const activeSegsByArea = new Map();
  for (let ai = 0; ai < areaCount; ai++) activeSegsByArea.set(ai, []);
  for (const l of lineLayouts) {
    if (l.isCrossArea) continue;
    if (l.fromBand !== undefined && activeSegsByArea.has(l.fromBand)) {
      activeSegsByArea.get(l.fromBand).push(...l.segs);
    }
  }

  // Place instrument bubbles collision-free inside their parent equipment's area band.
  const instrumentLayouts = [];
  const instByTag = new Map();
  const valveBoxesAll = placedValves.map((pv) => valveSymbolBox(pv));
  const instObstacleRects = obstacleRects.slice();
  for (const eqEntry of equip) {
    const trimPl = getEquipmentTrimPlacement(eqEntry, eqEntry.w, eqEntry.h);
    if (trimPl) {
      for (const lb of trimPl.localBoxes) {
        instObstacleRects.push({
          x1: eqEntry.cx + lb.x1,
          y1: eqEntry.cy + lb.y1,
          x2: eqEntry.cx + lb.x2,
          y2: eqEntry.cy + lb.y2
        });
      }
    }
  }

  for (const eqEntry of equip) {
    const mine = cfg.instruments.filter((ic) => ic.connectedTo && ic.connectedTo.tag === eqEntry.tag);
    if (mine.length === 0) continue;
    const eqBandIdx = bandIndexByTag.get(eqEntry.tag);
    const band = eqBandIdx !== undefined && bandRects[eqBandIdx] ? bandRects[eqBandIdx] : { left: plotLeft, right: plotRight };
    const areaSegs = eqBandIdx !== undefined ? activeSegsByArea.get(eqBandIdx) || [] : [];

    mine.forEach((ic) => {
      const nzId = ic.connectedTo && ic.connectedTo.nozzle;
      const nozzlePt = (nzId && eqEntry.worldNozzles[nzId]) || [eqEntry.cx + eqEntry.w / 2, eqEntry.cy];
      const nzDef = nzId && eqEntry.nozzles[nzId];
      const nzSide = nzDef ? nzDef.side : 'right';
      const nzDir = NOZZLE_DIR[nzSide] || [1, 0];
      const isCtrl = ic.location === 'panel' || ic.location === 'dcs';
      const prefDist = isCtrl ? 22 : 14;

      const bestPos = pickBubblePosition(
        nozzlePt,
        nzDir,
        prefDist,
        { xMin: band.left + 8, xMax: band.right - 8, yMin: plotTop + 26, yMax: plotBottom - 12 },
        instObstacleRects,
        areaSegs,
        valveBoxesAll,
        instrumentLayouts,
        nozzleZones
      );

      const entry = { config: ic, x: bestPos[0], y: bestPos[1], parent: eqEntry, isCtrl, nozzlePt };
      instrumentLayouts.push(entry);
      instByTag.set(ic.tag, entry);
    });
  }

  const loopLayouts = [];
  for (const lp of cfg.controlLoops) {
    const sensor = instByTag.get(lp.sensorTag);
    const controller = instByTag.get(lp.controllerTag);
    const finalEl = valvesByTag.get(lp.finalElementTag);
    if (!sensor || !controller || !finalEl) continue;
    loopLayouts.push({ config: lp, sensor, controller, finalEl });
  }

  return {
    equip,
    eqByTag,
    bandIndexByTag,
    lineLayouts,
    valvesByTag,
    instrumentLayouts,
    instByTag,
    loopLayouts,
    obstacleRects,
    routeGrid,
    laneBounds,
    routingStats: {
      linesRouted: lineLayouts.length,
      jogOperations,
      unresolvedCollisions: unresolvedLineCount,
      corridorViolations: corridorViolationCount,
      crossingCount: globalBridgeStats.crossings,
      bridgeLoopCount: globalBridgeStats.bridges,
      skippedBridgeCount: globalBridgeStats.skipped
    },
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    bandW,
    bandRects,
    areaCount,
    sortedAreas
  };
}

/* ================================ Schedule ============================== */

function buildSchedule(cfg, layout) {
  const equipment = [];
  const lines = [];
  const instruments = [];
  const valves = [];
  const controlLoops = [];

  const sortedAreas = cfg.areas
    .map((a, i) => ({ area: a, seq: i }))
    .sort((a, b) => (a.area.order || a.seq) - (b.area.order || b.seq))
    .map((x) => x.area);

  for (const area of sortedAreas) {
    for (const eqObj of area.equipment || []) {
      let x = eqObj.x;
      let y = eqObj.y;
      if (layout) {
        const entry = layout.eqByTag.get(eqObj.tag);
        if (entry) {
          x = entry.cx;
          y = entry.cy;
        }
      }
      if (typeof x === 'number') x = Math.round(x * 10) / 10;
      if (typeof y === 'number') y = Math.round(y * 10) / 10;
      const isBL = eqObj.type === 'battery_limit' || /^BL-/i.test(eqObj.tag) || Boolean(eqObj.isBoundary);
      const equipmentRow = {
        tag: eqObj.tag,
        type: eqObj.type,
        category: getEquipmentCategory(eqObj.type),
        description: eqObj.description || '',
        area: area.id || '',
        w: isBL ? 32 : (eqObj.w || (TYPE_DIMS[eqObj.type] ? TYPE_DIMS[eqObj.type][0] : 40)),
        h: isBL ? 14 : (eqObj.h || (TYPE_DIMS[eqObj.type] ? TYPE_DIMS[eqObj.type][1] : 40)),
        x,
        y,
        nozzles: (eqObj.nozzles || []).map((nz) => {
          const name = typeof nz === 'string' ? nz : (nz.id ?? nz.name ?? nz.n);
          return { id: String(name) };
        })
      };
      if (eqObj.size !== undefined) equipmentRow.size = eqObj.size;
      if (eqObj.operatingPressureBarg !== undefined) equipmentRow.operatingPressureBarg = eqObj.operatingPressureBarg;
      if (eqObj.designPressureBarg !== undefined) equipmentRow.designPressureBarg = eqObj.designPressureBarg;
      if (eqObj.operatingTemperatureC !== undefined) equipmentRow.operatingTemperatureC = eqObj.operatingTemperatureC;
      if (eqObj.internals !== undefined) equipmentRow.internals = eqObj.internals;
      if (eqObj.sensorTrim !== undefined) equipmentRow.sensorTrim = eqObj.sensorTrim;
      if (eqObj.isBoundary) equipmentRow.isBoundary = true;
      if (isBL) {
        equipmentRow.targetSheetIndex = eqObj.targetSheetIndex ?? inferTargetSheetIndex(eqObj);
      }
      equipment.push(equipmentRow);
    }
  }

  for (const ln of cfg.lines) {
    const fromTag = ln.from && ln.from.tag ? ln.from.tag : '';
    const toTag = ln.to && ln.to.tag ? ln.to.tag : '';
    const fromNozzle = (ln.from && ln.from.nozzle) || '';
    const toNozzle = (ln.to && ln.to.nozzle) || '';
    const opP = ln.operatingPressureBarg !== undefined ? ln.operatingPressureBarg : (ln.pressureBarg !== undefined ? ln.pressureBarg : null);
    const opT = ln.operatingTemperatureC !== undefined ? ln.operatingTemperatureC : (ln.temperatureC !== undefined ? ln.temperatureC : null);
    const chem = ln.chemical || inferChemicalFromService(ln.service, ln.lineNumber, ln.class);
    const matSpec = ln.materialSpec || inferMaterialSpec(ln.material, ln.class, opT);
    const flowTH = ln.flowRateTH !== undefined ? ln.flowRateTH : (ln.flowRateKgH !== undefined ? Number((ln.flowRateKgH / 1000).toFixed(1)) : null);
    const row = {
      lineNumber: ln.lineNumber,
      sizeIn: ln.sizeIn,
      service: ln.service || '',
      chemical: chem,
      fluid: chem,
      material: ln.material || '',
      materialSpec: matSpec,
      class: ln.class || '',
      insulation: ln.insulation || null,
      from: { tag: fromTag, nozzle: fromNozzle },
      to: { tag: toTag, nozzle: toNozzle },
      fromTag,
      fromNozzle,
      toTag,
      toNozzle,
      route: `${fromTag}:${fromNozzle} → ${toTag}:${toNozzle}`,
      flowDirection: `${fromTag} -> ${toTag}`,
      operatingPressureBarg: opP,
      operatingTemperatureC: opT,
      flowRateTH: flowTH
    };
    if (ln.streamNumber !== undefined) row.streamNumber = ln.streamNumber;
    if (ln.vaporFraction !== undefined) row.vaporFraction = ln.vaporFraction;
    lines.push(row);
  }

  for (const ic of cfg.instruments) {
    let x = ic.x;
    let y = ic.y;
    if (layout) {
      const entry =
        (layout.instByTag && layout.instByTag.get(ic.tag)) ||
        (layout.instrumentLayouts && layout.instrumentLayouts.find((inst) => inst.config && inst.config.tag === ic.tag));
      if (entry) {
        x = entry.x;
        y = entry.y;
      }
    }
    if (typeof x === 'number') x = Math.round(x * 10) / 10;
    if (typeof y === 'number') y = Math.round(y * 10) / 10;
    const instRow = {
      tag: ic.tag,
      loopId: ic.loopId || '',
      firstLetter: ic.firstLetter || '',
      modifier: ic.modifier || '',
      description: ic.description || '',
      location: ic.location || '',
      connectedTo: ic.connectedTo ? { tag: ic.connectedTo.tag, nozzle: ic.connectedTo.nozzle || '' } : null
    };
    if (typeof x === 'number') instRow.x = x;
    if (typeof y === 'number') instRow.y = y;
    instruments.push(instRow);
  }

  for (const v of cfg.valves) {
    let x = v.x;
    let y = v.y;
    if (layout) {
      const entry = layout.valvesByTag && layout.valvesByTag.get(v.tag);
      if (entry) {
        x = entry.x;
        y = entry.y;
      }
    }
    if (typeof x === 'number') x = Math.round(x * 10) / 10;
    if (typeof y === 'number') y = Math.round(y * 10) / 10;
    const row = {
      tag: v.tag,
      type: v.type,
      actuator: v.actuator || '',
      lineNumber: v.lineNumber || '',
      sizeIn: v.sizeIn
    };
    if (v.setPressureBarg !== undefined) row.setPressureBarg = v.setPressureBarg;
    if (typeof x === 'number') row.x = x;
    if (typeof y === 'number') row.y = y;
    valves.push(row);
  }

  for (const lp of cfg.controlLoops) {
    controlLoops.push({
      tag: lp.loopTag,
      loopId: lp.loopTag,
      loopTag: lp.loopTag,
      sensorTag: lp.sensorTag,
      controllerTag: lp.controllerTag,
      finalElementTag: lp.finalElementTag,
      sensor: lp.sensorTag,
      controller: lp.controllerTag,
      finalElement: lp.finalElementTag,
      type: lp.type || 'feedback'
    });
  }

  return { equipment, lines, instruments, valves, controlLoops };
}

/* ================================== Render ============================== */

function gridSvg(cfg) {
  if (!cfg.options.showGrid) return '';
  const minor = Math.max(2, Number(cfg.options.gridMm) || 10);
  const major = minor * 5;
  const parts = [];
  let minorLines = [];
  let majorLines = [];
  for (let x = MARGIN; x <= SHEET_W - MARGIN + 0.001; x += minor) {
    const isMajor = Math.abs((x - MARGIN) / major - Math.round((x - MARGIN) / major)) < 0.001;
    (isMajor ? majorLines : minorLines).push(`M${r(x)} ${MARGIN}L${r(x)} ${SHEET_H - MARGIN}`);
  }
  for (let y = MARGIN; y <= SHEET_H - MARGIN + 0.001; y += minor) {
    const isMajor = Math.abs((y - MARGIN) / major - Math.round((y - MARGIN) / major)) < 0.001;
    (isMajor ? majorLines : minorLines).push(`M${MARGIN} ${r(y)}L${SHEET_W - MARGIN} ${r(y)}`);
  }
  if (minorLines.length) {
    parts.push(`<path d="${minorLines.join('')}" stroke="#f0f0f0" stroke-width="0.2" fill="none"/>`);
  }
  if (majorLines.length) {
    parts.push(`<path d="${majorLines.join('')}" stroke="#e2e2e2" stroke-width="0.35" fill="none"/>`);
  }
  const inner = parts.join('\n');
  return inner ? `<g class="pid-layer-grid">\n${inner}\n</g>` : '';
}

function frameSvg() {
  const parts = [];
  parts.push(
    `<rect x="${MARGIN}" y="${MARGIN}" width="${SHEET_W - 2 * MARGIN}" height="${SHEET_H - 2 * MARGIN}" fill="none" stroke="#1a1a1a" stroke-width="1.8"/>`
  );
  parts.push(
    `<rect x="${MARGIN + FRAME_INNER}" y="${MARGIN + FRAME_INNER}" width="${SHEET_W - 2 * (MARGIN + FRAME_INNER)}" height="${SHEET_H - 2 * (MARGIN + FRAME_INNER)}" fill="none" stroke="#1a1a1a" stroke-width="0.6"/>`
  );
  return parts.join('\n');
}

function estPlotTextBox(x, y, str, opts) {
  const o = opts || {};
  const fs = Number(o.size) || 3;
  const weight = o.weight || 'normal';
  const anchor = o.anchor || 'middle';
  const rot = Number(o.rotate) || 0;
  const s = String(str === undefined || str === null ? '' : str);
  const charW = (weight === 'bold' ? 0.68 : 0.61) * fs;
  const w = Math.max(2, s.length * charW);
  const asc = fs * 0.92;
  const desc = fs * 0.28;
  const h = asc + desc;
  const dxLeft = anchor === 'start' ? 0 : anchor === 'end' ? -w : -w / 2;
  if (Math.abs(rot) === 90) {
    // Clockwise 90 or CCW -90 around anchor (x, y) rotates local text box +-90 deg.
    const sin = rot > 0 ? 1 : -1;
    const ys = [sin * dxLeft, sin * (dxLeft + w)];
    const xs = [sin * asc, -sin * desc];
    return {
      x1: x + Math.min(...xs),
      y1: y + Math.min(...ys),
      x2: x + Math.max(...xs),
      y2: y + Math.max(...ys)
    };
  }
  return {
    x1: x + dxLeft,
    y1: y - asc,
    x2: x + dxLeft + w,
    y2: y + desc
  };
}

function getSheetBands(layout) {
  if (Array.isArray(layout.bandRects) && layout.bandRects.length > 0) {
    return layout.bandRects;
  }
  const out = [];
  const bw = layout.bandW || (layout.plotRight - layout.plotLeft) / Math.max(1, layout.areaCount || 1);
  for (let ai = 0; ai < (layout.areaCount || 1); ai++) {
    const left = layout.plotLeft + ai * bw;
    out.push({ index: ai, left, right: left + bw, width: bw });
  }
  return out;
}

function plotAreaSvg(layout) {
  const parts = [];
  parts.push(
    `<rect x="${r(layout.plotLeft)}" y="${r(layout.plotTop)}" width="${r(layout.plotRight - layout.plotLeft)}" height="${r(layout.plotBottom - layout.plotTop)}" fill="none" stroke="#999" stroke-width="0.4" stroke-dasharray="2 2"/>`
  );
  const bands = getSheetBands(layout);
  for (let ai = 1; ai < bands.length; ai += 1) {
    const x = bands[ai].left;
    parts.push(
      `<line x1="${r(x)}" y1="${r(layout.plotTop)}" x2="${r(x)}" y2="${r(layout.plotBottom)}" stroke="#aaa" stroke-width="0.5" stroke-dasharray="1.5 2.5"/>`
    );
  }
  const bandIdxs = Array.isArray(layout.sheetAreaIndices)
    ? layout.sheetAreaIndices
    : layout.sortedAreas.map((unusedArea, i) => i);
  layout.sortedAreas.forEach((area, vi) => {
    const bandIdx = bandIdxs[vi] === undefined ? vi : bandIdxs[vi];
    const b = bands[bandIdx] || bands[0];
    const cx = b ? (b.left + b.right) / 2 : layout.plotLeft + bandIdx * layout.bandW + layout.bandW / 2;
    const titleStr = area.name || area.id || '';
    const maxTitleW = Math.max(40, (b ? b.width : layout.plotRight - layout.plotLeft) - 12);
    const estW = titleStr.length * 0.68 * 4;
    const titleSize = estW > maxTitleW ? Math.max(2.3, Number(((4 * maxTitleW) / estW).toFixed(2))) : 4;
    parts.push(text(cx, layout.plotTop + 8, titleStr, { size: titleSize, weight: 'bold' }));
  });
  return parts.join('\n');
}

function symbolNozzleTarget(eq, side, lx, ly) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ellipX = (cxE, rx, ry, y) => {
    const ratio = clamp(y / ry, -1, 1);
    return cxE + rx * Math.sqrt(Math.max(0, 1 - ratio * ratio));
  };
  const ellipY = (cyE, rx, ry, x) => {
    const ratio = clamp(x / rx, -1, 1);
    return cyE + ry * Math.sqrt(Math.max(0, 1 - ratio * ratio));
  };
  const isHoriz = side === 'left' || side === 'right';
  const sgnX = lx < 0 ? -1 : 1;
  const sgnY = ly < 0 ? -1 : 1;

  switch (eq.type) {
    case 'wellhead':
      if (isHoriz) {
        const y = clamp(ly, -9.5, 9.5);
        return [sgnX * Math.sqrt(Math.max(0, 100 - y * y)), y];
      }
      if (side === 'top' && Math.abs(lx) < 2) return [lx, -16];
      return [clamp(lx, -9.5, 9.5), sgnY * Math.sqrt(Math.max(0, 100 - Math.min(90, lx * lx)))];
    case 'manifold':
      if (isHoriz) return [sgnX * 35, clamp(ly, -3, 3)];
      if (side === 'top' && (Math.abs(lx) < 3 || Math.abs(Math.abs(lx) - 20) < 3)) return [lx, -14.5];
      return [clamp(lx, -34, 34), side === 'top' ? -3 : 3];
    case 'slug_catcher':
      if (isHoriz) return [sgnX * ellipX(37, 7, 10, ly), clamp(ly, -9.5, 9.5)];
      {
        const tx = clamp(lx, -37, 37);
        const botY = 10 - ((tx + 37) / 74) * 3;
        return [tx, side === 'top' ? -10 : botY];
      }
    case 'horizontal_vessel':
      if (isHoriz) return [sgnX * ellipX(31, 6, 12, ly), clamp(ly, -11.5, 11.5)];
      return [clamp(lx, -31, 31), sgnY * 12];
    case 'heater_treater':
      if (isHoriz) {
        if (ly >= 18 && ly <= 28) return [sgnX * 28, ly];
        return [sgnX * ellipX(24, 6, 15, ly), clamp(ly, -14.5, 14.5)];
      }
      if (side === 'bottom' && Math.abs(lx) <= 28) return [lx, 28];
      return [clamp(lx, -24, 24), sgnY * 15];
    case 'vertical_separator':
    case 'scrubber':
    case 'filter_separator':
    case 'knockout_drum': {
      const cfg =
        eq.type === 'vertical_separator'
          ? [14, 26, 5]
          : eq.type === 'scrubber'
            ? [13, 21, 4.5]
            : eq.type === 'filter_separator'
              ? [16, 17, 4.5]
              : [13, 18, 4.5];
      const wallX = cfg[0];
      const domeCy = cfg[1];
      const ry = cfg[2];
      if (isHoriz) {
        if (Math.abs(ly) > domeCy) {
          const dy = Math.abs(ly) - domeCy;
          return [sgnX * ellipX(0, wallX, ry, dy), clamp(ly, -(domeCy + ry - 0.5), domeCy + ry - 0.5)];
        }
        return [sgnX * wallX, ly];
      }
      return [clamp(lx, -wallX + 0.5, wallX - 0.5), sgnY * ellipY(domeCy, wallX, ry, lx)];
    }
    case 'absorption_column':
    case 'stabilizer_column': {
      const isCol = eq.type === 'absorption_column';
      const wallX = isCol ? 15 : 14;
      const topCy = isCol ? -34 : -40;
      const botCy = isCol ? 33 : 24;
      const ry = 5;
      if (isHoriz) {
        if (ly < topCy) return [sgnX * ellipX(0, wallX, ry, topCy - ly), Math.max(ly, topCy - ry + 0.5)];
        if (ly > botCy) {
          if (!isCol && ly >= 33.5 && ly <= 44.5) {
            const dy = ly - 39;
            return [sgnX * Math.sqrt(Math.max(0, 30.25 - dy * dy)), ly];
          }
          return [sgnX * ellipX(0, wallX, ry, ly - botCy), Math.min(ly, botCy + ry - 0.5)];
        }
        return [sgnX * wallX, ly];
      }
      if (side === 'top') return [clamp(lx, -wallX + 0.5, wallX - 0.5), -ellipY(-topCy, wallX, ry, lx)];
      if (!isCol && Math.abs(lx) < 5) return [lx, 39 + Math.sqrt(Math.max(0, 30.25 - lx * lx))];
      return [clamp(lx, -wallX + 0.5, wallX - 0.5), ellipY(botCy, wallX, ry, lx)];
    }
    case 'compressor':
      if (isHoriz) {
        const y = clamp(ly, -13.5, 13.5);
        return [sgnX * Math.sqrt(Math.max(0, 196 - y * y)), y];
      }
      {
        const x = clamp(lx, -13.5, 13.5);
        return [x, sgnY * Math.sqrt(Math.max(0, 196 - x * x))];
      }
    case 'pump':
      if (isHoriz) {
        const dy = clamp(ly + 1, -9.5, 9.5);
        return [sgnX * Math.sqrt(Math.max(0, 100 - dy * dy)), clamp(ly, -10.5, 8.5)];
      }
      {
        const x = clamp(lx, -9.5, 9.5);
        return [x, -1 + sgnY * Math.sqrt(Math.max(0, 100 - x * x))];
      }
    case 'heat_exchanger':
      if (isHoriz) {
        const y = clamp(ly, -11.5, 11.5);
        return [sgnX * Math.sqrt(Math.max(0, 144 - y * y)), y];
      }
      {
        const x = clamp(lx, -11.5, 11.5);
        return [x, sgnY * Math.sqrt(Math.max(0, 144 - x * x))];
      }
    case 'air_cooler':
      if (isHoriz) return [sgnX * 22, clamp(ly, -6, 12)];
      return [clamp(lx, -21, 21), side === 'top' ? -6 : 12];
    case 'storage_tank':
      if (isHoriz) return [sgnX * 24, clamp(ly, -11, 20)];
      if (side === 'top') {
        const x = clamp(lx, -23, 23);
        return [x, -11 - 6 * (1 - (x / 24) * (x / 24))];
      }
      return [clamp(lx, -23, 23), 20];
    case 'produced_water_tank':
      if (isHoriz) return [sgnX * 21, clamp(ly, -9, 17)];
      if (side === 'top') {
        const x = clamp(lx, -20, 20);
        const ax = Math.abs(x);
        return [x, ax <= 13 ? -18 : -18 + ((ax - 13) / 8) * 9];
      }
      return [clamp(lx, -20, 20), 17];
    case 'flare':
      if (isHoriz) return [sgnX * 3.5, clamp(ly, -24, 28)];
      return [clamp(lx, -3.5, 3.5), side === 'top' ? -24 : 28];
    case 'pig_launcher':
      if (side === 'left') return [Math.abs(ly) < 2 ? -33 : -22, clamp(ly, -8.5, 8.5)];
      if (side === 'right') return [24, clamp(ly, -8.5, 8.5)];
      return [clamp(lx, -22, 24), sgnY * 9];
    case 'pig_receiver':
      if (side === 'left') return [-24, clamp(ly, -8.5, 8.5)];
      if (side === 'right') return [Math.abs(ly) < 2 ? 33 : 22, clamp(ly, -8.5, 8.5)];
      return [clamp(lx, -24, 22), sgnY * 9];
    case 'meter_skid':
      if (isHoriz) return [sgnX * 26, clamp(ly, -15, 15)];
      return [clamp(lx, -25, 25), sgnY * 15];
    case 'battery_limit':
      if (side === 'left') return [-16, clamp(ly, -7, 7)];
      if (side === 'right') {
        const ay = Math.min(7, Math.abs(ly));
        return [16 - (10 * ay) / 7, ly];
      }
      return [clamp(lx, -16, 6), sgnY * 7];
    case 'claus_furnace':
      if (isHoriz) return [sgnX * 24, clamp(ly, -14, 14)];
      return [clamp(lx, -24, 24), sgnY * 14];
    case 'heat_recovery':
    case 'whb':
      if (isHoriz) return [sgnX * 22, clamp(ly, -10, 10)];
      return [clamp(lx, -22, 22), sgnY * 10];
    case 'incinerator':
      if (isHoriz) return [sgnX * 13, clamp(ly, -32, 32)];
      return [clamp(lx, -13, 13), sgnY * 32];
    case 'sulfur_pit':
      if (isHoriz) return [sgnX * 24, clamp(ly, -11, 11)];
      return [clamp(lx, -24, 24), sgnY * 11];
    case 'pig_trap':
      if (isHoriz) return [sgnX * 27, clamp(ly, -12, 12)];
      return [clamp(lx, -27, 27), sgnY * 12];
    case 'cold_box':
    case 'mche':
      if (isHoriz) return [sgnX * 18, clamp(ly, -36, 36)];
      return [clamp(lx, -18, 18), sgnY * 36];
    case 'blower':
      if (isHoriz) return [sgnX * 18, clamp(ly, -22, 22)];
      return [clamp(lx, -18, 18), sgnY * 22];
    case 'gtg':
    case 'stg':
      if (isHoriz) return [sgnX * 26, clamp(ly, -14, 14)];
      return [clamp(lx, -26, 26), sgnY * 14];
    case 'boiler':
    case 'hrsg':
      if (isHoriz) return [sgnX * 24, clamp(ly, -28, 28)];
      return [clamp(lx, -24, 24), sgnY * 28];
    case 'cooling_tower':
      if (isHoriz) return [sgnX * 22, clamp(ly, -24, 24)];
      return [clamp(lx, -22, 22), sgnY * 24];
    case 'flare_stack':
      if (isHoriz) return [sgnX * 12, clamp(ly, -38, 38)];
      return [clamp(lx, -12, 12), sgnY * 38];
    case 'loading_arm':
      if (isHoriz) return [sgnX * 18, clamp(ly, -22, 22)];
      return [clamp(lx, -18, 18), sgnY * 22];
    default:
      return [lx, ly];
  }
}

function renderEquipment(layout) {
  const parts = [];
  const deferText = Boolean(layout._annotations);
  for (const eq of layout.equip) {
    const s = drawEquipmentSymbol(eq, { deferText, inLayout: true });
    if (s) parts.push(s);
  }
  return parts.join('\n');
}

function emitFlowArrowSvg(a, strokeColor) {
  const rad = ((a.deg || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = 3.2 * cos;
  const dy = 3.2 * sin;
  const nx = 2.1 * -sin;
  const ny = 2.1 * cos;
  const p1 = `${r(a.x - dx + nx)},${r(a.y - dy + ny)}`;
  const p2 = `${r(a.x + dx)},${r(a.y + dy)}`;
  const p3 = `${r(a.x - dx - nx)},${r(a.y - dy - ny)}`;
  return `<polygon class="pid-flow-arrow" points="${p1} ${p2} ${p3}" fill="${strokeColor}"/>`;
}

function renderLines(layout) {
  const parts = [];
  const deferText = Boolean(layout._annotations);

  if (!layout._prepared) {
    const routeGrid = layout.routeGrid || null;
    staggerSharedCorridors(layout.lineLayouts, routeGrid, layout.obstacleRects, null);
    layout.bridgeStats = insertBridgeLoops(layout.lineLayouts);
  }

  /* --- Segment registry for T-junction dots ------------------------------- */
  // Grid-bucketed by axis key (horizontal segs by y, vertical segs by x) so
  // each junction probe only scans near rows: O(n·k) instead of O(n^2).
  const horizSegsByY = new Map(); // int y bucket -> [segs]
  const vertSegsByX = new Map(); // int x bucket -> [segs]
  const regSegBucket = (map, key, seg) => {
    if (!Number.isFinite(key)) return;
    const k = Math.floor(key);
    const arr = map.get(k);
    if (arr) arr.push(seg);
    else map.set(k, [seg]);
  };
  const offPageLeads = Array.isArray(layout.offPageLeads) ? layout.offPageLeads : [];
  const regSeg = (p1, p2) => {
    if (Math.abs(p1[1] - p2[1]) <= ROUTE_EPS_MM) {
      regSegBucket(horizSegsByY, p1[1], [p1, p2]);
      if (p2[1] !== p1[1]) regSegBucket(horizSegsByY, p2[1], [p1, p2]);
    } else if (Math.abs(p1[0] - p2[0]) <= ROUTE_EPS_MM) {
      regSegBucket(vertSegsByX, p1[0], [p1, p2]);
      if (p2[0] !== p1[0]) regSegBucket(vertSegsByX, p2[0], [p1, p2]);
    }
  };
  for (const l of layout.lineLayouts) {
    for (let i = 0; i < l.path.length - 1; i++) regSeg(l.path[i], l.path[i + 1]);
  }
  for (const lead of offPageLeads) {
    for (let i = 0; i < lead.path.length - 1; i++) regSeg(lead.path[i], lead.path[i + 1]);
  }

  const candidateSegsAt = (pt) => {
    const cands = [];
    const yB = Math.floor(pt[1]);
    for (let dy = -1; dy <= 1; dy++) {
      const arr = horizSegsByY.get(yB + dy);
      if (arr) cands.push(...arr);
    }
    const xB = Math.floor(pt[0]);
    for (let dx = -1; dx <= 1; dx++) {
      const arr = vertSegsByX.get(xB + dx);
      if (arr) cands.push(...arr);
    }
    return cands;
  };
  const pointOnSegment = (pt) =>
    candidateSegsAt(pt).some(([[x1, y1], [x2, y2]]) => {
      if (y1 === y2)
        return Math.abs(pt[1] - y1) < 0.5 && pt[0] > Math.min(x1, x2) + 0.5 && pt[0] < Math.max(x1, x2) - 0.5;
      if (x1 === x2)
        return Math.abs(pt[0] - x1) < 0.5 && pt[1] > Math.min(y1, y2) + 0.5 && pt[1] < Math.max(y1, y2) - 0.5;
      return false;
    });
  const junctions = [];
  for (const l of layout.lineLayouts) {
    for (const pt of l.path.slice(1, -1)) {
      if (pointOnSegment(pt)) junctions.push(pt);
    }
  }
  for (const lead of offPageLeads) {
    for (const pt of lead.path.slice(1, -1)) {
      if (pointOnSegment(pt)) junctions.push(pt);
    }
  }

  const allValves = layout.valvesByTag ? Array.from(layout.valvesByTag.values()) : [];

  for (const l of layout.lineLayouts) {
    const isMajor =
      (l.config.sizeIn && l.config.sizeIn >= 8) ||
      (l.config.service && /gas|feed|liquid|lng|refrigerant|crude/i.test(l.config.service));
    const strokeW = isMajor ? '1.5' : '1.0';
    const strokeColor = isMajor ? '#111827' : '#374151';
    const fromTag = l.config.fromTag || (l.config.from ? l.config.from.tag : '') || '';
    const toTag = l.config.toTag || (l.config.to ? l.config.to.tag : '') || '';
    const chem = l.config.chemical || inferChemicalFromService(l.config.service, l.config.lineNumber, l.config.class);
    const tempC = l.config.operatingTemperatureC ?? l.config.temperatureC;
    const matSpec = l.config.materialSpec || inferMaterialSpec(l.config.material, l.config.class, tempC);
    const routeStr = (fromTag || toTag) ? `${fromTag} -> ${toTag}` : '';
    const idAttrs = `id="line-${l.config.lineNumber}" data-line-number="${l.config.lineNumber}" data-service="${esc(l.config.service || '')}" data-chemical="${esc(chem)}" data-material="${esc(l.config.material || 'CS')}" data-material-spec="${esc(matSpec)}" data-class="${esc(l.config.class || '')}" data-size="${esc(l.config.sizeIn || '')}" data-insulation="${esc(l.config.insulation || 'N')}" data-from="${esc(fromTag)}" data-to="${esc(toTag)}" data-route="${esc(routeStr)}"`;
    if (l.hops && l.hops.size > 0) {
      parts.push(
        `<path d="${pathDataWithHops(l.path, l.hops)}" ${idAttrs} stroke="${strokeColor}" stroke-width="${strokeW}" fill="none"/>`
      );
    } else {
      parts.push(
        `<polyline points="${pointsAttr(l.path)}" ${idAttrs} stroke="${strokeColor}" stroke-width="${strokeW}" fill="none"/>`
      );
    }
    const a = l.arrow;
    if (a) parts.push(emitFlowArrowSvg(a, strokeColor));

    // Intermediate mid-segment flow direction arrows on long segments (s.len >= 95)
    // without a valve within 18mm of the midpoint.
    const segs = l.segs && l.segs.length > 0 ? l.segs : segmentInfo(l.path).segs;
    for (const s of segs) {
      if (s.len >= 95) {
        const hasValve = allValves.some((v) => Math.hypot(v.x - s.midX, v.y - s.midY) < 18);
        const nearPrimary = a && Math.hypot(a.x - s.midX, a.y - s.midY) < 18;
        if (!hasValve && !nearPrimary) {
          parts.push(emitFlowArrowSvg({ x: s.midX, y: s.midY, deg: s.deg }, strokeColor));
        }
      }
    }

    if (deferText && l.calloutPill) {
      const cp = l.calloutPill;
      parts.push(
        `  <g class="pid-line-callout-pill" data-line-number="${esc(l.config.lineNumber)}">`,
        `    <rect class="pid-pill-box" x="${r(cp.x - cp.w / 2)}" y="${r(cp.y - cp.h / 2)}" width="${r(cp.w)}" height="${r(cp.h)}" fill="#ffffff" fill-opacity="0.95" stroke="#94a3b8" stroke-width="0.45" rx="1.4"/>`,
        `    <text class="pid-pill-main" x="${r(cp.x)}" y="${r(cp.y - 0.8)}" font-size="2.05" font-weight="bold" text-anchor="middle" fill="#0f172a" stroke="none">${esc(cp.line1)}</text>`,
        `    <text class="pid-pill-sub" x="${r(cp.x)}" y="${r(cp.y + 2.3)}" font-size="1.75" text-anchor="middle" fill="#0369a1" stroke="none">${esc(cp.line2)}</text>`,
        `  </g>`
      );
    } else if (!deferText) {
      const lb = l.label;
      const labelText = l.config.lineNumber;
      parts.push(text(lb.x, lb.y - 2.6, labelText, { size: 2.8, rotate: lb.rotate, fill: '#1f2937' }));

      const sNum = l.config.streamNumber;
      if (sNum !== undefined && sNum !== null && a) {
        const rad = (a.deg * Math.PI) / 180;
        const dx = 3.2 * Math.cos(rad);
        const dy = 3.2 * Math.sin(rad);
        const sx = r(a.x - dx * 4);
        const sy = r(a.y - dy * 4);
        const dw = 4.5;
        const dh = 3.5;
        const dpts = `${r(sx)},${r(sy - dh)} ${r(sx + dw)},${r(sy)} ${r(sx)},${r(sy + dh)} ${r(sx - dw)},${r(sy)}`;
        parts.push(`<g class="pid-stream-diamond" data-stream-number="${esc(sNum)}">`);
        parts.push(`  <polygon points="${dpts}" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>`);
        parts.push(`  ${text(sx, sy + 0.9, String(sNum), { size: 2.2, weight: 'bold', fill: '#1a1a1a' })}`);
        parts.push(`</g>`);
      }

      const pBarg = l.config.operatingPressureBarg ?? l.config.pressureBarg;
      const tC = l.config.operatingTemperatureC ?? l.config.temperatureC;
      const flowVal =
        l.config.flowRateTH !== undefined
          ? `${l.config.flowRateTH} t/h`
          : l.config.flowRateKgH !== undefined
            ? `${(l.config.flowRateKgH / 1000).toFixed(1)} t/h`
            : null;
      if (pBarg !== undefined || tC !== undefined) {
        const condParts = [];
        if (pBarg !== undefined) condParts.push(`${pBarg} barg`);
        if (tC !== undefined) condParts.push(`${tC} °C`);
        if (flowVal) condParts.push(flowVal);
        parts.push(text(lb.x, lb.y + 4.2, condParts.join(' | '), { size: 2.1, rotate: lb.rotate, fill: '#006699' }));
      }
    }
  }

  // Emit orthogonal process leads connecting equipment nozzles to off-page connectors.
  for (const lead of offPageLeads) {
    const ln = lead.config || {};
    const isMajor =
      (ln.sizeIn && ln.sizeIn >= 8) || (ln.service && /gas|feed|liquid|lng|refrigerant|crude/i.test(ln.service));
    const strokeW = isMajor ? '1.5' : '1.0';
    const strokeColor = isMajor ? '#111827' : '#374151';
    const dStr =
      lead.hops && lead.hops.size > 0
        ? pathDataWithHops(lead.path, lead.hops)
        : `M ${lead.path.map((p) => `${r(p[0])},${r(p[1])}`).join(' L ')}`;
    const fromTag = ln.fromTag || (ln.from ? ln.from.tag : '') || '';
    const toTag = ln.toTag || (ln.to ? ln.to.tag : '') || '';
    const chem = ln.chemical || inferChemicalFromService(ln.service, ln.lineNumber, ln.class);
    const tempC = ln.operatingTemperatureC ?? ln.temperatureC;
    const matSpec = ln.materialSpec || inferMaterialSpec(ln.material, ln.class, tempC);
    const routeStr = (fromTag || toTag) ? `${fromTag} -> ${toTag}` : '';
    const leadAttrs = `data-opc-id="${esc(lead.opcId)}" data-opc-line="${esc(ln.lineNumber || '')}" data-service="${esc(ln.service || '')}" data-chemical="${esc(chem)}" data-material="${esc(ln.material || 'CS')}" data-material-spec="${esc(matSpec)}" data-class="${esc(ln.class || '')}" data-size="${esc(ln.sizeIn || '')}" data-insulation="${esc(ln.insulation || 'N')}" data-from="${esc(fromTag)}" data-to="${esc(toTag)}" data-route="${esc(routeStr)}"`;
    parts.push(
      `<path class="pid-offpage-lead" ${leadAttrs} d="${dStr}" stroke="${strokeColor}" stroke-width="${strokeW}" fill="none"/>`
    );
    if (lead.arrow) parts.push(emitFlowArrowSvg(lead.arrow, strokeColor));
  }

  // Emit placed stream diamonds (when deferred from inline renderLines).
  if (deferText && Array.isArray(layout._diamonds)) {
    for (const dm of layout._diamonds) {
      const dw = 4.2;
      const dh = 3.2;
      const dpts = `${r(dm.x)},${r(dm.y - dh)} ${r(dm.x + dw)},${r(dm.y)} ${r(dm.x)},${r(dm.y + dh)} ${r(dm.x - dw)},${r(dm.y)}`;
      parts.push(`<g class="pid-stream-diamond" data-stream-number="${esc(dm.streamNumber)}">`);
      parts.push(`  <polygon points="${dpts}" fill="#ffffff" stroke="#1a1a1a" stroke-width="0.8"/>`);
      parts.push(`  ${text(dm.x, dm.y + 0.85, String(dm.streamNumber), { size: 2.1, weight: 'bold', fill: '#1a1a1a' })}`);
      parts.push(`</g>`);
    }
  }

  /* --- JUNCTION DOTS (ISA-5.1): emitted once after all lines are placed --- */
  const seenDots = new Set();
  for (const [jx, jy] of junctions) {
    const key = `${r(jx)},${r(jy)}`;
    if (seenDots.has(key)) continue;
    seenDots.add(key);
    parts.push(`<circle cx="${r(jx)}" cy="${r(jy)}" r="1.2" fill="#1a1a1a"/>`);
  }

  const inner = parts.join('\n');
  return inner ? `<g class="pid-lines pid-layer-lines">\n${inner}\n</g>` : '';
}

function renderValves(valvesByTag, deferText) {
  const parts = [];
  for (const [tag, pos] of valvesByTag) {
    const type = pos.type || 'control';
    const { angle, mirrorX } = valveNormalizedOrientation(type, pos.angle, pos.turnSign);
    parts.push(
      `<g id="valve-${tag}" data-tag="${tag}" data-valve-type="${esc(type)}" data-actuator="${esc(pos.actuator || '')}" data-line-number="${esc(pos.lineNumber || '')}" data-size="${esc(pos.sizeIn || '')}" class="pid-valves pid-layer-valves" transform="translate(${r(pos.x)},${r(pos.y)}) rotate(${r(angle)})" stroke="#1a1a1a" stroke-width="1.1" fill="none">`
    );
    for (const p of valveAndActuatorParts(type, pos.actuator, mirrorX, angle)) parts.push('  ' + p);
    parts.push('</g>');

    if (!deferText) {
      const tagY = pos.y - 13;
      parts.push(text(pos.x, tagY, tag, { size: 2.6, weight: 'bold', fill: '#1a1a1a' }));

      const subParts = [];
      if (pos.sizeIn) subParts.push(`${pos.sizeIn}"`);
      if (pos.state) subParts.push(pos.state);
      if ((type === 'psv' || type === 'prv' || type === 'tsv') && pos.setPressureBarg !== undefined) {
        subParts.push(`Set: ${pos.setPressureBarg} barg`);
      }
      if (subParts.length > 0) {
        parts.push(text(pos.x, pos.y + 11.5, subParts.join(' '), { size: 2.2, weight: 'bold', fill: '#1a1a1a' }));
      }
    }
  }
  return parts.join('\n');
}

function bubbleCompact(ic) {
  return String(ic.firstLetter || '') + String(ic.modifier || '');
}

function orthoImpulsePath(nozzlePt, nzDir, instX, instY) {
  const g = (v) => Math.round(v);
  const x0 = g(nozzlePt[0]);
  const y0 = g(nozzlePt[1]);
  const ix = g(instX);
  const iy = g(instY);
  // Compute trimmed terminal point on the 4.5 mm perimeter of the bubble so
  // the impulse line stops cleanly at the symbol edge rather than slicing through text.
  const trimTarget = (fromPt) => {
    const dx = ix - fromPt[0];
    const dy = iy - fromPt[1];
    if (Math.abs(dx) >= Math.abs(dy)) {
      const tx = ix - Math.sign(dx || 1) * 4.5;
      return [tx, iy];
    }
    const ty = iy - Math.sign(dy || 1) * 4.5;
    return [ix, ty];
  };
  const stepDist = 6;
  const s1 = [x0 + (nzDir[0] || 0) * stepDist, y0 + (nzDir[1] || 0) * stepDist];
  let pts;
  if (Math.abs(x0 - ix) <= 0.5 || Math.abs(y0 - iy) <= 0.5) {
    const term = trimTarget([x0, y0]);
    pts = [[x0, y0], term];
  } else if (nzDir[0] !== 0) {
    // Exit horizontally out of left/right nozzle, then turn vertically toward bubble.
    const sameSide = (ix - x0) * nzDir[0] >= 0;
    const midX = sameSide && Math.abs(ix - x0) >= stepDist ? ix : s1[0];
    if (midX === ix) {
      const term = trimTarget([ix, y0]);
      pts = [[x0, y0], [ix, y0], term];
    } else {
      const term = trimTarget([midX, iy]);
      pts = [[x0, y0], [midX, y0], [midX, iy], term];
    }
  } else if (nzDir[1] !== 0) {
    // Exit vertically out of top/bottom nozzle, then turn horizontally toward bubble.
    const sameSide = (iy - y0) * nzDir[1] >= 0;
    const midY = sameSide && Math.abs(iy - y0) >= stepDist ? iy : s1[1];
    if (midY === iy) {
      const term = trimTarget([x0, iy]);
      pts = [[x0, y0], [x0, iy], term];
    } else {
      const term = trimTarget([ix, midY]);
      pts = [[x0, y0], [x0, midY], [ix, midY], term];
    }
  } else {
    const term = trimTarget([ix, y0]);
    pts = [[x0, y0], [ix, y0], term];
  }
  return simplifyOrthoPath(pts);
}

function renderInstrumentImpulses(layout) {
  const parts = [];
  for (const inst of layout.instrumentLayouts) {
    const ic = inst.config;
    const parent = inst.parent;
    const nzId = ic.connectedTo && ic.connectedTo.nozzle;
    const nozzlePt = inst.nozzlePt || (parent && nzId ? parent.worldNozzles[nzId] : null);
    if (!nozzlePt) continue;
    const nzDef = parent && nzId && parent.nozzles ? parent.nozzles[nzId] : null;
    const nzDir = nzDef ? NOZZLE_DIR[nzDef.side] || [0, 0] : [Math.sign(inst.x - parent.cx) || 1, 0];
    const pts = inst.impulsePath || orthoImpulsePath(nozzlePt, nzDir, inst.x, inst.y);
    if (pts.length >= 2) {
      const d = `M ${pts.map((p) => `${r(p[0])},${r(p[1])}`).join(' L ')}`;
      parts.push(
        `<path class="pid-impulse-line" d="${d}" stroke="#64748b" stroke-width="0.55" stroke-dasharray="none" fill="none"/>`
      );
    }
  }
  const inner = parts.join('\n');
  return inner ? `<g class="pid-instrument-impulses pid-layer-impulses">\n${inner}\n</g>` : '';
}

function renderInstruments(layout, options) {
  const opts = options || {};
  const includeImpulse = opts.includeImpulse !== false;
  const deferText = Boolean(layout._annotations) || Boolean(opts.deferText);
  const parts = [];
  if (includeImpulse) {
    const imp = renderInstrumentImpulses(layout);
    if (imp) parts.push(imp);
  }
  for (const inst of layout.instrumentLayouts) {
    const ic = inst.config;
    const bubble = bubbleCompact(ic);
    parts.push(
      `<g id="inst-${ic.tag}" data-tag="${ic.tag}" class="pid-instruments pid-layer-instruments" transform="translate(${r(inst.x)},${r(inst.y)})" stroke="#1a1a1a" stroke-width="1.0" fill="none">`
    );
    if (ic.location === 'dcs') {
      parts.push(`  <rect x="-4.5" y="-4.5" width="9" height="9" fill="#ffffff"/>`);
      parts.push(`  <line x1="-4.5" y1="0" x2="4.5" y2="0"/>`);
    } else if (ic.location === 'panel') {
      parts.push(`  <rect x="-4.5" y="-4.5" width="9" height="9" rx="2" fill="#ffffff"/>`);
      parts.push(`  <line x1="-4.5" y1="0" x2="4.5" y2="0"/>`);
    } else if (ic.location === 'local') {
      parts.push(`  <circle cx="0" cy="0" r="4" fill="#ffffff"/>`);
      parts.push(`  <line x1="-3.5" y1="5" x2="3.5" y2="5"/>`);
      parts.push(`  <line x1="-4" y1="0" x2="4" y2="0"/>`);
    } else {
      parts.push(`  <circle cx="0" cy="0" r="4" fill="#ffffff"/>`);
      parts.push(`  <line x1="-4" y1="0" x2="4" y2="0"/>`);
    }
    parts.push(
      `  <text x="0" y="-1.0" font-size="2.3" font-weight="bold" text-anchor="middle" fill="#1a1a1a" stroke="none">${esc(bubble)}</text>`
    );
    const hyphenIdx = String(ic.tag || '').indexOf('-');
    const loopNum = hyphenIdx > 0 ? String(ic.tag).slice(hyphenIdx + 1) : '';
    if (loopNum) {
      const loopFs = loopNum.length >= 5 ? 1.85 : 2.1;
      parts.push(`  <text x="0" y="3.2" font-size="${loopFs}" text-anchor="middle" fill="#1a1a1a" stroke="none">${esc(loopNum)}</text>`);
    }
    parts.push('</g>');
    if (!deferText) {
      parts.push(text(inst.x + 5.5, inst.y + 0.9, ic.tag, { size: 2.2, anchor: 'start', fill: '#333' }));
    }
  }
  return parts.join('\n');
}

/**
 * ISA-5.1 signal line typology:
 *  - pneumatic : solid line with double short perpendicular ticks (||) at midpoint
 *  - electric  : dashed line (uniform dash, no dots)
 *  - electronic/software data link : solid line with small circle marks
 *  - mechanical: solid thicker line
 *  - internal/software link inside shared controller : short dash
 */
const SIGNAL_LINE_STYLES = {
  pneumatic: { label: 'PNEUMATIC SIGNAL', dash: 'none', glyph: 'pneumatic', stroke: '#1a1a1a', width: 0.7 },
  electric: { label: 'ELECTRIC SIGNAL', dash: '2.2 1.6', glyph: null, stroke: '#1a1a1a', width: 0.7 },
  data_link: { label: 'DATA LINK', dash: 'none', glyph: 'circles', stroke: '#1a1a1a', width: 0.7 },
  mechanical: { label: 'MECHANICAL LINKAGE', dash: 'none', glyph: null, stroke: '#1a1a1a', width: 0.9 },
  internal: {
    label: 'INTERNAL SYSTEM LINK (NOT A PROCESS CONNECTION)',
    dash: '1 2',
    glyph: null,
    stroke: '#1a1a1a',
    width: 0.55
  }
};

function loopStyle(loopConfig) {
  if (loopConfig && SIGNAL_LINE_STYLES[loopConfig.signal]) {
    return SIGNAL_LINE_STYLES[loopConfig.signal];
  }
  const type = (loopConfig && loopConfig.type) || 'feedback';
  if (type === 'cascade') return SIGNAL_LINE_STYLES.internal;
  if (type === 'ratio') return SIGNAL_LINE_STYLES.data_link;
  return SIGNAL_LINE_STYLES.pneumatic;
}

function orthoSignalRoute(p1, p2, obstacleRects, extraBoxes) {
  const g = (v) => Math.round(v);
  const a = [g(p1[0]), g(p1[1])];
  const b = [g(p2[0]), g(p2[1])];
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1) return [a];
  if (a[0] === b[0] || a[1] === b[1]) return [a, b];

  const cands = [
    [a, [b[0], a[1]], b],
    [a, [a[0], b[1]], b]
  ];
  const midX = g((a[0] + b[0]) / 2);
  const midY = g((a[1] + b[1]) / 2);
  for (const off of [0, 12, -12, 24, -24, 38, -38]) {
    cands.push([a, [a[0], midY + off], [b[0], midY + off], b]);
    cands.push([a, [midX + off, a[1]], [midX + off, b[1]], b]);
  }
  // Drafting clearance around obstacles: a signal leg that merely grazes an
  // equipment edge reads as passing through the symbol, so inflate boxes before
  // scoring and force a dogleg around instead of an edge ride.
  const SIGNAL_CLEARANCE_MM = 1.5;
  const allObs = (obstacleRects || []).concat(extraBoxes || []).map((ob) => ({
    ...ob,
    x1: ob.x1 - SIGNAL_CLEARANCE_MM,
    y1: ob.y1 - SIGNAL_CLEARANCE_MM,
    x2: ob.x2 + SIGNAL_CLEARANCE_MM,
    y2: ob.y2 + SIGNAL_CLEARANCE_MM
  }));
  let best = cands[0];
  let bestScore = Infinity;
  for (const raw of cands) {
    const p = simplifyOrthoPath(raw);
    let hits = 0;
    let len = 0;
    for (let i = 0; i < p.length - 1; i++) {
      len += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      for (const ob of allObs) {
        if (orthoSegBoxOverlap(p[i], p[i + 1], ob)) hits += 1;
      }
    }
    const bends = Math.max(0, p.length - 2);
    const score = hits * 1e5 + bends * 15 + len * 0.2;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function emitSignalPolylineAsPath(parts, pts, style, label) {
  if (!pts || pts.length < 2) return;
  const d = `M ${pts.map((pt) => `${r(pt[0])},${r(pt[1])}`).join(' L ')}`;
  const dashAttr = style.dash && style.dash !== 'none' ? ` stroke-dasharray="${style.dash}"` : '';
  parts.push(
    `<path class="pid-signal-line" d="${d}" stroke="${style.stroke}" stroke-width="${style.width}"${dashAttr} fill="none"/>`
  );
  // Find longest straight segment for ISA-5.1 midpoint ticks or data-link circles.
  let bestSeg = [pts[0], pts[1]];
  let bestLen = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (l > bestLen) {
      bestLen = l;
      bestSeg = [pts[i], pts[i + 1]];
    }
  }
  if (bestLen >= 8) {
    const [pA, pB] = bestSeg;
    const mx = (pA[0] + pB[0]) / 2;
    const my = (pA[1] + pB[1]) / 2;
    const ux = (pB[0] - pA[0]) / bestLen;
    const uy = (pB[1] - pA[1]) / bestLen;
    if (style.glyph === 'pneumatic') {
      parts.push('    <g class="pid-pneumatic-tick">');
      for (const t of [-1.6, 1.6]) {
        const px = mx + ux * t;
        const py = my + uy * t;
        parts.push(
          `      <line x1="${r(px + uy * 1.7)}" y1="${r(py - ux * 1.7)}" x2="${r(px - uy * 1.7)}" y2="${r(py + ux * 1.7)}" stroke="${style.stroke}" stroke-width="${style.width}"/>`
        );
      }
      parts.push('    </g>');
    } else if (style.glyph === 'circles') {
      for (const t of [-4, 0, 4]) {
        const cx = mx + ux * t;
        const cy = my + uy * t;
        parts.push(`<circle cx="${r(cx)}" cy="${r(cy)}" r="1.4" fill="#ffffff" stroke="${style.stroke}" stroke-width="0.6"/>`);
      }
    }
    if (label) parts.push(text(mx, my - 2.4, label, { size: 2, fill: '#555' }));
  } else if (label) {
    const m = bestSeg[0];
    parts.push(text((m[0] + bestSeg[1][0]) / 2, Math.min(m[1], bestSeg[1][1]) - 2.4, label, { size: 2, fill: '#555' }));
  }
}

/**
 * Draws an ISA-5.1 signal segment between two points (strictly orthogonal).
 */
function signalSegment(parts, x1, y1, x2, y2, style, label) {
  if (Math.hypot(x2 - x1, y2 - y1) < 0.8) return;
  const pts =
    Math.abs(x2 - x1) <= 0.1 || Math.abs(y2 - y1) <= 0.1
      ? [[x1, y1], [x2, y2]]
      : [[x1, y1], [x2, y1], [x2, y2]];
  emitSignalPolylineAsPath(parts, pts, style, label);
}

function renderLoops(layout) {
  const parts = [];
  const obs = layout.obstacleRects || [];
  const onSheetObs = Array.isArray(layout.equip)
    ? obs.filter((ob) => layout.equip.some((e) => e.tag === ob.eqTag))
    : obs;
  for (const lp of layout.loopLayouts) {
    const style = loopStyle(lp.config);
    const sameSensorCtrl =
      lp.sensor === lp.controller || Math.hypot(lp.sensor.x - lp.controller.x, lp.sensor.y - lp.controller.y) < 1;
    if (!sameSensorCtrl) {
      const pSC =
        lp.sensorToCtrlPath || orthoSignalRoute([lp.sensor.x, lp.sensor.y], [lp.controller.x, lp.controller.y], onSheetObs, []);
      emitSignalPolylineAsPath(parts, pSC, style, null);
    }
    const pCF =
      lp.ctrlToFinalPath || orthoSignalRoute([lp.controller.x, lp.controller.y], [lp.finalEl.x, lp.finalEl.y], onSheetObs, []);
    emitSignalPolylineAsPath(parts, pCF, style, null);
  }
  const inner = parts.join('\n');
  return inner ? `<g class="pid-loops pid-layer-loops">\n${inner}\n</g>` : '';
}

function legendSvg(cfg) {
  const parts = [];
  parts.push(
    `<rect x="${LEGEND_X}" y="${LEGEND_Y}" width="${LEGEND_W}" height="170" fill="#fbfbfb" stroke="#1a1a1a" stroke-width="0.8"/>`
  );
  parts.push(text(LEGEND_X + 10, LEGEND_Y + 9, 'EQUIPMENT SYMBOLS', { size: 3.2, weight: 'bold', anchor: 'start' }));

  const midX = LEGEND_X + 190;
  parts.push(
    `<line x1="${midX}" y1="${LEGEND_Y + 4}" x2="${midX}" y2="${LEGEND_Y + 146}" stroke="#cbd5e1" stroke-width="0.8"/>`
  );
  parts.push(
    text(midX + 10, LEGEND_Y + 9, 'VALVE & PIPING SYMBOL KEY (ISA-5.1)', {
      size: 3.2,
      weight: 'bold',
      anchor: 'start',
      fill: '#003366'
    })
  );

  const usedTypes = [];
  const seen = new Set();
  for (const area of cfg.areas) {
    for (const eqObj of area.equipment || []) {
      if (!seen.has(eqObj.type) && EQUIP_TYPES.has(eqObj.type)) {
        seen.add(eqObj.type);
        usedTypes.push(eqObj.type);
      }
    }
  }

  const leftColW = 85;
  const rowH = 13;
  usedTypes.slice(0, 18).forEach((type, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const gx = LEGEND_X + 6 + col * leftColW;
    const gy = LEGEND_Y + 18 + row * rowH;
    const slotX = gx + 8;
    const slotY = gy + rowH / 2;
    parts.push(
      `<g transform="translate(${r(slotX)},${r(slotY)}) scale(0.20)" stroke="#1a1a1a" stroke-width="1.1" fill="none">`
    );
    for (const p of equipmentSymbolParts(type)) parts.push('  ' + p);
    parts.push('</g>');
    parts.push(text(gx + 22, gy + rowH / 2 + 1, type.replace(/_/g, ' '), { size: 2.1, anchor: 'start' }));
  });

  const valveKeyItems = [
    { type: 'ball', actuator: null, label: 'Ball Valve (Full Bore, ISA-5.1)' },
    { type: 'manual', actuator: 'hand', label: 'Manual Gate Valve (Handwheel, LO)' },
    { type: 'check', actuator: null, label: 'Check Valve (Non-Return Swing)' },
    { type: 'psv', actuator: 'spring', label: 'Pressure Safety Relief Valve (API 520)' },
    { type: 'bsv', actuator: null, label: 'Bleed Safety Valve / DBB Station' },
    { type: 'control', actuator: 'pneumatic-fc', label: 'Control Valve (Pneumatic Fail-Close)' },
    { type: 'butterfly', actuator: null, label: 'Butterfly Throttle Valve' },
    { type: 'spectacle_blind', actuator: null, label: 'Spectacle Blind (Open / Blind)' },
    { type: 'xv', actuator: 'solenoid', label: 'Emergency Shutdown Valve (ESV / Solenoid)' }
  ];

  valveKeyItems.forEach((item, vi) => {
    const vy = LEGEND_Y + 22 + vi * 13;
    const vx = midX + 18;
    parts.push(
      `<g transform="translate(${r(vx)},${r(vy)}) scale(0.55)" stroke="#1a1a1a" stroke-width="1.2" fill="none">`
    );
    for (const p of valveAndActuatorParts(item.type, item.actuator, false)) parts.push('  ' + p);
    parts.push('</g>');
    parts.push(text(vx + 20, vy + 1.2, item.label, { size: 2.3, anchor: 'start', fill: '#1f2937' }));
  });

  const opy = LEGEND_Y + 22 + valveKeyItems.length * 13;
  const opx = midX + 18;
  parts.push(
    `<g transform="translate(${r(opx)},${r(opy)}) scale(0.5)" stroke="#1a1a1a" stroke-width="1.4" fill="none">`
  );
  for (const p of symbBatteryLimit()) parts.push('  ' + p);
  parts.push('</g>');
  parts.push(
    text(opx + 20, opy + 1.2, 'Off-Page Continuation Chevron (ISO 10628)', {
      size: 2.3,
      weight: 'bold',
      anchor: 'start',
      fill: '#1f2937'
    })
  );

  const bandY = LEGEND_Y + 146;
  parts.push(
    `<line x1="${LEGEND_X + 4}" y1="${bandY}" x2="${LEGEND_X + LEGEND_W - 4}" y2="${bandY}" stroke="#1a1a1a" stroke-width="0.5"/>`
  );
  parts.push(
    text(LEGEND_X + 10, bandY + 6.5, 'SIGNAL FAMILIES (ISA-5.1)', {
      size: 3.2,
      weight: 'bold',
      anchor: 'start',
      fill: '#003366'
    })
  );
  const segY = bandY + 13.5;
  ['pneumatic', 'electric', 'data_link'].forEach((family, i) => {
    const style = SIGNAL_LINE_STYLES[family];
    const sx = LEGEND_X + 16 + i * 126;
    signalSegment(parts, sx, segY, sx + 16, segY, style, style.label);
  });

  return parts.join('\n');
}

function lineClassTableSvg(cfg) {
  const parts = [];
  const groups = new Map();
  for (const ln of cfg.lines) {
    const key = `${ln.material}|${ln.class}|${ln.insulation || ''}`;
    if (!groups.has(key)) {
      groups.set(key, {
        material: ln.material,
        class: ln.class,
        insulation: ln.insulation || null,
        service: ln.service || ''
      });
    }
  }
  const rows = Array.from(groups.values()).sort((a, b) => {
    const ca = Number(a.class) || 0;
    const cb = Number(b.class) || 0;
    if (ca !== cb) return ca - cb;
    return String(a.material).localeCompare(String(b.material));
  });
  const x0 = LINECLASS_X;
  const y0 = LINECLASS_Y;
  const w = LINECLASS_W;
  const maxBoxH = 170;
  const rowH = Math.min(8, Math.max(4.6, (maxBoxH - 26) / Math.max(1, rows.length)));
  const h = Math.max(60, Math.min(maxBoxH, 24 + rowH * rows.length));
  parts.push(
    `<rect x="${x0}" y="${y0}" width="${w}" height="${r(h)}" fill="#fbfbfb" stroke="#1a1a1a" stroke-width="0.8"/>`
  );
  parts.push(text(x0 + 10, y0 + 9, 'LINE CLASSES', { size: 3.4, weight: 'bold', anchor: 'start' }));
  const cols = [64, 62, 80, 180];
  let cx = x0 + 10;
  const header = ['Class', 'Material', 'Insulation', 'Typical Service'];
  const ys = y0 + 18;
  parts.push(`<line x1="${x0 + 8}" y1="${ys}" x2="${x0 + w - 8}" y2="${ys}" stroke="#1a1a1a" stroke-width="0.5"/>`);
  header.forEach((hText, i) => {
    parts.push(text(cx + cols[i] / 2, ys - 2.5, hText, { size: 2.6, weight: 'bold' }));
    cx += cols[i];
  });
  const maxLcRows = Math.min(rows.length, Math.floor((maxBoxH - 24) / rowH));
  rows.slice(0, maxLcRows).forEach((row, i) => {
    const ry = ys + 4 + i * rowH;
    const svc = String(row.service || '');
    const svcStr = svc.length > 34 ? svc.slice(0, 33) + '…' : svc;
    const vals = [row.class, row.material, row.insulation || '-', svcStr];
    let cx2 = x0 + 10;
    vals.forEach((v, j) => {
      parts.push(
        text(cx2 + cols[j] / 2, ry + 0.5, String(v), {
          size: rowH < 6.5 ? 2.1 : 2.4,
          anchor: 'middle',
          fill: '#333'
        })
      );
      cx2 += cols[j];
    });
  });
  return parts.join('\n');
}

function streamTableSvg(cfg) {
  const parts = [];
  const x0 = 810;
  const y0 = 24;
  const w = 359;
  const h = 484;

  parts.push(
    `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fcfcfc" stroke="#1a1a1a" stroke-width="0.8"/>`
  );
  // Title banner
  parts.push(`<rect x="${x0}" y="${y0}" width="${w}" height="14" fill="#003366"/>`);
  parts.push(
    text(x0 + w / 2, y0 + 9.5, 'HEAT & MATERIAL BALANCE (H&MB) — STREAM SUMMARY', {
      size: 3.4,
      weight: 'bold',
      fill: '#ffffff'
    })
  );
  parts.push(
    text(x0 + 10, y0 + 20, 'PROCESS DESIGN OPERATING CONDITIONS (ISO 10628 / PIP PIC001)', {
      size: 2.3,
      weight: 'bold',
      fill: '#333333',
      anchor: 'start'
    })
  );

  const cols = [24, 115, 26, 48, 44, 52, 38];
  const headers = ['Str', 'Service / Description', 'Ph', 'P (barg)', 'T (°C)', 'Flow (t/h)', 'β (Vap)'];
  const yH = y0 + 24;
  parts.push(
    `<rect x="${x0 + 6}" y="${yH}" width="${w - 12}" height="8" fill="#eef2f7" stroke="#cbd5e1" stroke-width="0.4"/>`
  );

  let hx = x0 + 10;
  headers.forEach((hdr, i) => {
    const anchor = i === 1 ? 'start' : 'middle';
    const tx = i === 1 ? hx + 2 : hx + cols[i] / 2;
    parts.push(text(tx, yH + 5.5, hdr, { size: 2.3, weight: 'bold', anchor, fill: '#002244' }));
    hx += cols[i];
  });

  const streamLines = (cfg.lines || []).filter(
    (l) =>
      l.streamNumber !== undefined ||
      l.operatingPressureBarg !== undefined ||
      l.pressureBarg !== undefined ||
      l.operatingTemperatureC !== undefined
  );
  const rows =
    streamLines.length > 0
      ? streamLines
      : (cfg.lines || []).slice(0, 44).map((l, idx) => Object.assign({ streamNumber: idx + 101 }, l));

  const maxRows = Math.min(44, rows.length);
  const availH = h - 46;
  const rowH = maxRows > 0 ? Math.min(11.2, availH / maxRows) : 11.2;
  const fontSz = rowH < 9.8 ? 1.95 : 2.1;
  const startY = yH + 10;

  for (let rIdx = 0; rIdx < maxRows; rIdx++) {
    const l = rows[rIdx];
    const ry = startY + rIdx * rowH;
    const sNum = l.streamNumber !== undefined ? String(l.streamNumber) : String(rIdx + 1);
    const serv = String(l.service || '-');
    const vapFrac = Number.isFinite(l.vaporFraction) ? Number(l.vaporFraction).toFixed(2) : '-';
    const phase =
      l.vaporFraction === 1 ? 'V' : l.vaporFraction === 0 ? 'L' : Number.isFinite(l.vaporFraction) ? '2P' : '-';
    const press =
      l.operatingPressureBarg !== undefined
        ? Number(l.operatingPressureBarg).toFixed(1)
        : l.pressureBarg !== undefined
          ? Number(l.pressureBarg).toFixed(1)
          : '-';
    const temp =
      l.operatingTemperatureC !== undefined
        ? Number(l.operatingTemperatureC).toFixed(1)
        : l.temperatureC !== undefined
          ? Number(l.temperatureC).toFixed(1)
          : '-';
    const flow =
      l.flowRateTH !== undefined
        ? Number(l.flowRateTH).toFixed(1)
        : l.flowRateKgH !== undefined
          ? (Number(l.flowRateKgH) / 1000).toFixed(1)
          : '-';

    if (rIdx % 2 === 1) {
      parts.push(
        `<rect x="${x0 + 6}" y="${r(ry - 2.2)}" width="${w - 12}" height="${r(rowH)}" fill="#f8fafc" opacity="0.7"/>`
      );
    }
    parts.push(
      `<line x1="${x0 + 6}" y1="${r(ry + rowH - 2.2)}" x2="${x0 + w - 6}" y2="${r(ry + rowH - 2.2)}" stroke="#e2e8f0" stroke-width="0.3"/>`
    );

    let rx = x0 + 10;
    // Diamond icon for stream number
    const dw = 3.5;
    const dh = rowH < 9.5 ? 2.1 : 2.5;
    const dcx = rx + cols[0] / 2;
    const dcy = ry + rowH * 0.25 - 0.6;
    parts.push(
      `<polygon points="${r(dcx)},${r(dcy - dh)} ${r(dcx + dw)},${r(dcy)} ${r(dcx)},${r(dcy + dh)} ${r(dcx - dw)},${r(dcy)}" fill="#1a1a1a"/>`
    );
    parts.push(text(dcx, dcy + 0.75, sNum, { size: rowH < 9.5 ? 1.75 : 1.9, weight: 'bold', fill: '#ffffff' }));
    rx += cols[0];

    // Service
    parts.push(
      text(rx + 2, ry + rowH * 0.26, serv.length > 22 ? serv.slice(0, 21) + '…' : serv, {
        size: fontSz,
        anchor: 'start',
        fill: '#1e293b'
      })
    );
    rx += cols[1];

    // Phase
    parts.push(
      text(rx + cols[2] / 2, ry + rowH * 0.26, phase, {
        size: fontSz,
        weight: 'bold',
        fill: phase === 'V' ? '#b45309' : phase === 'L' ? '#0369a1' : '#475569'
      })
    );
    rx += cols[2];

    // Pressure
    parts.push(text(rx + cols[3] / 2, ry + rowH * 0.26, press, { size: fontSz, fill: '#0f172a' }));
    rx += cols[3];

    // Temperature
    parts.push(text(rx + cols[4] / 2, ry + rowH * 0.26, temp, { size: fontSz, fill: '#0f172a' }));
    rx += cols[4];

    // Flow
    parts.push(text(rx + cols[5] / 2, ry + rowH * 0.26, flow, { size: fontSz, fill: '#0f172a' }));
    rx += cols[5];

    // Vapor fraction
    parts.push(text(rx + cols[6] / 2, ry + rowH * 0.26, vapFrac, { size: fontSz, fill: '#475569' }));
  }

  // Footer notes
  const footerNote =
    rows.length > maxRows
      ? `Showing ${maxRows} of ${rows.length} streams at 100% MCR. Thermo calculated via Peng-Robinson PR-78.`
      : 'Notes: Operating conditions at 100% design throughput (MCR). Thermo calculated via Peng-Robinson PR-78.';
  parts.push(
    text(x0 + 10, y0 + h - 4, footerNote, { size: 2.0, fill: '#64748b', anchor: 'start' })
  );

  return parts.join('\n');
}

function notesSvg(area) {
  const parts = [];
  const baseNotes = [
    'SYMBOLOGY PER ISA-5.1 / ISO 14617',
    'NOMINAL SIZES IN INCHES',
    'INSTRUMENT LOCATIONS: FIELD/LOCAL/PANEL/DCS',
    'All PSV set pressures are design basis values; verification required before fabrication'
  ];
  const areaNotes = area && Array.isArray(area.notes) ? area.notes.filter((n) => typeof n === 'string' && n.trim()) : [];
  const notes = baseNotes.concat(areaNotes).slice(0, 10);
  const noteStep = notes.length <= 4 ? 14 : Math.min(13.5, 126 / Math.max(1, notes.length - 1));
  const noteSz = notes.length > 6 ? 2.3 : 2.6;
  parts.push(
    `<rect x="${NOTES_X}" y="${NOTES_Y}" width="${NOTES_W}" height="158" fill="#fbfbfb" stroke="#1a1a1a" stroke-width="0.8"/>`
  );
  parts.push(text(NOTES_X + 10, NOTES_Y + 9, 'STANDARD & PROCESS NOTES', { size: 3.4, weight: 'bold', anchor: 'start' }));
  // Numbered 1..N in reading order (array order).
  notes.forEach((n, i) => {
    const y = NOTES_Y + 21 + i * noteStep;
    const str = n.length > 82 ? n.slice(0, 81) + '…' : n;
    parts.push(text(NOTES_X + 11, y, `${i + 1}.`, { size: noteSz, weight: 'bold', anchor: 'start', fill: '#003366' }));
    parts.push(text(NOTES_X + 22, y, str, { size: noteSz, anchor: 'start' }));
  });
  return parts.join('\n');
}

function titleBlockSvg(project, sheetNumber, sheetCount) {
  const parts = [];
  const x0 = TITLE_BLOCK_X;
  const y0 = TITLE_BLOCK_Y;
  const w = TITLE_BLOCK_W;
  const h = TITLE_BLOCK_H;
  parts.push(
    `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fbfbfb" stroke="#1a1a1a" stroke-width="1.0"/>`
  );
  parts.push(text(x0 + w / 2, y0 + 8, 'OmniEng P&ID', { size: 3.6, weight: 'bold' }));
  const labelW = 105;
  const REV_ROW_H = 14; // revision-history strip: header sub-row + entry sub-row
  const fields = [
    ['Project Name', project.name],
    ['Project Number', project.number],
    ['Client', project.client],
    ['Location', project.location],
    ['Document Number', `${project.number}-PID-${sheetNumber}`],
    ['Revision', project.revision],
    ['Date', project.date],
    ['Drawn', project.drawnBy],
    ['Checked', project.checkedBy],
    ['Approved', project.approvedBy],
    ['Size', 'A0'],
    ['Scale', '1:50'],
    ['Sheet', `Sheet ${sheetNumber} of ${Math.max(1, sheetCount || 1)}`]
  ];
  const rowH = (h - 18 - REV_ROW_H) / fields.length;
  fields.forEach((f, i) => {
    const y = y0 + 16 + i * rowH + rowH / 2;
    parts.push(
      `<line x1="${x0}" y1="${r(y - rowH / 2)}" x2="${x0 + w}" y2="${r(y - rowH / 2)}" stroke="#bbb" stroke-width="0.3"/>`
    );
    parts.push(text(x0 + 6, y + 0.8, f[0], { size: 2.6, weight: 'bold', anchor: 'start' }));
    parts.push(
      `<line x1="${x0 + labelW}" y1="${r(y - rowH / 2)}" x2="${x0 + labelW}" y2="${r(y + rowH / 2)}" stroke="#bbb" stroke-width="0.3"/>`
    );
    parts.push(text(x0 + labelW + 6, y + 0.8, f[1], { size: 2.6, anchor: 'start' }));
  });
  // Revision-history strip: one bordered entry row (REV / DATE / DESCRIPTION)
  // for the current issue. Description falls back to the conventional
  // 'INITIAL ISSUE' label when the project config does not specify one.
  const revY = y0 + h - REV_ROW_H;
  const subH = REV_ROW_H / 2;
  const revDiv1 = x0 + 26;
  const revDiv2 = x0 + 102;
  parts.push(`<line x1="${x0}" y1="${revY}" x2="${x0 + w}" y2="${revY}" stroke="#1a1a1a" stroke-width="0.5"/>`);
  parts.push(`<line x1="${revDiv1}" y1="${revY}" x2="${revDiv1}" y2="${y0 + h}" stroke="#bbb" stroke-width="0.3"/>`);
  parts.push(`<line x1="${revDiv2}" y1="${revY}" x2="${revDiv2}" y2="${y0 + h}" stroke="#bbb" stroke-width="0.3"/>`);
  parts.push(
    `<line x1="${x0}" y1="${revY + subH}" x2="${x0 + w}" y2="${revY + subH}" stroke="#bbb" stroke-width="0.3"/>`
  );
  parts.push(text(x0 + 13, revY + subH - 1.6, 'REV', { size: 2.2, weight: 'bold' }));
  parts.push(text(x0 + 64, revY + subH - 1.6, 'DATE', { size: 2.2, weight: 'bold' }));
  parts.push(text(revDiv2 + 5, revY + subH - 1.6, 'DESCRIPTION', { size: 2.2, weight: 'bold', anchor: 'start' }));
  const entryY = revY + subH + subH / 2 + 0.9;
  parts.push(text(x0 + 13, entryY, String(project.revision), { size: 2.6 }));
  parts.push(text(x0 + 64, entryY, String(project.date), { size: 2.6 }));
  parts.push(
    text(revDiv2 + 5, entryY, String(project.revDescription || 'INITIAL ISSUE'), { size: 2.6, anchor: 'start' })
  );
  parts.push(`<line x1="${x0}" y1="${y0 + h}" x2="${x0 + w}" y2="${y0 + h}" stroke="#1a1a1a" stroke-width="0.6"/>`);
  return parts.join('\n');
}

/* ============================== Multi-sheet ============================== */

/**
 * Single-letter band code for a sorted-area band index (0 -> 'A', 1 -> 'B').
 * Keeps connector IDs compact and stable under the OPC-A-...-B-...-seq shape.
 */
function areaBandCode(areaIndex) {
  return String.fromCharCode(65 + (Math.max(0, areaIndex) % 26));
}

/**
 * Numeric token for an area ("A-20" -> "20"), falling back to its order field
 * and finally to "1". Pure function of the area object — deterministic.
 */
function areaNumberToken(area) {
  const m = /(\d+)/.exec(String((area && area.id) || ''));
  if (m) return m[1];
  const order = Number(area && area.order);
  return Number.isFinite(order) && !Number.isNaN(order) ? String(Math.round(order)) : '1';
}

/**
 * Ids connect the two halved halves of a cross-area line:
 * OPC-<fromBandLetter>-<fromAreaNumber>-<toBandLetter>-<toAreaNumber>-<seq>
 * e.g. "OPC-A-10-B-20-3" for the 3rd cross-area run, A-10 -> A-20.
 */
function offPageConnectorId(fromIndex, fromArea, toIndex, toArea, seq) {
  return (
    `OPC-${areaBandCode(fromIndex)}-${areaNumberToken(fromArea)}-` +
    `${areaBandCode(toIndex)}-${areaNumberToken(toArea)}-${seq}`
  );
}

/**
 * Classify every routable line as intra-area (drawn on exactly one sheet) or
 * cross-area (rendered as an off-page connector on both bridging sheets).
 * Sequence numbers follow cfg.lines order — deterministic.
 */
function classifyLines(cfg, layout, bandIndexByTag) {
  const cross = [];
  let seq = 0;
  for (const ln of cfg.lines) {
    const fromIdx = bandIndexByTag.get(ln.from && ln.from.tag);
    const toIdx = bandIndexByTag.get(ln.to && ln.to.tag);
    if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) continue;
    seq += 1;
    const fromArea = layout.sortedAreas[fromIdx];
    const toArea = layout.sortedAreas[toIdx];
    cross.push({
      id: offPageConnectorId(fromIdx, fromArea, toIdx, toArea, seq),
      seq,
      lineNumber: ln.lineNumber,
      fromIndex: fromIdx,
      toIndex: toIdx,
      fromArea: fromArea.id || '',
      toArea: toArea.id || ''
    });
  }
  return cross;
}

/**
 * Build the per-sheet filtered view handed to renderSheet. Coordinates are
 * never recomputed here: the view keeps the global placed geometry and only
 * narrows which entries this sheet draws.
 */
function routeLeadPath(fromPt, fromSide, toPt, toSide, obstacleRects, ownRects, routeGrid, bounds, dir0, dirN) {
  const path0 = routeLine(fromPt, fromSide, toPt, toSide, { from: ownRects, to: [] });
  const isFromLocal = dir0[0] !== 0 || dir0[1] !== 0;
  const localAnchor = isFromLocal ? fromPt : toPt;
  const localDir = isFromLocal ? dir0 : dirN;
  const localAx = localDir[0] !== 0 ? 'h' : 'v';
  const stub =
    ownRects && ownRects.length > 0
      ? {
          eqTag: ownRects[0].eqTag,
          axis: localAx,
          coord: localAx === 'h' ? localAnchor[1] : localAnchor[0],
          a: localAx === 'h' ? localAnchor[0] : localAnchor[1],
          b:
            (localAx === 'h' ? localAnchor[0] : localAnchor[1]) +
            (localAx === 'h' ? localDir[0] : localDir[1]) * (NOZZLE_STUB + ROUTE_STUB_SLACK_MM)
        }
      : null;
  const stubs = stub ? [stub] : [];
  const minS0 = isFromLocal ? NOZZLE_STUB : 0;
  const minSN = !isFromLocal && (dirN[0] !== 0 || dirN[1] !== 0) ? NOZZLE_STUB : 0;
  let rep = repairLineAgainstObstacles(path0, obstacleRects, stubs, bounds, routeGrid, dir0, dirN);
  if (!rep.resolved || !stubPreservedAfterEdit(rep.path, dir0, dirN, minS0, minSN)) {
    const a = isFromLocal
      ? [Math.round(fromPt[0] + dir0[0] * NOZZLE_STUB), Math.round(fromPt[1] + dir0[1] * NOZZLE_STUB)]
      : fromPt;
    const hasEndDir = dirN[0] !== 0 || dirN[1] !== 0;
    const b = hasEndDir
      ? [Math.round(toPt[0] + dirN[0] * NOZZLE_STUB), Math.round(toPt[1] + dirN[1] * NOZZLE_STUB)]
      : toPt;
    const cells = rerouteThroughGrid(routeGrid, a, dir0, b, dirN, bounds, true);
    if (cells) {
      const verts = cellPathVertices(routeGrid, cells, a, a, b, dir0);
      const rawVerts = [...(isFromLocal ? [fromPt] : []), ...(verts || []), ...(hasEndDir ? [toPt] : [])];
      const alt = verts ? simplifyOrthoPath(rawVerts) : null;
      if (alt && stubPreservedAfterEdit(alt, dir0, dirN, minS0, minSN) && pathCollisions(alt, obstacleRects, stubs).length === 0) {
        return alt;
      }
    }
  }
  return simplifyOrthoPath(rep.path);
}

function buildSheetView(layout, bandIndexByTag, area, areaIndex, crossArea, lineEndsByNumber, cfg) {
  const eqHere = layout.equip.filter((eq) => bandIndexByTag.get(eq.tag) === areaIndex);
  const eqByTagHere = new Map(eqHere.map((eq) => [eq.tag, eq]));
  const tagSet = new Set(eqHere.map((eq) => eq.tag));
  const bands = getSheetBands(layout);
  const sheetBand = bands[areaIndex] || { left: layout.plotLeft, right: layout.plotRight, width: layout.plotRight - layout.plotLeft };

  // Shallow-clone intra-area lines so per-sheet bridge hops never mutate global layout.
  const lineLayouts = [];
  const sheetLineNumbers = new Set();
  for (const l of layout.lineLayouts) {
    const fromTag = l.config.from && l.config.from.tag;
    const toTag = l.config.to && l.config.to.tag;
    if (tagSet.has(fromTag) && tagSet.has(toTag)) {
      lineLayouts.push(
        Object.assign({}, l, {
          path: l.path.map((p) => [p[0], p[1]]),
          segs: l.segs.map((s) => Object.assign({}, s)),
          hops: new Map()
        })
      );
      sheetLineNumbers.add(l.config.lineNumber);
    }
  }

  const linesByNumAll = new Map();
  if (cfg && Array.isArray(cfg.lines)) {
    for (const ln of cfg.lines) linesByNumAll.set(ln.lineNumber, ln);
  }
  for (const l of layout.lineLayouts) {
    linesByNumAll.set(l.config.lineNumber, l.config);
  }

  // Off-page connectors: anchor each link on the left or right border of the sheet's own band,
  // ordered top-to-bottom by its local equipment nozzle height with >= 18 mm vertical separation.
  const rawLinks = crossArea
    .filter((c) => c.fromIndex === areaIndex || c.toIndex === areaIndex)
    .map((c) => {
      const direction = c.fromIndex === areaIndex ? 'to' : 'from';
      const counterpartIndex = c.fromIndex === areaIndex ? c.toIndex : c.fromIndex;
      const counterpartArea = c.fromIndex === areaIndex ? c.toArea : c.fromArea;
      const toward = counterpartIndex > areaIndex ? 1 : -1;
      const ln = linesByNumAll.get(c.lineNumber) || {};
      const endSpec = direction === 'to' ? ln.from : ln.to;
      const localEq = endSpec ? eqByTagHere.get(endSpec.tag) : null;
      const localNozzleId = endSpec ? endSpec.nozzle : null;
      const localPt = localEq && localNozzleId ? localEq.worldNozzles[localNozzleId] : null;
      const localSide = localEq && localNozzleId && localEq.nozzles[localNozzleId] ? localEq.nozzles[localNozzleId].side : toward > 0 ? 'right' : 'left';
      return {
        id: c.id,
        lineNumber: c.lineNumber,
        fromArea: c.fromArea,
        toArea: c.toArea,
        direction,
        counterpartArea,
        counterpartIndex,
        edgeBandIndex: Math.max(areaIndex, counterpartIndex),
        toward,
        localEq,
        localNozzleId,
        localPt,
        localSide,
        config: ln,
        y: layout.plotTop + 40,
        bx: toward > 0 ? sheetBand.right : sheetBand.left
      };
    });

  const assignSideYs = (sideLinks) => {
    sideLinks.sort((a, b) => {
      const ya = a.localPt ? a.localPt[1] : layout.plotTop + 40;
      const yb = b.localPt ? b.localPt[1] : layout.plotTop + 40;
      return ya - yb || a.lineNumber.localeCompare(b.lineNumber);
    });
    const usedYs = [];
    const yLo = layout.plotTop + 34;
    const yHi = layout.plotBottom - 26;
    for (const op of sideLinks) {
      const base = Math.max(yLo, Math.min(yHi, Math.round(op.localPt ? op.localPt[1] : yLo + usedYs.length * 18)));
      let chosen = base;
      for (let d = 0; d <= 400; d += 4) {
        const c1 = Math.min(yHi, base + d);
        if (c1 >= yLo && usedYs.every((u) => Math.abs(u - c1) >= 18)) {
          chosen = c1;
          break;
        }
        const c2 = Math.max(yLo, base - d);
        if (c2 <= yHi && usedYs.every((u) => Math.abs(u - c2) >= 18)) {
          chosen = c2;
          break;
        }
      }
      op.y = chosen;
      usedYs.push(chosen);
    }
  };
  const leftLinks = rawLinks.filter((op) => op.toward < 0);
  const rightLinks = rawLinks.filter((op) => op.toward > 0);
  assignSideYs(leftLinks);
  assignSideYs(rightLinks);
  const offPageLinks = rawLinks;

  // Compute orthogonal process leads from each local nozzle to its off-page connector tail.
  const sheetObs = [];
  for (const eq of eqHere) {
    for (const rc of equipmentObstacleRects(eq)) sheetObs.push(rc);
  }
  const sheetGrid = buildRouteGrid(sheetObs);
  const leadBounds = {
    xMin: Math.max(layout.plotLeft, sheetBand.left - 1),
    xMax: Math.min(layout.plotRight, sheetBand.right + 1),
    yMin: layout.plotTop + 18,
    yMax: layout.plotBottom - 4
  };
  const offPageLeads = [];
  const priorLeadSegs = [];
  let sheetLeadCollisionCount = 0;
  const leadCollisionFindings = [];
  for (const l of lineLayouts) {
    for (let i = 1; i < l.path.length - 2; i++) {
      const ax = lineAxisOf(l.path[i], l.path[i + 1]);
      if (!ax) continue;
      priorLeadSegs.push({
        li: -1,
        axis: ax,
        coord: ax === 'h' ? l.path[i][1] : l.path[i][0],
        lo: ax === 'h' ? Math.min(l.path[i][0], l.path[i + 1][0]) : Math.min(l.path[i][1], l.path[i + 1][1]),
        hi: ax === 'h' ? Math.max(l.path[i][0], l.path[i + 1][0]) : Math.max(l.path[i][1], l.path[i + 1][1])
      });
    }
  }

  for (const op of offPageLinks) {
    if (!op.localEq || !op.localPt) continue;
    const bx = Math.round(op.bx);
    const tail = [bx, op.y];
    const dirLocal = NOZZLE_DIR[op.localSide] || [op.toward, 0];
    const fromPt = op.direction === 'to' ? op.localPt : tail;
    const toPt = op.direction === 'to' ? tail : op.localPt;
    const fromSide = op.direction === 'to' ? op.localSide : null;
    const toSide = op.direction === 'to' ? null : op.localSide;

    const rawPath = routeLeadPath(
      fromPt,
      fromSide,
      toPt,
      toSide,
      sheetObs,
      equipmentObstacleRects(op.localEq),
      sheetGrid,
      leadBounds,
      op.direction === 'to' ? dirLocal : [0, 0],
      op.direction === 'to' ? [0, 0] : dirLocal
    );
    const stubRec = op.localNozzleId ? nozzleStubForAnchor(op.localPt, op.localEq, op.localNozzleId) : null;
    const leadEntry = {
      opcId: op.id,
      config: op.config,
      path: rawPath,
      stubs: stubRec ? [stubRec] : [],
      dir0: op.direction === 'to' ? dirLocal : null,
      dirN: op.direction === 'from' ? dirLocal : null,
      hops: new Map()
    };
    for (let si = 1; si < leadEntry.path.length - 2; si++) {
      const ax = lineAxisOf(leadEntry.path[si], leadEntry.path[si + 1]);
      if (!ax) continue;
      const coord = ax === 'h' ? leadEntry.path[si][1] : leadEntry.path[si][0];
      const lo = ax === 'h' ? Math.min(leadEntry.path[si][0], leadEntry.path[si + 1][0]) : Math.min(leadEntry.path[si][1], leadEntry.path[si + 1][1]);
      const hi = ax === 'h' ? Math.max(leadEntry.path[si][0], leadEntry.path[si + 1][0]) : Math.max(leadEntry.path[si][1], leadEntry.path[si + 1][1]);
      const clash = priorLeadSegs.some(
        (s) => s.axis === ax && Math.abs(s.coord - coord) < 6.5 && Math.min(s.hi, hi) - Math.max(s.lo, lo) > 1.0
      );
      if (clash) {
        shiftSegmentIntoFreeLane(leadEntry, si, 8, sheetGrid, sheetObs, priorLeadSegs, leadBounds);
      }
      const nCoord = ax === 'h' ? leadEntry.path[si][1] : leadEntry.path[si][0];
      const nLo = ax === 'h' ? Math.min(leadEntry.path[si][0], leadEntry.path[si + 1][0]) : Math.min(leadEntry.path[si][1], leadEntry.path[si + 1][1]);
      const nHi = ax === 'h' ? Math.max(leadEntry.path[si][0], leadEntry.path[si + 1][0]) : Math.max(leadEntry.path[si][1], leadEntry.path[si + 1][1]);
      priorLeadSegs.push({ axis: ax, coord: nCoord, lo: nLo, hi: nHi });
    }
    leadEntry.path = simplifyOrthoPath(leadEntry.path);
    const info = segmentInfo(leadEntry.path);
    leadEntry.segs = info.segs;
    leadEntry.total = info.total;
    leadEntry.arrow = info.segs.length > 0 ? pointAtLength(info.segs, info.total / 2) : null;
    // FIP-12 PID-1: collision-check every computed off-page lead path against the
    // sheet's own obstacle rects (nozzle stub-excused, same as process lines) and
    // report the findings instead of silently routing through equipment.
    const leadHits = pathCollisions(leadEntry.path, sheetObs, leadEntry.stubs);
    if (leadHits.length > 0) {
      sheetLeadCollisionCount += leadHits.length;
      for (const hit of leadHits) {
        leadCollisionFindings.push({
          opcId: leadEntry.opcId,
          lineNumber: (leadEntry.config && leadEntry.config.lineNumber) || '',
          segIndex: hit.segIndex,
          obstacleTag: (hit.box && hit.box.eqTag) || ''
        });
      }
    }
    offPageLeads.push(leadEntry);
  }

  // Valves: clone entries and place cross-area valves onto their local off-page pipe leads.
  const crossByLineNumber = new Map(crossArea.map((c) => [c.lineNumber, c]));
  const leadByLineNumber = new Map(offPageLeads.map((ld) => [ld.config && ld.config.lineNumber, ld]));
  const valvesByTag = new Map();
  const sheetPlacedValves = [];
  const leadValveObs = sheetObs.slice();
  for (const op of offPageLinks) {
    const g = offPageGeom(op, { plotLeft: layout.plotLeft, plotRight: layout.plotRight });
    leadValveObs.push({
      x1: Math.min(g.inner, g.outer, g.tx - 24) - 2,
      y1: op.y - 9,
      x2: Math.max(g.inner, g.outer, g.tx + 24) + 2,
      y2: op.y + 9
    });
  }
  for (const [, v] of layout.valvesByTag) {
    const cross = crossByLineNumber.get(v.lineNumber);
    let keep = false;
    if (cross) {
      keep = cross.fromIndex === areaIndex;
    } else if (sheetLineNumbers.has(v.lineNumber)) {
      keep = true;
    } else {
      const ends = lineEndsByNumber.get(v.lineNumber);
      const fromIdx = ends ? bandIndexByTag.get(ends.from) : undefined;
      const toIdx = ends ? bandIndexByTag.get(ends.to) : undefined;
      const anchorIdx = fromIdx !== undefined ? fromIdx : toIdx !== undefined ? toIdx : 0;
      keep = anchorIdx === areaIndex;
    }
    if (!keep) continue;
    const copy = Object.assign({}, v);
    if (cross) {
      const lead = leadByLineNumber.get(v.lineNumber);
      if (lead && lead.segs && lead.segs.length > 0) {
        if (copy.type === 'psv' && lead.path.length >= 2) {
          const p0 = lead.path[0];
          const p1 = lead.path[1];
          const segYLo = Math.min(p0[1], p1[1]);
          const segYHi = Math.max(p0[1], p1[1]);
          const targetY = Math.max(layout.plotTop + 36, Math.min(layout.plotBottom - 16, p1[1]));
          copy.x = p1[0];
          copy.y = segYHi > segYLo ? Math.max(segYLo, Math.min(segYHi, targetY)) : p1[1];
          copy.angle = lead.segs[0].deg;
          copy.turnSign = lead.path[2] ? Math.sign(lead.path[2][0] - p1[0]) : 1;
        } else {
          let bestPt = { x: copy.x, y: copy.y, angle: 0 };
          let bestScore = Infinity;
          for (const s of lead.segs) {
            if (s.len < 12) continue;
            for (const fr of [0.5, 0.35, 0.65, 0.25, 0.75, 0.18, 0.82]) {
              const px = s.x1 + (s.x2 - s.x1) * fr;
              const py = s.y1 + (s.y2 - s.y1) * fr;
              const vbox = valveSymbolBox({ x: px, y: py, angle: s.deg, type: copy.type, actuator: copy.actuator });
              const hitsObs = leadValveObs.some(
                (ob) => vbox.x1 - 1 < ob.x2 && ob.x1 - 1 < vbox.x2 && vbox.y1 - 1 < ob.y2 && ob.y1 - 1 < vbox.y2
              );
              const nearV = sheetPlacedValves.some((pv) => Math.hypot(pv.x - px, pv.y - py) < 24);
              const edgeDist = Math.min(fr * s.len, (1 - fr) * s.len);
              const sc = (hitsObs ? 1e5 : 0) + (nearV ? 2e4 : 0) + (edgeDist < 8 ? 500 : 0) - s.len * 0.2;
              if (sc < bestScore) {
                bestScore = sc;
                bestPt = { x: px, y: py, angle: s.deg };
              }
            }
          }
          copy.x = bestPt.x;
          copy.y = bestPt.y;
          copy.angle = bestPt.angle;
        }
      }
    }
    valvesByTag.set(copy.tag, copy);
    sheetPlacedValves.push(copy);
  }

  // Shift lead arrows away from any valves sitting on that off-page lead.
  for (const lead of offPageLeads) {
    const lnum = lead.config && lead.config.lineNumber;
    const lValves = sheetPlacedValves.filter((pv) => pv.lineNumber === lnum);
    if (lValves.length === 0 || !lead.segs || lead.segs.length === 0) continue;
    let bestArrow = lead.arrow;
    let bestScore = Infinity;
    for (const s of lead.segs) {
      if (s.len < 10) continue;
      for (const fr of [0.5, 0.3, 0.7, 0.2, 0.8]) {
        const ax = s.x1 + (s.x2 - s.x1) * fr;
        const ay = s.y1 + (s.y2 - s.y1) * fr;
        const nearV = lValves.some((pv) => Math.hypot(pv.x - ax, pv.y - ay) < 13);
        const sc = (nearV ? 5000 : 0) + Math.abs(fr - 0.5) * 10;
        if (sc < bestScore) {
          bestScore = sc;
          bestArrow = { x: ax, y: ay, deg: s.deg };
        }
      }
    }
    lead.arrow = bestArrow;
  }

  // Shallow-clone sheet instruments and refine any bubble that overlaps sheet off-page leads or relocated valves.
  const rawSheetInsts = layout.instrumentLayouts.filter(
    (inst) => inst.parent && bandIndexByTag.get(inst.parent.tag) === areaIndex
  );
  const instCloneByOrig = new Map();
  const instrumentLayouts = rawSheetInsts.map((inst) => {
    const cl = Object.assign({}, inst);
    instCloneByOrig.set(inst, cl);
    return cl;
  });
  const sheetAllSegs = [];
  for (const l of lineLayouts) {
    for (const s of l.segs) sheetAllSegs.push(s);
  }
  for (const ld of offPageLeads) {
    for (const s of ld.segs) sheetAllSegs.push(s);
  }
  const sheetValveBoxes = sheetPlacedValves.map((pv) => valveSymbolBox(pv));
  const instBoundsHere = {
    xMin: sheetBand.left + 8,
    xMax: sheetBand.right - 8,
    yMin: layout.plotTop + 26,
    yMax: layout.plotBottom - 12
  };
  for (let ii = 0; ii < instrumentLayouts.length; ii++) {
    const inst = instrumentLayouts[ii];
    const x1 = inst.x - 5.2;
    const y1 = inst.y - 5.2;
    const x2 = inst.x + 5.2;
    const y2 = inst.y + 5.6;
    const hitsPipe = sheetAllSegs.some((seg) => orthoSegBoxDistance([seg.x1, seg.y1], [seg.x2, seg.y2], { x1, y1, x2, y2 }) < 2.0);
    const hitsV = sheetValveBoxes.some((vb) => x1 - 1.5 < vb.x2 && vb.x1 - 1.5 < x2 && y1 - 1.5 < vb.y2 && vb.y1 - 1.5 < y2);
    const hitsSib = instrumentLayouts.some((o, oi) => oi !== ii && Math.abs(o.x - inst.x) < 11 && Math.abs(o.y - inst.y) < 11);
    if (!hitsPipe && !hitsV && !hitsSib) continue;
    const nzId = inst.config.connectedTo && inst.config.connectedTo.nozzle;
    const nzDef = inst.parent && nzId && inst.parent.nozzles ? inst.parent.nozzles[nzId] : null;
    const nzDir = NOZZLE_DIR[nzDef ? nzDef.side : 'right'] || [1, 0];
    const nozzlePt = inst.nozzlePt || [inst.x, inst.y];
    const prefDist = inst.isCtrl ? 22 : 14;
    const siblings = instrumentLayouts.filter((_, oi) => oi !== ii);
    const [nx, ny] = pickBubblePosition(
      nozzlePt,
      nzDir,
      prefDist,
      instBoundsHere,
      sheetObs,
      sheetAllSegs,
      sheetValveBoxes,
      siblings,
      null
    );
    inst.x = nx;
    inst.y = ny;
  }

  const loopLayouts = [];
  for (const lp of layout.loopLayouts) {
    const sensor = instCloneByOrig.get(lp.sensor);
    const controller = instCloneByOrig.get(lp.controller);
    const finalTag = (lp.config && lp.config.finalElementTag) || (lp.finalEl && lp.finalEl.tag);
    const finalEl = valvesByTag.get(finalTag);
    if (!sensor || !controller || !finalEl) continue;
    loopLayouts.push(Object.assign({}, lp, { sensor, controller, finalEl }));
  }

  const view = {
    equip: eqHere,
    lineLayouts,
    offPageLeads,
    leadCollisionCount: sheetLeadCollisionCount,
    leadCollisionFindings,
    valvesByTag,
    instrumentLayouts,
    loopLayouts,
    obstacleRects: layout.obstacleRects || [],
    routeGrid: layout.routeGrid || null,
    laneBounds: layout.laneBounds || null,
    plotLeft: layout.plotLeft,
    plotRight: layout.plotRight,
    plotTop: layout.plotTop,
    plotBottom: layout.plotBottom,
    bandW: layout.bandW,
    bandRects: layout.bandRects,
    areaCount: layout.areaCount,
    sortedAreas: [area],
    sheetAreaIndices: [areaIndex],
    offPageLinks
  };
  prepareSheetGeometryAndAnnotations(view);
  return view;
}

function offPageGeom(op, view) {
  const bands = getSheetBands(view);
  const bandIdx = view.sheetAreaIndices ? view.sheetAreaIndices[0] : 0;
  const band = bands[bandIdx] || bands[0];
  const bx = op.bx !== undefined ? op.bx : op.toward > 0 ? band.right : band.left;
  const toward = op.toward !== undefined ? op.toward : op.counterpartIndex > bandIdx ? 1 : -1;
  const avail = toward > 0 ? view.plotRight - bx : bx - view.plotLeft;
  const stubLen = avail >= 56 ? 20 : Math.max(8, Math.min(18, avail - 36));
  const inner = bx;
  const outer = bx + toward * stubLen;
  const placeBeside = avail >= stubLen + 36;
  const tx = placeBeside ? outer + toward * 3 : bx + toward * (stubLen * 0.5);
  const anchor = placeBeside ? (toward > 0 ? 'start' : 'end') : 'middle';
  return { bx, toward, inner, outer, tx, anchor, placeBeside };
}

function prepareSheetGeometryAndAnnotations(view) {
  if (view._prepared) return view;
  view._prepared = true;

  // Compute sheet-local bridge loops for intra-area lines.
  view.bridgeStats = insertBridgeLoops(view.lineLayouts);

  // Also check proper crossings between offPageLeads and intra-area lines / other leads,
  // adding semicircular hops on offPageLeads first, falling back to the crossed mate if crowded.
  const tryLeadHop = (target, segIndex, isHoriz, center) => {
    const pA = target.path[segIndex];
    const pB = target.path[segIndex + 1];
    const axis = isHoriz ? 0 : 1;
    const lo = Math.min(pA[axis], pB[axis]);
    const hi = Math.max(pA[axis], pB[axis]);
    if (hi - lo < 2 * ROUTE_ARC_R + 1.0) return false;
    const margin = Math.min(0.6, (hi - lo - 2 * ROUTE_ARC_R) / 2);
    const c = Math.min(Math.max(center, lo + ROUTE_ARC_R + margin), hi - ROUTE_ARC_R - margin);
    const list = target.hops.get(segIndex) || [];
    const overlaps = list.some((prev) => c - ROUTE_ARC_R < prev.b + 0.3 && prev.a < c + ROUTE_ARC_R + 0.3);
    if (overlaps) return false;
    list.push({ a: c - ROUTE_ARC_R, b: c + ROUTE_ARC_R });
    list.sort((p, q) => p.a - q.a);
    target.hops.set(segIndex, list);
    return true;
  };
  const combinedForLeads = [];
  view.lineLayouts.forEach((l) => combinedForLeads.push({ kind: 'line', ref: l }));
  (view.offPageLeads || []).forEach((ld) => combinedForLeads.push({ kind: 'lead', ref: ld }));
  for (let a = 0; a < combinedForLeads.length; a++) {
    const itemA = combinedForLeads[a];
    for (let b = a + 1; b < combinedForLeads.length; b++) {
      const itemB = combinedForLeads[b];
      if (itemA.kind === 'line' && itemB.kind === 'line') continue;
      const host = itemB.kind === 'lead' ? itemB.ref : itemA.ref;
      const other = host === itemB.ref ? itemA.ref : itemB.ref;
      const pH = host.path;
      const pO = other.path;
      for (let ih = 0; ih < pH.length - 1; ih++) {
        const axH = lineAxisOf(pH[ih], pH[ih + 1]);
        for (let io = 0; io < pO.length - 1; io++) {
          const axO = lineAxisOf(pO[io], pO[io + 1]);
          if (!axH || !axO || axH === axO) continue;
          const h = axH === 'h' ? [pH[ih], pH[ih + 1]] : [pO[io], pO[io + 1]];
          const v = axH === 'v' ? [pH[ih], pH[ih + 1]] : [pO[io], pO[io + 1]];
          const cx = v[0][0];
          const cy = h[0][1];
          if (
            cx > Math.min(h[0][0], h[1][0]) + ROUTE_CROSSING_MARGIN_MM &&
            cx < Math.max(h[0][0], h[1][0]) - ROUTE_CROSSING_MARGIN_MM &&
            cy > Math.min(v[0][1], v[1][1]) + ROUTE_CROSSING_MARGIN_MM &&
            cy < Math.max(v[0][1], v[1][1]) - ROUTE_CROSSING_MARGIN_MM
          ) {
            if (!tryLeadHop(host, ih, axH === 'h', axH === 'h' ? cx : cy)) {
              tryLeadHop(other, io, axO === 'h', axO === 'h' ? cx : cy);
            }
          }
        }
      }
    }
  }

  // Compute collision-free orthogonal impulse and control-loop signal routes.
  const eqObsHere = [];
  for (const eq of view.equip) {
    for (const ob of equipmentObstacleRects(eq)) eqObsHere.push(ob);
  }
  const bubBoxesAll = view.instrumentLayouts.map((inst) => ({
    x1: inst.x - 4.8,
    y1: inst.y - 4.8,
    x2: inst.x + 4.8,
    y2: inst.y + 5.2,
    inst
  }));
  for (const inst of view.instrumentLayouts) {
    const ic = inst.config;
    const parent = inst.parent;
    const nzId = ic.connectedTo && ic.connectedTo.nozzle;
    const nozzlePt = inst.nozzlePt || (parent && nzId ? parent.worldNozzles[nzId] : null);
    if (nozzlePt) {
      const nzDef = parent && nzId && parent.nozzles ? parent.nozzles[nzId] : null;
      const nzDir = nzDef ? NOZZLE_DIR[nzDef.side] || [0, 0] : [Math.sign(inst.x - parent.cx) || 1, 0];
      inst.impulsePath = orthoImpulsePath(nozzlePt, nzDir, inst.x, inst.y);
    }
  }
  for (const lp of view.loopLayouts) {
    const extraObs = bubBoxesAll
      .filter((b) => b.inst !== lp.sensor && b.inst !== lp.controller)
      .map((b) => ({ x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 }));
    const sameSensorCtrl =
      lp.sensor === lp.controller || Math.hypot(lp.sensor.x - lp.controller.x, lp.sensor.y - lp.controller.y) < 1;
    if (!sameSensorCtrl) {
      lp.sensorToCtrlPath = orthoSignalRoute(
        [lp.sensor.x, lp.sensor.y],
        [lp.controller.x, lp.controller.y],
        eqObsHere,
        extraObs
      );
    }
    lp.ctrlToFinalPath = orthoSignalRoute(
      [lp.controller.x, lp.controller.y],
      [lp.finalEl.x, lp.finalEl.y],
      eqObsHere,
      extraObs
    );
  }

  // Unified non-overlapping plot annotation planner.
  const occupied = [];
  const boxesHit = (a, b, pad = 0.8) =>
    a.x1 - pad < b.x2 && b.x1 - pad < a.x2 && a.y1 - pad < b.y2 && b.y1 - pad < a.y2;

  // Reserve header strip, bottom border, all symbols, valves, bubbles, and off-page connectors.
  occupied.push({ x1: view.plotLeft, y1: view.plotTop, x2: view.plotRight, y2: view.plotTop + 14 });
  occupied.push({ x1: view.plotLeft, y1: view.plotBottom - 3, x2: view.plotRight, y2: view.plotBottom + 20 });

  for (const eq of view.equip) {
    occupied.push({ x1: eq.cx - eq.w / 2, y1: eq.cy - eq.h / 2, x2: eq.cx + eq.w / 2, y2: eq.cy + eq.h / 2 });
    const trimPl = getEquipmentTrimPlacement(eq, eq.w, eq.h);
    if (trimPl) {
      for (const lb of trimPl.localBoxes) {
        occupied.push({ x1: eq.cx + lb.x1, y1: eq.cy + lb.y1, x2: eq.cx + lb.x2, y2: eq.cy + lb.y2 });
      }
    }
    for (const id of Object.keys(eq.worldNozzles)) {
      const pt = eq.worldNozzles[id];
      occupied.push({ x1: pt[0] - 2, y1: pt[1] - 2, x2: pt[0] + 2, y2: pt[1] + 2 });
    }
  }
  for (const [, v] of view.valvesByTag) {
    occupied.push(valveSymbolBox(v));
  }
  for (const inst of view.instrumentLayouts) {
    occupied.push({ x1: inst.x - 5.0, y1: inst.y - 5.0, x2: inst.x + 5.0, y2: inst.y + 5.5 });
  }
  for (const op of view.offPageLinks || []) {
    const g = offPageGeom(op, view);
    const xLo = Math.min(g.inner, g.outer) - 2;
    const xHi = Math.max(g.inner, g.outer) + 2;
    occupied.push({ x1: xLo, y1: op.y - 4, x2: xHi, y2: op.y + 4 });
    const tyTop = g.placeBeside ? op.y - 3.6 : op.y - 7.8;
    const tyMid = g.placeBeside ? op.y + 0.4 : op.y - 4.0;
    const tyBot = g.placeBeside ? op.y + 4.2 : op.y + 6.4;
    occupied.push(estPlotTextBox(g.tx, tyTop, op.id, { size: 2.8, weight: 'bold', anchor: g.anchor }));
    occupied.push(
      estPlotTextBox(g.tx, tyMid, `${op.direction === 'to' ? 'TO' : 'FROM'} ${op.counterpartArea}`, {
        size: 2.2,
        anchor: g.anchor
      })
    );
    occupied.push(estPlotTextBox(g.tx, tyBot, op.lineNumber, { size: 2.0, anchor: g.anchor }));
  }

  // Collect all stroke segments inside plot for soft stroke-avoidance scoring.
  const allStrokes = [];
  for (const l of view.lineLayouts) {
    for (let i = 0; i < l.path.length - 1; i++) allStrokes.push([l.path[i], l.path[i + 1]]);
  }
  for (const ld of view.offPageLeads || []) {
    for (let i = 0; i < ld.path.length - 1; i++) allStrokes.push([ld.path[i], ld.path[i + 1]]);
  }
  for (const inst of view.instrumentLayouts) {
    if (inst.impulsePath) {
      for (let i = 0; i < inst.impulsePath.length - 1; i++) {
        allStrokes.push([inst.impulsePath[i], inst.impulsePath[i + 1]]);
      }
    }
  }
  // Control-loop signal paths are routed above (sensor->controller, controller->final)
  // and must be visible to the annotation planner, otherwise tag labels land on their
  // own signal legs. Include them in stroke-avoidance scoring.
  for (const lp of view.loopLayouts || []) {
    for (const key of ['sensorToCtrlPath', 'ctrlToFinalPath']) {
      const p = lp[key];
      if (Array.isArray(p)) {
        for (let i = 0; i < p.length - 1; i++) allStrokes.push([p[i], p[i + 1]]);
      }
    }
  }

  const hitsAnyStroke = (box) =>
    allStrokes.some(([p1, p2]) => orthoSegBoxDistance(p1, p2, box) < 1.1);

  const inPlotBox = (box) =>
    box.x1 >= view.plotLeft + 2 &&
    box.x2 <= view.plotRight - 2 &&
    box.y1 >= view.plotTop + 15 &&
    box.y2 <= view.plotBottom - 2;

  const plannedTexts = [];
  const placeText = (str, baseOpts, candidates) => {
    if (!str) return null;
    let best = null;
    let bestScore = Infinity;
    for (let ci = 0; ci < candidates.length; ci++) {
      const c = candidates[ci];
      const opts = Object.assign({}, baseOpts, c.opts || {});
      const box = estPlotTextBox(c.x, c.y, str, opts);
      const out = inPlotBox(box) ? 0 : 1;
      // Pad 0.3 keeps the planner strictly stronger than the QA gates (text/text
      // flags overlap > 0.2, text/equipment > 0.5) while no longer rejecting
      // candidates that merely graze a neighbour box within 0.8 mm.
      const boxHits = occupied.reduce((n, ob) => n + (boxesHit(box, ob, 0.3) ? 1 : 0), 0);
      const strokeHit = hitsAnyStroke(box) ? 1 : 0;
      const sc = boxHits * 1e5 + out * 5e4 + strokeHit * 400 + ci * 2;
      if (sc < bestScore) {
        bestScore = sc;
        best = { x: c.x, y: c.y, str, opts, box };
        if (sc === ci * 2) break;
      }
    }
    if (!best) return null;
    occupied.push(best.box);
    plannedTexts.push({ x: best.x, y: best.y, str: best.str, opts: best.opts });
    return best;
  };

  // 1. Equipment tags, vessel captions, and battery-limit labels.
  for (const eq of view.equip) {
    if (!eq.isBoundary && eq.type !== 'battery_limit') {
      placeText(
        eq.tag,
        { size: 3.3, weight: 'bold', anchor: 'middle', fill: '#1a1a1a' },
        [
          { x: eq.cx, y: eq.cy + eq.h / 2 + 6.5 },
          { x: eq.cx - 5, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'end' } },
          { x: eq.cx + 5, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'start' } },
          { x: eq.cx - eq.w / 2 - 3, y: eq.cy + eq.h / 2 + 4, opts: { anchor: 'end' } },
          { x: eq.cx + eq.w / 2 + 3, y: eq.cy + eq.h / 2 + 4, opts: { anchor: 'start' } },
          { x: eq.cx, y: eq.cy - eq.h / 2 - 4.5 },
          { x: eq.cx, y: eq.cy + eq.h / 2 + 12 }
        ]
      );
      if (eq.type === 'horizontal_vessel' || eq.type === 'vertical_separator' || eq.type === 'slug_catcher') {
        placeText(
          eq.type.replace(/_/g, ' '),
          { size: 2.2, anchor: 'middle', fill: '#666' },
          [
            { x: eq.cx, y: eq.cy - eq.h / 2 - 4 },
            { x: eq.cx - 6, y: eq.cy - eq.h / 2 - 4, opts: { anchor: 'end' } },
            { x: eq.cx + 6, y: eq.cy - eq.h / 2 - 4, opts: { anchor: 'start' } },
            { x: eq.cx - eq.w / 2 - 2, y: eq.cy - eq.h / 2 + 2, opts: { anchor: 'end' } },
            { x: eq.cx + eq.w / 2 + 2, y: eq.cy - eq.h / 2 + 2, opts: { anchor: 'start' } },
            { x: eq.cx - eq.w / 2 - 2, y: eq.cy, opts: { anchor: 'end' } },
            { x: eq.cx + eq.w / 2 + 2, y: eq.cy, opts: { anchor: 'start' } },
            { x: eq.cx, y: eq.cy + eq.h / 2 + 12 }
          ]
        );
      }
    } else {
      const desc = eq.description || '';
      const toMatch = desc.match(/\bto\s+([^,()]+)/i);
      const fromMatch = desc.match(/\bfrom\s+([^,()]+)/i);
      const targetUnit =
        eq.toUnit || (toMatch ? toMatch[1].trim() : eq.fromUnit || (fromMatch ? fromMatch[1].trim() : ''));
      const isFrom = Boolean(eq.fromUnit || fromMatch || (eq.nozzles && eq.nozzles.N1 && eq.nozzles.N1.side === 'right'));
      const prefix = isFrom ? 'FROM' : 'TO';
      const dwgRef =
        eq.toDwg || eq.fromDwg || (eq.continuation && (eq.continuation.toDwg || eq.continuation.fromDwg)) || '';
      const innerTextX = isFrom ? eq.cx + 2 : eq.cx - 2;

      // Inner chevron text sits strictly inside the already-reserved chevron rectangle.
      const rawBlDest = `${prefix} ${targetUnit ? targetUnit.slice(0, 18).trim() : 'NEXT PG'}`;
      const blDestFs = rawBlDest.length > 14 ? 1.55 : 1.9;
      plannedTexts.push({
        x: innerTextX,
        y: eq.cy - 1.2,
        str: rawBlDest,
        opts: { size: blDestFs, weight: 'bold', anchor: 'middle', fill: '#0f172a' }
      });
      if (dwgRef) {
        plannedTexts.push({
          x: innerTextX,
          y: eq.cy + 3.8,
          str: dwgRef.slice(0, 16),
          opts: { size: 1.7, weight: 'bold', anchor: 'middle', fill: '#2563eb' }
        });
      }
      placeText(
        eq.tag,
        { size: 2.7, weight: 'bold', anchor: 'middle', fill: '#1a1a1a' },
        [
          { x: eq.cx, y: eq.cy - eq.h / 2 - 4.5 },
          { x: eq.cx - eq.w / 2 - 3, y: eq.cy - 2, opts: { anchor: 'end' } },
          { x: eq.cx + eq.w / 2 + 3, y: eq.cy - 2, opts: { anchor: 'start' } }
        ]
      );
      if (desc) {
        const shortDesc = desc.length > 36 ? desc.slice(0, 35) + '…' : desc;
        placeText(
          shortDesc,
          { size: 1.95, anchor: 'middle', fill: '#475569' },
          [
            { x: eq.cx, y: eq.cy + eq.h / 2 + 6.5 },
            { x: eq.cx + eq.w / 2 + 3, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'start' } },
            { x: eq.cx - eq.w / 2 - 3, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'end' } },
            { x: eq.cx, y: eq.cy + eq.h / 2 + 12 },
            { x: eq.cx - eq.w / 2 - 26, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'end' } },
            { x: eq.cx + eq.w / 2 + 26, y: eq.cy + eq.h / 2 + 6.5, opts: { anchor: 'start' } }
          ]
        );
      }
    }
  }

  // 2. Valve tags & size/state/setPressure sub-labels.
  for (const [tag, v] of view.valvesByTag) {
    const vb = valveSymbolBox(v);
    const vertical = Math.abs(Math.abs(valveNormalizedOrientation(v.type, v.angle, v.turnSign).angle) - 90) < 1;
    const subParts = [];
    if (v.sizeIn) subParts.push(`${v.sizeIn}"`);
    if (v.state) subParts.push(v.state);
    if ((v.type === 'psv' || v.type === 'prv' || v.type === 'tsv') && v.setPressureBarg !== undefined) {
      subParts.push(`Set: ${v.setPressureBarg} barg`);
    }
    const subStr = subParts.join(' ');
    const sideFirst = [
      { x: vb.x2 + 2.8, y: v.y - 1.5, opts: { anchor: 'start' } },
      { x: vb.x1 - 2.8, y: v.y - 1.5, opts: { anchor: 'end' } },
      { x: vb.x2 + 2.8, y: vb.y1 - 1.0, opts: { anchor: 'start' } },
      { x: vb.x1 - 2.8, y: vb.y1 - 1.0, opts: { anchor: 'end' } },
      { x: vb.x2 + 2.8, y: vb.y2 + 3.0, opts: { anchor: 'start' } },
      { x: vb.x1 - 2.8, y: vb.y2 + 3.0, opts: { anchor: 'end' } }
    ];
    const vertFirst = [
      { x: v.x, y: vb.y1 - 2.2 },
      { x: v.x, y: vb.y2 + 4.2 },
      { x: v.x, y: vb.y1 - 7.5 },
      { x: v.x, y: vb.y2 + 9.0 }
    ];
    const tagCandidates = vertical ? sideFirst.concat(vertFirst) : [vertFirst[0]].concat(sideFirst.slice(0, 2), vertFirst.slice(1), sideFirst.slice(2));
    const placedTag = placeText(tag, { size: 2.4, weight: 'bold', anchor: 'middle', fill: '#1a1a1a' }, tagCandidates);
    if (subStr) {
      const tx = placedTag ? placedTag.x : v.x;
      const ty = placedTag ? placedTag.y : vb.y1 - 2.2;
      const ta = placedTag && placedTag.opts.anchor ? placedTag.opts.anchor : 'middle';
      const subStack =
        ty < vb.y1 - 0.5
          ? { x: tx, y: ty - 3.3, opts: { anchor: ta } }
          : { x: tx, y: ty + 3.3, opts: { anchor: ta } };
      placeText(
        subStr,
        { size: 2.0, weight: 'bold', anchor: ta, fill: '#1a1a1a' },
        [
          subStack,
          { x: vb.x2 + 2.8, y: v.y + 2.5, opts: { anchor: 'start' } },
          { x: vb.x1 - 2.8, y: v.y + 2.5, opts: { anchor: 'end' } },
          { x: v.x, y: vb.y2 + 4.0, opts: { anchor: 'middle' } },
          { x: tx, y: ty - 3.3, opts: { anchor: ta } },
          { x: v.x, y: vb.y2 + 8.5, opts: { anchor: 'middle' } },
          { x: v.x, y: vb.y1 - 11.5, opts: { anchor: 'middle' } },
          { x: vb.x2 + 6.5, y: v.y + 2.5, opts: { anchor: 'start' } },
          { x: vb.x1 - 6.5, y: v.y + 2.5, opts: { anchor: 'end' } },
          { x: v.x, y: vb.y2 + 12, opts: { anchor: 'middle' } }
        ]
      );
    }
  }

  // 3. Instrument external full tags (bubble interior has compact code + loop number).
  for (const inst of view.instrumentLayouts) {
    const ix = inst.x;
    const iy = inst.y;
    placeText(
      inst.config.tag,
      { size: 2.05, anchor: 'start', fill: '#333' },
      [
        { x: ix + 5.6, y: iy + 0.8, opts: { anchor: 'start' } },
        { x: ix - 5.6, y: iy + 0.8, opts: { anchor: 'end' } },
        { x: ix, y: iy - 6.0, opts: { anchor: 'middle' } },
        { x: ix, y: iy + 7.8, opts: { anchor: 'middle' } },
        { x: ix + 5.6, y: iy - 4.0, opts: { anchor: 'start' } },
        { x: ix - 5.6, y: iy - 4.0, opts: { anchor: 'end' } },
        { x: ix + 5.6, y: iy + 5.6, opts: { anchor: 'start' } },
        { x: ix - 5.6, y: iy + 5.6, opts: { anchor: 'end' } },
        { x: ix + 9.5, y: iy + 0.8, opts: { anchor: 'start' } },
        { x: ix - 9.5, y: iy + 0.8, opts: { anchor: 'end' } }
      ]
    );
  }

  // 4. Stream number diamonds (placed before callout pills so pills never cover diamonds).
  const diamonds = [];
  for (const l of view.lineLayouts) {
    const sNum = l.config.streamNumber;
    if (sNum !== undefined && sNum !== null) {
      let bestDm = null;
      let bestScore = Infinity;
      const segsSorted = l.segs.slice().sort((a, b) => b.len - a.len);
      for (const s of segsSorted) {
        if (s.len < 8) continue;
        for (const fr of [0.35, 0.65, 0.5, 0.25, 0.75, 0.18, 0.82]) {
          const sx = s.x1 + (s.x2 - s.x1) * fr;
          const sy = s.y1 + (s.y2 - s.y1) * fr;
          const dBox = { x1: sx - 4.5, y1: sy - 3.5, x2: sx + 4.5, y2: sy + 3.5 };
          const arrowDist = l.arrow ? Math.hypot(l.arrow.x - sx, l.arrow.y - sy) : 99;
          const out = inPlotBox(dBox) ? 0 : 1;
          const hitObs = occupied.reduce((n, ob) => n + (boxesHit(dBox, ob, 0.8) ? 1 : 0), 0);
          const nearArrow = arrowDist < 10 ? 1 : 0;
          const sc = hitObs * 1e4 + out * 5e4 + nearArrow * 2000 + Math.abs(fr - 0.35) * 20;
          if (sc < bestScore) {
            bestScore = sc;
            bestDm = { x: sx, y: sy, box: dBox, streamNumber: sNum };
          }
        }
      }
      if (!bestDm && l.arrow) {
        const sx = l.arrow.x - Math.cos(((l.arrow.deg || 0) * Math.PI) / 180) * 12;
        const sy = l.arrow.y - Math.sin(((l.arrow.deg || 0) * Math.PI) / 180) * 12;
        bestDm = { x: sx, y: sy, box: { x1: sx - 4.5, y1: sy - 3.5, x2: sx + 4.5, y2: sy + 3.5 }, streamNumber: sNum };
      }
      if (bestDm) {
        occupied.push(bestDm.box);
        diamonds.push({ x: bestDm.x, y: bestDm.y, streamNumber: bestDm.streamNumber });
      }
    }
  }

  // 5. Consolidated collision-free 2-line pipeline callout pills (replaces triple-redundant overlapping labels).
  for (const l of view.lineLayouts) {
    const chem = l.config.chemical || inferChemicalFromService(l.config.service, l.config.lineNumber, l.config.class);
    const shortChem = getShortChem(chem);
    const mat = l.config.material || 'CS';
    const sizeStr = l.config.sizeIn ? `${l.config.sizeIn}"-` : '';

    const pBarg = l.config.operatingPressureBarg ?? l.config.pressureBarg;
    const tC = l.config.operatingTemperatureC ?? l.config.temperatureC;
    const flowVal =
      l.config.flowRateTH !== undefined
        ? `${l.config.flowRateTH} t/h`
        : l.config.flowRateKgH !== undefined
          ? `${(l.config.flowRateKgH / 1000).toFixed(1)} t/h`
          : null;
    const ptParts = [];
    if (pBarg !== undefined) ptParts.push(`${pBarg} barg`);
    if (tC !== undefined) ptParts.push(`${tC} °C`);
    if (flowVal) ptParts.push(flowVal);
    const ptStr = ptParts.length > 0 ? ` (${ptParts.join(' | ')})` : '';

    const line1 = `${l.config.lineNumber}${l.config.sizeIn ? ` • ${sizeStr}${mat}` : ''}`;
    const line2 = `${shortChem}${ptStr}`.trim();
    const pillW = Math.max(28, Math.min(48, Math.max(line1.length * 1.42, line2.length * 1.18) + 4));
    const pillH = 8.2;

    const segsByLen = l.segs.slice().sort((a, b) => b.len - a.len);
    const cands = [];
    const clampX = (x) => Math.max(view.plotLeft + pillW / 2 + 2.5, Math.min(view.plotRight - pillW / 2 - 2.5, x));
    const clampY = (y) => Math.max(view.plotTop + 16 + pillH / 2, Math.min(view.plotBottom - pillH / 2 - 2.5, y));

    segsByLen.forEach((s, si) => {
      const horiz = Math.abs(s.deg) <= 45 || Math.abs(s.deg) >= 135;
      for (const fr of [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85]) {
        const px = s.x1 + (s.x2 - s.x1) * fr;
        const py = s.y1 + (s.y2 - s.y1) * fr;
        if (horiz) {
          for (const dy of [-7.0, 7.0, -13.0, 13.0, -20.0, 20.0]) {
            cands.push({ x: clampX(px), y: clampY(py + dy), segPen: si * 25 + Math.abs(dy) * 0.8 + Math.abs(fr - 0.5) * 10 });
          }
        } else {
          for (const dxOff of [pillW / 2 + 4.0, -(pillW / 2 + 4.0), pillW / 2 + 12.0, -(pillW / 2 + 12.0)]) {
            cands.push({ x: clampX(px + dxOff), y: clampY(py), segPen: si * 25 + Math.abs(dxOff) * 0.4 + Math.abs(fr - 0.5) * 10 });
          }
        }
      }
    });

    // Add local grid fallback around longest segment midpoint if all immediate offsets are busy
    if (segsByLen[0]) {
      const s0 = segsByLen[0];
      for (let gx = -40; gx <= 40; gx += 16) {
        for (let gy = -36; gy <= 36; gy += 12) {
          cands.push({ x: clampX(s0.midX + gx), y: clampY(s0.midY + gy), segPen: 200 + Math.hypot(gx, gy) });
        }
      }
    }

    let bestPill = null;
    let bestScore = Infinity;
    for (const c of cands) {
      const box = {
        x1: c.x - pillW / 2,
        y1: c.y - pillH / 2,
        x2: c.x + pillW / 2,
        y2: c.y + pillH / 2
      };
      const out = inPlotBox(box) ? 0 : 1;
      const boxHits = occupied.reduce((n, ob) => n + (boxesHit(box, ob, 1.0) ? 1 : 0), 0);
      const strokeHit = hitsAnyStroke(box) ? 1 : 0;
      const sc = boxHits * 1e6 + out * 5e5 + strokeHit * 4000 + c.segPen;
      if (sc < bestScore) {
        bestScore = sc;
        bestPill = { x: c.x, y: c.y, w: pillW, h: pillH, line1, line2, box };
        if (boxHits === 0 && out === 0 && strokeHit === 0 && c.segPen < 10) break;
      }
    }
    if (bestPill) {
      occupied.push(bestPill.box);
      l.calloutPill = { x: bestPill.x, y: bestPill.y, w: bestPill.w, h: bestPill.h, line1: bestPill.line1, line2: bestPill.line2 };
    }
  }

  view._annotations = plannedTexts;
  view._diamonds = diamonds;
  return view;
}

/**
 * ISA-5.1 off-page connector: arrowed stub attached cleanly at the band boundary
 * of this sheet facing the counterpart area, with labels placed clear of the arrowhead.
 */
function renderOffPageConnectors(view) {
  const parts = [];
  if (!Array.isArray(view.offPageLinks) || view.offPageLinks.length === 0) return '';
  for (const op of view.offPageLinks) {
    const g = offPageGeom(op, view);
    const y = op.y;
    parts.push(
      `<line x1="${r(g.inner)}" y1="${r(y)}" x2="${r(g.outer)}" y2="${r(y)}" stroke="#1a1a1a" stroke-width="1.2"/>`
    );
    const tipX = op.direction === 'to' ? g.outer : g.inner;
    const arrowDir = op.direction === 'to' ? g.toward : -g.toward;
    parts.push(
      `<polygon points="${r(tipX)},${r(y)} ${r(tipX - arrowDir * 3.4)},${r(y - 2)} ${r(tipX - arrowDir * 3.4)},${r(y + 2)}" fill="#1a1a1a"/>`
    );
    const tyTop = g.placeBeside ? y - 3.6 : y - 7.8;
    const tyMid = g.placeBeside ? y + 0.4 : y - 4.0;
    const tyBot = g.placeBeside ? y + 4.2 : y + 6.4;
    parts.push(text(g.tx, tyTop, op.id, { size: 2.8, weight: 'bold', anchor: g.anchor, fill: '#1a1a1a' }));
    parts.push(
      text(g.tx, tyMid, `${op.direction === 'to' ? 'TO' : 'FROM'} ${op.counterpartArea}`, {
        size: 2.2,
        anchor: g.anchor,
        fill: '#1a1a1a'
      })
    );
    parts.push(text(g.tx, tyBot, op.lineNumber, { size: 2.0, anchor: g.anchor, fill: '#1a1a1a' }));
  }
  return parts.join('\n');
}

function renderPlotAnnotations(view) {
  if (!Array.isArray(view._annotations) || view._annotations.length === 0) return '';
  const parts = ['<g class="pid-plot-annotations pid-layer-annotations">'];
  for (const item of view._annotations) {
    parts.push(text(item.x, item.y, item.str, item.opts));
  }
  parts.push('</g>');
  return parts.join('\n');
}

/**
 * Emit one sheet per sorted area.
 * @returns {object} { sheets, connectorRegistry }
 */
function buildPIDSheets(cfg, layout) {
  const sortedAreas = layout.sortedAreas;
  const bandIndexByTag = new Map();
  sortedAreas.forEach((area, ai) => {
    for (const eqObj of area.equipment || []) {
      if (!bandIndexByTag.has(eqObj.tag)) bandIndexByTag.set(eqObj.tag, ai);
    }
  });
  const lineEndsByNumber = new Map();
  for (const ln of cfg.lines) {
    if (!lineEndsByNumber.has(ln.lineNumber)) {
      lineEndsByNumber.set(ln.lineNumber, {
        from: ln.from && ln.from.tag,
        to: ln.to && ln.to.tag
      });
    }
  }

  const crossArea = classifyLines(cfg, layout, bandIndexByTag);
  const total = sortedAreas.length;
  const sheets = [];
  sortedAreas.forEach((area, ai) => {
    const view = buildSheetView(layout, bandIndexByTag, area, ai, crossArea, lineEndsByNumber, cfg);
    const svg = renderSheet(cfg, view, ai + 1, total);
    let sheetObstacleCollisionCount = 0;
    let sheetUnresolvedLineCount = 0;
    for (const l of view.lineLayouts) {
      const hits = pathCollisions(l.path, layout.obstacleRects || [], l.stubs || []).length;
      if (hits > 0) {
        sheetObstacleCollisionCount += hits;
        sheetUnresolvedLineCount += 1;
      }
    }
    const bridgeStats = view.bridgeStats || { crossings: 0, bridges: 0, skipped: 0 };
    const leadCollisionCount = view.leadCollisionCount || 0;
    const sheetRoutingReport = {
      linesRouted: view.lineLayouts.length,
      obstacleCollisionCount: sheetObstacleCollisionCount,
      unresolvedLineCount: sheetUnresolvedLineCount,
      unresolvedCollisions: sheetUnresolvedLineCount,
      leadCollisionCount,
      leadCollisionFindings: view.leadCollisionFindings || [],
      crossingCount: bridgeStats.crossings,
      bridgeLoopCount: bridgeStats.bridges,
      skippedBridgeCount: bridgeStats.skipped
    };
    sheets.push({
      sheetNumber: ai + 1,
      sheetTitle: `P&ID — ${cfg.project.name} — Sheet ${ai + 1} of ${total} — ${area.name || area.id || ''}`,
      format: 'A0',
      widthMm: SHEET_W,
      heightMm: SHEET_H,
      scale: '1:50',
      areaId: area.id || '',
      areaName: area.name || '',
      obstacleCollisionCount: sheetObstacleCollisionCount,
      unresolvedLineCount: sheetUnresolvedLineCount,
      leadCollisionCount,
      routingReport: sheetRoutingReport,
      offPageLinks: view.offPageLinks.map((op) => ({
        id: op.id,
        lineNumber: op.lineNumber,
        fromArea: op.fromArea,
        toArea: op.toArea,
        direction: op.direction
      })),
      svg
    });
  });

  const connectorRegistry = crossArea.map((c) => ({
    id: c.id,
    lineNumber: c.lineNumber,
    fromArea: c.fromArea,
    toArea: c.toArea,
    sheets: [c.fromIndex + 1, c.toIndex + 1]
  }));
  return { sheets, connectorRegistry };
}

function renderSheet(cfg, layout, sheetNumber, sheetCount) {
  if (!layout._prepared) prepareSheetGeometryAndAnnotations(layout);
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}mm" height="${SHEET_H}mm" viewBox="0 0 ${SHEET_W} ${SHEET_H}" font-family="${FONT}" font-size="3" shape-rendering="geometricPrecision" text-rendering="geometricPrecision">`
  );
  parts.push(`<rect width="${SHEET_W}" height="${SHEET_H}" fill="#ffffff"/>`);
  parts.push(gridSvg(cfg));
  parts.push(frameSvg());
  parts.push(plotAreaSvg(layout));
  parts.push(renderLines(layout));
  parts.push(renderLoops(layout));
  parts.push(renderInstrumentImpulses(layout));
  parts.push(renderValves(layout.valvesByTag, Boolean(layout._annotations)));
  parts.push(renderEquipment(layout));
  parts.push(renderInstruments(layout, { includeImpulse: false, deferText: Boolean(layout._annotations) }));
  parts.push(renderOffPageConnectors(layout));
  parts.push(renderPlotAnnotations(layout));

  const tables = [
    legendSvg(cfg),
    lineClassTableSvg(cfg),
    streamTableSvg(cfg),
    notesSvg(layout.sortedAreas && layout.sortedAreas.length === 1 ? layout.sortedAreas[0] : null)
  ].filter(Boolean).join('\n');
  if (tables) {
    parts.push(`<g class="pid-layer-tables">\n${tables}\n</g>`);
  }

  parts.push(titleBlockSvg(cfg.project, sheetNumber, sheetCount));
  parts.push('</svg>');
  return parts.join('\n');
}

/**
 * Creates a composite overview sheet drawing all areas/units across all bands.
 * @param {object} cfg
 * @param {object} layout
 * @param {number} [sheetNumber=1]
 * @param {number} [totalSheets=1]
 * @param {string} [title='Master Overview']
 * @returns {object} sheet definition
 */
function createCompositeOverviewSheet(cfg, layout, sheetNumber = 1, totalSheets = 1, title = 'Master Overview') {
  const view = {
    equip: layout.equip.slice(),
    eqByTag: layout.eqByTag,
    lineLayouts: layout.lineLayouts.map((l) => ({
      ...l,
      hops: new Map(),
      path: l.path.map((pt) => [pt[0], pt[1]]),
      segs: l.segs ? l.segs.map((s) => ({ ...s })) : []
    })),
    valvesByTag: new Map(layout.valvesByTag),
    instrumentLayouts: layout.instrumentLayouts.slice(),
    instByTag: layout.instByTag,
    loopLayouts: layout.loopLayouts.slice(),
    obstacleRects: layout.obstacleRects ? layout.obstacleRects.slice() : [],
    sortedAreas: layout.sortedAreas ? layout.sortedAreas.slice() : [],
    plotLeft: layout.plotLeft,
    plotRight: layout.plotRight,
    plotTop: layout.plotTop,
    plotBottom: layout.plotBottom,
    bandW: layout.bandW,
    bandRects: layout.bandRects,
    areaCount: layout.areaCount,
    offPageLinks: [],
    offPageLeads: []
  };

  prepareSheetGeometryAndAnnotations(view);
  const svg = renderSheet(cfg, view, sheetNumber, totalSheets);
  return {
    sheetNumber,
    tabLabel: 'Master Overview',
    sheetTitle: `P&ID — ${cfg.project && cfg.project.name ? cfg.project.name : 'Plant'} — Sheet ${sheetNumber} of ${totalSheets} — ${title}`,
    format: 'A0',
    widthMm: SHEET_W,
    heightMm: SHEET_H,
    scale: '1:100',
    areaId: 'ALL',
    areaName: title,
    svg
  };
}

/* ================================ Engine ================================ */

/**
 * PIDEngine — generates P&ID sheets, schedules, and validation reports.
 * Deterministic, dependency-free, CommonJS.
 */
class PIDEngine {
  /**
   * @param {object} [options] engine options (currently informational; layout
   *   options are read from the per-run config).
   */
  constructor(options) {
    this.options = Object.assign({ padInches: 0.25, gridMm: 10, showGrid: true }, options || {});
  }

  /**
   * Default full-scale oil & gas production facility config.
   * @returns {object} config object accepted by createPID().
   */
  static oilGasProductionTemplate() {
    return buildOilGasTemplate();
  }

  /**
   * Instance alias for PIDEngine.oilGasProductionTemplate().
   * @returns {object} config object accepted by createPID().
   */
  oilGasProductionTemplate() {
    return PIDEngine.oilGasProductionTemplate();
  }

  /**
   * Default full-scale LNG receiving and liquefaction facility config.
   * @returns {object} config object accepted by createPID().
   */
  static lngPlantTemplate() {
    return buildLngTemplate();
  }

  /**
   * Instance alias for PIDEngine.lngPlantTemplate().
   * @returns {object} config object accepted by createPID().
   */
  lngPlantTemplate() {
    return PIDEngine.lngPlantTemplate();
  }

  /**
   * Minimal blank-sheet config accepted by validateConfig()/createPID().
   * @param {object} [options] { format='A1', title } stored under options/project.
   * @returns {object} config object accepted by createPID().
   */
  static blankSheetConfig(options = {}) {
    const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
    const format = typeof opts.format === 'string' && opts.format ? opts.format : 'A1';
    const title = typeof opts.title === 'string' && opts.title ? opts.title : 'New P&ID';
    return {
      project: {
        name: title,
        number: 'PID-0000',
        client: '',
        location: '',
        revision: '0',
        date: '',
        drawnBy: '',
        checkedBy: '',
        approvedBy: ''
      },
      areas: [{ id: 'A-100', name: 'Blank', order: 1, notes: [], equipment: [] }],
      lines: [],
      instruments: [],
      valves: [],
      controlLoops: [],
      options: { padInches: 0.25, gridMm: 10, showGrid: true, format, title }
    };
  }

  /**
   * Instance alias for PIDEngine.blankSheetConfig().
   * @returns {object} config object accepted by createPID().
   */
  blankSheetConfig(options = {}) {
    return PIDEngine.blankSheetConfig(options);
  }

  /**
   * Deterministic ASCII DXF (R12) text for a custom P&ID document.
   * Coordinates are used as supplied (mm). Unresolvable line/signal
   * segments are omitted and counted in a trailing 999 comment.
   * @param {object} pidDocument { project?, sheets[] }
   * @returns {string} DXF text ending with EOF.
   */
  static exportCustomDXF(pidDocument) {
    if (!pidDocument || typeof pidDocument !== 'object' || Array.isArray(pidDocument)) {
      throw new TypeError('exportCustomDXF requires a pidDocument object');
    }
    if (!Array.isArray(pidDocument.sheets)) {
      throw new TypeError('exportCustomDXF requires pidDocument.sheets to be an array');
    }
    for (const sheet of pidDocument.sheets) {
      if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) {
        throw new TypeError('exportCustomDXF requires each sheet to be an object');
      }
    }

    const LAYERS = ['EQUIPMENT', 'PIPING', 'VALVES', 'INSTRUMENTS', 'SIGNALS', 'TEXT', 'TITLEBLOCK'];
    const out = [];
    const push = (...vals) => {
      for (const v of vals) out.push(String(v));
    };
    const fmt = (n) => {
      const v = Math.round(Number(n) * 1000) / 1000;
      return String(Object.is(v, -0) ? 0 : v);
    };
    const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
    const asArray = (v) => (Array.isArray(v) ? v : []);
    const sanitize = (v) => {
      const s = String(v === undefined || v === null ? '' : v)
        .replace(/[\r\n]+/g, ' ')
        .replace(/[^\x20-\x7E]/g, '?')
        .trim()
        .slice(0, 255);
      return s;
    };
    const itemXY = (item) => {
      if (!item || typeof item !== 'object') return null;
      if (isFiniteNum(item.x) && isFiniteNum(item.y)) return { x: item.x, y: item.y };
      const p = item.position || item.coords || item.location;
      if (p && typeof p === 'object' && isFiniteNum(p.x) && isFiniteNum(p.y)) return { x: p.x, y: p.y };
      return null;
    };
    const itemLabel = (item) => {
      if (!item || typeof item !== 'object') return '';
      const v = item.tag || item.label || item.name || item.id;
      return v === undefined || v === null ? '' : String(v);
    };
    const emitLine = (layer, a, b) => {
      push(0, 'LINE', 8, layer, 10, fmt(a.x), 20, fmt(a.y), 30, 0, 11, fmt(b.x), 21, fmt(b.y), 31, 0);
    };
    const emitCircle = (layer, pt, radius) => {
      push(0, 'CIRCLE', 8, layer, 10, fmt(pt.x), 20, fmt(pt.y), 30, 0, 40, fmt(radius));
    };
    const emitText = (layer, pt, text, height) => {
      const s = sanitize(text);
      if (!s) return;
      push(0, 'TEXT', 8, layer, 10, fmt(pt.x), 20, fmt(pt.y), 30, 0, 40, fmt(height), 1, s);
    };

    push(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC');
    push(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, LAYERS.length);
    for (const name of LAYERS) push(0, 'LAYER', 2, name, 70, 0, 62, 7, 6, 'CONTINUOUS');
    push(0, 'ENDTAB', 0, 'ENDSEC');
    push(0, 'SECTION', 2, 'ENTITIES');

    let skippedEndpoints = 0;
    const projectObj =
      pidDocument.project && typeof pidDocument.project === 'object' ? pidDocument.project : {};
    const projectName = sanitize(
      projectObj.name || projectObj.title || pidDocument.title || pidDocument.titleBlock?.projectName || ''
    );
    const titleKeys = [
      'projectName',
      'project',
      'title',
      'sheetTitle',
      'drawingNumber',
      'number',
      'sheetNumber',
      'revision',
      'date',
      'format',
      'scale',
      'drawnBy',
      'checkedBy',
      'approvedBy',
      'client',
      'location'
    ];

    const emitTitleBlock = (sheet, sheetIndex, widthMm, heightMm) => {
      const tbW = 190;
      const tbH = 50;
      const tbX = Math.max(0, widthMm - tbW);
      const tbY = Math.max(0, heightMm - tbH);
      emitLine('TITLEBLOCK', { x: tbX, y: tbY }, { x: widthMm, y: tbY });
      emitLine('TITLEBLOCK', { x: widthMm, y: tbY }, { x: widthMm, y: heightMm });
      emitLine('TITLEBLOCK', { x: widthMm, y: heightMm }, { x: tbX, y: heightMm });
      emitLine('TITLEBLOCK', { x: tbX, y: heightMm }, { x: tbX, y: tbY });
      emitLine('TITLEBLOCK', { x: tbX, y: tbY + 30 }, { x: widthMm, y: tbY + 30 });

      const lines = [];
      const seen = new Set();
      const addLine = (v) => {
        const s = sanitize(v);
        if (!s || seen.has(s)) return;
        seen.add(s);
        lines.push(s);
      };
      const sheetName =
        (sheet && (sheet.title || sheet.sheetTitle || sheet.name)) || '';
      addLine(projectName || sheetName);
      if (sheet) {
        const sheetNumber = sheet.sheetNumber !== undefined ? sheet.sheetNumber : sheetIndex + 1;
        addLine(`Sheet ${sheetNumber}`);
        for (const src of [sheet.titleBlock, pidDocument.titleBlock, projectObj]) {
          if (!src || typeof src !== 'object') continue;
          for (const key of titleKeys) {
            const v = src[key];
            if (typeof v === 'string' || typeof v === 'number') addLine(v);
          }
        }
        if (typeof sheetName === 'string' && sheetName) addLine(sheetName);
        if (isFiniteNum(sheet.widthMm) && isFiniteNum(sheet.heightMm)) {
          // Dimensions are implied by the border; no extra text needed.
        }
      }
      lines.forEach((text, i) => {
        emitText('TITLEBLOCK', { x: tbX + 5, y: tbY + 38 - i * 10 }, text, 7);
      });
    };

    const sheetsToEmit = pidDocument.sheets.length > 0 ? pidDocument.sheets : [null];
    sheetsToEmit.forEach((sheet, sheetIndex) => {
      const widthMm =
        sheet && isFiniteNum(sheet.widthMm) && sheet.widthMm > 0
          ? sheet.widthMm
          : sheet && isFiniteNum(sheet.width) && sheet.width > 0
            ? sheet.width
            : 841;
      const heightMm =
        sheet && isFiniteNum(sheet.heightMm) && sheet.heightMm > 0
          ? sheet.heightMm
          : sheet && isFiniteNum(sheet.height) && sheet.height > 0
            ? sheet.height
            : 594;
      emitTitleBlock(sheet, sheetIndex, widthMm, heightMm);
      if (!sheet) return;

      const byRef = new Map();
      const register = (item) => {
        if (!item || typeof item !== 'object') return;
        for (const key of [item.id, item.itemId, item.tag, item.label]) {
          if (key === undefined || key === null || key === '') continue;
          const k = String(key);
          if (!byRef.has(k)) byRef.set(k, item);
        }
      };
      for (const coll of [sheet.equipment, sheet.valves, sheet.instruments]) {
        for (const item of asArray(coll)) register(item);
      }
      const resolveEndpoint = (ep) => {
        if (ep === undefined || ep === null) return null;
        if (typeof ep === 'string') {
          const item = byRef.get(ep.trim());
          return item ? itemXY(item) : null;
        }
        if (typeof ep !== 'object') return null;
        if (isFiniteNum(ep.x) && isFiniteNum(ep.y)) return { x: ep.x, y: ep.y };
        if (ep.position && typeof ep.position === 'object' && isFiniteNum(ep.position.x) && isFiniteNum(ep.position.y)) {
          return { x: ep.position.x, y: ep.position.y };
        }
        const ref =
          ep.itemId !== undefined
            ? ep.itemId
            : ep.equipmentId !== undefined
              ? ep.equipmentId
              : ep.instrumentId !== undefined
                ? ep.instrumentId
                : ep.valveId !== undefined
                  ? ep.valveId
                  : ep.tag !== undefined
                    ? ep.tag
                    : ep.id !== undefined
                      ? ep.id
                      : ep.label;
        if (ref !== undefined && ref !== null && ref !== '') {
          const item = byRef.get(String(ref));
          if (item) return itemXY(item);
        }
        return null;
      };
      const sequenceFor = (entry) => {
        if (!entry || typeof entry !== 'object') return [];
        for (const key of ['points', 'waypoints', 'path', 'vertices']) {
          if (Array.isArray(entry[key]) && entry[key].length >= 2) return entry[key];
        }
        if (Array.isArray(entry.endpoints) && entry.endpoints.length >= 2) return entry.endpoints;
        const a = entry.from !== undefined ? entry.from : entry.start !== undefined ? entry.start : entry.source;
        const b = entry.to !== undefined ? entry.to : entry.end !== undefined ? entry.end : entry.target;
        const refA =
          entry.fromItemId !== undefined
            ? entry.fromItemId
            : entry.fromEquipmentId !== undefined
              ? entry.fromEquipmentId
              : entry.fromTag !== undefined
                ? entry.fromTag
                : entry.fromId !== undefined
                  ? entry.fromId
                  : entry.startItemId !== undefined
                    ? entry.startItemId
                    : entry.sourceItemId;
        const refB =
          entry.toItemId !== undefined
            ? entry.toItemId
            : entry.toEquipmentId !== undefined
              ? entry.toEquipmentId
              : entry.toTag !== undefined
                ? entry.toTag
                : entry.toId !== undefined
                  ? entry.toId
                  : entry.endItemId !== undefined
                    ? entry.endItemId
                    : entry.targetItemId;
        const seqA = a !== undefined ? a : refA !== undefined ? String(refA) : undefined;
        const seqB = b !== undefined ? b : refB !== undefined ? String(refB) : undefined;
        if (seqA !== undefined || seqB !== undefined) return [seqA, seqB];
        return [];
      };
      const emitPolylineLayer = (entry, layer) => {
        const seq = sequenceFor(entry);
        if (seq.length < 2) {
          skippedEndpoints += 1;
          return;
        }
        for (let i = 0; i < seq.length - 1; i++) {
          const a = resolveEndpoint(seq[i]);
          const b = resolveEndpoint(seq[i + 1]);
          if (!a || !b) {
            skippedEndpoints += 1;
          } else {
            emitLine(layer, a, b);
          }
        }
      };
      const emitItem = (item, layer, defaultRadius) => {
        const xy = itemXY(item);
        if (!xy) return;
        const w = item.width !== undefined ? item.width : item.w;
        const h = item.height !== undefined ? item.height : item.h;
        let radius = defaultRadius;
        if (isFiniteNum(w) && isFiniteNum(h) && w > 0 && h > 0) radius = Math.max(5, Math.min(w, h) / 2);
        else if (isFiniteNum(item.radius) && item.radius > 0) radius = item.radius;
        emitCircle(layer, xy, radius);
        const label = itemLabel(item);
        if (label) emitText(layer === 'EQUIPMENT' ? 'TEXT' : layer, { x: xy.x, y: xy.y + radius + 4 }, label, 6);
      };

      for (const item of asArray(sheet.equipment)) emitItem(item, 'EQUIPMENT', 12);
      for (const item of asArray(sheet.valves)) emitItem(item, 'VALVES', 6);
      for (const item of asArray(sheet.instruments)) emitItem(item, 'INSTRUMENTS', 8);
      for (const line of asArray(sheet.lines)) emitPolylineLayer(line, 'PIPING');
      for (const line of asArray(sheet.signalLines)) emitPolylineLayer(line, 'SIGNALS');
      for (const ann of asArray(sheet.annotations)) {
        if (!ann || typeof ann !== 'object') continue;
        const text = ann.text !== undefined ? ann.text : ann.content !== undefined ? ann.content : ann.label;
        const xy = itemXY(ann) || resolveEndpoint(ann.position) || resolveEndpoint(ann);
        if (xy && typeof text === 'string') {
          const height = isFiniteNum(ann.fontSize) && ann.fontSize > 0 ? ann.fontSize : 6;
          emitText('TEXT', xy, text, height);
        }
      }
    });

    push(999, `skipped-endpoints:${skippedEndpoints}`);
    push(0, 'ENDSEC', 0, 'EOF');
    return out.join('\n') + '\n';
  }

  /**
   * Instance alias for PIDEngine.exportCustomDXF().
   * @param {object} pidDocument
   * @returns {string} DXF text.
   */
  exportCustomDXF(pidDocument) {
    return PIDEngine.exportCustomDXF(pidDocument);
  }

  /**
   * Generate a P&ID drawing set from a config object.
   * @param {object} config
   * @returns {object} result { success, sheets, schedule, validation }
   */
  createPID(config) {
    const cfg = normalizeConfig(config);
    const validation = validateConfig(cfg);

    let layout = null;
    try {
      layout = computeLayout(cfg);
    } catch (err) {
      if (validation.errors.length === 0) {
        validation.errors.push(`Layout computation failed: ${err.message}`);
      }
    }

    if (validation.errors.length > 0) {
      // No drawing set is emitted while any validation error stands.
      // Schedule rows must never be fabricated from raw template
      // coordinates: when the single global layout pass succeeded the
      // rows carry placed coordinates; when it did not, the schedule is
      // emitted empty rather than from unplaced positions.
      const schedule = layout
        ? buildSchedule(cfg, layout)
        : { equipment: [], lines: [], instruments: [], valves: [], controlLoops: [] };
      return { success: false, sheets: [], schedule, validation };
    }

    // One global placed layout feeds both the schedule and every sheet,
    // so schedule rows and drawn symbols share the same coordinates.
    const schedule = buildSchedule(cfg, layout);
    const { sheets, connectorRegistry } = buildPIDSheets(cfg, layout);

    let totalObstacleCollisionCount = 0;
    let totalUnresolvedLineCount = 0;
    for (const l of layout.lineLayouts) {
      const hits = pathCollisions(l.path, layout.obstacleRects || [], l.stubs || []).length;
      if (hits > 0) {
        totalObstacleCollisionCount += hits;
        totalUnresolvedLineCount += 1;
      }
    }
    const routingReport = {
      linesRouted: layout.lineLayouts.length,
      jogOperations: layout.routingStats.jogOperations,
      obstacleCollisionCount: totalObstacleCollisionCount,
      unresolvedLineCount: totalUnresolvedLineCount,
      unresolvedCollisions: totalUnresolvedLineCount,
      leadCollisionCount: sheets.reduce((acc, s) => acc + (s.routingReport ? s.routingReport.leadCollisionCount || 0 : 0), 0),
      corridorViolationCount: layout.routingStats.corridorViolations,
      corridorViolations: layout.routingStats.corridorViolations,
      crossingCount: sheets.reduce((acc, s) => acc + (s.routingReport ? s.routingReport.crossingCount : 0), 0),
      bridgeLoopCount: sheets.reduce((acc, s) => acc + (s.routingReport ? s.routingReport.bridgeLoopCount : 0), 0),
      skippedBridgeCount: sheets.reduce((acc, s) => acc + (s.routingReport ? s.routingReport.skippedBridgeCount : 0), 0)
    };
    layout.routingReport = routingReport;
    Object.assign(layout.routingStats, {
      obstacleCollisionCount: totalObstacleCollisionCount,
      unresolvedLineCount: totalUnresolvedLineCount,
      crossingCount: routingReport.crossingCount,
      bridgeLoopCount: routingReport.bridgeLoopCount
    });

    return { success: true, sheets, connectorRegistry, schedule, validation, layout, routingReport };
  }

  /**
   * Serialize a schedule object (as returned by createPID) to CSV strings.
   * @param {object} schedule
   * @returns {object} { equipmentCsv, linesCsv, instrumentsCsv, valvesCsv, loopsCsv }
   */
  vectorizeSchedule(schedule) {
    const s = schedule || {};
    const equipmentCsv = [csvRow(['tag', 'type', 'description', 'area', 'x', 'y'])];
    for (const e of s.equipment || []) {
      equipmentCsv.push(csvRow([e.tag, e.type, e.description, e.area, e.x, e.y]));
    }
    const linesCsv = [
      csvRow(['lineNumber', 'sizeIn', 'service', 'material', 'class', 'insulation', 'from', 'to', 'flowDirection'])
    ];
    for (const l of s.lines || []) {
      linesCsv.push(
        csvRow([
          l.lineNumber,
          l.sizeIn,
          l.service,
          l.material,
          l.class,
          l.insulation,
          `${l.from.tag}:${l.from.nozzle}`,
          `${l.to.tag}:${l.to.nozzle}`,
          l.flowDirection
        ])
      );
    }
    const instrumentsCsv = [
      csvRow(['tag', 'loopId', 'firstLetter', 'modifier', 'description', 'location', 'connectedTo'])
    ];
    for (const i of s.instruments || []) {
      instrumentsCsv.push(
        csvRow([
          i.tag,
          i.loopId,
          i.firstLetter,
          i.modifier,
          i.description,
          i.location,
          i.connectedTo ? `${i.connectedTo.tag}:${i.connectedTo.nozzle}` : ''
        ])
      );
    }
    const valvesCsv = [csvRow(['tag', 'type', 'actuator', 'lineNumber', 'sizeIn', 'setPressureBarg'])];
    for (const v of s.valves || []) {
      valvesCsv.push(
        csvRow([
          v.tag,
          v.type,
          v.actuator,
          v.lineNumber,
          v.sizeIn,
          v.setPressureBarg !== undefined ? v.setPressureBarg : ''
        ])
      );
    }
    const loopsCsv = [csvRow(['loopTag', 'sensorTag', 'controllerTag', 'finalElementTag', 'type'])];
    for (const lp of s.controlLoops || []) {
      loopsCsv.push(csvRow([lp.loopTag, lp.sensorTag, lp.controllerTag, lp.finalElementTag, lp.type]));
    }
    const equipmentCsvText = equipmentCsv.join('\n');
    const linesCsvText = linesCsv.join('\n');
    const instrumentsCsvText = instrumentsCsv.join('\n');
    const valvesCsvText = valvesCsv.join('\n');
    const loopsCsvText = loopsCsv.join('\n');
    return {
      equipment: equipmentCsvText,
      lines: linesCsvText,
      instruments: instrumentsCsvText,
      valves: valvesCsvText,
      controlLoops: loopsCsvText,
      equipmentCsv: equipmentCsvText,
      linesCsv: linesCsvText,
      instrumentsCsv: instrumentsCsvText,
      valvesCsv: valvesCsvText,
      loopsCsv: loopsCsvText
    };
  }

  /**
   * Generates full-width studio package with spacious single-area/unit sheets and master overview.
   * @param {string} templateName 'lng' or 'oilgas'
   * @returns {object} { success, sheets, schedule, validation }
   */
  createStudioPackage(templateName, options = {}) {
    const tpl = String(templateName || 'oilgas').toLowerCase();
    if (tpl === 'lng' || tpl === 'lng_ccpp_33mw') {
      let rawSheets;
      let plantBalances = null;
      if (tpl === 'lng_ccpp_33mw') {
        const { LngCcpp33MwEngine } = require('./lng/lng_ccpp_33mw_engine');
        const ccpp = new LngCcpp33MwEngine();
        const plantParams = options && options.plantParams && typeof options.plantParams === 'object' ? options.plantParams : null;
        if (plantParams && Object.keys(plantParams).length > 0) {
          const upgraded = ccpp.upgradeEngine(plantParams);
          rawSheets = upgraded.pidSheets;
          plantBalances = upgraded.balances;
        } else {
          rawSheets = ccpp.generateAllPidSheets();
          plantBalances = ccpp.calculateMassAndEnergyBalances();
        }
      } else {
        const { LngPlantEngine } = require('./lng/lng_plant_engine');
        rawSheets = new LngPlantEngine().generateAllPidSheets();
      }

      const sheets = [];
      const mergedEquipment = [];
      const mergedLines = [];
      const mergedInstruments = [];
      const mergedValves = [];
      const mergedControlLoops = [];
      const seenEquipTags = new Set();
      const seenLineNumbers = new Set();
      const seenInstTags = new Set();
      const seenValveTags = new Set();
      const seenLoopTags = new Set();
      const allValidationErrors = [];
      const allValidationWarnings = [];

      rawSheets.forEach((s, idx) => {
        const sheetNum = idx + 1;
        const tabLabel = `${s.unit} ${s.area}`;
        sheets.push({
          sheetNumber: sheetNum,
          tabLabel,
          sheetTitle: s.title || `P&ID — ${s.unit} — ${s.area}`,
          unit: s.unit,
          area: s.area,
          areaId: s.unit,
          areaName: s.area,
          format: 'A0',
          widthMm: SHEET_W,
          heightMm: SHEET_H,
          scale: '1:50',
          svg: s.svg,
          schedule: s.schedule
        });

        if (s.validation) {
          if (Array.isArray(s.validation.errors)) allValidationErrors.push(...s.validation.errors);
          if (Array.isArray(s.validation.warnings)) allValidationWarnings.push(...s.validation.warnings);
        }

        const sched = s.schedule || {};
        for (const eq of sched.equipment || []) {
          if (!seenEquipTags.has(eq.tag)) {
            seenEquipTags.add(eq.tag);
            const isBL = eq.type === 'battery_limit' || /^BL-/i.test(eq.tag) || Boolean(eq.isBoundary);
            mergedEquipment.push({
              ...eq,
              category: eq.category || getEquipmentCategory(eq.type),
              w: isBL ? 32 : (eq.w || (TYPE_DIMS[eq.type] ? TYPE_DIMS[eq.type][0] : 40)),
              h: isBL ? 14 : (eq.h || (TYPE_DIMS[eq.type] ? TYPE_DIMS[eq.type][1] : 40)),
              targetSheetIndex: isBL ? (eq.targetSheetIndex ?? inferTargetSheetIndex(eq)) : eq.targetSheetIndex,
              unit: s.unit,
              area: s.area,
              sheetIndex: idx
            });
          }
        }
        for (const ln of sched.lines || []) {
          if (!seenLineNumbers.has(ln.lineNumber)) {
            seenLineNumbers.add(ln.lineNumber);
            const fromTag = ln.fromTag || (ln.from ? ln.from.tag : '') || '';
            const toTag = ln.toTag || (ln.to ? ln.to.tag : '') || '';
            const fromNozzle = ln.fromNozzle || (ln.from ? ln.from.nozzle : '') || '';
            const toNozzle = ln.toNozzle || (ln.to ? ln.to.nozzle : '') || '';
            const chem = ln.chemical || inferChemicalFromService(ln.service, ln.lineNumber, ln.class);
            const tempC = ln.operatingTemperatureC ?? ln.temperatureC;
            const matSpec = ln.materialSpec || inferMaterialSpec(ln.material, ln.class, tempC);
            const route = ln.route || (fromTag || toTag ? `${fromTag}:${fromNozzle} → ${toTag}:${toNozzle}` : '');
            mergedLines.push({
              ...ln,
              chemical: chem,
              fluid: chem,
              materialSpec: matSpec,
              fromTag,
              fromNozzle,
              toTag,
              toNozzle,
              route,
              operatingPressureBarg: ln.operatingPressureBarg ?? ln.pressureBarg ?? null,
              operatingTemperatureC: ln.operatingTemperatureC ?? ln.temperatureC ?? null,
              flowRateTH: ln.flowRateTH ?? (ln.flowRateKgH !== undefined ? Number((ln.flowRateKgH / 1000).toFixed(1)) : null),
              unit: s.unit,
              area: s.area,
              sheetIndex: idx
            });
          }
        }
        for (const ic of sched.instruments || []) {
          if (!seenInstTags.has(ic.tag)) {
            seenInstTags.add(ic.tag);
            mergedInstruments.push({
              ...ic,
              unit: s.unit,
              area: s.area,
              sheetIndex: idx
            });
          }
        }
        for (const v of sched.valves || []) {
          if (!seenValveTags.has(v.tag)) {
            seenValveTags.add(v.tag);
            mergedValves.push({
              ...v,
              unit: s.unit,
              area: s.area,
              sheetIndex: idx
            });
          }
        }
        for (const lp of sched.controlLoops || []) {
          const lTag = lp.tag || lp.loopTag || lp.loopId;
          if (!seenLoopTags.has(lTag)) {
            seenLoopTags.add(lTag);
            mergedControlLoops.push({
              ...lp,
              unit: s.unit,
              area: s.area,
              sheetIndex: idx
            });
          }
        }
      });

      if (tpl === 'lng') {
        // Master Train Overview Sheet (sheetNumber: 12, tabLabel: 'Master Overview', areaId: 'ALL')
        const fullLngCfg = PIDEngine.lngPlantTemplate();
        const fullLayout = computeLayout(fullLngCfg);
        const overviewSheet = createCompositeOverviewSheet(fullLngCfg, fullLayout, 12, 12, 'Master Train Overview');
        overviewSheet.sheetNumber = 12;
        overviewSheet.tabLabel = 'Master Overview';
        overviewSheet.areaId = 'ALL';
        overviewSheet.areaName = 'Master Train Overview';
        sheets.push(overviewSheet);
      }

      const mergedSchedule = {
        equipment: mergedEquipment,
        lines: mergedLines,
        instruments: mergedInstruments,
        valves: mergedValves,
        controlLoops: mergedControlLoops
      };

      return {
        success: true,
        sheets,
        schedule: mergedSchedule,
        ...(plantBalances ? { plantBalances } : {}),
        validation: {
          errors: Array.from(new Set(allValidationErrors)),
          warnings: Array.from(new Set(allValidationWarnings))
        }
      };
    }

    // templateName === 'oilgas'
    const fullOilGasCfg = PIDEngine.oilGasProductionTemplate();
    const areaByTag = new Map();
    fullOilGasCfg.areas.forEach((a) => (a.equipment || []).forEach((e) => areaByTag.set(e.tag, a)));

    const tabLabels = [
      'A-100 Wellhead',
      'A-200 Separation',
      'A-300 Dehydration',
      'A-400 Compression',
      'A-500 Export & Flare'
    ];

    const sheets = [];
    const mergedEquipment = [];
    const mergedLines = [];
    const mergedInstruments = [];
    const mergedValves = [];
    const mergedControlLoops = [];
    const seenEquipTags = new Set();
    const seenLineNumbers = new Set();
    const seenInstTags = new Set();
    const seenValveTags = new Set();
    const seenLoopTags = new Set();
    const allValidationErrors = [];
    const allValidationWarnings = [];

    for (let ai = 0; ai < fullOilGasCfg.areas.length; ai++) {
      const area = fullOilGasCfg.areas[ai];
      const thisEq = (area.equipment || []).map((e) => Object.assign({}, e));
      const eqTagSet = new Set(thisEq.map((e) => e.tag));
      const singleLines = [];

      for (const l of fullOilGasCfg.lines) {
        const fromIn = eqTagSet.has(l.from.tag);
        const toIn = eqTagSet.has(l.to.tag);
        if (fromIn && toIn) {
          singleLines.push(Object.assign({}, l));
        } else if (fromIn && !toIn) {
          const otherArea = areaByTag.get(l.to.tag) || { id: 'EXT', name: 'External' };
          const bTag = `BL-TO-${otherArea.id}-${l.lineNumber}`;
          thisEq.push({
            tag: bTag,
            type: 'battery_limit',
            description: `To ${otherArea.name} (${otherArea.id})`,
            w: 32,
            h: 14,
            targetSheetIndex: inferTargetSheetIndex({ tag: bTag, description: `To ${otherArea.name} (${otherArea.id})`, toUnit: otherArea.name }),
            x: 0,
            y: 0,
            nozzles: [{ id: 'N1', side: 'left', offset: 0 }],
            inletNozzles: ['N1'],
            outletNozzles: [],
            ventNozzles: [],
            isBoundary: true,
            toUnit: `${otherArea.name} (${otherArea.id})`,
            toDwg: `PID-${otherArea.id}`,
            streamNumber: l.streamNumber
          });
          eqTagSet.add(bTag);
          const copyL = Object.assign({}, l, { to: { tag: bTag, nozzle: 'N1' } });
          singleLines.push(copyL);
        } else if (!fromIn && toIn) {
          const otherArea = areaByTag.get(l.from.tag) || { id: 'EXT', name: 'External' };
          const bTag = `BL-FROM-${otherArea.id}-${l.lineNumber}`;
          thisEq.push({
            tag: bTag,
            type: 'battery_limit',
            description: `From ${otherArea.name} (${otherArea.id})`,
            w: 32,
            h: 14,
            targetSheetIndex: inferTargetSheetIndex({ tag: bTag, description: `From ${otherArea.name} (${otherArea.id})`, fromUnit: otherArea.name }),
            x: 0,
            y: 0,
            nozzles: [{ id: 'N1', side: 'right', offset: 0 }],
            inletNozzles: [],
            outletNozzles: ['N1'],
            ventNozzles: [],
            isBoundary: true,
            fromUnit: `${otherArea.name} (${otherArea.id})`,
            fromDwg: `PID-${otherArea.id}`,
            streamNumber: l.streamNumber
          });
          eqTagSet.add(bTag);
          const copyL = Object.assign({}, l, { from: { tag: bTag, nozzle: 'N1' } });
          singleLines.push(copyL);
        }
      }

      const lineNumSet = new Set(singleLines.map((l) => l.lineNumber));
      const singleValves = (fullOilGasCfg.valves || []).filter((v) => lineNumSet.has(v.lineNumber));
      const valveTagSet = new Set(singleValves.map((v) => v.tag));
      const singleInsts = (fullOilGasCfg.instruments || []).filter((ic) => ic.connectedTo && eqTagSet.has(ic.connectedTo.tag));
      const instTagSet = new Set(singleInsts.map((i) => i.tag));
      const singleLoops = (fullOilGasCfg.controlLoops || []).filter((lp) =>
        instTagSet.has(lp.sensorTag) && instTagSet.has(lp.controllerTag) && valveTagSet.has(lp.finalElementTag)
      );

      const singleAreaCfg = {
        project: {
          name: `${fullOilGasCfg.project.name} — ${area.name}`,
          number: `PID-${area.id}`,
          revision: fullOilGasCfg.project.revision || '0',
          date: fullOilGasCfg.project.date || '2026-11-06'
        },
        options: Object.assign({}, fullOilGasCfg.options),
        areas: [
          {
            id: area.id,
            name: area.name,
            order: 1,
            notes: area.notes || [],
            equipment: thisEq
          }
        ],
        lines: singleLines,
        valves: singleValves,
        instruments: singleInsts,
        controlLoops: singleLoops
      };

      const pidRes = this.createPID(singleAreaCfg);
      const sheetNum = ai + 1;
      const tabLabel = tabLabels[ai] || `${area.id} ${area.name}`;

      if (pidRes.sheets[0]) {
        sheets.push({
          sheetNumber: sheetNum,
          tabLabel,
          sheetTitle: `P&ID — ${fullOilGasCfg.project.name} — Sheet ${sheetNum} of 6 — ${area.name}`,
          unit: area.id,
          area: area.name,
          areaId: area.id,
          areaName: area.name,
          format: 'A0',
          widthMm: SHEET_W,
          heightMm: SHEET_H,
          scale: '1:50',
          svg: pidRes.sheets[0].svg,
          schedule: pidRes.schedule
        });
      }

      if (pidRes.validation) {
        if (Array.isArray(pidRes.validation.errors)) allValidationErrors.push(...pidRes.validation.errors);
        if (Array.isArray(pidRes.validation.warnings)) allValidationWarnings.push(...pidRes.validation.warnings);
      }

      const sched = pidRes.schedule || {};
      for (const eq of sched.equipment || []) {
        if (!seenEquipTags.has(eq.tag)) {
          seenEquipTags.add(eq.tag);
          const isBL = eq.type === 'battery_limit' || /^BL-/i.test(eq.tag) || Boolean(eq.isBoundary);
          mergedEquipment.push({
            ...eq,
            w: isBL ? 32 : (eq.w || (TYPE_DIMS[eq.type] ? TYPE_DIMS[eq.type][0] : 40)),
            h: isBL ? 14 : (eq.h || (TYPE_DIMS[eq.type] ? TYPE_DIMS[eq.type][1] : 40)),
            targetSheetIndex: isBL ? (eq.targetSheetIndex ?? inferTargetSheetIndex(eq)) : eq.targetSheetIndex,
            unit: area.id,
            area: area.name,
            sheetIndex: ai
          });
        }
      }
      for (const ln of sched.lines || []) {
        if (!seenLineNumbers.has(ln.lineNumber)) {
          seenLineNumbers.add(ln.lineNumber);
          const chem = ln.chemical || inferChemicalFromService(ln.service, ln.lineNumber, ln.class);
          mergedLines.push({
            ...ln,
            chemical: chem,
            fluid: chem,
            unit: area.id,
            area: area.name,
            sheetIndex: ai
          });
        }
      }
      for (const ic of sched.instruments || []) {
        if (!seenInstTags.has(ic.tag)) {
          seenInstTags.add(ic.tag);
          mergedInstruments.push({
            ...ic,
            unit: area.id,
            area: area.name,
            sheetIndex: ai
          });
        }
      }
      for (const v of sched.valves || []) {
        if (!seenValveTags.has(v.tag)) {
          seenValveTags.add(v.tag);
          mergedValves.push({
            ...v,
            unit: area.id,
            area: area.name,
            sheetIndex: ai
          });
        }
      }
      for (const lp of sched.controlLoops || []) {
        const lTag = lp.tag || lp.loopTag || lp.loopId;
        if (!seenLoopTags.has(lTag)) {
          seenLoopTags.add(lTag);
          mergedControlLoops.push({
            ...lp,
            unit: area.id,
            area: area.name,
            sheetIndex: ai
          });
        }
      }
    }

    // Master Facility Overview Sheet (Sheet 6, tabLabel: 'Master Overview')
    const fullLayout = computeLayout(fullOilGasCfg);
    const overviewSheet = createCompositeOverviewSheet(fullOilGasCfg, fullLayout, 6, 6, 'Master Facility Overview');
    overviewSheet.sheetNumber = 6;
    overviewSheet.tabLabel = 'Master Overview';
    overviewSheet.areaId = 'ALL';
    overviewSheet.areaName = 'Master Facility Overview';
    sheets.push(overviewSheet);

    const mergedSchedule = {
      equipment: mergedEquipment,
      lines: mergedLines,
      instruments: mergedInstruments,
      valves: mergedValves,
      controlLoops: mergedControlLoops
    };

    return {
      success: true,
      sheets,
      schedule: mergedSchedule,
      validation: {
        errors: Array.from(new Set(allValidationErrors)),
        warnings: Array.from(new Set(allValidationWarnings))
      }
    };
  }
}

PIDEngine.createCompositeOverviewSheet = createCompositeOverviewSheet;
PIDEngine.getEquipmentCategory = getEquipmentCategory;
PIDEngine.equipmentSvg = equipmentSvg;
PIDEngine.drawEquipmentSymbol = drawEquipmentSymbol;
PIDEngine.equipmentInternalsSvg = equipmentInternalsSvg;
PIDEngine.equipmentTrimSvg = equipmentTrimSvg;
PIDEngine.inferTargetSheetIndex = inferTargetSheetIndex;
PIDEngine.valveSvg = valveSvg;
PIDEngine.inferChemicalFromService = inferChemicalFromService;
PIDEngine.inferMaterialSpec = inferMaterialSpec;
PIDEngine.SUPPORTED_TEMPLATES = ['oilgas', 'lng'];

module.exports = {
  PIDEngine,
  validateConfig,
  normalizeConfig,
  EQUIP_TYPES,
  createCompositeOverviewSheet,
  getEquipmentCategory,
  equipmentSvg,
  drawEquipmentSymbol,
  equipmentInternalsSvg,
  equipmentTrimSvg,
  inferTargetSheetIndex,
  valveSvg,
  inferChemicalFromService,
  inferMaterialSpec
};
