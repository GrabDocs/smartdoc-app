import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { quoteDisplay, type ReplyTo } from '../../utils/secureChatActions';

const LIGHT_ACCENTS = ['#1D4ED8', '#047857', '#B45309', '#7C3AED', '#BE185D', '#0E7490'];
const DARK_ACCENTS = ['#93C5FD', '#6EE7B7', '#FCD34D', '#C4B5FD', '#F9A8D4', '#67E8F9'];

function accentFor(senderId: number | null, isDark: boolean): string {
  const palette = isDark ? DARK_ACCENTS : LIGHT_ACCENTS;
  return palette[Math.abs(senderId || 0) % palette.length];
}

type Props = {
  reply: ReplyTo;
  currentUserId?: number | string | null;
  /** True when drawn inside the viewer's own blue bubble. */
  own?: boolean;
  onPress?: (messageId: number) => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export default function MessageQuote({ reply, currentUserId, own = false, onPress, onLongPress, disabled, style }: Props) {
  const colors = useThemeColors();
  const display = quoteDisplay(reply, currentUserId);
  const available = display.state === 'available';
  const senderId = reply.available === true ? reply.sender_id : null;
  const accent = !available
    ? own ? 'rgba(255,255,255,0.6)' : colors.textSecondary
    : own ? '#FFFFFF' : accentFor(senderId, colors.isDark);
  const background = own ? 'rgba(0,0,0,0.18)' : colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const textColor = own ? 'rgba(255,255,255,0.92)' : colors.isDark ? '#D1D5DB' : '#374151';
  const tappable = available && !!onPress && !disabled;
  const label = available ? `Reply to ${display.sender}: ${display.text}` : display.text;

  const body = (
    <>
      <View style={[styles.bar, { backgroundColor: accent }]} />
      <View style={styles.body}>
        {available ? (
          <Text style={[styles.sender, { color: accent }]} numberOfLines={1}>
            {display.sender}
          </Text>
        ) : null}
        {display.text ? (
          <View style={styles.textRow}>
            {display.isAttachment ? (
              <Ionicons name="document-attach-outline" size={14} color={textColor} style={styles.icon} />
            ) : null}
            <Text
              style={[styles.text, { color: textColor }, !available && styles.muted]}
              numberOfLines={2}
            >
              {display.text}
            </Text>
          </View>
        ) : null}
      </View>
    </>
  );

  const boxStyle = [styles.box, { backgroundColor: background }, style];
  if (!tappable) {
    return (
      <View style={boxStyle} accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <TouchableOpacity
      style={boxStyle}
      activeOpacity={0.7}
      onPress={() => onPress?.(reply.id)}
      onLongPress={onLongPress}
      delayLongPress={400}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Shows the original message"
    >
      {body}
    </TouchableOpacity>
  );
}

export function ForwardedLabel({ own = false }: { own?: boolean }) {
  const colors = useThemeColors();
  const color = own ? 'rgba(255,255,255,0.85)' : colors.textSecondary;
  return (
    <View style={styles.forwarded}>
      <Ionicons name="arrow-redo" size={12} color={color} />
      <Text style={[styles.forwardedText, { color }]}>Forwarded</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 6,
    minWidth: 140,
  },
  bar: { width: 4 },
  body: { flexShrink: 1, flexGrow: 1, paddingHorizontal: 8, paddingVertical: 5 },
  sender: { fontSize: 13, fontWeight: '600', marginBottom: 1 },
  textRow: { flexDirection: 'row', alignItems: 'flex-start' },
  icon: { marginRight: 4, marginTop: 2 },
  text: { flexShrink: 1, fontSize: 13, lineHeight: 18 },
  muted: { fontStyle: 'italic' },
  forwarded: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2 },
  forwardedText: { fontSize: 12, fontStyle: 'italic' },
});
