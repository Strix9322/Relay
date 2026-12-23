import { File } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { fromByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';

async function readAllBytes(uri) {
  try {
    const file = new File(uri);
    if (typeof file.bytes === 'function') return await file.bytes();
  } catch {
    /* fallback to fetch below */
  }
  const res = await fetch(uri);
  if (!res.ok) throw Error('Cannot read file');
  return new Uint8Array(await res.arrayBuffer());
}

// kind 'photo' opens the system picker on pictures only; 'file' on every file type.
export async function pickFiles(current, kind = 'file') {
  // Photos come from the system gallery sheet (the Android photo picker slides up from the bottom).
  const result = kind === 'photo'
    ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 50, quality: 1 })
    : await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: ['*/*'] });
  if (result.canceled) return current;
  const files = current.concat(
    result.assets.map((a) => {
      if (kind === 'photo') {
        const name = a.fileName || a.uri.split('/').pop() || 'photo.jpg';
        return { uri: a.uri, name, mime: a.mimeType || 'image/jpeg', size: Number.isFinite(a.fileSize) ? a.fileSize : 0 };
      }
      let size = Number.isFinite(a.size) ? a.size : 0;
      if (!size) {
        try {
          size = new File(a.uri).size || 0;
        } catch {
          size = 0;
        }
      }
      return {
        uri: a.uri,
        name: a.name || 'attachment',
        mime: a.mimeType || 'application/octet-stream',
        size,
      };
    }),
  );
  if (files.length > 50 || files.reduce((sum, f) => sum + f.size, 0) > 50 * 1024 * 1024) {
    throw Error('Up to 50 files and 50 MB per message.');
  }
  return files;
}

// Bound the number of unacknowledged chunks, including on a slow tunnel.
export async function transfer(socket, chat, files, progress) {
  const loaded = [];
  for (const file of files) {
    const data = await readAllBytes(file.uri);
    if (!data.length) throw Error('Cannot read ' + file.name);
    loaded.push({ name: file.name, mime: file.mime, size: data.length, data });
  }
  const total = loaded.reduce((sum, f) => sum + f.size, 0);
  if (total > 50 * 1024 * 1024) throw Error('Up to 50 files and 50 MB per message.');

  const upload = randomUUID();
  let seq = 0;
  let done = 0;
  function send(frame, wait) {
    if (socket.ws.readyState !== 1) throw Error('Disconnected');
    socket.send({ ...frame, upload });
    if (!wait) return;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => socket.cancel?.('Upload timed out'), 20000);
      function finish(error) {
        clearTimeout(timer);
        socket.cancel = socket.ack = null;
        if (error) reject(Error(error));
        else resolve();
      }
      socket.cancel = finish;
      socket.ack = (msg) => {
        if (msg.ack === upload && msg.seq === seq) finish();
      };
    });
  }

  await send(
    {
      type: 'upload',
      session: chat.session,
      context: chat.context,
      files: loaded.map(({ name, mime, size }) => ({ name, mime, size })),
    },
    true,
  );

  for (const file of loaded) {
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(file.size, offset + 12288);
      const chunk = file.data.subarray(offset, end);
      offset = end;
      done += chunk.length;
      const wait = (seq + 1) % 8 === 0 || done === total;
      await send({ type: 'chunk', seq: seq++, data: fromByteArray(chunk) }, wait);
      if (wait) progress(Math.round((100 * done) / Math.max(1, total)));
    }
  }
  return upload;
}
