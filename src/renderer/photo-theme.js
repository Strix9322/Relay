// Dresses the Photo Editor (miniPaint, in an iframe) in Relay's own look: its colour variables take the values of the
// Relay theme on screen, and its controls get Relay's font, radii and flat buttons. It follows every theme change.
(() => {
  const token = (name, fallback) => getComputedStyle(document.body).getPropertyValue(name).trim()
    || getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const mix = (a, b, amount) => `color-mix(in srgb, ${a} ${amount}%, ${b})`;

  function variables() {
    const t = {
      workspace: token('--workspace-bg', '#0d0d0d'), s1: token('--surface-1', '#0f0f0f'), s2: token('--surface-2', '#161616'),
      s3: token('--surface-3', '#1f1f1f'), hover: token('--surface-hover', '#262626'), line: token('--line', '#2c2c2c'),
      strong: token('--line-strong', '#3a3a3a'), text: token('--text', '#f2f2f2'), muted: token('--text-muted', '#a3a3a3'),
      accent: token('--accent', '#aaff00'), ink: token('--accent-ink', '#152000'), danger: token('--danger', '#ff6b7a'), success: token('--success', '#4ade80'),
    };
    // Light themes need dark icons; miniPaint's icons are black and get inverted on dark backgrounds.
    const light = (() => {
      // A colour may be color-mix(); the computed value of an element would then be color(srgb 0..1 …). A painted pixel
      // is plain 0-255 RGB whatever the notation.
      const probe = document.createElement('i');
      probe.style.color = t.s1;
      document.body.append(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#000';
      ctx.fillStyle = resolved;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return (0.299 * r + 0.587 * g + 0.114 * b) > 140;
    })();
    return {
      '--background': t.workspace,
      '--text-color': t.text, '--text-color-muted': t.muted, '--text-color-red': t.danger, '--text-color-green': t.success,
      '--text-color-blue': mix(t.accent, t.text, 60), '--link-color': t.accent,
      '--section-background-color': t.s1, '--area-background-color': t.workspace, '--block-background-color': t.s1,
      '--header-background-color': t.s1,
      '--button-background-color': t.s2, '--button-background-color-hover': t.hover, '--button-background-color-active': t.s3,
      '--button-shadow-color': 'transparent', '--button-text-color-active': t.accent, '--button-border-radius': '7px',
      '--button-toggle-background-color': t.s3, '--button-toggle-background-color-hover': t.hover,
      '--input-background-color': t.s2, '--input-background-color-hover': t.hover, '--input-text-color': t.text,
      '--input-border-color': t.strong, '--input-border-color-active': t.accent, '--input-border-radius': '7px', '--input-group-border-color': t.line,
      '--menu-background-color': t.s1, '--menu-text-color': t.text,
      '--menu-icons-filter': light ? 'none' : 'invert(1)', '--menu-icons-filter-active': light ? 'invert(1)' : 'none',
      '--menu-dropdown-background-color': t.s2, '--menu-dropdown-text-color': t.text, '--menu-dropdown-text-muted-color': t.muted,
      '--menu-dropdown-hover-background-color': t.hover, '--menu-dropdown-hover-text-color': t.text,
      '--menu-dropdown-border-color': t.strong, '--menu-dropdown-divider-color': t.line,
      '--background-color-active': mix(t.accent, t.s2, 22), '--background-color-hover': t.hover, '--text-color-active': t.accent,
      '--border-color': t.line, '--scrollbar-track-color': t.s1, '--scrollbar-thumb-color': t.strong,
      '--mobile-menu-toggle-filter': light ? 'none' : 'invert(1)',
    };
  }

  // Shape and type: the colours come from the variables above.
  const css = `
    body.theme-relay, body.theme-relay button, body.theme-relay input, body.theme-relay select, body.theme-relay textarea {
      font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif !important; }
    body.theme-relay { font-size: 1.3rem; }
    body.theme-relay button, body.theme-relay input[type="button"] {
      border: 1px solid var(--input-border-color) !important; box-shadow: none !important; background-image: none !important; }
    body.theme-relay button:hover:not(:disabled), body.theme-relay input[type="button"]:hover:not(:disabled) { background-color: var(--button-background-color-hover) !important; color: var(--text-color) !important; }
    body.theme-relay button[aria-pressed="true"], body.theme-relay .active, body.theme-relay .selected {
      box-shadow: inset 0 0 0 1px var(--link-color) !important; }
    body.theme-relay .logo { display: none !important; }
    body.theme-relay .main_menu, body.theme-relay .submenu { border-bottom: 1px solid var(--border-color); }
    body.theme-relay .sidebar_left { border-right: 1px solid var(--border-color); }
    body.theme-relay .sidebar_right { border-left: 1px solid var(--border-color); }
    body.theme-relay .sidebar_right .block, body.theme-relay .sidebar_right section { border-radius: 10px; border: 1px solid var(--border-color); overflow: hidden; }
    body.theme-relay .sidebar_right h2, body.theme-relay .sidebar_right .block h2 { background: transparent !important; font-weight: 600; font-size: 1.25rem; letter-spacing: .02em; color: var(--text-color-muted) !important; }
    body.theme-relay .sidebar_left .item, body.theme-relay #tools_container > * { border-radius: 7px !important; }
    body.theme-relay #tools_container .active, body.theme-relay #tools_container [aria-pressed="true"] { background-color: var(--background-color-active) !important; }
    body.theme-relay input[type="range"] { accent-color: var(--link-color); }
    body.theme-relay .popup, body.theme-relay .alertify .ajs-dialog { border: 1px solid var(--input-border-color) !important; border-radius: 12px !important; background: var(--section-background-color) !important; color: var(--text-color) !important; box-shadow: 0 18px 50px rgba(0,0,0,.45) !important; }
    body.theme-relay .main_menu .dropdown, body.theme-relay [role="menu"] { border-radius: 10px !important; box-shadow: 0 12px 32px rgba(0,0,0,.4) !important; }
    /* ----- Photoshop-like workspace: menu, options bar, tools | document | panels, status bar ----- */
    body.theme-relay .wrapper { top: 30px !important; bottom: 0 !important; grid-template-columns: 46px minmax(0, 1fr) 292px !important;
      grid-template-rows: 38px 30px minmax(0, 1fr) 24px !important;
      grid-template-areas: "submenu submenu submenu" "sidebar_left doctabs sidebar_right" "sidebar_left main sidebar_right" "status status status" !important; }
    body.theme-relay .main_menu { height: 30px; background: var(--menu-background-color) !important; }
    body.theme-relay .submenu { margin: 0 !important; padding: 0 8px; background: var(--section-background-color) !important; }
    body.theme-relay .attributes { width: auto !important; flex: 1; margin: 0 !important; padding: 0 4px !important; min-height: 0 !important; height: 38px; align-items: center; background: transparent !important; }
    body.theme-relay .attributes .item { margin-right: 14px; font-size: 1.2rem; }
    body.theme-relay .attributes input[type="number"] { height: 24px; }
    body.theme-relay .relay_doc_tabs { grid-area: doctabs; display: flex; align-items: flex-end; padding: 0 8px; background: var(--section-background-color); border-bottom: 1px solid var(--border-color); }
    body.theme-relay .relay_doc_tab { padding: 6px 14px 5px; border: 1px solid var(--border-color); border-bottom: 0; border-radius: 7px 7px 0 0; background: var(--area-background-color);
      color: var(--text-color); font-size: 1.2rem; white-space: nowrap; box-shadow: inset 0 2px 0 var(--link-color); }
    body.theme-relay .middle_area { grid-area: main; background: var(--area-background-color) !important; }
    body.theme-relay #canvas_wrapper { box-shadow: 0 0 0 1px rgba(0,0,0,.5), 0 10px 40px rgba(0,0,0,.45); }
    /* tools: one narrow column of icons, the active one marked */
    body.theme-relay .sidebar_left { width: 46px !important; margin: 0 !important; padding: 6px 0 !important; flex-direction: column !important; flex-wrap: nowrap !important;
      align-items: center; gap: 2px; max-height: none !important; height: 100%; background: var(--section-background-color) !important; border-right: 1px solid var(--border-color); }
    body.theme-relay .sidebar_left .item { width: 34px !important; height: 30px !important; margin: 0 !important; flex: none; border-radius: 7px !important; background: transparent !important; }
    body.theme-relay .sidebar_left .item:after { background-size: 18px 18px; opacity: .85; }
    body.theme-relay .sidebar_left .item:hover { background: var(--background-color-hover) !important; }
    body.theme-relay .sidebar_left .item.active { background: var(--button-toggle-background-color) !important; box-shadow: inset 2px 0 0 var(--link-color); }
    body.theme-relay .sidebar_left .item.active:after { filter: var(--menu-icons-filter) !important; opacity: 1; }
    /* panels on the right: Color, Properties, Layers (takes the room), Navigator */
    body.theme-relay .sidebar_right { display: flex !important; flex-direction: column; gap: 0; width: 292px !important; padding: 0 !important; margin: 0 !important; overflow: hidden !important;
      background: var(--section-background-color) !important; border-left: 1px solid var(--border-color); }
    body.theme-relay .sidebar_right .block { margin: 0 !important; border: 0 !important; border-bottom: 1px solid var(--border-color) !important; border-radius: 0 !important; box-shadow: none !important; background: transparent !important; flex: none; }
    body.theme-relay .sidebar_right .colors { order: 1; }
    body.theme-relay .sidebar_right .details { order: 2; max-height: 34%; overflow: auto; }
    body.theme-relay .sidebar_right .layers { order: 3; flex: 1 1 0 !important; min-height: 140px; overflow: auto; }
    body.theme-relay .sidebar_right .preview { order: 4; border-bottom: 0 !important; }
    body.theme-relay .sidebar_right .block h2 { padding: 8px 12px 7px !important; border-radius: 0 !important; font-size: 1.15rem !important; font-weight: 600 !important; letter-spacing: .04em; text-transform: uppercase;
      color: var(--text-color-muted) !important; background: transparent !important; border-bottom: 1px solid var(--border-color) !important; }
    body.theme-relay .sidebar_right .block h2.toggle:before { top: 13px; right: 12px; }
    body.theme-relay .sidebar_right .block .content { padding: 8px 10px; }
    body.theme-relay #layers_base .layer { border-radius: 6px; }
    /* status bar: document size, cursor position, resolution in one line */
    body.theme-relay .relay_status { grid-area: status; display: flex; align-items: center; padding: 0 10px; background: var(--section-background-color); border-top: 1px solid var(--border-color); overflow: hidden; }
    body.theme-relay .relay_status #info_base { margin: 0; border: 0 !important; background: transparent !important; box-shadow: none !important; }
    body.theme-relay .relay_status #info_base h2 { display: none; }
    body.theme-relay .relay_status #toggle_info { display: block !important; padding: 0 !important; color: var(--text-color-muted); font-size: 1.15rem; white-space: nowrap; }
    body.theme-relay .relay_status #toggle_info br { display: none; }
    body.theme-relay .relay_status #toggle_info .label { margin: 0 4px 0 22px; }
    body.theme-relay .relay_status #toggle_info .label:first-child { margin-left: 0; }
    body.theme-relay .relay_status #toggle_info span:not(.label) { color: var(--text-color); }
    body.theme-relay ::-webkit-scrollbar { width: 10px; height: 10px; }
    body.theme-relay ::-webkit-scrollbar-thumb { background: var(--scrollbar-thumb-color); border-radius: 8px; border: 2px solid var(--scrollbar-track-color); }
    body.theme-relay ::-webkit-scrollbar-track { background: var(--scrollbar-track-color); }
  `;

  const dressed = new Set();
  const ticking = new WeakSet();
  function apply(win) {
    const doc = win?.document;
    if (!doc?.body) return;
    let style = doc.getElementById('relay-theme');
    if (!style) {
      style = doc.createElement('style');
      style.id = 'relay-theme';
      doc.head.append(style);
    }
    style.textContent = css;
    // The variables go on the body with priority, so miniPaint's own theme classes cannot override them.
    for (const [name, value] of Object.entries(variables())) doc.body.style.setProperty(name, value, 'important');
    doc.body.classList.add('theme-relay');
    // The document tab names the picture and its zoom, like "Untitled @ 100% (800 × 600)".
    if (!ticking.has(win)) {
      ticking.add(win);
      const timer = setInterval(() => {
        if (win.closed) { clearInterval(timer); return; }
        const tab = win.document?.getElementById('relay_doc_tab');
        const config = win.AppConfig;
        if (!tab || !config) return;
        const zoom = Math.round((config.ZOOM ?? 1) * 100);
        // An opened file names the document (its bottom layer carries the file name); otherwise it is Untitled.
        const bottom = [...(config.layers ?? [])].sort((a, b) => a.order - b.order)[0]?.name ?? '';
        const name = /\.[a-z0-9]{2,5}$/i.test(bottom) ? bottom.replace(/\.[a-z0-9]{2,5}$/i, '') : 'Untitled';
        const text = `${name} @ ${zoom}% (${config.WIDTH} × ${config.HEIGHT})`;
        if (tab.textContent !== text) tab.textContent = text;
      }, 700);
    }
    dressed.add(win);
  }

  // Relay's theme changes by attributes on <html>/<body> and by the theme stylesheet: re-dress every live editor.
  let pending = 0;
  const refresh = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => { for (const win of [...dressed]) { if (win.closed || !win.document?.body) dressed.delete(win); else apply(win); } });
  };
  const watcher = new MutationObserver(refresh);
  watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-light', 'class', 'style'] });
  document.addEventListener('DOMContentLoaded', () => watcher.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', refresh);

  // Every editor iframe is dressed as soon as it has loaded (and again once miniPaint has built its interface).
  const isEditor = (node) => node instanceof HTMLIFrameElement && /vendor\/photo-editor\//.test(node.getAttribute('src') ?? node.src ?? '');
  document.addEventListener('load', (event) => {
    if (!isEditor(event.target)) return;
    const win = event.target.contentWindow;
    for (const wait of [0, 300, 1200]) setTimeout(() => { try { apply(win); } catch { /* the editor went away */ } }, wait);
  }, true);

  window.relayPhotoTheme = { apply, refresh };
})();
