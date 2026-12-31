import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

/**
 * Delivery ticks for an outgoing (blue) chat bubble.
 * No plain foreground color stands out from white on that blue, so Read inverts
 * the ticks into a white pill.
 */
export default function ChatReceiptTicks({ status }: { status?: string | null }) {
  const read = status === 'read';
  const double = read || status === 'delivered';
  return (
    <View style={[styles.wrap, read && styles.readWrap]}>
      <Text style={[styles.tick, read && styles.readTick]}>{double ? '✓✓' : '✓'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 4,
    borderRadius: 9,
    justifyContent: 'center',
  },
  readWrap: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 5,
  },
  tick: {
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  readTick: {
    color: '#0050B3',
  },
});
