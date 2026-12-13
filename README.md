# Pocket Developer Lab

An AI-powered software development laboratory for Android — streaming AI chat, projects, four collaborating AI agents, mobile CodeMirror IDE, an xterm.js terminal with a real command backend, GitHub Git Data sync, Project Doctor, API & SQL studios, website deployment, and real Gradle APK builds, designed to run on $0 free infrastructure.

## What is shipped (v1.2.0)

### 1. Build & Distribution
- **Real signed Android APK** — GitHub Actions compiles the Android shell (`android/`) with Gradle 8.7 + AGP 8.5.2 (compileSdk 34, minSdk 24), signs it with the release keystore, verifies with `apksigner`, and publishes to [`apk-latest`](https://github.com/abidsheraniabro-design/pocket-developer-lab/releases/tag/apk-latest).
- **Installable PWA** — deployed to [GitHub Pages](https://abidsheraniabro-design.github.io/pocket-developer-lab/) with offline Service Worker caching.
- **Native Android Security Bridge** — `MainActivity.java` provides an Android `KeyStore` AES-256-GCM encrypted vault (`PDLNative`), native `ACTION_CREATE_DOCUMENT` file/ZIP export, and HTTPS-only loopback-aware bridge; the PWA falls back to WebCrypto AES-GCM in IndexedDB.

### 2. Streaming AI Chat, Four Collaborating Agents & Free Provider Catalog
- **Antigem-style AI chat (`web/chat.js` + `web/chat-ui.js`)**: multiple device-local chats with auto-generated titles, rename/delete, token-by-token streaming, stop & regenerate, GitHub-flavored Markdown (tables, lists, code blocks with copy), reasoning panel, and per-chat token usage.
- **Model picker & project context**: switch between any connected provider/model mid-chat, and attach a project to send trimmed file context (~9k chars). The four-agent team lives beside it in the Agent team tab.
- **Four specialists in one shared project thread**: Architect AI, Developer AI, Debugger AI, and Tester & Reviewer AI (`web/agents.js`).
- **Six collaboration modes**: All Agents, Architect, Developer, Debugging, Code Review, and Autonomous Mode (with approval-gate toggle).
- **Inline Diff Cards & Approval Gates**: Proposed `file:<path>` edits render line-by-line diffs with **Approve & Apply** / **Reject** controls and automatic version snapshots.
- **18 free-first providers (`web/providers.js`)**: honest BYOK adapters with live connection tests, native SSE/NDJSON streaming, token usage tracking, per-agent routing, and fallback order for Google Gemini (native + OpenAI-compatible), OpenRouter free routes, Groq, Cerebras, Mistral, GitHub Models, Hugging Face, Together, SambaNova, NVIDIA NIM, Cloudflare Workers AI, Ollama, LM Studio, OpenCode Server, DeepSeek, Qwen, and any custom OpenAI-compatible endpoint.

### 3. Mobile IDE & Project Wizard
- **CodeMirror 6** (`web/workspace.js` + `web-src/`): 20+ languages, tabs, file explorer, project-wide search, JSON formatting, light & dark themes, per-file version history & restore, ZIP import & export.
- **Sandboxed Live Preview**: Phone / Tablet / Desktop presets, Portrait / Landscape orientation toggle, console & fetch network bridge inside `sandbox="allow-scripts allow-forms allow-modals allow-popups"`.
- **Project Creation Wizard**: Create from Templates, Blank project, AI Prompt scaffolding, GitHub Repository clone, ZIP archive, or local files.

### 4. GitHub Integration, Project Doctor & APK Builder
- **GitHub Studio (`web/github.js`)**: Encrypted PAT login, repo browser/search, repo creation, clone into IndexedDB, branch creation, local-vs-remote diffs, multi-file commit & push via Git Data API, pull with conflict resolver, commit history, PRs, Issues, and AI repo analysis.
- **Project Doctor & Sandboxed JS Runner (`web/doctor.js`)**: Offline static scanner (JSON/JS/CSS/HTML syntax, secret leaks, missing relative assets) + AI diagnosis/fix/test generation + isolated sandboxed JS & `test()`/`assert()` runner.
- **User Project APK Builder (`web/apk-builder.js`)**: Generates real Android Gradle projects (or uses native Android files) with custom `applicationId`, version, orientation, and `.github/workflows/pdl-build-apk.yml`, pushes & triggers real Gradle builds on GitHub Actions, or exports a complete Android Gradle ZIP.

### 5. xterm.js Terminal Tab with a Real WebSocket Backend
- **Terminal tab (`web/terminal.js` + `web/vendor/xterm.bundle.js`)**: full xterm.js emulator themed to the dark shell, with line editing, command history, Ctrl+C / Ctrl+L, tab completion, quick-command chips and a live connection indicator.
- **Works offline against real project files**: `ls`, `cd`, `cat`, `grep`, `touch`, `mkdir`, `rm`, `echo`, `projects` / `use`, plus real `git status`, sandboxed `node <file.js>`, `test` and `doctor` through the existing project engine.
- **Real execution backend (`server/terminal-server.mjs`)**: dependency-free Node WebSocket server that runs genuine `git`, `npm`, `npx`, `node`, `python3`, `pip`, `curl`, `java`, `gradle` and more inside a workspace, streaming stdout/stderr back line by line.
- **Honest security model**: token authentication, command allowlist, no shell interpreter (pipes/redirection rejected), workspace-escape protection, per-command timeout, output cap, and cancellation. The access token is kept in the existing AES-GCM / Android KeyStore vault, not in plaintext `localStorage`. It is a development shell — run it in a container and use `wss://` when exposed publicly.
- **Why a server is needed**: GitHub Pages is static and Android WebView has no Node runtime, so the PWA/APK cannot spawn `git` or `python3` themselves. The tab therefore ships a working local project shell out of the box and connects to a real backend when you provide one. No output is simulated.

```bash
# Start the real backend (Node 18+), then in the app: Terminal → Backend
PDL_TERM_TOKEN="$(openssl rand -hex 16)" node server/terminal-server.mjs
# Default endpoint: ws://127.0.0.1:7681/term
```

### 6. Developer Studios & Marketplace
- **API Studio (`web/devtools.js`)**: Real REST client (GET/POST/PUT/PATCH/DELETE), headers, body, timing, pretty JSON & history.
- **Database Studio**: In-browser SQL engine (`CREATE TABLE`, `INSERT`, `SELECT`, `UPDATE`, `DELETE`, `SHOW TABLES`, `DESCRIBE`) + Supabase PostgREST connector.
- **Website Deployment Studio**: Deploy directly to GitHub Pages, Netlify (File Digest API), and Vercel, plus per-project env vars.
- **Extensions Marketplace (`web/marketplace.js`)**: Installable functional plugins, service connectors, AI skill prompt packs, and local extension publisher.

## Download

| Artifact | Link |
| --- | --- |
| Signed release APK | https://github.com/abidsheraniabro-design/pocket-developer-lab/releases/download/apk-latest/pocket-dev-lab-release.apk |
| Web app (PWA) | https://abidsheraniabro-design.github.io/pocket-developer-lab/ |
| Build runs | https://github.com/abidsheraniabro-design/pocket-developer-lab/actions |

## Verification

```bash
for f in web/*.js; do node --check "$f"; done
node tests/core.test.mjs
node tests/terminal-server.test.mjs   # starts a real backend on a private port
cd web-src && pnpm build              # rebuilds CodeMirror + xterm bundles
```

The terminal backend and protocol are documented in [`server/README.md`](server/README.md).

## License

MIT — see [LICENSE](LICENSE).
