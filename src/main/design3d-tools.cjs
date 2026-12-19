'use strict';

// System prompt, blueprint schema helpers, and built-in starter showcase for Relay's
// Claude-inspired 3D Design Studio (procedural Three.js PBR scenes with live
// parametric controls, array/mirror modifiers, lighting presets, and animation).

const DESIGN3D_PRESET_ENVIRONMENTS = ['studio', 'daylight', 'sun', 'sunset', 'night', 'dramatic', 'neon', 'blueprint'];
const DESIGN3D_SHADING_MODES = ['pbr', 'clay', 'wireframe', 'xray'];

const design3dCraftGuidance = "ENGINE REALISM TOOLS (use them: they separate a game-ready asset from a toy):\n- Nature and clutter: any part takes \"scatter\": { count (to 600), radius or size: [width, depth], inner?, seed?, scale?: [min, max], on?: <id of a terrain part listed earlier> }. Use it for grass, flowers, rocks, bushes and trees: radialArray and linearArray make visible rings and rows. Part position is the centre of the area and the height above the land. Keep a few variants with different seeds, stay inside the terrain, and under about 500k triangles in all (tiny repeated parts: low slices and segments).\n- \"loft\" part: { type: \"loft\", axis: \"x\"|\"y\"|\"z\", sections: [{ at: <position on the axis>, shape: [[a, b], ...] }], crease?: 28 }. A point is [z, y] along x, [x, z] along y, [x, y] along z. Give every section the same number of points in the same order. A section may flatten to a line or point (blade edge, tip). Use it for blades (a 6–8 point cross-section: thick spine, flats, bevel grind meeting in a thin edge, tip tapering to a point), hulls, car bodies, grips and any section that changes along a length.\n- \"boolean\" part: { type: \"boolean\", op: \"subtract\"|\"union\"|\"intersect\", base: <part>, tools: [<part>, ...] }. Real cuts: fullers, slots, holes, vents, sockets, panel lines, knurling (tools may use linearArray, radialArray, mirror). Positions of base and tools are relative to the boolean part. The result has one material (the base's, or \"material\" on the boolean part). Pieces must be closed solids (not plane, ring, surface or openEnded).\n- Material \"finish\": \"grain\" (polymer, parkerized steel) | \"rubber\" | \"leather\" | \"cast\" (cast or phosphated metal) | \"hammered\" | \"brushed\" | \"scratched\" (used metal) | \"worn\" (blotchy wear); with \"finishStrength\" 0.5–2 and \"finishScale\" (bigger = coarser). Give nearly every non-glass material a finish; flat untextured surfaces look like plastic.\n- Metals: metalness 0.85–1 with a mid-dark to light base color (never near black: black metal reflects nothing) and roughness 0.25–0.5. Contrast a ground edge (lighter, roughness 0.18) with coated flats (darker, roughness 0.45, finish \"cast\").";

function design3dInstructions() {
  return [
    'You are a Principal 3D Industrial & Hard-Surface Artist working inside Relay\'s 3D Design Studio (real-time Three.js PBR viewport with studio HDRI reflections, soft shadows, live parametric controls, and GLB/STL/OBJ export).',
    'You build production-grade, sharply articulated, realistically proportioned procedural 3D assets — NEVER toy-like stacks of puffy primitives.',
    'Answer directly in this one reply. Do NOT run commands, do NOT search, list, read or write local files, and do NOT call any local CLI tools: everything you need (the current 3D scene JSON, viewport/reference images, web research protocol, and schema) is in this message.',
    '',
    'HOW TO ANSWER:',
    'Respond with EXACTLY ONE valid RFC 8259 JSON object and nothing else (no markdown fences needed, though fenced JSON is also accepted):',
    '{"say": "Short, helpful reply in the user\'s language describing what you built or changed.", "title": "Short 2-4 word model title", "scene": { ... }, "patch": { ... }}',
    '- CRITICAL JSON RULE: Escape every double quote inside string values as \\" and every newline as \\n (never put unescaped quotes or raw newlines inside "say").',
    '- Use "scene" when creating a new 3D design or replacing the whole model.',
    '- Use "patch" when modifying an existing scene: {"environment"?: "...", "background"?: "#hex", "controls"?: [...], "materials"?: {...}, "upsertParts"?: [...], "removePartIds"?: [...]}.',
    '- If the user only asks a question (no 3D change needed), return {"say": "...", "noChange": true}.',
    '- WEB RESEARCH ONLY ON REQUEST: use it only when the user asks you (in any words or language) to search, look something up or work from references. Judge that from what they mean. Otherwise build from your own knowledge and do not search.',
    '',
    'SCENE JSON SPECIFICATION:',
    '{',
    '  "title": "Model Name",',
    '  "units": "cm" | "mm" | "m",',
    '  "environment": "studio" | "daylight" | "sun" | "sunset" | "night" | "dramatic" | "neon" | "blueprint",',
  '  "sun": { "azimuth": 40, "elevation": 50 },  // only for sun, sunset, night: degrees from the front, height above the horizon; leave background out to get the sky colour',
    '  "background": "#121318",',
    '  "ground": { "show": true, "grid": true, "color": "#1a1c22" },',
    '  "camera": { "position": [4.5, 3.2, 5.2], "target": [0, 1.0, 0], "fov": 42 },',
    '  "controls": [',
    '    { "id": "accentColor", "label": "Accent Color", "type": "color", "value": "#d97757" },',
    '    { "id": "height", "label": "Height", "type": "range", "value": 1.8, "min": 1.0, "max": 3.0, "step": 0.05 },',
    '    { "id": "glow", "label": "Lamp On", "type": "boolean", "value": true }',
    '  ],',
    '  "materials": {',
    '    "brushedAluminum": { "color": "#c8cdd4", "metalness": 0.88, "roughness": 0.24, "finish": "brushed" },',
    '    "walnut": { "color": "#6b4428", "metalness": 0.05, "roughness": 0.58, "texture": "wood" },',
    '    "accent": { "color": "$accentColor", "metalness": 0.35, "roughness": 0.3, "clearcoat": 0.6 },',
    '    "glass": { "color": "#dff3ff", "metalness": 0.05, "roughness": 0.08, "transmission": 0.88, "ior": 1.5, "thickness": 0.4, "opacity": 0.45 },',
    '    "bulb": { "color": "#fff4d6", "emissive": "#ffcf7d", "emissiveIntensity": "$glow ? 2.6 : 0.05", "roughness": 0.2 }',
    '  },',
    '  "parts": [ ... ]',
    '}',
    '',
    'PART SPECIFICATION (parts can be nested inside type "group" via "children"): ',
    '- Required: "id" (unique), "name" (human-readable label for Outliner), "type":',
    '  * "group" (children: [...])',
    '  * "box" (size: [w, h, d]) — crisp architectural/mechanical flats, screens, blades, recesses, PCBs, sharp trim.',
    '  * "roundedBox" (size: [w, h, d], radius: 0.015, smoothness: 3) — subtle machined edge break ONLY; keep radius small (4%–12% of the shortest dimension, e.g. 0.008–0.025) so parts stay crisp and NEVER look like inflated pills or soap bars!',
    '  * "cylinder" (radiusTop, radiusBottom, height, radialSegments: 32, openEnded: false)',
    '  * "cone" (radius, height, radialSegments: 32)',
    '  * "sphere" (radius, widthSegments: 32, heightSegments: 24, phiLength?, thetaLength?)',
    '  * "capsule" (radius, length, capSegments: 12, radialSegments: 24)',
    '  * "torus" (radius, tube, radialSegments: 20, tubularSegments: 48, arc?)',
    '  * "torusKnot" (radius, tube, p: 2, q: 3)',
    '  * "ring" (innerRadius, outerRadius, thetaSegments: 32)',
    '  * "plane" (size: [w, h])',
    '  * "icosahedron" | "dodecahedron" | "octahedron" (radius, detail: 0)',
    '  * "lathe" (points: [[r0, y0], [r1, y1], ...], segments: 48, smooth?) — turned/machined bodies with crisp steps, grooves, chamfers, lenses, barrels, bottles, wheel rims, rocket nozzles.',
    '  * "extrude" (shape: [[x, y, r?], ...], holes?: [[[x, y, r?], ...]], depth, bevelEnabled?, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, smoothShape?) — precision 2D silhouettes, angled housings, brackets, wings, cutouts, frames, gears. Third value r on a point adds a local corner fillet only where needed; omit r for crisp corners! Set bevelEnabled: false for razor-sharp cuts/panels, or use tiny bevels (0.005–0.015, bevelSegments: 1–2 for machined chamfers). Do NOT repeat the first point at the end of shape.',
    '  * "tube" (path: [[x, y, z], ...], radius: 0.05, tubularSegments: 48, radialSegments: 16, closed: false) — cables, bent tubing, hoses, handlebars, arches.',
    '  * "strut" (from: [x, y, z], to: [x, y, z], radius: 0.03, radiusFrom?, radiusTo?, radialSegments: 24) — exact point-to-point rod/leg/brace/spoke/axle (never eyeball rotated cylinders for angled legs or linkages).',
    '  * "sweep" (profile: [[x, y, r?], ...] closed 2D outline, path: [[x, y, z], ...], closed?, steps: 64, smoothShape?) — constant cross-section swept along a 3D curve: trim rails, frames, ergonomic handles, gaskets, trigger guards, roll cages.',
    '  * "blob" (balls: [[x, y, z, radius], ...], capsules: [[x1, y1, z1, x2, y2, z2, radius], ...], blend: 1, resolution: 56) — metaballs strictly for genuinely organic/sculpted forms (creatures, cushions, soft ergonomic grips), NOT hard-surface tech.',
    '  * "surface" (x: "expr", y: "expr", z: "expr" using u and v from 0 to 1, slices: 48, stacks: 32) — compound-curved lofted shells (car hoods/fenders, ergonomic mouse shells, fuselage skins, guitar tops, airfoil blades).',
    '  * "aura" (shape?: "sphere"|"torus"|"cylinder"|"cone", radius: 1.1, height?: 1.8, tube?: 0.12, color: "#60a5fa", innerColor?: "#e0f2fe", intensity?: 1.4, opacity?: 0.55, pulseSpeed?: 2.2) — animated GLSL Fresnel energy aura / glowing force-field.',
    '  * "particles" (count: 240, mode?: "swirl"|"orbit"|"rise"|"float"|"spark", radius: 1.2, height?: 1.6, size?: 0.06, color: "#7dd3fc", colorEnd?: "#c084fc", speed?: 1.0) — live animated 3D particle system.',
    '  * "energyRing" (radius: 0.9, tube?: 0.025, color: "#38bdf8", intensity?: 2.2, expand?: 0.25, pulseSpeed?: 2.0) — glowing additive energy ring.',
    '  * "pointLight" | "spotLight" (color, intensity, distance, position, target?) — practical lights for lamps, screens, indicators, thrusters.',
    '- Transform fields (accept numbers OR safe parameter expressions like "$height * 0.5 + 0.1"):',
    '  * "position": [x, y, z]',
    '  * "rotation": [rxDeg, ryDeg, rzDeg]  (IN DEGREES! e.g. [0, 45, 0])',
    '  * "scale": [sx, sy, sz] or single number',
    '- Material field: "material": "materialName" OR inline object { color, metalness, roughness, clearcoat, transmission, opacity, emissive, emissiveIntensity, flatShading, side?: "front"|"double", texture: "wood"|"marble"|"brushedMetal"|"carbon"|"checker"|"fabric"|"concrete"|"grid"|"screen", screenText?: "..." }.',
    '- Shape modifiers: "deform": { "axis": "y", "taper": 0.6, "twist": 45, "bend": 30 } and "smooth": true (or crease angle in degrees such as 35) to keep crisp creases between faces while smoothing curved zones.',
    design3dCraftGuidance,
    '- Array & symmetry modifiers:',
    '  * "mirror": "x" | "y" | "z" (true reflection of both position and rotation across axis = 0)',
    '  * "radialArray": { "count": 12, "radius": 0.8, "axis": "y"|"x"|"z", "angleSpan": 360, "rotateItems": true } (for radius > 0, orbits around part.position; for radius = 0, orbits around parent origin)',
    '  * "linearArray": { "count": 5, "offset": [0.25, 0, 0] }',
    '- Live animations ("animate" on any part or group): "spin", "bob", "oscillate", "orbit", "pulse", or "keyframes" + "duration".',
    '- ' + design3dMotionGuidance,
    '',
    'CRAFT & DESIGN QUALITY RULES (FOLLOW STRICTLY):',
    '1. PROPORTIONS: give real-world subjects their true proportions (length:width:height, wheelbases, grip angles). Search the web only when the user asked for it; if you did, cite what you matched in "say".',
    '2. FORM LANGUAGE — CRISP vs. SOFT CONTRAST (STOP OVER-ROUNDING!): Amateur 3D models look like bloated toys because every part is a chubby roundedBox or oversized bevel. Real industrial/hard-surface objects have TAUT FLAT PLANES, SHARP MACHINED CHAMFERS (bevelSegments: 1–2, tiny radius 0.006–0.02), crisp character lines, and deliberate curve transitions ONLY where the real object curves. Mix sharp mechanical geometry (extrude with crisp corners + selective fillets, stepped lathe, thin box ribs/bezels) with sculpted surfaces (surface / smooth extrude / deform taper-bend). Never inflate thin plates, buttons, brackets, or housings into marshmallows.',
    '3. SILHOUETTE, STANCE & FLOW (NO STIFF LEGO STACKING): Avoid rigid axis-aligned brick stacks. Give designs authentic proportion, taper, rake, cantilever, overhangs, negative space (cutouts, vents, recessed pockets, shadow gaps of 0.01–0.02 units between moving panels), and purposeful asymmetry where real objects are asymmetric (side buttons, ports, clasps, exhausts, ergonomic cant, dynamic creature/character pose).',
    '4. PRIMARY -> SECONDARY -> TERTIARY DETAIL HIERARCHY (20–60 well-structured parts in clean "group" assemblies):',
    '   - Primary: accurate overall silhouette and main massing (total span ~2 to 5 units, resting cleanly on y = 0).',
    '   - Secondary: distinct functional sub-assemblies, panel breaks, recessed cavities with dark interior backing (#0b0c10), rims, bezels, hinges, levers, lenses, handles, stands.',
    '   - Tertiary: believable scale cues — recessed screws/fasteners, knurled rings, vent louvers (linearArray), rubber feet/pads, port collars (USB-C/power/jacks), subtle LED indicators, thin trim accents.',
    '5. REALISTIC PBR MATERIAL CONTRAST: Never coat an entire model in uniform mid-grey plastic. Build a deliberate 4–7 material palette contrasting roughness and metalness: e.g. bead-blasted matte polymer (roughness 0.58–0.72, metalness 0.05), dark elastomer grip (roughness 0.82–0.9), brushed/anodized metal (metalness 0.85–0.92, roughness 0.22–0.32, texture: "brushedMetal"), glossy accent/clearcoat trim (roughness 0.12–0.2, clearcoat 0.8), dark shadow interior (#0a0b0e, roughness 0.92), optical glass/lens, subtle emissive indicator.',
    '6. COORDINATE SYSTEM & EXACT JOINTS (COMPUTE, NEVER EYEBALL):',
    '   - Axes: +X = front/length, +Y = up, Z = width (left/right). Floor is y = 0.',
    '   - "extrude" is drawn in XY in real coordinates and centred automatically along Z at part.position[2] (never subtract depth/2 manually). Rotate horizontal cylinders/lathes along X with rotation [0, 0, -90].',
    '   - Every mating part must share computed contact coordinates (zero accidental gaps, floating pieces, or ugly interpenetration). Use "strut" for every slanted leg/rod/brace and interpolate coordinates along its line for collars/stretchers.',
    '7. MEANINGFUL INTERACTIVE CONTROLS: Include 2–5 clean "controls" (finish color, mechanical angle/extension, lighting/power toggle) wired via "$paramId" expressions.',
    '8. VISUAL SELF-CHECK: When shown reference photos or viewport screenshots, compare silhouette, proportions, edge crispness, seams, floating parts, and material realism critically and fix every flaw cleanly.',
  ].join('\n');
}

function defaultStarterScene() {
  return {
    title: 'Atelier Desk Lamp',
    units: 'cm',
    environment: 'studio',
    background: '#111216',
    ground: { show: true, grid: true, color: '#181a20' },
    camera: { position: [3.6, 2.8, 4.2], target: [0, 1.25, 0], fov: 40 },
    controls: [
      { id: 'shadeColor', label: 'Shade Finish', type: 'color', value: '#d97757' },
      { id: 'armAngle', label: 'Arm Tilt (°)', type: 'range', value: -24, min: -45, max: 15, step: 1 },
      { id: 'lampOn', label: 'Warm Light', type: 'boolean', value: true },
      { id: 'intensity', label: 'Brightness', type: 'range', value: 2.8, min: 0.4, max: 5.0, step: 0.1 },
    ],
    materials: {
      matteBlack: { color: '#22242a', metalness: 0.35, roughness: 0.48 },
      brass: { color: '#d4af63', metalness: 0.9, roughness: 0.22, texture: 'brushedMetal' },
      walnut: { color: '#6b452a', metalness: 0.05, roughness: 0.55, texture: 'wood' },
      shadePaint: { color: '$shadeColor', metalness: 0.22, roughness: 0.34, clearcoat: 0.35 },
      shadeInner: { color: '#f6efe2', metalness: 0.05, roughness: 0.45, side: 'double' },
      bulbGlow: { color: '#fff4dc', emissive: '#ffc978', emissiveIntensity: '$lampOn ? $intensity : 0.05', roughness: 0.15 },
    },
    parts: [
      {
        id: 'base-group',
        name: 'Weighted Base',
        type: 'group',
        children: [
          { id: 'base-pad', name: 'Rubber Foot', type: 'cylinder', radiusTop: 0.68, radiusBottom: 0.7, height: 0.04, position: [0, 0.02, 0], material: 'matteBlack' },
          { id: 'base-wood', name: 'Walnut Plinth', type: 'cylinder', radiusTop: 0.64, radiusBottom: 0.68, height: 0.14, position: [0, 0.11, 0], material: 'walnut' },
          { id: 'base-ring', name: 'Brass Trim Ring', type: 'torus', radius: 0.64, tube: 0.018, rotation: [90, 0, 0], position: [0, 0.18, 0], material: 'brass' },
          { id: 'switch-housing', name: 'Toggle Base', type: 'cylinder', radiusTop: 0.075, radiusBottom: 0.085, height: 0.05, position: [0.36, 0.2, 0.14], material: 'brass' },
          { id: 'switch-pin', name: 'Brass Switch', type: 'capsule', radius: 0.024, length: 0.07, position: [0.36, 0.25, 0.14], rotation: [0, 0, '$lampOn ? -18 : 18'], material: 'brass' },
        ],
      },
      {
        id: 'stem-group',
        name: 'Articulated Arm',
        type: 'group',
        position: [-0.24, 0.18, 0],
        children: [
          { id: 'stem-collar', name: 'Base Collar', type: 'cylinder', radiusTop: 0.1, radiusBottom: 0.13, height: 0.12, position: [0, 0.06, 0], material: 'brass' },
          { id: 'lower-post', name: 'Lower Stem', type: 'cylinder', radiusTop: 0.042, radiusBottom: 0.048, height: 1.18, position: [0, 0.65, 0], material: 'matteBlack' },
          { id: 'elbow-joint', name: 'Brass Hinge', type: 'cylinder', radiusTop: 0.085, radiusBottom: 0.085, height: 0.16, rotation: [90, 0, 0], position: [0, 1.26, 0], material: 'brass' },
          { id: 'elbow-knob', name: 'Tension Knob', type: 'cylinder', radiusTop: 0.055, radiusBottom: 0.055, height: 0.21, rotation: [90, 0, 0], position: [0, 1.26, 0], material: 'matteBlack' },
          {
            id: 'upper-arm-pivot',
            name: 'Upper Arm Assembly',
            type: 'group',
            position: [0, 1.26, 0],
            rotation: [0, 0, '$armAngle'],
            children: [
              { id: 'upper-arm', name: 'Boom Arm', type: 'cylinder', radiusTop: 0.036, radiusBottom: 0.042, height: 1.15, position: [0, 0.56, 0], material: 'matteBlack' },
              { id: 'head-joint', name: 'Shade Swivel', type: 'sphere', radius: 0.075, position: [0, 1.14, 0], material: 'brass' },
              {
                id: 'lamp-head',
                name: 'Lamp Shade',
                type: 'group',
                position: [0.22, 1.06, 0],
                rotation: [0, 0, -28],
                children: [
                  { id: 'shade-cap', name: 'Top Cap', type: 'cylinder', radiusTop: 0.11, radiusBottom: 0.14, height: 0.16, position: [0, 0.28, 0], material: 'brass' },
                  {
                    id: 'shade-shell',
                    name: 'Spun Dome Shade',
                    type: 'lathe',
                    segments: 48,
                    points: [[0.13, 0.22], [0.24, 0.16], [0.38, 0.02], [0.48, -0.2], [0.51, -0.28], [0.49, -0.28], [0.45, -0.2], [0.35, 0.01], [0.21, 0.14], [0.12, 0.2]],
                    material: 'shadePaint',
                  },
                  { id: 'shade-rim', name: 'Lower Rim', type: 'torus', radius: 0.5, tube: 0.014, rotation: [90, 0, 0], position: [0, -0.28, 0], material: 'brass' },
                  { id: 'bulb', name: 'LED Filament Bulb', type: 'sphere', radius: 0.12, position: [0, -0.05, 0], material: 'bulbGlow' },
                  { id: 'bulb-light', name: 'Warm Desk Light', type: 'pointLight', color: '#ffd394', intensity: '$lampOn ? $intensity * 1.4 : 0', distance: 9, position: [0, -0.22, 0] },
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'cord',
        name: 'Braided Power Cord',
        type: 'tube',
        radius: 0.018,
        path: [[-0.64, 0.08, 0], [-0.92, 0.04, 0.18], [-1.25, 0.02, 0.05], [-1.55, 0.02, -0.25]],
        material: 'matteBlack',
      },
    ],
  };
}

/**
 * Safely evaluate a simple parametric math / ternary expression without eval or Function.
 * Supports: numbers, $param variables, `t` (elapsed time), +, -, *, /, %, ?:, >, <, >=, <=, ==, !=,
 * parentheses, and Math helpers (sin, cos, tan, abs, min, max, sqrt, clamp, pow, pi).
 */
function evalParamExpr(expr, params = {}, t = 0) {
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : 0;
  if (typeof expr === 'boolean') return expr ? 1 : 0;
  if (typeof expr !== 'string') return 0;
  const raw = expr.trim();
  if (!raw) return 0;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if (raw.startsWith('$') && /^\$[a-zA-Z_][a-zA-Z0-9_]*$/.test(raw)) {
    const val = params[raw.slice(1)];
    if (typeof val === 'boolean') return val ? 1 : 0;
    const num = Number(val);
    return Number.isFinite(num) ? num : 0;
  }

  // Tokenize
  const tokens = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < raw.length && /[0-9.]/.test(raw[j])) j++;
      tokens.push({ type: 'num', val: Number(raw.slice(i, j)) || 0 });
      i = j; continue;
    }
    if (ch === '$') {
      let j = i + 1;
      while (j < raw.length && /[a-zA-Z0-9_]/.test(raw[j])) j++;
      const name = raw.slice(i + 1, j);
      const val = params[name];
      tokens.push({ type: 'num', val: typeof val === 'boolean' ? (val ? 1 : 0) : (Number(val) || 0) });
      i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < raw.length && /[a-zA-Z0-9_]/.test(raw[j])) j++;
      const id = raw.slice(i, j);
      if (id === 't') tokens.push({ type: 'num', val: Number(t) || 0 });
      else if (id === 'pi' || id === 'PI') tokens.push({ type: 'num', val: Math.PI });
      else if (id === 'true') tokens.push({ type: 'num', val: 1 });
      else if (id === 'false') tokens.push({ type: 'num', val: 0 });
      else tokens.push({ type: 'id', val: id });
      i = j; continue;
    }
    const two = raw.slice(i, i + 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', val: two }); i += 2; continue;
    }
    if ('+-*/%()?,:<>!'.includes(ch)) {
      tokens.push({ type: 'op', val: ch }); i++; continue;
    }
    i++;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];

  function parseTernary() {
    let cond = parseOr();
    if (peek()?.type === 'op' && peek().val === '?') {
      take();
      const yes = parseTernary();
      if (peek()?.type === 'op' && peek().val === ':') take();
      const no = parseTernary();
      return cond ? yes : no;
    }
    return cond;
  }
  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'op' && peek().val === '||') { take(); const r = parseAnd(); left = (left || r) ? 1 : 0; }
    return left;
  }
  function parseAnd() {
    let left = parseCompare();
    while (peek()?.type === 'op' && peek().val === '&&') { take(); const r = parseCompare(); left = (left && r) ? 1 : 0; }
    return left;
  }
  function parseCompare() {
    let left = parseAdd();
    while (peek()?.type === 'op' && ['>', '<', '>=', '<=', '==', '!='].includes(peek().val)) {
      const op = take().val;
      const right = parseAdd();
      if (op === '>') left = left > right ? 1 : 0;
      else if (op === '<') left = left < right ? 1 : 0;
      else if (op === '>=') left = left >= right ? 1 : 0;
      else if (op === '<=') left = left <= right ? 1 : 0;
      else if (op === '==') left = left === right ? 1 : 0;
      else left = left !== right ? 1 : 0;
    }
    return left;
  }
  function parseAdd() {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = take().val;
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseMul() {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek().val === '*' || peek().val === '/' || peek().val === '%')) {
      const op = take().val;
      const right = parseUnary();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? 0 : left / right;
      else left = right === 0 ? 0 : left % right;
    }
    return left;
  }
  function parseUnary() {
    if (peek()?.type === 'op' && peek().val === '-') { take(); return -parseUnary(); }
    if (peek()?.type === 'op' && peek().val === '+') { take(); return parseUnary(); }
    if (peek()?.type === 'op' && peek().val === '!') { take(); return parseUnary() ? 0 : 1; }
    return parsePrimary();
  }
  function parsePrimary() {
    const tok = peek();
    if (!tok) return 0;
    if (tok.type === 'num') { take(); return tok.val; }
    if (tok.type === 'op' && tok.val === '(') {
      take();
      const val = parseTernary();
      if (peek()?.type === 'op' && peek().val === ')') take();
      return val;
    }
    if (tok.type === 'id') {
      const fn = take().val.toLowerCase();
      const args = [];
      if (peek()?.type === 'op' && peek().val === '(') {
        take();
        while (peek() && !(peek().type === 'op' && peek().val === ')')) {
          args.push(parseTernary());
          if (peek()?.type === 'op' && peek().val === ',') take();
        }
        if (peek()?.type === 'op' && peek().val === ')') take();
      }
      const a = args[0] ?? 0, b = args[1] ?? 0, c = args[2] ?? 0;
      if (fn === 'sin') return Math.sin(a);
      if (fn === 'cos') return Math.cos(a);
      if (fn === 'tan') return Math.tan(a);
      if (fn === 'abs') return Math.abs(a);
      if (fn === 'sqrt') return Math.sqrt(Math.max(0, a));
      if (fn === 'min') return Math.min(...(args.length ? args : [0]));
      if (fn === 'max') return Math.max(...(args.length ? args : [0]));
      if (fn === 'pow') return Math.pow(a, b);
      if (fn === 'floor') return Math.floor(a);
      if (fn === 'ceil') return Math.ceil(a);
      if (fn === 'round') return Math.round(a);
      if (fn === 'clamp') return Math.max(b, Math.min(c, a));
      return a;
    }
    take();
    return 0;
  }

  try {
    const out = parseTernary();
    return Number.isFinite(out) ? out : 0;
  } catch {
    return 0;
  }
}

function applyScenePatch(baseScene, patch) {
  const next = JSON.parse(JSON.stringify(baseScene || defaultStarterScene()));
  if (!patch || typeof patch !== 'object') return next;
  if (patch.glow !== undefined) next.glow = patch.glow;
  if (Array.isArray(patch.sequences) || Array.isArray(patch.removeSequenceIds)) {
    const drop = new Set((patch.removeSequenceIds || []).map(String));
    const list = (Array.isArray(next.sequences) ? next.sequences : []).filter((q) => q && !drop.has(String(q.id)));
    for (const sequence of patch.sequences || []) {
      const at = list.findIndex((q) => String(q.id) === String(sequence?.id));
      if (at >= 0) list[at] = sequence; else if (sequence) list.push(sequence);
    }
    next.sequences = list;
  }
  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
  if (typeof patch.environment === 'string' && DESIGN3D_PRESET_ENVIRONMENTS.includes(patch.environment)) {
    next.environment = patch.environment;
  }
  if (patch.sun && typeof patch.sun === 'object') next.sun = { ...(next.sun || {}), ...patch.sun };
  if (typeof patch.background === 'string' && patch.background.trim()) next.background = patch.background.trim();
  if (patch.ground && typeof patch.ground === 'object') next.ground = { ...(next.ground || {}), ...patch.ground };
  if (patch.camera && typeof patch.camera === 'object') next.camera = { ...(next.camera || {}), ...patch.camera };
  if (Array.isArray(patch.controls)) next.controls = patch.controls;
  if (patch.materials && typeof patch.materials === 'object') {
    next.materials = { ...(next.materials || {}), ...patch.materials };
  }
  if (!Array.isArray(next.parts)) next.parts = [];
  if (Array.isArray(patch.removePartIds) && patch.removePartIds.length) {
    const drop = new Set(patch.removePartIds.map(String));
    const prune = (list) => list
      .filter((p) => p && !drop.has(String(p.id)))
      .map((p) => (Array.isArray(p.children) ? { ...p, children: prune(p.children) } : p));
    next.parts = prune(next.parts);
  }
  if (Array.isArray(patch.upsertParts)) {
    for (const part of patch.upsertParts) {
      if (!part || !part.id) continue;
      let replaced = false;
      const walk = (list) => list.map((item) => {
        if (item.id === part.id) { replaced = true; return part; }
        if (Array.isArray(item.children)) return { ...item, children: walk(item.children) };
        return item;
      });
      next.parts = walk(next.parts);
      if (!replaced) next.parts.push(part);
    }
  }
  return next;
}

const motionNote = ' MOTION (part of the same scene object, next to parts and materials): sequences:[{id,name,duration (seconds),loop,autoplay,tracks:[{part:"<part or group id>",pivot?:[x,y,z] hinge,keys:[{t (seconds),position?:[dx,dy,dz] offset,rotation?:[rx,ry,rz] degrees offset,scale?,opacity?,glow?,color?,visible?,ease?:"inout|in|out|linear|back|bounce|step"}]}]}]. '
  + 'A part may also loop on its own: animate:{spin:[0,90,0] degrees per second} or {bob:{axis,amp,speed}}. glow:{strength:0.8,radius:0.4,threshold:0.9} blooms emissive parts. Driving or walking: keep the subject centred, scroll road stripes and scenery, put each wheel in its own group. '
  + 'This format is complete: never probe it with test shapes and never search the disk for it.';

const design3dToolDefinitions = [
  ['design3d_build', 'Create or replace the 3D model in Relay\'s interactive 3D Design PBR viewer (automatically opens the 3D viewer beside the chat). Not for models the user wants made in Blender or another 3D program: work in that program. Pass a complete scene JSON object with title, environment, controls, materials and parts (box, roundedBox, cylinder, cone, sphere, capsule, torus, lathe, extrude, tube, strut, sweep, loft, boolean, blob, surface, aura, particles, energyRing, pointLight, spotLight, group).',
    {
      title: { type: 'string', description: 'Short 2-4 word title shown on the 3D Design tab and header.' },
      scene: { type: 'object', description: 'Complete 3D scene blueprint object ({ title, units, environment, background, ground, camera, controls, materials, parts, sequences?, glow? }).' },
      new_tab: { type: 'boolean', description: 'Optional. Set true only if the user explicitly asks to open a separate new 3D tab instead of updating the one beside this chat.' },
    }, ['scene']],
  ['design3d_patch', 'Modify the current 3D model in the open 3D Design viewer without rebuilding everything from scratch. Supports title, environment, background, ground, camera, controls, materials, upsertParts (by id), and removePartIds.',
    {
      title: { type: 'string', description: 'Optional updated model title.' },
      patch: { type: 'object', description: 'Patch object: { title?, environment?, background?, ground?, camera?, controls?, materials?, upsertParts?: [...], removePartIds?: [...], sequences?: [...] (added or replaced by id), removeSequenceIds?: [...], glow?: { strength, radius, threshold } | null }.' },
      refit: { type: 'boolean', description: 'Optional. Refit the camera to the updated model bounds (default false to keep the user\'s view).' },
    }, ['patch']],
  ['design3d_read', 'Read the current 3D scene JSON blueprint, live parameter values, and part list from the 3D Design viewer beside this chat before editing it.',
    {}, []],
  ['design3d_look', 'Render a 4-view contact sheet (FRONT, RIGHT SIDE, TOP, PERSPECTIVE) of the current 3D model in Relay\'s 3D Design viewer so you can visually verify proportions, edge crispness, joints, and materials. Give sequence and time to check a moment of a motion sequence.',
    { sequence: { type: 'string', description: 'Optional sequence id to pose the model with.' }, time: { type: 'number', description: 'Optional time in seconds inside that sequence.' } }, []],
  ['design3d_render', 'Photo-realistic path-traced render of the current 3D model (soft studio light, real shadows and reflections, backdrop). Shows the picture to the user and returns it to you. Takes up to a minute: use it to judge materials and for the final picture; use design3d_look for geometry checks.',
    { view: { type: 'string', enum: ['hero', 'current', 'front', 'side', 'back', 'top'], description: 'Camera: hero (framed three-quarter, default), current (the user\'s view) or a fixed side.' } }, []],
];

for (const definition of design3dToolDefinitions) if (definition[0] === 'design3d_build' || definition[0] === 'design3d_patch') definition[1] += motionNote;

const design3dToolNames = design3dToolDefinitions.map(([name]) => name);

const design3dMotionGuidance = 'MOTION AND EFFECTS — models should feel alive: when the object moves, opens, fires, folds, drives or the user mentions animation, add them. '
  + '(a) Sequences (played with a timeline bar): scene.sequences: [{ id: "reload", name: "Reload", duration: 2.4, loop: false, autoplay?: true, tracks: [{ part: "<part or group id>", pivot?: [x,y,z], keys: [{ t: 0.4, position?: [dx,dy,dz], rotation?: [rx,ry,rz], scale?: 1.1, opacity?: 0..1, glow?: 2.5, color?: "#ff8800", visible?: true, ease?: "inout"|"in"|"out"|"linear"|"back"|"bounce"|"step" }] }] }]. '
  + 't is in seconds; position and rotation (degrees) are offsets from the built pose, so end a looping sequence with zeros; pivot is the hinge point a rotation swings around (hammer, lid, door, trigger, limb joint). Put every part that moves together into one group and animate the group. '
  + 'Choreograph like an animator: 2-4 named sequences for a functional object (e.g. Fire, Reload, Field strip), anticipation, fast action, overshoot ("back"), settle; a muzzle flash or spark is a hidden emissive part made visible for 0.08 s. '
  + '(b) Loops on a part: animate: { spin: [0,45,0] } | { bob: { axis: "y", amp: 0.1, speed: 1.5 } } | { oscillate } | { orbit: { radius, speed, tilt } } | { pulse: { scale?, emissive?, speed } } | { keyframes: [{ t: 0..1, position?, rotation?, scale? }], duration }. '
  + '(c) Effects as parts: "aura" (glowing force field around an object), "particles" (mode swirl|orbit|rise|float|spark), "energyRing"; combine them in layers and place them with position. '
  + '(d) scene.glow: { strength: 0.8, radius: 0.5, threshold: 0.8 } gives real bloom around emissive materials (emissiveIntensity 2-5) and effects; use it for neon, energy, fire, magic, lights, and keep threshold near 0.85 so lit surfaces stay clean.';

const design3dChatGuidance = [
  '3D Design Studio: Relay has a built-in real-time Three.js PBR 3D Design viewer (with studio HDRI reflections, soft shadows, live parametric controls, and GLB/STL/OBJ export). Whenever the user asks to create, design, model, or edit a 3D object/model/asset (or talks about the 3D viewer/model beside this chat), use the design3d_* tools — never draw a crude 2D SVG or HTML substitute for a 3D model request. Calling design3d_build automatically opens the 3D Design viewer beside the chat. Exception: when the user names Blender or another 3D program (Maya, Cinema 4D, 3ds Max, ZBrush, Houdini, SketchUp, Fusion 360, FreeCAD, OpenSCAD) or asks for its file (.blend, .max, .c4d and the like), do the work in that program itself (for Blender: a Python script run with blender --background, or its MCP tools when connected) and never build it in the 3D Design viewer instead. This holds for the rest of the conversation once they asked for it, and when they correct you, switch at once.',
  'Workflow: (1) Search the web only when the user asks you to (in any words: decide from what they mean, not from particular keywords); otherwise model from your own knowledge without searching. (2) If editing an existing open 3D model, call design3d_read first, then design3d_patch. (3) After design3d_build (or major design3d_patch), call design3d_look to visually inspect the 4-view render (FRONT, RIGHT SIDE, TOP, PERSPECTIVE) and patch any floating parts, wrong proportions, over-rounded edges, or seams before giving your final reply.',
  'Scene schema: { title, units: "cm"|"mm"|"m", environment: "studio"|"daylight"|"sun"|"sunset"|"night"|"dramatic"|"neon"|"blueprint", sun?: { azimuth, elevation } (sun, sunset, night; omit background there), background: "#121318", ground: { show, grid, color }, camera: { position:[x,y,z], target:[x,y,z], fov }, controls: [{ id, label, type:"range"|"color"|"boolean", value, min?, max?, step? }], materials: { name: { color, metalness, roughness, clearcoat?, transmission?, ior?, opacity?, emissive?, emissiveIntensity?, flatShading?, side?:"front"|"double", texture?:"wood"|"marble"|"brushedMetal"|"carbon"|"checker"|"fabric"|"concrete"|"grid"|"screen", screenText? } }, parts: [...] }.',
  'Part types (nestable via type:"group", children:[...]): box(size:[w,h,d]), roundedBox(size:[w,h,d], radius:0.008..0.025, smoothness:3), cylinder(radiusTop,radiusBottom,height,radialSegments:32,openEnded?), cone(radius,height), sphere(radius), capsule(radius,length), torus(radius,tube,arc?), ring(innerRadius,outerRadius), plane(size:[w,h]), lathe(points:[[r,y],...], segments:48), extrude(shape:[[x,y,r?],...], holes?, depth, bevelEnabled?, bevelThickness:0.006..0.015, bevelSize:0.006..0.015, bevelSegments:1..2), tube(path:[[x,y,z],...], radius), strut(from:[x,y,z], to:[x,y,z], radius, radiusFrom?, radiusTo?), sweep(profile:[[x,y,r?],...], path:[[x,y,z],...], closed?, steps:64), blob(balls:[[x,y,z,r],...], capsules?, blend, resolution:56 — organic forms only), surface(x,y,z expr in u,v in [0,1], slices:48, stacks:32), aura, particles, energyRing, pointLight, spotLight. Transforms: position:[x,y,z], rotation:[rxDeg,ryDeg,rzDeg] (DEGREES!), scale. Modifiers: deform:{axis,taper,twist,bend}, smooth:true|deg, mirror:"x"|"y"|"z" (true reflection), radialArray:{count,radius,axis,angleSpan,rotateItems} (radius>0 orbits part.position), linearArray:{count,offset:[dx,dy,dz]}, animate. Expressions like "$height * 0.5" bind to controls.',
  design3dMotionGuidance,
  design3dCraftGuidance,
  'Before the final reply on a realistic asset call design3d_render once and patch what the photo shows as flat, floating or toy-like.',
  'Craft rules: Mix taut flat planes & crisp machined chamfers (tiny bevels 0.006–0.015, bevelSegments 1–2; NEVER over-round thin plates/buttons/housings into puffy soap bars) with sculpted curves only where the real object curves. Build 20–60 well-structured parts in group assemblies (Primary massing -> Secondary functional parts, recessed pockets & shadow gaps -> Tertiary screws, vents, ports, rubber feet, LEDs). Use 4–7 contrasting PBR materials (matte polymer, dark grip, brushed metal, glossy accent, dark recessed backing #0a0b0e, glass/emissive). Axes: +X front, +Y up, Z width, floor y=0; extrude auto-centers along Z; use strut for angled rods/legs; compute exact mating coordinates with zero floating pieces.',
].join('\n');

module.exports = {
  DESIGN3D_PRESET_ENVIRONMENTS,
  DESIGN3D_SHADING_MODES,
  design3dInstructions,
  design3dToolDefinitions,
  design3dToolNames,
  design3dChatGuidance,
  defaultStarterScene,
  evalParamExpr,
  applyScenePatch,
};
