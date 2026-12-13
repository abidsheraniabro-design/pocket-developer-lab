# Third-party notices

Pocket Developer Lab is MIT-licensed (see [LICENSE](LICENSE)). The Android APK
also bundles the components below. They keep their own licenses, and this file
records where they come from and what they require. The bootstrap is unpacked
into app-private storage on first launch; nothing is installed system-wide.

## Linux runtime bundled in the APK

| Component | Version | License | Notes |
| --- | --- | --- | --- |
| Ubuntu Base | 24.04.3 LTS (arm64) | Mixed free software licenses (GPL, LGPL, MIT, BSD, Apache-2.0, …) | Official root filesystem from `cdimage.ubuntu.com`. Individual packages keep their own copyright files under `/usr/share/doc/*/copyright` once installed. |
| PRoot | 5.1.107.104 (Termux build) | GPL-2.0 | Userspace `chroot`/`ptrace` emulation. Source: <https://github.com/termux/proot>. Requires `--link2symlink` on Android app storage, where hardlinks are not permitted. |
| PRoot loader | 5.1.107.104 | GPL-2.0 | `libexec/proot/loader`, part of the same PRoot build. |
| talloc | 2.4.x | LGPL-3.0-or-later | Runtime dependency of the PRoot build (`lib/libtalloc.so.2`). |
| libandroid-shmem | git (Termux) | BSD-3-Clause | Shared-memory shim used by PRoot (`lib/libandroid-shmem.so`). Source: <https://github.com/termux/libandroid-shmem>. |
| Node.js | 18.19.1 | MIT plus bundled third-party licenses | `node` and the `npm` 10.9.2 CLI. License text ships in `usr/share/doc/nodejs/` inside the rootfs after installation. |
| XZ for Java (`org.tukaani:xz`) | 1.9 | Public domain | Used only by the installer to stream-decompress `bootstrap.tar.xz`; not part of the extracted userland. |

The bootstrap tarball is `android/app/src/main/assets/linux/bootstrap.tar.xz`
(about 50 MB compressed, about 297 MB expanded) and contains no hardlinks, so
it extracts cleanly on Android app storage.

## Web application

| Component | License | Notes |
| --- | --- | --- |
| xterm.js | MIT | Vendored in `web/vendor/xterm.bundle.js`. |
| CodeMirror 6 | MIT | Bundled into `web/vendor/` by `web-src/`. |
| Markdown renderer | MIT | Local implementation in `web/chat-ui.js`. |

## Distribution notes

- If you redistribute the APK, keep this file and the licenses that the GPL
  components require. PRoot is GPL-2.0: the corresponding source is available
  at <https://github.com/termux/proot> and in the Termux packages repository.
- Ubuntu package licenses are available inside the installed runtime at
  `/usr/share/doc/<package>/copyright`.
- Node.js includes OpenSSL and other third-party code; see
  `usr/share/doc/nodejs/copyright` in the runtime.
- No Termux app, `com.termux` package, or root access is required or used.
