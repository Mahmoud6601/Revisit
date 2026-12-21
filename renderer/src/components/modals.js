(() => {
  'use strict';
  const R = (globalThis.__Revisit = globalThis.__Revisit || {});
  const { $ } = R.utils;

  let confirmCallback = null;

  function showConfirmModal(opts) {
    $('#confirmTitle').textContent = opts.title || 'Confirm';
    $('#confirmMsg').textContent = opts.message || '';
    const inp = $('#confirmInput');
    const ta = $('#confirmTextarea');
    if (opts.showInput && opts.multiline && ta) {
      inp.classList.add('hidden'); inp.value = '';
      ta.classList.remove('hidden'); ta.value = opts.inputValue || '';
      setTimeout(() => ta.focus(), 50);
    } else if (opts.showInput) {
      if (ta) { ta.classList.add('hidden'); ta.value = ''; }
      inp.classList.remove('hidden'); inp.value = opts.inputValue || '';
      setTimeout(() => inp.focus(), 50);
    } else {
      inp.classList.add('hidden'); inp.value = '';
      if (ta) { ta.classList.add('hidden'); ta.value = ''; }
    }
    $('#confirmOk').textContent = opts.confirmLabel || 'Confirm';
    confirmCallback = opts.onConfirm || null;
    $('#confirmModal').classList.remove('hidden');
  }

  function hideConfirmModal() {
    $('#confirmModal').classList.add('hidden');
    confirmCallback = null;
  }

  function openCaptureModal() {
    $('#captureModal').classList.remove('hidden');
    $('#captureInput').focus();
  }

  function closeCaptureModal() {
    $('#captureModal').classList.add('hidden');
  }

  function openLightbox(src) {
    if (!src) return;
    const img = $('#lightboxImg');
    const modal = $('#lightboxModal');
    if (img && modal) {
      img.src = src;
      modal.classList.remove('hidden');
    }
  }

  function closeLightbox() {
    const modal = $('#lightboxModal');
    const img = $('#lightboxImg');
    if (modal) modal.classList.add('hidden');
    if (img) img.removeAttribute('src');
  }

  function bindModals(actions) {
    $('#confirmCancel').addEventListener('click', hideConfirmModal);
    $('#confirmOk').addEventListener('click', async () => {
      const cb = confirmCallback;
      const ta = $('#confirmTextarea');
      const val = (ta && !ta.classList.contains('hidden')) ? ta.value : $('#confirmInput').value;
      hideConfirmModal();
      if (cb) await cb(val);
    });
    $('#confirmInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#confirmOk').click(); });
    if ($('#confirmTextarea')) {
      $('#confirmTextarea').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') $('#confirmOk').click(); });
    }

    $('#quickCaptureBtn').addEventListener('click', openCaptureModal);
    $('#captureSaveBtn').addEventListener('click', () => actions.saveCaptureModal());
    $('#captureCloseBtn').addEventListener('click', closeCaptureModal);
    $('#captureInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') actions.saveCaptureModal(); });

    $('#quickTermBtn').addEventListener('click', () => { $('#quickTermModal').classList.remove('hidden'); $('#quickTermInput').focus(); });
    $('#quickTermClose').addEventListener('click', () => $('#quickTermModal').classList.add('hidden'));
    $('#quickTermSave').addEventListener('click', async () => {
      const name = $('#quickTermInput').value.trim();
      if (!name) return;
      $('#quickTermModal').classList.add('hidden');
      $('#quickTermInput').value = '';
      await actions.addTermByName(name);
      R.router.go('terms');
    });
    $('#quickTermAi').addEventListener('click', async () => {
      const name = $('#quickTermInput').value.trim();
      if (!name) return;
      $('#quickTermResult').textContent = 'Generating brief…';
      const r = await window.revisit.aiTermBrief(name);
      if (r.ok && r.brief) {
        $('#quickTermResult').textContent = '✓ ' + r.brief.definition;
        await actions.addTermByName(name, r.brief);
        $('#quickTermInput').value = '';
      } else {
        await actions.addTermByName(name);
        $('#quickTermInput').value = '';
        $('#quickTermResult').textContent = '⚠ ' + (r.hint || r.error || 'Could not generate — term saved without a brief; fill it in from Terms.');
      }
    });
    $('#quickTermInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#quickTermSave').click(); });

    const lbClose = $('#lightboxCloseBtn');
    const lbModal = $('#lightboxModal');
    if (lbClose) lbClose.addEventListener('click', closeLightbox);
    if (lbModal) lbModal.addEventListener('click', (e) => { if (e.target === lbModal) closeLightbox(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (lbModal && !lbModal.classList.contains('hidden')) closeLightbox();
      else if ($('#confirmModal') && !$('#confirmModal').classList.contains('hidden')) hideConfirmModal();
      else if ($('#captureModal') && !$('#captureModal').classList.contains('hidden')) closeCaptureModal();
      else if ($('#quickTermModal') && !$('#quickTermModal').classList.contains('hidden')) $('#quickTermModal').classList.add('hidden');
    });
  }

  R.modals = { showConfirmModal, hideConfirmModal, openCaptureModal, closeCaptureModal, openLightbox, closeLightbox, bindModals };
})();
