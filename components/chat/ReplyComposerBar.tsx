import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { ReplyTo } from '../../utils/secureChatActions';
import MessageQuote from './MessageQuote';

type Props = {
  reply: ReplyTo | null;
  currentUserId?: number | string | null;
  onCancel: () => void;
  onPress?: (messageId: number) => void;
};

export default function ReplyComposerBar({ reply, currentUserId, onCancel, onPress }: Props) {
  const colors = useThemeColors();
  if (!reply) return null;
  return (
    <View style={styles.row}>
      <MessageQuote reply={reply} currentUserId={currentUserId} onPress={onPress} style={styles.quote} />
      <TouchableOpacity
        onPress={onCancel}
        hitSlop={10}
        style={styles.cancel}
        accessibilityRole="button"
        accessibilityLabel="Cancel reply"
      >
        <Ionicons name="close-circle" size={22} color={colors.textSecondary} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 6, gap: 8 },
  quote: { flex: 1, marginBottom: 0 },
  cancel: { padding: 4 },
});
