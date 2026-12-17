/**
 * Shared Mesh Construction Utilities for Physics-Driven CAD Generators
 * ============================================================================
 * Low-level, dependency-free mesh helpers used by the rocket and camera CAD
 * generators (workstreams WS2/WS3):
 *
 *  - `revolveClosedProfile`: watertight solid of revolution from a CLOSED
 *    polygon in the (z, r) half-plane. The polygon must begin and end on the
 *    axis (r = 0) or form a closed loop at r > 0 (tube); both produce closed
 *    2-manifold triangle meshes after vertex welding.
 *  - `sweepTubeAlongPath`: watertight tube (rectangular or elliptic section)
 *    swept along an ordered station path — used for cooling channels,
 *    volutes, actuators and flex-PCB tails.
 *  - `weldVertices`: exact position-hash vertex deduplication (makes lathe
 *    poles topologically manifold).
 *  - `meshWaterTightness`: edge-manifold audit (every undirected edge used
 *    exactly twice = closed surface).
 *  - `meshMassProperties`: tetrahedral divergence integrals for true solid
 *    volume, centroid and inertia tensor of a closed triangle mesh.
 *
 * No Date/Math.random anywhere: all output is fully deterministic.
 * Experimental research code — not for flight, safety, or design approval.
 * ============================================================================
 */

(function (root) {
  'use strict';

  /**
   * Revolves a closed 2D profile (z = axis coordinate, r = radius) about the
   * z axis into a triangle soup with per-ring vertices (seam duplicated; callers
   * weld). The profile must be non-self-intersecting; its last point is implied
   * connected to the first.
   *
   * @param {Array<{z:number, r:number}>} profile closed polygon, counter-
   *   clockwise in (z, r) gives outward normals when revolved.
   * @param {number} sectors azimuthal subdivisions (>= 3).
   * @returns {{positions: Float32Array, indices: Uint32Array, vertexCount: number, triangleCount: number, normals: Float32Array}}
   */
  function revolveClosedProfile(profile, sectors) {
    if (!Array.isArray(profile) || profile.length < 3) {
      throw new Error('revolveClosedProfile: profile needs >= 3 points');
    }
    if (!Number.isInteger(sectors) || sectors < 3) {
      throw new Error('revolveClosedProfile: sectors must be an integer >= 3');
    }
    const numProfile = profile.length;
    const positions = [];
    const indices = [];
    for (let i = 0; i < numProfile; i++) {
      const pt = profile[i];
      if (!Number.isFinite(pt.z) || !Number.isFinite(pt.r) || pt.r < 0) {
        throw new Error(`revolveClosedProfile: invalid profile point ${i} (z=${pt.z}, r=${pt.r})`);
      }
      for (let j = 0; j <= sectors; j++) {
        const theta = (j / sectors) * 2 * Math.PI;
        positions.push(Math.cos(theta) * pt.r, Math.sin(theta) * pt.r, pt.z);
      }
    }
    for (let i = 0; i < numProfile; i++) {
      const i2 = (i + 1) % numProfile;
      for (let j = 0; j < sectors; j++) {
        const a = i * (sectors + 1) + j;
        const b = i * (sectors + 1) + j + 1;
        const c = i2 * (sectors + 1) + j + 1;
        const d = i2 * (sectors + 1) + j;
        indices.push(a, b, c, a, c, d);
      }
    }
    const mesh = {
      positions: new Float32Array(positions),
      indices: new Uint32Array(indices),
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3
    };
    // Canonical orientation: outward normals (positive enclosed volume) regardless
    // of the caller's profile winding direction.
    let vol6 = 0;
    {
      const pos = mesh.positions;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const p = mesh.indices;
        const ax = pos[p[t] * 3],
          ay = pos[p[t] * 3 + 1],
          az = pos[p[t] * 3 + 2];
        const bx = pos[p[t + 1] * 3],
          by = pos[p[t + 1] * 3 + 1],
          bz = pos[p[t + 1] * 3 + 2];
        const cxx = pos[p[t + 2] * 3],
          cyy = pos[p[t + 2] * 3 + 1],
          czz = pos[p[t + 2] * 3 + 2];
        vol6 += ax * (by * czz - bz * cyy) - ay * (bx * czz - bz * cxx) + az * (bx * cyy - by * cxx);
      }
      if (vol6 < 0) {
        for (let t = 0; t < mesh.indices.length; t += 3) {
          const tmp = mesh.indices[t + 1];
          mesh.indices[t + 1] = mesh.indices[t + 2];
          mesh.indices[t + 2] = tmp;
        }
      }
    }
    computeVertexNormalsInPlace(mesh);
    return mesh;
  }

  /**
   * Sweeps a closed 2D section (list of [u, v] points, first NOT repeated) along
   * a station path. Each station supplies an origin plus an orthonormal basis
   * (exu, eyv) so the caller controls orientation; an optional per-station
   * `scale` uniformly grows/shrinks the section (spiral volutes need this).
   * Stations must otherwise share the same section vertex count. Caps with
   * triangle fans at both ends.
   *
   * @param {number[][]} section closed section points [u, v]
   * @param {Array<{origin:[x,y,z], exu:[x,y,z], eyv:[x,y,z], scale?:number}>} stations
   * @returns {{positions: Float32Array, indices: Uint32Array, vertexCount, triangleCount, normals}}
   */
  function sweepSectionAlongStations(section, stations) {
    if (!Array.isArray(section) || section.length < 3) throw new Error('sweep: section too small');
    if (!Array.isArray(stations) || stations.length < 2) throw new Error('sweep: need >= 2 stations');
    const nSec = section.length;
    const positions = [];
    const indices = [];
    const rings = [];
    for (const st of stations) {
      const sc = st.scale === undefined ? 1 : st.scale;
      const ring = [];
      for (const [u, v] of section) {
        const x = st.origin[0] + st.exu[0] * u * sc + st.eyv[0] * v * sc;
        const y = st.origin[1] + st.exu[1] * u * sc + st.eyv[1] * v * sc;
        const z = st.origin[2] + st.exu[2] * u * sc + st.eyv[2] * v * sc;
        ring.push(positions.length / 3);
        positions.push(x, y, z);
      }
      rings.push(ring);
    }
    for (let s = 0; s < stations.length - 1; s++) {
      for (let k = 0; k < nSec; k++) {
        const k2 = (k + 1) % nSec;
        const a = rings[s][k],
          b = rings[s][k2],
          c = rings[s + 1][k2],
          d = rings[s + 1][k];
        indices.push(a, b, c, a, c, d);
      }
    }
    // End caps (triangle fans around ring centroid-ish hub vertices)
    for (const [idx, dirFirst] of [
      [0, true],
      [stations.length - 1, false]
    ]) {
      const hub = positions.length / 3;
      let hx = 0,
        hy = 0,
        hz = 0;
      for (const vi of rings[idx]) {
        hx += positions[vi * 3];
        hy += positions[vi * 3 + 1];
        hz += positions[vi * 3 + 2];
      }
      positions.push(hx / nSec, hy / nSec, hz / nSec);
      for (let k = 0; k < nSec; k++) {
        const k2 = (k + 1) % nSec;
        const a = rings[idx][k],
          b = rings[idx][k2];
        if (dirFirst) indices.push(hub, b, a);
        else indices.push(hub, a, b);
      }
    }
    const mesh = {
      positions: new Float32Array(positions),
      indices: new Uint32Array(indices),
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3
    };
    computeVertexNormalsInPlace(mesh);
    return mesh;
  }

  /**
   * Deduplicates coincident vertices by integer grid hashing (deterministic;
   * no tolerance heuristics beyond an absolute epsilon on the quantized lattice).
   * Degenerate (post-weld) triangles are removed.
   */
  function weldVertices(mesh, epsilon = 1e-9) {
    const pos = mesh.positions;
    const idx = mesh.indices;
    const inv = 1 / Math.max(epsilon, Number.EPSILON);
    const map = new Map();
    const remap = new Uint32Array(mesh.vertexCount);
    const outPos = [];
    for (let v = 0; v < mesh.vertexCount; v++) {
      const kx = Math.round(pos[v * 3] * inv),
        ky = Math.round(pos[v * 3 + 1] * inv),
        kz = Math.round(pos[v * 3 + 2] * inv);
      const key = `${kx},${ky},${kz}`;
      let target = map.get(key);
      if (target === undefined) {
        target = outPos.length / 3;
        outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        map.set(key, target);
      }
      remap[v] = target;
    }
    const outIdx = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = remap[idx[t]],
        b = remap[idx[t + 1]],
        c = remap[idx[t + 2]];
      if (a === b || b === c || a === c) continue;
      outIdx.push(a, b, c);
    }
    const welded = {
      positions: new Float32Array(outPos),
      indices: new Uint32Array(outIdx),
      vertexCount: outPos.length / 3,
      triangleCount: outIdx.length / 3
    };
    computeVertexNormalsInPlace(welded);
    return welded;
  }

  /**
   * Edge-manifold audit: for a CLOSED surface every undirected edge appears
   * exactly twice. Returns counts and a boolean.
   */
  function meshWaterTightness(mesh) {
    const idx = mesh.indices;
    const uses = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      const tri = [idx[t], idx[t + 1], idx[t + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e],
          b = tri[(e + 1) % 3];
        const lo = a < b ? a : b,
          hi = a < b ? b : a;
        const key = lo * 0x100000000 + hi; // lo,hi < 2^32
        uses.set(key, (uses.get(key) || 0) + 1);
      }
    }
    let edgesWithUse2 = 0,
      boundaryEdges = 0,
      overUsedEdges = 0;
    for (const use of uses.values()) {
      if (use === 2) edgesWithUse2++;
      else if (use === 1) boundaryEdges++;
      else overUsedEdges++;
    }
    const closed = boundaryEdges === 0 && overUsedEdges === 0 && uses.size > 0;
    return {
      edgesTotal: uses.size,
      edgesSharedTwice: edgesWithUse2,
      boundaryEdges,
      overUsedEdges,
      watertight: closed,
      vertexCount: mesh.vertexCount,
      triangleCount: mesh.triangleCount
    };
  }

  /**
   * True solid properties of a closed triangle mesh by tetrahedral integration
   * from the origin (divergence theorem). Density in kg/m^3 scales mass.
   * Euler faces: every tet contributes via signed sub-volumes.
   */
  function meshMassProperties(mesh, density) {
    const pos = mesh.positions,
      idx = mesh.indices;
    let vol6 = 0;
    let cx = 0,
      cy = 0,
      cz = 0;
    let ixx = 0,
      iyy = 0,
      izz = 0,
      ixy = 0,
      ixz = 0,
      iyz = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const ax = pos[idx[t] * 3],
        ay = pos[idx[t] * 3 + 1],
        az = pos[idx[t] * 3 + 2];
      const bx = pos[idx[t + 1] * 3],
        by = pos[idx[t + 1] * 3 + 1],
        bz = pos[idx[t + 1] * 3 + 2];
      const cxx = pos[idx[t + 2] * 3],
        cyy = pos[idx[t + 2] * 3 + 1],
        czz = pos[idx[t + 2] * 3 + 2];
      // 6 * signed volume of tet (0, a, b, c)
      const v6 = ax * (by * czz - bz * cyy) - ay * (bx * czz - bz * cxx) + az * (bx * cyy - by * cxx);
      vol6 += v6;
      // First moments: ∫x dV over tet = v6/24 * (ax+bx+cxx) (per-coordinate)
      cx += (v6 * (ax + bx + cxx)) / 24;
      cy += (v6 * (ay + by + cyy)) / 24;
      cz += (v6 * (az + bz + czz)) / 24;
      // Second moments via barycentric identities on the simplex (0, a, b, c):
      // ∫s_k² dV = V/10;  ∫s_j·s_k dV = V/20  (v6 = 6V)
      // ∫x_i x_j dV = (v6/60)·Σ_k p_ki·p_kj + (v6/120)·Σ_{j<k}(p_ji·p_kj + p_ki·p_jj)
      const diagSum2 = (u1, u2, u3, v1, v2, v3) =>
        (v6 / 60) * (u1 * v1 + u2 * v2 + u3 * v3) +
        (v6 / 120) * (u1 * v2 + u2 * v1 + u1 * v3 + u3 * v1 + u2 * v3 + v2 * u3);
      ixx += diagSum2(ax, bx, cxx, ax, bx, cxx);
      iyy += diagSum2(ay, by, cyy, ay, by, cyy);
      izz += diagSum2(az, bz, czz, az, bz, czz);
      ixy += diagSum2(ax, bx, cxx, ay, by, cyy);
      ixz += diagSum2(ax, bx, cxx, az, bz, czz);
      iyz += diagSum2(ay, by, cyy, az, bz, czz);
    }
    const volume = vol6 / 6;
    if (!Number.isFinite(volume) || volume === 0) {
      return { volumeM3: 0, massKg: 0, centroidM: [0, 0, 0], inertiaKgM2: null, closedSolid: false };
    }
    const mass = Math.abs(volume) * density;
    const cxM = (cx / vol6) * 6; // centroid = ∫x·dV / ∫1·dV = (Σv6·Σp/24)/(Σv6/6)
    const cyM = (cy / vol6) * 6;
    const czM = (cz / vol6) * 6;
    const s = density;
    // Inertia about ORIGIN from covariance C (∫x⊗x dV): I = trace(C)·I − C, per unit density.
    // Shift to centroid: I_c = I_o − m·(|d|²·I − d⊗d).
    // Here ixx/iyy/izz hold ∫x²/∫y²/∫z² dV (covariance diagonals), ixy… the off-diagonals.
    const dxx = s * (iyy + izz) - mass * (cyM * cyM + czM * czM);
    const dyy = s * (ixx + izz) - mass * (cxM * cxM + czM * czM);
    const dzz = s * (ixx + iyy) - mass * (cxM * cxM + cyM * cyM);
    const dxy = -(ixy * s - mass * cxM * cyM);
    const dxz = -(ixz * s - mass * cxM * czM);
    const dyz = -(iyz * s - mass * cyM * czM);
    return {
      volumeM3: Math.abs(volume),
      massKg: mass,
      centroidM: [cxM, cyM, czM],
      inertiaKgM2: { ixx: dxx, iyy: dyy, izz: dzz, ixy: dxy, ixz: dxz, iyz: dyz },
      closedSolid: volume > 0
    };
  }

  /**
   * Area-weighted vertex normals in place (smooth shading support).
   */
  function computeVertexNormalsInPlace(mesh) {
    const { positions, indices, vertexCount, triangleCount } = mesh;
    const normals = new Float32Array(vertexCount * 3);
    for (let t = 0; t < triangleCount; t++) {
      const a = indices[t * 3],
        b = indices[t * 3 + 1],
        c = indices[t * 3 + 2];
      const ax = positions[a * 3],
        ay = positions[a * 3 + 1],
        az = positions[a * 3 + 2];
      const bx = positions[b * 3],
        by = positions[b * 3 + 1],
        bz = positions[b * 3 + 2];
      const cx = positions[c * 3],
        cy = positions[c * 3 + 1],
        cz = positions[c * 3 + 2];
      const e1x = bx - ax,
        e1y = by - ay,
        e1z = bz - az;
      const e2x = cx - ax,
        e2y = cy - ay,
        e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      for (const v of [a, b, c]) {
        normals[v * 3] += nx;
        normals[v * 3 + 1] += ny;
        normals[v * 3 + 2] += nz;
      }
    }
    for (let v = 0; v < vertexCount; v++) {
      const nx = normals[v * 3],
        ny = normals[v * 3 + 1],
        nz = normals[v * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-20) {
        normals[v * 3] = nx / len;
        normals[v * 3 + 1] = ny / len;
        normals[v * 3 + 2] = nz / len;
      }
    }
    mesh.normals = normals;
    return mesh;
  }

  const api = {
    revolveClosedProfile,
    sweepSectionAlongStations,
    weldVertices,
    meshWaterTightness,
    meshMassProperties,
    computeVertexNormalsInPlace
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else if (root) {
    root.OmniMeshConstruction = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
