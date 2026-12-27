/**
 * Field types to add, shown under the page while no field is selected.
 * Pick one, then tap the page. Every type is visible without scrolling.
 */

import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TouchableOpacity } from 'react-native-gesture-handler';
import type { PrepareEditorActions, PrepareEditorState } from '../../../hooks/usePrepareEditor';
import { useThemeColors } from '../../../hooks/useThemeColors';
import type { FieldType } from '../../../types/signature';
import { FIELD_COLORS, FIELD_ICONS, FIELD_TYPES } from '../../../utils/fillable';
import { fieldTypeLabel } from '../../../utils/signatureFieldAssign';

const ADD_PHRASES: Record<FieldType, string> = {
  signature: 'a signature',
  initials: 'initials',
  date: 'a date',
  text: 'a text box',
  firstname: 'a first name',
  lastname: 'a last name',
  checkbox: 'a checkbox',
};

interface Props {
  editor: PrepareEditorState & PrepareEditorActions;
}

export default function PrepareFieldTray({ editor }: Props) {
  const colors = useThemeColors();
  const { prepareTool, setPrepareTool, fields } = editor;
  const armed = prepareTool === 'cursor' ? null : prepareTool;

  const prompt = armed
    ? `Now tap the page to add ${ADD_PHRASES[armed]}.`
    : fields.length
      ? 'Add another field, or tap one on the page to change it.'
      : 'Pick what the signer should fill in.';

  return (
    <View>
      <View style={styles.promptRow}>
        <Text
          style={[styles.prompt, { color: colors.text, fontWeight: armed ? '700' : '400' }]}
          accessibilityLiveRegion="polite"
        >
          {prompt}
        </Text>
        {armed ? (
          <TouchableOpacity
            onPress={() => setPrepareTool('cursor')}
            style={styles.cancel}
            accessibilityRole="button"
          >
            <Text style={[styles.cancelText, { color: colors.tint }]}>Cancel</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <View style={styles.grid}>
        {FIELD_TYPES.map((type) => {
          const active = armed === type;
          const color = FIELD_COLORS[type];
          return (
            <View key={type} style={styles.cell}>
              <TouchableOpacity
                onPress={() => setPrepareTool(active ? 'cursor' : type)}
                style={[
                  styles.tool,
                  {
                    borderColor: active ? color : colors.border,
                    backgroundColor: active ? color : colors.card,
                  },
                ]}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Add ${ADD_PHRASES[type]}`}
                accessibilityState={{ selected: active }}
              >
                <Ionicons
                  name={FIELD_ICONS[type] as keyof typeof Ionicons.glyphMap}
                  size={20}
                  color={active ? '#fff' : color}
                />
                <Text
                  style={[styles.toolText, { color: active ? '#fff' : colors.text }]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  {fieldTypeLabel(type)}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  promptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
    gap: 8,
  },
  prompt: { flex: 1, fontSize: 15, lineHeight: 20 },
  cancel: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  cancelText: { fontSize: 15, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 10 },
  cell: { width: '25%', padding: 4 },
  tool: {
    height: 54,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  toolText: { fontSize: 13, fontWeight: '500' },
});
