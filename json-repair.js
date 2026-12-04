'use strict';
// Resilient JSON parser & repairer for AI design responses (PCB Design, 3D Design, etc.).
// Handles real-world LLM JSON errors without ever dumping raw JSON into chat:
// - Unescaped double quotes inside "say" (e.g. `with "autoroute": true enabled`)
// - Raw literal newlines/tabs/control chars inside JSON strings
// - Invalid backslash escapes (\mu, \Omega, Windows paths)
// - JS comments (//, /* */) and trailing commas
// - Truncated responses (auto-closing unclosed strings/arrays/objects)
// - Independent sub-object rescue ("project", "patch", "scene") when the outer wrapper is broken

(function initRelayJsonRepair(root) {
  const DEFAULT_KEYS = ['project', 'patch', 'scene'];
  const KNOWN_OUTER_KEYS = [
    'project', 'patch', 'scene', 'actions', 'done', 'autoroute', 'noChange', 'title',
    'board', 'rules', 'netClasses', 'components', 'nets', 'tracks', 'vias', 'zones', 'texts', 'footprints', 'symbols',
    'environment', 'background', 'controls', 'materials', 'parts', 'upsertParts', 'removePartIds',
  ];

  function stripThinkAndFences(text) {
    let s = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    // Unwrap a single outer markdown fence if present.
    const wholeFence = /^```(?:json|jsonc|javascript|js)?\s*\r?\n([\s\S]*?)\r?\n?```\s*$/i.exec(s);
    if (wholeFence) s = wholeFence[1].trim();
    else if (/^```(?:json|jsonc)?\s*/i.test(s)) {
      s = s.replace(/^```(?:json|jsonc)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    }
    return s;
  }

  function decodeJsonStringLoose(raw) {
    if (!raw) return '';
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\\' && i + 1 < raw.length) {
        const next = raw[i + 1];
        if (next === 'n') { out += '\n'; i++; }
        else if (next === 'r') { out += '\r'; i++; }
        else if (next === 't') { out += '\t'; i++; }
        else if (next === 'b') { out += '\b'; i++; }
        else if (next === 'f') { out += '\f'; i++; }
        else if (next === '"' || next === '\\' || next === '/') { out += next; i++; }
        else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
          i += 5;
        } else {
          out += next;
          i++;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  function escapeInteriorString(body) {
    let out = '';
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      const code = body.charCodeAt(i);
      if (ch === '\\') {
        const next = body[i + 1];
        if (next === undefined) {
          out += '\\\\';
        } else if (next === '"' || next === '\\' || next === '/' || next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
          out += '\\' + next;
          i++;
        } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(body.slice(i + 2, i + 6))) {
          out += body.slice(i, i + 6);
          i += 5;
        } else {
          out += '\\\\';
        }
      } else if (ch === '"') {
        out += '\\"';
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (code < 0x20) {
        out += '\\u' + code.toString(16).padStart(4, '0');
      } else {
        out += ch;
      }
    }
    return out;
  }

  // Locate the span of the top-level "say" string value, even if it contains unescaped quotes like `"autoroute": true`.
  function findSayValueSpan(text, keys = DEFAULT_KEYS) {
    const startMatch = /"say"\s*:\s*"/.exec(text);
    if (!startMatch) return null;
    const valueStart = startMatch.index + startMatch[0].length;
    const rest = text.slice(valueStart);

    // 1. Prefer an unambiguous payload key delimiter: `", "project": {` / `", "scene": {` / `", "patch": {`.
    const primaryKeys = keys.length ? keys : DEFAULT_KEYS;
    const primaryRe = new RegExp(`"\\s*,\\s*"(?:${primaryKeys.join('|')})"\\s*:\\s*\\{`);
    const primaryMatch = primaryRe.exec(rest);
    if (primaryMatch) {
      return { start: valueStart, end: valueStart + primaryMatch.index, complete: true };
    }

    // 2. Otherwise look for `", "<knownOuterKey>":` (e.g. `", "autoroute":` or `", "noChange":` or `", "title":`).
    const allKeys = [...new Set([...primaryKeys, ...KNOWN_OUTER_KEYS])];
    const outerRe = new RegExp(`"\\s*,\\s*"(?:${allKeys.join('|')})"\\s*:`);
    const outerMatch = outerRe.exec(rest);
    if (outerMatch) {
      return { start: valueStart, end: valueStart + outerMatch.index, complete: true };
    }

    // 3. Otherwise look for the closing `"` immediately before the final `}` of the JSON object.
    const endBraceMatch = /"\s*\}\s*$/.exec(rest);
    if (endBraceMatch) {
      return { start: valueStart, end: valueStart + endBraceMatch.index, complete: true };
    }

    // 4. Streaming / truncated: the "say" string is still open.
    return { start: valueStart, end: text.length, complete: false };
  }

  function repairSayField(text, keys = DEFAULT_KEYS) {
    const span = findSayValueSpan(text, keys);
    if (!span || !span.complete) return text;
    const rawBody = text.slice(span.start, span.end);
    const fixedBody = escapeInteriorString(rawBody);
    if (fixedBody === rawBody) return text;
    return text.slice(0, span.start) + fixedBody + text.slice(span.end);
  }

  // General JSON sanitizer: fixes raw control chars, bad escapes, interior unescaped quotes, comments, trailing commas.
  function sanitizeJson(text) {
    let out = '';
    let inString = false;
    let escaped = false;
    const len = text.length;

    const nextNonWs = (from) => {
      for (let j = from; j < len; j++) {
        const c = text[j];
        if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') return c;
      }
      return '';
    };

    for (let i = 0; i < len; i++) {
      const ch = text[i];
      const code = text.charCodeAt(i);

      if (inString) {
        if (escaped) {
          escaped = false;
          if (ch === '"' || ch === '\\' || ch === '/' || ch === 'b' || ch === 'f' || ch === 'n' || ch === 'r' || ch === 't') {
            out += '\\' + ch;
          } else if (ch === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) {
            out += '\\u' + text.slice(i + 1, i + 5);
            i += 4;
          } else {
            out += '\\\\' + ch;
          }
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          const after = nextNonWs(i + 1);
          // A real closing quote in JSON is always followed by a structural delimiter or EOF.
          if (after === '' || after === ',' || after === '}' || after === ']' || after === ':') {
            inString = false;
            out += '"';
          } else {
            out += '\\"';
          }
          continue;
        }
        if (ch === '\n') { out += '\\n'; continue; }
        if (ch === '\r') { out += '\\r'; continue; }
        if (ch === '\t') { out += '\\t'; continue; }
        if (code < 0x20) { out += '\\u' + code.toString(16).padStart(4, '0'); continue; }
        out += ch;
        continue;
      }

      // Outside string: strip // and /* */ comments.
      if (ch === '/' && text[i + 1] === '/') {
        while (i < len && text[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < len && !(text[i] === '*' && text[i + 1] === '/')) i++;
        i++;
        continue;
      }
      if (ch === '"') {
        inString = true;
        out += '"';
        continue;
      }
      out += ch;
    }

    if (escaped) out += '\\\\';

    // Remove trailing commas before `}` or `]` outside strings.
    let cleaned = '';
    inString = false;
    escaped = false;
    for (let i = 0; i < out.length; i++) {
      const ch = out[i];
      if (inString) {
        cleaned += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; cleaned += ch; continue; }
      if (ch === ',') {
        let j = i + 1;
        while (j < out.length && (out[j] === ' ' || out[j] === '\t' || out[j] === '\r' || out[j] === '\n')) j++;
        if (out[j] === '}' || out[j] === ']') continue;
      }
      cleaned += ch;
    }

    // Fix LLM token-stutter double colons like `"sheet":"Sheet":"Sheet1"` -> `"sheet":"Sheet1"`.
    // Only collapses when a colon-value is immediately followed by another colon and a value.
    cleaned = cleaned.replace(/(:\s*)"(?:[^"\\]|\\.)*"\s*:\s*(?=["{\[\d\-tfn])/g, '$1');

    return cleaned;
  }

  // Attempt to close truncated JSON cleanly (open string, trailing comma/colon, unclosed brackets).
  function closeTruncatedJson(text) {
    let s = text.trimEnd();
    const stack = [];
    let inString = false;
    let escaped = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') stack.push('}');
        else if (ch === '[') stack.push(']');
        else if ((ch === '}' || ch === ']') && stack.length && stack[stack.length - 1] === ch) stack.pop();
      }
    }
    if (inString) {
      if (escaped) s = s.slice(0, -1);
      s += '"';
    }
    // Trim dangling colon/comma or incomplete bare key at the very end.
    s = s.replace(/,\s*$/, '');
    s = s.replace(/:\s*$/, ': null');
    s = s.replace(/,\s*"[^"]*"\s*$/, '');
    if (!stack.length) return s;
    return s + stack.reverse().join('');
  }

  function tryParse(text) {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function hasExpectedShape(obj, keys) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if ('say' in obj || 'noChange' in obj) return true;
    for (const k of keys) if (k in obj) return true;
    return false;
  }

  // Extract a balanced `{...}` starting at `bracePos` (tolerant of sanitized strings).
  function sliceBalancedObject(text, bracePos) {
    if (bracePos < 0 || text[bracePos] !== '{') return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = bracePos; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) return text.slice(bracePos, i + 1);
        }
      }
    }
    // Truncated object: return to end so closeTruncatedJson can try closing it.
    return text.slice(bracePos);
  }

  // Try parsing an object from sanitized text (whole, balanced braces, or truncated).
  function parseCandidateObject(candidate, keys) {
    const trimmed = candidate.trim();
    if (!trimmed) return null;
    const direct = tryParse(trimmed);
    if (direct && hasExpectedShape(direct, keys)) return direct;

    const firstBrace = trimmed.indexOf('{');
    if (firstBrace >= 0) {
      const lastBrace = trimmed.lastIndexOf('}');
      if (lastBrace > firstBrace) {
        const sliced = tryParse(trimmed.slice(firstBrace, lastBrace + 1));
        if (sliced && hasExpectedShape(sliced, keys)) return sliced;
      }
      // Scan balanced objects starting from each `{`.
      for (let start = firstBrace; start >= 0; start = trimmed.indexOf('{', start + 1)) {
        const block = sliceBalancedObject(trimmed, start);
        if (!block) continue;
        const parsed = tryParse(block);
        if (parsed && hasExpectedShape(parsed, keys)) return parsed;
        if (start > firstBrace + 4000) break;
      }
      // Try closing truncated JSON starting from the first `{`.
      const closed = tryParse(closeTruncatedJson(trimmed.slice(firstBrace)));
      if (closed && hasExpectedShape(closed, keys)) return closed;
    }
    return null;
  }

  // Last-resort sub-object rescue: find `"project": { ... }`, `"patch": { ... }`, or `"scene": { ... }` directly.
  function rescueSubObject(text, keys) {
    for (const key of keys) {
      const re = new RegExp(`"${key}"\\s*:\\s*\\{`, 'g');
      let match;
      while ((match = re.exec(text)) !== null) {
        const bracePos = match.index + match[0].length - 1;
        const rawSlice = sliceBalancedObject(text, bracePos);
        if (!rawSlice) continue;
        const sanitized = sanitizeJson(rawSlice);
        const sub = tryParse(sanitized) || tryParse(closeTruncatedJson(sanitized));
        if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
          const result = { say: extractReadableSay(text, keys), [key]: sub, repaired: true };
          // Check for top-level `"autoroute"` outside `"say"` (look after the sub-object or before it).
          const outside = text.slice(bracePos + rawSlice.length) + '\n' + text.slice(0, match.index);
          const arBool = /"autoroute"\s*:\s*(true|false)\b/.exec(outside);
          const arArr = /"autoroute"\s*:\s*(\[[^\]]*\])/.exec(outside);
          if (arArr) {
            try { result.autoroute = JSON.parse(arArr[1]); } catch { /* ignore */ }
          } else if (arBool) {
            result.autoroute = arBool[1] === 'true';
          }
          const titleMatch = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(outside);
          if (titleMatch) result.title = decodeJsonStringLoose(titleMatch[1]);
          return result;
        }
      }
    }
    return null;
  }

  // Rescue individual action objects from `"actions": [ ... ]` when the outer wrapper or one item is malformed.
  function rescueActionsArray(text, keys) {
    if (!keys.includes('actions')) return null;
    const match = /"actions"\s*:\s*\[/.exec(text);
    const startFrom = match ? match.index + match[0].length : 0;
    if (!match && !/"action"\s*:\s*"/.test(text)) return null;
    const actions = [];
    let i = startFrom;
    while (i < text.length) {
      const brace = text.indexOf('{', i);
      if (brace < 0) break;
      const slice = sliceBalancedObject(text, brace);
      if (!slice) break;
      const sanitized = sanitizeJson(slice);
      const item = tryParse(sanitized) || tryParse(closeTruncatedJson(sanitized));
      if (item && typeof item.action === 'string') {
        actions.push(item);
      }
      i = brace + Math.max(1, slice.length);
    }
    if (!actions.length) return null;
    const outside = match ? text.slice(0, match.index) : '';
    const doneMatch = /"done"\s*:\s*(true|false)\b/.exec(outside) || /"done"\s*:\s*(true|false)\b/.exec(text.slice(i));
    return {
      say: extractReadableSay(text, keys),
      actions,
      done: doneMatch ? doneMatch[1] === 'true' : true,
      repaired: true,
    };
  }

  function looksLikeRawDesignJson(text) {
    const trimmed = stripThinkAndFences(text);
    if (!trimmed) return false;
    if (/^\{[\s\S]*?"(?:say|project|patch|scene|actions|action|done|noChange)"\s*:/.test(trimmed)) return true;
    if (/^\{\s*"[a-zA-Z_][\w-]*"\s*:/.test(trimmed) && trimmed.length > 80) return true;
    return false;
  }

  // Extract readable "say" text for live streaming or error fallback. Never returns raw JSON.
  function extractReadableSay(text, keys = DEFAULT_KEYS) {
    const trimmed = stripThinkAndFences(text);
    if (!trimmed) return '';
    if (!trimmed.startsWith('{')) return trimmed;
    const span = findSayValueSpan(trimmed, keys);
    if (!span) return '';
    const rawBody = trimmed.slice(span.start, span.end).replace(/\\$/, '');
    return decodeJsonStringLoose(rawBody).trim();
  }

  function readableStream(text, keys = DEFAULT_KEYS) {
    const trimmed = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!/^(?:```|\{)/.test(trimmed)) return { say: trimmed, building: false };
    return { say: extractReadableSay(trimmed, keys), building: true };
  }

  function parseDesignJson(text, options = {}) {
    const keys = Array.isArray(options.keys) && options.keys.length ? options.keys : DEFAULT_KEYS;
    const raw = String(text ?? '');
    const source = stripThinkAndFences(raw);
    if (!source) return { say: '', noChange: true };

    // Stage 1: Strict fast path (whole or fenced JSON blocks).
    const direct = tryParse(source);
    if (direct && hasExpectedShape(direct, keys)) return direct;

    // Also inspect any fenced code block embedded in prose.
    const fenceRe = /```(?:json|jsonc)?\s*\r?\n([\s\S]*?)```/gi;
    let fenceMatch;
    while ((fenceMatch = fenceRe.exec(raw)) !== null) {
      const candidate = fenceMatch[1].trim();
      const parsed = tryParse(candidate);
      if (parsed && hasExpectedShape(parsed, keys)) return parsed;
    }

    // Stage 2: Repair "say" unescaped quotes + general JSON sanitization.
    const repairedSay = repairSayField(source, keys);
    const parsedAfterSay = parseCandidateObject(repairedSay, keys);
    if (parsedAfterSay) return { ...parsedAfterSay, repaired: true };

    const sanitized = sanitizeJson(repairedSay);
    const parsedAfterSanitize = parseCandidateObject(sanitized, keys);
    if (parsedAfterSanitize) return { ...parsedAfterSanitize, repaired: true };

    // Stage 3: Independent sub-object / actions-array rescue ("project", "patch", "scene", "actions").
    const rescued = rescueSubObject(repairedSay, keys) || rescueSubObject(source, keys)
      || rescueActionsArray(repairedSay, keys) || rescueActionsArray(source, keys);
    if (rescued) return rescued;

    // Stage 4: Check if the reply was clearly an attempted JSON design payload — NEVER dump raw JSON into chat!
    const looksJson = looksLikeRawDesignJson(raw)
      || new RegExp(`"(?:${keys.join('|')})"\\s*:\\s*\\{`).test(source);
    if (looksJson) {
      return {
        say: extractReadableSay(source, keys),
        noChange: true,
        parseFailed: true,
      };
    }

    // Plain conversational reply (not JSON).
    return { say: source, noChange: true };
  }

  // General tolerant JSON object parser (for tool arguments or arbitrary JSON payloads).
  function parseJson(text) {
    const source = stripThinkAndFences(text);
    if (!source) return null;
    const direct = tryParse(source);
    if (direct) return direct;
    const sanitized = sanitizeJson(source);
    const cleaned = tryParse(sanitized);
    if (cleaned) return cleaned;
    const firstBrace = sanitized.indexOf('{');
    if (firstBrace >= 0) {
      const closed = tryParse(closeTruncatedJson(sanitized.slice(firstBrace)));
      if (closed) return closed;
    }
    return null;
  }

  const api = {
    parseDesignJson,
    parseJson,
    extractReadableSay,
    readableStream,
    looksLikeRawDesignJson,
    repairSayField,
    sanitizeJson,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.relayJsonRepair = api;
})(typeof window !== 'undefined' ? window : globalThis);
