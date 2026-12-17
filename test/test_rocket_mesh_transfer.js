'use strict';

const assert = require('node:assert/strict');
let THREE = null;
const {
  MAX_ROCKET_MESH_BYTES,
  serializeRocketThreeGroup,
  hydrateRocketThreeGroup
} = require('../src/core/cad/rocket_mesh_transfer');
const { generateRocketEngineMesh } = require('../src/main/ipc/cad_ipc');
const { NasaSpaceRocket3D } = require('../src/ui/nasa_space_rocket_3d');
const { capturePreloadRoutes } = require('./test_preload_compatibility');

function collectMeshes(root) {
  const meshes = [];
  root.traverse((node) => {
    if (node.isMesh) meshes.push(node);
  });
  return meshes;
}

async function run() {
  const threeMod = await import('three');
  THREE = threeMod && threeMod.default ? threeMod.default : threeMod;
  const preload = capturePreloadRoutes();
  await preload.exposed.omniEngAPI.generateRocketEngineMesh({ thrustN: 750000 });
  assert.deepEqual(preload.invocations[0], {
    channel: 'omni:generate-rocket-engine-mesh',
    payload: { thrustN: 750000 }
  });
  // FIP-09: the buildRocketCad preload entry routes to omni:build-rocket-cad.
  await preload.exposed.omniEngAPI.buildRocketCad({ thrustN: 750000 });
  assert.deepEqual(preload.invocations[1], {
    channel: 'omni:build-rocket-cad',
    payload: { thrustN: 750000 }
  });

  const payload = await generateRocketEngineMesh({
    propellant: 'methalox',
    pcBar: 120,
    thrustN: 750000,
    expansionRatio: 40
  });
  assert.equal(payload.success, true);
  assert.equal(payload.generator, 'rocket_cad_generator');
  assert.ok(payload.byteCount > 0 && payload.byteCount <= MAX_ROCKET_MESH_BYTES);
  assert.ok(payload.nodeCount > 0 && payload.nodeCount <= 256);

  const hydrated = hydrateRocketThreeGroup(THREE, payload);
  const meshes = collectMeshes(hydrated);
  assert.ok(meshes.length > 10, 'generated scene contains the actual generator mesh set');
  const liner = meshes.find((mesh) => mesh.userData.partNumber === 'MCC-CHAMBER-01');
  assert.ok(liner, 'liner engineering metadata survives transfer');
  assert.ok(liner.geometry.getAttribute('position').count > 1000);
  assert.ok(liner.geometry.index.count > 1000);
  assert.equal(liner.material.name, 'GRCop84_Liner');

  const priorWindow = globalThis.window;
  let legacyBridgeCalled = false;
  globalThis.window = {
    OmniRocketMeshTransfer: require('../src/core/cad/rocket_mesh_transfer'),
    omniEngAPI: {
      // FIP-09 preferred name: the renderer must call buildRocketCad when
      // present and only fall back to generateRocketEngineMesh otherwise.
      buildRocketCad: async () => payload,
      generateRocketEngineMesh: async () => {
        legacyBridgeCalled = true;
        throw new Error('legacy bridge must not be called when buildRocketCad exists');
      }
    }
  };
  try {
    const group = new THREE.Group();
    const result = await new NasaSpaceRocket3D().buildAssemblyAsync('engine_macro', group);
    assert.equal(result.generator, 'rocket_cad_generator');
    assert.equal(result.isIllustrativeFallback, false);
    assert.equal(legacyBridgeCalled, false, 'renderer must prefer buildRocketCad over the legacy name');
    assert.ok(result.partsList.length > 5);
    assert.ok(group.children.length > 0);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }

  // FIP-09 fallback labelling: with no bridge and no local CAD module (the
  // sandboxed-renderer condition), the sync path must produce explicitly
  // illustrative primitives — no engineering-part metadata or part numbers.
  const sandboxViz = new NasaSpaceRocket3D();
  sandboxViz._rocketCadGenerator = null; // resolved-null cache, as in a sandbox with no require() path
  const priorWindow2 = globalThis.window;
  globalThis.window = {};
  try {
    const fallbackGroup = new THREE.Group();
    const fallback = await sandboxViz.buildAssemblyAsync('engine_macro', fallbackGroup);
    assert.equal(fallback.isIllustrativeFallback, true);
    assert.equal(fallback.generator, 'illustrative_fallback');
    assert.equal(fallbackGroup.userData.isEngineeringPart, false);
    assert.equal(fallbackGroup.userData.isIllustrativeFallback, true);
    let fallbackLeafMeshes = 0;
    fallbackGroup.traverse((node) => {
      if (node.isMesh) {
        fallbackLeafMeshes++;
        assert.equal(node.userData.isEngineeringPart, false, `fallback mesh ${node.name} must not claim engineering-part status`);
        assert.notEqual(node.userData.partNumber, 'MCC-CHAMBER-01', 'fallback primitives must not carry chamber part numbers');
      }
    });
    assert.ok(fallbackLeafMeshes > 0, 'fallback must still render illustrative primitives');
    for (const part of fallback.partsList) {
      assert.equal(part.isEngineeringPart, false, 'fallback partsList must not claim engineering-part status');
    }
  } finally {
    if (priorWindow2 === undefined) delete globalThis.window;
    else globalThis.window = priorWindow2;
  }

  const synthetic = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2]);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x123456 }));
  mesh.name = 'regression-mesh';
  mesh.position.set(2, 3, 4);
  mesh.userData = { partNumber: 'TEST-1', isEngineeringPart: true };
  synthetic.add(mesh);
  const roundTrip = serializeRocketThreeGroup(synthetic);
  const restored = hydrateRocketThreeGroup(THREE, roundTrip);
  assert.deepEqual(restored.children[0].position.toArray(), [2, 3, 4]);
  assert.deepEqual(restored.children[0].userData, mesh.userData);
  assert.equal(restored.children[0].geometry.getAttribute('position').count, 3);

  console.log(`✓ Rocket IPC mesh round trip: ${meshes.length} meshes, ${payload.byteCount} attribute bytes`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
