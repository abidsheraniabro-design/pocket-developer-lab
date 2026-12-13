import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear()
  };
}

const context = {
  console,
  TextEncoder,
  TextDecoder,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (b) => Buffer.from(b, 'base64').toString('binary'),
  CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
  localStorage: createStorage(),
  sessionStorage: createStorage(),
  document: {
    documentElement: { classList: { toggle: () => {} } }
  },
  navigator: { userAgent: 'NodeTest' },
  crypto: globalThis.crypto,
  performance
};
context.window = context;
context.window.dispatchEvent = () => {};
context.window.addEventListener = () => {};

vm.createContext(context);

for (const file of ['vault.js', 'providers.js', 'agents.js', 'chat-ui.js', 'terminal.js', 'apk-builder.js', 'devtools.js', 'marketplace.js']) {
  const code = fs.readFileSync(path.join(root, 'web', file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}

// 1. Vault: secret redaction & diff
{
  const { redactSecrets, detectSecrets, computeLineDiff, renderDiffHtml } = context.PDLVault;
  const leaky = 'const key = "sk-1234567890abcdef123456";\nconst gh = "ghp_AbCdEfGhIjKlMnOpQrStUvWxYz123456";';
  const hits = detectSecrets(leaky);
  assert.equal(hits.length, 2, 'should detect 2 secrets');
  const safe = redactSecrets(leaky);
  assert.ok(!safe.includes('sk-1234567890'), 'should redact OpenAI-style key');
  assert.ok(!safe.includes('ghp_AbCdEf'), 'should redact GitHub PAT');

  const ops = computeLineDiff('a\nb\nc', 'a\nx\nc\nd');
  assert.ok(ops.some((o) => o.type === 'del' && o.line === 'b'));
  assert.ok(ops.some((o) => o.type === 'add' && o.line === 'x'));
  assert.ok(ops.some((o) => o.type === 'add' && o.line === 'd'));
  const html = renderDiffHtml('hello\nworld', 'hello\npocket');
  assert.ok(html.includes('diff-add') && html.includes('diff-del'));
}

// 2. Providers: registry & routing
{
  const { PROVIDERS, loadAgentRouting, saveAgentRouting } = context.PDLProviders;
  assert.ok(PROVIDERS.some((p) => p.id === 'gemini'));
  assert.ok(PROVIDERS.some((p) => p.id === 'deepseek'));
  assert.ok(PROVIDERS.some((p) => p.id === 'openrouter'));
  assert.ok(PROVIDERS.some((p) => p.id === 'opencode'));
  assert.ok(PROVIDERS.some((p) => p.id === 'antigravity'));
  assert.ok(PROVIDERS.some((p) => p.id === 'ollama'));

  const routing = loadAgentRouting();
  routing.developer = { provider: 'deepseek', model: 'deepseek-chat' };
  saveAgentRouting(routing);
  assert.equal(loadAgentRouting().developer.provider, 'deepseek');
}

// 3. Agents: file proposal parser
{
  const { parseFileProposals } = context.PDLAgents;
  const reply = 'Here is the app:\n```file:src/main.js\nconsole.log(1);\n```\nand\n```file:../bad.js\nevil\n```\n```file:index.html\n<h1>Hi</h1>\n```';
  const props = parseFileProposals(reply);
  assert.equal(props.length, 2, 'should ignore traversal paths like ../bad.js');
  assert.equal(props[0].path, 'src/main.js');
  assert.equal(props[1].path, 'index.html');
}

// 4. APK Builder: Gradle project generation
{
  const { sanitizePackageId, generateAndroidGradleBundle } = context.PDLApkBuilder;
  assert.equal(sanitizePackageId('com.acme.app'), 'com.acme.app');
  assert.match(sanitizePackageId('Bad Name!'), /^com\.pocketdevlab\.user\./);

  const bundle = generateAndroidGradleBundle(
    [
      { path: 'index.html', encoding: 'utf8', content: '<h1>App</h1>', isDir: false },
      { path: 'app.js', encoding: 'utf8', content: 'console.log(1);', isDir: false }
    ],
    { appName: 'Demo App', applicationId: 'com.demo.pocket', versionName: '1.2.0', versionCode: 4, buildFormat: 'all', orientation: 'portrait' }
  );
  assert.ok(bundle['android/app/build.gradle'].content.includes("applicationId 'com.demo.pocket'"));
  assert.ok(bundle['android/app/src/main/java/com/demo/pocket/MainActivity.java'].content.includes('package com.demo.pocket;'));
  assert.ok(bundle['android/app/src/main/assets/www/index.html'].content === '<h1>App</h1>');
  assert.ok(bundle['.github/workflows/pdl-build-apk.yml'].content.includes('bundleRelease'));
}

// 5. DevTools: SQL engine
{
  const { runSql } = context.PDLDevTools;
  runSql('CREATE TABLE tasks (id, title, done);');
  runSql("INSERT INTO tasks (id, title, done) VALUES (1, 'Build APK', false);");
  runSql("INSERT INTO tasks (id, title, done) VALUES (2, 'Ship PWA', true);");
  const sel = runSql('SELECT id, title FROM tasks WHERE done = true;');
  assert.equal(sel.rows.length, 1);
  assert.equal(sel.rows[0].title, 'Ship PWA');
  runSql("UPDATE tasks SET done = true WHERE id = 1;");
  const all = runSql('SELECT * FROM tasks ORDER BY id DESC LIMIT 2;');
  assert.equal(all.rows[0].id, 2);
  assert.equal(all.rows[1].done, true);
  runSql('DELETE FROM tasks WHERE id = 1;');
  assert.equal(runSql('SELECT * FROM tasks;').rows.length, 1);
}

// 6. Marketplace: install, toggle, custom publish
{
  const { installPlugin, togglePlugin, publishCustomExtension, getAgentSkillsPrompt, loadState } = context.PDLMarketplace;
  installPlugin('pwa-scaffold');
  assert.equal(loadState().plugins['pwa-scaffold'].installed, true);
  togglePlugin('pwa-scaffold', false);
  assert.equal(loadState().plugins['pwa-scaffold'].enabled, false);
  publishCustomExtension({ kind: 'skill', name: 'Go Expert', promptOrCode: 'Use idiomatic Go.' });
  assert.ok(getAgentSkillsPrompt('developer').includes('Use idiomatic Go.'));
}

// 7. Chat: markdown rendering & model selection
{
  const { renderMarkdown } = context.PDLChatUI;
  const html = renderMarkdown([
    '## Plan',
    '',
    'Use **bold**, `inline` and [docs](https://example.com).',
    '',
    '```file:app.js',
    "console.log('hi')",
    '```',
    '',
    '- one',
    '- two',
    '',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '<script>alert(1)</script>'
  ].join('\n'));
  assert.ok(html.includes('<strong>bold</strong>'), 'bold renders');
  assert.ok(html.includes('<code>inline</code>'), 'inline code renders');
  assert.ok(html.includes('class="md-code"') && html.includes('>app.js<'), 'file-tagged code block renders');
  assert.ok(html.includes('data-copy-code'), 'code copy control exists');
  assert.ok(html.includes('<ul class="md-list">') && html.includes('<li>one</li>'), 'lists render');
  assert.ok(html.includes('md-table') && html.includes('<td'), 'tables render');
  assert.ok(html.includes('href="https://example.com"'), 'links render');
  assert.ok(!html.includes('<script>alert(1)</script>'), 'raw HTML is escaped');
  assert.ok(html.includes('&lt;script&gt;'), 'escaped HTML stays visible as text');

  const { PROVIDERS, saveChatModel, getChatModel } = context.PDLProviders;
  assert.ok(PROVIDERS.length >= 15, 'full free-provider catalog');
  for (const provider of PROVIDERS) {
    assert.ok(provider.baseUrl, `${provider.id} has an endpoint`);
    assert.ok(Array.isArray(provider.models) && provider.models.length, `${provider.id} lists models`);
  }
  saveChatModel('groq', 'llama-3.3-70b-versatile');
  assert.equal(JSON.stringify(getChatModel()), JSON.stringify({ providerId: 'groq', model: 'llama-3.3-70b-versatile' }));
}

// 8. Terminal module surface
assert.equal(typeof context.PDLTerminal, 'object');
assert.equal(typeof context.PDLTerminal.open, 'function');
assert.equal(typeof context.PDLTerminal.execute, 'function');
assert.equal(typeof context.PDLTerminal.getBufferText, 'function');

console.log('ALL CORE TESTS PASSED');
