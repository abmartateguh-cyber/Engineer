'use strict';

// claims:evidence:ISO-5167,IEC-60909,IEC-60534,API-521,Crane-TP410,GPSA,IAPWS-IF97

/**
 * Master Artifact Generator for 5.0 MTPA World-Scale LNG Plant FEED Deliverables.
 *
 * Generates all multi-discipline engineering artifacts into output/lng_feed_complete/:
 * 1. All 11 ISA-5.1 P&ID SVG sheets (PID_SHEET_01_UNIT10.svg .. PID_SHEET_11_UNIT95.svg)
 * 2. ISA-5.4 Instrument Loop Diagram SVGs (ILD_AI_FT1001.svg, ILD_AO_FV2001.svg, ILD_SIS_XV1001.svg)
 * 3. Emergency Shutdown Cause & Effect Matrix SVG & CSV (ESD_CAUSE_EFFECT_MATRIX.svg, ESD_CAUSE_EFFECT_MATRIX.csv)
 * 4. Plant Electrical Single-Line Diagram SVG (ELECTRICAL_SINGLE_LINE_DIAGRAM.svg)
 * 5. Scaled Plant Plot Plan SVG (PLANT_PLOT_PLAN.svg)
 * 6. Full FEED package deliverables via FeedPackageCompiler.exportToDirectory('output/lng_feed_complete')
 *    (Equipment List CSV, Line List CSV, Valve Schedule CSV, Datasheets MD, FEED Dossier MD & HTML, Document Register).
 */

const fs = require('fs');
const path = require('path');

const {
  LngPlantEngine,
  LoopDiagramIld,
  CauseEffectMatrix,
  SingleLineDiagramGenerator,
  PlantPlotPlanEngine,
  FeedPackageCompiler
} = require('../src/core/plant/plant_engineering_master_api');

const OUTPUT_DIR = path.resolve(__dirname, '..', 'output', 'lng_feed_complete');

const UNESCAPED_AMPERSAND_RE = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
const XML_NAME_RE = /^[A-Za-z_:][A-Za-z0-9_.:-]*$/;
const XML_NAME_PREFIX_RE = /^[A-Za-z_:][A-Za-z0-9_.:-]*/;

/**
 * Asserts that raw upstream SVG content is well-formed W3C XML 1.0 without masking
 * or mutating any characters:
 * - Rejects unescaped '&' in text nodes and attribute values
 * - Enforces W3C XML 1.0 §2.5 comment rules (closed '-->', no '--' inside comment, no trailing '-')
 * - Enforces closed CDATA sections and processing instructions
 * - Rejects unescaped '<' in text nodes and attribute values, duplicate attributes, and unclosed quotes
 * - Enforces single '<svg>' root element, no stray text outside root, and exact case-sensitive tag balance
 *
 * @param {string} svgContent
 * @param {string} [label='SVG']
 * @returns {string} Unmodified raw SVG text
 */
function assertWellFormedRawSvg(svgContent, label = 'SVG') {
  if (!svgContent || typeof svgContent !== 'string' || svgContent.trim().length === 0) {
    throw new Error(`Expected non-empty raw SVG string for ${label}`);
  }

  const len = svgContent.length;
  const stack = [];
  let rootSeen = false;
  let i = 0;

  const throwAmpersandError = (absIndex) => {
    const snippet = svgContent.slice(Math.max(0, absIndex - 20), Math.min(len, absIndex + 30));
    throw new Error(`Unescaped XML ampersand in raw upstream SVG (${label}) at index ${absIndex}: ${JSON.stringify(snippet)}`);
  };

  while (i < len) {
    const ltIdx = svgContent.indexOf('<', i);
    const textEnd = ltIdx === -1 ? len : ltIdx;

    if (textEnd > i) {
      const textSeg = svgContent.slice(i, textEnd);
      const ampMatch = UNESCAPED_AMPERSAND_RE.exec(textSeg);
      if (ampMatch) {
        throwAmpersandError(i + ampMatch.index);
      }
      if (textSeg.includes(']]>')) {
        throw new Error(`Forbidden ']]>' sequence in XML text (${label})`);
      }
      if (stack.length === 0 && textSeg.trim().length > 0) {
        throw new Error(`Unexpected character data outside root <svg> element (${label})`);
      }
    }

    if (ltIdx === -1) break;
    i = ltIdx;

    // 1. XML Comment: <!-- ... -->
    if (svgContent.startsWith('<!--', i)) {
      const closeIdx = svgContent.indexOf('-->', i + 4);
      if (closeIdx === -1) {
        throw new Error(`Unclosed XML comment in raw upstream SVG (${label}) at index ${i}`);
      }
      const commentBody = svgContent.slice(i + 4, closeIdx);
      if (commentBody.includes('--') || commentBody.endsWith('-')) {
        throw new Error(`Malformed '--' inside XML comment in raw upstream SVG (${label}) at index ${i}`);
      }
      i = closeIdx + 3;
      continue;
    }

    // 2. CDATA Section: <![CDATA[ ... ]]>
    if (svgContent.startsWith('<![CDATA[', i)) {
      if (stack.length === 0) {
        throw new Error(`CDATA section outside root element in raw upstream SVG (${label}) at index ${i}`);
      }
      const closeIdx = svgContent.indexOf(']]>', i + 9);
      if (closeIdx === -1) {
        throw new Error(`Unclosed CDATA section in raw upstream SVG (${label}) at index ${i}`);
      }
      i = closeIdx + 3;
      continue;
    }

    // 3. Processing Instruction / XML Declaration: <? ... ?>
    if (svgContent.startsWith('<?', i)) {
      const closeIdx = svgContent.indexOf('?>', i + 2);
      if (closeIdx === -1) {
        throw new Error(`Unclosed XML processing instruction in raw upstream SVG (${label}) at index ${i}`);
      }
      const piBody = svgContent.slice(i + 2, closeIdx);
      if (!XML_NAME_PREFIX_RE.test(piBody)) {
        throw new Error(`Invalid XML processing instruction target in raw upstream SVG (${label}) at index ${i}`);
      }
      i = closeIdx + 2;
      continue;
    }

    // 4. DOCTYPE Declaration: <!DOCTYPE ... >
    if (svgContent.startsWith('<!DOCTYPE', i)) {
      if (rootSeen || stack.length > 0) {
        throw new Error(`Misplaced DOCTYPE declaration in raw upstream SVG (${label}) at index ${i}`);
      }
      const closeIdx = svgContent.indexOf('>', i + 9);
      if (closeIdx === -1) {
        throw new Error(`Unclosed DOCTYPE declaration in raw upstream SVG (${label}) at index ${i}`);
      }
      i = closeIdx + 1;
      continue;
    }

    // 5. Closing Element Tag: </tagName>
    if (svgContent.startsWith('</', i)) {
      const closeIdx = svgContent.indexOf('>', i + 2);
      if (closeIdx === -1) {
        throw new Error(`Unclosed end tag in raw upstream SVG (${label}) at index ${i}`);
      }
      const rawCloseName = svgContent.slice(i + 2, closeIdx).trim();
      if (!XML_NAME_RE.test(rawCloseName) || svgContent.slice(i + 2, closeIdx).includes('<')) {
        throw new Error(`Malformed closing tag '</${rawCloseName}>' in raw upstream SVG (${label}) at index ${i}`);
      }
      if (stack.length === 0) {
        throw new Error(`Unexpected closing tag '</${rawCloseName}>' with empty element stack (${label})`);
      }
      const expectedTag = stack.pop();
      if (expectedTag !== rawCloseName) {
        throw new Error(`Mismatched XML tag '</${rawCloseName}>' (expected '</${expectedTag}>') in raw upstream SVG (${label})`);
      }
      i = closeIdx + 1;
      continue;
    }

    // 6. Opening or Self-Closing Element Tag: <tagName attr="val" ...>
    const nameMatch = XML_NAME_PREFIX_RE.exec(svgContent.slice(i + 1));
    if (!nameMatch) {
      throw new Error(`Unescaped '<' or invalid XML tag name in raw upstream SVG (${label}) at index ${i}`);
    }
    const tagName = nameMatch[0];
    let pos = i + 1 + tagName.length;
    const seenAttrs = new Set();
    let selfClosing = false;
    let closedTag = false;
    let sawWhitespace = false;

    while (pos < len) {
      const ch = svgContent[pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        sawWhitespace = true;
        pos += 1;
        continue;
      }
      if (ch === '>') {
        closedTag = true;
        pos += 1;
        break;
      }
      if (ch === '/' && svgContent[pos + 1] === '>') {
        selfClosing = true;
        closedTag = true;
        pos += 2;
        break;
      }
      if (!sawWhitespace) {
        throw new Error(`Missing whitespace before attribute in <${tagName}> (${label}) at index ${pos}`);
      }

      const attrMatch = XML_NAME_PREFIX_RE.exec(svgContent.slice(pos));
      if (!attrMatch) {
        throw new Error(`Malformed attribute syntax in <${tagName}> (${label}) at index ${pos}`);
      }
      const attrName = attrMatch[0];
      if (seenAttrs.has(attrName)) {
        throw new Error(`Duplicate XML attribute '${attrName}' in <${tagName}> (${label}) at index ${pos}`);
      }
      seenAttrs.add(attrName);
      pos += attrName.length;

      while (pos < len && (svgContent[pos] === ' ' || svgContent[pos] === '\t' || svgContent[pos] === '\n' || svgContent[pos] === '\r')) {
        pos += 1;
      }
      if (svgContent[pos] !== '=') {
        throw new Error(`Missing '=' for attribute '${attrName}' in <${tagName}> (${label}) at index ${pos}`);
      }
      pos += 1;
      while (pos < len && (svgContent[pos] === ' ' || svgContent[pos] === '\t' || svgContent[pos] === '\n' || svgContent[pos] === '\r')) {
        pos += 1;
      }

      const quote = svgContent[pos];
      if (quote !== '"' && quote !== '\'') {
        throw new Error(`Unquoted attribute '${attrName}' in <${tagName}> (${label}) at index ${pos}`);
      }
      const valStart = pos + 1;
      const valEnd = svgContent.indexOf(quote, valStart);
      if (valEnd === -1) {
        throw new Error(`Unclosed attribute quote for '${attrName}' in <${tagName}> (${label}) at index ${pos}`);
      }
      const attrVal = svgContent.slice(valStart, valEnd);
      if (attrVal.includes('<')) {
        throw new Error(`Unescaped '<' in XML attribute '${attrName}' (${label}) at index ${valStart}`);
      }
      const attrAmp = UNESCAPED_AMPERSAND_RE.exec(attrVal);
      if (attrAmp) {
        throwAmpersandError(valStart + attrAmp.index);
      }
      pos = valEnd + 1;
      sawWhitespace = false;
    }

    if (!closedTag) {
      throw new Error(`Unclosed opening tag '<${tagName}' in raw upstream SVG (${label}) at index ${i}`);
    }

    if (stack.length === 0) {
      if (rootSeen) {
        throw new Error(`Multiple root elements in raw upstream SVG (${label}) at <${tagName}>`);
      }
      if (tagName !== 'svg' && !tagName.endsWith(':svg')) {
        throw new Error(`Expected <svg> root element, found <${tagName}> (${label})`);
      }
      rootSeen = true;
    }

    if (!selfClosing) {
      stack.push(tagName);
    }
    i = pos;
  }

  if (!rootSeen) {
    throw new Error(`Missing <svg> root element in raw upstream SVG (${label})`);
  }
  if (stack.length > 0) {
    throw new Error(`Unclosed XML element(s) in raw upstream SVG (${label}): ${stack.join(', ')}`);
  }

  return svgContent;
}

function escapeCsvField(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function main() {
  const startTime = Date.now();
  console.log('================================================================');
  console.log('  GENERATING COMPLETE LNG FEED DELIVERABLES PACKAGE');
  console.log('  Target directory:', OUTPUT_DIR);
  console.log('================================================================\n');

  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const generatedFiles = [];

  // 1. Initialize LngPlantEngine
  console.log('[1/6] Initializing LngPlantEngine and generating 11 ISA-5.1 P&ID sheets...');
  const lngEngine = new LngPlantEngine();
  const pidSheets = lngEngine.generateAllPidSheets();

  if (!pidSheets || pidSheets.length !== 11) {
    throw new Error(`Expected 11 P&ID sheets, but received ${pidSheets ? pidSheets.length : 0}`);
  }

  for (const sheet of pidSheets) {
    const padSheet = String(sheet.sheetNumber).padStart(2, '0');
    const unitNum = sheet.unit.replace(/^U-/, '');
    const fileName = `PID_SHEET_${padSheet}_UNIT${unitNum}.svg`;
    const filePath = path.join(OUTPUT_DIR, fileName);
    if (!sheet.svg || sheet.svg.length === 0) {
      throw new Error(`Empty SVG content generated for sheet ${sheet.sheetNumber} (${sheet.unit})`);
    }
    const rawSvg = assertWellFormedRawSvg(sheet.svg, fileName);
    fs.writeFileSync(filePath, rawSvg, 'utf8');
    generatedFiles.push(fileName);
    console.log(`  ✓ ${fileName} (${rawSvg.length} bytes, unit: ${sheet.unit})`);
  }

  // 2. ISA-5.4 Instrument Loop Diagrams (ILDs)
  console.log('\n[2/6] Generating ISA-5.4 Instrument Loop Diagrams (AI, AO, SIS DO)...');

  // AI: 4-20mA Flow Transmitter (FT-1001)
  const ildAi = LoopDiagramIld.createAnalogInputLoop({
    loopTag: '10-FT-1001',
    primaryTag: 'FT-1001',
    serviceDescription: 'Feed Gas Custody Transfer Orifice Flow Transmitter',
    projectName: '5.0 MTPA World-Scale LNG Plant Complex',
    pandidNumber: 'PID-01-UNIT10',
    drawingNumber: 'ILD-AI-FT1001',
    field: {
      deviceType: 'Differential Pressure Orifice Transmitter',
      manufacturer: 'Rosemount / Emerson',
      model: '3051S_DP',
      hazardousRating: 'Ex ia IIC T4 Ga',
      calibrationRange: '0 - 500 kPa DP (0 - 750,000 kg/h)',
      outputSignal: '4-20mA HART',
      powerSupply: '24VDC Loop Powered',
      cableGland: 'M20 Ex d/e SS316'
    }
  });
  const ildAiSvg = assertWellFormedRawSvg(ildAi.toSvg(), 'ILD_AI_FT1001.svg');
  const ildAiPath = path.join(OUTPUT_DIR, 'ILD_AI_FT1001.svg');
  fs.writeFileSync(ildAiPath, ildAiSvg, 'utf8');
  generatedFiles.push('ILD_AI_FT1001.svg');
  console.log(`  ✓ ILD_AI_FT1001.svg (${ildAiSvg.length} bytes)`);

  // AO: 4-20mA Amine Flow Control Valve (FV-2001)
  const ildAo = LoopDiagramIld.createAnalogOutputLoop({
    loopTag: '20-FV-2001',
    primaryTag: 'FV-2001',
    serviceDescription: 'Lean Amine Circulation Flow Control Valve',
    projectName: '5.0 MTPA World-Scale LNG Plant Complex',
    pandidNumber: 'PID-02-UNIT20',
    drawingNumber: 'ILD-AO-FV2001',
    field: {
      deviceType: 'Globe Control Valve with Smart Digital Positioner',
      manufacturer: 'Fisher Controls / Emerson',
      model: 'FIELDVUE DVC6200',
      hazardousRating: 'Ex ia IIC T4 Gb',
      calibrationRange: '0 - 100% Travel (4-20mA)',
      outputSignal: 'Pneumatic Actuation (3-15 psig)',
      powerSupply: '4-20mA Loop Powered'
    }
  });
  const ildAoSvg = assertWellFormedRawSvg(ildAo.toSvg(), 'ILD_AO_FV2001.svg');
  const ildAoPath = path.join(OUTPUT_DIR, 'ILD_AO_FV2001.svg');
  fs.writeFileSync(ildAoPath, ildAoSvg, 'utf8');
  generatedFiles.push('ILD_AO_FV2001.svg');
  console.log(`  ✓ ILD_AO_FV2001.svg (${ildAoSvg.length} bytes)`);

  // SIS: Discrete Solenoid Shutdown Valve (XV-1001)
  const ildSis = LoopDiagramIld.createDigitalOutputLoop({
    loopTag: '10-XV-1001',
    primaryTag: 'XV-1001',
    serviceDescription: 'Inlet Emergency Shutdown Valve (ESD-1 Isolation)',
    projectName: '5.0 MTPA World-Scale LNG Plant Complex',
    pandidNumber: 'PID-01-UNIT10',
    drawingNumber: 'ILD-SIS-XV1001',
    system: 'SIS',
    field: {
      deviceType: 'Emergency Shutdown Valve Solenoid (SOV)',
      manufacturer: 'ASCO / Norgren',
      model: 'Redundant Low-Power Ex d SOV',
      hazardousRating: 'Ex d IIC T6 Gb',
      calibrationRange: 'De-energize to Trip (0V / 24VDC)',
      outputSignal: 'Pneumatic Dump Actuation',
      powerSupply: '24VDC Dual Redundant Feeder'
    }
  });
  const ildSisSvg = assertWellFormedRawSvg(ildSis.toSvg(), 'ILD_SIS_XV1001.svg');
  const ildSisPath = path.join(OUTPUT_DIR, 'ILD_SIS_XV1001.svg');
  fs.writeFileSync(ildSisPath, ildSisSvg, 'utf8');
  generatedFiles.push('ILD_SIS_XV1001.svg');
  console.log(`  ✓ ILD_SIS_XV1001.svg (${ildSisSvg.length} bytes)`);

  // 3. Emergency Shutdown Cause & Effect Matrix (ESD_CAUSE_EFFECT_MATRIX)
  console.log('\n[3/6] Generating Emergency Shutdown Cause & Effect Matrix (SVG & CSV)...');
  const ce = new CauseEffectMatrix({
    title: '5.0 MTPA LNG Complex Emergency Shutdown Cause & Effect Matrix',
    docNumber: 'LNG-00-SF-CEM-001',
    revision: 'Rev 0'
  });

  // Define Process and Safety Causes across plant units
  ce.addCause({
    id: 'C-01',
    tag: 'PAHH-1001',
    description: 'Feed Gas Slug Catcher V-1001 High-High Pressure',
    category: 'PAHH',
    voting: '2oo3',
    setpoint: 75.0,
    unit: 'barg',
    inputs: ['PT-1001A', 'PT-1001B', 'PT-1001C']
  });
  ce.addCause({
    id: 'C-02',
    tag: 'LAHH-1001',
    description: 'Feed Gas Slug Catcher V-1001 High-High Liquid Level',
    category: 'LAHH',
    voting: '2oo3',
    setpoint: 85.0,
    unit: '%',
    inputs: ['LT-1001A', 'LT-1001B', 'LT-1001C']
  });
  ce.addCause({
    id: 'C-03',
    tag: 'PAHH-2001',
    description: 'Amine Absorber T-2001 High-High Pressure',
    category: 'PAHH',
    voting: '2oo3',
    setpoint: 68.0,
    unit: 'barg',
    inputs: ['PT-2001A', 'PT-2001B', 'PT-2001C']
  });
  ce.addCause({
    id: 'C-04',
    tag: 'TAHH-6001',
    description: 'MCHE Liquefaction High Outlet Temperature',
    category: 'TAHH',
    voting: '2oo3',
    setpoint: -120.0,
    unit: '°C',
    inputs: ['TT-6001A', 'TT-6001B', 'TT-6001C']
  });
  ce.addCause({
    id: 'C-05',
    tag: 'FGD-6001',
    description: 'Liquefaction Unit Confirmed Flammable Gas Release',
    category: 'GAS_HIGH',
    voting: '2oo4',
    inputs: ['GD-6001A', 'GD-6001B', 'GD-6001C', 'GD-6001D']
  });
  ce.addCause({
    id: 'C-06',
    tag: 'ESD-PB-01',
    description: 'Main Control Room ESD Level 0 Abandonment Pushbutton',
    category: 'ESD_PB',
    voting: '1oo1'
  });

  // Define Shutdown Effects / Final Elements
  ce.addEffect({
    id: 'E-01',
    tag: 'XV-1001',
    description: 'Feed Gas Battery Limit ESDV',
    esdLevel: 1,
    action: 'CLOSE'
  });
  ce.addEffect({
    id: 'E-02',
    tag: 'XV-1002',
    description: 'Slug Catcher Condensate Run-Down ESDV',
    esdLevel: 2,
    action: 'CLOSE'
  });
  ce.addEffect({
    id: 'E-03',
    tag: 'XV-2001',
    description: 'Lean Amine Supply Isolation ESDV',
    esdLevel: 2,
    action: 'CLOSE'
  });
  ce.addEffect({
    id: 'E-04',
    tag: 'BDV-1001',
    description: 'Feed Gas Slug Catcher Depressuring Blowdown Valve',
    esdLevel: 1,
    action: 'OPEN'
  });
  ce.addEffect({
    id: 'E-05',
    tag: 'BDV-6001',
    description: 'MCHE Mixed Refrigerant Depressuring Blowdown Valve',
    esdLevel: 1,
    action: 'OPEN'
  });
  ce.addEffect({
    id: 'E-06',
    tag: 'K-6001-TRIP',
    description: 'C3 / MR Refrigerant Compressor Drivers Emergency Trip',
    esdLevel: 2,
    action: 'CLOSE'
  });
  ce.addEffect({
    id: 'E-07',
    tag: 'BDV-TOTAL',
    description: 'Facility Total Emergency Depressuring Header',
    esdLevel: 0,
    action: 'OPEN'
  });

  // Action links / Intersections
  ce.link('C-01', 'E-01', 'X', 0);
  ce.link('C-01', 'E-04', 'T', 30);
  ce.link('C-02', 'E-01', 'X', 0);
  ce.link('C-02', 'E-02', 'X', 0);
  ce.link('C-03', 'E-01', 'X', 0);
  ce.link('C-03', 'E-03', 'X', 0);
  ce.link('C-04', 'E-05', 'T', 15);
  ce.link('C-04', 'E-06', 'X', 0);
  ce.link('C-05', 'E-01', 'X', 0);
  ce.link('C-05', 'E-05', 'X', 0);
  ce.link('C-05', 'E-06', 'X', 0);
  ce.link('C-06', 'E-01', 'X', 0);
  ce.link('C-06', 'E-02', 'X', 0);
  ce.link('C-06', 'E-03', 'X', 0);
  ce.link('C-06', 'E-04', 'X', 0);
  ce.link('C-06', 'E-05', 'X', 0);
  ce.link('C-06', 'E-06', 'X', 0);
  ce.link('C-06', 'E-07', 'X', 0);

  const ceSvg = assertWellFormedRawSvg(ce.toSvg(), 'ESD_CAUSE_EFFECT_MATRIX.svg');
  const ceCsv = ce.toCsv();
  fs.writeFileSync(path.join(OUTPUT_DIR, 'ESD_CAUSE_EFFECT_MATRIX.svg'), ceSvg, 'utf8');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'ESD_CAUSE_EFFECT_MATRIX.csv'), ceCsv, 'utf8');
  generatedFiles.push('ESD_CAUSE_EFFECT_MATRIX.svg', 'ESD_CAUSE_EFFECT_MATRIX.csv');
  console.log(`  ✓ ESD_CAUSE_EFFECT_MATRIX.svg (${ceSvg.length} bytes)`);
  console.log(`  ✓ ESD_CAUSE_EFFECT_MATRIX.csv (${ceCsv.length} bytes)`);

  // 4. Plant Electrical Single-Line Diagram (ELECTRICAL_SINGLE_LINE_DIAGRAM)
  console.log('\n[4/6] Generating Plant Electrical Single-Line Diagram (SLD)...');
  const sldRawSvg = SingleLineDiagramGenerator.generateSvgDiagram({
    plantName: '5.0 MTPA World-Scale LNG Plant Complex',
    drawingNumber: 'LNG-00-EL-SLD-001'
  });
  const sldSvg = assertWellFormedRawSvg(sldRawSvg, 'ELECTRICAL_SINGLE_LINE_DIAGRAM.svg');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'ELECTRICAL_SINGLE_LINE_DIAGRAM.svg'), sldSvg, 'utf8');
  generatedFiles.push('ELECTRICAL_SINGLE_LINE_DIAGRAM.svg');
  console.log(`  ✓ ELECTRICAL_SINGLE_LINE_DIAGRAM.svg (${sldSvg.length} bytes)`);

  // 5. Scaled Plant Plot Plan SVG (PLANT_PLOT_PLAN)
  console.log('\n[5/6] Generating Scaled Plant Plot Plan SVG...');
  const plotPlanEngine = new PlantPlotPlanEngine();
  const plotPlanRawSvg = plotPlanEngine.generatePlotPlanSvg();
  const plotPlanSvg = assertWellFormedRawSvg(plotPlanRawSvg, 'PLANT_PLOT_PLAN.svg');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'PLANT_PLOT_PLAN.svg'), plotPlanSvg, 'utf8');
  generatedFiles.push('PLANT_PLOT_PLAN.svg');
  console.log(`  ✓ PLANT_PLOT_PLAN.svg (${plotPlanSvg.length} bytes)`);

  // 6. Full FEED Package Deliverables via FeedPackageCompiler
  console.log('\n[6/6] Compiling Full FEED Package Deliverables via FeedPackageCompiler...');
  const compiler = new FeedPackageCompiler(lngEngine);
  const feedExport = compiler.exportToDirectory(OUTPUT_DIR);
  generatedFiles.push(...feedExport.files);

  // Assert unmodified FeedPackageCompiler SVG output on disk is well-formed XML natively
  const sitePlotSvgPath = path.join(OUTPUT_DIR, 'LNG_SITE_PLOT_PLAN.svg');
  if (fs.existsSync(sitePlotSvgPath)) {
    const rawSiteSvg = fs.readFileSync(sitePlotSvgPath, 'utf8');
    assertWellFormedRawSvg(rawSiteSvg, 'LNG_SITE_PLOT_PLAN.svg');
  }

  for (const f of feedExport.files) {
    const fPath = path.join(OUTPUT_DIR, f);
    const size = fs.existsSync(fPath) ? fs.statSync(fPath).size : 0;
    console.log(`  ✓ ${f} (${size} bytes)`);
  }

  // Export explicit Document Register CSV (both LNG_DOCUMENT_REGISTER.csv and DOCUMENT_REGISTER.csv alias)
  const docRegister = compiler.generateDocumentRegister();
  const docRegisterCsvRows = [
    ['Doc_Number', 'Document_Title', 'Discipline', 'Revision', 'Status', 'Sheets'].join(',')
  ];
  for (const doc of docRegister) {
    docRegisterCsvRows.push([
      escapeCsvField(doc.docNumber),
      `"${String(doc.title ?? '').replace(/"/g, '""')}"`,
      escapeCsvField(doc.discipline),
      escapeCsvField(doc.rev),
      escapeCsvField(doc.status),
      escapeCsvField(doc.sheets)
    ].join(','));
  }
  const docRegisterCsv = docRegisterCsvRows.join('\n') + '\n';
  fs.writeFileSync(path.join(OUTPUT_DIR, 'LNG_DOCUMENT_REGISTER.csv'), docRegisterCsv, 'utf8');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'DOCUMENT_REGISTER.csv'), docRegisterCsv, 'utf8');
  generatedFiles.push('LNG_DOCUMENT_REGISTER.csv', 'DOCUMENT_REGISTER.csv');
  console.log(`  ✓ LNG_DOCUMENT_REGISTER.csv (${docRegisterCsv.length} bytes)`);
  console.log(`  ✓ DOCUMENT_REGISTER.csv (${docRegisterCsv.length} bytes)`);

  const elapsedMs = Date.now() - startTime;
  console.log('\n================================================================');
  console.log(`  GENERATION COMPLETED IN ${elapsedMs} ms`);
  console.log(`  Total output artifacts created: ${new Set(generatedFiles).size} unique files`);
  console.log('================================================================\n');

  return {
    success: true,
    outputDir: OUTPUT_DIR,
    filesCount: new Set(generatedFiles).size,
    elapsedMs
  };
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('Fatal error in generate_complete_lng_feed_outputs:', err);
    process.exit(1);
  }
}

module.exports = {
  main,
  assertWellFormedRawSvg,
  OUTPUT_DIR
};
