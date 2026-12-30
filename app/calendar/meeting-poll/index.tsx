import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderIcon, { appHeaderButtonStyle } from '../../../components/AppHeaderIcon';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import {
  Badge,
  Card,
  EmptyState,
  kitStyles,
  ListRow,
  Notice,
  Segmented,
  useScreenPalette,
} from '../../../components/ui/screenKit';
import { PlanFeatureGate } from '../../../components/PlanUpgradeNotice';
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

function pollStatus(poll: PollRow): { label: string; tone: 'muted' | 'accent' | 'success' | 'warning' } {
  if (poll.status === 'confirmed') return { label: 'Scheduled', tone: 'success' };
  if (poll.status === 'cancelled') return { label: 'Canceled', tone: 'muted' };
  if (poll.phase === 'awaiting_host_decision') return { label: 'Choose a time', tone: 'warning' };
  return { label: 'Voting open', tone: 'accent' };
}

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`;
}

function MeetingPollListScreen() {
  const palette = useScreenPalette();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<ListView>('active');
  const [rows, setRows] = useState<PollRow[] | null>(null);
  const [counts, setCounts] = useState<{ active: number; archive: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await meetingPollList(view);
      if (request !== requestRef.current) return;
      setRows(data.polls || []);
      setCounts({ active: data.active_count || 0, archive: data.archive_count || 0 });
      setFailed(false);
    } catch {
      if (request === requestRef.current) setFailed(true);
    }
  }, [view]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const changeView = (next: ListView) => {
    if (next === view) return;
    setRows(null);
    setFailed(false);
    setView(next);
  };

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const createPoll = () => router.push('/calendar/meeting-poll/create');
  const noPolls = counts !== null && counts.active === 0 && counts.archive === 0;

  const renderList = () => {
    if (!rows) {
      return failed ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Polls didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => { setFailed(false); void load(); }}
          palette={palette}
        />
      ) : <ActivityIndicator style={kitStyles.loading} color={palette.accent} />;
    }
    return (
      <>
        {failed ? <Notice text="Couldn't refresh your polls." actionLabel="Try again" onAction={() => void refresh()} palette={palette} /> : null}
        {rows.length > 0 ? (
          <Card palette={palette}>
            {rows.map((poll, index) => {
              const status = pollStatus(poll);
              return (
                <ListRow
                  key={poll.id}
                  first={index === 0}
                  title={poll.title}
                  detail={`${plural(poll.option_count, 'time')} · ${plural(poll.ballot_count, 'response')}`}
                  onPress={() => router.push(`/calendar/meeting-poll/${poll.id}`)}
                  trailing={<Badge label={status.label} tone={status.tone} palette={palette} />}
                  palette={palette}
                />
              );
            })}
          </Card>
        ) : view === 'archive' ? (
          <EmptyState icon="archive-outline" title="No finished polls" body="A poll moves here once you schedule or cancel it." palette={palette} />
        ) : (
          <EmptyState
            icon="people-outline"
            title={noPolls ? 'No polls yet' : 'No open polls'}
            body={noPolls ? 'Suggest a few times and find one that works for everyone.' : 'Scheduled and canceled polls are in Archive.'}
            actionLabel="Create a poll"
            onAction={createPoll}
            palette={palette}
          />
        )}
      </>
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[kitStyles.flex, { backgroundColor: palette.screen }]}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Meeting polls</AppHeaderTitle>
        <TouchableOpacity style={appHeaderButtonStyle} onPress={createPoll} accessibilityRole="button" accessibilityLabel="Create a poll">
          <AppHeaderIcon name="add" color={palette.accent} />
        </TouchableOpacity>
      </View>
      <View style={styles.tabs}>
        <Segmented
          options={[
            { key: 'active' as const, label: counts ? `Active (${counts.active})` : 'Active' },
            { key: 'archive' as const, label: counts ? `Archive (${counts.archive})` : 'Archive' },
          ]}
          value={view}
          onChange={changeView}
          palette={palette}
        />
      </View>
      <ScrollView
        style={kitStyles.flex}
        contentContainerStyle={[kitStyles.content, { paddingBottom: persistentBottomNavContentPad(insets.bottom) }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[palette.fill]} />}
      >
        {renderList()}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function MeetingPollListRoute() {
  return (
    <PlanFeatureGate feature="feature_meeting_polls" title="Meeting polls">
      <MeetingPollListScreen />
    </PlanFeatureGate>
  );
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: 16, paddingBottom: 8 },
});
