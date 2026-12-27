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
    { role: 'user', content: list[at].content, promptText: '', summary: true },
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
  // Right after a compaction nothing is measured yet: the messages are the summary.
  if (lastIndex < 0) return active[0]?.summary ? Math.min(Number.isFinite(used) ? used : Infinity, estimateTokens(active[0].content)) : 0;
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

// The newest messages word for word, added under a summary: a summary can blur what was just asked or answered.
function latestWords(live) {
  const cut = (text, limit) => (text.length <= limit ? text : text.slice(0, limit) + ' …');
  const asked = live.filter((message) => message.role === 'user' && !message.summary && String(message.content ?? '').trim())
    .slice(-5).map((message) => 'User: ' + cut(String(message.content).trim(), 1500));
  const reply = String(live.findLast((message) => message.role === 'assistant' && String(message.content ?? '').trim())?.content ?? '').trim();
  const answered = asked.length && reply ? ['Your last reply (its end): ' + (reply.length > 3000 ? '… ' + reply.slice(-3000) : reply)] : [];
  const lines = [...asked, ...answered];
  return lines.length ? '\n\nThe latest messages, word for word:\n' + lines.join('\n\n') : '';
}

// The newest window size a reply of this model came with.
function reportedContextWindow(histories, provider, model) {
  let best = null;
  for (const history of histories) {
    for (const { usage, provider: by, model: used } of history) {
      if (usage?.contextWindow && (usage.provider ?? by) === provider && (usage.model ?? used) === model && (!best || (usage.at ?? 0) >= (best.at ?? 0))) best = usage;
    }
  }
  return best?.contextWindow ?? null;
}

// Whether the last measured reply left the context window nearly full.
function contextNearlyFull(history) {
  const last = history.findLast((message) => message.role === 'assistant' && message.usage?.contextTokens);
  if (!last) return false;
  const windowSize = last.usage.contextWindow ?? (typeof knownContextWindow === 'function' ? knownContextWindow(last.usage.provider ?? last.provider, last.usage.model ?? last.model) : null);
  return Boolean(windowSize) && last.usage.contextTokens >= autoCompactLimit(windowSize);
}

// ---------- Carrying on after an interrupted run (the play button): the same assistant message goes on, in place ----------
// The model gets the partial answer (and the results of the tools it already ran) as it is, followed by a hidden request that is
// never shown or stored. When nothing was written or done yet there is nothing to carry on from: the original request just runs again.
const resumePrompt = 'Your previous reply was cut off. Carry on from exactly where it stopped: do not repeat what you already wrote or did (tool results above are still valid); if the last sentence was cut, finish it.';
function resumeRequest(message) {
  const written = String(message?.content ?? '').trim();
  const logged = Array.isArray(message?.toolLog) && message.toolLog.length > 0;
  if (!written && !logged && !message?.trajectory?.steps?.length) return null;
  // An empty reply is left out of the model's history, so the results of its tools ride on the hidden request instead.
  return { role: 'user', content: resumePrompt, ...(!written && logged && { toolLog: message.toolLog }) };
}

// New text joins the old one: a finished sentence or paragraph is followed by a new paragraph, a cut-off one is just carried on.
function joinResumed(old, fresh) {
  const before = String(old ?? '');
  const after = String(fresh ?? '');
  if (!after) return before;
  if (!before.trim()) return after;
  if (/\s$/.test(before) || /^\s/.test(after)) return before + after;
  return /[.!?:;)\]`*_"”]$/.test(before) ? before + '\n\n' + after : before + after;
}

// How long the earlier part of the work took (the clock of the resumed message goes on from there).
function resumedWorkMs(message) {
  const { start, end } = message?.trajectory ?? {};
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return end - start;
  return Number.isFinite(message?.usage?.seconds) ? message.usage.seconds * 1000 : 0;
}

// Usage of the whole message: what the first run used plus what the resumed run used.
function mergeResumedUsage(old, fresh) {
  if (!old || !fresh) return fresh ?? old ?? null;
  const add = (key) => (Number.isFinite(old[key]) && Number.isFinite(fresh[key]) ? old[key] + fresh[key] : fresh[key] ?? null);
  const sub = [...(old.sub ?? []), ...(fresh.sub ?? [])];
  const merged = { ...fresh, input: (old.input ?? 0) + (fresh.input ?? 0), output: (old.output ?? 0) + (fresh.output ?? 0),
    steps: (old.steps ?? 0) + (fresh.steps ?? 0), generationMs: (old.generationMs ?? 0) + (fresh.generationMs ?? 0),
    cached: add('cached'), cacheWrite: add('cacheWrite'), seconds: Math.max(old.seconds ?? 0, fresh.seconds ?? 0), whole: true };
  if (sub.length) merged.sub = sub;
  if (old.partial || fresh.partial) merged.partial = true;
  if (old.compacted && !merged.compacted) merged.compacted = true;
  return merged;
}

// Folds what the resumed run produced (`fresh`, a complete assistant message) into the interrupted message, in place,
// so every reference to that message (the row, the history) stays valid. An `interrupted` mark only survives if the new run was cut short too.
function mergeResumed(old, fresh) {
  const merged = { ...old };
  delete merged.interrupted;
  delete merged.interruptedWhy;
  delete merged.note;
  for (const [key, value] of Object.entries(fresh)) if (value !== undefined) merged[key] = value;
  for (const key of ['generatedImages', 'videos']) if (old[key]?.length) merged[key] = [...old[key], ...(fresh[key] ?? [])];
  if (old.toolLog?.length || fresh.toolLog?.length) merged.toolLog = [...(old.toolLog ?? []), ...(fresh.toolLog ?? [])].slice(-60);
  if (old.trajectory && fresh.trajectory) merged.trajectory = { ...fresh.trajectory, main: [...(old.trajectory.main ?? []), ...(fresh.trajectory.main ?? [])] };
  for (const key of Object.keys(old)) delete old[key];
  return Object.assign(old, merged);
}

if (typeof module !== 'undefined') module.exports = { reportedContextWindow, latestWords, modelHistory, estimateTokens, estimateContextMessages, contextNearlyFull, autoCompactAt, autoCompactTokens, autoCompactLimit, resumeRequest, joinResumed, resumedWorkMs, mergeResumedUsage, mergeResumed };
