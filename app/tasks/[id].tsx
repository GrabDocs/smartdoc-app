import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import ConditionForm, { conditionKindLabel } from '../../components/tasks/ConditionForm';
import {
  Card,
  EmptyState,
  PrimaryButton,
  SectionHeader,
  SheetOption,
  TaskSheet,
  TextAction,
  useTaskPalette,
  type TaskPalette,
} from '../../components/tasks/taskUi';
import UserAvatar from '../../components/UserAvatar';
import { listClients, type Client } from '../../services/clientsApi';
import {
  addComment,
  addCondition,
  checkCondition,
  chooseConditionClient,
  confirmCondition,
  deleteCondition,
  dueIsoFromDate,
  getTask,
  listPeople,
  listTaskActivity,
  loadPreferredTaskTimezone,
  originChipLabel,
  pickerDateFromIso,
  preferredTaskTimezone,
  reorderSubtasks,
  reorderTaskLinks,
  taskIsDone,
  updateCondition,
  updateTask,
  type TaskActivity,
  type TaskCondition,
  type TaskDetail,
  type TaskPerson,
} from '../../services/tasksApi';
import { taskLinkHref } from '../../utils/taskLinkHref';
import { shortDueLabel } from '../../utils/taskSchedule';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type SheetKey = 'status' | 'due' | 'assignees' | 'priority' | 'client' | 'group' | 'condition';
type Reorderable = 'subtask' | 'link';

const PRIORITIES = [
  { key: 'none', label: 'None' },
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
  { key: 'urgent', label: 'Urgent' },
] as const;

const UPDATES_PREVIEW = 5;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function commentHasMention(text: string, name: string) {
  return new RegExp(`(^|[^\\w@])@${escapeRegExp(name)}(?=$|[^\\w])`).test(text);
}

function activeMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/[\s([{]/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.includes('\n') || query.includes('@') || /\s$/.test(query) || query.length > 60) return null;
  return { start: at, query };
}

function sentence(value: string): string {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function showError(err: any, title = 'Change not saved') {
  Alert.alert(title, err?.response?.data?.error || 'Check your connection and try again.');
}

function isManual(condition: TaskCondition): boolean {
  return condition.kind === 'manual' || condition.completion === 'manual';
}

function conditionStateLabel(condition: TaskCondition): string {
  if (condition.state === 'done') return 'Done';
  if (condition.match_resolution === 'unresolved') return 'Which client is this for?';
  if (condition.state === 'matched') return 'Match found';
  return isManual(condition) ? 'To do' : 'Waiting';
}

function DetailRow({
  icon,
  label,
  value,
  valueColor,
  leading,
  first,
  editable,
  onPress,
  palette,
}: {
  icon: IconName;
  label: string;
  value: string;
  valueColor?: string;
  leading?: React.ReactNode;
  first?: boolean;
  editable: boolean;
  onPress: () => void;
  palette: TaskPalette;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!editable}
      accessibilityRole={editable ? 'button' : undefined}
      accessibilityLabel={`${label}, ${value}`}
      style={[styles.detailRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}
    >
      <Ionicons name={icon} size={18} color={palette.muted} />
      <Text style={[styles.detailLabel, { color: palette.muted }]}>{label}</Text>
      <View style={styles.detailValue}>
        {leading}
        <Text numberOfLines={1} style={[styles.detailText, { color: valueColor ?? palette.text }]}>{value}</Text>
      </View>
      {editable ? <Ionicons name="chevron-forward" size={16} color={palette.muted} /> : null}
    </TouchableOpacity>
  );
}

function ClientOptions({
  current,
  onChoose,
  palette,
}: {
  current: TaskDetail['client'];
  onChoose: (clientId: number | null) => void;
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
        <SheetOption label="No client" selected={!current} onPress={() => onChoose(null)} palette={palette} />
      ) : null}
      {failed ? <Text style={[styles.note, { color: palette.muted }]}>Clients didn&apos;t load. Check your connection.</Text> : null}
      {!clients && !failed ? <ActivityIndicator style={styles.sheetLoading} color={palette.accent} /> : null}
      {clients?.length === 0 && !failed ? <Text style={[styles.note, { color: palette.muted }]}>No clients found</Text> : null}
      {(clients || []).map((client) => (
        <SheetOption
          key={client.id}
          label={client.display_name}
          selected={current?.id === client.id}
          onPress={() => onChoose(client.id)}
          palette={palette}
        />
      ))}
    </>
  );
}

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useTaskPalette();
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [activity, setActivity] = useState<TaskActivity[]>([]);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const [editingCondition, setEditingCondition] = useState<TaskCondition | null>(null);
  const [assigneeDraft, setAssigneeDraft] = useState<number[]>([]);
  const [dueDraft, setDueDraft] = useState(() => new Date());
  const [reordering, setReordering] = useState<Reorderable | null>(null);
  const [showAllUpdates, setShowAllUpdates] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [comment, setComment] = useState('');
  const [commentCaret, setCommentCaret] = useState(0);
  const [mentions, setMentions] = useState<number[]>([]);
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [detail, rows] = await Promise.all([getTask(Number(id)), listTaskActivity(Number(id)).catch(() => [])]);
      setTask(detail);
      setTitle(detail.title || '');
      setDescription(detail.description || '');
      setActivity(rows.length ? rows : detail.activity || []);
      setLoadFailed(false);
      if (detail.board_id) listPeople(detail.board_id).then(setPeople).catch(() => setPeople([]));
    } catch {
      setLoadFailed(true);
    }
    loadPreferredTaskTimezone().then(setTimeZone).catch(() => undefined);
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  /** Run a change that returns the updated task. Resolves false when it fails. */
  const run = async (action: () => Promise<TaskDetail>): Promise<boolean> => {
    setSaving(true);
    try {
      setTask(await action());
      return true;
    } catch (err) {
      showError(err);
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (!task) {
    return (
      <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
        <View style={styles.header}>
          <AppBackButton />
          <AppHeaderTitle>Task</AppHeaderTitle>
        </View>
        {loadFailed ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="Task didn't load"
            body="Check your connection and try again."
            actionLabel="Try again"
            onAction={() => { setLoadFailed(false); void load(); }}
            palette={palette}
          />
        ) : (
          <ActivityIndicator style={styles.loading} color={palette.accent} />
        )}
      </SafeAreaView>
    );
  }

  const canEdit = task.can_edit;
  const done = taskIsDone(task);
  const assignees = task.assignees || [];
  const subtasks = task.subtasks || [];
  const links = task.links || [];
  const conditions = task.conditions || [];
  const groups = task.groups || [];
  const statusId = task.status_id ?? task.status?.id;
  const status = (task.statuses || []).find((row) => row.id === statusId) || task.status;
  const priority = PRIORITIES.find((row) => row.key === (task.priority || 'none')) || PRIORITIES[0];
  const priorityColor = priority.key === 'urgent' ? palette.danger : priority.key === 'high' ? palette.warning : undefined;
  const origin = originChipLabel(task.origin_type || task.source_type);
  const context = [
    task.board?.name,
    origin ? `From ${origin}${task.source_available === false ? ' (no longer available)' : ''}` : null,
  ].filter(Boolean).join(' · ');
  const assignable = [...people, ...assignees.filter((person) => !people.some((row) => row.id === person.id))];
  const comments = activity.filter((row) => row.kind === 'comment' && !row.deleted);
  const events = task.event_activity || [];
  const history = (task.condition_history || []).slice(0, 8);
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border };

  const change = (body: Record<string, unknown>) => {
    setSheet(null);
    void run(() => updateTask(task.id, body));
  };

  const toggleComplete = async (override = false) => {
    setSaving(true);
    try {
      setTask(await updateTask(task.id, override ? { completed: true, override: true } : { completed: !done }));
    } catch (err: any) {
      if (!override && err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Complete anyway', onPress: () => void toggleComplete(true) },
        ]);
      } else {
        showError(err);
      }
    } finally {
      setSaving(false);
    }
  };

  const saveTitle = () => {
    const next = title.trim();
    if (!next) setTitle(task.title);
    else if (next !== task.title) void run(() => updateTask(task.id, { title: next }));
  };

  const saveDescription = () => {
    if (description !== (task.description || '')) void run(() => updateTask(task.id, { description }));
  };

  const saveDue = (date: Date | null) => change({ due_at: date ? dueIsoFromDate(date, timeZone) : null });

  const openAndroidDuePicker = () => {
    const current = pickerDateFromIso(task.due_at, timeZone);
    setSheet(null);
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
            saveDue(next);
          },
        });
      },
    });
  };

  const openDue = () => {
    if (Platform.OS === 'android' && !task.due_at) {
      openAndroidDuePicker();
      return;
    }
    setDueDraft(pickerDateFromIso(task.due_at, timeZone));
    setSheet('due');
  };

  const openAssignees = () => {
    setAssigneeDraft(assignees.map((person) => person.id));
    setSheet('assignees');
  };

  const openCondition = (condition: TaskCondition | null) => {
    setEditingCondition(condition);
    setSheet('condition');
  };

  const saveCondition = async (body: Record<string, unknown>) => {
    const saved = await run(() => (
      editingCondition
        ? updateCondition(editingCondition.id, { ...body, version: editingCondition.version })
        : addCondition(task.id, body)
    ));
    if (saved) setSheet(null);
    return saved;
  };

  const removeCondition = () => {
    if (!editingCondition) return;
    const conditionId = editingCondition.id;
    Alert.alert('Remove this condition?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setSheet(null);
          void run(() => deleteCondition(conditionId));
        },
      },
    ]);
  };

  const moveItem = (kind: Reorderable, index: number, delta: number) => {
    const ids = (kind === 'subtask' ? subtasks : links).map((row) => row.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved);
    void run(async () => (
      kind === 'subtask'
        ? { ...task, subtasks: await reorderSubtasks(task.id, ids) }
        : { ...task, links: await reorderTaskLinks(task.id, ids) }
    ));
  };

  const postComment = async () => {
    const body = comment.trim();
    if (!body || posting) return;
    setPosting(true);
    try {
      await addComment(task.id, body, mentions);
      setComment('');
      setCommentCaret(0);
      setMentions([]);
      setActivity(await listTaskActivity(task.id).catch(() => activity));
    } catch (err) {
      showError(err, 'Update not posted');
    } finally {
      setPosting(false);
    }
  };

  const changeComment = (value: string) => {
    const delta = value.length - comment.length;
    setComment(value);
    setCommentCaret((caret) => Math.max(0, Math.min(value.length, caret + delta)));
    setMentions((ids) => ids.filter((personId) => {
      const name = people.find((person) => person.id === personId)?.name;
      return !name || commentHasMention(value, name);
    }));
  };

  const mentionQuery = activeMentionQuery(comment, commentCaret);
  const mentionText = mentionQuery?.query.trim().toLowerCase() || '';
  const mentionMatches = mentionQuery
    ? people.filter((person) => (
      person.name.toLowerCase().includes(mentionText) || (person.email || '').toLowerCase().includes(mentionText)
    )).slice(0, 5)
    : [];

  const insertMention = (person: TaskPerson) => {
    if (!mentionQuery) return;
    const before = comment.slice(0, mentionQuery.start);
    const insertion = `@${person.name} `;
    setComment(`${before}${insertion}${comment.slice(commentCaret)}`);
    setCommentCaret(before.length + insertion.length);
    setMentions((ids) => (ids.includes(person.id) ? ids : [...ids, person.id]));
  };

  const renderReorder = (kind: Reorderable, count: number) => (
    canEdit && count > 1 ? (
      <TextAction
        label={reordering === kind ? 'Done' : 'Reorder'}
        onPress={() => setReordering(reordering === kind ? null : kind)}
        palette={palette}
      />
    ) : null
  );

  const renderMoveButtons = (kind: Reorderable, index: number, count: number, name: string) => (
    <View style={styles.moveButtons}>
      {([-1, 1] as const).map((delta) => {
        const disabled = saving || index + delta < 0 || index + delta >= count;
        return (
          <TouchableOpacity
            key={delta}
            disabled={disabled}
            onPress={() => moveItem(kind, index, delta)}
            style={[styles.iconButton, disabled && styles.faded]}
            accessibilityRole="button"
            accessibilityLabel={`Move ${name} ${delta < 0 ? 'up' : 'down'}`}
          >
            <Ionicons name={delta < 0 ? 'arrow-up' : 'arrow-down'} size={18} color={palette.accent} />
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const renderCondition = (condition: TaskCondition, index: number) => {
    const name = condition.label || conditionKindLabel(condition.kind);
    const isDone = condition.state === 'done';
    const unresolved = condition.match_resolution === 'unresolved' && !isDone;
    const needsConfirm = condition.state === 'matched' && condition.completion === 'confirm' && !unresolved;
    const attention = unresolved || needsConfirm;
    const candidates = condition.candidate_clients?.length
      ? condition.candidate_clients
      : (condition.candidate_client_ids || []).map((clientId) => ({ id: clientId, display_name: `Client ${clientId}` }));
    const icon: IconName = isDone
      ? 'checkmark-circle'
      : attention
        ? 'alert-circle-outline'
        : isManual(condition) ? 'ellipse-outline' : 'time-outline';

    return (
      <View key={condition.id} style={index > 0 && divider}>
        <View style={styles.checkRow}>
          <TouchableOpacity
            disabled={!canEdit || !isManual(condition) || saving}
            onPress={() => void run(() => checkCondition(condition.id, !isDone))}
            style={styles.check}
            accessibilityRole={isManual(condition) ? 'checkbox' : 'image'}
            accessibilityState={isManual(condition) ? { checked: isDone } : undefined}
            accessibilityLabel={isManual(condition) ? name : conditionStateLabel(condition)}
          >
            <Ionicons name={icon} size={24} color={isDone ? palette.accent : attention ? palette.warning : palette.muted} />
          </TouchableOpacity>
          <TouchableOpacity
            disabled={!canEdit}
            onPress={() => openCondition(condition)}
            style={styles.checkBody}
            accessibilityRole={canEdit ? 'button' : undefined}
            accessibilityHint={canEdit ? 'Edits this condition' : undefined}
          >
            <Text numberOfLines={2} style={[styles.rowTitle, { color: isDone ? palette.muted : palette.text }]}>{name}</Text>
            <Text style={[styles.meta, { color: attention ? palette.warning : palette.muted }]}>
              {conditionStateLabel(condition)}{condition.required ? '' : ' · Optional'}
            </Text>
            {condition.matched_at ? (
              <Text numberOfLines={2} style={[styles.meta, { color: palette.muted }]}>
                Matched {shortDueLabel(condition.matched_at, timeZone)}
                {condition.match_reason ? ` · ${condition.match_reason.replace(/_/g, ' ')}` : ''}
              </Text>
            ) : null}
          </TouchableOpacity>
          {canEdit ? <Ionicons name="chevron-forward" size={16} color={palette.muted} style={styles.chevron} /> : null}
        </View>
        {canEdit && attention ? (
          <View style={styles.conditionActions}>
            {unresolved ? candidates.map((client) => (
              <TouchableOpacity
                key={client.id}
                disabled={saving}
                onPress={() => void run(() => chooseConditionClient(condition.id, { client_id: client.id }))}
                accessibilityRole="button"
                style={[styles.outlineButton, { borderColor: palette.border }]}
              >
                <Text numberOfLines={1} style={[styles.outlineText, { color: palette.accent }]}>{client.display_name}</Text>
              </TouchableOpacity>
            )) : (
              <TouchableOpacity
                disabled={saving}
                onPress={() => void run(() => confirmCondition(condition.id, true))}
                accessibilityRole="button"
                style={[styles.outlineButton, { borderColor: palette.border }]}
              >
                <Text style={[styles.outlineText, { color: palette.accent }]}>Confirm</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              disabled={saving}
              onPress={() => void run(() => (
                unresolved ? chooseConditionClient(condition.id, { dismiss: true }) : confirmCondition(condition.id, false)
              ))}
              accessibilityRole="button"
              style={styles.plainButton}
            >
              <Text style={[styles.outlineText, { color: palette.muted }]}>Not a match</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Task</AppHeaderTitle>
        {saving ? <ActivityIndicator size="small" color={palette.accent} accessibilityLabel="Saving" /> : null}
      </View>

      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      >
        <View style={styles.section}>
          {canEdit ? (
            <TextInput
              value={title}
              onChangeText={setTitle}
              onEndEditing={saveTitle}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              placeholder="Task title"
              placeholderTextColor={palette.muted}
              accessibilityLabel="Task title"
              style={[styles.title, { color: palette.text }]}
            />
          ) : (
            <Text style={[styles.title, { color: palette.text }]}>{task.title}</Text>
          )}
          {context ? <Text style={[styles.context, { color: palette.muted }]}>{context}</Text> : null}
          {task.waiting_on_client ? <Text style={[styles.context, { color: palette.warning }]}>Waiting on client</Text> : null}
          {canEdit ? (
            <View style={styles.completeAction}>
              {done ? (
                <TouchableOpacity
                  disabled={saving}
                  onPress={() => void toggleComplete()}
                  accessibilityRole="button"
                  style={[styles.reopen, { borderColor: palette.border, backgroundColor: palette.card }]}
                >
                  <Ionicons name="checkmark-circle" size={20} color={palette.accent} />
                  <Text style={[styles.reopenText, { color: palette.text }]}>Completed</Text>
                  <Text style={[styles.outlineText, { color: palette.accent }]}>Reopen</Text>
                </TouchableOpacity>
              ) : (
                <PrimaryButton label="Mark complete" disabled={saving} onPress={() => void toggleComplete()} />
              )}
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <Card palette={palette}>
            <DetailRow
              first
              icon="ellipse-outline"
              label="Status"
              value={status?.label || 'No status'}
              leading={status ? <View style={[styles.dot, { backgroundColor: status.color }]} /> : null}
              editable={canEdit}
              onPress={() => setSheet('status')}
              palette={palette}
            />
            <DetailRow
              icon="calendar-outline"
              label="Due"
              value={shortDueLabel(task.due_at, timeZone) || 'No due date'}
              valueColor={task.is_overdue ? palette.danger : task.due_at ? undefined : palette.muted}
              editable={canEdit}
              onPress={openDue}
              palette={palette}
            />
            <DetailRow
              icon="person-outline"
              label="Assigned to"
              value={assignees.length === 0 ? 'No one' : assignees.length === 1 ? assignees[0].name : `${assignees.length} people`}
              valueColor={assignees.length ? undefined : palette.muted}
              leading={assignees.length ? (
                <View style={styles.avatars}>
                  {assignees.slice(0, 3).map((person, index) => (
                    <UserAvatar key={person.id} person={person} size={24} style={index > 0 && styles.avatarOverlap} />
                  ))}
                </View>
              ) : null}
              editable={canEdit}
              onPress={openAssignees}
              palette={palette}
            />
            <DetailRow
              icon="flag-outline"
              label="Priority"
              value={priority.label}
              valueColor={priority.key === 'none' ? palette.muted : priorityColor}
              editable={canEdit}
              onPress={() => setSheet('priority')}
              palette={palette}
            />
            <DetailRow
              icon="briefcase-outline"
              label="Client"
              value={task.client?.display_name || 'No client'}
              valueColor={task.client ? undefined : palette.muted}
              editable={canEdit}
              onPress={() => setSheet('client')}
              palette={palette}
            />
            {groups.length > 0 ? (
              <DetailRow
                icon="albums-outline"
                label="Group"
                value={groups.find((group) => group.id === task.group_id)?.name || 'No group'}
                valueColor={task.group_id ? undefined : palette.muted}
                editable={canEdit}
                onPress={() => setSheet('group')}
                palette={palette}
              />
            ) : null}
          </Card>
        </View>

        {canEdit || task.description ? (
          <View style={styles.section}>
            <SectionHeader label="Description" palette={palette} />
            <Card palette={palette}>
              {canEdit ? (
                <TextInput
                  value={description}
                  onChangeText={setDescription}
                  onEndEditing={saveDescription}
                  placeholder="Add a description"
                  placeholderTextColor={palette.muted}
                  accessibilityLabel="Description"
                  multiline
                  textAlignVertical="top"
                  style={[styles.description, { color: palette.text }]}
                />
              ) : (
                <Text style={[styles.description, { color: palette.text }]}>{task.description}</Text>
              )}
            </Card>
          </View>
        ) : null}

        {subtasks.length > 0 ? (
          <View style={styles.section}>
            <SectionHeader label="Subtasks" count={subtasks.length} palette={palette}>
              {renderReorder('subtask', subtasks.length)}
            </SectionHeader>
            <Card palette={palette}>
              {subtasks.map((sub, index) => {
                const subDone = taskIsDone(sub);
                const subMeta = [shortDueLabel(sub.due_at, timeZone), originChipLabel(sub.origin_type || sub.source_type)].filter(Boolean).join(' · ');
                return (
                  <View key={sub.id} style={[styles.itemRow, index > 0 && divider]}>
                    <TouchableOpacity onPress={() => router.push(`/tasks/${sub.id}` as any)} style={styles.itemMain} accessibilityRole="button">
                      <Ionicons
                        name={subDone ? 'checkmark-circle' : 'ellipse-outline'}
                        size={20}
                        color={subDone ? palette.accent : palette.muted}
                        accessibilityLabel={subDone ? 'Completed' : 'Open'}
                      />
                      <View style={styles.flex}>
                        <Text numberOfLines={2} style={[styles.rowTitle, { color: subDone ? palette.muted : palette.text }]}>{sub.title}</Text>
                        {subMeta ? <Text style={[styles.meta, { color: sub.is_overdue ? palette.danger : palette.muted }]}>{subMeta}</Text> : null}
                      </View>
                    </TouchableOpacity>
                    {reordering === 'subtask' ? renderMoveButtons('subtask', index, subtasks.length, sub.title) : (
                      <Ionicons name="chevron-forward" size={16} color={palette.muted} style={styles.chevron} />
                    )}
                  </View>
                );
              })}
            </Card>
          </View>
        ) : null}

        {canEdit || conditions.length > 0 ? (
          <View style={styles.section}>
            <SectionHeader label="Conditions" count={conditions.length || undefined} palette={palette}>
              {canEdit ? <TextAction label="Add" onPress={() => openCondition(null)} palette={palette} /> : null}
            </SectionHeader>
            {conditions.length > 0 ? (
              <Card palette={palette}>{conditions.map(renderCondition)}</Card>
            ) : (
              <Text style={[styles.sectionNote, { color: palette.muted }]}>
                Track what has to happen first, like a signed document or a reply.
              </Text>
            )}
          </View>
        ) : null}

        {links.length > 0 ? (
          <View style={styles.section}>
            <SectionHeader label="Links" count={links.length} palette={palette}>
              {renderReorder('link', links.length)}
            </SectionHeader>
            <Card palette={palette}>
              {links.map((link, index) => {
                const unavailable = link.available === false;
                const href = unavailable ? null : taskLinkHref(link.item_type, link.item_id, link.meta);
                const type = originChipLabel(link.item_type) || 'Item';
                const name = unavailable ? 'No longer available' : link.label || `${type} ${link.item_id}`;
                return (
                  <View key={link.id} style={[styles.itemRow, index > 0 && divider]}>
                    <TouchableOpacity
                      disabled={!href}
                      onPress={() => { if (href) router.push(href as any); }}
                      style={styles.itemMain}
                      accessibilityRole={href ? 'link' : undefined}
                    >
                      <Ionicons name="link-outline" size={20} color={palette.muted} />
                      <View style={styles.flex}>
                        <Text numberOfLines={2} style={[styles.rowTitle, { color: href ? palette.text : palette.muted }]}>{name}</Text>
                        <Text style={[styles.meta, { color: palette.muted }]}>{type}</Text>
                      </View>
                    </TouchableOpacity>
                    {reordering === 'link' ? renderMoveButtons('link', index, links.length, name) : href ? (
                      <Ionicons name="chevron-forward" size={16} color={palette.muted} style={styles.chevron} />
                    ) : null}
                  </View>
                );
              })}
            </Card>
          </View>
        ) : null}

        <View style={styles.section}>
          <SectionHeader label="Updates" count={comments.length || undefined} palette={palette} />
          {task.can_comment !== false ? (
            <View style={styles.composer}>
              <Card palette={palette}>
                <TextInput
                  value={comment}
                  onChangeText={changeComment}
                  onSelectionChange={(event) => setCommentCaret(event.nativeEvent.selection.start)}
                  placeholder="Write an update. Type @ to mention someone."
                  placeholderTextColor={palette.muted}
                  accessibilityLabel="Write an update"
                  multiline
                  textAlignVertical="top"
                  style={[styles.commentInput, { color: palette.text }]}
                />
                {mentionQuery ? (
                  <View style={[styles.mentions, divider]}>
                    {mentionMatches.length === 0 ? (
                      <Text style={[styles.note, { color: palette.muted }]}>No people found</Text>
                    ) : mentionMatches.map((person) => (
                      <SheetOption
                        key={person.id}
                        label={person.name}
                        detail={person.email}
                        leading={<UserAvatar person={person} size={32} />}
                        onPress={() => insertMention(person)}
                        palette={palette}
                      />
                    ))}
                  </View>
                ) : null}
                {comment.trim() ? (
                  <View style={styles.postRow}>
                    <TextAction label={posting ? 'Posting…' : 'Post update'} disabled={posting} onPress={() => void postComment()} palette={palette} />
                  </View>
                ) : null}
              </Card>
            </View>
          ) : null}
          {(showAllUpdates ? comments : comments.slice(0, UPDATES_PREVIEW)).map((row) => (
            <View key={row.id} style={styles.update}>
              <UserAvatar person={row.user} size={32} />
              <View style={styles.flex}>
                <View style={styles.updateHeader}>
                  <Text numberOfLines={1} style={[styles.updateName, { color: palette.text }]}>{row.user?.name || 'Unknown'}</Text>
                  <Text style={[styles.updateTime, { color: palette.muted }]}>{shortDueLabel(row.created_at, timeZone)}</Text>
                </View>
                <Text style={[styles.updateBody, { color: palette.text }]}>{row.body}</Text>
              </View>
            </View>
          ))}
          {comments.length > UPDATES_PREVIEW ? (
            <View style={styles.showMore}>
              <TextAction
                label={showAllUpdates ? 'Show fewer' : `Show all ${comments.length} updates`}
                onPress={() => setShowAllUpdates(!showAllUpdates)}
                palette={palette}
              />
            </View>
          ) : null}
        </View>

        {events.length + history.length > 0 ? (
          <View style={styles.section}>
            <SectionHeader label="Activity" palette={palette}>
              <TextAction label={showActivity ? 'Hide' : 'Show'} onPress={() => setShowActivity(!showActivity)} palette={palette} />
            </SectionHeader>
            {showActivity ? (
              <>
                {events.map((event) => (
                  <Text key={`e-${event.id}`} style={[styles.activityRow, { color: palette.muted }]}>
                    {sentence(event.event_type)}{event.occurred_at ? ` · ${shortDueLabel(event.occurred_at, timeZone)}` : ''}
                  </Text>
                ))}
                {history.map((row) => (
                  <Text key={`h-${row.id}`} style={[styles.activityRow, { color: palette.muted }]}>{row.body || sentence(row.kind)}</Text>
                ))}
              </>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <TaskSheet visible={sheet === 'status'} title="Status" onClose={() => setSheet(null)} palette={palette}>
        {(task.statuses || []).map((row) => (
          <SheetOption
            key={row.id}
            label={row.label}
            selected={row.id === statusId}
            leading={<View style={[styles.dot, { backgroundColor: row.color }]} />}
            onPress={() => change({ status_id: row.id })}
            palette={palette}
          />
        ))}
      </TaskSheet>

      <TaskSheet
        visible={sheet === 'due'}
        title="Due date"
        onClose={() => setSheet(null)}
        footer={Platform.OS === 'ios' ? <PrimaryButton label="Save" onPress={() => saveDue(dueDraft)} /> : undefined}
        palette={palette}
      >
        {Platform.OS === 'ios' ? (
          <DateTimePicker
            value={dueDraft}
            mode="datetime"
            display="inline"
            themeVariant={palette.isDark ? 'dark' : 'light'}
            accentColor={palette.accent}
            onChange={(_event, date) => { if (date) setDueDraft(date); }}
          />
        ) : (
          <SheetOption
            label="Change date and time"
            detail={shortDueLabel(task.due_at, timeZone)}
            leading={<Ionicons name="calendar-outline" size={20} color={palette.muted} />}
            onPress={openAndroidDuePicker}
            palette={palette}
          />
        )}
        {task.due_at ? (
          <SheetOption
            label="Remove due date"
            color={palette.danger}
            leading={<Ionicons name="close-circle-outline" size={20} color={palette.danger} />}
            onPress={() => saveDue(null)}
            palette={palette}
          />
        ) : null}
      </TaskSheet>

      <TaskSheet
        visible={sheet === 'assignees'}
        title="Assigned to"
        onClose={() => setSheet(null)}
        footer={<PrimaryButton label="Save" onPress={() => change({ assignee_ids: assigneeDraft })} />}
        palette={palette}
      >
        {assignable.length === 0 ? <Text style={[styles.note, { color: palette.muted }]}>No people found</Text> : null}
        {assignable.map((person) => {
          const selected = assigneeDraft.includes(person.id);
          return (
            <SheetOption
              key={person.id}
              label={person.name}
              detail={person.email}
              selected={selected}
              leading={<UserAvatar person={person} size={36} />}
              onPress={() => setAssigneeDraft((ids) => (selected ? ids.filter((row) => row !== person.id) : [...ids, person.id]))}
              palette={palette}
            />
          );
        })}
      </TaskSheet>

      <TaskSheet visible={sheet === 'priority'} title="Priority" onClose={() => setSheet(null)} palette={palette}>
        {PRIORITIES.map((row) => (
          <SheetOption
            key={row.key}
            label={row.label}
            selected={row.key === priority.key}
            onPress={() => change({ priority: row.key })}
            palette={palette}
          />
        ))}
      </TaskSheet>

      <TaskSheet visible={sheet === 'client'} title="Client" onClose={() => setSheet(null)} palette={palette}>
        <ClientOptions current={task.client} onChoose={(clientId) => change({ client_id: clientId })} palette={palette} />
      </TaskSheet>

      <TaskSheet visible={sheet === 'group'} title="Group" onClose={() => setSheet(null)} palette={palette}>
        <SheetOption label="No group" selected={task.group_id == null} onPress={() => change({ group_id: null })} palette={palette} />
        {groups.map((group) => (
          <SheetOption
            key={group.id}
            label={group.name}
            selected={task.group_id === group.id}
            leading={<View style={[styles.dot, { backgroundColor: group.color }]} />}
            onPress={() => change({ group_id: group.id })}
            palette={palette}
          />
        ))}
      </TaskSheet>

      <TaskSheet
        visible={sheet === 'condition'}
        title={editingCondition ? 'Edit condition' : 'Add condition'}
        onClose={() => setSheet(null)}
        palette={palette}
      >
        <ConditionForm
          key={editingCondition?.id ?? 'new'}
          task={task}
          condition={editingCondition}
          onSave={saveCondition}
          onRemove={removeCondition}
        />
      </TaskSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  loading: { marginTop: 48 },
  content: { paddingHorizontal: 16, paddingTop: 8 },
  section: { marginBottom: 24 },
  sectionNote: { fontSize: 14, lineHeight: 20, paddingHorizontal: 4 },

  title: { fontSize: 22, lineHeight: 28, fontWeight: '700', padding: 0, paddingHorizontal: 4 },
  context: { fontSize: 14, lineHeight: 20, marginTop: 4, paddingHorizontal: 4 },
  completeAction: { marginTop: 16 },
  reopen: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 14 },
  reopenText: { flex: 1, fontSize: 15, fontWeight: '600' },

  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 14, paddingVertical: 8 },
  detailLabel: { fontSize: 15 },
  detailValue: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  detailText: { flexShrink: 1, fontSize: 15, fontWeight: '500' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  avatars: { flexDirection: 'row' },
  avatarOverlap: { marginLeft: -6 },

  description: { minHeight: 72, fontSize: 16, lineHeight: 22, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12 },

  itemRow: { flexDirection: 'row', alignItems: 'center' },
  itemMain: { flex: 1, minWidth: 0, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 14, paddingRight: 8, paddingVertical: 12 },
  rowTitle: { fontSize: 16, lineHeight: 21, fontWeight: '500' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  chevron: { marginRight: 14 },
  moveButtons: { flexDirection: 'row', paddingRight: 4 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  faded: { opacity: 0.3 },

  checkRow: { flexDirection: 'row', alignItems: 'center' },
  check: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  checkBody: { flex: 1, minWidth: 0, paddingVertical: 12, paddingRight: 8 },
  conditionActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 48, paddingRight: 14, paddingBottom: 14 },
  outlineButton: { minHeight: 40, maxWidth: '100%', justifyContent: 'center', borderWidth: 1, borderRadius: 8, paddingHorizontal: 14 },
  plainButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  outlineText: { fontSize: 14, fontWeight: '600' },

  composer: { marginBottom: 16 },
  commentInput: { minHeight: 52, fontSize: 16, lineHeight: 22, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
  mentions: { paddingHorizontal: 14, paddingVertical: 4 },
  postRow: { alignItems: 'flex-end', paddingHorizontal: 14, paddingBottom: 14 },
  update: { flexDirection: 'row', gap: 10, paddingHorizontal: 4, marginBottom: 16 },
  updateHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  updateName: { flexShrink: 1, fontSize: 14, fontWeight: '600' },
  updateTime: { fontSize: 12 },
  updateBody: { fontSize: 15, lineHeight: 21, marginTop: 2 },
  showMore: { alignItems: 'flex-start', paddingHorizontal: 4 },
  activityRow: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4, marginBottom: 8 },

  search: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginTop: 4, marginBottom: 8 },
  note: { fontSize: 14, paddingVertical: 12 },
  sheetLoading: { marginVertical: 24 },
});
