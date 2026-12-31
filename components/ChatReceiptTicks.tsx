import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

/**
 * Delivery ticks for an outgoing (blue) chat bubble.
 * Sent/delivered stay white; read turns sky blue so the ticks stay visible
 * without a contrasting pill behind them.
 */
export default function ChatReceiptTicks({ status }: { status?: string | null }) {
  const read = status === 'read';
  const double = read || status === 'delivered';
  return (
    <View style={styles.wrap}>
      <Text style={[styles.tick, read && styles.readTick]}>{double ? '✓✓' : '✓'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    justifyContent: 'center',
  },
  tick: {
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: -1,
    backgroundColor: 'transparent',
  },
  readTick: {
    color: '#7DD3FC',
  },
});
