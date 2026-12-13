/* Pocket Developer Lab — safe Markdown renderer for chat messages */
(() => {
  'use strict';

  const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const CODE_TOKEN = '\u0000';

  function renderInline(raw) {
    let text = escapeHtml(raw);
    const codes = [];
    text = text.replace(/`([^`\n]+)`/g, (_m, code) => {
      codes.push(code);
      return `${CODE_TOKEN}${codes.length - 1}${CODE_TOKEN}`;
    });
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) =>
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    text = text.replace(new RegExp(`${CODE_TOKEN}(\\d+)${CODE_TOKEN}`, 'g'), (_m, index) =>
      `<code>${codes[Number(index)]}</code>`);
    return text;
  }

  function codeBlock(lang, code) {
    const cleanLang = String(lang || '').trim();
    const label = cleanLang.startsWith('file:') ? cleanLang.slice(5) : cleanLang || 'code';
    const runnable = /^(run|bash|sh|shell|console|zsh)$/i.test(cleanLang);
    return `
      <div class="md-code">
        <div class="md-code-head">
          <span>${escapeHtml(label)}</span>
          <span class="md-code-actions">
            ${runnable ? '<button type="button" class="md-copy md-run" data-run-code>Run</button>' : ''}
            <button type="button" class="md-copy" data-copy-code>Copy</button>
          </span>
        </div>
        <pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>
      </div>`;
  }

  function splitTableRow(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((cell) => cell.trim());
  }

  function renderMarkdown(source) {
    const text = String(source || '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const out = [];
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];

      // fenced code
      const fence = line.match(/^```([\w./:-]*)\s*$/);
      if (fence) {
        const lang = fence[1] || '';
        const body = [];
        index += 1;
        while (index < lines.length && !/^```\s*$/.test(lines[index])) {
          body.push(lines[index]);
          index += 1;
        }
        index += 1;
        out.push(codeBlock(lang, body.join('\n')));
        continue;
      }

      if (!line.trim()) { index += 1; continue; }

      // heading
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = Math.min(4, heading[1].length + 2);
        out.push(`<h${level} class="md-h">${renderInline(heading[2])}</h${level}>`);
        index += 1;
        continue;
      }

      // horizontal rule
      if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
        out.push('<hr class="md-hr" />');
        index += 1;
        continue;
      }

      // blockquote
      if (/^\s*>\s?/.test(line)) {
        const body = [];
        while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
          body.push(lines[index].replace(/^\s*>\s?/, ''));
          index += 1;
        }
        out.push(`<blockquote>${renderInline(body.join(' '))}</blockquote>`);
        continue;
      }

      // table
      if (/^\s*\|/.test(line) && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1])) {
        const header = splitTableRow(line);
        const alignRow = splitTableRow(lines[index + 1]);
        index += 2;
        const rows = [];
        while (index < lines.length && /^\s*\|/.test(lines[index])) {
          rows.push(splitTableRow(lines[index]));
          index += 1;
        }
        const align = alignRow.map((cell) => (cell.endsWith(':') ? 'right' : 'left'));
        const headHtml = header.map((cell, i) => `<th style="text-align:${align[i] || 'left'}">${renderInline(cell)}</th>`).join('');
        const bodyHtml = rows.map((row) => `<tr>${row.map((cell, i) => `<td style="text-align:${align[i] || 'left'}">${renderInline(cell)}</td>`).join('')}</tr>`).join('');
        out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
        continue;
      }

      // lists
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const items = [];
        while (index < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[index])) {
          const raw = lines[index].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
          // continuation lines that are indented
          index += 1;
          while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[index])) {
            items[items.length - 1] = (items[items.length - 1] || '') + ' ' + lines[index].trim();
            index += 1;
          }
          items.push(raw);
        }
        const tag = ordered ? 'ol' : 'ul';
        out.push(`<${tag} class="md-list">${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</${tag}>`);
        continue;
      }

      // paragraph (join consecutive plain lines)
      const paragraph = [];
      while (index < lines.length && lines[index].trim() && !/^\s*(#{1,6}\s|>\s?|```|\||[-*+]\s|\d+[.)]\s)/.test(lines[index])) {
        paragraph.push(lines[index]);
        index += 1;
      }
      if (paragraph.length) {
        out.push(`<p class="md-p">${paragraph.map((l) => renderInline(l)).join('<br />')}</p>`);
      } else {
        index += 1;
      }
    }

    return out.join('');
  }

  async function copyText(value) {
    const text = String(value || '');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* fall through */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      return true;
    } catch {
      return false;
    }
  }

  function initCopy(root = document) {
    root.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-copy-code]');
      if (!btn) return;
      const block = btn.closest('.md-code');
      const code = block?.querySelector('pre');
      if (!code) return;
      const ok = await copyText(code.textContent);
      const previous = btn.textContent;
      btn.textContent = ok ? 'Copied' : 'Failed';
      setTimeout(() => { btn.textContent = previous; }, 1400);
    });
  }

  window.PDLChatUI = { renderMarkdown, copyText, initCopy };
})();
