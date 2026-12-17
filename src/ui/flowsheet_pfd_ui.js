/**
 * Experimental plant flowsheet panel.
 * Renders caller-provided stream results without generating sample values.
 */

const EXAMPLE_FLOWSHEET_REQUEST = Object.freeze({
  maxIterations: 50,
  tolerance: 1e-4,
  streams: [
    {
      id: 'S_FEED_A',
      name: 'Methane_Feed',
      temperatureC: 25,
      pressureKPa: 500,
      molarFlowKmolH: 60,
      vaporFraction: 1,
      composition: { Methane: 0.9, Ethane: 0.1 }
    },
    {
      id: 'S_FEED_B',
      name: 'Ethane_Trim',
      temperatureC: 45,
      pressureKPa: 480,
      molarFlowKmolH: 40,
      vaporFraction: 1,
      composition: { Methane: 0.2, Ethane: 0.8 }
    },
    {
      id: 'S_MIXED',
      name: 'Mixer_Outlet_Guess',
      temperatureC: 30,
      pressureKPa: 480,
      molarFlowKmolH: 100,
      vaporFraction: 1,
      composition: { Methane: 0.62, Ethane: 0.38 }
    },
    {
      id: 'S_PRODUCT',
      name: 'Heated_Product',
      temperatureC: 30,
      pressureKPa: 460,
      molarFlowKmolH: 100,
      vaporFraction: 1,
      composition: { Methane: 0.62, Ethane: 0.38 }
    }
  ],
  units: [
    {
      id: 'M-101',
      type: 'MIXER',
      name: 'Feed Mixer M-101',
      config: { inletStreamIds: ['S_FEED_A', 'S_FEED_B'], outletStreamId: 'S_MIXED' }
    },
    {
      id: 'E-101',
      type: 'HEATER',
      name: 'Process Preheater E-101',
      config: { inletStreamId: 'S_MIXED', outletStreamId: 'S_PRODUCT', outletTemperatureC: 120, pressureDropKPa: 20 }
    }
  ]
});

class FlowsheetPfdUI {
  constructor(containerId, solveFlowsheet = null) {
    this.container =
      typeof containerId === 'string'
        ? typeof document !== 'undefined' && document
          ? document.getElementById(containerId)
          : null
        : containerId || null;
    this.solveFlowsheet = typeof solveFlowsheet === 'function' ? solveFlowsheet : null;
    this.draftJson = '';
    this.lastResult = null;
    this._solveSeq = 0;
  }

  setSolveCallback(fn) {
    this.solveFlowsheet = typeof fn === 'function' ? fn : null;
  }

  render(result) {
    if (!this.container) return;
    this.lastResult = result || null;

    const solution = result && result.solution && typeof result.solution === 'object' ? result.solution : {};
    const streams = Array.isArray(solution.streams)
      ? solution.streams
      : Array.isArray(result && result.streams)
        ? result.streams
        : null;
    const units = Array.isArray(solution.units)
      ? solution.units
      : Array.isArray(result && result.units)
        ? result.units
        : [];

    const panel = document.createElement('section');
    panel.className = streams
      ? 'flowsheet-pfd-layout'
      : 'flowsheet-pfd-layout experimental-unavailable-panel';
    panel.setAttribute?.('data-status', streams ? 'available' : 'unavailable');

    const title = document.createElement('h2');
    title.className = 'flowsheet-pfd-title';
    title.textContent = 'Experimental plant flowsheet';

    const message = document.createElement('p');
    message.className = 'flowsheet-pfd-message';
    message.textContent = streams
      ? 'Caller-provided flowsheet data is shown below. Solver validity and independent accuracy are not assessed.'
      : this._getUnavailableMessage(result);

    const maturity = document.createElement('p');
    maturity.className = 'flowsheet-pfd-maturity';
    maturity.textContent = 'Maturity: experimental.';

    panel.append(title, message, maturity);
    if (this.solveFlowsheet) {
      panel.append(this._renderInteractiveForm());
    }
    if (streams) panel.append(this._renderStreamTable(streams));
    if (result && result.balances) panel.append(this._renderBalanceSummary(result));
    if (units.length > 0) panel.append(this._renderUnitList(units));
    this.container.replaceChildren(panel);
  }

  _renderInteractiveForm() {
    const wrap = document.createElement('div');
    wrap.className = 'flowsheet-pfd-form';

    const label = document.createElement('label');
    label.className = 'flowsheet-pfd-label';
    label.htmlFor = 'flowsheet-json-input';
    if (typeof label.setAttribute === 'function') {
      label.setAttribute('for', 'flowsheet-json-input');
    }
    label.textContent = 'Flowsheet streams & unit operations JSON (explicit SI inputs)';

    const textarea = document.createElement('textarea');
    textarea.id = 'flowsheet-json-input';
    textarea.className = 'flowsheet-pfd-textarea code-editor-textarea';
    textarea.rows = 10;
    textarea.spellcheck = false;
    textarea.placeholder = 'Paste flowsheet JSON with streams and units, or click Load Example Flowsheet.';
    textarea.value = this.draftJson;
    textarea.addEventListener?.('input', () => {
      this.draftJson = textarea.value;
    });

    const controls = document.createElement('div');
    controls.className = 'flowsheet-pfd-controls';

    const btnExample = document.createElement('button');
    btnExample.type = 'button';
    btnExample.id = 'btn-load-example-flowsheet';
    btnExample.className = 'btn-secondary';
    btnExample.textContent = 'Load Example Flowsheet JSON';
    btnExample.addEventListener?.('click', () => {
      this.draftJson = JSON.stringify(EXAMPLE_FLOWSHEET_REQUEST, null, 2);
      textarea.value = this.draftJson;
      statusEl.textContent = 'Loaded illustrative Mixer + Preheater flowsheet JSON. Click Solve Flowsheet to run.';
    });

    const btnSolve = document.createElement('button');
    btnSolve.type = 'button';
    btnSolve.id = 'btn-solve-flowsheet';
    btnSolve.className = 'btn-primary';
    btnSolve.textContent = 'Solve Experimental Flowsheet';

    const statusEl = document.createElement('span');
    statusEl.id = 'flowsheet-solve-status';
    statusEl.className = 'flowsheet-pfd-status';
    statusEl.textContent =
      this.lastResult?.success === true
        ? `Converged in ${this.lastResult.iterations ?? 0} iteration(s).`
        : 'Ready for explicit flowsheet JSON.';

    btnSolve.addEventListener?.('click', async () => {
      this.draftJson = textarea.value;
      const raw = this.draftJson.trim();
      if (!raw) {
        statusEl.textContent = 'Provide flowsheet JSON (or click Load Example Flowsheet JSON) first.';
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (parseErr) {
        statusEl.textContent = `Invalid JSON: ${parseErr.message}`;
        return;
      }
      const seq = ++this._solveSeq;
      statusEl.textContent = 'Solving mass and energy balance...';
      btnSolve.disabled = true;
      try {
        const res = await this.solveFlowsheet(parsed);
        if (seq !== this._solveSeq) return;
        this.render(res);
      } catch (err) {
        if (seq !== this._solveSeq) return;
        this.render({ success: false, status: 'unavailable', error: err?.message || String(err) });
      } finally {
        if (seq === this._solveSeq) {
          btnSolve.disabled = false;
        }
      }
    });

    controls.append(btnExample, btnSolve, statusEl);
    wrap.append(label, textarea, controls);
    return wrap;
  }

  _renderBalanceSummary(result) {
    const box = document.createElement('div');
    box.className = 'flowsheet-pfd-balance';
    const massErr = Number.isFinite(result.overallMassBalanceClosure)
      ? `${(result.overallMassBalanceClosure * 100).toExponential(2)}%`
      : '—';
    const energyErr = Number.isFinite(result.overallEnergyBalanceClosure)
      ? `${(result.overallEnergyBalanceClosure * 100).toExponential(2)}%`
      : '—';
    box.textContent = `Iterations: ${result.iterations ?? 0} | Mass Balance Rel Error: ${massErr} | Energy Balance Rel Error: ${energyErr} | Experimental (unvalidated)`;
    return box;
  }

  _getUnavailableMessage(result) {
    if (typeof (result && result.error) === 'string') return result.error;
    if (result && result.error && typeof result.error.message === 'string') return result.error.message;
    return 'Flowsheet results are unavailable. No validated user flowsheet schema or independent validation reference is configured.';
  }

  _renderStreamTable(streams) {
    const wrapper = document.createElement('div');
    wrapper.className = 'flowsheet-pfd-table-wrap';
    const table = document.createElement('table');
    table.className = 'flowsheet-pfd-table';
    const header = document.createElement('thead');
    header.className = 'flowsheet-pfd-thead';
    const headerRow = document.createElement('tr');
    for (const label of [
      'Stream ID',
      'Phase',
      'Temperature (°C)',
      'Pressure (kPa)',
      'Vapor fraction',
      'Molar flow (kmol/h)',
      'Composition'
    ]) {
      const cell = document.createElement('th');
      cell.className = 'flowsheet-pfd-th';
      cell.textContent = label;
      if (cell.style) {
        cell.style.position = 'sticky';
        cell.style.top = '0';
        cell.style.zIndex = '1';
      }
      headerRow.append(cell);
    }
    header.append(headerRow);
    const body = document.createElement('tbody');
    const validStreams = streams.filter((stream) => stream && typeof stream === 'object' && !Array.isArray(stream));
    if (validStreams.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 7;
      cell.className = 'flowsheet-pfd-empty';
      cell.textContent = 'No stream records were supplied.';
      row.append(cell);
      body.append(row);
    }
    for (const stream of validStreams) {
      const row = document.createElement('tr');
      row.className = 'flowsheet-pfd-row';
      const vaporFraction = this._firstFinite(stream, ['vaporFraction']);
      const pressureKPa = this._firstFinite(stream, ['pressureKPa', 'P_kPa']);
      const pressureBar = this._firstFinite(stream, ['pressureBar']);
      const pressure = pressureKPa === null ? (pressureBar === null ? null : pressureBar * 100) : pressureKPa;
      const composition = this._formatComposition(stream.composition);
      const phase =
        vaporFraction === null
          ? 'Not supplied'
          : vaporFraction === 0
            ? 'Liquid'
            : vaporFraction === 1
              ? 'Vapor'
              : vaporFraction > 0 && vaporFraction < 1
                ? 'Two phase'
                : 'Outside [0, 1]';
      const values = [
        typeof stream.id === 'string' ? stream.id : '—',
        phase,
        this._formatNumber(this._firstFinite(stream, ['temperatureC', 'T_C']), 1),
        this._formatNumber(pressure, 2),
        this._formatNumber(vaporFraction, 3),
        this._formatNumber(this._firstFinite(stream, ['molarFlowKmolH', 'molarFlowKmolHr']), 2),
        composition
      ];
      for (const value of values) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
    table.append(header, body);
    wrapper.append(table);
    return wrapper;
  }

  _renderUnitList(units) {
    const section = document.createElement('section');
    section.className = 'flowsheet-pfd-units';
    const heading = document.createElement('h3');
    heading.className = 'flowsheet-pfd-units-title';
    heading.textContent = 'Caller-provided unit operations';
    const list = document.createElement('ul');
    list.className = 'flowsheet-pfd-units-list';
    for (const unit of units) {
      if (!unit || typeof unit !== 'object' || Array.isArray(unit)) continue;
      const item = document.createElement('li');
      const name =
        typeof unit.name === 'string' ? unit.name : typeof unit.id === 'string' ? unit.id : 'Unnamed operation';
      const type = typeof unit.type === 'string' ? ` (${unit.type})` : '';
      item.textContent = `${name}${type}`;
      list.append(item);
    }
    section.append(heading, list);
    return section;
  }

  _firstFinite(record, keys) {
    for (const key of keys) {
      if (Number.isFinite(record[key])) return record[key];
    }
    return null;
  }

  _formatNumber(value, digits) {
    return Number.isFinite(value) ? value.toFixed(digits) : '—';
  }

  _formatComposition(composition) {
    if (!composition || typeof composition !== 'object' || Array.isArray(composition)) return '—';
    const entries = Object.entries(composition).filter(([, fraction]) => Number.isFinite(fraction));
    return entries.length > 0 ? entries.map(([name, fraction]) => `${name}: ${fraction.toFixed(3)}`).join(' / ') : '—';
  }
}

if (typeof window !== 'undefined') {
  window.FlowsheetPfdUI = FlowsheetPfdUI;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { FlowsheetPfdUI };
}
