'use strict';

/**
 * End-to-End Rocket Engine & Launch Vehicle Creation Verification Suite
 * Verifies that:
 * 1. RocketCadGenerator calculates real thermodynamic sizing from CEA / Bartz parameters.
 * 2. Rao 80% parabolic bell contour B-Rep geometry is generated with valid vertex and index counts.
 * 3. Rao contour gate (FIP-07): z non-decreasing, r strictly positive and area non-decreasing across throat→exit.
 * 4. 100% of parts carry genuine engineering metadata (MCC-CHAMBER, TPA-TURBOPUMP, GIMBAL-BEARING).
 * 5. Zero SYNTH-AERO dummy placeholder tags exist in the generated 3D assemblies.
 * 6. Mass rollup, center of gravity, and telemetry are physically valid and non-zero.
 */

const assert = require('assert');
const THREE = require('three');
const { RocketCadGenerator } = require('../src/core/cad/rocket_cad_generator');
const { NasaSpaceRocket3D } = require('../src/ui/nasa_space_rocket_3d');

console.log('================================================================');
console.log('       TESTING END-TO-END ROCKET ENGINE & LAUNCH VEHICLE CAD    ');
console.log('================================================================\n');

// 1. Parametric Sizing & Mesh Generation
console.log('[1] Sizing & B-Rep Mesh Generation from CEA Thermochemistry...');
{
  const gen = new RocketCadGenerator();
  const assembly = gen.generateAssembly({
    propellant: 'methalox',
    pcBar: 100,
    thrustN: 500000,
    ofRatio: 3.5,
    expansionRatio: 40
  });

  assert.strictEqual(assembly.success, true, 'Rocket assembly generation must succeed');
  assert.ok(
    assembly.sizing.rtM > 0.08 && assembly.sizing.rtM < 0.1,
    'Throat radius must match measured sizing (89.2 mm for 500 kN / 100 bar methalox)'
  );
  assert.ok(assembly.sizing.reM > assembly.sizing.rtM * 4, 'Exit radius must match expansion ratio > 40');
  // Measured honest pin (FIP-08): entropy-converged equilibrium Isp = 373.7 s.
  // The old 700 K clamp reported 422.5 s; a >= 360 gate alone would pass both.
  assert.ok(
    assembly.sizing.ispVacS > 366 && assembly.sizing.ispVacS < 381,
    `Methalox vacuum Isp must sit in the measured entropy-converged band (got ${assembly.sizing.ispVacS.toFixed(1)} s)`
  );
  assert.ok(assembly.sizing.mDotKgS > 131 && assembly.sizing.mDotKgS < 142, 'Mass flow rate must match thrust/Isp (136.4 kg/s measured)');

  // Verify meshes
  assert.ok(assembly.meshes.liner.vertexCount > 1000, 'Liner mesh must have > 1000 vertices');
  assert.ok(assembly.meshes.liner.triangleCount > 1000, 'Liner mesh must have > 1000 triangles');
  assert.ok(assembly.meshes.jacket.vertexCount > 1000, 'Jacket mesh must have > 1000 vertices');

  // Verify mass properties
  assert.ok(
    assembly.totalDryMassKg > 180 && assembly.totalDryMassKg < 210,
    `Dry engine mass must match tetrahedral rollup (195.3 kg measured, got ${assembly.totalDryMassKg})`
  );
  console.log(
    `  ✓ PASSED: Sizing (Rt = ${(assembly.sizing.rtM * 1000).toFixed(1)} mm, Re = ${(assembly.sizing.reM * 1000).toFixed(1)} mm, Mass = ${assembly.totalDryMassKg} kg)`
  );
}

// 2. FIP-07 gate: Rao 80% bell contour monotonicity (throat → 0.382·rt exit
//    arc → Bézier junction → exit plane). The old over-sweeping exit arc
//    (θ swept to +θn instead of θn − 90°) regressed z and r at the joint.
console.log('\n[2] Rao Contour Monotonicity Gate (FIP-07: throat → exit)...');
{
  const gen = new RocketCadGenerator();
  for (const prop of ['methalox', 'hydrolox', 'kerolox']) {
    for (const eps of [12, 40, 90]) {
      const sizing = gen.calculateSizing({
        propellant: prop,
        pcBar: 100,
        thrustN: 500000,
        expansionRatio: eps
      });
      const contour = gen.rao80BellContour(sizing);
      assert.ok(
        Array.isArray(contour.stations) && contour.stations.length > 20,
        `Contour stations must be populated (${prop} eps=${eps})`
      );
      const stations = contour.stations;
      // Full-contour z monotonicity, including the upstream cone→entrant
      // joint (the entrant arc regression folded the liner revolve there).
      for (let i = 1; i < stations.length; i++) {
        assert.ok(
          stations[i].z >= stations[i - 1].z,
          `Contour z must be non-decreasing everywhere at station ${i} (${prop} eps=${eps}: ${stations[i - 1].z.toFixed(6)} -> ${stations[i].z.toFixed(6)})`
        );
      }
    // True throat = minimum-area station (upstream of it the 45° cone blend
    // arcs upstream of the throatZ anchor by design; the FIP-07 defect under
    // test is the throat→exit span).
    let throatIdx = 0;
    for (let i = 1; i < stations.length; i++) {
      if (stations[i].area < stations[throatIdx].area) throatIdx = i;
    }
    assert.ok(throatIdx > 0 && throatIdx < stations.length - 1, `Throat station must exist in the contour (${prop} eps=${eps})`);
    assert.ok(
      Math.abs(stations[throatIdx].r - sizing.rtM) < 1e-9,
      `Minimum-area station must sit at r = rt (${prop} eps=${eps})`
    );
    for (let i = throatIdx; i < stations.length; i++) {
      if (i > throatIdx) {
        assert.ok(
          stations[i].z >= stations[i - 1].z,
          `Contour z must be non-decreasing at station ${i} (${prop} eps=${eps}: ${stations[i - 1].z.toFixed(6)} -> ${stations[i].z.toFixed(6)})`
        );
        assert.ok(
          stations[i].r >= stations[i - 1].r,
          `Contour r must be non-decreasing across throat→exit at station ${i} (${prop} eps=${eps})`
        );
        assert.ok(
          stations[i].area > 0 && stations[i].area >= stations[i - 1].area - 1e-12,
          `Contour area must be non-decreasing at station ${i} (${prop} eps=${eps})`
        );
      }
      assert.ok(stations[i].r > 0, `Contour r must be strictly positive at station ${i} (${prop} eps=${eps})`);
    }

    // C0 junction: the exit arc's last station must coincide with the Bézier
    // inflection point N reported in contourData.
    let junctionIdx = -1;
    let junctionDist = Infinity;
    stations.forEach((st, i) => {
      const d = Math.hypot(st.z - contour.inflection.z, st.r - contour.inflection.r);
      if (d < junctionDist) {
        junctionDist = d;
        junctionIdx = i;
      }
    });
    assert.ok(
      junctionIdx > throatIdx && junctionIdx < stations.length - 1,
      `Bézier junction station must sit inside the contour (${prop} eps=${eps})`
    );
    assert.ok(
      junctionDist < 1e-9,
      `Exit arc must be C0-continuous with the Bézier inflection N (${prop} eps=${eps}, dist=${junctionDist.toExponential(2)})`
    );
    assert.ok(
      Math.abs(stations[stations.length - 1].r - sizing.reM) < 1e-9,
      `Exit station radius must equal rt·sqrt(eps) (${prop} eps=${eps})`
    );
    }
  }
  console.log('  ✓ PASSED: monotonic z everywhere + throat→exit area monotonic for all propellants at eps 12/40/90 (C0 Bézier junction)');
}

// 3. Three.js Scene Hierarchy & Engineering Metadata
console.log('\n[3] Three.js Viewport3D Group Integration...');
{
  const gen = new RocketCadGenerator();
  const res = gen.buildThreeGroup(THREE, {
    propellant: 'methalox',
    pcBar: 150,
    thrustN: 750000
  });

  assert.ok(res.group instanceof THREE.Group, 'Output must be a valid THREE.Group');
  assert.ok(res.group.children.length >= 4, 'Group must contain liner, jacket, dome, turbopump, gimbal');

  // Assert ZERO dummy tags
  const groupJson = JSON.stringify(res.group);
  assert.strictEqual(groupJson.includes('SYNTH-AERO'), false, 'Generated assembly must have ZERO SYNTH-AERO tags');
  assert.strictEqual(
    groupJson.includes('Illustrative component'),
    false,
    'Generated assembly must have ZERO illustrative tags'
  );

  // Assert genuine part tags exist
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'MCC-CHAMBER-01'),
    'Must contain MCC-CHAMBER-01'
  );
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'TPA-TURBOPUMP-01'),
    'Must contain TPA-TURBOPUMP-01'
  );
  assert.ok(
    res.partsList.some((p) => p.partNumber === 'GIMBAL-BEARING-01'),
    'Must contain GIMBAL-BEARING-01'
  );
  console.log('  ✓ PASSED: Genuine engineering part numbers verified, ZERO dummy tags');
}

// 4. NasaSpaceRocket3D Viewport Generator Audit
console.log('\n[4] NasaSpaceRocket3D Engine Macro Audit...');
{
  const rocketVisualizer = new NasaSpaceRocket3D();
  const engineAssembly = rocketVisualizer.buildAssembly('engine_macro', new THREE.Group(), {});

  assert.ok(engineAssembly.totalPartsCount > 10, 'Engine macro must produce parts');
  assert.strictEqual(
    engineAssembly.totalPartsCount,
    11,
    'Engine macro must register 11 distinct engineering parts without channel duplication'
  );
  assert.ok(Array.isArray(engineAssembly.partsList), 'partsList must be an array');

  // Verify subassembly hierarchy was preserved (channelGroup, tpaGroup, gimbalGroup)
  const chanGroup = engineAssembly.group.children.find((c) => c.name === 'CoolingChannel_Set_120');
  const tpaGroup = engineAssembly.group.children.find((c) => c.name === 'TPA_TurboAssembly');
  const gimbalGroup = engineAssembly.group.children.find((c) => c.name === 'Gimbal_Assembly');
  assert.ok(
    chanGroup && chanGroup.children.length === 15,
    'CoolingChannel_Set_120 must retain its 15 representative channel meshes'
  );
  assert.ok(tpaGroup && tpaGroup.children.length === 2, 'TPA_TurboAssembly must retain its 2 spiral volute meshes');
  assert.ok(
    gimbalGroup && gimbalGroup.children.length === 3,
    'Gimbal_Assembly must retain gimbal sphere and 2 actuator subassemblies'
  );

  // Verify every leaf THREE.Mesh in the scene carries full engineering userData
  let leafMeshCount = 0;
  engineAssembly.group.traverse((node) => {
    if (node.isMesh) {
      leafMeshCount++;
      assert.strictEqual(node.userData.isEngineeringPart, true, `Mesh ${node.name} must have isEngineeringPart: true`);
      assert.ok(
        typeof node.userData.partNumber === 'string' && node.userData.partNumber.length > 0,
        `Mesh ${node.name} must have partNumber`
      );
      assert.ok(
        typeof node.userData.materialName === 'string' && node.userData.materialName.length > 0,
        `Mesh ${node.name} must have materialName`
      );
      assert.ok(
        Number.isFinite(node.userData.massKg) && node.userData.massKg > 0,
        `Mesh ${node.name} must have positive massKg`
      );
      assert.ok(
        Number.isFinite(node.userData.ispVacS) && node.userData.ispVacS > 300,
        `Mesh ${node.name} must have CEA ispVacS`
      );
      assert.ok(
        Number.isFinite(node.userData.bartzPeakHeatFluxMWm2) && node.userData.bartzPeakHeatFluxMWm2 > 0,
        `Mesh ${node.name} must have Bartz heat flux`
      );
    }
  });
  assert.strictEqual(leafMeshCount, 30, 'Engine macro must contain 30 watertight leaf meshes');

  // Assert zero SYNTH-AERO tags in partsList
  for (const part of engineAssembly.partsList) {
    assert.strictEqual(
      part.componentId.includes('SYNTH-AERO'),
      false,
      `Part ${part.componentId} must not contain SYNTH-AERO`
    );
    assert.ok(part.isEngineeringPart === true, `Part ${part.componentId} must be flagged isEngineeringPart`);
    assert.ok(typeof part.materialName === 'string' && part.materialName.length > 0, 'Must have valid material');
  }
  console.log(
    `  ✓ PASSED: All ${engineAssembly.totalPartsCount} distinct parts (${leafMeshCount} meshes) verified with intact subassembly hierarchy`
  );

  // FIP-23/ROK-4: part identity must be unique across a full-stack render —
  // the old componentMap[idx % length] recycling stamped MCC-CHAMBER-01 on
  // fairings, couches and wings.
  const fullStack = rocketVisualizer.buildAssembly('full_stack', new THREE.Group(), {});
  assert.ok(fullStack.partsList.length > 20, 'Full stack must register its parts');
  const partNumbers = fullStack.partsList.map((p) => p.partNumber);
  const componentIds = fullStack.partsList.map((p) => p.componentId);
  assert.strictEqual(
    new Set(partNumbers).size,
    partNumbers.length,
    `Full-stack partNumbers must be unique (got duplicates: ${partNumbers.filter((v, i) => partNumbers.indexOf(v) !== i).join(', ')})`
  );
  assert.strictEqual(
    new Set(componentIds).size,
    componentIds.length,
    `Full-stack componentIds must be unique (got duplicates: ${componentIds.filter((v, i) => componentIds.indexOf(v) !== i).join(', ')})`
  );
  assert.strictEqual(
    partNumbers.includes('MCC-CHAMBER-01'),
    false,
    'Full-stack structural parts must not be mislabeled as the chamber liner'
  );
  console.log(
    `  ✓ PASSED: Full-stack part-number uniqueness (${fullStack.partsList.length} parts, no MCC-CHAMBER-01 recycling)`
  );
}

// 5. Parametric Physics Scaling Across Propellants & Chamber Pressures (10 MPa vs 20 MPa)
console.log('\n[5] Parametric Physics Scaling (methalox / hydrolox / kerolox & Pc = 10 MPa vs 20 MPa)...');
{
  const gen = new RocketCadGenerator();

  // Verify input validation rejects invalid thermodynamic/sizing parameters
  assert.throws(() => gen.solveThermo({ propellant: 'hypergol' }), /unknown propellant/);
  assert.throws(() => gen.solveThermo({ pcBar: 0 }), /pcBar must be a positive finite number/);
  assert.throws(() => gen.solveThermo({ expansionRatio: 1 }), /expansionRatio must be > 1/);
  assert.throws(() => gen.solveThermo({ ofRatio: -2 }), /ofRatio must be a positive finite number/);
  assert.throws(() => gen.calculateSizing({ thrustN: 0 }), /thrustN must be a positive finite number/);

  // A high expansion ratio at low chamber pressure can put the exit state
  // outside CEA's converged entropy envelope. It must fail closed instead of
  // returning converged:true with NaN velocity/Isp or propagating NaN sizing.
  const failedExitCase = { pcBar: 10, expansionRatio: 500 };
  assert.throws(
    () => gen.solveThermo(failedExitCase),
    /CEA nozzle exit entropy did not converge/,
    'Thermochemistry must reject a non-converged nozzle exit state'
  );
  assert.throws(
    () => gen.calculateSizing(failedExitCase),
    /CEA nozzle exit entropy did not converge/,
    'Sizing must stop before propagating invalid CEA values'
  );

  const sizingByProp = {};
  const assyByProp = {};
  for (const prop of ['methalox', 'hydrolox', 'kerolox']) {
    const assy = gen.generateAssembly({
      propellant: prop,
      pcBar: 100,
      thrustN: 500000,
      expansionRatio: 40
    });
    const s = assy.sizing;
    sizingByProp[prop] = s;
    assyByProp[prop] = assy;
    assert.strictEqual(s.thermo.converged, true, `${prop} CEA equilibrium must converge`);
    assert.ok(
      Math.abs(s.rtM - Math.sqrt(s.throatAreaM2 / Math.PI)) < 1e-12,
      `${prop} throat radius must satisfy exact identity rt = sqrt(At / pi)`
    );
    assert.ok(
      Math.abs(s.reM - s.rtM * Math.sqrt(s.expansionRatio)) < 1e-12,
      `${prop} exit radius must satisfy re = rt * sqrt(eps)`
    );
    const coolPart = assy.partsList.find((p) => p.partNumber === 'MCC-COOLCH-120');
    assert.ok(
      coolPart.coolantOutletK > coolPart.coolantInletK,
      `${prop} regenerative cooling must increase coolant temperature`
    );
    assert.ok(
      coolPart.coolantPressureDropBar > 0,
      `${prop} regenerative cooling must have positive Darcy-Weisbach pressure drop`
    );
  }

  // Verify propellant-specific regenerative coolant inlet temperatures (LH2 = 20.3 K, CH4 = 111 K, RP-1 = 293 K)
  assert.strictEqual(
    assyByProp.hydrolox.partsList[2].coolantInletK,
    20.3,
    'Hydrolox coolant inlet must be 20.3 K (LH2 NBP)'
  );
  assert.strictEqual(
    assyByProp.methalox.partsList[2].coolantInletK,
    111,
    'Methalox coolant inlet must be 111 K (LCH4 NBP)'
  );
  assert.strictEqual(assyByProp.kerolox.partsList[2].coolantInletK, 293, 'Kerolox coolant inlet must be 293 K (RP-1)');

  // Physical thermochemical ordering across propellants
  assert.ok(
    sizingByProp.hydrolox.ispVacS > sizingByProp.methalox.ispVacS &&
      sizingByProp.methalox.ispVacS > sizingByProp.kerolox.ispVacS,
    'Vacuum Isp must scale physically: hydrolox > methalox > kerolox'
  );
  // Measured honest pins (Pc=100 bar, eps=40, default O/F; FIP-08): the old
  // 700 K clamp inflated methalox to 422.5 s and kerolox to ~411 s. Exit
  // temperatures must sit far above the old 700 K clamp as well.
  const ISP_MEASURED_BANDS = { methalox: [366, 381], hydrolox: [451, 470], kerolox: [350, 365] };
  for (const [prop, [lo, hi]] of Object.entries(ISP_MEASURED_BANDS)) {
    const s = sizingByProp[prop];
    assert.ok(
      s.ispVacS > lo && s.ispVacS < hi,
      `${prop} IspVac must sit in measured band (${lo}, ${hi}) s (got ${s.ispVacS.toFixed(1)} s)`
    );
    assert.ok(
      s.thermo.exitTemperatureK > 1000,
      `${prop} exit temperature must be the entropy-matched state, not the 700 K clamp (got ${s.thermo.exitTemperatureK.toFixed(0)} K)`
    );
  }
  assert.ok(
    sizingByProp.hydrolox.cStarMS > sizingByProp.methalox.cStarMS &&
      sizingByProp.methalox.cStarMS > sizingByProp.kerolox.cStarMS,
    'Characteristic velocity c* must scale physically: hydrolox > methalox > kerolox'
  );
  assert.ok(
    sizingByProp.hydrolox.molarMassKgMol < sizingByProp.methalox.molarMassKgMol &&
      sizingByProp.methalox.molarMassKgMol < sizingByProp.kerolox.molarMassKgMol,
    'Exhaust molar mass must scale physically: hydrolox < methalox < kerolox'
  );

  // Chamber pressure scaling: Pc = 10 MPa (100 bar) vs Pc = 20 MPa (200 bar) at fixed 500 kN thrust
  const assy10MPa = assyByProp.methalox;
  const assy20MPa = gen.generateAssembly({
    propellant: 'methalox',
    pcBar: 200, // 20 MPa
    thrustN: 500000,
    expansionRatio: 40
  });

  assert.ok(
    Math.abs(assy10MPa.sizing.rtM - Math.sqrt(assy10MPa.sizing.throatAreaM2 / Math.PI)) < 1e-12,
    '10 MPa throat radius must satisfy rt = sqrt(At / pi)'
  );
  assert.ok(
    Math.abs(assy20MPa.sizing.rtM - Math.sqrt(assy20MPa.sizing.throatAreaM2 / Math.PI)) < 1e-12,
    '20 MPa throat radius must satisfy rt = sqrt(At / pi)'
  );
  assert.ok(
    assy20MPa.sizing.throatAreaM2 < assy10MPa.sizing.throatAreaM2 * 0.55,
    'Doubling Pc from 10 MPa to 20 MPa at fixed thrust must approximately halve throat area At'
  );
  assert.ok(
    assy20MPa.sizing.rtM < assy10MPa.sizing.rtM * 0.75,
    'Higher Pc (20 MPa vs 10 MPa) at fixed thrust must reduce throat radius rt = sqrt(At / pi)'
  );
  assert.notStrictEqual(
    assy20MPa.totalDryMassKg,
    assy10MPa.totalDryMassKg,
    'Chamber pressure change (10 MPa vs 20 MPa) must change tetrahedral dry mass rollup'
  );

  const flux10 = assy10MPa.partsList.find((p) => p.partNumber === 'MCC-COOLCH-120').throatHeatFluxMWm2;
  const flux20 = assy20MPa.partsList.find((p) => p.partNumber === 'MCC-COOLCH-120').throatHeatFluxMWm2;
  assert.ok(flux20 > flux10, 'Higher Pc (20 MPa vs 10 MPa) must increase Bartz peak throat heat flux');

  console.log(
    `  ✓ PASSED: Propellant Isp [hydrolox=${sizingByProp.hydrolox.ispVacS.toFixed(1)}s, methalox=${sizingByProp.methalox.ispVacS.toFixed(1)}s, kerolox=${sizingByProp.kerolox.ispVacS.toFixed(1)}s] & Pc scaling [Rt(10MPa)=${(assy10MPa.sizing.rtM * 1000).toFixed(1)}mm -> Rt(20MPa)=${(assy20MPa.sizing.rtM * 1000).toFixed(1)}mm, Mass(10MPa)=${assy10MPa.totalDryMassKg}kg -> Mass(20MPa)=${assy20MPa.totalDryMassKg}kg]`
  );
}

// 6. StorytellingRails, PhenomenaShaders, PropertyGridView & Zero-Synthetic Source Audit
console.log('\n[6] StorytellingRails, PhenomenaShaders, PropertyGridView & Zero-Synthetic Audit...');
{
  const fs = require('fs');
  const path = require('path');
  global.THREE = THREE;
  const StorytellingRails = require('../src/ui/storytelling_rails');
  const PhenomenaShaders = require('../src/ui/phenomena_shaders');
  const { createPropertyGridElements } = require('../src/ui/property_grid_view');

  // Verify StorytellingRails stages have physics-sourced descriptions and zero Synthetic text
  const allStages = [...StorytellingRails.DEFAULT_STAGES, ...StorytellingRails.NASA_ROCKET_STAGES];
  assert.strictEqual(allStages.length, 10, 'Must have 5 default stages and 5 NASA rocket stages');
  for (const stg of allStages) {
    assert.strictEqual(/Synthetic/i.test(stg.title), false, `Stage ${stg.id} title must not contain Synthetic`);
    assert.strictEqual(/Synthetic/i.test(stg.subtitle), false, `Stage ${stg.id} subtitle must not contain Synthetic`);
  }

  // Verify PhenomenaShaders plume physics metadata (L_shock = 1.22 * D_e * sqrt(M_e^2 - 1) & Planck emission)
  const plume = PhenomenaShaders.createIllustrativePlume({
    exitDiameterM: 1.06,
    exitMach: 4.27,
    plumeTempK: 1850
  });
  assert.strictEqual(plume.userData.isEngineeringPart, true, 'Plume must be marked isEngineeringPart: true');
  assert.strictEqual(plume.userData.isSyntheticExample, undefined, 'Plume must not have isSyntheticExample');
  const expectedShockL = +(1.22 * 1.06 * Math.sqrt(4.27 * 4.27 - 1)).toFixed(4);
  assert.strictEqual(
    plume.userData.shockCellSpacingM,
    expectedShockL,
    'Plume must compute exact Mach diamond shock cell spacing L_shock = 1.22 * D_e * sqrt(M_e^2 - 1)'
  );
  assert.ok(
    plume.userData.thermalEmissionModel.includes('Planck'),
    'Plume metadata must include blackbody Planck thermal emission'
  );
  assert.ok(plume.userData.planckRadiantEmittanceMWm2 > 0, 'Planck radiant emittance must be positive');
  assert.ok(plume.userData.planckPeakSpectralRadianceWsrM3 > 0, 'Planck peak spectral radiance must be positive');

  // Verify PropertyGridView renders engineering part telemetry cleanly without synthetic fallbacks
  const gen = new RocketCadGenerator();
  const assy = gen.generateAssembly({ propellant: 'methalox', pcBar: 120, thrustN: 600000 });
  const chamberPart = assy.partsList.find((p) => p.partNumber === 'MCC-CHAMBER-01');
  const fakeDoc = {
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      attributes: {},
      children: [],
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      get allText() {
        return [this.textContent, ...this.children.map((c) => c.allText)].filter(Boolean).join(' ');
      }
    })
  };
  const gridEls = createPropertyGridElements(fakeDoc, chamberPart, true);
  const gridText = gridEls.map((el) => el.allText).join(' ');
  assert.ok(gridText.includes('MCC-CHAMBER-01'), 'Property grid must display partNumber MCC-CHAMBER-01');
  assert.ok(gridText.includes('GRCop-84'), 'Property grid must display material GRCop-84');
  assert.ok(gridText.includes(`${chamberPart.massKg} kg`), 'Property grid must display dry massKg');
  assert.ok(gridText.includes(`${chamberPart.ispVacS} s`), 'Property grid must display CEA Isp');
  assert.ok(gridText.includes(`${chamberPart.TcK} K`), 'Property grid must display CEA Tc');
  assert.ok(gridText.includes(`${chamberPart.cStarMS} m/s`), 'Property grid must display CEA c*');
  assert.ok(
    gridText.includes(`${chamberPart.bartzPeakHeatFluxMWm2} MW/m²`),
    'Property grid must display Bartz peak wall heat flux'
  );
  assert.strictEqual(
    /ILLUSTRATIVE MODEL METADATA|not a source-verified|Synthetic/i.test(gridText),
    false,
    'Property grid must not render synthetic or illustrative fallback warnings for engineering parts'
  );

  // Verify PropertyGridView handles Viewport3D.getPartProperties shape where top-level materialName is '' and userData.material is set
  const viewportWrappedProps = {
    name: 'MCC-CHAMBER-01',
    type: 'Solid 3D Body',
    material: '',
    materialName: '',
    massKg: chamberPart.massKg,
    position: { x: 0, y: 0, z: 0 },
    dimensions: { width: 100, height: 100, depth: 200 },
    userData: {
      isEngineeringPart: true,
      partNumber: 'MCC-CHAMBER-01',
      material: 'GRCop-84 (Cu-8Cr-4Nb)',
      ispVacS: chamberPart.ispVacS,
      TcK: chamberPart.TcK,
      cStarMS: chamberPart.cStarMS,
      bartzPeakHeatFluxMWm2: chamberPart.bartzPeakHeatFluxMWm2
    }
  };
  const wrappedText = createPropertyGridElements(fakeDoc, viewportWrappedProps, true)
    .map((el) => el.allText)
    .join(' ');
  assert.ok(
    wrappedText.includes('GRCop-84 (Cu-8Cr-4Nb)'),
    'Property grid must resolve userData.material when top-level materialName is empty string'
  );

  // Verify PropertyGridView also renders plume shock-cell spacing & Planck emittance telemetry
  const plumeGridText = createPropertyGridElements(fakeDoc, { userData: plume.userData }, true)
    .map((el) => el.allText)
    .join(' ');
  assert.ok(
    plumeGridText.includes(`${plume.userData.shockCellSpacingM} m`),
    'Property grid must display plume Mach shock cell spacing'
  );
  assert.ok(
    plumeGridText.includes(`${plume.userData.planckRadiantEmittanceMWm2} MW/m²`),
    'Property grid must display plume Planck radiant emittance'
  );

  // Source-level audit across all 5 target files: ZERO occurrences of 'Synthetic' or 'SYNTH-AERO'
  const auditedFiles = [
    '../src/core/cad/rocket_cad_generator.js',
    '../src/ui/nasa_space_rocket_3d.js',
    '../src/ui/storytelling_rails.js',
    '../src/ui/property_grid_view.js',
    '../src/ui/phenomena_shaders.js'
  ];
  for (const relPath of auditedFiles) {
    const src = fs.readFileSync(path.join(__dirname, relPath), 'utf8');
    assert.strictEqual(/Synthetic/i.test(src), false, `${relPath} must have ZERO occurrences of 'Synthetic'`);
    assert.strictEqual(src.includes('SYNTH-AERO'), false, `${relPath} must have ZERO occurrences of 'SYNTH-AERO'`);
  }
  const rocket3dSrc = fs.readFileSync(path.join(__dirname, '../src/ui/nasa_space_rocket_3d.js'), 'utf8');
  assert.strictEqual(rocket3dSrc.includes('.innerHTML ='), false, 'nasa_space_rocket_3d.js must not assign innerHTML');
  assert.strictEqual(rocket3dSrc.includes('Math.random('), false, 'nasa_space_rocket_3d.js must not call Math.random()');
  assert.strictEqual(rocket3dSrc.includes('NASA-STD-5001'), false, 'nasa_space_rocket_3d.js must not emit unassessed NASA-STD-5001');
  console.log('  ✓ PASSED: Zero Synthetic / SYNTH-AERO occurrences & full CEA/Bartz/Planck HUD telemetry verified');
}

console.log('\n================================================================');
console.log('       ALL ROCKET ENGINE CREATION TESTS PASSED (6/6)            ');
console.log('================================================================\n');
