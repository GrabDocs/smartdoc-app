/**
 * PreparePropertiesSheet — bottom sheet for field properties.
 *
 * Shows when a field is selected (primarySelectedFieldId non-null).
 * Slides up from the bottom using Reanimated.
 * DocuSign-style: type (read-only with color), label, required toggle,
 * copy/paste, delete.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef } from 'react';
import {
  LayoutChangeEvent,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { PrepareEditorActions, PrepareEditorState } from '../../../hooks/usePrepareEditor';
import { useThemeColors } from '../../../hooks/useThemeColors';
import type { FieldType, WizardField } from '../../../types/signature';
import { FIELD_COLORS } from '../../../utils/fillable';

/** Approximate closed-sheet travel / fallback reserve before first onLayout. */
export const PREPARE_PROPERTIES_SHEET_HEIGHT = 180;

const SHEET_ANIM = {
  duration: 220,
  easing: Easing.out(Easing.cubic),
};

interface Props {
  editor: PrepareEditorState & PrepareEditorActions;
  /** Safe-area inset under the sheet (home indicator). */
  bottomInset?: number;
  /** Report measured sheet height so the canvas can reserve space. */
  onHeightChange?: (height: number) => void;
}

export default function PreparePropertiesSheet({
  editor,
  bottomInset = 0,
  onHeightChange,
}: Props) {
  const colors = useThemeColors();
  const {
    fields,
    primarySelectedFieldId,
    selectedFieldIds,
    updateField,
    softDeleteSelected,
    duplicateSelected,
    paste,
    clipboardCount,
  } = editor;

  const primaryField = primarySelectedFieldId
    ? fields.find((f) => f.id === primarySelectedFieldId)
    : null;

  // Keep last selected field so content stays stable while the sheet closes.
  const lastFieldRef = useRef<WizardField | null>(null);
  if (primaryField) {
    lastFieldRef.current = primaryField;
  }
  const displayField = primaryField ?? lastFieldRef.current;
  const isOpen = !!primaryField;

  const sheetHeight = useSharedValue(PREPARE_PROPERTIES_SHEET_HEIGHT);
  const translateY = useSharedValue(PREPARE_PROPERTIES_SHEET_HEIGHT);

  useEffect(() => {
    translateY.value = withTiming(isOpen ? 0 : sheetHeight.value, SHEET_ANIM);
  }, [isOpen, sheetHeight, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h <= 0) return;
      sheetHeight.value = h;
      onHeightChange?.(h);
      if (!isOpen) {
        translateY.value = h;
      }
    },
    [isOpen, onHeightChange, sheetHeight, translateY],
  );

  const handleLabelChange = useCallback(
    (text: string) => {
      if (!primarySelectedFieldId) return;
      updateField(primarySelectedFieldId, { label: text });
    },
    [primarySelectedFieldId, updateField],
  );

  const handleRequiredToggle = useCallback(
    (val: boolean) => {
      if (!primarySelectedFieldId) return;
      updateField(primarySelectedFieldId, { required: val });
    },
    [primarySelectedFieldId, updateField],
  );

  if (!displayField) return null;

  const fieldColor = FIELD_COLORS[(displayField.type as FieldType)] ?? colors.primary;
  const hasClipboard = clipboardCount > 0;

  return (
    <Animated.View
      style={[
        styles.sheet,
        {
          backgroundColor: colors.background,
          borderTopColor: colors.border ?? '#E5E7EB',
          paddingBottom: Math.max(20, bottomInset + 8),
        },
        animatedStyle,
      ]}
      pointerEvents={isOpen ? 'auto' : 'none'}
      onLayout={handleLayout}
    >
      {/* Handle bar */}
      <View style={styles.handleRow}>
        <View style={[styles.handle, { backgroundColor: colors.textSecondary }]} />
      </View>

      {/* Header row: type chip + actions */}
      <View style={styles.headerRow}>
        {/* Type badge */}
        <View style={[styles.typeBadge, { backgroundColor: `${fieldColor}18`, borderColor: fieldColor }]}>
          <View style={[styles.typeDot, { backgroundColor: fieldColor }]} />
          <Text style={[styles.typeLabel, { color: fieldColor }]}>
            {displayField.type.charAt(0).toUpperCase() + displayField.type.slice(1)}
          </Text>
        </View>

        {/* Selection count */}
        {isOpen && selectedFieldIds.length > 1 && (
          <Text style={[styles.selectionCount, { color: colors.textSecondary }]}>
            {selectedFieldIds.length} selected
          </Text>
        )}

        <View style={styles.spacer} />

        {/* Duplicate / Paste / Delete */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={duplicateSelected}
          disabled={!isOpen}
          accessibilityLabel="Duplicate field"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="copy-outline" size={18} color={colors.text} />
        </TouchableOpacity>
        {hasClipboard && (
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={paste}
            disabled={!isOpen}
            accessibilityLabel="Paste field"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="clipboard-outline" size={18} color={colors.text} />
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={softDeleteSelected}
          disabled={!isOpen}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="trash-outline" size={18} color="#EF4444" />
        </TouchableOpacity>
      </View>

      {/* Label */}
      <View style={styles.row}>
        <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>Label</Text>
        <TextInput
          style={[styles.textInput, { color: colors.text, borderColor: colors.border ?? '#E5E7EB', backgroundColor: colors.background }]}
          value={displayField.label}
          onChangeText={handleLabelChange}
          editable={isOpen}
          placeholder="Field label"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="done"
          maxLength={80}
        />
      </View>

      {/* Required toggle */}
      <View style={styles.toggleRow}>
        <Text style={[styles.toggleLabel, { color: colors.text }]}>Required</Text>
        <Switch
          value={displayField.required}
          onValueChange={handleRequiredToggle}
          disabled={!isOpen}
          accessibilityLabel="Required field"
          style={styles.requiredSwitch}
          trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
          thumbColor={colors.switchThumbAndroid(displayField.required)}
          ios_backgroundColor={colors.switchTrackOff}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
  handleRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    opacity: 0.3,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  typeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  typeLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  selectionCount: {
    fontSize: 12,
  },
  spacer: {
    flex: 1,
  },
  actionBtn: {
    padding: 6,
    borderRadius: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  toggleLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  requiredSwitch: {
    transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }],
  },
  rowLabel: {
    fontSize: 12,
    fontWeight: '500',
    width: 64,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
