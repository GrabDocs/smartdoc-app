import React, { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { CropRect } from '../../utils/scanSession';

type Handle = 'tl' | 'tr' | 'bl' | 'br' | 'move';
const MIN = 0.1;
export const CROP_PAD = 22;
const PAD = CROP_PAD;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function ScanCropOverlay({
  width,
  height,
  rect,
  onChange,
}: {
  width: number;
  height: number;
  rect: CropRect;
  onChange: (rect: CropRect) => void;
}) {
  const latest = useRef({ width, height, rect, onChange });
  latest.current = { width, height, rect, onChange };
  const start = useRef(rect);

  const responders = useMemo(() => {
    const make = (handle: Handle) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          start.current = latest.current.rect;
        },
        onPanResponderMove: (_, g) => {
          const { width: w, height: h, onChange: emit } = latest.current;
          const s = start.current;
          const dx = g.dx / w;
          const dy = g.dy / h;
          if (handle === 'move') {
            emit({ ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) });
            return;
          }
          let left = s.x;
          let top = s.y;
          let right = s.x + s.w;
          let bottom = s.y + s.h;
          if (handle === 'tl' || handle === 'bl') left = clamp(left + dx, 0, right - MIN);
          else right = clamp(right + dx, left + MIN, 1);
          if (handle === 'tl' || handle === 'tr') top = clamp(top + dy, 0, bottom - MIN);
          else bottom = clamp(bottom + dy, top + MIN, 1);
          emit({ x: left, y: top, w: right - left, h: bottom - top });
        },
      });
    return { tl: make('tl'), tr: make('tr'), bl: make('bl'), br: make('br'), move: make('move') };
  }, []);

  const left = rect.x * width;
  const top = rect.y * height;
  const w = rect.w * width;
  const h = rect.h * height;

  const corner = (handle: Exclude<Handle, 'move'>, x: number, y: number) => (
    <View key={handle} style={[styles.handleHit, { left: x + PAD - 22, top: y + PAD - 22 }]} {...responders[handle].panHandlers}>
      <View style={styles.handle} />
    </View>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={{ position: 'absolute', left: PAD, top: PAD, width, height }}>
      <View pointerEvents="none" style={[styles.shade, { left: 0, top: 0, width, height: top }]} />
      <View pointerEvents="none" style={[styles.shade, { left: 0, top: top + h, width, height: Math.max(0, height - top - h) }]} />
      <View pointerEvents="none" style={[styles.shade, { left: 0, top, width: left, height: h }]} />
      <View pointerEvents="none" style={[styles.shade, { left: left + w, top, width: Math.max(0, width - left - w), height: h }]} />
      <View style={[styles.box, { left, top, width: w, height: h }]} {...responders.move.panHandlers}>
        <View pointerEvents="none" style={[styles.lineV, { left: '33.3%' }]} />
        <View pointerEvents="none" style={[styles.lineV, { left: '66.6%' }]} />
        <View pointerEvents="none" style={[styles.lineH, { top: '33.3%' }]} />
        <View pointerEvents="none" style={[styles.lineH, { top: '66.6%' }]} />
      </View>
      </View>
      {corner('tl', left, top)}
      {corner('tr', left + w, top)}
      {corner('bl', left, top + h)}
      {corner('br', left + w, top + h)}
    </View>
  );
}

const styles = StyleSheet.create({
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.6)' },
  box: { position: 'absolute', borderWidth: 1.5, borderColor: '#fff' },
  lineV: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.6)' },
  lineH: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.6)' },
  handleHit: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff', borderWidth: 3, borderColor: '#2563eb' },
});
