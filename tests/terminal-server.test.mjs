/*
 * End-to-end test for the terminal backend.
 *
 * Starts server/terminal-server.mjs on a private port and talks to it over a
 * real WebSocket, asserting auth, allowlisting, execution, cwd and cancel.
 *
 * Run: node tests/terminal-server.test.mjs
 * Requires Node 22+ for the built-in WebSocket client.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const root = path.resolve(import.meta.dirname, '..');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pdl-term-test-'));
const token = 'test-token-' + Math.random().toString(36).slice(2);
const port = 7000 + Math.floor(Math.random() * 800);

if (typeof WebSocket !== 'function') {
  console.error('This test needs Node 22+ (global WebSocket).');
  process.exit(1);
}

function waitPort(portNumber, timeout = 8000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(portNumber, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(); });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeout) reject(new Error('server did not start'));
        else setTimeout(attempt, 120);
      });
    };
    attempt();
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/term`);
    const queue = [];
    const waiters = [];
    const api = {
      socket,
      send: (obj) => socket.send(JSON.stringify(obj)),
      messages: queue,
      waitFor(predicate, timeout = 15000) {
        const index = queue.findIndex(predicate);
        if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            const index = waiters.indexOf(entry);
            if (index >= 0) waiters.splice(index, 1);
            rej(new Error('timed out waiting for message'));
          }, timeout);
          const entry = { predicate, res: (msg) => { clearTimeout(timer); res(msg); } };
          waiters.push(entry);
        });
      },
      close: () => socket.close()
    };
    socket.addEventListener('open', () => resolve(api));
    socket.addEventListener('error', () => reject(new Error('websocket error')));
    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      const waiterIndex = waiters.findIndex((entry) => entry.predicate(message));
      if (waiterIndex >= 0) {
        const [entry] = waiters.splice(waiterIndex, 1);
        entry.res(message);
      } else {
        queue.push(message);
      }
    });
  });
}

async function runCommand(client, id, command) {
  client.send({ type: 'run', id, command });
  const chunks = [];
  for (;;) {
    const message = await client.waitFor((m) => (m.id === id && (m.type === 'chunk' || m.type === 'exit' || m.type === 'error')));
    if (message.type === 'chunk') { chunks.push(message.data); continue; }
    return { output: chunks.join(''), message };
  }
}

let child;
try {
  child = spawn(process.execPath, [path.join(root, 'server/terminal-server.mjs')], {
    env: {
      ...process.env,
      PDL_TERM_TOKEN: token,
      PDL_TERM_PORT: String(port),
      PDL_TERM_HOST: '127.0.0.1',
      PDL_TERM_ROOT: workspace
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });

  await waitPort(port);

  const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.auth, true);
  assert.ok(health.commands.includes('git'));
  assert.ok(health.commands.includes('python3'));
  assert.ok(!health.commands.includes('bash'), 'shells are not allowlisted');
  console.log('PASS health endpoint');

  // Wrong token must be rejected.
  const bad = await connect();
  bad.send({ type: 'auth', token: 'wrong-token' });
  const rejected = await bad.waitFor((m) => m.type === 'error');
  assert.match(rejected.message, /Invalid token/);
  bad.close();
  console.log('PASS invalid token rejected');

  const client = await connect();
  client.send({ type: 'auth', token });
  const ready = await client.waitFor((m) => m.type === 'ready');
  assert.equal(ready.cwd, '.');
  assert.ok(Array.isArray(ready.commands));
  console.log('PASS authenticated ready frame');

  const echo = await runCommand(client, 'c1', 'echo hello-backend');
  assert.equal(echo.output.trim(), 'hello-backend');
  assert.equal(echo.message.type, 'exit');
  assert.equal(echo.message.code, 0);
  console.log('PASS command output streams');

  const pwd = await runCommand(client, 'c2', 'pwd');
  assert.equal(pwd.output.trim(), '.');
  console.log('PASS pwd');

  const git = await runCommand(client, 'c3', 'git --version');
  assert.match(git.output, /git version \d+\./);
  assert.equal(git.message.code, 0);
  console.log('PASS real git binary');

  const npm = await runCommand(client, 'c4', 'npm --version');
  assert.match(npm.output.trim(), /^\d+\.\d+\.\d+/);
  console.log('PASS real npm binary');

  const python = await runCommand(client, 'c5', 'python3 -c "print(6*7)"');
  assert.equal(python.output.trim(), '42');
  console.log('PASS real python3 execution');

  const blocked = await runCommand(client, 'c6', 'bash -c "echo nope"');
  assert.equal(blocked.message.type, 'error');
  assert.match(blocked.message.message, /not allowed/i);
  console.log('PASS non-allowlisted command blocked');

  const pipe = await runCommand(client, 'c7', 'echo hi | cat');
  assert.equal(pipe.message.type, 'error');
  assert.match(pipe.message.message, /not supported/i);
  console.log('PASS shell operators rejected');

  const escape = await runCommand(client, 'c8', 'cd ../../..');
  assert.equal(escape.message.type, 'error');
  assert.match(escape.message.message, /escapes the workspace/i);
  console.log('PASS workspace escape blocked');

  const mkdir = await runCommand(client, 'c9', 'mkdir demo');
  assert.equal(mkdir.message.type, 'exit');
  const cd = await runCommand(client, 'c10', 'cd demo');
  assert.equal(cd.message.cwd, 'demo');
  const inDemo = await runCommand(client, 'c11', 'pwd');
  assert.equal(inDemo.output.trim(), 'demo');
  assert.ok(fs.existsSync(path.join(workspace, 'demo')), 'folder exists on disk');
  console.log('PASS cd persists and creates real folders');

  client.send({ type: 'run', id: 'c12', command: 'node -e "setTimeout(()=>{},20000)"' });
  await new Promise((r) => setTimeout(r, 500));
  client.send({ type: 'cancel', id: 'c12' });
  const cancelled = await client.waitFor((m) => m.id === 'c12' && m.type === 'exit', 8000);
  assert.ok(cancelled.code !== 0, 'cancelled command exits non-zero');
  console.log('PASS cancel stops a long command');

  client.close();
} catch (error) {
  console.error('TEST ERROR:', error.message);
  process.exitCode = 1;
} finally {
  if (child) child.kill('SIGTERM');
  fs.rmSync(workspace, { recursive: true, force: true });
}

if (!process.exitCode) console.log('ALL TERMINAL SERVER TESTS PASSED');
