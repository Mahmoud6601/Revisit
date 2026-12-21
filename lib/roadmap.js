// Learning roadmap — multi-track presets + custom keyword course mapping.
// Pure, unit-tested. No network.
const ROADMAP_PRESETS = {
  devops: {
    id: 'devops',
    name: 'DevOps & Platform',
    stages: [
      { id: 'linux', name: 'Linux', keywords: ['linux', 'ubuntu', 'bash', 'shell', 'command line'] },
      { id: 'git', name: 'Git & GitHub', keywords: ['git', 'github', 'gitlab'] },
      { id: 'jenkins', name: 'Jenkins (CI/CD)', keywords: ['jenkins', 'pipeline', 'ci/cd', 'cicd'] },
      { id: 'docker', name: 'Docker', keywords: ['docker', 'container', 'compose'] },
      { id: 'kubernetes', name: 'Kubernetes', keywords: ['kubernetes', 'k8s', 'helm', 'kubectl'] },
      { id: 'terraform', name: 'Terraform (IaC)', keywords: ['terraform', 'iac', 'infrastructure as code'] },
      { id: 'cloud', name: 'Cloud / AWS', keywords: ['aws', 'azure', 'cloud', 'oci', 'oracle cloud'] },
      { id: 'senior', name: 'Senior / Freelance', keywords: ['senior', 'freelance', 'interview', 'system design', 'devops engineer'] },
    ],
  },
  backend: {
    id: 'backend',
    name: 'Backend Engineering',
    stages: [
      { id: 'lang', name: 'Core Language (Node / Python / Go)', keywords: ['node', 'python', 'golang', 'go ', 'java', 'c#', 'backend'] },
      { id: 'sql', name: 'Databases & SQL', keywords: ['sql', 'postgres', 'mysql', 'database', 'sqlite', 'redis'] },
      { id: 'apis', name: 'REST, GraphQL & Auth', keywords: ['api', 'rest', 'graphql', 'auth', 'jwt', 'oauth'] },
      { id: 'queues', name: 'Caching, Queues & Microservices', keywords: ['redis', 'kafka', 'rabbitmq', 'queue', 'microservice'] },
      { id: 'testing', name: 'Testing & Security', keywords: ['test', 'security', 'owasp', 'performance'] },
      { id: 'sysdesign', name: 'System Design', keywords: ['system design', 'architecture', 'scalability'] },
    ],
  },
  'cloud-sre': {
    id: 'cloud-sre',
    name: 'Cloud & SRE',
    stages: [
      { id: 'networking', name: 'Networking & DNS', keywords: ['network', 'tcp', 'dns', 'http', 'vpc', 'tls'] },
      { id: 'cloud-core', name: 'AWS / Azure / GCP Core', keywords: ['aws', 'azure', 'gcp', 'iam', 'ec2', 's3'] },
      { id: 'k8s-sre', name: 'Kubernetes & Service Mesh', keywords: ['kubernetes', 'k8s', 'istio', 'argocd', 'gitops'] },
      { id: 'iac', name: 'Terraform & Ansible', keywords: ['terraform', 'ansible', 'packer', 'iac'] },
      { id: 'observability', name: 'Monitoring, Logging & SRE', keywords: ['prometheus', 'grafana', 'otel', 'opentelemetry', 'observability', 'sre'] },
    ],
  },
  frontend: {
    id: 'frontend',
    name: 'Frontend & UI Engineering',
    stages: [
      { id: 'html-css', name: 'HTML, CSS & Responsive Layout', keywords: ['html', 'css', 'flexbox', 'grid', 'tailwind'] },
      { id: 'js-ts', name: 'JavaScript & TypeScript', keywords: ['javascript', 'typescript', 'es6', 'dom'] },
      { id: 'react', name: 'React / Next.js / Frameworks', keywords: ['react', 'next', 'vue', 'svelte', 'state'] },
      { id: 'testing-perf', name: 'Testing, A11y & Web Perf', keywords: ['testing', 'playwright', 'accessibility', 'a11y', 'performance'] },
    ],
  },
  'ai-engineering': {
    id: 'ai-engineering',
    name: 'AI Engineering & LLM Apps',
    stages: [
      { id: 'python-ml', name: 'Python & Math Foundations', keywords: ['python', 'numpy', 'pandas', 'ml', 'machine learning'] },
      { id: 'llm-apis', name: 'LLM APIs & Prompt Engineering', keywords: ['llm', 'openai', 'gemini', 'prompt', 'ai'] },
      { id: 'rag-vectors', name: 'RAG, Embeddings & Vector DBs', keywords: ['rag', 'embedding', 'vector', 'retrieval', 'chunk'] },
      { id: 'agents-evals', name: 'AI Agents, MCP & Evaluation', keywords: ['agent', 'mcp', 'eval', 'langgraph', 'fine-tune'] },
    ],
  },
};

const DEFAULT_STAGES = ROADMAP_PRESETS.devops.stages;

function getPresetStages(presetId) {
  const p = ROADMAP_PRESETS[presetId] || ROADMAP_PRESETS.devops;
  return p.stages;
}

function parsePresetJson(raw) {
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const arr = Array.isArray(obj) ? obj : (obj && Array.isArray(obj.stages) ? obj.stages : null);
  if (!arr || !arr.length) return { ok: false, error: 'JSON must contain a non-empty stages array.' };
  const stages = [];
  for (const s of arr) {
    if (!s || !String(s.name || '').trim()) continue;
    const name = String(s.name).trim();
    const keywords = Array.isArray(s.keywords)
      ? s.keywords.map((k) => String(k || '').trim()).filter(Boolean)
      : [name.toLowerCase()];
    stages.push({
      id: String(s.id || ('custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'))),
      name,
      keywords: keywords.length ? keywords : [name.toLowerCase()],
    });
  }
  return stages.length
    ? { ok: true, stages }
    : { ok: false, error: 'No valid roadmap stages found in JSON.' };
}

function stageMatches(stage, courseName) {
  const n = String(courseName || '').toLowerCase();
  return (stage.keywords || []).some((k) => n.includes(k.toLowerCase()));
}

function courseProgress(items) {
  const list = items || [];
  if (!list.length) return 0;
  return Math.round(list.filter((i) => i.completed).length / list.length * 100);
}

// Returns per-stage: {id, name, courses[], percent, status: done|doing|todo|missing}
function mapCoursesToStages(courses, stages) {
  const list = stages || DEFAULT_STAGES;
  return list.map((st) => {
    const matched = (courses || []).filter((c) => stageMatches(st, c.name));
    const allItems = matched.flatMap((c) => c.items || []);
    const percent = courseProgress(allItems);
    const status = !matched.length ? 'missing' : percent === 100 ? 'done' : percent > 0 ? 'doing' : 'todo';
    return { id: st.id, name: st.name, courses: matched.map((c) => ({ id: c.id, name: c.name, percent: courseProgress(c.items || []) })), percent, status };
  });
}

function nextStep(mapped) {
  const doing = mapped.find((s) => s.status === 'doing');
  if (doing) return doing;
  const todo = mapped.find((s) => s.status === 'todo');
  if (todo) return todo;
  return mapped.find((s) => s.status === 'missing') || null;
}

module.exports = {
  DEFAULT_STAGES,
  ROADMAP_PRESETS,
  getPresetStages,
  parsePresetJson,
  stageMatches,
  mapCoursesToStages,
  nextStep,
};
