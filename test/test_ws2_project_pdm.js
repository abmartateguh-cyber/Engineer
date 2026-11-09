'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { WalAutosaveManager } = require('../src/core/storage/wal_autosave');
const { CommandHistoryManager } = require('../src/core/storage/command_history');
const { EngineeringBOMManager } = require('../src/core/pdm/engineering_bom_manager');
const { PDMRevisionLifecycle } = require('../src/core/pdm/pdm_lifecycle');
const { ProjectManager } = require('../src/core/storage/project_manager');

function runWS2ProjectPdmTests() {
  console.log('\n====================================================');
  console.log('   Workstream 2: Project Storage, WAL & PDM Tests   ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      passed++;
      console.log(`  ✓ PASSED: ${name}`);
    } catch (err) {
      console.error(`  ✗ FAILED: ${name}`);
      console.error(err);
      throw err;
    }
  }

  const tmpDir = path.join(os.tmpdir(), 'omni_ws2_test_' + Date.now());

  try {
    test('WalAutosaveManager logs operations with SHA-256 and detects recovery', () => {
      let mockState = { counter: 10, name: 'initial' };
      const wal = new WalAutosaveManager({
        journalDir: tmpDir,
        autosaveIntervalMs: 0,
        checkpointSaver: () => mockState
      });

      wal.start();
      const rec1 = wal.append('INCREMENT', { by: 5 });
      assert.strictEqual(rec1.seq, 1);
      assert.strictEqual(typeof rec1.digest, 'string');
      assert.strictEqual(rec1.digest.length, 64);

      mockState.counter += 5;
      const rec2 = wal.append('RENAME', { newName: 'updated' });
      assert.strictEqual(rec2.seq, 2);

      // Create checkpoint
      assert.strictEqual(wal.checkpoint(), true);
      assert.strictEqual(wal.isDirty, false);

      // Append uncheckpointed record
      const rec3 = wal.append('INCREMENT', { by: 2 });
      assert.strictEqual(rec3.seq, 3);
      assert.strictEqual(wal.isDirty, true);

      // Simulate crash without clean close
      const wal2 = new WalAutosaveManager({ journalDir: tmpDir });
      const recovery = wal2.detectCrashAndRecover();
      assert.strictEqual(recovery.hasCrash, true);
      assert.strictEqual(recovery.snapshot.counter, 15);
      assert.strictEqual(recovery.pendingRecords.length, 1);
      assert.strictEqual(recovery.pendingRecords[0].seq, 3);

      let replayedCounter = recovery.snapshot.counter;
      wal2.replay((rec) => {
        if (rec.op === 'INCREMENT') replayedCounter += rec.payload.by;
      });
      assert.strictEqual(replayedCounter, 17);

      wal.close();
      wal2.close();
    });

    test('CommandHistoryManager handles transactional undo/redo and revision DAG', () => {
      const hist = new CommandHistoryManager();
      let state = { count: 0 };

      const incCmd = {
        name: 'INC',
        execute: () => {
          state.count += 1;
        },
        undo: () => {
          state.count -= 1;
        }
      };

      hist.execute(incCmd);
      assert.strictEqual(state.count, 1);
      assert.strictEqual(hist.canUndo(), true);

      hist.undo();
      assert.strictEqual(state.count, 0);
      assert.strictEqual(hist.canRedo(), true);

      hist.redo();
      assert.strictEqual(state.count, 1);

      // Structural DAG
      const c1 = hist.commit('Feature A added', 'Alice', { count: 1, feature: 'A' });
      const c2 = hist.commit('Feature B added', 'Bob', { count: 2, feature: 'A+B' });
      assert.notStrictEqual(c1, c2);

      const diff = hist.diffCommits(c1, c2);
      assert.deepStrictEqual(diff.added, []);
      assert.deepStrictEqual(diff.modified.sort(), ['count', 'feature'].sort());

      const dag = hist.getHistoryDAG();
      assert(dag.length >= 3); // root + c1 + c2
    });

    test('EngineeringBOMManager performs hierarchical multi-level eBOM rollup', () => {
      const bom = new EngineeringBOMManager();
      const tree = {
        partNumber: 'ASM-100',
        name: 'Main Enclosure Assembly',
        revision: 'A.1',
        quantity: 1,
        unitMassKg: 0.5,
        unitCostUsd: 12.0,
        children: [
          {
            partNumber: 'PRT-001',
            name: 'Aluminum Bracket',
            quantity: 4,
            unitMassKg: 0.25,
            unitCostUsd: 3.5,
            material: 'AL6061-T6'
          },
          {
            partNumber: 'PRT-002',
            name: 'Titanium Fastener',
            quantity: 16,
            unitMassKg: 0.01,
            unitCostUsd: 0.8,
            material: 'Ti-6Al-4V'
          }
        ]
      };

      bom.setRootAssembly(tree);
      const rollup = bom.computeRollUp();

      // Total Mass = 0.5 + 4*0.25 + 16*0.01 = 0.5 + 1.0 + 0.16 = 1.66 kg
      assert(Math.abs(rollup.rolledUpMassKg - 1.66) < 1e-6);
      // Total Cost = 12.0 + 4*3.5 + 16*0.8 = 12.0 + 14.0 + 12.8 = 38.8 USD
      assert(Math.abs(rollup.rolledUpCostUsd - 38.8) < 1e-6);

      const parts = bom.generateFlattenedBOM();
      assert.strictEqual(parts.length, 2); // 2 leaf parts
    });

    test('PDMRevisionLifecycle enforces state machine transitions and immutable hash chain', () => {
      const lifecycle = new PDMRevisionLifecycle();
      const item = lifecycle.createItem({
        partNumber: 'BRG-01',
        name: 'High Precision Roller Bearing',
        revision: 'A'
      });
      assert.strictEqual(item.status, 'WIP');

      // Transition WIP -> IN_REVIEW -> RELEASED
      lifecycle.transition(item.partNumber, 'IN_REVIEW');
      assert.strictEqual(lifecycle.getItem(item.partNumber).status, 'IN_REVIEW');

      lifecycle.transition(item.partNumber, 'RELEASED');
      const released = lifecycle.getItem(item.partNumber);
      assert.strictEqual(released.status, 'RELEASED');
      assert.strictEqual(typeof released.seal, 'string');
      assert.strictEqual(released.seal.length, 64);

      // Illegal transition backward from RELEASED to WIP must throw
      assert.throws(() => {
        lifecycle.transition(item.partNumber, 'WIP');
      }, /illegal transition/);
    });

    test('ProjectManager initializes active session with command journaling', () => {
      const pm = new ProjectManager({ projectName: 'TurbineBlade_v1' });
      assert.strictEqual(pm.hasActiveProject(), true);

      const summary = pm.getSummary();
      assert.strictEqual(summary.projectName, 'TurbineBlade_v1');
      assert.strictEqual(summary.canUndo, false);

      pm.recordCommand('SET_CHORD', { chordMm: 120 }, { chordMm: 100 }, 'Enlarge chord');
      assert.strictEqual(pm.isDirty, true);
      assert.strictEqual(pm.getSummary().canUndo, true);

      const undone = pm.undo();
      assert(undone !== null);
      assert.strictEqual(undone.canRedo, true);
    });

  } finally {
    if (fs.existsSync(tmpDir)) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  console.log(`\n  Result: ${passed}/${total} Workstream 2 tests passed!\n`);
  return { total, passed, failed: total - passed };
}

module.exports = { runWS2ProjectPdmTests };

if (require.main === module) {
  runWS2ProjectPdmTests();
}
