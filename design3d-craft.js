// The 3D Design engine's modelling and picture quality: lofts through cross-sections, boolean cuts, surface finishes,
// the studio light and the path-traced photo render. The viewer (design3d-studio.js) calls it with the three.js bundle.
(() => {
  // ----- Loft: a skin through cross-sections -----
  // An outline walked at equal steps, so sections with different point counts can be joined.
  function resample(points, count) {
    const lengths = points.map((p, i) => Math.hypot(points[(i + 1) % points.length][0] - p[0], points[(i + 1) % points.length][1] - p[1]));
    const total = lengths.reduce((a, b) => a + b, 0);
    if (!total) return Array.from({ length: count }, () => [...points[0]]);
    const out = [];
    let edge = 0, before = 0;
    for (let i = 0; i < count; i++) {
      const at = (total * i) / count;
      while (edge < points.length - 1 && before + lengths[edge] < at) before += lengths[edge++];
      const f = lengths[edge] ? (at - before) / lengths[edge] : 0;
      const a = points[edge], b = points[(edge + 1) % points.length];
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    return out;
  }

  const area = (ring) => ring.reduce((sum, [x, y], i) => { const [nx, ny] = ring[(i + 1) % ring.length]; return sum + x * ny - nx * y; }, 0) / 2;

  // sections: [{ at, shape: [[a, b], ...] }]. Along x a point is [z, y]; along y it is [x, z]; along z it is [x, y].
  // Returns triangles as a flat position list (outward facing) for a non-indexed geometry.
  function loftTriangles(sections, axis = 'x', triangulate) {
    const list = sections.filter((s) => Array.isArray(s?.shape) && s.shape.length >= 3).sort((a, b) => a.at - b.at);
    if (list.length < 2) return [];
    const same = list.every((s) => s.shape.length === list[0].shape.length);
    const count = same ? list[0].shape.length : Math.max(24, ...list.map((s) => s.shape.length));
    // Every outline goes the same way round, or the skin would twist inside out.
    const rings = list.map((s) => {
      const points = area(s.shape) < 0 ? [s.shape[0], ...s.shape.slice(1).reverse()] : s.shape;
      return same ? points : resample(points, count);
    });
    const place = ([a, b], at) => (axis === 'y' ? [a, at, b] : axis === 'z' ? [a, b, at] : [at, b, a]);
    const out = [];
    const flat = (p, q, r) => {
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
      return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) < 1e-10;
    };
    // A section may close to an edge or a point (a blade's tip): its empty triangles are left out.
    const push = (p, q, r) => { if (!flat(p, q, r)) out.push(p, q, r); };
    for (let k = 0; k + 1 < list.length; k++) {
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const a = place(rings[k][i], list[k].at), b = place(rings[k][j], list[k].at);
        const c = place(rings[k + 1][j], list[k + 1].at), d = place(rings[k + 1][i], list[k + 1].at);
        push(a, b, c); push(a, c, d);
      }
    }
    for (const [k, front] of [[0, true], [list.length - 1, false]]) {
      if (Math.abs(area(rings[k])) < 1e-8) continue;
      for (const [i, j, l] of triangulate(rings[k])) {
        const [p, q, r] = [i, j, l].map((n) => place(rings[k][n], list[k].at));
        // A cap runs against the skin's edge at the start and with it at the end.
        if (front) push(p, r, q); else push(p, q, r);
      }
    }
    // Outward: the enclosed volume is positive.
    let volume = 0;
    for (let i = 0; i < out.length; i += 3) {
      const [p, q, r] = [out[i], out[i + 1], out[i + 2]];
      volume += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
    }
    if (volume < 0) for (let i = 0; i < out.length; i += 3) [out[i + 1], out[i + 2]] = [out[i + 2], out[i + 1]];
    return out.flat();
  }

  function loftGeometry(engine, sections, axis, crease) {
    const { THREE, toCreasedNormals } = engine;
    const triangulate = (ring) => THREE.ShapeUtils.triangulateShape(ring.map(([x, y]) => new THREE.Vector2(x, y)), []);
    const positions = loftTriangles(sections, axis, triangulate);
    if (!positions.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geo.computeVertexNormals();
    const smooth = toCreasedNormals(geo, (crease * Math.PI) / 180);
    boxUv(engine, smooth, 1);
    return smooth;
  }

  // Texture coordinates laid on from the six sides, in model units: a finish then has the same grain on every part.
  function boxUv(engine, geometry, scale) {
    const { THREE } = engine;
    const geo = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = geo.attributes.position;
    const uv = new Float32Array(position.count * 2);
    const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const normal = new THREE.Vector3(), side = new THREE.Vector3();
    for (let i = 0; i + 2 < position.count; i += 3) {
      for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(position, i + k);
      normal.subVectors(p[1], p[0]).cross(side.subVectors(p[2], p[0]));
      const [x, y, z] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)];
      for (let k = 0; k < 3; k++) {
        const [u, v] = x >= y && x >= z ? [p[k].z, p[k].y] : y >= z ? [p[k].x, p[k].z] : [p[k].x, p[k].y];
        uv[(i + k) * 2] = u * scale;
        uv[(i + k) * 2 + 1] = v * scale;
      }
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return geo;
  }

  // ----- Boolean cuts -----
  // base and tools are built objects; every mesh inside them takes part. The result keeps the base's material.
  function combine(engine, op, base, tools) {
    const { THREE, Brush, Evaluator, CSG } = engine;
    const brushes = (object) => {
      object.updateMatrixWorld(true);
      const found = [];
      object.traverse((mesh) => {
        if (!mesh.isMesh) return;
        let geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
        if (!geo.attributes.normal) geo.computeVertexNormals();
        if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
        if (geo.index) geo = geo.toNonIndexed();
        // A mirrored copy is inside out until its triangles are turned back.
        if (mesh.matrixWorld.determinant() < 0) {
          for (const attribute of Object.values(geo.attributes)) {
            const { array, itemSize } = attribute;
            for (let i = 0; i + 2 < attribute.count; i += 3) {
              for (let k = 0; k < itemSize; k++) {
                const a = (i + 1) * itemSize + k, b = (i + 2) * itemSize + k;
                [array[a], array[b]] = [array[b], array[a]];
              }
            }
          }
        }
        geo.clearGroups();
        const brush = new Brush(geo, mesh.material);
        brush.updateMatrixWorld(true);
        found.push({ brush, material: mesh.material });
      });
      return found;
    };
    const evaluator = new Evaluator();
    evaluator.useGroups = false;
    const [first, ...rest] = brushes(base);
    if (!first) return null;
    const run = (a, b, operation) => { const out = evaluator.evaluate(a, b, operation); out.updateMatrixWorld(true); return out; };
    let result = first.brush;
    for (const other of rest) result = run(result, other.brush, CSG.union);
    const cutters = tools.flatMap(brushes);
    if (op === 'intersect' && cutters.length) {
      let keep = cutters[0].brush;
      for (const other of cutters.slice(1)) keep = run(keep, other.brush, CSG.union);
      result = run(result, keep, CSG.intersect);
    } else for (const other of cutters) result = run(result, other.brush, CSG[op] ?? CSG.subtract);
    return { geometry: result.geometry, material: first.material };
  }

  // ----- Surface finishes: the fine relief that makes a material read as real -----
  const finishes = {
    grain: { cells: 96, octaves: 2, depth: 0.55, rough: 0.12, scale: 2.2 },
    rubber: { cells: 128, octaves: 2, depth: 0.9, rough: 0.1, scale: 2.6 },
    leather: { cells: 28, octaves: 3, depth: 1.5, rough: 0.2, scale: 1.4, ridged: true },
    cast: { cells: 48, octaves: 4, depth: 1.1, rough: 0.3, scale: 1.2 },
    hammered: { cells: 12, octaves: 1, depth: 2.4, rough: 0.12, scale: 1, ridged: true },
    brushed: { cells: 160, octaves: 2, depth: 0.45, rough: 0.35, scale: 1.2, stretch: 24 },
    scratched: { cells: 64, octaves: 2, depth: 0.25, rough: 0.5, scale: 0.9, scratches: 260 },
    worn: { cells: 6, octaves: 5, depth: 0.2, rough: 0.7, scale: 0.7 },
  };

  // A tiling height field 0..1.
  function heightField(spec, size) {
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const field = new Float32Array(size * size);
    let amplitude = 1, total = 0;
    for (let octave = 0; octave < spec.octaves; octave++) {
      const cellsX = Math.max(2, Math.min(size, Math.round((spec.cells * 2 ** octave) / (spec.stretch ?? 1))));
      const cellsY = Math.min(size, spec.cells * 2 ** octave);
      const grid = Float32Array.from({ length: cellsX * cellsY }, random);
      for (let y = 0; y < size; y++) {
        const gy = (y / size) * cellsY, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < size; x++) {
          const gx = (x / size) * cellsX, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
          const at = (i, j) => grid[(j % cellsY) * cellsX + (i % cellsX)];
          const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
          const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
          let value = top + (bottom - top) * sy;
          if (spec.ridged) value = 1 - Math.abs(value * 2 - 1);
          field[y * size + x] += value * amplitude;
        }
      }
      total += amplitude;
      amplitude *= 0.5;
    }
    for (let i = 0; i < field.length; i++) field[i] /= total;
    for (let s = 0; s < (spec.scratches ?? 0); s++) {
      let x = random() * size, y = random() * size;
      const angle = random() * Math.PI, length = 6 + random() ** 3 * 150, depth = 0.4 + random() * 0.6;
      for (let t = 0; t < length; t++) {
        x += Math.cos(angle); y += Math.sin(angle);
        const i = (((Math.round(y) % size) + size) % size) * size + (((Math.round(x) % size) + size) % size);
        field[i] = Math.max(0, field[i] - depth * Math.sin((Math.PI * t) / length));
      }
    }
    return field;
  }

  const finishCache = new Map();
  // Normal and roughness pictures for one finish. The roughness picture only lowers or keeps the material's roughness.
  function finishMaps(THREE, kind, strength = 1) {
    const spec = finishes[kind];
    if (!spec) return null;
    const key = kind + ':' + strength;
    if (finishCache.has(key)) return finishCache.get(key);
    const size = 512;
    const field = heightField(spec, size);
    const picture = (fill) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');
      const image = context.createImageData(size, size);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) image.data.set(fill(x, y), (y * size + x) * 4);
      context.putImageData(image, 0, 0);
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      return texture;
    };
    const h = (x, y) => field[((y + size) % size) * size + ((x + size) % size)];
    const normalMap = picture((x, y) => {
      const nx = (h(x - 1, y) - h(x + 1, y)) * spec.depth * strength;
      const ny = (h(x, y + 1) - h(x, y - 1)) * spec.depth * strength;
      const length = Math.hypot(nx, ny, 1);
      return [128 + (nx / length) * 127, 128 + (ny / length) * 127, 128 + (1 / length) * 127, 255];
    });
    const roughnessMap = picture((x, y) => {
      const value = 255 * Math.max(0, Math.min(1, 1 - spec.rough * strength * (1 - h(x, y))));
      return [value, value, value, 255];
    });
    const maps = { normalMap, roughnessMap, scale: spec.scale };
    finishCache.set(key, maps);
    return maps;
  }

  // ----- Studio light: soft boxes around the model, as one equirectangular HDR picture -----
  const rigs = {
    studio: { sky: [0.42, 0.44, 0.48], floor: [0.12, 0.12, 0.13], boxes: [[48, 46, 44, 30, 8, [1, 0.96, 0.9]], [-35, 28, 80, 44, 2.2, [0.94, 0.97, 1]], [-100, 14, 18, 50, 4, [0.85, 0.9, 1]], [165, 32, 80, 12, 6, [1, 1, 1]], [0, 88, 90, 36, 2.2, [1, 1, 1]]] },
    daylight: { sky: [0.75, 0.85, 1], floor: [0.25, 0.22, 0.19], boxes: [[35, 52, 14, 14, 24, [1, 0.95, 0.86]], [-110, 20, 80, 35, 1.4, [0.8, 0.88, 1]]] },
    dramatic: { sky: [0.015, 0.017, 0.024], floor: [0.006, 0.006, 0.008], boxes: [[75, 40, 22, 34, 9, [1, 0.9, 0.76]], [-140, 25, 14, 55, 7, [0.45, 0.62, 1]], [180, 55, 60, 7, 3, [1, 1, 1]]] },
    neon: { sky: [0.02, 0.015, 0.045], floor: [0.012, 0.008, 0.02], boxes: [[65, 18, 16, 50, 6, [0.25, 0.75, 1]], [-80, 22, 16, 50, 6, [1, 0.28, 0.7]], [170, 45, 60, 12, 3, [0.65, 0.4, 1]]] },
    sun: { sky: [0.32, 0.5, 0.85], floor: [0.22, 0.19, 0.15], boxes: [] },
    sunset: { sky: [0.3, 0.18, 0.26], floor: [0.09, 0.055, 0.045], boxes: [] },
    night: { sky: [0.014, 0.024, 0.052], floor: [0.006, 0.008, 0.014], boxes: [] },
    blueprint: { sky: [0.28, 0.36, 0.5], floor: [0.08, 0.11, 0.17], boxes: [[40, 50, 40, 30, 3, [0.9, 0.96, 1]], [-100, 20, 30, 40, 1.5, [0.8, 0.9, 1]]] },
  };
  // Outdoor light has one source that can be moved: azimuth from the front (degrees, positive to the right), elevation above
  // the horizon. `power` is the disk in the photo render, `intensity` the sun lamp of the viewer.
  const suns = {
    sun: { azimuth: 40, elevation: 50, power: 450, tint: [1, 0.95, 0.86], color: '#fff3df', intensity: 4.2, exposure: 1, background: '#a9c4e2' },
    sunset: { azimuth: 65, elevation: 10, power: 320, tint: [1, 0.5, 0.18], color: '#ff9a48', intensity: 3.8, exposure: 1.05, background: '#5a3546' },
    night: { azimuth: -45, elevation: 38, power: 55, tint: [0.6, 0.72, 1], color: '#9fbaff', intensity: 1.3, exposure: 1, background: '#080d1a' },
  };
  // The sun of a scene (null for the studio rigs): its own angles where given, kept inside the sky.
  function sunFor(name, asked) {
    const preset = suns[name];
    if (!preset) return null;
    const number = (value, fallback) => (value === null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value));
    const azimuth = ((((number(asked?.azimuth, preset.azimuth) + 180) % 360) + 360) % 360) - 180;
    const elevation = Math.max(2, Math.min(89, number(asked?.elevation, preset.elevation)));
    const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
    return { ...preset, azimuth, elevation, direction: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)] };
  }
  const environments = new Map();
  // Boxes are [azimuth from the front camera's side, elevation, width, height (degrees), brightness, colour].
  // With `disk` (an asked sun position) the sun itself is in the picture; the viewer leaves it out and uses a lamp.
  function studioEquirect(THREE, name, disk) {
    const rig = rigs[name] ?? rigs.studio;
    const sun = disk ? sunFor(name, disk) : null;
    const boxes = sun ? [...rig.boxes, [sun.azimuth, sun.elevation, 5, 5, sun.power, sun.tint]] : rig.boxes;
    const key = (rigs[name] ? name : 'studio') + (sun ? `|${sun.azimuth}|${sun.elevation}` : '');
    if (environments.has(key)) return environments.get(key);
    const width = 512, height = 256;
    const data = new Float32Array(width * height * 4);
    const soft = (distance, half) => Math.max(0, Math.min(1, (half - distance) / (half * 0.35) + 0.5));
    for (let y = 0; y < height; y++) {
      const elevation = ((y + 0.5) / height) * 180 - 90;
      const up = Math.max(0, Math.min(1, (elevation + 8) / 40));
      for (let x = 0; x < width; x++) {
        const azimuth = ((x + 0.5) / width) * 360 - 180;
        const colour = rig.floor.map((v, i) => v + (rig.sky[i] - v) * up);
        for (const [a, e, w, h, power, tint] of boxes) {
          // Azimuth 0 faces +Z-ish, where the default camera stands.
          const centre = 90 - a;
          const da = Math.abs(((azimuth - centre + 540) % 360) - 180) * Math.max(0.15, Math.cos((elevation * Math.PI) / 180));
          const light = soft(da, w / 2) * soft(Math.abs(elevation - e), h / 2);
          for (let i = 0; i < 3; i++) colour[i] += tint[i] * power * light;
        }
        data.set([...colour, 1], (y * width + x) * 4);
      }
    }
    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    // Moving the sun makes new pictures: the oldest are let go.
    if (environments.size >= 16) { const [oldest, picture] = environments.entries().next().value; picture.dispose?.(); environments.delete(oldest); }
    environments.set(key, texture);
    return texture;
  }

  // ----- Photo render -----
  // A studio sweep: the floor curving up into a wall, so there is no horizon line.
  function sweep(THREE, size, colour) {
    const profile = [[size * 3, 0]];
    const bend = size * 1.2, start = -size * 1.6;
    for (let i = 0; i <= 12; i++) { const a = (i / 12) * (Math.PI / 2); profile.push([start - Math.sin(a) * bend, bend - Math.cos(a) * bend]); }
    profile.push([start - bend, size * 5]);
    const positions = [], indices = [];
    profile.forEach(([z, y]) => positions.push(-size * 8, y, z, size * 8, y, z));
    for (let i = 0; i + 1 < profile.length; i++) { const a = i * 2; indices.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(profile.length * 4), 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.42, metalness: 0, side: THREE.DoubleSide }));
  }

  let photoRenderer = null;
  // Path traces the model as it stands. Resolves to a PNG data URL; stops at `samples` or after `seconds`.
  async function photo(engine, { root, camera, target, environment, background, sun, width = 1600, height = 1000, samples = 160, seconds = 60, exposure = 1.1, onProgress, signal }) {
    const { THREE, WebGLPathTracer } = engine;
    if (!WebGLPathTracer) throw new Error('The photo renderer is not available.');
    photoRenderer ??= new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    const renderer = photoRenderer;
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;

    const scene = new THREE.Scene();
    scene.environment = studioEquirect(THREE, environment, suns[environment] ? (sun ?? {}) : null);
    const wanted = new THREE.Color(background);
    scene.background = new THREE.Color(...['r', 'g', 'b'].map((k) => beforeToneMapping(wanted[k], exposure)));
    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3();
    const plain = new Map();
    const dropped = [];
    const copy = root.clone(true);
    copy.traverse((o) => {
      // Effects drawn with their own shaders and sprites have no surface a ray could hit.
      if (o.isPoints || o.isLine || o.isSprite || o.userData.isFx || o.material?.isShaderMaterial) dropped.push(o);
      else if (o.isMesh && o.visible && o.material) {
        let material = plain.get(o.material);
        if (!material) { material = o.material.clone(); material.clippingPlanes = null; plain.set(o.material, material); }
        o.material = material;
      }
    });
    for (const o of dropped) o.parent?.remove(o);
    scene.add(copy);
    bounds.setFromObject(copy);
    if (bounds.isEmpty()) throw new Error('There is nothing to render.');
    const size = Math.max(1, bounds.getSize(new THREE.Vector3()).length());
    const centre = bounds.getCenter(new THREE.Vector3());
    const stage = sweep(THREE, size, new THREE.Color(background).lerp(new THREE.Color('#8a8f99'), 0.12));
    stage.position.set(centre.x, Math.min(0, bounds.min.y) - 0.002, centre.z);
    // The wall stands behind the model as the camera sees it.
    stage.rotation.y = Math.atan2(camera.position.x - target.x, camera.position.z - target.z);
    scene.add(stage);

    const view = camera.clone();
    view.aspect = width / height;
    view.updateProjectionMatrix();
    view.updateMatrixWorld(true);

    const tracer = new WebGLPathTracer(renderer);
    try {
      Object.assign(tracer, { renderDelay: 0, minSamples: 0, fadeDuration: 0, dynamicLowRes: false, rasterizeScene: false, bounces: 6, filterGlossyFactor: 0.35 });
      tracer.tiles.set(2, 2);
      tracer.setScene(scene, view);
      const began = performance.now();
      let started = 0;
      while (tracer.samples < samples) {
        if (signal?.aborted) throw new Error('The render was stopped.');
        tracer.renderSample();
        if (!started && tracer.samples >= 1) started = performance.now();
        if (started && performance.now() - started > seconds * 1000) break;
        if (!started && performance.now() - began > 90000) throw new Error('This computer’s graphics could not start the photo render.');
        // Wait for the graphics card, so the window stays responsive.
        await new Promise((resolve) => setTimeout(resolve, tracer.isCompiling ? 100 : 0));
        onProgress?.(Math.min(1, tracer.samples / samples));
        if (tracer.samples % 4 < 0.3) renderer.getContext().finish();
      }
      return { url: renderer.domElement.toDataURL('image/png'), samples: Math.floor(tracer.samples) };
    } finally {
      tracer.dispose();
      for (const material of plain.values()) material.dispose();
      stage.geometry.dispose();
      stage.material.dispose();
    }
  }

  // How far back a camera looking along -direction has to stand for every corner to be in the picture.
  function fitDistance(corners, direction, right, up, tanV, aspect, margin = 1.12) {
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return Math.max(...corners.map((c) => dot(c, direction) + margin * Math.max(Math.abs(dot(c, right)) / (tanV * aspect), Math.abs(dot(c, up)) / tanV)));
  }

  // The colour to clear with so that, after filmic tone mapping, the screen shows exactly the asked one (0..1, linear).
  function beforeToneMapping(value, exposure = 1) {
    const mapped = (x) => { const v = (x * exposure) / 0.6; return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081); };
    let low = 0, high = 16;
    for (let i = 0; i < 40; i++) { const middle = (low + high) / 2; if (mapped(middle) < value) low = middle; else high = middle; }
    return low;
  }

  // Sizes are [x, y, z]. A flat thing (grass, a path, a rug) casts no shadow worth having, and casting one stripes its own
  // surface under a low sun. A flat thing under most of the model is its own ground.
  const isFlat = ([x, y, z]) => y <= Math.max(x, z) * 0.025;
  // A ground may roll a little (a meadow, a dune): wide enough and low enough, it is still the ground.
  const isGround = ([x, y, z], model) => y <= Math.max(x, z) * 0.08 && x * z >= model[0] * model[2] * 0.5;
  const photoTriangleLimit = 600000;

  // Natural placement of copies (grass, flowers, rocks, trees): spread over a disc or a rectangle, each turned and sized
  // a little differently, the same every time for the same seed.
  function scatterPoints({ count = 30, radius = 3, inner = 0, size, seed = 1, scale = [0.8, 1.2] } = {}) {
    let state = (Math.floor(Number(seed) || 1) * 2654435761) >>> 0;
    const random = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let v = Math.imul(state ^ (state >>> 15), 1 | state);
      v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
      return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
    };
    const total = Math.max(1, Math.min(600, Math.round(Number(count) || 30)));
    const outer = Math.max(0.01, Number(radius) || 3), hole = Math.max(0, Math.min(outer * 0.99, Number(inner) || 0));
    const area = Array.isArray(size) && size.length >= 2 ? [Math.abs(Number(size[0])) || 1, Math.abs(Number(size[1])) || 1] : null;
    const [low, high] = Array.isArray(scale) ? [Number(scale[0]) || 1, Number(scale[1] ?? scale[0]) || 1] : [1, 1];
    // A grid of cells with one jittered point each: even cover without rows or clumps.
    const width = area ? area[0] : outer * 2, depth = area ? area[1] : outer * 2;
    const wanted = area ? total : Math.ceil(total / (Math.PI / 4 * (1 - (hole / outer) ** 2))) + 4;
    const columns = Math.max(1, Math.ceil(Math.sqrt(wanted * (width / depth)))), lines = Math.max(1, Math.ceil(wanted / columns));
    const points = [];
    for (let round = 0; round < 4 && points.length < total * 1.4; round++) {
      for (let i = 0; i < columns * lines; i++) {
        const x = (((i % columns) + random()) / columns - 0.5) * width;
        const z = ((Math.floor(i / columns) + random()) / lines - 0.5) * depth;
        const away = Math.hypot(x, z);
        if (area || (away <= outer && away >= hole)) points.push({ x, z });
      }
    }
    for (let i = points.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [points[i], points[j]] = [points[j], points[i]]; }
    return points.slice(0, total).map((point) => ({ ...point, angle: random() * Math.PI * 2, scale: low + (high - low) * random() }));
  }

  const api = { scatterPoints, photoTriangleLimit, isFlat, isGround, sunFor, fitDistance, beforeToneMapping, resample, loftTriangles, loftGeometry, boxUv, combine, finishes, finishMaps, heightField, studioEquirect, photo };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.relayD3Craft = api;
})();
