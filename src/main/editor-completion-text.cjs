// Convert a provider's response into a text insertion at the cursor.
function insertionText(value, before, after) {
  if (typeof value !== 'string') return '';
  const newline = /\r\n?/g;
  let text = value.replace(newline, '\n').slice(0, 4000);
  const fence = /^\s*\x60{3}[^\n]*\n([\s\S]*?)\n\x60{3}\s*$/.exec(text);
  if (fence) text = fence[1];

  const typedLine = before.replace(newline, '\n').split('\n').at(-1);
  const line = typedLine.trimStart();
  const token = /[\p{L}\p{N}_$]+$/u.exec(line)?.[0];
  // Chat models may return a completed line or token instead of its insertion.
  if (line.length >= 2 && text.startsWith(typedLine)) text = text.slice(typedLine.length);
  else if (line.length >= 2 && text.startsWith(line)) text = text.slice(line.length);
  else if (token && text === token) return '';
  else if (token?.length >= 2 && text.startsWith(token)) {
    text = text.slice(token.length);
  }

  const remaining = after.split(/\r?\n/, 1)[0];
  if (remaining) {
    // Monaco inserts in the middle of a line using a single-line range.
    text = text.split('\n', 1)[0];
    if (remaining.trim() && text.endsWith(remaining)) text = text.slice(0, -remaining.length);
  }
  const lines = [];
  let lastCode = '';
  for (const line of text.split('\n').slice(0, 8)) {
    const code = line.trim();
    if (code && code === lastCode) break;
    if (code) lastCode = code;
    lines.push(line);
  }
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  return lines.join('\n');
}

module.exports = { insertionText };

