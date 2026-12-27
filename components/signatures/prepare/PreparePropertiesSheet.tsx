/**
 * Settings for the selected field: label, required, duplicate, delete.
 * Takes the place of the field tray while something is selected.
 */

import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { TouchableOpacity } from 'react-native-gesture-handler';
import type { PrepareEditorActions, PrepareEditorState } from '../../../hooks/usePrepareEditor';
import { useThemeColors } from '../../../hooks/useThemeColors';
import type { FieldType } from '../../../types/signature';
import { FIELD_COLORS, FIELD_ICONS } from '../../../utils/fillable';
import { fieldTypeLabel } from '../../../utils/signatureFieldAssign';

interface Props {
  editor: PrepareEditorState & PrepareEditorActions;
}

export default function PreparePropertiesSheet({ editor }: Props) {
  const colors = useThemeColors();
  const {
    fields,
    primarySelectedFieldId,
    selectedFieldIds,
    updateField,
    softDeleteSelected,
    duplicateSelected,
    clearSelection,
  } = editor;

  const field = fields.find((f) => f.id === primarySelectedFieldId);
  if (!field) return null;

  const type = field.type as FieldType;
  const several = selectedFieldIds.length > 1;

  const action = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    color: string,
    onPress: () => void,
  ) => (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.action, { borderColor: colors.border }]}
      accessibilityRole="button"
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.panel}>
      <View style={styles.titleRow}>
        <Ionicons
          name={(FIELD_ICONS[type] ?? 'document-outline') as keyof typeof Ionicons.glyphMap}
          size={20}
          color={FIELD_COLORS[type] ?? colors.tint}
        />
        <Text style={[styles.title, { color: colors.text }]}>
          {several ? `${selectedFieldIds.length} fields selected` : fieldTypeLabel(field.type)}
        </Text>
        <TouchableOpacity
          onPress={clearSelection}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Close field settings"
        >
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>

      {several ? null : (
        <>
          <TextInput
            key={field.id}
            style={[
              styles.input,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.background },
            ]}
            value={field.label}
            onChangeText={(label) => updateField(field.id, { label })}
            placeholder="Label, for example Client signature"
            placeholderTextColor={colors.textSecondary}
            returnKeyType="done"
            maxLength={80}
            accessibilityLabel="Field label"
          />
          <View style={styles.requiredRow}>
            <Text style={[styles.required, { color: colors.text }]}>
              Signer must fill this in
            </Text>
            <Switch
              value={field.required}
              onValueChange={(required) => updateField(field.id, { required })}
              accessibilityLabel="Signer must fill this in"
              trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
              thumbColor={colors.switchThumbAndroid(field.required)}
              ios_backgroundColor={colors.switchTrackOff}
            />
          </View>
        </>
      )}

      <View style={styles.actions}>
        <View style={styles.actionCell}>
          {action('copy-outline', 'Duplicate', colors.text, duplicateSelected)}
        </View>
        <View style={styles.actionCell}>
          {action('trash-outline', 'Delete', colors.error, softDeleteSelected)}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  title: { flex: 1, fontSize: 17, fontWeight: '700' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    minHeight: 44,
  },
  requiredRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12 },
  required: { flex: 1, fontSize: 15 },
  actions: { flexDirection: 'row', gap: 8, paddingBottom: 4 },
  actionCell: { flex: 1 },
  action: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  actionText: { fontSize: 15, fontWeight: '600' },
});
