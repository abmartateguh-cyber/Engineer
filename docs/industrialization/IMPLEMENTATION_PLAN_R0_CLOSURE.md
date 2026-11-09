# Implementation Plan — R0 Post-Review Closure (2026-11-09)

Objective: close the four findings from the 2026-11-09 full product review without
violating the R0 governance constraints in `PROJECT-CONTEXT.md` (all domains remain
experimental; no release/readiness upgrades; no new capability claims beyond evidence).

Execution team: 5 sub-agents in 3 phases. Every phase ends with named verification.
No agent performs git commits or pushes; the coordinator performs the single final
commit after all acceptance criteria pass.

## Team

| Agent | Role | Phase |
| ----- | ---- | ----- |
| A1 `docs-reconciler` | Governance wording + license-note corrections | A |
| A2 `wiring-auditor` | Wiring spec for 5 unwired modules (read-only) | A |
| A3 `claims-hygienist` | Claims-language sweep of banners/banners/docs | A |
| A4 `ipc-implementer` | Implement wiring per A2 spec | B |
| A5 `gate-verifier` | Full gate suite on the final worktree | C |

Runtime constraints for every agent:
- Repo: `/Users/yuta/Desktop/Engineering engine`. Node must be
  `PATH="$HOME/.nvm/versions/node/v24.16.0/bin:$PATH"` (local default is Node 20 and is not compliant).
- Do not commit, push, or modify files outside the assigned scope.
- Preserve the claims-evidence language rules: no "production ready", "certified",
  "standards compliant", or parity claims for calculations; honest "experimental
  / not validated" wording when describing behavior.
- Production code must not import from `test/`.

## Phase A — docs, audit, claims sweep (parallel; no code wiring)

1. **A1 docs-reconciler**
   - `docs/industrialization/readiness_scorecard.md`: reword the Overall "Status:
     Tier-1 Industrial Ready" row and any "Tier-1 Production Ready" phrasing into
     evidence-true working judgments (e.g., "Tier-1 industrialization campaign:
     internal gates green; not release-approved; R0 active"). Keep the measured
     numbers; add a sentence tying status to `status.md` supremacy and the R0 gate list.
   - `PROJECT-CONTEXT.md`: update the license fact — `package.json` now declares
     `Apache-2.0` and `LICENSE` is Apache-2.0; note the rights-holder/EULA question
     remains tracked via `docs/industrialization/EULA_DRAFT.md`.
   - Acceptance: grep for banned phrases in both files returns only allowed contexts;
     `node scripts/check_claims_language.js` exit 0.

2. **A2 wiring-auditor (read-only)**
   - For `src/core/hpc/outofcore_sparse_solver_v2.js`, `src/core/storage/wal_autosave.js`,
     `src/core/storage/command_history.js`, `src/core/materials/provenance_catalog_registry.js`,
     `src/core/compliance/industrial_compliance_dossier.js`: extract the public class/API,
     constructor deps, sync/async surface, and existing test expectations.
   - Compare against the established wiring pattern in `src/main/ipc/eda_ipc.js`
     (BSIM4 case) and `preload.js` both namespaces (`omniEngAPI` + `omnieng.<domain>`),
     including `src/main/ipc/define_handler.js` usage.
   - Deliverable: a written wiring spec (channel names `omni:<verb-noun>`, handler file,
     preload exposure list, suggested schema/validation notes) saved to
     `artifacts_audit/wiring_spec_r0_closure.md`.
   - Acceptance: spec lists, for each module, ≥1 exposed method with exact file/function
     insertion points; no edits outside that one spec file.

3. **A3 claims-hygienist**
   - Sweep tracked + untracked sources for over-claim banners: the known offender is the
     test banner in `test/test_tier1_industrial_qualification.js`
     ("Tier-1 Production Ready (Zero Mocks...)" console banner) — rewrite to
     "Tier-1 industrial qualification suite (experimental; internal gates only)"-style
     wording. Search others with the banned phrase list enforced by
     `scripts/check_claims_language.js` (run targeted greps for release-readiness
     phrases and readiness-status wording without quoting them here).
   - Acceptance: no banner/user-facing string claims release readiness;
     `node scripts/check_claims_language.js` exit 0.

## Phase B — wiring (after A2 spec exists)

4. **A4 ipc-implementer**
   - Implement A2's spec: register handlers in the matching IPC files using
     `define_handler`, expose methods in `preload.js` in both namespaces, keep the
     1:1 channel mapping that `scripts/check_ipc.js` enforces.
   - Add/extend one focused contract test per module under `test/`
     (follow `test/test_ws*.js` or `test_eda_*` style), asserting expose+register + one
     behavior call per module.
   - Acceptance: `node scripts/check_ipc.js` 0 unmapped; new tests pass;
     `npx eslint .` clean; `npx tsc --pretty false` clean.

## Phase C — verification & integration

5. **A5 gate-verifier**
   - Run and record (tail summaries) in order: `node scripts/check_ipc.js`,
     `node scripts/check_syntax.js`, `node scripts/check_claims_language.js`,
     `node scripts/check_renderer_sinks.js`, `npx eslint .`, `npx tsc --pretty false`,
     V&V `node test/vv/run_vv.js`, WS2–WS6 suites, WS6-adjacent compliance tests,
     the new wiring contract tests.
   - Deliverable: append a dated "2026-11-09 post-review closure" section to
     `docs/industrialization/status.md` with measured results only.
   - Acceptance: all gates exit 0; status.md updated truthfully.

6. **Coordinator (main agent)** — single commit of the review fixes, wiring, docs,
   and evidence updates using the mandated commit-message format. No push.

## Out of scope (recorded, not attempted)

- Hosted CI/platform results, signing/notarization, license sign-off, packaged-launch
  verification on macOS 12 — external/resource-gated, remain open in status.md.
- Any change to V&V tolerances, gold suite, or capability matrix rows.

## Rollback

All work is uncommitted; `git checkout -- <path>` / deleting untracked files restores
pre-plan state. The single commit lands only if Phase C acceptance is fully green.
