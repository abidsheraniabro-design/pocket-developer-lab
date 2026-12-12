/* Pocket Developer Lab — First-Class GitHub Integration */
(() => {
  'use strict';

  const API = 'https://api.github.com';
  const SECRET_TOKEN = 'github.oauth_token';
  const USER_CACHE_KEY = 'pdl.github.user.v1';

  function getCachedUser() {
    try { return JSON.parse(localStorage.getItem(USER_CACHE_KEY) || 'null'); } catch { return null; }
  }

  function setCachedUser(user) {
    try {
      if (user) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
      else localStorage.removeItem(USER_CACHE_KEY);
    } catch { /* ignore */ }
  }

  async function getToken() {
    return window.PDLVault.getSecret(SECRET_TOKEN);
  }

  async function setToken(token) {
    const clean = String(token || '').trim();
    if (!clean) {
      await window.PDLVault.deleteSecret(SECRET_TOKEN);
      setCachedUser(null);
      return null;
    }
    await window.PDLVault.saveSecret(SECRET_TOKEN, clean);
    const user = await fetchUser(clean);
    setCachedUser(user);
    window.PDLVault.logAudit('github.connected', { login: user.login });
    return user;
  }

  async function disconnect() {
    await window.PDLVault.deleteSecret(SECRET_TOKEN);
    setCachedUser(null);
    window.PDLVault.logAudit('github.disconnected', {});
  }

  async function ghRequest(path, { method = 'GET', body = null, tokenOverride = null, accept = 'application/vnd.github+json' } = {}) {
    const token = tokenOverride || (await getToken());
    const headers = {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== null) headers['Content-Type'] = 'application/json';

    const url = path.startsWith('http') ? path : `${API}${path}`;
    const res = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const msg = (json && json.message) ? json.message : `GitHub HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = json;
      throw err;
    }
    return json;
  }

  async function fetchUser(tokenOverride = null) {
    const user = await ghRequest('/user', { tokenOverride });
    setCachedUser({
      login: user.login,
      name: user.name || user.login,
      avatar_url: user.avatar_url,
      html_url: user.html_url,
      public_repos: user.public_repos
    });
    return user;
  }

  async function listRepos({ page = 1, perPage = 30, sort = 'updated' } = {}) {
    const token = await getToken();
    if (!token) throw new Error('Connect GitHub in Profile or Git Client first.');
    return ghRequest(`/user/repos?sort=${sort}&per_page=${perPage}&page=${page}&affiliation=owner,collaborator,organization_member`);
  }

  async function searchRepos(query) {
    return ghRequest(`/search/repositories?q=${encodeURIComponent(query)}&per_page=20`);
  }

  async function createRepo({ name, description = '', isPrivate = false, autoInit = true }) {
    return ghRequest('/user/repos', {
      method: 'POST',
      body: { name, description, private: !!isPrivate, auto_init: !!autoInit }
    });
  }

  async function listBranches(owner, repo) {
    return ghRequest(`/repos/${owner}/${repo}/branches?per_page=50`);
  }

  async function createBranch(owner, repo, newBranch, fromBranch) {
    const ref = await ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(fromBranch)}`);
    return ghRequest(`/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      body: { ref: `refs/heads/${newBranch}`, sha: ref.object.sha }
    });
  }

  async function listCommits(owner, repo, branch = 'main') {
    return ghRequest(`/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=25`);
  }

  async function listPulls(owner, repo, state = 'open') {
    return ghRequest(`/repos/${owner}/${repo}/pulls?state=${state}&per_page=25`);
  }

  async function createPull({ owner, repo, title, body = '', head, base }) {
    return ghRequest(`/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      body: { title, body, head, base }
    });
  }

  async function listIssues(owner, repo, state = 'open') {
    const items = await ghRequest(`/repos/${owner}/${repo}/issues?state=${state}&per_page=30`);
    return (items || []).filter((i) => !i.pull_request);
  }

  async function createIssue({ owner, repo, title, body = '' }) {
    return ghRequest(`/repos/${owner}/${repo}/issues`, {
      method: 'POST',
      body: { title, body }
    });
  }

  async function listWorkflows(owner, repo) {
    const data = await ghRequest(`/repos/${owner}/${repo}/actions/workflows`);
    return data.workflows || [];
  }

  async function listRuns(owner, repo, perPage = 10) {
    const data = await ghRequest(`/repos/${owner}/${repo}/actions/runs?per_page=${perPage}`);
    return data.workflow_runs || [];
  }

  async function dispatchWorkflow(owner, repo, workflowId, ref = 'main', inputs = undefined) {
    return ghRequest(`/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`, {
      method: 'POST',
      body: inputs ? { ref, inputs } : { ref }
    });
  }

  async function listReleases(owner, repo) {
    return ghRequest(`/repos/${owner}/${repo}/releases?per_page=15`);
  }

  async function createRelease({ owner, repo, tag, name, body = '' }) {
    return ghRequest(`/repos/${owner}/${repo}/releases`, {
      method: 'POST',
      body: { tag_name: tag, name: name || tag, body }
    });
  }

  /* ---------------- Clone / Import / Diff / Commit / Pull ---------------- */

  const TEXT_EXT = new Set(['html','htm','css','scss','js','mjs','cjs','jsx','ts','tsx','json','md','txt','py','rb','php','java','kt','kts','c','h','cpp','hpp','cs','go','rs','swift','dart','sh','bash','sql','xml','svg','yml','yaml','toml','ini','env','gitignore','gradle','properties','csv']);

  function isTextPath(path) {
    const base = path.split('/').pop() || '';
    const dot = base.lastIndexOf('.');
    if (dot <= 0) return true;
    return TEXT_EXT.has(base.slice(dot + 1).toLowerCase());
  }

  function decodeBase64Utf8(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const bytes = window.PDLVault.base64ToBytes(clean);
    return new TextDecoder().decode(bytes);
  }

  function encodeUtf8Base64(text) {
    const bytes = new TextEncoder().encode(String(text || ''));
    return window.PDLVault.bytesToBase64(bytes);
  }

  async function cloneRepoIntoProject(owner, repo, branch = null, { projectName = null, type = 'web' } = {}) {
    const repoMeta = await ghRequest(`/repos/${owner}/${repo}`);
    const targetBranch = branch || repoMeta.default_branch || 'main';
    let commitSha = null;
    let treeItems = [];

    try {
      const ref = await ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(targetBranch)}`);
      commitSha = ref.object.sha;
      const commit = await ghRequest(`/repos/${owner}/${repo}/git/commits/${commitSha}`);
      const tree = await ghRequest(`/repos/${owner}/${repo}/git/trees/${commit.tree.sha}?recursive=1`);
      treeItems = (tree.tree || []).filter((item) => item.type === 'blob' && item.size < 2 * 1024 * 1024);
    } catch (err) {
      if (err.status !== 409 && err.status !== 404) throw err;
      // Empty repository
    }

    const project = {
      id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      name: projectName || repoMeta.name,
      type: inferProjectType(treeItems.map((i) => i.path), type),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      seededAt: Date.now(),
      status: 'cloned',
      github: {
        owner,
        repo,
        branch: targetBranch,
        commitSha,
        baseBlobs: {}
      }
    };

    const capped = treeItems.slice(0, 160);
    for (const item of capped) {
      if (item.path.includes('node_modules/') || item.path.startsWith('.git/')) continue;
      const blob = await ghRequest(`/repos/${owner}/${repo}/git/blobs/${item.sha}`);
      const isText = isTextPath(item.path);
      const rawB64 = String(blob.content || '').replace(/\s+/g, '');
      const content = isText ? decodeBase64Utf8(rawB64) : rawB64;
      await window.PDLVault.writeProjectFile(project.id, item.path, content, {
        encoding: isText ? 'utf8' : 'base64',
        source: 'github:clone'
      });
      project.github.baseBlobs[item.path] = { sha: item.sha, content: isText ? content : null };
    }

    const list = window.PDLVault.loadProjects();
    list.unshift(project);
    window.PDLVault.saveProjects(list);
    window.PDLVault.logAudit('github.clone', { owner, repo, branch: targetBranch, files: capped.length });
    window.dispatchEvent(new CustomEvent('pdl:refresh-projects'));
    return project;
  }

  function inferProjectType(paths, fallback = 'web') {
    const joined = paths.join('\n');
    if (/build\.gradle|\.kt$|\.java$/m.test(joined)) return 'android';
    if (/index\.html/m.test(joined)) return 'web';
    if (/requirements\.txt|fastapi|flask/m.test(joined)) return 'api';
    return fallback;
  }

  async function computeLocalChanges(projectId) {
    const projects = window.PDLVault.loadProjects();
    const project = projects.find((p) => p.id === projectId);
    if (!project || !project.github) return { linked: false, changes: [] };

    const files = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    const base = project.github.baseBlobs || {};
    const byPath = new Map(files.map((f) => [f.path, f]));
    const changes = [];

    for (const f of files) {
      const prev = base[f.path];
      if (!prev) {
        changes.push({ path: f.path, status: 'added', before: '', after: f.encoding === 'utf8' ? f.content : '[binary]' });
      } else if (f.encoding === 'utf8' && prev.content !== null && prev.content !== f.content) {
        changes.push({ path: f.path, status: 'modified', before: prev.content, after: f.content });
      }
    }
    for (const path of Object.keys(base)) {
      if (!byPath.has(path)) {
        changes.push({ path, status: 'deleted', before: base[path].content || '', after: '' });
      }
    }
    return { linked: true, github: project.github, changes };
  }

  async function commitAndPushProject({ projectId, owner, repo, branch = 'main', message, filesToInclude = null }) {
    const token = await getToken();
    if (!token) throw new Error('Connect GitHub first.');
    const files = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    const chosen = filesToInclude
      ? files.filter((f) => filesToInclude.includes(f.path))
      : files;

    if (!chosen.length) throw new Error('No files to commit.');

    // Check if branch exists
    let parentCommitSha = null;
    let baseTreeSha = null;
    try {
      const ref = await ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      parentCommitSha = ref.object.sha;
      const commit = await ghRequest(`/repos/${owner}/${repo}/git/commits/${parentCommitSha}`);
      baseTreeSha = commit.tree.sha;
    } catch (err) {
      if (err.status !== 404 && err.status !== 409) throw err;
    }

    // Empty repo bootstrap via Contents API for first file
    if (!parentCommitSha) {
      const first = chosen[0];
      const putRes = await ghRequest(`/repos/${owner}/${repo}/contents/${encodeURIComponent(first.path).replace(/%2F/g, '/')}`, {
        method: 'PUT',
        body: {
          message: message || 'Initial commit from Pocket Developer Lab',
          content: first.encoding === 'base64' ? first.content : encodeUtf8Base64(first.content),
          branch
        }
      });
      parentCommitSha = putRes.commit.sha;
      const commit = await ghRequest(`/repos/${owner}/${repo}/git/commits/${parentCommitSha}`);
      baseTreeSha = commit.tree.sha;
    }

    const treeEntries = [];
    const newBaseBlobs = {};
    for (const f of chosen) {
      // Skip obvious secrets
      if (f.encoding === 'utf8' && window.PDLVault.detectSecrets(f.content).length && /\.env/i.test(f.path)) {
        continue;
      }
      const blob = await ghRequest(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: {
          content: f.encoding === 'base64' ? f.content : encodeUtf8Base64(f.content),
          encoding: 'base64'
        }
      });
      treeEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
      newBaseBlobs[f.path] = { sha: blob.sha, content: f.encoding === 'utf8' ? f.content : null };
    }

    const tree = await ghRequest(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: { base_tree: baseTreeSha, tree: treeEntries }
    });
    const newCommit = await ghRequest(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: {
        message: message || 'Update from Pocket Developer Lab',
        tree: tree.sha,
        parents: [parentCommitSha]
      }
    });

    await ghRequest(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: { sha: newCommit.sha, force: false }
    });

    const list = window.PDLVault.loadProjects();
    const project = list.find((p) => p.id === projectId);
    if (project) {
      project.github = {
        owner,
        repo,
        branch,
        commitSha: newCommit.sha,
        baseBlobs: { ...(project.github?.baseBlobs || {}), ...newBaseBlobs }
      };
      project.updatedAt = Date.now();
      window.PDLVault.saveProjects(list);
    }

    window.PDLVault.logAudit('github.push', { owner, repo, branch, commit: newCommit.sha, files: treeEntries.length });
    return newCommit;
  }

  async function pullFromGitHub(projectId) {
    const list = window.PDLVault.loadProjects();
    const project = list.find((p) => p.id === projectId);
    if (!project || !project.github) throw new Error('Project is not linked to a GitHub repository.');

    const { owner, repo, branch, baseBlobs = {} } = project.github;
    const ref = await ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    const remoteCommitSha = ref.object.sha;
    const commit = await ghRequest(`/repos/${owner}/${repo}/git/commits/${remoteCommitSha}`);
    const tree = await ghRequest(`/repos/${owner}/${repo}/git/trees/${commit.tree.sha}?recursive=1`);
    const remoteItems = (tree.tree || []).filter((i) => i.type === 'blob' && i.size < 2 * 1024 * 1024);

    const localFiles = await window.PDLVault.listProjectFiles(projectId);
    const localMap = new Map(localFiles.filter((f) => !f.isDir).map((f) => [f.path, f]));

    const conflicts = [];
    let updated = 0;

    for (const item of remoteItems.slice(0, 160)) {
      if (item.path.includes('node_modules/') || item.path.startsWith('.git/')) continue;
      const base = baseBlobs[item.path];
      const local = localMap.get(item.path);

      if (base && base.sha === item.sha) continue; // unchanged remotely

      const blob = await ghRequest(`/repos/${owner}/${repo}/git/blobs/${item.sha}`);
      const isText = isTextPath(item.path);
      const rawB64 = String(blob.content || '').replace(/\s+/g, '');
      const remoteContent = isText ? decodeBase64Utf8(rawB64) : rawB64;

      const localModified = local && base && base.content !== null && local.encoding === 'utf8' && local.content !== base.content;
      if (localModified && isText && local.content !== remoteContent) {
        conflicts.push({ path: item.path, local: local.content, remote: remoteContent, remoteSha: item.sha });
      } else {
        await window.PDLVault.writeProjectFile(projectId, item.path, remoteContent, {
          encoding: isText ? 'utf8' : 'base64',
          source: 'github:pull'
        });
        baseBlobs[item.path] = { sha: item.sha, content: isText ? remoteContent : null };
        updated += 1;
      }
    }

    project.github.commitSha = remoteCommitSha;
    project.github.baseBlobs = baseBlobs;
    window.PDLVault.saveProjects(list);
    window.PDLVault.logAudit('github.pull', { owner, repo, branch, updated, conflicts: conflicts.length });
    window.dispatchEvent(new CustomEvent('pdl:workspace-reload', { detail: { projectId } }));
    return { updated, conflicts, commitSha: remoteCommitSha };
  }

  /* ---------------- GitHub OAuth Device Flow (native APK bridge) ---------------- */

  async function startDeviceFlow(clientId) {
    const cid = String(clientId || '').trim();
    if (!cid) throw new Error('GitHub OAuth App Client ID is required for Device Flow.');
    const res = await window.PDLVault.httpFetch('https://github.com/login/device/code', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: cid, scope: 'repo workflow read:user' })
    });
    const data = JSON.parse(res.body || '{}');
    if (!res.ok || data.error) throw new Error(data.error_description || data.error || 'Device flow failed');
    return data;
  }

  async function pollDeviceToken(clientId, deviceCode) {
    const res = await window.PDLVault.httpFetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
      })
    });
    const data = JSON.parse(res.body || '{}');
    if (data.access_token) {
      const user = await setToken(data.access_token);
      return { status: 'connected', user };
    }
    return { status: data.error || 'authorization_pending', message: data.error_description || '' };
  }

  window.PDLGitHub = {
    getCachedUser,
    getToken,
    setToken,
    disconnect,
    ghRequest,
    fetchUser,
    listRepos,
    searchRepos,
    createRepo,
    listBranches,
    createBranch,
    listCommits,
    listPulls,
    createPull,
    listIssues,
    createIssue,
    listWorkflows,
    listRuns,
    dispatchWorkflow,
    listReleases,
    createRelease,
    cloneRepoIntoProject,
    computeLocalChanges,
    commitAndPushProject,
    pullFromGitHub,
    startDeviceFlow,
    pollDeviceToken
  };
})();
