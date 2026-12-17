'use strict';

// claims:evidence:ISA-5.1

/**
 * 7.0 MWe LNG Regasification & CCPP P&ID package audit.
 *
 * Runs the repo pid_qa.js gate logic (orthogonality, XML integrity, nozzle
 * anchoring, crossings, detached symbols, bubble/pill/text overlap) PLUS extra
 * visual-perfection gates over the 7.0 MWe sheets:
 *   E1 equipment-vs-equipment body overlap
 *   E2 pipe-vs-plot-text overlap
 *   E3 plot-text-vs-equipment overlap
 *   E4 universal orthogonality (every <line>, unclassed <path>, <polygon>,
 *       transformed <rect> in the plot area — no diagonal drafting geometry)
 *   E5 pipe segments passing through non-endpoint equipment bodies
 *
 * Collect-all semantics: every defect on every sheet is reported in one run.
 * Exit 0 (PERFECT) only when zero defects are found.
 */

const { LngCcpp33MwEngine } = require('../src/core/plant/plant_engineering_master_api');
const QA = require('./pid_qa');

const EPS = QA.EPS;
const defects = [];
const note = (sheet, kind, msg) => defects.push({ sheet, kind, msg });

// Run a QA helper that may call fail() (console.error + process.exit) and
// capture each failure as a collected defect instead of aborting.
function guardCall(sheet, kind, fn) {
  const realErr = console.error;
  const realExit = process.exit;
  const msgs = [];
  console.error = (m) => msgs.push(String(m));
  process.exit = () => {
    throw new Error('__QA_EXIT__');
  };
  let result;
  try {
    result = fn();
  } catch (e) {
    if (!e || e.message !== '__QA_EXIT__') throw e;
  } finally {
    console.error = realErr;
    process.exit = realExit;
  }
  for (const m of msgs) defects.push({ sheet, kind, msg: m.replace(/^FAIL:\s*/, '') });
  return result;
}

function segRectDist(x1, y1, x2, y2, r) {
  // Minimum distance between segment (x1,y1)-(x2,y2) and rect r; 0 when intersecting.
  if (x1 >= r.x1 && x1 <= r.x2 && y1 >= r.y1 && y1 <= r.y2) return 0;
  if (x2 >= r.x1 && x2 <= r.x2 && y2 >= r.y1 && y2 <= r.y2) return 0;
  const corners = [
    [r.x1, r.y1],
    [r.x2, r.y1],
    [r.x2, r.y2],
    [r.x1, r.y2]
  ];
  let best = Infinity;
  for (const [cx, cy] of corners) best = Math.min(best, QA.ptSegDist(cx, cy, { p1: [x1, y1], p2: [x2, y2] }));
  const edges = [
    [r.x1, r.y1, r.x2, r.y1],
    [r.x2, r.y1, r.x2, r.y2],
    [r.x2, r.y2, r.x1, r.y2],
    [r.x1, r.y2, r.x1, r.y1]
  ];
  for (const [ex1, ey1, ex2, ey2] of edges) {
    const d = segSegDist(x1, y1, x2, y2, ex1, ey1, ex2, ey2);
    if (d < best) best = d;
  }
  // Segment fully inside rect without touching an edge
  if (best === Infinity) return 0;
  const midInside = (x1 + x2) / 2 >= r.x1 && (x1 + x2) / 2 <= r.x2 && (y1 + y2) / 2 >= r.y1 && (y1 + y2) / 2 <= r.y2;
  if (midInside && best > 0) return 0;
  return best;
}

function segSegDist(x1, y1, x2, y2, x3, y3, x4, y4) {
  const denom = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (Math.abs(denom) > 1e-12) {
    const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / denom;
    const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(
    QA.ptSegDist(x1, y1, { p1: [x3, y3], p2: [x4, y4] }),
    QA.ptSegDist(x2, y2, { p1: [x3, y3], p2: [x4, y4] }),
    QA.ptSegDist(x3, y3, { p1: [x1, y1], p2: [x2, y2] }),
    QA.ptSegDist(x4, y4, { p1: [x1, y1], p2: [x2, y2] })
  );
}

function main() {
  const engine = new LngCcpp33MwEngine();
  const result = engine.recalculateWithOverrides({ targetGrossMW: 7 });
  const sheets = result.pidSheets;
  if (!Array.isArray(sheets) || sheets.length !== 6) {
    console.error(`FATAL: expected 6 sheets, got ${sheets ? sheets.length : 0}`);
    process.exit(1);
  }

  for (const s of sheets) {
    const label = `7MW sheet ${s.sheetNumber} (${s.unit})`;
    if (!s.success) note(s.unit, 'generation', 'sheet generation failed');
    const rr = s.routingReport || {};
    for (const k of ['obstacleCollisionCount', 'unresolvedLineCount', 'leadCollisionCount', 'skippedBridgeCount']) {
      if ((rr[k] || 0) !== 0) note(s.unit, 'routing', `${k}=${rr[k]}`);
    }
    if (!s.layout) {
      note(s.unit, 'generation', 'missing layout metadata');
      continue;
    }

    // Gate (b): balanced XML + finite numbers (fail-captured).
    guardCall(s.unit, 'xml', () => QA.checkBalancedXmlAndNumbers(s.svg, label));

    // Gate (a): orthogonality of process polylines, line paths, leads, impulse/signal paths.
    let diagonal = 0;
    for (const seg of QA.allPolylineSegments(s.svg)) {
      for (let i = 0; i < seg.length - 1; i++) {
        if (Math.abs(seg[i + 1][0] - seg[i][0]) > EPS && Math.abs(seg[i + 1][1] - seg[i][1]) > EPS) diagonal++;
      }
    }
    for (const pathObj of QA.allLinePathData(s.svg)) {
      for (const [p1, p2] of pathObj.straightSegs) {
        if (Math.abs(p2[0] - p1[0]) > EPS && Math.abs(p2[1] - p1[1]) > EPS) {
          diagonal++;
          note(s.unit, 'orthogonality', `diagonal segment on line ${pathObj.lineNumber} (${p1.map((v) => v.toFixed(1)).join(',')} -> ${p2.map((v) => v.toFixed(1)).join(',')})`);
        }
      }
    }
    for (const sm of s.svg.matchAll(/<path\b[^>]*\bclass="([^"]*\b(?:pid-offpage-lead|pid-impulse-line|pid-signal-line)\b[^"]*)"[^>]*>/g)) {
      const dm = sm[0].match(/\bd="([^"]+)"/);
      if (!dm) {
        note(s.unit, 'orthogonality', 'secondary path missing d attribute');
        continue;
      }
      const cls = sm[1].trim().split(/\s+/).find((c) => c === 'pid-offpage-lead' || c === 'pid-impulse-line' || c === 'pid-signal-line');
      const parsed = guardCall(s.unit, 'orthogonality', () =>
        QA.parsePathD(dm[1], `${label} ${cls}`, cls === 'pid-offpage-lead')
      );
      if (!parsed) continue;
      for (const [p1, p2] of parsed.straightSegs) {
        if (Math.abs(p2[0] - p1[0]) > EPS && Math.abs(p2[1] - p1[1]) > EPS) {
          diagonal++;
          note(s.unit, 'orthogonality', `diagonal ${cls} segment (${p1.map((v) => v.toFixed(1)).join(',')} -> ${p2.map((v) => v.toFixed(1)).join(',')})`);
        }
      }
    }
    if (diagonal > 0) note(s.unit, 'orthogonality', `${diagonal} diagonal segments violate orthogonality`);

    // Shared primitive collection (detached valves/arrows captured as defects).
    const { plotLeft, plotRight, plotTop, plotBottom } = s.layout;
    const plot = { plotLeft, plotRight, plotTop, plotBottom };
    const prim = guardCall(s.unit, 'drafting', () => QA.collectPlotPrimitives(s.svg, plot, label));
    if (!prim) continue;
    const { pipeSegs, auxSegs, bubbles, textBoxes, pillBoxes, diamondBoxes } = prim;

    // Gate (d-i): un-bridged proper crossings.
    const horiz = [];
    const vert = [];
    for (const sg of pipeSegs) {
      if (Math.abs(sg.p1[1] - sg.p2[1]) <= EPS) {
        horiz.push({ y: (sg.p1[1] + sg.p2[1]) / 2, x1: Math.min(sg.p1[0], sg.p2[0]), x2: Math.max(sg.p1[0], sg.p2[0]), owner: sg.owner });
      } else if (Math.abs(sg.p1[0] - sg.p2[0]) <= EPS) {
        vert.push({ x: (sg.p1[0] + sg.p2[0]) / 2, y1: Math.min(sg.p1[1], sg.p2[1]), y2: Math.max(sg.p1[1], sg.p2[1]), owner: sg.owner });
      }
    }
    for (const h of horiz) {
      for (const v of vert) {
        if (h.owner === v.owner) continue;
        if (v.x > h.x1 + 0.5 && v.x < h.x2 - 0.5 && h.y > v.y1 + 0.5 && h.y < v.y2 - 0.5) {
          note(s.unit, 'crossing', `un-bridged proper crossing at (${v.x.toFixed(1)}, ${h.y.toFixed(1)}) [${h.owner} x ${v.owner}]`);
        }
      }
    }

    // Gate (d-ii): bubble/pipe, bubble/bubble, pill/pill, pill/diamond, text/text.
    for (const b of bubbles) {
      for (const sg of pipeSegs) {
        if (QA.ptSegDist(b.cx, b.cy, sg) < b.r - 0.5) {
          note(s.unit, 'overlap', `bubble at (${b.cx.toFixed(1)}, ${b.cy.toFixed(1)}) collides with pipe [${sg.owner}]`);
        }
      }
    }
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        if (Math.hypot(bubbles[i].cx - bubbles[j].cx, bubbles[i].cy - bubbles[j].cy) < bubbles[i].r + bubbles[j].r - 0.1) {
          note(s.unit, 'overlap', `overlapping instrument bubbles at (${bubbles[i].cx.toFixed(1)}, ${bubbles[i].cy.toFixed(1)})`);
        }
      }
    }
    const boxOverlap = (a, b, tol) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > tol && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > tol;
    for (let i = 0; i < pillBoxes.length; i++) {
      for (let j = i + 1; j < pillBoxes.length; j++) {
        if (boxOverlap(pillBoxes[i], pillBoxes[j], 0.2)) note(s.unit, 'overlap', 'overlapping callout pills');
      }
      for (const d of diamondBoxes) {
        if (boxOverlap(pillBoxes[i], d, 0.2)) note(s.unit, 'overlap', 'callout pill overlaps stream diamond');
      }
    }
    for (let i = 0; i < textBoxes.length; i++) {
      for (let j = i + 1; j < textBoxes.length; j++) {
        if (boxOverlap(textBoxes[i], textBoxes[j], 0.2)) {
          note(s.unit, 'overlap', `overlapping plot text "${textBoxes[i].str}" and "${textBoxes[j].str}"`);
        }
      }
    }

    // E1: equipment-vs-equipment body overlap (boundary frames excluded).
    const bodies = (s.layout.equip || [])
      .filter((e) => !e.isBoundary)
      .map((e) => ({ tag: e.tag, x1: e.cx - e.w / 2, y1: e.cy - e.h / 2, x2: e.cx + e.w / 2, y2: e.cy + e.h / 2 }));
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        if (boxOverlap(bodies[i], bodies[j], 0.5)) {
          note(s.unit, 'overlap', `equipment bodies overlap: ${bodies[i].tag} x ${bodies[j].tag}`);
        }
      }
    }

    // E2: pipe-vs-plot-text overlap (segment within 1.0 of a text box).
    const allSegs = [...pipeSegs, ...auxSegs];
    for (const t of textBoxes) {
      for (const sg of allSegs) {
        const d = segRectDist(sg.p1[0], sg.p1[1], sg.p2[0], sg.p2[1], t);
        if (d < 1.0) {
          note(s.unit, 'overlap', `pipe passes through text "${t.str}" (d=${d.toFixed(2)})`);
          break;
        }
      }
    }

    // E3: plot-text-vs-equipment overlap (own-tag labels tolerated only when adjacent, not inside).
    for (const t of textBoxes) {
      for (const b of bodies) {
        if (!boxOverlap(t, b, 0.5)) continue;
        const ownTag = b.tag && t.str.includes(b.tag);
        if (ownTag) {
          // Tag plate may sit directly under its symbol: tolerate only edge contact, not containment.
          const inside = t.x1 > b.x1 + 1 && t.x2 < b.x2 - 1 && t.y1 > b.y1 + 1 && t.y2 < b.y2 - 1;
          if (inside) note(s.unit, 'overlap', `tag text "${t.str}" buried inside ${b.tag} body`);
          continue;
        }
        note(s.unit, 'overlap', `text "${t.str}" overlaps equipment ${b.tag}`);
      }
    }

    // E5: pipe segments passing through non-endpoint equipment bodies.
    for (const sg of allSegs) {
      for (const b of bodies) {
        const pad = { x1: b.x1 - 2, y1: b.y1 - 2, x2: b.x2 + 2, y2: b.y2 + 2 };
        const p1In = sg.p1[0] >= pad.x1 && sg.p1[0] <= pad.x2 && sg.p1[1] >= pad.y1 && sg.p1[1] <= pad.y2;
        const p2In = sg.p2[0] >= pad.x1 && sg.p2[0] <= pad.x2 && sg.p2[1] >= pad.y1 && sg.p2[1] <= pad.y2;
        if (p1In || p2In) continue; // stub terminating at this equipment
        const inner = { x1: b.x1 - 1, y1: b.y1 - 1, x2: b.x2 + 1, y2: b.y2 + 1 };
        if (segRectDist(sg.p1[0], sg.p1[1], sg.p2[0], sg.p2[1], inner) === 0) {
          note(s.unit, 'overlap', `pipe [${sg.owner || 'aux'}] passes through equipment ${b.tag} (seg ${sg.p1.map((v) => v.toFixed(1)).join(',')} -> ${sg.p2.map((v) => v.toFixed(1)).join(',')})`);
        }
      }
    }

    // E4: universal orthogonality — every plotted <line>, unclassed <path>,
    // <polygon> (>=4 pts), and transformed <rect> outside symbol subtrees.
    auditUniversalOrthogonality(s, plot);
  }

  if (defects.length === 0) {
    console.log('pid_qa_7mw: PERFECT — 0 defects across all 6 sheets (orthogonality, anchoring, crossings, overlaps)');
    return { success: true, defects: [] };
  }
  const bySheet = {};
  for (const d of defects) {
    bySheet[d.sheet] = bySheet[d.sheet] || [];
    bySheet[d.sheet].push(d);
  }
  for (const [sheet, list] of Object.entries(bySheet)) {
    console.log(`--- ${sheet}: ${list.length} defect(s)`);
    for (const d of list) console.log(`  [${d.kind}] ${d.msg}`);
  }
  console.log(`pid_qa_7mw: FAIL — ${defects.length} defect(s) total`);
  process.exit(1);
}

function auditUniversalOrthogonality(s, plot) {
  const { plotLeft, plotRight, plotTop, plotBottom } = plot;
  const inPlot = (x, y) => x >= plotLeft && x <= plotRight && y >= plotTop && y <= plotBottom;
  const stack = [{ tf: { tx: 0, ty: 0, rot: 0, rcx: 0, rcy: 0, sx: 1, sy: 1 }, skip: false }];

  const classify = (cls, id) => {
    const parent = stack[stack.length - 1];
    const inNonPlot = cls.includes('pid-layer-tables') || cls.includes('pid-layer-grid') || cls.includes('pid-title-block');
    const isEquip = cls.includes('pid-equipment') || cls.includes('pid-equip-internals') || cls.includes('pid-equip-trim') || id.startsWith('eq-');
    const inValve = parent.inValve || cls.includes('pid-valves') || id.startsWith('valve-');
    const inPill = parent.inPill || cls.includes('pid-line-callout-pill');
    const inDiamond = parent.inDiamond || cls.includes('pid-stream-diamond');
    const inSym =
      parent.inSym || isEquip || inValve || cls.includes('pid-ip-transducer') || id.startsWith('inst-') || cls.includes('pid-instruments');
    return { inNonPlot, inValve, inPill, inDiamond, inSym };
  };

  const num = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}="([^"]+)"`));
    return m ? Number(m[1]) : NaN;
  };
  const flag = (what, detail) => note(s.unit, 'orthogonality', `${what} is not axis-aligned ${detail}`);

  for (const m of s.svg.matchAll(/<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(?:\/>|>([^<]*))/g)) {
    const isClose = m[1] === '/';
    const tag = m[2];
    const attrs = m[3];
    const selfClose = m[0].endsWith('/>');
    if (isClose) {
      if (tag === 'g' && stack.length > 1) stack.pop();
      continue;
    }
    const trMatch = attrs.match(/\btransform="([^"]+)"/);
    const tf = QA.parseTransform(trMatch ? trMatch[1] : '');
    const cls = (attrs.match(/\bclass="([^"]+)"/) || [])[1] || '';
    const id = (attrs.match(/\bid="([^"]+)"/) || [])[1] || '';
    const c = classify(cls, id);
    const skip = stack[stack.length - 1].skip || c.inNonPlot || c.inSym || c.inPill || c.inDiamond;
    if (tag === 'g' && !selfClose) {
      stack.push({ tf, skip, inValve: c.inValve, inPill: c.inPill, inDiamond: c.inDiamond, inSym: c.inSym });
      continue;
    }
    if (skip) continue;
    const frame = [...stack.map((f) => f.tf), tf];
    if (tag === 'line') {
      const x1 = num(attrs, 'x1');
      const y1 = num(attrs, 'y1');
      const x2 = num(attrs, 'x2');
      const y2 = num(attrs, 'y2');
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      const [ax, ay] = QA.applyTf(x1, y1, frame);
      const [bx, by] = QA.applyTf(x2, y2, frame);
      if (!inPlot((ax + bx) / 2, (ay + by) / 2)) continue;
      if (Math.abs(bx - ax) > EPS && Math.abs(by - ay) > EPS) flag('<line>', `(${(cls || id || '?').slice(0, 40)} at ${ax.toFixed(1)},${ay.toFixed(1)} -> ${bx.toFixed(1)},${by.toFixed(1)})`);
    } else if (tag === 'path') {
      const dm = attrs.match(/\bd="([^"]+)"/);
      if (!dm) continue;
      if (/\bdata-line-number="/.test(attrs)) continue; // covered by gate (a)
      const clsT = (cls || '').trim().split(/\s+/);
      if (clsT.includes('pid-offpage-lead') || clsT.includes('pid-signal-line') || clsT.includes('pid-impulse-line')) continue; // gate (a)
      let parsed = null;
      try {
        parsed = QA.parsePathD(dm[1], 'e4', true);
      } catch (_e) {
        continue;
      }
      for (const [p1, p2] of parsed.straightSegs) {
        const [ax, ay] = QA.applyTf(p1[0], p1[1], frame);
        const [bx, by] = QA.applyTf(p2[0], p2[1], frame);
        if (!inPlot((ax + bx) / 2, (ay + by) / 2)) continue;
        if (Math.abs(bx - ax) > EPS && Math.abs(by - ay) > EPS) {
          flag('<path>', `(${(cls || id || '?').slice(0, 40)} at ${ax.toFixed(1)},${ay.toFixed(1)} -> ${bx.toFixed(1)},${by.toFixed(1)})`);
        }
      }
    } else if (tag === 'polygon') {
      const pm = attrs.match(/\bpoints="([^"]+)"/);
      if (!pm) continue;
      const pts = pm[1].trim().split(/\s+/).map((p) => p.split(',').map(Number));
      if (pts.length === 3) continue; // arrowheads/markers
      if (pts.some((p) => p.length !== 2 || !p.every(Number.isFinite))) continue;
      const w = pts.map(([x, y]) => QA.applyTf(x, y, frame));
      for (let i = 0; i < w.length; i++) {
        const a = w[i];
        const b = w[(i + 1) % w.length];
        if (!inPlot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue;
        if (Math.abs(b[0] - a[0]) > EPS && Math.abs(b[1] - a[1]) > EPS) flag('<polygon>', `(${(cls || id || '?').slice(0, 40)})`);
      }
    } else if (tag === 'rect') {
      const x = num(attrs, 'x');
      const y = num(attrs, 'y');
      const w = num(attrs, 'width');
      const h = num(attrs, 'height');
      if (![x, y, w, h].every(Number.isFinite)) continue;
      const corners = [QA.applyTf(x, y, frame), QA.applyTf(x + w, y, frame), QA.applyTf(x + w, y + h, frame), QA.applyTf(x, y + h, frame)];
      const cx = corners.reduce((a, p) => a + p[0], 0) / 4;
      const cy = corners.reduce((a, p) => a + p[1], 0) / 4;
      if (!inPlot(cx, cy)) continue;
      for (let i = 0; i < 4; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        if (Math.abs(b[0] - a[0]) > EPS && Math.abs(b[1] - a[1]) > EPS) flag('<rect>', `(${(cls || id || '?').slice(0, 40)} at ${cx.toFixed(1)},${cy.toFixed(1)})`);
      }
    }
  }
}

if (require.main === module) {
  main();
}

module.exports = { main };
