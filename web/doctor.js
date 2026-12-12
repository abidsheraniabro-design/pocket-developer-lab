/* Pocket Developer Lab — Project Doctor, Static Scanner & Sandboxed Terminal */
(() => {
  'use strict';

  /* ---------------- Static Project Doctor ---------------- */

  async function scanProject(projectId) {
    const files = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    const byPath = new Map(files.map((f) => [f.path, f]));
    const issues = [];

    const add = (severity, category, path, line, message, fixHint = '') => {
      issues.push({
        id: 'iss_' + issues.length + '_' + Math.random().toString(36).slice(2, 5),
        severity, // 'error' | 'warn' | 'info'
        category, // 'syntax' | 'security' | 'assets' | 'structure' | 'deps'
        path,
        line: line || 1,
        message,
        fixHint
      });
    };

    if (!files.length) {
      add('info', 'structure', '(project)', 1, 'Project has no files yet.', 'Create index.html or run AI scaffold.');
      return { filesCount: 0, issues, score: 100 };
    }

    for (const file of files) {
      if (file.encoding !== 'utf8') continue;
      const content = file.content || '';
      const ext = (file.path.split('.').pop() || '').toLowerCase();

      // 1. Secret leak detection
      const secrets = window.PDLVault.detectSecrets(content);
      for (const hit of secrets) {
        add('error', 'security', file.path, hit.line, `Possible hardcoded secret or API key detected (${hit.sample})`, 'Move secret to encrypted Vault or environment variable.');
      }

      // 2. JSON syntax & package.json check
      if (ext === 'json' || ext === 'webmanifest') {
        try {
          const parsed = JSON.parse(content);
          if (file.path === 'package.json') {
            if (!parsed.name) add('warn', 'deps', file.path, 1, 'package.json is missing a "name" field.');
            const allDeps = { ...(parsed.dependencies || {}), ...(parsed.devDependencies || {}) };
            for (const [pkg, ver] of Object.entries(allDeps)) {
              if (ver === '*' || ver === 'latest') {
                add('warn', 'deps', file.path, 1, `Unpinned dependency "${pkg}": "${ver}"`, 'Pin a semver range like ^1.0.0.');
              }
            }
          }
        } catch (err) {
          add('error', 'syntax', file.path, 1, `Invalid JSON: ${err.message}`, 'Fix syntax error or run JSON formatter.');
        }
      }

      // 3. JavaScript syntax & security check
      if (ext === 'js' || ext === 'mjs' || ext === 'cjs') {
        const cleaned = content
          .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
          .replace(/^\s*import\s+['"][^'"]+['"];?/gm, '')
          .replace(/^\s*export\s+(default\s+)?/gm, '');
        try {
          // eslint-disable-next-line no-new-func
          new Function(cleaned);
        } catch (err) {
          add('error', 'syntax', file.path, 1, `JS syntax error: ${err.message}`, 'Check brackets, quotes, or statements.');
        }

        const lines = content.split('\n');
        lines.forEach((ln, idx) => {
          if (/\beval\s*\(/.test(ln) || /\bnew\s+Function\s*\(/.test(ln)) {
            add('warn', 'security', file.path, idx + 1, 'Dynamic code evaluation (eval / new Function) increases XSS risk.');
          }
          if (/\.innerHTML\s*=/.test(ln) && !/esc\(|escapeHtml|sanitize/i.test(ln)) {
            add('warn', 'security', file.path, idx + 1, 'Direct innerHTML assignment — verify untrusted strings are escaped.');
          }
          if (/http:\/\/(?!localhost|127\.0\.0\.1)/i.test(ln)) {
            add('warn', 'security', file.path, idx + 1, 'Cleartext http:// URL detected; Android blocks cleartext traffic by default.');
          }
        });
      }

      // 4. HTML asset & structure checks
      if (ext === 'html' || ext === 'htm') {
        if (!/<!doctype\s+html>/i.test(content)) {
          add('info', 'structure', file.path, 1, 'Missing <!doctype html> declaration.');
        }
        if (!/name=["']viewport["']/i.test(content)) {
          add('warn', 'structure', file.path, 1, 'Missing <meta name="viewport"> for mobile responsiveness.');
        }
        const doc = new DOMParser().parseFromString(content, 'text/html');
        const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/') + 1) : '';
        const checkRef = (attrVal, tagName) => {
          if (!attrVal || /^(https?:|data:|blob:|\/\/|#|mailto:|tel:)/i.test(attrVal)) return;
          const clean = attrVal.split('#')[0].split('?')[0].replace(/^\.\//, '');
          const resolved = attrVal.startsWith('/') ? clean.slice(1) : (dir + clean);
          const norm = normalizeRel(resolved);
          if (norm && !byPath.has(norm)) {
            add('error', 'assets', file.path, 1, `Missing local asset referenced by <${tagName}>: "${attrVal}" (expected "${norm}")`, `Create "${norm}" or fix the path.`);
          }
        };
        doc.querySelectorAll('script[src]').forEach((el) => checkRef(el.getAttribute('src'), 'script'));
        doc.querySelectorAll('link[href]').forEach((el) => {
          if ((el.getAttribute('rel') || '').toLowerCase().includes('stylesheet')) {
            checkRef(el.getAttribute('href'), 'link');
          }
        });
        doc.querySelectorAll('img[src]').forEach((el) => checkRef(el.getAttribute('src'), 'img'));
      }

      // 5. CSS brace balance check
      if (ext === 'css') {
        const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(["'])(?:\\.|(?!\1).)*\1/g, '');
        const opens = (stripped.match(/\{/g) || []).length;
        const closes = (stripped.match(/\}/g) || []).length;
        if (opens !== closes) {
          add('error', 'syntax', file.path, 1, `Unbalanced CSS braces (${opens} '{' vs ${closes} '}').`);
        }
      }
    }

    const penalties = issues.reduce((acc, i) => acc + (i.severity === 'error' ? 15 : i.severity === 'warn' ? 5 : 1), 0);
    const score = Math.max(0, 100 - penalties);
    return { filesCount: files.length, issues, score };
  }

  function normalizeRel(path) {
    const parts = String(path || '').split('/').filter((p) => p && p !== '.');
    const stack = [];
    for (const p of parts) {
      if (p === '..') {
        if (!stack.length) return '';
        stack.pop();
      } else {
        stack.push(p);
      }
    }
    return stack.join('/');
  }

  async function aiDiagnoseAndFix(projectId, issue = null, customPrompt = '') {
    const scan = await scanProject(projectId);
    const issueSummary = issue
      ? `Focus on this issue:\n- [${issue.severity}] ${issue.path}:${issue.line} (${issue.category}): ${issue.message}`
      : `All detected issues (${scan.issues.length}, health score ${scan.score}/100):\n` +
        scan.issues.map((i) => `- [${i.severity}] ${i.path}:${i.line} (${i.category}): ${i.message}`).join('\n');

    const prompt = customPrompt || `${issueSummary}\n\nExplain the root cause concisely and provide corrected complete file(s) using \`\`\`file:path\`\`\` blocks.`;
    await window.PDLAgents.runTurn({
      projectId,
      mode: 'debugger',
      userText: prompt,
      extraContext: `Static Project Doctor Score: ${scan.score}/100`
    });
    return true;
  }

  /* ---------------- Sandboxed JS & Test Runner ---------------- */

  function runInSandbox(code, { timeoutMs = 4000, isTest = false } = {}) {
    return new Promise((resolve) => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.style.display = 'none';
      const logs = [];
      const token = 'sb_' + Math.random().toString(36).slice(2);
      let done = false;

      const cleanup = () => {
        window.removeEventListener('message', onMsg);
        clearTimeout(timer);
        iframe.remove();
      };

      const finish = (result) => {
        if (done) return;
        done = true;
        cleanup();
        resolve({ logs, ...result });
      };

      const timer = setTimeout(() => {
        finish({ ok: false, error: `Execution timed out after ${timeoutMs}ms` });
      }, timeoutMs);

      function onMsg(event) {
        const d = event.data;
        if (!d || d.__pdlSb !== token) return;
        if (d.type === 'log') {
          logs.push({ level: d.level || 'log', text: d.text });
        } else if (d.type === 'done') {
          finish({ ok: d.ok, error: d.error || null, summary: d.summary || null });
        }
      }
      window.addEventListener('message', onMsg);

      const safeCode = JSON.stringify(String(code || ''));
      const harness = isTest ? `
        var __tests = [];
        function test(name, fn) { __tests.push({ name: name, fn: fn }); }
        function assert(cond, msg) { if (!cond) throw new Error(msg || 'Assertion failed'); }
        function expect(val) {
          return {
            toBe: function(exp) { if (val !== exp) throw new Error('Expected ' + JSON.stringify(exp) + ' but got ' + JSON.stringify(val)); },
            toEqual: function(exp) { if (JSON.stringify(val) !== JSON.stringify(exp)) throw new Error('Expected ' + JSON.stringify(exp) + ' but got ' + JSON.stringify(val)); },
            toBeTruthy: function() { if (!val) throw new Error('Expected truthy value'); }
          };
        }
      ` : '';

      const runnerTail = isTest ? `
        (async function() {
          var passed = 0, failed = 0;
          for (var i = 0; i < __tests.length; i++) {
            var t = __tests[i];
            try {
              await t.fn();
              passed++;
              send('log', { level: 'pass', text: 'PASS ' + t.name });
            } catch (e) {
              failed++;
              send('log', { level: 'error', text: 'FAIL ' + t.name + ': ' + (e && e.message ? e.message : e) });
            }
          }
          parent.postMessage({ __pdlSb: ${JSON.stringify(token)}, type: 'done', ok: failed === 0, summary: { passed: passed, failed: failed, total: __tests.length } }, '*');
        })();
      ` : `
        parent.postMessage({ __pdlSb: ${JSON.stringify(token)}, type: 'done', ok: true }, '*');
      `;

      iframe.srcdoc = `<!doctype html><html><body><script>
        function send(type, payload) {
          parent.postMessage(Object.assign({ __pdlSb: ${JSON.stringify(token)}, type: type }, payload), '*');
        }
        ['log','info','warn','error'].forEach(function(lvl) {
          console[lvl] = function() {
            var txt = Array.prototype.map.call(arguments, function(a) {
              if (typeof a === 'string') return a;
              try { return JSON.stringify(a); } catch (e) { return String(a); }
            }).join(' ');
            send('log', { level: lvl === 'info' ? 'log' : lvl, text: txt });
          };
        });
        ${harness}
        try {
          var __fn = new Function('test', 'assert', 'expect', ${safeCode});
          var __ret = __fn(typeof test !== 'undefined' ? test : undefined, typeof assert !== 'undefined' ? assert : undefined, typeof expect !== 'undefined' ? expect : undefined);
          if (__ret !== undefined && !${isTest ? 'true' : 'false'}) {
            send('log', { level: 'log', text: '=> ' + (typeof __ret === 'string' ? __ret : JSON.stringify(__ret)) });
          }
          ${runnerTail}
        } catch (err) {
          send('log', { level: 'error', text: (err && err.stack) ? err.stack : String(err) });
          parent.postMessage({ __pdlSb: ${JSON.stringify(token)}, type: 'done', ok: false, error: err && err.message ? err.message : String(err) }, '*');
        }
      </script></body></html>`;
      document.body.appendChild(iframe);
    });
  }

  /* ---------------- Interactive Terminal Command Engine ---------------- */

  async function execCommand(projectId, rawCmd) {
    const line = String(rawCmd || '').trim();
    if (!line) return [];
    const parts = tokenize(line);
    const cmd = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const out = (text, level = 'out') => ({ text, level });

    if (cmd === 'help') {
      return [
        out('Local sandboxed commands:', 'info'),
        out('  ls [dir]           list files in project'),
        out('  tree               print project file tree'),
        out('  cat <path>         print file contents'),
        out('  grep <text>        search across project files'),
        out('  touch <path>       create empty file'),
        out('  rm <path>          delete file'),
        out('  node <file.js>     run JS file in isolated sandbox'),
        out('  eval <js>          evaluate JS snippet in sandbox'),
        out('  test [file.js]     run *.test.js suite in sandbox'),
        out('  doctor             run static security & bug scan'),
        out('  export             export project as ZIP'),
        out('  git status         show local changes vs GitHub baseline'),
        out('  gh runs            list recent GitHub Actions runs'),
        out('  clear              clear terminal output'),
        out('Note: Full Linux/Gradle builds run via GitHub Actions cloud runners.', 'muted')
      ];
    }

    if (!projectId) {
      return [out('No active project selected. Open or select a project first.', 'error')];
    }

    const files = await window.PDLVault.listProjectFiles(projectId);
    const byPath = new Map(files.filter((f) => !f.isDir).map((f) => [f.path, f]));

    switch (cmd) {
      case 'pwd':
        return [out(`/workspace/${projectId}`)];

      case 'ls': {
        const prefix = args[0] ? args[0].replace(/^\/+|\/+$/g, '') + '/' : '';
        const list = files
          .filter((f) => !prefix || f.path.startsWith(prefix))
          .map((f) => (f.isDir ? f.path + '/' : `${f.path} (${f.encoding === 'base64' ? 'bin' : `${(f.content || '').length}B`})`));
        return list.length ? list.map((l) => out(l)) : [out('(empty)', 'muted')];
      }

      case 'tree':
        return files.length
          ? files.map((f) => out((f.isDir ? 'dir  ' : 'file ') + f.path))
          : [out('(empty)', 'muted')];

      case 'cat': {
        if (!args[0]) return [out('Usage: cat <path>', 'error')];
        const f = byPath.get(args[0]);
        if (!f) return [out(`No such file: ${args[0]}`, 'error')];
        if (f.encoding !== 'utf8') return [out(`[binary file: ${f.path}]`, 'muted')];
        return [out(f.content || '')];
      }

      case 'grep': {
        const q = args.join(' ').toLowerCase();
        if (!q) return [out('Usage: grep <pattern>', 'error')];
        const hits = [];
        for (const f of byPath.values()) {
          if (f.encoding !== 'utf8') continue;
          f.content.split('\n').forEach((ln, idx) => {
            if (ln.toLowerCase().includes(q)) hits.push(out(`${f.path}:${idx + 1}: ${ln.trim()}`));
          });
        }
        return hits.length ? hits.slice(0, 80) : [out('No matches.', 'muted')];
      }

      case 'touch': {
        if (!args[0]) return [out('Usage: touch <path>', 'error')];
        await window.PDLVault.writeProjectFile(projectId, args[0], '', { source: 'terminal' });
        window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId } }));
        return [out(`Created ${args[0]}`, 'info')];
      }

      case 'rm': {
        if (!args[0]) return [out('Usage: rm <path>', 'error')];
        await window.PDLVault.deleteProjectFile(projectId, args[0]);
        window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId } }));
        return [out(`Removed ${args[0]}`, 'info')];
      }

      case 'node': {
        if (!args[0]) return [out('Usage: node <file.js>', 'error')];
        const f = byPath.get(args[0]);
        if (!f) return [out(`File not found: ${args[0]}`, 'error')];
        const res = await runInSandbox(f.content, { isTest: false });
        const lines = res.logs.map((l) => out(l.text, l.level));
        if (!res.ok && res.error && !lines.length) lines.push(out(res.error, 'error'));
        return lines.length ? lines : [out('(no output)', 'muted')];
      }

      case 'eval': {
        const snippet = line.slice(4).trim();
        if (!snippet) return [out('Usage: eval <js expression>', 'error')];
        const code = snippet.includes('return ') || snippet.includes(';') ? snippet : `return (${snippet});`;
        const res = await runInSandbox(code, { isTest: false });
        return res.logs.map((l) => out(l.text, l.level));
      }

      case 'test': {
        const testFiles = args[0]
          ? [byPath.get(args[0])].filter(Boolean)
          : Array.from(byPath.values()).filter((f) => /\.test\.js$/i.test(f.path) || /^tests?\//i.test(f.path) && f.path.endsWith('.js'));
        if (!testFiles.length) {
          return [out('No *.test.js files found. Ask Tester AI to generate tests or create tests/app.test.js.', 'muted')];
        }
        const combined = testFiles.map((f) => f.content).join('\n;\n');
        const res = await runInSandbox(combined, { isTest: true, timeoutMs: 6000 });
        const lines = res.logs.map((l) => out(l.text, l.level === 'pass' ? 'info' : l.level));
        if (res.summary) {
          lines.push(out(`Tests: ${res.summary.passed} passed, ${res.summary.failed} failed (${res.summary.total} total)`, res.summary.failed ? 'error' : 'info'));
        }
        return lines;
      }

      case 'doctor': {
        const scan = await scanProject(projectId);
        const lines = [out(`Project Doctor — Score: ${scan.score}/100 (${scan.filesCount} files, ${scan.issues.length} findings)`, scan.score >= 85 ? 'info' : 'warn')];
        for (const i of scan.issues) {
          lines.push(out(`[${i.severity.toUpperCase()}] ${i.path}:${i.line} — ${i.message}`, i.severity === 'error' ? 'error' : 'warn'));
        }
        return lines;
      }

      case 'export': {
        const project = window.PDLVault.loadProjects().find((p) => p.id === projectId);
        const size = await window.PDLVault.exportProjectZip(projectId, project?.name || 'project');
        return [out(`Exported ZIP (${size} bytes)`, 'info')];
      }

      case 'git': {
        const sub = (args[0] || 'status').toLowerCase();
        if (sub === 'status') {
          const st = await window.PDLGitHub.computeLocalChanges(projectId);
          if (!st.linked) return [out('Project not linked to a GitHub repo. Use Git Client to clone or push.', 'muted')];
          if (!st.changes.length) return [out(`On branch ${st.github.branch} (${st.github.owner}/${st.github.repo}) — clean`, 'info')];
          return [
            out(`On branch ${st.github.branch} (${st.github.owner}/${st.github.repo})`, 'info'),
            ...st.changes.map((c) => out(`  ${c.status.toUpperCase().padEnd(9)} ${c.path}`, c.status === 'deleted' ? 'error' : 'warn'))
          ];
        }
        return [out('Supported in terminal: git status (use Git Client for commit/push/pull/PR).', 'muted')];
      }

      case 'gh': {
        const sub = (args[0] || 'runs').toLowerCase();
        if (sub === 'runs') {
          const project = window.PDLVault.loadProjects().find((p) => p.id === projectId);
          const owner = project?.github?.owner || 'abidsheraniabro-design';
          const repo = project?.github?.repo || 'pocket-developer-lab';
          const runs = await window.PDLGitHub.listRuns(owner, repo, 5);
          return runs.map((r) => out(`#${r.run_number} ${r.name} · ${r.status}/${r.conclusion || '...'} (${r.head_branch})`));
        }
        return [out('Supported: gh runs', 'muted')];
      }

      default:
        return [out(`Command not available in Android sandbox: "${cmd}". Type "help" for available commands.`, 'error')];
    }
  }

  function tokenize(str) {
    const out = [];
    let cur = '';
    let quote = null;
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (quote) {
        if (ch === quote) quote = null;
        else cur += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (/\s/.test(ch)) {
        if (cur) { out.push(cur); cur = ''; }
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  window.PDLDoctor = {
    scanProject,
    aiDiagnoseAndFix,
    runInSandbox,
    execCommand
  };
})();
