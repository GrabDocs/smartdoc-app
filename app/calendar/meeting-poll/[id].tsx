import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../components/PlanUpgradeNotice';
import MeetingPollResultsViews from '../../../components/meeting/MeetingPollResultsViews';
import {
  Badge,
  Card,
  DetailRow,
  EmptyState,
  fieldStyle,
  kitStyles,
  ListRow,
  Notice,
  PrimaryButton,
  SectionHeader,
  Sheet,
  SheetAction,
  TextAction,
  useScreenPalette,
} from '../../../components/ui/screenKit';
import {
  meetingPollBulkReconsider,
  meetingPollCancel,
  meetingPollConfirm,
  meetingPollExtendDeadline,
  meetingPollGet,
  meetingPollIndividualReconsider,
  meetingPollInvite,
  meetingPollRemoveInvitees,
  meetingPollResendInvitees,
  meetingPollRotateShareLink,
} from '../../../services/meetingPollApi';
import { getDeviceIanaTimezone } from '../../../utils/calendarTime';
import {
  chartRows,
  displayOptions,
  formatAvailabilityLabel,
} from '../../../utils/meetingPollResults';

/** Opening an alert while a sheet is still closing drops the alert on iOS. */
const SHEET_CLOSE_MS = 350;

const PHASES: Record<string, { label: string; tone: 'muted' | 'accent' | 'success' | 'warning' }> = {
  voting_open: { label: 'Voting open', tone: 'accent' },
  awaiting_host_decision: { label: 'Voting closed', tone: 'warning' },
  confirmed: { label: 'Time confirmed', tone: 'success' },
  cancelled: { label: 'Canceled', tone: 'muted' },
};

function sameYear(values: (string | null | undefined)[]) {
  const years = new Set<string>();
  for (const raw of values) {
    if (!raw) continue;
    const m = String(raw).match(/^(\d{4})/);
    if (m) years.add(m[1]);
    if (years.size > 1) return false;
  }
  return true;
}

function formatLocal(iso: string, omitYear = false) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(omitYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatAnswer(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'string') return value || '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((v) => formatAnswer(v)).join(', ');
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function errorText(e: any): string {
  return e?.response?.data?.error || 'Check your connection and try again.';
}

function MeetingPollDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pollId = Number(id);
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
  const [poll, setPoll] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteeMenu, setInviteeMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [extendAt, setExtendAt] = useState<Date | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  const omitYear = useMemo(
    () => sameYear([...(poll?.options || []).map((o: any) => o.start_time), poll?.closes_at]),
    [poll?.options, poll?.closes_at],
  );
  const extendFloor = useMemo(() => {
    const now = new Date();
    if (poll?.phase === 'voting_open' && poll?.closes_at) {
      const later = new Date(new Date(poll.closes_at).getTime() + 60_000);
      return later > now ? later : now;
    }
    return now;
  }, [poll?.phase, poll?.closes_at]);
  const extendCeiling = useMemo(() => {
    let latest = 0;
    for (const option of poll?.options || []) {
      const start = new Date(option.start_time).getTime();
      if (start > latest) latest = start;
    }
    return latest ? new Date(latest - 60_000) : null;
  }, [poll?.options]);
  const canExtendClose = Boolean(extendCeiling && extendFloor.getTime() <= extendCeiling.getTime());

  const visibleOptions = useMemo(
    () =>
      displayOptions(poll?.options || [], {
        status: poll?.status,
        winningOptionId: poll?.winning_option_id,
      }),
    [poll?.options, poll?.status, poll?.winning_option_id],
  );

  const availabilityByOptionId = useMemo(() => {
    const rows = chartRows(
      poll?.options || [],
      poll?.ballots || [],
      (poll?.invitees || []).length,
      {
        status: poll?.status,
        winningOptionId: poll?.winning_option_id,
      },
    );
    return new Map(rows.map((r) => [r.option.id, r]));
  }, [poll?.options, poll?.ballots, poll?.invitees, poll?.status, poll?.winning_option_id]);

  const load = useCallback(async () => {
    if (!pollId) {
      setLoading(false);
      setLoadFailed(true);
      return;
    }
    try {
      const data = await meetingPollGet(pollId);
      setPoll(data.poll);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [pollId]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  useEffect(() => {
    if (!poll || poll.status !== 'open' || poll.calendar_event_id) return;
    const current = poll.closes_at ? new Date(poll.closes_at) : null;
    let next =
      current && current.getTime() > Date.now() + 60_000
        ? current
        : new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (extendCeiling && next.getTime() > extendCeiling.getTime()) next = extendCeiling;
    setExtendAt(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll?.id, poll?.status, poll?.calendar_event_id, poll?.closes_at, extendCeiling]);

  /** Run one change to the poll, blocking other actions until it finishes. */
  const run = async (failTitle: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      Alert.alert(failTitle, errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const copyShare = async () => {
    await Clipboard.setStringAsync(poll.share_url);
    Alert.alert('Copied', 'Share link copied.');
  };

  const createShareLink = () => run('Link not created', async () => {
    const data = await meetingPollRotateShareLink(pollId);
    setPoll(data.poll);
    if (data.share_url) {
      await Clipboard.setStringAsync(data.share_url);
      Alert.alert('New link copied', 'Share it with anyone who should vote.');
    }
  });

  const replaceShareLink = () => {
    Alert.alert('Replace the share link?', 'The current link will stop working for anyone who has it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace link', style: 'destructive', onPress: () => void createShareLink() },
    ]);
  };

  const invite = () => {
    const emails = inviteInput.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!emails.length) return;
    void run('Invites not sent', async () => {
      const data = await meetingPollInvite(pollId, emails);
      setPoll(data.poll);
      setInviteInput('');
      setInviteOpen(false);
      const added = data.added?.length || 0;
      setTimeout(() => {
        Alert.alert(
          added ? 'Invited' : 'No one new',
          added ? `${added} ${added === 1 ? 'person was' : 'people were'} added.` : 'Everyone you entered was already invited.',
        );
      }, SHEET_CLOSE_MS);
    });
  };

  const resendInvite = (email: string) => {
    setInviteeMenu(null);
    void run('Invite not sent', async () => {
      await meetingPollResendInvitees(pollId, [email]);
      Alert.alert('Invite sent', `Sent again to ${email}.`);
    });
  };

  const removeInvitee = (email: string) => {
    setInviteeMenu(null);
    setTimeout(() => {
      Alert.alert('Remove this person?', `${email} will no longer be able to vote.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => void run('Not removed', async () => {
            const data = await meetingPollRemoveInvitees(pollId, [email]);
            setPoll(data.poll);
          }),
        },
      ]);
    }, SHEET_CLOSE_MS);
  };

  const confirm = (optionId: number) => {
    const option = (poll?.options || []).find((o: any) => o.id === optionId);
    const when = option?.start_time ? formatLocal(option.start_time, omitYear) : 'this time';
    Alert.alert(
      'Schedule this time?',
      `${when}\n\nThis can't be changed from the poll afterward. People who said yes get a calendar invite, and people who said no are told.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Schedule',
          onPress: () => {
            setConfirmingId(optionId);
            void run('Not scheduled', async () => {
              const data = await meetingPollConfirm(pollId, optionId);
              setPoll(data.poll);
            }).finally(() => setConfirmingId(null));
          },
        },
      ],
    );
  };

  /** Android has no combined picker, so ask for the date and then the time. */
  const pickExtendOnAndroid = () => {
    const current = extendAt || new Date(Date.now() + 24 * 60 * 60 * 1000);
    DateTimePickerAndroid.open({
      value: current,
      mode: 'date',
      minimumDate: extendFloor,
      maximumDate: extendCeiling || undefined,
      onChange: (event, date) => {
        if (event.type !== 'set' || !date) return;
        const withDate = new Date(current);
        withDate.setFullYear(date.getFullYear(), date.getMonth(), date.getDate());
        DateTimePickerAndroid.open({
          value: withDate,
          mode: 'time',
          is24Hour: false,
          onChange: (timeEvent, time) => {
            if (timeEvent.type !== 'set' || !time) return;
            const next = new Date(withDate);
            next.setHours(time.getHours(), time.getMinutes(), 0, 0);
            setExtendAt(next);
          },
        });
      },
    });
  };

  const extendInvalid = !extendAt || !extendCeiling
    || extendAt.getTime() < extendFloor.getTime()
    || extendAt.getTime() > extendCeiling.getTime();

  const saveExtend = () => {
    if (extendInvalid || !extendAt) return;
    void run('Closing time not changed', async () => {
      const data = await meetingPollExtendDeadline(pollId, extendAt.toISOString());
      setPoll(data.poll);
      setExtendOpen(false);
    });
  };

  const cancel = () => {
    Alert.alert('Cancel this poll?', 'Voting will close and nothing will be scheduled.', [
      { text: 'Keep poll', style: 'cancel' },
      {
        text: 'Cancel poll',
        style: 'destructive',
        onPress: () => void run('Poll not canceled', async () => {
          const data = await meetingPollCancel(pollId);
          setPoll(data.poll);
        }),
      },
    ]);
  };

  /** Send a reconsider request. The server answers 409 when one already went out. */
  const askToReconsider = (message: string, send: (again: boolean) => Promise<{ poll: any }>) => {
    const attempt = (again: boolean) => run('Request not sent', async () => {
      try {
        const data = await send(again);
        setPoll(data.poll);
      } catch (e: any) {
        if (again || e?.response?.status !== 409) throw e;
        Alert.alert('Already asked', e?.response?.data?.error || 'Send the request again?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Send again', onPress: () => void attempt(true) },
        ]);
      }
    });
    Alert.alert('Ask to reconsider?', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Send', onPress: () => void attempt(false) },
    ]);
  };

  const renderConsensus = () => {
    if (poll.status !== 'open') return null;
    const consensus = poll.consensus;
    if (consensus?.state === 'near_miss') {
      const closest = (consensus.options || [])
        .filter((o: any) => o.qualifies_near_miss)
        .slice(0, 3)
        .map((o: any) => `${formatLocal(o.start_time, omitYear)} · ${o.yes_count} of ${o.invitee_count}`);
      const count = consensus.bulk_recipient_count;
      const people = `${count} ${count === 1 ? 'person' : 'people'}`;
      const canAsk = Boolean(consensus.actions?.can_bulk_reconsider);
      return (
        <Notice
          text="No time works for everyone yet"
          detail={['Closest times:', ...closest].join('\n')}
          actionLabel={canAsk ? `Ask ${people} to reconsider` : undefined}
          onAction={canAsk ? () => {
            if (!busy) askToReconsider(`This emails ${people} who said no to the closest times.`, (again) => meetingPollBulkReconsider(pollId, again));
          } : undefined}
          palette={palette}
        />
      );
    }
    if (consensus?.state === 'no_qualify') {
      return (
        <Notice
          text="No time works for at least half the group"
          detail="You can still choose a time, extend voting, or ask someone to reconsider."
          palette={palette}
        />
      );
    }
    if (consensus?.state === 'multi_unanimous') {
      return <Notice tone="success" text="More than one time works for everyone" detail="Choose one below to schedule it." palette={palette} />;
    }
    return null;
  };

  const renderPoll = () => {
    const votingOpen = poll.phase === 'voting_open';
    const open = poll.status === 'open';
    const invitees: string[] = poll.invitees || [];
    const phase = PHASES[poll.phase] || { label: 'Closed', tone: 'muted' as const };
    const extendable = open && !poll.calendar_event_id && canExtendClose;
    return (
      <>
        {loadFailed ? <Notice text="Couldn't refresh this poll." actionLabel="Try again" onAction={() => void refresh()} palette={palette} /> : null}
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{poll.title || 'Untitled poll'}</Text>
          <Badge label={phase.label} tone={phase.tone} palette={palette} />
        </View>

        {renderConsensus()}

        <View style={kitStyles.section}>
          <SectionHeader label={open ? 'Choose a time' : 'Times'} palette={palette} />
          {visibleOptions.length > 0 ? (
            <Card palette={palette}>
              {visibleOptions.map((o: any, index: number) => {
                const avail = availabilityByOptionId.get(o.id);
                const when = formatLocal(o.start_time, omitYear);
                return (
                  <ListRow
                    key={o.id}
                    first={index === 0}
                    title={when}
                    detail={avail ? `${formatAvailabilityLabel(avail)} available` : `${o.yes_count} available`}
                    busy={confirmingId === o.id}
                    trailing={open ? (
                      <TextAction label="Schedule" disabled={busy} onPress={() => confirm(o.id)} palette={palette} />
                    ) : poll.winning_option_id === o.id ? (
                      <Badge label="Selected" tone="success" palette={palette} />
                    ) : null}
                    palette={palette}
                  />
                );
              })}
            </Card>
          ) : <Text style={[kitStyles.note, { color: palette.muted }]}>All of the suggested times have passed.</Text>}
          <Text style={[kitStyles.note, styles.zone, { color: palette.muted }]}>Times are in {getDeviceIanaTimezone().replace(/_/g, ' ')}</Text>
        </View>

        <View style={kitStyles.section}>
          <SectionHeader label="Responses" count={(poll.ballots || []).length} palette={palette} />
          <MeetingPollResultsViews
            options={poll.options || []}
            ballots={poll.ballots || []}
            inviteeCount={invitees.length}
            omitYear={omitYear}
            status={poll.status}
            winningOptionId={poll.winning_option_id}
            palette={palette}
            formatAnswer={formatAnswer}
            renderBallotActions={(b) =>
              open && poll.consensus?.actions?.can_individual_reconsider && b.invitee_id ? (
                <TextAction
                  label="Ask to reconsider"
                  disabled={busy}
                  onPress={() => askToReconsider(
                    `This emails ${b.normalized_voter_email || b.voter_name}.`,
                    (again) => meetingPollIndividualReconsider(pollId, Number(b.invitee_id), again),
                  )}
                  palette={palette}
                />
              ) : null
            }
          />
        </View>

        {votingOpen || invitees.length > 0 ? (
          <View style={kitStyles.section}>
            <SectionHeader label="Invited" count={invitees.length} palette={palette}>
              {votingOpen ? <TextAction label="Invite" disabled={busy} onPress={() => setInviteOpen(true)} palette={palette} /> : null}
            </SectionHeader>
            {invitees.length > 0 ? (
              <Card palette={palette}>
                {invitees.map((email, index) => (
                  <ListRow
                    key={email}
                    first={index === 0}
                    title={email}
                    disabled={busy}
                    onPress={votingOpen ? () => setInviteeMenu(email) : undefined}
                    trailing={votingOpen ? <Ionicons name="ellipsis-horizontal" size={18} color={palette.muted} /> : null}
                    palette={palette}
                  />
                ))}
              </Card>
            ) : <Text style={[kitStyles.note, { color: palette.muted }]}>No one has been invited by email. Anyone with the share link can vote.</Text>}
          </View>
        ) : null}

        <View style={kitStyles.section}>
          <SectionHeader label="Poll settings" palette={palette} />
          <Card palette={palette}>
            <DetailRow
              first
              icon="time-outline"
              label={votingOpen ? 'Closes' : 'Closed'}
              value={poll.closes_at ? formatLocal(poll.closes_at, omitYear) : 'No closing time'}
              editable={extendable && !busy}
              onPress={() => setExtendOpen(true)}
              palette={palette}
            />
            <DetailRow
              icon="videocam-outline"
              label="Meeting link"
              value={poll.add_reach_link ? 'Reach, added once scheduled' : poll.custom_meeting_url || 'None'}
              editable={false}
              onPress={() => undefined}
              palette={palette}
            />
            {votingOpen && poll.share_url ? (
              <>
                <ListRow icon="copy-outline" title="Copy share link" disabled={busy} onPress={() => void copyShare()} palette={palette} />
                <ListRow icon="refresh-outline" title="Replace share link" disabled={busy} onPress={replaceShareLink} palette={palette} />
              </>
            ) : null}
            {votingOpen && !poll.share_url ? (
              <ListRow icon="link-outline" title="Create share link" disabled={busy} onPress={() => void createShareLink()} palette={palette} />
            ) : null}
          </Card>
        </View>

        {open ? (
          <Card palette={palette}>
            <ListRow first icon="close-circle-outline" title="Cancel poll" color={palette.danger} disabled={busy} onPress={cancel} palette={palette} />
          </Card>
        ) : null}
      </>
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[kitStyles.flex, { backgroundColor: palette.screen }]}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Meeting poll</AppHeaderTitle>
      </View>
      <ScrollView
        style={kitStyles.flex}
        contentContainerStyle={[kitStyles.content, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[palette.fill]} />}
      >
        {poll ? renderPoll() : loading ? (
          <ActivityIndicator style={kitStyles.loading} color={palette.accent} />
        ) : (
          <EmptyState
            icon="cloud-offline-outline"
            title="This poll didn't load"
            body="Check your connection and try again."
            actionLabel="Try again"
            onAction={() => { setLoading(true); void load(); }}
            palette={palette}
          />
        )}
      </ScrollView>

      <Sheet
        visible={inviteOpen}
        title="Invite people"
        onClose={() => setInviteOpen(false)}
        footer={<PrimaryButton label="Send invites" busy={busy} disabled={!inviteInput.trim()} onPress={invite} palette={palette} />}
        palette={palette}
      >
        <TextInput
          style={[fieldStyle(palette), styles.inviteField]}
          value={inviteInput}
          onChangeText={setInviteInput}
          placeholder="name@example.com"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Email addresses"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          multiline
        />
        <Text style={[kitStyles.help, { color: palette.muted }]}>Separate addresses with a space or comma.</Text>
      </Sheet>

      <Sheet visible={inviteeMenu !== null} title={inviteeMenu || ''} onClose={() => setInviteeMenu(null)} palette={palette}>
        {inviteeMenu ? (
          <>
            <SheetAction icon="mail-outline" label="Send invite again" onPress={() => resendInvite(inviteeMenu)} palette={palette} />
            {(poll?.ballots || []).length === 0 ? (
              <SheetAction icon="person-remove-outline" label="Remove" color={palette.danger} onPress={() => removeInvitee(inviteeMenu)} palette={palette} />
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet
        visible={extendOpen}
        title={poll?.phase === 'voting_open' ? 'Extend voting' : 'Reopen voting'}
        onClose={() => setExtendOpen(false)}
        footer={<PrimaryButton label="Save" busy={busy} disabled={extendInvalid} onPress={saveExtend} palette={palette} />}
        palette={palette}
      >
        <Text style={[styles.sheetText, { color: palette.muted }]}>
          Choose a later closing time, before the last suggested meeting time. Votes already cast are kept.
        </Text>
        {Platform.OS === 'ios' ? (
          <DateTimePicker
            value={extendAt || new Date(Date.now() + 24 * 60 * 60 * 1000)}
            mode="datetime"
            display="spinner"
            themeVariant={palette.isDark ? 'dark' : 'light'}
            minimumDate={extendFloor}
            maximumDate={extendCeiling || undefined}
            onChange={(_event, date) => { if (date) setExtendAt(date); }}
          />
        ) : (
          <SheetAction
            icon="calendar-outline"
            label={extendAt ? formatLocal(extendAt.toISOString(), omitYear) : 'Choose a closing time'}
            detail="Tap to change"
            onPress={pickExtendOnAndroid}
            palette={palette}
          />
        )}
        {extendInvalid ? (
          <Text style={[kitStyles.help, { color: palette.muted }]}>Pick a time later than the current closing time to save.</Text>
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  titleBlock: { gap: 8, marginBottom: 20, paddingHorizontal: 4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  zone: { marginTop: 8 },
  inviteField: { marginTop: 8 },
  sheetText: { fontSize: 14, lineHeight: 20, marginBottom: 8 },
});

export default function MeetingPollDetailRoute() {
  return (
    <PlanFeatureGate feature="feature_meeting_polls" title="Meeting poll">
      <MeetingPollDetailScreen />
    </PlanFeatureGate>
  );
}
