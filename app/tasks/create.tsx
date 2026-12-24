import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { useThemeColors } from '../../hooks/useThemeColors';
import { listClients, type Client } from '../../services/clientsApi';
import { addCondition, createTask, getSourcePreview, listBoards, listPeople, type TaskBoardSummary, type TaskDetail, type TaskPerson } from '../../services/tasksApi';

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
  const [title, setTitle] = useState(params.title || '');
  const [description, setDescription] = useState(params.description || '');
  const [due, setDue] = useState(params.due_at ? String(params.due_at).slice(0, 10) : '');
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [boardId, setBoardId] = useState<number | null>(params.board ? Number(params.board) : null);
  const [clientId, setClientId] = useState<number | null>(params.client_id ? Number(params.client_id) : null);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [saved, setSaved] = useState<TaskDetail | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('manual');
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [itemId, setItemId] = useState('');
  const [matchMode, setMatchMode] = useState<'client' | 'email' | 'item'>('client');
  const [required, setRequired] = useState(true);
  const [completion, setCompletion] = useState<'auto' | 'confirm' | 'manual'>('confirm');

  useEffect(() => {
    listBoards().then((rows) => {
      const editable = rows.filter((board) => board.role === 'admin' || board.role === 'editor');
      setBoards(editable);
      setBoardId((current) => current || editable.find((board) => board.is_personal_default)?.id || editable[0]?.id || null);
    }).catch(() => setBoards([]));
    listClients({ status: 'active', limit: 100 }).then((res) => setClients(res.clients || [])).catch(() => setClients([]));
    if (params.source_type && params.source_id) {
      getSourcePreview(params.source_type, Number(params.source_id)).then((preview) => {
        setTitle((current) => current || preview.title || '');
        setDescription((current) => current || preview.description || '');
        if (preview.due_at) setDue((current) => current || preview.due_at!.slice(0, 10));
        if (preview.client_id) setClientId((current) => current || preview.client_id);
      }).catch(() => undefined);
    }
  }, [params.source_id, params.source_type]);

  useEffect(() => {
    listPeople(boardId).then(setPeople).catch(() => setPeople([]));
  }, [boardId]);

  const saveTask = async () => {
    if (!title.trim()) return;
    const task = await createTask({
      title: title.trim(),
      description: description.trim() || undefined,
      due_at: due ? new Date(`${due}T17:00:00`).toISOString() : null,
      board_id: boardId || undefined,
      client_id: clientId,
      assignee_ids: assigneeIds,
      source_type: params.source_type || undefined,
      source_id: params.source_id ? Number(params.source_id) : undefined,
    });
    setSaved(task);
  };

  const saveCondition = async () => {
    if (!saved) return;
    const match = kind === 'manual'
      ? {}
      : matchMode === 'email'
        ? { match_client_id: null, match_email: email.trim() || undefined }
        : matchMode === 'item'
          ? { match_client_id: null, match_item_id: itemId ? Number(itemId) : undefined, match_item_type: ITEM_TYPE[kind] }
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
    setItemId('');
  };

  const field = { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, color: colors.text, marginBottom: 10 };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12 }}>
        <AppBackButton />
        <AppHeaderTitle>{saved ? 'Conditions' : 'New task'}</AppHeaderTitle>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        {!saved ? (
          <>
            <TextInput value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor={colors.textSecondary} style={field} />
            <TextInput value={description} onChangeText={setDescription} placeholder="Description" placeholderTextColor={colors.textSecondary} style={field} />
            <TextInput value={due} onChangeText={setDue} placeholder="Due date YYYY-MM-DD" placeholderTextColor={colors.textSecondary} style={field} />
            <Text style={{ color: colors.textSecondary, marginBottom: 6 }}>Board</Text>
            {boards.map((board) => (
              <TouchableOpacity key={board.id} onPress={() => setBoardId(board.id)} style={{ paddingVertical: 6 }}>
                <Text style={{ color: boardId === board.id ? '#7C3AED' : colors.text }}>{board.name}</Text>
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
                  style={{ paddingVertical: 6 }}
                >
                  <Text style={{ color: selected ? '#7C3AED' : colors.text }}>{person.name}</Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity onPress={() => void saveTask()} style={{ backgroundColor: '#7C3AED', borderRadius: 8, padding: 12, marginTop: 12 }}>
              <Text style={{ color: '#fff', textAlign: 'center', fontWeight: '600' }}>Save task</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={{ color: colors.text, marginBottom: 12 }}>{saved.title} is saved. Add conditions, or go back and add them later.</Text>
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
                {(['client', 'email', 'item'] as const).map((mode) => (
                  <TouchableOpacity key={mode} onPress={() => setMatchMode(mode)} style={{ paddingVertical: 4 }}>
                    <Text style={{ color: matchMode === mode ? '#7C3AED' : colors.text }}>
                      {mode === 'client' ? 'Task client' : mode === 'email' ? 'Email address' : 'Specific item'}
                    </Text>
                  </TouchableOpacity>
                ))}
                {matchMode === 'email' && (
                  <TextInput value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={colors.textSecondary} style={field} />
                )}
                {matchMode === 'item' && (
                  <TextInput value={itemId} onChangeText={setItemId} placeholder="Item id" placeholderTextColor={colors.textSecondary} style={field} />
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
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
