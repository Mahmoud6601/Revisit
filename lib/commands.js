// Commands & code library — pure extraction from note text.
// NEVER runs anything: extraction is text-only, the UI is copy-only.
const PREFIXES = ['kubectl', 'docker', 'terraform', 'git', 'aws', 'jenkins', 'helm', 'ansible', 'npm', 'npx', 'pip', 'pip3', 'python', 'node', 'ssh', 'scp', 'curl', 'chmod', 'systemctl', 'service', 'java', 'mvn', 'gradle', 'az', 'gcloud', 'vault', 'consul', 'vagrant', 'packer'];

function extractCommandsFromText(text, source) {
  const out = [];
  const src = source || {};
  if (!text) return out;
  // 1. Fenced code blocks ``` ... ```
  const blocks = String(text).match(/```[a-zA-Z]*\n([\s\S]*?)```/g) || [];
  for (const b of blocks) {
    const inner = b.replace(/```[a-zA-Z]*\n?/, '').replace(/```$/, '');
    for (const line of inner.split('\n')) {
      const cmd = line.trim().replace(/^\$\s*/, '');
      if (cmd.length >= 3) out.push({ command: cmd, description: '', tags: ['code-block'], sourceCourseId: src.courseId || null, sourceItemId: src.itemId || null });
    }
  }
  const withoutBlocks = String(text).replace(/```[\s\S]*?```/g, '');
  for (const rawLine of withoutBlocks.split('\n')) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('$')) line = line.slice(1).trim();
    const first = line.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (PREFIXES.includes(first) && line.length >= 3) {
      out.push({ command: line, description: '', tags: [first], sourceCourseId: src.courseId || null, sourceItemId: src.itemId || null });
    }
  }
  // Dedupe by command text, keep first.
  const seen = new Set();
  return out.filter((c) => {
    if (seen.has(c.command)) return false;
    seen.add(c.command);
    return true;
  });
}
module.exports = { extractCommandsFromText, PREFIXES };
