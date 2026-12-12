/* Pocket Developer Lab — AI Provider Marketplace & Unified Inference Client */
(() => {
  'use strict';

  const CONFIG_KEY = 'pdl.providers.config.v1';
  const USAGE_KEY = 'pdl.providers.usage.v1';
  const AGENT_MAP_KEY = 'pdl.agents.routing.v1';

  const PROVIDERS = [
    {
      id: 'gemini',
      name: 'Google Gemini',
      tier: 'free',
      tierLabel: 'free tier',
      requiresKey: true,
      keyPlaceholder: 'AIza…',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      pricing: 'Free tier (rate-limited) via Google AI Studio; pay-as-you-go for higher limits',
      rateLimits: 'Free: ~15 RPM / 1M TPM (varies by model)',
      capabilities: ['code', 'reasoning', 'vision', 'long-context'],
      models: [
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', ctx: '1M', free: true },
        { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', ctx: '1M', free: true },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', ctx: '1M', free: false }
      ],
      docsUrl: 'https://aistudio.google.com/apikey'
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      tier: 'free',
      tierLabel: 'free + paid',
      requiresKey: true,
      keyPlaceholder: 'sk-or-v1-…',
      baseUrl: 'https://openrouter.ai/api/v1',
      pricing: '$0 on :free routes; credits required for paid frontier models',
      rateLimits: 'Free routes: ~20 RPM / 200 RPD',
      capabilities: ['code', 'reasoning', 'multi-model'],
      models: [
        { id: 'qwen/qwen-2.5-coder-32b-instruct:free', label: 'Qwen 2.5 Coder 32B (free)', ctx: '32k', free: true },
        { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B (free)', ctx: '128k', free: true },
        { id: 'deepseek/deepseek-r1:free', label: 'DeepSeek R1 (free)', ctx: '64k', free: true },
        { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet (paid)', ctx: '200k', free: false },
        { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini (paid)', ctx: '128k', free: false }
      ],
      docsUrl: 'https://openrouter.ai/keys'
    },
    {
      id: 'github-models',
      name: 'GitHub Models',
      tier: 'free',
      tierLabel: 'free tier',
      requiresKey: true,
      keyPlaceholder: 'ghp_… or github_pat_…',
      baseUrl: 'https://models.inference.ai.azure.com',
      pricing: 'Free tier included with GitHub account (PAT with models:read)',
      rateLimits: 'Free tier: daily & per-minute token caps by model',
      capabilities: ['code', 'reasoning', 'free-with-github'],
      models: [
        { id: 'gpt-4o-mini', label: 'GPT-4o mini', ctx: '128k', free: true },
        { id: 'DeepSeek-R1', label: 'DeepSeek R1', ctx: '64k', free: true },
        { id: 'Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B', ctx: '128k', free: true },
        { id: 'Codestral-2501', label: 'Codestral 2501', ctx: '256k', free: true }
      ],
      docsUrl: 'https://github.com/marketplace/models'
    },
    {
      id: 'huggingface',
      name: 'Hugging Face',
      tier: 'free',
      tierLabel: 'free tier',
      requiresKey: true,
      keyPlaceholder: 'hf_…',
      baseUrl: 'https://router.huggingface.co/v1',
      pricing: 'Free monthly inference credits on Hugging Face account; Pro for higher limits',
      rateLimits: 'Free: shared rate limits',
      capabilities: ['open-weights', 'code'],
      models: [
        { id: 'Qwen/Qwen2.5-Coder-32B-Instruct', label: 'Qwen2.5-Coder 32B', ctx: '32k', free: true },
        { id: 'meta-llama/Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B', ctx: '128k', free: true }
      ],
      docsUrl: 'https://huggingface.co/settings/tokens'
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      tier: 'paid',
      tierLabel: 'paid API',
      requiresKey: true,
      keyPlaceholder: 'sk-…',
      baseUrl: 'https://api.deepseek.com',
      pricing: 'Paid API ($0.14–$0.55 / 1M tokens); no free permanent API tier',
      rateLimits: 'Dynamic based on account balance',
      capabilities: ['code', 'reasoning', 'fim'],
      models: [
        { id: 'deepseek-chat', label: 'DeepSeek V3 (chat)', ctx: '64k', free: false },
        { id: 'deepseek-reasoner', label: 'DeepSeek R1 (reasoner)', ctx: '64k', free: false }
      ],
      docsUrl: 'https://platform.deepseek.com/api_keys'
    },
    {
      id: 'qwen',
      name: 'Qwen (DashScope)',
      tier: 'paid',
      tierLabel: 'paid / quota',
      requiresKey: true,
      keyPlaceholder: 'sk-…',
      baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      pricing: 'Pay-as-you-go (new account promo credits may apply)',
      rateLimits: 'Account tier based',
      capabilities: ['code', 'multilingual'],
      models: [
        { id: 'qwen-coder-plus', label: 'Qwen Coder Plus', ctx: '128k', free: false },
        { id: 'qwen-plus', label: 'Qwen Plus', ctx: '128k', free: false },
        { id: 'qwen-max', label: 'Qwen Max', ctx: '32k', free: false }
      ],
      docsUrl: 'https://dashscope.console.aliyun.com/'
    },
    {
      id: 'ollama',
      name: 'Ollama (Local)',
      tier: 'local',
      tierLabel: 'local · $0',
      requiresKey: false,
      hasCustomUrl: true,
      keyPlaceholder: '(optional token)',
      baseUrl: 'http://127.0.0.1:11434',
      pricing: '100% free — runs on your own device or LAN Ollama server',
      rateLimits: 'Hardware limited only',
      capabilities: ['offline', 'private', 'code'],
      models: [
        { id: 'qwen2.5-coder:7b', label: 'qwen2.5-coder:7b', ctx: '32k', free: true },
        { id: 'llama3.2:3b', label: 'llama3.2:3b', ctx: '128k', free: true },
        { id: 'deepseek-coder-v2', label: 'deepseek-coder-v2', ctx: '64k', free: true }
      ],
      docsUrl: 'https://ollama.com/'
    },
    {
      id: 'opencode',
      name: 'OpenCode Server',
      tier: 'local',
      tierLabel: 'BYO endpoint',
      requiresKey: false,
      hasCustomUrl: true,
      keyPlaceholder: '(optional bearer token)',
      baseUrl: 'http://127.0.0.1:4096/v1',
      pricing: 'Connects only to your running OpenCode / compatible server endpoint',
      rateLimits: 'Depends on underlying provider',
      capabilities: ['agentic', 'local-cli-bridge'],
      models: [
        { id: 'default', label: 'Server default model', ctx: 'varies', free: true }
      ],
      docsUrl: 'https://opencode.ai/docs'
    },
    {
      id: 'antigravity',
      name: 'Google Antigravity',
      tier: 'paid',
      tierLabel: 'endpoint BYOK',
      requiresKey: true,
      hasCustomUrl: true,
      keyPlaceholder: 'API / gateway key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      pricing: 'Requires your authenticated Antigravity/Gemini API gateway or key; never marked connected without verification',
      rateLimits: 'Provider enforced',
      capabilities: ['code', 'reasoning', 'extension-api'],
      models: [
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (OpenAI compat)', ctx: '1M', free: true },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (OpenAI compat)', ctx: '1M', free: false }
      ],
      docsUrl: 'https://ai.google.dev/gemini-api/docs/openai'
    },
    {
      id: 'custom-openai',
      name: 'Custom OpenAI API',
      tier: 'local',
      tierLabel: 'custom',
      requiresKey: false,
      hasCustomUrl: true,
      keyPlaceholder: 'sk-… (optional)',
      baseUrl: 'https://api.openai.com/v1',
      pricing: 'Depends on your chosen compatible endpoint',
      rateLimits: 'Endpoint dependent',
      capabilities: ['openai-compatible'],
      models: [
        { id: 'gpt-4o-mini', label: 'gpt-4o-mini (or custom)', ctx: '128k', free: false }
      ],
      docsUrl: ''
    }
  ];

  const DEFAULT_AGENT_ROUTING = {
    architect: { provider: 'gemini', model: 'gemini-2.5-flash' },
    developer: { provider: 'openrouter', model: 'qwen/qwen-2.5-coder-32b-instruct:free' },
    debugger: { provider: 'gemini', model: 'gemini-2.0-flash' },
    tester: { provider: 'github-models', model: 'gpt-4o-mini' }
  };

  function secretKeyName(providerId) {
    return `provider.key.${providerId}`;
  }

  function loadConfigs() {
    try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}'); } catch { return {}; }
  }

  function saveConfig(providerId, patch) {
    const all = loadConfigs();
    all[providerId] = { ...(all[providerId] || {}), ...patch };
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(all)); } catch { /* ignore */ }
    return all[providerId];
  }

  function getProviderMeta(id) {
    return PROVIDERS.find((p) => p.id === id) || null;
  }

  function getProviderState(id) {
    const meta = getProviderMeta(id);
    if (!meta) return null;
    const cfg = loadConfigs()[id] || {};
    return {
      ...meta,
      baseUrl: cfg.baseUrl || meta.baseUrl,
      customModel: cfg.customModel || '',
      connected: !!cfg.connected,
      lastTestedAt: cfg.lastTestedAt || null,
      lastLatencyMs: cfg.lastLatencyMs || null,
      lastError: cfg.lastError || ''
    };
  }

  function loadAgentRouting() {
    try {
      const raw = JSON.parse(localStorage.getItem(AGENT_MAP_KEY) || '{}');
      return {
        architect: { ...DEFAULT_AGENT_ROUTING.architect, ...(raw.architect || {}) },
        developer: { ...DEFAULT_AGENT_ROUTING.developer, ...(raw.developer || {}) },
        debugger: { ...DEFAULT_AGENT_ROUTING.debugger, ...(raw.debugger || {}) },
        tester: { ...DEFAULT_AGENT_ROUTING.tester, ...(raw.tester || {}) },
        fallbackOrder: Array.isArray(raw.fallbackOrder) ? raw.fallbackOrder : ['gemini', 'openrouter', 'github-models', 'ollama']
      };
    } catch {
      return { ...DEFAULT_AGENT_ROUTING, fallbackOrder: ['gemini', 'openrouter', 'github-models', 'ollama'] };
    }
  }

  function saveAgentRouting(routing) {
    try { localStorage.setItem(AGENT_MAP_KEY, JSON.stringify(routing)); } catch { /* ignore */ }
  }

  function getUsage() {
    try { return JSON.parse(localStorage.getItem(USAGE_KEY) || '{"requests":0,"promptTokens":0,"completionTokens":0,"byProvider":{}}'); }
    catch { return { requests: 0, promptTokens: 0, completionTokens: 0, byProvider: {} }; }
  }

  function recordUsage(providerId, promptTokens = 0, completionTokens = 0) {
    const u = getUsage();
    u.requests += 1;
    u.promptTokens += Number(promptTokens) || 0;
    u.completionTokens += Number(completionTokens) || 0;
    u.byProvider[providerId] = u.byProvider[providerId] || { requests: 0, tokens: 0 };
    u.byProvider[providerId].requests += 1;
    u.byProvider[providerId].tokens += (Number(promptTokens) || 0) + (Number(completionTokens) || 0);
    try { localStorage.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* ignore */ }
  }

  async function setApiKey(providerId, key) {
    await window.PDLVault.saveSecret(secretKeyName(providerId), key);
    if (!key) {
      saveConfig(providerId, { connected: false, lastError: '' });
    }
  }

  async function getApiKey(providerId) {
    return window.PDLVault.getSecret(secretKeyName(providerId));
  }

  async function hasApiKey(providerId) {
    return window.PDLVault.hasSecret(secretKeyName(providerId));
  }

  async function testConnection(providerId, overrideModel = null) {
    const state = getProviderState(providerId);
    if (!state) throw new Error('Unknown provider');
    const key = await getApiKey(providerId);
    if (state.requiresKey && !key) {
      saveConfig(providerId, { connected: false, lastError: 'API key missing', lastTestedAt: Date.now() });
      return { ok: false, error: 'API key is required before testing.' };
    }

    const model = overrideModel || state.customModel || state.models[0]?.id;
    const t0 = performance.now();
    try {
      const res = await complete({
        providerId,
        model,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
        maxTokens: 16,
        temperature: 0,
        skipFallback: true
      });
      const latency = Math.round(performance.now() - t0);
      saveConfig(providerId, {
        connected: true,
        lastTestedAt: Date.now(),
        lastLatencyMs: latency,
        lastError: ''
      });
      window.PDLVault.logAudit('provider.verified', { providerId, model, latency });
      return { ok: true, latency, sample: res.text.slice(0, 40) };
    } catch (err) {
      const msg = err.message || 'Connection failed';
      saveConfig(providerId, {
        connected: false,
        lastTestedAt: Date.now(),
        lastError: msg
      });
      return { ok: false, error: msg };
    }
  }

  async function callSingleProvider({ providerId, model, messages, system = '', maxTokens = 2048, temperature = 0.25 }) {
    const state = getProviderState(providerId);
    if (!state) throw new Error(`Unknown provider: ${providerId}`);
    const key = await getApiKey(providerId);
    if (state.requiresKey && !key) {
      throw new Error(`${state.name} API key is not configured.`);
    }
    const modelId = model || state.customModel || state.models[0]?.id;
    const base = state.baseUrl.replace(/\/+$/, '');

    // Redact any accidental secret patterns from prompt content
    const safeSystem = window.PDLVault.redactSecrets(system);
    const safeMessages = messages.map((m) => ({
      role: m.role,
      content: window.PDLVault.redactSecrets(m.content)
    }));

    if (providerId === 'gemini') {
      const url = `${base}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
      const contents = safeMessages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));
      const payload = {
        contents,
        generationConfig: { temperature, maxOutputTokens: maxTokens }
      };
      if (safeSystem) {
        payload.systemInstruction = { parts: [{ text: safeSystem }] };
      }
      const res = await window.PDLVault.httpFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = safeJson(res.body);
      if (!res.ok) {
        throw new Error(json?.error?.message || `Gemini HTTP ${res.status}`);
      }
      const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const usage = json?.usageMetadata || {};
      recordUsage(providerId, usage.promptTokenCount || 0, usage.candidatesTokenCount || 0);
      return { text, providerId, model: modelId, usage };
    }

    if (providerId === 'ollama') {
      const url = `${base}/api/chat`;
      const allMsgs = safeSystem ? [{ role: 'system', content: safeSystem }, ...safeMessages] : safeMessages;
      const headers = { 'Content-Type': 'application/json' };
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await window.PDLVault.httpFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: modelId, messages: allMsgs, stream: false, options: { temperature } })
      });
      const json = safeJson(res.body);
      if (!res.ok) {
        throw new Error(json?.error || `Ollama HTTP ${res.status}`);
      }
      const text = json?.message?.content || '';
      recordUsage(providerId, json?.prompt_eval_count || 0, json?.eval_count || 0);
      return { text, providerId, model: modelId, usage: {} };
    }

    // OpenAI-compatible path (OpenRouter, DeepSeek, GitHub Models, HuggingFace, Qwen, OpenCode, Antigravity, Custom)
    const url = `${base}/chat/completions`;
    const allMsgs = safeSystem ? [{ role: 'system', content: safeSystem }, ...safeMessages] : safeMessages;
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;
    if (providerId === 'openrouter') {
      headers['HTTP-Referer'] = 'https://abidsheraniabro-design.github.io/pocket-developer-lab/';
      headers['X-Title'] = 'Pocket Developer Lab';
    }
    const res = await window.PDLVault.httpFetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId,
        messages: allMsgs,
        temperature,
        max_tokens: maxTokens
      })
    });
    const json = safeJson(res.body);
    if (!res.ok) {
      throw new Error(json?.error?.message || json?.message || `${state.name} HTTP ${res.status}`);
    }
    const text = json?.choices?.[0]?.message?.content || '';
    const usage = json?.usage || {};
    recordUsage(providerId, usage.prompt_tokens || 0, usage.completion_tokens || 0);
    return { text, providerId, model: modelId, usage };
  }

  async function complete({ providerId, model, messages, system = '', maxTokens = 2048, temperature = 0.25, skipFallback = false }) {
    try {
      return await callSingleProvider({ providerId, model, messages, system, maxTokens, temperature });
    } catch (primaryErr) {
      if (skipFallback) throw primaryErr;
      const routing = loadAgentRouting();
      const fallbacks = (routing.fallbackOrder || []).filter((id) => id !== providerId);
      for (const fbId of fallbacks) {
        const fbState = getProviderState(fbId);
        if (!fbState || !fbState.connected) continue;
        try {
          const out = await callSingleProvider({
            providerId: fbId,
            model: fbState.customModel || fbState.models[0]?.id,
            messages,
            system,
            maxTokens,
            temperature
          });
          out.fallbackFrom = providerId;
          return out;
        } catch {
          // try next fallback
        }
      }
      throw primaryErr;
    }
  }

  async function getConnectedProviders() {
    const configs = loadConfigs();
    const out = [];
    for (const p of PROVIDERS) {
      if (configs[p.id]?.connected) out.push(getProviderState(p.id));
    }
    return out;
  }

  function safeJson(text) {
    try { return JSON.parse(text); } catch { return null; }
  }

  window.PDLProviders = {
    PROVIDERS,
    getProviderMeta,
    getProviderState,
    saveConfig,
    setApiKey,
    getApiKey,
    hasApiKey,
    testConnection,
    complete,
    loadAgentRouting,
    saveAgentRouting,
    getUsage,
    getConnectedProviders
  };
})();
