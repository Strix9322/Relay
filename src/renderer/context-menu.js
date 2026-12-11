// Right-click menus: text fields, selected text, pictures, messages and code in the chat, and the actions the
// browser panel's own menu sends back ("Add image to chat" and friends).
(() => {
  const menu = document.createElement('div');
  menu.id = 'context-menu';
  menu.setAttribute('popover', 'manual');
  menu.setAttribute('role', 'menu');
  document.body.append(menu);

  const icon = (name) => { const node = document.createElement('i'); node.className = 'ph ph-' + name; node.setAttribute('aria-hidden', 'true'); return node; };
  const close = () => { if (menu.matches(':popover-open')) menu.hidePopover(); menu.replaceChildren(); };
  const say = (text) => { if (typeof showToast === 'function') showToast(text); else setChatStatus(text); };

  function insertIntoComposer(text, { quote = false } = {}) {
    const block = quote ? text.trim().split('\n').map((line) => '> ' + line).join('\n') + '\n\n' : text;
    const before = promptField.value;
    const gap = before && !before.endsWith('\n') ? (quote ? '\n\n' : '\n') : '';
    promptField.value = before + gap + block;
    promptField.dispatchEvent(new Event('input'));
    promptField.focus();
    promptField.setSelectionRange(promptField.value.length, promptField.value.length);
  }

  async function attachPicture(blob, name) {
    try {
      const file = new File([blob], name, { type: blob.type });
      checkAttachmentLimits([...attachedFiles, file]);
      addAttachment(file);
      updateComposer?.();
      promptField.focus();
      say('Added to the message');
    } catch (error) { say(aiError(error)); }
  }

  // Clipboard images must be PNG.
  async function toPng(blob) {
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob((png) => png ? resolve(png) : reject(new Error('Could not convert the image.')), 'image/png'));
  }

  const pictureName = (image, blob) => {
    const base = (image.alt && image.alt !== 'Generated image' ? image.alt : 'image').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w.-]+/g, '_').slice(0, 40) || 'image';
    return base + '.' + (blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1] || 'png');
  };

  function itemsFor(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return [];
    const editorItems = window.relayEditor?.contextMenu?.(target, event);
    if (editorItems?.length) return editorItems;
    const items = [];
    const sep = () => { if (items.length && items.at(-1) !== '-') items.push('-'); };
    const field = target.closest('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])');
    const selection = String(getSelection()?.toString() ?? '');

    if (field) {
      const start = field.selectionStart ?? 0, end = field.selectionEnd ?? 0;
      const selected = start !== end;
      const editable = !field.readOnly && !field.disabled;
      items.push(
        { label: 'Cut', icon: 'scissors', disabled: !selected || !editable, run: async () => { await navigator.clipboard.writeText(field.value.slice(start, end)); field.setRangeText('', start, end, 'start'); field.dispatchEvent(new Event('input', { bubbles: true })); } },
        { label: 'Copy', icon: 'copy', disabled: !selected, run: () => navigator.clipboard.writeText(field.value.slice(start, end)) },
        { label: 'Paste', icon: 'clipboard-text', disabled: !editable, run: async () => {
          if (field === promptField && navigator.clipboard?.read) {
            try {
              const entries = await navigator.clipboard.read();
              const pictures = [];
              for (const entry of entries) {
                const imgType = entry.types.find((type) => /^image\/(?:png|jpeg|webp|gif)$/.test(type));
                if (!imgType) continue;
                const blob = await entry.getType(imgType);
                const ext = imgType === 'image/jpeg' ? 'jpg' : imgType.split('/')[1] || 'png';
                pictures.push(new File([blob], `screenshot.${ext}`, { type: imgType }));
              }
              if (pictures.length && typeof acceptFiles === 'function' && acceptFiles(pictures)) return;
            } catch { /* fall back to text paste */ }
          }
          const text = await navigator.clipboard.readText();
          field.focus();
          field.setRangeText(text, start, end, 'end');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        } },
        { label: 'Select all', icon: 'selection-all', run: () => { field.focus(); field.select(); } });
      return items;
    }

    const image = target.closest('img');
    if (image && image.src && !image.closest('#browser-panel') && (image.closest('.chat-message, #image-workspace, .attachments, #attachments'))) {
      // The page may not fetch() blob: addresses (strict CSP), so the picture is redrawn onto a canvas.
      const blobOf = () => new Promise((resolve, reject) => {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        canvas.getContext('2d').drawImage(image, 0, 0);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not read the image.')), 'image/png');
      });
      items.push(
        { label: 'Add to chat', icon: 'paperclip', run: async () => { const blob = await blobOf(); await attachPicture(blob, pictureName(image, blob)); } },
        { label: 'Copy image', icon: 'copy', run: async () => { const png = await toPng(await blobOf()); await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); say('Image copied'); } },
        { label: 'Save image', icon: 'download-simple', run: async () => { const blob = await blobOf(); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = pictureName(image, blob); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 2000); } });
      return items;
    }

    const inChat = target.closest('#chat-log');
    if (selection.trim() && (inChat || target.closest('#results-panel, #file-editor'))) {
      items.push({ label: 'Copy', icon: 'copy', run: () => navigator.clipboard.writeText(selection) });
      if (inChat) items.push({ label: 'Quote in message', icon: 'quotes', run: () => insertIntoComposer(selection, { quote: true }) });
      return items;
    }

    const code = target.closest('pre');
    const row = target.closest('.chat-message');
    if (code) items.push({ label: 'Copy code', icon: 'code', run: () => navigator.clipboard.writeText(code.innerText.replace(/\n$/, '')) });
    if (row) {
      const body = row.querySelector('.message-body');
      const text = (body?.innerText ?? '').trim();
      if (text) {
        sep();
        items.push({ label: 'Copy message', icon: 'copy', run: () => navigator.clipboard.writeText(text) },
          { label: 'Quote in message', icon: 'quotes', run: () => insertIntoComposer(text, { quote: true }) });
      }
      const action = (label) => row.querySelector(`.message-action[aria-label="${label}"]`);
      for (const [label, name, symbol] of [['Regenerate', 'Regenerate', 'arrows-clockwise'], ['Edit and resend', 'Edit and resend', 'pencil-simple']]) {
        const button = action(label);
        if (button) items.push({ label: name, icon: symbol, run: () => button.click() });
      }
    }
    return items;
  }

  function open(items, x, y) {
    menu.replaceChildren(...items.map((item) => {
      if (item === '-') { const line = document.createElement('hr'); return line; }
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.disabled = Boolean(item.disabled);
      button.append(icon(item.icon), item.label);
      if (item.hint) {
        const hint = document.createElement('kbd');
        hint.textContent = item.hint;
        button.append(hint);
      }
      if (item.onClose) {
        const closeBtn = document.createElement('span');
        closeBtn.className = 'menu-close';
        closeBtn.setAttribute('role', 'button');
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.title = 'Close';
        closeBtn.append(icon('x'));
        closeBtn.addEventListener('click', async (event) => {
          event.stopPropagation();
          close();
          try { await item.onClose(); } catch (error) { say(aiError(error)); }
        });
        button.append(closeBtn);
      }
      button.addEventListener('click', async () => {
        close();
        try { await item.run(); } catch (error) { say(aiError(error)); }
      });
      return button;
    }));
    menu.showPopover();
    const box = menu.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - box.width - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - box.height - 6)) + 'px';
    menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  window.openRelayContextMenu = (items, x, y) => {
    close();
    open(items, x, y);
  };
  function handleContextMenu(event) {
    if (event.target instanceof Element && event.target.closest('#whiteboard-panel canvas, #board-canvas')) return;
    const items = itemsFor(event);
    if (!items.length) { close(); return; }
    event.preventDefault();
    close();
    open(items, event.clientX, event.clientY);
  }
  document.addEventListener('contextmenu', handleContextMenu);
  document.addEventListener('contextmenu', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('#editor-monaco, #editor-split')) return;
    // Monaco handles the event within its editor, before it can bubble to the document.
    event.stopPropagation();
    handleContextMenu(event);
  }, true);
  document.addEventListener('pointerdown', (event) => { if (!menu.contains(event.target)) close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  document.addEventListener('scroll', (event) => { if (!menu.contains(event.target)) close(); }, true);
  document.addEventListener('keydown', (event) => {
    if (!menu.matches(':popover-open')) return;
    if (event.key === 'Escape') { close(); event.preventDefault(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    event.preventDefault();
  });

  // Actions chosen in the browser panel's right-click menu.
  window.relayBrowser?.onContextAction?.(async (action) => {
    if (action.type === 'image') {
      const bytes = Uint8Array.fromBase64(action.data);
      await attachPicture(new Blob([bytes], { type: action.mime }), action.name);
    } else if (action.type === 'text') {
      insertIntoComposer(action.text, { quote: true });
    } else if (action.type === 'link') {
      insertIntoComposer(action.text ? `${action.text} ${action.url}` : action.url);
    } else if (action.type === 'page') {
      insertIntoComposer(action.title ? `${action.title} ${action.url}` : action.url);
    } else if (action.type === 'error') say(action.message);
  });
})();
