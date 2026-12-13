/* Pocket Developer Lab — workspace (Phase 2) */
(() => {
  'use strict';

  const CM = window.PDL_EDITOR;
  const PROJECTS_KEY = 'pdl.projects.v1';
  const SETTINGS_KEY = 'pdl.settings.v1';
  const DB_NAME = 'pdl-fs-v1';
  const STORE = 'files';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, cls = '') => `<svg class="ico ${cls}"><use href="#i-${id}"/></svg>`;

  const TEXT_EXT = new Set(['html','htm','css','scss','less','js','mjs','cjs','jsx','ts','tsx','json','jsonc','md','markdown','txt','py','rb','php','java','kt','kts','c','h','cpp','cc','cxx','hpp','cs','go','rs','swift','dart','lua','sh','bash','zsh','fish','sql','xml','svg','yml','yaml','toml','ini','conf','env','gitignore','editorconfig','gradle','properties','csv','tsv','log','vue','svelte','astro']);
  const BINARY_EXT = new Set(['png','jpg','jpeg','gif','webp','ico','bmp','tiff','pdf','zip','gz','tar','rar','7z','apk','aab','jar','class','so','dylib','dll','exe','mp3','wav','ogg','mp4','webm','mov','woff','woff2','ttf','otf','sqlite','db','bin']);

  const EXT_COLOR = {
    js: '#f5b55b', mjs: '#f5b55b', cjs: '#f5b55b', jsx: '#f5b55b', ts: '#5bb8f5', tsx: '#5bb8f5',
    html: '#f5895b', htm: '#f5895b', css: '#8b95ff', scss: '#8b95ff', json: '#3ddc97',
    py: '#5bb8f5', rb: '#ff7373', php: '#8b95ff', java: '#f5b55b', kt: '#8b95ff', kts: '#8b95ff',
    c: '#8b95ff', h: '#8b95ff', cpp: '#8b95ff', hpp: '#8b95ff', cs: '#3ddc97', go: '#5bb8f5',
    rs: '#f5b55b', swift: '#f5895b', dart: '#5bb8f5', sh: '#3ddc97', bash: '#3ddc97',
    md: '#8d9bad', txt: '#8d9bad', yml: '#f5b55b', yaml: '#f5b55b', xml: '#f5895b', svg: '#f5895b',
    sql: '#3ddc97', vue: '#3ddc97', svelte: '#f5895b'
  };

  /* ---------------- storage ---------------- */

  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const database = req.result;
          if (!database.objectStoreNames.contains(STORE)) {
            const store = database.createObjectStore(STORE, { keyPath: 'id' });
            store.createIndex('projectId', 'projectId', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function listFiles(projectId) {
    const database = await db();
    const tx = database.transaction(STORE, 'readonly');
    return requestResult(tx.objectStore(STORE).index('projectId').getAll(projectId));
  }

  async function putFile(record) {
    const database = await db();
    const tx = database.transaction(STORE, 'readwrite');
    return requestResult(tx.objectStore(STORE).put(record));
  }

  async function deleteRecord(id) {
    const database = await db();
    const tx = database.transaction(STORE, 'readwrite');
    return requestResult(tx.objectStore(STORE).delete(id));
  }

  async function deleteProjectFiles(projectId) {
    const files = await listFiles(projectId);
    await Promise.all(files.map((file) => deleteRecord(file.id)));
  }

  function idFor(projectId, path) {
    return `${projectId}::${path}`;
  }

  function loadProjects() {
    try {
      const list = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  }

  function saveProjects(list) {
    try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }

  function touchProject() {
    if (!ws.project) return;
    const list = loadProjects();
    const project = list.find((p) => p.id === ws.project.id);
    if (project) {
      project.updatedAt = Date.now();
      ws.project.updatedAt = project.updatedAt;
      saveProjects(list);
    }
  }

  function markSeeded(projectId) {
    const list = loadProjects();
    const project = list.find((p) => p.id === projectId);
    if (project) {
      project.seededAt = Date.now();
      saveProjects(list);
    }
  }

  function rememberLastProject(projectId) {
    try {
      const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      settings.lastProject = projectId;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch { /* ignore */ }
  }

  /* ---------------- paths ---------------- */

  function normalizePath(input) {
    const raw = String(input || '').trim().replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!raw) return '';
    const parts = raw.split('/').filter((part) => part && part !== '.');
    if (parts.some((part) => part === '..')) return '';
    return parts.join('/');
  }

  function dirname(path) {
    const index = path.lastIndexOf('/');
    return index === -1 ? '' : path.slice(0, index);
  }

  function basename(path) {
    const index = path.lastIndexOf('/');
    return index === -1 ? path : path.slice(index + 1);
  }

  function extension(path) {
    const name = basename(path);
    const dot = name.lastIndexOf('.');
    return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  }

  function resolvePath(fromPath, ref) {
    const clean = String(ref).split('#')[0].split('?')[0].trim();
    if (!clean || /^(data:|https?:|blob:|\/\/|mailto:|tel:)/i.test(clean)) return null;
    if (clean.startsWith('/')) return normalizePath(clean);
    return normalizePath((dirname(fromPath) ? dirname(fromPath) + '/' : '') + clean);
  }

  function isTextPath(path) {
    const ext = extension(path);
    if (!ext) return true;
    if (TEXT_EXT.has(ext)) return true;
    if (BINARY_EXT.has(ext)) return false;
    return true;
  }

  function mimeFor(path) {
    const ext = extension(path);
    const map = {
      html: 'text/html', htm: 'text/html', css: 'text/css', js: 'application/javascript',
      mjs: 'application/javascript', json: 'application/json', svg: 'image/svg+xml',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
      ttf: 'font/ttf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
      pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown'
    };
    return map[ext] || 'application/octet-stream';
  }

  function toBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /* ---------------- starter templates ---------------- */

  const WEB_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>My web project</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="card">
    <p class="eyebrow">POCKET DEVELOPER LAB</p>
    <h1>Hello from your pocket.</h1>
    <p class="muted">Edit <code>index.html</code>, then tap Preview to see the result instantly.</p>
    <button id="counter" type="button">Tapped 0 times</button>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

  const WEB_CSS = `:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  background: radial-gradient(600px 300px at 20% 0%, rgba(61,220,151,.16), transparent 65%), #070b10;
  color: #e8eef6;
}
.card {
  width: 100%;
  max-width: 420px;
  padding: 28px 24px;
  border-radius: 22px;
  border: 1px solid rgba(255,255,255,.09);
  background: linear-gradient(180deg, rgba(255,255,255,.05), rgba(255,255,255,.02));
  box-shadow: 0 30px 80px -40px #000;
}
.eyebrow {
  margin: 0 0 10px;
  font-family: ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 1.6px;
  color: #3ddc97;
}
h1 { margin: 0 0 10px; font-size: 28px; letter-spacing: -0.8px; }
.muted { margin: 0 0 22px; color: #8d9bad; font-size: 14px; line-height: 1.6; }
code { color: #3ddc97; }
button {
  width: 100%;
  padding: 13px 16px;
  border-radius: 12px;
  border: 0;
  background: #3ddc97;
  color: #04140d;
  font-size: 14px;
  font-weight: 700;
}
button:active { transform: scale(.98); }
`;

  const WEB_JS = `const button = document.querySelector('#counter');
let count = 0;

button.addEventListener('click', () => {
  count += 1;
  button.textContent = 'Tapped ' + count + (count === 1 ? ' time' : ' times');
  console.log('Counter:', count);
});

console.log('Starter loaded. Edits appear here after you tap Preview.');
`;

  const WEB_README = `# Web starter

- \`index.html\` — page structure
- \`styles.css\` — styling
- \`app.js\` — behaviour

Tap **Preview** in the workspace header to run it. Imported images and stylesheets are inlined automatically.
`;

  const GAME_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pocket game</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <header>
    <p class="eyebrow">POCKET GAME</p>
    <h1>Tap the square</h1>
    <p id="score">Score: 0</p>
  </header>
  <canvas id="stage" width="360" height="360"></canvas>
  <script src="game.js"></script>
</body>
</html>
`;

  const GAME_CSS = `:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 14px;
  padding: 20px;
  font-family: ui-sans-serif, system-ui, sans-serif;
  background: #070b10;
  color: #e8eef6;
}
header { text-align: center; }
.eyebrow { margin: 0; font-family: ui-monospace, monospace; font-size: 10px; letter-spacing: 1.5px; color: #3ddc97; }
h1 { margin: 4px 0; font-size: 22px; letter-spacing: -0.6px; }
#score { margin: 0; color: #8d9bad; font-size: 13px; }
canvas { border-radius: 18px; border: 1px solid rgba(255,255,255,.1); background: #0d141d; touch-action: manipulation; }
`;

  const GAME_JS = `const canvas = document.querySelector('#stage');
const ctx = canvas.getContext('2d');
const scoreEl = document.querySelector('#score');

let score = 0;
let target = { x: 180, y: 180, size: 44, vx: 2.2, vy: 1.7 };

function placeTarget() {
  const pad = target.size;
  target.x = pad + Math.random() * (canvas.width - pad * 2);
  target.y = pad + Math.random() * (canvas.height - pad * 2);
  const speed = 2 + Math.min(4, score * 0.25);
  target.vx = (Math.random() > 0.5 ? 1 : -1) * speed;
  target.vy = (Math.random() > 0.5 ? 1 : -1) * speed;
}

function step() {
  target.x += target.vx;
  target.y += target.vy;
  const r = target.size / 2;
  if (target.x < r || target.x > canvas.width - r) target.vx *= -1;
  if (target.y < r || target.y > canvas.height - r) target.vy *= -1;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(61,220,151,.12)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.beginPath();
  ctx.fillStyle = '#3ddc97';
  ctx.fillRect(target.x - r, target.y - r, target.size, target.size);
  ctx.fill();

  requestAnimationFrame(step);
}

canvas.addEventListener('pointerdown', (event) => {
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * (canvas.width / rect.width);
  const y = (event.clientY - rect.top) * (canvas.height / rect.height);
  const r = target.size / 2;
  if (x > target.x - r && x < target.x + r && y > target.y - r && y < target.y + r) {
    score += 1;
    scoreEl.textContent = 'Score: ' + score;
    console.log('Hit! Score is now ' + score);
    placeTarget();
  }
});

placeTarget();
step();
`;

  const GAME_README = `# Game starter

A canvas game that runs in the Preview window. Tap the moving square to score.

Try changing the speed, colours or canvas size in \`game.js\`.
`;

  const API_PY = `from fastapi import FastAPI

app = FastAPI(title="My API")

items = [
    {"id": 1, "name": "Pocket Developer Lab"},
]


@app.get("/")
def read_root():
    return {"status": "ok", "service": "my-api"}


@app.get("/items")
def list_items():
    return items
`;

  const API_REQ = `fastapi==0.115.6
uvicorn[standard]==0.34.0
`;

  const API_README = `# API starter

FastAPI service with two routes. Preview runs web projects only for now; run this project with the terminal in Phase 4, or locally:

\`\`\`bash
pip install -r requirements.txt
uvicorn main:app --reload
\`\`\`
`;

  const AI_PY = `"""AI project starter.

Provider keys are never stored in project files. Set an environment variable
before running this script, for example:

    export DEEPSEEK_API_KEY="..."
    python main.py

The in-app provider bridge arrives in Phase 3.
"""

import json
import os
import urllib.request

API_URL = os.environ.get("AI_API_URL", "https://api.deepseek.com/chat/completions")
API_KEY = os.environ.get("DEEPSEEK_API_KEY", "")


def ask(prompt: str) -> str:
    if not API_KEY:
        raise SystemExit("Set DEEPSEEK_API_KEY first.")

    payload = json.dumps({
        "model": os.environ.get("AI_MODEL", "deepseek-chat"),
        "messages": [{"role": "user", "content": prompt}],
    }).encode()

    request = urllib.request.Request(
        API_URL,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + API_KEY,
        },
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.load(response)
    return data["choices"][0]["message"]["content"]


if __name__ == "__main__":
    print(ask("Say hello from Pocket Developer Lab in one sentence."))
`;

  const AI_README = `# AI starter

A minimal, dependency-free client for an OpenAI-compatible endpoint.

- Keys come from environment variables, never from source files.
- Change \`AI_API_URL\` / \`AI_MODEL\` for OpenRouter, Gemini-compatible gateways or a local Ollama server.
- In-app provider management and the four-agent chat arrive in Phase 3.
`;

  const AUTOMATION_PY = `"""Automation starter."""

from pathlib import Path


def main() -> None:
    folder = Path.cwd()
    files = sorted(path.name for path in folder.iterdir() if path.is_file())
    print(f"{len(files)} files in {folder}:")
    for name in files:
        print(" -", name)


if __name__ == "__main__":
    main()
`;

  const AUTOMATION_README = `# Automation starter

A small Python script. Real script execution inside the app arrives with the sandboxed runner in Phase 4; until then the editor stores and edits it safely.
`;

  const ANDROID_README = `# Android starter

Source layout for a native Android app. Compiling arbitrary Android projects from inside the app lands in Phase 6; the Pocket Developer Lab shell itself is already built by GitHub Actions.

Next step when the builder lands: configure the package name in the workspace menu and run a build.
`;

  const ANDROID_KT = `package com.example.pocketapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.Text

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            Text("Hello from Pocket Developer Lab")
        }
    }
}
`;

  const GITIGNORE = `node_modules/
.env
.DS_Store
dist/
build/
*.log
`;

  function starterFiles(project) {
    const type = project.type;
    const common = [{ path: '.gitignore', content: GITIGNORE }];

    if (type === 'web') {
      return [
        { path: 'index.html', content: WEB_HTML },
        { path: 'styles.css', content: WEB_CSS },
        { path: 'app.js', content: WEB_JS },
        { path: 'README.md', content: WEB_README },
        ...common
      ];
    }
    if (type === 'game') {
      return [
        { path: 'index.html', content: GAME_HTML },
        { path: 'styles.css', content: GAME_CSS },
        { path: 'game.js', content: GAME_JS },
        { path: 'README.md', content: GAME_README },
        ...common
      ];
    }
    if (type === 'api') {
      return [
        { path: 'main.py', content: API_PY },
        { path: 'requirements.txt', content: API_REQ },
        { path: 'README.md', content: API_README },
        ...common
      ];
    }
    if (type === 'ai') {
      return [
        { path: 'main.py', content: AI_PY },
        { path: 'requirements.txt', content: 'httpx==0.28.1\n' },
        { path: 'README.md', content: AI_README },
        { path: '.env.example', content: 'DEEPSEEK_API_KEY=\nAI_MODEL=deepseek-chat\n' },
        ...common
      ];
    }
    if (type === 'automation') {
      return [
        { path: 'script.py', content: AUTOMATION_PY },
        { path: 'README.md', content: AUTOMATION_README },
        ...common
      ];
    }
    if (type === 'android') {
      return [
        { path: 'app/src/main/java/com/example/pocketapp/MainActivity.kt', content: ANDROID_KT },
        { path: 'README.md', content: ANDROID_README },
        ...common
      ];
    }
    return [
      { path: 'README.md', content: `# ${project.name}\n\nStart by creating a file from the + button, or import a ZIP of an existing project.\n` },
      ...common
    ];
  }

  async function ensureSeeded(project) {
    const existing = await listFiles(project.id);
    if (existing.length) return;
    const list = loadProjects();
    const stored = list.find((p) => p.id === project.id);
    if (stored && stored.seededAt) return;

    const starter = starterFiles(project);
    for (const file of starter) {
      await putFile({
        id: idFor(project.id, file.path),
        projectId: project.id,
        path: file.path,
        content: file.content,
        encoding: 'utf8',
        isDir: false,
        updatedAt: Date.now()
      });
    }
    markSeeded(project.id);
  }

  /* ---------------- state ---------------- */

  const ws = {
    project: null,
    files: [],
    open: [],
    active: null,
    editor: null,
    states: new Map(),
    collapsed: new Set(),
    previewOpen: false,
    device: 'phone',
    landscape: false,
    historyEntry: false,
    pending: new Set(),
    saveTimer: null,
    toastTimer: null,
    consoleLines: 0,
    themeCompartment: new CM.Compartment()
  };

  /* ---------------- shell ---------------- */

  const ROOT = () => document.getElementById('workspaceRoot');

  function mountShell() {
    const root = ROOT();
    if (!root) return;
    root.innerHTML = `
      <div class="ws" id="ws">
        <header class="ws-head">
          <button class="ws-icon" data-ws="close" aria-label="Back">${icon('chevron')}</button>
          <div class="ws-title">
            <strong id="wsName"></strong>
            <small id="wsSave">saved</small>
          </div>
          <button class="ws-icon" data-ws="drawer" aria-label="Files">${icon('folder')}</button>
          <button class="ws-icon accent" data-ws="preview" aria-label="Preview">${icon('play')}</button>
          <button class="ws-icon" data-ws="menu" aria-label="Project menu">⋯</button>
        </header>

        <div class="ws-tabs" id="wsTabs"></div>

        <div class="ws-body">
          <div class="ws-editor" id="wsEditor"></div>
          <div class="ws-editor-empty" id="wsEmpty" hidden>
            <div class="ws-empty-icon">${icon('code')}</div>
            <h3>Nothing open</h3>
            <p>Choose a file from the explorer, or create one.</p>
            <button class="ws-btn primary" data-ws="drawer">${icon('folder')} Open explorer</button>
          </div>
        </div>

        <div class="ws-status">
          <span id="wsCursor">Ln 1, Col 1</span>
          <span id="wsLang">plain text</span>
        </div>

        <div class="ws-scrim" data-ws="drawer-close" hidden></div>

        <aside class="ws-drawer" id="wsDrawer" aria-label="File explorer">
          <div class="ws-drawer-head">
            <span>Explorer</span>
            <div class="ws-drawer-actions">
              <button class="ws-icon sm" data-ws="add" aria-label="Add">${icon('plus')}</button>
              <button class="ws-icon sm" data-ws="drawer-close" aria-label="Close">${icon('x')}</button>
            </div>
          </div>
          <div class="ws-tree" id="wsTree"></div>
          <div class="ws-drawer-foot">
            <button class="ws-btn ghost sm" data-ws="import-files">${icon('download')} Import</button>
            <button class="ws-btn ghost sm" data-ws="import-zip">${icon('cube')} ZIP</button>
          </div>
        </aside>

        <section class="ws-preview" id="wsPreview" hidden>
          <header class="ws-preview-head">
            <button class="ws-icon" data-ws="close-preview" aria-label="Close preview">${icon('x')}</button>
            <strong>Preview</strong>
            <button class="ws-icon" data-ws="refresh-preview" aria-label="Reload preview">${icon('refresh')}</button>
          </header>
          <div class="ws-devices">
            <button class="ws-device is-active" data-device="phone">Phone</button>
            <button class="ws-device" data-device="tablet">Tablet</button>
            <button class="ws-device" data-device="desktop">Desktop</button>
            <button class="ws-device" data-ws="toggle-orient" id="wsOrientBtn">Portrait</button>
          </div>
          <div class="ws-frame-wrap" id="wsFrameWrap">
            <iframe id="wsFrame" title="App preview" sandbox="allow-scripts allow-forms allow-modals allow-popups"></iframe>
          </div>
          <div class="ws-console" id="wsConsole">
            <div class="ws-console-head">
              <button class="ws-console-toggle" data-ws="console-toggle">Console <span id="wsConsoleCount">0</span></button>
              <button class="ws-console-clear" data-ws="console-clear">Clear</button>
            </div>
            <div class="ws-console-body" id="wsConsoleBody"></div>
          </div>
        </section>

        <div class="ws-sheet" id="wsSheet" hidden>
          <div class="ws-sheet-backdrop" data-sheet-close></div>
          <div class="ws-sheet-card" role="dialog" aria-modal="true">
            <div class="ws-sheet-head">
              <h2 id="wsSheetTitle"></h2>
              <button class="ws-icon sm" data-sheet-close aria-label="Close">${icon('x')}</button>
            </div>
            <div class="ws-sheet-body" id="wsSheetBody"></div>
          </div>
        </div>

        <div class="ws-toast" id="wsToast" hidden></div>

        <input type="file" id="wsFileInput" multiple hidden />
        <input type="file" id="wsZipInput" accept=".zip,application/zip" hidden />
      </div>`;

    $('#wsName').textContent = ws.project.name;
    document.body.style.overflow = 'hidden';

    $('#wsFileInput').addEventListener('change', (event) => importFiles(event.target.files));
    $('#wsZipInput').addEventListener('change', (event) => importZip(event.target.files[0]));

    window.addEventListener('message', onPreviewMessage);
  }

  function unmountShell() {
    const root = ROOT();
    if (ws.editor) {
      try { ws.editor.destroy(); } catch { /* ignore */ }
      ws.editor = null;
    }
    if (root) root.innerHTML = '';
    document.body.style.overflow = '';
    ws.states.clear();
    ws.open = [];
    ws.active = null;
    ws.files = [];
    ws.project = null;
    ws.previewOpen = false;
    ws.pending.clear();
    clearTimeout(ws.saveTimer);
    window.removeEventListener('message', onPreviewMessage);
  }

  /* ---------------- opening / closing ---------------- */

  async function openProject(projectId) {
    if (!window.PDL_EDITOR) {
      toastRoot('Editor bundle missing');
      return;
    }
    const project = loadProjects().find((p) => p.id === projectId);
    if (!project) {
      toastRoot('Project not found');
      return;
    }
    if (ws.project) unmountShell();

    ws.project = project;
    try {
      await ensureSeeded(project);
      ws.files = await listFiles(project.id);
    } catch (error) {
      console.error(error);
      toastRoot('Could not open project storage');
      ws.project = null;
      return;
    }

    ws.files.sort((a, b) => a.path.localeCompare(b.path));
    mountShell();
    renderTabs();
    renderTree();

    const first = pickEntryFile();
    if (first) openFile(first.path);
    else showEmpty(true);

    try {
      history.pushState({ pdlWorkspace: project.id }, '');
      ws.historyEntry = true;
    } catch { ws.historyEntry = false; }

    rememberLastProject(project.id);
  }

  function requestClose() {
    flushPending().finally(() => {
      if (ws.historyEntry) {
        ws.historyEntry = false;
        try { history.back(); } catch { finishClose(); }
      } else {
        finishClose();
      }
    });
  }

  function finishClose() {
    unmountShell();
    window.dispatchEvent(new CustomEvent('pdl:refresh-projects'));
  }

  function pickEntryFile() {
    const files = ws.files.filter((f) => !f.isDir);
    const index = files.find((f) => f.path === 'index.html');
    if (index) return index;
    const html = files.find((f) => extension(f.path) === 'html');
    if (html) return html;
    const readme = files.find((f) => /^readme\.md$/i.test(f.path));
    if (readme) return readme;
    return files.find((f) => isTextPath(f.path)) || null;
  }

  /* ---------------- file tree ---------------- */

  function buildTree() {
    const root = { type: 'dir', name: '', path: '', children: new Map() };

    const ensure = (parts) => {
      let node = root;
      let path = '';
      for (const part of parts) {
        path = path ? path + '/' + part : part;
        if (!node.children.has(part)) {
          node.children.set(part, { type: 'dir', name: part, path, children: new Map() });
        }
        node = node.children.get(part);
      }
      return node;
    };

    for (const record of ws.files) {
      if (!record.path) continue;
      const parts = record.path.split('/').filter(Boolean);
      if (record.isDir) {
        ensure(parts);
      } else {
        const parent = ensure(parts.slice(0, -1));
        parent.children.set(parts[parts.length - 1], { type: 'file', name: parts[parts.length - 1], path: record.path });
      }
    }

    const sort = (node) => {
      const list = Array.from(node.children.values()).sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      list.forEach((child) => { if (child.type === 'dir') sort(child); });
      return list;
    };

    return sort(root);
  }

  function renderTree() {
    const tree = $('#wsTree');
    if (!tree) return;
    const nodes = buildTree();

    if (!nodes.length) {
      tree.innerHTML = '<p class="ws-tree-empty">No files yet. Use + to create one.</p>';
      return;
    }

    const renderList = (list, depth) => list.map((node) => {
      if (node.type === 'dir') {
        const open = !ws.collapsed.has(node.path);
        const childList = Array.from(node.children.values()).sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1);
        return `
          <div class="ws-node ws-dir" data-dir="${esc(node.path)}" style="padding-left:${9 + depth * 13}px">
            <span class="ws-caret ${open ? 'open' : ''}">${icon('chevron')}</span>
            <span class="ws-folder">${icon('folder')}</span>
            <span class="ws-name">${esc(node.name)}</span>
          </div>${open ? renderList(childList, depth + 1) : ''}`;
      }
      const color = EXT_COLOR[extension(node.path)] || '#8d9bad';
      return `
        <div class="ws-node ws-file ${ws.active === node.path ? 'is-active' : ''}" data-open="${esc(node.path)}" style="padding-left:${9 + depth * 13}px">
          <span class="ws-dot" style="background:${color}"></span>
          <span class="ws-name">${esc(node.name)}</span>
          <button class="ws-kebab" data-file-menu="${esc(node.path)}" aria-label="File actions">⋯</button>
        </div>`;
    }).join('');

    tree.innerHTML = renderList(nodes, 0);
  }

  /* ---------------- tabs / editor ---------------- */

  function renderTabs() {
    const bar = $('#wsTabs');
    if (!bar) return;
    if (!ws.open.length) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = ws.open.map((path) => `
      <div class="ws-tab ${ws.active === path ? 'is-active' : ''}">
        <button class="ws-tab-name" data-tab="${esc(path)}">${esc(basename(path))}</button>
        <button class="ws-tab-close" data-close-tab="${esc(path)}" aria-label="Close file">${icon('x')}</button>
      </div>`).join('');
    const active = bar.querySelector('.ws-tab.is-active');
    if (active) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  function languageFor(path) {
    const ext = extension(path);
    switch (ext) {
      case 'js': case 'mjs': case 'cjs': return CM.javascript();
      case 'jsx': return CM.javascript({ jsx: true });
      case 'ts': return CM.javascript({ typescript: true });
      case 'tsx': return CM.javascript({ typescript: true, jsx: true });
      case 'html': case 'htm': case 'vue': case 'svelte': return CM.html();
      case 'css': case 'scss': case 'less': return CM.css();
      case 'json': case 'jsonc': return CM.json();
      case 'py': return CM.python();
      case 'java': return CM.java();
      case 'kt': case 'kts': return CM.StreamLanguage.define(CM.legacy.kotlin);
      case 'c': case 'h': case 'cpp': case 'cc': case 'cxx': case 'hpp': return CM.cpp();
      case 'cs': return CM.StreamLanguage.define(CM.legacy.csharp);
      case 'go': return CM.StreamLanguage.define(CM.legacy.go);
      case 'php': return CM.php();
      case 'rs': return CM.rust();
      case 'xml': case 'svg': return CM.xml();
      case 'sql': return CM.sql();
      case 'md': case 'markdown': return CM.markdown();
      case 'yml': case 'yaml': return CM.yaml();
      case 'sh': case 'bash': case 'zsh': return CM.StreamLanguage.define(CM.legacy.shell);
      case 'dart': return CM.java();
      default: return [];
    }
  }

  function languageLabel(path) {
    const ext = extension(path);
    const map = {
      js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', tsx: 'TSX',
      html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', json: 'JSON', md: 'Markdown',
      py: 'Python', rb: 'Ruby', php: 'PHP', java: 'Java', kt: 'Kotlin', kts: 'Kotlin',
      c: 'C', h: 'C', cpp: 'C++', hpp: 'C++', cs: 'C#', go: 'Go', rs: 'Rust', dart: 'Dart',
      sh: 'Shell', bash: 'Shell', zsh: 'Shell', sql: 'SQL', xml: 'XML', svg: 'SVG',
      yml: 'YAML', yaml: 'YAML', vue: 'Vue', svelte: 'Svelte'
    };
    return map[ext] || 'plain text';
  }

  function currentThemeExtensions() {
    const isLight = window.PDLVault && window.PDLVault.getTheme() === 'light';
    if (isLight && CM.lightTheme && CM.lightHighlightStyle) {
      return [CM.lightTheme, CM.syntaxHighlighting(CM.lightHighlightStyle)];
    }
    return [CM.theme, CM.syntaxHighlighting(CM.highlightStyle)];
  }

  function editorExtensions(path) {
    const extensions = [
      CM.basicSetup,
      CM.EditorView.lineWrapping,
      ws.themeCompartment.of(currentThemeExtensions()),
      languageFor(path),
      CM.keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            flushPending();
            setSaveState('saved');
            toast('Saved');
            return true;
          }
        },
        CM.indentWithTab
      ]),
      CM.EditorView.updateListener.of((update) => {
        ws.states.set(path, update.state);
        if (update.docChanged) schedulePersist(path);
        if (update.docChanged || update.selectionSet) updateCursor(update.state);
      })
    ];
    return extensions.flat();
  }

  function openFile(path, options = {}) {
    const record = ws.files.find((f) => f.path === path && !f.isDir);
    if (!record) {
      toast('File not found');
      return;
    }
    if (!isTextPath(path)) {
      toast('Binary file — available to the preview, not the editor');
      return;
    }
    closeDrawer();
    flushPending();

    if (!ws.open.includes(path)) ws.open.push(path);
    ws.active = path;

    if (!ws.editor) {
      const state = getState(path);
      ws.editor = new CM.EditorView({ state, parent: $('#wsEditor') });
    } else {
      ws.editor.setState(getState(path));
    }

    $('#wsEmpty').hidden = true;
    renderTabs();
    renderTree();
    $('#wsLang').textContent = languageLabel(path);
    updateCursor(ws.editor.state);

    if (options.line) {
      const line = Math.min(Math.max(1, options.line), ws.editor.state.doc.lines);
      const info = ws.editor.state.doc.line(line);
      ws.editor.dispatch({ selection: { anchor: info.from }, scrollIntoView: true });
      ws.editor.focus();
    }
  }

  function getState(path) {
    if (ws.states.has(path)) return ws.states.get(path);
    const record = ws.files.find((f) => f.path === path);
    const content = record && record.encoding === 'utf8' ? record.content : '';
    const state = CM.EditorState.create({ doc: content, extensions: editorExtensions(path) });
    ws.states.set(path, state);
    return state;
  }

  function updateCursor(state) {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const cursor = $('#wsCursor');
    if (cursor) cursor.textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;
  }

  function closeTab(path, skipPersist = false) {
    if (!skipPersist) persist(path);
    ws.states.delete(path);
    ws.open = ws.open.filter((item) => item !== path);
    if (ws.active === path) {
      ws.active = ws.open.length ? ws.open[ws.open.length - 1] : null;
      if (ws.active) {
        ws.editor.setState(getState(ws.active));
        $('#wsLang').textContent = languageLabel(ws.active);
        $('#wsEmpty').hidden = true;
      } else {
        showEmpty(true);
      }
    }
    renderTabs();
    renderTree();
  }

  function closeTabsUnder(prefix) {
    const affected = ws.open.filter((path) => path === prefix || path.startsWith(prefix + '/'));
    for (const path of affected) {
      ws.states.delete(path);
      ws.pending.delete(path);
    }
    ws.open = ws.open.filter((path) => !affected.includes(path));
    if (ws.active && affected.includes(ws.active)) {
      ws.active = ws.open.length ? ws.open[ws.open.length - 1] : null;
      if (ws.active) {
        ws.editor.setState(getState(ws.active));
        $('#wsLang').textContent = languageLabel(ws.active);
        $('#wsEmpty').hidden = true;
      } else {
        showEmpty(true);
      }
    }
    renderTabs();
    renderTree();
  }

  function showEmpty(show) {
    const empty = $('#wsEmpty');
    if (!empty) return;
    empty.hidden = !show;
    if (show) {
      $('#wsLang').textContent = 'plain text';
      $('#wsCursor').textContent = 'Ln 1, Col 1';
    }
  }

  /* ---------------- saving ---------------- */

  function setSaveState(text) {
    const el = $('#wsSave');
    if (el) el.textContent = text;
  }

  function schedulePersist(path) {
    ws.pending.add(path);
    setSaveState('saving…');
    clearTimeout(ws.saveTimer);
    ws.saveTimer = setTimeout(flushPending, 600);
  }

  async function persist(path) {
    const state = ws.states.get(path);
    if (!state) return;
    const record = ws.files.find((f) => f.path === path && !f.isDir);
    if (!record) return;
    const content = state.doc.toString();
    if (record.content === content && record.encoding === 'utf8') return;
    if (window.PDLVault && record.encoding === 'utf8') {
      window.PDLVault.recordFileHistory(ws.project.id, path, record.content || '', 'editor');
    }
    record.content = content;
    record.encoding = 'utf8';
    record.updatedAt = Date.now();
    try {
      await putFile(record);
      touchProject();
      setSaveState('saved');
    } catch (error) {
      console.error(error);
      setSaveState('save failed');
    }
  }

  async function flushPending() {
    clearTimeout(ws.saveTimer);
    const paths = Array.from(ws.pending);
    ws.pending.clear();
    for (const path of paths) {
      await persist(path);
    }
    if (paths.length) setSaveState('saved');
  }

  /* ---------------- file operations ---------------- */

  async function refreshFiles() {
    ws.files = await listFiles(ws.project.id);
    ws.files.sort((a, b) => a.path.localeCompare(b.path));

    for (const path of [...ws.open]) {
      if (!ws.files.some((f) => f.path === path && !f.isDir)) {
        ws.states.delete(path);
        ws.open = ws.open.filter((item) => item !== path);
      }
    }
    if (ws.active && !ws.open.includes(ws.active)) {
      ws.active = ws.open.length ? ws.open[ws.open.length - 1] : null;
    }
    if (ws.active && ws.editor) {
      ws.editor.setState(getState(ws.active));
      $('#wsLang').textContent = languageLabel(ws.active);
      $('#wsEmpty').hidden = true;
    } else if (!ws.active) {
      showEmpty(true);
    }
    renderTabs();
    renderTree();
  }

  function promptPath(title, label, value, placeholder) {
    return new Promise((resolve) => {
      openSheet(title, `
        <div class="field">
          <label for="wsPathInput">${esc(label)}</label>
          <input id="wsPathInput" value="${esc(value || '')}" placeholder="${esc(placeholder || '')}" autocomplete="off" spellcheck="false" />
          <p class="hint">Use / to nest inside folders.</p>
        </div>
        <div class="btn-row">
          <button class="ws-btn ghost" id="wsPathCancel">Cancel</button>
          <button class="ws-btn primary" id="wsPathConfirm">OK</button>
        </div>
      `);

      const input = $('#wsPathInput');
      const finish = (result) => { closeSheet(); resolve(result); };
      $('#wsPathConfirm').addEventListener('click', () => finish(input.value.trim() || null));
      $('#wsPathCancel').addEventListener('click', () => finish(null));
      $('#wsSheet').querySelector('.ws-sheet-backdrop').addEventListener('click', () => finish(null), { once: true });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(input.value.trim() || null); }
      });
      setTimeout(() => {
        input.focus();
        const dot = input.value.lastIndexOf('.');
        input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
      }, 120);
    });
  }

  async function createFile() {
    closeDrawer();
    const path = normalizePath(await promptPath('New file', 'File path', '', 'src/index.js'));
    if (!path) return;
    if (ws.files.some((f) => f.path === path)) { toast('That path already exists'); return; }
    await putFile({
      id: idFor(ws.project.id, path),
      projectId: ws.project.id,
      path,
      content: '',
      encoding: 'utf8',
      isDir: false,
      updatedAt: Date.now()
    });
    await refreshFiles();
    openFile(path);
    toast('File created');
  }

  async function createFolder() {
    closeDrawer();
    const path = normalizePath(await promptPath('New folder', 'Folder path', '', 'src/components'));
    if (!path) return;
    if (ws.files.some((f) => f.path === path && f.isDir)) { toast('That folder already exists'); return; }
    await putFile({
      id: idFor(ws.project.id, path),
      projectId: ws.project.id,
      path,
      content: '',
      encoding: 'utf8',
      isDir: true,
      updatedAt: Date.now()
    });
    await refreshFiles();
    ws.collapsed.delete(dirname(path));
    toast('Folder created');
  }

  async function renameEntry(oldPath) {
    const record = ws.files.find((f) => f.path === oldPath);
    if (!record) return;
    const next = await promptPath('Rename', 'New path', oldPath, oldPath);
    if (!next) return;
    const path = normalizePath(next);
    if (!path || path === oldPath) return;
    if (ws.files.some((f) => f.path === path && f.path !== oldPath)) { toast('That path already exists'); return; }

    await flushPending();

    if (record.isDir) {
      const prefix = oldPath + '/';
      const affected = ws.files.filter((f) => f.path === oldPath || f.path.startsWith(prefix));
      for (const file of affected) {
        await deleteRecord(file.id);
        file.path = path + file.path.slice(oldPath.length);
        file.id = idFor(ws.project.id, file.path);
        file.updatedAt = Date.now();
        await putFile(file);
      }
      closeTabsUnder(oldPath);
    } else {
      closeTab(oldPath, true);
      await deleteRecord(record.id);
      record.path = path;
      record.id = idFor(ws.project.id, path);
      record.updatedAt = Date.now();
      await putFile(record);
    }

    touchProject();
    await refreshFiles();
    if (!record.isDir) openFile(path);
    toast('Renamed');
  }

  async function deleteEntry(path) {
    const record = ws.files.find((f) => f.path === path);
    if (!record) return;
    const label = record.isDir ? 'folder and everything inside it' : 'file';
    const ok = await confirmSheet('Delete?', `Delete the ${label} “${basename(path)}”? This cannot be undone.`, 'Delete', true);
    if (!ok) return;

    await flushPending();
    const prefix = path + '/';
    const affected = record.isDir ? ws.files.filter((f) => f.path === path || f.path.startsWith(prefix)) : [record];
    for (const file of affected) {
      await deleteRecord(file.id);
    }
    closeTabsUnder(path);
    await refreshFiles();
    touchProject();
    toast('Deleted');
  }

  /* ---------------- import ---------------- */

  async function importFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    closeDrawer();
    let imported = 0;
    let skipped = 0;

    for (const file of files) {
      if (file.size > 4 * 1024 * 1024) { skipped += 1; continue; }
      const rawPath = file.webkitRelativePath || file.name;
      let path = normalizePath(rawPath);
      if (!path) { skipped += 1; continue; }

      try {
        const buffer = new Uint8Array(await file.arrayBuffer());
        const text = isTextPath(path);
        await putFile({
          id: idFor(ws.project.id, path),
          projectId: ws.project.id,
          path,
          content: text ? new TextDecoder().decode(buffer) : toBase64(buffer),
          encoding: text ? 'utf8' : 'base64',
          isDir: false,
          updatedAt: Date.now()
        });
        imported += 1;
      } catch (error) {
        console.error(error);
        skipped += 1;
      }
    }

    $('#wsFileInput').value = '';
    await refreshFiles();
    touchProject();
    toast(`${imported} imported${skipped ? `, ${skipped} skipped` : ''}`);
  }

  async function importZip(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('ZIP is larger than 20 MB'); return; }
    closeDrawer();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const entries = CM.fflate.unzipSync(bytes);
      const paths = Object.keys(entries).filter((path) => !path.endsWith('/') && !path.includes('__MACOSX') && !path.includes('..'));
      const firstSegments = new Set(paths.map((path) => path.split('/')[0]));
      let strip = '';
      if (firstSegments.size === 1 && paths.length && paths.every((path) => path.includes('/'))) {
        strip = paths[0].split('/')[0] + '/';
      }

      let imported = 0;
      for (const entryPath of paths) {
        if (entryPath.includes('node_modules/') || entryPath.includes('.git/')) continue;
        const path = normalizePath(entryPath.startsWith(strip) ? entryPath.slice(strip.length) : entryPath);
        if (!path) continue;
        const data = entries[entryPath];
        if (data.length > 4 * 1024 * 1024) continue;
        const text = isTextPath(path);
        await putFile({
          id: idFor(ws.project.id, path),
          projectId: ws.project.id,
          path,
          content: text ? new TextDecoder().decode(data) : toBase64(data),
          encoding: text ? 'utf8' : 'base64',
          isDir: false,
          updatedAt: Date.now()
        });
        imported += 1;
      }

      await refreshFiles();
      touchProject();
      const first = pickEntryFile();
      if (first) openFile(first.path);
      toast(`${imported} file(s) imported from ZIP`);
    } catch (error) {
      console.error(error);
      toast('Could not read that ZIP');
    } finally {
      $('#wsZipInput').value = '';
    }
  }

  /* ---------------- search ---------------- */

  function openFind() {
    if (!ws.editor || !ws.active) {
      toast('Open a file first');
      return;
    }
    closeDrawer();
    try {
      CM.openSearchPanel(ws.editor);
      const field = ws.editor.dom.querySelector('.cm-search input[name="search"]');
      if (field) field.focus();
    } catch (error) {
      console.error(error);
      toast('Find is not available in this build');
    }
  }

  function openSearch() {
    openSheet('Search project', `
      <div class="field">
        <label for="wsSearchInput">Find in files</label>
        <input id="wsSearchInput" placeholder="At least 2 characters…" autocomplete="off" spellcheck="false" />
      </div>
      <div class="ws-results" id="wsResults"><p class="ws-results-hint">Type to search every text file in this project.</p></div>
    `);
    const input = $('#wsSearchInput');
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await flushPending();
        renderSearchResults(input.value.trim());
      }, 180);
    });
    setTimeout(() => input.focus(), 100);
  }

  function renderSearchResults(query) {
    const box = $('#wsResults');
    if (!box) return;
    if (query.length < 2) {
      box.innerHTML = '<p class="ws-results-hint">Type to search every text file in this project.</p>';
      return;
    }

    const results = [];
    for (const file of ws.files) {
      if (file.isDir || file.encoding !== 'utf8') continue;
      const lines = file.content.split('\n');
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].toLowerCase().includes(query.toLowerCase())) {
          results.push({ path: file.path, line: index + 1, text: lines[index].trim() });
          if (results.length >= 60) break;
        }
      }
      if (results.length >= 60) break;
    }

    if (!results.length) {
      box.innerHTML = '<p class="ws-results-hint">No matches.</p>';
      return;
    }

    box.innerHTML = results.map((result) => `
      <button class="ws-result" data-result-path="${esc(result.path)}" data-result-line="${result.line}">
        <span class="ws-result-path">${esc(result.path)}<span class="ws-result-line">:${result.line}</span></span>
        <span class="ws-result-text">${esc(result.text.slice(0, 140))}</span>
      </button>`).join('');
  }

  /* ---------------- preview ---------------- */

  function buildPreviewDoc() {
    const byPath = new Map(ws.files.filter((f) => !f.isDir).map((f) => [f.path, f]));
    let entryPath = byPath.has('index.html') ? 'index.html' : null;
    if (!entryPath) {
      entryPath = Array.from(byPath.keys()).filter((path) => extension(path) === 'html').sort((a, b) => a.length - b.length)[0] || null;
    }
    if (!entryPath) return null;

    const entry = byPath.get(entryPath);
    const parser = new DOMParser();
    const doc = parser.parseFromString(entry.content, 'text/html');

    for (const link of Array.from(doc.querySelectorAll('link[href]'))) {
      const rel = (link.getAttribute('rel') || '').toLowerCase();
      if (!rel.includes('stylesheet')) {
        if (rel.includes('icon')) link.remove();
        continue;
      }
      const target = resolvePath(entryPath, link.getAttribute('href'));
      const file = target ? byPath.get(target) : null;
      if (file && file.encoding === 'utf8') {
        const style = doc.createElement('style');
        style.textContent = rewriteCss(file.content, file.path, byPath);
        link.replaceWith(style);
      }
    }

    for (const style of Array.from(doc.querySelectorAll('style'))) {
      style.textContent = rewriteCss(style.textContent || '', entryPath, byPath);
    }

    for (const script of Array.from(doc.querySelectorAll('script[src]'))) {
      const target = resolvePath(entryPath, script.getAttribute('src'));
      const file = target ? byPath.get(target) : null;
      if (file && file.encoding === 'utf8') {
        script.removeAttribute('src');
        script.textContent = file.content;
      }
    }

    for (const image of Array.from(doc.querySelectorAll('img[src]'))) {
      const target = resolvePath(entryPath, image.getAttribute('src'));
      const file = target ? byPath.get(target) : null;
      if (file) image.setAttribute('src', dataUrlFor(file));
    }

    const bridge = doc.createElement('script');
    bridge.textContent = `(function () {
  function send(level, args) {
    try {
      parent.postMessage({
        __pdl: 1,
        level: level,
        text: Array.prototype.map.call(args, function (value) {
          if (typeof value === 'string') return value;
          try { return JSON.stringify(value); } catch (error) { return String(value); }
        }).join(' ')
      }, '*');
    } catch (error) {}
  }
  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      send(level === 'info' ? 'log' : level, arguments);
      if (original) original.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (event) {
    send('error', [event.message + (event.lineno ? ' (line ' + event.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function (event) {
    send('error', ['Unhandled promise: ' + event.reason]);
  });
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      var method = (init && init.method) || 'GET';
      return origFetch.apply(this, arguments).then(function (res) {
        send('log', ['[NET] ' + method + ' ' + url + ' -> ' + res.status]);
        return res;
      }, function (err) {
        send('error', ['[NET] ' + method + ' ' + url + ' FAILED: ' + err]);
        throw err;
      });
    };
  }
  document.addEventListener('click', function (event) {
    var anchor = event.target && event.target.closest ? event.target.closest('a') : null;
    if (anchor && anchor.href && /^https?:/i.test(anchor.href)) {
      event.preventDefault();
      parent.postMessage({ __pdl: 1, type: 'open', href: anchor.href }, '*');
    }
  }, true);
})();`;
    (doc.head || doc.documentElement).prepend(bridge);

    return '<!doctype html>\n' + doc.documentElement.outerHTML;
  }

  function rewriteCss(text, cssPath, byPath) {
    return String(text).replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, quote, ref) => {
      if (/^(data:|https?:|blob:|\/\/|#)/i.test(ref)) return match;
      const target = resolvePath(cssPath, ref);
      const file = target ? byPath.get(target) : null;
      if (!file) return match;
      return `url("${dataUrlFor(file)}")`;
    });
  }

  function dataUrlFor(file) {
    if (file.encoding === 'base64') {
      return `data:${mimeFor(file.path)};base64,${file.content}`;
    }
    if (extension(file.path) === 'svg') {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`;
    }
    return `data:${mimeFor(file.path)};charset=utf-8,${encodeURIComponent(file.content)}`;
  }

  async function openPreview() {
    await flushPending();
    const html = buildPreviewDoc();
    if (!html) {
      toast('Add an index.html to preview this project');
      return;
    }
    const panel = $('#wsPreview');
    if (!panel) return;

    ws.previewOpen = true;
    panel.hidden = false;
    setDevice(ws.device);
    clearConsole();
    addConsole('system', 'Preview started');
    setPreviewDoc(html);
  }

  function setPreviewDoc(html) {
    const frame = $('#wsFrame');
    if (!frame) return;
    frame.srcdoc = html;
  }

  async function refreshPreview() {
    await flushPending();
    const html = buildPreviewDoc();
    if (!html) return;
    const frame = $('#wsFrame');
    if (!frame) return;
    frame.srcdoc = '';
    setTimeout(() => { frame.srcdoc = html; addConsole('system', 'Reloaded'); }, 60);
  }

  function closePreview() {
    const panel = $('#wsPreview');
    if (!panel) return;
    panel.hidden = true;
    ws.previewOpen = false;
    const frame = $('#wsFrame');
    if (frame) frame.srcdoc = '';
  }

  function setDevice(device) {
    ws.device = device;
    const wrap = $('#wsFrameWrap');
    if (wrap) {
      wrap.className = 'ws-frame-wrap device-' + device + (ws.landscape && device !== 'desktop' ? ' is-landscape' : '');
    }
    const orientBtn = $('#wsOrientBtn');
    if (orientBtn) orientBtn.textContent = ws.landscape ? 'Landscape' : 'Portrait';
    $$('.ws-device[data-device]').forEach((button) => button.classList.toggle('is-active', button.dataset.device === device));
  }

  function onPreviewMessage(event) {
    const data = event.data;
    if (!data || data.__pdl !== 1) return;
    if (data.type === 'open' && data.href) {
      const link = document.createElement('a');
      link.href = data.href;
      link.target = '_blank';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }
    addConsole(data.level || 'log', data.text || '');
  }

  function clearConsole() {
    const body = $('#wsConsoleBody');
    if (body) body.innerHTML = '';
    ws.consoleLines = 0;
    const count = $('#wsConsoleCount');
    if (count) count.textContent = '0';
  }

  function addConsole(level, text) {
    const body = $('#wsConsoleBody');
    if (!body) return;
    const line = document.createElement('div');
    line.className = 'ws-console-line ' + level;
    line.textContent = text || '(empty)';
    body.appendChild(line);
    ws.consoleLines += 1;
    const count = $('#wsConsoleCount');
    if (count) count.textContent = String(ws.consoleLines);
    body.scrollTop = body.scrollHeight;
  }

  /* ---------------- menus / sheets ---------------- */

  function openSheet(title, html) {    const wrap = $('#wsSheet');
    if (!wrap) return;
    $('#wsSheetTitle').textContent = title;
    $('#wsSheetBody').innerHTML = html;
    wrap.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    const wrap = $('#wsSheet');
    if (!wrap) return;
    wrap.hidden = true;
    $('#wsSheetBody').innerHTML = '';
    document.body.style.overflow = ws.project ? 'hidden' : '';
  }

  function confirmSheet(title, message, confirmLabel, danger) {
    return new Promise((resolve) => {
      openSheet(title, `
        <p class="lede">${esc(message)}</p>
        <div class="btn-row">
          <button class="ws-btn ghost" id="wsCancel">Cancel</button>
          <button class="ws-btn ${danger ? 'danger' : 'primary'}" id="wsConfirm">${esc(confirmLabel)}</button>
        </div>
      `);
      const done = (value) => { closeSheet(); resolve(value); };
      $('#wsConfirm').addEventListener('click', () => done(true));
      $('#wsCancel').addEventListener('click', () => done(false));
      $('#wsSheet').querySelector('.ws-sheet-backdrop').addEventListener('click', () => done(false), { once: true });
    });
  }

  function openCreateMenu() {
    openSheet('Add to project', `
      <div class="ws-menu">
        <button class="ws-menu-item" data-create="file">${icon('plus')} <span><strong>New file</strong><small>Create a text file at any path</small></span></button>
        <button class="ws-menu-item" data-create="folder">${icon('folder')} <span><strong>New folder</strong><small>Group files inside the project</small></span></button>
        <button class="ws-menu-item" data-create="import">${icon('download')} <span><strong>Import files</strong><small>Pick documents or media from this device</small></span></button>
        <button class="ws-menu-item" data-create="zip">${icon('cube')} <span><strong>Import ZIP</strong><small>Bring in an exported project or repo archive</small></span></button>
      </div>
    `);
  }

  function openProjectMenu() {
    openSheet('Project', `
      <div class="kv"><span>Name</span><span>${esc(ws.project.name)}</span></div>
      <div class="kv"><span>Type</span><span>${esc(ws.project.type)}</span></div>
      <div class="kv"><span>Files</span><span>${ws.files.filter((f) => !f.isDir).length}</span></div>
      <div class="ws-menu" style="margin-top:12px">
        <button class="ws-menu-item" data-menu-action="find">${icon('search')} <span><strong>Find in file</strong><small>Search or replace inside the open file</small></span></button>
        <button class="ws-menu-item" data-menu-action="search">${icon('folder')} <span><strong>Search in project</strong><small>Find text across every file</small></span></button>
        <button class="ws-menu-item" data-menu-action="run-js">${icon('play')} <span><strong>Run active JS in sandbox</strong><small>Execute current .js file safely</small></span></button>
        <button class="ws-menu-item" data-menu-action="history">${icon('refresh')} <span><strong>File history &amp; restore</strong><small>Inspect previous edits of active file</small></span></button>
        <button class="ws-menu-item" data-menu-action="format">${icon('code')} <span><strong>Format JSON</strong><small>Pretty-print the active JSON file</small></span></button>
        <button class="ws-menu-item" data-menu-action="export-zip">${icon('download')} <span><strong>Export project ZIP</strong><small>Download or save archive to device</small></span></button>
        <button class="ws-menu-item" data-menu-action="goto-ai">${icon('agents')} <span><strong>Open in AI Lab</strong><small>Collaborate with the 4 AI agents</small></span></button>
        <button class="ws-menu-item" data-menu-action="goto-doctor">${icon('shield')} <span><strong>Run Project Doctor</strong><small>Scan for bugs, secrets and broken assets</small></span></button>
        <button class="ws-menu-item" data-menu-action="rename-project">${icon('settings')} <span><strong>Project details</strong><small>Rename and inspect storage</small></span></button>
        <button class="ws-menu-item danger" data-menu-action="delete-project">${icon('trash')} <span><strong>Delete project</strong><small>Removes every file on this device</small></span></button>
      </div>
    `);
  }

  function openFileMenu(path) {
    openSheet(basename(path), `
      <div class="kv"><span>Path</span><span>${esc(path)}</span></div>
      <div class="kv"><span>Size</span><span>${formatBytes(new Blob([(ws.files.find((f) => f.path === path) || {}).content || '']).size)}</span></div>
      <div class="ws-menu" style="margin-top:12px">
        <button class="ws-menu-item" data-file-action="history" data-file-path="${esc(path)}">${icon('refresh')} <span><strong>Version history</strong><small>Restore a previous snapshot</small></span></button>
        <button class="ws-menu-item" data-file-action="rename" data-file-path="${esc(path)}">${icon('code')} <span><strong>Rename or move</strong><small>Change the file path</small></span></button>
        <button class="ws-menu-item danger" data-file-action="delete" data-file-path="${esc(path)}">${icon('trash')} <span><strong>Delete file</strong><small>This cannot be undone</small></span></button>
      </div>
    `);
  }

  async function openHistorySheet(path) {
    if (!path || !window.PDLVault) { toast('Open a file first'); return; }
    const snaps = await window.PDLVault.listFileHistory(ws.project.id, path);
    if (!snaps.length) {
      openSheet(`History · ${basename(path)}`, `<p class="lede">No previous snapshots recorded for <code>${esc(path)}</code> yet. Snapshots are saved automatically when you edit or apply AI diffs.</p>`);
      return;
    }
    openSheet(`History · ${basename(path)}`, `
      <p class="lede">Restore a previous snapshot of <strong>${esc(path)}</strong>:</p>
      <div class="ws-menu">
        ${snaps.map((s) => `
          <button class="ws-menu-item" data-restore-snap="${esc(s.id)}" data-restore-path="${esc(path)}">
            ${icon('refresh')}
            <span>
              <strong>${new Date(s.at).toLocaleString()} · ${esc(s.source || 'edit')}</strong>
              <small>${s.content.length} chars · tap to restore</small>
            </span>
          </button>`).join('')}
      </div>
    `);
    $$('[data-restore-snap]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const snap = snaps.find((x) => x.id === btn.dataset.restoreSnap);
        if (!snap) return;
        await window.PDLVault.writeProjectFile(ws.project.id, path, snap.content, { source: 'restore' });
        ws.states.delete(path);
        await refreshFiles();
        openFile(path);
        closeSheet();
        toast('Snapshot restored');
      });
    });
  }

  async function runActiveJsInSandbox() {
    if (!ws.active || !/\.(js|mjs|cjs)$/i.test(ws.active)) {
      toast('Open a .js file first');
      return;
    }
    await flushPending();
    const code = ws.editor.state.doc.toString();
    const res = await window.PDLDoctor.runInSandbox(code);
    const out = res.logs.map((l) => `[${l.level}] ${l.text}`).join('\n') || '(no console output)';
    openSheet(`Sandbox · ${basename(ws.active)}`, `
      <p class="lede">Executed in an isolated <code>sandbox="allow-scripts"</code> iframe:</p>
      <pre class="mono" style="white-space:pre-wrap;font-size:11.5px;background:rgba(255,255,255,.04);padding:12px;border-radius:12px;max-height:50dvh;overflow:auto">${esc(out)}</pre>
    `);
  }

  function openStorage() {
    const files = ws.files.filter((f) => !f.isDir);
    const bytes = files.reduce((total, file) => total + (file.encoding === 'base64' ? file.content.length * 0.75 : new Blob([file.content]).size), 0);
    openSheet('Project details', `
      <div class="field">
        <label for="wsProjectName">Project name</label>
        <input id="wsProjectName" value="${esc(ws.project.name)}" maxlength="60" />
      </div>
      <div class="kv"><span>Files</span><span>${files.length}</span></div>
      <div class="kv"><span>Size</span><span>${formatBytes(bytes)}</span></div>
      <div class="kv"><span>Storage</span><span>IndexedDB · on device</span></div>
      <button class="ws-btn primary full" id="wsProjectRename">Save name</button>
    `);
    $('#wsProjectRename').addEventListener('click', () => {
      const name = $('#wsProjectName').value.trim();
      if (!name) return;
      const list = loadProjects();
      const project = list.find((p) => p.id === ws.project.id);
      if (project) {
        project.name = name;
        project.updatedAt = Date.now();
        saveProjects(list);
        ws.project.name = name;
        $('#wsName').textContent = name;
        touchProject();
        closeSheet();
        toast('Project renamed');
        window.dispatchEvent(new CustomEvent('pdl:refresh-projects'));
      }
    });
  }

  function formatActiveJson() {
    const path = ws.active;
    if (!path) { toast('Open a JSON file first'); return; }
    if (extension(path) !== 'json') { toast('JSON formatting only in this milestone'); return; }
    try {
      const current = ws.editor.state.doc.toString();
      const pretty = JSON.stringify(JSON.parse(current), null, 2);
      ws.editor.dispatch({ changes: { from: 0, to: ws.editor.state.doc.length, insert: pretty } });
      flushPending();
      toast('JSON formatted');
    } catch (error) {
      toast('Invalid JSON: ' + error.message);
    }
  }

  async function deleteProject() {
    const ok = await confirmSheet('Delete project?', `Delete “${ws.project.name}” and every file stored on this device?`, 'Delete project', true);
    if (!ok) return;
    await deleteProjectFiles(ws.project.id);
    const list = loadProjects().filter((p) => p.id !== ws.project.id);
    saveProjects(list);
    toastRoot('Project deleted');
    const hadHistory = ws.historyEntry;
    ws.historyEntry = false;
    unmountShell();
    if (hadHistory) {
      try { history.back(); } catch { /* ignore */ }
    }
    window.dispatchEvent(new CustomEvent('pdl:refresh-projects'));
  }

  /* ---------------- drawer ---------------- */

  function openDrawer() {
    const drawer = $('#wsDrawer');
    const scrim = $('.ws-scrim');
    if (!drawer) return;
    drawer.classList.add('is-open');
    if (scrim) scrim.hidden = false;
  }

  function closeDrawer() {
    const drawer = $('#wsDrawer');
    const scrim = $('.ws-scrim');
    if (!drawer) return;
    drawer.classList.remove('is-open');
    if (scrim) scrim.hidden = true;
  }

  /* ---------------- toast ---------------- */

  function toast(message) {
    const el = $('#wsToast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(ws.toastTimer);
    ws.toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { el.hidden = true; }, 200);
    }, 2400);
  }

  function toastRoot(message) {
    if (window.PDLNotify) window.PDLNotify(message);
  }

  /* ---------------- events ---------------- */

  function onRootClick(event) {
    const target = event.target;
    if (!target.closest || !target.closest('#workspaceRoot')) return;

    const sheetCloseButton = target.closest('[data-sheet-close]');
    if (sheetCloseButton) { closeSheet(); return; }

    const device = target.closest('[data-device]');
    if (device) { setDevice(device.dataset.device); return; }

    const wsAction = target.closest('[data-ws]');
    if (wsAction) {
      switch (wsAction.dataset.ws) {
        case 'close': requestClose(); break;
        case 'drawer': openDrawer(); break;
        case 'drawer-close': closeDrawer(); break;
        case 'preview': openPreview(); break;
        case 'close-preview': closePreview(); break;
        case 'refresh-preview': refreshPreview(); break;
        case 'toggle-orient':
          ws.landscape = !ws.landscape;
          setDevice(ws.device);
          break;
        case 'menu': openProjectMenu(); break;
        case 'add': openCreateMenu(); break;
        case 'import-files': $('#wsFileInput').click(); break;
        case 'import-zip': $('#wsZipInput').click(); break;
        case 'console-toggle': {
          const consoleEl = $('#wsConsole');
          if (consoleEl) consoleEl.classList.toggle('is-collapsed');
          break;
        }
        case 'console-clear': clearConsole(); break;
        default: break;
      }
      return;
    }

    const create = target.closest('[data-create]');
    if (create) {
      closeSheet();
      if (create.dataset.create === 'file') createFile();
      else if (create.dataset.create === 'folder') createFolder();
      else if (create.dataset.create === 'import') $('#wsFileInput').click();
      else if (create.dataset.create === 'zip') $('#wsZipInput').click();
      return;
    }

    const menuAction = target.closest('[data-menu-action]');
    if (menuAction) {
      const action = menuAction.dataset.menuAction;
      if (action === 'find') { closeSheet(); setTimeout(openFind, 80); }
      else if (action === 'search') { closeSheet(); setTimeout(openSearch, 80); }
      else if (action === 'run-js') { closeSheet(); setTimeout(runActiveJsInSandbox, 80); }
      else if (action === 'history') { closeSheet(); setTimeout(() => openHistorySheet(ws.active), 80); }
      else if (action === 'format') { closeSheet(); formatActiveJson(); }
      else if (action === 'export-zip') {
        closeSheet();
        flushPending().then(() => window.PDLVault.exportProjectZip(ws.project.id, ws.project.name))
          .then(() => toast('Project ZIP exported'))
          .catch((e) => toast(e.message || 'Export failed'));
      }
      else if (action === 'goto-ai') {
        closeSheet();
        requestClose();
        window.dispatchEvent(new CustomEvent('pdl:navigate', { detail: { view: 'ai', projectId: ws.project.id } }));
      }
      else if (action === 'goto-doctor') {
        closeSheet();
        requestClose();
        window.dispatchEvent(new CustomEvent('pdl:open-tool', { detail: { tool: 'doctor', projectId: ws.project.id } }));
      }
      else if (action === 'rename-project') { closeSheet(); setTimeout(openStorage, 80); }
      else if (action === 'delete-project') { closeSheet(); setTimeout(deleteProject, 80); }
      return;
    }

    const fileAction = target.closest('[data-file-action]');
    if (fileAction) {
      const path = fileAction.dataset.filePath;
      const action = fileAction.dataset.fileAction;
      closeSheet();
      if (action === 'history') setTimeout(() => openHistorySheet(path), 80);
      else if (action === 'rename') setTimeout(() => renameEntry(path), 80);
      else if (action === 'delete') setTimeout(() => deleteEntry(path), 80);
      return;
    }

    const fileMenu = target.closest('[data-file-menu]');
    if (fileMenu) { event.stopPropagation(); openFileMenu(fileMenu.dataset.fileMenu); return; }

    const closeFile = target.closest('[data-close-tab]');
    if (closeFile) { closeTab(closeFile.dataset.closeTab); return; }

    const tab = target.closest('[data-tab]');
    if (tab) { openFile(tab.dataset.tab); return; }

    const result = target.closest('[data-result-path]');
    if (result) {
      closeSheet();
      setTimeout(() => openFile(result.dataset.resultPath, { line: Number(result.dataset.resultLine) || 1 }), 60);
      return;
    }

    const dir = target.closest('[data-dir]');
    if (dir) {
      const path = dir.dataset.dir;
      if (ws.collapsed.has(path)) ws.collapsed.delete(path);
      else ws.collapsed.add(path);
      renderTree();
      return;
    }

    const open = target.closest('[data-open]');
    if (open) { openFile(open.dataset.open); return; }
  }

  document.addEventListener('click', onRootClick);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const sheet = $('#wsSheet');
    if (sheet && !sheet.hidden) {
      const cancel = sheet.querySelector('#wsPathCancel, #wsCancel');
      if (cancel) cancel.click();
      else closeSheet();
      return;
    }
    const preview = $('#wsPreview');
    if (preview && !preview.hidden) { closePreview(); return; }
    const drawer = $('#wsDrawer');
    if (drawer && drawer.classList.contains('is-open')) { closeDrawer(); }
  });

  function onPopState() {
    if (ws.project) {
      ws.historyEntry = false;
      flushPending().finally(finishClose);
    }
  }
  window.addEventListener('popstate', onPopState);

  window.addEventListener('beforeunload', () => {
    flushPending();
  });

  window.addEventListener('pdl:workspace-reload', async (event) => {
    const pid = event.detail && event.detail.projectId;
    if (!ws.project || (pid && pid !== ws.project.id)) return;
    ws.states.clear();
    await refreshFiles();
    if (ws.active && ws.editor) {
      ws.editor.setState(getState(ws.active));
    }
  });

  window.addEventListener('pdl:theme-change', () => {
    if (!ws.editor || !ws.themeCompartment) return;
    ws.editor.dispatch({
      effects: ws.themeCompartment.reconfigure(currentThemeExtensions())
    });
    ws.states.clear();
  });

  window.PDLWorkspace = {
    open: openProject,
    close: requestClose,
    isOpen: () => !!ws.project
  };
})();
