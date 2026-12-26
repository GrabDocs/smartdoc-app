import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../../components/AppHeaderIcon';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import TaskCalendar from '../../../components/tasks/TaskCalendar';
import TaskRow, { PriorityFlag } from '../../../components/tasks/TaskRow';
import { Card, EmptyState, Notice, Segmented, SheetOption, TASK_ACCENT, TaskSheet, useTaskPalette } from '../../../components/tasks/taskUi';
import UserAvatar from '../../../components/UserAvatar';
import {
  getBoard,
  listBoardTasks,
  loadPreferredTaskTimezone,
  preferredTaskTimezone,
  taskIsDone,
  updateTask,
  type Task,
  type TaskBoard,
} from '../../../services/tasksApi';
import { shortDueLabel } from '../../../utils/taskSchedule';

const VIEWS = [
  { key: 'list', label: 'List' },
  { key: 'kanban', label: 'Kanban' },
  { key: 'calendar', label: 'Calendar' },
] as const;

type ViewMode = (typeof VIEWS)[number]['key'];

const COLUMN_GAP = 12;

function taskStatusId(task: Task): number | null {
  return task.status_id ?? task.status?.id ?? null;
}

export default function TaskBoardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const palette = useTaskPalette();
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [view, setView] = useState<ViewMode>('list');
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyTasks, setBusyTasks] = useState<number[]>([]);
  const [movingId, setMovingId] = useState<number | null>(null);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [detail, rows] = await Promise.all([getBoard(Number(id)), listBoardTasks(Number(id))]);
      setBoard(detail);
      setTasks(rows);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useFocusEffect(useCallback(() => { void loadPreferredTaskTimezone().then(setTimeZone); }, []));

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const groups = useMemo(() => {
    if (!board) return [];
    const known = new Set(board.groups.map((group) => group.id));
    const sections = board.groups.map((group) => ({
      key: String(group.id),
      label: group.name,
      color: group.color,
      items: tasks.filter((task) => task.group_id === group.id),
    }));
    const ungrouped = tasks.filter((task) => !task.group_id || !known.has(task.group_id));
    if (ungrouped.length) sections.push({ key: 'none', label: 'No group', color: palette.muted, items: ungrouped });
    return sections;
  }, [board, tasks, palette.muted]);

  const columns = useMemo(() => {
    if (!board) return [];
    const known = new Set(board.statuses.map((status) => status.id));
    const rows = board.statuses.map((status) => ({
      key: String(status.id),
      label: status.label,
      color: status.color,
      items: tasks.filter((task) => taskStatusId(task) === status.id),
    }));
    const unsorted = tasks.filter((task) => {
      const statusId = taskStatusId(task);
      return statusId == null || !known.has(statusId);
    });
    if (unsorted.length) rows.unshift({ key: 'none', label: 'No status', color: palette.muted, items: unsorted });
    return rows;
  }, [board, tasks, palette.muted]);

  const canEdit = board?.can_edit ?? false;
  const moving = tasks.find((task) => task.id === movingId) || null;
  const openTask = (taskId: number) => router.push(`/tasks/${taskId}` as any);
  const openCreate = () => router.push(`/tasks/create?board=${id}` as any);

  const saveTask = async (task: Task, body: Record<string, unknown>) => {
    setBusyTasks((ids) => [...ids, task.id]);
    try {
      const saved = await updateTask(task.id, body);
      setTasks((rows) => rows.map((row) => (row.id === saved.id ? saved : row)));
    } catch (err: any) {
      if (!body.override && err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Complete anyway', onPress: () => void saveTask(task, { ...body, override: true }) },
        ]);
      } else {
        Alert.alert('Task not updated', err?.response?.data?.error || 'Check your connection and try again.');
      }
    } finally {
      setBusyTasks((ids) => ids.filter((taskId) => taskId !== task.id));
    }
  };

  const moveTo = (statusId: number) => {
    setMovingId(null);
    if (moving && taskStatusId(moving) !== statusId) void saveTask(moving, { status_id: statusId });
  };

  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[TASK_ACCENT]} />
  );
  const bottomPad = insets.bottom + 24;

  const renderTasks = (items: Task[]) => (
    <Card palette={palette}>
      {items.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          first={index === 0}
          busy={busyTasks.includes(task.id)}
          readOnly={!canEdit}
          hideBoard
          timeZone={timeZone}
          palette={palette}
          onOpen={() => openTask(task.id)}
          onToggle={() => void saveTask(task, { completed: !taskIsDone(task) })}
          onStatusPress={() => setMovingId(task.id)}
        />
      ))}
    </Card>
  );

  const renderList = () => groups.map((group) => (
    <View key={group.key} style={styles.section}>
      <View style={styles.groupHeader}>
        <View style={[styles.dot, { backgroundColor: group.color }]} />
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.groupTitle, { color: palette.text }]}>{group.label}</Text>
        <Text style={[styles.count, { color: palette.muted }]}>{group.items.length}</Text>
      </View>
      {group.items.length > 0 ? renderTasks(group.items) : (
        <Text style={[styles.groupEmpty, { color: palette.muted }]}>No tasks in this group.</Text>
      )}
    </View>
  ));

  const renderCard = (task: Task) => {
    const done = taskIsDone(task);
    const busy = busyTasks.includes(task.id);
    const due = shortDueLabel(task.due_at, timeZone);
    return (
      <View key={task.id} style={[styles.kanbanCard, { backgroundColor: palette.card, borderColor: palette.border }, busy && styles.busy]}>
        <TouchableOpacity
          onPress={() => openTask(task.id)}
          onLongPress={canEdit && !busy ? () => setMovingId(task.id) : undefined}
          accessibilityRole="button"
          accessibilityLabel={task.title}
          style={styles.kanbanBody}
        >
          <Text numberOfLines={3} style={[styles.kanbanTitle, { color: done ? palette.muted : palette.text }]}>{task.title}</Text>
          {task.client?.display_name ? (
            <Text numberOfLines={1} style={[styles.meta, { color: palette.muted }]}>{task.client.display_name}</Text>
          ) : null}
          {due ? <Text style={[styles.meta, { color: task.is_overdue ? palette.danger : palette.muted }]}>{due}</Text> : null}
          {task.waiting_on_client ? <Text style={[styles.meta, { color: palette.warning }]}>Waiting on client</Text> : null}
        </TouchableOpacity>
        <View style={styles.kanbanFooter}>
          <View style={styles.avatars}>
            {(task.assignees || []).slice(0, 3).map((person, index) => (
              <UserAvatar key={person.id} person={person} size={24} style={index > 0 && styles.avatarOverlap} />
            ))}
          </View>
          <PriorityFlag priority={task.priority} palette={palette} />
          {canEdit ? (
            <TouchableOpacity
              onPress={() => setMovingId(task.id)}
              disabled={busy}
              style={styles.moveButton}
              accessibilityRole="button"
              accessibilityLabel={`Move ${task.title}`}
            >
              {busy ? <ActivityIndicator size="small" color={palette.accent} /> : (
                <>
                  <Text style={[styles.moveText, { color: palette.accent }]}>Move</Text>
                  <Ionicons name="chevron-forward" size={14} color={palette.accent} />
                </>
              )}
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  };

  const columnWidth = Math.min(300, Math.round(width * 0.8));

  const renderKanban = () => (
    <ScrollView
      horizontal
      style={styles.flex}
      showsHorizontalScrollIndicator={false}
      snapToInterval={columnWidth + COLUMN_GAP}
      decelerationRate="fast"
      contentContainerStyle={[styles.columns, { paddingBottom: insets.bottom + 12 }]}
    >
      {columns.map((column) => (
        <View key={column.key} style={[styles.column, { width: columnWidth, backgroundColor: palette.track }]}>
          <View style={styles.columnHeader}>
            <View style={[styles.dot, { backgroundColor: column.color }]} />
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.columnTitle, { color: palette.text }]}>{column.label}</Text>
            <Text style={[styles.count, { color: palette.muted }]}>{column.items.length}</Text>
          </View>
          <ScrollView nestedScrollEnabled style={styles.flex} refreshControl={refreshControl} contentContainerStyle={styles.columnContent}>
            {column.items.length > 0 ? column.items.map(renderCard) : (
              <Text style={[styles.columnEmpty, { color: palette.muted }]}>No tasks</Text>
            )}
          </ScrollView>
        </View>
      ))}
    </ScrollView>
  );

  const renderContent = () => {
    if (!board) {
      return loadFailed ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Board didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => { setLoadFailed(false); void load(); }}
          palette={palette}
        />
      ) : <ActivityIndicator style={styles.loading} color={palette.accent} />;
    }
    if (view === 'kanban') return renderKanban();
    return (
      <ScrollView style={styles.flex} refreshControl={refreshControl} contentContainerStyle={[styles.content, { paddingBottom: bottomPad }]}>
        {view === 'calendar' ? (
          <TaskCalendar tasks={tasks} timeZone={timeZone} palette={palette} renderTasks={renderTasks} />
        ) : tasks.length > 0 ? renderList() : (
          <EmptyState
            icon="albums-outline"
            title="No tasks on this board"
            body={canEdit ? 'Add the first task to get started.' : 'Tasks added to this board will show up here.'}
            actionLabel={canEdit ? 'New task' : undefined}
            onAction={canEdit ? openCreate : undefined}
            palette={palette}
          />
        )}
      </ScrollView>
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>{board?.name || 'Board'}</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          {canEdit ? (
            <TouchableOpacity onPress={openCreate} style={appHeaderButtonStyle} accessibilityRole="button" accessibilityLabel="New task">
              <AppHeaderIcon name="add-circle" color={palette.accent} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
      {board ? (
        <View style={styles.views}>
          <Segmented options={VIEWS} value={view} onChange={setView} palette={palette} />
        </View>
      ) : null}
      {board && loadFailed ? (
        <View style={styles.notice}>
          <Notice text="Couldn't refresh this board." actionLabel="Try again" onAction={() => void refresh()} palette={palette} />
        </View>
      ) : null}
      {renderContent()}

      <TaskSheet visible={moving !== null} title="Move to" onClose={() => setMovingId(null)} palette={palette}>
        {moving ? <Text numberOfLines={2} style={[styles.movingTitle, { color: palette.muted }]}>{moving.title}</Text> : null}
        {(board?.statuses || []).map((status) => (
          <SheetOption
            key={status.id}
            label={status.label}
            selected={moving ? taskStatusId(moving) === status.id : false}
            leading={<View style={[styles.dot, { backgroundColor: status.color }]} />}
            onPress={() => moveTo(status.id)}
            palette={palette}
          />
        ))}
      </TaskSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  views: { paddingHorizontal: 16, paddingBottom: 4 },
  notice: { paddingHorizontal: 16, paddingTop: 12 },
  content: { paddingHorizontal: 16, paddingTop: 16 },
  loading: { marginTop: 48 },
  section: { marginBottom: 24 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  count: { fontSize: 14, fontWeight: '500' },

  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  groupTitle: { flexShrink: 1, fontSize: 16, fontWeight: '700' },
  groupEmpty: { fontSize: 14, paddingHorizontal: 4 },

  columns: { paddingHorizontal: 16, paddingTop: 12, gap: COLUMN_GAP },
  column: { borderRadius: 12, overflow: 'hidden' },
  columnHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  columnTitle: { flex: 1, fontSize: 15, fontWeight: '700' },
  columnContent: { paddingHorizontal: 8, paddingBottom: 8, gap: 8 },
  columnEmpty: { fontSize: 14, textAlign: 'center', paddingVertical: 24 },

  kanbanCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
  busy: { opacity: 0.6 },
  kanbanBody: { paddingHorizontal: 12, paddingTop: 12 },
  kanbanTitle: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  kanbanFooter: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingLeft: 12 },
  avatars: { flexDirection: 'row' },
  avatarOverlap: { marginLeft: -6 },
  moveButton: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, marginLeft: 'auto', paddingHorizontal: 12 },
  moveText: { fontSize: 13, fontWeight: '600' },
  movingTitle: { fontSize: 14, lineHeight: 19, marginBottom: 4 },
});
