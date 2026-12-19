'use strict';
// PCB Design: the 3D view. The board (with its holes), solder mask, copper under the mask, pads (HASL or ENIG),
// silkscreen and a 3D model of every part, made from its footprint (chip resistors, ICs with gull-wing leads, QFNs,
// headers, USB-C, electrolytics, modules ...). Three.js comes from the 3D Design bundle.

(function () {
  const MASK = { green: '#1d5a32', black: '#070708', blue: '#173a7a', red: '#7a1717', white: '#e8e8e8', purple: '#4b1f6b', yellow: '#b39a12', matte: '#1c3a26' };
  const SILK = { white: '#f4f4f0', black: '#141414' };

  // KiCad's 3D models are VRML 2.0 files (one unit = 0.1 inch). A small reader for what they use: Shape, Appearance,
  // Material, IndexedFaceSet, Transform and Group, with DEF / USE.
  function parseWrl(text, THREE) {
    const tokens = text.replace(/#[^\n]*/g, ' ').match(/"[^"]*"|[{}\[\],]|[^\s{}\[\],]+/g) ?? [];
    let i = 0;
    const defs = new Map();
    const isNode = () => tokens[i] === 'DEF' || tokens[i] === 'USE' || (/^[A-Z]/.test(tokens[i] ?? '') && tokens[i + 1] === '{');
    function node() {
      if (tokens[i] === 'USE') { i++; return defs.get(tokens[i++]) ?? null; }
      let name = null;
      if (tokens[i] === 'DEF') { i++; name = tokens[i++]; }
      const type = tokens[i++];
      if (tokens[i] !== '{') return null;
      i++;
      const fields = { _type: type };
      while (i < tokens.length && tokens[i] !== '}') { const key = tokens[i++]; fields[key] = value(); }
      i++;
      if (name) defs.set(name, fields);
      return fields;
    }
    function value() {
      if (tokens[i] === '[') {
        i++;
        const list = [];
        while (i < tokens.length && tokens[i] !== ']') { if (tokens[i] === ',') { i++; continue; } if (isNode()) list.push(node()); else list.push(parseFloat(tokens[i++])); }
        i++;
        return list;
      }
      if (isNode()) return node();
      const nums = [];
      while (i < tokens.length && /^[-+]?(?:\d|\.\d)/.test(tokens[i])) { nums.push(parseFloat(tokens[i++])); if (tokens[i] === ',') i++; }
      if (nums.length) return nums.length === 1 ? nums[0] : nums;
      return tokens[i++];
    }
    const roots = [];
    while (i < tokens.length) { if (isNode()) roots.push(node()); else i++; }
    const materials = new Map();
    const materialOf = (m) => {
      if (!m) return new THREE.MeshStandardMaterial({ color: '#888888', roughness: 0.6 });
      if (materials.has(m)) return materials.get(m);
      const color = Array.isArray(m.diffuseColor) ? new THREE.Color().setRGB(m.diffuseColor[0], m.diffuseColor[1], m.diffuseColor[2], THREE.SRGBColorSpace) : new THREE.Color('#888888');
      const spec = Array.isArray(m.specularColor) ? Math.max(...m.specularColor) : 0;
      const shine = typeof m.shininess === 'number' ? m.shininess : 0.2;
      const transparency = typeof m.transparency === 'number' ? m.transparency : 0;
      const material = new THREE.MeshStandardMaterial({ color, metalness: spec > 0.3 ? 0.75 : 0.05, roughness: Math.min(0.9, Math.max(0.22, 1 - shine * 1.4)), transparent: transparency > 0.01, opacity: 1 - transparency, side: THREE.DoubleSide });
      materials.set(m, material);
      return material;
    };
    function build(n, parent) {
      if (!n || typeof n !== 'object') return;
      if (n._type === 'Shape') {
        const g = n.geometry;
        if (!g || g._type !== 'IndexedFaceSet') return;
        const pts = g.coord?.point ?? [];
        const idx = Array.isArray(g.coordIndex) ? g.coordIndex : [];
        const positions = [];
        let face = [];
        const flush = () => {
          for (let k = 1; k + 1 < face.length; k++) {
            for (const v of [face[0], face[k], face[k + 1]]) {
              const x = pts[v * 3], y = pts[v * 3 + 1], z = pts[v * 3 + 2];
              if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) positions.push(x, y, z);
            }
          }
          face = [];
        };
        for (const v of idx) { if (v < 0) flush(); else face.push(v); }
        flush();
        if (positions.length < 9 || positions.length % 9 !== 0) return;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, materialOf(n.appearance?.material));
        mesh.castShadow = true;
        parent.add(mesh);
        return;
      }
      const group = new THREE.Group();
      if (n._type === 'Transform') {
        if (Array.isArray(n.translation)) group.position.set(...n.translation);
        if (Array.isArray(n.scale)) group.scale.set(...n.scale);
        if (Array.isArray(n.rotation) && n.rotation.length === 4) group.quaternion.setFromAxisAngle(new THREE.Vector3(n.rotation[0], n.rotation[1], n.rotation[2]).normalize(), n.rotation[3]);
      }
      parent.add(group);
      for (const child of Array.isArray(n.children) ? n.children : n.children ? [n.children] : []) build(child, group);
    }
    const root = new THREE.Group();
    for (const n of roots) build(n, root);
    return root;
  }

  function create(host, engine) {
    const { THREE, OrbitControls, RoomEnvironment, RoundedBoxGeometry, GLTFExporter } = window.relayThreeStudio;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.append(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#101216');
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(60, 120, 80);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    scene.add(sun, new THREE.HemisphereLight('#dfe8ff', '#202020', 0.5));
    const root = new THREE.Group();
    root.rotation.x = -Math.PI / 2; // the board is built in X/Y (Y up) and laid flat
    scene.add(root);
    let needsRender = true;
    let frame = 0, alive = true;
    const wake = () => {
      needsRender = true;
      if (alive && !frame && !document.hidden) frame = requestAnimationFrame(loop);
    };
    controls.addEventListener('change', wake);
    renderer.domElement.addEventListener('pointerdown', wake);
    renderer.domElement.addEventListener('wheel', wake, { passive: true });
    renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); });
    renderer.domElement.addEventListener('webglcontextrestored', wake);
    const onVis = () => { if (!document.hidden && alive) wake(); };
    document.addEventListener('visibilitychange', onVis);
    const loop = () => {
      frame = 0;
      if (!alive || document.hidden) return;
      const moved = controls.update();
      if ((needsRender || moved) && host.offsetParent !== null) {
        renderer.render(scene, camera);
        needsRender = false;
      }
      if (moved && host.offsetParent !== null) frame = requestAnimationFrame(loop);
    };
    wake();

    const mats = new Map();
    const mat = (key, make) => { if (!mats.has(key)) mats.set(key, make()); return mats.get(key); };
    const std = (color, roughness = 0.5, metalness = 0, extra = {}) => mat(`${color}|${roughness}|${metalness}|${JSON.stringify(extra)}`, () => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
    const metal = () => std('#c3c7cb', 0.3, 0.9);
    const gold = () => std('#d4ad55', 0.28, 1);
    const tin = () => std('#b9bdc1', 0.38, 0.85);
    if ('environmentIntensity' in scene) scene.environmentIntensity = 0.75;
    // KiCad 3D models, fetched once per file (through the main process) and drawn in place of the made-up ones.
    const models = new Map();
    let lastShown = null;
    function hasMeshes(obj) {
      let found = false;
      obj?.traverse?.((node) => { if (node.isMesh) found = true; });
      return found;
    }
    // A STEP model the main process turned into triangles, one mesh per colour (metal shell, plastic, pins).
    function meshFromStep(mesh) {
      const group = new THREE.Group();
      for (const part of mesh?.parts ?? []) {
        if (!part.index?.length) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
        geo.setIndex(part.index);
        const [r, g, b] = part.color ?? [0.62, 0.62, 0.64];
        const color = new THREE.Color(r, g, b);
        const hsl = color.getHSL({});
        // Grey and light colours are metal (shells, pins); the rest plastic.
        const metallic = hsl.s < 0.15 && hsl.l > 0.45;
        const mesh3 = new THREE.Mesh(geo, std('#' + color.getHexString(), metallic ? 0.32 : 0.55, metallic ? 0.85 : 0));
        mesh3.castShadow = true;
        group.add(mesh3);
      }
      return group;
    }
    function kicadModel(model) {
      const path = model?.path;
      if (!path || !window.relayAI?.kicadModel) return null;
      if (!models.has(path)) {
        models.set(path, null);
        window.relayAI.kicadModel(path).then((found) => {
          if (!found?.text && !found?.mesh) { models.set(path, false); return; }
          try {
            const parsed = found.mesh ? meshFromStep(found.mesh) : parseWrl(found.text, THREE);
            // STEP models are in millimetres, VRML in 0.1 inch.
            if (parsed) parsed.userData.mm = Boolean(found.mesh);
            models.set(path, hasMeshes(parsed) ? parsed : false);
          } catch {
            models.set(path, false);
          }
          if (lastShown && models.get(path)) { lastKey = ''; show(lastShown.project, lastShown.options); }
        }).catch(() => models.set(path, false));
      }
      const parsed = models.get(path);
      if (!parsed) return null;
      const holder = new THREE.Group();
      const copy = parsed.clone(true);
      // VRML units are 0.1 inch; then the footprint's own offset (mm), rotation and scale, as KiCad applies them.
      const sc = model.scale?.length === 3 ? model.scale.map((v) => (Number.isFinite(+v) && +v > 0 ? +v : 1)) : [1, 1, 1];
      const unit = parsed.userData.mm ? 1 : 2.54;
      copy.scale.set(unit * sc[0], unit * sc[1], unit * sc[2]);
      const r = model.rotate?.length === 3 ? model.rotate.map((v) => (Number.isFinite(+v) ? +v : 0)) : [0, 0, 0];
      holder.rotation.set((-r[0] * Math.PI) / 180, (-r[1] * Math.PI) / 180, (-r[2] * Math.PI) / 180, 'ZYX');
      const o = model.offset?.length === 3 ? model.offset.map((v) => (Number.isFinite(+v) ? +v : 0)) : [0, 0, 0];
      holder.position.set(o[0], o[1], o[2]);
      holder.add(copy);
      return holder;
    }
    const blackPlastic = () => std('#1b1b1d', 0.55, 0);
    const posDim = (v, min = 0.05) => Math.max(min, Number.isFinite(+v) ? Math.abs(+v) : min);
    const boxMesh = (w, h, d, material, x = 0, y = 0, z = 0, radius = 0) => {
      const bw = posDim(w), bh = posDim(h), bd = posDim(d, 0.01);
      const rad = Math.min(Number.isFinite(+radius) ? Math.max(0, +radius) : 0, bw * 0.45, bh * 0.45, bd * 0.45);
      const geo = rad > 0.01 && RoundedBoxGeometry ? new RoundedBoxGeometry(bw, bh, bd, 2, rad) : new THREE.BoxGeometry(bw, bh, bd);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(Number.isFinite(+x) ? +x : 0, Number.isFinite(+y) ? +y : 0, (Number.isFinite(+z) ? +z : 0) + bd / 2);
      mesh.castShadow = true; mesh.receiveShadow = true;
      return mesh;
    };
    const cylinder = (r, height, material, x = 0, y = 0, z = 0, segments = 32) => {
      const rr = posDim(r, 0.02), hh = posDim(height, 0.01);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, hh, segments), material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(Number.isFinite(+x) ? +x : 0, Number.isFinite(+y) ? +y : 0, (Number.isFinite(+z) ? +z : 0) + hh / 2);
      mesh.castShadow = true;
      return mesh;
    };

    // A part's 3D model, in footprint coordinates (x right, y up, z up from the board surface).
    function bodyOf(fp, comp) {
      const group = new THREE.Group();
      const b = fp.body ?? {};
      const W = posDim(b.w ?? fp.courtyard?.w ?? 2, 0.4);
      const H = posDim(b.h ?? fp.courtyard?.h ?? 1, 0.4);
      const Z = posDim(b.height ?? 1, 0.35);
      const ox = Number.isFinite(+b.x) ? +b.x : 0;
      const oy = -(Number.isFinite(+b.y) ? +b.y : 0);
      const pads = (fp.pads ?? []).map((pad) => ({ ...pad, y: -pad.y }));
      const legs = (height = 0.12) => {
        for (const pad of pads) {
          if (pad.type !== 'smd' || pad.w * pad.h > 4) continue;
          const alongX = pad.w >= pad.h;
          const len = alongX ? pad.w * 0.75 : pad.h * 0.75;
          const wid = alongX ? pad.h * 0.6 : pad.w * 0.6;
          group.add(boxMesh(alongX ? len : wid, alongX ? wid : len, height, tin(), pad.x, pad.y, 0));
          // The leg rises to the body (gull wing).
          const inward = alongX ? Math.sign(-pad.x) : Math.sign(-pad.y);
          const rise = boxMesh(alongX ? 0.25 : wid, alongX ? wid : 0.25, Math.min(Z * 0.5, 0.5), tin(), pad.x + (alongX ? inward * len * 0.45 : 0), pad.y + (alongX ? 0 : inward * len * 0.45), 0);
          group.add(rise);
        }
      };
      const thtPins = (len = 3, above = 1.5, material = tin()) => {
        for (const pad of pads) if (pad.type === 'thru' && pad.drill && pad.drill < 2) group.add(boxMesh(pad.drill * 0.7, pad.drill * 0.7, len + above, material, pad.x, pad.y, -len));
      };
      const dot = (x, y, z) => { const m = cylinder(Math.min(W, H) * 0.07, 0.02, std('#3a3a3c', 0.4)); m.position.set(x, y, z + 0.01); group.add(m); };
      switch (b.kind) {
        case 'res-chip': case 'fuse-chip': {
          const cap = W * 0.18;
          group.add(boxMesh(W - 2 * cap, H, Z, std(b.kind === 'fuse-chip' ? '#d8d2c0' : '#191919', 0.5)));
          group.add(boxMesh(cap, H, Z, tin(), -W / 2 + cap / 2, 0), boxMesh(cap, H, Z, tin(), W / 2 - cap / 2, 0));
          break;
        }
        case 'cap-chip': case 'ind-chip': {
          const cap = W * 0.2;
          group.add(boxMesh(W - 2 * cap, H * 0.98, Z, std(b.kind === 'ind-chip' ? '#4a4a4c' : '#b58d5c', 0.55)));
          group.add(boxMesh(cap, H, Z, tin(), -W / 2 + cap / 2, 0), boxMesh(cap, H, Z, tin(), W / 2 - cap / 2, 0));
          break;
        }
        case 'led-chip': {
          const cap = W * 0.18;
          group.add(boxMesh(W, H, Z * 0.5, std('#f2f2ee', 0.4)));
          group.add(boxMesh(W - 2 * cap, H * 0.9, Z * 0.5, std(comp.color ?? '#ff3b30', 0.15, 0, { transparent: true, opacity: 0.85, emissive: comp.color ?? '#ff3b30', emissiveIntensity: 0.25 }), 0, 0, Z * 0.5));
          group.add(boxMesh(cap, H, Z * 0.5, tin(), -W / 2 + cap / 2, 0), boxMesh(cap, H, Z * 0.5, tin(), W / 2 - cap / 2, 0));
          break;
        }
        case 'diode': {
          group.add(boxMesh(W * 0.7, H, Z, blackPlastic(), 0, 0, 0, 0.1));
          group.add(boxMesh(W * 0.08, H * 1.001, Z * 1.001, std('#bdbdbd', 0.5), -W * 0.25, 0));
          legs(0.1);
          break;
        }
        case 'sot': case 'ic-gull': case 'ic-quad': {
          group.add(boxMesh(W, H, Z, blackPlastic(), 0, 0, 0.1, 0.08));
          legs(0.13);
          const first = pads[0];
          if (first) dot(first.x * 0.6 + (first.x < 0 ? W * 0.12 : -W * 0.12) * 0, Math.max(-H / 2 + 0.4, Math.min(H / 2 - 0.4, first.y)), Z + 0.1);
          break;
        }
        case 'qfn': {
          group.add(boxMesh(W, H, Z, blackPlastic(), 0, 0, 0.02, 0.05));
          for (const pad of pads.slice(0, -1)) group.add(boxMesh(pad.w * 0.8, pad.h * 0.8, 0.04, tin(), pad.x, pad.y, 0));
          dot(-W / 2 + 0.5, H / 2 - 0.5, Z + 0.02);
          break;
        }
        case 'sot223': {
          group.add(boxMesh(W, H, Z, blackPlastic(), 0, 0, 0.1, 0.1));
          legs(0.15);
          break;
        }
        case 'dip': {
          group.add(boxMesh(W, H, Z, blackPlastic(), 0, 0, 0.5, 0.15));
          thtPins(3, 1.2);
          dot(-W / 2 + 0.8, H / 2 - 0.8, Z + 0.5);
          break;
        }
        case 'header': case 'socket': {
          const socket = b.kind === 'socket';
          group.add(boxMesh(W, H, socket ? Z : 2.5, blackPlastic()));
          for (const pad of pads) {
            if (!socket) group.add(boxMesh(0.64, 0.64, 11.5, gold(), pad.x, pad.y, -3));
            else { group.add(boxMesh(0.9, 0.9, 0.05, std('#050505', 0.9), pad.x, pad.y, Z)); group.add(boxMesh(0.5, 0.5, 3, gold(), pad.x, pad.y, -3)); }
          }
          break;
        }
        case 'jst': {
          group.add(boxMesh(W, H, Z, std('#efe8d6', 0.6), ox, oy));
          group.add(boxMesh(W - 1.2, H - 1.4, 0.05, std('#2a2a2a', 0.8), ox, oy - 0.3, Z));
          thtPins(3, Z - 0.6, gold());
          break;
        }
        case 'terminal': {
          group.add(boxMesh(W, H, Z, std(comp.color ?? '#2f7d4f', 0.6), ox, oy, 0, 0.3));
          for (const pad of pads) group.add(cylinder(1.1, 0.4, metal(), pad.x, pad.y + 1.5, Z));
          thtPins(3, 1);
          break;
        }
        case 'usb-c': {
          // The real shape: a stadium-shaped steel shell, open away from its SMD leads (towards the board edge), a plastic tongue
          // with gold contacts inside, shell tabs through the board and SMD leads at the back.
          const sw = Math.min(W, 8.94), sh = Math.min(Z, 3.26), depth = Math.max(4, H), wall = 0.22;
          const stadium = (w, h) => {
            const r = h / 2, s = new THREE.Shape();
            s.moveTo(-w / 2 + r, -r); s.lineTo(w / 2 - r, -r); s.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
            s.lineTo(-w / 2 + r, r); s.absarc(-w / 2 + r, 0, r, Math.PI / 2, Math.PI * 1.5, false);
            return s;
          };
          const outer = stadium(sw, sh);
          outer.holes.push(stadium(sw - 2 * wall, sh - 2 * wall));
          const shellGeo = new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 18 });
          const shell = new THREE.Mesh(shellGeo, metal());
          // Extruded along z; turn it so the tube runs along y and sits on the board.
          shell.rotation.x = -Math.PI / 2;
          shell.position.set(ox, oy - depth / 2, sh / 2 + 0.02);
          shell.castShadow = true;
          group.add(shell);
          // Closed back plate.
          const back = new THREE.Mesh(new THREE.ShapeGeometry(stadium(sw, sh), 18), metal());
          back.rotation.x = Math.PI / 2;
          back.position.set(ox, oy + depth / 2, sh / 2 + 0.02);
          group.add(back);
          // Tongue and contacts.
          group.add(boxMesh(sw * 0.74, depth * 0.85, 0.7, blackPlastic(), ox, oy + depth * 0.05, sh / 2 - 0.33));
          for (let i = 0; i < 12; i++) {
            const x = ox + (i - 5.5) * 0.5;
            group.add(boxMesh(0.25, depth * 0.55, 0.02, gold(), x, oy - depth * 0.12, sh / 2 + 0.37));
            group.add(boxMesh(0.25, depth * 0.55, 0.02, gold(), x, oy - depth * 0.12, sh / 2 - 0.35));
          }
          // Shell tabs into the board.
          for (const pad of pads) if (pad.type === 'thru') group.add(boxMesh(0.5, Math.max(0.6, pad.h * 0.6), 1.6 + sh * 0.5, metal(), pad.x, pad.y, -1.6));
          legs(0.1);
          break;
        }
        case 'usb-micro': {
          group.add(boxMesh(W, H, Z, metal(), ox, oy - 0.6, 0, 0.3));
          legs(0.1);
          break;
        }
        case 'barrel': {
          group.add(boxMesh(W, H, Z, blackPlastic(), ox, oy, 0, 0.5));
          group.add(cylinder(3.2, 0.3, std('#0a0a0a'), ox - W / 2 + 0.2, oy, Z * 0.2));
          break;
        }
        case 'module': {
          group.add(boxMesh(W, H, 0.8, std('#1c4f2e', 0.6)));
          group.add(boxMesh(W * 0.88, H * 0.66, Z - 0.8, metal(), 0, -H * 0.14, 0.8, 0.2));
          for (let i = 0; i < 6; i++) group.add(boxMesh(W * 0.6 * (i % 2 ? 0.5 : 1), 0.25, 0.04, gold(), -W * 0.05, H / 2 - 1 - i * 0.9, 0.8));
          legs(0.05);
          break;
        }
        case 'crystal-smd': {
          group.add(boxMesh(W, H, Z * 0.3, std('#2c2c2c')));
          group.add(boxMesh(W * 0.9, H * 0.85, Z * 0.7, metal(), 0, 0, Z * 0.3, 0.1));
          break;
        }
        case 'hc49': {
          group.add(boxMesh(W, H, Z, metal(), 0, 0, 0.5, H / 2 - 0.05));
          thtPins(3, 0.5);
          break;
        }
        case 'elec-smd': case 'elec-radial': {
          const r = (b.d ?? Math.min(W, H)) / 2, smdBase = b.kind === 'elec-smd';
          if (smdBase) group.add(boxMesh(W, H, 0.8, blackPlastic()));
          const can = cylinder(r, Z - (smdBase ? 0.8 : 0), std('#c3c7cc', 0.35, 0.8), 0, 0, smdBase ? 0.8 : 0.4, 48);
          group.add(can);
          const stripe = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.003, r * 1.003, Z - (smdBase ? 0.9 : 0.5), 48, 1, true, Math.PI * 0.85, Math.PI * 0.3), std('#1d2a52', 0.4));
          stripe.rotation.x = Math.PI / 2; stripe.position.set(0, 0, (smdBase ? 0.8 : 0.4) + (Z - (smdBase ? 0.8 : 0)) / 2);
          group.add(stripe);
          if (!smdBase) thtPins(3, 0.5);
          break;
        }
        case 'disc': {
          const disc = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), std('#d77a2a', 0.5));
          disc.scale.set(W / 2, H / 2, (Z - 1.5) / 2); disc.position.z = 1.5 + (Z - 1.5) / 2; group.add(disc);
          thtPins(3, 1.5);
          break;
        }
        case 'axial-res': case 'axial-diode': {
          const body = new THREE.Mesh(new THREE.CylinderGeometry((b.d ?? 2.5) / 2, (b.d ?? 2.5) / 2, W, 32), std(b.kind === 'axial-res' ? '#d8c39a' : '#151515', 0.5));
          body.rotation.z = Math.PI / 2; body.position.set(0, 0, (b.d ?? 2.5) / 2 + 0.3); group.add(body);
          const bands = b.kind === 'axial-res' ? ['#8b4513', '#111', '#e53935', '#d4af37'] : ['#bdbdbd'];
          bands.forEach((color, i) => { const band = new THREE.Mesh(new THREE.CylinderGeometry((b.d ?? 2.5) / 2 * 1.02, (b.d ?? 2.5) / 2 * 1.02, 0.35, 32), std(color, 0.4)); band.rotation.z = Math.PI / 2; band.position.set(-W / 2 + 0.8 + i * (b.kind === 'axial-res' ? 1.2 : 0), 0, (b.d ?? 2.5) / 2 + 0.3); group.add(band); });
          const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, b.span ?? 10, 12), tin()); lead.rotation.z = Math.PI / 2; lead.position.set(0, 0, (b.d ?? 2.5) / 2 + 0.3); group.add(lead);
          thtPins(3, (b.d ?? 2.5) / 2 + 0.3);
          break;
        }
        case 'led-tht': {
          const r = (b.d ?? 5) / 2;
          const color = comp.color ?? '#ff3b30';
          const glass = std(color, 0.1, 0, { transparent: true, opacity: 0.75, emissive: color, emissiveIntensity: 0.2 });
          group.add(cylinder(r * 1.1, 1, glass, 0, 0, 0.5));
          group.add(cylinder(r, Z - r - 1, glass, 0, 0, 1.5));
          const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), glass); dome.rotation.x = Math.PI / 2; dome.position.z = Z - r + 0.5; group.add(dome);
          thtPins(3, 0.5);
          break;
        }
        case 'inductor': {
          group.add(boxMesh(W, H, Z, std('#3a3a3c', 0.6), 0, 0, 0, 0.3));
          group.add(cylinder(Math.min(W, H) * 0.32, 0.02, std('#7a5a2a', 0.5, 0.4), 0, 0, Z));
          break;
        }
        case 'button': {
          group.add(boxMesh(W, H, Z, blackPlastic(), 0, 0, 0, 0.2));
          group.add(boxMesh(W * 0.92, H * 0.92, 0.15, metal(), 0, 0, Z));
          group.add(cylinder(Math.min(W, H) * 0.3, (b.cap ?? Z + 1) - Z, std('#2a2a2a', 0.5), 0, 0, Z + 0.15));
          thtPins(3, 0.5);
          break;
        }
        case 'slide': {
          group.add(boxMesh(W, H, Z, metal(), 0, 0, 0, 0.1));
          group.add(boxMesh(1.2, 1.2, 1.2, blackPlastic(), 0.5, -H / 2 - 0.4, Z * 0.2));
          break;
        }
        case 'to220': {
          group.add(boxMesh(W, H, 9, blackPlastic(), 0, oy, 3, 0.2));
          const tab = boxMesh(W, 1.3, Z - 9, metal(), 0, oy + H / 2 - 0.65, 12);
          group.add(tab);
          thtPins(3, 3);
          break;
        }
        case 'to92': {
          const half = new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2, Z, 32, 1, false, 0, Math.PI), blackPlastic());
          half.rotation.x = Math.PI / 2; half.rotation.y = Math.PI; half.position.set(0, oy + 0.8, Z / 2 + 2); group.add(half);
          thtPins(3, 2);
          break;
        }
        case 'coin': {
          group.add(boxMesh(W, H * 0.9, 1.2, blackPlastic(), 0, 0, 0, 0.5));
          group.add(cylinder((b.d ?? 20) / 2, 3.2, metal(), 0, 0, 1.0, 64));
          break;
        }
        case 'buzzer': {
          group.add(cylinder(W / 2, Z, blackPlastic(), 0, 0, 0, 48));
          group.add(cylinder(1.2, 0.02, std('#050505'), 0, 0, Z));
          thtPins(3, 0.5);
          break;
        }
        case 'relay': {
          group.add(boxMesh(W, H, Z, std('#2f5ea8', 0.45), ox, oy, 0, 0.3));
          thtPins(3, 0.5);
          break;
        }
        case 'display': {
          group.add(boxMesh(W, H, 1.6, std('#173a7a', 0.6)));
          group.add(boxMesh(W * 0.95, H * 0.62, 1.6, std('#050608', 0.15, 0.2), 0, -1, 1.6));
          thtPins(3, 2, gold());
          break;
        }
        case 'hole': case 'none': default:
          if (!['hole', 'none'].includes(b.kind)) group.add(boxMesh(W, H, Z || 1, std('#444', 0.6)));
      }
      return group;
    }

    function textMeshes(strokes, z, width, material) {
      const group = new THREE.Group();
      for (const [a, b] of strokes) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-4) continue;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(len + width, width, 0.015), material);
        mesh.position.set((a[0] + b[0]) / 2, -(a[1] + b[1]) / 2, z);
        mesh.rotation.z = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        group.add(mesh);
      }
      return group;
    }

    // Speed: a board is thousands of small meshes (every track segment, letter stroke, pad and pin). Drawing each one
    // on its own makes the view lag, so all meshes with the same material become one mesh (a few dozen draw calls).
    function bake(group) {
      group.updateMatrixWorld(true);
      const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
      const buckets = new Map();
      group.traverse((node) => {
        if (!node.isMesh || Array.isArray(node.material) || !node.geometry?.attributes?.position || node.userData.keep) return;
        const key = node.material.uuid + (node.castShadow ? '|s' : '');
        if (!buckets.has(key)) buckets.set(key, { material: node.material, shadow: node.castShadow, list: [] });
        buckets.get(key).list.push(node);
      });
      const matrix = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3(), v = new THREE.Vector3();
      for (const { material, shadow, list } of buckets.values()) {
        if (list.length < 2) continue;
        let count = 0;
        for (const mesh of list) count += mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count;
        const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
        let o = 0;
        for (const mesh of list) {
          const geo = mesh.geometry;
          if (!geo.attributes.normal) geo.computeVertexNormals();
          matrix.multiplyMatrices(toGroup, mesh.matrixWorld);
          normalMatrix.getNormalMatrix(matrix);
          // A mirrored part turns its triangles inside out: swap two corners to keep them facing out.
          const flip = matrix.determinant() < 0;
          const pos = geo.attributes.position, nor = geo.attributes.normal, index = geo.index;
          const n = index ? index.count : pos.count;
          for (let k = 0; k < n; k++) {
            const corner = flip ? k - (k % 3) + [0, 2, 1][k % 3] : k;
            const i = index ? index.getX(corner) : corner;
            v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
            position[o * 3] = v.x; position[o * 3 + 1] = v.y; position[o * 3 + 2] = v.z;
            v.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
            normal[o * 3] = v.x; normal[o * 3 + 1] = v.y; normal[o * 3 + 2] = v.z;
            o++;
          }
        }
        const merged = new THREE.BufferGeometry();
        merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
        merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, material);
        mesh.castShadow = shadow; mesh.receiveShadow = true;
        mesh.userData.baked = true;
        for (const old of list) old.parent?.remove(old);
        group.add(mesh);
      }
      // Empty groups left behind.
      const prune = (node) => { for (const child of [...node.children]) { prune(child); if (!child.isMesh && !child.children.length) node.remove(child); } };
      prune(group);
    }

    let lastKey = '';
    function show(project, options = {}) {
      const { showParts = true } = options;
      lastShown = { project, options };
      const key = JSON.stringify(project) + showParts;
      if (key === lastKey) { wake(); return; }
      const first = !lastKey;
      lastKey = key;
      for (const child of [...root.children]) { root.remove(child); child.traverse?.((node) => node.geometry?.dispose?.()); }
      const t = +(project.board?.thickness ?? 1.6);
      // Any colour word the AI or a person writes ("matte black", "Blue", "#123456") becomes a real solder mask colour.
      const maskColor = (() => {
        const c = String(project.board?.color ?? 'green').trim().toLowerCase();
        if (MASK[c]) return MASK[c];
        if (/^#[0-9a-f]{6}$/.test(c)) return c;
        const word = Object.keys(MASK).find((name) => c.includes(name));
        return word ? MASK[word] : MASK.green;
      })();
      const silkColor = new THREE.Color(maskColor).getHSL({}).l > 0.55 ? SILK.black : SILK.white;
      const finish = project.board?.finish === 'ENIG' ? gold() : tin();
      const outline = engine.boardOutline(project);
      const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, -y)));
      const allPads = engine.pads(project);
      const holes = [...allPads.filter((pad) => pad.drill).map((pad) => [pad.x, pad.y, pad.drill / 2]), ...(project.vias ?? []).map((via) => [via.x, via.y, (via.drill ?? 0.3) / 2])].slice(0, 900);
      for (const [x, y, r] of holes) { const hole = new THREE.Path(); hole.absarc(x, -y, r, 0, Math.PI * 2, true); shape.holes.push(hole); }
      const boardGeo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 16 });
      const board = new THREE.Mesh(boardGeo, [std(maskColor, new THREE.Color(maskColor).getHSL({}).l < 0.1 ? 0.62 : 0.42, 0.05, { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }), std('#c9b98a', 0.8)]);
      board.receiveShadow = true; board.castShadow = true;
      root.add(board);
      // Copper under the mask shows a little lighter; zones as well.
      const maskLight = new THREE.Color(maskColor).getHSL({}).l;
      const copperTint = new THREE.Color(maskColor).offsetHSL(0, 0.06, maskLight < 0.5 ? 0.075 : -0.1);
      const underMask = std('#' + copperTint.getHexString(), 0.38, 0.1, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      for (const zone of project.zones ?? []) {
        if ((zone.polygon?.length ?? 0) < 3) continue;
        const top = !String(zone.layer ?? 'B.Cu').startsWith('B.');
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(zone.polygon.map(([x, y]) => new THREE.Vector2(x, -y)))), underMask);
        mesh.position.z = top ? t + 0.014 : -0.014;
        if (!top) mesh.rotation.x = Math.PI;
        root.add(mesh);
      }
      for (const track of project.tracks ?? []) {
        const top = (track.layer ?? 'F.Cu') === 'F.Cu', bottom = track.layer === 'B.Cu';
        if (!top && !bottom) continue;
        const w = track.width ?? 0.25;
        for (let i = 1; i < track.points.length; i++) {
          const [a, b] = [track.points[i - 1], track.points[i]];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 1e-4) continue;
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(len + w, w, 0.02), underMask);
          mesh.position.set((a[0] + b[0]) / 2, -(a[1] + b[1]) / 2, top ? t + 0.026 : -0.026);
          mesh.rotation.z = -Math.atan2(b[1] - a[1], b[0] - a[0]);
          root.add(mesh);
        }
      }
      for (const via of project.vias ?? []) {
        for (const top of [true, false]) {
          const ring = new THREE.Mesh(new THREE.RingGeometry((via.drill ?? 0.3) / 2, (via.diameter ?? 0.6) / 2, 24), underMask);
          ring.position.set(via.x, -via.y, top ? t + 0.032 : -0.032);
          if (!top) ring.rotation.x = Math.PI;
          root.add(ring);
        }
      }
      // Pads: bare metal (HASL or ENIG), with the plated ring around holes.
      for (const pad of allPads) {
        if (pad.type === 'npth') continue;
        for (const layer of pad.layers.filter((l) => l === 'F.Cu' || l === 'B.Cu')) {
          const top = layer === 'F.Cu';
          let geo;
          if (pad.geom.circle) {
            geo = pad.drill ? new THREE.RingGeometry(pad.drill / 2, pad.w / 2, 32) : new THREE.CircleGeometry(pad.w / 2, 32);
          } else {
            const padShape = new THREE.Shape(pad.geom.poly.map(([x, y]) => new THREE.Vector2(x - pad.x, -(y - pad.y))));
            if (pad.drill) { const hole = new THREE.Path(); hole.absarc(0, 0, pad.drill / 2, 0, Math.PI * 2, true); padShape.holes.push(hole); }
            geo = new THREE.ShapeGeometry(padShape);
          }
          const mesh = new THREE.Mesh(geo, finish);
          mesh.position.set(pad.x, -pad.y, top ? t + 0.05 : -0.05);
          if (!top) mesh.rotation.x = Math.PI;
          root.add(mesh);
        }
        if (pad.drill) { const barrel = new THREE.Mesh(new THREE.CylinderGeometry(pad.drill / 2, pad.drill / 2, t, 24, 1, true), finish); barrel.rotation.x = Math.PI / 2; barrel.position.set(pad.x, -pad.y, t / 2); root.add(barrel); }
      }
      // Silkscreen: outlines and references.
      const silkMat = std(silkColor, 0.6);
      for (const comp of project.components ?? []) {
        const fp = engine.footprintOf(comp);
        const top = comp.side !== 'bottom';
        const z = top ? t + 0.072 : -0.072;
        const strokes = (fp.silk ?? []).map(([x1, y1, x2, y2]) => [engine.place(comp, [x1, y1]), engine.place(comp, [x2, y2])]);
        if (comp.hideRef !== true && !['none'].includes(fp.body?.kind)) {
          const at = engine.refPosition(comp, fp);
          strokes.push(...engine.textStrokes(comp.ref, at[0], at[1], 0.8, { rot: engine.textAngle(comp.rot ?? 0), mirror: !top }).map((s) => [s[0], s[1]]));
        }
        root.add(textMeshes(strokes, z, 0.12, silkMat));
      }
      for (const text of project.texts ?? []) {
        const top = !String(text.layer ?? 'F.SilkS').startsWith('B.');
        root.add(textMeshes(engine.textStrokes(text.text, text.x, text.y, text.size ?? 1.2, { rot: text.rot ?? 0, mirror: !top }), top ? t + 0.072 : -0.072, Math.max(0.12, (text.size ?? 1.2) * 0.12), silkMat));
      }
      // The parts: isolate each component so one malformed custom footprint never hides the rest of the board's 3D models.
      if (showParts) {
        for (const comp of project.components ?? []) {
          try {
            const fp = engine.footprintOf(comp);
            const holder = new THREE.Group();
            holder.position.set(comp.x ?? 0, -(comp.y ?? 0), comp.side === 'bottom' ? 0 : t);
            holder.rotation.z = ((comp.rot ?? 0) * Math.PI) / 180;
            const inner = new THREE.Group();
            if (comp.side === 'bottom') inner.rotation.y = Math.PI;
            let modelObj = null;
            try { modelObj = kicadModel(fp.model); } catch { modelObj = null; }
            if (!modelObj) modelObj = bodyOf(fp, comp);
            if (modelObj) inner.add(modelObj);
            holder.add(inner);
            holder.userData.ref = comp.ref;
            root.add(holder);
          } catch { /* keep drawing the remaining 3D parts */ }
        }
      }
      bake(root);
      if (first) fit(project);
      wake();
    }
    function fit(project) {
      const outline = engine.boardOutline(project);
      const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      // The board lies in X/Z after the root rotation (board y -> world -z).
      controls.target.set(cx, 0, cy);
      camera.position.set(cx + size * 0.55, size * 1.05, cy + size * 1.15);
      camera.near = size / 200; camera.far = size * 40; camera.updateProjectionMatrix();
      controls.update();
      wake();
    }
    function view(preset, project) {
      const outline = engine.boardOutline(project);
      const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      controls.target.set(cx, 0, cy);
      if (preset === 'top') camera.position.set(cx, size * 1.8, cy + 0.001);
      else if (preset === 'bottom') camera.position.set(cx, -size * 1.8, cy + 0.001);
      else if (preset === 'front') camera.position.set(cx, size * 0.25, cy + size * 1.7);
      else fit(project);
      controls.update();
      wake();
    }
    function resize() {
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      wake();
    }
    function snapshot() { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); }
    function exportGlb() {
      return new Promise((resolve, reject) => new GLTFExporter().parse(root, (result) => resolve(new Blob([result], { type: 'model/gltf-binary' })), reject, { binary: true }));
    }
    function dispose() { alive = false; document.removeEventListener('visibilitychange', onVis); cancelAnimationFrame(frame); frame = 0; renderer.dispose(); }
    return { show, view, resize, snapshot, exportGlb, dispose, canvas: renderer.domElement };
  }

  window.relayPcb3d = { create };
})();
