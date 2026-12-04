// Relay's per-turn instructions to a CLI agent. A resumed session already holds what earlier turns sent, and every
// copy stays in its context and is read again at each step, so only new or changed blocks go out.
const { createHash } = require('node:crypto');

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const blocksOf = (note) => (Array.isArray(note) ? note : [note]).filter(Boolean).map(String);

// `sent`: the hashes of the previous turn's blocks, or nothing for a new (or compacted) session.
function prepareNote(note, sent) {
  const blocks = blocksOf(note);
  const known = new Set(sent ?? []);
  return { text: blocks.filter((block) => !known.has(hash(block))).join('\n\n'), full: blocks.join('\n\n'), hashes: blocks.map(hash) };
}

module.exports = { prepareNote };
