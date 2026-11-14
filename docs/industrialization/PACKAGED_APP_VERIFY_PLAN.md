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
