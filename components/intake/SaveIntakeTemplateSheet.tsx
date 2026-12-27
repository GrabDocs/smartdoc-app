/** Save a checklist as a reusable Intake template. Mount it to open it. */

import React, { useState } from 'react';
import { Alert, Text, TextInput } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService } from '../../services/api';
import type { SaveToValue } from '../SaveToDestinationPicker';
import { Field, useIntakeFormStyles } from './IntakeFormParts';
import IntakeSheet from './IntakeSheet';

interface Props {
  defaultName?: string;
  items: { label: string; description?: string | null; required: boolean }[];
  saveTo?: SaveToValue;
  onClose: () => void;
  onSaved?: () => void;
}

export default function SaveIntakeTemplateSheet({
  defaultName = '',
  items,
  saveTo,
  onClose,
  onSaved,
}: Props) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  const [name, setName] = useState(defaultName);
  const [industry, setIndustry] = useState('');
  const [saving, setSaving] = useState(false);
  const valid = items.filter((i) => i.label.trim());

  const save = async () => {
    if (!name.trim()) {
      Alert.alert('Name the template', 'Enter a template name.');
      return;
    }
    setSaving(true);
    try {
      const response = await apiService.createIntakeTemplate({
        name: name.trim(),
        industry_tag: industry.trim() || null,
        items: valid.map((i) => ({
          label: i.label.trim(),
          description: i.description?.trim() || null,
          required: i.required,
        })),
        ...(saveTo ?? {}),
      });
      if (!response.success) {
        Alert.alert('Error', response.message || 'Failed to save template');
        return;
      }
      onClose();
      onSaved?.();
      if (response.already_exists || response.unchanged) {
        Alert.alert('Already saved', response.message || 'This template is already saved.');
      } else {
        Alert.alert('Saved', 'Template saved');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  };

  return (
    <IntakeSheet title="Save as template" saving={saving} onCancel={onClose} onSave={save}>
      <Field label="Template name" required>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="e.g. Individual tax return"
          placeholderTextColor={colors.textSecondary}
          autoFocus
        />
      </Field>
      <Field label="Industry (optional)">
        <TextInput
          style={styles.input}
          value={industry}
          onChangeText={setIndustry}
          placeholder="e.g. accounting"
          placeholderTextColor={colors.textSecondary}
        />
      </Field>
      <Text style={styles.help}>
        Saves the {valid.length === 1 ? '1 document' : `${valid.length} documents`} on this checklist.
      </Text>
    </IntakeSheet>
  );
}
