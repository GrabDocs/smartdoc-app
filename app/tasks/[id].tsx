import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import UserAvatar from '../../components/UserAvatar';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  addComment,
  addCondition,
  checkCondition,
  searchConditionItems,
  type ConditionMatchItem,
  chooseConditionClient,
  confirmCondition,
  deleteCondition,
  dueIsoFromDate,
  formatDueInTimezone,
  pickerDateFromIso,
  getTask,
  listPeople,
  listTaskActivity,
  loadPreferredTaskTimezone,
  originChipLabel,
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
import { listClients, type Client } from '../../services/clientsApi';
import { taskLinkHref } from '../../utils/taskLinkHref';

const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function commentHasMention(text: string, name: string) {
  return new RegExp(`(^|[^\\w@])@${escapeRegExp(name)}(?=$|[^\\w])`).test(text);
}

function removeMentionToken(text: string, name: string) {
  return text.replace(new RegExp(`(^|[^\\w@])@${escapeRegExp(name)}(?=$|[^\\w])`, 'g'), '$1').replace(/ {2,}/g, ' ');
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

const KINDS = [
  ['manual', 'Manual item'],
  ['email_received', 'Email arrives'],
  ['email_sent', 'Email is sent'],
  ['document_received', 'Document arrives'],
  ['document_sent', 'Document is sent'],
  ['calendar_scheduled', 'Calendar event is scheduled'],
  ['time_booked', 'Time is booked'],
  ['meeting_happened', 'Meeting happens'],
  ['document_signed', 'Document is signed'],
] as const;

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('manual');
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const [itemResults, setItemResults] = useState<ConditionMatchItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<ConditionMatchItem | null>(null);
  const [required, setRequired] = useState(true);
  const [completion, setCompletion] = useState<'auto' | 'confirm' | 'manual'>('confirm');
  const [editing, setEditing] = useState<TaskCondition | null>(null);
  const [comment, setComment] = useState('');
  const [commentCaret, setCommentCaret] = useState(0);
  const [activity, setActivity] = useState<TaskActivity[]>([]);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [mentions, setMentions] = useState<number[]>([]);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [description, setDescription] = useState('');
  const [title, setTitle] = useState('');
  const [clients, setClients] = useState<Client[]>([]);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());

  const load = useCallback(async () => {
    if (!id) return;
    const [detail, rows] = await Promise.all([getTask(Number(id)), listTaskActivity(Number(id)).catch(() => [])]);
    setTask(detail);
    setTitle(detail.title || '');
    setDescription(detail.description || '');
    setActivity(rows.length ? rows : detail.activity || []);
    if (detail.board_id) listPeople(detail.board_id).then(setPeople).catch(() => setPeople([]));
    listClients({ status: 'active', limit: 100 }).then((res) => setClients(res.clients || [])).catch(() => setClients([]));
    loadPreferredTaskTimezone().then(setTimeZone).catch(() => undefined);
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const complete = async () => {
    if (!task) return;
    try {
      setTask(await updateTask(task.id, { completed: !taskIsDone(task) }));
    } catch (err: any) {
      if (err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Override', onPress: () => void updateTask(task.id, { completed: true, override: true }).then(setTask) },
        ]);
      }
    }
  };

  const saveDue = async (date: Date | null) => {
    if (!task) return;
    const due = date ? dueIsoFromDate(date, timeZone) : null;
    setTask(await updateTask(task.id, { due_at: due }));
  };

  const openDuePicker = () => {
    if (!task?.can_edit) return;
    const current = pickerDateFromIso(task.due_at, timeZone);
    if (Platform.OS === 'android') {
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
              void saveDue(next);
            },
          });
        },
      });
      return;
    }
    setShowDuePicker(true);
  };

  const moveItem = async (kind: 'subtask' | 'link', index: number, delta: number) => {
    if (!task) return;
    const nextIndex = index + delta;
    if (kind === 'subtask') {
      const rows = [...(task.subtasks || [])];
      if (nextIndex < 0 || nextIndex >= rows.length) return;
      const [item] = rows.splice(index, 1);
      rows.splice(nextIndex, 0, item);
      const subtasks = await reorderSubtasks(task.id, rows.map((row) => row.id));
      setTask({ ...task, subtasks });
      return;
    }
    const rows = [...(task.links || [])];
    if (nextIndex < 0 || nextIndex >= rows.length) return;
    const [item] = rows.splice(index, 1);
    rows.splice(nextIndex, 0, item);
    const links = await reorderTaskLinks(task.id, rows.map((row) => row.id));
    setTask({ ...task, links });
  };

  const saveCondition = async () => {
    if (!task) return;
    const body = {
      kind,
      label: label.trim() || undefined,
      required,
      completion: kind === 'manual' ? 'manual' : completion,
      match_client_id: kind === 'manual' || email.trim() || selectedItem ? null : task.client_id,
      match_email: kind === 'manual' || selectedItem ? undefined : email.trim() || undefined,
      match_item_id: kind === 'manual' || !selectedItem ? undefined : selectedItem.item_id,
      match_item_type: kind === 'manual' || !selectedItem ? undefined : selectedItem.item_type,
    };
    const updated = editing
      ? await updateCondition(editing.id, { ...body, version: editing.version })
      : await addCondition(task.id, body);
    setTask(updated);
    setEditing(null);
    setLabel('');
    setEmail('');
    setItemQuery('');
    setSelectedItem(null);
  };

  useEffect(() => {
    if (!task || kind === 'manual') return;
    const handle = setTimeout(() => {
      searchConditionItems({ taskId: task.id, kind, q: itemQuery })
        .then(setItemResults)
        .catch(() => setItemResults([]));
    }, 200);
    return () => clearTimeout(handle);
  }, [task, kind, itemQuery]);

  if (!task) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <AppBackButton />
      </SafeAreaView>
    );
  }

  const field = { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, color: colors.text, marginBottom: 10 };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12 }}>
        <AppBackButton />
        <AppHeaderTitle>{task.title}</AppHeaderTitle>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        {task.can_edit ? (
          <TextInput
            value={title}
            onChangeText={setTitle}
            onEndEditing={() => {
              const next = title.trim();
              if (next && next !== task.title) void updateTask(task.id, { title: next }).then(setTask);
              else setTitle(task.title);
            }}
            placeholder="Task title"
            placeholderTextColor={colors.textSecondary}
            style={field}
          />
        ) : null}
        <Text style={{ color: task.is_overdue ? '#DC2626' : colors.textSecondary }}>
          {task.due_at ? formatDueInTimezone(task.due_at, timeZone) : 'No due date'}
          {task.waiting_on_client ? ' · Waiting on client' : ''}
        </Text>
        {task.can_edit && (
          <TouchableOpacity onPress={() => void complete()} style={{ marginVertical: 12 }}>
            <Text style={{ color: '#7C3AED', fontWeight: '600' }}>{taskIsDone(task) ? 'Reopen' : 'Complete'}</Text>
          </TouchableOpacity>
        )}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Status</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, marginBottom: 12 }}>
          {(task.statuses || []).map((status) => (
            <TouchableOpacity
              key={status.id}
              disabled={!task.can_edit}
              onPress={() => void updateTask(task.id, { status_id: status.id }).then(setTask)}
            >
              <Text style={{ color: task.status_id === status.id || task.status?.id === status.id ? '#7C3AED' : colors.text, fontWeight: task.status_id === status.id ? '700' : '400' }}>
                {status.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <TouchableOpacity onPress={openDuePicker} disabled={!task.can_edit} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>Due date</Text>
          <Text style={{ color: '#7C3AED', marginTop: 4 }}>{task.due_at ? formatDueInTimezone(task.due_at, timeZone) : 'Set due date and time'}</Text>
        </TouchableOpacity>
        {originChipLabel(task.origin_type || task.source_type) ? (
          <TouchableOpacity
            onPress={() => {
              if (task.source_available === false) {
                Alert.alert('Source unavailable', 'That source is no longer available.');
              }
            }}
          >
            <Text style={{ color: colors.textSecondary, marginBottom: 8 }}>
              {originChipLabel(task.origin_type || task.source_type)}
              {task.source_available === false ? ' · Source unavailable' : ''}
            </Text>
          </TouchableOpacity>
        ) : null}
        {task.can_edit && task.due_at ? (
          <TouchableOpacity onPress={() => void saveDue(null)} style={{ marginBottom: 8 }}>
            <Text style={{ color: colors.textSecondary }}>Clear due date</Text>
          </TouchableOpacity>
        ) : null}
        {showDuePicker && Platform.OS === 'ios' ? (
          <DateTimePicker
            value={pickerDateFromIso(task.due_at, timeZone)}
            mode="datetime"
            onChange={(_e, date) => {
              setShowDuePicker(false);
              if (date) void saveDue(date);
            }}
          />
        ) : null}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Assignees</Text>
        {people.map((person) => {
          const selected = (task.assignees || []).some((a) => a.id === person.id);
          return (
            <TouchableOpacity
              key={person.id}
              disabled={!task.can_edit}
              onPress={() => {
                const ids = (task.assignees || []).map((a) => a.id);
                const next = selected ? ids.filter((id) => id !== person.id) : [...ids, person.id];
                void updateTask(task.id, { assignee_ids: next }).then(setTask);
              }}
              style={{ paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <UserAvatar person={person} size={36} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: selected ? '#7C3AED' : colors.text, fontWeight: '600' }}>{person.name}</Text>
                {person.email ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>{person.email}</Text>
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Description</Text>
        {task.can_edit ? (
          <TextInput
            value={description}
            onChangeText={setDescription}
            onEndEditing={() => {
              if (description !== (task.description || '')) void updateTask(task.id, { description }).then(setTask);
            }}
            placeholder="Add a description"
            placeholderTextColor={colors.textSecondary}
            multiline
            style={field}
          />
        ) : (
          <Text style={{ color: colors.text, marginBottom: 12, marginTop: 4 }}>{task.description || 'No description'}</Text>
        )}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Priority</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, marginBottom: 12 }}>
          {PRIORITIES.map((priority) => (
            <TouchableOpacity
              key={priority}
              disabled={!task.can_edit}
              onPress={() => void updateTask(task.id, { priority }).then(setTask)}
            >
              <Text style={{ color: (task.priority || 'none') === priority ? '#7C3AED' : colors.text, fontWeight: (task.priority || 'none') === priority ? '700' : '400' }}>
                {priority}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={{ color: colors.text, fontWeight: '700' }}>Client</Text>
        <TouchableOpacity disabled={!task.can_edit} onPress={() => void updateTask(task.id, { client_id: null }).then(setTask)} style={{ paddingVertical: 6 }}>
          <Text style={{ color: task.client_id == null ? '#7C3AED' : colors.text }}>No client</Text>
        </TouchableOpacity>
        {clients.map((client) => (
          <TouchableOpacity
            key={client.id}
            disabled={!task.can_edit}
            onPress={() => void updateTask(task.id, { client_id: client.id }).then(setTask)}
            style={{ paddingVertical: 6 }}
          >
            <Text style={{ color: task.client_id === client.id ? '#7C3AED' : colors.text }}>{client.display_name}</Text>
          </TouchableOpacity>
        ))}
        {(task.groups || []).length > 0 ? (
          <>
            <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Group</Text>
            <TouchableOpacity disabled={!task.can_edit} onPress={() => void updateTask(task.id, { group_id: null }).then(setTask)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: task.group_id == null ? '#7C3AED' : colors.text }}>No group</Text>
            </TouchableOpacity>
            {(task.groups || []).map((group) => (
              <TouchableOpacity
                key={group.id}
                disabled={!task.can_edit}
                onPress={() => void updateTask(task.id, { group_id: group.id }).then(setTask)}
                style={{ paddingVertical: 6 }}
              >
                <Text style={{ color: task.group_id === group.id ? '#7C3AED' : colors.text }}>{group.name}</Text>
              </TouchableOpacity>
            ))}
          </>
        ) : null}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Links</Text>
        {(task.links || []).length === 0 ? <Text style={{ color: colors.textSecondary, marginTop: 4 }}>No linked items.</Text> : null}
        {(task.links || []).map((link, index) => {
          const href = link.available === false ? null : taskLinkHref(link.item_type, link.item_id, link.meta);
          const itemLabel = link.available === false ? 'Source unavailable' : (link.label || `${link.item_type} #${link.item_id}`);
          return (
            <View key={link.id} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 8 }}>
              {href ? (
                <TouchableOpacity onPress={() => router.push(href as any)} style={{ flex: 1 }}>
                  <Text style={{ color: '#7C3AED' }}>{itemLabel}</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => {
                    if (link.available === false) Alert.alert('Source unavailable', 'That source is no longer available.');
                  }}
                  style={{ flex: 1 }}
                >
                  <Text style={{ color: colors.textSecondary }}>{itemLabel}</Text>
                </TouchableOpacity>
              )}
              {task.can_edit ? (
                <>
                  <TouchableOpacity onPress={() => void moveItem('link', index, -1)}><Text style={{ color: '#7C3AED' }}>Up</Text></TouchableOpacity>
                  <TouchableOpacity onPress={() => void moveItem('link', index, 1)}><Text style={{ color: '#7C3AED' }}>Down</Text></TouchableOpacity>
                </>
              ) : null}
            </View>
          );
        })}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 16 }}>Subtasks</Text>
        {(task.subtasks || []).map((sub, index) => (
          <View key={sub.id} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 8 }}>
            <TouchableOpacity onPress={() => router.push(`/tasks/${sub.id}` as any)} style={{ flex: 1 }}>
              <Text style={{ color: colors.text }}>{sub.title}</Text>
              {originChipLabel(sub.origin_type || sub.source_type) ? (
                <Text style={{ color: colors.textSecondary, marginTop: 2 }}>{originChipLabel(sub.origin_type || sub.source_type)}</Text>
              ) : null}
            </TouchableOpacity>
            {task.can_edit ? (
              <>
                <TouchableOpacity onPress={() => void moveItem('subtask', index, -1)}><Text style={{ color: '#7C3AED' }}>Up</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => void moveItem('subtask', index, 1)}><Text style={{ color: '#7C3AED' }}>Down</Text></TouchableOpacity>
              </>
            ) : null}
          </View>
        ))}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 16 }}>Updates</Text>
        {activity.filter((row) => row.kind === 'comment' && !row.deleted).map((row) => (
          <Text key={row.id} style={{ color: colors.text, marginTop: 6 }}>{row.user?.name ? `${row.user.name}: ` : ''}{row.body}</Text>
        ))}
        <TextInput
          value={comment}
          onChangeText={(value) => {
            const delta = value.length - comment.length;
            setComment(value);
            setCommentCaret((caret) => Math.max(0, Math.min(value.length, caret + delta)));
            setMentions((ids) => ids.filter((id) => {
              const name = people.find((person) => person.id === id)?.name;
              return !name || commentHasMention(value, name);
            }));
          }}
          onSelectionChange={(event) => setCommentCaret(event.nativeEvent.selection.start)}
          placeholder="Write an update. Type @ to mention someone"
          placeholderTextColor={colors.textSecondary}
          style={field}
        />
        {(() => {
          const query = activeMentionQuery(comment, commentCaret);
          if (!query) return null;
          const q = query.query.trim().toLowerCase();
          const matches = people.filter((person) => !q || person.name.toLowerCase().includes(q) || (person.email || '').toLowerCase().includes(q)).slice(0, 8);
          return (
            <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, marginBottom: 10 }}>
              {matches.length === 0 ? (
                <Text style={{ color: colors.textSecondary, padding: 10 }}>No people found</Text>
              ) : matches.map((person) => (
                <TouchableOpacity
                  key={person.id}
                  onPress={() => {
                    const caret = commentCaret || comment.length;
                    const before = comment.slice(0, query.start);
                    const after = comment.slice(caret);
                    const insertion = `@${person.name} `;
                    const next = `${before}${insertion}${after}`;
                    setComment(next);
                    setCommentCaret(before.length + insertion.length);
                    setMentions((ids) => (ids.includes(person.id) ? ids : [...ids, person.id]));
                  }}
                  style={{ padding: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                >
                  <UserAvatar person={person} size={32} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: colors.text, fontWeight: '600' }}>{person.name}</Text>
                    {person.email ? (
                      <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>{person.email}</Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          );
        })()}
        <Text style={{ color: colors.textSecondary, marginBottom: 6 }}>Mention</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          {people.map((person) => {
            const selected = mentions.includes(person.id);
            return (
              <TouchableOpacity
                key={person.id}
                onPress={() => {
                  if (selected) {
                    setMentions((current) => current.filter((id) => id !== person.id));
                    setComment((text) => removeMentionToken(text, person.name));
                    return;
                  }
                  setMentions((current) => [...current, person.id]);
                  setComment((text) => (commentHasMention(text, person.name) ? text : text.trimEnd() ? `${text.trimEnd()} @${person.name}` : `@${person.name}`));
                }}
              >
                <Text style={{ color: selected ? '#7C3AED' : colors.text }}>@{person.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity
          onPress={() => {
            if (!comment.trim() || !task) return;
            void addComment(task.id, comment.trim(), mentions).then(() => {
              setComment('');
              setCommentCaret(0);
              setMentions([]);
              return load();
            });
          }}
          style={{ marginBottom: 12 }}
        >
          <Text style={{ color: '#7C3AED', fontWeight: '600' }}>Post update</Text>
        </TouchableOpacity>
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>Conditions</Text>
        {(task.conditions || []).map((condition) => (
          <View key={condition.id} style={{ marginTop: 10 }}>
            <Text style={{ color: colors.text }}>{condition.label || condition.kind} · {condition.required ? 'Required' : 'Optional'} · {condition.state}</Text>
            {condition.matched_at && (
              <Text style={{ color: colors.textSecondary }}>
                Matched {new Date(condition.matched_at).toLocaleString()}
                {condition.match_reason ? ` · ${condition.match_reason}` : ''}
              </Text>
            )}
            {task.can_edit && (condition.kind === 'manual' || condition.completion === 'manual') && (
              <TouchableOpacity onPress={() => void checkCondition(condition.id, condition.state !== 'done').then(setTask)}>
                <Text style={{ color: '#7C3AED' }}>{condition.state === 'done' ? 'Uncheck' : 'Check off'}</Text>
              </TouchableOpacity>
            )}
            {condition.match_resolution === 'unresolved' && task.can_edit && (
              <View>
                {(condition.candidate_clients || []).map((client) => (
                  <TouchableOpacity key={client.id} onPress={() => void chooseConditionClient(condition.id, { client_id: client.id }).then(setTask)}>
                    <Text style={{ color: '#7C3AED' }}>{client.display_name}</Text>
                  </TouchableOpacity>
                ))}
                {!(condition.candidate_clients || []).length && (condition.candidate_client_ids || []).map((clientId) => (
                  <TouchableOpacity key={clientId} onPress={() => void chooseConditionClient(condition.id, { client_id: clientId }).then(setTask)}>
                    <Text style={{ color: '#7C3AED' }}>Use client {clientId}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity onPress={() => void chooseConditionClient(condition.id, { dismiss: true }).then(setTask)}>
                  <Text style={{ color: colors.textSecondary }}>Dismiss match</Text>
                </TouchableOpacity>
              </View>
            )}
            {condition.state === 'matched' && condition.completion === 'confirm' && task.can_edit && (
              <TouchableOpacity onPress={() => void confirmCondition(condition.id, true).then(setTask)}>
                <Text style={{ color: '#7C3AED' }}>Confirm</Text>
              </TouchableOpacity>
            )}
            {task.can_edit && (
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
                <TouchableOpacity onPress={() => {
                  setEditing(condition);
                  setKind((condition.kind as typeof kind) || 'manual');
                  setLabel(condition.label || '');
                  setEmail(condition.match_email || '');
                  setSelectedItem(condition.match_item_id ? { item_type: condition.match_item_type || '', item_id: condition.match_item_id, label: condition.label || `Item ${condition.match_item_id}` } : null);
                  setRequired(condition.required);
                  setCompletion((condition.completion as typeof completion) || 'confirm');
                }}>
                  <Text style={{ color: '#7C3AED' }}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => void deleteCondition(condition.id).then(setTask)}>
                  <Text style={{ color: colors.textSecondary }}>Remove</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))}
        {task.can_edit && (
          <View style={{ marginTop: 16 }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{editing ? 'Edit condition' : 'Add condition'}</Text>
            {KINDS.map(([value, text]) => (
              <TouchableOpacity key={value} onPress={() => setKind(value)} style={{ paddingVertical: 4 }}>
                <Text style={{ color: kind === value ? '#7C3AED' : colors.text }}>{text}</Text>
              </TouchableOpacity>
            ))}
            <TextInput value={label} onChangeText={setLabel} placeholder={kind === 'manual' ? 'Call Jessy' : 'Label'} placeholderTextColor={colors.textSecondary} style={field} />
            {kind !== 'manual' && (
              <>
                <TextInput value={email} onChangeText={setEmail} placeholder="Email (optional)" placeholderTextColor={colors.textSecondary} style={field} />
                {selectedItem ? (
                  <TouchableOpacity onPress={() => setSelectedItem(null)} style={{ marginBottom: 10 }}>
                    <Text style={{ color: colors.text }}>{selectedItem.label}</Text>
                    <Text style={{ color: '#7C3AED' }}>Change item</Text>
                  </TouchableOpacity>
                ) : (
                  <>
                    <TextInput value={itemQuery} onChangeText={setItemQuery} placeholder="Search item by title or name" placeholderTextColor={colors.textSecondary} style={field} />
                    {itemResults.map((item) => (
                      <TouchableOpacity key={`${item.item_type}-${item.item_id}`} onPress={() => setSelectedItem(item)} style={{ paddingVertical: 6 }}>
                        <Text style={{ color: colors.text }}>{item.label}</Text>
                        {item.subtitle ? <Text style={{ color: colors.textSecondary }}>{item.subtitle}</Text> : null}
                      </TouchableOpacity>
                    ))}
                  </>
                )}
                <View style={{ flexDirection: 'row', gap: 12, marginBottom: 10 }}>
                  {(['auto', 'confirm', 'manual'] as const).map((policy) => (
                    <TouchableOpacity key={policy} onPress={() => setCompletion(policy)}>
                      <Text style={{ color: completion === policy ? '#7C3AED' : colors.text }}>{policy}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}
            <TouchableOpacity onPress={() => setRequired((value) => !value)} style={{ marginBottom: 10 }}>
              <Text style={{ color: colors.text }}>{required ? 'Required' : 'Optional'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => void saveCondition()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>{editing ? 'Save changes' : 'Save and continue'}</Text>
            </TouchableOpacity>
          </View>
        )}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 16 }}>Activity</Text>
        {(task.event_activity || []).map((event) => (
          <Text key={event.id} style={{ color: colors.textSecondary, marginTop: 4 }}>
            {event.event_type.replace(/_/g, ' ')}{event.occurred_at ? ` · ${new Date(event.occurred_at).toLocaleString()}` : ''}
          </Text>
        ))}
        {(task.condition_history || []).slice(0, 8).map((row) => (
          <Text key={row.id} style={{ color: colors.textSecondary, marginTop: 4 }}>{row.body || row.kind}</Text>
        ))}
        <TouchableOpacity onPress={() => router.push('/tasks/create' as any)} style={{ marginTop: 16 }}>
          <Text style={{ color: '#7C3AED' }}>Tasks</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
