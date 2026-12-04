// Pure helpers for context compaction (shared by the chat UI and the unit tests).
// The whole conversation so far can be replaced, for the model only, by one summary message (`compact: true`).
// Models receive modelHistory(): the newest summary, then everything said after it.
const autoCompactKey = 'relay.autoCompact.v1';
const autoCompactAt = 0.85;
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
  return Boolean(windowSize) && last.usage.contextTokens / windowSize >= autoCompactAt;
}

if (typeof module !== 'undefined') module.exports = { modelHistory, estimateTokens, contextNearlyFull, autoCompactAt };
