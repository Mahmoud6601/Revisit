(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $, esc } = R.utils;
  const { state } = R;
  const { getRoadmap } = R.selectors;

  function commandsListHtml() {
    const DB = state.DB;
    const q = (state.cmdQuery || '').toLowerCase();
    const list = (DB.commands || []).filter((c) => !q || (c.command + ' ' + (c.description || '') + ' ' + (c.tags || []).join(' ')).toLowerCase().includes(q));
    return list.length ? list.slice().reverse().map((c) => {
      const src = (DB.courses || []).find((x) => x.id === c.sourceCourseId);
      return `<div class="note"><code style="font-size:15px;word-break:break-all">${esc(c.command)}</code>
      <div class="small muted">${esc(c.description || '')} ${(c.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')} ${src ? '· from ' + esc(src.name) : ''}</div>
      <div class="row" style="margin-top:6px"><button class="btn primary small" data-action="copy-command" data-id="${esc(c.id)}">📋 Copy</button>
      <button class="btn ghost small danger" data-action="delete-command" data-id="${esc(c.id)}">Delete</button></div></div>`;
    }).join('') : '<div class="empty">No commands yet. Write a note with a command in it (e.g. <span class="kbd">$ kubectl get pods</span>), or add one above.</div>';
  }

  function renderCommandsListOnly() {
    const el = $('#cmdList');
    if (!el) return false;
    el.innerHTML = commandsListHtml();
    return true;
  }

  function toolsCommandsHtml() {
    return `<p class="muted">Commands are pulled automatically from your notes (lines starting with <span class="kbd">$</span>, <span class="kbd">kubectl</span>, <span class="kbd">docker</span>, <span class="kbd">terraform</span>, <span class="kbd">git</span>… and code blocks). Add your own below.</p>
    <div class="row" style="margin-bottom:12px"><input id="cmdSearch" data-action="search-commands" placeholder="Search commands… e.g. kubectl, apply" style="flex:1" value="${esc(state.cmdQuery || '')}"><button class="btn" data-action="rescan-commands">↻ Re-extract from notes</button></div>
    <div class="card" style="margin-bottom:14px"><div class="row"><input id="cmdText" placeholder="Command — e.g. kubectl get pods -n prod" style="flex:2"><input id="cmdDesc" placeholder="What it does (optional)" style="flex:1"><input id="cmdTags" placeholder="tags" style="width:120px"></div>
    <div class="row" style="margin-top:8px"><button class="btn primary" data-action="add-command">+ Add command</button><span class="small muted">Copy only — Revisit never runs commands on your machine.</span></div></div>
    <div id="cmdList">${commandsListHtml()}</div>`;
  }

  function toolsRoadmapHtml() {
    const rm = getRoadmap();
    const mapped = rm.stages;
    const next = rm.next;
    const goal = (state.DB.settings && state.DB.settings.roadmapGoal) || 'senior';
    const curPreset = rm.preset || (state.DB.settings && state.DB.settings.roadmapPreset) || 'devops';
    const presets = Array.isArray(rm.presets) && rm.presets.length ? rm.presets : [
      { id: 'devops', name: 'DevOps & Platform' },
      { id: 'backend', name: 'Backend Engineering' },
      { id: 'cloud-sre', name: 'Cloud & SRE' },
      { id: 'frontend', name: 'Frontend & UI Engineering' },
      { id: 'ai-engineering', name: 'AI Engineering & LLM Apps' },
    ];
    return `<p class="muted">Pick a career track preset (or import/export custom JSON templates) — your courses match stages automatically.</p>
    <div class="row" style="margin-bottom:14px">
      <label>Track</label><select id="roadmapPreset" data-action="set-roadmap-preset">${presets.map((p) => `<option value="${esc(p.id)}" ${curPreset === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <label>Goal</label><select id="roadmapGoal" data-action="set-roadmap-goal"><option value="senior" ${goal === 'senior' ? 'selected' : ''}>Senior</option><option value="freelance" ${goal === 'freelance' ? 'selected' : ''}>Freelance</option></select>
      <button class="btn sm" data-action="export-roadmap-preset" data-preset="${esc(curPreset)}">📤 Export JSON</button>
      <button class="btn sm" data-action="import-roadmap-preset">📥 Import JSON</button>
      <span class="small muted">${mapped.filter((s) => s.status === 'done').length} of ${mapped.length} stages done</span>
    </div>
    ${next ? `<div class="card" style="border:2px solid var(--accent);margin-bottom:14px"><b>👉 Next step: ${esc(next.name)}</b> — ${next.status === 'missing' ? 'no course for this stage yet. Add one from Courses.' : next.percent + '% done. ' + (next.courses[0] ? 'Continue: ' + esc(next.courses[0].name) : '')}</div>` : '<div class="card">🎉 Every stage is done.</div>'}
    ${mapped.map((s) => `<div class="card" style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><b>${esc(s.name)}</b><span class="badge ${s.status === 'done' ? 'done' : s.status === 'doing' ? 'doing' : s.status === 'missing' ? 'warn' : 'todo'}">${s.status === 'done' ? '✓ Done' : s.status === 'doing' ? '▶ In progress' : s.status === 'missing' ? '○ Missing — no course yet' : '○ Not started'}</span></div>
      <div class="progress"><i style="width:${s.percent}%"></i></div>
      <div class="small muted">${s.percent}% · ${s.courses.length ? s.courses.map((c) => esc(c.name) + ' (' + c.percent + '%)').join(' · ') : 'Add a course with this topic in its name (e.g. “Docker Course”).'}</div>
      ${s.courses.length ? `<button class="btn small" style="margin-top:8px" data-action="go" data-view="course" data-arg="${esc(s.courses[0].id)}">Open ${esc(s.courses[0].name)} →</button>` : ''}</div>`).join('')}
    <p class="small muted">Custom stages: edit them in Settings → Roadmap (one stage per line, format <span class="kbd">Name: keyword1, keyword2</span>).</p>`;
  }

  function viewTools() {
    const tabs = [['commands', '⌨️ Commands'], ['roadmap', '🗺 Roadmap']];
    return `<h1>🧰 Tools</h1><p class="muted">The working tools — commands you can copy, and the road ahead. Revisit never runs a command for you; Copy only, always.</p>
    <div class="row" style="margin-bottom:14px">${tabs.map(([t, l]) => `<button class="btn ${state.toolsTab === t ? 'primary' : ''}" data-action="set-tools-tab" data-tab="${t}">${l}</button>`).join('')}</div>
    ${state.toolsTab === 'roadmap' ? toolsRoadmapHtml() : toolsCommandsHtml()}`;
  }

  function viewSearch() {
    return `<h1>🔍 Search everything</h1><p class="muted">Courses, lessons, notes, terms and Watch Later — one box.</p>
    <input id="searchInput" data-action="search-everything" placeholder="Type to search… e.g. pipeline, Jenkins, docker" style="width:100%;font-size:16px">
    <div id="searchResults" style="margin-top:14px"><p class="muted">Start typing — results appear instantly.</p></div>`;
  }

  function viewSettings() {
    const DB = state.DB;
    const ai = (DB.settings && DB.settings.ai) || {};
    const w = (DB.settings && DB.settings.whisper) || {};
    const configured = ai.provider === 'ollama' || ai.provider === 'lm-studio' || (ai.provider === 'gemini' && ai.geminiKey) || (ai.provider === 'anthropic' && ai.anthropicKey) || !!ai.openaiKey;
    return `<h1>⚙️ Settings</h1>
    <div class="grid c2">
      <div class="card"><h3>Appearance, FSRS &amp; Tray</h3>
        <div class="row"><label>Theme</label><select id="setTheme"><option value="light" ${DB.settings.theme === 'light' ? 'selected' : ''}>Light</option><option value="dark" ${DB.settings.theme === 'dark' ? 'selected' : ''}>Dark</option></select></div>
        <div class="row" style="margin-top:8px"><label>Daily goal (min)</label><input id="setGoal" type="number" min="5" max="480" value="${DB.settings.goalMinutesPerDay || 30}" style="width:90px">
          <label>Daily FSRS limit (0 = unlimited)</label><input id="setReviewLimit" type="number" min="0" max="500" value="${DB.settings.dailyReviewLimit ?? 30}" style="width:90px"></div>
        <div class="row" style="margin-top:8px"><label>Quick Capture shortcut</label><input id="setGlobalShortcut" value="${esc(DB.settings.globalShortcut || 'CommandOrControl+Shift+Space')}" style="flex:1"></div>
        <div class="row" style="margin-top:8px"><label><input id="setMinimizeTray" type="checkbox" ${DB.settings.minimizeToTray ? 'checked' : ''}> Minimize to System Tray on close</label></div>
        <button class="btn primary" style="margin-top:12px" data-action="save-settings">Save</button>
        <p class="small muted">Data file: <span class="kbd" id="dataPath">…</span></p></div>
      <div class="card"><h3>🤖 AI providers</h3>
        <p class="small muted">Status: <b>${configured ? '✅ Configured' : '⚠ No key — offline mode (or choose Ollama / LM Studio below)'}</b>. Keys are encrypted locally via Windows DPAPI (<code>safeStorage</code>), never shared, and never included in backups.</p>
        <div class="row" style="margin-bottom:8px"><span class="small muted">Local offline presets:</span>
          <button class="btn sm" data-action="apply-ai-preset" data-preset="ollama">🦙 Ollama</button>
          <button class="btn sm" data-action="apply-ai-preset" data-preset="lm-studio">🖥 LM Studio</button>
        </div>
        <label class="small">Provider</label><select id="aiProvider" style="width:100%;margin:4px 0 8px"><option value="openai-compatible" ${ai.provider === 'openai-compatible' ? 'selected' : ''}>OpenAI-compatible (OpenAI, Xingchi relay, any /v1 API)</option><option value="ollama" ${ai.provider === 'ollama' ? 'selected' : ''}>Ollama (Local offline — no API key needed)</option><option value="lm-studio" ${ai.provider === 'lm-studio' ? 'selected' : ''}>LM Studio (Local offline — no API key needed)</option><option value="gemini" ${ai.provider === 'gemini' ? 'selected' : ''}>Google Gemini</option><option value="anthropic" ${ai.provider === 'anthropic' ? 'selected' : ''}>Anthropic Claude</option></select>
        <label class="small">OpenAI-compatible base URL</label><input id="aiBase" placeholder="https://api.openai.com/v1" value="${esc(ai.openaiBaseUrl || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">OpenAI-compatible API key</label><input id="aiKey" type="password" placeholder="sk-…" value="${esc(ai.openaiKey || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">Gemini API key</label><input id="aiGemini" type="password" value="${esc(ai.geminiKey || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">Anthropic API key</label><input id="aiAnthropic" type="password" value="${esc(ai.anthropicKey || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">Model (optional — leave blank for default)</label><input id="aiModel" placeholder="e.g. gpt-4o-mini" value="${esc(ai.model || '')}" style="width:100%;margin:4px 0 8px">
        <button class="btn primary" data-action="save-settings">Save AI settings</button>
        <p class="small muted">Tip: the chat on the Dashboard and the “Summarise” buttons use this provider. With no key, Revisit still gives you an offline extractive summary and a “Copy prompt for Muse” button.</p></div>
      <div class="card"><h3>🎙 Whisper Transcription (Cloud or Offline)</h3>
        <p class="small muted">Choose Cloud Whisper (timestamps via <code>verbose_json</code>) or Local Offline Whisper (<span class="kbd">whisper-cli</span> / <span class="kbd">whisper.cpp</span> / <span class="kbd">whisper</span>) — zero API cost and works offline.</p>
        <label class="small">Mode</label><select id="whisperMode" style="width:100%;margin:4px 0 8px"><option value="cloud" ${w.mode !== 'local' ? 'selected' : ''}>Cloud Whisper (OpenAI-compatible API key)</option><option value="local" ${w.mode === 'local' ? 'selected' : ''}>Local Offline Whisper CLI</option></select>
        <label class="small">Local Whisper binary path (blank = auto-detect in PATH)</label><input id="whisperBin" placeholder="e.g. C:\\tools\\whisper-cli.exe or whisper" value="${esc(w.localBin || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">Local model (.bin path for whisper.cpp, or base/small for Python whisper)</label><input id="whisperModel" placeholder="e.g. D:\\models\\ggml-base.bin or small" value="${esc(w.localModel || '')}" style="width:100%;margin:4px 0 8px">
        <label class="small">Language code (optional — blank = auto-detect)</label><input id="whisperLang" placeholder="e.g. en or ar" value="${esc(w.language || '')}" style="width:100%;margin:4px 0 8px">
        <button class="btn primary" data-action="save-settings">Save Whisper settings</button></div>
      <div class="card"><h3>💾 Backup, Auto-Schedule &amp; Smart Merge</h3>
        <p class="small muted">Backup exports <b>only</b> progress, notes, terms, Watch Later and settings (API keys are stripped). <b>Course videos are never uploaded or copied.</b></p>
        <div class="row"><input id="backupFolder" value="${esc(DB.settings.backupFolder || '')}" placeholder="e.g. G:\\My Drive\\Revisit backup" style="flex:1"><button class="btn" data-action="pick-backup-folder">Browse…</button></div>
        <div class="row" style="margin-top:8px"><label>Auto-backup</label><select id="autoBackupFreq"><option value="off" ${DB.settings.autoBackupFrequency !== 'daily' && DB.settings.autoBackupFrequency !== 'weekly' ? 'selected' : ''}>Off</option><option value="daily" ${DB.settings.autoBackupFrequency === 'daily' ? 'selected' : ''}>Daily</option><option value="weekly" ${DB.settings.autoBackupFrequency === 'weekly' ? 'selected' : ''}>Weekly</option></select>
          <label>Keep last</label><input id="backupRetention" type="number" min="1" max="50" value="${DB.settings.backupRetention || 7}" style="width:70px">
          <button class="btn sm" data-action="save-settings">Save schedule</button></div>
        <div class="row" style="margin-top:10px"><button class="btn primary" data-action="export-backup">Export backup now</button><button class="btn" data-action="import-backup-merge">🔀 Smart Merge Backup…</button><button class="btn ghost" data-action="import-backup">Replace…</button></div>
        <p class="small muted" id="backupMsg"></p>
        <p class="small muted">All data lives locally in SQLite (<span class="kbd">revisit.db</span>), with retention pruning &amp; non-destructive smart merge.</p></div>
      <div class="card"><h3>📥 Capture inbox — from your phone</h3>
        <p class="small muted">No server, no new account. Revisit reads a plain text file in your backup folder (e.g. Google Drive). On your phone, open that file in the Drive app and add one line per item: <span class="kbd">term: ArgoCD</span>, a bare <span class="kbd">https://…</span> link, or <span class="kbd">note: …</span>. Then press “Check inbox” in Terms.</p>
        <div class="row"><input id="captureInboxFile" value="${esc(DB.settings.captureInboxFile || '')}" placeholder="e.g. G:\\My Drive\\revisit-capture.txt" style="flex:1"><button class="btn" data-action="pick-capture-file">Browse…</button><button class="btn" data-action="create-capture-file">Create file</button></div>
        <p class="small muted">Set your backup folder first (above), then “Create file” puts <span class="kbd">revisit-capture.txt</span> there.</p></div>
      <div class="card"><h3>🗺 Roadmap — custom stages</h3>
        <p class="small muted">Leave blank for the built-in DevOps path. Or one stage per line, format <span class="kbd">Name: keyword1, keyword2</span> — courses are matched by their name.</p>
        <textarea id="roadmapStagesText" placeholder="Linux: linux, ubuntu, bash&#10;Jenkins: jenkins, pipeline">${esc((DB.settings.roadmapStages || []).map((s) => s.name + ': ' + (s.keywords || []).join(', ')).join('\n'))}</textarea>
        <button class="btn primary" style="margin-top:8px" data-action="save-settings">Save roadmap</button></div>
      <div class="card"><h3>🧪 Demo, Updates &amp; Data</h3>
        <p class="small muted">See every feature working without adding a real course first, or check for new Revisit releases.</p>
        <div class="row"><button class="btn" data-action="create-demo">Create demo course</button><button class="btn" data-action="check-updates">🔄 Check for updates</button><button class="btn danger" data-action="reset-all">Reset all data…</button></div>
        <p class="small muted" id="updateStatusMsg">Revisit v2.0.0 — packaged builds support GitHub Releases auto-update.</p></div>
    </div>`;
  }

  R.views = R.views || {};
  R.views.tools = { viewTools, commandsListHtml, renderCommandsListOnly, viewSearch, viewSettings };
})();
