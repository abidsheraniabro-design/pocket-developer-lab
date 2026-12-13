#!/usr/bin/env node
/*
 * Pocket Developer Lab — Terminal execution backend.
 *
 * A dependency-free WebSocket server that runs real commands (git, npm, node,
 * python3, …) inside a configurable workspace and streams their output back.
 *
 * Start:
 *   PDL_TERM_TOKEN="$(openssl rand -hex 16)" node server/terminal-server.mjs
 *
 * Environment:
 *   PDL_TERM_TOKEN    shared secret required by every client (required)
 *   PDL_TERM_PORT     listen port (default 7681)
 *   PDL_TERM_HOST     bind address (default 0.0.0.0)
 *   PDL_TERM_ROOT     workspace directory (default ./terminal-workspace)
 *   PDL_TERM_TIMEOUT  per-command timeout in seconds (default 120, max 600)
 *   PDL_TERM_ORIGIN   comma-separated allowed Origin list (default: any)
 *
 * Protocol (JSON text frames):
 *   client → { type: "auth", token }
 *            { type: "run", id, command }
 *            { type: "cancel", id }
 *            { type: "ping" }
 *   server → { type: "ready", cwd, commands }
 *            { type: "chunk", id, data }
 *            { type: "exit", id, code, cwd }
 *            { type: "error", id?, message }
 *            { type: "pong" }
 *
 * This is a real remote shell for development. It deliberately avoids a shell
 * interpreter (no pipes/redirection), enforces an allowlist, runs each command
 * inside PDL_TERM_ROOT and enforces time/output limits. Still: only expose it
 * to people you trust, over TLS (wss://) on the public internet, and ideally
 * inside a container.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.PDL_TERM_PORT || 7681);
const HOST = process.env.PDL_TERM_HOST || '0.0.0.0';
const ROOT = path.resolve(process.env.PDL_TERM_ROOT || path.join(process.cwd(), 'terminal-workspace'));
const TIMEOUT_MS = Math.min(Math.max(Number(process.env.PDL_TERM_TIMEOUT || 120), 5), 600) * 1000;
const MAX_OUTPUT = 512 * 1024;
const MAX_COMMAND = 4096;
const AUTH_TIMEOUT_MS = 12000;
const TOKEN = String(process.env.PDL_TERM_TOKEN || '').trim();
const ORIGINS = String(process.env.PDL_TERM_ORIGIN || '*').split(',').map((v) => v.trim()).filter(Boolean);

if (!TOKEN) {
  console.error('PDL_TERM_TOKEN is required. Example:\n  PDL_TERM_TOKEN="$(openssl rand -hex 16)" node server/terminal-server.mjs');
  process.exit(1);
}

fs.mkdirSync(ROOT, { recursive: true });

const ALLOWED = new Set([
  'git', 'npm', 'npx', 'node', 'python', 'python3', 'pip', 'pip3',
  'ls', 'cat', 'pwd', 'echo', 'printf', 'mkdir', 'touch', 'rm', 'rmdir',
  'mv', 'cp', 'grep', 'find', 'head', 'tail', 'wc', 'sort', 'uniq',
  'sed', 'awk', 'cut', 'tr', 'tee', 'env', 'date', 'whoami', 'id',
  'uname', 'hostname', 'tar', 'unzip', 'zip', 'curl', 'wget',
  'java', 'javac', 'gradle', 'make', 'go', 'cargo', 'rustc', 'php', 'ruby',
  'which', 'file', 'stat', 'du', 'df', 'diff', 'jq', 'openssl'
]);

/* ------------------------------- helpers ------------------------------- */

function tokenMatches(candidate) {
  const a = Buffer.from(String(candidate || ''));
  const b = Buffer.from(TOKEN);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function originAllowed(origin) {
  if (ORIGINS.includes('*')) return true;
  if (!origin) return true; // native shells / curl don't send Origin
  return ORIGINS.includes(origin);
}

function splitArgs(line) {
  const args = [];
  let current = '';
  let quote = null;
  let escaped = false;
  let hasToken = false;

  for (const ch of line) {
    if (escaped) { current += ch; escaped = false; hasToken = true; continue; }
    if (ch === '\\' && quote !== '\'') { escaped = true; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      hasToken = true;
      continue;
    }
    if (ch === '"' || ch === '\'') { quote = ch; hasToken = true; continue; }
    if (ch === ' ' || ch === '\t') {
      if (hasToken) { args.push(current); current = ''; hasToken = false; }
      continue;
    }
    if (';|&<>`'.includes(ch)) {
      throw new Error(`Shell operator "${ch}" is not supported. Run one command at a time without pipes or redirection.`);
    }
    current += ch;
    hasToken = true;
  }
  if (escaped) current += '\\';
  if (quote) throw new Error('Unterminated quote.');
  if (hasToken) args.push(current);
  return args;
}

function safeCwd(candidate) {
  const resolved = path.resolve(ROOT, candidate || '.');
  if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) {
    throw new Error('Path escapes the workspace.');
  }
  return resolved;
}

function shortCwd(abs) {
  const rel = path.relative(ROOT, abs) || '.';
  return rel.split(path.sep).join('/');
}

/* ----------------------------- ws framing ----------------------------- */

function encodeFrame(payload, opcode = 0x1) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

class WsConnection {
  constructor(socket, req) {
    this.socket = socket;
    this.req = req;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.alive = true;
    this.authed = false;
    this.session = { cwd: ROOT, running: null };
    this.authTimer = setTimeout(() => {
      if (!this.authed) this.fail('Authentication timeout.');
    }, AUTH_TIMEOUT_MS);
    this.authTimer.unref?.();

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.cleanup());
    socket.on('error', () => this.cleanup());
  }

  send(obj) {
    if (!this.alive || this.socket.destroyed) return;
    try { this.socket.write(encodeFrame(JSON.stringify(obj))); } catch { this.cleanup(); }
  }

  fail(message, id) {
    this.send({ type: 'error', id, message });
  }

  close() {
    this.alive = false;
    try { this.socket.write(encodeFrame(Buffer.alloc(0), 0x8)); } catch { /* ignore */ }
    try { this.socket.end(); } catch { /* ignore */ }
    this.cleanup();
  }

  cleanup() {
    this.alive = false;
    clearTimeout(this.authTimer);
    this.killRunning();
  }

  killRunning() {
    const child = this.session.running?.child;
    if (!child) return;
    try {
      if (process.platform === 'win32') child.kill('SIGTERM');
      else process.kill(-child.pid, 'SIGTERM');
    } catch {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
    setTimeout(() => {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch { /* already gone */ }
    }, 2000).unref?.();
  }

  onData(chunk) {
    if (!this.alive) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 2 * 1024 * 1024) { this.close(); return; }
    for (;;) {
      const frame = this.readFrame();
      if (!frame) break;
      this.onFrame(frame);
    }
  }

  readFrame() {
    const buf = this.buffer;
    if (buf.length < 2) return null;
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let length = buf[1] & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (buf.length < 4) return null;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) return null;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(1024 * 1024)) { this.close(); return null; }
      length = Number(big);
      offset = 10;
    }

    if (!masked) { this.close(); return null; }
    if (buf.length < offset + 4 + length) return null;

    const mask = buf.subarray(offset, offset + 4);
    offset += 4;
    const payload = Buffer.from(buf.subarray(offset, offset + length));
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];

    this.buffer = buf.subarray(offset + length);
    return { fin, opcode, payload };
  }

  onFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) { this.close(); return; }
    if (opcode === 0x9) { this.socket.write(encodeFrame(payload, 0xA)); return; }
    if (opcode === 0xA) return;

    if (opcode === 0x1 || opcode === 0x2) {
      this.fragments = [payload];
      this.fragmentOpcode = opcode;
      if (!fin) return;
    } else if (opcode === 0x0) {
      this.fragments.push(payload);
      if (!fin) return;
    } else {
      return;
    }

    const data = Buffer.concat(this.fragments);
    this.fragments = [];
    if (this.fragmentOpcode !== 0x1) return;
    let message;
    try { message = JSON.parse(data.toString('utf8')); } catch { return; }
    if (message && typeof message === 'object') this.onMessage(message);
  }

  onMessage(message) {
    if (!this.authed) {
      if (message.type === 'auth' && tokenMatches(message.token)) {
        this.authed = true;
        clearTimeout(this.authTimer);
        this.send({
          type: 'ready',
          cwd: shortCwd(this.session.cwd),
          commands: [...ALLOWED].sort(),
          limits: { timeoutSeconds: TIMEOUT_MS / 1000, maxOutputBytes: MAX_OUTPUT }
        });
      } else {
        this.fail('Invalid token.');
        setTimeout(() => this.close(), 50).unref?.();
      }
      return;
    }

    if (message.type === 'ping') { this.send({ type: 'pong' }); return; }
    if (message.type === 'cancel') {
      if (this.session.running && (!message.id || this.session.running.id === message.id)) {
        this.killRunning();
      }
      return;
    }
    if (message.type === 'run') this.onRun(message);
  }

  onRun(message) {
    const id = typeof message.id === 'string' ? message.id.slice(0, 80) : `r${Date.now()}`;
    const line = String(message.command || '').trim();
    if (!line) { this.send({ type: 'error', id, message: 'Empty command.' }); return; }
    if (line.length > MAX_COMMAND) { this.send({ type: 'error', id, message: 'Command is too long.' }); return; }
    if (this.session.running) { this.send({ type: 'error', id, message: `Another command is running (${this.session.running.command}).` }); return; }

    let argv;
    try { argv = splitArgs(line); } catch (error) {
      this.send({ type: 'error', id, message: error.message });
      return;
    }
    if (!argv.length) { this.send({ type: 'error', id, message: 'Empty command.' }); return; }

    const name = argv[0];

    if (name === 'cd') {
      try {
        const target = safeCwd(path.resolve(this.session.cwd, argv[1] || '.'));
        if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
          throw new Error(`Not a directory: ${argv[1] || '.'}`);
        }
        this.session.cwd = target;
        this.send({ type: 'exit', id, code: 0, cwd: shortCwd(target) });
      } catch (error) {
        this.send({ type: 'error', id, message: error.message });
      }
      return;
    }

    if (name === 'pwd') {
      this.send({ type: 'chunk', id, data: `${shortCwd(this.session.cwd)}\n` });
      this.send({ type: 'exit', id, code: 0, cwd: shortCwd(this.session.cwd) });
      return;
    }

    if (!ALLOWED.has(name)) {
      this.send({ type: 'error', id, message: `Command not allowed: ${name}. Try git, npm, node, python3, ls or cat.` });
      return;
    }

    let child;
    try {
      child = spawn(name, argv.slice(1), {
        cwd: this.session.cwd,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME || ROOT,
          LANG: process.env.LANG || 'C.UTF-8',
          TERM: 'xterm-256color',
          PDL_TERM: '1',
          CI: '1',
          GIT_TERMINAL_PROMPT: '0',
          PIP_NO_INPUT: '1',
          npm_config_update_notifier: 'false',
          NO_COLOR: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32'
      });
    } catch (error) {
      this.send({ type: 'error', id, message: error.message });
      return;
    }

    const state = { id, command: line, child, bytes: 0, killedByLimit: false, timer: null };
    this.session.running = state;
    let finished = false;

    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(state.timer);
      if (this.session.running === state) this.session.running = null;
      this.send({ type: 'exit', id, code: typeof code === 'number' ? code : 1, cwd: shortCwd(this.session.cwd) });
    };

    const push = (chunk) => {
      if (state.bytes >= MAX_OUTPUT) return;
      const text = chunk.toString('utf8');
      const room = MAX_OUTPUT - state.bytes;
      if (Buffer.byteLength(text) > room) {
        state.killedByLimit = true;
        this.send({ type: 'chunk', id, data: text.slice(0, Math.max(0, room)) });
        this.send({ type: 'chunk', id, data: '\r\n[output limit reached — command stopped]\r\n' });
        this.killRunning();
        return;
      }
      state.bytes += Buffer.byteLength(text);
      this.send({ type: 'chunk', id, data: text });
    };

    child.stdout.on('data', push);
    child.stderr.on('data', push);

    state.timer = setTimeout(() => {
      this.send({ type: 'chunk', id, data: `\r\n[timeout after ${TIMEOUT_MS / 1000}s — command stopped]\r\n` });
      this.killRunning();
    }, TIMEOUT_MS);
    state.timer.unref?.();

    child.on('error', (error) => {
      this.fail(error.message, id);
      finish(1);
    });
    child.on('close', (code) => {
      if (state.killedByLimit && code === 0) code = 124;
      finish(code === null ? 1 : code);
    });
  }
}

/* ------------------------------- server ------------------------------- */

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      service: 'pocket-developer-lab-terminal',
      version: 1,
      workspace: shortCwd(ROOT),
      auth: true,
      commands: [...ALLOWED].sort()
    }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
});

server.on('upgrade', (req, socket) => {
  const pathname = (req.url || '/').split('?')[0];
  if (pathname !== '/term' && pathname !== '/') {
    socket.destroy();
    return;
  }
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }
  if (!originAllowed(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '', ''
  ].join('\r\n'));
  new WsConnection(socket, req);
});

server.listen(PORT, HOST, () => {
  console.log(`Pocket Developer Lab terminal backend`);
  console.log(`  ws://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/term`);
  console.log(`  workspace: ${ROOT}`);
  console.log(`  auth token: ${TOKEN.slice(0, 4)}…${TOKEN.slice(-4)} (from PDL_TERM_TOKEN)`);
  console.log(`  timeout: ${TIMEOUT_MS / 1000}s · output cap: ${MAX_OUTPUT} bytes`);
  console.log('  Open the Terminal tab → Backend → paste the URL and token.');
});

process.on('SIGINT', () => {
  console.log('\nShutting down.');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
});
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
});
