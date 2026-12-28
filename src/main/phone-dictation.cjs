// The phone's microphone button: its recording is written out on the computer by the harness of the chat it was made in.
// Claude Code only transcribes a live microphone and API chats take no audio here, so those (and a harness that fails)
// go to the other harnesses that hear audio, and to Groq Whisper when a key is saved.
const harnesses = ['codex', 'antigravity'];
const names = { codex: 'Codex', antigravity: 'Antigravity', groq: 'Groq Whisper' };
const formats = ['m4a', 'mp3', 'wav', 'ogg', 'webm'];

function createPhoneDictation({ cliAgents, providers, attemptMs = 60000, totalMs = 95000 }) {
  return async function dictate(bytes, { mime, name, language, provider, model }) {
    const total = AbortSignal.timeout(totalMs);
    const found = /\.([a-z0-9]+)$/i.exec(name ?? '')?.[1]?.toLowerCase();
    const ext = found === 'mp4' || found === 'aac' || !formats.includes(found) ? 'm4a' : found;
    const order = [...new Set([...(harnesses.includes(provider) ? [provider] : []), ...harnesses, 'groq'])];
    let failure = null;
    for (const candidate of order) {
      total.throwIfAborted();
      try {
        const signal = AbortSignal.any([total, AbortSignal.timeout(attemptMs)]);
        if (candidate === 'groq') {
          if (!await providers.groqSpeechModel()) continue;
          return await providers.transcribeGroq(bytes, language, signal, { mime, name: 'dictation.' + ext });
        }
        const engine = await cliAgents.dictationModel(candidate, candidate === provider ? model : '');
        if (!engine) continue;
        return await cliAgents.dictate(bytes, engine, language, signal, ext);
      } catch (error) {
        failure = new Error(names[candidate] + ': ' + String(error?.message ?? error).slice(0, 200));
      }
    }
    throw failure ?? new Error('Nothing on the computer can write out a recording. Sign in to Codex or Antigravity, or add a Groq key in Settings → Voice.');
  };
}

module.exports = { createPhoneDictation };
