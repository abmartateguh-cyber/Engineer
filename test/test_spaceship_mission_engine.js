'use strict';

/**
 * Comprehensive verification suite for the Spaceship Sizing, Multiphysics Audit,
 * 3D CAD/Mission Visualization, UI Workspace, Adapter, IPC, and Web /api/ipc paths.
 *
 * Uses zero Math.random or crypto.randomBytes (deterministic inputs only).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const {
  SpaceshipMissionEngine,
  SPACECRAFT_MATERIALS,
  PROPELLANT_CATALOG,
  LAUNCH_SITES
} = require('../src/core/aerospace/spaceship_mission_engine');
const { AerospaceEngineAdapter } = require('../src/core/aerospace/aerospace_engine_adapter');
const { JobRequest } = require('../src/core/contracts/JobRequest');
const { JobStatus } = require('../src/core/contracts/JobResult');
const { createWorkstationServer, ipcHandlers } = require('../src/main/workstation_web_server');

function loadThreeRuntime() {
  if (!global.THREE) {
    const threeCode = fs.readFileSync(path.join(__dirname, '../src/vendor/three.min.js'), 'utf8');
    vm.runInThisContext(threeCode);
  }
  return global.THREE;
}

function createFakeDom() {
  class FakeClassList {
    constructor(owner) {
      this._owner = owner;
      this._set = new Set();
    }
    _syncFromClassName(str) {
      this._set = new Set(
        String(str || '')
          .split(/\s+/)
          .filter(Boolean)
      );
    }
    _syncToClassName() {
      this._owner._className = [...this._set].join(' ');
    }
    add(...tokens) {
      for (const t of tokens) if (t) this._set.add(t);
      this._syncToClassName();
    }
    remove(...tokens) {
      for (const t of tokens) this._set.delete(t);
      this._syncToClassName();
    }
    toggle(token, force) {
      const shouldAdd = force === undefined ? !this._set.has(token) : Boolean(force);
      if (shouldAdd) this._set.add(token);
      else this._set.delete(token);
      this._syncToClassName();
      return shouldAdd;
    }
    contains(token) {
      return this._set.has(token);
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.nodeType = 'element';
      this._className = '';
      this.classList = new FakeClassList(this);
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.checked = false;
      this.disabled = false;
      this.title = '';
      this.placeholder = '';
      this._listeners = new Map();
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || '');
      this.classList._syncFromClassName(this._className);
    }
    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) {
      return this.attributes.has(String(k)) ? this.attributes.get(String(k)) : null;
    }
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    async dispatchEvent(type, extra = {}) {
      const list = this._listeners.get(type) || [];
      const evt = { type, target: this, currentTarget: this, preventDefault: () => {}, ...extra };
      for (const fn of list) {
        await fn(evt);
      }
    }
    async click() {
      return this.dispatchEvent('click');
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (selector === '.palette-filter-chip' && c.classList.contains('palette-filter-chip')) {
            out.push(c);
          } else if (c.tagName.toLowerCase() === selector.toLowerCase()) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    findAll(predicate) {
      const out = [];
      const walk = (node) => {
        if (predicate(node)) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    textDeep() {
      const parts = [];
      const walk = (node) => {
        if (node.textContent) parts.push(node.textContent);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return parts.join(' ');
    }
  }

  return {
    FakeElement,
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    querySelectorAll: () => [],
    getElementById: () => null
  };
}

function httpJson(options, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(body);
        } catch (_err) {
          json = null;
        }
        resolve({ statusCode: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    if (bodyObj !== null && bodyObj !== undefined) {
      req.write(typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj));
    }
    req.end();
  });
}

function vecDist3(a, b) {
  return Math.hypot((a[0] || 0) - (b[0] || 0), (a[1] || 0) - (b[1] || 0), (a[2] || 0) - (b[2] || 0));
}

async function runSpaceshipMissionEngineTests() {
  const prevWindow = global.window;
  const prevDocument = global.document;
  const prevThree = global.THREE;

  const checks = [];
  const check = async (name, fn) => {
    try {
      await fn();
      checks.push({ name, ok: true });
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      checks.push({ name, ok: false, error: err });
      console.error(`  ✗ FAILED: ${name}`);
      console.error(`    ${err.stack || err.message}`);
    }
  };

  console.log('================================================================');
  console.log('   SPACESHIP MISSION ENGINE, 3D CAD & STUDIO VERIFICATION      ');
  console.log('================================================================');

  try {
    loadThreeRuntime();
    if (!global.window) global.window = global;
    const ProceduralHardware = require('../src/ui/procedural_hardware');
    const PhenomenaShaders = require('../src/ui/phenomena_shaders');
    const { NasaSpaceRocket3D } = require('../src/ui/nasa_space_rocket_3d');
    const { Viewport3D } = require('../src/ui/viewport3d');
    const { SpaceshipMissionStudioUI } = require('../src/ui/spaceship_mission_studio_ui');

    const engine = new SpaceshipMissionEngine();

    // -----------------------------------------------------------------------
    // A. Spacecraft Materials & Subsystem Architecture ("what it's made of")
    // -----------------------------------------------------------------------
    console.log('\n[A] Spacecraft Materials, 22-Item BOM, ECLSS, Avionics & TPS Ablation');

    await check('A1: SPACECRAFT_MATERIALS exposes all 12 aerospace materials with physical properties', async () => {
      const expectedKeys = [
        'al_li_2195',
        'al_7075_t6',
        'ti_6al_4v',
        'im7_8552_cfrp',
        'grcop_84',
        'inconel_718',
        'c_sic',
        'nb_c103',
        'pica_x',
        'avcoat',
        'mli_kapton',
        'maraging_300'
      ];
      assert.deepStrictEqual(Object.keys(SPACECRAFT_MATERIALS).sort(), expectedKeys.slice().sort());
      for (const key of expectedKeys) {
        const mat = SPACECRAFT_MATERIALS[key];
        assert(mat.name && typeof mat.name === 'string', `${key} requires name`);
        assert(Number.isFinite(mat.densityKgM3) && mat.densityKgM3 > 0, `${key} density must be positive`);
        assert(Number.isFinite(mat.elasticModulusPa) && mat.elasticModulusPa > 0, `${key} modulus must be positive`);
        assert(Number.isFinite(mat.yieldStrengthPa) && mat.yieldStrengthPa > 0, `${key} yield must be positive`);
        assert(
          Number.isFinite(mat.thermalConductivityWmK) && mat.thermalConductivityWmK > 0,
          `${key} thermal conductivity must be positive`
        );
        assert(Number.isFinite(mat.maxServiceTempK) && mat.maxServiceTempK > 200, `${key} maxServiceTempK`);
        assert(mat.usage && mat.usage.length > 5, `${key} usage description required`);
      }
      assert(SPACECRAFT_MATERIALS.pica_x.ablation && SPACECRAFT_MATERIALS.avcoat.ablation);
      assert(SPACECRAFT_MATERIALS.pica_x.densityKgM3 < SPACECRAFT_MATERIALS.avcoat.densityKgM3);
    });

    const lunarDesign = engine.designSpaceshipVehicle({ presetId: 'lunar_crew_heavy' });

    await check(
      'A2: lunar_crew_heavy builds 22-item BOM, ECLSS closure, TMR/ARINC-653 avionics & TWR > 1.15',
      async () => {
        assert.strictEqual(lunarDesign.validationLevel, 'experimental');
        assert.strictEqual(lunarDesign.components.length, 22);
        for (const comp of lunarDesign.components) {
          assert(
            comp.id && comp.partNumber && comp.name && comp.stage && comp.category,
            'BOM metadata fields required'
          );
          assert(comp.materialKey && comp.materialName && comp.materialProps, `${comp.id} material metadata required`);
          assert(Number.isFinite(comp.massKg) && comp.massKg > 0, `${comp.id} massKg must be finite positive`);
          assert(
            Number.isFinite(comp.thicknessMm) && comp.thicknessMm > 0,
            `${comp.id} thicknessMm must be finite positive`
          );
          assert(
            Number.isFinite(comp.operatingTempK) && comp.operatingTempK > 0,
            `${comp.id} operatingTempK must be finite positive`
          );
          assert(
            Number.isFinite(comp.safetyFactor) && comp.safetyFactor > 0,
            `${comp.id} safetyFactor must be finite positive`
          );
          assert(comp.notes && comp.notes.length > 0, `${comp.id} notes required`);
        }

        // ECLSS Sabatier / O2 / N2 / H2O / CO2 closure
        assert.strictEqual(lunarDesign.eclss.verdictSustainable, true);
        assert(lunarDesign.eclss.ratesPerDay.sabatierWater > 0, 'Sabatier H2O recovery must be positive');
        assert(lunarDesign.eclss.ratesPerDay.o2CrewDemand > 0, 'O2 crew demand must be positive');
        assert(lunarDesign.eclss.ratesPerDay.o2Produced > 0, 'O2 electrolysis production must be positive');
        assert(lunarDesign.eclss.ratesPerDay.co2Generated > 0, 'CO2 exhaled rate must be positive');
        assert(lunarDesign.eclss.ratesPerDay.co2ConvertedSabatier > 0, 'Sabatier CO2 conversion must be positive');
        assert(lunarDesign.eclss.masses.o2ConsumedByCrew_kg > 0);
        assert(lunarDesign.eclss.residuals.maxAbsKgPerDay < 1e-6, 'ECLSS residual must converge below 1e-6 kg/day');
        const eclssComp = lunarDesign.components.find((c) => c.id === 'cm-eclss-rack');
        const gasComp = lunarDesign.components.find((c) => c.id === 'cm-consumables-tanks');
        assert(eclssComp && /Sabatier/i.test(eclssComp.name) && /CO2/i.test(eclssComp.name));
        assert(gasComp && /O2/.test(gasComp.name) && /N2/.test(gasComp.name) && /H2O/.test(gasComp.name));

        // Avionics TMR / ARINC-653
        assert.strictEqual(lunarDesign.avionics.arinc653.valid, true);
        assert.strictEqual(lunarDesign.avionics.arinc653.majorFrameMs, 40);
        assert.strictEqual(lunarDesign.avionics.tmr.systemState, 'NOMINAL');
        const avComp = lunarDesign.components.find((c) => c.id === 'cm-avionics-tmr');
        assert(avComp && /ARINC-653/.test(avComp.notes) && /TMR/.test(avComp.notes));

        // TPS & Mass breakdown
        assert.strictEqual(lunarDesign.tpsAnalysis.bondlineOK, true);
        assert(lunarDesign.tpsAnalysis.bondlinePeakK < lunarDesign.tpsAnalysis.bondlineLimitK);
        assert(
          lunarDesign.massBreakdown.liftoffTwr > 1.15,
          `Expected liftoff TWR > 1.15, got ${lunarDesign.massBreakdown.liftoffTwr}`
        );
      }
    );

    await check('A3: TPS ablation discriminates 60mm vs 20mm thickness and PICA-X vs Avcoat mass', async () => {
      const avcoat60 = engine.designSpaceshipVehicle({
        presetId: 'lunar_crew_heavy',
        tpsMaterial: 'avcoat',
        tpsThicknessMm: 60
      });
      const pica60 = engine.designSpaceshipVehicle({
        presetId: 'lunar_crew_heavy',
        tpsMaterial: 'pica_x',
        tpsThicknessMm: 60
      });
      const avcoat20 = engine.designSpaceshipVehicle({
        presetId: 'lunar_crew_heavy',
        tpsMaterial: 'avcoat',
        tpsThicknessMm: 20
      });
      const pica20 = engine.designSpaceshipVehicle({
        presetId: 'lunar_crew_heavy',
        tpsMaterial: 'pica_x',
        tpsThicknessMm: 20
      });

      assert.strictEqual(avcoat60.tpsAnalysis.bondlineOK, true);
      assert(avcoat60.tpsAnalysis.bondlinePeakK < avcoat60.tpsAnalysis.bondlineLimitK);
      assert.strictEqual(pica60.tpsAnalysis.bondlineOK, true);
      assert(pica60.tpsAnalysis.bondlinePeakK < pica60.tpsAnalysis.bondlineLimitK);

      assert.strictEqual(avcoat20.tpsAnalysis.bondlineOK, false, '20mm Avcoat must fail bondline check');
      assert(avcoat20.tpsAnalysis.bondlinePeakK > avcoat20.tpsAnalysis.bondlineLimitK);
      assert.strictEqual(pica20.tpsAnalysis.bondlineOK, false, '20mm PICA-X must fail bondline/margin check');
      assert(pica20.tpsAnalysis.bondlinePeakK > pica20.tpsAnalysis.bondlineLimitK);

      const tpsSug = engine
        .suggestDesignImprovements(avcoat20)
        .find((s) => s.subsystem === 'Thermal Protection System');
      assert(tpsSug, 'Thin 20mm TPS must trigger Thermal Protection System advisor recommendation');
      assert(tpsSug.parameterPatch && tpsSug.parameterPatch.tpsThicknessMm >= 60);

      const avcoatShield = avcoat60.components.find((c) => c.id === 'cm-heat-shield');
      const picaShield = pica60.components.find((c) => c.id === 'cm-heat-shield');
      assert(
        picaShield.massKg < avcoatShield.massKg,
        'PICA-X shield mass must be lower than Avcoat at equal thickness'
      );
    });

    // -----------------------------------------------------------------------
    // B. Fuel Chemistry Coupling ("what type of fuel")
    // -----------------------------------------------------------------------
    console.log('\n[B] Fuel Chemistry Coupling, Tank Sizing & Propellant Plume Colors');

    const dHydro = engine.designSpaceshipVehicle({
      presetId: 'lunar_crew_heavy',
      stage1Propellant: 'hydrolox',
      stage2Propellant: 'hydrolox',
      stage1PropellantMassKg: 400000,
      stage2PropellantMassKg: 100000,
      chamberPressureBar: 150,
      expansionRatioS1: 25
    });
    const dMetha = engine.designSpaceshipVehicle({
      presetId: 'lunar_crew_heavy',
      stage1Propellant: 'methalox',
      stage2Propellant: 'methalox',
      stage1PropellantMassKg: 400000,
      stage2PropellantMassKg: 100000,
      chamberPressureBar: 150,
      expansionRatioS1: 25
    });
    const dKero = engine.designSpaceshipVehicle({
      presetId: 'lunar_crew_heavy',
      stage1Propellant: 'kerolox',
      stage2Propellant: 'kerolox',
      stage1PropellantMassKg: 400000,
      stage2PropellantMassKg: 100000,
      chamberPressureBar: 150,
      expansionRatioS1: 25
    });
    const dHyper = engine.designSpaceshipVehicle({
      presetId: 'lunar_crew_heavy',
      stage1Propellant: 'mmh_nto',
      stage2Propellant: 'mmh_nto',
      stage1PropellantMassKg: 400000,
      stage2PropellantMassKg: 100000,
      chamberPressureBar: 150,
      expansionRatioS1: 25
    });

    await check('B1: CEA IspVac ordering (hydrolox > methalox > kerolox > mmh_nto) & LH2 tank expansion', async () => {
      assert.strictEqual(PROPELLANT_CATALOG.hydrolox.rhoFuel, 70.8);
      assert.strictEqual(PROPELLANT_CATALOG.methalox.rhoFuel, 422.4);
      assert.strictEqual(PROPELLANT_CATALOG.kerolox.rhoFuel, 810.0);

      assert(
        dHydro.engines.s1.IspVac > dMetha.engines.s1.IspVac &&
          dMetha.engines.s1.IspVac > dKero.engines.s1.IspVac &&
          dKero.engines.s1.IspVac > dHyper.engines.s1.IspVac,
        `Unexpected IspVac ordering: hydro=${dHydro.engines.s1.IspVac}, metha=${dMetha.engines.s1.IspVac}, kero=${dKero.engines.s1.IspVac}, hyper=${dHyper.engines.s1.IspVac}`
      );

      assert(dHydro.tanks.s1.fuelTank.volumeM3 > dKero.tanks.s1.fuelTank.volumeM3 * 5);
      assert(dHydro.tanks.s1.fuelTank.totalHeightM > dKero.tanks.s1.fuelTank.totalHeightM * 3);
      assert(dHydro.tanks.s2.fuelTank.volumeM3 > dKero.tanks.s2.fuelTank.volumeM3 * 5);
      assert(dHydro.tanks.s2.fuelTank.totalHeightM > dKero.tanks.s2.fuelTank.totalHeightM * 2);
    });

    await check(
      'B2: NasaSpaceRocket3D physically scales Stage-1/2 tank height and selects propellant plume colors',
      async () => {
        const THREE = loadThreeRuntime();
        const rocketBuilder = new NasaSpaceRocket3D();
        const aHydro = rocketBuilder.buildAssembly('full_stack', undefined, {
          ProceduralHardware,
          PhenomenaShaders,
          vehicleDesign: dHydro
        });
        const aKero = rocketBuilder.buildAssembly('full_stack', undefined, {
          ProceduralHardware,
          PhenomenaShaders,
          vehicleDesign: dKero
        });

        const findByCid = (group, cid) => {
          let hit = null;
          group.traverse((n) => {
            if (!hit && n.userData?.componentId === cid) hit = n;
          });
          return hit;
        };
        const boxHeight = (obj) => {
          const size = new THREE.Vector3();
          new THREE.Box3().setFromObject(obj).getSize(size);
          return size.y;
        };

        const s1H = boxHeight(findByCid(aHydro.group, 'S1-FUEL-TANK-01'));
        const s1K = boxHeight(findByCid(aKero.group, 'S1-FUEL-TANK-01'));
        const s2H = boxHeight(findByCid(aHydro.group, 'S2-FUEL-TANK-01'));
        const s2K = boxHeight(findByCid(aKero.group, 'S2-FUEL-TANK-01'));
        assert(s1H > s1K * 2, `3D S1 LH2 tank height (${s1H}) must exceed RP-1 (${s1K})`);
        assert(s2H > s2K * 1.4, `3D S2 LH2 tank height (${s2H}) must exceed RP-1 (${s2K})`);
        assert(boxHeight(aHydro.group) > boxHeight(aKero.group) + 40);

        // Verify plume colors across all 4 propellants
        const seenCoreColors = new Set();
        for (const propKey of ['hydrolox', 'methalox', 'kerolox', 'mmh_nto']) {
          const style = PhenomenaShaders.getPropellantPlumeStyle(propKey);
          assert(Number.isFinite(style.coreColor) && Number.isFinite(style.flameColor));
          seenCoreColors.add(style.coreColor);
          const plumeMesh = PhenomenaShaders.createIllustrativePlume({ propellant: propKey });
          assert.strictEqual(plumeMesh.userData.propellant, propKey);
          assert.strictEqual(plumeMesh.material.uniforms.u_coreColor.value.getHex(), style.coreColor);
          assert.strictEqual(plumeMesh.material.uniforms.u_flameColor.value.getHex(), style.flameColor);
        }
        assert.strictEqual(seenCoreColors.size, 4, 'Each propellant must map to a distinct plume core color');
      }
    );

    // -----------------------------------------------------------------------
    // C. Wind Speed & Jet-Stream Shear Loads
    // -----------------------------------------------------------------------
    console.log('\n[C] Wind Speed, Jet-Stream Shear Loads & Buckling Margin Advisor');

    await check(
      'C1: Heavy wind shear increases Max-Q AoA, q*alpha, bending moment, lowers buckling margin, and advisor patch improves it',
      async () => {
        const calmSim = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          windSpeedMps: 0,
          jetStreamSpeedMps: 0
        });
        const windSim = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          windSpeedMps: 25,
          jetStreamSpeedMps: 65
        });

        assert(
          windSim.loads.alphaAtMaxQDeg > calmSim.loads.alphaAtMaxQDeg + 1.0,
          `Expected higher alphaAtMaxQDeg (${windSim.loads.alphaAtMaxQDeg} vs ${calmSim.loads.alphaAtMaxQDeg})`
        );
        assert(windSim.loads.maxQAlphaPaDeg > calmSim.loads.maxQAlphaPaDeg * 3);
        assert(windSim.loads.maxBendingMomentNm > calmSim.loads.maxBendingMomentNm * 10);
        assert(windSim.loads.maxQBucklingMarginS1 < calmSim.loads.maxQBucklingMarginS1);

        const structSuggestion = windSim.suggestions.find(
          (s) => s.subsystem === 'Cryogenic Tank Structures' || s.subsystem === 'Aerodynamic Loads & GNC'
        );
        assert(structSuggestion && structSuggestion.parameterPatch?.tankWallThicknessMm > 12.5);

        const patchedSim = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          windSpeedMps: 25,
          jetStreamSpeedMps: 65,
          ...structSuggestion.parameterPatch
        });
        assert(
          patchedSim.loads.maxQBucklingMargin > windSim.loads.maxQBucklingMargin,
          `Applying advisor structural patch must improve buckling margin (${patchedSim.loads.maxQBucklingMargin} > ${windSim.loads.maxQBucklingMargin})`
        );
      }
    );

    // -----------------------------------------------------------------------
    // D. Earth Rotation (omega_E x r) & Launch Site Effects
    // -----------------------------------------------------------------------
    console.log('\n[D] Earth Rotation (omega_E x r) & Launch Site Effects');

    const simEast = engine.simulateEarthToMoonMission({
      presetId: 'lunar_crew_heavy',
      siteId: 'ksc_lc39a',
      launchAzimuthDeg: 90,
      enableEarthRotation: true
    });

    await check(
      'D1: Eastward KSC launch gains >380 m/s rotational boost and outperforms no-rotation and West retrograde launches',
      async () => {
        const simNoRot = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          siteId: 'ksc_lc39a',
          launchAzimuthDeg: 90,
          enableEarthRotation: false
        });
        const simWest = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          siteId: 'ksc_lc39a',
          launchAzimuthDeg: 270,
          enableEarthRotation: true
        });
        const simKourou = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          siteId: 'kourou_ela3',
          launchAzimuthDeg: 90,
          enableEarthRotation: true
        });

        assert(
          simEast.earthRotation.vRotGainMps > 380 && simEast.earthRotation.vRotGainMps < 430,
          `Expected KSC East boost ~408 m/s, got ${simEast.earthRotation.vRotGainMps}`
        );
        assert.strictEqual(simNoRot.earthRotation.vRotGainMps, 0);
        assert(
          simWest.earthRotation.vRotGainMps < -380,
          `Expected retrograde West boost < -380 m/s, got ${simWest.earthRotation.vRotGainMps}`
        );
        assert(simKourou.earthRotation.vRotGainMps > simEast.earthRotation.vRotGainMps);

        assert(simEast.seco.s2PropRemainingKg > simNoRot.seco.s2PropRemainingKg);
        assert(simEast.seco.s2PropRemainingKg > simWest.seco.s2PropRemainingKg);
        assert(simEast.mission.remainingDeltaVAfterTliMs > simNoRot.mission.remainingDeltaVAfterTliMs);
        assert(simEast.mission.remainingDeltaVAfterTliMs > simWest.mission.remainingDeltaVAfterTliMs);
        assert(simEast.meco.speedMps > simNoRot.meco.speedMps && simNoRot.meco.speedMps > simWest.meco.speedMps);
        assert(simEast.seco.inclinationDeg < 35 && simWest.seco.inclinationDeg > 145);
      }
    );

    // -----------------------------------------------------------------------
    // E. Moon 3-Body Gravity & Earth-to-Moon Simulation
    // -----------------------------------------------------------------------
    console.log('\n[E] Moon 3-Body Gravity & Earth-to-Moon Trajectory Dynamics');

    await check(
      'E1: lunar_crew_heavy reaches LEO, executes TLI, achieves moving-Moon encounter, and Moon gravity alters RK4 dynamics',
      async () => {
        assert.strictEqual(simEast.orbitAchieved, true);
        assert(simEast.tli && simEast.tli.deltaVMs > 2800, `Expected TLI dV > 2800 m/s, got ${simEast.tli?.deltaVMs}`);
        assert.strictEqual(simEast.mission.lunarEncounterAchieved, true);
        assert(Number.isFinite(simEast.mission.minMoonDistKm) && simEast.mission.minMoonDistKm < 66183);

        const firstFrame = simEast.trajectory[0];
        const lastFrame = simEast.trajectory[simEast.trajectory.length - 1];
        assert(Array.isArray(firstFrame.rMoon) && Array.isArray(lastFrame.rMoon));
        const moonTravelM = vecDist3(firstFrame.rMoon, lastFrame.rMoon);
        assert(moonTravelM > 1e7, `Moon position must advance across transit frames (moved ${moonTravelM} m)`);

        const simMoonOff = engine.simulateEarthToMoonMission({
          presetId: 'lunar_crew_heavy',
          siteId: 'ksc_lc39a',
          launchSiteId: 'ksc_lc39a',
          launchAzimuthDeg: 90,
          enableEarthRotation: true,
          enableMoonGravity: false,
          moonPhaseDeg: simEast.inputs.moonPhaseDeg
        });

        assert(
          Math.abs(simMoonOff.mission.minMoonDistKm - simEast.mission.minMoonDistKm) > 1000,
          `Moon 3-body gravity must materially change lunar approach (${simEast.mission.minMoonDistKm} km vs ${simMoonOff.mission.minMoonDistKm} km)`
        );
        const finalPosDiffM = vecDist3(simEast.mission.finalPositionM, simMoonOff.mission.finalPositionM);
        assert(finalPosDiffM > 1e7, `Moon gravity must alter final cislunar position (${finalPosDiffM} m)`);
      }
    );

    // -----------------------------------------------------------------------
    // F. 3D Cutaway, Explode, Interior Subsystems & Earth-Moon Viewport
    // -----------------------------------------------------------------------
    console.log('\n[F] 3D Cutaway, Explode, Interior Subsystems & Earth-Moon Viewport3D');

    await check(
      'F1: full_stack and spacecraft_interior expose real subsystems, zero placeholders, and working cutaway/explode',
      async () => {
        const picaDesign = engine.designSpaceshipVehicle({ presetId: 'lunar_crew_heavy', tpsMaterial: 'pica_x' });
        const builder = new NasaSpaceRocket3D();

        for (const [designObj, tpsPattern] of [
          [lunarDesign, /Avcoat/i],
          [picaDesign, /PICA-X/i]
        ]) {
          for (const mode of ['full_stack', 'spacecraft_interior']) {
            const built = builder.buildAssembly(mode, undefined, {
              ProceduralHardware,
              PhenomenaShaders,
              vehicleDesign: designObj,
              cutaway: false
            });
            assert(built.partsList.length > 30, `Expected >30 parts for ${mode}`);

            const allText = built.partsList
              .map((p) => `${p.partName} | ${p.materialName} | ${p.notes || ''}`)
              .join('\n');

            assert.match(allText, /Al-Li/i);
            assert.match(allText, tpsPattern);
            assert.match(allText, /ECLSS/i);
            assert.match(allText, /Sabatier/i);
            assert.match(allText, /TMR/i);
            assert.match(allText, /Docking/i);
            assert.match(allText, /Solar/i);
            assert.match(allText, /Niobium C-103/i);
            assert.match(allText, /Spherical/i);
            if (mode === 'spacecraft_interior') {
              assert.match(allText, /Whipple/i);
              assert.match(allText, /CO2/i);
              assert.match(allText, /Radiator/i);
            }

            let placeholderFound = false;
            built.group.traverse((n) => {
              const label = String(n.userData?.partName || n.userData?.entityName || '');
              if (label.includes('Flight Engine Component')) placeholderFound = true;
            });
            assert.strictEqual(placeholderFound, false, `${mode} must not emit 'Flight Engine Component' placeholders`);

            // Cutaway toggling
            const cutawayNodes = [];
            built.group.traverse((n) => {
              if (n.userData?.cutawayShell === true) cutawayNodes.push(n);
            });
            assert(cutawayNodes.length >= 2, `${mode} must expose cutawayShell nodes`);
            assert(cutawayNodes.every((n) => n.visible === true));
            built.group.userData.updateCutaway(true);
            assert(
              cutawayNodes.every((n) => n.visible === false),
              'updateCutaway(true) must hide cutawayShell panels'
            );
            built.group.userData.updateCutaway(false);
            assert(
              cutawayNodes.every((n) => n.visible === true),
              'updateCutaway(false) must restore cutawayShell panels'
            );

            // Explode displacement
            const explodable = [];
            built.group.traverse((n) => {
              const off = n.userData?.explodeOffset;
              if (Array.isArray(off) && (off[0] !== 0 || off[1] !== 0 || off[2] !== 0)) explodable.push(n);
            });
            assert(explodable.length >= 10, `${mode} must have explodable components`);
            built.group.userData.updateExplode(1.0);
            for (const n of explodable) {
              const b = n.userData.basePosition;
              const o = n.userData.explodeOffset;
              assert(
                Math.abs(n.position.x - (b[0] + o[0])) < 1e-6 &&
                  Math.abs(n.position.y - (b[1] + o[1])) < 1e-6 &&
                  Math.abs(n.position.z - (b[2] + o[2])) < 1e-6
              );
            }
            built.group.userData.updateExplode(0.0);
            for (const n of explodable) {
              const b = n.userData.basePosition;
              assert(
                Math.abs(n.position.x - b[0]) < 1e-6 &&
                  Math.abs(n.position.y - b[1]) < 1e-6 &&
                  Math.abs(n.position.z - b[2]) < 1e-6
              );
            }
          }
        }
      }
    );

    await check(
      'F2: Viewport3D.renderSpaceshipMission3D renders Earth/pad/wind/spin/4-phase trajectory/Moon/SOI/beacon and scrubs frames',
      async () => {
        const vp = Object.create(Viewport3D.prototype);
        vp.activeShaderMaterials = [];
        vp.setViewportStats = (txt) => {
          vp._lastStats = txt;
        };

        const res = vp.renderSpaceshipMission3D(simEast, 1.0);
        assert(res && res.group && vp.currentMesh === res.group);
        assert.strictEqual(res.group.userData.assemblyId, 'MISSION-EARTH-MOON-3D');

        const partNumbers = new Set();
        res.group.traverse((n) => {
          if (n.userData?.partNumber) partNumbers.add(n.userData.partNumber);
        });
        for (const expectedPn of [
          'BODY-EARTH-01',
          'SITE-PAD-01',
          'ENV-WIND-01',
          'REF-OMEGA-E',
          'TRAJ-ASCENT',
          'TRAJ-LEO-COAST',
          'TRAJ-TLI-BURN',
          'TRAJ-CISLUNAR-COAST',
          'BODY-MOON-01',
          'SOI-MOON-66K',
          'ORION-STATE-01'
        ]) {
          assert(partNumbers.has(expectedPn), `Mission 3D scene missing ${expectedPn}`);
        }

        const earthGroup = res.group.getObjectByName('Earth_Rotating_Frame');
        const moonGroup = res.group.getObjectByName('Moon_SOI_Group');
        const craftGroup = res.group.getObjectByName('Spacecraft_Trajectory_Beacon');
        assert(earthGroup && moonGroup && craftGroup);

        res.group.userData.updateMissionFrame(0);
        const rot0 = earthGroup.rotation.y;
        const craftPos0 = craftGroup.position.toArray();
        const moonPos0 = moonGroup.position.toArray();

        res.group.userData.updateMissionFrame(1.0);
        const rot1 = earthGroup.rotation.y;
        const craftPos1 = craftGroup.position.toArray();
        const moonPos1 = moonGroup.position.toArray();

        assert(rot1 > rot0 + 5, `Earth rotation angle must advance from 0 to >5 rad (got ${rot0} -> ${rot1})`);
        assert(
          vecDist3(craftPos0, craftPos1) > 50,
          'Spacecraft beacon position must advance along cislunar trajectory'
        );
        assert(vecDist3(moonPos0, moonPos1) > 1, 'Moon_SOI_Group position must track lunar orbital motion');
      }
    );

    // -----------------------------------------------------------------------
    // G. SpaceshipMissionStudioUI Headless DOM + Adapter + IPC + Web /api/ipc
    // -----------------------------------------------------------------------
    console.log('\n[G] SpaceshipMissionStudioUI DOM, AerospaceEngineAdapter, IPC & Web /api/ipc Parity');

    await check(
      'G1: SpaceshipMissionStudioUI exercises all 5 tabs, BOM filter & Focus 3D, propellant swap, advisor patch, 3D controls & offline error',
      async () => {
        const fakeDoc = createFakeDom();
        const inspectorHost = fakeDoc.createElement('div');
        const modalHost = fakeDoc.createElement('div');
        const vp = Object.create(Viewport3D.prototype);
        vp.activeShaderMaterials = [];
        vp.setViewportStats = (txt) => {
          vp._lastStats = txt;
        };
        const selectedParts = [];

        const liveApi = {
          designSpaceshipVehicle: async (params) => ({
            success: true,
            status: 'ok',
            validationLevel: 'experimental',
            catalogs: {
              materials: SPACECRAFT_MATERIALS,
              propellants: PROPELLANT_CATALOG,
              launchSites: LAUNCH_SITES
            },
            design: engine.designSpaceshipVehicle(params)
          }),
          simulateEarthToMoonMission: async (params) => ({
            success: true,
            status: 'ok',
            validationLevel: 'experimental',
            ...engine.simulateEarthToMoonMission(params)
          })
        };

        const studio = new SpaceshipMissionStudioUI({
          document: fakeDoc,
          inspectorContainer: inspectorHost,
          modalContainer: modalHost,
          viewport: vp,
          api: liveApi,
          onSelectPart: (part) => selectedParts.push(part)
        });

        studio.renderInto(modalHost, 'overview');
        const designRes = await studio.runDesign({ update3D: true });
        assert.strictEqual(designRes.success, true);
        const quickRes = await SpaceshipMissionStudioUI.runQuickDesign(liveApi, { presetId: 'lunar_crew_heavy' });
        assert.strictEqual(quickRes.success, true);
        assert.strictEqual(quickRes.design.components.length, 22);
        const simRes = await studio.runSimulation({ update3D: true });
        assert.strictEqual(simRes.success, true);

        // Test all 5 tabs
        studio.setActiveTab('overview');
        assert.match(modalHost.textDeep(), /What It's Made Of/);
        studio.setActiveTab('propulsion');
        assert.match(modalHost.textDeep(), /NASA CEA Thermochemistry/);
        assert(modalHost.findAll((n) => n.tagName === 'SVG').length >= 1);
        studio.setActiveTab('avionics');
        assert.match(modalHost.textDeep(), /Earth Rotation Boost/);
        assert(modalHost.findAll((n) => n.tagName === 'POLYLINE').length >= 3);
        studio.setActiveTab('thermal');
        assert.match(modalHost.textDeep(), /Bondline Peak/);
        studio.setActiveTab('eclss');
        assert.match(modalHost.textDeep(), /Closed-Loop Sabatier/);

        // BOM filtering & Focus 3D
        studio.setActiveTab('overview');
        const searchInput = modalHost.findAll((n) => n.tagName === 'INPUT' && n.type === 'search')[0];
        assert(searchInput, 'BOM search input required');
        searchInput.value = 'Sabatier';
        await searchInput.dispatchEvent('input');
        const focusButtons = modalHost.findAll((n) => n.tagName === 'BUTTON' && n.textContent === 'Focus 3D');
        assert.strictEqual(focusButtons.length, 1, 'Filtering BOM for Sabatier must narrow Focus 3D buttons to 1 row');
        await focusButtons[0].click();
        assert(selectedParts.length >= 1 && /Sabatier/i.test(selectedParts[selectedParts.length - 1].name));

        // Propellant switch (methalox -> hydrolox on S1)
        studio.setParams({ stage1Propellant: 'hydrolox' });
        const hydroUiRes = await studio.runDesign({ update3D: true });
        assert.strictEqual(hydroUiRes.design.engines.s1.propellantKey, 'hydrolox');
        assert(hydroUiRes.design.engines.s1.IspVac > designRes.design.engines.s1.IspVac);

        // Advisor Apply Improvement Patch on thin 20mm TPS
        studio.setParams({ stage1Propellant: 'methalox', tpsMaterial: 'avcoat', tpsThicknessMm: 20 });
        await studio.runDesign({ update3D: false });
        await studio.runSimulation({ update3D: false });
        assert.strictEqual(studio.designResult.design.tpsAnalysis.bondlineOK, false);
        const tpsCardBox = modalHost
          .findAll(
            (n) =>
              n.tagName === 'DIV' &&
              /TPS Bondline Temperature/.test(n.textDeep()) &&
              n.findAll((b) => b.tagName === 'BUTTON' && b.textContent === 'Apply Improvement Patch').length === 1
          )
          .pop();
        assert(tpsCardBox, 'Advisor must display TPS bondline suggestion box with patch button');
        const patchBtn = tpsCardBox.findAll(
          (n) => n.tagName === 'BUTTON' && n.textContent === 'Apply Improvement Patch'
        )[0];
        assert(patchBtn, 'Advisor TPS card must render Apply Improvement Patch button');
        await patchBtn.click();
        assert.strictEqual(studio.params.tpsMaterial, 'pica_x');
        assert(studio.params.tpsThicknessMm >= 60);
        assert.strictEqual(studio.designResult.design.tpsAnalysis.bondlineOK, true);

        // Cutaway, Explode & Timeline Scrubber
        await studio.switch3DView('full_stack');
        assert.strictEqual(studio.setCutaway(true), true);
        assert.strictEqual(vp.aerospaceCutaway, true);
        assert.strictEqual(studio.setCutaway(false), false);
        assert.strictEqual(vp.aerospaceCutaway, false);
        assert.strictEqual(studio.setExplode(0.75), 0.75);
        assert.strictEqual(vp.explodeFactor, 0.75);

        await studio.switch3DView('mission_3d');
        assert.strictEqual(studio.setScrubFraction(0.25), 0.25);
        assert.strictEqual(vp.currentMesh.userData.currentFraction, 0.25);
        assert.match(studio._modalElements.scrubberReadout.textContent, /^25% \|/);

        // Offline error state (unavailable API)
        const prevGlobalApi = global.window.omniEngAPI;
        const prevOmniEng = global.window.omnieng;
        global.window.omniEngAPI = null;
        global.window.omnieng = null;
        try {
          const offlineStudio = new SpaceshipMissionStudioUI({
            document: fakeDoc,
            inspectorContainer: fakeDoc.createElement('div'),
            api: null
          });
          const offlineDesign = await offlineStudio.runDesign({ update3D: false });
          assert.strictEqual(offlineDesign.success, false);
          assert.strictEqual(offlineDesign.status, 'unavailable');
          assert(offlineStudio.lastError && offlineStudio.lastError.includes('unavailable'));
          const offlineSim = await offlineStudio.runSimulation({ update3D: false });
          assert.strictEqual(offlineSim.success, false);
          assert.strictEqual(offlineSim.status, 'unavailable');
        } finally {
          global.window.omniEngAPI = prevGlobalApi;
          global.window.omnieng = prevOmniEng;
        }
      }
    );

    await check(
      'G2: AerospaceEngineAdapter, Electron IPC handlers, and Web /api/ipc achieve exact physics parity, fail-closed validation & bit-identical determinism',
      async () => {
        const adapter = new AerospaceEngineAdapter();
        const caps = adapter.describeCapabilities();
        assert(caps.supportedOperations.includes('design_spaceship'));
        assert(caps.supportedOperations.includes('earth_to_moon_mission'));

        const designPayload = { presetId: 'lunar_crew_heavy', tpsMaterial: 'pica_x', tpsThicknessMm: 60 };
        const simPayload = {
          presetId: 'lunar_crew_heavy',
          siteId: 'ksc_lc39a',
          launchSiteId: 'ksc_lc39a',
          launchAzimuthDeg: 90,
          windSpeedMps: 12,
          jetStreamSpeedMps: 38,
          enableEarthRotation: true,
          enableMoonGravity: true
        };

        const directDesign = engine.designSpaceshipVehicle(designPayload);
        const directSim = engine.simulateEarthToMoonMission(simPayload);

        // 1. AerospaceEngineAdapter
        const adDesignRes = await adapter.execute(
          new JobRequest({ domain: 'aerospace', operation: 'design_spaceship', parameters: designPayload })
        );
        const adSimRes = await adapter.execute(
          new JobRequest({ domain: 'aerospace', operation: 'earth_to_moon_mission', parameters: simPayload })
        );
        assert.strictEqual(adDesignRes.status, JobStatus.SUCCEEDED);
        assert.strictEqual(adSimRes.status, JobStatus.SUCCEEDED);
        assert.strictEqual(
          adDesignRes.outputData.massBreakdown.totalLiftoffMassKg,
          directDesign.massBreakdown.totalLiftoffMassKg
        );
        assert.strictEqual(adDesignRes.outputData.engines.s1.IspVac, directDesign.engines.s1.IspVac);
        assert.strictEqual(adSimRes.outputData.mission.minMoonDistKm, directSim.mission.minMoonDistKm);
        assert.strictEqual(adSimRes.outputData.loads.maxQPa, directSim.loads.maxQPa);

        await assert.rejects(
          () =>
            adapter.execute(
              new JobRequest({
                domain: 'aerospace',
                operation: 'design_spaceship',
                parameters: { stage1Propellant: 'invalid_fuel' }
              })
            ),
          /invalid inputs/i
        );

        // 2. Direct IPC Handlers (with trusted frame event) + repeatability
        const trustedUrl = pathToFileURL(path.resolve(__dirname, '../src/index.html')).href;
        const trustedEvent = {
          sender: { id: 1, isDestroyed: () => false, mainFrame: { frameTreeNodeId: 1 }, getURL: () => trustedUrl },
          senderFrame: { frameTreeNodeId: 1, url: trustedUrl }
        };
        const designHandler = ipcHandlers.get('omni:design-spaceship-vehicle');
        const simHandler = ipcHandlers.get('omni:simulate-earth-to-moon-mission');
        assert(typeof designHandler === 'function' && typeof simHandler === 'function');

        const emptyDesignIpc = await designHandler(trustedEvent, {});
        const emptySimIpc = await simHandler(trustedEvent, {});
        assert.strictEqual(emptyDesignIpc.success, false);
        assert.strictEqual(emptyDesignIpc.status, 'invalid-input');
        assert.strictEqual(emptySimIpc.success, false);
        assert.strictEqual(emptySimIpc.status, 'invalid-input');

        const ipcDesign1 = await designHandler(trustedEvent, designPayload);
        const ipcDesign2 = await designHandler(trustedEvent, designPayload);
        assert.strictEqual(ipcDesign1.success, true);
        assert.strictEqual(ipcDesign1.validationLevel, 'experimental');
        assert.strictEqual(
          ipcDesign1.design.massBreakdown.totalLiftoffMassKg,
          directDesign.massBreakdown.totalLiftoffMassKg
        );
        assert.strictEqual(
          JSON.stringify(ipcDesign1.design),
          JSON.stringify(ipcDesign2.design),
          'Design IPC must be bit-identical'
        );

        const ipcSim1 = await simHandler(trustedEvent, simPayload);
        const ipcSim2 = await simHandler(trustedEvent, simPayload);
        assert.strictEqual(ipcSim1.success, true);
        assert.strictEqual(ipcSim1.validationLevel, 'experimental');
        assert.strictEqual(ipcSim1.mission.minMoonDistKm, directSim.mission.minMoonDistKm);
        assert.strictEqual(
          JSON.stringify(ipcSim1.trajectory),
          JSON.stringify(ipcSim2.trajectory),
          'Mission simulation IPC must be bit-identical'
        );

        // 3. Web Workstation Server POST /api/ipc
        const { server, host, token } = createWorkstationServer({ port: 0, host: '127.0.0.1' });
        await new Promise((resolve) => server.listen(0, host, resolve));
        const actualPort = server.address().port;
        try {
          const sessionRes = await httpJson({
            hostname: host,
            port: actualPort,
            path: '/api/session',
            method: 'GET'
          });
          assert.strictEqual(sessionRes.statusCode, 200);
          assert.strictEqual(sessionRes.json.token, token);

          const authedHeaders = {
            'Content-Type': 'application/json',
            'X-OmniEng-Session': sessionRes.json.token
          };

          const webDesignRes = await httpJson(
            { hostname: host, port: actualPort, path: '/api/ipc', method: 'POST', headers: authedHeaders },
            { channel: 'omni:design-spaceship-vehicle', args: [designPayload] }
          );
          assert.strictEqual(webDesignRes.statusCode, 200);
          assert.strictEqual(webDesignRes.json.success, true);
          assert.strictEqual(
            webDesignRes.json.design.massBreakdown.totalLiftoffMassKg,
            directDesign.massBreakdown.totalLiftoffMassKg
          );
          assert.strictEqual(webDesignRes.json.design.engines.s1.IspVac, directDesign.engines.s1.IspVac);

          const webSimRes = await httpJson(
            { hostname: host, port: actualPort, path: '/api/ipc', method: 'POST', headers: authedHeaders },
            { channel: 'omni:simulate-earth-to-moon-mission', args: [simPayload] }
          );
          assert.strictEqual(webSimRes.statusCode, 200);
          assert.strictEqual(webSimRes.json.success, true);
          assert.strictEqual(webSimRes.json.orbitAchieved, true);
          assert.strictEqual(webSimRes.json.mission.minMoonDistKm, directSim.mission.minMoonDistKm);
          assert.strictEqual(webSimRes.json.loads.maxQPa, directSim.loads.maxQPa);

          const webEmptyRes = await httpJson(
            { hostname: host, port: actualPort, path: '/api/ipc', method: 'POST', headers: authedHeaders },
            { channel: 'omni:design-spaceship-vehicle', args: [{}] }
          );
          assert.strictEqual(webEmptyRes.statusCode, 200);
          assert.strictEqual(webEmptyRes.json.success, false);
          assert.strictEqual(webEmptyRes.json.status, 'invalid-input');
        } finally {
          await new Promise((resolve) => server.close(resolve));
        }
      }
    );
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
    global.THREE = prevThree;
  }

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  console.log('\n================================================================');
  console.log(`  SUMMARY: ${passed} / ${checks.length} spaceship mission tests passed`);
  console.log('================================================================\n');

  if (failed > 0 && require.main === module) {
    process.exitCode = 1;
  }
  return { total: checks.length, passed, failed };
}

if (require.main === module) {
  runSpaceshipMissionEngineTests().then((res) => {
    if (res.failed > 0) process.exitCode = 1;
  });
}

module.exports = { runSpaceshipMissionEngineTests };
