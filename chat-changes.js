// Which of the workspace's changed files belong to one chat. Checkpoints are per workspace and several chats share it,
// so every chat keeps the list of files its own agent changed.
(() => {
  const plain = (file) => String(file ?? '').replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();

  function noteFile(chat, file) {
    const name = plain(file);
    if (!chat || !name) return;
    const files = (chat.changedFiles ??= []);
    if (!files.includes(name)) files.push(name);
    if (files.length > 500) files.shift();
  }

  // A step may name a file in full, relative to the folder, or by its name alone.
  function ownChanges(chat, changes) {
    const files = chat?.changedFiles ?? [];
    return (changes ?? []).filter((change) => {
      const path = plain(change.path);
      return files.some((file) => file === path || file.endsWith('/' + path) || path.endsWith('/' + file));
    });
  }

  const api = { noteFile, ownChanges };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.relayChatChanges = api;
})();
