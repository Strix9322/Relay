'use strict';

// Provider-scoped Skills system: create, edit, import, enable/disable and invoke reusable skills
// for all providers or specific selected providers. Rendered in both Home → Skills and Settings → Skills.
(() => {
  const STORAGE_KEY = 'relay.skills.v1';
  const LEGACY_KEY = 'relay.skillInstructions.v1';
  const MAX_CONTENT = 16000;

  const FALLBACK_PROVIDERS = [
    ['claude', 'Claude Code'],
    ['codex', 'Codex'],
    ['antigravity', 'Antigravity'],
    ['deepseek', 'DeepSeek'],
    ['openrouter', 'OpenRouter'],
    ['openai', 'OpenAI'],
    ['anthropic', 'Anthropic'],
    ['gemini', 'Gemini'],
    ['xai', 'xAI'],
    ['local', 'Local'],
  ];

  function allProviders() {
    if (typeof providerInfo === 'object' && providerInfo) {
      return Object.entries(providerInfo).map(([id, info]) => [id, info?.name || id]);
    }
    return FALLBACK_PROVIDERS;
  }

  function providerLabel(id) {
    if (id === 'all') return 'All providers';
    if (typeof providerInfo === 'object' && providerInfo?.[id]?.name) return providerInfo[id].name;
    return FALLBACK_PROVIDERS.find(([key]) => key === id)?.[1] ?? id;
  }

  function slugify(value) {
    return String(value ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'skill';
  }

  function normalizeProviders(list) {
    if (!Array.isArray(list) || !list.length || list.includes('all')) return ['all'];
    const unique = [...new Set(list.map((p) => String(p).trim()).filter(Boolean))];
    return unique.length ? unique : ['all'];
  }

  function loadStore() {
    let items = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      if (Array.isArray(parsed)) items = parsed;
    } catch { /* start fresh */ }

    // One-time migration from legacy per-provider skillInstructions textarea.
    if (!items.length) {
      try {
        const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null');
        if (legacy && typeof legacy === 'object') {
          const migrated = [];
          for (const [scope, text] of Object.entries(legacy)) {
            const body = String(text ?? '').trim();
            if (!body) continue;
            const name = scope === 'all' ? 'Global Instructions' : `${providerLabel(scope)} Instructions`;
            migrated.push({
              id: crypto.randomUUID(),
              name,
              slug: slugify(name),
              description: 'Migrated from earlier skill instructions',
              content: body.slice(0, MAX_CONTENT),
              providers: scope === 'all' ? ['all'] : [scope],
              mode: 'always',
              enabled: true,
              updatedAt: Date.now(),
            });
          }
          if (migrated.length) {
            items = migrated;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
          }
        }
      } catch { /* ignore */ }
    }

    return items.map((item) => ({
      id: item.id || crypto.randomUUID(),
      name: String(item.name || 'Untitled skill').trim(),
      slug: slugify(item.slug || item.name),
      description: String(item.description || '').trim(),
      content: String(item.content || '').slice(0, MAX_CONTENT),
      providers: normalizeProviders(item.providers),
      mode: item.mode === 'manual' ? 'manual' : 'always',
      enabled: item.enabled !== false,
      updatedAt: Number(item.updatedAt) || Date.now(),
    }));
  }

  let skills = loadStore();

  function saveStore() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(skills)); } catch { /* quota */ }
    window.dispatchEvent(new Event('relay:skills-changed'));
  }

  function matchesProvider(skill, provider) {
    if (!skill?.enabled) return false;
    if (!provider || skill.providers.includes('all')) return true;
    return skill.providers.includes(provider);
  }

  function uniqueSlug(raw, ignoreId) {
    const base = slugify(raw);
    let candidate = base;
    let n = 2;
    while (skills.some((s) => s.slug === candidate && s.id !== ignoreId)) candidate = `${base}-${n++}`;
    return candidate;
  }

  function upsertSkill(draft) {
    const name = String(draft.name ?? '').trim();
    const content = String(draft.content ?? '').trim().slice(0, MAX_CONTENT);
    if (!name) throw new Error('Give the skill a name.');
    if (!content) throw new Error('Write or import instructions for the skill.');
    const id = draft.id || crypto.randomUUID();
    const entry = {
      id,
      name: name.slice(0, 80),
      slug: uniqueSlug(draft.slug || name, id),
      description: String(draft.description ?? '').trim().slice(0, 180),
      content,
      providers: normalizeProviders(draft.providers),
      mode: draft.mode === 'manual' ? 'manual' : 'always',
      enabled: draft.enabled !== false,
      updatedAt: Date.now(),
    };
    const idx = skills.findIndex((s) => s.id === id);
    if (idx >= 0) skills[idx] = entry;
    else skills.unshift(entry);
    saveStore();
    return entry;
  }

  function toggleSkill(id, enabled) {
    const item = skills.find((s) => s.id === id);
    if (!item) return;
    item.enabled = enabled !== undefined ? Boolean(enabled) : !item.enabled;
    item.updatedAt = Date.now();
    saveStore();
  }

  function removeSkill(id) {
    const idx = skills.findIndex((s) => s.id === id);
    if (idx < 0) return;
    skills.splice(idx, 1);
    saveStore();
  }

  function instructionsFor(provider) {
    return skills
      .filter((s) => s.mode === 'always' && matchesProvider(s, provider))
      .map((s) => `## Skill: ${s.name}\n${s.content}`);
  }

  function resolveCustom(slug, provider) {
    const clean = String(slug ?? '').toLowerCase().trim();
    return skills.find((s) => s.slug === clean && matchesProvider(s, provider))
      ?? skills.find((s) => s.slug === clean && s.enabled)
      ?? null;
  }

  window.relaySkills = {
    list: () => skills.map((s) => ({ ...s, providers: [...s.providers] })),
    enabledCount: () => skills.filter((s) => s.enabled).length,
    forProvider: (provider) => skills.filter((s) => matchesProvider(s, provider)),
    instructionsFor,
    resolve: resolveCustom,
    upsert: upsertSkill,
    toggle: toggleSkill,
    remove: removeSkill,
    providerLabel,
    allProviders,
  };

  // ---------- Shared UI mounted in Home → Skills and Settings → Skills ----------
  let discoveredCache = null;
  let discoveredLoading = null;

  function loadDiscovered(force = false) {
    if (!window.relayAgents?.catalog) return Promise.resolve([]);
    if (!force && discoveredCache) return Promise.resolve(discoveredCache);
    discoveredLoading ??= window.relayAgents.catalog()
      .then((list) => { discoveredCache = (list ?? []).filter((item) => item.kind === 'skill'); return discoveredCache; })
      .catch(() => [])
      .finally(() => { discoveredLoading = null; });
    return discoveredLoading;
  }

  function el(tag, className = '', ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }

  function icon(name) {
    const node = el('i', 'ph ph-' + name);
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function useSkillInChat(token, closeContext) {
    if (typeof activeTurn !== 'undefined' && activeTurn) {
      window.showToast?.('Wait for the current reply to finish.', { key: 'skill-busy' });
      return;
    }
    if (closeContext === 'settings') {
      const dlg = document.getElementById('settings-dialog');
      if (dlg?.open) dlg.close();
    } else if (closeContext === 'home') {
      document.getElementById('tab-overview')?.click();
    }
    if (typeof closeComposerTools === 'function') closeComposerTools();
    const field = document.getElementById('prompt');
    if (field) {
      field.value = `$${token} ${field.value.replace(/^\$[^\s]+\s*/u, '')}`;
      field.focus();
      if (typeof updateComposer === 'function') updateComposer();
    }
  }

  function parseMarkdownSkill(filename, raw) {
    const text = String(raw ?? '').trim();
    let name = filename.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ');
    let description = '';
    let content = text;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
    if (fm) {
      const meta = fm[1];
      const n = /^name:\s*(.+)$/m.exec(meta);
      const d = /^description:\s*(.+)$/m.exec(meta);
      if (n) name = n[1].trim().replace(/^['"]|['"]$/g, '');
      if (d) description = d[1].trim().replace(/^['"]|['"]$/g, '');
      content = fm[2].trim();
    } else {
      const h1 = /^#\s+(.+)$/m.exec(text);
      if (h1) name = h1[1].trim();
    }
    return { name: name.slice(0, 80) || 'Imported skill', description: description.slice(0, 180), content: content.slice(0, MAX_CONTENT) };
  }

  const mounts = new Map();

  function renderMount(bodyEl, opts = {}) {
    let state = mounts.get(bodyEl);
    if (!state) {
      state = { filterProvider: 'all', search: '', editing: null, context: opts.context || 'settings' };
      mounts.set(bodyEl, state);
    }
    if (opts.context) state.context = opts.context;
    if (opts.searchQuery !== undefined) state.search = opts.searchQuery;

    const query = String(state.search || '').trim().toLowerCase();
    const providerList = allProviders();

    const root = el('div', 'skills-manager');
    if (state.context === 'home') root.dataset.context = 'home';

    // Top bar: intro + actions
    const topBar = el('div', 'skills-top');
    const intro = el('p', 'skills-intro',
      'Reusable instructions for all providers or only selected ones. Active skills apply automatically; on-demand skills run with ',
      el('code', '', '$skill'), '.');

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.md,.markdown,.txt,text/markdown,text/plain';
    fileInput.hidden = true;
    fileInput.addEventListener('change', async () => {
      const [file] = fileInput.files;
      fileInput.value = '';
      if (!file) return;
      try {
        if (file.size > MAX_CONTENT * 4) throw new Error('File is too large.');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        const parsed = parseMarkdownSkill(file.name, text);
        state.editing = {
          id: null,
          name: parsed.name,
          description: parsed.description,
          content: parsed.content,
          providers: state.filterProvider === 'all' || state.filterProvider === '__global__' ? ['all'] : [state.filterProvider],
          mode: 'always',
          enabled: true,
        };
        renderMount(bodyEl, opts);
      } catch (err) {
        window.showToast?.(err instanceof TypeError ? 'Choose a UTF-8 Markdown or text file.' : (err.message || 'Could not import file.'), { key: 'skill-err', kind: 'error' });
      }
    });

    const topActions = el('div', 'skills-top-actions');
    const importBtn = el('button', 'skills-btn', icon('upload-simple'), 'Import .md');
    importBtn.type = 'button';
    importBtn.addEventListener('click', () => fileInput.click());

    const newBtn = el('button', 'skills-btn primary', icon('plus'), 'New skill');
    newBtn.type = 'button';
    newBtn.addEventListener('click', () => {
      state.editing = {
        id: null,
        name: '',
        description: '',
        content: '',
        providers: state.filterProvider === 'all' || state.filterProvider === '__global__' ? ['all'] : [state.filterProvider],
        mode: 'always',
        enabled: true,
      };
      renderMount(bodyEl, opts);
      bodyEl.querySelector('.skills-editor input[name="name"]')?.focus();
    });
    topActions.append(fileInput, importBtn, newBtn);
    topBar.append(intro, topActions);
    root.append(topBar);

    // Search bar (inside Settings; Home already has its top search bar)
    if (state.context !== 'home') {
      const searchWrap = el('label', 'skills-search', icon('magnifying-glass'));
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.placeholder = 'Search skills…';
      searchInput.value = state.search;
      searchInput.autocomplete = 'off';
      searchInput.spellcheck = false;
      searchInput.addEventListener('input', () => {
        state.search = searchInput.value;
        renderMount(bodyEl, opts);
        const again = bodyEl.querySelector('.skills-search input');
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
      });
      searchWrap.append(searchInput);
      root.append(searchWrap);
    }

    // Provider filter bar
    const filterBar = el('div', 'skills-filters');
    const usedProviders = new Set();
    for (const s of skills) for (const p of s.providers) if (p !== 'all') usedProviders.add(p);
    for (const d of discoveredCache ?? []) if (d.provider) usedProviders.add(d.provider);
    const chipDefs = [
      ['all', 'All', skills.length],
      ['__global__', 'All providers', skills.filter((s) => s.providers.includes('all')).length],
      ...providerList
        .filter(([id]) => usedProviders.has(id) || ['claude', 'codex', 'antigravity', 'deepseek', 'openrouter'].includes(id))
        .map(([id, name]) => [id, name, skills.filter((s) => s.providers.includes(id)).length]),
    ];
    for (const [id, label, count] of chipDefs) {
      const chip = el('button', 'skills-filter-chip', label, count ? el('small', '', String(count)) : null);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(state.filterProvider === id));
      chip.addEventListener('click', () => {
        state.filterProvider = id;
        renderMount(bodyEl, opts);
      });
      filterBar.append(chip);
    }
    root.append(filterBar);

    // Inline editor (create / edit)
    if (state.editing) {
      const draft = state.editing;
      const form = el('form', 'skills-editor');
      const head = el('div', 'skills-editor-head',
        el('strong', '', draft.id ? 'Edit skill' : 'Create skill'),
        el('span', 'skills-slug-preview', '$' + slugify(draft.name || 'skill')));

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.name = 'name';
      nameInput.className = 'resource-input';
      nameInput.placeholder = 'Skill name (e.g. Code Review, Polish Writer, SQL Expert)';
      nameInput.maxLength = 80;
      nameInput.value = draft.name;
      nameInput.required = true;
      nameInput.addEventListener('input', () => {
        draft.name = nameInput.value;
        head.querySelector('.skills-slug-preview').textContent = '$' + slugify(draft.name || 'skill');
      });

      const descInput = document.createElement('input');
      descInput.type = 'text';
      descInput.className = 'resource-input';
      descInput.placeholder = 'Short description (optional)';
      descInput.maxLength = 180;
      descInput.value = draft.description;
      descInput.addEventListener('input', () => { draft.description = descInput.value; });

      // Provider scope multi-select pills
      const scopeWrap = el('div', 'skills-field');
      scopeWrap.append(el('span', 'skills-field-label', 'Applies to providers'));
      const pills = el('div', 'skills-provider-pills');
      const renderPills = () => {
        const isAll = draft.providers.includes('all');
        const items = [['all', 'All providers'], ...providerList];
        pills.replaceChildren(...items.map(([id, label]) => {
          const selected = id === 'all' ? isAll : (!isAll && draft.providers.includes(id));
          const btn = el('button', 'skills-provider-pill', id === 'all' ? icon('globe-simple') : null, label);
          btn.type = 'button';
          btn.setAttribute('aria-pressed', String(selected));
          btn.addEventListener('click', () => {
            if (id === 'all') {
              draft.providers = ['all'];
            } else {
              const next = new Set(draft.providers.filter((p) => p !== 'all'));
              if (next.has(id)) next.delete(id); else next.add(id);
              draft.providers = next.size ? [...next] : ['all'];
            }
            renderPills();
          });
          return btn;
        }));
      };
      renderPills();
      scopeWrap.append(pills);

      // Activation mode
      const modeWrap = el('div', 'skills-field');
      modeWrap.append(el('span', 'skills-field-label', 'Activation'));
      const modeRow = el('div', 'skills-mode-row');
      const modeDefs = [
        ['always', 'Always active', 'Automatically included for selected providers'],
        ['manual', 'On-demand ($skill)', 'Only runs when you type $' + slugify(draft.name || 'skill')],
      ];
      const renderModes = () => {
        modeRow.replaceChildren(...modeDefs.map(([val, title, hint]) => {
          const btn = el('button', 'skills-mode-card', el('strong', '', title), el('small', '', hint));
          btn.type = 'button';
          btn.setAttribute('aria-pressed', String(draft.mode === val));
          btn.addEventListener('click', () => { draft.mode = val; renderModes(); });
          return btn;
        }));
      };
      renderModes();
      modeWrap.append(modeRow);

      // Instructions body
      const bodyWrap = el('div', 'skills-field');
      const bodyHead = el('div', 'skills-field-head', el('span', 'skills-field-label', 'Instructions (Markdown)'));
      const loadFileBtn = el('button', 'skills-link-btn', icon('file-text'), 'Load from file');
      loadFileBtn.type = 'button';
      const draftFile = document.createElement('input');
      draftFile.type = 'file';
      draftFile.accept = '.md,.markdown,.txt,text/markdown,text/plain';
      draftFile.hidden = true;
      loadFileBtn.addEventListener('click', () => draftFile.click());
      draftFile.addEventListener('change', async () => {
        const [f] = draftFile.files;
        draftFile.value = '';
        if (!f) return;
        try {
          const txt = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()).trim();
          if (!txt) return;
          draft.content = [draft.content.trimEnd(), txt].filter(Boolean).join('\n\n').slice(0, MAX_CONTENT);
          contentInput.value = draft.content;
        } catch {
          window.showToast?.('Choose a UTF-8 Markdown or text file.', { key: 'skill-err', kind: 'error' });
        }
      });
      bodyHead.append(draftFile, loadFileBtn);

      const contentInput = document.createElement('textarea');
      contentInput.className = 'resource-input settings-text skills-textarea';
      contentInput.rows = 6;
      contentInput.maxLength = MAX_CONTENT;
      contentInput.placeholder = 'Write clear instructions, rules, tone, or workflows for this skill…';
      contentInput.value = draft.content;
      contentInput.required = true;
      contentInput.addEventListener('input', () => { draft.content = contentInput.value; });
      bodyWrap.append(bodyHead, contentInput);

      const foot = el('div', 'skills-editor-foot');
      const errMsg = el('span', 'skills-error');
      const cancelBtn = el('button', 'skills-btn', 'Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { state.editing = null; renderMount(bodyEl, opts); });
      const saveBtn = el('button', 'skills-btn primary', icon('check'), draft.id ? 'Save changes' : 'Create skill');
      saveBtn.type = 'submit';
      foot.append(errMsg, cancelBtn, saveBtn);

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        try {
          upsertSkill(draft);
          state.editing = null;
          window.showToast?.('Skill saved.', { key: 'skill-saved', duration: 2200 });
          renderMount(bodyEl, opts);
        } catch (error) {
          errMsg.textContent = error.message || 'Could not save skill.';
        }
      });

      form.append(head, nameInput, descInput, scopeWrap, modeWrap, bodyWrap, foot);
      root.append(form);
    }

    // Filtered custom skills
    const shown = skills.filter((s) => {
      if (state.filterProvider === '__global__' && !s.providers.includes('all')) return false;
      if (state.filterProvider !== 'all' && state.filterProvider !== '__global__' && !s.providers.includes(state.filterProvider) && !s.providers.includes('all')) return false;
      if (query) {
        const hay = `${s.name} ${s.slug} ${s.description} ${s.content} ${s.providers.map(providerLabel).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const customSection = el('section', 'skills-group');
    customSection.append(el('div', 'skills-group-head',
      el('h4', '', 'Your skills'),
      el('small', '', `${shown.length} ${shown.length === 1 ? 'skill' : 'skills'}`)));

    if (!shown.length) {
      const empty = el('div', 'skills-empty',
        el('div', 'skills-empty-icon', icon('sparkle')),
        el('strong', '', skills.length ? 'No matching skills' : 'No custom skills yet'),
        el('p', '', skills.length
          ? 'Try clearing your search or switching the provider filter.'
          : 'Create reusable instructions for all providers or specific ones like Claude, Codex or DeepSeek.'));
      if (!skills.length && !state.editing) {
        const cta = el('button', 'skills-btn primary', icon('plus'), 'Create your first skill');
        cta.type = 'button';
        cta.addEventListener('click', () => newBtn.click());
        empty.append(cta);
      }
      customSection.append(empty);
    } else {
      const list = el('div', 'skills-cards');
      for (const item of shown) {
        const card = el('article', 'skill-card');
        if (!item.enabled) card.dataset.disabled = 'true';

        const header = el('div', 'skill-card-head');
        const titleWrap = el('div', 'skill-card-title');
        titleWrap.append(
          el('strong', '', item.name),
          el('code', 'skill-slug', '$' + item.slug),
          el('span', 'skill-mode-badge', item.mode === 'always' ? 'Always' : 'On-demand'));

        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.className = 'switch';
        toggle.checked = item.enabled;
        toggle.setAttribute('aria-label', `Enable ${item.name}`);
        toggle.addEventListener('change', () => toggleSkill(item.id, toggle.checked));

        header.append(titleWrap, toggle);

        const desc = el('p', 'skill-card-desc', item.description || item.content.replace(/\s+/g, ' ').slice(0, 140));

        const foot = el('div', 'skill-card-foot');
        const badges = el('div', 'skill-badges');
        for (const p of item.providers) {
          badges.append(el('span', 'skill-provider-badge' + (p === 'all' ? ' all' : ''), providerLabel(p)));
        }

        const actions = el('div', 'skill-card-actions');
        const useBtn = el('button', 'skills-btn subtle', icon('play'), 'Use');
        useBtn.type = 'button';
        useBtn.title = `Insert $${item.slug} in chat`;
        useBtn.addEventListener('click', () => useSkillInChat(item.slug, state.context));

        const editBtn = el('button', 'icon-button', icon('pencil-simple'));
        editBtn.type = 'button';
        editBtn.title = 'Edit skill';
        editBtn.setAttribute('aria-label', `Edit ${item.name}`);
        editBtn.addEventListener('click', () => {
          state.editing = { ...item, providers: [...item.providers] };
          renderMount(bodyEl, opts);
        });

        const delBtn = el('button', 'icon-button', icon('trash'));
        delBtn.type = 'button';
        delBtn.title = 'Delete skill';
        delBtn.setAttribute('aria-label', `Delete ${item.name}`);
        delBtn.addEventListener('click', () => removeSkill(item.id));

        actions.append(useBtn, editBtn, delBtn);
        foot.append(badges, actions);
        card.append(header, desc, foot);
        list.append(card);
      }
      customSection.append(list);
    }
    root.append(customSection);

    // Discovered CLI skills (Claude, Codex, Antigravity SKILL.md)
    const cliSection = el('section', 'skills-group');
    const refreshBtn = el('button', 'skills-link-btn', icon('arrows-clockwise'), 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      void loadDiscovered(true).then(() => renderMount(bodyEl, opts));
    });
    const cliItems = (discoveredCache ?? []).filter((item) => {
      if (state.filterProvider === '__global__') return false;
      if (state.filterProvider !== 'all' && item.provider !== state.filterProvider) return false;
      if (query && !`${item.name} ${item.provider} ${providerLabel(item.provider)}`.toLowerCase().includes(query)) return false;
      return true;
    });
    cliSection.append(el('div', 'skills-group-head',
      el('h4', '', 'Installed on device (SKILL.md)'),
      el('small', '', discoveredCache ? `${cliItems.length} found` : 'Scanning…'),
      refreshBtn));

    if (!discoveredCache) {
      cliSection.append(el('p', 'skills-note', 'Scanning Claude Code, Codex and Antigravity skill folders…'));
      void loadDiscovered(false).then(() => { if (bodyEl.isConnected) renderMount(bodyEl, opts); });
    } else if (!cliItems.length) {
      cliSection.append(el('p', 'skills-note', 'No matching SKILL.md files found for this filter.'));
    } else {
      const cliList = el('ul', 'skills-cli-list');
      for (const item of cliItems) {
        const li = el('li', 'skills-cli-row');
        const use = el('button', 'skills-btn subtle', icon('play'), 'Use');
        use.type = 'button';
        use.addEventListener('click', () => useSkillInChat(item.key, state.context));
        li.append(
          icon('books'),
          el('span', 'skills-cli-name', item.name),
          el('span', 'skill-provider-badge', providerLabel(item.provider)),
          use);
        cliList.append(li);
      }
      cliSection.append(cliList);
    }
    root.append(cliSection);

    bodyEl.replaceChildren(root);
  }

  function refreshAllMounts() {
    for (const [bodyEl, state] of mounts) {
      if (!bodyEl.isConnected) { mounts.delete(bodyEl); continue; }
      if (bodyEl.offsetParent !== null) renderMount(bodyEl, { context: state.context });
    }
  }

  window.addEventListener('relay:skills-changed', refreshAllMounts);

  window.relaySkillsUI = {
    render: (opts) => {
      if (opts?.bodyEl) renderMount(opts.bodyEl, opts);
    },
  };
})();
