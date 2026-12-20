// Chat to Markdown: /markdown copies the open chat as Markdown, /markdown save downloads it as a .md file.
RelayAddons.define('chat-to-markdown', (relay) => {
  const toMarkdown = () => {
    const title = relay.chat.title() || 'Chat';
    const parts = ['# ' + title, ''];
    for (const message of relay.chat.messages()) {
      if (!message.content.trim()) continue;
      parts.push('## ' + (message.role === 'user' ? 'You' : 'Assistant'), '', message.content.trim(), '');
    }
    return { title, text: parts.join('\n') };
  };
  relay.command('markdown', 'Copy this chat as Markdown (/markdown save downloads a .md file)', async (value) => {
    const { title, text } = toMarkdown();
    if (/^save\b/i.test(value.trim())) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
      link.download = title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.md';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      relay.toast('Chat saved as Markdown.');
      return;
    }
    await navigator.clipboard.writeText(text);
    relay.toast('Chat copied as Markdown.');
  });
});
