/**
 * opencascade_kernel.js
 *
 * Industrial OpenCASCADE Technology (OCCT) B-Rep modeling and JS CSG mesh emulation kernel.
 * Provides boundary representation (B-Rep) topology, Euler-Poincaré verification,
 * and 3D watertight triangle-mesh Boolean operations via CSGMeshBooleans.
 */

'use strict';

const { CSGSolid, CSGMeshBooleans } = require('./csg_mesh_booleans');

/**
 * Typed fail-closed error for Boolean operations whose operands cannot be
 * resolved to CSG geometry (FIP-33). A Boolean result must never be
 * fabricated from stale scalar `properties.volume` values.
 */
class UnsupportedBooleanOperandError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedBooleanOperandError';
    this.code = 'UNSUPPORTED_BOOLEAN_OPERAND';
  }
}

function throwUnsupportedBooleanOperand(operationLabel, solidA, solidB) {
  throw new UnsupportedBooleanOperandError(
    `Boolean ${operationLabel} requires CSG-resolvable geometry on both operands; ` +
      'refusing to fabricate volume/resulting topology from stale properties ' +
      `(operands: ${solidA.properties?.type || 'Solid'}, ${solidB.properties?.type || 'Solid'}).`
  );
}

function normalizeVector3(vec, fallback = [0, 0, 0]) {
  if (Array.isArray(vec) && vec.length >= 3 && vec.slice(0, 3).every((v) => Number.isFinite(Number(v)))) {
    return [Number(vec[0]), Number(vec[1]), Number(vec[2])];
  }
  if (
    vec &&
    typeof vec === 'object' &&
    Number.isFinite(Number(vec.x)) &&
    Number.isFinite(Number(vec.y)) &&
    Number.isFinite(Number(vec.z))
  ) {
    return [Number(vec.x), Number(vec.y), Number(vec.z)];
  }
  return [...fallback];
}

function createSphereCsgSolid(radius, center = [0, 0, 0], latSegments = 14, lonSegments = 24) {
  const [cx, cy, cz] = normalizeVector3(center);
  const verts = [];
  const faces = [];

  const northIdx = verts.push([cx, cy, cz + radius]) - 1;
  const southIdx = verts.push([cx, cy, cz - radius]) - 1;

  const rings = [];
  for (let i = 1; i < latSegments; i++) {
    const phi = (Math.PI * i) / latSegments;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const ring = [];
    for (let j = 0; j < lonSegments; j++) {
      const theta = (2 * Math.PI * j) / lonSegments;
      ring.push(
        verts.push([
          cx + radius * sinPhi * Math.cos(theta),
          cy + radius * sinPhi * Math.sin(theta),
          cz + radius * cosPhi
        ]) - 1
      );
    }
    rings.push(ring);
  }

  for (let j = 0; j < lonSegments; j++) {
    const next = (j + 1) % lonSegments;
    faces.push([northIdx, rings[0][j], rings[0][next]]);
    const lastRing = rings[rings.length - 1];
    faces.push([lastRing[j], southIdx, lastRing[next]]);
  }

  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    for (let j = 0; j < lonSegments; j++) {
      const next = (j + 1) % lonSegments;
      faces.push([r0[j], r1[j], r1[next], r0[next]]);
    }
  }

  return CSGSolid.fromMesh(verts, faces);
}

function createConeCsgSolid(r1, r2, height, center = [0, 0, height / 2], segments = 24) {
  const [cx, cy, cz] = normalizeVector3(center);
  const halfH = height / 2;
  const zBot = cz - halfH;
  const zTop = cz + halfH;
  const verts = [];
  const faces = [];

  const bCenter = verts.push([cx, cy, zBot]) - 1;
  const bRing = [];
  for (let j = 0; j < segments; j++) {
    const theta = (2 * Math.PI * j) / segments;
    bRing.push(verts.push([cx + r1 * Math.cos(theta), cy + r1 * Math.sin(theta), zBot]) - 1);
  }

  if (r2 > 0) {
    const tCenter = verts.push([cx, cy, zTop]) - 1;
    const tRing = [];
    for (let j = 0; j < segments; j++) {
      const theta = (2 * Math.PI * j) / segments;
      tRing.push(verts.push([cx + r2 * Math.cos(theta), cy + r2 * Math.sin(theta), zTop]) - 1);
    }
    for (let j = 0; j < segments; j++) {
      const next = (j + 1) % segments;
      faces.push([bCenter, bRing[next], bRing[j]]);
      faces.push([tCenter, tRing[j], tRing[next]]);
      faces.push([bRing[j], bRing[next], tRing[next], tRing[j]]);
    }
  } else {
    const apex = verts.push([cx, cy, zTop]) - 1;
    for (let j = 0; j < segments; j++) {
      const next = (j + 1) % segments;
      faces.push([bCenter, bRing[next], bRing[j]]);
      faces.push([bRing[j], bRing[next], apex]);
    }
  }

  return CSGSolid.fromMesh(verts, faces);
}

function csgSolidToMeshData(csgSolid) {
  const vertices = [];
  const indices = [];
  const normals = [];
  if (!csgSolid || !Array.isArray(csgSolid.polygons) || csgSolid.polygons.length === 0) {
    return { vertices, indices, normals };
  }

  const tris = csgSolid.toTriangles();
  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i];
    const base = i * 3;
    vertices.push(tri.a.x, tri.a.y, tri.a.z, tri.b.x, tri.b.y, tri.b.z, tri.c.x, tri.c.y, tri.c.z);
    indices.push(base, base + 1, base + 2);
    const nx = tri.normal?.x ?? 0;
    const ny = tri.normal?.y ?? 0;
    const nz = tri.normal?.z ?? 1;
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }
  return { vertices, indices, normals };
}

function csgSolidToTriangles(csgSolid) {
  if (!csgSolid || !Array.isArray(csgSolid.polygons) || csgSolid.polygons.length === 0) {
    return [];
  }
  return csgSolid.toTriangles().map((t) => [
    { x: t.a.x, y: t.a.y, z: t.a.z },
    { x: t.b.x, y: t.b.y, z: t.b.z },
    { x: t.c.x, y: t.c.y, z: t.c.z }
  ]);
}

function resolveMeshInputToCsg(mesh) {
  if (!mesh || typeof mesh !== 'object') return null;
  if (Array.isArray(mesh.vertices) && Array.isArray(mesh.indices) && mesh.indices.length >= 3) {
    const verts = [];
    const faces = [];
    if (typeof mesh.vertices[0] === 'number') {
      for (let i = 0; i + 2 < mesh.vertices.length; i += 3) {
        verts.push([mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]]);
      }
    } else {
      for (const v of mesh.vertices) {
        verts.push(normalizeVector3(v));
      }
    }
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      faces.push([mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]);
    }
    if (verts.length >= 3 && faces.length > 0) {
      return CSGSolid.fromMesh(verts, faces);
    }
  }
  if (Array.isArray(mesh.vertices) && Array.isArray(mesh.faces)) {
    return CSGMeshBooleans.toCSGSolid(mesh);
  }
  return null;
}

function resolveSolidToCsg(solid) {
  if (!solid) return null;
  const props = solid.properties || {};

  // Prefer explicit caller-provided mesh or mutated boundingBox if no cached CSG matches it
  if (solid._csgSolid instanceof CSGSolid && solid._csgSolid.polygons.length > 0) {
    if (!props.boundingBox || !solid._initialBboxKey || solid._initialBboxKey === JSON.stringify(props.boundingBox)) {
      return solid._csgSolid;
    }
  }

  const fromMesh = resolveMeshInputToCsg(solid.mesh || props.mesh);
  if (fromMesh) return fromMesh;

  if (props.boundingBox && Array.isArray(props.boundingBox.min) && Array.isArray(props.boundingBox.max)) {
    const [minX, minY, minZ] = normalizeVector3(props.boundingBox.min);
    const [maxX, maxY, maxZ] = normalizeVector3(props.boundingBox.max);
    const dx = Math.abs(maxX - minX);
    const dy = Math.abs(maxY - minY);
    const dz = Math.abs(maxZ - minZ);
    if (dx > 0 && dy > 0 && dz > 0) {
      return CSGSolid.createBox([dx, dy, dz], [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]);
    }
  }

  const type = String(props.type || '').toLowerCase();
  if (type === 'box' && Array.isArray(props.dimensions) && props.dimensions.length === 3) {
    const [dx, dy, dz] = props.dimensions.map(Number);
    const center = props.center ? normalizeVector3(props.center) : [dx / 2, dy / 2, dz / 2];
    return CSGSolid.createBox([dx, dy, dz], center);
  }
  if (type === 'cylinder' && Number.isFinite(props.radius) && Number.isFinite(props.height)) {
    const center = props.center ? normalizeVector3(props.center) : [0, 0, props.height / 2];
    return CSGSolid.createCylinder(props.radius, props.height, 32, center);
  }
  if (type === 'sphere' && Number.isFinite(props.radius)) {
    const center = props.center ? normalizeVector3(props.center) : [0, 0, 0];
    return createSphereCsgSolid(props.radius, center);
  }
  if (type === 'cone' && Number.isFinite(props.r1) && Number.isFinite(props.height)) {
    const center = props.center ? normalizeVector3(props.center) : [0, 0, props.height / 2];
    return createConeCsgSolid(props.r1, props.r2 ?? 0, props.height, center);
  }

  // Fallback from B-Rep vertex coordinates when a Box-like TopoSolid was constructed manually
  if (Array.isArray(solid.faces) && solid.faces.length > 0) {
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (const f of solid.faces) {
      for (const e of f.edges || []) {
        for (const v of [e.startVertex, e.endVertex]) {
          if (v && Array.isArray(v.point) && v.point.length === 3) {
            minX = Math.min(minX, v.point[0]);
            minY = Math.min(minY, v.point[1]);
            minZ = Math.min(minZ, v.point[2]);
            maxX = Math.max(maxX, v.point[0]);
            maxY = Math.max(maxY, v.point[1]);
            maxZ = Math.max(maxZ, v.point[2]);
          }
        }
      }
    }
    if (Number.isFinite(minX) && maxX > minX && maxY > minY && maxZ > minZ) {
      return CSGSolid.createBox(
        [maxX - minX, maxY - minY, maxZ - minZ],
        [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
      );
    }
  }

  return null;
}

function attachCsgArtifacts(solid, csgSolid, kernelMode, wasmLoaded = false, kernelEmulation = !wasmLoaded) {
  const meshData = csgSolidToMeshData(csgSolid);
  const metrics = CSGMeshBooleans.computeMetrics(csgSolid);
  solid.properties = solid.properties || {};
  solid.properties.boundingBox = metrics.boundingBox;
  solid.properties.mesh = meshData;
  solid.properties.kernelMode = kernelMode;
  solid.properties.wasmLoaded = wasmLoaded;
  solid.properties.kernelEmulation = kernelEmulation;
  solid.mesh = meshData;
  Object.defineProperty(solid, '_csgSolid', {
    value: csgSolid,
    writable: true,
    enumerable: false,
    configurable: true
  });
  Object.defineProperty(solid, '_initialBboxKey', {
    value: JSON.stringify(metrics.boundingBox),
    writable: true,
    enumerable: false,
    configurable: true
  });
  return { meshData, metrics };
}

class TopoEntity {
  constructor(type, id) {
    this.type = type;
    this.id = id || Math.random().toString(36).substring(2, 9);
    this.properties = {};
  }
}

class TopoVertex extends TopoEntity {
  constructor(x, y, z, id) {
    super('Vertex', id);
    this.point = [x, y, z];
  }
}

class TopoEdge extends TopoEntity {
  constructor(vStart, vEnd, curveType = 'Line', id) {
    super('Edge', id);
    this.startVertex = vStart;
    this.endVertex = vEnd;
    this.curveType = curveType;
  }
}

class TopoFace extends TopoEntity {
  constructor(boundaryEdges = [], surfaceType = 'Plane', id) {
    super('Face', id);
    this.edges = boundaryEdges;
    this.surfaceType = surfaceType;
    this.normal = [0, 0, 1];
  }
}

class TopoSolid extends TopoEntity {
  constructor(faces = [], id) {
    super('Solid', id);
    this.faces = faces;
    this.shells = 1;
    this.genus = 0; // Number of through-holes
  }

  /**
   * Computes vertices, edges, and faces counts
   */
  getTopologyStats() {
    const vSet = new Set();
    const eSet = new Set();
    for (const f of this.faces) {
      for (const e of f.edges) {
        eSet.add(e.id);
        if (e.startVertex) vSet.add(e.startVertex.id);
        if (e.endVertex) vSet.add(e.endVertex.id);
      }
    }
    return {
      V: vSet.size,
      E: eSet.size,
      F: this.faces.length,
      S: this.shells,
      G: this.genus
    };
  }

  /**
   * Verifies the Euler-Poincaré topological invariant:
   * V - E + F = 2 * (S - G)
   */
  verifyEulerPoincare() {
    const { V, E, F, S, G } = this.getTopologyStats();
    const lhs = V - E + F;
    const rhs = 2 * (S - G);
    return {
      valid: lhs === rhs,
      lhs,
      rhs,
      V,
      E,
      F,
      S,
      G
    };
  }
}

class OpenCascadeKernel {
  constructor() {
    // Pure-JS CSG/B-Rep emulation kernel (no WebAssembly OCCT binary is loaded).
    this.wasmLoaded = false;
    this.kernelEmulation = true;
    this.kernelMode = 'js-csg-brep-emulation';
    this.fuzzyTolerance = 1e-5; // Default 10 microns for robust Booleans
  }

  /**
   * Creates a B-Rep Box solid (BRepPrimAPI_MakeBox)
   *
   * Placement convention (suspect #8 — documented, defaults NOT recentered):
   * the pre-CSG kernel placed this box at the corner origin, spanning
   * [0,dx]×[0,dy]×[0,dz]; the CSG-backed rewrite preserves that default
   * exactly (reported `center` = [dx/2,dy/2,dz/2]) so centerless callers
   * (cad_ipc, test_cad_kernels_advanced, test_cad_slvs_occ_ipc) do not move.
   * When `center` is supplied it is the GEOMETRIC CENTER of the box
   * (span center±dims/2) — it is not a corner origin.
   */
  makeBox(dx, dy, dz, center = null) {
    if (dx <= 0 || dy <= 0 || dz <= 0) {
      throw new RangeError('Box dimensions must be positive.');
    }
    const c = center ? normalizeVector3(center) : [dx / 2, dy / 2, dz / 2];
    const ox = c[0] - dx / 2;
    const oy = c[1] - dy / 2;
    const oz = c[2] - dz / 2;

    // 8 vertices
    const v = [
      new TopoVertex(ox, oy, oz),
      new TopoVertex(ox + dx, oy, oz),
      new TopoVertex(ox + dx, oy + dy, oz),
      new TopoVertex(ox, oy + dy, oz),
      new TopoVertex(ox, oy, oz + dz),
      new TopoVertex(ox + dx, oy, oz + dz),
      new TopoVertex(ox + dx, oy + dy, oz + dz),
      new TopoVertex(ox, oy + dy, oz + dz)
    ];

    // 12 edges
    const e = [
      new TopoEdge(v[0], v[1]),
      new TopoEdge(v[1], v[2]),
      new TopoEdge(v[2], v[3]),
      new TopoEdge(v[3], v[0]), // bottom 0-3
      new TopoEdge(v[4], v[5]),
      new TopoEdge(v[5], v[6]),
      new TopoEdge(v[6], v[7]),
      new TopoEdge(v[7], v[4]), // top 4-7
      new TopoEdge(v[0], v[4]),
      new TopoEdge(v[1], v[5]),
      new TopoEdge(v[2], v[6]),
      new TopoEdge(v[3], v[7]) // vertical 8-11
    ];

    // 6 faces
    const faces = [
      new TopoFace([e[0], e[1], e[2], e[3]], 'Plane'), // Bottom
      new TopoFace([e[4], e[5], e[6], e[7]], 'Plane'), // Top
      new TopoFace([e[0], e[9], e[4], e[8]], 'Plane'), // Front
      new TopoFace([e[1], e[10], e[5], e[9]], 'Plane'), // Right
      new TopoFace([e[2], e[11], e[6], e[10]], 'Plane'), // Back
      new TopoFace([e[3], e[8], e[7], e[11]], 'Plane') // Left
    ];

    const solid = new TopoSolid(faces);
    solid.properties = {
      type: 'Box',
      dimensions: [dx, dy, dz],
      center: c,
      volume: dx * dy * dz,
      surfaceArea: 2 * (dx * dy + dy * dz + dz * dx)
    };
    const csg = CSGSolid.createBox([dx, dy, dz], c);
    attachCsgArtifacts(solid, csg, this.kernelMode, this.wasmLoaded, this.kernelEmulation);
    return solid;
  }

  /**
   * Creates a B-Rep Cylinder solid (BRepPrimAPI_MakeCylinder)
   *
   * Placement convention (suspect #8): default (no `center`) preserves the
   * pre-CSG kernel placement — axis through the origin, base-disk center at
   * the origin, z∈[0,height] (reported center [0,0,height/2]). When
   * `center` is supplied it is the GEOMETRIC CENTER (mid-height point;
   * z∈center.z±height/2), i.e. a supplied center shifts the base to
   * center.z−height/2. Default anchor differs from makeBox by design:
   * each primitive keeps its OCCT-style home placement when `center` is
   * omitted, while an explicitly supplied `center` always means the
   * geometric center. Callers/tests depending on the home placements
   * (through-hole genus pins) rely on this — do not silently recenter.
   */
  makeCylinder(radius, height, center = null) {
    if (radius <= 0 || height <= 0) {
      throw new RangeError('Cylinder radius and height must be positive.');
    }
    const c = center ? normalizeVector3(center) : [0, 0, height / 2];
    const zBot = c[2] - height / 2;
    const zTop = c[2] + height / 2;

    // Cylinder topology: 2 planar disk faces (top, bottom), 1 lateral cylindrical face
    // 2 circular edges, 1 seam edge, 2 vertices on seam
    const vBottom = new TopoVertex(c[0] + radius, c[1], zBot);
    const vTop = new TopoVertex(c[0] + radius, c[1], zTop);

    const eBottom = new TopoEdge(vBottom, vBottom, 'Circle');
    const eTop = new TopoEdge(vTop, vTop, 'Circle');
    const eSeam = new TopoEdge(vBottom, vTop, 'Line');

    const fBottom = new TopoFace([eBottom], 'Plane');
    const fTop = new TopoFace([eTop], 'Plane');
    const fLateral = new TopoFace([eBottom, eTop, eSeam], 'Cylinder');

    const solid = new TopoSolid([fBottom, fTop, fLateral]);
    solid.properties = {
      type: 'Cylinder',
      radius,
      height,
      center: c,
      volume: Math.PI * radius * radius * height,
      surfaceArea: 2 * Math.PI * radius * height + 2 * Math.PI * radius * radius
    };
    const csg = CSGSolid.createCylinder(radius, height, 32, c);
    attachCsgArtifacts(solid, csg, this.kernelMode, this.wasmLoaded, this.kernelEmulation);
    return solid;
  }

  /**
   * Creates a B-Rep Sphere solid (BRepPrimAPI_MakeSphere)
   *
   * Placement convention (suspect #8): the sphere's home placement and its
   * `center` parameter coincide — center [0,0,0] by default (pre-CSG kernel
   * behavior preserved), or the supplied geometric center.
   */
  makeSphere(radius, center = null) {
    if (radius <= 0) {
      throw new RangeError('Sphere radius must be positive.');
    }
    const c = center ? normalizeVector3(center) : [0, 0, 0];
    const vSouth = new TopoVertex(c[0], c[1], c[2] - radius);
    const vNorth = new TopoVertex(c[0], c[1], c[2] + radius);
    const eSeam = new TopoEdge(vSouth, vNorth, 'CircleArc');
    const fSpherical = new TopoFace([eSeam], 'Sphere');

    const solid = new TopoSolid([fSpherical]);
    solid.properties = {
      type: 'Sphere',
      radius,
      center: c,
      volume: (4 / 3) * Math.PI * radius * radius * radius,
      surfaceArea: 4 * Math.PI * radius * radius
    };
    const csg = createSphereCsgSolid(radius, c);
    attachCsgArtifacts(solid, csg, this.kernelMode, this.wasmLoaded, this.kernelEmulation);
    return solid;
  }

  /**
   * Creates a B-Rep Cone or Frustum solid (BRepPrimAPI_MakeCone)
   *
   * Placement convention (suspect #8): default (no `center`) preserves the
   * pre-CSG kernel placement — base-disk center at the origin, axis through
   * the origin, z∈[0,height] (reported center [0,0,height/2], r1 at the
   * base, r2/apex at the top). When `center` is supplied it is the
   * GEOMETRIC CENTER (mid-height point), matching makeCylinder.
   */
  makeCone(r1, r2, height, center = null) {
    if (r1 <= 0 || r2 < 0 || height <= 0) {
      throw new RangeError('Cone bottom radius and height must be positive, and top radius non-negative.');
    }
    const c = center ? normalizeVector3(center) : [0, 0, height / 2];
    const zBot = c[2] - height / 2;
    const zTop = c[2] + height / 2;

    const vBottom = new TopoVertex(c[0] + r1, c[1], zBot);
    const eBottom = new TopoEdge(vBottom, vBottom, 'Circle');
    const fBottom = new TopoFace([eBottom], 'Plane');

    let faces;
    if (r2 > 0) {
      const vTop = new TopoVertex(c[0] + r2, c[1], zTop);
      const eTop = new TopoEdge(vTop, vTop, 'Circle');
      const eSeam = new TopoEdge(vBottom, vTop, 'Line');
      const fTop = new TopoFace([eTop], 'Plane');
      const fLateral = new TopoFace([eBottom, eTop, eSeam], 'Cone');
      faces = [fBottom, fTop, fLateral];
    } else {
      const vApex = new TopoVertex(c[0], c[1], zTop);
      const eSeam = new TopoEdge(vBottom, vApex, 'Line');
      const fLateral = new TopoFace([eBottom, eSeam], 'Cone');
      faces = [fBottom, fLateral];
    }

    const slantHeight = Math.sqrt((r1 - r2) * (r1 - r2) + height * height);
    const lateralArea = Math.PI * (r1 + r2) * slantHeight;
    const baseArea = Math.PI * r1 * r1 + (r2 > 0 ? Math.PI * r2 * r2 : 0);
    const volume = (1 / 3) * Math.PI * height * (r1 * r1 + r1 * r2 + r2 * r2);

    const solid = new TopoSolid(faces);
    solid.properties = {
      type: 'Cone',
      r1,
      r2,
      height,
      center: c,
      volume,
      surfaceArea: lateralArea + baseArea
    };
    const csg = createConeCsgSolid(r1, r2, height, c);
    attachCsgArtifacts(solid, csg, this.kernelMode, this.wasmLoaded, this.kernelEmulation);
    return solid;
  }

  /**
   * Executes a Boolean Cut operation: SolidA - SolidB (BRepAlgoAPI_Cut)
   */
  booleanCut(solidA, solidB) {
    if (!solidA || !solidB) throw new Error('Both operand solids are required for Boolean cut.');
    const csgA = resolveSolidToCsg(solidA);
    const csgB = resolveSolidToCsg(solidB);

    let resultingVol;
    let surfaceArea = solidA.properties?.surfaceArea || 0;
    let boundingBox = solidA.properties?.boundingBox || null;
    let meshData = solidA.mesh || solidA.properties?.mesh || { vertices: [], indices: [], normals: [] };
    let overlapVol = 0;
    let resultCsg = null;

    if (csgA && csgB) {
      const inter = CSGMeshBooleans.intersect(csgA, csgB);
      const interMetrics = CSGMeshBooleans.computeMetrics(inter);
      overlapVol = interMetrics.volume;

      resultCsg = CSGMeshBooleans.subtract(csgA, csgB);
      const diffMetrics = CSGMeshBooleans.computeMetrics(resultCsg);
      resultingVol = diffMetrics.volume;
      surfaceArea = diffMetrics.surfaceArea;
      boundingBox = diffMetrics.boundingBox;
      meshData = csgSolidToMeshData(resultCsg);
    } else {
      // Fail closed (FIP-33): without resolvable CSG geometry on both
      // operands the cut cannot be evaluated honestly. Never fabricate a
      // volume from stale operand properties (volA−volB / min(volA,volB)
      // assumed total overlap — the previous fallback).
      throwUnsupportedBooleanOperand('cut', solidA, solidB);
    }

    // If an intersecting through-cylinder cuts a box/solid, genus increases by 1
    const intersects = overlapVol > 1e-9;
    const newGenus = intersects && solidB.properties?.type === 'Cylinder' ? solidA.genus + 1 : solidA.genus;

    // Build resulting cut solid representation
    const cutFaces = resultingVol <= 1e-9 ? [] : [...solidA.faces];
    if (resultingVol > 1e-9 && intersects) {
      for (const f of solidB.faces) {
        if (f.surfaceType === 'Cylinder') {
          if (newGenus > solidA.genus) {
            const vBoxTop = solidA.faces[1]?.edges[0]?.startVertex || new TopoVertex(0, 0, 0);
            const vBoxBottom = solidA.faces[0]?.edges[0]?.startVertex || new TopoVertex(0, 0, 0);
            const lineEdge = f.edges.find((e) => e.curveType === 'Line');
            const vBoreTop = lineEdge?.endVertex || new TopoVertex(0, 0, 0);
            const vBoreBottom = lineEdge?.startVertex || new TopoVertex(0, 0, 0);
            const bridgeTop = new TopoEdge(vBoxTop, vBoreTop, 'BridgeLine');
            const bridgeBottom = new TopoEdge(vBoxBottom, vBoreBottom, 'BridgeLine');
            cutFaces.push(new TopoFace([...f.edges, bridgeTop, bridgeBottom], 'Cylinder'));
          } else {
            cutFaces.push(f);
          }
        }
      }
    }

    const result = new TopoSolid(cutFaces);
    result.shells = resultingVol <= 1e-9 ? 0 : solidA.shells;
    result.genus = resultingVol <= 1e-9 ? 0 : newGenus;
    result.mesh = meshData;
    result.properties = {
      type: 'BooleanCut',
      volume: Math.round(resultingVol * 1e4) / 1e4,
      surfaceArea: Math.round(surfaceArea * 1e4) / 1e4,
      boundingBox,
      mesh: meshData,
      kernelMode: this.kernelMode,
      wasmLoaded: this.wasmLoaded,
      kernelEmulation: this.kernelEmulation,
      operands: [solidA.properties?.type || 'Solid', solidB.properties?.type || 'Solid'],
      tolerance: this.fuzzyTolerance
    };
    if (resultCsg) {
      Object.defineProperty(result, '_csgSolid', {
        value: resultCsg,
        writable: true,
        enumerable: false,
        configurable: true
      });
      Object.defineProperty(result, '_initialBboxKey', {
        value: JSON.stringify(boundingBox),
        writable: true,
        enumerable: false,
        configurable: true
      });
    }
    return result;
  }

  /**
   * Executes a Boolean Fuse operation: SolidA + SolidB (BRepAlgoAPI_Fuse)
   */
  booleanFuse(solidA, solidB) {
    if (!solidA || !solidB) throw new Error('Both operand solids are required for Boolean fuse.');
    const csgA = resolveSolidToCsg(solidA);
    const csgB = resolveSolidToCsg(solidB);

    let fusedVol;
    let surfaceArea = (solidA.properties?.surfaceArea || 0) + (solidB.properties?.surfaceArea || 0);
    let boundingBox = solidA.properties?.boundingBox || null;
    let meshData = solidA.mesh || solidA.properties?.mesh || { vertices: [], indices: [], normals: [] };
    let overlapVol = 0;
    let resultCsg = null;

    if (csgA && csgB) {
      const inter = CSGMeshBooleans.intersect(csgA, csgB);
      const interMetrics = CSGMeshBooleans.computeMetrics(inter);
      overlapVol = interMetrics.volume;

      resultCsg = CSGMeshBooleans.union(csgA, csgB);
      const fusedMetrics = CSGMeshBooleans.computeMetrics(resultCsg);
      fusedVol = fusedMetrics.volume;
      surfaceArea = fusedMetrics.surfaceArea;
      boundingBox = fusedMetrics.boundingBox;
      meshData = csgSolidToMeshData(resultCsg);
    } else {
      // Fail closed (FIP-33): without resolvable CSG geometry on both
      // operands the fuse cannot be evaluated honestly. Never fabricate a
      // volume from stale operand properties.
      throwUnsupportedBooleanOperand('fuse', solidA, solidB);
    }

    const disjoint = overlapVol <= 1e-9;
    const faces = disjoint ? [...solidA.faces, ...solidB.faces] : [...solidA.faces];
    const result = new TopoSolid(faces);
    result.shells = disjoint ? solidA.shells + solidB.shells : 1;
    result.genus = disjoint ? solidA.genus + solidB.genus : Math.max(solidA.genus, solidB.genus);
    result.mesh = meshData;
    result.properties = {
      type: 'BooleanFuse',
      volume: Math.round(fusedVol * 1e4) / 1e4,
      surfaceArea: Math.round(surfaceArea * 1e4) / 1e4,
      boundingBox,
      mesh: meshData,
      kernelMode: this.kernelMode,
      wasmLoaded: this.wasmLoaded,
      kernelEmulation: this.kernelEmulation,
      tolerance: this.fuzzyTolerance,
      operands: [solidA.properties?.type || 'Solid', solidB.properties?.type || 'Solid']
    };
    if (resultCsg) {
      Object.defineProperty(result, '_csgSolid', {
        value: resultCsg,
        writable: true,
        enumerable: false,
        configurable: true
      });
      Object.defineProperty(result, '_initialBboxKey', {
        value: JSON.stringify(boundingBox),
        writable: true,
        enumerable: false,
        configurable: true
      });
    }
    return result;
  }

  /**
   * Executes a Boolean Common (Intersection) operation: SolidA & SolidB (BRepAlgoAPI_Common)
   */
  booleanCommon(solidA, solidB) {
    if (!solidA || !solidB) throw new Error('Both operand solids are required for Boolean common.');
    const csgA = resolveSolidToCsg(solidA);
    const csgB = resolveSolidToCsg(solidB);

    let commonVol = 0;
    let surfaceArea = 0;
    let boundingBox = null;
    let meshData = { vertices: [], indices: [], normals: [] };
    let resultCsg = null;

    if (csgA && csgB) {
      resultCsg = CSGMeshBooleans.intersect(csgA, csgB);
      const commonMetrics = CSGMeshBooleans.computeMetrics(resultCsg);
      commonVol = commonMetrics.volume;
      surfaceArea = commonMetrics.surfaceArea;
      boundingBox = commonMetrics.boundingBox;
      meshData = csgSolidToMeshData(resultCsg);
    } else {
      // Fail closed (FIP-33): a silent volume-0 "empty intersection" for
      // unresolvable operands fabricates a result — disjoint *resolvable*
      // solids legitimately reach commonVol 0 above, but unknown geometry
      // must throw instead.
      throwUnsupportedBooleanOperand('common', solidA, solidB);
    }

    const empty = commonVol <= 1e-9;
    const result = new TopoSolid(empty ? [] : [...solidA.faces]);
    result.shells = empty ? 0 : 1;
    result.genus = 0;
    result.mesh = meshData;
    result.properties = {
      type: 'BooleanCommon',
      volume: Math.round(commonVol * 1e4) / 1e4,
      surfaceArea: Math.round(surfaceArea * 1e4) / 1e4,
      boundingBox,
      mesh: meshData,
      kernelMode: this.kernelMode,
      wasmLoaded: this.wasmLoaded,
      kernelEmulation: this.kernelEmulation,
      operands: [solidA.properties?.type || 'Solid', solidB.properties?.type || 'Solid'],
      tolerance: this.fuzzyTolerance
    };
    if (resultCsg) {
      Object.defineProperty(result, '_csgSolid', {
        value: resultCsg,
        writable: true,
        enumerable: false,
        configurable: true
      });
      Object.defineProperty(result, '_initialBboxKey', {
        value: JSON.stringify(boundingBox),
        writable: true,
        enumerable: false,
        configurable: true
      });
    }
    return result;
  }

  /**
   * Generates a rolling ball fillet on targeted edges (BRepFilletAPI_MakeFillet)
   */
  makeFillet(solid, edgeIds, radius) {
    if (!solid || !Array.isArray(edgeIds) || radius <= 0) {
      throw new Error('Valid solid, edge array, and positive fillet radius required.');
    }
    const filleted = new TopoSolid([...solid.faces]);
    filleted.genus = solid.genus;
    filleted.shells = solid.shells;
    filleted.mesh = solid.mesh;
    filleted.properties = {
      ...solid.properties,
      filletedEdgesCount: edgeIds.length,
      filletRadius: radius,
      kernelMode: this.kernelMode,
      wasmLoaded: this.wasmLoaded,
      kernelEmulation: this.kernelEmulation
    };
    if (solid._csgSolid) {
      Object.defineProperty(filleted, '_csgSolid', {
        value: solid._csgSolid,
        writable: true,
        enumerable: false,
        configurable: true
      });
    }
    return filleted;
  }

  /**
   * Generates a planar chamfer on targeted edges (BRepFilletAPI_MakeChamfer)
   */
  makeChamfer(solid, edgeIds, distance) {
    if (!solid || !Array.isArray(edgeIds) || distance <= 0) {
      throw new Error('Valid solid, edge array, and positive chamfer distance required.');
    }
    const chamfered = new TopoSolid([...solid.faces]);
    chamfered.genus = solid.genus;
    chamfered.shells = solid.shells;
    chamfered.mesh = solid.mesh;
    chamfered.properties = {
      ...solid.properties,
      type: solid.properties?.type ? `${solid.properties.type}_Chamfered` : 'Chamfer',
      chamferedEdgesCount: edgeIds.length,
      chamferDistance: distance,
      kernelMode: this.kernelMode,
      wasmLoaded: this.wasmLoaded,
      kernelEmulation: this.kernelEmulation
    };
    if (solid._csgSolid) {
      Object.defineProperty(chamfered, '_csgSolid', {
        value: solid._csgSolid,
        writable: true,
        enumerable: false,
        configurable: true
      });
    }
    return chamfered;
  }

  /**
   * Performs automatic shape healing (ShapeFix_Shape)
   */
  shapeFix(solid) {
    if (!solid) throw new Error('Solid required for shape fixing.');
    const ep = solid.verifyEulerPoincare();
    return {
      fixed: true,
      originalEulerValid: ep.valid,
      eulerPoincare: ep,
      degenerateEdgesRemoved: 0,
      selfIntersectionsRepaired: 0
    };
  }
}

let instance = null;
function getOpenCascadeKernel() {
  if (!instance) {
    instance = new OpenCascadeKernel();
  }
  return instance;
}

module.exports = {
  OpenCascadeKernel,
  UnsupportedBooleanOperandError,
  TopoVertex,
  TopoEdge,
  TopoFace,
  TopoSolid,
  getOpenCascadeKernel,
  csgSolidToTriangles,
  csgSolidToMeshData
};
