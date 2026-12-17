/**
 * OmniEng Optical Inspector UI
 * Experimental optical layout and inspection example; no drawing-standard assessment is performed.
 * Renders:
 * 1. Sequential surface prescription table
 * 2. 2D Spot Diagram canvas with centroid, RMS radius circle, and Airy disk
 * 3. Spatial Frequency MTF curve chart (Tangential, Sagittal, and Diffraction Limit)
 */

class OpticalInspectorUI {
  constructor(containerId) {
    this.container =
      typeof containerId === 'string'
        ? typeof document !== 'undefined' && document
          ? document.getElementById(containerId)
          : null
        : containerId || (typeof document !== 'undefined' && document ? document.getElementById(containerId) : null);
    this.currentSpotData = null;
    this.currentMTFData = null;
    this.currentSurfaces = [];
    this.currentAperture = null;
    this.currentWavelengthNm = null;
    this.currentMaxFrequencyLpMm = null;
    this.inputRequest = null;
    this._rawDraft = null;
    this.spotView = { zoom: 1.0, panX: 0, panY: 0, isPanning: false, lastX: 0, lastY: 0 };
    this.mtfView = { zoom: 1.0, panX: 0, panY: 0, isPanning: false, lastX: 0, lastY: 0 };
    this._themeListenerAttached = false;
    this._onThemeChange = null;
    this._windowPanBound = false;
    this._onWindowClearPanning = null;
  }

  destroy() {
    if (this._onThemeChange && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('omni:theme-change', this._onThemeChange);
    }
    this._onThemeChange = null;
    this._themeListenerAttached = false;

    if (
      this._onWindowClearPanning &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('mouseup', this._onWindowClearPanning);
      window.removeEventListener('blur', this._onWindowClearPanning);
    }
    this._onWindowClearPanning = null;
    this._windowPanBound = false;
    this.spotView.isPanning = false;
    this.mtfView.isPanning = false;
  }

  hasMountedForm() {
    return Boolean(
      this.container?.querySelector?.('#optical-surfaces-input') ||
      (typeof document !== 'undefined' && document.getElementById?.('optical-surfaces-input'))
    );
  }

  captureDraftInputs() {
    const readVal = (id) => {
      if (this.container?.querySelector) {
        const el = this.container.querySelector(`#${id}`);
        if (el && typeof el.value === 'string') return el.value;
      }
      if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        const el = document.getElementById(id);
        if (el && typeof el.value === 'string') return el.value;
      }
      return undefined;
    };
    const rawSurfaces = readVal('optical-surfaces-input');
    if (rawSurfaces === undefined) return this._rawDraft;
    this._rawDraft = {
      surfacesText: rawSurfaces,
      entrancePupilRadiusMm: readVal('optical-pupil-radius'),
      pupilPlaneZMm: readVal('optical-pupil-plane'),
      wavelengthUm: readVal('optical-wavelength'),
      numRings: readVal('optical-ring-count'),
      raysPerRing: readVal('optical-rays-per-ring'),
      fieldAngleDeg: readVal('optical-field-angle'),
      sensorZMm: readVal('optical-sensor-position'),
      fStop: readVal('optical-f-number'),
      maxFrequencyLpMm: readVal('optical-max-frequency')
    };
    return this._rawDraft;
  }

  _themeMode() {
    if (typeof document === 'undefined' || !document.body?.classList) return 'slate';
    if (document.body.classList.contains('theme-light')) return 'light';
    if (document.body.classList.contains('theme-high-contrast')) return 'high-contrast';
    return 'slate';
  }

  _isLight() {
    return this._themeMode() === 'light';
  }

  _palette() {
    const mode = this._themeMode();
    if (mode === 'light') {
      return {
        bg: '#ffffff',
        grid: '#cbd5e1',
        ring: '#cbd5e1',
        text: '#0f172a',
        muted: '#475569',
        airy: '#b45309',
        rms: '#6d28d9',
        spot: '#0284c7',
        centroid: '#be123c',
        diff: '#b45309',
        sagittal: '#0284c7',
        tangential: '#be123c'
      };
    }
    if (mode === 'high-contrast') {
      return {
        bg: '#000000',
        grid: 'rgba(106, 168, 255, 0.25)',
        ring: 'rgba(255, 255, 255, 0.25)',
        text: '#ffffff',
        muted: '#cbd5e1',
        airy: '#fde047',
        rms: '#c4b5fd',
        spot: '#38bdf8',
        centroid: '#fb7185',
        diff: '#fde047',
        sagittal: '#6aa8ff',
        tangential: '#fb7185'
      };
    }
    return {
      bg: '#03050a',
      grid: 'rgba(255, 255, 255, 0.08)',
      ring: 'rgba(255, 255, 255, 0.05)',
      text: 'rgba(255, 255, 255, 0.72)',
      muted: 'rgba(255, 255, 255, 0.45)',
      airy: '#fbbf24',
      rms: '#a78bfa',
      spot: '#00e5ff',
      centroid: '#f43f5e',
      diff: '#fbbf24',
      sagittal: '#38bdf8',
      tangential: '#f43f5e'
    };
  }

  _resolveCanvas(canvasId) {
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const byId = document.getElementById(canvasId);
      if (byId) return byId;
    }
    return this.container?.querySelector?.(`#${canvasId}`) || null;
  }

  _getCanvasLogicalSize(canvas, fallbackW, fallbackH) {
    const rawW = Number(canvas?.dataset?.logicalWidth);
    const rawH = Number(canvas?.dataset?.logicalHeight);
    const w = Number.isFinite(rawW) && rawW > 0 ? rawW : canvas?.width || fallbackW;
    const h = Number.isFinite(rawH) && rawH > 0 ? rawH : canvas?.height || fallbackH;
    return { w, h };
  }

  _prepareHiDpiCanvas(canvas, ctx, defaultW, defaultH) {
    if (!canvas || !ctx) return { w: defaultW, h: defaultH };
    const { w: logicalW, h: logicalH } = this._getCanvasLogicalSize(canvas, defaultW, defaultH);
    if (canvas.dataset) {
      canvas.dataset.logicalWidth = String(logicalW);
      canvas.dataset.logicalHeight = String(logicalH);
    }
    const hasSetTransform = typeof ctx.setTransform === 'function';
    const rawDpr =
      hasSetTransform && typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    const dpr = hasSetTransform ? Math.min(3, Math.max(1, rawDpr)) : 1;
    if (hasSetTransform) {
      const targetW = Math.round(logicalW * dpr);
      const targetH = Math.round(logicalH * dpr);
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w: logicalW, h: logicalH };
  }

  _applyThemeToCanvases() {
    const P = this._palette();
    const spotCanvas = this._resolveCanvas('canvas-spot-diagram');
    if (spotCanvas && spotCanvas.style) spotCanvas.style.background = P.bg;
    const mtfCanvas = this._resolveCanvas('canvas-mtf-curve');
    if (mtfCanvas && mtfCanvas.style) mtfCanvas.style.background = P.bg;

    if (this.container && typeof this.container.querySelectorAll === 'function') {
      const swatchColorMap = {
        spot: ['background', P.spot],
        airy: ['borderColor', P.airy],
        rms: ['borderColor', P.rms],
        diff: ['background', P.diff],
        sagittal: ['background', P.sagittal],
        tangential: ['background', P.tangential]
      };
      this.container.querySelectorAll('[data-optical-swatch]').forEach((el) => {
        const key = el.getAttribute ? el.getAttribute('data-optical-swatch') : null;
        const spec = key ? swatchColorMap[key] : null;
        if (spec && el.style) el.style[spec[0]] = spec[1];
      });
    }

    this._drawSpotDiagram();
    this._drawMTFCurve();
  }

  setInputRequest(request) {
    this.inputRequest = {
      surfaces: Array.isArray(request?.surfaces) ? request.surfaces : [],
      entrancePupilRadiusMm: request?.entrancePupilRadiusMm,
      pupilPlaneZMm: request?.pupilPlaneZMm,
      wavelengthUm: request?.wavelengthUm,
      numRings: request?.numRings,
      raysPerRing: request?.raysPerRing,
      fieldAngleDeg: request?.fieldAngleDeg,
      sensorZMm: request?.sensorZMm,
      fStop: request?.fStop,
      maxFrequencyLpMm: request?.maxFrequencyLpMm
    };
  }

  readInputRequest() {
    const surfacesText = document.getElementById('optical-surfaces-input')?.value || '';
    let surfaces;
    try {
      surfaces = JSON.parse(surfacesText);
    } catch {
      throw new Error('Enter the optical surfaces as valid JSON.');
    }
    if (!Array.isArray(surfaces) || surfaces.length < 2) {
      throw new Error('Enter a JSON array with at least two optical surfaces.');
    }

    const readNumber = (id, label, integer = false) => {
      const rawValue = document.getElementById(id)?.value;
      const value = rawValue === '' || rawValue === undefined ? NaN : Number(rawValue);
      if (!Number.isFinite(value) || (integer && !Number.isInteger(value))) {
        throw new Error(`Enter a valid ${integer ? 'whole-number ' : ''}${label}.`);
      }
      return value;
    };

    return {
      surfaces,
      entrancePupilRadiusMm: readNumber('optical-pupil-radius', 'entrance pupil radius'),
      pupilPlaneZMm: readNumber('optical-pupil-plane', 'entrance pupil plane position'),
      wavelengthUm: readNumber('optical-wavelength', 'wavelength'),
      numRings: readNumber('optical-ring-count', 'ring count', true),
      raysPerRing: readNumber('optical-rays-per-ring', 'rays per ring', true),
      fieldAngleDeg: readNumber('optical-field-angle', 'field angle'),
      sensorZMm: readNumber('optical-sensor-position', 'sensor position'),
      fStop: readNumber('optical-f-number', 'f-number'),
      maxFrequencyLpMm: readNumber('optical-max-frequency', 'maximum spatial frequency')
    };
  }

  _escapeHtml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  _renderInputForm() {
    const input = this.inputRequest || {};
    const draft = this._rawDraft;
    const surfaces = this._escapeHtml(
      draft?.surfacesText !== undefined
        ? draft.surfacesText
        : input.surfaces?.length
          ? JSON.stringify(input.surfaces, null, 2)
          : ''
    );
    const numberInput = (id, label, key, min = undefined, step = 'any') => {
      const minAttr = min === undefined ? '' : ` min="${min}"`;
      const rawDraftVal = draft && draft[key] !== undefined ? draft[key] : input[key];
      const value = rawDraftVal === undefined ? '' : this._escapeHtml(rawDraftVal);
      return `<label class="optical-field-label">${label}<input id="${id}" class="optical-num-input prop-input" type="number" step="${step}"${minAttr} value="${value}" /></label>`;
    };

    return `
      <section class="optical-form-section" aria-label="Optical prescription inputs">
        <div class="optical-section-title">Caller-Supplied Optical System</div>
        <p class="optical-form-help">Enter your own sequential surfaces and trace settings, including the entrance pupil plane. No prescription is preloaded. Surfaces require radius, zVertex, clearRadius, nIncident, nTransmitted, conic, and four asphericCoeffs values. Lengths use mm; wavelength uses µm; field angle uses degrees.</p>
        <details class="optical-form-details">
          <summary class="optical-form-summary">Surface input fields</summary>
          <p class="optical-form-help">Paste a JSON array of surface objects. Each object must provide <code>radius</code>, <code>zVertex</code>, <code>clearRadius</code>, <code>nIncident</code>, <code>nTransmitted</code>, <code>conic</code>, and <code>asphericCoeffs</code> as a four-number array. Use radius 0 for a plane surface.</p>
        </details>
        <label class="optical-field-label">Surface array JSON<textarea id="optical-surfaces-input" class="optical-surfaces-input code-editor-textarea" rows="7" spellcheck="false" aria-label="Optical surface array JSON">${surfaces}</textarea></label>
        <div class="optical-inputs-grid">
          ${numberInput('optical-pupil-radius', 'Entrance pupil radius (mm)', 'entrancePupilRadiusMm', Number.MIN_VALUE)}
          ${numberInput('optical-pupil-plane', 'Entrance pupil plane z (mm)', 'pupilPlaneZMm')}
          ${numberInput('optical-wavelength', 'Wavelength (µm)', 'wavelengthUm', Number.MIN_VALUE)}
          ${numberInput('optical-ring-count', 'Pupil rings (1–20)', 'numRings', 1, '1')}
          ${numberInput('optical-rays-per-ring', 'Rays per ring (1–64)', 'raysPerRing', 1, '1')}
          ${numberInput('optical-field-angle', 'Field angle (degrees)', 'fieldAngleDeg')}
          ${numberInput('optical-sensor-position', 'Sensor position (mm)', 'sensorZMm')}
          ${numberInput('optical-f-number', 'F-number', 'fStop', Number.MIN_VALUE)}
          ${numberInput('optical-max-frequency', 'Max frequency (lp/mm)', 'maxFrequencyLpMm', Number.MIN_VALUE)}
        </div>
        <div class="optical-form-actions">
          <button class="btn-primary" id="btn-run-optical-inspection" type="button">Trace supplied system</button>
        </div>
        <div id="optical-run-status" class="sample-status optical-run-status" role="status"></div>
      </section>
    `;
  }

  /**
   * Initializes or updates the complete optical inspection pane.
   * @param {Object} data { surfaces, spotData, mtfData, seidel, aperture }
   */
  render(data) {
    if (!this.container) return;
    this.captureDraftInputs();
    if (data && data.mtf && !data.mtfData) {
      data = {
        success: true,
        surfaces: data.surfaces || [],
        spotData: data.spotData || { spots: [], count: 0, centroidX: 0, centroidY: 0 },
        mtfData: {
          frequencies: data.mtf.spatialFrequencies || [0, 10, 20],
          tangentialMTF: data.mtf.tangential || [1.0, 0.8, 0.5],
          sagittalMTF: data.mtf.sagittal || [1.0, 0.7, 0.4],
          diffractionLimitMTF: data.mtf.diffractionLimit || [1.0, 0.85, 0.6]
        },
        ...data
      };
    }
    if (!data || data.success !== true || !data.spotData || !data.mtfData || !Array.isArray(data.surfaces)) {
      const message = this._escapeHtml(
        data?.error?.message ||
          'No optical prescription is loaded. Supply explicit surface data to run the experimental ray trace.'
      );
      this.container.innerHTML = `
        <div class="optical-inspector-layout">
          ${this._renderInputForm()}
          <div class="sample-status" role="status"><strong>Experimental optical analysis unavailable</strong><p>${message}</p><p>Spot size and MTF appear after a supplied system is traced. No independent optical validation is available.</p></div>
        </div>
      `;
      return;
    }

    this.currentSurfaces = data.surfaces || [];
    this.currentSpotData = data.spotData || null;
    this.currentMTFData = data.mtfData || null;
    this.currentAperture = Number.isFinite(data.aperture) ? data.aperture : null;
    this.currentWavelengthNm = Number.isFinite(data.wavelengthNm) ? data.wavelengthNm : null;
    this.currentMaxFrequencyLpMm = Number.isFinite(data.maxFrequencyLpMm) ? data.maxFrequencyLpMm : null;
    this.spotView = { zoom: 1.0, panX: 0, panY: 0, isPanning: false, lastX: 0, lastY: 0 };
    this.mtfView = { zoom: 1.0, panX: 0, panY: 0, isPanning: false, lastX: 0, lastY: 0 };
    const P = this._palette();

    this.container.innerHTML = `
      <div class="optical-inspector-layout">
        ${this._renderInputForm()}
        <div class="optical-kpi-grid">
          <div class="telemetry-card optical-kpi-card">
            <div class="telemetry-label">Working Aperture</div>
            <div class="telemetry-value">${this.currentAperture === null ? 'Unavailable' : `f/${this.currentAperture.toFixed(1)}`}</div>
            <div class="telemetry-sub">Supplied surface system</div>
          </div>
          <div class="telemetry-card optical-kpi-card">
            <div class="telemetry-label">RMS Spot Radius</div>
            <div class="telemetry-value">
              ${Number.isFinite(this.currentSpotData.rmsRadiusMm) ? (this.currentSpotData.rmsRadiusMm * 1000).toFixed(1) + ' µm' : 'Unavailable'}
            </div>
            <div class="telemetry-sub">Geo: ${Number.isFinite(this.currentSpotData.geoRadiusMm) ? (this.currentSpotData.geoRadiusMm * 1000).toFixed(1) + ' µm' : 'Unavailable'}</div>
          </div>
          <div class="telemetry-card optical-kpi-card">
            <div class="telemetry-label">MTF50 Frequency Estimate</div>
            <div class="telemetry-value">
              ${Number.isFinite(this.currentMTFData.mtf50TangentialLpMm) ? this.currentMTFData.mtf50TangentialLpMm + ' lp/mm' : 'Unavailable'}
            </div>
            <div class="telemetry-sub">Sagittal: ${Number.isFinite(this.currentMTFData.mtf50SagittalLpMm) ? this.currentMTFData.mtf50SagittalLpMm + ' lp/mm' : 'Unavailable'}</div>
          </div>
          <div class="telemetry-card optical-kpi-card">
            <div class="telemetry-label">Diffraction Limit</div>
            <div class="telemetry-value">
              ${Number.isFinite(this.currentMTFData.cutoffFreqLpMm) ? this.currentMTFData.cutoffFreqLpMm + ' lp/mm' : 'Unavailable'}
            </div>
            <div class="telemetry-sub">λ = ${this.currentWavelengthNm === null ? 'Unavailable' : `${this.currentWavelengthNm} nm`}</div>
          </div>
        </div>

        <div class="optical-charts-grid">
          <div class="optical-chart-card">
            <div class="optical-chart-header">
              <span class="optical-chart-title"><span class="icon-slot" data-omni-icon="spotDiagram"></span> 2D Focal Spot Diagram (Image Plane)</span>
              <span class="optical-chart-meta">Scale: ±50 µm</span>
            </div>
            <canvas id="canvas-spot-diagram" class="optical-canvas optical-spot-canvas" width="320" height="320" style="background:${P.bg};aspect-ratio:1/1;width:100%;height:auto;"></canvas>
            <div class="optical-legend">
              <span class="optical-legend-item"><span class="optical-legend-dot" data-optical-swatch="spot" style="background:${P.spot};"></span>Rays (${Number.isFinite(this.currentSpotData.count) ? this.currentSpotData.count : 'Unavailable'})</span>
              <span class="optical-legend-item"><span class="optical-legend-dot optical-legend-dot-dashed" data-optical-swatch="airy" style="border-color:${P.airy};"></span>Airy Disk: ${this.currentAperture !== null && this.currentWavelengthNm !== null ? `${(1.22 * this.currentWavelengthNm * 1e-3 * this.currentAperture).toFixed(2)} µm` : 'Unavailable'}</span>
              <span class="optical-legend-item"><span class="optical-legend-dot optical-legend-dot-solid" data-optical-swatch="rms" style="border-color:${P.rms};"></span>RMS Radius</span>
            </div>
          </div>

          <div class="optical-chart-card">
            <div class="optical-chart-header">
              <span class="optical-chart-title"><span class="icon-slot" data-omni-icon="mtfCurve"></span> Experimental MTF Estimate</span>
              <span class="optical-chart-meta">Spatial Freq: ${this.currentMaxFrequencyLpMm === null ? 'Unavailable' : `0 - ${this.currentMaxFrequencyLpMm} lp/mm`}</span>
            </div>
            <canvas id="canvas-mtf-curve" class="optical-canvas optical-mtf-canvas" width="420" height="260" style="background:${P.bg};aspect-ratio:420/260;width:100%;height:auto;"></canvas>
            <div class="optical-legend">
              <span class="optical-legend-item"><span class="optical-legend-line" data-optical-swatch="diff" style="background:${P.diff};"></span>Diffraction Limit</span>
              <span class="optical-legend-item"><span class="optical-legend-line" data-optical-swatch="sagittal" style="background:${P.sagittal};"></span>Sagittal (S)</span>
              <span class="optical-legend-item"><span class="optical-legend-line" data-optical-swatch="tangential" style="background:${P.tangential};"></span>Tangential (T)</span>
            </div>
          </div>
        </div>

        <div class="optical-table-card">
          <div class="optical-section-title optical-table-heading">
            <span class="icon-slot" data-omni-icon="lensElement"></span> User-Supplied Optical Surface Table — Experimental
          </div>
          <div class="optical-table-wrap">
            <table class="optical-table">
              <thead class="optical-table-head">
                <tr>
                  <th style="position:sticky;top:0;z-index:1;">Surf #</th>
                  <th style="position:sticky;top:0;z-index:1;">Element Name</th>
                  <th style="position:sticky;top:0;z-index:1;">Radius (mm)</th>
                  <th style="position:sticky;top:0;z-index:1;">Thickness (mm)</th>
                  <th style="position:sticky;top:0;z-index:1;">Glass Catalog</th>
                  <th style="position:sticky;top:0;z-index:1;">Refractive Index (nd)</th>
                  <th style="position:sticky;top:0;z-index:1;">Abbe # (Vd)</th>
                  <th style="position:sticky;top:0;z-index:1;">Clear Dia (mm)</th>
                </tr>
              </thead>
              <tbody id="optical-prescription-tbody">
                ${this._renderPrescriptionRows()}
              </tbody>
            </table>
          </div>
          <div class="sample-status" role="status">${(Array.isArray(data.warnings) && data.warnings.length > 0 ? data.warnings : ['Experimental results; independent optical validation is unavailable.']).map((warning) => String(warning).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('<br>')}</div>
        </div>
      </div>
    `;

    if (typeof window !== 'undefined' && window.OmniIcons) {
      window.OmniIcons.hydrateAll(this.container);
    }

    if (
      !this._themeListenerAttached &&
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      this._themeListenerAttached = true;
      this._onThemeChange = () => {
        if (this.container && this.container.isConnected === false) {
          this.destroy();
          return;
        }
        this._applyThemeToCanvases();
      };
      document.addEventListener('omni:theme-change', this._onThemeChange);
    }

    this._setupOpticalCanvasInteractions('canvas-spot-diagram', this.spotView, () => this._drawSpotDiagram());
    this._setupOpticalCanvasInteractions('canvas-mtf-curve', this.mtfView, () => this._drawMTFCurve());

    if (!this._windowPanBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._windowPanBound = true;
      this._onWindowClearPanning = () => {
        this.spotView.isPanning = false;
        this.mtfView.isPanning = false;
      };
      window.addEventListener('mouseup', this._onWindowClearPanning);
      window.addEventListener('blur', this._onWindowClearPanning);
    }

    // Render Canvas Charts
    this._drawSpotDiagram();
    this._drawMTFCurve();
  }

  _setupOpticalCanvasInteractions(canvasId, viewState, drawFn) {
    const canvas = this._resolveCanvas(canvasId);
    if (!canvas || typeof canvas.addEventListener !== 'function') return;
    const defaultW = canvasId === 'canvas-spot-diagram' ? 320 : 420;
    const defaultH = canvasId === 'canvas-spot-diagram' ? 320 : 260;

    canvas.addEventListener('mousedown', (event) => {
      if (event.button === 0 || event.button === 1) {
        viewState.isPanning = true;
        viewState.lastX = event.clientX ?? 0;
        viewState.lastY = event.clientY ?? 0;
      }
    });
    canvas.addEventListener('mousemove', (event) => {
      if (!viewState.isPanning) return;
      const { w: logicalW, h: logicalH } = this._getCanvasLogicalSize(canvas, defaultW, defaultH);
      const rect = canvas.getBoundingClientRect
        ? canvas.getBoundingClientRect()
        : { left: 0, top: 0, width: logicalW, height: logicalH };
      const scaleX = rect.width > 0 ? logicalW / rect.width : 1;
      const scaleY = rect.height > 0 ? logicalH / rect.height : 1;
      const dx = (event.clientX ?? 0) - viewState.lastX;
      const dy = (event.clientY ?? 0) - viewState.lastY;
      viewState.panX += dx * scaleX;
      viewState.panY += dy * scaleY;
      viewState.lastX = event.clientX ?? 0;
      viewState.lastY = event.clientY ?? 0;
      drawFn();
    });
    const endPan = () => {
      viewState.isPanning = false;
    };
    canvas.addEventListener('mouseup', endPan);
    canvas.addEventListener('mouseleave', endPan);
    canvas.addEventListener(
      'wheel',
      (event) => {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        const isPinch = Boolean(event.ctrlKey || event.metaKey);
        const hasDeltaX = typeof event.deltaX === 'number' && Number.isFinite(event.deltaX);
        const isMouseWheel =
          !hasDeltaX ||
          event.deltaMode === 1 ||
          (event.deltaX === 0 &&
            typeof event.wheelDeltaY === 'number' &&
            event.wheelDeltaY !== 0 &&
            event.wheelDeltaY % 120 === 0);

        const { w: logicalW, h: logicalH } = this._getCanvasLogicalSize(canvas, defaultW, defaultH);
        const rect = canvas.getBoundingClientRect
          ? canvas.getBoundingClientRect()
          : { left: 0, top: 0, width: logicalW, height: logicalH };
        const scaleX = rect.width > 0 ? logicalW / rect.width : 1;
        const scaleY = rect.height > 0 ? logicalH / rect.height : 1;

        if (!isPinch && !isMouseWheel) {
          viewState.panX -= event.deltaX * scaleX;
          viewState.panY -= (Number.isFinite(event.deltaY) ? event.deltaY : 0) * scaleY;
          drawFn();
          return;
        }

        const mouseX = ((event.clientX ?? 0) - rect.left) * scaleX;
        const mouseY = ((event.clientY ?? 0) - rect.top) * scaleY;
        const deltaY = typeof event.deltaY === 'number' && Number.isFinite(event.deltaY) ? event.deltaY : 0;
        const factor = deltaY < 0 ? 1.15 : 0.87;
        const nextZoom = Math.max(0.4, Math.min(8.0, viewState.zoom * factor));
        viewState.panX = mouseX - ((mouseX - viewState.panX) / viewState.zoom) * nextZoom;
        viewState.panY = mouseY - ((mouseY - viewState.panY) / viewState.zoom) * nextZoom;
        viewState.zoom = nextZoom;
        drawFn();
      },
      { passive: false }
    );
    canvas.addEventListener('dblclick', () => {
      viewState.zoom = 1.0;
      viewState.panX = 0;
      viewState.panY = 0;
      drawFn();
    });
  }

  _renderPrescriptionRows() {
    if (!this.currentSurfaces || this.currentSurfaces.length === 0) {
      return `<tr><td colspan="8" class="optical-table-empty">No optical surfaces loaded.</td></tr>`;
    }

    return this.currentSurfaces
      .map((s, idx) => {
        const radius = Number.isFinite(s.radius) ? (s.radius === 0 ? 'Flat' : s.radius.toFixed(2)) : 'Unavailable';
        const thick = Number.isFinite(s.thickness) ? s.thickness.toFixed(2) : '—';
        const glass = 'User-supplied';
        const nd = Number.isFinite(s.nTransmitted) ? s.nTransmitted.toFixed(4) : 'Unavailable';
        const vd = '—';
        const clearDia = Number.isFinite(s.clearRadius) ? (s.clearRadius * 2).toFixed(1) : 'Unavailable';

        return `
        <tr class="optical-table-row">
          <td class="optical-table-cell-id">${idx + 1}</td>
          <td>Surface ${idx + 1}</td>
          <td class="optical-table-cell-mono">${radius}</td>
          <td class="optical-table-cell-mono">${thick}</td>
          <td class="optical-table-cell-catalog">${glass}</td>
          <td class="optical-table-cell-mono">${nd}</td>
          <td class="optical-table-cell-mono">${vd}</td>
          <td class="optical-table-cell-mono">${clearDia}</td>
        </tr>
      `;
      })
      .join('');
  }

  _drawSpotDiagram() {
    const canvas = this._resolveCanvas('canvas-spot-diagram');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h } = this._prepareHiDpiCanvas(canvas, ctx, 320, 320);
    const P = this._palette();
    const view = this.spotView || { zoom: 1, panX: 0, panY: 0 };
    const zoom = Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : 1;
    const panX = Number.isFinite(view.panX) ? view.panX : 0;
    const panY = Number.isFinite(view.panY) ? view.panY : 0;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);

    const cX = w / 2;
    const cY = h / 2;

    // Grid reticle
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1 / zoom;
    ctx.beginPath();
    ctx.moveTo(cX, -h);
    ctx.lineTo(cX, h * 2);
    ctx.moveTo(-w, cY);
    ctx.lineTo(w * 2, cY);
    ctx.stroke();

    // Concentric coordinate rings (10, 25, 50 microns) scaled to fit min(w, h) cleanly
    const scale = Math.max(1.0, (Math.min(w, h) * 0.42) / 50); // pixels per micron
    const ringsMicrons = [10, 25, 50];
    ctx.strokeStyle = P.ring;
    for (const rUm of ringsMicrons) {
      ctx.beginPath();
      ctx.arc(cX, cY, rUm * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = P.muted;
      ctx.font = '9px monospace';
      ctx.fillText(`${rUm}µm`, cX + rUm * scale + 2, cY - 2);
    }

    // Airy / RMS Spot Circles (non-negative finite radii only; Canvas2D throws IndexSizeError on r < 0)
    if (
      Number.isFinite(this.currentWavelengthNm) &&
      this.currentWavelengthNm > 0 &&
      Number.isFinite(this.currentAperture) &&
      this.currentAperture > 0
    ) {
      const airyRadiusUm = 1.22 * (this.currentWavelengthNm / 1000) * this.currentAperture;
      ctx.strokeStyle = P.airy;
      ctx.lineWidth = 1 / zoom;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(cX, cY, Math.max(3, airyRadiusUm * scale), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (
      this.currentSpotData &&
      Number.isFinite(this.currentSpotData.rmsRadiusMm) &&
      this.currentSpotData.rmsRadiusMm >= 0
    ) {
      const rmsRadiusUm = this.currentSpotData.rmsRadiusMm * 1000;
      ctx.strokeStyle = P.rms;
      ctx.lineWidth = 1.5 / zoom;
      ctx.beginPath();
      ctx.arc(cX, cY, rmsRadiusUm * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Plot ray intersection points
    const spots = this.currentSpotData && this.currentSpotData.spots ? this.currentSpotData.spots : [];
    if (spots.length > 0) {
      const centX = Number.isFinite(this.currentSpotData.centroidX) ? this.currentSpotData.centroidX : 0;
      const centY = Number.isFinite(this.currentSpotData.centroidY) ? this.currentSpotData.centroidY : 0;

      ctx.fillStyle = P.spot;
      for (let i = 0; i < spots.length; i++) {
        const pt = spots[i];
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        const px = cX + (pt.x - centX) * 1000 * scale;
        const py = cY - (pt.y - centY) * 1000 * scale;
        ctx.beginPath();
        ctx.arc(px, py, 2 / Math.sqrt(zoom), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Centroid crosshair
    ctx.strokeStyle = P.centroid;
    ctx.lineWidth = 1.5 / zoom;
    ctx.beginPath();
    ctx.moveTo(cX - 5, cY);
    ctx.lineTo(cX + 5, cY);
    ctx.moveTo(cX, cY - 5);
    ctx.lineTo(cX, cY + 5);
    ctx.stroke();
    ctx.restore();
  }

  _drawMTFCurve() {
    const canvas = this._resolveCanvas('canvas-mtf-curve');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h } = this._prepareHiDpiCanvas(canvas, ctx, 420, 260);
    const P = this._palette();
    const view = this.mtfView || { zoom: 1, panX: 0, panY: 0 };
    const zoom = Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : 1;
    const panX = Number.isFinite(view.panX) ? view.panX : 0;
    const panY = Number.isFinite(view.panY) ? view.panY : 0;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);

    const padL = 35,
      padR = 15,
      padT = 15,
      padB = 25;
    const plotW = Math.max(1, w - padL - padR);
    const plotH = Math.max(1, h - padT - padB);

    // Grid lines
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1 / zoom;
    for (let m = 0; m <= 1.0; m += 0.2) {
      const y = padT + plotH * (1.0 - m);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      ctx.fillStyle = P.text;
      ctx.font = '8px monospace';
      ctx.fillText(m.toFixed(1), 8, y + 3);
    }

    const freqs = this.currentMTFData?.frequencies;
    const tang = this.currentMTFData?.tangentialMTF;
    const sagi = this.currentMTFData?.sagittalMTF;
    const diff = this.currentMTFData?.diffractionLimitMTF;
    if (
      !Array.isArray(freqs) ||
      !Array.isArray(tang) ||
      !Array.isArray(sagi) ||
      !Array.isArray(diff) ||
      freqs.length === 0 ||
      tang.length !== freqs.length ||
      sagi.length !== freqs.length ||
      diff.length !== freqs.length
    ) {
      ctx.fillStyle = P.text;
      ctx.font = '12px sans-serif';
      ctx.fillText('No calculated MTF data', padL + 8, padT + 18);
      ctx.restore();
      return;
    }

    let rawMaxFreq = 0;
    for (const f of freqs) {
      if (Number.isFinite(f) && f > rawMaxFreq) rawMaxFreq = f;
    }
    const maxFreq = rawMaxFreq > 0 ? rawMaxFreq : 1;
    const freqStep = Math.max(10, Math.ceil(rawMaxFreq / 6 / 10) * 10);
    for (let f = 0; f <= rawMaxFreq; f += freqStep) {
      const x = padL + (f / maxFreq) * plotW;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = P.text;
      ctx.font = '8px monospace';
      ctx.fillText(f.toString(), x - 6, h - 8);
    }

    const plotCurve = (values, color, lineWidth = 2, isDashed = false) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth / zoom;
      if (isDashed) ctx.setLineDash([3, 3]);
      else ctx.setLineDash([]);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < values.length; i++) {
        const freq = freqs[i];
        const val = values[i];
        if (!Number.isFinite(freq) || !Number.isFinite(val)) {
          started = false;
          continue;
        }
        const x = padL + (Math.max(0, Math.min(freq, maxFreq)) / maxFreq) * plotW;
        const y = padT + plotH * (1.0 - Math.max(0, Math.min(1.0, val)));
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();
      ctx.setLineDash([]);
    };

    // 1. Diffraction Limit (Amber / Dashed)
    plotCurve(diff, P.diff, 1.5, true);

    // 2. Sagittal MTF (Sky Blue)
    plotCurve(sagi, P.sagittal, 2.0, false);

    // 3. Tangential MTF (Rose / Coral)
    plotCurve(tang, P.tangential, 2.0, false);
    ctx.restore();
  }
}

if (typeof window !== 'undefined') {
  window.OpticalInspectorUI = OpticalInspectorUI;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { OpticalInspectorUI };
}
