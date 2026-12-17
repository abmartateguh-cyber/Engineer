/**
 * Experimental waveform viewer for results returned by the local SPICE path.
 * It does not create example traces or claim simulator or instrument conformance.
 */

'use strict';

class SpiceOscilloscopeUI {
  constructor(containerId, solveCircuit) {
    this.container =
      typeof containerId === 'string'
        ? typeof document !== 'undefined' && document
          ? document.getElementById(containerId)
          : null
        : containerId || (typeof document !== 'undefined' && document ? document.getElementById(containerId) : null);
    this.solveCircuit = solveCircuit;
    this.canvas = null;
    this.ctx = null;
    this.waveforms = [];
    this.hoverTime = null;
    this.maxTimeMs = 0;
    this.zoomX = 1.0;
    this.zoomY = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.isPanning = false;
    this.lastPointer = { x: 0, y: 0 };
    this._themeListenerAttached = false;
    this._onThemeChange = null;
    this._windowPanBound = false;
    this._onWindowClearPanning = null;
    this.draftRequestJson = '';
    this.lastResult = null;
    this._solveSeq = 0;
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
    this.isPanning = false;
    this.hoverTime = null;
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

  hasMountedForm() {
    return Boolean(this.container?.querySelector?.('#spice-request-json'));
  }

  _palette() {
    const mode = this._themeMode();
    if (mode === 'light') {
      return {
        frameBg: '#f8fafc',
        frameBorder: '#cbd5e1',
        canvasBg: '#ffffff',
        graticule: '#e2e8f0',
        axis: '#334155',
        label: '#334155',
        reticle: 'rgba(15, 23, 42, 0.5)',
        traceColors: ['#b45309', '#0284c7', '#be185d', '#6d28d9', '#047857', '#c2410c', '#1d4ed8']
      };
    }
    if (mode === 'high-contrast') {
      return {
        frameBg: '#000000',
        frameBorder: '#64748b',
        canvasBg: '#000000',
        graticule: 'rgba(106, 168, 255, 0.24)',
        axis: '#94a3b8',
        label: '#f8fafc',
        reticle: 'rgba(255, 255, 255, 0.85)',
        traceColors: ['#fde047', '#6aa8ff', '#fb7185', '#c4b5fd', '#4ade80', '#fb923c', '#38bdf8']
      };
    }
    return {
      frameBg: '#0a0e17',
      frameBorder: '#334155',
      canvasBg: '#030712',
      graticule: 'rgba(56, 189, 248, 0.12)',
      axis: 'rgba(148, 163, 184, 0.45)',
      label: '#cbd5e1',
      reticle: 'rgba(255, 255, 255, 0.65)',
      traceColors: ['#facc15', '#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#fb923c', '#60a5fa']
    };
  }

  _applyThemeToElements() {
    const P = this._palette();
    const frame = this.container?.querySelector?.('#spice-scope-frame');
    if (frame && frame.style) {
      frame.style.background = P.frameBg;
      frame.style.borderColor = P.frameBorder;
    }
    if (this.canvas && this.canvas.style) {
      this.canvas.style.background = P.canvasBg;
    }
    if (this.waveforms.length > 0) {
      this.waveforms.forEach((waveform, index) => {
        waveform.color = P.traceColors[index % P.traceColors.length];
      });
      this._renderLegend();
      this._updateCursorReadout(this.hoverTime ?? 0);
    }
    this._drawGraticuleAndTraces();
  }

  render() {
    if (!this.container) return;
    const existingInput = this.container.querySelector?.('#spice-request-json');
    if (existingInput && typeof existingInput.value === 'string') {
      this.draftRequestJson = existingInput.value;
    }
    const P = this._palette();
    this.container.innerHTML = `
      <div class="oscilloscope-layout">
        <div class="oscilloscope-header">
          <div class="oscilloscope-title">Experimental SPICE waveform viewer</div>
          <div class="oscilloscope-subtitle">Provide an explicit transient request in SI units. This path is experimental and has not passed independent accuracy or convergence review.</div>
        </div>
        <form id="spice-request-form" class="oscilloscope-form">
          <label for="spice-request-json" class="oscilloscope-label">Circuit and analysis JSON</label>
          <textarea id="spice-request-json" class="oscilloscope-textarea code-editor-textarea" rows="9" spellcheck="false" aria-describedby="spice-request-help"></textarea>
          <div id="spice-request-help" class="oscilloscope-help">
            Required: <code>analysis</code> with <code>type</code>, <code>stopTimeS</code>, <code>stepS</code>, plus a <code>components</code> array. Supported components: <code>resistor</code> (id, n1, n2, resistanceOhm), <code>capacitor</code> (id, n1, n2, capacitanceF, initialVoltageV), <code>inductor</code> (id, n1, n2, inductanceH, initialCurrentA), <code>voltage_source</code> (id, nPlus, nMinus, dcVoltageV, optional waveform), and <code>current_source</code> (id, nFrom, nTo, currentA). Use node <code>0</code> for ground. Voltage waveforms require explicit STEP, SINE, or PULSE values. Limits: 24 components, 12 MNA unknowns, and 2,000 time steps.
          </div>
          <div class="oscilloscope-actions">
            <button type="submit" class="btn-primary" id="spice-run-button">Run experimental transient</button>
            <span id="spice-run-status" class="oscilloscope-status" role="status" aria-live="polite">No solve has been run.</span>
          </div>
        </form>
        <div id="spice-result-panel" hidden class="result-panel">
          <div id="spice-maturity-warning" class="status-indicator status-warn">Experimental solver output; no independent accuracy, convergence, or manufacturing validation is available.</div>
          <div id="spice-node-legend" class="oscilloscope-legend"></div>
          <div id="spice-scope-frame" class="oscilloscope-frame" style="background:${P.frameBg};border-color:${P.frameBorder};">
            <canvas id="canvas-oscilloscope-screen" class="oscilloscope-canvas" width="780" height="320" style="background:${P.canvasBg};aspect-ratio:780/320;width:100%;height:auto;"></canvas>
            <div id="scope-cursor-readout" class="oscilloscope-readout"></div>
          </div>
          <div id="spice-run-summary" class="oscilloscope-summary"></div>
          <div id="spice-run-warnings" class="oscilloscope-warnings"></div>
        </div>
      </div>`;

    const requestInput = this.container.querySelector?.('#spice-request-json');
    if (requestInput) {
      if (this.draftRequestJson) requestInput.value = this.draftRequestJson;
      requestInput.addEventListener?.('input', () => {
        this.draftRequestJson = requestInput.value;
      });
    }

    this.canvas = this.container.querySelector('#canvas-oscilloscope-screen');
    this.ctx = this.canvas?.getContext('2d') || null;
    this._setupCanvas();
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
        this._applyThemeToElements();
      };
      document.addEventListener('omni:theme-change', this._onThemeChange);
    }
    this.container
      .querySelector('#spice-request-form')
      ?.addEventListener('submit', (event) => this._submitRequest(event));
    if (this.lastResult?.success && this.lastResult?.transient) {
      this.renderResult(this.lastResult);
    }
  }

  async _submitRequest(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const status = this.container?.querySelector('#spice-run-status');
    const button = this.container?.querySelector('#spice-run-button');
    const input = this.container?.querySelector('#spice-request-json');
    if (input && typeof input.value === 'string') {
      this.draftRequestJson = input.value;
    }
    if (!this.solveCircuit) {
      if (status) status.textContent = 'The SPICE service is unavailable.';
      return;
    }

    let request;
    try {
      request = JSON.parse(input ? input.value : '{}');
    } catch (error) {
      if (status) status.textContent = `Invalid JSON: ${error.message}`;
      return;
    }

    const seq = ++this._solveSeq;
    if (button) button.disabled = true;
    if (status) status.textContent = 'Running the experimental transient solver…';
    try {
      const result = await this.solveCircuit(request);
      if (seq !== this._solveSeq) return;
      this.renderResult(result);
    } catch (error) {
      if (seq !== this._solveSeq) return;
      this._showFailure(error?.message || 'The SPICE service failed.');
    } finally {
      if (seq === this._solveSeq && button) button.disabled = false;
    }
  }

  renderResult(result) {
    if (!result?.success || !result.transient) {
      this._showFailure(result?.error?.message || 'No transient result was returned.');
      return;
    }

    const times = result.transient.time;
    const nodeSamples = result.transient.nodes;
    if (!Array.isArray(times) || !nodeSamples || typeof nodeSamples !== 'object') {
      this._showFailure('The service returned a result with an unsupported waveform shape.');
      return;
    }

    const colors = this._palette().traceColors;
    this.waveforms = Object.entries(nodeSamples)
      .filter(([node]) => node !== '0')
      .map(([name, samples], index) => ({
        name,
        color: colors[index % colors.length],
        points: Array.isArray(samples)
          ? samples.slice(0, times.length).map((value, sampleIndex) => ({ t: times[sampleIndex], v: value }))
          : []
      }))
      .filter(
        (waveform) =>
          waveform.points.length > 0 &&
          waveform.points.every((point) => Number.isFinite(point.t) && Number.isFinite(point.v))
      );
    let maxTimeMs = 0;
    for (const t of times) {
      if (Number.isFinite(t) && t > maxTimeMs) maxTimeMs = t;
    }
    this.maxTimeMs = maxTimeMs;
    if (this.waveforms.length === 0 || this.maxTimeMs <= 0) {
      this._showFailure('The service returned no plottable non-ground node samples.');
      return;
    }

    this.lastResult = result;
    this.zoomX = 1.0;
    this.zoomY = 1.0;
    this.panX = 0;
    this.panY = 0;

    const status = this.container?.querySelector?.('#spice-run-status');
    if (status) status.textContent = 'Experimental result returned. Review the warning before interpreting it.';
    const resultPanel = this.container?.querySelector?.('#spice-result-panel');
    if (resultPanel) resultPanel.hidden = false;
    this._renderLegend();
    this._renderSummary(result, times.length);
    this._renderWarnings(result.warnings);
    this._drawGraticuleAndTraces();
    this._updateCursorReadout(this.hoverTime ?? 0);
  }

  _showFailure(message) {
    this.lastResult = null;
    const status = this.container?.querySelector?.('#spice-run-status');
    if (status) status.textContent = `No result: ${message}`;
    const resultPanel = this.container?.querySelector?.('#spice-result-panel');
    if (resultPanel) resultPanel.hidden = true;
    this.waveforms = [];
    this.maxTimeMs = 0;
    this._drawGraticuleAndTraces();
  }

  _renderLegend() {
    const legend = this.container?.querySelector?.('#spice-node-legend');
    if (!legend) return;
    legend.replaceChildren();
    for (const waveform of this.waveforms) {
      const label = document.createElement('span');
      label.style.color = waveform.color;
      label.textContent = `Node ${waveform.name} (V)`;
      legend.append(label);
    }
  }

  _renderSummary(result, sampleCount) {
    const stepMs = result.analysis?.stepS * 1000;
    const summary = this.container?.querySelector?.('#spice-run-summary');
    if (!summary) return;
    const details = [
      `${sampleCount} returned samples`,
      `${this.waveforms.length} node voltage traces`,
      `end time ${this.maxTimeMs.toFixed(4)} ms`
    ];
    if (Number.isFinite(stepMs)) details.push(`requested time step ${stepMs} ms`);
    summary.textContent = details.join(' · ');
  }

  _renderWarnings(warnings) {
    const warningContainer = this.container?.querySelector?.('#spice-run-warnings');
    if (!warningContainer) return;
    const safeWarnings = Array.isArray(warnings) ? warnings.filter((warning) => typeof warning === 'string') : [];
    warningContainer.textContent = safeWarnings.join(' ');
  }

  _setupCanvas() {
    if (!this.canvas || typeof this.canvas.addEventListener !== 'function') return;
    this.canvas.addEventListener('mousedown', (event) => {
      if (event.button === 0 || event.button === 1) {
        this.isPanning = true;
        this.lastPointer = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
      }
    });
    this.canvas.addEventListener('mousemove', (event) => {
      const rect = this.canvas.getBoundingClientRect
        ? this.canvas.getBoundingClientRect()
        : { left: 0, top: 0, width: this.canvas.width, height: this.canvas.height };
      const width = this.canvas.width || 780;
      const height = this.canvas.height || 320;
      const scaleX = rect.width > 0 ? width / rect.width : 1;
      const scaleY = rect.height > 0 ? height / rect.height : 1;

      if (this.isPanning) {
        const dx = (event.clientX ?? 0) - this.lastPointer.x;
        const dy = (event.clientY ?? 0) - this.lastPointer.y;
        this.panX += dx * scaleX;
        this.panY += dy * scaleY;
        this.lastPointer = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
      }

      const canvasX = ((event.clientX ?? 0) - rect.left) * scaleX;
      const fraction = width * this.zoomX > 0 ? (canvasX - this.panX) / (width * this.zoomX) : 0;
      this.hoverTime = Math.max(0, Math.min(1, fraction)) * this.maxTimeMs;
      this._updateCursorReadout(this.hoverTime);
      this._drawGraticuleAndTraces();
    });
    const endPan = () => {
      this.isPanning = false;
    };
    this.canvas.addEventListener('mouseup', endPan);
    if (!this._windowPanBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._windowPanBound = true;
      this._onWindowClearPanning = () => {
        this.isPanning = false;
      };
      window.addEventListener('mouseup', this._onWindowClearPanning);
      window.addEventListener('blur', this._onWindowClearPanning);
    }
    this.canvas.addEventListener('mouseleave', () => {
      this.isPanning = false;
      this.hoverTime = null;
      this._updateCursorReadout(0);
      this._drawGraticuleAndTraces();
    });
    this.canvas.addEventListener(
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

        const rect = this.canvas.getBoundingClientRect
          ? this.canvas.getBoundingClientRect()
          : { left: 0, top: 0, width: this.canvas.width, height: this.canvas.height };
        const width = this.canvas.width || 780;
        const height = this.canvas.height || 320;
        const scaleX = rect.width > 0 ? width / rect.width : 1;
        const scaleY = rect.height > 0 ? height / rect.height : 1;

        if (!isPinch && !isMouseWheel) {
          this.panX -= event.deltaX * scaleX;
          this.panY -= (Number.isFinite(event.deltaY) ? event.deltaY : 0) * scaleY;
          this._drawGraticuleAndTraces();
          return;
        }

        const mouseX = ((event.clientX ?? 0) - rect.left) * scaleX;
        const mouseY = ((event.clientY ?? 0) - rect.top) * scaleY;
        const deltaY = typeof event.deltaY === 'number' && Number.isFinite(event.deltaY) ? event.deltaY : 0;
        const zoomFactor = deltaY < 0 ? 1.15 : 0.87;
        const scaleTime = !event.shiftKey;
        const scaleVoltage = !event.altKey;
        const nextZoomX = scaleTime ? Math.max(0.5, Math.min(20.0, this.zoomX * zoomFactor)) : this.zoomX;
        const nextZoomY = scaleVoltage ? Math.max(0.5, Math.min(20.0, this.zoomY * zoomFactor)) : this.zoomY;

        this.panX = mouseX - ((mouseX - this.panX) / this.zoomX) * nextZoomX;
        this.panY = mouseY - ((mouseY - this.panY) / this.zoomY) * nextZoomY;
        this.zoomX = nextZoomX;
        this.zoomY = nextZoomY;
        this._drawGraticuleAndTraces();
      },
      { passive: false }
    );
    this.canvas.addEventListener('dblclick', () => {
      this.zoomX = 1.0;
      this.zoomY = 1.0;
      this.panX = 0;
      this.panY = 0;
      this._drawGraticuleAndTraces();
    });
  }

  _valueAt(waveform, timeMs) {
    const points = waveform.points;
    if (points.length === 1 || timeMs <= points[0].t) return points[0].v;
    for (let index = 1; index < points.length; index++) {
      const right = points[index];
      if (right.t >= timeMs) {
        const left = points[index - 1];
        const span = right.t - left.t;
        if (span <= 0) return right.v;
        const fraction = (timeMs - left.t) / span;
        return left.v + fraction * (right.v - left.v);
      }
    }
    return points[points.length - 1].v;
  }

  _updateCursorReadout(timeMs) {
    const readout = this.container?.querySelector('#scope-cursor-readout');
    if (!readout) return;
    readout.replaceChildren();
    const timeLabel = document.createElement('span');
    timeLabel.textContent = `Time: ${timeMs.toFixed(4)} ms`;
    readout.append(timeLabel);
    for (const waveform of this.waveforms) {
      const valueLabel = document.createElement('span');
      valueLabel.style.color = waveform.color;
      valueLabel.textContent = `${waveform.name}: ${this._valueAt(waveform, timeMs).toFixed(6)} V`;
      readout.append(valueLabel);
    }
  }

  _drawGraticuleAndTraces() {
    if (!this.canvas || !this.ctx) return;
    const ctx = this.ctx;
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (!(width > 0 && height > 0)) return;
    const P = this._palette();
    const zoomX = Number.isFinite(this.zoomX) && this.zoomX > 0 ? this.zoomX : 1;
    const zoomY = Number.isFinite(this.zoomY) && this.zoomY > 0 ? this.zoomY : 1;
    const panX = Number.isFinite(this.panX) ? this.panX : 0;
    const panY = Number.isFinite(this.panY) ? this.panY : 0;

    ctx.clearRect(0, 0, width, height);
    if (typeof ctx.fillRect === 'function') {
      ctx.fillStyle = P.canvasBg;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.strokeStyle = P.graticule;
    ctx.lineWidth = 1;
    const divX = (width / 10) * zoomX;
    const divY = (height / 8) * zoomY;
    const startCol = Math.ceil((0 - panX) / divX);
    const endCol = Math.min(startCol + 200, Math.floor((width - panX) / divX));
    for (let col = startCol; col <= endCol; col++) {
      const x = col * divX + panX;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    const startRow = Math.ceil((0 - panY) / divY);
    const endRow = Math.min(startRow + 200, Math.floor((height - panY) / divY));
    for (let row = startRow; row <= endRow; row++) {
      const y = row * divY + panY;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    let minV = Infinity;
    let maxV = -Infinity;
    for (const waveform of this.waveforms) {
      for (const point of waveform.points) {
        if (Number.isFinite(point.v)) {
          if (point.v < minV) minV = point.v;
          if (point.v > maxV) maxV = point.v;
        }
      }
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV) || this.maxTimeMs <= 0) return;
    if (maxV === minV) {
      const padding = Math.max(1, Math.abs(maxV) * 0.1);
      minV -= padding;
      maxV += padding;
    } else {
      const padding = (maxV - minV) * 0.08;
      minV -= padding;
      maxV += padding;
    }

    // Draw zero-volt reference axis when visible
    const zeroY = (height - ((0 - minV) / (maxV - minV)) * height) * zoomY + panY;
    if (zeroY >= 0 && zeroY <= height) {
      ctx.strokeStyle = P.axis;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, zeroY);
      ctx.lineTo(width, zeroY);
      ctx.stroke();
    }

    // Axis scale labels reflecting active zoom/pan window
    if (typeof ctx.fillText === 'function') {
      const vTop = maxV - ((0 - panY) / (height * zoomY)) * (maxV - minV);
      const vBot = maxV - ((height - panY) / (height * zoomY)) * (maxV - minV);
      const tLeft = ((0 - panX) / (width * zoomX)) * this.maxTimeMs;
      const tRight = ((width - panX) / (width * zoomX)) * this.maxTimeMs;
      ctx.fillStyle = P.label;
      ctx.font = '10px monospace';
      ctx.fillText(`${vTop.toFixed(2)} V`, 6, 12);
      ctx.fillText(`${vBot.toFixed(2)} V`, 6, height - 6);
      ctx.fillText(`${tLeft.toFixed(2)} ms`, 6, height - 18);
      ctx.fillText(`${tRight.toFixed(2)} ms`, Math.max(6, width - 64), height - 6);
    }

    for (let idx = 0; idx < this.waveforms.length; idx++) {
      const waveform = this.waveforms[idx];
      ctx.strokeStyle = waveform.color || P.traceColors[idx % P.traceColors.length];
      ctx.lineWidth = 2;
      ctx.beginPath();
      waveform.points.forEach((point, index) => {
        const x = (point.t / this.maxTimeMs) * width * zoomX + panX;
        const y = (height - ((point.v - minV) / (maxV - minV)) * height) * zoomY + panY;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    if (this.hoverTime !== null) {
      const x = (this.hoverTime / this.maxTimeMs) * width * zoomX + panX;
      ctx.strokeStyle = P.reticle;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

if (typeof window !== 'undefined') window.SpiceOscilloscopeUI = SpiceOscilloscopeUI;
if (typeof module !== 'undefined' && module.exports) module.exports = { SpiceOscilloscopeUI };
