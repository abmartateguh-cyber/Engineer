'use strict';

/**
 * End-to-End chip creation verification (Workstream 4):
 *
 *   Verilog RTL -> gate-level synthesis -> placement & routing
 *     -> Liberty NLDM static timing signoff (real setup/hold slacks,
 *        achievable maximum frequency, named critical path)
 *     -> interactive layout canvas (substrate/N-well/poly/Metal1..Metal5 with
 *        placed cells; clicking a DRC error highlights its polygon)
 *
 * Zero placeholder telemetry: neither "toy gates" nor any "not calculated"
 * placeholder survives anywhere in the rendered card or the view source.
 * All timing numbers come from LibertySTASignoffEngine characterization with
 * OCV derating; everything is an experimental estimate, and the test asserts
 * exactly that framing.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { LogicSynthesisEngine } = require('../src/core/eda/logic_synthesis');
const { LibertySTASignoffEngine, LibertyTableLookup } = require('../src/core/eda/liberty_sta_signoff');
const { PlaceAndRouteEngine } = require('../src/core/eda/place_and_route_engine');
const { DRCEngine } = require('../src/core/eda/drc_engine');
const {
  renderVerilogResult,
  renderEdaLayoutResult,
  buildLayoutModel,
  pickLayoutViolation,
  highlightDrcViolation,
  resolveSignoff,
  LAYOUT_LAYER_STACK
} = require('../src/ui/eda_result_view');

console.log('================================================================');
console.log('      TESTING E2E CHIP CREATION: SYNTH -> P&R -> REAL STA        ');
console.log('================================================================\n');

// Recording fake DOM (no innerHTML anywhere in the views under test).
class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.width = 0;
    this.height = 0;
    this.clickHandlers = [];
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  replaceChildren(...children) {
    this.children = [];
    children.forEach((child) => this.appendChild(child));
  }
  addEventListener(type, handler) {
    if (type === 'click') this.clickHandlers.push(handler);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 860, height: 480 };
  }
  getContext() {
    const rec = this.canvasOps || (this.canvasOps = []);
    return new Proxy(
      {
        clearRect: (...a) => rec.push(['clearRect', ...a]),
        fillRect: (...a) => rec.push(['fillRect', ...a]),
        strokeRect: (...a) => rec.push(['strokeRect', ...a]),
        fillText: (t, ...a) => rec.push(['fillText', String(t), ...a]),
        beginPath: () => rec.push(['beginPath']),
        moveTo: (...a) => rec.push(['moveTo', ...a]),
        lineTo: (...a) => rec.push(['lineTo', ...a]),
        closePath: () => rec.push(['closePath']),
        stroke: () => rec.push(['stroke']),
        fill: () => rec.push(['fill']),
        rect: (...a) => rec.push(['rect', ...a]),
        setLineDash: (p) => rec.push(['setLineDash', ...p]),
        save: () => rec.push(['save']),
        restore: () => rec.push(['restore'])
      },
      {
        set(target, prop, value) {
          if (typeof prop === 'string' && ['fillStyle', 'strokeStyle', 'lineWidth', 'font'].includes(prop)) {
            rec.push([`set:${prop}`, value]);
          }
          target[prop] = value;
          return true;
        }
      }
    );
  }
  get allText() {
    return [this.textContent, ...this.children.map((c) => c.allText)].filter(Boolean).join(' ');
  }
}
const fakeDocument = { createElement: (tag) => new FakeElement(tag) };

const RTL_SOURCE = [
  'module demo_chip (',
  '  input a, b, c, sel, clk,',
  '  output q_out',
  ');',
  'wire n1, n2, n4, n5;',
  'assign n1 = ~a;',
  'assign n2 = n1 | c;',
  'reg m1, m2;',
  'always @(posedge clk) m1 <= n2;',
  'assign n4 = m1 & m1;',
  'assign n5 = n4 & n4;',
  'always @(posedge clk) q_out <= n5;',
  'endmodule'
].join('\n');

const COMBINATIONAL_SOURCE = [
  'module tiny (',
  '  input a, b,',
  '  output y',
  ');',
  'assign y = a & b;',
  'endmodule'
].join('\n');

// 1. Synthesis ----------------------------------------------------------------
console.log('[1] Verilog synthesis into a gate netlist...');
const synth = LogicSynthesisEngine.synthesize(RTL_SOURCE, { computeTiming: true, clockPeriod_ps: 5000 });
assert.strictEqual(synth.success, true, 'Synthesis must succeed');
assert.strictEqual(synth.moduleName, 'demo_chip');
assert.strictEqual(synth.gateCount, 6);
const cellsUsed = new Set(synth.gates.map((g) => g.cell));
assert.ok(
  cellsUsed.has('INV') && cellsUsed.has('OR2') && cellsUsed.has('AND2') && cellsUsed.has('DFF'),
  'Netlist must mix combinational and sequential cells'
);
assert.ok(synth.totalArea_um2 > 0);
console.log(`  ✓ Synthesized ${synth.gateCount} gates (${[...cellsUsed].join(', ')}), area ${synth.totalArea_um2} µm²`);

// 2. Placement & routing ------------------------------------------------------
console.log('\n[2] Placement and routing of the netlist...');
const widths = { INV: 1.4, NAND2: 2.2, NOR2: 2.4, AND2: 2.6, OR2: 2.8, XOR2: 3.4, DFF: 4.8 };
const pnrCells = synth.gates.map((g) => ({ id: g.id, width: widths[g.cell] ?? 2.0, height: 4 }));
const driverOf = new Map(synth.gates.map((g) => [g.output, g.id]));
const seenNet = new Set();
const pnrNets = [];
for (const gate of synth.gates) {
  for (const key of Object.keys(gate.inputs || {})) {
    const driver = driverOf.get(gate.inputs[key]);
    if (driver && driver !== gate.id) {
      const netName = `${driver}->${gate.id}`;
      if (!seenNet.has(netName)) {
        seenNet.add(netName);
        pnrNets.push({ name: netName, pins: [driver, gate.id] });
      }
    }
  }
}
const placeEngine = new PlaceAndRouteEngine({ coreWidth: 60, coreHeight: 24, stdCellHeight: 4, minCellGap: 0.4 });
const pnrResult = placeEngine.runPlaceAndRoute({ cells: pnrCells, nets: pnrNets });
assert.strictEqual(pnrResult.status, 'EXPERIMENTAL_LAYOUT_ESTIMATE');
assert.strictEqual(pnrResult.cellsPlacedCount, synth.gateCount, 'Every synthesized gate must be placed');
assert.strictEqual(pnrResult.netsRoutedCount, pnrNets.length, 'Every gate-to-gate net must have a route');
assert.strictEqual(
  pnrResult.telemetry.placementMetrics.overlapCountAfter,
  0,
  'Legalized placement must be overlap-free'
);
assert.ok(pnrResult.routes.length > 0);
assert.ok(pnrResult.routes[0].segments.some((seg) => seg.layer === 'M1'));
console.log(
  `  ✓ Placed ${pnrResult.cellsPlacedCount} cells (utilization ${pnrResult.telemetry.coreUtilizationPercent}%), routed ${pnrResult.netsRoutedCount} nets, HPWL ${pnrResult.telemetry.totalHpwlMicrons} µm, 0 overlaps`
);

// 3. Real STA signoff through the Liberty NLDM engine -------------------------
console.log('\n[3] Liberty NLDM static timing signoff (real slack, margins, fmax, path)...');
const signoffOptions = { clockPeriodNs: 5, clockSkewNs: 0.01 };
const signoff = LibertySTASignoffEngine.computeSynthesisSignoff(synth, signoffOptions);
assert.strictEqual(signoff.status, 'computed', 'A clocked netlist must carry a computed signoff');
assert.strictEqual(signoff.clockedDesign, true);
assert.strictEqual(signoff.engine, 'LibertySTASignoffEngine');
assert.strictEqual(signoff.pathLaunch, 'clock-flop');
assert.ok(signoff.criticalPath.length >= 2, 'The critical path must span multiple characterized stages');
assert.strictEqual(signoff.criticalPathText, 'U_3 (DFF) -> U_4 (AND2) -> U_5 (AND2)');

// Stage delays come from the NLDM engine and sum to the path delay.
for (const stage of signoff.criticalPath) {
  assert.ok(
    Number.isFinite(stage.delayNs) && stage.delayNs > 0,
    `Stage ${stage.gateId} must carry an engine-computed delay`
  );
  assert.ok(
    Number.isFinite(stage.loadCapPf) && stage.loadCapPf > 0,
    'Each stage must carry a real fanout-derived load'
  );
}
const stageSum = signoff.criticalPath.reduce((sum, stage) => sum + stage.delayNs, 0);
assert.ok(Math.abs(stageSum - signoff.criticalPathDelayNs) < 1e-9, 'Stage delays must sum to the critical path delay');
assert.strictEqual(
  signoff.stages.length,
  signoff.criticalPath.length,
  'The engine analyzed exactly the reconstructed path stages'
);

// Cross-check against a direct engine call on the exact audited stage inputs:
// the view-level numbers must be the engine's numbers bit-for-bit.
const direct = LibertySTASignoffEngine.analyzeSignoffPath({
  cells: signoff.signoffCells,
  clockPeriodNs: signoffOptions.clockPeriodNs,
  clockSkewNs: signoffOptions.clockSkewNs,
  setupConstraintNs: signoff.setupConstraintNs,
  holdConstraintNs: signoff.holdConstraintNs
});
assert.ok(
  Math.abs(direct.setup.slackNs - signoff.setup.slackNs) < 1e-12,
  'Setup slack must match the direct engine result'
);
assert.ok(
  Math.abs(direct.hold.slackNs - signoff.hold.slackNs) < 1e-12,
  'Hold margin must match the direct engine result'
);

assert.ok(
  Math.abs(signoff.setup.slackNs - 4.9093) < 1e-3,
  `Measured setup slack expected ~+4.9093 ns, got ${signoff.setup.slackNs}`
);
assert.ok(
  Math.abs(signoff.hold.slackNs - 0.0385) < 1e-3,
  `Measured hold margin expected ~+0.0385 ns, got ${signoff.hold.slackNs}`
);
assert.ok(
  Math.abs(signoff.maxFrequencyMHz - 11023.72) < 1e-1,
  `Measured achievable fmax expected ~11023.72 MHz, got ${signoff.maxFrequencyMHz}`
);
assert.strictEqual(signoff.setup.passed, true);
assert.strictEqual(signoff.hold.passed, true);
assert.strictEqual(signoff.timingSignoffPassed, true);
console.log(
  `  ✓ Signoff: setup slack ${signoff.setup.slackNs.toFixed(4)} ns, hold margin ${signoff.hold.slackNs.toFixed(4)} ns, achievable fmax ${signoff.maxFrequencyMHz} MHz`
);
console.log(
  `  ✓ Critical path: ${signoff.criticalPathText} (${signoff.criticalPathDelayNs.toFixed(4)} ns nominal, ±5% OCV)`
);

// Combinational-only sources must make NO timing claim.
const comboSignoff = LibertySTASignoffEngine.computeSynthesisSignoff(
  LogicSynthesisEngine.synthesize(COMBINATIONAL_SOURCE, { computeTiming: true, clockPeriod_ps: 5000 }),
  signoffOptions
);
assert.strictEqual(comboSignoff.status, 'unavailable');
assert.ok(comboSignoff.maxFrequencyMHz === null && comboSignoff.criticalPathDelayNs === null);
assert.match(comboSignoff.reason, /no launch\/capture flop/);
console.log('  ✓ Combinational-only netlist: signoff honestly unavailable (no timing claim)');

// 4. Rendered card: real numbers, zero placeholders ---------------------------
console.log('\n[4] Rendered synthesis card with real signoff telemetry...');
const synthContainer = new FakeElement('div');
const renderRes = renderVerilogResult(synth, fakeDocument, synthContainer, signoffOptions);
assert.strictEqual(renderRes.success, true);
const cardText = synthContainer.allText;
assert.match(cardText, /Parsed gates 6 Gates/);
assert.match(cardText, /Design area 15\.4 µm²/);
assert.match(cardText, /Critical path U_3\(DFF\) -> U_4\(AND2\) -> U_5\(AND2\)/);
assert.match(cardText, /Critical path delay 0\.0721 ns/);
assert.match(cardText, /Clock period 5 ns/);
assert.match(cardText, /Setup slack 4\.9093 ns \(pass\)/);
assert.match(cardText, /Hold margin 0\.0385 ns \(pass\)/);
assert.match(cardText, /Maximum frequency 11023\.72 MHz/);
assert.match(cardText, /not foundry signoff data/);
assert.ok(!cardText.includes('toy gates'), 'No "toy gates" placeholder may appear');
assert.ok(!cardText.includes('Not calculated'), 'No "Not calculated" placeholder may appear');
assert.ok(!cardText.includes('<'), 'All card values must render through textContent (no markup injection)');
console.log('  ✓ Card rows carry measured slack/margins/fmax; zero placeholder telemetry');

// IPC contract: the shipped route embeds the signoff; combinational timing
// stays null at the top level (existing IPC behavior preserved).
const { handleVerilogSynthesisRequest } = require('../src/main/ipc/eda_ipc');
const ipcSequential = handleVerilogSynthesisRequest(RTL_SOURCE);
assert.strictEqual(ipcSequential.success, true);
assert.strictEqual(ipcSequential.signoff?.status, 'computed');
// The IPC route embeds the signoff computed at default options; compare with a
// default-option local call (the route passes no exceptions through).
assert.ok(
  Math.abs(
    ipcSequential.signoff.setup.slackNs - LibertySTASignoffEngine.computeSynthesisSignoff(ipcSequential).setup.slackNs
  ) < 1e-12
);
const ipcCombinational = handleVerilogSynthesisRequest(COMBINATIONAL_SOURCE);
assert.strictEqual(ipcCombinational.signoff?.status, 'unavailable');
assert.strictEqual(ipcCombinational.maxFrequency_MHz, null);
assert.strictEqual(ipcCombinational.timingSlack_ps, null);
console.log('  ✓ IPC route embeds the signoff estimate; combinational timing stays unclaimed');

// 4b. FIP-10 / FIP-11 / FIP-24 / FIP-25 / FIP-28 regression pins -----------------
console.log('\n[4b] QC FIP-10/11 (falsy-OR skew, min-arrival hold), FIP-24 (renderer scripts), FIP-25 (options plumbing), FIP-28 (untimed gates)...');
// FIP-10: explicit zeros are honored. clockSkewNs:0 => setup required is
// exactly T - setup (2 - 0.08 = 1.92 ns), hold required is exactly hold.
{
  const directZero = LibertySTASignoffEngine.analyzeSignoffPath({
    cells: [{ name: 'G1', loadCapPf: 0.01, inputSlewNs: 0.02 }],
    clockPeriodNs: 2,
    clockSkewNs: 0,
    setupConstraintNs: 0.08,
    holdConstraintNs: 0.03
  });
  assert.ok(Math.abs(directZero.setup.dataRequiredTimeNs - 1.92) < 1e-12, `skew 0 required must be T-setup=1.92, got ${directZero.setup.dataRequiredTimeNs}`);
  assert.ok(Math.abs(directZero.hold.dataRequiredTimeNs - 0.03) < 1e-12, 'skew 0 hold required must be exactly the hold constraint');
  const allZero = LibertySTASignoffEngine.analyzeSignoffPath({
    cells: [],
    clockPeriodNs: 2,
    clockSkewNs: 0,
    setupConstraintNs: 0,
    holdConstraintNs: 0,
    ocvEarlyDerate: 0,
    ocvLateDerate: 1
  });
  assert.strictEqual(allZero.setup.dataRequiredTimeNs, 2, 'setupConstraintNs:0 must not be replaced by the 0.08 default');
  assert.strictEqual(allZero.hold.dataRequiredTimeNs, 0, 'holdConstraintNs:0 must not be replaced by the 0.03 default');
  assert.strictEqual(allZero.setup.slackNs, 2);
}
// FIP-10 parity, port-launched setup path: the setup check applies zero
// skew (no launch clock network), and the record must say so: the required
// time uses effectiveSkewNs (0), not the caller-requested clockSkewNs.
const PORTHOLD_SOURCE = [
  'module porthold3 (',
  '  input a, clk,',
  '  output q_a, q_b',
  ');',
  'wire n1, n2, n3;',
  'reg q_a, q_b;',
  'assign n1 = ~a;',
  'assign n2 = n1 & n1;',
  'assign n3 = n2 & n2;',
  'always @(posedge clk) q_a <= n3;',
  'always @(posedge clk) q_b <= q_a;',
  'endmodule'
].join('\n');
const portHoldSynth = LogicSynthesisEngine.synthesize(PORTHOLD_SOURCE);
{
  const skewZero = LibertySTASignoffEngine.computeSynthesisSignoff(portHoldSynth, { clockPeriodNs: 5, clockSkewNs: 0 });
  assert.strictEqual(skewZero.pathLaunch, 'primary-input');
  assert.strictEqual(skewZero.clockSkewNs, 0);
  assert.strictEqual(skewZero.effectiveSkewNs, 0, 'effectiveSkewNs must equal the skew actually used (0)');
  assert.ok(Math.abs(skewZero.setup.dataRequiredTimeNs - (5 - skewZero.setupConstraintNs)) < 1e-12);
  const skewBig = LibertySTASignoffEngine.computeSynthesisSignoff(portHoldSynth, { clockPeriodNs: 5, clockSkewNs: 0.2 });
  assert.strictEqual(skewBig.effectiveSkewNs, 0);
  assert.ok(
    Math.abs(skewBig.setup.dataRequiredTimeNs - (5 + skewBig.effectiveSkewNs - skewBig.setupConstraintNs)) < 1e-12,
    'Port-launched setup required time must use effectiveSkewNs, not clockSkewNs'
  );
}
// FIP-11, QC-style probe: direct qa->qb flop path is short (violates hold)
// while the setup-critical path to qc through two AND stages passes setup.
// Reported hold must come from the MIN-arrival flop->flop path (the direct
// DFF), so it flips to a negative slack (measured).
const HOLDPROBE_SOURCE = [
  'module holdprobe (',
  '  input a, clk,',
  '  output q_a, q_b, q_c',
  ');',
  'wire n1, n2;',
  'reg q_a, q_b, q_c;',
  'always @(posedge clk) q_a <= a;',
  'always @(posedge clk) q_b <= q_a;',
  'assign n1 = q_a & q_a;',
  'assign n2 = n1 & n1;',
  'always @(posedge clk) q_c <= n2;',
  'endmodule'
].join('\n');
{
  const probe = LibertySTASignoffEngine.computeSynthesisSignoff(LogicSynthesisEngine.synthesize(HOLDPROBE_SOURCE), {
    clockPeriodNs: 5,
    clockSkewNs: 0.05
  });
  assert.strictEqual(probe.status, 'computed');
  assert.strictEqual(probe.hold.passed, false, 'Direct qa->qb path must fail hold on the min-arrival path');
  assert.ok(probe.hold.slackNs < 0, `Hold slack must be negative, got ${probe.hold.slackNs}`);
  assert.ok(Math.abs(probe.hold.slackNs - -0.03624) < 1e-3, `Measured hold slack ~-0.0362 ns, got ${probe.hold.slackNs}`);
  assert.strictEqual(probe.hold.holdPathText, 'U_1 (DFF)');
  assert.strictEqual(probe.timingSignoffPassed, false);
  // Opposite polarity is pinned by the section [3] RTL above (hold +0.0385 pass).
  assert.strictEqual(signoff.hold.passed, true);
  assert.ok(signoff.hold.slackNs > 0);
}
// FIP-11 merged fanin: capture qb's D merges a short direct fanin (q_a) with
// a long chain (n3). Its MAX arrival into D is the long chain, but the min
// arrival (through q_a into the merging AND) is what hold must check. Before
// the fix the candidate was selected by max arrival and reported +0.0175 pass
// (the qc long path); now the true min path reports a negative slack.
const HOLDMERGE_SOURCE = [
  'module holdmerge (',
  '  input a, clk,',
  '  output q_a, q_b, q_c',
  ');',
  'wire n1, n2, n3, m;',
  'reg q_a, q_b, q_c;',
  'always @(posedge clk) q_a <= a;',
  'assign n1 = q_a & q_a;',
  'assign n2 = n1 & n1;',
  'assign n3 = n2 & n2;',
  'assign m = q_a & n3;',
  'always @(posedge clk) q_b <= m;',
  'always @(posedge clk) q_c <= n3;',
  'endmodule'
].join('\n');
{
  const merged = LibertySTASignoffEngine.computeSynthesisSignoff(LogicSynthesisEngine.synthesize(HOLDMERGE_SOURCE), {
    clockPeriodNs: 5,
    clockSkewNs: 0.05
  });
  assert.strictEqual(merged.hold.passed, false, 'Merged-fanin min path (DFF->AND via direct q_a) must fail hold');
  assert.ok(Math.abs(merged.hold.slackNs - -0.01852) < 1e-3, `Measured merged hold slack ~-0.0185 ns, got ${merged.hold.slackNs}`);
  assert.strictEqual(merged.hold.holdPathText, 'U_1 (DFF) -> U_5 (AND2)');
  assert.strictEqual(merged.hold.basis, 'min-arrival flop-to-flop path');
}
// FIP-11/FIP-10 interaction: port-launched setup (effective skew 0) with a
// flop->flop hold path. The hold path HAS a launch clock, so a caller skew
// penalizes hold by the full clockSkewNs, not by the setup effectiveSkewNs.
{
  const atSkew20 = LibertySTASignoffEngine.computeSynthesisSignoff(portHoldSynth, { clockPeriodNs: 5, clockSkewNs: 0.2 });
  assert.strictEqual(atSkew20.holdEffectiveSkewNs, 0.2);
  assert.ok(Math.abs(atSkew20.hold.dataRequiredTimeNs - (0.2 + atSkew20.holdConstraintNs)) < 1e-12);
  assert.strictEqual(atSkew20.hold.passed, false);
  assert.ok(Math.abs(atSkew20.hold.slackNs - -0.18776) < 1e-3, `Measured hold slack at skew 0.2 ~-0.1878 ns, got ${atSkew20.hold.slackNs}`);
  const atSkew0 = LibertySTASignoffEngine.computeSynthesisSignoff(portHoldSynth, { clockPeriodNs: 5, clockSkewNs: 0 });
  assert.strictEqual(atSkew0.hold.passed, true);
  assert.ok(Math.abs(atSkew0.hold.slackNs - 0.01224) < 1e-3, `Measured hold slack at skew 0 ~+0.0122 ns, got ${atSkew0.hold.slackNs}`);
}
// FIP-28: an untimed (pending) gate must fail signoff honestly. Setup and
// hold on the timed remainder pass, but timingSignoffPassed is false, the
// coverage record names the untimed gate, and the rendered card warns.
{
  const withOrphan = {
    success: true,
    inputs: ['a', 'clk'],
    outputs: ['q_a', 'q_b'],
    gates: [
      { id: 'U_1', cell: 'INV', inputs: { A: 'a' }, output: 'n1' },
      { id: 'U_2', cell: 'DFF', inputs: { D: 'n1', CLK: 'clk' }, output: 'q_a' },
      { id: 'U_3', cell: 'INV', inputs: { A: 'undriven_net' }, output: 'orphan' },
      { id: 'U_4', cell: 'DFF', inputs: { D: 'q_a', CLK: 'clk' }, output: 'q_b' }
    ]
  };
  const pending = LibertySTASignoffEngine.computeSynthesisSignoff(withOrphan, { clockPeriodNs: 5, clockSkewNs: 0 });
  assert.strictEqual(pending.status, 'computed');
  assert.strictEqual(pending.setup.passed, true);
  assert.strictEqual(pending.hold.passed, true);
  assert.strictEqual(pending.timingSignoffPassed, false, 'Untimed gates must not yield timingSignoffPassed:true');
  assert.deepStrictEqual(pending.timingCoverage, {
    complete: false,
    timedGateCount: 3,
    totalGateCount: 4,
    untimedGateIds: ['U_3']
  });
  assert.match(pending.warnings[0], /coverage incomplete.*U_3/);
  const clean = LibertySTASignoffEngine.computeSynthesisSignoff(
    { ...withOrphan, gates: withOrphan.gates.filter((g) => g.id !== 'U_3') },
    { clockPeriodNs: 5, clockSkewNs: 0 }
  );
  assert.strictEqual(clean.timingCoverage.complete, true);
  assert.strictEqual(clean.timingSignoffPassed, true, 'Fully-timed equivalent must pass (polarity control)');
  const orphanContainer = new FakeElement('div');
  assert.strictEqual(renderVerilogResult(withOrphan, fakeDocument, orphanContainer, { clockPeriodNs: 5, clockSkewNs: 0 }).success, true);
  assert.match(orphanContainer.allText, /Timing coverage incomplete: untimed gates U_3 - no signoff pass claimed/);
}
// FIP-25: options reach the engine through the IPC handler, including an
// explicit clockSkewNs:0 (falsy values must survive every hop).
{
  const ipcSkewZero = handleVerilogSynthesisRequest(RTL_SOURCE, { clockPeriodNs: 8, clockSkewNs: 0 });
  assert.strictEqual(ipcSkewZero.signoff.clockPeriodNs, 8);
  assert.strictEqual(ipcSkewZero.signoff.clockSkewNs, 0);
  assert.strictEqual(ipcSkewZero.signoff.effectiveSkewNs, 0);
  assert.ok(
    Math.abs(ipcSkewZero.signoff.setup.dataRequiredTimeNs - (8 - ipcSkewZero.signoff.setupConstraintNs)) < 1e-12,
    'IPC-forwarded skew 0 must move engine-side required time to T-setup exactly'
  );
  const ipcEnvelope = handleVerilogSynthesisRequest(RTL_SOURCE, { signoffOptions: { clockPeriodNs: 3, clockSkewNs: 0 } });
  assert.strictEqual(ipcEnvelope.signoff.clockPeriodNs, 3);
  assert.strictEqual(ipcEnvelope.signoff.clockSkewNs, 0);
  // Skew-only retarget through the embedded fallback (no gates => no local
  // engine recompute): period stands, setup relieved by the skew delta,
  // hold penalized by it, fmax follows — all in engine parity.
  const embedded = handleVerilogSynthesisRequest(RTL_SOURCE, { clockPeriodNs: 5, clockSkewNs: 0.01 }).signoff;
  const fallback = resolveSignoff({ signoff: embedded }, { clockSkewNs: 0.06 });
  assert.strictEqual(fallback.source, 'ipc-embedded');
  assert.strictEqual(fallback.signoff.clockPeriodNs, 5);
  assert.strictEqual(fallback.signoff.clockSkewNs, 0.06);
  assert.strictEqual(fallback.signoff.effectiveSkewNs, 0.06);
  const engineParity = LibertySTASignoffEngine.computeSynthesisSignoff(synth, { clockPeriodNs: 5, clockSkewNs: 0.06 });
  assert.ok(Math.abs(fallback.signoff.setup.slackNs - engineParity.setup.slackNs) < 1e-9, 'Skew-only fallback setup must match engine');
  assert.ok(Math.abs(fallback.signoff.hold.slackNs - engineParity.hold.slackNs) < 1e-9, 'Skew-only fallback hold must match engine');
  assert.strictEqual(fallback.signoff.maxFrequencyMHz, engineParity.maxFrequencyMHz, 'Skew-only fallback fmax must match engine');
  assert.match(cardText, /Skew basis relieving \(signoff\): setup required = T \+ skew - setup/);
}
// FIP-24: renderer script tags + window globals. Node cannot boot the
// packaged renderer, so pin (a) the tags and their order statically and
// (b) the window assignments by executing each script body in a vm context
// with a fake window — the same isolation a <script src> tag provides.
{
  const indexSource = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  assert.match(indexSource, /<script src="core\/cad\/silicon_layout_generator\.js"><\/script>/);
  assert.match(indexSource, /<script src="core\/eda\/liberty_sta_signoff\.js"><\/script>/);
  const iSilicon = indexSource.indexOf('core/cad/silicon_layout_generator.js');
  const iLiberty = indexSource.indexOf('core/eda/liberty_sta_signoff.js');
  const iResultView = indexSource.indexOf('ui/eda_result_view.js');
  const iStudio = indexSource.indexOf('ui/eda_studio_ui.js');
  assert.ok(iSilicon > 0 && iLiberty > iSilicon && iResultView > iLiberty && iStudio > iResultView, 'Core EDA scripts must load before the studio UI scripts');
  for (const rel of ['../src/core/cad/silicon_layout_generator.js', '../src/core/eda/liberty_sta_signoff.js']) {
    assert.ok(fs.existsSync(path.join(__dirname, rel)), `${rel} must exist at the referenced path`);
  }
  const vm = require('vm');
  const loadAsScript = (rel) => {
    const fakeWindow = {};
    const sandbox = { window: fakeWindow, console };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, rel), 'utf8'), sandbox, { filename: rel });
    return fakeWindow;
  };
  const siliconWindow = loadAsScript('../src/core/cad/silicon_layout_generator.js');
  assert.strictEqual(typeof siliconWindow.SiliconLayoutGenerator, 'function', 'silicon_layout_generator.js must set window.SiliconLayoutGenerator when loaded as a script');
  const libertyWindow = loadAsScript('../src/core/eda/liberty_sta_signoff.js');
  assert.strictEqual(typeof libertyWindow.LibertySTASignoffEngine, 'function', 'liberty_sta_signoff.js must set window.LibertySTASignoffEngine when loaded as a script');
  // FIP-25 preload / web-bridge forwarding pins (static; channel parity with
  // the main process is enforced by `npm run check:ipc`).
  const preloadSource = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');
  assert.strictEqual((preloadSource.match(/omni:synthesize-verilog-with-options/g) || []).length, 2, 'Both preload synthesizeVerilog exposures must forward options');
  const bridgeSource = fs.readFileSync(path.join(__dirname, '../src/ui/browser_ipc_bridge.js'), 'utf8');
  assert.match(bridgeSource, /synthesizeVerilog: \(source, options\) => invokeChannel\('omni:synthesize-verilog-with-options', \{ source, options \}\)/);
}
console.log('  ✓ FIP-10 skew-0 parity, FIP-11 min-arrival hold (both polarities + merged fanin + skew interaction), FIP-28 untimed-gate coverage, FIP-25 options/skew-only retarget, FIP-24 renderer scripts pinned');

// 5. Interactive layout canvas ------------------------------------------------
console.log('\n[5] Interactive layout canvas: stack, placed cells, DRC click-highlight...');
const shapes = [];
for (const [id, p] of Object.entries(pnrResult.placements)) {
  shapes.push({ id: `cellbody-${id}`, layer: 'N-well', x: p.x, y: p.y, w: p.width, h: p.height });
}
shapes.push({ id: 'm2-thin', layer: 'Metal2', x: 40, y: 14, w: 0.2, h: 5 });
shapes.push({ id: 'm1-ok', layer: 'Metal1', x: 12, y: 16, w: 3, h: 2 });
const drcResult = DRCEngine.runDRC(shapes, { minWidth: 0.5, minSpacing: 0.2, minArea: 0.3 });
assert.strictEqual(drcResult.success, true);
assert.ok(
  drcResult.violations.some((v) => v.type === 'MIN_WIDTH_VIOLATION' && v.shapeId === 'm2-thin'),
  'The narrow Metal2 rectangle must fail the width rule'
);

const canvasHost = new FakeElement('div');
const layoutBundle = renderEdaLayoutResult(
  {
    placements: pnrResult.placements,
    routes: pnrResult.routes,
    coreWidthUm: pnrResult.coreWidth,
    coreHeightUm: pnrResult.coreHeight,
    shapes,
    drcResult
  },
  fakeDocument,
  canvasHost
);
assert.strictEqual(layoutBundle.success, true);
const model = layoutBundle.layoutModel;
assert.deepStrictEqual(
  LAYOUT_LAYER_STACK.map((l) => l.key),
  ['substrate', 'N-well', 'poly', 'Metal1', 'Metal2', 'Metal3', 'Metal4', 'Metal5']
);

const canvasEl = layoutBundle.canvas;
const ops = canvasEl.canvasOps;
assert.ok(
  ops.some((op) => op[0] === 'fillRect'),
  'The canvas must draw filled layer geometry'
);
// Every stack layer color must be picked at least once.
const recordedFills = ops.filter((op) => op[0] === 'set:fillStyle').map((op) => op[1]);
for (const layer of LAYOUT_LAYER_STACK) {
  assert.ok(recordedFills.includes(layer.fill), `Layer ${layer.key} must be drawn (${layer.fill})`);
}
// Placed cells carry id labels; routed nets produce metal strips.
assert.ok(
  ops.some((op) => op[0] === 'fillText' && op[1] === 'U_3'),
  'Placed cells must be labelled with their gate ids'
);
assert.ok(
  model.metalRects.Metal1.length > 0 && model.metalRects.Metal2.length > 0,
  'Routing strips land on Metal1/Metal2'
);
assert.strictEqual(model.nwellRects.length, synth.gateCount, 'One N-well body per placed cell');
assert.ok(model.polyRects.length >= synth.gateCount, 'Poly gate stripes per placed cell');

// DRC errors are outlined; clicking one highlights its polygon.
assert.ok(model.violations.length >= 1, 'The flagging DRC result must appear as clickable outlines');
const violation = pickLayoutViolation(model, 40.1, 15.0);
assert.ok(violation, 'The violating Metal2 shape must be hit-testable at its marker');
assert.strictEqual(violation.shapeId, 'm2-thin');
assert.strictEqual(pickLayoutViolation(model, 58.5, 22.5), null, 'An empty point must not select anything');

const highlight = highlightDrcViolation(canvasEl, violation.id);
assert.strictEqual(highlight.success, true);
assert.strictEqual(canvasEl.edaLayoutState.selectedViolationId, violation.id);
const dashed = ops.filter((op) => op[0] === 'setLineDash');
assert.ok(dashed.length >= 1, 'The highlight outline must be dashed');
assert.match(
  canvasHost.allText,
  new RegExp(`Highlighted DRC error ${violation.id.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}`)
);

// The registered click handler drives the same selection from canvas pixels.
const clickX = canvasEl.edaLayoutState.originX + (40.1 - 0) * canvasEl.edaLayoutState.scale;
const clickY = canvasEl.edaLayoutState.originY + (15.0 - 0) * canvasEl.edaLayoutState.scale;
canvasEl.clickHandlers.forEach((handler) => handler({ offsetX: clickX, offsetY: clickY }));
assert.strictEqual(
  canvasEl.edaLayoutState.selectedViolationId,
  violation.id,
  'Clicking the DRC error highlights its polygon'
);
highlightDrcViolation(canvasEl, null);
assert.strictEqual(canvasEl.edaLayoutState.selectedViolationId, null);
console.log('  ✓ Canvas drew the 8-layer stack, labelled placed cells, routes, and click-highlighted the DRC polygon');

// 6. Marker hygiene across the workstream files --------------------------------
console.log('\n[6] Placeholder-language hygiene...');
const viewSource = fs.readFileSync(path.join(__dirname, '../src/ui/eda_result_view.js'), 'utf8');
assert.strictEqual(viewSource.includes('toy gates'), false, 'grep -rc "toy gates" src/ui/eda_result_view.js must be 0');
assert.ok(!/Not calculated/.test(viewSource), 'No "Not calculated" placeholder may appear in the view');
assert.ok(!viewSource.includes('certified') && !viewSource.includes('production-ready'), 'Honest-claims language only');
console.log('  ✓ src/ui/eda_result_view.js carries zero placeholder telemetry');

// 7. 3D/2D Sky130 Silicon Layout Generator & THREE.Group Hierarchy ------------
console.log('\n[7] 3D/2D Sky130 CMOS SiliconLayoutGenerator (watertight stack, GDSII, THREE.Group)...');
const THREE = require('three');
const {
  SiliconLayoutGenerator,
  SKY130_PROCESS_STACK,
  buildWatertightBoxMesh
} = require('../src/core/cad/silicon_layout_generator');
const { GdsiiStreamEngine } = require('../src/core/eda/gdsii_stream');

// Verify process stack GDSII layer/datatype pairs & micrometer Z elevations
const expectedGdsTags = {
  'P-Substrate': '64/0',
  STI: '65/44',
  'N-Well': '64/20',
  'Active Diffusion': '65/20',
  'Polysilicon Gate': '66/20',
  Licon: '66/44',
  'Li1 Local Interconnect': '67/20',
  Mcon: '67/44',
  Metal1: '68/20',
  Via1: '68/44',
  Metal2: '69/20',
  Via2: '69/44',
  Metal3: '70/20',
  Via3: '70/44',
  Metal4: '71/20',
  Via4: '71/44',
  Metal5: '72/20'
};
for (const [key, gdsTag] of Object.entries(expectedGdsTags)) {
  const layerSpec = SKY130_PROCESS_STACK.find((l) => l.key === key);
  assert.ok(layerSpec, `Sky130 process stack must include layer ${key}`);
  assert.strictEqual(layerSpec.gdsTag, gdsTag, `Layer ${key} must carry GDSII ${gdsTag}`);
  assert.ok(
    layerSpec.thicknessUm > 0 && layerSpec.zTopUm > layerSpec.zBottomUm,
    `Layer ${key} must have positive thickness`
  );
}

// Generate 3D layout from synthesized netlist + P&R placement
const siGen = new SiliconLayoutGenerator({
  synthesisResult: synth,
  pnrResult,
  coreWidthUm: pnrResult.coreWidth,
  coreHeightUm: pnrResult.coreHeight
});
const siLayout = siGen.generateLayout();
assert.strictEqual(siLayout.success, true);
assert.strictEqual(
  siLayout.standardCells.length,
  synth.gateCount,
  'Every placed gate must generate a 3D CMOS standard cell'
);
for (const cell of siLayout.standardCells) {
  assert.strictEqual(cell.watertight, true, `Standard cell ${cell.id} (${cell.partNumber}) mesh must be watertight`);
  assert.ok(cell.volumeUm3 > 0, `Standard cell ${cell.id} must have positive enclosed volume`);
}
for (const [layerKey, layerMesh] of Object.entries(siLayout.layerMeshes)) {
  assert.ok(layerMesh.solidCount > 0, `Sky130 layer ${layerKey} must contain generated 3D solids`);
  assert.strictEqual(layerMesh.watertight, true, `Sky130 layer ${layerKey} combined mesh must be watertight`);
  assert.strictEqual(layerMesh.audit.boundaryEdges, 0, `Sky130 layer ${layerKey} must have 0 boundary edges`);
}

// Build THREE.Group from both the synthesized design and explicit cell list (INV, NAND2, NOR2, DFF)
const threeBundle = siGen.buildThreeGroup(THREE);
assert.ok(threeBundle.group instanceof THREE.Group, 'buildThreeGroup must return a genuine THREE.Group');
const stdCellGen = new SiliconLayoutGenerator({ cells: ['INV', 'NAND2', 'NOR2', 'DFF'] });
const stdCellThree = stdCellGen.buildThreeGroup(THREE);

const seenPartNumbers = new Set();
const seenMaterials = new Set();
const seenGdsTags = new Set();
for (const root of [threeBundle.group, stdCellThree.group]) {
  root.traverse((obj) => {
    if (obj.userData && obj.userData.isEngineeringPart === true) {
      assert.ok(typeof obj.userData.partNumber === 'string' && obj.userData.partNumber.startsWith('SKY130-'));
      assert.ok(typeof obj.userData.materialName === 'string' && obj.userData.materialName.length > 0);
      seenPartNumbers.add(obj.userData.partNumber);
      seenMaterials.add(obj.userData.materialName);
      if (obj.userData.gdsTag) seenGdsTags.add(obj.userData.gdsTag);
    }
  });
}
for (const requiredPart of [
  'SKY130-CELL-INV',
  'SKY130-CELL-NAND2',
  'SKY130-CELL-NOR2',
  'SKY130-CELL-DFF',
  'SKY130-M1-NET',
  'SKY130-M2-NET'
]) {
  assert.ok(seenPartNumbers.has(requiredPart), `THREE.Group must include engineering part ${requiredPart}`);
}
for (const requiredMat of ['Doped Crystalline Silicon', 'LPCVD Polysilicon', 'TiN/AlCu Interconnect']) {
  assert.ok(seenMaterials.has(requiredMat), `THREE.Group must include materialName "${requiredMat}"`);
}
for (const requiredGds of ['64/20', '65/20', '66/20', '67/20', '68/20', '69/20', '70/20', '71/20', '72/20']) {
  assert.ok(seenGdsTags.has(requiredGds), `THREE.Group must include GDSII layer tag ${requiredGds}`);
}

// Verify GDSII binary stream export & round-trip
const gdsExport = siGen.toGdsLibrary(siLayout);
const parsedGds = GdsiiStreamEngine.readGdsii(gdsExport.buffer);
const topStruct = parsedGds.getStructure('SKY130_TOP');
assert.ok(topStruct && topStruct.elements.length > 20, 'GDSII stream round-trip must preserve Sky130 polygons');

// Edge cases: degenerate box, invalid THREE namespace, empty netlists, failed P&R, invalid die dimensions
assert.throws(() => buildWatertightBoxMesh(0, 0, 0, 0, 1, 1), RangeError);
assert.throws(() => siGen.buildThreeGroup(null), TypeError);
assert.throws(() => new SiliconLayoutGenerator({ coreWidthUm: 10 }), RangeError);
assert.throws(() => new SiliconLayoutGenerator({ coreHeightUm: 2 }), RangeError);
assert.throws(() => new SiliconLayoutGenerator({ cells: [] }).generateLayout(), /empty/i);
assert.throws(() => new SiliconLayoutGenerator({ synthesisResult: { gates: [] } }).generateLayout(), /no gates/i);
assert.throws(
  () => new SiliconLayoutGenerator({ pnrResult: { success: false, placements: {} } }).generateLayout(),
  /failure/i
);
const emptyCombined = require('../src/core/cad/silicon_layout_generator').combineSolidMeshes([]);
assert.strictEqual(emptyCombined.vertexCount, 0);
assert.strictEqual(emptyCombined.audit.watertight, true);
console.log(
  `  ✓ Generated ${SKY130_PROCESS_STACK.length}-layer Sky130 3D stack, ${siLayout.standardCells.length} watertight CMOS cells, THREE.Group & GDSII stream`
);

// 8. End-to-End EDAStudioUI Panel Lifecycle, IPC Bridge, GDSII Export & 3D Viewport
async function runEdaStudioUiE2E() {
  console.log('\n[8] Testing EDAStudioUI E2E panel flow, live IPC, DRC, MCMM/SI, GDSII & 3D viewport...');
  const fsMod = require('fs');
  const pathMod = require('path');
  const { pathToFileURL } = require('url');
  const { EDAStudioUI } = require('../src/ui/eda_studio_ui');
  const resultView = require('../src/ui/eda_result_view');
  const { registerEdaIpc } = require('../src/main/ipc/eda_ipc');
  const { withIpcMain, channelRegistry } = require('../src/main/ipc/define_handler');

  class StudioClassList {
    constructor(el) {
      this.el = el;
    }
    _tokens() {
      return String(this.el.className || '')
        .split(/\s+/)
        .filter(Boolean);
    }
    add(...tokens) {
      const set = new Set(this._tokens());
      for (const t of tokens) if (t) set.add(t);
      this.el.className = Array.from(set).join(' ');
    }
    remove(...tokens) {
      const drop = new Set(tokens);
      this.el.className = this._tokens()
        .filter((t) => !drop.has(t))
        .join(' ');
    }
    contains(token) {
      return this._tokens().includes(token);
    }
    toggle(token, force) {
      const next = force === undefined ? !this.contains(token) : Boolean(force);
      if (next) this.add(token);
      else this.remove(token);
      return next;
    }
  }

  class StudioElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.id = '';
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.type = '';
      this.href = '';
      this.download = '';
      this.rows = 10;
      this.width = 600;
      this.height = 360;
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.classList = new StudioClassList(this);
      this._ctx = null;
    }
    setAttribute(name, val) {
      const str = String(val);
      this.attributes[name] = str;
      if (name === 'id') this.id = str;
      else if (name === 'class') this.className = str;
      else if (name === 'type') this.type = str;
      else if (name.startsWith('data-')) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = str;
      }
    }
    getAttribute(name) {
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.className || null;
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    }
    hasAttribute(name) {
      return this.getAttribute(name) !== null;
    }
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === 'id') this.id = '';
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && Array.isArray(child.parentNode.children)) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx >= 0) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    replaceChildren(...nodes) {
      for (const prev of this.children) {
        if (prev) prev.parentNode = null;
      }
      this.children = [];
      this.textContent = '';
      for (const n of nodes) {
        this.appendChild(n);
      }
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((cb) => cb !== fn);
    }
    dispatchEvent(evt) {
      const eventObj = evt && typeof evt === 'object' ? evt : { type: String(evt) };
      if (!eventObj.target) eventObj.target = this;
      if (!eventObj.currentTarget) eventObj.currentTarget = this;
      if (typeof eventObj.preventDefault !== 'function') {
        eventObj.preventDefault = () => {};
      }
      const list = [...(this.listeners[eventObj.type] || [])];
      for (const fn of list) {
        fn.call(this, eventObj);
      }
      return true;
    }
    click() {
      if (this.tagName === 'A' && this.download && this._ownerDoc) {
        this._ownerDoc.clickedDownloads.push({
          href: this.href,
          download: this.download
        });
      }
      this.dispatchEvent({ type: 'click', clientX: 10, clientY: 10 });
    }
    focus() {}
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.width || 600, height: this.height || 360 };
    }
    getContext(kind) {
      if (kind !== '2d') return null;
      if (!this._ctx) {
        const calls = [];
        this._ctx = {
          calls,
          fillStyle: '#000',
          strokeStyle: '#000',
          lineWidth: 1,
          font: '11px monospace',
          textAlign: 'left',
          textBaseline: 'alphabetic',
          globalAlpha: 1,
          save: () => calls.push('save'),
          restore: () => calls.push('restore'),
          translate: () => calls.push('translate'),
          scale: () => calls.push('scale'),
          clearRect: () => calls.push('clearRect'),
          rect: (...args) => calls.push(['rect', ...args]),
          roundRect: (...args) => calls.push(['roundRect', ...args]),
          fillRect: (...args) => calls.push(['fillRect', ...args]),
          strokeRect: (...args) => calls.push(['strokeRect', ...args]),
          beginPath: () => calls.push('beginPath'),
          closePath: () => calls.push('closePath'),
          moveTo: () => calls.push('moveTo'),
          lineTo: () => calls.push('lineTo'),
          quadraticCurveTo: () => calls.push('quadraticCurveTo'),
          arc: () => calls.push('arc'),
          clip: () => calls.push('clip'),
          stroke: () => calls.push('stroke'),
          fill: () => calls.push('fill'),
          fillText: (...args) => calls.push(['fillText', ...args]),
          measureText: (txt) => ({ width: String(txt || '').length * 7 }),
          setLineDash: () => {}
        };
      }
      return this._ctx;
    }
    _matchesSimple(selector) {
      const s = String(selector || '').trim();
      if (!s) return false;
      if (s.startsWith('#')) return this.id === s.slice(1);
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const attrMatch = s.match(/^([a-z0-9_-]*)\[([a-z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]$/i);
      if (attrMatch) {
        const [, tagPart, attrName, attrVal] = attrMatch;
        if (tagPart && this.tagName !== tagPart.toUpperCase()) return false;
        const actual = this.getAttribute(attrName);
        if (actual === null) return false;
        return attrVal === undefined ? true : actual === attrVal;
      }
      const clsMatch = s.match(/^([a-z0-9_-]+)\.([a-z0-9_.-]+)$/i);
      if (clsMatch) {
        const [, tagPart, classes] = clsMatch;
        if (this.tagName !== tagPart.toUpperCase()) return false;
        return classes.split('.').every((c) => this.classList.contains(c));
      }
      return this.tagName === s.toUpperCase();
    }
    querySelectorAll(selector) {
      const groups = String(selector || '')
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean);
      const out = [];
      const seen = new Set();
      const visit = (node) => {
        for (const child of node.children) {
          for (const g of groups) {
            const parts = g.split(/\s+/);
            const last = parts[parts.length - 1];
            if (child._matchesSimple(last)) {
              let ok = true;
              if (parts.length > 1) {
                let pIdx = parts.length - 2;
                let anc = child.parentNode;
                while (pIdx >= 0 && anc) {
                  if (anc._matchesSimple(parts[pIdx])) pIdx--;
                  anc = anc.parentNode;
                }
                ok = pIdx < 0;
              }
              if (ok && !seen.has(child)) {
                seen.add(child);
                out.push(child);
              }
            }
          }
          visit(child);
        }
      };
      visit(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  function createStudioDocument() {
    const doc = {
      clickedDownloads: [],
      body: new StudioElement('body'),
      createElement(tag) {
        const el = new StudioElement(tag);
        el._ownerDoc = doc;
        return el;
      },
      getElementById(id) {
        return doc.body.querySelector(`#${id}`);
      },
      querySelector(sel) {
        return doc.body.querySelector(sel);
      },
      querySelectorAll(sel) {
        return doc.body.querySelectorAll(sel);
      }
    };
    doc.body._ownerDoc = doc;
    return doc;
  }

  // Wire live IPC handlers through a trusted main-frame mock event
  const prevChannels = new Map(channelRegistry);
  const ipcHandlers = new Map();
  const mockIpcMain = {
    handle(channel, fn) {
      ipcHandlers.set(channel, fn);
    }
  };
  channelRegistry.clear();
  try {
    withIpcMain(mockIpcMain, () => {
      registerEdaIpc();
    });
  } finally {
    channelRegistry.clear();
    for (const [k, v] of prevChannels.entries()) {
      channelRegistry.set(k, v);
    }
  }

  const trustedEntryUrl = pathToFileURL(pathMod.resolve(__dirname, '../src/index.html')).href;
  const trustedEvent = {
    sender: {
      isDestroyed: () => false,
      mainFrame: { frameTreeNodeId: 1 }
    },
    senderFrame: {
      frameTreeNodeId: 1,
      url: trustedEntryUrl
    }
  };

  async function invokeIpc(channel, payload) {
    const fn = ipcHandlers.get(channel);
    assert.ok(typeof fn === 'function', `IPC channel '${channel}' must be registered`);
    return fn(trustedEvent, payload);
  }

  const liveApi = {
    // FIP-25: forward the caller options envelope through the guarded schema-validated channel.
    synthesizeVerilog: (source, options) => invokeIpc('omni:synthesize-verilog-with-options', { source, options }),
    edaPlaceAndRoute: (params) => invokeIpc('omni:eda-place-and-route', params),
    runDRC: (shapes, rules) => invokeIpc('omni:run-drc', { shapes, rules }),
    runMcmmSTA: (params) => invokeIpc('omni:run-mcmm-sta', params),
    extractPex3D: (params) => invokeIpc('omni:extract-pex-3d', params),
    evaluateSignalIntegrityPower: (params) => invokeIpc('omni:evaluate-signal-integrity-power', params),
    exportGdsii: (params) => invokeIpc('omni:export-gdsii', params),
    edaSky130Pdk: (params) => invokeIpc('omni:eda-sky130-pdk', params)
  };

  // Minimal THREE namespace compatible with SiliconLayoutGenerator.buildViewportBufferGeometry
  class MockAttr {
    constructor(array, itemSize) {
      this.array = array;
      this.itemSize = itemSize;
      this.count = Math.floor((array?.length || 0) / itemSize);
    }
  }
  class MockBufferGeometry {
    constructor() {
      this.attributes = {};
      this.index = null;
      this.userData = {};
    }
    setAttribute(name, attr) {
      this.attributes[name] = attr;
    }
    setIndex(attr) {
      this.index = attr;
    }
    computeBoundingBox() {}
    computeBoundingSphere() {}
    dispose() {}
  }
  const studioThree = {
    BufferGeometry: MockBufferGeometry,
    Float32BufferAttribute: MockAttr,
    Uint32BufferAttribute: MockAttr,
    BufferAttribute: MockAttr,
    MeshStandardMaterial: class {},
    Mesh: class {},
    Group: class {
      constructor() {
        this.children = [];
      }
      add(x) {
        this.children.push(x);
      }
    }
  };

  const studioDoc = createStudioDocument();
  const rootEl = studioDoc.createElement('div');
  rootEl.id = 'eda-studio-e2e-mount';
  studioDoc.body.appendChild(rootEl);

  const loadedSolids = [];
  const mockViewport = {
    loadSolidGeometry(geometry, name) {
      loadedSolids.push({ geometry, name });
    }
  };

  // Preserve original globals while stubbing Blob/URL for GDSII download verification
  const origBlob = global.Blob;
  const origURL = global.URL;
  const blobPayloads = [];
  const createdUrls = [];
  const revokedUrls = [];

  class MockBlob {
    constructor(parts, opts) {
      this.parts = parts;
      this.type = opts?.type || '';
      blobPayloads.push(parts);
    }
  }

  class StudioURL extends origURL {
    static createObjectURL(blob) {
      const u = `blob:eda-test-${createdUrls.length + 1}`;
      createdUrls.push({ url: u, blob });
      return u;
    }
    static revokeObjectURL(u) {
      revokedUrls.push(u);
    }
  }

  try {
    global.Blob = MockBlob;
    global.URL = StudioURL;

    const studio = new EDAStudioUI({
      api: liveApi,
      resultView,
      viewport: mockViewport,
      document: studioDoc,
      SiliconLayoutGenerator,
      THREE
    });

    const mountRes = studio.mount(rootEl);
    assert.strictEqual(mountRes.success, true, 'EDAStudioUI.mount should succeed');
    assert.strictEqual(studio.mounted, true, 'EDAStudioUI.mounted should be true after mount');
    // Blank-first (EDA): no preset/source auto-loads at boot; templates are
    // loaded only by explicit selection (exercised immediately below).
    assert.strictEqual(studio.getSelectedPreset(), '', 'Default preset must be blank (no auto-loaded template)');

    // Verify all 4 RTL presets via DOM change events and custom setVerilogSource
    const presetSelect = rootEl.querySelector('.eda-preset-select');
    assert.ok(presetSelect, 'Preset selector must be mounted in DOM');
    for (const presetId of ['uart_tx_8n1', 'spi_master_ctrl', 'riscv_regfile', 'alu_4bit']) {
      presetSelect.value = presetId;
      presetSelect.dispatchEvent({ type: 'change', target: presetSelect });
      assert.strictEqual(studio.getSelectedPreset(), presetId);
      const synthPreset = await studio.runSynthesis();
      assert.ok(synthPreset && synthPreset.success === true, `Preset ${presetId} must synthesize cleanly`);
      assert.ok(Array.isArray(synthPreset.gates) && synthPreset.gates.length >= 10);
      assert.ok(synthPreset.signoff && Number.isFinite(synthPreset.signoff.setup?.slackNs));
    }

    // Verify custom RTL source editing via setVerilogSource
    const customRtl = [
      'module custom_pipe(input clk, a, b, output y);',
      'reg qa, qb;',
      'always @(posedge clk) qa <= a;',
      'always @(posedge clk) qb <= b;',
      'assign y = qa & qb;',
      'endmodule'
    ].join('\n');
    studio.setVerilogSource(customRtl);
    const customSynth = await studio.runSynthesis();
    assert.strictEqual(customSynth.moduleName, 'custom_pipe');

    // Switch back to primary preset alu_4bit and run full signoff flow
    presetSelect.value = 'alu_4bit';
    presetSelect.dispatchEvent({ type: 'change', target: presetSelect });
    const synthOut = await studio.runSynthesis();
    assert.strictEqual(synthOut.moduleName, 'alu_4bit');

    // FIP-25: the studio's select-driven clock period must reach the engine-side
    // signoff (preload forwards the options envelope; handler validates + passes
    // it into the synthesis call), so the embedded setup required time equals
    // T + skew - setup with the engine's own reported skew/constraint values.
    assert.strictEqual(synthOut?.signoff?.status, 'computed', 'Synthesis must embed a computed signoff estimate');
    assert.ok(
      Math.abs(
        synthOut.signoff.setup.dataRequiredTimeNs -
          (synthOut.signoff.clockPeriodNs +
            synthOut.signoff.effectiveSkewNs -
            synthOut.signoff.setupConstraintNs)
      ) < 1e-9,
      'Embedded setup required time must honor the caller clock period under the signoff skew convention'
    );
    const embeddedPeriodPresynthE2e = synthOut.signoff.clockPeriodNs;
    const retargetSynth = await studio.runSynthesis({ clockPeriodNs: embeddedPeriodPresynthE2e + 3 });
    assert.strictEqual(
      retargetSynth?.signoff?.status,
      'computed',
      'Period-retargeted synthesis must embed a computed signoff estimate'
    );
    assert.strictEqual(
      retargetSynth.signoff.clockPeriodNs,
      embeddedPeriodPresynthE2e + 3,
      'The retargeted clock period must be embedded engine-side, not merely retargeted in the view'
    );
    assert.ok(
      Math.abs(
        retargetSynth.signoff.setup.dataRequiredTimeNs - synthOut.signoff.setup.dataRequiredTimeNs - 3
      ) < 1e-9,
      'Select-driven clock period must move the engine-side required time by exactly the period delta'
    );
    // Restore the studio period so the rest of the flow runs at its default.
    await studio.runSynthesis({ clockPeriodNs: embeddedPeriodPresynthE2e });

    // FIP-25: skew-only retarget — same period, custom clockSkewNs; the options
    // plumbing must deliver the skew engine-side and the view must not
    // early-return the unretargeted embedded report.
    const skewCustomE2e = (Number.isFinite(synthOut.signoff.clockSkewNs) ? synthOut.signoff.clockSkewNs : 0.05) + 0.04;
    const skewSynthOut = await studio.runSynthesis({
      clockPeriodNs: embeddedPeriodPresynthE2e,
      clockSkewNs: skewCustomE2e
    });
    assert.strictEqual(skewSynthOut?.signoff?.status, 'computed', 'Skew-retargeted synthesis must embed a computed signoff estimate');
    assert.strictEqual(skewSynthOut.signoff.clockSkewNs, skewCustomE2e, 'The custom clock skew must reach the engine-side signoff');
    assert.ok(
      Math.abs(
        skewSynthOut.signoff.setup.dataRequiredTimeNs -
          (skewSynthOut.signoff.clockPeriodNs +
            skewSynthOut.signoff.effectiveSkewNs -
            skewSynthOut.signoff.setupConstraintNs)
      ) < 1e-9,
      'Skew-retargeted setup required time must honor the signoff convention with the custom skew'
    );
    if (skewSynthOut.signoff.pathLaunch === 'clock-flop') {
      assert.ok(
        Math.abs(
          skewSynthOut.signoff.setup.dataRequiredTimeNs - synthOut.signoff.setup.dataRequiredTimeNs - 0.04
        ) < 1e-9,
        'For clock-flop-launched paths the custom skew must relieve setup by exactly the skew delta'
      );
    }
    const skewOnlyResolved = resultView.resolveSignoff(skewSynthOut, {
      clockPeriodNs: embeddedPeriodPresynthE2e,
      clockSkewNs: skewCustomE2e + 0.01
    });
    assert.strictEqual(skewOnlyResolved.source, 'local-engine', 'Skew-only retarget must recompute through the bundled engine instead of early-returning the embedded report');
    assert.strictEqual(
      skewOnlyResolved.signoff.clockSkewNs,
      skewCustomE2e + 0.01,
      'Skew-only view retarget must honor the requested custom skew'
    );

    // P&R step
    const pnrOut = await studio.runPlaceAndRoute();
    assert.strictEqual(pnrOut.success, true, 'P&R must succeed for alu_4bit');
    assert.ok(Array.isArray(pnrOut.routes) && pnrOut.routes.length > 0);
    const layoutCanvas = rootEl.querySelector('canvas');
    assert.ok(layoutCanvas && layoutCanvas.edaLayoutState, 'P&R must render layout canvas');

    // DRC step: inject a thin Metal2 violation (w: 0.2) alongside routed shapes and verify click-highlight
    const drcShapes = [
      ...studio.lastLayout.shapes,
      { id: 'INJECT_M2_THIN', layer: 'Metal2', x: 5, y: 5, w: 0.2, h: 4 }
    ];
    const drcOut = await studio.runDrc({ shapes: drcShapes });
    assert.ok(drcOut && drcOut.violations.length >= 1, 'Injected w:0.2 Metal2 shape must trigger MIN_WIDTH violation');
    const drcCanvas = rootEl.querySelector('canvas');
    assert.ok(drcCanvas && drcCanvas === studio.lastCanvas, 'runDrc must re-render active layout canvas');
    const firstBtn = rootEl.querySelector('.eda-drc-violation-btn');
    assert.ok(firstBtn, 'DRC summary must render clickable violation buttons');
    firstBtn.click();
    const highlightedId = drcCanvas.edaLayoutState.selectedViolationId;
    assert.ok(highlightedId, 'Clicking DRC button must highlight violation on canvas');

    // Canvas click directly on empty margin clears selection, then clicking INJECT_M2_THIN box selects violation
    drcCanvas.dispatchEvent({ type: 'click', clientX: 1, clientY: 1 });
    assert.strictEqual(drcCanvas.edaLayoutState.selectedViolationId, null);
    const canvasState = drcCanvas.edaLayoutState;
    const hitViol = canvasState.layoutModel?.violations?.find((v) => v?.shapeId === 'INJECT_M2_THIN' && v.rect);
    assert.ok(hitViol, 'Injected INJECT_M2_THIN violation must be present in layoutModel.violations');
    const hitX = canvasState.originX + (hitViol.rect.x + hitViol.rect.w / 2) * canvasState.scale;
    const hitY = canvasState.originY + (hitViol.rect.y + hitViol.rect.h / 2) * canvasState.scale;
    drcCanvas.dispatchEvent({ type: 'click', clientX: hitX, clientY: hitY });
    assert.strictEqual(drcCanvas.edaLayoutState.selectedViolationId, hitViol.id);

    // MCMM STA + 3D PEX + Signal/Power Integrity step
    const mcmmSiOut = await studio.runMcmmAndSi();
    assert.strictEqual(mcmmSiOut.success, true, 'MCMM/SI workflow must succeed');
    assert.ok(typeof mcmmSiOut.mcmm?.result?.verdict === 'string', 'MCMM must report timing verdict');
    assert.ok(Array.isArray(mcmmSiOut.mcmm?.result?.cornerResults) && mcmmSiOut.mcmm.result.cornerResults.length === 3);
    assert.ok(
      mcmmSiOut.pex?.result && Number.isFinite(mcmmSiOut.pex.result.totalCapacitanceFf),
      '3D PEX must return finite capacitance'
    );
    assert.ok(mcmmSiOut.summary && Number.isFinite(mcmmSiOut.summary.wnsNs), 'MCMM summary must return finite wnsNs');
    assert.ok(Number.isFinite(mcmmSiOut.summary.tnsNs), 'MCMM summary must return finite tnsNs');
    assert.ok(Number.isFinite(mcmmSiOut.summary.crosstalkMv), 'SI must return finite crosstalkMv');
    assert.ok(Number.isFinite(mcmmSiOut.summary.irDropMv), 'IR drop must return finite irDropMv');

    // Binary GDSII stream export: verify BE header [len=6, HEADER=0x0002, ver=600], Blob download & stream round-trip
    const gdsOut = await studio.exportGdsii();
    assert.ok(
      gdsOut && gdsOut.success === true && gdsOut.bytes instanceof Uint8Array && gdsOut.bytes.length > 0,
      'GDSII export must produce non-empty binary payload'
    );
    assert.strictEqual(gdsOut.recordSummary?.headerVersion, 600);
    assert.strictEqual(gdsOut.downloaded, true);
    assert.ok(createdUrls.length >= 1 && revokedUrls.length >= 1, 'GDSII export must trigger Blob object URL lifecycle');
    assert.ok(
      studioDoc.clickedDownloads.some((d) => d.download.endsWith('.gds')),
      'GDSII export must trigger .gds anchor download'
    );
    const rawParts = blobPayloads[blobPayloads.length - 1];
    const gdsBuf = Buffer.from(rawParts[0]);
    assert.strictEqual(gdsBuf.readUInt16BE(0), 0x0006, 'GDSII header record byte length must be 6');
    assert.strictEqual(gdsBuf.readUInt16BE(2), 0x0002, 'GDSII first record type must be GdsRecordType.HEADER (0x0002)');
    assert.strictEqual(gdsBuf.readInt16BE(4), 600, 'GDSII header version must be 600');
    const parsedStream = GdsiiStreamEngine.readGdsii(gdsBuf);
    const parsedTop = parsedStream.getStructure(gdsOut.topCell);
    assert.ok(parsedTop && parsedTop.elements.length >= 1, 'GDSII round-trip must recover topCell elements');

    // Push 3D Sky130 die stack into Viewport3D (SiliconLayoutGenerator path)
    const push3dOut = await studio.push3DToViewport();
    assert.strictEqual(push3dOut.success, true, 'push3DToViewport must push BufferGeometry to viewport');
    assert.strictEqual(push3dOut.metadata?.watertight, true, '3D die stack must pass watertight mesh audit');
    assert.ok((push3dOut.metadata?.vertexCount || 0) > 0);
    assert.ok(loadedSolids.length >= 1);
    assert.ok(loadedSolids[0].geometry.attributes.position.count > 0);

    // Push 3D fallback path (procedural BufferGeometry when SiliconLayoutGenerator is omitted)
    const fallbackMount = studioDoc.createElement('div');
    studioDoc.body.appendChild(fallbackMount);
    const fallbackStudio = new EDAStudioUI({
      api: liveApi,
      resultView,
      viewport: mockViewport,
      document: studioDoc,
      SiliconLayoutGenerator: null,
      THREE: studioThree,
      // Blank-first: no preset auto-loads at boot, so load alu_4bit explicitly
      // (this fallback path synthesizes before pushing 3D).
      preset: 'alu_4bit'
    });
    fallbackStudio.mount(fallbackMount);
    await fallbackStudio.runSynthesis();
    await fallbackStudio.runPlaceAndRoute();
    const fallback3d = await fallbackStudio.push3DToViewport();
    assert.strictEqual(fallback3d.success, true);
    assert.ok(loadedSolids[loadedSolids.length - 1].geometry.attributes.position.count > 0);
    fallbackStudio.destroy();

    // Downstream invalidation when switching RTL/node & bounded slot listener cleanup on repeated runs
    assert.ok(studio.lastSynthesis && studio.lastLayout && studio.lastDrc && studio.lastMcmm && studio.lastGdsii && studio.last3D, 'All stages should be populated before invalidation check');
    const cachedSnapshot = {
      lastSynthesis: studio.lastSynthesis,
      lastSignoff: studio.lastSignoff,
      lastLayout: studio.lastLayout,
      lastDrc: studio.lastDrc,
      lastMcmm: studio.lastMcmm,
      lastPex: studio.lastPex,
      lastSignalIntegrity: studio.lastSignalIntegrity,
      lastPowerIntegrity: studio.lastPowerIntegrity,
      lastGdsii: studio.lastGdsii,
      last3D: studio.last3D,
      lastStatus: 'Restored 6-stage EDA snapshot.'
    };

    // DRC violation lookup must distinguish violations with identical rule type by shapeId
    if (studio.lastCanvas && studio.lastCanvas.edaLayoutState && studio.lastCanvas.edaLayoutState.layoutModel) {
      studio.lastCanvas.edaLayoutState.layoutModel.violations = [
        { id: 'v_alpha', type: 'MIN_WIDTH', layer: 'met1', shapeId: 'shape_alpha', rect: { x: 0, y: 0, w: 1, h: 1 } },
        { id: 'v_beta', type: 'MIN_WIDTH', layer: 'met1', shapeId: 'shape_beta', rect: { x: 2, y: 2, w: 1, h: 1 } }
      ];
      studio._renderDrcSlot(studioDoc, {
        totalShapesChecked: 2,
        violationCount: 2,
        violations: [
          { type: 'MIN_WIDTH', layer: 'met1', shapeId: 'shape_alpha' },
          { type: 'MIN_WIDTH', layer: 'met1', shapeId: 'shape_beta' }
        ]
      });
      const violBtns = studio._elements.drcSlot.querySelectorAll('.eda-drc-violation-btn');
      assert.strictEqual(violBtns.length, 2, 'Should render one button per violation');
      violBtns[1].click();
      assert.strictEqual(
        studio.lastCanvas.edaLayoutState.selectedViolationId,
        'v_beta',
        'Clicking second MIN_WIDTH violation must select shape_beta rather than always matching first rule violation'
      );
    }

    studio.setVerilogSource(customRtl);
    assert.strictEqual(studio.lastSynthesis, null, 'Changing Verilog source must invalidate lastSynthesis');
    assert.strictEqual(studio.lastLayout, null, 'Changing Verilog source must invalidate lastLayout');
    assert.strictEqual(studio.lastDrc, null, 'Changing Verilog source must invalidate lastDrc');
    assert.strictEqual(studio.lastMcmm, null, 'Changing Verilog source must invalidate lastMcmm');
    assert.strictEqual(studio.lastGdsii, null, 'Changing Verilog source must invalidate lastGdsii');
    assert.strictEqual(studio.last3D, null, 'Changing Verilog source must invalidate last3D');
    assert.strictEqual(studio._elements.synthesisSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear synthesisSlot DOM');
    assert.strictEqual(studio._elements.layoutSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear layoutSlot DOM');
    assert.strictEqual(studio._elements.drcSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear drcSlot DOM');
    assert.strictEqual(studio._elements.signoffSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear signoffSlot DOM');
    assert.strictEqual(studio._elements.gdsSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear gdsSlot DOM');
    assert.strictEqual(studio._elements.viewportSlot.textContent, 'Not yet executed.', 'Changing Verilog source must clear viewportSlot DOM');

    // restoreCachedResults must rehydrate all 6 sections without re-running backend stages
    studio.restoreCachedResults(cachedSnapshot);
    assert.ok(studio.lastMcmm && studio.lastGdsii && studio.last3D, 'restoreCachedResults must restore MCMM, GDSII, and 3D cache');
    assert.notStrictEqual(studio._elements.signoffSlot.textContent, 'Not yet executed.', 'restoreCachedResults must repopulate signoffSlot');
    assert.notStrictEqual(studio._elements.gdsSlot.textContent, 'Not yet executed.', 'restoreCachedResults must repopulate gdsSlot');
    assert.notStrictEqual(studio._elements.viewportSlot.textContent, 'Not yet executed.', 'restoreCachedResults must repopulate viewportSlot');

    // Stale IPC completion across design epoch bump must be discarded
    const origSynthFn = studio.api.synthesizeVerilog;
    studio.api.synthesizeVerilog = async () => {
      studio.setVerilogSource('module stale_bump(input clk, output q); reg q; always @(posedge clk) q <= ~q; endmodule');
      return { success: true, moduleName: 'stale_result', cellCount: 99, netCount: 99 };
    };
    const staleSynthRes = await studio.runSynthesis();
    studio.api.synthesizeVerilog = origSynthFn;
    assert.strictEqual(staleSynthRes && staleSynthRes.stale, true, 'Synthesis completed after design edit must return stale: true');
    assert.strictEqual(studio.lastSynthesis, null, 'Stale synthesis completion must not repopulate lastSynthesis');

    studio.setVerilogSource(customRtl);
    await studio.runSynthesis();
    await studio.runPlaceAndRoute();
    assert.ok(studio.lastLayout, 'Re-running P&R populates fresh layout');
    assert.strictEqual(studio.lastDrc, null, 'Re-running P&R must clear stale DRC');
    await studio.runDrc();
    const drcCountFirst = studio._slotCleanups.drc.length;
    await studio.runDrc();
    const drcCountSecond = studio._slotCleanups.drc.length;
    assert.strictEqual(drcCountSecond, drcCountFirst, 'Repeated runDrc calls must clean previous slot listeners rather than leaking');

    // Clean unmount
    studio.destroy();
    assert.strictEqual(rootEl.children.length, 0, 'EDAStudioUI.destroy must clear mounted DOM children');

    // Static hygiene checks on EDA Studio UI & EDA Result View
    for (const rel of ['../src/ui/eda_studio_ui.js', '../src/ui/eda_result_view.js']) {
      const code = fsMod.readFileSync(pathMod.resolve(__dirname, rel), 'utf8');
      for (const forbidden of [
        ['innerHTML', /\.\s*innerHTML\s*=/],
        ['outerHTML', /\.\s*outerHTML\s*=/],
        ['insertAdjacentHTML', /insertAdjacentHTML/],
        ['document.write', /document\.write/],
        ['eval', /\beval\s*\(/],
        ['new Function', /new\s+Function\s*\(/],
        ['Math.random', /Math\.random\s*\(/]
      ]) {
        assert.ok(!forbidden[1].test(code), `${rel} must not contain ${forbidden[0]}`);
      }
    }

    console.log(
      `  ✓ EDAStudioUI E2E passed: 4 presets, DRC highlight, MCMM/SI (${mcmmSiOut.summary.crosstalkMv.toFixed(2)} mV XT / ${mcmmSiOut.summary.irDropMv.toFixed(2)} mV IR), GDSII ${gdsBuf.length} bytes, 3D stack (${push3dOut.metadata.vertexCount} verts, watertight=${push3dOut.metadata.watertight})`
    );
  } finally {
    global.Blob = origBlob;
    global.URL = origURL;
  }
}

runEdaStudioUiE2E()
  .then(() => {
    console.log('\n================================================================');
    console.log('      ALL E2E CHIP CREATION TESTS PASSED (8/8)                  ');
    console.log('================================================================');
    console.log(
      `\nMeasured values: setup slack ${signoff.setup.slackNs.toFixed(4)} ns | hold margin ${signoff.hold.slackNs.toFixed(4)} ns | fmax ${signoff.maxFrequencyMHz} MHz | critical path ${signoff.criticalPathText} (${signoff.criticalPathDelayNs.toFixed(4)} ns)\n`
    );
  })
  .catch((err) => {
    console.error('\n[EDAStudioUI E2E FAILED]', err);
    process.exit(1);
  });
