/**
 * OmniEng 20-Node Quadratic Serendipity Hexahedral Element (HEX20) Engine
 * 
 * Experimental quadratic 3D solid element formulation. This implementation has not been
 * correlated with commercial elements or independently assessed for locking behavior.
 * 
 * 20 Nodes:
 *   Corners (0..7): (±1, ±1, ±1)
 *   Midsides (8..19): 12 mid-edge nodes
 * 
 * 8-Point Gauss-Legendre 3D Quadrature Integration:
 *   xi, eta, zeta in { -1/sqrt(3), +1/sqrt(3) }
 *   Gauss weight = 1.0 * 1.0 * 1.0 = 1.0
 * 
 * 60 DOFs per element (3 DOFs/node: u, v, w).
 * 60x60 element stiffness matrix Ke.
 * 
 * Experimental implementation; release maturity and provenance are not established.
 */

'use strict';

const HEX20_NATURAL_COORDS = [
  // 8 corners
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  // 12 midsides
  [0, -1, -1], [1, 0, -1], [0, 1, -1], [-1, 0, -1],
  [0, -1, 1], [1, 0, 1], [0, 1, 1], [-1, 0, 1],
  [-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]
];

function evalHex20ShapeDerivatives(xi, eta, zeta) {
  const dN_dxi = new Float64Array(20);
  const dN_deta = new Float64Array(20);
  const dN_dzeta = new Float64Array(20);

  for (let i = 0; i < 8; i++) {
    const c = HEX20_NATURAL_COORDS[i];
    const xi_i = c[0];
    const eta_i = c[1];
    const zeta_i = c[2];
    const factor = (1 + xi * xi_i) * (1 + eta * eta_i) * (1 + zeta * zeta_i);
    const sumTerm = xi * xi_i + eta * eta_i + zeta * zeta_i - 2.0;

    dN_dxi[i] = 0.125 * xi_i * (1 + eta * eta_i) * (1 + zeta * zeta_i) * sumTerm + 0.125 * factor * xi_i;
    dN_deta[i] = 0.125 * eta_i * (1 + xi * xi_i) * (1 + zeta * zeta_i) * sumTerm + 0.125 * factor * eta_i;
    dN_dzeta[i] = 0.125 * zeta_i * (1 + xi * xi_i) * (1 + eta * eta_i) * sumTerm + 0.125 * factor * zeta_i;
  }

  for (let i = 8; i < 20; i++) {
    const c = HEX20_NATURAL_COORDS[i];
    const xi_i = c[0];
    const eta_i = c[1];
    const zeta_i = c[2];
    if (xi_i === 0) {
      dN_dxi[i] = -0.5 * xi * (1 + eta * eta_i) * (1 + zeta * zeta_i);
      dN_deta[i] = 0.25 * (1 - xi * xi) * eta_i * (1 + zeta * zeta_i);
      dN_dzeta[i] = 0.25 * (1 - xi * xi) * (1 + eta * eta_i) * zeta_i;
    } else if (eta_i === 0) {
      dN_dxi[i] = 0.25 * xi_i * (1 - eta * eta) * (1 + zeta * zeta_i);
      dN_deta[i] = -0.5 * eta * (1 + xi * xi_i) * (1 + zeta * zeta_i);
      dN_dzeta[i] = 0.25 * (1 + xi * xi_i) * (1 - eta * eta) * zeta_i;
    } else {
      dN_dxi[i] = 0.25 * xi_i * (1 + eta * eta_i) * (1 - zeta * zeta);
      dN_deta[i] = 0.25 * (1 + xi * xi_i) * eta_i * (1 - zeta * zeta);
      dN_dzeta[i] = -0.5 * zeta * (1 + xi * xi_i) * (1 + eta * eta_i);
    }
  }

  return { dN_dxi, dN_deta, dN_dzeta };
}

const GP = 1.0 / Math.sqrt(3.0);
const HEX20_GAUSS8_DERIVS = [];
for (const xi of [-GP, GP]) {
  for (const eta of [-GP, GP]) {
    for (const zeta of [-GP, GP]) {
      HEX20_GAUSS8_DERIVS.push(evalHex20ShapeDerivatives(xi, eta, zeta));
    }
  }
}
const HEX20_CENTER_DERIVS = evalHex20ShapeDerivatives(0, 0, 0);

const _dNdxScratch = new Float64Array(20);
const _dNdyScratch = new Float64Array(20);
const _dNdzScratch = new Float64Array(20);

class ElementHEX20 {
  /**
   * @param {number} id - Element ID
   * @param {number[]} nodeIds - 20 node indices [0..19]
   * @param {Array<{x: number, y: number, z: number}>} nodes - Coordinates of 20 nodes
   * @param {number} E - Young's modulus (Pa)
   * @param {number} nu - Poisson's ratio
   */
  constructor(id, nodeIds, nodes, E, nu) {
    this.id = id;
    this.nodeIds = nodeIds;
    this.nodes = nodes; // Array of 20 nodes
    this.E = E;
    this.nu = nu;
    this.D = this._computeConstitutiveMatrix(E, nu);
    this.volume = this._computeVolume();
  }

  static get NATURAL_COORDS() {
    return HEX20_NATURAL_COORDS;
  }

  _computeConstitutiveMatrix(E, nu) {
    const factor = E / ((1.0 + nu) * (1.0 - 2.0 * nu));
    const d11 = factor * (1.0 - nu);
    const d12 = factor * nu;
    const d44 = factor * (0.5 - nu);

    const D = new Float64Array(36);
    D[0] = d11; D[1] = d12; D[2] = d12;
    D[6] = d12; D[7] = d11; D[8] = d12;
    D[12] = d12; D[13] = d12; D[14] = d11;
    D[21] = d44;
    D[28] = d44;
    D[35] = d44;
    return D;
  }

  /**
   * Evaluates shape function derivatives dN/dxi, dN/deta, dN/dzeta at (xi, eta, zeta)
   */
  _evalShapeDerivatives(xi, eta, zeta) {
    return evalHex20ShapeDerivatives(xi, eta, zeta);
  }

  _computeJacobian(dN_dxi, dN_deta, dN_dzeta) {
    let J11 = 0, J12 = 0, J13 = 0;
    let J21 = 0, J22 = 0, J23 = 0;
    let J31 = 0, J32 = 0, J33 = 0;
    const nodes = this.nodes;

    for (let i = 0; i < 20; i++) {
      const node = nodes[i];
      const x = node.x;
      const y = node.y;
      const z = node.z;
      const dxi = dN_dxi[i];
      const deta = dN_deta[i];
      const dzeta = dN_dzeta[i];
      J11 += dxi * x;   J12 += dxi * y;   J13 += dxi * z;
      J21 += deta * x;  J22 += deta * y;  J23 += deta * z;
      J31 += dzeta * x; J32 += dzeta * y; J33 += dzeta * z;
    }

    const detJ = J11 * (J22 * J33 - J23 * J32)
               - J12 * (J21 * J33 - J23 * J31)
               + J13 * (J21 * J32 - J22 * J31);

    const invDet = 1.0 / (detJ || 1e-12);

    const invJ11 = (J22 * J33 - J23 * J32) * invDet;
    const invJ12 = (J13 * J32 - J12 * J33) * invDet;
    const invJ13 = (J12 * J23 - J13 * J22) * invDet;

    const invJ21 = (J23 * J31 - J21 * J33) * invDet;
    const invJ22 = (J11 * J33 - J13 * J31) * invDet;
    const invJ23 = (J13 * J21 - J11 * J23) * invDet;

    const invJ31 = (J21 * J32 - J22 * J31) * invDet;
    const invJ32 = (J12 * J31 - J11 * J32) * invDet;
    const invJ33 = (J11 * J22 - J12 * J21) * invDet;

    return {
      detJ,
      invJ: [
        [invJ11, invJ12, invJ13],
        [invJ21, invJ22, invJ23],
        [invJ31, invJ32, invJ33]
      ]
    };
  }

  _computeVolume() {
    let vol = 0.0;
    const nodes = this.nodes;
    for (let g = 0; g < 8; g++) {
      const { dN_dxi, dN_deta, dN_dzeta } = HEX20_GAUSS8_DERIVS[g];
      let J11 = 0, J12 = 0, J13 = 0;
      let J21 = 0, J22 = 0, J23 = 0;
      let J31 = 0, J32 = 0, J33 = 0;
      for (let i = 0; i < 20; i++) {
        const node = nodes[i];
        const x = node.x;
        const y = node.y;
        const z = node.z;
        const dxi = dN_dxi[i];
        const deta = dN_deta[i];
        const dzeta = dN_dzeta[i];
        J11 += dxi * x;   J12 += dxi * y;   J13 += dxi * z;
        J21 += deta * x;  J22 += deta * y;  J23 += deta * z;
        J31 += dzeta * x; J32 += dzeta * y; J33 += dzeta * z;
      }
      const detJ = J11 * (J22 * J33 - J23 * J32)
                 - J12 * (J21 * J33 - J23 * J31)
                 + J13 * (J21 * J32 - J22 * J31);
      vol += Math.abs(detJ);
    }
    return vol;
  }

  /**
   * Computes the 60x60 element stiffness matrix Ke
   * @returns {Float64Array} Length 3600 (60x60)
   */
  computeStiffnessMatrix() {
    const Ke = new Float64Array(3600);
    const D = this.D;
    const d11 = D[0];
    const d12 = D[1];
    const d44 = D[21];
    const nodes = this.nodes;
    const dNdx = _dNdxScratch;
    const dNdy = _dNdyScratch;
    const dNdz = _dNdzScratch;

    for (let g = 0; g < 8; g++) {
      const { dN_dxi, dN_deta, dN_dzeta } = HEX20_GAUSS8_DERIVS[g];
      let J11 = 0, J12 = 0, J13 = 0;
      let J21 = 0, J22 = 0, J23 = 0;
      let J31 = 0, J32 = 0, J33 = 0;
      for (let i = 0; i < 20; i++) {
        const node = nodes[i];
        const x = node.x;
        const y = node.y;
        const z = node.z;
        const dxi = dN_dxi[i];
        const deta = dN_deta[i];
        const dzeta = dN_dzeta[i];
        J11 += dxi * x;   J12 += dxi * y;   J13 += dxi * z;
        J21 += deta * x;  J22 += deta * y;  J23 += deta * z;
        J31 += dzeta * x; J32 += dzeta * y; J33 += dzeta * z;
      }
      const detJ = J11 * (J22 * J33 - J23 * J32)
                 - J12 * (J21 * J33 - J23 * J31)
                 + J13 * (J21 * J32 - J22 * J31);
      if (!(detJ > 0)) {
        // An inverted/folded mapping is not skippable: dropping the Gauss point
        // silently produced a wrong (under-integrated) stiffness matrix.
        // `!(detJ > 0)` also catches NaN Jacobians (non-finite node coords).
        throw new Error(`HEX20 inverted Jacobian at Gauss point ${g} (element id ${this.id}, detJ=${detJ}).`);
      }

      const invDet = 1.0 / detJ;
      const iJ00 = (J22 * J33 - J23 * J32) * invDet;
      const iJ01 = (J13 * J32 - J12 * J33) * invDet;
      const iJ02 = (J12 * J23 - J13 * J22) * invDet;
      const iJ10 = (J23 * J31 - J21 * J33) * invDet;
      const iJ11 = (J11 * J33 - J13 * J31) * invDet;
      const iJ12 = (J13 * J21 - J11 * J23) * invDet;
      const iJ20 = (J21 * J32 - J22 * J31) * invDet;
      const iJ21 = (J12 * J31 - J11 * J32) * invDet;
      const iJ22 = (J11 * J22 - J12 * J21) * invDet;

      for (let i = 0; i < 20; i++) {
        const dxi = dN_dxi[i];
        const deta = dN_deta[i];
        const dzeta = dN_dzeta[i];
        dNdx[i] = iJ00 * dxi + iJ01 * deta + iJ02 * dzeta;
        dNdy[i] = iJ10 * dxi + iJ11 * deta + iJ12 * dzeta;
        dNdz[i] = iJ20 * dxi + iJ21 * deta + iJ22 * dzeta;
      }

      const dV = detJ;
      for (let a = 0; a < 20; a++) {
        const ax = dNdx[a];
        const ay = dNdy[a];
        const az = dNdz[a];
        const r0 = a * 180; // (a * 3) * 60
        const r1 = r0 + 60;
        const r2 = r0 + 120;
        for (let b = a; b < 20; b++) {
          const bx = dNdx[b];
          const by = dNdy[b];
          const bz = dNdz[b];
          const c0 = b * 3;
          Ke[r0 + c0] += (d11 * ax * bx + d44 * (ay * by + az * bz)) * dV;
          Ke[r0 + c0 + 1] += (d12 * ax * by + d44 * ay * bx) * dV;
          Ke[r0 + c0 + 2] += (d12 * ax * bz + d44 * az * bx) * dV;

          Ke[r1 + c0] += (d12 * ay * bx + d44 * ax * by) * dV;
          Ke[r1 + c0 + 1] += (d11 * ay * by + d44 * (ax * bx + az * bz)) * dV;
          Ke[r1 + c0 + 2] += (d12 * ay * bz + d44 * az * by) * dV;

          Ke[r2 + c0] += (d12 * az * bx + d44 * ax * bz) * dV;
          Ke[r2 + c0 + 1] += (d12 * az * by + d44 * ay * bz) * dV;
          Ke[r2 + c0 + 2] += (d11 * az * bz + d44 * (ax * bx + ay * by)) * dV;
        }
      }
    }

    // Mirror strict upper-triangle entries to lower triangle
    for (let i = 0; i < 60; i++) {
      const i60 = i * 60;
      for (let j = i + 1; j < 60; j++) {
        Ke[j * 60 + i] = Ke[i60 + j];
      }
    }

    return Ke;
  }

  /**
   * Computes element centroid Cauchy stress and von Mises equivalent stress
   * @param {Float64Array} uElem - 60 element nodal displacements
   * @returns {{ vonMises: number, sxx: number, syy: number, szz: number, syz: number, sxz: number, sxy: number }}
   */
  computeStress(uElem) {
    const { dN_dxi, dN_deta, dN_dzeta } = HEX20_CENTER_DERIVS;
    const { detJ, invJ } = this._computeJacobian(dN_dxi, dN_deta, dN_dzeta);
    if (!(detJ > 0)) {
      // Fail closed like computeStiffnessMatrix: an inverted/degenerate element
      // has no meaningful stress recovery (previously the detJ||1e-12 fallback
      // in _computeJacobian silently produced finite-looking stresses).
      // _computeJacobian itself still returns detJ for callers that probe it.
      throw new Error(`HEX20 inverted Jacobian at element centroid (element id ${this.id}, detJ=${detJ}).`);
    }

    let exx = 0, eyy = 0, ezz = 0, eyz = 0, exz = 0, exy = 0;
    const iJ0 = invJ[0], iJ1 = invJ[1], iJ2 = invJ[2];
    for (let i = 0; i < 20; i++) {
      const dxi = dN_dxi[i];
      const deta = dN_deta[i];
      const dzeta = dN_dzeta[i];
      const gx = iJ0[0] * dxi + iJ0[1] * deta + iJ0[2] * dzeta;
      const gy = iJ1[0] * dxi + iJ1[1] * deta + iJ1[2] * dzeta;
      const gz = iJ2[0] * dxi + iJ2[1] * deta + iJ2[2] * dzeta;
      const u = uElem[i * 3 + 0];
      const v = uElem[i * 3 + 1];
      const w = uElem[i * 3 + 2];

      exx += gx * u;
      eyy += gy * v;
      ezz += gz * w;
      eyz += gz * v + gy * w;
      exz += gz * u + gx * w;
      exy += gy * u + gx * v;
    }

    const D = this.D;
    const s = [
      D[0] * exx + D[1] * eyy + D[2] * ezz,
      D[6] * exx + D[7] * eyy + D[8] * ezz,
      D[12] * exx + D[13] * eyy + D[14] * ezz,
      D[21] * eyz,
      D[28] * exz,
      D[35] * exy
    ];

    const sxx = s[0], syy = s[1], szz = s[2], syz = s[3], sxz = s[4], sxy = s[5];
    const vm = Math.sqrt(
      0.5 * ((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2 + 6 * (syz ** 2 + sxz ** 2 + sxy ** 2))
    );

    return {
      vonMises: vm,
      sxx, syy, szz, syz, sxz, sxy
    };
  }
}

module.exports = { ElementHEX20 };
