import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import ClientsButton from '../../components/clients/ClientsButton';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import {
  ChecklistEditor,
  ChoiceChips,
  DateField,
  Field,
  MonthDayField,
  MonthField,
  NumberField,
  ReminderPicker,
  reminderPayload,
  SendersEditor,
  SwitchRow,
  useIntakeFormStyles,
} from '../../components/intake/IntakeFormParts';
import SaveIntakeTemplateSheet from '../../components/intake/SaveIntakeTemplateSheet';
import SaveToDestinationPicker, {
  clearSaveToDraft,
  emptySaveTo,
  loadSaveToDraft,
  type SaveToValue,
} from '../../components/SaveToDestinationPicker';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService } from '../../services/api';
import { getClient, primaryEmail, setItemClients } from '../../services/clientsApi';
import {
  INTAKE_WEEKDAY_OPTIONS,
  type IntakeTemplate,
  type IntakeWeekday,
  type ReminderPreset,
} from '../../types/intake';
import { invalidEmailsMessage } from '../../utils/emailValidation';
import {
  filterValidSenders,
  getInvalidSenderEmails,
  hasSenderEmail,
  prefillSendersWithEmail,
  primaryEmailFromSenders,
  type IntakeChecklistEditItem,
  type IntakeSenderForm,
} from '../../utils/intakeSenders';

type StartMode = 'now' | 'later';
type RepeatMode = 'none' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'custom';
type CustomUnit = 'weeks' | 'months' | 'years';
type EndsMode = 'never' | 'on_date' | 'after_n';

const SAVE_TO_DRAFT_KEY = 'save_to_draft:intake_create';

const START_OPTIONS: { value: StartMode; label: string }[] = [
  { value: 'now', label: 'Now' },
  { value: 'later', label: 'Later' },
];
const REPEAT_OPTIONS: { value: RepeatMode; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'custom', label: 'Custom' },
];
const UNIT_OPTIONS: { value: CustomUnit; label: string }[] = [
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' },
  { value: 'years', label: 'Years' },
];
const ENDS_OPTIONS: { value: EndsMode; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'on_date', label: 'On a date' },
  { value: 'after_n', label: 'After a number' },
];
const WEEKDAY_OPTIONS = INTAKE_WEEKDAY_OPTIONS.map((o) => ({ value: o.value, label: o.label.slice(0, 3) }));

const emptyItem = (): IntakeChecklistEditItem => ({ label: '', description: '', required: true });

function itemsFromTemplate(template: IntakeTemplate): IntakeChecklistEditItem[] {
  return template.items.length > 0
    ? template.items.map((i) => ({
        label: i.label,
        description: i.description || '',
        required: i.required,
      }))
    : [emptyItem()];
}

function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export default function CreateIntakeScreen() {
  const router = useRouter();
  const { template: templateParam, client_id: clientIdParam } = useLocalSearchParams<{
    template?: string;
    client_id?: string;
  }>();
  const colors = useThemeColors();
  const form = useIntakeFormStyles();
  const [submitting, setSubmitting] = useState(false);

  const [templates, setTemplates] = useState<IntakeTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [savingAsTemplate, setSavingAsTemplate] = useState(false);

  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>([]);
  const [senders, setSenders] = useState<IntakeSenderForm[]>([{ name: '', email: '' }]);
  const [items, setItems] = useState<IntakeChecklistEditItem[]>([emptyItem()]);
  const [dueAt, setDueAt] = useState('');

  const [saveTo, setSaveTo] = useState<SaveToValue>(emptySaveTo());
  const [grabdocsFolderName, setGrabdocsFolderName] = useState('My Files (root)');
  const [reminderPreset, setReminderPreset] = useState<ReminderPreset>('standard');
  const [customReminder, setCustomReminder] = useState({ first: 48, repeat: 72, max: 4 });
  const [autoVerify, setAutoVerify] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [startMode, setStartMode] = useState<StartMode>('now');
  const [startAtDate, setStartAtDate] = useState('');
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('none');
  const [customInterval, setCustomInterval] = useState(1);
  const [customUnit, setCustomUnit] = useState<CustomUnit>('months');
  const [byWeekday, setByWeekday] = useState<IntakeWeekday>('MO');
  const [byMonthDay, setByMonthDay] = useState(1);
  const [byMonth, setByMonth] = useState(1);
  const [endsMode, setEndsMode] = useState<EndsMode>('never');
  const [endsOnDate, setEndsOnDate] = useState('');
  const [endsAfterN, setEndsAfterN] = useState(12);
  const [dueAfterDays, setDueAfterDays] = useState(14);
  const [reminderMaxDays, setReminderMaxDays] = useState(30);

  const isScheduling = startMode === 'later' || repeatMode !== 'none';
  const repeatsWeekly = repeatMode === 'weekly' || (repeatMode === 'custom' && customUnit === 'weeks');
  const repeatsYearly = repeatMode === 'yearly' || (repeatMode === 'custom' && customUnit === 'years');
  const repeatsByMonthDay = repeatMode !== 'none' && !repeatsWeekly;

  useEffect(() => {
    const raw = Array.isArray(clientIdParam) ? clientIdParam[0] : clientIdParam;
    const id = typeof raw === 'string' && /^\d+$/.test(raw) ? parseInt(raw, 10) : null;
    if (id != null) {
      setSelectedClientIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
  }, [clientIdParam]);

  // Connecting a drive leaves this screen, so put back what was typed.
  useEffect(() => {
    void (async () => {
      const draft = await loadSaveToDraft<{
        title?: string;
        clientName?: string;
        saveTo?: SaveToValue;
        grabdocsFolderName?: string;
      }>(SAVE_TO_DRAFT_KEY);
      if (!draft) return;
      if (draft.title) setTitle(draft.title);
      if (draft.clientName) setClientName(draft.clientName);
      if (draft.saveTo) setSaveTo(draft.saveTo);
      if (draft.grabdocsFolderName) setGrabdocsFolderName(draft.grabdocsFolderName);
      setMoreOpen(true);
      await clearSaveToDraft(SAVE_TO_DRAFT_KEY);
    })();
  }, []);

  const loadTemplates = async (): Promise<IntakeTemplate[]> => {
    try {
      const response = await apiService.getIntakeTemplates();
      if (response.success) {
        const loaded: IntakeTemplate[] = response.templates || [];
        setTemplates(loaded);
        return loaded;
      }
    } catch (error) {
      console.error('Load intake templates error:', error);
    }
    return [];
  };

  useEffect(() => {
    void (async () => {
      const loaded = await loadTemplates();
      const wanted = templateParam ? loaded.find((t) => t.id === Number(templateParam)) : undefined;
      if (wanted) {
        setSelectedTemplateId(wanted.id);
        setItems(itemsFromTemplate(wanted));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the template this screen opened with
  }, []);

  const applyTemplate = (templateId: number) => {
    setSelectedTemplateId(templateId || null);
    const template = templates.find((t) => t.id === templateId);
    if (template) setItems(itemsFromTemplate(template));
  };

  const changeClients = async (ids: number[]) => {
    setSelectedClientIds(ids);
    if (!ids[0] || (clientName.trim() && hasSenderEmail(senders))) return;
    try {
      const client = await getClient(ids[0]);
      setClientName((prev) => (prev.trim() ? prev : client.display_name));
      const email = primaryEmail(client);
      if (email) setSenders((prev) => prefillSendersWithEmail(prev, email));
    } catch {
      /* The user can still type the details. */
    }
  };

  const openSaveTemplate = () => {
    if (!items.some((i) => i.label.trim())) {
      Alert.alert('Nothing to save yet', 'Add at least one document first.');
      return;
    }
    setSavingAsTemplate(true);
  };

  const buildSchedule = (): Record<string, unknown> => {
    let frequency: string = repeatMode === 'none' ? 'once' : repeatMode;
    let interval_count = 1;
    if (repeatMode === 'custom') {
      interval_count = Math.max(1, customInterval);
      frequency = customUnit === 'weeks' ? 'weekly' : customUnit === 'years' ? 'yearly' : 'monthly';
    }
    const schedule: Record<string, unknown> = {
      frequency,
      interval_count,
      send_now: startMode === 'now',
      due_after_days: dueAfterDays,
      reminder_max_days: Math.max(1, reminderMaxDays),
      timezone: deviceTimezone(),
      start_at: startMode === 'later' ? `${startAtDate}T09:00:00` : new Date().toISOString(),
    };
    if (frequency === 'weekly') schedule.by_weekday = byWeekday;
    if (['monthly', 'quarterly', 'yearly'].includes(frequency)) schedule.by_month_day = byMonthDay;
    if (frequency === 'yearly') schedule.by_month = byMonth;
    if (endsMode === 'on_date') schedule.end_at = `${endsOnDate}T23:59:59`;
    if (endsMode === 'after_n') schedule.max_occurrences = Math.max(1, endsAfterN);
    return schedule;
  };

  const handleSubmit = async () => {
    const validItems = items.filter((i) => i.label.trim());
    const invalidEmails = getInvalidSenderEmails(senders);
    const validSenders = filterValidSenders(senders);
    // In the order the fields appear on screen.
    const problem =
      !clientName.trim() && selectedClientIds.length === 0
        ? 'Client name is required'
        : invalidEmails.length > 0
          ? invalidEmailsMessage(invalidEmails)
          : validSenders.length === 0
            ? 'Add at least one sender email'
            : !title.trim()
              ? 'Title is required'
              : validItems.length === 0
                ? 'Add at least one document'
                : !isScheduling && !dueAt
                  ? 'Due date is required'
                  : startMode === 'later' && !startAtDate
                    ? 'Pick a start date'
                    : isScheduling && endsMode === 'on_date' && !endsOnDate
                      ? 'Pick an end date'
                      : null;
    if (problem) {
      Alert.alert('Check the form', problem);
      return;
    }

    setSubmitting(true);
    try {
      const payload: Parameters<typeof apiService.createIntake>[0] = {
        title: title.trim(),
        client_name: clientName.trim() || null,
        client_primary_email: primaryEmailFromSenders(validSenders),
        authorized_senders: validSenders,
        items: validItems.map((i) => ({
          label: i.label.trim(),
          description: i.description.trim() || null,
          required: i.required,
        })),
        due_at: isScheduling ? null : dueAt,
        destination_folder_id: saveTo.destination_folder_id,
        save_to_type: saveTo.save_to_type,
        save_to_connection_id: saveTo.save_to_connection_id,
        save_to_external_folder_id: saveTo.save_to_external_folder_id,
        save_to_external_folder_path: saveTo.save_to_external_folder_path,
        template_id: selectedTemplateId,
        auto_verify_high_confidence: autoVerify,
        client_ids: selectedClientIds.length ? selectedClientIds : undefined,
        ...reminderPayload(reminderPreset, customReminder),
      };
      if (isScheduling) payload.schedule = buildSchedule();

      const response = await apiService.createIntake(payload);
      if (!response.success) {
        Alert.alert('Error', response.message || 'Failed to create Intake');
        return;
      }

      await clearSaveToDraft(SAVE_TO_DRAFT_KEY);
      const schedule = (response as any).schedule;
      const intake = (response as any).intake;
      const intakeId = intake?.id as number | undefined;
      if (intakeId && selectedClientIds.length > 0) {
        try {
          await setItemClients({ client_ids: selectedClientIds, item_type: 'intake', item_id: intakeId });
          const uploadLinkId = intake?.upload_link_id as number | undefined;
          if (uploadLinkId) {
            await setItemClients({
              client_ids: selectedClientIds,
              item_type: 'file_upload_link',
              item_id: uploadLinkId,
            });
          }
        } catch (linkErr) {
          console.error('Error linking clients to intake:', linkErr);
        }
      }
      if (schedule?.id) {
        router.replace(`/intake/schedules/${schedule.id}` as any);
      } else {
        router.replace(`/intake/${intakeId}`);
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to create Intake');
    } finally {
      setSubmitting(false);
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
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        content: { padding: 16 },
        footer: {
          padding: 16,
          backgroundColor: colors.card,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
        },
      }),
    [colors],
  );

  const moreSummary = [
    saveTo.save_to_type === 'external' ? 'Saves to an outside drive' : 'Saves to GrabDocs',
    `${reminderPreset.charAt(0).toUpperCase()}${reminderPreset.slice(1)} reminders`,
    autoVerify ? 'strong matches verified for you' : 'you verify matches',
  ].join(', ');

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>New Intake</AppHeaderTitle>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {templates.length > 0 ? (
          <View style={{ marginBottom: 16 }}>
            <Text style={form.label}>Start from</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <ChoiceChips
                options={[
                  { value: 0, label: 'From scratch' },
                  ...templates.map((t) => ({ value: t.id, label: t.name })),
                ]}
                value={selectedTemplateId ?? 0}
                onChange={applyTemplate}
              />
            </ScrollView>
          </View>
        ) : null}

        <View style={form.card}>
          <View style={[form.row, { marginBottom: 12 }]}>
            <Text style={[form.cardTitle, form.flex]}>Who is it for?</Text>
            <ClientsButton selectedClientIds={selectedClientIds} onChange={changeClients} allowCreate compact />
          </View>
          <Field label="Client name" required>
            <TextInput
              style={form.input}
              value={clientName}
              onChangeText={setClientName}
              placeholder="Person or company"
              placeholderTextColor={colors.textSecondary}
            />
          </Field>
          <Text style={form.label}>
            Who can send files<Text style={{ color: colors.error }}> *</Text>
          </Text>
          <Text style={[form.help, { marginBottom: 10 }]}>
            Reminders go to these addresses, and files they send are added here.
          </Text>
          <SendersEditor senders={senders} onChange={setSenders} />
        </View>

        <View style={form.card}>
          <Text style={[form.cardTitle, { marginBottom: 12 }]}>What do you need?</Text>
          <Field label="Title" required>
            <TextInput
              style={form.input}
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. 2026 tax documents"
              placeholderTextColor={colors.textSecondary}
              maxLength={300}
            />
          </Field>
          <Text style={form.label}>
            Checklist<Text style={{ color: colors.error }}> *</Text>
          </Text>
          <ChecklistEditor items={items} onChange={setItems} />
          <TouchableOpacity style={form.textButton} onPress={openSaveTemplate} accessibilityRole="button">
            <Ionicons name="bookmark-outline" size={20} color={colors.tint} />
            <Text style={form.textButtonLabel}>Save checklist as template</Text>
          </TouchableOpacity>
        </View>

        <View style={form.card}>
          <Text style={[form.cardTitle, { marginBottom: 12 }]}>When is it due?</Text>
          {isScheduling ? (
            <NumberField label="Days to reply after each request" value={dueAfterDays} onChange={setDueAfterDays} />
          ) : (
            <DateField label="Due date" required value={dueAt} onChange={setDueAt} />
          )}
          {scheduleOpen || isScheduling ? (
            <>
              <Field label="Start">
                <ChoiceChips options={START_OPTIONS} value={startMode} onChange={setStartMode} />
              </Field>
              {startMode === 'later' ? (
                <DateField label="Start date" required value={startAtDate} onChange={setStartAtDate} />
              ) : null}
              <Field label="Repeat">
                <ChoiceChips options={REPEAT_OPTIONS} value={repeatMode} onChange={setRepeatMode} />
              </Field>
              {repeatMode === 'custom' ? (
                <>
                  <NumberField label="Every" value={customInterval} onChange={setCustomInterval} />
                  <Field label="Unit">
                    <ChoiceChips options={UNIT_OPTIONS} value={customUnit} onChange={setCustomUnit} />
                  </Field>
                </>
              ) : null}
              {repeatsWeekly ? (
                <Field label="Weekday">
                  <ChoiceChips options={WEEKDAY_OPTIONS} value={byWeekday} onChange={setByWeekday} />
                </Field>
              ) : null}
              {repeatsYearly ? <MonthField value={byMonth} onChange={setByMonth} /> : null}
              {repeatsByMonthDay ? <MonthDayField value={byMonthDay} onChange={setByMonthDay} /> : null}
              {isScheduling ? (
                <>
                  <Field label="Ends">
                    <ChoiceChips options={ENDS_OPTIONS} value={endsMode} onChange={setEndsMode} />
                  </Field>
                  {endsMode === 'on_date' ? (
                    <DateField label="End date" required value={endsOnDate} onChange={setEndsOnDate} />
                  ) : null}
                  {endsMode === 'after_n' ? (
                    <NumberField label="Number of requests" value={endsAfterN} onChange={setEndsAfterN} />
                  ) : null}
                  <NumberField
                    label="Stop reminding after (days)"
                    value={reminderMaxDays}
                    onChange={setReminderMaxDays}
                  />
                </>
              ) : null}
            </>
          ) : (
            <TouchableOpacity
              style={form.textButton}
              onPress={() => setScheduleOpen(true)}
              accessibilityRole="button"
            >
              <Ionicons name="repeat" size={20} color={colors.tint} />
              <Text style={form.textButtonLabel}>Repeat or start later</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={form.card}>
          <TouchableOpacity
            style={form.row}
            onPress={() => setMoreOpen(!moreOpen)}
            accessibilityRole="button"
            accessibilityState={{ expanded: moreOpen }}
          >
            <View style={form.flex}>
              <Text style={form.cardTitle}>More options</Text>
              {moreOpen ? null : <Text style={[form.help, { marginTop: 4 }]}>{moreSummary}</Text>}
            </View>
            <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={22} color={colors.textSecondary} />
          </TouchableOpacity>
          {moreOpen ? (
            <View style={{ marginTop: 16 }}>
              <Text style={form.label}>Where files go</Text>
              <SaveToDestinationPicker
                value={saveTo}
                onChange={setSaveTo}
                grabdocsFolderName={grabdocsFolderName}
                onGrabdocsFolderName={setGrabdocsFolderName}
                storageKey={SAVE_TO_DRAFT_KEY}
                getFormDraft={() => ({ title, clientName, saveTo, grabdocsFolderName })}
              />
              <Text style={[form.label, { marginTop: 16 }]}>Reminders</Text>
              <ReminderPicker
                preset={reminderPreset}
                custom={customReminder}
                onChange={(preset, custom) => {
                  setReminderPreset(preset);
                  setCustomReminder(custom);
                }}
              />
              <View style={{ marginTop: 16 }}>
                <SwitchRow
                  label="Verify strong matches for me"
                  help="Files that match at 95% or higher skip your review and are marked auto-verified."
                  value={autoVerify}
                  onChange={setAutoVerify}
                />
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <FeedbackTouchable
          style={form.primaryButton}
          onPress={handleSubmit}
          disabled={submitting}
          loading={submitting}
          spinnerColor="#fff"
        >
          <Text style={form.primaryButtonText}>{isScheduling ? 'Schedule Intake' : 'Create Intake'}</Text>
        </FeedbackTouchable>
      </View>

      {savingAsTemplate ? (
        <SaveIntakeTemplateSheet
          items={items}
          saveTo={saveTo}
          onClose={() => setSavingAsTemplate(false)}
          onSaved={() => void loadTemplates()}
        />
      ) : null}
    </SafeAreaView>
  );
}
