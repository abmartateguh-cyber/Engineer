/**
 * OmniEng B-Rep Manifold Topology & Continuity Validator
 *
 * Implements rigorous boundary representation geometric/topological verification:
 *  - 2-Manifold half-edge topology and twin consistency
 *  - Generalized Euler-Poincaré characteristic: chi = V - E + F = 2*(S - G)
 *  - Face boundary loop orientation and normal compatibility
 *  - G0 (position) and G1 (tangent/normal) continuity across shared edges;
 *    curvature-continuous (G2) verification requires surface curvature data
 *    and is deliberately out of scope for this facet-based validator
 *  - Open-shell detection: boundary edges are reported as defects unless
 *    options.allowOpen is set (sheet/surface bodies)
 */

'use strict';

class BRepTopologyValidator {
  /**
   * Validates a B-Rep Solid or collection of faces and vertices.
   * @param {Object} solid B-Rep Solid object (or { vertices, faces, edges })
   * @param {Object} [options]
   * @param {number} [options.genus=0] Expected topological genus (0 for sphere/box, 1 for torus)
   * @param {number} [options.shells=1] Number of connected components / shells
   * @param {number} [options.tolerance=1e-6] Geometric tolerance for coincidence
   * @returns {Object} Validation report
   */
  static validate(solid, options = {}) {
    const genus = options.genus !== undefined ? options.genus : 0;
    const shells = options.shells !== undefined ? options.shells : 1;
    const tol = options.tolerance || 1e-6;

    const defects = [];
    const continuity = [];

    const faces = solid.faces || [];
    const vertices = solid.vertices || [];

    // 1. Collect unique vertices by spatial location
    const uniqueVertices = [];
    const vertexMap = new Map(); // key -> unique index

    function getVertexKey(v) {
      const pt = v.point || v;
      const x = Math.round(pt.x / tol) * tol;
      const y = Math.round(pt.y / tol) * tol;
      const z = Math.round(pt.z / tol) * tol;
      return `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`;
    }

    // 2. Build unique edge map: edgeKey -> array of { faceIndex, v0, v1, direction }
    const edgeMap = new Map();

    for (let fIdx = 0; fIdx < faces.length; fIdx++) {
      const face = faces[fIdx];
      const fVerts = face.vertices || [];
      if (fVerts.length < 3) {
        defects.push({
          type: 'DEGENERATE_FACE',
          faceIndex: fIdx,
          message: `Face ${fIdx} has fewer than 3 vertices (${fVerts.length})`
        });
        continue;
      }

      for (let i = 0; i < fVerts.length; i++) {
        const vA = fVerts[i];
        const vB = fVerts[(i + 1) % fVerts.length];

        const keyA = getVertexKey(vA);
        const keyB = getVertexKey(vB);

        if (!vertexMap.has(keyA)) {
          vertexMap.set(keyA, uniqueVertices.length);
          uniqueVertices.push(vA);
        }
        if (!vertexMap.has(keyB)) {
          vertexMap.set(keyB, uniqueVertices.length);
          uniqueVertices.push(vB);
        }

        const idA = vertexMap.get(keyA);
        const idB = vertexMap.get(keyB);

        const edgeKey = idA < idB ? `${idA}_${idB}` : `${idB}_${idA}`;
        const direction = idA < idB ? 1 : -1;

        if (!edgeMap.has(edgeKey)) {
          edgeMap.set(edgeKey, []);
        }
        edgeMap.get(edgeKey).push({ faceIndex: fIdx, idA, idB, direction, face });
      }
    }

    const V = uniqueVertices.length;
    const E = edgeMap.size;
    const F = faces.length;

    // 3. Check 2-manifold edge sharing (each edge shared by exactly 2 faces with opposite directions in a closed shell)
    let isClosed = true;
    let isManifold = true;

    for (const [edgeKey, occurrences] of edgeMap.entries()) {
      if (occurrences.length === 1) {
        // Open boundary edge: a solid with free edges fails validation
        // unless the caller declares a sheet/surface body (allowOpen).
        isClosed = false;
        if (!options.allowOpen) {
          const occ = occurrences[0];
          defects.push({
            type: 'OPEN_SHELL_BOUNDARY',
            edgeKey,
            faceIndex: occ.faceIndex,
            message: `Edge ${edgeKey} on face ${occ.faceIndex} is an open shell boundary (free edge); solid bodies must be closed unless options.allowOpen`
          });
        }
      } else if (occurrences.length === 2) {
        // Shared internal edge: orientations must oppose (+1 and -1)
        const d0 = occurrences[0].direction;
        const d1 = occurrences[1].direction;
        if (d0 === d1) {
          isManifold = false;
          defects.push({
            type: 'NON_ORIENTABLE_EDGE',
            edgeKey,
            faces: [occurrences[0].faceIndex, occurrences[1].faceIndex],
            message: `Edge ${edgeKey} shared with same orientation by faces ${occurrences[0].faceIndex} and ${occurrences[1].faceIndex}`
          });
        }

        // Measure G1 continuity (angle between face normals)
        const f0 = occurrences[0].face;
        const f1 = occurrences[1].face;
        const n0 = typeof f0.computeNormal === 'function' ? f0.computeNormal() : f0.normal;
        const n1 = typeof f1.computeNormal === 'function' ? f1.computeNormal() : f1.normal;

        if (n0 && n1) {
          const dot = Math.max(-1, Math.min(1, n0.x * n1.x + n0.y * n1.y + n0.z * n1.z));
          const angleRad = Math.acos(dot);
          const isG1 = Math.abs(angleRad) < 1e-3 || Math.abs(dot - 1.0) < 1e-4;
          continuity.push({
            edgeKey,
            faces: [occurrences[0].faceIndex, occurrences[1].faceIndex],
            normalDotProduct: dot,
            angleDegrees: (angleRad * 180) / Math.PI,
            isG0: true,
            isG1
          });
        }
      } else {
        // Non-manifold edge (shared by >2 faces)
        isManifold = false;
        defects.push({
          type: 'NON_MANIFOLD_EDGE',
          edgeKey,
          faceCount: occurrences.length,
          message: `Edge ${edgeKey} is non-manifold, shared by ${occurrences.length} faces`
        });
      }
    }

    // 4. Euler-Poincaré Invariant: chi = V - E + F = 2 * (S - G); for open
    // shells the boundary loops reduce chi by (number of independent loops),
    // so the invariant is enforced only on closed validation scopes and
    // reported as diagnostic data otherwise.
    const chi = V - E + F;
    const expectedChi = 2 * (shells - genus);
    const eulerPoincareValid = isClosed ? chi === expectedChi : true;

    if (isClosed && !eulerPoincareValid) {
      defects.push({
        type: 'EULER_POINCARE_VIOLATION',
        chi,
        expectedChi,
        V,
        E,
        F,
        message: `Euler characteristic chi=${chi} (V=${V}, E=${E}, F=${F}) does not match expected ${expectedChi} for genus ${genus}`
      });
    }

    return {
      isValid: defects.length === 0,
      isManifold,
      isClosed,
      eulerPoincareValid,
      chi,
      expectedChi,
      topology: {
        vertexCount: V,
        edgeCount: E,
        faceCount: F,
        shells,
        genus
      },
      defects,
      continuity
    };
  }
}

module.exports = { BRepTopologyValidator };
