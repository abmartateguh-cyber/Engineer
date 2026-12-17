/**
 * Spaceship Mission Studio & Earth-to-Moon Telemetry UI (DOM-only, zero innerHTML).
 *
 * Consumes live outputs from SpaceshipMissionEngine via window.omniEngAPI or
 * window.omnieng.domains.aerospace (`designSpaceshipVehicle` and
 * `simulateEarthToMoonMission`) and drives 3D stack / interior / cislunar
 * mission rendering via Viewport3D (`renderNasaSpaceRocket3D`,
 * `setAerospaceCutaway`, `setExplodeFactor`, `renderSpaceshipMission3D`).
 *
 * All outputs carry experimental diagnostic framing only; no flight readiness
 * or independent standards review is implied.
 */
'use strict';

(function attachSpaceshipMissionStudioUI(globalScope) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VALID_TABS = Object.freeze(['overview', 'propulsion', 'avionics', 'thermal', 'eclss']);

  const PRESET_DEFAULTS = Object.freeze({
    lunar_crew_heavy: Object.freeze({
      presetId: 'lunar_crew_heavy',
      label: 'Artemis-Class Cislunar Crew Stack',
      stage1Propellant: 'methalox',
      stage2Propellant: 'hydrolox',
      smPropellant: 'mmh_nto',
      tpsMaterial: 'avcoat',
      hullMaterial: 'al_li_2195',
      chamberPressureBar: 215,
      chamberPressureBarS2: 105,
      chamberPressureBarSM: 20,
      expansionRatioS1: 25,
      expansionRatioS2: 85,
      expansionRatioSM: 50,
      stage1ThrustN: 15.8e6,
      stage2ThrustN: 2.05e6,
      smThrustN: 45000,
      stage1PropellantMassKg: 790000,
      stage2PropellantMassKg: 160000,
      smPropellantMassKg: 9500,
      vehicleDiameterM: 7.4,
      tankWallThicknessMm: 12.5,
      tpsThicknessMm: 60,
      crewCount: 4,
      missionDurationDays: 14,
      payloadMassKg: 4500
    }),
    cislunar_methalox: Object.freeze({
      presetId: 'cislunar_methalox',
      label: 'Methalox Heavy Cislunar Architecture',
      stage1Propellant: 'methalox',
      stage2Propellant: 'methalox',
      smPropellant: 'methalox',
      tpsMaterial: 'pica_x',
      hullMaterial: 'al_li_2195',
      chamberPressureBar: 230,
      chamberPressureBarS2: 120,
      chamberPressureBarSM: 45,
      expansionRatioS1: 28,
      expansionRatioS2: 90,
      expansionRatioSM: 60,
      stage1ThrustN: 21.0e6,
      stage2ThrustN: 2.7e6,
      smThrustN: 65000,
      stage1PropellantMassKg: 1060000,
      stage2PropellantMassKg: 245000,
      smPropellantMassKg: 16500,
      vehicleDiameterM: 8.2,
      tankWallThicknessMm: 13.5,
      tpsThicknessMm: 55,
      crewCount: 4,
      missionDurationDays: 14,
      payloadMassKg: 4500
    }),
    leo_kerolox_crew: Object.freeze({
      presetId: 'leo_kerolox_crew',
      label: 'Kerolox Crew LEO / Transfer Baseline',
      stage1Propellant: 'kerolox',
      stage2Propellant: 'kerolox',
      smPropellant: 'mmh_nto',
      tpsMaterial: 'pica_x',
      hullMaterial: 'al_li_2195',
      chamberPressureBar: 210,
      chamberPressureBarS2: 100,
      chamberPressureBarSM: 20,
      expansionRatioS1: 22,
      expansionRatioS2: 80,
      expansionRatioSM: 45,
      stage1ThrustN: 8.8e6,
      stage2ThrustN: 1.1e6,
      smThrustN: 32000,
      stage1PropellantMassKg: 440000,
      stage2PropellantMassKg: 98000,
      smPropellantMassKg: 7500,
      vehicleDiameterM: 5.2,
      tankWallThicknessMm: 8.5,
      tpsThicknessMm: 55,
      crewCount: 4,
      missionDurationDays: 14,
      payloadMassKg: 4500
    }),
    apollo_lm_parametric: Object.freeze({
      presetId: 'apollo_lm_parametric',
      label: 'Apollo LM Compact Lunar Lander / Ascent',
      stage1Propellant: 'kerolox',
      stage2Propellant: 'hydrolox',
      smPropellant: 'mmh_nto',
      tpsMaterial: 'avcoat',
      hullMaterial: 'al_7075_t6',
      chamberPressureBar: 180,
      chamberPressureBarS2: 95,
      chamberPressureBarSM: 18,
      expansionRatioS1: 20,
      expansionRatioS2: 65,
      expansionRatioSM: 48,
      stage1ThrustN: 7.2e6,
      stage2ThrustN: 1.05e6,
      smThrustN: 45000,
      stage1PropellantMassKg: 350000,
      stage2PropellantMassKg: 78000,
      smPropellantMassKg: 10500,
      vehicleDiameterM: 4.8,
      tankWallThicknessMm: 8.0,
      tpsThicknessMm: 55,
      crewCount: 2,
      missionDurationDays: 12,
      payloadMassKg: 2500
    })
  });

  const PROPELLANT_OPTIONS = Object.freeze([
    Object.freeze({
      key: 'methalox',
      label: 'LCH4 / LOX (Methalox)',
      rhoFuel: 422.4,
      rhoOx: 1141,
      ofRatio: 3.5,
      plume: '#38bdf8'
    }),
    Object.freeze({
      key: 'hydrolox',
      label: 'LH2 / LOX (Hydrolox)',
      rhoFuel: 70.8,
      rhoOx: 1141,
      ofRatio: 5.5,
      plume: '#a78bfa'
    }),
    Object.freeze({
      key: 'kerolox',
      label: 'RP-1 / LOX (Kerolox)',
      rhoFuel: 810.0,
      rhoOx: 1141,
      ofRatio: 2.56,
      plume: '#fb923c'
    }),
    Object.freeze({
      key: 'mmh_nto',
      label: 'MMH / NTO (Hypergolic)',
      rhoFuel: 880.0,
      rhoOx: 1450,
      ofRatio: 1.65,
      plume: '#c084fc'
    })
  ]);

  const TPS_OPTIONS = Object.freeze([
    Object.freeze({ key: 'avcoat', label: 'Avcoat 5026-39/HC-G' }),
    Object.freeze({ key: 'pica_x', label: 'PICA-X Phenolic Carbon' })
  ]);

  const HULL_OPTIONS = Object.freeze([
    Object.freeze({ key: 'al_li_2195', label: 'Al-Li 2195-T8' }),
    Object.freeze({ key: 'al_7075_t6', label: 'Al 7075-T6' }),
    Object.freeze({ key: 'ti_6al_4v', label: 'Ti-6Al-4V Grade 5' }),
    Object.freeze({ key: 'im7_8552_cfrp', label: 'IM7 / 8552 CFRP' }),
    Object.freeze({ key: 'inconel_718', label: 'Inconel 718 (UNS N07718)' }),
    Object.freeze({ key: 'maraging_300', label: 'Maraging Steel 300' })
  ]);

  const LAUNCH_SITE_OPTIONS = Object.freeze({
    ksc_lc39a: Object.freeze({
      id: 'ksc_lc39a',
      label: 'Kennedy Space Center LC-39A (28.57 deg N)',
      latDeg: 28.573,
      lonDeg: -80.649,
      defaultAzimuthDeg: 90
    }),
    boca_chica: Object.freeze({
      id: 'boca_chica',
      label: 'Starbase Boca Chica Pad A (26.00 deg N)',
      latDeg: 25.997,
      lonDeg: -97.157,
      defaultAzimuthDeg: 93
    }),
    vandenberg_slc4: Object.freeze({
      id: 'vandenberg_slc4',
      label: 'Vandenberg SFB SLC-4E (34.63 deg N)',
      latDeg: 34.632,
      lonDeg: -120.611,
      defaultAzimuthDeg: 185
    }),
    kourou_ela3: Object.freeze({
      id: 'kourou_ela3',
      label: 'Guiana Space Centre ELA-3 (5.24 deg N)',
      latDeg: 5.236,
      lonDeg: -52.768,
      defaultAzimuthDeg: 90
    })
  });

  function numFmt(val, digits = 1, fallback = 'n/a') {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return n.toFixed(digits);
  }

  function formatDuration(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s)) return 'n/a';
    if (s < 600) return `${s.toFixed(0)} s`;
    if (s < 7200) return `${(s / 60).toFixed(1)} min`;
    if (s < 172800) return `${(s / 3600).toFixed(2)} hr`;
    return `${(s / 86400).toFixed(2)} d`;
  }

  function createDefaultParams() {
    const preset = PRESET_DEFAULTS.lunar_crew_heavy;
    const site = LAUNCH_SITE_OPTIONS.ksc_lc39a;
    return {
      presetId: preset.presetId,
      stage1Propellant: preset.stage1Propellant,
      stage2Propellant: preset.stage2Propellant,
      smPropellant: preset.smPropellant,
      tpsMaterial: preset.tpsMaterial,
      hullMaterial: preset.hullMaterial,
      chamberPressureBar: preset.chamberPressureBar,
      chamberPressureBarS2: preset.chamberPressureBarS2,
      chamberPressureBarSM: preset.chamberPressureBarSM,
      expansionRatioS1: preset.expansionRatioS1,
      expansionRatioS2: preset.expansionRatioS2,
      expansionRatioSM: preset.expansionRatioSM,
      stage1ThrustN: preset.stage1ThrustN,
      stage2ThrustN: preset.stage2ThrustN,
      smThrustN: preset.smThrustN,
      stage1PropellantMassKg: preset.stage1PropellantMassKg,
      stage2PropellantMassKg: preset.stage2PropellantMassKg,
      smPropellantMassKg: preset.smPropellantMassKg,
      vehicleDiameterM: preset.vehicleDiameterM,
      tankWallThicknessMm: preset.tankWallThicknessMm,
      tpsThicknessMm: preset.tpsThicknessMm,
      crewCount: preset.crewCount,
      missionDurationDays: preset.missionDurationDays,
      payloadMassKg: preset.payloadMassKg,
      launchSiteId: site.id,
      launchLatDeg: site.latDeg,
      launchLonDeg: site.lonDeg,
      launchAzimuthDeg: site.defaultAzimuthDeg,
      windSpeedMps: 12,
      windDirectionDeg: 270,
      jetStreamSpeedMps: 38,
      targetOrbitKm: 185,
      enableEarthRotation: true,
      enableMoonGravity: true
    };
  }

  class SpaceshipMissionStudioUI {
    constructor(options = {}) {
      this.doc = options.document || (typeof document !== 'undefined' ? document : null);
      this.modalContainer = options.modalContainer || options.container || null;
      this.inspectorContainer = options.inspectorContainer || null;
      this.tabsBar = options.tabsBar || null;
      this.tabButtons = options.tabButtons || null;
      this.viewport = options.viewport || null;
      this.api = options.api || null;
      this.onSelectPart = typeof options.onSelectPart === 'function' ? options.onSelectPart : null;
      this.onLog = typeof options.onLog === 'function' ? options.onLog : null;
      this.onOpenStudioModal = typeof options.onOpenStudioModal === 'function' ? options.onOpenStudioModal : null;
      this.onAfter3DRender = typeof options.onAfter3DRender === 'function' ? options.onAfter3DRender : null;

      this.params = createDefaultParams();
      if (options.params && typeof options.params === 'object') {
        this.setParams(options.params, { silent: true });
      }
      this.activeTab = VALID_TABS.includes(options.activeTab) ? options.activeTab : 'overview';
      this.designResult = null;
      this.simResult = null;
      this.catalogs = null;
      this.bomSearchQuery = '';
      this.cutaway = false;
      this.explodeFactor = 0;
      this.scrubFraction = 1.0;
      this.current3DMode = 'full_stack';
      this.lastError = null;
      this.statusMessage = 'Ready for experimental vehicle sizing and Earth-to-Moon simulation.';
      this.isRunningDesign = false;
      this.isRunningSim = false;
      this.destroyed = false;

      this._designSeq = 0;
      this._simSeq = 0;
      this._modalElements = null;
      this._inspectorElements = null;
      this._modalRoot = null;
      this._inspectorRoot = null;
      this._themeListenerAttached = false;
      this._onThemeChange = null;

      // Mounting builds DOM controls only and renders no vehicle geometry;
      // 3D is produced only by an explicit runDesign/runSimulation (after a
      // successful mission-engine call) or a design-backed switch3DView.
      if (this.inspectorContainer) {
        this.mountInspector(this.inspectorContainer);
      }
      if (options.autoMount && this.modalContainer) {
        this.renderInto(this.modalContainer, this.activeTab);
      }
    }

    _themeMode() {
      const body = this.doc?.body || (typeof document !== 'undefined' ? document.body : null);
      if (body?.classList?.contains?.('theme-light')) return 'light';
      if (body?.classList?.contains?.('theme-high-contrast')) return 'high-contrast';
      return 'slate';
    }

    _svgPalette() {
      const mode = this._themeMode();
      if (mode === 'light') {
        return {
          bg: '#ffffff',
          border: '#cbd5e1',
          grid: '#e2e8f0',
          axisText: '#475569',
          textStrong: '#0f172a',
          textMuted: '#475569',
          trackBg: '#e2e8f0',
          ringStroke: '#0f172a',
          refLine: '#64748b',
          refText: '#334155',
          markerLine: '#dc2626',
          markerText: '#b91c1c',
          scrubLine: '#0f172a',
          seriesA: '#0284c7',
          seriesB: '#15803d',
          seriesC: '#b45309',
          seriesD: '#6d28d9',
          seriesE: '#c2410c',
          ispVac: '#0284c7',
          ispSl: '#0369a1',
          dvBar: '#15803d'
        };
      }
      if (mode === 'high-contrast') {
        return {
          bg: '#000000',
          border: '#64748b',
          grid: 'rgba(255, 255, 255, 0.24)',
          axisText: '#e2e8f0',
          textStrong: '#ffffff',
          textMuted: '#e2e8f0',
          trackBg: '#1e293b',
          ringStroke: '#ffffff',
          refLine: '#e2e8f0',
          refText: '#ffffff',
          markerLine: '#ff5252',
          markerText: '#ff8a8a',
          scrubLine: '#ffffff',
          seriesA: '#38bdf8',
          seriesB: '#4ade80',
          seriesC: '#fde047',
          seriesD: '#c4b5fd',
          seriesE: '#fb923c',
          ispVac: '#38bdf8',
          ispSl: '#60a5fa',
          dvBar: '#4ade80'
        };
      }
      return {
        bg: '#0b1220',
        border: '#334155',
        grid: '#1e293b',
        axisText: '#94a3b8',
        textStrong: '#f8fafc',
        textMuted: '#cbd5e1',
        trackBg: '#1e293b',
        ringStroke: '#f8fafc',
        refLine: '#94a3b8',
        refText: '#cbd5e1',
        markerLine: '#ef4444',
        markerText: '#fca5a5',
        scrubLine: '#f8fafc',
        seriesA: '#38bdf8',
        seriesB: '#22c55e',
        seriesC: '#f59e0b',
        seriesD: '#a78bfa',
        seriesE: '#fb923c',
        ispVac: '#38bdf8',
        ispSl: '#0ea5e9',
        dvBar: '#22c55e'
      };
    }

    static async runQuickDesign(api, params = { presetId: 'lunar_crew_heavy' }) {
      const fn =
        api?.designSpaceshipVehicle ||
        api?.domains?.aerospace?.designSpaceshipVehicle ||
        (typeof window !== 'undefined' &&
          (window.omniEngAPI?.designSpaceshipVehicle || window.omnieng?.domains?.aerospace?.designSpaceshipVehicle));
      if (typeof fn !== 'function') {
        return {
          success: false,
          status: 'unavailable',
          error: { message: 'Spaceship design API is unavailable in this session.' }
        };
      }
      return fn(params);
    }

    _el(tag, className = '', text = null, attrs = null) {
      const node = this.doc.createElement(tag);
      if (className) node.className = className;
      if (text !== null && text !== undefined) node.textContent = String(text);
      if (attrs && typeof attrs === 'object') {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === null) continue;
          if (k === 'value') node.value = String(v);
          else if (k === 'type') node.type = String(v);
          else if (k === 'checked') node.checked = Boolean(v);
          else if (k === 'disabled') node.disabled = Boolean(v);
          else if (k === 'title') node.title = String(v);
          else if (k === 'placeholder') node.placeholder = String(v);
          else node.setAttribute?.(k, String(v));
        }
      }
      return node;
    }

    _svgEl(tag, attrs = null, text = null) {
      const node =
        typeof this.doc.createElementNS === 'function'
          ? this.doc.createElementNS(SVG_NS, tag)
          : this.doc.createElement(tag);
      if (attrs && typeof attrs === 'object') {
        for (const [k, v] of Object.entries(attrs)) {
          if (v !== undefined && v !== null) node.setAttribute?.(k, String(v));
        }
      }
      if (text !== null && text !== undefined) node.textContent = String(text);
      return node;
    }

    _resolveApiMethod(name) {
      if (this.api && typeof this.api[name] === 'function') return this.api[name].bind(this.api);
      if (this.api?.domains?.aerospace && typeof this.api.domains.aerospace[name] === 'function') {
        return this.api.domains.aerospace[name].bind(this.api.domains.aerospace);
      }
      if (typeof globalScope !== 'undefined') {
        if (globalScope.omniEngAPI && typeof globalScope.omniEngAPI[name] === 'function') {
          return globalScope.omniEngAPI[name].bind(globalScope.omniEngAPI);
        }
        if (
          globalScope.omnieng?.domains?.aerospace &&
          typeof globalScope.omnieng.domains.aerospace[name] === 'function'
        ) {
          return globalScope.omnieng.domains.aerospace[name].bind(globalScope.omnieng.domains.aerospace);
        }
      }
      return null;
    }

    _buildDesignPayload() {
      const p = this.params;
      return {
        presetId: p.presetId,
        stage1Propellant: p.stage1Propellant,
        stage2Propellant: p.stage2Propellant,
        smPropellant: p.smPropellant,
        tpsMaterial: p.tpsMaterial,
        hullMaterial: p.hullMaterial,
        chamberPressureBar: Number(p.chamberPressureBar),
        chamberPressureBarS2: Number(p.chamberPressureBarS2),
        chamberPressureBarSM: Number(p.chamberPressureBarSM),
        expansionRatioS1: Number(p.expansionRatioS1),
        expansionRatioS2: Number(p.expansionRatioS2),
        expansionRatioSM: Number(p.expansionRatioSM),
        stage1ThrustN: Number(p.stage1ThrustN),
        stage2ThrustN: Number(p.stage2ThrustN),
        smThrustN: Number(p.smThrustN),
        stage1PropellantMassKg: Number(p.stage1PropellantMassKg),
        stage2PropellantMassKg: Number(p.stage2PropellantMassKg),
        smPropellantMassKg: Number(p.smPropellantMassKg),
        vehicleDiameterM: Number(p.vehicleDiameterM),
        tankWallThicknessMm: Number(p.tankWallThicknessMm),
        tpsThicknessMm: Number(p.tpsThicknessMm),
        crewCount: Math.max(1, Math.round(Number(p.crewCount) || 4)),
        missionDurationDays: Number(p.missionDurationDays),
        payloadMassKg: Number(p.payloadMassKg)
      };
    }

    _buildSimulationPayload() {
      const p = this.params;
      const payload = {
        ...this._buildDesignPayload(),
        launchSiteId: p.launchSiteId,
        siteId: p.launchSiteId,
        launchLatDeg: Number(p.launchLatDeg),
        launchLonDeg: Number(p.launchLonDeg),
        launchAzimuthDeg: Number(p.launchAzimuthDeg),
        windSpeedMps: Number(p.windSpeedMps),
        windDirectionDeg: Number(p.windDirectionDeg),
        jetStreamSpeedMps: Number(p.jetStreamSpeedMps),
        targetOrbitKm: Number(p.targetOrbitKm),
        enableEarthRotation: Boolean(p.enableEarthRotation),
        enableMoonGravity: Boolean(p.enableMoonGravity)
      };
      if (this.designResult?.design) {
        payload.design = this.designResult.design;
      }
      return payload;
    }

    getRenderOptions() {
      return {
        vehicleDesign: this.designResult?.design || this.simResult?.design || null,
        propellant: this.params.stage1Propellant,
        stage1Propellant: this.params.stage1Propellant,
        stage2Propellant: this.params.stage2Propellant,
        smPropellant: this.params.smPropellant,
        tpsMaterial: this.params.tpsMaterial,
        hullMaterial: this.params.hullMaterial,
        cutaway: this.cutaway,
        explodeFactor: this.explodeFactor
      };
    }

    setActiveTab(tab) {
      const resolved = VALID_TABS.includes(tab) ? tab : 'overview';
      this.activeTab = resolved;
      const btns =
        this.tabButtons ||
        (this.tabsBar?.querySelectorAll ? this.tabsBar.querySelectorAll('.palette-filter-chip') : null) ||
        (this.doc?.querySelectorAll ? this.doc.querySelectorAll('#nasa-ship-filter-bar .palette-filter-chip') : null);
      if (btns && typeof btns.forEach === 'function') {
        btns.forEach((b) => {
          const isMatch = b.getAttribute?.('data-ship-tab') === resolved;
          b.classList?.toggle('active', isMatch);
        });
      }
      if (this._modalRoot && this._modalElements?.tabBody) {
        this._renderActiveTabBody();
      } else if (this.modalContainer) {
        this.renderInto(this.modalContainer, resolved);
      }
      return resolved;
    }

    setParams(patch = {}, opts = {}) {
      if (!patch || typeof patch !== 'object') return this.params;
      const next = { ...this.params };
      if (patch.presetId && patch.presetId !== this.params.presetId) {
        const presetSrc = this.catalogs?.presets?.[patch.presetId] || PRESET_DEFAULTS[patch.presetId];
        if (presetSrc) {
          for (const key of [
            'stage1Propellant',
            'stage2Propellant',
            'smPropellant',
            'tpsMaterial',
            'hullMaterial',
            'chamberPressureBar',
            'chamberPressureBarS2',
            'chamberPressureBarSM',
            'expansionRatioS1',
            'expansionRatioS2',
            'expansionRatioSM',
            'stage1ThrustN',
            'stage2ThrustN',
            'smThrustN',
            'stage1PropellantMassKg',
            'stage2PropellantMassKg',
            'smPropellantMassKg',
            'vehicleDiameterM',
            'tankWallThicknessMm',
            'tpsThicknessMm',
            'crewCount',
            'missionDurationDays',
            'payloadMassKg'
          ]) {
            if (presetSrc[key] !== undefined) next[key] = presetSrc[key];
          }
        }
      }
      if (patch.launchSiteId && patch.launchSiteId !== this.params.launchSiteId) {
        const siteSrc = this.catalogs?.launchSites?.[patch.launchSiteId] || LAUNCH_SITE_OPTIONS[patch.launchSiteId];
        if (siteSrc) {
          next.launchLatDeg = siteSrc.latDeg;
          next.launchLonDeg = siteSrc.lonDeg;
          next.launchAzimuthDeg = siteSrc.defaultAzimuthDeg;
        }
      }
      Object.assign(next, patch);
      this.params = next;
      if (!opts.silent) {
        this._syncAllInputsFromState();
      }
      return this.params;
    }

    _syncAllInputsFromState() {
      const syncMap = (refs) => {
        if (!refs?.controls) return;
        for (const [key, input] of Object.entries(refs.controls)) {
          if (!input || !Object.hasOwn(this.params, key)) continue;
          const val = this.params[key];
          if (input.getAttribute?.('type') === 'checkbox' || input.type === 'checkbox') {
            input.checked = Boolean(val);
          } else {
            input.value = String(val);
          }
        }
      };
      syncMap(this._inspectorElements);
      syncMap(this._modalElements);
    }

    async runDesign(options = {}) {
      if (this.destroyed) return null;
      if (this.isRunningDesign) {
        this.statusMessage = 'Design already running; ignoring duplicate request.';
        this.syncInspectorHost();
        this._syncModalStatus();
        return null;
      }
      const fn = this._resolveApiMethod('designSpaceshipVehicle');
      if (!fn) {
        this.lastError = 'Spaceship vehicle design API (designSpaceshipVehicle) is unavailable in this session.';
        this.statusMessage = this.lastError;
        this.syncInspectorHost();
        this._syncModalStatus();
        return { success: false, status: 'unavailable', error: { message: this.lastError } };
      }

      const seq = ++this._designSeq;
      this.isRunningDesign = true;
      this.lastError = null;
      this.statusMessage = 'Running NASA CEA propulsion, SP-8007 tanks, ECLSS, and TPS ablation design...';
      this.syncInspectorHost();
      this._syncModalStatus();

      try {
        const res = await fn(this._buildDesignPayload());
        if (seq !== this._designSeq || this.destroyed) return res;
        if (!res || res.success !== true || !res.design) {
          this.lastError = res?.error?.message || 'Spaceship vehicle design returned unsuccessful status.';
          this.statusMessage = this.lastError;
          this.syncInspectorHost();
          this._syncModalStatus();
          return res || { success: false, status: 'error', error: { message: this.lastError } };
        }
        this.designResult = res;
        if (res.catalogs) this.catalogs = res.catalogs;
        const d = res.design;
        this.statusMessage = `Design ready: ${(d.massBreakdown.totalLiftoffMassKg / 1000).toFixed(1)} t liftoff, T/W ${d.massBreakdown.liftoffTwr.toFixed(2)}, ideal dV ${(d.deltaVBudget.totalIdealMs / 1000).toFixed(2)} km/s (${d.components.length} BOM parts).`;

        if (
          options.update3D !== false &&
          this.viewport &&
          typeof this.viewport.renderNasaSpaceRocket3D === 'function'
        ) {
          const targetMode =
            this.current3DMode === 'spacecraft_interior' || this.current3DMode === 'engine_macro'
              ? this.current3DMode
              : 'full_stack';
          await this.viewport.renderNasaSpaceRocket3D(targetMode, this.getRenderOptions());
          this.current3DMode = targetMode;
          this.onAfter3DRender?.(targetMode);
        }

        if (options.log !== false) {
          this.onLog?.(`[Spaceship Studio] ${this.statusMessage}`);
        }
        this.syncInspectorHost();
        this._syncModalView();
        return res;
      } catch (err) {
        if (seq !== this._designSeq) return null;
        this.lastError = err?.message || String(err);
        this.statusMessage = `Design error: ${this.lastError}`;
        this.syncInspectorHost();
        this._syncModalStatus();
        return { success: false, status: 'error', error: { message: this.lastError } };
      } finally {
        if (seq === this._designSeq) this.isRunningDesign = false;
      }
    }

    async runSimulation(options = {}) {
      if (this.destroyed) return null;
      if (this.isRunningSim) {
        this.statusMessage = 'Simulation already running; ignoring duplicate request.';
        this.syncInspectorHost();
        this._syncModalStatus();
        return null;
      }
      const fn = this._resolveApiMethod('simulateEarthToMoonMission');
      if (!fn) {
        this.lastError = 'Earth-to-Moon simulation API (simulateEarthToMoonMission) is unavailable in this session.';
        this.statusMessage = this.lastError;
        this.syncInspectorHost();
        this._syncModalStatus();
        return { success: false, status: 'unavailable', error: { message: this.lastError } };
      }

      const seq = ++this._simSeq;
      this.isRunningSim = true;
      this.lastError = null;
      this.statusMessage =
        'Integrating 3D ECI Earth rotation, atmospheric wind shear, and cislunar 3-body Moon trajectory...';
      this.syncInspectorHost();
      this._syncModalStatus();

      try {
        const res = await fn(this._buildSimulationPayload());
        if (seq !== this._simSeq || this.destroyed) return res;
        if (!res || res.success !== true || !Array.isArray(res.trajectory)) {
          this.lastError = res?.error?.message || 'Earth-to-Moon mission simulation did not return trajectory frames.';
          this.statusMessage = this.lastError;
          this.syncInspectorHost();
          this._syncModalStatus();
          return res || { success: false, status: 'error', error: { message: this.lastError } };
        }
        this.simResult = res;
        if (res.design) {
          this.designResult = {
            ...(this.designResult || {
              success: true,
              status: 'ok',
              validationLevel: res.validationLevel || 'experimental'
            }),
            design: res.design
          };
        }
        const m = res.mission || {};
        const moonText = m.lunarEncounterAchieved
          ? `Moon min dist ${numFmt(m.minMoonDistKm, 0)} km (periselene ${numFmt(m.periseleneAltKm, 0)} km, LOI ${m.lunarOrbitCapturePossible ? 'possible' : 'dV short'})`
          : `No lunar SOI encounter (min dist ${numFmt(m.minMoonDistKm, 0)} km)`;
        this.statusMessage = `Mission sim complete (${res.trajectory.length} frames): Orbit ${res.orbitAchieved ? 'YES' : 'NO'}, Max-Q ${numFmt((res.loads?.maxQPa || 0) / 1000, 1)} kPa, ${moonText}.`;

        if (
          options.update3D !== false &&
          this.viewport &&
          typeof this.viewport.renderSpaceshipMission3D === 'function'
        ) {
          this.viewport.renderSpaceshipMission3D(res, this.scrubFraction);
          this.current3DMode = 'mission_3d';
          this.onAfter3DRender?.('mission_3d');
        }

        if (options.log !== false) {
          this.onLog?.(`[Earth-to-Moon Sim] ${this.statusMessage}`);
        }
        this.syncInspectorHost();
        this._syncModalView();
        this._updateScrubberReadout();
        return res;
      } catch (err) {
        if (seq !== this._simSeq) return null;
        this.lastError = err?.message || String(err);
        this.statusMessage = `Simulation error: ${this.lastError}`;
        this.syncInspectorHost();
        this._syncModalStatus();
        return { success: false, status: 'error', error: { message: this.lastError } };
      } finally {
        if (seq === this._simSeq) this.isRunningSim = false;
      }
    }

    async applySuggestion(suggestion) {
      const patch = suggestion?.parameterPatch || suggestion?.suggestedPatch || null;
      if (!patch || typeof patch !== 'object') return false;
      this.setParams(patch);
      this.statusMessage = `Applied advisor patch: ${Object.entries(patch)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}`;
      this.onLog?.(`[Design Advisor] ${this.statusMessage}`);
      const designRes = await this.runDesign({ update3D: true, log: false });
      const simFn = this._resolveApiMethod('simulateEarthToMoonMission');
      if (simFn) {
        await this.runSimulation({ update3D: this.current3DMode === 'mission_3d', log: false });
      }
      this.syncInspectorHost();
      this._syncModalView();
      return Boolean(designRes?.success);
    }

    setCutaway(enabled) {
      this.cutaway = Boolean(enabled);
      if (this.viewport && typeof this.viewport.setAerospaceCutaway === 'function') {
        this.viewport.setAerospaceCutaway(this.cutaway);
      }
      if (this._modalElements?.cutawayBtn) {
        this._modalElements.cutawayBtn.classList?.toggle('active', this.cutaway);
        this._modalElements.cutawayBtn.textContent = this.cutaway ? 'Cutaway: ON' : 'Cutaway: OFF';
      }
      return this.cutaway;
    }

    setExplode(factor) {
      const f = Math.max(0, Math.min(1, Number.isFinite(Number(factor)) ? Number(factor) : 0));
      this.explodeFactor = f;
      if (this.viewport && typeof this.viewport.setExplodeFactor === 'function') {
        this.viewport.setExplodeFactor(f);
      }
      if (this._modalElements?.explodeInput) {
        this._modalElements.explodeInput.value = String(Math.round(f * 100));
      }
      if (this._modalElements?.explodeVal) {
        this._modalElements.explodeVal.textContent = `${Math.round(f * 100)}%`;
      }
      return f;
    }

    setScrubFraction(fraction) {
      const f = Math.max(0, Math.min(1, Number.isFinite(Number(fraction)) ? Number(fraction) : 1.0));
      this.scrubFraction = f;
      if (
        this.viewport?.currentMesh?.userData &&
        typeof this.viewport.currentMesh.userData.updateMissionFrame === 'function'
      ) {
        this.viewport.currentMesh.userData.updateMissionFrame(f);
      }
      if (this._modalElements?.scrubberInput) {
        this._modalElements.scrubberInput.value = String(Math.round(f * 100));
      }
      this._updateScrubberReadout();
      if (this.activeTab === 'avionics' && this._modalElements?.tabBody) {
        this._renderActiveTabBody();
      }
      return f;
    }

    _getInterpolatedFrame(fraction = this.scrubFraction) {
      const traj = this.simResult?.trajectory;
      if (!Array.isArray(traj) || traj.length === 0) return null;
      const f = Math.max(0, Math.min(1, Number(fraction) || 0));
      const idxF = f * Math.max(0, traj.length - 1);
      const i0 = Math.floor(idxF);
      const i1 = Math.min(traj.length - 1, i0 + 1);
      const alpha = idxF - i0;
      const a = traj[i0];
      const b = traj[i1];
      const pick = alpha >= 0.5 ? b : a;
      return {
        t: (a.t || 0) + ((b.t || 0) - (a.t || 0)) * alpha,
        phase: pick.phase || 'Transit',
        altKm: (a.altKm || 0) + ((b.altKm || 0) - (a.altKm || 0)) * alpha,
        speedMps: (a.speedMps || 0) + ((b.speedMps || 0) - (a.speedMps || 0)) * alpha,
        windMps: (a.windMps || 0) + ((b.windMps || 0) - (a.windMps || 0)) * alpha,
        qPa: (a.qPa || 0) + ((b.qPa || 0) - (a.qPa || 0)) * alpha,
        moonDistKm:
          Number.isFinite(a.moonDistKm) && Number.isFinite(b.moonDistKm)
            ? a.moonDistKm + (b.moonDistKm - a.moonDistKm) * alpha
            : pick.moonDistKm
      };
    }

    _updateScrubberReadout() {
      const el = this._modalElements?.scrubberReadout;
      if (!el) return;
      const frame = this._getInterpolatedFrame(this.scrubFraction);
      if (!frame) {
        el.textContent = 'No mission frames yet (run simulation to scrub Earth-to-Moon trajectory).';
        return;
      }
      el.textContent =
        `${Math.round(this.scrubFraction * 100)}% | t=${formatDuration(frame.t)} | ${frame.phase}` +
        ` | Alt ${numFmt(frame.altKm, 1)} km | V ${numFmt(frame.speedMps, 0)} m/s` +
        ` | Wind ${numFmt(frame.windMps, 1)} m/s | Moon ${numFmt(frame.moonDistKm, 0)} km`;
    }

    async switch3DView(mode) {
      if (!this.viewport) return;
      if (mode === 'mission_3d') {
        if (!this.simResult) {
          await this.runSimulation({ update3D: true });
          return;
        }
        if (typeof this.viewport.renderSpaceshipMission3D === 'function') {
          this.viewport.renderSpaceshipMission3D(this.simResult, this.scrubFraction);
          this.current3DMode = 'mission_3d';
          this.onAfter3DRender?.('mission_3d');
        }
        return;
      }
      const target = mode === 'spacecraft_interior' || mode === 'engine_macro' ? mode : 'full_stack';
      // No mock geometry on view selection alone: the rocket stack is
      // rendered only after a design has actually been computed (via the
      // Run Vehicle Design button / runDesign) or a simulation supplied one.
      const hasDesign = Boolean(this.designResult?.design || this.simResult?.design);
      if (!hasDesign) {
        this.statusMessage = 'Run vehicle design to render the 3D stack (no design computed yet).';
        this.syncInspectorHost();
        this._syncModalStatus();
        return false;
      }
      if (typeof this.viewport.renderNasaSpaceRocket3D === 'function') {
        await this.viewport.renderNasaSpaceRocket3D(target, this.getRenderOptions());
        this.current3DMode = target;
        this.onAfter3DRender?.(target);
      }
    }

    async focusBomComponent(comp) {
      if (!comp) return null;
      const wantsInterior = comp.stage === 'Crew Module' && this.current3DMode === 'spacecraft_interior';
      const targetMode = wantsInterior ? 'spacecraft_interior' : 'full_stack';
      const isMissionScene = this.viewport?.currentMesh?.userData?.assemblyId === 'MISSION-EARTH-MOON-3D';
      if (this.viewport && (!this.viewport.currentMesh || isMissionScene || this.current3DMode === 'mission_3d')) {
        await this.switch3DView(targetMode);
      }

      let matchedObj = null;
      const root = this.viewport?.currentMesh;
      if (root && typeof root.traverse === 'function') {
        const pn = comp.partNumber ? String(comp.partNumber) : '';
        const cid = comp.componentId || comp.id || '';
        root.traverse((node) => {
          if (matchedObj || !node?.userData) return;
          const ud = node.userData;
          if (
            (cid && (ud.componentId === cid || ud.id === cid)) ||
            (pn && (ud.partNumber === pn || String(ud.partNumber || '').startsWith(pn)))
          ) {
            matchedObj = node;
          }
        });
      }

      if (matchedObj && typeof this.viewport?.selectPart === 'function') {
        this.viewport.selectPart(matchedObj);
      }

      const props = {
        ...(matchedObj && typeof this.viewport?.getPartProperties === 'function'
          ? this.viewport.getPartProperties(matchedObj)
          : {}),
        name: comp.name,
        partName: comp.name,
        partNumber: comp.partNumber || comp.id,
        componentId: comp.componentId || comp.id,
        materialName: comp.materialName,
        subsystem: comp.stage,
        category: comp.category || comp.subsystem,
        massKg: comp.massKg,
        thicknessMm: comp.thicknessMm,
        operatingTempK: comp.operatingTempK,
        operatingPressure: Number.isFinite(comp.operatingPressurePa)
          ? `${(comp.operatingPressurePa / 1e5).toFixed(2)} bar`
          : undefined,
        safetyFactor: comp.safetyFactor,
        notes: comp.notes,
        userData: matchedObj?.userData || {
          componentId: comp.componentId || comp.id,
          partNumber: comp.partNumber || comp.id,
          partName: comp.name,
          materialName: comp.materialName,
          massKg: comp.massKg,
          thicknessMm: comp.thicknessMm,
          operatingTempK: comp.operatingTempK,
          safetyFactor: comp.safetyFactor,
          notes: comp.notes
        }
      };
      this.onSelectPart?.(props);
      this.onLog?.(`[BOM Focus] Highlighted ${comp.name} (${comp.materialName}, ${numFmt(comp.massKg, 1)} kg).`);
      return props;
    }

    // -----------------------------------------------------------------------
    // Left Aerospace Inspector Compact Host
    // -----------------------------------------------------------------------

    mountInspector(hostEl) {
      if (!this.doc || !hostEl) return null;
      this.inspectorContainer = hostEl;

      const root = this._el('div', 'spaceship-inspector-host');
      root.setAttribute?.('data-panel', 'spaceship-inspector');

      const titleRow = this._el('div', 'param-group-title');
      const titleSpan = this._el('span', '', 'Spaceship Mission Studio');
      const badgeSpan = this._el('span', 'tag', 'Experimental');
      titleRow.append(titleSpan, badgeSpan);
      root.appendChild(titleRow);

      const controls = {};
      const makeGridRow = (labelText, inputEl) => {
        const row = this._el('div', 'spaceship-inspector-field');
        const lbl = this._el('label', 'spaceship-inspector-label', labelText);
        row.append(lbl, inputEl);
        return row;
      };

      const makeSelect = (key, optionsList) => {
        const sel = this._el('select', 'inspector-select prop-input-select spaceship-select');
        for (const opt of optionsList) {
          const o = this._el('option', '', opt.label, { value: opt.key });
          sel.appendChild(o);
        }
        sel.value = String(this.params[key]);
        sel.addEventListener('change', () => {
          this.setParams({ [key]: sel.value });
        });
        controls[key] = sel;
        return sel;
      };

      const presetOpts = Object.values(PRESET_DEFAULTS).map((p) => ({ key: p.presetId, label: p.label }));
      root.appendChild(makeGridRow('Mission Vehicle Preset', makeSelect('presetId', presetOpts)));

      const propGrid = this._el('div', 'spaceship-prop-grid');
      propGrid.appendChild(makeGridRow('S1 Propellant', makeSelect('stage1Propellant', PROPELLANT_OPTIONS)));
      propGrid.appendChild(makeGridRow('S2 Propellant', makeSelect('stage2Propellant', PROPELLANT_OPTIONS)));
      propGrid.appendChild(makeGridRow('SM Propellant', makeSelect('smPropellant', PROPELLANT_OPTIONS)));
      propGrid.appendChild(makeGridRow('TPS Heat Shield', makeSelect('tpsMaterial', TPS_OPTIONS)));
      root.appendChild(propGrid);

      const siteOpts = Object.values(LAUNCH_SITE_OPTIONS).map((s) => ({ key: s.id, label: s.label }));
      root.appendChild(makeGridRow('Launch Site', makeSelect('launchSiteId', siteOpts)));

      const envRow = this._el('div', 'spaceship-env-row');

      const windInput = this._el('input', 'prop-input spaceship-input', null, {
        type: 'number',
        value: String(this.params.windSpeedMps),
        min: '0',
        max: '120',
        step: '1'
      });
      windInput.addEventListener('change', () => {
        const v = Number(windInput.value);
        if (Number.isFinite(v) && v >= 0) this.setParams({ windSpeedMps: v });
      });
      controls.windSpeedMps = windInput;
      envRow.appendChild(makeGridRow('Surface Wind (m/s)', windInput));

      const togglesCol = this._el('div', 'spaceship-checks-col');
      const makeCheck = (key, labelText) => {
        const lbl = this._el('label', 'spaceship-check-label');
        const cb = this._el('input', '', null, { type: 'checkbox', checked: Boolean(this.params[key]) });
        cb.addEventListener('change', () => {
          this.setParams({ [key]: Boolean(cb.checked) });
        });
        controls[key] = cb;
        lbl.append(cb, this._el('span', '', labelText));
        return lbl;
      };
      togglesCol.append(makeCheck('enableEarthRotation', 'Earth Rot'), makeCheck('enableMoonGravity', 'Moon 3-Body'));
      envRow.appendChild(togglesCol);
      root.appendChild(envRow);

      const actionCol = this._el('div', 'spaceship-action-grid');
      const btnDesign = this._el('button', 'btn-primary spaceship-action-btn', 'Design & Update 3D Stack', {
        type: 'button'
      });
      btnDesign.addEventListener('click', () => this.runDesign({ update3D: true }));

      const btnSim = this._el('button', 'btn-secondary spaceship-action-btn', 'Launch Earth->Moon Sim', {
        type: 'button'
      });
      btnSim.addEventListener('click', () => this.runSimulation({ update3D: true }));

      const btnStudio = this._el(
        'button',
        'btn-secondary spaceship-action-btn spaceship-action-btn-full',
        'Open Spaceship Engineering Studio',
        { type: 'button' }
      );
      btnStudio.addEventListener('click', () => {
        if (this.onOpenStudioModal) {
          this.onOpenStudioModal(this.activeTab);
        } else if (typeof globalScope?.openNasaShipSpecModal === 'function') {
          globalScope.openNasaShipSpecModal(this.activeTab);
        }
      });

      actionCol.append(btnDesign, btnSim, btnStudio);
      root.appendChild(actionCol);

      const kpiStrip = this._el('div', 'spaceship-kpi-strip');
      root.appendChild(kpiStrip);

      const statusBanner = this._el('div', 'sample-status spaceship-status-banner', this.statusMessage);
      root.appendChild(statusBanner);

      this._inspectorRoot = root;
      this._inspectorElements = { controls, kpiStrip, statusBanner };
      hostEl.replaceChildren(root);
      this.syncInspectorHost();
      return root;
    }

    syncInspectorHost() {
      const refs = this._inspectorElements;
      if (!refs) return;
      this._syncAllInputsFromState();

      const d = this.designResult?.design || this.simResult?.design || null;
      const m = this.simResult?.mission || null;
      refs.kpiStrip.replaceChildren();
      const addKpi = (label, val, color = 'var(--fg-1)') => {
        const box = this._el('div', 'spaceship-kpi-item');
        const lEl = this._el('div', 'spaceship-kpi-label', label);
        const vEl = this._el('div', 'spaceship-kpi-value', val);
        if (vEl.style && color !== 'var(--fg-1)') vEl.style.color = color;
        box.append(lEl, vEl);
        refs.kpiStrip.appendChild(box);
      };

      if (d) {
        addKpi(
          'Liftoff / TWR',
          `${numFmt(d.massBreakdown.totalLiftoffMassKg / 1000, 0)} t | ${numFmt(d.massBreakdown.liftoffTwr, 2)}`
        );
        addKpi('Ideal dV', `${numFmt(d.deltaVBudget.totalIdealMs / 1000, 2)} km/s`);
        addKpi(
          'TPS Margin',
          `${numFmt(d.tpsAnalysis.safetyMarginMm, 1)} mm (${numFmt(d.tpsAnalysis.bondlinePeakK, 0)} K)`,
          d.tpsAnalysis.bondlineOK ? 'var(--ok)' : 'var(--err)'
        );
      } else {
        addKpi('Liftoff / TWR', 'Not computed');
        addKpi('Ideal dV', 'Not computed');
        addKpi('TPS Margin', 'Not computed');
      }

      if (m) {
        addKpi(
          'Moon Encounter',
          m.lunarEncounterAchieved ? `${numFmt(m.minMoonDistKm, 0)} km` : 'Missed SOI',
          m.lunarOrbitCapturePossible ? 'var(--ok)' : m.lunarEncounterAchieved ? 'var(--warn)' : 'var(--err)'
        );
      } else {
        addKpi('Moon Encounter', 'Run sim');
      }

      if (refs.statusBanner) {
        refs.statusBanner.textContent = this.lastError || this.statusMessage;
        if (refs.statusBanner.style) refs.statusBanner.style.color = this.lastError ? 'var(--err)' : '';
      }
    }

    // -----------------------------------------------------------------------
    // Full Spaceship Studio Modal Workspace (#nasa-ship-tab-content)
    // -----------------------------------------------------------------------

    renderInto(container, tab = this.activeTab) {
      if (!this.doc || !container) return null;
      this.modalContainer = container;
      if (VALID_TABS.includes(tab)) this.activeTab = tab;

      const needsMount = !this._modalRoot || this._modalRoot.parentNode !== container;
      if (needsMount) {
        this._buildModalWorkspace(container);
      }
      if (
        !this._themeListenerAttached &&
        typeof document !== 'undefined' &&
        typeof document.addEventListener === 'function'
      ) {
        this._themeListenerAttached = true;
        this._onThemeChange = () => {
          if (this.destroyed || (this.modalContainer && this.modalContainer.isConnected === false)) {
            if (typeof document.removeEventListener === 'function') {
              document.removeEventListener('omni:theme-change', this._onThemeChange);
            }
            this._onThemeChange = null;
            this._themeListenerAttached = false;
            return;
          }
          if (this._modalElements?.tabBody) {
            this._renderActiveTabBody();
          }
        };
        document.addEventListener('omni:theme-change', this._onThemeChange);
      }
      this._syncAllInputsFromState();
      this._syncModalStatus();
      this._updateScrubberReadout();
      this._renderActiveTabBody();
      return this._modalRoot;
    }

    _syncModalView() {
      this._syncAllInputsFromState();
      this._syncModalStatus();
      this._updateScrubberReadout();
      if (this._modalElements?.tabBody) {
        this._renderActiveTabBody();
      }
    }

    _syncModalStatus() {
      const el = this._modalElements?.statusBar;
      if (!el) return;
      el.textContent = this.lastError || this.statusMessage;
      el.classList?.toggle?.('status-error', Boolean(this.lastError));
      if (el.style) {
        el.style.borderColor = this.lastError ? 'var(--err)' : '';
        el.style.color = this.lastError ? 'var(--err)' : '';
      }
    }

    _buildModalWorkspace(container) {
      const root = this._el('div', 'spaceship-mission-studio-workspace');
      root.setAttribute?.('data-panel', 'spaceship-mission-studio');

      const statusBar = this._el('div', 'sample-status spaceship-status-bar', this.statusMessage);
      statusBar.setAttribute?.('role', 'status');
      root.appendChild(statusBar);

      // Shared Parameter Matrix
      const paramCard = this._el('div', 'spaceship-param-card');

      const controls = {};
      const addField = (parentGrid, key, labelText, builderFn) => {
        const wrap = this._el('div', 'spaceship-param-field');
        const lbl = this._el('label', 'spaceship-param-label', labelText);
        const ctrl = builderFn();
        controls[key] = ctrl;
        wrap.append(lbl, ctrl);
        parentGrid.appendChild(wrap);
        return ctrl;
      };

      const makeSelectCtrl = (key, opts) => {
        const sel = this._el('select', 'prop-input-select spaceship-select');
        for (const o of opts) sel.appendChild(this._el('option', '', o.label, { value: o.key }));
        sel.value = String(this.params[key]);
        sel.addEventListener('change', () => this.setParams({ [key]: sel.value }));
        return sel;
      };

      const makeNumCtrl = (key, step = '1', min = null, max = null) => {
        const inp = this._el('input', 'prop-input spaceship-input', null, {
          type: 'number',
          value: String(this.params[key]),
          step: String(step),
          ...(min !== null ? { min: String(min) } : {}),
          ...(max !== null ? { max: String(max) } : {})
        });
        inp.addEventListener('change', () => {
          const val = Number(inp.value);
          if (Number.isFinite(val)) this.setParams({ [key]: val });
        });
        return inp;
      };

      const row1 = this._el('div', 'spaceship-param-row spaceship-param-row-architectures');
      addField(row1, 'presetId', 'Preset Architecture', () =>
        makeSelectCtrl(
          'presetId',
          Object.values(PRESET_DEFAULTS).map((p) => ({ key: p.presetId, label: p.label }))
        )
      );
      addField(row1, 'stage1Propellant', 'Stage 1 Propellant', () =>
        makeSelectCtrl('stage1Propellant', PROPELLANT_OPTIONS)
      );
      addField(row1, 'stage2Propellant', 'Stage 2 Propellant', () =>
        makeSelectCtrl('stage2Propellant', PROPELLANT_OPTIONS)
      );
      addField(row1, 'smPropellant', 'SM Propellant', () => makeSelectCtrl('smPropellant', PROPELLANT_OPTIONS));
      addField(row1, 'tpsMaterial', 'TPS Material', () => makeSelectCtrl('tpsMaterial', TPS_OPTIONS));
      addField(row1, 'hullMaterial', 'Hull Alloy / Composite', () => makeSelectCtrl('hullMaterial', HULL_OPTIONS));
      paramCard.appendChild(row1);

      const row2 = this._el('div', 'spaceship-param-row spaceship-param-row-metrics');
      addField(row2, 'chamberPressureBar', 'S1 Pc (bar)', () => makeNumCtrl('chamberPressureBar', '5', 20, 400));
      addField(row2, 'expansionRatioS1', 'S1 Nozzle eps', () => makeNumCtrl('expansionRatioS1', '1', 5, 150));
      addField(row2, 'chamberPressureBarS2', 'S2 Pc (bar)', () => makeNumCtrl('chamberPressureBarS2', '5', 10, 350));
      addField(row2, 'expansionRatioS2', 'S2 Nozzle eps', () => makeNumCtrl('expansionRatioS2', '5', 10, 200));
      addField(row2, 'vehicleDiameterM', 'Diameter (m)', () => makeNumCtrl('vehicleDiameterM', '0.2', 2, 15));
      addField(row2, 'tankWallThicknessMm', 'Tank Wall (mm)', () => makeNumCtrl('tankWallThicknessMm', '0.5', 2, 40));
      addField(row2, 'tpsThicknessMm', 'TPS Thick (mm)', () => makeNumCtrl('tpsThicknessMm', '5', 10, 200));
      addField(row2, 'crewCount', 'Crew', () => makeNumCtrl('crewCount', '1', 1, 16));
      addField(row2, 'missionDurationDays', 'Days', () => makeNumCtrl('missionDurationDays', '1', 1, 180));
      addField(row2, 'payloadMassKg', 'Payload (kg)', () => makeNumCtrl('payloadMassKg', '250', 100, 100000));
      paramCard.appendChild(row2);

      const row3 = this._el('div', 'spaceship-param-row spaceship-param-row-launch');
      addField(row3, 'launchSiteId', 'Launch Site', () =>
        makeSelectCtrl(
          'launchSiteId',
          Object.values(LAUNCH_SITE_OPTIONS).map((s) => ({ key: s.id, label: s.label }))
        )
      );
      addField(row3, 'launchLatDeg', 'Lat (deg)', () => makeNumCtrl('launchLatDeg', '0.5', -90, 90));
      addField(row3, 'launchAzimuthDeg', 'Azimuth (deg)', () => makeNumCtrl('launchAzimuthDeg', '1', 0, 360));
      addField(row3, 'windSpeedMps', 'Sfc Wind (m/s)', () => makeNumCtrl('windSpeedMps', '1', 0, 150));
      addField(row3, 'windDirectionDeg', 'Wind Dir (deg)', () => makeNumCtrl('windDirectionDeg', '5', 0, 360));
      addField(row3, 'jetStreamSpeedMps', 'Jet Shear (m/s)', () => makeNumCtrl('jetStreamSpeedMps', '2', 0, 150));
      addField(row3, 'targetOrbitKm', 'Orbit (km)', () => makeNumCtrl('targetOrbitKm', '10', 90, 2000));

      const checksBox = this._el('div', 'spaceship-checks-box');
      const makeCheckBox = (key, txt) => {
        const lbl = this._el('label', 'spaceship-check-inline');
        const cb = this._el('input', '', null, { type: 'checkbox', checked: Boolean(this.params[key]) });
        cb.addEventListener('change', () => this.setParams({ [key]: Boolean(cb.checked) }));
        controls[key] = cb;
        lbl.append(cb, this._el('span', '', txt));
        return lbl;
      };
      checksBox.append(
        makeCheckBox('enableEarthRotation', 'Earth Rotation'),
        makeCheckBox('enableMoonGravity', 'Moon 3-Body')
      );
      row3.appendChild(checksBox);
      paramCard.appendChild(row3);
      root.appendChild(paramCard);

      // Action Toolbar & 3D Controls
      const toolbar = this._el('div', 'spaceship-toolbar');

      const mkBtn = (cls, label, handler) => {
        const b = this._el('button', `${cls} spaceship-toolbar-btn`, label, { type: 'button' });
        b.addEventListener('click', handler);
        return b;
      };

      toolbar.appendChild(
        mkBtn('btn-primary', 'Recompute Design & Update 3D Stack', () => this.runDesign({ update3D: true }))
      );
      toolbar.appendChild(
        mkBtn('btn-primary', 'Run Earth -> Moon Mission Simulation', () => this.runSimulation({ update3D: true }))
      );

      const cutawayBtn = mkBtn(
        `btn-secondary${this.cutaway ? ' active' : ''}`,
        this.cutaway ? 'Cutaway: ON' : 'Cutaway: OFF',
        () => this.setCutaway(!this.cutaway)
      );
      toolbar.appendChild(cutawayBtn);

      const explodeWrap = this._el('div', 'spaceship-explode-wrap');
      const explodeInput = this._el('input', 'spaceship-explode-slider', null, {
        type: 'range',
        min: '0',
        max: '100',
        value: String(Math.round(this.explodeFactor * 100))
      });
      const explodeVal = this._el('span', 'spaceship-explode-value', `${Math.round(this.explodeFactor * 100)}%`);
      explodeInput.addEventListener('input', () => this.setExplode(Number(explodeInput.value) / 100));
      explodeWrap.append(this._el('span', '', 'Explode:'), explodeInput, explodeVal);
      toolbar.appendChild(explodeWrap);

      toolbar.appendChild(mkBtn('btn-secondary', 'View 3D Stack', () => this.switch3DView('full_stack')));
      toolbar.appendChild(mkBtn('btn-secondary', 'View Interior', () => this.switch3DView('spacecraft_interior')));
      toolbar.appendChild(
        mkBtn('btn-secondary', 'View Earth->Moon 3D Trajectory', () => this.switch3DView('mission_3d'))
      );
      root.appendChild(toolbar);

      // Trajectory Timeline Scrubber Bar
      const scrubBar = this._el('div', 'spaceship-scrub-bar');
      const scrubLbl = this._el('span', 'spaceship-scrub-label', 'Mission Timeline Scrubber:');
      const scrubberInput = this._el('input', 'spaceship-scrub-slider', null, {
        type: 'range',
        min: '0',
        max: '100',
        value: String(Math.round(this.scrubFraction * 100))
      });
      const scrubberReadout = this._el('span', 'spaceship-scrub-readout', 'Run simulation to scrub trajectory frames.');
      scrubberInput.addEventListener('input', () => {
        this.setScrubFraction(Number(scrubberInput.value) / 100);
      });
      scrubBar.append(scrubLbl, scrubberInput, scrubberReadout);
      root.appendChild(scrubBar);

      const tabBody = this._el('div', 'spaceship-tab-body');
      tabBody.setAttribute?.('data-role', 'tab-body');
      root.appendChild(tabBody);

      this._modalRoot = root;
      this._modalElements = {
        statusBar,
        controls,
        cutawayBtn,
        explodeInput,
        explodeVal,
        scrubberInput,
        scrubberReadout,
        tabBody
      };
      container.replaceChildren(root);
      return root;
    }

    _makeSectionCard(title, badge = null) {
      const card = this._el('div', 'spaceship-section-card');
      const hdr = this._el('div', 'spaceship-section-header');
      const hTitle = this._el('div', 'spaceship-section-title', title);
      hdr.appendChild(hTitle);
      if (badge) {
        const b = this._el('span', 'tag', badge);
        hdr.appendChild(b);
      }
      card.appendChild(hdr);
      return card;
    }

    _makeKpiGrid(items) {
      const grid = this._el('div', 'spaceship-kpi-grid');
      for (const item of items) {
        const box = this._el('div', 'spaceship-kpi-card');
        const lbl = this._el('div', 'spaceship-kpi-card-label', item.label);
        const val = this._el('div', 'spaceship-kpi-card-value', item.value);
        if (val.style && item.color) val.style.color = item.color;
        box.append(lbl, val);
        if (item.sub) {
          const sub = this._el('div', 'spaceship-kpi-card-sub', item.sub);
          box.appendChild(sub);
        }
        grid.appendChild(box);
      }
      return grid;
    }

    _makeSimpleTable(headers, rows) {
      const wrap = this._el('div', 'spaceship-table-wrap');
      const table = this._el('table', 'spaceship-table');
      const thead = this._el('thead', 'spaceship-table-head');
      const htr = this._el('tr', 'spaceship-table-head-row');
      for (const h of headers) {
        const th = this._el('th', 'spaceship-table-th', h);
        if (th.style) {
          th.style.position = 'sticky';
          th.style.top = '0';
          th.style.zIndex = '1';
        }
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      table.appendChild(thead);
      const tbody = this._el('tbody', 'spaceship-table-body');
      for (const r of rows) {
        const tr = this._el('tr', 'spaceship-table-row');
        for (const cell of r) {
          const td = this._el('td', 'spaceship-table-td');
          if (cell && typeof cell === 'object' && cell.tagName) td.appendChild(cell);
          else td.textContent = String(cell ?? '');
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      return wrap;
    }

    _renderEmptyActionCard(message, primaryLabel, onPrimary) {
      const card = this._makeSectionCard('Computation Needed', 'Experimental Diagnostic');
      const p = this._el('div', 'spaceship-empty-msg', message);
      const btn = this._el('button', 'btn-primary spaceship-empty-btn', primaryLabel, { type: 'button' });
      btn.addEventListener('click', onPrimary);
      card.append(p, btn);
      return card;
    }

    _renderActiveTabBody() {
      const body = this._modalElements?.tabBody;
      if (!body) return;
      body.replaceChildren();
      const d = this.designResult?.design || this.simResult?.design || null;
      const s = this.simResult || null;

      if (this.activeTab === 'overview') {
        this._renderOverviewTab(body, d, s);
      } else if (this.activeTab === 'propulsion') {
        this._renderPropulsionTab(body, d);
      } else if (this.activeTab === 'avionics') {
        this._renderAvionicsTab(body, d, s);
      } else if (this.activeTab === 'thermal') {
        this._renderThermalTab(body, d, s);
      } else if (this.activeTab === 'eclss') {
        this._renderEclssTab(body, d);
      }
    }

    // -----------------------------------------------------------------------
    // Tab 1: Overview (Mass, Stage dV, BOM Table, Design Advisor)
    // -----------------------------------------------------------------------

    _renderOverviewTab(body, d, s) {
      if (!d) {
        body.appendChild(
          this._renderEmptyActionCard(
            'Run vehicle design to size stages, materials, NASA CEA engines, SP-8007 tanks, ECLSS, and TPS heat shield.',
            'Compute Vehicle Design',
            () => this.runDesign({ update3D: true })
          )
        );
        return;
      }

      const P = this._svgPalette();
      const mb = d.massBreakdown;
      const dv = d.deltaVBudget;
      const reqDvMs =
        s?.mission?.loiDeltaVMs && Number.isFinite(s.mission.loiDeltaVMs) ? 9300 + 3150 + s.mission.loiDeltaVMs : 13350;

      const archCard = this._makeSectionCard(
        `${d.inputs.name} — Mass Breakdown & Stage Delta-V Budget`,
        `${d.inputs.presetId}`
      );
      archCard.appendChild(
        this._makeKpiGrid([
          {
            label: 'Total Liftoff Mass',
            value: `${numFmt(mb.totalLiftoffMassKg / 1000, 1)} t`,
            sub: `Dry ${numFmt(mb.totalDryMassKg / 1000, 1)} t`
          },
          {
            label: 'Liftoff T/W Ratio',
            value: numFmt(mb.liftoffTwr, 2),
            color: mb.liftoffTwr >= 1.2 ? 'var(--ok)' : 'var(--warn)',
            sub: `${numFmt(d.engines.s1.totalThrustSLN / 1e6, 2)} MN SL`
          },
          {
            label: 'S1 / S2 / SM Mass',
            value: `${numFmt(mb.s1PropellantMassKg / 1000, 0)} / ${numFmt(mb.s2PropellantMassKg / 1000, 0)} / ${numFmt(mb.smPropellantMassKg / 1000, 1)} t`,
            sub: `CM ${numFmt(mb.cmDryMassKg / 1000, 2)} t | PL ${numFmt(mb.payloadMassKg / 1000, 2)} t`
          },
          {
            label: 'Total Ideal Delta-V',
            value: `${numFmt(dv.totalIdealMs, 0)} m/s`,
            color: dv.totalIdealMs >= reqDvMs ? 'var(--ok)' : 'var(--warn)',
            sub: `Est Ascent+TLI+LOI req ~${numFmt(reqDvMs, 0)} m/s`
          }
        ])
      );

      // Stage Delta-V visual bars
      const dvBars = this._el('div', 'spaceship-dv-bars');
      const dvTotal = Math.max(dv.totalIdealMs, reqDvMs, 1);
      for (const item of [
        { label: `Stage 1 (${d.engines.s1.propellantName})`, val: dv.s1IdealMs, color: P.seriesA },
        { label: `Stage 2 (${d.engines.s2.propellantName})`, val: dv.s2IdealMs, color: P.seriesD },
        { label: `Service Module (${d.engines.sm.propellantName})`, val: dv.smIdealMs, color: P.seriesB }
      ]) {
        const row = this._el('div', 'spaceship-dv-row');
        const lbl = this._el('span', 'spaceship-dv-label', item.label);
        const track = this._el('div', 'spaceship-dv-track');
        const fill = this._el('div', 'spaceship-dv-fill');
        if (fill.style) {
          fill.style.width = `${Math.min(100, (item.val / dvTotal) * 100).toFixed(1)}%`;
          fill.style.background = item.color;
        }
        track.appendChild(fill);
        const num = this._el('span', 'spaceship-dv-value', `${numFmt(item.val, 0)} m/s`);
        row.append(lbl, track, num);
        dvBars.appendChild(row);
      }
      archCard.appendChild(dvBars);
      body.appendChild(archCard);

      // Interactive BOM Table
      const bomCard = this._makeSectionCard(
        "What It's Made Of — Interactive Materials & Components BOM",
        `${d.components.length} assemblies`
      );
      const filterRow = this._el('div', 'spaceship-filter-row');
      const searchInput = this._el('input', 'prop-input spaceship-bom-search', null, {
        type: 'search',
        placeholder: 'Filter BOM by component, stage, material, or category...',
        value: this.bomSearchQuery
      });
      const bomTableHost = this._el('div', 'spaceship-bom-table-host');
      const renderBomRows = () => {
        const q = this.bomSearchQuery.trim().toLowerCase();
        const filtered = d.components.filter((c) => {
          if (!q) return true;
          const hay =
            `${c.name} ${c.stage} ${c.category || c.subsystem || ''} ${c.materialName} ${c.partNumber || ''}`.toLowerCase();
          return hay.includes(q);
        });
        const rows = filtered.map((comp) => {
          const focusBtn = this._el('button', 'btn-secondary spaceship-focus-btn', 'Focus 3D', { type: 'button' });
          focusBtn.addEventListener('click', () => this.focusBomComponent(comp));
          const sfColor =
            comp.safetyFactor >= 1.4 ? 'var(--ok)' : comp.safetyFactor >= 1.0 ? 'var(--warn)' : 'var(--err)';
          const sfSpan = this._el('span', 'spaceship-sf-badge', numFmt(comp.safetyFactor, 2));
          if (sfSpan.style) sfSpan.style.color = sfColor;
          return [
            `${comp.name} (${comp.partNumber || comp.id})`,
            `${comp.stage} · ${comp.category || comp.subsystem || 'Part'}`,
            comp.materialName,
            numFmt(comp.massKg, 1),
            numFmt(comp.thicknessMm, 1),
            numFmt(comp.operatingTempK, 0),
            sfSpan,
            focusBtn
          ];
        });
        bomTableHost.replaceChildren(
          this._makeSimpleTable(
            [
              'Component',
              'Stage & Subsystem',
              'Material Alloy / Composite',
              'Mass (kg)',
              'Thick (mm)',
              'Temp (K)',
              'SF',
              '3D'
            ],
            rows
          )
        );
      };
      searchInput.addEventListener('input', () => {
        this.bomSearchQuery = searchInput.value;
        renderBomRows();
      });
      filterRow.appendChild(searchInput);
      bomCard.append(filterRow, bomTableHost);
      renderBomRows();
      body.appendChild(bomCard);

      // Design Improvement Advisor
      const suggestions =
        Array.isArray(s?.suggestions) && s.suggestions.length > 0 ? s.suggestions : d.suggestions || [];
      const advCard = this._makeSectionCard('Design Improvement Advisor', `${suggestions.length} findings`);
      for (const sug of suggestions) {
        const sevColor =
          sug.severity === 'critical' ? 'var(--err)' : sug.severity === 'warning' ? 'var(--warn)' : 'var(--ok)';
        const box = this._el('div', 'spaceship-advisor-card');
        box.setAttribute?.(
          'data-severity',
          sug.severity === 'critical' ? 'critical' : sug.severity === 'warning' ? 'warning' : 'ok'
        );
        if (box.style) box.style.borderLeftColor = sevColor;
        const top = this._el('div', 'spaceship-advisor-top');
        const title = this._el(
          'div',
          'spaceship-advisor-title',
          `[${String(sug.severity || 'info').toUpperCase()}] ${sug.subsystem} — ${sug.title}`
        );
        if (title.style) title.style.color = sevColor;
        top.appendChild(title);
        if (sug.parameterPatch || sug.suggestedPatch) {
          const patchBtn = this._el('button', 'btn-primary spaceship-patch-btn', 'Apply Improvement Patch', {
            type: 'button'
          });
          patchBtn.addEventListener('click', () => this.applySuggestion(sug));
          top.appendChild(patchBtn);
        }
        const findEl = this._el('div', 'spaceship-advisor-finding', sug.finding);
        const recEl = this._el('div', 'spaceship-advisor-rec', `Recommendation: ${sug.recommendation}`);
        box.append(top, findEl, recEl);
        advCard.appendChild(box);
      }
      body.appendChild(advCard);
    }

    // -----------------------------------------------------------------------
    // Tab 2: Propulsion (Fuel Chemistry, Tanks, Cooling & SVG Comparison)
    // -----------------------------------------------------------------------

    _renderPropulsionTab(body, d) {
      if (!d) {
        body.appendChild(
          this._renderEmptyActionCard(
            'Run vehicle design to compute NASA CEA chamber thermochemistry, Bartz regenerative cooling, and SP-8007 tank sizing.',
            'Compute Propulsion & Tanks',
            () => this.runDesign({ update3D: true })
          )
        );
        return;
      }

      const P = this._svgPalette();
      const engines = [
        { id: 'S1', eng: d.engines.s1, tank: d.tanks.s1 },
        { id: 'S2', eng: d.engines.s2, tank: d.tanks.s2 },
        { id: 'SM', eng: d.engines.sm, tank: d.tanks.sm }
      ];

      const engCard = this._makeSectionCard(
        'Engine Cycle, NASA CEA Thermochemistry & Cooling',
        'GRCop-84 / Inconel 718 / Nb C-103'
      );
      const engRows = engines.map(({ id, eng }) => {
        let tpaText = 'Pressure-fed';
        if (eng.turbopump) {
          const pumpW = eng.turbopump.pump?.powerPump;
          const cavM = eng.turbopump.cavitation?.margin;
          tpaText = Number.isFinite(pumpW)
            ? `${numFmt(pumpW / 1e6, 2)} MW (NPSH ${numFmt(cavM, 2)}x)`
            : 'Turbopump active';
        }
        return [
          `${id}: ${eng.stageLabel} (${eng.engineCount}x)`,
          eng.propellantName,
          `${numFmt(eng.pcBar, 0)} bar / eps ${numFmt(eng.expansionRatio, 0)}`,
          `${numFmt(eng.IspVac, 1)} / ${numFmt(eng.IspSL, 1)} s`,
          `${numFmt(eng.cStarMS, 0)} m/s`,
          `${numFmt(eng.TcK, 0)} K (g=${numFmt(eng.gamma, 3)})`,
          `${eng.cooling.mode} | ${numFmt(eng.cooling.peakHeatFluxMWm2, 1)} MW/m2 | Wall ${numFmt(eng.cooling.hotWallMaxK, 0)} K`,
          tpaText
        ];
      });
      engCard.appendChild(
        this._makeSimpleTable(
          [
            'Stage',
            'Propellant',
            'Pc / Expansion',
            'Isp Vac / SL',
            'c*',
            'Tc / gamma',
            'Cooling & Peak Flux',
            'Turbopump'
          ],
          engRows
        )
      );
      body.appendChild(engCard);

      const tankCard = this._makeSectionCard(
        'Cryogenic Propellant Tanks, NASA SP-8007 Buckling & He COPVs',
        d.inputs.hullMaterial
      );
      const tankRows = engines.map(({ id, tank }) => {
        const b = tank.buckling;
        const sfCol = b.marginOfSafety >= 0.25 ? 'var(--ok)' : b.marginOfSafety >= 0 ? 'var(--warn)' : 'var(--err)';
        const sfSpan = this._el('span', 'spaceship-sf-badge', `${numFmt(b.marginOfSafety * 100, 1)}%`);
        if (sfSpan.style) sfSpan.style.color = sfCol;
        return [
          `${id} (${tank.propellantKey})`,
          `${numFmt(tank.mOxKg / 1000, 1)} t / ${numFmt(tank.mFuelKg / 1000, 1)} t`,
          `${numFmt(tank.oxTank.volumeM3, 1)} / ${numFmt(tank.fuelTank.volumeM3, 1)} m3`,
          `${numFmt(tank.combinedTankHeightM, 1)} m`,
          `${numFmt(tank.tankMetalMassKg, 0)} kg (MLI ${numFmt(tank.mliMassKg, 0)} kg)`,
          `${numFmt(Math.max(tank.oxTank.hoopStressMPa, tank.fuelTank.hoopStressMPa), 1)} MPa (SF ${numFmt(tank.governingTankHoopSF, 2)})`,
          sfSpan,
          `${tank.copv.bottleCount}x @ ${numFmt(tank.copv.storagePressureMPa, 0)} MPa (${numFmt(tank.copv.heliumMassKg, 1)} kg He)`
        ];
      });
      tankCard.appendChild(
        this._makeSimpleTable(
          [
            'Stage',
            'LOX / Fuel Mass',
            'Tank Vol (Ox/Fu)',
            'Stack H',
            'Tank + MLI Mass',
            'Hoop Stress / SF',
            'SP-8007 MS',
            'He COPV'
          ],
          tankRows
        )
      );
      body.appendChild(tankCard);

      // SVG Chart: Isp, Stage dV, Bulk Density & Plume Swatch
      const chartCard = this._makeSectionCard(
        'Propellant Chemistry — Isp, Stage Delta-V, Fuel Bulk Density & Plume Swatch',
        'SVG'
      );
      const svg = this._svgEl('svg', {
        class: 'spaceship-telemetry-svg',
        viewBox: '0 0 640 205',
        preserveAspectRatio: 'xMidYMid meet',
        width: '100%'
      });
      if (svg.style) {
        svg.style.background = P.bg;
        svg.style.borderColor = P.border;
        svg.style.aspectRatio = '640 / 205';
      }

      const maxIsp = Math.max(...engines.map((e) => e.eng.IspVac), 500);
      const maxRho = 1000;
      const dvByStage = { S1: d.deltaVBudget.s1IdealMs, S2: d.deltaVBudget.s2IdealMs, SM: d.deltaVBudget.smIdealMs };
      const maxDv = Math.max(d.deltaVBudget.s1IdealMs, d.deltaVBudget.s2IdealMs, d.deltaVBudget.smIdealMs, 5000);

      svg.appendChild(
        this._svgEl(
          'text',
          { x: 16, y: 20, fill: P.axisText, 'font-size': '10' },
          'Stage Specific Impulse (Vac/SL), Delta-V, Fuel Bulk Density & Exhaust Plume Color'
        )
      );

      engines.forEach(({ id, eng }, idx) => {
        const y0 = 36 + idx * 54;
        const propMeta = PROPELLANT_OPTIONS.find((p) => p.key === eng.propellantKey) || PROPELLANT_OPTIONS[0];
        svg.appendChild(
          this._svgEl('circle', {
            cx: 26,
            cy: y0 + 20,
            r: 9,
            fill: propMeta.plume,
            stroke: P.ringStroke,
            'stroke-width': '1'
          })
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: 44, y: y0 + 16, fill: P.textStrong, 'font-size': '11', 'font-weight': '700' },
            `${id} · ${eng.propellantName}`
          )
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: 44, y: y0 + 30, fill: P.axisText, 'font-size': '9' },
            `O/F ${numFmt(propMeta.ofRatio, 2)} | rhoFuel ${numFmt(propMeta.rhoFuel, 0)} kg/m3`
          )
        );

        // Isp Vac bar
        const wVac = (eng.IspVac / maxIsp) * 160;
        const wSl = (eng.IspSL / maxIsp) * 160;
        svg.appendChild(this._svgEl('rect', { x: 215, y: y0 + 4, width: 160, height: 10, rx: 2, fill: P.trackBg }));
        svg.appendChild(
          this._svgEl('rect', { x: 215, y: y0 + 4, width: wVac.toFixed(1), height: 10, rx: 2, fill: P.ispVac })
        );
        svg.appendChild(this._svgEl('rect', { x: 215, y: y0 + 16, width: 160, height: 8, rx: 2, fill: P.trackBg }));
        svg.appendChild(
          this._svgEl('rect', {
            x: 215,
            y: y0 + 16,
            width: wSl.toFixed(1),
            height: 8,
            rx: 2,
            fill: P.ispSl,
            opacity: '0.68'
          })
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: 382, y: y0 + 13, fill: P.textMuted, 'font-size': '9' },
            `Isp ${numFmt(eng.IspVac, 0)}/${numFmt(eng.IspSL, 0)} s`
          )
        );

        // Stage dV & density bar
        const wDv = ((dvByStage[id] || 0) / maxDv) * 130;
        const wRho = Math.min(1, propMeta.rhoFuel / maxRho) * 130;
        svg.appendChild(this._svgEl('rect', { x: 475, y: y0 + 4, width: 130, height: 10, rx: 2, fill: P.trackBg }));
        svg.appendChild(
          this._svgEl('rect', { x: 475, y: y0 + 4, width: wDv.toFixed(1), height: 10, rx: 2, fill: P.dvBar })
        );
        svg.appendChild(this._svgEl('rect', { x: 475, y: y0 + 17, width: 130, height: 7, rx: 2, fill: P.trackBg }));
        svg.appendChild(
          this._svgEl('rect', { x: 475, y: y0 + 17, width: wRho.toFixed(1), height: 7, rx: 2, fill: propMeta.plume })
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: 475, y: y0 + 36, fill: P.axisText, 'font-size': '9' },
            `dV ${numFmt(dvByStage[id], 0)} m/s | rho ${numFmt(propMeta.rhoFuel, 0)} kg/m3`
          )
        );
      });
      chartCard.appendChild(svg);
      body.appendChild(chartCard);
    }

    // -----------------------------------------------------------------------
    // Tab 3: Avionics & Earth-to-Moon Flight Telemetry (3 SVG Plots)
    // -----------------------------------------------------------------------

    _renderAvionicsTab(body, d, s) {
      const avCard = this._makeSectionCard('Fault-Tolerant Avionics & Launch Environment', 'ARINC-653 + TMR 2oo3');
      const arinc = d?.avionics?.arinc653;
      const tmr = d?.avionics?.tmr;
      const er = s?.earthRotation;
      const loads = s?.loads;
      const m = s?.mission;
      const seco = s?.seco;
      const tli = s?.tli;

      avCard.appendChild(
        this._makeKpiGrid([
          {
            label: 'TMR 2oo3 Voter / ARINC-653',
            value: tmr ? `${tmr.systemState || 'NOMINAL'} | ${arinc?.valid ? 'Valid' : 'Check'}` : 'Design pending',
            sub: arinc ? `Major frame ${arinc.majorFrameMs} ms` : undefined
          },
          {
            label: 'Earth Rotation Boost',
            value: er ? `${er.enabled ? '+' : ''}${numFmt(er.vRotGainMps, 1)} m/s` : 'Run sim',
            sub: er
              ? `w_E=${er.omegaRadS.toExponential(3)} rad/s, g_c=${numFmt(er.centrifugalPadMps2, 3)} m/s2`
              : undefined
          },
          {
            label: 'Max-Q & Wind Bending',
            value: loads ? `${numFmt(loads.maxQPa / 1000, 1)} kPa @ ${numFmt(loads.maxQAltKm, 1)} km` : 'Run sim',
            color: loads && loads.maxQBucklingMargin >= 0 ? 'var(--ok)' : 'var(--err)',
            sub: loads
              ? `M${numFmt(loads.maxQMach, 2)} | a=${numFmt(loads.alphaAtMaxQDeg, 2)} deg | M=${numFmt(loads.maxBendingMomentNm / 1e6, 2)} MNm | S1/S2 MS ${numFmt(loads.maxQBucklingMarginS1 * 100, 0)}%/${numFmt(loads.maxQBucklingMarginS2 * 100, 0)}%`
              : undefined
          },
          {
            label: 'MECO / SECO Orbit & TLI',
            value: seco ? `${numFmt(seco.perigeeKm, 0)} x ${numFmt(seco.apogeeKm, 0)} km` : 'Run sim',
            color: s?.orbitAchieved ? 'var(--ok)' : 'var(--warn)',
            sub: tli
              ? `TLI dV ${numFmt(tli.deltaVMs, 0)} m/s (${numFmt(tli.burnDurationS, 0)} s)`
              : 'Orbit / TLI summary'
          },
          {
            label: '3-Body Moon Encounter',
            value: m
              ? m.lunarEncounterAchieved
                ? `Min ${numFmt(m.minMoonDistKm, 0)} km`
                : 'No SOI Encounter'
              : 'Run sim',
            color: m?.lunarOrbitCapturePossible
              ? 'var(--ok)'
              : m?.lunarEncounterAchieved
                ? 'var(--warn)'
                : 'var(--err)',
            sub: m
              ? `Periselene ${numFmt(m.periseleneAltKm, 0)} km | LOI ${numFmt(m.loiDeltaVMs, 0)} m/s | Rem ${numFmt(m.remainingDeltaVAfterTliMs, 0)} m/s`
              : undefined
          }
        ])
      );
      body.appendChild(avCard);

      if (!s || !Array.isArray(s.trajectory) || s.trajectory.length < 2) {
        body.appendChild(
          this._renderEmptyActionCard(
            'Run Earth-to-Moon simulation to inspect Earth rotation gain, tropospheric + jet-stream wind shear, Max-Q aerodynamic loads, and 3-body lunar encounter telemetry plots.',
            'Run Earth -> Moon Simulation',
            () => this.runSimulation({ update3D: true })
          )
        );
        return;
      }

      const P = this._svgPalette();
      const traj = s.trajectory;
      const frameNow = this._getInterpolatedFrame(this.scrubFraction);

      // Plot 1: Altitude (km) & Speed (km/s) vs Time
      body.appendChild(
        this._buildTelemetryLineChart({
          title: '1. Trajectory Altitude (km) & Inertial Speed (km/s) vs Mission Time',
          points: traj,
          xFn: (p) => p.t,
          xLabelFn: (v) => formatDuration(v),
          series: [
            { label: 'Altitude (km)', color: P.seriesA, yFn: (p) => p.altKm },
            { label: 'Speed (km/s)', color: P.seriesB, yFn: (p) => p.speedMps / 1000 }
          ],
          scrubX: frameNow ? frameNow.t : null
        })
      );

      // Plot 2: Wind Speed (m/s) & Dynamic Pressure q (kPa) during Ascent with Max-Q marker
      const ascentCutoff = Math.max((loads?.maxQTimeS || 70) * 2.5, 220);
      const ascentPts = traj.filter((p) => p.t <= ascentCutoff);
      const plot2Pts = ascentPts.length >= 2 ? ascentPts : traj.slice(0, Math.min(40, traj.length));
      body.appendChild(
        this._buildTelemetryLineChart({
          title: '2. Ascent Wind Shear (m/s) & Dynamic Pressure q (kPa) with Max-Q Marker',
          points: plot2Pts,
          xFn: (p) => p.t,
          xLabelFn: (v) => `${numFmt(v, 0)}s`,
          series: [
            { label: 'Dynamic Pressure q (kPa)', color: P.seriesC, yFn: (p) => (p.qPa || 0) / 1000 },
            { label: 'Wind Speed (m/s)', color: P.seriesD, yFn: (p) => p.windMps || 0 }
          ],
          markerX: loads?.maxQTimeS,
          markerLabel: loads ? `Max-Q ${numFmt(loads.maxQPa / 1000, 1)} kPa` : null,
          scrubX: frameNow && frameNow.t <= ascentCutoff ? frameNow.t : null
        })
      );

      // Plot 3: Spacecraft-to-Moon Distance (km) & Lunar SOI threshold
      body.appendChild(
        this._buildTelemetryLineChart({
          title: '3. Spacecraft-to-Moon Distance (km) & Lunar SOI Boundary (66,183 km)',
          points: traj,
          xFn: (p) => p.t,
          xLabelFn: (v) => formatDuration(v),
          series: [{ label: 'Moon Distance (km)', color: P.seriesA, yFn: (p) => p.moonDistKm || 0 }],
          refY: 66183,
          refSeriesIndex: 0,
          refLabel: 'Lunar SOI (66,183 km)',
          scrubX: frameNow ? frameNow.t : null
        })
      );
    }

    _buildTelemetryLineChart({
      title,
      points,
      xFn,
      xLabelFn,
      series,
      markerX = null,
      markerLabel = null,
      refY = null,
      refSeriesIndex = 0,
      refLabel = null,
      scrubX = null
    }) {
      const P = this._svgPalette();
      const card = this._makeSectionCard(title);
      const W = 640;
      const H = 165;
      const padL = 52;
      const padR = 52;
      const padT = 24;
      const padB = 26;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const svg = this._svgEl('svg', {
        class: 'spaceship-telemetry-svg',
        viewBox: `0 0 ${W} ${H}`,
        preserveAspectRatio: 'xMidYMid meet',
        width: '100%'
      });
      if (svg.style) {
        svg.style.background = P.bg;
        svg.style.borderColor = P.border;
        svg.style.aspectRatio = `${W} / ${H}`;
      }

      const xs = points.map(xFn);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs, minX + 1e-6);
      const toX = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;

      // Grid
      for (let g = 0; g <= 4; g++) {
        const gy = padT + (g / 4) * plotH;
        svg.appendChild(
          this._svgEl('line', { x1: padL, y1: gy, x2: W - padR, y2: gy, stroke: P.grid, 'stroke-width': '1' })
        );
      }

      series.forEach((sSpec, sIdx) => {
        const ys = points.map(sSpec.yFn);
        const includeRef = sIdx === refSeriesIndex && Number.isFinite(refY);
        let minY = Math.min(...ys, includeRef ? refY : Infinity);
        let maxY = Math.max(...ys, includeRef ? refY : -Infinity);
        if (!Number.isFinite(minY)) minY = 0;
        if (!Number.isFinite(maxY) || maxY <= minY) maxY = minY + 1;
        const toY = (y) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;

        if (includeRef) {
          const ry = toY(refY);
          svg.appendChild(
            this._svgEl('line', {
              x1: padL,
              y1: ry,
              x2: W - padR,
              y2: ry,
              stroke: P.refLine,
              'stroke-dasharray': '4 3',
              'stroke-width': '1'
            })
          );
          if (refLabel) {
            svg.appendChild(
              this._svgEl(
                'text',
                { x: padL + 4, y: Math.max(padT + 10, ry - 4), fill: P.refText, 'font-size': '9' },
                refLabel
              )
            );
          }
        }

        const step = Math.max(1, Math.floor(points.length / 180));
        const ptsAttr = [];
        for (let i = 0; i < points.length; i += step) {
          ptsAttr.push(`${toX(xs[i]).toFixed(1)},${toY(ys[i]).toFixed(1)}`);
        }
        if ((points.length - 1) % step !== 0) {
          const last = points.length - 1;
          ptsAttr.push(`${toX(xs[last]).toFixed(1)},${toY(ys[last]).toFixed(1)}`);
        }

        svg.appendChild(
          this._svgEl('polyline', {
            fill: 'none',
            stroke: sSpec.color,
            'stroke-width': '2',
            points: ptsAttr.join(' ')
          })
        );

        // Axis min/max labels
        const xAxisLabel = sIdx === 0 ? 4 : W - padR + 4;
        svg.appendChild(
          this._svgEl(
            'text',
            { x: xAxisLabel, y: padT + 8, fill: sSpec.color, 'font-size': '9' },
            numFmt(maxY, maxY > 100 ? 0 : 1)
          )
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: xAxisLabel, y: padT + plotH, fill: sSpec.color, 'font-size': '9' },
            numFmt(minY, minY > 100 ? 0 : 1)
          )
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: padL + sIdx * 210, y: 14, fill: sSpec.color, 'font-size': '10', 'font-weight': '600' },
            sSpec.label
          )
        );
      });

      if (Number.isFinite(markerX) && markerX >= minX && markerX <= maxX) {
        const mx = toX(markerX);
        svg.appendChild(
          this._svgEl('line', {
            x1: mx,
            y1: padT,
            x2: mx,
            y2: padT + plotH,
            stroke: P.markerLine,
            'stroke-dasharray': '3 3',
            'stroke-width': '1.2'
          })
        );
        if (markerLabel) {
          const flipLeft = mx > W - padR - 115;
          svg.appendChild(
            this._svgEl(
              'text',
              {
                x: flipLeft ? mx - 4 : mx + 4,
                y: padT + 12,
                'text-anchor': flipLeft ? 'end' : 'start',
                fill: P.markerText,
                'font-size': '9',
                'font-weight': '700'
              },
              markerLabel
            )
          );
        }
      }

      if (Number.isFinite(scrubX) && scrubX >= minX && scrubX <= maxX) {
        const sx = toX(scrubX);
        svg.appendChild(
          this._svgEl('line', {
            x1: sx,
            y1: padT,
            x2: sx,
            y2: padT + plotH,
            stroke: P.scrubLine,
            'stroke-width': '1.2',
            opacity: '0.75'
          })
        );
      }

      svg.appendChild(this._svgEl('text', { x: padL, y: H - 6, fill: P.axisText, 'font-size': '9' }, xLabelFn(minX)));
      svg.appendChild(
        this._svgEl(
          'text',
          { x: W - padR, y: H - 6, 'text-anchor': 'end', fill: P.axisText, 'font-size': '9' },
          xLabelFn(maxX)
        )
      );
      card.appendChild(svg);
      return card;
    }

    // -----------------------------------------------------------------------
    // Tab 4: Thermal (TPS Ablation, Bondline Soak & Active Radiators)
    // -----------------------------------------------------------------------

    _renderThermalTab(body, d, s) {
      if (!d) {
        body.appendChild(
          this._renderEmptyActionCard(
            'Run vehicle design to compute 1D transient lunar-return TPS ablation, bondline thermal soak, and Service Module radiator rejection.',
            'Compute Thermal & TPS',
            () => this.runDesign({ update3D: true })
          )
        );
        return;
      }

      const P = this._svgPalette();
      const tps = d.tpsAnalysis;
      const radComp = d.components.find((c) => c.id === 'sm-solar-radiators');
      const tpsCard = this._makeSectionCard(
        'Lunar-Return Ablative TPS & Service Module Active Radiators',
        tps.materialName
      );
      tpsCard.appendChild(
        this._makeKpiGrid([
          { label: 'TPS Material & Thickness', value: `${numFmt(tps.thicknessMm, 1)} mm`, sub: tps.materialName },
          {
            label: 'Peak Surface Temp',
            value: `${numFmt(tps.peakSurfaceTempK, 0)} K`,
            sub: 'Convective + Radiative entry pulse'
          },
          {
            label: 'Bondline Peak / Limit',
            value: `${numFmt(tps.bondlinePeakK, 1)} / ${numFmt(tps.bondlineLimitK, 1)} K`,
            color: tps.bondlineOK ? 'var(--ok)' : 'var(--err)',
            sub: tps.bondlineOK ? 'Bondline within limit' : 'Exceeds thermal limit'
          },
          {
            label: 'Recession & Margin',
            value: `${numFmt(tps.recessionMm, 2)} mm rec | ${numFmt(tps.safetyMarginMm, 1)} mm left`,
            color: tps.safetyMarginMm >= 5 ? 'var(--ok)' : 'var(--err)',
            sub: s?.reentryCheck ? 'Reentry check active' : 'Design-point check'
          },
          {
            label: 'Active Radiator / PV Area',
            value: `${numFmt(d.dimensions.radiatorAreaM2, 1)} m2 rad`,
            sub: radComp?.notes || `Solar ${numFmt(d.dimensions.solarArrayAreaM2, 1)} m2`
          }
        ])
      );
      body.appendChild(tpsCard);

      const hist = Array.isArray(tps.surfaceTempHistorySample) ? tps.surfaceTempHistorySample : [];
      if (hist.length >= 2) {
        body.appendChild(
          this._buildTelemetryLineChart({
            title: 'TPS Surface Temperature (Ts K) & Structural Bondline Thermal Soak (Tbond K) vs Time',
            points: hist,
            xFn: (p) => p.t,
            xLabelFn: (v) => `${numFmt(v, 0)}s`,
            series: [
              { label: 'Surface Ts (K)', color: P.seriesE, yFn: (p) => p.Ts },
              { label: 'Bondline Tbond (K)', color: P.seriesA, yFn: (p) => p.Tbond }
            ],
            refY: tps.bondlineLimitK || 523.15,
            refSeriesIndex: 1,
            refLabel: `Bondline Limit (${numFmt(tps.bondlineLimitK || 523.15, 2)} K)`
          })
        );
      }

      // TPS Ablation Margin Bar
      const marginCard = this._makeSectionCard('TPS Ablation Margin Breakdown');
      const totalThick = Math.max(tps.thicknessMm, 1);
      const recPct = Math.min(100, (tps.recessionMm / totalThick) * 100);
      const bar = this._el('div', 'spaceship-tps-margin-bar');
      const recSeg = this._el('div', 'spaceship-tps-recession');
      if (recSeg.style) recSeg.style.width = `${recPct.toFixed(1)}%`;
      const remSeg = this._el('div', 'spaceship-tps-virgin');
      if (remSeg.style) remSeg.style.width = `${(100 - recPct).toFixed(1)}%`;
      bar.append(recSeg, remSeg);
      const legend = this._el(
        'div',
        'spaceship-tps-legend',
        `Ablated/Charred Recession: ${numFmt(tps.recessionMm, 2)} mm (${numFmt(recPct, 1)}%) | Remaining Virgin Margin: ${numFmt(tps.safetyMarginMm, 2)} mm`
      );
      marginCard.append(bar, legend);
      body.appendChild(marginCard);
    }

    // -----------------------------------------------------------------------
    // Tab 5: ECLSS (Crew Cabin Interior, Sabatier Recovery & Mass SVG)
    // -----------------------------------------------------------------------

    _renderEclssTab(body, d) {
      if (!d) {
        body.appendChild(
          this._renderEmptyActionCard(
            'Run vehicle design to size crew cabin volume, O2/N2/H2O reserves, Sabatier CO2/H2O recovery, and internal pressure shell.',
            'Compute Crew & ECLSS',
            () => this.runDesign({ update3D: true })
          )
        );
        return;
      }

      const P = this._svgPalette();
      const eclss = d.eclss || {};
      const rates = eclss.ratesPerDay || {};
      const masses = eclss.masses || {};
      const eclssCard = this._makeSectionCard(
        'Crew Habitat & Closed-Loop Sabatier / Electrolysis ECLSS',
        `${d.inputs.crewCount} crew · ${d.inputs.missionDurationDays} days`
      );
      eclssCard.appendChild(
        this._makeKpiGrid([
          {
            label: 'Habitable Volume',
            value: `${numFmt(d.dimensions.habVolumeM3, 1)} m3`,
            sub: `CM ${numFmt(d.dimensions.cmDiameterM, 2)} m dia x ${numFmt(d.dimensions.cmHeightM, 2)} m`
          },
          {
            label: 'Loop Sustainability',
            value: eclss.verdictSustainable ? 'Sustainable' : 'Resupply Needed',
            color: eclss.verdictSustainable ? 'var(--ok)' : 'var(--warn)',
            sub: `Max residual ${eclss.residuals?.maxAbsKgPerDay !== undefined ? eclss.residuals.maxAbsKgPerDay.toExponential(1) : 'n/a'} kg/d`
          },
          {
            label: 'O2 / CO2 Daily Flux',
            value: `${numFmt(rates.o2Consumed, 2)} / ${numFmt(rates.co2Exhaled, 2)} kg/d`,
            sub: `Sabatier H2O ${numFmt(rates.sabatierWater, 2)} kg/d`
          },
          {
            label: 'O2 & H2O Mission Makeup',
            value: `${numFmt(masses.o2ConsumedByCrew_kg, 1)} kg O2 | ${numFmt(masses.makeupWaterFromStorage_kg, 1)} kg H2O`,
            sub: 'Net consumable mass balance'
          }
        ])
      );
      body.appendChild(eclssCard);

      // Crew Module component mass budget SVG
      const cmComps = d.components.filter((c) => c.stage === 'Crew Module');
      const maxMass = Math.max(...cmComps.map((c) => c.massKg || 0), 100);
      const svgCard = this._makeSectionCard('Crew Module Structural, Interior & ECLSS Mass Budget (SVG)');
      const svgH = 26 + cmComps.length * 26;
      const svg = this._svgEl('svg', {
        class: 'spaceship-telemetry-svg',
        viewBox: `0 0 640 ${svgH}`,
        preserveAspectRatio: 'xMidYMid meet',
        width: '100%'
      });
      if (svg.style) {
        svg.style.background = P.bg;
        svg.style.borderColor = P.border;
        svg.style.aspectRatio = `640 / ${svgH}`;
      }

      cmComps.forEach((c, idx) => {
        const y = 16 + idx * 26;
        const w = Math.max(4, ((c.massKg || 0) / maxMass) * 280);
        svg.appendChild(
          this._svgEl('text', { x: 12, y: y + 11, fill: P.textMuted, 'font-size': '10' }, c.name.slice(0, 42))
        );
        svg.appendChild(this._svgEl('rect', { x: 265, y: y + 1, width: 280, height: 12, rx: 2, fill: P.trackBg }));
        svg.appendChild(
          this._svgEl('rect', { x: 265, y: y + 1, width: w.toFixed(1), height: 12, rx: 2, fill: P.seriesA })
        );
        svg.appendChild(
          this._svgEl(
            'text',
            { x: 554, y: y + 11, fill: P.textStrong, 'font-size': '10', 'font-weight': '600' },
            `${numFmt(c.massKg, 0)} kg`
          )
        );
      });
      svgCard.appendChild(svg);
      body.appendChild(svgCard);
    }

    destroy() {
      this.destroyed = true;
      if (
        this._onThemeChange &&
        typeof document !== 'undefined' &&
        typeof document.removeEventListener === 'function'
      ) {
        document.removeEventListener('omni:theme-change', this._onThemeChange);
      }
      this._onThemeChange = null;
      this._themeListenerAttached = false;
      this._designSeq += 1;
      this._simSeq += 1;
      this._inspectorRoot = null;
      this._inspectorElements = null;
      this._modalRoot = null;
      this._modalElements = null;
    }
  }

  globalScope.SpaceshipMissionStudioUI = SpaceshipMissionStudioUI;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SpaceshipMissionStudioUI };
  }
})(typeof window !== 'undefined' ? window : globalThis);
