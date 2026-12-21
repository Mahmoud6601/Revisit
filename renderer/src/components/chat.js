// Contextual Course Chat ("Chat with Your Course") — Streaming SSE + Timestamp Citations (Phase 7)
(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { state, utils: { $, esc, fmtTime, isRtl, showNotice } } = R;

  function citationsHtml(cites) {
    if (!Array.isArray(cites) || !cites.length) return '';
    return cites.map((c) => {
      const icon = c.kind === 'note' ? '📝' : '🎬';
      const ts = fmtTime(c.timestampSec || 0);
      return `<button class="btn sm cite-btn" data-action="jump-citation" data-course-id="${esc(c.courseId || '')}" data-item-id="${esc(c.itemId || '')}" data-sec="${Number(c.timestampSec) || 0}" title="${esc(c.snippet || '')}">[${c.index}] ${icon} ${esc(c.lessonTitle)} @ ${esc(ts)}</button>`;
    }).join('');
  }

  function renderMessagesHtml() {
    const list = state.chatHistory || [];
    if (!list.length) {
      return '<div class="msg chat-msg-ai"><b>Revisit AI</b><span>Ask anything about your courses, transcripts, or notes — I cite exact lessons &amp; timestamps and support Cloud AI, local Ollama / LM Studio, or offline course search.</span></div>';
    }
    return list.map((m) => {
      if (m.role === 'user') {
        return `<div class="msg chat-msg-user${isRtl(m.content) ? ' rtl' : ''}"><b>You</b><span>${esc(m.content)}</span></div>`;
      }
      const modeTag = m.mode ? ` <span class="small muted">(${esc(m.mode)})</span>` : '';
      const body = m.error
        ? `${m.content ? `<div>${esc(m.content)}</div>` : ''}<span style="color:var(--red)">⚠ ${esc(m.error)}</span>`
        : esc(m.content || (m.streaming ? 'Thinking…' : ''));
      return `<div class="msg chat-msg-ai${isRtl(m.content) ? ' rtl' : ''}" data-msg-id="${esc(m.id)}">
        <b>Revisit AI${modeTag}</b>
        <div class="chat-body">${body}</div>
        <div class="chat-cites">${citationsHtml(m.citations)}</div>
      </div>`;
    }).join('');
  }

  function chatCardHtml() {
    const courses = (state.DB && state.DB.courses) || [];
    const cur = state.chatCourseId || '';
    const opts = ['<option value="">All courses</option>']
      .concat(courses.map((c) => `<option value="${esc(c.id)}" ${cur === c.id ? 'selected' : ''}>${esc(c.name)}</option>`))
      .join('');
    return `<div class="card" style="margin-top:16px">
      <div class="chat-toolbar">
        <h3 style="margin:0;flex:1">🤖 Chat with Your Course</h3>
        <select id="chatCourseSelect" data-action="chat-course-change" title="Scope course context">${opts}</select>
        <button class="btn sm ghost" data-action="clear-chat">Clear</button>
      </div>
      <p class="small muted" style="margin:4px 0 8px">Searches transcripts &amp; notes via SQLite FTS5, streams replies from your provider (OpenAI / Gemini / Anthropic / Ollama / LM Studio), and links straight to the exact timestamp.</p>
      <div class="chat-log" id="chatLog">${renderMessagesHtml()}</div>
      <div class="row">
        <input id="chatInput" placeholder="Ask about a lesson, command, or concept…" style="flex:1">
        <button class="btn primary ${state.chatStreaming ? 'hidden' : ''}" id="chatSendBtn" data-action="send-chat">Send</button>
        <button class="btn danger ${state.chatStreaming ? '' : 'hidden'}" id="chatStopBtn" data-action="stop-chat">Stop</button>
        <button class="btn" data-action="open-ask-muse" data-course-id="${esc(cur)}">💬 Ask Muse</button>
      </div>
    </div>`;
  }

  function updateStreamingButtons() {
    const sendBtn = $('#chatSendBtn');
    const stopBtn = $('#chatStopBtn');
    if (sendBtn) sendBtn.classList.toggle('hidden', !!state.chatStreaming);
    if (stopBtn) stopBtn.classList.toggle('hidden', !state.chatStreaming);
  }

  function renderChatLogOnly() {
    const log = $('#chatLog');
    if (!log) return;
    log.innerHTML = renderMessagesHtml();
    log.scrollTop = log.scrollHeight;
  }

  function finishTurn(reqId, patch) {
    const msg = (state.chatHistory || []).find((m) => m.id === 'a-' + reqId);
    if (msg) Object.assign(msg, patch, { streaming: false });
    if (state.activeChatRequestId === reqId) {
      state.chatStreaming = false;
      updateStreamingButtons();
    }
    renderChatLogOnly();
  }

  async function sendChat() {
    if (state.chatStreaming) return;
    const input = $('#chatInput');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    const last = (state.chatHistory || [])[state.chatHistory.length - 1];
    if (last && last.role === 'user') return;

    const reqId = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 6);
    state.chatHistory = state.chatHistory || [];
    state.chatHistory.push({ id: 'u-' + reqId, role: 'user', content: text });
    const historyForApi = state.chatHistory.map((m) => ({ role: m.role, content: m.content }));
    state.chatHistory.push({ id: 'a-' + reqId, role: 'assistant', content: '', citations: [], streaming: true, mode: '' });

    input.value = '';
    state.chatStreaming = true;
    state.activeChatRequestId = reqId;
    renderChatLogOnly();
    updateStreamingButtons();

    try {
      const r = await window.revisit.aiChatStream({
        requestId: reqId,
        messages: historyForApi,
        courseId: state.chatCourseId || null,
      });
      const msg = (state.chatHistory || []).find((m) => m.id === 'a-' + reqId);
      if (msg && msg.streaming) {
        if (r && r.ok) finishTurn(reqId, { content: r.reply || msg.content, citations: r.citations || msg.citations, mode: r.mode || msg.mode });
        else finishTurn(reqId, { error: (r && r.error) || 'AI request failed.', citations: (r && r.citations) || msg.citations });
      }
    } catch (err) {
      finishTurn(reqId, { error: String(err && err.message || err) });
    }
  }

  function handleChatEvent(ev) {
    if (!ev || ev.requestId !== state.activeChatRequestId) return;
    const msg = (state.chatHistory || []).find((m) => m.id === 'a-' + ev.requestId);
    if (!msg) return;
    const card = document.querySelector(`[data-msg-id="${CSS.escape(String(msg.id))}"]`);

    if (ev.type === 'citations') {
      msg.citations = ev.citations || [];
      if (card) {
        const cEl = card.querySelector('.chat-cites');
        if (cEl) cEl.innerHTML = citationsHtml(msg.citations);
      }
    } else if (ev.type === 'delta') {
      msg.content += String(ev.text || '');
      if (card) {
        card.classList.toggle('rtl', isRtl(msg.content));
        const bEl = card.querySelector('.chat-body');
        if (bEl) bEl.textContent = msg.content;
        const log = $('#chatLog');
        if (log) log.scrollTop = log.scrollHeight;
      }
    } else if (ev.type === 'done') {
      finishTurn(ev.requestId, {
        content: msg.content || ev.reply || '',
        citations: ev.citations || msg.citations || [],
        mode: ev.mode || msg.mode || '',
      });
    } else if (ev.type === 'error') {
      finishTurn(ev.requestId, {
        content: msg.content || ev.reply || '',
        error: ev.error || 'AI request failed.',
        citations: ev.citations || msg.citations || [],
      });
    }
  }

  async function stopChat() {
    await window.revisit.aiChatStop();
  }

  async function clearChat() {
    if (state.chatStreaming) await stopChat();
    state.chatHistory = [];
    state.chatStreaming = false;
    state.activeChatRequestId = '';
    updateStreamingButtons();
    renderChatLogOnly();
  }

  function jumpToCitation(courseId, itemId, sec) {
    if (!courseId) return;
    state.pendingSeekSec = Math.max(0, Number(sec) || 0);
    if (itemId) {
      R.actions.openItem(courseId, itemId);
    } else {
      R.router.go('course', courseId);
    }
    showNotice('Jumped to citation at ' + fmtTime(state.pendingSeekSec));
  }

  function openCourseChat(courseId) {
    state.chatCourseId = courseId || '';
    R.router.go('dashboard');
    setTimeout(() => {
      const inp = $('#chatInput');
      if (inp) inp.focus();
    }, 50);
  }

  R.chat = {
    chatCardHtml,
    renderChatLogOnly,
    sendChat,
    stopChat,
    clearChat,
    handleChatEvent,
    jumpToCitation,
    openCourseChat,
  };
})();
