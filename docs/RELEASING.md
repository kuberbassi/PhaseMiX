# Releasing PhaseMiX

Releases are fully automatic (`.github/workflows/release.yml`).

1. Push to `main` (docs, `*.md`, `site/**` changes are ignored; commits containing `[skip ci]` / `chore(release)` are skipped).
2. `prepare` computes the next version: highest `vX.Y.Z` tag + 1 patch (`scripts/release/next-version.mjs`). Skipped if HEAD is already tagged.
3. `build-windows` stamps the version (`scripts/release/set-version.mjs`: `frontend/package.json` + lock, `src-tauri/Cargo.toml` + `Cargo.lock`, `tauri.conf.json`), builds the per-user NSIS installer and names it `PhaseMiX-X.Y.Z-windows-x64-setup.exe`.
4. `release` (only if every build is green) writes `checksums-sha256.txt`, creates tag + GitHub Release, then commits the stamped version files to `main` as `chore(release): vX.Y.Z [skip ci]`.

PhaseMiX is a Windows-only desktop app: there is no Android/mobile build.

## Force minor / major
Actions → Release → Run workflow → choose `bump` = `minor` or `major`.

## Secrets
None required (uses `GITHUB_TOKEN`). The installer is unsigned. If `main` is branch-protected, allow `github-actions[bot]` to push, or the version commit-back step fails (the release itself is already published).

## Auto-update
The app checks `releases/latest` 10 s after start and every 6 h (setting `auto_update`, default on), picks the `*-windows-x64-setup.exe` asset, verifies the GitHub SHA-256 digest and runs it silently (`/S /UPDATE /R`, per-user so no UAC). Manual "Check for Updates" installs immediately when `auto_update` is on. Launch-at-login (`--autostart`, hidden to tray; `--tray` still accepted) is enabled on first run and by the installer unless opted out via `%APPDATA%\PhaseMiX\.no_autostart`, and toggled in settings/tray.


## Ed25519 Checksum Signing Public Key
Releases automatically sign `checksums-sha256.txt` → `checksums-sha256.txt.sig` using the repository's `UPDATE_SIGNING_PRIVATE_KEY` secret. Verify with:
```sh
node scripts/release/sign-checksums.mjs --verify checksums-sha256.txt checksums-sha256.txt.sig MCowBQYDK2VwAyEAGI/op3NKQfkEg1sFjPapiiCL0VzhQuSKVcGfKz1uqY4=
```
