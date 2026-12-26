import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TextInput } from 'react-native';
import { listClients, type Client } from '../../services/clientsApi';
import { dueIsoFromDate, pickerDateFromIso } from '../../services/tasksApi';
import { shortDueLabel } from '../../utils/taskSchedule';
import { DetailRow, PrimaryButton, SheetOption, TaskSheet, type TaskPalette } from './taskUi';

/** Searchable client list for use inside a TaskSheet. */
export function ClientOptions({
  currentId,
  onChoose,
  palette,
}: {
  currentId?: number | null;
  onChoose: (client: { id: number; display_name: string } | null) => void;
  palette: TaskPalette;
}) {
  const [query, setQuery] = useState('');
  const [clients, setClients] = useState<Client[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const handle = setTimeout(() => {
      listClients({ q: query.trim() || undefined, status: 'active', limit: 100 })
        .then((res) => {
          if (!alive) return;
          setClients(res.clients || []);
          setFailed(false);
        })
        .catch(() => { if (alive) setFailed(true); });
    }, query ? 250 : 0);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [query]);

  return (
    <>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search clients"
        placeholderTextColor={palette.muted}
        accessibilityLabel="Search clients"
        autoCorrect={false}
        style={[styles.search, { borderColor: palette.border, color: palette.text }]}
      />
      {!query.trim() ? (
        <SheetOption label="No client" selected={!currentId} onPress={() => onChoose(null)} palette={palette} />
      ) : null}
      {failed ? <Text style={[styles.note, { color: palette.muted }]}>Clients didn&apos;t load. Check your connection.</Text> : null}
      {!clients && !failed ? <ActivityIndicator style={styles.loading} color={palette.accent} /> : null}
      {clients?.length === 0 && !failed ? <Text style={[styles.note, { color: palette.muted }]}>No clients found</Text> : null}
      {(clients || []).map((client) => (
        <SheetOption
          key={client.id}
          label={client.display_name}
          selected={currentId === client.id}
          onPress={() => onChoose({ id: client.id, display_name: client.display_name })}
          palette={palette}
        />
      ))}
    </>
  );
}

/** Android has no combined picker, so ask for the date and then the time. */
function pickAndroidDateTime(current: Date, onPick: (date: Date) => void) {
  DateTimePickerAndroid.open({
    value: current,
    mode: 'date',
    onChange: (event, date) => {
      if (event?.type !== 'set' || !date) return;
      const withDate = new Date(current);
      withDate.setFullYear(date.getFullYear(), date.getMonth(), date.getDate());
      DateTimePickerAndroid.open({
        value: withDate,
        mode: 'time',
        onChange: (timeEvent, time) => {
          if (timeEvent?.type !== 'set' || !time) return;
          const next = new Date(withDate);
          next.setHours(time.getHours(), time.getMinutes(), 0, 0);
          onPick(next);
        },
      });
    },
  });
}

/** Due date row plus the picker it opens. */
export function DueRow({
  dueAt,
  overdue,
  timeZone,
  editable,
  first,
  onChange,
  palette,
}: {
  dueAt: string | null;
  overdue?: boolean;
  timeZone: string;
  editable: boolean;
  first?: boolean;
  onChange: (dueAt: string | null) => void;
  palette: TaskPalette;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => new Date());

  const save = (date: Date | null) => {
    setOpen(false);
    onChange(date ? dueIsoFromDate(date, timeZone) : null);
  };
  const pickOnAndroid = () => {
    setOpen(false);
    pickAndroidDateTime(pickerDateFromIso(dueAt, timeZone), save);
  };
  const openPicker = () => {
    if (Platform.OS === 'android' && !dueAt) {
      pickOnAndroid();
      return;
    }
    setDraft(pickerDateFromIso(dueAt, timeZone));
    setOpen(true);
  };

  return (
    <>
      <DetailRow
        first={first}
        icon="calendar-outline"
        label="Due"
        value={shortDueLabel(dueAt, timeZone) || 'No due date'}
        valueColor={overdue ? palette.danger : dueAt ? undefined : palette.muted}
        editable={editable}
        onPress={openPicker}
        palette={palette}
      />
      <TaskSheet
        visible={open}
        title="Due date"
        onClose={() => setOpen(false)}
        footer={Platform.OS === 'ios' ? <PrimaryButton label="Save" onPress={() => save(draft)} /> : undefined}
        palette={palette}
      >
        {Platform.OS === 'ios' ? (
          <DateTimePicker
            value={draft}
            mode="datetime"
            display="inline"
            themeVariant={palette.isDark ? 'dark' : 'light'}
            accentColor={palette.accent}
            onChange={(_event, date) => { if (date) setDraft(date); }}
          />
        ) : (
          <SheetOption
            label="Change date and time"
            detail={shortDueLabel(dueAt, timeZone)}
            leading={<Ionicons name="calendar-outline" size={20} color={palette.muted} />}
            onPress={pickOnAndroid}
            palette={palette}
          />
        )}
        {dueAt ? (
          <SheetOption
            label="Remove due date"
            color={palette.danger}
            leading={<Ionicons name="close-circle-outline" size={20} color={palette.danger} />}
            onPress={() => save(null)}
            palette={palette}
          />
        ) : null}
      </TaskSheet>
    </>
  );
}

const styles = StyleSheet.create({
  search: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginTop: 4, marginBottom: 8 },
  note: { fontSize: 14, paddingVertical: 12 },
  loading: { marginVertical: 24 },
});
