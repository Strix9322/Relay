// Relay's own "are you sure" window, in place of the system's grey box.
(() => {
  let asking = null; // one question at a time: a second one (a shortcut pressed again) is answered with no
  window.relayConfirm = function relayConfirm(message, { title = 'Are you sure?', ok = 'Continue', danger = false } = {}) {
    if (asking) return Promise.resolve(false);
    const make = (tag, props, ...children) => {
      const node = Object.assign(document.createElement(tag), props);
      node.append(...children);
      return node;
    };
    const cancel = make('button', { type: 'button', className: 'action-button' }, 'Cancel');
    const accept = make('button', { type: 'button', className: 'action-button primary' }, ok);
    const dialog = make('dialog', { className: 'modal relay-confirm' },
      make('h2', { id: 'relay-confirm-title' }, title),
      make('p', { id: 'relay-confirm-text' }, message),
      make('div', { className: 'relay-confirm-actions' }, cancel, accept));
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'relay-confirm-title');
    dialog.setAttribute('aria-describedby', 'relay-confirm-text');
    if (danger) dialog.dataset.danger = '';
    asking = new Promise((resolve) => {
      let answer = false;
      cancel.addEventListener('click', () => dialog.close());
      accept.addEventListener('click', () => { answer = true; dialog.close(); });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); }); // the backdrop
      dialog.addEventListener('close', () => { asking = null; dialog.remove(); resolve(answer); });
    });
    document.body.append(dialog);
    dialog.showModal();
    accept.focus();
    return asking;
  };
})();
