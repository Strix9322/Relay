import React,{useEffect,useRef,useState} from 'react';
import {Animated,NativeModules,PanResponder,ScrollView,Image,View,Alert,Platform,Modal,useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg,{Circle,Path,Rect,Text as SvgText} from 'react-native-svg';
import {Directory,File,FileMode,Paths} from 'expo-file-system';
import {WebView} from 'react-native-webview';
import * as MediaLibrary from 'expo-media-library/legacy';
import {shareAsync} from 'expo-sharing';
import {toByteArray} from 'base64-js';
import Box from 'lucide-react-native/icons/box';
import Code from 'lucide-react-native/icons/code';
import Download from 'lucide-react-native/icons/download';
import Eye from 'lucide-react-native/icons/eye';
import Play from 'lucide-react-native/icons/play';
import Doc from 'lucide-react-native/icons/file-text';
import X from 'lucide-react-native/icons/x';
import {Enter,Tap,Label,row,fill,useTheme} from './ui';

const thumbCache = new Map();
function cacheThumb(id, part) {
  if (!id || !part?.thumb) return;
  if (thumbCache.has(id)) thumbCache.delete(id);
  thumbCache.set(id, part);
  if (thumbCache.size > 80) thumbCache.delete(thumbCache.keys().next().value);
}

async function saveDownloadedFile(file, isImage) {
  if (Platform.OS === 'android') {
    if (isImage) {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (perm.granted) {
        await MediaLibrary.saveToLibraryAsync(file.uri);
        Alert.alert('Saved to Gallery', file.name);
        return;
      }
      await shareAsync(file.uri);
      return;
    }
    if (NativeModules.RelayDownloads?.saveToDownloads) {
      await NativeModules.RelayDownloads.saveToDownloads(file.uri, file.name);
      Alert.alert('Saved to Downloads', file.name);
      return;
    }
    await shareAsync(file.uri);
    return;
  }
  await shareAsync(file.uri);
}

async function download(card,fetchPart,progress){
 const directory=new Directory(Paths.cache,'relay-'+card.id);
 directory.create({idempotent:true,intermediates:true});
 const file=new File(directory,card.name.replace(/[\\/:?%#\x00-\x1f]/g,'_').replace(/^\.+/,'').slice(-155)||'attachment');
 file.create({overwrite:true});
 const handle=file.open(FileMode.WriteOnly);
 let offset=0;
 try{
   for(;;){
    const part=await fetchPart(card.id,offset);
    if(part.offset!==offset)throw Error('Unexpected file offset');
    const data=toByteArray(part.data);
    await handle.writeBytes(data);
    offset+=data.length;
    progress(Math.round(100*offset/Math.max(1,part.size)));
    if(offset===part.size)break;
    if(!data.length||offset>part.size)throw Error('Incomplete file');
   }
 }finally{handle.close();}
 return file;
}
const CODE_LANGS = {
  py: 'Python',
  js: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  tsx: 'TSX',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  sh: 'Shell',
  c: 'C',
  cpp: 'C++',
  rs: 'Rust',
  go: 'Go',
  java: 'Java',
  kt: 'Kotlin',
  sql: 'SQL',
  yaml: 'YAML',
  yml: 'YAML',
  xml: 'XML',
};

function fileKind(name) {
  const ext = (String(name || '').split('.').pop() || '').toLowerCase();
  if (CODE_LANGS[ext]) return { color: null, tint: '#3b82f6', label: CODE_LANGS[ext], Icon: Code, isCode: true };
  if (ext === 'pdf') return { color: '#e5484d', label: 'PDF', Icon: Doc };
  if (/^(docx?|txt|md|rtf)$/.test(ext)) return { color: '#3b82f6', label: ext.toUpperCase(), Icon: Doc };
  if (/^(xlsx?|csv|tsv)$/.test(ext)) return { color: '#22a06b', label: ext.toUpperCase(), Icon: Doc };
  if (/^(pptx?|key)$/.test(ext)) return { color: '#f08a24', label: ext.toUpperCase(), Icon: Doc };
  if (/^(zip|tar|gz|rar|7z)$/.test(ext)) return { color: '#c28a1a', label: ext.toUpperCase(), Icon: Doc };
  if (/^(stl|obj|glb|gltf|3mf)$/.test(ext)) return { color: '#8b5cf6', label: ext.toUpperCase() + ' · 3D', Icon: Box };
  return { color: '#6b7280', label: ext ? ext.toUpperCase() : 'File', Icon: Doc };
}

function ImageViewerModal({ uri, name, onDownload, onClose }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const st = useRef({
    s: 1,
    x: 0,
    y: 0,
    baseS: 1,
    baseX: 0,
    baseY: 0,
    startX: 0,
    startY: 0,
    midX: 0,
    midY: 0,
    dist: 1,
    pinching: false,
    lastTap: 0,
  }).current;

  const clampPan = (s, x, y) => {
    const maxX = Math.max(0, ((s - 1) * width) / 2);
    const maxY = Math.max(0, ((s - 1) * height) / 2);
    return [Math.max(-maxX, Math.min(maxX, x)), Math.max(-maxY, Math.min(maxY, y))];
  };

  const animateTo = (s, x, y) => {
    st.s = s;
    st.x = x;
    st.y = y;
    Animated.parallel([
      Animated.spring(scale, { toValue: s, tension: 140, friction: 16, useNativeDriver: true }),
      Animated.spring(tx, { toValue: x, tension: 140, friction: 16, useNativeDriver: true }),
      Animated.spring(ty, { toValue: y, tension: 140, friction: 16, useNativeDriver: true }),
    ]).start();
  };

  const onTouchStart = (evt) => {
    const touches = evt.nativeEvent.touches || [];
    if (touches.length >= 2) {
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      st.pinching = true;
      st.dist = Math.max(1, Math.hypot(dx, dy));
      st.baseS = st.s;
      st.baseX = st.x;
      st.baseY = st.y;
      st.midX = (touches[0].pageX + touches[1].pageX) / 2;
      st.midY = (touches[0].pageY + touches[1].pageY) / 2;
      st.lastTap = 0;
      return;
    }
    if (touches.length === 1) {
      st.pinching = false;
      st.startX = touches[0].pageX;
      st.startY = touches[0].pageY;
      st.baseX = st.x;
      st.baseY = st.y;
      const now = Date.now();
      if (now - st.lastTap < 280) {
        st.lastTap = 0;
        if (st.s > 1.1) animateTo(1, 0, 0);
        else animateTo(2.5, 0, 0);
      } else {
        st.lastTap = now;
      }
    }
  };

  const onTouchMove = (evt) => {
    const touches = evt.nativeEvent.touches || [];
    if (touches.length >= 2) {
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      const d = Math.max(1, Math.hypot(dx, dy));
      const mx = (touches[0].pageX + touches[1].pageX) / 2;
      const my = (touches[0].pageY + touches[1].pageY) / 2;
      if (!st.pinching) {
        st.pinching = true;
        st.dist = d;
        st.baseS = st.s;
        st.baseX = st.x;
        st.baseY = st.y;
        st.midX = mx;
        st.midY = my;
      }
      const nextS = Math.max(0.85, Math.min(6, st.baseS * (d / st.dist)));
      const [nx, ny] = clampPan(nextS, st.baseX + (mx - st.midX), st.baseY + (my - st.midY));
      st.s = nextS;
      st.x = nx;
      st.y = ny;
      scale.setValue(nextS);
      tx.setValue(nx);
      ty.setValue(ny);
      return;
    }
    if (touches.length === 1 && !st.pinching && st.s > 1.02) {
      const [nx, ny] = clampPan(st.s, st.baseX + (touches[0].pageX - st.startX), st.baseY + (touches[0].pageY - st.startY));
      st.x = nx;
      st.y = ny;
      tx.setValue(nx);
      ty.setValue(ny);
    }
  };

  const onTouchEnd = (evt) => {
    const touches = evt.nativeEvent.touches || [];
    if (touches.length === 1) {
      st.pinching = false;
      st.startX = touches[0].pageX;
      st.startY = touches[0].pageY;
      st.baseX = st.x;
      st.baseY = st.y;
      return;
    }
    if (touches.length === 0) {
      st.pinching = false;
      if (st.s < 1.02) {
        animateTo(1, 0, 0);
      } else {
        const [cx, cy] = clampPan(st.s, st.x, st.y);
        if (cx !== st.x || cy !== st.y) animateTo(st.s, cx, cy);
      }
    }
  };

  return (
    <Modal visible statusBarTranslucent onRequestClose={onClose} animationType="fade">
      <View style={[fill, { backgroundColor: t.bg }]}>
        <View
          style={[
            row,
            {
              paddingTop: Math.max(insets.top, 8) + 4,
              paddingBottom: 10,
              paddingHorizontal: 14,
              gap: 14,
              borderBottomWidth: 0.6,
              borderBottomColor: t.line,
              zIndex: 10,
              backgroundColor: t.bg,
            },
          ]}
        >
          <Label strong size={15} style={fill} numberOfLines={1}>
            {name}
          </Label>
          {!!onDownload && (
            <Tap label="Download" hitSlop={10} onPress={onDownload} style={{ padding: 4 }}>
              <Download size={20} color={t.text} />
            </Tap>
          )}
          <Tap label="Close" hitSlop={10} onPress={onClose} style={{ padding: 4 }}>
            <X size={22} color={t.text} />
          </Tap>
        </View>
        <View
          collapsable={false}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
          style={[fill, { overflow: 'hidden', justifyContent: 'center', alignItems: 'center', paddingBottom: insets.bottom }]}
        >
          <Animated.Image
            source={{ uri }}
            resizeMode="contain"
            style={{
              width: '100%',
              height: '100%',
              transform: [{ translateX: tx }, { translateY: ty }, { scale }],
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

export function ImageGallery({ cards, fetchPart }) {
  const t = useTheme();
  const { width: screenW } = useWindowDimensions();
  const [active, setActive] = useState(0);
  const [thumbs, setThumbs] = useState(() => {
    const initial = {};
    for (const c of cards) {
      const hit = thumbCache.get(c.id);
      if (hit) initial[c.id] = hit;
    }
    return initial;
  });
  const [progress, update] = useState(null);
  const [preview, show] = useState(null);

  useEffect(() => {
    let alive = true;
    const timers = [];
    const load = (card, attempt = 0) => {
      if (!alive) return;
      const hit = thumbCache.get(card.id);
      if (hit) {
        setThumbs((prev) => (prev[card.id] ? prev : { ...prev, [card.id]: hit }));
        return;
      }
      fetchPart?.(card.id, null)
        .then((part) => {
          if (alive && part?.thumb) {
            cacheThumb(card.id, part);
            setThumbs((prev) => ({ ...prev, [card.id]: part }));
          } else if (alive && attempt < 3) timers.push(setTimeout(() => load(card, attempt + 1), 1500));
        })
        .catch(() => {
          if (alive && attempt < 3) timers.push(setTimeout(() => load(card, attempt + 1), 1500));
        });
    };
    for (const card of cards) {
      if (!thumbs[card.id]) load(card, 0);
    }
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
    };
  }, [cards.map((c) => c.id).join(','), fetchPart]);

  const current = cards[Math.min(active, cards.length - 1)] || cards[0];
  if (!current) return null;
  const curThumb = thumbs[current.id];

  async function open(card, save) {
    if (progress !== null) return;
    update(0);
    try {
      const file = await download(card, fetchPart, update);
      if (!save) return show({ uri: file.uri, card });
      await saveDownloadedFile(file, true);
    } catch (e) {
      if (!/cancel/i.test(e.message)) Alert.alert('Attachment', e.message);
    } finally {
      update(null);
    }
  }

  const rawRatio = Number(curThumb?.ratio);
  const ratio = Number.isFinite(rawRatio) && rawRatio > 0 ? Math.max(0.45, Math.min(2.4, rawRatio)) : 1.35;
  const maxW = cards.length > 1 ? Math.min(290, screenW - 114) : Math.min(340, screenW - 38);
  const maxH = 340;
  let imgW = maxW;
  let imgH = imgW / ratio;
  if (imgH > maxH) {
    imgH = maxH;
    imgW = imgH * ratio;
  }
  imgW = Math.round(imgW);
  imgH = Math.round(imgH);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, alignSelf: 'flex-start' }}>
      <View
        style={{
          width: imgW,
          height: curThumb?.thumb ? imgH : 150,
          borderRadius: 12,
          overflow: 'hidden',
          backgroundColor: t.card,
          borderWidth: 0.8,
          borderColor: t.line,
        }}
      >
        {curThumb?.thumb ? (
          <View style={{ width: imgW, height: imgH }}>
            <Tap onPress={() => open(current, false)}>
              <Image
                resizeMode="cover"
                source={{ uri: curThumb.thumb }}
                style={{ width: imgW, height: imgH }}
              />
            </Tap>
            {progress !== null ? (
              <UploadRing progress={progress} size={40} />
            ) : (
              <Tap
                hitSlop={8}
                label={'Download ' + current.name}
                onPress={() => open(current, true)}
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  backgroundColor: '#0000007a',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Download size={15} color="#ffffff" />
              </Tap>
            )}
          </View>
        ) : (
          <View style={{ height: 150, alignItems: 'center', justifyContent: 'center', padding: 12 }}>
            <Label muted size={12.5} numberOfLines={2} style={{ textAlign: 'center' }}>
              {current.name}
            </Label>
          </View>
        )}
      </View>

      {cards.length > 1 && (
        <View style={{ width: 62, gap: 8 }}>
          {cards.map((card, i) => {
            const selected = i === Math.min(active, cards.length - 1);
            const th = thumbs[card.id]?.thumb;
            return (
              <Tap
                key={card.id}
                onPress={() => setActive(i)}
                style={{
                  width: 62,
                  height: 62,
                  borderRadius: 10,
                  overflow: 'hidden',
                  backgroundColor: t.card,
                  borderWidth: selected ? 2 : 0.8,
                  borderColor: selected ? t.accent : t.line,
                }}
              >
                {th ? (
                  <Image source={{ uri: th }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
                ) : (
                  <View style={[fill, { alignItems: 'center', justifyContent: 'center', padding: 4 }]}>
                    <Label muted size={9} numberOfLines={2}>
                      {card.name}
                    </Label>
                  </View>
                )}
              </Tap>
            );
          })}
        </View>
      )}

      {!!preview && (
        <ImageViewerModal
          uri={preview.uri}
          name={preview.card.name}
          onDownload={() => open(preview.card, true)}
          onClose={() => show(null)}
        />
      )}
    </View>
  );
}

function PythonLogo({ size = 24 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 128 128">
      <Path
        fill="#387EB8"
        d="M63.391 1.988c-4.222.02-8.252.379-11.8 1.007-10.45 1.846-12.346 5.71-12.346 12.837v9.411h24.693v3.137H29.977c-7.176 0-13.46 4.313-15.426 12.521-2.268 9.405-2.368 15.275 0 25.096 1.755 7.311 5.947 12.519 13.124 12.519h8.491V67.234c0-8.151 7.051-15.34 15.426-15.34h24.665c6.866 0 12.346-5.654 12.346-12.548V15.833c0-6.693-5.646-11.72-12.346-12.837-4.244-.706-8.645-1.027-12.866-1.008zM50.037 9.557c2.55 0 4.634 2.117 4.634 4.721 0 2.593-2.083 4.69-4.634 4.69-2.56 0-4.633-2.097-4.633-4.69-.001-2.604 2.073-4.721 4.633-4.721z"
        transform="translate(0 10.26)"
      />
      <Path
        fill="#FFD43B"
        d="M91.682 28.38v10.966c0 8.5-7.208 15.655-15.426 15.655H51.591c-6.756 0-12.346 5.783-12.346 12.549v23.515c0 6.691 5.818 10.628 12.346 12.547 7.816 2.297 15.312 2.713 24.665 0 6.216-1.801 12.346-5.423 12.346-12.547v-9.412H63.938v-3.138h37.012c7.176 0 9.852-5.005 12.348-12.519 2.578-7.735 2.467-15.174 0-25.096-1.774-7.145-5.161-12.521-12.348-12.521h-9.268zM77.809 87.927c2.561 0 4.634 2.097 4.634 4.692 0 2.602-2.074 4.719-4.634 4.719-2.55 0-4.633-2.117-4.633-4.719 0-2.595 2.083-4.692 4.633-4.692z"
        transform="translate(0 10.26)"
      />
    </Svg>
  );
}

function LangBadge({ text, bg, ink = '#ffffff', size = 24 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={1} y={1} width={22} height={22} rx={6} fill={bg} />
      <SvgText x={12} y={15.5} fontSize={text.length > 2 ? 7.5 : 9.5} fontWeight="700" fill={ink} textAnchor="middle">
        {text}
      </SvgText>
    </Svg>
  );
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function FileTile({ name }) {
  const t = useTheme();
  const ext = (String(name || '').split('.').pop() || '').toLowerCase();
  const base = {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  };
  if (ext === 'py') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <PythonLogo size={22} />
      </View>
    );
  }
  if (ext === 'js' || ext === 'jsx') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <LangBadge text="JS" bg="#f7df1e" ink="#111111" size={24} />
      </View>
    );
  }
  if (ext === 'ts' || ext === 'tsx') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <LangBadge text="TS" bg="#3178c6" ink="#ffffff" size={24} />
      </View>
    );
  }
  if (ext === 'html') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <LangBadge text="HTML" bg="#e34f26" ink="#ffffff" size={24} />
      </View>
    );
  }
  if (ext === 'css') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <LangBadge text="CSS" bg="#264de4" ink="#ffffff" size={24} />
      </View>
    );
  }
  if (ext === 'json') {
    return (
      <View style={[base, { backgroundColor: t.bubble, borderWidth: 0.8, borderColor: t.line }]}>
        <LangBadge text="{}" bg="#4b5563" ink="#facc15" size={24} />
      </View>
    );
  }
  const kind = fileKind(name);
  const KindIcon = kind.Icon;
  return (
    <View
      style={[
        base,
        {
          backgroundColor: kind.color || t.bubble,
          borderWidth: kind.color ? 0 : 0.8,
          borderColor: t.line,
        },
      ]}
    >
      <KindIcon size={19} color={kind.color ? '#ffffff' : t.accent} />
    </View>
  );
}

// A video of a reply: its picture in its own shape, and after a tap the player in the same place.
export function VideoCard({card,fetchPart}){
 const {width:screenW}=useWindowDimensions();
 const t=useTheme();
 const [poster,set]=useState(null);
 const [progress,update]=useState(null);
 const [page,setPage]=useState(null);
 const file=useRef(null);
 useEffect(()=>{
   let active=true;
   fetchPart(card.id,null).then(part=>{if(active)set(part);}).catch(()=>{});
   return ()=>{active=false;};
 },[card.id,fetchPart]);
 const ratio=Number(poster?.ratio)>0?Number(poster.ratio):16/9;
 let width=Math.min(340,screenW-38),height=width/ratio;
 if(height>420){height=420;width=height*ratio;}
 async function run(save){
   if(progress!==null)return;
   update(0);
   try{
    file.current??=await download(card,fetchPart,update);
    if(save)return await saveDownloadedFile(file.current,true);
    // A local page beside the file: the system player of the web view, with its controls and full screen.
    const html=new File(file.current.parentDirectory,'player.html');
    html.create({overwrite:true});
    html.write('<meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#000"><video src="'+encodeURIComponent(file.current.name)+'" controls autoplay playsinline style="width:100vw;height:100vh;object-fit:contain"></video>');
    setPage({uri:html.uri,folder:file.current.parentDirectory.uri});
   }catch(e){if(!/cancel/i.test(e.message))Alert.alert('Video',e.message);}
   finally{update(null);}
 }
 const corner={position:'absolute',top:8,right:8,width:30,height:30,borderRadius:15,backgroundColor:'#00000088',alignItems:'center',justifyContent:'center'};
 return (
   <View style={{alignSelf:'flex-start',width:Math.round(width),height:Math.round(height),borderRadius:12,overflow:'hidden',backgroundColor:'#000'}}>
     {page ? (
       <WebView
         source={{uri:page.uri}}
         originWhitelist={['file://*']}
         allowFileAccess
         allowingReadAccessToURL={page.folder}
         allowsInlineMediaPlayback
         allowsFullscreenVideo
         mediaPlaybackRequiresUserAction={false}
         onShouldStartLoadWithRequest={request=>request.url.startsWith('file://')}
         style={{flex:1,backgroundColor:'#000'}}
       />
     ) : (
       <Tap label={'Play '+card.name} onPress={()=>run(false)} style={{flex:1,alignItems:'center',justifyContent:'center'}}>
         {poster?.thumb ? <Image resizeMode="cover" source={{uri:poster.thumb}} style={{position:'absolute',top:0,left:0,right:0,bottom:0}} /> : null}
         {progress===null ? (
           <View style={{width:52,height:52,borderRadius:26,backgroundColor:'#000000a0',alignItems:'center',justifyContent:'center'}}>
             <Play size={22} color="#ffffff" fill="#ffffff" />
           </View>
         ) : <UploadRing progress={progress} size={52} />}
       </Tap>
     )}
     {!page && progress===null ? (
       <Tap hitSlop={8} label={'Download '+card.name} onPress={()=>run(true)} style={corner}>
         <Download size={15} color="#ffffff" />
       </Tap>
     ) : null}
   </View>
 );
}

// The text of a file on the whole screen; `line` is marked and scrolled to.
function TextPreview({card,text,line,size,onSave,onClose}){
 const t=useTheme();
 const insets=useSafeAreaInsets();
 const scroll=useRef(null);
 const lines=line?text.split('\n'):null;
 const at=lines&&line<=lines.length?line-1:-1;
 const block={fontFamily:'monospace',lineHeight:20};
 return (
   <Modal visible statusBarTranslucent onRequestClose={onClose} animationType="fade">
     <View style={[fill, { backgroundColor: t.bg, paddingTop: Math.max(insets.top, 8) + 4, paddingBottom: Math.max(insets.bottom, 16) }]}>
       <View style={[row, { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 0.6, borderBottomColor: t.line }]}>
         <FileTile name={card.name} />
         <View style={fill}>
           <Label strong size={15} numberOfLines={1}>
             {card.name}
           </Label>
           <Label muted size={12}>
             {[fileKind(card.name).label, formatBytes(size || card.size), at>=0 && 'Line ' + line].filter(Boolean).join(' · ')}
           </Label>
         </View>
         <Tap label="Download" hitSlop={8} onPress={onSave}>
           <Download size={19} color={t.text} />
         </Tap>
         <Tap label="Close" hitSlop={8} onPress={onClose}>
           <X size={20} color={t.text} />
         </Tap>
       </View>
       <ScrollView ref={scroll} contentContainerStyle={{ padding: 16 }}>
         {at < 0 ? <Label selectable size={13} style={block}>{text}</Label> : (
           <>
             {at > 0 && <Label selectable size={13} style={block}>{lines.slice(0, at).join('\n')}</Label>}
             <View
               onLayout={({ nativeEvent }) => scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 140), animated: false })}
               style={{ marginHorizontal: -16, paddingHorizontal: 16, backgroundColor: t.accent + '26' }}
             >
               <Label selectable size={13} style={block}>{lines[at] || ' '}</Label>
             </View>
             {at < lines.length - 1 && <Label selectable size={13} style={block}>{lines.slice(at + 1).join('\n')}</Label>}
           </>
         )}
       </ScrollView>
     </View>
   </Modal>
 );
}

const isText=name=>fileKind(name).isCode||/\.(txt|md|csv|tsv|svg|json|html?|css|cjs|mjs|toml|cs|php|rb|swift|lua|vue|scss|sass|ini|ps1|bat|cmd|bash|hpp|h|cc|log)$/i.test(name);

// Opens the file of a tapped link: fetched from the computer, then shown.
export function FileOpener({card,line,fetchPart,onClose}){
 const t=useTheme();
 const [shown,show]=useState(null);
 const closed=useRef(false);
 useEffect(()=>{
   closed.current=false;
   (async()=>{
     try{
       const file=await download(card,fetchPart,()=>{});
       if(closed.current)return;
       if(card.image)return show({uri:file.uri,file});
       if(isText(card.name)){const text=await file.text();if(!closed.current)show({text,file});return;}
       if(await file.canPreview())await file.preview();else await shareAsync(file.uri);
       onClose();
     }catch(e){if(closed.current)return;if(!/cancel/i.test(e.message))Alert.alert('Attachment',e.message);onClose();}
   })();
   return ()=>{closed.current=true;};
 },[card.id]);
 const save=()=>void saveDownloadedFile(shown.file,Boolean(card.image)).catch(e=>Alert.alert('Attachment',e.message));
 if(!shown)return <Label muted size={12} color={t.muted}>Opening {card.name}…</Label>;
 if(shown.uri)return <ImageViewerModal uri={shown.uri} name={card.name} onDownload={save} onClose={onClose} />;
 return <TextPreview card={card} text={shown.text} line={line} size={shown.file.size} onSave={save} onClose={onClose} />;
}

export function FileCard({card,fetchPart}){
 const t=useTheme();
 const [thumb,set]=useState(null);
 const [progress,update]=useState(null);
 const [preview,show]=useState('');
 const [textPreview,showText]=useState('');
 const [knownSize,setKnownSize]=useState(card.size||0);
 useEffect(()=>{
   let active=true;
   if(card.image)fetchPart(card.id,null).then(part=>{if(active)set(part);}).catch(()=>{});
   return ()=>{active=false;};
 },[card.id,fetchPart]);
 async function open(save){
   if(progress!==null)return;
   update(0);
   try{
    const file=await download(card,fetchPart,update);
    try{if(file.size)setKnownSize(file.size);}catch{}
    if(!save&&card.image)return show(file.uri);
    if(!save&&isText(card.name)){
      const text=await file.text();
      return showText(text);
    }
    if(!save&&await file.canPreview())return await file.preview();
    if(save)await saveDownloadedFile(file, Boolean(card.image));
    else await shareAsync(file.uri);
   }catch(e){if(!/cancel/i.test(e.message))Alert.alert('Attachment',e.message);}
   finally{update(null);}
 }
 if (card.image) {
   return (
     <View style={{ alignSelf: 'flex-start', maxWidth: '100%', width: 300, borderRadius: 12, overflow: 'hidden' }}>
       {thumb?.thumb ? (
         <View>
           <Tap onPress={() => open(false)}>
             <Image
               resizeMode="cover"
               source={{ uri: thumb.thumb }}
               style={{ width: '100%', aspectRatio: Math.max(0.55, Math.min(2.2, thumb.ratio || 1)), maxHeight: 340 }}
             />
           </Tap>
           {progress !== null ? (
             <UploadRing progress={progress} size={40} />
           ) : (
             <Tap
               hitSlop={8}
               label={'Download ' + card.name}
               onPress={() => open(true)}
               style={{
                 position: 'absolute',
                 top: 8,
                 right: 8,
                 width: 30,
                 height: 30,
                 borderRadius: 15,
                 backgroundColor: '#00000088',
                 alignItems: 'center',
                 justifyContent: 'center',
               }}
             >
               <Download size={15} color="#ffffff" />
             </Tap>
           )}
         </View>
       ) : (
         <Tap
           onPress={() => open(false)}
           style={[
             row,
             {
               padding: 12,
               borderRadius: 12,
               backgroundColor: t.card,
               borderWidth: 1,
               borderColor: t.line,
             },
           ]}
         >
           <Label muted size={13} numberOfLines={1} style={fill}>
             {card.name}
           </Label>
           <Download size={16} color={t.muted} />
         </Tap>
       )}
       {!!preview && (
         <ImageViewerModal
           uri={preview}
           name={card.name}
           onDownload={() => open(true)}
           onClose={() => show('')}
         />
       )}
     </View>
   );
 }
 const kind = fileKind(card.name);
 const sizeLabel = formatBytes(knownSize || card.size);
 return (
   <View
     style={[
       row,
       {
         alignSelf: 'flex-start',
         maxWidth: '100%',
         gap: 11,
         paddingVertical: 9,
         paddingHorizontal: 10,
         borderRadius: 14,
         backgroundColor: t.card,
         borderColor: t.line,
         borderWidth: 1,
       },
     ]}
   >
     <FileTile name={card.name} />
     <View style={{ flexShrink: 1, maxWidth: 155, gap: 2 }}>
       <Label strong size={14} numberOfLines={1}>
         {card.name}
       </Label>
       <Label muted size={12} numberOfLines={1}>
         {[kind.label, sizeLabel].filter(Boolean).join(' · ')}
       </Label>
     </View>
     {progress !== null ? (
       <Label muted size={12} style={{ fontVariant: ['tabular-nums'], paddingHorizontal: 8 }}>
         {progress}%
       </Label>
     ) : (
       <View
         style={[
           row,
           {
             gap: 0,
             height: 34,
             borderRadius: 10,
             borderWidth: 1,
             borderColor: t.line,
             backgroundColor: t.bg + '66',
             overflow: 'hidden',
           },
         ]}
       >
         <Tap
           label={'Preview ' + card.name}
           onPress={() => open(false)}
           style={[row, { gap: 5, paddingHorizontal: 10, height: '100%' }]}
         >
           {kind.isCode ? <Code size={13} color={t.muted} /> : <Eye size={13} color={t.muted} />}
           <Label size={12.5} color={t.text}>
             Preview
           </Label>
         </Tap>
         <View style={{ width: 1, height: '100%', backgroundColor: t.line }} />
         <Tap
           label={'Download ' + card.name}
           hitSlop={4}
           onPress={() => open(true)}
           style={{ width: 32, height: '100%', alignItems: 'center', justifyContent: 'center' }}
         >
           <Download size={14} color={t.muted} />
         </Tap>
       </View>
     )}
     {!!textPreview && <TextPreview card={card} text={textPreview} size={knownSize} onSave={() => open(true)} onClose={() => showText('')} />}
   </View>
 );
}

function UploadRing({ progress, size = 34 }) {
  const pct = Math.max(0, Math.min(100, Number(progress) || 0));
  const r = 13;
  const c = 2 * Math.PI * r;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        inset: 0,
        backgroundColor: '#0000007a',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} viewBox="0 0 32 32">
          <Circle cx={16} cy={16} r={r} stroke="#ffffff38" strokeWidth={3} fill="none" />
          <Circle
            cx={16}
            cy={16}
            r={r}
            stroke="#ffffff"
            strokeWidth={3}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={[c, c]}
            strokeDashoffset={c * (1 - pct / 100)}
            transform="rotate(-90 16 16)"
          />
        </Svg>
        <Label
          strong
          size={9.5}
          color="#ffffff"
          style={{ position: 'absolute', fontVariant: ['tabular-nums'] }}
        >
          {Math.round(pct)}%
        </Label>
      </View>
    </View>
  );
}

export function UserImages({ cards = [], files = [], localImages, fetchPart }) {
  const t = useTheme();
  const [thumbs, setThumbs] = useState({});
  const [preview, setPreview] = useState(null);
  const imageCards = cards.filter((c) => c.image);
  const imageNames = files.filter((n) => /\.(png|jpe?g|gif|webp)$/i.test(n));
  const items = imageCards.length
    ? imageCards.map((c) => ({ id: c.id, name: c.name, card: c, local: localImages?.[c.name] }))
    : imageNames
        .filter((name) => localImages?.[name])
        .map((name, i) => ({ id: 'local-' + i + '-' + name, name, card: null, local: localImages[name] }));

  useEffect(() => {
    let active = true;
    const timers = [];
    const load = (item, attempt = 0) => {
      if (!active) return;
      fetchPart?.(item.card.id, null)
        .then((part) => {
          if (active && part?.thumb) setThumbs((prev) => ({ ...prev, [item.id]: part }));
          else if (active && attempt < 3) timers.push(setTimeout(() => load(item, attempt + 1), 1500));
        })
        .catch(() => {
          if (active && attempt < 3) timers.push(setTimeout(() => load(item, attempt + 1), 1500));
        });
    };
    for (const item of items) {
      if (!item.card || item.local || thumbs[item.id]) continue;
      load(item, 0);
    }
    return () => {
      active = false;
      timers.forEach(clearTimeout);
    };
  }, [imageCards.map((c) => c.id).join(','), fetchPart]);

  if (!items.length) return null;
  const single = items.length === 1;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
      {items.map((item) => {
        const uri = item.local || thumbs[item.id]?.thumb;
        const rawRatio = Number(thumbs[item.id]?.ratio);
        const ratio = Number.isFinite(rawRatio) && rawRatio > 0 ? Math.max(0.45, Math.min(2.2, rawRatio)) : 1;
        let uw = 210;
        let uh = uw / ratio;
        if (uh > 240) {
          uh = 240;
          uw = uh * ratio;
        }
        return (
          <Tap
            key={item.id}
            disabled={!uri}
            onPress={() => setPreview({ uri, name: item.name })}
            style={{
              borderRadius: 12,
              overflow: 'hidden',
            }}
          >
            {uri ? (
              <Image
                source={{ uri }}
                resizeMode="cover"
                style={single ? { width: Math.round(uw), height: Math.round(uh) } : { width: 100, height: 100 }}
              />
            ) : (
              <View style={{ width: single ? 160 : 100, height: 100, alignItems: 'center', justifyContent: 'center', padding: 8 }}>
                <Label muted size={11} numberOfLines={2} style={{ textAlign: 'center' }}>
                  {item.name}
                </Label>
              </View>
            )}
          </Tap>
        );
      })}
      {!!preview && (
        <ImageViewerModal uri={preview.uri} name={preview.name} onClose={() => setPreview(null)} />
      )}
    </View>
  );
}

export function AttachmentTray({relay}){
 const t=useTheme();
 const [preview,show]=useState(null);
 if(!relay.files.length)return null;
 const uploading=relay.progress!==null;
 return <Enter axis="y" distance={-7}>
 <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={[row,{gap:8,padding:10,paddingBottom:2}]}>
 {relay.files.map((file,i)=>{
 const image=/^image\//.test(file.mime)||/\.(png|jpe?g|gif|webp)$/i.test(file.name);
 return <View key={file.uri+i} style={{borderRadius:10,overflow:'hidden'}}>
 {image?uploading?<View><Image accessibilityLabel={file.name} source={{uri:file.uri}} resizeMode="cover" style={{width:64,height:64}}/><UploadRing progress={relay.progress}/></View>:<Tap onPress={()=>show(file)}><Image accessibilityLabel={file.name} source={{uri:file.uri}} resizeMode="cover" style={{width:64,height:64}}/></Tap>:
 <View style={[row,{width:200,height:64,paddingLeft:10,paddingRight:28,backgroundColor:t.card,borderColor:t.line,borderWidth:1,borderRadius:12,overflow:'hidden'}]}>
 <Doc color={t.accent} size={24}/><View style={fill}><Label strong numberOfLines={1} size={14}>{file.name}</Label><Label muted size={12}>{file.name.split('.').pop().toUpperCase()} · {Math.ceil(file.size/1024)} KB</Label></View>{uploading&&<UploadRing progress={relay.progress}/>}</View>}
 {!uploading&&<Tap label={'Remove '+file.name} hitSlop={5} disabled={relay.pending} onPress={()=>relay.removeFile(i)} style={{position:'absolute',right:3,top:3,width:21,height:21,borderRadius:11,backgroundColor:'#000b',alignItems:'center',justifyContent:'center'}}><X color="#fff" size={13}/></Tap>}
 </View>;
 })}
 </ScrollView>
 {!!preview && <ImageViewerModal uri={preview.uri} name={preview.name} onClose={() => show(null)} />}
 </Enter>;
}
