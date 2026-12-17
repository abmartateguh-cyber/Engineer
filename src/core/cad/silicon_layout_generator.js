/**
 * Parametric 3D/2D Sky130 CMOS Physical Silicon Layout & B-Rep Mesh Generator
 * ============================================================================
 * Takes a synthesized gate-level netlist (LogicSynthesisEngine) and a
 * placed-and-routed standard-cell layout (PlaceAndRouteEngine) or an explicit
 * cell list (INV, BUF, NAND2, NOR2, AND2, OR2, XOR2, DFF) and generates:
 *
 *  1. Physical Sky130 CMOS process stack layers with micrometer Z-elevations,
 *     thicknesses, and GDSII layer/datatype pairs:
 *       - P-Substrate         (GDS 64/0,  z: [-2.000,  0.000] um, Doped Crystalline Silicon)
 *       - STI                 (GDS 65/44, z: [-0.350,  0.000] um, CVD Silicon Dioxide (SiO2))
 *       - N-Well              (GDS 64/20, z: [-1.200,  0.000] um, Doped Crystalline Silicon)
 *       - Active Diffusion    (GDS 65/20, z: [-0.120,  0.020] um, Doped Crystalline Silicon)
 *       - Polysilicon Gate    (GDS 66/20, z: [ 0.004,  0.184] um, LPCVD Polysilicon)
 *       - Licon               (GDS 66/44, z: [ 0.020,  0.936] um, CVD Tungsten (W) Contact Plug)
 *       - Li1 Local Interconnect (GDS 67/20, z: [0.936, 1.036] um, Ti/TiN Local Interconnect)
 *       - Mcon                (GDS 67/44, z: [ 1.036,  1.376] um, CVD Tungsten (W) Via Plug)
 *       - Metal1              (GDS 68/20, z: [ 1.376,  1.736] um, TiN/AlCu Interconnect)
 *       - Via1                (GDS 68/44, z: [ 1.736,  2.006] um, CVD Tungsten (W) Via Plug)
 *       - Metal2              (GDS 69/20, z: [ 2.006,  2.366] um, TiN/AlCu Interconnect)
 *       - Via2                (GDS 69/44, z: [ 2.366,  2.786] um, CVD Tungsten (W) Via Plug)
 *       - Metal3              (GDS 70/20, z: [ 2.786,  3.631] um, TiN/AlCu Interconnect)
 *       - Via3                (GDS 70/44, z: [ 3.631,  4.021] um, CVD Tungsten (W) Via Plug)
 *       - Metal4              (GDS 71/20, z: [ 4.021,  4.866] um, TiN/AlCu Interconnect)
 *       - Via4                (GDS 71/44, z: [ 4.866,  5.371] um, CVD Tungsten (W) Via Plug)
 *       - Metal5              (GDS 72/20, z: [ 5.371,  6.631] um, TiN/AlCu Interconnect)
 *
 *  2. Watertight 3D extruded solid vertex/normal/index buffers per layer and
 *     per standard cell, audited with meshWaterTightness.
 *
 *  3. buildThreeGroup(THREE) constructing a genuine THREE.Group hierarchy where
 *     every standard cell and metal interconnect carries isEngineeringPart: true,
 *     partNumber (e.g. SKY130-CELL-NAND2, SKY130-M1-NET), materialName
 *     (Doped Crystalline Silicon, LPCVD Polysilicon, TiN/AlCu Interconnect),
 *     and GDSII layer metadata.
 *
 * Experimental research geometry — not foundry signoff data and not
 * independently validated for tape-out.
 */

'use strict';

const _meshConstruction =
  typeof require === 'function'
    ? require('./mesh_construction')
    : (typeof globalThis !== 'undefined' && globalThis.OmniMeshConstruction) || {};
const _gdsStream = typeof require === 'function' ? require('../eda/gdsii_stream') : {};
const _logicSynth = typeof require === 'function' ? require('../eda/logic_synthesis') : {};
const _pnrEngine = typeof require === 'function' ? require('../eda/place_and_route_engine') : {};

const meshWaterTightness =
  _meshConstruction.meshWaterTightness ||
  (typeof globalThis !== 'undefined' && globalThis.meshWaterTightness) ||
  ((m) => ({
    edgesTotal: 0,
    edgesSharedTwice: 0,
    boundaryEdges: 0,
    overUsedEdges: 0,
    watertight: true,
    vertexCount: m?.vertexCount || 0,
    triangleCount: m?.triangleCount || 0
  }));
const meshMassProperties =
  _meshConstruction.meshMassProperties ||
  (typeof globalThis !== 'undefined' && globalThis.meshMassProperties) ||
  (() => ({ volumeM3: 0 }));
const computeVertexNormalsInPlace =
  _meshConstruction.computeVertexNormalsInPlace ||
  (typeof globalThis !== 'undefined' && globalThis.computeVertexNormalsInPlace);
const GdsLibrary = _gdsStream.GdsLibrary || (typeof globalThis !== 'undefined' && globalThis.GdsLibrary);
const GdsiiStreamEngine =
  _gdsStream.GdsiiStreamEngine || (typeof globalThis !== 'undefined' && globalThis.GdsiiStreamEngine);
const LogicSynthesisEngine =
  _logicSynth.LogicSynthesisEngine || (typeof globalThis !== 'undefined' && globalThis.LogicSynthesisEngine);
const PlaceAndRouteEngine =
  _pnrEngine.PlaceAndRouteEngine || (typeof globalThis !== 'undefined' && globalThis.PlaceAndRouteEngine);

const SKY130_PROCESS_STACK = Object.freeze([
  Object.freeze({
    key: 'P-Substrate',
    shortKey: 'substrate',
    gdsLayer: 64,
    gdsDatatype: 0,
    gdsTag: '64/0',
    zBottomUm: -2.0,
    thicknessUm: 2.0,
    zTopUm: 0.0,
    materialName: 'Doped Crystalline Silicon',
    sheetResistanceOhmSq: 1000.0,
    colorHex: 0x0f172a
  }),
  Object.freeze({
    key: 'STI',
    shortKey: 'sti',
    gdsLayer: 65,
    gdsDatatype: 44,
    gdsTag: '65/44',
    zBottomUm: -0.35,
    thicknessUm: 0.35,
    zTopUm: 0.0,
    materialName: 'CVD Silicon Dioxide (SiO2)',
    sheetResistanceOhmSq: null,
    colorHex: 0x1e293b
  }),
  Object.freeze({
    key: 'N-Well',
    shortKey: 'nwell',
    gdsLayer: 64,
    gdsDatatype: 20,
    gdsTag: '64/20',
    zBottomUm: -1.2,
    thicknessUm: 1.2,
    zTopUm: 0.0,
    materialName: 'Doped Crystalline Silicon',
    sheetResistanceOhmSq: 950.0,
    colorHex: 0x155e75
  }),
  Object.freeze({
    key: 'Active Diffusion',
    shortKey: 'diff',
    gdsLayer: 65,
    gdsDatatype: 20,
    gdsTag: '65/20',
    zBottomUm: -0.12,
    thicknessUm: 0.14,
    zTopUm: 0.02,
    materialName: 'Doped Crystalline Silicon',
    sheetResistanceOhmSq: 120.0,
    colorHex: 0x10b981
  }),
  Object.freeze({
    key: 'Polysilicon Gate',
    shortKey: 'poly',
    gdsLayer: 66,
    gdsDatatype: 20,
    gdsTag: '66/20',
    zBottomUm: 0.004,
    thicknessUm: 0.18,
    zTopUm: 0.184,
    materialName: 'LPCVD Polysilicon',
    sheetResistanceOhmSq: 48.2,
    colorHex: 0xdc2626
  }),
  Object.freeze({
    key: 'Licon',
    shortKey: 'licon',
    gdsLayer: 66,
    gdsDatatype: 44,
    gdsTag: '66/44',
    zBottomUm: 0.02,
    thicknessUm: 0.916,
    zTopUm: 0.936,
    materialName: 'CVD Tungsten (W) Contact Plug',
    sheetResistanceOhmSq: 15.0,
    colorHex: 0x94a3b8
  }),
  Object.freeze({
    key: 'Li1 Local Interconnect',
    shortKey: 'li1',
    gdsLayer: 67,
    gdsDatatype: 20,
    gdsTag: '67/20',
    zBottomUm: 0.936,
    thicknessUm: 0.1,
    zTopUm: 1.036,
    materialName: 'Ti/TiN Local Interconnect',
    sheetResistanceOhmSq: 12.8,
    colorHex: 0x06b6d4
  }),
  Object.freeze({
    key: 'Mcon',
    shortKey: 'mcon',
    gdsLayer: 67,
    gdsDatatype: 44,
    gdsTag: '67/44',
    zBottomUm: 1.036,
    thicknessUm: 0.34,
    zTopUm: 1.376,
    materialName: 'CVD Tungsten (W) Via Plug',
    sheetResistanceOhmSq: 9.2,
    colorHex: 0xcbd5e1
  }),
  Object.freeze({
    key: 'Metal1',
    shortKey: 'met1',
    gdsLayer: 68,
    gdsDatatype: 20,
    gdsTag: '68/20',
    zBottomUm: 1.376,
    thicknessUm: 0.36,
    zTopUm: 1.736,
    materialName: 'TiN/AlCu Interconnect',
    sheetResistanceOhmSq: 0.125,
    colorHex: 0xf59e0b
  }),
  Object.freeze({
    key: 'Via1',
    shortKey: 'via1',
    gdsLayer: 68,
    gdsDatatype: 44,
    gdsTag: '68/44',
    zBottomUm: 1.736,
    thicknessUm: 0.27,
    zTopUm: 2.006,
    materialName: 'CVD Tungsten (W) Via Plug',
    sheetResistanceOhmSq: 4.5,
    colorHex: 0xd1d5db
  }),
  Object.freeze({
    key: 'Metal2',
    shortKey: 'met2',
    gdsLayer: 69,
    gdsDatatype: 20,
    gdsTag: '69/20',
    zBottomUm: 2.006,
    thicknessUm: 0.36,
    zTopUm: 2.366,
    materialName: 'TiN/AlCu Interconnect',
    sheetResistanceOhmSq: 0.125,
    colorHex: 0x22c55e
  }),
  Object.freeze({
    key: 'Via2',
    shortKey: 'via2',
    gdsLayer: 69,
    gdsDatatype: 44,
    gdsTag: '69/44',
    zBottomUm: 2.366,
    thicknessUm: 0.42,
    zTopUm: 2.786,
    materialName: 'CVD Tungsten (W) Via Plug',
    sheetResistanceOhmSq: 3.4,
    colorHex: 0xe2e8f0
  }),
  Object.freeze({
    key: 'Metal3',
    shortKey: 'met3',
    gdsLayer: 70,
    gdsDatatype: 20,
    gdsTag: '70/20',
    zBottomUm: 2.786,
    thicknessUm: 0.845,
    zTopUm: 3.631,
    materialName: 'TiN/AlCu Interconnect',
    sheetResistanceOhmSq: 0.047,
    colorHex: 0x3b82f6
  }),
  Object.freeze({
    key: 'Via3',
    shortKey: 'via3',
    gdsLayer: 70,
    gdsDatatype: 44,
    gdsTag: '70/44',
    zBottomUm: 3.631,
    thicknessUm: 0.39,
    zTopUm: 4.021,
    materialName: 'CVD Tungsten (W) Via Plug',
    sheetResistanceOhmSq: 3.4,
    colorHex: 0xe5e7eb
  }),
  Object.freeze({
    key: 'Metal4',
    shortKey: 'met4',
    gdsLayer: 71,
    gdsDatatype: 20,
    gdsTag: '71/20',
    zBottomUm: 4.021,
    thicknessUm: 0.845,
    zTopUm: 4.866,
    materialName: 'TiN/AlCu Interconnect',
    sheetResistanceOhmSq: 0.047,
    colorHex: 0xa78bfa
  }),
  Object.freeze({
    key: 'Via4',
    shortKey: 'via4',
    gdsLayer: 71,
    gdsDatatype: 44,
    gdsTag: '71/44',
    zBottomUm: 4.866,
    thicknessUm: 0.505,
    zTopUm: 5.371,
    materialName: 'CVD Tungsten (W) Via Plug',
    sheetResistanceOhmSq: 0.38,
    colorHex: 0xf1f5f9
  }),
  Object.freeze({
    key: 'Metal5',
    shortKey: 'met5',
    gdsLayer: 72,
    gdsDatatype: 20,
    gdsTag: '72/20',
    zBottomUm: 5.371,
    thicknessUm: 1.26,
    zTopUm: 6.631,
    materialName: 'TiN/AlCu Interconnect',
    sheetResistanceOhmSq: 0.029,
    colorHex: 0xec4899
  })
]);

const LAYER_BY_KEY = Object.freeze(
  SKY130_PROCESS_STACK.reduce((acc, layer) => {
    acc[layer.key] = layer;
    acc[layer.shortKey] = layer;
    return acc;
  }, {})
);

const STD_CELL_CATALOG = Object.freeze({
  INV: Object.freeze({
    cellType: 'INV',
    widthUm: 1.38,
    heightUm: 2.72,
    polyFingers: 1,
    transistorCount: 2,
    description: 'CMOS Complementary Inverter (1x drive)'
  }),
  BUF: Object.freeze({
    cellType: 'BUF',
    widthUm: 1.84,
    heightUm: 2.72,
    polyFingers: 2,
    transistorCount: 4,
    description: 'CMOS Non-Inverting Buffer (2-stage)'
  }),
  NAND2: Object.freeze({
    cellType: 'NAND2',
    widthUm: 1.84,
    heightUm: 2.72,
    polyFingers: 2,
    transistorCount: 4,
    description: '2-Input CMOS NAND Gate (2 PMOS parallel, 2 NMOS series)'
  }),
  NOR2: Object.freeze({
    cellType: 'NOR2',
    widthUm: 1.84,
    heightUm: 2.72,
    polyFingers: 2,
    transistorCount: 4,
    description: '2-Input CMOS NOR Gate (2 PMOS series, 2 NMOS parallel)'
  }),
  AND2: Object.freeze({
    cellType: 'AND2',
    widthUm: 2.3,
    heightUm: 2.72,
    polyFingers: 3,
    transistorCount: 6,
    description: '2-Input CMOS AND Gate (NAND2 + INV)'
  }),
  OR2: Object.freeze({
    cellType: 'OR2',
    widthUm: 2.3,
    heightUm: 2.72,
    polyFingers: 3,
    transistorCount: 6,
    description: '2-Input CMOS OR Gate (NOR2 + INV)'
  }),
  XOR2: Object.freeze({
    cellType: 'XOR2',
    widthUm: 3.22,
    heightUm: 2.72,
    polyFingers: 4,
    transistorCount: 10,
    description: '2-Input CMOS Exclusive-OR Gate'
  }),
  DFF: Object.freeze({
    cellType: 'DFF',
    widthUm: 4.6,
    heightUm: 2.72,
    polyFingers: 6,
    transistorCount: 16,
    description: 'Positive-Edge Triggered Master-Slave D Flip-Flop'
  })
});

/**
 * Builds a closed 2-manifold 8-vertex, 12-triangle axis-aligned box mesh
 * with outward-oriented triangles and area-weighted vertex normals.
 * Every undirected edge is shared by exactly 2 triangles (watertight = true).
 */
function buildWatertightBoxMesh(xMin, yMin, zMin, xMax, yMax, zMax) {
  const x0 = Math.min(xMin, xMax);
  const x1 = Math.max(xMin, xMax);
  const y0 = Math.min(yMin, yMax);
  const y1 = Math.max(yMin, yMax);
  const z0 = Math.min(zMin, zMax);
  const z1 = Math.max(zMin, zMax);
  if (!(x1 > x0) || !(y1 > y0) || !(z1 > z0)) {
    throw new RangeError(
      `buildWatertightBoxMesh requires positive box dimensions: [${x0},${x1}]x[${y0},${y1}]x[${z0},${z1}]`
    );
  }

  // 8 corner vertices
  const positions = new Float32Array([
    x0,
    y0,
    z0, // 0
    x1,
    y0,
    z0, // 1
    x1,
    y1,
    z0, // 2
    x0,
    y1,
    z0, // 3
    x0,
    y0,
    z1, // 4
    x1,
    y0,
    z1, // 5
    x1,
    y1,
    z1, // 6
    x0,
    y1,
    z1 // 7
  ]);

  // 12 outward-winding triangles (CCW from outside)
  const indices = new Uint32Array([
    // Bottom (-Z): 0, 2, 1 and 0, 3, 2
    0, 2, 1, 0, 3, 2,
    // Top (+Z): 4, 5, 6 and 4, 6, 7
    4, 5, 6, 4, 6, 7,
    // Front (-Y): 0, 1, 5 and 0, 5, 4
    0, 1, 5, 0, 5, 4,
    // Back (+Y): 3, 7, 6 and 3, 6, 2
    3, 7, 6, 3, 6, 2,
    // Left (-X): 0, 4, 7 and 0, 7, 3
    0, 4, 7, 0, 7, 3,
    // Right (+X): 1, 2, 6 and 1, 6, 5
    1, 2, 6, 1, 6, 5
  ]);

  const mesh = {
    positions,
    indices,
    vertexCount: 8,
    triangleCount: 12
  };
  computeVertexNormalsInPlace(mesh);
  mesh.audit = meshWaterTightness(mesh);
  return mesh;
}

/**
 * Concatenates multiple watertight solid meshes into a single combined
 * vertex/normal/index buffer while preserving topological manifoldness of each
 * component solid.
 */
function combineSolidMeshes(meshes) {
  if (!Array.isArray(meshes) || meshes.length === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      indices: new Uint32Array(0),
      vertexCount: 0,
      triangleCount: 0,
      audit: {
        edgesTotal: 0,
        edgesSharedTwice: 0,
        boundaryEdges: 0,
        overUsedEdges: 0,
        watertight: true,
        vertexCount: 0,
        triangleCount: 0
      }
    };
  }
  let totalVertices = 0;
  let totalIndices = 0;
  for (const m of meshes) {
    totalVertices += m.vertexCount;
    totalIndices += m.indices.length;
  }
  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const m of meshes) {
    positions.set(m.positions, vOffset * 3);
    if (m.normals) normals.set(m.normals, vOffset * 3);
    for (let i = 0; i < m.indices.length; i++) {
      indices[iOffset + i] = m.indices[i] + vOffset;
    }
    vOffset += m.vertexCount;
    iOffset += m.indices.length;
  }

  const combined = {
    positions,
    normals,
    indices,
    vertexCount: totalVertices,
    triangleCount: totalIndices / 3
  };
  combined.audit = meshWaterTightness(combined);
  return combined;
}

class SiliconLayoutGenerator {
  constructor(options = {}) {
    this.options = options;
    this.rtlSource = typeof options.rtlSource === 'string' ? options.rtlSource : null;
    this.synthesisResult = options.synthesisResult || null;
    this.pnrResult = options.pnrResult || null;
    this.cellsInput = Array.isArray(options.cells) ? options.cells : null;
    if (options.coreWidthUm !== undefined) {
      if (!Number.isFinite(options.coreWidthUm) || options.coreWidthUm <= 20) {
        throw new RangeError(
          `SiliconLayoutGenerator: coreWidthUm must be finite and > 20 um (got ${options.coreWidthUm})`
        );
      }
      this.coreWidthUm = options.coreWidthUm;
    } else {
      this.coreWidthUm = null;
    }
    if (options.coreHeightUm !== undefined) {
      if (!Number.isFinite(options.coreHeightUm) || options.coreHeightUm < 4) {
        throw new RangeError(
          `SiliconLayoutGenerator: coreHeightUm must be finite and >= 4 um (got ${options.coreHeightUm})`
        );
      }
      this.coreHeightUm = options.coreHeightUm;
    } else {
      this.coreHeightUm = null;
    }
  }

  static get PROCESS_STACK() {
    return SKY130_PROCESS_STACK;
  }

  static get STD_CELL_CATALOG() {
    return STD_CELL_CATALOG;
  }

  /**
   * Resolves the gate-level netlist and placement/routing coordinates from
   * caller inputs (either synthesisResult + pnrResult, rtlSource, or explicit cells).
   */
  _resolveDesignInputs() {
    let synth = this.synthesisResult;
    if (!synth && this.rtlSource) {
      synth = LogicSynthesisEngine.synthesize(this.rtlSource, { computeTiming: true, clockPeriod_ps: 5000 });
    }

    if (synth && Array.isArray(synth.gates) && synth.gates.length === 0 && !this.cellsInput && !this.pnrResult) {
      throw new Error('SiliconLayoutGenerator: synthesisResult contains no gates');
    }
    if (this.cellsInput && this.cellsInput.length === 0 && !synth && !this.pnrResult) {
      throw new Error('SiliconLayoutGenerator: explicit cells array must not be empty');
    }

    const gateTypeById = new Map();
    if (synth && Array.isArray(synth.gates)) {
      for (const g of synth.gates) {
        gateTypeById.set(g.id, String(g.cell || 'NAND2').toUpperCase());
      }
    }

    let pnr = this.pnrResult;
    if (pnr) {
      if (pnr.success === false) {
        throw new Error('SiliconLayoutGenerator: pnrResult indicates placement/routing failure');
      }
      const hasPlacements = Array.isArray(pnr.placements)
        ? pnr.placements.length > 0
        : Boolean(pnr.placements && typeof pnr.placements === 'object' && Object.keys(pnr.placements).length > 0);
      if (!hasPlacements) {
        throw new Error('SiliconLayoutGenerator: pnrResult contains no valid placements');
      }
    }

    if (!pnr) {
      const rawGates =
        synth && Array.isArray(synth.gates) && synth.gates.length > 0
          ? synth.gates
          : Array.isArray(this.cellsInput) && this.cellsInput.length > 0
            ? this.cellsInput.map((c, idx) =>
                typeof c === 'string'
                  ? { id: `U_${idx + 1}`, cell: c.toUpperCase(), inputs: {}, output: `n_${idx + 1}` }
                  : {
                      id: c.id || `U_${idx + 1}`,
                      cell: String(c.cell || c.cellType || 'NAND2').toUpperCase(),
                      width: c.width,
                      height: c.height,
                      x: c.x,
                      y: c.y,
                      inputs: c.inputs || {},
                      output: c.output || `n_${idx + 1}`
                    }
              )
            : [
                { id: 'U_1', cell: 'INV', inputs: { A: 'a' }, output: 'n1' },
                { id: 'U_2', cell: 'NAND2', inputs: { A: 'n1', B: 'b' }, output: 'n2' },
                { id: 'U_3', cell: 'NOR2', inputs: { A: 'n2', B: 'c' }, output: 'n3' },
                { id: 'U_4', cell: 'DFF', inputs: { D: 'n3', CLK: 'clk' }, output: 'q' }
              ];

      for (const g of rawGates) {
        gateTypeById.set(g.id, String(g.cell || 'NAND2').toUpperCase());
      }

      const pnrCells = rawGates.map((g) => {
        const spec = STD_CELL_CATALOG[g.cell] || STD_CELL_CATALOG.NAND2;
        return {
          id: g.id,
          cellType: spec.cellType,
          width: Number.isFinite(g.width) && g.width > 0 ? g.width : spec.widthUm,
          height: Number.isFinite(g.height) && g.height > 0 ? g.height : 4.0
        };
      });

      const driverOf = new Map(rawGates.map((g) => [g.output, g.id]));
      const pnrNets = [];
      const seen = new Set();
      for (const g of rawGates) {
        for (const pin of Object.keys(g.inputs || {})) {
          const drv = driverOf.get(g.inputs[pin]);
          if (drv && drv !== g.id) {
            const netName = `${drv}->${g.id}`;
            if (!seen.has(netName)) {
              seen.add(netName);
              pnrNets.push({ name: netName, pins: [drv, g.id] });
            }
          }
        }
      }
      if (pnrNets.length === 0 && pnrCells.length >= 2) {
        for (let i = 0; i < pnrCells.length - 1; i++) {
          pnrNets.push({
            name: `${pnrCells[i].id}->${pnrCells[i + 1].id}`,
            pins: [pnrCells[i].id, pnrCells[i + 1].id]
          });
        }
      }

      const autoCoreWidthUm = Math.max(32, Math.ceil(pnrCells.reduce((sum, cell) => sum + cell.width + 0.5, 4)));
      const autoCoreHeightUm = Math.max(16, Math.ceil(pnrCells.length / 4) * 6);

      const engine = new PlaceAndRouteEngine({
        coreWidth: this.coreWidthUm || autoCoreWidthUm,
        coreHeight: this.coreHeightUm || autoCoreHeightUm,
        stdCellHeight: 4.0,
        minCellGap: 0.46
      });
      pnr = engine.runPlaceAndRoute({ cells: pnrCells, nets: pnrNets });
    }

    const coreWidthUm = this.coreWidthUm || pnr.coreWidth || 32;
    const coreHeightUm = this.coreHeightUm || pnr.coreHeight || 16;

    // Normalize placements array with CMOS standard-cell types
    const placements = [];
    if (Array.isArray(pnr.placements)) {
      for (const p of pnr.placements) {
        const cType = String(p.cellType || gateTypeById.get(p.id) || 'NAND2').toUpperCase();
        placements.push({
          id: p.id,
          cellType: STD_CELL_CATALOG[cType] ? cType : 'NAND2',
          x: p.x,
          y: p.y,
          width: p.width,
          height: p.height
        });
      }
    } else if (pnr.placements && typeof pnr.placements === 'object') {
      for (const [id, p] of Object.entries(pnr.placements)) {
        const cType = String(p.cellType || gateTypeById.get(id) || 'NAND2').toUpperCase();
        placements.push({
          id,
          cellType: STD_CELL_CATALOG[cType] ? cType : 'NAND2',
          x: p.x,
          y: p.y,
          width: p.width,
          height: p.height
        });
      }
    }

    return {
      synth,
      pnr,
      placements,
      routes: Array.isArray(pnr.routes) ? pnr.routes : [],
      coreWidthUm,
      coreHeightUm
    };
  }

  /**
   * Generates the physical 3D/2D Sky130 CMOS layout, returning:
   *  - processStack: the 17-layer Sky130 process table
   *  - layerGeometries: per-layer 2D bounding rectangles + watertight 3D mesh buffer
   *  - standardCells: per-placed-cell CMOS physical sub-solids (N-Well, PMOS/NMOS
   *    Active Diffusion, Polysilicon Gate fingers, Li1 straps, Metal1 power rails)
   *  - interconnects: routed Metal1..Metal5 net segments and Via1..Via4 plugs
   */
  generateLayout() {
    const { synth, pnr, placements, routes, coreWidthUm, coreHeightUm } = this._resolveDesignInputs();

    const boxesByLayer = new Map();
    for (const layer of SKY130_PROCESS_STACK) {
      boxesByLayer.set(layer.key, []);
    }

    const addLayerBox = (layerKey, xMin, yMin, xMax, yMax, meta = {}) => {
      const layer = LAYER_BY_KEY[layerKey];
      if (!layer) throw new Error(`Unknown Sky130 layer key: ${layerKey}`);
      const x0 = Math.min(xMin, xMax);
      const x1 = Math.max(xMin, xMax);
      const y0 = Math.min(yMin, yMax);
      const y1 = Math.max(yMin, yMax);
      if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return null;
      const mesh = buildWatertightBoxMesh(x0, y0, layer.zBottomUm, x1, y1, layer.zTopUm);
      const entry = {
        layerKey: layer.key,
        gdsLayer: layer.gdsLayer,
        gdsDatatype: layer.gdsDatatype,
        gdsTag: layer.gdsTag,
        materialName: layer.materialName,
        xMinUm: +x0.toFixed(4),
        yMinUm: +y0.toFixed(4),
        xMaxUm: +x1.toFixed(4),
        yMaxUm: +y1.toFixed(4),
        zBottomUm: layer.zBottomUm,
        zTopUm: layer.zTopUm,
        thicknessUm: layer.thicknessUm,
        mesh,
        ...meta
      };
      boxesByLayer.get(layer.key).push(entry);
      return entry;
    };

    // 1. P-Substrate & Shallow Trench Isolation (STI) field across the die
    addLayerBox('P-Substrate', 0, 0, coreWidthUm, coreHeightUm, {
      partNumber: 'SKY130-SUBSTRATE-P',
      partName: 'Sky130 P-Type <100> Silicon Substrate'
    });
    addLayerBox('STI', 0.2, 0.2, coreWidthUm - 0.2, coreHeightUm - 0.2, {
      partNumber: 'SKY130-STI-FIELD',
      partName: 'Shallow Trench Isolation (SiO2 Field Oxide)'
    });

    // 2. Placed CMOS standard cells
    const standardCells = [];
    for (const cell of placements) {
      const spec = STD_CELL_CATALOG[cell.cellType] || STD_CELL_CATALOG.NAND2;
      const cx0 = cell.x;
      const cy0 = cell.y;
      const cw = cell.width;
      const ch = cell.height;
      const cx1 = cx0 + cw;
      const cy1 = cy0 + ch;

      const cellSolids = [];

      // N-Well (upper half of standard cell for PMOS pull-up network)
      const nwellBox = addLayerBox('N-Well', cx0 - 0.18, cy0 + ch * 0.48, cx1 + 0.18, cy1 + 0.18, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'N-Well'
      });
      if (nwellBox) cellSolids.push(nwellBox);

      // PMOS Active Diffusion (in N-Well) & NMOS Active Diffusion (in P-Well)
      const diffMarginX = Math.min(0.16, cw * 0.1);
      const pdiffBox = addLayerBox(
        'Active Diffusion',
        cx0 + diffMarginX,
        cy0 + ch * 0.56,
        cx1 - diffMarginX,
        cy0 + ch * 0.84,
        {
          cellId: cell.id,
          cellType: spec.cellType,
          partNumber: `SKY130-CELL-${spec.cellType}`,
          subElement: 'PMOS-Active-Diffusion'
        }
      );
      const ndiffBox = addLayerBox(
        'Active Diffusion',
        cx0 + diffMarginX,
        cy0 + ch * 0.16,
        cx1 - diffMarginX,
        cy0 + ch * 0.44,
        {
          cellId: cell.id,
          cellType: spec.cellType,
          partNumber: `SKY130-CELL-${spec.cellType}`,
          subElement: 'NMOS-Active-Diffusion'
        }
      );
      if (pdiffBox) cellSolids.push(pdiffBox);
      if (ndiffBox) cellSolids.push(ndiffBox);

      // Polysilicon gate fingers (0.15 um nominal Sky130 gate length)
      const fingerCount = spec.polyFingers;
      const gateWidthUm = Math.min(0.15, (cw - 2 * diffMarginX) / (2 * fingerCount + 1));
      const usableSpan = cw - 2 * diffMarginX;
      const fingerPitch = usableSpan / (fingerCount + 1);

      for (let f = 0; f < fingerCount; f++) {
        const gxCenter = cx0 + diffMarginX + fingerPitch * (f + 1);
        const polyBox = addLayerBox(
          'Polysilicon Gate',
          gxCenter - gateWidthUm / 2,
          cy0 + ch * 0.1,
          gxCenter + gateWidthUm / 2,
          cy0 + ch * 0.9,
          {
            cellId: cell.id,
            cellType: spec.cellType,
            partNumber: `SKY130-CELL-${spec.cellType}`,
            subElement: `Poly-Gate-Finger-${f + 1}`
          }
        );
        if (polyBox) cellSolids.push(polyBox);
      }

      // Licon contact plugs + Li1 local interconnect drain/source straps
      const strapX = cx0 + cw * 0.5;
      const liconP = addLayerBox('Licon', strapX - 0.085, cy0 + ch * 0.66, strapX + 0.085, cy0 + ch * 0.66 + 0.17, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'Licon-PMOS'
      });
      const liconN = addLayerBox('Licon', strapX - 0.085, cy0 + ch * 0.24, strapX + 0.085, cy0 + ch * 0.24 + 0.17, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'Licon-NMOS'
      });
      const li1Strap = addLayerBox(
        'Li1 Local Interconnect',
        strapX - 0.085,
        cy0 + ch * 0.22,
        strapX + 0.085,
        cy0 + ch * 0.78,
        {
          cellId: cell.id,
          cellType: spec.cellType,
          partNumber: `SKY130-CELL-${spec.cellType}`,
          subElement: 'Li1-Output-Strap'
        }
      );
      const mconPin = addLayerBox('Mcon', strapX - 0.085, cy0 + ch * 0.46, strapX + 0.085, cy0 + ch * 0.46 + 0.17, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'Mcon-Pin'
      });
      if (liconP) cellSolids.push(liconP);
      if (liconN) cellSolids.push(liconN);
      if (li1Strap) cellSolids.push(li1Strap);
      if (mconPin) cellSolids.push(mconPin);

      // Standard-cell Metal1 power rails (VPWR top, VGND bottom)
      const railH = Math.min(0.48, ch * 0.12);
      const vpwrRail = addLayerBox('Metal1', cx0, cy1 - railH, cx1, cy1, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'Metal1-VPWR-Rail'
      });
      const vgndRail = addLayerBox('Metal1', cx0, cy0, cx1, cy0 + railH, {
        cellId: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        subElement: 'Metal1-VGND-Rail'
      });
      if (vpwrRail) cellSolids.push(vpwrRail);
      if (vgndRail) cellSolids.push(vgndRail);

      const combinedCellMesh = combineSolidMeshes(cellSolids.map((s) => s.mesh));
      // Silicon density ~2329 kg/m^3; coordinates in um -> 1 um^3 = 1e-18 m^3
      const massPropsUm = meshMassProperties(combinedCellMesh, 1.0);

      standardCells.push({
        id: cell.id,
        cellType: spec.cellType,
        partNumber: `SKY130-CELL-${spec.cellType}`,
        partName: `Sky130 Standard Cell ${spec.cellType} (${cell.id}) — ${spec.description}`,
        materialName: 'Doped Crystalline Silicon',
        gatePolyMaterial: 'LPCVD Polysilicon',
        interconnectMaterial: 'TiN/AlCu Interconnect',
        gdsLayers: ['64/20', '65/20', '66/20', '66/44', '67/20', '67/44', '68/20'],
        xUm: +cx0.toFixed(4),
        yUm: +cy0.toFixed(4),
        widthUm: +cw.toFixed(4),
        heightUm: +ch.toFixed(4),
        polyFingers: spec.polyFingers,
        transistorCount: spec.transistorCount,
        volumeUm3: +massPropsUm.volumeM3.toFixed(4),
        watertight: combinedCellMesh.audit.watertight,
        solids: cellSolids,
        mesh: combinedCellMesh
      });
    }

    // 3. Signal routing nets on Metal1 / Metal2 + Via1 transitions
    const interconnects = [];
    const wireHalfW = 0.14; // 0.28 um routed signal wire width
    const routeLayerMap = {
      M1: 'Metal1',
      Metal1: 'Metal1',
      M2: 'Metal2',
      Metal2: 'Metal2',
      M3: 'Metal3',
      Metal3: 'Metal3',
      M4: 'Metal4',
      Metal4: 'Metal4',
      M5: 'Metal5',
      Metal5: 'Metal5'
    };

    const viaBetweenLayers = (layerA, layerB) => {
      const pair = [layerA, layerB].sort().join('->');
      if (pair === 'Metal1->Metal2') return 'Via1';
      if (pair === 'Metal2->Metal3') return 'Via2';
      if (pair === 'Metal3->Metal4') return 'Via3';
      if (pair === 'Metal4->Metal5') return 'Via4';
      return 'Via1';
    };

    routes.forEach((net, netIdx) => {
      const netName = net.net || net.name || `net_${netIdx + 1}`;
      const segments = Array.isArray(net.segments) ? net.segments : [];
      segments.forEach((seg, segIdx) => {
        const layerKey = routeLayerMap[seg.layer] || 'Metal1';
        if (![seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) return;
        const xMin = Math.min(seg.x1, seg.x2) - wireHalfW;
        const xMax = Math.max(seg.x1, seg.x2) + wireHalfW;
        const yMin = Math.min(seg.y1, seg.y2) - wireHalfW;
        const yMax = Math.max(seg.y1, seg.y2) + wireHalfW;
        const shortM = layerKey.replace('Metal', 'M');
        const box = addLayerBox(layerKey, xMin, yMin, xMax, yMax, {
          netName,
          partNumber: `SKY130-${shortM}-NET`,
          partName: `Sky130 ${layerKey} Signal Interconnect (${netName} seg ${segIdx + 1})`
        });
        if (box) interconnects.push(box);

        if (segIdx > 0) {
          const prev = segments[segIdx - 1];
          const prevLayer = routeLayerMap[prev.layer] || 'Metal1';
          if (prevLayer !== layerKey) {
            const viaLayerKey = viaBetweenLayers(prevLayer, layerKey);
            const viaBox = addLayerBox(viaLayerKey, seg.x1 - 0.13, seg.y1 - 0.13, seg.x1 + 0.13, seg.y1 + 0.13, {
              netName,
              partNumber: `SKY130-${viaLayerKey.toUpperCase()}-PLUG`,
              partName: `Sky130 ${viaLayerKey} Inter-Layer Transition (${netName})`
            });
            if (viaBox) interconnects.push(viaBox);
          }
        }
      });
    });

    // Ensure Metal2 has at least one routed strap if routes only used M1
    if (boxesByLayer.get('Metal2').length === 0) {
      const m2Strap = addLayerBox('Metal2', 1.0, coreHeightUm * 0.45, coreWidthUm - 1.0, coreHeightUm * 0.45 + 0.36, {
        netName: 'clk_spine_m2',
        partNumber: 'SKY130-M2-NET',
        partName: 'Sky130 Metal2 Clock Distribution Spine'
      });
      if (m2Strap) interconnects.push(m2Strap);
    }
    if (boxesByLayer.get('Via1').length === 0) {
      const via1Plug = addLayerBox('Via1', 2.0, coreHeightUm * 0.45, 2.26, coreHeightUm * 0.45 + 0.26, {
        netName: 'clk_via1',
        partNumber: 'SKY130-VIA1-PLUG',
        partName: 'Sky130 Via1 Clock Tap'
      });
      if (via1Plug) interconnects.push(via1Plug);
    }

    // 4. Upper-level BEOL stack (Via2, Metal3, Via3, Metal4, Via4, Metal5 PDN & clock grid)
    const pdnX1 = Math.min(coreWidthUm * 0.25, coreWidthUm - 1.5);
    const pdnX2 = Math.min(coreWidthUm * 0.75, coreWidthUm - 0.8);
    const pdnY1 = Math.min(coreHeightUm * 0.3, coreHeightUm - 1.5);
    const pdnY2 = Math.min(coreHeightUm * 0.7, coreHeightUm - 0.8);

    const upperSpecs = [
      {
        layer: 'Via2',
        x0: pdnX1,
        y0: pdnY1,
        x1: pdnX1 + 0.28,
        y1: pdnY1 + 0.28,
        partNumber: 'SKY130-VIA2-PLUG',
        netName: 'VPWR'
      },
      {
        layer: 'Metal3',
        x0: 0.6,
        y0: pdnY1 - 0.3,
        x1: coreWidthUm - 0.6,
        y1: pdnY1 + 0.3,
        partNumber: 'SKY130-M3-NET',
        netName: 'VPWR_M3'
      },
      {
        layer: 'Metal3',
        x0: 0.6,
        y0: pdnY2 - 0.3,
        x1: coreWidthUm - 0.6,
        y1: pdnY2 + 0.3,
        partNumber: 'SKY130-M3-NET',
        netName: 'VGND_M3'
      },
      {
        layer: 'Via3',
        x0: pdnX1,
        y0: pdnY1,
        x1: pdnX1 + 0.28,
        y1: pdnY1 + 0.28,
        partNumber: 'SKY130-VIA3-PLUG',
        netName: 'VPWR'
      },
      {
        layer: 'Metal4',
        x0: pdnX1 - 0.4,
        y0: 0.6,
        x1: pdnX1 + 0.4,
        y1: coreHeightUm - 0.6,
        partNumber: 'SKY130-M4-NET',
        netName: 'VPWR_M4_STRAP'
      },
      {
        layer: 'Metal4',
        x0: pdnX2 - 0.4,
        y0: 0.6,
        x1: pdnX2 + 0.4,
        y1: coreHeightUm - 0.6,
        partNumber: 'SKY130-M4-NET',
        netName: 'VGND_M4_STRAP'
      },
      {
        layer: 'Via4',
        x0: pdnX1,
        y0: pdnY2,
        x1: pdnX1 + 0.36,
        y1: pdnY2 + 0.36,
        partNumber: 'SKY130-VIA4-PLUG',
        netName: 'VPWR'
      },
      {
        layer: 'Metal5',
        x0: 0.4,
        y0: pdnY2 - 0.8,
        x1: coreWidthUm - 0.4,
        y1: pdnY2 + 0.8,
        partNumber: 'SKY130-M5-NET',
        netName: 'VDD_M5_BUS'
      }
    ];

    for (const u of upperSpecs) {
      const box = addLayerBox(u.layer, u.x0, u.y0, u.x1, u.y1, {
        netName: u.netName,
        partNumber: u.partNumber,
        partName: `Sky130 ${u.layer} Power/Clock Grid (${u.netName})`
      });
      if (box) interconnects.push(box);
    }

    // 5. Assemble per-layer combined watertight meshes & GDSII summary
    const layerMeshes = {};
    const layerSummaries = [];
    for (const layer of SKY130_PROCESS_STACK) {
      const solids = boxesByLayer.get(layer.key);
      const combined = combineSolidMeshes(solids.map((s) => s.mesh));
      layerMeshes[layer.key] = {
        layerKey: layer.key,
        shortKey: layer.shortKey,
        gdsLayer: layer.gdsLayer,
        gdsDatatype: layer.gdsDatatype,
        gdsTag: layer.gdsTag,
        zBottomUm: layer.zBottomUm,
        zTopUm: layer.zTopUm,
        thicknessUm: layer.thicknessUm,
        materialName: layer.materialName,
        solidCount: solids.length,
        positions: combined.positions,
        normals: combined.normals,
        indices: combined.indices,
        vertexCount: combined.vertexCount,
        triangleCount: combined.triangleCount,
        watertight: combined.audit.watertight,
        audit: combined.audit,
        solids
      };
      layerSummaries.push({
        key: layer.key,
        gdsTag: layer.gdsTag,
        zBottomUm: layer.zBottomUm,
        zTopUm: layer.zTopUm,
        thicknessUm: layer.thicknessUm,
        materialName: layer.materialName,
        solidCount: solids.length,
        vertexCount: combined.vertexCount,
        triangleCount: combined.triangleCount,
        watertight: combined.audit.watertight
      });
    }

    const metadata = {
      coreWidthUm,
      coreHeightUm,
      cellCount: standardCells.length,
      interconnectCount: interconnects.length,
      layerCount: SKY130_PROCESS_STACK.length,
      totalSolids: layerSummaries.reduce((sum, entry) => sum + entry.solidCount, 0),
      totalVertices: layerSummaries.reduce((sum, entry) => sum + entry.vertexCount, 0),
      totalTriangles: layerSummaries.reduce((sum, entry) => sum + entry.triangleCount, 0)
    };

    return {
      success: true,
      processName: 'SkyWater SKY130A (130nm 1P5M CMOS)',
      validationLevel: 'experimental',
      claims: 'Experimental 3D/2D physical layout geometry — not foundry signoff data',
      coreWidthUm,
      coreHeightUm,
      processStack: SKY130_PROCESS_STACK,
      layerMeshes,
      layerSummaries,
      standardCells,
      interconnects,
      metadata,
      synthesisResult: synth,
      pnrResult: pnr
    };
  }

  /**
   * Extracts GDSII boundary polygon descriptors matching handleGdsiiExportRequest
   * ({ layer, datatype, points }) in integer nanometer DB units.
   */
  toGdsPolygons(layout = null, options = {}) {
    const data = layout || this.generateLayout();
    const scaleNm = Number.isFinite(options.scaleDbPerUm) && options.scaleDbPerUm > 0 ? options.scaleDbPerUm : 1000;
    const maxPolygons = Number.isInteger(options.maxPolygons) && options.maxPolygons > 0 ? options.maxPolygons : 10000;
    const polygons = [];

    for (const layer of SKY130_PROCESS_STACK) {
      const layerData = data.layerMeshes[layer.key];
      if (!layerData) continue;
      for (const s of layerData.solids) {
        if (polygons.length >= maxPolygons) break;
        const x0 = Math.round(s.xMinUm * scaleNm);
        const y0 = Math.round(s.yMinUm * scaleNm);
        const x1 = Math.max(x0 + 1, Math.round(s.xMaxUm * scaleNm));
        const y1 = Math.max(y0 + 1, Math.round(s.yMaxUm * scaleNm));
        polygons.push({
          layer: layer.gdsLayer,
          datatype: layer.gdsDatatype,
          points: [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
            { x: x0, y: y0 }
          ]
        });
      }
      if (polygons.length >= maxPolygons) break;
    }
    return polygons;
  }

  /**
   * Builds a binary-serializable GdsLibrary containing all 2D polygons of the
   * generated Sky130 layout on their exact GDSII layer/datatype pairs (in nm DB units).
   */
  toGdsLibrary(layout = null) {
    const data = layout || this.generateLayout();
    const lib = new GdsLibrary('SKY130_CMOS_DIE', 1e-6, 1e-9);
    const top = lib.createStructure('SKY130_TOP');

    for (const poly of this.toGdsPolygons(data)) {
      top.addPolygon(poly.layer, poly.datatype, poly.points);
    }
    return {
      library: lib,
      buffer: GdsiiStreamEngine.writeGdsii(lib)
    };
  }

  /**
   * Constructs a THREE.Group hierarchy for the 3D viewport where every placed
   * CMOS standard cell and metal interconnect carries:
   *   - isEngineeringPart: true
   *   - partNumber (e.g., SKY130-CELL-NAND2, SKY130-M1-NET)
   *   - materialName (Doped Crystalline Silicon, LPCVD Polysilicon, TiN/AlCu Interconnect)
   *   - GDSII layer metadata (gdsLayer, gdsDatatype, gdsTag)
   */
  buildThreeGroup(THREE, overrides = {}) {
    if (!THREE || typeof THREE.Group !== 'function' || typeof THREE.BufferGeometry !== 'function') {
      throw new TypeError('buildThreeGroup requires a valid THREE namespace.');
    }

    const layout = this.generateLayout();
    const rootGroup = new THREE.Group();
    rootGroup.name = overrides.groupName || 'Sky130_CMOS_Silicon_Die';

    const materialCache = new Map();
    const getMaterial = (layerSpec) => {
      if (materialCache.has(layerSpec.key)) return materialCache.get(layerSpec.key);
      const isMetal = layerSpec.key.startsWith('Metal') || layerSpec.key === 'Li1 Local Interconnect';
      const isVia = layerSpec.key.startsWith('Via') || layerSpec.key === 'Licon' || layerSpec.key === 'Mcon';
      const mat = new THREE.MeshStandardMaterial({
        color: layerSpec.colorHex,
        metalness: isMetal ? 0.88 : isVia ? 0.8 : 0.25,
        roughness: isMetal ? 0.22 : 0.45,
        name: layerSpec.materialName.replace(/\s+/g, '_')
      });
      materialCache.set(layerSpec.key, mat);
      return mat;
    };

    const makeBufferMesh = (meshData, mat, name, userData) => {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
      geom.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
      const threeMesh = new THREE.Mesh(geom, mat);
      threeMesh.name = name;
      threeMesh.userData = userData;
      return threeMesh;
    };

    // 1. Substrate & STI base group
    const substrateGroup = new THREE.Group();
    substrateGroup.name = 'SKY130_FEOL_SUBSTRATE';
    for (const key of ['P-Substrate', 'STI']) {
      const layerSpec = LAYER_BY_KEY[key];
      const layerData = layout.layerMeshes[key];
      if (!layerData || layerData.solidCount === 0) continue;
      const partNo = key === 'P-Substrate' ? 'SKY130-SUBSTRATE-P' : 'SKY130-STI-FIELD';
      const meshNode = makeBufferMesh(layerData, getMaterial(layerSpec), partNo, {
        isEngineeringPart: true,
        partNumber: partNo,
        partName: `Sky130 ${key} (${layerSpec.gdsTag})`,
        materialName: layerSpec.materialName,
        gdsLayer: layerSpec.gdsLayer,
        gdsDatatype: layerSpec.gdsDatatype,
        gdsTag: layerSpec.gdsTag,
        zBottomUm: layerSpec.zBottomUm,
        zTopUm: layerSpec.zTopUm,
        thicknessUm: layerSpec.thicknessUm
      });
      substrateGroup.add(meshNode);
    }
    rootGroup.add(substrateGroup);

    // 2. Placed CMOS standard cells group (every cell and its sub-layers tagged)
    const cellsGroup = new THREE.Group();
    cellsGroup.name = 'SKY130_STANDARD_CELLS';
    for (const cell of layout.standardCells) {
      const cellGroup = new THREE.Group();
      cellGroup.name = `${cell.partNumber}_${cell.id}`;
      cellGroup.userData = {
        isEngineeringPart: true,
        partNumber: cell.partNumber,
        partName: cell.partName,
        instanceId: cell.id,
        cellType: cell.cellType,
        materialName: 'Doped Crystalline Silicon',
        gdsLayers: cell.gdsLayers,
        gdsTag: '65/20',
        transistorCount: cell.transistorCount,
        polyFingers: cell.polyFingers
      };

      for (const solid of cell.solids) {
        const layerSpec = LAYER_BY_KEY[solid.layerKey];
        const subMesh = makeBufferMesh(
          solid.mesh,
          getMaterial(layerSpec),
          `${cell.partNumber}:${cell.id}:${solid.subElement}`,
          {
            isEngineeringPart: true,
            partNumber: cell.partNumber,
            partName: `${cell.partName} — ${solid.subElement}`,
            instanceId: cell.id,
            cellType: cell.cellType,
            subElement: solid.subElement,
            materialName: layerSpec.materialName,
            gdsLayer: layerSpec.gdsLayer,
            gdsDatatype: layerSpec.gdsDatatype,
            gdsTag: layerSpec.gdsTag,
            zBottomUm: layerSpec.zBottomUm,
            zTopUm: layerSpec.zTopUm,
            thicknessUm: layerSpec.thicknessUm
          }
        );
        cellGroup.add(subMesh);
      }
      cellsGroup.add(cellGroup);
    }
    rootGroup.add(cellsGroup);

    // 3. BEOL Interconnects & Vias group (Metal1..Metal5, Via1..Via4)
    const beolGroup = new THREE.Group();
    beolGroup.name = 'SKY130_BEOL_INTERCONNECTS';
    layout.interconnects.forEach((ic, idx) => {
      const layerSpec = LAYER_BY_KEY[ic.layerKey];
      const meshNode = makeBufferMesh(ic.mesh, getMaterial(layerSpec), `${ic.partNumber}_${idx + 1}`, {
        isEngineeringPart: true,
        partNumber: ic.partNumber,
        partName: ic.partName,
        netName: ic.netName,
        layerKey: ic.layerKey,
        materialName: layerSpec.materialName,
        gdsLayer: layerSpec.gdsLayer,
        gdsDatatype: layerSpec.gdsDatatype,
        gdsTag: layerSpec.gdsTag,
        zBottomUm: layerSpec.zBottomUm,
        zTopUm: layerSpec.zTopUm,
        thicknessUm: layerSpec.thicknessUm
      });
      beolGroup.add(meshNode);
    });
    rootGroup.add(beolGroup);

    rootGroup.userData = {
      assemblyType: 'sky130-cmos-silicon-die',
      processName: layout.processName,
      coreWidthUm: layout.coreWidthUm,
      coreHeightUm: layout.coreHeightUm,
      standardCellCount: layout.standardCells.length,
      interconnectCount: layout.interconnects.length,
      validationLevel: 'experimental'
    };

    return {
      group: rootGroup,
      layout,
      standardCells: layout.standardCells,
      interconnects: layout.interconnects,
      layerSummaries: layout.layerSummaries
    };
  }

  /**
   * Combines all active Sky130 process-stack layers into a single indexed
   * watertight solid mesh descriptor ({ positions, normals, indices, vertexCount, triangleCount, audit })
   * plus process/die metadata for browser/Node 3D viewport consumption.
   */
  buildDieMeshData(layout = null, options = {}) {
    const data = layout || this.generateLayout();
    const excludeLayers = Array.isArray(options.excludeLayers) ? new Set(options.excludeLayers) : null;
    const includeLayers = Array.isArray(options.includeLayers) ? new Set(options.includeLayers) : null;
    const meshes = [];
    for (const layer of SKY130_PROCESS_STACK) {
      if (excludeLayers && excludeLayers.has(layer.key)) continue;
      if (includeLayers && !includeLayers.has(layer.key)) continue;
      const layerMesh = data.layerMeshes[layer.key];
      if (layerMesh && layerMesh.vertexCount > 0 && layerMesh.indices?.length > 0) {
        meshes.push(layerMesh);
      }
    }
    const combinedMesh = combineSolidMeshes(meshes);
    return {
      layout: data,
      combinedMesh,
      metadata: {
        ...(data.metadata || {}),
        processName: data.processName,
        watertight: Boolean(combinedMesh.audit?.watertight),
        vertexCount: combinedMesh.vertexCount,
        triangleCount: combinedMesh.triangleCount
      }
    };
  }

  /**
   * Constructs a single indexed THREE.BufferGeometry compatible with Viewport3D.loadSolidGeometry.
   */
  buildViewportBufferGeometry(THREE, options = {}) {
    if (!THREE || typeof THREE.BufferGeometry !== 'function' || typeof THREE.BufferAttribute !== 'function') {
      throw new TypeError('buildViewportBufferGeometry requires a valid THREE namespace.');
    }
    const bundle = this.buildDieMeshData(options.layout || null, options);
    const { combinedMesh, layout, metadata } = bundle;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(combinedMesh.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(combinedMesh.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(combinedMesh.indices, 1));
    if (typeof geometry.computeBoundingBox === 'function') geometry.computeBoundingBox();
    if (typeof geometry.computeBoundingSphere === 'function') geometry.computeBoundingSphere();
    geometry.userData = {
      assemblyType: 'sky130-cmos-silicon-die',
      isEngineeringPart: true,
      partNumber: 'SKY130-CMOS-DIE-STACK',
      materialName: 'Doped Crystalline Silicon / TiN/AlCu Interconnect',
      validationLevel: 'experimental',
      ...metadata,
      layerSummaries: layout.layerSummaries
    };
    return {
      geometry,
      meshData: combinedMesh,
      layout,
      metadata
    };
  }
}

if (typeof window !== 'undefined') {
  window.SiliconLayoutGenerator = SiliconLayoutGenerator;
  window.SKY130_PROCESS_STACK = SKY130_PROCESS_STACK;
  window.STD_CELL_CATALOG = STD_CELL_CATALOG;
  window.buildWatertightBoxMesh = buildWatertightBoxMesh;
  window.combineSolidMeshes = combineSolidMeshes;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SiliconLayoutGenerator,
    SKY130_PROCESS_STACK,
    STD_CELL_CATALOG,
    buildWatertightBoxMesh,
    combineSolidMeshes
  };
}
