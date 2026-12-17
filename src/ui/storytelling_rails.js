/**
 * OmniEng Interactive Cinematic Storytelling Rails Engine
 * Inspired by wheresryan22/anatomy step-by-step breakdown & interactive inspect tours.
 *
 * Provides:
 * - 5-Stage narrative CAD article breakdown choreography
 * - Discrete keyframes: Overview -> Section Cut -> Exploded Internals -> Micro Fasteners -> Dynamics
 * - Tactile spring camera transitions and clip plane interpolation
 * - Automated tour playback with pause/resume and keyboard shortcuts
 *
 * Honesty note (FIP-37 suspect #6): these stages are camera/visualization
 * choreography. A stage computes no physics phenomena itself; phenomena are
 * shown only when that stage's resolved `phenomenaActive` is true (a
 * supportsPhenomena stage with CAD-backed geometry and active solver
 * phenomena data attached). Stage copy is worded accordingly.
 */

(function (root, factory) {
  const instance = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = instance;
  }
  if (typeof root !== 'undefined') {
    root.StorytellingRails = instance;
  }
  if (typeof window !== 'undefined') {
    window.StorytellingRails = instance;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_STAGES = [
    {
      id: 'overview',
      index: 0,
      title: 'Stage 1: Parametric B-Rep Assembly & Dimensional Envelope',
      subtitle:
        'Visualization of the CAD assembly and its dimensional envelope; tetrahedral mass properties, center-of-gravity rollup, and bounding-envelope telemetry are shown only when CAD-backed part data is attached. This stage computes no physics phenomena.',
      cameraTarget: { x: 0, y: 0, z: 0 },
      cameraPos: { x: 120, y: 90, z: 180 },
      explodeFactor: 0.0,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: true
    },
    {
      id: 'section_cut',
      index: 1,
      title: 'Stage 2: Meridional Section Cut & Internal Flowpath',
      subtitle:
        'Axial section-cut visualization of the modeled internal flowpath: GRCop-84 liner wall thickness, 120 milled Bartz regenerative cooling channels, and Inconel 718 structural jacket as geometry. No thermal or fluid solve runs in this stage.',
      cameraTarget: { x: 0, y: 0, z: 0 },
      cameraPos: { x: 0, y: 40, z: 150 },
      explodeFactor: 0.0,
      clippingEnabled: true,
      clipPlaneConstant: 0.0,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: true
    },
    {
      id: 'exploded_view',
      index: 2,
      title: 'Stage 3: Exploded Assembly & eBOM Part Hierarchy',
      subtitle:
        'Exploded-assembly visualization: axis separation revealing the modeled coaxial swirl injector dome, constant-circulation spiral volute turbopumps, and manifold collector rings. No kinematics or fluid solve runs in this stage.',
      cameraTarget: { x: 0, y: 10, z: 0 },
      cameraPos: { x: 140, y: 120, z: 220 },
      explodeFactor: 1.0,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: true
    },
    {
      id: 'micro_inspection',
      index: 3,
      title: 'Stage 4: Gimbal Bearing, Actuators & Injector Detail',
      subtitle:
        'Close-range visualization of the modeled Maraging 300 spherical thrust bearing, Al 7075-T6 ball-screw TVC actuators, and 72 coaxial swirl injector elements. No dynamics solve runs in this stage.',
      cameraTarget: { x: 15, y: 25, z: 10 },
      cameraPos: { x: 35, y: 40, z: 45 },
      explodeFactor: 0.35,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: true
    },
    {
      id: 'operational_dynamics',
      index: 4,
      title: 'Stage 5: NASA CEA Plume & Bartz Regenerative Thermal Telemetry',
      subtitle:
        'NASA CEA equilibrium expansion, Bartz convective wall heat-flux distribution, regenerative coolant march, and Mach shock-diamond exhaust are shown only when solver-backed phenomena data is active for this stage (phenomenaActive); otherwise this is a camera/visualization stage and no phenomena are computed.',
      cameraTarget: { x: 0, y: -20, z: 0 },
      cameraPos: { x: 160, y: -30, z: 190 },
      explodeFactor: 0.0,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: true,
      cadBackedStage: true
    }
  ];

  class StorytellingRailsController {
    /**
     * @param {Object} options
     * @param {Object} [options.viewport3d] Viewport3D instance to drive
     * @param {Array} [options.stages] Custom stage array
     */
    constructor(options = {}) {
      this.viewport3d = options.viewport3d || null;
      this.stages = options.stages || DEFAULT_STAGES;
      this.currentStageIndex = 0;
      this.isPlayingTour = false;
      this.tourTimer = null;
      this.stageChangeCallbacks = [];
      this.tourIntervalMs = options.tourIntervalMs || 4500;
    }

    setViewport(vp) {
      this.viewport3d = vp;
    }

    getStages() {
      return this.stages;
    }

    _inspectViewportData() {
      const vp = this.viewport3d;
      const mesh = vp?.currentMesh || null;
      const rootUd = mesh?.userData || {};

      let hasFallbackNode = Boolean(rootUd.isIllustrativeFallback);
      let hasEngineeringNode = Boolean(
        !hasFallbackNode &&
        (rootUd.generator === 'rocket_cad_generator' || rootUd.isCadBacked || rootUd.isEngineeringPart)
      );
      let hasPhysicsNode = Boolean(rootUd.physicsSimulation === true && !rootUd.isIllustrativeFallback);

      if (mesh && typeof mesh.traverse === 'function') {
        mesh.traverse((node) => {
          const ud = node?.userData;
          if (!ud || typeof ud !== 'object') return;
          if (ud.isIllustrativeFallback === true) hasFallbackNode = true;
          if (ud.isEngineeringPart === true || ud.generator === 'rocket_cad_generator' || ud.isCadBacked === true) {
            hasEngineeringNode = true;
          }
          if (ud.physicsSimulation === true && ud.isIllustrativeFallback !== true) {
            hasPhysicsNode = true;
          }
        });
      }

      const isIllustrativeFallback = Boolean(hasFallbackNode && !hasEngineeringNode);
      const isCadBacked = Boolean(!isIllustrativeFallback && hasEngineeringNode);
      const hasActiveShaders = Array.isArray(vp?.activeShaderMaterials) && vp.activeShaderMaterials.length > 0;
      const hasTransientFrames = Array.isArray(vp?.transientData?.frames) && vp.transientData.frames.length > 0;
      const hasPhenomenaData = Boolean(
        !isIllustrativeFallback && (hasActiveShaders || hasTransientFrames || hasPhysicsNode)
      );

      return {
        hasMesh: Boolean(mesh),
        isIllustrativeFallback,
        isCadBacked,
        hasPhenomenaData
      };
    }

    _resolveStage(stage) {
      if (!stage) return stage;
      const state = this._inspectViewportData();
      const phenomenaActive = Boolean(stage.supportsPhenomena && state.hasPhenomenaData);

      if (state.isIllustrativeFallback) {
        return {
          ...stage,
          title: `${stage.title} [Fallback Preview]`,
          subtitle:
            'Fallback primitive geometry only; CAD generator and live physics telemetry are unavailable in this context.',
          phenomenaActive: false,
          isIllustrativeFallback: true,
          isCadBacked: false,
          dataBacking: 'fallback',
          dataBackingLabel: 'Illustrative fallback primitives (no CAD/CEA data)'
        };
      }

      // FIP-37 suspect #6: when no solver phenomena are active for this
      // stage, say so in the resolved copy instead of letting assertive
      // stage text read as computed telemetry. Guarded against double-append
      // because _notifyStageChange re-resolves an already-resolved stage.
      const inactiveNote =
        ' Phenomena are not computed for this stage in its current state (phenomenaActive: false); this is a visualization stage unless active solver phenomena data is present.';
      const honestSubtitle = (base) =>
        typeof base === 'string' && !base.includes('Phenomena are not computed') ? `${base}${inactiveNote}` : base;

      if (state.isCadBacked) {
        return {
          ...stage,
          subtitle: phenomenaActive ? stage.subtitle : honestSubtitle(stage.subtitle),
          phenomenaActive,
          isIllustrativeFallback: false,
          isCadBacked: true,
          dataBacking: 'cad',
          dataBackingLabel: phenomenaActive
            ? 'CAD-backed geometry with active phenomena telemetry'
            : 'CAD-backed geometry (phenomena inactive)'
        };
      }

      return {
        ...stage,
        subtitle: honestSubtitle(stage.subtitle),
        phenomenaActive: false,
        isIllustrativeFallback: false,
        isCadBacked: false,
        dataBacking: state.hasMesh ? 'preview' : 'unloaded',
        dataBackingLabel: state.hasMesh ? 'Preview geometry (no CAD telemetry attached)' : 'No geometry loaded'
      };
    }

    getCurrentStage() {
      return this._resolveStage(this.stages[this.currentStageIndex]);
    }

    getCurrentStageIndex() {
      return this.currentStageIndex;
    }

    /**
     * Jump smoothly to a specific stage
     */
    setStage(indexOrId) {
      let targetIndex = -1;
      if (typeof indexOrId === 'number') {
        targetIndex = Math.max(0, Math.min(this.stages.length - 1, indexOrId));
      } else if (typeof indexOrId === 'string') {
        targetIndex = this.stages.findIndex((s) => s.id === indexOrId);
      }

      if (targetIndex < 0) return;
      this.currentStageIndex = targetIndex;
      const stage = this.stages[this.currentStageIndex];

      // Drive Viewport3D camera and states
      if (this.viewport3d) {
        const camTarget = stage.cameraTarget || stage.target || { x: 0, y: 0, z: 0 };
        const tx = Number.isFinite(camTarget.x) ? camTarget.x : 0;
        const ty = Number.isFinite(camTarget.y) ? camTarget.y : 0;
        const tz = Number.isFinite(camTarget.z) ? camTarget.z : 0;

        if (this.viewport3d.target && typeof this.viewport3d.target.set === 'function') {
          this.viewport3d.target.set(tx, ty, tz);
        } else if (this.viewport3d.controls?.target && typeof this.viewport3d.controls.target.set === 'function') {
          this.viewport3d.controls.target.set(tx, ty, tz);
        }

        if (stage.cameraPos) {
          const dx = (Number.isFinite(stage.cameraPos.x) ? stage.cameraPos.x : 0) - tx;
          const dy = (Number.isFinite(stage.cameraPos.y) ? stage.cameraPos.y : 0) - ty;
          const dz = (Number.isFinite(stage.cameraPos.z) ? stage.cameraPos.z : 0) - tz;
          const dist = Math.hypot(dx, dy, dz);
          const distance = dist > 1e-6 ? Math.max(15, dist) : this.viewport3d.cameraDistance || 200;
          const cosPhi = dist > 1e-6 ? Math.max(-1, Math.min(1, dy / dist)) : 0;
          const phi = Math.max(0.05, Math.min(Math.PI - 0.05, Math.acos(cosPhi)));
          const theta = dist > 1e-6 ? Math.atan2(dx, dz) : 0;

          if ('_cameraTween' in this.viewport3d) {
            this.viewport3d._cameraTween = null;
          }
          if (this.viewport3d.cameraFollower && typeof this.viewport3d.cameraFollower.setTarget === 'function') {
            this.viewport3d.cameraFollower.setTarget(theta, phi, distance);
            if (typeof this.viewport3d.ensureAnimationLoop === 'function') {
              this.viewport3d.ensureAnimationLoop();
            }
          } else if (this.viewport3d.cameraAngle) {
            this.viewport3d.cameraAngle.theta = theta;
            this.viewport3d.cameraAngle.phi = phi;
            this.viewport3d.cameraDistance = distance;
            if (typeof this.viewport3d.updateCameraPosition === 'function') {
              this.viewport3d.updateCameraPosition();
            }
          }
        }

        if (typeof stage.explodeFactor === 'number' && this.viewport3d.currentMesh?.userData?.updateExplode) {
          this.viewport3d.currentMesh.userData.updateExplode(stage.explodeFactor);
        }

        if (typeof this.viewport3d.setClippingPlane === 'function') {
          const offset = Number.isFinite(stage.clipPlaneConstant) ? stage.clipPlaneConstant : 0;
          this.viewport3d.setClippingPlane(!!stage.clippingEnabled, 'y', offset);
        } else if (typeof this.viewport3d.toggleSectionCut === 'function') {
          if (this.viewport3d.sectionCutEnabled !== stage.clippingEnabled) {
            this.viewport3d.toggleSectionCut(stage.clippingEnabled);
          }
        }
      }

      const resolvedStage = this._resolveStage(stage);
      // Notify registered UI listeners
      this._notifyStageChange(resolvedStage);
      return resolvedStage;
    }

    nextStage() {
      const nextIdx = (this.currentStageIndex + 1) % this.stages.length;
      return this.setStage(nextIdx);
    }

    prevStage() {
      const prevIdx = (this.currentStageIndex - 1 + this.stages.length) % this.stages.length;
      return this.setStage(prevIdx);
    }

    scrubToStage(stageIndexOrId) {
      return this.setStage(stageIndexOrId);
    }

    startTour(intervalMs = null) {
      if (intervalMs) this.tourIntervalMs = intervalMs;
      this.isPlayingTour = true;
      this._clearTourTimer();

      this.tourTimer = setInterval(() => {
        this.nextStage();
      }, this.tourIntervalMs);
      if (typeof this.tourTimer?.unref === 'function') {
        this.tourTimer.unref();
      }

      this._notifyTourState();
    }

    pauseTour() {
      this.isPlayingTour = false;
      this._clearTourTimer();
      this._notifyTourState();
    }

    toggleTour() {
      if (this.isPlayingTour) {
        this.pauseTour();
      } else {
        this.startTour();
      }
      return this.isPlayingTour;
    }

    _clearTourTimer() {
      if (this.tourTimer) {
        clearInterval(this.tourTimer);
        this.tourTimer = null;
      }
    }

    loadStagePreset(presetName = 'default') {
      if (presetName === 'nasa_rocket') {
        this.stages = NASA_ROCKET_STAGES;
      } else {
        this.stages = DEFAULT_STAGES;
      }
      this.currentStageIndex = 0;
      this.setStage(0);
      return this.stages;
    }

    onStageChange(callback) {
      if (typeof callback === 'function') {
        this.stageChangeCallbacks.push(callback);
      }
    }

    _notifyStageChange(stage) {
      const resolvedStage = this._resolveStage(stage);
      this.stageChangeCallbacks.forEach((cb) => {
        try {
          cb(resolvedStage, this.currentStageIndex, this.stages.length);
        } catch (e) {
          /* ignore */
        }
      });
    }

    _notifyTourState() {
      const btn = typeof document !== 'undefined' ? document.getElementById('btn-storytelling-play') : null;
      if (btn) {
        btn.classList.toggle('active', this.isPlayingTour);
        btn.title = this.isPlayingTour ? 'Pause Cinematic Breakdown Tour' : 'Play Cinematic Breakdown Tour';
      }
    }
  }

  const NASA_ROCKET_STAGES = [
    {
      id: 'nasa_launch_pad',
      index: 0,
      title: 'Chapter 1: Launch Vehicle Stack & NASA CEA Propulsion Sizing',
      subtitle:
        'Two-stage launch vehicle geometry paired with NASA CEA equilibrium thermochemistry (Tc, gamma, c*, vacuum Isp) when CAD solver data is attached. Visualization only otherwise: this stage computes no CEA solve.',
      cameraTarget: { x: 0, y: 55, z: 0 },
      cameraPos: { x: 140, y: 75, z: 230 },
      explodeFactor: 0.0,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: false
    },
    {
      id: 'nasa_max_q',
      index: 1,
      title: 'Chapter 2: Max-Q Ascent & 6-DOF Attitude Control Dynamics',
      subtitle:
        'Transonic maximum dynamic pressure flight regime with 6-DOF trajectory integration, aerodynamic load alleviation, and TVC gimbal authority when trajectory telemetry is loaded. The rail itself runs no 6-DOF integration; otherwise visualization only with no phenomena computed.',
      cameraTarget: { x: 0, y: 95, z: 0 },
      cameraPos: { x: 60, y: 105, z: 120 },
      explodeFactor: 0.15,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: true,
      cadBackedStage: false
    },
    {
      id: 'nasa_staging_cut',
      index: 2,
      title: 'Chapter 3: Stage Separation & Upper-Stage Vacuum Ignition',
      subtitle:
        'Pneumatic pusher separation kinematics, interstage clearance envelope, and vacuum nozzle view when staging telemetry is loaded. Visualization only otherwise: this stage runs no separation or ignition solve.',
      cameraTarget: { x: 0, y: 115, z: 0 },
      cameraPos: { x: 90, y: 125, z: 150 },
      explodeFactor: 0.65,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: true,
      cadBackedStage: false
    },
    {
      id: 'nasa_payload_orbit',
      index: 3,
      title: 'Chapter 4: Fairing Jettison & 6-DOF Orbital Payload Deployment',
      subtitle:
        'Clamshell fairing envelope, conical payload attach fitting (PAF) geometry, and 6-DOF orbital insertion state vector when GNC telemetry is loaded. Visualization only otherwise: this stage computes no orbital/GNC solve.',
      cameraTarget: { x: 0, y: 155, z: 0 },
      cameraPos: { x: 45, y: 165, z: 80 },
      explodeFactor: 0.4,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: false,
      cadBackedStage: false
    },
    {
      id: 'nasa_macro_engine',
      index: 4,
      title: 'Chapter 5: Rao 80% Bell Nozzle, Bartz Cooling & Turbopump CAD',
      subtitle:
        'Rao 80% bell nozzle contour, 120 milled GRCop-84 Bartz regenerative cooling channels, Inconel 718 jacket, and constant-circulation spiral volute turbopumps when CAD generator data is active. Visualization only otherwise: this stage itself computes no CEA/Bartz solve.',
      cameraTarget: { x: 0, y: 10, z: 0 },
      cameraPos: { x: 25, y: 25, z: 50 },
      explodeFactor: 0.0,
      clippingEnabled: false,
      phenomenaActive: false,
      supportsPhenomena: true,
      cadBackedStage: true
    }
  ];

  return {
    DEFAULT_STAGES,
    NASA_ROCKET_STAGES,
    StorytellingRailsController,
    StorytellingRails: StorytellingRailsController,
    createController: (options) => new StorytellingRailsController(options)
  };
});
