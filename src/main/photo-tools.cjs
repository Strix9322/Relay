'use strict';
// The AI's tools for Relay's Photo Editor (a layered, Photoshop-like editor; see renderer/photo-editor.js). The model
// works in small checked steps: read the document, run a batch of operations (each one validated, all undoable as one
// step), look at the result, fix what it sees, export.

const opList = [
  'new_document {width, height, background?: "#rrggbb"|"transparent" (default white)}',
  'open_image {path} (workspace PNG/JPEG/WebP/GIF/BMP; replaces the document)',
  'add_image {path | from: "last_generated", name?, x?, y?, width?, height?, fit?: "contain"|"cover"|"stretch", opacity?, blend?, rotate?} (adds a picture as a new layer; without width/height it keeps its size, shrunk to fit the canvas, and is centered; with an empty document it becomes the canvas)',
  'add_layer {name?, fill?: "#rrggbb"} (empty or filled layer the size of the canvas)',
  'text {text, x, y, size?: 48, color?: "#ffffff", font?: "Arial", weight?: "normal"|"bold", italic?, align?: "left"|"center"|"right", stroke_color?, stroke_width?, shadow?: {color, blur, x, y}, max_width?, line_height?: 1.2, letter_spacing?, name?, opacity?, blend?, rotate?} (x,y = the anchor of the top of the first line; align "center" centers on x, "right" ends at x; max_width wraps words; the result gives the real rendered bbox and text_box)',
  'fit_text {layer, max_width, max_height?} (re-renders a text layer made by "text" with a smaller size until it fits; with max_height the text also wraps at max_width; never enlarges)',
  'shape {kind: "rect"|"ellipse"|"line"|"arrow", x, y, width, height, fill?, stroke?, stroke_width?, radius?, shadow?, name?, opacity?, blend?, rotate?} (line/arrow go from (x,y) to (x+width, y+height); with neither fill nor stroke a rect/ellipse is black; fill "none" for outline only)',
  'gradient {x1, y1, x2, y2, stops: [["#000000", 0], ["#ffffff", 1]] (offsets 0-1, colors may have alpha), kind?: "linear"|"radial" (radial: center x1,y1, radius to x2,y2), layer?: "new"|<id>, name?, opacity?, blend?} (fills a new layer by default)',
  'select_layer {layer}',
  'update_layer {layer, name?, x?, y?, width?, height? (give only one of width/height to keep the aspect ratio), opacity? (0-100), visible?, blend? ("normal","multiply","screen","overlay","darken","lighten","color-dodge","color-burn","hard-light","soft-light","difference","exclusion","hue","saturation","color","luminosity"), rotate? (degrees), align_x? ("left"|"center"|"right" in the canvas), align_y? ("top"|"middle"|"bottom"), margin?}',
  'align {layers: [ids|names], to?: "canvas"|"selection"|<layer> (default canvas; "selection" = the bounds of the listed layers), horizontal?: "left"|"center"|"right", vertical?: "top"|"middle"|"bottom", margin?: 0} (moves layers by their VISIBLE pixels, so text and images line up exactly; prefer it over computing coordinates)',
  'distribute {layers: [ids|names], axis: "horizontal"|"vertical", gap?} (equal gaps between visible pixels; without gap the first and last stay and the rest spread evenly, with gap the first stays and the others follow)',
  'move_layer {layer, to: "up"|"down"|"top"|"bottom"}',
  'duplicate_layer {layer, name?}',
  'delete_layer {layer}',
  'merge_down {layer} (merges the layer into the one below it)',
  'flatten {} (one layer from everything visible)',
  'adjust {layer, brightness?: 100, contrast?: 100, saturation?: 100, hue?: 0 (degrees), blur?: 0 (px), sepia?: 0, grayscale?: 0, invert?: 0 (all percents except hue/blur), sharpen?: 0 (0-100), vignette?: 0 (0-100), temperature?: 0 (-100 cold .. 100 warm), exposure?: 0 (-100..100)} (bakes the result into the layer pixels)',
  'crop {x, y, width, height} (canvas and all layers)',
  'resize_canvas {width, height, anchor?: "center"|"top-left"|"top"|"top-right"|"left"|"right"|"bottom-left"|"bottom"|"bottom-right"} (more or less room, pixels unscaled)',
  'resize_image {width?, height?} (scales the whole document; one side alone keeps the aspect ratio)',
  'rotate {degrees: 90|180|270} (whole document)',
  'flip {layer?, direction: "horizontal"|"vertical"} (a layer, or the whole document without layer)',
  'clear_area {layer, x, y, width, height, shape?: "rect"|"ellipse", feather?: 0} (erases pixels to transparent)',
  'fill_area {layer, x, y, width, height, color, shape?: "rect"|"ellipse", feather?: 0}',
  'ai_edit {prompt, layer?: <id>|"visible", x?, y?, width?, height?, result?: "new_layer"|"replace"} (sends the layer, the whole visible picture, or a region of it to an image model with your instruction: retouch, change, restyle, add or remove things; the answer comes back fitted to the same place; for a region give all of x, y, width, height; "replace" needs a layer)',
  'ai_generate {prompt, x?, y?, width?, height?, name?, transparent?} (generates a new picture as a layer; default fills the canvas; transparent: true for a cut-out object)',
  'remove_background {layer} (AI cut-out: keeps the subject, the background becomes transparent; fails with a message, leaving the layer unchanged, when the image model cannot produce transparency)',
  'undo {steps?: 1} (must be the only step of its call)',
];

const photoToolDefinitions = [
  ['photo_read', 'Read the open Photo Editor document: canvas size, every layer from bottom to top (id, name, type, x, y, width, height, opacity, visible, blend, order, bbox = the box of its non-transparent pixels in canvas px, and for text layers the text, font, size and color), the selected layer id, and warnings (layers outside the canvas, low-contrast text, hidden or empty layers). Call it before editing a document you have not built yourself in this turn.',
    {}, []],
  ['photo_edit', 'Edit the picture in Relay\'s Photo Editor (a layered, Photoshop-like editor; opens it beside the chat when needed). Give a list of operations; they run in order and the whole batch is one undo step. Every step is checked before anything runs (a malformed step changes nothing and the error names the step and field); a step that fails while running stops the batch, the steps before it stay applied. Layers are named by id (from photo_read or from the result of an earlier step: every step that makes a layer returns its id and its bbox) or by exact name. Coordinates are canvas pixels from the top-left. The result lists what each step did, the document after the batch, and warnings you must act on (layers outside the canvas, low-contrast text, hidden or empty layers). Operations:\n- ' + opList.join('\n- '),
    {
      steps: { type: 'array', description: 'Operations in order: [{ "op": "new_document", "width": 1080, "height": 1080, "background": "#101820" }, { "op": "text", "text": "SALE", "x": 540, "y": 400, "size": 160, "align": "center", "weight": "bold" }]', items: { type: 'object' } },
      new_tab: { type: 'boolean', description: 'Only when the user asks for a separate new editor tab.' },
    }, ['steps']],
  ['photo_look', 'See the current picture of the Photo Editor (all visible layers, scaled to fit 1024 px) to check your work before you answer. With guides (the default for the whole picture) a light coordinate grid every 100 canvas px with labels, and a dashed box labelled "id name" around each visible layer are drawn on the returned image only (never on the document), so you can judge positions, margins and overlaps; the result gives scale (image px per canvas px). Optionally only one layer, or a region at full size to check details (set guides: true to draw them there too).',
    { layer: { type: 'string', description: 'Optional layer id or name: only that layer.' }, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' },
      guides: { type: 'boolean', description: 'Draw the grid and layer boxes. Default true for the whole picture, false for a region or one layer.' } }, []],
  ['photo_export', 'Save the picture (all visible layers) as an image file in the workspace.',
    { path: { type: 'string', description: 'Workspace path ending in .png, .jpg, .jpeg or .webp.' }, quality: { type: 'number', description: 'JPEG/WebP quality 0.5-1 (default 0.92).' } }, ['path']],
];
const photoToolNames = photoToolDefinitions.map(([name]) => name);

const photoChatGuidance = [
  "PHOTO EDITOR: Relay has a layered, Photoshop-like Photo Editor (photo_read, photo_edit, photo_look, photo_export). Use it whenever the user wants to edit, retouch, compose, design or annotate a picture (posters, thumbnails, banners, collages, photo fixes, text on images, mockups).",
  "Work like a careful designer, in checked steps: (1) photo_read when a document is already open; (2) one photo_edit batch for a coherent group of changes (background, images, shapes, text); (3) ALWAYS photo_look after a layout batch: its guides (on by default) draw a coordinate grid and each layer's box on the picture) and compare with the request: alignment, margins, contrast, legibility, nothing cut off or overlapping by mistake; (4) fix with another photo_edit (update_layer to move or resize, never rebuild what is fine); (5) photo_export only when the user wants a file.",
  "Do not compute positions by hand when an operation can do it: use align (to the canvas, to a layer or to each other, with a margin) and distribute (equal gaps) on layers you already made, update_layer align_x/align_y to put one layer in the canvas, and fit_text (or text with max_width) so text fits its box. They work on the visible pixels, so results are exact. Every step that makes a layer returns its bbox (the real pixel box) and text steps return the real rendered size: use those numbers for the next steps.",
  "Act on the warnings at the end of every edit result: a layer outside the canvas, text with low contrast against what is under it (give it a lighter or darker color, a stroke, a shadow, or a semi-transparent shape beneath), a layer hidden under others, an empty layer. Fix them in the next batch and look again; do not tell the user the picture is finished while a warning stands unless you explain why it is intended.",
  "Keep things on separate, well-named layers (Background, Photo, Title, Subtitle, Logo ...) so they stay editable. Centre text with x = canvas width / 2 and align \"center\" (or align). Leave safe margins (about 5 % of the width). Text over a photo needs contrast of at least 3:1.",
  "For changes that need real image understanding (remove an object, change the sky, retouch skin, restyle, extend), use ai_edit with a precise instruction, on a region when the change is local; ai_generate makes new picture content; remove_background cuts out the subject. Prefer the plain operations (adjust, crop, text, shapes) when they can do the job: they are exact and instant.",
  "If a step fails, read the error, fix only that step and continue; never repeat a whole batch that partly succeeded.",
  'PHOTO EDITOR: Relay has a layered, Photoshop-like Photo Editor (photo_read, photo_edit, photo_look, photo_export). Use it whenever the user wants to edit, retouch, compose, design or annotate a picture (posters, thumbnails, banners, collages, photo fixes, text on images, mockups).',
  'Work like a careful designer, in checked steps: (1) photo_read when a document is already open; (2) one photo_edit batch for a coherent group of changes (build the layout: background, images, shapes, text) using exact pixel coordinates you computed from the canvas size; (3) photo_look and compare with the request: alignment, margins, contrast, legibility, nothing cut off or overlapping by mistake; (4) fix with another photo_edit (update_layer to move or resize, never rebuild what is fine); (5) photo_export only when the user wants a file.',
  'Keep things on separate, well-named layers (Background, Photo, Title, Subtitle, Logo …) so they stay editable. Centre text by giving x = canvas width / 2 with align "center". Leave safe margins (about 5 % of the width). Text over a photo needs contrast: a shadow, a stroke, or a semi-transparent shape under it.',
  'For changes that need real image understanding (remove an object, change the sky, retouch skin, restyle, extend), use ai_edit with a precise instruction, on a region when the change is local; ai_generate makes new picture content; remove_background cuts out the subject. Prefer the plain operations (adjust, crop, text, shapes) when they can do the job: they are exact and instant.',
  'If a step fails, read the error, fix only that step and continue; never repeat a whole batch that partly succeeded.',
].join('\n');

// The file formats photo_export writes: { ext, format, mime } for a path, or { error } for one that is not an image path.
function photoExportFormat(file) {
  const ext = /\.([a-z0-9]+)$/i.exec(String(file ?? '').trim())?.[1]?.toLowerCase();
  if (ext === 'png') return { ext, format: 'png', mime: 'image/png' };
  if (ext === 'jpg' || ext === 'jpeg') return { ext, format: 'jpeg', mime: 'image/jpeg' };
  if (ext === 'webp') return { ext, format: 'webp', mime: 'image/webp' };
  return { error: 'The file name must end in .png, .jpg, .jpeg or .webp.' };
}

// What the bytes really are ('png', 'jpeg', 'webp' or null), so a file is never written under the wrong extension.
function sniffImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// photo_export / photo_edit labels shown in the chat.
function photoLabel(name, result) {
  if (result?.error) return 'Failed';
  if (name === 'photo_read') return 'Read Document';
  if (name === 'photo_look') return 'Looked at the Picture';
  if (name === 'photo_export') return 'Saved Image' + (result?.saved ? ' ' + result.saved : '');
  const count = Array.isArray(result?.done) ? result.done.length : 0;
  return 'Edited' + (count ? ' (' + count + (count === 1 ? ' step)' : ' steps)') : '');
}

module.exports = { photoToolDefinitions, photoToolNames, photoChatGuidance, photoExportFormat, sniffImage, photoLabel };
