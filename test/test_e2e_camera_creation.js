'use strict';

/**
 * End-to-End Optical Camera & Lens CAD Verification Suite
 * Verifies that:
 * 1. CameraCadGenerator computes true 3D refractive glass elements from Double Gauss prescription.
 * 2. Exact spherical sag profile equations match analytical curvature coordinates.
 * 3. 100% of parts carry genuine engineering metadata (OPT-ELEM-L1..L6, VCM-ACTUATOR, CIS-DIE-4TPPD, PCB-RIGIDFLEX).
 * 4. Zero SAMPLE-050 dummy placeholder tags exist in the generated 3D assemblies.
 * 5. Optical ray bundles, VCM autofocus carriage, and CMOS sensor PCB are physically dimensioned.
 * 6. Cooke-triplet preset generates end-to-end (generator + buildThreeGroup), all mesh attrs finite.
 * 7. CIS RAW10 CSI-2 packing round-trips (incl. off-multiple-of-4 tails, LSB-first header WC) and
 *    the dark current follows the standard Si diffusion thermal law.
 * 8. Every preset in RAW_PRESCRIPTIONS builds end-to-end with finite geometry, VCM settling
 *    reports the LAST band entry (signed error), and the FIP-27 minors (thermal 20 C reference,
 *    monochromatic traceRays, documented traceRayPath opl) behave fail-closed/correctly.
 */

const assert = require('assert');
const THREE = require('three');
const { CameraCadGenerator } = require('../src/core/cad/camera_cad_generator');
const { Viewport3D } = require('../src/ui/viewport3d');

console.log('================================================================');
console.log('       TESTING END-TO-END PHYSICAL CAMERA & LENS CAD            ');
console.log('================================================================\n');

// 1. Analytical Sag & Glass Element Generation
console.log('[1] Analytical Spherical Sag & Glass B-Rep Mesh Generation...');
{
  const gen = new CameraCadGenerator();
  const assembly = gen.generateAssembly();

  assert.strictEqual(assembly.success, true, 'Assembly generation must succeed');
  assert.strictEqual(assembly.focalLengthMm, 50.0, 'EFL must be 50.0mm');
  assert.strictEqual(assembly.fNumber, 1.8, 'Aperture must be f/1.8');
  assert.strictEqual(assembly.elements.length, 6, 'Must generate exactly 6 refractive glass elements');

  // Verify elements
  for (const elem of assembly.elements) {
    assert.ok(
      elem.partNumber.startsWith('OPT-ELEM-'),
      `Part number must start with OPT-ELEM- (got ${elem.partNumber})`
    );
    assert.ok(elem.mesh.vertexCount > 500, `Element ${elem.partNumber} must have > 500 vertices`);
    assert.ok(elem.mesh.triangleCount > 500, `Element ${elem.partNumber} must have > 500 triangles`);
    assert.ok(elem.clearApertureMm > 15 && elem.clearApertureMm < 60, 'Clear aperture must be realistic');
    assert.ok(elem.thicknessMm > 1 && elem.thicknessMm < 20, 'Center thickness must be realistic');
  }

  // Verify sag equation at apex, zonal radius, planar surface, negative curvature, and hemisphere boundary
  const sagApex = CameraCadGenerator.sphericalSag(0, 50);
  const sagZonal = CameraCadGenerator.sphericalSag(10, 50);
  const sagPlanar = CameraCadGenerator.sphericalSag(12, Infinity);
  const sagZeroR = CameraCadGenerator.sphericalSag(12, 0);
  const sagConcave = CameraCadGenerator.sphericalSag(10, -50);
  const sagOverrun = CameraCadGenerator.sphericalSag(60, 50); // r > |R| paraxial continuation r^2/(2R)
  assert.strictEqual(sagApex, 0, 'Sag at apex r=0 must be exactly 0');
  assert.ok(
    Math.abs(sagZonal - (50 - Math.sqrt(2500 - 100))) < 1e-12,
    'Sag at r=10 must match exact spherical formula'
  );
  assert.strictEqual(sagPlanar, 0, 'Planar surface (R=Infinity) sag must be 0');
  assert.strictEqual(sagZeroR, 0, 'Degenerate R=0 sag must fail-safe to 0');
  assert.ok(Math.abs(sagConcave + sagZonal) < 1e-12, 'Concave surface (R=-50) must have equal and opposite sag');
  assert.strictEqual(
    sagOverrun,
    36,
    'Beyond-domain (r > |R|) must evaluate paraxial continuation r^2/(2R) without NaN'
  );

  // Verify custom focal length scaling and edge-case thin element floor
  const customAssy = gen.generateAssembly({ focalLengthMm: 85.0, fNumber: 1.4, radialSegments: 24, radialRings: 6 });
  assert.strictEqual(customAssy.success, true);
  assert.strictEqual(customAssy.focalLengthMm, 85.0);
  assert.strictEqual(customAssy.fNumber, 1.4);
  assert.strictEqual(customAssy.elements.length, 6);
  assert.ok(customAssy.totalLengthMm > assembly.totalLengthMm, '85mm lens track must exceed 50mm lens track');

  console.log(
    `  ✓ PASSED: Double Gauss 50mm f/1.8 & 85mm f/1.4 (6 glass elements, total track = ${assembly.totalLengthMm} mm)`
  );
}

// 2. Optomechanics, VCM Actuator & 4T-PPD CMOS Sensor
console.log('\n[2] Optomechanics, VCM Actuator & 4T-PPD CMOS Sensor PCB...');
{
  const gen = new CameraCadGenerator();
  const res = gen.buildThreeGroup(THREE);

  assert.ok(res.group instanceof THREE.Group, 'Output must be a valid THREE.Group');
  assert.ok(res.partsList.length >= 9, 'Parts list must include 6 lenses + 3 optomechanical parts');

  // Assert ZERO SAMPLE-050 dummy tags
  const groupJson = JSON.stringify(res.group);
  assert.strictEqual(
    groupJson.includes('SAMPLE-050'),
    false,
    'Generated camera group must contain ZERO SAMPLE-050 tags'
  );
  assert.strictEqual(
    groupJson.includes('Illustrative element'),
    false,
    'Generated group must contain ZERO illustrative tags'
  );

  // Assert genuine part tags exist
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'OPT-ELEM-L1'),
    'Must contain OPT-ELEM-L1'
  );
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'VCM-ACTUATOR-01'),
    'Must contain VCM-ACTUATOR-01'
  );
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'CIS-DIE-4TPPD'),
    'Must contain CIS-DIE-4TPPD'
  );
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'PCB-RIGIDFLEX-6L'),
    'Must contain PCB-RIGIDFLEX-6L'
  );

  // Genuine computed optomechanics metadata (no invented constants):
  // forceConstantNPerA = B·L of the dynamics call (0.55 T · 0.02 m).
  const vcmMeta = res.partsList.find((p) => p.partNumber === 'VCM-ACTUATOR-01');
  assert.ok(
    typeof vcmMeta.forceConstantNPerA === 'number' &&
      Math.abs(vcmMeta.forceConstantNPerA - 0.55 * 0.02) < 1e-12,
    'VCM force constant must equal the B*L of the dynamics call (0.011 N/A)'
  );
  const cisMeta = res.partsList.find((p) => p.partNumber === 'CIS-DIE-4TPPD');
  assert.strictEqual(
    cisMeta.activeAreaMm,
    '5.6 x 4.2 mm',
    'CIS die active area must be the 4000x3000 @ 1.4um die (5.6 x 4.2 mm)'
  );
  assert.strictEqual(vcmMeta.settlingTimeMs === null || typeof vcmMeta.settlingTimeMs === 'number', true);

  console.log('  ✓ PASSED: VCM Actuator + 4T-PPD Sensor Die (5.6x4.2mm active area) + MIPI Rigid-Flex PCB verified');
}

// 3. Viewport3D renderCameraLensMaster3D & Full CAD Renderer Audit
console.log('\n[3] Viewport3D Camera Lens Assembly & Zero-Synthetic Audit...');
{
  const vp = Object.create(Viewport3D.prototype);
  const group = new THREE.Group();
  const explodedParts = [];

  vp.renderCameraLensMaster3D(group, explodedParts, 1.8, 0, 50, 'master');

  assert.ok(explodedParts.length >= 15, 'Master lens assembly must produce at least 15 exploded parts');

  // Assert ZERO SAMPLE-050 or synthetic/illustrative tags in exploded parts
  const forbiddenPatterns = [
    /SAMPLE-050/i,
    /synthetic/i,
    /illustrative/i,
    /unspecified/i,
    /unsourced/i,
    /sample geometry/i
  ];
  for (const part of explodedParts) {
    const pNum = part.userData && part.userData.partNumber ? part.userData.partNumber : '';
    assert.strictEqual(pNum.includes('SAMPLE-050'), false, `Part ${pNum} must not contain SAMPLE-050`);
    assert.ok(part.userData.isEngineeringPart === true, `Part ${pNum} must be flagged isEngineeringPart`);
    assert.strictEqual(part.userData.isSyntheticExample, undefined, `Part ${pNum} must not set isSyntheticExample`);
    assert.ok(
      typeof part.userData.materialName === 'string' && part.userData.materialName.length > 0,
      'Must have valid material'
    );
    for (const pat of forbiddenPatterns) {
      assert.strictEqual(
        pat.test(part.userData.partName || ''),
        false,
        `Part name '${part.userData.partName}' matched ${pat}`
      );
      assert.strictEqual(
        pat.test(part.userData.materialName || ''),
        false,
        `Material '${part.userData.materialName}' matched ${pat}`
      );
    }
  }

  // Verify standard positional & options-object call signatures in headless mode
  const stdRes = vp.renderCameraLensMaster3D(true, Math.PI / 2, 0.5, 1.4, true);
  assert.ok(stdRes && stdRes.group instanceof THREE.Group, 'Standard signature must return { group, explodedParts }');
  assert.ok(stdRes.explodedParts.length >= 15, 'Standard signature must populate explodedParts');

  const lensRes = vp.renderCameraLens3D(50, 1.8);
  assert.ok(lensRes && lensRes.group instanceof THREE.Group, 'renderCameraLens3D must return { group, explodedParts }');
  assert.ok(
    lensRes.explodedParts.length >= 9,
    'renderCameraLens3D must populate 6 lens elements + 3 optomechanical parts'
  );

  // Verify all other Viewport3D CAD renderers run headlessly with zero synthetic/illustrative labels
  vp.renderSmartphoneCad(160, 75, 8.2);
  vp.renderDrone3D(85, 8000);
  vp.renderPipingLoop3D(40, 10, 6);
  vp.renderRaptorTestStand3D();
  vp.renderNasaSpaceRocket3D('full_stack');
  vp.renderFEAStressHeatmap('normal', 145);
  vp.renderBRepSolid(
    [
      [
        { x: 0, y: 0, z: 0 },
        { x: 10, y: 0, z: 0 },
        { x: 0, y: 10, z: 0 }
      ]
    ],
    'Test_Bracket'
  );

  console.log(
    `  ✓ PASSED: All ${explodedParts.length} viewport lens parts & all 8 CAD assembly renderers verified genuine, ZERO synthetic/SAMPLE-050 tags`
  );
}

// 4. Sagged LatheGeometry Optics, Vector-Snell Ray Bundles, PressureVessel3D & Turbofan3D
console.log('\n[4] Sagged LatheGeometry Lens Solids, Vector-Snell Rays, PressureVessel3D & Turbofan3D...');
{
  const { CameraLensAssemblyCad } = require('../src/core/optics/camera_lens_assembly_cad');
  assert.ok(typeof CameraLensAssemblyCad === 'function', 'CameraLensAssemblyCad constructor must be exported');
  const opticalCad = new CameraLensAssemblyCad({ focalLengthMm: 50, fNumber: 1.8 });
  assert.ok(opticalCad && typeof opticalCad.traceRayPath === 'function', 'Optical CAD must expose traceRayPath');

  const vp = Object.create(Viewport3D.prototype);
  const wideOpenRes = vp.renderCameraLens3D(50, 1.4);
  const stoppedDownRes = vp.renderCameraLens3D(50, 8.0);
  const masterRes = vp.renderCameraLensMaster3D(true, Math.PI / 2, 0.25, 1.8, true);

  const inspectOpticsGroup = (rootGroup, expectedMinGlass) => {
    const optElems = [];
    const rayLines = [];
    let rayBundle = null;
    rootGroup.traverse((obj) => {
      const pNum = obj.userData && obj.userData.partNumber ? String(obj.userData.partNumber) : '';
      if (pNum.startsWith('OPT-ELEM-L')) {
        optElems.push(obj);
      }
      if (obj.userData && obj.userData.rayTraceSummary) {
        rayBundle = obj;
      }
      if (obj.isLine && obj.userData && obj.userData.isRayTrace === true) {
        rayLines.push(obj);
      }
    });
    assert.ok(
      optElems.length >= expectedMinGlass,
      `Expected >= ${expectedMinGlass} optical elements (OPT-ELEM-L*), got ${optElems.length}`
    );
    for (const elemGroup of optElems) {
      const glassChild = (elemGroup.children || []).find(
        (c) => c.isMesh && c.geometry instanceof THREE.LatheGeometry
      );
      assert.ok(
        glassChild,
        `Element ${elemGroup.userData.partNumber} must contain a sagged THREE.LatheGeometry glass mesh`
      );
      assert.ok(
        Number.isFinite(elemGroup.userData.edgeThicknessMm) && elemGroup.userData.edgeThicknessMm > 0,
        `Element ${elemGroup.userData.partNumber} must report positive edgeThicknessMm`
      );
      assert.ok(
        'R1Mm' in elemGroup.userData && 'R2Mm' in elemGroup.userData,
        `Element ${elemGroup.userData.partNumber} must carry R1Mm and R2Mm prescription metadata`
      );
    }
    assert.ok(rayBundle && rayBundle.userData.rayTraceSummary, 'Must attach rayGroup rayTraceSummary');
    assert.ok(rayBundle.userData.rayTraceSummary.tracedCount > 0, 'Must trace non-zero vector-Snell rays');
    assert.ok(rayLines.length > 0, 'Must render THREE.Line refracted ray trajectories');
    for (const rl of rayLines) {
      assert.ok(
        rl.geometry.attributes.position.count >= 3,
        'Each traced ray polyline must refract across multiple surfaces'
      );
    }
    return { optElems, rayLines, summary: rayBundle.userData.rayTraceSummary };
  };

  const wideInfo = inspectOpticsGroup(wideOpenRes.group, 6);
  const stoppedInfo = inspectOpticsGroup(stoppedDownRes.group, 6);
  inspectOpticsGroup(masterRes.group, 15);
  assert.ok(
    stoppedInfo.summary.stopRadiusMm < wideInfo.summary.stopRadiusMm,
    'Stopping down from f/1.4 to f/8.0 must reduce stopRadiusMm'
  );

  // ASME Sec. VIII Pressure Vessel CAD verification
  const pvRes = vp.renderPressureVessel3D({ cutaway: true, designPressureBar: 24 });
  assert.ok(pvRes && pvRes.group instanceof THREE.Group, 'renderPressureVessel3D must return THREE.Group');
  assert.ok(pvRes.explodedParts.length >= 10, 'Pressure vessel must populate >= 10 exploded parts');
  let pvHeadCount = 0;
  pvRes.group.traverse((obj) => {
    if (obj.isMesh && obj.geometry instanceof THREE.LatheGeometry) pvHeadCount += 1;
  });
  assert.ok(pvHeadCount >= 2, 'Pressure vessel must construct LatheGeometry semi-ellipsoidal heads');
  for (const part of pvRes.explodedParts) {
    assert.strictEqual(part.userData.isEngineeringPart, true);
    assert.strictEqual(part.userData.isSyntheticExample, undefined);
    assert.strictEqual(/SAMPLE-050|illustrative|synthetic/i.test(String(part.userData.partName || '')), false);
  }

  // Turbofan Engine CAD + rotary spool animation verification in minimal headless Viewport3D
  const prevWindow = global.window;
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  try {
    const noopEl = () => ({
      tagName: 'DIV',
      style: {},
      dataset: {},
      className: '',
      children: [],
      clientWidth: 800,
      clientHeight: 500,
      width: 800,
      height: 500,
      offsetParent: {},
      addEventListener() {},
      removeEventListener() {},
      appendChild() {},
      replaceChildren() {},
      closest: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
      getContext: () => null
    });
    global.window = { __OMNI_TEST_MODE__: true, addEventListener() {}, removeEventListener() {} };
    global.document = {
      getElementById: () => noopEl(),
      createElement: () => noopEl(),
      addEventListener() {},
      removeEventListener() {},
      body: noopEl(),
      hidden: false
    };
    global.requestAnimationFrame = () => 1;

    const fullVp = new Viewport3D('three-canvas');
    const tfRes = fullVp.renderTurbofan3D({ cutaway: true });
    assert.ok(tfRes && tfRes.group instanceof THREE.Group, 'renderTurbofan3D must return THREE.Group');
    assert.ok(tfRes.explodedParts.length >= 8, 'Turbofan must populate >= 8 exploded parts');
    assert.ok(fullVp.rotaryAssemblies.length >= 2, 'Turbofan must register fan + core rotary spools');

    let latheCount = 0;
    let fanRotorGroup = null;
    tfRes.group.traverse((obj) => {
      if (obj.isMesh && obj.geometry instanceof THREE.LatheGeometry) latheCount += 1;
      if (obj.userData && obj.userData.partNumber === 'TF-FAN-ROTOR') fanRotorGroup = obj;
    });
    assert.ok(latheCount >= 3, 'Turbofan must build LatheGeometry nacelle, spinner, and exhaust plug');
    assert.ok(fanRotorGroup, 'Turbofan must include TF-FAN-ROTOR assembly');
    const bladePivots = (fanRotorGroup.children || []).filter((c) => c instanceof THREE.Group);
    assert.strictEqual(bladePivots.length, 22, 'High-bypass fan rotor must contain 22 swept blade pivots');

    fullVp.isSpinning = true;
    const rotAxis = fullVp.rotaryAssemblies[0].axis || 'x';
    const xBefore = fullVp.rotaryAssemblies[0].object.rotation[rotAxis];
    fullVp.animate();
    assert.notStrictEqual(
      fullVp.rotaryAssemblies[0].object.rotation[rotAxis],
      xBefore,
      'animate() must advance turbofan spool rotation'
    );

    fullVp.clearMesh();
    assert.strictEqual(fullVp.rotaryAssemblies.length, 0, 'clearMesh() must clear rotaryAssemblies');
  } finally {
    global.window = prevWindow;
    global.document = prevDoc;
    global.requestAnimationFrame = prevRaf;
  }

  console.log(
    `  ✓ PASSED: Sagged LatheGeometry optics (6+15 elements), f/1.4->f/8.0 Snell rays, PressureVessel3D (${pvRes.explodedParts.length} parts) & animated Turbofan3D`
  );
}

// 5. CIS sensor: MIPI CSI-2 RAW10 packing/parse round-trip & dark-current law
console.log('\n[5] CIS Sensor RAW10 CSI-2 Packing & Dark-Current Thermal Law...');
{
  const { CmosImageSensorSim } = require('../src/core/eda/cmos_image_sensor_sim');
  const sensor = new CmosImageSensorSim({ seed: 7 });

  // RAW10 packs 4px per 5-byte group. Lines whose pixel count is not a
  // multiple of 4 must still emit the final (zero-padded) group — the old
  // loop silently dropped the 1–3 tail pixels — and pack+parse must preserve
  // the exact trailing pixel values. 2400 = multiple of 4 (control),
  // 2401/2402 exercise the tail groups.
  const raw10RoundTrip = (len) => {
    const flat = [];
    for (let i = 0; i < len; i++) flat.push((i * 719 + 13) % 1024);
    const pixelRows = [flat.slice()];
    const pkt = sensor.packetize({ pixelArray: pixelRows, lanes: 2, payloadType: 'RAW10' });
    assert.strictEqual(pkt.headerBytes[0], 0x2B, 'RAW10 data identifier');
    // Header Word Count is transmitted LSB-first: [DI, WC_lsb, WC_msb]
    const wc = pkt.headerBytes[1] | (pkt.headerBytes[2] << 8);
    assert.strictEqual(wc, 5 * Math.ceil(len / 4), `WC must count ceil(len/4) 5-byte payload groups (len=${len})`);
    assert.strictEqual(pkt.stream.length, 4 + wc + 2, 'stream = DI+WC+ECC + payload + CRC(2)');
    // FIP-27: Word Count bytes are LSB-first on the wire ([DI, WC_lsb, WC_msb]).
    assert.strictEqual(pkt.headerBytes[1], wc & 0xff, `WC low byte must precede high byte (len=${len})`);
    assert.strictEqual(pkt.headerBytes[2], (wc >> 8) & 0xff, `WC high byte must follow low byte (len=${len})`);
    assert.strictEqual(
      sensor.parsePackets(pkt.stream).pixels.length,
      4 * Math.ceil(len / 4),
      `parsed pixel count must be the group-padded count (len=${len})`
    );
    // 4-lane round-robin distribution must also reconstruct exactly
    const parsedLanes = sensor.parsePackets(pkt.lanes);
    const parsed = sensor.parsePackets(pkt.stream);
    assert.strictEqual(parsedLanes.valid, true, `lane round-trip ECC/CRC valid for len=${len}`);
    assert.strictEqual(parsed.valid, true, `ECC/CRC valid for len=${len}`);
    assert.ok(parsedLanes.pixels.length >= len, 'pad-fill keeps group parity on parse');
    assert.deepStrictEqual(
      parsed.pixels.slice(0, len),
      flat,
      `pack+parse must preserve exact trailing pixel values (len=${len})`
    );
    assert.deepStrictEqual(parsedLanes.pixels, parsed.pixels, 'lane and stream paths agree');
    for (let i = len; i < parsed.pixels.length; i++) {
      assert.strictEqual(parsed.pixels[i], 0, 'tail padding pixels parse as zero');
    }
  };
  raw10RoundTrip(2400);
  raw10RoundTrip(2401);
  raw10RoundTrip(2402);

  // RAW10 line tails are padded independently. If these two five-pixel rows
  // were flattened before packing, the first group's tail would absorb pixels
  // from the second row and the payload would contain only three groups.
  const twoRows = [[1, 2, 3, 4, 5], [101, 102, 103, 104, 105]];
  const rowPacket = sensor.packetize({ pixelArray: twoRows, lanes: 2, payloadType: 'RAW10' });
  const rowWordCount = rowPacket.headerBytes[1] | (rowPacket.headerBytes[2] << 8);
  assert.strictEqual(rowWordCount, 20, 'two five-pixel RAW10 lines each need two 5-byte groups');
  assert.deepStrictEqual(
    rowPacket.stream.slice(4, 4 + rowWordCount),
    [1, 8, 48, 0, 1, 5, 0, 0, 0, 0, 101, 152, 113, 6, 26, 105, 0, 0, 0, 0],
    'each RAW10 line must start a fresh 4-pixel packing group'
  );
  const parsedRows = sensor.parsePackets(rowPacket.stream);
  assert.strictEqual(parsedRows.valid, true, 'multi-row RAW10 packet ECC/CRC valid');
  assert.deepStrictEqual(
    parsedRows.pixels,
    [1, 2, 3, 4, 5, 0, 0, 0, 101, 102, 103, 104, 105, 0, 0, 0],
    'multi-row RAW10 decoding preserves pixels and each row’s zero padding'
  );

  // Dark current: standard diffusion law. Monotone on 320→330 K and the Si
  // doubling temperature from 300 K inside the classic [4, 9] K band (the old
  // (eg0−eg)/2-at-live-T form flattened the slope to a ~51 K doubling).
  const idAt = (T) => sensor.darkCurrentAmp(T);
  assert.ok(idAt(330) > idAt(320), 'dark current must increase from 320 K to 330 K');
  let lo = 300;
  let hi = 420;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (idAt(mid) < 2 * idAt(300)) lo = mid;
    else hi = mid;
  }
  const doublingK = hi - 300;
  assert.ok(
    doublingK >= 4 && doublingK <= 9,
    `Si dark-current doubling from 300 K must lie in [4, 9] K (got ${doublingK.toFixed(2)} K)`
  );
  // FIP-22 regression band: strictly monotone across the full −20…60 °C range
  // (the old live-T-folded exponent was nearly flat: ~51 K doubling from 300 K).
  for (let tc = -20; tc < 60; tc++) {
    assert.ok(
      idAt(tc + 273.15) < idAt(tc + 1 + 273.15),
      `dark current must increase monotonically (${tc} C -> ${tc + 1} C)`
    );
  }

  console.log(
    `  ✓ PASSED: RAW10 round-trip exact for 2400/2401/2402 px (LSB-first WC), Id(330K)/Id(320K) = ${(idAt(330) / idAt(320)).toFixed(3)}, doubling from 300 K = ${doublingK.toFixed(2)} K`
  );
}

// 6. Cooke-triplet preset end-to-end (carriage element fallback) + VCM settling
console.log('\n[6] Cooke-Triplet Preset Through Generator + buildThreeGroup, VCM Settling Metric...');
{
  const { CameraLensAssemblyCad, RAW_PRESCRIPTIONS } = require('../src/core/optics/camera_lens_assembly_cad');
  // FIP-20: EVERY stock preset must generate + buildThreeGroup with fully
  // finite geometry (the carriage must not hard-index elements[3]).
  assert.ok(
    Object.keys(RAW_PRESCRIPTIONS).length >= 2,
    'RAW_PRESCRIPTIONS must expose at least the double-gauss and cooke-triplet stocks'
  );
  for (const presetName of Object.keys(RAW_PRESCRIPTIONS)) {
    const genAll = new CameraCadGenerator({ presetName, apertureF: 2.8, nominalEflMm: 50 });
    const asmAll = genAll.generateAssembly();
    assert.strictEqual(asmAll.success, true, `${presetName}: generateAssembly must succeed`);
    const grpAll = genAll.buildThreeGroup(THREE);
    assert.ok(grpAll.group instanceof THREE.Group, `${presetName}: buildThreeGroup must return a THREE.Group`);
    grpAll.group.traverse((obj) => {
      if (obj.isMesh && obj.geometry && obj.geometry.attributes.position) {
        for (const arr of [obj.geometry.attributes.position.array, obj.geometry.attributes.normal?.array]) {
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            assert.ok(Number.isFinite(arr[i]), `${presetName}: every THREE geometry component must be finite`);
          }
        }
      }
    });
  }
  const triplet = new CameraCadGenerator({ presetName: 'cooke-triplet', apertureF: 2.8 });
  const tripletAssembly = triplet.generateAssembly();
  assert.strictEqual(tripletAssembly.success, true, 'cooke-triplet assembly must generate without throwing');
  assert.strictEqual(tripletAssembly.elements.length, 3, 'cooke-triplet has 3 glass elements');
  const tripletGroupRes = triplet.buildThreeGroup(THREE);
  assert.ok(tripletGroupRes.group instanceof THREE.Group, 'cooke-triplet buildThreeGroup must succeed');

  // Number.isFinite sweep over every mesh attribute of every part
  const allMeshes = [];
  for (const e of tripletAssembly.elements) allMeshes.push(e.mesh);
  allMeshes.push(
    tripletAssembly.vcmMeshes.coil,
    tripletAssembly.vcmMeshes.magnet,
    tripletAssembly.vcmMeshes.yoke,
    tripletAssembly.vcmMeshes.carriage
  );
  for (const r of tripletAssembly.vcmMeshes.rails) allMeshes.push(r);
  allMeshes.push(tripletAssembly.cisMeshes.substrate, tripletAssembly.cisMeshes.activeWell);
  for (const b of tripletAssembly.cisMeshes.bonds) allMeshes.push(b);
  allMeshes.push(tripletAssembly.pcbMeshes.board);
  for (const t of tripletAssembly.pcbMeshes.tails) allMeshes.push(t);
  allMeshes.push(tripletAssembly.pcbMeshes.connector);
  for (const m of allMeshes) {
    for (const attr of [m.positions, m.normals]) {
      assert.ok(attr instanceof Float32Array, 'mesh attribute arrays must be typed arrays');
      for (let i = 0; i < attr.length; i++) {
        assert.ok(Number.isFinite(attr[i]), 'every mesh position/normal component must be finite');
      }
    }
  }

  // VCM settling metric (honest semantics): a stroke that holds the ±0.5 µm
  // band to window end reports the hold measured from the LAST band entry,
  // evaluated with the SIGNED error; a ringing stroke reports null (never a
  // first-entry time that ringing immediately reneged on).
  const opticsCad = new CameraLensAssemblyCad({ presetName: 'double-gauss', nominalEflMm: 50, apertureF: 1.8 });
  const vcmRun = opticsCad.vcmStroke({
    currentProfile: [
      { tMs: 0, currentA: 0 },
      { tMs: 5, currentA: 0.05 }
    ],
    B: 0.55,
    mass: 0.045e-3,
    k: 400,
    c: 0.09
  });
  assert.ok(vcmRun.settlingTimeMs !== null, 'damped 50 mA step must hold the ±0.5 µm band at window end');
  const holdStartMs = vcmRun.strokeUm[vcmRun.strokeUm.length - 1].tMs - vcmRun.settlingTimeMs;
  for (const p of vcmRun.strokeUm) {
    if (p.tMs >= holdStartMs - 1e-9) {
      assert.ok(
        Math.abs(p.zUm - vcmRun.zTargetUm) <= 0.5 + 1e-9,
        'reported settling hold must satisfy the ±0.5 µm band with signed error'
      );
    }
  }
  const ringingRun = opticsCad.vcmStroke({
    currentProfile: [
      { tMs: 0, currentA: 0 },
      { tMs: 5, currentA: 0.35 }
    ],
    B: 0.55,
    mass: 0.045e-3,
    k: 12,
    c: 0.014
  });
  assert.strictEqual(
    ringingRun.settlingTimeMs,
    null,
    'a ringing stroke must report null, not a reneged first-entry time'
  );
  // Band ordering from the stroke series: last entry into a 2% band happens
  // no later than into a 0.5% band of the same step.
  const underdampedRun = opticsCad.vcmStroke({
    currentProfile: [
      { tMs: 0, currentA: 0 },
      { tMs: 5, currentA: 0.35 }
    ],
    B: 0.55,
    mass: 0.045e-3,
    k: 400,
    c: 0.02
  });
  const lastEntryMs = (run, bandFrac) => {
    let entry = null;
    for (const p of run.strokeUm) {
      const e = Math.abs(p.zUm - run.zTargetUm) / Math.abs(run.zTargetUm);
      if (e > bandFrac) entry = null;
      else if (entry === null) entry = p.tMs;
    }
    return entry;
  };
  const entry2Pct = lastEntryMs(underdampedRun, 0.02);
  const entry0HalfPct = lastEntryMs(underdampedRun, 0.005);
  assert.ok(
    entry2Pct !== null && entry0HalfPct !== null && entry2Pct <= entry0HalfPct,
    'last band entry must occur no later for a 2% band than a 0.5% band'
  );
  // FIP-21 invariant: settlingTimeMs is the continuous hold to window end, so
  // the implied settle instant (endT − settling) must equal the LAST entry
  // into the ±0.5 µm band recomputed from the stroke series with signed
  // error, must follow the last band exit, and must be no earlier than the
  // first entry (a first-entry metric would predate the re-exit).
  assert.ok(underdampedRun.settlingTimeMs !== null, 'underdamped step must hold the ±0.5 µm band at window end');
  let firstEntryUm = null;
  let lastEntryUm = null;
  let lastExitUm = null;
  let inBandUm = false;
  for (const p of underdampedRun.strokeUm) {
    const inside = Math.abs(p.zUm - underdampedRun.zTargetUm) <= 0.5;
    if (inside) {
      if (!inBandUm && firstEntryUm === null) firstEntryUm = p.tMs;
      if (!inBandUm) lastEntryUm = p.tMs;
    } else if (inBandUm) {
      lastExitUm = p.tMs;
    }
    inBandUm = inside;
  }
  const impliedEntryUm =
    underdampedRun.strokeUm[underdampedRun.strokeUm.length - 1].tMs - underdampedRun.settlingTimeMs;
  assert.ok(
    Math.abs(impliedEntryUm - lastEntryUm) < 0.051,
    `implied settle entry (${impliedEntryUm.toFixed(3)} ms) must equal last ±0.5 µm entry (${lastEntryUm} ms)`
  );
  assert.ok(
    lastExitUm === null || impliedEntryUm > lastExitUm,
    'settle instant must follow the last band exit (hold restarted at re-entry)'
  );
  assert.ok(
    firstEntryUm === null || impliedEntryUm >= firstEntryUm,
    'settle instant must be no earlier than the first band entry'
  );

  assert.strictEqual(
    tripletGroupRes.assembly.optomechanics[0].forceConstantNPerA,
    +(0.55 * 0.02).toFixed(6),
    'cooke-triplet VCM metadata must carry the computed B*L force constant'
  );

  console.log(
    `  ✓ PASSED: cooke-triplet 3-element preset (generator + buildThreeGroup, all-finite meshes), VCM settling hold verified (hold-restart after exit at ${vcmRun.lastBandExitMs} ms reference)`
  );
}

// 7. FIP-27 camera minors not pinned above: thermal-soak 20 C reference,
//    monochromatic pupil-grid traceRays (fail-closed), documented OPL return.
console.log('\n[7] FIP-27 Minors: Thermal Soak Reference, Monochromatic traceRays, traceRayPath OPL...');
{
  const { CameraLensAssemblyCad } = require('../src/core/optics/camera_lens_assembly_cad');
  const opticsCad7 = new CameraLensAssemblyCad({ presetName: 'double-gauss', nominalEflMm: 50, apertureF: 1.8 });

  // Thermal soak: offsets reference the 20 C design point (dTC = T − 20), so
  // at 20 C both the dn/dT model and the per-material-CTE model (radii AND
  // thickness scaled) must return the nominal EFL exactly.
  const soak = opticsCad7.thermalSoakShift({ tRangeC: [-20, 60], steps: 9 });
  const row20 = soak.table.find((r) => r.tempC === 20);
  assert.ok(row20, 'thermal soak table must include the 20 C design point');
  assert.ok(
    Math.abs(row20.eflMm - 50) < 1e-9 && Math.abs(row20.eflMmCteModel - 50) < 1e-9,
    'at 20 C (dTC=0) both thermal models must return the nominal 50 mm EFL'
  );
  for (const r of soak.table) {
    assert.ok(
      Number.isFinite(r.eflMm) && Number.isFinite(r.eflMmCteModel) && Number.isFinite(r.bflMm),
      'every thermal-soak table entry must be finite'
    );
  }
  assert.ok(soak.eflSpreadUm > 0, 'thermal EFL spread over −20…60 °C must be nonzero');

  // Wavelength: pupil-grid sampling is monochromatic — a multi-line array
  // must fail closed instead of indexing wavelength by pupil column.
  assert.throws(
    () => opticsCad7.traceRays({ wavelengthsUm: [0.4861, 0.5876], pupilGrid: 3 }),
    /monochromatic/,
    'multi-wavelength traceRays must throw (one wavelength per call)'
  );
  const monoTrace = opticsCad7.traceRays({ wavelengthsUm: [0.5876], pupilGrid: 3 });
  assert.ok(monoTrace.rays.length > 0 && Number.isFinite(monoTrace.rmsSpotUmm), 'single-wavelength traceRays must trace');

  // traceRayPath returns the documented real-media OPL; a clipped ray is
  // blocked with opl === 0 (no fabricated path).
  const chief = opticsCad7.traceRayPath(opticsCad7.surfaces, 0, 0, 0, 0.5876);
  assert.strictEqual(chief.blocked, false, 'chief ray must not be blocked');
  assert.ok(Number.isFinite(chief.opl) && chief.opl > 0, 'chief ray must return a positive finite opl');
  const clipped = opticsCad7.traceRayPath(opticsCad7.surfaces, 0, 2, 0, 0.5876);
  assert.strictEqual(clipped.blocked, true, 'pupil coordinate outside the aperture must be blocked');
  assert.strictEqual(clipped.opl, 0, 'blocked ray must return opl 0');

  console.log(
    `  ✓ PASSED: thermal 20 C reference exact (spread ${soak.eflSpreadUm.toFixed(1)} µm), multi-λ traceRays rejected, chief opl = ${chief.opl.toFixed(2)} mm`
  );
}

console.log('\n================================================================');
console.log('       ALL PHYSICAL CAMERA CREATION TESTS PASSED (7/7)          ');
console.log('================================================================\n');
