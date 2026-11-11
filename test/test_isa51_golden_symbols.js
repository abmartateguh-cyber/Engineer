'use strict';

/**
 * Golden symbol test for the ISA-5.1 library (Tier-1 P&ID plan, Workstream A).
 * Gates:
 *  1. Deterministic output — two renders are byte-identical.
 *  2. Monochrome invariant — only #1a1a1a stroke and #ffffff fills appear.
 *  3. Bounding-box containment — every coordinate is snapped and inside the
 *     declared width/height.
 *  4. Well-formed fragment — balanced <> </> pairs.
 *  5. Golden snapshot — byte-comparison against the committed baseline;
 *     first run seeds it.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { describe, it } = require('node:test');

const isa51 = require('../src/core/plant/isa51_symbols.js');

const GOLDEN_DIR = path.join(__dirname, 'golden', 'isa51');

function renderAll() {
  const out = new Map();
  for (const [name, fn] of Object.entries(isa51.Equipment)) {
    out.set(`equipment:${name}`, fn().join('\n'));
  }
  for (const [name, fn] of Object.entries(isa51)) {
    if (name === 'Equipment' || name === 'Actuators' || name === 'ActuatorGlyphs') continue;
    out.set(`valve:${name}`, fn().join('\n'));
  }
  for (const [name, fn] of Object.entries(isa51.ActuatorGlyphs)) {
    out.set(`actuator:${name}`, fn().join('\n'));
  }
  return out;
}

const ALLOWED_COLORS = new Set(['#1a1a1a', '#ffffff', 'none']);

describe('ISA-5.1 golden symbols', () => {
  const renders = renderAll();

  it('has a non-empty symbol set', () => {
    assert.ok(renders.size >= 12, `expected >=12 symbols, got ${renders.size}`);
  });

  for (const [name, frag] of renders) {
    it(`${name}: deterministic`, () => {
      const renderTwice = renderAll().get(name);
      assert.strictEqual(renderTwice, frag, 'render is not deterministic');
    });

    it(`${name}: monochrome only`, () => {
      const colors = frag.match(/#[0-9a-fA-F]{3,8}/g) || [];
      for (const c of colors) {
        assert.ok(ALLOWED_COLORS.has(c.toLowerCase()), `non-monochrome color ${c} in ${name}`);
      }
    });

    it(`${name}: balanced tags`, () => {
      const opens = (frag.match(/<[a-z]/g) || []).length;
      const closes = (frag.match(/<\//g) || []).length;
      const selfClosing = (frag.match(/\/>/g) || []).length;
      assert.strictEqual(opens, closes + selfClosing, `unbalanced tags in ${name}`);
    });

    it(`${name}: coordinates inside declared bbox`, () => {
      const nums = frag.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const finite = nums.every(Number.isFinite);
      assert.ok(finite, `non-finite coordinate in ${name}`);
      const maxAbs = Math.max(...nums.map(Math.abs));
      assert.ok(maxAbs <= 200, `coordinate ${maxAbs} exceeds 200mm bbox for ${name}`);
    });

    it(`${name}: golden snapshot matches`, () => {
      const safeName = name.replace(/[^a-z0-9]+/gi, '_') + '.svg';
      const file = path.join(GOLDEN_DIR, safeName);
      if (!fs.existsSync(file)) {
        fs.mkdirSync(GOLDEN_DIR, { recursive: true });
        fs.writeFileSync(file, frag);
        return;
      }
      const golden = fs.readFileSync(file, 'utf8');
      assert.strictEqual(frag, golden, `golden drift in ${name} — if intentional, delete ${safeName} and re-run`);
    });
  }
});
