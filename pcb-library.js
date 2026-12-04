'use strict';
// PCB Design: the parts library. Footprints follow KiCad's names and IPC-7351 land patterns (millimetres, origin in the
// middle of the part, Y pointing down like KiCad). Each footprint also says how its 3D model looks and how its schematic
// symbol is drawn, so one name gives the pads, the silkscreen, the courtyard, the 3D body and the symbol.
// Names are parsed, so any size in a family works: PinHeader_1x07_P2.54mm_Vertical, QFN-40_6x6mm_P0.5mm, TSSOP-28 ...

(function (root) {
  const round = (value) => Math.round(value * 10000) / 10000;
  const smd = (num, x, y, w, h, shape = 'roundrect') => ({ num: String(num), x: round(x), y: round(y), w: round(w), h: round(h), shape, type: 'smd' });
  const tht = (num, x, y, w, h, drill, shape = 'circle') => ({ num: String(num), x: round(x), y: round(y), w: round(w), h: round(h), shape, type: 'thru', drill: round(drill) });
  const box = (w, h) => {
    const x = w / 2, y = h / 2;
    return [[-x, -y, x, -y], [x, -y, x, y], [x, y, -x, y], [-x, y, -x, -y]];
  };
  // Silkscreen: the body outline, kept clear of the pads, and a pin 1 mark.
  function finish(fp) {
    const xs = fp.pads.flatMap((pad) => [pad.x - pad.w / 2, pad.x + pad.w / 2]);
    const ys = fp.pads.flatMap((pad) => [pad.y - pad.h / 2, pad.y + pad.h / 2]);
    const bw = fp.body.w, bh = fp.body.h;
    const minX = Math.min(-bw / 2, ...xs), maxX = Math.max(bw / 2, ...xs);
    const minY = Math.min(-bh / 2, ...ys), maxY = Math.max(bh / 2, ...ys);
    fp.courtyard ??= { w: round(maxX - minX + 0.5), h: round(maxY - minY + 0.5), x: round((minX + maxX) / 2), y: round((minY + maxY) / 2) };
    fp.courtyard.x ??= 0; fp.courtyard.y ??= 0;
    if (!fp.silk) {
      const gap = 0.2;
      const lines = [];
      for (const [x1, y1, x2, y2] of box(bw + 0.24, bh + 0.24)) {
        // Cut each outline segment where it would cross a pad.
        const steps = 40;
        let start = null;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
          const blocked = fp.pads.some((pad) => Math.abs(x - pad.x) < pad.w / 2 + gap && Math.abs(y - pad.y) < pad.h / 2 + gap);
          if (!blocked && !start) start = [x, y];
          if ((blocked || i === steps) && start) {
            const end = blocked ? [x1 + (x2 - x1) * ((i - 1) / steps), y1 + (y2 - y1) * ((i - 1) / steps)] : [x, y];
            if (Math.hypot(end[0] - start[0], end[1] - start[1]) > 0.15) lines.push([round(start[0]), round(start[1]), round(end[0]), round(end[1])]);
            start = null;
          }
        }
      }
      fp.silk = lines;
    }
    const first = fp.pads.find((pad) => pad.num === '1' || pad.num === 'A1');
    if (first && fp.pads.length > 2 && fp.pin1 !== false) fp.pin1 = { x: round(first.x + (first.x < 0 ? -1 : first.x > 0 ? 1 : 0) * (first.w / 2 + 0.45)), y: round(first.y - (Math.abs(first.x) < 0.01 ? first.h / 2 + 0.45 : 0)) };
    else if (fp.pin1 !== false) fp.pin1 = null;
    fp.pinCount = new Set(fp.pads.map((pad) => pad.num)).size;
    return fp;
  }

  // ----- Families -----
  const chipSizes = {
    '0201': { pad: [0.46, 0.4], at: 0.32, body: [0.6, 0.3, 0.26] },
    '0402': { pad: [0.54, 0.64], at: 0.51, body: [1.0, 0.5, 0.35] },
    '0603': { pad: [0.8, 0.95], at: 0.825, body: [1.6, 0.8, 0.45] },
    '0805': { pad: [1.025, 1.4], at: 0.9125, body: [2.0, 1.25, 0.5] },
    '1206': { pad: [1.125, 1.75], at: 1.4625, body: [3.2, 1.6, 0.55] },
    '1210': { pad: [1.125, 2.65], at: 1.4625, body: [3.2, 2.5, 0.55] },
    '1812': { pad: [1.25, 3.3], at: 2.05, body: [4.5, 3.2, 0.6] },
    '2010': { pad: [1.25, 2.65], at: 2.4, body: [5.0, 2.5, 0.6] },
    '2512': { pad: [1.525, 3.35], at: 2.9, body: [6.3, 3.2, 0.6] },
  };
  function chip(prefix, size) {
    const spec = chipSizes[size];
    const kind = prefix === 'LED' ? 'led-chip' : prefix === 'C' ? 'cap-chip' : prefix === 'L' ? 'ind-chip' : prefix === 'F' ? 'fuse-chip' : 'res-chip';
    return finish({ pads: [smd(1, -spec.at, 0, spec.pad[0], spec.pad[1]), smd(2, spec.at, 0, spec.pad[0], spec.pad[1])],
      body: { w: spec.body[0], h: spec.body[1], height: spec.body[2], kind }, polarized: prefix === 'LED' });
  }
  const sodSizes = {
    'SOD-123': { pad: [0.91, 1.22], at: 1.635, body: [2.7, 1.6, 1.1] },
    'SOD-323': { pad: [0.6, 0.45], at: 1.15, body: [1.7, 1.25, 0.9] },
    'SOD-523': { pad: [0.6, 0.7], at: 0.7, body: [1.2, 0.8, 0.6] },
    'SMA': { pad: [2.5, 1.7], at: 2.0, body: [4.3, 2.6, 2.1] },
    'SMB': { pad: [2.5, 2.3], at: 2.15, body: [4.3, 3.6, 2.2] },
    'SMC': { pad: [3.4, 3.3], at: 3.4, body: [6.9, 5.9, 2.2] },
  };
  function sod(name) {
    const spec = sodSizes[name];
    return finish({ pads: [smd(1, -spec.at, 0, spec.pad[0], spec.pad[1]), smd(2, spec.at, 0, spec.pad[0], spec.pad[1])],
      body: { w: spec.body[0], h: spec.body[1], height: spec.body[2], kind: 'diode' }, polarized: true });
  }
  // Two rows of gull-wing leads: SOIC, SSOP, TSSOP, MSOP. Pins go down the left side and up the right side.
  function dualRow(n, pitch, padCenter, padW, padH, bodyW, bodyL, height, kind = 'ic-gull') {
    const per = n / 2, pads = [];
    for (let i = 0; i < per; i++) pads.push(smd(i + 1, -padCenter, (i - (per - 1) / 2) * pitch, padW, padH));
    for (let i = 0; i < per; i++) pads.push(smd(per + i + 1, padCenter, ((per - 1) / 2 - i) * pitch, padW, padH));
    return finish({ pads, body: { w: bodyW, h: bodyL, height, kind } });
  }
  // Four sides of pads: QFN, DFN (two sides), LQFP, TQFP. Pin 1 at the top of the left side, counter-clockwise.
  function quad(n, sizeX, sizeY, pitch, kind, exposed = false) {
    const per = n / 4, pads = [];
    const lead = kind === 'qfn';
    const padLen = lead ? 0.875 : 1.475;
    const padWid = Math.min(pitch * (lead ? 0.5 : 0.6), pitch - 0.2);
    const cx = lead ? sizeX / 2 - 0.0625 : (sizeX + 2) / 2 - 0.3375;
    const cy = lead ? sizeY / 2 - 0.0625 : (sizeY + 2) / 2 - 0.3375;
    let num = 1;
    for (let i = 0; i < per; i++) pads.push(smd(num++, -cx, (i - (per - 1) / 2) * pitch, padLen, padWid));
    for (let i = 0; i < per; i++) pads.push(smd(num++, (i - (per - 1) / 2) * pitch, cy, padWid, padLen));
    for (let i = 0; i < per; i++) pads.push(smd(num++, cx, ((per - 1) / 2 - i) * pitch, padLen, padWid));
    for (let i = 0; i < per; i++) pads.push(smd(num++, ((per - 1) / 2 - i) * pitch, -cy, padWid, padLen));
    if (exposed) pads.push(smd(n + 1, 0, 0, round(sizeX - 1.55), round(sizeY - 1.55), 'rect'));
    return finish({ pads, body: { w: sizeX, h: sizeY, height: lead ? 0.9 : 1.6, kind: lead ? 'qfn' : 'ic-quad' } });
  }
  function dip(n, rowSpacing = 7.62) {
    const per = n / 2, pads = [];
    for (let i = 0; i < per; i++) pads.push(tht(i + 1, -rowSpacing / 2, (i - (per - 1) / 2) * 2.54, 1.6, 1.6, 0.8, i === 0 ? 'rect' : 'oval'));
    for (let i = 0; i < per; i++) pads.push(tht(per + i + 1, rowSpacing / 2, ((per - 1) / 2 - i) * 2.54, 1.6, 1.6, 0.8, 'oval'));
    return finish({ pads, body: { w: rowSpacing - 1.27, h: per * 2.54 + 0.2, height: 3.3, kind: 'dip' } });
  }
  function header(rows, cols, pitch, kind) {
    const pads = [];
    const pad = pitch >= 2.5 ? 1.7 : pitch >= 2 ? 1.35 : 1.0;
    const drill = pitch >= 2.5 ? 1.0 : pitch >= 2 ? 0.8 : 0.65;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const num = cols === 1 ? r + 1 : r * cols + c + 1;
        pads.push(tht(num, (c - (cols - 1) / 2) * pitch, (r - (rows - 1) / 2) * pitch, pad, pad, drill, num === 1 ? 'rect' : 'oval'));
      }
    }
    return finish({ pads, body: { w: cols * pitch, h: rows * pitch, height: kind === 'socket' ? 8.5 : 2.5, pinHeight: kind === 'socket' ? 0 : 6, pitch, kind } });
  }
  // JST PH / XH and screw terminals: one row across, pin 1 on the left.
  function inline(n, pitch, padW, padH, drill, bodyW, bodyH, height, kind, bodyY = 0) {
    const pads = [];
    for (let i = 0; i < n; i++) pads.push(tht(i + 1, (i - (n - 1) / 2) * pitch, 0, padW, padH, drill, i === 0 ? 'rect' : 'oval'));
    return finish({ pads, body: { w: bodyW, h: bodyH, height, kind, y: bodyY } });
  }

  // ----- Fixed parts -----
  const fixed = {
    'SOT-23': () => finish({ pads: [smd(1, -1.1375, -0.95, 1.325, 0.6), smd(2, -1.1375, 0.95, 1.325, 0.6), smd(3, 1.1375, 0, 1.325, 0.6)], body: { w: 1.3, h: 2.9, height: 1.0, kind: 'sot' } }),
    'SOT-23-5': () => finish({ pads: [smd(1, -1.1375, -0.95, 1.325, 0.6), smd(2, -1.1375, 0, 1.325, 0.6), smd(3, -1.1375, 0.95, 1.325, 0.6), smd(4, 1.1375, 0.95, 1.325, 0.6), smd(5, 1.1375, -0.95, 1.325, 0.6)], body: { w: 1.6, h: 2.9, height: 1.1, kind: 'sot' } }),
    'SOT-23-6': () => finish({ pads: [smd(1, -1.1375, -0.95, 1.325, 0.6), smd(2, -1.1375, 0, 1.325, 0.6), smd(3, -1.1375, 0.95, 1.325, 0.6), smd(4, 1.1375, 0.95, 1.325, 0.6), smd(5, 1.1375, 0, 1.325, 0.6), smd(6, 1.1375, -0.95, 1.325, 0.6)], body: { w: 1.6, h: 2.9, height: 1.1, kind: 'sot' } }),
    'SOT-323': () => finish({ pads: [smd(1, -0.95, -0.65, 0.9, 0.4), smd(2, -0.95, 0.65, 0.9, 0.4), smd(3, 0.95, 0, 0.9, 0.4)], body: { w: 1.25, h: 2.0, height: 0.9, kind: 'sot' } }),
    'SOT-223-3_TabPin2': () => finish({ pads: [smd(1, -2.3, 3.15, 0.95, 2.0, 'rect'), smd(2, 0, 3.15, 0.95, 2.0, 'rect'), smd(3, 2.3, 3.15, 0.95, 2.0, 'rect'), smd(2, 0, -3.15, 3.25, 2.0, 'rect')], body: { w: 6.5, h: 3.5, height: 1.7, kind: 'sot223' } }),
    'SOT-89-3': () => finish({ pads: [smd(1, -1.5, 1.95, 0.6, 1.2, 'rect'), smd(2, 0, 1.95, 0.6, 1.2, 'rect'), smd(3, 1.5, 1.95, 0.6, 1.2, 'rect'), smd(2, 0, -0.4, 1.8, 2.8, 'rect')], body: { w: 4.5, h: 2.5, height: 1.5, kind: 'sot223' } }),
    'TO-252-2': () => finish({ pads: [smd(1, -2.28, 3.9, 1.0, 2.2, 'rect'), smd(3, 2.28, 3.9, 1.0, 2.2, 'rect'), smd(2, 0, -2.2, 5.8, 5.6, 'rect')], body: { w: 6.6, h: 6.1, height: 2.3, kind: 'sot223' } }),
    'TO-220-3_Vertical': () => finish({ pads: [tht(1, -2.54, 0, 1.905, 2.0, 1.1, 'rect'), tht(2, 0, 0, 1.905, 2.0, 1.1, 'oval'), tht(3, 2.54, 0, 1.905, 2.0, 1.1, 'oval')], body: { w: 10.0, h: 4.6, height: 15.6, kind: 'to220', y: -0.5 } }),
    'TO-92_Inline': () => finish({ pads: [tht(1, -1.27, 0, 1.05, 1.5, 0.75, 'rect'), tht(2, 0, 0, 1.05, 1.5, 0.75, 'oval'), tht(3, 1.27, 0, 1.05, 1.5, 0.75, 'oval')], body: { w: 4.8, h: 3.8, height: 4.9, kind: 'to92', y: -0.4 } }),
    'MSOP-8_3x3mm_P0.65mm': () => dualRow(8, 0.65, 2.2, 1.45, 0.42, 3.0, 3.0, 1.1),
    'MSOP-10_3x3mm_P0.5mm': () => dualRow(10, 0.5, 2.2, 1.45, 0.3, 3.0, 3.0, 1.1),
    'Crystal_SMD_3225-4Pin_3.2x2.5mm': () => finish({ pads: [smd(1, -1.1, 0.8, 1.4, 1.15, 'rect'), smd(2, 1.1, 0.8, 1.4, 1.15, 'rect'), smd(3, 1.1, -0.8, 1.4, 1.15, 'rect'), smd(4, -1.1, -0.8, 1.4, 1.15, 'rect')], body: { w: 3.2, h: 2.5, height: 0.8, kind: 'crystal-smd' } }),
    'Crystal_SMD_2016-4Pin_2.0x1.6mm': () => finish({ pads: [smd(1, -0.7, 0.55, 0.9, 0.8, 'rect'), smd(2, 0.7, 0.55, 0.9, 0.8, 'rect'), smd(3, 0.7, -0.55, 0.9, 0.8, 'rect'), smd(4, -0.7, -0.55, 0.9, 0.8, 'rect')], body: { w: 2.0, h: 1.6, height: 0.6, kind: 'crystal-smd' } }),
    'Crystal_HC49-U_Vertical': () => finish({ pads: [tht(1, -2.44, 0, 1.5, 1.5, 0.8), tht(2, 2.44, 0, 1.5, 1.5, 0.8)], body: { w: 11.0, h: 4.65, height: 13.5, kind: 'hc49' } }),
    'CP_Elec_4x5.4': () => finish({ pads: [smd(1, -1.8, 0, 2.6, 1.6), smd(2, 1.8, 0, 2.6, 1.6)], body: { w: 4.3, h: 4.3, height: 5.4, d: 4, kind: 'elec-smd' }, polarized: true }),
    'CP_Elec_6.3x5.4': () => finish({ pads: [smd(1, -2.7, 0, 3.3, 1.6), smd(2, 2.7, 0, 3.3, 1.6)], body: { w: 6.6, h: 6.6, height: 5.4, d: 6.3, kind: 'elec-smd' }, polarized: true }),
    'CP_Elec_8x10': () => finish({ pads: [smd(1, -3.2, 0, 4.0, 2.0), smd(2, 3.2, 0, 4.0, 2.0)], body: { w: 8.3, h: 8.3, height: 10, d: 8, kind: 'elec-smd' }, polarized: true }),
    'CP_Radial_D5.0mm_P2.00mm': () => finish({ pads: [tht(1, -1.0, 0, 1.6, 1.6, 0.8, 'rect'), tht(2, 1.0, 0, 1.6, 1.6, 0.8)], body: { w: 5, h: 5, height: 11, d: 5, kind: 'elec-radial' }, polarized: true }),
    'CP_Radial_D6.3mm_P2.50mm': () => finish({ pads: [tht(1, -1.25, 0, 1.6, 1.6, 0.8, 'rect'), tht(2, 1.25, 0, 1.6, 1.6, 0.8)], body: { w: 6.3, h: 6.3, height: 11, d: 6.3, kind: 'elec-radial' }, polarized: true }),
    'CP_Radial_D8.0mm_P3.50mm': () => finish({ pads: [tht(1, -1.75, 0, 2.0, 2.0, 1.0, 'rect'), tht(2, 1.75, 0, 2.0, 2.0, 1.0)], body: { w: 8, h: 8, height: 12, d: 8, kind: 'elec-radial' }, polarized: true }),
    'CP_Radial_D10.0mm_P5.00mm': () => finish({ pads: [tht(1, -2.5, 0, 2.0, 2.0, 1.0, 'rect'), tht(2, 2.5, 0, 2.0, 2.0, 1.0)], body: { w: 10, h: 10, height: 16, d: 10, kind: 'elec-radial' }, polarized: true }),
    'C_Disc_D5.0mm_W2.5mm_P5.00mm': () => finish({ pads: [tht(1, -2.5, 0, 1.6, 1.6, 0.8), tht(2, 2.5, 0, 1.6, 1.6, 0.8)], body: { w: 5, h: 2.5, height: 5.5, kind: 'disc' } }),
    'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal': () => finish({ pads: [tht(1, -5.08, 0, 1.6, 1.6, 0.8, 'rect'), tht(2, 5.08, 0, 1.6, 1.6, 0.8)], body: { w: 6.3, h: 2.5, height: 2.5, d: 2.5, kind: 'axial-res', span: 10.16 } }),
    'D_DO-41_SOD81_P10.16mm_Horizontal': () => finish({ pads: [tht(1, -5.08, 0, 2.2, 2.2, 1.1, 'rect'), tht(2, 5.08, 0, 2.2, 2.2, 1.1)], body: { w: 5.2, h: 2.7, height: 2.7, d: 2.7, kind: 'axial-diode', span: 10.16 }, polarized: true }),
    'LED_D3.0mm': () => finish({ pads: [tht(1, -1.27, 0, 1.8, 1.8, 0.9, 'rect'), tht(2, 1.27, 0, 1.8, 1.8, 0.9)], body: { w: 3, h: 3, height: 5.3, d: 3, kind: 'led-tht' }, polarized: true }),
    'LED_D5.0mm': () => finish({ pads: [tht(1, -1.27, 0, 1.8, 1.8, 0.9, 'rect'), tht(2, 1.27, 0, 1.8, 1.8, 0.9)], body: { w: 5, h: 5, height: 8.6, d: 5, kind: 'led-tht' }, polarized: true }),
    'L_Shielded_4x4mm': () => finish({ pads: [smd(1, -1.45, 0, 1.2, 3.6), smd(2, 1.45, 0, 1.2, 3.6)], body: { w: 4, h: 4, height: 1.8, kind: 'inductor' } }),
    'L_Shielded_6x6mm': () => finish({ pads: [smd(1, -2.2, 0, 1.6, 5.4), smd(2, 2.2, 0, 1.6, 5.4)], body: { w: 6, h: 6, height: 3, kind: 'inductor' } }),
    'L_Shielded_10x10mm': () => finish({ pads: [smd(1, -4.0, 0, 2.2, 3.0), smd(2, 4.0, 0, 2.2, 3.0)], body: { w: 10, h: 10, height: 4.5, kind: 'inductor' } }),
    'SW_Push_1P1T_NO_6x6mm_H9.5mm': () => finish({ pads: [tht(1, -3.25, -2.25, 2.0, 2.0, 1.1), tht(1, 3.25, -2.25, 2.0, 2.0, 1.1), tht(2, -3.25, 2.25, 2.0, 2.0, 1.1), tht(2, 3.25, 2.25, 2.0, 2.0, 1.1)], body: { w: 6, h: 6, height: 3.5, cap: 9.5, kind: 'button' } }),
    'SW_Push_SMD_5.2x5.2mm': () => finish({ pads: [smd(1, -3.1, -1.85, 1.4, 1.0, 'rect'), smd(1, 3.1, -1.85, 1.4, 1.0, 'rect'), smd(2, -3.1, 1.85, 1.4, 1.0, 'rect'), smd(2, 3.1, 1.85, 1.4, 1.0, 'rect')], body: { w: 5.2, h: 5.2, height: 1.5, cap: 2.5, kind: 'button' } }),
    'SW_Slide_SPDT_SMD': () => finish({ pads: [smd(1, -2.25, 1.75, 0.7, 1.5, 'rect'), smd(2, 0.75, 1.75, 0.7, 1.5, 'rect'), smd(3, 2.25, 1.75, 0.7, 1.5, 'rect'), smd('S', -3.65, -0.1, 1.0, 0.8, 'rect'), smd('S', 3.65, -0.1, 1.0, 0.8, 'rect')], body: { w: 6.7, h: 2.6, height: 1.4, kind: 'slide' } }),
    'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal': () => {
      const row = [['A1', -3.2, 0.6], ['A4', -2.4, 0.6], ['B8', -1.75, 0.3], ['A5', -1.25, 0.3], ['B7', -0.75, 0.3], ['A6', -0.25, 0.3], ['A7', 0.25, 0.3], ['B6', 0.75, 0.3], ['A8', 1.25, 0.3], ['B5', 1.75, 0.3], ['B4', 2.4, 0.6], ['B1', 3.2, 0.6]];
      const pads = row.map(([num, x, w]) => smd(num, x, -4.045, w, 1.45, 'rect'));
      pads.push(tht('S1', -4.32, -3.13, 1.0, 2.1, 0.65, 'oval'), tht('S1', 4.32, -3.13, 1.0, 2.1, 0.65, 'oval'), tht('S1', -4.32, 1.05, 1.0, 1.6, 0.65, 'oval'), tht('S1', 4.32, 1.05, 1.0, 1.6, 0.65, 'oval'));
      return finish({ pads, body: { w: 8.94, h: 7.3, height: 3.2, kind: 'usb-c', y: -0.4 }, edge: 'top' });
    },
    'USB_Micro-B_Molex-105017-0001': () => {
      const pads = [1, 2, 3, 4, 5].map((n, i) => smd(n, (i - 2) * 0.65, -2.675, 0.4, 1.35, 'rect'));
      pads.push(smd('6', -2.9, 0.0, 1.9, 1.9, 'rect'), smd('6', 2.9, 0.0, 1.9, 1.9, 'rect'), tht('6', -2.5, -2.3, 1.2, 1.2, 0.55), tht('6', 2.5, -2.3, 1.2, 1.2, 0.55));
      return finish({ pads, body: { w: 7.5, h: 5.0, height: 2.6, kind: 'usb-micro', y: -0.5 }, edge: 'top' });
    },
    'BarrelJack_Horizontal': () => finish({ pads: [tht(1, 0, 0, 3.5, 3.5, 1.6, 'rect'), tht(2, -6.0, 0, 3.0, 3.0, 1.6), tht(3, -3.0, 4.7, 3.0, 3.0, 1.6)], body: { w: 14.4, h: 9.0, height: 11, kind: 'barrel', x: -6.6 }, edge: 'left' }),
    'ESP32-WROOM-32': () => {
      const pads = [];
      for (let i = 0; i < 14; i++) pads.push(smd(i + 1, -8.75, -5.26 + i * 1.27, 1.5, 0.9));
      for (let i = 0; i < 10; i++) pads.push(smd(15 + i, -5.715 + i * 1.27, 12.5, 0.9, 1.5));
      for (let i = 0; i < 14; i++) pads.push(smd(25 + i, 8.75, 11.25 - i * 1.27, 1.5, 0.9));
      pads.push(smd(39, -1.0, 2.0, 5.0, 5.0, 'rect'));
      return finish({ pads, body: { w: 18, h: 25.5, height: 3.1, kind: 'module', y: 0 }, keepout: { x: -9, y: -12.75, w: 18, h: 6.5 }, edge: 'top' });
    },
    'ESP32-S3-WROOM-1': () => {
      const pads = [];
      for (let i = 0; i < 14; i++) pads.push(smd(i + 1, -8.75, -4.06 + i * 1.27, 1.5, 0.9));
      for (let i = 0; i < 12; i++) pads.push(smd(15 + i, -6.985 + i * 1.27, 12.5, 0.9, 1.5));
      for (let i = 0; i < 14; i++) pads.push(smd(27 + i, 8.75, 12.45 - 1.27 - i * 1.27, 1.5, 0.9));
      pads.push(smd(41, -1.5, 2.46, 3.9, 3.9, 'rect'));
      return finish({ pads, body: { w: 18, h: 25.5, height: 3.1, kind: 'module' }, keepout: { x: -9, y: -12.75, w: 18, h: 6.5 }, edge: 'top' });
    },
    'MountingHole_2.2mm_M2_Pad': () => finish({ pads: [tht(1, 0, 0, 4.4, 4.4, 2.2)], body: { w: 4.4, h: 4.4, height: 0, kind: 'hole' }, silk: [], pin1: false }),
    'MountingHole_3.2mm_M3_Pad': () => finish({ pads: [tht(1, 0, 0, 6.4, 6.4, 3.2)], body: { w: 6.4, h: 6.4, height: 0, kind: 'hole' }, silk: [], pin1: false }),
    'MountingHole_3.2mm_M3': () => finish({ pads: [{ num: '', x: 0, y: 0, w: 3.2, h: 3.2, shape: 'circle', type: 'npth', drill: 3.2 }], body: { w: 6.4, h: 6.4, height: 0, kind: 'hole' }, silk: [], pin1: false }),
    'Fiducial_1mm_Mask2mm': () => finish({ pads: [smd(1, 0, 0, 1, 1, 'circle')], body: { w: 2, h: 2, height: 0, kind: 'none' }, silk: [], pin1: false }),
    'TestPoint_Pad_D1.0mm': () => finish({ pads: [smd(1, 0, 0, 1, 1, 'circle')], body: { w: 1.4, h: 1.4, height: 0, kind: 'none' }, silk: [], pin1: false }),
    'TestPoint_Pad_D1.5mm': () => finish({ pads: [smd(1, 0, 0, 1.5, 1.5, 'circle')], body: { w: 1.9, h: 1.9, height: 0, kind: 'none' }, silk: [], pin1: false }),
    'BatteryHolder_Keystone_3034_1x20mm': () => finish({ pads: [smd(1, -14.3, 0, 2.5, 5.1, 'rect'), smd(1, 14.3, 0, 2.5, 5.1, 'rect'), smd(2, 0, 0, 9.0, 9.0, 'circle')], body: { w: 25.0, h: 21.0, height: 4.2, d: 20, kind: 'coin' }, polarized: true }),
    'Buzzer_12x9.5RM7.6': () => finish({ pads: [tht(1, -3.8, 0, 2.0, 2.0, 1.0, 'rect'), tht(2, 3.8, 0, 2.0, 2.0, 1.0)], body: { w: 12, h: 12, height: 9.5, d: 12, kind: 'buzzer' }, polarized: true }),
    'Relay_SPDT_SRD-05VDC': () => finish({ pads: [tht(1, -6.0, -6.0, 2.5, 2.5, 1.3, 'rect'), tht(2, -6.0, 6.0, 2.5, 2.5, 1.3), tht(3, 6.2, 6.0, 2.5, 2.5, 1.3), tht(4, 8.2, 0, 2.5, 2.5, 1.3), tht(5, 6.2, -6.0, 2.5, 2.5, 1.3)], body: { w: 19, h: 15.5, height: 15.3, kind: 'relay', x: 1.1 } }),
    'OLED_SSD1306_0.96in_4Pin': () => finish({ pads: [1, 2, 3, 4].map((n, i) => tht(n, (i - 1.5) * 2.54, -11.0, 1.7, 1.7, 1.0, n === 1 ? 'rect' : 'oval')), body: { w: 27.3, h: 27.8, height: 4, kind: 'display' } }),
  };

  // ----- Name parsing: a family name with its numbers -----
  const parsers = [
    [/^(R|C|L|LED|F|Fuse)_(\d{4})(?:_\d{4}Metric)?$/i, (m) => chip(m[1].toUpperCase().replace('FUSE', 'F'), m[2])],
    [/^D_(SOD-123|SOD-323|SOD-523|SMA|SMB|SMC)$/i, (m) => sod(m[1].toUpperCase())],
    [/^SOIC-(\d+)(W?)_[\d.]+x([\d.]+)mm_P1\.27mm$/i, (m) => (m[2] ? dualRow(+m[1], 1.27, 4.65, 2.0, 0.6, 7.5, +m[3], 2.4) : dualRow(+m[1], 1.27, 2.475, 1.95, 0.6, 3.9, +m[3], 1.6))],
    [/^SOIC-(\d+)$/i, (m) => dualRow(+m[1], 1.27, 2.475, 1.95, 0.6, 3.9, (+m[1] / 2) * 1.27 - 0.2, 1.6)],
    [/^TSSOP-(\d+)(?:_4\.4x([\d.]+)mm_P0\.65mm)?$/i, (m) => dualRow(+m[1], 0.65, 2.8625, 1.475, 0.4, 4.4, m[2] ? +m[2] : (+m[1] / 2) * 0.65 + 0.1, 1.1)],
    [/^SSOP-(\d+)(?:_5\.3x([\d.]+)mm_P0\.65mm)?$/i, (m) => dualRow(+m[1], 0.65, 3.6, 1.75, 0.45, 5.3, m[2] ? +m[2] : (+m[1] / 2) * 0.65 + 0.4, 1.8)],
    [/^MSOP-(\d+)(?:_3x3mm_P([\d.]+)mm)?$/i, (m) => dualRow(+m[1], m[2] ? +m[2] : (+m[1] > 8 ? 0.5 : 0.65), 2.2, 1.45, +m[1] > 8 ? 0.3 : 0.42, 3.0, 3.0, 1.1)],
    [/^(?:V)?QFN-(\d+)-?1?EP?_([\d.]+)x([\d.]+)mm_P([\d.]+)mm(?:_EP[\d.x]+mm)?$/i, (m) => quad(+m[1], +m[2], +m[3], +m[4], 'qfn', true)],
    [/^(?:V)?QFN-(\d+)_([\d.]+)x([\d.]+)mm_P([\d.]+)mm(_EP)?/i, (m) => quad(+m[1], +m[2], +m[3], +m[4], 'qfn', true)],
    [/^DFN-(\d+)_([\d.]+)x([\d.]+)mm_P([\d.]+)mm/i, (m) => dfn(+m[1], +m[2], +m[3], +m[4])],
    [/^[LT]QFP-(\d+)_([\d.]+)x([\d.]+)mm_P([\d.]+)mm$/i, (m) => quad(+m[1], +m[2], +m[3], +m[4], 'qfp')],
    [/^DIP-(\d+)(?:_W([\d.]+)mm)?$/i, (m) => dip(+m[1], m[2] ? +m[2] : 7.62)],
    [/^PinHeader_(\d+)x(\d+)_P([\d.]+)mm(?:_(?:Vertical|Horizontal))?$/i, (m) => (+m[1] <= 2 && +m[2] > 2 ? header(+m[2], +m[1], +m[3], 'header') : header(+m[1] === 1 ? +m[2] : +m[2], +m[1], +m[3], 'header'))],
    [/^PinSocket_(\d+)x(\d+)_P([\d.]+)mm(?:_(?:Vertical|Horizontal))?$/i, (m) => header(+m[2], +m[1], +m[3], 'socket')],
    [/^JST_PH_(?:B|S)(\d+)B-PH-K(?:_1x\d+_P2\.00mm_Vertical)?$/i, (m) => inline(+m[1], 2.0, 1.2, 1.75, 0.75, (+m[1] - 1) * 2 + 3.9, 4.5, 6.0, 'jst', 1.15)],
    [/^JST_PH_1x(\d+)$/i, (m) => inline(+m[1], 2.0, 1.2, 1.75, 0.75, (+m[1] - 1) * 2 + 3.9, 4.5, 6.0, 'jst', 1.15)],
    [/^JST_XH_(?:B)(\d+)B-XH-A(?:_1x\d+_P2\.50mm_Vertical)?$/i, (m) => inline(+m[1], 2.5, 1.7, 2.0, 0.95, (+m[1] - 1) * 2.5 + 4.9, 5.75, 7.0, 'jst', 1.1)],
    [/^JST_XH_1x(\d+)$/i, (m) => inline(+m[1], 2.5, 1.7, 2.0, 0.95, (+m[1] - 1) * 2.5 + 4.9, 5.75, 7.0, 'jst', 1.1)],
    [/^JST_SH_1x(\d+)$/i, (m) => jstSh(+m[1])],
    [/^TerminalBlock_1x(\d+)_P5\.08mm$/i, (m) => inline(+m[1], 5.08, 2.6, 2.6, 1.3, +m[1] * 5.08, 9.8, 10, 'terminal', -1.5)],
    [/^TerminalBlock_1x(\d+)_P3\.50mm$/i, (m) => inline(+m[1], 3.5, 2.0, 2.0, 1.1, +m[1] * 3.5, 7.0, 8.5, 'terminal', -1.0)],
  ];
  function dfn(n, sx, sy, pitch) {
    const per = n / 2, pads = [];
    for (let i = 0; i < per; i++) pads.push(smd(i + 1, -(sx / 2 - 0.05), (i - (per - 1) / 2) * pitch, 0.7, pitch * 0.5));
    for (let i = 0; i < per; i++) pads.push(smd(per + i + 1, sx / 2 - 0.05, ((per - 1) / 2 - i) * pitch, 0.7, pitch * 0.5));
    pads.push(smd(n + 1, 0, 0, round(sx - 1.3), round(sy - 0.6), 'rect'));
    return finish({ pads, body: { w: sx, h: sy, height: 0.8, kind: 'qfn' } });
  }
  function jstSh(n) {
    const pads = [];
    for (let i = 0; i < n; i++) pads.push(smd(i + 1, (i - (n - 1) / 2) * 1.0, -1.6, 0.6, 1.55, 'rect'));
    pads.push(smd('MP', -((n - 1) / 2 + 1.3), 1.3, 1.2, 1.8, 'rect'), smd('MP', (n - 1) / 2 + 1.3, 1.3, 1.2, 1.8, 'rect'));
    return finish({ pads, body: { w: n + 3, h: 4.25, height: 2.9, kind: 'jst', y: 0.6 }, edge: 'top' });
  }

  // Aliases the AI (or a person) is likely to write.
  const aliases = {
    'SOT23': 'SOT-23', 'SOT23-5': 'SOT-23-5', 'SOT23-6': 'SOT-23-6', 'SOT223': 'SOT-223-3_TabPin2', 'SOT-223': 'SOT-223-3_TabPin2', 'DPAK': 'TO-252-2', 'TO-220': 'TO-220-3_Vertical', 'TO-92': 'TO-92_Inline',
    'USB-C': 'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal', 'USB_C': 'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal', 'USB_C_Receptacle': 'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal',
    'Micro-USB': 'USB_Micro-B_Molex-105017-0001', 'USB_Micro-B': 'USB_Micro-B_Molex-105017-0001', 'ESP32': 'ESP32-WROOM-32', 'ESP32-S3': 'ESP32-S3-WROOM-1',
    'MountingHole_M3': 'MountingHole_3.2mm_M3_Pad', 'M3': 'MountingHole_3.2mm_M3_Pad', 'MountingHole_M2': 'MountingHole_2.2mm_M2_Pad', 'Crystal_3225': 'Crystal_SMD_3225-4Pin_3.2x2.5mm', 'HC49': 'Crystal_HC49-U_Vertical',
    'Tactile_6x6': 'SW_Push_1P1T_NO_6x6mm_H9.5mm', 'CR2032': 'BatteryHolder_Keystone_3034_1x20mm', 'RP2040': 'QFN-56-1EP_7x7mm_P0.4mm', 'ATmega328P-AU': 'LQFP-32_7x7mm_P0.8mm', 'STM32F103C8T6': 'LQFP-48_7x7mm_P0.5mm',
  };
  const cache = new Map();
  // Footprints from outside the built-in families: the official KiCad library, or one the AI defined from a datasheet.
  // They are kept in the project ("footprints"), so a board carries its own parts.
  const registry = new Map();
  const keyOf = (name) => String(name ?? '').trim().replace(/^[^:]+:/, '');
  function define(name, def) {
    if (!def || !Array.isArray(def.pads) || !def.pads.length) return null;
    const pads = def.pads.map((p) => ({ num: String(p.num ?? ''), x: +p.x || 0, y: +p.y || 0, w: Math.max(0.05, +p.w || 1), h: Math.max(0.05, +p.h || +p.w || 1), shape: ['rect', 'roundrect', 'circle', 'oval'].includes(p.shape) ? p.shape : 'roundrect', type: ['smd', 'thru', 'npth'].includes(p.type) ? p.type : (p.drill ? 'thru' : 'smd'), ...(p.drill && { drill: +p.drill }), ...(p.rot && { rot: +p.rot }) }));
    const xs = pads.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2]), ys = pads.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2]);
    const body = { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), height: 1.5, kind: 'box', ...(def.body ?? {}) };
    const fp = finish({ pads, body, ...(Array.isArray(def.silk) && { silk: def.silk }), ...(def.courtyard?.w && { courtyard: { ...def.courtyard } }), pin1: def.source === 'kicad' ? false : undefined });
    Object.assign(fp, { name: def.name ?? keyOf(name), lib: def.lib, model: def.model ?? null, source: def.source ?? 'custom', description: def.description, known: true });
    registry.set(keyOf(name), fp);
    return fp;
  }
  function footprint(rawName) {
    const name = keyOf(rawName);
    if (registry.has(name)) return registry.get(name);
    if (cache.has(name)) return cache.get(name);
    const key = aliases[name] ?? name;
    let fp = null;
    try {
      if (fixed[key]) fp = fixed[key]();
      else for (const [pattern, make] of parsers) { const m = pattern.exec(key); if (m) { fp = make(m); break; } }
    } catch { fp = null; }
    if (fp) { fp.name = key; fp.known = true; }
    cache.set(name, fp);
    return fp;
  }
  // A part with an unknown footprint is still drawn: a row of pads for its pins, marked as unknown.
  function fallback(pinCount = 2) {
    const fp = dualRow(Math.max(2, pinCount + (pinCount % 2)), 1.27, 2.475, 1.95, 0.6, 3.9, Math.max(2, (Math.ceil(pinCount / 2)) * 1.27), 1.5);
    fp.name = 'Unknown'; fp.known = false;
    return fp;
  }

  // ----- What the library browser lists -----
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const two = (n) => String(n).padStart(2, '0');
  const catalog = [
    { category: 'Resistors', prefix: 'R', items: ['R_0201_0603Metric', 'R_0402_1005Metric', 'R_0603_1608Metric', 'R_0805_2012Metric', 'R_1206_3216Metric', 'R_2010_5025Metric', 'R_2512_6332Metric', 'R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal'] },
    { category: 'Capacitors', prefix: 'C', items: ['C_0402_1005Metric', 'C_0603_1608Metric', 'C_0805_2012Metric', 'C_1206_3216Metric', 'C_1210_3225Metric', 'CP_Elec_4x5.4', 'CP_Elec_6.3x5.4', 'CP_Elec_8x10', 'CP_Radial_D5.0mm_P2.00mm', 'CP_Radial_D6.3mm_P2.50mm', 'CP_Radial_D8.0mm_P3.50mm', 'CP_Radial_D10.0mm_P5.00mm', 'C_Disc_D5.0mm_W2.5mm_P5.00mm'] },
    { category: 'Inductors & fuses', prefix: 'L', items: ['L_0603_1608Metric', 'L_0805_2012Metric', 'L_1210_3225Metric', 'L_Shielded_4x4mm', 'L_Shielded_6x6mm', 'L_Shielded_10x10mm', 'Fuse_1206_3216Metric', 'Fuse_1812_4532Metric'] },
    { category: 'Diodes & LEDs', prefix: 'D', items: ['D_SOD-123', 'D_SOD-323', 'D_SOD-523', 'D_SMA', 'D_SMB', 'D_SMC', 'D_DO-41_SOD81_P10.16mm_Horizontal', 'LED_0402_1005Metric', 'LED_0603_1608Metric', 'LED_0805_2012Metric', 'LED_D3.0mm', 'LED_D5.0mm'] },
    { category: 'Transistors & regulators', prefix: 'Q', items: ['SOT-23', 'SOT-323', 'SOT-23-5', 'SOT-23-6', 'SOT-89-3', 'SOT-223-3_TabPin2', 'TO-252-2', 'TO-92_Inline', 'TO-220-3_Vertical'] },
    { category: 'ICs', prefix: 'U', items: ['SOIC-8_3.9x4.9mm_P1.27mm', 'SOIC-14_3.9x8.7mm_P1.27mm', 'SOIC-16_3.9x9.9mm_P1.27mm', 'SOIC-16W_7.5x10.3mm_P1.27mm', 'SOIC-20W_7.5x12.8mm_P1.27mm', 'TSSOP-8_4.4x3mm_P0.65mm', 'TSSOP-14_4.4x5mm_P0.65mm', 'TSSOP-16_4.4x5mm_P0.65mm', 'TSSOP-20_4.4x6.5mm_P0.65mm', 'TSSOP-28_4.4x9.7mm_P0.65mm', 'SSOP-20_5.3x7.2mm_P0.65mm', 'SSOP-28_5.3x10.2mm_P0.65mm', 'MSOP-8_3x3mm_P0.65mm', 'MSOP-10_3x3mm_P0.5mm', 'DFN-8_2x2mm_P0.5mm', 'QFN-16-1EP_3x3mm_P0.5mm', 'QFN-20-1EP_4x4mm_P0.5mm', 'QFN-24-1EP_4x4mm_P0.5mm', 'QFN-28-1EP_5x5mm_P0.5mm', 'QFN-32-1EP_5x5mm_P0.5mm', 'QFN-48-1EP_7x7mm_P0.5mm', 'QFN-56-1EP_7x7mm_P0.4mm', 'LQFP-32_7x7mm_P0.8mm', 'LQFP-44_10x10mm_P0.8mm', 'LQFP-48_7x7mm_P0.5mm', 'LQFP-64_10x10mm_P0.5mm', 'LQFP-100_14x14mm_P0.5mm', 'DIP-8_W7.62mm', 'DIP-14_W7.62mm', 'DIP-16_W7.62mm', 'DIP-28_W7.62mm', 'DIP-40_W15.24mm'] },
    { category: 'Connectors', prefix: 'J', items: [...range(1, 10).map((n) => `PinHeader_1x${two(n)}_P2.54mm_Vertical`), ...[2, 3, 4, 5, 6, 8, 10, 20].map((n) => `PinHeader_2x${two(n)}_P2.54mm_Vertical`), ...[2, 4, 6, 8].map((n) => `PinSocket_1x${two(n)}_P2.54mm_Vertical`), ...range(2, 6).map((n) => `JST_PH_B${n}B-PH-K_1x${two(n)}_P2.00mm_Vertical`), ...range(2, 5).map((n) => `JST_XH_B${n}B-XH-A_1x${two(n)}_P2.50mm_Vertical`), 'JST_SH_1x04', 'TerminalBlock_1x02_P5.08mm', 'TerminalBlock_1x03_P5.08mm', 'TerminalBlock_1x02_P3.50mm', 'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal', 'USB_Micro-B_Molex-105017-0001', 'BarrelJack_Horizontal'] },
    { category: 'Modules & displays', prefix: 'U', items: ['ESP32-WROOM-32', 'ESP32-S3-WROOM-1', 'OLED_SSD1306_0.96in_4Pin', 'Relay_SPDT_SRD-05VDC'] },
    { category: 'Crystals', prefix: 'Y', items: ['Crystal_SMD_3225-4Pin_3.2x2.5mm', 'Crystal_SMD_2016-4Pin_2.0x1.6mm', 'Crystal_HC49-U_Vertical'] },
    { category: 'Switches & misc', prefix: 'SW', items: ['SW_Push_1P1T_NO_6x6mm_H9.5mm', 'SW_Push_SMD_5.2x5.2mm', 'SW_Slide_SPDT_SMD', 'Buzzer_12x9.5RM7.6', 'BatteryHolder_Keystone_3034_1x20mm'] },
    { category: 'Mechanical', prefix: 'H', items: ['MountingHole_2.2mm_M2_Pad', 'MountingHole_3.2mm_M3_Pad', 'MountingHole_3.2mm_M3', 'Fiducial_1mm_Mask2mm', 'TestPoint_Pad_D1.0mm', 'TestPoint_Pad_D1.5mm'] },
  ];

  // ----- Schematic symbols: what a part looks like on the schematic, by its reference letter -----
  function symbolKind(ref, fp) {
    const letters = String(ref ?? '').replace(/\d+$/, '').toUpperCase();
    const pins = fp?.pinCount ?? 2;
    if (letters === 'R' || letters === 'RN') return 'resistor';
    if (letters === 'C') return fp?.polarized ? 'capacitor-polarized' : 'capacitor';
    if (letters === 'L' || letters === 'FB') return 'inductor';
    if (letters === 'LED' || (letters === 'D' && /LED/i.test(fp?.name ?? ''))) return 'led';
    if (letters === 'D') return 'diode';
    if (letters === 'F') return 'fuse';
    if (letters === 'Y' || letters === 'X') return pins > 2 ? 'box' : 'crystal';
    if (letters === 'SW' || letters === 'S') return 'switch';
    if (letters === 'BT') return 'battery';
    if (letters === 'TP') return 'testpoint';
    if (['H', 'MH', 'FID'].includes(letters)) return 'none';
    if (['J', 'P', 'CN', 'USB', 'CONN'].includes(letters)) return 'connector';
    return 'box';
  }
  const api = { footprint, fallback, catalog, symbolKind, aliases, define, keyOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.relayPcbLib = api;
})(typeof window !== 'undefined' ? window : globalThis);
