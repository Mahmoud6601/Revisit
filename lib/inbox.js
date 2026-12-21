// Mobile Capture inbox parsing — pure, unit-tested.
// The inbox is a plain text file in the user's backup folder (e.g. Google
// Drive). On the phone he adds one item per line in the Drive app:
//   term: ArgoCD
//   https://www.youtube.com/watch?v=...   (a bare URL -> Watch Later)
//   note: Jenkins pipelines run in stages
//   a plain line with no prefix -> treated as a term
// No server, no new account — Drive sync does the transport.
function parseInboxLines(text) {
  const items = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const low = line.toLowerCase();
    if (/^https?:\/\//.test(line)) {
      items.push({ kind: 'link', text: line, title: line });
    } else if (low.startsWith('term:')) {
      const name = line.slice(5).trim();
      if (name) items.push({ kind: 'term', text: name, title: name });
    } else if (low.startsWith('link:')) {
      const url = line.slice(5).trim();
      if (url) items.push({ kind: 'link', text: url, title: url });
    } else if (low.startsWith('note:')) {
      const note = line.slice(5).trim();
      if (note) items.push({ kind: 'note', text: note, title: note });
    } else {
      items.push({ kind: 'term', text: line, title: line });
    }
  }
  return items;
}
module.exports = { parseInboxLines };
