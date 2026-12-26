import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ballotSaysYes,
  chartRows,
  displayOptions,
  formatAvailabilityLabel,
  formatPollSlotLabel,
  type PollResultBallot,
  type PollResultOption,
  type PollResultsView,
} from '../../utils/meetingPollResults';
import { Card, dividerStyle, kitStyles, Segmented, type ScreenPalette } from '../ui/screenKit';

type Props = {
  options: PollResultOption[];
  ballots: PollResultBallot[];
  inviteeCount?: number;
  omitYear?: boolean;
  status?: string | null;
  winningOptionId?: number | null;
  palette: ScreenPalette;
  formatAnswer?: (value: unknown) => string;
  renderBallotActions?: (ballot: PollResultBallot) => React.ReactNode;
};

const VIEWS: { key: PollResultsView; label: string }[] = [
  { key: 'chart', label: 'Chart' },
  { key: 'matrix', label: 'Grid' },
  { key: 'people', label: 'By person' },
];

export default function MeetingPollResultsViews({
  options,
  ballots,
  inviteeCount,
  omitYear = false,
  status,
  winningOptionId,
  palette,
  formatAnswer,
  renderBallotActions,
}: Props) {
  const [view, setView] = useState<PollResultsView>('chart');
  const displayOpts = useMemo(
    () => ({ status, winningOptionId }),
    [status, winningOptionId],
  );
  const active = useMemo(
    () => displayOptions(options, displayOpts),
    [options, displayOpts],
  );
  const rows = useMemo(
    () => chartRows(options, ballots, inviteeCount, displayOpts),
    [options, ballots, inviteeCount, displayOpts],
  );
  const inviteeScoped = rows.some((r) => r.inviteeScoped);

  if (!ballots.length) {
    return <Text style={[kitStyles.note, { color: palette.muted }]}>No one has voted yet.</Text>;
  }

  if (!active.length) {
    return <Text style={[kitStyles.note, { color: palette.muted }]}>There are no upcoming times left to compare.</Text>;
  }

  return (
    <View style={styles.root}>
      <Segmented options={VIEWS} value={view} onChange={setView} palette={palette} />

      {view === 'chart' ? (
        <Card palette={palette}>
          <View style={styles.chart}>
            {rows.map((row) => (
              <View key={row.option.id} style={styles.chartRow}>
                <Text style={[styles.slot, { color: palette.text }]}>
                  {formatPollSlotLabel(row.option.start_time, omitYear)}
                  {winningOptionId === row.option.id ? ' · Selected' : ''}
                </Text>
                <View style={[styles.track, { backgroundColor: palette.track }]}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.max(row.percent, row.yes > 0 ? 6 : 0)}%`,
                        backgroundColor: row.unanimous ? palette.success : palette.accent,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.small, { color: row.unanimous ? palette.success : palette.muted }]}>
                  {row.unanimous ? `Everyone · ${formatAvailabilityLabel(row)}` : formatAvailabilityLabel(row)}
                </Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {view === 'matrix' ? (
        <Card palette={palette}>
          <ScrollView horizontal contentContainerStyle={styles.matrix}>
            <View>
              <View style={styles.matrixRow}>
                <Text style={[styles.matrixName, styles.small, { color: palette.muted }]}>Person</Text>
                {active.map((option) => (
                  <Text key={option.id} numberOfLines={3} style={[styles.matrixCell, styles.small, { color: palette.muted }]}>
                    {formatPollSlotLabel(option.start_time, omitYear)}
                  </Text>
                ))}
              </View>
              {ballots.map((ballot) => (
                <View key={ballot.id} style={[styles.matrixRow, dividerStyle(palette)]}>
                  <Text numberOfLines={2} style={[styles.matrixName, styles.matrixPerson, { color: palette.text }]}>
                    {ballot.voter_name}
                  </Text>
                  {active.map((option) => {
                    const yes = ballotSaysYes(ballot, option.id);
                    return (
                      <View key={option.id} accessible accessibilityLabel={yes ? 'Yes' : 'No'} style={[styles.matrixCell, styles.matrixMark]}>
                        <Ionicons name={yes ? 'checkmark-circle' : 'remove'} size={20} color={yes ? palette.success : palette.muted} />
                      </View>
                    );
                  })}
                </View>
              ))}
              <View style={[styles.matrixRow, dividerStyle(palette)]}>
                <Text style={[styles.matrixName, styles.small, { color: palette.muted }]}>Available</Text>
                {active.map((option) => {
                  const row = rows.find((r) => r.option.id === option.id);
                  return (
                    <Text
                      key={option.id}
                      style={[styles.matrixCell, styles.small, { color: row?.unanimous ? palette.success : palette.text }]}
                    >
                      {row ? formatAvailabilityLabel(row) : '—'}
                    </Text>
                  );
                })}
              </View>
            </View>
          </ScrollView>
        </Card>
      ) : null}

      {view === 'people' ? ballots.map((ballot) => {
        const answers = ballot.form_answers && formatAnswer ? Object.entries(ballot.form_answers) : [];
        const actions = renderBallotActions?.(ballot);
        return (
          <Card key={ballot.id} palette={palette}>
            <View style={styles.person}>
              <View>
                <Text style={[styles.personName, { color: palette.text }]}>{ballot.voter_name}</Text>
                <Text style={[styles.small, { color: palette.muted }]}>
                  {[
                    ballot.normalized_voter_email,
                    ballot.is_invitee === false ? 'Voted with the share link' : ballot.is_invitee ? 'Invited' : null,
                  ].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {active.map((option) => {
                const yes = ballotSaysYes(ballot, option.id);
                return (
                  <View key={option.id} accessible accessibilityLabel={`${formatPollSlotLabel(option.start_time, omitYear)}, ${yes ? 'yes' : 'no'}`} style={styles.personSlot}>
                    <Ionicons name={yes ? 'checkmark-circle' : 'remove'} size={18} color={yes ? palette.success : palette.muted} />
                    <Text style={[styles.slotText, { color: yes ? palette.text : palette.muted }]}>
                      {formatPollSlotLabel(option.start_time, omitYear)}
                    </Text>
                  </View>
                );
              })}
              {answers.length > 0 ? (
                <View>
                  <Text style={[kitStyles.caption, { color: palette.muted }]}>Form answers</Text>
                  {answers.map(([key, value]) => (
                    <Text key={key} style={[styles.slotText, { color: palette.text }]}>{key}: {formatAnswer?.(value)}</Text>
                  ))}
                </View>
              ) : null}
              {actions ? <View style={styles.personActions}>{actions}</View> : null}
            </View>
          </Card>
        );
      }) : null}

      {inviteeScoped && view !== 'people' ? (
        <Text style={[kitStyles.note, { color: palette.muted }]}>Votes from the share link are counted separately from invited people.</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  small: { fontSize: 13, lineHeight: 18 },
  slot: { fontSize: 15, fontWeight: '500' },
  slotText: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  chart: { gap: 16, padding: 14 },
  chartRow: { gap: 6 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
  matrix: { paddingHorizontal: 14, paddingVertical: 6 },
  matrixRow: { flexDirection: 'row', alignItems: 'center', minHeight: 46 },
  matrixName: { width: 104, paddingRight: 8, paddingVertical: 8 },
  matrixPerson: { fontSize: 14, fontWeight: '500' },
  matrixCell: { width: 104, paddingHorizontal: 6, paddingVertical: 8, textAlign: 'center' },
  matrixMark: { alignItems: 'center' },
  person: { gap: 8, padding: 14 },
  personName: { fontSize: 16, fontWeight: '600' },
  personSlot: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  personActions: { alignItems: 'flex-start', marginTop: 4 },
});
