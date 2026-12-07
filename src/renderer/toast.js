// Notifications that slide in from the top of the window. They live in the top layer (a manual
// popover) so they stay visible above open dialogs.
(() => {
  const host = document.createElement('div');
  host.id = 'toasts';
  host.setAttribute('popover', 'manual');
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Notifications');
  document.body.append(host);
  const live = document.createElement('div');
  live.className = 'sr-only';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  document.body.append(live);
  const items = new Map();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const problem = /cannot|can't|could not|couldn't|failed|error|unavailable|invalid|unsupported|exceeds|denied|not found|no longer|wait for|limit|up to|unable|disabled|choose a/i;

  function sync() {
    if (items.size && !host.matches(':popover-open')) { try { host.showPopover(); } catch { /* already open */ } }
    if (!items.size && host.matches(':popover-open')) { try { host.hidePopover(); } catch { /* already closed */ } }
  }

  function dismiss(key) {
    const item = items.get(key);
    if (!item) return;
    items.delete(key);
    clearTimeout(item.timer);
    const done = () => { item.node.remove(); sync(); };
    if (reduced()) { done(); return; }
    item.node.classList.add('leaving');
    item.node.addEventListener('animationend', done, { once: true });
    setTimeout(done, 400);
  }

  function showToast(message, { kind, key = String(message), duration, parts } = {}) {
    const text = String(message ?? '').trim();
    if (!text) { dismiss(key); return; }
    const level = kind ?? (problem.test(text) ? 'error' : 'info');
    const setBody = (el) => {
      if (Array.isArray(parts) && parts.length) el.replaceChildren(...parts);
      else el.textContent = text;
    };
    const existing = items.get(key);
    if (existing) { setBody(existing.node.querySelector('.toast-text')); existing.node.dataset.kind = level; arm(existing, key, duration ?? (level === 'error' ? 9000 : 5000)); return; }
    const node = document.createElement('div');
    node.className = 'toast';
    node.dataset.kind = level;
    const icon = document.createElement('i');
    icon.className = level === 'error' ? 'ph-fill ph-warning-circle' : 'ph-fill ph-info';
    icon.setAttribute('aria-hidden', 'true');
    const body = document.createElement('p');
    body.className = 'toast-text';
    setBody(body);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-button toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
    close.addEventListener('click', () => dismiss(key));
    node.append(icon, body, close);
    const item = { node, timer: 0 };
    items.set(key, item);
    node.addEventListener('pointerenter', () => clearTimeout(item.timer));
    node.addEventListener('pointerleave', () => arm(item, key, 2500));
    host.prepend(node);
    while (items.size > 4) dismiss(items.keys().next().value);
    sync();
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = text; });
    arm(item, key, duration ?? (level === 'error' ? 9000 : 5000));
  }
  function arm(item, key, duration) {
    clearTimeout(item.timer);
    item.timer = setTimeout(() => dismiss(key), duration);
  }

  window.showToast = showToast;
  window.dismissToast = dismiss;
})();
