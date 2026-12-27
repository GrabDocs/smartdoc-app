/** Cancel / title / Save sheet used by the Intake edit and template forms. */

import React from 'react';
import { Modal, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import { FeedbackTouchable } from '../FeedbackTouchable';

interface Props {
  title: string;
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
  children: React.ReactNode;
}

export default function IntakeSheet({ title, saving, onCancel, onSave, children }: Props) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colors.background }}
        edges={['left', 'right', 'bottom']}
      >
        <View
          style={[
            styles.header,
            {
              paddingTop: Platform.OS === 'android' ? insets.top : 0,
              backgroundColor: colors.headerBackground,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity onPress={onCancel} style={styles.side} accessibilityRole="button">
            <Text style={[styles.action, { color: colors.text }]}>Cancel</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {title}
          </Text>
          <FeedbackTouchable
            onPress={onSave}
            loading={saving}
            spinnerColor={colors.tint}
            style={[styles.side, { alignItems: 'flex-end' }]}
            accessibilityRole="button"
          >
            <Text style={[styles.action, { color: colors.tint, fontWeight: '700' }]}>Save</Text>
          </FeedbackTouchable>
        </View>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {children}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  side: { minWidth: 70, minHeight: 54, justifyContent: 'center' },
  action: { fontSize: 16 },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  content: { padding: 16, paddingBottom: 40 },
});
