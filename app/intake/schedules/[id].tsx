import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderIcon, { appHeaderButtonStyle } from '../../../components/AppHeaderIcon';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import {
  ChoiceChips,
  Field,
  MonthDayField,
  MonthField,
  NumberField,
  useIntakeFormStyles,
} from '../../../components/intake/IntakeFormParts';
import SaveToDestinationPicker, {
  emptySaveTo,
  saveToFromRecord,
  type SaveToValue,
} from '../../../components/SaveToDestinationPicker';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { apiService } from '../../../services/api';
import {
  INTAKE_SCHEDULE_STATUS_COLORS,
  INTAKE_SCHEDULE_STATUS_LABELS,
  INTAKE_STATUS_LABELS,
  INTAKE_WEEKDAY_OPTIONS,
  type IntakeScheduleDetail,
  type IntakeScheduleFrequency,
  type IntakeWeekday,
} from '../../../types/intake';
import { truncateAppHeaderTitle } from '../../../utils/chatTitleDisplay';
import { parseUtcMs } from '../../../utils/timeFormatting';

const FREQ_OPTIONS: { value: IntakeScheduleFrequency; label: string }[] = [
  { value: 'once', label: 'Once' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

const FREQ_UNITS: Record<Exclude<IntakeScheduleFrequency, 'once'>, string> = {
  weekly: 'weeks',
  monthly: 'months',
  quarterly: 'quarters',
  yearly: 'years',
};

const WEEKDAY_OPTIONS = INTAKE_WEEKDAY_OPTIONS.map((o) => ({ value: o.value, label: o.label.slice(0, 3) }));

function formatWhen(iso?: string | null): string {
  if (!iso) return '—';
  const ms = parseUtcMs(iso);
  if (Number.isNaN(ms)) return '—';
  try {
    return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

export default function IntakeScheduleDetailScreen() {
  const router = useRouter();
  const { id: idParam } = useLocalSearchParams<{ id: string }>();
  const scheduleId = Number(idParam);
  const colors = useThemeColors();
  const form = useIntakeFormStyles();

  const [schedule, setSchedule] = useState<IntakeScheduleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const [editFreq, setEditFreq] = useState<IntakeScheduleFrequency>('monthly');
  const [editInterval, setEditInterval] = useState(1);
  const [editByWeekday, setEditByWeekday] = useState<IntakeWeekday>('MO');
  const [editByMonthDay, setEditByMonthDay] = useState(1);
  const [editByMonth, setEditByMonth] = useState(1);
  const [editDueAfter, setEditDueAfter] = useState(14);
  const [editReminderMax, setEditReminderMax] = useState(30);
  const [editTimezone, setEditTimezone] = useState('UTC');
  const [saveTo, setSaveTo] = useState<SaveToValue>(emptySaveTo());

  const load = useCallback(async (soft = false) => {
    if (!Number.isFinite(scheduleId) || scheduleId <= 0) {
      setLoading(false);
      return;
    }
    if (!soft) setLoading(true);
    try {
      const res = await apiService.getIntakeSchedule(scheduleId);
      if (res.success && res.schedule) {
        const s = res.schedule as IntakeScheduleDetail;
        setSchedule(s);
        setEditFreq((s.frequency as IntakeScheduleFrequency) || 'monthly');
        setEditInterval(Math.max(1, s.interval_count || 1));
        setEditByWeekday((s.by_weekday as IntakeWeekday) || 'MO');
        setEditByMonthDay(s.by_month_day ?? 1);
        setEditByMonth(s.by_month ?? 1);
        setEditDueAfter(s.due_after_days ?? 14);
        setEditReminderMax(s.reminder_max_days ?? 30);
        setEditTimezone(s.timezone || 'UTC');
        setSaveTo(saveToFromRecord(s));
      } else if (!soft) {
        Alert.alert('Error', res.message || 'Schedule not found');
      }
    } catch (e: any) {
      if (!soft) Alert.alert('Error', e.message || 'Failed to load schedule');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [scheduleId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const patchStatus = async (status: 'active' | 'paused' | 'completed') => {
    if (!schedule || busy) return;
    const run = async () => {
      setBusy(true);
      try {
        const res = await apiService.patchIntakeSchedule(schedule.id, { status });
        if (res.success && res.schedule) {
          setSchedule(res.schedule as IntakeScheduleDetail);
        } else {
          Alert.alert('Error', res.message || 'Could not update schedule');
        }
      } catch (e: any) {
        Alert.alert('Error', e.message || 'Could not update schedule');
      } finally {
        setBusy(false);
      }
    };
    if (status === 'completed') {
      Alert.alert('End schedule?', 'No more Collections will be created.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'End', style: 'destructive', onPress: () => void run() },
      ]);
      return;
    }
    await run();
  };

  const saveCadence = async () => {
    if (!schedule || busy) return;
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        frequency: editFreq,
        interval_count: Math.max(1, editInterval),
        due_after_days: Math.max(1, editDueAfter),
        reminder_max_days: Math.max(1, editReminderMax),
        timezone: editTimezone.trim() || 'UTC',
        destination_folder_id: saveTo.destination_folder_id,
        save_to_type: saveTo.save_to_type,
        save_to_connection_id: saveTo.save_to_connection_id,
        save_to_external_folder_id: saveTo.save_to_external_folder_id,
        save_to_external_folder_path: saveTo.save_to_external_folder_path,
      };
      if (editFreq === 'weekly') {
        payload.by_weekday = editByWeekday;
        payload.by_month_day = null;
        payload.by_month = null;
      } else if (editFreq === 'yearly') {
        payload.by_month_day = editByMonthDay;
        payload.by_month = editByMonth;
        payload.by_weekday = null;
      } else if (editFreq === 'once') {
        payload.by_month_day = null;
        payload.by_month = null;
        payload.by_weekday = null;
      } else {
        payload.by_month_day = editByMonthDay;
        payload.by_month = null;
        payload.by_weekday = null;
      }
      const res = await apiService.patchIntakeSchedule(schedule.id, payload);
      if (res.success && res.schedule) {
        setSchedule(res.schedule as IntakeScheduleDetail);
        setEditing(false);
        Alert.alert('Saved', 'Schedule cadence was updated.');
      } else {
        Alert.alert('Error', res.message || 'Could not save cadence');
      }
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not save cadence');
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.background },
        header: {
          flexDirection: 'row',
          alignItems: 'center',
          padding: 16,
          backgroundColor: colors.headerBackground,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
        center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
        card: {
          backgroundColor: colors.card,
          marginTop: 8,
          padding: 16,
        },
        title: { fontSize: 20, fontWeight: '700', color: colors.text },
        subtitle: { fontSize: 16, color: colors.textSecondary, marginTop: 4 },
        badge: {
          alignSelf: 'flex-start',
          marginTop: 10,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 12,
        },
        badgeText: { fontSize: 13, fontWeight: '600' },
        metaGrid: { marginTop: 16, gap: 12 },
        metaLabel: { fontSize: 14, color: colors.textSecondary, marginBottom: 2 },
        metaValue: { fontSize: 16, fontWeight: '600', color: colors.text },
        actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
        actionBtn: {
          minHeight: 44,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 16,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
        },
        actionBtnPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
        actionBtnDanger: {},
        actionText: { fontSize: 15, fontWeight: '600', color: colors.text },
        actionTextPrimary: { color: '#fff' },
        actionTextDanger: { color: colors.error },
        sectionTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 10 },
        collectionRow: {
          paddingVertical: 12,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
        },
        collectionTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.text },
        collectionMeta: { fontSize: 14, color: colors.textSecondary, marginTop: 2 },
      }),
    [colors]
  );

  if (!Number.isFinite(scheduleId) || scheduleId <= 0) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.header}>
          <AppBackButton />
          <AppHeaderTitle>Schedule</AppHeaderTitle>
        </View>
        <View style={styles.center}>
          <Text style={{ color: colors.text }}>Invalid schedule</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loading && !schedule) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.header}>
          <AppBackButton />
          <AppHeaderTitle>Schedule</AppHeaderTitle>
        </View>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#007AFF" />
        </View>
      </SafeAreaView>
    );
  }

  if (!schedule) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.header}>
          <AppBackButton />
          <AppHeaderTitle>Schedule</AppHeaderTitle>
        </View>
        <View style={styles.center}>
          <Text style={{ color: colors.text }}>Schedule not found</Text>
        </View>
      </SafeAreaView>
    );
  }

  const statusColor =
    INTAKE_SCHEDULE_STATUS_COLORS[schedule.status] || INTAKE_SCHEDULE_STATUS_COLORS.completed;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle shrink={false}>
          {truncateAppHeaderTitle(schedule.title || 'Schedule')}
        </AppHeaderTitle>
        <TouchableOpacity
          style={appHeaderButtonStyle}
          onPress={() => {
            setRefreshing(true);
            void load(true);
          }}
          disabled={refreshing}
          accessibilityLabel="Refresh"
          accessibilityRole="button"
        >
          <AppHeaderIcon name="refresh" color={refreshing ? '#999' : '#007AFF'} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load(true);
            }}
            tintColor="#007AFF"
          />
        }
      >
        <View style={styles.card}>
          <Text style={styles.title}>{schedule.title}</Text>
          <Text style={styles.subtitle}>{schedule.cadence_summary || schedule.frequency}</Text>
          <View style={[styles.badge, { backgroundColor: statusColor.bg }]}>
            <Text style={[styles.badgeText, { color: statusColor.text }]}>
              {INTAKE_SCHEDULE_STATUS_LABELS[schedule.status] || schedule.status}
            </Text>
          </View>

          <View style={styles.metaGrid}>
            <View>
              <Text style={styles.metaLabel}>Next request</Text>
              <Text style={styles.metaValue}>
                {schedule.next_run_at
                  ? formatWhen(schedule.next_run_at)
                  : schedule.status === 'completed'
                    ? 'Ended'
                    : '—'}
              </Text>
            </View>
            <View>
              <Text style={styles.metaLabel}>Reminder cadence</Text>
              <Text style={styles.metaValue}>
                {schedule.reminder_preset || 'standard'}
                {schedule.reminder_max_days ? ` · stop after ${schedule.reminder_max_days}d` : ''}
              </Text>
            </View>
            <View>
              <Text style={styles.metaLabel}>Due</Text>
              <Text style={styles.metaValue}>
                {schedule.due_after_days || 14} days after we send
                {schedule.estimated_next_due_at
                  ? `\nEst. next due ${formatWhen(schedule.estimated_next_due_at)}`
                  : ''}
              </Text>
            </View>
            <View>
              <Text style={styles.metaLabel}>Save to</Text>
              <Text style={styles.metaValue}>
                {schedule.save_to_type === 'external'
                  ? schedule.save_to_external_folder_path || schedule.save_to_external_folder_id || 'External drive'
                  : 'GrabDocs'}
              </Text>
            </View>
            <View>
              <Text style={styles.metaLabel}>Client</Text>
              <Text style={styles.metaValue}>
                {schedule.client_name || schedule.client_primary_email || '—'}
              </Text>
            </View>
            <View>
              <Text style={styles.metaLabel}>Timezone</Text>
              <Text style={styles.metaValue}>{schedule.timezone || 'UTC'}</Text>
            </View>
          </View>

          <View style={styles.actions}>
            {schedule.status === 'active' ? (
              <FeedbackTouchable
                style={styles.actionBtn}
                onPress={() => void patchStatus('paused')}
                disabled={busy}
                loading={busy}
              >
                <Text style={styles.actionText}>Pause</Text>
              </FeedbackTouchable>
            ) : null}
            {schedule.status === 'paused' ? (
              <FeedbackTouchable
                style={[styles.actionBtn, styles.actionBtnPrimary]}
                onPress={() => void patchStatus('active')}
                disabled={busy}
                loading={busy}
                spinnerColor="#fff"
              >
                <Text style={[styles.actionText, styles.actionTextPrimary]}>Resume</Text>
              </FeedbackTouchable>
            ) : null}
            {schedule.status !== 'completed' ? (
              <>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setEditing((v) => !v)}
                  disabled={busy}
                >
                  <Text style={styles.actionText}>{editing ? 'Cancel edit' : 'Edit cadence'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.actionBtnDanger]}
                  onPress={() => void patchStatus('completed')}
                  disabled={busy}
                >
                  <Text style={[styles.actionText, styles.actionTextDanger]}>End</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </View>
        </View>

        {editing ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Edit cadence</Text>
            <Text style={form.label}>Where files go</Text>
            <SaveToDestinationPicker
              value={saveTo}
              onChange={setSaveTo}
              workspaceId={schedule.workspace_id}
              storageKey={`save_to_draft:schedule_${schedule.id}`}
              getFormDraft={() => ({ saveTo, editFreq, editDueAfter })}
            />
            <View style={{ height: 16 }} />
            <Field label="Repeat">
              <ChoiceChips options={FREQ_OPTIONS} value={editFreq} onChange={setEditFreq} />
            </Field>
            {editFreq !== 'once' ? (
              <NumberField
                label={`Every how many ${FREQ_UNITS[editFreq]}?`}
                value={editInterval}
                onChange={setEditInterval}
              />
            ) : null}
            {editFreq === 'weekly' ? (
              <Field label="Weekday">
                <ChoiceChips options={WEEKDAY_OPTIONS} value={editByWeekday} onChange={setEditByWeekday} />
              </Field>
            ) : null}
            {editFreq === 'yearly' ? <MonthField value={editByMonth} onChange={setEditByMonth} /> : null}
            {editFreq === 'monthly' || editFreq === 'quarterly' || editFreq === 'yearly' ? (
              <MonthDayField value={editByMonthDay} onChange={setEditByMonthDay} />
            ) : null}
            <NumberField label="Days to reply after each request" value={editDueAfter} onChange={setEditDueAfter} />
            <NumberField label="Stop reminding after (days)" value={editReminderMax} onChange={setEditReminderMax} />
            <Field label="Timezone">
              <TextInput
                style={form.input}
                value={editTimezone}
                onChangeText={setEditTimezone}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Field>
            <FeedbackTouchable
              style={form.primaryButton}
              onPress={() => void saveCadence()}
              disabled={busy}
              loading={busy}
              spinnerColor="#fff"
            >
              <Text style={form.primaryButtonText}>Save cadence</Text>
            </FeedbackTouchable>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            Collections ({schedule.collections?.length ?? 0})
          </Text>
          {(schedule.collections || []).length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 15 }}>
              No Collections yet. The next request will create one.
            </Text>
          ) : (
            (schedule.collections || []).map((c) => {
              const pct = c.progress?.percent ?? 0;
              const statusLabel =
                (INTAKE_STATUS_LABELS as Record<string, string>)[c.status] || c.status;
              return (
                <TouchableOpacity
                  key={c.id}
                  style={styles.collectionRow}
                  onPress={() => router.push(`/intake/${c.id}` as any)}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.collectionTitle} numberOfLines={1}>
                      {c.period_label || c.title}
                    </Text>
                    <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
                  </View>
                  <Text style={styles.collectionMeta}>
                    {statusLabel}
                    {c.progress ? ` · ${pct}%` : ''}
                    {!c.sent_at ? ' · not sent yet' : ''}
                  </Text>
                </TouchableOpacity>
              );
            })
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
