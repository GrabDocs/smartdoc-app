import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import UserAvatar from '../../components/UserAvatar';
import { useThemeColors } from '../../hooks/useThemeColors';
import { listClients, type Client } from '../../services/clientsApi';
import { apiClient } from '../../services/api';
import {
  addCondition,
  addTaskLink,
  searchConditionItems,
  type ConditionMatchItem,
  createTask,
  dueIsoFromDate,
  getBoard,
  getSourcePreview,
  getTask,
  listBoardTasks,
  listBoards,
  listPeople,
  originChipLabel,
  formatDueInTimezone,
  pickerDateFromIso,
  preferredTaskTimezone,
  queryTasks,
  reorderBoardTasks,
  reorderSubtasks,
  reorderTaskLinks,
  type Task,
  type TaskBoard,
  type TaskBoardSummary,
  type TaskDetail,
  type TaskPerson,
} from '../../services/tasksApi';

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

const ITEM_TYPE: Record<string, string> = {
  email_received: 'email_thread',
  email_sent: 'email_thread',
  document_received: 'intake',
  document_sent: 'file',
  calendar_scheduled: 'calendar_event',
  time_booked: 'booking',
  meeting_happened: 'meeting',
  document_signed: 'signature_envelope',
};

type Step = 'choice' | 'create' | 'pick' | 'place' | 'conditions';
type AttachMode = 'create' | 'subtask' | 'link';

export default function CreateTaskScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    board?: string;
    title?: string;
    description?: string;
    due_at?: string;
    client_id?: string;
    source_type?: string;
    source_id?: string;
  }>();
  const colors = useThemeColors();
  const hasSource = Boolean(params.source_type && params.source_id);
  const [title, setTitle] = useState((params.title || '').slice(0, 80));
  const [description, setDescription] = useState(params.description || '');
  const [dueDate, setDueDate] = useState<Date | null>(params.due_at ? pickerDateFromIso(params.due_at) : null);
  const [dueIso, setDueIso] = useState<string | null>(params.due_at || null);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [boardId, setBoardId] = useState<number | null>(params.board ? Number(params.board) : null);
  const [groupId, setGroupId] = useState<number | null>(null);
  const [clientId, setClientId] = useState<number | null>(params.client_id ? Number(params.client_id) : null);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [saved, setSaved] = useState<TaskDetail | null>(null);
  const [step, setStep] = useState<Step>(hasSource ? 'choice' : 'create');
  const [mode, setMode] = useState<AttachMode>('create');
  const [attached, setAttached] = useState<Task[]>([]);
  const [attachedReady, setAttachedReady] = useState(!hasSource);
  const [continueAnyway, setContinueAnyway] = useState(false);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Task[]>([]);
  const [parent, setParent] = useState<TaskDetail | null>(null);
  const [placeItems, setPlaceItems] = useState<{ id: number; label: string }[]>([]);
  const [placeKind, setPlaceKind] = useState<'task' | 'subtask' | 'link'>('task');
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('manual');
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const [itemResults, setItemResults] = useState<ConditionMatchItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<ConditionMatchItem | null>(null);
  const [matchMode, setMatchMode] = useState<'client' | 'email' | 'item'>('client');
  const [required, setRequired] = useState(true);
  const [completion, setCompletion] = useState<'auto' | 'confirm' | 'manual'>('confirm');

  useEffect(() => {
    apiClient.client.get('/api/v1/mobile/user').then((res) => {
      const tz = preferredTaskTimezone(res.data?.data?.timezone || res.data?.timezone || res.data?.user?.timezone);
      setTimeZone(tz);
      setDueDate((current) => {
        if (dueIso) return pickerDateFromIso(dueIso, tz);
        return current;
      });
    }).catch(() => undefined);
    listBoards().then((rows) => {
      const editable = rows.filter((item) => item.role === 'admin' || item.role === 'editor');
      setBoards(editable);
      setBoardId((current) => current || editable.find((item) => item.is_personal_default)?.id || editable[0]?.id || null);
    }).catch(() => setBoards([]));
    listClients({ status: 'active', limit: 100 }).then((res) => setClients(res.clients || [])).catch(() => setClients([]));
    if (params.source_type && params.source_id) {
      getSourcePreview(params.source_type, Number(params.source_id)).then((preview) => {
        setTitle((current) => (current || preview.title || '').slice(0, 80));
        setDescription((current) => current || preview.description || '');
        if (preview.due_at) {
          setDueIso((current) => current || preview.due_at || null);
          setDueDate((current) => current || pickerDateFromIso(preview.due_at, timeZone));
        }
        if (preview.client_id) setClientId((current) => current || preview.client_id);
      }).catch(() => undefined);
      queryTasks({
        scope: 'all',
        status: 'all',
        source_type: params.source_type,
        source_id: params.source_id,
      }).then((rows) => {
        setAttached(rows);
        setAttachedReady(true);
      }).catch(() => {
        setAttached([]);
        setAttachedReady(true);
      });
    } else {
      setAttachedReady(true);
    }
  }, [params.source_id, params.source_type]);

  useEffect(() => {
    if (!dueIso) return;
    setDueDate(pickerDateFromIso(dueIso, timeZone));
  }, [dueIso, timeZone]);

  useEffect(() => {
    if (!boardId) {
      setBoard(null);
      return;
    }
    getBoard(boardId).then((next) => {
      setBoard(next);
      setGroupId((current) => current || next.groups[0]?.id || null);
    }).catch(() => setBoard(null));
  }, [boardId]);

  useEffect(() => {
    listPeople(boardId).then(setPeople).catch(() => setPeople([]));
  }, [boardId]);

  useEffect(() => {
    if (step !== 'pick') return;
    const handle = setTimeout(() => {
      queryTasks({
        scope: 'all',
        status: 'open',
        parent_only: '1',
        editable: '1',
        q: search.trim() || undefined,
      }).then(setMatches).catch(() => setMatches([]));
    }, 200);
    return () => clearTimeout(handle);
  }, [step, search]);

  const alreadyOnParent = Boolean(
    parent && params.source_type && params.source_id && (
      (parent.source_type === params.source_type && parent.source_id === Number(params.source_id))
      || (parent.links || []).some((link) => link.item_type === params.source_type && link.item_id === Number(params.source_id))
      || (parent.subtasks || []).some((sub) => sub.source_type === params.source_type && sub.source_id === Number(params.source_id))
    ),
  );

  const openDuePicker = () => {
    const current = dueDate || pickerDateFromIso(new Date(), timeZone);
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
              setDueDate(next);
              setDueIso(dueIsoFromDate(next, timeZone));
            },
          });
        },
      });
      return;
    }
    setShowDuePicker(true);
  };

  const startPlacement = async (task: TaskDetail, nextKind: 'task' | 'subtask' | 'link') => {
    setSaved(task);
    setPlaceKind(nextKind);
    if (nextKind === 'task' && task.board_id) {
      const rows = await listBoardTasks(task.board_id);
      setPlaceItems(rows.filter((row) => (row.group_id ?? null) === (task.group_id ?? null)).map((row) => ({ id: row.id, label: row.title })));
    } else if (nextKind === 'subtask' && task.parent_task_id) {
      const detail = await getTask(task.parent_task_id);
      setParent(detail);
      setPlaceItems((detail.subtasks || []).map((row) => ({ id: row.id, label: row.title })));
    } else {
      const detail = task.links ? task : await getTask(task.id);
      setSaved(detail);
      setPlaceItems((detail.links || []).map((link) => ({ id: link.id, label: link.label || `${link.item_type} #${link.item_id}` })));
    }
    setStep('place');
  };

  const saveTask = async () => {
    if (!title.trim()) return;
    const task = await createTask({
      title: title.trim().slice(0, 80),
      description: description.trim() || undefined,
      due_at: dueDate ? dueIsoFromDate(dueDate, timeZone) : null,
      board_id: boardId || undefined,
      group_id: groupId,
      client_id: clientId,
      assignee_ids: assigneeIds,
      source_type: params.source_type || undefined,
      source_id: params.source_id ? Number(params.source_id) : undefined,
    });
    await startPlacement(task, 'task');
  };

  const attach = async () => {
    if (!parent || !params.source_type || !params.source_id || alreadyOnParent) return;
    if (mode === 'link') {
      await addTaskLink(parent.id, { item_type: params.source_type, item_id: Number(params.source_id) });
      await startPlacement(await getTask(parent.id), 'link');
      return;
    }
    const child = await createTask({
      title: (title || 'Follow up').trim().slice(0, 80),
      description: description.trim() || undefined,
      parent_task_id: parent.id,
      source_type: params.source_type,
      source_id: Number(params.source_id),
    });
    await startPlacement(child, 'subtask');
  };

  const movePlace = (index: number, delta: number) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= placeItems.length) return;
    const next = [...placeItems];
    const [item] = next.splice(index, 1);
    next.splice(nextIndex, 0, item);
    setPlaceItems(next);
  };

  const saveOrder = async () => {
    if (!saved) return;
    const ids = placeItems.map((item) => item.id);
    if (placeKind === 'task' && saved.board_id) await reorderBoardTasks(saved.board_id, saved.group_id ?? null, ids);
    if (placeKind === 'subtask' && saved.parent_task_id) await reorderSubtasks(saved.parent_task_id, ids);
    if (placeKind === 'link') await reorderTaskLinks(saved.id, ids);
    if (placeKind === 'task') setStep('conditions');
    else router.replace(`/tasks/${saved.parent_task_id || saved.id}` as any);
  };

  const saveCondition = async () => {
    if (!saved) return;
    const match = kind === 'manual'
      ? {}
      : matchMode === 'email'
        ? { match_client_id: null, match_email: email.trim() || undefined }
        : matchMode === 'item'
          ? { match_client_id: null, match_item_id: selectedItem?.item_id, match_item_type: selectedItem?.item_type || ITEM_TYPE[kind] }
          : { match_client_id: saved.client_id };
    const task = await addCondition(saved.id, {
      kind,
      label: label.trim() || undefined,
      required,
      completion: kind === 'manual' ? 'manual' : completion,
      ...match,
    });
    setSaved(task);
    setLabel('');
    setEmail('');
    setItemQuery('');
    setSelectedItem(null);
  };

  useEffect(() => {
    if (!saved || matchMode !== 'item' || kind === 'manual') return;
    const handle = setTimeout(() => {
      searchConditionItems({ taskId: saved.id, kind, q: itemQuery })
        .then(setItemResults)
        .catch(() => setItemResults([]));
    }, 200);
    return () => clearTimeout(handle);
  }, [saved, matchMode, kind, itemQuery]);

  const field = { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, color: colors.text, marginBottom: 10 };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12 }}>
        <AppBackButton />
        <AppHeaderTitle>{step === 'conditions' ? 'Conditions' : 'Tasks'}</AppHeaderTitle>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        {hasSource && attachedReady && attached.length > 0 && !continueAnyway && step !== 'place' && step !== 'conditions' ? (
          <View style={{ marginBottom: 12, padding: 10, borderRadius: 8, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.text }}>This item is already on {attached[0].title}.</Text>
            <TouchableOpacity onPress={() => router.push(`/tasks/${attached[0].id}` as any)} style={{ marginTop: 8 }}>
              <Text style={{ color: '#7C3AED', fontWeight: '600' }}>Open task</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setContinueAnyway(true)} style={{ marginTop: 8 }}>
              <Text style={{ color: colors.textSecondary }}>Continue anyway</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {step === 'choice' && attachedReady && (continueAnyway || attached.length === 0) ? (
          <>
            <TouchableOpacity onPress={() => { setMode('create'); setStep('create'); }} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Create a new task</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { setMode('subtask'); setStep('pick'); }} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Add as a subtask of an existing task</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { setMode('link'); setStep('pick'); }} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Link to an existing task</Text>
            </TouchableOpacity>
          </>
        ) : null}
        {step === 'pick' ? (
          <>
            <TextInput value={search} onChangeText={setSearch} placeholder="Search open tasks" placeholderTextColor={colors.textSecondary} style={field} />
            {matches.map((task) => (
              <TouchableOpacity key={task.id} onPress={() => void getTask(task.id).then(setParent)} style={{ paddingVertical: 8 }}>
                <Text style={{ color: parent?.id === task.id ? '#7C3AED' : colors.text }}>{task.title}</Text>
              </TouchableOpacity>
            ))}
            {parent && alreadyOnParent ? (
              <View style={{ marginTop: 8 }}>
                <Text style={{ color: colors.text }}>Already linked.</Text>
                <TouchableOpacity onPress={() => router.push(`/tasks/${parent.id}` as any)}>
                  <Text style={{ color: '#7C3AED', fontWeight: '600' }}>Open task</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            <TouchableOpacity disabled={!parent || alreadyOnParent} onPress={() => void attach()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12, marginTop: 12 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>{mode === 'link' ? 'Link to this task' : 'Add as subtask'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setStep('choice')} style={{ marginTop: 12 }}>
              <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>Back</Text>
            </TouchableOpacity>
          </>
        ) : null}
        {step === 'create' ? (
          <>
            <TextInput value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor={colors.textSecondary} maxLength={80} style={field} />
            <TextInput value={description} onChangeText={setDescription} placeholder="Description" placeholderTextColor={colors.textSecondary} maxLength={4000} style={field} />
            <TouchableOpacity onPress={openDuePicker} style={{ marginBottom: 10 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Due date and time</Text>
              <Text style={{ color: '#7C3AED', marginTop: 4 }}>{dueDate ? formatDueInTimezone(dueIsoFromDate(dueDate, timeZone), timeZone) : 'Set due date and time'}</Text>
            </TouchableOpacity>
            {showDuePicker && Platform.OS === 'ios' ? (
              <DateTimePicker
                value={dueDate || pickerDateFromIso(new Date(), timeZone)}
                mode="datetime"
                onChange={(_e, date) => {
                  setShowDuePicker(false);
                  if (date) {
                    setDueDate(date);
                    setDueIso(dueIsoFromDate(date, timeZone));
                  }
                }}
              />
            ) : null}
            <Text style={{ color: colors.textSecondary, marginBottom: 6 }}>Board</Text>
            {boards.map((item) => (
              <TouchableOpacity key={item.id} onPress={() => setBoardId(item.id)} style={{ paddingVertical: 6 }}>
                <Text style={{ color: boardId === item.id ? '#7C3AED' : colors.text }}>{item.name}</Text>
              </TouchableOpacity>
            ))}
            <Text style={{ color: colors.textSecondary, marginTop: 8, marginBottom: 6 }}>Group</Text>
            {(board?.groups || []).map((group) => (
              <TouchableOpacity key={group.id} onPress={() => setGroupId(group.id)} style={{ paddingVertical: 6 }}>
                <Text style={{ color: groupId === group.id ? '#7C3AED' : colors.text }}>{group.name}</Text>
              </TouchableOpacity>
            ))}
            <Text style={{ color: colors.textSecondary, marginTop: 8, marginBottom: 6 }}>Client</Text>
            <TouchableOpacity onPress={() => setClientId(null)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: clientId == null ? '#7C3AED' : colors.text }}>No client</Text>
            </TouchableOpacity>
            {clients.map((client) => (
              <TouchableOpacity key={client.id} onPress={() => setClientId(client.id)} style={{ paddingVertical: 6 }}>
                <Text style={{ color: clientId === client.id ? '#7C3AED' : colors.text }}>{client.display_name}</Text>
              </TouchableOpacity>
            ))}
            <Text style={{ color: colors.textSecondary, marginTop: 8, marginBottom: 6 }}>Assign to</Text>
            {people.map((person) => {
              const selected = assigneeIds.includes(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  onPress={() => setAssigneeIds((current) => selected ? current.filter((id) => id !== person.id) : [...current, person.id])}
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
            <TouchableOpacity onPress={() => void saveTask()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12, marginTop: 12 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>Save task</Text>
            </TouchableOpacity>
            {hasSource ? (
              <TouchableOpacity onPress={() => setStep('choice')} style={{ marginTop: 12 }}>
                <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>Back</Text>
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}
        {step === 'place' ? (
          <>
            <Text style={{ color: colors.text, marginBottom: 12 }}>Move this item into place.</Text>
            {placeItems.map((item, index) => (
              <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 }}>
                <Text style={{ color: colors.text, flex: 1 }}>{item.label}</Text>
                <TouchableOpacity onPress={() => movePlace(index, -1)}><Text style={{ color: '#7C3AED' }}>Up</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => movePlace(index, 1)}><Text style={{ color: '#7C3AED' }}>Down</Text></TouchableOpacity>
              </View>
            ))}
            <TouchableOpacity onPress={() => void saveOrder()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12, marginTop: 12 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>Save order</Text>
            </TouchableOpacity>
          </>
        ) : null}
        {step === 'conditions' && saved ? (
          <>
            <Text style={{ color: colors.text, marginBottom: 12 }}>{saved.title} is saved. Add conditions, or go back and add them later.</Text>
            {originChipLabel(saved.origin_type || saved.source_type) ? (
              <Text style={{ color: colors.textSecondary, marginBottom: 8 }}>{originChipLabel(saved.origin_type || saved.source_type)}</Text>
            ) : null}
            {(saved.conditions || []).map((condition) => (
              <Text key={condition.id} style={{ color: colors.text, marginBottom: 6 }}>{condition.label || condition.kind} · {condition.required ? 'Required' : 'Optional'} · {condition.state}</Text>
            ))}
            {KINDS.map(([value, text]) => (
              <TouchableOpacity key={value} onPress={() => setKind(value)} style={{ paddingVertical: 6 }}>
                <Text style={{ color: kind === value ? '#7C3AED' : colors.text }}>{text}</Text>
              </TouchableOpacity>
            ))}
            <TextInput value={label} onChangeText={setLabel} placeholder={kind === 'manual' ? 'Call Jessy' : 'Label'} placeholderTextColor={colors.textSecondary} style={field} />
            {kind !== 'manual' && (
              <>
                {(['client', 'email', 'item'] as const).map((item) => (
                  <TouchableOpacity key={item} onPress={() => setMatchMode(item)} style={{ paddingVertical: 4 }}>
                    <Text style={{ color: matchMode === item ? '#7C3AED' : colors.text }}>
                      {item === 'client' ? 'Task client' : item === 'email' ? 'Email address' : 'Specific item'}
                    </Text>
                  </TouchableOpacity>
                ))}
                {matchMode === 'email' && (
                  <TextInput value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={colors.textSecondary} style={field} />
                )}
                {matchMode === 'item' && (
                  <>
                    {selectedItem ? (
                      <TouchableOpacity onPress={() => setSelectedItem(null)} style={{ marginBottom: 10 }}>
                        <Text style={{ color: colors.text }}>{selectedItem.label}</Text>
                        <Text style={{ color: '#7C3AED' }}>Change</Text>
                      </TouchableOpacity>
                    ) : (
                      <>
                        <TextInput value={itemQuery} onChangeText={setItemQuery} placeholder="Search by title or name" placeholderTextColor={colors.textSecondary} style={field} />
                        {itemResults.map((item) => (
                          <TouchableOpacity key={`${item.item_type}-${item.item_id}`} onPress={() => setSelectedItem(item)} style={{ paddingVertical: 6 }}>
                            <Text style={{ color: colors.text }}>{item.label}</Text>
                            {item.subtitle ? <Text style={{ color: colors.textSecondary }}>{item.subtitle}</Text> : null}
                          </TouchableOpacity>
                        ))}
                      </>
                    )}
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
            <TouchableOpacity onPress={() => void saveCondition()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12, marginBottom: 10 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>Save and continue</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.replace(`/tasks/${saved.id}` as any)}>
              <Text style={{ color: '#7C3AED', textAlign: 'center' }}>Done</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
