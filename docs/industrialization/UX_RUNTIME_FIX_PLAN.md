# Runtime & Layout Fix Plan — 2026-12-12 review

Status: measured review on this checkout (HEAD `77a38bd`, **dirty worktree: 150 modified + 41 untracked paths**).
All results below were measured locally on Node v24.16.0 (`.nvmrc` pin) unless noted.
Maturity unchanged: experimental, not release-approved. This plan changes no certification or validation claim.

## 1. Measured baseline — what actually runs

| Gate                               | Command                                                                  | Result                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Full suite                         | `npm test` (Node 24)                                                     | **PASS — 2,415/2,415** assertions, worktree guard unchanged                                        |
| V&V (fast)                         | `OMNI_FAST_VV=1 node test/vv/run_vv.js`                                  | **PASS — 20/20** (NAFEMS_LE10, NASA_TMR deferred to full run)                                      |
| Electron UI smoke                  | `npm run test:ui`                                                        | **PASS** — shell, tabs, maturity IPC all render                                                    |
| Web workstation                    | `node test/test_workstation_web_server.js`                               | **PASS 9/9**; `GET /` and `/api/health` HTTP 200 on :3000                                          |
| Syntax / IPC / sinks / determinism | `check_syntax`, `check_ipc`, `check_renderer_sinks`, `check_determinism` | **PASS** — 842 files; 202 preload / 203 handlers; 16 reviewed sinks                                |
| Types / format / whitespace        | `tsc`, `format:check`, `git diff --check`                                | **PASS** — 0 diagnostics                                                                           |
| Lint                               | `npm run lint`                                                           | **0 errors, 759 warnings** (mostly `no-unused-vars` in `test/`)                                    |
| Layout abutment                    | `npx electron scripts/verify_layout_metrics.js`                          | **PASS** at 720×540 → 1920×1080 (abutment only — see §2)                                           |
| Packaging                          | `npm run pack -- --mac`                                                  | **PASS** — ad-hoc signed, **not notarized**                                                        |
| Dependency audit                   | `npm audit --audit-level=high`                                           | **FAIL (exit 1)** — 13 vulns: 1 critical (`cross-spawn`, electron-builder subtree), 2 high (`tar`) |
| Node default                       | `node -v` in a fresh shell                                               | **v20.20.2** — below `engines >=22.12.0`; must `nvm use` (24.16.0) first                           |
| Startup noise                      | Electron + web server boot                                               | `THREE_CJS_DEPRECATED` — `require("three")` removed in a future three                              |

Tool audit (`output/audit_every_tool_report.json`, 2026-11-28): overall pass, 0 failed IPC of 200/201 in web/Electron modes; residual warnings were `THREE.Texture: Unable to serialize Texture` and a file-chooser user-activation warning.

Documentation drift found: `docs/known_limitations.md:38` still reports the V&V runner as "15 diagnostics: 10 pass, 5 fail", which contradicts the measured 20/20 fast run and `remaining_r0_gaps.md` (22/22 full). One of them must be corrected from a fresh measured run (Phase 4).

## 2. Layout findings (measured, screenshots in `artifacts_audit/` — regenerate with `npx electron scripts/capture_ui_audit.js`)

Canvas share of window height (from `verify_layout_metrics.js` geometry): **76% @1920×1080, 71% @1440×900, 56% @1024×640, 43% @720×540**. Four stacked chrome rows precede the canvas (topbar 36px + ribbon 69px @1440, **93px @1024 and 121px @720 because the ribbon wraps mid-group**, workspace tab bar, studio mode bar).

1. **Too much chrome, wrong default content.** Left panel defaults to verbose Sample Catalog cards (paragraph + repeated experimental badges per card) instead of the model's Feature Tree. Right inspector is docked at every width (~260–320px), truncating selects and tab titles at 1024px (canvas ≈500px wide). Canvas subject is not framed on load: rocket renders small/far @1440, phone clipped by the HUD capsule @1024 — `resetCamera()` exists (`src/ui/viewport3d.js:1851`) but is not invoked on sample/studio load.
2. **Duplicated controls.** Ribbon Shaded/Wire/X-Ray/Stress/Clip/Measure/Iso/Fit (`src/index.html:769`) repeat in the floating HUD capsule (`data-hud-action`, `src/index.html:1601`), kept in sync by click-forwarding (`src/ui/app.js:11035`). Two places to look, one source of truth needed.
3. **Dead / misleading status.** "Render FPS: unavailable" (`src/index.html:1887`) has no `id` and no writer anywhere — permanently wrong. "Audit: checking" can sit indefinitely if the verify call is slow/missing (`src/ui/app.js:5523` returns silently when the API is absent). Legacy AI dock is `display:none` (`src/styles/shell.css:784`) yet its DOM, Ctrl+J shortcut, and toggle wiring remain (`src/ui/app.js:11076`) — a dead affordance.
4. **Too small.** Type floor is 10px (`--font-scale-xs`, `src/styles/tokens.css:76`), controls 28px (`--ctl-h`), topbar 36px total. Of 203 buttons, only 58 carry `aria-label` (rely on `title`, which is unreliable). `:focus-visible` styling does exist (`src/styles/main.css:650`) — keep it.
5. **Breakpoint sprawl.** 11 distinct widths (820–1620px) in `src/styles/shell.css` produce the ribbon wrap and abrupt sidebar collapse. Positive: the Ctrl+K command palette is genuinely good and should become the primary discovery path.
6. **Monolith risk.** `src/index.html` 3,463 lines (20 modals, 354 ids, 243 inline styles), `src/ui/app.js` 12,967 lines. Layout work must touch only shell regions and keep every id that tests reference.

## 3. Target layout ("canvas-first, one command row")

- **Topbar (40px):** brand · project name + save state · centered Ctrl+K search · theme · Experimental badge. Menus consolidated to File / Edit / View / Insert / Tools.
- **Ribbon (one 40px row, never wraps):** active-studio contextual group + overflow `»` menu. Scrolls horizontally instead of wrapping.
- **Center:** workspace tabs (middle-ellipsis + `title` tooltip), then the studio mode tabs become an overlay segmented control at the canvas top-left — deletes one 32px row.
- **Left (48px rail):** default panel = Feature Tree / active studio tree; Sample Catalog becomes a compact one-line-row panel tab. **Right inspector:** docked ≥1280px, overlay drawer below that; labels above controls, nothing truncates.
- **Bottom (28px status bar):** diagnostics toggle merged in; audit badge and FPS either live (real updater, 3s timeout → "Unavailable") or removed. Remove the dead AI dock DOM/shortcut (route OmniAI through the palette + an inspector tab) with contract tests updated.
- **HUD capsule is the single view-controls surface**; ribbon keeps only actions not in the capsule. All icon-only buttons get `aria-label` + visible tooltip.
- **Floors:** 12px primary / 11px secondary text, 32px controls, 40px top targets; persisted S/M/L UI-scale setting. **Tiers:** ≥1280 docked · 1024–1279 rail-only left + overlay right · <1024 both overlay sheets · min window stays 720×540.
- **Acceptance metrics:** canvas ≥65% of height @1024×640 and ≥55% @720×540; ≤2 chrome rows (≤80px) before canvas ≥1024px; no horizontal overflow/clipped control at 720/1024/1280/1440/1920; loaded subject framed within the central 10–90% of the canvas (screenshot check).

## 4. Phased implementation (each phase independently verifiable)

**Phase 0 — Freeze a reproducible baseline (½ day).** Decide the fate of the 191 dirty paths (commit in slices or stash) — nothing below is trustworthy until HEAD ≈ tree. `nvm use` documented; get hosted CI running on the branch (local-only so far; `gh` auth unavailable in this session). Gate: clean-tree `npm test` green.

**Phase 1 — Runtime hygiene (1–2 days).** Fix `npm audit --audit-level=high` via tested `overrides` (pattern already at `package.json:65` for minimatch/sprintf-js) or an electron-builder bump — **not** a blind `--force` downgrade (it would drop electron-builder 26→25); re-run pack + packaged `--test-ui` after. Remove the three CJS deprecation (ESM import on main/web paths). Delete/fix the dead FPS span, audit-badge timeout, and AI dock. Ratchet lint: fix warnings in `src/` first, add a CI warning budget so 759 can't silently grow. Gates: audit exit 0, `npm test`, `test:ui`, web 9/9, pack.

**Phase 2 — Canvas-first shell (3–5 days, the main work).** Token changes (`--topbar-h`, `--ctl-h`, type floors in `tokens.css`); single-row non-wrapping ribbon with overflow menu; mode tabs → canvas overlay; left default = tree with compact catalog rows; inspector overlay <1280px; consolidate the 11 breakpoints to the 4 tiers above in `shell.css`; aria-label sweep; persist panel open/closed state. Touch only layout regions of `index.html`/`app.js`; after each slice re-run `verify_layout_metrics.js` (extended: overflow + canvas-share assertions) and `capture_ui_audit.js` at all five sizes.

**Phase 3 — Framing & truthful status (1–2 days).** Call `resetCamera()` on workspace/sample/studio load (with the existing bounding-box guard), and assert framing in the capture audit (subject bbox inside canvas). Wire real FPS or drop the readout; audit badge resolves to intact/failure/unavailable within 3s.

**Phase 4 — Docs truth (½ day).** Rewrite the stale V&V paragraph in `docs/known_limitations.md:38` from the Phase 5 measured run (single checkpoint with date + command); note the layout tiers in `docs/known_limitations.md` if any sub-1024 behavior remains limited.

**Phase 5 — Full verification (1 day).** On Node 24.16.0, clean tree: `npm test` · `test:vv:fast` + full `test:vv` · `check:ipc`/`check:syntax`/`check:renderer-sinks`/`check_determinism` · `lint` · `tsc` · `format:check` · `npm audit --audit-level=high` · `pack --mac` + packaged `--test-ui` · web-server tests · layout metrics (5 sizes) · capture-audit screenshots eyeballed · re-run `audit_every_tool_electron.js` expecting 0 failed IPC. Update `docs/industrialization/status.md` with the measured checkpoint.

**Total:** ~7–10 dev-days. **Out of scope:** code signing/notarization, solver validation, project save/load and the other items already listed in `docs/known_limitations.md` — the app remains experimental throughout.

## Execution log — 2026-12-12 (Node v24.16.0, existing dirty worktree preserved; no commit made)

Executed under the constraint **no feature removed**: every control, modal, and studio present before this work remains present and reachable. Deviations from the draft above, in that light: the AI dock and FPS readout were repaired rather than removed, both ribbon and HUD control sets were kept, and the Sample Catalog remains the default left tab.

- **Phase 1a (dependencies):** `npm audit fix` cleared the critical `cross-spawn` and high `minimatch`; `overrides` added for `tar@^8.1.7` (high) and `@electron/asar@^4.3.4` (moves its glob to patched 14.0.9; verified by `pack --mac` + packaged `--test-ui`). `npm audit --audit-level=high` now exits 0. **Residual:** 8 moderate advisories, all `glob@7` via `rimraf@2` ← `temp` ← `electron-winstaller` (Windows installer build path only); no patched release exists within winstaller's ranges, and forcing `rimraf@6` would break `temp`'s callback API, so this chain was left intact.
- **Phase 1b (runtime truth):** `src/main/ipc/cad_ipc.js` no longer `require('three')` at boot — the rocket-mesh handler lazily `import('three')` (ESM); `THREE_CJS_DEPRECATED` no longer appears in Electron or web-server boot/audit logs (Node test harnesses still warn from their own sync fallback requires in `src/ui/*`). Status-bar FPS is now measured live via rAF (`#status-fps`, guarded so Node vm test harnesses with fake rAF exit cleanly — verified `test_coverage_branch_gap31.js` 67/67 and exits). The stenographer audit badge resolves to `Unavailable` when the verify API is missing or exceeds 3s instead of sitting on `checking`. The OmniAI dock is restored as an overlay drawer above the diagnostics console (`shell.css` `.stage .ai-copilot-panel`), toggled by its header button, Ctrl+J, or a new always-visible status-bar **OmniAI** button (`#btn-open-ai-dock`); verified open (240px) / close in Electron.
- **Phase 2 (layout):** tokens `--topbar-h/--toolbar-h: 40px`, `--ctl-h: 32px`, type floor 11px. The `.context-toolbar` override that forced wrapping (`shell.css:1277`) now keeps one 40px row with horizontal scrolling at every width. `.stage-mode-bar` is a canvas overlay pill (stage grid loses the mode row; all 7 mode tabs + solver progress + stats pill retained). Right inspector is a fixed overlay drawer at ≤1100px (stage keeps full width; toggle button unchanged). `scripts/verify_layout_metrics.js` extended for the overlay geometry plus single-row and canvas-share assertions. **Measured canvas height share:** 57.8% @720×540 (was 43%), 68.8% @1024×640 (was 56%), 77.8% @1440×900 (was 71%). Left sidebar behavior, Sample Catalog default, and all panel toggles unchanged.
- **Phase 3 (framing):** `switchStudio` frames the model after a fresh 3D render (`frameViewportToModel` → `resetCamera`, rAF-deferred, fully guarded). `resetCamera` now fits the bounding sphere (`size.length()/2`) at 80% of the limiting frustum dimension instead of `max(size)/2 × 2.6`. Capture-audit screenshots @1440 and @1024 confirm the rocket and phone subjects fit inside the canvas with margin.
- **Phase 4 (docs):** `docs/known_limitations.md` V&V block rewritten from the measured full run (22/22 pass; fast subset 20/20). This log and a 2026-12-12 checkpoint in `docs/industrialization/status.md` added.
- **Phase 5 (verification, all measured 2026-12-12):** `npm test` **2,415/2,415** exit 0 · full `test:vv` **22/22** · `test:ui` pass · `audit:ui` (every-tool) overall pass — Electron 208 IPC / 0 failed, web bridge 201 / 0 failed, 0 console errors · syntax 842/842 · IPC 202 preload / 203 handlers · sinks + determinism + claims gates PASS · `tsc` 0 · Prettier maintained clean · `git diff --check` clean · lint **0 errors, 759 warnings** (unchanged count) · `npm audit --audit-level=high` exit 0 · `pack --mac` exit 0 + packaged `--test-ui` pass · layout metrics 5 sizes PASS · capture-audit screenshots reviewed.

**Remaining open items (unchanged by this work):** the worktree was dirty before this execution (150 modified + 41 untracked paths, 52k insertions vs HEAD) and was deliberately not committed/stashed — Phase 0's clean-baseline decision still belongs to the repo owner. Hosted multi-OS CI, code signing/notarization, and the `rimraf`/`glob@7` moderate chain (above) remain open. Maturity remains experimental, not release-approved.
