// The microphone button: click to start speaking, click again to stop; the words are written into the message box.
(() => {
  const button = document.getElementById('microphone');
  const field = document.getElementById('prompt');
  const stt = window.relayStt;
  if (!button || !field || !stt) return;

  let state = 'idle'; // idle | recording | working
  let recorder = null;
  let stream = null;
  let chunks = [];
  let cancelled = false;
  let insertResult;
  let engine;
  let owner;
  let ownerMode;
  let limitTimer;
  let tickTimer;
  let startedAt = 0;
  const idleTitle = 'Dictate (click, speak, click again)';
  const preview = document.createElement('div');
  preview.className = 'dictation-preview';
  preview.setAttribute('aria-live', 'polite');
  preview.hidden = true;
  field.insertAdjacentElement('afterend', preview);

  // While words are coming in, the preview stands in for the message box: what was already typed, with the spoken words
  // continuing it where the caret is. Same place and same size as typed text, so nothing moves when dictation starts or ends.
  function showPreview(text) {
    // Words for another field (a quick question) are not shown in the message box.
    const clean = typeof text === 'string' && !insertResult ? text.trim() : '';
    if (!clean && preview.hidden) return;
    const toolbar = preview.parentElement;
    const before = toolbar?.getBoundingClientRect?.().height;
    toolbar?.getAnimations?.().forEach((animation) => animation.cancel());
    // Someone who scrolled back to read is left there; otherwise the newest words stay in view.
    const following = preview.hidden || preview.scrollHeight - preview.scrollTop - preview.clientHeight < 8;
    const at = field.selectionStart ?? field.value.length;
    const head = field.value.slice(0, at);
    const part = (kind, value) => Object.assign(document.createElement('span'), { className: kind, textContent: value });
    preview.replaceChildren(...(clean ? [part('typed', head && !/\s$/.test(head) ? head + ' ' : head), part('heard', clean), part('typed', field.value.slice(at))] : []));
    preview.hidden = !clean;
    composer?.classList?.toggle('dictating-preview', Boolean(clean));
    if (clean) {
      // The bar only grows while somebody speaks: going back and forth between its two shapes is what made it jump.
      const lh = parseFloat(getComputedStyle(preview).lineHeight) || 20;
      if (preview.scrollHeight > lh * 1.5 + 12) composer?.setAttribute?.('data-grown', '');
    } else if (!field.value) composer?.removeAttribute?.('data-grown');
    if (typeof queueFitModelPicker === 'function') queueFitModelPicker();
    if (following) preview.scrollTop = preview.scrollHeight;
    glide(toolbar, before);
  }

  // A new line slides in instead of snapping: the buttons stay at the bottom while the box grows above them.
  function glide(toolbar, before) {
    const after = toolbar?.getBoundingClientRect?.().height;
    if (!before || !after || Math.abs(after - before) < 4 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const frame = (height) => ({ height: height + 'px', minHeight: '0px', overflow: 'clip', alignContent: 'flex-end' });
    toolbar.animate([frame(before), frame(after)], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
  }

  function show(next, title) {
    state = next;
    if (next === 'idle') showPreview('');
    button.classList.toggle('recording', next === 'recording');
    button.classList.toggle('working', next === 'working');
    button.setAttribute('aria-pressed', String(next === 'recording'));
    document.dispatchEvent(new CustomEvent('relay:dictation', { detail: next }));
    button.title = title ?? idleTitle;
    button.setAttribute('aria-label', next === 'recording' ? 'Stop dictation' : 'Dictate');
    const icon = button.querySelector('i');
    if (icon) icon.className = 'ph ' + (next === 'recording' ? 'ph-stop-circle' : next === 'working' ? 'ph-circle-notch' : 'ph-microphone');
  }
  const toast = (message, kind = 'error') => window.showToast?.(message, { key: 'dictation', kind, duration: kind === 'error' ? 7000 : 4000 });

  // Mono 16 kHz WAV, what Whisper expects.
  async function toWav(blob) {
    const context = new AudioContext();
    let decoded;
    try { decoded = await context.decodeAudioData(await blob.arrayBuffer()); } finally { context.close().catch(() => {}); }
    const length = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offline = new OfflineAudioContext(1, length, 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    const wav = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const write = (offset, text) => { for (let index = 0; index < text.length; index++) wav.setUint8(offset + index, text.charCodeAt(index)); };
    write(0, 'RIFF'); wav.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE'); write(12, 'fmt ');
    wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 16000, true);
    wav.setUint32(28, 32000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); write(36, 'data'); wav.setUint32(40, samples.length * 2, true);
    let peak = 0;
    for (let index = 0; index < samples.length; index++) {
      const value = Math.max(-1, Math.min(1, samples[index]));
      peak = Math.max(peak, Math.abs(value));
      wav.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    }
    return { bytes: new Uint8Array(wav.buffer), peak, seconds: decoded.duration };
  }

  function insert(text) {
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const before = field.value.slice(0, start);
    const spaced = (before && !/\s$/.test(before) ? ' ' : '') + text;
    field.value = before + spaced + field.value.slice(end);
    const caret = before.length + spaced.length;
    field.setSelectionRange(caret, caret);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
  }

  function release() {
    clearTimeout(limitTimer);
    clearInterval(tickTimer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    recorder = null;
  }

  const engineNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', groq: 'Groq Whisper' };
  const stripIpcError = (error) => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  async function findFallbackEngine(exclude = []) {
    if (owner?.incognito) return null;
    for (const candidate of ['claude', 'codex', 'antigravity', 'groq']) {
      if (exclude.includes(candidate)) continue;
      const found = await stt.engine(candidate, candidate === selectedProvider ? selectedModel : '').catch(() => null);
      if (found) return found;
    }
    return null;
  }

  async function begin() {
    show('working', 'Preparing microphone…');
    try {
      engine = null;
      const choice = settingsControls['dictation-engine'].value;
      const provider = choice === 'harness' ? selectedProvider : choice;
      const isLocal = choice === 'local' || choice === 'whisper';
      if (!isLocal && !owner?.incognito) {
        if (choice === 'groq') {
          engine = await stt.engine('groq').catch(() => null);
          if (!engine) engine = await findFallbackEngine(['groq']);
        } else if (['codex', 'antigravity', 'claude'].includes(provider)) {
          engine = await stt.engine(provider, provider === selectedProvider ? selectedModel : '').catch(() => null);
          if (!engine) engine = await findFallbackEngine([provider]);
        } else {
          engine = await findFallbackEngine();
        }
      }
      if (cancelled) { show('idle'); return; }
      if (engine?.provider === 'claude') {
        try {
          show('working', 'Opening Claude Code dictation…');
          await stt.startClaude(settingsControls['dictation-language'].value);
          if (cancelled) { await stt.cancel(); show('idle'); return; }
          recording('Claude Code is listening… click to stop (Esc cancels)');
          return;
        } catch (error) {
          if (cancelled) { show('idle'); return; }
          const fallback = await findFallbackEngine(['claude']);
          if (fallback) {
            engine = fallback;
            toast(stripIpcError(error) + ' Using ' + engineNames[fallback.provider] + '.', 'info');
          } else if ((await stt.status().catch(() => ({}))).installed) {
            engine = null;
            toast(stripIpcError(error) + ' Using local Whisper.', 'info');
          } else {
            throw error;
          }
        }
      }
      if (!engine) {
        const info = await stt.status();
        if (!info.installed) {
          throw new Error(owner?.incognito
            ? 'Incognito dictation requires local Whisper. Install it in Settings → Voice.'
            : 'No dictation engine is available. Sign in to Claude Code, Codex, or Antigravity, or add a Groq key in Settings → Voice.');
        }
      }
      if (cancelled) { show('idle'); return; }
      stream = await navigator.mediaDevices.getUserMedia({ audio: window.relayMicConstraints?.() ?? { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      if (cancelled) { release(); show('idle'); return; }
    } catch (error) {
      release();
      show('idle');
      if (!cancelled && !error.quiet) toast(error.name === 'NotAllowedError' || error.name === 'NotFoundError' ? 'No microphone is available, or the system does not allow Relay to use it (check the microphone permission in your system settings).' : stripIpcError(error));
      return;
    }
    chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = finish;
    recorder.start(250);
    recording('Recording… click to stop (Esc cancels)');
  }

  function recording(title) {
    startedAt = Date.now();
    show('recording', title);
    tickTimer = setInterval(() => { button.title = 'Recording ' + Math.round((Date.now() - startedAt) / 1000) + ' s… click to stop (Esc cancels)'; }, 1000);
    limitTimer = setTimeout(stop, 5 * 60 * 1000);
  }

  function stop() {
    if (engine?.provider === 'claude') void finishClaude();
    else if (recorder?.state === 'recording') recorder.stop();
  }

  // Emptied by hand: what was dictated into it is gone.
  field.addEventListener('input', (event) => { if (event.isTrusted && !field.value) window.relaySpoken?.forget(); });

  function deliver(text) {
    if (cancelled) return;
    if (!text) { toast('No speech heard.', 'info'); return; }
    if (!insertResult) window.relaySpoken?.remember(text);
    if (!insertResult && (owner !== currentConversation || ownerMode !== composer.dataset.mode)) {
      const targetDrafts = owner === currentConversation ? drafts : (owner.drafts ??= {});
      targetDrafts[ownerMode] = [targetDrafts[ownerMode], text].filter(Boolean).join(' ');
      toast('Transcript saved to the original chat draft.', 'info');
    } else (insertResult ?? insert)(text);
  }

  async function finishClaude() {
    release();
    show('working', 'Finishing Claude Code dictation…');
    try { deliver((await stt.stopClaude()).text); }
    catch (error) { if (!cancelled) toast(String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    finally { show('idle'); }
  }

  async function finish() {
    const blob = new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' });
    release();
    if (cancelled) { show('idle'); return; }
    const engineName = { codex: 'Codex', antigravity: 'Antigravity', groq: 'Groq Whisper' }[engine?.provider];
    show('working', engineName ? 'Transcribing with ' + engineName + '…' : 'Recognising speech…');
    try {
      const { bytes, peak, seconds } = await toWav(blob);
      if (cancelled) return;
      if (seconds < 0.4 || peak < 0.01) { toast('No speech heard.', 'info'); return; }
      if (engine && owner?.incognito) {
        engine = null;
        if (!(await stt.status()).installed) throw new Error('Incognito dictation requires local Whisper. Install it in Settings → Voice.');
        if (cancelled) return;
      }
      const language = settingsControls['dictation-language'].value;
      const { text } = await stt.transcribe(bytes, language, engine).catch(async (error) => {
        if (!engine || cancelled) throw error;
        const fallback = await findFallbackEngine(['claude', engine.provider]);
        if (fallback) {
          show('working', 'Transcribing with ' + engineNames[fallback.provider] + '…');
          toast(engineName + ' transcription failed. Using ' + engineNames[fallback.provider] + ' for this recording.', 'info');
          return stt.transcribe(bytes, language, fallback);
        }
        if (!(await stt.status().catch(() => ({}))).installed || cancelled) throw error;
        show('working', 'Recognising speech locally…');
        toast(engineName + ' transcription failed. Using local Whisper for this recording.', 'info');
        return stt.transcribe(bytes, language);
      });
      deliver(text);
    } catch (error) {
      if (!cancelled) toast('Speech recognition failed: ' + String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      show('idle');
    }
  }

  function toggle(target) {
    if (state === 'idle') {
      cancelled = false;
      owner = currentConversation;
      ownerMode = composer.dataset.mode;
      insertResult = target;
      void begin();
    } else if (state === 'recording') stop();
  }
  window.relayDictation = { toggle, state: () => state };
  button.addEventListener('click', () => toggle());
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || state === 'idle') return;
    cancelled = true;
    if (state === 'recording' && engine?.provider === 'claude') {
      release();
      show('working', 'Cancelling dictation…');
      void stt.cancel().catch(() => {}).finally(() => show('idle'));
    } else if (state === 'recording') stop();
    else void stt.cancel().catch(() => {});
    event.stopPropagation();
  }, true);
  stt.onProgress?.((value) => { if (state === 'working') button.title = (value.stage || 'Downloading…') + ' ' + (value.percent ?? 0) + '%'; });
  stt.onPartial?.((text) => {
    if (state === 'recording' && !cancelled) showPreview(text);
    else showPreview('');
  });

  button.disabled = false;
  show('idle');
})();
