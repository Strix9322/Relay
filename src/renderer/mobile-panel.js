(() => {
  const api = window.relayMobile;
  if (!api?.onStatus) return;
  const get = (name) => document.getElementById('mobile-' + name);
  const button = document.getElementById('bar-mobile');
  const panel = get('panel');
  let paired = false;
  function place() {
    const rect = button.getBoundingClientRect();
    panel.style.left =
      Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px';
    panel.style.top = rect.bottom + 8 + 'px';
  }
  panel.addEventListener('toggle', () => {
    const open = panel.matches(':popover-open');
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      place();
      api.control('status');
    }
  });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) place();
  });
  panel.addEventListener('click', (event) => {
    const action = event.target.closest('[data-mobile]')?.dataset.mobile;
    if (action) api.control(action);
  });
  const keepAwakeBtn = get('keep-awake');
  keepAwakeBtn?.addEventListener('click', () => api.control('keep-awake'));
  const renderKeepAwake = (on) => {
    if (!keepAwakeBtn) return;
    const active = Boolean(on);
    keepAwakeBtn.setAttribute('aria-pressed', String(active));
    keepAwakeBtn.title = active
      ? 'Keeping computer awake until session ends (click to allow sleep)'
      : 'Keep computer awake until session ends';
    keepAwakeBtn.setAttribute('aria-label', keepAwakeBtn.title);
    const icon = keepAwakeBtn.querySelector('i');
    if (icon) icon.className = active ? 'ph-fill ph-coffee' : 'ph ph-coffee';
  };
  // The user's own Cloudflare tunnel: the same address every time. The token is saved encrypted and is never shown again.
  const stableHost = document.getElementById('mobile-stable-host');
  const stableToken = document.getElementById('mobile-stable-token');
  const stableStatus = document.getElementById('mobile-stable-status');
  const showStable = (config) => {
    stableHost.value = config.host;
    stableToken.value = '';
    stableToken.placeholder = config.hasToken ? 'Token saved. Enter a new one to replace it' : 'Tunnel token';
    stableStatus.textContent = config.hasToken ? 'Wi-Fi + Cloudflare now uses ' + config.host : '';
  };
  api.stableGet?.().then(showStable, () => {});
  const stableFail = (error) => { stableStatus.textContent = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''); };
  document.getElementById('mobile-stable-save')?.addEventListener('click', () => {
    api.stableSet({ host: stableHost.value, token: stableToken.value }).then(showStable, stableFail);
  });
  document.getElementById('mobile-stable-clear')?.addEventListener('click', () => {
    api.stableClear().then(showStable, stableFail);
  });
  const bytes = (n) =>
    n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  api.onStatus((state) => {
    if (state.toggle) return button.click();
    if ('keepAwake' in state) renderKeepAwake(state.keepAwake);
    const previous = window.relayPhoneDevice;
    const connected = Boolean(state.connected);
    if (state.device !== previous?.name || connected !== Boolean(previous?.connected)) {
      window.relayPhoneDevice = state.device ? { name: state.device, connected } : null;
      window.dispatchEvent(new Event('relay:device-status'));
    }
    const active = Boolean(state.device);
    if (active && state.connected && !paired && panel.matches(':popover-open')) panel.hidePopover();
    paired = active;
    button.dataset.state = state.connected
      ? 'online'
      : active
        ? 'offline'
        : state.qr || state.starting
          ? 'pairing'
          : '';
    button.title = active
      ? state.device + (state.connected ? ' · Connected' : ' · Disconnected')
      : 'Relay Mobile (Ctrl+Shift+M)';
    get('name').textContent = state.device || 'Relay Mobile';
    get('status').textContent =
      state.error ||
      (active
        ? state.connected
          ? 'Connected · ' + (state.local ? 'Wi-Fi' : 'Cloudflare')
          : 'Disconnected · Waiting for phone'
        : state.starting
          ? 'Starting…'
          : state.via || 'Pair your phone');
    get('options').hidden = Boolean(active || state.qr || state.starting);
    get('disconnect').hidden = !get('options').hidden;
    get('disconnect').textContent = active ? 'Disconnect' : 'Cancel pairing';
    get('qr').hidden = get('hint').hidden = !state.qr;
    if (state.qr) get('qr').src = state.qr;
    else get('qr').removeAttribute('src');
    get('stats').hidden = !active;
    if (active) {
      const values = [
        formatWorkDuration(Date.now() - state.since),
        state.messages,
        bytes(state.sent),
        bytes(state.received),
      ];
      get('stats')
        .querySelectorAll('dd')
        .forEach((el, i) => {
          el.textContent = values[i];
        });
    }
  });
})();
