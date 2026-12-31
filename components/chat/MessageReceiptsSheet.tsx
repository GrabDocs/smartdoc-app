import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService as api } from '../../services/api';
import UserAvatar from '../UserAvatar';

export type MessageReceiptRecipient = {
  user_id: number;
  display_name: string;
  username?: string | null;
  status: 'sent' | 'delivered' | 'read';
  delivered_at?: string | null;
  read_at?: string | null;
};

export type MessageReceiptsPayload = {
  message_id: number;
  chat_id: number;
  receipt_status: 'sent' | 'delivered' | 'read';
  receipt_counts: { read: number; delivered: number; total: number };
  recipients: MessageReceiptRecipient[];
};

type Props = {
  visible: boolean;
  chatId: number | null;
  messageId: number | null;
  /** Bump to refetch while open (e.g. on chat_receipts_updated). */
  refreshToken?: number;
  onClose: () => void;
};

function formatReceiptTime(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function RecipientRow({
  item,
  time,
  colors,
}: {
  item: MessageReceiptRecipient;
  time?: string | null;
  colors: ReturnType<typeof useThemeColors>;
}) {
  const subtitle = formatReceiptTime(time);
  return (
    <View style={styles.row}>
      <UserAvatar
        person={{ id: item.user_id, name: item.display_name, username: item.username }}
        size={28}
      />
      <View style={styles.rowBody}>
        <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
          {item.display_name || item.username || 'Unknown'}
        </Text>
        {!!subtitle && (
          <Text style={[styles.time, { color: colors.textSecondary }]}>{subtitle}</Text>
        )}
      </View>
    </View>
  );
}

export default function MessageReceiptsSheet({
  visible,
  chatId,
  messageId,
  refreshToken = 0,
  onClose,
}: Props) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<MessageReceiptsPayload | null>(null);

  const load = useCallback(async () => {
    if (!chatId || !messageId) return;
    setLoading(true);
    setError(null);
    try {
      const data = (await api.getMessageReceipts(chatId, messageId)) as {
        success?: boolean;
        error?: string;
        message_id?: number;
        chat_id?: number;
        receipt_status?: MessageReceiptsPayload['receipt_status'];
        receipt_counts?: MessageReceiptsPayload['receipt_counts'];
        recipients?: MessageReceiptRecipient[];
      };
      if (!data?.success) {
        setError(data?.error || 'Could not load message info');
        setPayload(null);
        return;
      }
      setPayload({
        message_id: data.message_id ?? messageId,
        chat_id: data.chat_id ?? chatId,
        receipt_status: data.receipt_status || 'sent',
        receipt_counts: data.receipt_counts || { read: 0, delivered: 0, total: 0 },
        recipients: Array.isArray(data.recipients) ? data.recipients : [],
      });
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || 'Could not load message info');
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [chatId, messageId]);

  useEffect(() => {
    if (!visible || !chatId || !messageId) {
      if (!visible) {
        setPayload(null);
        setError(null);
      }
      return;
    }
    void load();
  }, [visible, chatId, messageId, refreshToken, load]);

  const sections = useMemo(() => {
    const recipients = payload?.recipients || [];
    const pending = recipients.filter((r) => r.status === 'sent');
    const read = recipients.filter((r) => r.status === 'read');
    const deliveredEmpty =
      recipients.length === 0
        ? 'No other recipients'
        : pending.length > 0
          ? read.length > 0
            ? 'Some people have not received this yet'
            : 'No one has received this yet'
          : 'Everyone who received it has already read it';
    return {
      read,
      delivered: recipients.filter((r) => r.status === 'delivered'),
      pending,
      readEmpty: recipients.length === 0 ? 'No other recipients' : 'No one has read this yet',
      deliveredEmpty,
    };
  }, [payload]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableOpacity style={styles.scrim} activeOpacity={1} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.background,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>Message info</Text>
            <TouchableOpacity onPress={onClose} accessibilityLabel="Close" hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>

          {loading && !payload ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : error && !payload ? (
            <View style={styles.centered}>
              <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>{error}</Text>
              <TouchableOpacity onPress={() => void load()} style={{ marginTop: 12 }}>
                <Text style={{ color: colors.primary, fontWeight: '600' }}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
            >
              <Section
                title="Read"
                count={sections.read.length}
                empty={sections.readEmpty}
                colors={colors}
              >
                {sections.read.map((r) => (
                  <RecipientRow key={`r-${r.user_id}`} item={r} time={r.read_at} colors={colors} />
                ))}
              </Section>

              <Section
                title="Delivered"
                count={sections.delivered.length}
                empty={sections.deliveredEmpty}
                colors={colors}
                hideWhenEmpty={sections.pending.length === 0 && sections.read.length > 0}
              >
                {sections.delivered.map((r) => (
                  <RecipientRow
                    key={`d-${r.user_id}`}
                    item={r}
                    time={r.delivered_at}
                    colors={colors}
                  />
                ))}
              </Section>

              {sections.pending.length > 0 ? (
                <Section
                  title="Not delivered yet"
                  count={sections.pending.length}
                  colors={colors}
                >
                  {sections.pending.map((r) => (
                    <RecipientRow key={`p-${r.user_id}`} item={r} colors={colors} />
                  ))}
                </Section>
              ) : null}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

function Section({
  title,
  count,
  empty,
  colors,
  hideWhenEmpty,
  children,
}: {
  title: string;
  count: number;
  empty?: string;
  colors: ReturnType<typeof useThemeColors>;
  hideWhenEmpty?: boolean;
  children: React.ReactNode;
}) {
  if (hideWhenEmpty && count === 0) return null;
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
        {title}
        {count > 0 ? ` · ${count}` : ''}
      </Text>
      {count === 0 ? (
        empty ? (
          <Text style={[styles.empty, { color: colors.textSecondary }]}>{empty}</Text>
        ) : null
      ) : (
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  scrim: {
    flex: 1,
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: '70%',
    minHeight: 220,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
    gap: 8,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 16,
  },
  centered: {
    paddingVertical: 40,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  section: {
    gap: 4,
  },
  // Subheading: smaller than title (18)
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  // Inner text: smaller than subheading (12)
  empty: {
    fontSize: 11,
    paddingVertical: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    gap: 10,
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 11,
    fontWeight: '600',
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 11,
    fontWeight: '500',
  },
  time: {
    fontSize: 10,
    marginTop: 1,
  },
});
