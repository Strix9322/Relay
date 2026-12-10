// Reading what the user attaches. Plain text of any kind, PDFs, Word / Excel / PowerPoint / OpenDocument files, RTF, e-books and
// archives become text for the AI; whatever cannot be read as text (audio, video, programs, unknown formats) is not refused:
// it is still handed over by its name and size, and saved into the workspace so the AI can open, run or unpack it with its tools.
(() => {
  const maxChars = 150000; // what goes into the message from one file (the file itself stays complete in the workspace)
  const maxRead = 120 * 1024 * 1024;
  const textName = /\.(?:txt|md|markdown|csv|tsv|log|json|jsonl|ipynb|xml|svg|ya?ml|toml|ini|cfg|conf|env|properties|js|mjs|cjs|jsx|ts|tsx|vue|svelte|html?|css|scss|sass|less|py|pyw|rb|php|java|kt|kts|swift|c|cc|cpp|cxx|h|hpp|cs|go|rs|sh|bash|zsh|bat|cmd|ps1|psm1|sql|lua|r|pl|scala|dart|gradle|tex|bib|rst|srt|vtt|diff|patch|gitignore|dockerfile|makefile|cmake|lock|kicad_[a-z]+|gcode|obj|stl|nc)$/i;
  const archiveName = /\.(?:zip|jar|apk|epub|docx|xlsx|pptx|odt|ods|odp|kmz|xpi|nupkg|whl)$/i;
  const opaqueArchive = /\.(?:7z|rar|tar|gz|tgz|bz2|xz|zst|iso|cab)$/i;
  const mediaName = /\.(?:mp3|wav|m4a|ogg|flac|aac|opus|mp4|mov|webm|mkv|avi|wmv|flv)$/i;

  const loaded = new Map();
  function loadScript(src) {
    if (!loaded.has(src)) {
      loaded.set(src, new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => { loaded.delete(src); reject(new Error('Could not load a reader.')); };
        document.head.append(script);
      }));
    }
    return loaded.get(src);
  }
  const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
  const sizeText = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';

  // Is this (the start of) a file text? No zero bytes and valid UTF-8 (a cut multi-byte character at the end is fine).
  function looksLikeText(bytes) {
    const sample = bytes.subarray(0, 16384);
    if (!sample.length) return true;
    if (sample.includes(0)) return false;
    try { new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true }); return true; } catch { return false; }
  }

  async function readPdf(bytes) {
    const pdfjs = await import('../../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdf.worker.min.mjs', document.baseURI).href;
    const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true, isEvalSupported: false }).promise;
    try {
      const parts = [];
      let length = 0, read = 0;
      for (let number = 1; number <= doc.numPages && length < maxChars; number++) {
        const page = await doc.getPage(number);
        const content = await page.getTextContent();
        let line = '';
        for (const item of content.items) { line += item.str; if (item.hasEOL) line += '\n'; else if (item.str && !item.str.endsWith(' ')) line += ' '; }
        parts.push(`[Page ${number}]\n${line.trim()}`);
        length += line.length;
        read = number;
        page.cleanup();
      }
      const text = parts.join('\n\n');
      // A scanned PDF has no text: its first pages go along as pictures instead (for models that can see).
      let images;
      if (text.replace(/\[Page \d+\]|\s/g, '').length < 40) {
        images = [];
        for (let number = 1; number <= Math.min(doc.numPages, 3); number++) {
          const page = await doc.getPage(number);
          const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(page.getViewport({ scale: 1 }).width, 1)) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          images.push(canvas.toDataURL('image/jpeg', 0.85).split(',')[1]);
          page.cleanup();
        }
        return { label: `PDF, ${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`, text: '', images, note: 'A scanned PDF without text: the first pages are attached as pictures.' };
      }
      return { label: `PDF, ${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`, text, note: read < doc.numPages ? `Text of pages 1–${read} of ${doc.numPages}.` : '' };
    } finally { doc.destroy?.(); }
  }
  async function readDocx(bytes) {
    await loadScript('../../vendor/mammoth.browser.min.js');
    const { value } = await window.mammoth.extractRawText({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
    return { label: 'Word document', text: value.trim() };
  }
  async function zipOf(bytes) { await loadScript('../../vendor/jszip.min.js'); return window.JSZip.loadAsync(bytes); }
  async function readOdf(bytes, label) {
    const zip = await zipOf(bytes);
    const doc = xml(await zip.file('content.xml').async('string'));
    const lines = [...doc.getElementsByTagNameNS('*', '*')].filter((node) => node.localName === 'p' || node.localName === 'h').map((node) => node.textContent.trim()).filter(Boolean);
    return { label, text: lines.join('\n') };
  }
  async function readSheets(bytes) {
    await loadScript('../../vendor/jszip.min.js');
    const sheets = await window.relayDocReaders.readXlsx(bytes);
    const text = sheets.map((sheet) => `## ${sheet.name}\n` + sheet.rows.slice(0, 3000).map((row) => row.map((cell) => String(cell ?? '').replace(/[\t\n]+/g, ' ')).join('\t')).join('\n')).join('\n\n');
    return { label: `Spreadsheet, ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`, text };
  }
  async function readSlides(bytes) {
    const slides = await window.relayDocReaders.readPptx(bytes);
    return { label: `Presentation, ${slides.length} slide${slides.length === 1 ? '' : 's'}`, text: slides.map((paragraphs, index) => `## Slide ${index + 1}\n${paragraphs.join('\n')}`).join('\n\n') };
  }
  function readRtf(bytes) {
    const src = new TextDecoder('latin1').decode(bytes);
    const skip = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'footnote', 'generator']);
    let out = '', depth = 0, skipDepth = 0, index = 0;
    while (index < src.length) {
      const char = src[index];
      if (char === '{') {
        depth++; index++;
        if (!skipDepth && src[index] === '\\') { const word = /^\\([a-z]+)/i.exec(src.slice(index, index + 20))?.[1]; if (src[index + 1] === '*' || (word && skip.has(word))) skipDepth = depth; }
        continue;
      }
      if (char === '}') { if (skipDepth === depth) skipDepth = 0; depth--; index++; continue; }
      if (char === '\\') {
        const hex = /^\\'([0-9a-f]{2})/i.exec(src.slice(index, index + 4));
        if (hex) { if (!skipDepth) out += String.fromCharCode(parseInt(hex[1], 16)); index += 4; continue; }
        const word = /^\\([a-z]+)(-?\d+)? ?/i.exec(src.slice(index, index + 32));
        if (word) {
          if (!skipDepth) {
            if (word[1] === 'par' || word[1] === 'line') out += '\n';
            else if (word[1] === 'tab') out += '\t';
            else if (word[1] === 'u') { const code = Number(word[2]); out += String.fromCharCode(code < 0 ? code + 65536 : code); }
          }
          index += word[0].length;
          if (word[1] === 'u' && src[index] === '?') index++;
          continue;
        }
        if (!skipDepth && '\\{}'.includes(src[index + 1] ?? '')) out += src[index + 1];
        index += 2;
        continue;
      }
      if (!skipDepth && char !== '\r' && char !== '\n') out += char;
      index++;
    }
    return { label: 'Rich text', text: out.replace(/\n{3,}/g, '\n\n').trim() };
  }
  async function readEpub(bytes) {
    const zip = await zipOf(bytes);
    const pages = Object.keys(zip.files).filter((name) => /\.(?:xhtml|html?)$/i.test(name)).sort();
    const parts = [];
    for (const name of pages) parts.push(new DOMParser().parseFromString(await zip.file(name).async('string'), 'text/html').body?.textContent.replace(/\n{3,}/g, '\n\n').trim() ?? '');
    return { label: 'E-book', text: parts.filter(Boolean).join('\n\n') };
  }
  // An archive: what is in it, and the text files inside (small ones) so the AI sees the content right away.
  async function readArchive(bytes, label) {
    const zip = await zipOf(bytes);
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    const listing = entries.slice(0, 400).map((entry) => entry.name).join('\n') + (entries.length > 400 ? `\n… and ${entries.length - 400} more` : '');
    let text = `${entries.length} file${entries.length === 1 ? '' : 's'}:\n${listing}`;
    let budget = maxChars - text.length;
    for (const entry of entries) {
      if (budget < 2000) break;
      if (!textName.test(entry.name) || (entry._data?.uncompressedSize ?? 0) > 200000) continue;
      const body = await entry.async('string').catch(() => '');
      if (!body || body.includes('\u0000')) continue;
      text += `\n\n--- ${entry.name} ---\n${body.slice(0, budget)}`;
      budget -= body.length + entry.name.length + 10;
    }
    return { label, text };
  }

  // Never throws: whatever cannot be read still comes back as a description, so the file is attached anyway.
  async function readAttachment(file) {
    const name = String(file.name ?? 'file');
    const info = `${sizeText(file.size)}`;
    try {
      if (file.size > maxRead) return { label: info, text: '', note: `Too large to read here (${info}); it is saved in the workspace.` };
      const bytes = new Uint8Array(await file.arrayBuffer());
      let result = null;
      if (/\.pdf$/i.test(name) || file.type === 'application/pdf') result = await readPdf(bytes);
      else if (/\.docx$/i.test(name)) result = await readDocx(bytes).catch(() => readOdf(bytes, 'Word document'));
      else if (/\.xlsx$/i.test(name)) result = await readSheets(bytes);
      else if (/\.pptx$/i.test(name)) result = await readSlides(bytes);
      else if (/\.od[tsp]$/i.test(name)) result = await readOdf(bytes, 'OpenDocument file');
      else if (/\.rtf$/i.test(name)) result = readRtf(bytes);
      else if (/\.epub$/i.test(name)) result = await readEpub(bytes);
      else if (archiveName.test(name)) result = await readArchive(bytes, 'Archive');
      else if (textName.test(name) || file.type.startsWith('text/') || (!mediaName.test(name) && !opaqueArchive.test(name) && looksLikeText(bytes))) {
        result = { label: textName.test(name) ? '' : 'Text', text: new TextDecoder('utf-8').decode(bytes.subarray(0, 5 * 1024 * 1024)) };
      } else if (opaqueArchive.test(name)) result = { label: 'Archive', text: '', note: `An archive Relay cannot list itself (${info}); it is saved in the workspace for the AI to unpack with a command.` };
      else if (mediaName.test(name)) result = { label: /\.(?:mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(name) ? 'Audio' : 'Video', text: '', note: `A media file (${info}); it is saved in the workspace for the AI to work with using its tools.` };
      else result = { label: 'Binary file', text: '', note: `A binary file (${info}) with no readable text; it is saved in the workspace for the AI to open or run with its tools.` };
      if (result.text && result.text.length > maxChars) return { ...result, text: result.text.slice(0, maxChars), truncated: true };
      return result;
    } catch (error) {
      return { label: info, text: '', note: `Could not read the content (${error?.message ?? 'unknown error'}); the file is saved in the workspace.` };
    }
  }
  window.relayReadAttachment = readAttachment;
  window.relayAttachmentLimit = maxChars;
})();
