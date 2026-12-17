'use strict';

/**
 * Standalone pin for the GSU spec-doc wording (FIP-30 follow-up): the FEED
 * compiler's generated dossier text must state that the specified design-basis
 * rating (45 MVA ONAN, uk 10%) governs the design and label the generic
 * auto-sizer figures (50/66.5 MVA, uk 12.5%) as audit-only context, not the
 * design basis.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { LngCcpp33MwEngine, LngCcpp33MwFeedCompiler } = require('../src/core/plant/plant_engineering_master_api');

describe('GSU specified rating vs auto-size audit fields in generated FEED spec text', () => {
  const engine = new LngCcpp33MwEngine();
  const compiler = new LngCcpp33MwFeedCompiler(engine);

  it('dossier markdown states the specified 45 MVA / uk 10% rating governs and marks auto-size figures audit-only', () => {
    const pkg = compiler.compileFeedPackage();
    const gsu = pkg.electricalAndLayout.gsuTransformer;
    assert.equal(gsu.ratedCapacityOnanMVA, 45);
    assert.equal(gsu.impedanceZPercent, 10);
    const md = compiler.toMarkdown(pkg);
    // Executive summary cites the specified rating as the governing design basis.
    assert.match(md, /Via 45 MVA \(uk 10%\) 11\/110 kV Step-Up Transformer/);
    assert.match(
      md,
      /GSU — specified design-basis rating governs the design; auto-size figures are audit-only context, not the design basis/
    );
    // IEC 60909 section names the specified rating as governing and labels the
    // auto-size figures audit-only context.
    assert.match(md, /the specified \*\*45 MVA ONAN \(uk 10%\)\*\* rating governs the design/);
    assert.match(md, /\(50 MVA ONAN \/ 66\.5 MVA ONAF \/ uk 12\.5%\) are audit-only context, not the design basis/);
  });

  it('falsifiability: governing-rating wording follows the design-basis override, not hard-coded literals', () => {
    const altEngine = new LngCcpp33MwEngine();
    altEngine.designBasis.utilitiesAndElectrical.mainStepUpTransformerMVA = 60;
    altEngine.designBasis.utilitiesAndElectrical.mainStepUpTransformerUkPct = 11;
    const altCompiler = new LngCcpp33MwFeedCompiler(altEngine);
    const md = altCompiler.toMarkdown(altCompiler.compileFeedPackage());
    assert.match(md, /the specified \*\*60 MVA ONAN \(uk 11%\)\*\* rating governs the design/);
    assert.ok(!/45 MVA/.test(md), 'stale baseline rating must not appear once the basis is overridden');
  });
});
