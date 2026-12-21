const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { extractPdfText } = require('../lib/pdf-extract');
const {
  linkTermsAsWikilinks,
  buildCourseMarkdown,
  exportCourseToObsidianVault,
  buildAnkiCsv,
  buildAnkiApkgBuffer,
} = require('../lib/export');
const markdown = require('../renderer/src/components/markdown');

function buildTwoPageTestPdf(page1Text, page2Text) {
  const escPdf = (s) => String(s).replace(/[\\()]/g, '\\$&');
  const s1 = `BT /F1 14 Tf 50 720 Td (${escPdf(page1Text)}) Tj ET`;
  const s2 = `BT /F1 14 Tf 50 720 Td (${escPdf(page2Text)}) Tj ET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(s1, 'utf8')} >>\nstream\n${s1}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(s2, 'utf8')} >>\nstream\n${s2}\nendstream\nendobj\n`,
    '7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

test('Phase 8: extractPdfText reads real multi-page PDF text via pdfjs-dist', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p8-pdf-'));
  const pdfPath = path.join(tmpDir, 'sample.pdf');
  try {
    fs.writeFileSync(pdfPath, buildTwoPageTestPdf('Kubernetes Pods Architecture', 'Helm Charts Deployment Guide'));
    const res = await extractPdfText(pdfPath);
    assert.equal(res.ok, true);
    assert.equal(res.numPages, 2);
    assert.match(res.text, /Kubernetes Pods Architecture/);
    assert.match(res.text, /Helm Charts Deployment Guide/);
    assert.ok(res.words >= 6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 8: renderNoteMarkdown safely escapes HTML, highlights code blocks, and auto-links terms', () => {
  const terms = [{ id: 't1', name: 'ArgoCD' }, { id: 't2', name: 'Jenkins Pipeline' }];
  const raw = [
    '# Deploy Notes',
    'We use ArgoCD and Jenkins Pipeline. <script>alert(1)</script>',
    '```bash',
    'kubectl apply -f app.yaml # sync ArgoCD',
    '```',
  ].join('\n');

  const html = markdown.renderNoteMarkdown(raw, terms);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('class="md-code"'));
  assert.ok(html.includes('class="hl-kw"'));
  assert.ok(html.includes('data-action="copy-code-block"'));
  assert.ok(html.includes('data-action="jump-term" data-term-id="t1"'));
  assert.ok(html.includes('data-action="jump-term" data-term-id="t2"'));
  // Ensure terms inside fenced code blocks were NOT wrapped in <button class="term-pill">
  const codeSection = html.slice(html.indexOf('<pre class="md-code">'));
  assert.ok(!codeSection.includes('term-pill'));
});

test('Phase 8: exportCourseToObsidianVault creates index.md, Lessons/*.md, and Terms/*.md with wikilinks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p8-md-'));
  try {
    const terms = [{ id: 't1', name: 'Docker', status: 'learning', brief: { definition: 'Container platform' } }];
    const course = {
      id: 'c1',
      name: 'DevOps: Containers',
      rootPath: 'D:\\Courses\\Docker',
      items: [
        { id: 'l1', day: 'Day 01', title: 'Intro to Docker', kind: 'video', completed: true, positionSec: 90, transcript: { text: 'Docker runs containers cleanly.' } },
      ],
    };
    const notes = [{ id: 'n1', courseId: 'c1', itemId: 'l1', timestampSec: 45, text: 'Learn Docker networking', tags: ['docker'] }];
    const commands = [{ id: 'cmd1', command: 'docker ps', description: 'List containers', sourceCourseId: 'c1' }];

    const md = buildCourseMarkdown(course, { notes, terms, commands });
    assert.match(md, /^---\ntitle: "DevOps: Containers"/);
    assert.match(md, /\[\[Docker\]\]/);

    const out = exportCourseToObsidianVault(tmpDir, course, { notes, terms, commands });
    assert.equal(out.ok, true);
    assert.equal(out.filesWritten, 3);
    assert.equal(fs.existsSync(path.join(out.dir, 'index.md')), true);
    assert.equal(fs.existsSync(path.join(out.dir, 'Lessons', 'Intro to Docker.md')), true);
    assert.equal(fs.existsSync(path.join(out.dir, 'Terms', 'Docker.md')), true);
    assert.equal(linkTermsAsWikilinks('Use `Docker` vs Docker CLI', terms), 'Use `Docker` vs [[Docker]] CLI');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 8: Obsidian wikilinks prefer the longest term and never nest a shorter link', () => {
  const terms = [{ name: 'CD' }, { name: 'CI CD Pipeline' }];
  assert.equal(linkTermsAsWikilinks('CI CD Pipeline', terms), '[[CI CD Pipeline]]');
  assert.equal(linkTermsAsWikilinks('Existing [[CD]] and `CI CD Pipeline`', terms), 'Existing [[CD]] and `CI CD Pipeline`');
});

test('Phase 8: buildAnkiCsv and buildAnkiApkgBuffer generate valid CSV and .apkg ZIP', () => {
  const cards = [
    { id: 'f1', front: 'What is "Helm"?', back: 'Package manager for Kubernetes', source: 'term', ease: 2.6, interval: 4, repetitions: 2 },
    { id: 'f2', front: 'What is a Pod?', back: 'Smallest unit in Kubernetes', source: 'note', courseId: 'c1' },
  ];
  const csv = buildAnkiCsv(cards, [{ id: 'c1', name: 'K8s 101' }]);
  assert.match(csv, /^Front,Back,Tags/);
  assert.match(csv, /"What is ""Helm""\?"/);
  assert.match(csv, /revisit note K8s_101/);
  assert.match(buildAnkiCsv([{ front: '=1+1', back: '@SUM(A1:A2)', source: 'note' }]), /'=1\+1/);

  const apkg = buildAnkiApkgBuffer(cards, 'Revisit Deck');
  assert.equal(Buffer.isBuffer(apkg), true);
  // ZIP local file header magic PK\x03\x04
  assert.equal(apkg[0], 0x50);
  assert.equal(apkg[1], 0x4b);
  assert.equal(apkg[2], 0x03);
  assert.equal(apkg[3], 0x04);
  assert.ok(apkg.includes(Buffer.from('collection.anki2')));
  assert.ok(apkg.includes(Buffer.from('media')));
});

test('Obsidian export uses unique filenames and quotes course frontmatter safely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-export-collision-'));
  try {
    const course = { id: 'c1', name: 'Course: \"one\"', items: [
      { id: 'i1', title: 'Same title', day: 'Day 1', kind: 'video', transcript: { text: 'first transcript' } },
      { id: 'i2', title: 'Same title', day: 'Day 2', kind: 'video', transcript: { text: 'second transcript' } },
    ] };
    const result = exportCourseToObsidianVault(tmp, course, { terms: [{ id: 't1', name: 'Same term' }, { id: 't2', name: 'Same term' }] });
    assert.equal(result.ok, true);
    assert.equal(result.filesWritten, 5);
    assert.ok(fs.existsSync(path.join(result.dir, 'Lessons', 'Same title.md')));
    assert.ok(fs.existsSync(path.join(result.dir, 'Lessons', 'Same title (2).md')));
    assert.ok(fs.existsSync(path.join(result.dir, 'Terms', 'Same term (2).md')));
    assert.match(fs.readFileSync(path.join(result.dir, 'Lessons', 'Same title.md'), 'utf8'), /course: "\[\[Course:/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
