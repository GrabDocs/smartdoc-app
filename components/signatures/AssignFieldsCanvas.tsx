/**
 * One document page with its fields drawn in place, coloured by signer.
 * Tap a field to assign it; pinch or use the zoom buttons for small ones.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { useThemeColors } from '../../hooks/useThemeColors';
import { clampZoom, fieldToPixelRect, preserveScrollCenter } from '../../utils/fillable';
import {
  fieldTypeLabel,
  type AssignableField,
  type AssignmentMap,
} from '../../utils/signatureFieldAssign';

export interface SignerStyle {
  name: string;
  tag: string;
  color: string;
}

interface Props {
  pageImages: string[];
  page: number;
  onPageChange: (page: number) => void;
  fields: AssignableField[];
  assignments: AssignmentMap;
  signerStyles: Record<number, SignerStyle>;
  /** Field to scroll to and outline. */
  focus: { key: string; nonce: number } | null;
  readOnly?: boolean;
  onFieldPress: (field: AssignableField) => void;
  /** Shown under the page, e.g. fields that have no position on it. */
  footer?: React.ReactNode;
}

const PAGE_MARGIN = 12;
/** Ignore the tap that lifting two fingers can produce. */
const TAP_GUARD_MS = 250;

export default function AssignFieldsCanvas({
  pageImages,
  page,
  onPageChange,
  fields,
  assignments,
  signerStyles,
  focus,
  readOnly = false,
  onFieldPress,
  footer,
}: Props) {
  const colors = useThemeColors();
  const verticalRef = useRef<ScrollView>(null);
  const horizontalRef = useRef<ScrollView>(null);
  const offset = useRef({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const [aspect, setAspect] = useState<{ uri: string; ratio: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pinching, setPinching] = useState(false);
  const zoomRef = useRef(1);
  const pinchBase = useRef(1);
  const pinchEndedAt = useRef(0);
  const handledFocus = useRef<number | null>(null);

  const uri = pageImages[page];
  const ratio = aspect && aspect.uri === uri ? aspect.ratio : 0;

  useEffect(() => {
    if (!uri) return;
    let cancelled = false;
    Image.getSize(
      uri,
      (w, h) => {
        if (!cancelled && w > 0 && h > 0) setAspect({ uri, ratio: h / w });
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [uri]);

  const baseW = Math.max(0, viewport.w - PAGE_MARGIN * 2);
  const pageW = baseW * zoom;
  const pageH = pageW * ratio;
  const ready = pageW > 0 && pageH > 0;

  const pageFields = useMemo(
    () =>
      fields
        .filter((f) => f.rect && f.page === page)
        // Large fields first, so a small one inside it stays tappable.
        .sort((a, b) => b.rect!.w * b.rect!.h - a.rect!.w * a.rect!.h),
    [fields, page],
  );

  const changeZoom = useCallback((next: number) => {
    const clamped = Math.max(1, clampZoom(next));
    if (Math.abs(clamped - zoomRef.current) < 0.01) return;
    zoomRef.current = clamped;
    setZoom(clamped);
  }, []);

  // Keep the middle of the view in place while zooming.
  const lastSize = useRef({ w: 0, h: 0, uri: '' });
  useLayoutEffect(() => {
    const prev = lastSize.current;
    lastSize.current = { w: pageW, h: pageH, uri: uri ?? '' };
    if (!ready || prev.uri !== uri || !prev.w || !prev.h || prev.w === pageW) return;
    const { newScrollX, newScrollY } = preserveScrollCenter(
      offset.current.x,
      offset.current.y,
      viewport.w,
      viewport.h,
      prev.w,
      prev.h,
      pageW,
      pageH,
    );
    offset.current = { x: newScrollX, y: newScrollY };
    requestAnimationFrame(() => {
      horizontalRef.current?.scrollTo({ x: newScrollX, animated: false });
      verticalRef.current?.scrollTo({ y: newScrollY, animated: false });
    });
  }, [pageW, pageH, ready, uri, viewport.w, viewport.h]);

  useEffect(() => {
    if (!focus || !ready || handledFocus.current === focus.nonce) return;
    const target = pageFields.find((f) => f.key === focus.key);
    if (!target?.rect) return;
    handledFocus.current = focus.nonce;
    const rect = fieldToPixelRect(target.rect, pageW, pageH);
    requestAnimationFrame(() => {
      verticalRef.current?.scrollTo({ y: Math.max(0, rect.top - viewport.h / 3), animated: true });
      horizontalRef.current?.scrollTo({
        x: Math.max(0, rect.left + rect.width / 2 - viewport.w / 2),
        animated: true,
      });
    });
  }, [focus, pageFields, pageH, pageW, ready, viewport.h, viewport.w]);

  const goToPage = (next: number) => {
    onPageChange(next);
    offset.current = { x: 0, y: 0 };
    verticalRef.current?.scrollTo({ y: 0, animated: false });
    horizontalRef.current?.scrollTo({ x: 0, animated: false });
  };

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .runOnJS(true)
        .onStart(() => {
          pinchBase.current = zoomRef.current;
          setPinching(true);
        })
        .onUpdate((e) => changeZoom(pinchBase.current * e.scale))
        .onFinalize((_e, started) => {
          if (started) pinchEndedAt.current = Date.now();
          setPinching(false);
        }),
    [changeZoom],
  );

  const handlePress = (field: AssignableField) => {
    if (pinching || Date.now() - pinchEndedAt.current < TAP_GUARD_MS) return;
    onFieldPress(field);
  };

  const iconButton = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    disabled: boolean,
    onPress: () => void,
  ) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={[styles.iconButton, { opacity: disabled ? 0.3 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={22} color={colors.text} />
    </TouchableOpacity>
  );

  return (
    <View style={styles.root}>
      <View style={[styles.toolbar, { borderColor: colors.border }]}>
        <View style={styles.toolbarGroup}>
          {pageImages.length > 1
            ? iconButton('chevron-back', 'Previous page', page <= 0, () => goToPage(page - 1))
            : null}
          <Text style={[styles.pageText, { color: colors.text }]}>
            Page {page + 1} of {pageImages.length}
          </Text>
          {pageImages.length > 1
            ? iconButton('chevron-forward', 'Next page', page >= pageImages.length - 1, () =>
                goToPage(page + 1),
              )
            : null}
        </View>
        <View style={styles.toolbarGroup}>
          {iconButton('remove', 'Zoom out', zoom <= 1, () => changeZoom(zoom - 0.5))}
          {iconButton('add', 'Zoom in', zoom >= 3, () => changeZoom(zoom + 0.5))}
        </View>
      </View>

      <ScrollView
        ref={verticalRef}
        style={{ flex: 1, backgroundColor: colors.surface }}
        contentContainerStyle={styles.verticalContent}
        scrollEnabled={!pinching}
        scrollEventThrottle={16}
        onScroll={(e) => {
          offset.current.y = e.nativeEvent.contentOffset.y;
        }}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setViewport({ w: width, h: height });
        }}
      >
        {ready ? (
          <ScrollView
            ref={horizontalRef}
            horizontal
            scrollEnabled={!pinching && zoom > 1}
            scrollEventThrottle={16}
            onScroll={(e) => {
              offset.current.x = e.nativeEvent.contentOffset.x;
            }}
            contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN }}
          >
            <GestureDetector gesture={pinch}>
              <View
                collapsable={false}
                style={[styles.page, { width: pageW, height: pageH, borderColor: colors.border }]}
              >
                <Image
                  source={{ uri }}
                  style={{ width: pageW, height: pageH }}
                  resizeMode="stretch"
                />
                {pageFields.map((field) => {
                  const rect = fieldToPixelRect(field.rect!, pageW, pageH);
                  const owner = assignments[field.key];
                  const signer = owner != null ? signerStyles[owner] : undefined;
                  const focused = focus?.key === field.key;
                  const typeLabel = fieldTypeLabel(field.type);
                  const showText = rect.height >= 10 && rect.width >= 16;
                  const wide = rect.width >= 64;
                  const text = signer
                    ? wide
                      ? `${signer.tag} · ${typeLabel}`
                      : signer.tag
                    : wide
                      ? typeLabel
                      : '?';
                  return (
                    <Pressable
                      key={field.key}
                      disabled={readOnly}
                      onPress={() => handlePress(field)}
                      hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${field.label}, page ${page + 1}, ${
                        signer ? `assigned to ${signer.name}` : 'no signer yet'
                      }`}
                      style={[
                        styles.field,
                        {
                          left: rect.left,
                          top: rect.top,
                          width: rect.width,
                          height: rect.height,
                          borderColor: signer?.color ?? '#A16207',
                          borderStyle: signer ? 'solid' : 'dashed',
                          borderWidth: focused ? 3 : 1.5,
                          backgroundColor: signer ? `${signer.color}2E` : 'rgba(250,204,21,0.25)',
                        },
                      ]}
                    >
                      {showText ? (
                        <Text
                          allowFontScaling={false}
                          numberOfLines={1}
                          style={[
                            styles.fieldText,
                            {
                              color: signer?.color ?? '#713F12',
                              fontSize: Math.max(8, Math.min(rect.height * 0.55, 13)),
                            },
                          ]}
                        >
                          {text}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </GestureDetector>
          </ScrollView>
        ) : (
          <Text style={[styles.loading, { color: colors.textSecondary }]}>Loading page…</Text>
        )}
        {footer}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    minHeight: 44,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolbarGroup: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pageText: { fontSize: 14, fontWeight: '500', paddingHorizontal: 6 },
  verticalContent: { paddingVertical: PAGE_MARGIN },
  page: { backgroundColor: '#fff', borderWidth: StyleSheet.hairlineWidth },
  field: {
    position: 'absolute',
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fieldText: { fontWeight: '700' },
  loading: { textAlign: 'center', padding: 32 },
});
