// Titlebar update pill and compact changelog popover for Relay auto-updates.
(() => {
  const api = window.relayApp;
  const btn = document.getElementById('app-update-btn');
  const pillLabel = document.getElementById('app-update-pill-label');
  const pop = document.getElementById('app-update-pop');
  const sub = document.getElementById('app-update-sub');
  const list = document.getElementById('app-update-list');
  const progressBox = document.getElementById('app-update-progress');
  const barFill = document.getElementById('app-update-bar-fill');
  const statusEl = document.getElementById('app-update-status');
  const errorEl = document.getElementById('app-update-error');
  const closeBtn = document.getElementById('app-update-close');
  const laterBtn = document.getElementById('app-update-later');
  const installBtn = document.getElementById('app-update-install');
  if (!api?.onUpdate || !btn || !pop) return;

  let current = null;

  function relativeTime(iso) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (sec < 60) return 'just now';
    const min = Math.round(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.round(hr / 24);
    return `${day}d ago`;
  }

  function positionPopover() {
    const rect = btn.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    pop.style.top = Math.round(rect.bottom + 6) + 'px';
    pop.style.left = Math.round(left) + 'px';
  }

  function render(state) {
    current = state;
    const busy = state?.phase === 'downloading' || state?.phase === 'installing' || state?.phase === 'restarting';
    const show = Boolean(state?.available || busy || (state?.phase === 'error' && state?.commits?.length));
    btn.hidden = !show;
    if (!show) {
      if (pop.matches(':popover-open')) pop.hidePopover();
      return;
    }

    const commits = Array.isArray(state.commits) ? state.commits : [];
    const count = commits.length;
    btn.classList.toggle('busy', busy);
    if (state.phase === 'downloading') {
      pillLabel.textContent = Number.isFinite(state.percent) ? `${state.percent}%` : 'Downloading…';
    } else if (state.phase === 'installing') {
      pillLabel.textContent = 'Installing…';
    } else if (state.phase === 'restarting') {
      pillLabel.textContent = 'Restarting…';
    } else {
      pillLabel.textContent = 'Update available';
    }

    const fromSha = state.currentSha ? state.currentSha.slice(0, 7) : '';
    const toSha = state.latestSha ? state.latestSha.slice(0, 7) : '';
    const countLabel = `${count} new ${count === 1 ? 'commit' : 'commits'}`;
    sub.textContent = fromSha && toSha ? `${countLabel} · ${fromSha} → ${toSha}` : countLabel;

    list.replaceChildren(...commits.map((c) => {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'update-commit-title';
      title.textContent = c.title;
      const meta = document.createElement('span');
      meta.className = 'update-commit-meta';
      const sha = document.createElement('code');
      sha.textContent = c.sha;
      const age = relativeTime(c.date);
      meta.append(sha);
      if (age) meta.append(document.createTextNode(' · ' + age));
      li.append(title, meta);
      return li;
    }));

    progressBox.hidden = !busy;
    if (busy) {
      const pct = Number.isFinite(state.percent) ? state.percent : 35;
      barFill.style.width = `${Math.max(4, Math.min(100, pct))}%`;
      barFill.classList.toggle('indeterminate', !Number.isFinite(state.percent));
      statusEl.textContent = state.phase === 'downloading'
        ? (Number.isFinite(state.percent) ? `Downloading update… ${state.percent}%` : 'Downloading update…')
        : state.phase === 'installing'
          ? 'Applying update…'
          : 'Restarting Relay…';
    }

    errorEl.hidden = !state.error;
    errorEl.textContent = state.error || '';

    installBtn.disabled = busy;
    laterBtn.disabled = busy;
    installBtn.textContent = state.phase === 'restarting'
      ? 'Restarting…'
      : busy
        ? 'Updating…'
        : 'Update & Restart';
  }

  pop.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') positionPopover();
  });
  window.addEventListener('resize', () => {
    if (pop.matches(':popover-open')) positionPopover();
  });

  closeBtn?.addEventListener('click', () => { if (pop.matches(':popover-open')) pop.hidePopover(); });
  laterBtn?.addEventListener('click', () => { if (pop.matches(':popover-open')) pop.hidePopover(); });

  installBtn?.addEventListener('click', async () => {
    if (!current || installBtn.disabled) return;
    try {
      // Persist any open chats & tabs cleanly before restarting.
      if (typeof saveConversations === 'function') await saveConversations();
    } catch { /* best effort */ }
    void api.installUpdate?.();
  });

  api.onUpdate(render);
})();
