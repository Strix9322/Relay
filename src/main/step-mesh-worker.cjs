'use strict';
// Turns one STEP file (a KiCad 3D model) into triangles in a worker thread, so the window never waits on it.
// The result is grouped by colour: { parts: [{ color: [r, g, b], position: [...], normal: [...], index: [...] }] }.
const { parentPort, workerData } = require('node:worker_threads');

const round = (v) => Math.round(v * 10000) / 10000;

async function convert(bytes) {
  const occt = await require('occt-import-js')();
  // Finer for small parts, coarser when a model would be too heavy for a board with many parts.
  for (const deflection of [0.002, 0.006, 0.02]) {
    const result = occt.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: deflection, angularDeflection: 0.5 });
    if (!result?.success || !result.meshes?.length) throw new Error('This STEP file could not be read.');
    let triangles = 0;
    for (const mesh of result.meshes) triangles += (mesh.index?.array?.length ?? 0) / 3;
    if (triangles > 60000 && deflection < 0.02) continue;
    const groups = new Map();
    for (const mesh of result.meshes) {
      const pos = mesh.attributes?.position?.array ?? [];
      const nor = mesh.attributes?.normal?.array ?? [];
      const idx = mesh.index?.array ?? [];
      const base = mesh.color ?? [0.62, 0.62, 0.64];
      // Faces can have their own colour (pins, plastic, metal shell of one connector).
      const faces = mesh.brep_faces?.length ? mesh.brep_faces : [{ first: 0, last: idx.length / 3 - 1, color: null }];
      for (const face of faces) {
        const color = (face.color ?? base).map((c) => Math.round(c * 1000) / 1000);
        const key = color.join(',');
        if (!groups.has(key)) groups.set(key, { color, position: [], normal: [], index: [], map: new Map() });
        const g = groups.get(key);
        for (let t = face.first; t <= face.last; t++) for (let k = 0; k < 3; k++) {
          const v = idx[t * 3 + k];
          let at = g.map.get(v);
          if (at === undefined) {
            at = g.position.length / 3;
            g.map.set(v, at);
            g.position.push(round(pos[v * 3]), round(pos[v * 3 + 1]), round(pos[v * 3 + 2]));
            g.normal.push(round(nor[v * 3] ?? 0), round(nor[v * 3 + 1] ?? 0), round(nor[v * 3 + 2] ?? 1));
          }
          g.index.push(at);
        }
      }
      // Vertex numbers are per mesh.
      for (const g of groups.values()) g.map = new Map();
    }
    return { parts: [...groups.values()].filter((g) => g.index.length).map(({ color, position, normal, index }) => ({ color, position, normal, index })) };
  }
  throw new Error('This STEP model is too detailed.');
}

convert(new Uint8Array(workerData)).then((mesh) => parentPort.postMessage({ mesh }), (error) => parentPort.postMessage({ error: String(error?.message ?? error) }));
