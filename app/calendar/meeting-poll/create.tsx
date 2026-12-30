import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MinimizableBottomSheet from '../../../components/MinimizableBottomSheet';
import { PlanFeatureGate } from '../../../components/PlanUpgradeNotice';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { meetingPollCreate, meetingPollPublishedForms } from '../../../services/meetingPollApi';
import { combineLocalDateAndTimeStrings, getDeviceIanaTimezone } from '../../../utils/calendarTime';

type SlotDraft = { date: string; time: string };
type PickerMode = 'date' | 'time' | 'datetime';
type PickerTarget = { index: number; mode: PickerMode } | { kind: 'close'; mode: PickerMode };
type FormOption = { id: number; title: string };

const DURATION_CHOICES = [15, 30, 45, 60, 90, 120];

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function todayParts(): SlotDraft {
  const d = new Date();
  d.setMinutes(d.getMinutes() + 30);
  d.setSeconds(0, 0);
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function nextHourSlot(offsetHours: number): SlotDraft {
  const d = new Date();
  d.setHours(d.getHours() + offsetHours, 0, 0, 0);
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function partsFromDate(date: Date): SlotDraft {
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function sameYear(dates: string[]) {
  const years = new Set(dates.filter(Boolean).map((d) => d.slice(0, 4)));
  return years.size <= 1;
}

function formatSlotLabel(slot: SlotDraft, omitYear = false) {
  try {
    const d = combineLocalDateAndTimeStrings(slot.date, slot.time);
    return d.toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(omitYear ? {} : { year: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return `${slot.date} ${slot.time}`;
  }
}

function MeetingPollCreateScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [duration, setDuration] = useState(30);
  const [slots, setSlots] = useState<SlotDraft[]>([nextHourSlot(24), nextHourSlot(48)]);
  const [invitees, setInvitees] = useState<string[]>([]);
  const [inviteDraft, setInviteDraft] = useState('');
  const [autoConfirm, setAutoConfirm] = useState(true);
  const [requireEmailVerification, setRequireEmailVerification] = useState(true);
  const [addReachLink, setAddReachLink] = useState(true);
  const [customMeetingUrl, setCustomMeetingUrl] = useState('');
  const [formId, setFormId] = useState<number | null>(null);
  const [forms, setForms] = useState<FormOption[]>([]);
  const [formPickerOpen, setFormPickerOpen] = useState(false);
  const [closeDate, setCloseDate] = useState('');
  const [closeTime, setCloseTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [iosPickerNonce, setIosPickerNonce] = useState(0);
  const formSheetBottomPad = Math.max(insets.bottom, 12);
  const omitYear = useMemo(
    () => sameYear([...slots.map((s) => s.date), closeDate]),
    [slots, closeDate],
  );

  useEffect(() => {
    (async () => {
      try {
        setForms(await meetingPollPublishedForms());
      } catch {
        setForms([]);
      }
    })();
  }, []);

  const pickerValue = useMemo(() => {
    if (!pickerTarget) return new Date();
    if ('kind' in pickerTarget) {
      const date = closeDate || todayParts().date;
      const time = closeTime || '17:00';
      return combineLocalDateAndTimeStrings(date, time);
    }
    const slot = slots[pickerTarget.index] || todayParts();
    return combineLocalDateAndTimeStrings(slot.date, slot.time);
  }, [pickerTarget, slots, closeDate, closeTime, iosPickerNonce]);

  const writeWhen = (target: PickerTarget, date: Date) => {
    const parts = partsFromDate(date);
    if ('kind' in target) {
      if (target.mode !== 'time') setCloseDate(parts.date);
      if (target.mode !== 'date') setCloseTime(parts.time);
      return;
    }
    setSlots((prev) =>
      prev.map((slot, i) => {
        if (i !== target.index) return slot;
        if (target.mode === 'date') return { ...slot, date: parts.date };
        if (target.mode === 'time') return { ...slot, time: parts.time };
        return parts;
      })
    );
  };

  const applyPicked = (date: Date) => {
    if (!pickerTarget) return;
    writeWhen(pickerTarget, date);
  };

  const openWhen = (target: PickerTarget, current: Date) => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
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
              writeWhen({ ...target, mode: 'datetime' }, next);
            },
          });
        },
      });
      return;
    }
    setPickerTarget({ ...target, mode: 'datetime' });
    setIosPickerNonce((n) => n + 1);
  };

  const addInvitee = () => {
    const incoming = inviteDraft
      .split(/[,;\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    if (!incoming.length) return;
    const invalid = incoming.filter((email) => !isEmail(email));
    if (invalid.length) {
      Alert.alert('Invitees', 'Enter a valid email address.');
      return;
    }
    setInvitees((prev) => {
      const seen = new Set(prev);
      incoming.forEach((email) => seen.add(email));
      return Array.from(seen);
    });
    setInviteDraft('');
  };

  const save = async () => {
    const options = slots
      .filter((s) => s.date && s.time)
      .map((s) => ({ start_time: combineLocalDateAndTimeStrings(s.date, s.time).toISOString() }));
    if (!title.trim() || options.length < 2) {
      Alert.alert('Meeting poll', 'Enter a title and at least two proposed times.');
      return;
    }
    const closes_at =
      closeDate && closeTime
        ? combineLocalDateAndTimeStrings(closeDate, closeTime).toISOString()
        : null;
    if (closes_at) {
      const latestStart = Math.max(...options.map((option) => new Date(option.start_time).getTime()));
      if (new Date(closes_at).getTime() >= latestStart) {
        Alert.alert('Meeting poll', 'The closing time must be before the last meeting time.');
        return;
      }
    }
    setSaving(true);
    try {
      const data = await meetingPollCreate({
        title: title.trim(),
        description: description.trim() || null,
        duration_minutes: duration,
        timezone: getDeviceIanaTimezone(),
        options,
        invitees,
        auto_confirm: autoConfirm,
        require_email_verification: requireEmailVerification,
        add_reach_link: addReachLink,
        custom_meeting_url: addReachLink ? null : customMeetingUrl.trim() || null,
        form_id: formId,
        closes_at,
      });
      const shareUrl = data.poll?.share_url;
      if (shareUrl) {
        try {
          await Clipboard.setStringAsync(shareUrl);
        } catch {
          /* ignore */
        }
        Alert.alert('Poll created', 'Share link copied to clipboard.', [
          {
            text: 'Open',
            onPress: () => router.replace(`/calendar/meeting-poll/${data.poll.id}`),
          },
        ]);
      } else {
        router.replace(`/calendar/meeting-poll/${data.poll.id}`);
      }
    } catch (e: any) {
      Alert.alert('Meeting poll', e?.response?.data?.error || 'Could not create poll');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.text }]}>New poll</Text>
        <TouchableOpacity onPress={save} disabled={saving}>
          <Text style={{ color: colors.primary, fontWeight: '700' }}>{saving ? '…' : 'Create'}</Text>
        </TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40 }}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>Title</Text>
        <TextInput
          style={[styles.input, { color: colors.text, borderColor: colors.border }]}
          value={title}
          onChangeText={setTitle}
          placeholder="Team sync"
          placeholderTextColor={colors.textSecondary}
        />
        <Text style={[styles.label, { color: colors.textSecondary }]}>Description (optional)</Text>
        <TextInput
          style={[styles.input, { color: colors.text, borderColor: colors.border, minHeight: 64 }]}
          value={description}
          onChangeText={setDescription}
          multiline
          placeholderTextColor={colors.textSecondary}
        />
        <Text style={[styles.label, { color: colors.textSecondary }]}>Duration</Text>
        <View style={styles.chipRow}>
          {DURATION_CHOICES.map((minutes) => {
            const selected = duration === minutes;
            return (
              <TouchableOpacity
                key={minutes}
                style={[
                  styles.chip,
                  { borderColor: selected ? colors.primary : colors.border },
                  selected ? { backgroundColor: `${colors.primary}14` } : null,
                ]}
                onPress={() => setDuration(minutes)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`${minutes} minutes`}
              >
                <Text style={{ color: selected ? colors.primary : colors.text, fontWeight: selected ? '700' : '500' }}>
                  {minutes} min
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.label, { color: colors.textSecondary }]}>Proposed times</Text>
        {slots.map((slot, idx) => (
          <View key={`${slot.date}-${slot.time}-${idx}`} style={[styles.timeRow, { borderColor: colors.border }]}>
            <TouchableOpacity
              style={styles.timeMain}
              onPress={() =>
                openWhen({ index: idx, mode: 'datetime' }, combineLocalDateAndTimeStrings(slot.date, slot.time))
              }
              accessibilityRole="button"
              accessibilityLabel={`Change ${formatSlotLabel(slot, omitYear)}`}
            >
              <Ionicons name="calendar-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '600', flex: 1 }}>
                {formatSlotLabel(slot, omitYear)}
              </Text>
            </TouchableOpacity>
            {slots.length > 2 ? (
              <TouchableOpacity
                onPress={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${formatSlotLabel(slot, omitYear)}`}
                hitSlop={8}
              >
                <Ionicons name="close" size={20} color="#dc2626" />
              </TouchableOpacity>
            ) : null}
          </View>
        ))}
        <TouchableOpacity
          style={styles.addRow}
          onPress={() => {
            if (slots.length >= 10) return;
            setSlots((prev) => [...prev, nextHourSlot(24 * (prev.length + 1))]);
          }}
          accessibilityRole="button"
          accessibilityLabel="Add a time"
        >
          <Ionicons name="add" size={18} color={colors.primary} />
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Add a time</Text>
        </TouchableOpacity>

        <Text style={[styles.label, { color: colors.textSecondary }]}>Invitees</Text>
        {invitees.map((email) => (
          <View key={email} style={[styles.timeRow, { borderColor: colors.border }]}>
            <Text style={{ color: colors.text, flex: 1 }} numberOfLines={1}>{email}</Text>
            <TouchableOpacity
              onPress={() => setInvitees((prev) => prev.filter((item) => item !== email))}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${email}`}
              hitSlop={8}
            >
              <Ionicons name="close" size={20} color="#dc2626" />
            </TouchableOpacity>
          </View>
        ))}
        <View style={styles.inviteRow}>
          <TextInput
            style={[styles.input, styles.inviteInput, { color: colors.text, borderColor: colors.border }]}
            value={inviteDraft}
            onChangeText={setInviteDraft}
            placeholder="name@example.com"
            placeholderTextColor={colors.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            onSubmitEditing={addInvitee}
            returnKeyType="done"
          />
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: colors.primary }]}
            onPress={addInvitee}
            accessibilityRole="button"
            accessibilityLabel="Add invitee"
          >
            <Text style={styles.addBtnText}>Add</Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.label, { color: colors.textSecondary }]}>Optional form</Text>
        <TouchableOpacity
          style={[styles.pickerBtn, { borderColor: colors.border }]}
          onPress={() => setFormPickerOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Attach optional form"
        >
          <Text style={{ color: colors.text }}>
            {formId ? forms.find((f) => f.id === formId)?.title || `Form ${formId}` : 'No form'}
          </Text>
        </TouchableOpacity>

        <Text style={[styles.label, { color: colors.textSecondary }]}>Vote deadline</Text>
        <View style={[styles.timeRow, { borderColor: colors.border }]}>
          <TouchableOpacity
            style={styles.timeMain}
            onPress={() =>
              openWhen(
                { kind: 'close', mode: 'datetime' },
                combineLocalDateAndTimeStrings(closeDate || todayParts().date, closeTime || '17:00')
              )
            }
            accessibilityRole="button"
            accessibilityLabel="Set vote deadline"
          >
            <Ionicons name="time-outline" size={18} color={colors.primary} />
            <Text style={{ color: closeDate && closeTime ? colors.text : colors.textSecondary, fontWeight: '600', flex: 1 }}>
              {closeDate && closeTime
                ? formatSlotLabel({ date: closeDate, time: closeTime }, omitYear)
                : 'No deadline'}
            </Text>
          </TouchableOpacity>
          {closeDate || closeTime ? (
            <TouchableOpacity
              onPress={() => {
                setCloseDate('');
                setCloseTime('');
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear deadline"
              hitSlop={8}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.row}>
          <Text style={{ color: colors.text, flex: 1 }}>Add Reach meeting link on confirm</Text>
          <Switch
            value={addReachLink}
            onValueChange={(v) => {
              setAddReachLink(v);
              if (v) setCustomMeetingUrl('');
            }}
          />
        </View>
        {!addReachLink ? (
          <>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Custom meeting URL</Text>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              value={customMeetingUrl}
              onChangeText={setCustomMeetingUrl}
              autoCapitalize="none"
              placeholder="https://zoom.us/j/…"
              placeholderTextColor={colors.textSecondary}
            />
          </>
        ) : null}
        <View style={styles.row}>
          <Text style={{ color: colors.text, flex: 1 }}>Require email verification to vote</Text>
          <Switch value={requireEmailVerification} onValueChange={setRequireEmailVerification} />
        </View>
        <View style={styles.row}>
          <Text style={{ color: colors.text, flex: 1 }}>Auto-lock when everyone agrees on one time</Text>
          <Switch value={autoConfirm} onValueChange={setAutoConfirm} />
        </View>
      </ScrollView>

      {Platform.OS === 'ios' && pickerTarget ? (
        <View style={[styles.iosPicker, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.row}>
            <TouchableOpacity onPress={() => setPickerTarget(null)}>
              <Text style={{ color: colors.primary, fontWeight: '600' }}>Done</Text>
            </TouchableOpacity>
          </View>
          <DateTimePicker
            value={pickerValue}
            mode={pickerTarget.mode}
            display="spinner"
            onChange={(_event, date) => {
              if (date) applyPicked(date);
            }}
          />
        </View>
      ) : null}

      {formPickerOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          presentationStyle="overFullScreen"
          statusBarTranslucent
          onRequestClose={() => setFormPickerOpen(false)}
        >
          <GestureHandlerRootView style={styles.formSheetHost}>
            <MinimizableBottomSheet
              visible={formPickerOpen}
              onClose={() => setFormPickerOpen(false)}
              title="Attach form"
              minimizable={false}
              heightRatio={0.72}
              paddingBottom={formSheetBottomPad}
            >
              <ScrollView
                style={styles.formSheetScroll}
                contentContainerStyle={styles.formSheetScrollContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator
              >
                <TouchableOpacity
                  style={[
                    styles.formOption,
                    { borderColor: colors.border },
                    formId == null ? { backgroundColor: `${colors.primary}12` } : null,
                  ]}
                  onPress={() => {
                    setFormId(null);
                    setFormPickerOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="No form"
                >
                  <Text style={{ color: colors.text, fontWeight: formId == null ? '700' : '500' }}>
                    No form
                  </Text>
                  {formId == null ? (
                    <Ionicons name="checkmark" size={20} color={colors.primary} />
                  ) : null}
                </TouchableOpacity>
                {forms.map((f) => {
                  const selected = formId === f.id;
                  return (
                    <TouchableOpacity
                      key={f.id}
                      style={[
                        styles.formOption,
                        { borderColor: colors.border },
                        selected ? { backgroundColor: `${colors.primary}12` } : null,
                      ]}
                      onPress={() => {
                        setFormId(f.id);
                        setFormPickerOpen(false);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={f.title}
                    >
                      <Text
                        style={{ color: colors.text, fontWeight: selected ? '700' : '500', flex: 1 }}
                        numberOfLines={3}
                      >
                        {f.title}
                      </Text>
                      {selected ? (
                        <Ionicons name="checkmark" size={20} color={colors.primary} />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
                {forms.length === 0 ? (
                  <Text style={{ color: colors.textSecondary, paddingVertical: 12 }}>
                    No published forms available.
                  </Text>
                ) : null}
              </ScrollView>
            </MinimizableBottomSheet>
          </GestureHandlerRootView>
        </Modal>
      ) : null}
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
  label: { fontSize: 13, marginBottom: 6, marginTop: 10 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 12 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 8,
  },
  timeMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    marginBottom: 8,
  },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  inviteInput: { flex: 1 },
  addBtn: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  addBtnText: { color: '#fff', fontWeight: '700' },
  pickerBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iosPicker: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  formSheetHost: { flex: 1 },
  formSheetScroll: { flex: 1 },
  formSheetScrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 10,
  },
  formOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
});

export default function MeetingPollCreateRoute() {
  return (
    <PlanFeatureGate feature="feature_meeting_polls" title="New poll">
      <MeetingPollCreateScreen />
    </PlanFeatureGate>
  );
}
