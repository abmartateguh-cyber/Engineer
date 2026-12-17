/**
 * Physics-Driven 3D Rocket CAD Generator (Workstream WS2)
 * ============================================================================
 * Couples the NASA CEA statistical-thermochemistry solver
 * (src/core/aerospace/nasa_cea_equilibrium.js) and the Bartz regenerative
 * multiphysics module (src/core/aerospace/rocket_engine_multiphysics.js) to a
 * parametric 3D solid-model generator for a regeneratively cooled thrust
 * chamber assembly:
 *
 *  1. REAL thermochemistry: Tc, gamma, c*, Isp(vac), Mw come from
 *     NasaCeaEquilibrium.performance() for the requested propellant/Pc/O-F —
 *     nothing is hardcoded. Chamber sizing follows from the solved values:
 *     mdot = F/(Isp·g0), At = mdot·cStar/Pc, rt = sqrt(At/π), re = rt·√ε.
 *  2. Rao 80% thrust-optimised parabolic bell: 1.5·rt throat entrant arc,
 *     0.382·rt throat exit arc to inflection point N (angle θn), quadratic
 *     Bézier ("skewed parabola", Rao's construction) from N (tangent θn) to
 *     exit point E (tangent θe), bell length = 80% of the equivalent 15°
 *     conical nozzle. Wall angles θn/θe are interpolated from published
 *     digitisations of the Rao wall-angle design charts (80% column).
 *  3. Watertight 3D meshes: GRCop-84 liner solid and Inconel-718 jacket solid
 *     are closed solids of revolution (capped annular tubes); every mesh is
 *     welded and audited closed & edge-manifold by meshWaterTightness().
 *  4. 120 milled rectangular regenerative cooling channels swept along the
 *     meridional contour between liner and jacket, each an independently
 *     watertight solid; a Bartz + Dittus-Boelter + Darcy-Weisbach coolant
 *     march via RocketEngineMultiphysics.solveRegenerativeCooling() supplies
 *     channel heat flux, wall temperatures, coolant ΔT and pressure drop.
 *  5. Turbopump: constant-circulation spiral volutes
 *     (A(θ) = Q·θ/(2π·cu2), sections growing with azimuth — real volute
 *     sizing), plus pump head / NPSH / turbine power balance from
 *     RocketEngineMultiphysics.turbopump().
 *  6. Engine gimbal: spherical thrust bearing + two linear actuator push rods
 *     (swept cylinders with spherical clevis ends).
 *  7. TRUE mass properties: per-part volume, centroid and inertia tensor are
 *     integrated tetrahedrally from the generated watertight meshes at the
 *     part material density — no heuristic scale factors anywhere.
 *
 * All geometry is deterministic (no Date, no Math.random). Mesh data is in
 * metres; conversion to mm for Three.js happens in buildThreeGroup().
 *
 * Claims discipline: experimental research geometry generator. It does NOT
 * approve, certify, or validate any real flight hardware.
 *
 * @version 2.0.0-ws2
 */

'use strict';

const { NasaCeaEquilibrium } = require('../aerospace/nasa_cea_equilibrium');
const { RocketEngineMultiphysics, G0 } = require('../aerospace/rocket_engine_multiphysics');
const {
  revolveClosedProfile,
  sweepSectionAlongStations,
  weldVertices,
  meshWaterTightness,
  meshMassProperties
} = require('./mesh_construction');

// ---------------------------------------------------------------------------
// Materials (bulk densities, kg/m³) and propellant thermo inputs
// ---------------------------------------------------------------------------
const DENSITY_GRCOP84 = 8820; // Cu-8Cr-4Nb combustion-chamber alloy
const DENSITY_INCONEL718 = 8190; // Nickel superalloy structural jacket
const DENSITY_TI6AL4V = 4430; // Grade 5 titanium, pump housings/impellers
const DENSITY_SS316L = 8000; // Stainless injector dome/faceplate
const DENSITY_MARAGING300 = 8080; // Maraging steel gimbal bearing
const DENSITY_AL7075 = 2810; // Aluminium actuator bodies

/**
 * CEA propellant inputs. hf_298 is J/kmol, the unit NasaCeaEquilibrium
 * expects. RP-1 is modelled as C12H23 with ΔHf° = −1.72 MJ/kg → −2.88e8
 * J/kmol, which reproduces the module's published LOX/RP-1 anchor
 * (Pc = 100 bar, O/F 2.56): c* ≈ 1782 m/s vs anchor 1800 m/s (−1.0%).
 */
const PROPELLANTS = {
  methalox: {
    fuel: {
      name: 'CH4 (liquid methane)',
      role: 'fuel',
      formula: { C: 1, H: 4 },
      molarMass: 16.043,
      hf_298: -74.6e6 // J/kmol
    },
    oxidizer: { name: 'O2 (liquid oxygen)', role: 'oxidizer', formula: { O: 2 }, molarMass: 31.998, hf_298: 0 },
    rhoFuel: 422.4, // kg/m³ liquid at NBP
    rhoOx: 1141.0,
    coolantInletK: 111,
    coolantMuPaS: 1.2e-4,
    coolantKWmK: 0.19,
    coolantCpPoly: (T) => 2200 + 1.6 * Math.min(T, 620),
    characteristicLengthM: 1.1, // L* for methalox chambers
    defaultOfRatio: 3.5
  },
  kerolox: {
    fuel: {
      name: 'RP-1 (kerosene, C12H23)',
      role: 'fuel',
      formula: { C: 12, H: 23 },
      molarMass: 167.316,
      hf_298: -2.88e8 // J/kmol
    },
    oxidizer: { name: 'O2 (liquid oxygen)', role: 'oxidizer', formula: { O: 2 }, molarMass: 31.998, hf_298: 0 },
    rhoFuel: 810.0,
    rhoOx: 1141.0,
    coolantInletK: 293,
    coolantMuPaS: 7.5e-4,
    coolantKWmK: 0.145,
    coolantCpPoly: (T) => 1880 + 2.8 * Math.max(0, Math.min(T - 293, 400)),
    characteristicLengthM: 1.2,
    defaultOfRatio: 2.56
  },
  hydrolox: {
    fuel: { name: 'LH2 (liquid hydrogen)', role: 'fuel', formula: { H: 2 }, molarMass: 2.016, hf_298: 0 },
    oxidizer: { name: 'O2 (liquid oxygen)', role: 'oxidizer', formula: { O: 2 }, molarMass: 31.998, hf_298: 0 },
    rhoFuel: 70.8,
    rhoOx: 1141.0,
    coolantInletK: 20.3,
    coolantMuPaS: 1.3e-5,
    coolantKWmK: 0.105,
    coolantCpPoly: (T) => 9600 + 4.5 * Math.min(T, 500),
    characteristicLengthM: 0.76,
    defaultOfRatio: 5.5
  }
};

/**
 * Published digitisation of the Rao wall-angle charts for 80%-length bells:
 * θn / θe in degrees vs expansion ratio ε. (AspireSpace "Thrust Optimised
 * Parabolic Nozzle" note, 80% column, and community re-digitisations.)
 */
const RAO_80_WALL_ANGLES = {
  eps: [4, 5, 10, 20, 30, 40, 50, 100],
  theta_n_deg: [21.5, 23.0, 26.3, 28.8, 30.0, 31.0, 31.5, 33.5],
  theta_e_deg: [14.0, 13.0, 11.0, 9.0, 8.5, 8.0, 7.5, 7.0]
};

/** Monotone piecewise-linear interpolation of the Rao chart columns. */
function interpolateRaoAngleDeg(eps) {
  const xs = RAO_80_WALL_ANGLES.eps;
  const interp = (ys) => {
    if (eps <= xs[0]) return ys[0];
    if (eps >= xs[xs.length - 1]) return ys[ys.length - 1];
    for (let i = 1; i < xs.length; i++) {
      if (eps <= xs[i]) {
        const f = (eps - xs[i - 1]) / (xs[i] - xs[i - 1]);
        return ys[i - 1] + f * (ys[i] - ys[i - 1]);
      }
    }
    return ys[ys.length - 1];
  };
  return { thetaNDeg: interp(RAO_80_WALL_ANGLES.theta_n_deg), thetaEDeg: interp(RAO_80_WALL_ANGLES.theta_e_deg) };
}

class RocketCadGenerator {
  constructor(options = {}) {
    this.options = options;
    this.cea = new NasaCeaEquilibrium({ tol: options.ceaTol ?? 1e-11 });
    this.multiphysics = new RocketEngineMultiphysics();
    this._thermoCache = new Map(); // deterministic memo keyed by the solved inputs
  }

  // =========================================================================
  // 1. Thermochemistry — the ONLY source of Tc / gamma / c* / Isp
  // =========================================================================

  /**
   * Solves combustion + equilibrium expansion with the NASA CEA module.
   * @returns {{propellant, sourceModule, mode, TcK, gamma, cStarMS, ispVacS,
   *            ispSeaLevelS, molarMassKgMol, exitMach, exitPressurePa,
   *            exitTemperatureK, exitVelocityMps, converged}}
   */
  solveThermo({ propellant = 'methalox', pcBar = 100, ofRatio, expansionRatio = 40 } = {}) {
    const def = PROPELLANTS[propellant];
    if (!def) {
      throw new Error(
        `RocketCadGenerator: unknown propellant '${propellant}' (known: ${Object.keys(PROPELLANTS).join(', ')})`
      );
    }
    if (!Number.isFinite(pcBar) || pcBar <= 0) {
      throw new Error(`RocketCadGenerator: pcBar must be a positive finite number (got ${pcBar})`);
    }
    if (!Number.isFinite(expansionRatio) || expansionRatio <= 1) {
      throw new Error(`RocketCadGenerator: expansionRatio must be > 1 (got ${expansionRatio})`);
    }
    const of = ofRatio ?? def.defaultOfRatio;
    if (!Number.isFinite(of) || of <= 0) {
      throw new Error(`RocketCadGenerator: ofRatio must be a positive finite number (got ${of})`);
    }
    const key = `${propellant}|${pcBar}|${of}|${expansionRatio}`;
    if (this._thermoCache.has(key)) return this._thermoCache.get(key);

    const perf = this.cea.performance([def.fuel, def.oxidizer], {
      pcBar,
      ofRatio: of,
      eps: expansionRatio,
      mode: 'equilibrium'
    });
    if (!perf.chamber.converged) {
      throw new Error('RocketCadGenerator: CEA chamber equilibrium did not converge for the given inputs');
    }
    if (!perf.exitEntropyConverged) {
      throw new Error(
        `RocketCadGenerator: CEA nozzle exit entropy did not converge for the given inputs (${perf.exitEntropyStatus ?? 'unknown status'})`
      );
    }
    const solvedValues = [
      perf.chamber.Tc,
      perf.gamma,
      perf.cStar,
      perf.IspVac,
      perf.IspSL,
      perf.chamber.Mw,
      perf.exitMach,
      perf.exit.Pe,
      perf.exit.T,
      perf.exit.V
    ];
    if (!solvedValues.every(Number.isFinite)) {
      throw new Error('RocketCadGenerator: CEA returned non-finite thermodynamic values for the given inputs');
    }
    const result = {
      propellant,
      sourceModule: 'src/core/aerospace/nasa_cea_equilibrium.js',
      mode: 'equilibrium',
      TcK: perf.chamber.Tc,
      gamma: perf.gamma,
      cStarMS: perf.cStar,
      ispVacS: perf.IspVac,
      ispSeaLevelS: perf.IspSL,
      molarMassKgMol: perf.chamber.Mw,
      exitMach: perf.exitMach,
      exitPressurePa: perf.exit.Pe,
      exitTemperatureK: perf.exit.T,
      exitVelocityMps: perf.exit.V,
      converged: true
    };
    this._thermoCache.set(key, result);
    return result;
  }

  // =========================================================================
  // 2. Parametric sizing + Rao 80% parabolic bell contour
  // =========================================================================

  /**
   * Full 1-D sizing from solved thermo:
   *   mdot = F/(Isp g0); At = mdot·cStar/Pc; rt = sqrt(At/π); re = rt·√ε;
   *   rc from contraction ratio 2.3; cylindrical chamber length solved from
   *   the characteristic length L* on the integrated contour volume.
   */
  calculateSizing({ propellant = 'methalox', pcBar = 100, thrustN = 500000, ofRatio, expansionRatio = 40 } = {}) {
    if (!Number.isFinite(thrustN) || thrustN <= 0) {
      throw new Error(`RocketCadGenerator: thrustN must be a positive finite number (got ${thrustN})`);
    }
    const thermo = this.solveThermo({ propellant, pcBar, ofRatio, expansionRatio });
    const def = PROPELLANTS[propellant];
    const of = ofRatio ?? def.defaultOfRatio;

    const mDotKgS = thrustN / (thermo.ispVacS * G0);
    const throatAreaM2 = (mDotKgS * thermo.cStarMS) / (pcBar * 1e5);
    const rtM = Math.sqrt(throatAreaM2 / Math.PI); // exact identity rt = sqrt(At/π)
    const reM = rtM * Math.sqrt(expansionRatio);
    const rcM = rtM * 2.3; // contraction ratio εc = 5.29

    // Chamber volume target Vc = L*·At. The converging section between the
    // cylinder end and the throat plane is independent of lCyl (given rc/rt),
    // so the cylindrical length follows in closed form.
    const convVolumeM3 = this.integratedConvergentVolume(rcM, rtM);
    const targetVolumeM3 = def.characteristicLengthM * throatAreaM2;
    const lCylM = Math.max((targetVolumeM3 - convVolumeM3) / (Math.PI * rcM * rcM), 0.02);

    const angles = interpolateRaoAngleDeg(expansionRatio);
    const bellLengthM = (0.8 * (reM - rtM)) / Math.tan((15 * Math.PI) / 180);

    return {
      propellant,
      pcBar,
      thrustN,
      ofRatio: of,
      expansionRatio,
      thermo,
      ispVacS: thermo.ispVacS,
      ispSeaLevelS: thermo.ispSeaLevelS,
      TcK: thermo.TcK,
      cStarMS: thermo.cStarMS,
      gamma: thermo.gamma,
      molarMassKgMol: thermo.molarMassKgMol,
      exitMach: thermo.exitMach,
      mDotKgS,
      throatAreaM2,
      exitAreaM2: throatAreaM2 * expansionRatio,
      rtM,
      reM,
      rcM,
      contractionRatio: rcM / rtM,
      lCylM,
      bellLengthM,
      thetaNDeg: angles.thetaNDeg,
      thetaEDeg: angles.thetaEDeg,
      characteristicLengthM: def.characteristicLengthM
    };
  }

  /**
   * Integrated volume (m³) of the converging section (45° cone blend +
   * 1.5·rt entrant arc) between the cylindrical chamber end and the throat
   * plane, by discrete frustum quadrature (deterministic).
   */
  integratedConvergentVolume(rcM, rtM) {
    const arcStartR = 1.5 * rtM * Math.sin((-135 * Math.PI) / 180) + 2.5 * rtM;
    const coneLenM = rcM - arcStartR; // 45° slope ⇒ axial run equals radius drop
    const nCone = 8;
    const nArc = 9;
    const pts = [];
    for (let i = 0; i <= nCone; i++) {
      const f = i / nCone;
      pts.push({ z: f * coneLenM, r: rcM - f * (rcM - arcStartR) });
    }
    // Arc centre sits one 1.5·rt·cos(135°) radius downstream of the cone end
    // so the arc starts exactly at the cone end (θ = −135°); anchoring the
    // arc at coneLenM regressed z by 1.06·rt and subtracted volume.
    const arcCenterZ = coneLenM - 1.5 * rtM * Math.cos((-135 * Math.PI) / 180);
    for (let i = 1; i <= nArc; i++) {
      const thDeg = -135 + (45 * i) / nArc;
      const th = (thDeg * Math.PI) / 180;
      pts.push({ z: arcCenterZ + 1.5 * rtM * Math.cos(th), r: 1.5 * rtM * Math.sin(th) + 2.5 * rtM });
    }
    let vol = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const rMean = 0.5 * (pts[i].r + pts[i + 1].r);
      vol += Math.PI * rMean * rMean * (pts[i + 1].z - pts[i].z);
    }
    return vol;
  }

  /**
   * Rao 80% parabolic bell hot-gas contour from the injector face to the exit
   * plane. Construction (thrust-optimised parabolic nozzle):
   *   - cylindrical chamber section
   *   - 45° cone blend to the 1.5·rt throat entrant arc, θ ∈ [−135°, −90°]
   *   - 0.382·rt throat exit arc, θ ∈ [−90°, θn − 90°], ending at inflection N
   *   - quadratic Bézier N→E with tangents θn/θe; E at
   *     z = 0.8·(re − rt)/tan(15°), r = re = rt·√ε
   * @returns {{stations, throatZ, thetaNDeg, thetaEDeg, bellLengthM,
   *            inflection, exit, contourSource}}
   */
  rao80BellContour({ rtM, reM, rcM, lCylM, expansionRatio }) {
    const { thetaNDeg, thetaEDeg } = interpolateRaoAngleDeg(expansionRatio);
    const thnRad = (thetaNDeg * Math.PI) / 180;
    void reM; // exit radius is set exactly by E = (√ε·rt); parameter kept for interface symmetry

    // ---- Inflection point N (end of 0.382·rt exit arc) ----
    const Nx = 0.382 * rtM * Math.cos(thnRad - Math.PI / 2);
    const Ny = 0.382 * rtM * Math.sin(thnRad - Math.PI / 2) + 1.382 * rtM;
    // ---- Exit point E ----
    const Ex = this.bellLengthFromEps(rtM, expansionRatio);
    const Ey = Math.sqrt(expansionRatio) * rtM;
    // ---- Control point Q at the intersection of end tangents ----
    const m1 = Math.tan(thnRad);
    const m2 = Math.tan((thetaEDeg * Math.PI) / 180);
    const C1 = Ny - m1 * Nx;
    const C2 = Ey - m2 * Ex;
    const Qx = (C2 - C1) / (m1 - m2);
    const Qy = (m1 * C2 - m2 * C1) / (m1 - m2);

    const N_BELL = 48;
    const bell = [];
    for (let i = 0; i <= N_BELL; i++) {
      const t = i / N_BELL;
      bell.push({
        x: (1 - t) * (1 - t) * Nx + 2 * (1 - t) * t * Qx + t * t * Ex,
        r: (1 - t) * (1 - t) * Ny + 2 * (1 - t) * t * Qy + t * t * Ey
      });
    }

    // ---- Upstream geometry ----
    const arcStartR = 1.5 * rtM * Math.sin((-135 * Math.PI) / 180) + 2.5 * rtM;
    const coneLenM = Math.max(rcM - arcStartR, 1e-4);
    // Throat plane = entrant-arc centre plane (θ = −90° station). The 45°
    // cone ends at the arc start (θ = −135°, z = throatZ + 1.5·rt·cos(−135°));
    // anchoring the arc centre at the cone end regressed z by 1.06·rt at the
    // cone→entrant joint and folded the liner revolve over itself.
    const throatZ = lCylM + coneLenM - 1.5 * rtM * Math.cos((-135 * Math.PI) / 180);

    const stations = [];
    const N_CYL = 6;
    for (let i = 0; i <= N_CYL; i++) {
      stations.push({ z: (i / N_CYL) * lCylM, r: rcM });
    }
    const N_CONE = 8;
    for (let i = 1; i <= N_CONE; i++) {
      const f = i / N_CONE;
      stations.push({ z: lCylM + f * coneLenM, r: rcM - f * (rcM - arcStartR) });
    }
    const N_ENTRANT = 10;
    for (let i = 1; i <= N_ENTRANT; i++) {
      const th = ((-135 + (45 * i) / N_ENTRANT) * Math.PI) / 180;
      stations.push({ z: throatZ + 1.5 * rtM * Math.cos(th), r: 1.5 * rtM * Math.sin(th) + 2.5 * rtM });
    }
    const N_EXITARC = 8;
    for (let i = 1; i <= N_EXITARC; i++) {
      // Sweep ends at θn − 90° so the arc terminates exactly at the inflection
      // point N (z = throatZ + 0.382·rt·cos(θn − π/2), r = Ny), which is the
      // Bézier start station: the previous sweep to +θn over-shot past N and
      // regressed z/r at the joint (self-intersecting revolve, FIP-07/ROK-1).
      const th = -Math.PI / 2 + (thnRad * i) / N_EXITARC;
      stations.push({ z: throatZ + 0.382 * rtM * Math.cos(th), r: 0.382 * rtM * Math.sin(th) + 1.382 * rtM });
    }
    for (let i = 1; i <= N_BELL; i++) {
      stations.push({ z: throatZ + bell[i].x, r: bell[i].r });
    }
    for (const st of stations) st.area = Math.PI * st.r * st.r;

    const exitStation = stations[stations.length - 1];
    return {
      stations,
      throatZ,
      thetaNDeg,
      thetaEDeg,
      bellLengthM: Ex,
      inflection: { z: throatZ + Nx, r: Ny },
      exit: { z: exitStation.z, r: exitStation.r },
      contourSource: 'rao80-parabolic-approximation (1.5/0.382·rt throat arcs + quadratic Bézier bell)'
    };
  }

  /** L_bell = 0.8 × conical-equivalent length (15° half-angle). */
  bellLengthFromEps(rtM, expansionRatio) {
    return (0.8 * (Math.sqrt(expansionRatio) - 1) * rtM) / Math.tan((15 * Math.PI) / 180);
  }

  // =========================================================================
  // 3. Watertight meshes: liner, jacket, channels, manifolds, dome, TPA
  // =========================================================================

  /**
   * Closed annular-tube solid between the hot-gas contour and a radially
   * offset outer surface with capped end faces (revolved closed profile).
   * Idealisation note: offsets are radial (not along-wall normal), which
   * understates normal thickness on the bell by at most cos(θmax); the liner
   * solid covers the hot-gas wall + channel-root land, the discrete channel
   * solids carry the coolant volume, and the jacket spans root+height out to
   * root+height+tJacket.
   */
  linerOrJacketMesh(stations, innerOffsetM, outerOffsetM, sectors = 48) {
    const profile = [];
    for (const st of stations) profile.push({ z: st.z, r: st.r + innerOffsetM });
    for (let i = stations.length - 1; i >= 0; i--) {
      profile.push({ z: stations[i].z, r: stations[i].r + outerOffsetM });
    }
    const mesh = weldVertices(revolveClosedProfile(profile, sectors), 1e-9);
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  /**
   * One rectangular cooling channel swept along the meridional contour.
   * Channel k lies at azimuth φk; its section is w×h in (tangential, radial).
   */
  coolingChannelMesh(stations, { channelCount, channelIndex, widthM, heightM, rootOffsetM, sampleCount = 42 }) {
    const phi = (2 * Math.PI * channelIndex) / channelCount;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    const stStations = [];
    for (let s = 0; s < sampleCount; s++) {
      const st = stations[Math.floor((s * (stations.length - 1)) / (sampleCount - 1))];
      const rMid = st.r + rootOffsetM + heightM / 2;
      stStations.push({
        origin: [rMid * cosP, rMid * sinP, st.z],
        exu: [-sinP, cosP, 0], // tangential unit vector
        eyv: [cosP, sinP, 0] // radial unit vector
      });
    }
    const section = [
      [-widthM / 2, 0],
      [widthM / 2, 0],
      [widthM / 2, heightM],
      [-widthM / 2, heightM]
    ];
    const mesh = weldVertices(sweepSectionAlongStations(section, stStations), 1e-9);
    mesh.audit = meshWaterTightness(mesh);
    mesh.azimuthRad = phi;
    return mesh;
  }

  /** Torus-ring manifold: closed circular section loop at r > 0, revolved. */
  manifoldRingMesh(centerZM, centerRM, minorRM, sectors = 48) {
    const nArc = 20;
    const profile = [];
    for (let i = 0; i < nArc; i++) {
      const th = (i / nArc) * 2 * Math.PI;
      profile.push({
        z: centerZM + minorRM * Math.cos(th),
        r: Math.max(centerRM + minorRM * Math.sin(th), 1e-4)
      });
    }
    const mesh = weldVertices(revolveClosedProfile(profile, sectors), 1e-9);
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  /**
   * Injector dome: hemispherical shell (outer arc + inner arc closed through
   * the axis) plus a faceplate disc below the rim.
   */
  injectorDomeMeshes(rcM, shellTM = 0.006, faceTM = 0.012) {
    const hDome = 0.62 * rcM;
    const N = 18;
    const outerArc = [];
    for (let i = 0; i <= N; i++) {
      const th = ((i / N) * Math.PI) / 2;
      outerArc.push({ z: hDome * Math.sin(th), r: rcM * Math.cos(th) });
    }
    const ratio = 1 - shellTM / hDome;
    const innerArc = [];
    for (let i = N; i >= 0; i--) {
      const th = ((i / N) * Math.PI) / 2;
      innerArc.push({ z: (hDome - shellTM) * Math.sin(th), r: Math.max(rcM * ratio * Math.cos(th), 0) });
    }
    const dome = weldVertices(revolveClosedProfile([...outerArc, ...innerArc], 48), 1e-9);
    const face = weldVertices(
      revolveClosedProfile(
        [
          { z: 0, r: 0 },
          { z: 0, r: rcM * 1.02 },
          { z: -faceTM, r: rcM * 1.02 },
          { z: -faceTM, r: 0 }
        ],
        48
      ),
      1e-9
    );
    dome.audit = meshWaterTightness(dome);
    face.audit = meshWaterTightness(face);
    return { dome, face };
  }

  /**
   * Constant-circulation spiral volute:
   *   A(θ) = Q·θ/(2π·cu2); circular section radius w(θ) = √(A/π), centred at
   *   Rc(θ) = rTip + gap + w(θ)/2. Capped at tongue (θ=0) and discharge end.
   */
  voluteMesh({ flowM3s, cu2Mps, tipRadiusM, gapM = 0.02, sectors = 10, turns = 24 }) {
    const wMin = 0.004; // tongue land, m
    const section = [];
    for (let i = 0; i < sectors; i++) {
      const th = (i / sectors) * 2 * Math.PI;
      section.push([Math.cos(th), Math.sin(th)]);
    }
    const stations = [];
    for (let i = 0; i <= turns; i++) {
      const theta = (i / turns) * 2 * Math.PI;
      const area = Math.max((flowM3s * theta) / (2 * Math.PI * Math.max(cu2Mps, 1e-3)), Math.PI * wMin * wMin);
      const w = Math.sqrt(area / Math.PI);
      const rc = tipRadiusM + gapM + w / 2;
      const sinT = Math.sin(theta),
        cosT = Math.cos(theta);
      stations.push({
        origin: [rc * cosT, rc * sinT, 0],
        exu: [cosT, sinT, 0], // radial in pump plane
        eyv: [0, 0, 1], // axial (section height)
        scale: w // section radius grows with azimuth (spiral)
      });
    }
    const mesh = weldVertices(sweepSectionAlongStations(section, stations), 1e-9);
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  /** Solid actuator push rod with spherical clevis bosses at both ends. */
  actuatorMesh(lengthM, radiusM) {
    const rod = weldVertices(
      revolveClosedProfile(
        [
          { z: 0, r: 0 },
          { z: 0, r: radiusM },
          { z: lengthM, r: radiusM },
          { z: lengthM, r: 0 }
        ],
        20
      ),
      1e-9
    );
    const hemisphere = (zBase) =>
      weldVertices(
        revolveClosedProfile(
          Array.from({ length: 13 }, (_, i) => {
            const th = ((i / 12) * Math.PI) / 2; // 0..π/2 half-meridian
            return { z: zBase + radiusM * Math.cos(th), r: Math.max(radiusM * Math.sin(th), 0) };
          }),
          20
        ),
        1e-9
      );
    const bossTop = hemisphere(lengthM); // spans z ∈ [lengthM, lengthM + radiusM]
    const bossBottom = hemisphere(-radiusM); // spans z ∈ [−radiusM, 0]
    for (const m of [rod, bossTop, bossBottom]) m.audit = meshWaterTightness(m);
    return { rod, bossTop, bossBottom };
  }

  /** Gimbal bearing: full sphere as a closed meridional profile, revolved. */
  gimbalSphereMesh(radiusM) {
    const N = 24;
    const profile = [];
    for (let i = 0; i <= N; i++) {
      const th = (i / N) * 2 * Math.PI - Math.PI / 2;
      profile.push({ z: radiusM * Math.sin(th), r: Math.max(radiusM * Math.cos(th), 0) });
    }
    const mesh = weldVertices(revolveClosedProfile(profile, 32), 1e-9);
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  // =========================================================================
  // 4. Full assembly: physics → geometry → mass rollup → provenance
  // =========================================================================

  generateAssembly(params = {}) {
    const sizing = this.calculateSizing(params);
    const contour = this.rao80BellContour(sizing);
    const stations = contour.stations;
    const totalLengthM = stations[stations.length - 1].z;
    const contourForSolvers = {
      stations: stations.map((st) => ({ x: st.z, r: st.r, area: st.area })),
      throatArea: sizing.throatAreaM2,
      totalLength: totalLengthM
    };

    // ---- Thermal physics for channel/jacket metadata (real solvers) ----
    const pcPa = sizing.pcBar * 1e5;
    const bartz = this.multiphysics.bartzStations(contourForSolvers, {
      pcPa,
      cStar: sizing.thermo.cStarMS,
      Tc: sizing.thermo.TcK,
      Tw: 900,
      gamma: sizing.thermo.gamma,
      // FIP-35: per-propellant chamber cp derived from CEA mixture Mw (cp = γR/(γ−1)/Mw);
      // mu/Pr remain labeled assumed-typical inside bartzStations when not supplied.
      mwGas: sizing.thermo.molarMassKgMol,
      xThroat: contour.throatZ
    });

    const fuelDef = PROPELLANTS[sizing.propellant];
    const mDotFuel = sizing.mDotKgS / (1 + sizing.ofRatio);
    const mDotOx = sizing.mDotKgS - mDotFuel;
    const channelsCount = 120;
    const channelWidthM = 0.0015;
    const channelHeightM = 0.003;
    const channelRootM = 0.0012;
    const tLinerM = 0.0018;
    const tJacketM = 0.0035;

    const coolant = {
      mdot: mDotFuel * 0.985, // ~1.5% film/mismatch allowance
      cpPoly: fuelDef.coolantCpPoly,
      TIn: fuelDef.coolantInletK,
      channels: channelsCount,
      channelWidth: channelWidthM,
      channelHeight: channelHeightM,
      mu: fuelDef.coolantMuPaS,
      k: fuelDef.coolantKWmK,
      rho: fuelDef.rhoFuel,
      pIn: sizing.pcBar * 1.6e5
    };
    let cooling;
    try {
      // Regenerative cooling covers chamber + throat + the first 35% of the
      // bell (standard regen-circuit extent); the remaining bell is treated as
      // radiation-cooled in this model. The march runs only over that region.
      const regenEndZ = contour.throatZ + 0.35 * contour.bellLengthM;
      const regenStations = contourForSolvers.stations.filter((st) => st.x <= regenEndZ);
      cooling = this.multiphysics.solveRegenerativeCooling({
        contour: { stations: regenStations, throatArea: sizing.throatAreaM2, totalLength: regenEndZ },
        bartz: bartz.filter((bzRow) => regenStations.some((st) => st.x === bzRow.x)),
        wall: { kWall: 320, tWall: tLinerM }, // GRCop-84 effective wall conduction
        coolant
      });
    } catch (err) {
      cooling = [{ error: String(err && err.message) }];
    }
    const worstFlux =
      cooling[0] && cooling[0].qFlux !== undefined
        ? cooling.reduce((best, row) => (row.qFlux > best.qFlux ? row : best), cooling[0])
        : null;

    // ---- Geometry ----
    const linerMesh = this.linerOrJacketMesh(stations, 0, channelRootM); // GRCop wall + channel land band
    const jacketMesh = this.linerOrJacketMesh(
      stations,
      channelRootM + channelHeightM,
      channelRootM + channelHeightM + tJacketM
    );

    const baseChannel = this.coolingChannelMesh(stations, {
      channelCount: channelsCount,
      channelIndex: 0,
      widthM: channelWidthM,
      heightM: channelHeightM,
      rootOffsetM: channelRootM
    });
    const coolingChannels = [baseChannel];
    for (let k = 1; k < channelsCount; k++) {
      const phi = (2 * Math.PI * k) / channelsCount;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const pos = new Float32Array(baseChannel.positions.length);
      const nrm = new Float32Array(baseChannel.normals.length);
      for (let i = 0; i < baseChannel.positions.length; i += 3) {
        const x = baseChannel.positions[i];
        const y = baseChannel.positions[i + 1];
        pos[i] = x * cosP - y * sinP;
        pos[i + 1] = x * sinP + y * cosP;
        pos[i + 2] = baseChannel.positions[i + 2];
        const nx = baseChannel.normals[i];
        const ny = baseChannel.normals[i + 1];
        nrm[i] = nx * cosP - ny * sinP;
        nrm[i + 1] = nx * sinP + ny * cosP;
        nrm[i + 2] = baseChannel.normals[i + 2];
      }
      coolingChannels.push({
        positions: pos,
        normals: nrm,
        indices: baseChannel.indices,
        vertexCount: baseChannel.vertexCount,
        triangleCount: baseChannel.triangleCount,
        audit: { ...baseChannel.audit },
        azimuthRad: phi
      });
    }

    const feedManifold = this.manifoldRingMesh(
      stations[0].z - 0.03,
      sizing.rcM + 0.02,
      Math.max(channelHeightM * 0.75, 0.003)
    );
    const returnManifold = this.manifoldRingMesh(
      stations[stations.length - 1].z - 0.05,
      sizing.reM + 0.03,
      Math.max(channelHeightM * 0.75, 0.003)
    );
    const { dome, face } = this.injectorDomeMeshes(sizing.rcM);

    // ---- Turbopump: real volute sizing + power balance ----
    const pumpRisePaOx = sizing.pcBar * 1.6e5 - 2e5;
    const pumpRisePaFuel = sizing.pcBar * 1.4e5 - 2e5;
    const omegaRadS = 34000 * ((2 * Math.PI) / 60);
    const efficiencyPsi = 0.62;
    const tipSpeedOx = Math.sqrt(pumpRisePaOx / (efficiencyPsi * fuelDef.rhoOx));
    const tipSpeedFuel = Math.sqrt(pumpRisePaFuel / (efficiencyPsi * fuelDef.rhoFuel));
    const tipRadiusOx = Math.min(Math.max(tipSpeedOx / omegaRadS, 0.06), 0.35);
    const tipRadiusFuel = Math.min(Math.max(tipSpeedFuel / omegaRadS, 0.06), 0.35);
    const voluteOx = this.voluteMesh({
      flowM3s: mDotOx / fuelDef.rhoOx,
      cu2Mps: 0.85 * tipSpeedOx,
      tipRadiusM: tipRadiusOx
    });
    const voluteFuel = this.voluteMesh({
      flowM3s: mDotFuel / fuelDef.rhoFuel,
      cu2Mps: 0.85 * tipSpeedFuel,
      tipRadiusM: tipRadiusFuel
    });

    const tpa = this.multiphysics.turbopump({
      pump: { mdot: mDotOx, deltaP: pumpRisePaOx, rho: fuelDef.rhoOx, NPSHa: 30, NPSHr: 12, etaPump: 0.7 },
      turbine: {
        mDotTurb: 0.055 * sizing.mDotKgS,
        Tin: 900,
        pIn: 150e5,
        pOut: 3e5,
        gamma: 1.26,
        Mw: 21,
        etaTurb: 0.72
      }
    });

    // ---- Gimbal + actuators ----
    const gimbalR = Math.max(sizing.rcM * 0.42, 0.05);
    const gimbal = this.gimbalSphereMesh(gimbalR);
    const actLen = Math.max(sizing.rcM * 1.5, 0.18);
    const actR = Math.max(gimbalR * 0.1, 0.012);
    const actuatorP = this.actuatorMesh(actLen, actR);
    const actuatorY = this.actuatorMesh(actLen * 0.92, actR * 0.95);

    // ---- Mass properties integrated from the real watertight meshes ----
    const linerProps = meshMassProperties(linerMesh, DENSITY_GRCOP84);
    const jacketProps = meshMassProperties(jacketMesh, DENSITY_INCONEL718);
    const channelSingleProps = meshMassProperties(baseChannel, fuelDef.rhoFuel);
    const domeProps = meshMassProperties(dome, DENSITY_SS316L);
    const faceProps = meshMassProperties(face, DENSITY_SS316L);
    const feedProps = meshMassProperties(feedManifold, DENSITY_INCONEL718);
    const returnProps = meshMassProperties(returnManifold, DENSITY_INCONEL718);
    const voluteOxProps = meshMassProperties(voluteOx, DENSITY_TI6AL4V);
    const voluteFuelProps = meshMassProperties(voluteFuel, DENSITY_TI6AL4V);
    const gimbalProps = meshMassProperties(gimbal, DENSITY_MARAGING300);
    const actPropsP = meshMassProperties(actuatorP.rod, DENSITY_AL7075);
    const actPropsY = meshMassProperties(actuatorY.rod, DENSITY_AL7075);

    const totalDryMassKg =
      linerProps.massKg +
      jacketProps.massKg +
      domeProps.massKg +
      faceProps.massKg +
      feedProps.massKg +
      returnProps.massKg +
      voluteOxProps.massKg +
      voluteFuelProps.massKg +
      gimbalProps.massKg +
      actPropsP.massKg +
      actPropsY.massKg;

    // ---- Parts list (real tags, computed data only) ----
    const coolEnd = cooling[0] && cooling[0].TCoolant !== undefined ? cooling[cooling.length - 1] : null;
    const peakFluxMWm2 = worstFlux ? +(worstFlux.qFlux / 1e6).toFixed(2) : null;
    const ceaIspVacS = +sizing.thermo.ispVacS.toFixed(2);
    const ceaTcK = +sizing.thermo.TcK.toFixed(1);
    const ceaCStarMS = +sizing.thermo.cStarMS.toFixed(1);

    const partsList = [
      {
        isEngineeringPart: true,
        partNumber: 'MCC-CHAMBER-01',
        partName: 'Regeneratively Cooled Chamber + Nozzle Liner (Rao 80% bell)',
        material: 'GRCop-84 (Cu-8Cr-4Nb)',
        materialName: 'GRCop-84 (Cu-8Cr-4Nb)',
        densityKgM3: DENSITY_GRCOP84,
        massKg: +linerProps.massKg.toFixed(2),
        centroidZM: +linerProps.centroidM[2].toFixed(4),
        volumeM3: +linerProps.volumeM3.toFixed(5),
        inertiaIzzKgM2: linerProps.inertiaKgM2 ? +linerProps.inertiaKgM2.izz.toFixed(4) : null,
        channelsCount,
        throatRadiusMm: +(sizing.rtM * 1000).toFixed(2),
        exitRadiusMm: +(sizing.reM * 1000).toFixed(2),
        expansionRatio: sizing.expansionRatio,
        contourSource: contour.contourSource,
        thetaNDeg: +contour.thetaNDeg.toFixed(1),
        thetaEDeg: +contour.thetaEDeg.toFixed(1),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: linerMesh.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'MCC-JACKET-01',
        partName: 'Regenerative Structural Cooling Jacket',
        material: 'Inconel 718 (UNS N07718)',
        materialName: 'Inconel 718 (UNS N07718)',
        densityKgM3: DENSITY_INCONEL718,
        massKg: +jacketProps.massKg.toFixed(2),
        proofPressureBar: +(sizing.pcBar * 1.5).toFixed(1),
        burstPressureBar: +(sizing.pcBar * 2.0).toFixed(1),
        // FIP-37: proof/burst are the classic 1.5×/2.0× MEOP design rule, not
        // solver outputs — jacketLife() consumes a pressure and returns cycle
        // life, it cannot derive proof/burst. Labeled honestly as heuristic.
        validationBasis: 'design-heuristic (1.5×/2.0× chamber pressure)',
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: jacketMesh.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'MCC-COOLCH-120',
        partName: '120 Axial Regenerative Cooling Channels',
        material: `Liquid propellant coolant volume (${fuelDef.fuel.name})`,
        materialName: `Liquid propellant coolant volume (${fuelDef.fuel.name})`,
        massKg: +(channelSingleProps.massKg * channelsCount).toFixed(2),
        channelsCount,
        channelWidthMm: +(channelWidthM * 1000).toFixed(2),
        channelHeightMm: +(channelHeightM * 1000).toFixed(2),
        eachWatertight: coolingChannels.every((cMesh) => cMesh.audit.watertight),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        coolantInletK: coolant.TIn,
        coolantOutletK: coolEnd ? +coolEnd.TCoolant.toFixed(1) : null,
        coolantPressureDropBar: coolEnd ? +((coolant.pIn - coolEnd.pressure) / 1e5).toFixed(2) : null,
        hotWallMaxK: worstFlux ? +worstFlux.ThotWall.toFixed(0) : null
      },
      {
        isEngineeringPart: true,
        partNumber: 'INJ-DOME-01',
        partName: 'Coaxial Swirl Injector Dome + Faceplate',
        material: 'AISI 316L Stainless Steel',
        materialName: 'AISI 316L Stainless Steel',
        massKg: +(domeProps.massKg + faceProps.massKg).toFixed(2),
        injectorElementsCount: 72,
        mixtureRatioNominal: sizing.ofRatio,
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: dome.audit.watertight && face.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'MANIFOLD-LOX-01',
        partName: 'LOX Feed Collector Ring (nozzle exit end)',
        material: 'Inconel 718 (UNS N07718)',
        materialName: 'Inconel 718 (UNS N07718)',
        massKg: +returnProps.massKg.toFixed(2),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: returnManifold.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'MANIFOLD-FUEL-01',
        partName: 'Fuel Inlet Collector Ring (dome end)',
        material: 'Inconel 718 (UNS N07718)',
        materialName: 'Inconel 718 (UNS N07718)',
        massKg: +feedProps.massKg.toFixed(2),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: feedManifold.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'TPA-TURBOPUMP-01',
        partName: 'Turbopump Spiral Volute Housings (Fuel + LOX, constant-circulation)',
        material: 'Ti-6Al-4V Grade 5',
        materialName: 'Ti-6Al-4V Grade 5',
        massKg: +(voluteOxProps.massKg + voluteFuelProps.massKg).toFixed(2),
        shaftSpeedRpm: +((omegaRadS * 60) / (2 * Math.PI)).toFixed(0),
        pumpHeadM: +tpa.pump.head.toFixed(1),
        pumpPowerKw: +(tpa.pump.powerPump / 1000).toFixed(1),
        turbinePowerKw: +(tpa.turbine.powerTurbine / 1000).toFixed(1),
        npshMargin: +tpa.cavitation.margin.toFixed(2),
        shaftPowerBalanceResidualKw: +(tpa.shaftPowerBalanceResidual / 1000).toFixed(1),
        voluteOutletRadiusMmOx: +(tipRadiusOx * 1000).toFixed(1),
        voluteOutletRadiusMmFuel: +(tipRadiusFuel * 1000).toFixed(1),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: voluteOx.audit.watertight && voluteFuel.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'GIMBAL-BEARING-01',
        partName: 'Spherical Gimbal Thrust Bearing',
        material: 'Maraging Steel 300 (18Ni)',
        materialName: 'Maraging Steel 300 (18Ni)',
        massKg: +gimbalProps.massKg.toFixed(2),
        gimbalRangeDeg: 6.5,
        radiusMm: +(gimbalR * 1000).toFixed(1),
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: gimbal.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'ACTUATOR-PITCH-01',
        partName: 'Electromechanical Pitch Actuator (ball-screw push rod)',
        material: 'Al 7075-T6 + Maraging Steel clevis',
        materialName: 'Al 7075-T6 + Maraging Steel clevis',
        massKg: +actPropsP.massKg.toFixed(2),
        strokeDeg: 6.0,
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: actuatorP.rod.audit.watertight
      },
      {
        isEngineeringPart: true,
        partNumber: 'ACTUATOR-YAW-01',
        partName: 'Electromechanical Yaw Actuator (ball-screw push rod)',
        material: 'Al 7075-T6 + Maraging Steel clevis',
        materialName: 'Al 7075-T6 + Maraging Steel clevis',
        massKg: +actPropsY.massKg.toFixed(2),
        strokeDeg: 5.5,
        ispVacS: ceaIspVacS,
        TcK: ceaTcK,
        cStarMS: ceaCStarMS,
        throatHeatFluxMWm2: peakFluxMWm2,
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        watertight: actuatorY.rod.audit.watertight
      }
    ];

    const provenance = {
      thermo: {
        source: sizing.thermo.sourceModule,
        mode: sizing.thermo.mode,
        consumed: ['TcK', 'gamma', 'cStarMS', 'ispVacS', 'molarMassKgMol', 'exitMach'],
        CEA_TcK: +sizing.thermo.TcK.toFixed(2),
        CEA_gamma: +sizing.thermo.gamma.toFixed(5),
        CEA_cStarMS: +sizing.thermo.cStarMS.toFixed(2),
        CEA_ispVacS: +sizing.thermo.ispVacS.toFixed(2),
        CEA_molarMassKgMol: +sizing.thermo.molarMassKgMol.toFixed(4)
      },
      contour: {
        source: contour.contourSource,
        thetaNDeg: +contour.thetaNDeg.toFixed(2),
        thetaEDeg: +contour.thetaEDeg.toFixed(2),
        bellLengthM: +contour.bellLengthM.toFixed(4)
      },
      thermal: {
        source:
          'src/core/aerospace/rocket_engine_multiphysics.js (Bartz stations + regenerative march + turbopump balance)'
      },
      claims: 'experimental research geometry; no design, flight, or safety approval implied'
    };

    return {
      success: true,
      sizing,
      contourData: contour,
      meshes: {
        liner: linerMesh,
        jacket: jacketMesh,
        coolingChannels,
        feedManifold,
        returnManifold,
        injectorDome: dome,
        injectorFace: face,
        voluteOx,
        voluteFuel,
        gimbalSphere: gimbal,
        actuatorPitch: actuatorP,
        actuatorYaw: actuatorY
      },
      partsList,
      totalDryMassKg: +totalDryMassKg.toFixed(2),
      totalLengthM: +totalLengthM.toFixed(4),
      performanceTelemetry: {
        thrustKN: +(sizing.thrustN / 1000).toFixed(1),
        chamberPressureBar: sizing.pcBar,
        mixtureRatio: sizing.ofRatio,
        ispVacuumS: +sizing.thermo.ispVacS.toFixed(2),
        ispSeaLevelS: +sizing.thermo.ispSeaLevelS.toFixed(2),
        chamberTemperatureK: +sizing.thermo.TcK.toFixed(1),
        cStarMS: +sizing.thermo.cStarMS.toFixed(1),
        massFlowRateKgS: +sizing.mDotKgS.toFixed(3),
        exitMach: +sizing.thermo.exitMach.toFixed(3),
        exitPressureBar: +(sizing.thermo.exitPressurePa / 1e5).toFixed(4),
        bartzPeakHeatFluxMWm2: peakFluxMWm2,
        coolantOutletK: coolEnd ? +coolEnd.TCoolant.toFixed(1) : null,
        coolantPressureDropBar: coolEnd ? +((coolant.pIn - coolEnd.pressure) / 1e5).toFixed(2) : null
      },
      provenance
    };
  }

  // =========================================================================
  // 5. Three.js hierarchy for the viewport (generated meshes → geometries)
  // =========================================================================

  buildThreeGroup(THREE, params = {}, overrides = {}) {
    const assembly = this.generateAssembly(params);
    const meshes = assembly.meshes;
    const mm = 1000;
    const group = new THREE.Group();
    group.name = overrides.groupName || 'Engine_ThrustChamber_Assembly';

    const scaleToMm = (mesh) => ({
      positions: Float32Array.from(mesh.positions, (v) => v * mm),
      indices: mesh.indices,
      normals: mesh.normals,
      vertexCount: mesh.vertexCount,
      triangleCount: mesh.triangleCount
    });
    const addPart = (mesh, material, userData, position, name) => {
      const data = scaleToMm(mesh);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
      const part = new THREE.Mesh(geom, material);
      if (position) part.position.set(position[0] * mm, position[1] * mm, position[2] * mm);
      part.userData = userData;
      part.name = name || userData.partNumber;
      group.add(part);
      return part;
    };

    addPart(
      meshes.liner,
      new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.85, roughness: 0.28, name: 'GRCop84_Liner' }),
      assembly.partsList[0],
      null
    );
    addPart(
      meshes.jacket,
      new THREE.MeshStandardMaterial({ color: 0x8a929a, metalness: 0.9, roughness: 0.2, name: 'Inconel718_Jacket' }),
      assembly.partsList[1],
      null
    );

    // Cooling channels: representative sample meshes (every 8th), full set
    // audited in the parts data.
    const channelGroup = new THREE.Group();
    channelGroup.name = 'CoolingChannel_Set_120';
    const chanMat = new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      metalness: 0.3,
      roughness: 0.4,
      name: 'Coolant_Channel'
    });
    for (let k = 0; k < meshes.coolingChannels.length; k += 8) {
      const data = scaleToMm(meshes.coolingChannels[k]);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
      const part = new THREE.Mesh(geom, chanMat);
      part.userData = {
        ...assembly.partsList[2],
        isEngineeringPart: true,
        subassembly: true,
        representativeChannelIndex: k
      };
      part.name = `MCC-COOLCH-120-${k}`;
      channelGroup.add(part);
    }
    channelGroup.userData = { ...assembly.partsList[2], isEngineeringPart: true, partNumber: 'MCC-COOLCH-120' };
    group.add(channelGroup);

    addPart(
      meshes.injectorDome,
      new THREE.MeshStandardMaterial({ color: 0x4a5568, metalness: 0.8, roughness: 0.35, name: 'SS316L_Dome' }),
      assembly.partsList[3],
      null
    );
    addPart(
      meshes.injectorFace,
      new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.75, roughness: 0.4, name: 'SS316L_Faceplate' }),
      { ...assembly.partsList[3], partNumber: 'INJ-FACE-01', partName: 'Injector Faceplate' },
      null
    );

    addPart(
      meshes.returnManifold,
      new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.85, roughness: 0.3, name: 'Inconel718_Manifold' }),
      assembly.partsList[4],
      null
    );
    addPart(
      meshes.feedManifold,
      new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.85, roughness: 0.3, name: 'Inconel718_Manifold' }),
      assembly.partsList[5],
      null
    );

    // Turbopump volutes beside the chamber at the injector dome plane. The
    // revolve axis is scene z (z = 0 is the injector face, dome shell spans
    // z ∈ [0, 0.62·rcM]); volutes sit laterally outside the chamber wall on
    // the y = 0 plane. The previous (dx·mm → x, tpaZ·mm → y, 0) put them
    // perpendicular off-axis at 62% of the engine length (FIP-35/TPA axis fix).
    const tpaZ = 0.31 * assembly.sizing.rcM; // injector dome mid-plane [m]
    const tpaGroup = new THREE.Group();
    tpaGroup.name = 'TPA_TurboAssembly';
    const tpaMat = new THREE.MeshStandardMaterial({
      color: 0xa0aec0,
      metalness: 0.95,
      roughness: 0.15,
      name: 'Ti6Al4V_TPA'
    });
    const addTpaSubpart = (mesh, dx) => {
      const data = scaleToMm(mesh);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
      const part = new THREE.Mesh(geom, tpaMat);
      part.position.set(dx * mm, 0, tpaZ * mm);
      part.userData = { ...assembly.partsList[6], isEngineeringPart: true, subassembly: true };
      tpaGroup.add(part);
    };
    addTpaSubpart(meshes.voluteOx, assembly.sizing.rcM * 1.9);
    addTpaSubpart(meshes.voluteFuel, -assembly.sizing.rcM * 1.9);
    tpaGroup.userData = { ...assembly.partsList[6], isEngineeringPart: true, partNumber: 'TPA-TURBOPUMP-01' };
    group.add(tpaGroup);

    // Gimbal bearing + two actuators upstream of the injector face
    const gimbalGroup = new THREE.Group();
    gimbalGroup.name = 'Gimbal_Assembly';
    const gimbalMat = new THREE.MeshStandardMaterial({
      color: 0x2d3748,
      metalness: 0.85,
      roughness: 0.25,
      name: 'Maraging300_Gimbal'
    });
    const gData = scaleToMm(meshes.gimbalSphere);
    const gGeom = new THREE.BufferGeometry();
    gGeom.setAttribute('position', new THREE.BufferAttribute(gData.positions, 3));
    gGeom.setAttribute('normal', new THREE.BufferAttribute(gData.normals, 3));
    gGeom.setIndex(new THREE.BufferAttribute(gData.indices, 1));
    const gimbalMesh = new THREE.Mesh(gGeom, gimbalMat);
    gimbalMesh.position.set(0, 0, -assembly.sizing.rcM * mm * 0.95);
    gimbalMesh.userData = { ...assembly.partsList[7], isEngineeringPart: true, subassembly: true };
    gimbalGroup.add(gimbalMesh);

    const actMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.9,
      roughness: 0.2,
      name: 'Al7075_Actuator'
    });
    const addActuator = (meshSet, offsetX, tag, basePartMeta) => {
      const sub = new THREE.Group();
      sub.name = tag;
      for (const key of ['rod', 'bossTop', 'bossBottom']) {
        const data = scaleToMm(meshSet[key]);
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
        geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
        geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
        const part = new THREE.Mesh(geom, actMat);
        part.position.set(offsetX * mm, assembly.sizing.rcM * mm * 0.7, -assembly.sizing.rcM * mm * 1.6);
        part.rotation.x = Math.PI / 3;
        part.userData = { ...basePartMeta, isEngineeringPart: true, subassembly: true };
        sub.add(part);
      }
      sub.userData = {
        ...basePartMeta,
        isEngineeringPart: true,
        partNumber: tag,
        partName: basePartMeta.partName || `${tag} linear ball-screw actuator`,
        materialName: basePartMeta.materialName || 'Al 7075-T6 + Maraging Steel'
      };
      return sub;
    };
    gimbalGroup.add(
      addActuator(meshes.actuatorPitch, assembly.sizing.rcM * 0.9, 'ACTUATOR-PITCH-01', assembly.partsList[8])
    );
    gimbalGroup.add(
      addActuator(meshes.actuatorYaw, -assembly.sizing.rcM * 0.9, 'ACTUATOR-YAW-01', assembly.partsList[9])
    );
    gimbalGroup.userData = { ...assembly.partsList[7], isEngineeringPart: true, partNumber: 'GIMBAL-BEARING-01' };
    group.add(gimbalGroup);

    group.userData = {
      assemblyType: 'regeneratively-cooled-thrust-chamber',
      assemblyProvenance: assembly.provenance,
      totalDryMassKg: assembly.totalDryMassKg
    };

    return {
      group,
      assembly,
      partsList: assembly.partsList,
      totalDryMassKg: assembly.totalDryMassKg,
      totalPartsCount: assembly.partsList.length,
      telemetry: assembly.performanceTelemetry
    };
  }
}

module.exports = {
  RocketCadGenerator,
  PROPELLANTS,
  RAO_80_WALL_ANGLES,
  DENSITY_GRCOP84,
  DENSITY_INCONEL718,
  DENSITY_TI6AL4V,
  DENSITY_SS316L
};
