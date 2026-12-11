// The tab list behind the title bar: which tabs exist, which are joined into one view, and which one is on screen.
// No DOM in here, so the rules can be tested on their own (test/tab-model.test.cjs).
//
// A group shows two different views, or up to four conversations (plus one tool, which floats above them).

const mainKinds = ['chat', 'code'];
const panelKinds = ['browser', 'whiteboard', 'vm', 'editor', 'design3d', 'pcb', 'photo', 'team'];
const soloKinds = [];
const maxChats = 4;

function createTabModel() {
  let counter = 0;
  let groupCounter = 0;
  const tabs = [];
  let activeId = null;

  const isMain = (tab) => mainKinds.includes(tab.kind);
  const isSolo = (tab) => soloKinds.includes(tab.kind);
  const get = (id) => tabs.find((tab) => tab.id === id) ?? null;
  const membersOf = (tab) => (tab?.group ? tabs.filter((other) => other.group === tab.group) : tab ? [tab] : []);
  const active = () => get(activeId);

  // What is on screen for a tab: its conversation (if any; of several, the one asked about) and its side view (if any).
  function layout(tab = active()) {
    const members = membersOf(tab);
    const main = tab && isMain(tab) ? tab : members.find(isMain) ?? null;
    return { members, main, panel: members.find((member) => !isMain(member)) ?? null };
  }

  // A group left with one tab is no group.
  function tidy(group) {
    if (!group) return;
    const left = tabs.filter((tab) => tab.group === group);
    if (left.length < 2) for (const tab of left) tab.group = null;
  }

  function detach(tab) {
    const group = tab.group;
    tab.group = null;
    tidy(group);
  }

  // New tabs open after the group on screen.
  function add(kind, props = {}) {
    const tab = { id: 't' + ++counter, kind, group: null, ...props };
    const current = active();
    const after = current ? membersOf(current).map((member) => tabs.indexOf(member)).reduce((a, b) => Math.max(a, b), -1) : -1;
    tabs.splice(after < 0 ? tabs.length : after + 1, 0, tab);
    return tab;
  }

  function setActive(id) {
    if (get(id)) activeId = id;
    return active();
  }

  // Why two tabs cannot share a view, or null when they can.
  function whyNot(dragId, targetId) {
    const dragged = get(dragId);
    const target = get(targetId);
    if (!dragged || !target) return 'Tab not found.';
    if (dragged.id === target.id || (dragged.group && dragged.group === target.group)) return 'These tabs are already together.';
    if (isSolo(dragged) || isSolo(target) || membersOf(target).some(isSolo)) return 'PCB Design is a standalone studio tab and cannot be joined with another tab.';
    const together = [...membersOf(target), dragged];
    const chats = together.filter(isMain).length;
    if (chats > 1) {
      if (chats > maxChats) return 'A view holds up to four chats.';
      return together.length - chats > 1 ? 'One tool at a time floats above the chats.' : null;
    }
    if (together.length > 2) return 'Split view holds two tabs.';
    if (together[0].kind === together[1].kind) return 'Choose a different kind of panel.';
    return null;
  }

  function splitOrder(members) {
    const main = members.find(isMain);
    if (!main) return members;
    if (members.filter(isMain).length > 1) return [...members.filter(isMain), ...members.filter((member) => !isMain(member))];
    const panel = members.find(member => member !== main);
    return panel.kind === 'editor' ? [panel, main] : [main, panel];
  }

  // Joins the dragged tab to the target's view, using the default sides for that pair.
  function merge(dragId, targetId) {
    const reason = whyNot(dragId, targetId);
    if (reason) return { ok: false, reason };
    const dragged = get(dragId);
    const target = get(targetId);
    detach(dragged);
    const group = target.group ?? 'g' + ++groupCounter;
    const members = [...membersOf(target), dragged];
    const index = Math.min(...members.map((member) => tabs.indexOf(member)).filter((position) => position >= 0));
    for (const member of members) tabs.splice(tabs.indexOf(member), 1);
    const main = members.find(isMain);
    const ordered = splitOrder(members);
    for (const member of ordered) member.group = group;
    tabs.splice(Math.min(index, tabs.length), 0, ...ordered);
    // The chat just brought in (or the one it was dropped on) is the focused one.
    activeId = (isMain(dragged) ? dragged : isMain(target) ? target : main ?? ordered[0]).id;
    return { ok: true };
  }

  // Splits the group the tab belongs to; every tab stays, each on its own.
  function ungroup(id) {
    const tab = get(id);
    if (!tab?.group) return false;
    for (const member of membersOf(tab)) member.group = null;
    return true;
  }

  // Moves a tab next to another one (before or after its whole group). The moved tab leaves its own group.
  function move(id, targetId, side) {
    const tab = get(id);
    const target = get(targetId);
    if (!tab || !target || tab.id === target.id || (tab.group && tab.group === target.group)) return false;
    detach(tab);
    tabs.splice(tabs.indexOf(tab), 1);
    const span = membersOf(target).map((member) => tabs.indexOf(member));
    const index = side === 'before' ? Math.min(...span) : Math.max(...span) + 1;
    tabs.splice(index, 0, tab);
    return true;
  }

  // Removes a tab. When it was on screen, the next tab to show is picked: its partner in the group, else a neighbour.
  function remove(id) {
    const tab = get(id);
    if (!tab) return { removed: false, next: activeId };
    const wasShown = membersOf(active()).includes(tab);
    const partner = membersOf(tab).find((member) => member !== tab) ?? null;
    const position = tabs.indexOf(tab);
    const group = tab.group;
    tabs.splice(position, 1);
    tidy(group);
    if (wasShown) activeId = partner?.id ?? tabs[position]?.id ?? tabs[position - 1]?.id ?? null;
    return { removed: true, next: activeId, wasShown };
  }

  // Restore saved groups and apply the current default sides to older layouts.
  function load(items, activeIndex = 0) {
    tabs.length = 0;
    const names = new Map();
    for (const item of items) {
      const tab = { ...item, id: 't' + ++counter, group: null };
      if (item.group) {
        if (!names.has(item.group)) names.set(item.group, 'g' + ++groupCounter);
        tab.group = names.get(item.group);
      }
      tabs.push(tab);
    }
    const selected = tabs[activeIndex] ?? tabs[0];
    for (const group of names.values()) {
      const members = tabs.filter((tab) => tab.group === group);
      const positions = members.map((tab) => tabs.indexOf(tab));
      const chats = members.filter(isMain).length;
      const fits = positions.at(-1) - positions[0] === members.length - 1 && !members.some(isSolo)
        && (chats > 1 ? chats <= maxChats && members.length - chats <= 1 : members.length === 2 && members[0].kind !== members[1].kind);
      if (fits) tabs.splice(positions[0], members.length, ...splitOrder(members));
      else for (const member of members) member.group = null;
    }
    activeId = selected?.id ?? null;
    return active();
  }

  // Moves a tab (with the one it is joined to) by whole views: -1 one place left, +1 one place right, +-Infinity to the ends.
  function shift(id, delta) {
    const tab = get(id);
    if (!tab) return false;
    const groups = [];
    for (const other of tabs) if (!groups.some((group) => group.includes(other))) groups.push(membersOf(other));
    const at = groups.findIndex((group) => group.includes(tab));
    const to = Math.min(groups.length - 1, Math.max(0, at + delta));
    if (to === at) return false;
    const [moved] = groups.splice(at, 1);
    groups.splice(to, 0, moved);
    tabs.splice(0, tabs.length, ...groups.flat());
    return true;
  }

  function step(delta) {
    if (!tabs.length) return null;
    const groups = [];
    for (const tab of tabs) if (!groups.some((group) => group.includes(tab))) groups.push(membersOf(tab));
    const current = groups.findIndex((group) => group.some((tab) => tab.id === activeId));
    const next = groups[(current + delta + groups.length) % groups.length];
    return setActive((next.find(isMain) ?? next[0]).id);
  }

  return { tabs, get, active, setActive, add, remove, merge, ungroup, move, whyNot, membersOf, layout, step, shift, isMain, isSolo, detach, load };
}

if (typeof module !== 'undefined') module.exports = { createTabModel, mainKinds, panelKinds, soloKinds };
