/**
 * Experimental mesh edge-blend and planar chamfer helpers. Output topology,
 * geometric continuity, and behavior on general B-rep solids have not been
 * independently validated. Blend/chamfer surgery ends with a
 * degenerate/duplicate/collapsed-face sweep and a 2-manifold audit
 * (suspect #9, FIP-33); both are reported on the operation result
 * (`degenerateFacesRemoved`, `duplicateFacesRemoved`, `manifoldAudit`)
 * rather than silently assumed. Sequential batches (`blendEdges`) resolve
 * targets against the original edge list and skip edges whose endpoints
 * coincide with an already-blended corner of the same batch — corner-blend
 * patches are not implemented, so such blends would leave T-junction
 * boundary edges. The batch outcome is reported on the returned solid as
 * `blendBatch` (requested/blended/skippedSharedCorner/outcomes plus a final
 * `manifoldAudit`) instead of silently returning invalid geometry.
 */

const { Vector3 } = require('../math/linear_algebra');
const { SolidBody, Vertex, Edge, Face } = require('./brep_topology');

class EdgeBlender {
  /**
   * Applies a constant-radius rolling-ball fillet to an edge on a SolidBody.
   * @param {SolidBody} solid - The target solid body
   * @param {string|Edge} targetEdge - Edge ID or Edge instance to fillet
   * @param {number} radius - Fillet radius (must be positive)
   * @param {Object} [options]
   * @param {number} [options.subdivisions=8] - Radial cross-section angular segments
   * @returns {SolidBody} The modified solid body with blend faces
   */
  static _readPoint(value, label) {
    const coordinates = Array.isArray(value)
      ? value
      : value && typeof value === 'object'
        ? [value.x, value.y, value.z]
        : null;
    if (
      !coordinates ||
      coordinates.length !== 3 ||
      !coordinates.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    ) {
      throw new TypeError(`${label} must contain exactly three finite numeric coordinates.`);
    }
    return value instanceof Vector3 ? value.clone() : new Vector3(...coordinates);
  }

  static _hydrateSolid(solid) {
    if (!solid || typeof solid !== 'object' || Array.isArray(solid)) {
      throw new TypeError('Edge blending requires a solid object.');
    }

    if (!(solid instanceof SolidBody)) {
      if (!Array.isArray(solid.vertices) || !Array.isArray(solid.faces) || solid.faces.length === 0) {
        throw new TypeError('Serialized edge-blend solids require vertex and face arrays.');
      }

      const hydrated = new SolidBody(
        typeof solid.name === 'string' && solid.name.trim() ? solid.name : 'HydratedSolid'
      );
      if (typeof solid.id === 'string') hydrated.id = solid.id;
      const vertexMap = new Map();

      for (const [index, sourceVertex] of solid.vertices.entries()) {
        if (!sourceVertex || typeof sourceVertex !== 'object') {
          throw new TypeError(`Serialized vertex ${index} must be an object.`);
        }
        const point = EdgeBlender._readPoint(sourceVertex.point ?? sourceVertex, `Serialized vertex ${index}`);
        const vertex = new Vertex(point.x, point.y, point.z);
        if (sourceVertex.id !== undefined) {
          if (vertexMap.has(sourceVertex.id)) throw new TypeError(`Duplicate serialized vertex id: ${sourceVertex.id}`);
          vertex.id = sourceVertex.id;
          vertexMap.set(sourceVertex.id, vertex);
        }
        hydrated.vertices.push(vertex);
      }

      const resolveFaceVertex = (reference, faceIndex, vertexIndex) => {
        const referenceId = typeof reference === 'string' || typeof reference === 'number' ? reference : reference?.id;
        if (referenceId !== undefined) {
          const match = vertexMap.get(referenceId);
          if (!match) throw new TypeError(`Face ${faceIndex} references unknown vertex id: ${referenceId}`);
          return match;
        }
        const point = EdgeBlender._readPoint(reference?.point ?? reference, `Face ${faceIndex} vertex ${vertexIndex}`);
        const vertex = new Vertex(point.x, point.y, point.z);
        hydrated.vertices.push(vertex);
        return vertex;
      };

      for (const [faceIndex, sourceFace] of solid.faces.entries()) {
        if (!sourceFace || !Array.isArray(sourceFace.vertices) || sourceFace.vertices.length < 3) {
          throw new TypeError(`Serialized face ${faceIndex} must contain at least three vertices.`);
        }
        const faceVertices = sourceFace.vertices.map((reference, vertexIndex) =>
          resolveFaceVertex(reference, faceIndex, vertexIndex)
        );
        const normal =
          sourceFace.normal === undefined || sourceFace.normal === null
            ? null
            : EdgeBlender._readPoint(sourceFace.normal, `Serialized face ${faceIndex} normal`);
        const face = new Face(faceVertices, normal);
        if (sourceFace.id !== undefined) face.id = sourceFace.id;
        if (sourceFace.material && typeof sourceFace.material === 'object') face.material = { ...sourceFace.material };
        hydrated.faces.push(face);
      }

      if (solid.edges !== undefined && !Array.isArray(solid.edges)) {
        throw new TypeError('Serialized edges must be an array when supplied.');
      }
      if (Array.isArray(solid.edges) && solid.edges.length > 0) {
        const resolveEndpoint = (endpoint, edgeIndex, label) => {
          const referenceId = typeof endpoint === 'string' || typeof endpoint === 'number' ? endpoint : endpoint?.id;
          if (referenceId !== undefined) {
            const match = vertexMap.get(referenceId);
            if (!match)
              throw new TypeError(`Serialized edge ${edgeIndex} references unknown vertex id: ${referenceId}`);
            return match;
          }
          const point = EdgeBlender._readPoint(endpoint?.point ?? endpoint, `Serialized edge ${edgeIndex} ${label}`);
          return new Vertex(point.x, point.y, point.z);
        };
        for (const [edgeIndex, sourceEdge] of solid.edges.entries()) {
          if (!sourceEdge || sourceEdge.start === undefined || sourceEdge.end === undefined) {
            throw new TypeError(`Serialized edge ${edgeIndex} requires start and end vertices.`);
          }
          const edge = new Edge(
            resolveEndpoint(sourceEdge.start, edgeIndex, 'start'),
            resolveEndpoint(sourceEdge.end, edgeIndex, 'end')
          );
          if (sourceEdge.id !== undefined) edge.id = sourceEdge.id;
          hydrated.edges.push(edge);
        }
      } else {
        hydrated.buildEdges();
      }
      return hydrated;
    }

    if (!Array.isArray(solid.vertices) || !Array.isArray(solid.faces)) {
      throw new TypeError('SolidBody vertex and face collections must be arrays.');
    }
    for (const [index, vertex] of solid.vertices.entries()) {
      if (!vertex || !vertex.point) throw new TypeError(`Solid vertex ${index} is missing its point.`);
      vertex.point = EdgeBlender._readPoint(vertex.point, `Solid vertex ${index}`);
    }
    for (const [faceIndex, face] of solid.faces.entries()) {
      if (!face || !Array.isArray(face.vertices) || face.vertices.length < 3) {
        throw new TypeError(`Solid face ${faceIndex} must contain at least three vertices.`);
      }
      for (const [vertexIndex, vertex] of face.vertices.entries()) {
        if (!vertex || !vertex.point)
          throw new TypeError(`Solid face ${faceIndex} vertex ${vertexIndex} is missing its point.`);
        vertex.point = EdgeBlender._readPoint(vertex.point, `Solid face ${faceIndex} vertex ${vertexIndex}`);
      }
      if (face.normal !== undefined && face.normal !== null) {
        face.normal = EdgeBlender._readPoint(face.normal, `Solid face ${faceIndex} normal`);
      }
    }
    if (!Array.isArray(solid.edges)) throw new TypeError('Solid edge collection must be an array.');
    for (const [edgeIndex, edge] of solid.edges.entries()) {
      if (!edge?.start?.point || !edge?.end?.point) {
        throw new TypeError(`Solid edge ${edgeIndex} requires start and end points.`);
      }
      edge.start.point = EdgeBlender._readPoint(edge.start.point, `Solid edge ${edgeIndex} start`);
      edge.end.point = EdgeBlender._readPoint(edge.end.point, `Solid edge ${edgeIndex} end`);
    }
    if (solid.edges.length === 0) solid.buildEdges();
    return solid;
  }

  static applyFillet(solid, targetEdge, radius, options = {}) {
    if (radius <= 0) {
      throw new Error(`Fillet radius must be strictly positive, got ${radius}`);
    }

    const { subdivisions = 8 } = options;
    solid = EdgeBlender._hydrateSolid(solid);
    if (!solid.edges || solid.edges.length === 0) {
      if (typeof solid.buildEdges === 'function') solid.buildEdges();
    }
    const edge =
      typeof targetEdge === 'string'
        ? solid.edges.find((e) => e.id === targetEdge)
        : solid.edges.find((e) => e.id === targetEdge?.id) || targetEdge;

    if (!edge) {
      throw new Error(`Target edge not found in solid: ${targetEdge}`);
    }

    if (edge.start && !(edge.start.point instanceof Vector3)) {
      edge.start.point = new Vector3(edge.start.point.x || 0, edge.start.point.y || 0, edge.start.point.z || 0);
    }
    if (edge.end && !(edge.end.point instanceof Vector3)) {
      edge.end.point = new Vector3(edge.end.point.x || 0, edge.end.point.y || 0, edge.end.point.z || 0);
    }

    // Step 1: Locate the two adjacent faces sharing this edge
    const adjacentFaces = EdgeBlender._findAdjacentFaces(solid, edge);
    if (adjacentFaces.length < 2) {
      throw new Error(`Edge must be shared by at least 2 faces to blend, found ${adjacentFaces.length}`);
    }

    const f1 = adjacentFaces[0];
    const f2 = adjacentFaces[1];

    const n1 =
      f1.normal instanceof Vector3
        ? f1.normal
        : typeof f1.computeNormal === 'function'
          ? f1.computeNormal()
          : new Vector3(f1.normal?.x || 0, f1.normal?.y || 0, f1.normal?.z || 1);
    const n2 =
      f2.normal instanceof Vector3
        ? f2.normal
        : typeof f2.computeNormal === 'function'
          ? f2.computeNormal()
          : new Vector3(f2.normal?.x || 0, f2.normal?.y || 0, f2.normal?.z || 1);

    // Edge direction vector
    const edgeDir = edge.end.point.clone().sub(edge.start.point);
    const edgeLength = edgeDir.length();
    if (edgeLength < 1e-9) {
      throw new Error('Degenerate zero-length edge cannot be filleted');
    }
    const tHat = edgeDir.clone().normalize();

    // Angle theta between adjacent face normals
    const cosTheta = Math.max(-1, Math.min(1, n1.dot(n2)));
    const theta = Math.acos(cosTheta); // Radians between normals

    // Setback distance from the edge along the face planes
    // For a 90 deg corner, theta = pi/2, setback = R * tan(pi/4) = R
    const halfAngle = (Math.PI - theta) / 2;
    const setback = radius * Math.tan(halfAngle > 1e-4 ? halfAngle : Math.PI / 4);

    // Lateral directions on each face pointing away from the edge
    const d1 = n1.cross(tHat).normalize();
    const d2 = tHat.cross(n2).normalize();

    // Verify outward direction relative to adjacent face centers
    const f1Center = EdgeBlender._faceCentroid(f1);
    if (f1Center.clone().sub(edge.start.point).dot(d1) < 0) {
      d1.scale(-1);
    }
    const f2Center = EdgeBlender._faceCentroid(f2);
    if (f2Center.clone().sub(edge.start.point).dot(d2) < 0) {
      d2.scale(-1);
    }

    // Blend strip longitudinal stations (along the edge)
    const pStart = edge.start.point.clone();
    const pEnd = edge.end.point.clone();

    // Compute rolling-ball center trajectory (Spine curve)
    // Ball center is offset from edge by radius / sin((pi-theta)/2)
    const bisector = n1.clone().add(n2).normalize();
    const centerOffsetDist = radius / Math.sin(Math.max(1e-4, halfAngle));
    const spineStart = pStart.clone().sub(bisector.clone().scale(centerOffsetDist));
    const spineEnd = pEnd.clone().sub(bisector.clone().scale(centerOffsetDist));

    // Construct the cylindrical / toroidal rolling-ball blend patch
    const blendVertices = [];
    const blendFaces = [];

    // Longitudinal samples along edge
    const numStations = 2; // Linear edge: start and end
    const stations = [0, 1];

    for (let s = 0; s < numStations; s++) {
      const u = stations[s];
      const pEdge = pStart.clone().add(edgeDir.clone().scale(u));
      const pSpine = spineStart.clone().add(spineEnd.clone().sub(spineStart).scale(u));

      // Contact points on face 1 and face 2
      const ptF1 = pEdge.clone().add(d1.clone().scale(setback));
      const ptF2 = pEdge.clone().add(d2.clone().scale(setback));

      // Circular arc interpolation between ptF1 and ptF2 around pSpine
      const vF1 = ptF1.clone().sub(pSpine).normalize();
      const vF2 = ptF2.clone().sub(pSpine).normalize();
      const arcAngle = Math.acos(Math.max(-1, Math.min(1, vF1.dot(vF2))));
      const crossArc = vF1.cross(vF2);
      const arcAxis = crossArc.length() > 1e-8 ? crossArc.normalize() : tHat;

      const arcVerts = [];
      for (let k = 0; k <= subdivisions; k++) {
        const frac = k / subdivisions;
        const currentAngle = frac * arcAngle;
        const ptArc = pSpine.clone().add(
          vF1
            .clone()
            .scale(Math.cos(currentAngle))
            .add(arcAxis.cross(vF1).scale(Math.sin(currentAngle)))
            .scale(radius)
        );
        const vert = new Vertex(ptArc.x, ptArc.y, ptArc.z);
        solid.vertices.push(vert);
        arcVerts.push(vert);
      }
      blendVertices.push(arcVerts);
    }

    // Orient fillet blend triangles outward using bisector hint
    const outwardHint = bisector.length() > 1e-6 ? bisector : n1.clone().add(n2);
    for (let k = 0; k < subdivisions; k++) {
      const v00 = blendVertices[0][k];
      const v01 = blendVertices[0][k + 1];
      const v10 = blendVertices[1][k];
      const v11 = blendVertices[1][k + 1];

      const fA = new Face([v00, v10, v11]);
      if (outwardHint.length() > 1e-6 && fA.computeNormal().dot(outwardHint) < 0) {
        fA.vertices.reverse();
      }
      fA.normal = fA.computeNormal();
      const fB = new Face([v00, v11, v01]);
      if (outwardHint.length() > 1e-6 && fB.computeNormal().dot(outwardHint) < 0) {
        fB.vertices.reverse();
      }
      fB.normal = fB.computeNormal();
      fA.material = { color: '#38bdf8', fillet: true };
      fB.material = { color: '#38bdf8', fillet: true };

      solid.faces.push(fA);
      solid.faces.push(fB);
      blendFaces.push(fA, fB);
    }

    const sweepReport = EdgeBlender._trimFacesForEdgeBlend(
      solid,
      pStart,
      pEnd,
      f1,
      f2,
      d1,
      d2,
      blendVertices[0],
      blendVertices[1]
    ) || { removedFaces: 0, duplicateFacesRemoved: 0, collapsedFacesRemoved: 0 };
    const remainingBlendFaces = blendFaces.filter((f) => solid.faces.includes(f));

    return {
      solid,
      radius,
      setback,
      blendFacesCount: remainingBlendFaces.length,
      filletSurfaceArea: remainingBlendFaces.reduce((sum, f) => sum + f.area(), 0),
      // Suspect #9 sweep/audit reporting (counts are for THIS operation):
      degenerateFacesRemoved: sweepReport.removedFaces,
      duplicateFacesRemoved: sweepReport.duplicateFacesRemoved,
      collapsedFacesRemoved: sweepReport.collapsedFacesRemoved,
      manifoldAudit: EdgeBlender._auditManifoldness(solid)
    };
  }

  static blendEdges(solid, edgeIndices, radius, options = {}) {
    if (!solid || typeof solid !== 'object') {
      throw new TypeError('Edge blending requires a solid object.');
    }
    const indices = Array.isArray(edgeIndices) ? edgeIndices : [edgeIndices];
    // Resolve every target against the caller's edge list up front: numeric
    // indices refer to the original topology, not the mid-batch mutated one.
    const targets = indices.map((idx) => ({
      index: idx,
      edge: typeof idx === 'number' ? (solid.edges?.[idx] ?? null) : (idx ?? null)
    }));
    const CORNER_MATCH_EPS = 1e-4; // same scale as the surgery vertex matching
    // Corner tracking must accept every endpoint shape `_hydrateSolid` supports
    // (Vector3, coordinate arrays, plain {x,y,z}); unreadable points are treated
    // as absent rather than crashing mid-batch after surgery already ran.
    const toCornerPoint = (point) => {
      if (point instanceof Vector3) return point.clone();
      const coordinates = Array.isArray(point)
        ? point
        : point && typeof point === 'object'
          ? [point.x, point.y, point.z]
          : null;
      if (
        !coordinates ||
        coordinates.length !== 3 ||
        !coordinates.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
      ) {
        return null;
      }
      return new Vector3(...coordinates);
    };
    const consumedCorners = [];
    const outcomes = [];
    let result = solid;
    for (const target of targets) {
      if (!target.edge) {
        outcomes.push({ index: target.index, status: 'missing' });
        continue;
      }
      const endpoints = [target.edge.start?.point, target.edge.end?.point].map(toCornerPoint).filter(Boolean);
      const sharedCorner = consumedCorners.some(
        (corner) => corner && endpoints.some((point) => point && EdgeBlender._dist(point, corner) < CORNER_MATCH_EPS)
      );
      if (sharedCorner) {
        // Corner-blend support is not implemented: blending an edge into a
        // corner already claimed by an earlier blend of this batch leaves
        // T-junction boundary edges (manifoldAudit.isValid=false). Skip and
        // report instead of emitting silently invalid geometry.
        outcomes.push({
          index: target.index,
          status: 'skipped-shared-corner',
          reason:
            'Edge endpoint coincides with a corner already blended in this batch; corner blends are not implemented.'
        });
        continue;
      }
      const res = EdgeBlender.applyFillet(result, target.edge, radius, options);
      result = res?.solid || res || result;
      consumedCorners.push(...endpoints);
      outcomes.push({
        index: target.index,
        status: 'blended',
        blendFacesCount: res?.blendFacesCount,
        manifoldAudit: res?.manifoldAudit
      });
    }
    if (outcomes.length > 0 && result && typeof result === 'object') {
      result.blendBatch = {
        requested: indices.length,
        blended: outcomes.filter((o) => o.status === 'blended').length,
        skippedSharedCorner: outcomes.filter((o) => o.status === 'skipped-shared-corner').length,
        outcomes,
        manifoldAudit: EdgeBlender._auditManifoldness(result)
      };
    }
    return result;
  }

  /**
   * Applies an asymmetric or 45-degree planar chamfer to an edge on a SolidBody.
   * @param {SolidBody} solid - The target solid body
   * @param {string|Edge} targetEdge - Edge ID or Edge instance to chamfer
   * @param {number} distance1 - Setback distance along Face 1
   * @param {number} [distance2=distance1] - Setback distance along Face 2 (defaults to symmetric)
   * @returns {Object} Resulting chamfer metadata and updated solid
   */
  static applyChamfer(solid, targetEdge, distance1, distance2 = null) {
    if (distance1 <= 0) {
      throw new Error(`Chamfer distance must be positive, got ${distance1}`);
    }
    const d1Dist = distance1;
    const d2Dist = distance2 !== null && distance2 > 0 ? distance2 : distance1;

    solid = EdgeBlender._hydrateSolid(solid);
    if (!solid.edges || solid.edges.length === 0) {
      if (typeof solid.buildEdges === 'function') solid.buildEdges();
    }
    const edge =
      typeof targetEdge === 'string'
        ? solid.edges.find((e) => e.id === targetEdge)
        : solid.edges.find((e) => e.id === targetEdge?.id) || targetEdge;

    if (!edge) {
      throw new Error(`Target edge not found: ${targetEdge}`);
    }

    if (edge.start && !(edge.start.point instanceof Vector3)) {
      edge.start.point = new Vector3(edge.start.point.x || 0, edge.start.point.y || 0, edge.start.point.z || 0);
    }
    if (edge.end && !(edge.end.point instanceof Vector3)) {
      edge.end.point = new Vector3(edge.end.point.x || 0, edge.end.point.y || 0, edge.end.point.z || 0);
    }

    const adjacentFaces = EdgeBlender._findAdjacentFaces(solid, edge);
    if (adjacentFaces.length < 2) {
      throw new Error('Edge requires 2 adjacent faces for chamfer');
    }

    const f1 = adjacentFaces[0];
    const f2 = adjacentFaces[1];

    const n1 =
      f1.normal instanceof Vector3
        ? f1.normal
        : typeof f1.computeNormal === 'function'
          ? f1.computeNormal()
          : new Vector3(f1.normal?.x || 0, f1.normal?.y || 0, f1.normal?.z || 1);
    const n2 =
      f2.normal instanceof Vector3
        ? f2.normal
        : typeof f2.computeNormal === 'function'
          ? f2.computeNormal()
          : new Vector3(f2.normal?.x || 0, f2.normal?.y || 0, f2.normal?.z || 1);

    const edgeDir = edge.end.point.clone().sub(edge.start.point);
    const tHat = edgeDir.clone().normalize();

    let d1 = n1.cross(tHat).normalize();
    let d2 = tHat.cross(n2).normalize();

    const f1Center = EdgeBlender._faceCentroid(f1);
    if (f1Center.clone().sub(edge.start.point).dot(d1) < 0) d1.scale(-1);

    const f2Center = EdgeBlender._faceCentroid(f2);
    if (f2Center.clone().sub(edge.start.point).dot(d2) < 0) d2.scale(-1);

    const pStart = edge.start.point.clone();
    const pEnd = edge.end.point.clone();

    // 4 Corner setback vertices for the planar chamfer bevel face
    const c1_start = pStart.clone().add(d1.clone().scale(d1Dist));
    const c2_start = pStart.clone().add(d2.clone().scale(d2Dist));
    const c1_end = pEnd.clone().add(d1.clone().scale(d1Dist));
    const c2_end = pEnd.clone().add(d2.clone().scale(d2Dist));

    const v1_s = new Vertex(c1_start.x, c1_start.y, c1_start.z);
    const v2_s = new Vertex(c2_start.x, c2_start.y, c2_start.z);
    const v1_e = new Vertex(c1_end.x, c1_end.y, c1_end.z);
    const v2_e = new Vertex(c2_end.x, c2_end.y, c2_end.z);

    solid.vertices.push(v1_s, v2_s, v1_e, v2_e);

    // Create the planar bevel face bridging the two setback rails with outward winding
    const outwardHint = n1.clone().add(n2);
    const chamferFace1 = new Face([v1_s, v1_e, v2_e]);
    if (outwardHint.length() > 1e-6 && chamferFace1.computeNormal().dot(outwardHint) < 0) {
      chamferFace1.vertices.reverse();
    }
    chamferFace1.normal = chamferFace1.computeNormal();

    const chamferFace2 = new Face([v1_s, v2_e, v2_s]);
    if (outwardHint.length() > 1e-6 && chamferFace2.computeNormal().dot(outwardHint) < 0) {
      chamferFace2.vertices.reverse();
    }
    chamferFace2.normal = chamferFace2.computeNormal();

    chamferFace1.material = { color: '#93c5fd', chamfer: true };
    chamferFace2.material = { color: '#93c5fd', chamfer: true };

    solid.faces.push(chamferFace1, chamferFace2);

    const sweepReport = EdgeBlender._trimFacesForEdgeBlend(
      solid,
      pStart,
      pEnd,
      f1,
      f2,
      d1,
      d2,
      [v1_s, v2_s],
      [v1_e, v2_e]
    ) || { removedFaces: 0, duplicateFacesRemoved: 0, collapsedFacesRemoved: 0 };
    const remainingChamferFaces = [chamferFace1, chamferFace2].filter((f) => solid.faces.includes(f));

    const bevelArea = remainingChamferFaces.reduce((sum, f) => sum + f.area(), 0);
    const bevelNormal =
      remainingChamferFaces[0]?.normal instanceof Vector3
        ? remainingChamferFaces[0].normal
        : chamferFace1.normal instanceof Vector3
          ? chamferFace1.normal
          : chamferFace1.computeNormal();

    return {
      solid,
      distance1: d1Dist,
      distance2: d2Dist,
      bevelArea,
      bevelNormal,
      chamferFaces: remainingChamferFaces,
      // Suspect #9 sweep/audit reporting (counts are for THIS operation):
      degenerateFacesRemoved: sweepReport.removedFaces,
      duplicateFacesRemoved: sweepReport.duplicateFacesRemoved,
      collapsedFacesRemoved: sweepReport.collapsedFacesRemoved,
      manifoldAudit: EdgeBlender._auditManifoldness(solid)
    };
  }

  static _dist(p1, p2) {
    return Math.hypot((p1?.x || 0) - (p2?.x || 0), (p1?.y || 0) - (p2?.y || 0), (p1?.z || 0) - (p2?.z || 0));
  }

  static _trimFacesForEdgeBlend(solid, pStart, pEnd, f1, f2, d1, d2, startChain, endChain) {
    if (!solid || !Array.isArray(solid.faces) || startChain.length < 2 || endChain.length < 2) return;
    const v1Start = startChain[0];
    const v2Start = startChain[startChain.length - 1];
    const v1End = endChain[0];
    const v2End = endChain[endChain.length - 1];

    const markCorner = (vert, pt) => {
      if (vert && !vert._sourceCorner) {
        vert._sourceCorner = pt.clone();
      }
    };
    startChain.forEach((v) => markCorner(v, pStart));
    endChain.forEach((v) => markCorner(v, pEnd));

    const replaceOnAdjacent = (face, from1, to1, from2, to2) => {
      if (!face || !Array.isArray(face.vertices)) return;
      let changed = false;
      face.vertices = face.vertices.map((v) => {
        if (v?.point && EdgeBlender._dist(v.point, from1) < 1e-4) {
          changed = true;
          return to1;
        }
        if (v?.point && EdgeBlender._dist(v.point, from2) < 1e-4) {
          changed = true;
          return to2;
        }
        return v;
      });
      if (changed && typeof face.computeNormal === 'function' && face.vertices.length >= 3) {
        const updatedNormal = face.computeNormal();
        if (updatedNormal.length() > 1e-6) face.normal = updatedNormal;
      }
    };

    replaceOnAdjacent(f1, pStart, v1Start, pEnd, v1End);
    replaceOnAdjacent(f2, pStart, v2Start, pEnd, v2End);

    const replaceCapCorner = (face, cornerPt, chain) => {
      const verts = face.vertices;
      const idx = verts.findIndex((v) => v?.point && EdgeBlender._dist(v.point, cornerPt) < 1e-4);
      if (idx === -1 || verts.length < 3) return;
      const prevVert = verts[(idx - 1 + verts.length) % verts.length];
      const nextVert = verts[(idx + 1) % verts.length];
      const toPrev = prevVert.point.clone().sub(cornerPt);
      const toNext = nextVert.point.clone().sub(cornerPt);
      const prevScoreF1 = toPrev.dot(d1) - toPrev.dot(d2);
      const nextScoreF1 = toNext.dot(d1) - toNext.dot(d2);
      const inserted = prevScoreF1 >= nextScoreF1 ? [...chain] : [...chain].reverse();
      face.vertices = [...verts.slice(0, idx), ...inserted, ...verts.slice(idx + 1)];
      if (typeof face.computeNormal === 'function' && face.vertices.length >= 3) {
        const updatedNormal = face.computeNormal();
        if (updatedNormal.length() > 1e-6) face.normal = updatedNormal;
      }
    };

    for (const face of solid.faces) {
      if (face === f1 || face === f2 || !Array.isArray(face.vertices)) continue;
      const hasStart = face.vertices.some((v) => v?.point && EdgeBlender._dist(v.point, pStart) < 1e-4);
      const hasEnd = face.vertices.some((v) => v?.point && EdgeBlender._dist(v.point, pEnd) < 1e-4);
      if (hasStart && !hasEnd) {
        replaceCapCorner(face, pStart, startChain);
      } else if (hasEnd && !hasStart) {
        replaceCapCorner(face, pEnd, endChain);
      }
    }

    return EdgeBlender._dropDegenerateFaces(solid);
  }

  /**
   * Degenerate-face sweep after blend/chamfer surgery (suspect #9,
   * FIP-33). Removes, and counts by reason:
   *  - degenerate: fewer than 3 vertices, or a repeated vertex position
   *    (same Vertex object, or coincident within 1e-9 — any pair, which
   *    subsumes the previous consecutive/wraparound check);
   *  - collapsed: zero area (< 1e-18), or every vertex within
   *    `options.tolerance` (default 1e-4, the surgery match tolerance) of
   *    every other — the face fits inside the match ball and is
   *    indistinguishable from a collapsed sliver;
   *  - duplicate: same vertex-position set as an earlier kept face
   *    (either winding) — coincident duplicate faces from cap-corner
   *    insertion at the 1e-4 match tolerance (kept-first wins).
   * @param {SolidBody} solid
   * @param {Object} [options]
   * @param {number} [options.tolerance=1e-4]
   * @returns {{removedFaces:number, duplicateFacesRemoved:number,
   *   degenerateFacesRemoved:number, collapsedFacesRemoved:number,
   *   facesBefore:number, facesAfter:number}}
   */
  static _dropDegenerateFaces(solid, options = {}) {
    const report = {
      removedFaces: 0,
      duplicateFacesRemoved: 0,
      degenerateFacesRemoved: 0,
      collapsedFacesRemoved: 0,
      facesBefore: 0,
      facesAfter: 0
    };
    if (!solid || !Array.isArray(solid.faces)) return report;
    const tolerance = Number.isFinite(options.tolerance) && options.tolerance > 0 ? options.tolerance : 1e-4;
    report.facesBefore = solid.faces.length;
    const isCoincident = (a, b) =>
      Boolean(a && b && (a === b || (a.point && b.point && EdgeBlender._dist(a.point, b.point) <= 1e-9)));
    const positionKey = (p) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`;
    const seenFaceKeys = new Set();
    solid.faces = solid.faces.filter((face) => {
      const verts = face?.vertices;
      if (!Array.isArray(verts)) return true;
      if (verts.length < 3) {
        report.degenerateFacesRemoved++;
        return false;
      }
      let repeated = false;
      for (let i = 0; i < verts.length && !repeated; i++) {
        for (let j = i + 1; j < verts.length; j++) {
          if (isCoincident(verts[i], verts[j])) {
            repeated = true;
            break;
          }
        }
      }
      if (repeated) {
        report.degenerateFacesRemoved++;
        return false;
      }
      if (verts.every((v) => v && v.point)) {
        let maxPairwise = 0;
        for (let i = 0; i < verts.length; i++) {
          for (let j = i + 1; j < verts.length; j++) {
            maxPairwise = Math.max(maxPairwise, EdgeBlender._dist(verts[i].point, verts[j].point));
          }
        }
        if (maxPairwise <= tolerance) {
          report.collapsedFacesRemoved++;
          return false;
        }
        if (typeof face.area === 'function' && Math.abs(face.area()) < 1e-18) {
          report.collapsedFacesRemoved++;
          return false;
        }
        const faceKey = verts
          .map((v) => positionKey(v.point))
          .sort()
          .join('|');
        if (seenFaceKeys.has(faceKey)) {
          report.duplicateFacesRemoved++;
          return false;
        }
        seenFaceKeys.add(faceKey);
      }
      return true;
    });
    report.facesAfter = solid.faces.length;
    report.removedFaces = report.facesBefore - report.facesAfter;
    return report;
  }

  /**
   * Lightweight 2-manifold audit of a (post-sweep) SolidBody, using the
   * same 1e-4 surgery match scale for vertex coincidence. Reports counts
   * instead of throwing: sequential blends through a stale edge list can
   * legitimately leave boundary edges, and callers must see that honestly.
   * @param {SolidBody} solid
   * @returns {{faceCount:number, edgeCount:number, boundaryEdgeCount:number,
   *   nonManifoldEdgeCount:number, duplicateFaceCount:number,
   *   degenerateFaceCount:number, isClosed:boolean, isManifold:boolean,
   *   isValid:boolean}}
   */
  static _auditManifoldness(solid) {
    const audit = {
      faceCount: 0,
      edgeCount: 0,
      boundaryEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      duplicateFaceCount: 0,
      degenerateFaceCount: 0,
      isClosed: false,
      isManifold: false,
      isValid: false
    };
    if (!solid || !Array.isArray(solid.faces)) return audit;
    audit.faceCount = solid.faces.length;
    const positionKey = (p) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`;
    const edgeUse = new Map();
    const seenFaceKeys = new Set();
    for (const face of solid.faces) {
      const verts = face?.vertices;
      if (!Array.isArray(verts) || verts.length < 3 || !verts.every((v) => v && v.point)) {
        audit.degenerateFaceCount++;
        continue;
      }
      const faceKey = verts
        .map((v) => positionKey(v.point))
        .sort()
        .join('|');
      if (seenFaceKeys.has(faceKey)) audit.duplicateFaceCount++;
      else seenFaceKeys.add(faceKey);
      for (let i = 0; i < verts.length; i++) {
        const a = positionKey(verts[i].point);
        const b = positionKey(verts[(i + 1) % verts.length].point);
        if (a === b) continue;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
      }
    }
    audit.edgeCount = edgeUse.size;
    for (const uses of edgeUse.values()) {
      if (uses === 1) audit.boundaryEdgeCount++;
      else if (uses > 2) audit.nonManifoldEdgeCount++;
    }
    audit.isClosed = audit.faceCount > 0 && audit.boundaryEdgeCount === 0;
    audit.isManifold = audit.nonManifoldEdgeCount === 0;
    audit.isValid =
      audit.isClosed && audit.isManifold && audit.duplicateFaceCount === 0 && audit.degenerateFaceCount === 0;
    return audit;
  }

  static _findAdjacentFaces(solid, edge) {
    const adj = [];
    const pStart = edge.start?.point;
    const pEnd = edge.end?.point;
    if (!pStart || !pEnd) return adj;

    const matchVertex = (v, target) =>
      Boolean(
        v &&
        ((v.point && EdgeBlender._dist(v.point, target) < 1e-4) ||
          (v._sourceCorner && EdgeBlender._dist(v._sourceCorner, target) < 1e-4))
      );

    for (const face of solid.faces || []) {
      let hasStart = false;
      let hasEnd = false;
      for (const v of face.vertices || []) {
        if (matchVertex(v, pStart)) hasStart = true;
        if (matchVertex(v, pEnd)) hasEnd = true;
      }
      if (hasStart && hasEnd) {
        adj.push(face);
      }
    }
    return adj;
  }

  static _faceCentroid(face) {
    if (!face || !face.vertices || face.vertices.length === 0) return new Vector3(0, 0, 0);
    const sum = new Vector3(0, 0, 0);
    for (const v of face.vertices) {
      const p = v.point || { x: 0, y: 0, z: 0 };
      sum.x += p.x || 0;
      sum.y += p.y || 0;
      sum.z += p.z || 0;
    }
    return sum.scale(1 / face.vertices.length);
  }
}

module.exports = { EdgeBlender };
