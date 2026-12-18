import React, { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { RuntimeDocument } from '../../types/signature';
import {
  dateFieldDisplayText,
  hasFieldSignature,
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

  useEffect(() => {
    if (!focusFieldKey) return;
    const y = rowYRef.current[focusFieldKey];
    if (y == null || !scrollRef.current) return;
    scrollRef.current.scrollTo({ y: Math.max(0, y - 24), animated: true });
  }, [focusFieldKey]);

  return (
    <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.content}>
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
            }}
          >
            <Text style={[styles.label, { color: colors.text }]}>
              {f.label}
              {f.required ? ' *' : ''}
            </Text>
            {f.type === 'checkbox' ? (
              <Switch
                value={Boolean(val)}
                onValueChange={(v) => onCheckboxToggle(f.key, v)}
                disabled={!editable}
                trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
                thumbColor={colors.switchThumbAndroid(Boolean(val))}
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
                style={[styles.choiceBtn, { borderColor: colors.border }]}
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
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                editable={editable}
                value={textFieldDisplayValue(val)}
                onChangeText={(t) => onTextChange(f.key, t)}
                placeholder={f.label}
                placeholderTextColor={colors.textSecondary}
                multiline={isMultilineTextFieldType(f.type)}
                autoFocus={focused && editable}
                keyboardType={
                  f.type === 'email'
                    ? 'email-address'
                    : f.type === 'phone'
                      ? 'phone-pad'
                      : f.type === 'number'
                        ? 'numeric'
                        : 'default'
                }
                autoComplete={f.type === 'email' ? 'email' : 'name'}
                textContentType={f.type === 'email' ? 'emailAddress' : 'name'}
                importantForAutofill="yes"
              />
            ) : (
              <TextInput
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                editable={editable}
                value={textFieldDisplayValue(val)}
                onChangeText={(t) => onTextChange(f.key, t)}
                placeholder={f.label}
                placeholderTextColor={colors.textSecondary}
                autoFocus={focused && editable}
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
