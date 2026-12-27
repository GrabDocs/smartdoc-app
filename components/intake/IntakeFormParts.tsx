/** Form pieces shared by New Intake, Edit Intake, templates and schedules. */

import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Keyboard,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { INTAKE_REMINDER_PRESETS, type ReminderPreset } from '../../types/intake';
import type { IntakeChecklistEditItem, IntakeSenderForm } from '../../utils/intakeSenders';
import { formatYmd, fromYmd, toYmd } from '../../utils/intakeView';

export function useIntakeFormStyles() {
  const colors = useThemeColors();
  return useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: colors.card,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          padding: 16,
          marginBottom: 16,
        },
        cardTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
        help: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
        field: { marginBottom: 16 },
        label: { fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: 6 },
        input: {
          backgroundColor: colors.background,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          paddingHorizontal: 12,
          paddingVertical: 10,
          minHeight: 46,
          fontSize: 16,
          color: colors.text,
        },
        rowBox: {
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          padding: 10,
          marginBottom: 10,
          gap: 8,
        },
        row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        flex: { flex: 1, minWidth: 0 },
        iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
        textButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
        textButtonLabel: { fontSize: 15, fontWeight: '600', color: colors.tint },
        chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
        chip: {
          minHeight: 40,
          justifyContent: 'center',
          paddingHorizontal: 14,
          borderRadius: 20,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.background,
        },
        chipSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
        chipText: { fontSize: 15, color: colors.text },
        chipTextSelected: { color: '#fff', fontWeight: '600' },
        option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
        optionTitle: { fontSize: 16, color: colors.text },
        optionDesc: { fontSize: 14, color: colors.textSecondary },
        primaryButton: {
          minHeight: 50,
          borderRadius: 10,
          backgroundColor: colors.primary,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: 16,
        },
        primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
      }),
    [colors],
  );
}

export function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  const styles = useIntakeFormStyles();
  const colors = useThemeColors();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {label}
        {required ? <Text style={{ color: colors.error }}> *</Text> : null}
      </Text>
      {children}
    </View>
  );
}

export function ChoiceChips<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const styles = useIntakeFormStyles();
  return (
    <View style={styles.chips}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <TouchableOpacity
            key={String(o.value)}
            style={[styles.chip, selected && styles.chipSelected]}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
          >
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

/** Day of the month, laid out like a calendar. -1 means the last day. */
export function MonthDayField({
  value,
  onChange,
}: {
  value: number;
  onChange: (day: number) => void;
}) {
  const styles = useIntakeFormStyles();
  const day = (d: number, label: string, width: `${number}%`) => {
    const selected = d === value;
    return (
      <View key={d} style={{ width, padding: 2 }}>
        <TouchableOpacity
          style={[
            styles.chip,
            { paddingHorizontal: 0, alignItems: 'center', borderRadius: 8 },
            selected && styles.chipSelected,
          ]}
          onPress={() => onChange(d)}
          accessibilityRole="button"
          accessibilityLabel={d === -1 ? label : `Day ${d}`}
          accessibilityState={{ selected }}
        >
          <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
        </TouchableOpacity>
      </View>
    );
  };
  return (
    <Field label="Day of month">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -2 }}>
        {MONTH_DAYS.map((d) => day(d, String(d), '14.28%'))}
        {day(-1, 'Last day of the month', '100%')}
      </View>
    </Field>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map(
  (label, i) => ({ value: i + 1, label }),
);

export function MonthField({ value, onChange }: { value: number; onChange: (month: number) => void }) {
  return (
    <Field label="Month">
      <ChoiceChips options={MONTHS} value={value} onChange={onChange} />
    </Field>
  );
}

/** Number box that can be cleared while typing. Falls back to the last value on blur. */
export function NumberField({
  label,
  value,
  onChange,
  min = 1,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
}) {
  const styles = useIntakeFormStyles();
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((prev) => (prev === '' || parseInt(prev, 10) === value ? prev : String(value)));
  }, [value]);
  return (
    <Field label={label}>
      <TextInput
        style={styles.input}
        keyboardType="number-pad"
        value={text}
        onChangeText={(next) => {
          const digits = next.replace(/\D/g, '');
          setText(digits);
          const n = parseInt(digits, 10);
          if (n >= min) onChange(n);
        }}
        onBlur={() => setText(String(value))}
        accessibilityLabel={label}
      />
    </Field>
  );
}

/**
 * Date box. iOS opens a calendar in place, so it also works inside sheets,
 * where a second modal does not reliably appear.
 */
export function DateField({
  label,
  value,
  onChange,
  required,
}: {
  label: string;
  value: string;
  onChange: (ymd: string) => void;
  required?: boolean;
}) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  const [open, setOpen] = useState(false);
  const current = fromYmd(value) ?? new Date();

  const press = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        onChange: (event, date) => {
          if (event?.type === 'set' && date) onChange(toYmd(date));
        },
      });
      return;
    }
    // The calendar opens on today, so record it: tapping today again sends no change.
    if (!open && !value) onChange(toYmd(current));
    setOpen(!open);
  };

  return (
    <Field label={label} required={required}>
      <TouchableOpacity
        style={[styles.input, styles.row]}
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${formatYmd(value) || 'not set'}`}
      >
        <Text style={{ flex: 1, fontSize: 16, color: value ? colors.text : colors.textSecondary }}>
          {formatYmd(value) || 'Choose a date'}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'calendar-outline'}
          size={20}
          color={colors.textSecondary}
        />
      </TouchableOpacity>
      {open ? (
        <DateTimePicker
          value={current}
          mode="date"
          display="inline"
          themeVariant={colors.isDark ? 'dark' : 'light'}
          accentColor={colors.tint}
          onChange={(_, date) => {
            if (date) onChange(toYmd(date));
          }}
        />
      ) : null}
    </Field>
  );
}

export function SwitchRow({
  label,
  help,
  value,
  onChange,
}: {
  label: string;
  help?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  return (
    <View style={[styles.row, { minHeight: 48, gap: 12 }]}>
      <View style={styles.flex}>
        <Text style={styles.optionTitle}>{label}</Text>
        {help ? <Text style={styles.optionDesc}>{help}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
        thumbColor={colors.switchThumbAndroid(value)}
        ios_backgroundColor={colors.switchTrackOff}
      />
    </View>
  );
}

function AddButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  return (
    <TouchableOpacity style={styles.textButton} onPress={onPress} accessibilityRole="button">
      <Ionicons name="add-circle-outline" size={22} color={colors.tint} />
      <Text style={styles.textButtonLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

function RemoveButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  return (
    <TouchableOpacity
      style={styles.iconButton}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  );
}

/** Contact autofill writes into every row at once, so it is off for these boxes. */
const NO_AUTOFILL = {
  autoComplete: 'off',
  textContentType: 'none',
  importantForAutofill: 'no',
} as const;

export function SendersEditor({
  senders,
  onChange,
}: {
  senders: IntakeSenderForm[];
  onChange: (senders: IntakeSenderForm[]) => void;
}) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  const update = (idx: number, patch: Partial<IntakeSenderForm>) =>
    onChange(senders.map((s, i) => (i === idx ? { ...s, ...patch } : s)));

  return (
    <View>
      {senders.map((sender, idx) => (
        <View key={idx} style={styles.rowBox}>
          <View style={styles.row}>
            <TextInput
              {...NO_AUTOFILL}
              style={[styles.input, styles.flex]}
              value={sender.email}
              onChangeText={(email) => update(idx, { email })}
              placeholder="email@example.com"
              placeholderTextColor={colors.textSecondary}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={`Sender ${idx + 1} email`}
            />
            {senders.length > 1 ? (
              <RemoveButton
                label={`Remove sender ${idx + 1}`}
                onPress={() => onChange(senders.filter((_, i) => i !== idx))}
              />
            ) : null}
          </View>
          <TextInput
            {...NO_AUTOFILL}
            style={styles.input}
            value={sender.name}
            onChangeText={(name) => update(idx, { name })}
            placeholder="Name (optional)"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel={`Sender ${idx + 1} name`}
          />
        </View>
      ))}
      <AddButton
        label="Add another sender"
        onPress={() => onChange([...senders, { name: '', email: '' }])}
      />
    </View>
  );
}

function ChecklistRow({
  item,
  number,
  onChange,
  onRemove,
}: {
  item: IntakeChecklistEditItem;
  number: number;
  onChange: (patch: Partial<IntakeChecklistEditItem>) => void;
  onRemove?: () => void;
}) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  const [describing, setDescribing] = useState(false);
  return (
    <View style={styles.rowBox}>
      <View style={styles.row}>
        <TextInput
          style={[styles.input, styles.flex]}
          value={item.label}
          onChangeText={(label) => onChange({ label })}
          placeholder="e.g. Bank statement"
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel={`Document ${number}`}
        />
        {onRemove ? <RemoveButton label={`Remove document ${number}`} onPress={onRemove} /> : null}
      </View>
      {item.description || describing ? (
        <TextInput
          style={styles.input}
          value={item.description}
          onChangeText={(description) => onChange({ description })}
          placeholder="What it looks like, e.g. last 3 months"
          placeholderTextColor={colors.textSecondary}
          multiline
          autoFocus={describing}
          accessibilityLabel={`Description for document ${number}`}
        />
      ) : null}
      <View style={styles.row}>
        <Switch
          value={item.required}
          onValueChange={(required) => onChange({ required })}
          accessibilityLabel={`Document ${number} is required`}
          trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
          thumbColor={colors.switchThumbAndroid(item.required)}
          ios_backgroundColor={colors.switchTrackOff}
        />
        <Text style={[styles.optionTitle, styles.flex]}>
          {item.required ? 'Required' : 'Optional'}
        </Text>
        {item.description || describing ? null : (
          <TouchableOpacity
            style={styles.textButton}
            onPress={() => setDescribing(true)}
            accessibilityRole="button"
          >
            <Text style={styles.textButtonLabel}>Add description</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

export function ChecklistEditor({
  items,
  onChange,
}: {
  items: IntakeChecklistEditItem[];
  onChange: (items: IntakeChecklistEditItem[]) => void;
}) {
  return (
    <View>
      {items.map((item, idx) => (
        <ChecklistRow
          key={item.id ?? `new-${idx}`}
          item={item}
          number={idx + 1}
          onChange={(patch) => onChange(items.map((it, i) => (i === idx ? { ...it, ...patch } : it)))}
          onRemove={
            items.length > 1 ? () => onChange(items.filter((_, i) => i !== idx)) : undefined
          }
        />
      ))}
      <AddButton
        label="Add document"
        onPress={() => onChange([...items, { label: '', description: '', required: true }])}
      />
    </View>
  );
}

const REMINDER_OPTIONS: { key: ReminderPreset; label: string; desc: string }[] = [
  { key: 'gentle', label: 'Gentle', desc: 'After 3 days, then every 5 days, up to 3 times' },
  { key: 'standard', label: 'Standard', desc: 'After 2 days, then every 3 days, up to 4 times' },
  { key: 'urgent', label: 'Urgent', desc: 'After 1 day, then daily, up to 6 times' },
  { key: 'custom', label: 'Custom', desc: 'Set your own timing' },
];

export type CustomReminder = { first: number; repeat: number; max: number };

export function ReminderPicker({
  preset,
  custom,
  onChange,
}: {
  preset: ReminderPreset;
  custom: CustomReminder;
  onChange: (preset: ReminderPreset, custom: CustomReminder) => void;
}) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  return (
    <View>
      {REMINDER_OPTIONS.map((o) => {
        const selected = o.key === preset;
        return (
          <TouchableOpacity
            key={o.key}
            style={styles.option}
            onPress={() =>
              onChange(o.key, o.key === 'custom' ? custom : INTAKE_REMINDER_PRESETS[o.key])
            }
            accessibilityRole="radio"
            accessibilityState={{ selected }}
          >
            <Ionicons
              name={selected ? 'radio-button-on' : 'radio-button-off'}
              size={22}
              color={selected ? colors.tint : colors.textSecondary}
            />
            <View style={styles.flex}>
              <Text style={styles.optionTitle}>{o.label}</Text>
              <Text style={styles.optionDesc}>{o.desc}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
      {preset === 'custom' ? (
        <View style={{ marginTop: 8 }}>
          <NumberField
            label="First reminder after (hours)"
            value={custom.first}
            onChange={(first) => onChange('custom', { ...custom, first })}
          />
          <NumberField
            label="Then every (hours)"
            value={custom.repeat}
            onChange={(repeat) => onChange('custom', { ...custom, repeat })}
          />
          <NumberField
            label="Maximum reminders"
            value={custom.max}
            onChange={(max) => onChange('custom', { ...custom, max })}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Reminder fields as the create and update endpoints expect them. */
export function reminderPayload(preset: ReminderPreset, custom: CustomReminder) {
  return preset === 'custom'
    ? {
        reminder_preset: 'custom' as const,
        reminder_first_after_hours: custom.first,
        reminder_repeat_every_hours: custom.repeat,
        reminder_max_count: custom.max,
      }
    : { reminder_preset: preset };
}
