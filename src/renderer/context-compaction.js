// Pure helpers for context compaction (shared by the chat UI and the unit tests).
// The whole conversation so far can be replaced, for the model only, by one summary message (`compact: true`).
// Models receive modelHistory(): the newest summary, then everything said after it.
const autoCompactKey = 'relay.autoCompact.v1';
const autoCompactAt = 0.85;
const autoCompactTokens = 400000; // on very large windows, compact at 400k tokens instead of waiting for 85%
const autoCompactAtKey = 'relay.autoCompactAt.v1'; // 'auto' or a number of tokens
// The token count at which Relay compacts: the saved choice, or 400K by default; never later than 85% of the window.
const autoCompactLimit = (windowSize) => {
  const saved = typeof readLocal === 'function' ? readLocal(autoCompactAtKey, 'auto') : 'auto';
  const tokens = Number.isFinite(saved) && saved > 0 ? saved : autoCompactTokens;
  return windowSize ? Math.min(tokens, Math.floor(windowSize * autoCompactAt)) : tokens;
};
const autoCompactOn = () => readLocal(autoCompactKey, true) !== false;
const estimateTokens = (text) => Math.ceil(String(text).length / 3.6);

function modelHistory(list) {
  const at = list.findLastIndex((message) => message.compact);
  if (at < 0) return list;
  return [
    { role: 'user', content: list[at].content, promptText: '' },
    { role: 'assistant', content: 'Understood. I have the summary of our earlier conversation and will continue from it.' },
    ...list.slice(at + 1),
  ];
}


// Whether the last measured reply left the context window nearly full.
function contextNearlyFull(history) {
  const last = history.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens);
  if (!last) return false;
  const windowSize = last.usage.contextWindow ?? (typeof knownContextWindow === 'function' ? knownContextWindow(last.usage.provider ?? last.provider, last.usage.model ?? last.model) : null);
  return Boolean(windowSize) && last.usage.contextTokens >= autoCompactLimit(windowSize);
}

if (typeof module !== 'undefined') module.exports = { modelHistory, estimateTokens, contextNearlyFull, autoCompactAt, autoCompactTokens, autoCompactLimit };
