const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  isAiConfigured,
  resolveOpenAIEndpoint,
  extractProviderError,
  splitTextForMapReduce,
  parseSseBuffer,
  retrieveCourseContext,
  buildRagMessages,
  parseAiFlashcardsJson,
} = require('../lib/ai-rag');
const { RevisitStore } = require('../lib/store');

test('Phase 7: isAiConfigured & resolveOpenAIEndpoint support local Ollama and LM Studio without API keys', () => {
  assert.equal(isAiConfigured({ provider: 'ollama', openaiKey: '' }), true);
  assert.equal(isAiConfigured({ provider: 'lm-studio', openaiKey: '' }), true);
  assert.equal(isAiConfigured({ provider: 'openai-compatible', openaiKey: '' }), false);
  assert.equal(isAiConfigured({ provider: 'openai-compatible', openaiKey: 'sk-test' }), true);
  assert.equal(isAiConfigured({ provider: 'gemini', geminiKey: 'AIza-test' }), true);
  assert.equal(isAiConfigured({ provider: 'anthropic', anthropicKey: 'sk-ant-test' }), true);

  const ol = resolveOpenAIEndpoint({ provider: 'ollama' });
  assert.equal(ol.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(ol.model, 'llama3.2');
  assert.equal(ol.apiKey, '');

  const lm = resolveOpenAIEndpoint({ provider: 'lm-studio', openaiBaseUrl: 'http://localhost:1234/v1/', model: 'qwen2.5' });
  assert.equal(lm.baseUrl, 'http://localhost:1234/v1');
  assert.equal(lm.model, 'qwen2.5');
  const switched = resolveOpenAIEndpoint({ provider: 'openai-compatible', openaiBaseUrl: '', model: '', baseUrls: { ollama: 'http://127.0.0.1:11434/v1', 'openai-compatible': 'https://api.example.test/v1' }, models: { ollama: 'llama3.2', 'openai-compatible': 'gpt-test' } });
  assert.equal(switched.baseUrl, 'https://api.example.test/v1');
  assert.equal(switched.model, 'gpt-test');
});

test('Phase 7: extractProviderError extracts structured JSON or plain errors cleanly', () => {
  const jsonErr = extractProviderError(429, JSON.stringify({ error: { message: 'Rate limit exceeded' } }), 'OpenAI');
  assert.equal(jsonErr, 'OpenAI HTTP 429: Rate limit exceeded');

  const rawErr = extractProviderError(502, 'Bad Gateway from upstream proxy', 'Ollama');
  assert.equal(rawErr, 'Ollama HTTP 502: Bad Gateway from upstream proxy');
});

test('Phase 7: splitTextForMapReduce chunks long transcripts with overlap and preserves end content', () => {
  const longText = Array.from({ length: 400 }, (_, i) => `Sentence ${i}: Kubernetes pods run containerized workloads cleanly.`).join('\n');
  const chunks = splitTextForMapReduce(longText, 8000, 350);
  assert.ok(chunks.length >= 3);
  for (const ch of chunks) assert.ok(ch.length <= 8005);
  assert.ok(chunks[0].includes('Sentence 0:'));
  assert.ok(chunks[chunks.length - 1].includes('Sentence 399:'));
});

test('Phase 7: parseSseBuffer handles incremental OpenAI, Gemini, and Anthropic SSE streams', () => {
  const oai = parseSseBuffer(
    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\ndata: {"choices":[{"delta":{"content":"world"}}]}\n\ndata: [DONE]\n',
    'openai-compatible'
  );
  assert.deepEqual(oai.deltas, ['Hello ', 'world']);
  assert.equal(oai.done, true);

  const partial = parseSseBuffer('data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\ndata: {"partial":', 'gemini');
  assert.deepEqual(partial.deltas, ['Hi']);
  assert.equal(partial.rest, 'data: {"partial":');
  assert.equal(partial.done, false);

  const ant = parseSseBuffer(
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Docker"}}\n\ndata: {"type":"message_stop"}\n',
    'anthropic'
  );
  assert.deepEqual(ant.deltas, ['Docker']);
  assert.equal(ant.done, true);
});

test('Phase 7: retrieveCourseContext returns ranked timestamped citations via FTS5 + segments + notes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revisit-p7-'));
  const dbPath = path.join(tmpDir, 'revisit.db');
  const defaultDataFn = () => ({
    courses: [], notes: [], terms: [], watchLater: [], flashcards: [], askMuse: [],
    quizzes: [], quizAttempts: [], commands: [], interview: [], captureInbox: [],
    settings: { theme: 'light', ai: {}, whisper: {} },
    stats: { minutesPerDay: {}, streak: 0, lastActiveDate: '' },
  });
  try {
    const store = new RevisitStore(dbPath);
    const data = defaultDataFn();
    data.courses.push(
      {
        id: 'c-jen',
        name: 'Jenkins Basics',
        rootPath: tmpDir,
        items: [{
          id: 'l-jen-1',
          day: 'Day 01',
          title: 'Declarative Pipelines',
          kind: 'video',
          path: path.join(tmpDir, '01.mp4'),
          transcript: {
            text: 'Welcome to Jenkins. A Jenkinsfile defines stages and agent directives cleanly.',
            source: 'import',
            date: '2026-11-24',
            segments: [
              { start: 2, end: 8, text: 'Welcome to Jenkins automation server.' },
              { start: 65, end: 72, text: 'A Jenkinsfile defines stages and agent directives cleanly.' },
            ],
          },
        }],
      },
      {
        id: 'c-k8s',
        name: 'Kubernetes 101',
        rootPath: tmpDir,
        items: [{
          id: 'l-k8s-1',
          day: 'Day 01',
          title: 'Pods Intro',
          kind: 'video',
          path: path.join(tmpDir, '02.mp4'),
          transcript: { text: 'Pods wrap containers inside a Kubernetes node.', source: 'import', date: '2026-11-24', segments: [] },
        }],
      }
    );
    data.notes.push({
      id: 'n1',
      courseId: 'c-jen',
      itemId: 'l-jen-1',
      timestampSec: 120,
      text: 'Remember Jenkinsfile agent any syntax',
      tags: ['jenkins'],
      links: [],
      images: [],
      createdAt: '2026-11-24T10:00:00Z',
    });
    store.saveFullSnapshot(data);

    const cites = retrieveCourseContext({ query: 'Where is Jenkinsfile defined?', data, store, courseId: 'c-jen', maxCitations: 5 });
    assert.ok(cites.length >= 2);
    assert.ok(cites.every((c) => c.courseId === 'c-jen'));
    assert.ok(cites.some((c) => c.kind === 'transcript' && c.timestampSec === 65));
    assert.ok(cites.some((c) => c.kind === 'note' && c.timestampSec === 120));

    const msgs = buildRagMessages([{ role: 'user', content: 'Earlier question' }], 'Where is Jenkinsfile defined?', cites);
    assert.equal(msgs[0].role, 'system');
    assert.match(msgs[0].content, /\[1\]/);
    assert.equal(msgs[msgs.length - 1].content, 'Where is Jenkinsfile defined?');
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 7: parseAiFlashcardsJson parses fenced JSON arrays and filters invalid items', () => {
  const raw = '```json\n[\n{"front":"What is a Pod?","back":"The smallest deployable unit in Kubernetes."},\n{"front":"Bad","back":""}\n]\n```';
  const cards = parseAiFlashcardsJson(raw);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].front, 'What is a Pod?');
});
