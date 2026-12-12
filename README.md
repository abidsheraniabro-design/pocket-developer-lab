# Pocket Developer Lab

An AI-powered development laboratory for Android — projects, four collaborating agents, code editing, builds and deployment, designed to run on free infrastructure.

**Status: Milestone 01 — real build pipeline + installable shell.** This repository does not pretend to be finished. The editor, agents and deployment studio are being built phase by phase, and every shipped button does something real.

## What works today

- **Real signed APK** — GitHub Actions compiles the Android shell with Gradle, signs it with a release keystore, verifies the signature with `apksigner`, and publishes it to the [`apk-latest` release](https://github.com/abidsheraniabro-design/pocket-developer-lab/releases/tag/apk-latest).
- **Installable PWA** — the same interface is deployed to GitHub Pages and works offline via a service worker.
- **Offline Android shell** — the web app is bundled inside the APK and served from a virtual `https://app.local` origin; no network is required for the interface.
- **Live pipeline card** — the home screen reads the latest workflow run from the public GitHub API and shows build number, status and age.
- **Local project list** — create, inspect, filter and delete projects stored on the device.
- **Agent roster** — Architect, Developer, Debugger and Tester are modelled with per-agent provider and model assignments. Chat unlocks in Phase 3.
- **Tool roadmap** — APK Builder links to the real workflow; unbuilt tools are clearly labelled with their phase instead of showing fake progress.

## Download

| Artifact | Link |
| --- | --- |
| Signed release APK | https://github.com/abidsheraniabro-design/pocket-developer-lab/releases/download/apk-latest/pocket-dev-lab-release.apk |
| Web app (PWA) | https://abidsheraniabro-design.github.io/pocket-developer-lab/ |
| Build runs | https://github.com/abidsheraniabro-design/pocket-developer-lab/actions |

Android 7.0 (API 24) or newer. The release APK updates over previous installs because the signing key stays the same.

## Why this architecture (free-only)

| Need | Choice | Cost |
| --- | --- | --- |
| App distribution | APK attached to a GitHub Release | $0 |
| Native build | GitHub Actions on a public repo | $0 |
| Hosting | GitHub Pages | $0 |
| Signing | Locally generated keystore, stored as Actions secrets | $0 |
| Backend | None. Provider keys stay on the device | $0 |
| AI | Bring your own key (free tiers where available) | $0 to start |

Google Sign-In, payment gateways and hosted build workers are intentionally **not** faked. They require accounts and merchant credentials; they arrive only when real credentials can be configured.

## Repository layout

```
web/                     PWA (vanilla HTML/CSS/JS, no CDN)
  index.html             App shell and five-tab interface
  styles.css             Premium dark UI
  app.js                 Navigation, projects, pipeline status
  sw.js                  Offline cache
  manifest.webmanifest   Install metadata
  icons/                 App icons
android/                 Native WebView shell (Java, no AndroidX)
  app/src/main/java/...  MainActivity: asset server, file picker, links
  app/src/main/res/      Theme, adaptive icons
.github/workflows/
  android.yml            Build debug + signed release APK, publish release
  pages.yml              Deploy web/ to GitHub Pages
```

Gradle copies `web/` into the APK at build time, so there is a single source of truth for the interface.

## Building

Requirements: JDK 17, Android SDK with API 34, Gradle 8.7.

```bash
cd android
gradle assembleDebug        # debug APK
gradle assembleRelease      # signed only when PDL_KEYSTORE_FILE is set
```

CI performs the same steps, then renames the artifacts to:

- `pocket-dev-lab-debug.apk`
- `pocket-dev-lab-release.apk`

## Release signing

The keystore is **never committed**. CI reads four repository secrets:

| Secret | Meaning |
| --- | --- |
| `PDL_KEYSTORE_BASE64` | Base64 of the release keystore |
| `PDL_KEYSTORE_PASSWORD` | Keystore password |
| `PDL_KEY_ALIAS` | Key alias |
| `PDL_KEY_PASSWORD` | Key password |

Without them the workflow still builds a debug APK and warns that the release build was skipped. Back up the keystore: losing it means future updates cannot install over existing installs.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Android shell, install flow, project manager, real APK pipeline | **Shipped** |
| 2 | Code editor, file tree, tabs, search, live preview | Next |
| 3 | Four-agent shared chat, BYOK providers, diffs and approval gates | Planned |
| 4 | GitHub client, clone/commit/push/PR, terminal runner | Planned |
| 5 | Project Doctor, debugging and test generation | Planned |
| 6 | APK builder for user projects, device preview | Planned |
| 7 | Plugins, connectors, skills and tools marketplace | Planned |
| 8 | Website deployment (Pages, Netlify, Vercel, Cloudflare) | Planned |
| 9 | Accounts and billing (only with real merchant credentials) | Blocked on credentials |
| 10 | Security hardening, performance, production release | Planned |

## Security notes

- App assets are served from a virtual origin inside the WebView; cleartext network traffic is disabled.
- External links, downloads and unknown URL schemes are handed to the system browser, never executed inside the shell.
- The shell requests only `INTERNET` and `ACCESS_NETWORK_STATE`.
- API keys are not present in this repository and are not sent anywhere by the current build. When BYOK lands, keys will be stored with Android Keystore-backed encryption, not in the web layer's plain `localStorage`.
- Builds run in isolated GitHub-hosted runners; the app never executes untrusted code on the main process.

## License

MIT — see [LICENSE](LICENSE).
