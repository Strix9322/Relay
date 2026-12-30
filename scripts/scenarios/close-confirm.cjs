// Closing an incognito chat asks first, in Relay's own dialog, and Cancel keeps the chat.
module.exports = async ({ js, until, wait, assert }) => {
  await js(`selectConversation({ title: 'Incognito chat', updatedAt: Date.now(), mode: 'code', incognito: true, messages: [{ role: 'user', content: 'secret' }, { role: 'assistant', content: 'ok' }], chatMessages: [] }); 0`);
  await wait(800);
  const press = () => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })); 0`);
  await press();
  await until(`document.querySelector('.relay-confirm[open]')`, 'the question');
  await js(`document.querySelector('.relay-confirm .action-button:not(.primary)').click()`);
  // The dialog answers on its `close` event, which comes a frame after it stops being open, and then removes itself.
  await until(`!document.querySelector('.relay-confirm')`, 'the question to go');
  assert.equal(await js(`Boolean(currentConversation.incognito)`), true, 'Cancel keeps the chat');
  await press();
  await until(`document.querySelector('.relay-confirm[open]')`, 'the question again');
  await js(`document.querySelector('.relay-confirm .primary').click()`);
  await until(`!currentConversation.incognito`, 'the chat to close');
};
