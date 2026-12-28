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

  // ----- Sculpt: shapes melted into one solid -----
  // Signed distance shapes (sphere, ellipsoid, box, capsule, cylinder, cone, torus, and "limb": a tapered round bar between
  // two points) joined with smooth unions and cuts, then skinned into ONE seamless mesh with surface nets. Creatures,
  // characters, soft products, vehicle bodies and organic forms come out as a single sculpted solid instead of a stack of
  // pills. Colours blend across the joins (vertex colours), normals come from the field so the skin is smooth.
  const len2 = (a, b) => Math.hypot(a, b);
  const len3 = (a, b, c) => Math.hypot(a, b, c);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function sdSphere(p, a) { return len3(p[0], p[1], p[2]) - a.r; }
  function sdEllipsoid(p, a) {
    const k0 = len3(p[0] / a.rx, p[1] / a.ry, p[2] / a.rz);
    const k1 = len3(p[0] / (a.rx * a.rx), p[1] / (a.ry * a.ry), p[2] / (a.rz * a.rz));
    return k1 < 1e-12 ? -Math.min(a.rx, a.ry, a.rz) : (k0 * (k0 - 1)) / k1;
  }
  function sdBox(p, a) {
    const q = [Math.abs(p[0]) - a.hx, Math.abs(p[1]) - a.hy, Math.abs(p[2]) - a.hz];
    return len3(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0) - a.round;
  }
  function sdCapsule(p, a) {
    const y = clamp(p[1], -a.h, a.h);
    return len3(p[0], p[1] - y, p[2]) - a.r;
  }
  // Capped cone along y: r1 at the bottom, r2 at the top, h half the height (Inigo Quilez).
  function sdCappedCone(p, a) {
    const qx = len2(p[0], p[2]), qy = p[1];
    const k1x = a.r2, k1y = a.h, k2x = a.r2 - a.r1, k2y = 2 * a.h;
    const cax = qx - Math.min(qx, qy < 0 ? a.r1 : a.r2), cay = Math.abs(qy) - a.h;
    const t = clamp(((k1x - qx) * k2x + (k1y - qy) * k2y) / (k2x * k2x + k2y * k2y), 0, 1);
    const cbx = qx - k1x + k2x * t, cby = qy - k1y + k2y * t;
    const s = cbx < 0 && cay < 0 ? -1 : 1;
    return s * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby)) - a.round;
  }
  function sdTorus(p, a) { return len2(len2(p[0], p[1]) - a.R, p[2]) - a.r; }
  // A round bar from a to b whose radius goes from r1 to r2 (Inigo Quilez's round cone).
  function sdLimb(p, a) {
    const [ax, ay, az] = a.a, [bx, by, bz] = a.b;
    const bax = bx - ax, bay = by - ay, baz = bz - az;
    const l2 = bax * bax + bay * bay + baz * baz;
    const rr = a.r1 - a.r2;
    const a2 = l2 - rr * rr;
    if (l2 < 1e-12 || a2 <= 1e-12) return Math.min(len3(p[0] - ax, p[1] - ay, p[2] - az) - a.r1, len3(p[0] - bx, p[1] - by, p[2] - bz) - a.r2);
    const il2 = 1 / l2;
    const pax = p[0] - ax, pay = p[1] - ay, paz = p[2] - az;
    const y = pax * bax + pay * bay + paz * baz;
    const z = y - l2;
    const wx = pax * l2 - bax * y, wy = pay * l2 - bay * y, wz = paz * l2 - baz * y;
    const x2 = wx * wx + wy * wy + wz * wz;
    const y2 = y * y * l2, z2 = z * z * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - a.r2;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - a.r1;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - a.r1;
  }

  function eulerMatrix(rx, ry, rz) {
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(rx), Math.cos(rx), Math.sin(ry), Math.cos(ry), Math.sin(rz), Math.cos(rz)];
    // three.js 'XYZ' order: Rx * Ry * Rz.
    return [
      cy * cz, -cy * sz, sy,
      cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy,
      sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy,
    ];
  }

  const sculptKinds = new Set(['sphere', 'ellipsoid', 'box', 'roundedbox', 'capsule', 'cylinder', 'cone', 'torus', 'limb', 'strut', 'rod', 'beam']);
  const isSculptable = (type) => sculptKinds.has(String(type || '').toLowerCase());

  // A shape written like a part ({ type, radius, size, position, rotation, scale, color?, op?, blend? }) becomes a distance
  // function. `num` evaluates an expression or number (the viewer passes its parameter evaluator).
  function sculptShape(spec, num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)) {
    const n = (v, fallback) => (v === undefined || v === null ? fallback : num(v, fallback));
    const type = String(spec?.type || 'sphere').toLowerCase();
    const vec = (list, fallback) => (Array.isArray(list) ? [0, 1, 2].map((k) => n(list[k], fallback[k])) : fallback);
    const op = ['subtract', 'intersect'].includes(spec?.op) ? spec.op : 'union';
    const common = { op, blend: spec?.blend === undefined ? undefined : Math.max(0, n(spec.blend, 0)), rgb: spec?._rgb ?? null, type };
    if (type === 'limb' || type === 'strut' || type === 'rod' || type === 'beam') {
      const a = vec(spec.from, [0, 0, 0]), b = vec(spec.to, [0, 1, 0]);
      const r = Math.max(0.002, n(spec.radius, 0.05));
      const args = { a, b, r1: Math.max(0.002, n(spec.radiusFrom, r)), r2: Math.max(0.002, n(spec.radiusTo, r)) };
      const reach = Math.max(args.r1, args.r2);
      return { ...common, dist: (x, y, z) => sdLimb([x, y, z], args), centre: a.map((v, k) => (v + b[k]) / 2), box: a.map((v, k) => [Math.min(v, b[k]) - reach, Math.max(v, b[k]) + reach]), size: reach };
    }
    const scale = Array.isArray(spec.scale) ? vec(spec.scale, [1, 1, 1]).map((v) => Math.abs(v) || 1) : spec.scale !== undefined ? Array(3).fill(Math.abs(n(spec.scale, 1)) || 1) : [1, 1, 1];
    const position = vec(spec.position, [0, 0, 0]);
    const rotation = vec(spec.rotation, [0, 0, 0]).map((v) => (v * Math.PI) / 180);
    const m = eulerMatrix(rotation[0], rotation[1], rotation[2]);
    const round = Math.max(0, n(spec.round, 0));
    let args, local, extent;
    if (type === 'ellipsoid') {
      const radii = vec(spec.radii ?? spec.size, [0.5, 0.5, 0.5]).map((v) => Math.max(0.002, Math.abs(v)));
      args = { rx: radii[0], ry: radii[1], rz: radii[2] }; local = sdEllipsoid; extent = [args.rx, args.ry, args.rz];
    } else if (type === 'box' || type === 'roundedbox') {
      const size = vec(spec.size, [1, 1, 1]).map((v) => Math.max(0.004, Math.abs(v)));
      const r = Math.min(Math.min(...size) * 0.49, type === 'roundedbox' ? Math.max(0, n(spec.radius, 0.06)) : round);
      args = { hx: size[0] / 2 - r, hy: size[1] / 2 - r, hz: size[2] / 2 - r, round: r }; local = sdBox; extent = size.map((v) => v / 2);
    } else if (type === 'capsule') {
      const r = Math.max(0.002, n(spec.radius, 0.2)), length = Math.max(0, n(spec.length, 0.6));
      args = { r, h: length / 2 }; local = sdCapsule; extent = [r, r + length / 2, r];
    } else if (type === 'cylinder' || type === 'cone') {
      const height = Math.max(0.004, n(spec.height, 1));
      const r1 = type === 'cone' ? n(spec.radius, 0.5) : n(spec.radiusBottom ?? spec.radius, 0.5);
      const r2 = type === 'cone' ? 0 : n(spec.radiusTop ?? spec.radius, 0.5);
      const rounding = Math.min(round, height * 0.49, Math.max(r1, r2) * 0.99);
      args = { h: height / 2 - rounding, r1: Math.max(0, Math.abs(r1) - rounding), r2: Math.max(0, Math.abs(r2) - rounding), round: rounding };
      if (args.h < 0.001) args.h = 0.001;
      local = sdCappedCone; extent = [Math.max(r1, r2), height / 2, Math.max(r1, r2)];
    } else if (type === 'torus') {
      const R = Math.max(0.01, n(spec.radius, 0.5)), r = Math.max(0.002, n(spec.tube, 0.1));
      args = { R, r }; local = sdTorus; extent = [R + r, R + r, r];
    } else {
      const r = Math.max(0.002, n(spec.radius, 0.5));
      args = { r }; local = sdSphere; extent = [r, r, r];
    }
    const shrink = Math.min(...scale);
    const dist = (x, y, z) => {
      const dx = x - position[0], dy = y - position[1], dz = z - position[2];
      const p = [
        (m[0] * dx + m[3] * dy + m[6] * dz) / scale[0],
        (m[1] * dx + m[4] * dy + m[7] * dz) / scale[1],
        (m[2] * dx + m[5] * dy + m[8] * dz) / scale[2],
      ];
      return local(p, args) * shrink;
    };
    // The box around the rotated, scaled shape: every corner of its own box, moved into place.
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let corner = 0; corner < 8; corner++) {
      const c = [0, 1, 2].map((k) => (corner & (1 << k) ? 1 : -1) * extent[k] * scale[k]);
      for (let k = 0; k < 3; k++) {
        const w = position[k] + m[k * 3] * c[0] + m[k * 3 + 1] * c[1] + m[k * 3 + 2] * c[2];
        lo[k] = Math.min(lo[k], w); hi[k] = Math.max(hi[k], w);
      }
    }
    return { ...common, dist, centre: position, box: lo.map((v, k) => [v, hi[k]]), size: Math.min(...extent) * shrink };
  }

  // The same shape reflected across an axis (position, rotation and end points).
  function mirrored(spec, axis) {
    const k = { x: 0, y: 1, z: 2 }[axis];
    const flip = (list) => (Array.isArray(list) ? list.map((v, i) => (i === k ? (typeof v === 'number' ? -v : `-(${v})`) : v)) : list);
    const out = { ...spec, position: flip(spec.position), from: flip(spec.from), to: flip(spec.to) };
    if (Array.isArray(spec.rotation)) {
      // A reflection turns the other two axes' rotations around.
      out.rotation = spec.rotation.map((v, i) => (i === k ? v : (typeof v === 'number' ? -v : `-(${v})`)));
    }
    delete out.mirror;
    return out;
  }

  const smoothMin = (a, b, k) => {
    if (k <= 1e-9) return a < b ? [a, 0] : [b, 1];
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return [Math.min(a, b) - h * h * k * 0.25, a < b ? h * 0.5 : 1 - h * 0.5];
  };

  // The whole field: shapes folded in order. Returns the distance (and, on request, a blended colour).
  function sculptField(shapes, blend) {
    return (x, y, z) => {
      let d = 0, first = true;
      for (const s of shapes) {
        const ds = s.dist(x, y, z);
        if (first) { d = ds; first = false; continue; }
        const k = s.blend ?? blend;
        if (s.op === 'subtract') d = -smoothMin(-d, ds, k)[0];
        else if (s.op === 'intersect') d = -smoothMin(-d, -ds, k)[0];
        else d = smoothMin(d, ds, k)[0];
      }
      return d;
    };
  }

  function sculptColour(shapes, blend, x, y, z, out) {
    let wr = 0, wg = 0, wb = 0, total = 0;
    const soft = Math.max(0.004, blend * 0.5);
    for (const s of shapes) {
      if (s.op !== 'union' || !s.rgb) continue;
      const w = Math.exp(-Math.max(0, s.dist(x, y, z)) / soft);
      wr += s.rgb[0] * w; wg += s.rgb[1] * w; wb += s.rgb[2] * w; total += w;
    }
    if (total < 1e-12) { const c = shapes.find((s) => s.rgb)?.rgb ?? [1, 1, 1]; out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return; }
    out[0] = wr / total; out[1] = wg / total; out[2] = wb / total;
  }

  // Naive surface nets over a grid: one vertex per cell the surface crosses, quads between them. Smooth, watertight, and
  // each vertex is then pulled onto the real surface and shaded with the field's gradient.
  function surfaceNets(field, min, cells, step) {
    const [nx, ny, nz] = cells, gx = nx + 1, gy = ny + 1;
    const at = (i, j, k) => i + gx * (j + gy * k);
    const values = new Float32Array(gx * gy * (nz + 1));
    for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) values[at(i, j, k)] = field(min[0] + i * step, min[1] + j * step, min[2] + k * step);
    const cellId = new Int32Array(nx * ny * nz).fill(-1);
    const cell = (i, j, k) => i + nx * (j + ny * k);
    const positions = [];
    const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const v = new Float32Array(8);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let mask = 0;
      for (let c = 0; c < 8; c++) { v[c] = values[at(i + corner[c][0], j + corner[c][1], k + corner[c][2])]; if (v[c] < 0) mask |= 1 << c; }
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, count = 0;
      for (const [a, b] of edges) {
        if ((v[a] < 0) === (v[b] < 0)) continue;
        const t = v[a] / (v[a] - v[b]);
        sx += corner[a][0] + (corner[b][0] - corner[a][0]) * t;
        sy += corner[a][1] + (corner[b][1] - corner[a][1]) * t;
        sz += corner[a][2] + (corner[b][2] - corner[a][2]) * t;
        count++;
      }
      cellId[cell(i, j, k)] = positions.length / 3;
      positions.push(min[0] + (i + sx / count) * step, min[1] + (j + sy / count) * step, min[2] + (k + sz / count) * step);
    }
    const indices = [];
    for (let k = 1; k < nz; k++) for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
      const here = values[at(i, j, k)] < 0;
      for (let axis = 0; axis < 3; axis++) {
        const next = values[at(i + (axis === 0), j + (axis === 1), k + (axis === 2))] < 0;
        if (here === next) continue;
        const b = (axis + 1) % 3, c = (axis + 2) % 3;
        const o = [i, j, k];
        const pick = (db, dc) => { const q = [...o]; q[b] -= db; q[c] -= dc; return cellId[cell(q[0], q[1], q[2])]; };
        const quad = [pick(0, 0), pick(1, 0), pick(1, 1), pick(0, 1)];
        if (quad.some((q) => q < 0)) continue;
        if (!here) quad.reverse();
        indices.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
      }
    }
    return { positions: Float32Array.from(positions), indices };
  }

  // spec: { shapes: [part-like shapes], blend, resolution, mirror }. Returns { positions, normals, indices, colors|null }.
  function sculptMesh(spec, options = {}) {
    const num = options.num;
    let list = (Array.isArray(spec?.shapes) ? spec.shapes : []).filter((s) => s && typeof s === 'object').slice(0, 160);
    const axes = (value) => (Array.isArray(value) ? value : [value]).map((a) => String(a).toLowerCase()).filter((a) => ['x', 'y', 'z'].includes(a));
    // Mirrors first: every shape that asks (or the whole sculpt) gets its reflection, also across more than one axis.
    list = list.flatMap((s) => {
      let copies = [s];
      for (const axis of [...axes(s.mirror ?? []), ...axes(spec.mirror ?? [])]) copies = copies.flatMap((c) => [c, mirrored(c, axis)]);
      return copies;
    });
    const shapes = list.map((s) => sculptShape(s, num)).filter(Boolean);
    if (!shapes.length) return null;
    const sizes = shapes.filter((s) => s.op === 'union').map((s) => s.size).filter((v) => v > 0).sort((a, b) => a - b);
    const blend = Math.max(0, spec.blend === undefined ? (sizes[Math.floor(sizes.length / 2)] ?? 0.1) * 0.6 : (num ? num(spec.blend, 0.1) : Number(spec.blend) || 0));
    const field = sculptField(shapes, blend);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const s of shapes) if (s.op === 'union') for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], s.box[k][0]); hi[k] = Math.max(hi[k], s.box[k][1]); }
    if (!Number.isFinite(lo[0])) return null;
    const longest = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const resolution = clamp(Math.round(Number(spec.resolution) || 96), 24, 180);
    let step = longest / resolution;
    const margin = Math.max(blend * 0.6, step * 2) + step * 2;
    const min = lo.map((v) => v - margin), size = hi.map((v, k) => v + margin - min[k]);
    // A huge grid is coarsened: about 4 million cells at most.
    let cells = size.map((v) => Math.max(2, Math.ceil(v / step)));
    while (cells[0] * cells[1] * cells[2] > 4e6) { step *= 1.15; cells = size.map((v) => Math.max(2, Math.ceil(v / step))); }
    const net = surfaceNets(field, min, cells, step);
    if (!net.indices.length) return null;
    const count = net.positions.length / 3;
    const normals = new Float32Array(count * 3);
    const eps = step * 0.5;
    const colored = shapes.some((s) => s.rgb);
    const colors = colored ? new Float32Array(count * 3) : null;
    const rgb = [1, 1, 1];
    for (let i = 0; i < count; i++) {
      let x = net.positions[i * 3], y = net.positions[i * 3 + 1], z = net.positions[i * 3 + 2];
      const gradient = (px, py, pz) => [
        field(px + eps, py, pz) - field(px - eps, py, pz),
        field(px, py + eps, pz) - field(px, py - eps, pz),
        field(px, py, pz + eps) - field(px, py, pz - eps),
      ];
      // Two steps toward the surface along the gradient: removes the grid's faint terracing.
      for (let pass = 0; pass < 2; pass++) {
        const g = gradient(x, y, z), l = Math.hypot(g[0], g[1], g[2]) || 1;
        const d = field(x, y, z);
        const move = clamp(d, -step * 0.75, step * 0.75);
        x -= (g[0] / l) * move; y -= (g[1] / l) * move; z -= (g[2] / l) * move;
      }
      const g = gradient(x, y, z), l = Math.hypot(g[0], g[1], g[2]) || 1;
      net.positions[i * 3] = x; net.positions[i * 3 + 1] = y; net.positions[i * 3 + 2] = z;
      normals[i * 3] = g[0] / l; normals[i * 3 + 1] = g[1] / l; normals[i * 3 + 2] = g[2] / l;
      if (colors) { sculptColour(shapes, blend, x, y, z, rgb); colors.set(rgb, i * 3); }
    }
    // The quads were wound by the field's sign; if a mistake turned the skin inside out, turn it back.
    let volume = 0;
    const P = net.positions, I = net.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      volume += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
    }
    if (volume < 0) for (let t = 0; t < I.length; t += 3) { const s = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = s; }
    return { positions: net.positions, normals, indices: Uint32Array.from(I), colors, blend, cells };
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

  // ----- Instances -----
  // A scattered item can be drawn as instances when it is only still, solid meshes, none of them mirrored.
  function canInstance(item, moving = new Set()) {
    item.updateMatrixWorld(true);
    let ok = true, meshes = 0;
    item.traverse((o) => {
      if (moving.has(o) || !o.visible || o.userData.isFx || o.isInstancedMesh || o.isSkinnedMesh || o.isPoints || o.isLine || o.isSprite || o.isLight) ok = false;
      else if (o.isMesh) {
        meshes++;
        if (Array.isArray(o.material) || o.material?.isShaderMaterial || o.matrixWorld.determinant() * item.matrixWorld.determinant() <= 0) ok = false;
      }
    });
    return ok && meshes > 0;
  }

  // One InstancedMesh for every mesh of `item`, placed once for each of the `places` (objects holding a transform).
  function instances(THREE, item, places) {
    if (!places.length) return [];
    item.updateMatrixWorld(true);
    const toItem = item.matrixWorld.clone().invert();
    const made = [], matrix = new THREE.Matrix4();
    item.traverse((source) => {
      if (!source.isMesh) return;
      const local = toItem.clone().multiply(source.matrixWorld);
      const mesh = new THREE.InstancedMesh(source.geometry, source.material, places.length);
      places.forEach((place, i) => { place.updateMatrix(); mesh.setMatrixAt(i, matrix.multiplyMatrices(place.matrix, local)); });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.name = source.name;
      let owner = source;
      while (owner && !owner.userData.partId) owner = owner.parent;
      if (owner) mesh.userData.partId = owner.userData.partId;
      mesh.castShadow = source.castShadow;
      mesh.receiveShadow = source.receiveShadow;
      mesh.relaySource = source;
      made.push(mesh);
    });
    return made;
  }

  // Replaces instances by separate meshes, for exports and the photo renderer, which do not understand them.
  function expandInstances(THREE, root) {
    const found = [];
    root.traverse((o) => { if (o.isInstancedMesh) found.push(o); });
    for (const source of found) {
      const group = new THREE.Group();
      group.name = source.name;
      group.visible = source.visible;
      group.userData = { ...source.userData };
      source.updateMatrix();
      source.matrix.decompose(group.position, group.quaternion, group.scale);
      for (let i = 0; i < source.count; i++) {
        const mesh = new THREE.Mesh(source.geometry, source.material);
        source.getMatrixAt(i, mesh.matrix);
        mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
        mesh.castShadow = source.castShadow;
        mesh.receiveShadow = source.receiveShadow;
        group.add(mesh);
      }
      source.parent.add(group);
      source.parent.remove(source);
    }
    return root;
  }

  // The next screen frame; a hidden window draws none, so the wait is bounded.
  const nextFrame = () => new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 40);
    requestAnimationFrame(done);
  });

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
    const copy = expandInstances(THREE, root.clone(true));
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
      // Small tiles: one piece of work for the graphics card stays short, so the rest of the app can draw between them.
      let tiles = Math.min(10, Math.max(3, Math.ceil(Math.sqrt((width * height) / 100000))));
      tracer.tiles.set(tiles, tiles);
      const gl = renderer.getContext(), pixel = new Uint8Array(4);
      // Waits until the card has done what it was given.
      const settle = () => { renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); };
      tracer.setScene(scene, view);
      const began = performance.now();
      let started = 0;
      while (tracer.samples < samples) {
        if (signal?.aborted) throw new Error('The render was stopped.');
        // At most this much of each screen frame goes to the render; the rest stays for the window.
        const slice = performance.now();
        let longest = 0;
        do {
          const before = performance.now();
          tracer.renderSample();
          if (!tracer.isCompiling) settle();
          longest = Math.max(longest, performance.now() - before);
        } while (!tracer.isCompiling && tracer.samples < samples && performance.now() - slice < 8);
        if (!started && tracer.samples >= 1) started = performance.now();
        if (started && performance.now() - started > seconds * 1000) break;
        if (!started && performance.now() - began > 90000) throw new Error('This computer’s graphics could not start the photo render.');
        if (tracer.isCompiling) await new Promise((resolve) => setTimeout(resolve, 100));
        else await nextFrame();
        onProgress?.(Math.min(1, tracer.samples / samples));
        // A slower card needs smaller tiles still; they only change between whole samples.
        if (longest > 16 && tiles < 10 && tracer.samples % 1 < 0.001) { tiles++; tracer.tiles.set(tiles, tiles); }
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

  const api = { sculptMesh, sculptShape, isSculptable, scatterPoints, photoTriangleLimit, isFlat, isGround, sunFor, fitDistance, beforeToneMapping, resample, loftTriangles, loftGeometry, boxUv, combine, finishes, finishMaps, heightField, studioEquirect, photo, canInstance, instances, expandInstances };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.relayD3Craft = api;
})();
