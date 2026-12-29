import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { maskPhoneNumber } from '../utils/phoneUtils';

const REVEAL_MS = 8000;

function canReveal(phone: string): boolean {
  return Boolean(phone) && !phone.includes('*');
}

/** Masked phone with an eye button that shows the full number for a few seconds. */
export default function MaskedPhone({
  phone,
  color = '#111827',
  muted = '#6B7280',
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
  const [revealed, setRevealed] = useState(false);
  const revealable = canReveal(raw);

  useEffect(() => {
    setRevealed(false);
  }, [raw]);

  useEffect(() => {
    if (!revealed) return undefined;
    const timer = setTimeout(() => setRevealed(false), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealed]);

  if (!raw) return null;

  const shown = revealed && revealable ? raw : maskPhoneNumber(raw);

  return (
    <View style={[styles.row, style]}>
      <Text style={[{ color, fontWeight: '600' }, textStyle]}>{shown}</Text>
      {revealable ? (
        <TouchableOpacity
          onPress={() => setRevealed((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel={revealed ? 'Hide phone number' : 'Show phone number'}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.eye}
        >
          <Ionicons name={revealed ? 'eye-off-outline' : 'eye-outline'} size={18} color={muted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  eye: {
    marginLeft: 6,
    padding: 2,
  },
});
