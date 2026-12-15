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

  function show(next, title) {
    state = next;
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

  async function ensureInstalled() {
    const info = await stt.status();
    if (!info.supported) throw new Error('Dictation works on Windows (64-bit) and Linux only.');
    if (info.installed) return;
    if (!window.confirm('Dictation uses Whisper, a free open-source speech recognition that runs on this computer (nothing is sent anywhere).\n\nIt has to be downloaded once: about 200 MB. Download it now?')) throw Object.assign(new Error('cancelled'), { quiet: true });
    show('working', 'Downloading speech recognition…');
    await stt.install();
  }

  async function begin() {
    show('working', 'Preparing microphone…');
    try {
      engine = null;
      const choice = settingsControls['dictation-engine'].value;
      const provider = choice === 'harness' ? selectedProvider : choice;
      if (choice === 'groq' && !owner?.incognito) {
        engine = await stt.engine('groq');
        if (!engine) throw new Error('Add a Groq API key in Settings → Voice first.');
      } else if (['codex', 'antigravity', 'claude'].includes(provider) && !owner?.incognito) {
        engine = await stt.engine(provider, provider === selectedProvider ? selectedModel : '').catch(() => null);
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
          engine = null;
          toast(String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') + ' Using local Whisper.', 'info');
        }
      }
      if (!engine) await ensureInstalled();
      if (cancelled) { show('idle'); return; }
      stream = await navigator.mediaDevices.getUserMedia({ audio: window.relayMicConstraints?.() ?? { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      if (cancelled) { release(); show('idle'); return; }
    } catch (error) {
      release();
      show('idle');
      if (!cancelled && !error.quiet) toast(error.name === 'NotAllowedError' || error.name === 'NotFoundError' ? 'No microphone is available, or the system does not allow Relay to use it (check the microphone permission in your system settings).' : String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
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

  function deliver(text) {
    if (cancelled) return;
    if (!text) { toast('No speech heard.', 'info'); return; }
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
        await ensureInstalled();
        if (cancelled) return;
      }
      const language = settingsControls['dictation-language'].value;
      const { text } = await stt.transcribe(bytes, language, engine).catch(async (error) => {
        if (!engine || cancelled || !(await stt.status()).installed || cancelled) throw error;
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

  button.disabled = false;
  show('idle');
})();
