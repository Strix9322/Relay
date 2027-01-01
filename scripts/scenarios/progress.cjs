module.exports = async ({ js, win, until, assert, shot }) => {
  const id = 'progress-test';
  await js(`{
    const response = appendMessage('assistant', '');
    const workStatus = document.createElement('div');
    workStatus.className = 'work-status chat-progress';
    response.body.before(workStatus);
    const turn = { response, workStatus, workDots: document.createElement('span'), reply: '', startedAt: performance.now() };
    turns.set('progress-test', turn);
    updateWorkStatus(turn);
  }`);
  const summary = "document.querySelector('.chat-progress-live summary')";
  assert.equal(await js(summary + '.textContent'), 'Thinking');
  assert.equal(await js(summary + '.childElementCount'), 1);
  assert.equal(await js("getComputedStyle(document.querySelector('.chat-progress')).display"), 'none');
  for (let i = 0; i < 100; i++) {
    win.webContents.send('ai:tool', id, { resetReply: true });
    win.webContents.send('ai:chat:progress', id, 'Update ' + i);
  }
  await js("window.progressLine = document.querySelector('.chat-progress-live summary')");
  win.webContents.send('ai:tool', id, { runningCommand: { text: 'test' } });
  await until("turns.get('progress-test').response.body.textContent.trim() === 'Update 99'", 'latest update');
  assert.match(await js(summary + '.textContent'), /Running Command/);
  win.webContents.send('ai:chat:progress', id, '...');
  await until("turns.get('progress-test').reply.endsWith('...')");
  assert.match(await js(summary + '.textContent'), /Running Command/);
  assert.equal(await js("getComputedStyle(document.querySelector('.chat-progress-live summary')).fontSize"), '13.5px');
  assert.ok(await js("document.querySelector('.chat-progress-live').getBoundingClientRect().top >= turns.get('progress-test').response.body.getBoundingClientRect().bottom"));
  await shot('progress');
  win.webContents.send('ai:tool', id, { command: { text: 'test', output: 'ok', exit: 0 } });
  await until(summary + ".textContent === 'Thinking'", 'return to Thinking');
  win.webContents.send('ai:tool', id, { resetReply: true });
  win.webContents.send('ai:chat:progress', id, 'First paragraph.\n\n');
  win.webContents.send('ai:chat:progress', id, 'Second paragraph.');
  await until("turns.get('progress-test').reply.endsWith('Second paragraph.')");
  assert.equal(await js("turns.get('progress-test').reply"), 'First paragraph.\n\nSecond paragraph.');
  assert.ok(await js(summary + " === window.progressLine && window.progressLine.checkVisibility()"));
  assert.equal(await js(summary + '.textContent'), 'Writing');
  await until(summary + ".textContent === 'Thinking'", 'Thinking once the text stops');
  // Each word fades in once: when it arrives, not again when the finished reply is drawn.
  const fading = "turns.get('progress-test').response.body.getAnimations({ subtree: true }).filter((motion) => motion.playState !== 'finished').length";
  const settled = () => until(fading + ' === 0', 'settled text');
  await until("turns.get('progress-test').response.body.textContent.includes('Second paragraph.')", 'drawn text');
  await js('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
  await settled();
  win.webContents.send('ai:chat:progress', id, ' More words arrive.');
  await until(fading + ' > 0', 'new words fading in');
  assert.equal(await js("turns.get('progress-test').response.body.getAnimations({ subtree: true }).filter((motion) => motion.playState !== 'finished').map((motion) => motion.effect.target.textContent).join('').trim()"), 'More words arrive.');
  await settled();
  await js("renderTurnReply(turns.get('progress-test'))");
  await js('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
  assert.equal(await js(fading), 0);
  // A replacement text and a long one that comes at once fade in from their first word.
  const long = Array.from({ length: 12 }, (_, i) => 'Paragraph ' + i + ' ' + 'word '.repeat(200).trim()).join('\n\n');
  win.webContents.send('ai:tool', id, { resetReply: true });
  win.webContents.send('ai:chat:progress', id, long);
  await until(fading + ' >= 12', 'long text fading in');
  // The longer the answer, the faster its words follow each other; the whole of it is never kept waiting for long.
  const delays = "turns.get('progress-test').response.body.getAnimations({ subtree: true }).map((motion) => motion.effect.getTiming().delay - motion.currentTime)";
  assert.ok(await js(`Math.max(...${delays})`) <= 1600);
  assert.equal(await js("[...turns.get('progress-test').response.body.children].every((block) => block.querySelector('span')?.textContent.startsWith('Paragraph'))"), true);
  await settled();
  win.webContents.send('ai:tool', id, { resetReply: true });
  win.webContents.send('ai:chat:progress', id, 'Done.');
  await until("turns.get('progress-test').response.body.textContent.trim() === 'Done.' && " + fading + ' > 0', 'replacement fading in');
  await settled();
  // What stands under the answer moves down with the words, never in one jump.
  await js(`{
    const row = turns.get('progress-test').response;
    const place = () => document.querySelector('.chat-progress-live').getBoundingClientRect().top - row.body.getBoundingClientRect().top;
    window.places = [place()];
    window.bar = [];
    activeTurn = turns.get('progress-test');
    document.getElementById('chat-log').style.maxHeight = '260px'; // a chat longer than its view
    const watch = () => { places.push(place()); const mark = document.getElementById('chat-scroll-position'); if (!mark.hidden) bar.push([Number(mark.value), document.getElementById('chat-log').hasAttribute('data-fade-bottom')]); if (places.length < 400) requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
  }`);
  win.webContents.send('ai:tool', id, { resetReply: true });
  win.webContents.send('ai:chat:progress', id, Array.from({ length: 4 }, () => 'word '.repeat(60).trim()).join('\n\n'));
  await until(fading + ' > 0', 'growing text');
  await settled();
  await until("!turns.get('progress-test').response.body.hasAttribute('data-growing')", 'released height');
  const moves = await js("places.slice(1).map((place, i) => place - places[i]).filter((move) => Math.abs(move) > .1)");
  const way = moves.reduce((sum, move) => sum + move, 0);
  console.log('SCENARIO growth ' + Math.round(way) + 'px in ' + moves.length + ' steps, largest ' + Math.round(Math.max(...moves)) + 'px');
  assert.ok(way > 100 && moves.length >= 15 && Math.max(...moves) < way / 3);
  // The view follows the end of the answer, so the bar beside the chat stands still at the bottom.
  assert.ok(await js("bar.length > 50"), 'the bar was shown');
  assert.deepEqual(await js("[Math.min(...bar.map(([value]) => value)), bar.some(([, faded]) => faded)]"), [1000, false]);
  await js("document.getElementById('chat-log').style.maxHeight = ''; activeTurn = null; 0");
  // A short answer comes word by word; a bullet and a code frame wait for their first word.
  win.webContents.send('ai:tool', id, { resetReply: true });
  win.webContents.send('ai:chat:progress', id, 'One two three:\n\n- four `five`\n- six');
  await until("turns.get('progress-test').response.body.querySelector('li') && " + fading + ' > 0', 'short text fading in');
  assert.deepEqual(await js("(() => { const at = [...turns.get('progress-test').response.body.querySelectorAll('p > span')].map((span) => span.getAnimations()[0].currentTime); return at.map((time) => Math.round(at[0] - time)); })()"), [0, 45, 90]);
  assert.equal(await js("[...turns.get('progress-test').response.body.querySelectorAll('li, code')].every((node) => node.getAnimations().length === 1)"), true);
  await settled();
  await js(`{
    const turn = turns.get('progress-test');
    updateWorkStatus(turn, true);
    finishActivity(turn);
    foldActivity(turn);
    renderTurnReply(turn);
    turns.delete('progress-test');
  }`);
  assert.match(await js("document.querySelector('.chat-progress summary').textContent"), /^Worked for \d+s$/);
  assert.equal(await js("getComputedStyle(document.querySelector('.chat-progress')).borderBottomWidth"), '0px');
  assert.ok(await js("document.querySelector('.chat-progress').nextElementSibling.matches('.message-body')"));
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
  const actions = "document.querySelector('.chat-message.assistant:last-child .message-actions')";
  await until(`getComputedStyle(${actions}).opacity === '0'`, 'hidden message actions');
  await shot('progress-complete');
  await js(actions + ".querySelector('button').focus()");
  await until(`getComputedStyle(${actions}).opacity === '1'`, 'visible keyboard actions');
  assert.equal(await js("document.querySelector('.chat-progress details').open"), false);
  await js("document.querySelector('.chat-progress summary').click()");
  assert.equal(await js("document.querySelector('.chat-progress details').open"), true);
  await js(`{
    const response = appendMessage('assistant', 'A saved reply');
    restoreWorkSummary(response, { trajectory: { start: 0, end: 9000, steps: [{ label: 'Using Web' }] } });
  }`);
  const saved = "document.querySelector('.chat-message:last-child .work-summary')";
  assert.equal(await js(saved + '.open'), false);
  await js(saved + ".querySelector('summary').click()");
  assert.equal(await js(saved + '.open'), true);
  await js("applyTheme('slate'); window.relaySideAsk.open('A quick question')");
  await until("getComputedStyle(document.querySelector('.side-ask')).backgroundColor === getComputedStyle(document.querySelector('.composer')).backgroundColor", 'matching Slate surfaces');
  await until("getComputedStyle(document.querySelector('.side-ask')).opacity === '1'", 'visible quick question');
  await shot('slate-quick-question');
};
