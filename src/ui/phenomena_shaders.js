/**
 * OmniEng Multiphysics & Optical WebGL Shaders
 * Provides supersonic exhaust plume shaders plus optical caustic beam and thermal
 * shimmer materials. Physical quantities (Prandtl-Pack shock-cell spacing
 * L_shock = 1.22 * D_e * sqrt(M_e^2 - 1), Wien/Planck blackbody emission) are
 * computed for HUD/mesh metadata only; the rendered shader bands are decorative.
 */

(function (root, factory) {
  const THREE =
    typeof window !== 'undefined' && window.THREE
      ? window.THREE
      : typeof global !== 'undefined' && global.THREE
        ? global.THREE
        : typeof require !== 'undefined'
          ? (function () {
              try {
                return require('three');
              } catch (e) {
                return null;
              }
            })()
          : null;
  const instance = factory(THREE);
  if (typeof module === 'object' && module.exports) {
    module.exports = instance;
  }
  if (typeof root !== 'undefined') {
    root.PhenomenaShaders = instance;
  }
  if (typeof window !== 'undefined') {
    window.PhenomenaShaders = instance;
  }
})(typeof self !== 'undefined' ? self : this, function (THREE) {
  'use strict';

  if (!THREE) {
    console.warn('PhenomenaShaders requires Three.js');
  }

  const PROPELLANT_PLUME_STYLES = Object.freeze({
    hydrolox: Object.freeze({ coreColor: 0xbae6fd, flameColor: 0x6366f1, shockColor: 0xf0f9ff, intensity: 1.15 }),
    methalox: Object.freeze({ coreColor: 0x38bdf8, flameColor: 0x0284c7, shockColor: 0xe0f2fe, intensity: 1.45 }),
    kerolox: Object.freeze({ coreColor: 0xfef08a, flameColor: 0xf97316, shockColor: 0xffffff, intensity: 1.65 }),
    mmh_nto: Object.freeze({ coreColor: 0xe9d5ff, flameColor: 0x9333ea, shockColor: 0xfaf5ff, intensity: 1.25 })
  });

  function getPropellantPlumeStyle(propellantKey) {
    const key = String(propellantKey || '')
      .trim()
      .toLowerCase();
    const style = PROPELLANT_PLUME_STYLES[key] || {
      coreColor: 0x38bdf8,
      flameColor: 0x0284c7,
      shockColor: 0xffffff,
      intensity: 1.4
    };
    return {
      coreColor: style.coreColor,
      flameColor: style.flameColor,
      shockColor: style.shockColor,
      intensity: style.intensity
    };
  }

  /**
   * Create a supersonic exhaust plume shader material. The rendered bands are
   * decorative: u_visualFrequency is taken directly from options (callers index the
   * band count) and is NOT derived from physics quantities. Shock-cell spacing,
   * exit Mach and plume temperature are carried only as mesh.userData metadata
   * (see createIllustrativePlume); they are deliberately not shader uniforms,
   * because the illustrative scene scale cannot honestly map them to a band
   * frequency. (FIP-32: formerly set as unused JS-side uniforms.)
   */
  function createSupersonicPlumeMaterial(options = {}) {
    const legacyFrequency = typeof options.shockCount === 'number' ? options.shockCount : 4.0;
    const visualFrequency = Number.isFinite(options.visualFrequency) ? options.visualFrequency : legacyFrequency;
    const uTime = { value: 0.0 };

    const uniforms = {
      uTime: uTime,
      u_time: uTime,
      u_coreColor: { value: new THREE.Color(options.accentColor || options.coreColor || 0x38bdf8) },
      u_flameColor: { value: new THREE.Color(options.flameColor || 0x0284c7) },
      u_shockColor: { value: new THREE.Color(options.shockColor || 0xffffff) },
      u_visualFrequency: { value: options.visualFrequency || options.machFrequency || visualFrequency },
      u_intensity: { value: options.intensity || 1.4 }
    };

    const vertexShader = `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPosition;

      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `;

    const fragmentShader = `
      uniform float u_time;
      uniform vec3 u_coreColor;
      uniform vec3 u_flameColor;
      uniform vec3 u_shockColor;
      uniform float u_visualFrequency;
      uniform float u_intensity;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPosition;

      void main() {
        // y is axial direction (0 at nozzle, 1 at plume tip)
        float axial = vUv.y;
        float radial = abs(vUv.x - 0.5) * 2.0;

        // Radial bell Gaussian envelope
        float coreRadius = (1.0 - axial * 0.45);
        float radialEnvelope = smoothstep(1.0, 0.0, radial / coreRadius);

        // Axial fading envelope (soft entrance, smooth trailing fade)
        float axialFade = smoothstep(0.0, 0.08, axial) * smoothstep(1.0, 0.35, axial);

        // Repeating decorative shock-cell bands (band count is visual-only; the physics
        // quantities feed HUD metadata, not these bands)
        float bandWave = sin(axial * u_visualFrequency * 6.28318 - u_time * 2.5);
        float bandCore = pow(max(0.0, bandWave), 4.0) * (1.0 - radial);

        // Shear-layer boundary motion
        float jitter = sin(axial * 42.0 + u_time * 18.0) * 0.08 * axial;
        radialEnvelope = clamp(radialEnvelope + jitter, 0.0, 1.0);

        // Blend plume gradient
        vec3 col = mix(u_flameColor, u_coreColor, radialEnvelope * (1.0 - axial * 0.5));
        col = mix(col, u_shockColor, bandCore * 0.9 * (1.0 - axial));

        float alpha = (radialEnvelope * 0.85 + bandCore * 0.6) * axialFade * u_intensity;
        alpha = clamp(alpha, 0.0, 0.92);

        gl_FragColor = vec4(col, alpha);
      }
    `;

    return new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
  }

  /**
   * Builds supersonic exhaust plume geometry. Shock-cell spacing (Prandtl-Pack), Mach
   * number, and Planck blackbody quantities are computed for mesh.userData HUD metadata
   * only; the visual shock-cell bands are decorative (u_visualFrequency stays the
   * caller-provided/fixed band count) and are independent of those quantities.
   */
  function createIllustrativePlume(options = {}) {
    const plumeLength = options.plumeLength || 100;
    const coreRadius = options.coreRadius || 16;
    const exitDiameterM =
      Number.isFinite(options.exitDiameterM) && options.exitDiameterM > 0
        ? options.exitDiameterM
        : (coreRadius * 2) / 1000;
    const exitMach = Number.isFinite(options.exitMach) && options.exitMach > 1.0 ? options.exitMach : 3.85;
    // Prandtl-Pack Mach diamond shock cell spacing: L_shock = 1.22 * D_e * sqrt(M_e^2 - 1)
    const shockCellSpacingM = +(1.22 * exitDiameterM * Math.sqrt(exitMach * exitMach - 1)).toFixed(4);
    const plumeTemperatureK = Number.isFinite(options.plumeTempK) && options.plumeTempK > 0 ? options.plumeTempK : 2150;
    const wienPeakWavelengthUm = +(2897.7719 / plumeTemperatureK).toFixed(3);
    // Planck spectral radiance at peak wavelength: B_lambda = (2*h*c^2 / lambda^5) / (exp(h*c / (lambda*k_B*T)) - 1)
    const lambdaM = (wienPeakWavelengthUm || 1.348) * 1e-6;
    const h = 6.62607015e-34;
    const c = 299792458;
    const kB = 1.380649e-23;
    const planckPeakSpectralRadianceWsrM3 = +(
      (2 * h * c * c) /
      (Math.pow(lambdaM, 5) * (Math.exp((h * c) / (lambdaM * kB * plumeTemperatureK)) - 1))
    ).toExponential(4);
    const planckRadiantEmittanceMWm2 = +((5.670374419e-8 * Math.pow(plumeTemperatureK, 4)) / 1e6).toFixed(3);

    const geom = new THREE.CylinderGeometry(coreRadius * 0.35, coreRadius, plumeLength, 32, 1, true);
    geom.translate(0, -plumeLength * 0.5, 0);

    const propStyle = options && options.propellant ? getPropellantPlumeStyle(options.propellant) : null;
    const matOptions = propStyle
      ? {
          ...propStyle,
          ...options,
          coreColor: options.coreColor !== undefined ? options.coreColor : propStyle.coreColor,
          flameColor: options.flameColor !== undefined ? options.flameColor : propStyle.flameColor,
          shockColor: options.shockColor !== undefined ? options.shockColor : propStyle.shockColor,
          intensity: options.intensity !== undefined ? options.intensity : propStyle.intensity
        }
      : options;

    // Physics quantities go to mesh.userData below, not into shader uniforms.
    const mat = createSupersonicPlumeMaterial(matOptions);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData = {
      type: 'Supersonic Exhaust Plume (Mach Shock Diamonds & Planck Thermal Emission)',
      partNumber: options.partNumber || 'PLUME-EXHAUST-01',
      partName: options.partName || 'Supersonic Exhaust Plume',
      materialName: 'Expanded Combustion Gas Plume',
      isEngineeringPart: true,
      physicsSimulation: true,
      ...(options && options.propellant ? { propellant: String(options.propellant) } : {}),
      shockSpacingFormula: 'L_shock = 1.22 * D_e * sqrt(M_e^2 - 1)',
      exitDiameterM: +exitDiameterM.toFixed(4),
      exitMach: +exitMach.toFixed(3),
      shockCellSpacingM,
      thermalEmissionModel: 'Blackbody Planck thermal emission',
      plumeTemperatureK: +plumeTemperatureK.toFixed(1),
      wienPeakWavelengthUm,
      planckPeakSpectralRadianceWsrM3,
      planckRadiantEmittanceMWm2
    };
    return mesh;
  }

  // Supersonic plume generator alias.
  const createSupersonicPlume = createIllustrativePlume;

  /**
   * 2. Volumetric Optical Laser Beam & Caustic Ray Dispersion Shader
   */
  function createCausticBeamShaderMaterial(color = 0x38bdf8, dispersion = 2.0) {
    const uTime = { value: 0.0 };
    const beamColor = typeof color === 'number' || (color && color.isColor) ? color : 0x38bdf8;
    const dispVal = typeof dispersion === 'number' ? dispersion : 2.0;

    const uniforms = {
      uTime: uTime,
      u_time: uTime,
      uDispersion: { value: dispVal },
      u_beamColor: { value: new THREE.Color(beamColor) },
      u_fringeColor: { value: new THREE.Color(0x818cf8) },
      u_intensity: { value: 1.2 }
    };

    const vertexShader = `
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    const fragmentShader = `
      uniform float u_time;
      uniform vec3 u_beamColor;
      uniform vec3 u_fringeColor;
      uniform float u_intensity;
      uniform float uDispersion;

      varying vec2 vUv;
      varying vec3 vNormal;

      void main() {
        // Radial beam intensity
        float radial = abs(vUv.x - 0.5) * 2.0;
        float core = exp(-radial * radial * (2.5 + uDispersion));

        // Longitudinal wave packet interference
        float interference = sin(vUv.y * 80.0 - u_time * 12.0) * 0.12 + 0.9;

        // Chromatic fringe dispersion on boundary
        vec3 col = mix(u_fringeColor, u_beamColor, core);

        // Axial soft fade
        float axialFade = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
        float alpha = core * interference * axialFade * u_intensity;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
      }
    `;

    return new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
  }

  function createCausticBeamMaterial(options = {}) {
    const col = options.beamColor || 0x38bdf8;
    const disp = options.dispersion || 2.0;
    return createCausticBeamShaderMaterial(col, disp);
  }

  /**
   * 3. Thermal Gradient Mirage / Heat-Shimmer Material
   */
  function createThermalMirageMaterial(color = 0xf59e0b, freq = 30.0) {
    const uTime = { value: 0.0 };
    const heatColor = typeof color === 'number' || (color && color.isColor) ? color : 0xf59e0b;
    const frequency = typeof freq === 'number' ? freq : 30.0;

    const uniforms = {
      uTime: uTime,
      u_time: uTime,
      uFrequency: { value: frequency },
      u_heatColor: { value: new THREE.Color(heatColor) },
      u_intensity: { value: 0.6 }
    };

    const vertexShader = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    const fragmentShader = `
      uniform float u_time;
      uniform vec3 u_heatColor;
      uniform float u_intensity;
      uniform float uFrequency;
      varying vec2 vUv;

      void main() {
        float shimmer = sin(vUv.y * uFrequency + u_time * 8.0) * cos(vUv.x * 20.0 - u_time * 6.0);
        float alpha = smoothstep(1.0, 0.0, abs(vUv.x - 0.5) * 2.0) * (0.3 + 0.2 * shimmer) * u_intensity;
        gl_FragColor = vec4(u_heatColor, clamp(alpha, 0.0, 0.5));
      }
    `;

    return new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
  }

  function createThermalShimmerMaterial(options = {}) {
    const col = options.heatColor || 0xf59e0b;
    const freq = options.frequency || 30.0;
    return createThermalMirageMaterial(col, freq);
  }

  return {
    getPropellantPlumeStyle,
    createIllustrativePlume,
    createSupersonicPlume,
    createSupersonicPlumeMaterial,
    createCausticBeamShaderMaterial,
    createCausticBeamMaterial,
    createThermalMirageMaterial,
    createThermalShimmerMaterial
  };
});
