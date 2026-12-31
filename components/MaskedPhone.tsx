import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

/** Full phone number display. */
export default function MaskedPhone({
  phone,
  color = '#111827',
  textStyle,
  style,
}: {
  phone?: string | null;
  color?: string;
  muted?: string;
  textStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
}) {
  const raw = String(phone ?? '').trim();
  if (!raw) return null;

  return (
    <View style={[styles.row, style]}>
      <Text style={[{ color, fontWeight: '600' }, textStyle]}>{raw}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
});
