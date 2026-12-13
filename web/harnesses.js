/* Quantum Lab — AntiGem-style Browser Auth Harnesses, Dev Environment & GitHub Hub */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v = '') => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const HARNESS_META = [
    {
      id: 'gemini-cli',
      name: 'Gemini CLI',
      badge: 'CLI · Gmail',
      plan: 'Free plan',
      pkg: '@google/gemini-cli',
      bin: 'gemini',
      envFlag: 'geminiCli',
      authFlag: 'geminiAuthed',
      fallbackProvider: 'gemini',
      accent: 'blue',
      authHint: 'Authenticates with your Google / Gmail account in the browser (no manual API key).'
    },
    {
      id: 'codex-cli',
      name: 'Codex',
      badge: 'CLI · OpenAI',
      plan: 'Free / Plus',
      pkg: '@openai/codex',
      bin: 'codex',
      envFlag: 'codexCli',
      authFlag: 'codexAuthed',
      fallbackProvider: null,
      accent: 'violet',
      authHint: 'Authenticates with OpenAI / ChatGPT in the browser via device OAuth.'
    },
    {
      id: 'claude-cli',
      name: 'Claude Code',
      badge: 'CLI · Anthropic',
      plan: 'Pro / Max / API',
      pkg: '@anthropic-ai/claude-code',
      bin: 'claude',
      envFlag: 'claudeCli',
      authFlag: 'claudeAuthed',
      fallbackProvider: null,
      accent: 'amber',
      authHint: 'Authenticates with Anthropic Claude in the browser.'
    },
    {
      id: 'opencode-cli',
      name: 'OpenCode',
      badge: 'CLI · Agentic',
      plan: 'Open source',
      pkg: 'opencode-ai',
      bin: 'opencode',
      envFlag: 'opencodeCli',
      authFlag: 'opencodeCli',
      fallbackProvider: 'opencode',
      accent: 'green',
      authHint: 'Open-source coding CLI inside your on-device Ubuntu environment.'
    }
  ];

  const runtime = {
    awaitingGitHubTokenUntil: 0,
    activeAuthStream: null,
    activeEnvInstall: false,
    lastLog: ''
  };

  function native() {
    return window.PDLNative && typeof window.PDLNative.isNativeShell === 'function' && window.PDLNative.isNativeShell()
      ? window.PDLNative : null;
  }

  function toast(msg) {
    if (window.PDLNotify) window.PDLNotify(msg);
  }

  function openExternalUrl(url) {
    if (!url) return;
    const nat = native();
    if (nat && typeof nat.openBrowserUrl === 'function') {
      nat.openBrowserUrl(url);
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function copyText(text) {
    if (!text) return;
    const nat = native();
    if (nat && typeof nat.copyToClipboard === 'function') {
      nat.copyToClipboard(text);
    } else if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  function getEnvStatus() {
    const nat = native();
    if (!nat || typeof nat.linuxEnvStatus !== 'function') {
      return { available: false, linuxInstalled: false };
    }
    try {
      const parsed = JSON.parse(nat.linuxEnvStatus() || '{}');
      syncProviderConnectionFlags(parsed);
      return parsed;
    } catch {
      return { available: false, linuxInstalled: false };
    }
  }

  function syncProviderConnectionFlags(env) {
    if (!window.PDLProviders || !env || !env.linuxInstalled) return;
    const map = {
      'gemini-cli': !!env.geminiAuthed,
      'codex-cli': !!env.codexAuthed,
      'claude-cli': !!env.claudeAuthed,
      'opencode-cli': !!env.opencodeCli
    };
    let changed = false;
    for (const [id, ready] of Object.entries(map)) {
      const st = window.PDLProviders.getProviderState(id);
      if (st && st.connected !== ready) {
        window.PDLProviders.saveConfig(id, { connected: ready, lastTestedAt: Date.now(), lastError: '' });
        changed = true;
        if (ready && !window.PDLProviders.getChatModel()) {
          window.PDLProviders.saveChatModel(id, st.models?.[0]?.id || '');
        }
      }
    }
    if (changed) {
      window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
      window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
    }
  }

  function stripAnsi(text) {
    return String(text || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  }

  function extractUrl(text) {
    const clean = stripAnsi(text);
    const match = clean.match(/https:\/\/[^\s"'<>)\]]+/i);
    return match ? match[0].replace(/[.,;:]+$/, '') : '';
  }

  function extractDeviceCode(text) {
    const clean = stripAnsi(text);
    const ghMatch = clean.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
    if (ghMatch) return ghMatch[1];
    const codexMatch = clean.match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/);
    return codexMatch ? codexMatch[1] : '';
  }

  async function ensureUbuntuReady(onStatus) {
    const nat = native();
    if (!nat) throw new Error('Complete Ubuntu environment is only available in the Android APK.');
    let env = getEnvStatus();
    if (env.linuxInstalled) return env;

    onStatus?.('Installing Ubuntu 24.04 runtime (one-time setup)…');
    await new Promise((resolve, reject) => {
      const onEvt = (e) => {
        const { event, payload } = e.detail || {};
        if (event === 'install-progress') {
          onStatus?.(`${payload?.message || 'Extracting Ubuntu…'} (${payload?.percent || 0}%)`, payload?.percent || 0);
        } else if (event === 'install-done') {
          window.removeEventListener('ql:linux-event', onEvt);
          resolve();
        } else if (event === 'install-error') {
          window.removeEventListener('ql:linux-event', onEvt);
          reject(new Error(payload?.message || 'Ubuntu installation failed'));
        }
      };
      window.addEventListener('ql:linux-event', onEvt);
      if (!window.PDLTerminal?.installLinux?.()) {
        window.removeEventListener('ql:linux-event', onEvt);
        reject(new Error('Could not start Ubuntu installation'));
      }
    });
    return getEnvStatus();
  }

  async function installCompleteEnvironment({ onLog, onProgress } = {}) {
    if (runtime.activeEnvInstall) return;
    runtime.activeEnvInstall = true;
    try {
      await ensureUbuntuReady((msg, pct) => {
        onLog?.(msg + '\n');
        if (typeof pct === 'number') onProgress?.(Math.min(75, Math.round(pct * 0.75)));
      });
      onLog?.('Configuring Git, GitHub CLI (gh), and npm workspace…\n');
      onProgress?.(82);
      const setupCmd = [
        'export DEBIAN_FRONTEND=noninteractive',
        'mkdir -p /root/.npm-global /root/.config /root/.gemini /root/.codex /root/.claude',
        'npm config set prefix /root/.npm-global',
        '(command -v git >/dev/null 2>&1 && command -v gh >/dev/null 2>&1) || (apt-get update -qq && apt-get install -y -qq git gh curl ca-certificates || true)',
        'git --version; gh --version 2>/dev/null || echo "gh optional"; node --version; python3 --version'
      ].join(' && ');
      const res = await window.PDLTerminal.runNativeStreamCommand(setupCmd, {
        onChunk: (chunk) => onLog?.(stripAnsi(chunk))
      });
      onProgress?.(100);
      const env = getEnvStatus();
      window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
      window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
      toast('Complete dev environment ready!');
      return { ok: res.code === 0, env };
    } finally {
      runtime.activeEnvInstall = false;
    }
  }

  async function signInHarness(harnessId) {
    const meta = HARNESS_META.find((h) => h.id === harnessId);
    if (!meta) return;

    const nat = native();
    if (!nat) {
      if (harnessId === 'gemini-cli') {
        toast('Official Google browser sign-in is available in the Android APK. The web build uses the API-key fallback.');
      } else {
        window.PDLStudios?.openProviderSheet?.(meta.fallbackProvider || 'openrouter');
      }
      return;
    }

    openAuthRunSheet(meta);
  }

  function openAuthRunSheet(meta) {
    const gmail = window.PDLGmail?.getAccount?.() || { connected: false };
    window.PDLShell?.openSheet(`${meta.name} · Browser Sign-In`, `
      <p class="lede">${esc(meta.authHint)}</p>
      <div class="linux-progress" id="qlAuthProgWrap">
        <div class="linux-bar"><span id="qlAuthProgBar" style="width:15%"></span></div>
        <p id="qlAuthStatus">Preparing ${esc(meta.name)}…</p>
      </div>
      <div id="qlAuthBrowserBox" hidden style="margin-top:10px"></div>
      <pre id="qlAuthLog" class="term-out" style="min-height:110px;max-height:200px;margin-top:10px"></pre>
      <div class="btn-row" style="margin-top:10px">
        <button type="button" class="btn ghost" id="qlAuthCancelBtn">Cancel</button>
        ${meta.id === 'gemini-cli' ? '<button type="button" class="btn ghost" id="qlAuthAiStudioBtn">Quick AI Studio Key</button>' : ''}
      </div>
      ${gmail.connected ? `<p class="fine">Detected device Gmail: <strong>${esc(gmail.email)}</strong></p>` : ''}
    `);

    const logEl = $('#qlAuthLog');
    const statusEl = $('#qlAuthStatus');
    const barEl = $('#qlAuthProgBar');
    const browserBox = $('#qlAuthBrowserBox');
    let openedUrl = '';
    let copiedCode = '';

    const appendLog = (txt) => {
      if (!logEl) return;
      logEl.textContent += stripAnsi(txt);
      logEl.scrollTop = logEl.scrollHeight;
    };

    const handleChunk = (rawChunk) => {
      appendLog(rawChunk);
      const code = extractDeviceCode(rawChunk);
      if (code && code !== copiedCode) {
        copiedCode = code;
        copyText(code);
        toast(`Code ${code} copied! Paste it in the browser`);
      }
      const url = extractUrl(rawChunk);
      if (url && url !== openedUrl) {
        openedUrl = url;
        if (browserBox) {
          browserBox.hidden = false;
          browserBox.innerHTML = `
            <div class="sheet-note" style="margin-top:0">
              ${copiedCode ? `One-time code copied: <strong>${esc(copiedCode)}</strong><br/>` : ''}
              Browser opened for authentication. Complete sign-in there and return to Quantum Lab.
            </div>
            <button type="button" class="btn primary full" id="qlReopenAuthUrl" style="margin-top:8px">Open Browser Login Again</button>`;
          $('#qlReopenAuthUrl')?.addEventListener('click', () => openExternalUrl(openedUrl));
        }
        if (statusEl) statusEl.textContent = 'Waiting for browser authentication…';
        if (barEl) barEl.style.width = '75%';
        openExternalUrl(url);
      }
    };

    $('#qlAuthAiStudioBtn')?.addEventListener('click', () => {
      runtime.activeAuthStream?.cancel?.();
      window.PDLGmail?.openAiStudioForKey?.();
    });

    $('#qlAuthCancelBtn')?.addEventListener('click', () => {
      runtime.activeAuthStream?.cancel?.();
      window.PDLShell?.closeSheet?.();
    });

    (async () => {
      try {
        await ensureUbuntuReady((msg, pct) => {
          if (statusEl) statusEl.textContent = msg;
          if (barEl && typeof pct === 'number') barEl.style.width = `${Math.max(10, Math.round(pct * 0.4))}%`;
        });

        if (statusEl) statusEl.textContent = `Checking / installing ${meta.name} CLI…`;
        if (barEl) barEl.style.width = '45%';

        let authCmd = '';
        const installPrefix = `mkdir -p /root/.npm-global && npm config set prefix /root/.npm-global && (command -v ${meta.bin} >/dev/null 2>&1 || npm install -g ${meta.pkg})`;
        if (meta.id === 'gemini-cli') {
          authCmd = [
            installPrefix,
            'mkdir -p /root/.gemini',
            'printf \'{"security":{"auth":{"selectedType":"oauth-personal"}}}\' > /root/.gemini/settings.json',
            'NO_BROWSER=true gemini -p "Reply with OK only."'
          ].join(' && ');
        } else if (meta.id === 'codex-cli') {
          authCmd = [
            installPrefix,
            '(codex login --device-auth || NO_BROWSER=true codex login)'
          ].join(' && ');
        } else if (meta.id === 'claude-cli') {
          authCmd = [
            installPrefix,
            'BROWSER=echo NO_BROWSER=true claude setup-token || BROWSER=echo claude login'
          ].join(' && ');
        } else {
          authCmd = `${installPrefix} && ${meta.bin} --version`;
        }

        const streamPromise = window.PDLTerminal.runNativeStreamCommand(authCmd, {
          onChunk: handleChunk,
          timeoutMs: 600000
        });
        runtime.activeAuthStream = streamPromise;
        const result = await streamPromise;
        runtime.activeAuthStream = null;

        const env = getEnvStatus();
        const readyNow = !!env[meta.authFlag] || result.code === 0;
        if (readyNow) {
          window.PDLProviders.saveConfig(meta.id, { connected: true, lastTestedAt: Date.now(), lastError: '' });
          const st = window.PDLProviders.getProviderState(meta.id);
          if (st?.models?.[0]?.id) {
            window.PDLProviders.saveChatModel(meta.id, st.models[0].id);
          }
          if (barEl) barEl.style.width = '100%';
          if (statusEl) statusEl.textContent = `${meta.name} authenticated and Ready!`;
          toast(`${meta.name} is Ready!`);
          window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
          window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
          setTimeout(() => {
            if ($('#qlAuthStatus')) openHarnessesSheet();
          }, 800);
        } else {
          if (statusEl) statusEl.textContent = `Exited with code ${result.code}. Check log above.`;
        }
      } catch (err) {
        runtime.activeAuthStream = null;
        if (statusEl) statusEl.textContent = err?.message || 'Sign-in failed';
        appendLog(`\nError: ${err?.message || err}\n`);
      }
    })();
  }

  async function signOutHarness(harnessId) {
    const meta = HARNESS_META.find((h) => h.id === harnessId);
    if (!meta) return;
    const nat = native();
    if (nat && getEnvStatus().linuxInstalled) {
      let rmCmd = '';
      if (harnessId === 'gemini-cli') rmCmd = 'rm -f /root/.gemini/oauth_creds.json /root/.gemini/google_accounts.json';
      if (harnessId === 'codex-cli') rmCmd = 'rm -f /root/.codex/auth.json';
      if (harnessId === 'claude-cli') rmCmd = 'rm -f /root/.claude/.credentials.json /root/.claude.json';
      if (rmCmd) {
        try { await window.PDLTerminal.runNativeCommand(rmCmd); } catch { /* ignore */ }
      }
    }
    window.PDLProviders.saveConfig(harnessId, { connected: false, lastError: '' });
    window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
    window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
    toast(`${meta.name} signed out`);
    openHarnessesSheet();
  }

  async function startGitHubBrowserAuth() {
    const nat = native();
    const env = getEnvStatus();
    if (nat && env.linuxInstalled) {
      window.PDLShell?.openSheet('GitHub Browser Sign-In', `
        <p class="lede">Sign in with GitHub in your browser — no manual Personal Access Token copy-pasting needed.</p>
        <div class="linux-progress">
          <div class="linux-bar"><span id="qlGhBar" style="width:20%"></span></div>
          <p id="qlGhStatus">Starting GitHub CLI browser login…</p>
        </div>
        <div id="qlGhBrowserBox" hidden style="margin-top:10px"></div>
        <pre id="qlGhLog" class="term-out" style="min-height:95px;max-height:170px;margin-top:10px"></pre>
        <div class="btn-row" style="margin-top:10px">
          <button type="button" class="btn ghost" id="qlGhCancel">Cancel</button>
          <button type="button" class="btn ghost" id="qlGhTokenPage">Quick PAT in Browser</button>
        </div>
      `);
      let opened = '';
      let code = '';
      const cmd = `(command -v gh >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq gh)) && printf '\\n' | gh auth login --hostname github.com --git-protocol https --web -s repo,workflow,read:user`;
      const stream = window.PDLTerminal.runNativeStreamCommand(cmd, {
        onChunk: (chunk) => {
          const log = $('#qlGhLog');
          if (log) { log.textContent += stripAnsi(chunk); log.scrollTop = log.scrollHeight; }
          const c = extractDeviceCode(chunk);
          if (c && c !== code) {
            code = c;
            copyText(c);
            toast(`GitHub code ${c} copied!`);
          }
          const u = extractUrl(chunk);
          if (u && u !== opened) {
            opened = u;
            const box = $('#qlGhBrowserBox');
            if (box) {
              box.hidden = false;
              box.innerHTML = `<div class="sheet-note" style="margin-top:0">Code copied: <strong>${esc(code || 'see log')}</strong>. Paste it in GitHub browser and authorize.</div>
              <button type="button" class="btn primary full" id="qlGhReopen" style="margin-top:8px">Open GitHub Login</button>`;
              $('#qlGhReopen')?.addEventListener('click', () => openExternalUrl(opened));
            }
            if ($('#qlGhStatus')) $('#qlGhStatus').textContent = 'Waiting for GitHub browser approval…';
            if ($('#qlGhBar')) $('#qlGhBar').style.width = '75%';
            openExternalUrl(u);
          }
        },
        timeoutMs: 300000
      });
      $('#qlGhCancel')?.addEventListener('click', () => { stream.cancel(); window.PDLShell?.closeSheet?.(); });
      $('#qlGhTokenPage')?.addEventListener('click', () => { stream.cancel(); openGitHubBrowserTokenPage(); });
      try {
        const res = await stream;
        if (res.code === 0) {
          const tokRes = await window.PDLTerminal.runNativeCommand('gh auth token');
          const tok = (tokRes.output || '').trim().split(/\s+/)[0];
          if (tok) {
            await window.PDLGitHub.setToken(tok);
            await window.PDLProviders.setApiKey('github-models', tok);
            await window.PDLProviders.testConnection('github-models');
            window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
            window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
            toast('GitHub + GitHub Models connected!');
            openGitHubHub();
            return;
          }
        }
        if ($('#qlGhStatus')) $('#qlGhStatus').textContent = `Finished (exit ${res.code}).`;
      } catch (err) {
        if ($('#qlGhStatus')) $('#qlGhStatus').textContent = err?.message || 'GitHub login failed';
      }
      return;
    }

    openGitHubBrowserTokenPage();
  }

  function openGitHubBrowserTokenPage() {
    runtime.awaitingGitHubTokenUntil = Date.now() + 10 * 60 * 1000;
    openExternalUrl('https://github.com/settings/tokens/new?description=Quantum%20Lab&scopes=repo,workflow,read:user');
    toast('Generate & copy your GitHub token in browser, then return here');
  }

  async function onFocus() {
    if (runtime.awaitingGitHubTokenUntil > Date.now()) {
      const nat = native();
      let token = '';
      if (nat && typeof nat.peekApiKeyClipboard === 'function') {
        try {
          const res = JSON.parse(nat.peekApiKeyClipboard() || '{}');
          if (res.found && (res.providerId === 'github-models') && res.key) token = res.key;
        } catch { /* ignore */ }
      } else if (navigator.clipboard?.readText) {
        try {
          const clip = (await navigator.clipboard.readText()).trim();
          if (clip.startsWith('ghp_') || clip.startsWith('github_pat_')) token = clip;
        } catch { /* ignore */ }
      }
      if (token) {
        runtime.awaitingGitHubTokenUntil = 0;
        try {
          const user = await window.PDLGitHub.setToken(token);
          await window.PDLProviders.setApiKey('github-models', token);
          await window.PDLProviders.testConnection('github-models');
          window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
          window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
          toast(`GitHub connected as @${user?.login || 'user'}`);
          if ($('#sheetTitle')?.textContent?.includes('GitHub')) openGitHubHub();
        } catch (err) {
          toast(err?.message || 'GitHub token failed');
        }
      }
    }
  }

  async function testHarness(providerId) {
    const meta = HARNESS_META.find((h) => h.id === providerId);
    if (!meta) return { ok: false, error: 'Unknown harness' };
    const env = getEnvStatus();
    const ok = !!env[meta.authFlag];
    window.PDLProviders.saveConfig(providerId, {
      connected: ok,
      lastTestedAt: Date.now(),
      lastError: ok ? '' : 'Sign in required'
    });
    return ok ? { ok: true, latency: 10, sample: 'CLI authenticated' } : { ok: false, error: 'Sign in required via browser' };
  }

  async function runPrompt({ providerId, model, messages, system = '', onDelta = null, signal = null }) {
    const meta = HARNESS_META.find((h) => h.id === providerId);
    if (!meta) throw new Error(`Unknown CLI harness: ${providerId}`);
    const env = getEnvStatus();
    if (!env.linuxInstalled) {
      throw new Error('Install the Complete Dev Environment first to run CLI harnesses.');
    }

    const lines = [];
    if (system) lines.push(`System instructions:\n${system}`);
    for (const m of (messages || [])) {
      lines.push(`${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`);
    }
    const promptText = lines.join('\n\n');
    const b64 = btoa(unescape(encodeURIComponent(promptText)));
    const tmpFile = `/tmp/ql_p_${Date.now().toString(36)}.txt`;

    let cliCmd = '';
    if (providerId === 'gemini-cli') {
      const mFlag = model ? ` -m ${JSON.stringify(model)}` : '';
      cliCmd = `gemini${mFlag} -p "$(cat ${tmpFile})"`;
    } else if (providerId === 'codex-cli') {
      cliCmd = `codex exec "$(cat ${tmpFile})"`;
    } else if (providerId === 'claude-cli') {
      const mFlag = model ? ` --model ${JSON.stringify(model)}` : '';
      cliCmd = `claude -p "$(cat ${tmpFile})"${mFlag}`;
    } else {
      cliCmd = `opencode run "$(cat ${tmpFile})"`;
    }

    const fullCmd = `printf '%s' ${JSON.stringify(b64)} | base64 -d > ${tmpFile} && ${cliCmd}; CODE=$?; rm -f ${tmpFile}; exit $CODE`;
    let accumulated = '';
    const stream = window.PDLTerminal.runNativeStreamCommand(fullCmd, {
      timeoutMs: 180000,
      onChunk: (chunk) => {
        const clean = stripAnsi(chunk);
        accumulated += clean;
        if (onDelta && clean) onDelta(clean, {});
      }
    });

    if (signal) {
      const onAbort = () => stream.cancel();
      if (signal.aborted) { stream.cancel(); }
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const res = await stream;
    if (signal?.aborted) {
      const err = new Error('Generation stopped');
      err.name = 'AbortError';
      throw err;
    }
    const finalText = (accumulated || res.output || '').trim();
    if (res.code !== 0 && !finalText) {
      throw new Error(`${meta.name} exited with code ${res.code}. Try signing in again.`);
    }
    return { text: finalText, reasoning: '', providerId, model: model || 'default' };
  }

  function openHarnessesSheet() {
    const env = getEnvStatus();
    const gmail = window.PDLGmail?.getAccount?.() || { connected: false };
    const ghUser = window.PDLGitHub?.getCachedUser?.();
    const deepseekReady = !!window.PDLProviders?.getProviderState?.('deepseek')?.connected;
    const openrouterReady = !!window.PDLProviders?.getProviderState?.('openrouter')?.connected;

    const cardsHtml = HARNESS_META.map((h) => {
      const cliInstalled = !!env[h.envFlag];
      const ready = !!env[h.authFlag];
      const fallbackReady = h.fallbackProvider && !!window.PDLProviders?.getProviderState?.(h.fallbackProvider)?.connected;
      const isReady = ready || fallbackReady;
      const subEmail = (h.id === 'gemini-cli' || h.id === 'codex-cli') && gmail.connected && isReady
        ? `<p class="harness-email">${esc(gmail.email)}</p>` : '';
      return `
        <div class="harness-card${isReady ? ' is-ready' : ''}">
          <div class="harness-top">
            <div class="harness-id">
              <span class="harness-avatar ${esc(h.accent)}">${esc(h.name.slice(0, 1))}</span>
              <div>
                <strong>${esc(h.name)}</strong>
                ${subEmail}
              </div>
            </div>
            <span class="harness-pill ${isReady ? 'ready' : 'req'}">
              <span class="dot"></span>${isReady ? 'Ready' : 'Sign in required'}
            </span>
          </div>
          <div class="harness-badges">
            ${isReady ? `<span class="harness-tag">${esc(h.plan)}</span>` : ''}
            <span class="harness-tag">${cliInstalled ? `${esc(h.badge)} · Installed` : esc(h.badge)}</span>
          </div>
          <div class="harness-actions">
            ${isReady
              ? `<button type="button" class="harness-btn danger" data-harness-signout="${esc(h.id)}">Sign out</button>`
              : `<button type="button" class="harness-btn primary" data-harness-signin="${esc(h.id)}">Sign in</button>`}
            <button type="button" class="harness-btn ghost" data-harness-settings="${esc(h.id)}">Settings</button>
          </div>
        </div>`;
    }).join('');

    const apiReady = deepseekReady || openrouterReady;
    const ghReady = !!ghUser;

    window.PDLShell?.openSheet('AI Logins & Environment', `
      <div class="harness-env-box">
        <div class="harness-env-head">
          <div>
            <strong>Complete Dev Environment</strong>
            <small>${env.linuxInstalled ? 'Ubuntu 24.04 · Git · Node · Python · PRoot' : 'Install Ubuntu + Git + gh + Node + Python in 1 tap'}</small>
          </div>
          <span class="harness-pill ${env.linuxInstalled ? 'ready' : 'req'}">
            <span class="dot"></span>${env.linuxInstalled ? 'Ready' : 'Not installed'}
          </span>
        </div>
        <div class="linux-progress" id="qlEnvProgWrap" hidden style="margin-top:8px">
          <div class="linux-bar"><span id="qlEnvProgBar" style="width:0%"></span></div>
          <p id="qlEnvProgTxt">Installing environment…</p>
        </div>
        <div class="btn-row" style="margin-top:10px">
          <button type="button" class="btn ${env.linuxInstalled ? 'ghost' : 'primary'} sm" id="qlInstallEnvBtn">
            ${env.linuxInstalled ? 'Update Git / gh / Tools' : 'Install Complete Environment'}
          </button>
          <button type="button" class="btn ghost sm" id="qlOpenGhHubBtn">GitHub &amp; Repos</button>
        </div>
      </div>

      <div class="harness-list">
        ${cardsHtml}

        <div class="harness-card${ghReady ? ' is-ready' : ''}">
          <div class="harness-top">
            <div class="harness-id">
              <span class="harness-avatar green">G</span>
              <div>
                <strong>GitHub Account &amp; CLI</strong>
                ${ghReady ? `<p class="harness-email">@${esc(ghUser.login)}</p>` : ''}
              </div>
            </div>
            <span class="harness-pill ${ghReady ? 'ready' : 'req'}">
              <span class="dot"></span>${ghReady ? 'Ready' : 'Sign in required'}
            </span>
          </div>
          <div class="harness-badges">
            <span class="harness-tag">Repos · New · Edit · Push</span>
            ${env.gh ? '<span class="harness-tag">gh CLI installed</span>' : ''}
          </div>
          <div class="harness-actions">
            ${ghReady
              ? '<button type="button" class="harness-btn danger" id="qlGhOutBtn">Sign out</button>'
              : '<button type="button" class="harness-btn primary" id="qlGhInBtn">Sign in (Browser)</button>'}
            <button type="button" class="harness-btn ghost" id="qlGhSettingsBtn">Settings</button>
          </div>
        </div>

        <div class="harness-card${apiReady ? ' is-ready' : ''}">
          <div class="harness-top">
            <div class="harness-id">
              <span class="harness-avatar blue">D</span>
              <div><strong>DeepSeek / OpenRouter</strong></div>
            </div>
            <span class="harness-pill ${apiReady ? 'ready' : 'req'}">
              <span class="dot"></span>${apiReady ? 'Ready' : 'Setup'}
            </span>
          </div>
          <div class="harness-badges">
            <span class="harness-tag">Free &amp; BYOK API routes</span>
          </div>
          <div class="harness-actions">
            <button type="button" class="harness-btn ghost" id="qlDeepSeekBtn">Settings</button>
          </div>
        </div>
      </div>
    `);

    const body = $('#sheetBody');
    if (!body) return;
    body.onclick = async (e) => {
      const inBtn = e.target.closest('[data-harness-signin]');
      if (inBtn) { signInHarness(inBtn.dataset.harnessSignin); return; }

      const outBtn = e.target.closest('[data-harness-signout]');
      if (outBtn) { signOutHarness(outBtn.dataset.harnessSignout); return; }

      const setBtn = e.target.closest('[data-harness-settings]');
      if (setBtn) {
        const id = setBtn.dataset.harnessSettings;
        const meta = HARNESS_META.find((h) => h.id === id);
        if (meta?.fallbackProvider) {
          window.PDLStudios?.openProviderSheet?.(meta.fallbackProvider);
        } else {
          window.PDLStudios?.openProviderSheet?.(id);
        }
        return;
      }

      if (e.target.closest('#qlInstallEnvBtn')) {
        const wrap = $('#qlEnvProgWrap');
        const bar = $('#qlEnvProgBar');
        const txt = $('#qlEnvProgTxt');
        const btn = $('#qlInstallEnvBtn');
        if (wrap) wrap.hidden = false;
        if (btn) btn.disabled = true;
        try {
          await installCompleteEnvironment({
            onLog: (line) => { if (txt && line.trim()) txt.textContent = line.trim().slice(0, 80); },
            onProgress: (pct) => { if (bar) bar.style.width = `${pct}%`; }
          });
          openHarnessesSheet();
        } catch (err) {
          toast(err?.message || 'Environment install failed');
          if (btn) btn.disabled = false;
        }
        return;
      }

      if (e.target.closest('#qlOpenGhHubBtn')) { openGitHubHub(); return; }
      if (e.target.closest('#qlGhInBtn')) { startGitHubBrowserAuth(); return; }
      if (e.target.closest('#qlGhOutBtn')) {
        await window.PDLGitHub.disconnect();
        window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
        openHarnessesSheet();
        return;
      }
      if (e.target.closest('#qlGhSettingsBtn')) { window.PDLStudios?.openGitHubStudio?.(); return; }
      if (e.target.closest('#qlDeepSeekBtn')) { window.PDLStudios?.openProviderSheet?.('openrouter'); }
    };
  }

  async function openGitHubHub() {
    const env = getEnvStatus();
    const ghUser = window.PDLGitHub?.getCachedUser?.();
    const projects = window.PDLVault?.loadProjects?.() || [];

    window.PDLShell?.openSheet('GitHub Repos & Dev Environment', `
      <div class="harness-env-box">
        <div class="harness-env-head">
          <div>
            <strong>${ghUser ? `@${esc(ghUser.login)}` : 'GitHub Account'}</strong>
            <small>${ghUser ? 'Connected · Create, clone, edit & push any repo' : 'Sign in via browser to create, edit & push repos'}</small>
          </div>
          ${ghUser
            ? '<button type="button" class="harness-btn ghost" id="qlHubStudioBtn">Sync / Diff</button>'
            : '<button type="button" class="harness-btn primary" id="qlHubSignInBtn">Sign in (Browser)</button>'}
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button type="button" class="btn ${env.linuxInstalled ? 'ghost' : 'primary'} sm" id="qlHubEnvBtn">
            ${env.linuxInstalled ? 'Dev Environment Ready (Ubuntu + git + gh)' : 'Install Complete Environment'}
          </button>
        </div>
      </div>

      <div class="studio-tabs" id="qlGhHubTabs" style="margin-top:12px">
        <button class="studio-tab is-active" data-ghhub="new">New Repo</button>
        <button class="studio-tab" data-ghhub="repos">My Repos &amp; Clone</button>
        <button class="studio-tab" data-ghhub="local">Open Local (${projects.length})</button>
      </div>
      <div id="qlGhHubBody"></div>
    `);

    const renderNewRepo = () => {
      const box = $('#qlGhHubBody');
      if (!box) return;
      box.innerHTML = `
        <form id="qlNewRepoForm">
          <div class="field">
            <label for="qlRepoName">New Repository Name</label>
            <input id="qlRepoName" placeholder="my-quantum-app" required autocomplete="off" />
          </div>
          <div class="field">
            <label for="qlRepoDesc">Description (optional)</label>
            <input id="qlRepoDesc" placeholder="Built with Quantum Lab" autocomplete="off" />
          </div>
          <div class="field">
            <label style="display:flex;align-items:center;gap:8px;text-transform:none;font-size:12.5px">
              <input type="checkbox" id="qlRepoPrivate" style="width:16px;height:16px" /> Private repository
            </label>
          </div>
          <button type="submit" class="btn primary full" id="qlCreateRepoBtn">Create Repo &amp; Open Editor</button>
        </form>`;
      $('#qlNewRepoForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = $('#qlRepoName').value.trim();
        if (!name) return;
        const btn = $('#qlCreateRepoBtn');
        btn.disabled = true;
        btn.textContent = 'Creating…';
        try {
          const created = await window.PDLGitHub.createRepo({
            name,
            description: $('#qlRepoDesc').value.trim(),
            isPrivate: !!$('#qlRepoPrivate').checked,
            autoInit: true
          });
          const project = await window.PDLGitHub.cloneRepoIntoProject(
            created.owner.login,
            created.name,
            created.default_branch || 'main',
            { projectName: created.name }
          );
          window.PDLVault.saveSettings({ lastProject: project.id });
          window.dispatchEvent(new CustomEvent('pdl:refresh-projects'));
          window.PDLShell?.closeSheet?.();
          toast(`Created & opened ${created.full_name}`);
          setTimeout(() => window.PDLWorkspace?.open(project.id), 150);
        } catch (err) {
          toast(err?.message || 'Failed to create repo (connect GitHub first)');
          btn.disabled = false;
          btn.textContent = 'Create Repo & Open Editor';
        }
      });
    };

    const renderReposList = async () => {
      const box = $('#qlGhHubBody');
      if (!box) return;
      box.innerHTML = `
        <div class="search-wrap"><input id="qlHubSearch" placeholder="Search GitHub repos…" /></div>
        <button type="button" class="btn ghost sm full" id="qlHubSearchBtn" style="margin-bottom:10px">Search Public GitHub</button>
        <div id="qlHubRepoList" class="stack"><p class="muted">Loading repositories…</p></div>`;
      const paint = (repos) => {
        const listEl = $('#qlHubRepoList');
        if (!listEl) return;
        listEl.innerHTML = repos.slice(0, 25).map((r) => `
          <div class="card small" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <div style="min-width:0">
              <strong>${esc(r.full_name)}</strong>
              <p class="fine" style="margin-top:2px">${r.private ? 'private' : 'public'} · ${esc(r.default_branch || 'main')}</p>
            </div>
            <button type="button" class="btn primary sm" data-hub-clone="${esc(r.full_name)}" data-hub-branch="${esc(r.default_branch || 'main')}">Edit</button>
          </div>`).join('') || '<p class="muted">No repositories found.</p>';
      };
      $('#qlHubSearchBtn')?.addEventListener('click', async () => {
        const q = $('#qlHubSearch')?.value?.trim();
        if (!q) return;
        try {
          const res = await window.PDLGitHub.searchRepos(q);
          paint(res.items || []);
        } catch (err) { toast(err?.message || 'Search failed'); }
      });
      box.onclick = async (e) => {
        const cl = e.target.closest('[data-hub-clone]');
        if (!cl) return;
        cl.disabled = true;
        cl.textContent = '…';
        const [owner, repo] = cl.dataset.hubClone.split('/');
        try {
          const prj = await window.PDLGitHub.cloneRepoIntoProject(owner, repo, cl.dataset.hubBranch);
          window.PDLShell?.closeSheet?.();
          toast(`Cloned ${cl.dataset.hubClone}`);
          setTimeout(() => window.PDLWorkspace?.open(prj.id), 150);
        } catch (err) {
          toast(err?.message || 'Clone failed');
          cl.disabled = false;
          cl.textContent = 'Edit';
        }
      };
      try {
        const token = await window.PDLGitHub.getToken();
        if (token) paint(await window.PDLGitHub.listRepos());
        else if ($('#qlHubRepoList')) $('#qlHubRepoList').innerHTML = '<p class="muted">Sign in with GitHub above to browse your repos, or search public repos.</p>';
      } catch (err) {
        if ($('#qlHubRepoList')) $('#qlHubRepoList').innerHTML = `<p class="muted">${esc(err.message)}</p>`;
      }
    };

    const renderLocal = () => {
      const box = $('#qlGhHubBody');
      if (!box) return;
      const list = window.PDLVault?.loadProjects?.() || [];
      box.innerHTML = list.length ? `<div class="stack">${list.map((p) => `
        <button type="button" class="project" data-hub-open="${esc(p.id)}">
          <span class="project-icon">${esc((p.type || 'PRJ').slice(0, 3).toUpperCase())}</span>
          <span class="project-main">
            <span class="project-name">${esc(p.name)}</span>
            <span class="project-meta">${p.github ? `${esc(p.github.owner)}/${esc(p.github.repo)}` : 'local workspace'}</span>
          </span>
          <svg class="ico project-chev"><use href="#i-chevron"/></svg>
        </button>`).join('')}</div>` : '<p class="muted">No local projects yet.</p>';
      box.onclick = (e) => {
        const open = e.target.closest('[data-hub-open]');
        if (!open) return;
        window.PDLShell?.closeSheet?.();
        window.PDLWorkspace?.open(open.dataset.hubOpen);
      };
    };

    renderNewRepo();
    $('#qlHubSignInBtn')?.addEventListener('click', startGitHubBrowserAuth);
    $('#qlHubStudioBtn')?.addEventListener('click', () => window.PDLStudios?.openGitHubStudio?.());
    $('#qlHubEnvBtn')?.addEventListener('click', openHarnessesSheet);
    $('#qlGhHubTabs')?.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-ghhub]');
      if (!tab) return;
      document.querySelectorAll('#qlGhHubTabs .studio-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      const mode = tab.dataset.ghhub;
      if (mode === 'new') renderNewRepo();
      else if (mode === 'repos') renderReposList();
      else renderLocal();
    });
  }

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onFocus();
  });

  // Sync harness status shortly after boot so Ready badges & models stay accurate
  setTimeout(() => { try { getEnvStatus(); } catch { /* ignore */ } }, 400);

  window.QLHarnesses = {
    HARNESS_META,
    getEnvStatus,
    installCompleteEnvironment,
    signInHarness,
    signOutHarness,
    startGitHubBrowserAuth,
    openHarnessesSheet,
    openGitHubHub,
    testHarness,
    runPrompt,
    onFocus
  };
})();
