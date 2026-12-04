'use strict';
// The task card in the chat is only as good as the model keeps it. Every agent gets the same rule, with its own tool, and
// is reminded when the list stands still. For Claude Code this file also runs as a PostToolUse hook: the hook input comes
// on stdin, and the reminder goes back to the model beside the tool result.
const fs = require('node:fs');

const taskRule = (tool) => 'Task list: when a request needs two or more steps or any connector, call ' + tool + ' first with short steps in the user\'s language. The user watches this list while you work: as soon as a step ends, call ' + tool + ' again to tick it off and mark the next one in progress, before that next step\'s first tool call. Never finish several steps and update them all at once. Mark all finished steps before your final answer. A plain answer without tools needs no list.';

// The list left open by earlier replies, as the page keeps it.
function openList(value) {
  const list = (Array.isArray(value) ? value : []).slice(0, 30).map((item) => ({ content: String(item?.content ?? '').trim().slice(0, 160),
    status: ['in_progress', 'completed'].includes(item?.status) ? item.status : 'pending' })).filter((item) => item.content);
  return list.some((item) => item.status !== 'completed') ? list : undefined;
}
const openListNote = (list, tool) => 'Your task list from before is still open and moves with this reply: ' + list.map((item, index) => (index + 1) + '. ' + item.content + ' [' + item.status + ']').join('; ') + '. Fit it to the new message with ' + tool + ' as you work: keep going, change, add or remove steps, and replace or clear it if the user moved on to something else.';

// How many tool calls may follow the last update before a reminder, and how often it repeats.
const STALE = 2;

// entries: the lines of a Claude Code transcript. Returns the reminder to give now, or ''.
function claudeReminder(entries) {
  let list = null, since = 0;
  for (const entry of entries) {
    if (entry?.isSidechain) continue;
    const content = entry?.message?.content;
    // A new message of the user starts a new count; a list that is still open stays.
    if (entry?.type === 'user' && !entry.isMeta && (typeof content === 'string' || content?.some?.((part) => part.type === 'text'))) {
      since = 0;
      if (list?.every((item) => item.status === 'completed')) list = null;
      continue;
    }
    if (entry?.type !== 'assistant' || !Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type !== 'tool_use' || block.name === 'ToolSearch') continue;
      if (block.name === 'TodoWrite') { list = Array.isArray(block.input?.todos) ? block.input.todos : []; since = 0; }
      else since++;
    }
  }
  if (!since || since % STALE) return '';
  if (!list) return '[Relay] This work has several steps and the user sees no task list. Call TodoWrite now with the steps, those already done marked completed.';
  const open = list.filter((item) => item.status !== 'completed');
  if (!open.length) return '';
  return '[Relay] The task list on the user\'s screen has not changed for ' + since + ' tool calls. Still open: ' + open.map((item) => item.content).join('; ').slice(0, 600) + '. If a step has ended, call TodoWrite now, before your next step.';
}

module.exports = { openList, openListNote, taskRule, claudeReminder, STALE };

if (require.main === module) {
  const chunks = [];
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    try {
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (input.agent_id || ['TodoWrite', 'ToolSearch'].includes(input.tool_name)) return; // helpers have no card
      const entries = fs.readFileSync(input.transcript_path, 'utf8').split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
      const text = claudeReminder(entries);
      if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }));
    } catch { /* no reminder */ }
  });
}
