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

function modelHistory(all) {
  // A run stopped before anything was written leaves an empty marker message: it is not something the model said.
  const list = all.some((message) => message.interrupted && !String(message.content ?? '').trim()) ? all.filter((message) => !(message.interrupted && !String(message.content ?? '').trim())) : all;
  const at = list.findLastIndex((message) => message.compact);
  if (at < 0) return list;
  return [
    { role: 'user', content: list[at].content, promptText: '' },
    { role: 'assistant', content: 'Understood. I have the summary of our earlier conversation and will continue from it.' },
    ...list.slice(at + 1),
  ];
}


// Estimates how many tokens of the current context window belong to conversation messages (user prompts,
// assistant output tokens, tool calls and tool results), matching Claude Code's /context breakdown:
// fixed prompt/tool overhead stays anchored to the first measured turn on the same provider/model, while
// every turn's real output tokens and tool results count toward Messages instead of inflating System & tools.
function estimateContextMessages(history, used) {
  const active = modelHistory(history);
  let lastIndex = -1;
  for (let i = active.length - 1; i >= 0; i--) {
    if (active[i]?.role === 'assistant' && active[i].usage?.contextTokens) { lastIndex = i; break; }
  }
  if (lastIndex < 0) return 0;
  const totalUsed = Number.isFinite(used) ? used : active[lastIndex].usage.contextTokens;
  const last = active[lastIndex];
  const provider = last.usage.provider ?? last.provider ?? '';
  const model = last.usage.model ?? last.model ?? '';
  const textTokens = (value) => (value ? estimateTokens(typeof value === 'string' ? value : JSON.stringify(value)) : 0);
  const toolLogTokens = (log, includeCalls) => (Array.isArray(log) ? log : []).reduce((sum, entry) => {
    if (!entry) return sum;
    return sum + textTokens(entry.result) + (includeCalls ? textTokens(entry.tool) + textTokens(entry.args) : 0);
  }, 0);
  const messageTokens = (message) => {
    if (!message) return 0;
    if (message.role === 'user') {
      const body = typeof message.promptText === 'string' && message.promptText ? message.promptText : message.content;
      const images = Array.isArray(message.images) ? message.images.length * 1000 : 0;
      return textTokens(body) + toolLogTokens(message.toolLog, true) + images;
    }
    if (message.role === 'assistant') {
      const textEst = textTokens(message.content);
      const outTokens = Number.isFinite(message.usage?.output) && message.usage.output > 0 ? message.usage.output : 0;
      return Math.max(textEst, outTokens) + toolLogTokens(message.toolLog, outTokens === 0);
    }
    return textTokens(message.content);
  };
  // If the CLI compacted internally mid-chat, count from that turn forward.
  let windowStart = 0;
  let prevCtx = 0;
  for (let i = 0; i <= lastIndex; i++) {
    const m = active[i];
    if (m?.role !== 'assistant' || !m.usage?.contextTokens) continue;
    const sameProvider = (m.usage.provider ?? m.provider ?? '') === provider;
    if (m.usage.compacted || (sameProvider && prevCtx > 0 && m.usage.contextTokens < prevCtx * 0.85)) {
      windowStart = i > 0 && active[i - 1]?.role === 'user' ? i - 1 : i;
    }
    if (sameProvider) prevCtx = m.usage.contextTokens;
  }
  let directTotal = 0;
  for (let i = windowStart; i <= lastIndex; i++) directTotal += messageTokens(active[i]);
  let measuredFromBaseline = 0;
  for (let i = windowStart; i < lastIndex; i++) {
    const m = active[i];
    if (m?.role !== 'assistant' || !m.usage?.contextTokens) continue;
    if ((m.usage.provider ?? m.provider ?? '') !== provider) continue;
    if (model && (m.usage.model ?? m.model ?? '') !== model) continue;
    let directUpToFirst = 0;
    for (let j = windowStart; j <= i; j++) directUpToFirst += messageTokens(active[j]);
    const firstCtx = m.usage.contextTokens;
    const baselineOverhead = Math.max(0, firstCtx - Math.min(firstCtx, directUpToFirst));
    measuredFromBaseline = Math.max(0, totalUsed - baselineOverhead);
    break;
  }
  return Math.min(totalUsed, Math.max(directTotal, measuredFromBaseline));
}

// Whether the last measured reply left the context window nearly full.
function contextNearlyFull(history) {
  const last = history.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens);
  if (!last) return false;
  const windowSize = last.usage.contextWindow ?? (typeof knownContextWindow === 'function' ? knownContextWindow(last.usage.provider ?? last.provider, last.usage.model ?? last.model) : null);
  return Boolean(windowSize) && last.usage.contextTokens >= autoCompactLimit(windowSize);
}

if (typeof module !== 'undefined') module.exports = { modelHistory, estimateTokens, estimateContextMessages, contextNearlyFull, autoCompactAt, autoCompactTokens, autoCompactLimit };
