import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  chooseConditionClient,
  confirmCondition,
  createBoard,
  getTaskQueues,
  listBoards,
  formatDueInTimezone,
  loadPreferredTaskTimezone,
  localDayKeyFromIso,
  originChipLabel,
  preferredTaskTimezone,
  queryTasks,
  taskIsDone,
  updateTask,
  type Task,
  type TaskBoardSummary,
  type TaskCondition,
} from '../../services/tasksApi';

type Bucket = { key: string; label: string; items: Task[] };

function monthCells(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    return day;
  });
}

function bucketize(tasks: Task[]): Bucket[] {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startTomorrow = new Date(startToday);
  startTomorrow.setDate(startToday.getDate() + 1);
  const endWeek = new Date(startToday);
  endWeek.setDate(startToday.getDate() + (7 - startToday.getDay()));
  const endNextWeek = new Date(endWeek);
  endNextWeek.setDate(endWeek.getDate() + 7);
  const buckets: Bucket[] = [
    { key: 'overdue', label: 'Overdue', items: [] },
    { key: 'today', label: 'Today', items: [] },
    { key: 'week', label: 'This week', items: [] },
    { key: 'next', label: 'Next week', items: [] },
    { key: 'later', label: 'Later', items: [] },
    { key: 'none', label: 'No date', items: [] },
  ];
  const at = (key: string) => buckets.find((bucket) => bucket.key === key)!.items;
  for (const task of tasks) {
    if (!task.due_at) at('none').push(task);
    else {
      const due = new Date(task.due_at);
      if (due < startToday && !taskIsDone(task)) at('overdue').push(task);
      else if (due < startTomorrow) at('today').push(task);
      else if (due < endWeek) at('week').push(task);
      else if (due < endNextWeek) at('next').push(task);
      else at('later').push(task);
    }
  }
  return buckets.filter((bucket) => bucket.items.length > 0);
}

export default function TasksScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [clientChoice, setClientChoice] = useState<TaskCondition[]>([]);
  const [confirmQueue, setConfirmQueue] = useState<TaskCondition[]>([]);
  const [loading, setLoading] = useState(true);
  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [workView, setWorkView] = useState<'list' | 'calendar'>('list');
  const [month, setMonth] = useState(() => new Date());
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [boardRows, queues, mine] = await Promise.all([
        listBoards(),
        getTaskQueues(),
        queryTasks({ scope: 'mine', status: 'open' }),
      ]);
      setBoards(boardRows);
      setClientChoice(queues.client_choice || []);
      setConfirmQueue(queues.confirm || []);
      setTasks(mine);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useFocusEffect(useCallback(() => { void loadPreferredTaskTimezone().then(setTimeZone); }, []));

  const buckets = useMemo(() => bucketize(tasks), [tasks]);

  const complete = async (task: Task) => {
    try {
      await updateTask(task.id, { completed: !taskIsDone(task) });
      await load();
    } catch (err: any) {
      if (err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Override', onPress: () => void updateTask(task.id, { completed: true, override: true }).then(load) },
        ]);
      }
    }
  };

  const saveBoard = async () => {
    const name = newBoardName.trim();
    if (!name) return;
    setCreatingBoard(true);
    try {
      const board = await createBoard({ name });
      setNewBoardName('');
      router.push(`/tasks/board/${board.id}` as any);
    } finally {
      setCreatingBoard(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 }}>
        <AppBackButton />
        <AppHeaderTitle>Tasks</AppHeaderTitle>
        <TouchableOpacity onPress={() => router.push('/tasks/create' as any)} style={{ marginLeft: 'auto' }}>
          <Text style={{ color: '#7C3AED', fontWeight: '600' }}>New</Text>
        </TouchableOpacity>
      </View>
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />} contentContainerStyle={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>My Work</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <TouchableOpacity onPress={() => setWorkView('list')}>
              <Text style={{ color: workView === 'list' ? '#7C3AED' : colors.text, fontWeight: workView === 'list' ? '700' : '400' }}>List</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setWorkView('calendar')}>
              <Text style={{ color: workView === 'calendar' ? '#7C3AED' : colors.text, fontWeight: workView === 'calendar' ? '700' : '400' }}>Calendar</Text>
            </TouchableOpacity>
          </View>
        </View>
        {loading && tasks.length === 0 ? <ActivityIndicator /> : null}
        {workView === 'calendar' ? (
          <View style={{ marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <TouchableOpacity onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
                <Text style={{ color: '#7C3AED' }}>Prev</Text>
              </TouchableOpacity>
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
              </Text>
              <TouchableOpacity onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
                <Text style={{ color: '#7C3AED' }}>Next</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {monthCells(month).map((day) => {
                const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
                const dayTasks = tasks.filter((task) => task.due_at && localDayKeyFromIso(task.due_at, timeZone) === key);
                const inMonth = day.getMonth() === month.getMonth();
                return (
                  <View key={key} style={{ width: '14.28%', minHeight: 64, padding: 2, opacity: inMonth ? 1 : 0.4 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{day.getDate()}</Text>
                    {dayTasks.slice(0, 2).map((task) => (
                      <TouchableOpacity key={task.id} onPress={() => router.push(`/tasks/${task.id}` as any)}>
                        <Text numberOfLines={1} style={{ color: colors.text, fontSize: 10 }}>{task.title}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                );
              })}
            </View>
          </View>
        ) : buckets.map((bucket) => (
          <View key={bucket.key} style={{ marginBottom: 16 }}>
            <Text style={{ color: colors.textSecondary, fontWeight: '600', marginBottom: 6 }}>{bucket.label}</Text>
            {bucket.items.map((task) => (
              <TouchableOpacity key={task.id} onPress={() => router.push(`/tasks/${task.id}` as any)} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                <Text style={{ color: task.is_overdue ? '#DC2626' : colors.text, fontWeight: '600' }}>{task.title}</Text>
                <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                  {task.board?.name || 'Board'}{task.due_at ? ` · ${formatDueInTimezone(task.due_at, timeZone)}` : ''}
                  {originChipLabel(task.origin_type || task.source_type) ? ` · ${originChipLabel(task.origin_type || task.source_type)}` : ''}
                </Text>
                <TouchableOpacity onPress={() => void complete(task)} style={{ marginTop: 6 }}>
                  <Text style={{ color: '#7C3AED' }}>{taskIsDone(task) ? 'Reopen' : 'Complete'}</Text>
                </TouchableOpacity>
              </TouchableOpacity>
            ))}
          </View>
        ))}
        {!loading && tasks.length === 0 ? <Text style={{ color: colors.textSecondary, marginBottom: 16 }}>No open tasks assigned to you.</Text> : null}

        <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8, marginBottom: 8 }}>Boards</Text>
        {boards.map((board) => (
          <TouchableOpacity key={board.id} onPress={() => router.push(`/tasks/board/${board.id}` as any)} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{board.name}</Text>
            <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
              {board.open_count ?? 0} open{(board.overdue_count || 0) > 0 ? ` · ${board.overdue_count} overdue` : ''}
            </Text>
          </TouchableOpacity>
        ))}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <TextInput
            value={newBoardName}
            onChangeText={setNewBoardName}
            placeholder="New board"
            placeholderTextColor={colors.textSecondary}
            style={{ flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, color: colors.text }}
          />
          <TouchableOpacity disabled={creatingBoard} onPress={() => void saveBoard()}>
            <Text style={{ color: '#7C3AED', fontWeight: '600' }}>Create</Text>
          </TouchableOpacity>
        </View>

        {clientChoice.map((item) => (
          <View key={`c-${item.id}`} style={{ paddingVertical: 8 }}>
            <TouchableOpacity onPress={() => router.push(`/tasks/${item.task_id}` as any)}>
              <Text style={{ color: colors.text }}>Choose client: {item.task_title || item.kind}</Text>
            </TouchableOpacity>
            {(item.candidate_clients || []).map((client) => (
              <TouchableOpacity key={client.id} onPress={() => void chooseConditionClient(item.id, { client_id: client.id }).then(load)}>
                <Text style={{ color: '#7C3AED' }}>{client.display_name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ))}
        {confirmQueue.map((item) => (
          <View key={`q-${item.id}`} style={{ flexDirection: 'row', paddingVertical: 8, gap: 8 }}>
            <TouchableOpacity style={{ flex: 1 }} onPress={() => router.push(`/tasks/${item.task_id}` as any)}>
              <Text style={{ color: colors.text }}>Confirm: {item.task_title || item.label || item.kind}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => void confirmCondition(item.id, true).then(load)}>
              <Text style={{ color: '#7C3AED', fontWeight: '600' }}>Confirm</Text>
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
