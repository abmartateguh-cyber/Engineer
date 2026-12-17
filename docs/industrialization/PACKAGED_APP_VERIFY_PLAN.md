# Packaged-App Verification Plan (Commander-run, R0)
Scope: close the last in-repo technical gate — packaged (asar) app launch verification.
Steps:
1. `npx electron-builder --dir --mac` (exit 0)
2. Inspect ASAR: 0 test/scripts entries; LSMinimumSystemVersion correct
3. Launch packaged binary with `--test-ui` (120 s budget); expect "UI smoke passed"
4. Record result in `docs/industrialization/status.md` (pass OR honest fail with cause)
5. Commit artifacts/evidence; no readiness claims beyond the measured result.
Non-goals: signing/notarization (no identity on host), hosted CI, license sign-off.
Fallback: if launch hangs on macOS 12 again, record cause + platform limit, do not mask.

## Measured local result — 2026-11-28

- `npm run pack -- --mac` completed with exit 0 and produced `dist/mac/OmniEng.app`.
- The bundle declares `LSMinimumSystemVersion=12.0.0`. Its ASAR contains 4,684 entries, includes
  the main, preload, and aerospace mission modules, and has no `test/` or `scripts/` entries.
- Launching `dist/mac/OmniEng.app/Contents/MacOS/OmniEng --test-ui` exited 0 and printed
  `UI smoke passed`.
- This records the local package and bounded UI smoke. The plan's commit step was not performed;
  signing, notarization, cold install/update/rollback, and domain-level renderer checks remain
  unverified. The packaged rocket renderer still reports and uses its illustrative fallback.
