// A streamed answer appears word by word, at the pace of the desktop (src/renderer/motion.js): a short answer one word at a
// time, a long one faster, and never far behind the model. The text grows with its words, so what stands under it moves
// down line by line instead of jumping.
import { useEffect, useRef, useState } from 'react';

export const FADE = 380; // one word's fade, ms
const LAG = 700; // the words that wait are spread over this long at most
const TICK = 50;
const paceOf = (words) => Math.max(6, Math.min(45, 45 * Math.sqrt(40 / Math.max(1, words)))); // ms between words
const wordsIn = (text) => String(text ?? '').match(/\S+/g)?.length ?? 0;
export const splitWords = (text) => text.match(/\s*\S+\s*/g) ?? [];

// Gives every token the number of its first word (_w) and returns the number after its last one. Code, tables and rules
// count as one word: they come in as a whole.
export function numberWords(tokens, at = 0) {
  for (const token of tokens ?? []) {
    token._w = at;
    if (token.type === 'list') at = numberWords(token.items, at);
    else if (/^(?:code|table|hr)$/.test(token.type)) at += 1;
    else if (/^(?:space|br|checkbox|image)$/.test(token.type)) continue;
    else if (token.tokens?.length) at = numberWords(token.tokens, at);
    else at += wordsIn(token.text || token.raw);
  }
  return at;
}

// How much of an answer with this many words is on the screen: null when all of it is, otherwise { shown, settled, now, born }:
// the words already there, the ones of them that finished fading, and when each appeared.
export function useWords(text, total, { fromStart, motion }) {
  const state = useRef(null);
  state.current ??= { shown: fromStart ? 0 : total, settled: fromStart ? 0 : total, born: [], text };
  const words = state.current;
  const [, tick] = useState(0);
  // The answer starts over (a progress note gives way to the next text): what comes now is new from its first word.
  if (words.text !== text) {
    if (text.slice(0, 12) !== words.text.slice(0, Math.min(12, text.length)) && words.text.slice(0, 12) !== text.slice(0, Math.min(12, words.text.length))) Object.assign(words, { shown: 0, settled: 0, born: [] });
    words.text = text;
  }
  if (!motion || words.shown > total) Object.assign(words, { shown: total, settled: total });
  const busy = motion && words.settled < total;
  useEffect(() => {
    if (!busy) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const passed = now - last;
      last = now;
      const before = Math.ceil(words.shown);
      words.shown = Math.min(total, words.shown + passed * Math.max(1 / paceOf(total), (total - words.shown) / LAG));
      for (let i = before; i < Math.ceil(words.shown); i++) words.born[i] = now;
      while (words.settled < Math.ceil(words.shown) && now - (words.born[words.settled] ?? 0) >= FADE) words.settled++;
      tick((n) => n + 1);
    }, TICK);
    return () => clearInterval(timer);
  }, [busy, total]);
  return busy ? { shown: Math.ceil(words.shown), settled: words.settled, born: words.born, now: Date.now() } : null;
}
