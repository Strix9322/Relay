import React, { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import { Image, Linking, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import Doc from 'lucide-react-native/icons/file-text';
import Folder from 'lucide-react-native/icons/folder';
import Globe from 'lucide-react-native/icons/globe';
import { linkNames, logoOf, logos } from './linkMarks';
import { Label, useTheme } from './ui';

// The icons of sites, as the computer finds them: host -> { src, tone } or null when a site has none.
const icons = new Map();
const asked = new Set();
const listeners = new Set();
export const siteIcons = {
  send: null, // set while a computer that knows the request is connected
  connect(send) {
    siteIcons.send = send;
    if (!send) return;
    const again = [...asked].filter((host) => !icons.has(host)); // the answers were lost with the last connection
    asked.clear();
    again.forEach(siteIcons.ask);
  },
  ask(host) {
    if (icons.has(host) || asked.has(host)) return;
    asked.add(host);
    siteIcons.send?.(host);
  },
  accept({ host, src, tone }) {
    icons.set(host, src ? { src, tone } : null);
    for (const listener of listeners) listener();
  },
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// What the links of a reply need: the names of its files and how to open one.
export const LinkContext = createContext({ labels: new Map(), open: () => null });
const plain = (tokens, fallback) => (tokens?.length ? tokens.map((token) => plain(token.tokens, token.text ?? '')).join('') : fallback);
const keyOf = (part) => part.href + '\n' + plain(part.tokens, part.text);
function fileOf(part) {
  const target = linkNames.fileTarget(part.href || '', '');
  return target ? { ...linkNames.splitLine(target), text: plain(part.tokens, part.text || '') } : null;
}
// Names for every file link of a reply; files that share a name are told apart by their folder.
export function fileLabels(parts) {
  const files = parts.map((part) => ({ key: keyOf(part), file: fileOf(part) })).filter((entry) => entry.file);
  const texts = linkNames.labels(files.map((entry) => entry.file));
  return new Map(files.map((entry, i) => [entry.key, texts[i]]));
}

// Stands in the text like a letter, a little below the line's baseline.
const Mark = ({ children }) => (
  <View style={{ width: 20, height: 15 }}>
    <View style={{ width: 16, height: 16, transform: [{ translateY: 2 }], alignItems: 'center', justifyContent: 'center' }}>{children}</View>
  </View>
);
function SiteMark({ host, color }) {
  const t = useTheme();
  const icon = useSyncExternalStore(subscribe, () => icons.get(host));
  // An address that is still being written is left alone.
  useEffect(() => {
    const timer = setTimeout(() => siteIcons.ask(host), 500);
    return () => clearTimeout(timer);
  }, [host]);
  if (!icon) return <Mark><Globe size={14} color={color} /></Mark>;
  // An icon in one dark (or light) colour would vanish on a page of the same tone.
  const plate = icon.tone === 'dark' && !t.light ? '#ffffff' : icon.tone === 'light' && t.light ? '#1c1c1f' : null;
  return (
    <Mark>
      <View style={{ width: 16, height: 16, borderRadius: 3, overflow: 'hidden', padding: plate ? 1 : 0, backgroundColor: plate || 'transparent' }}>
        <Image source={{ uri: icon.src }} resizeMode="contain" fadeDuration={0} style={{ flex: 1 }} />
      </View>
    </Mark>
  );
}
function FileMark({ path, color }) {
  const extension = /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';
  const logo = logoOf[extension];
  if (logos[logo]) return <Mark><SvgXml xml={logos[logo]} width={15} height={15} /></Mark>;
  const Icon = path.endsWith('/') ? Folder : Doc;
  return <Mark><Icon size={14} color={logo === 'markdown' ? '#4cc38a' : color} /></Mark>;
}

export function MdLink({ part, children }) {
  const t = useTheme();
  const { labels, open } = useContext(LinkContext);
  const href = part.href || '';
  const host = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:@]+)/i.exec(href)?.[1].toLowerCase();
  if (host || /^mailto:/i.test(href)) {
    const color = t.light ? '#1159cb' : '#6ea8fe';
    return (
      <Label size={15} color={color} onPress={() => Linking.openURL(href).catch(() => {})}>
        {!!host && <SiteMark host={host} color={color} />}
        {children}
      </Label>
    );
  }
  const file = fileOf(part);
  if (!file) return <Label size={15}>{children}</Label>;
  const color = t.light ? '#127086' : '#1fa3bf';
  return (
    <Label size={15} color={color} onPress={open(file) ?? undefined}>
      <FileMark path={file.path} color={color} />
      {labels.get(keyOf(part)) ?? children}
    </Label>
  );
}
