import React, { useEffect, useRef, useState } from 'react';
import { Alert, Animated, BackHandler, Easing, LayoutAnimation, ScrollView, Switch, TextInput, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Bot from 'lucide-react-native/icons/bot';
import Brain from 'lucide-react-native/icons/brain';
import Check from 'lucide-react-native/icons/check';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Cpu from 'lucide-react-native/icons/cpu';
import Folder from 'lucide-react-native/icons/folder';
import Globe from 'lucide-react-native/icons/globe';
import ImageIcon from 'lucide-react-native/icons/image';
import KeyboardIcon from 'lucide-react-native/icons/keyboard';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Mic from 'lucide-react-native/icons/mic';
import Monitor from 'lucide-react-native/icons/monitor';
import Palette from 'lucide-react-native/icons/palette';
import Plug from 'lucide-react-native/icons/plug';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Terminal from 'lucide-react-native/icons/terminal';
import Zap from 'lucide-react-native/icons/zap';
import { AnimatedChevron, Enter, Glass, Label, Mark, Tap, fill, haptic, row, shortModelName, useTheme } from './ui';

function disclosure(t, fn) {
  if (t.motion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  fn();
}

const SECTION_META = {
  general: { icon: Sliders, group: 'GENERAL', order: 1 },
  appearance: { icon: Palette, group: 'GENERAL', order: 2 },
  chat: { icon: MessageCircle, group: 'GENERAL', order: 3 },
  shortcuts: { icon: KeyboardIcon, group: 'GENERAL', order: 4 },
  voice: { icon: Mic, group: 'GENERAL', order: 5 },
  providers: { icon: Plug, group: 'AGENTS', order: 10 },
  ollama: { icon: Cpu, group: 'AGENTS', order: 11 },
  skills: { icon: Sparkles, group: 'AGENTS', order: 12 },
  memory: { icon: Brain, group: 'AGENTS', order: 13 },
  browser: { icon: Globe, group: 'AGENTS', order: 14 },
  images: { icon: ImageIcon, group: 'AGENTS', order: 15 },
  projects: { icon: Folder, group: 'CODE', order: 20 },
  agent: { icon: Bot, group: 'CODE', order: 21 },
  terminal: { icon: Terminal, group: 'CODE', order: 22 },
  vm: { icon: Monitor, group: 'CONNECTIONS', order: 30 },
  data: { icon: ShieldCheck, group: 'CONNECTIONS', order: 31 },
};

const GROUP_ORDER = ['GENERAL', 'AGENTS', 'CODE', 'CONNECTIONS', 'OTHER'];

function Field({ item, relay, type, first }) {
  const t = useTheme();
  const [open, set] = useState(false);
  const [draft, edit] = useState(null);
  const { key, label, value, note, choices, disabled } = item;
  const inline = type === 'option' && !!choices;
  const toggle = typeof value === 'boolean';
  const save = (next) => {
    const apply = () => {
      relay.act({ type, key, value: next, context: relay.chat.context });
      set(false);
    };
    if ((key === 'access' || key === 'default-code-mode') && next === 'auto') {
      return Alert.alert(
        'Allow Auto mode?',
        'Relay can edit files and run commands without asking.',
        [{ text: 'Cancel' }, { text: 'Allow', onPress: apply }],
      );
    }
    if (key === 'save-history' && !next) {
      return Alert.alert(
        'Delete saved conversations?',
        'This clears saved history on the computer.',
        [{ text: 'Cancel' }, { text: 'Clear history', style: 'destructive', onPress: apply }],
      );
    }
    apply();
  };
  const currentLabel = choices?.find((c) => c.value === value)?.label || value || 'Unavailable';
  return (
    <View
      style={{
        gap: 8,
        paddingVertical: 12,
        opacity: disabled ? 0.55 : 1,
        borderTopWidth: first ? 0 : 0.6,
        borderTopColor: t.line,
      }}
    >
      <View style={[row, { gap: 12 }]}>
        <View style={fill}>
          <Label strong size={14.5}>
            {label}
          </Label>
          {!!note && (
            <Label muted size={12} style={{ lineHeight: 17, marginTop: 3 }}>
              {note}
            </Label>
          )}
        </View>
        {toggle ? (
          <Switch
            disabled={disabled}
            trackColor={{ true: t.accent, false: t.line }}
            value={value}
            onValueChange={save}
          />
        ) : choices && !inline ? (
          <Tap
            disabled={disabled}
            onPress={() => disclosure(t, () => set(!open))}
            style={[
              row,
              {
                maxWidth: '52%',
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                backgroundColor: t.bubble,
                borderWidth: 0.6,
                borderColor: open ? t.accent + '66' : t.line,
              },
            ]}
          >
            <Label color={t.accent} size={13} numberOfLines={1} style={{ flexShrink: 1 }}>
              {currentLabel}
            </Label>
            <AnimatedChevron open={open} size={14} color={t.muted} />
          </Tap>
        ) : null}
      </View>

      {choices && (open || inline) && (
        <Enter axis="y" distance={-5} duration={200}>
          {inline ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {choices.map((c) => (
                <Tap
                  disabled={disabled}
                  key={c.value}
                  onPress={() => save(c.value)}
                  style={{
                    backgroundColor: c.value === value ? t.accent : t.bubble,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: 11,
                  }}
                >
                  <Label size={13} strong={c.value === value} color={c.value === value ? t.ink : t.text}>
                    {c.label}
                  </Label>
                </Tap>
              ))}
            </View>
          ) : (
            <View
              style={{
                borderRadius: 12,
                backgroundColor: t.bg,
                borderWidth: 0.6,
                borderColor: t.line,
                paddingVertical: 3,
                paddingHorizontal: 4,
              }}
            >
              {choices.map((c, idx) => {
                const selected = c.value === value;
                return (
                  <Tap
                    disabled={disabled}
                    key={c.value}
                    onPress={() => save(c.value)}
                    style={[
                      row,
                      {
                        paddingVertical: 9,
                        paddingHorizontal: 10,
                        borderRadius: 9,
                        backgroundColor: selected ? t.accent + '1a' : 'transparent',
                        borderTopWidth: idx > 0 && !selected ? 0.5 : 0,
                        borderTopColor: t.line + '55',
                      },
                    ]}
                  >
                    <Label size={13.5} strong={selected} color={selected ? t.accent : t.text} style={fill}>
                      {c.label}
                    </Label>
                    {selected && <Check size={15} color={t.accent} />}
                  </Tap>
                );
              })}
            </View>
          )}
        </Enter>
      )}

      {!toggle && !choices && (
        <View style={row}>
          <TextInput
            multiline
            editable={!disabled}
            maxLength={item.limit || 3000}
            value={draft ?? value}
            onChangeText={edit}
            style={{
              flex: 1,
              borderRadius: 11,
              padding: 11,
              backgroundColor: t.bg,
              borderWidth: 0.6,
              borderColor: t.line,
              color: t.text,
              maxHeight: 145,
              fontFamily: t.fonts ? 'Inter' : undefined,
            }}
          />
          {draft !== null && draft !== value && (
            <Tap
              onPress={() => save(draft)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: t.accent,
              }}
            >
              <Label strong size={13} color={t.ink}>
                Save
              </Label>
            </Tap>
          )}
        </View>
      )}
    </View>
  );
}

const EFFORT_COLORS = {
  off: '#8b8b93',
  none: '#8b8b93',
  minimal: '#9aa8b5',
  low: '#4ade80',
  medium: '#60a5fa',
  high: '#fb923c',
  xhigh: '#ef4444',
  persistent: '#2dd4bf',
  max: '#f5c542',
  ultra: '#8b5cf6',
};
const SHINY_EFFORTS = new Set(['max', 'ultra']);
const ACCESS_COLORS = {
  ask: '#60a5fa',
  plan: '#a78bfa',
  auto: '#4ade80',
  chat: '#9aa8b5',
};

const SHINE_HIGHLIGHT = {
  max: '#fffbe6',
  ultra: '#efe6ff',
  fast: '#d3eeff',
  ultracode: '#efe6ff',
};

function effortColor(value, fallback) {
  const k = String(value || '').toLowerCase();
  return EFFORT_COLORS[k] || ACCESS_COLORS[k] || fallback;
}

export function EffortText({ value, children, size = 15, strong, color, shineColor, style }) {
  const t = useTheme();
  const k = String(value || '').toLowerCase();
  const base = color || effortColor(k, t.text);
  const highlight = shineColor || SHINE_HIGHLIGHT[k];
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!highlight || !t.motion) {
      anim.stopAnimation();
      anim.setValue(0);
      return;
    }
    anim.setValue(0);
    const run = Animated.loop(
      Animated.timing(anim, {
        toValue: 1,
        duration: 2200,
        easing: Easing.linear,
        useNativeDriver: false,
        isInteraction: false,
      }),
    );
    run.start();
    return () => run.stop();
  }, [highlight, t.motion]);

  const textStr = String(children ?? '');
  if (!highlight || !t.motion) {
    return (
      <Label size={size} strong={strong} color={base} style={style}>
        {textStr}
      </Label>
    );
  }
  const chars = [...textStr];
  const n = Math.max(1, chars.length);
  const band = 0.22;
  return (
    <Animated.Text
      style={[
        {
          fontSize: size,
          fontFamily: t.fonts ? (strong ? 'InterSemi' : 'Inter') : undefined,
          fontWeight: !t.fonts && strong ? '600' : undefined,
        },
        style,
      ]}
    >
      {chars.map((ch, idx) => {
        // Peak sweeps left-to-right across characters from 0.15 to 0.85 of the 2.2s cycle
        const center = 0.12 + (idx / Math.max(1, n - 1)) * 0.62;
        const lo = Math.max(0, center - band);
        const hi = Math.min(1, center + band);
        const inputRange =
          lo === 0
            ? [0, center, hi, 1]
            : hi === 1
              ? [0, lo, center, 1]
              : [0, lo, center, hi, 1];
        const outputRange =
          lo === 0
            ? [base, highlight, base, base]
            : hi === 1
              ? [base, base, highlight, base]
              : [base, base, highlight, base, base];
        return (
          <Animated.Text
            key={idx}
            style={{
              color: anim.interpolate({ inputRange, outputRange }),
            }}
          >
            {ch}
          </Animated.Text>
        );
      })}
    </Animated.Text>
  );
}

export function Options({ relay, onOpen }) {
  const t = useTheme();
  const { chat } = relay;
  const opts = chat.options || [];
  const reasoning = opts.find((o) => o.key === 'reasoning');
  const access = opts.find((o) => o.key === 'access');
  const fast = opts.find((o) => o.key === 'codex-fast');
  const ultracode = opts.find((o) => o.key === 'claude-ultracode');
  const extras = opts.filter((o) => !['reasoning', 'access', 'codex-fast', 'claude-ultracode'].includes(o.key));

  const reasoningLabel = reasoning?.choices?.find((c) => c.value === reasoning.value)?.label || reasoning?.value || '';
  const accessLabel = access?.choices?.find((c) => c.value === access.value)?.label || access?.value || '';
  const enabledExtras = extras.filter((e) => e.value === true).length;

  const items = [];
  if (reasoning || fast || ultracode) {
    items.push({
      key: 'reasoning',
      icon: Brain,
      title: 'Reasoning',
      reasoningValue: reasoning?.value,
      reasoningLabel,
      fastOn: Boolean(fast?.value),
      ultracodeOn: Boolean(ultracode?.value),
    });
  }
  if (access) {
    items.push({
      key: 'access',
      icon: ShieldCheck,
      title: 'Access',
      badge: accessLabel,
      effortKey: access.value,
      color: effortColor(access.value, t.muted),
    });
  }
  if (extras.length) {
    items.push({
      key: 'tools',
      icon: Globe,
      title: 'Web & tools',
      badge: `${enabledExtras}/${extras.length} on`,
      color: t.muted,
    });
  }

  return (
    <Glass radius={16} style={{ alignSelf: 'stretch', marginBottom: 10, paddingHorizontal: 10, paddingVertical: 4 }}>
      {!items.length ? (
        <Label muted size={12.5} style={{ paddingVertical: 8, paddingHorizontal: 4 }}>
          {chat.options ? 'No options for this model.' : 'Restart Relay Desktop to enable model options.'}
        </Label>
      ) : (
        items.map((item, idx) => {
          const Icon = item.icon;
          return (
            <Tap
              key={item.key}
              onPress={() => onOpen?.(item.key)}
              style={[
                row,
                {
                  gap: 10,
                  height: 38,
                  paddingHorizontal: 6,
                  borderTopWidth: idx > 0 ? 0.6 : 0,
                  borderTopColor: t.line,
                },
              ]}
            >
              <Icon size={16} color={t.muted} />
              <Label strong size={13.5} style={fill}>
                {item.title}
              </Label>
              {item.key === 'reasoning' ? (
                <View style={[row, { gap: 5 }]}>
                  {!!item.reasoningLabel && (
                    <EffortText value={item.reasoningValue} size={13} strong>
                      {item.reasoningLabel}
                    </EffortText>
                  )}
                  {item.fastOn && (
                    <>
                      {!!item.reasoningLabel && (
                        <Label muted size={13}>
                          ·
                        </Label>
                      )}
                      <EffortText value="fast" color="#58aaff" shineColor="#d3eeff" size={13} strong>
                        Fast
                      </EffortText>
                    </>
                  )}
                  {item.ultracodeOn && (
                    <>
                      {(!!item.reasoningLabel || item.fastOn) && (
                        <Label muted size={13}>
                          ·
                        </Label>
                      )}
                      <EffortText value="ultracode" color="#8b5cf6" shineColor="#efe6ff" size={13} strong>
                        Ultracode
                      </EffortText>
                    </>
                  )}
                  {!item.reasoningLabel && !item.fastOn && !item.ultracodeOn && (
                    <Label muted size={13}>
                      Off
                    </Label>
                  )}
                </View>
              ) : (
                <EffortText value={item.effortKey} color={item.color} size={13} strong>
                  {item.badge}
                </EffortText>
              )}
              <ChevronRight size={15} color={t.muted} />
            </Tap>
          );
        })
      )}
    </Glass>
  );
}

export function OptionDetail({ kind, relay, back }) {
  const t = useTheme();
  const { chat } = relay;
  const opts = chat.options || [];
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);

  const applyOption = (key, value) => {
    const run = () => {
      haptic('selection');
      relay.act({ type: 'option', key, value, context: chat.context });
    };
    if (key === 'access' && value === 'auto') {
      return Alert.alert(
        'Allow Auto mode?',
        'Relay can edit files and run commands without asking.',
        [{ text: 'Cancel' }, { text: 'Allow', onPress: run }],
      );
    }
    run();
  };

  const title = kind === 'reasoning' ? 'Reasoning' : kind === 'access' ? 'Access' : 'Web & tools';
  const HeaderIcon = kind === 'reasoning' ? Brain : kind === 'access' ? ShieldCheck : Globe;
  const reasoning = opts.find((o) => o.key === 'reasoning');
  const access = opts.find((o) => o.key === 'access');
  const fast = opts.find((o) => o.key === 'codex-fast');
  const ultracode = opts.find((o) => o.key === 'claude-ultracode');
  const extras = opts.filter((o) => !['reasoning', 'access', 'codex-fast', 'claude-ultracode'].includes(o.key));

  const choiceItem = kind === 'reasoning' ? reasoning : kind === 'access' ? access : null;

  return (
    <Enter axis="x" distance={26} duration={240} style={fill}>
      <View style={[row, { paddingHorizontal: 16, height: 60, borderBottomWidth: 0.6, borderColor: t.line }]}>
        <Tap label="Back to models" hitSlop={10} onPress={back} style={[row, { gap: 4 }]}>
          <ChevronLeft color={t.text} size={22} />
          <Label size={15} muted>
            Models
          </Label>
        </Tap>
        <View style={fill} />
        <HeaderIcon size={17} color={t.muted} />
        <Label strong size={17}>
          {title}
        </Label>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 14 }}>
        <View style={[row, { gap: 8, paddingHorizontal: 4 }]}>
          <Mark item={chat} size={18} />
          <Label muted size={13} numberOfLines={1} style={fill}>
            {shortModelName(chat.label || chat.model)}
          </Label>
        </View>

        {choiceItem?.choices && (
          <Glass radius={18} style={{ padding: 10, gap: 4 }}>
            {choiceItem.choices.map((c) => {
              const selected = c.value === choiceItem.value;
              const col = effortColor(c.value, t.accent);
              return (
                <Tap
                  key={c.value}
                  onPress={() => applyOption(choiceItem.key, c.value)}
                  style={[
                    row,
                    {
                      gap: 10,
                      paddingVertical: 12,
                      paddingHorizontal: 13,
                      borderRadius: 11,
                      backgroundColor: selected ? t.bubble : 'transparent',
                      borderWidth: 1,
                      borderColor: selected ? t.line : 'transparent',
                    },
                  ]}
                >
                  <EffortText value={c.value} size={15.5} style={fill}>
                    {c.label}
                  </EffortText>
                  {selected && <Check size={16} color={col} />}
                </Tap>
              );
            })}

            {kind === 'reasoning' && (fast || ultracode) && (
              <View style={{ borderTopWidth: 0.6, borderTopColor: t.line, marginTop: 4, paddingTop: 6, gap: 4 }}>
                {[
                  fast && {
                    ...fast,
                    display: 'Fast mode',
                    effortKey: 'fast',
                    color: '#58aaff',
                    tint: '#3188ff1c',
                    shine: '#d3eeff',
                    icon: Zap,
                  },
                  ultracode && {
                    ...ultracode,
                    display: 'Ultracode',
                    effortKey: 'ultracode',
                    color: '#8b5cf6',
                    tint: '#8b5cf61f',
                    shine: '#efe6ff',
                    icon: Sparkles,
                  },
                ]
                  .filter(Boolean)
                  .map((item) => {
                    const Icon = item.icon;
                    return (
                      <View
                        key={item.key}
                        style={[
                          row,
                          {
                            gap: 8,
                            paddingVertical: 4,
                            paddingHorizontal: 10,
                            borderRadius: 10,
                            backgroundColor: item.value ? item.tint : 'transparent',
                          },
                        ]}
                      >
                        <Icon size={17} color={item.value ? item.color : t.muted} />
                        <View style={fill}>
                          {item.value ? (
                            <EffortText value={item.effortKey} color={item.color} shineColor={item.shine} size={15}>
                              {item.display}
                            </EffortText>
                          ) : (
                            <Label size={15} muted>
                              {item.display}
                            </Label>
                          )}
                        </View>
                        <Switch
                          trackColor={{ true: item.color, false: t.line }}
                          value={Boolean(item.value)}
                          onValueChange={(v) => applyOption(item.key, v)}
                        />
                      </View>
                    );
                  })}
              </View>
            )}
          </Glass>
        )}

        {kind === 'tools' && (
          <Glass radius={18} style={{ paddingHorizontal: 14, paddingVertical: 4 }}>
            {extras.map((item, idx) => (
              <Field
                key={chat.provider + chat.model + item.key}
                item={item}
                relay={relay}
                type="option"
                first={idx === 0}
              />
            ))}
          </Glass>
        )}
      </ScrollView>
    </Enter>
  );
}

export function SectionDetail({ section, relay, back }) {
  const t = useTheme();
  const meta = SECTION_META[section.key];
  const Icon = meta?.icon || Sliders;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);
  return (
    <Enter axis="x" distance={26} duration={240} style={fill}>
      <View style={[row, { paddingHorizontal: 16, height: 60, borderBottomWidth: 0.6, borderColor: t.line }]}>
        <Tap label="Back to settings" hitSlop={10} onPress={back} style={[row, { gap: 4 }]}>
          <ChevronLeft color={t.text} size={22} />
          <Label size={15} muted>
            Settings
          </Label>
        </Tap>
        <View style={fill} />
        <Icon size={17} color={t.accent} />
        <Label strong size={17} numberOfLines={1} style={{ maxWidth: '55%' }}>
          {section.title}
        </Label>
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: 16, paddingBottom: 115, gap: 14 }}
      >
        {section.info?.length > 0 && (
          <View style={{ gap: 5, paddingHorizontal: 4 }}>
            {section.info.map((line, i) => (
              <Label key={i} size={13} muted style={{ lineHeight: 19 }}>
                {line}
              </Label>
            ))}
          </View>
        )}
        {section.items?.length > 0 ? (
          <Glass radius={18} style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
            {section.items.map((item, i) => (
              <Field key={item.key} item={item} relay={relay} type="setting" first={i === 0} />
            ))}
          </Glass>
        ) : (
          <Glass radius={18} style={{ padding: 16 }}>
            <Label muted size={13.5}>
              Manage this section directly on your computer.
            </Label>
          </Glass>
        )}
        <Tap
          onPress={() => relay.act({ type: 'openSettings', key: section.key })}
          style={[
            row,
            {
              justifyContent: 'center',
              gap: 8,
              paddingVertical: 13,
              borderRadius: 14,
              backgroundColor: t.card,
              borderWidth: 1,
              borderColor: t.line,
            },
          ]}
        >
          <Monitor color={t.accent} size={16} />
          <Label strong color={t.accent} size={14}>
            Open {section.title} on computer
          </Label>
        </Tap>
      </ScrollView>
    </Enter>
  );
}

export function DesktopSettings({ relay, query, onOpen }) {
  const t = useTheme();
  const q = query.toLowerCase().trim();
  const sections = relay.settings?.filter((s) =>
    [s.title, ...s.info, ...s.items.flatMap((i) => [i.label, i.note])].join(' ').toLowerCase().includes(q),
  );

  if (!sections) {
    return (
      <Glass radius={16} style={{ padding: 16 }}>
        <Label muted size={13.5}>
          Loading desktop settings…
        </Label>
      </Glass>
    );
  }
  if (!sections.length) {
    return (
      <Glass radius={16} style={{ padding: 16 }}>
        <Label muted size={13.5}>
          No matching settings
        </Label>
      </Glass>
    );
  }

  const grouped = new Map();
  for (const s of sections) {
    const group = SECTION_META[s.key]?.group || 'OTHER';
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push(s);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => (SECTION_META[a.key]?.order ?? 99) - (SECTION_META[b.key]?.order ?? 99));
  }

  return (
    <View style={{ gap: 18 }}>
      {GROUP_ORDER.filter((g) => grouped.has(g)).map((group) => (
        <View key={group} style={{ gap: 8 }}>
          {group !== 'GENERAL' && (
            <Label muted strong size={11.5} style={{ letterSpacing: 1.1, paddingHorizontal: 6 }}>
              {group}
            </Label>
          )}
          <Glass radius={17} style={{ paddingHorizontal: 6, paddingVertical: 4 }}>
            {grouped.get(group).map((s, idx) => {
              const Icon = SECTION_META[s.key]?.icon || Sliders;
              const count = s.items?.length || 0;
              return (
                <Tap
                  key={s.key}
                  onPress={() => onOpen(s.key)}
                  style={[
                    row,
                    {
                      gap: 12,
                      paddingVertical: 13,
                      paddingHorizontal: 10,
                      borderTopWidth: idx > 0 ? 0.6 : 0,
                      borderTopColor: t.line,
                    },
                  ]}
                >
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 8,
                      backgroundColor: t.bubble,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon size={16} color={t.text} strokeWidth={1.7} />
                  </View>
                  <Label size={15} style={fill}>
                    {s.title}
                  </Label>
                  {count > 0 && (
                    <Label muted size={12}>
                      {count}
                    </Label>
                  )}
                  <ChevronRight size={16} color={t.muted} />
                </Tap>
              );
            })}
          </Glass>
        </View>
      ))}
    </View>
  );
}
