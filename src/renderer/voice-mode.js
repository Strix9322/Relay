// Voice mode: a hands-free conversation with the Claude, Codex and Antigravity harnesses.
// It is a layer over what Relay already has: the dictation (recording + transcription by the chat's own harness), the normal message
// send, and the system speech voices to read the answer aloud. Listen -> send -> wait for the answer -> speak -> listen again.
// The button is only shown while one of these three harnesses is the selected model.
(() => {
  const button = document.getElementById('voice-mode');
  const field = document.getElementById('prompt');
  if (!button || !field) return;

  const harnesses = ['claude', 'codex', 'antigravity'];
  const SPEECH_LEVEL = 0.02;     // loudness (0..1) that counts as speech
  const SILENCE_END_MS = 1400;   // this much silence after speech ends the sentence
  let active = false;
  let phase = 'off';             // off | listening | thinking | speaking
  let session = 0;               // changes on every start and stop, so old callbacks know they are stale
  let monitor = null;            // { stream, context, analyser, timer }
  let failures = 0;
  let owner = null;              // the chat the conversation is about

  const dictation = () => window.relayDictation;
  const toast = (message, kind = 'info') => window.showToast?.(message, { key: 'voice-mode', kind, duration: 5000 });
  const supported = () => harnesses.includes(globalThis.selectedProvider) && Boolean(dictation()) && 'speechSynthesis' in window;

  function render() {
    button.hidden = !supported() && !active;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('active', active);
    button.dataset.phase = phase;
    const label = { off: 'Voice mode (talk with the model, it answers aloud)', listening: 'Listening… click to end voice mode', thinking: 'Thinking… click to end voice mode', speaking: 'Speaking… click to end voice mode' }[phase];
    button.title = label;
    button.setAttribute('aria-label', active ? 'End voice mode' : 'Start voice mode');
    const icon = button.querySelector('i');
    if (icon) icon.className = 'ph ' + (active ? 'ph-stop-circle' : 'ph-waveform');
  }

  // ----- listening: the dictation records; this watches the level and stops it when the sentence is over -----
  async function openMonitor() {
    if (monitor) return monitor;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: window.relayMicConstraints?.() ?? { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    monitor = { stream, context, analyser, timer: null };
    return monitor;
  }
  function closeMonitor() {
    if (!monitor) return;
    clearInterval(monitor.timer);
    monitor.stream.getTracks().forEach((track) => track.stop());
    monitor.context.close().catch(() => {});
    monitor = null;
  }
  const level = () => {
    const data = new Float32Array(monitor.analyser.fftSize);
    monitor.analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (const value of data) sum += value * value;
    return Math.sqrt(sum / data.length);
  };

  async function listen() {
    if (!active) return;
    const mine = session;
    owner = globalThis.currentConversation;
    phase = 'listening';
    render();
    try { await openMonitor(); } catch {
      toast('No microphone is available, or the system does not allow Relay to use it.', 'error');
      return stop();
    }
    if (mine !== session) return;
    let heard = false, lastVoice = 0, text = null;
    clearInterval(monitor.timer);
    monitor.timer = setInterval(() => {
      if (mine !== session || dictation().state() !== 'recording') return;
      if (level() > SPEECH_LEVEL) { heard = true; lastVoice = Date.now(); }
      else if (heard && Date.now() - lastVoice > SILENCE_END_MS) dictation().toggle(); // a second click stops the recording
    }, 100);
    const onState = (event) => {
      if (event.detail !== 'idle' || mine !== session) return;
      document.removeEventListener('relay:dictation', onState);
      clearInterval(monitor?.timer);
      setTimeout(() => {
        if (mine !== session || !active) return;
        if (text) { failures = 0; return send(text, mine); }
        // Nothing was understood (silence, or the transcription failed): listen again, unless it keeps failing.
        if (++failures >= 4) { toast('Voice mode stopped: nothing could be recognised.', 'error'); return stop(); }
        void listen();
      }, 250);
    };
    document.addEventListener('relay:dictation', onState);
    if (dictation().state() !== 'idle') { document.removeEventListener('relay:dictation', onState); return setTimeout(() => void listen(), 500); }
    dictation().toggle((spoken) => { text = String(spoken ?? '').trim(); window.relaySpoken?.remember(text); });
  }

  // ----- sending and waiting for the answer -----
  function send(text, mine) {
    if (mine !== session || !active) return;
    phase = 'thinking';
    render();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    void submitPrompt();
  }
  document.addEventListener('relay:turn-finished', (event) => {
    if (!active || phase !== 'thinking' || event.detail?.conversation !== globalThis.currentConversation) return;
    const { reply, error, stopped } = event.detail;
    if (error || stopped || !String(reply ?? '').trim()) return void listen();
    speak(String(reply));
  });

  // ----- speaking -----
  function speakable(markdown) {
    return markdown
      .replace(/```[\s\S]*?```/g, ' (code omitted) ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, ' link ')
      .replace(/^\s{0,3}#{1,6}\s*/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\|.*\|\s*$/gm, '')
      .replace(/[*_~>#|]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function speak(reply) {
    const mine = session;
    owner = globalThis.currentConversation;
    phase = 'speaking';
    render();
    const sentences = (speakable(reply).match(/[^.!?…\n]+[.!?…]*\s*/g) ?? []).map((part) => part.trim()).filter(Boolean);
    if (!sentences.length) return void listen();
    const language = globalThis.settingsControls?.['dictation-language']?.value;
    const queue = [...sentences];
    const next = () => {
      if (mine !== session || !active) return;
      const part = queue.shift();
      if (!part) return void listen();
      const utterance = new SpeechSynthesisUtterance(part);
      if (language && language !== 'auto') utterance.lang = language;
      utterance.onend = next;
      utterance.onerror = next;
      speechSynthesis.speak(utterance);
    };
    speechSynthesis.cancel();
    next();
  }

  // ----- start and stop -----
  function start() {
    if (active || !supported()) return;
    active = true;
    failures = 0;
    session++;
    void listen();
  }
  function stop() {
    if (!active && phase === 'off') return;
    active = false;
    phase = 'off';
    session++;
    speechSynthesis.cancel();
    closeMonitor();
    if (dictation()?.state() !== 'idle') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    render();
  }

  button.addEventListener('click', () => (active ? stop() : start()));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && active && event.isTrusted) stop(); }, true);
  // Another model, chat or mode: the button follows the selected model, and the conversation ends with it.
  const refresh = () => { if (active && !supported()) stop(); else render(); };
  document.addEventListener('relay:model-label-updated', refresh);
  // Switching to another chat ends it; the chat being created or redrawn by the message it just sent does not.
  document.addEventListener('relay:conversation', () => { if (active && phase !== 'thinking' && globalThis.currentConversation !== owner) stop(); else render(); });
  window.relayVoiceMode = { start, stop, active: () => active };
  render();
})();
