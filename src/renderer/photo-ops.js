// The AI's hands in Relay's Photo Editor (miniPaint running in an iframe). window.relayPhotoOps.run(win, request, helpers)
// answers the photo_read / photo_edit / photo_look / photo_export tools (see main/photo-tools.cjs for the contract).
//   win      the editor's window (win.MiniPaintApp = { Actions, Layers, State, GUI, ... }, win.AppConfig)
//   request  { action: 'read' | 'edit' | 'look' | 'export_data' | 'context', ... }
//   helpers  { generate({ prompt, references: [{ data, mime }], transparent, aspect }) -> { mime, data },
//              readWorkspaceImage(path) -> data URL, lastGenerated?() -> { mime, data } | data URL }
// Every step of an edit is validated before anything runs; the steps run as ONE undo step. Text, shapes and gradients are
// drawn here on canvases and inserted as image layers, so they look exactly as measured.
(() => {
  'use strict';

  const MAX_SIDE = 10000;
  const MAX_AREA = 64e6;
  const MAX_STEPS = 60;
  const BLEND = {
    normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
    'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light', 'soft-light': 'soft-light',
    difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
  };
  const BLEND_NAME = Object.fromEntries(Object.entries(BLEND).map(([name, value]) => [value, name]));
  const BLEND_NAMES = Object.keys(BLEND);

  class StepError extends Error {}
  const fail = (message) => { throw new StepError(message); };
  const show = (value) => { try { const text = JSON.stringify(value); return text === undefined ? String(value) : text.length > 60 ? text.slice(0, 57) + '...' : text; } catch { return String(value); } };
  const round = (n) => Math.round(n);
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

  // ---------------------------------------------------------------- colors (pure)
  const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const FUNCTIONAL = /^(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.%\s,/a-z]+\)$/i;
  const COLOR_NAMES = new Set(('black white red green blue yellow orange purple pink gray grey cyan magenta brown gold silver navy teal maroon lime olive aqua fuchsia '
    + 'coral crimson indigo ivory khaki lavender salmon tan turquoise violet beige azure plum orchid tomato sienna skyblue steelblue slategray darkgray lightgray darkred darkblue darkgreen '
    + 'lightblue lightgreen hotpink deeppink firebrick chocolate transparent').split(/\s+/));

  function parseHexColor(text) {
    const m = /^#([0-9a-f]{3,8})$/i.exec(String(text).trim());
    if (!m) return null;
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  function parseRgbColor(text) {
    const m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(String(text).trim());
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: clamp(+m[1], 0, 255), g: clamp(+m[2], 0, 255), b: clamp(+m[3], 0, 255), a: clamp(alpha, 0, 1) };
  }
  const channelLinear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  // WCAG relative luminance (0 black .. 1 white) and contrast ratio (1 .. 21).
  const luminance = ({ r, g, b }) => 0.2126 * channelLinear(r) + 0.7152 * channelLinear(g) + 0.0722 * channelLinear(b);
  const contrastRatio = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

  // ---------------------------------------------------------------- step schemas (pure)
  const f = {
    num: (o = {}) => ({ k: 'num', ...o }),
    int: (o = {}) => ({ k: 'num', int: true, ...o }),
    str: (o = {}) => ({ k: 'str', ...o }),
    bool: (o = {}) => ({ k: 'bool', ...o }),
    color: (o = {}) => ({ k: 'color', ...o }),
    en: (values, o = {}) => ({ k: 'enum', values, ...o }),
    layer: (o = {}) => ({ k: 'layer', ...o }),
    layers: (o = {}) => ({ k: 'layers', ...o }),
    stops: (o = {}) => ({ k: 'stops', ...o }),
    shadow: (o = {}) => ({ k: 'shadow', ...o }),
    weight: (o = {}) => ({ k: 'weight', ...o }),
  };
  const common = () => ({
    name: f.str({ max: 120 }), opacity: f.num({ min: 0, max: 100 }), blend: f.en(BLEND_NAMES), rotate: f.num({ min: -360, max: 360 }),
  });
  const region = () => ({ x: f.num({ min: -MAX_SIDE, max: MAX_SIDE }), y: f.num({ min: -MAX_SIDE, max: MAX_SIDE }), width: f.num({ min: 1, max: MAX_SIDE }), height: f.num({ min: 1, max: MAX_SIDE }) });
  const coord = (o = {}) => f.num({ min: -MAX_SIDE * 2, max: MAX_SIDE * 2, ...o });
  const side = (o = {}) => f.int({ min: 1, max: MAX_SIDE, ...o });

  const SPECS = {
    new_document: { width: side({ req: true }), height: side({ req: true }), background: f.color({ allowNone: true }) },
    open_image: { path: f.str({ req: true }) },
    add_image: { path: f.str(), from: f.en(['last_generated']), x: coord(), y: coord(), width: f.num({ min: 1, max: MAX_SIDE * 2 }), height: f.num({ min: 1, max: MAX_SIDE * 2 }), fit: f.en(['contain', 'cover', 'stretch']), ...common() },
    add_layer: { fill: f.color(), ...common() },
    text: {
      text: f.str({ req: true, max: 5000 }), x: coord({ req: true }), y: coord({ req: true }), size: f.num({ min: 1, max: 2000 }), color: f.color(), font: f.str({ max: 120 }),
      weight: f.weight(), italic: f.bool(), align: f.en(['left', 'center', 'right']), stroke_color: f.color(), stroke_width: f.num({ min: 0, max: 200 }), shadow: f.shadow(),
      max_width: f.num({ min: 1, max: 16000 }), line_height: f.num({ min: 0.5, max: 5 }), letter_spacing: f.num({ min: -50, max: 200 }), ...common(),
    },
    shape: {
      kind: f.en(['rect', 'ellipse', 'line', 'arrow'], { req: true, alias: { rectangle: 'rect', square: 'rect', box: 'rect', circle: 'ellipse', oval: 'ellipse' } }),
      x: coord({ req: true }), y: coord({ req: true }), width: coord({ req: true }), height: coord({ req: true }), fill: f.color({ allowNone: true }), stroke: f.color({ allowNone: true }),
      stroke_width: f.num({ min: 0, max: 500 }), radius: f.num({ min: 0, max: 10000 }), shadow: f.shadow(), ...common(),
    },
    gradient: { x1: coord({ req: true }), y1: coord({ req: true }), x2: coord({ req: true }), y2: coord({ req: true }), stops: f.stops({ req: true }), kind: f.en(['linear', 'radial']), layer: f.layer(), ...common() },
    select_layer: { layer: f.layer({ req: true }) },
    update_layer: {
      layer: f.layer({ req: true }), name: f.str({ max: 120 }), x: coord(), y: coord(), width: f.num({ min: 1, max: MAX_SIDE * 2 }), height: f.num({ min: 1, max: MAX_SIDE * 2 }),
      opacity: f.num({ min: 0, max: 100 }), visible: f.bool(), blend: f.en(BLEND_NAMES), rotate: f.num({ min: -360, max: 360 }),
      align_x: f.en(['left', 'center', 'right']), align_y: f.en(['top', 'middle', 'bottom']), margin: f.num({ min: 0, max: MAX_SIDE }),
    },
    move_layer: { layer: f.layer({ req: true }), to: f.en(['up', 'down', 'top', 'bottom'], { req: true }) },
    duplicate_layer: { layer: f.layer({ req: true }), name: f.str({ max: 120 }) },
    delete_layer: { layer: f.layer({ req: true }) },
    merge_down: { layer: f.layer({ req: true }) },
    flatten: {},
    adjust: {
      layer: f.layer({ req: true }), brightness: f.num({ min: 0, max: 300 }), contrast: f.num({ min: 0, max: 300 }), saturation: f.num({ min: 0, max: 300 }), hue: f.num({ min: -360, max: 360 }),
      blur: f.num({ min: 0, max: 100 }), sepia: f.num({ min: 0, max: 100 }), grayscale: f.num({ min: 0, max: 100 }), invert: f.num({ min: 0, max: 100 }),
      sharpen: f.num({ min: 0, max: 100 }), vignette: f.num({ min: 0, max: 100 }), temperature: f.num({ min: -100, max: 100 }), exposure: f.num({ min: -100, max: 100 }),
    },
    crop: { x: f.num({ req: true, min: 0 }), y: f.num({ req: true, min: 0 }), width: side({ req: true }), height: side({ req: true }) },
    resize_canvas: { width: side({ req: true }), height: side({ req: true }), anchor: f.en(['center', 'top-left', 'top', 'top-right', 'left', 'right', 'bottom-left', 'bottom', 'bottom-right']) },
    resize_image: { width: side(), height: side() },
    rotate: { degrees: f.num({ req: true, min: -3600, max: 3600 }) },
    flip: { layer: f.layer(), direction: f.en(['horizontal', 'vertical'], { req: true, alias: { h: 'horizontal', horiz: 'horizontal', v: 'vertical', vert: 'vertical' } }) },
    clear_area: { layer: f.layer({ req: true }), ...region(), shape: f.en(['rect', 'ellipse']), feather: f.num({ min: 0, max: 500 }) },
    fill_area: { layer: f.layer({ req: true }), ...region(), color: f.color({ req: true }), shape: f.en(['rect', 'ellipse']), feather: f.num({ min: 0, max: 500 }) },
    align: {
      layers: f.layers({ req: true }), to: f.layer(), horizontal: f.en(['left', 'center', 'right']), vertical: f.en(['top', 'middle', 'bottom']), margin: f.num({ min: 0, max: MAX_SIDE }),
    },
    distribute: { layers: f.layers({ req: true, min: 2 }), axis: f.en(['horizontal', 'vertical'], { req: true }), gap: f.num({ min: -MAX_SIDE, max: MAX_SIDE }) },
    fit_text: { layer: f.layer({ req: true }), max_width: f.num({ req: true, min: 1, max: 16000 }), max_height: f.num({ min: 1, max: 16000 }) },
    ai_edit: { prompt: f.str({ req: true, max: 4000 }), layer: f.layer(), ...region(), result: f.en(['new_layer', 'replace']) },
    ai_generate: { prompt: f.str({ req: true, max: 4000 }), ...region(), name: f.str({ max: 120 }), transparent: f.bool() },
    remove_background: { layer: f.layer({ req: true }) },
    undo: { steps: f.int({ min: 1, max: 20 }) },
  };
  const OPS_LIST = Object.keys(SPECS);

  const OP_ALIASES = {
    add_text: 'text', add_shape: 'shape', rectangle: 'shape', add_gradient: 'gradient', edit_layer: 'update_layer', set_layer: 'update_layer', modify_layer: 'update_layer',
    delete: 'delete_layer', remove_layer: 'delete_layer', duplicate: 'duplicate_layer', copy_layer: 'duplicate_layer', new: 'new_document', create_document: 'new_document', new_image: 'new_document',
    open: 'open_image', add_picture: 'add_image', place_image: 'add_image', import_image: 'add_image', merge: 'merge_down', adjustments: 'adjust', color_adjust: 'adjust',
    cutout: 'remove_background', ai_remove_background: 'remove_background', generate: 'ai_generate', ai_image: 'ai_generate', edit_with_ai: 'ai_edit', crop_canvas: 'crop', rotate_document: 'rotate',
    arrange: 'move_layer', reorder_layer: 'move_layer', fit: 'fit_text', align_layers: 'align', distribute_layers: 'distribute', clear: 'clear_area', fill: 'fill_area',
  };
  const FIELD_ALIASES = {
    text: { fill: 'color', font_size: 'size', fontsize: 'size', font_family: 'font', font_weight: 'weight', text_align: 'align', outline_color: 'stroke_color', outline_width: 'stroke_width', outline: 'stroke_width', content: 'text', label: 'text', maxwidth: 'max_width', line_spacing: 'line_height' },
    shape: { color: 'fill', border: 'stroke', border_color: 'stroke', border_width: 'stroke_width', corner_radius: 'radius', border_radius: 'radius', type: 'kind', shape: 'kind', w: 'width', h: 'height' },
    gradient: { type: 'kind' },
    rotate: { angle: 'degrees', rotation: 'degrees', degree: 'degrees' },
    '*': { w: 'width', h: 'height', colour: 'color', layer_id: 'layer', layer_name: 'layer', target: 'layer', rotation: 'rotate', degree: 'degrees', saturate: 'saturation', temp: 'temperature', max_w: 'max_width', max_h: 'max_height', layer_ids: 'layers', targets: 'layers', items: 'layers', relative_to: 'to' },
  };

  const normalizeKey = (key) => String(key).trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();
  function editDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return row[b.length];
  }
  const closest = (word, list) => {
    let best = null;
    let bestDistance = 3;
    for (const candidate of list) { const d = editDistance(word, candidate); if (d < bestDistance) { best = candidate; bestDistance = d; } }
    return best;
  };

  function defaultIsColor(text) {
    const s = String(text).trim();
    return HEX.test(s) || (FUNCTIONAL.test(s) && (/^hsl/i.test(s) || parseRgbColor(s) !== null)) || COLOR_NAMES.has(s.toLowerCase());
  }

  function readField(name, def, value, env) {
    switch (def.k) {
      case 'num': {
        let n = value;
        if (typeof n === 'string') n = n.trim() === '' ? NaN : Number(n.trim().replace(/\s*(px|%|°|deg)$/i, ''));
        if (typeof n !== 'number' || !Number.isFinite(n)) fail(`"${name}" must be a number (got ${show(value)}).`);
        if (def.int) n = Math.round(n);
        if (def.min !== undefined && def.max !== undefined && (n < def.min || n > def.max)) fail(`"${name}" must be between ${def.min} and ${def.max} (got ${n}).`);
        if (def.min !== undefined && n < def.min) fail(`"${name}" must be at least ${def.min} (got ${n}).`);
        if (def.max !== undefined && n > def.max) fail(`"${name}" must be at most ${def.max} (got ${n}).`);
        return n;
      }
      case 'str': {
        if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
        if (typeof value !== 'string') fail(`"${name}" must be a string (got ${show(value)}).`);
        if (def.req && value.trim() === '') fail(`"${name}" must not be empty.`);
        if (def.max && value.length > def.max) fail(`"${name}" is too long (${value.length} characters, at most ${def.max}).`);
        return value;
      }
      case 'bool': {
        if (typeof value === 'boolean') return value;
        if (value === 1 || value === 'true' || value === 'yes') return true;
        if (value === 0 || value === 'false' || value === 'no') return false;
        return fail(`"${name}" must be true or false (got ${show(value)}).`);
      }
      case 'color': {
        if (typeof value !== 'string') fail(`"${name}" must be a color string such as "#ff8800" (got ${show(value)}).`);
        const s = value.trim();
        if (/^(transparent|none)$/i.test(s)) {
          if (!def.allowNone) fail(`"${name}" cannot be transparent here.`);
          return 'transparent';
        }
        if (!(env?.isColor ?? defaultIsColor)(s)) fail(`"${name}" is not a valid CSS color (got ${show(value)}). Use "#rrggbb", "rgb(...)", "rgba(...)" or a color name.`);
        return s;
      }
      case 'enum': {
        const key = String(value).trim().toLowerCase();
        const mapped = def.alias?.[key] ?? key;
        if (!def.values.includes(mapped)) fail(`"${name}" must be one of ${def.values.map((v) => `"${v}"`).join(', ')} (got ${show(value)}).`);
        return mapped;
      }
      case 'layer': {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value.trim() !== '') return value.trim();
        return fail(`"${name}" must be a layer id or name (got ${show(value)}).`);
      }
      case 'layers': {
        const list = Array.isArray(value) ? value : [value];
        if (!list.length) fail(`"${name}" must list at least one layer id or name.`);
        if (list.length > 60) fail(`"${name}" lists too many layers (at most 60).`);
        const min = def.min ?? 1;
        if (list.length < min) fail(`"${name}" needs at least ${min} layers (got ${list.length}).`);
        return list.map((entry, i) => readField(`${name}[${i}]`, { k: 'layer' }, entry, env));
      }
      case 'weight': {
        const s = String(value).trim().toLowerCase();
        if (['normal', 'regular', '400'].includes(s)) return 'normal';
        if (['bold', 'bolder', '600', '700', '800', '900', 'semibold', 'heavy', 'black'].includes(s)) return 'bold';
        if (['light', 'lighter', '100', '200', '300'].includes(s)) return 'light';
        if (s === '500' || s === 'medium') return 'medium';
        return fail(`"${name}" must be "normal" or "bold" (got ${show(value)}).`);
      }
      case 'stops': {
        if (!Array.isArray(value) || value.length < 2) fail(`"${name}" needs at least two color stops, for example [["#000000", 0], ["#ffffff", 1]].`);
        if (value.length > 16) fail(`"${name}" has too many stops (at most 16).`);
        const stops = value.map((entry, i) => {
          let color;
          let offset;
          if (Array.isArray(entry)) [color, offset] = entry;
          else if (entry && typeof entry === 'object') { color = entry.color ?? entry.colour; offset = entry.offset ?? entry.position ?? entry.at ?? entry.stop; }
          else fail(`"${name}"[${i}] must be [color, offset] (got ${show(entry)}).`);
          const c = readField(`${name}[${i}] color`, { k: 'color', allowNone: true }, color, env);
          const o = readField(`${name}[${i}] offset`, { k: 'num', min: 0, max: 1 }, offset, env);
          return [c, o];
        });
        return stops.sort((a, b) => a[1] - b[1]);
      }
      case 'shadow': {
        if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`"${name}" must be an object like { "color": "rgba(0,0,0,0.5)", "blur": 8, "x": 2, "y": 4 } (got ${show(value)}).`);
        const out = { color: 'rgba(0,0,0,0.5)', blur: 4, x: 2, y: 2 };
        for (const [key, raw] of Object.entries(value)) {
          const k = { offset_x: 'x', offsetx: 'x', offset_y: 'y', offsety: 'y' }[normalizeKey(key)] ?? normalizeKey(key);
          if (k === 'color') out.color = readField(`${name}.color`, { k: 'color' }, raw, env);
          else if (k === 'blur') out.blur = readField(`${name}.blur`, { k: 'num', min: 0, max: 200 }, raw, env);
          else if (k === 'x' || k === 'y') out[k] = readField(`${name}.${k}`, { k: 'num', min: -1000, max: 1000 }, raw, env);
          else fail(`"${name}" has an unknown field "${key}" (allowed: color, blur, x, y).`);
        }
        return out;
      }
      default: return value;
    }
  }

  const CHECKS = {
    add_image(v) { if (!v.path && !v.from) fail('give "path" (a workspace image) or from: "last_generated".'); if (v.path && v.from) fail('give either "path" or "from", not both.'); },
    shape(v) {
      if ((v.kind === 'rect' || v.kind === 'ellipse') && (v.width === 0 || v.height === 0)) fail('"width" and "height" must not be 0 for a ' + v.kind + '.');
      if ((v.kind === 'line' || v.kind === 'arrow') && v.width === 0 && v.height === 0) fail('a ' + v.kind + ' needs a different end point: "width"/"height" are the offset from (x, y).');
    },
    update_layer(v) {
      const keys = ['name', 'x', 'y', 'width', 'height', 'opacity', 'visible', 'blend', 'rotate', 'align_x', 'align_y'];
      if (!keys.some((k) => v[k] !== undefined)) fail('nothing to change: give at least one of ' + keys.join(', ') + '.');
      if (v.align_x !== undefined && v.x !== undefined) fail('use either "x" or "align_x", not both.');
      if (v.align_y !== undefined && v.y !== undefined) fail('use either "y" or "align_y", not both.');
    },
    adjust(v) {
      const keys = ['brightness', 'contrast', 'saturation', 'hue', 'blur', 'sepia', 'grayscale', 'invert', 'sharpen', 'vignette', 'temperature', 'exposure'];
      if (!keys.some((k) => v[k] !== undefined)) fail('nothing to adjust: give at least one of ' + keys.join(', ') + '.');
    },
    resize_image(v) { if (v.width === undefined && v.height === undefined) fail('give "width" and/or "height" (the other keeps the aspect ratio).'); },
    rotate(v) { if (v.degrees % 90 !== 0) fail('"degrees" must be a multiple of 90 (use update_layer "rotate" for any other angle of one layer).'); },
    clear_area: regionCheck,
    fill_area: regionCheck,
    ai_edit(v) {
      const given = ['x', 'y', 'width', 'height'].filter((k) => v[k] !== undefined);
      if (given.length && given.length < 4) fail('for a region give all of x, y, width and height (or none of them).');
    },
    align(v) {
      if (v.horizontal === undefined && v.vertical === undefined) fail('give "horizontal" (left/center/right) and/or "vertical" (top/middle/bottom).');
    },
    undo() {},
  };
  function regionCheck(v) { if (v.width <= 0 || v.height <= 0) fail('"width" and "height" must be positive.'); }

  function normalizeOp(raw) {
    const key = raw.op !== undefined ? 'op' : raw.operation !== undefined ? 'operation' : raw.action !== undefined ? 'action' : 'type';
    const value = raw[key];
    if (typeof value !== 'string' || !value.trim()) fail('the step has no "op". Each step is an object like { "op": "text", ... }.');
    let op = normalizeKey(value);
    op = OP_ALIASES[op] ?? op;
    return { op, key };
  }

  // One step as given by the model -> checked, canonical fields. Throws StepError with a message that says what to fix.
  function validateStep(raw, env) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('a step must be an object like { "op": "text", ... }.');
    const { op, key: opKey } = normalizeOp(raw);
    const spec = SPECS[op];
    if (!spec) {
      const near = closest(op, OPS_LIST);
      fail(`unknown op "${op}"${near ? ` (did you mean "${near}"?)` : ''}. Valid ops: ${OPS_LIST.join(', ')}.`);
    }
    const out = { op };
    for (const [rawKey, rawValue] of Object.entries(raw)) {
      if (rawKey === opKey) continue;
      let k = normalizeKey(rawKey);
      if (!Object.hasOwn(spec, k)) k = FIELD_ALIASES[op]?.[k] ?? FIELD_ALIASES['*'][k] ?? k;
      if (!Object.hasOwn(spec, k)) {
        const near = closest(k, Object.keys(spec));
        fail(`unknown field "${rawKey}"${near ? ` (did you mean "${near}"?)` : ''}. Fields of ${op}: ${Object.keys(spec).join(', ') || 'none'}.`);
      }
      if (rawValue === undefined || rawValue === null) continue;
      if (out[k] !== undefined && normalizeKey(rawKey) !== k) continue;
      out[k] = readField(k, spec[k], rawValue, env);
    }
    for (const [k, def] of Object.entries(spec)) {
      if (def.req && out[k] === undefined) fail(`missing required field "${k}". Fields of ${op}: ${Object.keys(spec).join(', ')}.`);
    }
    CHECKS[op]?.(out);
    return out;
  }

  // The whole batch is checked before anything runs. Returns { steps } or { error, failed_step }.
  function validateSteps(rawSteps, env) {
    let list = rawSteps;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { return { error: '"steps" must be an array of operations (the text given is not valid JSON).', failed_step: 0 }; } }
    if (list && typeof list === 'object' && !Array.isArray(list)) list = Array.isArray(list.steps) ? list.steps : [list];
    if (!Array.isArray(list) || !list.length) return { error: '"steps" must be a non-empty array of operations such as [{ "op": "new_document", "width": 1080, "height": 1080 }].', failed_step: 0 };
    if (list.length > MAX_STEPS) return { error: `Too many steps (${list.length}); send at most ${MAX_STEPS} per call and continue in another call.`, failed_step: 0 };
    const steps = [];
    for (let i = 0; i < list.length; i++) {
      try { steps.push(validateStep(list[i], env)); } catch (error) {
        if (!(error instanceof StepError)) throw error;
        const label = typeof list[i]?.op === 'string' ? list[i].op : typeof list[i]?.type === 'string' ? list[i].type : '?';
        return { error: `Step ${i + 1} (${label}): ${error.message} Nothing was changed: every step is checked before any runs.`, failed_step: i + 1 };
      }
    }
    if (steps.length > 1 && steps.some((s) => s.op === 'undo')) return { error: 'Step ' + (steps.findIndex((s) => s.op === 'undo') + 1) + ' (undo): "undo" must be the only step of its call. Nothing was changed.', failed_step: steps.findIndex((s) => s.op === 'undo') + 1 };
    return { steps };
  }

  // ---------------------------------------------------------------- pure geometry and text helpers
  // Resolves a layer reference (id or exact name, then case-insensitive name) in a list of { id, name }.
  function findLayer(layers, ref, selectedId) {
    const list = layers.map((l) => `${l.id} "${l.name}"`);
    const text = String(ref).trim().replace(/^#/, '');
    if (typeof ref === 'number' || /^\d+$/.test(text)) {
      const hit = layers.find((l) => l.id === Number(text));
      if (hit) return hit;
    }
    const exact = layers.filter((l) => l.name === String(ref).trim());
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) fail(`Several layers are named "${ref}" (ids ${exact.map((l) => l.id).join(', ')}): use the id.`);
    const loose = layers.filter((l) => String(l.name).trim().toLowerCase() === String(ref).trim().toLowerCase());
    if (loose.length === 1) return loose[0];
    if (loose.length > 1) fail(`Several layers are named like "${ref}" (ids ${loose.map((l) => l.id).join(', ')}): use the id.`);
    const word = String(ref).trim().toLowerCase();
    if (word === 'selected' || word === 'current') { const s = layers.find((l) => l.id === selectedId); if (s) return s; }
    if (word === 'top' && layers.length) return layers[layers.length - 1];
    if (word === 'bottom' && layers.length) return layers[0];
    return fail(`Unknown layer ${show(ref)}. ${layers.length ? 'Layers (bottom to top): ' + list.slice(0, 40).join(', ') + (list.length > 40 ? ', ...' : '') + '.' : 'The document has no layers yet.'}`);
  }

  // Word wrap by a measuring function; "\n" starts a new line; a word wider than the box is broken only when breakWords.
  function wrapLines(text, maxWidth, measure, breakWords = true) {
    const out = [];
    for (const paragraph of String(text).split(/\r?\n/)) {
      if (paragraph === '') { out.push(''); continue; }
      let line = '';
      for (const word of paragraph.split(/ +/)) {
        const attempt = line ? line + ' ' + word : word;
        if (measure(attempt) <= maxWidth || !line && !breakWords) { line = attempt; continue; }
        if (line) { out.push(line); line = ''; }
        if (measure(word) <= maxWidth || !breakWords) { line = word; continue; }
        let piece = '';
        for (const ch of word) {
          if (piece && measure(piece + ch) > maxWidth) { out.push(piece); piece = ch; } else piece += ch;
        }
        line = piece;
      }
      out.push(line);
    }
    return out;
  }

  // Largest whole font size (never above start) whose measured block fits: measure(size) -> { width, height }.
  function fitFontSize(measure, start, maxWidth, maxHeight, minSize = 6) {
    const fits = (size) => { const m = measure(size); return m.width <= maxWidth + 0.5 && (maxHeight === undefined || m.height <= maxHeight + 0.5); };
    const top = Math.max(minSize, Math.floor(start));
    if (fits(top)) return top;
    if (!fits(minSize)) return null;
    let low = minSize;
    let high = top;
    while (high - low > 1) { const mid = (low + high) >> 1; if (fits(mid)) low = mid; else high = mid; }
    return low;
  }

  // Canvas px -> layer-pixel matrix [a, b, c, d, e, f] (for ctx.setTransform) of a layer drawn at x, y, width, height, rotated about its center.
  function canvasToLocal(layer) {
    const w = layer.width || 1;
    const h = layer.height || 1;
    const wo = layer.width_original || w;
    const ho = layer.height_original || h;
    const sx = wo / w;
    const sy = ho / h;
    const theta = ((layer.rotate || 0) * Math.PI) / 180;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const cx = layer.x + w / 2;
    const cy = layer.y + h / 2;
    return [sx * c, -sy * s, sx * s, sy * c, sx * (-c * cx - s * cy) + wo / 2, sy * (s * cx - c * cy) + ho / 2];
  }
  // A point of the layer's own pixels -> canvas px.
  function localToCanvas(layer, lx, ly) {
    const w = layer.width || 1;
    const h = layer.height || 1;
    const wo = layer.width_original || w;
    const ho = layer.height_original || h;
    const dx = (lx - wo / 2) * (w / wo);
    const dy = (ly - ho / 2) * (h / ho);
    const theta = ((layer.rotate || 0) * Math.PI) / 180;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return { x: layer.x + w / 2 + dx * c - dy * s, y: layer.y + h / 2 + dx * s + dy * c };
  }

  // Moves that put each box (visible-pixel boxes { id, x, y, width, height }) against a target box.
  function alignMoves(items, target, { horizontal, vertical, margin = 0 }) {
    return items.map((b) => {
      let dx = 0;
      let dy = 0;
      if (horizontal === 'left') dx = target.x + margin - b.x;
      else if (horizontal === 'right') dx = target.x + target.width - margin - (b.x + b.width);
      else if (horizontal === 'center') dx = target.x + target.width / 2 - (b.x + b.width / 2);
      if (vertical === 'top') dy = target.y + margin - b.y;
      else if (vertical === 'bottom') dy = target.y + target.height - margin - (b.y + b.height);
      else if (vertical === 'middle') dy = target.y + target.height / 2 - (b.y + b.height / 2);
      return { id: b.id, dx: round(dx), dy: round(dy) };
    });
  }
  // Equal gaps along an axis. With gap: the first box stays and the rest follow at that gap; without: first and last stay.
  function distributeMoves(items, axis, gap) {
    const horizontal = axis === 'horizontal';
    const pos = (b) => (horizontal ? b.x : b.y);
    const size = (b) => (horizontal ? b.width : b.height);
    const sorted = [...items].sort((a, b) => pos(a) - pos(b));
    let step = gap;
    if (step === undefined) {
      if (sorted.length < 3) return sorted.map((b) => ({ id: b.id, dx: 0, dy: 0 }));
      const span = pos(sorted[sorted.length - 1]) + size(sorted[sorted.length - 1]) - pos(sorted[0]);
      step = (span - sorted.reduce((sum, b) => sum + size(b), 0)) / (sorted.length - 1);
    }
    let cursor = pos(sorted[0]);
    return sorted.map((b) => {
      const delta = round(cursor - pos(b));
      cursor += size(b) + step;
      return { id: b.id, dx: horizontal ? delta : 0, dy: horizontal ? 0 : delta };
    });
  }

  // Grid spacing in canvas px: 100 when the picture is shown big enough, coarser when the lines would crowd.
  function gridStep(scale) {
    for (const step of [100, 200, 250, 500, 1000, 2000, 5000, 10000]) if (step * scale >= 36) return step;
    return 10000;
  }

  // The part of `outer` the box sticks out of, in px per side (all 0 when it lies inside).
  function overhang(box, W, H) {
    return { left: Math.max(0, -box.x), top: Math.max(0, -box.y), right: Math.max(0, box.x + box.width - W), bottom: Math.max(0, box.y + box.height - H) };
  }

  const fontFamily = (font) => {
    const name = String(font || 'Arial').trim();
    if (/[,"']/.test(name)) return name;
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(name)) return name;
    return `"${name}", "Arial", sans-serif`;
  };
  const fontString = (spec) => `${spec.italic ? 'italic ' : ''}${{ bold: '700', light: '300', medium: '500' }[spec.weight] ?? '400'} ${spec.size}px ${fontFamily(spec.font)}`;

  // ---------------------------------------------------------------- session (needs the editor window)
  const locks = new WeakMap();
  let lastGeneratedImage = null;

  function openSession(win, helpers) {
    const app = win?.MiniPaintApp;
    const A = app?.Actions;
    const cfg = win?.AppConfig ?? app?.Config;
    const Layers = win?.Layers ?? app?.Layers;
    const State = win?.State ?? app?.State;
    if (!A || !cfg || !Layers || !State || !win.document) fail('The Photo Editor is not ready yet.');
    const S = { win, A, cfg, Layers, State, helpers: helpers ?? {}, doc: win.document, Image: win.Image, actions: [], dimsChanged: false, GUI: app.GUI };
    S.isColor = makeColorChecker(S.doc);
    return S;
  }

  function makeColorChecker(doc) {
    let ctx = null;
    try { ctx = doc.createElement('canvas').getContext('2d'); } catch { ctx = null; }
    return (text) => {
      if (HEX.test(text)) return true;
      if (!ctx) return defaultIsColor(text);
      ctx.fillStyle = '#010203';
      ctx.fillStyle = text;
      const first = ctx.fillStyle;
      ctx.fillStyle = '#fafbfc';
      ctx.fillStyle = text;
      return first === ctx.fillStyle;
    };
  }

  const W = (S) => Number(S.cfg.WIDTH) || fail('The Photo Editor has no canvas yet.');
  const H = (S) => Number(S.cfg.HEIGHT) || fail('The Photo Editor has no canvas yet.');
  const isReal = (l) => l && l.type != null;
  // Layers that hold something, bottom to top.
  const stack = (S) => S.cfg.layers.map((l, i) => [l, i]).filter(([l]) => isReal(l)).sort((a, b) => (a[0].order - b[0].order) || (a[1] - b[1])).map(([l]) => l);
  const selectedId = (S) => (isReal(S.cfg.layer) ? S.cfg.layer.id : null);
  const resolve = (S, ref) => findLayer(stack(S), ref, selectedId(S));

  function makeCanvas(S, w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (w > MAX_SIDE * 2 || h > MAX_SIDE * 2 || w * h > MAX_AREA) fail(`That would need a ${w}x${h} px picture, which is too large (at most ${MAX_AREA / 1e6} megapixels).`);
    const canvas = S.doc.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  const ctx2d = (canvas) => canvas.getContext('2d', { willReadFrequently: true }) ?? fail('The browser could not create a drawing surface.');
  const release = (canvas) => { try { canvas.width = 1; canvas.height = 1; } catch { /* already gone */ } };

  function loadImage(S, src) {
    return new Promise((resolveImage, reject) => {
      const img = new S.Image();
      img.onload = () => resolveImage(img);
      img.onerror = () => reject(new StepError('The picture could not be decoded (is it a valid PNG, JPEG, WebP, GIF or BMP?).'));
      img.src = src;
    });
  }
  const canvasToImage = (S, canvas) => loadImage(S, canvas.toDataURL('image/png'));
  const pngBase64 = (canvas) => canvas.toDataURL('image/png').split(',')[1];

  async function runActions(S, actions) {
    const done = [];
    try {
      for (const action of actions) { await action.do(); done.push(action); }
    } catch (error) {
      for (const action of done.reverse()) { try { await action.undo(); } catch { /* best effort */ } }
      throw error instanceof StepError ? error : new StepError('The editor refused the change: ' + (error?.message ?? error));
    }
    S.actions.push(...done);
  }

  // ---------------------------------------------------------------- layers: describe, order, names
  function describe(S, layer) {
    const order = stack(S).indexOf(layer) + 1;
    return { id: layer.id, name: layer.name, type: layer.type, x: round(layer.x), y: round(layer.y), width: round(layer.width), height: round(layer.height), opacity: layer.opacity, visible: layer.visible !== false, blend: BLEND_NAME[layer.composition] ?? 'normal', order };
  }
  function uniqueName(S, wanted, ignore) {
    const base = String(wanted || 'Layer').trim().slice(0, 120) || 'Layer';
    const taken = new Set(S.cfg.layers.filter((l) => l !== ignore && isReal(l)).map((l) => String(l.name).toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 2; n < 1000; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
    return base;
  }
  const topOrder = (S) => Math.max(0, ...S.cfg.layers.filter(isReal).map((l) => l.order)) + 1;
  // Set_object_property actions that give the stack (layers bottom to top) consecutive orders from the current lowest.
  function restackActions(S, sequence) {
    const base = Math.min(...sequence.map((l) => l.order));
    return sequence.map((layer, i) => (layer.order === base + i ? null : new S.A.Set_object_property_action(layer, 'order', base + i))).filter(Boolean);
  }
  const normRotate = (deg) => ((deg % 360) + 360) % 360;

  // Adds an image layer. o: { name, x, y, width, height, wo, ho, opacity, blend, rotate, order, visible, meta }.
  async function addImageLayer(S, image, o, extraActions = []) {
    const wo = o.wo ?? image.naturalWidth ?? image.width;
    const ho = o.ho ?? image.naturalHeight ?? image.height;
    const settings = {
      type: 'image', name: uniqueName(S, o.name), link: image, x: round(o.x ?? 0), y: round(o.y ?? 0), width: Math.max(1, round(o.width ?? wo)), height: Math.max(1, round(o.height ?? ho)),
      width_original: wo, height_original: ho, opacity: o.opacity ?? 100, composition: BLEND[o.blend] ?? 'source-over', rotate: normRotate(o.rotate ?? 0), visible: o.visible !== false, order: o.order ?? topOrder(S),
    };
    if (o.meta) settings._relay = o.meta;
    const insert = new S.A.Insert_layer_action(settings);
    await runActions(S, [insert, ...extraActions]);
    const layer = S.cfg.layers.find((l) => l.id === insert.inserted_layer_id);
    if (!layer) fail('The editor did not add the layer.');
    return layer;
  }
  async function addCanvasLayer(S, canvas, o, extra) {
    const image = await canvasToImage(S, canvas);
    const layer = await addImageLayer(S, image, { wo: canvas.width, ho: canvas.height, ...o }, extra);
    release(canvas);
    return layer;
  }

  // ---------------------------------------------------------------- rendering
  function renderLayerTo(S, ctx, layer, plain) {
    ctx.save();
    ctx.globalAlpha = plain ? 1 : (layer.opacity ?? 100) / 100;
    ctx.globalCompositeOperation = plain ? 'source-over' : layer.composition || 'source-over';
    try { S.Layers.render_object(ctx, plain ? { ...layer, visible: true } : layer); } finally { ctx.restore(); }
  }
  // All visible layers (or those given, bottom to top) onto ctx in canvas coordinates.
  function compositeTo(S, ctx, layers) {
    for (const layer of layers ?? stack(S)) if (layer.visible !== false && isReal(layer)) renderLayerTo(S, ctx, layer, false);
  }
  function renderedCanvas(S, layers) {
    const canvas = makeCanvas(S, W(S), H(S));
    compositeTo(S, ctx2d(canvas), layers);
    return canvas;
  }
  function layerCanvas(S, layer) {
    const canvas = makeCanvas(S, W(S), H(S));
    renderLayerTo(S, ctx2d(canvas), layer, true);
    return canvas;
  }
  // Pixels of an image layer in its own resolution.
  function localCanvas(S, layer) {
    const wo = layer.width_original || layer.link.naturalWidth || layer.link.width;
    const ho = layer.height_original || layer.link.naturalHeight || layer.link.height;
    const canvas = makeCanvas(S, wo, ho);
    ctx2d(canvas).drawImage(layer.link, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  const isImageLayer = (l) => l.type === 'image' && l.link;

  // Where the layer's non-transparent pixels are, in canvas px (may stick out of the canvas), or null when it has none.
  function layerBBox(S, layer) {
    const scan = (canvas) => {
      const data = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
      const w = canvas.width;
      const h = canvas.height;
      let minX = w; let minY = h; let maxX = -1; let maxY = -1;
      for (let y = 0; y < h; y++) {
        let rowHit = false;
        for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) {
          if (data[i] > 8) { rowHit = true; if (x < minX) minX = x; if (x > maxX) maxX = x; }
        }
        if (rowHit) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
      }
      return maxX < 0 ? null : { minX, minY, maxX: maxX + 1, maxY: maxY + 1 };
    };
    if (isImageLayer(layer) && layer.width > 0 && layer.height > 0) {
      const wo = layer.width_original || layer.link.naturalWidth || layer.width;
      const ho = layer.height_original || layer.link.naturalHeight || layer.height;
      const k = Math.max(1, Math.sqrt((wo * ho) / 1.2e6));
      const canvas = makeCanvas(S, Math.ceil(wo / k), Math.ceil(ho / k));
      ctx2d(canvas).drawImage(layer.link, 0, 0, canvas.width, canvas.height);
      const box = scan(canvas);
      release(canvas);
      if (!box) return null;
      const lx0 = Math.max(0, box.minX * k);
      const ly0 = Math.max(0, box.minY * k);
      const lx1 = Math.min(wo, box.maxX * k);
      const ly1 = Math.min(ho, box.maxY * k);
      const corners = [[lx0, ly0], [lx1, ly0], [lx1, ly1], [lx0, ly1]].map(([lx, ly]) => localToCanvas(layer, lx, ly));
      const xs = corners.map((p) => p.x);
      const ys = corners.map((p) => p.y);
      const x = Math.floor(Math.min(...xs) + 1e-6);
      const y = Math.floor(Math.min(...ys) + 1e-6);
      return { x, y, width: Math.max(1, Math.ceil(Math.max(...xs) - 1e-6) - x), height: Math.max(1, Math.ceil(Math.max(...ys) - 1e-6) - y) };
    }
    const k = Math.max(1, Math.sqrt((W(S) * H(S)) / 1.2e6));
    const canvas = makeCanvas(S, Math.ceil(W(S) / k), Math.ceil(H(S) / k));
    const ctx = ctx2d(canvas);
    ctx.setTransform(1 / k, 0, 0, 1 / k, 0, 0);
    renderLayerTo(S, ctx, layer, true);
    const box = scan(canvas);
    release(canvas);
    if (!box) return null;
    const x = Math.floor(box.minX * k);
    const y = Math.floor(box.minY * k);
    return { x, y, width: Math.max(1, Math.ceil(box.maxX * k) - x), height: Math.max(1, Math.ceil(box.maxY * k) - y) };
  }

  // Layers that are not plain images (miniPaint's own text, shapes...) become image layers the size of the canvas.
  function rasterSettings(S, layer) {
    const canvas = layerCanvas(S, layer);
    return { canvas, settings: { type: 'image', x: 0, y: 0, width: canvas.width, height: canvas.height, width_original: canvas.width, height_original: canvas.height, rotate: 0, render_function: null, data: null, params: {} } };
  }
  async function rasterizeActions(S, layers) {
    const actions = [];
    for (const layer of layers) {
      if (isImageLayer(layer)) continue;
      const { canvas, settings } = rasterSettings(S, layer);
      const link = await canvasToImage(S, canvas);
      release(canvas);
      actions.push(new S.A.Update_layer_action(layer.id, { ...settings, link }));
    }
    return actions;
  }
  // The pixels of a layer to paint on: { canvas, matrix (canvas px -> pixel), base (settings to add when it must become an image) }.
  async function pixelSource(S, layer) {
    if (isImageLayer(layer)) return { canvas: localCanvas(S, layer), matrix: canvasToLocal(layer), base: {} };
    const { canvas, settings } = rasterSettings(S, layer);
    return { canvas, matrix: [1, 0, 0, 1, 0, 0], base: settings };
  }
  async function commitPixels(S, layer, source, canvas, extra = {}) {
    const link = await canvasToImage(S, canvas);
    const action = new S.A.Update_layer_action(layer.id, { ...source.base, ...extra, link, width_original: canvas.width, height_original: canvas.height });
    release(canvas);
    return action;
  }

  // Draws `image` into a box (w x h) as a new canvas: cover crops, contain letterboxes, stretch fills; native resolution is kept.
  function fitCanvas(S, image, boxW, boxH, mode) {
    const iw = image.naturalWidth || image.width;
    const ih = image.naturalHeight || image.height;
    let k;
    if (mode === 'stretch') k = Math.max(iw / boxW, ih / boxH);
    else if (mode === 'contain') k = Math.max(iw / boxW, ih / boxH);
    else k = Math.min(iw / boxW, ih / boxH);
    k = Math.max(k, 0.01);
    const canvas = makeCanvas(S, boxW * k, boxH * k);
    const ctx = ctx2d(canvas);
    ctx.imageSmoothingQuality = 'high';
    if (mode === 'stretch') ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    else {
      const scale = mode === 'contain' ? Math.min(canvas.width / iw, canvas.height / ih) : Math.max(canvas.width / iw, canvas.height / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(image, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    }
    return canvas;
  }
  const aspectName = (w, h) => (Math.abs(w / h - 1) < 0.1 ? 'square' : w > h ? 'landscape' : 'portrait');
  // A model's answer in a box: slight aspect differences are stretched, larger ones cropped (or letterboxed).
  const fitMode = (iw, ih, boxW, boxH, big = 'cover') => (Math.abs(iw / ih / (boxW / boxH) - 1) < 0.06 ? 'stretch' : big);

  // ---------------------------------------------------------------- text
  async function fontReady(S, font, text) {
    try {
      if (S.doc.fonts?.load) await Promise.race([S.doc.fonts.load(font, text.slice(0, 40)), new Promise((r) => setTimeout(r, 1500))]);
    } catch { /* system font: nothing to load */ }
  }
  function layoutText(S, spec) {
    const mctx = ctx2d(makeCanvas(S, 1, 1));
    mctx.font = fontString(spec);
    if ('letterSpacing' in mctx) mctx.letterSpacing = `${spec.letter_spacing || 0}px`;
    const measure = (t) => mctx.measureText(t).width;
    const lines = spec.max_width ? wrapLines(spec.text, spec.max_width, measure, spec.break_words !== false) : String(spec.text).split(/\r?\n/);
    const widths = lines.map(measure);
    const lh = spec.size * spec.line_height;
    return { lines, width: Math.max(1, Math.ceil(Math.max(0, ...widths))), height: Math.max(1, Math.ceil((lines.length - 1) * lh + spec.size * 1.2)), lh, widths };
  }
  async function drawText(S, spec, forceLayout) {
    await fontReady(S, fontString(spec), spec.text);
    const layout = forceLayout ?? layoutText(S, spec);
    const sw = spec.stroke_width || 0;
    const sh = spec.shadow;
    const shadowExtent = sh ? sh.blur * 1.5 + Math.max(Math.abs(sh.x), Math.abs(sh.y)) : 0;
    const pad = Math.ceil(Math.max(2, sw + 1, shadowExtent + 1, spec.size * 0.15));
    const canvas = makeCanvas(S, layout.width + pad * 2, layout.height + pad * 2);
    const ctx = ctx2d(canvas);
    ctx.font = fontString(spec);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spec.letter_spacing || 0}px`;
    ctx.textBaseline = 'top';
    ctx.textAlign = spec.align;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    const dx = pad + (spec.align === 'left' ? 0 : spec.align === 'center' ? layout.width / 2 : layout.width);
    layout.lines.forEach((line, i) => {
      const y = pad + i * layout.lh;
      let shadowUsed = false;
      const useShadow = () => {
        if (!sh || shadowUsed) { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; return; }
        shadowUsed = true;
        ctx.shadowColor = sh.color; ctx.shadowBlur = sh.blur; ctx.shadowOffsetX = sh.x; ctx.shadowOffsetY = sh.y;
      };
      if (sw > 0 && spec.stroke_color) {
        useShadow();
        ctx.lineWidth = sw * 2;
        ctx.strokeStyle = spec.stroke_color;
        ctx.strokeText(line, dx, y);
      }
      useShadow();
      ctx.fillStyle = spec.color;
      ctx.fillText(line, dx, y);
    });
    const left = spec.align === 'left' ? spec.x : spec.align === 'center' ? spec.x - layout.width / 2 : spec.x - layout.width;
    const layerX = round(left - pad);
    const layerY = round(spec.y - pad);
    return {
      canvas, layerX, layerY, pad, layout,
      textBox: { x: round(left), y: round(spec.y), width: layout.width, height: layout.height },
      anchorDx: spec.x - layerX, anchorDy: spec.y - layerY,
    };
  }
  const textMeta = (spec, drawn) => ({ kind: 'text', text: { spec: { ...spec }, anchor_dx: drawn.anchorDx, anchor_dy: drawn.anchorDy } });
  const textSummary = (spec) => ({ text: spec.text, font: spec.font, size: spec.size, color: spec.color, weight: spec.weight, align: spec.align });

  // ---------------------------------------------------------------- analysis for read / warnings / look
  const clipBox = (b, w, h) => {
    const x0 = clamp(b.x, 0, w);
    const y0 = clamp(b.y, 0, h);
    const x1 = clamp(b.x + b.width, 0, w);
    const y1 = clamp(b.y + b.height, 0, h);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  };

  function documentWarnings(S) {
    const out = [];
    const layers = stack(S);
    if (!layers.length) return out;
    const w = W(S);
    const h = H(S);
    const limited = layers.slice(-40);
    const label = (l) => `"${l.name}" (id ${l.id})`;
    const boxes = new Map();
    for (const layer of limited) { try { boxes.set(layer, layerBBox(S, layer)); } catch { boxes.set(layer, undefined); } }
    for (const layer of limited) {
      const box = boxes.get(layer);
      if (box === undefined) continue;
      if (layer.visible === false || layer.opacity === 0) continue;
      if (box === null) { out.push(`Layer ${label(layer)} is empty (no visible pixels); delete it or fill it.`); continue; }
      const o = overhang(box, w, h);
      if (box.x >= w || box.y >= h || box.x + box.width <= 0 || box.y + box.height <= 0) { out.push(`Layer ${label(layer)} lies completely outside the canvas (${w}x${h}); move it back with update_layer.`); continue; }
      const parts = [['left', o.left], ['right', o.right], ['top', o.top], ['bottom', o.bottom]].filter(([, v]) => v > 2).map(([side, v]) => `${round(v)}px past the ${side} edge`);
      const bleeds = box.x <= 0 && box.y <= 0 && box.x + box.width >= w && box.y + box.height >= h; // a picture that covers the whole canvas is deliberate
      if (parts.length && !bleeds) out.push(`Layer ${label(layer)} extends outside the canvas: ${parts.join(', ')}.`);
    }
    // layers hidden under opaque layers above them
    try {
      const k = Math.min(1, 400 / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * k));
      const ch = Math.max(1, Math.round(h * k));
      const covered = new Uint8Array(cw * ch);
      const mask = makeCanvas(S, cw, ch);
      const mctx = ctx2d(mask);
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        if (layer.visible === false || layer.opacity === 0 || !boxes.get(layer)) continue;
        mctx.setTransform(1, 0, 0, 1, 0, 0);
        mctx.clearRect(0, 0, cw, ch);
        mctx.setTransform(k, 0, 0, k, 0, 0);
        renderLayerTo(S, mctx, layer, true);
        const data = mctx.getImageData(0, 0, cw, ch).data;
        let visible = 0;
        let seen = 0;
        for (let p = 0; p < cw * ch; p++) { if (data[p * 4 + 3] > 20) { seen++; if (!covered[p]) visible++; } }
        if (seen > 8 && visible === 0) out.push(`Layer ${`"${layer.name}" (id ${layer.id})`} is completely hidden under the layers above it.`);
        if ((layer.opacity ?? 100) >= 95 && (!layer.composition || layer.composition === 'source-over')) for (let p = 0; p < cw * ch; p++) if (data[p * 4 + 3] >= 240) covered[p] = 1;
      }
      release(mask);
    } catch { /* analysis is best effort */ }
    // low-contrast text
    try {
      for (const layer of layers) {
        const meta = layer._relay;
        if (meta?.kind !== 'text' || layer.visible === false || !(layer.opacity > 0)) continue;
        const spec = meta.text.spec;
        const box = boxes.get(layer) ?? layerBBox(S, layer);
        const clipped = box && clipBox(box, w, h);
        if (!clipped) continue;
        const k = Math.min(1, 200 / Math.max(clipped.width, clipped.height));
        const cw = Math.max(1, Math.round(clipped.width * k));
        const ch = Math.max(1, Math.round(clipped.height * k));
        const under = makeCanvas(S, cw, ch);
        const uctx = ctx2d(under);
        uctx.setTransform(k, 0, 0, k, -clipped.x * k, -clipped.y * k);
        compositeTo(S, uctx, layers.slice(0, layers.indexOf(layer)));
        const data = uctx.getImageData(0, 0, cw, ch).data;
        release(under);
        const lums = [];
        const mean = { r: 0, g: 0, b: 0 };
        for (let p = 0; p < cw * ch; p++) {
          if (data[p * 4 + 3] < 128) continue;
          const c = { r: data[p * 4], g: data[p * 4 + 1], b: data[p * 4 + 2] };
          lums.push(luminance(c));
          mean.r += c.r; mean.g += c.g; mean.b += c.b;
        }
        if (lums.length < 4) continue;
        mean.r /= lums.length; mean.g /= lums.length; mean.b /= lums.length;
        lums.sort((a, b) => a - b);
        const low = lums[Math.floor(lums.length * 0.1)];
        const high = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.9))];
        const textColor = colorToRgb(S, spec.color);
        if (!textColor) continue;
        const alpha = (layer.opacity / 100) * textColor.a;
        const eff = { r: mean.r + (textColor.r - mean.r) * alpha, g: mean.g + (textColor.g - mean.g) * alpha, b: mean.b + (textColor.b - mean.b) * alpha };
        const lt = luminance(eff);
        const worst = Math.min(contrastRatio(lt, low), contrastRatio(lt, high));
        if (worst >= 3) continue;
        const stroke = spec.stroke_width >= 2 && spec.stroke_color ? colorToRgb(S, spec.stroke_color) : null;
        if (stroke) {
          const ls = luminance(stroke);
          if (contrastRatio(ls, low) >= 3 && contrastRatio(ls, high) >= 3) continue;
          if (contrastRatio(lt, ls) >= 3) continue;
        }
        out.push(`Text layer "${layer.name}" (id ${layer.id}) has low contrast (${worst.toFixed(1)}:1, at least 3:1 is needed) against what is under it; use a lighter or darker color, a stroke or shadow, or put a semi-transparent shape under it.`);
      }
    } catch { /* analysis is best effort */ }
    return out.slice(0, 14);
  }

  function colorToRgb(S, css) {
    const direct = parseHexColor(css) ?? parseRgbColor(css);
    if (direct) return direct;
    try {
      const ctx = ctx2d(makeCanvas(S, 1, 1));
      ctx.fillStyle = '#000000';
      ctx.fillStyle = css;
      const normal = ctx.fillStyle;
      return parseHexColor(normal) ?? parseRgbColor(normal);
    } catch { return null; }
  }

  function documentSummary(S, withBBox) {
    const layers = stack(S);
    const out = { width: W(S), height: H(S), selected: selectedId(S), layers: layers.map((l, i) => {
      const entry = { ...describe(S, l), order: i + 1 };
      if (withBBox) {
        try { entry.bbox = layerBBox(S, l); } catch { entry.bbox = null; }
        const meta = l._relay;
        if (meta?.kind === 'text') entry.text = textSummary(meta.text.spec);
        else if (meta?.kind) entry.kind = meta.kind;
      }
      return entry;
    }) };
    if (!layers.length) out.note = 'The document is empty. Start with new_document or open_image.';
    return out;
  }

  // ---------------------------------------------------------------- operations
  const OPS = {};
  const basename = (p) => String(p).replace(/\\/g, '/').split('/').pop().replace(/\.[a-z0-9]+$/i, '') || 'Image';

  function layoutResult(S, layer, extra = {}) {
    let bbox = null;
    try { bbox = layerBBox(S, layer); } catch { bbox = null; }
    return { ...describe(S, layer), bbox, ...extra };
  }
  const commonProps = (v) => ({ opacity: v.opacity, blend: v.blend, rotate: v.rotate });

  async function readImage(S, v) {
    let dataUrl;
    if (v.from === 'last_generated') {
      let last = null;
      try { last = await S.helpers.lastGenerated?.(); } catch { last = null; }
      last = last ?? lastGeneratedImage;
      if (!last) fail('There is no generated picture to use yet. Make one with ai_generate or generate_image, or give a workspace "path".');
      dataUrl = typeof last === 'string' ? last : `data:${last.mime || 'image/png'};base64,${last.data}`;
    } else {
      if (!S.helpers.readWorkspaceImage) fail('Reading workspace pictures is not available.');
      try { dataUrl = await S.helpers.readWorkspaceImage(v.path); } catch (error) { fail(`Could not read "${v.path}": ${error?.message ?? error}`); }
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) fail(`Could not read "${v.path}" as a picture.`);
    }
    return loadImage(S, dataUrl);
  }

  async function newDocument(S, width, height, transparent) {
    if (width * height > MAX_AREA) fail(`${width}x${height} px is too large (at most ${MAX_AREA / 1e6} megapixels).`);
    const A = S.A;
    await runActions(S, [
      new A.Refresh_action_attributes_action('undo'), new A.Prepare_canvas_action('undo'),
      new A.Update_config_action({ TRANSPARENCY: transparent, WIDTH: width, HEIGHT: height, ALPHA: 255, COLOR: '#008000', mouse: {}, visible_width: null, visible_height: null }),
      new A.Prepare_canvas_action('do'), new A.Refresh_action_attributes_action('do'),
      new A.Reset_layers_action(), new A.Init_canvas_zoom_action(), new A.Insert_layer_action({}),
    ]);
    S.dimsChanged = true;
  }

  OPS.new_document = async (S, v) => {
    const background = v.background ?? '#ffffff';
    const transparent = background === 'transparent';
    await newDocument(S, v.width, v.height, transparent);
    let layer = null;
    if (!transparent) {
      const canvas = makeCanvas(S, v.width, v.height);
      const ctx = ctx2d(canvas);
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      layer = await addCanvasLayer(S, canvas, { name: 'Background', x: 0, y: 0, width: v.width, height: v.height });
    }
    return { width: v.width, height: v.height, ...(layer ? { id: layer.id, name: layer.name } : { note: 'transparent document without layers; add layers with add_layer, text, shape or add_image.' }) };
  };

  OPS.open_image = async (S, v) => {
    const image = await readImage(S, v);
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) fail(`The picture is ${w}x${h} px; at most ${MAX_SIDE} px per side and ${MAX_AREA / 1e6} megapixels are supported.`);
    await newDocument(S, w, h, true);
    const layer = await addImageLayer(S, image, { name: basename(v.path), x: 0, y: 0, width: w, height: h, meta: { kind: 'image', source: v.path } });
    return { width: w, height: h, id: layer.id, name: layer.name };
  };

  OPS.add_image = async (S, v) => {
    const image = await readImage(S, v);
    const iw = image.naturalWidth;
    const ih = image.naturalHeight;
    if (iw > MAX_SIDE || ih > MAX_SIDE || iw * ih > MAX_AREA) fail(`The picture is ${iw}x${ih} px, which is too large.`);
    const name = v.name ?? (v.path ? basename(v.path) : 'Generated image');
    if (!stack(S).length) {
      await newDocument(S, iw, ih, true);
      const layer = await addImageLayer(S, image, { name, x: 0, y: 0, width: iw, height: ih, ...commonProps(v), meta: { kind: 'image', source: v.path ?? 'generated' } });
      return { ...layoutResult(S, layer), note: `the document was empty, so the canvas became ${iw}x${ih} px (the picture's size).` };
    }
    const cw = W(S);
    const ch = H(S);
    let w = v.width;
    let h = v.height;
    let pixels = image;
    let x = v.x;
    let y = v.y;
    let wo;
    let ho;
    if (w === undefined && h === undefined) {
      const s = Math.min(1, cw / iw, ch / ih);
      w = iw * s; h = ih * s;
    } else if (w === undefined) w = (h * iw) / ih;
    else if (h === undefined) h = (w * ih) / iw;
    else {
      const fit = v.fit ?? 'contain';
      if (fit === 'contain') {
        const s = Math.min(w / iw, h / ih);
        const dw = iw * s;
        const dh = ih * s;
        x = (x ?? (cw - w) / 2) + (w - dw) / 2;
        y = (y ?? (ch - h) / 2) + (h - dh) / 2;
        w = dw; h = dh;
      } else if (fit === 'cover') {
        const canvas = fitCanvas(S, image, w, h, 'cover');
        pixels = await canvasToImage(S, canvas);
        wo = canvas.width; ho = canvas.height;
        release(canvas);
      }
    }
    x = x ?? (cw - w) / 2;
    y = y ?? (ch - h) / 2;
    const layer = await addImageLayer(S, pixels, { name, x, y, width: w, height: h, wo, ho, ...commonProps(v), meta: { kind: 'image', source: v.path ?? 'generated' } });
    return layoutResult(S, layer);
  };

  OPS.add_layer = async (S, v) => {
    const canvas = makeCanvas(S, W(S), H(S));
    if (v.fill) { const ctx = ctx2d(canvas); ctx.fillStyle = v.fill; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    const layer = await addCanvasLayer(S, canvas, { name: v.name ?? 'Layer', x: 0, y: 0, width: W(S), height: H(S), ...commonProps(v), meta: { kind: 'layer' } });
    return layoutResult(S, layer);
  };

  function textSpec(v) {
    return {
      text: v.text, x: v.x, y: v.y, size: v.size ?? 48, color: v.color ?? '#ffffff', font: v.font ?? 'Arial', weight: v.weight ?? 'normal', italic: v.italic === true, align: v.align ?? 'left',
      stroke_color: v.stroke_color, stroke_width: v.stroke_width ?? (v.stroke_color ? 2 : 0), shadow: v.shadow, max_width: v.max_width, line_height: v.line_height ?? 1.2, letter_spacing: v.letter_spacing ?? 0,
    };
  }
  OPS.text = async (S, v) => {
    const spec = textSpec(v);
    const drawn = await drawText(S, spec);
    const snippet = spec.text.replace(/\s+/g, ' ').trim().slice(0, 24);
    const layer = await addCanvasLayer(S, drawn.canvas, { name: v.name ?? `Text: ${snippet}`, x: drawn.layerX, y: drawn.layerY, ...commonProps(v), meta: textMeta(spec, drawn) });
    return layoutResult(S, layer, { text_box: drawn.textBox, lines: drawn.layout.lines.length, size: spec.size });
  };

  OPS.fit_text = async (S, v) => {
    const layer = resolve(S, v.layer);
    const meta = layer._relay;
    if (meta?.kind !== 'text') fail(`Layer "${layer.name}" is not a text layer made by the text op; create it again with text (and max_width).`);
    const spec = { ...meta.text.spec };
    spec.x = layer.x + meta.text.anchor_dx;
    spec.y = layer.y + meta.text.anchor_dy;
    const wrap = v.max_height !== undefined || Boolean(spec.max_width);
    const trial = (size) => layoutText(S, { ...spec, size, max_width: wrap ? v.max_width : undefined, break_words: false });
    await fontReady(S, fontString(spec), spec.text);
    const best = fitFontSize((size) => trial(size), spec.size, v.max_width, v.max_height);
    if (best === null) fail(`The text cannot fit ${v.max_width}${v.max_height ? 'x' + v.max_height : ''} px even at size 6; allow a larger box or shorten the text.`);
    const previous = spec.size;
    const next = { ...spec, size: best, max_width: wrap ? v.max_width : undefined, break_words: false };
    if (best === previous && JSON.stringify(next.max_width) === JSON.stringify(spec.max_width)) {
      return { ...layoutResult(S, layer), size: best, changed: false, note: 'the text already fits.' };
    }
    const drawn = await drawText(S, next);
    const link = await canvasToImage(S, drawn.canvas);
    const action = new S.A.Update_layer_action(layer.id, {
      link, x: drawn.layerX, y: drawn.layerY, width: drawn.canvas.width, height: drawn.canvas.height, width_original: drawn.canvas.width, height_original: drawn.canvas.height, rotate: 0,
      _relay: textMeta(next, drawn),
    });
    release(drawn.canvas);
    await runActions(S, [action]);
    return layoutResult(S, layer, { size: best, previous_size: previous, changed: true, text_box: drawn.textBox, lines: drawn.layout.lines.length });
  };

  function shapeGeometry(v) {
    const sw = v.stroke_width ?? (v.stroke && v.stroke !== 'transparent' ? 4 : 0);
    const isLine = v.kind === 'line' || v.kind === 'arrow';
    const lineWidth = isLine ? (v.stroke_width ?? 4) : sw;
    let x0 = v.x;
    let y0 = v.y;
    let x1 = v.x + v.width;
    let y1 = v.y + v.height;
    if (!isLine) { [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)]; [y0, y1] = [Math.min(y0, y1), Math.max(y0, y1)]; }
    const head = v.kind === 'arrow' ? Math.max(lineWidth * 3.5, 16) : 0;
    const sh = v.shadow;
    const pad = Math.ceil(lineWidth / 2 + head * 0.6 + (sh ? sh.blur * 1.5 + Math.max(Math.abs(sh.x), Math.abs(sh.y)) : 0) + 2);
    const minX = Math.min(x0, x1);
    const minY = Math.min(y0, y1);
    const ox = Math.floor(minX - pad);
    const oy = Math.floor(minY - pad);
    return { sw: lineWidth, x0, y0, x1, y1, head, pad, ox, oy, cw: Math.ceil(Math.max(x0, x1) + pad) - ox, ch: Math.ceil(Math.max(y0, y1) + pad) - oy, isLine };
  }
  function roundedRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  OPS.shape = async (S, v) => {
    const g = shapeGeometry(v);
    const canvas = makeCanvas(S, g.cw, g.ch);
    const ctx = ctx2d(canvas);
    ctx.translate(-g.ox, -g.oy);
    ctx.lineJoin = 'round';
    const none = (c) => !c || c === 'transparent';
    if (v.shadow) { ctx.shadowColor = v.shadow.color; ctx.shadowBlur = v.shadow.blur; ctx.shadowOffsetX = v.shadow.x; ctx.shadowOffsetY = v.shadow.y; }
    if (g.isLine) {
      const color = !none(v.stroke) ? v.stroke : !none(v.fill) ? v.fill : '#000000';
      const dx = g.x1 - g.x0;
      const dy = g.y1 - g.y0;
      const len = Math.hypot(dx, dy);
      const ux = dx / len;
      const uy = dy / len;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = g.sw;
      ctx.lineCap = v.kind === 'line' ? 'round' : 'butt';
      const headLen = Math.min(g.head, len * 0.6);
      ctx.beginPath();
      ctx.moveTo(g.x0, g.y0);
      ctx.lineTo(g.x1 - ux * (v.kind === 'arrow' ? headLen * 0.85 : 0), g.y1 - uy * (v.kind === 'arrow' ? headLen * 0.85 : 0));
      ctx.stroke();
      if (v.kind === 'arrow') {
        const spread = headLen * 0.5;
        ctx.beginPath();
        ctx.moveTo(g.x1, g.y1);
        ctx.lineTo(g.x1 - ux * headLen + -uy * spread, g.y1 - uy * headLen + ux * spread);
        ctx.lineTo(g.x1 - ux * headLen - -uy * spread, g.y1 - uy * headLen - ux * spread);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      const fillColor = v.fill !== undefined ? (none(v.fill) ? null : v.fill) : (none(v.stroke) ? '#000000' : null);
      const strokeColor = none(v.stroke) ? null : v.stroke;
      const w = g.x1 - g.x0;
      const h = g.y1 - g.y0;
      ctx.beginPath();
      if (v.kind === 'ellipse') ctx.ellipse(g.x0 + w / 2, g.y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else if (v.radius) roundedRectPath(ctx, g.x0, g.y0, w, h, v.radius);
      else ctx.rect(g.x0, g.y0, w, h);
      if (fillColor) { ctx.fillStyle = fillColor; ctx.fill(); }
      if (strokeColor) {
        if (fillColor) { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
        ctx.strokeStyle = strokeColor; ctx.lineWidth = g.sw || 4; ctx.stroke();
      }
    }
    const names = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow' };
    const layer = await addCanvasLayer(S, canvas, { name: v.name ?? names[v.kind], x: g.ox, y: g.oy, ...commonProps(v), meta: { kind: 'shape', shape: v.kind, fill: v.fill, stroke: v.stroke } });
    return layoutResult(S, layer);
  };

  function paintGradient(ctx, v) {
    const gradient = v.kind === 'radial' ? ctx.createRadialGradient(v.x1, v.y1, 0, v.x1, v.y1, Math.max(1, Math.hypot(v.x2 - v.x1, v.y2 - v.y1))) : ctx.createLinearGradient(v.x1, v.y1, v.x2, v.y2);
    for (const [color, offset] of v.stops) gradient.addColorStop(offset, color === 'transparent' ? 'rgba(0,0,0,0)' : color);
    ctx.fillStyle = gradient;
  }
  OPS.gradient = async (S, v) => {
    if (v.layer === undefined || String(v.layer).toLowerCase() === 'new') {
      const canvas = makeCanvas(S, W(S), H(S));
      const ctx = ctx2d(canvas);
      paintGradient(ctx, v);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const layer = await addCanvasLayer(S, canvas, { name: v.name ?? 'Gradient', x: 0, y: 0, width: W(S), height: H(S), ...commonProps(v), meta: { kind: 'gradient' } });
      return layoutResult(S, layer);
    }
    const layer = resolve(S, v.layer);
    const source = await pixelSource(S, layer);
    const ctx = ctx2d(source.canvas);
    ctx.setTransform(...source.matrix);
    paintGradient(ctx, v);
    ctx.fillRect(-W(S), -H(S), W(S) * 3, H(S) * 3);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    await runActions(S, [await commitPixels(S, layer, source, source.canvas)]);
    return layoutResult(S, layer);
  };

  OPS.select_layer = async (S, v) => {
    const layer = resolve(S, v.layer);
    await runActions(S, [new S.A.Select_layer_action(layer.id, true)]);
    return describe(S, layer);
  };

  OPS.update_layer = async (S, v) => {
    const layer = resolve(S, v.layer);
    const props = {};
    if (v.name !== undefined) props.name = uniqueName(S, v.name, layer);
    let w = layer.width;
    let h = layer.height;
    if (v.width !== undefined && v.height === undefined) { w = v.width; h = (v.width * layer.height) / layer.width; }
    else if (v.height !== undefined && v.width === undefined) { h = v.height; w = (v.height * layer.width) / layer.height; }
    else if (v.width !== undefined) { w = v.width; h = v.height; }
    if (w !== layer.width || h !== layer.height) { props.width = Math.max(1, round(w)); props.height = Math.max(1, round(h)); }
    let x = v.x !== undefined ? v.x : layer.x;
    let y = v.y !== undefined ? v.y : layer.y;
    const margin = v.margin ?? 0;
    const fw = props.width ?? layer.width;
    const fh = props.height ?? layer.height;
    if (v.align_x) x = v.align_x === 'left' ? margin : v.align_x === 'right' ? W(S) - fw - margin : (W(S) - fw) / 2;
    if (v.align_y) y = v.align_y === 'top' ? margin : v.align_y === 'bottom' ? H(S) - fh - margin : (H(S) - fh) / 2;
    if (round(x) !== layer.x) props.x = round(x);
    if (round(y) !== layer.y) props.y = round(y);
    if (v.opacity !== undefined) props.opacity = v.opacity;
    if (v.visible !== undefined) props.visible = v.visible;
    if (v.blend !== undefined) props.composition = BLEND[v.blend];
    if (v.rotate !== undefined) props.rotate = normalizeRotate(v.rotate);
    if (Object.keys(props).length) await runActions(S, [new S.A.Update_layer_action(layer.id, props)]);
    return layoutResult(S, layer);
  };
  const normalizeRotate = normRotate;

  OPS.move_layer = async (S, v) => {
    const layer = resolve(S, v.layer);
    const seq = stack(S);
    const index = seq.indexOf(layer);
    const target = { up: Math.min(seq.length - 1, index + 1), down: Math.max(0, index - 1), top: seq.length - 1, bottom: 0 }[v.to];
    if (target === index) return { ...describe(S, layer), note: `already at the ${v.to === 'up' || v.to === 'top' ? 'top' : 'bottom'} of the stack.` };
    const next = seq.filter((l) => l !== layer);
    next.splice(target, 0, layer);
    await runActions(S, restackActions(S, next));
    return describe(S, layer);
  };

  OPS.duplicate_layer = async (S, v) => {
    const layer = resolve(S, v.layer);
    let image;
    let wo;
    let ho;
    let geometry = { x: layer.x, y: layer.y, width: layer.width, height: layer.height, rotate: layer.rotate };
    if (isImageLayer(layer)) {
      image = await loadImage(S, layer.link.src);
      wo = layer.width_original; ho = layer.height_original;
    } else {
      const canvas = layerCanvas(S, layer);
      image = await canvasToImage(S, canvas);
      wo = canvas.width; ho = canvas.height;
      geometry = { x: 0, y: 0, width: canvas.width, height: canvas.height, rotate: 0 };
      release(canvas);
    }
    const seq = stack(S);
    const above = seq.indexOf(layer) + 1;
    let order;
    let extra = [];
    if (above >= seq.length) order = topOrder(S);
    else {
      const next = [...seq];
      next.splice(above, 0, null);
      const base = Math.min(...seq.map((l) => l.order));
      order = base + above;
      extra = next.map((l, i) => (l && l.order !== base + i ? new S.A.Set_object_property_action(l, 'order', base + i) : null)).filter(Boolean);
    }
    const meta = layer._relay ? JSON.parse(JSON.stringify(layer._relay)) : undefined;
    const copy = await addImageLayer(S, image, { name: v.name ?? `${layer.name} copy`, ...geometry, wo, ho, opacity: layer.opacity, blend: BLEND_NAME[layer.composition] ?? 'normal', visible: layer.visible !== false, order, meta }, extra);
    if (layer.filters?.length) copy.filters = JSON.parse(JSON.stringify(layer.filters));
    return layoutResult(S, copy);
  };

  OPS.delete_layer = async (S, v) => {
    const layer = resolve(S, v.layer);
    const info = describe(S, layer);
    await runActions(S, [new S.A.Delete_layer_action(layer.id)]);
    return { deleted: info };
  };

  OPS.merge_down = async (S, v) => {
    const layer = resolve(S, v.layer);
    const seq = stack(S);
    const below = seq[seq.indexOf(layer) - 1];
    if (!below) fail(`Layer "${layer.name}" has no layer below it to merge into.`);
    const canvas = makeCanvas(S, W(S), H(S));
    const ctx = ctx2d(canvas);
    for (const l of [below, layer]) { ctx.globalAlpha = (l.opacity ?? 100) / 100; ctx.globalCompositeOperation = l.composition || 'source-over'; S.Layers.render_object(ctx, l); }
    const info = { replaced: [layer.id, below.id], name: below.name };
    const merged = await addCanvasLayer(S, canvas, { name: '__merging__', x: 0, y: 0, width: W(S), height: H(S), order: layer.order, meta: { kind: 'layer' } },
      [new S.A.Delete_layer_action(layer.id), new S.A.Delete_layer_action(below.id)]);
    await runActions(S, [new S.A.Update_layer_action(merged.id, { name: uniqueName(S, info.name, merged) })]);
    return { ...layoutResult(S, merged), merged: info.replaced };
  };

  OPS.flatten = async (S) => {
    const layers = stack(S);
    if (layers.length < 2) return { note: layers.length ? 'the document already has a single layer.' : 'the document is empty.' };
    const canvas = renderedCanvas(S);
    const merged = await addCanvasLayer(S, canvas, { name: 'Flattened', x: 0, y: 0, width: W(S), height: H(S), meta: { kind: 'layer' } }, layers.map((l) => new S.A.Delete_layer_action(l.id)));
    return { ...layoutResult(S, merged), merged: layers.length };
  };

  // ---- adjust
  const srgbLut = (gainOf) => {
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const lin = channelLinear(i) * gainOf;
      const v = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.max(0, lin) ** (1 / 2.4) - 0.055;
      lut[i] = Math.round(clamp(v, 0, 1) * 255);
    }
    return lut;
  };
  function edgePadded(S, source, pad) {
    const w = source.width;
    const h = source.height;
    const canvas = makeCanvas(S, w + pad * 2, h + pad * 2);
    const ctx = ctx2d(canvas);
    ctx.drawImage(source, pad, pad);
    ctx.drawImage(source, 0, 0, 1, h, 0, pad, pad, h);
    ctx.drawImage(source, w - 1, 0, 1, h, pad + w, pad, pad, h);
    ctx.drawImage(source, 0, 0, w, 1, pad, 0, w, pad);
    ctx.drawImage(source, 0, h - 1, w, 1, pad, pad + h, w, pad);
    ctx.drawImage(source, 0, 0, 1, 1, 0, 0, pad, pad);
    ctx.drawImage(source, w - 1, 0, 1, 1, pad + w, 0, pad, pad);
    ctx.drawImage(source, 0, h - 1, 1, 1, 0, pad + h, pad, pad);
    ctx.drawImage(source, w - 1, h - 1, 1, 1, pad + w, pad + h, pad, pad);
    return canvas;
  }
  function blurCanvas(S, source, radius) {
    const pad = Math.ceil(radius * 3);
    const padded = edgePadded(S, source, pad);
    const out = makeCanvas(S, padded.width, padded.height);
    const ctx = ctx2d(out);
    ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(padded, 0, 0);
    ctx.filter = 'none';
    release(padded);
    const result = makeCanvas(S, source.width, source.height);
    ctx2d(result).drawImage(out, pad, pad, source.width, source.height, 0, 0, source.width, source.height);
    release(out);
    return result;
  }
  function adjustPixels(S, input, v, scale) {
    let canvas = input;
    const ctx0 = ctx2d(canvas);
    if (typeof ctx0.filter !== 'string') fail('This browser cannot apply picture filters.');
    // exposure and temperature through per-channel lookup tables
    if (v.exposure || v.temperature) {
      const gain = 2 ** ((v.exposure ?? 0) / 50);
      const t = (v.temperature ?? 0) / 100;
      const lutR = srgbLut(gain * (1 + 0.3 * t));
      const lutG = srgbLut(gain * (1 + 0.04 * t));
      const lutB = srgbLut(gain * (1 - 0.3 * t));
      const image = ctx0.getImageData(0, 0, canvas.width, canvas.height);
      const d = image.data;
      for (let i = 0; i < d.length; i += 4) { d[i] = lutR[d[i]]; d[i + 1] = lutG[d[i + 1]]; d[i + 2] = lutB[d[i + 2]]; }
      ctx0.putImageData(image, 0, 0);
    }
    const parts = [];
    if (v.brightness !== undefined && v.brightness !== 100) parts.push(`brightness(${v.brightness}%)`);
    if (v.contrast !== undefined && v.contrast !== 100) parts.push(`contrast(${v.contrast}%)`);
    if (v.saturation !== undefined && v.saturation !== 100) parts.push(`saturate(${v.saturation}%)`);
    if (v.hue) parts.push(`hue-rotate(${v.hue}deg)`);
    if (v.sepia) parts.push(`sepia(${v.sepia}%)`);
    if (v.grayscale) parts.push(`grayscale(${v.grayscale}%)`);
    if (v.invert) parts.push(`invert(${v.invert}%)`);
    if (parts.length) {
      const next = makeCanvas(S, canvas.width, canvas.height);
      const nctx = ctx2d(next);
      nctx.filter = parts.join(' ');
      nctx.drawImage(canvas, 0, 0);
      nctx.filter = 'none';
      if (canvas !== input) release(canvas);
      canvas = next;
    }
    if (v.blur) {
      const next = blurCanvas(S, canvas, Math.max(0.1, v.blur * scale));
      if (canvas !== input) release(canvas);
      canvas = next;
    }
    if (v.sharpen) {
      const radius = clamp(0.6 + Math.max(canvas.width, canvas.height) / 2500, 0.8, 3);
      const blurred = blurCanvas(S, canvas, radius);
      const ctx = ctx2d(canvas);
      const a = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const b = ctx2d(blurred).getImageData(0, 0, canvas.width, canvas.height);
      const amount = (v.sharpen / 100) * 2;
      const d = a.data;
      const e = b.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = clamp(d[i] + amount * (d[i] - e[i]), 0, 255);
        d[i + 1] = clamp(d[i + 1] + amount * (d[i + 1] - e[i + 1]), 0, 255);
        d[i + 2] = clamp(d[i + 2] + amount * (d[i + 2] - e[i + 2]), 0, 255);
      }
      ctx.putImageData(a, 0, 0);
      release(blurred);
    }
    if (v.vignette) {
      const ctx = ctx2d(canvas);
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const radius = Math.hypot(cx, cy);
      const gradient = ctx.createRadialGradient(cx, cy, radius * 0.35, cx, cy, radius);
      gradient.addColorStop(0, 'rgba(0,0,0,0)');
      gradient.addColorStop(1, `rgba(0,0,0,${(v.vignette / 100) * 0.85})`);
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    return canvas;
  }
  OPS.adjust = async (S, v) => {
    const layer = resolve(S, v.layer);
    const source = await pixelSource(S, layer);
    const scale = source.canvas.width / Math.max(1, layer.width);
    const noop = { brightness: 100, contrast: 100, saturation: 100 };
    const real = Object.keys(v).filter((k) => !['op', 'layer'].includes(k) && v[k] !== (noop[k] ?? 0));
    if (!real.length) { release(source.canvas); return { ...describe(S, layer), note: 'all values were neutral; nothing changed.' }; }
    const out = adjustPixels(S, source.canvas, v, isImageLayer(layer) ? scale : 1);
    const action = await commitPixels(S, layer, source, out);
    await runActions(S, [action]);
    return { ...describe(S, layer), applied: real };
  };

  // ---- document-wide geometry
  OPS.crop = async (S, v) => {
    const w = W(S);
    const h = H(S);
    const x = round(v.x);
    const y = round(v.y);
    if (x + v.width > w + 0.5 || y + v.height > h + 0.5) fail(`The crop region (${x},${y} ${v.width}x${v.height}) must lie inside the canvas (${w}x${h}).`);
    const layers = stack(S);
    const actions = [...await rasterizeActions(S, layers.filter((l) => !isImageLayer(l)))];
    for (const l of layers) actions.push(new S.A.Update_layer_action(l.id, { x: round(l.x) - x, y: round(l.y) - y }));
    actions.push(new S.A.Prepare_canvas_action('undo'), new S.A.Update_config_action({ WIDTH: v.width, HEIGHT: v.height }), new S.A.Prepare_canvas_action('do'));
    await runActions(S, actions);
    S.dimsChanged = true;
    return { width: v.width, height: v.height };
  };

  OPS.resize_canvas = async (S, v) => {
    const w = W(S);
    const h = H(S);
    if (v.width * v.height > MAX_AREA) fail(`${v.width}x${v.height} px is too large.`);
    const anchor = v.anchor ?? 'center';
    const fx = anchor.includes('left') ? 0 : anchor.includes('right') ? 1 : 0.5;
    const fy = anchor.includes('top') ? 0 : anchor.includes('bottom') ? 1 : 0.5;
    const dx = round((v.width - w) * fx);
    const dy = round((v.height - h) * fy);
    const layers = stack(S);
    const actions = [...await rasterizeActions(S, layers.filter((l) => !isImageLayer(l)))];
    for (const l of layers) actions.push(new S.A.Update_layer_action(l.id, { x: round(l.x) + dx, y: round(l.y) + dy }));
    actions.push(new S.A.Prepare_canvas_action('undo'), new S.A.Update_config_action({ WIDTH: v.width, HEIGHT: v.height }), new S.A.Prepare_canvas_action('do'));
    await runActions(S, actions);
    S.dimsChanged = true;
    return { width: v.width, height: v.height, moved_layers_by: { x: dx, y: dy } };
  };

  OPS.resize_image = async (S, v) => {
    const w = W(S);
    const h = H(S);
    const nw = v.width ?? round((v.height * w) / h);
    const nh = v.height ?? round((v.width * h) / w);
    if (nw * nh > MAX_AREA) fail(`${nw}x${nh} px is too large.`);
    const fx = nw / w;
    const fy = nh / h;
    const layers = stack(S);
    const actions = [...await rasterizeActions(S, layers.filter((l) => !isImageLayer(l)))];
    for (const l of layers) {
      const nl = isImageLayer(l) ? l : { width: w, height: h };
      actions.push(new S.A.Update_layer_action(l.id, { x: round((isImageLayer(l) ? l.x : 0) * fx), y: round((isImageLayer(l) ? l.y : 0) * fy), width: Math.max(1, round(nl.width * fx)), height: Math.max(1, round(nl.height * fy)) }));
    }
    actions.push(new S.A.Prepare_canvas_action('undo'), new S.A.Update_config_action({ WIDTH: nw, HEIGHT: nh }), new S.A.Prepare_canvas_action('do'));
    await runActions(S, actions);
    S.dimsChanged = true;
    return { width: nw, height: nh };
  };

  OPS.rotate = async (S, v) => {
    const turns = ((Math.round(v.degrees / 90) % 4) + 4) % 4;
    if (turns === 0) return { note: 'rotation by a full turn changes nothing.' };
    const w = W(S);
    const h = H(S);
    const layers = stack(S);
    const actions = [...await rasterizeActions(S, layers.filter((l) => !isImageLayer(l)))];
    const nw = turns % 2 ? h : w;
    const nh = turns % 2 ? w : h;
    for (const l of layers) {
      const raster = !isImageLayer(l);
      const lw = raster ? w : l.width;
      const lh = raster ? h : l.height;
      const cx = (raster ? 0 : l.x) + lw / 2;
      const cy = (raster ? 0 : l.y) + lh / 2;
      let ncx;
      let ncy;
      if (turns === 1) { ncx = h - cy; ncy = cx; } else if (turns === 2) { ncx = w - cx; ncy = h - cy; } else { ncx = cy; ncy = w - cx; }
      actions.push(new S.A.Update_layer_action(l.id, { x: round(ncx - lw / 2), y: round(ncy - lh / 2), rotate: normRotate((raster ? 0 : l.rotate || 0) + turns * 90) }));
    }
    actions.push(new S.A.Prepare_canvas_action('undo'), new S.A.Update_config_action({ WIDTH: nw, HEIGHT: nh }), new S.A.Prepare_canvas_action('do'));
    await runActions(S, actions);
    S.dimsChanged = true;
    return { width: nw, height: nh };
  };

  function flippedCanvas(S, canvas, direction) {
    const out = makeCanvas(S, canvas.width, canvas.height);
    const ctx = ctx2d(out);
    if (direction === 'horizontal') { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); } else { ctx.translate(0, canvas.height); ctx.scale(1, -1); }
    ctx.drawImage(canvas, 0, 0);
    return out;
  }
  OPS.flip = async (S, v) => {
    const target = v.layer !== undefined ? [resolve(S, v.layer)] : stack(S);
    const whole = v.layer === undefined;
    const w = W(S);
    const h = H(S);
    const actions = [];
    for (const layer of target) {
      const source = await pixelSource(S, layer);
      const flipped = flippedCanvas(S, source.canvas, v.direction);
      release(source.canvas);
      const g = isImageLayer(layer) ? layer : { x: 0, y: 0, width: w, height: h, rotate: 0 };
      const extra = { rotate: normRotate(-(g.rotate || 0)) };
      if (whole) {
        if (v.direction === 'horizontal') extra.x = round(w - g.x - g.width);
        else extra.y = round(h - g.y - g.height);
      }
      actions.push(await commitPixels(S, layer, source, flipped, extra));
    }
    await runActions(S, actions);
    return { flipped: whole ? 'the whole document' : target[0].name, direction: v.direction };
  };

  // ---- painting on layers
  async function paintArea(S, v, mode) {
    const layer = resolve(S, v.layer);
    const source = await pixelSource(S, layer);
    const local = source.canvas;
    const mask = makeCanvas(S, local.width, local.height);
    const mctx = ctx2d(mask);
    const scale = Math.sqrt(Math.abs(source.matrix[0] * source.matrix[3] - source.matrix[1] * source.matrix[2]));
    mctx.setTransform(...source.matrix);
    if (v.feather) mctx.filter = `blur(${Math.max(0.1, v.feather * scale)}px)`;
    mctx.fillStyle = '#ffffff';
    mctx.beginPath();
    if (v.shape === 'ellipse') mctx.ellipse(v.x + v.width / 2, v.y + v.height / 2, v.width / 2, v.height / 2, 0, 0, Math.PI * 2);
    else mctx.rect(v.x, v.y, v.width, v.height);
    mctx.fill();
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.filter = 'none';
    const lctx = ctx2d(local);
    if (mode === 'clear') {
      lctx.globalCompositeOperation = 'destination-out';
      lctx.drawImage(mask, 0, 0);
    } else {
      const color = makeCanvas(S, local.width, local.height);
      const cctx = ctx2d(color);
      cctx.fillStyle = v.color;
      cctx.fillRect(0, 0, color.width, color.height);
      cctx.globalCompositeOperation = 'destination-in';
      cctx.drawImage(mask, 0, 0);
      lctx.drawImage(color, 0, 0);
      release(color);
    }
    lctx.globalCompositeOperation = 'source-over';
    release(mask);
    await runActions(S, [await commitPixels(S, layer, source, local)]);
    return layoutResult(S, layer);
  }
  OPS.clear_area = (S, v) => paintArea(S, v, 'clear');
  OPS.fill_area = (S, v) => paintArea(S, v, 'fill');

  // ---- align / distribute on visible-pixel boxes
  function visibleBox(S, layer) {
    const box = layerBBox(S, layer);
    if (!box) fail(`Layer "${layer.name}" (id ${layer.id}) has no visible pixels to align.`);
    return { id: layer.id, ...box };
  }
  const uniqueLayers = (S, refs) => {
    const out = [];
    for (const ref of refs) { const l = resolve(S, ref); if (!out.includes(l)) out.push(l); }
    return out;
  };
  OPS.align = async (S, v) => {
    const layers = uniqueLayers(S, v.layers);
    const toRef = v.to === undefined ? 'canvas' : v.to;
    const word = String(toRef).trim().toLowerCase();
    let target;
    let movers = layers;
    const boxes = new Map(layers.map((l) => [l, visibleBox(S, l)]));
    if (word === 'canvas') target = { x: 0, y: 0, width: W(S), height: H(S) };
    else if (word === 'selection') {
      const all = [...boxes.values()];
      const x0 = Math.min(...all.map((b) => b.x)); const y0 = Math.min(...all.map((b) => b.y));
      target = { x: x0, y: y0, width: Math.max(...all.map((b) => b.x + b.width)) - x0, height: Math.max(...all.map((b) => b.y + b.height)) - y0 };
      if (layers.length < 2) fail('"to": "selection" aligns layers to each other, so list at least two layers.');
    } else {
      const anchor = resolve(S, toRef);
      target = boxes.get(anchor) ?? visibleBox(S, anchor);
      movers = layers.filter((l) => l !== anchor);
      if (!movers.length) fail('The layers to align are all the "to" layer itself.');
    }
    const moves = alignMoves(movers.map((l) => boxes.get(l)), target, { horizontal: v.horizontal, vertical: v.vertical, margin: v.margin ?? 0 });
    const actions = [];
    for (const move of moves) {
      if (!move.dx && !move.dy) continue;
      const layer = layers.find((l) => l.id === move.id);
      actions.push(new S.A.Update_layer_action(layer.id, { x: round(layer.x) + move.dx, y: round(layer.y) + move.dy }));
    }
    if (actions.length) await runActions(S, actions);
    return { aligned: movers.map((l) => ({ id: l.id, name: l.name, bbox: layerBBox(S, l) })), to: word === 'canvas' || word === 'selection' ? word : target };
  };
  OPS.distribute = async (S, v) => {
    const layers = uniqueLayers(S, v.layers);
    if (layers.length < 2) fail('Distribute needs at least two different layers.');
    const boxes = layers.map((l) => visibleBox(S, l));
    const moves = distributeMoves(boxes, v.axis, v.gap);
    const actions = [];
    for (const move of moves) {
      if (!move.dx && !move.dy) continue;
      const layer = layers.find((l) => l.id === move.id);
      actions.push(new S.A.Update_layer_action(layer.id, { x: round(layer.x) + move.dx, y: round(layer.y) + move.dy }));
    }
    if (actions.length) await runActions(S, actions);
    const note = v.gap === undefined && layers.length < 3 ? 'with two layers there is nothing to even out; pass "gap" to set the space between them.' : undefined;
    return { distributed: layers.map((l) => ({ id: l.id, name: l.name, bbox: layerBBox(S, l) })), ...(note && { note }) };
  };

  // ---- AI
  async function generateWith(S, request) {
    if (!S.helpers.generate) fail('Picture generation is not available.');
    let answer;
    try { answer = await S.helpers.generate(request); } catch (error) { fail('The image model failed: ' + (error?.message ?? error)); }
    if (!answer?.data) fail('The image model returned no picture.');
    const data = String(answer.data).replace(/^data:[^,]*,/, '');
    const mime = answer.mime || (String(answer.data).match(/^data:([^;,]*)/)?.[1]) || 'image/png';
    lastGeneratedImage = { mime, data };
    return loadImage(S, `data:${mime};base64,${data}`);
  }
  function referenceFrom(canvas) {
    const k = Math.min(1, 1536 / Math.max(canvas.width, canvas.height));
    if (k >= 1) return { data: pngBase64(canvas), mime: 'image/png' };
    const small = document_createLike(canvas, Math.round(canvas.width * k), Math.round(canvas.height * k));
    small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
    const out = { data: pngBase64(small), mime: 'image/png' };
    return out;
  }
  const document_createLike = (canvas, w, h) => { const c = canvas.ownerDocument.createElement('canvas'); c.width = w; c.height = h; return c; };
  function regionOf(S, v, fallback) {
    if (v.x === undefined) return fallback;
    const box = clipBox({ x: v.x, y: v.y, width: v.width, height: v.height }, W(S), H(S));
    if (!box) fail(`The region (${v.x},${v.y} ${v.width}x${v.height}) lies outside the canvas (${W(S)}x${H(S)}).`);
    return { x: round(box.x), y: round(box.y), width: Math.max(1, round(box.width)), height: Math.max(1, round(box.height)) };
  }
  function cropped(S, canvas, box) {
    const out = makeCanvas(S, box.width, box.height);
    ctx2d(out).drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    return out;
  }
  OPS.ai_edit = async (S, v) => {
    const wholeVisible = v.layer === undefined || String(v.layer).toLowerCase() === 'visible';
    const layer = wholeVisible ? null : resolve(S, v.layer);
    const replace = v.result === 'replace';
    if (replace && !layer) fail('result "replace" needs a "layer" (the layer whose pixels are replaced); for the visible picture the answer is always a new layer.');
    if (replace && !isImageLayer(layer)) fail(`result "replace" works on picture layers; "${layer.name}" is not one. Use result "new_layer".`);
    const full = { x: 0, y: 0, width: W(S), height: H(S) };
    const fallback = layer ? (clipBox({ x: layer.x, y: layer.y, width: layer.width, height: layer.height }, W(S), H(S)) ?? full) : full;
    const box = regionOf(S, v, { x: round(fallback.x), y: round(fallback.y), width: round(fallback.width), height: round(fallback.height) });
    const sourceCanvas = layer ? layerCanvas(S, layer) : renderedCanvas(S);
    const crop = cropped(S, sourceCanvas, box);
    release(sourceCanvas);
    const prompt = `Edit the attached picture. ${v.prompt.trim()}\nKeep the composition, framing, perspective, lighting and everything that is not mentioned exactly as it is. Return the complete edited picture in the same aspect ratio.`;
    const answer = await generateWith(S, { prompt, references: [referenceFrom(crop)], transparent: false, aspect: aspectName(box.width, box.height) });
    release(crop);
    const mode = fitMode(answer.naturalWidth, answer.naturalHeight, box.width, box.height);
    const note = mode === 'stretch' ? undefined : `the model answered in a different aspect ratio (${answer.naturalWidth}x${answer.naturalHeight}), so it was cropped to fit the region.`;
    if (!replace) {
      const fitted = fitCanvas(S, answer, box.width, box.height, mode);
      const snippet = v.prompt.replace(/\s+/g, ' ').trim().slice(0, 24);
      const created = await addCanvasLayer(S, fitted, { name: `AI edit: ${snippet}`, x: box.x, y: box.y, width: box.width, height: box.height, meta: { kind: 'ai', prompt: v.prompt.slice(0, 200) } });
      return layoutResult(S, created, { source: layer ? `layer "${layer.name}"` : 'visible picture', region: box, ...(note && { note }) });
    }
    const source = await pixelSource(S, layer);
    const local = source.canvas;
    const ctx = ctx2d(local);
    if (v.x === undefined) {
      const m = fitMode(answer.naturalWidth, answer.naturalHeight, layer.width, layer.height);
      const fitted = fitCanvas(S, answer, layer.width, layer.height, m);
      release(local);
      await runActions(S, [await commitPixels(S, layer, source, fitted)]);
    } else {
      ctx.setTransform(...source.matrix);
      const fitted = fitCanvas(S, answer, box.width, box.height, mode);
      ctx.clearRect(box.x, box.y, box.width, box.height);
      ctx.drawImage(fitted, box.x, box.y, box.width, box.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      release(fitted);
      await runActions(S, [await commitPixels(S, layer, source, local)]);
    }
    return layoutResult(S, layer, { region: box, ...(note && { note }) });
  };

  OPS.ai_generate = async (S, v) => {
    const box = { x: round(v.x ?? 0), y: round(v.y ?? 0), width: round(v.width ?? (W(S) - (v.x ?? 0))), height: round(v.height ?? (H(S) - (v.y ?? 0))) };
    if (box.width < 1 || box.height < 1) fail('The target box has no size; give width and height.');
    const answer = await generateWith(S, { prompt: v.prompt.trim(), references: [], transparent: v.transparent === true, aspect: aspectName(box.width, box.height) });
    const mode = fitMode(answer.naturalWidth, answer.naturalHeight, box.width, box.height);
    const fitted = fitCanvas(S, answer, box.width, box.height, mode);
    const note = mode === 'stretch' ? undefined : `the model answered in ${answer.naturalWidth}x${answer.naturalHeight}; the picture was cropped to the box's shape.`;
    const created = await addCanvasLayer(S, fitted, { name: v.name ?? 'AI image', x: box.x, y: box.y, width: box.width, height: box.height, meta: { kind: 'ai', prompt: v.prompt.slice(0, 200) } });
    return layoutResult(S, created, { ...(note && { note }) });
  };

  OPS.remove_background = async (S, v) => {
    const layer = resolve(S, v.layer);
    const source = await pixelSource(S, layer);
    const local = source.canvas;
    const answer = await generateWith(S, {
      prompt: 'Remove the background from this picture. Keep only the main subject, unchanged, with clean edges, and make everything else fully transparent. Return a PNG with a real alpha channel.',
      references: [referenceFrom(local)], transparent: true, aspect: aspectName(local.width, local.height),
    });
    const probe = makeCanvas(S, Math.min(256, answer.naturalWidth), Math.min(256, answer.naturalHeight));
    const pctx = ctx2d(probe);
    pctx.drawImage(answer, 0, 0, probe.width, probe.height);
    const data = pctx.getImageData(0, 0, probe.width, probe.height).data;
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) clear++;
    release(probe);
    const fraction = clear / (data.length / 4);
    if (fraction < 0.005) { release(local); fail('The image model returned a picture without transparency (this model cannot output transparent PNGs), so the background was NOT removed and the layer is unchanged. Alternatives: ai_edit with "replace the background with a plain white/green color", or paint the background out with fill_area/clear_area.'); }
    if (fraction > 0.995) { release(local); fail('The image model returned a fully transparent picture; the layer is unchanged. Try again or use ai_edit.'); }
    const mode = fitMode(answer.naturalWidth, answer.naturalHeight, local.width, local.height, 'contain');
    const maskCanvas = fitCanvas(S, answer, local.width, local.height, mode);
    const out = makeCanvas(S, local.width, local.height);
    const octx = ctx2d(out);
    octx.drawImage(local, 0, 0);
    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(maskCanvas, 0, 0, out.width, out.height);
    release(maskCanvas); release(local);
    await runActions(S, [await commitPixels(S, layer, source, out)]);
    return layoutResult(S, layer, { has_alpha: true, transparent_share: Math.round(fraction * 100) + '%' });
  };

  OPS.undo = async (S, v) => {
    const steps = v.steps ?? 1;
    let undone = 0;
    for (let i = 0; i < steps; i++) {
      if (!S.State.can_undo()) break;
      await S.State.undo_action();
      undone++;
    }
    S.dimsChanged = true;
    if (!undone) fail('There is nothing to undo.');
    return { undone, ...(undone < steps ? { note: `only ${undone} undo step${undone === 1 ? '' : 's'} were available.` } : {}) };
  };

  // ---------------------------------------------------------------- the one undo step for a whole batch
  function historyEntry(actions, label) {
    let fresh = true;
    return {
      action_id: 'photo_edit', action_description: label, is_done: true, memory_estimate: 0, database_estimate: 0,
      async do() {
        if (fresh) { fresh = false; return; }
        for (const action of actions) await action.do();
      },
      async undo() { for (let i = actions.length - 1; i >= 0; i--) await actions[i].undo(); },
      free() { for (const action of actions) { try { action.free?.(); } catch { /* ignore */ } } },
    };
  }

  function fitView(S) {
    try {
      const wrapper = S.doc.getElementById('main_wrapper');
      if (wrapper && wrapper.clientWidth > 100 && wrapper.clientHeight > 100) S.GUI?.GUI_preview?.zoom_auto?.();
    } catch { /* the view is the UI's business */ }
  }
  function refreshGui(S) {
    try { S.Layers.refresh_gui?.(); S.Layers.render?.(); } catch { /* cosmetic */ }
  }

  async function runEdit(win, request, helpers) {
    const S = openSession(win, helpers);
    const checked = validateSteps(request.steps, { isColor: S.isColor });
    if (checked.error) return { done: [], error: checked.error, failed_step: checked.failed_step };
    const done = [];
    let failure = null;
    for (let i = 0; i < checked.steps.length; i++) {
      const step = checked.steps[i];
      try {
        const result = await OPS[step.op](S, step);
        done.push({ step: i + 1, op: step.op, ...result });
      } catch (error) {
        const message = error instanceof StepError ? error.message : `${error?.message ?? error}`;
        failure = { error: `Step ${i + 1} (${step.op}): ${message}`, failed_step: i + 1 };
        break;
      }
    }
    if (S.actions.length && !checked.steps.some((s) => s.op === 'undo')) {
      try { await S.State.do_action(historyEntry(S.actions, `Photo edit (${S.actions.length} changes)`)); } catch (error) { failure ??= { error: 'Could not record the undo step: ' + (error?.message ?? error), failed_step: done.length }; }
    }
    if (S.dimsChanged) fitView(S);
    refreshGui(S);
    let summary = null;
    let warnings = [];
    try { summary = documentSummary(S, false); } catch { summary = null; }
    try { warnings = documentWarnings(S); } catch { warnings = []; }
    return { done, ...(failure ?? {}), document: summary, warnings };
  }

  // ---------------------------------------------------------------- look / export / read
  function checkerboard(ctx, w, h) {
    const cell = 8;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d9d9d9';
    for (let y = 0; y * cell < h; y++) for (let x = (y % 2); x * cell < w; x += 2) ctx.fillRect(x * cell, y * cell, cell, cell);
  }
  const GUIDE_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#9a6324', '#800000', '#808000', '#000075'];
  function drawGuides(S, ctx, view, layers) {
    const { s, box } = view;
    const step = gridStep(s);
    const toX = (x) => (x - box.x) * s;
    const toY = (y) => (y - box.y) * s;
    ctx.save();
    ctx.font = '10px Arial, sans-serif';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,140,255,0.45)';
    const placed = [];
    const tag = (text, x, y, fg, bg, avoid) => {
      const tw = ctx.measureText(text).width + 4;
      if (avoid) {
        for (let tries = 0; tries < 8 && placed.some((r) => x < r.x + r.w && x + tw > r.x && y < r.y + 12 && y + 12 > r.y); tries++) y += 13;
        y = Math.min(y, view.height - 13);
        placed.push({ x, y, w: tw });
      }
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, tw, 12);
      ctx.fillStyle = fg;
      ctx.fillText(text, x + 2, y + 1);
    };
    for (let gx = Math.ceil(box.x / step) * step; gx <= box.x + box.width; gx += step) {
      const px = Math.round(toX(gx)) + 0.5;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, view.height); ctx.stroke();
      tag(String(gx), Math.min(px + 1, view.width - 30), 0, '#ffffff', 'rgba(0,90,170,0.8)');
    }
    for (let gy = Math.ceil(box.y / step) * step; gy <= box.y + box.height; gy += step) {
      const py = Math.round(toY(gy)) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(view.width, py); ctx.stroke();
      tag(String(gy), 0, Math.min(py + 1, view.height - 13), '#ffffff', 'rgba(0,90,170,0.8)');
    }
    ctx.setLineDash([5, 3]);
    layers.slice(-30).forEach((layer, i) => {
      if (layer.visible === false) return;
      let b = null;
      try { b = layerBBox(S, layer); } catch { b = null; }
      if (!b) return;
      const color = GUIDE_COLORS[i % GUIDE_COLORS.length];
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      const x = toX(b.x);
      const y = toY(b.y);
      ctx.strokeRect(x, y, b.width * s, b.height * s);
      const text = `${layer.id} ${String(layer.name).slice(0, 22)}`;
      tag(text, clamp(x, 0, Math.max(0, view.width - 60)), clamp(y, 0, Math.max(0, view.height - 13)) + (y < 14 ? 14 : 0), '#ffffff', color, true);
    });
    ctx.restore();
    return step;
  }

  function parseRegion(S, request) {
    const given = ['x', 'y', 'width', 'height'].filter((k) => request[k] !== undefined && request[k] !== null);
    if (!given.length) return null;
    const num = (k, d) => (request[k] === undefined || request[k] === null ? d : Number(request[k]));
    const x = num('x', 0);
    const y = num('y', 0);
    const width = num('width', W(S) - x);
    const height = num('height', H(S) - y);
    if (![x, y, width, height].every(Number.isFinite)) fail('x, y, width and height must be numbers.');
    const box = clipBox({ x, y, width, height }, W(S), H(S));
    if (!box) fail(`The region lies outside the canvas (${W(S)}x${H(S)}).`);
    return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.max(1, Math.ceil(box.width)), height: Math.max(1, Math.ceil(box.height)) };
  }

  function runLook(win, request) {
    const S = openSession(win, {});
    const layers = stack(S);
    if (!layers.length) fail('The document is empty: nothing to look at yet.');
    const target = request.layer !== undefined && request.layer !== null && request.layer !== '' ? resolve(S, request.layer) : null;
    const region = parseRegion(S, request);
    const box = region ?? { x: 0, y: 0, width: W(S), height: H(S) };
    const s = Math.min(1, 1024 / Math.max(box.width, box.height));
    const width = Math.max(1, Math.round(box.width * s));
    const height = Math.max(1, Math.round(box.height * s));
    const canvas = makeCanvas(S, width, height);
    const ctx = ctx2d(canvas);
    checkerboard(ctx, width, height);
    ctx.save();
    ctx.setTransform(s, 0, 0, s, -box.x * s, -box.y * s);
    if (target) renderLayerTo(S, ctx, target, true); else compositeTo(S, ctx, layers);
    ctx.restore();
    const guides = request.guides === undefined || request.guides === null ? !region && !target : request.guides === true || request.guides === 'true';
    let gridStepUsed = null;
    if (guides) gridStepUsed = drawGuides(S, ctx, { s, box, width, height }, layers);
    const url = canvas.toDataURL('image/jpeg', 0.86);
    release(canvas);
    return {
      image: url.split(',')[1], image_mime: 'image/jpeg', width, height, scale: Number(s.toFixed(5)), canvas: { width: W(S), height: H(S) },
      ...(region && { region: box }), ...(target && { layer: target.name }), guides, ...(guides && { grid_step: gridStepUsed, guide_note: `grid lines every ${gridStepUsed} canvas px (labels are canvas coordinates); dashed boxes show each visible layer's pixels as "id name". Multiply look px by 1/scale to get canvas px.` }),
    };
  }

  async function exportData(win, request) {
    const S = openSession(win, {});
    const layers = stack(S);
    if (!layers.length) fail('The document is empty: nothing to save.');
    const format = ['png', 'jpeg', 'webp'].includes(request.format) ? request.format : 'png';
    const quality = Number.isFinite(Number(request.quality)) ? clamp(Number(request.quality), 0.5, 1) : 0.92;
    const canvas = makeCanvas(S, W(S), H(S));
    const ctx = ctx2d(canvas);
    if (format === 'jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    compositeTo(S, ctx, layers);
    const mime = `image/${format}`;
    const blob = await new Promise((r) => canvas.toBlob(r, mime, quality));
    if (!blob) fail('The picture could not be encoded.');
    const dataUrl = await new Promise((r, j) => { const reader = new S.win.FileReader(); reader.onload = () => r(reader.result); reader.onerror = () => j(new StepError('The picture could not be encoded.')); reader.readAsDataURL(blob); });
    const out = { data: String(dataUrl).split(',')[1], mime: blob.type || mime, width: canvas.width, height: canvas.height };
    release(canvas);
    return out;
  }

  // ---------------------------------------------------------------- entry point
  async function run(win, request = {}, helpers = {}) {
    const previous = locks.get(win) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      try {
        switch (request?.action) {
          case 'read': {
            const S = openSession(win, helpers);
            return { ...documentSummary(S, true), warnings: documentWarnings(S) };
          }
          case 'context': {
            const S = openSession(win, helpers);
            const layers = stack(S);
            return { open: true, width: W(S), height: H(S), layers: layers.length, names: layers.slice(-12).map((l) => l.name) };
          }
          case 'edit': return await runEdit(win, request, helpers);
          case 'look': return runLook(win, request);
          case 'export_data': return await exportData(win, request);
          default: return { error: `Unknown photo action ${show(request?.action)}.` };
        }
      } catch (error) {
        return { error: error instanceof StepError ? error.message : `Photo Editor error: ${error?.message ?? error}` };
      }
    });
    locks.set(win, task);
    return task;
  }

  const api = {
    run,
    _test: { validateStep, validateSteps, findLayer, wrapLines, fitFontSize, canvasToLocal, localToCanvas, alignMoves, distributeMoves, gridStep, overhang, luminance, contrastRatio, parseHexColor, parseRgbColor, fontString, SPECS, OPS_LIST, StepError },
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.relayPhotoOps = api;
})();
