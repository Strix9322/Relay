import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  BackHandler,
  Easing,
  Image,
  Keyboard,
  LayoutAnimation,
  Linking,
  Modal,
  StatusBar,
  StyleSheet,
  Switch,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { CameraView, scanFromURLAsync, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ChartNoAxesColumn from 'lucide-react-native/icons/chart-no-axes-column';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import EyeOff from 'lucide-react-native/icons/eye-off';
import ImageIcon from 'lucide-react-native/icons/image';
import KeyboardIcon from 'lucide-react-native/icons/keyboard';
import MessagesSquare from 'lucide-react-native/icons/messages-square';
import ScanLine from 'lucide-react-native/icons/scan-line';
import Settings2 from 'lucide-react-native/icons/settings-2';
import SquarePen from 'lucide-react-native/icons/square-pen';
import { privateIp } from './wire';
import { device, useRelay } from './useRelay';
import { useUpdater } from './useUpdater';
import { Enter, Glass, Label, PopScale, Tap, Theme, fill, haptic, row, useTheme } from './ui';
import { ToastHost } from './Notices';
import themes from './themes.json';
import { Models, Settings, Usage } from './Screens';
import { Chats } from './Home';
import { Thread } from './Thread';

function Pair({ connect, hideDeviceName, setHideDeviceName, onCancel }) {
  const t = useTheme();
  const [permission, ask, getPermission] = useCameraPermissions();
  const [scan, setScan] = useState(false);
  const [error, setError] = useState('');
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState('');
  const once = useRef(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission();
    });
    return () => sub.remove();
  }, [getPermission]);
  function scanned({ data }) {
    if (once.current) return;
    try {
      const { host, ticket, lan } = JSON.parse(data);
      const local =
        privateIp(lan?.address) &&
        Number.isInteger(lan.port) &&
        lan.port > 0 &&
        lan.port <= 65535 &&
        typeof lan.shared === 'string' &&
        /^[a-zA-Z0-9+/]{43}=$/.test(lan.shared);
      if (
        (!host && !local) ||
        (host !== undefined &&
          (typeof host !== 'string' || !/^[a-z0-9-]+\.trycloudflare\.com$/.test(host))) ||
        typeof ticket !== 'string' ||
        !/^[a-f0-9]{64}$/.test(ticket)
      )
        throw Error();
      once.current = true;
      haptic('success');
      connect({ host, ticket, lan: local ? lan : null });
    } catch {
      setError('This QR code is not a Relay pairing code.');
    }
  }
  // A picture of the code (a screenshot, a photo) instead of the camera.
  async function fromImage() {
    setError('');
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const found = await scanFromURLAsync(picked.assets[0].uri, ['qr']);
      const data = found?.[0]?.data;
      if (!data) return setError('No QR code found in that image.');
      scanned({ data });
    } catch {
      setError('Could not read that image.');
    }
  }
  return (
    <View style={fill}>
      {!!onCancel && (
        <View style={[row, { paddingHorizontal: 16, height: 58, borderBottomWidth: 0.6, borderColor: t.line }]}>
          <Tap label="Cancel" hitSlop={10} onPress={onCancel} style={[row, { gap: 4 }]}>
            <ChevronLeft color={t.text} size={22} />
            <Label size={15} muted>
              Back
            </Label>
          </Tap>
          <View style={fill} />
          <Label strong size={17}>
            Add device
          </Label>
        </View>
      )}
      <Enter axis="y" style={[fill, { alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24 }]}>
        <Image source={require('./icon.png')} style={{ width: 68, height: 68 }} />
        <Label strong size={30}>
          {onCancel ? 'Add device' : 'Relay'}
        </Label>
        <Label muted size={15} style={{ textAlign: 'center', lineHeight: 22, maxWidth: 310 }}>
          Open the phone icon in Relay on your computer and choose a connection.
        </Label>

        <Glass radius={17} style={{ width: '100%', maxWidth: 340, paddingHorizontal: 14, paddingVertical: 4 }}>
          <View style={[row, { paddingVertical: 11, gap: 10 }]}>
            <EyeOff size={18} color={hideDeviceName ? t.accent : t.muted} />
            <View style={fill}>
              <Label strong size={14}>
                Hide device name
              </Label>
              <Label muted size={12}>
                {hideDeviceName ? 'Appears as "Phone" on computer' : `Appears as "${device}"`}
              </Label>
            </View>
            <Switch
              trackColor={{ true: t.accent, false: t.line }}
              value={hideDeviceName}
              onValueChange={setHideDeviceName}
            />
          </View>
        </Glass>

        {scan && permission?.granted ? (
          <View style={{ width: '78%', maxWidth: 260, aspectRatio: 1, borderRadius: 24, overflow: 'hidden' }}>
            <CameraView
              style={StyleSheet.absoluteFill}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={scanned}
            />
          </View>
        ) : (
          <Tap
            onPress={async () => {
              setError('');
              const current = permission ?? (await getPermission());
              if (current?.granted) return setScan(true);
              // Always ask: Android may report "cannot ask again" before the dialog was ever shown. The settings are never opened on their own.
              const res = await ask();
              if (res?.granted) return setScan(true);
              setError('Camera access is off. Allow it in the Android settings for Relay, or use Choose image / Enter code.');
            }}
            style={[
              row,
              { paddingVertical: 14, paddingHorizontal: 22, backgroundColor: t.accent, borderRadius: 17 },
            ]}
          >
            <ScanLine color={t.ink} size={20} />
            <Label strong color={t.ink}>
              Scan QR code
            </Label>
          </Tap>
        )}
        <View style={[row, { gap: 10 }]}>
          <Tap
            onPress={fromImage}
            style={[row, { gap: 6, paddingVertical: 11, paddingHorizontal: 15, borderRadius: 14, backgroundColor: t.card, borderWidth: 0.6, borderColor: t.line }]}
          >
            <ImageIcon color={t.text} size={17} />
            <Label size={14}>Choose image</Label>
          </Tap>
          <Tap
            onPress={() => {
              setError('');
              setManual((value) => !value);
            }}
            style={[row, { gap: 6, paddingVertical: 11, paddingHorizontal: 15, borderRadius: 14, backgroundColor: t.card, borderWidth: 0.6, borderColor: t.line }]}
          >
            <KeyboardIcon color={t.text} size={17} />
            <Label size={14}>Enter code</Label>
          </Tap>
        </View>
        {manual && (
          <View style={{ width: '100%', maxWidth: 340, gap: 10 }}>
            <TextInput
              value={code}
              onChangeText={setCode}
              placeholder="Paste the code from the QR"
              placeholderTextColor={t.muted}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              style={{ minHeight: 84, maxHeight: 160, padding: 12, borderRadius: 14, borderWidth: 0.6, borderColor: t.line, backgroundColor: t.card, color: t.text, fontSize: 13 }}
            />
            <Tap
              onPress={() => scanned({ data: code.trim() })}
              disabled={!code.trim()}
              style={[row, { justifyContent: 'center', paddingVertical: 13, borderRadius: 15, backgroundColor: code.trim() ? t.accent : t.disabled }]}
            >
              <Label strong color={t.ink}>
                Pair
              </Label>
            </Tap>
          </View>
        )}
        {!!error && <Label color={t.danger}>{error}</Label>}
      </Enter>
    </View>
  );
}

const tabs = [
  ['Chats', MessagesSquare],
  ['Usage', ChartNoAxesColumn],
  ['Settings', Settings2],
];

// Stands in while there is no connection, so every screen still has something to talk to.
const offline = { act: () => false, dismiss() {}, limits: [], settings: [] };

const Workspace = React.memo(function Workspace({ relay: link, cached, multi, updater, prefs, change, leave }) {
  const t = useTheme();
  const [screen, navigate] = useState('Chats');
  const [visited, setVisited] = useState({ Chats: true });
  const [usageTab, setUsageTab] = useState('limits');
  const [returnToThread, setReturnToThread] = useState(false);
  const { width } = useWindowDimensions();
  const tab = useRef(new Animated.Value(0)).current;
  const [barWidth, measure] = useState(0);
  const index = tabs.findIndex(([title]) => title === screen);
  useEffect(() => {
    if (index < 0) return;
    const transition = t.motion
      ? Animated.spring(tab, { toValue: index, stiffness: 230, damping: 27, mass: 0.9, useNativeDriver: true })
      : Animated.timing(tab, { toValue: index, duration: 0, useNativeDriver: true });
    transition.start();
    return () => transition.stop();
  }, [index, t.motion]);

  // Coming back from a chat, the list slides in from the side it was left to.
  const list = useRef(new Animated.Value(1)).current;
  const lastScreen = useRef(screen);
  useLayoutEffect(() => {
    const from = lastScreen.current;
    lastScreen.current = screen;
    if (from !== 'Thread' || index < 0 || !t.motion) return;
    list.setValue(0);
    Animated.timing(list, { toValue: 1, duration: 340, easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: true }).start();
  }, [screen]);
  const pins = prefs.pins || [];
  const pin = (id) => change('pins', pins.includes(id) ? pins.filter((x) => x !== id) : [id, ...pins]);
  const [waiting, wait] = useState(null);
  // The list saved last time shows until the computer sends a fresh one.
  const relay = React.useMemo(() => ({ ...(link || offline), sessions: link?.sessions || cached }), [link, cached]);
  const { chat, status, error, act } = relay;
  const [toasts, setToasts] = useState([]);
  const toastSeq = useRef(0);
  const notify = useCallback((text, opts = {}) => {
    const msg = String(text || '').trim();
    if (!msg) return;
    const id = opts.key || 't-' + ++toastSeq.current;
    setToasts((prev) =>
      [{ id, text: msg, kind: opts.kind || 'info', model: opts.model, duration: opts.duration }, ...prev.filter((x) => x.id !== id)].slice(0, 3),
    );
  }, []);
  const dismissToast = useCallback(
    (id) => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
      if (id === 'relay-error') relay?.dismiss?.();
    },
    [relay],
  );
  useEffect(() => {
    if (error) notify(error, { key: 'relay-error', kind: 'error', duration: 9000 });
    else setToasts((prev) => (prev.some((x) => x.id === 'relay-error') ? prev.filter((x) => x.id !== 'relay-error') : prev));
  }, [error, notify]);

  // Reset to Chats when switching active computer while inside a Thread/Models view.
  const prevComputer = useRef(multi.activeId);
  useEffect(() => {
    if (prevComputer.current !== multi.activeId) {
      prevComputer.current = multi.activeId;
      wait(null);
      setReturnToThread(false);
      if (screen === 'Thread' || screen === 'Models') navigate('Chats');
    }
  }, [multi.activeId, screen]);

  function go(next) {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    if (next === 'Chats') {
      wait(null);
      if (!relay?.sessions) act?.({ type: 'sessions' });
    }
    if (next === 'Usage') act?.({ type: 'usage' });
    if (next === 'Settings') act?.({ type: 'settings' });
    if (next === 'Models') act?.({ type: 'models' });
    if (!visited[next]) setVisited((v) => ({ ...v, [next]: true }));
    navigate(next);
  }
  useEffect(() => {
    if (!waiting) return;
    if (error && error !== waiting.previousError) {
      wait(null);
      navigate('Chats');
    } else if (waiting.id === chat?.session) {
      wait(null);
    }
  }, [waiting, chat?.session, error]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      wait(null);
      navigate('Chats');
      notify('Relay Desktop did not open the chat in time.', { kind: 'error' });
    }, 5000);
    return () => clearTimeout(timer);
  }, [waiting, notify]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'Chats') return false;
      if (screen === 'Usage' && returnToThread) {
        setReturnToThread(false);
        navigate('Thread');
        return true;
      }
      if (screen === 'Thread') setReturnToThread(false);
      go(screen === 'Models' ? 'Thread' : 'Chats');
      return true;
    });
    return () => back.remove();
  }, [screen, chat?.session, status, returnToThread]);
  useEffect(() => {
    if (!chat || status || !['Chats', 'Usage'].includes(screen)) return;
    const timer = setInterval(
      () => act?.({ type: screen === 'Chats' ? 'sessions' : 'usage' }),
      screen === 'Chats' ? 8000 : 30000,
    );
    return () => clearInterval(timer);
  }, [screen, chat?.session, status, act]);

  function open(item) {
    if (!chat) return notify(multi.computers.length ? 'Not connected to the computer yet.' : 'Connect your computer first.', { key: 'offline' });
    // "+": an empty thread on the phone. The computer is told about it when the first message is sent.
    if (!item) {
      relay.startFresh();
      wait(null);
      return go('Thread');
    }
    relay.endFresh();
    if (item?.id === chat.session) {
      wait(null);
      return go('Thread');
    }
    if (act({ type: 'select', target: item.id })) {
      wait({ id: item.id, title: item.title, previousError: error });
      go('Thread');
    }
  }

  return (
    <View style={fill}>
      <ToastHost items={toasts} dismiss={dismissToast} />
      {screen === 'Thread' && chat ? (
        <Enter key="thread" style={fill} distance={64} duration={360}>
          {waiting && waiting.id !== chat.session ? (
            <View style={fill}>
              <View style={[row, { height: 68, paddingHorizontal: 16, gap: 12, borderBottomWidth: 0.6, borderColor: t.line }]}>
                <Tap label="All chats" hitSlop={12} onPress={() => go('Chats')}>
                  <ChevronLeft color={t.text} size={24} />
                </Tap>
                <Label strong style={fill} numberOfLines={1}>{waiting.title || 'Chat'}</Label>
              </View>
              <Label muted style={{ alignSelf: 'center', marginTop: 24 }}>Opening chat…</Label>
            </View>
          ) : <Thread
            usage={(ut) => {
              if (typeof ut === 'string') setUsageTab(ut);
              setReturnToThread(true);
              go('Usage');
            }}
            relay={relay}
            multi={multi}
            back={() => {
              setReturnToThread(false);
              go('Chats');
            }}
            models={() => go('Models')}
            notify={notify}
          />}
        </Enter>
      ) : screen === 'Models' ? (
        <Enter key="models" style={fill} axis="y" distance={70}>
          <Models relay={relay} back={() => go('Thread')} notify={notify} />
        </Enter>
      ) : null}
      <Animated.View style={[fill, { opacity: list, transform: [{ translateX: list.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] }) }] }, index < 0 && { display: 'none' }]}>
          <Animated.View
            style={{
              flex: 1,
              width: width * 3,
              flexDirection: 'row',
              transform: [{ translateX: Animated.multiply(tab, -width) }],
            }}
          >
            {tabs.map(([name], i) => (
              <View
                key={name}
                accessibilityElementsHidden={index !== i}
                importantForAccessibility={index === i ? 'auto' : 'no-hide-descendants'}
                pointerEvents={index === i ? 'auto' : 'none'}
                style={{ width }}
              >
                {i === 0 ? (
                  <Chats
                    relay={relay}
                    multi={multi}
                    updater={updater}
                    open={open}
                    pins={pins}
                    pin={pin}
                    onRefresh={() => act({ type: 'sessions' })}
                  />
                ) : i === 1 ? (
                  visited.Usage ? <Usage relay={relay} initialTab={usageTab} setTabExternal={setUsageTab} /> : null
                ) : (
                  visited.Settings ? <Settings relay={relay} multi={multi} updater={updater} prefs={prefs} change={change} leave={leave} /> : null
                )}
              </View>
            ))}
          </Animated.View>
          <View onLayout={(e) => measure((e.nativeEvent.layout.width - 12) / 3)} style={{ position: 'absolute', bottom: 12, left: 16, right: 86 }}>
            <Glass radius={29} solid style={[row, { gap: 0, padding: 5 }]}>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 5,
                  top: 5,
                  bottom: 5,
                  width: barWidth,
                  backgroundColor: t.accent + '1e',
                  borderRadius: 22,
                  transform: [{ translateX: Animated.multiply(tab, barWidth) }],
                }}
              />
              {tabs.map(([name, Icon]) => {
                const active = screen === name;
                return (
                  <Tap
                    key={name}
                    haptic="selection"
                    onPress={() => {
                      if (name === 'Chats' && returnToThread) {
                        setReturnToThread(false);
                        navigate('Thread');
                        return;
                      }
                      if (!active) go(name);
                    }}
                    accessibilityState={{ selected: active }}
                    label={name}
                    style={[fill, { height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23 }]}
                  >
                    <Icon size={22} color={active ? t.accent : t.muted} strokeWidth={active ? 2.2 : 1.7} />
                  </Tap>
                );
              })}
            </Glass>
          </View>
          {/* A new chat has its own round button beside the tabs, within reach of the thumb. */}
            <View style={{ position: 'absolute', bottom: 12, right: 16 }}>
              <Tap label="New session" haptic="medium" onPress={() => open()}>
                <Glass radius={29} solid style={{ width: 58, height: 58, alignItems: 'center', justifyContent: 'center' }}>
                  <SquarePen size={23} color={t.accent} />
                </Glass>
              </Tap>
            </View>
      </Animated.View>
    </View>
  );
});

const defaults = { pins: [], theme: '', glass: true, motion: true, hideDeviceName: false };
const prefKey = 'relay.appearance.v1';
const computersKey = 'relay.computers.v1';
const chatsKey = 'relay.chats.v1';

function pairingIdentity(pairing) {
  if (!pairing) return '';
  if (pairing.host) return 'host:' + pairing.host.toLowerCase();
  if (pairing.lan?.address) return 'lan:' + pairing.lan.address;
  return '';
}

function dedupeComputers(list) {
  const seen = new Set();
  const out = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    const key = pairingIdentity(c?.pairing);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.unshift(c);
  }
  return out;
}

// Headless connection runner: keeps each paired computer connected simultaneously.
const ComputerLink = React.memo(function ComputerLink({ computer, onState, onSessionKey, onUnmount }) {
  const relay = useRelay({
    pairing: computer.pairing,
    hideDeviceName: computer.hideDeviceName,
    initialSessionKey: computer.sessionKey,
    onSessionKey: (key, name) => onSessionKey(computer.id, key, name),
  });
  useEffect(() => {
    onState(computer.id, relay);
  }, [
    computer.id,
    relay.chat,
    relay.status,
    relay.transport,
    relay.error,
    relay.sessions,
    relay.models,
    relay.usage,
    relay.limits,
    relay.settings,
    relay.folders,
    relay.files,
    relay.localImages,
    relay.progress,
    relay.pending,
    relay.reply,
  ]);
  useEffect(() => () => onUnmount(computer.id), [computer.id]);
  return null;
});

export default function App() {
  const [computers, setComputers] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [relays, setRelays] = useState({});
  const [cached, setCached] = useState({});
  const [attempt, setAttempt] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [prefs, setPrefs] = useState(defaults);
  const updater = useUpdater();
  const [reduced, reduce] = useState(false);
  const [fonts] = useFonts({
    Inter: require('./fonts/Inter-Regular.ttf'),
    InterSemi: require('./fonts/Inter-SemiBold.ttf'),
  });

  useEffect(() => {
    AsyncStorage.getItem(prefKey)
      .then((value) => {
        if (value) setPrefs({ ...defaults, ...JSON.parse(value) });
      })
      .catch(() => {});
    AsyncStorage.getItem(chatsKey)
      .then((value) => { if (value) setCached((now) => ({ ...JSON.parse(value), ...now })); })
      .catch(() => {});
    AsyncStorage.getItem(computersKey)
      .then((value) => {
        if (!value) return;
        const saved = JSON.parse(value);
        if (Array.isArray(saved) && saved.length) {
          const normalized = dedupeComputers(saved).map((c, idx) => ({
            ...c,
            name: !c.name || /^\d+\.\d+\.\d+\.\d+$/.test(c.name) ? (idx === 0 ? 'Relay Desktop' : `Relay Desktop ${idx + 1}`) : c.name,
          }));
          setComputers(normalized);
          setActiveId(normalized[0].id);
        }
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
    AccessibilityInfo.isReduceMotionEnabled().then(reduce);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', reduce);
    return () => sub.remove();
  }, []);

  const persistComputers = useCallback((list) => {
    AsyncStorage.setItem(computersKey, JSON.stringify(list)).catch(() => {});
  }, []);

  function change(key, value) {
    if (prefs.motion && !reduced) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    AsyncStorage.setItem(prefKey, JSON.stringify(next)).catch(() => {});
  }

  const addComputer = useCallback(
    (pairing) => {
      const id = 'pc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const targetKey = pairingIdentity(pairing);
      let nextActive = id;
      setComputers((prev) => {
        const existing = targetKey ? prev.find((c) => pairingIdentity(c.pairing) === targetKey) : null;
        if (existing) {
          nextActive = existing.id;
          const next = prev.map((c) =>
            c.id === existing.id
              ? { ...c, pairing, sessionKey: null, hideDeviceName: prefs.hideDeviceName }
              : c,
          );
          persistComputers(next);
          return next;
        }
        const name = prev.length === 0 ? 'Relay Desktop' : `Relay Desktop ${prev.length + 1}`;
        const entry = {
          id,
          name,
          pairing,
          sessionKey: null,
          hideDeviceName: prefs.hideDeviceName,
        };
        const next = [...prev, entry];
        persistComputers(next);
        return next;
      });
      setActiveId(nextActive);
      setAdding(false);
    },
    [prefs.hideDeviceName, persistComputers],
  );

  const removeComputer = useCallback(
    (id) => {
      relays[id]?.act?.({ type: 'leave' });
      setCached((prev) => {
        const { [id]: _gone, ...next } = prev;
        AsyncStorage.setItem(chatsKey, JSON.stringify(next)).catch(() => {});
        return next;
      });
      setComputers((prev) => {
        const next = prev.filter((c) => c.id !== id);
        persistComputers(next);
        setActiveId((cur) => (cur === id ? next[0]?.id || null : cur));
        return next;
      });
    },
    [relays, persistComputers],
  );

  const onSessionKey = useCallback(
    (id, key, hostName) => {
      setComputers((prev) => {
        const cleanName = typeof hostName === 'string' ? hostName.trim().slice(0, 40) : '';
        const next = prev.map((c) =>
          c.id === id ? { ...c, sessionKey: key, ...(cleanName && !c.customName ? { name: cleanName } : {}) } : c,
        );
        persistComputers(next);
        return next;
      });
    },
    [persistComputers],
  );

  const renameComputer = useCallback(
    (id, name) => {
      const clean = String(name || '').trim().slice(0, 40);
      if (!clean) return;
      setComputers((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, name: clean, customName: true } : c));
        persistComputers(next);
        return next;
      });
    },
    [persistComputers],
  );

  const onState = useCallback((id, relay) => {
    setRelays((prev) => ({ ...prev, [id]: relay }));
    if (!relay.sessions) return;
    setCached((prev) => {
      const list = relay.sessions.slice(0, 200);
      if (JSON.stringify(prev[id]) === JSON.stringify(list)) return prev;
      const next = { ...prev, [id]: list };
      AsyncStorage.setItem(chatsKey, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const onUnmount = useCallback((id) => {
    setRelays((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const styles = React.useMemo(
    () =>
      Object.fromEntries(
        Object.entries(themes).map(([key, palette]) => [
          key,
          {
            ...palette,
            fonts,
            // Terracotta copies the flat Claude app, as on the computer: no glass, an input box that does not change when tapped,
            // and white text under it.
            glass: prefs.glass && !key.startsWith('terracotta'),
            ...(key.startsWith('terracotta') ? { focus: palette.border, underInput: '#ffffff' } : {}),
            motion: prefs.motion && !reduced,
          },
        ]),
      ),
    [fonts, prefs.glass, prefs.motion, reduced],
  );

  const activeComputer = computers.find((c) => c.id === activeId) || computers[0] || null;
  const activeRelay = activeComputer ? relays[activeComputer.id] : null;
  const theme = styles[prefs.theme || activeRelay?.chat?.theme] || styles['terracotta-white'] || styles.terracotta;

  const activeComputerId = activeComputer?.id || null;
  const openAdd = useCallback(() => setAdding(true), []);
  const multi = React.useMemo(
    () => ({
      computers,
      relays,
      activeId: activeComputerId,
      select: setActiveId,
      add: openAdd,
      // A fresh connection with the same pairing.
      reconnect: (id) => setAttempt((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 })),
      remove: removeComputer,
      rename: renameComputer,
    }),
    [computers, relays, activeComputerId, openAdd, removeComputer, renameComputer],
  );

  return (
    <SafeAreaProvider>
      {computers.map((c) => (
        <ComputerLink
          key={c.id + ':' + (attempt[c.id] || 0)}
          computer={c}
          onState={onState}
          onSessionKey={onSessionKey}
          onUnmount={onUnmount}
        />
      ))}
      <Theme.Provider value={theme}>
        <SafeAreaView style={[fill, { backgroundColor: theme.bg }]}>
          <StatusBar barStyle={theme.light ? 'dark-content' : 'light-content'} />
          {loaded && (
            <Workspace
              relay={activeRelay}
              cached={activeComputer ? cached[activeComputer.id] || null : []}
              multi={multi}
              updater={updater}
              prefs={prefs}
              change={change}
              leave={() => activeComputer && removeComputer(activeComputer.id)}
            />
          )}
          <Modal visible={adding} animationType={theme.motion ? 'slide' : 'none'} onRequestClose={() => setAdding(false)}>
            <SafeAreaView style={[fill, { backgroundColor: theme.bg }]}>
              <Pair
                connect={addComputer}
                hideDeviceName={prefs.hideDeviceName}
                setHideDeviceName={(v) => change('hideDeviceName', v)}
                onCancel={() => setAdding(false)}
              />
            </SafeAreaView>
          </Modal>
        </SafeAreaView>
      </Theme.Provider>
    </SafeAreaProvider>
  );
}
