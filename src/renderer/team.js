// Team: a full-screen hub of AI teammates and channels. An agent is a persistent conversation with its own name, role, look,
// model and instructions. A channel is a shared room: a message goes to the agents it mentions (@Name) or else to the lead,
// and an agent can bring a teammate in by mentioning them. In a lead's own chat, "@Name: task" lines hand work to the others
// and their reports come back as cards. Everything is kept in this window's local storage.
(() => {
  const storeKey = 'relay.team.v1';
  const maxMessages = 200;
  const historyWindow = 30;
  const channelWindow = 20;
  const historyChars = 30000;
  const maxChannelTurns = 5;
  const shapes = ['squircle', 'diamond', 'cloud', 'hex', 'drop'];
  const emojis = ['👍', '❤️', '🔥', '🚀', '😂'];
  const suggestions = ['Plan the week', 'Review what we shipped', 'Write the launch post', 'What is blocked?'];
  const seed = () => ({
    agents: [
      { id: 'atlas', name: 'Atlas', role: 'Team lead', group: '', hue: 28, shape: 'diamond', lead: true, persona: 'You coordinate the team: break the goal into tasks, hand them to the right teammate, then combine their reports into one clear answer with the open items first.' },
      { id: 'forge', name: 'Forge', role: 'Builder', group: '', hue: 150, shape: 'squircle', persona: 'You build: code, files, structure. Give concrete results and say exactly what you changed or produced.' },
      { id: 'pulse', name: 'Pulse', role: 'Signals', group: '', hue: 270, shape: 'cloud', persona: 'You watch the outside world: mentions, trends, feedback, social channels. Report what changed and why it matters.' },
      { id: 'scout', name: 'Scout', role: 'Research', group: '', hue: 205, shape: 'drop', persona: 'You research: compare options, check facts, cite where information comes from, separate evidence from guesses.' },
    ],
    channels: [{ id: 'launch', name: 'launch', topic: 'Friday launch', group: '', members: ['atlas', 'forge', 'pulse', 'scout'], lead: 'atlas', routing: 'auto' }],
    groups: [], collapsed: {}, chats: {}, unread: {}, active: 'atlas', view: 'chat',
  });

  const read = () => {
    try {
      const value = JSON.parse(localStorage.getItem(storeKey) || 'null');
      if (value && Array.isArray(value.agents) && value.agents.length) {
        const merged = { ...seed(), ...value };
        if (!Array.isArray(value.channels)) merged.channels = [];
        // Folders used to be implied by the agents' own group names.
        if (!Array.isArray(value.groups)) merged.groups = [...new Set(value.agents.map((agent) => agent.group).filter(Boolean))];
        return merged;
      }
    } catch { /* use the starting team */ }
    return seed();
  };
  const state = read();
  let saving = 0;
  const save = () => {
    clearTimeout(saving);
    saving = setTimeout(() => {
      try {
        const chats = Object.fromEntries(Object.entries(state.chats).map(([id, list]) => [id, list.slice(-maxMessages).map(({ images, ...rest }) => rest)]));
        localStorage.setItem(storeKey, JSON.stringify({ agents: state.agents, channels: state.channels, groups: state.groups, collapsed: state.collapsed, chats, unread: state.unread, active: state.active, view: state.view }));
      } catch { /* the team still works this session */ }
    }, 400);
  };

  const el = (tag, attributes = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'class') node.className = value;
      else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : String(value));
    }
    node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  };
  const icon = (name, fill) => el('i', { class: (fill ? 'ph-fill ph-' : 'ph ph-') + name, 'aria-hidden': 'true' });
  const uid = () => Math.random().toString(36).slice(2, 8);
  const isOpen = () => Boolean(root && !root.hidden);
  const isChannel = (item) => Array.isArray(item?.members);
  const agentOf = (id) => state.agents.find((agent) => agent.id === id);
  const itemOf = (id) => agentOf(id) ?? state.channels.find((channel) => channel.id === id);
  const chatOf = (id) => (state.chats[id] ??= []);
  const toast_ = (text) => { try { if (typeof toast === 'function') toast(text); } catch { /* no toast */ } };
  const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const clock = (at) => {
    const date = new Date(at), now = new Date();
    return date.toDateString() === now.toDateString() ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  };
  const dayLabel = (at) => {
    const date = new Date(at), now = new Date(), yesterday = new Date(now - 864e5);
    return date.toDateString() === now.toDateString() ? 'Today' : date.toDateString() === yesterday.toDateString() ? 'Yesterday' : date.toLocaleDateString([], { day: 'numeric', month: 'long' });
  };
  const nameColour = (agent) => `hsl(${agent.hue} 85% 66%)`;

  // ---- avatars -----------------------------------------------------------------------------------------------------
  const avatarCache = new Map();
  function avatar(agent, size = 30, badge = 0, muted = false) {
    const key = agent.shape + '-' + agent.hue;
    const id = 'tg-' + key;
    const top = `hsl(${agent.hue} 88% 64%)`, bottom = `hsl(${(agent.hue + 28) % 360} 80% 46%)`;
    const body = {
      squircle: '<rect x="6" y="6" width="52" height="52" rx="18"/>',
      diamond: '<rect x="11" y="11" width="42" height="42" rx="12" transform="rotate(45 32 32)"/>',
      cloud: '<path d="M18 50a12 12 0 0 1-1-24 15 15 0 0 1 29-3 13 13 0 0 1 2 27z"/>',
      hex: `<path d="M32 5l23 13v28L32 59 9 46V18z" stroke="url(#${id})" stroke-linejoin="round" stroke-width="6"/>`,
      drop: '<path d="M32 5c11 14 23 24 23 36a23 23 0 0 1-46 0C9 29 21 19 32 5z"/>',
    }[agent.shape] ?? '';
    const faceY = agent.shape === 'cloud' ? 36 : agent.shape === 'drop' ? 42 : 34;
    const node = el('span', { class: 'team-avatar', style: `width:${size}px;height:${size}px` });
    let template = avatarCache.get(key);
    if (!template) { template = document.createElement('template'); template.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>`
      + `<g fill="url(#${id})">${body}</g>`
      + `<ellipse cx="25" cy="${faceY}" rx="3.6" ry="5.4" fill="#fff"/><ellipse cx="39" cy="${faceY}" rx="3.6" ry="5.4" fill="#fff"/>`
      + `<circle cx="26" cy="${faceY + 1}" r="1.8" fill="#1b1b24"/><circle cx="40" cy="${faceY + 1}" r="1.8" fill="#1b1b24"/></svg>`; avatarCache.set(key, template); }
    node.append(template.content.cloneNode(true));
    if (badge) node.append(el('span', { class: 'team-badge', 'data-muted': String(muted) }, String(badge)));
    return node;
  }
  // A channel shows its members together, like a small collage.
  function itemAvatar(item, size = 30, badge = 0) {
    if (!isChannel(item)) return avatar(item, size, badge, item.muted);
    const faces = item.members.map(agentOf).filter(Boolean).slice(0, 4);
    const node = el('span', { class: 'team-mosaic', style: `width:${size}px;height:${size}px` }, ...faces.map((agent) => avatar(agent, size / 2)));
    if (badge) node.append(el('span', { class: 'team-avatar team-over' }, el('span', { class: 'team-badge', 'data-muted': String(Boolean(item.muted)) }, String(badge))));
    return node;
  }

  // ---- shared state of the window --------------------------------------------------------------------------------
  const working = new Map();   // agent id -> { turn, chat, text, bubble, stopped }
  const byTurn = new Map();    // chat id of the model request -> the same record
  const channelBusy = new Set();
  const routing = new Set();     // channels where the team is deciding who a message is for
  const routeTurns = new Map();  // channel id -> id of the routing request
  const stopped = new Set();
  let replying = null, replyNode = null;
  let pending = [];            // files waiting in the composer
  let root = document.getElementById('team-panel'), built = false, listPane, mainPane, rows, logNode, thread, promptNode, sendButton, modelButton, filesNode, micButton, menuNode, filter = 'all', query = '';

  const unreadTotal = () => Object.entries(state.unread).reduce((sum, [id, count]) => sum + (itemOf(id) && !itemOf(id).muted ? count || 0 : 0), 0);
  function syncButton() {
    const button = document.getElementById('bar-team');
    if (!button) return;
    const total = unreadTotal();
    if (total) button.dataset.unread = String(Math.min(total, 99)); else delete button.dataset.unread;
  }
  const busy = (item) => isChannel(item) ? channelBusy.has(item.id) : working.has(item.id);

  // ---- talking to a model ----------------------------------------------------------------------------------------
  const modelFor = (agent) => agent.model ? { model: agent.model, provider: agent.provider || 'local' }
    : typeof selectedModel === 'string' && selectedModel ? { model: selectedModel, provider: selectedProvider } : null;
  const mentionsIn = (text, names) => {
    const found = [];
    for (const [, name] of String(text).matchAll(/@([\p{L}][\p{L}\p{N}_-]*)/gu)) {
      const agent = names.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
      if (agent && !found.includes(agent)) found.push(agent);
    }
    return found;
  };
  // How teammates write: like people in a chat, not like an assistant writing an essay.
  const humanStyle = 'Write like a real person in a team chat, not like an assistant: short natural messages (usually one to three sentences), plain text, no headings, no bullet lists, no bold, no recaps or summaries, no "let me know if…" endings, no menus of options, no praise or filler. Say only what the message needs. '
    + 'If you do not know, say so briefly. Do big or structured work (plans, documents, code, long lists) only when the user clearly asks you to produce it; otherwise answer in a line or two, and ask at most one short question when you really need it.';
  // A pick in Relay's model menu belongs to the agent it was opened for; the model chosen in the app stays as it was.
  let modelTarget = null;
  function pickModel(agent, anchor, done) {
    if (!agent || typeof openModelMenu !== 'function') return;
    modelTarget = { agent, done, was: typeof selectedModel === 'string' && selectedModel ? { model: selectedModel, provider: selectedProvider } : null };
    void openModelMenu(undefined, anchor);
  }
  const modelName = (agent) => {
    if (!agent.model) return 'App model';
    try { return (typeof modelDisplay === 'function' ? modelDisplay(agent.model, agent.provider || 'local')?.label : '') || agent.model; } catch { return agent.model; }
  };
  const pictureUrl = (data) => 'data:image/' + (data.startsWith('iVBOR') ? 'png' : data.startsWith('R0lGOD') ? 'gif' : 'jpeg') + ';base64,' + data;
  const quoted = (message, text) => message.replyTo ? `[Replying to ${message.replyTo.name}: "${message.replyTo.text}"]\n${text}` : text;
  const preamble = (agent, delegating) => {
    const mates = state.agents.filter((other) => other.id !== agent.id).map((other) => `${other.name} (${other.role})`).join(', ');
    return `You are ${agent.name}, ${agent.role}, on the user's AI team inside the Relay app. ${agent.persona || ''}\n`
      + `Your teammates: ${mates || 'none yet'}. Answer in the language the user writes in. ${humanStyle}`
      + (delegating ? '\nTo hand a task to a teammate, put a line of the form "@Name: the task, with everything they need" in your answer (one line per teammate). They work in parallel and their reports come back to you. Hand work over only when it really helps; never to yourself.' : '');
  };
  function directMessages(agent) {
    const out = [];
    const list = chatOf(agent.id).slice(-historyWindow);
    for (const message of list) {
      let role = message.role, content = quoted(message, message.content);
      if (role === 'note') {
        if (message.kind !== 'delegation' || message.status !== 'done' || !message.report) continue;
        role = 'user'; content = `Report from ${agentOf(message.to)?.name ?? 'a teammate'}:\n${message.report}`;
      } else if (message.from) content = `Task from ${agentOf(message.from)?.name ?? 'a teammate'}:\n${content}`;
      if (!String(content ?? '').trim()) continue;
      if (out.at(-1)?.role === role) { out.at(-1).content += '\n\n' + content; if (message.images?.length) out.at(-1).images = message.images; }
      else out.push({ role, content, ...(message.images?.length ? { images: message.images } : {}) });
    }
    while (out.length && out[0].role !== 'user') out.shift();
    let size = out.reduce((sum, message) => sum + message.content.length, 0);
    while (out.length > 1 && size > historyChars) size -= out.shift().content.length;
    while (out.length && out[0].role !== 'user') out.shift();
    if (out.length) out[0] = { ...out[0], content: preamble(agent, Boolean(agent.lead)) + '\n\n---\n\n' + out[0].content };
    return out;
  }
  // In a channel everyone shares one transcript; the agent answering gets it as a single message.
  function channelMessages(agent, channel) {
    const members = channel.members.map(agentOf).filter(Boolean);
    const lines = chatOf(channel.id).filter((message) => message.role !== 'note').slice(-channelWindow)
      .map((message) => `${message.role === 'user' ? 'User' : agentOf(message.author)?.name ?? 'Teammate'}: ${quoted(message, message.content)}`);
    const last = chatOf(channel.id).findLast((message) => message.role === 'user' && message.images?.length);
    const head = `You are ${agent.name}, ${agent.role}, a member of the channel #${channel.name}${channel.topic ? ' (' + channel.topic + ')' : ''} in the user's AI team inside Relay. ${agent.persona || ''}\n`
      + `Members: ${members.map((member) => `${member.name} (${member.role})`).join(', ')}. Reply only as ${agent.name}, in the user's language. ${humanStyle} Do not write other members' lines and do not start with your name. `
      + 'You are answering because the message was meant for you or needs your role; if it was not really for you, say so in one short line. '
      + 'To bring a teammate in, mention them as @Name in your answer; do it only when it really helps, never for yourself.';
    return [{ role: 'user', content: `${head}\n\n---\nConversation so far:\n${lines.join('\n')}\n---\nReply now as ${agent.name}.`, ...(last ? { images: last.images } : {}) }];
  }

  async function respond(agent, chatId, messages) {
    const chosen = modelFor(agent);
    if (!chosen) throw new Error('Choose a model first (Ctrl+M), or pick one for this teammate.');
    if (!messages.length) throw new Error('Nothing to answer yet.');
    const turn = 'team-' + agent.id.slice(0, 12) + '-' + Date.now().toString(36);
    const run = { turn, text: '', agent: agent.id, chat: chatId, stopped: false, bubble: null };
    working.set(agent.id, run); byTurn.set(turn, run);
    renderList(); if (state.active === chatId) renderThread();
    try {
      const settings = settingsForTurn(chosen.model, 'chat', messages.at(-1).content, chosen.provider);
      const result = await window.relayAI.chat({ id: turn, model: chosen.model, provider: chosen.provider, mode: 'chat', messages, settings });
      if (result?.error && !result.content && !run.text) throw new Error(String(result.error));
      return String(result?.content ?? run.text ?? '').trim() || (run.stopped ? run.text : '');
    } finally { working.delete(agent.id); byTurn.delete(turn); }
  }
  window.relayAI?.onChatProgress?.((id, delta) => {
    const run = byTurn.get(id);
    if (!run) return;
    run.text += delta;
    if (run.timer) return;
    run.timer = setTimeout(() => { run.timer = 0; if (run.bubble?.isConnected) { const stick = nearEnd(), started = performance.now(); paintBubble(run.bubble, run.text); run.cost = performance.now() - started; if (stick) keepAtEnd(); } }, Math.min(500, Math.max(90, (run.cost ?? 0) * 3)));
  });
  function paintBubble(bubble, text) { try { renderMessage(bubble, text); } catch { bubble.textContent = text; } }

  function post(chatId, message) {
    const list = chatOf(chatId);
    const entry = { id: uid(), at: Date.now(), ...message };
    list.push(entry);
    if (list.length > maxMessages * 1.3) list.splice(0, list.length - maxMessages);
    const visible = isOpen() && state.active === chatId && state.view === 'chat';
    if ((message.role === 'assistant' || (message.role === 'user' && message.from)) && !visible) state.unread[chatId] = (state.unread[chatId] || 0) + 1;
    save(); syncButton();
    return entry;
  }
  const refresh = (id) => { renderList(); if (state.active === id) renderThread(); renderDashboard(); };

  // One agent answers in its own chat. A lead's "@Name: task" lines become tasks for the others.
  async function ask(agent) {
    if (working.has(agent.id)) return null;
    let reply = '', failed = '';
    try { reply = await respond(agent, agent.id, directMessages(agent)); } catch (error) { failed = errorText(error); }
    if (failed) post(agent.id, { role: 'note', kind: 'error', content: failed });
    else if (reply) { post(agent.id, { role: 'assistant', content: reply, streamed: true }); if (agent.lead) dispatch(agent, reply); }
    refresh(agent.id);
    return failed ? { error: failed } : { reply };
  }
  const delegation = /^[ \t]*@([\p{L}][\p{L}\p{N}_-]*)[ \t]*[:：][ \t]*(\S.*)$/gmu;
  function dispatch(lead, reply) {
    const jobs = [];
    for (const [, name, task] of reply.matchAll(delegation)) {
      const mate = state.agents.find((agent) => agent.id !== lead.id && agent.name.toLowerCase() === name.toLowerCase());
      if (mate && !jobs.some((job) => job.mate === mate)) jobs.push({ mate, task: task.trim() });
    }
    for (const { mate, task } of jobs.slice(0, 6)) {
      const card = post(lead.id, { role: 'note', kind: 'delegation', to: mate.id, task, status: 'working' });
      post(mate.id, { role: 'user', from: lead.id, content: task });
      ask(mate).then((outcome) => {
        const bad = !outcome || outcome.error;
        card.status = bad ? 'failed' : 'done';
        card.report = bad ? (outcome?.error ?? 'That teammate is busy right now.') : outcome.reply ?? '';
        if (!bad && card.report && !(state.active === lead.id && isOpen())) state.unread[lead.id] = (state.unread[lead.id] || 0) + 1;
        save(); syncButton(); refresh(lead.id);
      });
    }
    refresh(lead.id);
  }

  // Who is a message for? A name used as an address ("Scout, what do you think?") or a call to everybody is read here;
  // anything else is judged by one short model call that sees every member's role. Unclear: nobody is picked (the lead answers).
  const everybody = /(?<![\p{L}])(?:all|everyone|everybody|team|you all|wszyscy|wszystkich|zesp[oó][lł]|ekip[aęą])(?![\p{L}])/iu;
  function addressed(text, members) {
    const found = [];
    for (const member of members) {
      const name = member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const address = new RegExp(`^\\s*(?:(?:hey|hi|hello|yo|hej|cze[sś][cć]|siema)[ ,]+)?${name}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${name}\\s*[,:]`, 'iu');
      if (address.test(text)) found.push(member);
    }
    return found;
  }
  async function route(channel, members, text, lead) {
    const named = addressed(text, members);
    if (named.length) return { to: named, how: 'name' };
    if (everybody.test(text)) return { to: members, how: 'all' };
    const chosen = modelFor(lead);
    if (!chosen) return { to: [], how: 'none' };
    const roster = members.map((member) => `- ${member.name}: ${member.role}. ${String(member.persona ?? '').replace(/\s+/g, ' ').slice(0, 100)}`).join('\n');
    const recent = chatOf(channel.id).filter((message) => message.role !== 'note').slice(-7, -1)
      .map((message) => `${message.role === 'user' ? 'User' : agentOf(message.author)?.name ?? 'Teammate'}: ${message.content.replace(/\s+/g, ' ').slice(0, 160)}`).join('\n');
    const prompt = `You route messages in the team channel #${channel.name}. Members:\n${roster}\n\n${recent ? 'Recent conversation:\n' + recent + '\n\n' : ''}`
      + `New message from the user: "${text.replace(/\s+/g, ' ').slice(0, 600)}"\n\n`
      + 'Decide who should answer: the members the message is addressed to, or whose role it needs. Answer with JSON only, for example {"to":["Forge"]}. Use {"to":["all"]} when it is meant for the whole team. At most three names, only members listed above.';
    const turn = 'team-route-' + channel.id.slice(0, 10) + '-' + Date.now().toString(36);
    routeTurns.set(channel.id, turn);
    try {
      const settings = settingsForTurn(chosen.model, 'chat', prompt, chosen.provider);
      const slow = new Promise((resolve) => setTimeout(() => { window.relayAI?.cancelChat?.(turn); resolve(null); }, 30000));
      const result = await Promise.race([window.relayAI.chat({ id: turn, model: chosen.model, provider: chosen.provider, mode: 'chat', messages: [{ role: 'user', content: prompt }], settings }), slow]);
      const json = String(result?.content ?? '').match(/\{[\s\S]*?\}/)?.[0];
      const list = JSON.parse(json ?? '{}').to;
      const names = (Array.isArray(list) ? list : [list]).map((name) => String(name ?? '').toLowerCase());
      if (names.includes('all')) return { to: members, how: 'all' };
      return { to: members.filter((member) => names.includes(member.name.toLowerCase())).slice(0, 3), how: 'model' };
    } catch { return { to: [], how: 'none' }; }
    finally { routeTurns.delete(channel.id); }
  }

  // A message to a channel: the mentioned members answer, or else the lead; whoever they mention answers after them.
  async function channelTurn(channel) {
    const members = channel.members.map(agentOf).filter(Boolean);
    if (!members.length) { post(channel.id, { role: 'note', kind: 'error', content: 'This channel has no members. Add some in its settings.' }); refresh(channel.id); return; }
    const last = chatOf(channel.id).findLast((message) => message.role === 'user');
    const lead = members.find((member) => member.id === channel.lead) ?? members[0];
    const queue = mentionsIn(last?.content ?? '', members);
    if (!queue.length && last?.replyTo?.author) { const target = members.find((member) => member.id === last.replyTo.author); if (target) queue.push(target); }
    channelBusy.add(channel.id); stopped.delete(channel.id);
    if (!queue.length && channel.routing !== 'lead' && members.length > 1) {
      routing.add(channel.id); refresh(channel.id);
      try {
        const picked = await route(channel, members, last?.content ?? '', lead);
        queue.push(...picked.to);
        if (picked.to.length && !stopped.has(channel.id)) post(channel.id, { role: 'note', kind: 'route', content: picked.to.map((member) => member.name).join(', ') });
      } finally { routing.delete(channel.id); }
    }
    if (!queue.length) queue.push(lead);
    refresh(channel.id);
    try {
      // Everyone the message is for writes on their own, at the same time; whoever they bring in follows the same way.
      const started = new Set();
      const launch = async (agent) => {
        if (started.has(agent.id) || working.has(agent.id) || stopped.has(channel.id) || started.size >= maxChannelTurns) return;
        started.add(agent.id);
        let reply = '';
        try { reply = await respond(agent, channel.id, channelMessages(agent, channel)); }
        catch (error) { post(channel.id, { role: 'note', kind: 'error', content: `${agent.name}: ${errorText(error)}` }); refresh(channel.id); return; }
        if (!reply) return;
        post(channel.id, { role: 'assistant', author: agent.id, content: reply, streamed: true });
        refresh(channel.id);
        await Promise.all(mentionsIn(reply, members).filter((next) => next !== agent).map(launch));
      };
      await Promise.all(queue.map(launch));
    } finally { channelBusy.delete(channel.id); stopped.delete(channel.id); refresh(channel.id); }
  }

  async function send(text) {
    const item = itemOf(state.active);
    text = String(text ?? '').trim();
    if (!item || (!text && !pending.length) || busy(item)) return;
    const files = pending.filter((file) => file.text !== undefined).map((file) => `\n\n[File: ${file.name}]\n\`\`\`\n${file.text}\n\`\`\``).join('');
    const images = pending.filter((file) => file.image).map((file) => file.image);
    const note = pending.map((file) => file.name);
    const reply = replying; replying = null; renderReply();
    pending = []; renderFiles();
    post(item.id, { role: 'user', content: (text + files).trim(), ...(reply ? { replyTo: { name: reply.name, text: reply.text, author: reply.author } } : {}), ...(images.length ? { images } : {}), ...(note.length ? { files: note } : {}) });
    promptNode.value = ''; grow();
    refresh(item.id); renderThread(true);
    if (isChannel(item)) await channelTurn(item); else await ask(item);
  }
  function stop(item) {
    if (isChannel(item)) { stopped.add(item.id); const turn = routeTurns.get(item.id); if (turn) window.relayAI?.cancelChat?.(turn); }
    for (const run of working.values()) if (run.chat === item.id) { run.stopped = true; window.relayAI?.cancelChat?.(run.turn); }
  }

  // ---- the list ----------------------------------------------------------------------------------------------------
  const lastMessage = (item) => chatOf(item.id).findLast((entry) => entry.role !== 'note' || entry.kind === 'delegation');
  const lastAt = (item) => chatOf(item.id).at(-1)?.at ?? 0;
  const lastText = (item) => {
    const message = lastMessage(item);
    if (!message) return isChannel(item) ? (item.topic || 'No messages yet') : 'No messages yet';
    if (message.role === 'note') return `→ ${agentOf(message.to)?.name ?? 'teammate'}: ${message.task}`;
    const who = message.role === 'user' ? (message.from ? '' : 'You: ') : isChannel(item) ? (agentOf(message.author)?.name ?? '') + ': ' : '';
    return who + message.content.replace(/\s+/g, ' ').slice(0, 110);
  };
  const everyone = () => [...state.channels, ...state.agents];
  const moveTo = (item, group) => { item.group = group || ''; save(); renderList(); };

  function row(item) {
    const unread = state.unread[item.id] || 0;
    const sub = isChannel(item) ? '' : item.role;
    const node = el('button', { type: 'button', class: 'team-row', draggable: 'true', 'aria-current': String(state.active === item.id && state.view === 'chat'), 'data-unread': String(unread > 0 && !item.muted), 'data-hidden': String(Boolean(item.hidden)) },
      itemAvatar(item, 30, unread),
      el('span', { class: 'team-row-body' },
        el('span', { class: 'team-row-line' },
          isChannel(item) ? el('span', { class: 'team-row-role' }, '#') : null,
          el('span', { class: 'team-row-name' }, item.name), sub ? el('span', { class: 'team-row-role' }, sub) : null,
          item.pinned ? el('span', { class: 'team-pin' }, icon('push-pin', true)) : null,
          el('span', { class: 'team-row-time' }, lastAt(item) ? clock(lastAt(item)) : '')),
        el('span', { class: 'team-row-preview' }, isChannel(item) && [...working.values()].some((run) => run.chat === item.id) ? 'Typing…' : working.has(item.id) ? 'Typing…' : lastText(item))));
    const more = el('span', { class: 'team-more', role: 'button', 'aria-label': 'More', title: 'More', onclick: (event) => { event.stopPropagation(); const box = more.getBoundingClientRect(); itemMenu(item, box.left, box.bottom + 2); } }, icon('dots-three'));
    node.append(more);
    node.addEventListener('click', () => open(item.id));
    node.addEventListener('contextmenu', (event) => { event.preventDefault(); itemMenu(item, event.clientX, event.clientY); });
    node.addEventListener('dragstart', (event) => { event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; rows.dataset.dragging = 'true'; });
    node.addEventListener('dragend', () => { delete rows.dataset.dragging; for (const section of rows.querySelectorAll('[data-over]')) delete section.dataset.over; });
    return node;
  }
  function section(group, members, header) {
    const node = el('div', { class: 'team-section', 'data-group': group });
    node.addEventListener('dragover', (event) => { if (group === null) return; event.preventDefault(); node.dataset.over = 'true'; });
    node.addEventListener('dragleave', (event) => { if (!node.contains(event.relatedTarget)) delete node.dataset.over; });
    node.addEventListener('drop', (event) => {
      event.preventDefault(); delete node.dataset.over;
      const item = itemOf(event.dataTransfer.getData('text/plain'));
      if (item && group !== null) { item.group = group; item.pinned = false; save(); renderList(); }
    });
    if (header) node.append(header);
    if (!state.collapsed[group]) node.append(...members.map(row));
    return node;
  }
  let listFrame = 0;
  const renderList = () => { if (!listFrame) listFrame = requestAnimationFrame(() => { listFrame = 0; drawList(); }); };
  function drawList() {
    if (!rows) return;
    const needle = query.trim().toLowerCase();
    const visible = everyone().filter((item) => (filter === 'hidden' ? item.hidden : !item.hidden)
      && (filter !== 'unread' || (state.unread[item.id] > 0 && !item.muted))
      && (!needle || (item.name + ' ' + (item.role ?? '') + ' ' + (item.topic ?? '') + ' ' + lastText(item)).toLowerCase().includes(needle)));
    const order = (a, b) => lastAt(b) - lastAt(a) || a.name.localeCompare(b.name);
    rows.replaceChildren();
    const pinned = visible.filter((item) => item.pinned).sort(order);
    if (pinned.length) rows.append(section(null, pinned, el('div', { class: 'team-group', style: 'cursor:default' }, icon('push-pin', true), el('span', { class: 'team-group-name' }, 'Pinned'))));
    const loose = visible.filter((item) => !item.pinned && !state.groups.includes(item.group)).sort(order);
    rows.append(section('', loose, pinned.length && loose.length ? el('div', { class: 'team-group', style: 'cursor:default' }, el('span', { class: 'team-group-name' }, 'Others')) : null));
    for (const group of state.groups) {
      const members = visible.filter((item) => !item.pinned && item.group === group).sort(order);
      if (needle && !members.length) continue;
      const collapsed = Boolean(state.collapsed[group]);
      const more = el('span', { class: 'team-more', role: 'button', title: 'Folder options', 'aria-label': 'Folder options', onclick: (event) => { event.stopPropagation(); const box = more.getBoundingClientRect(); folderMenu(group, box.left, box.bottom + 2); } }, icon('dots-three'));
      const head = el('div', { class: 'team-group', 'data-collapsed': String(collapsed), onclick: () => { state.collapsed[group] = !collapsed; save(); renderList(); } },
        icon('caret-down'), el('span', { class: 'team-group-name' }, group), collapsed ? el('span', { class: 'team-group-count' }, String(members.length)) : null, more);
      head.firstChild.classList.add('team-caret');
      head.addEventListener('contextmenu', (event) => { event.preventDefault(); folderMenu(group, event.clientX, event.clientY); });
      rows.append(section(group, members, head));
    }
    if (!visible.length) rows.append(el('div', { class: 'team-empty' }, filter === 'unread' ? 'Nothing unread.' : filter === 'hidden' ? 'Nothing hidden.' : needle ? 'No match.' : 'Nobody here yet.'));
    const total = unreadTotal();
    const chip = listPane.querySelector('.team-chip');
    if (chip) { chip.textContent = String(total); chip.hidden = !total; }
    const hiddenTab = listPane.querySelector('[data-filter=hidden]');
    if (hiddenTab) hiddenTab.hidden = !everyone().some((item) => item.hidden) && filter !== 'hidden';
    syncButton();
  }

  // ---- menus and dialogs ---------------------------------------------------------------------------------------------------
  function closeMenu() { menuNode?.remove(); menuNode = null; document.removeEventListener('pointerdown', outside, true); }
  const outside = (event) => { if (menuNode && !menuNode.contains(event.target)) closeMenu(); };
  function menu(items, x, y) {
    closeMenu();
    const node = el('div', { class: 'team-menu', role: 'menu' });
    const fill = (list) => {
      node.replaceChildren(...list.map((entry) => {
        if (entry.sep) return el('hr');
        const button = el('button', { type: 'button', role: 'menuitem', class: entry.danger ? 'danger' : '' }, icon(entry.icon), el('span', {}, entry.label), entry.sub ? icon('caret-right') : null);
        if (entry.sub) button.lastChild.classList.add('team-sub');
        button.addEventListener('click', () => { if (entry.sub) fill([{ label: 'Back', icon: 'caret-left', onclick: () => fill(list) }, { sep: true }, ...entry.sub]); else { closeMenu(); entry.onclick?.(); } });
        return button;
      }));
    };
    fill(items);
    root.append(node);
    const box = root.getBoundingClientRect();
    node.style.left = Math.max(6, Math.min(x - box.left, box.width - node.offsetWidth - 8)) + 'px';
    node.style.top = Math.max(6, Math.min(y - box.top, box.height - node.offsetHeight - 8)) + 'px';
    menuNode = node;
    document.addEventListener('pointerdown', outside, true);
  }
  function modal(title, body, actions) {
    const close = () => backdrop.remove();
    const backdrop = el('div', { class: 'team-modal-back', onclick: (event) => { if (event.target === backdrop) close(); } },
      el('div', { class: 'team-modal', role: 'dialog', 'aria-label': title }, el('h3', {}, title), ...body,
        el('div', { class: 'team-modal-actions' }, ...actions.map((action) => el('button', { type: 'button', class: [action.primary ? 'primary' : '', action.danger ? 'danger' : '', action.left ? 'left' : ''].join(' ').trim(), onclick: () => action.onclick ? action.onclick(close) : close() }, action.label)))));
    root.append(backdrop);
    return { close, node: backdrop };
  }
  function ask_(title, value, label, done) {
    const input = el('input', { type: 'text', maxlength: '28', value, placeholder: label });
    const go = (close) => { const text = input.value.trim().slice(0, 28); if (!text) { input.focus(); return; } if (done(text) !== false) close(); };
    const box = modal(title, [input], [{ label: 'Cancel' }, { label: 'Save', primary: true, onclick: go }]);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); go(box.close); } });
    input.focus(); input.select();
  }
  const confirm_ = (title, text, label, onYes) => modal(title, [el('p', {}, text)], [{ label: 'Cancel' }, { label, danger: true, onclick: (close) => { close(); onYes(); } }]);

  function newFolder(then) {
    ask_('New folder', '', 'Folder name', (name) => {
      if (state.groups.some((group) => group.toLowerCase() === name.toLowerCase())) { toast_('A folder with that name exists.'); return false; }
      state.groups.push(name); save(); renderList(); then?.(name);
    });
  }
  function folderMenu(group, x, y) {
    menu([
      { label: 'New agent here', icon: 'robot', onclick: () => agentEditor(null, group) },
      { label: 'New channel here', icon: 'hash', onclick: () => channelEditor(null, group) },
      { sep: true },
      { label: 'Rename folder', icon: 'pencil-simple', onclick: () => ask_('Rename folder', group, 'Folder name', (name) => {
        if (name !== group && state.groups.some((other) => other.toLowerCase() === name.toLowerCase())) { toast_('A folder with that name exists.'); return false; }
        state.groups = state.groups.map((other) => other === group ? name : other);
        for (const item of everyone()) if (item.group === group) item.group = name;
        if (state.collapsed[group] !== undefined) { state.collapsed[name] = state.collapsed[group]; delete state.collapsed[group]; }
        save(); renderList();
      }) },
      { label: 'Delete folder', icon: 'trash', danger: true, onclick: () => confirm_('Delete folder', `"${group}" goes away; what is inside moves out of the folder.`, 'Delete', () => {
        state.groups = state.groups.filter((other) => other !== group);
        for (const item of everyone()) if (item.group === group) item.group = '';
        save(); renderList();
      }) },
    ], x, y);
  }
  function itemMenu(item, x, y) {
    const folders = [{ label: 'No folder', icon: 'folder-simple-dashed', onclick: () => moveTo(item, '') }, ...state.groups.map((group) => ({ label: group, icon: item.group === group ? 'check' : 'folder-simple', onclick: () => moveTo(item, group) })), { sep: true }, { label: 'New folder…', icon: 'folder-simple-plus', onclick: () => newFolder((name) => moveTo(item, name)) }];
    menu([
      { label: 'New thread', icon: 'note-pencil', onclick: () => {
        const start = () => { if (busy(item)) stop(item); state.chats[item.id] = []; state.unread[item.id] = 0; save(); refresh(item.id); };
        chatOf(item.id).length ? confirm_('New thread', 'The current conversation is cleared and you start fresh.', 'Start new', start) : start();
      } },
      { sep: true },
      { label: item.pinned ? 'Unpin' : 'Pin', icon: item.pinned ? 'push-pin-slash' : 'push-pin', onclick: () => { item.pinned = !item.pinned; save(); renderList(); } },
      { label: state.unread[item.id] ? 'Mark as read' : 'Mark as unread', icon: 'circle-dashed', onclick: () => { state.unread[item.id] = state.unread[item.id] ? 0 : 1; save(); renderList(); } },
      { label: item.muted ? 'Unmute' : 'Mute', icon: item.muted ? 'bell' : 'bell-slash', onclick: () => { item.muted = !item.muted; save(); renderList(); } },
      { sep: true },
      { label: isChannel(item) ? 'Edit channel' : 'Edit agent', icon: 'pencil-simple', onclick: () => isChannel(item) ? channelEditor(item) : agentEditor(item) },
      { label: isChannel(item) ? 'Duplicate channel' : 'Duplicate agent', icon: 'copy', onclick: () => duplicate(item) },
      { label: 'Move to', icon: 'folder-notch', sub: folders },
      { label: item.hidden ? 'Show again' : 'Hide', icon: item.hidden ? 'eye' : 'eye-slash', onclick: () => { item.hidden = !item.hidden; if (item.hidden && state.active === item.id) { const next = everyone().find((other) => !other.hidden && other !== item); if (next) open(next.id); } save(); renderList(); } },
      { sep: true },
      { label: isChannel(item) ? 'Delete channel' : 'Delete agent', icon: 'trash', danger: true, onclick: () => remove(item) },
    ], x, y);
  }
  const freeName = (name) => { let candidate = name, n = 2; while (everyone().some((item) => item.name.toLowerCase() === candidate.toLowerCase())) candidate = `${name}${n++}`; return candidate; };
  function duplicate(item) {
    const copy = { ...structuredClone(item), id: uid(), name: freeName(item.name), pinned: false, hidden: false, lead: isChannel(item) ? item.lead : false };
    if (isChannel(item)) state.channels.push(copy); else state.agents.push(copy);
    save(); open(copy.id);
  }
  function remove(item) {
    if (!isChannel(item) && state.agents.length <= 1) { toast_('Keep at least one agent.'); return; }
    confirm_(isChannel(item) ? 'Delete channel' : 'Delete agent', `${item.name} and its conversation will be deleted.`, 'Delete', () => {
      stop(item);
      if (isChannel(item)) state.channels = state.channels.filter((entry) => entry.id !== item.id);
      else {
        state.agents = state.agents.filter((entry) => entry.id !== item.id);
        for (const channel of state.channels) { channel.members = channel.members.filter((id) => id !== item.id); if (channel.lead === item.id) channel.lead = channel.members[0]; }
      }
      delete state.chats[item.id]; delete state.unread[item.id];
      if (state.active === item.id) state.active = everyone().find((other) => !other.hidden)?.id ?? state.agents[0].id;
      save(); renderList(); if (isOpen()) open(state.active);
    });
  }

  const folderSelect = (current) => el('select', {}, el('option', { value: '' }, 'No folder'), ...state.groups.map((group) => el('option', { value: group, selected: group === current }, group)));
  function agentEditor(existing, group = '') {
    const agent = existing ? { ...existing } : { id: uid(), name: '', role: 'Assistant', group, hue: Math.floor(Math.random() * 360), shape: shapes[Math.floor(Math.random() * shapes.length)], persona: '', lead: false };
    if (!existing && typeof selectedModel === 'string' && selectedModel) Object.assign(agent, { model: selectedModel, provider: selectedProvider });
    const preview = el('div', { class: 'team-modal-preview' });
    const paint = () => preview.replaceChildren(avatar(agent, 44), el('span', { style: 'color:var(--text-muted)' }, agent.role || 'Role'));
    const field = (label, control) => el('label', {}, label, control);
    const name = el('input', { type: 'text', maxlength: '24', value: agent.name, placeholder: 'Name' });
    const role = el('input', { type: 'text', maxlength: '28', value: agent.role, placeholder: 'Builder, Research, Support…' });
    const modelLabel = el('span', {});
    const paintModel = () => {
      modelLabel.replaceChildren();
      if (agent.model && typeof renderModelLabel === 'function') renderModelLabel(modelLabel, agent.model, '', agent.provider || 'local'); else modelLabel.textContent = agent.model ? modelName(agent) : 'Follows the model chosen in the app';
    };
    const modelPick = el('button', { type: 'button', class: 'team-model team-model-field', onclick: () => pickModel(agent, modelPick, paintModel) }, modelLabel, icon('caret-down'));
    const modelField = el('div', { class: 'team-field' }, el('span', {}, 'Model'),
      el('div', { class: 'team-model-row' }, modelPick, el('button', { type: 'button', class: 'team-link', onclick: () => { delete agent.model; delete agent.provider; paintModel(); } }, 'Use the app model')));
    paintModel();
    const folder = folderSelect(agent.group);
    const persona = el('textarea', { maxlength: '1500', placeholder: 'What this agent does and how it answers.' }); persona.value = agent.persona ?? '';
    const shape = el('select', {}, ...shapes.map((value) => el('option', { value, selected: value === agent.shape }, value)));
    const hue = el('input', { type: 'range', min: '0', max: '359', value: String(agent.hue) });
    const lead = el('input', { type: 'checkbox' }); lead.checked = Boolean(agent.lead);
    shape.addEventListener('change', () => { agent.shape = shape.value; paint(); });
    hue.addEventListener('input', () => { agent.hue = Number(hue.value); paint(); });
    role.addEventListener('input', () => { agent.role = role.value; paint(); });
    paint();
    const box = modal(existing ? 'Edit agent' : 'New agent', [preview, field('Name', name), field('Role', role), modelField, field('Folder', folder), field('Instructions', persona),
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px' }, field('Look', shape), field('Colour', hue)),
      el('label', { class: 'team-check' }, lead, 'Team lead: can hand work to the others with "@Name: task" lines')], [
      { label: 'Cancel' },
      { label: 'Save', primary: true, onclick: (close) => {
        const clean = name.value.trim().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 24);
        if (!clean) { name.focus(); return; }
        if (everyone().some((entry) => entry.id !== agent.id && entry.name.toLowerCase() === clean.toLowerCase())) { toast_('Names must be unique.'); return; }
        Object.assign(agent, { name: clean, role: role.value.trim() || 'Assistant', group: folder.value, persona: persona.value.trim(), lead: lead.checked });
        close();
        if (existing) { Object.assign(existing, agent); if (!agent.model) { delete existing.model; delete existing.provider; } } else state.agents.push(agent);
        save();
        if (existing) { renderList(); renderHead(); renderModel(); renderThread(); renderDashboard(); } else open(agent.id);
      } }]);
    name.focus();
    return box;
  }
  function channelEditor(existing, group = '') {
    const channel = existing ? { ...existing, members: [...existing.members] } : { id: uid(), name: '', topic: '', group, members: state.agents.slice(0, 3).map((agent) => agent.id), lead: state.agents.find((agent) => agent.lead)?.id ?? state.agents[0]?.id };
    const field = (label, control) => el('label', {}, label, control);
    const name = el('input', { type: 'text', maxlength: '24', value: channel.name, placeholder: 'launch' });
    const topic = el('input', { type: 'text', maxlength: '60', value: channel.topic ?? '', placeholder: 'What is this channel for' });
    const folder = folderSelect(channel.group);
    const lead = el('select', {});
    const routingSelect = el('select', {}, el('option', { value: 'auto', selected: channel.routing !== 'lead' }, 'The team reads it and the right members answer'), el('option', { value: 'lead', selected: channel.routing === 'lead' }, 'Always the lead'));
    const boxes = state.agents.map((agent) => {
      const input = el('input', { type: 'checkbox' }); input.checked = channel.members.includes(agent.id);
      input.addEventListener('change', () => { channel.members = state.agents.filter((entry) => (entry.id === agent.id ? input.checked : channel.members.includes(entry.id))).map((entry) => entry.id); fillLead(); });
      const chip = el('button', { type: 'button', class: 'team-link', style: 'margin-left:auto', title: 'Model of this agent', onclick: (event) => { event.preventDefault(); pickModel(agent, chip, () => { chip.textContent = modelName(agent); }); } }, modelName(agent));
      return el('label', {}, input, avatar(agent, 20), `${agent.name}`, el('span', { style: 'color:var(--text-muted);font-size:11px' }, agent.role), chip);
    });
    function fillLead() {
      lead.replaceChildren(...channel.members.map((id) => agentOf(id)).filter(Boolean).map((agent) => el('option', { value: agent.id, selected: agent.id === channel.lead }, agent.name)));
      if (!channel.members.includes(channel.lead)) channel.lead = channel.members[0];
    }
    lead.addEventListener('change', () => { channel.lead = lead.value; });
    fillLead();
    const box = modal(existing ? 'Edit channel' : 'New channel', [field('Name', name), field('Topic', topic), field('Folder', folder),
      field('Members', el('div', { class: 'team-members' }, ...boxes)), field('When nobody is mentioned', routingSelect), field('Lead (answers when it is unclear)', lead)], [
      { label: 'Cancel' },
      { label: 'Save', primary: true, onclick: (close) => {
        const clean = name.value.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 24);
        if (!clean) { name.focus(); return; }
        if (state.channels.some((entry) => entry.id !== channel.id && entry.name === clean)) { toast_('A channel with that name exists.'); return; }
        if (!channel.members.length) { toast_('Pick at least one member.'); return; }
        Object.assign(channel, { name: clean, topic: topic.value.trim(), group: folder.value, routing: routingSelect.value });
        close();
        if (existing) Object.assign(existing, channel); else state.channels.push(channel);
        save();
        if (existing) { renderList(); renderHead(); renderThread(); } else open(channel.id);
      } }]);
    name.focus();
    return box;
  }

  // ---- the conversation -------------------------------------------------------------------------------------------------
  const keepAtEnd = () => { if (logNode) logNode.scrollTop = logNode.scrollHeight; };
  const nearEnd = () => !logNode || logNode.scrollHeight - logNode.scrollTop - logNode.clientHeight < 140;
  const toggleReaction = (entry, emoji) => { entry.reactions = entry.reactions?.includes(emoji) ? entry.reactions.filter((value) => value !== emoji) : [...(entry.reactions ?? []), emoji]; save(); renderThread(); };
  function emojiPicker(anchor, entry) {
    closeMenu();
    const node = el('div', { class: 'team-menu team-emoji' }, ...emojis.map((emoji) => el('button', { type: 'button', title: emoji, onclick: () => { closeMenu(); toggleReaction(entry, emoji); } }, emoji)));
    root.append(node);
    const box = root.getBoundingClientRect(), at = anchor.getBoundingClientRect();
    node.style.left = Math.max(6, Math.min(at.left - box.left - 4, box.width - node.offsetWidth - 8)) + 'px';
    node.style.top = Math.max(6, at.top - box.top - node.offsetHeight - 4) + 'px';
    menuNode = node;
    document.addEventListener('pointerdown', outside, true);
  }
  function startReply(entry, item) {
    const author = entry.role === 'user' ? { name: 'You' } : (isChannel(item) ? agentOf(entry.author) : item);
    replying = { name: author?.name ?? 'Teammate', author: entry.role === 'user' ? '' : author?.id, text: entry.content.replace(/\s+/g, ' ').slice(0, 140) };
    renderReply(); promptNode.focus();
  }
  function renderReply() {
    if (!replyNode) return;
    replyNode.hidden = !replying;
    if (!replying) return;
    replyNode.replaceChildren(icon('arrow-bend-up-left'), el('span', { class: 'team-reply-text' }, el('b', {}, replying.name), ' ' + replying.text),
      el('button', { type: 'button', class: 'team-icon', 'aria-label': 'Cancel reply', onclick: () => { replying = null; renderReply(); } }, icon('x')));
  }
  function footer(entry, item) {
    const act = (name, label, onclick, title) => el('button', { type: 'button', class: 'team-act', title: title ?? label, onclick }, icon(name), label ? el('span', {}, label) : null);
    return el('div', { class: 'team-foot' },
      el('span', { class: 'team-time', title: new Date(entry.at).toLocaleString() }, clock(entry.at)),
      act('arrow-bend-up-left', 'Reply', () => startReply(entry, item)),
      act('copy', 'Copy', (event) => { navigator.clipboard?.writeText(entry.content).catch(() => {}); const label = event.currentTarget.querySelector('span'); label.textContent = 'Copied'; setTimeout(() => { label.textContent = 'Copy'; }, 1200); }),
      act('smiley', '', (event) => emojiPicker(event.currentTarget, entry), 'Add reaction'),
      ...(entry.reactions ?? []).map((emoji) => el('button', { type: 'button', class: 'team-react', title: 'Remove', onclick: () => toggleReaction(entry, emoji) }, emoji)));
  }
  function messageNode(entry, previous, item) {
    if (entry.role === 'note') {
      if (entry.kind === 'route') return el('span', { class: 'team-route' }, icon('arrow-bend-down-right'), 'For ' + entry.content);
      if (entry.kind === 'error') return el('div', { class: 'team-card', 'data-status': 'failed' }, el('div', { class: 'team-card-body' }, el('div', { class: 'team-card-title' }, icon('warning'), 'Could not answer'), el('p', {}, entry.content)));
      const mate = agentOf(entry.to);
      const done = entry.status === 'done', failed = entry.status === 'failed';
      return el('div', { class: 'team-card', 'data-status': entry.status },
        mate ? avatar(mate, 22) : null,
        el('div', { class: 'team-card-body' },
          el('div', { class: 'team-card-title' }, `→ ${mate?.name ?? 'Teammate'}`, el('small', {}, done ? 'reported back' : failed ? 'failed' : 'working…')),
          el('p', {}, entry.task),
          done && entry.report ? el('p', {}, entry.report.length > 600 ? entry.report.slice(0, 600) + '…' : entry.report) : failed ? el('p', {}, entry.report ?? '') : null),
        mate ? el('button', { type: 'button', onclick: () => open(mate.id) }, 'Open chat') : null);
    }
    const mine = entry.role === 'user';
    const author = mine ? null : isChannel(item) ? agentOf(entry.author) : item;
    const first = !previous || previous.role !== entry.role || previous.role === 'note' || (!mine && previous.author !== entry.author) || entry.at - previous.at > 5 * 60e3;
    const bubble = el('div', { class: 'team-bubble' });
    if (mine) {
      bubble.textContent = entry.content.replace(/\n\n\[File: [^\]]+\]\n```[\s\S]*?```/g, '').trim();
      if (entry.files?.length) bubble.append(el('div', { style: 'margin-top:4px;color:var(--text-muted);font-size:11.5px' }, icon('paperclip'), ' ' + entry.files.join(', ')));
    } else paintBubble(bubble, entry.content);
    const from = entry.from ? agentOf(entry.from) : null;
    // A picture stands on its own above the text, not inside the bubble.
    const shots = mine ? (entry.images ?? []).map((data) => el('img', { class: 'team-picture', alt: 'Attached picture', src: pictureUrl(data) })) : [];
    const bare = mine && shots.length > 0 && !bubble.textContent.trim() && !entry.files?.length;
    const node = el('div', { class: 'team-msg ' + (mine ? 'user' : 'agent') + (first ? ' first' : '') },
      el('div', { class: 'team-col' },
        first && !mine && author && (isChannel(item) || from) ? el('span', { class: 'team-author', style: `color:${nameColour(author)}` }, author.name) : null,
        from && mine ? el('span', { class: 'team-author', style: 'color:var(--text-muted)' }, `From ${from.name}`) : null,
        entry.replyTo ? el('div', { class: 'team-quote' }, el('b', {}, entry.replyTo.name), ' ' + entry.replyTo.text) : null,
        shots.length ? el('div', { class: 'team-pictures' }, ...shots) : null,
        bare ? null : el('div', { class: 'team-line' }, mine ? null : first && author ? avatar(author, 26) : el('span', { class: 'team-gap' }), bubble),
        footer(entry, item)));
    if (mine && Date.now() - entry.at < 2000) { node.classList.add('team-enter'); node.addEventListener('animationend', () => node.classList.remove('team-enter'), { once: true }); }
    return node;
  }
  let threadFrame = 0, threadForce = false;
  const renderThread = (forceEnd = false) => {
    threadForce ||= forceEnd;
    if (!threadFrame) threadFrame = requestAnimationFrame(() => { threadFrame = 0; const force = threadForce; threadForce = false; drawThread(force); });
  };
  const nodeCache = new Map();   // chat id -> Map(message id -> { sig, node })
  const shown = new Map();       // chat id -> how many messages are drawn
  function drawThread(forceEnd = false) {
    if (!thread || state.view !== 'chat') return;
    const item = itemOf(state.active);
    if (!item) return;
    const stick = forceEnd || nearEnd();
    thread.replaceChildren();
    const all = chatOf(item.id);
    const limit = shown.get(item.id) ?? 60;
    const list = all.length > limit ? all.slice(-limit) : all;
    if (all.length > limit) thread.append(el('button', { type: 'button', class: 'team-earlier', onclick: () => { shown.set(item.id, limit + 60); renderThread(); } }, `Show ${Math.min(60, all.length - limit)} earlier messages`));
    
    const used = new Map();
    const before = nodeCache.get(item.id) ?? new Map();
    if (!list.length) {
      thread.append(el('div', { class: 'team-intro' }, itemAvatar(item, 56), el('strong', {}, isChannel(item) ? '#' + item.name : item.name),
        el('span', {}, isChannel(item) ? (item.topic || 'Write to the team: the right members answer. Mention one with @Name to be sure.') : `${item.role}. ${item.persona || ''}`),
        isChannel(item) ? null : el('div', { class: 'team-suggest' }, ...suggestions.map((text) => el('button', { type: 'button', onclick: () => send(text) }, text)))));
    }
    let previous = null;
    for (const entry of list) {
      if (!previous || new Date(entry.at).toDateString() !== new Date(previous.at).toDateString()) thread.append(el('span', { class: 'team-day' }, dayLabel(entry.at)));
      const sig = [entry.content?.length, entry.status, entry.report?.length, (entry.reactions ?? []).join(''), previous?.role, previous?.author, entry.at - (previous?.at ?? 0) > 3e5, entry.author, entry.task].join('|');
      let cached = before.get(entry.id);
      if (!cached || cached.sig !== sig) {
        cached = { sig, node: messageNode(entry, previous, item) };
        // Only a message that has just arrived moves in; a node put back on screen would replay its animation.
        if (Date.now() - entry.at < 2000 && !entry.streamed && cached.node.classList) { const node = cached.node; node.classList.add('team-enter'); node.addEventListener('animationend', () => node.classList.remove('team-enter'), { once: true }); }
      }
      used.set(entry.id, cached);
      thread.append(cached.node);
      previous = entry;
    }
    nodeCache.set(item.id, used);
    
    // A running answer keeps one row of its own; it moves in once, and the finished message takes its place without a second entrance.
    for (const run of working.values()) {
      if (run.chat !== item.id) continue;
      if (!run.row) {
        const author = agentOf(run.agent);
        const bubble = el('div', { class: 'team-bubble' });
        if (run.text) paintBubble(bubble, run.text); else bubble.append(el('span', { class: 'team-dots', 'aria-label': 'Working' }, el('i'), el('i'), el('i')));
        run.bubble = bubble;
        run.row = el('div', { class: 'team-msg agent first team-enter' }, el('div', { class: 'team-col' }, isChannel(item) ? el('span', { class: 'team-author', style: `color:${nameColour(author)}` }, author.name) : null, el('div', { class: 'team-line' }, avatar(author, 26), bubble)));
        run.row.addEventListener('animationend', () => run.row.classList.remove('team-enter'), { once: true });
      }
      thread.append(run.row);
    }
    if (routing.has(item.id)) thread.append(el('span', { class: 'team-route' }, el('span', { class: 'team-dots' }, el('i'), el('i'), el('i')), 'Reading your message…'));
    syncSend();
    if (stick) keepAtEnd();
  }
  function syncSend() {
    const item = itemOf(state.active);
    if (!item || !sendButton) return;
    const running = busy(item);
    sendButton.dataset.stop = String(running);
    sendButton.replaceChildren(icon(running ? 'stop' : 'arrow-up', running));
    sendButton.disabled = !running && !promptNode.value.trim() && !pending.length;
    sendButton.title = running ? 'Stop' : 'Send';
  }
  function renderModel() {
    if (!modelButton) return;
    const item = itemOf(state.active);
    modelButton.hidden = !item || isChannel(item);
    if (modelButton.hidden) return;
    const chosen = modelFor(item);
    const label = modelButton.querySelector('span');
    if (chosen && typeof renderModelLabel === 'function') renderModelLabel(label, chosen.model, '', chosen.provider);
    else label.textContent = chosen ? chosen.model : 'Choose a model';
  }
  function renderHead() {
    const head = mainPane.querySelector('.team-head');
    head.replaceChildren();
    if (state.view === 'dash') { head.append(el('div', { class: 'team-head-title' }, el('strong', {}, 'Dashboard'), el('span', {}, 'Your team at a glance'))); return; }
    const item = itemOf(state.active);
    if (!item) return;
    const members = isChannel(item) ? item.members.map(agentOf).filter(Boolean).map((agent) => agent.name).join(', ') : '';
    head.append(itemAvatar(item, 24),
      el('div', { class: 'team-head-title' }, el('strong', {}, isChannel(item) ? '#' + item.name : item.name), el('span', {}, isChannel(item) ? (item.topic ? item.topic + ' · ' : '') + members : item.role + (item.lead ? ' · hands work to the team' : ''))),
      el('div', { class: 'team-head-actions' },
        isChannel(item) ? null : modelButton,
        el('button', { type: 'button', class: 'team-icon', title: 'More', 'aria-label': 'More', onclick: (event) => { const box = event.currentTarget.getBoundingClientRect(); itemMenu(item, box.left - 150, box.bottom + 2); } }, icon('dots-three')),
        ));
  }
  function renderDashboard() {
    const dash = mainPane?.querySelector('.team-dash');
    if (!dash || state.view !== 'dash') return;
    const today = new Date().toDateString();
    const sent = everyone().reduce((sum, item) => sum + chatOf(item.id).filter((entry) => new Date(entry.at).toDateString() === today).length, 0);
    const stats = [[state.agents.length, 'Agents'], [state.channels.length, 'Channels'], [working.size, 'Working now'], [sent, 'Messages today'], [unreadTotal(), 'Unread']];
    dash.replaceChildren(el('h2', {}, 'Your team'), el('p', {}, 'Open an agent or a channel to chat.'),
      el('div', { class: 'team-stats' }, ...stats.map(([value, label]) => el('div', { class: 'team-stat' }, el('strong', {}, String(value)), el('span', {}, label)))),
      el('div', { class: 'team-cards' }, ...everyone().filter((item) => !item.hidden).map((item) => {
        const running = isChannel(item) ? channelBusy.has(item.id) : working.has(item.id);
        const card = el('button', { type: 'button', class: 'team-agent' },
          el('span', { class: 'team-agent-top' }, itemAvatar(item, 34, state.unread[item.id] || 0), el('span', {}, el('strong', {}, isChannel(item) ? '#' + item.name : item.name), el('small', {}, isChannel(item) ? item.members.length + ' members' : item.role))),
          el('p', {}, running ? 'Working on it…' : lastText(item)),
          el('span', { class: 'team-status', 'data-working': String(running) }, running ? 'Working' : 'Idle'));
        card.addEventListener('click', () => open(item.id));
        return card;
      })));
  }
  function setView(view) {
    state.view = view;
    mainPane.querySelector('.team-chat').hidden = view !== 'chat';
    mainPane.querySelector('.team-dash').hidden = view !== 'dash';
    listPane.querySelector('[data-view-toggle]')?.setAttribute('aria-pressed', String(view === 'dash'));
    renderHead(); renderDashboard(); renderList(); save();
  }
  function open(id) {
    const item = itemOf(id);
    if (!item) return;
    state.active = id; state.unread[id] = 0;
    if (!built) return;
    setView('chat');
    renderModel(); renderThread(true);
    thread.classList.remove('team-swap'); void thread.offsetWidth; thread.classList.add('team-swap');
    promptNode.placeholder = 'Message ' + (isChannel(item) ? '#' + item.name : item.name);
    syncSend();
    promptNode.focus();
  }

  // ---- composer -----------------------------------------------------------------------------------------------------------
  const grow = () => { promptNode.style.height = 'auto'; promptNode.style.height = Math.min(180, promptNode.scrollHeight) + 'px'; };
  function renderFiles() {
    const remove = (index) => el('button', { type: 'button', 'aria-label': 'Remove', title: 'Remove', onclick: () => { pending.splice(index, 1); renderFiles(); } }, icon('x'));
    filesNode.replaceChildren(...pending.map((file, index) => file.image
      ? el('span', { class: 'team-thumb', title: file.name }, el('img', { src: pictureUrl(file.image), alt: file.name }), remove(index))
      : el('span', { class: 'team-file' }, icon('file-text'), el('span', {}, file.name), remove(index))));
    filesNode.hidden = !pending.length;
    syncSend();
  }
  async function attach(files) {
    for (const file of [...files].slice(0, 8)) {
      try {
        if (/^image\/(png|jpeg|webp|gif)$/.test(file.type) && file.size < 6e6) pending.push({ name: file.name, image: new Uint8Array(await file.arrayBuffer()).toBase64() });
        else if (file.size <= 200 * 1024) {
          const text = await file.text();
          if (text.includes('\u0000')) toast_(file.name + ' is not a text file.'); else pending.push({ name: file.name, text });
        } else toast_(file.name + ' is too large (200 KB for text, 6 MB for pictures).');
      } catch { toast_('Could not read ' + file.name); }
    }
    renderFiles();
  }

  // ---- the window ---------------------------------------------------------------------------------------------------------
  function build() {
    built = true;

    const search = el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' });
    search.addEventListener('input', () => { query = search.value; renderList(); });
    const plus = el('button', { type: 'button', class: 'team-sq', title: 'New…', 'aria-label': 'New', onclick: () => { const box = plus.getBoundingClientRect(); menu([
      { label: 'New agent', icon: 'robot', onclick: () => agentEditor(null) },
      { label: 'New channel', icon: 'hash', onclick: () => channelEditor(null) },
      { label: 'New folder', icon: 'folder-simple-plus', onclick: () => newFolder() }], box.left, box.bottom + 4); } }, icon('plus'));
    const tab = (value, label, extra) => {
      const button = el('button', { type: 'button', 'data-filter': value, 'aria-pressed': String(filter === value), onclick: () => { filter = value; for (const other of listPane.querySelectorAll('[data-filter]')) other.setAttribute('aria-pressed', String(other === button)); renderList(); } }, label, extra);
      return button;
    };
    rows = el('div', { class: 'team-rows' });
    rows.addEventListener('dragover', () => {});
    listPane = el('section', { class: 'team-list', 'aria-label': 'Agents and channels' },
      el('div', { class: 'team-list-top' }, el('label', { class: 'team-search' }, icon('magnifying-glass'), search), plus),
      el('div', { class: 'team-filters' }, tab('all', 'All'), tab('unread', 'Unread', el('span', { class: 'team-chip', hidden: true })), tab('hidden', 'Hidden'), el('span', { class: 'team-spacer' }),
        el('button', { type: 'button', class: 'team-sq', 'data-view-toggle': '', 'aria-pressed': 'false', title: 'Dashboard', 'aria-label': 'Dashboard', onclick: () => setView(state.view === 'dash' ? 'chat' : 'dash') }, icon('squares-four'))),
      rows);

    thread = el('div', { class: 'team-thread' });
    logNode = el('div', { class: 'team-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' }, thread);
    promptNode = el('textarea', { rows: '1', 'aria-label': 'Message', placeholder: 'Message' });
    sendButton = el('button', { type: 'button', class: 'team-send', 'aria-label': 'Send', title: 'Send' }, icon('arrow-up'));
    filesNode = el('div', { class: 'team-files', hidden: true });
    const picker = el('input', { type: 'file', multiple: true, hidden: true });
    picker.addEventListener('change', () => { attach(picker.files); picker.value = ''; });
    modelButton = el('button', { type: 'button', class: 'team-model', title: 'Choose the model for this agent', 'aria-haspopup': 'dialog', onclick: () => pickModel(itemOf(state.active), modelButton, renderModel) }, el('span', {}), icon('caret-down'));
    micButton = el('button', { type: 'button', class: 'team-icon', title: 'Dictate (click, speak, click again)', 'aria-label': 'Microphone', onclick: () => {
      window.relayDictation?.toggle?.((text) => { promptNode.value += (promptNode.value && !/\s$/.test(promptNode.value) ? ' ' : '') + text; grow(); syncSend(); promptNode.focus(); });
      setTimeout(() => { micButton.dataset.rec = String(window.relayDictation?.state?.() === 'recording'); }, 150);
    } }, icon('microphone'));
    replyNode = el('div', { class: 'team-reply', hidden: true });
    const box = el('div', { class: 'team-composer-box' }, replyNode, filesNode, promptNode,
      el('div', { class: 'team-toolbar' }, el('button', { type: 'button', class: 'team-icon', title: 'Attach files', 'aria-label': 'Attach files', onclick: () => picker.click() }, icon('plus')), picker, el('span', { class: 'team-grow' }), micButton, sendButton));
    box.addEventListener('dragover', (event) => { if (event.dataTransfer?.types?.includes('Files')) { event.preventDefault(); box.dataset.drop = 'true'; } });
    box.addEventListener('dragleave', () => { delete box.dataset.drop; });
    box.addEventListener('drop', (event) => { if (event.dataTransfer?.files?.length) { event.preventDefault(); delete box.dataset.drop; attach(event.dataTransfer.files); } });
    promptNode.addEventListener('input', () => { grow(); syncSend(); });
    promptNode.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(promptNode.value); } });
    sendButton.addEventListener('click', () => { const item = itemOf(state.active); if (item && busy(item)) stop(item); else send(promptNode.value); });
    mainPane = el('section', { class: 'team-main' }, el('header', { class: 'team-head' }),
      el('div', { class: 'team-chat' }, logNode, el('div', { class: 'team-composer' }, box)),
      el('div', { class: 'team-dash', hidden: true }));
    root.append(listPane, mainPane);

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !isOpen()) return;
      if (menuNode) { closeMenu(); event.preventDefault(); return; }
      const dialog = root.querySelector('.team-modal-back');
      if (dialog) { dialog.remove(); event.preventDefault(); }
    });
    (window.relayModelOwners ??= []).push(() => modelTarget ? { assign: (choice) => {
      const target = modelTarget; modelTarget = null;
      target.agent.model = choice.model; target.agent.provider = choice.provider;
      save(); target.done?.(); renderModel();
      const was = target.was;
      if (was && (was.model !== choice.model || was.provider !== choice.provider)) queueMicrotask(() => { window.relayRestoringModel = true; try { chooseModel(was.model, was.provider); } finally { window.relayRestoringModel = false; } });
    } } : null);
    // A menu closed without a pick leaves nothing behind.
    document.getElementById('model-menu')?.addEventListener('toggle', (event) => { if (event.newState === 'closed') setTimeout(() => { modelTarget = null; }, 0); });
    document.addEventListener('relay:model-label-updated', () => { if (isOpen()) renderModel(); });
  }
  // The tab system opens and closes the panel through the hidden "toggle-team" button, like it does for the other tools.
  const handle = document.getElementById('toggle-team');
  function setOpen(on) {
    if (!root || on === isOpen()) return;
    handle?.setAttribute('aria-expanded', String(on));
    root.hidden = !on;
    if (!on) { closeMenu(); return; }
    if (!built) build();
    if (!itemOf(state.active)) state.active = state.agents[0].id;
    open(state.active);
  }
  handle?.addEventListener('click', () => setOpen(!isOpen()));
  window.relayTeam = {
    open: (name) => {
      const item = everyone().find((entry) => entry.name.toLowerCase() === String(name ?? '').toLowerCase().replace(/^#/, ''));
      if (item) state.active = item.id;
      if (isOpen()) open(state.active); else window.relayTabs?.open?.('team');
    },
    active: isOpen,
  };
  syncButton();
})();
