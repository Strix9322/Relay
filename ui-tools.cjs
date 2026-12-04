// Lets the AI open and close Relay's own panels (browser, whiteboard, terminal, virtual machine, 3D Design). No dependencies: the
// MCP server that Claude Code and Codex talk to loads this file too.
const panels = ['browser', 'whiteboard', 'terminal', 'vm', 'editor', 'design3d'];

const uiToolDefinitions = [
  ['relay_panel', 'Open or close the browser, whiteboard, terminal, VM, Code Editor, or 3D Design viewer when the user explicitly asks to change the layout. Open Code Editor from the conversation to put it next to the chat. For the editor, the returned layout confirms whether it is beside the chat, alone or hidden.',
    { panel: { type: 'string', enum: panels }, action: { type: 'string', enum: ['open', 'close'] } }, ['panel', 'action']],
];

const uiGuidance = 'Auto mode lets you manage Relay itself: relay_panel opens or closes the browser, whiteboard, terminal, code editor, 3D Design viewer and VM panels, and vm_power starts, stops, restarts or saves the virtual machine. Never open Code Editor on your own; only open it when the user explicitly asks to open Code Editor.';

const editorGuidance = 'Code Editor and the file tools use the same saved workspace. Use the tools to read or edit files and run checks as allowed by the current mode. Saved edits update open editor files live. Unsaved buffers are kept separately, and an untitled tab may have no file on disk. The editor is on the left and chat on the right in their split view. Workspace file links clicked in that split open directly in the editor. Never open Code Editor automatically while editing files; only call relay_panel with panel editor and action open when the user explicitly asks you to open Code Editor. Use the returned layout to confirm what is on screen. Inline suggestions are handled separately by the configured editor model.';

const answerGuidance = 'Tell the user what happened in plain language. Describe the confirmed result of a tool call without quoting raw fields such as changed: true or explaining internal booleans. Never name internal tools or functions (such as vm_run, vm_read, browser_tabs or relay_panel) and do not recite your tool list: say what you can do in everyday words (for example "I can copy files in, read files, run commands and work on the screen"). State what is visible or what succeeded only when the tool confirms it. If a panel has to be opened beside the conversation, use the available panel tool before claiming it cannot be done.';

module.exports = { panels, uiToolDefinitions, uiGuidance, editorGuidance, answerGuidance };
