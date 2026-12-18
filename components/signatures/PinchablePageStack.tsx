/**
 * Vertical stack of page images with pinch-to-zoom.
 * Used for view-only document previews (attachments, fill link preview).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { clampZoom } from '../../utils/fillable';

interface Props {
  pages: Array<{ key: string; uri: string }>;
  /** Optional header/chrome above the pages (titles, hints). */
  header?: React.ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  /** Aspect ratio used before natural size is known. */
  fallbackAspectRatio?: number;
  empty?: React.ReactNode;
}

export default function PinchablePageStack({
  pages,
  header,
  contentContainerStyle,
  fallbackAspectRatio = 0.77,
  empty,
}: Props) {
  const { width: windowWidth } = useWindowDimensions();
  const baseWidth = Math.max(1, windowWidth - 28);
  const scrollRef = useRef<ScrollView>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [pinchScrollLocked, setPinchScrollLocked] = useState(false);
  const zoomShared = useSharedValue(1);
  const pinchBaseZoom = useSharedValue(1);
  const liveZoomRef = useRef(1);
  const isPinchingRef = useRef(false);
  const scrollOffsetRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!isPinchingRef.current) {
      zoomShared.value = zoomLevel;
      liveZoomRef.current = zoomLevel;
    }
  }, [zoomLevel, zoomShared]);

  const pageWidth = baseWidth * zoomLevel;

  const applyPinchUpdate = useCallback(
    (nextZoom: number) => {
      if (!isPinchingRef.current) return;
      const prevZoom = liveZoomRef.current;
      const clamped = clampZoom(nextZoom);
      if (Math.abs(clamped - prevZoom) < 0.004) return;

      const ratio = clamped / prevZoom;
      const nextX = Math.max(0, (scrollOffsetRef.current.x + baseWidth / 2) * ratio - baseWidth / 2);
      const nextY = Math.max(0, (scrollOffsetRef.current.y + 200) * ratio - 200);

      liveZoomRef.current = clamped;
      setZoomLevel(clamped);
      scrollRef.current?.scrollTo({ x: nextX, y: nextY, animated: false });
      scrollOffsetRef.current = { x: nextX, y: nextY };
    },
    [baseWidth],
  );

  const beginPinch = useCallback(() => {
    isPinchingRef.current = true;
    setPinchScrollLocked(true);
    liveZoomRef.current = zoomShared.value;
  }, [zoomShared]);

  const endPinch = useCallback(
    (finalZoom?: number) => {
      if (!isPinchingRef.current) return;
      isPinchingRef.current = false;
      setPinchScrollLocked(false);
      scrollRef.current?.setNativeProps?.({ scrollEnabled: true });
      const clamped = clampZoom(finalZoom ?? liveZoomRef.current);
      liveZoomRef.current = clamped;
      zoomShared.value = clamped;
      setZoomLevel(clamped);
    },
    [zoomShared],
  );

  const handlersRef = useRef({ beginPinch, applyPinchUpdate, endPinch });
  handlersRef.current = { beginPinch, applyPinchUpdate, endPinch };

  const runBeginPinch = useCallback(() => {
    handlersRef.current.beginPinch();
  }, []);
  const runApplyPinchUpdate = useCallback((nextZoom: number) => {
    handlersRef.current.applyPinchUpdate(nextZoom);
  }, []);
  const runEndPinch = useCallback((finalZoom?: number) => {
    handlersRef.current.endPinch(finalZoom);
  }, []);

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onBegin(() => {
          'worklet';
          pinchBaseZoom.value = zoomShared.value;
          runOnJS(runBeginPinch)();
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(runApplyPinchUpdate)(pinchBaseZoom.value * e.scale);
        })
        .onEnd((e) => {
          'worklet';
          runOnJS(runEndPinch)(pinchBaseZoom.value * e.scale);
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(runEndPinch)();
        }),
    [pinchBaseZoom, runApplyPinchUpdate, runBeginPinch, runEndPinch, zoomShared],
  );

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={contentContainerStyle}
      scrollEventThrottle={16}
      onScroll={(e) => {
        scrollOffsetRef.current = e.nativeEvent.contentOffset;
      }}
      showsHorizontalScrollIndicator={zoomLevel > 1.01}
      scrollEnabled={!pinchScrollLocked}
      bounces={!pinchScrollLocked}
    >
      {header}
      <GestureDetector gesture={pinchGesture}>
        <View style={[styles.stack, { width: pageWidth, alignSelf: zoomLevel > 1.01 ? 'flex-start' : 'center' }]}>
          {pages.map((p) => (
            <Image
              key={p.key}
              source={{ uri: p.uri }}
              style={[styles.page, { width: pageWidth, aspectRatio: fallbackAspectRatio }]}
              resizeMode="contain"
            />
          ))}
          {pages.length === 0 ? empty : null}
        </View>
      </GestureDetector>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  stack: { gap: 12 },
  page: { backgroundColor: '#fff', marginBottom: 12 },
});
