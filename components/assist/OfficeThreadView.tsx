import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useScreenPalette } from '../ui/screenKit';
import { formatAssistWhen, readableEmailBody } from '../../utils/assistOfficeUi';
import { maskTranscriptPhones } from '../../utils/phoneUtils';

type Message = {
  id?: number;
  direction?: string;
  body?: string | null;
  created_at?: string | null;
};

export default function OfficeThreadView({
  messages,
  email,
}: {
  messages: Message[];
  email?: boolean;
}) {
  const palette = useScreenPalette();
  if (!messages.length) {
    return <Text style={{ color: palette.muted }}>No messages in this thread yet.</Text>;
  }
  return (
    <ScrollView contentContainerStyle={styles.list}>
      {messages.map((message, index) => {
        const outbound = String(message.direction || '').toLowerCase() === 'outbound';
        const body = maskTranscriptPhones(email ? readableEmailBody(message.body) : String(message.body || ''));
        return (
          <View
            key={message.id ?? index}
            style={[
              styles.bubble,
              outbound ? styles.outbound : styles.inbound,
              { backgroundColor: outbound ? palette.tint : palette.card, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.meta, { color: palette.muted }]}>
              {outbound ? 'Office Assistant' : 'Customer'}
              {message.created_at ? ` · ${formatAssistWhen(message.created_at)}` : ''}
            </Text>
            <Text style={{ color: palette.text, lineHeight: 20 }}>{body || '(empty message)'}</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 10, paddingBottom: 32 },
  bubble: { borderWidth: 1, borderRadius: 14, padding: 12, maxWidth: '92%' },
  inbound: { alignSelf: 'flex-start' },
  outbound: { alignSelf: 'flex-end' },
  meta: { fontSize: 12, marginBottom: 6 },
});
