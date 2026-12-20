# Packaging

CV Plus builds desktop installers for all three platforms with the same
distribution layout as Interview Assistant.

| Platform | Script | Artifact |
| --- | --- | --- |
| macOS 13+ (Intel + Apple Silicon) | `scripts/package_macos.sh` | `.dmg` + `.zip` |
| Windows 10/11 (x64) | `scripts/package_windows.ps1` | NSIS setup `.exe` |
| Ubuntu 22.04/24.04+ | `scripts/package_linux.sh` | `.deb` + `.tar.gz` |

Every script produces `dist/CVPlus-<version>-<os>-<arch>.*` and a
`dist/SHA256SUMS.txt`. See [../docs/desktop-packaging.md](../docs/desktop-packaging.md)
for architecture, environment variables, code signing, and the CI matrix
(`.github/workflows/desktop-release.yml`).
