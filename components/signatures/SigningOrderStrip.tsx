import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';

interface Props {
  /** Routing step (parallel cosigners share one step). */
  position?: number;
  total?: number;
  isMyTurn?: boolean;
  /** Other signers sharing this step. */
  peerCount?: number;
}

export default function SigningOrderStrip({ position, total, isMyTurn, peerCount = 0 }: Props) {
  const colors = useThemeColors();
  if (!total || total <= 1) return null;
  const parallel = peerCount > 0 ? ' · parallel' : '';
  return (
    <View style={[styles.strip, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.text, { color: isMyTurn ? colors.primary : colors.textSecondary }]}>
        {isMyTurn
          ? `Your turn · Step ${position ?? '?'} of ${total}${parallel}`
          : `Waiting · Step ${position ?? '?'} of ${total}${parallel}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
