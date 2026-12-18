/**
 * Shared pinch-to-zoom gesture for document page canvases.
 * Mirrors PreparePageCanvas: zoom drives rendered layout size; scroll center is preserved.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Gesture, type ScrollView } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import {
  clampZoom,
  computeRenderedSize,
  preserveScrollCenter,
} from '../utils/fillable';

export interface PinchZoomPageDim {
  width: number;
  height: number;
}

export interface PinchZoomViewport {
  w: number;
  h: number;
}

interface Options {
  fitScale: number;
  pageDim: PinchZoomPageDim | null | undefined;
  viewportSize: PinchZoomViewport;
  scrollRef: RefObject<ScrollView | null>;
  /** Starting zoom (signer fit-width uses 1; prepare uses DEFAULT_ZOOM). */
  initialZoom?: number;
}

export function usePinchZoomGesture({
  fitScale,
  pageDim,
  viewportSize,
  scrollRef,
  initialZoom = 1,
}: Options) {
  const [zoomLevel, setZoomLevel] = useState(initialZoom);
  const [pinchScrollLocked, setPinchScrollLocked] = useState(false);
  const zoomShared = useSharedValue(initialZoom);
  const pinchBaseZoom = useSharedValue(initialZoom);
  const liveZoomRef = useRef(initialZoom);
  const isPinchingRef = useRef(false);
  const scrollOffsetRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!isPinchingRef.current) {
      zoomShared.value = zoomLevel;
      liveZoomRef.current = zoomLevel;
    }
  }, [zoomLevel, zoomShared]);

  const applyPinchUpdate = useCallback(
    (nextZoom: number) => {
      if (!isPinchingRef.current) return;

      const prevZoom = liveZoomRef.current;
      const clamped = clampZoom(nextZoom);
      if (Math.abs(clamped - prevZoom) < 0.004) return;

      if (
        !pageDim?.width ||
        !pageDim.height ||
        !fitScale ||
        viewportSize.w <= 0 ||
        viewportSize.h <= 0
      ) {
        liveZoomRef.current = clamped;
        setZoomLevel(clamped);
        return;
      }

      const oldSize = computeRenderedSize(
        { width: pageDim.width, height: pageDim.height },
        fitScale,
        prevZoom,
      );
      const newSize = computeRenderedSize(
        { width: pageDim.width, height: pageDim.height },
        fitScale,
        clamped,
      );
      const { newScrollX, newScrollY } = preserveScrollCenter(
        scrollOffsetRef.current.x,
        scrollOffsetRef.current.y,
        viewportSize.w,
        viewportSize.h,
        oldSize.renderedW,
        oldSize.renderedH,
        newSize.renderedW,
        newSize.renderedH,
      );

      liveZoomRef.current = clamped;
      setZoomLevel(clamped);

      const sv = scrollRef.current;
      if (sv) {
        sv.scrollTo({ x: newScrollX, y: newScrollY, animated: false });
      }
      scrollOffsetRef.current = { x: newScrollX, y: newScrollY };
    },
    [fitScale, pageDim, scrollRef, viewportSize.h, viewportSize.w],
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
    [scrollRef, zoomShared],
  );

  const pinchHandlersRef = useRef({ beginPinch, applyPinchUpdate, endPinch });
  pinchHandlersRef.current = { beginPinch, applyPinchUpdate, endPinch };

  const runBeginPinch = useCallback(() => {
    pinchHandlersRef.current.beginPinch();
  }, []);
  const runApplyPinchUpdate = useCallback((nextZoom: number) => {
    pinchHandlersRef.current.applyPinchUpdate(nextZoom);
  }, []);
  const runEndPinch = useCallback((finalZoom?: number) => {
    pinchHandlersRef.current.endPinch(finalZoom);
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

  const onScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number; y: number } } }) => {
      const { x, y } = e.nativeEvent.contentOffset;
      scrollOffsetRef.current = { x, y };
    },
    [],
  );

  return {
    zoomLevel,
    setZoomLevel,
    pinchGesture,
    pinchScrollLocked,
    onScroll,
    scrollOffsetRef,
    isPinchingRef,
  };
}
