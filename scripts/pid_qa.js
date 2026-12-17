'use strict';

/**
 * P&ID geometry & drafting QA gauntlet.
 *
 * Rules enforced for bundled templates (LNG + Oil & Gas) AND all 6 sheets (U-100..U-600)
 * of the 33.0 MWe LNG Regasification & CCPP engine (LngCcpp33MwEngine):
 *  (a) every process polyline, bridge-loop <path>, off-page lead, impulse line, and signal line is axis-aligned
 *  (b) every sheet SVG has balanced XML tags rooted at <svg>, single <svg> root, and zero NaN/undefined/Infinity coords
 *  (c) every line endpoint anchors on an equipment worldNozzle and has >= 14 mm nozzle stubs
 *  (d) zero obstacle collisions (including off-page leadCollisionCount per sheet,
 *      surfaced in the output below), zero unresolved lines, zero skipped bridges, and zero un-bridged crossings
 *  (e) zero detached valves or flow/connector arrows (with full tfStack-aware transforms across nested <g> groups)
 *  (f) zero overlapping instrument bubbles, bubble-pipe overlaps, callout-pill overlaps, or plot text overlaps
 *
 * Exit 0 only when all rules pass for every template and sheet.
 */

const { PIDEngine } = require('../src/core/plant/pid_engine.js');
const { LngCcpp33MwEngine } = require('../src/core/plant/lng/lng_ccpp_33mw_engine.js');

const EPS = 0.05;

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

function allPolylineSegments(svg) {
  const out = [];
  for (const m of svg.matchAll(/<polyline[^>]+points="([^"]+)"/g)) {
    const pts = m[1]
      .trim()
      .split(/\s+/)
      .map((p) => p.split(',').map(Number));
    out.push(pts);
  }
  return out;
}

function parsePathD(dStr, contextLabel, allowArcs = true) {
  const tokens = [...dStr.matchAll(/([MLA])\s*([^MLA]+)/gi)];
  if (tokens.length < 2 || tokens[0][1].toUpperCase() !== 'M') {
    fail(`${contextLabel}: malformed d="${dStr}"`);
  }
  const parsePair = (s) =>
    s
      .trim()
      .split(/[\s,]+/)
      .map(Number);
  let cur = parsePair(tokens[0][2]);
  if (cur.length !== 2 || !Number.isFinite(cur[0]) || !Number.isFinite(cur[1])) {
    fail(`${contextLabel}: non-finite M coordinate in "${dStr}"`);
  }
  const vertices = [cur];
  const straightSegs = [];
  const bridgeArcs = [];
  for (let i = 1; i < tokens.length; i++) {
    const cmd = tokens[i][1].toUpperCase();
    const body = tokens[i][2].trim();
    if (cmd === 'L') {
      const next = parsePair(body);
      if (next.length !== 2 || !Number.isFinite(next[0]) || !Number.isFinite(next[1])) {
        fail(`${contextLabel}: non-finite L coordinate in "${dStr}"`);
      }
      straightSegs.push([cur, next]);
      vertices.push(next);
      cur = next;
    } else if (cmd === 'M') {
      const next = parsePair(body);
      if (next.length !== 2 || !Number.isFinite(next[0]) || !Number.isFinite(next[1])) {
        fail(`${contextLabel}: non-finite M coordinate in "${dStr}"`);
      }
      // Mid-path M: vertex break — open a new subpath without gluing the new
      // point to the previous vertex (mirrors test_pid_engine.js's extractPath).
      vertices.push(next);
      cur = next;
    } else if (cmd === 'A') {
      if (!allowArcs) fail(`${contextLabel}: unexpected arc command in "${dStr}"`);
      const nums = body.split(/[\s,]+/).map(Number);
      if (nums.length !== 7 || nums[0] !== 3 || nums[1] !== 3 || nums[4] !== 1) {
        fail(`${contextLabel}: invalid bridge arc "A ${body}"`);
      }
      const next = [nums[5], nums[6]];
      const dx = Math.abs(next[0] - cur[0]);
      const dy = Math.abs(next[1] - cur[1]);
      if (dx > EPS && dy > EPS) {
        fail(`${contextLabel}: diagonal bridge arc chord ([${cur}] -> [${next}])`);
      }
      bridgeArcs.push([cur, next]);
      vertices.push(next);
      cur = next;
    }
  }
  return { vertices, straightSegs, bridgeArcs };
}

function allLinePathData(svg) {
  const out = [];
  const re =
    /<path[^>]*data-line-number="([^"]+)"[^>]*\bd="([^"]+)"|<path[^>]*\bd="([^"]+)"[^>]*data-line-number="([^"]+)"/g;
  for (const m of svg.matchAll(re)) {
    const lineNumber = m[1] || m[4];
    const dStr = m[2] || m[3];
    const parsed = parsePathD(dStr, `path ${lineNumber}`, true);
    out.push({ lineNumber, vertices: parsed.vertices, straightSegs: parsed.straightSegs, bridgeArcs: parsed.bridgeArcs });
  }
  return out;
}

function checkBalancedXmlAndNumbers(svg, label) {
  const openRoot = (svg.match(/<svg[ >]/g) || []).length;
  const closeRoot = (svg.match(/<\/svg>/g) || []).length;
  if (openRoot !== 1 || closeRoot !== 1) {
    fail(`${label}: svg root unbalanced (${openRoot} open / ${closeRoot} close)`);
  }
  const badAttr = svg.match(
    /(?:points|d|x|y|x1|y1|x2|y2|cx|cy|r|width|height|viewBox|transform)="[^"]*\b(?:NaN|undefined|Infinity)\b[^"]*"/
  );
  if (badAttr) {
    fail(`${label}: non-finite attribute detected (${badAttr[0].slice(0, 80)})`);
  }
  const stripped = svg.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  let rootTag = null;
  for (const m of stripped.matchAll(/<(\/?)([a-zA-Z0-9:_-]+)([^>]*)>/g)) {
    const isClose = m[1] === '/';
    const tag = m[2];
    const selfClosing = m[3].trim().endsWith('/');
    if (isClose) {
      if (stack.length === 0) fail(`${label}: unexpected closing </${tag}>`);
      const top = stack.pop();
      if (top !== tag) fail(`${label}: mismatched closing </${tag}> (expected </${top}>)`);
    } else if (!selfClosing) {
      if (stack.length === 0) rootTag = tag;
      stack.push(tag);
    }
  }
  if (stack.length !== 0 || rootTag !== 'svg') {
    fail(`${label}: unbalanced XML stack (root=${rootTag}, remaining=${stack.join(',')})`);
  }
}

function parseTransform(tr) {
  let tx = 0;
  let ty = 0;
  let rot = 0;
  let rcx = 0;
  let rcy = 0;
  let sx = 1;
  let sy = 1;
  if (!tr) return { tx, ty, rot, rcx, rcy, sx, sy };
  const tm = tr.match(/translate\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+))?\s*\)/);
  if (tm) {
    tx = Number(tm[1]);
    ty = tm[2] !== undefined ? Number(tm[2]) : 0;
  }
  const rm = tr.match(/rotate\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+)[\s,]+([+-]?[\d.]+))?\s*\)/);
  if (rm) {
    rot = Number(rm[1]);
    if (rm[2] !== undefined && rm[3] !== undefined) {
      rcx = Number(rm[2]);
      rcy = Number(rm[3]);
    }
  }
  const sm = tr.match(/scale\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+))?\s*\)/);
  if (sm) {
    sx = Number(sm[1]);
    sy = sm[2] !== undefined ? Number(sm[2]) : sx;
  }
  return { tx, ty, rot, rcx, rcy, sx, sy };
}

function applyTf(x, y, stack) {
  let px = x;
  let py = y;
  for (let i = stack.length - 1; i >= 0; i--) {
    const t = stack[i];
    px *= t.sx ?? 1;
    py *= t.sy ?? 1;
    if (t.rot) {
      const rad = (t.rot * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const dx = px - (t.rcx || 0);
      const dy = py - (t.rcy || 0);
      px = (t.rcx || 0) + dx * c - dy * s;
      py = (t.rcy || 0) + dx * s + dy * c;
    }
    px += t.tx || 0;
    py += t.ty || 0;
  }
  return [px, py];
}

function applyTfBox(x1, y1, x2, y2, stack) {
  const corners = [
    applyTf(x1, y1, stack),
    applyTf(x2, y1, stack),
    applyTf(x2, y2, stack),
    applyTf(x1, y2, stack)
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    x1: Math.min(...xs),
    y1: Math.min(...ys),
    x2: Math.max(...xs),
    y2: Math.max(...ys)
  };
}

function ptSegDist(px, py, s) {
  const [x1, y1] = s.p1;
  const [x2, y2] = s.p2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Decodes the XML entities emitted by pid_engine esc() so QA text boxes measure
 * true rendered width (`&quot;` renders as one glyph, not six characters).
 */
function decodeXmlEntities(s) {
  return String(s)
    .replace(/&(quot|amp|lt|gt|apos);/g, (m, n) => ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" })[n])
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, n) => String.fromCharCode(parseInt(n, 16)));
}

/**
 * Collects tfStack-aware plot primitives (pipe/aux segments, instrument bubbles,
 * plot text boxes, callout pills, stream diamonds) from a rendered P&ID sheet SVG.
 * Shared by the repo QA gate and the 7 MWe package audit.
 */
function collectPlotPrimitives(svg, plot, label, onDefect = fail) {
  const { plotLeft, plotRight, plotTop, plotBottom } = plot;
  const pipeSegs = [];
  const auxSegs = [];
  const polys = allPolylineSegments(svg);
  polys.forEach((pts, idx) => {
    for (let i = 0; i < pts.length - 1; i++) {
      pipeSegs.push({ p1: pts[i], p2: pts[i + 1], owner: `poly:${idx}` });
    }
  });
  for (const pObj of allLinePathData(svg)) {
    for (const [p1, p2] of pObj.straightSegs) {
      pipeSegs.push({ p1, p2, owner: `path:${pObj.lineNumber}` });
    }
  }
  let opcIdx = 0;
  for (const pm of svg.matchAll(/<path\b([^>]*)>/g)) {
    const attrs = pm[1];
    const dm = attrs.match(/\bd="([^"]+)"/);
    if (!dm) continue;
    const clsAttr = (attrs.match(/\bclass="([^"]+)"/) || [])[1] || '';
    const clsTokens = clsAttr.trim().split(/\s+/);
    if (clsTokens.includes('pid-offpage-lead')) {
      const parsed = parsePathD(dm[1], `${label} offpage`, true);
      const id = `opc:${opcIdx++}`;
      for (const [p1, p2] of parsed.straightSegs) pipeSegs.push({ p1, p2, owner: id });
    } else if (clsTokens.includes('pid-signal-line') || clsTokens.includes('pid-impulse-line')) {
      const parsed = parsePathD(dm[1], `${label} sig/imp`, false);
      for (const [p1, p2] of parsed.straightSegs) auxSegs.push({ p1, p2 });
    }
  }
  for (const lm of svg.matchAll(/<line\b([^>]*)>/g)) {
    const a = lm[1];
    const x1 = a.match(/\bx1="([^"]+)"/);
    const y1 = a.match(/\by1="([^"]+)"/);
    const x2 = a.match(/\bx2="([^"]+)"/);
    const y2 = a.match(/\by2="([^"]+)"/);
    if (x1 && y1 && x2 && y2) {
      auxSegs.push({ p1: [Number(x1[1]), Number(y1[1])], p2: [Number(x2[1]), Number(y2[1])] });
    }
  }

  const horiz = [];
  const vert = [];
  for (const s of pipeSegs) {
    if (Math.abs(s.p1[1] - s.p2[1]) <= EPS) {
      horiz.push({ y: (s.p1[1] + s.p2[1]) / 2, x1: Math.min(s.p1[0], s.p2[0]), x2: Math.max(s.p1[0], s.p2[0]), owner: s.owner });
    } else if (Math.abs(s.p1[0] - s.p2[0]) <= EPS) {
      vert.push({ x: (s.p1[0] + s.p2[0]) / 2, y1: Math.min(s.p1[1], s.p2[1]), y2: Math.max(s.p1[1], s.p2[1]), owner: s.owner });
    }
  }
  for (const h of horiz) {
    for (const v of vert) {
      if (h.owner === v.owner) continue;
      if (v.x > h.x1 + 0.5 && v.x < h.x2 - 0.5 && h.y > v.y1 + 0.5 && h.y < v.y2 - 0.5) {
        onDefect(`${label}: un-bridged proper crossing at (${v.x.toFixed(1)}, ${h.y.toFixed(1)})`);
      }
    }
  }

  const tfStack = [
    {
      tx: 0,
      ty: 0,
      rot: 0,
      rcx: 0,
      rcy: 0,
      sx: 1,
      sy: 1,
      cls: '',
      id: '',
      isBubbleGroup: false,
      hasBubble: false,
      inNonPlotLayer: false,
      inSymbolSubtree: false,
      inPillGroup: false,
      inDiamondGroup: false,
      inValveGroup: false
    }
  ];
  const bubbles = [];
  const textBoxes = [];
  const pillBoxes = [];
  const diamondBoxes = [];
  let textCtx = null;

  const pushTextBox = (rawStr, lx, ly, fs, isBold, anch, localStack) => {
    // Measure true rendered width: decode the XML entities emitted by esc()
    // (`&quot;` renders as one glyph, not six characters).
    const trimmed = decodeXmlEntities(rawStr.trim());
    if (!trimmed) return 0;
    const charW = (isBold ? 0.62 : 0.56) * fs;
    const w = Math.max(2, trimmed.length * charW);
    const [wx, wy] = applyTf(lx, ly, localStack);
    if (wx >= plotLeft && wx <= plotRight && wy >= plotTop && wy <= plotBottom) {
      const x1Local = anch === 'start' ? lx : anch === 'end' ? lx - w : lx - w / 2;
      const box = applyTfBox(x1Local, ly - fs * 0.85, x1Local + w, ly + fs * 0.22, localStack);
      textBoxes.push({ ...box, str: trimmed });
    }
    return w;
  };

  for (const m of svg.matchAll(/<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(?:\/>|>([^<]*))/g)) {
    const isClose = m[1] === '/';
    const tag = m[2];
    const attrs = m[3];
    const body = m[4] || '';
    const selfClose = m[0].endsWith('/>');
    if (isClose) {
      if (tag === 'g' && tfStack.length > 1) tfStack.pop();
      if (tag === 'tspan' && textCtx && !textCtx.inSkippedGroup && body.trim() && Number.isFinite(textCtx.curX) && Number.isFinite(textCtx.curY)) {
        const w = pushTextBox(body, textCtx.curX, textCtx.curY, textCtx.fs, textCtx.isBold, textCtx.anch, textCtx.localStack);
        textCtx.curX += w;
      }
      if (tag === 'text') textCtx = null;
      continue;
    }

    const trMatch = attrs.match(/\btransform="([^"]+)"/);
    const tf = parseTransform(trMatch ? trMatch[1] : '');
    const clsMatch = attrs.match(/\bclass="([^"]+)"/);
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const cls = clsMatch ? clsMatch[1] : '';
    const id = idMatch ? idMatch[1] : '';
    const parentFrame = tfStack[tfStack.length - 1];

    const inNonPlotLayer =
      parentFrame.inNonPlotLayer ||
      cls.includes('pid-layer-tables') ||
      cls.includes('pid-layer-grid') ||
      cls.includes('pid-title-block');
    const isEquipOrTrimGroup =
      cls.includes('pid-equipment') ||
      cls.includes('pid-equip-internals') ||
      cls.includes('pid-equip-trim') ||
      id.startsWith('eq-');
    const inValveGroup = parentFrame.inValveGroup || cls.includes('pid-valves') || id.startsWith('valve-');
    const inPillGroup = parentFrame.inPillGroup || cls.includes('pid-line-callout-pill');
    const inDiamondGroup = parentFrame.inDiamondGroup || cls.includes('pid-stream-diamond');
    const inSymbolSubtree =
      parentFrame.inSymbolSubtree ||
      isEquipOrTrimGroup ||
      inValveGroup ||
      cls.includes('pid-ip-transducer') ||
      id.startsWith('inst-') ||
      cls.includes('pid-instruments');

    const isInstBubbleGroup =
      !inNonPlotLayer &&
      (id.startsWith('inst-') ||
        cls.includes('pid-instruments') ||
        Boolean(trMatch && !/\brotate\(/.test(trMatch[1]) && !isEquipOrTrimGroup && !inPillGroup && !inDiamondGroup));

    if (tag === 'g' && !selfClose) {
      tfStack.push({
        ...tf,
        cls,
        id,
        isBubbleGroup: isInstBubbleGroup,
        hasBubble: false,
        inNonPlotLayer,
        inSymbolSubtree,
        inPillGroup,
        inDiamondGroup,
        inValveGroup
      });

      if (!inNonPlotLayer && trMatch && (inValveGroup || /\brotate\(/.test(trMatch[1]))) {
        const [vx, vy] = applyTf(0, 0, tfStack);
        if (vx >= plotLeft && vx <= plotRight && vy >= plotTop && vy <= plotBottom) {
          const minD = Math.min(...pipeSegs.map((s) => ptSegDist(vx, vy, s)));
          if (minD > 0.5) {
            onDefect(`${label}: detached valve ${id || ''} at (${vx.toFixed(1)}, ${vy.toFixed(1)}) d=${minD.toFixed(2)}`);
          }
        }
      }
    }

    const curGroup = tfStack[tfStack.length - 1];
    if (inNonPlotLayer) continue;

    if (tag === 'polygon') {
      const pm = attrs.match(/\bpoints="([^"]+)"/);
      const fm = attrs.match(/\bfill="([^"]+)"/);
      const fill = fm ? fm[1] : '';
      if (pm) {
        const pts = pm[1]
          .trim()
          .split(/\s+/)
          .map((p) => {
            const pair = p.split(',').map(Number);
            return applyTf(pair[0], pair[1], tfStack);
          });
        if (curGroup.inDiamondGroup && pts.length === 4) {
          const xs = pts.map((p) => p[0]);
          const ys = pts.map((p) => p[1]);
          diamondBoxes.push({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
        } else if (!curGroup.inSymbolSubtree && !curGroup.inPillGroup && pts.length === 3) {
          const cx = pts.reduce((a, b) => a + b[0], 0) / pts.length;
          const cy = pts.reduce((a, b) => a + b[1], 0) / pts.length;
          if (cx >= plotLeft && cx <= plotRight && cy >= plotTop && cy <= plotBottom) {
            if (fill === '#111827' || fill === '#374151') {
              const minD = Math.min(...pipeSegs.map((s) => ptSegDist(cx, cy, s)));
              if (minD > 1.0) onDefect(`${label}: detached flow arrow at (${cx.toFixed(1)}, ${cy.toFixed(1)})`);
            } else if (fill === '#1a1a1a') {
              const minD = Math.min(...[...auxSegs, ...pipeSegs].map((s) => ptSegDist(cx, cy, s)));
              if (minD > 2.5) onDefect(`${label}: detached signal/connector arrow at (${cx.toFixed(1)}, ${cy.toFixed(1)})`);
            }
          }
        }
      }
    }

    if (tag === 'rect' && curGroup.inPillGroup && cls.includes('pid-pill-box')) {
      const xm = attrs.match(/\bx="([^"]+)"/);
      const ym = attrs.match(/\by="([^"]+)"/);
      const wm = attrs.match(/\bwidth="([^"]+)"/);
      const hm = attrs.match(/\bheight="([^"]+)"/);
      if (xm && ym && wm && hm) {
        const x = Number(xm[1]);
        const y = Number(ym[1]);
        const w = Number(wm[1]);
        const h = Number(hm[1]);
        pillBoxes.push(applyTfBox(x, y, x + w, y + h, tfStack));
      }
    }

    if (curGroup.isBubbleGroup && !curGroup.hasBubble) {
      if (tag === 'circle' && /\bcx="0"\s+cy="0"/.test(attrs)) {
        const rm = attrs.match(/\br="([^"]+)"/);
        const rad = rm ? Number(rm[1]) : 0;
        const [wx, wy] = applyTf(0, 0, tfStack);
        if (rad >= 3.5 && rad <= 6.5 && wx >= plotLeft && wx <= plotRight && wy >= plotTop && wy <= plotBottom) {
          curGroup.hasBubble = true;
          bubbles.push({ cx: wx, cy: wy, r: rad });
        }
      } else if (tag === 'rect' && /\bx="-4\.5"\s+y="-4\.5"\s+width="9"\s+height="9"/.test(attrs)) {
        const [wx, wy] = applyTf(0, 0, tfStack);
        if (wx >= plotLeft && wx <= plotRight && wy >= plotTop && wy <= plotBottom) {
          curGroup.hasBubble = true;
          bubbles.push({ cx: wx, cy: wy, r: 4.5 });
        }
      }
    }

    if (tag === 'text') {
      const inSkippedGroup = curGroup.inSymbolSubtree || curGroup.inPillGroup || curGroup.inDiamondGroup;
      const xm = attrs.match(/\bx="([^"]+)"/);
      const ym = attrs.match(/\by="([^"]+)"/);
      const fsm = attrs.match(/font-size="([^"]+)"/);
      const wm = attrs.match(/font-weight="([^"]+)"/);
      const am = attrs.match(/text-anchor="([^"]+)"/);
      const lx = xm ? Number(xm[1]) : NaN;
      const ly = ym ? Number(ym[1]) : NaN;
      const fs = Number(fsm ? fsm[1] : 3);
      const isBold = Boolean(wm && wm[1] === 'bold');
      const anch = am ? am[1] : 'middle';
      const localStack = trMatch ? [...tfStack, tf] : tfStack;
      let curX = lx;
      if (!inSkippedGroup && Number.isFinite(lx) && Number.isFinite(ly) && body.trim()) {
        const w = pushTextBox(body, lx, ly, fs, isBold, anch, localStack);
        curX += w;
      }
      if (!selfClose) {
        textCtx = { lx, ly, curX, curY: ly, fs, isBold, anch, localStack, inSkippedGroup };
      }
    } else if (tag === 'tspan' && textCtx && !textCtx.inSkippedGroup) {
      const xm = attrs.match(/\bx="([^"]+)"/);
      const ym = attrs.match(/\by="([^"]+)"/);
      const dxm = attrs.match(/\bdx="([^"]+)"/);
      const dym = attrs.match(/\bdy="([^"]+)"/);
      const fsm = attrs.match(/font-size="([^"]+)"/);
      const wm = attrs.match(/font-weight="([^"]+)"/);
      const am = attrs.match(/text-anchor="([^"]+)"/);
      let tx = xm ? Number(xm[1]) : textCtx.curX;
      let ty = ym ? Number(ym[1]) : textCtx.curY;
      if (dxm) tx += Number(dxm[1]);
      if (dym) ty += Number(dym[1]);
      const fs = fsm ? Number(fsm[1]) : textCtx.fs;
      const isBold = wm ? wm[1] === 'bold' : textCtx.isBold;
      const anch = am ? am[1] : textCtx.anch;
      const tspanStack = trMatch ? [...textCtx.localStack, tf] : textCtx.localStack;
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        textCtx.curX = tx;
        textCtx.curY = ty;
        if (body.trim()) {
          const w = pushTextBox(body, tx, ty, fs, isBold, anch, tspanStack);
          textCtx.curX = tx + w;
        }
      }
    }
  }
  return { pipeSegs, auxSegs, bubbles, textBoxes, pillBoxes, diamondBoxes };
}

function buildCases() {
  const engine = new PIDEngine();
  const cases = [];

  // Index of the sheet's own area within layout.sortedAreas — derived the same
  // way buildSheetView sees bands: prefer the sheet's areaId, fall back to the
  // single-area layout, then to buildPIDSheets' sheetNumber = areaIndex + 1.
  const areaIndexOf = (layout, sheetObj) => {
    const areas = layout && Array.isArray(layout.sortedAreas) ? layout.sortedAreas : null;
    if (areas && areas.length === 1) return 0;
    if (areas && sheetObj.areaId) {
      const idx = areas.findIndex((a) => (a.id || '') === sheetObj.areaId);
      if (idx >= 0) return idx;
    }
    const n = Number(sheetObj.sheetNumber);
    return Number.isFinite(n) ? Math.max(0, n - 1) : 0;
  };

  for (const tpl of ['lngPlantTemplate', 'oilGasProductionTemplate']) {
    const res = engine.createPID(PIDEngine[tpl]());
    if (!res.success) fail(`${tpl}: createPID returned success=false`);
    cases.push({
      label: tpl,
      routingReport: res.routingReport,
      sheets: res.sheets.map((s) => ({
        sheetNumber: s.sheetNumber,
        sheetIndex: areaIndexOf(res.layout, s),
        svg: s.svg,
        layout: res.layout,
        routingReport: s.routingReport
      }))
    });
  }

  const ccppEngine = new LngCcpp33MwEngine();
  const ccppSheets = ccppEngine.generateAllPidSheets();
  if (!Array.isArray(ccppSheets) || ccppSheets.length !== 6) {
    fail(`LngCcpp33MwEngine: expected 6 sheets, got ${ccppSheets ? ccppSheets.length : 0}`);
  }
  for (const s of ccppSheets) {
    if (!s.success) fail(`LngCcpp33MwEngine ${s.unit}: sheet generation failed`);
    if (!s.layout) fail(`LngCcpp33MwEngine ${s.unit}: missing layout metadata`);
  }
  cases.push({
    label: 'LngCcpp33MwEngine (6 sheets)',
    routingReport: {
      obstacleCollisionCount: ccppSheets.reduce((a, s) => a + (s.routingReport?.obstacleCollisionCount || 0), 0),
      unresolvedLineCount: ccppSheets.reduce((a, s) => a + (s.routingReport?.unresolvedLineCount || 0), 0),
      leadCollisionCount: ccppSheets.reduce((a, s) => a + (s.routingReport?.leadCollisionCount || 0), 0),
      skippedBridgeCount: ccppSheets.reduce((a, s) => a + (s.routingReport?.skippedBridgeCount || 0), 0)
    },
    sheets: ccppSheets.map((s) => ({
      sheetNumber: `${s.sheetNumber} (${s.unit})`,
      sheetIndex: s.layout ? areaIndexOf(s.layout, { sheetNumber: s.sheetNumber }) : 0,
      svg: s.svg,
      layout: s.layout,
      routingReport: s.routingReport
    }))
  });

  return cases;
}

let checks = 0;
const cases = buildCases();

function runCaseChecks(testCase) {
  const tpl = testCase.label;

  if (
    !testCase.routingReport ||
    testCase.routingReport.obstacleCollisionCount !== 0 ||
    testCase.routingReport.unresolvedLineCount !== 0 ||
    testCase.routingReport.leadCollisionCount !== 0 ||
    testCase.routingReport.skippedBridgeCount !== 0
  ) {
    fail(`${tpl}: routing defects detected (${JSON.stringify(testCase.routingReport)})`);
  }

  // (a) axis alignment across process lines, bridge paths, off-page leads, impulse lines, and signal lines
  let diagonal = 0;
  for (const sheet of testCase.sheets) {
    if (
      !sheet.routingReport ||
      sheet.routingReport.obstacleCollisionCount !== 0 ||
      sheet.routingReport.unresolvedLineCount !== 0 ||
      sheet.routingReport.leadCollisionCount !== 0 ||
      sheet.routingReport.skippedBridgeCount !== 0
    ) {
      fail(`${tpl} sheet ${sheet.sheetNumber}: sheet routingReport defect (${JSON.stringify(sheet.routingReport)})`);
    }
    for (const seg of allPolylineSegments(sheet.svg)) {
      for (let i = 0; i < seg.length - 1; i++) {
        const dx = Math.abs(seg[i + 1][0] - seg[i][0]);
        const dy = Math.abs(seg[i + 1][1] - seg[i][1]);
        if (dx > EPS && dy > EPS) diagonal++;
      }
    }
    for (const pathObj of allLinePathData(sheet.svg)) {
      for (const [p1, p2] of pathObj.straightSegs) {
        const dx = Math.abs(p2[0] - p1[0]);
        const dy = Math.abs(p2[1] - p1[1]);
        if (dx > EPS && dy > EPS) diagonal++;
      }
    }
    for (const sm of sheet.svg.matchAll(
      /<path\b[^>]*\bclass="([^"]*\b(?:pid-offpage-lead|pid-impulse-line|pid-signal-line)\b[^"]*)"[^>]*>/g
    )) {
      const dm = sm[0].match(/\bd="([^"]+)"/);
      if (!dm) fail(`${tpl} sheet ${sheet.sheetNumber}: secondary path missing d attribute`);
      const clsTokens = sm[1].trim().split(/\s+/);
      const cls = clsTokens.find(
        (c) => c === 'pid-offpage-lead' || c === 'pid-impulse-line' || c === 'pid-signal-line'
      );
      if (!cls) continue;
      const parsed = parsePathD(dm[1], `${tpl} sheet ${sheet.sheetNumber} ${cls}`, cls === 'pid-offpage-lead');
      for (const [p1, p2] of parsed.straightSegs) {
        const dx = Math.abs(p2[0] - p1[0]);
        const dy = Math.abs(p2[1] - p1[1]);
        if (dx > EPS && dy > EPS) diagonal++;
      }
    }
  }
  if (diagonal > 0) fail(`${tpl}: ${diagonal} diagonal segments violate orthogonality`);
  checks++;

  // (b) well-formed XML stack rooted at svg + finite numeric coordinates on every sheet
  for (const sheet of testCase.sheets) {
    checkBalancedXmlAndNumbers(sheet.svg, `${tpl} sheet ${sheet.sheetNumber}`);
  }
  checks++;

  // (c) every line endpoint anchored on nozzle world point & >= 14mm nozzle stubs
  for (const sheet of testCase.sheets) {
    // Anchors are drawn from THIS sheet's own band only (bandIndexByTag, the
    // same lookup buildSheetView uses), and the line list is narrowed to the
    // intra-area lines the sheet actually renders — a cross-area line's far-end
    // nozzle lives on another sheet and must not vouch for endpoints here.
    const areaIndex = Number.isFinite(sheet.sheetIndex) ? sheet.sheetIndex : 0;
    const bandIdxByTag = sheet.layout && sheet.layout.bandIndexByTag ? sheet.layout.bandIndexByTag : null;
    const getBandIdx = (tag) => {
      if (!bandIdxByTag || !tag) return undefined;
      if (typeof bandIdxByTag.get === 'function') return bandIdxByTag.get(tag);
      return Object.prototype.hasOwnProperty.call(bandIdxByTag, tag) ? bandIdxByTag[tag] : undefined;
    };
    const hasBandMap = Boolean(
      bandIdxByTag &&
        (typeof bandIdxByTag.get === 'function' ? bandIdxByTag.size > 0 : Object.keys(bandIdxByTag).length > 0)
    );
    const ownBand = (t) => {
      if (!hasBandMap) return true;
      const idx = getBandIdx(t);
      return idx !== undefined && idx === areaIndex;
    };
    const anchorPts = new Set();
    for (const eq of sheet.layout?.equip || []) {
      if (hasBandMap && getBandIdx(eq.tag) === undefined) {
        fail(`${tpl} sheet ${sheet.sheetNumber}: equipment tag "${eq.tag}" missing from bandIndexByTag`);
      }
      if (!ownBand(eq.tag)) continue;
      for (const nzKey of Object.keys(eq.worldNozzles || {})) {
        anchorPts.add(`${Math.round(eq.worldNozzles[nzKey][0])},${Math.round(eq.worldNozzles[nzKey][1])}`);
      }
    }
    if (anchorPts.size === 0) fail(`${tpl} sheet ${sheet.sheetNumber}: no equipment worldNozzles found`);

    const sheetLineLayouts = (sheet.layout?.lineLayouts || []).filter((l) => {
      if (!l || !l.config) return false;
      const fromTag = typeof l.config.from === 'object' ? l.config.from && l.config.from.tag : l.config.fromTag || l.config.from;
      const toTag = typeof l.config.to === 'object' ? l.config.to && l.config.to.tag : l.config.toTag || l.config.to;
      if (hasBandMap && (getBandIdx(fromTag) === undefined || getBandIdx(toTag) === undefined)) {
        fail(
          `${tpl} sheet ${sheet.sheetNumber}: line ${l.config.lineNumber} references unknown bandIndexByTag tag (${fromTag} -> ${toTag})`
        );
      }
      return ownBand(fromTag) && ownBand(toTag);
    });
    for (const l of sheetLineLayouts) {
      const pStart = l.path[0];
      const pEnd = l.path[l.path.length - 1];
      const startKey = `${Math.round(pStart[0])},${Math.round(pStart[1])}`;
      const endKey = `${Math.round(pEnd[0])},${Math.round(pEnd[1])}`;
      if (!anchorPts.has(startKey)) {
        fail(`${tpl} sheet ${sheet.sheetNumber}: line ${l.config.lineNumber} start point (${startKey}) is not anchored on any equipment nozzle`);
      }
      if (!anchorPts.has(endKey)) {
        fail(`${tpl} sheet ${sheet.sheetNumber}: line ${l.config.lineNumber} end point (${endKey}) is not anchored on any equipment nozzle`);
      }
      const stub0 = Math.hypot(l.path[1][0] - pStart[0], l.path[1][1] - pStart[1]);
      const prevEnd = l.path[l.path.length - 2];
      const stub1 = Math.hypot(pEnd[0] - prevEnd[0], pEnd[1] - prevEnd[1]);
      if (stub0 < 14 - EPS || stub1 < 14 - EPS) {
        fail(`${tpl} sheet ${sheet.sheetNumber}: line ${l.config.lineNumber} nozzle stub < 14mm (${stub0.toFixed(2)}, ${stub1.toFixed(2)})`);
      }
    }

    for (const pts of allPolylineSegments(sheet.svg)) {
      const startKey = `${Math.round(pts[0][0])},${Math.round(pts[0][1])}`;
      const endKey = `${Math.round(pts[pts.length - 1][0])},${Math.round(pts[pts.length - 1][1])}`;
      if (!anchorPts.has(startKey) || !anchorPts.has(endKey)) {
        fail(
          `${tpl} sheet ${sheet.sheetNumber}: rendered polyline endpoint (${startKey} -> ${endKey}) not in anchorPts`
        );
      }
    }
    for (const pathObj of allLinePathData(sheet.svg)) {
      const v = pathObj.vertices;
      const startKey = `${Math.round(v[0][0])},${Math.round(v[0][1])}`;
      const endKey = `${Math.round(v[v.length - 1][0])},${Math.round(v[v.length - 1][1])}`;
      if (!anchorPts.has(startKey) || !anchorPts.has(endKey)) {
        fail(
          `${tpl} sheet ${sheet.sheetNumber}: rendered path ${pathObj.lineNumber} endpoint (${startKey} -> ${endKey}) not in anchorPts`
        );
      }
    }
  }
  checks++;

  // (d) zero un-bridged crossings, zero detached valves/arrows, zero overlapping bubbles, pills, or plot text
  // Full tfStack-aware transform evaluation across all nested <g> groups
  for (const sheet of testCase.sheets) {
    const { plotLeft, plotRight, plotTop, plotBottom } = sheet.layout;
    const svg = sheet.svg;
    const { pipeSegs, bubbles, textBoxes, pillBoxes, diamondBoxes } = collectPlotPrimitives(
      svg,
      { plotLeft, plotRight, plotTop, plotBottom },
      `${tpl} sheet ${sheet.sheetNumber}`
    );
    for (const b of bubbles) {
      for (const s of pipeSegs) {
        if (ptSegDist(b.cx, b.cy, s) < b.r - 0.5) {
          fail(`${tpl} sheet ${sheet.sheetNumber}: bubble at (${b.cx.toFixed(1)}, ${b.cy.toFixed(1)}) collides with pipe`);
        }
      }
    }
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        if (Math.hypot(bubbles[i].cx - bubbles[j].cx, bubbles[i].cy - bubbles[j].cy) < bubbles[i].r + bubbles[j].r - 0.1) {
          fail(`${tpl} sheet ${sheet.sheetNumber}: overlapping instrument bubbles`);
        }
      }
    }
    for (let i = 0; i < pillBoxes.length; i++) {
      const a = pillBoxes[i];
      for (let j = i + 1; j < pillBoxes.length; j++) {
        const b = pillBoxes[j];
        if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.2 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0.2) {
          fail(`${tpl} sheet ${sheet.sheetNumber}: overlapping callout pills`);
        }
      }
      for (const d of diamondBoxes) {
        if (Math.min(a.x2, d.x2) - Math.max(a.x1, d.x1) > 0.2 && Math.min(a.y2, d.y2) - Math.max(a.y1, d.y1) > 0.2) {
          fail(`${tpl} sheet ${sheet.sheetNumber}: callout pill overlaps stream diamond`);
        }
      }
    }
    for (let i = 0; i < textBoxes.length; i++) {
      for (let j = i + 1; j < textBoxes.length; j++) {
        const a = textBoxes[i];
        const b = textBoxes[j];
        if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.2 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0.2) {
          fail(`${tpl} sheet ${sheet.sheetNumber}: overlapping plot text "${a.str}" and "${b.str}"`);
        }
      }
    }
  }
  checks++;
}

if (require.main === module) {
  for (const testCase of cases) {
    runCaseChecks(testCase);
    // FIP-12: surface off-page lead collision counts explicitly (0 must be
    // a measured count, not an unchecked claim).
    console.log(
      `pid_qa: ${testCase.label}: leadCollisionCount=${testCase.routingReport ? testCase.routingReport.leadCollisionCount : 'missing'} ` +
        `obstacleCollisionCount=${testCase.routingReport ? testCase.routingReport.obstacleCollisionCount : 'missing'} ` +
        `per-sheet leadCollisionCounts=[${testCase.sheets
          .map((s) => (s.routingReport ? s.routingReport.leadCollisionCount : 'missing'))
          .join(',')}]`
    );
  }
  console.log(`pid_qa: ${checks} structural & drafting gate groups exercised OK (lngPlantTemplate, oilGasProductionTemplate, LngCcpp33MwEngine 6 sheets)`);
  console.log('pid_qa: PASS');
}

module.exports = {
  EPS,
  fail,
  allPolylineSegments,
  parsePathD,
  allLinePathData,
  checkBalancedXmlAndNumbers,
  parseTransform,
  applyTf,
  applyTfBox,
  ptSegDist,
  buildCases,
  runCaseChecks,
  collectPlotPrimitives,
  decodeXmlEntities
};
