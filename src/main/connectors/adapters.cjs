'use strict';

// Provider-agnostic ToolSpec sanitization and adapters for Anthropic,
// OpenAI / OpenAI-compatible (including DeepSeek, OpenRouter, Groq, Mistral),
// and Google Gemini.

const crypto = require('crypto');

const MAX_TOOL_NAME_LEN = 64;

function sanitizeSegment(str) {
  return String(str || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Sanitize every tool name to `[a-zA-Z0-9_-]`, max 64 chars, prefixed with
 * `<connectorId>__<toolName>` so it is valid for Anthropic, OpenAI, DeepSeek,
 * and Google Gemini alike.
 */
function sanitizeToolName(connectorId, rawToolName) {
  const cPart = sanitizeSegment(connectorId) || 'conn';
  const tPart = sanitizeSegment(rawToolName) || 'tool';
  let combined = `${cPart}__${tPart}`;
  if (!/^[a-zA-Z_]/.test(combined)) {
    combined = `c_${combined}`;
  }
  if (combined.length <= MAX_TOOL_NAME_LEN) {
    return combined;
  }
  const hash = crypto
    .createHash('sha256')
    .update(`${connectorId}::${rawToolName}`)
    .digest('hex')
    .slice(0, 8);
  const maxPrefix = MAX_TOOL_NAME_LEN - hash.length - 1;
  return `${combined.slice(0, maxPrefix)}_${hash}`;
}

/**
 * Build a deduplicated, sanitized ToolSpec list + reverse lookup table from
 * `{ connectorId, tools: ToolSpec[] }[]`.
 */
function buildToolRegistry(connectorToolLists) {
  const specs = [];
  const bySanitizedName = new Map();

  for (const group of (connectorToolLists || [])) {
    if (!group || !group.connectorId || !Array.isArray(group.tools)) continue;
    for (const raw of group.tools) {
      if (!raw || !raw.name) continue;
      let name = sanitizeToolName(group.connectorId, raw.name);
      if (bySanitizedName.has(name)) {
        let suffix = 2;
        while (bySanitizedName.has(`${name.slice(0, MAX_TOOL_NAME_LEN - 4)}_${suffix}`)) {
          suffix++;
        }
        name = `${name.slice(0, MAX_TOOL_NAME_LEN - 4)}_${suffix}`;
      }
      const spec = {
        name,
        description: raw.description || `${group.connectorName || group.connectorId}: ${raw.name}`,
        jsonSchema: normalizeJsonSchema(raw.jsonSchema || raw.inputSchema),
        connectorId: group.connectorId,
        connectorName: group.connectorName || group.connectorId,
        originalName: raw.name,
        annotations: raw.annotations ? { ...raw.annotations } : undefined,
      };
      specs.push(spec);
      bySanitizedName.set(name, spec);
    }
  }
  return { specs, bySanitizedName };
}

function normalizeJsonSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object', properties: {} };
  }
  if (!schema.type && schema.properties) {
    return { type: 'object', ...schema };
  }
  return schema;
}

const GEMINI_ALLOWED_FORMATS = new Set(['enum', 'date-time', 'float', 'double', 'int32', 'int64']);

function resolveLocalRef(ref, defs) {
  if (typeof ref !== 'string' || !defs) return null;
  const match = ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/);
  if (!match) return null;
  return defs[match[1]] || null;
}

/**
 * Sanitize an arbitrary JSON Schema to the subset accepted by Gemini's
 * FunctionDeclaration parameters schema.
 */
function sanitizeSchemaForGemini(schema, rootDefs, depth = 0) {
  if (depth > 12) return { type: 'string' };
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object', properties: {} };
  }
  const defs = rootDefs || schema.$defs || schema.definitions || null;

  if (schema.$ref) {
    const resolved = resolveLocalRef(schema.$ref, defs);
    if (resolved) return sanitizeSchemaForGemini(resolved, defs, depth + 1);
    return { type: 'object', properties: {} };
  }

  // Handle allOf by merging objects
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const merged = { type: 'object', properties: {}, required: [] };
    for (const part of schema.allOf) {
      const sub = sanitizeSchemaForGemini(part, defs, depth + 1);
      if (sub.properties) Object.assign(merged.properties, sub.properties);
      if (Array.isArray(sub.required)) merged.required.push(...sub.required);
      if (sub.description && !merged.description) merged.description = sub.description;
    }
    if (merged.required.length === 0) delete merged.required;
    else merged.required = [...new Set(merged.required)];
    return merged;
  }

  // Handle anyOf / oneOf
  const union = Array.isArray(schema.anyOf) ? schema.anyOf : (Array.isArray(schema.oneOf) ? schema.oneOf : null);
  if (union && union.length > 0) {
    const hasNull = union.some((b) => b && b.type === 'null');
    const nonNull = union.filter((b) => b && b.type !== 'null');
    const chosen = nonNull[0] || { type: 'string' };
    const out = sanitizeSchemaForGemini(chosen, defs, depth + 1);
    if (schema.description && !out.description) out.description = schema.description;
    if (hasNull) out.nullable = true;
    return out;
  }

  const out = {};
  let type = schema.type;
  if (Array.isArray(type)) {
    const nonNull = type.filter((t) => t !== 'null');
    if (type.includes('null')) out.nullable = true;
    type = nonNull[0] || 'string';
  }
  if (!type) {
    if (schema.properties) type = 'object';
    else if (schema.items) type = 'array';
    else if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
      type = typeof schema.const === 'number' ? 'number' : (typeof schema.const === 'boolean' ? 'boolean' : 'string');
    } else if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      type = 'string';
    } else {
      type = 'string';
    }
  }
  if (!['string', 'number', 'integer', 'boolean', 'array', 'object'].includes(type)) {
    type = 'string';
  }
  out.type = type;

  if (typeof schema.description === 'string' && schema.description.trim()) {
    out.description = schema.description;
  }
  if (schema.nullable === true) {
    out.nullable = true;
  }
  if (typeof schema.format === 'string' && GEMINI_ALLOWED_FORMATS.has(schema.format)) {
    out.format = schema.format;
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    out.enum = [String(schema.const)];
    out.type = 'string';
  } else if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.enum.map((v) => String(v));
    out.type = 'string';
  }

  if (type === 'number' || type === 'integer') {
    if (typeof schema.minimum === 'number') out.minimum = schema.minimum;
    if (typeof schema.maximum === 'number') out.maximum = schema.maximum;
  }

  if (type === 'array') {
    out.items = schema.items
      ? sanitizeSchemaForGemini(Array.isArray(schema.items) ? schema.items[0] : schema.items, defs, depth + 1)
      : { type: 'string' };
    if (typeof schema.minItems === 'number') out.minItems = schema.minItems;
    if (typeof schema.maxItems === 'number') out.maxItems = schema.maxItems;
  }

  if (type === 'object') {
    const props = {};
    if (schema.properties && typeof schema.properties === 'object') {
      for (const [key, val] of Object.entries(schema.properties)) {
        props[key] = sanitizeSchemaForGemini(val, defs, depth + 1);
      }
    }
    out.properties = props;
    if (Array.isArray(schema.required)) {
      const validReq = schema.required.filter((r) => typeof r === 'string' && Object.prototype.hasOwnProperty.call(props, r));
      if (validReq.length > 0) out.required = [...new Set(validReq)];
    }
  }

  return out;
}

function safeParseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { value: parsed };
  } catch {
    return { _rawArguments: raw };
  }
}

// --- Anthropic adapter ---
const anthropicAdapter = {
  id: 'anthropic',
  toProviderTools(toolSpecs) {
    return (toolSpecs || []).map((spec) => ({
      name: spec.name,
      description: spec.description || '',
      input_schema: normalizeJsonSchema(spec.jsonSchema),
    }));
  },
  parseToolCalls(response) {
    const blocks = Array.isArray(response?.content) ? response.content : [];
    const calls = [];
    const textParts = [];
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_use') {
        calls.push({
          id: String(block.id || `anth_${calls.length + 1}`),
          name: String(block.name || ''),
          arguments: safeParseArgs(block.input),
        });
      } else if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      }
    }
    return {
      calls,
      text: textParts.join(''),
      stopReason: response?.stop_reason || (calls.length > 0 ? 'tool_use' : 'end_turn'),
    };
  },
  toToolResultMessages(results) {
    return [{
      role: 'user',
      content: (results || []).map((r) => ({
        type: 'tool_result',
        tool_use_id: r.id,
        content: String(r.content ?? ''),
        ...(r.isError ? { is_error: true } : {}),
      })),
    }];
  },
  isToolCallStop(response) {
    if (response?.stop_reason === 'tool_use') return true;
    return this.parseToolCalls(response).calls.length > 0;
  },
};

// --- OpenAI & OpenAI-compatible adapter (OpenAI, DeepSeek, OpenRouter, Groq, Mistral, Ollama) ---
const openaiAdapter = {
  id: 'openai',
  toProviderTools(toolSpecs) {
    return (toolSpecs || []).map((spec) => ({
      type: 'function',
      function: {
        name: spec.name,
        description: spec.description || '',
        parameters: normalizeJsonSchema(spec.jsonSchema),
      },
    }));
  },
  parseToolCalls(response) {
    const choice = Array.isArray(response?.choices) ? response.choices[0] : null;
    const msg = choice?.message || response?.message || response || {};
    const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const calls = rawCalls
      .filter((tc) => tc && (tc.function || tc.name))
      .map((tc, i) => ({
        id: String(tc.id || `call_${i + 1}`),
        name: String(tc.function?.name || tc.name || ''),
        arguments: safeParseArgs(tc.function ? tc.function.arguments : tc.arguments),
      }));
    const text = typeof msg.content === 'string' ? msg.content : '';
    const stopReason = choice?.finish_reason || response?.finish_reason || (calls.length > 0 ? 'tool_calls' : 'stop');
    return { calls, text, stopReason };
  },
  toToolResultMessages(results) {
    return (results || []).map((r) => ({
      role: 'tool',
      tool_call_id: r.id,
      name: r.name,
      content: String(r.content ?? ''),
    }));
  },
  isToolCallStop(response) {
    const choice = Array.isArray(response?.choices) ? response.choices[0] : null;
    if (choice?.finish_reason === 'tool_calls') return true;
    return this.parseToolCalls(response).calls.length > 0;
  },
};

// --- Google Gemini adapter ---
const geminiAdapter = {
  id: 'gemini',
  toProviderTools(toolSpecs) {
    if (!Array.isArray(toolSpecs) || toolSpecs.length === 0) return [];
    return [{
      functionDeclarations: toolSpecs.map((spec) => ({
        name: spec.name,
        description: spec.description || '',
        parameters: sanitizeSchemaForGemini(normalizeJsonSchema(spec.jsonSchema)),
      })),
    }];
  },
  parseToolCalls(response) {
    const candidate = Array.isArray(response?.candidates) ? response.candidates[0] : null;
    const parts = Array.isArray(candidate?.content?.parts)
      ? candidate.content.parts
      : (Array.isArray(response?.parts) ? response.parts : []);
    const calls = [];
    const textParts = [];
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      if (part.functionCall && part.functionCall.name) {
        calls.push({
          id: String(part.functionCall.id || `gemini_call_${calls.length + 1}`),
          name: String(part.functionCall.name),
          arguments: safeParseArgs(part.functionCall.args),
        });
      } else if (typeof part.text === 'string') {
        textParts.push(part.text);
      }
    }
    return {
      calls,
      text: textParts.join(''),
      stopReason: candidate?.finishReason || (calls.length > 0 ? 'TOOL_CALL' : 'STOP'),
    };
  },
  toToolResultMessages(results) {
    return [{
      role: 'user',
      parts: (results || []).map((r) => ({
        functionResponse: {
          name: r.name,
          ...(r.id ? { id: r.id } : {}),
          response: r.isError
            ? { error: String(r.content ?? '') }
            : { result: String(r.content ?? '') },
        },
      })),
    }];
  },
  isToolCallStop(response) {
    return this.parseToolCalls(response).calls.length > 0;
  },
};

function getAdapter(provider) {
  const key = String(provider || '').toLowerCase().trim();
  if (key === 'anthropic' || key === 'claude') return anthropicAdapter;
  if (key === 'google' || key === 'gemini') return geminiAdapter;
  return openaiAdapter;
}

const NO_TOOL_MODEL_PATTERNS = [
  /^o1-preview/i,
  /^o1-mini/i,
  /^text-embedding/i,
  /^embedding/i,
  /^dall-e/i,
  /^whisper/i,
  /^tts-/i,
  /^imagen/i,
  /^veo/i,
  /^omni-moderation/i,
  /^rerank/i,
  /^gpt-image/i,
];

function supportsToolCalling(provider, model, capabilities = null) {
  if (capabilities && typeof capabilities.tools === 'boolean') {
    return capabilities.tools
      ? { supported: true }
      : { supported: false, reason: `Model "${model || provider}" does not support tool calling.` };
  }
  const m = String(model || '').trim();
  for (const re of NO_TOOL_MODEL_PATTERNS) {
    if (re.test(m)) {
      return { supported: false, reason: `Model "${m}" does not support tool calling.` };
    }
  }
  return { supported: true };
}

module.exports = {
  MAX_TOOL_NAME_LEN,
  sanitizeToolName,
  buildToolRegistry,
  sanitizeSchemaForGemini,
  anthropicAdapter,
  openaiAdapter,
  geminiAdapter,
  getAdapter,
  supportsToolCalling,
};
