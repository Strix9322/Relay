import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { marked } from 'marked';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import Box from 'lucide-react-native/icons/box';
import Brain from 'lucide-react-native/icons/brain';
import Branch from 'lucide-react-native/icons/git-branch';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Copy from 'lucide-react-native/icons/copy';
import Eye from 'lucide-react-native/icons/eye';
import FileText from 'lucide-react-native/icons/file-text';
import Folder from 'lucide-react-native/icons/folder';
import Globe from 'lucide-react-native/icons/globe';
import ImageIcon from 'lucide-react-native/icons/image';
import ListChecks from 'lucide-react-native/icons/list-checks';
import Pencil from 'lucide-react-native/icons/pencil';
import Play from 'lucide-react-native/icons/play';
import Plug from 'lucide-react-native/icons/plug';
import Plus from 'lucide-react-native/icons/plus';
import Reply from 'lucide-react-native/icons/reply';
import Retry from 'lucide-react-native/icons/refresh-cw';
import Square from 'lucide-react-native/icons/square';
import Gauge from 'lucide-react-native/icons/gauge';
import DictateButton from './Dictation';
import Terminal from 'lucide-react-native/icons/terminal';
import X from 'lucide-react-native/icons/x';
import { LimitPopover, WorkspaceSheet } from './ComposerInfo';
import { AttachmentTray, FileCard, FileOpener, ImageGallery, UserImages, VideoCard } from './Files';
import { Agents } from './Agents';
import { LinkContext, MdLink, fileLabels } from './Links';
import { mathMarkup } from './math';
import { FADE, numberWords, splitWords, useWords } from './words';
import { MathAnswer } from './MathAnswer';
import { Visual } from './Visual';
import { Widget } from './Widget';
import { ApprovalCard, QuestionCard } from './Asks';
import { CompactBanner, HandoffDivider, InterruptedDivider, LimitBanner, ScrollLatestPill } from './Notices';
import {
  AnimatedChevron,
  BlockFade,
  Enter,
  Glass,
  Fold,
  Label,
  Mark,
  MessageEnter,
  PopScale,
  PulseDot,
  Shine,
  SpinnerRing,
  shortModelName,
  Tap,
  fill,
  haptic,
  row,
  useTheme,
} from './ui';

function greetingLine(chat, settings) {
  if (chat?.greeting) return chat.greeting;
  const hour = new Date().getHours();
  const base =
    hour >= 5 && hour < 12
      ? 'Good morning'
      : hour >= 12 && hour < 18
        ? 'Good afternoon'
        : hour >= 18 && hour < 23
          ? 'Good evening'
          : 'Up late';
  const name = settings
    ?.flatMap((s) => s.items || [])
    .find((i) => i.key === 'display-name')
    ?.value?.trim();
  return name ? `${base}, ${name}` : base;
}

function duration(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return s >= 60 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : s + 's';
}

function groupSteps(steps) {
  const out = [];
  for (const step of steps || []) {
    const key =
      typeof step === 'string'
        ? 's:' + step
        : [step.command || step.label || '', step.exit ?? ''].join('|');
    const prev = out[out.length - 1];
    if (prev && prev.key === key) {
      prev.count += 1;
      prev.item = step;
    } else {
      out.push({ key, item: step, count: 1 });
    }
  }
  return out;
}

const TOOL_STEP_MATCHERS = [
  [/^(?:Using\s+)?(Workspace)\b[:\s·-]*(.*)$/i, Folder],
  [/^(?:Using\s+)?(3D Design)\b[:\s·-]*(.*)$/i, Box],
  [/^(?:Using\s+)?(Browser|Web|Search)\b[:\s·-]*(.*)$/i, Globe],
  [/^(?:Using\s+)?(Memory)\b[:\s·-]*(.*)$/i, Brain],
  [/^(?:Using\s+)?(MCP)\b[:\s·-]*(.*)$/i, Plug],
  [/^(?:Using\s+)?(Image|Viewer)\b[:\s·-]*(.*)$/i, ImageIcon],
  [/^(?:Using\s+)?(Vision)\b[:\s·-]*(.*)$/i, Eye],
  [/^(?:Using\s+)?(Document|Spreadsheet|Presentation|File)\b[:\s·-]*(.*)$/i, FileText],
  [/^(?:Using\s+)?(Planner)\b[:\s·-]*(.*)$/i, ListChecks],
  [/^(?:Using\s+)?(Subagent)\b[:\s·-]*(.*)$/i, Branch],
  [/^(?:Using\s+)?(Shell|Terminal|Command)\b[:\s·-]*(.*)$/i, Terminal],
];

function matchToolStep(text) {
  for (const [re, Icon] of TOOL_STEP_MATCHERS) {
    const m = re.exec(text);
    if (m) return { Icon, title: m[1], rest: m[2]?.trim() || '' };
  }
  if (/\b3d\b|scene|mesh|stl/i.test(text)) return { Icon: Box, title: '', rest: text };
  if (/read(ing)? file|edit(ing)? file|writ(ing)? file|workspace|folder|dir/i.test(text)) return { Icon: Folder, title: '', rest: text };
  if (/search|web|fetch|browse|url|http/i.test(text)) return { Icon: Globe, title: '', rest: text };
  if (/image|photo|picture|render/i.test(text)) return { Icon: ImageIcon, title: '', rest: text };
  return null;
}

function Step({ item, since, live, repeat = 1 }) {
  const t = useTheme();
  const [open, set] = useState(false);
  if (typeof item === 'string') {
    return (
      <BlockFade live={live}>
        <Label muted size={13} numberOfLines={2}>
          {item}
        </Label>
      </BlockFade>
    );
  }
  const hasExit = item.exit !== undefined && item.exit !== null;
  const cmdText = String(item.command || item.label || '').replace(/\s+/g, ' ').trim();
  const isCommand =
    Boolean(item.command) ||
    hasExit ||
    /^(?:python3?|node|npm|npx|git|bash|sh|ls|cd|cat|rg|grep|find|mkdir|rm|cp|mv|curl|sed|awk|docker|kubectl)\b/.test(cmdText);

  if (isCommand) {
    const ok = !item.exit;
    const badgeColor = ok ? '#4ade80' : t.danger;
    return (
      <BlockFade live={live} style={{ gap: 6 }}>
        <Tap
          onPress={() => {
            if (!item.detail) return;
            set(!open);
          }}
          style={[
            row,
            {
              gap: 8,
              paddingVertical: 8,
              paddingHorizontal: 10,
              borderRadius: 11,
              backgroundColor: t.card,
              borderWidth: 0.8,
              borderColor: t.line,
            },
          ]}
        >
          <AnimatedChevron right open={open} size={13} color={t.muted} />
          <Terminal size={14} color={t.accent} />
          <Label
            size={12.5}
            numberOfLines={1}
            style={[fill, { fontFamily: 'monospace' }]}
            color={hasExit && !ok ? t.danger : t.text}
          >
            {cmdText}
          </Label>
          {repeat > 1 && (
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: t.bubble,
              }}
            >
              <Label muted size={11} style={{ fontVariant: ['tabular-nums'] }}>
                ×{repeat}
              </Label>
            </View>
          )}
          {hasExit && (
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: badgeColor + '22',
              }}
            >
              <Label strong size={11} color={badgeColor} style={{ fontFamily: 'monospace' }}>
                exit {item.exit}
              </Label>
            </View>
          )}
        </Tap>
        <Fold open={open && !!item.detail}>
          <Label
            selectable
            size={12}
            style={{
              backgroundColor: t.card,
              borderWidth: 0.6,
              borderColor: t.line,
              padding: 11,
              borderRadius: 10,
              fontFamily: 'monospace',
              lineHeight: 18,
            }}
          >
            {item.detail}
          </Label>
        </Fold>
      </BlockFade>
    );
  }

  const tool = matchToolStep(cmdText);
  const ToolIcon = tool?.Icon || FileText;
  return (
    <BlockFade live={live} style={{ gap: 6 }}>
      <Tap
        style={[row, { alignItems: 'flex-start', paddingVertical: 4, gap: 8 }]}
        onPress={() => {
          if (!item.detail) return;
          set(!open);
        }}
      >
        <View style={{ marginTop: 2 }}>
          <ToolIcon size={15} color={t.muted} />
        </View>
        {tool?.title ? (
          <Label size={13.5} numberOfLines={open ? undefined : 2} style={[fill, { lineHeight: 19 }]}>
            <Label strong size={13.5} color={t.text}>
              {tool.title}
            </Label>
            {!!tool.rest && (
              <Label size={13} muted style={{ fontFamily: 'monospace' }}>
                {'  ' + tool.rest}
              </Label>
            )}
          </Label>
        ) : (
          <Label size={13.5} numberOfLines={open ? undefined : 2} style={[fill, { lineHeight: 19 }]} color={item.exit ? t.danger : t.text}>
            {cmdText}
          </Label>
        )}
        {repeat > 1 && (
          <View
            style={{
              marginTop: 1,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: t.bubble,
            }}
          >
            <Label muted size={11} style={{ fontVariant: ['tabular-nums'] }}>
              ×{repeat}
            </Label>
          </View>
        )}
        {!!item.detail && (
          <View style={{ marginTop: 2 }}>
            <AnimatedChevron open={open} size={14} />
          </View>
        )}
      </Tap>
      <Fold open={open && !!item.detail}>
        <Label
          selectable
          size={12}
          style={{ backgroundColor: t.card, padding: 11, borderRadius: 10, fontFamily: 'monospace', lineHeight: 18 }}
        >
          {item.detail}
        </Label>
      </Fold>
    </BlockFade>
  );
}

const headerBubble = { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' };

function TaskList({ tasks, active }) {
  const t = useTheme();
  if (!tasks?.length) return null;
  return (
    <View style={{ gap: 6, paddingVertical: 2 }}>
      {tasks.map((task, idx) => {
        const done = task.status === 'completed';
        const running = task.status === 'in_progress';
        return (
          <View key={idx + '-' + task.text} style={[row, { alignItems: 'flex-start', gap: 9 }]}>
            <View style={{ marginTop: 2, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}>
              {done ? (
                <View
                  style={{
                    width: 15,
                    height: 15,
                    borderRadius: 8,
                    backgroundColor: t.light ? t.text + 'cc' : '#d4d4d8',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Check size={10} color={t.bg} strokeWidth={3} />
                </View>
              ) : running ? (
                active ? (
                  <SpinnerRing size={14} color={t.muted} />
                ) : (
                  <View
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      borderWidth: 1.6,
                      borderColor: t.muted,
                    }}
                  />
                )
              ) : (
                <View
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: 7,
                    borderWidth: 1.4,
                    borderStyle: 'dashed',
                    borderColor: t.muted,
                  }}
                />
              )}
            </View>
            <Label
              size={13.5}
              strong={running}
              muted={done}
              style={[
                fill,
                {
                  lineHeight: 19,
                  textDecorationLine: done ? 'line-through' : 'none',
                },
              ]}
            >
              {task.text}
            </Label>
          </View>
        );
      })}
    </View>
  );
}

function ImageProgressCard({ item }) {
  const t = useTheme();
  const pct = Math.max(0, Math.min(100, Number(item.percent) || 0));
  const anim = useRef(new Animated.Value(pct)).current;
  useEffect(() => {
    Animated.timing(anim, {
      toValue: pct,
      duration: t.motion ? 280 : 0,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [pct, t.motion]);
  return (
    <View
      style={{
        borderRadius: 16,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.line,
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 12,
        maxWidth: 360,
      }}
    >
      <Label size={14.5} style={{ fontVariant: ['tabular-nums'] }}>
        {item.label}
      </Label>
      <View
        style={{
          height: 4,
          borderRadius: 2,
          backgroundColor: t.line,
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={{
            height: 4,
            borderRadius: 2,
            backgroundColor: t.accent,
            width: anim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
          }}
        />
      </View>
    </View>
  );
}

// Under a reply that is being written: one quiet line with what the model does now. Afterwards "Worked for ..." above it. A tap
// on either opens the steps. The reply keeps its place between them, so it is not drawn anew when it is finished.
function Work({ work, stats, hasText, live, tasks, children }) {
  const t = useTheme();
  const [expanded, toggle] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const active = !!work.start;
  const phase = (work.phase || (hasText ? 'Writing' : 'Thinking')).replace(/(?:\u2026|\.\.\.)$/, '');
  const stepCount = work.count || 0;
  const activityFold = (
    <Fold
      open={expanded}
      style={{ borderLeftWidth: 1, borderColor: t.line, paddingLeft: 14, gap: 9 }}
    >
      {(!!work.detail || !!work.thinking || (active && /thinking/i.test(phase))) && (
        <View style={{ gap: 6 }}>
          {work.detail ? (
            <Tap
              accessibilityState={{ expanded: thinkingOpen }}
              onPress={() => setThinkingOpen((v) => !v)}
              style={[row, { gap: 5, alignSelf: 'flex-start', paddingVertical: 2 }]}
            >
              <Label muted strong size={12.5}>
                Thinking
              </Label>
              <AnimatedChevron open={thinkingOpen} size={13} color={t.muted} />
            </Tap>
          ) : (
            <View style={[row, { gap: 5, alignSelf: 'flex-start', paddingVertical: 2 }]}>
              <Label muted strong size={12.5}>
                Thinking
              </Label>
            </View>
          )}
          {!!work.detail && (
            <Fold open={thinkingOpen}>
              <Label selectable size={13.5} muted style={{ lineHeight: 19.5 }}>
                {work.detail}
              </Label>
            </Fold>
          )}
        </View>
      )}
      {stepCount > work.steps.length && (
        <Label muted size={12}>
          Last {work.steps.length} steps
        </Label>
      )}
      {groupSteps(work.steps).map((g, i) => (
        <Step
          key={i + '-' + g.key}
          item={g.item}
          repeat={g.count}
          since={work.start || work.since}
          live={live && active}
        />
      ))}
      {!work.detail && !work.thinking && !stepCount && (
        <Label muted size={14}>
          {active ? phase : stats || 'No recorded tool steps.'}
        </Label>
      )}
    </Fold>
  );
  const done = (
    <Label muted size={13.5}>
      {work.stopped ? 'Stopped' : 'Worked'} for {duration(work.duration)}
    </Label>
  );
  const openable = active || stepCount > 0 || !!work.detail || !!work.thinking;
  const line = (content) => !openable ? content : (
    <Tap
      label={active ? phase : 'Activity'}
      hitSlop={8}
      accessibilityState={{ expanded }}
      onPress={() => toggle(!expanded)}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', paddingVertical: 2 }}
    >
      {content}
    </Tap>
  );
  return (
    <View style={{ gap: 9 }}>
      {active ? null : line(done)}
      {active ? null : activityFold}
      {children}
      {active ? <TaskList tasks={tasks} active /> : null}
      {active ? line(<Shine text={phase} />) : null}
      {active ? activityFold : null}
      {active ? (work.imageProgress || []).map((item) => <ImageProgressCard key={item.id} item={item} />) : null}
    </View>
  );
}

// A word that has just appeared fades in by its color: text inside text has no opacity of its own.
const fadeInk = (ink, age) => ink.slice(0, 7) + Math.round(Math.max(0, Math.min(1, age / FADE)) * 255).toString(16).padStart(2, '0');
function wordsOf(text, first, words, ink) {
  if (!words || typeof text !== 'string') return text;
  const parts = splitWords(text);
  if (!parts.length) return first < words.shown ? text : '';
  const ready = Math.max(0, words.settled - first);
  const coming = parts.slice(ready, Math.max(ready, words.shown - first));
  const settled = parts.slice(0, ready).join('');
  if (!ink || !/^#[\da-f]{6}/i.test(ink)) return settled + coming.join('');
  return [settled, ...coming.map((part, i) => (
    <Text key={first + ready + i} style={{ color: fadeInk(ink, words.now - (words.born[first + ready + i] ?? 0)) }}>{part}</Text>
  ))];
}
const waits = (token, words) => Boolean(words) && token._w >= words.shown;

// Markdown of the answer, drawn block by block: a finished block is not drawn again while the next one is still being written.
const inlineMd = (t, tokens, fallback, words, ink = t.text, depth = 0) =>
  !tokens?.length || depth > 6
    ? fallback
    : tokens.map((part, i) => {
        if (waits(part, words)) return null;
        const own = part.type === 'link' ? null : ink; // a link keeps its color
        const value = part.tokens?.length ? inlineMd(t, part.tokens, part.text || part.raw, words, own, depth + 1) : wordsOf(part.text || part.raw, part._w, words, own);
        if (part.type === 'br') return '\n';
        if (part.type === 'image') return null;
        if (part.type === 'text' || part.type === 'escape') return Array.isArray(value) ? <React.Fragment key={i}>{value}</React.Fragment> : value;
        if (part.type === 'codespan')
          return (
            <Label key={i} size={14} style={{ backgroundColor: words && part._w >= words.settled ? fadeInk(t.bubble, words.now - (words.born[part._w] ?? 0)) : t.bubble, fontFamily: 'monospace' }}>
              {value}
            </Label>
          );
        if (part.type === 'link') return <MdLink key={i} part={part}>{value}</MdLink>;
        return (
          <Label
            key={i}
            size={15}
            strong={part.type === 'strong'}
            color={t.text}
            style={{ fontStyle: part.type === 'em' ? 'italic' : 'normal' }}
          >
            {value}
          </Label>
        );
      });

// The blocks inside a list item or a quote: text, paragraphs, code and lists nested in them (with their own markers, indented).
function MdInner({ t, blocks, fallback, muted, depth = 0, words }) {
  const size = muted ? 14.5 : 15;
  const lineHeight = muted ? 20 : 20.5;
  if (!blocks?.length) return <Label selectable muted={muted} size={size} style={{ lineHeight }}>{fallback}</Label>;
  return (
    <View style={{ gap: 3 }}>
      {blocks.map((block, i) => {
        if (block.type === 'space' || block.type === 'checkbox' || waits(block, words)) return null;
        if (block.type === 'list') return <MdList key={i} t={t} list={block} depth={depth + 1} muted={muted} words={words} />;
        if (block.type === 'code')
          return (
            <Label key={i} selectable size={13} style={{ fontFamily: 'monospace', padding: 11, backgroundColor: t.card, borderRadius: 10, lineHeight: 19 }}>
              {block.text}
            </Label>
          );
        if (block.type === 'blockquote')
          return (
            <View key={i} style={{ borderLeftWidth: 3, borderLeftColor: t.line, paddingLeft: 10 }}>
              <MdInner t={t} blocks={block.tokens} fallback={block.text || block.raw} muted depth={depth} words={words} />
            </View>
          );
        return (
          <Label key={i} selectable muted={muted} size={block.type === 'heading' ? 16.5 : size} strong={block.type === 'heading'} style={{ lineHeight }}>
            {block.tokens?.length ? inlineMd(t, block.tokens, block.text || block.raw, words, muted ? t.muted : t.text) : wordsOf(block.text || block.raw, block._w, words, muted ? t.muted : t.text)}
          </Label>
        );
      })}
    </View>
  );
}

// A code block like on the desktop: a header with the language and Copy, the code below in a monospace font that
// keeps its lines (long lines scroll sideways instead of wrapping).
function MdCode({ t, part, live }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const text = String(part.text ?? '').replace(/\n+$/, '');
  const lang = String(part.lang || '').trim().split(/\s+/)[0] || 'text';
  const copy = async () => {
    try { await Clipboard.setStringAsync(text); } catch { return; }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  const border = t.light ? t.line : '#2e2e2e';
  return (
    <BlockFade live={live}>
      <View style={{ borderWidth: 1, borderColor: border, borderRadius: 10, overflow: 'hidden', backgroundColor: t.light ? t.card : '#121212' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 6, paddingVertical: 4, backgroundColor: t.light ? t.line : '#1e1e1e' }}>
          <Label muted size={12}>{lang}</Label>
          <Pressable onPress={copy} hitSlop={8} accessibilityLabel="Copy code" style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7 }}>
            {copied ? <Check color={t.success} size={13} /> : <Copy size={13} color={t.muted} />}
            <Label muted size={12}>{copied ? 'Copied' : 'Copy'}</Label>
          </Pressable>
        </View>
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={{ marginHorizontal: 14 }} contentContainerStyle={{ paddingVertical: 12 }}>
          <Label selectable size={12.5} style={{ fontFamily: 'monospace', lineHeight: 19 }}>{text}</Label>
        </ScrollView>
      </View>
    </BlockFade>
  );
}

// A table fits the screen: columns share the width by how much text they hold and their text wraps; only a table
// with too many columns to fit scrolls sideways.
function MdTable({ t, part, live }) {
  const [avail, setAvail] = useState(0);
  const headers = part.header || [];
  const body = part.rows || [];
  const aligns = part.align || [];
  const colWidths = headers.map((h, ci) => {
    let maxLen = String(h?.text || '').length;
    for (const r of body) {
      const len = String(r[ci]?.text || '').length;
      if (len > maxLen) maxLen = len;
    }
    return Math.max(68, Math.min(320, maxLen * 8 + 20));
  });
  const minCol = 64;
  const borders = headers.length + 1;
  const natural = colWidths.reduce((a, b) => a + b, 0);
  if (avail > 0 && natural + borders > avail && headers.length * minCol + borders <= avail) {
    // Too wide for the screen: every column keeps the minimum, and wide columns give up the most width.
    const room = avail - borders - headers.length * minCol;
    const extra = colWidths.map((w) => w - minCol);
    const totalExtra = extra.reduce((a, b) => a + b, 0) || 1;
    for (let ci = 0; ci < colWidths.length; ci++) colWidths[ci] = Math.floor(minCol + (extra[ci] / totalExtra) * room);
  }
  const fits = avail > 0 && colWidths.reduce((a, b) => a + b, 0) + borders <= avail;
  const gridColor = t.light ? t.line : '#454545';
  return (
    <BlockFade live={live}>
      <View onLayout={(e) => { const w = Math.floor(e.nativeEvent.layout.width); if (w && w !== avail) setAvail(w); }}>
      <ScrollView
        horizontal
        scrollEnabled={!fits}
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        style={{ maxWidth: '100%' }}
        contentContainerStyle={{ paddingRight: 4 }}
      >
        <View style={{ alignSelf: 'flex-start', borderWidth: 1, borderColor: gridColor }}>
          <View style={{ flexDirection: 'row' }}>
            {headers.map((cell, ci) => (
              <View
                key={ci}
                style={{
                  width: colWidths[ci],
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  borderLeftWidth: ci > 0 ? 1 : 0,
                  borderLeftColor: gridColor,
                }}
              >
                <Label
                  selectable
                  strong
                  size={13.5}
                  style={{ lineHeight: 18.5, textAlign: aligns[ci] || 'left' }}
                >
                  {inlineMd(t, cell.tokens, cell.text)}
                </Label>
              </View>
            ))}
          </View>
          {body.map((rowCells, ri) => (
            <View
              key={ri}
              style={{
                flexDirection: 'row',
                borderTopWidth: 1,
                borderTopColor: gridColor,
              }}
            >
              {headers.map((_, ci) => {
                const cell = rowCells[ci];
                return (
                  <View
                    key={ci}
                    style={{
                      width: colWidths[ci],
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      borderLeftWidth: ci > 0 ? 1 : 0,
                      borderLeftColor: gridColor,
                    }}
                  >
                    <Label
                      selectable
                      size={13.5}
                      style={{ lineHeight: 18.5, textAlign: aligns[ci] || 'left' }}
                    >
                      {cell ? inlineMd(t, cell.tokens, cell.text) : ''}
                    </Label>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      </View>
    </BlockFade>
  );
}

function MdList({ t, list, depth = 0, muted, words }) {
  const start = Number(list.start) || 1;
  return (
    <View style={{ gap: 3 }}>
      {list.items.map((item, k) => {
        if (waits(item, words)) return null;
        const marker = item.task ? (item.checked ? '☑' : '☐') : list.ordered ? start + k + '.' : depth % 2 ? '◦' : '•';
        return (
          <View key={k} style={{ flexDirection: 'row' }}>
            <Label muted={muted} size={15} style={{ lineHeight: 20.5, minWidth: list.ordered ? 24 : 17, paddingRight: 5 }}>
              {marker}
            </Label>
            <View style={{ flex: 1 }}>
              <MdInner t={t} blocks={item.tokens} fallback={item.text} muted={muted} depth={depth} words={words} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const MdBlock = memo(
  function MdBlock({ part, live, words }) {
    const t = useTheme();

    if (part.type === 'space') return null;
    if (part.type === 'paragraph' && part.tokens?.length && part.tokens.every((tk) => tk.type === 'image' || (tk.type === 'text' && !tk.text?.trim()))) {
      return null;
    }
    if (part.type === 'code') return <MdCode t={t} part={part} live={live} />;
    if (part.type === 'hr')
      return <View style={{ height: 1, backgroundColor: t.line, marginVertical: 4 }} />;
    if (part.type === 'blockquote')
      return (
        <BlockFade live={live}>
          <View style={{ borderLeftWidth: 3, borderLeftColor: t.line, paddingLeft: 12, paddingVertical: 2 }}>
            <MdInner t={t} blocks={part.tokens} fallback={part.text || part.raw} muted words={words} />
          </View>
        </BlockFade>
      );
    if (part.type === 'table') return <MdTable t={t} part={part} live={live} />;
    if (part.type === 'list')
      return (
        <BlockFade live={live}>
          <MdList t={t} list={part} words={words} />
        </BlockFade>
      );
    return (
      <BlockFade live={live}>
        <Label
          selectable
          size={part.type === 'heading' ? 18 : 15}
          strong={part.type === 'heading'}
          style={{ lineHeight: part.type === 'heading' ? 23 : 20.5 }}
        >
          {part.tokens?.length ? inlineMd(t, part.tokens, part.text || part.raw, words) : wordsOf(part.text || part.raw, part._w, words, t.text)}
        </Label>
      </BlockFade>
    );
  },
  (a, b) => a.part.raw === b.part.raw && a.live === b.live && !a.words && !b.words,
);

const Answer = memo(function Answer({ text, live, writing, open }) {
  const t = useTheme();
  const math = mathMarkup(text);
  const { blocks, total, links } = React.useMemo(() => {
    let blocks;
    try {
      blocks = marked.lexer(text);
    } catch {
      blocks = [{ type: 'paragraph', raw: text, text }];
    }
    const parts = [];
    marked.walkTokens(blocks, (token) => { if (token.type === 'link') parts.push(token); });
    return { blocks, total: numberWords(blocks), links: parts.length ? { labels: fileLabels(parts), open } : null };
  }, [text, open]);
  const words = useWords(text, math ? 0 : total, { fromStart: Boolean(live && writing), motion: t.motion });
  if (math) return <MathAnswer html={math} />;
  const shown = blocks.map((part, i) => {
    if (part.type === 'space' || waits(part, words)) return null;
    // Blocks that are all there are not drawn again while the last one grows. Only code and tables come in as a whole.
    const end = blocks[i + 1]?._w ?? total;
    return <MdBlock key={i} part={part} live={live && /^(?:code|table)$/.test(part.type)} words={words && end > words.settled ? words : undefined} />;
  }).filter(Boolean);
  if (!shown.length) return null;
  const view = <View style={{ gap: 5 }}>{shown}</View>;
  return <LinkContext.Provider value={links ?? noLinks}>{view}</LinkContext.Provider>;
});
const noLinks = { labels: new Map(), open: () => null };

const TURNS = 10;
function EarlierTurns({ onPress }) {
  const t = useTheme();
  return (
    <View style={[row, { gap: 14, paddingBottom: 4 }]}>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
      <Tap label="Load earlier turns" hitSlop={12} onPress={onPress}>
        <Label muted size={13}>Load earlier turns</Label>
      </Tap>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
    </View>
  );
}

const Message = memo(function Message({ item, act, quote, fetchPart, localImages, regenerate, live, notify }) {
  const t = useTheme();
  // A tap on a file link opens the file from the computer; null for a file the computer did not offer.
  const [opened, setOpened] = useState(null);
  const openLink = useCallback(({ path, line }) => {
    const wanted = path.toLowerCase();
    const file = item.links?.find((link) => link.path === wanted || link.path.endsWith('/' + wanted));
    return file ? () => setOpened({ card: { ...file, image: /\.(png|jpe?g|gif|webp)$/i.test(file.name) }, line }) : null;
  }, [item.links]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1500);
      return () => clearTimeout(timer);
    }
  }, [copied]);
  if (item.role === 'handoff' || item.role === 'compact') {
    return <HandoffDivider item={item} />;
  }
  if (item.role === 'user') {
    const imageCardNames = new Set((item.cards || []).filter((c) => c.image).map((c) => c.name));
    const shownFiles = (item.files || []).filter((name) => {
      if (imageCardNames.has(name)) return false;
      if (/\.(png|jpe?g|gif|webp)$/i.test(name) && localImages?.[name]) return false;
      return true;
    });
    const showText = !!item.text && !(item.files?.length && item.text.trim() === item.files.join(', '));
    const hasImages =
      imageCardNames.size > 0 ||
      (item.files || []).some((name) => /\.(png|jpe?g|gif|webp)$/i.test(name) && localImages?.[name]);
    return (
      <MessageEnter role="user" live={live} style={{ alignSelf: 'flex-end', maxWidth: '88%', alignItems: 'flex-end', gap: 6, opacity: item.queued ? 0.6 : 1 }}>
        {hasImages && (
          <UserImages cards={item.cards} files={item.files} localImages={localImages} fetchPart={fetchPart} />
        )}
        {(showText || shownFiles.length > 0) && (
          <View
            style={{
              paddingHorizontal: 15,
              paddingVertical: 11,
              borderRadius: 19,
              backgroundColor: t.bubble,
              borderColor: t.line,
              borderWidth: 0.6,
              gap: 4,
            }}
          >
            {shownFiles.map((name, i) => (
              <FileChip key={i} name={name} size={item.fileInfo?.find((f) => f.name === name)?.size} />
            ))}
            {showText && (
              <Label selectable size={15} style={{ lineHeight: 20.5 }}>
                {item.text}
              </Label>
            )}
          </View>
        )}
        {item.queued && <Label size={11} color={t.muted}>Queued · sent when the agent is ready</Label>}
      </MessageEnter>
    );
  }
  const actions = (
    <View style={[row, { gap: 15, paddingVertical: 4 }]}>
      {!!item.text && !item.work?.start && (
        <Tap
          label="Copy answer"
          haptic="success"
          style={{ alignSelf: 'flex-start' }}
          hitSlop={9}
          onPress={async () => {
            await Clipboard.setStringAsync(item.text);
            setCopied(true);
            notify?.('Copied to clipboard');
          }}
        >
          <PopScale trigger={copied}>
            {copied ? <Check color={t.success} size={16} /> : <Copy size={16} color={t.muted} />}
          </PopScale>
        </Tap>
      )}
      {!!item.key && (
        <>
          <Tap
            label="Regenerate"
            disabled={!regenerate}
            hitSlop={6}
            onPress={() =>
              Alert.alert(
                'Regenerate answer?',
                'This replaces the latest reply and uses the selected model.',
                [
                  { text: 'Cancel' },
                  { text: 'Regenerate', onPress: () => act({ type: 'regenerate', key: item.key, context: regenerate }) },
                ],
              )
            }
          >
            <Retry size={15} color={t.muted} />
          </Tap>
          <Tap label="Reply" hitSlop={6} onPress={() => quote({ key: item.key, text: item.text.slice(0, 160) })}>
            <Reply size={16} color={t.muted} />
          </Tap>
          <Tap
            label="Branch conversation"
            hitSlop={6}
            onPress={() => {
              act({ type: 'branch', key: item.key });
              notify?.('Branched conversation');
            }}
          >
            <Branch size={16} color={t.muted} />
          </Tap>
        </>
      )}
      {!!item.stats && (
        <Label size={12} muted style={fill}>
          {item.stats}
        </Label>
      )}
    </View>
  );
  const activeWork = Boolean(item.work?.start);
  const imgs = (item.cards || []).filter((c) => c.image);
  const videos = (item.cards || []).filter((c) => c.video);
  const others = (item.cards || []).filter((c) => !c.image && !c.video);
  const bodyEl = (
    <>
      {activeWork && item.text.length > 20000 ? (
        <Label selectable size={15} style={{ lineHeight: 20.5 }}>
          {item.text}
        </Label>
      ) : (
        !!item.text && <Answer text={item.text} live={live} writing={activeWork} open={openLink} />
      )}
      {imgs.length > 0 && <ImageGallery cards={imgs} fetchPart={fetchPart} />}
      {videos.map((card) => (
        <VideoCard key={card.id} card={card} fetchPart={fetchPart} />
      ))}
      {(item.visuals || []).map((spec, i) => (
        <Visual key={i} spec={spec} />
      ))}
      {(item.widgets || []).map((widget) => (
        <Widget key={widget.id} widget={widget} />
      ))}
      {others.map((card) => (
        <FileCard key={card.id} card={card} fetchPart={fetchPart} />
      ))}
      {opened && <FileOpener card={opened.card} line={opened.line} fetchPart={fetchPart} onClose={() => setOpened(null)} />}
    </>
  );
  return (
    <MessageEnter role="assistant" live={live} style={{ gap: 11 }}>
      {item.work ? (
        <Work work={item.work} stats={item.stats} hasText={!!item.text} live={live} tasks={item.tasks}>
          {bodyEl}
        </Work>
      ) : (
        bodyEl
      )}
      {!activeWork && <TaskList tasks={item.tasks} active={false} />}
      {!activeWork && (live ? <Enter axis="y" distance={6} duration={360}>{actions}</Enter> : actions)}
      {!activeWork && !!item.work?.stopped && <InterruptedDivider />}
    </MessageEnter>
  );
});

const EmptyThread = memo(function EmptyThread({ chat, settings }) {
  return (
    <Enter axis="y" distance={10} duration={420} style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <View style={[row, { gap: 12, justifyContent: 'center', paddingHorizontal: 16 }]}>
        <Mark item={chat} size={30} />
        <Label strong size={25} style={{ textAlign: 'center', flexShrink: 1 }}>
          {greetingLine(chat, settings)}
        </Label>
        {/* The same width as the logo and its gap on the other side: the text itself is centred on the screen, the logo sits beside it. */}
        <View style={{ width: 42 }} />
      </View>
    </Enter>
  );
});

// A file attached to a message, drawn like the desktop's file card: a tile (the language's badge for source files), the name, and what it is.
const languageBadges = {
  py: ['PY', '#3776ab'], js: ['JS', '#f7df1e', '#1a1a1a'], mjs: ['JS', '#f7df1e', '#1a1a1a'], cjs: ['JS', '#f7df1e', '#1a1a1a'], jsx: ['JSX', '#149eca'],
  ts: ['TS', '#3178c6'], tsx: ['TSX', '#3178c6'], html: ['HTML', '#e34f26'], htm: ['HTML', '#e34f26'], css: ['CSS', '#1572b6'], scss: ['SCSS', '#c6538c'],
  json: ['{ }', '#5b6472'], xml: ['XML', '#e37933'], yml: ['YML', '#cb171e'], yaml: ['YML', '#cb171e'], toml: ['TOML', '#9c4221'], md: ['MD', '#4b5563'],
  sh: ['SH', '#3f9b32'], bash: ['SH', '#3f9b32'], ps1: ['PS', '#2671be'], sql: ['SQL', '#d98a00'], go: ['GO', '#00a7d0'], rs: ['RS', '#dea584', '#1a1a1a'],
  c: ['C', '#5a6bb3'], h: ['H', '#5a6bb3'], cpp: ['C++', '#00599c'], cs: ['C#', '#68217a'], java: ['JAVA', '#d1623a'], kt: ['KT', '#7f52ff'],
  php: ['PHP', '#777bb4'], rb: ['RB', '#cc342d'], swift: ['SWIFT', '#f05138'], lua: ['LUA', '#000080'], r: ['R', '#276dc3'], vue: ['VUE', '#41b883', '#1a1a1a'],
};
const fileKinds = [
  [/\.pdf$/i, 'PDF', '#e5484d'], [/\.(?:docx?|odt|rtf)$/i, 'Document', '#3b82f6'], [/\.(?:xlsx?|csv|tsv|ods)$/i, 'Spreadsheet', '#22a06b'],
  [/\.(?:pptx?|odp)$/i, 'Presentation', '#f08a24'], [/\.(?:zip|rar|7z|tar|gz)$/i, 'Archive', '#c28a1a'], [/\.(?:txt|md|log)$/i, 'Text', '#3b82f6'],
  [/\.(?:mp3|wav|m4a|ogg|flac)$/i, 'Audio', '#8b5cf6'], [/\.(?:mp4|mov|webm|mkv|avi)$/i, 'Video', '#8b5cf6'],
];
const fileSizeText = (bytes) => (bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB');
function FileChip({ name, size }) {
  const t = useTheme();
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const badge = languageBadges[ext];
  const kind = fileKinds.find(([pattern]) => pattern.test(name));
  const color = badge?.[1] ?? kind?.[2] ?? '#6b7280';
  const label = badge ? 'Code' : kind?.[1] ?? (ext ? ext.toUpperCase().slice(0, 5) : 'File');
  return (
    <View style={[row, { gap: 10, paddingVertical: 2 }]}>
      <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <Label strong size={badge && badge[0].length > 3 ? 10 : 12} color={badge?.[2] ?? '#ffffff'} numberOfLines={1}>
          {badge ? badge[0] : (ext || 'FILE').toUpperCase().slice(0, 4)}
        </Label>
      </View>
      <View style={{ flexShrink: 1 }}>
        <Label strong size={14} numberOfLines={1}>
          {name}
        </Label>
        <Label muted size={12} numberOfLines={1}>
          {[label, Number.isFinite(size) ? fileSizeText(size) : ''].filter(Boolean).join(' · ')}
        </Label>
      </View>
    </View>
  );
}

export function Thread({ relay, multi, back, models, usage, notify }) {
  const { chat, act, quote, fetchPart } = relay;
  const insets = useSafeAreaInsets();
  const t = useTheme();
  // What the desktop shows next to the model: the reasoning level, and Fast / Ultracode when they are on.
  const modelOptions = Array.isArray(chat.options) ? chat.options : [];
  const reasoningOption = modelOptions.find((o) => o.key === 'reasoning');
  const effortLabel = reasoningOption ? (reasoningOption.choices?.find((c) => c.value === reasoningOption.value)?.label ?? reasoningOption.value) : '';
  // The same colour for each level as on the desktop: the more thinking, the hotter.
  const effortColors = { off: '#8b8b93', minimal: '#9aa8b5', low: '#4ade80', medium: '#60a5fa', high: '#fb923c', xhigh: '#ef4444', max: '#f5c542', ultra: '#8b5cf6', persistent: '#2dd4bf' };
  const effortColor = effortColors[reasoningOption?.value] ?? t.accent;
  const fastOn = modelOptions.some((o) => o.key === 'codex-fast' && o.value === true);
  const ultracodeOn = modelOptions.some((o) => o.key === 'claude-ultracode' && o.value === true);

  // Track which rows were already present on initial load so history never animates,
  // while newly sent / streaming messages glide in like Relay Desktop.
  const threadKey = multi.activeId + ':' + chat.session;
  const seenSession = useRef(threadKey);
  // Earlier turns loaded meanwhile stand before the others and are no new rows.
  const added = chat.added || 0;
  const rowCount = chat.rows.length - added;
  const baseCount = useRef(rowCount);
  if (seenSession.current !== threadKey) {
    seenSession.current = threadKey;
    baseCount.current = rowCount;
  } else if (rowCount < baseCount.current) {
    baseCount.current = rowCount;
  }

  // Track local model switches within the same session to show a desktop-style
  // "Model changed" divider even if the running desktop hasn't emitted handoff rows yet.
  const prevModelRef = useRef({
    session: chat.session,
    provider: chat.provider,
    model: chat.model,
    label: chat.label,
    logo: chat.logo,
    mono: chat.mono,
  });
  const [localHandoffs, setLocalHandoffs] = useState([]);
  useEffect(() => {
    const prev = prevModelRef.current;
    const cur = {
      session: chat.session,
      provider: chat.provider,
      model: chat.model,
      label: chat.label,
      logo: chat.logo,
      mono: chat.mono,
    };
    if (prev.session !== cur.session) {
      setLocalHandoffs([]);
    } else if (
      prev.model &&
      cur.model &&
      (prev.provider !== cur.provider || prev.model !== cur.model) &&
      chat.rows.length > 0 &&
      !chat.rows.some((r) => r.role === 'handoff')
    ) {
      setLocalHandoffs((h) => [
        ...h,
        {
          at: rowCount,
          row: {
            role: 'handoff',
            key: 'local-handoff-' + Date.now(),
            from: prev,
            to: cur,
          },
        },
      ]);
      notify?.('Switched to ' + (cur.label || cur.model), { model: cur });
    }
    prevModelRef.current = cur;
  }, [chat.session, chat.provider, chat.model, chat.label, chat.logo, chat.mono]);

  const rows = React.useMemo(() => {
    let base = chat.rows;
    // If an older desktop instance appends a live turn right after a stopped assistant row during resume,
    // replace the stopped row in place so there is no duplicate Working/Thinking widget.
    if (base.length >= 2) {
      const last = base[base.length - 1];
      const prev = base[base.length - 2];
      if (last?.role === 'assistant' && last.work?.start && prev?.role === 'assistant' && prev.work?.stopped && !prev.work?.start) {
        base = [...base.slice(0, -2), { ...last, key: prev.key || last.key, text: last.text || prev.text }];
      }
    }
    if (!localHandoffs.length || base.some((r) => r.role === 'handoff')) return base;
    const out = [];
    let hi = 0;
    for (let i = 0; i < base.length; i++) {
      while (hi < localHandoffs.length && localHandoffs[hi].at + added === i) {
        out.push(localHandoffs[hi++].row);
      }
      out.push(base[i]);
    }
    while (hi < localHandoffs.length) out.push(localHandoffs[hi++].row);
    return out;
  }, [chat.rows, added, localHandoffs]);

  // Limit banner: prefer desktop's explicit chat.limit, fallback to chat.quota.left <= 0.
  const [dismissedLimit, setDismissedLimit] = useState('');
  const rawLimit =
    chat.limit ||
    (Number.isFinite(chat.quota?.left) && chat.quota.left <= 0
      ? {
          key: (chat.provider || '') + ':' + (chat.quota.label || ''),
          kind: /week/i.test(chat.quota.label || '') ? 'weekly' : 'limit',
          title: /week/i.test(chat.quota.label || '') ? 'Weekly limit reached' : 'Limit reached',
          detail: chat.quota.label || '',
        }
      : null);
  const limitKey = rawLimit ? rawLimit.key || rawLimit.title + ':' + rawLimit.detail : '';
  const visibleLimit = rawLimit && dismissedLimit !== limitKey ? rawLimit : null;

  // Compacting banner above the composer when active turn is compacting.
  const lastRow = chat.rows[chat.rows.length - 1];
  const compactStart =
    lastRow?.work?.start && /^Compacting/i.test(lastRow.work.phase || '') ? lastRow.work.start : null;
  const [compactNow, setCompactNow] = useState(Date.now);
  useEffect(() => {
    if (!compactStart) return;
    const timer = setInterval(() => setCompactNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [compactStart]);
  const compactText = compactStart ? 'Compacting for ' + duration(compactNow - compactStart) : '';

  const list = useRef(null);
  const [focused, focus] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const draftState = useSyncExternalStore(relay.subscribeDraft, () => {
    const text = relay.getDraft();
    return text.trim() ? 'text' : text ? 'whitespace' : 'empty';
  });
  const inputRef = useRef(null);
  // Keep the native text buffer in charge while the keyboard is composing. Only a
  // session switch or an acknowledged send changes the field from outside.
  const initialDraft = React.useMemo(() => relay.getDraft(), [relay.getDraft]);
  const lastTyped = useRef(initialDraft);
  useLayoutEffect(() => { lastTyped.current = initialDraft; }, [relay.getDraft, initialDraft]);
  // Dictated text is added to what is in the field; the field is drawn again with the new text (it is not a controlled input).
  const [spoken, setSpoken] = useState(null);
  const spokenHere = spoken?.key === threadKey ? spoken : null;
  const addSpoken = useCallback((text) => {
    const current = relay.getDraft();
    const next = (current && !/\s$/.test(current) ? current + ' ' : current) + text;
    relay.setDraft(next);
    lastTyped.current = next;
    setSpoken((prev) => ({ key: threadKey, n: (prev?.n || 0) + 1, text: next }));
  }, [relay, threadKey]);
  // Android keeps a multiline field as tall as its last text after clear(), so a sent message left an empty, tall box with
  // the placeholder at the bottom. The field is drawn anew instead (and gets the keyboard back if it had it).
  const [cleared, setCleared] = useState(0);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (draftState !== 'empty' || relay.getDraft() || !lastTyped.current) return;
    lastTyped.current = '';
    refocus.current = Boolean(inputRef.current?.isFocused?.());
    inputRef.current?.clear();
    setCleared((n) => n + 1);
  }, [draftState, relay.getDraft]);
  useEffect(() => {
    if (!cleared || !refocus.current) return;
    refocus.current = false;
    const id = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [cleared]);
  // Coordinate-independent keyboard overlap compensation:
  // Works on both Android 15 edge-to-edge (no window resize) and adjustResize (window shrinks),
  // without measureInWindow/screenY status-bar mismatches.
  const [inset, setInset] = useState(0);
  const [kbOpen, setKbOpen] = useState(false);
  const [plusMenu, setPlusMenu] = useState(false);
  const plusAnim = useRef(new Animated.Value(0)).current;
  const openPlus = () => {
    setPlusMenu(true);
    plusAnim.setValue(0);
    if (t.motion) Animated.timing(plusAnim, { toValue: 1, duration: 260, easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: true }).start();
    else plusAnim.setValue(1);
  };
  const closePlus = (after) => {
    const done = () => { setPlusMenu(false); after?.(); };
    if (!t.motion) return done();
    Animated.timing(plusAnim, { toValue: 0, duration: 150, easing: Easing.bezier(0.65, 0, 0.35, 1), useNativeDriver: true }).start(done);
  };
  const kbHeight = useRef(0);
  const baseH = useRef(0);
  const curH = useRef(0);
  const lastW = useRef(0);
  const bottomInset = useRef(insets.bottom);
  bottomInset.current = insets.bottom;

  function syncInset() {
    const kb = kbHeight.current;
    if (!kb) return setInset(0);
    const shrunk = baseH.current && curH.current ? Math.max(0, baseH.current - curH.current) : 0;
    const needed = Math.max(0, kb - shrunk - bottomInset.current);
    setInset(needed);
  }

  useEffect(() => {
    syncInset();
  }, [insets.bottom]);

  function onRootLayout(e) {
    const { width: w, height: h } = e.nativeEvent.layout;
    curH.current = h;
    if (Math.abs(w - lastW.current) > 1) {
      lastW.current = w;
      baseH.current = h;
    } else if (!kbHeight.current || h > baseH.current) {
      baseH.current = Math.max(baseH.current, h);
    }
    syncInset();
  }

  useEffect(() => {
    const show = (event) => {
      if (t.motion && Platform.OS === 'ios' && event?.duration) Keyboard.scheduleLayoutAnimation(event);
      kbHeight.current = event?.endCoordinates?.height || 0;
      setKbOpen(kbHeight.current > 0);
      syncInset();
    };
    const hide = (event) => {
      if (t.motion && Platform.OS === 'ios' && event?.duration) Keyboard.scheduleLayoutAnimation(event);
      kbHeight.current = 0;
      setKbOpen(false);
      setInset(0);
    };
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const listeners = [Keyboard.addListener(showEvent, show), Keyboard.addListener(hideEvent, hide)];
    const m = Keyboard.metrics?.();
    if (m?.height) show({ endCoordinates: m });
    return () => {
      listeners.forEach((l) => l.remove());
    };
  }, [t.motion]);

  const hasText = draftState === 'text';
  const enabled = !relay.status && chat.model && (hasText || relay.files.length > 0) && !relay.pending;
  const resumable =
    !relay.status &&
    !chat.busy &&
    !relay.pending &&
    Boolean(chat.model) &&
    !hasText &&
    relay.files.length === 0 &&
    lastRow?.role === 'assistant' &&
    Boolean(lastRow.work?.stopped) &&
    !lastRow.work?.start;
  useEffect(() => setAtBottom(true), [chat.session, multi.activeId]);
  // A long chat opens with its latest turns, as on the computer; the ones before are shown on request. The computer sends a
  // part of the chat, and more of it when that is used up.
  const [turnsOpen, setTurnsOpen] = useState({ key: threadKey, count: TURNS });
  const turnsShown = turnsOpen.key === threadKey ? turnsOpen.count : TURNS;
  const { newestFirst, turnsHere } = React.useMemo(() => {
    const all = rows.toReversed();
    let turns = 0, cut = all.length;
    all.forEach((item, i) => { if (item.role === 'user' && ++turns === turnsShown) cut = i + 1; });
    return { newestFirst: turns > turnsShown ? all.slice(0, cut) : all, turnsHere: turns };
  }, [rows, turnsShown]);
  const hasEarlier = turnsHere > turnsShown || Boolean(chat.earlier);
  const loadEarlier = () => {
    const count = turnsShown + TURNS;
    setTurnsOpen({ key: threadKey, count });
    if (chat.earlier && turnsHere < count + TURNS) act({ type: 'earlier' });
  };
  // A finished reply gets a key of its own. It keeps the one it was written under, so the message on the screen stays the same
  // and does not come in a second time.
  const written = useRef({ turn: null, names: new Map() }).current;
  const writingNow = rows[rows.length - 1]?.work?.start && chat.turn ? chat.turn : null;
  if (written.turn && written.turn !== writingNow) {
    const finished = newestFirst.find((item) => item.role === 'assistant' && !item.work?.start);
    if (finished?.key && !written.names.has(finished.key)) written.names.set(finished.key, 'turn-' + written.turn);
  }
  written.turn = writingNow;
  const rowKey = (item, index) =>
    item.work?.start && !item.key && chat.turn ? 'turn-' + chat.turn : written.names.get(item.key) ?? String(item.key ?? (rows.length - 1 - index) + '-' + item.role);
  const renderMessage = useCallback(({ item, index }) => (
    <Message
      item={item}
      act={act}
      quote={quote}
      fetchPart={fetchPart}
      localImages={relay.localImages}
      notify={notify}
      live={rows.length - 1 - index - added >= baseCount.current}
      regenerate={index === 0 && !chat.busy && !chat.imageModel && item.role === 'assistant' && chat.context}
    />
  ), [act, quote, fetchPart, relay.localImages, notify, rows.length, added, chat.busy, chat.imageModel, chat.context]);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  useEffect(() => {
    setEditingTitle(false);
    setTitleDraft('');
  }, [chat.session]);
  const saveTitle = () => {
    const clean = titleDraft.trim().slice(0, 120);
    if (clean && clean !== (chat.title || '')) {
      act({ type: 'rename', target: chat.session, title: clean });
    }
    setEditingTitle(false);
  };

  const statusColor = !relay.status ? t.success : relay.status.startsWith('Disconnected') ? t.danger : '#e7a54a';
  const statusPulsing = Boolean(relay.status && !relay.status.startsWith('Disconnected')) || chat.busy;

  return (
    <View onLayout={onRootLayout} style={fill}>
      {/* Three bubbles: back on the left, the chat's name and connection dot in the middle, rename on the right. */}
      <View style={[row, { paddingHorizontal: 12, paddingVertical: 8, gap: 10 }]}>
        <Tap label="All chats" hitSlop={8} onPress={back}>
          <Glass radius={24} style={headerBubble}>
            <ChevronLeft color={t.text} size={24} />
          </Glass>
        </Tap>
        <View style={[fill, { alignItems: 'center' }]}>
          <Glass radius={24} style={{ height: 48, maxWidth: '100%', alignSelf: editingTitle ? 'stretch' : 'center', justifyContent: 'center', paddingHorizontal: 18 }}>
            {editingTitle ? (
              <TextInput
                autoFocus
                value={titleDraft}
                onChangeText={setTitleDraft}
                onSubmitEditing={saveTitle}
                onBlur={saveTitle}
                returnKeyType="done"
                maxLength={120}
                style={{ color: t.text, fontSize: 16, fontFamily: t.fonts ? 'InterSemi' : undefined, padding: 0, textAlign: 'center' }}
              />
            ) : (
              <View accessible accessibilityLabel={(chat.title || 'New session') + ', ' + (relay.status || 'Connected · ' + relay.transport)} style={{ alignItems: 'center' }}>
                <View style={[row, { gap: 8, maxWidth: '100%' }]}>
                  <PulseDot color={statusColor} active={statusPulsing} size={8} />
                  <Label numberOfLines={1} strong size={16} style={{ flexShrink: 1 }}>
                    {chat.title || 'New session'}
                  </Label>
                </View>
                {!!relay.status && (
                  <Label muted size={11} numberOfLines={1}>
                    {relay.status}
                  </Label>
                )}
              </View>
            )}
          </Glass>
        </View>
        <Tap
          label={editingTitle ? 'Save chat name' : 'Rename chat'}
          hitSlop={8}
          onPress={() => {
            if (editingTitle) return saveTitle();
            setTitleDraft(chat.title || '');
            setEditingTitle(true);
          }}
        >
          <Glass radius={24} style={headerBubble}>
            {editingTitle ? <Check size={20} color={t.accent} /> : <Pencil size={19} color={t.text} />}
          </Glass>
        </Tap>
      </View>
      <View style={fill}>
        <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <FlatList
            key={threadKey}
            ref={list}
            style={fill}
            inverted
            data={newestFirst}
            renderItem={renderMessage}
            ListFooterComponent={hasEarlier ? <EarlierTurns onPress={loadEarlier} /> : null}
            keyExtractor={rowKey}
            initialNumToRender={8}
            maxToRenderPerBatch={6}
            windowSize={7}
            removeClippedSubviews={false}
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 70 }}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={64}
            contentContainerStyle={{
              paddingHorizontal: 17,
              paddingTop: 16,
              paddingBottom: 20,
              gap: 23,
              flexGrow: 1,
              justifyContent: 'flex-end',
            }}
            onScroll={({ nativeEvent }) => setAtBottom(nativeEvent.contentOffset.y < 70)}
          />
          <ScrollLatestPill
            visible={!atBottom && rows.length > 0}
            busy={chat.busy}
            onPress={() => {
              setAtBottom(true);
              list.current?.scrollToOffset({ offset: 0, animated: t.motion });
            }}
          />
        </View>
        {plusMenu && <Pressable onPress={() => closePlus()} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />}
        <View style={{ flexShrink: 0, backgroundColor: t.bg, paddingHorizontal: 12, paddingTop: 8 }}>
          {!!chat.imageName && (
            <Label color={t.accent} size={13}>
              Image · {chat.imageName}
            </Label>
          )}
          <ApprovalCard approval={chat.approval} act={relay.act} />
          <QuestionCard question={chat.question} act={relay.act} />
          <Agents key={chat.session} agents={chat.agents} act={relay.act} />
          {!!relay.reply && (
            <Enter axis="y" distance={6} duration={200}>
              <Tap onPress={() => relay.quote(null)} style={[row, { padding: 10 }]}>
                <Reply size={16} color={t.accent} />
                <Label style={fill} numberOfLines={1}>
                  {relay.reply.text}
                </Label>
                <X color={t.muted} size={14} />
              </Tap>
            </Enter>
          )}
          <LimitPopover open={limitsOpen} onClose={() => setLimitsOpen(false)} relay={relay} onAll={usage} />
          {visibleLimit ? (
            <LimitBanner
              limit={visibleLimit}
              onSwitch={models}
              onLimits={() => usage('limits')}
              onAutoResume={() => {
                act({ type: 'autoResume' });
                notify?.(visibleLimit.autoResume ? 'Auto-resume cancelled' : 'Auto-resume armed');
              }}
              onDismiss={() => setDismissedLimit(limitKey)}
            />
          ) : compactText ? (
            <CompactBanner text={compactText} />
          ) : null}
          {plusMenu && (
            <Animated.View
              style={{
                alignSelf: 'flex-start',
                marginBottom: 8,
                width: 232,
                borderRadius: 16,
                backgroundColor: t.composer + 'e6',
                borderWidth: 1,
                borderColor: t.border,
                boxShadow: t.glass ? '0px 6px 16px #00000030' : undefined,
                transformOrigin: 'bottom left',
                opacity: plusAnim,
                transform: [
                  { translateY: plusAnim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
                  { scale: plusAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) },
                ],
              }}
            >
              <View style={{ borderRadius: 15, overflow: 'hidden', paddingVertical: 4 }}>
                {t.glass && (
                  <LinearGradient pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 25 }} colors={['#ffffff19', '#ffffff00']} />
                )}
                {[['photo', 'Photo', ImageIcon], ['file', 'File', FileText]].map(([kind, name, Icon], index) => (
                  <React.Fragment key={kind}>
                    {index > 0 && <View style={{ height: 1, marginHorizontal: 12, backgroundColor: t.line }} />}
                    <Tap label={name} onPress={() => closePlus(() => relay.attach(kind))} style={[row, { height: 44, paddingHorizontal: 14, gap: 12 }]}>
                      <Icon color={t.text} size={19} strokeWidth={1.8} />
                      <Label size={15.5}>{name}</Label>
                    </Tap>
                  </React.Fragment>
                ))}
                {/* The workspace and the usage limits live here: there is no status row under the message box. */}
                <View style={{ height: 1, marginHorizontal: 12, backgroundColor: t.line }} />
                <Tap label="Workspace" onPress={() => closePlus(() => { setFoldersOpen(true); relay.act({ type: 'folders' }); })} style={[row, { height: 44, paddingHorizontal: 14, gap: 12 }]}>
                  <Folder color={t.text} size={19} strokeWidth={1.8} />
                  <Label size={15.5} numberOfLines={1} style={{ flexShrink: 1 }}>{relay.folders?.find((f) => f.selected)?.name || chat.project || 'Workspace'}</Label>
                </Tap>
                <View style={{ height: 1, marginHorizontal: 12, backgroundColor: t.line }} />
                <Tap label="Usage limits" onPress={() => closePlus(() => { relay.act({ type: 'usage' }); setLimitsOpen(true); })} style={[row, { height: 44, paddingHorizontal: 14, gap: 12 }]}>
                  <Gauge color={t.text} size={19} strokeWidth={1.8} />
                  <Label size={15.5}>Usage limits</Label>
                </Tap>
              </View>
            </Animated.View>
          )}
          <View
            style={{
              borderRadius: 26,
              backgroundColor: t.composer,
              borderWidth: 1,
              borderColor: focused ? t.focus : t.border,
              boxShadow: t.glass ? (focused ? '0px 6px 16px #00000030' : '0px 4px 12px #00000020') : undefined,
            }}
          >
            <View style={{ borderRadius: 25, overflow: 'hidden' }}>
              {t.glass && (
                <LinearGradient
                  pointerEvents="none"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 28 }}
                  colors={[focused ? '#ffffff24' : '#ffffff19', '#ffffff00']}
                />
              )}
              <AttachmentTray relay={relay} />
                <TextInput
                  key={(spokenHere ? threadKey + ':' + spokenHere.n : threadKey) + '#' + cleared}
                  ref={inputRef}
                  underlineColorAndroid="transparent"
                  cursorColor={t.text}
                  selectionColor={t.accent + '55'}
                  multiline
                  maxLength={4000}
                  defaultValue={spokenHere ? spokenHere.text : cleared ? relay.getDraft() : initialDraft}
                  onChangeText={(text) => {
                    lastTyped.current = text;
                    relay.setDraft(text);
                  }}
                  editable={!relay.pending}
                  onFocus={() => focus(true)}
                  onBlur={() => {
                    focus(false);
                    setTimeout(() => {
                      if (Keyboard.isVisible && !Keyboard.isVisible()) {
                        kbHeight.current = 0;
                        setKbOpen(false);
                        setInset(0);
                      }
                    }, 120);
                  }}
                  placeholder="Ask anything…"
                  placeholderTextColor={t.muted}
                  textAlignVertical="top"
                  style={{
                    paddingHorizontal: 18,
                    paddingTop: 15,
                    paddingBottom: 9,
                    minHeight: 48,
                    maxHeight: 154,
                    color: t.text,
                    fontFamily: t.fonts ? 'Inter' : undefined,
                    fontSize: 18,
                    lineHeight: 24,
                  }}
                />
              <View style={[row, { paddingHorizontal: 9, paddingBottom: 9, gap: 8 }]}>
                <Tap
                  label="Attach files"
                  hitSlop={5}
                  onPress={() => {
                    if (relay.pending) return;
                    if (plusMenu) return closePlus();
                    openPlus();
                  }}
                  style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.line, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Plus color={t.text} size={23} />
                </Tap>
                <Tap
                  label={'Choose model · ' + [chat.label || 'Models', effortLabel && effortLabel !== 'off' ? effortLabel : '', fastOn ? 'Fast' : '', ultracodeOn ? 'Ultracode' : ''].filter(Boolean).join(' ')}
                  onPress={() => {
                    if (!relay.pending) models();
                  }}
                  style={[row, { flexShrink: 1, height: 40, borderRadius: 20, backgroundColor: t.line, paddingLeft: 11, paddingRight: 12, gap: 7 }]}
                >
                  <Mark item={chat} size={21} />
                  <Label size={14.5} numberOfLines={1} style={{ flexShrink: 1 }}>{shortModelName(chat.label || 'Models')}</Label>
                  <ChevronDown size={15} color={t.muted} />
                </Tap>
                <View style={{ flex: 1 }} />
                <DictateButton t={t} relay={relay} onText={addSpoken} disabled={!!relay.status || relay.pending} />
                <PopScale trigger={chat.busy && !enabled ? 'busy' : resumable ? 'resume' : 'send'}>
                  <Tap
                    label={chat.busy && !enabled ? 'Stop' : resumable ? 'Continue' : 'Send'}
                    haptic="medium"
                    disabled={!!relay.status || (!chat.busy && !enabled && !resumable && !relay.pending)}
                    onPress={() => {
                      if (relay.pending) return;
                      if (chat.busy && !enabled) return relay.act({ type: 'stop', turn: chat.turn });
                      if (chat.busy) return relay.submit();
                      list.current?.scrollToOffset({ offset: 0, animated: t.motion });
                      if (resumable) return relay.act({ type: 'resume' });
                      relay.submit();
                    }}
                    style={{
                      backgroundColor: chat.busy && !enabled ? t.danger : enabled || resumable || relay.pending ? t.sendBg : t.disabled,
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {chat.busy && !enabled ? (
                      <Square size={15} fill="#ffffff" color="#ffffff" />
                    ) : resumable ? (
                      <Play size={18} fill={t.sendInk} color={t.sendInk} style={{ marginLeft: 2 }} />
                    ) : (
                      <ArrowUp color={enabled || relay.pending ? t.sendInk : t.disabledInk} size={22} strokeWidth={2.5} />
                    )}
                  </Tap>
                </PopScale>
              </View>
            </View>
          </View>
          <WorkspaceSheet open={foldersOpen} onClose={() => setFoldersOpen(false)} relay={relay} />
          <View style={{ height: inset > 0 ? inset + 8 : 8 }} />
        </View>
      </View>
    </View>
  );
}
