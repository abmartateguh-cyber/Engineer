/**
 * Physics-Driven 3D Optical Camera CAD Generator (Workstream WS3)
 * ============================================================================
 * Consumes the REAL Double Gauss 50 mm f/1.8 prescription from
 * src/core/optics/camera_lens_assembly_cad.js (CameraLensAssemblyCad, which
 * normalises the stock surface table to the requested EFL and F-number) and
 * generates genuine 3D solid geometry and optics from it:
 *
 *  1. Exact spherical/conic sag surfaces for all 6 refractive elements,
 *     z(r) = r²/R / (1 + sqrt(1 − (1+k)·r²/R²)), revolved into WATERTIGHT
 *     closed lens solids (front sag cap + cylindrical rim + rear sag cap).
 *     Radii, thicknesses, semi-diameters and stop placement all come from the
 *     scaled prescription; refractive indices come from the module's real
 *     Sellmeier dispersion (NBK7, SF2) at the d/F/C wavelengths.
 *  2. REAL 3D ray tracing (vector Snell refraction at sagged spherical
 *     surfaces, sequential surface crossings, vignette/clip/TIR honest
 *     rejection) reusing the optics module's own tracer — rays always
 *     terminate on the paraxial image plane. RMS spot sizes computed from the
 *     module's traceRays() pupil grid, for 0°/10°/19.5° fields.
 *  3. Optomechanics generated as solids: voice-coil-motor autofocus actuator
 *     (coil former tube, NdFeB magnet ring, return yoke, lens carriage with
 *     guide rails; dynamic stroke/settling from the module's RK4 VCM solver),
 *     12 MP 4T-PPD CIS die (substrate, active well, wire bonds) and a 6-layer
 *     rigid-flex interconnect PCB (rigid board + swept flex tails).
 *
 * Units: millimetres (prescription-native). Deterministic: no Date,
 * no Math.random. Experimental research geometry — no optical performance or
 * product approval is implied.
 *
 * @version 2.0.0-ws3
 */

'use strict';

const _opticsMod =
  typeof require === 'function'
    ? require('../optics/camera_lens_assembly_cad')
    : typeof window !== 'undefined' && window.OmniCameraLensAssemblyCad
      ? window.OmniCameraLensAssemblyCad
      : {};
const { CameraLensAssemblyCad, refractiveIndex, RAW_PRESCRIPTIONS } = _opticsMod;

const _meshMod =
  typeof require === 'function'
    ? require('./mesh_construction')
    : typeof window !== 'undefined' && window.OmniMeshConstruction
      ? window.OmniMeshConstruction
      : {};
const {
  revolveClosedProfile,
  sweepSectionAlongStations,
  weldVertices,
  meshWaterTightness,
  meshMassProperties
} = _meshMod;

// CIS / optomechanical constants (documented representative device geometry)
// Active area = 4000 x 3000 effective pixels at the 1.4 um pixel pitch.
const CIS_ACTIVE_W_MM = 5.6;
const CIS_ACTIVE_H_MM = 4.2;

// VCM drive constants of the dynamics call below: the Lorentz force is
// B * I * L with B the gap field and L the optics module's documented active
// conductor length inside camera_lens_assembly_cad.vcmStroke (LForce = 0.02 m).
// The per-amp force constant is therefore B·L — previously the metadata
// carried an invented 1.45 N/A that no computed quantity used.
const VCM_B_TESLA = 0.55;
const VCM_L_METERS = 0.02; // optics module vcmStroke LForce (m)

class CameraCadGenerator {
  /**
   * Exact quadric surface sag (height above the vertex plane at radius r):
   *   z(r) = (r²/R) / (1 + sqrt(1 − (1+k)·r²/R²))
   * k = 0 → sphere; k = −1 → paraboloid; R = 0 → plane (returns 0).
   * For r beyond the quadric's domain (arg < 0) the paraxial limit
   * r²/(2R) is used (surface continuation, documented).
   */
  static sphericalSag(r, R, k = 0) {
    if (!Number.isFinite(R) || Math.abs(R) < 1e-9) return 0; // plane surface
    const r2 = r * r;
    const arg = 1 - ((1 + k) * r2) / (R * R);
    if (arg <= 0) return r2 / (2 * R); // beyond quadric domain: paraxial limit
    return r2 / R / (1 + Math.sqrt(arg));
  }

  constructor(options = {}) {
    this.options = options;
    this.presetName = options.presetName || 'double-gauss';
    this.nominalEflMm = Number(options.nominalEflMm || options.focalLengthMm) || 50.0;
    this.apertureF = Number(options.apertureF || options.fNumber) || 1.8;
    this.designLambdaUm = options.designLambdaUm || 0.5876;
    this.optics = new CameraLensAssemblyCad({
      presetName: this.presetName,
      nominalEflMm: this.nominalEflMm,
      apertureF: this.apertureF,
      designLambdaUm: this.designLambdaUm
    });
  }

  // =========================================================================
  // 1. Prescription → glass elements (sag solids)
  // =========================================================================

  /**
   * Parses the scaled prescription into sequential cemented/free elements:
   * element i = surfaces (2i, 2i+1) — the glass row and its downstream air
   * row (whose R is the element's rear radius). Returns real refractive
   * indices from the module's Sellmeier dispersions.
   */
  parseElements() {
    const surfaces = this.optics.surfaces;
    if (surfaces.length < 2 || surfaces.length % 2 !== 0) {
      throw new Error('CameraCadGenerator: prescription must contain an even number of surfaces');
    }
    // Vertex z of surface i = cumulative thickness of previous rows.
    const zk = [0];
    for (let i = 1; i < surfaces.length; i++) zk.push(zk[i - 1] + surfaces[i - 1].thicknessMm);

    const elements = [];
    const nElements = surfaces.length / 2;
    for (let e = 0; e < nElements; e++) {
      const iFront = e * 2;
      const iRear = iFront + 1;
      const sF = surfaces[iFront];
      const sR = surfaces[iRear];
      if (sF.material === 'air') {
        throw new Error(`CameraCadGenerator: element ${e + 1} starts on an air row — prescription malformed`);
      }
      const zFront = zk[iFront];
      const thickness = sF.thicknessMm; // axial centre thickness to rear vertex
      const semiDiameter = Math.max(sF.semiDiameterMm, sR.semiDiameterMm);
      const material = sF.material;
      const nd = refractiveIndex(material, 0.5876);
      const nF = refractiveIndex(material, 0.4861);
      const nC = refractiveIndex(material, 0.6563);
      const vNumber = (nd - 1) / (nF - nC);
      const numRadial = Math.max(4, Math.floor(Number(this.options.radialRings || this.options.numRadial) || 24));
      const numTheta = Math.max(8, Math.floor(Number(this.options.radialSegments || this.options.numTheta) || 48));
      const mesh = this.generateLensElementMesh({
        R1: sF.Rmm,
        R2: sR.Rmm,
        zFront,
        thickness,
        semiDiameter,
        numRadial,
        numTheta
      });
      const shape = this.describeShape(sF.Rmm, sR.Rmm);
      elements.push({
        isEngineeringPart: true,
        partNumber: `OPT-ELEM-L${e + 1}`,
        partName: `Element L${e + 1}: ${shape}, ${material} glass (Nd ${nd.toFixed(4)})`,
        material,
        materialName: `${material} glass`,
        refractiveIndexNd: +nd.toFixed(5),
        refractiveIndexF: +nF.toFixed(5),
        refractiveIndexC: +nC.toFixed(5),
        vNumber: +vNumber.toFixed(2),
        R1Mm: +sF.Rmm.toFixed(3),
        R2Mm: +sR.Rmm.toFixed(3),
        zFrontMm: +zFront.toFixed(3),
        thicknessMm: +thickness.toFixed(3),
        edgeThicknessMm: this.edgeThickness(sF.Rmm, sR.Rmm, zFront, thickness, semiDiameter),
        clearApertureMm: +(semiDiameter * 2).toFixed(2),
        semiDiameterMm: +semiDiameter.toFixed(3),
        stop: !!sR.stop,
        mesh
      });
    }
    return { elements, surfaces, zk };
  }

  /** Lens silhouette classification from signs of R1/R2 (descriptive). */
  describeShape(R1, R2) {
    const kind = (R) => (R > 0 ? '+' : R < 0 ? '−' : 'plane');
    if (R1 * R2 < 0) return `${kind(R1)}/${kind(R2)} meniscus`;
    if (R1 * R2 > 0 && R1 === R2) return 'equiconvex/equiconcave';
    if (R1 * R2 > 0) return `${kind(R1)}/${kind(R2)} meniscus (same sign)`;
    if (R1 === 0 || R2 === 0) return `plano-${R1 === 0 ? kind(R2) : ''} element`;
    return 'biconvex/biconcave';
  }

  /** Edge thickness at the full semi-diameter (front/rear sag difference). */
  edgeThickness(R1, R2, zFront, centerThickness, semiDiameter) {
    const zFrontEdge = zFront + CameraCadGenerator.sphericalSag(semiDiameter, R1);
    const zRearEdge = zFront + centerThickness + CameraCadGenerator.sphericalSag(semiDiameter, R2);
    return +(zRearEdge - zFrontEdge).toFixed(4);
  }

  /**
   * Generates a WATERTIGHT lens element solid of revolution:
   * closed profile = front sag arc (r: 0→sd), cylindrical rim, rear sag arc
   * (r: sd→0), closed through the axis on both ends. Welded vertices collapse
   * the pole rings so the audit reports a closed 2-manifold.
   */
  generateLensElementMesh({ R1, R2, zFront, thickness, semiDiameter, k1 = 0, k2 = 0, numRadial = 24, numTheta = 48 }) {
    const zRear = zFront + thickness;
    const profile = [];
    for (let i = 0; i <= numRadial; i++) {
      const r = (i / numRadial) * semiDiameter;
      profile.push({ z: zFront + CameraCadGenerator.sphericalSag(r, R1, k1), r });
    }
    const zEdgeFront = zFront + CameraCadGenerator.sphericalSag(semiDiameter, R1, k1);
    const zEdgeRear = zRear + CameraCadGenerator.sphericalSag(semiDiameter, R2, k2);
    profile.push({ z: zEdgeRear, r: semiDiameter }); // rim down join (single point keeps pole caps clean)
    for (let i = numRadial - 1; i >= 0; i--) {
      const r = (i / numRadial) * semiDiameter;
      profile.push({ z: zRear + CameraCadGenerator.sphericalSag(r, R2, k2), r });
    }
    // Close the profile through the axis: rear apex → front apex (r = 0).
    const last = profile[profile.length - 1];
    const first = profile[0];
    if (last.r !== 0 || first.r !== 0) {
      throw new Error('generateLensElementMesh: profile must terminate on-axis at both ends');
    }
    const mesh = weldVertices(revolveClosedProfile(profile, numTheta), 1e-6); // mm units → 1e-6 mm = 1 pm weld
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  // =========================================================================
  // 2. Real 3D ray tracing (module tracer) → image plane
  // =========================================================================

  /**
   * Traces polychromatic 3D ray bundles through the full prescription and to
   * the paraxial image plane, reusing CameraLensAssemblyCad.traceRayPath
   * (the same sagged-surface intersection + vector-Snell engine as traceOne).
   * Pupil samples are kept inside the stop-vignetted clean zone this stock
   * prescription provides (|p| ≤ 0.35 — outer pupil legitimately vignettes
   * at the stop for f/1.8; those rays are honestly rejected, never faked).
   *
   * @returns {{bundles, imagePlaneZMm, rmsSpotMm: {fieldDeg: number, rmsMm: number}[], blockedCount, tracedCount}}
   */
  traceRaySets() {
    const surfaces = this.optics.surfaces;
    // Paraxial image plane (same convention as traceRays: total thickness of
    // all but the last row + paraxial BFL).
    let sumThickness = 0;
    for (let i = 0; i < surfaces.length - 1; i++) sumThickness += surfaces[i].thicknessMm;
    const bfl = this.opticalBackFocalLengthMm();
    const imagePlaneZMm = sumThickness + bfl;

    const fields = [0, 10, 19.5];
    const pupilSamples = [0, 0.18, 0.35];
    const azimuths = [0, Math.PI / 3, (2 * Math.PI) / 3];
    const wavelengthsUm = [0.4861, 0.5876, 0.6563];
    const bundles = [];
    let tracedCount = 0;
    let blockedCount = 0;
    for (const fieldDeg of fields) {
      const paths = [];
      for (const pw of pupilSamples) {
        if (pw === 0) {
          for (const lam of wavelengthsUm) {
            const trace = this.optics.traceRayPath(surfaces, fieldDeg, 0, 0, lam, imagePlaneZMm);
            if (trace.blocked) {
              blockedCount++;
              continue;
            }
            tracedCount++;
            paths.push({ wavelengthUm: lam, points: trace.points, imagePoint: trace.imagePoint });
          }
          continue;
        }
        for (const az of azimuths) {
          const px = Math.cos(az) * pw;
          const py = Math.sin(az) * pw;
          const trace = this.optics.traceRayPath(surfaces, fieldDeg, px, py, 0.5876, imagePlaneZMm);
          if (trace.blocked) {
            blockedCount++;
            continue;
          }
          tracedCount++;
          paths.push({ wavelengthUm: 0.5876, points: trace.points, imagePoint: trace.imagePoint });
        }
      }
      bundles.push({ fieldDeg, paths });
    }

    // RMS spots from the module's real pupil-grid tracer per field.
    const rmsSpotMm = [];
    for (const fieldDeg of fields) {
      const res = this.optics.traceRays({ fieldDeg, pupilGrid: 6, imagePlaneZMm });
      rmsSpotMm.push({
        fieldDeg,
        rmsMm: +res.rmsSpotUmm.toFixed(5),
        traced: res.rays.length,
        vignetted: res.vignettedCount
      });
    }

    return { bundles, imagePlaneZMm: +imagePlaneZMm.toFixed(4), rmsSpotMm, blockedCount, tracedCount };
  }

  /** Paraxial back focal length of the scaled prescription (marginal ray solve). */
  opticalBackFocalLengthMm() {
    const surfaces = this.optics.surfaces;
    let y = 1,
      u = 0,
      n = 1,
      yLast = 1;
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      const nAfter = s.material === 'air' ? 1.0 : refractiveIndex(s.material, this.designLambdaUm);
      if (s.Rmm !== 0) {
        const phi = (nAfter - n) / s.Rmm;
        u = (n * u - y * phi) / nAfter;
      } else {
        u = (n * u) / nAfter;
      }
      yLast = y;
      if (i < surfaces.length - 1) y = y + u * s.thicknessMm;
      n = nAfter;
    }
    return -yLast / u;
  }

  // =========================================================================
  // 3. Optomechanics: VCM actuator, CIS die, rigid-flex PCB (real solids)
  // =========================================================================

  /** Annular ring shell (closed profile) revolved — used for coil/magnet/yoke. */
  ringShellMesh(rInner, rOuter, zHalf, sectors = 48) {
    const profile = [
      { z: -zHalf, r: rInner },
      { z: -zHalf, r: rOuter },
      { z: zHalf, r: rOuter },
      { z: zHalf, r: rInner }
    ];
    const mesh = weldVertices(revolveClosedProfile(profile, sectors), 1e-4);
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  /**
   * Voice-Coil Motor autofocus actuator: coil former (copper winding pack),
   * NdFeB magnet ring, back-iron yoke, carriage sleeve around L4, and two
   * guide rails. Dynamic performance (stroke, settling time) comes from the
   * optics module's RK4 solver vcmStroke().
   */
  generateVcm({ carriageSemiDiameterMm, phase } = {}) {
    // Numeric guard, fail-closed: a non-finite/absent carriage diameter would
    // silently poison every ring-shell and rail mesh downstream with NaN.
    const carriageSdMm = Number(carriageSemiDiameterMm);
    if (!Number.isFinite(carriageSdMm) || carriageSdMm <= 0) {
      throw new Error('generateVcm: carriageSemiDiameterMm must be a finite positive number (mm)');
    }
    const rCarriage = Math.max(carriageSdMm, 12) + 1.5;
    const nearGap = 2.0;
    const coil = this.ringShellMesh(rCarriage + nearGap, rCarriage + nearGap + 3.2, 7.0);
    const magnet = this.ringShellMesh(rCarriage + nearGap + 4.4, rCarriage + nearGap + 6.6, 3.4);
    const yoke = this.ringShellMesh(rCarriage + nearGap + 6.6, rCarriage + nearGap + 8.4, 5.0, 48);
    const carriage = this.ringShellMesh(rCarriage - 1.5, rCarriage + 0.4, 5.5);

    // Guide rails: rectangular tubes swept along z (two, diametric).
    const railSection = [
      [-1.4, 0],
      [1.4, 0],
      [1.4, 2.6],
      [-1.4, 2.6]
    ];
    const stations = [];
    for (let i = 0; i <= 6; i++) {
      const z = -15 + (i * 30) / 6;
      stations.push({ origin: [0, 0, z], exu: [1, 0, 0], eyv: [0, 1, 0] });
    }
    const rails = [];
    for (const rx of [-1, 1]) {
      const stAuto = stations.map((st) => ({
        origin: [rx * (rCarriage + nearGap + 12.5), 0, st.origin[2]],
        exu: st.exu,
        eyv: st.eyv
      }));
      const rail = weldVertices(sweepSectionAlongStations(railSection, stAuto), 1e-4);
      rail.audit = meshWaterTightness(rail);
      rails.push(rail);
    }

    // Real VCM dynamics from the optics module (RK4, m·z'' + c·z' + k·z = B I L)
    // with physically consistent parameters: the module fixes the active
    // conductor length at 0.02 m inside its 0.55 T gap, so a representative
    // 350 mA AF-IC drive peak against a 12 N/m module suspension (45 mg
    // carriage, ζ ≈ 0.3) yields a ~0.32 mm autofocus stroke — module-class
    // numbers. (Settling to the solver's ±0.5 µm band may legitimately not
    // occur inside the 20 ms window and is then reported as null.)
    let dynamics = null;
    try {
      const v = this.optics.vcmStroke({
        currentProfile: [
          { tMs: 0, currentA: 0 },
          { tMs: 5, currentA: 0.35 }
        ],
        B: VCM_B_TESLA,
        mass: 0.045e-3,
        k: 12,
        c: 0.014,
        lensStrokeLimitMm: 0.35
      });
      dynamics = {
        strokeMm: v.finalZUm / 1000,
        targetMm: v.zTargetUm / 1000,
        settlingTimeMs: v.settlingTimeMs, // null = not settled to ±0.5 µm in window
        solver: 'RK4 fixed-step (camera_lens_assembly_cad.vcmStroke), 350 mA peak, 12 N/m suspension'
      };
    } catch (err) {
      dynamics = { error: String(err && err.message) };
    }

    // Meshes are in millimetres: volumes integrate in mm³ → convert
    // mm³·1e-9 = m³ for density application, then kg→g.
    const massG = (mesh, density) => +(meshMassProperties(mesh, density).volumeM3 * 1e-9 * density * 1000).toFixed(3);
    return {
      meshes: { coil, magnet, yoke, carriage, rails },
      metadata: {
        partNumber: 'VCM-ACTUATOR-01',
        partName: 'Voice-Coil Motor Autofocus Actuator',
        materialName: 'NdFeB N52 magnets + OFHC copper coils + Si-Fe return yoke',
        isEngineeringPart: true,
        coilMassG: massG(coil, 8900), // copper
        magnetMassG: massG(magnet, 7500),
        yokeMassG: massG(yoke, 7650),
        railMassG: +(massG(rails[0], 6030) * rails.length).toFixed(3), // zirconia
        carriageSemiDiameterMm: +rCarriage.toFixed(2),
        // Real per-amp force constant: F = B·I·L of the dynamics call above
        // (VCM_B_TESLA · VCM_L_METERS), replacing the fabricated 1.45.
        forceConstantNPerA: +(VCM_B_TESLA * VCM_L_METERS).toFixed(6),
        strokeRangeMm: dynamics && dynamics.strokeMm ? +dynamics.strokeMm.toFixed(3) : null,
        settlingTimeMs: dynamics ? dynamics.settlingTimeMs : null,
        dynamicsSolver: dynamics ? dynamics.solver : null,
        dynamics: dynamics || undefined,
        phase: phase || 'autofocus'
      }
    };
  }

  /**
   * 12 MP 4T-PPD back-illuminated CIS die: silicon substrate, field-free
   * bevel, active well (microlens plane), and Au wire bonds along the top.
   */
  generateCisDie() {
    // Square silicon die (7.4 × 5.8 mm outline) with the rectangular active
    // well inset on the front face — a true hexahedral solid, not a revolve.
    const substrate = this.boxMesh(3.7, 2.9, -0.5, 0.5);
    substrate.audit = meshWaterTightness(substrate);

    // Active well: thin square slab (box built as a hexahedron sweep)
    const activeWell = this.boxMesh(CIS_ACTIVE_W_MM / 2, CIS_ACTIVE_H_MM / 2, 0, 0.05);

    // Wire bonds: swept circular arcs from die pad to PCB pad (12 bonds).
    // Bond span re-derived for the on-die layout: the 7.4 x 5.8 mm die
    // outline has half-width 3.7 mm, so the die bond pads start at
    // x = 3.4 mm (<= 3.5 — 0.3 mm inside the die edge; the previous 5.6 mm
    // start floated the pads off-die) and the 12 pads span |y| <= 2.7 mm
    // (0.2 mm inside the 2.9 mm die half-height). The 2.6 mm splay to the
    // PCB pad row is unchanged.
    const bonds = [];
    const bondSection = [
      [-0.06, 0],
      [0.06, 0],
      [0.06, 0.12],
      [-0.06, 0.12]
    ];
    for (let b = 0; b < 12; b++) {
      const y = -2.7 + (5.4 * b) / 11;
      const st = [];
      for (let i = 0; i <= 6; i++) {
        const f = i / 6;
        const z = 0.1 + 1.1 * Math.sin(Math.PI * f);
        const x = 3.4 + 2.6 * f;
        st.push({ origin: [x, y, z], exu: [1, 0, 0], eyv: [0, 0, 1] });
      }
      bonds.push(weldVertices(sweepSectionAlongStations(bondSection, st), 1e-4));
    }
    for (const bond of bonds) bond.audit = meshWaterTightness(bond);

    return {
      meshes: { substrate, activeWell, bonds },
      metadata: {
        partNumber: 'CIS-DIE-4TPPD',
        partName: '12 MP 4T-PPD Back-Illuminated CMOS Image Sensor Die',
        materialName: 'Silicon substrate + Cu/Au interconnects + microlens wafer',
        isEngineeringPart: true,
        activeAreaMm: `${CIS_ACTIVE_W_MM} x ${CIS_ACTIVE_H_MM} mm`,
        pixelPitchUm: 1.4,
        resolution: '4000 x 3000',
        shutterType: 'rolling electronic, 4T pinned photodiode',
        wireBondCount: bonds.length,
        substrateMassG: +(meshMassProperties(substrate, 2330).volumeM3 * 1e-9 * 2330 * 1000).toFixed(3)
      }
    };
  }

  /**
   * 6-layer rigid-flex interconnect PCB (MIPI CSI-2 4-lane): rigid board,
   * two swept flex tails bending out of plane, board-to-board connector.
   */
  generateRigidFlexPcb({ boardCentreZMm } = {}) {
    const board = this.boxMesh(9.0, 7.0, 0, 0.8);
    const tails = [];
    const tailSection = [
      [-3.2, 0],
      [3.2, 0],
      [3.2, 0.16],
      [-3.2, 0.16]
    ];
    for (const sy of [-1, 1]) {
      const st = [];
      for (let i = 0; i <= 8; i++) {
        const f = i / 8;
        const x = 9.0 + 6.0 * f;
        const z = 0.9 - 4.2 * f * f;
        st.push({ origin: [x, sy * 3.2 * f, z], exu: [1, 0, 0], eyv: [0, 0, 1] });
      }
      const tail = weldVertices(sweepSectionAlongStations(tailSection, st), 1e-4);
      tail.audit = meshWaterTightness(tail);
      tails.push(tail);
    }
    const connector = this.boxMesh(2.0, 5.0, 10.6, 1.6);
    return {
      meshes: { board, tails, connector },
      metadata: {
        partNumber: 'PCB-RIGIDFLEX-6L',
        partName: '6-Layer Polyimide Rigid-Flex Interconnect PCB',
        materialName: 'Polyimide dielectric + 35 um Cu foil + ENIG finish',
        isEngineeringPart: true,
        layerCount: 6,
        differentialPairs: 'MIPI CSI-2 4-lane, 100 ohm',
        boardSizeMm: '18 x 14 x 0.8',
        flexTailCount: tails.length
      }
    };
  }

  /** Axis-aligned solid box mesh (centre z = z0, half-extents hw/hh, height h). */
  boxMesh(hw, hh, z0, h) {
    const positions = [];
    const indices = [];
    // 8 corners, 12 triangles — outward-normal winding on all 6 faces, closed hexahedron
    const corners = [
      [-hw, -hh, z0],
      [hw, -hh, z0],
      [hw, hh, z0],
      [-hw, hh, z0],
      [-hw, -hh, z0 + h],
      [hw, -hh, z0 + h],
      [hw, hh, z0 + h],
      [-hw, hh, z0 + h]
    ];
    for (const c of corners) positions.push(c[0], c[1], c[2]);
    const faces = [
      [0, 3, 2, 1],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7]
    ];
    for (const f of faces) {
      indices.push(f[0], f[1], f[2], f[0], f[2], f[3]);
    }
    const mesh = weldVertices(
      {
        positions: new Float32Array(positions),
        indices: new Uint32Array(indices),
        vertexCount: positions.length / 3,
        triangleCount: indices.length / 3
      },
      1e-9
    );
    mesh.audit = meshWaterTightness(mesh);
    return mesh;
  }

  // =========================================================================
  // 4. Full assembly
  // =========================================================================

  generateAssembly(options = {}) {
    if (
      options &&
      typeof options === 'object' &&
      (options.focalLengthMm !== undefined ||
        options.nominalEflMm !== undefined ||
        options.fNumber !== undefined ||
        options.apertureF !== undefined ||
        options.presetName !== undefined ||
        options.radialRings !== undefined ||
        options.numRadial !== undefined ||
        options.radialSegments !== undefined ||
        options.numTheta !== undefined)
    ) {
      const configured = new CameraCadGenerator({
        ...this.options,
        ...options
      });
      return configured.generateAssembly();
    }
    const { elements, surfaces } = this.parseElements();
    const rays = this.traceRaySets();

    // Paraxial fingerprint of the CONSUMED prescription (real EFL of the
    // scaled surfaces — the module normalised it to nominalEflMm).
    const eflMm = this.computeEffectiveFocalLengthMm();

    // The VCM carriage carries the power element downstream of the stop.
    // Preset-safe indexing (FIP: the cooke-triplet stock has only 3 elements,
    // so elements[3] is undefined there and the previous hard index crashed
    // with a TypeError on `.semiDiameterMm`): double-gauss keeps riding L4,
    // a 3-element stock falls back to its last (third, positive) element.
    const carriageElem = elements[3] || elements[elements.length - 1];
    if (!carriageElem || !Number.isFinite(carriageElem.semiDiameterMm) || carriageElem.semiDiameterMm <= 0) {
      throw new Error('CameraCadGenerator: no usable VCM carriage element (cooke-triplet has 3 elements; VCM carriage requires >= 4 or a valid last element)');
    }
    const vcm = this.generateVcm({ carriageSemiDiameterMm: carriageElem.semiDiameterMm });
    const cis = this.generateCisDie();
    const pcb = this.generateRigidFlexPcb();

    const totalLengthMm =
      +elements[elements.length - 1].zFrontMm.toFixed(2) + elements[elements.length - 1].thicknessMm;

    const optomechanics = [vcm.metadata, cis.metadata, pcb.metadata];
    return {
      success: true,
      provenance: {
        prescriptionSource: 'src/core/optics/camera_lens_assembly_cad.js (RAW_PRESCRIPTIONS.double-gauss)',
        preset: this.presetName,
        normalisedEflMm: this.nominalEflMm,
        designLambdaUm: this.designLambdaUm,
        sagEquation: 'z(r) = r²/R / (1 + sqrt(1 − (1+k)·r²/R²))',
        rayTracer:
          'sequential sagged-surface intersections + vector Snell (CameraLensAssemblyCad.traceRayPath/traceRays)',
        claims: 'experimental research geometry — no optical or product approval implied'
      },
      focalLengthMm: +eflMm.toFixed(3),
      fNumber: this.apertureF,
      entrancePupilDiameterMm: +(this.nominalEflMm / this.apertureF).toFixed(3),
      totalLengthMm,
      imagePlaneZMm: rays.imagePlaneZMm,
      elements,
      surfaces: surfaces.map((s, i) => ({
        index: i,
        Rmm: +s.Rmm.toFixed(4),
        thicknessMm: +s.thicknessMm.toFixed(4),
        material: s.material,
        semiDiameterMm: +s.semiDiameterMm.toFixed(3),
        stop: !!s.stop
      })),
      rayTrace: rays,
      optomechanics,
      vcmMeshes: vcm.meshes,
      cisMeshes: cis.meshes,
      pcbMeshes: pcb.meshes
    };
  }

  /** Marginal-ray EFL (-1/u_final) of the scaled prescription. */
  computeEffectiveFocalLengthMm() {
    const surfaces = this.optics.surfaces;
    let y = 1,
      u = 0,
      n = 1;
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      const nAfter = s.material === 'air' ? 1.0 : refractiveIndex(s.material, this.designLambdaUm);
      if (s.Rmm !== 0) {
        const phi = (nAfter - n) / s.Rmm;
        u = (n * u - y * phi) / nAfter;
      } else {
        u = (n * u) / nAfter;
      }
      if (i < surfaces.length - 1) y += u * s.thicknessMm;
      n = nAfter;
    }
    return -1 / u;
  }

  // =========================================================================
  // 5. Three.js hierarchy (glass optics + optomechanics + traced rays)
  // =========================================================================

  buildThreeGroup(THREE, overrides = {}) {
    const assembly = this.generateAssembly(overrides);
    const group = new THREE.Group();
    group.name = overrides.groupName || 'Camera_DoubleGauss_Assembly';

    const glassMatByMaterial = {
      NBK7: new THREE.MeshPhysicalMaterial({
        color: 0xcfe8ff,
        metalness: 0,
        roughness: 0.02,
        transmission: 0.92,
        transparent: true,
        thickness: 12,
        ior: assembly.elements[0].refractiveIndexNd,
        name: 'NBK7_OpticalCrown'
      }),
      SF2: new THREE.MeshPhysicalMaterial({
        color: 0xe7d9ff,
        metalness: 0,
        roughness: 0.03,
        transmission: 0.9,
        transparent: true,
        thickness: 6,
        ior: assembly.elements[1].refractiveIndexNd,
        name: 'SF2_OpticalFlint'
      })
    };
    addMeshFromParts(assembly.elements);

    function addMeshFromParts(elems) {
      for (const elem of elems) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(elem.mesh.positions, 3));
        geom.setAttribute('normal', new THREE.BufferAttribute(elem.mesh.normals, 3));
        geom.setIndex(new THREE.BufferAttribute(elem.mesh.indices, 1));
        const part = new THREE.Mesh(geom, glassMatByMaterial[elem.material] || glassMatByMaterial.NBK7);
        part.name = elem.partNumber;
        part.userData = {
          isEngineeringPart: true,
          partNumber: elem.partNumber,
          partName: elem.partName,
          materialName: elem.materialName,
          material: elem.material,
          function: 'Refractive prescription element',
          refractiveIndexNd: elem.refractiveIndexNd,
          R1Mm: elem.R1Mm,
          R2Mm: elem.R2Mm,
          basePosZ: elem.zFrontMm,
          explodeZ: elem.zFrontMm
        };
        group.add(part);
      }
    }

    // --- VCM actuator (coil/magnet/yoke/carriage/rails around the carriage
    // element's z; preset-safe: last element on 3-element stocks) ---
    const carriageZElem = assembly.elements[3] || assembly.elements[assembly.elements.length - 1];
    if (!carriageZElem) throw new Error('buildThreeGroup: no lens element available for the VCM carriage');
    const vcmZ = carriageZElem.zFrontMm + carriageZElem.thicknessMm / 2;
    const vcmMat = {
      coil: new THREE.MeshStandardMaterial({
        color: 0xb45309,
        metalness: 0.9,
        roughness: 0.3,
        name: 'OFHC_Copper_Coil'
      }),
      magnet: new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.95, roughness: 0.12, name: 'NdFeB_N52' }),
      yoke: new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.98, roughness: 0.2, name: 'SiFe_Yoke' }),
      carriage: new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        metalness: 0.9,
        roughness: 0.25,
        name: 'Al_Carriage'
      }),
      rail: new THREE.MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.98, roughness: 0.08, name: 'ZrO2_Rail' })
    };
    const vcmGroup = new THREE.Group();
    vcmGroup.name = 'VCM-ACTUATOR-01';
    const addVcmPart = (mesh, mat, name, dz = 0) => {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const part = new THREE.Mesh(geom, mat);
      part.position.z = vcmZ + dz;
      part.name = name;
      part.userData = {
        isEngineeringPart: true,
        partNumber: name,
        partName: `${assembly.optomechanics[0].partName} (${name})`,
        materialName: mat.name || assembly.optomechanics[0].materialName
      };
      vcmGroup.add(part);
    };
    addVcmPart(assembly.vcmMeshes.coil, vcmMat.coil, 'VCM-COIL-01');
    addVcmPart(assembly.vcmMeshes.magnet, vcmMat.magnet, 'VCM-MAGNET-01');
    addVcmPart(assembly.vcmMeshes.yoke, vcmMat.yoke, 'VCM-YOKE-01');
    addVcmPart(assembly.vcmMeshes.carriage, vcmMat.carriage, 'VCM-CARRIAGE-01', 0.6);
    assembly.vcmMeshes.rails.forEach((rail, i) => addVcmPart(rail, vcmMat.rail, `VCM-RAIL-0${i + 1}`));
    vcmGroup.userData = assembly.optomechanics[0];
    group.add(vcmGroup);

    // --- CIS die at the image plane ---
    const cisZ = assembly.imagePlaneZMm;
    const cisGroup = new THREE.Group();
    cisGroup.name = 'CIS-DIE-4TPPD';
    const addCisPart = (mesh, mat, name, dz = 0) => {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const part = new THREE.Mesh(geom, mat);
      part.position.z = cisZ + dz;
      part.name = name;
      part.userData = {
        isEngineeringPart: true,
        partNumber: name,
        partName: `${assembly.optomechanics[1].partName} (${name})`,
        materialName: mat.name || assembly.optomechanics[1].materialName
      };
      cisGroup.add(part);
    };
    const siMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.9,
      roughness: 0.15,
      name: 'Silicon_Substrate'
    });
    const activeMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x075985,
      emissiveIntensity: 0.35,
      metalness: 0.6,
      roughness: 0.2,
      name: 'Photodiode_ActiveArea'
    });
    const bondMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      metalness: 1.0,
      roughness: 0.25,
      name: 'Au_WireBond'
    });
    addCisPart(assembly.cisMeshes.substrate, siMat, 'CIS-SUBSTRATE');
    addCisPart(assembly.cisMeshes.activeWell, activeMat, 'CIS-ACTIVE-WELL', 0.06);
    assembly.cisMeshes.bonds.forEach((bond, i) => addCisPart(bond, bondMat, `CIS-BOND-${i + 1}`));
    cisGroup.userData = assembly.optomechanics[1];
    group.add(cisGroup);

    // --- Rigid-flex PCB just behind the die ---
    const pcbGroup = new THREE.Group();
    pcbGroup.name = 'PCB-RIGIDFLEX-6L';
    const pcbRigidMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.5,
      metalness: 0.1,
      name: 'SolderMask_Green'
    });
    const flexMat = new THREE.MeshStandardMaterial({
      color: 0xd9a13b,
      roughness: 0.45,
      metalness: 0.15,
      name: 'Polyimide_Flex'
    });
    const addPcbPart = (mesh, mat, name, dz = 0) => {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const part = new THREE.Mesh(geom, mat);
      part.position.z = cisZ + dz;
      part.name = name;
      part.userData = {
        isEngineeringPart: true,
        partNumber: name,
        partName: `${assembly.optomechanics[2].partName} (${name})`,
        materialName: mat.name || assembly.optomechanics[2].materialName
      };
      pcbGroup.add(part);
    };
    addPcbPart(assembly.pcbMeshes.board, pcbRigidMat, 'PCB-RIGID-BODY', 1.4);
    assembly.pcbMeshes.tails.forEach((tail, i) => addPcbPart(tail, flexMat, `PCB-FLEX-TAIL-${i + 1}`, 1.4));
    addPcbPart(assembly.pcbMeshes.connector, vcmMat.magnet, 'PCB-CONNECTOR-01', 1.2);
    pcbGroup.userData = assembly.optomechanics[2];
    group.add(pcbGroup);

    // --- Traced rays (real polylines to the image plane) ---
    const rayGroup = new THREE.Group();
    rayGroup.name = 'Traced_Ray_Bundles';
    const rayColors = { 0: 0xf59e0b, 10: 0x38bdf8, 19.5: 0xa78bfa };
    for (const bundle of assembly.rayTrace.bundles) {
      for (const path of bundle.paths) {
        const pts = path.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
        if (pts.length < 2) continue;
        const geom = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(
          geom,
          new THREE.LineBasicMaterial({
            color: rayColors[bundle.fieldDeg] ?? 0xf59e0b,
            transparent: true,
            opacity: 0.75
          })
        );
        line.name = `RAY-F${bundle.fieldDeg}`;
        line.userData = {
          isRayTrace: true,
          fieldDeg: bundle.fieldDeg,
          wavelengthUm: path.wavelengthUm,
          pointsCount: pts.length
        };
        rayGroup.add(line);
      }
    }
    rayGroup.userData = {
      isEngineeringPart: false,
      partName: 'Traced 3D ray polylines (sagged-surface intersections + vector Snell)',
      function: 'RayTracedGeometry',
      imagePlaneZMm: assembly.imagePlaneZMm,
      rmsSpotMetadata: assembly.rayTrace.rmsSpotMm
    };
    group.add(rayGroup);

    group.userData = {
      assemblyType: 'double-gauss-objective',
      assemblyProvenance: assembly.provenance,
      focalLengthMm: assembly.focalLengthMm,
      fNumber: assembly.fNumber
    };

    return {
      group,
      assembly,
      partsList: [...assembly.elements, ...assembly.optomechanics],
      totalPartsCount: assembly.elements.length + assembly.optomechanics.length
    };
  }
}

const _cameraCadExports = {
  CameraCadGenerator,
  RAW_PRESCRIPTIONS,
  CIS_ACTIVE_W_MM,
  CIS_ACTIVE_H_MM
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = _cameraCadExports;
}
if (typeof window !== 'undefined') {
  window.CameraCadGenerator = CameraCadGenerator;
  window.OmniCameraCad = _cameraCadExports;
}

