import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  searchConditionItems,
  type ConditionMatchItem,
  type TaskCondition,
  type TaskDetail,
} from '../../services/tasksApi';
import { PrimaryButton, Segmented, SheetOption, TextAction, useTaskPalette } from './taskUi';

export const CONDITION_KINDS = [
  { key: 'manual', label: 'Manual item' },
  { key: 'email_received', label: 'Email arrives' },
  { key: 'email_sent', label: 'Email is sent' },
  { key: 'document_received', label: 'Document arrives' },
  { key: 'document_sent', label: 'Document is sent' },
  { key: 'calendar_scheduled', label: 'Calendar event is scheduled' },
  { key: 'time_booked', label: 'Time is booked' },
  { key: 'meeting_happened', label: 'Meeting happens' },
  { key: 'document_signed', label: 'Document is signed' },
] as const;

export function conditionKindLabel(kind: string): string {
  return CONDITION_KINDS.find((entry) => entry.key === kind)?.label || kind.replace(/_/g, ' ');
}

type MatchMode = 'client' | 'email' | 'item';
type Completion = 'auto' | 'confirm' | 'manual';

const MATCH_MODES = [
  { key: 'client', label: 'Client' },
  { key: 'email', label: 'Email' },
  { key: 'item', label: 'Item' },
] as const;

const COMPLETIONS = [
  { key: 'auto', label: 'Automatic' },
  { key: 'confirm', label: 'Confirm' },
  { key: 'manual', label: 'Manual' },
] as const;

const COMPLETION_HELP: Record<Completion, string> = {
  auto: 'Checks itself off when a match is found.',
  confirm: 'Asks you to confirm when a match is found.',
  manual: 'You check it off yourself.',
};

/** Add or edit form for one condition. Mount it fresh for each condition. */
export default function ConditionForm({
  task,
  condition,
  onSave,
  onRemove,
}: {
  task: TaskDetail;
  condition: TaskCondition | null;
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
  onRemove: () => void;
}) {
  const colors = useThemeColors();
  const palette = useTaskPalette();
  const [kind, setKind] = useState<string>(condition?.kind || 'manual');
  const [choosingKind, setChoosingKind] = useState(false);
  const [label, setLabel] = useState(condition?.label || '');
  const [mode, setMode] = useState<MatchMode>(condition?.match_item_id ? 'item' : condition?.match_email ? 'email' : 'client');
  const [email, setEmail] = useState(condition?.match_email || '');
  const [item, setItem] = useState<ConditionMatchItem | null>(
    condition?.match_item_id
      ? {
          item_type: condition.match_item_type || '',
          item_id: condition.match_item_id,
          label: condition.label || `Item ${condition.match_item_id}`,
        }
      : null,
  );
  // Resending an unchanged match could reset one that was already found.
  const [matchChanged, setMatchChanged] = useState(!condition);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ConditionMatchItem[] | null>(null);
  const [completion, setCompletion] = useState<Completion>((condition?.completion as Completion) || 'confirm');
  const [required, setRequired] = useState(condition?.required ?? true);
  const [saving, setSaving] = useState(false);

  const manual = kind === 'manual';
  const searching = !manual && mode === 'item' && !item;

  useEffect(() => {
    if (!searching) return;
    let alive = true;
    setResults(null);
    const handle = setTimeout(() => {
      searchConditionItems({ taskId: task.id, kind, q: query })
        .then((rows) => { if (alive) setResults(rows); })
        .catch(() => { if (alive) setResults([]); });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [searching, task.id, kind, query]);

  // Show the matched item's real name when editing.
  const savedItemId = condition?.match_item_id;
  const savedItemType = condition?.match_item_type;
  const savedKind = condition?.kind;
  useEffect(() => {
    if (!savedItemId || !savedKind) return;
    let alive = true;
    searchConditionItems({ taskId: task.id, kind: savedKind, itemType: savedItemType, itemId: savedItemId })
      .then((rows) => {
        if (alive && rows[0]) setItem((current) => (current?.item_id === savedItemId ? rows[0] : current));
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [task.id, savedItemId, savedItemType, savedKind]);

  const incomplete = manual
    ? !label.trim()
    : (mode === 'email' && !email.trim()) || (mode === 'item' && !item);

  const save = async () => {
    const body: Record<string, unknown> = {
      kind,
      label: label.trim() || undefined,
      required,
      completion: manual ? 'manual' : completion,
    };
    if (!manual && matchChanged) {
      body.match_client_id = mode === 'client' ? task.client_id : null;
      body.match_email = mode === 'email' ? email.trim() : null;
      body.match_item_id = mode === 'item' ? item?.item_id : null;
      body.match_item_type = mode === 'item' ? item?.item_type || null : null;
    }
    setSaving(true);
    const saved = await onSave(body);
    if (!saved) setSaving(false);
  };

  const field = [styles.field, { borderColor: palette.border, color: palette.text }];
  const caption = [styles.caption, { color: palette.muted }];

  return (
    <View style={styles.form}>
      <View>
        <Text style={caption}>Type</Text>
        {condition ? (
          <Text style={[styles.value, { color: palette.text }]}>{conditionKindLabel(kind)}</Text>
        ) : (
          <TouchableOpacity
            onPress={() => setChoosingKind((open) => !open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: choosingKind }}
            style={[styles.select, { borderColor: palette.border }]}
          >
            <Text style={[styles.value, styles.flex, { color: palette.text }]}>{conditionKindLabel(kind)}</Text>
            <Ionicons name={choosingKind ? 'chevron-up' : 'chevron-down'} size={18} color={palette.muted} />
          </TouchableOpacity>
        )}
        {choosingKind ? CONDITION_KINDS.map((entry) => (
          <SheetOption
            key={entry.key}
            label={entry.label}
            selected={kind === entry.key}
            palette={palette}
            onPress={() => {
              if (entry.key !== kind) setItem(null);
              setKind(entry.key);
              setChoosingKind(false);
            }}
          />
        )) : null}
      </View>

      <View>
        <Text style={caption}>{manual ? 'What needs to be done' : 'Label (optional)'}</Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          placeholder={manual ? 'Call Jessy' : conditionKindLabel(kind)}
          placeholderTextColor={palette.muted}
          accessibilityLabel={manual ? 'What needs to be done' : 'Label'}
          style={field}
        />
      </View>

      {!manual ? (
        <>
          <View>
            <Text style={caption}>Match by</Text>
            <Segmented
              options={MATCH_MODES}
              value={mode}
              onChange={(next) => { setMode(next); setMatchChanged(true); }}
              palette={palette}
            />
            {mode === 'client' ? (
              <Text style={[styles.help, { color: palette.muted }]}>
                {task.client?.display_name
                  ? `Uses this task's client, ${task.client.display_name}.`
                  : 'This task has no client. Add one, or match by email or item.'}
              </Text>
            ) : null}
            {mode === 'email' ? (
              <TextInput
                value={email}
                onChangeText={(value) => { setEmail(value); setMatchChanged(true); }}
                placeholder="name@example.com"
                placeholderTextColor={palette.muted}
                accessibilityLabel="Email address"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                style={[field, styles.below]}
              />
            ) : null}
            {mode === 'item' && item ? (
              <View style={[styles.select, styles.below, { borderColor: palette.border }]}>
                <Text numberOfLines={2} style={[styles.value, styles.flex, { color: palette.text }]}>{item.label}</Text>
                <TextAction label="Change" palette={palette} onPress={() => { setItem(null); setMatchChanged(true); }} />
              </View>
            ) : null}
            {searching ? (
              <>
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search by title or name"
                  placeholderTextColor={palette.muted}
                  accessibilityLabel="Search items"
                  autoCorrect={false}
                  style={[field, styles.below]}
                />
                {results === null ? <Text style={[styles.help, { color: palette.muted }]}>Searching…</Text> : null}
                {results?.length === 0 ? <Text style={[styles.help, { color: palette.muted }]}>No matching items</Text> : null}
                {(results || []).slice(0, 8).map((row) => (
                  <SheetOption
                    key={`${row.item_type}-${row.item_id}`}
                    label={row.label}
                    detail={row.subtitle}
                    palette={palette}
                    onPress={() => { setItem(row); setMatchChanged(true); }}
                  />
                ))}
              </>
            ) : null}
          </View>

          <View>
            <Text style={caption}>Check-off</Text>
            <Segmented options={COMPLETIONS} value={completion} onChange={setCompletion} palette={palette} />
            <Text style={[styles.help, { color: palette.muted }]}>{COMPLETION_HELP[completion]}</Text>
          </View>
        </>
      ) : null}

      <View style={styles.switchRow}>
        <View style={styles.flex}>
          <Text style={[styles.value, { color: palette.text }]}>Required</Text>
          <Text style={[styles.switchHelp, { color: palette.muted }]}>Must be done before the task is complete.</Text>
        </View>
        <Switch
          value={required}
          onValueChange={setRequired}
          accessibilityLabel="Required"
          trackColor={{ false: colors.switchTrackOff, true: colors.switchTrackOn }}
          ios_backgroundColor={colors.switchTrackOff}
          thumbColor={colors.switchThumbAndroid(required)}
        />
      </View>

      <PrimaryButton
        label={saving ? 'Saving…' : condition ? 'Save changes' : 'Add condition'}
        disabled={saving || incomplete}
        onPress={() => void save()}
      />
      {condition ? (
        <View style={styles.remove}>
          <TextAction label="Remove condition" color={palette.danger} disabled={saving} onPress={onRemove} palette={palette} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { gap: 20, paddingTop: 8 },
  caption: { fontSize: 13, fontWeight: '500', marginBottom: 6 },
  value: { fontSize: 16 },
  field: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  below: { marginTop: 10 },
  help: { fontSize: 13, lineHeight: 18, marginTop: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchHelp: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  remove: { alignItems: 'center', paddingVertical: 4 },
});
