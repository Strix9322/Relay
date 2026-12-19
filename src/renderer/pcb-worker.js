'use strict';
// PCB Design: the autorouter in a worker, so the window stays responsive while it routes.
importScripts('pcb-library.js', 'pcb-engine.js');
self.onmessage = (event) => {
  const { id, task, project, opts } = event.data ?? {};
  try {
    if (task !== 'autoroute') throw new Error('Unknown task.');
    for (const [name, fp] of Object.entries(project?.footprints ?? {})) self.relayPcbLib.define(name, fp);
    let last = 0;
    const result = self.relayPcbEngine.autorouteBest(project, { ...opts, onProgress: (n, total) => { if (Date.now() - last > 150) { last = Date.now(); self.postMessage({ id, progress: [n, total] }); } } });
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};
