// Optional tools are loaded on demand. A first prompt carries the basics (files, commands, memory) and a small
// load_tools tool; the model asks for a group (web, browser, ...) when the task needs it and receives that group's
// instructions in the answer. The groups a conversation has loaded are kept for its later turns, so the tool list
// (and the provider's prompt cache) stays stable once the model has settled on what it uses.

const groupInfo = {
  web: 'search the web, read pages, show real pictures from the web',
  browser: 'drive the browser panel: open sites, click, type, take screenshots, manage extensions and dark mode',
  canvas: 'charts, slide decks, quizzes, diagrams, tables and workspace pictures or videos shown in the reply',
  images: 'generate pictures',
  whiteboard: 'look at and draw on the whiteboard',
  machine: 'the virtual machine: commands, files, screen, mouse, power',
  relay_panel: 'open and close Relay panels (terminal, browser, whiteboard, 3D Design, machine)',
  office: 'spreadsheets, documents and presentations: create, read, write and format Excel, Word and PowerPoint files',
  design3d: 'interactive 3D Design viewer: build, edit, read and visually inspect 3D PBR models (GLB/STL/OBJ)',
  photo: 'Photo Editor: edit, retouch and compose pictures with layers, text, shapes, adjustments and AI edits',
};
const groupNames = Object.keys(groupInfo);

function groupOf(name) {
  if (typeof name !== 'string') return undefined;
  if (name === 'search_web' || name === 'fetch_url' || name === 'show_web_images') return 'web';
  if (name.startsWith('browser_')) return 'browser';
  if (['show_visual', 'show_image', 'show_video'].includes(name)) return 'canvas';
  if (name === 'generate_image') return 'images';
  if (name.startsWith('whiteboard_')) return 'whiteboard';
  if (name.startsWith('vm_')) return 'machine';
  if (name === 'relay_panel') return 'relay_panel';
  if (/^(?:sheet|doc|slide|office)_/.test(name)) return 'office';
  if (name.startsWith('design3d_')) return 'design3d';
  if (name.startsWith('photo_')) return 'photo';
  return undefined;
}

// Only known group names survive (the list comes from the page).
const cleanGroups = (list) => [...new Set((Array.isArray(list) ? list : []).filter((group) => typeof group === 'string' && Object.hasOwn(groupInfo, group)))];

function loadToolsTool(groups) {
  return {
    type: 'function',
    function: {
      name: 'load_tools',
      description: 'Load more tools when the task needs them: ' + groups.map((group) => `${group} (${groupInfo[group]})`).join('; ') + '. Returns the instructions for the loaded groups; the tools can be used right after.',
      parameters: { type: 'object', properties: { groups: { type: 'array', items: { type: 'string', enum: groups } } }, required: ['groups'] },
    },
  };
}

// Splits the tools a turn may use into those offered now and the groups still to load. load_tools comes last, so the
// order of the other tools does not change when it disappears.
function applyGroups(offered, loaded, lazy) {
  if (!lazy) return { tools: offered, unloaded: [] };
  const unloaded = [];
  const tools = offered.filter(({ function: { name } }) => {
    const group = groupOf(name);
    if (!group || loaded.has(group)) return true;
    if (!unloaded.includes(group)) unloaded.push(group);
    return false;
  });
  if (unloaded.length) tools.push(loadToolsTool(unloaded));
  return { tools, unloaded };
}

// The model asked for groups: returns the ones that are new (and marks them loaded).
function loadGroups(loaded, asked) {
  const fresh = cleanGroups(asked).filter((group) => !loaded.has(group));
  for (const group of fresh) loaded.add(group);
  return fresh;
}

module.exports = { groupInfo, groupNames, groupOf, cleanGroups, loadToolsTool, applyGroups, loadGroups };
