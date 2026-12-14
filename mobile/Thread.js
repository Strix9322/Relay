import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  Keyboard,
  LayoutAnimation,
  Platform,
  ScrollView,
  TextInput,
  View,
  useWindowDimensions,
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
import Terminal from 'lucide-react-native/icons/terminal';
import X from 'lucide-react-native/icons/x';
import { ComposerInfo, LimitPopover } from './ComposerInfo';
import { AttachmentTray, FileCard, ImageGallery, UserImages } from './Files';
import { mathMarkup } from './math';
import { MathAnswer } from './MathAnswer';
import { CompactBanner, HandoffDivider, InterruptedDivider, LimitBanner, ScrollLatestPill } from './Notices';
import {
  AnimatedChevron,
  BlockFade,
  Dots,
  Enter,
  Fold,
  Label,
  Mark,
  MessageEnter,
  PopScale,
  PulseBrain,
  PulseDot,
  SpinnerRing,
  Tap,
  fill,
  haptic,
  row,
  shortModelName,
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

function workMode(work, hasText) {
  if (work?.mode === 'thinking' || work?.mode === 'tools' || work?.mode === 'writing') return work.mode;
  const p = work?.phase || '';
  if (hasText || /writing/i.test(p)) return 'writing';
  if (/think|reason|compact/i.test(p) || (!work?.count && !/run|search|read|edit|fetch|command|tool|browse/i.test(p))) {
    return 'thinking';
  }
  return 'tools';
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

function Work({ work, stats, hasText, live, tasks, children }) {
  const t = useTheme();
  const [expanded, toggle] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!work.start) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [work.start]);
  const active = !!work.start;
  const phase = work.phase || 'Thinking…';
  const dotPhase = workMode(work, hasText);
  const title = active
    ? /^Compacting/.test(phase)
      ? 'Compacting'
      : 'Working'
    : work.stopped
      ? 'Stopped'
      : 'Worked';
  const stepCount = work.count || 0;
  const stepsLabel = stepCount ? `·  ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}` : '';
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
  if (active) {
    const isUsingTool = /^Using\s+/i.test(phase);
    const PhaseIcon = isUsingTool ? matchToolStep(phase)?.Icon || Terminal : null;
    return (
      <View style={{ gap: 10 }}>
        <View style={[row, { borderBottomColor: t.line, borderBottomWidth: 1, paddingBottom: 8 }]}>
          <Dots phase={dotPhase} />
          <Label muted size={13} style={fill}>
            {title} for {duration(now - work.start)}
          </Label>
        </View>
        <TaskList tasks={tasks} active />
        {children}
        <Tap
          label="Activity"
          accessibilityState={{ expanded }}
          onPress={() => toggle(!expanded)}
          style={[row, { gap: 8 }]}
        >
          {PhaseIcon ? <PhaseIcon size={16} color={t.accent} /> : <PulseBrain active size={17} />}
          <Label size={14} numberOfLines={1} style={{ flexShrink: 1 }}>
            {phase}
          </Label>
          {!!stepsLabel && (
            <Label muted size={13}>
              {stepsLabel}
            </Label>
          )}
          <View style={fill} />
          <AnimatedChevron open={expanded} size={15} />
        </Tap>
        {activityFold}
        {(work.imageProgress || []).map((item) => (
          <ImageProgressCard key={item.id} item={item} />
        ))}
      </View>
    );
  }
  return (
    <View style={{ gap: 9 }}>
      {stepCount > 0 || !!work.detail || !!work.thinking ? (
        <Tap
          label="Activity"
          accessibilityState={{ expanded }}
          onPress={() => toggle(!expanded)}
          style={[row, { borderBottomColor: t.line, borderBottomWidth: 1, paddingBottom: 8 }]}
        >
          <Label muted size={13} style={fill}>
            {title} for {duration(work.duration)}
            {stepsLabel ? '  ' + stepsLabel : ''}
          </Label>
          <AnimatedChevron open={expanded} size={16} />
        </Tap>
      ) : (
        <View style={[row, { borderBottomColor: t.line, borderBottomWidth: 1, paddingBottom: 8 }]}>
          <Label muted size={13} style={fill}>
            {title} for {duration(work.duration)}
          </Label>
        </View>
      )}
      {activityFold}
      {children}
    </View>
  );
}

const Answer = memo(function Answer({ text, live }) {
  const t = useTheme();
  const math = mathMarkup(text);
  if (math) return <MathAnswer html={math} />;
  const inline = (tokens, fallback, depth = 0) =>
    !tokens?.length || depth > 6
      ? fallback
      : tokens.map((part, i) => {
          const value = inline(part.tokens, part.text || part.raw, depth + 1);
          if (part.type === 'br') return '\n';
          if (part.type === 'image') return null;
          if (part.type === 'text' || part.type === 'escape') return value;
          if (part.type === 'codespan')
            return (
              <Label key={i} size={14} style={{ backgroundColor: t.bubble, fontFamily: 'monospace' }}>
                {value}
              </Label>
            );
          return (
            <Label
              key={i}
              size={15}
              strong={part.type === 'strong'}
              color={part.type === 'link' ? t.accent : t.text}
              style={{ fontStyle: part.type === 'em' ? 'italic' : 'normal' }}
            >
              {value}
            </Label>
          );
        });
  let blocks;
  try {
    blocks = marked.lexer(text);
  } catch {
    blocks = [{ text }];
  }
  const rendered = blocks
    .map((part, i) => {
      if (part.type === 'space') return null;
      if (part.type === 'paragraph' && part.tokens?.length && part.tokens.every((tk) => tk.type === 'image' || (tk.type === 'text' && !tk.text?.trim()))) {
        return null;
      }
      if (part.type === 'code')
        return (
          <BlockFade key={i} live={live}>
            <Label
              selectable
              size={13}
              style={{
                fontFamily: 'monospace',
                padding: 13,
                backgroundColor: t.card,
                borderRadius: 12,
                lineHeight: 20,
              }}
            >
              {part.text}
            </Label>
          </BlockFade>
        );
      if (part.type === 'hr')
        return <View key={i} style={{ height: 1, backgroundColor: t.line, marginVertical: 4 }} />;
      if (part.type === 'blockquote')
        return (
          <BlockFade key={i} live={live}>
            <View style={{ borderLeftWidth: 3, borderLeftColor: t.line, paddingLeft: 12, paddingVertical: 2 }}>
              <Label selectable muted size={14.5} style={{ lineHeight: 20 }}>
                {inline(part.tokens, part.text || part.raw)}
              </Label>
            </View>
          </BlockFade>
        );
      if (part.type === 'table') {
        const headers = part.header || [];
        const body = part.rows || [];
        const aligns = part.align || [];
        const colWidths = headers.map((h, ci) => {
          let maxLen = String(h?.text || '').length;
          for (const r of body) {
            const len = String(r[ci]?.text || '').length;
            if (len > maxLen) maxLen = len;
          }
          return Math.max(68, Math.min(200, maxLen * 8 + 20));
        });
        const gridColor = t.light ? t.line : '#454545';
        return (
          <BlockFade key={i} live={live}>
            <ScrollView
              horizontal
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
                        {inline(cell.tokens, cell.text)}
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
                            {cell ? inline(cell.tokens, cell.text) : ''}
                          </Label>
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </ScrollView>
          </BlockFade>
        );
      }
      if (part.type === 'list')
        return (
          <BlockFade key={i} live={live} style={{ gap: 2 }}>
            {part.items.map((item, k) => (
              <Label key={k} selectable size={15} style={{ lineHeight: 20.5 }}>
                {part.ordered ? Number(part.start) + k + '.  ' : '•   '}
                {inline(item.tokens, item.text)}
              </Label>
            ))}
          </BlockFade>
        );
      return (
        <BlockFade key={i} live={live}>
          <Label
            selectable
            size={part.type === 'heading' ? 18 : 15}
            strong={part.type === 'heading'}
            style={{ lineHeight: part.type === 'heading' ? 23 : 20.5 }}
          >
            {inline(part.tokens, part.text || part.raw)}
          </Label>
        </BlockFade>
      );
    })
    .filter(Boolean);
  if (!rendered.length) return null;
  return <View style={{ gap: 5 }}>{rendered}</View>;
});

const Message = memo(function Message({ item, act, quote, fetchPart, localImages, regenerate, live, notify }) {
  const t = useTheme();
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
      <MessageEnter role="user" live={live} style={{ alignSelf: 'flex-end', maxWidth: '88%', alignItems: 'flex-end', gap: 6 }}>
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
  const others = (item.cards || []).filter((c) => !c.image);
  const bodyEl = (
    <>
      {activeWork && item.text.length > 1500 ? (
        <Label selectable size={15} style={{ lineHeight: 20.5 }}>
          {item.text}
        </Label>
      ) : (
        !!item.text && <Answer text={item.text} live={live} />
      )}
      {imgs.length > 0 && <ImageGallery cards={imgs} fetchPart={fetchPart} />}
      {others.map((card) => (
        <FileCard key={card.id} card={card} fetchPart={fetchPart} />
      ))}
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

const MessageList = memo(function MessageList({
  rows,
  chat,
  settings,
  act,
  quote,
  fetchPart,
  localImages,
  notify,
  baseCount,
}) {
  if (rows.length === 0) {
    return (
      <Enter axis="y" distance={10} duration={420} style={[fill, { alignItems: 'center', justifyContent: 'center', gap: 12 }]}>
        <View style={[row, { gap: 12, justifyContent: 'center', paddingHorizontal: 16 }]}>
          <Mark item={chat} size={30} />
          <Label strong size={25} style={{ textAlign: 'center', flexShrink: 1 }}>
            {greetingLine(chat, settings)}
          </Label>
        </View>
      </Enter>
    );
  }
  return rows.map((item, index) => (
    <Message
      key={item.key || index + '-' + item.role}
      item={item}
      act={act}
      quote={quote}
      fetchPart={fetchPart}
      localImages={localImages}
      notify={notify}
      live={index >= baseCount}
      regenerate={
        index === rows.length - 1 && !chat.busy && !chat.imageModel && item.role === 'assistant' && chat.context
      }
    />
  ));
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

export function Thread({ relay, back, models, usage, notify }) {
  const { chat, act, quote, fetchPart } = relay;
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const modelName = shortModelName((chat.imageName || chat.label || '').replace(/\s*\(.*?\)$/, ''));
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
  const seenSession = useRef(chat.session);
  const baseCount = useRef(chat.rows.length);
  if (seenSession.current !== chat.session) {
    seenSession.current = chat.session;
    baseCount.current = chat.rows.length;
  } else if (chat.rows.length < baseCount.current) {
    baseCount.current = chat.rows.length;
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
          at: chat.rows.length,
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
      while (hi < localHandoffs.length && localHandoffs[hi].at === i) {
        out.push(localHandoffs[hi++].row);
      }
      out.push(base[i]);
    }
    while (hi < localHandoffs.length) out.push(localHandoffs[hi++].row);
    return out;
  }, [chat.rows, localHandoffs]);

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
  const follow = useRef(true);
  const dragging = useRef(false);
  const smooth = useRef(false);
  const [focused, focus] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [multilineInput, setMultilineInput] = useState(false);
  const roomChars = Math.max(12, Math.floor((width - 210) / 8.5));
  const shortModel = multilineInput || relay.draft.length >= roomChars || relay.draft.includes('\n');
  const [labelW, setLabelW] = useState(0);
  const modelOpen = useRef(new Animated.Value(shortModel ? 0 : 1)).current;
  const modelFade = useRef(new Animated.Value(shortModel ? 0 : 1)).current;
  useEffect(() => {
    const dur = t.motion ? 360 : 0;
    const fadeDur = t.motion ? 200 : 0;
    const run = Animated.parallel([
      Animated.timing(modelOpen, {
        toValue: shortModel ? 0 : 1,
        duration: dur,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: false,
      }),
      Animated.timing(modelFade, {
        toValue: shortModel ? 0 : 1,
        duration: fadeDur,
        easing: Easing.out(Easing.ease),
        useNativeDriver: false,
      }),
    ]);
    run.start();
    return () => run.stop();
  }, [shortModel, t.motion]);
  useEffect(() => {
    setLabelW(0);
  }, [modelName, width]);
  useEffect(() => {
    if (!relay.draft) setMultilineInput(false);
  }, [relay.draft]);

  // Coordinate-independent keyboard overlap compensation:
  // Works on both Android 15 edge-to-edge (no window resize) and adjustResize (window shrinks),
  // without measureInWindow/screenY status-bar mismatches.
  const [inset, setInset] = useState(0);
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
    let hideTimer = null;
    const show = (e) => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      const h = e?.endCoordinates?.height || 0;
      kbHeight.current = h;
      syncInset();
      if (follow.current) {
        requestAnimationFrame(() => list.current?.scrollToEnd({ animated: t.motion }));
      }
    };
    const hide = () => {
      kbHeight.current = 0;
      setInset(0);
      if (follow.current) {
        requestAnimationFrame(() => list.current?.scrollToEnd({ animated: t.motion }));
        hideTimer = setTimeout(() => {
          if (follow.current) list.current?.scrollToEnd({ animated: t.motion });
        }, 90);
      }
    };
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const listeners = [Keyboard.addListener(showEvent, show), Keyboard.addListener(hideEvent, hide)];
    const m = Keyboard.metrics?.();
    if (m?.height) show({ endCoordinates: m });
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      listeners.forEach((l) => l.remove());
    };
  }, [t.motion]);

  const enabled = !relay.status && chat.model && (relay.draft.trim() || relay.files.length > 0) && !relay.pending;
  const resumable =
    !relay.status &&
    !chat.busy &&
    !relay.pending &&
    Boolean(chat.model) &&
    !relay.draft.trim() &&
    relay.files.length === 0 &&
    lastRow?.role === 'assistant' &&
    Boolean(lastRow.work?.stopped) &&
    !lastRow.work?.start;
  useEffect(() => {
    follow.current = true;
    dragging.current = false;
    setAtBottom(true);
  }, [chat.session]);

  const prevRowCount = useRef(rows.length);
  useEffect(() => {
    const grew = rows.length > prevRowCount.current;
    prevRowCount.current = rows.length;
    if (!grew) return;
    const newest = rows[rows.length - 1];
    if (follow.current || newest?.role === 'user') {
      follow.current = true;
      setAtBottom(true);
      const go = () => list.current?.scrollToEnd({ animated: t.motion });
      requestAnimationFrame(go);
      const timer = setTimeout(go, 140);
      return () => clearTimeout(timer);
    }
  }, [rows.length, t.motion]);

  function bottom() {
    if (!follow.current) return;
    const animated = smooth.current && t.motion;
    smooth.current = false;
    list.current?.scrollToEnd({ animated });
  }

  function updateBottom(e) {
    const near = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 70;
    setAtBottom(near);
    return near;
  }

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
      <View style={[row, { paddingHorizontal: 16, height: 68, borderBottomWidth: 0.6, borderColor: t.line }]}>
        <Tap label="All chats" hitSlop={12} onPress={back}>
          <ChevronLeft color={t.text} size={24} />
        </Tap>
        <View style={[fill, { gap: 2, paddingBottom: 3 }]}>
          {editingTitle ? (
            <View style={[row, { gap: 6 }]}>
              <TextInput
                autoFocus
                value={titleDraft}
                onChangeText={setTitleDraft}
                onSubmitEditing={saveTitle}
                onBlur={saveTitle}
                returnKeyType="done"
                maxLength={120}
                style={{
                  flex: 1,
                  color: t.text,
                  fontSize: 18,
                  fontFamily: t.fonts ? 'DMSemi' : undefined,
                  paddingVertical: 2,
                  paddingHorizontal: 8,
                  borderRadius: 8,
                  backgroundColor: t.card,
                  borderWidth: 0.8,
                  borderColor: t.accent,
                }}
              />
              <Tap label="Save chat name" hitSlop={8} onPress={saveTitle}>
                <Check size={18} color={t.accent} />
              </Tap>
            </View>
          ) : (
            <View style={[row, { gap: 6 }]}>
              <Label numberOfLines={1} strong size={21} style={{ flexShrink: 1 }}>
                {chat.title || 'New session'}
              </Label>
              <Tap
                label="Rename chat"
                hitSlop={8}
                onPress={() => {
                  setTitleDraft(chat.title || '');
                  setEditingTitle(true);
                }}
                style={{ padding: 4 }}
              >
                <Pencil size={15} color={t.muted} />
              </Tap>
            </View>
          )}
          <View style={[row, { gap: 6 }]}>
            <PulseDot color={statusColor} active={statusPulsing} size={6} />
            <Label muted size={12} numberOfLines={1}>
              {relay.status || 'Connected · ' + relay.transport}
            </Label>
          </View>
        </View>
      </View>
      <View style={fill}>
        <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <ScrollView
            key={chat.session}
            ref={list}
            style={fill}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={64}
            contentContainerStyle={{
              paddingHorizontal: 17,
              paddingTop: 20,
              paddingBottom: 16,
              gap: 23,
              flexGrow: 1,
            }}
            onScrollBeginDrag={() => {
              dragging.current = true;
              follow.current = false;
            }}
            onScroll={({ nativeEvent: e }) => {
              const near = updateBottom(e);
              if (dragging.current) follow.current = near;
            }}
            onScrollEndDrag={({ nativeEvent: e }) => {
              follow.current = updateBottom(e);
              dragging.current = false;
            }}
            onMomentumScrollEnd={({ nativeEvent: e }) => {
              const near = updateBottom(e);
              if (!follow.current) follow.current = near;
            }}
            onContentSizeChange={bottom}
            onLayout={bottom}
          >
            <MessageList
              rows={rows}
              chat={chat}
              settings={relay.settings}
              act={act}
              quote={quote}
              fetchPart={fetchPart}
              localImages={relay.localImages}
              notify={notify}
              baseCount={baseCount.current}
            />
          </ScrollView>
          <ScrollLatestPill
            visible={!atBottom && rows.length > 0}
            busy={chat.busy}
            onPress={() => {
              follow.current = true;
              setAtBottom(true);
              list.current?.scrollToEnd({ animated: t.motion });
            }}
          />
        </View>
        <View style={{ flexShrink: 0, backgroundColor: t.bg, paddingHorizontal: 12, paddingTop: 8 }}>
          {!!chat.imageName && (
            <Label color={t.accent} size={13}>
              Image · {chat.imageName}
            </Label>
          )}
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
          <View
            style={{
              borderRadius: 16,
              backgroundColor: t.composer,
              borderWidth: 1,
              borderColor: focused ? t.focus : t.border,
              boxShadow: t.glass ? (focused ? '0px 6px 16px #00000030' : '0px 4px 12px #00000020') : undefined,
            }}
          >
            <View style={{ borderRadius: 15, overflow: 'hidden' }}>
              {t.glass && (
                <LinearGradient
                  pointerEvents="none"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 25 }}
                  colors={[focused ? '#ffffff24' : '#ffffff19', '#ffffff00']}
                />
              )}
              <AttachmentTray relay={relay} />
              <View style={[row, { alignItems: 'flex-end', paddingVertical: 6, paddingHorizontal: 8, gap: 4 }]}>
                <Tap
                  label="Attach files"
                  hitSlop={5}
                  onPress={() => {
                    if (!relay.pending) relay.attach();
                  }}
                  style={{ width: 32, height: 34, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Plus color={t.text} size={22} />
                </Tap>
                <TextInput
                  underlineColorAndroid="transparent"
                  cursorColor={t.text}
                  selectionColor={t.accent + '55'}
                  multiline
                  maxLength={4000}
                  value={relay.draft}
                  onChangeText={relay.setDraft}
                  onContentSizeChange={(e) => {
                    const h = e?.nativeEvent?.contentSize?.height || 0;
                    // Once the text needs a second line the model stays folded until the box is emptied: folding it widens the box,
                    // and without this the text fit again, the model came back, the text wrapped again, and the bar jumped up and down.
                    if (h > 36) setMultilineInput(true);
                  }}
                  editable={!relay.pending}
                  onFocus={() => focus(true)}
                  onBlur={() => {
                    focus(false);
                    setTimeout(() => {
                      if (Keyboard.isVisible && !Keyboard.isVisible()) {
                        kbHeight.current = 0;
                        setInset(0);
                      }
                    }, 120);
                  }}
                  placeholder="Ask anything…"
                  placeholderTextColor={t.muted}
                  style={{
                    flex: 1,
                    paddingHorizontal: 3,
                    paddingTop: 6,
                    paddingBottom: 6,
                    minHeight: 34,
                    maxHeight: 140,
                    color: t.text,
                    fontFamily: t.fonts ? 'DM' : undefined,
                    fontSize: 16,
                    lineHeight: 22,
                  }}
                />
                <Tap
                  label={'Choose model · ' + (chat.label || 'Models')}
                  onPress={() => {
                    if (!relay.pending) models();
                  }}
                  style={[
                    row,
                    {
                      paddingHorizontal: 5,
                      height: 34,
                      gap: 0,
                    },
                  ]}
                >
                  <Mark item={chat} size={18} />
                  {width >= 350 && (
                    <Animated.View
                      style={{
                        overflow: 'hidden',
                        flexDirection: 'row',
                        alignItems: 'center',
                        opacity: modelFade,
                        marginLeft: modelOpen.interpolate({ inputRange: [0, 1], outputRange: [0, 5] }),
                        maxWidth: labelW
                          ? modelOpen.interpolate({ inputRange: [0, 1], outputRange: [0, labelW] })
                          : shortModel
                            ? 0
                            : width * 0.5,
                      }}
                    >
                      <View
                        onLayout={(e) => {
                          const w = Math.ceil(Math.min(e.nativeEvent.layout.width, width * 0.5));
                          if (w > 0 && w > labelW) setLabelW(w);
                        }}
                        style={[row, { gap: 4 }]}
                      >
                        <Label size={13} numberOfLines={1} style={{ maxWidth: width * 0.28 }}>
                          {modelName}
                        </Label>
                        {!!effortLabel && effortLabel !== 'off' && (
                          <Label size={13} strong color={effortColor} numberOfLines={1}>
                            {effortLabel}
                          </Label>
                        )}
                        {fastOn && (
                          <Label size={13} strong color="#58aaff" numberOfLines={1}>
                            · Fast
                          </Label>
                        )}
                        {ultracodeOn && (
                          <Label size={13} strong color="#8b5cf6" numberOfLines={1}>
                            · Ultracode
                          </Label>
                        )}
                      </View>
                    </Animated.View>
                  )}
                  <View style={{ marginLeft: 3 }}>
                    <ChevronDown size={13} color={t.muted} />
                  </View>
                </Tap>
                <PopScale trigger={chat.busy ? 'busy' : resumable ? 'resume' : enabled ? 'ready' : 'idle'}>
                  <Tap
                    label={chat.busy ? 'Stop' : resumable ? 'Continue' : 'Send'}
                    haptic="medium"
                    disabled={!!relay.status || (!chat.busy && !enabled && !resumable && !relay.pending)}
                    onPress={() => {
                      if (relay.pending) return;
                      if (chat.busy) return relay.act({ type: 'stop', turn: chat.turn });
                      follow.current = true;
                      dragging.current = false;
                      smooth.current = true;
                      list.current?.scrollToEnd({ animated: t.motion });
                      if (resumable) return relay.act({ type: 'resume' });
                      relay.submit();
                    }}
                    style={{
                      backgroundColor: chat.busy ? t.danger : enabled || resumable || relay.pending ? t.sendBg : t.disabled,
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {chat.busy ? (
                      <Square size={14} fill="#ffffff" color="#ffffff" />
                    ) : resumable ? (
                      <Play size={16} fill={t.sendInk} color={t.sendInk} style={{ marginLeft: 2 }} />
                    ) : (
                      <ArrowUp color={enabled || relay.pending ? t.sendInk : t.disabledInk} size={20} strokeWidth={2.5} />
                    )}
                  </Tap>
                </PopScale>
              </View>
            </View>
          </View>
          <ComposerInfo relay={relay} usage={usage} models={models} onToggleLimits={() => setLimitsOpen((v) => !v)} />
          {inset > 0 && <View style={{ height: inset }} />}
        </View>
      </View>
    </View>
  );
}
