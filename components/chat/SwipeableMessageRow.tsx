import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useThemeColors } from '../../hooks/useThemeColors';

const TRIGGER_PX = 56;
const MAX_PULL_PX = 96;
const ACTIVATE_PX = 12;
const FAIL_Y_PX = 28;
const EDGE_PX = 20;
const NEVER_PX = 100000;
const SPRING = { damping: 18, stiffness: 260, mass: 0.8 };

export type MessageRowAction = { name: string; label: string };

export type SwipeableMessageRowProps = {
  children: React.ReactNode;
  enabled: boolean;
  canReply: boolean;
  canForward: boolean;
  selectionMode: boolean;
  selected: boolean;
  highlighted: boolean;
  screenReader: boolean;
  accessibilityLabel: string;
  accessibilityActions: MessageRowAction[];
  onReply: () => void;
  onForward: () => void;
  onLongPress: () => void;
  onToggleSelect: () => void;
  onAccessibilityAction: (name: string) => void;
};

function haptic(style: Haptics.ImpactFeedbackStyle) {
  Haptics.impactAsync(style).catch(() => {});
}

export default function SwipeableMessageRow(props: SwipeableMessageRowProps) {
  const { children, enabled, canReply, canForward, selectionMode, selected, highlighted, screenReader } = props;
  const colors = useThemeColors();

  // Gestures stay stable across renders and read the latest callbacks here.
  const latest = useRef(props);
  latest.current = props;

  const translateX = useSharedValue(0);
  const armed = useSharedValue(false);
  const glow = useSharedValue(0);

  useEffect(() => {
    glow.value = withTiming(highlighted ? 1 : 0, { duration: highlighted ? 150 : 500 });
  }, [highlighted, glow]);

  const onArm = useCallback(() => haptic(Haptics.ImpactFeedbackStyle.Light), []);
  const onSwipe = useCallback((direction: number) => {
    if (direction > 0) latest.current.onReply();
    else latest.current.onForward();
  }, []);
  const onHold = useCallback(() => {
    haptic(Haptics.ImpactFeedbackStyle.Medium);
    latest.current.onLongPress();
  }, []);

  const interactive = enabled && !selectionMode;
  const swipeEnabled = interactive && (canReply || canForward);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(swipeEnabled)
      .maxPointers(1)
      // Rows span the screen width, so trimming both sides leaves the edges to system back gestures.
      .hitSlop({ left: -EDGE_PX, right: -EDGE_PX })
      .activeOffsetX([canForward ? -ACTIVATE_PX : -NEVER_PX, canReply ? ACTIVATE_PX : NEVER_PX])
      .failOffsetY([-FAIL_Y_PX, FAIL_Y_PX])
      .cancelsTouchesInView(true)
      .onStart(() => {
        armed.value = false;
      })
      .onUpdate((e) => {
        let dx = e.translationX;
        if ((dx > 0 && !canReply) || (dx < 0 && !canForward)) dx = 0;
        const distance = Math.abs(dx);
        const pulled = distance <= TRIGGER_PX ? distance : Math.min(MAX_PULL_PX, TRIGGER_PX + (distance - TRIGGER_PX) * 0.3);
        translateX.value = dx < 0 ? -pulled : pulled;
        const past = distance >= TRIGGER_PX;
        if (past !== armed.value) {
          armed.value = past;
          if (past) runOnJS(onArm)();
        }
      })
      .onEnd((e) => {
        const dx = e.translationX;
        const triggered = armed.value || Math.abs(dx) >= TRIGGER_PX;
        if (!triggered) return;
        if (dx > 0 && canReply) runOnJS(onSwipe)(1);
        else if (dx < 0 && canForward) runOnJS(onSwipe)(-1);
      })
      .onFinalize(() => {
        armed.value = false;
        if (translateX.value !== 0) translateX.value = withSpring(0, SPRING);
      });

    const hold = Gesture.LongPress()
      .enabled(interactive)
      .minDuration(400)
      .maxDistance(12)
      .onStart(() => {
        runOnJS(onHold)();
      });

    return Gesture.Race(pan, hold);
  }, [swipeEnabled, interactive, canReply, canForward, armed, translateX, onArm, onSwipe, onHold]);

  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.value }] }));
  const replyIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [10, TRIGGER_PX], [0, 1], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(translateX.value, [10, TRIGGER_PX], [0.5, 1], Extrapolation.CLAMP) }],
  }));
  const forwardIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(-translateX.value, [10, TRIGGER_PX], [0, 1], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(-translateX.value, [10, TRIGGER_PX], [0.5, 1], Extrapolation.CLAMP) }],
  }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));

  const tint = colors.isDark ? 'rgba(59,130,246,0.28)' : 'rgba(37,99,235,0.14)';
  const iconBg = colors.isDark ? '#3a3a3a' : '#E5E7EB';
  const selecting = enabled && selectionMode;

  const a11yProps =
    enabled && screenReader
      ? {
          accessible: true,
          accessibilityLabel: props.accessibilityLabel,
          accessibilityRole: selecting ? ('checkbox' as const) : undefined,
          accessibilityState: selecting ? { checked: selected } : undefined,
          accessibilityActions: selecting
            ? [{ name: 'activate', label: selected ? 'Deselect' : 'Select' }]
            : [{ name: 'longpress', label: 'Show actions' }, ...props.accessibilityActions],
          onAccessibilityAction: (e: AccessibilityActionEvent) => {
            const name = e.nativeEvent.actionName;
            if (name === 'activate') latest.current.onToggleSelect();
            else if (name === 'longpress') latest.current.onLongPress();
            else latest.current.onAccessibilityAction(name);
          },
        }
      : {};

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.row} collapsable={false} {...a11yProps}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tint }, glowStyle]} />
        {selecting && selected ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} /> : null}
        {swipeEnabled && canReply ? (
          <Animated.View pointerEvents="none" style={[styles.iconSlot, styles.left, replyIconStyle]}>
            <View style={[styles.icon, { backgroundColor: iconBg }]}>
              <Ionicons name="arrow-undo" size={16} color={colors.text} />
            </View>
          </Animated.View>
        ) : null}
        {swipeEnabled && canForward ? (
          <Animated.View pointerEvents="none" style={[styles.iconSlot, styles.right, forwardIconStyle]}>
            <View style={[styles.icon, { backgroundColor: iconBg }]}>
              <Ionicons name="arrow-redo" size={16} color={colors.text} />
            </View>
          </Animated.View>
        ) : null}
        <View style={styles.line}>
          {selecting ? (
            <View style={styles.check}>
              <Ionicons
                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={selected ? colors.tint : colors.textSecondary}
              />
            </View>
          ) : null}
          <Animated.View
            style={[styles.content, contentStyle]}
            pointerEvents={selectionMode ? 'none' : 'auto'}
          >
            {children}
          </Animated.View>
        </View>
        {selecting ? (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => latest.current.onToggleSelect()}
            accessible={false}
            importantForAccessibility="no"
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}

/** Gestures need their own root when the chat is hosted inside a native modal. */
export function MessageListGestureRoot({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  if (!enabled) return <>{children}</>;
  return <GestureHandlerRootView style={styles.root}>{children}</GestureHandlerRootView>;
}

export function OlderMessagesHeader({ visible, loading, onPress }: { visible: boolean; loading: boolean; onPress: () => void }) {
  const colors = useThemeColors();
  if (!visible && !loading) return null;
  return (
    <View style={styles.older}>
      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} accessibilityLabel="Loading earlier messages" />
      ) : (
        <TouchableOpacity onPress={onPress} hitSlop={8} accessibilityRole="button">
          <Text style={{ color: colors.tint, fontSize: 13, fontWeight: '500' }}>Load earlier messages</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  older: { height: 40, alignItems: 'center', justifyContent: 'center' },
  row: { width: '100%', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center' },
  content: { flex: 1, minWidth: 0 },
  check: { paddingLeft: 12 },
  iconSlot: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  left: { left: 16 },
  right: { right: 16 },
  icon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
