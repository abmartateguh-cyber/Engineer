'use strict';

/**
 * P&ID Routing Orthogonality, Bridge Loops, and Nozzle Attachment Verification Suite
 * Verifies that:
 * 1. 100% of line start points attach to the source equipment nozzle within <= 1e-3 mm.
 * 2. 100% of line end points attach to the destination equipment nozzle within <= 1e-3 mm.
 * 3. 100% of straight line segments (in both <polyline> and <path> elements) are strictly
 *    orthogonal (axis-aligned: purely horizontal or purely vertical) and non-zero length.
 * 4. Minor crossing lines emit <path> elements with valid ISA-5.1 semicircular bridge arcs
 *    (A 3 3 0 0 1) whose chords are axis-aligned 6 mm spans.
 * 5. Zero obstacle collisions and zero unresolved lines occur at both result and sheet levels.
 * 6. Zero duplicate consecutive vertices exist.
 * 7. FIP-12: off-page lead paths are collision-checked against sheet obstacles —
 *    result- and sheet-level leadCollisionCount are present (not undefined) and 0
 *    on these fixtures, with leadCollisionFindings listing every hit.
 */

const assert = require('assert');
const { PIDEngine } = require('../src/core/plant/pid_engine');

const TOLERANCE_MM = 1e-3;
const BRIDGE_DIAMETER_MM = 6;

console.log('================================================================');
console.log('       TESTING P&ID ROUTING ORTHOGONALITY & NOZZLE ATTACHMENT    ');
console.log('================================================================\n');

/**
 * Parse an SVG <path d="..."> emitted by PIDEngine for lines with bridge loops.
 * Returns { vertices, straightSegments, bridgeArcs }.
 */
function parseLinePathData(dStr, contextLabel) {
  const tokens = [...dStr.matchAll(/([MLA])\s*([^MLA]+)/gi)];
  assert.ok(tokens.length >= 2, `${contextLabel}: <path> must contain at least M and L commands`);
  assert.strictEqual(tokens[0][1].toUpperCase(), 'M', `${contextLabel}: <path> must start with M command`);

  const parsePair = (str) => {
    const nums = str
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    assert.strictEqual(nums.length, 2, `${contextLabel}: expected x,y coordinate pair in "${str}"`);
    assert.ok(
      Number.isFinite(nums[0]) && Number.isFinite(nums[1]),
      `${contextLabel}: non-finite coordinate in "${str}"`
    );
    return [nums[0], nums[1]];
  };

  let curPt = parsePair(tokens[0][2]);
  const vertices = [curPt];
  const straightSegments = [];
  const bridgeArcs = [];

  for (let i = 1; i < tokens.length; i++) {
    const cmd = tokens[i][1].toUpperCase();
    const body = tokens[i][2].trim();
    if (cmd === 'L') {
      const nextPt = parsePair(body);
      straightSegments.push([curPt, nextPt]);
      vertices.push(nextPt);
      curPt = nextPt;
    } else if (cmd === 'A') {
      const nums = body.split(/[\s,]+/).map(Number);
      assert.strictEqual(nums.length, 7, `${contextLabel}: expected 7 numeric parameters in arc command "A ${body}"`);
      const [rx, ry, xAxisRot, largeArc, sweep, x, y] = nums;
      const nextPt = [x, y];
      bridgeArcs.push({
        from: curPt,
        to: nextPt,
        rx,
        ry,
        xAxisRot,
        largeArc,
        sweep
      });
      vertices.push(nextPt);
      curPt = nextPt;
    } else {
      assert.fail(`${contextLabel}: unexpected SVG path command "${cmd}"`);
    }
  }

  return { vertices, straightSegments, bridgeArcs };
}

/**
 * Extract rendered line geometry (<polyline> or <path>) for a given lineNumber from a sheet SVG.
 */
function extractRenderedLineFromSheet(svg, lineNumber) {
  const escNum = lineNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const polyRe = new RegExp(
    `<polyline[^>]*data-line-number="${escNum}"[^>]*points="([^"]+)"|<polyline[^>]*points="([^"]+)"[^>]*data-line-number="${escNum}"`,
    'i'
  );
  const polyMatch = svg.match(polyRe);
  if (polyMatch) {
    const pointsStr = polyMatch[1] || polyMatch[2];
    const pts = pointsStr
      .trim()
      .split(/\s+/)
      .map((pt) => pt.split(',').map(Number));
    const straightSegments = [];
    for (let i = 0; i < pts.length - 1; i++) {
      straightSegments.push([pts[i], pts[i + 1]]);
    }
    return { elementType: 'polyline', vertices: pts, straightSegments, bridgeArcs: [], rawD: null };
  }

  const pathRe = new RegExp(
    `<path[^>]*data-line-number="${escNum}"[^>]*\\bd="([^"]+)"|<path[^>]*\\bd="([^"]+)"[^>]*data-line-number="${escNum}"`,
    'i'
  );
  const pathMatch = svg.match(pathRe);
  if (pathMatch) {
    const dStr = pathMatch[1] || pathMatch[2];
    const parsed = parseLinePathData(dStr, `Line ${lineNumber}`);
    return {
      elementType: 'path',
      vertices: parsed.vertices,
      straightSegments: parsed.straightSegments,
      bridgeArcs: parsed.bridgeArcs,
      rawD: dStr
    };
  }

  return null;
}

function assertOrthogonalSegments(segments, contextLabel) {
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    count++;
    const [p1, p2] = segments[i];
    const dx = Math.abs(p2[0] - p1[0]);
    const dy = Math.abs(p2[1] - p1[1]);
    const isHorizontal = dy <= TOLERANCE_MM;
    const isVertical = dx <= TOLERANCE_MM;
    assert.ok(
      isHorizontal || isVertical,
      `${contextLabel} segment ${i} ([${p1}] -> [${p2}]) must be strictly orthogonal (dx=${dx}, dy=${dy})`
    );
    const len = Math.hypot(dx, dy);
    assert.ok(len > TOLERANCE_MM, `${contextLabel} segment ${i} ([${p1}] -> [${p2}]) must not be zero length`);
  }
  return count;
}

function assertNoDuplicateConsecutiveVertices(pts, contextLabel) {
  for (let i = 0; i < pts.length - 1; i++) {
    const dist = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    assert.ok(
      dist > TOLERANCE_MM,
      `${contextLabel}: duplicate consecutive vertex at index ${i} ([${pts[i]}] -> [${pts[i + 1]}])`
    );
  }
}

function assertValidBridgeArcs(bridgeArcs, rawD, contextLabel) {
  assert.ok(bridgeArcs.length > 0, `${contextLabel}: <path> element must contain at least one bridge arc`);
  assert.ok(rawD.includes('A 3 3 0 0 1'), `${contextLabel}: <path> must contain ISA-5.1 "A 3 3 0 0 1" bridge arc`);
  for (let i = 0; i < bridgeArcs.length; i++) {
    const arc = bridgeArcs[i];
    assert.strictEqual(arc.rx, 3, `${contextLabel} arc ${i}: rx must be 3 mm`);
    assert.strictEqual(arc.ry, 3, `${contextLabel} arc ${i}: ry must be 3 mm`);
    assert.strictEqual(arc.xAxisRot, 0, `${contextLabel} arc ${i}: xAxisRot must be 0`);
    assert.strictEqual(arc.largeArc, 0, `${contextLabel} arc ${i}: largeArc flag must be 0`);
    assert.strictEqual(arc.sweep, 1, `${contextLabel} arc ${i}: sweep flag must be 1`);
    const dx = Math.abs(arc.to[0] - arc.from[0]);
    const dy = Math.abs(arc.to[1] - arc.from[1]);
    const isHorizChord = dy <= TOLERANCE_MM && Math.abs(dx - BRIDGE_DIAMETER_MM) <= TOLERANCE_MM;
    const isVertChord = dx <= TOLERANCE_MM && Math.abs(dy - BRIDGE_DIAMETER_MM) <= TOLERANCE_MM;
    assert.ok(
      isHorizChord || isVertChord,
      `${contextLabel} arc ${i}: bridge chord ([${arc.from}] -> [${arc.to}]) must be axis-aligned with 6 mm span (dx=${dx}, dy=${dy})`
    );
  }
}

function runOrthogonalityTests() {
  const templates = [
    { name: 'Oil & Gas Production Template', config: PIDEngine.oilGasProductionTemplate() },
    { name: 'LNG Plant Template', config: PIDEngine.lngPlantTemplate() }
  ];

  let totalLinesTested = 0;
  let totalSvgLinesTested = 0;
  let totalPathLinesWithBridges = 0;
  let totalBridgeArcsVerified = 0;
  let totalSegmentsTested = 0;

  let totalSecondaryPathsTested = 0;

  for (const { name, config } of templates) {
    console.log(`[Test Suite] Evaluating: ${name}...`);
    const engine = new PIDEngine();
    const result = engine.createPID(config);

    assert.strictEqual(result.success, true, `${name} must generate successfully`);
    assert.ok(Array.isArray(result.sheets) && result.sheets.length > 0, 'Sheets array must be non-empty');
    assert.ok(result.layout && result.layout.eqByTag instanceof Map, 'result.layout.eqByTag must be present');

    // Verify zero obstacle collisions and zero unresolved lines at result level
    assert.ok(result.routingReport, `${name} must expose result.routingReport`);
    assert.strictEqual(
      result.routingReport.obstacleCollisionCount,
      0,
      `${name}: result.routingReport.obstacleCollisionCount must be 0 (got ${result.routingReport.obstacleCollisionCount})`
    );
    assert.strictEqual(
      result.routingReport.unresolvedLineCount,
      0,
      `${name}: result.routingReport.unresolvedLineCount must be 0 (got ${result.routingReport.unresolvedLineCount})`
    );
    assert.strictEqual(
      result.routingReport.skippedBridgeCount,
      0,
      `${name}: result.routingReport.skippedBridgeCount must be 0 (got ${result.routingReport.skippedBridgeCount})`
    );
    // FIP-12 PID-1: leadCollisionCount must be a measured number (strictEqual to
    // 0 also fails if the field is undefined / never counted).
    assert.strictEqual(
      result.routingReport.leadCollisionCount,
      0,
      `${name}: result.routingReport.leadCollisionCount must be 0 on the standard fixture (got ${result.routingReport.leadCollisionCount})`
    );
    assert.strictEqual(
      result.layout.routingStats.unresolvedCollisions,
      0,
      `${name}: layout.routingStats.unresolvedCollisions must be 0`
    );

    // Verify sheet-level obstacle collision and bridge reports
    for (const sheet of result.sheets) {
      assert.strictEqual(
        sheet.obstacleCollisionCount,
        0,
        `${name} Sheet ${sheet.sheetNumber}: obstacleCollisionCount must be 0`
      );
      assert.strictEqual(
        sheet.unresolvedLineCount,
        0,
        `${name} Sheet ${sheet.sheetNumber}: unresolvedLineCount must be 0`
      );
      assert.ok(sheet.routingReport, `${name} Sheet ${sheet.sheetNumber}: sheet.routingReport must be defined`);
      assert.strictEqual(sheet.routingReport.obstacleCollisionCount, 0);
      assert.strictEqual(sheet.routingReport.unresolvedLineCount, 0);
      assert.strictEqual(
        sheet.routingReport.skippedBridgeCount,
        0,
        `${name} Sheet ${sheet.sheetNumber}: skippedBridgeCount must be 0`
      );
      // FIP-12: per-sheet lead collisions (cross-area off-page leads) counted, not dropped.
      assert.strictEqual(
        sheet.leadCollisionCount,
        0,
        `${name} Sheet ${sheet.sheetNumber}: leadCollisionCount must be 0 on the standard fixture (got ${sheet.leadCollisionCount})`
      );
      assert.strictEqual(sheet.routingReport.leadCollisionCount, 0);
      assert.ok(
        Array.isArray(sheet.routingReport.leadCollisionFindings),
        `${name} Sheet ${sheet.sheetNumber}: leadCollisionFindings must be listed`
      );
      assert.strictEqual(
        sheet.routingReport.leadCollisionFindings.length,
        sheet.routingReport.leadCollisionCount,
        `${name} Sheet ${sheet.sheetNumber}: every lead collision must appear in leadCollisionFindings`
      );
    }

    const eqByTag = result.layout.eqByTag;
    const lineLayoutByNumber = new Map(result.layout.lineLayouts.map((l) => [l.config.lineNumber, l]));

    let templateBridgePaths = 0;

    // Check every line from config
    for (const line of config.lines) {
      totalLinesTested++;
      const fromEq = eqByTag.get(line.from && line.from.tag);
      const toEq = eqByTag.get(line.to && line.to.tag);
      assert.ok(fromEq, `${name}: line ${line.lineNumber} source equipment "${line.from && line.from.tag}" must exist`);
      assert.ok(toEq, `${name}: line ${line.lineNumber} target equipment "${line.to && line.to.tag}" must exist`);

      const fromNozzlePt = fromEq.worldNozzles[line.from.nozzle];
      const toNozzlePt = toEq.worldNozzles[line.to.nozzle];
      assert.ok(
        Array.isArray(fromNozzlePt) && fromNozzlePt.length === 2,
        `${name}: line ${line.lineNumber} source nozzle ${fromEq.tag}:${line.from.nozzle} must have worldNozzles coordinates`
      );
      assert.ok(
        Array.isArray(toNozzlePt) && toNozzlePt.length === 2,
        `${name}: line ${line.lineNumber} target nozzle ${toEq.tag}:${line.to.nozzle} must have worldNozzles coordinates`
      );

      // 1. Verify layout-level routed path for every line (intra-area and cross-area)
      const lineLayout = lineLayoutByNumber.get(line.lineNumber);
      assert.ok(lineLayout, `${name}: line ${line.lineNumber} must be present in result.layout.lineLayouts`);
      const layoutPts = lineLayout.path;
      assert.ok(layoutPts.length >= 2, `Line ${line.lineNumber} layout path must have at least 2 points`);
      assertNoDuplicateConsecutiveVertices(layoutPts, `${name} layout line ${line.lineNumber}`);

      const layoutStartErr = Math.hypot(layoutPts[0][0] - fromNozzlePt[0], layoutPts[0][1] - fromNozzlePt[1]);
      const layoutEndErr = Math.hypot(
        layoutPts[layoutPts.length - 1][0] - toNozzlePt[0],
        layoutPts[layoutPts.length - 1][1] - toNozzlePt[1]
      );
      assert.ok(
        layoutStartErr <= TOLERANCE_MM,
        `${name} line ${line.lineNumber}: start [${layoutPts[0]}] must match ${fromEq.tag}:${line.from.nozzle} [${fromNozzlePt}] within ${TOLERANCE_MM} mm (err=${layoutStartErr})`
      );
      assert.ok(
        layoutEndErr <= TOLERANCE_MM,
        `${name} line ${line.lineNumber}: end [${layoutPts[layoutPts.length - 1]}] must match ${toEq.tag}:${line.to.nozzle} [${toNozzlePt}] within ${TOLERANCE_MM} mm (err=${layoutEndErr})`
      );

      const layoutSegs = [];
      for (let i = 0; i < layoutPts.length - 1; i++) {
        layoutSegs.push([layoutPts[i], layoutPts[i + 1]]);
      }
      totalSegmentsTested += assertOrthogonalSegments(layoutSegs, `${name} layout line ${line.lineNumber}`);
      const firstStubLen = Math.hypot(
        layoutSegs[0][1][0] - layoutSegs[0][0][0],
        layoutSegs[0][1][1] - layoutSegs[0][0][1]
      );
      const lastSeg = layoutSegs[layoutSegs.length - 1];
      const lastStubLen = Math.hypot(lastSeg[1][0] - lastSeg[0][0], lastSeg[1][1] - lastSeg[0][1]);
      assert.ok(
        firstStubLen >= 14 - 0.05,
        `${name} line ${line.lineNumber}: start nozzle stub (${firstStubLen.toFixed(2)} mm) must be >= 14 mm`
      );
      assert.ok(
        lastStubLen >= 14 - 0.05,
        `${name} line ${line.lineNumber}: end nozzle stub (${lastStubLen.toFixed(2)} mm) must be >= 14 mm`
      );

      // 2. If intra-area, verify rendered SVG element (<polyline> or <path>) on sheet
      const isIntraArea = fromEq.area === toEq.area;
      let rendered = null;
      for (const sheet of result.sheets) {
        rendered = extractRenderedLineFromSheet(sheet.svg, line.lineNumber);
        if (rendered) break;
      }

      if (isIntraArea) {
        assert.ok(
          rendered,
          `${name}: intra-area line ${line.lineNumber} (${fromEq.area}) must be rendered as <polyline> or <path> on its sheet`
        );
        totalSvgLinesTested++;
        const pts = rendered.vertices;
        assert.ok(pts.length >= 2, `Rendered line ${line.lineNumber} must have at least 2 vertices`);
        assertNoDuplicateConsecutiveVertices(pts, `${name} SVG line ${line.lineNumber}`);

        const startErr = Math.hypot(pts[0][0] - fromNozzlePt[0], pts[0][1] - fromNozzlePt[1]);
        const endErr = Math.hypot(pts[pts.length - 1][0] - toNozzlePt[0], pts[pts.length - 1][1] - toNozzlePt[1]);
        assert.ok(
          startErr <= TOLERANCE_MM,
          `${name} SVG line ${line.lineNumber}: pts[0]=[${pts[0]}] must attach to ${fromEq.tag}:${line.from.nozzle}=[${fromNozzlePt}] within ${TOLERANCE_MM} mm (err=${startErr})`
        );
        assert.ok(
          endErr <= TOLERANCE_MM,
          `${name} SVG line ${line.lineNumber}: pts[last]=[${pts[pts.length - 1]}] must attach to ${toEq.tag}:${line.to.nozzle}=[${toNozzlePt}] within ${TOLERANCE_MM} mm (err=${endErr})`
        );

        totalSegmentsTested += assertOrthogonalSegments(
          rendered.straightSegments,
          `${name} SVG ${rendered.elementType} ${line.lineNumber}`
        );

        if (rendered.elementType === 'path') {
          templateBridgePaths++;
          totalPathLinesWithBridges++;
          assertValidBridgeArcs(rendered.bridgeArcs, rendered.rawD, `${name} SVG path ${line.lineNumber}`);
          totalBridgeArcsVerified += rendered.bridgeArcs.length;
        }
      } else {
        // Cross-area line must be registered in connectorRegistry
        const conn = result.connectorRegistry.find((c) => c.lineNumber === line.lineNumber);
        assert.ok(conn, `${name}: cross-area line ${line.lineNumber} must be in connectorRegistry`);
      }
    }

    assert.ok(
      templateBridgePaths > 0,
      `${name}: expected at least one minor crossing line rendered as <path> with ISA-5.1 bridge loops`
    );

    // Also verify 100% of ALL <polyline>, <path data-line-number="...">, secondary lead/impulse/signal paths, and zero un-bridged crossings
    for (const sheet of result.sheets) {
      const sheetSegs = [];
      const allPolys = [...sheet.svg.matchAll(/<polyline[^>]+points="([^"]+)"/g)];
      for (let polyIdx = 0; polyIdx < allPolys.length; polyIdx++) {
        const m = allPolys[polyIdx];
        const polyPts = m[1]
          .trim()
          .split(/\s+/)
          .map((pt) => pt.split(',').map(Number));
        assertNoDuplicateConsecutiveVertices(polyPts, `Sheet ${sheet.sheetNumber} polyline`);
        const segs = [];
        for (let i = 0; i < polyPts.length - 1; i++) {
          segs.push([polyPts[i], polyPts[i + 1]]);
          sheetSegs.push({ p1: polyPts[i], p2: polyPts[i + 1], owner: `poly:${polyIdx}` });
        }
        assertOrthogonalSegments(segs, `Sheet ${sheet.sheetNumber} polyline`);
      }

      const allLinePaths = [
        ...sheet.svg.matchAll(
          /<path[^>]*data-line-number="([^"]+)"[^>]*\bd="([^"]+)"|<path[^>]*\bd="([^"]+)"[^>]*data-line-number="([^"]+)"/g
        )
      ];
      for (const m of allLinePaths) {
        const lnNum = m[1] || m[4];
        const dStr = m[2] || m[3];
        const parsed = parseLinePathData(dStr, `Sheet ${sheet.sheetNumber} path ${lnNum}`);
        assertNoDuplicateConsecutiveVertices(parsed.vertices, `Sheet ${sheet.sheetNumber} path ${lnNum}`);
        assertOrthogonalSegments(parsed.straightSegments, `Sheet ${sheet.sheetNumber} path ${lnNum}`);
        assertValidBridgeArcs(parsed.bridgeArcs, dStr, `Sheet ${sheet.sheetNumber} path ${lnNum}`);
        for (const [p1, p2] of parsed.straightSegments) {
          sheetSegs.push({ p1, p2, owner: `path:${lnNum}` });
        }
      }

      const secondaryPaths = [
        ...sheet.svg.matchAll(/<path[^>]*class="(pid-(?:offpage-lead|impulse-line|signal-line))"[^>]*>/g)
      ];
      for (let spIdx = 0; spIdx < secondaryPaths.length; spIdx++) {
        const tagText = secondaryPaths[spIdx][0];
        const cls = secondaryPaths[spIdx][1];
        const dm = tagText.match(/\bd="([^"]+)"/);
        assert.ok(dm, `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}] must have d attribute`);
        const parsed = parseLinePathData(dm[1], `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}]`);
        if (cls === 'pid-offpage-lead') {
          if (parsed.bridgeArcs.length > 0) {
            assertValidBridgeArcs(parsed.bridgeArcs, dm[1], `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}]`);
          }
        } else {
          assert.strictEqual(
            parsed.bridgeArcs.length,
            0,
            `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}] must use straight orthogonal M/L segments`
          );
        }
        assertNoDuplicateConsecutiveVertices(parsed.vertices, `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}]`);
        totalSegmentsTested += assertOrthogonalSegments(
          parsed.straightSegments,
          `Sheet ${sheet.sheetNumber} ${cls}[${spIdx}]`
        );
        totalSecondaryPathsTested++;
        if (cls === 'pid-offpage-lead') {
          for (const [p1, p2] of parsed.straightSegments) {
            sheetSegs.push({ p1, p2, owner: `opc:${spIdx}` });
          }
        }
      }

      // Check zero un-bridged proper orthogonal crossings among sheet process lines + off-page leads
      const horiz = [];
      const vert = [];
      for (const s of sheetSegs) {
        if (Math.abs(s.p1[1] - s.p2[1]) <= 0.05) {
          horiz.push({
            y: (s.p1[1] + s.p2[1]) / 2,
            x1: Math.min(s.p1[0], s.p2[0]),
            x2: Math.max(s.p1[0], s.p2[0]),
            owner: s.owner
          });
        } else if (Math.abs(s.p1[0] - s.p2[0]) <= 0.05) {
          vert.push({
            x: (s.p1[0] + s.p2[0]) / 2,
            y1: Math.min(s.p1[1], s.p2[1]),
            y2: Math.max(s.p1[1], s.p2[1]),
            owner: s.owner
          });
        }
      }
      let unbridged = 0;
      for (const h of horiz) {
        for (const v of vert) {
          if (h.owner === v.owner) continue;
          if (v.x > h.x1 + 0.5 && v.x < h.x2 - 0.5 && h.y > v.y1 + 0.5 && h.y < v.y2 - 0.5) {
            unbridged++;
          }
        }
      }
      assert.strictEqual(
        unbridged,
        0,
        `${name} Sheet ${sheet.sheetNumber}: found ${unbridged} un-bridged proper line crossing(s)`
      );
    }

    console.log(
      `  ✓ PASSED: ${name} — ${config.lines.length} lines attached (<= 1e-3 mm), ${templateBridgePaths} bridge-loop <path> lines, 0 un-bridged crossings, 0 obstacle collisions, leadCollisionCount=${result.routingReport.leadCollisionCount}`
    );
  }

  console.log(`\n================================================================`);
  console.log(`  TOTAL LINES CHECKED: ${totalLinesTested} (${totalSvgLinesTested} intra-area SVG lines)`);
  console.log(
    `  TOTAL BRIDGE-LOOP <path> LINES: ${totalPathLinesWithBridges} (${totalBridgeArcsVerified} ISA-5.1 arcs)`
  );
  console.log(`  TOTAL SECONDARY PATHS VERIFIED: ${totalSecondaryPathsTested} (off-page leads, impulse, signal)`);
  console.log(`  TOTAL SEGMENTS VERIFIED ORTHOGONAL: ${totalSegmentsTested}`);
  console.log(`  STATUS: ZERO FLOATING LINES, ZERO COLLISIONS, 100% STRICT ISA-5.1 ORTHOGONALITY`);
  console.log(`================================================================\n`);
}

runOrthogonalityTests();
