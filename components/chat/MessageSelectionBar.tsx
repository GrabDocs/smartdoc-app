import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';

type Props = {
  count: number;
  canCopy: boolean;
  canForward: boolean;
  onCancel: () => void;
  onCopy: () => void;
  onForward: () => void;
};

export default function MessageSelectionBar({ count, canCopy, canForward, onCancel, onCopy, onForward }: Props) {
  const colors = useThemeColors();
  const action = (icon: keyof typeof Ionicons.glyphMap, label: string, a11y: string, onPress: () => void, color: string) => (
    <TouchableOpacity
      style={styles.action}
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={a11y}
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={[styles.bar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
      {action('close', 'Cancel', 'Cancel selection', onCancel, colors.text)}
      <Text
        style={[styles.count, { color: colors.text }]}
        numberOfLines={1}
        accessibilityLiveRegion="polite"
      >
        {count} selected
      </Text>
      {canCopy ? action('copy-outline', 'Copy', `Copy ${count} selected`, onCopy, colors.tint) : null}
      {canForward ? action('arrow-redo-outline', 'Forward', `Forward ${count} selected`, onForward, colors.tint) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 56,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  count: { flex: 1, fontSize: 14, fontWeight: '600', textAlign: 'center' },
  action: { alignItems: 'center', justifyContent: 'center', minWidth: 56, paddingVertical: 2, gap: 2 },
  actionText: { fontSize: 12, fontWeight: '500' },
});
