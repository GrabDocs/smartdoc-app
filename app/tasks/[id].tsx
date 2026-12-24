import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Alert, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  addComment,
  addCondition,
  checkCondition,
  chooseConditionClient,
  confirmCondition,
  deleteCondition,
  getTask,
  listPeople,
  listTaskActivity,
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
  const [itemId, setItemId] = useState('');
  const [required, setRequired] = useState(true);
  const [completion, setCompletion] = useState<'auto' | 'confirm' | 'manual'>('confirm');
  const [editing, setEditing] = useState<TaskCondition | null>(null);
  const [comment, setComment] = useState('');
  const [activity, setActivity] = useState<TaskActivity[]>([]);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [mentions, setMentions] = useState<number[]>([]);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [description, setDescription] = useState('');
  const [title, setTitle] = useState('');
  const [clients, setClients] = useState<Client[]>([]);

  const load = useCallback(async () => {
    if (!id) return;
    const [detail, rows] = await Promise.all([getTask(Number(id)), listTaskActivity(Number(id)).catch(() => [])]);
    setTask(detail);
    setTitle(detail.title || '');
    setDescription(detail.description || '');
    setActivity(rows.length ? rows : detail.activity || []);
    if (detail.board_id) listPeople(detail.board_id).then(setPeople).catch(() => setPeople([]));
    listClients({ status: 'active', limit: 100 }).then((res) => setClients(res.clients || [])).catch(() => setClients([]));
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
    const due = date
      ? new Date(date.getFullYear(), date.getMonth(), date.getDate(), 17, 0, 0).toISOString()
      : null;
    setTask(await updateTask(task.id, { due_at: due }));
  };

  const openDuePicker = () => {
    if (!task?.can_edit) return;
    const current = task.due_at ? new Date(task.due_at) : new Date();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current,
        mode: 'date',
        onChange: (event, date) => {
          if (event?.type === 'set' && date) void saveDue(date);
        },
      });
      return;
    }
    setShowDuePicker(true);
  };

  const saveCondition = async () => {
    if (!task) return;
    const body = {
      kind,
      label: label.trim() || undefined,
      required,
      completion: kind === 'manual' ? 'manual' : completion,
      match_client_id: kind === 'manual' || email.trim() || itemId.trim() ? null : task.client_id,
      match_email: kind === 'manual' ? undefined : email.trim() || undefined,
      match_item_id: kind === 'manual' || !itemId.trim() ? undefined : Number(itemId),
    };
    const updated = editing
      ? await updateCondition(editing.id, { ...body, version: editing.version })
      : await addCondition(task.id, body);
    setTask(updated);
    setEditing(null);
    setLabel('');
    setEmail('');
    setItemId('');
  };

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
          {task.due_at ? new Date(task.due_at).toLocaleString() : 'No due date'}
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
          <Text style={{ color: '#7C3AED', marginTop: 4 }}>{task.due_at ? new Date(task.due_at).toLocaleDateString() : 'Set due date'}</Text>
        </TouchableOpacity>
        {task.can_edit && task.due_at ? (
          <TouchableOpacity onPress={() => void saveDue(null)} style={{ marginBottom: 8 }}>
            <Text style={{ color: colors.textSecondary }}>Clear due date</Text>
          </TouchableOpacity>
        ) : null}
        {showDuePicker && Platform.OS === 'ios' ? (
          <DateTimePicker
            value={task.due_at ? new Date(task.due_at) : new Date()}
            mode="date"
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
              style={{ paddingVertical: 6 }}
            >
              <Text style={{ color: selected ? '#7C3AED' : colors.text }}>{person.name}</Text>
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
        {(task.links || []).map((link) => {
          const href = taskLinkHref(link.item_type, link.item_id, link.meta);
          const label = link.label || `${link.item_type} #${link.item_id}`;
          return href ? (
            <TouchableOpacity key={link.id} onPress={() => router.push(href as any)} style={{ marginTop: 4 }}>
              <Text style={{ color: '#7C3AED' }}>{label}</Text>
            </TouchableOpacity>
          ) : (
            <Text key={link.id} style={{ color: colors.textSecondary, marginTop: 4 }}>{label}</Text>
          );
        })}
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 16 }}>Updates</Text>
        {activity.filter((row) => row.kind === 'comment' && !row.deleted).map((row) => (
          <Text key={row.id} style={{ color: colors.text, marginTop: 6 }}>{row.user?.name ? `${row.user.name}: ` : ''}{row.body}</Text>
        ))}
        <TextInput value={comment} onChangeText={setComment} placeholder="Write an update" placeholderTextColor={colors.textSecondary} style={field} />
        <Text style={{ color: colors.textSecondary, marginBottom: 6 }}>Mention</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          {people.map((person) => {
            const selected = mentions.includes(person.id);
            return (
              <TouchableOpacity
                key={person.id}
                onPress={() => setMentions((current) => (selected ? current.filter((id) => id !== person.id) : [...current, person.id]))}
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
                  setItemId(condition.match_item_id ? String(condition.match_item_id) : '');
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
                <TextInput value={itemId} onChangeText={setItemId} placeholder="Item id (optional)" placeholderTextColor={colors.textSecondary} style={field} />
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
          <Text style={{ color: '#7C3AED' }}>Create another task</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
