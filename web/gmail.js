/* Quantum Lab — 1-Tap Gmail Account & AI Key Auto-Connect */
(() => {
  'use strict';

  const STORAGE_KEY = 'ql.gmail.account.v1';
  const PROMPTED_KEY = 'ql.gmail.prompted.v1';
  const AI_STUDIO_URL = 'https://aistudio.google.com/apikey';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v = '') => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const runtime = {
    awaitingKeyUntil: 0,
    checkingClipboard: false
  };

  function hasNativeGmail() {
    return !!(window.PDLNative && typeof window.PDLNative.connectGmailAccount === 'function');
  }

  function toast(msg) {
    if (window.PDLNotify) window.PDLNotify(msg);
  }

  function parseJson(raw, fallback) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch { return fallback; }
  }

  function getAccount() {
    if (window.PDLNative && typeof window.PDLNative.getGmailAccount === 'function') {
      const nativeInfo = parseJson(window.PDLNative.getGmailAccount(), { connected: false });
      if (nativeInfo && nativeInfo.connected && nativeInfo.email) {
        return nativeInfo;
      }
    }
    try {
      const saved = parseJson(localStorage.getItem(STORAGE_KEY) || 'null', null);
      if (saved && saved.connected && saved.email) return saved;
    } catch { /* ignore */ }
    return { connected: false };
  }

  function saveWebAccount(email, name = '') {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) return { connected: false };
    const localPart = cleanEmail.split('@')[0] || cleanEmail;
    const derivedName = name || localPart
      .replace(/[._-]+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const info = {
      connected: true,
      email: cleanEmail,
      name: derivedName,
      connectedAt: Date.now()
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(info)); } catch { /* ignore */ }
    notifyAccountChange(info);
    return info;
  }

  function notifyAccountChange(info) {
    window.dispatchEvent(new CustomEvent('ql:gmail-changed', { detail: info || getAccount() }));
    window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
    window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
  }

  function connect() {
    if (hasNativeGmail()) {
      window.PDLNative.connectGmailAccount();
      return true;
    }
    openWebGmailSheet();
    return false;
  }

  function disconnect() {
    if (window.PDLNative && typeof window.PDLNative.disconnectGmailAccount === 'function') {
      window.PDLNative.disconnectGmailAccount();
    }
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    notifyAccountChange({ connected: false });
    toast('Gmail disconnected');
  }

  function openAiStudioForKey() {
    runtime.awaitingKeyUntil = Date.now() + 10 * 60 * 1000;
    const a = document.createElement('a');
    a.href = AI_STUDIO_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('Copy your AIza… key in Google AI Studio and return here');
  }

  function detectKeyProvider(raw) {
    const text = String(raw || '').trim();
    if (!text || text.length < 16 || text.length > 256 || /\s/.test(text)) return '';
    if (text.startsWith('AIza')) return 'gemini';
    if (text.startsWith('sk-or-v1-')) return 'openrouter';
    if (text.startsWith('gsk_')) return 'groq';
    if (text.startsWith('csk-')) return 'cerebras';
    if (text.startsWith('hf_')) return 'huggingface';
    if (text.startsWith('nvapi-')) return 'nvidia';
    return '';
  }

  async function tryAutoConnectClipboard({ silent = false } = {}) {
    if (runtime.checkingClipboard) return false;
    runtime.checkingClipboard = true;
    try {
      let detected = null;
      if (window.PDLNative && typeof window.PDLNative.peekApiKeyClipboard === 'function') {
        const res = parseJson(window.PDLNative.peekApiKeyClipboard(), null);
        if (res && res.found && res.providerId && res.key) detected = res;
      } else if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        try {
          const text = await navigator.clipboard.readText();
          const providerId = detectKeyProvider(text);
          if (providerId) detected = { found: true, providerId, key: text.trim() };
        } catch { /* clipboard permission denied */ }
      }

      if (!detected) {
        if (!silent) toast('No API key found in clipboard yet');
        return false;
      }

      const existing = await window.PDLProviders.getApiKey(detected.providerId);
      if (existing === detected.key) {
        if (!silent) toast('This API key is already connected');
        return false;
      }

      await window.PDLProviders.setApiKey(detected.providerId, detected.key);
      const meta = window.PDLProviders.getProviderMeta(detected.providerId);
      const defaultModel = meta?.models?.[0]?.id || '';
      if (defaultModel) {
        window.PDLProviders.saveConfig(detected.providerId, { customModel: defaultModel });
        window.PDLProviders.saveChatModel(detected.providerId, defaultModel);
      }
      const testRes = await window.PDLProviders.testConnection(detected.providerId, defaultModel);
      runtime.awaitingKeyUntil = 0;
      window.PDLShell?.closeSheet?.();
      window.dispatchEvent(new CustomEvent('pdl:refresh-ai'));
      window.dispatchEvent(new CustomEvent('pdl:refresh-profile'));
      if (testRes.ok) {
        toast(`${meta ? meta.name : detected.providerId} auto-connected (${testRes.latency}ms)`);
      } else {
        toast(`${meta ? meta.name : detected.providerId} key saved`);
      }
      return true;
    } finally {
      runtime.checkingClipboard = false;
    }
  }

  function openGmailSheet() {
    const acc = getAccount();
    const geminiState = window.PDLProviders?.getProviderState?.('gemini');
    const geminiReady = !!(geminiState && geminiState.connected);

    if (acc.connected) {
      window.PDLShell?.openSheet('Gmail Account', `
        <div class="kv"><span>Gmail</span><span>${esc(acc.email)}</span></div>
        <div class="kv"><span>Name</span><span>${esc(acc.name || 'Google User')}</span></div>
        <div class="kv"><span>Gemini AI</span><span>${geminiReady ? 'connected' : 'tap below for free key'}</span></div>
        <p class="fine">Your Gmail account is linked on this device. No manual login needed on future launches.</p>
        <div class="btn-row" style="margin-top:12px">
          ${!geminiReady ? '<button type="button" class="btn primary" id="qlGoogleGeminiBtn">Connect Gemini with Google</button>' : ''}
          <button type="button" class="btn ghost" id="qlAutoClipBtn">Auto-detect copied key</button>
        </div>
        <div class="btn-row" style="margin-top:8px">
          ${hasNativeGmail() ? '<button type="button" class="btn ghost" id="qlSwitchGmailBtn">Switch Gmail</button>' : ''}
          <button type="button" class="btn ghost" id="qlDisconnectGmailBtn" style="color:#ff9b9b;border-color:rgba(255,115,115,.25)">Disconnect</button>
        </div>
      `);
      $('#qlGoogleGeminiBtn')?.addEventListener('click', connectGeminiWithGoogle);
      $('#qlAutoClipBtn')?.addEventListener('click', () => tryAutoConnectClipboard({ silent: false }));
      $('#qlSwitchGmailBtn')?.addEventListener('click', () => {
        window.PDLShell?.closeSheet?.();
        connect();
      });
      $('#qlDisconnectGmailBtn')?.addEventListener('click', () => {
        disconnect();
        window.PDLShell?.closeSheet?.();
      });
      return;
    }

    openWebGmailSheet();
  }

  function openWebGmailSheet() {
    if (hasNativeGmail()) {
      connect();
      return;
    }
    window.PDLShell?.openSheet('Connect Gmail', `
      <p class="lede">Link your Gmail profile in Quantum Lab. In the Android APK, this uses your phone's 1-tap Google account picker automatically.</p>
      <form id="qlWebGmailForm">
        <div class="field">
          <label for="qlGmailInput">Gmail Address</label>
          <input id="qlGmailInput" type="email" placeholder="you@gmail.com" required autocomplete="email" />
        </div>
        <div class="btn-row">
          <button type="button" class="btn ghost" data-close-sheet>Cancel</button>
          <button type="submit" class="btn primary">Connect Gmail</button>
        </div>
      </form>
      <div class="hr"></div>
      <button type="button" class="btn ghost full" id="qlWebGeminiBtn">Connect Gemini with Google</button>
      <p class="fine">On the Android APK, the official Gemini CLI browser flow stores its own credential privately and refreshes it. The web build needs a supported API-key fallback.</p>
      <button type="button" class="btn ghost full" id="qlWebClipBtn" style="margin-top:8px">Auto-detect copied API key</button>
    `);
    $('#qlWebGmailForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = $('#qlGmailInput')?.value?.trim() || '';
      if (!email.includes('@')) { toast('Enter a valid Gmail address'); return; }
      saveWebAccount(email);
      window.PDLShell?.closeSheet?.();
      toast(`Connected ${email}`);
    });
    $('#qlWebGeminiBtn')?.addEventListener('click', connectGeminiWithGoogle);
    $('#qlWebClipBtn')?.addEventListener('click', () => tryAutoConnectClipboard({ silent: false }));
  }

  function connectGeminiWithGoogle() {
    window.PDLShell?.closeSheet?.();
    if (window.QLHarnesses?.signInHarness) {
      window.QLHarnesses.signInHarness('gemini-cli');
      return;
    }
    toast('Install the Android APK for official Google browser sign-in.');
  }

  function onAccount(raw) {
    const info = typeof raw === 'string' ? parseJson(raw, { connected: false }) : raw;
    if (info && info.connected && info.email) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(info)); } catch { /* ignore */ }
      notifyAccountChange(info);
      toast(`Connected ${info.email}`);
    } else {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
      notifyAccountChange({ connected: false });
    }
  }

  function onCancelled() {
    // Keep silent if user cancelled auto-prompt; nothing extra needed
  }

  function onFocus() {
    if (runtime.awaitingKeyUntil > Date.now()) {
      tryAutoConnectClipboard({ silent: true });
    }
  }

  function maybeAutoConnectOnBoot() {
    if (!hasNativeGmail()) return;
    const acc = getAccount();
    if (acc.connected) return;
    try {
      if (localStorage.getItem(PROMPTED_KEY)) return;
      localStorage.setItem(PROMPTED_KEY, '1');
    } catch { return; }
    setTimeout(() => {
      if (!getAccount().connected) {
        window.PDLNative.connectGmailAccount();
      }
    }, 550);
  }

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onFocus();
  });

  window.PDLGmail = {
    getAccount,
    connect,
    disconnect,
    openSheet: openGmailSheet,
    openAiStudioForKey,
    connectGeminiWithGoogle,
    tryAutoConnectClipboard,
    maybeAutoConnectOnBoot,
    onAccount,
    onCancelled,
    onFocus
  };
})();
