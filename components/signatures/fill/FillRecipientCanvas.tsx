import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import type { WizardField } from '../../../types/signature';
import { fieldToPixelRect } from '../../../utils/fillable';
import { formatFillDate } from '../../../utils/fillDate';
import {
  isCombDigitField,
  isNumericCombField,
  nextCombDigitField,
  prevCombDigitField,
  sanitizeCombDigitInput,
} from '../../../utils/fillFieldDefaults';
import {
  fieldImageUri,
  isCheckboxChecked,
  textFieldDisplayValue,
} from '../../../utils/signatureRuntime';
import { useThemeColors } from '../../../hooks/useThemeColors';

interface PageDimensions {
  w: number;
  h: number;
}

interface Props {
  pageImages: string[];
  fields: WizardField[];
  fieldValues: Record<string, unknown>;
  currentPage: number;
  readOnly?: boolean;
  onPageChange: (page: number) => void;
  onPageDimensions?: (page: number, dim: PageDimensions) => void;
  onFieldValueChange: (fieldId: string, value: unknown) => void;
  onSignatureRequest: (fieldId: string, label: string) => void;
  onDateFieldPress: (fieldId: string, currentValue?: string) => void;
}

export default function FillRecipientCanvas({
  pageImages,
  fields,
  fieldValues,
  currentPage,
  readOnly = false,
  onPageChange,
  onPageDimensions,
  onFieldValueChange,
  onSignatureRequest,
  onDateFieldPress,
}: Props) {
  const colors = useThemeColors();
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const [pageSize, setPageSize] = useState<PageDimensions>({ w: 0, h: 0 });
  const inputRefs = useRef<Record<string, TextInput | null>>({});
  const [focusedDigitId, setFocusedDigitId] = useState<string | null>(null);

  const pageUri = pageImages[currentPage];
  const pageFields = useMemo(
    () => fields.filter((field) => !field.deleted && (field.page ?? 0) === currentPage),
    [currentPage, fields],
  );

  useEffect(() => {
    if (!pageUri) return;
    Image.getSize(
      pageUri,
      (w, h) => {
        setPageSize({ w, h });
        onPageDimensions?.(currentPage, { w, h });
      },
      () => undefined,
    );
  }, [currentPage, onPageDimensions, pageUri]);

  const renderedW = viewport.w > 0 ? viewport.w : 0;
  const renderedH =
    pageSize.w > 0 && pageSize.h > 0 && renderedW > 0
      ? (renderedW * pageSize.h) / pageSize.w
      : 0;

  const focusDigit = useCallback((fieldId: string) => {
    setFocusedDigitId(fieldId);
    requestAnimationFrame(() => inputRefs.current[fieldId]?.focus());
  }, []);

  const handleDigitFilled = useCallback(
    (fieldId: string) => {
      const next = nextCombDigitField(fields, fieldId);
      if (!next) return;
      if ((next.page ?? 0) !== currentPage) onPageChange(next.page ?? 0);
      focusDigit(next.id);
    },
    [currentPage, fields, focusDigit, onPageChange],
  );

  const handleDigitBackspaceEmpty = useCallback(
    (fieldId: string) => {
      const prev = prevCombDigitField(fields, fieldId);
      if (!prev) return;
      if ((prev.page ?? 0) !== currentPage) onPageChange(prev.page ?? 0);
      focusDigit(prev.id);
    },
    [currentPage, fields, focusDigit, onPageChange],
  );

  useEffect(() => {
    if (!focusedDigitId) return;
    const field = fields.find((item) => item.id === focusedDigitId);
    if (!field || (field.page ?? 0) !== currentPage) return;
    const timer = setTimeout(() => inputRefs.current[focusedDigitId]?.focus(), 40);
    return () => clearTimeout(timer);
  }, [currentPage, fields, focusedDigitId]);

  return (
    <View style={styles.root}>
      {pageImages.length > 1 ? (
        <View style={styles.pageNav}>
          <TouchableOpacity
            disabled={currentPage <= 0}
            onPress={() => onPageChange(currentPage - 1)}
          >
            <Text style={{ color: currentPage <= 0 ? colors.textSecondary : colors.primary }}>
              Previous
            </Text>
          </TouchableOpacity>
          <Text style={{ color: colors.text }}>
            Page {currentPage + 1} of {pageImages.length}
          </Text>
          <TouchableOpacity
            disabled={currentPage >= pageImages.length - 1}
            onPress={() => onPageChange(currentPage + 1)}
          >
            <Text
              style={{
                color:
                  currentPage >= pageImages.length - 1 ? colors.textSecondary : colors.primary,
              }}
            >
              Next
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setViewport({ w: width, h: height });
        }}
      >
        {pageUri && renderedW > 0 && renderedH > 0 ? (
          <View style={{ width: renderedW, height: renderedH }}>
            <Image
              source={{ uri: pageUri }}
              style={{ width: renderedW, height: renderedH }}
              resizeMode="stretch"
            />
            {pageFields.map((field) => {
              if (field.x == null || field.y == null || field.w == null || field.h == null) {
                return null;
              }
              const rect = fieldToPixelRect(
                { x: field.x, y: field.y, w: field.w, h: field.h },
                renderedW,
                renderedH,
              );
              const value = fieldValues[field.id];
              const digitBox = isCombDigitField(field);
              const numericBox = isNumericCombField(field);
              const boxStyle = {
                position: 'absolute' as const,
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              };

              if (field.type === 'checkbox') {
                const checked = isCheckboxChecked(value);
                return (
                  <TouchableOpacity
                    key={field.id}
                    disabled={readOnly}
                    onPress={() => onFieldValueChange(field.id, { checked: !checked })}
                    style={[
                      styles.checkbox,
                      boxStyle,
                      {
                        borderColor: checked ? '#2563eb' : '#b8bec4',
                        backgroundColor: checked ? '#dbeafe' : '#ffffff',
                      },
                    ]}
                  >
                    {checked ? <Text style={styles.checkMark}>✓</Text> : null}
                  </TouchableOpacity>
                );
              }

              if (field.type === 'signature' || field.type === 'initials') {
                const uri = fieldImageUri(value);
                return (
                  <TouchableOpacity
                    key={field.id}
                    disabled={readOnly}
                    onPress={() => onSignatureRequest(field.id, field.label || field.type)}
                    style={[styles.signBox, boxStyle]}
                  >
                    {uri ? (
                      <Image source={{ uri }} style={styles.signImage} resizeMode="contain" />
                    ) : (
                      <Text style={styles.signHint}>
                        {readOnly ? '' : `Tap to ${field.type === 'initials' ? 'initial' : 'sign'}`}
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              }

              if (field.type === 'date') {
                const dateText = textFieldDisplayValue(value).trim();
                return (
                  <TouchableOpacity
                    key={field.id}
                    disabled={readOnly}
                    onPress={() =>
                      onDateFieldPress(field.id, dateText || undefined)
                    }
                    style={[styles.dateBox, boxStyle]}
                  >
                    <Text style={styles.dateText} numberOfLines={1}>
                      {dateText || (readOnly ? '' : formatFillDate(new Date()))}
                    </Text>
                  </TouchableOpacity>
                );
              }

              const text = textFieldDisplayValue(value);
              if (readOnly) {
                return (
                  <View key={field.id} style={[styles.readOnlyText, boxStyle]}>
                    <Text
                      style={[styles.readOnlyLabel, digitBox ? styles.digitText : null]}
                      numberOfLines={digitBox ? 1 : 3}
                    >
                      {text}
                    </Text>
                  </View>
                );
              }

              return (
                <TextInput
                  key={field.id}
                  ref={(node) => {
                    inputRefs.current[field.id] = node;
                  }}
                  style={[
                    styles.textInput,
                    boxStyle,
                    digitBox ? styles.digitInput : null,
                  ]}
                  value={text}
                  onChangeText={(raw) => {
                    const next = digitBox ? sanitizeCombDigitInput(raw, numericBox) : raw;
                    onFieldValueChange(field.id, next);
                    if (digitBox && next) handleDigitFilled(field.id);
                  }}
                  onKeyPress={(event) => {
                    if (!digitBox) return;
                    if (event.nativeEvent.key === 'Backspace' && !text) {
                      handleDigitBackspaceEmpty(field.id);
                    }
                  }}
                  placeholder={digitBox ? '' : field.label}
                  placeholderTextColor="#94a3b8"
                  multiline={!digitBox}
                  maxLength={digitBox ? 1 : undefined}
                  keyboardType={numericBox ? 'number-pad' : 'default'}
                  underlineColorAndroid="transparent"
                />
              );
            })}
          </View>
        ) : (
          <View style={styles.loadingPage}>
            <Text style={{ color: colors.textSecondary }}>Loading page…</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  pageNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: 24 },
  loadingPage: { padding: 24, alignItems: 'center' },
  textInput: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: '#93c5fd',
    backgroundColor: 'rgba(255,255,255,0.94)',
    color: '#0f172a',
    paddingHorizontal: 4,
    fontSize: 12,
  },
  digitInput: {
    paddingHorizontal: 0,
    textAlign: 'center',
  },
  checkbox: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderRadius: 3,
  },
  checkMark: { color: '#2563eb', fontWeight: '700', fontSize: 12 },
  signBox: {
    borderWidth: 1,
    borderColor: '#93c5fd',
    backgroundColor: 'rgba(255,255,255,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signImage: { width: '100%', height: '100%' },
  signHint: { color: '#2563eb', fontSize: 11, fontWeight: '600' },
  dateBox: {
    borderWidth: 1,
    borderColor: '#93c5fd',
    backgroundColor: 'rgba(255,255,255,0.94)',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dateText: { color: '#0f172a', fontSize: 12 },
  readOnlyText: { justifyContent: 'center', paddingHorizontal: 2 },
  readOnlyLabel: { color: '#111', fontSize: 12 },
  digitText: { textAlign: 'center' },
});
