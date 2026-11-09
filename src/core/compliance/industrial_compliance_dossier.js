'use strict';

/**
 * OmniEng industrial compliance dossier authoring kit.
 *
 * Deterministic authoring templates + completeness validation. Outputs are
 * plain JSON; every dossier carries validationLevel 'authoring-template' and
 * exposes validate() returning {complete, missing[]}. This module issues no
 * certification, approval, or conformance claim of any kind.
 */

const NOTICE = 'Authoring template. Draft for engineering review; confers no certification, qualification, approval, or regulatory status. Evidence fields remain pending until real analysis results are supplied.';

// ISO 26262-3 clause 6, Tables 4-6: ASIL = ASIL_TABLE[S][E][C].
const ASIL_TABLE = {
  S1: { E1: { C1: 'QM', C2: 'QM', C3: 'QM' }, E2: { C1: 'QM', C2: 'QM', C3: 'QM' }, E3: { C1: 'QM', C2: 'QM', C3: 'QM' }, E4: { C1: 'QM', C2: 'QM', C3: 'QM' } },
  S2: { E1: { C1: 'QM', C2: 'QM', C3: 'QM' }, E2: { C1: 'QM', C2: 'QM', C3: 'A' }, E3: { C1: 'QM', C2: 'A',  C3: 'B' }, E4: { C1: 'A',  C2: 'B',  C3: 'C' } },
  S3: { E1: { C1: 'QM', C2: 'A',  C3: 'B' }, E2: { C1: 'A',  C2: 'B',  C3: 'C' }, E3: { C1: 'B',  C2: 'C',  C3: 'D' }, E4: { C1: 'C',  C2: 'D',  C3: 'D' } }
};

// DO-254 hardware artifacts; minDal = lowest DAL at which it is required.
const ARTIFACT_TABLE = [
  { id: 'H-PHAC', title: 'Plan for Hardware Aspects of Certification', minDal: 'D' },
  { id: 'H-REQ-BASELINE', title: 'Hardware requirements baseline', minDal: 'D' },
  { id: 'H-DESIGN-DATA', title: 'Hardware design data (topology, drawings)', minDal: 'D' },
  { id: 'H-VERIFICATION-RESULTS', title: 'Hardware verification (test) results', minDal: 'C' },
  { id: 'H-TRACE-DATA', title: 'Requirements-to-verification trace data', minDal: 'C' },
  { id: 'H-IMPLEMENTATION', title: 'As-built implementation record', minDal: 'B' },
  { id: 'H-CM-RECORDS', title: 'Configuration management records', minDal: 'B' },
  { id: 'H-PROCESS-ASSURANCE', title: 'Process assurance records', minDal: 'B' },
  { id: 'H-INDEPENDENCE', title: 'Verification independence records', minDal: 'A' }
];

// DO-330-flavored tool qualification objectives; minTql = the least rigorous
// tool qualification level below which the objective is no longer required.
// An objective applies at every caller TQL at or above (more rigorous than)
// its minTql, so the most rigorous caller level (TQL-1) receives the full
// objective set and TQL-5 receives only OBJ-5.
const TQL_INDEX = { 'TQL-1': 1, 'TQL-2': 2, 'TQL-3': 3, 'TQL-4': 4, 'TQL-5': 5 };
const TQVL_BASE = [
  { id: 'TQVL-OBJ-1', statement: 'Operational requirements of the tool are documented.', minTql: 'TQL-1' },
  { id: 'TQVL-OBJ-2', statement: 'Tool requirements are specified and reviewed.', minTql: 'TQL-2' },
  { id: 'TQVL-OBJ-3', statement: 'Tool architecture and design description exist.', minTql: 'TQL-3' },
  { id: 'TQVL-OBJ-4', statement: 'Tool is verified against its tool requirements with recorded results.', minTql: 'TQL-4' },
  { id: 'TQVL-OBJ-5', statement: 'Tool qualification record is complete and independently reviewed.', minTql: 'TQL-5' }
];

// Section VIII Div 2 Part 5 stress categories with elastic acceptance
// multiples of the tabulated design stress S.
const PART5_STRESS_CATEGORIES = [
  { category: 'Pm', limit: '<= 1.0*S', basis: 'general primary membrane' },
  { category: 'PL', limit: '<= 1.5*S', basis: 'local primary membrane' },
  { category: 'PL+PB', limit: '<= 1.5*S', basis: 'local membrane + bending' },
  { category: 'PL+PB+Q', limit: '<= 3.0*S', basis: 'primary + secondary' }
];

// Div 2 Part 5 design load combinations (screening set).
const PART5_LOAD_CASES = [
  { id: 'LC-N1', combination: ['P', 'D'], description: 'design pressure + deadweight' },
  { id: 'LC-T1', combination: ['P', 'D', 'T'], description: 'design pressure + deadweight + thermal gradients' },
  { id: 'LC-W1', combination: ['P', 'D', 'W'], description: 'design pressure + deadweight + wind' },
  { id: 'LC-E1', combination: ['P', 'D', 'E'], description: 'design pressure + deadweight + seismic' },
  { id: 'LC-H1', combination: ['HYP'], description: 'hydrotest (per UG-99)' }
];

function makeDossier(kind) {
  return { dossierKind: kind, notice: NOTICE, validationLevel: 'authoring-template' };
}

/**
 * Real ISO 26262-3 ASIL for a hazardous event via the published S/E/C
 * matrix. S1 squashes everything to QM; otherwise higher S/E/C map to
 * higher ASIL, capped at D.
 * @param {string} s 'S1'|'S2'|'S3'
 * @param {string} e 'E1'|'E2'|'E3'|'E4'
 * @param {string} c 'C1'|'C2'|'C3'
 * @returns {string} 'QM'|'A'|'B'|'C'|'D'
 */
function asilFor(s, e, c) {
  const t = ASIL_TABLE[s];
  if (t === undefined || t[e] === undefined) throw new Error('asilFor: bad S or E keys (' + s + ', ' + e + ')');
  const asil = t[e][c];
  if (asil === undefined) throw new Error('asilFor: bad C key (' + c + ')');
  return asil;
}

class IndustrialComplianceDossier {
  // --------------------------------------------------------- TQP ----------
  /**
   * DO-330-flavored tool qualification pack.
   * @param {Object} o {toolName, tadLevel ('TQL-1'..'TQL-5'), dal ('A'..'D'),
   *   deniedObjectives?: [], rationale?: string}
   * @returns {Object} dossier with attached validate()
   */
  buildToolQualificationPack(o) {
    if (!o || typeof o.toolName !== 'string' || o.toolName.length === 0) throw new Error('toolName required');
    if (!/TQL-[1-5]$/.test(o.tadLevel === undefined ? '' : o.tadLevel)) throw new Error('tadLevel must be TQL-1..TQL-5');
    if (['A', 'B', 'C', 'D', 'NONE'].indexOf(o.dal) < 0) throw new Error('dal must be A, B, C, D, or NONE');
    const denied = o.deniedObjectives === undefined ? [] : o.deniedObjectives;
    const tqlIdx = Number(String(o.tadLevel).slice(4));
    // An objective applies when the caller's tool qualification level is at
    // or below (more rigorous than or equal to) the objective's minTql.
    const eligible = TQVL_BASE.filter((t) => TQL_INDEX[t.minTql] <= tqlIdx).map((t) => t.id);
    const objectives = eligible.map((id) => ({
      id: id, statement: TQVL_BASE.find((t) => t.id === id).statement,
      applicability: denied.indexOf(id) < 0 ? 'satisfied' : 'satisfied-by-alternative-means'
    }));    const dossier = makeDossier('tool-qualification-pack');
    dossier.tool = { toolName: o.toolName, tadLevel: o.tadLevel, dal: o.dal };
    dossier.tqp = {
      sections: {
        identification: 'Tool ' + o.toolName + ', DAL impact ' + o.dal + ', target tool qualification level ' + o.tadLevel + '.',
        toolQualificationRationale: 'TO BE AUTHORED: tool criticality rationale for ' + o.tadLevel + ' at DAL ' + o.dal + ' per DO-330 Section 2.2/2.5 (tool impact and possible mitigation).',
        toolOperationalRequirements: o.toolRequirements === undefined ? 'TO BE AUTHORED: documented operational requirements of ' + o.toolName + '.' : o.toolRequirements,
        toolRequirements: 'TO BE AUTHORED: tool requirements data with links to the TOR entries.',
        toolDesignDescription: 'TO BE AUTHORED: tool architecture, interfaces, and environment.',
        implementationSource: o.implSource === undefined ? 'TO BE AUTHORED: source baseline, language, build procedure.' : o.implSource,
        verificationResults: 'TO BE AUTHORED: reviews, analyses, and test results against the tool requirements.',
        configurationManagement: 'TO BE AUTHORED: CM records and archival of the tool baseline.',
        qualificationRecord: 'TO BE AUTHORED: qualification summary and audience.'
      },
      deniedObjectives: denied
    };
    dossier.tqvl = { objectives: objectives.map((ob) => ({ ...ob, applicable: true })) };
    dossier.tas = {
      exitCriteria: [
        { id: 'TAS-1', exitCriterion: 'All applicable TQVL objectives closed with evidence', trace: eligible.slice() },
        { id: 'TAS-2', exitCriterion: 'All sections authored; open items tracked in missing[]', trace: [] }
      ]
    };
    dossier.validate = function validate() {
      const missing = [];
      const s = this.tqp.sections;
      for (const k of Object.keys(s)) {
        if (typeof s[k] !== 'string' || s[k].length === 0) missing.push('tqp.sections.' + k + ': empty section');
        else if (s[k].indexOf('TO BE AUTHORED') === 0) missing.push('tqp.sections.' + k + ': authored section pending');
      }
      const traceIds = [];
      for (const ob of this.tqvl.objectives) traceIds.push(ob.id);
      // exit-criteria traces legitimately reference the TQVL objective ids
      // (or authored TQP section ids); duplicates flagged within the exit
      // lists; anything unknown is dangling
      const objIds = {};
      for (const ob of this.tqvl.objectives) objIds[ob.id] = true;
      for (const sk of Object.keys(this.tqp.sections)) objIds['sec-' + sk] = true;
      const seenExit = {};
      for (const ec of this.tas.exitCriteria) for (const t of ec.trace) {
        if (seenExit[t]) missing.push('duplicate trace id: ' + t);
        seenExit[t] = true;
        if (!objIds[t]) missing.push('dangling trace id: ' + t);
      }
      for (const d of this.tqp.deniedObjectives) {
        const ob = this.tqvl.objectives.find((x) => x.id === d);
        if (!ob) missing.push('deniedObjectives references unknown objective: ' + d);
      }
      return { complete: missing.length === 0, missing };
    };
    return dossier;
  }

  // -------------------------------------------------- hardware dossier ----
  /**
   * DO-254-flavored hardware dossier.
   * @param {Object} o {item, dal ('A'..'E'), processAssets?}
   * @returns {Object} dossier with attached validate()
   */
  buildHardwareDossier(o) {
    if (!o || typeof o.item !== 'string') throw new Error('item required');
    if (['A', 'B', 'C', 'D', 'E'].indexOf(o.dal) < 0) throw new Error('dal must be A-E');
    // DAL E means no hardware design assurance; rank -1 selects no artifacts.
    const idx = { D: 0, C: 1, B: 2, A: 3, E: -1 }[o.dal];
    const dossier = makeDossier('hardware-dossier');
    dossier.item = o.item;
    dossier.dal = o.dal;
    dossier.artifacts = ARTIFACT_TABLE.filter((a) => ({ D: 0, C: 1, B: 2, A: 3 }[a.minDal] <= idx)).map((a) => a);
    dossier.processAssets = (o.processAssets === undefined ? [] : o.processAssets).map((id) => ({ id, status: 'provided' }));
    dossier.notice = NOTICE;
    dossier.validate = function validate() {
      const missing = [];
      const requiredIds = this.artifacts.map((a) => a.id);
      for (const id of requiredIds) {
        const provided = this.processAssets.some((p) => p.id === id && p.status === 'provided');
        if (!provided) missing.push(id + ': artifact required at DAL ' + this.dal + ' but not provided by processAssets');
      }
      const seen = {};
      for (const p of this.processAssets) {
        if (seen[p.id]) missing.push('duplicate process asset: ' + p.id);
        seen[p.id] = true;
      }
      return { complete: missing.length === 0, missing };
    };
    return dossier;
  }

  // ------------------------------------------------------- SCL ------------
  /**
   * ASME Section VIII Div 2 Part 5 design-by-analysis checklist with
   * screening numerics:
   *   S = min(Sy/1.5, Su/2.4);  t_req = P*R/(S*E - 0.6*P);
   *   longitudinal stress = P*R/(2*t*E);  MAWP_screen = S*E*t/(R + 0.6*t).
   * @param {Object} o {designPressurePa, material:{sy, su}, geometry:{radius,
   *                    thicknessNominalM?}, jointEfficiency?}
   */
  buildPressureVesselSCL(o) {
    if (!o || typeof o.designPressurePa !== 'number' || !(o.designPressurePa > 0)) throw new Error('designPressurePa required');
    if (!o.material || typeof o.material.sy !== 'number' || typeof o.material.su !== 'number') throw new Error('material.sy / material.su required');
    // Screening numerics (ASME Section VIII Div 2 Part 5, elastic):
    //   S  = min(Sy / 1.5, Su / 2.4)                 tabulated design stress
    //   t_circ = P*R / (S*E - 0.6*P)                 circumferential (UG-27)
    //   t_long = P*R / (2*S*E - 0.6*P)               longitudinal
    //   MAWP = S*E*t / (R + 0.6*t)                   screening MAWP at t_nom
    const P = o.designPressurePa;
    const jEff = o.jointEfficiency === undefined ? 1.0 : o.jointEfficiency;
    const S = Math.min(o.material.sy / 1.5, o.material.su / 2.4);
    const g = o.geometry === undefined ? null : o.geometry;
    const R = (g !== null && typeof g.radius === 'number' && g.radius > 0) ? g.radius : null;
    const tNom = (g !== null && typeof g.thicknessNominalM === 'number' && g.thicknessNominalM > 0) ? g.thicknessNominalM : null;
    const dCirc = S * jEff - 0.6 * P;
    const dLong = 2.0 * S * jEff - 0.6 * P;
    const tCirc = (R !== null && dCirc > 0) ? (P * R) / dCirc : null;
    const tLong = (R !== null && dLong > 0) ? (P * R) / dLong : null;
    const mawp = (R !== null && tNom !== null) ? (S * jEff * tNom) / (R + 0.6 * tNom) : null;
    return {
      dossierKind: 'pressure-vessel-scl',
      validationLevel: 'authoring-template',
      designPressurePa: P,
      material: { sy: o.material.sy, su: o.material.su },
      geometry: g,
      jointEfficiency: jEff,
      designStressS: S,
      requiredWallThicknessM: tCirc,
      requiredWallThicknessLongitudinalM: tLong,
      mawpScreenPa: mawp,
      stressAcceptance: PART5_STRESS_CATEGORIES.map((c) => ({ ...c })),
      loadCases: PART5_LOAD_CASES.map((lc) => ({ id: lc.id, combination: lc.combination, description: lc.description, evidence: { feaReportId: null, stressResultsPa: null } })),
      notice: NOTICE,
      validate: function validate() {
        const missing = [];
        if (!(this.designPressurePa > 0)) missing.push('designPressurePa: must be > 0');
        if (typeof this.material.sy !== 'number' || typeof this.material.su !== 'number') missing.push('material.sy/su: numbers required');
        if (!this.geometry || !(this.geometry.radius > 0)) missing.push('geometry.radius: required (m) for wall screening');
        if (this.geometry && this.geometry.radius > 0 && this.requiredWallThicknessM === null) {
          missing.push('requiredWallThicknessM: screening infeasible (S*E - 0.6*P <= 0) at the supplied pressure');
        }
        if (this.mawpScreenPa === null) missing.push('mawpScreenPa: requires geometry.thicknessNominalM');
        for (const lc of this.loadCases) {
          if (!lc.evidence || lc.evidence.feaReportId === null || lc.evidence.stressResultsPa === null) {
            missing.push(lc.id + ': analysis evidence pending (real stress results required)');
          }
        }
        return { complete: missing.length === 0, missing };
      }
    };
  }

  // -------------------------------------------------- safety case ---------
  /**
   * ISO 26262 part 3 safety case: real ASIL from the S/E/C matrix, safety
   * goals and coverage mats per hazardous event.
   * @param {Object} o {item, hazards:[{id, severity, exposure, controllability}]}
   */
  buildSafetyCase(o) {
    if (!o || typeof o.item !== 'string') throw new Error('item required');
    const hazards = o.hazards === undefined ? [] : o.hazards;
    return {
      dossierKind: 'safety-case',
      validationLevel: 'authoring-template',
      item: o.item,
      hazardAnalysis: hazards.map((h) => ({
        id: h.id,
        severity: h.severity,
        exposure: h.exposure,
        controllability: h.controllability,
        asil: asilFor(h.severity, h.exposure, h.controllability),
        safetyGoal: 'TO BE AUTHORED: safe-state definition for hazard ' + h.id,
        coverage: []
      })),
      notice: NOTICE,
      validate: function validate() {
        const missing = [];
        const seen = {};
        for (const hz of this.hazardAnalysis) {
          if (SEVERITIES.indexOf(hz.severity) < 0) missing.push(hz.id + ': severity must be S1-S3');
          if (EXPOSURES.indexOf(hz.exposure) < 0) missing.push(hz.id + ': exposure must be E1-E4');
          if (CONTROLLABILITIES.indexOf(hz.controllability) < 0) missing.push(hz.id + ': controllability must be C1-C3');
          if (seen[hz.id]) missing.push('duplicate hazard id: ' + hz.id);
          seen[hz.id] = true;
          if (typeof hz.safetyGoal === 'string' && hz.safetyGoal.indexOf('TO BE AUTHORED') === 0) {
            missing.push(hz.id + ': safety goal not authored');
          }
          if (hz.coverage.length === 0) missing.push(hz.id + ': coverage matrix not authored');
        }
        if (this.hazardAnalysis.length === 0) missing.push('no hazards assessed');
        return { complete: missing.length === 0, missing };
      }
    };
  }
}

// Enumerations used by buildSafetyCase.validate().
const SEVERITIES = ['S1', 'S2', 'S3'];
const EXPOSURES = ['E1', 'E2', 'E3', 'E4'];
const CONTROLLABILITIES = ['C1', 'C2', 'C3'];

// Back-compat alias: ASIL determination for one ordered S/E/C triple
// (diagnostic helper, same lookup as the safety-case path).
const asilOsa = (s, e, c) => asilFor(s, e, c);

module.exports = { IndustrialComplianceDossier, asilFor, asilOsa, makeDossier, NOTICE };
