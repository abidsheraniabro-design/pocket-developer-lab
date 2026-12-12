/* Pocket Developer Lab — shell logic (milestone 01) */
(() => {
  'use strict';

  const REPO = 'abidsheraniabro-design/pocket-developer-lab';
  const REPO_URL = `https://github.com/${REPO}`;
  const ACTIONS_URL = `${REPO_URL}/actions`;
  const RELEASES_URL = `${REPO_URL}/releases/tag/apk-latest`;
  const PAGES_URL = 'https://abidsheraniabro-design.github.io/pocket-developer-lab/';
  const PROFILE_URL = 'https://github.com/abidsheraniabro-design';

  const PROJECTS_KEY = 'pdl.projects.v1';
  const SETTINGS_KEY = 'pdl.settings.v1';
  const RUN_CACHE_KEY = 'pdl.build.run.v1';

  const IS_SHELL = /PocketDevLab\//.test(navigator.userAgent);

  const AGENTS = [
    { id: 'architect', name: 'Architect', icon: 'code', role: 'Architecture, stack choices, task breakdown', provider: 'DeepSeek', model: 'deepseek-chat', tier: 'paid' },
    { id: 'developer', name: 'Developer', icon: 'terminal', role: 'Writes and edits production code', provider: 'OpenRouter', model: 'auto · free route', tier: 'free' },
    { id: 'debugger', name: 'Debugger', icon: 'bug', role: 'Runtime errors, security, performance', provider: 'Google', model: 'gemini-2.0-flash', tier: 'free tier' },
    { id: 'tester', name: 'Tester & Reviewer', icon: 'flask', role: 'Tests, review, requirement checks', provider: 'OpenRouter', model: 'auto · free route', tier: 'free' }
  ];

  const PROVIDERS = [
    { id: 'deepseek', name: 'DeepSeek', detail: 'deepseek-chat · 64k context', tier: 'paid', label: 'paid' },
    { id: 'openrouter', name: 'OpenRouter', detail: 'free + paid model routes', tier: 'free', label: 'free tier' },
    { id: 'gemini', name: 'Google Gemini', detail: 'gemini-2.0-flash · free tier', tier: 'free', label: 'free tier' },
    { id: 'ollama', name: 'Ollama', detail: 'local models · no key needed', tier: 'local', label: 'local' }
  ];

  const TOOLS = [
    { id: 'apk', name: 'APK Builder', sub: 'Signed builds via GitHub Actions', icon: 'cube', phase: 'live' },
    { id: 'preview', name: 'Preview Studio', sub: 'Live web preview, phone to desktop', icon: 'globe', phase: 'P2' },
    { id: 'terminal', name: 'Terminal', sub: 'Sandboxed command runner', icon: 'terminal', phase: 'P4' },
    { id: 'api', name: 'API Studio', sub: 'REST client and collections', icon: 'cloud', phase: 'P5' },
    { id: 'doctor', name: 'Project Doctor', sub: 'Bugs, security and dependency scan', icon: 'shield', phase: 'P5' },
    { id: 'database', name: 'Database', sub: 'SQL editor and schema view', icon: 'database', phase: 'P6' },
    { id: 'git', name: 'Git client', sub: 'Branches, commits and pull requests', icon: 'branch', phase: 'P4' },
    { id: 'plugins', name: 'Marketplace', sub: 'Plugins, connectors and skills', icon: 'layers', phase: 'P7' }
  ];

  const PROJECT_TYPES = [
    ['web', 'Website / web app'],
    ['android', 'Android app'],
    ['api', 'Backend / REST API'],
    ['game', 'Game'],
    ['automation', 'Automation tool'],
    ['ai', 'AI application'],
    ['other', 'Something else']
  ];

  const TYPE_CODE = { web: 'WEB', android: 'APK', api: 'API', game: 'GME', automation: 'AUT', ai: 'AI', other: 'PRJ' };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const icon = (id, cls = '') => `<svg class="ico ${cls}"><use href="#i-${id}"/></svg>`;
  const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    view: 'home',
    mode: 'all',
    filter: '',
    installPrompt: null,
    run: null,
    runState: 'loading',
    runMeta: 'Connecting to GitHub Actions…',
    runCount: null
  };

  /* ---------------- storage ---------------- */

  function loadProjects() {
    try {
      const raw = localStorage.getItem(PROJECTS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function saveProjects(list) {
    try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(list)); } catch { /* storage full */ }
  }

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; }
  }

  function saveSettings(patch) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...loadSettings(), ...patch })); } catch { /* ignore */ }
  }

  let projects = loadProjects();

  /* ---------------- toast / sheet ---------------- */

  let toastTimer = null;
  function toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove('show');
      setTimeout(() => { node.hidden = true; }, 220);
    }, 2600);
  }

  function openSheet(title, html) {
    $('#sheetTitle').textContent = title;
    $('#sheetBody').innerHTML = html;
    const wrap = $('#sheetWrap');
    wrap.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    const wrap = $('#sheetWrap');
    if (wrap.hidden) return;
    wrap.hidden = true;
    $('#sheetBody').innerHTML = '';
    document.body.style.overflow = '';
  }

  function confirmSheet({ title, message, confirmLabel = 'Confirm', danger = false }, onConfirm) {
    openSheet(title, `
      <p class="lede">${escapeHtml(message)}</p>
      <div class="btn-row">
        <button class="btn ghost" data-close-sheet>Cancel</button>
        <button class="btn ${danger ? 'ghost' : 'primary'}" id="confirmBtn" ${danger ? 'style="color:#ff9b9b;border-color:rgba(255,115,115,.3)"' : ''}>${escapeHtml(confirmLabel)}</button>
      </div>
    `);
    $('#confirmBtn').addEventListener('click', () => {
      closeSheet();
      onConfirm();
    });
  }

  /* ---------------- navigation ---------------- */

  function setView(name, { scroll = true } = {}) {
    if (!['home', 'projects', 'ai', 'tools', 'profile'].includes(name)) name = 'home';
    state.view = name;
    $$('.view').forEach((view) => view.classList.toggle('is-active', view.dataset.view === name));
    $$('.tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.nav === name));
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (location.hash !== `#${name}`) {
      try { history.replaceState(null, '', `#${name}`); } catch { /* file:// preview */ }
    }
  }

  /* ---------------- renderers ---------------- */

  function timeAgo(iso) {
    if (!iso) return 'just now';
    const diff = Date.now() - new Date(iso).getTime();
    if (diff < 45000) return 'just now';
    const mins = Math.round(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  function renderBuild() {
    const status = $('#pipelineStatus');
    const meta = $('#pipelineMeta');
    const runLink = $('#pipelineRunLink');
    const statBuilds = $('#statBuilds');

    status.className = 'status';
    let label = 'checking';
    const run = state.run;

    if (state.runState === 'loading') {
      label = 'checking';
    } else if (state.runState === 'none') {
      label = 'ready';
      status.classList.add('ok');
      meta.innerHTML = 'No builds yet. Push to <strong>main</strong> or open Actions and run the APK workflow.';
    } else if (state.runState === 'error') {
      label = 'unknown';
      meta.textContent = 'GitHub API unreachable. Open Actions to check the pipeline directly.';
    } else if (run) {
      const inProgress = run.status === 'in_progress' || run.status === 'queued' || run.status === 'waiting';
      if (inProgress) {
        label = run.status === 'queued' ? 'queued' : 'building';
        status.classList.add('busy');
      } else if (run.conclusion === 'success') {
        label = 'passing';
        status.classList.add('ok');
      } else if (run.conclusion === 'failure' || run.conclusion === 'timed_out') {
        label = 'failed';
        status.classList.add('bad');
      } else {
        label = run.conclusion || 'idle';
      }
      const detail = inProgress
        ? `Build #${run.run_number} is ${label} on ${run.head_branch || 'main'}…`
        : `Build #${run.run_number} ${label} · ${timeAgo(run.updated_at)}`;
      meta.innerHTML = `${escapeHtml(detail)}<br>Workflow: ${escapeHtml(run.name || 'Android APK')}`;
      if (run.html_url) runLink.href = run.html_url;
    }

    status.innerHTML = `<span class="dot"></span><span>${escapeHtml(label)}</span>`;
    if (statBuilds) statBuilds.textContent = state.runCount == null ? '—' : String(state.runCount);
  }

  async function fetchBuild(force = false) {
    if (!force) {
      const cached = sessionStorage.getItem(RUN_CACHE_KEY);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && Date.now() - parsed.at < 45000) {
            state.run = parsed.run;
            state.runCount = parsed.count;
            state.runState = parsed.run ? 'ok' : 'none';
            renderBuild();
            return;
          }
        } catch { /* ignore */ }
      }
    }
    state.runState = 'loading';
    renderBuild();
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?per_page=1`, {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (res.status === 404) {
        state.run = null;
        state.runCount = 0;
        state.runState = 'none';
      } else if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      } else {
        const data = await res.json();
        state.run = (data.workflow_runs && data.workflow_runs[0]) || null;
        state.runCount = typeof data.total_count === 'number' ? data.total_count : null;
        state.runState = state.run ? 'ok' : 'none';
      }
      try {
        sessionStorage.setItem(RUN_CACHE_KEY, JSON.stringify({ at: Date.now(), run: state.run, count: state.runCount }));
      } catch { /* ignore */ }
    } catch {
      state.runState = 'error';
    }
    renderBuild();
  }

  function projectRow(project) {
    const code = TYPE_CODE[project.type] || 'PRJ';
    return `
      <button class="project" data-project="${escapeHtml(project.id)}">
        <span class="project-icon">${code}</span>
        <span class="project-main">
          <span class="project-name">${escapeHtml(project.name)}</span>
          <span class="project-meta">${escapeHtml(project.type)} · edited ${timeAgo(project.updatedAt)}</span>
        </span>
        ${icon('chevron', 'project-chev')}
      </button>`;
  }

  function emptyState({ iconId = 'folder', title, body, action = null, actionLabel = '' }) {
    return `
      <div class="empty">
        <div class="empty-icon">${icon(iconId)}</div>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(body)}</p>
        ${action ? `<button class="btn primary sm" data-action="${escapeHtml(action)}">${icon('plus')} ${escapeHtml(actionLabel)}</button>` : ''}
      </div>`;
  }

  function renderProjects() {
    const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
    const recentList = $('#recentList');
    recentList.innerHTML = recent.length
      ? recent.slice(0, 3).map(projectRow).join('')
      : emptyState({
          title: 'No projects yet',
          body: 'Create a project to give the agents a shared workspace.',
          action: 'new-project',
          actionLabel: 'New project'
        });

    const filtered = recent.filter((p) => p.name.toLowerCase().includes(state.filter.toLowerCase()));
    $('#projectList').innerHTML = filtered.length
      ? filtered.map(projectRow).join('')
      : emptyState({
          title: state.filter ? 'Nothing matches' : 'Start your first project',
          body: state.filter ? 'Try a different name.' : 'Projects hold your files, tasks and agent memory in later phases.',
          action: state.filter ? null : 'new-project',
          actionLabel: 'New project'
        });

    $('#statProjects').textContent = String(projects.length);
  }

  function renderTools() {
    $('#toolGrid').innerHTML = TOOLS.map((tool) => `
      <button class="tool ${tool.phase === 'live' ? 'ready' : 'soon'}" data-tool="${tool.id}">
        <span class="tool-phase">${tool.phase === 'live' ? 'live' : tool.phase}</span>
        <span class="tool-icon">${icon(tool.icon)}</span>
        <span class="tool-name">${escapeHtml(tool.name)}</span>
        <span class="tool-sub">${escapeHtml(tool.sub)}</span>
      </button>`).join('');
  }

  function renderAgents() {
    $('#agentList').innerHTML = AGENTS.map((agent) => `
      <button class="agent" data-agent="${agent.id}">
        <span class="agent-top">
          <span class="agent-icon">${icon(agent.icon)}</span>
          <span class="agent-dot setup"></span>
        </span>
        <span class="agent-name">${escapeHtml(agent.name)}</span>
        <span class="agent-model">${escapeHtml(agent.provider)} · ${escapeHtml(agent.model)}</span>
        <span class="agent-role">${escapeHtml(agent.role)}</span>
      </button>`).join('');
  }

  function renderProviders() {
    $('#providerRows').innerHTML = PROVIDERS.map((p) => `
      <button class="row" data-provider="${p.id}">
        <span class="row-icon">${icon('key')}</span>
        <span class="row-text">
          <strong>${escapeHtml(p.name)}</strong>
          <small>${escapeHtml(p.detail)}</small>
        </span>
        <span class="provider-status ${p.tier === 'paid' ? 'paid' : p.tier === 'free' ? 'free' : ''}">${escapeHtml(p.label)}</span>
      </button>`).join('');
  }

  /* ---------------- sheets ---------------- */

  function openNewProject() {
    const options = PROJECT_TYPES.map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join('');
    openSheet('New project', `
      <form id="newProjectForm">
        <div class="field">
          <label for="npName">Project name</label>
          <input id="npName" name="name" maxlength="60" placeholder="e.g. Habit tracker" required autocomplete="off" />
        </div>
        <div class="field">
          <label for="npType">Type</label>
          <select id="npType" name="type">${options}</select>
          <p class="hint">Scaffolding and workspaces unlock in Phase 2.</p>
        </div>
        <div class="btn-row">
          <button type="button" class="btn ghost" data-close-sheet>Cancel</button>
          <button type="submit" class="btn primary">${icon('plus')} Create</button>
        </div>
      </form>
    `);
    const form = $('#newProjectForm');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const name = String(data.get('name') || '').trim();
      if (!name) return;
      const project = {
        id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        type: String(data.get('type') || 'other'),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'draft'
      };
      projects.unshift(project);
      saveProjects(projects);
      renderProjects();
      closeSheet();
      toast(`“${name}” created locally`);
    });
    setTimeout(() => $('#npName')?.focus(), 120);
  }

  function openProject(id) {
    const project = projects.find((p) => p.id === id);
    if (!project) return;
    const typeLabel = (PROJECT_TYPES.find(([v]) => v === project.type) || [project.type, project.type])[1];
    openSheet(project.name, `
      <div class="kv"><span>Type</span><span>${escapeHtml(typeLabel)}</span></div>
      <div class="kv"><span>Status</span><span>draft · local only</span></div>
      <div class="kv"><span>Created</span><span>${new Date(project.createdAt).toLocaleDateString()}</span></div>
      <div class="kv"><span>Workspace</span><span>projects/${escapeHtml(project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled')}</span></div>
      <div class="sheet-note">The editor, file tree and agent memory for this project arrive in Phase 2–3. Nothing here is simulated in the meantime.</div>
      <div class="btn-row" style="margin-top:14px">
        <button class="btn ghost" data-open-ai>${icon('agents')} Open AI Lab</button>
        <button class="btn ghost" data-delete-project="${escapeHtml(project.id)}" style="color:#ff9b9b">${icon('trash')} Delete</button>
      </div>
    `);
    $('[data-open-ai]')?.addEventListener('click', () => {
      closeSheet();
      setView('ai');
    });
    $('[data-delete-project]')?.addEventListener('click', () => {
      confirmSheet({
        title: 'Delete project?',
        message: `“${project.name}” will be removed from this device. This cannot be undone.`,
        confirmLabel: 'Delete',
        danger: true
      }, () => {
        projects = projects.filter((p) => p.id !== project.id);
        saveProjects(projects);
        renderProjects();
        toast('Project deleted');
      });
    });
  }

  function openApkSheet() {
    const statusText = state.run
      ? `Build #${state.run.run_number} · ${state.run.status === 'completed' ? (state.run.conclusion || 'completed') : state.run.status}`
      : 'No build recorded yet';
    openSheet('APK Builder', `
      <p class="lede">Every build is a real Gradle compile on GitHub Actions, signed with a project keystore stored as an Actions secret.</p>
      <div class="kv"><span>Pipeline</span><span>${escapeHtml(statusText)}</span></div>
      <div class="kv"><span>Artifact</span><span>pocket-dev-lab-release.apk</span></div>
      <div class="kv"><span>Min Android</span><span>7.0 · API 24</span></div>
      <div class="kv"><span>Target</span><span>Android 14 · API 34</span></div>
      <div class="btn-row" style="margin-top:14px">
        <a class="btn primary" href="${RELEASES_URL}" target="_blank" rel="noopener">${icon('download')} Download APK</a>
        <a class="btn ghost" href="${ACTIONS_URL}" target="_blank" rel="noopener">${icon('play')} Run workflow</a>
      </div>
      <p class="fine">Install tip: open the downloaded APK and allow installs from your browser or Files app. Updates install over the previous version because the signing key stays the same.</p>
    `);
  }

  function openPhaseSheet(title, phase, body) {
    openSheet(title, `
      <p class="lede">${escapeHtml(body)}</p>
      <div class="kv"><span>Status</span><span>planned · ${escapeHtml(phase)}</span></div>
      <div class="sheet-note">This shell refuses to ship a fake version of this tool. The button will stay labelled until the real implementation lands.</div>
      <a class="btn ghost full" href="${REPO_URL}#roadmap" target="_blank" rel="noopener">${icon('external')} Read the roadmap</a>
    `);
  }

  function openStorageSheet() {
    openSheet('Device storage', `
      <p class="lede">Projects and settings live in this app's WebView storage. Nothing is uploaded.</p>
      <div class="kv"><span>Projects</span><span>${projects.length}</span></div>
      <div class="kv"><span>Local data</span><span id="sheetStorage">measuring…</span></div>
      <div class="kv"><span>Quota</span><span id="sheetQuota">measuring…</span></div>
      <p class="fine">Clearing data removes all local projects. Export arrives with the real workspace.</p>
    `);
    const estimate = navigator.storage?.estimate?.();
    if (estimate) {
      estimate.then(({ usage = 0, quota = 0 }) => {
        const usedEl = $('#sheetStorage');
        const quotaEl = $('#sheetQuota');
        if (usedEl) usedEl.textContent = formatBytes(usage);
        if (quotaEl) quotaEl.textContent = quota ? formatBytes(quota) : 'unavailable';
      }).catch(() => {});
    } else {
      const usedEl = $('#sheetStorage');
      if (usedEl) usedEl.textContent = 'unavailable';
    }
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    if (mb < 1024) return `${mb.toFixed(1)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  async function updateStorageLine() {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const pct = quota ? Math.min(100, (usage / quota) * 100) : 0;
      $('#storageLine').textContent = `${formatBytes(usage)} used${quota ? ` of ${formatBytes(quota)}` : ''} · ${pct.toFixed(1)}%`;
    } catch {
      $('#storageLine').textContent = 'unavailable on this device';
    }
  }

  function openExternal(url) {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  /* ---------------- actions ---------------- */

  function handleAction(action) {
    switch (action) {
      case 'new-project':
        openNewProject();
        break;
      case 'build-apk':
        openApkSheet();
        break;
      case 'preview':
        openPhaseSheet('Preview Studio', 'Phase 2', 'Responsive live preview for HTML, CSS and JS projects, with device frames and console output.');
        break;
      case 'github':
        openExternal(PROFILE_URL);
        break;
      case 'repo':
        openExternal(REPO_URL);
        break;
      case 'storage':
        openStorageSheet();
        break;
      case 'install':
        if (state.installPrompt) {
          state.installPrompt.prompt();
          state.installPrompt.userChoice.finally(() => {
            state.installPrompt = null;
            updateInstallLine();
          });
        } else {
          toast('This build is already installed as an Android app');
        }
        break;
      case 'clear':
        confirmSheet({
          title: 'Clear local data?',
          message: 'All locally created projects and settings will be deleted from this device.',
          confirmLabel: 'Clear everything',
          danger: true
        }, clearLocalData);
        break;
      default:
        break;
    }
  }

  async function clearLocalData() {
    try {
      localStorage.removeItem(PROJECTS_KEY);
      localStorage.removeItem(SETTINGS_KEY);
      sessionStorage.clear();
    } catch { /* ignore */ }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } catch { /* ignore */ }
    projects = [];
    renderProjects();
    toast('Local data cleared');
    setTimeout(() => location.reload(), 700);
  }

  function updateInstallLine() {
    const line = $('#installLine');
    if (!line) return;
    const standalone = IS_SHELL || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (standalone) line.textContent = 'Installed as Android app';
    else if (state.installPrompt) line.textContent = 'Add Pocket Developer Lab to home screen';
    else line.textContent = 'Open the web version to install the PWA';
  }

  /* ---------------- events ---------------- */

  document.addEventListener('click', (event) => {
    const close = event.target.closest('[data-close-sheet]');
    if (close) { closeSheet(); return; }

    const nav = event.target.closest('[data-nav]');
    if (nav) { setView(nav.dataset.nav); return; }

    const action = event.target.closest('[data-action]');
    if (action) { handleAction(action.dataset.action); return; }

    const project = event.target.closest('[data-project]');
    if (project) { openProject(project.dataset.project); return; }

    const tool = event.target.closest('[data-tool]');
    if (tool) {
      const meta = TOOLS.find((t) => t.id === tool.dataset.tool);
      if (!meta) return;
      if (meta.id === 'apk') openApkSheet();
      else if (meta.id === 'preview') openPhaseSheet(meta.name, 'Phase 2', 'Responsive live preview for web projects, with device frames, console logs and reload.');
      else if (meta.id === 'terminal') openPhaseSheet(meta.name, 'Phase 4', 'A sandboxed command runner for builds and tests. Android cannot provide an unrestricted desktop shell, so commands run in an isolated environment.');
      else if (meta.id === 'api') openPhaseSheet(meta.name, 'Phase 5', 'Send real HTTP requests, save collections and inspect JSON responses.');
      else if (meta.id === 'doctor') openPhaseSheet(meta.name, 'Phase 5', 'Scan a project for errors, insecure patterns, missing dependencies and performance traps.');
      else if (meta.id === 'database') openPhaseSheet(meta.name, 'Phase 6', 'SQL editor, schema explorer and PostgreSQL/MySQL connectors through secure backends.');
      else if (meta.id === 'git') openPhaseSheet(meta.name, 'Phase 4', 'Clone, branch, commit and open pull requests against your own repositories.');
      else openPhaseSheet(meta.name, 'Phase 7', 'Install vetted plugins, connectors and skills with explicit permissions.');
      return;
    }

    const agent = event.target.closest('[data-agent]');
    if (agent) {
      const meta = AGENTS.find((a) => a.id === agent.dataset.agent);
      if (!meta) return;
      openSheet(meta.name, `
        <p class="lede">${escapeHtml(meta.role)}.</p>
        <div class="kv"><span>Provider</span><span>${escapeHtml(meta.provider)}</span></div>
        <div class="kv"><span>Model</span><span>${escapeHtml(meta.model)}</span></div>
        <div class="kv"><span>Tier</span><span>${escapeHtml(meta.tier)}</span></div>
        <div class="kv"><span>Status</span><span>awaiting provider key</span></div>
        <div class="sheet-note">Provider keys and the shared project thread land in Phase 3. This agent will use the model you assign here, with fallback to another free route if one is configured.</div>
        <button class="btn ghost full" data-go-providers>${icon('key')} Review providers</button>
      `);
      $('[data-go-providers]')?.addEventListener('click', () => {
        closeSheet();
        setView('profile');
      });
      return;
    }

    const provider = event.target.closest('[data-provider]');
    if (provider) {
      const meta = PROVIDERS.find((p) => p.id === provider.dataset.provider);
      if (!meta) return;
      openSheet(meta.name, `
        <p class="lede">${escapeHtml(meta.detail)}</p>
        <div class="kv"><span>Billing</span><span>${escapeHtml(meta.label)}</span></div>
        <div class="kv"><span>Connection</span><span>not connected</span></div>
        <div class="kv"><span>Key storage</span><span>device only · encrypted at rest</span></div>
        <div class="sheet-note">Key entry, validation and per-agent routing arrive in Phase 3. No provider is marked connected without a live test call.</div>
      `);
      return;
    }
  });

  $('#refreshBtn').addEventListener('click', async () => {
    const btn = $('#refreshBtn');
    btn.classList.add('spin');
    await fetchBuild(true);
    setTimeout(() => btn.classList.remove('spin'), 700);
    toast(state.runState === 'error' ? 'GitHub is unreachable right now' : 'Build status refreshed');
  });

  $('#modeChips').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-mode]');
    if (!chip) return;
    state.mode = chip.dataset.mode;
    saveSettings({ mode: state.mode });
    $$('#modeChips .chip').forEach((c) => c.classList.toggle('is-active', c === chip));
  });

  $('#projectSearch').addEventListener('input', (event) => {
    state.filter = event.target.value.trim();
    renderProjects();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSheet();
  });

  window.addEventListener('hashchange', () => {
    setView(location.hash.replace('#', ''), { scroll: false });
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    updateInstallLine();
  });

  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    updateInstallLine();
    toast('Installed');
  });

  /* ---------------- boot ---------------- */

  function boot() {
    const settings = loadSettings();
    state.mode = settings.mode || 'all';
    $$('#modeChips .chip').forEach((chip) => chip.classList.toggle('is-active', chip.dataset.mode === state.mode));

    renderProjects();
    renderTools();
    renderAgents();
    renderProviders();
    updateInstallLine();
    updateStorageLine();
    renderBuild();

    const initial = location.hash.replace('#', '') || 'home';
    setView(initial, { scroll: false });

    fetchBuild();

    if (!IS_SHELL && 'serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* local asset mode */ });
      navigator.serviceWorker.addEventListener('controllerchange', () => { /* new shell ready */ });
    }
  }

  boot();
})();
