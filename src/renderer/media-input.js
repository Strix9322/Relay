// Audio and video that go along with a message. Codex models that take audio (GPT-6.3 Astra) hear the recording itself; a video
// is sent the way a person would skim it: frames spread over its length as pictures, plus its soundtrack as audio.
(() => {
  const nativeAudio = ['wav', 'mp3', 'm4a', 'webm', 'ogg']; // read by Codex as they are
  const maxSeconds = 600; // longer recordings are cut here; the AI is told
  const extensionOf = (file) => (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? '').toLowerCase();
  const isVideo = (file) => /^video\//.test(file.type) || (!/^audio\//.test(file.type) && /^(?:mp4|mov|mkv|avi|m4v)$/.test(extensionOf(file)));
  const isAudio = (file) => !isVideo(file) && (/^audio\//.test(file.type) || /^(?:mp3|wav|m4a|ogg|flac|aac|opus|weba)$/.test(extensionOf(file)));
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

  const toBase64 = (bytes) => {
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(text);
  };

  // 16-bit mono WAV at 16 kHz: small, and every audio model reads it.
  function wavOf(samples, rate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
    write(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    write(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
    return new Uint8Array(buffer);
  }

  // The sound of an audio or video file as a clip for the message; null when it has none or cannot be decoded.
  async function decodeClip(file) {
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(await file.arrayBuffer());
      const seconds = Math.min(decoded.duration, maxSeconds);
      const rate = 16000;
      const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * rate)), rate);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start();
      const rendered = await offline.startRendering();
      return { data: toBase64(wavOf(rendered.getChannelData(0), rate)), ext: 'wav', seconds: decoded.duration, cut: decoded.duration > maxSeconds };
    } catch { return null; } finally { context.close().catch(() => {}); }
  }

  async function audioClip(file) {
    const ext = extensionOf(file);
    if (nativeAudio.includes(ext) && file.size <= 25 * 1024 * 1024) {
      return { data: toBase64(new Uint8Array(await file.arrayBuffer())), ext, seconds: null, cut: false };
    }
    return decodeClip(file);
  }

  // Frames spread over the whole video (one about every 4 seconds, 4 to 12 of them) as JPEG files.
  async function videoFrames(file) {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    const once = (type) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The video could not be read.')), 20000);
      video.addEventListener(type, () => { clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('The video could not be read.')); }, { once: true });
    });
    try {
      video.src = url;
      await once('loadeddata');
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      if (!duration || !video.videoWidth) throw new Error('The video could not be read.');
      const count = Math.max(4, Math.min(12, Math.round(duration / 4)));
      const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const base = file.name.replace(/\.[^.]*$/, '');
      const frames = [];
      for (let index = 0; index < count; index++) {
        const at = Math.min(duration - 0.05, duration * (index + 0.5) / count);
        const seeked = once('seeked');
        video.currentTime = Math.max(0, at);
        await seeked;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
        if (blob) frames.push({ at, file: new File([blob], `${base} frame ${index + 1} (${clock(at)}).jpg`, { type: 'image/jpeg' }) });
      }
      return { duration, frames };
    } finally { URL.revokeObjectURL(url); video.removeAttribute('src'); video.load(); }
  }

  window.relayMedia = { isAudio, isVideo, audioClip, decodeClip, videoFrames, clock, maxSeconds };
})();
