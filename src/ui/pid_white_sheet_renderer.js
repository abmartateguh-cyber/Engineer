/**
 * Experimental white-sheet P&ID vector renderer for the OmniEng studio.
 *
 * Builds a plain SVG tree (millimetres, x to the right, y downward) from a
 * document produced by src/ui/pid_document_model.js. Symbols are drawn with
 * native SVG elements assembled through createElementNS, setAttribute,
 * appendChild and textContent only, so the module also works against a
 * minimal fake DOM used by headless harnesses.
 *
 * Endpoint rules: an endpoint { itemId, nozzleId } is resolved first
 * through the document model (looked up on the same sheet first, then
 * across the document) and model.getSymbolNozzles; a missing nozzleId
 * falls back to the first nozzle. If that resolution fails, a finite
 * { x, y } endpoint is used directly. For process lines, an endpoint
 * with neither a resolvable itemId nor finite x/y skips the whole line:
 * the studio document checks are responsible for surfacing that problem,
 * and this renderer never invents a substitute point. For signal lines,
 * a target item whose nozzle cannot be resolved falls back to the item
 * centre.
 *
 * Jump arcs: proper crossings between axis-aligned segments of different
 * lines receive a semicircle bump on the later-drawn line, with a paper
 * coloured under-stroke so the straight crossing is visually broken.
 *
 * Experimental: this is a drawing renderer for plain-data documents. The
 * output is a visual aid only and is not a substitute for engineering review
 * of the underlying process design.
 */

'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';
const INK = '#111827';
const BORDER_INK = '#1E293B';
const MUTED_INK = '#475569';
const NOZZLE_SNAP_GREEN = '#16A34A';
const PAPER = '#FFFFFF';
const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const SYMBOL_STROKE_WIDTH = '0.7';
const DOM_ERROR_MESSAGE = 'PIDWhiteSheetRenderer requires a DOM with createElementNS';

// Values from EQUIP_TYPES in src/core/plant/pid_engine.js, in the same order
// as EQUIPMENT_TYPES in src/ui/pid_document_model.js.
const ENGINE_EQUIPMENT_TYPES = Object.freeze([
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

// Generic palette aliases mapped onto pid_engine families (see model header).
const EQUIPMENT_ALIASES = Object.freeze([
  'vessel-vertical',
  'vessel-horizontal',
  'tank',
  'column-tray',
  'column-packed',
  'pump-centrifugal',
  'heat-exchanger',
  'finfan',
  'reactor'
]);

const SUPPORTED_EQUIPMENT_TYPES = Object.freeze(
  ENGINE_EQUIPMENT_TYPES.concat(EQUIPMENT_ALIASES.filter((alias) => !ENGINE_EQUIPMENT_TYPES.includes(alias))).concat([
    'sphere',
    'fired-heater',
    'reciprocating-pump',
    'reciprocating-compressor'
  ])
);

const SUPPORTED_VALVE_TYPES = Object.freeze([
  'gate-valve',
  'globe-valve',
  'check-valve',
  'ball-valve',
  'butterfly-valve',
  'control-valve',
  'psv',
  'strainer',
  'spectacle-blind',
  'reducer',
  'flange',
  'needle-valve',
  'plug-valve',
  'diaphragm-valve'
]);

const SIGNAL_DASH = Object.freeze({
  impulse: 'none',
  electrical: '8 3',
  pneumatic: '10 2 2 2',
  dcs: '14 4 2 4',
  hydraulic: '14 3 3 3'
});

// Ordered service strokes: first match on line.spec.fluid wins
// (case-insensitive). Sour is checked before the generic gas/water
// patterns, and nitrogen before gas, so 'sour gas' / 'nitrogen' do
// not fall through to the amber gas stroke.
const SERVICE_STROKES = Object.freeze([
  [/sour/i, '#9333ea'],
  [/nitrogen|\bn2\b|n-?2\b/i, '#0891b2'],
  [/flare/i, '#7c3aed'],
  [/steam/i, '#dc2626'],
  [/lng|boil|\bbog\b|vapou?r/i, '#0d9488'],
  [/condensate/i, '#a16207'],
  [/demin|deionized|pure water/i, '#7dd3fc'],
  [/water|h2o/i, '#2563eb'],
  [/natural\s*gas|gas|fuel\s*gas/i, '#d97706'],
  [/instrument\s*air|\bair\b/i, '#059669'],
  [/crude|\boil\b|hydrocarbon/i, '#111827'],
  [/chemical|caustic|acid|solvent/i, '#db2777']
]);

function resolveLineStroke(line) {
  if (!line || typeof line !== 'object') return INK;
  if (typeof line.color === 'string' && /^#[0-9a-f]{6}$/i.test(line.color)) {
    return line.color;
  }
  const fluid = line.spec && typeof line.spec === 'object' ? line.spec.fluid : undefined;
  if (typeof fluid === 'string') {
    const trimmed = fluid.trim();
    if (trimmed !== '' && trimmed.toLowerCase() !== 'not set') {
      for (const entry of SERVICE_STROKES) {
        if (entry[0].test(trimmed)) return entry[1];
      }
    }
  }
  return INK;
}

const CANONICAL_EQUIPMENT = Object.freeze({
  'vessel-vertical': 'vertical_separator',
  'vessel-horizontal': 'horizontal_vessel',
  tank: 'storage_tank',
  'column-tray': 'stabilizer_column',
  'column-packed': 'absorption_column',
  'pump-centrifugal': 'pump',
  'heat-exchanger': 'heat_exchanger',
  finfan: 'air_cooler',
  reactor: 'reactor',
  sphere: 'sphere',
  'fired-heater': 'fired-heater',
  'reciprocating-pump': 'reciprocating-pump',
  'reciprocating-compressor': 'reciprocating-compressor'
});

let cachedModel = null;
let gridPatternCounter = 0;

function resolveModel() {
  if (cachedModel) return cachedModel;
  let model = null;
  if (typeof window !== 'undefined' && window && window.PIDDocumentModel) {
    model = window.PIDDocumentModel;
  } else if (typeof require === 'function') {
    try {
      model = require('./pid_document_model');
    } catch (_err) {
      model = null;
    }
  }
  if (model && typeof model === 'object') {
    cachedModel = model;
  }
  return cachedModel;
}

function ensureDocument() {
  const doc =
    typeof document !== 'undefined' ? document : typeof globalThis !== 'undefined' ? globalThis.document : null;
  if (!doc || typeof doc.createElementNS !== 'function') {
    throw new TypeError(DOM_ERROR_MESSAGE);
  }
  return doc;
}

function pidIsPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pidIsFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function fmt(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

function finiteOr(value, fallback) {
  return pidIsFiniteNumber(value) ? value : fallback;
}

function createEl(tagName, attrs, textValue) {
  const doc = ensureDocument();
  const node = doc.createElementNS(SVG_NS, tagName);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value !== undefined && value !== null) {
        node.setAttribute(key, String(value));
      }
    }
  }
  if (textValue !== undefined) {
    node.textContent = String(textValue);
  }
  return node;
}

function appendChild(parent, node) {
  parent.appendChild(node);
  return node;
}

function symbolAttrs(extra) {
  return Object.assign({ stroke: INK, fill: PAPER, 'stroke-width': SYMBOL_STROKE_WIDTH }, extra || {});
}

function lineEl(parent, x1, y1, x2, y2, extra) {
  const attrs = symbolAttrs(Object.assign({ fill: 'none' }, extra || {}));
  attrs.x1 = fmt(x1);
  attrs.y1 = fmt(y1);
  attrs.x2 = fmt(x2);
  attrs.y2 = fmt(y2);
  return appendChild(parent, createEl('line', attrs));
}

function rectEl(parent, x, y, width, height, extra) {
  const attrs = symbolAttrs(extra || {});
  attrs.x = fmt(x);
  attrs.y = fmt(y);
  attrs.width = fmt(width);
  attrs.height = fmt(height);
  return appendChild(parent, createEl('rect', attrs));
}

function circleEl(parent, cx, cy, r, extra) {
  const attrs = symbolAttrs(extra || {});
  attrs.cx = fmt(cx);
  attrs.cy = fmt(cy);
  attrs.r = fmt(r);
  return appendChild(parent, createEl('circle', attrs));
}

function ellipseEl(parent, cx, cy, rx, ry, extra) {
  const attrs = symbolAttrs(extra || {});
  attrs.cx = fmt(cx);
  attrs.cy = fmt(cy);
  attrs.rx = fmt(rx);
  attrs.ry = fmt(ry);
  return appendChild(parent, createEl('ellipse', attrs));
}

function pathEl(parent, d, extra) {
  const attrs = symbolAttrs(Object.assign({ fill: 'none' }, extra || {}));
  attrs.d = d;
  return appendChild(parent, createEl('path', attrs));
}

function polygonEl(parent, points, extra) {
  const attrs = symbolAttrs(extra || {});
  attrs.points = points;
  return appendChild(parent, createEl('polygon', attrs));
}

function polylineEl(parent, points, extra) {
  const attrs = symbolAttrs(Object.assign({ fill: 'none' }, extra || {}));
  attrs.points = points;
  return appendChild(parent, createEl('polyline', attrs));
}

function textEl(parent, x, y, textValue, extra) {
  const attrs = Object.assign(
    { x: fmt(x), y: fmt(y), fill: INK, stroke: 'none', 'font-size': '4.5', 'font-family': FONT_STACK },
    extra || {}
  );
  attrs.x = fmt(x);
  attrs.y = fmt(y);
  return appendChild(parent, createEl('text', attrs, textValue));
}

function pointsString(points) {
  return points.map((point) => fmt(point.x) + ',' + fmt(point.y)).join(' ');
}

/* ---------------- equipment symbol families (local coords, centre 0,0) ---------------- */

function drawVerticalVessel(g, kind) {
  rectEl(g, -18, -22, 36, 44);
  ellipseEl(g, 0, -22, 18, 6);
  ellipseEl(g, 0, 22, 18, 6);
  pathEl(g, 'M-13,26 V34 M13,26 V34 M-17,34 H17');
  let hint = 'M-14,-12 H14 M-10,-16 V-8 M0,-16 V-8 M10,-16 V-8';
  if (kind === 'knockout_drum') {
    hint = 'M-14,6 H14 M-10,2 V10 M0,2 V10 M10,2 V10';
  } else if (kind === 'filter_separator') {
    hint = 'M-10,-14 V14 M0,-14 V14 M10,-14 V14 M-14,0 H14';
  } else if (kind === 'heater_treater') {
    hint = 'M-14,10 H4 V0 M-14,16 H14';
  } else if (kind === 'slug_catcher') {
    hint = 'M-14,0 H6 V10 H14';
  } else if (kind === 'reactor') {
    hint = 'M0,-20 V12 M-10,4 H10 M-8,12 H8';
  }
  pathEl(g, hint);
}

function drawHorizontalVessel(g) {
  rectEl(g, -24, -14, 48, 28);
  ellipseEl(g, -24, 0, 8, 14);
  ellipseEl(g, 24, 0, 8, 14);
  pathEl(g, 'M-16,12 V20 M16,12 V20 M-20,20 H20');
  pathEl(g, 'M-20,3 H20 M-8,3 V-8 H4');
}

function drawBatteryLimit(g) {
  rectEl(g, -20, -12, 40, 24);
  ellipseEl(g, -20, 0, 6, 12);
  ellipseEl(g, 20, 0, 6, 12);
  pathEl(g, 'M16,-19 V19 M16,0 H26 M-16,10 V17 M16,10 V17');
}

function packedHatchPath(downRight) {
  const parts = [];
  for (let row = -36; row <= 36; row += 12) {
    for (let col = -12; col <= 4; col += 8) {
      if (downRight) {
        parts.push('M' + col + ',' + row + ' L' + (col + 8) + ',' + (row + 8));
      } else {
        parts.push('M' + (col + 8) + ',' + row + ' L' + col + ',' + (row + 8));
      }
    }
  }
  return parts.join(' ');
}

function drawColumn(g, kind) {
  rectEl(g, -16, -48, 32, 96);
  ellipseEl(g, 0, -48, 16, 7);
  ellipseEl(g, 0, 48, 16, 7);
  if (kind === 'stabilizer_column') {
    const trays = [];
    for (let y = -32; y <= 32; y += 16) {
      trays.push('M-12,' + y + ' H12');
    }
    pathEl(g, trays.join(' '));
  } else if (kind === 'scrubber') {
    pathEl(g, packedHatchPath(false));
  } else {
    pathEl(g, packedHatchPath(true));
  }
  lineEl(g, 0, -56, 0, 56, { 'stroke-dasharray': '6 3' });
}

function drawTank(g) {
  rectEl(g, -26, -18, 52, 40);
  pathEl(g, 'M-26,-18 L0,-25 L26,-18', { fill: PAPER });
  lineEl(g, -22, 6, 22, 6);
  pathEl(g, 'M-20,22 V27 M20,22 V27 M14,-21 V-28');
}

function drawSulfurPit(g) {
  polygonEl(g, '-28,-6 28,-6 20,14 -20,14');
  lineEl(g, -33, -6, 33, -6);
  lineEl(g, -23, 2, 23, 2);
  pathEl(g, 'M-14,14 L-18,20 M0,14 V20 M14,14 L18,20');
}

function drawPump(g) {
  circleEl(g, -8, 0, 12);
  circleEl(g, -8, 0, 5);
  rectEl(g, 8, -8, 16, 16);
  lineEl(g, 4, 0, 8, 0);
  pathEl(g, 'M-22,14 H26 M-22,18 H26');
}

function drawCompressor(g, kind) {
  rectEl(g, -20, -12, 40, 24);
  circleEl(g, 0, 0, 8);
  if (kind === 'blower') {
    pathEl(g, 'M-20,-6 H-8 M-20,6 H-8 M8,-12 V-17 H20');
  } else {
    pathEl(g, 'M-20,-6 H20 M-20,6 H20');
  }
  pathEl(g, 'M-22,16 H22');
}

function drawTurbine(g) {
  rectEl(g, -24, -12, 48, 24);
  pathEl(g, 'M-16,0 L-8,-6 L0,0 L8,-6 L16,0');
  rectEl(g, -20, -5, 6, 10);
  rectEl(g, 14, -5, 6, 10);
  pathEl(g, 'M14,-12 V-19 H24');
  lineEl(g, -24, 16, 24, 16);
}

function drawHeatExchanger(g) {
  rectEl(g, -24, -14, 48, 28);
  pathEl(g, 'M-16,-14 V14 M16,-14 V14');
  pathEl(g, 'M-24,-6 H24 M-24,0 H24 M-24,6 H24');
  pathEl(g, 'M-16,14 V20 M16,14 V20 M-20,20 H20');
}

function drawAirCooler(g) {
  rectEl(g, -22, -12, 44, 26);
  circleEl(g, 0, -8, 9);
  pathEl(g, 'M0,-8 L0,-15 M0,-8 L6,-4 M0,-8 L-6,-4');
  pathEl(g, 'M-18,2 H18 M-18,8 H18');
  pathEl(g, 'M-18,14 V20 M18,14 V20 M-22,20 H22');
}

function drawWideHeated(g, kind) {
  rectEl(g, -26, -12, 52, 24);
  rectEl(g, 13, -26, 10, 14);
  pathEl(g, 'M-26,-4 H26 M-26,3 H26');
  if (kind === 'boiler') {
    pathEl(g, 'M-18,8 Q-12,-2 -6,8 Q0,0 6,8');
  } else {
    pathEl(g, 'M-18,4 H-6 M-18,9 H-6');
  }
  pathEl(g, 'M-20,12 V18 M14,12 V18 M-24,18 H24');
}

function drawColdBox(g) {
  rectEl(g, -18, -18, 36, 36);
  pathEl(g, 'M-12,-12 H12 L12,-4 H-12 L-12,4 H12 L12,12 H-12');
  pathEl(g, 'M-8,-18 V-24 M8,-18 V-24');
  lineEl(g, -20, 21, 20, 21);
}

function drawWellhead(g) {
  lineEl(g, 0, -24, 0, 24);
  pathEl(g, 'M0,-8 H18 M0,4 H-18');
  polygonEl(g, '18,-13 25,-8 18,-3');
  polygonEl(g, '-18,0 -25,4 -18,9');
  lineEl(g, -12, 24, 12, 24);
}

function drawManifold(g) {
  rectEl(g, -26, -4, 52, 8);
  pathEl(g, 'M0,-4 V-16 M-18,4 V16 M0,4 V16 M18,4 V16');
  polygonEl(g, '-22,8 -14,12 -22,16');
  polygonEl(g, '22,8 14,12 22,16');
}

function drawMeterSkid(g) {
  rectEl(g, -24, -14, 48, 28);
  circleEl(g, 0, 0, 9);
  pathEl(g, 'M0,0 L5,-5');
  pathEl(g, 'M-24,0 H-9 M9,0 H24');
  pathEl(g, 'M-26,17 H26');
}

function drawFlare(g) {
  polygonEl(g, '-5,22 5,22 3,-14 -3,-14');
  polygonEl(g, '-7,-14 7,-14 0,-26');
  pathEl(g, 'M-3,-27 Q0,-33 3,-27');
  pathEl(g, 'M0,-6 L-16,22 M0,-6 L16,22 M-10,22 H10');
}

function drawLoadingArm(g) {
  polylineEl(g, '-20,12 -6,-10 12,-10 20,4', { fill: 'none' });
  circleEl(g, -6, -10, 3);
  circleEl(g, 12, -10, 3);
  rectEl(g, -27, 5, 8, 11);
  pathEl(g, 'M-20,12 V20 H-8');
}

function drawPigBarrel(g) {
  rectEl(g, -26, -10, 52, 20);
  ellipseEl(g, -26, 0, 7, 10);
  pathEl(g, 'M18,-14 V14');
  pathEl(g, 'M-16,10 V18 M16,10 V18');
  lineEl(g, -33, 0, -26, 0);
}

function drawClausFurnace(g) {
  rectEl(g, -20, -16, 40, 32);
  polygonEl(g, '-32,-6 -20,-12 -20,0');
  rectEl(g, 8, -28, 12, 12);
  pathEl(g, 'M-12,8 Q-6,-2 2,8');
  pathEl(g, 'M-22,16 H22');
}

function drawIncinerator(g) {
  rectEl(g, -18, -14, 36, 28);
  rectEl(g, 6, -28, 10, 14);
  pathEl(g, 'M-18,2 H18');
  rectEl(g, -11, -3, 10, 11);
  pathEl(g, 'M-20,14 H20 M-20,18 H20');
}

function drawCoolingTower(g) {
  polygonEl(g, '-20,20 20,20 14,-16 -14,-16');
  pathEl(g, 'M-16,10 H16 M-14,0 H14 M-12,-8 H12');
  circleEl(g, 0, -20, 5);
  pathEl(g, 'M0,-20 L-4,-24 M0,-20 L4,-24');
  lineEl(g, -24, 23, 24, 23);
}

function drawSphere(g) {
  circleEl(g, 0, 0, 24);
  lineEl(g, -14, 20, -18, 28);
  lineEl(g, 14, 20, 18, 28);
  lineEl(g, -20, 28, 20, 28);
}

function drawFiredHeater(g) {
  rectEl(g, -22, -16, 44, 32);
  lineEl(g, 10, -16, 10, -30);
  lineEl(g, -16, -6, 16, -6);
  lineEl(g, -16, 2, 16, 2);
  polygonEl(g, '-6,16 6,16 0,8');
}

function drawReciprocatingPump(g) {
  circleEl(g, -8, 0, 10);
  rectEl(g, 2, -9, 18, 18);
  lineEl(g, -8, 0, 2, 0);
  lineEl(g, 2, 0, 10, 0);
  rectEl(g, 6, -3, 8, 6);
}

function drawReciprocatingCompressor(g) {
  rectEl(g, -20, -12, 40, 24);
  rectEl(g, -14, -7, 16, 14);
  lineEl(g, 2, 0, 20, 0);
}

function drawEquipment(g, originalType) {
  const kind = CANONICAL_EQUIPMENT[originalType] || originalType;
  switch (kind) {
    case 'vertical_separator':
    case 'knockout_drum':
    case 'filter_separator':
    case 'heater_treater':
    case 'slug_catcher':
    case 'reactor':
      drawVerticalVessel(g, kind);
      break;
    case 'horizontal_vessel':
      drawHorizontalVessel(g);
      break;
    case 'battery_limit':
      drawBatteryLimit(g);
      break;
    case 'absorption_column':
    case 'stabilizer_column':
    case 'scrubber':
      drawColumn(g, kind);
      break;
    case 'storage_tank':
    case 'produced_water_tank':
      drawTank(g);
      break;
    case 'sulfur_pit':
      drawSulfurPit(g);
      break;
    case 'pump':
      drawPump(g);
      break;
    case 'compressor':
    case 'blower':
      drawCompressor(g, kind);
      break;
    case 'gtg':
    case 'stg':
      drawTurbine(g);
      break;
    case 'heat_exchanger':
      drawHeatExchanger(g);
      break;
    case 'air_cooler':
      drawAirCooler(g);
      break;
    case 'heat_recovery':
    case 'whb':
    case 'boiler':
    case 'hrsg':
      drawWideHeated(g, kind);
      break;
    case 'cold_box':
    case 'mche':
      drawColdBox(g);
      break;
    case 'wellhead':
      drawWellhead(g);
      break;
    case 'manifold':
      drawManifold(g);
      break;
    case 'meter_skid':
      drawMeterSkid(g);
      break;
    case 'flare':
    case 'flare_stack':
      drawFlare(g);
      break;
    case 'loading_arm':
      drawLoadingArm(g);
      break;
    case 'pig_launcher':
    case 'pig_receiver':
    case 'pig_trap':
      drawPigBarrel(g);
      break;
    case 'claus_furnace':
      drawClausFurnace(g);
      break;
    case 'incinerator':
      drawIncinerator(g);
      break;
    case 'cooling_tower':
      drawCoolingTower(g);
      break;
    case 'sphere':
      drawSphere(g);
      break;
    case 'fired-heater':
      drawFiredHeater(g);
      break;
    case 'reciprocating-pump':
      drawReciprocatingPump(g);
      break;
    case 'reciprocating-compressor':
      drawReciprocatingCompressor(g);
      break;
    default:
      throw new TypeError(
        'Unknown equipment symbol type "' +
          String(originalType) +
          '". Supported equipment types: ' +
          SUPPORTED_EQUIPMENT_TYPES.join(', ')
      );
  }
}

/* ---------------- valves (local X axis) ---------------- */

function addBowtie(g) {
  polygonEl(g, '-10,-7 0,0 -10,7');
  polygonEl(g, '10,-7 0,0 10,7');
}

function valveActuatorString(item) {
  if (!item || item.actuator === null || item.actuator === undefined) return '';
  return String(item.actuator).toLowerCase();
}

function hasValveActuator(item) {
  return valveActuatorString(item).trim() !== '';
}

function addManualHandwheel(g) {
  lineEl(g, 0, 0, 0, -10);
  lineEl(g, -6, -10, 6, -10);
}

function addManualLever(g) {
  lineEl(g, 0, 0, 9, -7);
}

function drawControlValve(g, item) {
  const actuator = valveActuatorString(item);
  if (actuator.includes('motor') || actuator.includes('mov')) {
    addBowtie(g);
    lineEl(g, 0, 0, 0, -11);
    circleEl(g, 0, -16, 5);
    textEl(g, 0, -14.6, 'M', { 'text-anchor': 'middle', 'font-size': '4' });
  } else if (actuator.includes('solenoid') || actuator.includes('sov') || actuator.includes('esdv')) {
    addBowtie(g);
    lineEl(g, 0, 0, 0, -12);
    rectEl(g, -6, -20, 12, 8, { fill: INK });
    textEl(g, 0, -14.6, 'S', { 'text-anchor': 'middle', 'font-size': '4', fill: PAPER });
  } else if (actuator.includes('hydraulic')) {
    addBowtie(g);
    lineEl(g, 0, 0, 0, -12);
    rectEl(g, -9, -19, 18, 7, { fill: INK });
    lineEl(g, 0, -12, 0, -15);
  } else if (actuator.includes('piston')) {
    addBowtie(g);
    lineEl(g, 0, 0, 0, -12);
    rectEl(g, -9, -19, 18, 7);
    lineEl(g, 0, -12, 0, -15);
  } else {
    addBowtie(g);
    lineEl(g, 0, 0, 0, -10);
    pathEl(g, 'M-8,-10 A8,6 0 0 1 8,-10 Z', { fill: PAPER });
    lineEl(g, 0, -14, 0, -22);
  }
  if (item && item.failPosition !== null && item.failPosition !== undefined) {
    const failPosition = String(item.failPosition).trim().toLowerCase();
    if (failPosition === 'fc' || failPosition.includes('closed')) {
      polygonEl(g, '10,-8 3,-5 10,-2', { fill: INK });
    } else if (failPosition === 'fo' || failPosition.includes('open')) {
      polygonEl(g, '3,-8 10,-5 3,-2', { fill: INK });
    }
  }
}

function drawValve(g, type, item) {
  switch (type) {
    case 'gate-valve':
      addBowtie(g);
      if (!hasValveActuator(item)) addManualHandwheel(g);
      break;
    case 'globe-valve':
      addBowtie(g);
      pathEl(g, 'M-6,0 A6,6 0 0 1 6,0');
      if (!hasValveActuator(item)) addManualHandwheel(g);
      break;
    case 'ball-valve':
      addBowtie(g);
      circleEl(g, 0, 0, 4.5);
      if (!hasValveActuator(item)) addManualLever(g);
      break;
    case 'butterfly-valve':
      addBowtie(g);
      lineEl(g, 0, -7, 0, 7);
      if (!hasValveActuator(item)) addManualLever(g);
      break;
    case 'needle-valve':
      polygonEl(g, '-8,-5 0,0 -8,5');
      polygonEl(g, '8,-5 0,0 8,5');
      lineEl(g, 0, 0, 0, -14);
      lineEl(g, -5, -14, 5, -14);
      break;
    case 'plug-valve':
      polygonEl(g, '-10,0 0,-6 10,0 0,6');
      lineEl(g, 0, -6, 0, -12);
      break;
    case 'diaphragm-valve':
      polygonEl(g, '-10,-5 10,-5 10,5 -10,5');
      pathEl(g, 'M-6,-5 Q0,-13 6,-5');
      lineEl(g, 0, -5, 0, -12);
      break;
    case 'control-valve':
      drawControlValve(g, item);
      break;
    case 'check-valve':
      polygonEl(g, '-10,-7 0,0 -10,7');
      lineEl(g, 8, -7, 8, 7);
      lineEl(g, 8, -6, -4, 4);
      break;
    case 'psv':
      polygonEl(g, '-9,7 9,7 0,0');
      polygonEl(g, '0,0 10,-5 10,5');
      lineEl(g, 0, 7, 0, 15);
      pathEl(g, 'M0,0 L0,-4 L-4,-6 L4,-9 L-4,-12 L0,-15');
      break;
    case 'strainer':
      addBowtie(g);
      lineEl(g, 0, 0, -7, 11);
      lineEl(g, -11, 8, -3, 14);
      break;
    case 'spectacle-blind':
      circleEl(g, -6, 0, 7);
      circleEl(g, 6, 0, 7);
      break;
    case 'reducer':
      polygonEl(g, '-12,-8 12,-4 12,4 -12,8');
      lineEl(g, -12, -8, -12, 8);
      lineEl(g, 12, -4, 12, 4);
      break;
    case 'flange':
      rectEl(g, -9, -8, 4, 16);
      rectEl(g, 5, -8, 4, 16);
      break;
    default:
      throw new TypeError(
        'Unknown valve symbol type "' + String(type) + '". Supported valve types: ' + SUPPORTED_VALVE_TYPES.join(', ')
      );
  }
}

/* ---------------- instruments and off-page connectors ---------------- */

function pidDeriveFunctionLetters(tag) {
  if (typeof tag !== 'string') return '';
  const match = tag.match(/^[A-Za-z]+/);
  return match ? match[0].toUpperCase() : '';
}

function loopNumberFromTag(tag) {
  if (typeof tag !== 'string') return '';
  const index = tag.indexOf('-');
  return index >= 0 ? tag.slice(index + 1) : '';
}

function drawInstrumentInto(g, item) {
  const location =
    item && typeof item.location === 'string' && item.location !== '' ? item.location.toLowerCase() : 'field';
  if (location === 'dcs' || location === 'plc') {
    circleEl(g, 0, 0, 10);
    rectEl(g, -6, -3.5, 12, 7);
  } else if (location === 'panel') {
    rectEl(g, -10, -7, 20, 14, { rx: '2' });
  } else if (location === 'sis') {
    circleEl(g, 0, 0, 10);
    circleEl(g, 0, 0, 7.5);
  } else {
    circleEl(g, 0, 0, 10);
  }
  const functionLetters =
    item && item.functionLetters !== undefined && item.functionLetters !== null && item.functionLetters !== ''
      ? String(item.functionLetters)
      : pidDeriveFunctionLetters(item ? item.tag : '');
  const loopNumber = loopNumberFromTag(item ? item.tag : '');
  textEl(g, 0, -1.2, functionLetters, { 'text-anchor': 'middle' });
  textEl(g, 0, 3.4, loopNumber, { 'text-anchor': 'middle' });
}

function drawOffPageInto(g, item) {
  polygonEl(g, '-17,0 -11,-5.5 11,-5.5 17,0 11,5.5 -11,5.5');
  textEl(g, 0, 1.5, item ? String(item.tag || '') : '', { 'text-anchor': 'middle' });
  if (item && item.tag) {
    g.setAttribute('data-tag', String(item.tag));
  }
  if (item && item.targetSheetId !== null && item.targetSheetId !== undefined && item.targetSheetId !== '') {
    g.setAttribute('data-target-sheet', String(item.targetSheetId));
  }
  if (
    item &&
    item.targetConnectorId !== null &&
    item.targetConnectorId !== undefined &&
    item.targetConnectorId !== ''
  ) {
    g.setAttribute('data-target-connector', String(item.targetConnectorId));
  }
}

function drawOffPage(item) {
  const g = createEl('g', item && item.type ? { 'data-type': String(item.type) } : {});
  drawOffPageInto(g, item || {});
  return g;
}

function supportedSummary() {
  return (
    'Supported equipment types: ' +
    SUPPORTED_EQUIPMENT_TYPES.join(', ') +
    '. Supported valve types: ' +
    SUPPORTED_VALVE_TYPES.join(', ') +
    '. Also supported: instrument, off-page-connector.'
  );
}

function renderSymbol(item) {
  ensureDocument();
  if (!pidIsPlainObject(item) || typeof item.type !== 'string' || item.type === '') {
    throw new TypeError('renderSymbol requires an item object with a type string. ' + supportedSummary());
  }
  const type = item.type;
  const attrs = { 'data-type': type };
  if (item.tag) attrs['data-tag'] = String(item.tag);
  const g = createEl('g', attrs);
  if (type === 'instrument') {
    drawInstrumentInto(g, item);
    if (item.tag) g.setAttribute('data-tag', String(item.tag));
    return g;
  }
  if (type === 'off-page-connector') {
    drawOffPageInto(g, item);
    return g;
  }
  if (SUPPORTED_VALVE_TYPES.includes(type)) {
    drawValve(g, type, item);
    return g;
  }
  if (SUPPORTED_EQUIPMENT_TYPES.includes(type)) {
    drawEquipment(g, type);
    return g;
  }
  throw new TypeError('Unknown symbol type "' + String(type) + '". ' + supportedSummary());
}

/* ---------------- endpoint resolution ---------------- */

const RENDER_ITEM_COLLECTIONS = ['equipment', 'valves', 'instruments', 'offPageConnectors'];

function manualFindItemInSheet(sheet, itemId) {
  if (!pidIsPlainObject(sheet) || itemId === null || itemId === undefined) return null;
  for (const collection of RENDER_ITEM_COLLECTIONS) {
    const items = Array.isArray(sheet[collection]) ? sheet[collection] : [];
    for (const candidate of items) {
      if (candidate && typeof candidate === 'object' && candidate.id === itemId) {
        return { sheet: sheet, collection: collection, item: candidate };
      }
    }
  }
  return null;
}

function lookupItem(doc, sheet, itemId) {
  const model = resolveModel();
  if (model) {
    if (typeof model.findItemInSheet === 'function') {
      try {
        const found = model.findItemInSheet(sheet, itemId);
        if (found) return found;
      } catch (_err) {
        // Fall through to the document-wide lookup.
      }
    }
    if (typeof model.findItem === 'function') {
      try {
        const found = model.findItem(doc, itemId);
        if (found) return found;
      } catch (_err) {
        // Fall through to the manual lookup below.
      }
    }
  }
  const local = manualFindItemInSheet(sheet, itemId);
  if (local) return local;
  if (pidIsPlainObject(doc) && Array.isArray(doc.sheets)) {
    for (const candidateSheet of doc.sheets) {
      const found = manualFindItemInSheet(candidateSheet, itemId);
      if (found) return found;
    }
  }
  return null;
}

function itemCentre(item) {
  if (item && pidIsFiniteNumber(item.x) && pidIsFiniteNumber(item.y)) {
    return { x: item.x, y: item.y };
  }
  return null;
}

function resolveNozzlePoint(item, nozzleId, fallbackToCentre) {
  const model = resolveModel();
  if (model && typeof model.getSymbolNozzles === 'function') {
    try {
      const nozzles = model.getSymbolNozzles(item);
      if (Array.isArray(nozzles) && nozzles.length > 0) {
        let chosen = null;
        if (nozzleId !== null && nozzleId !== undefined && nozzleId !== '') {
          chosen = nozzles.find((nozzle) => nozzle && nozzle.id === nozzleId) || null;
        }
        if (!chosen) chosen = nozzles[0];
        if (chosen && pidIsFiniteNumber(chosen.x) && pidIsFiniteNumber(chosen.y)) {
          return { x: chosen.x, y: chosen.y };
        }
      }
    } catch (_err) {
      // Fall through to the centre fallback when allowed.
    }
  }
  return fallbackToCentre ? itemCentre(item) : null;
}

function resolveEndpoint(endpoint, doc, sheet, fallbackToCentre) {
  if (!pidIsPlainObject(endpoint)) return null;
  if (endpoint.itemId !== null && endpoint.itemId !== undefined) {
    const found = lookupItem(doc, sheet, endpoint.itemId);
    if (found && found.item) {
      const point = resolveNozzlePoint(found.item, endpoint.nozzleId, fallbackToCentre);
      if (point) return point;
    }
    // Unresolved itemId falls through to a finite {x, y} below.
  }
  if (pidIsFiniteNumber(endpoint.x) && pidIsFiniteNumber(endpoint.y)) {
    return { x: endpoint.x, y: endpoint.y };
  }
  return null;
}

function endpointHasAttachedNozzle(endpoint, doc, sheet) {
  if (!pidIsPlainObject(endpoint) || endpoint.itemId === null || endpoint.itemId === undefined) return false;
  const found = lookupItem(doc, sheet, endpoint.itemId);
  if (!found || !found.item) return false;
  return Boolean(resolveNozzlePoint(found.item, endpoint.nozzleId, false));
}

function collectLinePoints(owner, start, end) {
  const points = [start];
  const waypoints = Array.isArray(owner.waypoints) ? owner.waypoints : [];
  for (const waypoint of waypoints) {
    if (waypoint && pidIsFiniteNumber(waypoint.x) && pidIsFiniteNumber(waypoint.y)) {
      points.push({ x: waypoint.x, y: waypoint.y });
    }
  }
  points.push(end);
  return points;
}

function axisSegment(start, end) {
  if (start.x === end.x && start.y === end.y) return null;
  if (start.y === end.y) return { horizontal: true, start: start, end: end };
  if (start.x === end.x) return { horizontal: false, start: start, end: end };
  return null;
}

function computeJumpCrossings(resolvedLines) {
  const crossingsByLine = resolvedLines.map(() => []);
  const eps = 1e-9;
  for (let i = 0; i < resolvedLines.length; i += 1) {
    for (let j = i + 1; j < resolvedLines.length; j += 1) {
      const pointsI = resolvedLines[i].points;
      const pointsJ = resolvedLines[j].points;
      for (let si = 0; si < pointsI.length - 1; si += 1) {
        const segI = axisSegment(pointsI[si], pointsI[si + 1]);
        if (!segI) continue;
        for (let sj = 0; sj < pointsJ.length - 1; sj += 1) {
          const segJ = axisSegment(pointsJ[sj], pointsJ[sj + 1]);
          if (!segJ) continue;
          if (segI.horizontal === segJ.horizontal) continue;
          const horiz = segI.horizontal ? segI : segJ;
          const vert = segI.horizontal ? segJ : segI;
          const cx = vert.start.x;
          const cy = horiz.start.y;
          const minHx = Math.min(horiz.start.x, horiz.end.x);
          const maxHx = Math.max(horiz.start.x, horiz.end.x);
          const minVy = Math.min(vert.start.y, vert.end.y);
          const maxVy = Math.max(vert.start.y, vert.end.y);
          if (!(cx > minHx + eps && cx < maxHx - eps && cy > minVy + eps && cy < maxVy - eps)) {
            continue;
          }
          const laterStart = pointsJ[sj];
          const distAlong = segJ.horizontal ? Math.abs(cx - laterStart.x) : Math.abs(cy - laterStart.y);
          crossingsByLine[j].push({
            cx: cx,
            cy: cy,
            segmentIndex: sj,
            distance: distAlong,
            horizontal: segJ.horizontal
          });
        }
      }
    }
  }
  for (const crossings of crossingsByLine) {
    crossings.sort((a, b) => {
      if (a.segmentIndex !== b.segmentIndex) return a.segmentIndex - b.segmentIndex;
      if (a.distance !== b.distance) return a.distance - b.distance;
      if (a.cy !== b.cy) return a.cy - b.cy;
      return a.cx - b.cx;
    });
  }
  return crossingsByLine;
}

function drawJumpArc(parent, crossing, stroke) {
  let d;
  if (crossing.horizontal) {
    d =
      'M ' +
      fmt(crossing.cx - 3) +
      ' ' +
      fmt(crossing.cy) +
      ' A 3 3 0 0 1 ' +
      fmt(crossing.cx + 3) +
      ' ' +
      fmt(crossing.cy);
  } else {
    d =
      'M ' +
      fmt(crossing.cx) +
      ' ' +
      fmt(crossing.cy - 3) +
      ' A 3 3 0 0 1 ' +
      fmt(crossing.cx) +
      ' ' +
      fmt(crossing.cy + 3);
  }
  appendChild(parent, createEl('path', { d: d, stroke: PAPER, 'stroke-width': '2.2', fill: 'none' }));
  appendChild(parent, createEl('path', { d: d, stroke: stroke || INK, 'stroke-width': '0.8', fill: 'none' }));
}

/* ---------------- sheet layers ---------------- */

function layerGroup(svg, name) {
  const g = createEl('g', { 'data-layer': name });
  svg.appendChild(g);
  return g;
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') {
      return String(value);
    }
  }
  return '';
}

function buildTitleBlock(parent, doc, sheet, widthMm, heightMm) {
  const titleBlock = pidIsPlainObject(sheet.titleBlock) ? sheet.titleBlock : {};
  const project = pidIsPlainObject(doc.project) ? doc.project : {};
  let sheetIndex = -1;
  if (Array.isArray(doc.sheets)) {
    sheetIndex = doc.sheets.indexOf(sheet);
    if (sheetIndex < 0) {
      sheetIndex = doc.sheets.findIndex((candidate) => candidate && candidate.id === sheet.id);
    }
  }
  if (sheetIndex < 0) {
    sheetIndex = pidIsFiniteNumber(sheet.sheetNumber) && sheet.sheetNumber > 0 ? sheet.sheetNumber - 1 : 0;
  }
  const sheetTotal = Array.isArray(doc.sheets) && doc.sheets.length > 0 ? doc.sheets.length : sheetIndex + 1;

  let scaleText;
  const rawScale = firstNonEmpty([titleBlock.scale]);
  if (rawScale !== '') {
    scaleText = rawScale.indexOf('1:') === 0 ? rawScale : '1:' + rawScale;
  } else if (pidIsFiniteNumber(sheet.scaleDenominator)) {
    scaleText = '1:' + fmt(sheet.scaleDenominator);
  } else {
    scaleText = '1:50';
  }

  const fields = [
    { key: 'project', label: 'Project', value: firstNonEmpty([titleBlock.project, project.name]) },
    { key: 'drawingNo', label: 'Drawing No.', value: firstNonEmpty([titleBlock.drawingNo, project.number]) },
    { key: 'title', label: 'Title', value: firstNonEmpty([titleBlock.title, sheet.sheetTitle, sheet.title]) },
    { key: 'revision', label: 'Rev', value: firstNonEmpty([titleBlock.revision, project.revision]) },
    { key: 'scale', label: 'Scale', value: scaleText },
    { key: 'sheet', label: 'Sheet', value: String(sheetIndex + 1) + ' of ' + String(sheetTotal) },
    { key: 'date', label: 'Date', value: firstNonEmpty([titleBlock.date, project.date]) },
    { key: 'drawnBy', label: 'Drawn', value: firstNonEmpty([titleBlock.drawnBy, titleBlock.drawn, project.drawnBy]) },
    {
      key: 'checkedBy',
      label: 'Checked',
      value: firstNonEmpty([titleBlock.checkedBy, titleBlock.checked, project.checkedBy])
    }
  ];

  const blockW = Math.min(190, widthMm * 0.42);
  const blockH = Math.min(46, heightMm * 0.18);
  const x0 = widthMm - 14 - blockW;
  const y0 = heightMm - 14 - blockH;
  const colFractions = [0, 0.34, 0.67, 1];
  const rowH = blockH / 3;

  // Clean white paper base + subtle ISO 7200 header band on row 1
  rectEl(parent, x0, y0, blockW, blockH, { stroke: 'none', fill: PAPER });
  rectEl(parent, x0, y0, blockW, rowH, { stroke: 'none', fill: '#F8FAFC' });
  for (let row = 0; row < fields.length; row += 1) {
    const field = fields[row];
    const col = row % 3;
    const cellX = x0 + blockW * colFractions[col];
    const cellY = y0 + Math.floor(row / 3) * rowH;
    const cell = createEl('g', { 'data-field': field.key });
    parent.appendChild(cell);
    textEl(cell, cellX + 2.2, cellY + rowH * 0.34, field.label, {
      stroke: 'none',
      fill: MUTED_INK,
      'font-size': '2.7',
      'font-weight': '600',
      'letter-spacing': '0.18'
    });
    const isDrawingTitle = field.key === 'title';
    textEl(cell, cellX + 2.2, cellY + rowH * 0.78, field.value, {
      stroke: 'none',
      fill: isDrawingTitle ? '#0F172A' : INK,
      'font-size': isDrawingTitle ? '4.3' : '3.8',
      'font-weight': isDrawingTitle ? '700' : '600'
    });
  }
  for (let row = 1; row < 3; row += 1) {
    lineEl(parent, x0, y0 + row * rowH, x0 + blockW, y0 + row * rowH, {
      stroke: BORDER_INK,
      'stroke-width': '0.35'
    });
  }
  for (let col = 1; col < 3; col += 1) {
    lineEl(parent, x0 + blockW * colFractions[col], y0, x0 + blockW * colFractions[col], y0 + blockH, {
      stroke: BORDER_INK,
      'stroke-width': '0.35'
    });
  }
  rectEl(parent, x0, y0, blockW, blockH, { stroke: BORDER_INK, 'stroke-width': '0.75', fill: 'none' });
}

function pointFromRaw(raw) {
  if (Array.isArray(raw) && raw.length >= 2 && pidIsFiniteNumber(raw[0]) && pidIsFiniteNumber(raw[1])) {
    return { x: raw[0], y: raw[1] };
  }
  if (raw && typeof raw === 'object' && pidIsFiniteNumber(raw.x) && pidIsFiniteNumber(raw.y)) {
    return { x: raw.x, y: raw.y };
  }
  return null;
}

function redlinePoints(item) {
  const raw = item.points !== undefined ? item.points : item.waypoints;
  if (typeof raw === 'string') {
    const points = [];
    for (const token of raw.trim().split(/\s+/)) {
      if (!token) continue;
      const parts = token.split(',');
      if (parts.length >= 2) {
        const x = Number(parts[0]);
        const y = Number(parts[1]);
        if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x: x, y: y });
      }
    }
    return points;
  }
  if (!Array.isArray(raw)) return [];
  const points = [];
  for (const entry of raw) {
    const point = pointFromRaw(entry);
    if (point) points.push(point);
  }
  return points;
}

const HIT_RECT_PAD_MM = 8;

function placedGroup(parent, item, includeTagText, useOffPageDrawer, isSelected, zoom = 1) {
  const x = pidIsFiniteNumber(item.x) ? item.x : 0;
  const y = pidIsFiniteNumber(item.y) ? item.y : 0;
  const rotation = pidIsFiniteNumber(item.rotation) ? item.rotation : 0;
  const itemScale = pidIsFiniteNumber(item.scale) && item.scale > 0 ? item.scale : 1;
  const scaleX = (item.flipX ? -1 : 1) * itemScale;
  const scaleY = (item.flipY ? -1 : 1) * itemScale;
  const transform =
    'translate(' + fmt(x) + ' ' + fmt(y) + ') rotate(' + fmt(rotation) + ') scale(' + fmt(scaleX) + ' ' + fmt(scaleY) + ')';
  const wrapperAttrs = {
    transform: transform,
    'data-item-id': item.id !== null && item.id !== undefined ? String(item.id) : '',
    'data-tag': item.tag ? String(item.tag) : '',
    'data-type': item.type ? String(item.type) : ''
  };
  if (
    useOffPageDrawer &&
    item.targetSheetId !== null &&
    item.targetSheetId !== undefined &&
    item.targetSheetId !== ''
  ) {
    wrapperAttrs['data-target-sheet'] = String(item.targetSheetId);
  }
  wrapperAttrs.class = 'pid-doc-item' + (isSelected ? ' pid-doc-selected' : '');
  const wrapper = createEl('g', wrapperAttrs);
  parent.appendChild(wrapper);
  // Invisible hit rect (first child, centred on the symbol in local coords so
  // the wrapper transform scales it once with item.scale).
  const hitSize = selectionFootprintSize(item, useOffPageDrawer ? 'offPageConnectors' : undefined, false);
  const safeZoom = pidIsFiniteNumber(zoom) && zoom > 0 ? zoom : 1;
  const hitPad = HIT_RECT_PAD_MM / safeZoom;
  rectEl(wrapper, -hitSize.width / 2 - hitPad, -hitSize.height / 2 - hitPad, hitSize.width + hitPad * 2, hitSize.height + hitPad * 2, {
    fill: 'none',
    stroke: 'none',
    'pointer-events': 'all',
    class: 'pid-doc-hit-rect'
  });
  const symbol = useOffPageDrawer ? drawOffPage(item) : renderSymbol(item);
  wrapper.appendChild(symbol);
  if (includeTagText && item.tag) {
    // Tag sits in the rotated local frame, so it turns with the symbol.
    textEl(wrapper, 0, 30, String(item.tag), { 'text-anchor': 'middle' });
  }
  return wrapper;
}

function pidAsArray(value) {
  return Array.isArray(value) ? value : [];
}

/* ---------------- selection overlay ---------------- */

const SELECTION_OVERLAY_PAD_MM = 8;
const SELECTION_FALLBACK_WIDTH_MM = 60;
const SELECTION_FALLBACK_HEIGHT_MM = 40;

// Approximate symbol footprints (width x height, mm) matching the local
// coordinates drawn by the draw* symbol helpers above.
const EQUIPMENT_SELECTION_FOOTPRINTS = Object.freeze({
  vertical_separator: { width: 36, height: 62 },
  knockout_drum: { width: 36, height: 62 },
  filter_separator: { width: 36, height: 62 },
  heater_treater: { width: 36, height: 62 },
  slug_catcher: { width: 36, height: 62 },
  reactor: { width: 36, height: 62 },
  horizontal_vessel: { width: 64, height: 40 },
  battery_limit: { width: 52, height: 38 },
  absorption_column: { width: 32, height: 112 },
  stabilizer_column: { width: 32, height: 112 },
  scrubber: { width: 32, height: 112 },
  storage_tank: { width: 52, height: 52 },
  produced_water_tank: { width: 52, height: 52 },
  sulfur_pit: { width: 66, height: 26 },
  pump: { width: 48, height: 30 },
  compressor: { width: 44, height: 33 },
  blower: { width: 44, height: 33 },
  gtg: { width: 48, height: 35 },
  stg: { width: 48, height: 35 },
  heat_exchanger: { width: 48, height: 34 },
  air_cooler: { width: 44, height: 37 },
  heat_recovery: { width: 52, height: 44 },
  whb: { width: 52, height: 44 },
  boiler: { width: 52, height: 44 },
  hrsg: { width: 52, height: 44 },
  cold_box: { width: 40, height: 45 },
  mche: { width: 40, height: 45 },
  wellhead: { width: 50, height: 48 },
  manifold: { width: 52, height: 32 },
  meter_skid: { width: 52, height: 31 },
  flare: { width: 32, height: 55 },
  flare_stack: { width: 32, height: 55 },
  loading_arm: { width: 47, height: 33 },
  pig_launcher: { width: 59, height: 32 },
  pig_receiver: { width: 59, height: 32 },
  pig_trap: { width: 59, height: 32 },
  claus_furnace: { width: 54, height: 44 },
  incinerator: { width: 40, height: 46 },
  cooling_tower: { width: 48, height: 48 },
  sphere: { width: 52, height: 56 },
  'fired-heater': { width: 48, height: 46 },
  'reciprocating-pump': { width: 44, height: 24 },
  'reciprocating-compressor': { width: 44, height: 28 }
});

const VALVE_SELECTION_FOOTPRINTS = Object.freeze({
  'gate-valve': { width: 20, height: 14 },
  'globe-valve': { width: 20, height: 14 },
  'check-valve': { width: 18, height: 14 },
  'ball-valve': { width: 20, height: 14 },
  'butterfly-valve': { width: 20, height: 14 },
  'control-valve': { width: 20, height: 29 },
  psv: { width: 19, height: 30 },
  strainer: { width: 21, height: 21 },
  'spectacle-blind': { width: 26, height: 14 },
  reducer: { width: 24, height: 16 },
  flange: { width: 18, height: 16 },
  'needle-valve': { width: 20, height: 20 },
  'plug-valve': { width: 24, height: 16 },
  'diaphragm-valve': { width: 24, height: 18 }
});

function selectionPositiveValue(item, keys) {
  for (const key of keys) {
    const value = item ? item[key] : undefined;
    if (pidIsFiniteNumber(value) && value > 0) return value;
  }
  return null;
}

function selectionFootprintSize(item, collection, includeScale) {
  const applyScale = includeScale !== false;
  const type = item && typeof item.type === 'string' ? item.type : '';
  const canonicalType = CANONICAL_EQUIPMENT[type] || type;
  let size = null;
  if (type === 'instrument' || collection === 'instruments') {
    const location = item && typeof item.location === 'string' ? item.location.toLowerCase() : '';
    size = location === 'panel' ? { width: 20, height: 14 } : { width: 20, height: 20 };
  } else if (type === 'off-page-connector' || collection === 'offPageConnectors') {
    size = { width: 34, height: 11 };
  } else if (Object.prototype.hasOwnProperty.call(VALVE_SELECTION_FOOTPRINTS, type)) {
    const valveSize = VALVE_SELECTION_FOOTPRINTS[type];
    size = { width: valveSize.width, height: valveSize.height };
  } else if (Object.prototype.hasOwnProperty.call(EQUIPMENT_SELECTION_FOOTPRINTS, canonicalType)) {
    const equipmentSize = EQUIPMENT_SELECTION_FOOTPRINTS[canonicalType];
    size = { width: equipmentSize.width, height: equipmentSize.height };
  } else {
    size = { width: SELECTION_FALLBACK_WIDTH_MM, height: SELECTION_FALLBACK_HEIGHT_MM };
  }
  const widthValue = selectionPositiveValue(item, ['w', 'width', 'widthMm']);
  const heightValue = selectionPositiveValue(item, ['h', 'height', 'heightMm']);
  const itemScale =
    applyScale && item && pidIsFiniteNumber(item.scale) && item.scale > 0 ? item.scale : 1;
  return {
    width: (widthValue !== null ? widthValue : size.width) * itemScale,
    height: (heightValue !== null ? heightValue : size.height) * itemScale
  };
}

function selectionRotatedSize(width, height, rotation) {
  if (!pidIsFiniteNumber(rotation) || rotation === 0) return { width: width, height: height };
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

function centredSelectionBox(item, collection) {
  if (!item || !pidIsFiniteNumber(item.x) || !pidIsFiniteNumber(item.y)) return null;
  const size = selectionFootprintSize(item, collection);
  const rotated = selectionRotatedSize(size.width, size.height, item.rotation);
  return {
    x: item.x - rotated.width / 2 - SELECTION_OVERLAY_PAD_MM,
    y: item.y - rotated.height / 2 - SELECTION_OVERLAY_PAD_MM,
    width: rotated.width + SELECTION_OVERLAY_PAD_MM * 2,
    height: rotated.height + SELECTION_OVERLAY_PAD_MM * 2
  };
}

function originSelectionBox(item, includeScale = false) {
  if (!item || !pidIsFiniteNumber(item.x) || !pidIsFiniteNumber(item.y)) return null;
  const widthValue = selectionPositiveValue(item, ['w', 'width', 'widthMm']);
  const heightValue = selectionPositiveValue(item, ['h', 'height', 'heightMm']);
  const itemScale = includeScale && pidIsFiniteNumber(item.scale) && item.scale > 0 ? item.scale : 1;
  const width = (widthValue !== null ? widthValue : SELECTION_FALLBACK_WIDTH_MM) * itemScale;
  const height = (heightValue !== null ? heightValue : SELECTION_FALLBACK_HEIGHT_MM) * itemScale;
  return {
    x: item.x - SELECTION_OVERLAY_PAD_MM,
    y: item.y - SELECTION_OVERLAY_PAD_MM,
    width: width + SELECTION_OVERLAY_PAD_MM * 2,
    height: height + SELECTION_OVERLAY_PAD_MM * 2
  };
}

function pointsSelectionBox(points) {
  const valid = [];
  for (const point of pidAsArray(points)) {
    if (point && pidIsFiniteNumber(point.x) && pidIsFiniteNumber(point.y)) valid.push(point);
  }
  if (valid.length === 0) return null;
  let minX = valid[0].x;
  let maxX = valid[0].x;
  let minY = valid[0].y;
  let maxY = valid[0].y;
  for (const point of valid) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  return {
    x: minX - SELECTION_OVERLAY_PAD_MM,
    y: minY - SELECTION_OVERLAY_PAD_MM,
    width: maxX - minX + SELECTION_OVERLAY_PAD_MM * 2,
    height: maxY - minY + SELECTION_OVERLAY_PAD_MM * 2
  };
}

function selectionPointsForItem(item) {
  const points = [];
  if (!item || typeof item !== 'object') return points;
  if (pidIsFiniteNumber(item.x1) && pidIsFiniteNumber(item.y1)) points.push({ x: item.x1, y: item.y1 });
  if (pidIsFiniteNumber(item.x2) && pidIsFiniteNumber(item.y2)) points.push({ x: item.x2, y: item.y2 });
  for (const point of redlinePoints(item)) points.push(point);
  const fromPoint = pointFromRaw(item.from);
  if (fromPoint) points.push(fromPoint);
  const toPoint = pointFromRaw(item.to);
  if (toPoint) points.push(toPoint);
  return points;
}

function selectionBoxForItem(item, collection, resolvedPoints) {
  if (!pidIsPlainObject(item)) return null;
  if (resolvedPoints && resolvedPoints.length > 0) {
    return pointsSelectionBox(resolvedPoints);
  }
  if (collection === 'areaBoxes') {
    return originSelectionBox(item);
  }
  if (collection === 'annotations') {
    return originSelectionBox(item, true);
  }
  if (collection === 'lines' || collection === 'signalLines') {
    // No resolved endpoints: only an explicit point list (or x1/y1/x2/y2)
    // describes the shape. Partial from/to points would invent a bbox.
    const explicitPoints = [];
    if (item.points !== undefined) {
      for (const point of redlinePoints(item)) explicitPoints.push(point);
    } else if (
      pidIsFiniteNumber(item.x1) &&
      pidIsFiniteNumber(item.y1) &&
      pidIsFiniteNumber(item.x2) &&
      pidIsFiniteNumber(item.y2)
    ) {
      explicitPoints.push({ x: item.x1, y: item.y1 });
      explicitPoints.push({ x: item.x2, y: item.y2 });
    }
    return explicitPoints.length >= 2 ? pointsSelectionBox(explicitPoints) : null;
  }
  const hasPointShape =
    item.points !== undefined ||
    item.waypoints !== undefined ||
    item.x1 !== undefined ||
    item.x2 !== undefined ||
    item.path !== undefined ||
    item.from !== undefined ||
    item.to !== undefined;
  if (hasPointShape) {
    const box = pointsSelectionBox(selectionPointsForItem(item));
    if (box) return box;
  }
  if (collection === 'redlines') {
    const box = pointsSelectionBox(redlinePoints(item));
    if (box) return box;
    return null;
  }
  if (pidIsFiniteNumber(item.x) && pidIsFiniteNumber(item.y)) {
    if (
      collection === 'equipment' ||
      collection === 'valves' ||
      collection === 'instruments' ||
      collection === 'offPageConnectors'
    ) {
      return centredSelectionBox(item, collection);
    }
    return originSelectionBox(item);
  }
  return null;
}

function renderSheet(doc, sheet, options) {
  ensureDocument();
  if (!pidIsPlainObject(doc)) {
    throw new TypeError('renderSheet requires a document object.');
  }
  if (!pidIsPlainObject(sheet)) {
    throw new TypeError('renderSheet requires a sheet object.');
  }
  if (
    !pidIsFiniteNumber(sheet.widthMm) ||
    !pidIsFiniteNumber(sheet.heightMm) ||
    sheet.widthMm <= 0 ||
    sheet.heightMm <= 0
  ) {
    throw new TypeError('renderSheet requires a sheet with positive finite widthMm and heightMm.');
  }
  const opts = pidIsPlainObject(options) ? options : {};
  const renderZoom = pidIsFiniteNumber(opts.zoom) && opts.zoom > 0 ? opts.zoom : 1;
  const visibleLayers = pidIsPlainObject(opts.visibleLayers) ? opts.visibleLayers : null;
  // Studio layer keys (pid_studio_ui this.layers: equipment, lines, valves,
  // instruments, annotations, tables, grid) mapped onto data-layer group
  // names emitted below; 'tables' toggles the 'title-block' group. Groups
  // without a studio key (signal-lines, area-boxes, redlines, off-page) are
  // honoured when passed by their own group name. Only an explicit false
  // hides a layer, via display="none", and only when visibleLayers is given.
  const hideLayerIfDisabled = (group, studioKey, groupName) => {
    if (!group || !visibleLayers) return group;
    if (visibleLayers[studioKey] === false || (groupName && visibleLayers[groupName] === false)) {
      group.setAttribute('display', 'none');
    }
    return group;
  };
  const collectionLayerKeys = {
    equipment: 'equipment',
    valves: 'valves',
    instruments: 'instruments',
    offPageConnectors: 'off-page',
    annotations: 'annotations',
    areaBoxes: 'area-boxes',
    redlines: 'redlines',
    lines: 'lines',
    signalLines: 'signal-lines'
  };
  const isCollectionVisible = (collection) => {
    const key = collectionLayerKeys[collection] || collection;
    return !visibleLayers || visibleLayers[key] !== false;
  };
  const selectedIdSet = new Set(
    Array.isArray(opts.selectedIds)
      ? opts.selectedIds
      : opts.selectedIds instanceof Set
        ? Array.from(opts.selectedIds)
        : []
  );
  const selectedIdStringSet = new Set();
  for (const selectedId of selectedIdSet) {
    if (selectedId !== null && selectedId !== undefined) selectedIdStringSet.add(String(selectedId));
  }
  const isSelectedId = (id) =>
    id !== null && id !== undefined && selectedIdStringSet.has(String(id));
  const lineSelectionKey = (line) => {
    if (!line) return null;
    if (line.id !== null && line.id !== undefined && line.id !== '') return line.id;
    return line.lineNumber !== null && line.lineNumber !== undefined && line.lineNumber !== '' ? line.lineNumber : null;
  };
  const widthMm = sheet.widthMm;
  const heightMm = sheet.heightMm;

  const svg = createEl('svg', {
    viewBox: '0 0 ' + fmt(widthMm) + ' ' + fmt(heightMm),
    width: fmt(widthMm) + 'mm',
    height: fmt(heightMm) + 'mm',
    xmlns: SVG_NS,
    'data-sheet-id': sheet.id !== null && sheet.id !== undefined ? String(sheet.id) : '',
    'data-format': sheet.format !== null && sheet.format !== undefined ? String(sheet.format) : ''
  });

  // paper
  const paper = layerGroup(svg, 'paper');
  rectEl(paper, 0, 0, widthMm, heightMm, { stroke: 'none', fill: PAPER });

  // grid (legacy gridVisible omission preserved when visibleLayers is
  // absent; with visibleLayers the group is emitted and hidden instead)
  if (visibleLayers || opts.gridVisible !== false) {
    const grid = layerGroup(svg, 'grid');
    hideLayerIfDisabled(grid, 'grid');
    gridPatternCounter += 1;
    const sanitizedId = String(sheet.id || 'sheet').replace(/[^A-Za-z0-9_-]/g, '-');
    const prefix = 'pid-' + (sanitizedId === '' ? 'sheet' : sanitizedId) + '-grid-' + gridPatternCounter;
    const minorId = prefix + '-minor';
    const majorId = prefix + '-major';
    const stepMm = pidIsFiniteNumber(sheet.gridStepMm) && sheet.gridStepMm > 0 ? sheet.gridStepMm : 5;
    const defs = createEl('defs', {});
    grid.appendChild(defs);
    const minorPattern = createEl('pattern', {
      id: minorId,
      width: fmt(stepMm),
      height: fmt(stepMm),
      patternUnits: 'userSpaceOnUse'
    });
    defs.appendChild(minorPattern);
    circleEl(minorPattern, 0, 0, 0.34, { fill: '#CBD5E1', stroke: 'none', opacity: '0.85' });
    const majorPattern = createEl('pattern', {
      id: majorId,
      width: '20',
      height: '20',
      patternUnits: 'userSpaceOnUse'
    });
    defs.appendChild(majorPattern);
    appendChild(
      majorPattern,
      createEl('path', { d: 'M20 0H0V20', stroke: '#E2E8F0', 'stroke-width': '0.28', fill: 'none' })
    );
    rectEl(grid, 14, 14, widthMm - 28, heightMm - 28, {
      stroke: 'none',
      fill: 'url(#' + majorId + ')'
    });
    rectEl(grid, 14, 14, widthMm - 28, heightMm - 28, {
      stroke: 'none',
      fill: 'url(#' + minorId + ')'
    });
  }

  // area-boxes
  const areaLayer = layerGroup(svg, 'area-boxes');
  hideLayerIfDisabled(areaLayer, 'area-boxes');
  for (const area of pidAsArray(sheet.areaBoxes)) {
    if (!pidIsPlainObject(area)) continue;
    const w = pidIsFiniteNumber(area.widthMm) ? area.widthMm : finiteOr(area.width, 0);
    const h = pidIsFiniteNumber(area.heightMm) ? area.heightMm : finiteOr(area.height, 0);
    const areaRect = rectEl(areaLayer, finiteOr(area.x, 0), finiteOr(area.y, 0), w, h, {
      stroke: '#334155',
      'stroke-width': '0.7',
      'stroke-dasharray': '5 2',
      fill: 'none',
      opacity: '0.9'
    });
    if (area.id !== null && area.id !== undefined && area.id !== '') {
      areaRect.setAttribute('data-item-id', String(area.id));
    }
    if (selectedIdSet.size > 0 && isSelectedId(area.id)) {
      areaRect.setAttribute('class', 'pid-doc-selected');
    }
    if (area.id !== null && area.id !== undefined && area.id !== '') {
      rectEl(areaLayer, finiteOr(area.x, 0), finiteOr(area.y, 0), w, h, {
        stroke: 'transparent',
        'stroke-width': String(6 / renderZoom),
        fill: 'transparent',
        'pointer-events': 'all',
        'data-item-id': String(area.id),
        class: 'pid-doc-area-hit'
      });
    }
    textEl(areaLayer, finiteOr(area.x, 0) + 2, finiteOr(area.y, 0) + 5, String(area.label || ''), {
      fill: INK
    });
  }

  // lines (unresolvable endpoints skip the whole line; see header note)
  const linesLayer = layerGroup(svg, 'lines');
  hideLayerIfDisabled(linesLayer, 'lines');
  const resolvedLines = [];
  for (const line of pidAsArray(sheet.lines)) {
    if (!pidIsPlainObject(line)) continue;
    const start = resolveEndpoint(line.from, doc, sheet, false);
    const end = resolveEndpoint(line.to, doc, sheet, false);
    if (!start || !end) continue;
    const points = collectLinePoints(line, start, end);
    if (points.length < 2) continue;
    resolvedLines.push({ line: line, points: points });
  }
  const crossingsByLine = computeJumpCrossings(resolvedLines);
  resolvedLines.forEach((resolved, lineIndex) => {
    const line = resolved.line;
    const lineKey = lineSelectionKey(line);
    const points = resolved.points;
    const lineStroke = resolveLineStroke(line);
    const direction =
      line.direction === 'forward' || line.direction === 'reverse' || line.direction === 'both'
        ? line.direction
        : 'forward';
    const linePolyline = appendChild(
      linesLayer,
      createEl('polyline', {
        points: pointsString(points),
        stroke: lineStroke,
        'stroke-width': '0.8',
        fill: 'none',
        'data-line-number': line.lineNumber ? String(line.lineNumber) : '',
        'data-line-id': lineKey !== null ? String(lineKey) : undefined,
        'data-direction': direction
      })
    );
    appendChild(
      linesLayer,
      createEl('polyline', {
        points: pointsString(points),
        stroke: 'transparent',
        'stroke-width': String(6 / renderZoom),
        fill: 'none',
        'pointer-events': 'stroke',
        class: 'pid-doc-line-hit',
        'data-line-number': line.lineNumber ? String(line.lineNumber) : '',
        'data-line-id':
          line.id !== null && line.id !== undefined && line.id !== '' ? String(line.id) : undefined
      })
    );
    if (isSelectedId(lineKey)) {
      linePolyline.setAttribute('class', 'pid-doc-selected');
    }
    for (const crossing of crossingsByLine[lineIndex]) {
      drawJumpArc(linesLayer, crossing, lineStroke);
    }
    const lastStart = points[points.length - 2];
    const lastEnd = points[points.length - 1];
    const dx = lastEnd.x - lastStart.x;
    const dy = lastEnd.y - lastStart.y;
    if (dx !== 0 || dy !== 0) {
      const midX = (lastStart.x + lastEnd.x) / 2;
      const midY = (lastStart.y + lastEnd.y) / 2;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const arrowAngles =
        direction === 'reverse' ? [angle + 180] : direction === 'both' ? [angle, angle + 180] : [angle];
      for (const arrowAngle of arrowAngles) {
        const arrow = createEl('g', {
          transform: 'translate(' + fmt(midX) + ' ' + fmt(midY) + ') rotate(' + fmt(arrowAngle) + ')',
          'data-line-number': line.lineNumber ? String(line.lineNumber) : undefined
        });
        linesLayer.appendChild(arrow);
        appendChild(arrow, createEl('path', { d: 'M0,0 L-4,-1.6 L-4,1.6 Z', fill: lineStroke, stroke: 'none' }));
      }
    }
    if (line.lineNumber) {
      const segmentCount = points.length - 1;
      let segmentIndex = Math.floor(segmentCount / 2);
      if (segmentIndex > segmentCount - 1) segmentIndex = segmentCount - 1;
      if (segmentIndex < 0) segmentIndex = 0;
      const segStart = points[segmentIndex];
      const segEnd = points[segmentIndex + 1];
      textEl(linesLayer, (segStart.x + segEnd.x) / 2, (segStart.y + segEnd.y) / 2 - 2, String(line.lineNumber), {
        'text-anchor': 'middle',
        'font-size': '4',
        fill: lineStroke,
        'data-line-number': String(line.lineNumber)
      });
    }
    for (const tee of pidAsArray(line.teePoints)) {
      const point = pointFromRaw(tee);
      if (point) {
        circleEl(linesLayer, point.x, point.y, 1.3, { fill: lineStroke, stroke: 'none' });
      }
    }
  });

  // signal-lines
  const signalLayer = layerGroup(svg, 'signal-lines');
  hideLayerIfDisabled(signalLayer, 'signal-lines');
  const resolvedSignalLines = [];
  for (const signalLine of pidAsArray(sheet.signalLines)) {
    if (!pidIsPlainObject(signalLine)) continue;
    const start = resolveEndpoint(signalLine.from, doc, sheet, true);
    const end = resolveEndpoint(signalLine.to, doc, sheet, true);
    if (!start || !end) continue;
    const points = collectLinePoints(signalLine, start, end);
    if (points.length < 2) continue;
    const style =
      typeof signalLine.style === 'string' && signalLine.style !== ''
        ? signalLine.style
        : typeof signalLine.signalStyle === 'string' && signalLine.signalStyle !== ''
          ? signalLine.signalStyle
          : 'impulse';
    const signalPolyline = appendChild(
      signalLayer,
      createEl('polyline', {
        points: pointsString(points),
        stroke: INK,
        'stroke-width': '0.5',
        fill: 'none',
        'stroke-dasharray': SIGNAL_DASH[style] || 'none',
        'data-signal-style': style,
        'data-signal-id':
          signalLine.id !== null && signalLine.id !== undefined && signalLine.id !== ''
            ? String(signalLine.id)
            : undefined
      })
    );
    appendChild(
      signalLayer,
      createEl('polyline', {
        points: pointsString(points),
        stroke: 'transparent',
        'stroke-width': String(6 / renderZoom),
        fill: 'none',
        'pointer-events': 'stroke',
        class: 'pid-doc-signal-hit',
        'data-signal-id':
          signalLine.id !== null && signalLine.id !== undefined && signalLine.id !== ''
            ? String(signalLine.id)
            : undefined
      })
    );
    if (isSelectedId(signalLine.id)) {
      signalPolyline.setAttribute('class', 'pid-doc-selected');
    }
    resolvedSignalLines.push({ signalLine: signalLine, points: points });
    circleEl(signalLayer, points[0].x, points[0].y, 0.9, { fill: INK, stroke: 'none' });
    const lastPoint = points[points.length - 1];
    circleEl(signalLayer, lastPoint.x, lastPoint.y, 0.9, { fill: INK, stroke: 'none' });
  }

  // equipment / valves / instruments / off-page
  const equipmentLayer = layerGroup(svg, 'equipment');
  hideLayerIfDisabled(equipmentLayer, 'equipment');
  for (const item of pidAsArray(sheet.equipment)) {
    if (pidIsPlainObject(item)) placedGroup(equipmentLayer, item, true, false, isSelectedId(item.id), renderZoom);
  }
  const valvesLayer = layerGroup(svg, 'valves');
  hideLayerIfDisabled(valvesLayer, 'valves');
  for (const item of pidAsArray(sheet.valves)) {
    if (pidIsPlainObject(item)) placedGroup(valvesLayer, item, true, false, isSelectedId(item.id), renderZoom);
  }
  const instrumentsLayer = layerGroup(svg, 'instruments');
  hideLayerIfDisabled(instrumentsLayer, 'instruments');
  for (const item of pidAsArray(sheet.instruments)) {
    if (pidIsPlainObject(item)) placedGroup(instrumentsLayer, item, false, false, isSelectedId(item.id), renderZoom);
  }
  const offPageLayer = layerGroup(svg, 'off-page');
  hideLayerIfDisabled(offPageLayer, 'off-page');
  for (const item of pidAsArray(sheet.offPageConnectors)) {
    if (pidIsPlainObject(item)) placedGroup(offPageLayer, item, false, true, isSelectedId(item.id), renderZoom);
  }

  // annotations
  const annotationsLayer = layerGroup(svg, 'annotations');
  hideLayerIfDisabled(annotationsLayer, 'annotations');
  for (const annotation of pidAsArray(sheet.annotations)) {
    if (!pidIsPlainObject(annotation)) continue;
    const annotationScale = pidIsFiniteNumber(annotation.scale) && annotation.scale > 0 ? annotation.scale : 1;
    const attrs = { 'font-size': fmt(5 * annotationScale), fill: INK, stroke: 'none' };
    if (annotation.id !== null && annotation.id !== undefined && annotation.id !== '') {
      attrs['data-item-id'] = String(annotation.id);
    }
    if (pidIsFiniteNumber(annotation.rotation) && annotation.rotation) {
      attrs.transform =
        'rotate(' +
        fmt(annotation.rotation) +
        ' ' +
        fmt(finiteOr(annotation.x, 0)) +
        ' ' +
        fmt(finiteOr(annotation.y, 0)) +
        ')';
    }
    const annotationText = textEl(
      annotationsLayer,
      finiteOr(annotation.x, 0),
      finiteOr(annotation.y, 0),
      String(annotation.text || ''),
      attrs
    );
    if (isSelectedId(annotation.id)) {
      annotationText.setAttribute('class', 'pid-doc-selected');
    }
  }

  // redlines
  const redlinesLayer = layerGroup(svg, 'redlines');
  hideLayerIfDisabled(redlinesLayer, 'redlines');
  for (const redline of pidAsArray(sheet.redlines)) {
    if (!pidIsPlainObject(redline)) continue;
    const points = redlinePoints(redline);
    if (points.length < 2) continue;
    const redlinePolyline = appendChild(
      redlinesLayer,
      createEl('polyline', {
        points: pointsString(points),
        stroke: '#DC2626',
        'stroke-width': '1.2',
        opacity: '0.9',
        fill: 'none',
        'stroke-linejoin': 'round'
      })
    );
    if (redline.id !== null && redline.id !== undefined && redline.id !== '') {
      redlinePolyline.setAttribute('data-item-id', String(redline.id));
    }
    if (isSelectedId(redline.id)) {
      redlinePolyline.setAttribute('class', 'pid-doc-selected');
    }
  }

  // pipe-mode green nozzle snap indicators (optional when opts.pipeMode / opts.showNozzles)
  if (opts.pipeMode === true || opts.showNozzles === true) {
    const model = resolveModel();
    if (model && typeof model.getSymbolNozzles === 'function') {
      const nozzleLayer = layerGroup(svg, 'nozzle-indicators');
      nozzleLayer.setAttribute('pointer-events', 'none');
      for (const collection of RENDER_ITEM_COLLECTIONS) {
        for (const item of pidAsArray(sheet[collection])) {
          if (!pidIsPlainObject(item)) continue;
          let nozzles;
          try {
            nozzles = model.getSymbolNozzles(item);
          } catch (_err) {
            continue;
          }
          for (const nozzle of pidAsArray(nozzles)) {
            if (!nozzle || !pidIsFiniteNumber(nozzle.x) || !pidIsFiniteNumber(nozzle.y)) continue;
            circleEl(nozzleLayer, nozzle.x, nozzle.y, 3.2, {
              stroke: NOZZLE_SNAP_GREEN,
              fill: 'rgba(22, 163, 74, 0.14)',
              'stroke-width': '0.75',
              'pointer-events': 'none',
              'data-item-id': item.id !== null && item.id !== undefined ? String(item.id) : '',
              'data-nozzle-id': nozzle.id !== null && nozzle.id !== undefined ? String(nozzle.id) : ''
            });
            circleEl(nozzleLayer, nozzle.x, nozzle.y, 1.0, {
              stroke: 'none',
              fill: NOZZLE_SNAP_GREEN,
              'pointer-events': 'none'
            });
          }
        }
      }
    }
  }

  // border (ISO 10628 double border in clean #1E293B)
  const borderLayer = layerGroup(svg, 'border');
  rectEl(borderLayer, 10, 10, widthMm - 20, heightMm - 20, {
    stroke: BORDER_INK,
    'stroke-width': '0.85',
    fill: 'none'
  });
  rectEl(borderLayer, 14, 14, widthMm - 28, heightMm - 28, {
    stroke: BORDER_INK,
    'stroke-width': '0.45',
    fill: 'none'
  });

  // zones (crisp alphanumeric A-H, 1-8 frame with ISO 10628 margin dividers)
  const zonesLayer = layerGroup(svg, 'zones');
  const innerW = widthMm - 28;
  const innerH = heightMm - 28;
  const zoneLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  for (let col = 1; col < 8; col += 1) {
    const tickX = 14 + (innerW * col) / 8;
    lineEl(zonesLayer, tickX, 10, tickX, 14, { stroke: BORDER_INK, 'stroke-width': '0.35' });
    lineEl(zonesLayer, tickX, heightMm - 14, tickX, heightMm - 10, { stroke: BORDER_INK, 'stroke-width': '0.35' });
  }
  for (let row = 1; row < 8; row += 1) {
    const tickY = 14 + (innerH * row) / 8;
    lineEl(zonesLayer, 10, tickY, 14, tickY, { stroke: BORDER_INK, 'stroke-width': '0.35' });
    lineEl(zonesLayer, widthMm - 14, tickY, widthMm - 10, tickY, { stroke: BORDER_INK, 'stroke-width': '0.35' });
  }
  for (let col = 0; col < 8; col += 1) {
    const x = 14 + (innerW * (col + 0.5)) / 8;
    const zoneTextAttrs = {
      fill: BORDER_INK,
      'font-size': '3.4',
      'font-weight': '600',
      'text-anchor': 'middle'
    };
    textEl(zonesLayer, x, 13.1, zoneLetters[col], zoneTextAttrs);
    textEl(zonesLayer, x, heightMm - 11.1, zoneLetters[col], zoneTextAttrs);
  }
  for (let row = 0; row < 8; row += 1) {
    const y = 14 + (innerH * (row + 0.5)) / 8 + 1.1;
    const zoneTextAttrs = {
      fill: BORDER_INK,
      'font-size': '3.4',
      'font-weight': '600',
      'text-anchor': 'middle'
    };
    textEl(zonesLayer, 12, y, String(row + 1), zoneTextAttrs);
    textEl(zonesLayer, widthMm - 12, y, String(row + 1), zoneTextAttrs);
  }

  // title-block
  const titleLayer = layerGroup(svg, 'title-block');
  hideLayerIfDisabled(titleLayer, 'tables', 'title-block');
  buildTitleBlock(titleLayer, doc, sheet, widthMm, heightMm);

  // selection overlay (appended last so it draws above every sheet layer;
  // omitted entirely when nothing is selected)
  if (selectedIdSet.size > 0) {
    const overlay = createEl('g', {
      class: 'pid-doc-selection-overlay',
      'pointer-events': 'none'
    });
    svg.appendChild(overlay);
    const resolvedPointsById = new Map();
    const resolvedSignalPointsById = new Map();
    for (const resolved of resolvedLines) {
      const resolvedId = resolved.line ? lineSelectionKey(resolved.line) : undefined;
      if (resolvedId !== null && resolvedId !== undefined) {
        resolvedPointsById.set(String(resolvedId), resolved.points);
      }
    }
    for (const resolved of resolvedSignalLines) {
      const resolvedId = resolved.signalLine ? resolved.signalLine.id : undefined;
      if (resolvedId !== null && resolvedId !== undefined) {
        resolvedSignalPointsById.set(String(resolvedId), resolved.points);
      }
    }
    const selectionCollections = [
      'equipment',
      'valves',
      'instruments',
      'offPageConnectors',
      'lines',
      'signalLines',
      'annotations',
      'areaBoxes',
      'redlines'
    ];
    const emitHandles = selectedIdSet.size === 1;
    for (const collection of selectionCollections) {
      if (!isCollectionVisible(collection)) continue;
      for (const item of pidAsArray(sheet[collection])) {
        if (!pidIsPlainObject(item)) continue;
        const itemKey = collection === 'lines' ? lineSelectionKey(item) : item.id;
        if (!isSelectedId(itemKey)) continue;
        const resolvedPoints =
          itemKey !== null && itemKey !== undefined && itemKey !== ''
            ? collection === 'signalLines'
              ? resolvedSignalPointsById.get(String(itemKey))
              : resolvedPointsById.get(String(itemKey))
            : undefined;
        const box = selectionBoxForItem(item, collection, resolvedPoints);
        if (!box) continue;
        rectEl(overlay, box.x, box.y, box.width, box.height, {
          fill: 'rgba(37,99,235,0.08)',
          stroke: '#2563eb',
          'stroke-width': '2.5',
          'stroke-dasharray': '7 4',
          'pointer-events': 'none'
        });
        if (!emitHandles || itemKey === null || itemKey === undefined || itemKey === '') continue;
        const itemIdStr = String(itemKey);
        if (
          collection === 'equipment' ||
          collection === 'valves' ||
          collection === 'instruments' ||
          collection === 'offPageConnectors' ||
          collection === 'annotations' ||
          collection === 'redlines'
        ) {
          const hs = 4.6 / renderZoom;
          const half = hs / 2;
          const corners = [
            { corner: 'nw', x: box.x, y: box.y, cursor: 'nwse-resize' },
            { corner: 'ne', x: box.x + box.width, y: box.y, cursor: 'nesw-resize' },
            { corner: 'sw', x: box.x, y: box.y + box.height, cursor: 'nesw-resize' },
            { corner: 'se', x: box.x + box.width, y: box.y + box.height, cursor: 'nwse-resize' }
          ];
          for (const c of corners) {
            rectEl(overlay, c.x - half, c.y - half, hs, hs, {
              fill: '#ffffff',
              stroke: '#2563eb',
              'stroke-width': '1.2',
              rx: '0.6',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-resize-handle',
              'data-handle-kind': collection === 'redlines' ? 'resize-redline' : 'resize-symbol',
              'data-handle-corner': c.corner,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:' + c.cursor
            });
          }
        } else if (collection === 'areaBoxes') {
          const ax = finiteOr(item.x, 0);
          const ay = finiteOr(item.y, 0);
          const aw = pidIsFiniteNumber(item.widthMm) ? item.widthMm : finiteOr(item.width, 0);
          const ah = pidIsFiniteNumber(item.heightMm) ? item.heightMm : finiteOr(item.height, 0);
          const hs = 4.6 / renderZoom;
          const half = hs / 2;
          const areaHandles = [
            { corner: 'nw', x: ax, y: ay, cursor: 'nwse-resize' },
            { corner: 'n', x: ax + aw / 2, y: ay, cursor: 'ns-resize' },
            { corner: 'ne', x: ax + aw, y: ay, cursor: 'nesw-resize' },
            { corner: 'e', x: ax + aw, y: ay + ah / 2, cursor: 'ew-resize' },
            { corner: 'se', x: ax + aw, y: ay + ah, cursor: 'nwse-resize' },
            { corner: 's', x: ax + aw / 2, y: ay + ah, cursor: 'ns-resize' },
            { corner: 'sw', x: ax, y: ay + ah, cursor: 'nesw-resize' },
            { corner: 'w', x: ax, y: ay + ah / 2, cursor: 'ew-resize' }
          ];
          for (const h of areaHandles) {
            rectEl(overlay, h.x - half, h.y - half, hs, hs, {
              fill: '#ffffff',
              stroke: '#2563eb',
              'stroke-width': '1.2',
              rx: '0.6',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-area-handle',
              'data-handle-kind': 'resize-area',
              'data-handle-corner': h.corner,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:' + h.cursor
            });
          }
        } else if (
          (collection === 'lines' || collection === 'signalLines') &&
          Array.isArray(resolvedPoints) &&
          resolvedPoints.length >= 2
        ) {
          const rawWaypoints = Array.isArray(item.waypoints) ? item.waypoints : [];
          const validWaypointIndices = [];
          for (let rawIdx = 0; rawIdx < rawWaypoints.length; rawIdx += 1) {
            const rawWaypoint = rawWaypoints[rawIdx];
            if (
              rawWaypoint &&
              typeof rawWaypoint.x === 'number' &&
              Number.isFinite(rawWaypoint.x) &&
              typeof rawWaypoint.y === 'number' &&
              Number.isFinite(rawWaypoint.y)
            ) {
              validWaypointIndices.push(rawIdx);
            }
          }
          // Segment midpoint handles (slide orthogonal segments to lengthen/shorten/reroute)
          const shortSegmentHandles = [];
          for (let segIdx = 0; segIdx + 1 < resolvedPoints.length; segIdx += 1) {
            const pA = resolvedPoints[segIdx];
            const pB = resolvedPoints[segIdx + 1];
            const segLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
            if (segLen <= 0.001) continue;
            if (segLen < 8) {
              shortSegmentHandles.push({ segIdx, pA, pB });
              continue;
            }
            const mx = (pA.x + pB.x) / 2;
            const my = (pA.y + pB.y) / 2;
            const isHoriz = Math.abs(pB.y - pA.y) < 0.01;
            const isVert = Math.abs(pB.x - pA.x) < 0.01;
            const sw = (isHoriz ? 7 : 3.6) / renderZoom;
            const sh = (isVert ? 7 : 3.6) / renderZoom;
            const cursor = isHoriz ? 'ns-resize' : isVert ? 'ew-resize' : 'move';
            rectEl(overlay, mx - sw / 2, my - sh / 2, sw, sh, {
              fill: '#dbeafe',
              stroke: '#2563eb',
              'stroke-width': '1',
              rx: '1',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-segment-handle',
              'data-handle-kind': 'line-segment',
              'data-seg-index': String(segIdx),
              'data-line-id': itemIdStr,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:' + cursor
            });
          }
          // Waypoint handles (interior bends)
          for (let wpIdx = 1; wpIdx < resolvedPoints.length - 1; wpIdx += 1) {
            const wp = resolvedPoints[wpIdx];
            const rawWaypointIndex = validWaypointIndices[wpIdx - 1];
            if (rawWaypointIndex === undefined) continue;
            circleEl(overlay, wp.x, wp.y, 2.8 / renderZoom, {
              fill: '#ffffff',
              stroke: '#2563eb',
              'stroke-width': '1.2',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-waypoint-handle',
              'data-handle-kind': 'line-waypoint',
              'data-waypoint-index': String(rawWaypointIndex),
              'data-line-id': itemIdStr,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:move'
            });
          }
          // Endpoint handles (from / to) — green stroke when snapped to nozzle, amber when free
          const fromAttached = endpointHasAttachedNozzle(item.from, doc, sheet);
          const toAttached = endpointHasAttachedNozzle(item.to, doc, sheet);
          const endpoints = [
            { role: 'from', pt: resolvedPoints[0], attached: fromAttached },
            { role: 'to', pt: resolvedPoints[resolvedPoints.length - 1], attached: toAttached }
          ];
          for (const ep of endpoints) {
            circleEl(overlay, ep.pt.x, ep.pt.y, 3.6 / renderZoom, {
              fill: ep.attached ? '#dcfce7' : '#fef3c7',
              stroke: ep.attached ? '#16a34a' : '#d97706',
              'stroke-width': '1.4',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-endpoint-handle',
              'data-handle-kind': 'line-endpoint',
              'data-endpoint': ep.role,
              'data-line-id': itemIdStr,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:grab'
            });
          }
          // Short segments get a smaller handle after the endpoints so their
          // midpoint remains reachable instead of disappearing below 8 mm.
          for (const short of shortSegmentHandles) {
            const pA = short.pA;
            const pB = short.pB;
            const mx = (pA.x + pB.x) / 2;
            const my = (pA.y + pB.y) / 2;
            const isHoriz = Math.abs(pB.y - pA.y) < 0.01;
            const isVert = Math.abs(pB.x - pA.x) < 0.01;
            const sw = (isHoriz ? 5 : 2.8) / renderZoom;
            const sh = (isVert ? 5 : 2.8) / renderZoom;
            const cursor = isHoriz ? 'ns-resize' : isVert ? 'ew-resize' : 'move';
            rectEl(overlay, mx - sw / 2, my - sh / 2, sw, sh, {
              fill: '#dbeafe',
              stroke: '#2563eb',
              'stroke-width': '1',
              rx: '1',
              'pointer-events': 'all',
              class: 'pid-doc-handle pid-doc-segment-handle pid-doc-segment-handle-short',
              'data-handle-kind': 'line-segment',
              'data-seg-index': String(short.segIdx),
              'data-line-id': itemIdStr,
              'data-handle-item-id': itemIdStr,
              'data-collection': collection,
              style: 'cursor:' + cursor
            });
          }
        }
      }
    }
  }

  return svg;
}

const PIDWhiteSheetRenderer = Object.freeze({
  renderSheet: renderSheet,
  renderSymbol: renderSymbol,
  selectionFootprintSize: selectionFootprintSize,
  selectionRotatedSize: selectionRotatedSize,
  selectionBoxForItem: selectionBoxForItem,
  selectionOverlayPadMm: SELECTION_OVERLAY_PAD_MM,
  SUPPORTED_EQUIPMENT_TYPES: SUPPORTED_EQUIPMENT_TYPES,
  SUPPORTED_VALVE_TYPES: SUPPORTED_VALVE_TYPES
});

if (typeof window !== 'undefined') {
  window.PIDWhiteSheetRenderer = PIDWhiteSheetRenderer;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PIDWhiteSheetRenderer;
}
