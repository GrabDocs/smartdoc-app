import { Ionicons } from '@expo/vector-icons';
import { usePathname } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../hooks/useThemeColors';
import { truncateAppHeaderTitle } from '../utils/chatTitleDisplay';
import {
  persistentBottomNavInset,
  shouldShowPersistentBottomNav,
} from '../utils/persistentBottomNavInset';
import AppHeaderTitle from './AppHeaderTitle';

const MINIMIZED_PEEK = 68;
const SPRING = { damping: 24, stiffness: 320 };
/** Extra tap padding around header icon buttons (close / minimize / expand). */
const HEADER_ACTION_HIT_SLOP = { top: 14, bottom: 14, left: 14, right: 14 };

export interface MinimizableBottomSheetHeaderProps {
  minimized: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onClose: () => void;
}

export interface MinimizableBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Fraction of screen height when expanded. Ignored if sheetHeight is set. With fitContent, this is the max height. */
  heightRatio?: number;
  /** Explicit sheet height in px. Ignored when fitContent is set. */
  sheetHeight?: number;
  /** Hug the options instead of filling heightRatio, so the panel sits on the nav bar. */
  fitContent?: boolean;
  expandNonce?: number;
  minimizable?: boolean;
  minimizedPeek?: number;
  paddingBottom?: number;
  showHandle?: boolean;
  /** When false, only the drag handle is shown (content supplies its own header). */
  showHeader?: boolean;
  title?: string;
  subtitle?: string;
  minimizedSubtitle?: string;
  headerRight?: React.ReactNode | ((ctx: MinimizableBottomSheetHeaderProps) => React.ReactNode);
  renderHeader?: (ctx: MinimizableBottomSheetHeaderProps) => React.ReactNode;
  sheetStyle?: ViewStyle;
  onMinimizedChange?: (minimized: boolean) => void;
  /** Renders above sheet content (same Modal — use instead of nesting another Modal on iOS). */
  overlay?: React.ReactNode;
}

export default function MinimizableBottomSheet({
  visible,
  onClose,
  children,
  heightRatio = 0.55,
  sheetHeight: sheetHeightProp,
  fitContent = false,
  expandNonce = 0,
  minimizable = true,
  minimizedPeek = MINIMIZED_PEEK,
  paddingBottom: paddingBottomProp,
  showHandle = true,
  showHeader = true,
  title,
  subtitle,
  minimizedSubtitle = 'Swipe up to continue',
  headerRight,
  renderHeader,
  sheetStyle,
  onMinimizedChange,
  overlay,
}: MinimizableBottomSheetProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { height: windowHeight } = useWindowDimensions();
  const [minimized, setMinimized] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState(0);

  // On main tabs the persistent tab bar overlays the screen. Sheets inside those
  // screens clear that bar so the minimized peek stays tappable.
  const maxSheetHeight = sheetHeightProp ?? Math.round(windowHeight * heightRatio);
  const defaultBottomPad = shouldShowPersistentBottomNav(pathname)
    ? persistentBottomNavInset(insets.bottom)
    : insets.bottom;
  const paddingBottom = paddingBottomProp ?? defaultBottomPad;
  // measuredHeight is chrome + options, before the sheet's bottom padding.
  const fittedHeight =
    measuredHeight > 0 ? Math.min(maxSheetHeight, measuredHeight + paddingBottom) : 0;
  const sheetHeight = fitContent
    ? fittedHeight > 0
      ? fittedHeight
      : maxSheetHeight
    : maxSheetHeight;
  // Subtract paddingBottom so the minimized peek (header strip) sits above the tab / home
  // indicator, not hidden beneath it on edge-to-edge Android.
  const minimizedOffset = Math.max(0, sheetHeight - minimizedPeek - paddingBottom);

  const sheetTranslateY = useSharedValue(0);
  const dragStartY = useSharedValue(0);
  const minimizedOffsetSv = useSharedValue(0);

  useEffect(() => {
    minimizedOffsetSv.value = minimizedOffset;
  }, [minimizedOffset, minimizedOffsetSv]);

  const applyMinimizedState = useCallback(
    (next: boolean) => {
      setMinimized(next);
      onMinimizedChange?.(next);
      if (next) Keyboard.dismiss();
    },
    [onMinimizedChange]
  );

  useEffect(() => {
    if (!visible) {
      setMinimized(false);
      sheetTranslateY.value = 0;
      return;
    }
    // Always open fully — sync translateY first so a prior minimize cannot flash on reopen.
    setMinimized(false);
    onMinimizedChange?.(false);
    sheetTranslateY.value = 0;
    sheetTranslateY.value = withSpring(0, SPRING);
  }, [visible, expandNonce, onMinimizedChange, sheetTranslateY]);

  const expandSheet = useCallback(() => {
    setMinimized(false);
    onMinimizedChange?.(false);
    sheetTranslateY.value = withSpring(0, SPRING);
  }, [onMinimizedChange, sheetTranslateY]);

  const minimizeSheet = useCallback(() => {
    if (!minimizable) {
      onClose();
      return;
    }
    Keyboard.dismiss();
    setMinimized(true);
    onMinimizedChange?.(true);
    sheetTranslateY.value = withSpring(minimizedOffset, SPRING);
  }, [minimizable, minimizedOffset, onClose, onMinimizedChange, sheetTranslateY]);

  const handleClose = useCallback(() => {
    setMinimized(false);
    onMinimizedChange?.(false);
    sheetTranslateY.value = 0;
    onClose();
  }, [onClose, onMinimizedChange, sheetTranslateY]);

  const handleBackPress = useCallback(() => {
    if (minimized) {
      handleClose();
    } else if (minimizable) {
      minimizeSheet();
    } else {
      handleClose();
    }
  }, [minimized, minimizable, minimizeSheet, handleClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBackPress();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleBackPress]);

  const panGesture = useMemo(() => {
    if (!minimizable) return Gesture.Pan();
    return Gesture.Pan()
      .activeOffsetY([-8, 8])
      .failOffsetX([-24, 24])
      .onBegin(() => {
        dragStartY.value = sheetTranslateY.value;
      })
      .onUpdate((e) => {
        const maxY = minimizedOffsetSv.value;
        const next = dragStartY.value + e.translationY;
        sheetTranslateY.value = Math.max(0, Math.min(maxY, next));
      })
      .onEnd((e) => {
        const maxY = minimizedOffsetSv.value;
        const mid = maxY * 0.45;
        let goMinimized: boolean;
        if (e.velocityY > 600) {
          goMinimized = true;
        } else if (e.velocityY < -600) {
          goMinimized = false;
        } else {
          goMinimized = sheetTranslateY.value > mid;
        }
        sheetTranslateY.value = withSpring(goMinimized ? maxY : 0, SPRING);
        runOnJS(applyMinimizedState)(goMinimized);
      });
  }, [applyMinimizedState, dragStartY, minimizable, minimizedOffsetSv, sheetTranslateY]);

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  const headerCtx: MinimizableBottomSheetHeaderProps = {
    minimized,
    onMinimize: minimizeSheet,
    onExpand: expandSheet,
    onClose: handleClose,
  };

  const fontScale = Math.max(1, PixelRatio.getFontScale() || 1);
  const sheetTitleLineHeight = Math.ceil(26 * fontScale);
  const sheetSubtitleLineHeight = Math.ceil(18 * fontScale);

  const defaultHeader = (
    <View style={[styles.header, { paddingTop: Math.ceil(12 * Math.min(fontScale, 1.4)) }]}>
      {/* Title-only expand tap when minimized — keep actions outside so close isn't nested. */}
      <Pressable
        style={styles.headerLeft}
        onPress={minimized ? expandSheet : undefined}
        disabled={!minimized}
        accessibilityRole={minimized ? 'button' : undefined}
        accessibilityLabel={minimized ? 'Expand' : undefined}
      >
        {title ? (
          <View style={styles.headerTitles}>
            <AppHeaderTitle
              fill={false}
              shrink={false}
              size={18}
              numberOfLines={2}
              style={[
                styles.sheetTitle,
                {
                  lineHeight: sheetTitleLineHeight,
                  includeFontPadding: Platform.OS === 'android',
                },
              ]}
            >
              {truncateAppHeaderTitle(title)}
            </AppHeaderTitle>
            {(minimized ? minimizedSubtitle : subtitle) ? (
              <Text
                style={[
                  styles.subtitle,
                  { color: colors.textSecondary, lineHeight: sheetSubtitleLineHeight },
                ]}
                numberOfLines={2}
              >
                {minimized ? minimizedSubtitle : subtitle}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      <View style={styles.headerActions} pointerEvents="box-none">
        {typeof headerRight === 'function' ? headerRight(headerCtx) : headerRight}
        {minimizable ? (
          minimized ? (
            <Pressable
              onPress={expandSheet}
              hitSlop={HEADER_ACTION_HIT_SLOP}
              style={styles.headerActionBtn}
              accessibilityRole="button"
              accessibilityLabel="Expand"
            >
              <Ionicons name="chevron-up" size={26} color={colors.textSecondary} />
            </Pressable>
          ) : (
            <Pressable
              onPress={minimizeSheet}
              hitSlop={HEADER_ACTION_HIT_SLOP}
              style={styles.headerActionBtn}
              accessibilityRole="button"
              accessibilityLabel="Minimize"
            >
              <Ionicons name="chevron-down" size={26} color={colors.textSecondary} />
            </Pressable>
          )
        ) : null}
        <Pressable
          onPress={handleClose}
          hitSlop={HEADER_ACTION_HIT_SLOP}
          style={styles.headerActionBtn}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Ionicons name="close" size={26} color={colors.textSecondary} />
        </Pressable>
      </View>
    </View>
  );

  if (!visible) return null;

  // Pan lives on the handle/drag strip only — wrapping the header made close/minimize
  // fight the pan gesture and feel intermittently unresponsive (e.g. Create chooser).
  const dragChrome = minimizable ? (
    <GestureDetector gesture={panGesture}>
      <View style={showHandle ? styles.handleRow : styles.dragStrip} accessibilityLabel="Drag sheet">
        {showHandle ? <View style={[styles.handle, { backgroundColor: colors.border }]} /> : null}
      </View>
    </GestureDetector>
  ) : showHandle ? (
    <View style={styles.handleRow}>
      <View style={[styles.handle, { backgroundColor: colors.border }]} />
    </View>
  ) : null;

  const chrome = (
    <>
      {dragChrome}
      {showHeader ? (renderHeader ? renderHeader(headerCtx) : defaultHeader) : null}
    </>
  );

  // Minimized: mount only the bottom peek for hit-testing. A translated full-height
  // sheet (even with pointerEvents="none") still steals Home Quick actions / Apps
  // taps on some devices; Recently-used survives via its nested horizontal scroller.
  // Keep children mounted in a zero-size host so ChatGD / sheet state is preserved.
  if (minimized) {
    return (
      <View style={styles.peekRoot} pointerEvents="box-none">
        <View
          pointerEvents="auto"
          style={[
            styles.sheet,
            styles.peek,
            {
              minHeight: minimizedPeek + paddingBottom,
              backgroundColor: colors.card,
              paddingBottom,
            },
          ]}
        >
          {chrome}
        </View>
        <View style={styles.preservedBody} pointerEvents="none" accessibilityElementsHidden>
          {children}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root} pointerEvents="box-none">
      <Pressable
        style={styles.backdrop}
        onPress={minimizable ? minimizeSheet : handleClose}
        accessibilityRole="button"
        accessibilityLabel={minimizable ? 'Minimize' : 'Close'}
      />
      <Animated.View
        pointerEvents="auto"
        style={[
          styles.sheet,
          {
            height: fitContent ? (fittedHeight > 0 ? fittedHeight : undefined) : sheetHeight,
            backgroundColor: colors.card,
            paddingBottom,
          },
          sheetStyle,
          sheetAnimatedStyle,
        ]}
      >
        <View
          style={fitContent ? undefined : styles.bodyHost}
          onLayout={
            fitContent
              ? (e) => {
                  const next = Math.round(e.nativeEvent.layout.height);
                  if (next > 0) setMeasuredHeight((prev) => (prev === next ? prev : next));
                }
              : undefined
          }
        >
          <View>{chrome}</View>
          <View style={fitContent ? undefined : styles.body}>{children}</View>
        </View>
        {overlay ? (
          <View style={styles.overlay} pointerEvents="box-none">
            {overlay}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Above PersistentBottomNavigation (zIndex 100) so sheet content is not covered by the tab bar.
  root: { ...StyleSheet.absoluteFillObject, zIndex: 200, elevation: 200 },
  // Bottom-only host while minimized — must not use absoluteFill or empty space steals taps.
  peekRoot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 200,
    elevation: 200,
  },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  peek: {
    zIndex: 2,
  },
  preservedBody: {
    position: 'absolute',
    width: 0,
    height: 0,
    opacity: 0,
    overflow: 'hidden',
  },
  handleRow: { alignItems: 'center', paddingTop: 8, paddingBottom: 2 },
  /** Invisible pan target when the visual handle is hidden (still needs a drag affordance). */
  dragStrip: { height: 18, width: '100%' },
  handle: { width: 40, height: 4, borderRadius: 2 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8,
  },
  headerLeft: { flex: 1, minWidth: 0 },
  headerTitles: { flex: 1, minWidth: 0, paddingTop: 4, paddingBottom: 2 },
  sheetTitle: { includeFontPadding: true },
  title: { fontSize: 17, fontWeight: '600' },
  subtitle: { fontSize: 12, marginTop: 6 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerActionBtn: { padding: 6 },
  bodyHost: { flex: 1 },
  body: { flex: 1, overflow: 'hidden' },
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 20, elevation: 20 },
});
