import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { meetingPollList } from '../../../services/meetingPollApi';
import { persistentBottomNavContentPad } from '../../../utils/persistentBottomNavInset';

type PollRow = {
  id: number;
  title: string;
  status: string;
  phase: string;
  option_count: number;
  ballot_count: number;
  invitee_count: number;
};

type ListView = 'active' | 'archive';

function pollLabel(poll: PollRow) {
  if (poll.status === 'confirmed') return 'Scheduled';
  if (poll.status === 'cancelled') return 'Cancelled';
  if (poll.phase === 'awaiting_host_decision') return 'Waiting for you';
  return 'Voting open';
}

export default function MeetingPollListScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom);
  const [view, setView] = useState<ListView>('active');
  const [rows, setRows] = useState<PollRow[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [archiveCount, setArchiveCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await meetingPollList(view);
      setRows(data.polls || []);
      setActiveCount(data.active_count || 0);
      setArchiveCount(data.archive_count || 0);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [view]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.text }]}>Meeting polls</Text>
        <TouchableOpacity onPress={() => router.push('/calendar/meeting-poll/create')}>
          <Ionicons name="add" size={28} color={colors.primary} />
        </TouchableOpacity>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {([
          { id: 'active' as const, label: 'Active', count: activeCount },
          { id: 'archive' as const, label: 'Archive', count: archiveCount },
        ]).map((tab) => {
          const selected = view === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[
                styles.tab,
                {
                  backgroundColor: selected ? colors.primary : colors.card || colors.background,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setView(tab.id)}
            >
              <Text style={{ color: selected ? '#fff' : colors.text, fontSize: 14, fontWeight: '600' }}>
                {tab.label} {tab.count}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
      ) : rows.length === 0 ? (
        <View style={[styles.empty, { paddingBottom: listBottomPad }]}>
          <View style={[styles.emptyIcon, { backgroundColor: `${colors.primary}14` }]}>
            <Ionicons name={view === 'archive' ? 'archive-outline' : 'people-outline'} size={36} color={colors.primary} />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            {view === 'archive' ? 'No finished polls' : 'No open polls'}
          </Text>
          <Text style={[styles.emptyBody, { color: colors.textSecondary }]}>
            {view === 'archive'
              ? 'A poll moves here when you schedule it or cancel it.'
              : activeCount === 0 && archiveCount === 0
                ? 'Propose times and find one that works for everyone.'
                : 'Scheduled and cancelled polls are in Archive.'}
          </Text>
          {view === 'active' && activeCount === 0 && archiveCount === 0 ? (
            <TouchableOpacity
              style={[styles.emptyBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.push('/calendar/meeting-poll/create')}
              accessibilityRole="button"
              accessibilityLabel="Create your first poll"
            >
              <Ionicons name="add" size={22} color="#fff" />
              <Text style={styles.emptyBtnText}>Create your first poll</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={{ padding: 16, paddingBottom: listBottomPad }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card || colors.background }]}
              onPress={() => router.push(`/calendar/meeting-poll/${item.id}`)}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>{item.title}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 4 }}>
                {pollLabel(item)} · {item.option_count} times · {item.ballot_count} ballots
              </Text>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  title: { fontSize: 18, fontWeight: '700' },
  tabs: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  tab: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  cardTitle: { fontSize: 16, fontWeight: '600' },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 24,
  },
  emptyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  emptyBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
});
