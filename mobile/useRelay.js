import { siteIcons } from './Links';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import { getRandomBytes } from 'expo-crypto';
import {pickFiles,transfer} from './attachments';
import { wire } from './wire';
import { widgetBus } from './Widget';

const model = Device.modelName || Device.deviceName;
export const device = model === '2311DRK48G' ? 'POCO X6 Pro' : model || Platform.OS;
const EMPTY_FILES = [];
// The id of a chat that does not exist on the computer yet.
const NEW_SESSION = '__new__';

function sameRow(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.role !== b.role ||
    a.text !== b.text ||
    a.key !== b.key ||
    a.stats !== b.stats ||
    a.fromMobile !== b.fromMobile ||
    a.queued !== b.queued ||
    a.note !== b.note ||
    (a.widgets?.length || 0) !== (b.widgets?.length || 0) ||
    (a.visuals?.length || 0) !== (b.visuals?.length || 0)
  )
    return false;
  const aw = a.work, bw = b.work;
  if (Boolean(aw) !== Boolean(bw)) return false;
  if (aw && bw) {
    if (
      aw.start !== bw.start ||
      aw.duration !== bw.duration ||
      aw.phase !== bw.phase ||
      aw.mode !== bw.mode ||
      aw.count !== bw.count ||
      aw.stopped !== bw.stopped ||
      aw.thinking !== bw.thinking ||
      aw.detail !== bw.detail ||
      (aw.steps?.length || 0) !== (bw.steps?.length || 0)
    )
      return false;
  }
  if ((a.cards?.length || 0) !== (b.cards?.length || 0)) return false;
  if ((a.files?.length || 0) !== (b.files?.length || 0)) return false;
  if ((a.tasks?.length || 0) !== (b.tasks?.length || 0)) return false;
  if (!a.cards && !a.files && !a.tasks && !aw?.steps?.length) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function useRelay(input) {
  const pairing = input?.pairing || input;
  const hideDeviceName = Boolean(input?.hideDeviceName);
  const onSessionKey = input?.onSessionKey;
  const [liveChat, setChat] = useState(null);
  // "New chat" opens an empty thread on the phone only. The computer gets a new session when the first message is sent.
  const [fresh, setFresh] = useState(false);
  const freshRef = useRef(false);
  const freshBase = useRef(null);
  const [status, setStatus] = useState('Connecting…');
  const [transport, setTransport] = useState('');
  const [error, setError] = useState('');
  const [sessions, setSessions] = useState(null);
  const [models, setModels] = useState(null);
  const [usage, setUsage] = useState(null);
  const [limits, setLimits] = useState(null);
  const drafts = useRef(new Map()).current;
  const draftListeners = useRef(new Set()).current;
  const subscribeDraft = useCallback((listener) => {
    draftListeners.add(listener);
    return () => draftListeners.delete(listener);
  }, [draftListeners]);
  const writeDraft = useCallback((sessionId, value) => {
    if (!sessionId || (drafts.get(sessionId) || '') === value) return;
    if (value) drafts.set(sessionId, value);
    else drafts.delete(sessionId);
    for (const listener of draftListeners) listener();
  }, [drafts, draftListeners]);
  const [pending, setPending] = useState(false);
  const [settings,setSettings]=useState(null);
  const [folders,setFolders]=useState(null);
  const [attachments,setAttachments]=useState({});
  const [localImages,setLocalImages]=useState({});
  const [progress,setProgress]=useState(null);
  const socket = useRef(null);
  const session = useRef(input?.initialSessionKey || null);
  const hasChat = useRef(false);
  const onKeyRef = useRef(onSessionKey);
  onKeyRef.current = onSessionKey;
  const chat = useMemo(
    () => (fresh && liveChat ? { ...liveChat, session: NEW_SESSION, title: 'New session', rows: [], earlier: false, added: 0, busy: false, turn: undefined, approval: undefined, question: undefined, tasks: undefined, agents: undefined, stats: [], live: undefined } : liveChat),
    [fresh, liveChat],
  );
  const startFresh = useCallback(() => {
    freshBase.current = liveChat?.session ?? null;
    freshRef.current = true;
    setFresh(true);
    // The computer makes the chat for the phone alone, so a model or option picked before the first message is its own.
    if (socket.current?.ws.readyState === 1 && liveChat?.session) socket.current.send({ type: 'new', session: liveChat.session });
  }, [liveChat?.session]);
  const endFresh = useCallback(() => {
    freshRef.current = false;
    setFresh(false);
  }, []);
  const [replies,setReplies]=useState({});
  const reply=replies[chat?.session];
  const quote=useCallback(item=>setReplies(prev=>({...prev,[chat?.session]:item})),[chat?.session]);
  const fetchPart=useCallback((key,offset)=>new Promise((resolve,reject)=>{
    const connection=socket.current;
    if(!connection||connection.ws.readyState!==1||!chat?.session)return reject(Error('Disconnected'));
    const token=key+':'+offset;
    const finish=part=>{
      clearTimeout(timer);
      connection.files.delete(token);
      if(!part||part.failed)reject(Error('File unavailable. Check the original workspace on the computer.'));
      else resolve(part);
    };
    const timer=setTimeout(()=>finish(null),30000);
    connection.files.get(token)?.(null);
    connection.files.set(token,finish);
    connection.send({type:offset===null?'thumbnail':'download',session:chat.session,key,offset});
  }),[chat?.session]);
  useEffect(() => {
    let closed = false,
      expired = false,
      retry,
      attempts = 0;
    function open(local) {
      if (closed || expired) return;
      clearTimeout(retry);
      retry = null;
      const prev = socket.current;
      if (prev) {
        socket.current = null;
        prev.dispose?.();
      }
      const { lan, host, ticket } = pairing;
      const box = local ? wire(lan.shared, getRandomBytes(16), false) : null;
      const ws = new WebSocket(
        local ? 'ws://' + lan.address + ':' + lan.port + '/mobile' : 'wss://' + host + '/mobile',
      );
      let last = Date.now(),
        authenticated = false,
        hello = Boolean(box),
        poll,
        ended = false;
      function send(msg) {
        const data = JSON.stringify(msg);
        ws.send(box ? box.seal(data) : data);
      }
      function dispose() {
        if (ended) return;
        ended = true;
        clearInterval(poll);
        clearTimeout(deadline);
        for (const reject of handle.files.values()) reject(null);
        handle.cancel?.('Disconnected');
        try {
          ws.close();
        } catch {}
      }
      function finish(code, reason) {
        if (ended) return;
        dispose();
        if (socket.current !== handle) return;
        socket.current = null;
        if (closed) return;
        setPending(false);
        setError('');
        if (code === 4003) {
          expired = true;
          setError('Kod wygasł lub został użyty. Otwórz ikonę telefonu i sparuj ponownie.');
          return setStatus('Disconnected · Pair again');
        }
        if (!authenticated && local && host) {
          setStatus('Connecting via Cloudflare…');
          return open(false);
        }

        attempts += 1;
        if (attempts > 12) {
          return setStatus('Disconnected');
        }
        setStatus('Reconnecting · ' + attempts + '/12');
        const delay = Math.min(8000, attempts * 1500);
        retry = setTimeout(() => open(Boolean(lan)), delay);
      }
      const deadline = setTimeout(() => finish(0, 'Serwer nie odpowiada.'), local ? 3500 : 10000);
      const handle = { ws, send, files: new Map(), stop: () => finish(0), dispose, seen: () => last };
      socket.current = handle;
      const deviceLabel = hideDeviceName ? 'Phone' : device;
      const login = () => send(session.current ? { key: session.current } : { ticket, device: deviceLabel });
      ws.onopen = () => {
        if (ended || socket.current !== handle) return ws.close();
        if (box) ws.send(box.hello);
        else login();
      };
      ws.onmessage = ({ data }) => {
        if (closed || ended || socket.current !== handle) return;
        last = Date.now();
        let msg;
        try {
          if (hello) {
            hello = false;
            box.accept(data);
            return login();
          }
          msg = JSON.parse(box ? box.open(data) : data);
        } catch {
          return finish(0, 'Nie udało się potwierdzić połączenia.');
        }
        if (msg.key && !authenticated) {
          authenticated = true;
          clearTimeout(deadline);
          session.current = msg.key;
          onKeyRef.current?.(msg.key, msg.name);
          poll = setInterval(() => {
            if (Date.now() - last > 20000) return finish(0, 'Brak odpowiedzi z komputera.');
            if (ws.readyState === 1) send({ type: 'read' });
          }, 2000);
          setTransport(local ? 'Wi-Fi' : 'Cloudflare');
          if (!hasChat.current) setStatus('Syncing…');
          else setStatus('');
          setError('');
          send({ type: 'read' });
          send({ type: 'sessions' });
          send({ type: 'settings' });
          send({ type: 'usage' });
        } else if (msg.alive) {
          attempts = 0;
          if (hasChat.current) setStatus('');
        } else if (msg.sessions) setSessions(msg.sessions);
        else if (msg.models) setModels(msg.models);
        else if (msg.usage) setUsage(msg.usage);
        else if (msg.limits) setLimits(msg.limits);
        else if(msg.file){
          const f=msg.file;
          handle.files.get(f.id+':'+(f.thumb||f.preview?null:f.offset))?.(f);
        }
        else if(msg.siteIcon)siteIcons.accept(msg.siteIcon);
        else if(msg.widget||msg.widgetCall||msg.widgetAsk)widgetBus.emit(msg);
        else if(msg.ack)handle.ack?.(msg);
        else if(msg.transcript)handle.transcript?.(msg.transcript);
        else if(msg.settings)setSettings(msg.settings);
        else if(msg.folders)setFolders(msg.folders);
        else if(msg.favorite)setModels(prev=>prev?.map(m=>m.provider===msg.favorite.provider&&m.model===msg.favorite.model?{...m,favorite:msg.favorite.enabled}:m));
        else if (msg.sent) {
          if(freshRef.current){
            writeDraft(NEW_SESSION, '');
            setAttachments(prev=>({...prev,[NEW_SESSION]:[]}));
          }
          setReplies(prev=>({...prev,[msg.session]:null}));
          setAttachments(prev=>({...prev,[msg.session]:[]}));
          setPending(false);
          writeDraft(msg.session, '');
        } else if (msg.error) {
          handle.cancel?.(msg.error);
          if (msg.locked) {
            hasChat.current = false;
            setChat(null);
            setSessions(null);
            setModels(null);
            setUsage(null);setLimits(null);setSettings(null);setFolders(null);
          }
          setPending(false);
          setError(msg.error);
        } else if (msg.live) {
          setChat((prev) =>
            prev?.session === msg.session && prev.turn === msg.turn
              ? { ...prev, rows: [...prev.rows.slice(0, -1), msg.live.visuals || !prev.rows.at(-1)?.visuals ? msg.live : { ...msg.live, visuals: prev.rows.at(-1).visuals }] }
              : prev,
          );
        } else if (msg.rows) {
          if (freshRef.current && msg.session !== freshBase.current) {
            freshRef.current = false;
            setFresh(false);
            // Anything typed or attached meanwhile moves along (what was sent has been cleared already).
            writeDraft(msg.session, drafts.get(NEW_SESSION) || '');
            writeDraft(NEW_SESSION, '');
            setAttachments((prev) => ({ ...prev, [msg.session]: prev[NEW_SESSION] || [], [NEW_SESSION]: [] }));
            setReplies((prev) => ({ ...prev, [NEW_SESSION]: null }));
          }
          hasChat.current = true;
          attempts = 0;setStatus('');
          setChat(prev=>{
            if(prev?.session===msg.session){
              // Earlier turns the phone asked for come before the rows it has; `added` counts them.
              const first=prev.rows[0]?.key;
              const before=first?Math.max(0,msg.rows.findIndex(row=>row.key===first)):0;
              msg.added=(prev.added||0)+before;
              msg.rows=msg.rows.map((row,i)=>sameRow(prev.rows[i-before],row)?prev.rows[i-before]:row);
            }
            return msg;
          });
          setError((prev) => (prev.startsWith('Sesja incognito') ? '' : prev));
        }
      };
      ws.onclose = ({ code, reason }) => finish(code, reason);
    }
    open(Boolean(pairing.lan));
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (closed || expired || nextState !== 'active') return;
      const conn = socket.current;
      if (conn?.ws?.readyState === 1) {
        // After the screen was off the socket often looks open but is dead. If the computer does not answer within a moment,
        // connect again at once instead of waiting for the 20 second silence check.
        const askedAt = Date.now();
        try {
          conn.send({ type: 'read' });
          conn.send({ type: 'sessions' });
        } catch {
          conn.stop();
          return;
        }
        setTimeout(() => {
          if (closed || expired || socket.current !== conn || conn.seen() >= askedAt) return;
          attempts = 0;
          conn.dispose();
          socket.current = null;
          if (!hasChat.current) setStatus('Reconnecting…');
          open(Boolean(pairing.lan));
        }, 2500);
      } else if (conn?.ws?.readyState === 0) {
        // Already connecting; don't spawn a competing second socket.
        return;
      } else {
        attempts = 0;
        if (!hasChat.current) setStatus('Reconnecting…');
        open(Boolean(pairing.lan));
      }
    });
    return () => {
      closed = true;
      appSub.remove();
      clearTimeout(retry);
      const cur = socket.current;
      socket.current = null;
      cur?.dispose?.();
    };
  }, [pairing]);
  const act=useCallback((action)=>{
    if (socket.current?.ws.readyState !== 1) return false;
    setError('');
    // Only the first message of a new chat belongs to the chat that does not exist yet; everything else (a model, a setting, a list) is the computer's current one.
    socket.current.send({ ...action, session: fresh && action.type !== 'send' ? liveChat?.session : chat?.session });
    return true;
  },[chat?.session, fresh, liveChat?.session]);
  // Connector windows talk to the computer through the real (not the draft) session.
  useEffect(() => {
    widgetBus.session = liveChat?.session ?? null;
    widgetBus.send = (message) => {
      const connection = socket.current;
      if (!connection || connection.ws.readyState !== 1 || !widgetBus.session) return false;
      connection.send({ ...message, type: 'widget', session: widgetBus.session });
      return true;
    };
  }, [liveChat?.session]);
  // A computer that says whether there are earlier turns also finds the icons of sites.
  const findsIcons = liveChat?.earlier !== undefined && !status;
  useEffect(() => {
    if (!findsIcons) return;
    siteIcons.connect((host) => {
      const connection = socket.current;
      if (connection?.ws.readyState === 1) connection.send({ type: 'siteIcon', key: host });
    });
    return () => siteIcons.connect(null);
  }, [findsIcons]);
  const getDraft = useCallback(() => drafts.get(chat?.session) || '', [drafts, chat?.session]);
  const files = attachments[chat?.session] || EMPTY_FILES;
  const saveFiles = useCallback(
    (list) => setAttachments((prev) => ({ ...prev, [chat?.session]: list })),
    [chat?.session],
  );
  const attach = useCallback(async (kind) => {
    try {
      saveFiles(await pickFiles(files, kind));
    } catch (e) {
      setError(e.message);
    }
  }, [files, saveFiles]);
  const removeFile = useCallback(
    (index) => saveFiles(files.filter((_, i) => i !== index)),
    [files, saveFiles],
  );
  const setDraft = useCallback(
    (value) => writeDraft(chat?.session, value),
    [writeDraft, chat?.session],
  );
  const dismiss = useCallback(() => setError(''), []);
  const fail = useCallback((message) => setError(message), []);
  // A recording from the microphone button goes to the computer like an attachment; the chat's harness there writes it out.
  const dictate = useCallback(async (uri) => {
    const connection = socket.current;
    if (!chat?.session || !chat.context || !connection) {
      setError('Restart Relay on your computer.');
      return '';
    }
    try {
      const upload = await transfer(connection, chat, [{ uri, name: 'dictation.m4a', mime: 'audio/mp4', size: 0 }], () => {});
      let language = '';
      try { language = (Intl.DateTimeFormat().resolvedOptions().locale || '').slice(0, 2).toLowerCase(); } catch {}
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => done(Error('The computer did not answer in time.')), 100000);
        function done(error, text) {
          clearTimeout(timer);
          if (connection.transcript === listen) connection.transcript = null;
          if (connection.cancel === cancel) connection.cancel = null;
          if (error) reject(error);
          else resolve(text);
        }
        const cancel = (message) => done(Error(message));
        const listen = (result) => {
          if (result.id === upload) result.error ? done(Error(result.error)) : done(null, (result.text || '').trim());
        };
        connection.transcript = listen;
        connection.cancel = cancel;
        if (socket.current !== connection || connection.ws.readyState !== 1) return done(Error('Disconnected'));
        connection.send({ type: 'dictate', session: chat.session, context: chat.context, upload, language, provider: chat.provider, model: chat.model });
      });
    } catch (e) {
      setError(e.message);
      return '';
    }
  }, [chat]);
  const submit = useCallback(async () => {
    const text = getDraft().trim();
    if (pending || (!text && !files.length) || !chat?.model || status) return;
    const connection = socket.current;
    if (!chat.session || !chat.context || !connection) return setError('Restart Relay on your computer.');
    setPending(true);
    setError('');
    try {
      if (files.length) {
        setProgress(0);
        const imgs = {};
        for (const f of files) if (/^image\//.test(f.mime) || /\.(png|jpe?g|gif|webp)$/i.test(f.name)) imgs[f.name] = f.uri;
        if (Object.keys(imgs).length) setLocalImages((prev) => ({ ...prev, ...imgs }));
      }
      const upload = files.length ? await transfer(connection, chat, files, setProgress) : undefined;
      if (socket.current !== connection || !act({ type: 'send', text, context: chat.context, upload, reply: reply?.key }))
        throw Error('Disconnected');
    } catch (e) {
      setPending(false);
      setError(e.message);
    } finally {
      setProgress(null);
    }
  }, [pending, getDraft, files, chat, status, act, reply?.key]);
  return useMemo(
    () => ({
      chat,
      status,
      transport,
      error,
      sessions,
      models,
      usage,
      limits,
      fetchPart,
      reply,
      quote,
      settings,
      folders,
      files,
      localImages,
      attach,
      progress,
      removeFile,
      pending,
      act,
      submit,
      startFresh,
      endFresh,
      getDraft,
      subscribeDraft,
      setDraft,
      dismiss,
      dictate,
      fail,
    }),
    [
      chat,
      status,
      transport,
      error,
      sessions,
      models,
      usage,
      limits,
      fetchPart,
      reply,
      quote,
      settings,
      folders,
      files,
      localImages,
      attach,
      progress,
      removeFile,
      pending,
      act,
      submit,
      startFresh,
      endFresh,
      getDraft,
      subscribeDraft,
      setDraft,
      dismiss,
      dictate,
      fail,
    ],
  );
}
