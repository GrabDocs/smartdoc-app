import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import { ChecklistEditor, Field, useIntakeFormStyles } from '../../../components/intake/IntakeFormParts';
import SaveToDestinationPicker, {
  emptySaveTo,
  saveToFromRecord,
  type SaveToValue,
} from '../../../components/SaveToDestinationPicker';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { apiService } from '../../../services/api';
import type { IntakeTemplate, IntakeTemplateItem } from '../../../types/intake';
import type { IntakeChecklistEditItem } from '../../../utils/intakeSenders';

import AppBackButton, { APP_BACK_BUTTON_SLOT } from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';

export default function EditIntakeTemplateScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const form = useIntakeFormStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const templateId = Number(id);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [industryTag, setIndustryTag] = useState('');
  const [items, setItems] = useState<IntakeChecklistEditItem[]>([{ label: '', description: '', required: true }]);
  const [saveTo, setSaveTo] = useState<SaveToValue>(emptySaveTo());

  const loadTemplate = useCallback(async () => {
    if (!templateId) return;
    setLoading(true);
    try {
      const response = await apiService.getIntakeTemplate(templateId);
      if (response.success && response.template) {
        const t: IntakeTemplate = response.template;
        setName(t.name || '');
        setIndustryTag(t.industry_tag || '');
        setSaveTo(saveToFromRecord(t));
        setItems(
          t.items?.length
            ? t.items.map((i: IntakeTemplateItem) => ({
                label: i.label || '',
                description: i.description || '',
                required: i.required,
              }))
            : [{ label: '', description: '', required: true }],
        );
      } else {
        Alert.alert('Error', response.message || 'Template not found');
        router.back();
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to load template');
      router.back();
    } finally {
      setLoading(false);
    }
  }, [templateId, router]);

  useEffect(() => {
    loadTemplate();
  }, [loadTemplate]);

  const handleSave = async () => {
    const validItems = items.filter((i) => i.label.trim());
    if (!name.trim()) {
      Alert.alert('Error', 'Template name is required');
      return;
    }
    if (validItems.length === 0) {
      Alert.alert('Error', 'Add at least one checklist item');
      return;
    }
    setSaving(true);
    try {
      const response = await apiService.updateIntakeTemplate(templateId, {
        name: name.trim(),
        industry_tag: industryTag.trim() || null,
        items: validItems.map((i) => ({
          label: i.label.trim(),
          description: i.description.trim() || null,
          required: i.required,
        })),
        destination_folder_id: saveTo.destination_folder_id,
        save_to_type: saveTo.save_to_type,
        save_to_connection_id: saveTo.save_to_connection_id,
        save_to_external_folder_id: saveTo.save_to_external_folder_id,
        save_to_external_folder_path: saveTo.save_to_external_folder_path,
      });
      if (response.success) {
        if (response.unchanged || response.already_exists) {
          Alert.alert(
            'Already saved',
            response.message || 'No changes were made — this template is already saved.',
          );
          return;
        }
        Alert.alert('Saved', 'Template updated');
        router.back();
      } else {
        Alert.alert('Error', response.message || 'Failed to update template');
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update template');
    } finally {
      setSaving(false);
    }
  };

  const dynamicStyles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: 16,
      backgroundColor: colors.headerBackground,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    linkText: { fontSize: 16, color: colors.tint, fontWeight: '700' },
    saveButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    content: { padding: 16, paddingBottom: 40 },
  }), [colors]);

  if (loading) {
    return (
      <SafeAreaView style={dynamicStyles.container}>
        <View style={dynamicStyles.header}>
          <AppBackButton />
          <AppHeaderTitle>Edit template</AppHeaderTitle>
          <View style={{ width: APP_BACK_BUTTON_SLOT }} />
        </View>
        <View style={dynamicStyles.center}>
          <ActivityIndicator size="large" color="#007AFF" />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={dynamicStyles.container}>
      <View style={dynamicStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Edit template</AppHeaderTitle>
        <FeedbackTouchable style={dynamicStyles.saveButton} onPress={handleSave} disabled={saving} loading={saving} spinnerColor={colors.tint}>
          <Text style={dynamicStyles.linkText}>Save</Text>
        </FeedbackTouchable>
      </View>

      <ScrollView
        contentContainerStyle={dynamicStyles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={form.card}>
          <Field label="Template name" required>
            <TextInput style={form.input} value={name} onChangeText={setName} />
          </Field>
          <Field label="Industry (optional)">
            <TextInput
              style={form.input}
              value={industryTag}
              onChangeText={setIndustryTag}
              placeholder="e.g. accounting"
              placeholderTextColor={colors.textSecondary}
            />
          </Field>
        </View>

        <View style={form.card}>
          <Text style={[form.cardTitle, { marginBottom: 12 }]}>Checklist</Text>
          <ChecklistEditor items={items} onChange={setItems} />
        </View>

        <View style={form.card}>
          <Text style={form.label}>Where files go</Text>
          <SaveToDestinationPicker value={saveTo} onChange={setSaveTo} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
