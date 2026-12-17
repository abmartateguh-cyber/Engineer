# Fix Implementation Plan — post-QC remediation

**Companion to:** `QC_REPORT_2026-11-20.md` · **Basis:** 10-agent independent review + live button audit + orchestrator re-verification, all evidence-measured on 2026-11-20.
**Rules honored:** this plan does **not** modify any code (QC constraint). It is the approved implementation path. No item requires reverting the overhaul; the two full-suite failures are repins of stale test contracts, not reverts.
**Priority key:** P0 = correctness/security of shipped numbers, do first · P1 = serious correctness/UX · P2 = hardening/hygiene. Effort: S < 1 h · M 1–4 h · L > 4 h.

---

## Batch 1 — P0: security & silent-corruption

### FIP-01 · Repin gap26 to the corrected vapor-feed contract (stale test) — P0 · S
- **Why:** `NaphtaliSandholmColumnSolver` now handles explicit vapor feeds (`state.Fvap` in residuals/RHS); ethanol/water q=0.5 converges (closure 4.3e-8). The old reject-pin (`feedVaporFraction:1 ⇒ not-converged`) tests a defect.
- **Change (test only):** `test/test_coverage_branch_gap26.js` — replace the vaporFeed expectation block with: `success === true`, `status === 'converged'`, energy balance reflects vapor-enthalpy path, and add a guard that `feedVaporFraction` inside [0,1] never throws; keep `kValueModel:'nope' ⇒ unavailable` and the `feedTemperatureK:100000 ⇒ unavailable` pins untouched.
- **Validate:** `node test/test_coverage_branch_gap26.js` → 41/41; full `npm test` → 2415/2415.

### FIP-02 · Repin gap31 to the fail-soft viewport contract (stale test) — P0 · S
- **Why:** `Viewport3D.init()` early-returns on `!this.canvas` (deliberate headless robustness). Update the test to pin *no-throw* and inert behavior instead of TypeError.
- **Change (test only):** `test/test_coverage_branch_gap31.js:1013` — assert constructing with a missing id does not throw and that `vp.canvas === null` (or `!vp.canvas`), and that `init()`-guarded methods are safe; optionally add a `console.error` expectation if wired.
- **Validate:** `node test/test_coverage_branch_gap31.js` → 67/67; full `npm test` green.

### FIP-03 · Web IPC origin hardening — P0 · M
- **File:** `src/main/workstation_web_server.js:191,312`
- **Change:** (a) reject `origin === 'null'` explicitly (do not skip the check — deny); (b) validate `Host` header against `127.0.0.1:<port>`/`localhost:<port>` on every route incl. `/api/session`; (c) require a fresh explicit POST to mint tokens (keep GET `/api/session` for UI handshake but bind the issued token to the validated Host+Origin pair) per the repo's existing threat model doc.
- **Validate:** extend `test/test_workstation_web_server.js` — POST with `Origin: null` must 403; `Host: evil.com` must 403; replay existing 199-channel smoke to confirm legit UI unaffected.

### FIP-04 · Static-file containment — P0 · S
- **File:** `src/main/workstation_web_server.js:157-170`
- **Change:** restrict the project-root fallback to an explicit allowlist (`docs/`, `vendor/`, specific files), skip any path segment beginning with `.` and any `node_modules/.git/dist/build/output` root; keep `src/` as primary source.
- **Validate:** new assertions: `/.git/config → 404`, `/../main.js → 404`, `/docs/industrialization/status.md → 200`.

### FIP-05 · Save/open path containment — P0 · M
- **File:** `src/main/ipc/system_ipc.js:1005,1050`
- **Change:** route renderer-supplied `filePath` through `IPCValidator.sanitizePath` + confine to the last dialog-granted directory or the managed `PROJECT_ROOT/projects` area; reject absolute paths outside it with `INVALID_INPUT` (schema-level `pattern` + handler-level `isPathInsideRoot` as `hpc_ipc.js` already does — copy that pattern).
- **Validate:** hostile-path unit probes (absolute-outside, `..`, symlink) → rejected; legitimate project save/open roundtrip unaffected.

### FIP-06 · RAW10 tail-pixel fix — P0 · S
- **File:** `src/core/eda/cmos_image_sensor_sim.js:360`
- **Change:** bound `i < flat.length` and keep per-pixel `?? 0` padding (matches RAW12's tail handling); emit the correct CSI-2 5-byte group for 1–3 remaining pixels.
- **Validate:** new unit: pixels 2401 and 2402 (and 2400 = 4k) round-trip through pack/parse with exact trailing values; add to `test_coverage_branch_gap31` camera packet section or a sensor test.

### FIP-07 · Fix Rao contour over-sweep — P0 · M
- **File:** `src/core/cad/rocket_cad_generator.js:374`
- **Change:** `const th = -Math.PI / 2 + (thnRad * i) / N_EXITARC;` (end at θn−90°), keeping monotonic z, then assert contour monotonicity.
- **Validate:** add e2e gate `test_e2e_rocket_creation.js`: area(z) strictly non-decreasing and dz ≥ 0 across throat→Bézier junction; existing Rt/Re/mass pins unchanged.

### FIP-08 · CEA entropy convergence instead of 700 K clamp — P0 · L
- **File:** `src/core/aerospace/nasa_cea_equilibrium.js:508`
- **Change:** remove `Math.min(Math.max(T,700),Tc)`; on entropy-match non-convergence flag `perf.exit.converged=false` + report last residual instead of inflating Isp; keep solver floor for iteration, not for the physics; recalibrate dependent gates (`ispVacS` bands → hydrolox≈441, methalox≈368-372, kerolox≈363; mdot/throat re-derive).
- **Validate:** `test_flight_spacecraft_launch_vehicle.js` updated pins; probe pair (methalox IspEq ∈ [365,375]); `test_e2e_rocket_creation.js` re-pinned Raptor-band flux gates still pass.

### FIP-09 · Bridge the physics rocket CAD to the renderer — P0 · M
- **Files:** `src/main/ipc/cad_ipc.js` (new `omni:build-rocket-cad` via `defineHandler`), `preload.js` (expose `buildRocketCad`), `src/ui/nasa_space_rocket_3d.js:29-40` (call bridge; keep Node path for tests), `index.html` (no change needed if bridge used).
- **Change:** serialize the generator's JSON part/metadata output over IPC; reject non-serializable (THREE) payloads at the boundary. Renderer keeps fallback **only** for IPC failure and labels it `isIllustrativeFallback:true` (no engineering-part metadata).
- **Validate:** packaged-app probe (`npm run pack --dir` + `--test-ui` script from PACKAGED_APP_VERIFY_PLAN) renders parts with computed telemetry; e2e extended to assert `window` bridge path.

### FIP-10 · STA falsy-OR defaults — P0 · S
- **File:** `src/core/eda/liberty_sta_signoff.js:85-90`
- **Change:** `Number.isFinite(spec.x) ? spec.x : <default>` for all six defaults (clockSkewNs, etc.).
- **Validate:** probe: `clockSkewNs:0` ⇒ required time = T−setup exactly; engine/retarget parity assertion added to `test_e2e_chip_creation.js`.

### FIP-11 · Hold-check min-arrival path — P0 · M
- **File:** `src/core/eda/liberty_sta_signoff.js:343-344,129-133`
- **Change:** per capture flop, hold-check against the **minimum** arrival among fanin nets (or min over all arrivals into D) rather than reusing the setup-critical path.
- **Validate:** chip-eda probe design must flip to `hold.passed=false, slack −0.0370 ns`; then fix/accept per spec and pin both polarities in the e2e.

### FIP-12 · Report off-page lead collisions — P0 · M
- **File:** `src/core/plant/pid_engine.js:8681,9627-9631,8641-8684`
- **Change:** after `routeLeadPath`, run `pathCollisions(rep.path, sheetObstacles, stubs)` and accumulate `leadCollisionCount` into the sheet routing report; include in QA scripts and both orthogonality claims.
- **Validate:** `test_pid_routing_orthogonality.js` extends to assert 0 lead collisions; `scripts/pid_qa.js` prints lead counts.

### FIP-13 · LNG mass/energy closure from real streams — P0 · L
- **Files:** `src/core/plant/lng/lng_ccpp_33mw_engine.js:400-570`, test:418-423
- **Change:** compute fuel-side and steam-side outs independently (combustion from composition + excess air; ORV/SCV duty and holdup; hotwell/DA splits), then close with `|in−out|/in ≤ tol`; keep `isConserved` as a genuine inequality flag; test asserts the tolerance against independently derived values + a negative probe (inject imbalance ⇒ isConserved=false).
- **Validate:** engine self-check + test negative path passes; numbers cross-checked against design basis.

### FIP-14 · LNG GTG/STG single-sourcing — P0 · M
- **Files:** `lng_ccpp_33mw_design_basis.json:107-118,174`, `lng_ccpp_33mw_engine.js:428-451`, `feed_compiler.js:71`
- **Change:** derive GTG/HRSG chain from `evaluateGasTurbineDriver` output; declare and apply the dispatch factor inside the solver call; single-source ST state (ASR, throttle, condenser duty) from `DriverSteamTurbine`; align EQUIPMENT_CATALOG `E-5001` duty.
- **Validate:** cross-file consistency test: 20.8 MWth appears everywhere (model/datasheet/catalog); GTG site power = solver × declared dispatch.

### FIP-15 · PSV-2001 coordination — P0 · S
- **Files:** `lng_ccpp_33mw_engine.js:754,1023` (or piping spec), test
- **Change:** set PSV-2001 ≤ protected line design (42.5 barg) or re-class the segment (≥55 barg); add assertion `setPressure × 1.10 ≤ lineDesignPressure` for every PSV in the test.
- **Validate:** test passes for all PSVs incl. negative probe if violated.

### FIP-16 · LNG dossier: kill the fake upgrade button — P0 · S
- **File:** `lng_ccpp_33mw_feed_compiler.js:1720,1800`
- **Change:** wire "Upgrade & Recalculate Engine" to the real engine over POST (web-bridge token already exists) or relabel the control to "capacity scale preview (browser-side)"; use design-basis LHV 49.27 in any local math.
- **Validate:** click in FEED package emits 46.19 % for unchanged inputs; or button text updated.

### FIP-17 · Override-key honesty (seawaterDeltaTC) — P0 · S
- **Files:** `lng_ccpp_33mw_engine.js:262`, test:363
- **Change:** alias/accept `seawaterDeltaTC`; reject unknown override keys with a diagnostic list; test asserts `blendedOutfallDeltaTC === 7.0`.
- **Validate:** sinon-free probe: override applied; unknown key returns error, not success.

### FIP-18 · Keyboard double-handles: undo/redo, Ctrl+K, arrows — P1 · M
- **Files:** `src/ui/app.js:7166-7187,10748-10756,11002-11004,11088-11091,11133,11139-11162`, `src/ui/viewport3d.js:866-890`, `src/ui/keymap_manager.js:24,285-345`
- **Change:** global convention: one owner per chord. (a) history block: `if (e.defaultPrevented) return;` and remove the direct Ctrl+Z/Y branch (keymap owns); (b) `ACTION_OPEN_COMMAND_PALETTE` toggles; (c) viewport3d skips pan for `e.code.startsWith('Arrow')` (app owns arrows). Add the convention to `docs/` short note.
- **Validate:** extend `test_ui_interaction_e2e.js` — one keypress ⇒ exactly one undo step; Ctrl+K toggles; arrows single-action; `test_phase5_ui_gizmos_buttons.js` still passes.

### FIP-19 · flowsheet silent catch — P1 · S
- **File:** `src/core/plant/process_flowsheet_solver.js:1127-1131,1142-1146`
- **Change:** record `s.enthalpyError`, push summary warnings, count excluded streams; include counts in the balance result; never silently drop.
- **Validate:** negative probe (bad stream) ⇒ warning present + excluded count 1; existing suites unchanged.

### FIP-20 · Unreachable physics CAD in camera generator (cooke-triplet) — P1 · S
- **File:** `src/core/cad/camera_cad_generator.js:583,334`
- **Change:** index the power-moving element by prescription metadata or `elements.length>=4` validation with clear error; add a cooke-triplet e2e case (preset currently untested).
- **Validate:** build all three presets + `buildThreeGroup` succeeds; no NaN in any mesh attribute (assert with Number.isFinite sweep).

### FIP-21 · VCM settling metric — P1 · S
- **File:** `src/core/optics/camera_lens_assembly_cad.js:1251-1252`
- **Change:** track last band entry (`settleFrom = tMs` on each exit; report `tMs − settleFrom` only when band hold until end); drop abs-on-abs (signed error).
- **Validate:** synthetic underdamped step: settling ≥ last-cross + verify with 2% vs 0.5% bands ordering.

### FIP-22 · Dark-current thermal law — P1 · S
- **File:** `src/core/eda/cmos_image_sensor_sim.js:155-162`
- **Change:** `Math.exp(q * (eg0/(2*T0) − eg/(2*T)) / K_B) · ((T/T0)^3 factor if module's model claims it)`; document chosen model; align with any published reference used.
- **Validate:** monotonic doubling temperature ≈ 6 K for silicon; regression band test −20…60 °C.

### FIP-23 · Rocket part-number recycling — P1 · S
- **File:** `src/ui/nasa_space_rocket_3d.js:154`
- **Change:** unique id per part (`AERO-ENG-${idx+1}`) when no custom meta; keep per-view component maps only where geometry actually is that component.
- **Validate:** e2e asserts unique part numbers across a full stack render.

### FIP-24 · Renderer bridge for silicon layout + STA scripts — P1 · S
- **File:** `src/index.html:3439-3440`
- **Change:** add `<script src="core/cad/silicon_layout_generator.js">` and `core/eda/liberty_sta_signoff.js` (order before studio UI particles).
- **Validate:** packaged mode: `window.SiliconLayoutGenerator` defined; GDSII path does not silently fall back (assert generation bytes differ from fallback path).

### FIP-25 · EDA options plumbing — P1 · S
- **Files:** `preload.js:31,383`, `src/main/ipc/eda_ipc.js:625`, `src/ui/eda_result_view.js:118-124`
- **Change:** forward `options` through preload + handler; honor skew-only retarget (don't early-return when period matches but skew set).
- **Validate:** e2e chip: select-driven clock period changes engine-side required time; skew-only retarget applies.

### FIP-26 · IAPWS Region 3 dispatch + Region-3 message — P1 · S
- **File:** `src/core/plant/iapws_if97.js:707-725`
- **Change:** dispatch T∈[623.15,863.15] & p≥p23(T) to implemented `region3Properties`; keep honest UNSUPPORTED only for genuinely uncovered edges; fix message.
- **Validate:** official IF97 Region-3 check point (500 K / 5 MPa) returns CoolProp-parity values through `calculateProperties`.

## Batch 3 — P2 minors (batched by file, one PR each)

- **FIP-27 (camera minors):** MIPI WC LSB-first (pack+parse together, `cmos_image_sensor_sim.js:380`); `forceConstantNPerA` from B·L (`camera_cad_generator.js:410`); CIS die metadata 5.6×4.2 mm + bond re-derivation (`:497-510`); thermal soak ΔT−20 + per-material CTE incl. thickness (`camera_lens_assembly_cad.js:1278`); wavelength iteration (`:639`); `opl` returned/documented (`:487`).
- **FIP-28 (EDA minors):** pending-gates coverage warning (`liberty_sta_signoff.js:261-303`); skew-convention alignment vs `mcmm_sta_engine.js:99-105`.
- **FIP-29 (P&ID minors):** 2-pt pipe dogleg (`pid_studio_ui.js:4072,4083`); delete cascade (`:4150-4165`); `CSS.escape` + tag validation (`:4323,3985,6486`); `verify_layout_metrics` docstring/guard (`scripts/verify_layout_metrics.js`); bridge-loop bucketing + segment-table growth guard (`pid_engine.js:1694,7694-7710`); `pid_qa.js` band filter + `M`-token parse (`scripts/pid_qa.js:321-334,60-63`).
- **FIP-30 (LNG minors):** ORV sizing forwards outlet conditions, single-source 1.24 MWth (`regas_vaporizers.js:78`, engine:385); stream numbering namespace (P&ID `SN-` or plant-wide); spec-doc regeneration from compiler (clearance/6.6 kV/MVA/heat-rates); V-1002 BOG accounting (stream 111 = 5,688.75 kg/h); NOx/CO labeled vendor-guarantee inputs or computed; showcase script `env` opt-in (`capture_lng_ccpp_33mw_showcase.js:17`); `‖ 15.0`/`‖ 4800` → `??` guards.
- **FIP-31 (CAE minors):** per-facet bbox (`viewport3d.js:2346-2350`); face-index fail-closed (`:2386-2389`); pressure input error surface (`:2620-2623`); contact cache `_pairsVersion` (`contact_fem_3d.js:1066`); HEX20 detJ throw (`element_hex20.js:244`); FVM convective wave-speed floor (`fvm_navier_stokes_3d.js:2451,2016`); `nodeCountOnFace` guard (`interactive_cad_to_fea.js:177`).
- **FIP-32 (UI minors):** button-wiring e2e upgraded to handler-context/fake-click assertions (`test_ui_interaction_e2e.js:296,313-317`); shader uniforms used or re-worded (`phenomena_shaders.js:51-57`); job monitor success `endJob` (`app.js:341-377`); ARC commit convention + constraint export (`sketcher_canvas_3d.js:217-224`); `playTransient` sync guard (`viewport3d.js:2093-2143`); robotics/HPC optional-chaining calls log when the capability is absent instead of silent no-op (`app.js:12370-12420`, `:6049`); derive `browser_ipc_bridge.js:369,544` method table from a shared module with a parity test; HUD→ribbon `data-ribbon-target` indirection gets a startup consistency check (renaming a ribbon id currently silently kills 8 HUD buttons, index.html:1011-1012); decide wire-or-de-expose for the 5 preload methods with no UI entry (`solveNasaRocket`, `runAerospaceCFD`, `calculateOrbitalTransfer`, `hpcExecuteLocalParallel`, `hpcPlanOutOfCore`) — fresh buttons in the existing studios or removal from the preload surface.
- **FIP-33 (numerics/CAD minors):** remove DBG blocks + `vIn` (`rigorous_distillation_column.js:618-679`); OCC Boolean fail-closed (`opencascade_kernel.js:657-668`); edge-blender degenerate-face sweep (`edge_blender.js:502-560`).
- **FIP-34 (IPC/security minors):** `test_industrial_e2e_stack.js` exit-code fix (`:60-72,844-851`); `omni:add-blob` ≤32 MB bound (`system_ipc.js:1874`); `minLength` enforcement or removal (`define_handler.js:141-158`); secret scanner: untracked files + camelCase + tightened skip (`check_secret_patterns.js:19-32`); single StenographerSupervisor (`system_ipc.js:35,630`); 15 no-type schemas typed; drop dead `withIpcMain` import (`workstation_web_server.js:24`); test banner count fix (9/9 → 10/10).
- **FIP-35 (rocket minors):** plume placement at exit z ± axes (`nasa_space_rocket_3d.js:604`); TPA axis fix (`rocket_cad_generator.js:1142`); Bartz per-propellant Cp/µ; camera framing + honest status string (`viewport3d.js:6164-6169`); jacket P from `jacketLife()` or labeled heuristic.
- **FIP-36 (tooling):** `scripts/audit_every_tool_electron.js` — runtime guard when `require('electron')` returns a string (error message: "run via `npx electron scripts/audit_every_tool_electron.js`"), `npm run audit:ui` alias, usage header, write artifact JSON to `output/` (grep showed the harness stores counts only in stdout).

## Batch 4 — P2 suspects (owner decision before any code change)

- **FIP-37 suspects register:** P&R O(n²) per-move cost cap; fmax magnitude sanity flag; pid_qa band strictness; ST exhaust moisture margin statement; pressure-BC winding orientation check; storytelling rails copy back to disclaimers (or wire stage solves); plant_ipc unit sniffing removal; OCC primitive recentering decision; edge-blender tolerance; jacket heuristics; GNC "exact SOC" relabel or exact projection.

---

## Execution order & validation gates

1. **Wave 1 (P0, ~2–3 days):** FIP-01…06 (S/M quick wins incl. both suite repins → full suite 2415/2415), then FIP-03/04/05 (security), FIP-07/08 (rocket physics), FIP-10/11 (STA), FIP-13…17 (LNG), FIP-09 (bridge), FIP-12 (P&ID), FIP-02b return-verify.
2. **Wave 2 (P1, ~2 days):** FIP-18…26.
3. **Wave 3 (P2, ~2 days):** FIP-27…36; owner decision meeting on FIP-37 register.
4. **Per-item validation:** each fix includes its specific repro→green command (above) **plus** the standing regression line:
   `npm run check:syntax && npm run check:ipc && npm run check:renderer-sinks && node test/test_coverage_main_ipc.js && npm test && npm run test:vv && npx electron scripts/audit_every_tool_electron.js`.
5. **Definition of done per item:** code + test updated together, no behavior flag lies, no claim outstrips evidence (governance rule), suite-level result identical to baseline except the intended fix.

## Risk register

- FIP-08 (CEA) changes headline documented numbers → coordinate doc regeneration in same PR.
- FIP-13/14 (LNG) change deliverable content → rerun showcase capture + regenerate dossier.
- FIP-18 (keymaps) centralizes chords → run full UI E2E + manual Escape-palette smoke.
- All: keep `plant/` preserve-zone semantics (no API renames) — fixes are behavior/precision-only.

## Execution log — 2026-12-14 (parallel workstreams, integrator-verified)

Executed on the dirty overhaul worktree (196 paths at start, 201 at checkpoint; no commit made) by 13 parallel agents in two waves plus integrator fixes, Node v24.16.0. Headline measured results: `npm test` **2418/2418**, `test:vv` **22/22**, `audit:ui` overall pass (206 web / 208 Electron IPC, 0 failed), syntax 842/842, IPC 203 preload / 204 handlers, sinks 45 scripts / 16 reviewed, Prettier clean, lint 0 errors / 758 warnings, `npm audit --audit-level=high` exit 0, `pack --mac` + packaged `--test-ui` pass. Full checkpoint in `docs/industrialization/status.md` (2026-12-14). Many items were already landed in the overhaul worktree when verified; those are marked *(verified)* and were pinned with tests rather than re-edited.

- **FIP-01/02** *(verified)* gap26/gap31 repins already honest (41/41, 67/67); integrator fixed gap26's uncleared 120 s timer linger.
- **FIP-03** Origin `null` denied + Host checking *(verified)*; token now bound to the checked Host+Origin pair (`SESSION_PAIR_DENIED` for unminted pairs).
- **FIP-04** Static allowlist/dotfile/realpath containment *(verified)*; raw-`..` rejection + denied roots (`node_modules|dist|build|output`) added.
- **FIP-05** Save/open confined to `projects/` + tmp + per-registration dialog-granted dirs; resolved path used; repo-root/`/etc/hosts`/symlink escapes rejected.
- **FIP-06** RAW10 tail *(verified)* round-trip pinned (2401/2402 px). **FIP-22** dark-current T₀ denominator *(verified)*; doubling ≈8.1 K at 300 K under the prescribed half-gap law (the “≈6 K” rule holds only cold — not forced).
- **FIP-07** Rao exit arc *(verified)*; upstream entrant-arc anchor fixed (z-regression −0.087 m → monotonic +2.0e-3 m min dz, all propellants).
- **FIP-08** CEA scan/bisection *(verified)* for converged cases (methalox 373.7 s, hydrolox 460.6 s, kerolox 357.5 s @ Pc100/ε40); residual false-convergence at ε=200 fixed — now `converged:false`, NaN exit velocity, residual reported (kerolox −1471 J/kg/K).
- **FIP-09/23** Rocket bridge *(verified)* under `generateRocketEngineMesh`; FIP-named `buildRocketCad` alias added (preload + `cad_ipc` + renderer preference + web bridge); fallback labelled illustrative with no engineering-part metadata *(verified)*; part numbers unique *(verified)*.
- **FIP-10** *(verified)* `Number.isFinite` defaults; skew-0 required time = T−setup. **FIP-11** hold on setup path partially pre-fixed; merged-fanin min-path selection + flop-hold skew fixed (probes flip +0.0175 → −0.0185 ns, +0.0122 → −0.1878 ns). **FIP-28** untimed gates now fail signoff with coverage record; MCMM-vs-signoff skew convention documented at both sites — **alignment left as owner decision**.
- **FIP-12** Lead-collision counting *(verified)*; orthogonality/QA now print lead counts (0 on fixtures).
- **FIP-13** Closure rebuilt falsifiable (fuel/flue/steam sides, negative probes at 1.9e-2…2.1e-1); integrator fixed default LNG sendout scaling to follow GTG output (was gross power → 9.09% residual on split change) and set closure tolerance 1e-4 justified by input rounding quanta (documented at call site). **FIP-14** GTG 30.52 MWe × declared dispatch 0.793 = 24.20 MWe single-sourced; ST ASR 4.03; one condenser duty (20.8 MWth) everywhere. **FIP-15** PSV accumulation ≤ class/line design for every PSV (compiler governs protected-segment design; holds cleared). **FIP-16** Dossier button relabelled honestly, design-basis LHV 49.27 (46.2% ≈ engine 46.19%). **FIP-17** `seawaterDeltaTC` honoured (7.0 °C pinned), unknown override keys rejected with diagnostics, `||`→`??` on legit-zero quantities.
- **FIP-18** Keymap single-owner guards fixed (undo/redo exactly one step, Ctrl+K toggles, arrows don't pan+orbit); live-event pins added. **FIP-19** Flowsheet enthalpy failures now recorded (`enthalpyError`, excluded-stream counts/warnings; `isConserved` false when streams excluded).
- **FIP-20** Cooke-triplet carriage fallback *(verified)*; all presets (2 exist) build finite. **FIP-21** VCM last-entry settling *(verified)* pinned. **FIP-24** Renderer script tags *(verified)* present; integrator added `gdsii_stream.js` (IIFE-wrapped after packaged launch caught a global-lexical `GdsLibrary` collision) before `silicon_layout_generator.js`. **FIP-25** Options plumbing *(verified)*; skew-only retarget parity fixed. **FIP-26** IAPWS Region 3 dispatch *(verified)* (500 K/5 MPa is Region 1; 700 K/35 MPa is Region 3 — pinned).
- **FIP-27** Camera minors *(verified)* (MIPI WC LSB-first, B·L force constant, CIS die 5.6×4.2 mm, thermal ΔT/per-material CTE, wavelength fail-closed, `opl` returned).
- **FIP-29** P&ID studio minors *(verified)* mostly; remaining raw selector interpolations now use `_cssEscapeTag`. **FIP-30** ORV single-source 1.24 MWth, V-1002 BOG accounted, NOx/CO labelled vendor guarantees *(verified)*; GSU single-sourcing fixed (specified 45 MVA/uk10% overrides auto-size 50/12.5%, auto-size kept as audit fields); H&MB/P&ID stream numbers namespaced (`HMB-`/`SN-`, intersection 0); heat-rate literals aligned (7793.5).
- **FIP-31** CAE minors: facet bbox/raycast/pressure *(verified)*; contact Schur pair-content-hash invalidation, HEX20 NaN-Jacobian + stress-path fail-closed, `nodeCountOnFace` integer guard, winding-degenerate warning fixed. **FIP-32** Job-monitor capability warnings, `playTransient` re-entrancy guard, dead shader uniforms removed (quantities kept in `userData`), ARC convention documented + constraint-graph export verified, bridge parity pin added (sets identical), HUD targets hard-gated in E2E; the 5 formerly UI-unreachable preload methods are wired via Industrial Capability Probe buttons *(verified)*.
- **FIP-33** OCC cut/common fail-closed with typed `UNSUPPORTED_BOOLEAN_OPERAND` (fuse *(verified)* upgraded); primitive placement conventions documented, defaults preserved (corner/base-center by design, uniform explicit `center`); edge-blend degenerate/duplicate sweep + manifold audit added (sequential-blend edge retargeting remains, now surfaced via `manifoldAudit.isValid=false`).
- **FIP-34** Exit-code *(verified)*, `minLength` *(verified)*, add-blob 32 MiB bound *(verified)*, secret scanner camelCase+untracked completed, single StenographerSupervisor *(verified)*, no-type schemas typed except two genuinely polymorphic CAD payloads (left untyped, listed), dead import *(verified)* gone, test banner corrected to 11/11. **FIP-35** Bartz: no sourced per-propellant gas table exists — defaults labelled `assumed-typical`, CEA `mwGas`→cp derivation added and wired at both production call sites (µ/Pr remain assumed-labelled); jacket heuristics *(verified)* labelled; plume/TPA *(verified)*.
- **FIP-36** *(verified)* audit guard/header/`audit:ui` alias. **FIP-37 subset**: storytelling rails disclaimer-accurate (all stages `phenomenaActive:false`); GNC glide projector is a true SOC projection *(verified)*, feasibility/optimality decoupled additively (`converged` rename would break `controls_ipc` — left); plant IPC magnitude sniffing removed (bare T/P are SI: 150 K/500 Pa probe); placement cost guard ≤1,000 cells/10,000 nets with IPC admission aligned; ST moisture margin disclosed (12.0% vs 12.0% limit, margin 0.0 at published precision; unrounded 11.9947% requires a driver change); fmax synthetic framing *(verified)* present.

**Left for owner decision / follow-up:** MCMM-vs-signoff skew-convention alignment; sequential edge-blend retargeting; Bartz µ/Pr per-propellant data sourcing (callers still assumed-labelled); `DriverSteamTurbine` unrounded-moisture exposure; bare legacy T/P alias policy (SI pass-through shipped, fail-closed alternative); GSU auto-size audit fields vs specified rating in spec-doc wording; clean-tree commit decision, hosted multi-OS CI, signing/notarization (pre-existing R0 gates).

## Execution log — 2026-12-17 (follow-up wave: owner-decision items resolved + MCP expansion)

Executed on a committed clean baseline (the 2026-12-14 verified worktree was committed as the
baseline in eight topical slices before this wave, so every change below is diffable against
`e2f5b4e`), Node v24.16.0. All items below were measured; the full gauntlet results are in the
2026-12-17 checkpoint of `docs/industrialization/status.md`.

- **MCMM-vs-signoff skew convention (decision taken):** aligned MCMM to the signoff convention —
  positive launch→capture skew RELIEVES setup (`required = T + skew − tSetup`) and PENALIZES hold.
  MCMM was the lone outlier (`static_timing_analysis.js` already matched signoff). Convention
  comments and the studio label updated; no API changes. Hand-derived corner numbers repinned in
  `test_coverage_branch_gap27.js` (92/92) plus a cross-engine parity probe (identical required
  times and identical slack deltas for a skew step in both engines). `test_e2e_chip_creation.js`
  8/8 with measured values unchanged.
- **Sequential edge-blend retargeting (FIP-33 remainder):** `EdgeBlender.blendEdges` now resolves
  every target against the ORIGINAL edge list up front and detects edges whose endpoints coincide
  (1e-4 surgery tolerance) with a corner already blended in the same batch. Corner-blend patches
  are not implemented, so such blends are SKIPPED with a typed report
  (`blendBatch.outcomes[].status='skipped-shared-corner'` + reason) and the returned solid carries
  `blendBatch` (requested/blended/skippedSharedCorner/outcomes + final `manifoldAudit`) — replacing
  the previous silent T-junction output. Evidence: box probe, shared-corner pair `[0,1]` was 18
  faces / 7 boundary edges / `isValid:false`, now 12 faces / 0 boundary / `isValid:true`; disjoint
  `[0,4]`, duplicate `[0,0]`, and missing-index batches all blend/skip honestly with `isValid:true`.
  Regression pins added to `test_coverage_branch_gap34.js` (20/20); gap2/gap7/gap16/gap23/gap32
  blender pins unchanged and passing. Null-solid fails closed (TypeError) as before.
- **`DriverSteamTurbine` unrounded moisture (exposed):** `exhaustQuality.moisturePercentageUnrounded`
  (11.994689…%) added alongside the unchanged 1dp published field; the LNG engine computes
  `api612MoistureMarginPct` from the unrounded value (0.0053 pp at 4dp, 1dp fallback documented at
  the call site) and exposes `stgExhaustMoistureUnroundedPct`. Pins derived from measured output in
  `test_lng_ccpp_33mw_plant.js` (19/19) and a driver unit pin. FEED model JSON + dossier
  regenerated; artifact diff is exactly the four moisture fields plus the GSU wording below.
- **Bare legacy T/P alias policy (decision taken):** SI pass-through KEPT (bare `T`/`P` on
  `omni:solve-vlle-flash` are kelvin/pascal; magnitude sniffing stays removed). Fail-closed applies
  to invalid input: present-but-non-finite T/P now return a distinct `INVALID_INPUT` structured
  error (previously conflated with `unavailable`; no caller depended on the old shape). Six
  rejection probes (NaN/±Infinity/string/null) + the 150 K/500 Pa SI pin live in
  `test_coverage_100_pid_plant.js` (29/29); `toStrictFiniteNumber` hoisted to module scope.
- **GSU spec-doc wording (FIP-30 wording closure):** compiler markdown executive table and §7, the
  HTML §5 note, and the regenerated dossier state that the specified **45 MVA ONAN (uk 10%)**
  rating governs the design and the IEC 60909 study, and label the generic auto-sizer figures
  (50/66.5 MVA, uk 12.5%) audit-only context, not the design basis. Pinned by the new
  `test/test_lng_gsu_spec_wording.js` (2/2), registered in the root suite's standalone list.
- **Bartz µ/Pr sourcing (researched; implementation deferred):** per-propellant gas viscosity and
  Prandtl data paths now have citable public sources — NASA RP-1311 Pt.II App. E Table E.2
  species transport coefficients + Pt.I §5.2.1 Wilke mixture rule (NTRS 19960044559 /
  19950013764, GOV_PUBLIC_USE_PERMITTED) and the simpler NASA SP-125 eqs. (4-15)/(4-16) fallback
  (NTRS 19710019929; cross-check shows the SP-125 power law underestimates dissociated hydrolox
  product µ by ~2×, so Tier-1 Table E.2 is the recommended path with ±10 % µ / ±15 % Pr-frozen
  declared tolerances and TR R-132 pure-species anchors). NOT implemented in this wave: the
  `assumed-typical` labels stay, and the labels' "no citable source is known" implication is
  superseded by this record. Implementation remains open follow-up work.
- **MCP expansion (experimental):** `bin/omnieng-mcp.js` now serves read-only resources
  (`omnieng://capabilities` + five checkout docs: status, limitations, capability matrix, MCP doc,
  project context; 2 MiB per-file cap, typed `-32602` errors) and per-tool MCP annotations derived
  from the gate classification. The mutating gate was audited against the handlers and five
  side-effecting channels were moved behind the approval gate (`hpc:generate-openfoam-case`,
  `hpc:generate-calculix-case` — `writeToDisk` file writes; `omni:cancel-compute-job` — queue
  state; `omni:stenographer-query`/`-evaluate-proposal` — proposal ledger state), and
  `omni:open-project` is now `destructiveHint: true` (replaces the active archive/session).
  `docs/mcp.md` documents the annotations as an additive extension on the negotiated
  `2024-11-05` protocol (hint surface only; the gate is the enforcement). `test_mcp_server.js`
  12/12 (all six resources read, gate negatives on case-generation and job-cancellation).
- **Verification gauntlet (this wave, all measured):** root `npm test` **2,438/2,438 exit 0**
  (worktree guard 4,371 paths unchanged during the run); `test:vv` **22/22** and fast **20/20**;
  `audit:ui` overall pass (web bridge 210 / Electron preload 214 IPC calls, 0 failed, 0 console
  errors — one non-fatal handler error observed and recorded: `omni:design-spaceship-vehicle`
  "An object could not be cloned" during the headless probe); layout metrics PASS at all five
  resolutions; `pack --mac` exit 0 and packaged `--test-ui` "UI smoke passed"; syntax 850/850;
  IPC 210 exposed / 211 registrations; renderer sinks, determinism, secret scan, and
  `git diff --check` PASS; lint 0 errors / 779 warnings; `tsc` 0 diagnostics; dependency audit
  exit 0 (moderate-only chains unchanged). `format:check` reports the same five pre-existing
  warnings as HEAD (files untouched by this wave); the wave's changed files are prettier-clean.

**Remaining open after this wave:** Bartz µ/Pr Tier-1 implementation (RP-1311 Table E.2 path,
researched above); hosted multi-OS CI evidence; code signing/notarization; the moderate
`glob@7`/`electron-builder` advisory chains; `omni:design-spaceship-vehicle` headless-clone probe
error (non-fatal, needs a typed payload fix or probe exclusion); corner-blend patches for edges
meeting at a blended corner (skipped honestly, not implemented).

## Annex — evidence pointers

- Full-suite failures repro & HEAD baselines: `/tmp/qe_full_test.log`, `/tmp/ee_head` (read-only `git archive HEAD` snapshot), gap26 41/41@HEAD vs 40/41@WT; gap31 66/67@WT (missing-canvas) vs 66/67@HEAD (SBOM-only fail, fixed by overhaul).
- Agent probe scripts + measured values are recorded in the QC session scratchpad (`qc/agent-*.md` files: cam-optics, chip-eda, lng-ccpp, cae-bridge, ui-buttons, ipc-security, numerics-plant, rocket-aero, pid-plant).
- Live button audit: `/tmp/qe_button_audit.log` — boot JSON (261 buttons/20 modals/39 probes/194 API keys; 192/193 IPC calls; 0 failed) for web + electron modes, exit 0.
