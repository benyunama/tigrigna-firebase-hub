(function () {
  'use strict';

  const WORKER_BASE = 'https://leon-ai-gateway.leon-ai-gateway.workers.dev';
  const ADMIN_KEY_STORAGE = 'leon_admin_key';
  const $ = (id) => document.getElementById(id);

  let adminKey = '';
  try {
    adminKey = localStorage.getItem(ADMIN_KEY_STORAGE) || '';
  } catch (_) {}

  let useTigrignizi = true;
  let sessionId = 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  let history = []; // { role: 'user'|'assistant', content: string, rawInput?: string, originalContent?: string, edited?: boolean }
  let dpoLoggedCount = 0;

  function toGeez(raw) {
    if (!useTigrignizi || !window.Tigrignizi) return String(raw || '');
    return window.Tigrignizi.tigrigniziToGeez(raw);
  }

  function setStatus(txt) {
    if ($('statusBar')) $('statusBar').textContent = txt;
  }

  function updateDpoBadge() {
    if ($('btnExpDpo')) $('btnExpDpo').textContent = '[EXPORT DPO (' + dpoLoggedCount + ')]';
  }

  function showApp() {
    $('authGate').classList.add('hide');
    $('composer').classList.remove('hide');
    renderMessages();
  }

  function showAuth() {
    $('authGate').classList.remove('hide');
    $('composer').classList.add('hide');
  }

  function renderMessages() {
    const box = $('msgs');
    box.innerHTML = '';
    history.forEach((m, idx) => {
      const el = document.createElement('div');
      el.className = 'msg ' + m.role;

      const txt = document.createElement('div');
      txt.textContent = m.content;
      el.appendChild(txt);

      if (m.role === 'assistant') {
        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        meta.innerHTML = '<span>' + (m.edited ? 'EDITED ✓ (DPO LOGGED)' : 'AI REPLY') + '</span>';

        const edBtn = document.createElement('button');
        edBtn.className = 'btn btn-gd';
        edBtn.textContent = '[EDIT]';
        edBtn.addEventListener('click', () => openInlineEditor(el, idx));
        meta.appendChild(edBtn);
        el.appendChild(meta);
      }

      box.appendChild(el);
    });
    box.scrollTop = box.scrollHeight;
  }

  function openInlineEditor(bubbleEl, turnIdx) {
    if (bubbleEl.querySelector('.ed-box')) return;
    const msg = history[turnIdx];
    const edBox = document.createElement('div');
    edBox.className = 'ed-box';

    const prev = document.createElement('div');
    prev.className = 'ed-prev';
    prev.textContent = msg.content;

    const ta = document.createElement('textarea');
    ta.className = 'ed-ta';
    ta.value = msg.content;
    ta.addEventListener('input', () => {
      prev.textContent = useTigrignizi && /[a-zA-Z]/.test(ta.value) ? window.Tigrignizi.tigrigniziToGeez(ta.value) : ta.value;
    });

    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.gap = '6px';

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn btn-gn';
    saveBtn.textContent = '[SAVE FIX]';
    saveBtn.addEventListener('click', async () => {
      const chosen = prev.textContent.trim();
      if (!chosen) return;
      const rejected = msg.originalContent || msg.content;
      msg.originalContent = rejected;
      msg.content = chosen;
      msg.edited = true;
      renderMessages();
      await logSessionToWorker({
        editedTurnIndex: turnIdx,
        rejectedReply: rejected,
        chosenReply: chosen,
      });
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn';
    cancelBtn.textContent = '[CANCEL]';
    cancelBtn.addEventListener('click', () => edBox.remove());

    row.appendChild(saveBtn);
    row.appendChild(cancelBtn);
    edBox.appendChild(prev);
    edBox.appendChild(ta);
    edBox.appendChild(row);
    bubbleEl.appendChild(edBox);
  }

  async function logSessionToWorker({ editedTurnIndex = null, rejectedReply = '', chosenReply = '' } = {}) {
    if (!adminKey) return;
    try {
      setStatus('LOGGING TO FIRESTORE...');
      const resp = await fetch(WORKER_BASE + '/api/admin/chat-log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + adminKey,
        },
        body: JSON.stringify({
          sessionId,
          messages: history.map((m) => ({ role: m.role, content: m.content, rawInput: m.rawInput || '' })),
          editedTurnIndex,
          rejectedReply,
          chosenReply,
          modelTag: 'full100_sft_v5',
        }),
      });
      if (resp.ok) {
        if (editedTurnIndex !== null) {
          dpoLoggedCount += 1;
          updateDpoBadge();
        }
        setStatus(editedTurnIndex !== null ? 'FIX SAVED & DPO LOGGED ✓' : 'SESSION SAVED ✓');
      } else {
        setStatus('LOG ERROR HTTP ' + resp.status);
      }
    } catch (e) {
      setStatus('LOG FAILED: ' + (e.message || e));
    }
  }

  async function sendMessage() {
    const raw = $('chatInp').value.trim();
    if (!raw) return;
    const finalContent = toGeez(raw).trim();
    $('chatInp').value = '';
    $('livePrev').textContent = "Ge'ez preview…";

    history.push({ role: 'user', content: finalContent, rawInput: raw });
    renderMessages();
    setStatus('THINKING...');
    $('btnSend').disabled = true;

    try {
      const resp = await fetch(WORKER_BASE + '/leonAiChat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: 'eritrean_chat',
          message: finalContent,
          history: history.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await resp.json();
      const reply = String(data?.reply || data?.text || '').trim() || '(empty reply)';
      history.push({ role: 'assistant', content: reply, originalContent: reply, edited: false });
      renderMessages();
      await logSessionToWorker();
      setStatus('READY');
    } catch (e) {
      setStatus('CHAT ERROR: ' + (e.message || e));
    } finally {
      $('btnSend').disabled = false;
    }
  }

  async function exportChat(format) {
    if (!adminKey) return;
    setStatus('EXPORTING ' + format.toUpperCase() + '...');
    try {
      const resp = await fetch(WORKER_BASE + '/api/admin/export-chat?format=' + encodeURIComponent(format), {
        headers: { Authorization: 'Bearer ' + adminKey },
      });
      if (!resp.ok) {
        setStatus('EXPORT ERROR HTTP ' + resp.status);
        return;
      }
      const text = await resp.text();
      const blob = new Blob([text], { type: 'application/x-ndjson' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fiska_chat_' + format + '_' + new Date().toISOString().slice(0, 10) + '.jsonl';
      a.click();
      URL.revokeObjectURL(url);
      setStatus('EXPORTED ' + format.toUpperCase() + ' ✓');
    } catch (e) {
      setStatus('EXPORT FAILED: ' + (e.message || e));
    }
  }

  $('btnCheat').addEventListener('click', () => $('cheatSheet').classList.toggle('hide'));
  $('btnNew').addEventListener('click', () => {
    sessionId = 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    history = [];
    renderMessages();
    setStatus('NEW CHAT READY');
  });
  $('btnExpSft').addEventListener('click', () => exportChat('sft'));
  $('btnExpDpo').addEventListener('click', () => exportChat('dpo'));
  $('btnMode').addEventListener('click', () => {
    useTigrignizi = !useTigrignizi;
    $('btnMode').textContent = useTigrignizi ? '[1-9 ON]' : '[RAW]';
    $('livePrev').textContent = $('chatInp').value ? toGeez($('chatInp').value) : "Ge'ez preview…";
  });
  $('chatInp').addEventListener('input', () => {
    $('livePrev').textContent = $('chatInp').value ? toGeez($('chatInp').value) : "Ge'ez preview…";
  });
  $('chatInp').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  $('btnSend').addEventListener('click', sendMessage);
  $('btnLogin').addEventListener('click', () => {
    const k = $('adminKeyInp').value.trim();
    if (!k) return;
    adminKey = k;
    try {
      localStorage.setItem(ADMIN_KEY_STORAGE, k);
    } catch (_) {}
    showApp();
  });

  if (adminKey) showApp();
  else showAuth();
})();
