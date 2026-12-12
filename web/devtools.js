/* Pocket Developer Lab — API Studio, Database Studio & Website Deployment Studio */
(() => {
  'use strict';

  const API_HISTORY_KEY = 'pdl.api.history.v1';
  const API_COLL_KEY = 'pdl.api.collections.v1';
  const DB_TABLES_KEY = 'pdl.sqldb.tables.v1';
  const DEPLOY_HISTORY_KEY = 'pdl.deploy.history.v1';
  const ENV_PREFIX = 'pdl.env.v1.';

  /* ======================== 1. API STUDIO ======================== */

  function getApiHistory() {
    try { return JSON.parse(localStorage.getItem(API_HISTORY_KEY) || '[]'); } catch { return []; }
  }

  function getApiCollections() {
    try { return JSON.parse(localStorage.getItem(API_COLL_KEY) || '[]'); } catch { return []; }
  }

  function saveApiCollectionItem(item) {
    const list = getApiCollections();
    list.unshift({ id: 'req_' + Date.now().toString(36), ...item });
    try { localStorage.setItem(API_COLL_KEY, JSON.stringify(list.slice(0, 40))); } catch { /* ignore */ }
  }

  async function sendApiRequest({ method = 'GET', url, headers = {}, body = '' }) {
    const cleanUrl = String(url || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) throw new Error('Enter a valid http:// or https:// URL');

    const t0 = performance.now();
    const upper = method.toUpperCase();
    const opts = { method: upper, headers: { ...headers } };
    if (body && !['GET', 'HEAD'].includes(upper)) {
      opts.body = body;
      if (!Object.keys(opts.headers).some((k) => k.toLowerCase() === 'content-type')) {
        opts.headers['Content-Type'] = 'application/json';
      }
    }

    let status = 0;
    let ok = false;
    let respText = '';
    let respHeaders = {};

    try {
      const res = await fetch(cleanUrl, opts);
      status = res.status;
      ok = res.ok;
      res.headers.forEach((v, k) => { respHeaders[k] = v; });
      respText = await res.text();
    } catch (err) {
      if (window.PDLVault.isNative()) {
        const res = await window.PDLVault.httpFetch(cleanUrl, opts);
        status = res.status || 0;
        ok = !!res.ok;
        respHeaders = res.headers || {};
        respText = res.body || res.error || '';
      } else {
        throw err;
      }
    }

    const durationMs = Math.round(performance.now() - t0);
    let formatted = respText;
    let isJson = false;
    try {
      formatted = JSON.stringify(JSON.parse(respText), null, 2);
      isJson = true;
    } catch { /* keep raw */ }

    const hist = getApiHistory();
    hist.unshift({ id: 'h_' + Date.now().toString(36), method: upper, url: cleanUrl, status, durationMs, at: Date.now() });
    try { localStorage.setItem(API_HISTORY_KEY, JSON.stringify(hist.slice(0, 25))); } catch { /* ignore */ }

    return { ok, status, durationMs, headers: respHeaders, body: formatted, raw: respText, isJson };
  }

  /* ======================== 2. DATABASE STUDIO ======================== */

  function loadTables() {
    try {
      const data = JSON.parse(localStorage.getItem(DB_TABLES_KEY) || 'null');
      if (data && typeof data === 'object') return data;
    } catch { /* ignore */ }
    // Seed a starter schema so schema visualizer is immediately useful
    const initial = {
      projects_meta: {
        columns: ['id', 'name', 'env', 'created_at'],
        rows: [
          { id: 1, name: 'pocket-web', env: 'production', created_at: new Date().toISOString().slice(0, 10) }
        ]
      }
    };
    saveTables(initial);
    return initial;
  }

  function saveTables(tables) {
    try { localStorage.setItem(DB_TABLES_KEY, JSON.stringify(tables)); } catch { /* ignore */ }
  }

  function parseCsvValues(str) {
    const out = [];
    let cur = '';
    let quote = null;
    for (let i = 0; i < str.length; i += 1) {
      const c = str[i];
      if (quote) {
        if (c === quote) quote = null;
        else cur += c;
      } else if (c === "'" || c === '"') {
        quote = c;
      } else if (c === ',') {
        out.push(coerceVal(cur.trim()));
        cur = '';
      } else {
        cur += c;
      }
    }
    if (cur.trim() !== '' || out.length) out.push(coerceVal(cur.trim()));
    return out;
  }

  function coerceVal(raw) {
    if (raw === 'NULL' || raw === 'null') return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
    return raw.replace(/^['"]|['"]$/g, '');
  }

  function evalWhere(row, whereClause) {
    if (!whereClause) return true;
    const m = whereClause.match(/^([a-zA-Z0-9_]+)\s*(=|!=|<>|>|<|>=|<=|LIKE)\s*(.+)$/i);
    if (!m) return true;
    const [, col, op, rhsRaw] = m;
    const rhs = coerceVal(rhsRaw.trim());
    const lhs = row[col];
    switch (op.toUpperCase()) {
      case '=': return String(lhs) === String(rhs);
      case '!=':
      case '<>': return String(lhs) !== String(rhs);
      case '>': return Number(lhs) > Number(rhs);
      case '<': return Number(lhs) < Number(rhs);
      case '>=': return Number(lhs) >= Number(rhs);
      case '<=': return Number(lhs) <= Number(rhs);
      case 'LIKE': {
        const re = new RegExp('^' + String(rhs).replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
        return re.test(String(lhs || ''));
      }
      default: return true;
    }
  }

  function runSql(sqlText) {
    const statements = String(sqlText || '').split(';').map((s) => s.trim()).filter(Boolean);
    if (!statements.length) throw new Error('Enter a SQL statement.');
    const tables = loadTables();
    let lastResult = null;

    for (const stmt of statements) {
      if (/^SHOW\s+TABLES$/i.test(stmt)) {
        const rows = Object.keys(tables).map((name) => ({
          table_name: name,
          columns: tables[name].columns.length,
          rows: tables[name].rows.length
        }));
        lastResult = { columns: ['table_name', 'columns', 'rows'], rows, message: `${rows.length} table(s)` };
        continue;
      }

      const desc = stmt.match(/^(?:DESCRIBE|DESC)\s+([a-zA-Z0-9_]+)$/i);
      if (desc) {
        const t = tables[desc[1]];
        if (!t) throw new Error(`Table "${desc[1]}" does not exist.`);
        lastResult = {
          columns: ['column', 'type'],
          rows: t.columns.map((c) => ({ column: c, type: 'TEXT/ANY' })),
          message: `Schema for ${desc[1]}`
        };
        continue;
      }

      const create = stmt.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_]+)\s*\(([\s\S]+)\)$/i);
      if (create) {
        const [, name, colsRaw] = create;
        if (tables[name]) {
          if (/IF\s+NOT\s+EXISTS/i.test(stmt)) {
            lastResult = { columns: [], rows: [], message: `Table "${name}" already exists.` };
            continue;
          }
          throw new Error(`Table "${name}" already exists.`);
        }
        const cols = colsRaw.split(',').map((c) => c.trim().split(/\s+/)[0]).filter(Boolean);
        if (!cols.length) throw new Error('Specify at least one column.');
        tables[name] = { columns: cols, rows: [] };
        saveTables(tables);
        lastResult = { columns: [], rows: [], message: `Created table "${name}" (${cols.join(', ')})` };
        continue;
      }

      const drop = stmt.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_]+)$/i);
      if (drop) {
        delete tables[drop[1]];
        saveTables(tables);
        lastResult = { columns: [], rows: [], message: `Dropped table "${drop[1]}"` };
        continue;
      }

      const insert = stmt.match(/^INSERT\s+INTO\s+([a-zA-Z0-9_]+)\s*(?:\(([^)]+)\))?\s*VALUES\s*\(([\s\S]+)\)$/i);
      if (insert) {
        const [, name, colsStr, valsStr] = insert;
        const t = tables[name];
        if (!t) throw new Error(`Table "${name}" does not exist.`);
        const cols = colsStr ? colsStr.split(',').map((c) => c.trim()) : t.columns;
        const vals = parseCsvValues(valsStr);
        const row = {};
        t.columns.forEach((c) => { row[c] = null; });
        cols.forEach((c, idx) => { row[c] = vals[idx] !== undefined ? vals[idx] : null; });
        t.rows.push(row);
        saveTables(tables);
        lastResult = { columns: t.columns, rows: [row], message: `Inserted 1 row into "${name}"` };
        continue;
      }

      const sel = stmt.match(/^SELECT\s+(.+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+([a-zA-Z0-9_]+)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/i);
      if (sel) {
        const [, selectCols, name, whereClause, orderCol, orderDir, limitStr] = sel;
        const t = tables[name];
        if (!t) throw new Error(`Table "${name}" does not exist.`);
        let rows = t.rows.filter((r) => evalWhere(r, whereClause));
        if (orderCol) {
          const dir = (orderDir || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
          rows = [...rows].sort((a, b) => (a[orderCol] > b[orderCol] ? dir : a[orderCol] < b[orderCol] ? -dir : 0));
        }
        if (limitStr) rows = rows.slice(0, parseInt(limitStr, 10));
        const cols = selectCols.trim() === '*'
          ? t.columns
          : selectCols.split(',').map((c) => c.trim()).filter(Boolean);
        const projected = rows.map((r) => {
          const o = {};
          cols.forEach((c) => { o[c] = r[c]; });
          return o;
        });
        lastResult = { columns: cols, rows: projected, message: `${projected.length} row(s) returned` };
        continue;
      }

      const upd = stmt.match(/^UPDATE\s+([a-zA-Z0-9_]+)\s+SET\s+([a-zA-Z0-9_]+)\s*=\s*(.+?)(?:\s+WHERE\s+(.+))?$/i);
      if (upd) {
        const [, name, col, valRaw, whereClause] = upd;
        const t = tables[name];
        if (!t) throw new Error(`Table "${name}" does not exist.`);
        const val = coerceVal(valRaw.trim());
        let count = 0;
        t.rows.forEach((r) => {
          if (evalWhere(r, whereClause)) { r[col] = val; count += 1; }
        });
        saveTables(tables);
        lastResult = { columns: [], rows: [], message: `Updated ${count} row(s) in "${name}"` };
        continue;
      }

      const del = stmt.match(/^DELETE\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
      if (del) {
        const [, name, whereClause] = del;
        const t = tables[name];
        if (!t) throw new Error(`Table "${name}" does not exist.`);
        const before = t.rows.length;
        t.rows = whereClause ? t.rows.filter((r) => !evalWhere(r, whereClause)) : [];
        saveTables(tables);
        lastResult = { columns: [], rows: [], message: `Deleted ${before - t.rows.length} row(s) from "${name}"` };
        continue;
      }

      throw new Error(`Unsupported SQL statement: "${stmt}". Supported: SHOW TABLES, CREATE TABLE, INSERT INTO, SELECT, UPDATE, DELETE, DROP TABLE, DESCRIBE.`);
    }

    return lastResult;
  }

  async function querySupabase({ url, key, table, limit = 25 }) {
    const clean = String(url || '').replace(/\/+$/, '');
    if (!clean || !key || !table) throw new Error('Supabase URL, anon key, and table name are required.');
    const res = await sendApiRequest({
      method: 'GET',
      url: `${clean}/rest/v1/${encodeURIComponent(table)}?select=*&limit=${limit}`,
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status}: ${res.raw}`);
    return JSON.parse(res.raw || '[]');
  }

  /* ======================== 3. DEPLOYMENT STUDIO ======================== */

  function getEnvVars(projectId) {
    try { return JSON.parse(localStorage.getItem(ENV_PREFIX + projectId) || '{}'); } catch { return {}; }
  }

  function saveEnvVars(projectId, vars) {
    try { localStorage.setItem(ENV_PREFIX + projectId, JSON.stringify(vars)); } catch { /* ignore */ }
  }

  function getDeployHistory() {
    try { return JSON.parse(localStorage.getItem(DEPLOY_HISTORY_KEY) || '[]'); } catch { return []; }
  }

  function recordDeploy(entry) {
    const list = getDeployHistory();
    list.unshift({ id: 'dep_' + Date.now().toString(36), at: Date.now(), ...entry });
    try { localStorage.setItem(DEPLOY_HISTORY_KEY, JSON.stringify(list.slice(0, 25))); } catch { /* ignore */ }
  }

  async function deployToGitHubPages({ projectId, owner, repo, branch = 'main' }) {
    const token = await window.PDLGitHub.getToken();
    if (!token) throw new Error('Connect GitHub first.');

    // Ensure repo exists
    try {
      await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}`);
    } catch (err) {
      if (err.status === 404) {
        await window.PDLGitHub.createRepo({ name: repo, description: 'Deployed via Pocket Developer Lab', isPrivate: false, autoInit: true });
      } else throw err;
    }

    await window.PDLGitHub.commitAndPushProject({
      projectId,
      owner,
      repo,
      branch,
      message: 'Deploy site from Pocket Developer Lab'
    });

    // Enable GitHub Pages if not already enabled
    let pagesInfo = null;
    try {
      pagesInfo = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/pages`);
    } catch (err) {
      if (err.status === 404) {
        pagesInfo = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/pages`, {
          method: 'POST',
          body: { source: { branch, path: '/' } }
        });
      }
    }

    const url = (pagesInfo && pagesInfo.html_url) || `https://${owner}.github.io/${repo}/`;
    recordDeploy({ projectId, target: 'github-pages', url, status: 'live' });
    window.PDLVault.logAudit('deploy.github_pages', { owner, repo, url });
    return { url, status: 'deployed' };
  }

  async function sha1Hex(bytes) {
    const hash = await crypto.subtle.digest('SHA-1', bytes);
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function deployToNetlify({ projectId, siteId = '' }) {
    const token = await window.PDLVault.getSecret('connector.netlify.token');
    if (!token) throw new Error('Save your Netlify Personal Access Token in Connectors or Deploy Studio first.');

    const files = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    if (!files.length) throw new Error('Project has no files.');

    let targetSiteId = siteId.trim();
    if (!targetSiteId) {
      const createRes = await fetch('https://api.netlify.com/api/v1/sites', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const site = await createRes.json();
      if (!createRes.ok) throw new Error(site.message || `Netlify HTTP ${createRes.status}`);
      targetSiteId = site.id;
    }

    const digestMap = {};
    const byDigestPath = {};
    for (const f of files) {
      const bytes = f.encoding === 'base64'
        ? window.PDLVault.base64ToBytes(f.content)
        : new TextEncoder().encode(f.content || '');
      const sha = await sha1Hex(bytes);
      const netlifyPath = '/' + f.path.replace(/^\/+/, '');
      digestMap[netlifyPath] = sha;
      byDigestPath[sha] = { path: netlifyPath, bytes };
    }

    const depRes = await fetch(`https://api.netlify.com/api/v1/sites/${targetSiteId}/deploys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: digestMap })
    });
    const deploy = await depRes.json();
    if (!depRes.ok) throw new Error(deploy.message || `Netlify deploy HTTP ${depRes.status}`);

    const required = deploy.required || [];
    for (const sha of required) {
      const item = byDigestPath[sha];
      if (!item) continue;
      await fetch(`https://api.netlify.com/api/v1/deploys/${deploy.id}/files${item.path}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: item.bytes
      });
    }

    const url = deploy.ssl_url || deploy.url || `https://${deploy.subdomain}.netlify.app`;
    recordDeploy({ projectId, target: 'netlify', url, siteId: targetSiteId, status: 'live' });
    window.PDLVault.logAudit('deploy.netlify', { siteId: targetSiteId, url });
    return { url, siteId: targetSiteId, deployId: deploy.id };
  }

  async function deployToVercel({ projectId, projectName = 'pocket-site' }) {
    const token = await window.PDLVault.getSecret('connector.vercel.token');
    if (!token) throw new Error('Save your Vercel Token in Connectors or Deploy Studio first.');

    const files = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    if (!files.length) throw new Error('Project has no files.');

    const payloadFiles = files.map((f) => ({
      file: f.path,
      data: f.encoding === 'base64' ? f.content : window.PDLVault.bytesToBase64(new TextEncoder().encode(f.content || '')),
      encoding: 'base64'
    }));

    const res = await fetch('https://api.vercel.com/v13/deployments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 48) || 'pocket-site',
        files: payloadFiles,
        projectSettings: { framework: null }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `Vercel HTTP ${res.status}`);

    const url = data.url ? `https://${data.url}` : '';
    recordDeploy({ projectId, target: 'vercel', url, status: data.readyState || 'queued' });
    window.PDLVault.logAudit('deploy.vercel', { url });
    return { url, id: data.id, readyState: data.readyState };
  }

  window.PDLDevTools = {
    // API Studio
    getApiHistory,
    getApiCollections,
    saveApiCollectionItem,
    sendApiRequest,
    // Database Studio
    loadTables,
    runSql,
    querySupabase,
    // Deployment Studio
    getEnvVars,
    saveEnvVars,
    getDeployHistory,
    deployToGitHubPages,
    deployToNetlify,
    deployToVercel
  };
})();
