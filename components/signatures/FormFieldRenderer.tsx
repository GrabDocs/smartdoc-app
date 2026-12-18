import React, { useCallback, useEffect, useRef } from 'react';
import {
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { RuntimeDocument } from '../../types/signature';
import {
  dateFieldDisplayText,
  hasFieldSignature,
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
import { isLockedIdentityField } from '../../utils/signerGuide';

interface Props {
  document: RuntimeDocument;
  fieldValues: Record<string, unknown>;
  editableKeys: ReadonlySet<string>;
  focusFieldKey?: string | null;
  onFieldPress: (fieldKey: string, fieldType: string) => void;
  onTextChange: (fieldKey: string, text: string) => void;
  onCheckboxToggle: (fieldKey: string, checked: boolean) => void;
}

export default function FormFieldRenderer({
  document,
  fieldValues,
  editableKeys,
  focusFieldKey = null,
  onFieldPress,
  onTextChange,
  onCheckboxToggle,
}: Props) {
  const colors = useThemeColors();
  const scrollRef = useRef<ScrollView>(null);
  const rowYRef = useRef<Record<string, number>>({});
  const rowHRef = useRef<Record<string, number>>({});
  const textInputRefs = useRef<Record<string, TextInput | null>>({});
  const keyboardHeightRef = useRef(0);
  const viewportHRef = useRef(0);
  const scrollYRef = useRef(0);

  const scrollFieldAboveKeyboard = useCallback((fieldKey: string, keyboardHeight: number) => {
    const y = rowYRef.current[fieldKey];
    if (y == null || !scrollRef.current) return;
    const rowH = rowHRef.current[fieldKey] ?? 56;
    const viewportH = viewportHRef.current;
    if (viewportH <= 0) {
      scrollRef.current.scrollTo({ y: Math.max(0, y - 24), animated: true });
      return;
    }
    const available = Math.max(120, viewportH - Math.max(0, keyboardHeight) - 32);
    const currentY = scrollYRef.current;
    const topInView = y - currentY;
    const bottomInView = y + rowH - currentY;
    let targetY = currentY;
    if (bottomInView > available) targetY = y + rowH - available;
    else if (topInView < 24) targetY = y - 24;
    if (Math.abs(targetY - currentY) > 2) {
      scrollRef.current.scrollTo({ y: Math.max(0, targetY), animated: true });
    }
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      const height = Math.max(0, Math.round(e.endCoordinates?.height ?? 0));
      keyboardHeightRef.current = height;
      if (focusFieldKey) {
        requestAnimationFrame(() => scrollFieldAboveKeyboard(focusFieldKey, height));
      }
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [focusFieldKey, scrollFieldAboveKeyboard]);

  useEffect(() => {
    if (!focusFieldKey) return;
    const kb = keyboardHeightRef.current;
    if (kb > 0) scrollFieldAboveKeyboard(focusFieldKey, kb);
    else {
      const y = rowYRef.current[focusFieldKey];
      if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - 24), animated: true });
    }
    const t = setTimeout(() => {
      textInputRefs.current[focusFieldKey]?.focus();
    }, 280);
    return () => clearTimeout(t);
  }, [focusFieldKey, scrollFieldAboveKeyboard]);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      onLayout={(e) => {
        viewportHRef.current = e.nativeEvent.layout.height;
      }}
      onScroll={(e) => {
        scrollYRef.current = e.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={16}
    >
      <Text style={[styles.docTitle, { color: colors.text }]}>{document.title}</Text>
      {document.fields.map((f) => {
        const editable = isFieldEditable(editableKeys, f.key);
        if (isLockedIdentityField(f, editable)) return null;
        const val = fieldValues[f.key];
        const focused = focusFieldKey === f.key;
        return (
          <View
            key={f.key}
            style={[
              styles.fieldRow,
              {
                borderColor: focused ? colors.primary : colors.border,
                borderWidth: focused ? 2 : StyleSheet.hairlineWidth,
                borderRadius: focused ? 8 : 0,
                padding: focused ? 8 : 0,
              },
            ]}
            onLayout={(e) => {
              rowYRef.current[f.key] = e.nativeEvent.layout.y;
              rowHRef.current[f.key] = e.nativeEvent.layout.height;
            }}
          >
            <Text style={[styles.label, { color: colors.text }]}>
              {f.label}
              {f.required ? ' *' : ''}
            </Text>
            {f.type === 'checkbox' ? (
              <Switch
                value={isCheckboxChecked(val)}
                onValueChange={(v) => onCheckboxToggle(f.key, v)}
                disabled={!editable}
                trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
                thumbColor={colors.switchThumbAndroid(isCheckboxChecked(val))}
                ios_backgroundColor={colors.switchTrackOff}
              />
            ) : isSignFieldType(f.type) ? (
              <Text
                style={{ color: colors.primary }}
                onPress={() => editable && onFieldPress(f.key, f.type)}
              >
                {hasFieldSignature(val)
                  ? 'Signed ✓'
                  : editable
                    ? 'Tap to sign'
                    : '—'}
              </Text>
            ) : isDateFieldType(f.type) ? (
              <TouchableOpacity
                disabled={!editable}
                onPress={() => onFieldPress(f.key, f.type)}
                accessibilityRole="button"
              >
                <Text style={[styles.dateValue, { color: colors.text }]}>
                  {dateFieldDisplayText(val) || (editable ? 'Tap to choose date' : '—')}
                </Text>
              </TouchableOpacity>
            ) : isChoiceFieldType(f.type) || isMultiChoiceFieldType(f.type) ? (
              <TouchableOpacity
                style={[
                  styles.choiceBtn,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.isDark ? colors.card : '#ffffff',
                  },
                ]}
                disabled={!editable}
                onPress={() => onFieldPress(f.key, f.type)}
                accessibilityRole="button"
              >
                <Text style={{ color: textFieldDisplayValue(val) ? colors.text : colors.textSecondary }}>
                  {textFieldDisplayValue(val) || (editable ? 'Tap to choose' : '—')}
                </Text>
              </TouchableOpacity>
            ) : isTextFieldType(f.type) ? (
              <TextInput
                ref={(node) => {
                  textInputRefs.current[f.key] = node;
                }}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.isDark ? colors.card : '#ffffff',
                  },
                ]}
                editable={editable}
                value={textFieldDisplayValue(val)}
                onChangeText={(t) => onTextChange(f.key, t)}
                onFocus={() => {
                  if (keyboardHeightRef.current > 0) {
                    scrollFieldAboveKeyboard(f.key, keyboardHeightRef.current);
                  }
                }}
                placeholder={f.label}
                placeholderTextColor={colors.textSecondary}
                multiline={isMultilineTextFieldType(f.type)}
                keyboardType={
                  f.type === 'email'
                    ? 'email-address'
                    : f.type === 'phone'
                      ? 'phone-pad'
                      : f.type === 'number'
                        ? 'numeric'
                        : 'default'
                }
                keyboardAppearance={colors.isDark ? 'dark' : 'light'}
                autoComplete={f.type === 'email' ? 'email' : 'name'}
                textContentType={f.type === 'email' ? 'emailAddress' : 'name'}
                importantForAutofill="yes"
              />
            ) : (
              <TextInput
                ref={(node) => {
                  textInputRefs.current[f.key] = node;
                }}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.isDark ? colors.card : '#ffffff',
                  },
                ]}
                editable={editable}
                value={textFieldDisplayValue(val)}
                onChangeText={(t) => onTextChange(f.key, t)}
                onFocus={() => {
                  if (keyboardHeightRef.current > 0) {
                    scrollFieldAboveKeyboard(f.key, keyboardHeightRef.current);
                  }
                }}
                placeholder={f.label}
                placeholderTextColor={colors.textSecondary}
                keyboardAppearance={colors.isDark ? 'dark' : 'light'}
              />
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 12, paddingBottom: 32 },
  docTitle: { fontSize: 16, fontWeight: '600', marginBottom: 12 },
  fieldRow: { marginBottom: 12, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 14, fontWeight: '500', marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  dateValue: { fontSize: 16, paddingVertical: 8 },
  choiceBtn: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
});
