/* Pocket Developer Lab — xterm.js terminal + WebSocket execution backend */
(function () {
  'use strict';

  const CONFIG_KEY = 'pdl.term.config.v1';
  const HISTORY_KEY = 'pdl.term.history.v1';
  const TOKEN_SECRET = 'pdl.terminal.token';
  const MAX_HISTORY = 120;

  const runtime = {
    ready: false,
    started: false,
    term: null,
    fit: null,
    ws: null,
    status: 'local',
    config: { url: '', token: '' },
    tokenReady: false,
    projectId: null,
    localCwd: '/',
    remoteCwd: '.',
    line: '',
    history: [],
    historyIndex: 0,
    running: false,
    pendingId: null,
    queue: null,
    manualClose: false,
    connectTimer: null,
    lastChar: '\n',
    resizeObserver: null
  };

  const LOCAL_META = new Set(['help', 'clear', 'cls', 'backend', 'connect', 'disconnect', 'reconnect', 'history', 'projects', 'use', 'pwd', 'ls', 'dir', 'cd', 'cat', 'type', 'grep', 'touch', 'mkdir', 'rm', 'echo']);
  const DOCTOR_COMMANDS = new Set(['git', 'gh', 'node', 'eval', 'test', 'doctor', 'export', 'tree']);

  function $(selector) { return document.querySelector(selector); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch { return fallback; }
  }

  function saveHistory() {
    runtime.history = runtime.history.slice(-MAX_HISTORY);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(runtime.history)); } catch { /* ignore */ }
  }

  function loadConfig() {
    const cfg = readJson(CONFIG_KEY, null);
    runtime.config = {
      url: cfg && typeof cfg.url === 'string' ? cfg.url : '',
      token: ''
    };
    runtime.history = readJson(HISTORY_KEY, []);
    if (!Array.isArray(runtime.history)) runtime.history = [];

    const legacyToken = cfg && typeof cfg.token === 'string' ? cfg.token : '';
    const hydrate = async () => {
      try {
        if (legacyToken) {
          // One-time migration: move old plaintext tokens into the encrypted vault.
          await window.PDLVault.saveSecret(TOKEN_SECRET, legacyToken);
          runtime.config.token = legacyToken;
          saveConfig();
        } else {
          runtime.config.token = await window.PDLVault.getSecret(TOKEN_SECRET);
        }
      } catch { runtime.config.token = legacyToken || ''; }
      runtime.tokenReady = true;
      if (runtime.started && runtime.status === 'local' && runtime.config.url && runtime.config.token) {
        connect({ silent: true });
      }
    };
    if (window.PDLVault) hydrate();
    else runtime.tokenReady = true;
  }

  function saveConfig() {
    // Only the URL is persisted here; the token lives in the encrypted vault.
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify({ url: runtime.config.url })); } catch { /* ignore */ }
  }

  function project() {
    const projects = window.PDLVault ? window.PDLVault.loadProjects() : [];
    if (runtime.projectId) {
      const found = projects.find((p) => p.id === runtime.projectId);
      if (found) return found;
    }
    return projects[0] || null;
  }

  function projectFiles() {
    const active = project();
    if (!active) return Promise.resolve([]);
    return window.PDLVault.listProjectFiles(active.id).catch(() => []);
  }

  /* ------------------------------ writing ------------------------------ */

  function write(data) {
    if (!runtime.term || data == null || data === '') return;
    const text = String(data);
    runtime.lastChar = text[text.length - 1];
    runtime.term.write(text);
  }

  function newlineIfNeeded() {
    if (runtime.lastChar !== '\n' && runtime.lastChar !== '\r') write('\r\n');
  }

  function paint(code, text) {
    const open = `\x1b[38;5;${code}m`;
    return text == null || text === '' ? open : `${open}${text}\x1b[0m`;
  }
  function dim(text) { return paint(245, text); }
  function green(text) { return paint(114, text); }
  function blue(text) { return paint(111, text); }
  function red(text) { return paint(203, text); }
  function yellow(text) { return paint(221, text); }

  function printLine(text, color) {
    newlineIfNeeded();
    write((color || '') + text + '\x1b[0m\r\n');
  }

  function promptLabel() {
    if (runtime.status === 'connected') {
      return `${green('remote')}:${blue(runtime.remoteCwd || '.')}$ `;
    }
    const active = project();
    const name = active ? active.name.replace(/\s+/g, '-').toLowerCase() : 'no-project';
    return `${green('pdl')}:${blue(name + ':' + runtime.localCwd)}$ `;
  }

  function prompt() {
    write('\r\n' + promptLabel());
    runtime.lastChar = ' ';
  }

  function banner() {
    write(
      `${green('Pocket Developer Lab')} ${dim('Terminal · xterm.js')}\r\n` +
      `${dim('Local project shell is always available. Connect a WebSocket backend for real git / npm / python.')}\r\n` +
      `${dim('Type "help" for commands, "backend" to configure the execution server.')}\r\n`
    );
    runtime.lastChar = '\n';
  }

  /* ------------------------------ status ------------------------------- */

  const STATUS_LABEL = {
    local: 'Local project shell',
    connecting: 'Connecting…',
    connected: 'Backend connected',
    error: 'Backend unreachable'
  };

  function setStatus(status, detail) {
    runtime.status = status;
    const dot = $('#termDot');
    const label = $('#termStatus');
    if (dot) {
      dot.className = 'term-dot ' + status;
      dot.title = detail || STATUS_LABEL[status] || status;
    }
    if (label) {
      const host = runtime.config.url ? runtime.config.url.replace(/^wss?:\/\//, '').split('/')[0] : '';
      label.textContent = detail || `${STATUS_LABEL[status] || status}${status === 'connected' && host ? ' · ' + host : ''}`;
    }
    const connectBtn = $('#termBackendBtn');
    if (connectBtn) {
      connectBtn.textContent = status === 'connected' ? 'Backend · on' : 'Backend';
      connectBtn.classList.toggle('is-on', status === 'connected');
    }
  }

  /* --------------------------- websocket layer -------------------------- */

  function connect({ silent = false } = {}) {
    const url = runtime.config.url.trim();
    const token = runtime.config.token.trim();
    if (!url || !token) {
      if (!silent) openBackendSheet();
      return;
    }
    if (!/^wss?:\/\//i.test(url)) {
      printLine('Backend URL must start with ws:// or wss://', red());
      return;
    }
    if (location.protocol === 'https:' && url.startsWith('ws://') && !/^ws:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(url)) {
      printLine('This page is HTTPS, so browsers block insecure ws:// backends. Use wss:// or a 127.0.0.1 tunnel.', red());
      return;
    }

    disconnect({ quiet: true });
    runtime.manualClose = false;
    setStatus('connecting');

    let socket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      setStatus('error');
      printLine(`Could not open WebSocket: ${error.message}`, red());
      return;
    }
    runtime.ws = socket;

    runtime.connectTimer = setTimeout(() => {
      if (runtime.ws === socket && runtime.status === 'connecting') {
        try { socket.close(); } catch { /* ignore */ }
        setStatus('error');
        printLine('Connection timed out. Is the backend running and reachable?', red());
        promptIfIdle();
      }
    }, 10000);

    socket.addEventListener('open', () => {
      clearTimeout(runtime.connectTimer);
      try { socket.send(JSON.stringify({ type: 'auth', token })); } catch { /* ignore */ }
    });

    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      handleMessage(message);
    });

    socket.addEventListener('close', () => {
      clearTimeout(runtime.connectTimer);
      const wasConnected = runtime.status === 'connected';
      runtime.ws = null;
      runtime.running = false;
      runtime.pendingId = null;
      if (runtime.manualClose) {
        setStatus('local');
        return;
      }
      if (runtime.status !== 'error') setStatus('local');
      if (wasConnected) {
        printLine('Backend disconnected. Local project shell is active again.', yellow());
        promptIfIdle();
      }
    });

    socket.addEventListener('error', () => {
      if (runtime.status === 'connecting') {
        setStatus('error');
        newlineIfNeeded();
        write(red('Could not reach ' + url) + '\r\n');
        write(dim('Check the URL, the token, and that the server is running. Tap "Backend" for setup.') + '\r\n');
        promptIfIdle();
      }
    });
  }

  function disconnect({ quiet = false } = {}) {
    runtime.manualClose = true;
    clearTimeout(runtime.connectTimer);
    if (runtime.ws) {
      try { runtime.ws.close(); } catch { /* ignore */ }
      runtime.ws = null;
    }
    runtime.running = false;
    runtime.pendingId = null;
    setStatus('local');
    if (!quiet) printLine('Backend disconnected.', yellow());
  }

  function sendRun(line) {
    const socket = runtime.ws;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      printLine('Backend is not connected. Run "connect", or use local commands.', red());
      prompt();
      return;
    }
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    runtime.pendingId = id;
    runtime.running = true;
    try {
      socket.send(JSON.stringify({ type: 'run', id, command: line }));
    } catch (error) {
      runtime.running = false;
      printLine('Send failed: ' + error.message, red());
      prompt();
    }
  }

  function handleMessage(message) {
    if (message.type === 'ready') {
      clearTimeout(runtime.connectTimer);
      runtime.remoteCwd = message.cwd || '.';
      setStatus('connected');
      printLine(`Connected. Workspace: ${runtime.remoteCwd}`, green());
      const total = (message.commands || []).length;
      write(dim(`Allowed: git, npm, node, python3, ls, cat… (${total} commands)`) + dim(' · Type "help" for the local cheat-sheet.') + '\r\n');
      if (runtime.queue) {
        const line = runtime.queue;
        runtime.queue = null;
        sendRun(line);
      } else {
        promptIfIdle();
      }
      return;
    }
    if (message.type === 'chunk') {
      if (runtime.pendingId && message.id && message.id !== runtime.pendingId) return;
      write(message.data || '');
      return;
    }
    if (message.type === 'exit') {
      if (runtime.pendingId && message.id && message.id !== runtime.pendingId) return;
      if (message.cwd) runtime.remoteCwd = message.cwd;
      runtime.running = false;
      runtime.pendingId = null;
      if (message.code) printLine(`[exit ${message.code}]`, yellow());
      prompt();
      return;
    }
    if (message.type === 'error') {
      if (message.id && runtime.pendingId && message.id !== runtime.pendingId) return;
      if (!message.id && !runtime.pendingId) {
        setStatus('error');
        printLine(message.message || 'Backend error.', red());
        if (!runtime.running) promptIfIdle();
        return;
      }
      runtime.running = false;
      runtime.pendingId = null;
      printLine(message.message || 'Backend error.', red());
      prompt();
      return;
    }
  }

  function promptIfIdle() {
    if (!runtime.running) prompt();
  }

  /* --------------------------- local shell ----------------------------- */

  function compact(value) {
    if (value < 1024) return value + 'B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + 'K';
    return (value / 1024 / 1024).toFixed(1) + 'M';
  }

  function splitLocal(line) {
    const out = [];
    let current = '';
    let quote = null;
    let escaped = false;
    for (const ch of line) {
      if (escaped) { current += ch; escaped = false; continue; }
      if (ch === '\\' && quote !== '\'') { escaped = true; continue; }
      if (quote) {
        if (ch === quote) quote = null;
        else current += ch;
        continue;
      }
      if (ch === '"' || ch === '\'') { quote = ch; continue; }
      if (ch === ' ' || ch === '\t') {
        if (current) { out.push(current); current = ''; }
        continue;
      }
      current += ch;
    }
    if (current) out.push(current);
    return out;
  }

  function normalizePath(base, target) {
    const raw = String(target == null ? '' : target).replace(/\\/g, '/');
    const start = raw.startsWith('/') ? [] : String(base || '/').split('/').filter(Boolean);
    for (const segment of raw.split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..') start.pop();
      else start.push(segment);
    }
    return '/' + start.join('/');
  }

  function helpText() {
    printLine('Local project shell', green());
    const rows = [
      ['ls [path]', 'list project files'],
      ['cd <path>', 'change the virtual project directory'],
      ['cat <path>', 'print a project file'],
      ['grep <text>', 'search every text file'],
      ['touch <path>', 'create an empty file'],
      ['mkdir <path>', 'create a folder entry'],
      ['rm <path>', 'delete a project file'],
      ['echo <text>', 'print text'],
      ['projects / use <n>', 'list or switch projects'],
      ['git status', 'real local changes vs the GitHub baseline'],
      ['node <file.js>', 'run JS in the isolated sandbox'],
      ['test / doctor', 'run the test suite or static scan'],
      ['clear', 'clear the screen'],
      ['backend', 'configure the WebSocket server'],
      ['connect / disconnect', 'manage the backend connection']
    ];
    for (const [cmd, desc] of rows) printLine('  ' + cmd.padEnd(22) + dim(desc));
    printLine('Backend-only: git clone/commit/push, npm, npx, python3, pip, curl, java, gradle…', dim(''));
    printLine('Start server/terminal-server.mjs, then run: backend', yellow());
  }

  async function runLocal(line, parts) {
    const cmd = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const active = project();

    if (cmd === 'help') { helpText(); return; }
    if (cmd === 'history') {
      runtime.history.slice(-30).forEach((item, index) => printLine(String(index + 1).padStart(3) + '  ' + item));
      return;
    }
    if (cmd === 'projects') {
      const projects = window.PDLVault.loadProjects();
      if (!projects.length) { printLine('No projects yet. Create one in the Projects tab.', yellow()); return; }
      projects.forEach((item, index) => printLine(`${item.id === (active && active.id) ? '*' : ' '} ${index + 1}. ${item.name}  ${dim(item.id)}`));
      printLine('Switch with: use <number|name>', dim(''));
      return;
    }
    if (cmd === 'use') {
      const query = args.join(' ').trim();
      if (!query) { printLine('Usage: use <number|name|id>', red()); return; }
      const projects = window.PDLVault.loadProjects();
      const index = Number(query);
      const found = Number.isInteger(index) && index >= 1 && index <= projects.length
        ? projects[index - 1]
        : projects.find((p) => p.id === query || p.name.toLowerCase() === query.toLowerCase());
      if (!found) { printLine('Project not found: ' + query, red()); return; }
      runtime.projectId = found.id;
      runtime.localCwd = '/';
      printLine(`Switched to ${found.name}`, green());
      return;
    }

    if (!active) {
      printLine('No project selected. Create one in the Projects tab, then run "projects".', yellow());
      return;
    }

    if (DOCTOR_COMMANDS.has(cmd)) {
      if (!window.PDLDoctor?.execCommand) { printLine('Local command engine unavailable.', red()); return; }
      const rows = await window.PDLDoctor.execCommand(active.id, line);
      const colors = { error: red(), warn: yellow(), info: green(), muted: dim() };
      for (const row of rows || []) {
        const text = typeof row === 'string' ? row : row.text;
        printLine(text, colors[row.level] || '');
      }
      return;
    }

    if (!LOCAL_META.has(cmd)) {
      printLine(`"${cmd}" needs the execution backend (real git/npm/python).`, yellow());
      printLine('Tap "Backend" to connect, or run "help" for local commands.', dim(''));
      if (runtime.config.url) {
        runtime.queue = line;
        connect({ silent: true });
      }
      return;
    }

    const files = await projectFiles();
    const byPath = new Map(files.filter((f) => !f.isDir).map((f) => [f.path, f]));

    if (cmd === 'pwd') { printLine('/workspace/' + active.name.replace(/\s+/g, '-').toLowerCase() + runtime.localCwd); return; }

    if (cmd === 'ls' || cmd === 'dir') {
      const target = normalizePath(runtime.localCwd, args[0] || '.');
      const prefix = target === '/' ? '' : target.slice(1) + '/';
      const entries = new Map();
      for (const file of files) {
        if (!file.path.startsWith(prefix)) continue;
        const rest = file.path.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf('/');
        if (slash >= 0) entries.set(rest.slice(0, slash) + '/', 'dir');
        else if (file.isDir) entries.set(rest + '/', 'dir');
        else entries.set(rest, `${compact((file.content || '').length)}${file.encoding === 'base64' ? ' bin' : ''}`);
      }
      if (!entries.size) { printLine('(empty)', dim('')); return; }
      for (const [name, meta] of [...entries.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (meta === 'dir') printLine(blue(name));
        else printLine(name + '  ' + dim(meta));
      }
      return;
    }

    if (cmd === 'cd') {
      const target = normalizePath(runtime.localCwd, args[0] || '/');
      if (target === '/') { runtime.localCwd = '/'; printLine('/', dim('')); return; }
      const prefix = target.slice(1) + '/';
      const exists = files.some((f) => (f.isDir && f.path === target.slice(1)) || f.path.startsWith(prefix));
      if (!exists) { printLine('No such directory: ' + target, red()); return; }
      runtime.localCwd = target;
      printLine(target, dim(''));
      return;
    }

    if (cmd === 'cat' || cmd === 'type') {
      if (!args[0]) { printLine('Usage: cat <path>', red()); return; }
      const target = normalizePath(runtime.localCwd, args[0]).slice(1);
      const file = byPath.get(target);
      if (!file) { printLine('No such file: ' + target, red()); return; }
      if (file.encoding === 'base64') { printLine(`[binary file: ${file.path}]`, yellow()); return; }
      newlineIfNeeded();
      write((file.content || '').replace(/\r?\n/g, '\r\n'));
      if (!/\r?\n$/.test(file.content || '')) write('\r\n');
      return;
    }

    if (cmd === 'grep') {
      const query = args.join(' ').trim();
      if (!query) { printLine('Usage: grep <text>', red()); return; }
      let hits = 0;
      for (const file of byPath.values()) {
        if (file.encoding !== 'utf8') continue;
        (file.content || '').split('\n').forEach((ln, index) => {
          if (ln.toLowerCase().includes(query.toLowerCase())) {
            hits += 1;
            if (hits <= 100) printLine(`${file.path}:${index + 1}: ${ln.trim()}`);
          }
        });
      }
      if (!hits) printLine('No matches.', dim(''));
      else if (hits > 100) printLine(`… ${hits - 100} more matches`, dim(''));
      return;
    }

    if (cmd === 'touch') {
      if (!args[0]) { printLine('Usage: touch <path>', red()); return; }
      const target = normalizePath(runtime.localCwd, args[0]).slice(1);
      await window.PDLVault.writeProjectFile(active.id, target, '', { source: 'terminal' });
      window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId: active.id } }));
      printLine('Created ' + target, green());
      return;
    }

    if (cmd === 'mkdir') {
      if (!args[0]) { printLine('Usage: mkdir <path>', red()); return; }
      const target = normalizePath(runtime.localCwd, args[0]).slice(1);
      await window.PDLVault.writeProjectFile(active.id, target, '', { isDir: true, source: 'terminal' });
      window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId: active.id } }));
      printLine('Created folder ' + target, green());
      return;
    }

    if (cmd === 'rm') {
      const recursive = args.includes('-r') || args.includes('-rf');
      const targetArg = args.find((a) => !a.startsWith('-'));
      if (!targetArg) { printLine('Usage: rm <path>  (rm -r <folder>)', red()); return; }
      const target = normalizePath(runtime.localCwd, targetArg).slice(1);
      const exact = files.find((f) => f.path === target);
      const children = files.filter((f) => f.path.startsWith(target + '/'));
      if (!exact && !children.length) { printLine('No such file: ' + target, red()); return; }
      if ((exact?.isDir || children.length) && !recursive) {
        printLine(target + ' is a directory. Use: rm -r ' + target, yellow());
        return;
      }
      for (const file of [exact, ...children].filter(Boolean)) {
        await window.PDLVault.deleteProjectFile(active.id, file.path);
      }
      window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId: active.id } }));
      printLine('Removed ' + target, green());
      return;
    }

    if (cmd === 'echo') { printLine(args.join(' ')); return; }
  }

  /* ------------------------------ command ------------------------------ */

  async function execute(rawLine, { echo = false } = {}) {
    const line = String(rawLine == null ? '' : rawLine).replace(/[\r\n]+$/, '');
    if (!line.trim()) { prompt(); return; }
    if (runtime.running) {
      printLine('A command is already running. Wait for it or press Ctrl+C.', yellow());
      return;
    }
    if (echo) {
      newlineIfNeeded();
      write(line + '\r\n');
      runtime.lastChar = '\n';
    }
    runtime.line = '';

    const trimmed = line.trim();
    const cmd = trimmed.split(/\s+/)[0].toLowerCase();
    const rest = trimmed.slice(cmd.length).trim();

    runtime.history.push(trimmed);
    runtime.historyIndex = runtime.history.length;
    saveHistory();

    if (cmd === 'clear' || cmd === 'cls') {
      runtime.term.clear();
      runtime.term.write('\x1b[2J\x1b[H');
      runtime.lastChar = '\n';
      prompt();
      return;
    }
    if (cmd === 'backend') { openBackendSheet(); return; }
    if (cmd === 'connect') { connect(); return; }
    if (cmd === 'disconnect') { disconnect(); prompt(); return; }
    if (cmd === 'reconnect') { connect(); return; }

    // A connected backend runs everything except the meta commands above.
    if (runtime.status === 'connected' && runtime.ws && runtime.ws.readyState === WebSocket.OPEN) {
      sendRun(trimmed);
      return;
    }

    const parts = splitLocal(trimmed);
    try {
      await runLocal(trimmed, parts);
    } catch (error) {
      printLine(error && error.message ? error.message : String(error), red());
    }
    // runLocal may have queued this line for a backend that is still connecting.
    if (runtime.queue && runtime.status !== 'connected') return;
    prompt();
  }

  function runShellLine() {
    if (runtime.running) {
      printLine('A command is already running. Press Ctrl+C to cancel.', yellow());
      return;
    }
    const line = runtime.line;
    runtime.line = '';
    write('\r\n');
    execute(line).catch((error) => {
      printLine(error && error.message ? error.message : String(error), red());
      prompt();
    });
  }

  /* ----------------------------- line input ---------------------------- */

  function handleData(data) {
    if (!runtime.term) return;
    if (runtime.running) {
      if (data === '\x03') {
        write('^C\r\n');
        const id = runtime.pendingId;
        runtime.running = false;
        runtime.pendingId = null;
        if (runtime.ws && runtime.ws.readyState === WebSocket.OPEN) {
          try { runtime.ws.send(JSON.stringify({ type: 'cancel', id })); } catch { /* ignore */ }
        }
        prompt();
      }
      return;
    }

    let i = 0;
    while (i < data.length) {
      const ch = data[i];

      if (ch === '\x1b') {
        const seq = data.slice(i, i + 3);
        if (seq === '\x1b[A') {
          if (runtime.history.length) {
            runtime.historyIndex = Math.max(0, Math.min(runtime.historyIndex, runtime.history.length) - 1);
            replaceLine(runtime.history[runtime.historyIndex] || '');
          }
          i += 3;
          continue;
        }
        if (seq === '\x1b[B') {
          runtime.historyIndex = Math.min(runtime.history.length, runtime.historyIndex + 1);
          replaceLine(runtime.history[runtime.historyIndex] || '');
          i += 3;
          continue;
        }
        if (seq === '\x1b[C' || seq === '\x1b[D') { i += 3; continue; }
        i += 1;
        continue;
      }

      if (ch === '\r' || ch === '\n') {
        if (ch === '\n' && data[i - 1] === '\r') { i += 1; continue; }
        runShellLine();
        i += 1;
        continue;
      }
      if (ch === '\x7f' || ch === '\b') {
        if (runtime.line.length) {
          runtime.line = runtime.line.slice(0, -1);
          write('\b \b');
        }
        i += 1;
        continue;
      }
      if (ch === '\x03') {
        write('^C\r\n');
        runtime.line = '';
        prompt();
        i += 1;
        continue;
      }
      if (ch === '\x0c') {
        runtime.term.clear();
        runtime.term.write('\x1b[2J\x1b[H');
        runtime.lastChar = '\n';
        prompt();
        i += 1;
        continue;
      }
      if (ch === '\t') {
        const match = ['help', 'clear', 'ls', 'cd', 'cat', 'grep', 'pwd', 'git status', 'node', 'test', 'doctor', 'backend', 'connect', 'disconnect', 'projects', 'use']
          .find((candidate) => candidate.startsWith(runtime.line));
        if (match && match !== runtime.line) replaceLine(match);
        i += 1;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 32) { i += 1; continue; }
      runtime.line += ch;
      write(ch);
      i += 1;
    }
  }

  function replaceLine(next) {
    let backspaces = '';
    for (let i = 0; i < runtime.line.length; i += 1) backspaces += '\b \b';
    write(backspaces + next);
    runtime.line = next;
  }

  /* ------------------------------- sheets ------------------------------ */

  function openBackendSheet() {
    if (!window.PDLShell?.openSheet) return;
    const cfg = runtime.config;
    window.PDLShell.openSheet('Terminal backend', `
      <p class="lede">The local project shell works offline. Real <b>git, npm and python</b> run through a small WebSocket server that you host — GitHub Pages is static, so it cannot execute processes by itself.</p>
      <div class="field">
        <label for="termUrl">WebSocket URL</label>
        <input id="termUrl" placeholder="wss://your-server.example.com/term" value="${esc(cfg.url)}" autocomplete="off" spellcheck="false" />
      </div>
      <div class="field">
        <label for="termToken">Access token</label>
        <input id="termToken" type="password" placeholder="${cfg.token ? 'Saved in the encrypted vault — leave blank to keep' : 'PDL_TERM_TOKEN value'}" autocomplete="off" spellcheck="false" />
      </div>
      <div class="btn-row">
        <button class="btn primary" id="termConnectBtn" type="button">Save &amp; connect</button>
        <button class="btn ghost" id="termDisconnectBtn" type="button">Disconnect</button>
      </div>
      <div class="term-setup">
        <div class="term-setup-head"><span>Run the server</span><button type="button" class="md-copy" data-copy-setup>Copy</button></div>
        <pre><code>PDL_TERM_TOKEN="your-secret" node server/terminal-server.mjs</code></pre>
        <p class="fine">Then enter <code>ws://127.0.0.1:7681/term</code> (desktop) or your <code>wss://</code> host (Android). Android blocks plain <code>ws://</code> except on loopback, so use TLS for a remote backend.</p>
      </div>
      <p class="fine">Commands run inside the server's workspace with an allowlist, timeout and output cap. Keep the token private — anyone with it can run those commands.</p>
    `);

    $('#termConnectBtn')?.addEventListener('click', async () => {
      runtime.config.url = ($('#termUrl')?.value || '').trim();
      const typed = ($('#termToken')?.value || '').trim();
      if (typed) {
        runtime.config.token = typed;
        try { await window.PDLVault.saveSecret(TOKEN_SECRET, typed); }
        catch { printLine('Token kept for this session only; the encrypted vault rejected it.', yellow()); }
      }
      if (!runtime.config.url) {
        printLine('Enter the WebSocket URL (for example ws://127.0.0.1:7681/term).', red());
        return;
      }
      if (!runtime.config.token) {
        printLine('Enter the PDL_TERM_TOKEN value to connect.', red());
        return;
      }
      saveConfig();
      window.PDLShell.closeSheet();
      printLine('Connecting to ' + runtime.config.url + ' …', dim(''));
      connect();
    });
    $('#termDisconnectBtn')?.addEventListener('click', () => {
      window.PDLShell.closeSheet();
      disconnect();
      prompt();
    });
    $('#sheetBody [data-copy-setup]')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      try {
        await navigator.clipboard.writeText('PDL_TERM_TOKEN="your-secret" node server/terminal-server.mjs');
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      } catch { btn.textContent = 'Copy failed'; }
    });
  }

  /* -------------------------------- mount ------------------------------ */

  function initTerminal() {
    if (runtime.term) return true;
    const host = $('#xtermHost');
    const api = window.PDLXterm;
    if (!host || !api || typeof api.Terminal !== 'function') {
      if (host) {
        host.innerHTML = '<div class="term-fallback">xterm.js failed to load. Check your connection and reload.</div>';
      }
      return false;
    }

    const term = new api.Terminal({
      convertEol: true,
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: 'ui-monospace, "SFMono-Regular", "JetBrains Mono", Menlo, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.28,
      letterSpacing: 0.1,
      scrollback: 4000,
      allowProposedApi: true,
      theme: {
        background: '#070b10',
        foreground: '#d8e0ea',
        cursor: '#3ddc97',
        cursorAccent: '#070b10',
        selectionBackground: 'rgba(61, 220, 151, 0.32)',
        black: '#0b1119',
        red: '#ff7b7b',
        green: '#3ddc97',
        yellow: '#ffd479',
        blue: '#7fb2ff',
        magenta: '#c792ea',
        cyan: '#67e8f9',
        white: '#d8e0ea',
        brightBlack: '#5b6777',
        brightRed: '#ff9b9b',
        brightGreen: '#7fe8bd',
        brightYellow: '#ffe4a3',
        brightBlue: '#a5c8ff',
        brightMagenta: '#e0b0ff',
        brightCyan: '#a5f3fc',
        brightWhite: '#f4f8fc'
      }
    });

    const fit = new api.FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try {
      const input = term.textarea;
      if (input) {
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('autocorrect', 'off');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('enterkeyhint', 'send');
      }
    } catch { /* ignore */ }
    term.onData(handleData);
    host.addEventListener('pointerdown', () => { try { term.focus(); } catch { /* ignore */ } });

    runtime.term = term;
    runtime.fit = fit;

    try {
      runtime.resizeObserver = new ResizeObserver(() => { fitNow(); });
      runtime.resizeObserver.observe(host);
    } catch { /* older browsers */ }

    return true;
  }

  function fitNow() {
    if (!runtime.fit || !runtime.term) return;
    if (!$('#view-terminal')?.classList.contains('is-active')) return;
    try { runtime.fit.fit(); } catch { /* not visible yet */ }
  }

  function start() {
    if (runtime.started) { fitNow(); runtime.term?.focus(); return; }
    if (!initTerminal()) return;
    runtime.started = true;
    fitNow();
    banner();
    const active = project();
    if (active) runtime.projectId = active.id;
    if (runtime.config.url && runtime.tokenReady && runtime.config.token) {
      write(dim('Connecting to ' + runtime.config.url + ' …') + '\r\n');
      connect({ silent: true });
    } else {
      prompt();
    }
  }

  function open() {
    if (!runtime.ready) mount();
    start();
    setTimeout(fitNow, 60);
  }

  function mount() {
    if (runtime.ready) return;
    runtime.ready = true;
    loadConfig();
    setStatus('local');

    $('#termBackendBtn')?.addEventListener('click', () => openBackendSheet());
    $('#termClearBtn')?.addEventListener('click', () => {
      if (!runtime.term) return;
      runtime.term.clear();
      runtime.term.write('\x1b[2J\x1b[H');
      runtime.lastChar = '\n';
      prompt();
    });
    $('#termChips')?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-term-cmd]');
      if (!chip) return;
      if (runtime.running) { printLine('A command is already running.', yellow()); return; }
      printLine(chip.dataset.termCmd, dim(''));
      execute(chip.dataset.termCmd).catch((error) => {
        printLine(error.message || String(error), red());
        prompt();
      });
    });
    window.addEventListener('resize', () => fitNow());
    window.addEventListener('orientationchange', () => setTimeout(fitNow, 220));
  }

  function getBufferText() {
    if (!runtime.term) return '';
    const buffer = runtime.term.buffer.active;
    const lines = [];
    for (let i = 0; i < buffer.length; i += 1) {
      const line = buffer.getLine(i);
      lines.push(line ? line.translateToString(true) : '');
    }
    return lines.join('\n');
  }

  window.PDLTerminal = {
    mount,
    open,
    connect,
    disconnect,
    execute: (line) => execute(line, { echo: true }),
    getBufferText,
    openBackendSheet,
    setProject(projectId) {
      runtime.projectId = projectId || null;
      runtime.localCwd = '/';
    },
    state() {
      return {
        status: runtime.status,
        connected: !!(runtime.ws && runtime.ws.readyState === WebSocket.OPEN),
        cwd: runtime.status === 'connected' ? runtime.remoteCwd : runtime.localCwd,
        running: runtime.running,
        projectId: project() ? project().id : null,
        url: runtime.config.url
      };
    }
  };
})();
