/**
 * Experimental P&ID document model for the OmniEng studio.
 *
 * Plain-data factories, lookup helpers, and structural document checks for
 * documents with schema version "omnieng.pid.v2". Coordinates are millimetres
 * in sheet space (x to the right, y downward). There is no DOM access and no
 * dependency on other modules; a renderer or studio UI consumes the objects
 * created here as plain data.
 *
 * Equipment type keys reuse the EQUIP_TYPES values from
 * src/core/plant/pid_engine.js (plain snake_case keys). Generic symbol names
 * map onto those keys as follows: vessel-vertical -> vertical_separator,
 * vessel-horizontal -> horizontal_vessel, tank -> storage_tank,
 * column-tray -> stabilizer_column, column-packed -> absorption_column,
 * pump-centrifugal -> pump, compressor -> compressor,
 * heat-exchanger -> heat_exchanger, finfan -> air_cooler. There is no reactor
 * key in pid_engine.js; SYMBOL_NOZZLES still carries a reactor entry (same
 * offsets as vessel-vertical) for renderer compatibility.
 *
 * Experimental: these are structural checks on plain data only. Passing them
 * says nothing about drawing correctness or engineering outcomes.
 */

'use strict';

const SCHEMA_VERSION = 'omnieng.pid.v2';

const SHEET_FORMATS = Object.freeze({
  A0: Object.freeze({ widthMm: 1189, heightMm: 841, label: 'ISO A0' }),
  A1: Object.freeze({ widthMm: 841, heightMm: 594, label: 'ISO A1' }),
  A2: Object.freeze({ widthMm: 594, heightMm: 420, label: 'ISO A2' }),
  A3: Object.freeze({ widthMm: 420, heightMm: 297, label: 'ISO A3' }),
  ANSI_D: Object.freeze({ widthMm: 864, heightMm: 559, label: 'ANSI D' })
});

// Values from EQUIP_TYPES in src/core/plant/pid_engine.js, in the same order.
const EQUIPMENT_TYPES = Object.freeze([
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
  'loading_arm',
  'sphere',
  'fired-heater',
  'reciprocating-pump',
  'reciprocating-compressor'
]);

const VALVE_TYPES = Object.freeze([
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

const INSTRUMENT_LOCATIONS = Object.freeze(['field', 'dcs', 'plc', 'panel', 'sis']);

const SIGNAL_STYLES = Object.freeze(['impulse', 'electrical', 'pneumatic', 'dcs', 'hydraulic']);

// Nozzle offsets are millimetres from the item centre on a nominal ~40 mm
// symbol, before flip/rotation transforms (see getSymbolNozzles).
function frozenNozzles(entries) {
  return Object.freeze(entries.map((entry) => Object.freeze({ id: entry.id, dx: entry.dx, dy: entry.dy })));
}

const NOZZLES_INLINE_X = frozenNozzles([
  { id: 'N1', dx: -20, dy: 0 },
  { id: 'N2', dx: 20, dy: 0 }
]);
const NOZZLES_VALVE_BOWTIE = frozenNozzles([
  { id: 'N1', dx: -10, dy: 0 },
  { id: 'N2', dx: 10, dy: 0 }
]);
const NOZZLES_CHECK_VALVE = frozenNozzles([
  { id: 'N1', dx: -10, dy: 0 },
  { id: 'N2', dx: 8, dy: 0 }
]);
const NOZZLES_NEEDLE_VALVE = frozenNozzles([
  { id: 'N1', dx: -8, dy: 0 },
  { id: 'N2', dx: 8, dy: 0 }
]);
const NOZZLES_SPECTACLE_BLIND = frozenNozzles([
  { id: 'N1', dx: -13, dy: 0 },
  { id: 'N2', dx: 13, dy: 0 }
]);
const NOZZLES_REDUCER = frozenNozzles([
  { id: 'N1', dx: -12, dy: 0 },
  { id: 'N2', dx: 12, dy: 0 }
]);
const NOZZLES_FLANGE = frozenNozzles([
  { id: 'N1', dx: -9, dy: 0 },
  { id: 'N2', dx: 9, dy: 0 }
]);
const NOZZLES_BATTERY_LIMIT = frozenNozzles([
  { id: 'N1', dx: -26, dy: 0 },
  { id: 'N2', dx: 26, dy: 0 }
]);
const NOZZLES_TURBINE = frozenNozzles([
  { id: 'N1', dx: -24, dy: 0 },
  { id: 'N2', dx: 24, dy: 0 }
]);
const NOZZLES_OFF_PAGE_CONNECTOR = frozenNozzles([
  { id: 'N1', dx: -17, dy: 0 },
  { id: 'N2', dx: 17, dy: 0 }
]);
const NOZZLES_PSV = frozenNozzles([
  { id: 'N1', dx: 0, dy: 15 },
  { id: 'N2', dx: 10, dy: 0 }
]);
const NOZZLES_PUMP_CENTRIFUGAL = frozenNozzles([
  { id: 'N1', dx: -20, dy: 0 },
  { id: 'N2', dx: -8, dy: -12 }
]);
const NOZZLES_VESSEL_VERTICAL = frozenNozzles([
  { id: 'N1', dx: 0, dy: -28 },
  { id: 'N2', dx: 0, dy: 28 },
  { id: 'N3', dx: -18, dy: 0 },
  { id: 'N4', dx: 18, dy: 0 }
]);
const NOZZLES_VESSEL_HORIZONTAL = frozenNozzles([
  { id: 'N1', dx: -32, dy: 0 },
  { id: 'N2', dx: 32, dy: 0 },
  { id: 'N3', dx: 0, dy: -14 },
  { id: 'N4', dx: 0, dy: 14 }
]);
const NOZZLES_TANK = frozenNozzles([
  { id: 'N1', dx: 0, dy: -25 },
  { id: 'N2', dx: 0, dy: 22 },
  { id: 'N3', dx: -26, dy: 4 }
]);
const NOZZLES_COLUMN = frozenNozzles([
  { id: 'N1', dx: 0, dy: -55 },
  { id: 'N2', dx: 0, dy: 55 },
  { id: 'N3', dx: -16, dy: -15 },
  { id: 'N4', dx: 16, dy: 15 }
]);
const NOZZLES_HEAT_EXCHANGER = frozenNozzles([
  { id: 'N1', dx: -24, dy: -14 },
  { id: 'N2', dx: 24, dy: -14 },
  { id: 'N3', dx: -24, dy: 14 },
  { id: 'N4', dx: 24, dy: 14 }
]);
const NOZZLES_FINFAN = frozenNozzles([
  { id: 'N1', dx: 0, dy: -12 },
  { id: 'N2', dx: 0, dy: 14 }
]);
const NOZZLES_COMPRESSOR = frozenNozzles([
  { id: 'N1', dx: -20, dy: 0 },
  { id: 'N2', dx: 20, dy: 0 }
]);
const NOZZLES_SPHERE = frozenNozzles([
  { id: 'N1', dx: -24, dy: 0 },
  { id: 'N2', dx: 24, dy: 0 },
  { id: 'N3', dx: 0, dy: 24 }
]);
const NOZZLES_FIRED_HEATER = frozenNozzles([
  { id: 'N1', dx: -22, dy: 0 },
  { id: 'N2', dx: 22, dy: 0 },
  { id: 'N3', dx: 0, dy: 16 }
]);
const NOZZLES_RECIPROCATING_PUMP = frozenNozzles([
  { id: 'N1', dx: -18, dy: 0 },
  { id: 'N2', dx: -8, dy: -10 }
]);
const NOZZLES_INSTRUMENT = frozenNozzles([{ id: 'N1', dx: 0, dy: 10 }]);
const NOZZLES_INSTRUMENT_PANEL = frozenNozzles([{ id: 'N1', dx: 0, dy: 7 }]);

const SYMBOL_NOZZLES = Object.freeze({
  // Generic symbol names.
  'vessel-vertical': NOZZLES_VESSEL_VERTICAL,
  'vessel-horizontal': NOZZLES_VESSEL_HORIZONTAL,
  tank: NOZZLES_TANK,
  'column-tray': NOZZLES_COLUMN,
  'column-packed': NOZZLES_COLUMN,
  'pump-centrifugal': NOZZLES_PUMP_CENTRIFUGAL,
  compressor: NOZZLES_COMPRESSOR,
  'heat-exchanger': NOZZLES_HEAT_EXCHANGER,
  finfan: NOZZLES_FINFAN,
  reactor: NOZZLES_VESSEL_VERTICAL,
  instrument: NOZZLES_INSTRUMENT,
  'off-page-connector': NOZZLES_OFF_PAGE_CONNECTOR,
  // pid_engine EQUIP_TYPES keys (see EQUIPMENT_TYPES), by geometric analogy.
  wellhead: NOZZLES_VESSEL_VERTICAL,
  manifold: NOZZLES_VESSEL_HORIZONTAL,
  slug_catcher: NOZZLES_VESSEL_VERTICAL,
  horizontal_vessel: NOZZLES_VESSEL_HORIZONTAL,
  vertical_separator: NOZZLES_VESSEL_VERTICAL,
  heater_treater: NOZZLES_VESSEL_VERTICAL,
  absorption_column: NOZZLES_COLUMN,
  scrubber: NOZZLES_COLUMN,
  filter_separator: NOZZLES_VESSEL_VERTICAL,
  pump: NOZZLES_PUMP_CENTRIFUGAL,
  heat_exchanger: NOZZLES_HEAT_EXCHANGER,
  air_cooler: NOZZLES_FINFAN,
  storage_tank: NOZZLES_TANK,
  produced_water_tank: NOZZLES_TANK,
  flare: NOZZLES_VESSEL_VERTICAL,
  pig_launcher: NOZZLES_VESSEL_HORIZONTAL,
  pig_receiver: NOZZLES_VESSEL_HORIZONTAL,
  meter_skid: NOZZLES_HEAT_EXCHANGER,
  knockout_drum: NOZZLES_VESSEL_VERTICAL,
  stabilizer_column: NOZZLES_COLUMN,
  battery_limit: NOZZLES_BATTERY_LIMIT,
  claus_furnace: NOZZLES_VESSEL_HORIZONTAL,
  heat_recovery: NOZZLES_HEAT_EXCHANGER,
  whb: NOZZLES_HEAT_EXCHANGER,
  incinerator: NOZZLES_VESSEL_VERTICAL,
  sulfur_pit: NOZZLES_TANK,
  pig_trap: NOZZLES_VESSEL_HORIZONTAL,
  cold_box: NOZZLES_VESSEL_VERTICAL,
  mche: NOZZLES_HEAT_EXCHANGER,
  blower: NOZZLES_COMPRESSOR,
  gtg: NOZZLES_TURBINE,
  stg: NOZZLES_TURBINE,
  boiler: NOZZLES_VESSEL_VERTICAL,
  hrsg: NOZZLES_HEAT_EXCHANGER,
  cooling_tower: NOZZLES_VESSEL_VERTICAL,
  flare_stack: NOZZLES_VESSEL_VERTICAL,
  loading_arm: NOZZLES_TURBINE,
  sphere: NOZZLES_SPHERE,
  'fired-heater': NOZZLES_FIRED_HEATER,
  'reciprocating-pump': NOZZLES_RECIPROCATING_PUMP,
  'reciprocating-compressor': NOZZLES_COMPRESSOR,
  // Valve types: inline along local X, except psv (inlet below, outlet to side).
  'gate-valve': NOZZLES_VALVE_BOWTIE,
  'globe-valve': NOZZLES_VALVE_BOWTIE,
  'check-valve': NOZZLES_CHECK_VALVE,
  'ball-valve': NOZZLES_VALVE_BOWTIE,
  'butterfly-valve': NOZZLES_VALVE_BOWTIE,
  'control-valve': NOZZLES_VALVE_BOWTIE,
  psv: NOZZLES_PSV,
  strainer: NOZZLES_VALVE_BOWTIE,
  'spectacle-blind': NOZZLES_SPECTACLE_BLIND,
  reducer: NOZZLES_REDUCER,
  flange: NOZZLES_FLANGE,
  'needle-valve': NOZZLES_NEEDLE_VALVE,
  'plug-valve': NOZZLES_VALVE_BOWTIE,
  'diaphragm-valve': NOZZLES_VALVE_BOWTIE
});

// Deterministic id counters (no randomness). Each family starts at 1.
let sheetCounter = 0;
let itemCounter = 0;
let lineCounter = 0;
let signalLineCounter = 0;
let controlLoopCounter = 0;
let annotationCounter = 0;
let areaBoxCounter = 0;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function assertFiniteNumber(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(name + ' must be a finite number.');
  }
}

function assertRotation(value, name) {
  assertFiniteNumber(value, name);
  if (value % 90 !== 0) {
    throw new RangeError(name + ' must be a multiple of 90 degrees.');
  }
}

function round3(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function assertKnownType(type, knownTypes, label) {
  if (!knownTypes.includes(type)) {
    throw new TypeError('Unknown ' + label + ' type "' + String(type) + '". Valid types: ' + knownTypes.join(', '));
  }
}

function deriveFunctionLetters(tag) {
  if (typeof tag !== 'string') return '';
  const match = tag.match(/^[A-Za-z]+/);
  return match ? match[0].toUpperCase() : '';
}

function createBlankSheet({ format = 'A1', sheetNumber = 1, tabLabel, sheetTitle, gridStepMm = 5 } = {}) {
  const formatDef = SHEET_FORMATS[format];
  if (!formatDef) {
    throw new TypeError(
      'Unknown sheet format "' + String(format) + '". Valid formats: ' + Object.keys(SHEET_FORMATS).join(', ')
    );
  }
  assertFiniteNumber(sheetNumber, 'sheetNumber');
  assertFiniteNumber(gridStepMm, 'gridStepMm');
  sheetCounter += 1;
  return {
    id: 'sheet-' + sheetCounter,
    sheetNumber: sheetNumber,
    tabLabel: tabLabel ?? 'Sheet ' + sheetNumber,
    sheetTitle: sheetTitle ?? 'New P&ID',
    format: format,
    widthMm: formatDef.widthMm,
    heightMm: formatDef.heightMm,
    scaleDenominator: 50,
    gridStepMm: gridStepMm,
    snapEnabled: true,
    titleBlock: {
      project: '',
      drawingNo: '',
      title: '',
      revision: 'A',
      scale: '',
      date: '',
      drawnBy: '',
      checkedBy: ''
    },
    equipment: [],
    valves: [],
    instruments: [],
    lines: [],
    signalLines: [],
    controlLoops: [],
    annotations: [],
    areaBoxes: [],
    offPageConnectors: [],
    redlines: []
  };
}

function createBlankProject({ projectName = '', format = 'A1', gridStepMm = 5 } = {}) {
  const sheet = createBlankSheet({ format: format, gridStepMm: gridStepMm });
  return {
    schemaVersion: SCHEMA_VERSION,
    project: {
      name: projectName,
      number: '',
      client: '',
      unit: '',
      revision: 'A',
      drawnBy: '',
      checkedBy: '',
      date: ''
    },
    sheets: [sheet],
    activeSheetId: sheet.id
  };
}

function normalizeOptionalScale(scale) {
  if (scale === undefined || scale === null) return null;
  assertFiniteNumber(scale, 'scale');
  if (scale <= 0) {
    throw new RangeError('scale must be a positive finite number.');
  }
  // Preserve very small positive values instead of rounding them to zero.
  if (scale < 0.0005) return scale;
  // round3 multiplies by 1000; reject values whose rounded form would overflow.
  if (scale > Number.MAX_VALUE / 1000) {
    throw new RangeError('scale is too large to normalize safely.');
  }
  const rounded = round3(scale);
  if (!isFiniteNumber(rounded) || rounded <= 0) {
    throw new RangeError('scale must remain positive and finite after normalization.');
  }
  return rounded;
}

function createEquipmentItem(type, { tag = '', x, y, rotation = 0, flipX = false, flipY = false, scale = null } = {}) {
  assertKnownType(type, EQUIPMENT_TYPES, 'equipment');
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertRotation(rotation, 'rotation');
  const normScale = normalizeOptionalScale(scale);
  itemCounter += 1;
  const item = {
    id: 'item-' + itemCounter,
    type: type,
    tag: tag,
    x: x,
    y: y,
    rotation: rotation,
    flipX: Boolean(flipX),
    flipY: Boolean(flipY)
  };
  if (normScale !== null && normScale !== 1) item.scale = normScale;
  return item;
}

function createValveItem(type, { tag = '', x, y, rotation = 0, flipX = false, flipY = false, sizeIn = null, scale = null } = {}) {
  assertKnownType(type, VALVE_TYPES, 'valve');
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertRotation(rotation, 'rotation');
  if (sizeIn !== null) assertFiniteNumber(sizeIn, 'sizeIn');
  const normScale = normalizeOptionalScale(scale);
  itemCounter += 1;
  const item = {
    id: 'item-' + itemCounter,
    type: type,
    tag: tag,
    x: x,
    y: y,
    rotation: rotation,
    flipX: Boolean(flipX),
    flipY: Boolean(flipY),
    sizeIn: sizeIn
  };
  if (normScale !== null && normScale !== 1) item.scale = normScale;
  return item;
}

function createInstrument({
  location = 'field',
  functionLetters,
  tag = '',
  x,
  y,
  rotation = 0,
  flipX = false,
  flipY = false,
  scale = null
} = {}) {
  assertKnownType(location, INSTRUMENT_LOCATIONS, 'instrument location');
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertRotation(rotation, 'rotation');
  const normScale = normalizeOptionalScale(scale);
  itemCounter += 1;
  const item = {
    id: 'item-' + itemCounter,
    type: 'instrument',
    location: location,
    functionLetters: functionLetters ?? deriveFunctionLetters(tag),
    tag: tag,
    x: x,
    y: y,
    rotation: rotation,
    flipX: Boolean(flipX),
    flipY: Boolean(flipY)
  };
  if (normScale !== null && normScale !== 1) item.scale = normScale;
  return item;
}

function createLine({ lineNumber, from, to, waypoints = [], sizeIn = null, spec, direction = 'forward', color = null } = {}) {
  if (sizeIn !== null) assertFiniteNumber(sizeIn, 'sizeIn');
  lineCounter += 1;
  const safeDirection = direction === 'forward' || direction === 'reverse' || direction === 'both' ? direction : 'forward';
  const safeColor = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
  const line = {
    id: 'line-' + lineCounter,
    lineNumber: lineNumber ?? '',
    from: from,
    to: to,
    waypoints: Array.isArray(waypoints) ? waypoints.slice() : waypoints,
    sizeIn: sizeIn,
    direction: safeDirection,
    spec: {
      material: '',
      class: '',
      fluid: '',
      insulation: '',
      ...(isPlainObject(spec) ? spec : {})
    },
    teePoints: []
  };
  if (safeColor !== null) line.color = safeColor;
  return line;
}

function createSignalLine({ style = 'impulse', from, to, waypoints = [] } = {}) {
  assertKnownType(style, SIGNAL_STYLES, 'signal style');
  signalLineCounter += 1;
  return {
    id: 'signal-' + signalLineCounter,
    style: style,
    from: from,
    to: to,
    waypoints: Array.isArray(waypoints) ? waypoints.slice() : waypoints
  };
}

function createControlLoop({
  tag = '',
  sensorId = null,
  controllerId = null,
  finalElementId = null,
  signalStyle = 'electrical'
} = {}) {
  assertKnownType(signalStyle, SIGNAL_STYLES, 'signal style');
  controlLoopCounter += 1;
  return {
    id: 'loop-' + controlLoopCounter,
    tag: tag,
    sensorId: sensorId,
    controllerId: controllerId,
    finalElementId: finalElementId,
    signalStyle: signalStyle
  };
}

function createAnnotation({ text = '', x, y, rotation = 0, scale = null } = {}) {
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertFiniteNumber(rotation, 'rotation');
  const normScale = normalizeOptionalScale(scale);
  annotationCounter += 1;
  const item = {
    id: 'annotation-' + annotationCounter,
    text: text,
    x: x,
    y: y,
    rotation: rotation
  };
  if (normScale !== null && normScale !== 1) item.scale = normScale;
  return item;
}

function createAreaBox({ label = '', x, y, widthMm, heightMm } = {}) {
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertFiniteNumber(widthMm, 'widthMm');
  assertFiniteNumber(heightMm, 'heightMm');
  areaBoxCounter += 1;
  return {
    id: 'area-' + areaBoxCounter,
    label: label,
    x: x,
    y: y,
    widthMm: widthMm,
    heightMm: heightMm
  };
}

function createOffPageConnector({ tag = '', targetSheetId = null, targetConnectorId = null, x, y, rotation = 0, scale = null } = {}) {
  assertFiniteNumber(x, 'x');
  assertFiniteNumber(y, 'y');
  assertRotation(rotation, 'rotation');
  const normScale = normalizeOptionalScale(scale);
  itemCounter += 1;
  const item = {
    id: 'item-' + itemCounter,
    type: 'off-page-connector',
    tag: tag,
    targetSheetId: targetSheetId,
    targetConnectorId: targetConnectorId,
    x: x,
    y: y,
    rotation: rotation
  };
  if (normScale !== null && normScale !== 1) item.scale = normScale;
  return item;
}

// Rotation convention: degrees clockwise in screen coordinates (x right,
// y down). Scale is applied first, then flips (flipX negates dx, flipY negates dy),
// then the rotation maps (dx, dy) as: 0 -> (dx, dy), 90 -> (-dy, dx),
// 180 -> (-dx, -dy), 270 -> (dy, -dx). The item centre is then added.
function getSymbolNozzles(item) {
  if (!item || typeof item !== 'object') {
    throw new TypeError('getSymbolNozzles requires an item object.');
  }
  let nozzles = SYMBOL_NOZZLES[item.type];
  if (!nozzles) {
    throw new TypeError('Unknown symbol type "' + String(item.type) + '".');
  }
  if (item.type === 'instrument') {
    const location = typeof item.location === 'string' ? item.location.toLowerCase() : '';
    nozzles = location === 'panel' ? NOZZLES_INSTRUMENT_PANEL : NOZZLES_INSTRUMENT;
  }
  assertFiniteNumber(item.x, 'item.x');
  assertFiniteNumber(item.y, 'item.y');
  const rotation = item.rotation ?? 0;
  assertRotation(rotation, 'rotation');
  const scale = item.scale === undefined || item.scale === null ? 1 : item.scale;
  assertFiniteNumber(scale, 'item.scale');
  if (scale <= 0) {
    throw new RangeError('item.scale must be a positive finite number.');
  }
  const normalized = ((rotation % 360) + 360) % 360;
  return nozzles.map((nozzle) => {
    let dx = nozzle.dx * scale;
    let dy = nozzle.dy * scale;
    if (item.flipX) dx = -dx;
    if (item.flipY) dy = -dy;
    let rotatedX;
    let rotatedY;
    if (normalized === 90) {
      rotatedX = -dy;
      rotatedY = dx;
    } else if (normalized === 180) {
      rotatedX = -dx;
      rotatedY = -dy;
    } else if (normalized === 270) {
      rotatedX = dy;
      rotatedY = -dx;
    } else {
      rotatedX = dx;
      rotatedY = dy;
    }
    return { id: nozzle.id, x: round3(item.x + rotatedX), y: round3(item.y + rotatedY) };
  });
}

const ITEM_COLLECTIONS = ['equipment', 'valves', 'instruments', 'offPageConnectors'];
const ALL_SHEET_COLLECTIONS = [
  'equipment',
  'valves',
  'instruments',
  'lines',
  'signalLines',
  'controlLoops',
  'annotations',
  'areaBoxes',
  'offPageConnectors',
  'redlines'
];

function findItemInSheet(sheet, itemId) {
  if (!isPlainObject(sheet) || itemId === null || itemId === undefined) return null;
  for (const collection of ITEM_COLLECTIONS) {
    for (const item of asArray(sheet[collection])) {
      if (item && typeof item === 'object' && item.id === itemId) {
        return { sheet: sheet, collection: collection, item: item };
      }
    }
  }
  return null;
}

function findItem(doc, itemId) {
  if (!isPlainObject(doc) || itemId === null || itemId === undefined) return null;
  for (const sheet of asArray(doc.sheets)) {
    const found = findItemInSheet(sheet, itemId);
    if (found) return found;
  }
  return null;
}

function validateDocument(doc) {
  const errors = [];
  const warnings = [];

  function addError(code, message, sheetId, itemId) {
    const entry = { code: code, message: message };
    if (sheetId !== undefined) entry.sheetId = sheetId;
    if (itemId !== undefined) entry.itemId = itemId;
    errors.push(entry);
  }

  function addWarning(code, message, sheetId, itemId) {
    const entry = { code: code, message: message };
    if (sheetId !== undefined) entry.sheetId = sheetId;
    if (itemId !== undefined) entry.itemId = itemId;
    warnings.push(entry);
  }

  if (!isPlainObject(doc)) {
    addError('INVALID_DOCUMENT', 'Document must be an object.');
    return { valid: false, errors: errors, warnings: warnings };
  }

  if (doc.schemaVersion !== SCHEMA_VERSION) {
    addError(
      'UNSUPPORTED_SCHEMA',
      'Unsupported schema version "' + String(doc.schemaVersion) + '"; expected "' + SCHEMA_VERSION + '".'
    );
  }

  if (!Array.isArray(doc.sheets) || doc.sheets.length === 0) {
    addError('INVALID_SHEETS', 'Document sheets must be a non-empty array.');
    return { valid: false, errors: errors, warnings: warnings };
  }

  const sheetIds = new Set();
  for (const sheet of doc.sheets) {
    if (isPlainObject(sheet) && sheet.id !== null && sheet.id !== undefined) sheetIds.add(sheet.id);
  }

  for (const sheet of doc.sheets) {
    if (!isPlainObject(sheet)) {
      addError('INVALID_SHEET', 'Sheet must be an object.');
      continue;
    }
    const sheetId = sheet.id;

    const formatDef = SHEET_FORMATS[sheet.format];
    if (!formatDef) {
      addError(
        'UNKNOWN_SHEET_FORMAT',
        'Unknown sheet format "' +
          String(sheet.format) +
          '". Valid formats: ' +
          Object.keys(SHEET_FORMATS).join(', ') +
          '.',
        sheetId
      );
    } else if (sheet.widthMm !== formatDef.widthMm || sheet.heightMm !== formatDef.heightMm) {
      addError(
        'SHEET_DIMENSION_MISMATCH',
        'Sheet dimensions ' +
          String(sheet.widthMm) +
          'x' +
          String(sheet.heightMm) +
          ' mm do not match format ' +
          sheet.format +
          ' (' +
          formatDef.widthMm +
          'x' +
          formatDef.heightMm +
          ' mm).',
        sheetId
      );
    }

    const seenIds = new Map();
    for (const collection of ALL_SHEET_COLLECTIONS) {
      for (const item of asArray(sheet[collection])) {
        if (!item || typeof item !== 'object') continue;
        if (item.id === null || item.id === undefined || item.id === '') continue;
        if (seenIds.has(item.id)) {
          addError(
            'DUPLICATE_ID',
            'Duplicate id "' + String(item.id) + '" on sheet "' + String(sheetId) + '".',
            sheetId,
            item.id
          );
        } else {
          seenIds.set(item.id, collection);
        }
      }
    }

    const seenTags = new Map();
    for (const collection of ['equipment', 'valves', 'instruments']) {
      for (const item of asArray(sheet[collection])) {
        if (!item || typeof item !== 'object') continue;
        if (item.tag === null || item.tag === undefined || item.tag === '') continue;
        const tagKey = String(item.tag);
        if (seenTags.has(tagKey)) {
          addError(
            'DUPLICATE_TAG',
            'Duplicate tag "' + tagKey + '" on sheet "' + String(sheetId) + '".',
            sheetId,
            item.id
          );
        } else {
          seenTags.set(tagKey, item.id);
        }
      }
    }

    for (const collection of ['equipment', 'valves', 'instruments', 'offPageConnectors', 'annotations', 'areaBoxes']) {
      for (const item of asArray(sheet[collection])) {
        if (!item || typeof item !== 'object') continue;
        if (!isFiniteNumber(item.x) || !isFiniteNumber(item.y)) {
          addError(
            'INVALID_COORDINATE',
            'Item "' + String(item.id) + '" in ' + collection + ' must have finite x and y coordinates.',
            sheetId,
            item.id
          );
        }
        if (ITEM_COLLECTIONS.includes(collection)) {
          const rotation = item.rotation ?? 0;
          if (!isFiniteNumber(rotation) || rotation % 90 !== 0) {
            addError(
              'INVALID_ROTATION',
              'Item "' +
                String(item.id) +
                '" in ' +
                collection +
                ' must have a rotation that is a multiple of 90 degrees.',
              sheetId,
              item.id
            );
          }
        }
        if (
          (ITEM_COLLECTIONS.includes(collection) || collection === 'annotations') &&
          item.scale !== undefined &&
          item.scale !== null &&
          (!isFiniteNumber(item.scale) || item.scale <= 0)
        ) {
          addError(
            'INVALID_SCALE',
            'Item "' +
              String(item.id) +
              '" in ' +
              collection +
              ' must have a positive finite scale.',
            sheetId,
            item.id
          );
        }
      }
    }

    function checkEndpoint(endpoint, owner, ownerLabel, orphanCode) {
      if (!endpoint || typeof endpoint !== 'object' || Array.isArray(endpoint)) {
        addError(
          orphanCode,
          ownerLabel + ' endpoint must be an {x, y} point or an {itemId} reference.',
          sheetId,
          owner.id
        );
        return;
      }
      if (endpoint.itemId !== null && endpoint.itemId !== undefined) {
        const found = findItemInSheet(sheet, endpoint.itemId);
        if (!found) {
          addError(
            orphanCode,
            ownerLabel + ' endpoint references unknown item "' + String(endpoint.itemId) + '" on the same sheet.',
            sheetId,
            owner.id
          );
          return;
        }
        if (endpoint.nozzleId !== null && endpoint.nozzleId !== undefined) {
          let nozzleIds;
          try {
            nozzleIds = getSymbolNozzles(found.item).map((nozzle) => nozzle.id);
          } catch (err) {
            addError(
              'UNKNOWN_NOZZLE',
              ownerLabel +
                ' endpoint nozzle "' +
                String(endpoint.nozzleId) +
                '" cannot be matched for item "' +
                String(endpoint.itemId) +
                '".',
              sheetId,
              owner.id
            );
            return;
          }
          if (!nozzleIds.includes(endpoint.nozzleId)) {
            addError(
              'UNKNOWN_NOZZLE',
              ownerLabel +
                ' endpoint nozzle "' +
                String(endpoint.nozzleId) +
                '" is not defined for item "' +
                String(endpoint.itemId) +
                '" (type "' +
                String(found.item.type) +
                '").',
              sheetId,
              owner.id
            );
          }
        }
        return;
      }
      if (!isFiniteNumber(endpoint.x) || !isFiniteNumber(endpoint.y)) {
        addError(
          orphanCode,
          ownerLabel + ' endpoint must have finite x and y coordinates or an itemId.',
          sheetId,
          owner.id
        );
      }
    }

    function checkWaypoints(owner, ownerLabel) {
      if (owner.waypoints === undefined) return;
      if (!Array.isArray(owner.waypoints)) {
        addError('INVALID_WAYPOINT', ownerLabel + ' waypoints must be an array of {x, y} points.', sheetId, owner.id);
        return;
      }
      owner.waypoints.forEach((waypoint, index) => {
        if (!waypoint || typeof waypoint !== 'object' || !isFiniteNumber(waypoint.x) || !isFiniteNumber(waypoint.y)) {
          addError(
            'INVALID_WAYPOINT',
            ownerLabel + ' waypoint ' + index + ' must have finite x and y coordinates.',
            sheetId,
            owner.id
          );
        }
      });
    }

    for (const line of asArray(sheet.lines)) {
      if (!line || typeof line !== 'object') continue;
      checkEndpoint(line.from, line, 'Line', 'ORPHAN_LINE_ENDPOINT');
      checkEndpoint(line.to, line, 'Line', 'ORPHAN_LINE_ENDPOINT');
      checkWaypoints(line, 'Line');
    }

    for (const signalLine of asArray(sheet.signalLines)) {
      if (!signalLine || typeof signalLine !== 'object') continue;
      checkEndpoint(signalLine.from, signalLine, 'Signal line', 'ORPHAN_SIGNAL');
      checkEndpoint(signalLine.to, signalLine, 'Signal line', 'ORPHAN_SIGNAL');
      checkWaypoints(signalLine, 'Signal line');
    }

    for (const loop of asArray(sheet.controlLoops)) {
      if (!loop || typeof loop !== 'object') continue;
      const fields = [
        ['sensorId', 'sensor'],
        ['controllerId', 'controller'],
        ['finalElementId', 'final element']
      ];
      for (const [field, label] of fields) {
        const refId = loop[field];
        if (refId === null || refId === undefined || refId === '') continue;
        if (!findItemInSheet(sheet, refId)) {
          addError(
            'ORPHAN_LOOP',
            'Control loop "' +
              String(loop.id) +
              '" ' +
              label +
              ' references unknown item "' +
              String(refId) +
              '" on the same sheet.',
            sheetId,
            loop.id
          );
        }
      }
    }

    for (const connector of asArray(sheet.offPageConnectors)) {
      if (!connector || typeof connector !== 'object') continue;
      const targetSheetId = connector.targetSheetId;
      if (targetSheetId === null || targetSheetId === undefined || targetSheetId === '') continue;
      if (!sheetIds.has(targetSheetId)) {
        addError(
          'ORPHAN_CONNECTOR_SHEET',
          'Off-page connector "' +
            String(connector.id) +
            '" references unknown target sheet "' +
            String(targetSheetId) +
            '".',
          sheetId,
          connector.id
        );
        continue;
      }
      const targetConnectorId = connector.targetConnectorId;
      if (targetConnectorId !== null && targetConnectorId !== undefined && targetConnectorId !== '') {
        const targetSheet = doc.sheets.find((candidate) => isPlainObject(candidate) && candidate.id === targetSheetId);
        const foundConnector = asArray(targetSheet && targetSheet.offPageConnectors).some(
          (candidate) => candidate && typeof candidate === 'object' && candidate.id === targetConnectorId
        );
        if (!foundConnector) {
          addWarning(
            'DANGLING_CONNECTOR',
            'Off-page connector "' +
              String(connector.id) +
              '" references connector "' +
              String(targetConnectorId) +
              '" which is not present on target sheet "' +
              String(targetSheetId) +
              '".',
            sheetId,
            connector.id
          );
        }
      }
    }
  }

  return { valid: errors.length === 0, errors: errors, warnings: warnings };
}

function syncIdCounters(doc) {
  const maxima = new Map();
  const scanId = (id) => {
    if (typeof id !== 'string') return;
    const match = id.match(/^(sheet|item|line|signal|loop|annotation|area)-(\d+)$/);
    if (!match) return;
    const family = match[1];
    maxima.set(family, Math.max(maxima.get(family) || 0, parseInt(match[2], 10) || 0));
  };
  for (const sheet of asArray(doc && doc.sheets)) {
    if (!sheet || typeof sheet !== 'object') continue;
    scanId(sheet.id);
    for (const collection of [
      'equipment',
      'valves',
      'instruments',
      'lines',
      'signalLines',
      'controlLoops',
      'annotations',
      'areaBoxes',
      'offPageConnectors',
      'redlines'
    ]) {
      for (const item of asArray(sheet[collection])) scanId(item && item.id);
    }
  }
  sheetCounter = Math.max(sheetCounter, maxima.get('sheet') || 0);
  itemCounter = Math.max(itemCounter, maxima.get('item') || 0);
  lineCounter = Math.max(lineCounter, maxima.get('line') || 0);
  signalLineCounter = Math.max(signalLineCounter, maxima.get('signal') || 0);
  controlLoopCounter = Math.max(controlLoopCounter, maxima.get('loop') || 0);
  annotationCounter = Math.max(annotationCounter, maxima.get('annotation') || 0);
  areaBoxCounter = Math.max(areaBoxCounter, maxima.get('area') || 0);
}

function cloneDocument(doc) {
  if (doc === null || typeof doc !== 'object') {
    throw new TypeError('cloneDocument requires a document object.');
  }
  return JSON.parse(JSON.stringify(doc));
}

function stableStringify(value) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((entry) => {
      const text = stableStringify(entry);
      return text === undefined ? 'null' : text;
    });
    return '[' + parts.join(',') + ']';
  }
  const parts = [];
  for (const key of Object.keys(value).sort()) {
    const text = stableStringify(value[key]);
    if (text !== undefined) parts.push(JSON.stringify(key) + ':' + text);
  }
  return '{' + parts.join(',') + '}';
}

function serializeDocument(doc) {
  const result = validateDocument(doc);
  if (result.errors.length > 0) {
    const first = result.errors[0];
    throw new TypeError(first.code + ': ' + first.message);
  }
  const text = stableStringify(doc);
  return text === undefined ? 'null' : text;
}

function parseDocument(json) {
  const doc = JSON.parse(json);
  const result = validateDocument(doc);
  if (result.errors.length > 0) {
    const first = result.errors[0];
    throw new TypeError(first.code + ': ' + first.message);
  }
  return doc;
}

function nextSheetNumber(doc) {
  let max = 0;
  for (const sheet of asArray(doc && doc.sheets)) {
    if (sheet && typeof sheet === 'object' && isFiniteNumber(sheet.sheetNumber)) {
      if (sheet.sheetNumber > max) max = sheet.sheetNumber;
    }
  }
  return max + 1;
}

const PIDDocumentModel = Object.freeze({
  SCHEMA_VERSION,
  SHEET_FORMATS,
  EQUIPMENT_TYPES,
  VALVE_TYPES,
  INSTRUMENT_LOCATIONS,
  SIGNAL_STYLES,
  SYMBOL_NOZZLES,
  createBlankSheet,
  createBlankProject,
  createEquipmentItem,
  createValveItem,
  createInstrument,
  createLine,
  createSignalLine,
  createControlLoop,
  createAnnotation,
  createAreaBox,
  createOffPageConnector,
  getSymbolNozzles,
  findItem,
  findItemInSheet,
  validateDocument,
  syncIdCounters,
  cloneDocument,
  serializeDocument,
  parseDocument,
  nextSheetNumber,
  stableStringify
});

if (typeof window !== 'undefined') {
  window.PIDDocumentModel = PIDDocumentModel;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PIDDocumentModel;
}
