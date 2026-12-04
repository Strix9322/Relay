'use strict';
// Motion sequences of the 3D Design viewer: named choreographies of several parts (a reload, an opening lid, a walk),
// played with a bar under the model. A scene carries them as data:
//   sequences: [{ id, name, duration, loop, autoplay, tracks: [{ part, pivot?, keys: [{ t, position?, rotation?, scale?,
//     opacity?, glow?, color?, visible?, ease? }] }] }]
// position / rotation (degrees) are offsets from where the part was built, scale multiplies it; t is in seconds.

(() => {
  const eases = {
    linear: (u) => u,
    in: (u) => u * u * u,
    out: (u) => 1 - (1 - u) ** 3,
    inout: (u) => (u < 0.5 ? 4 * u * u * u : 1 - ((-2 * u + 2) ** 3) / 2),
    back: (u) => 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
    bounce: (u) => {
      const n = 7.5625, d = 2.75;
      if (u < 1 / d) return n * u * u;
      if (u < 2 / d) return n * (u - 1.5 / d) ** 2 + 0.75;
      if (u < 2.5 / d) return n * (u - 2.25 / d) ** 2 + 0.9375;
      return n * (u - 2.625 / d) ** 2 + 0.984375;
    },
    step: (u) => (u >= 1 ? 1 : 0),
  };
  const easeOf = (name) => eases[String(name ?? 'inout').toLowerCase().replace(/[^a-z]/g, '').replace(/^ease(?=.)/, '')] ?? eases.inout;
  const triple = (value, fallback) => {
    if (Array.isArray(value)) return [0, 1, 2].map((i) => (Number.isFinite(Number(value[i])) ? Number(value[i]) : fallback));
    return Number.isFinite(Number(value)) ? [Number(value), Number(value), Number(value)] : null;
  };
  const kinds = { position: 0, rotation: 0, scale: 1, opacity: null, glow: null, color: null, visible: null };

  // The keys of one property, in time order; a motion that does not start at 0 starts from the built pose.
  function channel(keys, property) {
    const rest = kinds[property];
    const list = (Array.isArray(keys) ? keys : []).map((key) => {
      const raw = key?.[property];
      if (raw === undefined || raw === null) return null;
      const value = rest !== null ? triple(raw, rest) : property === 'color' ? String(raw) : property === 'visible' ? Boolean(raw) : Number(raw);
      return value === null || Number.isNaN(value) ? null : { t: Math.max(0, Number(key.t) || 0), value, ease: key.ease };
    }).filter(Boolean).sort((a, b) => a.t - b.t);
    if (list.length && list[0].t > 0 && rest !== null) list.unshift({ t: 0, value: [rest, rest, rest] });
    return list;
  }
  // { from, to, u }: the two keys around a time and how far between them (eased by the later key).
  function between(list, time) {
    if (!list.length) return null;
    if (time <= list[0].t) return { from: list[0].value, to: list[0].value, u: 0 };
    for (let i = 1; i < list.length; i++) {
      if (time > list[i].t) continue;
      const span = list[i].t - list[i - 1].t;
      return { from: list[i - 1].value, to: list[i].value, u: span > 0 ? easeOf(list[i].ease)((time - list[i - 1].t) / span) : 1 };
    }
    const last = list.at(-1).value;
    return { from: last, to: last, u: 1 };
  }
  const mix = (a, b, u) => a + (b - a) * u;
  function sample(keys, property, time) {
    const found = between(channel(keys, property), time);
    if (!found) return null;
    const { from, to, u } = found;
    if (Array.isArray(from)) return from.map((value, i) => mix(value, to[i], u));
    if (typeof from === 'number') return mix(from, to, u);
    if (typeof from === 'boolean') return u >= 1 ? to : from;
    return { from, to, u };
  }
  const durationOf = (sequence) => {
    const given = Number(sequence?.duration);
    const last = Math.max(0, ...(sequence?.tracks ?? []).flatMap((track) => (track?.keys ?? []).map((key) => Number(key?.t) || 0)));
    return Math.min(600, Math.max(0.1, given > 0 ? given : last || 2));
  };

  // The player works on the objects of the built model. `materialOf` gives a mesh a material of its own, so fading or
  // recolouring one part leaves the others that share its material alone.
  function createPlayer({ THREE, materialOf, onChange = () => {} }) {
    let sequences = [], bound = [], current = null, time = 0, playing = false, speed = 1, loop = true, owner = null, hidden = new Set(), still = false;
    function bind(sequence, parts) {
      return (sequence?.tracks ?? []).map((track) => {
        const object = parts.get(String(track?.part));
        if (!object) return null;
        const keys = track.keys ?? [];
        const surfaces = [];
        if (['opacity', 'glow', 'color'].some((property) => channel(keys, property).length)) {
          object.traverse((node) => {
            const material = node.material && materialOf(node);
            if (material) surfaces.push({ material, opacity: material.opacity ?? 1, transparent: material.transparent, color: material.color?.clone(), glow: material.emissiveIntensity ?? 0, emissive: material.emissive?.clone() });
          });
        }
        return { id: String(track.part), object, keys, surfaces, pivot: Array.isArray(track.pivot) ? new THREE.Vector3(...triple(track.pivot, 0)) : null,
          position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() };
      }).filter(Boolean);
    }
    function restore() {
      for (const track of bound) {
        track.object.position.copy(track.position);
        track.object.quaternion.copy(track.quaternion);
        track.object.scale.copy(track.scale);
        track.object.visible = !hidden.has(track.id);
        for (const surface of track.surfaces) {
          const { material } = surface;
          material.opacity = surface.opacity;
          material.transparent = surface.transparent;
          if (surface.color) material.color.copy(surface.color);
          if (surface.emissive) { material.emissive.copy(surface.emissive); material.emissiveIntensity = surface.glow; }
        }
      }
    }
    function apply() {
      for (const track of bound) {
        const offset = sample(track.keys, 'position', time), turn = sample(track.keys, 'rotation', time), size = sample(track.keys, 'scale', time);
        const delta = new THREE.Quaternion();
        if (turn) delta.setFromEuler(new THREE.Euler(...turn.map((value) => value * Math.PI / 180)));
        const position = track.position.clone();
        // With a pivot the part swings around that point (a hinge, a joint) instead of around its own origin.
        if (track.pivot) position.sub(track.pivot).applyQuaternion(delta).add(track.pivot);
        if (offset) position.add(new THREE.Vector3(...offset));
        track.object.position.copy(position);
        track.object.quaternion.copy(delta.multiply(track.quaternion));
        if (size) track.object.scale.set(track.scale.x * size[0], track.scale.y * size[1], track.scale.z * size[2]);
        const shown = sample(track.keys, 'visible', time);
        track.object.visible = !hidden.has(track.id) && shown !== false;
        const opacity = sample(track.keys, 'opacity', time), glow = sample(track.keys, 'glow', time), color = sample(track.keys, 'color', time);
        for (const surface of track.surfaces) {
          const { material } = surface;
          if (opacity !== null) { material.opacity = Math.min(1, Math.max(0, opacity)) * (surface.opacity || 1); material.transparent = surface.transparent || material.opacity < 0.999; }
          if (color && surface.color) material.color.set(color.from).lerp(new THREE.Color(color.to), color.u);
          if (glow !== null && surface.emissive) {
            if (surface.emissive.getHex() === 0) material.emissive.copy(material.color);
            material.emissiveIntensity = Math.max(0, glow);
          }
        }
      }
    }
    const api = {
      // After every build of the model; the same scene keeps its place (a slider moved while a sequence plays).
      load(key, list, parts, hiddenSet) {
        const keep = owner === key ? { id: current?.id, time, playing } : null;
        owner = key;
        hidden = hiddenSet ?? new Set();
        sequences = (Array.isArray(list) ? list : []).filter((entry) => entry && Array.isArray(entry.tracks)).slice(0, 24).map((entry, index) => ({ ...entry, id: String(entry.id ?? 'sequence-' + (index + 1)) }));
        const same = keep && sequences.find((entry) => entry.id === keep.id);
        const first = same ?? sequences.find((entry) => entry.autoplay) ?? sequences[0] ?? null;
        current = first;
        time = same ? Math.min(keep.time, durationOf(first)) : 0;
        playing = same ? keep.playing : Boolean(first?.autoplay ?? first?.loop === true);
        loop = first?.loop !== false;
        still = false;
        bound = first ? bind(first, parts) : [];
        api.parts = parts;
        if (bound.length) apply();
        onChange();
      },
      select(id, { play = true } = {}) {
        const next = sequences.find((entry) => entry.id === id || entry.name === id);
        if (!next) return false;
        restore();
        current = next;
        time = 0;
        loop = next.loop !== false;
        playing = play;
        still = false;
        bound = bind(next, api.parts);
        apply();
        onChange();
        return true;
      },
      toggle() { if (!current) { still = !still; } else { if (!playing && time >= durationOf(current)) time = 0; playing = !playing; still = !playing; } onChange(); },
      stop() { playing = false; time = 0; apply(); onChange(); },
      seek(seconds) { if (!current) return; time = Math.min(durationOf(current), Math.max(0, seconds)); apply(); onChange(); },
      // A paused pose is laid over the loops again after they moved (at the very start the loops keep their parts).
      hold() { if (!playing && time > 0) apply(); },
      // Where the playback is, to come back to it after posing a moment for a look.
      mark() { return { id: current?.id, time, playing, still }; },
      back(mark) {
        if (!mark?.id) return;
        if (current?.id !== mark.id) api.select(mark.id, { play: false });
        time = mark.time; playing = mark.playing; still = mark.still;
        apply(); onChange();
      },
      setSpeed(value) { speed = Number(value) || 1; },
      setLoop(value) { loop = Boolean(value); onChange(); },
      // Moves time on; true when the picture changed.
      advance(dt) {
        if (!playing || !current) return false;
        const duration = durationOf(current);
        time += dt * speed;
        if (time >= duration) { if (loop) time %= duration; else { time = duration; playing = false; onChange(); } }
        apply();
        return true;
      },
      // Loops, auras and particles stand still while paused.
      get frozen() { return still; },
      get speed() { return speed; },
      get state() { return { sequences, current, time, duration: current ? durationOf(current) : 0, playing, loop, frozen: still, missing: current ? current.tracks.length - bound.length : 0 }; },
    };
    return api;
  }

  // The bar under the model: which sequence, play / pause, back to the start, the timeline, loop and speed.
  function createBar(host, player, { onInput = () => {} } = {}) {
    const node = (tag, props = {}, ...children) => { const element = Object.assign(document.createElement(tag), props); element.append(...children); return element; };
    const icon = (name) => node('i', { className: 'ph ph-' + name });
    const play = node('button', { type: 'button', className: 'd3-motion-btn', title: 'Play or pause' }, icon('play'));
    const back = node('button', { type: 'button', className: 'd3-motion-btn', title: 'Back to the start' }, icon('skip-back'));
    const picker = node('select', { className: 'd3-motion-select', title: 'Motion sequence' });
    const line = node('input', { type: 'range', className: 'd3-motion-line', min: 0, max: 1000, step: 1, value: 0 });
    line.setAttribute('aria-label', 'Timeline');
    const clock = node('span', { className: 'd3-motion-time' });
    const repeat = node('button', { type: 'button', className: 'd3-motion-btn', title: 'Repeat' }, icon('repeat'));
    const rate = node('select', { className: 'd3-motion-select', title: 'Speed' }, ...[0.25, 0.5, 1, 2].map((value) => new Option(value + '×', String(value), value === 1, value === 1)));
    const bar = node('div', { className: 'd3-motion', hidden: true }, play, back, picker, line, clock, repeat, rate);
    host.append(bar);
    let listed = '', animated = false;
    function draw() {
      const state = player.state;
      bar.hidden = !state.sequences.length && !animated;
      for (const element of [back, picker, line, clock, repeat]) element.hidden = !state.sequences.length;
      const names = state.sequences.map((entry) => entry.id + '|' + (entry.name || entry.id)).join('\n');
      if (names !== listed) { listed = names; picker.replaceChildren(...state.sequences.map((entry) => new Option(entry.name || entry.id, entry.id))); }
      if (state.current) picker.value = state.current.id;
      const running = state.current ? state.playing : !state.frozen;
      play.firstChild.className = 'ph ph-' + (running ? 'pause' : 'play');
      repeat.setAttribute('aria-pressed', String(state.loop));
      line.value = String(state.duration ? Math.round((state.time / state.duration) * 1000) : 0);
      clock.textContent = state.time.toFixed(1) + ' / ' + state.duration.toFixed(1) + ' s';
    }
    play.addEventListener('click', () => { player.toggle(); onInput(); draw(); });
    back.addEventListener('click', () => { player.stop(); onInput(); });
    picker.addEventListener('change', () => { player.select(picker.value); onInput(); });
    line.addEventListener('input', () => { const state = player.state; if (state.playing) player.toggle(); player.seek((Number(line.value) / 1000) * state.duration); onInput(); });
    repeat.addEventListener('click', () => { player.setLoop(!player.state.loop); draw(); });
    rate.addEventListener('change', () => player.setSpeed(rate.value));
    return { draw, setAnimated(value) { animated = value; draw(); } };
  }

  const loops = ['spin', 'bob', 'oscillate', 'orbit', 'pulse', 'keyframes', 'duration', 'loop', 'easing'];
  function check(scene) {
    const ids = new Set();
    const problems = [];
    let looping = 0;
    const walk = (list) => {
      for (const part of Array.isArray(list) ? list : []) {
        if (!part || typeof part !== 'object') continue;
        ids.add(String(part.id));
        if (part.animate && typeof part.animate === 'object') {
          const unknown = Object.keys(part.animate).filter((key) => !loops.includes(key));
          if (unknown.length) problems.push(`Part "${part.id}": animate has unknown "${unknown.join('", "')}" (use spin, bob, oscillate, orbit, pulse or keyframes).`);
          if (unknown.length < Object.keys(part.animate).length) looping++;
        }
        walk(part.children);
      }
    };
    walk(scene?.parts);
    const sequences = scene?.sequences === undefined ? [] : Array.isArray(scene.sequences) ? scene.sequences : null;
    if (!sequences) problems.push('scene.sequences must be a list.');
    for (const sequence of sequences ?? []) {
      const label = `Sequence "${sequence?.id}"`;
      if (!Array.isArray(sequence?.tracks) || !sequence.tracks.length) { problems.push(label + ' has no tracks, so nothing moves. Give it tracks: [{ part, keys: [{ t, position | rotation | scale ... }] }].'); continue; }
      for (const track of sequence.tracks) {
        if (!ids.has(String(track?.part))) problems.push(`${label}: there is no part "${track?.part}".`);
        const properties = Object.keys(kinds).filter((property) => channel(track?.keys, property).length);
        if (!properties.length) problems.push(`${label}, part "${track?.part}": keys need t and at least one of position, rotation, scale, opacity, glow, color, visible.`);
        else if (properties.every((property) => new Set(channel(track.keys, property).map((key) => JSON.stringify(key.value))).size < 2)) problems.push(`${label}, part "${track?.part}": every key has the same value, so it stands still.`);
      }
    }
    return { sequences: (sequences ?? []).map((sequence) => ({ id: sequence?.id, seconds: durationOf(sequence), tracks: sequence?.tracks?.length ?? 0 })), loopingParts: looping, problems: problems.slice(0, 20) };
  }

  const api = { sample, durationOf, createPlayer, createBar, check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.relayD3Motion = api;
})();
