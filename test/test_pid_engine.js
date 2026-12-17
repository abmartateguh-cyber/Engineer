const assert = require('assert');
const { PIDEngine } = require('../src/core/plant/pid_engine');

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getTag(item, fallbackKey) {
  return item && (item.tag ?? item[fallbackKey]) != null ? String(item.tag ?? item[fallbackKey]) : null;
}

function getLineNumber(line) {
  const value = line.lineNumber ?? line.number ?? line.tag;
  return value != null ? String(value) : null;
}

function getNozzleName(nozzle) {
  if (nozzle == null) return null;
  if (typeof nozzle === 'string') return nozzle.trim();
  const name = nozzle.name ?? nozzle.id ?? nozzle.n;
  return name != null ? String(name) : null;
}

function buildEquipmentMap(equipment) {
  const map = new Map();
  for (const entry of equipment) {
    const tag = getTag(entry, 'id');
    if (tag !== null) map.set(tag.toUpperCase(), entry);
  }
  return map;
}

function equipmentHasNozzle(equipment, nozzleName) {
  const target = getNozzleName(nozzleName);
  if (target === null || target === '') return false;
  if (!Array.isArray(equipment.nozzles)) return false;
  return equipment.nozzles.some((n) => {
    const name = getNozzleName(n);
    return name !== null && name.toUpperCase() === target.toUpperCase();
  });
}

function assertSvgWellFormed(svg) {
  assert.strictEqual(typeof svg, 'string');
  const printable = svg.replace(/("[^"]*"|'[^']*')/g, '"x"');
  const stack = [];
  let rootTag = null;
  const tagPattern =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:_-]*)((?:\s[^<>]*?)?)\s*(\/?)>/g;
  let match;
  while ((match = tagPattern.exec(printable)) !== null) {
    const token = match[0];
    if (
      token.startsWith('<!--') ||
      token.startsWith('<![CDATA[') ||
      token.startsWith('<?') ||
      /^<!DOCTYPE/i.test(token)
    ) {
      continue;
    }
    const closing = match[1] === '/';
    const name = match[2];
    const selfClosing = match[4] === '/';
    if (closing) {
      assert(stack.length > 0, `found </${name}> with no matching open tag`);
      const expected = stack.pop();
      assert.strictEqual(expected, name, `mismatched closing tag </${name}>; expected </${expected}>`);
      continue;
    }
    if (selfClosing) continue;
    stack.push(name);
    if (rootTag === null) rootTag = name;
  }
  assert.deepStrictEqual(stack, [], `unclosed SVG tags: ${stack.join(', ')}`);
  assert.strictEqual(rootTag, 'svg', `root SVG element must be <svg>, got <${rootTag}>`);
}

function runPIDEngineTests() {
  let total = 0;
  let passed = 0;
  let failed = 0;
  const run = (name, callback) => {
    total++;
    try {
      callback();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(`    ${error.message}`);
    }
  };

  const template = PIDEngine.oilGasProductionTemplate();
  const engine = new PIDEngine();
  const result = engine.createPID(template);
  const schedule = result.schedule;

  run('createPID(template) emits one A0 sheet per area with clean validation', () => {
    assert.strictEqual(result.success, true);
    assert(Array.isArray(result.sheets));
    assert.strictEqual(result.sheets.length, template.areas.length);
    result.sheets.forEach((sheet, i) => {
      assert.strictEqual(sheet.sheetNumber, i + 1, `sheet ${i} numbering must be 1-based sequential`);
      assert.strictEqual(typeof sheet.svg, 'string');
      assert(sheet.svg.trimStart().startsWith('<svg'));
      assert(sheet.svg.trimEnd().endsWith('</svg>'));
      assert.strictEqual(sheet.widthMm, 1189);
      assert.strictEqual(sheet.heightMm, 841);
      assert(Array.isArray(sheet.offPageLinks));
    });
    assert.deepStrictEqual(
      result.sheets.map((s) => s.areaId).sort(),
      template.areas.map((a) => a.id).sort(),
      'the sheet set must carry exactly the template areas'
    );
    assert(Array.isArray(result.validation.errors));
    assert.strictEqual(result.validation.errors.length, 0);
  });

  run('Generated schedule meets minimum category completeness thresholds', () => {
    assert(schedule.equipment.length >= 20, `equipment count ${schedule.equipment.length} < 20`);
    assert(schedule.lines.length >= 25, `line count ${schedule.lines.length} < 25`);
    assert(schedule.instruments.length >= 30, `instrument count ${schedule.instruments.length} < 30`);
    assert(schedule.valves.length >= 10, `valve count ${schedule.valves.length} < 10`);
    assert(schedule.controlLoops.length >= 5, `control loop count ${schedule.controlLoops.length} < 5`);
  });

  run('Tags are unique within each schedule category', () => {
    const assertUnique = (items, keyOf, label) => {
      const seen = new Set();
      for (const item of items) {
        const tag = keyOf(item);
        assert(tag !== null && tag !== '', `${label} entry missing tag`);
        assert(!seen.has(tag), `duplicate ${label} tag: ${tag}`);
        seen.add(tag);
      }
    };
    assertUnique(schedule.equipment, (e) => getTag(e, 'id'), 'equipment');
    assertUnique(schedule.instruments, (i) => getTag(i, 'id'), 'instrument');
    assertUnique(schedule.valves, (v) => getTag(v, 'id'), 'valve');
    assertUnique(schedule.lines, getLineNumber, 'line number');
  });

  run('Line endpoints reference existing equipment tags and nozzles', () => {
    const equipmentMap = buildEquipmentMap(schedule.equipment);
    for (const line of schedule.lines) {
      const number = getLineNumber(line);
      for (const side of ['from', 'to']) {
        const endpoint = line[side];
        assert(endpoint && endpoint.tag, `line ${number} missing ${side} tag`);
        const equipment = equipmentMap.get(String(endpoint.tag).toUpperCase());
        assert(equipment, `line ${number} ${side} references unknown equipment ${endpoint.tag}`);
        assert(
          equipmentHasNozzle(equipment, endpoint.nozzle ?? endpoint.nozzleName),
          `line ${number} ${side} references unknown nozzle ${endpoint.nozzle ?? endpoint.nozzleName} on ${endpoint.tag}`
        );
      }
    }
  });

  run('Instrument connections and control-loop references resolve to existing tags', () => {
    const knownTags = new Set();
    for (const entry of schedule.equipment) knownTags.add(getTag(entry, 'id').toUpperCase());
    for (const entry of schedule.instruments) knownTags.add(getTag(entry, 'id').toUpperCase());
    for (const entry of schedule.valves) knownTags.add(getTag(entry, 'id').toUpperCase());
    for (const loop of schedule.controlLoops) {
      const id = loop.tag ?? loop.id ?? loop.loopId;
      if (id != null) knownTags.add(String(id).toUpperCase());
    }
    for (const instrument of schedule.instruments) {
      const connected = instrument.connectedTo;
      if (connected == null || connected === '') continue;
      const target = typeof connected === 'string' ? connected : (connected.tag ?? connected.id);
      assert(target != null && target !== '', `instrument ${getTag(instrument, 'id')} has an empty connectedTo`);
      assert(
        knownTags.has(String(target).toUpperCase()),
        `instrument ${getTag(instrument, 'id')} connected to unknown tag ${target}`
      );
    }
    const loopRef = (loop, key) => {
      const value = loop[key];
      if (value == null) return null;
      return typeof value === 'string' ? value : (value.tag ?? value.id ?? null);
    };
    for (const loop of schedule.controlLoops) {
      const label = loop.tag ?? loop.id ?? loop.loopId ?? 'control loop';
      for (const key of ['sensor', 'controller', 'finalElement']) {
        const ref = loopRef(loop, key);
        assert(ref !== null && ref !== '', `${label} missing ${key} reference`);
        assert(knownTags.has(String(ref).toUpperCase()), `${label} ${key} reference ${ref} is not a known tag`);
      }
    }
  });

  run('PSV relief valves carry finite positive set pressures', () => {
    const psvs = schedule.valves.filter((v) => /psv/i.test(v.type || '') || /^psv/i.test(v.tag || ''));
    assert(psvs.length > 0, 'schedule must contain at least one PSV valve');
    for (const valve of psvs) {
      assert(Number.isFinite(valve.setPressureBarg), `PSV ${valve.tag} missing finite setPressureBarg`);
      assert(valve.setPressureBarg > 0, `PSV ${valve.tag} setPressureBarg must be positive`);
    }
  });

  run('Duplicate equipment tag is rejected with a duplicate validation error', () => {
    const broken = deepClone(template);
    broken.areas[0].equipment.push({ ...broken.areas[0].equipment[0] });
    const res = engine.createPID(broken);
    assert.strictEqual(res.success, false);
    assert(Array.isArray(res.validation.errors));
    assert(
      res.validation.errors.some((e) => /duplicate/i.test(String(e.message ?? e))),
      'expected a duplicate-related validation error'
    );
  });

  run('A dangling line endpoint tag fails validation', () => {
    const broken = deepClone(template);
    broken.lines[0].from.tag = 'NO-SUCH-TAG';
    const res = engine.createPID(broken);
    assert.strictEqual(res.success, false);
  });

  run('vectorizeSchedule returns header and data rows for all five categories', () => {
    const csv = engine.vectorizeSchedule(schedule);
    for (const key of ['equipment', 'lines', 'instruments', 'valves', 'controlLoops']) {
      assert(Object.prototype.hasOwnProperty.call(csv, key), `missing ${key} column`);
      assert.strictEqual(typeof csv[key], 'string', `${key} column must be a CSV string`);
      const rows = csv[key].trim().split(/\r?\n/);
      assert(rows.length >= 2, `${key} CSV must include a header row and at least one data row`);
      assert(rows[0].includes(','), `${key} CSV header row must contain commas`);
    }
  });

  run('createPID is deterministic for identical input', () => {
    const again = engine.createPID(template);
    assert(again.success, 'second createPID call failed');
    assert.strictEqual(again.sheets[0].svg, result.sheets[0].svg);
  });

  run('All generated line numbers match the documented format', () => {
    const lineNumberRe = /^[A-Z]{1,3}-\d{3,5}-\d{1,2}-[A-Z]{2}-\d{3}(-[A-Z0-9]+)?$/;
    for (const line of schedule.lines) {
      const number = getLineNumber(line);
      assert(number !== null, 'line entry missing line number');
      assert(lineNumberRe.test(number), `line number ${number} does not match the documented format`);
    }
  });

  run('SVG output is well-formed with balanced tags rooted at svg', () => {
    assertSvgWellFormed(result.sheets[0].svg);
  });

  run('All equipment in oilgas template is positioned within A0 plot bounds', () => {
    for (const eq of schedule.equipment) {
      assert(eq.y >= 24 && eq.y <= 640, `equipment ${eq.tag} y=${eq.y} is outside plot bounds [24, 640]`);
    }
  });

  run('Pumps and compressors are present in oilgas schedule and rendered on-sheet', () => {
    const pump = schedule.equipment.find((e) => e.type === 'pump');
    const comp = schedule.equipment.find((e) => e.type === 'compressor');
    assert(pump, 'oilgas schedule missing pump');
    assert(comp, 'oilgas schedule missing compressor');
    assert(pump.y >= 24 && pump.y <= 640, `pump ${pump.tag} y=${pump.y} is off sheet`);
    assert(comp.y >= 24 && comp.y <= 640, `compressor ${comp.tag} y=${comp.y} is off sheet`);
    const pSheet = result.sheets.find((s0) => s0.areaId === pump.area);
    const cSheet = result.sheets.find((s0) => s0.areaId === comp.area);
    assert(pSheet && pSheet.svg.includes(pump.tag), `sheet missing pump tag ${pump.tag}`);
    assert(cSheet && cSheet.svg.includes(comp.tag), `sheet missing compressor tag ${comp.tag}`);
  });

  run('LNG plant template creates valid P&ID with visible pumps, compressors, and H&MB table', () => {
    const lngTemplate = PIDEngine.lngPlantTemplate();
    const lngResult = engine.createPID(lngTemplate);
    assert.strictEqual(lngResult.success, true);
    assert.strictEqual(lngResult.sheets.length, lngTemplate.areas.length);
    for (const sh of lngResult.sheets) assertSvgWellFormed(sh.svg);
    const merged = lngResult.sheets.map((sh) => sh.svg).join('\n');

    // Verify all 32 equipment items stay within plot bounds
    for (const eq of lngResult.schedule.equipment) {
      assert(eq.y >= 24 && eq.y <= 640, `LNG equipment ${eq.tag} y=${eq.y} is outside plot bounds [24, 640]`);
    }

    // Verify pumps and compressors
    const pumps = lngResult.schedule.equipment.filter((e) => e.type === 'pump');
    const comps = lngResult.schedule.equipment.filter((e) => e.type === 'compressor');
    assert.strictEqual(pumps.length, 6, `expected 6 pumps in LNG plant, got ${pumps.length}`);
    assert.strictEqual(comps.length, 4, `expected 4 compressors in LNG plant, got ${comps.length}`);

    // Verify H&MB table and stream diamonds in SVG
    assert(merged.includes('HEAT &amp; MATERIAL BALANCE'), 'SVG missing H&MB stream table');
    assert(merged.includes('ISO 10628 / PIP PIC001'), 'SVG missing ISO 10628 standard subtitle');
    assert(merged.includes('barg'), 'SVG missing operating pressure callouts');
  });

  run('ProcessFlowsheetSolver evaluates PUMP unit operation with thermodynamic work and temperature rise', () => {
    const { ProcessStream, ProcessFlowsheetSolver } = require('../src/core/plant/process_flowsheet_solver');
    const solver = new ProcessFlowsheetSolver();
    solver.addStream(
      new ProcessStream('PUMP_IN', {
        temperatureC: 25.0,
        pressureKPa: 200,
        molarFlowKmolH: 50,
        composition: { Water: 1.0 },
        vaporFraction: 0
      })
    );
    solver.addStream(
      new ProcessStream('PUMP_OUT', {
        temperatureC: 25.0,
        pressureKPa: 200,
        molarFlowKmolH: 50,
        composition: { Water: 1.0 },
        vaporFraction: 0
      })
    );
    solver.addPump('P-101', 'PUMP_IN', 'PUMP_OUT', {
      dischargePressureKPa: 4000,
      pumpEfficiency: 0.70,
      liquidDensityKgM3: 1000,
      heatCapacityKJperKgK: 4.18
    });
    const solveRes = solver.solve(5, 1e-6);
    assert.strictEqual(solveRes.success, true);
    const out = solver.getStream('PUMP_OUT');
    assert.strictEqual(out.P_kPa, 4000);
    assert.strictEqual(out.molarFlowKmolH, 50);
    assert.strictEqual(out.vaporFraction, 0);
    // deltaP = 3800 kPa, dT = 3800 * (1 - 0.70) / (1000 * 4.18 * 0.70) = 0.39 °C
    assert(out.T_C > 25.0, `pump discharge temp ${out.T_C} should be > inlet temp 25.0`);
    assert(Math.abs(out.T_C - 25.39) < 0.1, `expected ~25.39 °C, got ${out.T_C}`);
  });

  run('ProcessFlowsheetSolver reports enthalpy-excluded streams instead of silently dropping them (FIP-19)', () => {
    const { ProcessStream, ProcessFlowsheetSolver } = require('../src/core/plant/process_flowsheet_solver');
    const solver = new ProcessFlowsheetSolver();
    solver.addStream(
      new ProcessStream('BAD_IN', {
        temperatureC: 25.0,
        pressureKPa: 100,
        molarFlowKmolH: 10,
        composition: { NoSuchSpeciesXYZ: 1.0 },
        vaporFraction: 0
      })
    );
    solver.addStream(
      new ProcessStream('BAD_OUT', {
        temperatureC: 25.0,
        pressureKPa: 100,
        molarFlowKmolH: 10,
        composition: { NoSuchSpeciesXYZ: 1.0 },
        vaporFraction: 0
      })
    );
    solver.addMixer('M-BAD', ['BAD_IN'], 'BAD_OUT', {});
    const res = solver.solve(2, 1e-6);
    assert.ok(
      res.balances.energyBalance.excludedStreams.length >= 1,
      `bad-enthalpy streams must be listed as excluded (got ${JSON.stringify(res.balances.energyBalance.excludedStreams)})`
    );
    assert.strictEqual(
      res.balances.energyBalance.excludedStreamCount,
      res.balances.energyBalance.excludedStreams.length,
      'energyBalance must carry excludedStreamCount matching excludedStreams'
    );
    assert.strictEqual(res.enthalpyExcludedStreamCount, res.balances.energyBalance.excludedStreamCount);
    assert.ok(
      Array.isArray(res.warnings) && res.warnings.some((w) => /enthalpy/i.test(w) && /BAD_/.test(w)),
      `solve() must surface enthalpy warnings (got ${JSON.stringify(res.warnings)})`
    );
    assert.ok(
      Array.isArray(res.balances.warnings) && res.balances.warnings.length >= 1,
      'balances must carry warnings for excluded streams'
    );
    assert.strictEqual(
      res.balances.isConserved,
      false,
      'isConserved must fail closed when streams are excluded from the energy balance'
    );
    assert.ok(solver.getStream('BAD_IN').enthalpyError, 'failed stream must record enthalpyError');
  });

  run('OilGas & LNG templates maintain 0 skipped bridges, >=14mm nozzle stubs, orthogonal signals/leads, and 0 text/bubble/valve overlaps', () => {
    const parseTransform = (tr) => {
      let tx = 0;
      let ty = 0;
      let rot = 0;
      if (!tr) return { tx, ty, rot };
      const tm = tr.match(/translate\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+))?\s*\)/);
      if (tm) {
        tx = Number(tm[1]);
        ty = tm[2] !== undefined ? Number(tm[2]) : 0;
      }
      const rm = tr.match(/rotate\(\s*([+-]?[\d.]+)/);
      if (rm) rot = Number(rm[1]);
      return { tx, ty, rot };
    };
    const applyTf = (x, y, stack) => {
      let px = x;
      let py = y;
      for (let i = stack.length - 1; i >= 0; i--) {
        const t = stack[i];
        if (t.rot) {
          const rad = (t.rot * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          [px, py] = [px * c - py * s, px * s + py * c];
        }
        px += t.tx;
        py += t.ty;
      }
      return [px, py];
    };
    const ptSegDist = (px, py, s) => {
      const [x1, y1] = s.p1;
      const [x2, y2] = s.p2;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      if (l2 === 0) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    };
    const extractPath = (dStr) => {
      const segs = [];
      let arcCount = 0;
      let cur = null;
      for (const t of dStr.matchAll(/([MLA])\s*([^MLA]+)/gi)) {
        const cmd = t[1].toUpperCase();
        const nums = t[2].trim().split(/[\s,]+/).map(Number);
        if (cmd === 'M') {
          cur = [nums[0], nums[1]];
        } else if (cmd === 'L') {
          const nxt = [nums[0], nums[1]];
          assert.ok(cur, `path missing M before L in "${dStr}"`);
          const dx = Math.abs(nxt[0] - cur[0]);
          const dy = Math.abs(nxt[1] - cur[1]);
          assert.ok(dx <= 0.05 || dy <= 0.05, `non-orthogonal path segment [${cur}]->[${nxt}]`);
          segs.push({ p1: cur, p2: nxt });
          cur = nxt;
        } else if (cmd === 'A') {
          arcCount++;
          assert.strictEqual(nums[0], 3, 'bridge arc rx must be 3');
          assert.strictEqual(nums[1], 3, 'bridge arc ry must be 3');
          assert.strictEqual(nums[4], 1, 'bridge arc sweep must be 1');
          cur = [nums[5], nums[6]];
        }
      }
      return { segs, arcCount };
    };

    for (const [tplName, cfg] of [
      ['oilgas', PIDEngine.oilGasProductionTemplate()],
      ['lng', PIDEngine.lngPlantTemplate()]
    ]) {
      const res = engine.createPID(cfg);
      assert.strictEqual(res.success, true, `${tplName} must succeed`);
      assert.strictEqual(res.routingReport.skippedBridgeCount, 0, `${tplName}: skippedBridgeCount must be 0`);
      assert.strictEqual(res.routingReport.obstacleCollisionCount, 0, `${tplName}: obstacleCollisionCount must be 0`);
      assert.strictEqual(res.routingReport.leadCollisionCount, 0, `${tplName}: off-page lead paths must be collision-checked & report 0`);
      assert.ok(res.routingReport.bridgeLoopCount > 0, `${tplName}: expected ISA-5.1 bridge loops`);

      for (const ll of res.layout.lineLayouts) {
        const p = ll.path;
        assert.ok(p.length >= 2, `${tplName} ${ll.config.lineNumber}: path length >= 2`);
        const d0 = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
        const d1 = Math.hypot(p[p.length - 1][0] - p[p.length - 2][0], p[p.length - 1][1] - p[p.length - 2][1]);
        assert.ok(d0 >= 14 - 0.05, `${tplName} ${ll.config.lineNumber}: start stub ${d0.toFixed(2)} < 14mm`);
        assert.ok(d1 >= 14 - 0.05, `${tplName} ${ll.config.lineNumber}: end stub ${d1.toFixed(2)} < 14mm`);
      }

      const { plotLeft, plotRight, plotTop, plotBottom } = res.layout;
      let totalBridgePathXml = 0;
      for (const sheet of res.sheets) {
        const svg = sheet.svg;
        assertSvgWellFormed(svg, `${tplName} sheet ${sheet.sheetNumber}`);
        assert.strictEqual(sheet.routingReport.skippedBridgeCount, 0);
        assert.strictEqual(sheet.routingReport.leadCollisionCount, 0, `${tplName} sheet ${sheet.sheetNumber}: leadCollisionCount must be 0`);
        assert.ok(
          Array.isArray(sheet.routingReport.leadCollisionFindings),
          `${tplName} sheet ${sheet.sheetNumber}: lead collision findings must be listed, not swallowed`
        );

        const pipeSegs = [];
        for (const m of svg.matchAll(/<polyline[^>]*points="([^"]+)"/g)) {
          const pts = m[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
          for (let i = 0; i < pts.length - 1; i++) pipeSegs.push({ p1: pts[i], p2: pts[i + 1] });
        }
        for (const m of svg.matchAll(/<path\b([^>]*)>/g)) {
          const attrs = m[1];
          const dm = attrs.match(/\bd="([^"]+)"/);
          if (!dm) continue;
          if (attrs.includes('data-line-number=') || attrs.includes('pid-offpage-lead')) {
            const parsed = extractPath(dm[1]);
            pipeSegs.push(...parsed.segs);
            if (attrs.includes('data-line-number=') && dm[1].includes('A 3 3 0 0 1')) totalBridgePathXml++;
          } else if (attrs.includes('pid-signal-line') || attrs.includes('pid-impulse-line')) {
            const parsed = extractPath(dm[1]);
            assert.strictEqual(parsed.arcCount, 0, `${tplName} sheet ${sheet.sheetNumber}: signal/impulse has arc`);
          }
        }

        const bubbles = [];
        const textBoxes = [];
        const valveCenters = [];
        const tfStack = [{ tx: 0, ty: 0, rot: 0, isBubbleGroup: false, hasBubble: false }];
        for (const m of svg.matchAll(/<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(?:\/>|>([^<]*))/g)) {
          const isClose = m[1] === '/';
          const tag = m[2];
          const attrs = m[3];
          const body = m[4] || '';
          const selfClose = m[0].endsWith('/>');
          if (isClose) {
            if (tag === 'g' && tfStack.length > 1) tfStack.pop();
            continue;
          }
          const trMatch = attrs.match(/\btransform="([^"]+)"/);
          const tf = parseTransform(trMatch ? trMatch[1] : '');
          if (tag === 'g' && !selfClose) {
            tfStack.push({
              ...tf,
              isBubbleGroup: Boolean(trMatch && !/\brotate\(/.test(trMatch[1])),
              hasBubble: false
            });
            if (trMatch && tf.tx >= plotLeft && tf.tx <= plotRight && tf.ty >= plotTop && tf.ty <= plotBottom && /\brotate\(/.test(trMatch[1])) {
              valveCenters.push([tf.tx, tf.ty]);
            }
          }
          const curGroup = tfStack[tfStack.length - 1];
          if (curGroup.isBubbleGroup && !curGroup.hasBubble && tfStack.length === 2) {
            let rad = 0;
            if (tag === 'circle' && /\bcx="0"\s+cy="0"/.test(attrs)) {
              const rm = attrs.match(/\br="([^"]+)"/);
              const candidateR = rm ? Number(rm[1]) : 0;
              if (candidateR >= 3.5 && candidateR <= 6.5) rad = candidateR;
            } else if (tag === 'rect' && /\bx="-4\.5"\s+y="-4\.5"\s+width="9"\s+height="9"/.test(attrs)) {
              rad = 4.5;
            }
            if (rad > 0) {
              const [wx, wy] = applyTf(0, 0, tfStack);
              if (wx >= plotLeft && wx <= plotRight && wy >= plotTop && wy <= plotBottom) {
                curGroup.hasBubble = true;
                bubbles.push({ cx: wx, cy: wy, r: rad });
                for (const s of pipeSegs) {
                  assert.ok(
                    ptSegDist(wx, wy, s) >= rad - 0.5,
                    `${tplName} sheet ${sheet.sheetNumber}: bubble (${wx.toFixed(1)},${wy.toFixed(1)}) collides with pipe`
                  );
                }
              }
            }
          }
          if (tag === 'text' && body.trim() && !trMatch && tfStack.length === 1) {
            const xm = attrs.match(/\bx="([^"]+)"/);
            const ym = attrs.match(/\by="([^"]+)"/);
            const fsm = attrs.match(/font-size="([^"]+)"/);
            const wm = attrs.match(/font-weight="([^"]+)"/);
            const am = attrs.match(/text-anchor="([^"]+)"/);
            if (xm && ym) {
              const wx = Number(xm[1]);
              const wy = Number(ym[1]);
              if (wx >= plotLeft && wx <= plotRight && wy >= plotTop && wy <= plotBottom) {
                const fs = Number(fsm ? fsm[1] : 3);
                const charW = (wm && wm[1] === 'bold' ? 0.68 : 0.61) * fs;
                const w = Math.max(2, body.trim().length * charW);
                const anch = am ? am[1] : 'middle';
                const x1 = anch === 'start' ? wx : anch === 'end' ? wx - w : wx - w / 2;
                textBoxes.push({ x1, y1: wy - fs * 0.92, x2: x1 + w, y2: wy + fs * 0.28, str: body.trim() });
              }
            }
          }
        }
        for (const [vx, vy] of valveCenters) {
          const minD = Math.min(...pipeSegs.map((s) => ptSegDist(vx, vy, s)));
          assert.ok(minD <= 0.5, `${tplName} sheet ${sheet.sheetNumber}: detached valve (${vx},${vy}) d=${minD.toFixed(2)}`);
        }
        for (let i = 0; i < bubbles.length; i++) {
          for (let j = i + 1; j < bubbles.length; j++) {
            const d = Math.hypot(bubbles[i].cx - bubbles[j].cx, bubbles[i].cy - bubbles[j].cy);
            assert.ok(d >= bubbles[i].r + bubbles[j].r - 0.1, `${tplName} sheet ${sheet.sheetNumber}: overlapping bubbles`);
          }
        }
        for (let i = 0; i < textBoxes.length; i++) {
          for (let j = i + 1; j < textBoxes.length; j++) {
            const a = textBoxes[i];
            const b = textBoxes[j];
            const ovX = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
            const ovY = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
            assert.ok(!(ovX > 0.2 && ovY > 0.2), `${tplName} sheet ${sheet.sheetNumber}: overlapping text "${a.str}" & "${b.str}"`);
          }
        }
      }
      assert.ok(totalBridgePathXml > 0, `${tplName}: expected rendered <path> with A 3 3 0 0 1 bridge arc`);
    }
  });

  run('PIDStudioUI fake-DOM contract: selectors, SVG/CSV/BOM/validation exports, keydown dedupe, and DOM safety', () => {
    const fs = require('fs');
    const path = require('path');
    const { PIDStudioUI } = require('../src/ui/pid_studio_ui');

    const uiSrc = fs.readFileSync(path.join(__dirname, '../src/ui/pid_studio_ui.js'), 'utf8');
    for (const pat of [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /\.insertAdjacentHTML\s*\(/, /document\.write\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/]) {
      assert.strictEqual(pat.test(uiSrc), false, `pid_studio_ui.js must not match forbidden pattern ${pat}`);
    }

    const prevDoc = global.document;
    const prevWin = global.window;
    const prevDOMParser = global.DOMParser;
    const prevBlob = global.Blob;
    const prevURL = global.URL;
    try {
      const byId = new Map();
      const winListeners = new Map();
      class FakeEl {
        constructor(tag, id = '') {
          this.tagName = tag.toUpperCase();
          this.id = id;
          this.children = [];
          this.style = {};
          this.attributes = new Map();
          this.listeners = new Map();
          this.textContent = '';
          this.className = '';
          this.disabled = false;
          this.value = '';
          this.clientWidth = 800;
          this.classList = {
            _s: new Set(),
            add: (c) => this.classList._s.add(c),
            remove: (c) => this.classList._s.delete(c),
            toggle: (c, f) => (f ? this.classList._s.add(c) : this.classList._s.delete(c)),
            contains: (c) => this.classList._s.has(c)
          };
        }
        get firstChild() { return this.children[0] || null; }
        append(...nodes) { this.children.push(...nodes); }
        appendChild(node) { this.children.push(node); return node; }
        replaceChildren(...nodes) { this.children = [...nodes]; }
        remove() {}
        click() {
          for (const fn of this.listeners.get('click') || []) fn({ preventDefault() {} });
        }
        setAttribute(k, v) { this.attributes.set(k, String(v)); }
        getAttribute(k) { return this.attributes.get(k) || null; }
        removeAttribute(k) { this.attributes.delete(k); }
        addEventListener(t, fn) {
          if (!this.listeners.has(t)) this.listeners.set(t, []);
          this.listeners.get(t).push(fn);
        }
        removeEventListener(t, fn) {
          this.listeners.set(t, (this.listeners.get(t) || []).filter((f) => f !== fn));
        }
        getBoundingClientRect() { return { width: 800, height: 600 }; }
      }
      const downloads = [];
      global.Blob = class Blob {
        constructor(parts, opts) {
          this.content = parts.join('');
          this.type = opts && opts.type;
        }
      };
      global.URL = {
        createObjectURL: (blob) => {
          downloads.push(blob);
          return 'blob:test-' + downloads.length;
        },
        revokeObjectURL: () => {}
      };
      global.DOMParser = class DOMParser {
        parseFromString(str) {
          const svg = new FakeEl('svg');
          svg.nodeName = 'svg';
          svg._raw = str;
          svg.getAttribute = (k) => (k === 'viewBox' ? '0 0 1189 841' : null);
          return { documentElement: svg, querySelector: () => null };
        }
      };
      global.document = {
        body: new FakeEl('body'),
        createElement: (tag) => {
          const el = new FakeEl(tag);
          if (tag === 'a') {
            Object.defineProperty(el, 'download', {
              set(v) { el._downloadName = v; downloads[downloads.length - 1] && (downloads[downloads.length - 1].filename = v); },
              get() { return el._downloadName; }
            });
          }
          return el;
        },
        getElementById: (id) => byId.get(id) || null,
        addEventListener: () => {},
        removeEventListener: () => {}
      };
      global.window = {
        print: () => {},
        addEventListener: (t, fn) => {
          if (!winListeners.has(t)) winListeners.set(t, []);
          winListeners.get(t).push(fn);
        },
        removeEventListener: (t, fn) => {
          winListeners.set(t, (winListeners.get(t) || []).filter((f) => f !== fn));
        }
      };

      const containerEl = new FakeEl('div', 'pid-studio');
      byId.set('pid-studio', containerEl);
      assert.strictEqual(new PIDStudioUI(containerEl).container, containerEl);
      assert.strictEqual(new PIDStudioUI('pid-studio').container, containerEl);

      const ui = new PIDStudioUI('#pid-studio');
      assert.strictEqual(ui.container, containerEl);
      ui.render();
      assert.strictEqual((winListeners.get('keydown') || []).length, 1);
      ui.render();
      assert.strictEqual((winListeners.get('keydown') || []).length, 1, 're-render must deduplicate keydown handler');

      ui._applyResult({
        success: true,
        sheets: [{ sheetNumber: 1, format: 'A0', widthMm: 1189, heightMm: 841, scale: '1:50', svg: '<svg viewBox="0 0 1189 841"></svg>' }],
        schedule: {
          equipment: [{ tag: 'V-101', type: 'separator', description: 'Inlet Separator' }],
          lines: [{ lineNumber: 'L-1001-8-CS-150-A1F', sizeIn: 8, service: 'Gas', class: '150', from: { tag: 'V-101', nozzle: 'N1' }, to: { tag: 'E-101', nozzle: 'S1' } }],
          instruments: [{ tag: 'PT-101', firstLetter: 'P', description: 'Pressure Transmitter' }],
          valves: [{ tag: 'PV-101', type: 'control', actuator: 'diaphragm' }, { tag: 'PSV-101', type: 'psv', setPressureBarg: 18 }],
          controlLoops: [{ loopTag: 'PIC-101', sensorTag: 'PT-101', controllerTag: 'PIC-101', finalElementTag: 'PV-101', type: 'feedback' }]
        },
        validation: { errors: [], warnings: ['Check flare tie-in'] }
      });

      assert.ok(ui.svgNode, 'SVG preview node must be parsed into host');
      assert.strictEqual(ui.elements.btnDownloadSvg.disabled, false);
      assert.strictEqual(ui.elements.btnDownloadCsv.disabled, false);
      assert.strictEqual(ui.elements.btnDownloadBom.disabled, false);
      assert.strictEqual(ui.elements.btnDownloadTxt.disabled, false);

      ui.downloadSvg();
      ui.downloadCsv();
      ui.downloadBomTxt();
      ui.downloadValidationTxt();
      assert.strictEqual(downloads.length, 4);
      assert.ok(downloads[0].content.includes('<svg'), 'SVG export must contain SVG markup');
      assert.ok(downloads[1].content.includes('L-1001-8-CS-150-A1F'), 'CSV export must include line number');
      assert.ok(downloads[2].content.includes('[EQUIPMENT]') && downloads[2].content.includes('Set Pressure (barg): 18'), 'Text BOM must include equipment and PSV set pressure');
      assert.ok(downloads[3].content.includes('Check flare tie-in'), 'Validation TXT export must include warning');

      // FIP-29: studio drag/delete/selector helpers must work without a live DOM.
      const uiHelpers = Object.create(PIDStudioUI.prototype);
      const eHoriz = uiHelpers._pipeElbowVertex([100, 50], [100, 90], [160, 50]);
      assert.ok(eHoriz, 'dragged 2-pt horizontal pipe must gain an elbow');
      assert.deepStrictEqual(eHoriz, [100, 50], 'horizontal run elbows at the dragged end x, fixed end y');
      const eVert = uiHelpers._pipeElbowVertex([160, 50], [220, 50], [160, 90]);
      assert.deepStrictEqual(eVert, [160, 50], 'vertical run elbows at the fixed end x, dragged end y');
      assert.strictEqual(uiHelpers._pipeElbowVertex([100, 50], [220, 50], [160, 50]), null, 'still-aligned 2-pt pipe needs no elbow');

      const schedLines = [{ lineNumber: 'L-9', from: { tag: 'E-102', nozzle: 'N1' }, to: { tag: 'E-103', nozzle: 'N1' } }];
      const pipePtsAttr = { v: '100,50 160,50' };
      const pipeEl = {
        nodeName: 'polyline',
        getAttribute: (k) => (k === 'data-line-number' ? 'L-9' : k === 'points' ? pipePtsAttr.v : null),
        setAttribute: (k, v) => {
          if (k === 'points') pipePtsAttr.v = v;
        }
      };
      uiHelpers.svgNode = { querySelectorAll: () => [pipeEl] };
      uiHelpers.currentData = { lines: schedLines };
      uiHelpers._updateConnectedPipesForMove('E-102', 0, 40);
      const elPts = pipePtsAttr.v.trim().split(/\s+/).map((p) => p.split(',').map(Number));
      assert.strictEqual(elPts.length, 3, '2-pt polyline must gain an elbow vertex when one end drags');
      for (let i = 0; i < elPts.length - 1; i++) {
        const ax = Math.abs(elPts[i][0] - elPts[i + 1][0]) <= 0.5;
        const ay = Math.abs(elPts[i][1] - elPts[i + 1][1]) <= 0.5;
        assert.ok(ax || ay, `dragged 2-pt pipe segment ${i} must stay H/V`);
      }

      const prevWinUI = global.window;
      try {
        global.window = { CSS: { escape: (s) => `<${s}>` } };
        assert.strictEqual(uiHelpers._cssEscapeTag('V-101'), '<V-101>', 'prefers window.CSS.escape when present');
        global.window = {};
        assert.strictEqual(uiHelpers._cssEscapeTag('V-101'), 'V-101', 'sanitizes to selector-safe subset without CSS.escape');
        assert.strictEqual(uiHelpers._cssEscapeTag('a"b]'), 'ab', 'quotes/brackets cannot break the attribute selector');
      } finally {
        global.window = prevWinUI;
      }

      const delSel = [];
      const casSched = {
        equipment: [{ tag: 'V-101', x: 0, y: 0 }, { tag: 'E-102', x: 5, y: 5 }],
        valves: [{ tag: 'PV-101' }, { tag: 'PV-201' }],
        instruments: [
          { tag: 'PT-101', connectedTo: { tag: 'V-101', nozzle: 'N1' } },
          { tag: 'PT-201', connectedTo: { tag: 'E-102', nozzle: 'N1' } }
        ],
        lines: [
          { lineNumber: 'L-1', from: { tag: 'V-101', nozzle: 'N1' }, to: { tag: 'E-102', nozzle: 'N1' } },
          { lineNumber: 'L-2', from: { tag: 'E-102', nozzle: 'N2' }, to: { tag: 'E-103', nozzle: 'N1' } }
        ],
        controlLoops: [
          { loopTag: 'PIC-101', sensorTag: 'PT-101', controllerTag: 'PIC-101', finalElementTag: 'PV-101' },
          { loopTag: 'PIC-201', sensorTag: 'PT-201', controllerTag: 'PIC-201', finalElementTag: 'PV-201' }
        ]
      };
      const casUi = Object.create(PIDStudioUI.prototype);
      casUi.selectedItem = null;
      casUi._pipeConnectStart = null;
      casUi.svgNode = {
        querySelectorAll: (sel) => {
          delSel.push(sel);
          return { forEach: () => {} };
        },
        querySelector: () => null
      };
      casUi.currentData = casSched;
      assert.strictEqual(casUi._deleteSelectedElement('V-101'), true, 'delete must succeed');
      assert.deepStrictEqual(casSched.equipment.map((x) => x.tag), ['E-102'], 'only the deleted equipment is removed');
      assert.deepStrictEqual(
        casSched.instruments.map((x) => x.tag),
        ['PT-201'],
        'instrument connected to the deleted equipment must cascade-delete'
      );
      assert.deepStrictEqual(
        casSched.lines.map((x) => x.lineNumber),
        ['L-2'],
        'line referencing the deleted equipment must cascade-delete'
      );
      assert.deepStrictEqual(
        casSched.controlLoops.map((x) => x.loopTag),
        ['PIC-201'],
        'control loop on a cascaded instrument must cascade-delete'
      );
      assert.deepStrictEqual(casSched.valves.map((x) => x.tag), ['PV-101', 'PV-201'], 'valves are not cascade targets');
      assert.ok(delSel.some((s) => s.includes('[data-tag="V-101"]')), 'svg cleanup must query the deleted tag');
      assert.ok(
        delSel.some((s) => s.includes('[data-line-number="L-1"]')),
        'svg cleanup must also remove cascaded line nodes'
      );

      // FIP-29: every tag interpolated into a [data-…]/[id=…] selector must go
      // through _cssEscapeTag (or the pre-escaped escVal), never raw.
      for (const srcLine of uiSrc.split('\n')) {
        if (!srcLine.includes('[data-') && !srcLine.includes('[id=')) continue;
        if (!srcLine.includes('${')) continue;
        // Skip comment/doc lines that merely illustrate a selector shape.
        const trimmedLine = srcLine.trim();
        if (trimmedLine.startsWith('*') || trimmedLine.startsWith('//')) continue;
        for (const m of srcLine.matchAll(/\$\{([^}]+)\}/g)) {
          const expr = m[1].trim();
          assert.ok(
            expr === 'escVal' || expr.startsWith('this._cssEscapeTag('),
            `raw tag interpolation in selector line must be escaped: ${trimmedLine}`
          );
        }
      }

      // FIP-29 behavioral: _locateTagInSvg with a quote/backslash tag must not
      // throw a selector SyntaxError (the [data-line-number=…] probe at entry
      // is unguarded) and must query with the sanitized/escaped tag.
      const locUi = Object.create(PIDStudioUI.prototype);
      locUi._highlightScheduleRow = () => {};
      locUi.schedule = { lines: [] };
      locUi.sheets = [];
      locUi.activeSheetIndex = 0;
      locUi.elements = {};
      const capturedSel = [];
      locUi.svgNode = {
        querySelector(sel) {
          capturedSel.push(sel);
          if (sel.includes('a"b') || sel.includes('a\\')) throw new SyntaxError(`fake selector parse failed: ${sel}`);
          return null;
        },
        querySelectorAll(sel) {
          capturedSel.push(sel);
          return [];
        }
      };
      assert.doesNotThrow(() => locUi._locateTagInSvg('a"b\\'), '_locateTagInSvg must not throw on quote/backslash tags');
      assert.ok(capturedSel.length >= 1, '_locateTagInSvg must query the SVG for the tag');
      assert.ok(
        capturedSel.every((s) => !s.includes('a"b')),
        `selectors must not contain the raw quote tag: ${JSON.stringify(capturedSel)}`
      );
      assert.ok(
        capturedSel.some((s) => s.includes('[data-tag="ab"]') || s.includes('[data-line-number="ab"]')),
        `expected sanitized/escaped selector for a"b\\ tag, got ${JSON.stringify(capturedSel)}`
      );

      ui._applyResult({ success: false, sheets: [], schedule: {}, validation: { errors: ['Invalid nozzle spec'], warnings: [] } });
      assert.ok(ui.elements.status.textContent.includes('Invalid nozzle spec'), 'Failed result must display error status');

      ui.destroy();
      assert.strictEqual((winListeners.get('keydown') || []).length, 0, 'destroy() must remove keydown listener');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
      global.DOMParser = prevDOMParser;
      global.Blob = prevBlob;
      global.URL = prevURL;
    }
  });

  console.log(`  P&ID engine checks: ${passed}/${total} passed`);
  return { total, passed, failed };
}

module.exports = { runPIDEngineTests };

if (require.main === module) {
  const stats = runPIDEngineTests();
  if (stats.failed > 0) process.exit(1);
}
