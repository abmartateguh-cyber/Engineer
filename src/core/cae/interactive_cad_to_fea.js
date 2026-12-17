/**
 * interactive_cad_to_fea.js
 *
 * Interactive CAD-to-CAE bridge: takes a caller-selected solid (its model-space
 * bounding box), the physics boundary conditions stored per selected face by
 * the viewport (Fixed Support / Pressure Load), and runs them through the
 * shared TET10 structural FEA solver chain:
 *
 *   MeshGenerator3D.meshBox (structured TET4)
 *     -> upgradeTet4ToTet10 (midside insertion, corner-order preserving)
 *     -> FEASolver.solveStatic (TET10 30x30 element stiffness, symmetric
 *        sparse Dirichlet elimination, von Mises recovery)
 *
 * The solver receives caller-supplied material properties and consistent
 * model units; the caller (viewport) decides which polygon groups form a
 * physics face and passes each BC as plane + bbox + area in model coordinates.
 *
 * Experimental estimate only: linear elasticity on a structured straight-sided
 * TET10 mesh with equal-split boundary loads; no nonlinear effects, contact, or
 * mesh-independence claim is made.
 */

'use strict';

const { MeshGenerator3D } = require('./mesh_generator_3d');
const { upgradeTet4ToTet10 } = require('./tet10_from_tet4');
const { FEASolver } = require('./fea_structural');

const DEFAULT_MATERIAL = Object.freeze({
  name: 'Bundled linear-elastic steel reference (model units: length^3/force consistent)',
  E: 200000,
  nu: 0.3,
  yieldStress: 250
});

const MAX_GRID_CELLS = 512;

function sanitizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object' || !Array.isArray(bounds.min) || !Array.isArray(bounds.max)) {
    return { success: false, error: 'A bounds object with min[3] and max[3] arrays is required.' };
  }
  if (![...bounds.min, ...bounds.max].every(Number.isFinite)) {
    return { success: false, error: 'Bounds coordinates must be finite numbers.' };
  }
  const min = bounds.min.slice(0, 3);
  const max = bounds.max.slice(0, 3);
  if (min.some((v, i) => v >= max[i])) {
    return { success: false, error: 'Each bounds axis requires max > min.' };
  }
  return { success: true, min, max };
}

function sanitizeDivisions(divisions) {
  const raw = Array.isArray(divisions) && divisions.length === 3 ? divisions : [4, 2, 2];
  const cleaned = raw.map((d) => (Number.isSafeInteger(d) ? d : Number.NaN));
  if (cleaned.some((d) => d < 2 || d > 8) || cleaned.some((d) => !Number.isSafeInteger(d))) {
    return { success: false, error: 'divisions must be three integers in [2, 8].' };
  }
  if (cleaned[0] * cleaned[1] * cleaned[2] > MAX_GRID_CELLS) {
    return { success: false, error: `The interactive bridge supports at most ${MAX_GRID_CELLS} grid cells per solve.` };
  }
  return { success: true, divisions: cleaned };
}

function sanitizeMaterial(material) {
  if (!material || typeof material !== 'object' || Array.isArray(material)) {
    return { ...DEFAULT_MATERIAL };
  }
  const merged = {
    ...DEFAULT_MATERIAL,
    ...material,
    E: Number.isFinite(material.E) ? material.E : DEFAULT_MATERIAL.E,
    nu: Number.isFinite(material.nu) ? material.nu : DEFAULT_MATERIAL.nu,
    yieldStress: Number.isFinite(material.yieldStress) ? material.yieldStress : DEFAULT_MATERIAL.yieldStress
  };
  if (!(merged.E > 0) || !(merged.nu > -1 && merged.nu < 0.5) || !(merged.yieldStress > 0)) {
    throw new RangeError('Material requires finite E > 0, -1 < nu < 0.5, and yieldStress > 0.');
  }
  return merged;
}

function sanitizeBoundaryConditions(bcs, diagLength) {
  if (!Array.isArray(bcs)) {
    return { success: false, error: 'A boundaryConditions array is required (at least one Fixed Support).' };
  }
  const eps = Math.max(1e-12, diagLength * 1e-6);
  const cleaned = [];
  for (const bc of bcs) {
    if (!bc || typeof bc !== 'object') continue;
    const kind =
      bc.kind === 'fixed_support' || bc.kind === 'Fixed Support'
        ? 'fixed_support'
        : bc.kind === 'pressure_load' || bc.kind === 'Pressure Load'
          ? 'pressure_load'
          : null;
    if (!kind) return { success: false, error: `Unknown boundary condition kind: ${String(bc.kind)}` };

    const normal =
      Array.isArray(bc.planeNormal) && bc.planeNormal.every(Number.isFinite) ? bc.planeNormal.slice(0, 3) : null;
    if (!normal) return { success: false, error: 'Each boundary condition requires a finite planeNormal[3].' };
    const norm = Math.hypot(normal[0], normal[1], normal[2]);
    if (!(norm > 1e-12)) return { success: false, error: 'planeNormal must be non-zero.' };
    const unit = [normal[0] / norm, normal[1] / norm, normal[2] / norm];

    if (!Number.isFinite(bc.planeOffset)) {
      return { success: false, error: 'Each boundary condition requires a finite planeOffset.' };
    }
    const bbox = bc.bbox;
    if (
      !bbox ||
      !Array.isArray(bbox.min) ||
      !Array.isArray(bbox.max) ||
      ![...bbox.min, ...bbox.max].every(Number.isFinite)
    ) {
      return { success: false, error: 'Each boundary condition requires a finite bbox {min[3], max[3]}.' };
    }
    const entry = {
      kind,
      planeNormal: unit,
      planeOffset: bc.planeOffset,
      bbox: { min: bbox.min.slice(0, 3), max: bbox.max.slice(0, 3) },
      faceArea: Number.isFinite(bc.faceArea) && bc.faceArea > 0 ? bc.faceArea : null,
      magnitudePa: Number.isFinite(bc.magnitude) && bc.magnitude > 0 ? bc.magnitude : null,
      faceId: typeof bc.faceId === 'string' ? bc.faceId : null,
      eps
    };
    if (kind === 'pressure_load' && entry.magnitudePa === null) {
      return { success: false, error: 'Pressure Load conditions require a positive magnitude scalar.' };
    }
    if (kind === 'pressure_load' && entry.faceArea === null) {
      return { success: false, error: 'Pressure Load conditions require a positive faceArea for load distribution.' };
    }
    cleaned.push(entry);
  }
  const hasFixed = cleaned.some((bc) => bc.kind === 'fixed_support');
  if (!hasFixed) {
    return { success: false, error: 'At least one Fixed Support boundary condition is required before solving.' };
  }
  return { success: true, boundaryConditions: cleaned, eps };
}

/**
 * Maps stored BC faces onto TET10 nodes by coordinate.
 * - Fixed Support: every node on the face plane (within eps) is clamped in all
 *   three displacement DOFs.
 * - Pressure Load: the face load magnitude * faceArea is split equally across
 *   the nodes on the face, directed along -normal (into the solid).
 */
function mapBoundaryConditionsToNodes(nodesFlat, boundaryConditions, eps) {
  const nodeCount = Math.floor(nodesFlat.length / 3);
  const fixedNodeIds = [];
  const fixedSet = new Set();
  const forceByNode = new Map();

  const onFace = (bc, x, y, z) => {
    const proj = bc.planeNormal[0] * x + bc.planeNormal[1] * y + bc.planeNormal[2] * z;
    if (Math.abs(proj - bc.planeOffset) > eps) return false;
    const p = [x, y, z];
    for (let d = 0; d < 3; d++) {
      if (p[d] < bc.bbox.min[d] - eps || p[d] > bc.bbox.max[d] + eps) return false;
    }
    return true;
  };

  for (let n = 0; n < nodeCount; n++) {
    const x = nodesFlat[3 * n];
    const y = nodesFlat[3 * n + 1];
    const z = nodesFlat[3 * n + 2];
    for (const bc of boundaryConditions) {
      if (!onFace(bc, x, y, z)) continue;
      if (bc.kind === 'fixed_support') {
        if (!fixedSet.has(n)) {
          fixedSet.add(n);
          fixedNodeIds.push(n);
        }
      } else {
        // Equal load splitting divides by the per-face node count; a missing,
        // non-finite, non-positive, or fractional count would divide by
        // undefined (NaN loads) or silently mis-split the load vector.
        // countNodesPerFace produces positive integers; anything else here
        // means it did not run (or the count was tampered with) - fail closed.
        if (!Number.isInteger(bc.nodeCountOnFace) || bc.nodeCountOnFace <= 0) {
          throw new Error(
            'mapBoundaryConditionsToNodes: face node count missing or invalid (positive integer required) - run countNodesPerFace first'
          );
        }
        const share = (bc.magnitudePa * bc.faceArea) / bc.nodeCountOnFace;
        const f = forceByNode.get(n) || [0, 0, 0];
        f[0] += -bc.planeNormal[0] * share;
        f[1] += -bc.planeNormal[1] * share;
        f[2] += -bc.planeNormal[2] * share;
        forceByNode.set(n, f);
      }
    }
  }
  return { fixedNodeIds, forceByNode };
}

/**
 * Boundary-condition node counts must be known before pressure load splitting;
 * this pass counts nodes per face for that purpose.
 */
function countNodesPerFace(nodesFlat, boundaryConditions, eps) {
  const nodeCount = Math.floor(nodesFlat.length / 3);
  const counts = new Array(boundaryConditions.length).fill(0);
  for (let n = 0; n < nodeCount; n++) {
    const x = nodesFlat[3 * n];
    const y = nodesFlat[3 * n + 1];
    const z = nodesFlat[3 * n + 2];
    const p = [x, y, z];
    for (let b = 0; b < boundaryConditions.length; b++) {
      const bc = boundaryConditions[b];
      const proj = bc.planeNormal[0] * x + bc.planeNormal[1] * y + bc.planeNormal[2] * z;
      if (Math.abs(proj - bc.planeOffset) > eps) continue;
      let inside = true;
      for (let d = 0; d < 3 && inside; d++) {
        if (p[d] < bc.bbox.min[d] - eps || p[d] > bc.bbox.max[d] + eps) inside = false;
      }
      if (inside) counts[b]++;
    }
  }
  return counts;
}

/**
 * Runs the interactive CAD->FEA chain. Returns a self-contained result with
 * the TET10 mesh, displacement field, nodal von Mises stresses, and solver
 * telemetry. Throws are converted to { success: false, error } records.
 */
function solveInteractiveCadFea(spec = {}) {
  try {
    const bounds = sanitizeBounds(spec.bounds);
    if (!bounds.success) return { success: false, error: bounds.error };
    const divisions = sanitizeDivisions(spec.divisions);
    if (!divisions.success) return { success: false, error: divisions.error };
    let material;
    try {
      material = sanitizeMaterial(spec.material);
    } catch (err) {
      return { success: false, error: String(err?.message ?? err) };
    }
    const diag = Math.hypot(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2]
    );

    // Sanitize BCs once to count nodes per face, then attach load shares.
    const bcSan = sanitizeBoundaryConditions(spec.boundaryConditions, diag);
    if (!bcSan.success) return { success: false, error: bcSan.error };
    const bcs = bcSan.boundaryConditions;

    // --- Mesh: structured TET4 then TET10 upgrade ---
    const generator = new MeshGenerator3D();
    const tet4 = generator.meshBox(
      bounds.min,
      bounds.max,
      divisions.divisions[0],
      divisions.divisions[1],
      divisions.divisions[2]
    );
    const upgraded = upgradeTet4ToTet10(tet4.nodes, tet4.elements);
    const nodesFlat = Array.from(upgraded.nodes10);
    const elementsFlat = Array.from(upgraded.elements10);
    const nodeCount = upgraded.numNodes;
    const elementCount = upgraded.numElements;
    const cornerNodeCount = tet4.numNodes;

    // Attach per-face node counts for equal load splitting.
    const faceCounts = countNodesPerFace(nodesFlat, bcs, bcSan.eps);
    bcs.forEach((bc, i) => {
      bc.nodeCountOnFace = faceCounts[i];
      if (bc.kind === 'pressure_load' && !(bc.nodeCountOnFace > 0)) {
        throw new Error(`Pressure Load face "${bc.faceId ?? i}" has no mesh nodes on it; the BC cannot be applied.`);
      }
      if (bc.kind === 'fixed_support' && !(bc.nodeCountOnFace > 0)) {
        throw new Error(
          `Fixed Support face "${bc.faceId ?? i}" has no mesh nodes on it; the constraint cannot be applied.`
        );
      }
    });

    const mapping = mapBoundaryConditionsToNodes(nodesFlat, bcs, bcSan.eps);

    // --- Solve with FEASolver (TET10 path) ---
    const solver = new FEASolver();
    for (let n = 0; n < nodeCount; n++) {
      solver.addNode(nodesFlat[3 * n], nodesFlat[3 * n + 1], nodesFlat[3 * n + 2]);
    }
    for (const nodeId of mapping.fixedNodeIds) {
      solver.fixNode(nodeId, true, true, true);
    }
    for (const [nodeId, force] of mapping.forceByNode) {
      solver.applyForce(nodeId, force[0], force[1], force[2]);
    }
    for (let e = 0; e < elementCount; e++) {
      const conn = elementsFlat.slice(e * 10, e * 10 + 10);
      solver.addElement(conn, material);
    }

    let results;
    try {
      results = solver.solveStatic();
    } catch (solveError) {
      return {
        success: false,
        error: `The FEA solve failed: ${String(solveError?.message ?? solveError)}`,
        dofCount: nodeCount * 3 + 0,
        nodeCount,
        elementCount
      };
    }

    // --- Nodal von Mises by adjacent-element averaging (for smooth contours) ---
    const nodalVonMises = new Array(nodeCount).fill(0);
    const nodalCounts = new Array(nodeCount).fill(0);
    for (let e = 0; e < elementCount; e++) {
      const vm = solver.elements[e]?.stress?.vonMises;
      if (!Number.isFinite(vm)) continue;
      for (let k = 0; k < 10; k++) {
        const n = elementsFlat[e * 10 + k];
        nodalVonMises[n] += vm;
        nodalCounts[n]++;
      }
    }
    for (let n = 0; n < nodeCount; n++) {
      nodalVonMises[n] = nodalCounts[n] > 0 ? nodalVonMises[n] / nodalCounts[n] : 0;
    }

    const displacement = new Array(nodeCount * 3);
    for (let n = 0; n < nodeCount; n++) {
      const node = solver.nodes[n];
      displacement[3 * n] = node.displacement[0];
      displacement[3 * n + 1] = node.displacement[1];
      displacement[3 * n + 2] = node.displacement[2];
    }

    const equilibriumResidual = solver.computeRelativeEquilibriumResidual();
    const loadedNodeIds = Array.from(mapping.forceByNode.keys()).sort((a, b) => a - b);
    let totalForce = [0, 0, 0];
    for (const force of mapping.forceByNode.values()) {
      totalForce = [totalForce[0] + force[0], totalForce[1] + force[1], totalForce[2] + force[2]];
    }

    return {
      success: true,
      status: 'experimental-finite-element-estimate',
      validationLevel: 'experimental',
      engine: 'FEASolver + ElementTET10 (structured TET4 -> TET10 upgrade)',
      meshSource: 'MeshGenerator3D.meshBox with alternating 5-tet decomposition',
      units: { length: 'model units', pressure: 'force / model area', stress: 'force / model area' },
      material,
      bounds: { min: bounds.min, max: bounds.max },
      divisions: divisions.divisions,
      cornerNodeCount,
      midsideNodeCount: nodeCount - cornerNodeCount,
      nodeCount,
      elementCount,
      dofCount: Number.isFinite(results.dofCount) ? results.dofCount : nodeCount * 3,
      maxStress: results.maxStress,
      maxDisplacement: results.maxDisplacement,
      yieldRatio: results.yieldRatio,
      safetyFactor: results.safetyFactor,
      solverUsed: results.solverUsed,
      equilibriumResidual: Number.isFinite(equilibriumResidual) ? equilibriumResidual : null,
      meshQuality: tet4.stats || null,
      fixedNodeIds: mapping.fixedNodeIds,
      loadedNodeIds,
      totalAppliedForce: totalForce,
      boundaryConditions: bcs.map((bc) => ({
        faceId: bc.faceId,
        kind: bc.kind,
        magnitude: bc.magnitudePa,
        faceArea: bc.faceArea,
        nodesOnFace: bc.nodeCountOnFace
      })),
      nodes: nodesFlat,
      elements: elementsFlat,
      u: displacement,
      nodalVonMises
    };
  } catch (error) {
    return { success: false, error: `The interactive CAD-to-FEA bridge failed: ${String(error?.message ?? error)}` };
  }
}

/**
 * Extracts the deformed outer surface of the solved TET10 mesh for rendering.
 *
 * Boundary corner faces (faces used by exactly one tetrahedron) are found from
 * element connectivity, subdivided once through their TET10 midside nodes, and
 * displaced by x_def = x_orig + alpha * u per component. Vertex stress keeps
 * the continuous nodal von Mises field so the colormap has no banding.
 */
function extractDeformedSurfaceMesh(feaResult, options = {}) {
  if (
    !feaResult?.success ||
    !Array.isArray(feaResult.nodes) ||
    !Array.isArray(feaResult.elements) ||
    !Array.isArray(feaResult.u)
  ) {
    return { success: false, error: 'A successful interactive FEA result is required.' };
  }
  const nodes = feaResult.nodes;
  const elements = feaResult.elements;
  const u = feaResult.u;
  const nodalVonMises = Array.isArray(feaResult.nodalVonMises) ? feaResult.nodalVonMises : [];
  const nodeCount = nodes.length / 3;
  const elementCount = elements.length / 10;

  let diag = 1;
  {
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let n = 0; n < nodeCount; n++) {
      minX = Math.min(minX, nodes[3 * n]);
      maxX = Math.max(maxX, nodes[3 * n]);
      minY = Math.min(minY, nodes[3 * n + 1]);
      maxY = Math.max(maxY, nodes[3 * n + 1]);
      minZ = Math.min(minZ, nodes[3 * n + 2]);
      maxZ = Math.max(maxZ, nodes[3 * n + 2]);
    }
    diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  }
  const maxDisplacement = Number.isFinite(feaResult.maxDisplacement) ? feaResult.maxDisplacement : 0;
  const alpha = Number.isFinite(options.alpha)
    ? options.alpha
    : maxDisplacement > 1e-15
      ? (diag * 0.12) / maxDisplacement
      : 1;

  // Edge -> midside-node map from TET10 connectivity.
  const edgeMid = new Map();
  const edgeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let e = 0; e < elementCount; e++) {
    const c = elements.slice(e * 10, e * 10 + 10);
    const pairs = [
      [c[0], c[1], c[4]],
      [c[1], c[2], c[5]],
      [c[2], c[0], c[6]],
      [c[0], c[3], c[7]],
      [c[1], c[3], c[8]],
      [c[2], c[3], c[9]]
    ];
    for (const [a, b, m] of pairs) edgeMid.set(edgeKey(a, b), m);
  }

  // Corner-face usage count: boundary faces are used exactly once.
  const faceUsage = new Map();
  for (let e = 0; e < elementCount; e++) {
    const c0 = elements[e * 10],
      c1 = elements[e * 10 + 1],
      c2 = elements[e * 10 + 2],
      c3 = elements[e * 10 + 3];
    const faces = [
      [c0, c1, c2],
      [c0, c1, c3],
      [c0, c2, c3],
      [c1, c2, c3]
    ];
    for (const f of faces) {
      const key = [...f].sort((a, b) => a - b).join('_');
      const cur = faceUsage.get(key) || { corners: f, count: 0 };
      cur.count++;
      faceUsage.set(key, cur);
    }
  }

  const vertexIds = [];
  const vertexIndexByNode = new Map();
  const positions = [];
  const stresses = [];
  const pushVertex = (nodeId) => {
    let idx = vertexIndexByNode.get(nodeId);
    if (idx === undefined) {
      idx = vertexIds.length;
      vertexIds.push(nodeId);
      vertexIndexByNode.set(nodeId, idx);
      const x = nodes[3 * nodeId] + alpha * u[3 * nodeId];
      const y = nodes[3 * nodeId + 1] + alpha * u[3 * nodeId + 1];
      const z = nodes[3 * nodeId + 2] + alpha * u[3 * nodeId + 2];
      positions.push(x, y, z);
      stresses.push(Number.isFinite(nodalVonMises[nodeId]) ? nodalVonMises[nodeId] : 0);
    }
    return idx;
  };

  const triangleNodeIds = [];
  for (const face of faceUsage.values()) {
    if (face.count !== 1) continue;
    const [a, b, c] = face.corners;
    const mAb = edgeMid.get(edgeKey(a, b));
    const mBc = edgeMid.get(edgeKey(b, c));
    const mCa = edgeMid.get(edgeKey(c, a));
    if (mAb === undefined || mBc === undefined || mCa === undefined) continue;
    const quad = [
      [a, mAb, mCa],
      [mAb, b, mBc],
      [mCa, mBc, c],
      [mAb, mBc, mCa]
    ];
    for (const tri of quad) {
      const v0 = pushVertex(tri[0]);
      const v1 = pushVertex(tri[1]);
      const v2 = pushVertex(tri[2]);
      triangleNodeIds.push([tri[0], tri[1], tri[2]]);
      void v0;
      void v1;
      void v2;
    }
  }

  if (positions.length === 0) {
    return { success: false, error: 'No boundary surface could be extracted from the element connectivity.' };
  }

  let minStress = Infinity;
  let maxStress = -Infinity;
  for (const s of stresses) {
    if (Number.isFinite(s)) {
      minStress = Math.min(minStress, s);
      maxStress = Math.max(maxStress, s);
    }
  }
  if (!Number.isFinite(minStress)) {
    minStress = 0;
    maxStress = 0;
  }

  return {
    success: true,
    alpha,
    vertexCount: vertexIds.length,
    triangleCount: triangleNodeIds.length,
    nodeIds: vertexIds,
    positions,
    vertexStress: stresses,
    vertexStressRange: { min: minStress, max: maxStress },
    triangleNodeIds
  };
}

module.exports = {
  solveInteractiveCadFea,
  extractDeformedSurfaceMesh,
  mapBoundaryConditionsToNodes,
  countNodesPerFace,
  sanitizeBounds,
  sanitizeDivisions,
  sanitizeMaterial,
  sanitizeBoundaryConditions,
  DEFAULT_MATERIAL
};
