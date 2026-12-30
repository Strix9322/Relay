// The desktop remains the source of truth. Never let a delayed phone action
// change a different conversation or send with a different model or mode.
// The phone has its own open chat: opening or starting one there never moves anything on the computer.
(() => {
  const bridge = window.relayMobile;
  if (!bridge) return;
  const id = entry => entry.id ??= crypto.randomUUID();
  const controls = typeof mobileControls==='undefined'?null:mobileControls;
  const visible = (entry) => !entry.incognito && (entry === currentConversation || hasMessages(entry));
  const privateView = () => incognitoActive || currentConversation.incognito;
  const mode = () => (composer.dataset.mode === 'chat' ? 'chat' : agentMode.value);
  const imageMode=()=>window.relayImageMode?.active()?window.relayImageMode.state:null;
  // The chat the phone picked; until it picks one, it shows the one on the computer.
  let picked = null;
  const unsent = new WeakSet();   // started on the phone, nothing written in it yet
  const openChat = () => picked && !picked.incognito && (unsent.has(picked) || conversations.includes(picked)) ? picked : currentConversation;
  function view() {
    const chat = openChat();
    if (chat === currentConversation) {
      return { chat, shown: true, history: currentHistory(), turn: activeTurn, model: selectedModel, provider: selectedProvider, mode: mode(), scope: composer.dataset.mode };
    }
    const scope = chat.mode ?? (chat.chatMessages?.length && !chat.messages?.length ? 'chat' : 'code');
    const model = chat.assignedModel ?? rememberedModel(chat) ?? { provider: selectedProvider, model: selectedModel };
    const codeMode = chat.codeMode ?? settingsControls['default-code-mode'].value;
    return { chat, shown: false, history: (scope === 'chat' ? chat.chatMessages : chat.messages) ?? [], turn: chat.turn ?? null,
      model: model.model, provider: model.provider, scope, codeMode, mode: scope === 'chat' ? 'chat' : codeMode };
  }
  const optionsOf = (v) => v.shown ? controls?.options() : controls?.optionsFor(v, () => snapshot());
  const context = (v = view()) => JSON.stringify([v.shown ? imageMode()?.generator : undefined, v.provider, v.model, v.mode, controls?.root(), optionsOf(v)?.map((o) => o.value)]);
  function startChat(request, from) {
    if (picked && unsent.has(picked) && !conversations.includes(picked)) return picked;
    picked = { title: defaultTitle, updatedAt: Date.now(), mode: 'code', codeMode: from.shown ? agentMode.value : from.codeMode, originDevice: { kind: 'phone', name: request.device || 'Phone' } };
    if (from.model) picked.assignedModel = { provider: from.provider, model: from.model };
    unsent.add(picked);
    return picked;
  }
  function remember(chat) {
    if (!conversations.includes(chat)) return;
    if (typeof dirtyConversations !== 'undefined') dirtyConversations.add(chat);
    if (typeof saveConversations === 'function') void saveConversations();
  }
  const error = (message) => bridge.publish({ error: message });
  window.relayMobileNotice = (message) => error(message);
  const locked = () =>
    bridge.publish({
      locked: true,
      error: 'Sesja incognito jest prywatna. Wróć do zwykłej sesji na komputerze.',
    });
  function available(provider, model) {
    return (
      withLocal(connectedProviders).includes(provider) &&
      catalogs.get(provider)?.includes(model) &&
      !modelLock(provider, model) &&
      !(provider === 'claude' && model === 'default')
    );
  }
  function routerInfo(info){
    return {kind:info?.kind||'text',bucket:priceBucket(info),price:priceText(info),rank:info?.rank,created:info?.created,
    cost:typicalReply(info)??(info?.imageOutput?info.imageOutput*1000:null)};
  }
  async function models() {
    await refreshProviders();
    await Promise.allSettled(withLocal(connectedProviders).map((provider) => loadCatalog(provider)));
    if (privateView()) return locked();
    const entries = withLocal(connectedProviders).flatMap((provider) =>
      (catalogs.get(provider) ?? [])
        .filter((model) => available(provider, model) && !isModelHidden(provider, model))
        .map((model) => ({
          provider,
          model,
          ...mark(model, provider),
          ...(provider==='openrouter'?routerInfo(openrouterInfo[model]):{}),
          providerName: providerInfo[provider]?.name || provider,
          favorite: favorites.some((item) => item.provider === provider && item.model === model),
        })),
    );
    bridge.publish({
      models: entries.sort(
        (a, b) =>
          a.providerName.localeCompare(b.providerName) ||
          Number(b.favorite) - Number(a.favorite) ||
          a.label.localeCompare(b.label),
      ),
    });
  }
  function mark(model, provider) {
    if (!model || typeof modelDisplay !== 'function') return {};
    const display = modelDisplay(model, provider);
    const logo = display.logo || providerInfo[provider]?.logo;
    return { logo: logo?.split('logos/').pop(), mono: !!display.mono, label: display.label || model };
  }
  function usage() {
    const totals = (rows) => {
      const { tokens, costs, unpriced, count } = summarizeUsage(rows);
      return { tokens: usageSum(tokens), cost: usageSum(costs), unpriced, count };
    };
    const now = Date.now();
    const periods = [1, 7, 30].map((days) => {
      const rows = usageLedger.filter((row) => row.at >= now - days * usageDay && row.at <= now);
      const providers = [...groupUsage(rows, (row) => row.provider)]
        .map(([provider, group]) => ({
          provider,
          name: usageProviderName(provider),
          ...totals(group),
        }))
        .sort((a, b) => b.tokens - a.tokens);
      return { days, providers, ...totals(rows) };
    });
    bridge.publish({ usage: periods });
    void publishLimits();
  }
  async function publishLimits() {
    if (typeof agentStatuses === 'undefined' || typeof agentsApi === 'undefined') return;
    try {
      const cards = [];
      const agents = agentStatuses.filter((a) => a.enabled && a.available && a.authenticated);
      const agentCards = await Promise.all(
        agents.map(async (agent) => {
          const item = {
            provider: agent.id,
            name: agent.displayName || agent.name,
            subtitle: (agent.detail || '').replace(/^Authenticated · /, '') || 'Subscription',
            logo: providerInfo[agent.id]?.logo?.split('logos/').pop(),
            mono: !!providerInfo[agent.id]?.mono,
            windows: [],
            note: '',
          };
          try {
            const info = await agentsApi.limits(agent.id);
            if (info?.windows?.length) {
              item.windows = info.windows.map((w) => ({
                label: w.group ? w.group + ' · ' + w.label : w.label,
                left: Number.isFinite(w.usedPercent) ? Math.max(0, Math.min(100, Math.round(100 - w.usedPercent))) : null,
                valueText: w.valueText || '',
                reset: typeof untilText === 'function' ? untilText(w.resetsAt) : '',
              }));
            } else {
              item.note = info?.note || 'No limit data reported.';
            }
            if (info?.credits) item.note = [item.note, 'Credits: ' + info.credits].filter(Boolean).join(' · ');
          } catch (e) {
            item.note = String(e?.message || 'Unable to read limits');
          }
          return item;
        }),
      );
      cards.push(...agentCards);
      if (typeof providersApi !== 'undefined') {
        const apiStatuses = await providersApi.status().catch(() => []);
        const apiCards = await Promise.all(
          apiStatuses
            .filter((e) => e.configured)
            .map(async (entry) => {
              const info = await providersApi.balance(entry.id).catch((err) => ({ error: err.message }));
              return {
                provider: entry.id,
                name: entry.name,
                subtitle: 'API key · pay as you go',
                logo: providerInfo[entry.id]?.logo?.split('logos/').pop(),
                mono: !!providerInfo[entry.id]?.mono,
                windows: [],
                note: info?.balance
                  ? 'Balance: ' + info.balance
                  : info?.error || 'No 5-hour or weekly limits; billed per token.',
              };
            }),
        );
        cards.push(...apiCards);
      }
      if (!privateView()) bridge.publish({ limits: cards });
    } catch {
      /* ignore */
    }
  }
  function steps(items) {
    return (items || []).slice(-40).map((item) => ({
      label: String(item.label || item.command || 'Command').slice(0, 240),
      command: item.command ? String(item.command).replace(/\s+/g, ' ').trim().slice(0, 240) : '',
      at: item.at,
      detail: [item.command, item.output, item.url, ...(item.sources || [])].filter(Boolean).join('\n').slice(0, 1600),
      exit: item.exit,
    }));
  }
  // What the AI is waiting for from the user: permission for a command or a change, or answers to its questions. The phone shows both
  // and sends the decision back, so a reply never stands still until someone is at the computer.
  function diffText(diff) {
    if (!diff) return '';
    const NL = String.fromCharCode(10);
    if (!diff.hunks) return ['Before', String(diff.before ?? ''), 'After', String(diff.after ?? '')].join(NL).slice(0, 4000);
    return diff.hunks.map((hunk) => ['@@ -' + hunk.oldStart + ',' + hunk.oldLines + ' +' + hunk.newStart + ',' + hunk.newLines + ' @@', ...hunk.lines].join(NL)).join(NL).slice(0, 4000);
  }
  function approvalState(turn) {
    const a = turn?.approval;
    if (!a?.id) return undefined;
    return {
      id: String(a.id),
      title: String(a.title ?? 'Approval needed').slice(0, 160),
      kind: a.kind === 'code-mode' ? 'code-mode' : 'action',
      subject: String(a.subject ?? '').slice(0, 300),
      preview: typeof a.preview === 'string' ? a.preview.slice(0, 4000) : '',
      diff: diffText(a.diff),
    };
  }
  function questionState(turn) {
    const q = turn?.question;
    if (!q?.id || !Array.isArray(q.questions)) return undefined;
    // A secret is only typed on the computer: the phone says so and can let the agent go on without it.
    if (q.secret) return { id: String(q.id), questions: [{ question: 'A GitHub token is needed. Enter it on the computer, in the card above the message box.', multi: false, options: [{ label: 'Continue without it', description: '' }] }] };
    return {
      id: String(q.id),
      questions: q.questions.slice(0, 5).map((item) => ({
        question: String(item.question ?? '').slice(0, 300),
        multi: item.multi_select === true,
        options: (item.options ?? []).slice(0, 8).map((o) => ({ label: String(o.label ?? '').slice(0, 200), description: String(o.description ?? '').slice(0, 300) })),
      })),
    };
  }
  // The visuals the phone may be sent: plain objects of a sensible size.
  function visualSpecs(list) {
    return Array.isArray(list) ? list.filter((v) => v && typeof v === 'object' && JSON.stringify(v).length <= 400000).slice(0, 8) : [];
  }
  // How many visuals of the running reply the phone already has (a live update repeats them only when a new one appears).
  let sentVisuals = 0;
  function row(m) {
    const entry = { role: m.role, text: String(m.promptText ?? m.content ?? '').slice(0, 24000) };
    if (m.role === 'assistant' && m.trajectory) {
      const thinkText = String(m.trajectory.thinking || m.thinking || '').trim().slice(-5000);
      entry.work = {
        since:m.trajectory.start,duration: Math.max(0, m.trajectory.end - m.trajectory.start),
        steps: steps(m.trajectory.steps),
        count: m.trajectory.steps?.length || 0,
        stopped: !!m.interrupted,
        ...(thinkText ? { thinking: true, detail: thinkText } : {}),
      };
    }
    // Charts, slides, quizzes, diagrams and simulations the AI drew (show_visual): the phone draws them with the same code.
    if(m.role==='assistant'){
      const specs=visualSpecs(m.visuals);
      if(specs.length)entry.visuals=specs;
    }
    // Connector windows (MCP Apps): the phone fetches each page and runs its tools through the computer.
    if(m.role==='assistant'&&Array.isArray(m.widgets)&&m.widgets.length){
      const list=m.widgets.filter(w=>w&&typeof w.server==='string'&&typeof w.uri==='string'&&typeof w.tool==='string'&&typeof w.id==='string').map(w=>window.relayWidgets?.stored?.(w)??w).filter(w=>JSON.stringify(w).length<=250000).slice(0,4);
      if(list.length)entry.widgets=list.map(w=>({id:w.id,server:w.server,tool:w.tool,uri:w.uri,input:w.input??{},result:w.result??{}}));
    }
    if(controls){
      entry.key=mobileFiles.key(m);
      const cards=mobileFiles.cards(m);
      if(cards.length)entry.cards=cards;
      const links=mobileFiles.links(m);
      if(links.length)entry.links=links;
    }
    if(m.usage && typeof messageUsageText==='function'){
      const {tokenText,costText}=messageUsageText(m.usage);
      entry.stats=[tokenText,costText,m.usage.at&&friendlyTime(m.usage.at)].filter(Boolean).join(' · ');
    }
    if(m.role==='user'){
      const files=[...(m.attachedFiles||[]),...(m.thumbnails||[])].map(f=>f.name).filter(Boolean);
      if(files.length)entry.files=files;
      const infos=[...(m.attachedFiles||[]),...(m.thumbnails||[])].filter(f=>f&&f.name).map(f=>({name:String(f.name).slice(0,200),...(Number.isFinite(f.size)&&{size:f.size})}));
      if(infos.length)entry.fileInfo=infos;
      if(m.fromMobile)entry.fromMobile=true;
    }
    return entry;
  }
  // The helpers of the chat (the subagents dock of the computer): who works on what, and what came back.
  function agentList(chat) {
    const list = [...(chat?.agents?.values() ?? chat?.subagents ?? [])].slice(-20);
    if (!list.length) return undefined;
    return list.map((a) => {
      const running = a.status === 'queued' || a.status === 'running';
      return {
        id: String(a.id), title: String(a.title ?? 'Subagent').slice(0, 160), status: a.status, native: Boolean(a.native),
        activity: String((running ? a.activity : a.note) ?? '').slice(0, 200),
        brief: String(a.brief ?? '').slice(0, 1200),
        report: running ? '' : String(a.findings || a.note || '').slice(0, 4000),
      };
    });
  }
  let sentAgents;
  function tasksList(chat) {
    const items = chat?.todos;
    if (!Array.isArray(items) || !items.length) return undefined;
    return items.slice(0, 30).map((t) => ({
      text: String(t.status === 'in_progress' && t.active ? t.active : t.content || '').slice(0, 200),
      status: t.status === 'completed' ? 'completed' : t.status === 'in_progress' ? 'in_progress' : 'pending',
    }));
  }
  function live(turn, full = true) {
    const shown = visualSpecs(turn.visuals);
    const withVisuals = shown.length > 0 && (full || shown.length !== sentVisuals);
    if (full || withVisuals) sentVisuals = shown.length;
    const phase =
      turn.workLabel || turn.activityCurrent?.textContent || (turn.reply ? 'Writing…' : 'Thinking…');
    const tasks = tasksList(turn.owner ?? openChat());
    const imageProgress = Array.from(turn.response?.row?.querySelectorAll('.image-progress') || [])
      .filter((c) => c.dataset.done !== 'failed')
      .map((c) => {
        const label = c.querySelector('[role="status"]')?.textContent?.trim() || 'Creating image';
        const m = label.match(/(\d+)%/);
        return { id: c.dataset.imageId || label, label, percent: m ? Number(m[1]) : 0 };
      });
    return {
      role: 'assistant',
      ...(turn.resumeMessage && controls ? { key: mobileFiles.key(turn.resumeMessage) } : {}),
      text: String(turn.reply || turn.resumeMessage?.content || '').slice(0, 24000),
      ...(tasks ? { tasks } : {}),
      // Charts and other visuals appear while the reply is written, as on the computer.
      ...(withVisuals ? { visuals: shown } : {}),
      work: {
        start: turn.wallStart,
        phase,
        mode: turn.workDots?.dataset.phase || '',
        count: turn.steps?.length || 0,
        steps: steps(turn.steps),
        thinking: Boolean(turn.thinkingTitle || turn.activityList?.querySelector('[data-thinking-step]')),
        detail: turn.activityList?.querySelector('.thinking-text')?.textContent?.trim()?.slice(-5000) || '',
        ...(imageProgress.length ? { imageProgress } : {}),
      },
    };
  }
  // Push just the active reply between full snapshots. Stop when the phone
  // stops polling, or when the user leaves this session.
  let timer,
    lastRead = 0,
    lastLive;
  const pendingText = new WeakMap();
  function follow(turn, owner) {
    if (timer || !turn) return;
    timer = setTimeout(() => {
      timer = null;
      if (Date.now() - lastRead > 6000 || privateView() || openChat() !== owner) return;
      if (turn !== view().turn || JSON.stringify(agentList(owner)) !== sentAgents) { snapshot(); return; }
      const update = live(turn, false);
      const signature = JSON.stringify(update);
      if (signature !== lastLive) {
        bridge.publish({ session: id(owner), turn: turn.id, live: update });
        lastLive = signature;
      }
      follow(turn, owner);
    }, 180);
  }
  function snapshot() {
    const v = view();
    const { chat, history, turn } = v;
    const recent = controls ? mobileFiles.recent(chat) : history.slice(-40);
    const start = history.length - recent.length;
    const rows = [];
    let lastModel = null;
    for (let i = 0; i < recent.length; i++) {
      const m = recent[i];
      if (turn?.resumeMessage && m === turn.resumeMessage) continue;
      if (m.compact) {
        if (m.note || m.compactNote) rows.push({ role: 'compact', key: 'compact-' + (start + i), note: String(m.note || m.compactNote || '') });
        continue;
      }
      if (m.silent || !['user', 'assistant'].includes(m.role)) continue;
      if (m.role === 'assistant' && m.provider && m.model) {
        if (lastModel && (lastModel.provider !== m.provider || lastModel.model !== m.model)) {
          const handoffRow = {
            role: 'handoff',
            key: 'handoff-' + (start + i),
            from: { provider: lastModel.provider, model: lastModel.model, ...mark(lastModel.model, lastModel.provider) },
            to: { provider: m.provider, model: m.model, ...mark(m.model, m.provider) },
          };
          if (rows.length && rows[rows.length - 1].role === 'user') {
            rows.splice(rows.length - 1, 0, handoffRow);
          } else {
            rows.push(handoffRow);
          }
        }
        lastModel = { provider: m.provider, model: m.model };
      }
      const r = row(m);
      if (r.text || r.work || r.files || r.stats || r.cards || r.visuals || r.widgets) rows.push(r);
    }
    if (turn) {
      if (turn.outgoing && !turn.outgoing.silent && !history.includes(turn.outgoing))
        rows.push(row(turn.outgoing));
      else if (!turn.outgoing && pendingText.has(turn))
        rows.push({ role: 'user', text: pendingText.get(turn) });
      // Messages sent while the answer is being written (not yet part of the history) stand under the message, above the working row (the live row stays last).
      for (const item of turn.queue ?? []) rows.push({ role: 'user', key: 'queued-' + item.token, text: item.typed || item.text, queued: true });
      rows.push(live(turn));
      follow(turn, chat);
    } else {
      const tasks = tasksList(chat);
      if (tasks) {
        const assistantRows = rows.filter((r) => r.role === 'assistant');
        const idx = chat.todoRowIndex;
        const target =
          Number.isInteger(idx) && idx >= 0 && idx < assistantRows.length
            ? assistantRows[idx]
            : assistantRows[assistantRows.length - 1];
        if (target) target.tasks = tasks;
      }
    }
    const agents = agentList(chat);
    sentAgents = JSON.stringify(agents);
    const image = v.shown ? imageMode() : null;
    bridge.publish({
      agents,
      session: id(chat),
      title: chat.title,
      model: v.model,
      ...mark(v.model, v.provider),
      theme: typeof document === 'undefined' ? 'relay' : document.documentElement.dataset.theme,
      provider: v.provider,
      imageModel: image?.generator, imageName: image?.name, ...controls?.state(), mode: v.mode,
      // The statistics and limit notes of the computer belong to the chat it shows.
      ...(!v.shown && controls && { options: optionsOf(v), stats: [], limit: null, providerLimits: null, quota: null }),
      context: context(v),
      busy: Boolean(turn),
      turn: turn?.id,
      approval: approvalState(turn),
      question: questionState(turn),
      ...(controls && { earlier: mobileFiles.hasEarlier(chat) }),
      rows,
    });
  }
  // Connector windows on the phone. A tool that may change data waits for the user's yes on the phone (rid → resolver).
  const widgetAsks = new Map();
  async function widgetRequest(request) {
    const api = window.relayWidgetsApi;
    const ref = { server: request.server, uri: request.uri };
    const failed = (text) => ({ isError: true, content: [{ type: 'text', text }] });
    if (request.op === 'allow') return widgetAsks.get(request.rid)?.(request.allowed === true);
    if (!api?.page) return bridge.publish({ widget: { ...ref, error: 'Connector windows are not available on the computer.' } });
    if (request.op === 'open') return bridge.publish({ widget: { ...ref, ...(await api.page(ref).catch((e) => ({ error: String(e?.message ?? e).slice(0, 200) }))) } });
    let result;
    try {
      let allowed = true;
      if (await api.needsApproval(ref, request.name)) {
        bridge.publish({ widgetAsk: { rid: request.rid, server: request.server, tool: request.name, args: JSON.stringify(request.args ?? {}).slice(0, 600) } });
        allowed = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(false), 120000);
          widgetAsks.set(request.rid, (value) => { clearTimeout(timer); resolve(value); });
        });
        widgetAsks.delete(request.rid);
      }
      result = allowed ? await api.call(ref, request.name, request.args ?? {}, true) : failed('The user did not allow this action.');
    } catch (e) { result = failed(String(e?.message ?? e).slice(0, 300)); }
    if (JSON.stringify(result).length > 400000) result = failed('The answer is too large for the phone.');
    bridge.publish({ widgetCall: { rid: request.rid, result } });
  }
  const PHONE_NOTE = '[Context: sent from Relay Mobile. Do not mention the phone or mobile unless relevant. ' +
    'Only use file/image sharing tools when you actually want to send a file or image to the user; merely mentioning a file path in text will not attach it.]';
  // A message to a chat the computer does not show: it goes out on its own, past the computer's message box.
  function sendAway(v, request, findReply) {
    const fail = (message) => { error(message); return false; };
    if (request.context !== context(v)) return fail('Zmieniono model lub tryb. Sprawdź ustawienia i wyślij ponownie.');
    if (!v.model) return fail('Wybierz model przed wysłaniem wiadomości.');
    if (window.relayCurrentLimitHit?.(v.provider, v.model)) return fail('Ten model osiągnął limit. Przełącz model lub poczekaj na reset.');
    let reply = null;
    if (request.reply) {
      const target = findReply(request.reply);
      if (!target) return fail('Odpowiedź nie jest już dostępna.');
      const text = String(target.content || '');
      reply = { text: text.slice(0, 1600), preview: text.slice(0, 160) };
    }
    let files = [];
    try {
      files = (request.files ?? []).map((f) => new File([f.bytes], f.name, { type: f.mime }));
      if (files.length) checkAttachmentLimits(files);
    } catch (e) { return fail(e?.message || 'Nieprawidłowy załącznik.'); }
    for (const part of (Array.isArray(request.spoken) ? request.spoken : [])) window.relaySpoken?.remember(part);
    if (v.turn) {
      if (v.turn.imageRetry || v.turn.imageFlow) return fail('Poczekaj na zakończenie bieżącej odpowiedzi.');
      void queueRemote(v.turn, { text: request.text, files });
      return true;
    }
    v.chat.mode ??= v.scope;
    v.chat.codeMode ??= v.codeMode;
    void submitPrompt({ noResume: true, literalText: true, fromMobile: true,
      remote: { conversation: v.chat, text: request.text, files, model: v.model, provider: v.provider, mode: v.mode, codeMode: v.codeMode, reply, hidden: PHONE_NOTE },
    }).catch(() => error('Nie udało się wysłać wiadomości.'));
    if (!v.chat.turn) return fail('Nie udało się rozpocząć odpowiedzi na komputerze.');
    pendingText.set(v.chat.turn, request.text);
    return true;
  }
  window.relayApp?.deviceName?.().then(name => { window.relayDesktopName = name; }).catch(() => {});

  async function handle(request) {
    if (privateView()) return locked();
    const { type, model, provider } = request;
    let { session } = request;
    if (type === 'read') {
      lastRead = Date.now();
      return snapshot();
    }
    if (type === 'settings') {
      const fast = await controls.settings(false);
      if (privateView()) return locked();
      bridge.publish({ settings: fast });
      const fastJson = JSON.stringify(fast);
      void controls.settings(true).then((full) => {
        if (!privateView() && JSON.stringify(full) !== fastJson) bridge.publish({ settings: full });
      }).catch(() => {});
      return;
    }
    if (type === 'folders') {
      const data = await controls.folders(true);
      return privateView() ? locked() : bridge.publish({ folders: data });
    }
    if (type === 'usage') return usage();
    if (type === 'siteIcon') {
      const icon = await window.relayMessageLinks.siteIcon(request.key).catch(() => null);
      return privateView() ? undefined : bridge.publish({ siteIcon: { host: request.key, ...icon } });
    }
    if (type === 'models') return models();
    const publishSessions = () =>
      bridge.publish({
        sessions: [...new Map(conversations.filter(visible).map((entry) => [id(entry), entry])).values()]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((entry) => {
            const origin = conversationDevice(entry);
            const phone = window.relayPhoneDevice;
            const deviceState = origin.kind !== 'phone' ? 'online'
              : phone?.name !== origin.name ? 'offline' : phone.connected ? 'online' : 'waiting';
            return {
              id: id(entry),
              title: entry.title,
              project: entry.project,
              originDevice: { ...origin, state: deviceState },
              ...mark(entry.assignedModel?.model, entry.assignedModel?.provider),
              // A chat that stands still until the user answers is shown as such in the list.
              state: ((entry === currentConversation ? activeTurn : entry.turn)?.approval || (entry === currentConversation ? activeTurn : entry.turn)?.question) ? 'approval' : conversationState(entry),
              updatedAt: entry.updatedAt,
            };
          }),
      });
    if (type === 'sessions') return publishSessions();
    if (type === 'new') {
      startChat(request, view());
      return snapshot();
    }
    if (type === 'select') {
      const target = conversations.find((entry) => visible(entry) && id(entry) === request.target);
      if (!target) return error('Sesja już nie istnieje.');
      picked = target;
      if (controls) mobileFiles.forget(target);
      return snapshot();
    }
    if (type === 'delete') {
      const target = conversations.find((entry) => visible(entry) && id(entry) === request.target);
      if (!target) return publishSessions();
      if (target === currentConversation ? activeTurn : target.turn) {
        return error('Poczekaj na zakończenie odpowiedzi przed usunięciem czatu.');
      }
      if (typeof deleteConversation !== 'function') return error('Usuwanie czatów jest niedostępne.');
      const openTab = window.relayTabs?.model?.tabs?.find((t) => t.conv === target);
      deleteConversation(target);
      if (picked === target) picked = null;
      if (openTab && window.relayTabs?.model?.tabs?.length > 1) {
        try { window.relayTabs.close(openTab.id); } catch {}
      }
      window.relayTabs?.render?.();
      publishSessions();
      return snapshot();
    }
    if (type === 'rename') {
      const target = conversations.find((entry) => visible(entry) && id(entry) === request.target);
      const title = String(request.title || '').trim().slice(0, 120);
      if (!target || !title) return;
      target.title = title;
      if (typeof renderConversations === 'function') renderConversations();
      if (typeof saveConversations === 'function') void saveConversations();
      window.relayTabs?.render?.();
      publishSessions();
      return snapshot();
    }
    // A chat opened with "+" on the phone does not exist here yet: it is made now, with the first message.
    if (type === 'send' && session === '__new__') {
      session = id(startChat(request, view()));
      request = { ...request, session, context: context() };
    }
    let v = view();
    if (session !== id(v.chat)) return error('Zmieniono sesję na komputerze. Spróbuj ponownie.');
    // Writing or deciding something in a chat keeps the phone on it, whatever the computer opens next.
    if (['send', 'stop', 'approve', 'answer', 'model', 'option'].includes(type)) picked = v.chat;
    if (type === 'widget') return widgetRequest(request);
    if (type === 'earlier') {
      mobileFiles.showEarlier(v.chat);
      return snapshot();
    }
    if (type === 'agentStop' || type === 'agentMessage') {
      const owner = v.chat;
      const agent = owner.agents?.get(request.key);
      if (!agent) return error('That subagent is no longer in this chat.');
      if (type === 'agentStop') {
        void window.relayAI.stopSubagent(agent.id).catch(() => error('The subagent could not be stopped.'));
        return snapshot();
      }
      if (agent.native || agent.status === 'queued' || agent.status === 'running') return error('This subagent cannot be written to now.');
      const chatMode = owner.mode ?? 'chat';
      window.expectSubagent?.(agent.id, owner, request.text);
      void window.relayAI.messageSubagent({ id: agent.id, message: request.text, record: window.subagentRecord?.(agent), mode: chatMode, webPolicy: chatMode === 'code' ? document.getElementById('code-web')?.value : undefined })
        .then((result) => { if (result?.error) error(result.error); }, (failure) => error(String(failure?.message ?? failure)))
        .finally(() => { window.expectSubagent?.(agent.id, null); if (openChat() === owner) snapshot(); });
      return snapshot();
    }
    if(type==='download'||type==='thumbnail'){
      const owner=v.chat,root=currentProject();
      try{
        const file=await mobileFiles.read(request.key,request.offset||0,type==='thumbnail',owner);
        if(privateView()||openChat()!==owner||root!==currentProject())throw Error();
        return bridge.publish({file,session});
      }catch{return bridge.publish({file:{id:request.key,failed:true,offset:request.offset,preview:type==='thumbnail'},session});}
    }
    const findReply=key=>mobileFiles.recent(v.chat).find(m=>m.role==='assistant'&&!m.silent&&!m.compact&&mobileFiles.key(m)===key);
    // These rework the chat on the computer's screen, so they are not done from the phone to another one.
    if(!v.shown&&['branch','regenerate','resume','folder','autoResume','openSettings'].includes(type))
      return error('Ten czat nie jest otwarty na komputerze. Otwórz go tam, żeby to zrobić.');
    if(type==='branch'){
      const message=findReply(request.key);
      const row=message&&Array.from(chatLog.children).find(r=>assistantMessagesByRow.get(r)===message);
      if(!row||activeTurn)return error('Nie można teraz utworzyć odgałęzienia.');
      branchFromRow(row);
      return snapshot();
    }
    if(type==='regenerate'){
      const history=currentHistory(),user=history.findLast(m=>m.role==='user');
      if(!user||!findReply(request.key)||history.at(-1)!==findReply(request.key)||request.context!==context()||
        activeTurn||promptField.value||attachedFiles.size||pendingNotes.size||hiddenForNext||silentNext||replyTarget||imageMode()||
        !selectedModel||window.relayCurrentLimitHit?.(selectedProvider,selectedModel)||!(user.promptText??user.content)?.trim())
        return error('Możesz ponowić tylko ostatnią odpowiedź przy pustym polu wiadomości.');
      const text=rewindLastTurn();
      if(text===null)return;
      request.text=text;
    }
    if(type==='openSettings')return controls.open(request.key);
    if(type==='autoResume'){controls?.autoResume?.();return snapshot();}
    if(type==='favorite'){
      const entry={provider,model};
      if(!available(provider,model))return error('Model niedostępny.');
      if(!isFavorite(entry)&&favorites.length>=30)return error('Limit 30 ulubionych modeli.');
      favorites=isFavorite(entry)?favorites.filter(f=>!sameModel(f,entry)):[...favorites,entry];
      writeStore('relay.favorites.v1',favorites);
      if(modelMenu.matches(':popover-open'))void renderModelList();
      return bridge.publish({favorite:{...entry,enabled:isFavorite(entry)}});
    }
    if(type==='option'||type==='setting'){
      if(request.context!==context())return error('Ustawienia zmieniły się na komputerze. Spróbuj ponownie.');
      if(type==='option'){
        if(v.shown) controls.option(request.key,request.value);
        else { controls.optionFor(v,request.key,request.value); remember(v.chat); }
      } else {
        await controls.configure(request.key,request.value);
        const settings=await controls.settings(false);
        if(privateView())return locked();
        bridge.publish({settings});
      }
    } else if(type==='folder'){
      await controls.folder(request.key,currentConversation);
      if(privateView())return locked();
    } else if (type === 'model') {
      if (!available(provider, model)) return error('Model jest teraz niedostępny.');
      if (v.shown) {
        if(imageMode())window.relayImageMode.exit();
        chooseModel(model, provider);
      } else {
        if (provider === 'openrouter' && openrouterInfo[model]?.kind === 'image') return error('Modele obrazów działają w czacie otwartym na komputerze.');
        v.chat.assignedModel = { provider, model };
        remember(v.chat);
      }
    } else if (type === 'stop') {
      if (v.turn && request.turn === v.turn.id) stopTurn(v.turn);
    } else if (type === 'approve') {
      const pending = v.turn?.approval;
      if (!pending || String(pending.id) !== request.id) return error('Nic nie czeka teraz na zatwierdzenie.');
      if (pending.kind === 'code-mode' && request.allowed) v.turn.continueInCode = true;
      resolveApproval(request.allowed === true, v.turn);
    } else if (type === 'answer') {
      const turn = v.turn;
      const pending = turn?.question;
      if (!pending || String(pending.id) !== request.id) return error('Nic nie czeka teraz na odpowiedź.');
      if (request.skipped) resolveQuestion(turn, true);
      else {
        // Only answers that exist (an option of the question, or free text) are taken over.
        pending.questions.forEach((item, index) => {
          const given = request.answers?.[item.question];
          if (given === undefined) return;
          const labels = new Set((item.options ?? []).map((o) => o.label));
          const values = (Array.isArray(given) ? given : [given]).map(String);
          pending.selections[index] = new Set(values.filter((value) => labels.has(value)));
          pending.custom[index] = values.filter((value) => !labels.has(value)).join(', ');
        });
        resolveQuestion(turn, false);
      }
    } else if (type === 'resume') {
      if (activeTurn || typeof resumeInterrupted !== 'function' || !resumeInterrupted()) {
        return error('Nie można teraz wznowić odpowiedzi.');
      }
    } else if (type === 'send' && !v.shown) {
      if (!sendAway(v, request, findReply)) return;
      bridge.publish({ sent: true, session });
    } else if (type === 'send'||type==='regenerate') {
      if (request.context !== context())
        return error('Zmieniono model lub tryb. Sprawdź ustawienia i wyślij ponownie.');
      // A message sent while the answer is still being written waits in the queue, like one typed on the computer.
      const queuing = Boolean(activeTurn) && type === 'send';
      if (activeTurn && !queuing) return error('Poczekaj na zakończenie bieżącej odpowiedzi na komputerze.');
      if (queuing && (activeTurn.imageRetry || activeTurn.imageFlow || imageMode())) return error('Poczekaj na zakończenie bieżącej odpowiedzi na komputerze.');
      if (pendingNotes.size) return error('Na komputerze są już niewysłane notatki w polu wiadomości.');
      if (hiddenForNext || silentNext) return error('Anuluj aktywny tryb w polu wiadomości na komputerze.');
      if (!selectedModel) return error('Wybierz model przed wysłaniem wiadomości.');
      if (window.relayCurrentLimitHit?.(selectedProvider, selectedModel)) return error('Ten model osiągnął limit. Przełącz model lub poczekaj na reset.');
      if (imageMode()) {
        if (!request.text || /^[/$]/.test(request.text)) return error('W trybie obrazu wpisz opis wiadomości (bez / i $).');
        if (request.reply) return error('Tryb obrazu nie obsługuje cytowania odpowiedzi.');
        if (request.files?.length > 3) return error('Tryb obrazu obsługuje maks. 3 obrazy naraz.');
        if (request.files?.some((f) => !/^image\/(png|jpeg|webp)$/.test(f.mime) || f.bytes.length > 6 * 1024 * 1024)) {
          return error('Tryb obrazu obsługuje tylko PNG/JPEG/WebP do 6 MB.');
        }
      }
      // What is typed or attached on the computer is not the phone's business: it is kept aside while the phone's message goes out and put back.
      const kept = { text: promptField.value, files: [...attachedFiles], reply: replyTarget };
      if (kept.files.length) { clearAttachments(); }
      if (kept.reply) setReplyTarget();
      const putBack = () => {
        promptField.value = kept.text;
        for (const file of kept.files) addAttachment(file);
        if (kept.reply) setReplyTarget(kept.reply);
        updateComposer();
      };
      if(request.reply){
        const target=findReply(request.reply);
        if(!target){putBack();return error('Odpowiedź nie jest już dostępna.');}
        const text=String(target.content||'');
        setReplyTarget({text:text.slice(0,1600),preview:text.slice(0,160)});
      }
      if (request.files) {
        try {
          const files = request.files.map((f) => new File([f.bytes], f.name, { type: f.mime }));
          checkAttachmentLimits(files);
          files.forEach(addAttachment);
        } catch (e) {
          clearAttachments();
          putBack();
          return error(e?.message || 'Nieprawidłowy załącznik.');
        }
      }
      promptField.value = request.text;
      if (imageMode()) {
        void window.relayImageMode.submit(request.text).catch(() => error('Nie udało się wygenerować obrazu.'));
        putBack();
        bridge.publish({ sent: true, session });
        return snapshot();
      }
      if (type === 'send' && !queuing) {
        hiddenForNext = PHONE_NOTE;
      }
      for (const part of (Array.isArray(request.spoken) ? request.spoken : [])) window.relaySpoken?.remember(part);
      void submitPrompt({ noResume: true, literalText: true, fromMobile: type === 'send' }).catch(() =>
        error('Nie udało się wysłać wiadomości.'),
      );
      if (!activeTurn) {
        hiddenForNext = '';
        promptField.value = '';
        clearAttachments();
        setReplyTarget();
        putBack();
        return error('Nie udało się rozpocząć odpowiedzi na komputerze.');
      }
      putBack();
      if (!queuing) pendingText.set(activeTurn, request.text);
      bridge.publish({ sent: true, session });
    }
    snapshot();
  }
  bridge.listen((request) => {
    void handle(request).catch(() => error('Nie udało się wykonać operacji na komputerze.'));
  });
})();
