import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import AlertCircle from 'lucide-react-native/icons/circle-alert';
import ArrowDown from 'lucide-react-native/icons/arrow-down';
import ArrowLeftRight from 'lucide-react-native/icons/arrow-left-right';
import CheckCircle from 'lucide-react-native/icons/circle-check';
import CircleStop from 'lucide-react-native/icons/circle-stop';
import FoldVertical from 'lucide-react-native/icons/fold-vertical';
import Gauge from 'lucide-react-native/icons/gauge';
import Hourglass from 'lucide-react-native/icons/hourglass';
import Info from 'lucide-react-native/icons/info';
import PlayCircle from 'lucide-react-native/icons/circle-play';
import X from 'lucide-react-native/icons/x';
import { Dots, Enter, Label, Mark, SpinnerRing, Tap, fill, row, shortModelName, useTheme } from './ui';

const SETTLE = Easing.bezier(0.16, 1, 0.3, 1);

function ToastItem({ item, dismiss }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(t.motion ? 0 : 1)).current;
  const closing = useRef(false);
  useEffect(() => {
    if (!t.motion) return;
    const run = Animated.timing(anim, {
      toValue: 1,
      duration: 360,
      easing: SETTLE,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [t.motion]);
  function close() {
    if (closing.current) return;
    closing.current = true;
    if (!t.motion) return dismiss(item.id);
    Animated.timing(anim, {
      toValue: 0,
      duration: 240,
      easing: Easing.bezier(0.65, 0, 0.35, 1),
      useNativeDriver: true,
    }).start(() => dismiss(item.id));
  }
  useEffect(() => {
    const ms = item.duration ?? (item.kind === 'error' ? 8500 : 4200);
    const timer = setTimeout(close, ms);
    return () => clearTimeout(timer);
  }, [item.id, item.text]);
  const isError = item.kind === 'error';
  return (
    <Animated.View
      style={{
        opacity: anim,
        transform: [
          { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-22, 0] }) },
          { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
        ],
      }}
    >
      <View
        style={[
          row,
          {
            alignItems: 'center',
            gap: 10,
            paddingVertical: 11,
            paddingLeft: 13,
            paddingRight: 9,
            borderRadius: 14,
            backgroundColor: t.card + 'f4',
            borderWidth: 1,
            borderColor: isError ? t.danger + '66' : t.line,
            boxShadow: '0px 10px 28px #00000055',
          },
        ]}
      >
        {isError ? (
          <AlertCircle size={18} color={t.danger} />
        ) : item.model ? (
          <Mark item={item.model} size={17} />
        ) : (
          <Info size={18} color={t.accent} />
        )}
        <View style={fill}>
          <Label size={13.5} style={{ lineHeight: 19 }}>
            {item.text}
          </Label>
        </View>
        <Tap label="Dismiss notification" hitSlop={8} onPress={close} style={{ padding: 3 }}>
          <X size={16} color={t.muted} />
        </Tap>
      </View>
    </Animated.View>
  );
}

export function ToastHost({ items, dismiss }) {
  if (!items.length) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: 10,
        left: 12,
        right: 12,
        gap: 8,
        zIndex: 100,
      }}
    >
      {items.map((item) => (
        <ToastItem key={item.id} item={item} dismiss={dismiss} />
      ))}
    </View>
  );
}

export function LimitBanner({ limit, onSwitch, onLimits, onAutoResume, onDismiss }) {
  const t = useTheme();
  if (!limit) return null;
  const weekly = limit.kind === 'weekly';
  const tone = weekly ? '#e86f6b' : '#e0a84b';
  const armed = !!limit.autoResume;
  return (
    <Enter
      axis="y"
      distance={10}
      duration={260}
      style={{
        marginBottom: -12,
        borderTopLeftRadius: 15,
        borderTopRightRadius: 15,
        borderWidth: 1,
        borderBottomWidth: 0,
        borderColor: tone + '52',
        backgroundColor: t.card,
        overflow: 'hidden',
      }}
    >
      <LinearGradient
        pointerEvents="none"
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        colors={[tone + '24', tone + '08', 'transparent']}
        style={{
          paddingTop: 9,
          paddingBottom: 20,
          paddingHorizontal: 11,
          gap: 8,
        }}
      >
        <View style={[row, { gap: 9 }]}>
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 7,
              backgroundColor: tone + '26',
              borderWidth: 1,
              borderColor: tone + '48',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Hourglass size={13} color={tone} />
          </View>
          <View style={[fill, { gap: 1 }]}>
            <Label strong size={12.5} numberOfLines={1}>
              {limit.title || (weekly ? 'Weekly limit reached' : 'Limit reached')}
            </Label>
            {!!limit.detail && (
              <Label muted size={11.5} numberOfLines={1}>
                {limit.detail}
              </Label>
            )}
          </View>
          <Tap label="Dismiss limit notification" hitSlop={8} onPress={onDismiss} style={{ padding: 3 }}>
            <X size={15} color={t.muted} />
          </Tap>
        </View>
        <View style={[row, { gap: 6, flexWrap: 'wrap' }]}>
          <Tap
            label="Switch model"
            onPress={onSwitch}
            style={[
              row,
              {
                gap: 5,
                height: 26,
                paddingHorizontal: 10,
                borderRadius: 999,
                backgroundColor: tone + '28',
                borderWidth: 1,
                borderColor: tone + '56',
              },
            ]}
          >
            <ArrowLeftRight size={12} color={t.light ? tone : '#fff'} />
            <Label strong size={11.5} color={t.light ? tone : '#fff'}>
              Switch model
            </Label>
          </Tap>
          <Tap
            label="Limits"
            onPress={onLimits}
            style={[
              row,
              {
                gap: 5,
                height: 26,
                paddingHorizontal: 10,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.line,
                backgroundColor: t.bg + '80',
              },
            ]}
          >
            <Gauge size={12} color={t.muted} />
            <Label size={11.5} muted>
              Limits
            </Label>
          </Tap>
          {!!limit.hasAutoResume && (
            <Tap
              label="Auto-resume"
              onPress={onAutoResume}
              style={[
                row,
                {
                  gap: 5,
                  height: 26,
                  paddingHorizontal: 10,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: armed ? '#52c98566' : t.line,
                  backgroundColor: armed ? '#52c98528' : t.bg + '80',
                },
              ]}
            >
              {armed ? (
                <CheckCircle size={12} color="#52c985" />
              ) : (
                <PlayCircle size={12} color={t.muted} />
              )}
              <Label size={11.5} color={armed ? '#72d69a' : t.muted}>
                {armed ? 'Auto-resume on' : 'Auto-resume'}
              </Label>
            </Tap>
          )}
        </View>
      </LinearGradient>
    </Enter>
  );
}

export function CompactBanner({ text }) {
  const t = useTheme();
  if (!text) return null;
  return (
    <Enter
      axis="y"
      distance={8}
      duration={240}
      style={[
        row,
        {
          gap: 8,
          marginBottom: -12,
          paddingTop: 8,
          paddingBottom: 19,
          paddingHorizontal: 13,
          borderTopLeftRadius: 15,
          borderTopRightRadius: 15,
          borderWidth: 1,
          borderBottomWidth: 0,
          borderColor: t.line,
          backgroundColor: t.card,
        },
      ]}
    >
      <SpinnerRing size={14} />
      <Label strong size={12.5} numberOfLines={1} style={fill}>
        {text}
      </Label>
    </Enter>
  );
}

export function HandoffDivider({ item }) {
  const t = useTheme();
  const isCompact = item.role === 'compact';
  return (
    <Enter axis="y" distance={6} duration={300} style={[row, { gap: 10, marginVertical: 4 }]}>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
      <View style={[row, { gap: 6, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'center' }]}>
        {isCompact ? (
          <>
            <FoldVertical size={13} color={t.muted} />
            <Label strong size={12}>
              Context compacted
            </Label>
            {!!item.note && (
              <Label muted size={12} numberOfLines={1}>
                {item.note}
              </Label>
            )}
          </>
        ) : (
          <>
            <ArrowLeftRight size={13} color={t.muted} />
            <Label strong size={12}>
              Model changed
            </Label>
            {!!item.from && (
              <View style={[row, { gap: 4 }]}>
                <Mark item={item.from} size={13} />
                <Label muted size={12} numberOfLines={1}>
                  {shortModelName(item.from.label || item.from.model)}
                </Label>
              </View>
            )}
            <Label muted size={12}>
              →
            </Label>
            {!!item.to && (
              <View style={[row, { gap: 4 }]}>
                <Mark item={item.to} size={13} />
                <Label color={t.accent} size={12} numberOfLines={1}>
                  {shortModelName(item.to.label || item.to.model)}
                </Label>
              </View>
            )}
          </>
        )}
      </View>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
    </Enter>
  );
}

export function InterruptedDivider({ reason = 'Stopped by user' }) {
  const t = useTheme();
  return (
    <Enter axis="y" distance={6} duration={280} style={[row, { gap: 10, marginTop: 8, marginBottom: 2 }]}>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
      <View style={[row, { gap: 6, flexShrink: 1 }]}>
        <CircleStop size={14} color={t.muted} />
        <Label strong size={12.5}>
          Run interrupted
        </Label>
        <Label muted size={12.5}>
          · {reason}
        </Label>
      </View>
      <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
    </Enter>
  );
}

export function ScrollLatestPill({ visible, busy, onPress }) {
  const t = useTheme();
  if (!visible) return null;
  return (
    <Enter
      axis="y"
      distance={10}
      duration={220}
      scale={0.94}
      style={{
        position: 'absolute',
        bottom: 12,
        alignSelf: 'center',
        zIndex: 20,
      }}
    >
      <Tap
        label="Jump to latest"
        onPress={onPress}
        style={[
          row,
          {
            gap: 6,
            paddingHorizontal: 12,
            height: 32,
            borderRadius: 999,
            backgroundColor: t.card + 'ee',
            borderWidth: 1,
            borderColor: t.line,
            boxShadow: '0px 6px 18px #00000044',
          },
        ]}
      >
        {busy && <Dots phase="chat" size={4} color={t.accent} />}
        <ArrowDown size={15} color={t.text} />
      </Tap>
    </Enter>
  );
}
