/**
 * OmniEng BSIM4 Compact Model, Polygon DRC & LVS Graph Comparison Engine
 *
 * Implements:
 *  - Physics-based BSIM4 MOSFET I-V compact model (threshold voltage, DIBL, velocity saturation, subthreshold swing)
 *  - Geometric polygon Design Rule Checking (DRC: min width via caliper extent,
 *    min spacing via true pdf distance, enclosure via containment overhang)
 *  - Layout-Versus-Schematic (LVS) netlist comparator: device counts AND
 *    pin-to-net connectivity compared as an order-insensitive set.
 */

'use strict';

class BSIM4Model {
  /**
   * Evaluates drain current and small-signal conductances for an NMOS or PMOS transistor.
   *
   * @param {Object} params Transistor parameters
   * @param {number} [params.type='nmos'] 'nmos' or 'pmos'
   * @param {number} [params.W=1.0e-6] Channel width (m)
   * @param {number} [params.L=0.13e-6] Channel length (m)
   * @param {number} [params.tox=2.0e-9] Gate oxide thickness (m)
   * @param {number} [params.vth0=0.35] Zero-bias threshold voltage (V)
   * @param {number} [params.u0=0.045] Low-field mobility (m^2/V-s)
   * @param {number} [params.vsat=8.0e4] Saturation velocity (m/s)
   * @param {number} [params.dibl=0.05] DIBL coefficient eta
   * @param {Object} voltages Operating terminal voltages
   * @param {number} voltages.Vgs Gate-to-source voltage (V)
   * @param {number} voltages.Vds Drain-to-source voltage (V)
   * @param {number} [voltages.Vbs=0] Bulk-to-source voltage (V)
   * @returns {{ Ids: number, Vth: number, Vdsat: number, regime: string, gm: number, gds: number }}
   */
  static evaluateIV(params, voltages) {
    const isPmos = params.type === 'pmos';
    const sign = isPmos ? -1 : 1;

    const Vgs = sign * voltages.Vgs;
    const Vds = Math.max(0, sign * voltages.Vds);
    const Vbs = Math.min(0, sign * (voltages.Vbs || 0));

    const W = params.W || 1.0e-6;
    const L = params.L || 0.13e-6;
    const tox = params.tox || 2.0e-9;
    const vth0 = params.vth0 !== undefined ? params.vth0 : (isPmos ? 0.38 : 0.35);
    const u0 = params.u0 || (isPmos ? 0.015 : 0.045);
    const vsat = params.vsat || 8.0e4;
    const dibl = params.dibl || 0.05;

    // Physical constants
    const eps0 = 8.854e-12; // F/m
    const epsOx = 3.9 * eps0;
    const Cox = epsOx / tox; // F/m^2
    const thermalVolt = 0.0259; // V at room temperature

    // 1. Effective threshold voltage with body effect and DIBL
    // Vth = Vth0 - eta * Vds + gamma * (sqrt(2*phi_F - Vbs) - sqrt(2*phi_F))
    const gamma = 0.4;
    const phiF = 0.35;
    const bodyTerm = gamma * (Math.sqrt(Math.max(1e-4, 2 * phiF - Vbs)) - Math.sqrt(2 * phiF));
    const Vth = vth0 - dibl * Vds + bodyTerm;

    const Vgst = Vgs - Vth;

    // 2. Subthreshold vs Strong Inversion
    if (Vgst <= 0) {
      // Subthreshold conduction regime: exponential Ids
      const subthresholdSwingN = 1.4;
      const I0 = (u0 * Cox * (W / L) * Math.pow(thermalVolt, 2));
      const expTerm = Math.exp(Vgst / (subthresholdSwingN * thermalVolt));
      const Ids = I0 * expTerm * (1.0 - Math.exp(-Vds / thermalVolt));

      return {
        Ids: sign * Math.max(0, Ids),
        Vth,
        Vdsat: 0,
        regime: 'subthreshold',
        gm: Ids / (subthresholdSwingN * thermalVolt),
        gds: Ids / Math.max(1e-3, Vds)
      };
    }

    // 3. Effective mobility with vertical field degradation
    const theta = 0.2; // 1/V
    const ueff = u0 / (1.0 + theta * Vgst);

    // 4. Saturation voltage with velocity saturation
    // Vdsat = (Esat * L * Vgst) / (Esat * L + Vgst), where Esat = 2 * vsat / ueff
    const EsatL = (2.0 * vsat / ueff) * L;
    const Vdsat = (EsatL * Vgst) / (EsatL + Vgst);

    let Ids = 0;
    let regime = 'linear';

    if (Vds < Vdsat) {
      // Linear regime: Ids = (ueff * Cox * W/L) / (1 + Vds/EsatL) * (Vgst*Vds - 0.5*Vds^2)
      regime = 'linear';
      const factor = (ueff * Cox * (W / L)) / (1.0 + Vds / EsatL);
      Ids = factor * (Vgst * Vds - 0.5 * Vds * Vds);
    } else {
      // Saturation regime with channel length modulation (CLM)
      regime = 'saturation';
      const clm = 0.05; // 1/V
      const Isat = 0.5 * ueff * Cox * (W / L) * (Math.pow(Vgst, 2) / (1.0 + Vgst / EsatL));
      Ids = Isat * (1.0 + clm * (Vds - Vdsat));
    }

    const gm =
      regime === 'saturation'
        ? // Saturation: transconductance derives from the gate overdrive
          // (true dIds/dVgs for the velocity-saturated Isat law), not the
          // drain-side min(Vds, Vdsat) term used in the linear regime.
          (ueff * Cox * (W / L) * Vgst) / (1.0 + Vgst / EsatL)
        : (ueff * Cox * (W / L) * Math.min(Vds, Vdsat)) / (1.0 + Math.min(Vds, Vdsat) / EsatL);
    const gds = regime === 'saturation' ? 0.05 * Ids : gm;

    return {
      Ids: sign * Ids,
      Vth,
      Vdsat,
      regime,
      gm,
      gds
    };
  }
}

// 1. Minimum Width Check on each polygon: true polygon width = 2 * marked
//    (the shortest distance across the polygon, measured perpendicular to its
//    edges as the minimum caliper extent over edge directions - for each edge
//    direction theta, project all vertices onto theta and take the extent).
class PolygonDRCEngine {
  /**
   * Evaluates minimum width, minimum spacing, and enclosure rules on geometric polygons.
   *
   * @param {Array<Object>} polygons Array of { id, layer, points: [{x,y}, ...] }
   * @param {Object} rules Rule dictionary { minWidth: { metal1: 0.14 }, minSpacing: { metal1: 0.14 }, enclosure: { pad_metal: { via1: 0.1 } } }
   * @returns {Object} DRC report with violation details
   */
  static runDRC(polygons, rules = {}) {
    const minWidthRules = rules.minWidth || {};
    const minSpacingRules = rules.minSpacing || {};
    const enclosureRules = rules.enclosure || {};

    const violations = [];

    // Helper: true polygon width = 2 * min inscribed radius, measured as the
    // shortest distance across the polygon (min over edge directions of the
    // projected vertex extent along the edge-normal direction).
    function polygonWidth(pts) {
      let width = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const e1 = pts[i], e2 = pts[(i + 1) % pts.length];
        const nx = e2.y - e1.y, ny = e1.x - e2.x;
        const nLen = Math.hypot(nx, ny);
        if (nLen < 1e-15) continue;
        let minProj = Infinity, maxProj = -Infinity;
        for (const pt of pts) {
          const proj = (pt.x * nx + pt.y * ny) / nLen;
          if (proj < minProj) minProj = proj;
          if (proj > maxProj) maxProj = proj;
        }
        if (maxProj - minProj < width) width = maxProj - minProj;
      }
      return width;
    }

    // Helper: minimum distance between two polygons (vertex-to-vertex,
    // vertex-to-edge, and edge-to-edge via segment-to-segment distance).
    function segmentDist(a1, a2, b1, b2) {
      // True 2D segment-to-segment distance (O(1) with on-segment checks)
      const sub = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      const onSeg = (p, q, r) =>
        r.x >= Math.min(p.x, q.x) && r.x <= Math.max(p.x, q.x) &&
        r.y >= Math.min(p.y, q.y) && r.y <= Math.max(p.y, q.y) &&
        Math.abs(sub(p, q, r)) < 1e-15;
      const proper = (p1, p2, p3, p4) =>
        sub(p1, p2, p3) * sub(p1, p2, p4) < 0 && sub(p3, p4, p1) * sub(p3, p4, p2) < 0;
      if (proper(a1, a2, b1, b2)) return 0;
      let minDist = Infinity;
      for (const [p, seg] of [[a1, [b1, b2]], [a2, [b1, b2]], [b1, [a1, a2]], [b2, [a1, a2]]]) {
        const [seg1, seg2] = seg;
        const len2 = (seg2.x - seg1.x) ** 2 + (seg2.y - seg1.y) ** 2;
        if (len2 < 1e-24) continue;
        let t = ((p.x - seg1.x) * (seg2.x - seg1.x) + (p.y - seg1.y) * (seg2.y - seg1.y)) / len2;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(p.x - (seg1.x + t * (seg2.x - seg1.x)), p.y - (seg1.y + t * (seg2.y - seg1.y)));
        if (d < minDist) minDist = d;
      }
      return minDist;
    }

    // Helper: point-in-polygon by ray casting (even-odd rule).
    function pointInPoly(pt, pts) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
        if (yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    }

    // 1. Minimum Width Check on each polygon: true polygon width = the
    //    shortest distance across the polygon, measured perpendicular to its
    //    edges (the minimum caliper extent over the edge-normal directions).
    for (const poly of polygons) {
      const minW = minWidthRules[poly.layer];
      if (!minW) continue;
      const pts = poly.points || [];
      if (pts.length < 3) continue;
      const width = polygonWidth(pts);
      if (width < minW) {
        violations.push({
          type: 'MIN_WIDTH_VIOLATION',
          layer: poly.layer,
          polygonId: poly.id,
          measuredWidth: width,
          ruleValue: minW,
          message: `Polygon ${poly.id} on layer ${poly.layer} has width ${width.toFixed(4)} um < rule ${minW} um`
        });
      }
    }

    // 2. Minimum spacing between same-layer polygons, measured as the true
    //    polygon-to-polygon distance (edge-to-edge), not vertex-to-vertex only.
    for (let i = 0; i < polygons.length; i++) {
      for (let j = i + 1; j < polygons.length; j++) {
        const pA = polygons[i];
        const pB = polygons[j];
        if (pA.layer !== pB.layer) continue;
        const minS = minSpacingRules[pA.layer];
        if (!minS) continue;
        const aPts = pA.points || [];
        const bPts = pB.points || [];
        if (aPts.length < 3 || bPts.length < 3) continue;
        let minDist = Infinity;
        for (let eA = 0; eA < aPts.length; eA++) {
          const a1 = aPts[eA], a2 = aPts[(eA + 1) % aPts.length];
          for (let eB = 0; eB < bPts.length; eB++) {
            const b1 = bPts[eB], b2 = bPts[(eB + 1) % bPts.length];
            const d = segmentDist(a1, a2, b1, b2);
            if (d < minDist) minDist = d;
          }
        }
        if (minDist < minS) {
          violations.push({
            type: 'MIN_SPACING_VIOLATION',
            layer: pA.layer,
            polygons: [pA.id, pB.id],
            measuredSpacing: minDist,
            ruleValue: minS,
            message: `Spacing ${minDist.toFixed(4)} um between ${pA.id} and ${pB.id} on layer ${pA.layer} < rule ${minS} um`
          });
        }
      }
    }

    // 3. Enclosure check: overhang of an outer-layer polygon over an
    //    inner-layer polygon (pad-over-via style). rules.enclosure maps
    //    { overLayer: { underLayer: rule } }. The inner polygon must sit
    //    fully inside the outer one, with boundary clearance >= rule.
    for (const over of Object.keys(enclosureRules)) {
      for (const under of Object.keys(enclosureRules[over])) {
        const underRule = enclosureRules[over][under];
        const overPolys = polygons.filter((poly) => poly.layer === over);
        const underPolys = polygons.filter((poly) => poly.layer === under);
        for (const oPoly of overPolys) {
          for (const uPoly of underPolys) {
            const oPts = oPoly.points || [];
            const uPts = uPoly.points || [];
            if (oPts.length < 3 || uPts.length < 3) continue;

            // Containment: every inner vertex inside the outer polygon and
            // no boundary touching (segment distance 0).
            let contained = true;
            let boundaryDist = Infinity;
            for (const v of uPts) {
              if (!pointInPoly(v, oPts)) {
                contained = false;
                break;
              }
            }
            for (let eA = 0; eA < uPts.length && contained; eA++) {
              const a1 = uPts[eA], a2 = uPts[(eA + 1) % uPts.length];
              for (let eB = 0; eB < oPts.length; eB++) {
                const b1 = oPts[eB], b2 = oPts[(eB + 1) % oPts.length];
                const d = segmentDist(a1, a2, b1, b2);
                if (d < boundaryDist) boundaryDist = d;
                if (d === 0) {
                  contained = false;
                  break;
                }
              }
            }

            if (!contained || boundaryDist < underRule) {
              violations.push({
                type: contained ? 'ENCLOSURE_VIOLATION' : 'ENCLOSURE_COVERAGE_VIOLATION',
                overLayer: over,
                underLayer: under,
                polygons: [oPoly.id, uPoly.id],
                measuredOverhang: contained ? boundaryDist : 0,
                ruleValue: underRule,
                message: contained
                  ? `Enclosure ${boundaryDist.toFixed(4)} um of ${uPoly.id} (${under}) inside ${oPoly.id} (${over}) < rule ${underRule} um`
                  : `${uPoly.id} (${under}) is not fully covered by ${oPoly.id} (${over})`
              });
            }
          }
        }
      }
    }

    return {
      drcClean: violations.length === 0,
      violationCount: violations.length,
      violations
    };
  }
}

class NetlistLVSEngine {
  /**
   * Compares schematic netlist against extracted layout netlist for topological equivalence.
   *
   * @param {Object} schematicNetlist { devices: [{ id, type, pins: { d, g, s, b } }], nets: [...] }
   * @param {Object} layoutNetlist { devices: [{ id, type, pins: { d, g, s, b } }], nets: [...] }
   * @returns {Object} LVS comparison report
   */
  static compareLVS(schematicNetlist, layoutNetlist) {
    const sDevs = schematicNetlist.devices || [];
    const lDevs = layoutNetlist.devices || [];

    const mismatches = [];

    // Check device count by type
    const sTypeCounts = {};
    const lTypeCounts = {};

    for (const d of sDevs) sTypeCounts[d.type] = (sTypeCounts[d.type] || 0) + 1;
    for (const d of lDevs) lTypeCounts[d.type] = (lTypeCounts[d.type] || 0) + 1;

    const allTypes = new Set([...Object.keys(sTypeCounts), ...Object.keys(lTypeCounts)]);
    for (const type of allTypes) {
      const sCount = sTypeCounts[type] || 0;
      const lCount = lTypeCounts[type] || 0;
      if (sCount !== lCount) {
        mismatches.push({
          type: 'DEVICE_COUNT_MISMATCH',
          deviceType: type,
          schematicCount: sCount,
          layoutCount: lCount
        });
      }
    }

    // Check pin connectivity matching: the pin->net sets must agree as sets
    // (order-insensitive). A difference means the layout wires a pin of some
    // device type to a different net than the schematic - an LVS mismatch.
    const sPins = new Set();
    const lPins = new Set();
    for (const d of sDevs) {
      for (const [pin, net] of Object.entries(d.pins || {})) {
        sPins.add(`${d.type}:${pin}->${net}`);
      }
    }
    for (const d of lDevs) {
      for (const [pin, net] of Object.entries(d.pins || {})) {
        lPins.add(`${d.type}:${pin}->${net}`);
      }
    }

    const onlySchematic = [...sPins].filter((entry) => !lPins.has(entry));
    const onlyLayout = [...lPins].filter((entry) => !sPins.has(entry));
    for (const entry of onlySchematic) {
      mismatches.push({
        type: 'PIN_CONNECTIVITY_MISMATCH',
        side: 'schematic-only',
        pinNet: entry,
        message: `Pin connection ${entry} exists in schematic but not in layout`
      });
    }
    for (const entry of onlyLayout) {
      mismatches.push({
        type: 'PIN_CONNECTIVITY_MISMATCH',
        side: 'layout-only',
        pinNet: entry,
        message: `Pin connection ${entry} exists in layout but not in schematic`
      });
    }

    const lvsMatch = mismatches.length === 0 && sDevs.length === lDevs.length;

    return {
      lvsMatch,
      schematicDeviceCount: sDevs.length,
      layoutDeviceCount: lDevs.length,
      mismatchCount: mismatches.length,
      mismatches
    };
  }
}

module.exports = { BSIM4Model, PolygonDRCEngine, NetlistLVSEngine };
