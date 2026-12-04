// Animations of a slide: their list, how they look in the show, and PowerPoint's timing tree (p:timing).
// slide.animations = [{ el, effect, start: 'click'|'with'|'after', dur, delay (seconds) }], in the order they play.
export const effects = {
  appear: { label: 'Appear', class: 'entr', preset: 1 }, fade: { label: 'Fade', class: 'entr', preset: 10 }, flyIn: { label: 'Fly In', class: 'entr', preset: 2, sub: 4 }, wipe: { label: 'Wipe', class: 'entr', preset: 22, sub: 8 }, zoom: { label: 'Zoom', class: 'entr', preset: 23, sub: 16 },
  pulse: { label: 'Pulse', class: 'emph', preset: 26 }, grow: { label: 'Grow', class: 'emph', preset: 6 }, spin: { label: 'Spin', class: 'emph', preset: 8 },
  disappear: { label: 'Disappear', class: 'exit', preset: 1 }, fadeOut: { label: 'Fade Out', class: 'exit', preset: 10 }, flyOut: { label: 'Fly Out', class: 'exit', preset: 2, sub: 4 }, zoomOut: { label: 'Zoom Out', class: 'exit', preset: 23, sub: 32 },
};
export const classNames = { entr: 'Entrance', emph: 'Emphasis', exit: 'Exit' };
export const animationsOf = (slide) => (slide?.animations ?? []).filter((entry) => effects[entry.effect] && slide.elements.some((item) => item.id === entry.el));
export const lengthOf = (entry) => (['appear', 'disappear'].includes(entry.effect) ? 0 : entry.dur || 0.5);
// The steps of the show: each starts with a click; the first may start by itself. times: when each effect of a step starts, in seconds.
export function steps(list) {
  const out = [];
  for (const entry of list) { if (entry.start === 'click' || !out.length) out.push({ auto: entry.start !== 'click', entries: [], times: [] }); out.at(-1).entries.push(entry); }
  for (const step of out) {
    let base = 0, end = 0;
    step.entries.forEach((entry, index) => { if (entry.start === 'after' && index) base = end; const from = base + (entry.delay || 0); step.times.push(from); end = Math.max(end, from + lengthOf(entry)); });
    step.length = end;
  }
  return out;
}

const frames = {
  fade: () => [{ opacity: 0 }, { opacity: 1 }], flyIn: (far) => [{ translate: `0 ${far}px` }, { translate: '0 0' }], wipe: () => [{ clipPath: 'inset(-10% 110% -10% -10%)' }, { clipPath: 'inset(-10%)' }], zoom: () => [{ scale: 0 }, { scale: 1 }],
  pulse: () => [{ scale: 1 }, { scale: 1.08 }, { scale: 1 }], grow: () => [{ scale: 1 }, { scale: 1.5 }], spin: () => [{ rotate: '0deg' }, { rotate: '360deg' }],
  fadeOut: () => [{ opacity: 1 }, { opacity: 0 }], flyOut: (far) => [{ translate: '0 0' }, { translate: `0 ${far}px` }], zoomOut: () => [{ scale: 1 }, { scale: 0 }],
};
const nodeOf = (page, entry) => { const node = page.querySelector(`[data-id="${entry.el}"]`); return Number.isInteger(entry.para) ? node?.querySelectorAll('.pp-p')[entry.para] ?? null : node; };
const keyOf = (entry) => entry.el + ':' + (entry.para ?? '');
// Before anything played: what enters later is not there yet.
export function hideEntrances(page, list) {
  const seen = new Set();
  for (const entry of list) { if (seen.has(keyOf(entry))) continue; seen.add(keyOf(entry)); const node = effects[entry.effect].class === 'entr' && nodeOf(page, entry); if (node) node.style.visibility = 'hidden'; }
}
// Plays one step; answers with a function that jumps to its end.
export function playStep(page, step, { far = 800, instant = false } = {}) {
  const running = [];
  step.entries.forEach((entry, index) => {
    const node = nodeOf(page, entry);
    if (!node) return;
    const kind = effects[entry.effect].class;
    const begin = () => { if (kind === 'entr') node.style.visibility = ''; };
    const finish = () => { if (kind === 'exit') node.style.visibility = 'hidden'; else if (entry.effect === 'grow') node.style.scale = '1.5'; };
    if (instant) { begin(); finish(); return; }
    let animation = null, done = false;
    const id = setTimeout(() => {
      begin();
      const make = frames[entry.effect];
      if (!make) { done = true; finish(); return; }
      animation = node.animate(make(far), { duration: Math.max(1, lengthOf(entry) * 1000), easing: 'ease-out' });
      animation.onfinish = () => { done = true; finish(); };
    }, step.times[index] * 1000);
    running.push(() => { if (done) return; done = true; clearTimeout(id); if (animation) { animation.onfinish = null; animation.cancel(); } begin(); finish(); });
  });
  return () => { for (const stop of running) stop(); };
}

// ---------- PowerPoint ----------
export function timingXml(list, shapeId) {
  const usable = list.filter((entry) => effects[entry.effect] && shapeId(entry.el));
  if (!usable.length) return '';
  let id = 2;
  const next = () => ++id;
  const ms = (seconds) => Math.max(1, Math.round(seconds * 1000));
  const target = (entry) => Number.isInteger(entry.para) ? `<p:tgtEl><p:spTgt spid="${shapeId(entry.el)}"><p:txEl><p:pRg st="${entry.para}" end="${entry.para}"/></p:txEl></p:spTgt></p:tgtEl>` : `<p:tgtEl><p:spTgt spid="${shapeId(entry.el)}"/></p:tgtEl>`;
  const names = (...attributes) => `<p:attrNameLst>${attributes.map((name) => `<p:attrName>${name}</p:attrName>`).join('')}</p:attrNameLst>`;
  const set = (entry, value, delay = 0) => `<p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst></p:cTn>${target(entry)}${names('style.visibility')}</p:cBhvr><p:to><p:strVal val="${value}"/></p:to></p:set>`;
  const move = (entry, attribute, from, to) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${next()}" dur="${ms(lengthOf(entry))}" fill="hold"/>${target(entry)}${names(attribute)}</p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
  const filter = (entry, way, name) => `<p:animEffect transition="${way}" filter="${name}"><p:cBhvr><p:cTn id="${next()}" dur="${ms(lengthOf(entry))}"/>${target(entry)}</p:cBhvr></p:animEffect>`;
  const scale = (entry, by, back) => `<p:animScale><p:cBhvr><p:cTn id="${next()}" dur="${ms(lengthOf(entry) / (back ? 2 : 1))}"${back ? ' autoRev="1"' : ''} fill="hold"/>${target(entry)}</p:cBhvr><p:by x="${by}" y="${by}"/></p:animScale>`;
  const gone = (entry) => set(entry, 'hidden', Math.max(0, ms(lengthOf(entry)) - 1));
  const body = {
    appear: (e) => set(e, 'visible'), fade: (e) => set(e, 'visible') + filter(e, 'in', 'fade'), flyIn: (e) => set(e, 'visible') + move(e, 'ppt_x', '#ppt_x', '#ppt_x') + move(e, 'ppt_y', '1+#ppt_h/2', '#ppt_y'),
    wipe: (e) => set(e, 'visible') + filter(e, 'in', 'wipe(left)'), zoom: (e) => set(e, 'visible') + move(e, 'ppt_w', '0', '#ppt_w') + move(e, 'ppt_h', '0', '#ppt_h'),
    pulse: (e) => scale(e, 108000, true), grow: (e) => scale(e, 150000), spin: (e) => `<p:animRot by="21600000"><p:cBhvr><p:cTn id="${next()}" dur="${ms(lengthOf(e))}" fill="hold"/>${target(e)}${names('r')}</p:cBhvr></p:animRot>`,
    disappear: (e) => set(e, 'hidden'), fadeOut: (e) => filter(e, 'out', 'fade') + gone(e), flyOut: (e) => move(e, 'ppt_x', 'ppt_x', 'ppt_x') + move(e, 'ppt_y', 'ppt_y', '1+ppt_h/2') + gone(e), zoomOut: (e) => move(e, 'ppt_w', 'ppt_w', '0') + move(e, 'ppt_h', 'ppt_h', '0') + gone(e),
  };
  const effect = (entry) => { const info = effects[entry.effect]; const node = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' }[entry.start] ?? 'clickEffect'; return `<p:par><p:cTn id="${next()}" presetID="${info.preset}" presetClass="${info.class}" presetSubtype="${info.sub ?? 0}" fill="hold"${Number.isInteger(entry.para) ? ' grpId="0"' : ''} nodeType="${node}"><p:stCondLst><p:cond delay="${Math.round((entry.delay || 0) * 1000)}"/></p:stCondLst><p:childTnLst>${body[entry.effect](entry)}</p:childTnLst></p:cTn></p:par>`; };
  const clicks = steps(usable).map((step) => {
    const groups = [];
    step.entries.forEach((entry, index) => { if (!groups.length || (entry.start === 'after' && index)) groups.push({ entries: [], base: step.times[index] - (entry.delay || 0) }); groups.at(-1).entries.push(entry); });
    const outer = next();
    const inside = groups.map((group) => { const inner = next(); return `<p:par><p:cTn id="${inner}" fill="hold"><p:stCondLst><p:cond delay="${Math.round(group.base * 1000)}"/></p:stCondLst><p:childTnLst>${group.entries.map(effect).join('')}</p:childTnLst></p:cTn></p:par>`; }).join('');
    return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${step.auto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : ''}</p:stCondLst><p:childTnLst>${inside}</p:childTnLst></p:cTn></p:par>`;
  }).join('');
  const build = [...new Set(usable.filter((entry) => Number.isInteger(entry.para)).map((entry) => entry.el))];
  const cond = (event) => `<p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>`;
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clicks}</p:childTnLst></p:cTn><p:prevCondLst>${cond('onPrev')}</p:prevCondLst><p:nextCondLst>${cond('onNext')}</p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${build.length ? `<p:bldLst>${build.map((el) => `<p:bldP spid="${shapeId(el)}" grpId="0" build="p"/>`).join('')}</p:bldLst>` : ''}</p:timing>`;
}
// The animations in a slide's XML; elementOf answers the element of a shape id.
export function readTiming(xml, elementOf) {
  const timing = /<p:timing\b[\s\S]*?<\/p:timing>/.exec(xml)?.[0];
  if (!timing) return [];
  const out = [];
  for (const part of timing.split(/(?=<p:cTn\b[^>]*\bpresetClass=)/).slice(1)) {
    const tag = /^<p:cTn\b[^>]*>/.exec(part)[0];
    const read = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
    const el = elementOf(/<p:spTgt spid="(\d+)"/.exec(part)?.[1]);
    const kind = read('presetClass');
    if (!el || !classNames[kind]) continue;
    const preset = Number(read('presetID'));
    const effect = Object.keys(effects).find((name) => effects[name].class === kind && effects[name].preset === preset) ?? { entr: 'fade', emph: 'pulse', exit: 'fadeOut' }[kind];
    const start = { clickEffect: 'click', withEffect: 'with', afterEffect: 'after' }[read('nodeType')] ?? 'click';
    const before = /<p:cond delay="(\d+)"/.exec(part);
    const durations = [...part.matchAll(/\bdur="(\d+)"/g)].map((match) => Number(match[1])).filter((value) => value > 1);
    const para = /<p:pRg st="(\d+)"/.exec(part)?.[1];
    out.push({ el, effect, ...(para !== undefined && { para: Number(para) }), start, dur: durations.length ? (Math.max(...durations) * (effect === 'pulse' ? 2 : 1)) / 1000 : 0.5, delay: before ? Number(before[1]) / 1000 : 0 });
  }
  return out;
}
