// The list of chats on the home screen: one row per chat with its project, computer, model and what it is doing.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, FlatList, Modal, Pressable, TextInput, View } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import Laptop from 'lucide-react-native/icons/laptop';
import Plus from 'lucide-react-native/icons/plus';
import Search from 'lucide-react-native/icons/search';
import ShieldAlert from 'lucide-react-native/icons/shield-alert';
import Smartphone from 'lucide-react-native/icons/smartphone';
import Star from 'lucide-react-native/icons/star';
import Trash2 from 'lucide-react-native/icons/trash-2';
import Unplug from 'lucide-react-native/icons/unplug';
import X from 'lucide-react-native/icons/x';
import { Dots, Glass, Label, Mark, PulseDot, Tap, fill, haptic, row, shortModelName, usePress, useTheme } from './ui';

// Chats left alone for a week fold away under "Earlier".
const EARLIER_AFTER = 7 * 24 * 3600 * 1000;
export function ago(at, now = Date.now()) {
  if (!at) return '';
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h';
  if (minutes < 10080) return Math.floor(minutes / 1440) + 'd';
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function Status({ item }) {
  const t = useTheme();
  if (item.state === 'approval') {
    return (
      <View style={[row, { gap: 4 }]}>
        <ShieldAlert size={14} color="#e7a54a" />
        <Label strong size={13} color="#e7a54a">Approval</Label>
      </View>
    );
  }
  if (item.state === 'working') return <Dots phase="chat" color={t.accent} size={5} />;
  if (item.state === 'done') {
    return (
      <View style={[row, { gap: 4 }]}>
        <CircleCheck size={14} color={t.success} />
        <Label strong size={13} color={t.success}>Done</Label>
      </View>
    );
  }
  return <Label muted size={13}>{ago(item.updatedAt)}</Label>;
}

const OUT = Easing.bezier(0.16, 1, 0.3, 1);

// Arrives from below; used for the first screenful, one row after another.
function Appear({ delay = 0, skip, children }) {
  const t = useTheme();
  const still = skip || !t.motion;
  const value = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) return;
    const run = Animated.timing(value, { toValue: 1, duration: 460, delay, easing: OUT, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, []);
  return <Animated.View style={{ opacity: value, transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>{children}</Animated.View>;
}

// Slides open and shut instead of jumping.
function Fold({ open, height, children }) {
  const t = useTheme();
  const value = useRef(new Animated.Value(open ? 1 : 0)).current;
  const [mounted, mount] = useState(open);
  useEffect(() => {
    if (open) mount(true);
    const run = Animated.timing(value, { toValue: open ? 1 : 0, duration: t.motion ? 300 : 0, easing: OUT, useNativeDriver: false });
    run.start(({ finished }) => { if (finished && !open) mount(false); });
    return () => run.stop();
  }, [open, t.motion]);
  if (!mounted) return null;
  return (
    <Animated.View style={{ overflow: 'hidden', opacity: value, height: value.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }}>
      {children}
    </Animated.View>
  );
}

const Row = React.memo(function Row({ item, device, pinned, open, menu }) {
  const t = useTheme();
  const press = usePress(0.975);
  const name = item.originDevice?.kind === 'phone' ? item.originDevice.name || 'Phone' : device || item.originDevice?.name || 'Relay';
  const Device = item.originDevice?.kind === 'phone' ? Smartphone : Laptop;
  const fresh = item.state || Date.now() - item.updatedAt < 24 * 3600 * 1000;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Hold for favorite and delete"
      onPress={() => { haptic(); open(item); }}
      onLongPress={() => { haptic('medium'); menu(item); }}
      onPressIn={press.pressIn}
      onPressOut={press.pressOut}
      style={({ pressed }) => ({ paddingHorizontal: 16, backgroundColor: pressed ? t.card : 'transparent' })}
    >
      <Animated.View style={{ transform: [{ scale: press.scale }] }}>
      <View style={{ paddingVertical: 12, gap: 5, borderBottomWidth: 0.6, borderBottomColor: t.line + '88' }}>
        <View style={[row, { gap: 10 }]}>
          <Label size={16.5} strong={Boolean(fresh)} numberOfLines={1} style={[fill, !fresh && { opacity: 0.66 }]}>
            {item.title || 'New session'}
          </Label>
          {pinned && <Star size={13} color={t.muted} fill={t.muted} />}
          <Status item={item} />
        </View>
        <View style={[row, { gap: 6 }]}>
          <Device size={13} color={t.muted} />
          <Label muted size={13} numberOfLines={1} style={fill}>
            {[item.project, name].filter(Boolean).join(' · ')}
          </Label>
          {!!item.logo && <Mark item={item} size={15} />}
        </View>
      </View>
      </Animated.View>
    </Pressable>
  );
});

function Chip({ label, active, onPress, children }) {
  const t = useTheme();
  return (
    <Tap
      label={label}
      onPress={onPress}
      style={[row, { gap: 6, height: 34, maxWidth: 190, paddingHorizontal: 13, borderRadius: 17, borderWidth: 1, borderColor: active ? t.accent + '77' : t.line, backgroundColor: active ? t.accent + '1a' : t.card }]}
    >
      {children}
      <Label size={13.5} numberOfLines={1} color={active ? t.accent : t.text} style={{ flexShrink: 1 }}>{label}</Label>
    </Tap>
  );
}

// A short list of choices from the bottom of the screen.
export function ActionSheet({ sheet, close }) {
  const t = useTheme();
  const value = useRef(new Animated.Value(0)).current;
  // The choices stay on screen while they slide away.
  const [shown, show] = useState(sheet);
  useEffect(() => {
    if (sheet) show(sheet);
    const run = sheet && t.motion
      ? Animated.spring(value, { toValue: 1, stiffness: 300, damping: 28, mass: 0.8, useNativeDriver: true })
      : Animated.timing(value, { toValue: sheet ? 1 : 0, duration: t.motion ? 180 : 0, easing: Easing.in(Easing.cubic), useNativeDriver: true });
    run.start(({ finished }) => { if (finished && !sheet) show(null); });
    return () => run.stop();
  }, [sheet]);
  return (
    <Modal visible={Boolean(shown)} transparent animationType="none" onRequestClose={close}>
      <Animated.View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000000a0', opacity: value }} />
      <Pressable accessibilityLabel="Close" onPress={close} style={[fill, { justifyContent: 'flex-end' }]}>
        <Animated.View style={{ transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [360, 0] }) }] }}>
          <Glass solid radius={22} style={{ margin: 10, paddingVertical: 6 }}>
            {!!shown?.title && <Label muted size={13} numberOfLines={1} style={{ paddingHorizontal: 18, paddingVertical: 10 }}>{shown.title}</Label>}
            {shown?.actions.map(({ label, icon: Icon, selected, danger, run }) => (
              <Tap key={label} label={label} onPress={() => { close(); run(); }} style={[row, { gap: 12, minHeight: 50, paddingHorizontal: 18 }]}>
                {Icon && <Icon size={19} color={danger ? t.danger : t.text} />}
                <Label size={16} numberOfLines={1} color={danger ? t.danger : t.text} style={fill}>{label}</Label>
                {selected && <Check size={18} color={t.accent} />}
              </Tap>
            ))}
          </Glass>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

export const Chats = React.memo(function Chats({ relay, multi, updater, open, onRefresh, pins, pin }) {
  const t = useTheme();
  const [query, setQuery] = useState('');
  const [searching, search] = useState(false);
  const [project, setProject] = useState('');
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const [sheet, setSheet] = useState(null);

  const device = multi?.computers?.find((c) => c.id === multi.activeId);
  const link = device ? multi.relays[device.id] : relay;
  const dot = !link?.status ? t.success : link.status.startsWith('Disconnected') ? t.danger : '#e7a54a';

  // One row per chat: a repeated id made the list repeat its rows while scrolling.
  const all = React.useMemo(() => [...new Map((relay.sessions || []).map((s) => [s.id, s])).values()], [relay.sessions]);
  const projects = React.useMemo(() => [...new Set(all.map((s) => s.project).filter(Boolean))], [all]);
  const needle = query.trim().toLowerCase();
  const matching = all.filter((s) => (!project || s.project === project)
    && (!onlyPinned || pins.includes(s.id))
    && [s.title, s.project, s.originDevice?.name, s.label].join(' ').toLowerCase().includes(needle));
  const filtering = Boolean(needle || project || onlyPinned);
  const old = (s) => !filtering && !s.state && !pins.includes(s.id) && Date.now() - s.updatedAt > EARLIER_AFTER;
  const recent = matching.filter((s) => !old(s)).sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)));
  const rest = matching.filter(old);
  const data = rest.length ? [...recent, { id: 'earlier', count: rest.length }, ...(earlier || !recent.length ? rest : [])] : recent;

  const confirmDelete = (item) => {
    if (item.state === 'working' || item.state === 'approval') return Alert.alert('Chat is busy', 'Wait for the reply to finish before deleting this chat.');
    haptic('warning');
    Alert.alert('Delete chat?', `This permanently deletes "${item.title || 'New session'}" on your computer.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { if (pins.includes(item.id)) pin(item.id); relay.act({ type: 'delete', target: item.id }); } },
    ]);
  };
  const chatMenu = (item) => setSheet({
    title: item.title || 'New session',
    actions: [
      { label: pins.includes(item.id) ? 'Remove favorite' : 'Add favorite', icon: Star, run: () => pin(item.id) },
      { label: 'Delete chat', icon: Trash2, danger: true, run: () => confirmDelete(item) },
    ],
  });
  const deviceMenu = () => setSheet({
    title: 'Computer',
    actions: [
      ...multi.computers.map((c) => {
        const status = multi.relays[c.id]?.status;
        return { label: status ? `${c.name} · ${status}` : c.name, icon: Laptop, selected: c.id === multi.activeId, run: () => multi.select(c.id) };
      }),
      { label: 'Add device', icon: Plus, run: () => multi.add() },
    ],
  });
  const projectMenu = () => setSheet({
    title: 'Project',
    actions: ['', ...projects].map((name) => ({ label: name || 'All projects', selected: project === name, run: () => setProject(name) })),
  });
  const updateMenu = () => setSheet({
    title: `Relay ${updater.tag || 'update'} · you have v${updater.currentVersion}`,
    actions: [
      { label: updater.apkUrl ? 'Download APK' : 'Open release', icon: CircleCheck, run: () => updater.install() },
      { label: 'Later', icon: X, run: () => updater.dismiss(updater.tag) },
    ],
  });
  // Rows arrive one after another only when the list first shows, not again while scrolling.
  const born = useRef(Date.now());
  const toggleSearch = () => {
    if (searching) setQuery('');
    search(!searching);
  };

  return (
    <>
      <View style={[row, { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10, gap: 10 }]}>
        <View style={[row, fill, { gap: 6 }]}>
          <Label strong size={24}>Relay</Label>
          <Label muted size={24}>Code</Label>
        </View>
        {!!updater?.showBadge && (
          <Tap label="Update available" onPress={updateMenu} style={{ height: 34, paddingHorizontal: 13, borderRadius: 17, justifyContent: 'center', backgroundColor: t.accent }}>
            <Label strong size={13} color={t.ink}>Update</Label>
          </Tap>
        )}
        <Tap label={searching ? 'Close search' : 'Search chats'} onPress={toggleSearch} style={{ width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: t.line, backgroundColor: t.card, alignItems: 'center', justifyContent: 'center' }}>
          {searching ? <X size={19} color={t.text} /> : <Search size={19} color={t.text} />}
        </Tap>
      </View>
      {(!device || link?.status?.startsWith('Disconnected')) && (() => {
        const action = !device ? 'Connect' : /Pair again/.test(link.status) ? 'Pair again' : 'Reconnect';
        return (
          <View style={[row, { marginHorizontal: 16, marginBottom: 10, paddingLeft: 14, paddingRight: 8, paddingVertical: 9, gap: 12, borderRadius: 16, backgroundColor: t.card, borderWidth: 1, borderColor: t.line }]}>
            <Unplug size={18} color={device ? t.danger : t.muted} />
            <View style={fill}>
              <Label strong size={14}>{device ? 'Connection lost' : 'Not connected'}</Label>
              <Label muted size={12.5}>{device ? 'Showing the chats from the last connection.' : 'Open the phone icon in Relay on your computer.'}</Label>
            </View>
            <Tap label={action} onPress={() => (action === 'Reconnect' ? multi.reconnect(device.id) : multi.add())} style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, justifyContent: 'center', backgroundColor: t.accent }}>
              <Label strong size={13} color={t.ink}>{action}</Label>
            </Tap>
          </View>
        );
      })()}
      <Fold open={searching} height={52}>
        <View style={[row, { marginHorizontal: 16, marginBottom: 10, paddingHorizontal: 13, borderRadius: 14, backgroundColor: t.card, gap: 9 }]}>
          <Search color={t.muted} size={17} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search chats or projects"
            placeholderTextColor={t.muted}
            autoCorrect={false}
            autoCapitalize="none"
            style={{ flex: 1, height: 42, color: t.text, fontSize: 15, outlineWidth: 0, fontFamily: t.fonts ? 'Inter' : undefined }}
          />
        </View>
      </Fold>
      <View style={[row, { paddingHorizontal: 16, paddingBottom: 6, gap: 8, flexWrap: 'wrap' }]}>
        {!!device && (
          <Chip label={device.name} onPress={deviceMenu}>
            <PulseDot color={dot} active={Boolean(link?.status && !link.status.startsWith('Disconnected'))} size={7} />
          </Chip>
        )}
        {projects.length > 0 && (
          <Chip label={project || 'All projects'} active={Boolean(project)} onPress={projectMenu}>
            <ChevronDown size={14} color={project ? t.accent : t.muted} />
          </Chip>
        )}
        {(pins.length > 0 || onlyPinned) && (
          <Chip label="Favorites" active={onlyPinned} onPress={() => setOnlyPinned(!onlyPinned)}>
            <Star size={13} color={onlyPinned ? t.accent : t.muted} />
          </Chip>
        )}
      </View>
      <FlatList
        data={data}
        keyExtractor={(item) => item.id}
        initialNumToRender={14}
        maxToRenderPerBatch={10}
        windowSize={5}
        onRefresh={onRefresh}
        refreshing={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 110 }}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingTop: 56 }}>
            {relay.sessions || link?.status?.startsWith('Disconnected') ? <Label muted>{filtering ? 'No matching chats' : 'No chats yet'}</Label> : <ActivityIndicator color={t.accent} />}
          </View>
        }
        renderItem={({ item, index }) => item.id === 'earlier' ? (
          <Tap label="Earlier chats" onPress={() => setEarlier(!earlier)} style={[row, { gap: 8, paddingHorizontal: 16, paddingVertical: 14 }]}>
            <Label muted size={14} style={fill}>Earlier</Label>
            <Label muted size={14}>{item.count}</Label>
            {earlier ? <ChevronDown size={16} color={t.muted} /> : <ChevronRight size={16} color={t.muted} />}
          </Tap>
        ) : (
          <Appear delay={Math.min(index, 9) * 38} skip={index > 9 && Date.now() - born.current > 700}>
            <Row item={item} device={device?.name} pinned={pins.includes(item.id)} open={open} menu={chatMenu} />
          </Appear>
        )}
      />
      <ActionSheet sheet={sheet} close={() => setSheet(null)} />
    </>
  );
});
