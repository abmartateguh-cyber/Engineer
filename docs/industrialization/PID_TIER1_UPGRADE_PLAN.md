# P&ID Engine Tier-1 Upgrade Plan — "Perfect Engine, Perfect Product"

Status: PROGRAMMATIC GATES PASSED; MANUAL VISUAL/PRINT ACCEPTANCE OPEN
Date: 2026-11-28 (latest measured local checkpoint; original gap analysis below is dated 2026-11-09)
Owner: engineering
Target: ISA-5.1 / ISA-5.4 / ISO 10628 / ISO 14617 conformant drawing output, tier-1 product quality

## Current checkpoint — 2026-11-28

The local structural and programmatic checks passed: `pid_qa.js`, `pid_placement_qa.js`,
P&ID routing/engine tests, the Tier-1 studio UI suite (89/89), and XML parsing for the generated
LNG sheets. The measured routing run reported 86 attached lines, 33 bridge loops, 186 secondary
paths, and 1,152 orthogonal segments with zero unbridged collisions. These checks do not establish
ISA/ISO conformity or final drawing acceptance. Manual visual/print review and independent
engineering review are still open; the 2026-11-09 gap table below remains historical evidence,
not a current measured gap assessment.

---

## 1. Gap analysis (measured, from the 2026-11-09 session)

| Gap | Evidence today | First-tier requirement |
| --- | --- | --- |
| Symbol fidelity (G1) | Ad-hoc geometry: compressor = circle+square; exchanger = circle+2 lines; bubbles missing ISA divider in some paths | ISA-5.1 valve/actuator shapes; ISO 14617 equipment (drums, columns w/ trays, TEMA exchangers); divider bubbles everywhere |
| Signal families (G2) | Dash patterns picked by `loopStyle` (feedback/cascade/ratio only); no explicit family per ISA (electric, pneumatic, data-link, mechanical) | Every signal segment labelled by family + correct ISA glyph: electric = uniform dashed, pneumatic = double-tick, data-link = circled |
| Routing (G3) | Lane stagger at render time keyed on start-y only; no obstacle avoidance; valves can sit one lane off | Channel-based router: 4 mm min spacing, no line-through-symbol, no duplicate corridors, grid snapped |
| Placement (G4) | Fixed column bands; labels can still overlap on dense sheets | Placement solver: symbol bounding boxes + label boxes reserved in an occupancy grid |
| Connectivity honesty (G5) | `nozzleId` free-form; some lines reference non-existent nozzles | Validation error on any line whose nozzle lacks a matching equipment nozzle (config-time) |
| Cross-sheet continuity (G6) | Single-sheet only | Off-page connectors with matched IDs; multi-sheet layout plan |
| Title block (G7) | Legacy block, missing revision history per ISO 7200 | Title block w/ revision table (rev, date, author, approver), drawing number, sheet x-of-y |

Legend and notes blocks exist and stay.

## 2. Workstreams

| WS | Scope | Files | Acceptance gate |
| --- | --- | --- | --- |
| WS-A | ISA-5.1 symbol library: valves (gate, globe, ball, butterfly, check, PSV w/ spring, angle), actuators (diaphragm FC/FO, piston, motor, solenoid, lever), equipment (V, E, C, P, T per ISO 14617) | `src/core/plant/isa51_symbols.js` (new), `pid_engine.js` consumers | Golden-symbol unit test: pixel-bbox containment + stroke monochrome assert |
| WS-B | Placement solver: occupancy grid (5 mm cells), label reservation, area banding, anti-overlap | `pid_engine.js` `computeLayout` | geometry QA: zero symbol/label overlaps on all 12 templates |
| WS-C | Channel router: H/V channels at fixed lanes (4 mm), obstacle map from occupancy grid, A* within channel graph, junction dots at T-branches only | `pid_engine.js` `routeLine`, `renderLines` | geometry QA: 0 overlaps, 0 non-orthogonal segments, all endpoints touch nozzles |
| WS-D | Line tags & annotation: `SIZE-CLASS-SERVICE-SEQ` parsing, callout flags, spec-break diamonds | `pid_engine.js` | every line has tag + arrow + service label; parsing round-trips |
| WS-E | Signal typology registry: explicit families rendered per ISA-5.1 Fig. set (electric, pneumatic, data-link, mechanical) | `isa51_symbols.js` + renderer | QA: only whitelisted glyphs appear; monochrome |
| WS-F | Multi-sheet: off-page connector registry (ID -> sheet), sheet index block, cross-sheet refs | `pid_engine.js` | 12 sheets emitted for LNG/full plant, all connector IDs matched |
| WS-G | QA gauntlet: geometry (no overlap, all endpoints on nozzles), balance checks, reference benchmark sheets | `scripts/pid_qa.js` (new) | `node scripts/pid_qa.js` exit 0 |
| WS-H | In-app studio wiring: P&ID studio reveals per-sheet view + zoom + pan, export SVG/PNG per sheet | `src/ui/*` | manual launch + e2e click-through |

## 3. Execution order (dependency-ordered)

| Phase | WS | Deliverable | Gate |
| --- | --- | --- | --- |
| P1 | A | Symbol library + golden test | golden-symbol unit test exit 0 |
| P2 | C (router) | Channel router + occupancy grid | geometry QA exit 0 on 12 templates |
| P3 | B + D | Placement + annotation | geometry QA + label overlap 0 |
| P4 | E | Signal families | glyph whitelist clean |
| P5 | F | Multi-sheet + off-page | connector IDs all matched |
| P6 | G + H | QA gauntlet + studio wiring | full regression suite |

Est: P1-P2 ~2 sessions; P3-P4 ~1 session; P5-P6 ~1 session.

## 4. Non-negotiable invariants

1. Deterministic output: same config -> byte-identical SVG (no Date.now/random in render).
2. Monochrome symbol strokes (`#1a1a1a`) — annotations may use dark grays only.
3. All geometry on a 1 mm grid; min spacing 4 mm between parallel runs.
4. Every line endpoint must touch a nozzle, a valve, an off-page connector, or another line (never empty space).
5. Claims gate keeps enforcing honest language (ISA-style drawing is not a validated engineering deliverable).

## 5. Out of scope (recorded)

- SmartPlant/AVEVA format export (proprietary).
- Licensed catalog data (MMPDS/TEMA) — cited only.
- 3D topology generation.

## 6. Verification commands (final gate)

```
node scripts/pid_qa.js                       # new geometry gauntlet
node test/test_pid_engine.js                 # golden symbols
node scripts/check_ipc.js                    # IPC surface unchanged
npx eslint src/core/plant/pid_engine.js src/core/plant/isa51_symbols.js
```
