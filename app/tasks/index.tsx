import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  chooseConditionClient,
  confirmCondition,
  createBoard,
  getTaskQueues,
  listBoards,
  loadPreferredTaskTimezone,
  localDayKeyFromIso,
  originChipLabel,
  pickerDateFromIso,
  preferredTaskTimezone,
  queryTasks,
  taskIsDone,
  updateTask,
  type Task,
  type TaskBoardSummary,
  type TaskCondition,
} from '../../services/tasksApi';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import { bucketTasks, dayKey, monthGrid, shortDueLabel } from '../../utils/taskSchedule';

type Tab = 'list' | 'calendar' | 'boards';

const TABS: { key: Tab; label: string }[] = [
  { key: 'list', label: 'My work' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'boards', label: 'Boards' },
];

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const ACCENT = '#7C3AED';

function usePalette() {
  const colors = useThemeColors();
  return useMemo(
    () => ({
      text: colors.text,
      muted: colors.textSecondary,
      border: colors.border,
      card: colors.card,
      screen: colors.isDark ? colors.background : colors.surface,
      track: colors.isDark ? colors.surface : '#ECEDF0',
      segment: colors.isDark ? '#48484A' : '#FFFFFF',
      // Lighter tints in dark mode keep small text readable.
      accent: colors.isDark ? '#A78BFA' : ACCENT,
      danger: colors.isDark ? '#F87171' : '#DC2626',
      warning: colors.isDark ? '#FBBF24' : '#B45309',
    }),
    [colors],
  );
}

type Palette = ReturnType<typeof usePalette>;

function SectionHeader({ label, count, color, palette }: { label: string; count?: number; color?: string; palette: Palette }) {
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: color ?? palette.text }]}>{label}</Text>
      {count != null ? <Text style={[styles.sectionCount, { color: palette.muted }]}>{count}</Text> : null}
    </View>
  );
}

function Card({ children, palette }: { children: React.ReactNode; palette: Palette }) {
  return <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>{children}</View>;
}

function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  palette,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  palette: Palette;
}) {
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={36} color={palette.muted} />
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptyBody, { color: palette.muted }]}>{body}</Text>
      {actionLabel && onAction ? (
        <TouchableOpacity onPress={onAction} accessibilityRole="button" style={styles.primaryButton}>
          <Text style={styles.primaryButtonText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function TaskRow({
  task,
  first,
  busy,
  timeZone,
  palette,
  onOpen,
  onToggle,
}: {
  task: Task;
  first: boolean;
  busy: boolean;
  timeZone: string;
  palette: Palette;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const done = taskIsDone(task);
  const due = shortDueLabel(task.due_at, timeZone);
  const context = [task.client?.display_name, task.board?.name, originChipLabel(task.origin_type || task.source_type)]
    .filter(Boolean)
    .join(' · ');
  const urgent = task.priority === 'urgent';
  const flagged = urgent || task.priority === 'high';

  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}>
      <TouchableOpacity
        onPress={onToggle}
        disabled={busy}
        style={styles.check}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done, busy }}
        accessibilityLabel={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
      >
        {busy ? (
          <ActivityIndicator size="small" color={palette.accent} />
        ) : (
          <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={done ? palette.accent : palette.muted} />
        )}
      </TouchableOpacity>
      <TouchableOpacity onPress={onOpen} style={styles.rowBody} accessibilityRole="button">
        <View style={styles.titleLine}>
          <Text
            numberOfLines={2}
            style={[styles.rowTitle, { color: done ? palette.muted : palette.text }, done && styles.struck]}
          >
            {task.title}
          </Text>
          {flagged ? (
            <View style={styles.priority}>
              <Ionicons name="flag" size={12} color={urgent ? palette.danger : palette.warning} />
              <Text style={[styles.priorityText, { color: urgent ? palette.danger : palette.warning }]}>
                {urgent ? 'Urgent' : 'High'}
              </Text>
            </View>
          ) : null}
        </View>
        {due ? (
          <Text style={[styles.meta, { color: task.is_overdue ? palette.danger : palette.muted }]}>{due}</Text>
        ) : null}
        {context ? <Text numberOfLines={1} style={[styles.meta, { color: palette.muted }]}>{context}</Text> : null}
        {task.waiting_on_client ? (
          <Text style={[styles.meta, { color: palette.warning }]}>Waiting on client</Text>
        ) : null}
      </TouchableOpacity>
    </View>
  );
}

export default function TasksScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const [tab, setTab] = useState<Tab>('list');
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [clientChoice, setClientChoice] = useState<TaskCondition[]>([]);
  const [confirmQueue, setConfirmQueue] = useState<TaskCondition[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyTasks, setBusyTasks] = useState<number[]>([]);
  const [busyReview, setBusyReview] = useState<number | null>(null);
  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());
  const [month, setMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);

  const load = useCallback(async () => {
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
      setLoaded(true);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useFocusEffect(useCallback(() => { void loadPreferredTaskTimezone().then(setTimeZone); }, []));

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const buckets = useMemo(() => bucketTasks(tasks, timeZone), [tasks, timeZone]);
  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of tasks) {
      const key = localDayKeyFromIso(task.due_at, timeZone);
      if (key) map.set(key, [...(map.get(key) || []), task]);
    }
    return map;
  }, [tasks, timeZone]);

  const today = pickerDateFromIso(null, timeZone);
  const activeDay = selectedDay ?? today;
  const activeTasks = tasksByDay.get(dayKey(activeDay)) || [];
  const reviewCount = clientChoice.length + confirmQueue.length;

  const openTask = (taskId: number) => router.push(`/tasks/${taskId}` as any);
  const openCreate = () => router.push('/tasks/create' as any);

  const toggleComplete = async (task: Task, override = false) => {
    setBusyTasks((ids) => [...ids, task.id]);
    try {
      await updateTask(task.id, override ? { completed: true, override: true } : { completed: !taskIsDone(task) });
      await load();
    } catch (err: any) {
      if (!override && err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Complete anyway', onPress: () => void toggleComplete(task, true) },
        ]);
      } else {
        Alert.alert('Task not updated', 'Check your connection and try again.');
      }
    } finally {
      setBusyTasks((ids) => ids.filter((id) => id !== task.id));
    }
  };

  const resolveReview = async (conditionId: number, action: () => Promise<unknown>) => {
    setBusyReview(conditionId);
    try {
      await action();
      await load();
    } catch {
      Alert.alert('Change not saved', 'Check your connection and try again.');
    } finally {
      setBusyReview(null);
    }
  };

  const saveBoard = async () => {
    const name = newBoardName.trim();
    if (!name || creatingBoard) return;
    setCreatingBoard(true);
    try {
      const board = await createBoard({ name });
      setNewBoardName('');
      router.push(`/tasks/board/${board.id}` as any);
    } catch {
      Alert.alert('Board not created', 'Check your connection and try again.');
    } finally {
      setCreatingBoard(false);
    }
  };

  const changeMonth = (delta: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    setMonth(next);
    const isCurrent = next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth();
    setSelectedDay(isCurrent ? null : next);
  };

  const renderTasks = (items: Task[]) => (
    <Card palette={palette}>
      {items.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          first={index === 0}
          busy={busyTasks.includes(task.id)}
          timeZone={timeZone}
          palette={palette}
          onOpen={() => openTask(task.id)}
          onToggle={() => void toggleComplete(task)}
        />
      ))}
    </Card>
  );

  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border };

  const renderReview = () => (
    <View style={styles.section}>
      <SectionHeader label="Needs review" count={reviewCount} palette={palette} />
      <Card palette={palette}>
        {clientChoice.map((item, index) => (
          <View key={`c-${item.id}`} style={[styles.reviewItem, index > 0 && divider]}>
            <TouchableOpacity onPress={() => openTask(item.task_id)} accessibilityRole="button">
              <Text numberOfLines={2} style={[styles.rowTitle, { color: palette.text }]}>
                {item.task_title || item.label || 'Untitled task'}
              </Text>
              <Text style={[styles.meta, { color: palette.muted }]}>Which client is this for?</Text>
            </TouchableOpacity>
            {(item.candidate_clients || []).length > 0 ? (
              <View style={styles.choices}>
                {(item.candidate_clients || []).map((client) => (
                  <TouchableOpacity
                    key={client.id}
                    disabled={busyReview !== null}
                    onPress={() => void resolveReview(item.id, () => chooseConditionClient(item.id, { client_id: client.id }))}
                    accessibilityRole="button"
                    style={[styles.outlineButton, { borderColor: palette.border, opacity: busyReview === item.id ? 0.5 : 1 }]}
                  >
                    <Text numberOfLines={1} style={[styles.outlineButtonText, { color: palette.accent }]}>{client.display_name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </View>
        ))}
        {confirmQueue.map((item, index) => (
          <View key={`q-${item.id}`} style={[styles.reviewItem, styles.reviewConfirm, (index > 0 || clientChoice.length > 0) && divider]}>
            <TouchableOpacity style={styles.flex} onPress={() => openTask(item.task_id)} accessibilityRole="button">
              <Text numberOfLines={2} style={[styles.rowTitle, { color: palette.text }]}>
                {item.task_title || item.label || 'Untitled task'}
              </Text>
              <Text numberOfLines={1} style={[styles.meta, { color: palette.muted }]}>
                {item.task_title && item.label ? item.label : 'Match found'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={busyReview !== null}
              onPress={() => void resolveReview(item.id, () => confirmCondition(item.id, true))}
              accessibilityRole="button"
              style={[styles.outlineButton, { borderColor: palette.border, opacity: busyReview === item.id ? 0.5 : 1 }]}
            >
              <Text style={[styles.outlineButtonText, { color: palette.accent }]}>Confirm</Text>
            </TouchableOpacity>
          </View>
        ))}
      </Card>
    </View>
  );

  const renderList = () => (
    <>
      {reviewCount > 0 ? renderReview() : null}
      {buckets.map((bucket) => (
        <View key={bucket.key} style={styles.section}>
          <SectionHeader
            label={bucket.label}
            count={bucket.items.length}
            color={bucket.key === 'overdue' ? palette.danger : undefined}
            palette={palette}
          />
          {renderTasks(bucket.items)}
        </View>
      ))}
      {tasks.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title="No open tasks"
          body="Tasks assigned to you will show up here."
          actionLabel="New task"
          onAction={openCreate}
          palette={palette}
        />
      ) : null}
    </>
  );

  const renderCalendar = () => (
    <>
      <View style={styles.section}>
        <Card palette={palette}>
          <View style={styles.monthBar}>
            <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthButton} accessibilityRole="button" accessibilityLabel="Previous month">
              <Ionicons name="chevron-back" size={20} color={palette.text} />
            </TouchableOpacity>
            <Text style={[styles.monthTitle, { color: palette.text }]}>
              {month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
            </Text>
            <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthButton} accessibilityRole="button" accessibilityLabel="Next month">
              <Ionicons name="chevron-forward" size={20} color={palette.text} />
            </TouchableOpacity>
          </View>
          <View style={styles.grid}>
            {WEEKDAYS.map((label, index) => (
              <Text key={index} style={[styles.weekday, { color: palette.muted }]}>{label}</Text>
            ))}
            {monthGrid(month).map((day) => {
              const key = dayKey(day);
              const count = tasksByDay.get(key)?.length || 0;
              const selected = key === dayKey(activeDay);
              const isToday = key === dayKey(today);
              const inMonth = day.getMonth() === month.getMonth();
              return (
                <TouchableOpacity
                  key={key}
                  onPress={() => setSelectedDay(day)}
                  style={styles.dayCell}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${day.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, ${count} ${count === 1 ? 'task' : 'tasks'}`}
                >
                  <View style={[styles.dayCircle, selected && { backgroundColor: ACCENT }]}>
                    <Text
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.dayText,
                        { color: selected ? '#FFFFFF' : isToday ? palette.accent : palette.text },
                        (isToday || selected) && styles.dayTextStrong,
                        !inMonth && !selected && styles.outsideMonth,
                      ]}
                    >
                      {day.getDate()}
                    </Text>
                  </View>
                  <View style={[styles.dayDot, count > 0 && { backgroundColor: palette.accent }]} />
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>
      </View>
      <View style={styles.section}>
        <SectionHeader
          label={activeDay.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          count={activeTasks.length || undefined}
          palette={palette}
        />
        {activeTasks.length > 0 ? renderTasks(activeTasks) : (
          <Text style={[styles.dayEmpty, { color: palette.muted }]}>Nothing due this day.</Text>
        )}
      </View>
    </>
  );

  const renderBoards = () => (
    <>
      <View style={[styles.newBoard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <TextInput
          value={newBoardName}
          onChangeText={setNewBoardName}
          onSubmitEditing={() => void saveBoard()}
          returnKeyType="done"
          placeholder="New board name"
          placeholderTextColor={palette.muted}
          accessibilityLabel="New board name"
          style={[styles.newBoardInput, { color: palette.text }]}
        />
        <TouchableOpacity
          disabled={creatingBoard || !newBoardName.trim()}
          onPress={() => void saveBoard()}
          accessibilityRole="button"
          style={styles.newBoardButton}
        >
          {creatingBoard ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <Text style={[styles.outlineButtonText, { color: newBoardName.trim() ? palette.accent : palette.muted }]}>Create</Text>
          )}
        </TouchableOpacity>
      </View>
      {boards.length > 0 ? (
        <Card palette={palette}>
          {boards.map((board, index) => (
            <TouchableOpacity
              key={board.id}
              onPress={() => router.push(`/tasks/board/${board.id}` as any)}
              accessibilityRole="button"
              style={[styles.boardRow, index > 0 && divider]}
            >
              <View style={[styles.boardSwatch, { backgroundColor: board.color || ACCENT }]} />
              <View style={styles.flex}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.text }]}>{board.name}</Text>
                <Text style={[styles.meta, { color: palette.muted }]}>
                  {board.open_count ?? 0} open
                  {(board.overdue_count || 0) > 0 ? (
                    <Text style={{ color: palette.danger }}>{` · ${board.overdue_count} overdue`}</Text>
                  ) : null}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={palette.muted} />
            </TouchableOpacity>
          ))}
        </Card>
      ) : (
        <EmptyState icon="albums-outline" title="No boards yet" body="Create a board to group related tasks." palette={palette} />
      )}
    </>
  );

  const renderContent = () => {
    if (!loaded && loadFailed) {
      return (
        <EmptyState
          icon="cloud-offline-outline"
          title="Tasks didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => { setLoadFailed(false); void load(); }}
          palette={palette}
        />
      );
    }
    if (!loaded) return <ActivityIndicator style={styles.loading} color={palette.accent} />;
    if (tab === 'calendar') return renderCalendar();
    if (tab === 'boards') return renderBoards();
    return renderList();
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Tasks</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          <TouchableOpacity onPress={openCreate} style={appHeaderButtonStyle} accessibilityRole="button" accessibilityLabel="New task">
            <AppHeaderIcon name="add-circle" color={palette.accent} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={[styles.tabs, { backgroundColor: palette.track }]} accessibilityRole="tablist">
        {TABS.map((item) => {
          const selected = tab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              onPress={() => setTab(item.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.tab, selected && { backgroundColor: palette.segment }]}
            >
              <Text numberOfLines={1} style={[styles.tabText, { color: selected ? palette.text : palette.muted }]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[ACCENT]} />}
        contentContainerStyle={[styles.content, { paddingBottom: persistentBottomNavContentPad(insets.bottom) }]}
      >
        {renderContent()}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  tabs: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 4, padding: 3, borderRadius: 10 },
  tab: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 8, paddingHorizontal: 6 },
  tabText: { fontSize: 14, fontWeight: '600' },
  content: { paddingHorizontal: 16, paddingTop: 16 },
  loading: { marginTop: 48 },

  section: { marginBottom: 24 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  sectionCount: { fontSize: 14, fontWeight: '500' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },

  row: { flexDirection: 'row', alignItems: 'flex-start' },
  check: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, minWidth: 0, paddingVertical: 13, paddingRight: 14 },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  rowTitle: { flexShrink: 1, flexGrow: 1, fontSize: 16, lineHeight: 21, fontWeight: '500' },
  struck: { textDecorationLine: 'line-through' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  priority: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 2 },
  priorityText: { fontSize: 12, fontWeight: '600' },

  reviewItem: { padding: 14 },
  reviewConfirm: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  outlineButton: { minHeight: 40, maxWidth: '100%', justifyContent: 'center', borderWidth: 1, borderRadius: 8, paddingHorizontal: 14 },
  outlineButtonText: { fontSize: 14, fontWeight: '600' },

  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, paddingTop: 4 },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { fontSize: 16, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, paddingBottom: 8 },
  weekday: { width: '14.28%', textAlign: 'center', fontSize: 12, fontWeight: '500', paddingVertical: 6 },
  dayCell: { width: '14.28%', height: 48, alignItems: 'center', justifyContent: 'center' },
  dayCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 15 },
  dayTextStrong: { fontWeight: '700' },
  outsideMonth: { opacity: 0.35 },
  dayDot: { width: 5, height: 5, borderRadius: 3, marginTop: 3 },
  dayEmpty: { fontSize: 14, paddingHorizontal: 4 },

  newBoard: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, marginBottom: 16 },
  newBoardInput: { flex: 1, minHeight: 48, fontSize: 16, paddingHorizontal: 14, paddingVertical: 10 },
  newBoardButton: { minWidth: 76, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  boardSwatch: { width: 12, height: 12, borderRadius: 3 },

  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 17, fontWeight: '600', marginTop: 12, textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, marginTop: 4, textAlign: 'center' },
  primaryButton: { backgroundColor: ACCENT, borderRadius: 10, minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, marginTop: 20 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
});
