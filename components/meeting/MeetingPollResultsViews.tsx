import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  ballotSaysYes,
  chartRows,
  displayOptions,
  formatAvailabilityLabel,
  formatPollSlotLabel,
  publicBallots,
  type PollResultBallot,
  type PollResultOption,
  type PollResultsView,
} from '../../utils/meetingPollResults';

type ThemeColors = {
  text: string;
  textSecondary: string;
  border: string;
  primary: string;
  background: string;
  card?: string;
};

type Props = {
  options: PollResultOption[];
  ballots: PollResultBallot[];
  inviteeCount?: number;
  omitYear?: boolean;
  status?: string | null;
  winningOptionId?: number | null;
  colors: ThemeColors;
  formatAnswer?: (value: unknown) => string;
  renderBallotActions?: (ballot: PollResultBallot) => React.ReactNode;
};

const VIEWS: Array<{ id: PollResultsView; label: string }> = [
  { id: 'chart', label: 'Chart' },
  { id: 'matrix', label: 'Matrix' },
  { id: 'people', label: 'By person' },
];

function barColor(unanimous: boolean, nearMiss: boolean, percent: number, primary: string): string {
  if (unanimous) return '#10B981';
  if (nearMiss) return '#F59E0B';
  if (percent > 0) return primary || '#3B82F6';
  return '#D1D5DB';
}

export default function MeetingPollResultsViews({
  options,
  ballots,
  inviteeCount,
  omitYear = false,
  status,
  winningOptionId,
  colors,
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
    return <Text style={{ color: colors.textSecondary, fontSize: 14 }}>No votes yet.</Text>;
  }

  if (!active.length) {
    return (
      <Text style={{ color: colors.textSecondary, fontSize: 14 }}>
        No upcoming times left to compare. Past slots stay in vote history only.
      </Text>
    );
  }

  return (
    <View>
      {inviteeScoped ? (
        <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 8 }}>
          Totals match invitee consensus; public votes shown separately.
        </Text>
      ) : null}
      <View style={[styles.toggle, { borderColor: colors.border, backgroundColor: colors.background }]}>
        {VIEWS.map((item) => {
          const selected = view === item.id;
          return (
            <TouchableOpacity
              key={item.id}
              style={[
                styles.toggleBtn,
                selected
                  ? { backgroundColor: colors.card || '#fff', borderColor: colors.border }
                  : null,
              ]}
              onPress={() => setView(item.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: selected ? '700' : '500',
                  color: selected ? colors.text : colors.textSecondary,
                  textAlign: 'center',
                }}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {view === 'chart'
        ? rows.map((row) => (
            <View key={row.option.id} style={styles.chartRow}>
              <View style={styles.chartLabelRow}>
                <Text style={[styles.chartLabel, { color: colors.text }]} numberOfLines={2}>
                  {formatPollSlotLabel(row.option.start_time, omitYear)}
                  {winningOptionId === row.option.id ? ' · Selected' : ''}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, maxWidth: '46%' }}>
                  {formatAvailabilityLabel(row)}
                  {row.unanimous ? ' · everyone' : row.nearMiss ? ' · near' : ''}
                </Text>
              </View>
              <View style={[styles.track, { backgroundColor: colors.border + '55' }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.max(row.percent, row.yes > 0 ? 6 : 0)}%`,
                      backgroundColor: barColor(
                        row.unanimous,
                        row.nearMiss,
                        row.percent,
                        colors.primary,
                      ),
                    },
                  ]}
                />
              </View>
            </View>
          ))
        : null}

      {view === 'matrix' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View>
            <View style={styles.matrixRow}>
              <Text style={[styles.matrixCorner, { color: colors.textSecondary }]}>Person</Text>
              {active.map((option) => (
                <Text
                  key={option.id}
                  style={[styles.matrixHead, { color: colors.textSecondary }]}
                  numberOfLines={3}
                >
                  {formatPollSlotLabel(option.start_time, omitYear)}
                </Text>
              ))}
            </View>
            {ballots.map((ballot) => (
              <View key={ballot.id} style={[styles.matrixRow, { borderTopColor: colors.border }]}>
                <Text style={[styles.matrixName, { color: colors.text }]} numberOfLines={2}>
                  {ballot.voter_name}
                  {ballot.is_invitee === false ? ' (public)' : ''}
                </Text>
                {active.map((option) => {
                  const yes = ballotSaysYes(ballot, option.id);
                  return (
                    <View
                      key={option.id}
                      style={[
                        styles.matrixCell,
                        {
                          backgroundColor: yes ? '#D1FAE5' : colors.border + '33',
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: yes ? '#065F46' : colors.textSecondary,
                          textAlign: 'center',
                        }}
                      >
                        {yes ? 'yes' : 'no'}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ))}
            <View style={[styles.matrixRow, { borderTopColor: colors.border, borderTopWidth: 1 }]}>
              <Text style={[styles.matrixName, { color: colors.textSecondary, fontWeight: '700' }]}>
                Available
              </Text>
              {active.map((option) => {
                const row = rows.find((r) => r.option.id === option.id);
                return (
                  <Text
                    key={option.id}
                    style={[
                      styles.matrixTotal,
                      { color: row?.unanimous ? '#047857' : colors.text },
                    ]}
                    numberOfLines={2}
                  >
                    {row ? formatAvailabilityLabel(row) : '—'}
                  </Text>
                );
              })}
            </View>
            {publicBallots(ballots).length > 0 && inviteeScoped ? (
              <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 8, maxWidth: 320 }}>
                Footer counts invitees first; public yes votes appear as +N.
              </Text>
            ) : null}
          </View>
        </ScrollView>
      ) : null}

      {view === 'people'
        ? ballots.map((ballot) => (
            <View
              key={ballot.id}
              style={[styles.personCard, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                {ballot.voter_name}
                {ballot.normalized_voter_email
                  ? ` (${ballot.normalized_voter_email})`
                  : ''}
                {ballot.is_invitee === false ? ' · public' : ballot.is_invitee ? ' · invitee' : ''}
              </Text>
              {active.map((option) => (
                <Text
                  key={option.id}
                  style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}
                >
                  {formatPollSlotLabel(option.start_time, omitYear)}:{' '}
                  {ballotSaysYes(ballot, option.id) ? 'yes' : 'no'}
                </Text>
              ))}
              {renderBallotActions?.(ballot)}
              {ballot.form_answers &&
              Object.keys(ballot.form_answers).length > 0 &&
              formatAnswer ? (
                <View style={{ marginTop: 8 }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                    Form answers
                  </Text>
                  {Object.entries(ballot.form_answers).map(([key, value]) => (
                    <Text key={key} style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {key}: {formatAnswer(value)}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  chartRow: { marginBottom: 12 },
  chartLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
    alignItems: 'flex-start',
  },
  chartLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  track: { height: 10, borderRadius: 999, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  matrixRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'transparent',
  },
  matrixCorner: {
    width: 96,
    paddingVertical: 8,
    paddingRight: 8,
    fontSize: 11,
    fontWeight: '700',
  },
  matrixHead: {
    width: 108,
    paddingVertical: 8,
    paddingHorizontal: 4,
    fontSize: 11,
    fontWeight: '600',
  },
  matrixName: {
    width: 96,
    paddingVertical: 8,
    paddingRight: 8,
    fontSize: 12,
    fontWeight: '600',
  },
  matrixCell: {
    width: 108,
    marginVertical: 4,
    marginHorizontal: 2,
    paddingVertical: 6,
    borderRadius: 999,
  },
  matrixTotal: {
    width: 108,
    paddingVertical: 8,
    paddingHorizontal: 4,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
  },
  personCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
});
