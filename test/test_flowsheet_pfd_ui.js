const assert = require('assert');
const { FlowsheetPfdUI } = require('../src/ui/flowsheet_pfd_ui');

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.id = '';
    this.children = [];
    this.style = {};
    this.listeners = Object.create(null);
    this.value = '';
    this.disabled = false;
    this._text = '';
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  findById(targetId) {
    if (this.id === targetId) return this;
    for (const child of this.children) {
      if (child && typeof child.findById === 'function') {
        const hit = child.findById(targetId);
        if (hit) return hit;
      }
    }
    return null;
  }

  click() {
    for (const fn of [...(this.listeners.click || [])]) {
      fn.call(this, { type: 'click', target: this });
    }
  }
}

function withFakeDocument(callback) {
  const originalDocument = global.document;
  const container = new FakeElement('div');
  container.id = 'pfd';
  Object.defineProperty(global, 'document', {
    configurable: true,
    value: {
      body: container,
      getElementById: (id) => (id === 'pfd' ? container : container.findById(id)),
      createElement: (tagName) => new FakeElement(tagName)
    }
  });
  try {
    return callback(container);
  } finally {
    if (originalDocument === undefined) delete global.document;
    else Object.defineProperty(global, 'document', { configurable: true, value: originalDocument });
  }
}

async function withFakeDocumentAsync(callback) {
  const originalDocument = global.document;
  const container = new FakeElement('div');
  container.id = 'pfd';
  Object.defineProperty(global, 'document', {
    configurable: true,
    value: {
      body: container,
      getElementById: (id) => (id === 'pfd' ? container : container.findById(id)),
      createElement: (tagName) => new FakeElement(tagName)
    }
  });
  try {
    return await callback(container);
  } finally {
    if (originalDocument === undefined) delete global.document;
    else Object.defineProperty(global, 'document', { configurable: true, value: originalDocument });
  }
}

function runFlowsheetPfdUITests() {
  let total = 0;
  let passed = 0;
  const run = (name, callback) => {
    total++;
    try {
      callback();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      console.error(`  ✗ ${name}`);
      console.error(`    ${error.message}`);
    }
  };

  run('PFD displays caller-provided streams and operations without generated values', () => {
    withFakeDocument((container) => {
      const ui = new FlowsheetPfdUI('pfd');
      ui.render({
        success: true,
        solution: {
          streams: [
            {
              id: '<stream-1>',
              temperatureC: 31.25,
              pressureKPa: 202.5,
              vaporFraction: 0.4,
              molarFlowKmolH: 12.5,
              composition: { Water: 1 }
            }
          ],
          units: [{ id: 'P-1', type: 'PUMP', name: 'Caller pump' }]
        }
      });

      assert(container.textContent.includes('<stream-1>'));
      assert(container.textContent.includes('31.3'));
      assert(container.textContent.includes('202.50'));
      assert(container.textContent.includes('12.50'));
      assert(container.textContent.includes('Water: 1.000'));
      assert(container.textContent.includes('Caller pump (PUMP)'));
      assert(container.textContent.includes('Solver validity and independent accuracy are not assessed'));
      assert(!container.textContent.includes('Fresh Inflow'));
      assert(!container.textContent.includes('Aspen HYSYS'));
    });
  });

  run('PFD keeps unavailable solver results unavailable and shows the supplied reason', () => {
    withFakeDocument((container) => {
      const ui = new FlowsheetPfdUI('pfd');
      ui.render({ success: false, status: 'unavailable', error: 'No validated flowsheet schema is configured.' });
      assert(container.textContent.includes('No validated flowsheet schema is configured.'));
      assert(!container.textContent.includes('Stream ID'));
    });
  });

  run('PFD mounts interactive JSON editor and load-example controls when callback is supplied', () => {
    withFakeDocument((container) => {
      const ui = new FlowsheetPfdUI('pfd', () => ({ success: false, error: 'Stub' }));
      ui.render({ success: false, error: 'No flowsheet run yet.' });
      const btnExample = container.findById('btn-load-example-flowsheet');
      const btnSolve = container.findById('btn-solve-flowsheet');
      const jsonInput = container.findById('flowsheet-json-input');
      assert(btnExample && btnSolve && jsonInput, 'Interactive PFD controls must mount when solve callback is set');
      btnExample.click();
      assert(jsonInput.value.includes('S_FEED_A'), 'Example flowsheet JSON must load into textarea');
    });
  });

  console.log(`  PFD UI checks: ${passed}/${total} passed`);
  return { total, passed };
}

async function runFlowsheetPfdInteractiveIpcTests() {
  const { registerPlantIpc } = require('../src/main/ipc/plant_ipc');
  const { withIpcMain } = require('../src/main/ipc/define_handler');
  const handlers = new Map();
  const ipcMainMock = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    }
  };
  const path = require('path');
  const { pathToFileURL } = require('url');
  withIpcMain(ipcMainMock, () => registerPlantIpc());
  const entryUrl = pathToFileURL(path.join(__dirname, '../src/index.html')).href;
  const evt = {
    sender: { isDestroyed: () => false, mainFrame: { frameTreeNodeId: 1 } },
    senderFrame: { frameTreeNodeId: 1, url: entryUrl }
  };
  const solveHandler = handlers.get('omni:solve-flowsheet');
  assert(solveHandler, 'omni:solve-flowsheet must be registered');

  const emptyRes = await solveHandler(evt, {});
  assert.strictEqual(emptyRes.success, false, 'Empty {} flowsheet request must remain fail-closed');

  await withFakeDocumentAsync(async (container) => {
    const ui = new FlowsheetPfdUI('pfd', (req) => solveHandler(evt, req));
    ui.render(emptyRes);
    const btnExample = container.findById('btn-load-example-flowsheet');
    const btnSolve = container.findById('btn-solve-flowsheet');
    btnExample.click();
    btnSolve.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(ui.lastResult?.success, true, `Flowsheet solve must succeed (got ${ui.lastResult?.error})`);
    assert(ui.lastResult.streams.length >= 4, 'Solved flowsheet must include all streams');
    assert(container.textContent.includes('S_PRODUCT'), 'Solved flowsheet table must render S_PRODUCT');
    console.log('  ✓ Interactive PFD solves real flowsheet mass/energy balance via plant_ipc and stays fail-closed on empty input');
  });
}

module.exports = { runFlowsheetPfdUITests, runFlowsheetPfdInteractiveIpcTests };

if (require.main === module) {
  const stats = runFlowsheetPfdUITests();
  runFlowsheetPfdInteractiveIpcTests().then(() => {
    if (stats.passed !== stats.total) process.exit(1);
  });
}
