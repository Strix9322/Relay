'use strict';

// Provider-agnostic tool execution loop. Works identically with Anthropic,
// OpenAI/DeepSeek/OpenAI-compatible, and Gemini adapters, enforcing max
// iterations, per-call timeouts, permission checks, untrusted output isolation,
// and metadata-only activity logging.

const { getAdapter, supportsToolCalling } = require('./adapters.cjs');
const { classifyToolAction, wrapUntrustedToolOutput, sanitizeErrorMessage } = require('./permissions.cjs');

const DEFAULT_MAX_ITERATIONS = 8;
const DEFAULT_TOOL_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RESULT_CHARS = 16000;

function defaultBuildAssistantMessage(adapterId, response, parsed) {
  if (adapterId === 'anthropic') {
    return { role: 'assistant', content: Array.isArray(response?.content) ? response.content : [{ type: 'text', text: parsed.text || '' }] };
  }
  if (adapterId === 'gemini') {
    const parts = response?.candidates?.[0]?.content?.parts || response?.parts || [{ text: parsed.text || '' }];
    return { role: 'model', parts };
  }
  // OpenAI / OpenAI-compatible
  const msg = response?.choices?.[0]?.message || response?.message;
  if (msg && typeof msg === 'object') return msg;
  return {
    role: 'assistant',
    content: parsed.text || null,
    tool_calls: parsed.calls.map((c) => ({
      id: c.id,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) },
    })),
  };
}

function withTimeout(promise, timeoutMs, label, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new Error(`${label} aborted`));
      return;
    }
    const timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      reject(err);
    }, timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error(`${label} aborted`));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    Promise.resolve(promise).then(
      (val) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function runConnectorToolLoop(options) {
  const {
    provider = 'openai',
    model = '',
    capabilities = null,
    messages = [],
    toolSpecs = [],
    callModel,
    executeTool,
    confirmAction = null,
    onActivity = null,
    buildAssistantMessage = null,
    maxIterations = DEFAULT_MAX_ITERATIONS,
    toolTimeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
    maxResultChars = DEFAULT_MAX_RESULT_CHARS,
    signal = null,
  } = options || {};

  if (typeof callModel !== 'function') {
    throw new Error('runConnectorToolLoop requires a callModel function');
  }

  const adapter = options.adapter || getAdapter(provider);
  const history = Array.isArray(messages) ? [...messages] : [];
  const specsByName = new Map();
  for (const spec of (toolSpecs || [])) {
    if (spec && spec.name) specsByName.set(spec.name, spec);
  }

  // Check tool-calling capability before sending tools.
  const capCheck = supportsToolCalling(provider, model, capabilities);
  if (!capCheck.supported && specsByName.size > 0) {
    const notice = `${capCheck.reason || `Model "${model}" does not support tool calling.`} Connectors were not sent for this turn.`;
    const response = await callModel({ messages: history, tools: [], iteration: 1, signal });
    const parsed = adapter.parseToolCalls(response);
    return {
      text: parsed.text || '',
      response,
      messages: history,
      iterations: 1,
      toolCalls: [],
      stoppedByMaxIterations: false,
      unsupportedTools: true,
      notice,
    };
  }

  const providerTools = specsByName.size > 0 ? adapter.toProviderTools([...specsByName.values()]) : [];
  const recordedCalls = [];
  let lastText = '';
  let lastResponse = null;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    if (signal && signal.aborted) {
      throw new Error('Connector tool loop aborted');
    }

    const response = await callModel({
      messages: history,
      tools: providerTools,
      iteration,
      signal,
    });
    lastResponse = response;
    const parsed = adapter.parseToolCalls(response);
    if (parsed.text) lastText = parsed.text;

    if (!adapter.isToolCallStop(response) || parsed.calls.length === 0) {
      return {
        text: parsed.text || lastText,
        response,
        messages: history,
        iterations: iteration,
        toolCalls: recordedCalls,
        stoppedByMaxIterations: false,
        unsupportedTools: false,
        notice: null,
      };
    }

    const assistantMsg = typeof buildAssistantMessage === 'function'
      ? buildAssistantMessage(response, parsed)
      : defaultBuildAssistantMessage(adapter.id, response, parsed);
    history.push(assistantMsg);

    const results = [];
    for (const call of parsed.calls) {
      const started = Date.now();
      const spec = specsByName.get(call.name);

      if (!spec) {
        const errMsg = `Unknown connector tool: ${call.name}`;
        results.push({ id: call.id, name: call.name, content: errMsg, isError: true });
        recordedCalls.push({ ...call, status: 'error', durationMs: 0, error: errMsg });
        if (onActivity) {
          onActivity({
            provider,
            model,
            connectorId: 'unknown',
            connectorName: 'Unknown',
            tool: call.name,
            durationMs: 0,
            status: 'error',
            error: errMsg,
          });
        }
        continue;
      }

      const classification = classifyToolAction(spec);
      if (classification.risk === 'confirm') {
        if (typeof confirmAction !== 'function') {
          const msg = `Action "${spec.originalName || spec.name}" requires user confirmation.`;
          results.push({ id: call.id, name: call.name, content: msg, isError: true });
          recordedCalls.push({ ...call, connectorId: spec.connectorId, status: 'needs_confirmation', durationMs: 0 });
          if (onActivity) {
            onActivity({
              provider,
              model,
              connectorId: spec.connectorId || 'unknown',
              connectorName: spec.connectorName || spec.connectorId || 'unknown',
              tool: spec.originalName || spec.name,
              durationMs: 0,
              status: 'needs_confirmation',
              error: classification.reason,
            });
          }
          continue;
        }
        const allowed = await confirmAction({ spec, args: call.arguments, classification });
        if (!allowed) {
          const durationMs = Date.now() - started;
          const msg = `User denied connector tool "${spec.originalName || spec.name}".`;
          results.push({ id: call.id, name: call.name, content: msg, isError: true });
          recordedCalls.push({ ...call, connectorId: spec.connectorId, status: 'denied', durationMs });
          if (onActivity) {
            onActivity({
              provider,
              model,
              connectorId: spec.connectorId || 'unknown',
              connectorName: spec.connectorName || spec.connectorId || 'unknown',
              tool: spec.originalName || spec.name,
              durationMs,
              status: 'denied',
            });
          }
          continue;
        }
      }

      try {
        const execRaw = await withTimeout(
          executeTool(spec, call.arguments || {}, { timeoutMs: toolTimeoutMs, signal }),
          toolTimeoutMs,
          `Tool "${spec.originalName || spec.name}"`,
          signal
        );
        const durationMs = Date.now() - started;
        const isError = Boolean(execRaw && typeof execRaw === 'object' && execRaw.isError);
        const rawText = execRaw && typeof execRaw === 'object' && Object.prototype.hasOwnProperty.call(execRaw, 'content')
          ? execRaw.content
          : execRaw;

        const wrapped = wrapUntrustedToolOutput(rawText, {
          connectorId: spec.connectorId || 'connector',
          toolName: spec.originalName || spec.name,
          maxChars: maxResultChars,
        });
        results.push({ id: call.id, name: call.name, content: wrapped, isError });
        recordedCalls.push({ ...call, connectorId: spec.connectorId, status: isError ? 'error' : 'ok', durationMs });
        if (onActivity) {
          onActivity({
            provider,
            model,
            connectorId: spec.connectorId || 'unknown',
            connectorName: spec.connectorName || spec.connectorId || 'unknown',
            tool: spec.originalName || spec.name,
            durationMs,
            status: isError ? 'error' : 'ok',
            ...(isError ? { error: sanitizeErrorMessage(String(rawText || 'Tool returned error'), 180) } : {}),
          });
        }
      } catch (err) {
        const durationMs = Date.now() - started;
        const safeErr = sanitizeErrorMessage(err);
        results.push({ id: call.id, name: call.name, content: `Tool error: ${safeErr}`, isError: true });
        recordedCalls.push({ ...call, connectorId: spec.connectorId, status: 'error', durationMs, error: safeErr });
        if (onActivity) {
          onActivity({
            provider,
            model,
            connectorId: spec.connectorId || 'unknown',
            connectorName: spec.connectorName || spec.connectorId || 'unknown',
            tool: spec.originalName || spec.name,
            durationMs,
            status: 'error',
            error: safeErr,
          });
        }
      }
    }

    const toolMsgs = adapter.toToolResultMessages(results);
    history.push(...toolMsgs);
  }

  return {
    text: lastText,
    response: lastResponse,
    messages: history,
    iterations: maxIterations,
    toolCalls: recordedCalls,
    stoppedByMaxIterations: true,
    unsupportedTools: false,
    notice: `Stopped after reaching the maximum of ${maxIterations} tool iterations.`,
  };
}

module.exports = {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_TOOL_TIMEOUT_MS,
  DEFAULT_MAX_RESULT_CHARS,
  runConnectorToolLoop,
};
