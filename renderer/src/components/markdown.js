// Safe Markdown Note Renderer with Syntax Highlighting, Direct Copy & Term Auto-Linking (Phase 8)
(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escRe(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightCode(rawCode) {
    const escaped = escHtml(rawCode);
    const tokenRe = /(#[^\n]*|\/\/[^\n]*|&quot;(?:\\.|[^&]|&(?!quot;))*&quot;|&#39;(?:\\.|[^&]|&(?!#39;))*&#39;|(?<=\s)--?[a-zA-Z0-9-]+|\b(?:const|let|var|function|return|if|else|for|while|async|await|import|from|export|class|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|docker|kubectl|helm|terraform|git|npm|node|python|pip|sudo|curl|pipeline|stages|stage|steps|agent|sh|echo)\b|\b\d+(?:\.\d+)?\b)/g;
    return escaped.replace(tokenRe, (tok) => {
      if (tok.startsWith('#') || tok.startsWith('//')) return `<span class="hl-cm">${tok}</span>`;
      if (tok.startsWith('&quot;') || tok.startsWith('&#39;')) return `<span class="hl-str">${tok}</span>`;
      if (tok.startsWith('-')) return `<span class="hl-flag">${tok}</span>`;
      if (/^\d/.test(tok)) return `<span class="hl-num">${tok}</span>`;
      return `<span class="hl-kw">${tok}</span>`;
    });
  }

  function linkTermsHtml(htmlText, terms) {
    const list = (Array.isArray(terms) ? terms : [])
      .filter((t) => t && t.id && String(t.name || '').trim().length >= 2)
      .sort((a, b) => String(b.name).length - String(a.name).length);
    if (!htmlText || !list.length) return htmlText;

    const byLower = new Map();
    const patterns = [];
    for (const t of list) {
      const k = String(t.name).trim().toLowerCase();
      if (!byLower.has(k)) {
        byLower.set(k, t);
        patterns.push(escRe(t.name.trim()));
      }
    }
    const termRe = new RegExp(`(?<![\\w])(${patterns.join('|')})(?![\\w])`, 'gi');
    return String(htmlText).split(/(<[^>]+>|<code>[\s\S]*?<\/code>|<a\b[\s\S]*?<\/a>)/g).map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(termRe, (m) => {
        const term = byLower.get(m.toLowerCase());
        if (!term) return m;
        return `<button type="button" class="term-pill" data-action="jump-term" data-term-id="${escHtml(term.id)}" title="Open term: ${escHtml(term.name)}">${m}</button>`;
      });
    }).join('');
  }

  function renderInline(rawLine, terms) {
    const codeTokens = [];
    let work = escHtml(rawLine).replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code class="md-inline">${code}</code>`);
      return `\u0001CODE${idx}\u0001`;
    });
    const linkTokens = [];
    work = work.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
      const idx = linkTokens.length;
      linkTokens.push(`<a href="#" data-action="open-external" data-url="${url}">${label}</a>`);
      return `\u0001LINK${idx}\u0001`;
    });
    work = work.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    work = work.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    work = linkTermsHtml(work, terms);
    work = work.replace(/\u0001LINK(\d+)\u0001/g, (_m, i) => linkTokens[Number(i)] || '');
    work = work.replace(/\u0001CODE(\d+)\u0001/g, (_m, i) => codeTokens[Number(i)] || '');
    return work;
  }

  function renderBlockLines(rawBlock, terms) {
    const lines = String(rawBlock || '').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      const h = line.match(/^(#{1,3})\s+(.+)$/);
      if (h) {
        out.push(`<div class="md-h md-h${h[1].length}">${renderInline(h[2], terms)}</div>`);
        i++;
        continue;
      }
      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          q.push(renderInline(lines[i].replace(/^>\s?/, ''), terms));
          i++;
        }
        out.push(`<blockquote class="md-quote">${q.join('<br>')}</blockquote>`);
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^[-*]\s+/, ''), terms)}</li>`);
          i++;
        }
        out.push(`<ul class="md-ul">${items.join('')}</ul>`);
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\d+\.\s+/, ''), terms)}</li>`);
          i++;
        }
        out.push(`<ol class="md-ol">${items.join('')}</ol>`);
        continue;
      }
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3}\s+|>\s?|[-*]\s+|\d+\.\s+)/.test(lines[i])
      ) {
        para.push(renderInline(lines[i], terms));
        i++;
      }
      out.push(`<div class="md-p">${para.join('<br>')}</div>`);
    }
    return out.join('');
  }

  function renderNoteMarkdown(rawText, terms = []) {
    const src = String(rawText || '').replace(/\r\n/g, '\n');
    if (!src.trim()) return '';
    const fenceRe = /```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g;
    const parts = [];
    let last = 0;
    let m;
    while ((m = fenceRe.exec(src)) !== null) {
      if (m.index > last) parts.push(renderBlockLines(src.slice(last, m.index), terms));
      const lang = String(m[1] || '').trim() || 'code';
      const code = String(m[2] || '').replace(/\n$/, '');
      parts.push(
        `<div class="md-code-wrap">` +
          `<div class="md-code-head"><span>${escHtml(lang)}</span><button type="button" class="btn sm ghost" data-action="copy-code-block">Copy</button></div>` +
          `<pre class="md-code"><code>${highlightCode(code)}</code></pre>` +
        `</div>`
      );
      last = fenceRe.lastIndex;
    }
    if (last < src.length) parts.push(renderBlockLines(src.slice(last), terms));
    return parts.join('');
  }

  function updatePreview() {
    const nt = document.querySelector('#noteText');
    const box = document.querySelector('#notePreviewBox');
    if (!nt || !box) return;
    if (!R.state.notePreviewMode) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    const html = renderNoteMarkdown(nt.value, (R.state.DB && R.state.DB.terms) || []);
    box.innerHTML = html || '<span class="muted small">Nothing to preview yet…</span>';
  }

  function toggleNotePreview() {
    R.state.notePreviewMode = !R.state.notePreviewMode;
    const btn = document.querySelector('#notePreviewBtn');
    if (btn) btn.classList.toggle('primary', !!R.state.notePreviewMode);
    updatePreview();
  }

  function attachImageFileToNote(file) {
    if (!file || !String(file.type || '').startsWith('image/')) return false;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const maxW = 1920;
        const scale = img.width > maxW ? (maxW / img.width) : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const r = await window.revisit.saveAttachmentImage(canvas.toDataURL('image/png'));
        if (!r || !r.ok) {
          R.utils.showNotice('⚠ ' + ((r && r.error) || 'Could not attach image.'));
          return;
        }
        R.state.pendingNoteImages = R.state.pendingNoteImages || [];
        R.state.pendingNoteImages.push(r.path);
        if (R.views && R.views.courses) R.views.courses.refreshPendingImages();
        R.utils.showNotice('📸 Image attached to note!');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    return true;
  }

  const api = { renderNoteMarkdown, highlightCode, linkTermsHtml, updatePreview, toggleNotePreview, attachImageFileToNote };
  R.markdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
