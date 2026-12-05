// The office editors of Relay (spreadsheets and documents). Built into vendor/office/office.js by build.cjs.
// The spreadsheet editor of Relay: Univer Sheets (Apache-2.0) with the free presets. Built into vendor/office/sheets.js by build.cjs.
import { defaultTheme } from '@univerjs/themes';
import { createExcel } from './excel.js';
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import sheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US';
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting';
import sheetsConditionalFormattingEnUS from '@univerjs/preset-sheets-conditional-formatting/locales/en-US';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import sheetsDataValidationEnUS from '@univerjs/preset-sheets-data-validation/locales/en-US';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import sheetsFilterEnUS from '@univerjs/preset-sheets-filter/locales/en-US';
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort';
import sheetsSortEnUS from '@univerjs/preset-sheets-sort/locales/en-US';
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace';
import sheetsFindReplaceEnUS from '@univerjs/preset-sheets-find-replace/locales/en-US';
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note';
import sheetsNoteEnUS from '@univerjs/preset-sheets-note/locales/en-US';
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link';
import sheetsHyperLinkEnUS from '@univerjs/preset-sheets-hyper-link/locales/en-US';
import { UniverSheetsDrawingPreset } from '@univerjs/preset-sheets-drawing';
import sheetsDrawingEnUS from '@univerjs/preset-sheets-drawing/locales/en-US';
import { ArrangeTypeEnum, CommandType, DrawingTypeEnum, ICommandService, UserManagerService, generateRandomId } from '@univerjs/core';
import { ContextMenuGroup, ContextMenuPosition, IMenuManagerService, MenuItemType } from '@univerjs/ui';
import { IDrawingManagerService } from '@univerjs/drawing';
import { ImageResetSizeOperation, OpenImageCropOperation } from '@univerjs/drawing-ui';
import { ISheetDrawingService, InsertSheetDrawingCommand, RemoveSheetDrawingCommand, SetDrawingArrangeCommand, SetSheetDrawingCommand } from '@univerjs/sheets-drawing';
import { DeleteDrawingsCommand, EditSheetDrawingOperation } from '@univerjs/sheets-drawing-ui';
import { map, startWith } from 'rxjs';
import { ask, inform } from './ui.js';
import { UniverSheetsThreadCommentPreset } from '@univerjs/preset-sheets-thread-comment';
import sheetsThreadCommentEnUS from '@univerjs/preset-sheets-thread-comment/locales/en-US';
import '@univerjs/preset-sheets-thread-comment/lib/index.css';
import { UniverSheetsTablePreset } from '@univerjs/preset-sheets-table';
import sheetsTableEnUS from '@univerjs/preset-sheets-table/locales/en-US';

import '@univerjs/preset-sheets-core/lib/index.css';
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import '@univerjs/preset-sheets-filter/lib/index.css';
import '@univerjs/preset-sheets-sort/lib/index.css';
import '@univerjs/preset-sheets-find-replace/lib/index.css';
import '@univerjs/preset-sheets-note/lib/index.css';
import '@univerjs/preset-sheets-hyper-link/lib/index.css';
import '@univerjs/preset-sheets-drawing/lib/index.css';
import '@univerjs/preset-sheets-table/lib/index.css';

// Excel's green and greys; in the dark mode the engine turns the greys round itself.
const excelTheme = { ...defaultTheme,
  primary: { 50: '#E6F4EC', 100: '#CDE9D9', 200: '#9FD3B6', 300: '#70BD92', 400: '#47AB74', 500: '#2E9D62', 600: '#21A366', 700: '#107C41', 800: '#0B5C30', 900: '#073D20' },
  gray: { ...defaultTheme.gray, 50: '#DADADA', 200: '#CDCDCD', 600: '#484644', 700: '#333333', 800: '#292929', 900: '#1F1F1F', 1000: '#141414' } };

function dataUrlToFile(dataUrl, name = 'picture.png') {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(String(dataUrl ?? ''));
  if (!match) return null;
  const mime = match[1];
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'png';
  const safeName = /\.\w+$/.test(name) ? name : name + '.' + ext;
  return new File([bytes], safeName, { type: mime });
}

async function copyImageToSystemClipboard(source) {
  if (!source || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return;
  try {
    const res = await fetch(source);
    const blob = await res.blob();
    let pngBlob = blob;
    if (blob.type !== 'image/png') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    }
    if (pngBlob) await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  } catch { /* clipboard write optional */ }
}

function registerDrawingContextMenu(univer, univerAPI) {
  const injector = univer.__getInjector();
  const commandService = injector.get(ICommandService);
  const menuManagerService = injector.get(IMenuManagerService);
  const drawingManagerService = injector.get(IDrawingManagerService);
  const sheetDrawingService = injector.get(ISheetDrawingService);

  const focused = () => {
    const list = sheetDrawingService.getFocusDrawings?.() ?? drawingManagerService.getFocusDrawings?.() ?? [];
    return list.filter(Boolean);
  };
  const primaryImage = () => focused().find((d) => d.drawingType === DrawingTypeEnum.DRAWING_IMAGE) ?? null;

  const commands = [
    {
      id: 'relay.drawing.cut',
      type: CommandType.OPERATION,
      handler: async () => {
        const list = focused();
        if (!list.length) return false;
        const img = primaryImage();
        if (img?.source) void copyImageToSystemClipboard(img.source);
        await commandService.executeCommand('univer.command.cut').catch(() => false);
        const stillThere = list.filter((d) => sheetDrawingService.getDrawingByParam({ unitId: d.unitId, subUnitId: d.subUnitId, drawingId: d.drawingId }));
        if (stillThere.length) {
          commandService.syncExecuteCommand(RemoveSheetDrawingCommand.id, {
            unitId: stillThere[0].unitId,
            drawings: stillThere.map(({ unitId, subUnitId, drawingId, drawingType }) => ({ unitId, subUnitId, drawingId, drawingType })),
          });
        }
        return true;
      },
    },
    {
      id: 'relay.drawing.copy',
      type: CommandType.OPERATION,
      handler: async () => {
        const list = focused();
        if (!list.length) return false;
        const img = primaryImage();
        if (img?.source) void copyImageToSystemClipboard(img.source);
        await commandService.executeCommand('univer.command.copy').catch(() => false);
        return true;
      },
    },
    {
      id: 'relay.drawing.duplicate',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        const clones = list.map((entry) => {
          const copy = structuredClone(entry);
          copy.drawingId = generateRandomId(10);
          delete copy.groupId;
          if (copy.transform) copy.transform = { ...copy.transform, left: (copy.transform.left ?? 0) + 24, top: (copy.transform.top ?? 0) + 24 };
          if (copy.sheetTransform?.from) copy.sheetTransform.from = { ...copy.sheetTransform.from, columnOffset: (copy.sheetTransform.from.columnOffset ?? 0) + 24, rowOffset: (copy.sheetTransform.from.rowOffset ?? 0) + 24 };
          if (copy.sheetTransform?.to) copy.sheetTransform.to = { ...copy.sheetTransform.to, columnOffset: (copy.sheetTransform.to.columnOffset ?? 0) + 24, rowOffset: (copy.sheetTransform.to.rowOffset ?? 0) + 24 };
          return copy;
        });
        return commandService.syncExecuteCommand(InsertSheetDrawingCommand.id, { unitId: list[0].unitId, drawings: clones });
      },
    },
    {
      id: 'relay.drawing.delete',
      type: CommandType.OPERATION,
      handler: () => commandService.executeCommand(DeleteDrawingsCommand.id),
    },
    {
      id: 'relay.drawing.place-in-cell',
      type: CommandType.OPERATION,
      handler: async () => {
        const img = primaryImage();
        if (!img?.source) return false;
        const wb = univerAPI.getActiveWorkbook();
        const ws = wb?.getSheetBySheetId?.(img.subUnitId) ?? wb?.getActiveSheet?.();
        if (!ws) return false;
        const from = img.sheetTransform?.from ?? img.axisAlignSheetTransform?.from;
        const activeRange = wb.getActiveRange?.()?.getRange?.();
        const row = Number.isInteger(from?.row) ? from.row : (activeRange?.startRow ?? 0);
        const col = Number.isInteger(from?.column) ? from.column : (activeRange?.startColumn ?? 0);
        const range = ws.getRange(row, col);
        const fileOrUrl = String(img.source).startsWith('data:') ? dataUrlToFile(img.source, img.title || 'picture') : img.source;
        if (!fileOrUrl) return false;
        const placed = await range.insertCellImageAsync(fileOrUrl);
        if (placed) {
          commandService.syncExecuteCommand(RemoveSheetDrawingCommand.id, {
            unitId: img.unitId,
            drawings: [{ unitId: img.unitId, subUnitId: img.subUnitId, drawingId: img.drawingId, drawingType: img.drawingType }],
          });
        }
        return Boolean(placed);
      },
    },
    {
      id: 'relay.drawing.alt-text',
      type: CommandType.OPERATION,
      handler: async () => {
        const target = focused()[0];
        if (!target) return false;
        const answer = await ask({
          title: 'Alt Text',
          fields: [
            { name: 'title', label: 'Title', value: target.title ?? '' },
            { name: 'description', label: 'Description', type: 'area', value: target.description ?? '' },
          ],
          ok: 'Save',
        });
        if (!answer) return false;
        return commandService.syncExecuteCommand(SetSheetDrawingCommand.id, {
          unitId: target.unitId,
          drawings: [{ ...target, title: String(answer.title ?? ''), description: String(answer.description ?? '') }],
        });
      },
    },
    {
      id: 'relay.drawing.crop',
      type: CommandType.OPERATION,
      handler: () => {
        const img = primaryImage();
        if (!img) return false;
        return commandService.executeCommand(OpenImageCropOperation.id, { unitId: img.unitId, subUnitId: img.subUnitId, drawingId: img.drawingId });
      },
    },
    {
      id: 'relay.drawing.flip-h',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.executeCommand('sheet.command.toggle-flip-drawings', {
          unitId: list[0].unitId,
          flipH: true,
          drawings: list.map(({ unitId, subUnitId, drawingId }) => ({ unitId, subUnitId, drawingId })),
        });
      },
    },
    {
      id: 'relay.drawing.flip-v',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.executeCommand('sheet.command.toggle-flip-drawings', {
          unitId: list[0].unitId,
          flipV: true,
          drawings: list.map(({ unitId, subUnitId, drawingId }) => ({ unitId, subUnitId, drawingId })),
        });
      },
    },
    {
      id: 'relay.drawing.reset-size',
      type: CommandType.OPERATION,
      handler: () => {
        const img = primaryImage();
        if (!img) return false;
        return commandService.executeCommand(ImageResetSizeOperation.id, [{ unitId: img.unitId, subUnitId: img.subUnitId, drawingId: img.drawingId }]);
      },
    },
    {
      id: 'relay.drawing.format',
      type: CommandType.OPERATION,
      handler: () => {
        const img = primaryImage();
        if (!img) return false;
        return commandService.executeCommand(EditSheetDrawingOperation.id, { unitId: img.unitId, subUnitId: img.subUnitId, drawingId: img.drawingId });
      },
    },
    {
      id: 'relay.drawing.save-picture',
      type: CommandType.OPERATION,
      handler: async () => {
        const img = primaryImage();
        if (!img?.source) return false;
        try {
          let base64 = '';
          let ext = 'png';
          const match = /^data:image\/([^;]+);base64,(.+)$/i.exec(String(img.source));
          if (match) {
            ext = match[1].toLowerCase().replace('jpeg', 'jpg');
            base64 = match[2];
          } else {
            const res = await fetch(img.source);
            const blob = await res.blob();
            ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
            base64 = new Uint8Array(await blob.arrayBuffer()).toBase64();
          }
          if (window.relayOfficeFiles?.save) {
            await window.relayOfficeFiles.save({ path: null, title: img.title || 'Picture', extension: ext, data: base64, saveAs: true });
          } else {
            const a = document.createElement('a');
            a.href = img.source;
            a.download = (img.title || 'Picture') + '.' + ext;
            a.click();
          }
          return true;
        } catch (error) {
          await inform('Save picture', String(error?.message ?? error));
          return false;
        }
      },
    },
    {
      id: 'relay.drawing.front',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.syncExecuteCommand(SetDrawingArrangeCommand.id, { unitId: list[0].unitId, subUnitId: list[0].subUnitId, drawingIds: list.map((d) => d.drawingId), arrangeType: ArrangeTypeEnum.front });
      },
    },
    {
      id: 'relay.drawing.forward',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.syncExecuteCommand(SetDrawingArrangeCommand.id, { unitId: list[0].unitId, subUnitId: list[0].subUnitId, drawingIds: list.map((d) => d.drawingId), arrangeType: ArrangeTypeEnum.forward });
      },
    },
    {
      id: 'relay.drawing.back',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.syncExecuteCommand(SetDrawingArrangeCommand.id, { unitId: list[0].unitId, subUnitId: list[0].subUnitId, drawingIds: list.map((d) => d.drawingId), arrangeType: ArrangeTypeEnum.back });
      },
    },
    {
      id: 'relay.drawing.backward',
      type: CommandType.OPERATION,
      handler: () => {
        const list = focused();
        if (!list.length) return false;
        return commandService.syncExecuteCommand(SetDrawingArrangeCommand.id, { unitId: list[0].unitId, subUnitId: list[0].subUnitId, drawingIds: list.map((d) => d.drawingId), arrangeType: ArrangeTypeEnum.backward });
      },
    },
  ];
  for (const cmd of commands) {
    try { commandService.registerCommand(cmd); } catch { /* already registered */ }
  }

  const hasFocus$ = (accessor) => {
    const svc = accessor.get(IDrawingManagerService);
    return svc.focus$.pipe(startWith(svc.getFocusDrawings()), map((list) => list.length === 0));
  };
  const imageOnlyHidden$ = (accessor) => {
    const svc = accessor.get(IDrawingManagerService);
    return svc.focus$.pipe(startWith(svc.getFocusDrawings()), map((list) => !list.some((d) => d.drawingType === DrawingTypeEnum.DRAWING_IMAGE)));
  };
  const buttonFactory = (id, title, { icon, imageOnly = false } = {}) => (accessor) => ({
    id,
    type: MenuItemType.BUTTON,
    ...(icon && { icon }),
    title,
    hidden$: imageOnly ? imageOnlyHidden$(accessor) : hasFocus$(accessor),
  });
  const submenuFactory = (id, title, icon) => (accessor) => ({
    id,
    type: MenuItemType.SUBITEMS,
    icon,
    title,
    hidden$: hasFocus$(accessor),
  });

  menuManagerService.mergeMenu({
    [ContextMenuPosition.DRAWING]: {
      [ContextMenuGroup.QUICK]: {
        'relay.drawing.cut': { order: 0, menuItemFactory: buttonFactory('relay.drawing.cut', 'relayDrawing.cut', { icon: 'CutIcon' }) },
        'relay.drawing.copy': { order: 1, menuItemFactory: buttonFactory('relay.drawing.copy', 'relayDrawing.copy', { icon: 'CopyDoubleIcon' }) },
        'relay.drawing.duplicate': { order: 2, menuItemFactory: buttonFactory('relay.drawing.duplicate', 'relayDrawing.duplicate', { icon: 'CopyDoubleIcon' }) },
        'relay.drawing.delete': { order: 3, menuItemFactory: buttonFactory('relay.drawing.delete', 'relayDrawing.delete') },
      },
      [ContextMenuGroup.FORMAT]: {
        'relay.drawing.place-in-cell': { order: 0, menuItemFactory: buttonFactory('relay.drawing.place-in-cell', 'relayDrawing.placeInCell', { icon: 'AddImageIcon', imageOnly: true }) },
        'relay.drawing.alt-text': { order: 1, menuItemFactory: buttonFactory('relay.drawing.alt-text', 'relayDrawing.altText') },
        'relay.drawing.crop': { order: 2, menuItemFactory: buttonFactory('relay.drawing.crop', 'relayDrawing.crop', { imageOnly: true }) },
        'relay.drawing.flip-h': { order: 3, menuItemFactory: buttonFactory('relay.drawing.flip-h', 'relayDrawing.flipH', { icon: 'HorizontallyIcon', imageOnly: true }) },
        'relay.drawing.flip-v': { order: 4, menuItemFactory: buttonFactory('relay.drawing.flip-v', 'relayDrawing.flipV', { icon: 'VerticalCenterIcon', imageOnly: true }) },
        'relay.drawing.reset-size': { order: 5, menuItemFactory: buttonFactory('relay.drawing.reset-size', 'relayDrawing.resetSize', { imageOnly: true }) },
        'relay.drawing.format': { order: 6, menuItemFactory: buttonFactory('relay.drawing.format', 'relayDrawing.formatPicture', { imageOnly: true }) },
        'relay.drawing.save-picture': { order: 7, menuItemFactory: buttonFactory('relay.drawing.save-picture', 'relayDrawing.savePicture', { icon: 'DownloadImageIcon', imageOnly: true }) },
      },
      [ContextMenuGroup.LAYOUT]: {
        'relay.drawing.front-menu': {
          order: 0,
          menuItemFactory: submenuFactory('relay.drawing.front-menu', 'relayDrawing.bringToFront', 'TopmostIcon'),
          'relay.drawing.front': { order: 0, menuItemFactory: () => ({ id: 'relay.drawing.front', type: MenuItemType.BUTTON, icon: 'TopmostIcon', title: 'drawing-ui.image-panel.arrange.front' }) },
          'relay.drawing.forward': { order: 1, menuItemFactory: () => ({ id: 'relay.drawing.forward', type: MenuItemType.BUTTON, icon: 'MoveUpIcon', title: 'drawing-ui.image-panel.arrange.forward' }) },
        },
        'relay.drawing.back-menu': {
          order: 1,
          menuItemFactory: submenuFactory('relay.drawing.back-menu', 'relayDrawing.sendToBack', 'BottomIcon'),
          'relay.drawing.back': { order: 0, menuItemFactory: () => ({ id: 'relay.drawing.back', type: MenuItemType.BUTTON, icon: 'BottomIcon', title: 'drawing-ui.image-panel.arrange.back' }) },
          'relay.drawing.backward': { order: 1, menuItemFactory: () => ({ id: 'relay.drawing.backward', type: MenuItemType.BUTTON, icon: 'MoveDownIcon', title: 'drawing-ui.image-panel.arrange.backward' }) },
        },
      },
    },
  });
}

// One editor per container: Excel's shell (excel.js) around the grid. Returns the handle Relay's panel uses.
function createSheetEditor(container, workbookData, options = {}) {
  const root = typeof container === 'string' ? document.getElementById(container) : container;
  return createExcel(root, options, (host) => {
    const { univer, univerAPI } = createUniver({
      theme: excelTheme,
      darkMode: true,
      locale: LocaleType.EN_US,
      locales: {
        [LocaleType.EN_US]: mergeLocales(
          sheetsCoreEnUS, sheetsConditionalFormattingEnUS, sheetsDataValidationEnUS, sheetsFilterEnUS, sheetsSortEnUS,
          sheetsFindReplaceEnUS, sheetsNoteEnUS, sheetsHyperLinkEnUS, sheetsDrawingEnUS, sheetsTableEnUS, sheetsThreadCommentEnUS,
          {
            ribbon: { start: 'Home', formulas: 'Formulas', data: 'Data', view: 'View', insert: 'Insert' },
            // The cell's error note shows a red icon already: the reason needs no trailing "error".
            'sheets-formula-ui': { error: { divByZero: 'Divide by zero', name: 'Invalid name', value: 'Wrong type of value', num: 'Invalid number', na: 'Value not available', cycle: 'Circular reference', ref: 'Invalid cell reference', calc: 'Calculation failed', null: 'Ranges do not intersect' } },
            relayDrawing: {
              cut: 'Cut',
              copy: 'Copy',
              duplicate: 'Duplicate',
              delete: 'Delete',
              placeInCell: 'Place in Cell',
              altText: 'Alt Text…',
              crop: 'Crop',
              flipH: 'Flip Horizontal',
              flipV: 'Flip Vertical',
              resetSize: 'Reset Size',
              formatPicture: 'Format Picture…',
              savePicture: 'Save as Picture…',
              bringToFront: 'Bring To Front',
              sendToBack: 'Send To Back',
            },
          },
        ),
      },
      presets: [
        UniverSheetsCorePreset({ container: host, header: true, toolbar: false, footer: false }),
        UniverSheetsConditionalFormattingPreset(),
        UniverSheetsDataValidationPreset(),
        UniverSheetsFilterPreset(),
        UniverSheetsSortPreset(),
        UniverSheetsFindReplacePreset(),
        UniverSheetsNotePreset(),
        UniverSheetsThreadCommentPreset(),
        UniverSheetsHyperLinkPreset(),
        UniverSheetsDrawingPreset(),
        UniverSheetsTablePreset(),
      ],
    });
    try { const users = univer.__getInjector().get(UserManagerService); users.setCurrentUser({ ...users.getCurrentUser(), name: 'You' }); users.addUser({ userID: 'AI', name: 'AI', avatar: '' }); } catch { /* comments then have no name */ }
    try { registerDrawingContextMenu(univer, univerAPI); } catch (error) { console.error('drawing context menu', error); }
    const workbook = univerAPI.createWorkbook(workbookData ?? {});
    return { univer, univerAPI, workbook, drawingServices: { ISheetDrawingService, ICommandService, SetDrawingArrangeCommand, SetSheetDrawingCommand, RemoveSheetDrawingCommand, ArrangeTypeEnum, DrawingTypeEnum } };
  });
}

window.relayUniver = { createSheetEditor };

import { fromXlsx, toXlsx } from './xlsx.js';
window.relayXlsx = { fromXlsx, toXlsx };

// ---------- documents (Word-style editor) ----------
import { createWordEditor, toDocx, fromDocx, defaultMeta } from './word.js';
window.relayWord = { createWordEditor, toDocx, fromDocx, defaultMeta };

// ---------- presentations (PowerPoint-style editor) ----------
import { createSlideEditor, blankDeck, newSlide, newText, layoutElements, themes as slideThemes } from './slides.js';
import { toPptx, fromPptx } from './pptx.js';
window.relaySlides = { createSlideEditor, blankDeck, newSlide, newText, layoutElements, themes: slideThemes, toPptx, fromPptx };
