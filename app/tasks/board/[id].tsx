import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { formatDueInTimezone, getBoard, listBoardTasks, loadPreferredTaskTimezone, localDayKeyFromIso, originChipLabel, preferredTaskTimezone, taskIsDone, updateTask, type Task, type TaskBoard } from '../../../services/tasksApi';

type ViewMode = 'table' | 'kanban' | 'calendar';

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

export default function TaskBoardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [view, setView] = useState<ViewMode>('table');
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(() => new Date());
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [detail, rows] = await Promise.all([getBoard(Number(id)), listBoardTasks(Number(id))]);
      setBoard(detail);
      setTasks(rows);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useFocusEffect(useCallback(() => { void loadPreferredTaskTimezone().then(setTimeZone); }, []));

  const groups = useMemo(() => {
    if (!board) return [];
    const known = new Set(board.groups.map((group) => group.id));
    const sections = board.groups.map((group) => ({
      key: String(group.id),
      label: group.name,
      items: tasks.filter((task) => task.group_id === group.id),
    }));
    const ungrouped = tasks.filter((task) => !task.group_id || !known.has(task.group_id));
    if (ungrouped.length) sections.push({ key: 'none', label: 'No group', items: ungrouped });
    return sections;
  }, [board, tasks]);

  const moveStatus = async (task: Task, statusId: number) => {
    await updateTask(task.id, { status_id: statusId });
    setDraggingId(null);
    await load();
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 }}>
        <AppBackButton />
        <AppHeaderTitle>{board?.name || 'Board'}</AppHeaderTitle>
        <TouchableOpacity onPress={() => router.push(`/tasks/create?board=${id}` as any)} style={{ marginLeft: 'auto' }}>
          <Text style={{ color: '#7C3AED', fontWeight: '600' }}>New</Text>
        </TouchableOpacity>
      </View>
      <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 16, paddingBottom: 8 }}>
        {(['table', 'kanban', 'calendar'] as const).map((mode) => (
          <TouchableOpacity key={mode} onPress={() => setView(mode)}>
            <Text style={{ color: view === mode ? '#7C3AED' : colors.text, fontWeight: view === mode ? '700' : '400' }}>
              {mode === 'table' ? 'Table' : mode === 'kanban' ? 'Kanban' : 'Calendar'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {loading && !board ? <ActivityIndicator style={{ marginTop: 24 }} /> : null}
      {view === 'table' ? (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          {groups.map((group) => (
            <View key={group.key} style={{ marginBottom: 18 }}>
              <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 6 }}>{group.label}</Text>
              {group.items.map((task) => (
                <TouchableOpacity key={task.id} onPress={() => router.push(`/tasks/${task.id}` as any)} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                  <Text style={{ color: taskIsDone(task) ? colors.textSecondary : colors.text, fontWeight: '600' }}>{task.title}</Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                    {task.status?.label || 'No status'}
                    {task.due_at ? ` · ${formatDueInTimezone(task.due_at, timeZone)}` : ''}
                    {task.client?.display_name ? ` · ${task.client.display_name}` : ''}
                    {originChipLabel(task.origin_type || task.source_type) ? ` · ${originChipLabel(task.origin_type || task.source_type)}` : ''}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : null}
      {view === 'kanban' ? (
        <ScrollView horizontal contentContainerStyle={{ padding: 16, gap: 12 }}>
          {(board?.statuses || []).map((status) => (
            <TouchableOpacity
              key={status.id}
              activeOpacity={1}
              onPress={() => {
                const task = tasks.find((row) => row.id === draggingId);
                if (task) void moveStatus(task, status.id);
              }}
              style={{ width: 240, backgroundColor: draggingId ? '#EDE9FE' : colors.card, borderRadius: 10, padding: 10 }}
            >
              <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 8 }}>
                {status.label}{draggingId ? ' · drop here' : ''}
              </Text>
              {tasks.filter((task) => task.status_id === status.id || task.status?.id === status.id).map((task) => (
                <View key={task.id} style={{ marginBottom: 10, padding: 8, borderWidth: 1, borderColor: draggingId === task.id ? '#7C3AED' : colors.border, borderRadius: 8 }}>
                  <TouchableOpacity
                    onPress={() => {
                      if (draggingId) {
                        setDraggingId(null);
                        return;
                      }
                      router.push(`/tasks/${task.id}` as any);
                    }}
                    onLongPress={() => setDraggingId(task.id)}
                  >
                    <Text style={{ color: colors.text, fontWeight: '600' }}>{task.title}</Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 4 }}>Hold, then tap a column to move</Text>
                  </TouchableOpacity>
                  <ScrollView horizontal style={{ marginTop: 6 }}>
                    {(board?.statuses || []).filter((next) => next.id !== status.id).map((next) => (
                      <TouchableOpacity key={next.id} onPress={() => void moveStatus(task, next.id)} style={{ marginRight: 8 }}>
                        <Text style={{ color: '#7C3AED', fontSize: 12 }}>{next.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              ))}
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}
      {view === 'calendar' ? (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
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
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}
