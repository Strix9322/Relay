import React, { createContext, useContext, useEffect, useRef } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { LinearGradient } from 'expo-linear-gradient';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Cpu from 'lucide-react-native/icons/cpu';
import marks from './marks';

export const Theme = createContext(null);
export const useTheme = () => useContext(Theme);
export const row = { flexDirection: 'row', alignItems: 'center', gap: 10 };
export const fill = { flex: 1 };
export function shortModelName(label) {
  const text = String(label ?? '').replace(/^(?:OpenAI|Google|Anthropic)\s+/i, '');
  // The family name stays when only a number would be left ("GPT-6").
  const stripped = text.replace(/^(?:GPT|Gemini|DeepSeek|Claude|Muse)[\s-]+(?!\d+(?:\.\d+)?$)(?=\S)/i, '');
  return (stripped === text ? text : stripped.replace(/([\d.])-(?=[A-Za-z])/g, '$1 ')).trim();
}
export function Label({ size = 15, strong, muted, color, style, ...props }) {
  const t = useTheme();
  return (
    <Text
      {...props}
      style={[
        {
          color: color || (muted ? t.muted : t.text),
          fontSize: size,
          fontFamily: t.fonts ? (strong ? 'InterSemi' : 'Inter') : undefined,
          fontWeight: !t.fonts && strong ? '600' : undefined,
        },
        style,
      ]}
    />
  );
}
export function haptic(kind = 'light') {
  if (!kind) return;
  try {
    if (kind === 'selection') void Haptics.selectionAsync();
    else if (kind === 'medium') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    else if (kind === 'heavy') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    else if (kind === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else if (kind === 'warning') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    else if (kind === 'error') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    else void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    /* ignore on unsupported platforms */
  }
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// What a finger gets back: the thing gives way a little and springs back.
export function usePress(to = 0.95) {
  const t = useTheme();
  const value = useRef(new Animated.Value(0)).current;
  const run = (toValue) => {
    if (!t?.motion) return value.setValue(toValue);
    Animated.spring(value, { toValue, stiffness: toValue ? 600 : 320, damping: toValue ? 40 : 18, mass: 0.6, useNativeDriver: true }).start();
  };
  return {
    scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, t?.motion ? to : 1] }),
    opacity: value.interpolate({ inputRange: [0, 1], outputRange: [1, 0.66], extrapolate: 'clamp' }),
    pressIn: () => run(1),
    pressOut: () => run(0),
  };
}

export function Tap({ onPress, onPressIn, onPressOut, label, style, disabled, haptic: hapticKind = 'light', children, ...props }) {
  const press = usePress();
  const flat = StyleSheet.flatten(style) || {};
  return (
    <AnimatedPressable
      {...props}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPressIn={(e) => { press.pressIn(); onPressIn?.(e); }}
      onPressOut={(e) => { press.pressOut(); onPressOut?.(e); }}
      onPress={(e) => {
        if (hapticKind) haptic(hapticKind);
        onPress?.(e);
      }}
      style={[flat, { opacity: disabled ? 0.4 : press.opacity, transform: [...(Array.isArray(flat.transform) ? flat.transform : []), { scale: press.scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}
const LIQUID_GLASS = isLiquidGlassAvailable();

export const Mark = React.memo(function Mark({ item, size = 22 }) {
  const t = useTheme();
  const src = marks[item?.logo];
  return src ? (
    <Image
      source={src}
      resizeMode="contain"
      style={{ width: size, height: size, tintColor: item.mono ? t.text : undefined }}
    />
  ) : (
    <Cpu size={size} color={t.muted} strokeWidth={1.6} />
  );
});
export function Glass({ children, solid, style, radius = 20 }) {
  const t = useTheme();
  const native = t.glass && solid && LIQUID_GLASS;
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: !solid && t.glass ? (t.light ? '#ffffffd0' : '#ffffff27') : t.line,
          backgroundColor: solid?t.composer:t.glass ? t.card + '97' : t.card,
        },
        style,
      ]}
    >
      {native ? (
        <GlassView
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          colorScheme={t.light ? 'light' : 'dark'}
          tintColor={t.composer + '61'}
        />
      ) : null}
      {t.glass && (
        <LinearGradient
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.35, y: 1 }}
          colors={solid?[t.text+'0a',t.card+'00',t.card+'25']:[t.light ? '#ffffffb0' : '#ffffff21', t.card + '76', t.card + 'b8']}
        />
      )}
      {children}
    </View>
  );
}
const SETTLE = Easing.bezier(0.16, 1, 0.3, 1);
const SPRING = Easing.bezier(0.22, 1.18, 0.42, 1);

export function Enter({ children, axis = 'x', distance = 24, duration = 245, delay = 0, scale, style }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(t.motion ? 0 : 1)).current;
  useEffect(() => {
    const run = Animated.timing(anim, {
      toValue: 1,
      duration: t.motion ? duration : 0,
      delay: t.motion ? delay : 0,
      easing: SETTLE,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [t.motion]);
  const transform = [
    {
      [axis === 'x' ? 'translateX' : 'translateY']: anim.interpolate({
        inputRange: [0, 1],
        outputRange: [distance, 0],
      }),
    },
  ];
  if (scale != null) {
    transform.push({
      scale: anim.interpolate({ inputRange: [0, 1], outputRange: [scale, 1] }),
    });
  }
  return (
    <Animated.View style={[style, { opacity: anim, transform }]}>
      {children}
    </Animated.View>
  );
}

export function MessageEnter({ children, role, live, style }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(live && t.motion ? 0 : 1)).current;
  const didRun = useRef(!(live && t.motion));
  useEffect(() => {
    if (didRun.current) return;
    didRun.current = true;
    const run = Animated.timing(anim, {
      toValue: 1,
      duration: 420,
      easing: SPRING,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, []);
  if (!live && didRun.current) return <View style={style}>{children}</View>;
  const side = role === 'user' ? 6 : -6;
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: anim.interpolate({ inputRange: [0, 0.55, 1], outputRange: [0, 1, 1] }),
          transform: [
            { translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [side, 0] }) },
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
            { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function BlockFade({ children, live, style }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(live && t.motion ? 0 : 1)).current;
  const didRun = useRef(!(live && t.motion));
  useEffect(() => {
    if (didRun.current) return;
    didRun.current = true;
    const run = Animated.timing(anim, {
      toValue: 1,
      duration: 340,
      easing: SETTLE,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, []);
  if (!live && didRun.current) return style ? <View style={style}>{children}</View> : children;
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: anim,
          transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const ORBIT_STEPS = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
function orbitTables(offset) {
  const tx = [];
  const sc = [];
  const op = [];
  for (const s of ORBIT_STEPS) {
    const a = (s + offset) * Math.PI * 2;
    tx.push(Math.cos(a) * 9);
    const depth = (Math.sin(a) + 1) / 2; // 0 = back, 1 = front
    sc.push(0.72 + depth * 0.38);
    op.push(0.4 + depth * 0.6);
  }
  return { tx, sc, op };
}
const ORBIT = [0, 1 / 3, 2 / 3].map(orbitTables);

export function Dots({ phase = 'thinking', color, size = 6 }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(0)).current;
  const dur = phase === 'thinking' ? 1650 : phase === 'tools' ? 1050 : phase === 'writing' ? 900 : 1100;
  useEffect(() => {
    if (!t.motion) return;
    anim.setValue(0);
    const run = Animated.loop(
      Animated.timing(anim, {
        toValue: 1,
        duration: dur,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    run.start();
    return () => run.stop();
  }, [t.motion, dur]);
  const fillCol = color || t.text;
  if (phase === 'thinking') {
    return (
      <View style={{ width: 28, height: 16, alignItems: 'center', justifyContent: 'center' }}>
        {[0, 1, 2].map((i) => (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: fillCol,
              opacity: t.motion ? anim.interpolate({ inputRange: ORBIT_STEPS, outputRange: ORBIT[i].op }) : 0.85,
              transform: t.motion
                ? [
                    { translateX: anim.interpolate({ inputRange: ORBIT_STEPS, outputRange: ORBIT[i].tx }) },
                    { scale: anim.interpolate({ inputRange: ORBIT_STEPS, outputRange: ORBIT[i].sc }) },
                  ]
                : [{ translateX: (i - 1) * 9 }],
            }}
          />
        ))}
      </View>
    );
  }
  return (
    <View style={[row, { gap: size <= 4 ? 3 : 4, height: 16 }]}>
      {[0, 1, 2].map((i) => {
        const shift = i * 0.16;
        const t1 = 0.08 + shift;
        const t2 = 0.28 + shift;
        const t3 = 0.48 + shift;
        const lift = phase === 'tools' ? -4.5 : phase === 'writing' ? -2.5 : -3;
        const rest = phase === 'tools' ? 1.5 : 0.5;
        return (
          <Animated.View
            key={i}
            style={{
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: fillCol,
              opacity: t.motion
                ? anim.interpolate({
                    inputRange: [0, t1, t2, t3, 1],
                    outputRange: [0.42, 0.42, 1, 0.42, 0.42],
                  })
                : 0.8,
              transform: t.motion
                ? [
                    {
                      translateY: anim.interpolate({
                        inputRange: [0, t1, t2, t3, 1],
                        outputRange: [rest, rest, lift, rest, rest],
                      }),
                    },
                    {
                      scaleY:
                        phase === 'tools'
                          ? anim.interpolate({
                              inputRange: [0, t1, t2, t3, 1],
                              outputRange: [0.85, 0.85, 1.08, 0.85, 0.85],
                            })
                          : 1,
                    },
                  ]
                : [],
            }}
          />
        );
      })}
    </View>
  );
}

// A line of text with a light that passes over it, letter by letter (the quiet "Thinking" and "Writing" under a reply).
const SHINE = 46; // longer texts (a path, a command) stay still and are cut at the edge
export function Shine({ text, size = 13.5 }) {
  const t = useTheme();
  const pass = useRef(new Animated.Value(0)).current;
  const still = !t.motion || text.length > SHINE;
  useEffect(() => {
    if (still) return;
    const run = Animated.loop(Animated.timing(pass, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: true, isInteraction: false }));
    run.start();
    return () => run.stop();
  }, [still]);
  if (still) return <Label muted size={size} numberOfLines={1}>{text}</Label>;
  const letters = [...text];
  return (
    <View style={{ flexDirection: 'row' }} importantForAccessibility="no-hide-descendants">
      {letters.map((letter, i) => {
        const at = 0.1 + 0.7 * (i / Math.max(8, letters.length));
        return (
          <Animated.Text
            key={i}
            style={{
              color: t.text,
              fontSize: size,
              fontFamily: t.fonts ? 'Inter' : undefined,
              opacity: pass.interpolate({ inputRange: [0, at - 0.09, at, at + 0.15, 1], outputRange: [0.55, 0.55, 1, 0.55, 0.55] }),
            }}
          >
            {letter === ' ' ? '\u00a0' : letter}
          </Animated.Text>
        );
      })}
    </View>
  );
}

export function AnimatedChevron({ open, size = 16, color, right }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    const run = Animated.timing(anim, {
      toValue: open ? 1 : 0,
      duration: t.motion ? 180 : 0,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [open, t.motion]);
  const Icon = right ? ChevronRight : ChevronDown;
  return (
    <Animated.View
      style={{
        transform: [
          {
            rotate: anim.interpolate({
              inputRange: [0, 1],
              outputRange: ['0deg', right ? '90deg' : '180deg'],
            }),
          },
        ],
      }}
    >
      <Icon size={size} color={color || t.muted} />
    </Animated.View>
  );
}

export function PulseDot({ color, active, size = 6 }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active || !t.motion) {
      anim.stopAnimation();
      anim.setValue(0);
      return;
    }
    const run = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, {
          toValue: 1,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(anim, {
          toValue: 0,
          duration: 650,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
          isInteraction: false,
        }),
      ]),
    );
    run.start();
    return () => run.stop();
  }, [active, t.motion]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }),
        transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.82] }) }],
      }}
    />
  );
}

export function SpinnerRing({ size = 14, color }) {
  const t = useTheme();
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!t.motion) return;
    const run = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    run.start();
    return () => run.stop();
  }, [t.motion]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        borderColor: t.line,
        borderTopColor: color || t.accent,
        transform: [
          {
            rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
          },
        ],
      }}
    />
  );
}

export function PopScale({ trigger, children, style }) {
  const t = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!t.motion) return;
    scale.setValue(0.76);
    const run = Animated.spring(scale, {
      toValue: 1,
      friction: 5,
      tension: 180,
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [trigger, t.motion]);
  return <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>;
}

const FOLD_CURVE = Easing.bezier(0.22, 1, 0.36, 1);

export function Fold({ open, children, style }) {
  const t = useTheme();
  const [mounted, setMounted] = React.useState(open);
  const [measured, setMeasured] = React.useState(0);
  const [settling, setSettling] = React.useState(false);
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (!t.motion) {
        progress.setValue(1);
        setSettling(false);
        return;
      }
      setSettling(true);
      const run = Animated.timing(progress, {
        toValue: 1,
        duration: 300,
        easing: FOLD_CURVE,
        useNativeDriver: false,
      });
      run.start(({ finished }) => {
        if (finished) setSettling(false);
      });
      return () => run.stop();
    } else if (mounted) {
      if (!t.motion) {
        progress.setValue(0);
        setSettling(false);
        setMounted(false);
        return;
      }
      setSettling(true);
      const run = Animated.timing(progress, {
        toValue: 0,
        duration: 240,
        easing: FOLD_CURVE,
        useNativeDriver: false,
      });
      run.start(({ finished }) => {
        if (finished) {
          setSettling(false);
          setMounted(false);
        }
      });
      return () => run.stop();
    }
  }, [open, t.motion]);

  if (!mounted) return null;
  const animatedHeight =
    measured > 0 && (settling || !open)
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [0, measured] })
      : undefined;

  return (
    <Animated.View
      style={{
        overflow: settling || !open ? 'hidden' : 'visible',
        height: animatedHeight,
        opacity: progress,
      }}
    >
      <View
        onLayout={(e) => {
          if (settling) return;
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0 && h !== measured) setMeasured(h);
        }}
        style={style}
      >
        {children}
      </View>
    </Animated.View>
  );
}
