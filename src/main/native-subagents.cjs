const { randomUUID } = require('node:crypto');

const terminal = new Set(['completed', 'failed', 'cancelled']);
const states = {
  pending: 'queued', pendingInit: 'queued', in_progress: 'running', inProgress: 'running',
  running: 'running', completed: 'completed', success: 'completed', failed: 'failed',
  errored: 'failed', error: 'failed', interrupted: 'cancelled', shutdown: 'cancelled',
  stopped: 'cancelled', canceled: 'cancelled', cancelled: 'cancelled',
};
const text = (value) => typeof value === 'string' ? value : Array.isArray(value)
  ? value.map(part => part?.text ?? part?.content?.text ?? '').join('\n') : '';

function nativeSubagents(provider, report) {
  const agents = new Map();
  const aliases = new Map();
  const keyOf = (key) => aliases.get(key) ?? key;
  function update(key, { status, title, brief, model, effort, findings, activity, note } = {}) {
    if (typeof key !== 'string' || !key) return;
    key = keyOf(key);
    let agent = agents.get(key);
    if (!agent) {
      agent = { id: randomUUID(), provider, native: true, title: 'Subagent', status: 'running', startedAt: Date.now(), log: [], steps: 0 };
      agents.set(key, agent);
    } else if (terminal.has(agent.status) && status && status !== agent.status) return;
    if (title) agent.title = String(title).trim().slice(0, 100) || agent.title;
    if (brief) agent.brief = String(brief).slice(0, 4000);
    if (model) agent.model = String(model).slice(0, 150);
    if (effort) agent.effort = effort;
    if (findings) agent.findings = text(findings).slice(0, 16000);
    if (note) agent.note = note;
    if (activity && agent.activity !== activity) {
      agent.activity = activity;
      agent.steps++;
      agent.log = [...agent.log.slice(-39), { at: Date.now(), activity }];
    }
    if (status) agent.status = status;
    if (terminal.has(agent.status)) agent.finishedAt ??= Date.now();
    report({ subagent: { ...agent } });
  }
  const has = (key) => agents.has(keyOf(key));

  function toolEvent(event, label) {
    const parent = event.parent_tool_use_id;
    const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
    if (event.type === 'assistant' && parent) {
      if (!has(parent)) return;
      for (const block of blocks) {
        if (block.type !== 'tool_use') continue;
        const input = block.input ?? {};
        const target = input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.skill ?? input.command ?? '';
        update(parent, { activity: label(block.name, String(target).slice(0, 100)) });
      }
    } else if (event.type === 'assistant') {
      const spawnNames = provider === 'xai' ? ['spawn_subagent', 'Task', 'task'] : ['Agent', 'Task'];
      for (const block of blocks) {
        if (block.type !== 'tool_use' || !spawnNames.includes(block.name)) continue;
        const input = block.input ?? {};
        const brief = input.prompt ?? input.task;
        update(block.id, { title: input.description ?? input.name ?? input.subagent_type, brief, model: input.model, activity: 'Starting assignment' });
        if (input.run_in_background === true) background.add(keyOf(block.id));
      }
    } else if (event.type === 'user' && !parent) {
      const result = event.tool_use_result;
      for (const block of blocks) {
        const key = block.tool_use_id;
        if (block.type !== 'tool_result' || !has(key)) continue;
        const output = text(block.content);
        const details = blocks.length === 1 && result && typeof result === 'object' ? result : {};
        let payload;
        try { payload = JSON.parse(output); } catch { /* ordinary text result */ }
        const taskId = details.taskId ?? details.agentId ?? payload?.subagent_id ?? payload?.task_id ?? /\b(?:agentId|subagent_id|task_id):\s*([\w-]+)/i.exec(output)?.[1];
        if (typeof taskId === 'string') aliases.set(taskId, keyOf(key));
        if (!block.is_error && (background.has(keyOf(key)) || details.isAsync === true || details.status === 'async_launched' || (provider === 'xai' && taskId))) continue;
        update(key, { status: block.is_error ? 'failed' : 'completed', findings: output, activity: block.is_error ? 'Assignment failed' : 'Finished assignment' });
      }
    } else if ((event.type === 'system' && ['task_started', 'task_notification'].includes(event.subtype)) || ['task_notification', 'agent_notification'].includes(event.type)) {
      const key = event.tool_use_id ?? event.task_id ?? event.subagent_id;
      if (!has(key)) return;
      if (event.tool_use_id && event.task_id) aliases.set(event.task_id, keyOf(key));
      if (event.subtype === 'task_started') background.add(keyOf(key));
      update(key, { status: states[event.status], title: event.description, findings: event.summary, model: event.model });
    }
  }
  const background = new Set();

  function codexItem(item, ended) {
    if (item?.type === 'subAgentActivity' || item?.type === 'sub_agent_activity') {
      const status = { started: 'running', completed: 'completed', interrupted: 'cancelled' }[item.kind];
      update(item.agentThreadId ?? item.agent_thread_id, { status, title: item.agentPath ?? item.agent_path, model: item.model, effort: item.reasoningEffort ?? item.reasoning_effort });
      return;
    }
    if (!['collabAgentToolCall', 'collab_agent_tool_call'].includes(item?.type)) return;
    const receivers = item.receiverThreadIds ?? item.receiver_thread_ids ?? [];
    const spawning = item.tool === 'spawnAgent' || item.tool === 'spawn_agent';
    const reported = item.agentsStates ?? item.agents_states ?? {};
    for (const key of new Set([...receivers, ...Object.keys(reported)])) {
      const state = reported[key];
      if (!spawning && !has(key) && !state) continue;
      const status = states[state?.status];
      update(key, { status, ...(spawning && { brief: item.prompt, model: item.model, effort: item.reasoningEffort ?? item.reasoning_effort }),
        findings: terminal.has(status) ? state?.message : undefined, activity: spawning ? 'Starting assignment' : undefined });
    }
    if (spawning && ended && item.status === 'failed' && !receivers.length) update(item.id, { status: 'failed', brief: item.prompt, activity: 'Assignment failed' });
  }

  function antigravityCall(id, call) {
    if (!/^invoke[_ -]subagent\b/i.test(call.name || call.title || '')) return;
    const input = call.rawInput ?? {};
    update(id, { title: input.description ?? input.name, brief: input.prompt ?? input.task,
      model: call.rawOutput?.model ?? input.model, status: states[call.status],
      findings: text(call.content) || text(call.rawOutput?.output ?? call.rawOutput?.result ?? call.rawOutput) });
  }
  function finish(aborted) {
    for (const [key, agent] of agents) {
      if (!terminal.has(agent.status)) update(key, aborted
        ? { status: 'cancelled', activity: 'Stopped with the parent turn' }
        : { status: 'failed', activity: 'Status unavailable', note: 'The harness ended the turn before reporting this subagent’s result.' });
    }
  }
  return { toolEvent, codexItem, antigravityCall, finish };
}

module.exports = { nativeSubagents };
