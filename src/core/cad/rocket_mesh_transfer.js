'use strict';

// Transfer format for the generated rocket viewport mesh. Keep this deliberately
// limited to BufferGeometry, local transforms, materials, and plain userData.
const MAX_ROCKET_MESH_BYTES = 16 * 1024 * 1024;
const MAX_ROCKET_MESH_NODES = 256;

function serializeRocketThreeGroup(root) {
  let byteCount = 0;
  let nodeCount = 0;
  const copyAttribute = (attribute) => {
    if (!attribute || !attribute.array || !ArrayBuffer.isView(attribute.array)) return null;
    byteCount += attribute.array.byteLength;
    if (byteCount > MAX_ROCKET_MESH_BYTES) throw new RangeError('Rocket mesh payload exceeds 16 MiB.');
    return {
      array: attribute.array,
      itemSize: attribute.itemSize,
      normalized: Boolean(attribute.normalized),
      kind: (attribute.array.constructor && attribute.array.constructor.name) || ''
    };
  };
  const serializeNode = (node) => {
    if (++nodeCount > MAX_ROCKET_MESH_NODES) throw new RangeError('Rocket mesh has too many scene nodes.');
    const geometry = node.geometry
      ? {
          attributes: Object.fromEntries(
            Object.entries(node.geometry.attributes || {}).map(([name, attribute]) => [name, copyAttribute(attribute)])
          ),
          index: copyAttribute(node.geometry.index)
        }
      : null;
    const materials = (Array.isArray(node.material) ? node.material : node.material ? [node.material] : []).map(
      (mat) => ({
        type: mat.type,
        name: mat.name,
        color: mat.color && typeof mat.color.getHex === 'function' ? mat.color.getHex() : undefined,
        metalness: mat.metalness,
        roughness: mat.roughness,
        transparent: mat.transparent,
        opacity: mat.opacity,
        side: mat.side,
        vertexColors: mat.vertexColors
      })
    );
    return {
      type: node.isMesh ? 'mesh' : 'group',
      name: node.name || '',
      position: node.position ? node.position.toArray() : [0, 0, 0],
      rotation: node.rotation
        ? [node.rotation.x, node.rotation.y, node.rotation.z, node.rotation.order]
        : [0, 0, 0, 'XYZ'],
      scale: node.scale ? node.scale.toArray() : [1, 1, 1],
      userData: node.userData && typeof node.userData === 'object' ? node.userData : {},
      geometry,
      materials,
      children: (node.children || []).map(serializeNode)
    };
  };
  const tree = serializeNode(root);
  return { tree, byteCount, nodeCount };
}

// Attribute arrays arrive as TypedArrays over Electron structured clone but
// as plain objects ({0:..,1:..}) or arrays after a JSON round-trip (web
// bridge). Coerce every form back to a real TypedArray before handing it
// to THREE.BufferAttribute, or WebGLAttributes rejects the buffer.
function coerceAttributeArray(raw, kind) {
  if (!raw) return null;
  let arr = null;
  if (ArrayBuffer.isView(raw)) {
    arr = raw;
  } else if (Array.isArray(raw)) {
    arr = Float32Array.from(raw, Number);
  } else if (typeof raw === 'object') {
    const keys = Object.keys(raw)
      .filter((key) => /^\d+$/.test(key))
      .sort((a, b) => Number(a) - Number(b));
    if (!keys.length) return null;
    arr = Float32Array.from(keys, (key) => Number(raw[key]));
  }
  if (!arr) return null;
  const ctor = kind && typeof globalThis[kind] === 'function' ? globalThis[kind] : null;
  if (ctor && !(arr instanceof ctor)) {
    try {
      return ctor.from(arr);
    } catch {
      return arr;
    }
  }
  return arr;
}

function hydrateRocketThreeGroup(THREE, payload) {
  if (!THREE || !payload || !payload.tree)
    throw new TypeError('A Three.js runtime and rocket mesh payload are required.');
  if (payload.byteCount > MAX_ROCKET_MESH_BYTES || payload.nodeCount > MAX_ROCKET_MESH_NODES) {
    throw new RangeError('Rocket mesh payload exceeds its transfer bounds.');
  }
  const buildNode = (spec) => {
    const node = spec.type === 'mesh' ? new THREE.Mesh() : new THREE.Group();
    node.name = spec.name || '';
    node.position.fromArray(spec.position || [0, 0, 0]);
    const rotation = spec.rotation || [0, 0, 0, 'XYZ'];
    node.rotation.set(rotation[0], rotation[1], rotation[2], rotation[3] || 'XYZ');
    node.scale.fromArray(spec.scale || [1, 1, 1]);
    node.userData = spec.userData || {};
    if (spec.geometry) {
      const geometry = new THREE.BufferGeometry();
      for (const [name, item] of Object.entries(spec.geometry.attributes || {})) {
        if (!item) continue;
        const arr = coerceAttributeArray(item.array, item.kind);
        if (!arr) continue;
        geometry.setAttribute(name, new THREE.BufferAttribute(arr, item.itemSize, item.normalized));
      }
      if (spec.geometry.index) {
        const index = spec.geometry.index;
        const indexArr = coerceAttributeArray(index.array, index.kind);
        if (indexArr) {
          geometry.setIndex(new THREE.BufferAttribute(indexArr, index.itemSize, index.normalized));
        }
      }
      node.geometry = geometry;
    }
    const materials = (spec.materials || []).map((item) => {
      const mat = new THREE.MeshStandardMaterial({
        color: item.color,
        metalness: item.metalness,
        roughness: item.roughness,
        transparent: item.transparent,
        opacity: item.opacity,
        side: item.side,
        vertexColors: item.vertexColors
      });
      mat.name = item.name || '';
      return mat;
    });
    if (materials.length) node.material = materials.length === 1 ? materials[0] : materials;
    for (const child of spec.children || []) node.add(buildNode(child));
    return node;
  };
  return buildNode(payload.tree);
}

const rocketMeshTransfer = {
  MAX_ROCKET_MESH_BYTES,
  MAX_ROCKET_MESH_NODES,
  serializeRocketThreeGroup,
  hydrateRocketThreeGroup
};
if (typeof module !== 'undefined' && module.exports) module.exports = rocketMeshTransfer;
if (typeof window !== 'undefined') window.OmniRocketMeshTransfer = rocketMeshTransfer;
