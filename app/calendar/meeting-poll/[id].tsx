import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../../hooks/useThemeColors';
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
import MeetingPollResultsViews from '../../../components/meeting/MeetingPollResultsViews';
import { getDeviceIanaTimezone } from '../../../utils/calendarTime';
import {
  chartRows,
  displayOptions,
  formatAvailabilityLabel,
} from '../../../utils/meetingPollResults';

function sameYear(values: Array<string | null | undefined>) {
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
    timeZoneName: 'short',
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

export default function MeetingPollDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pollId = Number(id);
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [poll, setPoll] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [inviteInput, setInviteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [extendAt, setExtendAt] = useState<Date | null>(null);
  const [pickingExtend, setPickingExtend] = useState(false);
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
    if (!pollId) return;
    setLoading(true);
    try {
      const data = await meetingPollGet(pollId);
      setPoll(data.poll);
    } catch {
      Alert.alert('Meeting poll', 'Could not load poll');
    } finally {
      setLoading(false);
    }
  }, [pollId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!poll || poll.status !== 'open' || poll.calendar_event_id) return;
    const current = poll.closes_at ? new Date(poll.closes_at) : null;
    let next =
      current && current.getTime() > Date.now() + 60_000
        ? current
        : new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (extendCeiling && next.getTime() > extendCeiling.getTime()) next = extendCeiling;
    setExtendAt(next);
  }, [poll?.id, poll?.status, poll?.calendar_event_id, poll?.closes_at, extendCeiling]);

  const copyShare = async () => {
    if (!poll?.share_url) {
      Alert.alert('Share link', 'No share link available. Rotate to create one.');
      return;
    }
    await Clipboard.setStringAsync(poll.share_url);
    Alert.alert('Copied', 'Share link copied to clipboard.');
  };

  const rotateShare = () => {
    Alert.alert('Rotate share link', 'The previous public link will stop working.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Rotate',
        onPress: async () => {
          setBusy(true);
          try {
            const data = await meetingPollRotateShareLink(pollId);
            setPoll(data.poll);
            if (data.share_url) {
              await Clipboard.setStringAsync(data.share_url);
              Alert.alert('New link', 'New share link copied.');
            }
          } catch (e: any) {
            Alert.alert('Meeting poll', e?.response?.data?.error || 'Could not rotate link');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const invite = async () => {
    const emails = inviteInput.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!emails.length) return;
    setBusy(true);
    try {
      const data = await meetingPollInvite(pollId, emails);
      setPoll(data.poll);
      setInviteInput('');
      Alert.alert('Invitees', `Added ${data.added?.length || 0}`);
    } catch (e: any) {
      Alert.alert('Meeting poll', e?.response?.data?.error || 'Invite failed');
    } finally {
      setBusy(false);
    }
  };

  const confirm = (optionId: number) => {
    const option = (poll?.options || []).find((o: any) => o.id === optionId);
    const when = option?.start_time ? formatLocal(option.start_time, omitYear) : 'this time';
    Alert.alert(
      'Lock this time?',
      `Schedule ${when}?\n\nThis cannot be undone or changed from the poll. People who said yes get a calendar invite; people who said no are notified.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            try {
              const data = await meetingPollConfirm(pollId, optionId);
              setPoll(data.poll);
            } catch (e: any) {
              Alert.alert('Meeting poll', e?.response?.data?.error || 'Confirm failed');
            }
          },
        },
      ],
    );
  };

  const openExtendPicker = () => {
    const current = extendAt || new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (Platform.OS === 'android') {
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
      return;
    }
    setPickingExtend(true);
  };

  const saveExtend = async () => {
    if (!extendAt || extendAt.getTime() < extendFloor.getTime()) {
      Alert.alert('Meeting poll', 'Choose a closing time later than the current one.');
      return;
    }
    if (!extendCeiling || extendAt.getTime() > extendCeiling.getTime()) {
      Alert.alert('Meeting poll', 'The closing time must be before the last meeting time.');
      return;
    }
    setBusy(true);
    try {
      const data = await meetingPollExtendDeadline(pollId, extendAt.toISOString());
      setPoll(data.poll);
      setPickingExtend(false);
      Alert.alert('Meeting poll', 'Voting extended. Existing votes are kept.');
    } catch (e: any) {
      Alert.alert('Meeting poll', e?.response?.data?.error || 'Could not extend voting');
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    Alert.alert('Cancel poll', 'Close without scheduling?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel poll',
        style: 'destructive',
        onPress: async () => {
          try {
            const data = await meetingPollCancel(pollId);
            setPoll(data.poll);
          } catch (e: any) {
            Alert.alert('Meeting poll', e?.response?.data?.error || 'Cancel failed');
          }
        },
      },
    ]);
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
          {poll?.title || 'Poll'}
        </Text>
        <View style={{ width: 24 }} />
      </View>
      {loading || !poll ? (
        <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40 }}>
          <Text style={{ color: colors.textSecondary, marginBottom: 4 }}>
            {poll.phase} · {poll.status}
            {poll.closes_at ? ` · Closes ${formatLocal(poll.closes_at, omitYear)}` : ''}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 8 }}>
            Times shown in your time zone ({getDeviceIanaTimezone()})
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 12 }}>
            Meeting link:{' '}
            {poll.add_reach_link
              ? 'Reach (on confirm)'
              : poll.custom_meeting_url || 'None'}
          </Text>

          {poll.status === 'open' && poll.consensus?.state === 'near_miss' ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 6 }}>
                No common time found
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 10 }}>
                Closest times (≥50% of invitees). Ask people who said no to reconsider.
              </Text>
              {(poll.consensus.options || [])
                .filter((o: any) => o.qualifies_near_miss)
                .slice(0, 3)
                .map((o: any) => (
                  <Text key={o.option_id} style={{ color: colors.text, fontSize: 13, marginBottom: 4 }}>
                    {formatLocal(o.start_time, omitYear)} · {o.yes_count}/{o.invitee_count} ({o.percent}%)
                  </Text>
                ))}
              {poll.consensus.actions?.can_bulk_reconsider ? (
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: colors.primary, marginTop: 10 }]}
                  disabled={busy}
                  onPress={() => {
                    Alert.alert(
                      'Ask to reconsider',
                      `Email ${poll.consensus.bulk_recipient_count} voter(s)?`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Send',
                          onPress: async () => {
                            setBusy(true);
                            try {
                              const data = await meetingPollBulkReconsider(pollId, false);
                              setPoll(data.poll);
                            } catch (e: any) {
                              if (e?.response?.status === 409) {
                                Alert.alert('Already sent', e?.response?.data?.error || 'Send again?', [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Send again',
                                    onPress: async () => {
                                      try {
                                        const data = await meetingPollBulkReconsider(pollId, true);
                                        setPoll(data.poll);
                                      } catch (err: any) {
                                        Alert.alert('Meeting poll', err?.response?.data?.error || 'Failed');
                                      }
                                    },
                                  },
                                ]);
                              } else {
                                Alert.alert('Meeting poll', e?.response?.data?.error || 'Failed');
                              }
                            } finally {
                              setBusy(false);
                            }
                          },
                        },
                      ],
                    );
                  }}
                >
                  <Text style={styles.btnText}>
                    Ask {poll.consensus.bulk_recipient_count} to reconsider
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {poll.status === 'open' && poll.consensus?.state === 'no_qualify' ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>No strong meeting time found</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 6 }}>
                None reached half of invitees. Confirm manually, extend, or ask someone individually.
              </Text>
            </View>
          ) : null}

          {poll.status === 'open' && poll.consensus?.state === 'multi_unanimous' ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Multiple times work for everyone</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 6 }}>
                Pick one below to confirm.
              </Text>
            </View>
          ) : null}

          {poll.status === 'open' && !poll.calendar_event_id && canExtendClose ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 6 }}>
                {poll.phase === 'voting_open' ? 'Extend the closing time' : 'Voting is closed'}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 10 }}>
                {poll.phase === 'voting_open'
                  ? 'Move the closing time later, before the last meeting time. Votes already cast stay.'
                  : 'Choose a later closing time before the last meeting time so someone who missed it can still vote. Votes already cast stay.'}
              </Text>
              <TouchableOpacity
                style={[styles.secondaryBtn, { borderColor: colors.border, marginBottom: 10 }]}
                onPress={openExtendPicker}
                disabled={busy}
              >
                <Text style={{ color: colors.text, textAlign: 'center' }}>
                  {extendAt ? formatLocal(extendAt.toISOString(), omitYear) : 'Choose a closing time'}
                </Text>
              </TouchableOpacity>
              {pickingExtend && Platform.OS === 'ios' ? (
                <DateTimePicker
                  value={extendAt || new Date(Date.now() + 24 * 60 * 60 * 1000)}
                  mode="datetime"
                  display="spinner"
                  minimumDate={extendFloor}
                  maximumDate={extendCeiling || undefined}
                  onChange={(_event, date) => {
                    if (date) setExtendAt(date);
                  }}
                />
              ) : null}
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.primary }]}
                onPress={() => void saveExtend()}
                disabled={
                  busy ||
                  !extendAt ||
                  !extendCeiling ||
                  extendAt.getTime() < extendFloor.getTime() ||
                  extendAt.getTime() > extendCeiling.getTime()
                }
              >
                <Text style={styles.btnText}>Extend voting</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {poll.phase === 'voting_open' ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 6 }}>Share link</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 10 }}>
                {poll.share_url || 'No recoverable link — rotate to create one.'}
              </Text>
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: colors.border, flex: 1 }]}
                  onPress={copyShare}
                  disabled={busy}
                >
                  <Text style={{ color: colors.text, textAlign: 'center' }}>Copy</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: colors.border, flex: 1 }]}
                  onPress={rotateShare}
                  disabled={busy}
                >
                  <Text style={{ color: colors.text, textAlign: 'center' }}>Rotate</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {visibleOptions.map((o: any) => {
            const avail = availabilityByOptionId.get(o.id);
            const availLabel = avail
              ? formatAvailabilityLabel(avail)
              : `${o.yes_count} available`;
            return (
            <View key={o.id} style={[styles.card, { borderColor: colors.border }]}>
              <View style={styles.timeRow}>
                <Text style={[styles.timeCopy, { color: colors.text }]}>
                  {formatLocal(o.start_time, omitYear)}
                </Text>
                {poll.status === 'open' ? (
                  <TouchableOpacity
                    style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
                    onPress={() => confirm(o.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Confirm ${formatLocal(o.start_time, omitYear)}`}
                  >
                    <Text style={styles.btnText}>Confirm</Text>
                  </TouchableOpacity>
                ) : poll.winning_option_id === o.id ? (
                  <Text style={{ color: '#15803D', fontWeight: '600' }}>Selected</Text>
                ) : null}
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 4 }}>
                {availLabel}
              </Text>
            </View>
            );
          })}

          {(poll.invitees || []).length > 0 ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 8 }}>Invitees</Text>
              {(poll.invitees || []).map((email: string) => (
                <View key={email} style={styles.row}>
                  <Text style={{ color: colors.text, flex: 1 }}>{email}</Text>
                  {poll.phase === 'voting_open' ? (
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                      <TouchableOpacity
                        disabled={busy}
                        onPress={async () => {
                          setBusy(true);
                          try {
                            await meetingPollResendInvitees(pollId, [email]);
                            Alert.alert('Meeting poll', `Invite resent to ${email}`);
                          } catch (e: any) {
                            Alert.alert('Meeting poll', e?.response?.data?.error || 'Resend failed');
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Text style={{ color: colors.primary }}>Resend</Text>
                      </TouchableOpacity>
                      {(poll.ballots || []).length === 0 ? (
                        <TouchableOpacity
                          disabled={busy}
                          onPress={() => {
                            Alert.alert('Remove invitee', `${email} will lose access.`, [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Remove',
                                style: 'destructive',
                                onPress: async () => {
                                  setBusy(true);
                                  try {
                                    const data = await meetingPollRemoveInvitees(pollId, [email]);
                                    setPoll(data.poll);
                                  } catch (e: any) {
                                    Alert.alert('Meeting poll', e?.response?.data?.error || 'Remove failed');
                                  } finally {
                                    setBusy(false);
                                  }
                                },
                              },
                            ]);
                          }}
                        >
                          <Text style={{ color: '#B91C1C' }}>Remove</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          {poll.phase === 'voting_open' ? (
            <View style={[styles.card, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600', marginBottom: 8 }}>Add invitees</Text>
              <TextInput
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                value={inviteInput}
                onChangeText={setInviteInput}
                placeholder="a@x.com, b@y.com"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.primary, marginTop: 10 }]}
                onPress={invite}
                disabled={busy}
              >
                <Text style={styles.btnText}>Invite</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={{ marginTop: 8 }}>
            <Text style={{ color: colors.textSecondary, marginBottom: 4, fontWeight: '600' }}>
              Results
            </Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 10, fontSize: 12 }}>
              Chart ranks times by yes votes. Matrix shows agreements and conflicts.
            </Text>
            <MeetingPollResultsViews
              options={poll.options || []}
              ballots={poll.ballots || []}
              inviteeCount={(poll.invitees || []).length}
              omitYear={omitYear}
              status={poll.status}
              winningOptionId={poll.winning_option_id}
              colors={colors}
              formatAnswer={formatAnswer}
              renderBallotActions={(b) =>
                poll.status === 'open' &&
                poll.consensus?.actions?.can_individual_reconsider &&
                b.invitee_id ? (
                  <TouchableOpacity
                    style={{ marginTop: 8 }}
                    disabled={busy}
                    onPress={() => {
                      Alert.alert(
                        'Ask to reconsider',
                        `Email ${b.normalized_voter_email}?`,
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Send',
                            onPress: async () => {
                              setBusy(true);
                              try {
                                const data = await meetingPollIndividualReconsider(
                                  pollId,
                                  Number(b.invitee_id),
                                  false,
                                );
                                setPoll(data.poll);
                              } catch (e: any) {
                                if (e?.response?.status === 409) {
                                  Alert.alert(
                                    'Already asked',
                                    e?.response?.data?.error || 'Send again?',
                                    [
                                      { text: 'Cancel', style: 'cancel' },
                                      {
                                        text: 'Send again',
                                        onPress: async () => {
                                          try {
                                            const again = await meetingPollIndividualReconsider(
                                              pollId,
                                              Number(b.invitee_id),
                                              true,
                                            );
                                            setPoll(again.poll);
                                          } catch (err: any) {
                                            Alert.alert(
                                              'Meeting poll',
                                              err?.response?.data?.error || 'Failed',
                                            );
                                          }
                                        },
                                      },
                                    ],
                                  );
                                } else {
                                  Alert.alert(
                                    'Meeting poll',
                                    e?.response?.data?.error || 'Failed',
                                  );
                                }
                              } finally {
                                setBusy(false);
                              }
                            },
                          },
                        ],
                      );
                    }}
                  >
                    <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>
                      Ask to reconsider
                    </Text>
                  </TouchableOpacity>
                ) : null
              }
            />
          </View>

          {poll.status === 'open' ? (
            <TouchableOpacity onPress={cancel} style={{ marginTop: 16 }}>
              <Text style={{ color: '#B91C1C', textAlign: 'center' }}>Cancel poll</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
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
  title: { fontSize: 18, fontWeight: '700', flex: 1, textAlign: 'center', marginHorizontal: 8 },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  btn: {
    marginTop: 10,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  btnText: { color: '#fff', fontWeight: '700' },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
  },
  row: { flexDirection: 'row', gap: 10 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  timeCopy: { flex: 1, fontWeight: '600' },
  confirmBtn: {
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
});
