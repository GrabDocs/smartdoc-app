/**
 * PdfFieldRenderer — fill-side renderer for interactive signing.
 *
 * Uses the same utils/fillable/ geometry engine as PreparePageCanvas so that
 * prepare(rect) == fill(rect) == composited output rect for every page, zoom,
 * and device size.
 *
 * Core invariant: always use a fixed-size container (renderedW × renderedH),
 * never rely on Image resizeMode="contain" intrinsic layout for field positioning.
 *
 * Pinch-to-zoom matches PreparePageCanvas (zoom multiplies fit scale; scroll center preserved).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { captureRef } from 'react-native-view-shot';
import AlignmentDebugOverlay from './prepare/AlignmentDebugOverlay';
import { usePinchZoomGesture } from '../../hooks/usePinchZoomGesture';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { RuntimeDocument } from '../../types/signature';
import {
  dateFieldDisplayText,
  fieldImageUri,
  isCheckboxChecked,
  isChoiceFieldType,
  isDateFieldType,
  isFieldEditable,
  isMultiChoiceFieldType,
  isMultilineTextFieldType,
  isSignFieldType,
  isTextFieldType,
  textFieldDisplayValue,
} from '../../utils/signatureRuntime';
import {
  isCombDigitField,
  isNumericCombField,
  sanitizeCombDigitInput,
} from '../../utils/fillFieldDefaults';
import {
  buildAlignmentOverlays,
  computeRenderedSize,
  FIELD_OVERLAY_BACKGROUND,
  fieldToPixelRect,
  isDebugAlignmentEnabled,
  MAX_FIT_SCALE,
} from '../../utils/fillable';

interface Props {
  document: RuntimeDocument;
  fieldValues: Record<string, unknown>;
  editableKeys: ReadonlySet<string>;
  activePage: number;
  onPageChange: (page: number) => void;
  focusFieldKey?: string | null;
  onFieldPress: (fieldKey: string, fieldType: string) => void;
  onTextChange: (fieldKey: string, text: string) => void;
  onCheckboxToggle: (fieldKey: string, checked: boolean) => void;
  pageCaptureRef?: React.RefObject<View | null>;
}

const KEYBOARD_SCROLL_MARGIN = 32;

/** Fill the page area width edge-to-edge (no side gutters). Height may scroll. */
function computeSignerFitScale(
  pageW: number,
  pageH: number,
  viewW: number,
  viewH: number,
): number {
  if (!pageW || !viewW) return 1;
  const byWidth = Math.max(1, Math.floor(viewW)) / pageW;
  const byHeight = pageH > 0 && viewH > 0 ? Math.max(1, Math.floor(viewH)) / pageH : byWidth;
  // Prefer width fill; if the page already fits both ways, contain so we don't upscale past the viewport.
  if (byWidth * pageH <= viewH + 0.5) {
    return Math.max(0.05, Math.min(byWidth, byHeight, MAX_FIT_SCALE));
  }
  return Math.max(0.05, Math.min(byWidth, MAX_FIT_SCALE));
}

export default function PdfFieldRenderer({
  document,
  fieldValues,
  editableKeys,
  activePage,
  onPageChange,
  focusFieldKey = null,
  onFieldPress,
  onTextChange,
  onCheckboxToggle,
  pageCaptureRef,
}: Props) {
  const colors = useThemeColors();
  const localRef = useRef<View>(null);
  const ref = pageCaptureRef ?? localRef;
  const scrollRef = useRef<ScrollView>(null);
  const textInputRefs = useRef<Record<string, TextInput | null>>({});

  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });

  const [pageDimensions, setPageDimensions] = useState<
    Record<number, { width: number; height: number }>
  >({});

  const page = document.pages[activePage];
  const pageDim = pageDimensions[activePage];
  const hasViewport = viewportSize.w > 0 && viewportSize.h > 0;
  const hasPageDimensions = (pageDim?.width ?? 0) > 0;
  const hasValidDimensions = hasViewport && hasPageDimensions;

  const fitScale = useMemo(
    () =>
      pageDim && viewportSize.w
        ? computeSignerFitScale(
            pageDim.width,
            pageDim.height,
            viewportSize.w,
            viewportSize.h,
          )
        : 0,
    [pageDim, viewportSize.w, viewportSize.h],
  );

  const { zoomLevel, pinchGesture, pinchScrollLocked, onScroll, scrollOffsetRef, isPinchingRef } =
    usePinchZoomGesture({
      fitScale,
      pageDim: pageDim ?? null,
      viewportSize,
      scrollRef,
      initialZoom: 1,
    });

  const { renderedW, renderedH } = hasValidDimensions && fitScale
    ? computeRenderedSize({ width: pageDim!.width, height: pageDim!.height }, fitScale, zoomLevel)
    : { renderedW: 0, renderedH: 0 };

  const showVerticalScrollIndicator =
    viewportSize.h > 0 && renderedH > viewportSize.h + 1;
  const showHorizontalScrollIndicator =
    viewportSize.w > 0 && renderedW > viewportSize.w + 1;

  const keyboardHeightRef = useRef(0);
  const pendingTextFocusRef = useRef<string | null>(null);

  const scrollFieldAboveKeyboard = useCallback(
    (fieldKey: string, keyboardHeight: number) => {
      if (!hasValidDimensions || !scrollRef.current || viewportSize.h <= 0) return;
      if (isPinchingRef.current) return;
      const field = document.fields.find((f) => f.key === fieldKey && f.rect?.page === activePage);
      if (!field?.rect) return;
      const pixelRect = fieldToPixelRect(
        { x: field.rect.x, y: field.rect.y, w: field.rect.w, h: field.rect.h },
        renderedW,
        renderedH,
      );
      const availableHeight = Math.max(
        120,
        viewportSize.h - Math.max(0, keyboardHeight) - KEYBOARD_SCROLL_MARGIN,
      );
      const currentY = scrollOffsetRef.current.y;
      const fieldTop = pixelRect.top;
      const fieldBottom = pixelRect.top + pixelRect.height;
      const fieldTopInViewport = fieldTop - currentY;
      const fieldBottomInViewport = fieldBottom - currentY;

      let targetY = currentY;
      if (fieldBottomInViewport > availableHeight) {
        targetY = fieldBottom - availableHeight;
      } else if (fieldTopInViewport < KEYBOARD_SCROLL_MARGIN) {
        targetY = fieldTop - KEYBOARD_SCROLL_MARGIN;
      }
      if (Math.abs(targetY - currentY) > 2) {
        scrollRef.current.scrollTo({ y: Math.max(0, targetY), animated: true });
      }
    },
    [
      activePage,
      document.fields,
      hasValidDimensions,
      isPinchingRef,
      renderedH,
      renderedW,
      scrollOffsetRef,
      viewportSize.h,
    ],
  );

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      const height = Math.max(0, Math.round(e.endCoordinates?.height ?? 0));
      keyboardHeightRef.current = height;
      const pending = pendingTextFocusRef.current ?? focusFieldKey;
      if (pending) {
        pendingTextFocusRef.current = null;
        requestAnimationFrame(() => scrollFieldAboveKeyboard(pending, height));
      }
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
      pendingTextFocusRef.current = null;
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [focusFieldKey, scrollFieldAboveKeyboard]);

  useEffect(() => {
    if (!focusFieldKey || !hasValidDimensions || !scrollRef.current) return;
    if (isPinchingRef.current) return;
    const field = document.fields.find((f) => f.key === focusFieldKey && f.rect?.page === activePage);
    if (!field?.rect) return;
    const kb = keyboardHeightRef.current;
    if (kb > 0) {
      scrollFieldAboveKeyboard(focusFieldKey, kb);
    } else {
      const pixelRect = fieldToPixelRect(
        { x: field.rect.x, y: field.rect.y, w: field.rect.w, h: field.rect.h },
        renderedW,
        renderedH,
      );
      const targetY = Math.max(0, pixelRect.top - Math.max(24, viewportSize.h * 0.2));
      scrollRef.current.scrollTo({ y: targetY, animated: true });
    }
    if (isTextFieldType(field.type) && isFieldEditable(editableKeys, field.key)) {
      pendingTextFocusRef.current = focusFieldKey;
      // Focus after scroll so the keyboard doesn't fight the pan.
      const t = setTimeout(() => {
        textInputRefs.current[focusFieldKey]?.focus();
      }, 280);
      return () => clearTimeout(t);
    }
  }, [
    focusFieldKey,
    activePage,
    hasValidDimensions,
    renderedW,
    renderedH,
    document.fields,
    viewportSize.h,
    isPinchingRef,
    editableKeys,
    scrollFieldAboveKeyboard,
  ]);

  const showDebug = isDebugAlignmentEnabled();

  const handleImageLoad = useCallback(
    (e: { nativeEvent: { source: { width: number; height: number } } }) => {
      const { width, height } = e.nativeEvent.source;
      if (width > 0 && height > 0) {
        setPageDimensions((prev) => ({ ...prev, [activePage]: { width, height } }));
      }
    },
    [activePage],
  );

  const handleViewportLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width, height } = e.nativeEvent.layout;
      setViewportSize({ w: width, h: height });
    },
    [],
  );

  if (!page) {
    return (
      <View style={styles.empty}>
        <Text style={{ color: colors.textSecondary }}>No pages</Text>
      </View>
    );
  }

  const pageFields = document.fields.filter((f) => f.rect?.page === activePage);

  const debugOverlays = showDebug && hasValidDimensions
    ? buildAlignmentOverlays(
        pageFields
          .filter((f) => f.rect)
          .map((f) => ({
            id: f.key,
            rect: { x: f.rect!.x, y: f.rect!.y, w: f.rect!.w, h: f.rect!.h },
          })),
        renderedW,
        renderedH,
        'fill',
      )
    : [];

  return (
    <View style={styles.wrap}>
      {/* Page tabs */}
      <FlatList
        horizontal
        data={document.pages}
        keyExtractor={(p) => String(p.index)}
        showsHorizontalScrollIndicator={false}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[
              styles.tab,
              item.index === activePage && {
                borderBottomColor: colors.primary,
                borderBottomWidth: 2,
              },
            ]}
            onPress={() => onPageChange(item.index)}
          >
            <Text
              style={{
                color:
                  item.index === activePage ? colors.primary : colors.textSecondary,
                fontSize: 13,
                fontWeight: item.index === activePage ? '600' : '400',
              }}
            >
              Page {item.index + 1}
            </Text>
          </TouchableOpacity>
        )}
        style={styles.tabs}
      />

      {/* Viewport — width-first fit so the page uses the available area without side gutters */}
      <View style={styles.pageArea} onLayout={handleViewportLayout}>
        {!hasViewport ? (
          <View style={[styles.skeleton, { backgroundColor: colors.background }]}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.pageScroll}
            contentContainerStyle={[
              styles.pageScrollContent,
              showHorizontalScrollIndicator ? { minWidth: renderedW } : null,
              showVerticalScrollIndicator ? { minHeight: renderedH } : null,
            ]}
            scrollEventThrottle={16}
            onScroll={onScroll}
            showsVerticalScrollIndicator={showVerticalScrollIndicator}
            showsHorizontalScrollIndicator={showHorizontalScrollIndicator}
            bounces={showVerticalScrollIndicator || showHorizontalScrollIndicator}
            scrollEnabled={!pinchScrollLocked}
          >
          <GestureDetector gesture={pinchGesture}>
          <View
            ref={ref}
            collapsable={false}
            style={[
              styles.page,
              {
                width: hasValidDimensions ? renderedW : viewportSize.w,
                height: hasValidDimensions ? renderedH : viewportSize.h * 0.85,
                alignSelf: 'center',
              },
            ]}
          >
            <Image
              source={{ uri: page.imageUrl }}
              style={{
                width: hasValidDimensions ? renderedW : viewportSize.w,
                height: hasValidDimensions ? renderedH : viewportSize.h * 0.85,
              }}
              resizeMode="stretch"
              onLoad={handleImageLoad}
            />

            {!hasValidDimensions && (
              <View style={[styles.skeletonOverlay, { backgroundColor: colors.background }]}>
                <ActivityIndicator color={colors.primary} />
                <Text style={[styles.skeletonText, { color: colors.textSecondary }]}>
                  Loading page…
                </Text>
              </View>
            )}

            {hasValidDimensions &&
              pageFields.map((f) => {
              if (!f.rect) return null;
              const editable = isFieldEditable(editableKeys, f.key);
              const val = fieldValues[f.key];
              const focused = focusFieldKey === f.key;

              const pixelRect = fieldToPixelRect(
                { x: f.rect.x, y: f.rect.y, w: f.rect.w, h: f.rect.h },
                renderedW,
                renderedH,
              );

              if (f.type === 'checkbox') {
                const checked = isCheckboxChecked(val);
                const boxSize = Math.min(pixelRect.width, pixelRect.height) * 0.72;
                return (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.fieldBox,
                      {
                        left: pixelRect.left,
                        top: pixelRect.top,
                        width: pixelRect.width,
                        height: pixelRect.height,
                        borderColor: focused
                          ? '#2563eb'
                          : checked
                            ? colors.tint
                            : (colors.isDark ? colors.border : '#b8bec4'),
                        backgroundColor: checked
                          ? (colors.isDark ? 'rgba(59,130,246,0.24)' : colors.primaryLight)
                          : '#ffffff',
                        borderWidth: focused ? 3 : 2,
                      },
                    ]}
                    disabled={!editable}
                    onPress={() => onCheckboxToggle(f.key, !checked)}
                  >
                    <View
                      style={{
                        width: boxSize,
                        height: boxSize,
                        borderRadius: 3,
                        borderWidth: 2,
                        borderColor: checked ? colors.tint : (colors.isDark ? colors.border : '#b8bec4'),
                        backgroundColor: '#ffffff',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {checked ? (
                        <Text style={{ fontSize: Math.min(boxSize * 0.7, 16), color: colors.tint, fontWeight: '700' }}>
                          ✓
                        </Text>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              }

              if (isTextFieldType(f.type)) {
                const combType = f.type === 'textbox' ? 'text' : f.type;
                const digitBox = isCombDigitField({
                  type: combType,
                  comb: f.comb,
                  max_length: f.max_length,
                });
                const numericBox = isNumericCombField({
                  type: combType,
                  comb: f.comb,
                  max_length: f.max_length,
                });
                const keyboardType =
                  digitBox && numericBox
                    ? 'number-pad'
                    : f.type === 'email'
                    ? 'email-address'
                    : f.type === 'phone'
                      ? 'phone-pad'
                      : f.type === 'number'
                        ? 'numeric'
                        : 'default';
                // Opaque fill + matching text — transparent fields inherit the white PDF
                // page while dark-theme `colors.text` stays light, so typing vanishes.
                const fieldBg = colors.isDark ? 'rgba(30, 41, 59, 0.94)' : 'rgba(255, 255, 255, 0.94)';
                const fieldFg = colors.isDark ? '#f8fafc' : '#0f172a';
                const fieldPlaceholder = colors.isDark ? '#94a3b8' : '#64748b';
                return (
                  <TextInput
                    key={f.key}
                    ref={(node) => {
                      textInputRefs.current[f.key] = node;
                    }}
                    style={[
                      styles.textField,
                      {
                        left: pixelRect.left,
                        top: pixelRect.top,
                        width: pixelRect.width,
                        height: pixelRect.height,
                        color: fieldFg,
                        backgroundColor: fieldBg,
                        borderColor: focused ? '#2563eb' : colors.primary,
                        borderWidth: focused ? 3 : 1.5,
                      },
                    ]}
                    editable={editable}
                    value={textFieldDisplayValue(val)}
                    onChangeText={(t) => onTextChange(f.key, digitBox ? sanitizeCombDigitInput(t, numericBox) : t)}
                    maxLength={digitBox ? 1 : undefined}
                    multiline={digitBox ? false : (isMultilineTextFieldType(f.type) || pixelRect.height > 40)}
                    onFocus={() => {
                      pendingTextFocusRef.current = f.key;
                      if (keyboardHeightRef.current > 0) {
                        scrollFieldAboveKeyboard(f.key, keyboardHeightRef.current);
                      }
                    }}
                    placeholder={f.label}
                    placeholderTextColor={fieldPlaceholder}
                    keyboardType={keyboardType}
                    keyboardAppearance={colors.isDark ? 'dark' : 'light'}
                    underlineColorAndroid="transparent"
                    autoComplete={f.type === 'email' ? 'email' : 'name'}
                    textContentType={f.type === 'email' ? 'emailAddress' : 'name'}
                    importantForAutofill="yes"
                  />
                );
              }

              if (isDateFieldType(f.type)) {
                const dateText = dateFieldDisplayText(val);
                const fieldBg = colors.isDark ? 'rgba(30, 41, 59, 0.94)' : 'rgba(255, 255, 255, 0.94)';
                const fieldFg = colors.isDark ? '#f8fafc' : '#0f172a';
                return (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.fieldBox,
                      {
                        left: pixelRect.left,
                        top: pixelRect.top,
                        width: pixelRect.width,
                        height: pixelRect.height,
                        borderColor: focused ? '#2563eb' : `${colors.primary}88`,
                        borderWidth: focused ? 3 : 1.5,
                        backgroundColor: fieldBg,
                      },
                    ]}
                    disabled={!editable}
                    onPress={() => onFieldPress(f.key, f.type)}
                    accessibilityLabel={dateText ? `Date ${dateText}` : f.label}
                    accessibilityRole="button"
                  >
                    <Text
                      style={{
                        fontSize: Math.max(Math.min(pixelRect.height * 0.4, 13), 9),
                        color: fieldFg,
                        textAlign: 'center',
                        paddingHorizontal: 2,
                      }}
                      numberOfLines={2}
                    >
                      {dateText || f.label}
                    </Text>
                  </TouchableOpacity>
                );
              }

              if (isChoiceFieldType(f.type) || isMultiChoiceFieldType(f.type)) {
                const choiceText = textFieldDisplayValue(val);
                const fieldBg = colors.isDark ? 'rgba(30, 41, 59, 0.94)' : 'rgba(255, 255, 255, 0.94)';
                const fieldFg = colors.isDark ? '#f8fafc' : '#0f172a';
                const fieldMuted = colors.isDark ? '#94a3b8' : '#64748b';
                return (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.fieldBox,
                      {
                        left: pixelRect.left,
                        top: pixelRect.top,
                        width: pixelRect.width,
                        height: pixelRect.height,
                        borderColor: focused ? '#2563eb' : editable ? colors.primary : `${colors.primary}55`,
                        borderWidth: focused ? 3 : 1.5,
                        backgroundColor: fieldBg,
                      },
                    ]}
                    disabled={!editable}
                    onPress={() => onFieldPress(f.key, f.type)}
                    accessibilityRole="button"
                    accessibilityLabel={choiceText || f.label}
                  >
                    <Text
                      style={{
                        fontSize: Math.max(Math.min(pixelRect.height * 0.4, 13), 9),
                        color: choiceText ? fieldFg : fieldMuted,
                        textAlign: 'center',
                        paddingHorizontal: 4,
                      }}
                      numberOfLines={2}
                    >
                      {choiceText || f.label}
                    </Text>
                  </TouchableOpacity>
                );
              }

              if (!isSignFieldType(f.type)) {
                return null;
              }

              const imgUri = fieldImageUri(val);
              return (
                <TouchableOpacity
                  key={f.key}
                  style={[
                    styles.fieldBox,
                    {
                      left: pixelRect.left,
                      top: pixelRect.top,
                      width: pixelRect.width,
                      height: pixelRect.height,
                      borderColor: focused ? '#2563eb' : editable ? colors.primary : `${colors.primary}55`,
                      borderWidth: focused ? 3 : 1.5,
                      backgroundColor: FIELD_OVERLAY_BACKGROUND,
                    },
                  ]}
                  disabled={!editable}
                  onPress={() => onFieldPress(f.key, f.type)}
                >
                  {imgUri ? (
                    <Image
                      source={{ uri: imgUri }}
                      style={{ width: '100%', height: '100%', backgroundColor: 'transparent' }}
                      resizeMode="contain"
                    />
                  ) : (
                    <Text
                      style={{
                        fontSize: Math.max(Math.min(pixelRect.height * 0.4, 13), 9),
                        color: editable ? colors.primary : colors.textSecondary,
                        textAlign: 'center',
                      }}
                      numberOfLines={1}
                    >
                      {f.label}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}

            {showDebug && hasValidDimensions && (
              <AlignmentDebugOverlay overlays={debugOverlays} />
            )}
          </View>
          </GestureDetector>
          </ScrollView>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabs: { maxHeight: 32, marginBottom: 2 },
  tab: { paddingHorizontal: 10, paddingVertical: 6, marginRight: 2 },
  pageArea: {
    flex: 1,
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    paddingVertical: 0,
  },
  pageScroll: { flex: 1 },
  pageScrollContent: { flexGrow: 1, alignItems: 'center' },
  skeleton: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    minHeight: 320,
  },
  skeletonText: { fontSize: 13 },
  skeletonOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    zIndex: 50,
  },
  page: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#fff',
  },
  fieldBox: {
    position: 'absolute',
    borderWidth: 1.5,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: FIELD_OVERLAY_BACKGROUND,
  },
  textField: {
    position: 'absolute',
    borderWidth: 1.5,
    borderRadius: 3,
    paddingHorizontal: 4,
    fontSize: 12,
    ...(Platform.OS === 'web' ? {} : { includeFontPadding: false }),
  },
});

export async function capturePageRef(ref: React.RefObject<View | null>): Promise<string | null> {
  if (!ref.current) return null;
  try {
    const uri = await captureRef(ref, { format: 'jpg', quality: 0.85, result: 'tmpfile' });
    const { readAsStringAsync, EncodingType } = await import('expo-file-system/legacy');
    return readAsStringAsync(uri, { encoding: EncodingType.Base64 });
  } catch {
    return null;
  }
}
