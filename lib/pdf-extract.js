// Real PDF text extraction via pdfjs-dist (zero Electron dependencies).
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let _pdfjsPromise = null;

async function loadPdfJs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = (async () => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      try {
        const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
        if (pdfjs.GlobalWorkerOptions) {
          pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
        }
      } catch (_) { /* best effort */ }
      return pdfjs;
    })();
  }
  return _pdfjsPromise;
}

async function extractPdfText(filePath) {
  const target = String(filePath || '').trim();
  if (!target || !fs.existsSync(target)) {
    return { ok: false, error: 'PDF file not found on disk.' };
  }
  let doc = null;
  try {
    const buf = fs.readFileSync(target);
    const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const pdfjs = await loadPdfJs();
    const loadingTask = pdfjs.getDocument({
      data,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      useWorkerFetch: false,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
    const numPages = doc.numPages || 0;
    const pages = [];
    const pageTexts = [];
    for (let p = 1; p <= numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const str = (tc && Array.isArray(tc.items) ? tc.items : [])
        .map((it) => (it && typeof it.str === 'string' ? it.str + (it.hasEOL ? '\n' : ' ') : ''))
        .join('')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      pages.push({ page: p, text: str });
      if (str) pageTexts.push(`[Page ${p}]\n${str}`);
    }
    const text = pageTexts.join('\n\n').trim();
    if (!text || text.length < 10) {
      return { ok: false, error: 'This PDF has no selectable text (it may be scanned images).' };
    }
    return {
      ok: true,
      numPages,
      pages,
      text,
      words: text.split(/\s+/).length,
    };
  } catch (err) {
    return { ok: false, error: 'Could not extract PDF text: ' + String((err && err.message) || err) };
  } finally {
    if (doc && typeof doc.destroy === 'function') {
      try { await doc.destroy(); } catch (_) {}
    }
  }
}

async function getPdfPageCount(filePath) {
  const target = String(filePath || '').trim();
  if (!target || !fs.existsSync(target)) return { ok: false, error: 'PDF file not found on disk.' };
  let doc = null;
  try {
    const buf = fs.readFileSync(target);
    const pdfjs = await loadPdfJs();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), useSystemFonts: true, disableFontFace: true, isEvalSupported: false, useWorkerFetch: false, verbosity: 0 });
    doc = await loadingTask.promise;
    return { ok: true, numPages: Math.max(1, Number(doc.numPages) || 1) };
  } catch (err) {
    return { ok: false, error: 'Could not read PDF pages: ' + String((err && err.message) || err) };
  } finally {
    if (doc && typeof doc.destroy === 'function') { try { await doc.destroy(); } catch (_) {} }
  }
}

module.exports = { extractPdfText, getPdfPageCount };
